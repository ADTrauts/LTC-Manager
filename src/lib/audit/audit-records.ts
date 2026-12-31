/**
 * Canonical Record audit.
 * Each service date uses the Record attachment effective that day and its
 * canonical target, then joins sparse Records, corrections, follow-ups, and waivers.
 * Expected slots are derived. Missing slots are not stored.
 * Department profiles and Location Function bindings are not consulted.
 */

import { presentRecordForm } from "@/lib/canonical-logs/record-engine";
import { attachmentLineageKey } from "@/lib/canonical-logs/attachment-update-policy";
import { segmentCoversDate, type LogExpectationHistorySegment } from "@/lib/canonical-logs/expectation-history";
import {
  attachmentHistoryReliability,
  catalogDefinitionForHistory,
} from "@/lib/operational-review/historical-attachment";
import type { ReviewAttachmentSegmentFact } from "@/lib/operational-review/types";
import {
  resolveLogRequirementsForAttachment,
  type PublishedCycleForLogs,
} from "@/lib/canonical-logs/resolve-log-requirements";
import type { LogHistorySlotState } from "@/lib/logs-architecture/history-slot-state";
import { classifyOperationalRequirement } from "@/lib/operational-occurrence/classify-operational-requirement";
import { nextOperationalDayKey } from "@/lib/operational-cycles/cycle-lifecycle";

import { resolvePlaceLabel, type PlaceNameChangeFact } from "./place-name";

export type AuditSlotState = LogHistorySlotState | "WAIVED" | "UNAVAILABLE";

export type AuditRecordFact = {
  id: string;
  departmentId?: string | null;
  logAttachmentId?: string | null;
  attachmentStableKey?: string | null;
  requirementKey: string;
  logRequirementKey: string | null;
  followsRecordId: string | null;
  operationalDateKey: string;
  spaceId: string | null;
  templateVersion: number;
  outOfStandard: boolean;
  valueNumber: number | null;
  unit?: string;
  valueText: string | null;
  correctiveActionText: string | null;
  occurredAt: string | null;
  recordedAt: string | null;
  recordedByLabel: string | null;
  placeLabelSnapshot: string | null;
  status: string;
  inspection?: AuditRecordSlot["inspection"];
  repeatResponses?: AuditRecordSlot["repeatResponses"];
  scalarResponses?: AuditRecordSlot["scalarResponses"];
  corrections: Array<{
    previousValue: string | null;
    reason: string;
    actorLabel: string | null;
    recordedAt: string;
  }>;
};

export type AuditWaiverFact = {
  logAttachmentId?: string | null;
  departmentId?: string;
  requirementKey: string;
  operationalDateKey: string;
  reason: string;
  actorLabel: string | null;
  recordedAt: string;
};

export type AuditSpaceFact = {
  spaceId: string;
  currentLabel: string;
};

export type AuditRecordSlot = {
  serviceDate: string;
  departmentId: string;
  catalogStableKey: string;
  catalogVersion: number;
  definitionLabel: string;
  catalogLabel?: string;
  slotLabel?: string;
  recordForm: string;
  requirementSegmentId: string;
  attachmentStableKey: string;
  spaceId: string | null;
  assetId: string | null;
  assetLabel?: string | null;
  unitId: string | null;
  cycleStableKey: string | null;
  windowStartLocal: string | null;
  windowEndLocal: string | null;
  requirementKey: string;
  slotState: AuditSlotState;
  placeLabel: string | null;
  placeLabelCertainty: "SNAPSHOT" | "HISTORICAL" | "CURRENT_LABEL" | null;
  record: {
    id: string;
    occurredAt: string | null;
    recordedAt: string | null;
    recordedByLabel: string | null;
    valueNumber: number | null;
    unit?: string;
    valueText: string | null;
    outOfStandard: boolean;
    correctiveActionText: string | null;
    templateVersion: number;
    status: string;
  } | null;
  followUps: Array<{
    id: string;
    followsRecordId?: string | null;
    answerSummary?: string;
    valueNumber: number | null;
    unit?: string;
    occurredAt: string | null;
    recordedAt: string | null;
    recordedByLabel: string | null;
    outOfStandard: boolean;
  }>;
  inspection?: {
    percentage: number | null;
    outcome: string | null;
    criticalFailureCount: number;
    exceptionCount?: number;
    questions: Array<{
      fieldKey?: string;
      unit?: string;
      field: string;
      response: string;
      notApplicable: boolean;
      outOfStandard: boolean;
      section?: string | null;
      scoreWeight?: number | null;
      earned?: number | null;
      critical?: boolean;
    }>;
    sectionScores?: Array<{
      sectionKey: string;
      label: string;
      earnedPoints: number;
      possiblePoints: number;
      percentage: number | null;
    }>;
  } | null;
  scalarResponses?: Array<{
    fieldKey?: string;
    column: string;
    value: string;
    unit: string;
    outOfStandard: boolean;
  }>;
  repeatResponses?: Array<{
    fieldKey?: string;
    group: string;
    row: string;
    column: string;
    value: string;
    unit: string;
    outOfStandard: boolean;
  }>;
  corrections: AuditRecordFact["corrections"];
  waiver: { reason: string; actorLabel: string | null; recordedAt: string } | null;
  waiverAllowed: boolean;
  source: "CANONICAL_RECORD";
};

