/**
 * Canonical completed Log record presentation from OperationalEvidenceRecord + snapshot.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { sessionUserIdForFk } from "@/lib/auth";
import { isFacilityAdministratorRole } from "@/lib/facility-admin";
import { operationPeriodWhere, withOperatorPeriod, type OperatorPeriodWhere } from "@/lib/department-authority/operator-period";

import type { FacilitySession } from "@/lib/auth";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { loadEvidenceRecordDetail } from "@/lib/operational-evidence";
import { getFacilityServiceDate, loadFacilityTimezone, toServiceDateKey } from "@/lib/operational-time";
import { attachmentWhereOn } from "./effective-from";

import { evidenceCanCreateIssue } from "./evidence-rules";
import { scoreInspectionSnapshot, type InspectionScore } from "./inspection-score";
import { formatEvidenceFieldDisplay, recordTimestampFormat } from "./evidence-field-display";
import { readDisplaySnapshot, type LogSubmissionSnapshotV2 } from "./snapshot";
import { productStatusFromEvidenceStatus } from "./run-presentation";
import { formatLocalTime12h } from "./timing-display";
import { resolveAttachmentTargetLabel } from "./target-labels";

export type CorrectionField = {
  fieldKey: string;
  fieldType: string;
  label: string;
  isRequired: boolean;
  unitLabel: string | null;
  allowedSelections: string[];
  raw: string;
  selections: string[];
};

export type RunLogRecordView = {
  id: string;
  displayName: string;
  catalogDefinitionName: string;
  catalogVersion: number | null;
  targetLabel: string;
  departmentName: string;
  timingContextLabel: string;
  statusLabel: string;
  isException: boolean;
  needsSupervisorReview: boolean;
  completedAtLabel: string;
  completedByLabel: string | null;
  operationalDateKey: string;
  catalogInstructions: string | null;
  localInstructions: string | null;
  correctiveActionText: string | null;
  inspection: InspectionScore | null;
  departmentId: string;
  logAttachmentId: string | null;
  assetId: string | null;
  unitId: string | null;
  canCreateIssue: boolean;
  followsRecordId: string | null;
  canRecheck: boolean;
  followsRecordSummary: {
    id: string;
    label: string;
    displayValue: string;
    atLabel: string;
  } | null;
  followUps: Array<{
    id: string;
    displayValue: string;
    atLabel: string;
    statusLabel: string;
  }>;
  amendments: Array<{ id: string; reason: string; atLabel: string; byLabel: string | null }>;
  attachments: Array<{
    id: string;
    fieldKey: string | null;
    kind: string;
    originalFilename: string | null;
    contentType: string;
    uploadedByLabel: string | null;
    createdAtLabel: string;
  }>;
  fields: Array<{
    presentationKey: string;
    editor: CorrectionField | null;
    groupKey: string | null;
    rowKey: string | null;
    fieldKey: string;
    label: string;
    displayValue: string;
    rangeLabel: string | null;
    outOfStandard: boolean;
  }>;
};

function parseSnapshot(raw: unknown): LogSubmissionSnapshotV2 | null {
  return readDisplaySnapshot(raw);
}

type SavedValue = {
  groupKey?: string;
  rowKey?: string;
  rowSequence?: number;
  fieldKey: string;
  fieldType: string;
  label: string;
  valueText: string | null;
  valueNumber: number | null;
  valueBoolean: boolean | null;
  valueSelections: string[];
  outOfStandard: boolean;
};

/** A column key is unique only within its group. The snapshot supplies units and order. */
export function presentSavedRecordFields(values: readonly SavedValue[], rawSnapshot: unknown): RunLogRecordView["fields"] {
  const catalog = parseSnapshot(rawSnapshot)?.catalog;
  const groups = new Map(catalog?.repeatingGroups?.map((g) => [g.groupKey, g]));
  const scalars = new Map(catalog?.fields?.map((f) => [f.fieldKey, f]));
  const prepared = values.map((value) => {
    const group = value.groupKey ? groups.get(value.groupKey) : null;
    const field = value.groupKey
      ? group?.columns.find((column) => column.columnKey === value.fieldKey)
      : scalars.get(value.fieldKey);
    return { value, group, field };
  });
  prepared.sort((a, b) =>
    Number(Boolean(a.value.groupKey)) - Number(Boolean(b.value.groupKey)) ||
    (a.group?.displaySequence ?? 0) - (b.group?.displaySequence ?? 0) ||
    (a.value.groupKey ?? "").localeCompare(b.value.groupKey ?? "") ||
    (a.value.rowSequence ?? 0) - (b.value.rowSequence ?? 0) ||
    (a.value.rowKey ?? "").localeCompare(b.value.rowKey ?? "") ||
    (a.field?.displaySequence ?? Number.MAX_SAFE_INTEGER) - (b.field?.displaySequence ?? Number.MAX_SAFE_INTEGER) ||
    a.value.fieldKey.localeCompare(b.value.fieldKey)
  );
  const rowNumbers = new Map<string, Map<string, number>>();
  return prepared.map(({ value, group, field }) => {
    const groupKey = value.groupKey || null;
    const rowKey = value.rowKey || null;
    let label = groupKey ? value.label : field?.label ?? value.label;
    if (groupKey) {
      const seen = rowNumbers.get(groupKey) ?? new Map<string, number>();
      if (!seen.has(rowKey ?? "")) seen.set(rowKey ?? "", seen.size + 1);
      rowNumbers.set(groupKey, seen);
      label = `${group?.label || groupKey} · Row ${seen.get(rowKey ?? "")} · ${label}`;
    }
    const scalar = groupKey ? undefined : scalars.get(value.fieldKey);
    const numeric = value.fieldType === "NUMBER" || value.fieldType === "TEMPERATURE";
    const binary = value.fieldType === "YES_NO" || value.fieldType === "ATTESTATION";
    const raw = numeric && value.valueNumber != null ? String(value.valueNumber) :
      binary && value.valueBoolean != null ? (value.valueBoolean ? "YES" : "NO") :
      value.valueText ?? value.valueSelections[0] ?? "";
    return {
      editor: groupKey ? null : {
        fieldKey: value.fieldKey, fieldType: value.fieldType, label,
        unitLabel: scalar?.unitLabel ?? null,
        isRequired: scalar?.isRequired ?? false, allowedSelections: scalar?.allowedSelections ?? [],
        raw, selections: value.valueSelections,
      },
      presentationKey: JSON.stringify([groupKey, rowKey, value.fieldKey]),
      groupKey, rowKey, fieldKey: value.fieldKey, label,
      displayValue: formatEvidenceFieldDisplay({ ...value, unitLabel: field?.unitLabel }),
      rangeLabel: field ? rangeFromSnapshotField(field) : null,
      outOfStandard: value.outOfStandard,
    };
  });
}

