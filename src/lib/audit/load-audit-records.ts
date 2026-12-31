/**
 * Batch loader for Record audit.
 * Segments, bindings, Records, waivers, and place names are loaded once for the range.
 * Slot composition happens in memory.
 */

import type { OperationalEvidenceFieldValue, Prisma, PrismaClient } from "@prisma/client";

import type { AppRole } from "@/lib/access";
import { loadRecordHistoryScope } from "@/lib/audit/record-history-scope";
import { enumerateServiceDateKeys } from "@/lib/canonical-logs/expectation-history";
import { serializeEvidenceFieldForCsv, formatEvidenceFieldDisplay } from "@/lib/canonical-logs/evidence-field-display";
import { scoreInspectionSnapshotJson } from "@/lib/canonical-logs/inspection-score";
import { loadPublishedCyclesForLogsDateRange } from "@/lib/canonical-logs/load-published-cycles-for-logs";
import { parseLogSubmissionSnapshot, readDisplaySnapshot } from "@/lib/canonical-logs/snapshot";
import { parseRepeatingGroups, evaluateCalculations, parseCalculations, type RepeatRowInput } from "@/lib/canonical-logs/template-structure";
import { mapReviewAttachmentSegments } from "@/lib/operational-review/review-fact-maps";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  loadFacilityTimezone,
  resolveFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";

import { auditOperationalRecords, type AuditRecordFact, type AuditRecordResult } from "./audit-records";
import type { PlaceNameChangeFact } from "./place-name";

type Db = PrismaClient | Prisma.TransactionClient;

