import { lockLogWrite } from "./log-write-lock";
import { operationPeriodWhere, operatorPeriodIdForCreate, withOperatorPeriod } from "@/lib/department-authority/operator-period";
import type { Prisma, PrismaClient, OperationalTemplatePurposeType } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";

import type { FacilitySession } from "@/lib/auth";
import { sessionUserIdForFk } from "@/lib/auth";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import {
  requireEvidenceSubmit,
  resolveEvidenceAuthority,
} from "@/lib/operational-evidence/evidence-authority";
import { validateEvidenceSubmission } from "@/lib/operational-evidence/validate-evidence-submission";
import type { EvidenceFieldValueInput, TemplateFieldSnapshot } from "@/lib/operational-evidence/types";
import { processNotificationOutboxRow } from "@/lib/notifications/processing";
import { attachmentAppliesOn } from "./effective-from";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time";

import { loadLogAttachmentForFacility } from "./attachment-service";
import {
  dropHiddenFieldValues,
  validRecordDate,
  parseCatalogEvidenceRules,
  recordStatusFromException,
} from "./evidence-rules";
import {
  evidenceMediaStorageKey,
  getEvidenceMediaStore,
  isEvidenceMediaFieldType,
  newEvidenceAttachmentId,
  prepareEvidenceMedia,
  putEvidenceObjects,
  EVIDENCE_STORAGE_UNAVAILABLE,
  type EvidenceMediaInput,
  type EvidenceMediaStore,
} from "./evidence-media";
import { mapTimingModeToScheduleKind } from "./schedule-kind";
import {
  buildCanonicalLogSubmissionSnapshot,
  legacyCompatibleTemplateFields,
  parseLogSubmissionSnapshot,
  snapshotToPrismaJson,
} from "./snapshot";
import { normalizeAttachmentTarget } from "./attachment-validate";
import {
  evaluateInspectionScore,
  inspectionFailureMarksOutOfStandard,
  parseInspectionSections,
} from "./inspection-score";
import { parseRepeatingGroups, parseCalculations, validateRepeatSubmission } from "./template-structure";
import { enqueueEvidenceFailed } from "./evidence-failed-attention";
import { followUpRecordDecision, recordPurposeRejection } from "./record-engine";
import { partnerActingColumns, type PartnerActingContext } from "@/lib/operational-evidence/acting-context";

type Db = PrismaClient | Prisma.TransactionClient;

class ScheduledLogTaken extends Error {
  constructor() {
    super("This Log has already been completed.");
  }
}

