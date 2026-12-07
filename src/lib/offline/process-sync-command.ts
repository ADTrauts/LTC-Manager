import type { PrismaClient } from "@prisma/client";
import { facilityOperationsAreSuspended } from "@/lib/facility-operations-suspension";

import type { FacilitySession } from "@/lib/auth";
import { reportAssetIssue } from "@/lib/asset-operations";
import {
  isDepartmentAssetOperationsEnabled,
  isDepartmentOperationalEvidenceEnabled,
} from "@/lib/department-operations";
import { submitCanonicalLogSubmission } from "@/lib/canonical-logs";
import { departmentUsesCanonicalRecords } from "@/lib/canonical-logs/record-engine-store";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { prisma as defaultPrisma } from "@/lib/prisma";
import { routeDietaryMealTiming } from "@/lib/dietary/route-meal-timing";

import { loadGoverningActivations } from "@/lib/calendar-activation/governing";
import { getFacilityServiceDate, loadFacilityTimezone, toServiceDateKey } from "@/lib/operational-time";
import { evaluateServeryMilestoneAccess } from "@/lib/servery";
import { calendarRevisionSuffix } from "./calendar-revision";
import { actorRefForSession, resolveMilestoneActor } from "./resolve-milestone-actor";
import type {
  OfflineCommandEnvelope,
  OfflineConflictCategory,
  OfflineMilestoneProjection,
  OfflineSyncCommandResult,
  OfflineSyncResultCategory,
} from "./types";

const MILESTONE_BY_COMMAND = {
  RECORD_SERVERY_READY: "READY",
  RECORD_MEAL_SERVICE_STARTED: "STARTED",
} as const;

async function departmentKeyForCommand(
  client: PrismaClient,
  departmentId: string,
): Promise<string | null> {
  const dept = await client.department.findFirst({
    where: { id: departmentId, isActive: true },
    select: { key: true },
  });
  return dept?.key ?? null;
}

function safeReasonFromFailure(reason: string): string {
  return reason;
}

function milestoneProjectionFromResult(input: {
  eventId: string;
  milestone: "READY" | "SERVICE_STARTED";
  occurredAt: Date;
  recordedAt: Date;
}): OfflineMilestoneProjection {
  return {
    eventId: input.eventId,
    occurredAt: input.occurredAt.toISOString(),
    recordedAt: input.recordedAt.toISOString(),
    recordedByLabel: null,
    corrected: false,
  };
}

export type ProcessSyncCommandInput = {
  session: FacilitySession;
  command: OfflineCommandEnvelope;
  deviceFacilityId: string;
  deviceBoundUnitId: string | null;
  now?: Date;
};