export async function loadAuditOperationalRecords(
  client: Db,
  input: {
    facilityId: string;
    departmentId: string;
    viewerRole?: AppRole;
    fromDateKey: string;
    toDateKey: string;
    catalogStableKey?: string | null;
    now?: Date;
  },
): Promise<AuditRecordResult> {
  const now = input.now ?? new Date();
  const timezone = resolveFacilityTimezone(
    await loadFacilityTimezone(client as PrismaClient, input.facilityId),
  );
  const todayKey = toServiceDateKey(getFacilityServiceDate(timezone, now));
  const startDate = facilityLocalDateToServiceDate(input.fromDateKey);
  const endExclusive = facilityLocalDateToServiceDate(shiftDate(input.toDateKey, 1));

  const scope = await loadRecordHistoryScope(client, {
    facilityId: input.facilityId, departmentIds: [input.departmentId], todayKey,
    dates: enumerateServiceDateKeys(input.fromDateKey, input.toDateKey),
    viewerRole: input.viewerRole,
  });

  const [attachments, records, waivers, placeNames, spaces, publishedCyclesByDate] = await Promise.all([
    client.logAttachment.findMany({
      where: { facilityId: input.facilityId, departmentId: input.departmentId },
      include: {
        asset: { select: { name: true, assetCode: true, departmentId: true, unit: { select: { facilityId: true } } } },
        dailyWindows: { orderBy: { displaySequence: "asc" } },
        cycleSelections: { orderBy: { displaySequence: "asc" } },
        catalogDefinition: { include: { fields: { orderBy: { displaySequence: "asc" } } } },
      },
    }),
    client.operationalEvidenceRecord.findMany({
      where: {
        ...scope?.evidenceWhere,
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        operationalDate: { gte: startDate, lt: endExclusive },
      },
      include: {
        values: { orderBy: { fieldKey: "asc" } },
        corrections: { orderBy: { createdAt: "asc" } },
      },
    }),
    client.operationalRecordWaiver.findMany({
      where: {
        ...scope?.waiverWhere,
        facilityId: input.facilityId,
        departmentId: input.departmentId,
        operationalDate: { gte: startDate, lt: endExclusive },
      },
    }),
    client.placeNameChange.findMany({
      where: { facilityId: input.facilityId },
    }),
    client.unitSpace.findMany({
      where: { facilityId: input.facilityId },
      select: { id: true, name: true },
    }),
    loadPublishedCyclesForLogsDateRange({
      client,
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      fromDateKey: input.fromDateKey,
      toDateKey: input.toDateKey,
      timezone,
    }),
  ]);

  const placeFacts: PlaceNameChangeFact[] = placeNames.map((row) => ({
    placeId: row.unitSpaceId ?? row.unitId ?? "",
    placeKind: row.placeKind === "UNIT" ? "UNIT" : "SPACE",
    previousLabel: row.previousLabel,
    newLabel: row.newLabel,
    effectiveFromKey: toServiceDateKey(row.effectiveFrom),
  }));

  const assetLabels = new Map<string, string>();
  for (const attachment of attachments) {
    const asset = attachment.asset;
    if (attachment.targetKind === "ASSET" && attachment.assetId &&
        asset?.unit.facilityId === input.facilityId && asset.departmentId === input.departmentId) {
      assetLabels.set(attachment.assetId, [asset.name, asset.assetCode].filter(Boolean).join(" · "));
    }
  }
  const recordFacts: AuditRecordFact[] = records.map((row) => {
    const { primary, responses } = projectScalarRecordResponses(row.templateSnapshotJson, row.values);
    return {
      id: row.id,
      departmentId: row.departmentId,
      logAttachmentId: row.logAttachmentId,
      attachmentStableKey: row.attachmentStableKey,
      requirementKey: row.requirementKey,
      logRequirementKey: row.logRequirementKey,
      followsRecordId: row.followsRecordId,
      operationalDateKey: toServiceDateKey(row.operationalDate),
      spaceId: row.spaceId,
      templateVersion: row.templateVersion,
      outOfStandard: row.outOfStandard,
      valueNumber: primary?.valueNumber ?? null,
      unit: primary ? responses.find((field) => field.fieldKey === primary.fieldKey)?.unit : undefined,
      valueText: primary?.valueText ?? (primary ? serializeEvidenceFieldForCsv(primary) || null : null),
      correctiveActionText: row.correctiveActionText,
      inspection: inspectionExport(row.templateSnapshotJson, row.values),
      scalarResponses: responses,
      repeatResponses: projectRepeatResponses(row.templateSnapshotJson, row.values),
      occurredAt: row.occurredAt?.toISOString() ?? null,
      recordedAt: row.recordedAt?.toISOString() ?? null,
      recordedByLabel: row.recordedByLabel,
      placeLabelSnapshot: row.placeLabelSnapshot,
      status: row.status,
      corrections: (row.corrections ?? []).map((correction) => ({
        previousValue: previousValueLabel(correction.previousValuesJson),
        reason: correction.reason,
        actorLabel: correction.correctedByLabel,
        recordedAt: correction.createdAt.toISOString(),
      })),
    };
  });

  return auditOperationalRecords({
    fromDateKey: input.fromDateKey,
    toDateKey: input.toDateKey,
    todayKey,
    now,
    facilityTimezone: timezone,
    departmentId: input.departmentId,
    publishedCyclesByDate,
    includesServiceDate: scope ? (day) => scope.includes(input.departmentId, day) : undefined,
    catalogStableKey: input.catalogStableKey,
    segments: mapReviewAttachmentSegments(attachments).map((segment) => ({
      ...segment,
      waiverAllowed: attachments.find((row) => row.id === segment.id)?.waiverAllowed ?? false,
    })),
    spaces: spaces.map((space) => ({ spaceId: space.id, currentLabel: space.name })),
    placeNames: placeFacts,
    records: recordFacts,
    assetLabels,
    waivers: waivers.map((row) => ({
      logAttachmentId: row.logAttachmentId,
      departmentId: row.departmentId,
      requirementKey: row.requirementKey,
      operationalDateKey: toServiceDateKey(row.operationalDate),
      reason: row.reason,
      actorLabel: row.recordedByLabel,
      recordedAt: row.recordedAt.toISOString(),
    })),
  });
}