function cuidLike() {
  return `c${randomBytes(12).toString("hex")}`;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

export async function equipmentRoomAtSubmission(
  tx: Db, facilityId: string, departmentId: string, assetId: string,
) {
  const asset = await tx.asset.findFirst({
    where: { id: assetId, departmentId, unit: { facilityId } },
    select: {
      unitId: true,
      space: { select: { id: true, name: true, unitId: true, facilityId: true } },
    },
  });
  const room = asset?.space;
  return room && room.facilityId === facilityId && room.unitId === asset.unitId && room.name.trim()
    ? { id: room.id, name: room.name }
    : null;
}

async function placeLabelAtSubmission(
  client: Db,
  input: { facilityId: string; spaceId: string | null; supplied?: string | null },
): Promise<string | null> {
  const supplied = input.supplied?.trim() || null;
  if (supplied) return supplied;
  if (!input.spaceId) return null;
  const space = await client.unitSpace.findFirst({
    where: { id: input.spaceId, facilityId: input.facilityId },
    select: { name: true },
  });
  return space?.name ?? null;
}

function resolveRecordStatus(input: {
  outOfStandard: boolean;
  correctiveActionText: string | null | undefined;
  allowNeedsReview: boolean;
}): "COMPLETED" | "COMPLETED_WITH_CORRECTIVE_ACTION" | "NEEDS_REVIEW" {
  return recordStatusFromException(input);
}

function mapFields(
  fields: Array<{
    fieldKey: string;
    label: string;
    fieldType: TemplateFieldSnapshot["fieldType"];
    isRequired: boolean;
    displaySequence: number;
    helpText: string | null;
    unitLabel: string | null;
    minNumber: number | null;
    maxNumber: number | null;
    allowedSelections: string[];
    correctiveActionTrigger: boolean;
    correctiveActionRequired: boolean;
  }>,
): TemplateFieldSnapshot[] {
  return fields.map((f) => ({
    fieldKey: f.fieldKey,
    label: f.label,
    fieldType: f.fieldType,
    isRequired: f.isRequired,
    displaySequence: f.displaySequence,
    helpText: f.helpText,
    unitLabel: f.unitLabel,
    minNumber: f.minNumber,
    maxNumber: f.maxNumber,
    allowedSelections: f.allowedSelections,
    correctiveActionTrigger: f.correctiveActionTrigger,
    correctiveActionRequired: f.correctiveActionRequired,
  }));
}

function buildValueRows(
  fields: TemplateFieldSnapshot[],
  values: EvidenceFieldValueInput[],
  fieldOutOfStandard: Record<string, boolean>,
) {
  const byKey = new Map(values.map((v) => [v.fieldKey, v]));
  return fields.map((field) => {
    const value = byKey.get(field.fieldKey);
    let valueText = value?.valueText?.trim() || null;
    let valueBoolean = value?.valueBoolean ?? null;
    if (field.fieldType === "YES_NO") {
      if (valueBoolean == null && valueText) {
        const text = valueText.toUpperCase();
        if (text === "YES") valueBoolean = true;
        if (text === "NO") valueBoolean = false;
      }
      valueText = null;
    }
    if (field.fieldType === "ATTESTATION") {
      if (valueBoolean == null && valueText) {
        const text = valueText.toUpperCase();
        if (text === "YES" || text === "TRUE" || text === "CONFIRMED") valueBoolean = true;
      }
      valueText = valueBoolean == null ? valueText : null;
    }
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
      valueText,
      valueNumber: value?.valueNumber ?? null,
      valueBoolean,
      valueDateTime,
      valueSelections: selections,
      outOfStandard: fieldOutOfStandard[field.fieldKey] === true,
    };
  });
}

export type SubmitCanonicalLogInput = {
  facilityId: string;
  departmentId: string;
  logAttachmentId: string;
  /** Required for scheduled satisfaction; optional for ad hoc. */
  requirementKey?: string | null;
  operationalDateKey: string;
  cycleStableKey?: string | null;
  cycleLabel?: string | null;
  windowStartLocal?: string | null;
  windowEndLocal?: string | null;
  windowOrdinal?: number | null;
  occurredAt: Date | string;
  recordedOnline?: boolean;
  clientCommandId?: string | null;
  deviceBoundUnitId?: string | null;
  recordedByEmployeeId?: string | null;
  recordedByLabel?: string | null;
  correctiveActionText?: string | null;
  values: EvidenceFieldValueInput[];
  allowNeedsReview?: boolean;
  boundSpaceId?: string | null;
  /** Place label shown at submission. Looked up when omitted and a place is known. */
  placeLabelSnapshot?: string | null;
  followsRecordId?: string | null;
  /** When true, allows submit without a scheduled requirement key (ad hoc). */
  adHoc?: boolean;
  media?: readonly EvidenceMediaInput[];
  mediaStore?: EvidenceMediaStore;
  repeatRows?: Array<{
    groupKey: string;
    rowKey: string;
    rowSequence: number;
    cells: Array<{
      columnKey: string;
      valueText?: string | null;
      valueNumber?: number | null;
      valueBoolean?: boolean | null;
      valueSelections?: string[];
    }>;
  }>;
};

export type CanonicalLogActor = {
  userId: string | null;
  label: string | null;
  employeeId: string | null;
};

/**
 * Submit an Attachment-backed canonical Log into OperationalEvidenceRecord.
 * Snapshot is built server-side. Client must not supply templateSnapshotJson.
 * This entry is internal Facility authorization. Partner sessions stay denied here.
 */