export async function processSyncCommand(
  input: ProcessSyncCommandInput,
  client: PrismaClient = defaultPrisma,
): Promise<OfflineSyncCommandResult> {
  const now = input.now ?? new Date();
  const { command } = input;

  if (command.facilityId !== input.session.facilityId) {
    return reject(command.clientCommandId, "FACILITY_MISMATCH");
  }
  if (input.deviceFacilityId !== input.session.facilityId) {
    return reject(command.clientCommandId, "DEVICE_FACILITY_MISMATCH");
  }
  if (input.deviceBoundUnitId && input.deviceBoundUnitId !== command.unitId) {
    return reject(command.clientCommandId, "DEVICE_UNIT_CONFLICT");
  }
  if (await facilityOperationsAreSuspended(client, command.facilityId)) {
    return { ...reject(command.clientCommandId, "FACILITY_OPERATIONS_PAUSED"), category: "RETRY_REQUIRED", retryAfterSeconds: 60 };
  }

  if (command.commandType === "SUBMIT_OPERATIONAL_EVIDENCE") {
    return processEvidenceCommand(input, client, now);
  }

  if (command.commandType === "REPORT_ASSET_ISSUE") {
    return processAssetIssueCommand(input, client, now);
  }

  const actor = await resolveMilestoneActor(input.session);
  const eventType =
    command.commandType === "RECORD_SERVERY_READY" ||
    command.commandType === "RECORD_MEAL_SERVICE_STARTED"
      ? MILESTONE_BY_COMMAND[command.commandType]
      : null;
  if (!eventType) {
    return reject(command.clientCommandId, "UNSUPPORTED_COMMAND");
  }

  const occurredAt = new Date(command.occurredAt);
  if (Number.isNaN(occurredAt.getTime())) {
    return reject(command.clientCommandId, "OCCURRENCE_TIME_INVALID");
  }

  const priorReceipt = await client.offlineSyncReceipt.findUnique({
    where: {
      facilityId_unitId_clientCommandId: {
        facilityId: input.session.facilityId,
        unitId: command.unitId,
        clientCommandId: command.clientCommandId,
      },
    },
    select: {
      resultCategory: true,
      serverAcceptedAt: true,
      milestoneEntryId: true,
    },
  });
  if (
    priorReceipt &&
    (priorReceipt.resultCategory === "ACCEPTED" ||
      priorReceipt.resultCategory === "ALREADY_ACCEPTED")
  ) {
    return {
      clientCommandId: command.clientCommandId,
      category: "ALREADY_ACCEPTED",
      reasonCode: null,
      authoritativeRecordId: priorReceipt.milestoneEntryId,
      serverAcceptedAt: priorReceipt.serverAcceptedAt?.toISOString() ?? null,
      serverRevision: null,
      retryAfterSeconds: null,
      conflictCategory: null,
      authoritativeMilestone: null,
    };
  }

  // Accepted receipts above remain idempotent across midnight. New actions
  // may never borrow today's checkpoint for an earlier tablet snapshot.
  const timezone = await loadFacilityTimezone(client, command.facilityId);
  const serviceDateKey = toServiceDateKey(getFacilityServiceDate(timezone, now));
  if (command.operationalDate !== serviceDateKey ||
      toServiceDateKey(getFacilityServiceDate(timezone, occurredAt)) !== serviceDateKey) {
    return reject(command.clientCommandId, "SERVICE_DATE_CHANGED");
  }
  const department = await client.department.findFirst({
    where: { id: command.departmentId, facilityId: command.facilityId, key: "DIETARY", isActive: true },
    select: { id: true },
  });
  if (!department || command.actorRef !== actorRefForSession(input.session)) {
    return reject(command.clientCommandId, "OFFLINE_SCOPE_CHANGED");
  }
  const access = await evaluateServeryMilestoneAccess({
    facilityId: command.facilityId, unitId: command.unitId, action: "RECORD", actor,
    deviceBoundUnitId: input.deviceBoundUnitId,
  }, client);
  if (!access.ok) return reject(command.clientCommandId, access.reason);
  const decisions = await loadGoverningActivations(client, {
    facilityId: command.facilityId, departmentId: department.id, serviceDateKey,
  });
  const suffix = calendarRevisionSuffix(decisions.filter(({ place }) =>
    (place.kind === "UNIT" ? place.id : place.unitId) === command.unitId,
  ).map(({ id }) => id));
  if (suffix || command.expectedServerRevision.includes(".cal.")) {
    if (!suffix || !command.expectedServerRevision.endsWith(suffix) ||
        command.bundleVersion !== serviceDateKey + ":" + command.expectedServerRevision) {
      return reject(command.clientCommandId, "CALENDAR_DECISION_CHANGED");
    }
    const issued = await client.offlineBundleIssuance.findFirst({
      where: {
        facilityId: command.facilityId, unitId: command.unitId,
        deviceFacilityId: input.deviceFacilityId, deviceBoundUnitId: input.deviceBoundUnitId,
        actorUserId: actor.userId, actorEmployeeId: actor.employeeId,
        sessionVersion: input.session.sessionVersion ?? 0,
        bundleVersion: command.bundleVersion, serverRevision: command.expectedServerRevision,
        issuedAt: { lte: new Date(occurredAt.getTime() + 60000) }, offlineAuthorizedUntil: { gte: occurredAt },
      },
      select: { id: true },
    });
    if (!issued) return reject(command.clientCommandId, "OFFLINE_SCOPE_CHANGED");
  }

  const result = await routeDietaryMealTiming(
    {
      facilityId: input.session.facilityId,
      departmentId: department.id,
      serviceDateKey,
      unitId: command.unitId,
      mealType: command.mealType,
      eventType,
      action: "RECORD",
      clientActionId: command.clientCommandId,
      occurredAt,
      actor: {
        userId: actor.userId,
        employeeId: actor.employeeId,
        role: input.session.role,
        authKind: input.session.authKind,
        authMethod: actor.authMethod,
        deviceBoundUnitId: input.deviceBoundUnitId,
      },
      now,
    },
    client,
  );

  if (result.ok) {
    const category: OfflineSyncResultCategory = result.deduplicated ? "ALREADY_ACCEPTED" : "ACCEPTED";
    await upsertReceipt(client, input, command, category, null, result.recordedAt, result.actualId, null);
    return {
      clientCommandId: command.clientCommandId,
      category,
      reasonCode: null,
      authoritativeRecordId: result.actualId,
      serverAcceptedAt: result.recordedAt.toISOString(),
      serverRevision: null,
      retryAfterSeconds: null,
      conflictCategory: null,
      authoritativeMilestone: milestoneProjectionFromResult({
        eventId: result.actualId,
        milestone: eventType === "READY" ? "READY" : "SERVICE_STARTED",
        occurredAt: result.occurredAt,
        recordedAt: result.recordedAt,
      }),
    };
  }

  if (result.reason === "ALREADY_RECORDED") {
    const conflictCategory: OfflineConflictCategory = "DUPLICATE_DIFFERENT_COMMAND";
    await upsertConflict(client, input, command, conflictCategory, result.reason);
    await upsertReceipt(
      client,
      input,
      command,
      "CONFLICT_REVIEW_REQUIRED",
      result.reason,
      null,
      null,
      null,
    );
    return {
      clientCommandId: command.clientCommandId,
      category: "CONFLICT_REVIEW_REQUIRED",
      reasonCode: safeReasonFromFailure(result.reason),
      authoritativeRecordId: null,
      serverAcceptedAt: null,
      serverRevision: null,
      retryAfterSeconds: null,
      conflictCategory,
      authoritativeMilestone: null,
    };
  }

  const retryable = result.reason === "KEY_POINT_UNAVAILABLE";
  const category: OfflineSyncResultCategory = retryable ? "RETRY_REQUIRED" : "REJECTED";
  await upsertReceipt(client, input, command, category, result.reason, null, null, null);
  return {
    clientCommandId: command.clientCommandId,
    category,
    reasonCode: safeReasonFromFailure(result.reason),
    authoritativeRecordId: null,
    serverAcceptedAt: null,
    serverRevision: null,
    retryAfterSeconds: retryable ? 60 : null,
    conflictCategory: null,
    authoritativeMilestone: null,
  };
}