export type AuditRecordResult = {
  fromDateKey: string;
  toDateKey: string;
  slots: AuditRecordSlot[];
  legacyDates: string[];
};

export type AuditOperationalRecordsInput = {
  fromDateKey: string;
  toDateKey: string;
  todayKey: string;
  now: Date;
  facilityTimezone: string;
  departmentId: string;
  catalogStableKey?: string | null;
  segments: readonly (LogExpectationHistorySegment & { waiverAllowed?: boolean })[];
  spaces: readonly AuditSpaceFact[];
  /** Names are current display hints only. A name cannot establish a historical room. */
  assetLabels?: ReadonlyMap<string, string>;
  placeNames: readonly PlaceNameChangeFact[];
  records: readonly AuditRecordFact[];
  waivers: readonly AuditWaiverFact[];
  publishedCyclesByDate?: Readonly<Record<string, readonly PublishedCycleForLogs[]>>;
  /** Scope unstamped expected windows to their operator, including dates without evidence. */
  includesServiceDate?: (day: string) => boolean;
  /** Dates whose expectation came from legacy logs, not LogAttachment segments. */
  legacyLogDates?: readonly string[];
};

function dateKeys(fromKey: string, toKey: string): string[] {
  const keys: string[] = [];
  let current = fromKey;
  while (current <= toKey) {
    keys.push(current);
    current = nextOperationalDayKey(current);
  }
  return keys;
}

function historySegment(segment: LogExpectationHistorySegment): ReviewAttachmentSegmentFact {
  const row = segment as LogExpectationHistorySegment & { updatedAt?: Date; createdAt?: Date };
  return {
    ...segment,
    updatedAt: row.updatedAt ?? segment.effectiveFrom,
    createdAt: row.createdAt ?? segment.effectiveFrom,
  };
}

export function scopeAuditSlots(
  slots: readonly AuditRecordSlot[],
  spaceId: string | null | undefined,
  assetId?: string | null,
): AuditRecordSlot[] {
  // A direct room assignment never implies its equipment. Intersect, never silently widen.
  return slots.filter((slot) => (!spaceId || slot.spaceId === spaceId) && (!assetId || slot.assetId === assetId));
}

export function recordExportSearchParams(input: {
  departmentId: string;
  definition: string;
  from: string;
  to: string;
  spaceId?: string | null;
  assetId?: string | null;
}): URLSearchParams {
  const params = new URLSearchParams({
    departmentId: input.departmentId,
    definition: input.definition,
    from: input.from,
    to: input.to,
  });
  if (input.spaceId) params.set("spaceId", input.spaceId);
  if (input.assetId) params.set("assetId", input.assetId);
  return params;
}

function lineageOf(segment: LogExpectationHistorySegment): string {
  return attachmentLineageKey({
    catalogStableKey: segment.catalogStableKey,
    targetKind: segment.targetKind,
    assetId: segment.assetId,
    spaceId: segment.spaceId,
    unitId: segment.unitId,
    targetDepartmentId: segment.targetDepartmentId,
    departmentId: segment.departmentId,
  });
}

function recordMatchesSlot(record: AuditRecordFact, requirementKey: string): boolean {
  if (record.followsRecordId) return false;
  return record.requirementKey === requirementKey || record.logRequirementKey === requirementKey;
}