function linkedReading(values: readonly SavedValue[], snapshot: unknown): string {
  const fields = presentSavedRecordFields(values, snapshot);
  const measurements = new Set(values.filter((v) => v.valueNumber != null).map((v) =>
    JSON.stringify([v.groupKey || null, v.rowKey || null, v.fieldKey])
  ));
  const first = fields.find((f) => !f.groupKey && measurements.has(f.presentationKey)) ??
    fields.find((f) => measurements.has(f.presentationKey)) ??
    fields.find((f) => f.displayValue !== "—");
  return first ? (first.groupKey ? `${first.label} · ${first.displayValue}` : first.displayValue) : "Recorded";
}

function rangeFromSnapshotField(field: {
  minNumber?: number | null;
  maxNumber?: number | null;
  unitLabel?: string | null;
}): string | null {
  if (field.minNumber == null && field.maxNumber == null) return null;
  const unit = field.unitLabel?.trim() ?? "";
  if (field.minNumber != null && field.maxNumber != null) {
    return `${field.minNumber}${unit}–${field.maxNumber}${unit}`;
  }
  if (field.minNumber != null) return `≥ ${field.minNumber}${unit}`;
  return `≤ ${field.maxNumber}${unit}`;
}

export async function loadRunLogRecordView(input: {
  client: PrismaClient;
  session: FacilitySession;
  facilityId: string;
  recordId: string;
}) {
  if (!isCanonicalLogsEnabled()) return null;

  const stub = await input.client.operationalEvidenceRecord.findFirst({
    where: { id: input.recordId, facilityId: input.facilityId },
    select: {
      id: true,
      departmentId: true,
      department: { select: { name: true } },
    },
  });
  if (!stub) return null;

  // Authority via existing detail loader (throws/denies if cannot view).
  let detail;
  try {
    detail = await loadEvidenceRecordDetail({
      session: input.session,
      facilityId: input.facilityId,
      departmentId: stub.departmentId,
      recordId: stub.id,
    });
  } catch {
    return null;
  }

  const view = await composeRunLogRecordView({
    client: input.client,
    facilityId: input.facilityId,
    relatedPeriod: isFacilityAdministratorRole(input.session.role) ? {} :
      await operationPeriodWhere(input.client, { facilityId: input.facilityId, departmentId: stub.departmentId }),
    relatedOwner: detail.canViewDepartment ? {} : input.session.authKind === "employee"
      ? { recordedByEmployeeId: input.session.uid }
      : sessionUserIdForFk(input.session)
        ? { recordedByUserId: input.session.uid }
        : { id: { in: [] } },
    stub: { ...detail.record, department: stub.department },
    values: detail.record.values,
    corrections: detail.record.corrections,
  });
  // Bind the displayed status and values to the same authorized revision.
  return { ...view, status: detail.record.status, revision: detail.record.updatedAt.toISOString() };
}

