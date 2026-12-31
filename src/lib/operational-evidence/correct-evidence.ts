import { operationPeriodWhere, withOperatorPeriod } from "@/lib/department-authority/operator-period";
import { scoreInspectionSnapshotJson, inspectionFailureMarksOutOfStandard } from "@/lib/canonical-logs/inspection-score";
import { EVIDENCE_MEDIA_KINDS, isEvidenceMediaFieldType } from "@/lib/canonical-logs/evidence-media";
import { parseLogSubmissionSnapshot } from "@/lib/canonical-logs/snapshot";
import type { OperationalEvidenceRecordStatus, Prisma, PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

import type { FacilitySession } from "@/lib/auth";
import { sessionUserIdForFk } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

import {
  requireEvidenceCorrect,
  resolveEvidenceAuthority,
} from "./evidence-authority";
import type {
  CorrectEvidenceInput,
  EvidenceFieldValueInput,
  TemplateFieldSnapshot,
  TemplateSnapshotJson,
} from "./types";
import { validateEvidenceSubmission } from "./validate-evidence-submission";
import { partnerActingColumns, type PartnerActingContext } from "./acting-context";

type DbClient = PrismaClient | Prisma.TransactionClient;

function cuidLike() {
  return `c${randomBytes(12).toString("hex")}`;
}

function snapshotFields(snapshot: TemplateSnapshotJson | null): TemplateFieldSnapshot[] {
  if (!snapshot?.fields?.length) return [];
  return snapshot.fields;
}

function snapshotRules(snapshot: unknown): unknown {
  if (!snapshot || typeof snapshot !== "object") return [];
  const obj = snapshot as { catalog?: { rules?: unknown }; rules?: unknown };
  return obj.catalog?.rules ?? obj.rules ?? [];
}

function previousValuesPayload(record: {
  status: OperationalEvidenceRecordStatus;
  correctiveActionText: string | null;
  outOfStandard: boolean;
  values: Array<{
    groupKey: string;
    rowKey: string;
    rowSequence: number;
    fieldKey: string;
    label: string;
    fieldType: string;
    valueText: string | null;
    valueNumber: number | null;
    valueBoolean: boolean | null;
    valueDateTime: Date | null;
    valueSelections: string[];
    outOfStandard: boolean;
  }>;
}) {
  return {
    status: record.status,
    correctiveActionText: record.correctiveActionText,
    outOfStandard: record.outOfStandard,
    values: record.values.map((v) => ({
      groupKey: v.groupKey,
      rowKey: v.rowKey,
      rowSequence: v.rowSequence,
      fieldKey: v.fieldKey,
      label: v.label,
      fieldType: v.fieldType,
      valueText: v.valueText,
      valueNumber: v.valueNumber,
      valueBoolean: v.valueBoolean,
      valueDateTime: v.valueDateTime?.toISOString() ?? null,
      valueSelections: v.valueSelections,
      outOfStandard: v.outOfStandard,
    })),
  };
}

function buildValueRows(
  fields: TemplateFieldSnapshot[],
  values: EvidenceFieldValueInput[],
  fieldOutOfStandard: Record<string, boolean>,
) {
  const byKey = new Map(values.map((v) => [v.fieldKey, v]));
  return fields.map((field) => {
    const value = byKey.get(field.fieldKey);
    const selections =
      value?.valueSelections && value.valueSelections.length > 0
        ? value.valueSelections
        : field.fieldType === "SINGLE_SELECT" && value?.valueText?.trim()
          ? [value.valueText.trim()]
          : [];

    let valueDateTime: Date | null = null;
    if (value?.valueDateTime != null) {
      valueDateTime =
        value.valueDateTime instanceof Date
          ? value.valueDateTime
          : new Date(value.valueDateTime);
    }

    return {
      id: cuidLike(),
      fieldKey: field.fieldKey,
      label: field.label,
      fieldType: field.fieldType,
      valueText: value?.valueText?.trim() || null,
      valueNumber: value?.valueNumber ?? null,
      valueBoolean: value?.valueBoolean ?? null,
      valueDateTime,
      valueSelections: selections,
      outOfStandard: fieldOutOfStandard[field.fieldKey] === true,
    };
  });
}

function resolveRecordStatus(input: {
  outOfStandard: boolean;
  correctiveActionText: string | null | undefined;
}): OperationalEvidenceRecordStatus {
  if (!input.outOfStandard) return "COMPLETED";
  if (input.correctiveActionText?.trim()) return "COMPLETED_WITH_CORRECTIVE_ACTION";
  return "NEEDS_REVIEW";
}

/**
 * Append-preserving correction for SUPERVISOR+.
 * Stores previous values on OperationalEvidenceCorrection; never silently overwrites history.
 */
export async function correctEvidenceRecord(
  session: FacilitySession,
  input: CorrectEvidenceInput & {
    actorUserId?: string | null;
    client?: DbClient;
    now?: Date;
  },
) {
  if (session.accessKind === "partner" || !session.role) {
    throw new Error("Partner sessions cannot correct canonical Logs.");
  }
  const authority = await resolveEvidenceAuthority(
    session,
    input.facilityId,
    input.departmentId,
  );
  requireEvidenceCorrect(authority);

  return performCanonicalEvidenceCorrection(
    {
      userId: input.actorUserId !== undefined ? input.actorUserId : sessionUserIdForFk(session),
      label: input.correctedByLabel ?? session.name ?? null,
      employeeId: input.correctedByEmployeeId ?? null,
    },
    input,
  );
}

/**
 * Append-preserving canonical correction. Callers authorize the actor and the record first.
 * Previous values stay on OperationalEvidenceCorrection. The record is not deleted or moved.
 */
export async function performCanonicalEvidenceCorrection(
  actor: { userId: string | null; label: string | null; employeeId: string | null },
  input: CorrectEvidenceInput & {
    client?: DbClient;
    now?: Date;
  },
  actingContext?: PartnerActingContext,
) {
  const client = input.client ?? prisma;
  // Keep the amendment and its scalar replacement atomic. Reuse a transaction already provided by the caller.
  if ("$transaction" in client) {
    return client.$transaction((tx) =>
      applyCorrection(actor, { ...input, client: tx }, actingContext),
    );
  }
  return applyCorrection(actor, { ...input, client }, actingContext);
}

async function applyCorrection(
  actor: { userId: string | null; label: string | null; employeeId: string | null },
  input: CorrectEvidenceInput & { client: Prisma.TransactionClient; now?: Date },
  actingContext?: PartnerActingContext,
) {
  const client = input.client;
  if ("repeatRows" in input || input.values.some((v) => "groupKey" in v || "rowKey" in v)) {
    throw new Error("Corrections cannot replace repeated readings.");
  }

  const reason = input.reason?.trim();
  if (!reason) {
    throw new Error("Correction reason is required.");
  }

  const existing = await client.operationalEvidenceRecord.findFirst({
    where: withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
      id: input.recordId,
      facilityId: input.facilityId,
      departmentId: input.departmentId,
    }, await operationPeriodWhere(client, {
      facilityId: input.facilityId, departmentId: input.departmentId, at: input.now,
    })),
    include: { values: true },
  });
  if (!existing) throw new Error("Evidence record not found.");

  const snapshot = existing.templateSnapshotJson as unknown as TemplateSnapshotJson;
  const fields = snapshotFields(snapshot);
  const repeated = existing.values.filter((value) => value.groupKey);
  if (repeated.length && !fields.length) {
    throw new Error("This record contains only repeated readings. They cannot be replaced by a correction.");
  }
  if (fields.length === 0) {
    throw new Error("Template snapshot fields are missing; cannot correct.");
  }

  const correctiveActionText =
    input.correctiveActionText !== undefined
      ? input.correctiveActionText?.trim() || null
      : existing.correctiveActionText;

  // Corrections can change which evidence is required. Only the original record's
  // accepted attachments can satisfy those rules, never a submitted filename.
  const mediaFields = fields.filter((field) => isEvidenceMediaFieldType(field.fieldType));
  if (input.values.some((value) => mediaFields.some((field) => field.fieldKey === value.fieldKey))) {
    throw new Error("Saved evidence is read-only.");
  }
  const attachments = mediaFields.length
    ? await client.operationalEvidenceAttachment.findMany({
        where: { facilityId: existing.facilityId, recordId: existing.id },
        select: { fieldKey: true, kind: true },
      })
    : [];
  const providedMediaFieldKeys = mediaFields
    .filter((field) => attachments.some((item) => item.fieldKey === field.fieldKey && item.kind === field.fieldType))
    .map((field) => field.fieldKey);

  const validation = validateEvidenceSubmission({
    fields,
    values: input.values,
    providedMediaFieldKeys,
    correctiveActionText,
    rules: snapshotRules(existing.templateSnapshotJson),
  });
  if (!validation.valid) {
    throw new Error(validation.errors.map((e) => e.message).join(" "));
  }

  // The correction form owns scalar answers only. Preserve each saved row, its exception
  // finding and the action required by its original column, even after a Catalog change.
  const repeatExceptions = repeated.filter((value) => value.outOfStandard);
  const pinned = parseLogSubmissionSnapshot(existing.templateSnapshotJson);
  if (!correctiveActionText && repeatExceptions.some((value) => {
    const group = pinned?.catalog.repeatingGroups?.find((g) => g.groupKey === value.groupKey);
    const column = group?.columns.find((c) => c.columnKey === value.fieldKey);
    return column?.correctiveActionRequired || (!column && Boolean(existing.correctiveActionText));
  })) throw new Error("Corrective action is required for a saved repeated reading.");
  const visibleFields = fields.filter(
    (field) => !isEvidenceMediaFieldType(field.fieldType) && validation.visibleFieldKeys.includes(field.fieldKey),
  );
  const visibleValues = validation.normalizedValues.filter((value) => validation.visibleFieldKeys.includes(value.fieldKey));
  const score = scoreInspectionSnapshotJson({
    templateSnapshotJson: existing.templateSnapshotJson, values: visibleValues,
  });
  const outOfStandard = validation.outOfStandard || repeatExceptions.length > 0 ||
    inspectionFailureMarksOutOfStandard(score?.outcome);
  const now = input.now ?? new Date();
  const correctedByUserId = actor.userId;
  const previous = previousValuesPayload(existing);
  const status = resolveRecordStatus({
    outOfStandard,
    correctiveActionText,
  });

  await client.operationalEvidenceCorrection.create({
    data: {
      id: cuidLike(),
      recordId: existing.id,
      reason,
      previousValuesJson: previous as unknown as Prisma.InputJsonValue,
      previousStatus: existing.status,
      previousCorrectiveActionText: existing.correctiveActionText,
      correctedByUserId,
      correctedByEmployeeId: actor.employeeId,
      correctedByLabel: actor.label,
      createdAt: now,
      ...(actingContext ? partnerActingColumns(actingContext) : {}),
    },
  });

  await client.operationalEvidenceFieldValue.deleteMany({
    where: { recordId: existing.id, groupKey: "", fieldType: { notIn: [...EVIDENCE_MEDIA_KINDS] } },
  });

  const updated = await client.operationalEvidenceRecord.update({
    where: { id: existing.id, updatedAt: existing.updatedAt },
    data: {
      status,
      outOfStandard,
      correctiveActionText,
      ...(correctiveActionText === existing.correctiveActionText ? {} : {
        correctiveActionAt: correctiveActionText ? now : null,
        correctiveActionByUserId: correctiveActionText ? correctedByUserId : null,
        correctiveActionByEmployeeId: correctiveActionText ? actor.employeeId : null,
      }),
      values: {
        create: buildValueRows(visibleFields, visibleValues, validation.fieldOutOfStandard),
      },
    },
    include: {
      values: true,
      corrections: { orderBy: { createdAt: "desc" } },
    },
  });

  return updated;
}