/** A failed recheck may itself be rechecked. Follow only links inside the report
 * and this assignment. Keep the original check as the sole scheduled completion. */
function linkedRechecks(
  record: AuditRecordFact | null,
  segment: LogExpectationHistorySegment,
  byParent: ReadonlyMap<string, readonly AuditRecordFact[]>,
): AuditRecordFact[] {
  if (!record || !byParent.has(record.id)) return [];
  const seen = new Set([record.id]);
  const parents = [record.id];
  const readings: AuditRecordFact[] = [];
  for (let i = 0; i < parents.length; i++) {
    for (const child of byParent.get(parents[i]!) ?? []) {
      if (seen.has(child.id)) continue;
      if (child.logAttachmentId != null && child.logAttachmentId !== segment.id) continue;
      if (child.attachmentStableKey != null && child.attachmentStableKey !== segment.stableKey) continue;
      if (segment.targetKind === "SPACE" && child.spaceId != null && child.spaceId !== segment.spaceId) continue;
      seen.add(child.id);
      readings.push(child);
      parents.push(child.id);
    }
  }
  // A stable sort retains parent-before-child order when timestamps tie.
  const time = (row: AuditRecordFact) => row.occurredAt ?? row.recordedAt ?? row.operationalDateKey;
  return readings.sort((a, b) => time(a).localeCompare(time(b)));
}