function projectScalarRecordResponses(
  snapshotJson: Prisma.JsonValue | null,
  values: readonly OperationalEvidenceFieldValue[],
): {
  primary: OperationalEvidenceFieldValue | undefined;
  responses: NonNullable<AuditRecordFact["scalarResponses"]>;
} {
  const snapshot = readDisplaySnapshot(snapshotJson);
  const fields = new Map(snapshot?.catalog.fields.map((field) => [field.fieldKey, field]));
  const scalars = values
    .filter((value) => !value.groupKey)
    .sort((a, b) =>
      (fields.get(a.fieldKey)?.displaySequence ?? Number.MAX_SAFE_INTEGER) -
      (fields.get(b.fieldKey)?.displaySequence ?? Number.MAX_SAFE_INTEGER) ||
      a.fieldKey.localeCompare(b.fieldKey),
    );
  // A result flag can sort ahead of the actual reading. Use the first saved
  // measurement in form order for the audit value, retaining all answers.
  const primary = scalars.find((value) => value.valueNumber != null) ??
    scalars.find((value) => serializeEvidenceFieldForCsv(value) !== "") ?? scalars[0];
  return {
    primary,
    responses: scalars.map((value) => ({
      fieldKey: value.fieldKey,
      column: fields.get(value.fieldKey)?.label ?? value.label,
      value: serializeEvidenceFieldForCsv(value),
      unit: fields.get(value.fieldKey)?.unitLabel ?? "",
      outOfStandard: value.outOfStandard,
    })),
  };
}

function projectRepeatResponses(
  templateSnapshotJson: unknown,
  values: Array<{
    fieldKey: string;
    label: string;
    fieldType: string;
    valueSelections: string[];
    valueText: string | null;
    valueNumber: number | null;
    valueBoolean: boolean | null;
    groupKey?: string | null;
    rowKey?: string | null;
    rowSequence?: number | null;
    outOfStandard: boolean;
  }>,
): NonNullable<AuditRecordFact["repeatResponses"]> {
  const snapshot = parseLogSubmissionSnapshot(templateSnapshotJson);
  const groups = parseRepeatingGroups(snapshot?.catalog.repeatingGroups ?? []);
  const groupLabel = new Map(groups.map((group) => [group.groupKey, group.label]));
  const groupOrder = new Map(groups.map((group) => [group.groupKey, group.displaySequence]));
  const pair = (group: string | null | undefined, key: string) => JSON.stringify([group, key]);
  const columns = new Map(
    groups.flatMap((group) =>
      group.columns.map((column) => [pair(group.groupKey, column.columnKey), column] as const),
    ),
  );
  const cells = values
    .filter((value) => value.groupKey)
    .slice()
    .sort((a, b) =>
      (groupOrder.get(a.groupKey ?? "") ?? 0) - (groupOrder.get(b.groupKey ?? "") ?? 0) ||
      (a.groupKey ?? "").localeCompare(b.groupKey ?? "") ||
      (a.rowSequence ?? 0) - (b.rowSequence ?? 0) ||
      (columns.get(pair(a.groupKey, a.fieldKey))?.displaySequence ?? 0) -
        (columns.get(pair(b.groupKey, b.fieldKey))?.displaySequence ?? 0) ||
      a.fieldKey.localeCompare(b.fieldKey))
    .map((value) => {
      const column = columns.get(pair(value.groupKey, value.fieldKey));
      const display = serializeEvidenceFieldForCsv(value);
      return {
        fieldKey: value.fieldKey,
        group: groupLabel.get(value.groupKey ?? "") ?? value.groupKey ?? "",
        row: value.rowKey ?? "",
        column: column?.label ?? value.label,
        value: display,
        unit: column?.unitLabel ?? "",
        outOfStandard: value.outOfStandard,
      };
    });
  const grouped = new Map<string, RepeatRowInput>();
  for (const value of values) {
    if (!value.groupKey || !value.rowKey) continue;
    const key = pair(value.groupKey, value.rowKey);
    const row = grouped.get(key) ?? {
      groupKey: value.groupKey,
      rowKey: value.rowKey,
      rowSequence: value.rowSequence ?? 0,
      cells: [],
    };
    row.cells.push({
      columnKey: value.fieldKey,
      valueText: value.valueText,
      valueNumber: value.valueNumber,
      valueBoolean: value.valueBoolean,
    });
    grouped.set(key, row);
  }
  const calculated = evaluateCalculations({
    calculations: parseCalculations(snapshot?.catalog.calculations ?? []),
    rows: [...grouped.values()],
    scalars: new Map(values.filter((value) => !value.groupKey).map((value) => [value.fieldKey, value.valueNumber])),
  }).map((result) => ({
    group: "Calculated",
    row: "",
    column: result.label,
    value: result.value == null ? "" : String(result.value),
    unit: result.unitLabel ?? "",
    outOfStandard: false,
  }));
  return [...cells, ...calculated];
}