export async function loadDepartmentScopedRunLogRecordView(input: {
  client: PrismaClient;
  facilityId: string;
  departmentId: string;
  recordId: string;
}): Promise<RunLogRecordView | null> {
  if (!input.departmentId) {
    throw new Error("Partner Log reads require a Department.");
  }
  if (!isCanonicalLogsEnabled()) return null;

  const relatedPeriod = await operationPeriodWhere(input.client, input);
  const row = await input.client.operationalEvidenceRecord.findFirst({
    where: withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
      id: input.recordId,
      facilityId: input.facilityId,
      departmentId: input.departmentId,
    }, relatedPeriod),
    select: {
      id: true,
      departmentId: true,
      logAttachmentId: true,
      templateName: true,
      templateVersion: true,
      status: true,
      outOfStandard: true,
      correctiveActionText: true,
      occurredAt: true,
      recordedAt: true,
      recordedByLabel: true,
      operationalDate: true,
      cycleLabel: true,
      windowStartLocal: true,
      windowEndLocal: true,
      unitId: true,
      spaceId: true,
      assetId: true,
      followsRecordId: true,
      templateSnapshotJson: true,
      department: { select: { name: true } },
      values: { orderBy: { fieldKey: "asc" } },
      corrections: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!row) return null;
  return composeRunLogRecordView({
    client: input.client,
    facilityId: input.facilityId,
    relatedPeriod,
    relatedOwner: {},
    stub: row,
    values: row.values,
    corrections: row.corrections,
  });
}