export function auditOperationalRecords(input: AuditOperationalRecordsInput): AuditRecordResult {
  const keys = dateKeys(input.fromDateKey, input.toDateKey).filter((day) => input.includesServiceDate?.(day) ?? true);
  const segments = input.segments.filter((segment) => segment.departmentId === input.departmentId);
  const lineages = new Map<string, LogExpectationHistorySegment[]>();
  for (const segment of segments) {
    const key = lineageOf(segment);
    const list = lineages.get(key) ?? [];
    list.push(segment);
    lineages.set(key, list);
  }

  const spaceLabels = new Map(input.spaces.map((space) => [space.spaceId, space.currentLabel]));
  const waiverBySegment = new Map(segments.map((row) => [row.id, row.waiverAllowed === true]));
  const slots: AuditRecordSlot[] = [];
  const canonicalDates = new Set<string>();
  const seenRequirementKeys = new Set<string>();
  // Index only authorized dates and departments. A missing parent breaks the chain.
  const followUpsByParent = new Map<string, AuditRecordFact[]>();
  for (const row of input.records) {
    if (!row.followsRecordId) continue;
    if (input.includesServiceDate && !input.includesServiceDate(row.operationalDateKey)) continue;
    if (row.departmentId != null && row.departmentId !== input.departmentId) continue;
    if (row.operationalDateKey < input.fromDateKey || row.operationalDateKey > input.toDateKey) continue;
    const group = followUpsByParent.get(row.followsRecordId) ?? [];
    group.push(row);
    followUpsByParent.set(row.followsRecordId, group);
  }

  for (const serviceDate of keys) {
    for (const group of lineages.values()) {
      const historyGroup = group.map(historySegment);
      const reliability = attachmentHistoryReliability({
        segments: historyGroup,
        lineageSegments: historyGroup,
        serviceDateKey: serviceDate,
        timezone: input.facilityTimezone,
      });
      if (reliability.status === "none") continue;
      if (reliability.status === "unavailable") {
        const covering = historyGroup.filter((row) => segmentCoversDate(row, serviceDate));
        const marker = covering.slice().sort((left, right) => left.id.localeCompare(right.id))[0];
        if (!marker || (input.catalogStableKey && marker.catalogStableKey !== input.catalogStableKey)) continue;
        const saved = attributableRecords(input, covering, serviceDate);
        // A marker marks only a gap in the schedule. Each actual keeps its own source.
        const rows = saved.length ? saved : [{ segment: marker, record: null }];
        for (const { segment, record } of rows) {
          const requirementKey = record?.logRequirementKey || record?.requirementKey || `${segment.stableKey}:unavailable:${serviceDate}`;
          if (seenRequirementKeys.has(requirementKey)) continue;
          seenRequirementKeys.add(requirementKey);
          slots.push(auditSlot({
            input,
            segment,
            serviceDate,
            requirementKey,
            slotState: "UNAVAILABLE",
            record,
            waiver: null,
            waiverAllowed: false,
            followUps: linkedRechecks(record, segment, followUpsByParent),
            spaceId: segment.targetKind === "SPACE" ? segment.spaceId : null,
            cycleStableKey: null,
            windowStartLocal: null,
            windowEndLocal: null,
          }));
        }
        canonicalDates.add(serviceDate);
        continue;
      }
      const segment = catalogDefinitionForHistory(reliability.covering);
      if (input.catalogStableKey && segment.catalogStableKey !== input.catalogStableKey) continue;
      const targets = targetsForSegment(segment);
      if (targets.length === 0) continue;
      canonicalDates.add(serviceDate);

      for (const target of targets) {
        const attachment = {
          ...segment,
        };
        const requirements = resolveLogRequirementsForAttachment({
          attachment,
          operationalDateKey: serviceDate,
          now: input.now,
          facilityTimezone: input.facilityTimezone,
          publishedCycles: input.publishedCyclesByDate?.[serviceDate] ?? [],
          existingRecords: [],
        }).filter(
          (requirement) =>
            requirement.productState !== "NEEDS_SETUP" && requirement.productState !== "NOT_APPLICABLE",
        );

        for (const requirement of requirements) {
          const bound = requirement;
          const requirementKey = bound.requirementKey;
          if (seenRequirementKeys.has(requirementKey)) continue;
          seenRequirementKeys.add(requirementKey);
          const record =
            input.records.find(
              (row) =>
                row.operationalDateKey === serviceDate &&
                (row.departmentId == null || row.departmentId === segment.departmentId) &&
                (row.logAttachmentId == null || row.logAttachmentId === segment.id) &&
                (row.attachmentStableKey == null || row.attachmentStableKey === segment.stableKey) &&
                recordMatchesSlot(row, requirementKey),
            ) ?? null;
          const waiver =
            input.waivers.find(
              (row) => row.requirementKey === requirementKey && row.operationalDateKey === serviceDate &&
                (row.departmentId == null || row.departmentId === segment.departmentId) &&
                (row.logAttachmentId == null || row.logAttachmentId === segment.id),
            ) ?? null;
          const slotState = slotStateFor({
            liveState: bound.productState,
            serviceDate,
            todayKey: input.todayKey,
            record,
            waiver,
          });
          const currentLabel = target.spaceId ? spaceLabels.get(target.spaceId) ?? null : null;
          const place = currentLabel
            ? resolvePlaceLabel({
                serviceDateKey: serviceDate,
                currentLabel,
                history: input.placeNames.filter((row) => row.placeId === target.spaceId),
                recordSnapshot: record?.placeLabelSnapshot,
              })
            : null;

          slots.push(auditSlot({
            input,
            segment,
            serviceDate,
            requirementKey,
            slotState,
            record,
            waiver,
            waiverAllowed: waiverBySegment.get(segment.id) === true,
            followUps: linkedRechecks(record, segment, followUpsByParent),
            spaceId: target.spaceId,
            slotLabel: bound.cycleLabel?.trim() || bound.cycleStableKey || "",
            cycleStableKey: bound.cycleStableKey,
            windowStartLocal: bound.windowStartLocal,
            windowEndLocal: bound.windowEndLocal,
            place,
          }));
        }
      }
    }
  }

  slots.sort((a, b) => {
    if (a.serviceDate !== b.serviceDate) return a.serviceDate < b.serviceDate ? -1 : 1;
    const place = (a.placeLabel ?? "").localeCompare(b.placeLabel ?? "");
    if (place !== 0) return place;
    return (a.windowStartLocal ?? "").localeCompare(b.windowStartLocal ?? "");
  });

  const legacyDates = (input.legacyLogDates ?? []).filter(
    (date) => date >= input.fromDateKey && date <= input.toDateKey && !canonicalDates.has(date) && (input.includesServiceDate?.(date) ?? true),
  );

  return { fromDateKey: input.fromDateKey, toDateKey: input.toDateKey, slots, legacyDates };
}