export async function submitCanonicalLogSubmission(
  session: FacilitySession,
  input: SubmitCanonicalLogInput & {
    actorUserId?: string | null;
    client?: Db;
    now?: Date;
  },
) {
  if (session.accessKind === "partner" || !session.role) {
    throw new Error("Partner sessions cannot submit canonical Logs.");
  }
  if (!isCanonicalLogsEnabled()) {
    throw new Error("Canonical Logs are not enabled (CANONICAL_LOGS_ENABLED).");
  }

  const authority = await resolveEvidenceAuthority(
    session,
    input.facilityId,
    input.departmentId,
  );
  requireEvidenceSubmit(authority);
  // Own-only users can only link an original they may read. Use authenticated identity.
  const originOwner = authority.canViewLogBook ? {} : session.authKind === "employee"
    ? { recordedByEmployeeId: session.uid }
    : sessionUserIdForFk(session)
      ? { recordedByUserId: session.uid }
      : { id: { in: [] } };

  return performCanonicalLogSubmission(
    {
      userId: input.actorUserId !== undefined ? input.actorUserId : sessionUserIdForFk(session),
      label: input.recordedByLabel ?? session.name ?? null,
      employeeId: input.recordedByEmployeeId ?? null,
    },
    input,
    undefined,
    originOwner,
  );
}

/**
 * Bind a retry to the original intent. Record corrections do not rewrite this stamp.
 * An online Server Action assigns a fresh arrival time on each attempt. A captured
 * offline time belongs to the original command. Never keep upload bytes in the stamp.
 */