async function composeRunLogRecordView(input: {
  relatedPeriod: OperatorPeriodWhere;
  relatedOwner: Prisma.OperationalEvidenceRecordWhereInput;
  client: PrismaClient;
  facilityId: string;
  stub: {
    id: string;
    departmentId: string;
    logAttachmentId: string | null;
    templateName: string;
    templateVersion: number | null;
    status: string;
    outOfStandard: boolean;
    correctiveActionText: string | null;
    occurredAt: Date;
    recordedByLabel: string | null;
    operationalDate: Date;
    cycleLabel: string | null;
    windowStartLocal: string | null;
    windowEndLocal: string | null;
    unitId: string | null;
    spaceId: string | null;
    assetId: string | null;
    followsRecordId: string | null;
    templateSnapshotJson: unknown;
    department: { name: string };
  };
  values: SavedValue[];
  corrections: Array<{
    id: string;
    reason: string;
    createdAt: Date;
    correctedByLabel: string | null;
  }>;
}): Promise<RunLogRecordView> {
  const stub = input.stub;
  const timezone = await loadFacilityTimezone(input.client, input.facilityId);
  const timestamp = recordTimestampFormat(timezone);
  const snapshot = parseSnapshot(stub.templateSnapshotJson);
  const catalogName = snapshot?.catalog.name ?? stub.templateName;
  const displayName =
    snapshot?.attachment.localDisplayLabel?.trim() || catalogName;

  let targetLabel = "Target";
  if (snapshot?.attachment.target) {
    const resolved = await resolveAttachmentTargetLabel(input.client, {
      facilityId: input.facilityId,
      targetKind: snapshot.attachment.targetKind,
      assetId:
        snapshot.attachment.target.kind === "ASSET"
          ? snapshot.attachment.target.assetId
          : stub.assetId,
      spaceId:
        snapshot.attachment.target.kind === "SPACE"
          ? snapshot.attachment.target.spaceId
          : stub.spaceId,
      unitId:
        snapshot.attachment.target.kind === "UNIT"
          ? snapshot.attachment.target.unitId
          : stub.unitId,
      targetDepartmentId:
        snapshot.attachment.target.kind === "DEPARTMENT"
          ? snapshot.attachment.target.departmentId
          : null,
    });
    // Prefer snapshot-era labels when live resolve fails (moved/retired targets).
    targetLabel = resolved?.title ?? targetLabel;
  } else if (stub.assetId || stub.spaceId || stub.unitId) {
    const resolved = await resolveAttachmentTargetLabel(input.client, {
      facilityId: input.facilityId,
      targetKind: stub.assetId ? "ASSET" : stub.spaceId ? "SPACE" : "UNIT",
      assetId: stub.assetId,
      spaceId: stub.spaceId,
      unitId: stub.unitId,
    });
    targetLabel = resolved?.title ?? targetLabel;
  }

  const timingContextLabel = stub.cycleLabel
    ? stub.cycleLabel
    : stub.windowStartLocal && stub.windowEndLocal
      ? `${formatLocalTime12h(stub.windowStartLocal)}–${formatLocalTime12h(stub.windowEndLocal)}`
      : snapshot?.timingContext.cycleLabel ?? "";

  const status = productStatusFromEvidenceStatus(stub.status, stub.outOfStandard);
  const attachmentRows = await input.client.operationalEvidenceAttachment.findMany({
    where: { facilityId: input.facilityId, recordId: stub.id },
    orderBy: { displaySequence: "asc" },
    select: {
      id: true,
      fieldKey: true,
      kind: true,
      originalFilename: true,
      contentType: true,
      uploadedByLabel: true,
      createdAt: true,
    },
  });

  const followUpRows = await input.client.operationalEvidenceRecord.findMany({
    where: withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
      facilityId: input.facilityId, departmentId: stub.departmentId,
      logAttachmentId: stub.logAttachmentId, followsRecordId: stub.id,
      ...input.relatedOwner,
    }, input.relatedPeriod),
    select: {
      id: true,
      status: true,
      outOfStandard: true,
      occurredAt: true,
      templateSnapshotJson: true,
      values: true,
    },
    orderBy: { recordedAt: "asc" },
  });
  const followUps = followUpRows.map((row) => {
    const status = productStatusFromEvidenceStatus(row.status, row.outOfStandard);
    return {
      id: row.id,
      displayValue: linkedReading(row.values, row.templateSnapshotJson),
      atLabel: timestamp.format(row.occurredAt),
      statusLabel: row.outOfStandard ? status.label : "In standard",
    };
  });

  const activeAttachment = stub.logAttachmentId && stub.outOfStandard
    ? await input.client.logAttachment.findFirst({
        where: {
          id: stub.logAttachmentId,
          facilityId: input.facilityId,
          departmentId: stub.departmentId,
          catalogDefinition: { status: "PUBLISHED" },
          ...attachmentWhereOn(getFacilityServiceDate(timezone)),
        },
        select: { id: true },
      })
    : null;

  let followsRecordSummary: RunLogRecordView["followsRecordSummary"] = null;
  if (stub.followsRecordId) {
    const origin = await input.client.operationalEvidenceRecord.findFirst({
      where: withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
        id: stub.followsRecordId, facilityId: input.facilityId,
        departmentId: stub.departmentId, logAttachmentId: stub.logAttachmentId,
        ...input.relatedOwner,
      }, input.relatedPeriod),
      select: {
        id: true,
        templateName: true,
        occurredAt: true,
        templateSnapshotJson: true,
        values: true,
      },
    });
    if (origin) {
      const originSnapshot = parseSnapshot(origin.templateSnapshotJson);
      followsRecordSummary = {
        id: origin.id,
        label: originSnapshot?.catalog.name ?? origin.templateName,
        displayValue: linkedReading(origin.values, origin.templateSnapshotJson),
        atLabel: timestamp.format(origin.occurredAt),
      };
    }
  }

  const fields = presentSavedRecordFields(input.values, stub.templateSnapshotJson);

  return {
    id: stub.id,
    displayName,
    catalogDefinitionName: catalogName,
    catalogVersion: snapshot?.catalog.version ?? stub.templateVersion,
    targetLabel,
    departmentName: stub.department.name,
    timingContextLabel,
    statusLabel: status.label,
    isException: status.exception,
    needsSupervisorReview: stub.status === "NEEDS_REVIEW",
    completedAtLabel: timestamp.format(stub.occurredAt),
    completedByLabel: stub.recordedByLabel,
    operationalDateKey: toServiceDateKey(stub.operationalDate),
    catalogInstructions: snapshot?.catalog.instructions ?? null,
    localInstructions: snapshot?.attachment.localInstructions ?? null,
    correctiveActionText: stub.correctiveActionText,
    inspection: scoreInspectionSnapshot({
      snapshot,
      values: input.values
        .filter((value) => !("groupKey" in value) || !value.groupKey)
        .map((value) => ({
        fieldKey: value.fieldKey,
        valueText: value.valueText,
        valueNumber: value.valueNumber,
        valueBoolean: value.valueBoolean,
        valueSelections: value.valueSelections,
      })),
    }),
    departmentId: stub.departmentId,
    logAttachmentId: stub.logAttachmentId,
    assetId: stub.assetId,
    unitId: stub.unitId,
    canCreateIssue: evidenceCanCreateIssue(stub),
    followsRecordId: followsRecordSummary?.id ?? null,
    canRecheck: Boolean(activeAttachment && stub.outOfStandard),
    followsRecordSummary,
    followUps,
    amendments: input.corrections.map((c) => ({
      id: c.id,
      reason: c.reason,
      atLabel: timestamp.format(c.createdAt),
      byLabel: c.correctedByLabel,
    })),
    attachments: attachmentRows.map((row) => ({
      id: row.id,
      fieldKey: row.fieldKey,
      kind: row.kind,
      originalFilename: row.originalFilename,
      contentType: row.contentType,
      uploadedByLabel: row.uploadedByLabel,
      createdAtLabel: timestamp.format(row.createdAt),
    })),
    fields,
  };
}