function attributableRecords(
  input: AuditOperationalRecordsInput,
  segments: readonly ReviewAttachmentSegmentFact[],
  serviceDate: string,
): Array<{ segment: ReviewAttachmentSegmentFact; record: AuditRecordFact }> {
  // A unit and one of its rooms can share a catalog. Never infer attachment
  // identity from the catalog name, a token in a key, or a device's bound room.
  const saved: Array<{ segment: ReviewAttachmentSegmentFact; record: AuditRecordFact }> = [];
  const seen = new Set<string>();
  const keys = new Map<string, Set<string>>();
  for (const record of input.records) {
    if (record.requirementKey.startsWith("adhoc|") || record.requirementKey.startsWith("followup|")) continue;
    if (record.followsRecordId || record.operationalDateKey !== serviceDate || seen.has(record.id)) continue;
    if (record.departmentId != null && record.departmentId !== input.departmentId) continue;
    const matches = segments.filter((segment) => {
      if (segment.targetKind === "SPACE" && segment.spaceId !== record.spaceId) return false;
      if (record.logAttachmentId != null && segment.id !== record.logAttachmentId) return false;
      if (record.attachmentStableKey != null && segment.stableKey !== record.attachmentStableKey) return false;
      if (record.logAttachmentId != null || record.attachmentStableKey != null) return true;

      // Older facts may have no attachment references. Require a complete owner
      // key match. These keys are only for attribution, never for inferring a miss.
      let ownerKeys = keys.get(segment.id);
      if (!ownerKeys) {
        const requirements = resolveLogRequirementsForAttachment({
          attachment: catalogDefinitionForHistory(segment),
          operationalDateKey: serviceDate,
          now: input.now,
          facilityTimezone: input.facilityTimezone,
          publishedCycles: input.publishedCyclesByDate?.[serviceDate] ?? [],
          existingRecords: [],
        });
        ownerKeys = new Set(requirements.map((row) => row.requirementKey));
        keys.set(segment.id, ownerKeys);
      }
      return ownerKeys.has(record.logRequirementKey || record.requirementKey);
    });
    if (matches.length !== 1) continue;
    seen.add(record.id);
    saved.push({ segment: matches[0]!, record });
  }
  return saved;
}

/** Rechecks remain children of the completed check. Render their own saved labels and units. */
function recheckAnswerSummary(row: AuditRecordFact): string | undefined {
  const repeated = row.repeatResponses ?? [];
  const scalar = row.scalarResponses ?? [];
  // Preserve the simple numeric representation for ordinary single readings.
  if (!repeated.length && row.valueNumber != null && scalar.length <= 1) return undefined;
  const parts: string[] = [];
  const ordinal = new Map<string, Map<string, number>>();
  function append(label: string, answer: { value: string; unit: string; outOfStandard: boolean }) {
    if (answer.value === "") return;
    const unit = answer.unit ? ` ${answer.unit}` : "";
    parts.push(`${label}: ${answer.value}${unit}${answer.outOfStandard ? " (flagged)" : ""}`);
  }
  for (const answer of scalar) append(answer.column, answer);
  if (!scalar.length && row.valueNumber != null) {
    parts.push(row.unit ? `${row.valueNumber} ${row.unit}` : String(row.valueNumber));
  }
  for (const answer of repeated) {
    const group = ordinal.get(answer.group) ?? new Map<string, number>();
    ordinal.set(answer.group, group);
    if (answer.row && !group.has(answer.row)) group.set(answer.row, group.size + 1);
    const rowNumber = answer.row ? ` ${group.get(answer.row)}` : "";
    append(`${answer.group}${rowNumber} · ${answer.column}`, answer);
  }
  return parts.join(" · ") || row.valueText || undefined;
}