async function processEvidenceCommand(
  input: ProcessSyncCommandInput,
  client: PrismaClient,
  now: Date,
): Promise<OfflineSyncCommandResult> {
  const { command } = input;
  const departmentKey = await departmentKeyForCommand(client, command.departmentId);
  const payload = command.evidence;
  if (!payload?.requirementKey) {
    return reject(command.clientCommandId, "EVIDENCE_PAYLOAD_INVALID");
  }

  const occurredAt = new Date(command.occurredAt);
  if (Number.isNaN(occurredAt.getTime())) {
    return reject(command.clientCommandId, "OCCURRENCE_TIME_INVALID");
  }

  const actor = await resolveMilestoneActor(input.session);

  // Canonical Attachment-backed path (Phase 3).
  if (payload.logAttachmentId) {
    if (!isCanonicalLogsEnabled()) {
      return reject(command.clientCommandId, "CANONICAL_LOGS_FLAG_DISABLED");
    }
    try {
      const record = await submitCanonicalLogSubmission(input.session, {
        facilityId: command.facilityId,
        departmentId: command.departmentId,
        logAttachmentId: payload.logAttachmentId,
        requirementKey: payload.requirementKey,
        operationalDateKey: command.operationalDate,
        cycleStableKey: payload.cycleStableKey,
        cycleLabel: payload.cycleLabel,
        windowStartLocal: payload.windowStartLocal,
        windowEndLocal: payload.windowEndLocal,
        occurredAt,
        recordedOnline: false,
        clientCommandId: command.clientCommandId,
        deviceBoundUnitId: input.deviceBoundUnitId,
        recordedByEmployeeId: actor.employeeId,
        recordedByLabel: input.session.name || input.session.email || null,
        correctiveActionText: payload.correctiveActionText,
        values: payload.values,
        now,
        client,
      });

      const synchronizedAt = record.synchronizedAt ?? now;
      if (!record.synchronizedAt) {
        await client.operationalEvidenceRecord.update({
          where: { id: record.id },
          data: { synchronizedAt },
        });
      }

      await upsertReceipt(
        client,
        input,
        command,
        "ACCEPTED",
        null,
        synchronizedAt,
        null,
        record.id,
        null,
      );
      return {
        clientCommandId: command.clientCommandId,
        category: "ACCEPTED",
        reasonCode: null,
        authoritativeRecordId: record.id,
        serverAcceptedAt: synchronizedAt.toISOString(),
        serverRevision: `evidence:${record.id}`,
        retryAfterSeconds: null,
        conflictCategory: null,
        authoritativeMilestone: null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "EVIDENCE_SUBMIT_FAILED";
      return reject(command.clientCommandId, message.slice(0, 80));
    }
  }

  if (!isDepartmentOperationalEvidenceEnabled(departmentKey)) {
    return reject(command.clientCommandId, "EVIDENCE_FLAG_DISABLED");
  }
  if (
    await departmentUsesCanonicalRecords({
      facilityId: command.facilityId,
      departmentId: command.departmentId,
      serviceDate: command.operationalDate,
      client,
    })
  ) {
    return reject(command.clientCommandId, "LEGACY_TEMPLATE_EVIDENCE_FENCED");
  }
  return reject(command.clientCommandId, "LEGACY_TEMPLATE_EVIDENCE_FENCED");
}

async function processAssetIssueCommand(
  input: ProcessSyncCommandInput,
  client: PrismaClient,
  now: Date,
): Promise<OfflineSyncCommandResult> {
  const { command } = input;
  const departmentKey = await departmentKeyForCommand(client, command.departmentId);
  if (!isDepartmentAssetOperationsEnabled(departmentKey)) {
    return reject(command.clientCommandId, "ASSET_OPERATIONS_FLAG_DISABLED");
  }
  const payload = command.assetIssue;
  if (!payload?.assetId || !payload.summary?.trim() || !payload.description?.trim()) {
    return reject(command.clientCommandId, "ASSET_ISSUE_PAYLOAD_INVALID");
  }

  const occurredAt = new Date(command.occurredAt);
  if (Number.isNaN(occurredAt.getTime())) {
    return reject(command.clientCommandId, "OCCURRENCE_TIME_INVALID");
  }

  try {
    const result = await reportAssetIssue(input.session, {
      facilityId: command.facilityId,
      departmentId: command.departmentId,
      assetId: payload.assetId,
      unitId: command.unitId,
      spaceId: payload.spaceId,
      summary: payload.summary,
      description: payload.description,
      observedAt: occurredAt,
      priority: payload.priority,
      operationalImpact: payload.operationalImpact,
      equipmentRemainsUsable: payload.equipmentRemainsUsable,
      workaroundInstruction: payload.workaroundInstruction,
      evidenceRecordId: payload.evidenceRecordId,
      comment: payload.comment,
      allowDuplicateOpen: payload.allowDuplicateOpen,
      clientCommandId: command.clientCommandId,
      deviceBoundUnitId: input.deviceBoundUnitId,
      recordedOnline: false,
      now,
      client,
    });

    const synchronizedAt = result.issue.synchronizedAt ?? now;
    if (!result.issue.synchronizedAt) {
      await client.assetIssue.update({
        where: { id: result.issue.id },
        data: { synchronizedAt },
      });
    }

    const category: OfflineSyncResultCategory = result.idempotent
      ? "ALREADY_ACCEPTED"
      : "ACCEPTED";
    await upsertReceipt(
      client,
      input,
      command,
      category,
      null,
      synchronizedAt,
      null,
      null,
      result.issue.id,
    );

    return {
      clientCommandId: command.clientCommandId,
      category,
      reasonCode: null,
      authoritativeRecordId: result.issue.id,
      serverAcceptedAt: synchronizedAt.toISOString(),
      serverRevision: null,
      retryAfterSeconds: null,
      conflictCategory: null,
      authoritativeMilestone: null,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "ASSET_ISSUE_REPORT_FAILED";
    await upsertReceipt(client, input, command, "REJECTED", reason, null, null, null, null);
    return reject(command.clientCommandId, reason);
  }
}

function reject(clientCommandId: string, reasonCode: string): OfflineSyncCommandResult {
  return {
    clientCommandId,
    category: "REJECTED",
    reasonCode,
    authoritativeRecordId: null,
    serverAcceptedAt: null,
    serverRevision: null,
    retryAfterSeconds: null,
    conflictCategory: null,
    authoritativeMilestone: null,
  };
}

async function upsertReceipt(
  client: PrismaClient,
  input: ProcessSyncCommandInput,
  command: OfflineCommandEnvelope,
  resultCategory: OfflineSyncResultCategory,
  reasonCode: string | null,
  serverAcceptedAt: Date | null,
  milestoneEntryId: string | null,
  evidenceRecordId: string | null,
  assetIssueId: string | null = null,
) {
  const actor = await resolveMilestoneActor(input.session);
  const actorUser = actor.userId
    ? await client.user.findUnique({ where: { id: actor.userId }, select: { id: true } })
    : null;
  const actorEmployee = actor.employeeId
    ? await client.employee.findUnique({ where: { id: actor.employeeId }, select: { id: true } })
    : null;
  await client.offlineSyncReceipt.upsert({
    where: {
      facilityId_unitId_clientCommandId: {
        facilityId: input.session.facilityId,
        unitId: command.unitId,
        clientCommandId: command.clientCommandId,
      },
    },
    create: {
      facilityId: input.session.facilityId,
      unitId: command.unitId,
      clientCommandId: command.clientCommandId,
      commandType: command.commandType,
      resultCategory,
      reasonCode,
      actorUserId: actorUser?.id ?? null,
      actorEmployeeId: actorEmployee?.id ?? null,
      sessionVersion: input.session.sessionVersion ?? 0,
      deviceBoundUnitId: input.deviceBoundUnitId,
      locallyRecordedAt: new Date(command.locallyRecordedAt),
      serverAcceptedAt,
      milestoneEntryId,
      evidenceRecordId,
      assetIssueId,
    },
    update: {
      resultCategory,
      reasonCode,
      serverAcceptedAt,
      milestoneEntryId,
      evidenceRecordId,
      assetIssueId,
    },
  });
}

async function upsertConflict(
  client: PrismaClient,
  input: ProcessSyncCommandInput,
  command: OfflineCommandEnvelope,
  conflictCategory: OfflineConflictCategory,
  reasonCode: string,
) {
  await client.offlineConflict.upsert({
    where: {
      facilityId_unitId_clientCommandId: {
        facilityId: input.session.facilityId,
        unitId: command.unitId,
        clientCommandId: command.clientCommandId,
      },
    },
    create: {
      facilityId: input.session.facilityId,
      unitId: command.unitId,
      clientCommandId: command.clientCommandId,
      conflictCategory,
      commandPayload: command,
      authoritativeState: {},
      reasonCode,
    },
    update: {
      conflictCategory,
      reasonCode,
    },
  });
}