export function submissionIntent(
  actor: CanonicalLogActor,
  input: SubmitCanonicalLogInput,
  acting?: PartnerActingContext,
): string {
  const answer = (value: Omit<EvidenceFieldValueInput, "fieldKey">) => [
    value.valueNumber, value.valueBoolean, value.valueText, value.valueDateTime, value.valueSelections ?? [],
  ];
  const body = [
    "record-v1", input.facilityId, input.departmentId, input.logAttachmentId, input.operationalDateKey,
    actor.userId, actor.employeeId, acting?.partnerOrganizationId, acting?.facilityPartnerOrganizationId,
    acting?.effectivePartnerRole, input.deviceBoundUnitId, input.boundSpaceId, input.placeLabelSnapshot,
    input.requirementKey?.trim() || null, input.followsRecordId?.trim() || null, input.adHoc === true,
    input.cycleStableKey, input.cycleLabel, input.windowStartLocal, input.windowEndLocal, input.windowOrdinal,
    input.recordedOnline === false ? toDate(input.occurredAt).toISOString() : null,
    input.correctiveActionText?.trim() || null,
    input.values.map((value) => [value.fieldKey, ...answer(value)]),
    (input.repeatRows ?? []).map((row) => [
      row.groupKey, row.rowKey, row.rowSequence, row.cells.map((cell) => [cell.columnKey, ...answer(cell)]),
    ]),
    (input.media ?? []).map((item) => [
      item.fieldKey, item.kind, item.filename, item.contentType,
      createHash("sha256").update(item.dataBase64 ?? "").digest("hex"),
    ]),
  ];
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

function verifiedRetry<T extends { templateSnapshotJson: unknown }>(saved: T, intent: string | null): T {
  const snapshot = saved.templateSnapshotJson;
  if (!intent || !snapshot || typeof snapshot !== "object" || !("submissionIntent" in snapshot) ||
      snapshot.submissionIntent !== intent) {
    throw new Error("This submission ID was already used. Check the saved entry before submitting different answers.");
  }
  return saved;
}

/**
 * Canonical evidence write. Callers must already have authorized the actor and the target.
 */
export async function performCanonicalLogSubmission(
  actor: CanonicalLogActor,
  input: SubmitCanonicalLogInput & {
    client?: Db;
    now?: Date;
  },
  actingContext?: PartnerActingContext,
  originOwner: Prisma.OperationalEvidenceRecordWhereInput = {},
) {
  if (!isCanonicalLogsEnabled()) {
    throw new Error("Canonical Logs are not enabled (CANONICAL_LOGS_ENABLED).");
  }
  const { departmentUsesCanonicalRecords } = await import("./record-engine-store");
  if (
    !(await departmentUsesCanonicalRecords({
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      serviceDate: input.operationalDateKey,
      client: input.client,
    }))
  ) {
    throw new Error("This department is not using canonical Records for this service date.");
  }

  const client = input.client ?? (await import("@/lib/prisma")).prisma;

  if (!validRecordDate(input.operationalDateKey)) throw new Error("Choose a valid service date.");
  if (!Array.isArray(input.values) || input.values.some((value) => !value || typeof value.fieldKey !== "string") ||
      (input.repeatRows != null && (!Array.isArray(input.repeatRows) ||
        input.repeatRows.some((row) => !row || !Array.isArray(row.cells) ||
          row.cells.some((cell) => !cell || typeof cell.columnKey !== "string"))))) {
    throw new Error("Check the submitted answers and rows.");
  }
  const clientCommandId = input.clientCommandId?.trim() || null;
  const intent = clientCommandId ? submissionIntent(actor, input, actingContext) : null;
  const now = input.now ?? new Date();
  const accessScope = { facilityId: input.facilityId, departmentId: input.departmentId, at: now };
  const period = await operationPeriodWhere(client, accessScope);
  const findCommand = (clientCommandId: string) =>
    client.operationalEvidenceRecord.findFirst({
      where: withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        clientCommandId,
      }, period),
      include: { values: true, corrections: true },
    });
  if (clientCommandId) {
    const existing = await findCommand(clientCommandId);
    if (existing) return verifiedRetry(existing, intent);
  }

  const attachment = await loadLogAttachmentForFacility(
    client,
    input.facilityId,
    input.logAttachmentId,
  );
  if (!attachment) throw new Error("Log Attachment not found.");
  if (attachment.departmentId !== input.departmentId) {
    throw new Error("Attachment department does not match submission department.");
  }
  if (!attachmentAppliesOn(attachment, input.operationalDateKey)) {
    throw new Error("This Log is not required on the selected service date.");
  }

  const catalog = attachment.catalogDefinition;
  if (!catalog || catalog.status !== "PUBLISHED") {
    throw new Error("Attachment Catalog version is not published.");
  }
  if (catalog.id !== attachment.catalogDefinitionId) {
    throw new Error("Attachment Catalog reference mismatch.");
  }
  const purposeRejection = recordPurposeRejection(catalog.purposeType);
  if (purposeRejection) throw new Error(purposeRejection);

  const followsRecordId = input.followsRecordId?.trim() || null;
  let governing = {
    id: catalog.id,
    stableKey: catalog.stableKey,
    version: catalog.version,
    name: catalog.name,
    description: catalog.description,
    instructions: catalog.instructions,
    purposeType: catalog.purposeType,
    category: catalog.category,
    recommendedCadence: catalog.recommendedCadence,
    fields: catalog.fields,
    rulesJson: "rulesJson" in catalog ? (catalog as { rulesJson?: unknown }).rulesJson : [],
    passingScore: "passingScore" in catalog ? (catalog as { passingScore?: number | null }).passingScore ?? null : null,
    criticalFailureForcesFailure:
      "criticalFailureForcesFailure" in catalog
        ? (catalog as { criticalFailureForcesFailure?: boolean }).criticalFailureForcesFailure === true
        : false,
    sections: "sectionsJson" in catalog ? (catalog as { sectionsJson?: unknown }).sectionsJson : [],
    repeatingGroups:
      "repeatingGroupsJson" in catalog ? (catalog as { repeatingGroupsJson?: unknown }).repeatingGroupsJson : [],
    calculations: "calculationsJson" in catalog ? (catalog as { calculationsJson?: unknown }).calculationsJson : [],
  };
  if (followsRecordId) {
    const origin = await client.operationalEvidenceRecord.findFirst({
      where: withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
        id: followsRecordId, facilityId: input.facilityId, departmentId: input.departmentId,
        ...originOwner,
      }, period),
      select: {
        id: true,
        departmentId: true,
        logAttachmentId: true,
        catalogDefinitionId: true,
        templateStableKey: true,
        templateSnapshotJson: true,
      },
    });
    if (!origin) throw new Error("The originating Record was not found.");
    if (!origin.logAttachmentId || origin.logAttachmentId !== attachment.id) {
      throw new Error("A recheck uses the originating Log attachment.");
    }
    if (origin.departmentId !== attachment.departmentId) {
      throw new Error("A recheck stays in the originating department.");
    }
    const pinned = parseLogSubmissionSnapshot(origin.templateSnapshotJson);
    if (!pinned) throw new Error("The originating Record has no pinned definition.");
    const link = followUpRecordDecision({
      originStableKey: origin.templateStableKey,
      nextStableKey: pinned.catalog.stableKey,
      originId: origin.id,
      nextId: "new",
    });
    if (!link.ok) throw new Error(link.reason);
    governing = {
      id: origin.catalogDefinitionId ?? pinned.catalog.id,
      stableKey: pinned.catalog.stableKey,
      version: pinned.catalog.version,
      name: pinned.catalog.name,
      description: pinned.catalog.description,
      instructions: pinned.catalog.instructions,
      purposeType: pinned.catalog.purposeType,
      category: pinned.catalog.category,
      recommendedCadence: pinned.catalog.recommendedCadence,
      fields: pinned.catalog.fields as typeof catalog.fields,
      rulesJson: pinned.catalog.rules,
      passingScore: pinned.catalog.passingScore ?? null,
      criticalFailureForcesFailure: pinned.catalog.criticalFailureForcesFailure === true,
      sections: pinned.catalog.sections ?? [],
      repeatingGroups: pinned.catalog.repeatingGroups ?? [],
      calculations: pinned.catalog.calculations ?? [],
    };
  }

  const fields = mapFields(governing.fields);
  const rules = parseCatalogEvidenceRules(governing.rulesJson);
  const provisional = validateEvidenceSubmission({
    fields,
    values: input.values,
    correctiveActionText: input.correctiveActionText,
    rules,
  });
  const visibleForMedia = new Set(
    fields
      .filter(
        (field) =>
          provisional.visibleFieldKeys.includes(field.fieldKey) &&
          isEvidenceMediaFieldType(field.fieldType),
      )
      .map((field) => field.fieldKey),
  );
  const preparedMedia = prepareEvidenceMedia(
    (input.media ?? []).filter((item) => visibleForMedia.has(item.fieldKey)),
    visibleForMedia,
  );
  if (!preparedMedia.ok) throw new Error(preparedMedia.message);
  for (const item of preparedMedia.items) {
    const field = fields.find((row) => row.fieldKey === item.fieldKey);
    if (field && field.fieldType !== item.kind) {
      throw new Error("An attachment does not match its field type.");
    }
  }
  const validation = validateEvidenceSubmission({
    fields,
    values: input.values,
    correctiveActionText: input.correctiveActionText,
    rules,
    providedMediaFieldKeys: preparedMedia.items.map((item) => item.fieldKey),
  });
  if (!validation.valid) {
    throw new Error(validation.errors.map((e) => e.message).join(" "));
  }
  const groups = parseRepeatingGroups(governing.repeatingGroups);
  if (input.recordedOnline === false && (groups.length || parseCalculations(governing.calculations).length)) {
    throw new Error("This form uses repeated readings or calculations. Open it online to submit.");
  }
  const repeat = validateRepeatSubmission({
    groups,
    rows: input.repeatRows ?? [],
  });
  if (repeat.errors.length > 0) throw new Error(repeat.errors.join(" "));
  if (repeat.correctiveActionRequired && !input.correctiveActionText?.trim()) {
    throw new Error(repeat.reasons[0] ? `Corrective action is required: ${repeat.reasons[0]}` : "Corrective action is required.");
  }
  const visibleValues = dropHiddenFieldValues(validation.normalizedValues, validation.visibleFieldKeys);
  const inspectionScore = evaluateInspectionScore({
    purposeType: governing.purposeType,
    passingScore: governing.passingScore,
    criticalFailureForcesFailure: governing.criticalFailureForcesFailure,
    sections: parseInspectionSections(governing.sections),
    fields: governing.fields,
    values: visibleValues,
    visibleFieldKeys: validation.visibleFieldKeys,
  });
  const recordOutOfStandard =
    validation.outOfStandard ||
    repeat.outOfStandard ||
    inspectionFailureMarksOutOfStandard(inspectionScore?.outcome);
  for (const item of preparedMedia.items) {
    if (!visibleValues.some((value) => value.fieldKey === item.fieldKey)) {
      visibleValues.push({
        fieldKey: item.fieldKey,
        valueText: item.kind === "SIGNATURE" ? "Signature" : item.originalFilename,
      });
    }
  }
  const visibleFields = fields.filter((field) => validation.visibleFieldKeys.includes(field.fieldKey));

  const target = normalizeAttachmentTarget({
    kind: attachment.targetKind,
    assetId: attachment.assetId,
    spaceId: attachment.spaceId,
    unitId: attachment.unitId,
    targetDepartmentId: attachment.targetDepartmentId,
  });

  const isFollowUp = Boolean(followsRecordId);
  if (input.adHoc && !isFollowUp && attachment.timingMode !== "AD_HOC" && !attachment.allowAdHoc) {
    throw new Error("This assignment does not accept as-needed entries.");
  }
  const isAdHoc = input.adHoc === true || attachment.timingMode === "AD_HOC" || isFollowUp;
  const scheduleKind = mapTimingModeToScheduleKind(isAdHoc && !isFollowUp ? "AD_HOC" : attachment.timingMode);
  if (isAdHoc && !isFollowUp && input.requirementKey?.trim()) {
    throw new Error("An as-needed entry cannot fill a scheduled check.");
  }
  const requirementKey =
    isFollowUp
      ? `followup|${followsRecordId}|${cuidLike().slice(0, 8)}`
      : input.requirementKey?.trim() ||
        (isAdHoc
          ? `adhoc|${attachment.stableKey}|${input.operationalDateKey}|${cuidLike().slice(0, 8)}`
          : null);
  if (!requirementKey) {
    throw new Error("requirementKey is required for scheduled Log submissions.");
  }

  const completedSlot = (db: Db) =>
    db.operationalEvidenceRecord.findFirst({
      where: {
        facilityId: input.facilityId,
        OR: [{ logRequirementKey: requirementKey }, { requirementKey }],
        status: {
          in: ["COMPLETED", "COMPLETED_WITH_CORRECTIVE_ACTION", "NEEDS_REVIEW"],
        },
      },
      select: { id: true },
    });
  // Fast rejection before preparing or storing any media.
  if (!isAdHoc) {
    if (await completedSlot(client)) {
      // Another copy may have committed between the command and slot reads.
      const concurrent = clientCommandId ? await findCommand(clientCommandId) : null;
      if (concurrent) return verifiedRetry(concurrent, intent);
      throw new ScheduledLogTaken();
    }
  }

  const snapshot = buildCanonicalLogSubmissionSnapshot({
    catalog: {
      id: governing.id,
      stableKey: governing.stableKey,
      version: governing.version,
      name: governing.name,
      description: governing.description,
      instructions: governing.instructions,
      purposeType: governing.purposeType,
      category: governing.category,
      recommendedCadence: governing.recommendedCadence,
      passingScore: governing.passingScore,
      criticalFailureForcesFailure: governing.criticalFailureForcesFailure,
      sections: parseInspectionSections(governing.sections),
      fields: governing.fields.map((f) => ({
        fieldKey: f.fieldKey,
        label: f.label,
        fieldType: f.fieldType,
        isRequired: f.isRequired,
        displaySequence: f.displaySequence,
        helpText: f.helpText,
        unitLabel: f.unitLabel,
        minNumber: f.minNumber,
        maxNumber: f.maxNumber,
        allowedSelections: f.allowedSelections,
        correctiveActionTrigger: f.correctiveActionTrigger,
        correctiveActionRequired: f.correctiveActionRequired,
        sectionKey: "sectionKey" in f ? (f.sectionKey ?? null) : null,
        scoreWeight: "scoreWeight" in f ? (f.scoreWeight ?? null) : null,
        critical: "critical" in f ? f.critical === true : false,
        creditValues: "creditValues" in f ? (f.creditValues ?? []) : [],
      })),
      rules,
      repeatingGroups: parseRepeatingGroups(governing.repeatingGroups),
      calculations: Array.isArray(governing.calculations) ? governing.calculations : [],
    },
    attachment: {
      id: attachment.id,
      stableKey: attachment.stableKey,
      departmentId: attachment.departmentId,
      status: attachment.status,
      localDisplayLabel: attachment.localDisplayLabel,
      localInstructions: attachment.localInstructions,
      timingMode: attachment.timingMode,
      targetKind: attachment.targetKind,
      target: target.target,
      cycleStableKeys: attachment.cycleSelections.map((c) => c.cycleStableKey),
      dailyWindows: attachment.dailyWindows.map((w) => ({
        label: w.label,
        startLocal: w.startLocal,
        endLocal: w.endLocal,
        displaySequence: w.displaySequence,
      })),
      calendar:
        attachment.timingMode === "CALENDAR"
          ? {
              cadence: attachment.calendarCadence,
              daysOfWeek: attachment.calendarDaysOfWeek,
              dayOfMonth: attachment.calendarDayOfMonth,
              dueTimeLocal: attachment.calendarDueTimeLocal,
            }
          : null,
      allowAdHoc: attachment.allowAdHoc,
    },
    timingContext: {
      scheduleKind,
      cycleStableKey: isFollowUp ? null : (input.cycleStableKey ?? null),
      cycleLabel: isFollowUp ? null : (input.cycleLabel ?? null),
      windowStartLocal: isFollowUp ? null : (input.windowStartLocal ?? null),
      windowEndLocal: isFollowUp ? null : (input.windowEndLocal ?? null),
      windowOrdinal: isFollowUp ? null : (input.windowOrdinal ?? null),
    },
  });

  const occurredAt = toDate(input.occurredAt);
  const recordedOnline = input.recordedOnline !== false;
  const correctiveActionText = input.correctiveActionText?.trim() || null;
  const status = resolveRecordStatus({
    outOfStandard: recordOutOfStandard,
    correctiveActionText,
    allowNeedsReview: input.allowNeedsReview === true || validation.needsReview,
  });
  const recordedByUserId = actor.userId;

  const purposeType = governing.purposeType as OperationalTemplatePurposeType;
  const recordId = cuidLike();
  const mediaStore = input.mediaStore ?? getEvidenceMediaStore();
  if (preparedMedia.items.length > 0 && !mediaStore) {
    throw new Error(EVIDENCE_STORAGE_UNAVAILABLE);
  }
  let storedKeys: string[] = [];
  const attachmentRows = preparedMedia.items.map((item, index) => {
    const id = newEvidenceAttachmentId();
    const storageKey = evidenceMediaStorageKey({
      facilityId: input.facilityId,
      recordId,
      attachmentId: id,
      extension: item.extension,
    });
    return { id, item, storageKey, displaySequence: (index + 1) * 10 };
  });

  try {
    if (attachmentRows.length > 0) {
      if (!mediaStore) throw new Error(EVIDENCE_STORAGE_UNAVAILABLE);
      storedKeys = await putEvidenceObjects(
        mediaStore,
        attachmentRows.map((row) => ({
          storageKey: row.storageKey,
          bytes: row.item.bytes,
          contentType: row.item.contentType,
        })),
      );
    }
    const created = await persistCanonicalEvidenceRecord(client, async (tx) => {
      if (!isAdHoc) {
        await lockLogWrite(tx, "scheduled", input.facilityId, requirementKey);
        // The other device may have committed after the early lookup. Throw
        // to clean up this attempt's media and skip the notification outbox.
        if (await completedSlot(tx)) throw new ScheduledLogTaken();
      }
      const operatorPeriodId = await operatorPeriodIdForCreate(tx, accessScope);
      if (("operatorPeriodId" in period ? period.operatorPeriodId : null) !== operatorPeriodId) {
        throw new Error("The Department operator changed. Reload this check.");
      }
      // Room context describes an equipment reading. Retain the exclusive assignment
      // target and never stamp a queued entry with the room found at sync time.
      const equipmentRoom = target.assetId && recordedOnline
        ? await equipmentRoomAtSubmission(tx, input.facilityId, input.departmentId, target.assetId)
        : null;
      return tx.operationalEvidenceRecord.create({
      data: {
        id: recordId,
        operatorPeriodId,
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        logAttachmentId: attachment.id,
        attachmentStableKey: attachment.stableKey,
        catalogDefinitionId: governing.id,
        templateStableKey: governing.stableKey,
        templateVersion: governing.version,
        templateName: attachment.localDisplayLabel?.trim() || governing.name,
        purposeType,
        requirementKey,
        logRequirementKey: isAdHoc ? null : requirementKey,
        operationalDate: facilityLocalDateToServiceDate(input.operationalDateKey),
        scheduleKind,
        cycleStableKey: isFollowUp ? null : (input.cycleStableKey ?? null),
        cycleLabel: isFollowUp ? null : (input.cycleLabel ?? null),
        windowStartLocal: isFollowUp ? null : (input.windowStartLocal ?? null),
        windowEndLocal: isFollowUp ? null : (input.windowEndLocal ?? null),
        unitId: target.unitId,
        spaceId: target.spaceId,
        placeLabelSnapshot: target.assetId ? equipmentRoom?.name ?? null : await placeLabelAtSubmission(tx, {
          facilityId: input.facilityId,
          spaceId: target.spaceId,
          supplied: input.placeLabelSnapshot,
        }),
        assetId: target.assetId,
        followsRecordId,
        status,
        outOfStandard: recordOutOfStandard,
        correctiveActionText,
        correctiveActionAt: correctiveActionText ? now : null,
        correctiveActionByUserId: correctiveActionText ? recordedByUserId : null,
        correctiveActionByEmployeeId: correctiveActionText ? actor.employeeId : null,
        occurredAt,
        recordedAt: now,
        synchronizedAt: recordedOnline ? now : null,
        recordedOnline,
        clientCommandId,
        deviceBoundUnitId: input.deviceBoundUnitId ?? null,
        recordedByUserId,
        recordedByEmployeeId: actor.employeeId,
        recordedByLabel: actor.label,
        ...(actingContext ? partnerActingColumns(actingContext) : {}),
        templateSnapshotJson: snapshotToPrismaJson(
          {
            ...legacyCompatibleTemplateFields(snapshot),
            ...(equipmentRoom ? { equipmentRoomId: equipmentRoom.id } : {}),
            ...(intent ? { submissionIntent: intent } : {}),
          },
        ),
        values: {
          create: [
            ...buildValueRows(visibleFields, visibleValues, validation.fieldOutOfStandard),
            ...repeat.rows.flatMap((row) =>
              row.cells.map((cell) => ({
                fieldKey: cell.columnKey,
                label: cell.label,
                fieldType: cell.fieldType as TemplateFieldSnapshot["fieldType"],
                valueText: cell.valueText,
                valueNumber: cell.valueNumber,
                valueBoolean: cell.valueBoolean,
                valueDateTime: null,
                valueSelections: cell.valueSelections,
                outOfStandard: cell.outOfStandard,
                groupKey: row.groupKey,
                rowKey: row.rowKey,
                rowSequence: row.rowSequence,
              })),
            ),
          ],
        },
        attachments: {
          create: attachmentRows.map((row) => ({
            id: row.id,
            facilityId: input.facilityId,
            fieldKey: row.item.fieldKey,
            kind: row.item.kind,
            storageKey: row.storageKey,
            originalFilename: row.item.originalFilename,
            contentType: row.item.contentType,
            sizeBytes: row.item.sizeBytes,
            displaySequence: row.displaySequence,
            uploadedByUserId: recordedByUserId,
            uploadedByEmployeeId: actor.employeeId,
            uploadedByLabel: actor.label,
          })),
        },
      },
      include: { values: true, corrections: true },
      });
    },
  );
    return created;
  } catch (err) {
    if (mediaStore) {
      await Promise.all(storedKeys.map((storageKey) => mediaStore.remove(storageKey)));
    }
    if (clientCommandId && (err instanceof ScheduledLogTaken || isUniqueViolation(err))) {
      const again = await findCommand(clientCommandId);
      if (again) return verifiedRetry(again, intent);
    }
    throw err;
  }
}


async function persistCanonicalEvidenceRecord<
  T extends {
    id: string;
    facilityId: string;
    departmentId: string;
    outOfStandard: boolean;
    occurredAt: Date;
    operationalDate: Date;
    unitId: string | null;
    spaceId: string | null;
    assetId: string | null;
    placeLabelSnapshot: string | null;
    templateName: string;
  },
>(client: Db, create: (tx: Db) => Promise<T>): Promise<T> {
  const owns = typeof (client as PrismaClient).$transaction === "function";
  const write = async (tx: Db) => {
    const record = await create(tx);
    const outboxId = await enqueueEvidenceFailed(tx as Prisma.TransactionClient, record);
    return { record, outboxId };
  };
  if (!owns) return (await write(client)).record;
  const written = await (client as PrismaClient).$transaction((tx) => write(tx));
  if (written.outboxId) {
    try {
      await processNotificationOutboxRow(client as PrismaClient, { outboxId: written.outboxId });
    } catch {
      // The Record is committed. The outbox row stays retryable.
    }
  }
  return written.record;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}