function auditSlot(args: {
  input: AuditOperationalRecordsInput;
  segment: LogExpectationHistorySegment;
  slotLabel?: string;
  serviceDate: string;
  requirementKey: string;
  slotState: AuditSlotState;
  record: AuditRecordFact | null;
  waiver: AuditWaiverFact | null;
  waiverAllowed: boolean;
  followUps: readonly AuditRecordFact[];
  spaceId: string | null;
  cycleStableKey: string | null;
  windowStartLocal: string | null;
  windowEndLocal: string | null;
  place?: { label: string; certainty: AuditRecordSlot["placeLabelCertainty"] } | null;
}): AuditRecordSlot {
  const currentLabel = args.spaceId
    ? args.input.spaces.find((space) => space.spaceId === args.spaceId)?.currentLabel ?? null
    : null;
  const place = args.place !== undefined
    ? args.place
    : currentLabel
      ? resolvePlaceLabel({
          serviceDateKey: args.serviceDate,
          currentLabel,
          history: args.input.placeNames.filter((row) => row.placeId === args.spaceId),
          recordSnapshot: args.record?.placeLabelSnapshot,
        })
      : null;
  const record = args.record;
  const assetId = args.segment.targetKind === "ASSET" ? args.segment.assetId : null;
  const assetLabel = assetId ? args.input.assetLabels?.get(assetId) ?? null : null;
  const recordedAt = record?.placeLabelSnapshot?.trim();
  const equipmentPlace = assetId
    ? [assetLabel ? `${assetLabel} (current name)` : "Equipment", recordedAt ? `Recorded at ${recordedAt}` : null]
        .filter(Boolean).join(" · ")
    : null;
  return {
    serviceDate: args.serviceDate,
    departmentId: args.segment.departmentId,
    catalogStableKey: args.segment.catalogStableKey,
    catalogVersion: args.segment.catalogVersion,
    slotLabel: args.slotLabel,
    catalogLabel: args.segment.catalogDefinition.name,
    definitionLabel: args.segment.localDisplayLabel?.trim() || args.segment.catalogDefinition.name,
    recordForm: auditRecordFormLabel(args.segment),
    requirementSegmentId: args.segment.id,
    attachmentStableKey: args.segment.stableKey,
    spaceId: args.spaceId,
    assetId,
    assetLabel,
    unitId: args.segment.unitId,
    cycleStableKey: args.cycleStableKey,
    windowStartLocal: args.windowStartLocal,
    windowEndLocal: args.windowEndLocal,
    requirementKey: args.requirementKey,
    slotState: args.slotState,
    placeLabel: equipmentPlace ?? place?.label ?? null,
    placeLabelCertainty: assetId ? (recordedAt ? "SNAPSHOT" : null) : place?.certainty ?? null,
    record: record
      ? {
          id: record.id,
          occurredAt: record.occurredAt,
          recordedAt: record.recordedAt,
          recordedByLabel: record.recordedByLabel,
          valueNumber: record.valueNumber,
          unit: record.unit,
          valueText: record.valueText,
          outOfStandard: record.outOfStandard,
          correctiveActionText: record.correctiveActionText,
          templateVersion: record.templateVersion,
          status: record.status,
        }
      : null,
    followUps: args.followUps.map((row) => ({
      id: row.id,
      followsRecordId: row.followsRecordId,
      answerSummary: recheckAnswerSummary(row),
      valueNumber: row.valueNumber,
      unit: row.unit,
      occurredAt: row.occurredAt,
      recordedAt: row.recordedAt,
      recordedByLabel: row.recordedByLabel,
      outOfStandard: row.outOfStandard,
    })),
    corrections: record?.corrections ?? [],
    waiver: !record && args.waiver
      ? {
          reason: args.waiver.reason,
          actorLabel: args.waiver.actorLabel,
          recordedAt: args.waiver.recordedAt,
        }
      : null,
    waiverAllowed: args.waiverAllowed,
    source: "CANONICAL_RECORD",
    inspection: record?.inspection ?? null,
    scalarResponses: record?.scalarResponses ?? [],
    repeatResponses: record?.repeatResponses ?? [],
  };
}

function targetsForSegment(
  segment: LogExpectationHistorySegment,
): Array<{ spaceId: string | null }> {
  if (segment.targetKind === "SPACE") return [{ spaceId: segment.spaceId }];
  return [{ spaceId: null }];
}

function slotStateFor(input: {
  liveState: string;
  serviceDate: string;
  todayKey: string;
  record: AuditRecordFact | null;
  waiver: AuditWaiverFact | null;
}): AuditSlotState {
  return classifyOperationalRequirement({
    liveState: input.liveState,
    serviceDate: input.serviceDate,
    todayKey: input.todayKey,
    hasEvidence: input.record != null,
    evidenceStatus: input.record?.status ?? null,
    outOfStandard: input.record?.outOfStandard === true,
    hasCorrectiveAction: input.record?.status === "COMPLETED_WITH_CORRECTIVE_ACTION",
    hasWaiver: input.waiver != null,
  });
}