function inspectionExport(
  templateSnapshotJson: unknown,
  values: Array<{
    fieldKey: string;
    fieldType: string;
    valueText: string | null;
    valueNumber: number | null;
    valueBoolean: boolean | null;
    valueSelections: string[];
    outOfStandard: boolean;
    label: string;
    unitLabel?: string | null;
    groupKey?: string | null;
  }>,
): AuditRecordFact["inspection"] {
  const scalarValues = values.filter((value) => !value.groupKey);
  const score = scoreInspectionSnapshotJson({ templateSnapshotJson, values: scalarValues });
  if (!score) return null;
  const snapshot = parseLogSubmissionSnapshot(templateSnapshotJson);
  const byKey = new Map(scalarValues.map((value) => [value.fieldKey, value]));
  const questions = (snapshot?.catalog.fields ?? []).map((field) => {
    const value = byKey.get(field.fieldKey);
    const response = value
      ? formatEvidenceFieldDisplay({
          fieldType: value.fieldType,
          valueText: value.valueText,
          valueNumber: value.valueNumber,
          valueBoolean: value.valueBoolean,
          valueSelections: value.valueSelections,
          unitLabel: null,
        })
      : "";
    const weight = "scoreWeight" in field && typeof field.scoreWeight === "number" ? field.scoreWeight : null;
    const excluded = value?.valueText === "NOT_APPLICABLE";
    const missedCredit = score.exceptions.some((row) => row.fieldKey === field.fieldKey);
    return {
      field: field.label,
      fieldKey: field.fieldKey,
      unit: field.unitLabel ?? "",
      response,
      notApplicable: excluded,
      outOfStandard: value?.outOfStandard === true,
      section: "sectionKey" in field ? field.sectionKey ?? null : null,
      scoreWeight: weight,
      earned: weight != null && !excluded && value ? (missedCredit ? 0 : weight) : null,
      critical: "critical" in field ? field.critical === true : false,
    };
  });
  return {
    percentage: score.percentage,
    outcome: score.outcome,
    criticalFailureCount: score.criticalFailures.length,
    exceptionCount: score.exceptions.length,
    questions,
    sectionScores: score.sectionScores,
  };
}

function shiftDate(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day! + days));
  return toServiceDateKey(date);
}

function previousValueLabel(value: Prisma.JsonValue): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { values?: unknown };
  const first = Array.isArray(record.values) ? record.values[0] : null;
  if (!first || typeof first !== "object") return null;
  const field = first as {
    fieldType?: string;
    valueNumber?: unknown;
    valueText?: unknown;
    valueBoolean?: unknown;
    valueSelections?: unknown;
  };
  if (typeof field.valueNumber === "number") return String(field.valueNumber);
  if (typeof field.valueText === "string" && field.valueText.trim()) return field.valueText;
  if (typeof field.valueBoolean === "boolean") return field.valueBoolean ? "Yes" : "No";
  if (Array.isArray(field.valueSelections) && field.valueSelections.length > 0) {
    return field.valueSelections.filter((item): item is string => typeof item === "string").join(", ");
  }
  return null;
}

/** One authorized, unfiltered department result for the report. Apply the
 * definition and room only when choosing detail rows for the reader. */
export async function loadDepartmentReportRecords(
  client: Db,
  input: {
    facilityId: string;
    departmentId: string;
    viewerRole?: AppRole;
    fromDateKey: string;
    toDateKey: string;
    now: Date;
  },
): Promise<AuditRecordResult | null> {
  try {
    return await loadAuditOperationalRecords(client, input);
  } catch (error) {
    // Propagate framework control flow. A data outage leaves other report domains intact.
    if (error && typeof error === "object" && "digest" in error) throw error;
    return null;
  }
}
