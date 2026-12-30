/**
 * Derived compliance packet. PDF, XLSX, and CSV render this object.
 * It is not stored.
 */

import type { AuditRecordSlot, AuditSlotState } from "@/lib/audit/audit-records";
import {
  formatOccurrenceSummaryLine,
  occurrenceContributesInspectionScore,
  operationalOccurrenceLabel,
  summarizeOperationalOccurrences,
  type OperationalOccurrenceState,
} from "@/lib/operational-occurrence/classify-operational-requirement";

import type {
  ComplianceAttachmentRef,
  ComplianceReport,
  ComplianceReportMetadata,
  ComplianceReportRecord,
  ComplianceResponseRow,
} from "./types";

function responseRows(slot: AuditRecordSlot): ComplianceResponseRow[] {
  const location = slot.placeLabel ?? "";
  if (!slot.record) return [];
  const common = {
    recordId: slot.record.id,
    templateVersion: slot.record.templateVersion ?? slot.catalogVersion,
    serviceDate: slot.serviceDate,
    location,
  };
  // An inspection projects the same scalar values with scoring metadata. Match
  // by the saved key, never by a translated or repeated label. Group rows are independent.
  const scalars = slot.scalarResponses ?? [];
  const byKey = new Map(scalars.filter((a) => a.fieldKey).map((a) => [a.fieldKey, a]));
  const represented = new Set<string>();
  const answers: ComplianceResponseRow[] = [];
  for (const question of slot.inspection?.questions ?? []) {
    const scalar = question.fieldKey ? byKey.get(question.fieldKey) : undefined;
    if (question.fieldKey) represented.add(question.fieldKey);
    answers.push({
      ...common,
      fieldKey: question.fieldKey,
      section: question.section ?? "",
      field: question.field,
      response: scalar?.value || question.response,
      unit: scalar?.unit || question.unit || "",
      notApplicable: question.notApplicable,
      outOfStandard: question.outOfStandard || scalar?.outOfStandard === true,
      scoreWeight: question.scoreWeight ?? null,
      earned: question.earned ?? null,
      critical: question.critical === true,
    });
  }
  const unscored = {
    ...common, section: "", notApplicable: false, scoreWeight: null, earned: null, critical: false,
  };
  for (const answer of scalars) {
    if (answer.fieldKey && represented.has(answer.fieldKey)) continue;
    answers.push({
      ...unscored, fieldKey: answer.fieldKey, field: answer.column, response: answer.value,
      unit: answer.unit, outOfStandard: answer.outOfStandard, group: "", row: "",
    });
  }
  for (const answer of slot.repeatResponses ?? []) {
    answers.push({
      ...unscored, fieldKey: answer.fieldKey, field: answer.column, response: answer.value, unit: answer.unit,
      outOfStandard: answer.outOfStandard, group: answer.group, row: answer.row,
    });
  }
  if (answers.length > 0) return answers;
  return [{
    ...unscored, field: slot.definitionLabel,
    response: String(slot.record.valueNumber ?? slot.record.valueText ?? ""),
    unit: slot.record.unit ?? "", outOfStandard: slot.record.outOfStandard,
  }];
}

/** One completed check per exception, even if it has several failed answers and rechecks. */
export function isException(row: ComplianceReportRecord): boolean {
  const { slot } = row;
  return row.countedAsCompleted && Boolean(slot.record) && (
    slot.slotState === "COMPLETE_WITH_CORRECTIVE_ACTION" || slot.slotState === "NEEDS_REVIEW" ||
    slot.record?.outOfStandard === true || slot.inspection?.outcome === "FAIL" ||
    row.responses.some((answer) => answer.outOfStandard)
  );
}

function countedOccurrenceState(state: AuditSlotState): OperationalOccurrenceState | null {
  return state === "UNAVAILABLE" ? null : state;
}

function countedOccurrenceStates(states: readonly AuditSlotState[]): OperationalOccurrenceState[] {
  return states.flatMap((state) => {
    const counted = countedOccurrenceState(state);
    return counted ? [counted] : [];
  });
}

function recordStatusLabel(state: AuditSlotState): string {
  return state === "UNAVAILABLE" ? "Unavailable" : operationalOccurrenceLabel(state);
}

function recordContributesInspectionScore(state: AuditSlotState): boolean {
  return state !== "UNAVAILABLE" && occurrenceContributesInspectionScore(state);
}

export function complianceRows(
  slots: readonly AuditRecordSlot[],
  issues: ReadonlyMap<string, string> = new Map(),
): ComplianceReportRecord[] {
  return slots.map((source) => {
    // Missing and waived checks cannot have scores or answers. Keep any saved
    // evidence when schedule reconstruction is unavailable.
    const slot = source.record ? source : { ...source, inspection: null, scalarResponses: [], repeatResponses: [] };
    const counted = countedOccurrenceState(slot.slotState);
    const one = summarizeOperationalOccurrences(counted ? [counted] : []);
    return {
      slot,
      recordId: slot.record?.id ?? null,
      responses: responseRows(slot),
      statusLabel: recordStatusLabel(slot.slotState),
      countedAsScheduled: one.expected === 1,
      countedAsCompleted: one.completed === 1,
      countedAsMissed: one.missed === 1,
      corrected: slot.corrections.length > 0,
      issueLabel: slot.record ? (issues.get(slot.record.id) ?? null) : null,
    };
  });
}