function auditRecordFormLabel(segment: {
  timingMode: string;
  catalogDefinition: { purposeType: string; fields: Array<{ fieldType: string }> };
}): string {
  const purpose = segment.catalogDefinition.purposeType;
  if (purpose !== "LOG" && purpose !== "CHECKLIST" && purpose !== "INSPECTION" && purpose !== "PROCEDURE") {
    return "Record";
  }
  const timingMode =
    segment.timingMode === "AD_HOC" ||
    segment.timingMode === "DAILY_WINDOWS" ||
    segment.timingMode === "OPERATIONAL_CYCLE" ||
    segment.timingMode === "CALENDAR"
      ? segment.timingMode
      : null;
  const form = presentRecordForm({
    purposeType: purpose,
    timingMode,
    fieldTypes: segment.catalogDefinition.fields.map((field) => field.fieldType),
  });
  if (form === "INSPECTION") return "Inspection";
  if (form === "CHECKLIST") return "Checklist";
  if (form === "ACKNOWLEDGEMENT") return "Acknowledgement";
  if (form === "ON_DEMAND") return "On demand";
  if (form === "READING") return "Reading";
  return "Record";
}

export function auditRecordsToCsv(slots: readonly AuditRecordSlot[]): string {
  const header = [
    "serviceDate",
    "departmentId",
    "definition",
    "recordForm",
    "definitionVersion",
    "requirementSegmentId",
    "location",
    "windowStart",
    "windowEnd",
    "cycleStableKey",
    "status",
    "value",
    "recordedAt",
    "actor",
    "outOfStandard",
    "correctiveAction",
    "followUp",
    "source",
    "auditScore",
    "auditOutcome",
    "criticalFailureCount",
    "field",
    "response",
    "notApplicable",
    "occurrenceState",
    "requirementKey",
    "recordId",
    "assetId",
    "unit",
    "waiverReason",
    "waivedAt",
    "followUpIds",
    "followUpUnits",
    "followUpDetails",
    "corrected",
  ];
  const lines = [header.join(",")];
  for (const slot of slots) {
    const followUp = slot.followUps
      .map((row) => row.valueNumber ?? row.answerSummary ?? "")
      .join("|");
    const questions = slot.inspection?.questions ?? [];
    const bodies = questions.length > 0 ? questions : [null];
    for (const question of bodies) {
      lines.push(
        [
          slot.serviceDate,
          slot.departmentId,
          csv(slot.definitionLabel),
          slot.recordForm,
          String(slot.record?.templateVersion ?? slot.catalogVersion),
          slot.requirementSegmentId,
          csv(slot.placeLabel ?? ""),
          slot.windowStartLocal ?? "",
          slot.windowEndLocal ?? "",
          slot.cycleStableKey ?? "",
          slot.slotState,
          csv(String(question ? question.response : (slot.record?.valueNumber ?? slot.record?.valueText ?? ""))),
          slot.record?.recordedAt ?? "",
          csv(slot.record?.recordedByLabel ?? slot.waiver?.actorLabel ?? ""),
          question ? String(question.outOfStandard) : slot.record ? String(slot.record.outOfStandard) : "",
          csv(slot.record?.correctiveActionText ?? ""),
          csv(followUp),
          slot.source,
          slot.inspection?.percentage ?? "",
          slot.inspection?.outcome ?? "",
          slot.inspection ? String(slot.inspection.criticalFailureCount) : "",
          csv(question?.field ?? ""),
          csv(question?.response ?? ""),
          question ? String(question.notApplicable) : "",
          slot.slotState,
          csv(slot.requirementKey),
          csv(slot.record?.id ?? ""),
          csv(slot.assetId ?? ""),
          csv(question?.unit ?? slot.record?.unit ?? ""),
          csv(slot.waiver?.reason ?? ""),
          csv(slot.waiver?.recordedAt ?? ""),
          csv(slot.followUps.map((row) => row.id).join("|")),
          csv(slot.followUps.map((row) => row.unit ?? "").join("|")),
          csv(slot.followUps.map((row) => row.answerSummary ?? "").join("|")),
          slot.record ? String(slot.corrections.length > 0) : "",
        ].join(","),
      );
    }
  }
  return lines.join("\n");
}

function csv(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}