export function composeComplianceReport(input: {
  metadata: ComplianceReportMetadata;
  slots: readonly AuditRecordSlot[];
  attachments?: readonly ComplianceAttachmentRef[];
  issuesByRecordId?: ReadonlyMap<string, string> | Record<string, string>;
}): ComplianceReport {
  const issues =
    input.issuesByRecordId instanceof Map
      ? input.issuesByRecordId
      : new Map(Object.entries(input.issuesByRecordId ?? {}));
  const records = complianceRows(input.slots, issues);
  const occurrenceSummary = summarizeOperationalOccurrences(countedOccurrenceStates(records.map((row) => row.slot.slotState)));
  const scored = records.filter(
    (row) =>
      recordContributesInspectionScore(row.slot.slotState) && row.slot.inspection?.percentage != null,
  );
  const averageInspectionScore =
    scored.length === 0
      ? null
      : Math.round(
          (scored.reduce((sum, row) => sum + (row.slot.inspection?.percentage ?? 0), 0) / scored.length) * 10,
        ) / 10;
  const versions = new Map<number, number>();
  for (const row of records) {
    if (!row.slot.record) continue;
    const version = row.slot.record.templateVersion ?? row.slot.catalogVersion;
    versions.set(version, (versions.get(version) ?? 0) + 1);
  }
  const byTemplate = new Map<string, { label: string; states: typeof records }>();
  for (const row of records) {
    const current = byTemplate.get(row.slot.catalogStableKey) ?? {
      label: row.slot.definitionLabel,
      states: [],
    };
    current.states.push(row);
    byTemplate.set(row.slot.catalogStableKey, current);
  }
  const exceptions = records.filter(isException);
  return {
    metadata: input.metadata,
    versions: [...versions.entries()]
      .map(([version, count]) => ({ version, records: count }))
      .sort((a, b) => a.version - b.version),
    summary: {
      expected: occurrenceSummary.expected,
      completed: occurrenceSummary.completed,
      missed: occurrenceSummary.missed,
      overdue: occurrenceSummary.overdue,
      waived: occurrenceSummary.waived,
      upcoming: occurrenceSummary.upcoming,
      due: occurrenceSummary.due,
      notYetDue: occurrenceSummary.upcoming,
      unavailable: records.filter((row) => row.slot.slotState === "UNAVAILABLE").length,
      corrective: occurrenceSummary.exceptions,
      needsSetup: occurrenceSummary.needsSetup,
      needsReview: occurrenceSummary.needsReview,
      exceptions: exceptions.length,
      averageInspectionScore,
      failedInspections: records.filter(
        (row) =>
          recordContributesInspectionScore(row.slot.slotState) && row.slot.inspection?.outcome === "FAIL",
      ).length,
      criticalFailures: records.reduce(
        (sum, row) =>
          recordContributesInspectionScore(row.slot.slotState)
            ? sum + (row.slot.inspection?.criticalFailureCount ?? 0)
            : sum,
        0,
      ),
    },
    templateLines: [...byTemplate.entries()]
      .map(([templateKey, group]) => {
        const summary = summarizeOperationalOccurrences(countedOccurrenceStates(group.states.map((row) => row.slot.slotState)));
        const scoredRows = group.states.filter(
          (row) =>
            recordContributesInspectionScore(row.slot.slotState) && row.slot.inspection?.percentage != null,
        );
        return {
          templateKey,
          label: group.label,
          line: formatOccurrenceSummaryLine(group.label, summary),
          expected: summary.expected,
          completed: summary.completed,
          missed: summary.missed,
          overdue: summary.overdue,
          waived: summary.waived,
          exceptions: group.states.filter(isException).length,
          averageInspectionScore:
            scoredRows.length === 0
              ? null
              : Math.round(
                  (scoredRows.reduce((sum, row) => sum + (row.slot.inspection?.percentage ?? 0), 0) /
                    scoredRows.length) *
                    10,
                ) / 10,
          failedInspections: group.states.filter(
            (row) =>
              recordContributesInspectionScore(row.slot.slotState) && row.slot.inspection?.outcome === "FAIL",
          ).length,
          criticalFailures: group.states.reduce(
            (sum, row) =>
              recordContributesInspectionScore(row.slot.slotState)
                ? sum + (row.slot.inspection?.criticalFailureCount ?? 0)
                : sum,
            0,
          ),
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label)),
    records,
    responses: records.flatMap((row) => row.responses),
    exceptions,
    attachments: [...(input.attachments ?? [])],
    slots: records.map((row) => row.slot),
  };
}

export function complianceReportDayCount(fromDateKey: string, toDateKey: string): number {
  const start = Date.parse(`${fromDateKey}T00:00:00Z`);
  const end = Date.parse(`${toDateKey}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.floor((end - start) / 86_400_000) + 1;
}

/** A recheck uses its own submission snapshot, even after a form revision. */
export function followUpReading(follow: AuditRecordSlot["followUps"][number]): string {
  if (follow.answerSummary) return follow.answerSummary;
  if (follow.valueNumber == null) return "Recorded";
  return follow.unit ? `${follow.valueNumber} ${follow.unit}` : String(follow.valueNumber);
}
