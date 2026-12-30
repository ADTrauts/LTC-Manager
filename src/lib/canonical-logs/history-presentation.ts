/**
 * Shared 14-day Log history table presentation.
 * Status labels come from projectLogExpectationHistory — do not re-derive here.
 */

import type { LogExpectationHistoryDay, LogExpectationHistorySlot } from "./expectation-history";

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const LONG_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export type TargetRunLogHistoryCell = {
  requirementKey: string | null;
  slotLabel: string;
  state: string;
  stateLabel: string;
  displayValue: string | null;
  recordId: string | null;
  accessibleLabel: string;
};

export type TargetRunLogHistoryTable = {
  lineageKey: string;
  displayName: string;
  timingMode: string;
  columns: string[];
  days: Array<{
    operationalDateKey: string;
    dateLabel: string;
    cells: TargetRunLogHistoryCell[];
  }>;
  unscheduled: Array<{
    operationalDateKey: string;
    dateLabel: string;
    recordId: string;
    display: string | null;
    contextLabel: string;
    accessibleLabel: string;
  }>;
};

export function shortHistoryDateLabel(key: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return key;
  return `${SHORT_MONTHS[Number(match[2]) - 1] ?? match[2]} ${Number(match[3])}`;
}

export function longHistoryDateLabel(key: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return key;
  return `${LONG_MONTHS[Number(match[2]) - 1] ?? match[2]} ${Number(match[3])}`;
}

export function expandHistoryValueForA11y(value: string | null): string | null {
  if (!value?.trim()) return null;
  return value
    .replace(/°F/g, " degrees Fahrenheit")
    .replace(/°C/g, " degrees Celsius")
    .replace(/\s+/g, " ")
    .trim();
}

export function accessibleHistoryCellLabel(input: {
  operationalDateKey: string;
  slotLabel: string;
  displayValue: string | null;
  stateLabel: string;
}): string {
  const parts = [
    longHistoryDateLabel(input.operationalDateKey),
    input.slotLabel.trim() || null,
    expandHistoryValueForA11y(input.displayValue),
    input.stateLabel.trim() || null,
  ].filter((part): part is string => Boolean(part));
  return parts.join(", ");
}

/** Match the dated key first. Only align comparable windows across service days. */
export function presentHistoryTable(
  displayName: string,
  timingMode: string,
  days: LogExpectationHistoryDay[],
  options: {
    lineageKey?: string;
    visibleRecordIds?: ReadonlySet<string>;
    waiversUnavailable?: boolean;
    uncertainDates?: ReadonlySet<string>;
  } = {},
): TargetRunLogHistoryTable {
  const definitions = new Map<string, LogExpectationHistorySlot>();
  const byDay = new Map<string, Map<string, LogExpectationHistorySlot>>();
  const counts = new Map<string, number>();
  const title = (slot: LogExpectationHistorySlot) => slot.slotLabel.trim() || "Required";
  for (const day of days) {
    const row = new Map<string, LogExpectationHistorySlot>();
    byDay.set(day.operationalDateKey, row);
    const seen = new Set<string>();
    for (const slot of day.slots) {
      if (seen.has(slot.requirementKey)) continue;
      seen.add(slot.requirementKey);
      const identity = JSON.stringify([
        title(slot), slot.cycleStableKey, slot.windowStartLocal, slot.windowEndLocal,
      ]);
      // If two facts really do share all display metadata, keep both dated checks.
      const key = row.has(identity) ? slot.requirementKey : identity;
      row.set(key, slot);
      if (!definitions.has(key)) {
        definitions.set(key, slot);
        counts.set(title(slot), (counts.get(title(slot)) ?? 0) + 1);
      }
    }
  }
  const used = new Set<string>();
  const keys = [...definitions.keys()];
  if (!keys.length && (options.uncertainDates?.size || (timingMode !== "AD_HOC" && days.some(d => d.expected)))) {
    keys.push("Required");
  }
  const columns = keys.map((key) => {
    const slot = definitions.get(key);
    if (!slot) return "Required";
    const label = title(slot);
    const range = [slot.windowStartLocal, slot.windowEndLocal].filter(Boolean).join("–");
    const base = range && (counts.get(label) ?? 0) > 1 ? `${label} · ${range}` : label;
    let heading = base;
    for (let n = 2; used.has(heading); n++) heading = `${base} (${n})`;
    used.add(heading);
    return heading;
  });

  return {
    lineageKey: options.lineageKey ?? displayName,
    displayName,
    timingMode,
    columns,
    days: [...days].reverse().map((day) => ({
      operationalDateKey: day.operationalDateKey,
      dateLabel: shortHistoryDateLabel(day.operationalDateKey),
      cells: columns.map((col, index) => {
        const source = byDay.get(day.operationalDateKey)?.get(keys[index]!);
        const slot = source?.recordId && options.visibleRecordIds && !options.visibleRecordIds.has(source.recordId)
          ? { ...source, recordId: null, valueSummary: null }
          : source;
        const unknown = options.uncertainDates?.has(day.operationalDateKey)
          ? "Schedule unavailable"
          : options.waiversUnavailable && slot?.state === "NOT_COMPLETE" ? "Waiver status unavailable" : null;
        if (unknown) {
          return {
            requirementKey: slot?.requirementKey ?? null,
            slotLabel: col, state: "UNAVAILABLE", stateLabel: unknown, displayValue: null, recordId: null,
            accessibleLabel: accessibleHistoryCellLabel({
              operationalDateKey: day.operationalDateKey, slotLabel: col, displayValue: null, stateLabel: unknown,
            }),
          };
        }
        if (!slot) {
          return {
            requirementKey: null,
            slotLabel: col,
            state: "NOT_REQUIRED",
            stateLabel: "",
            displayValue: null,
            recordId: null,
            accessibleLabel: accessibleHistoryCellLabel({
              operationalDateKey: day.operationalDateKey,
              slotLabel: col,
              displayValue: null,
              stateLabel: "Not required",
            }),
          };
        }
        return {
          requirementKey: slot.requirementKey,
          slotLabel: col,
          state: slot.state,
          stateLabel: slot.stateLabel,
          displayValue: slot.valueSummary?.display ?? null,
          recordId: slot.recordId,
          accessibleLabel: accessibleHistoryCellLabel({
            operationalDateKey: day.operationalDateKey,
            slotLabel: col,
            displayValue: slot.valueSummary?.display ?? null,
            stateLabel: slot.stateLabel,
          }),
        };
      }),
    })),
    unscheduled: [...days].reverse().flatMap((day) =>
      day.unscheduledRecords.filter(rec => !options.visibleRecordIds || options.visibleRecordIds.has(rec.id)).map((rec) => {
        const kind = rec.followsRecordId ? "Recheck" :
          rec.scheduleKind === "AD_HOC" || (!rec.scheduleKind && timingMode === "AD_HOC") ? "As needed" : "Recorded";
        const result = rec.status === "NEEDS_REVIEW" ? "Needs review" :
          rec.status === "COMPLETED_WITH_CORRECTIVE_ACTION" ? "Corrective action recorded" : null;
        const contextLabel = [kind, rec.timeLabel, result].filter(Boolean).join(" · ");
        const display =
          rec.valueNumber != null
            ? `${rec.valueNumber}${rec.unitLabel?.trim() ?? ""}`
            : "Submitted";
        return {
          operationalDateKey: day.operationalDateKey,
          dateLabel: shortHistoryDateLabel(day.operationalDateKey),
          recordId: rec.id,
          contextLabel,
          display,
          accessibleLabel: accessibleHistoryCellLabel({
            operationalDateKey: day.operationalDateKey,
            slotLabel: contextLabel,
            displayValue: display,
            stateLabel: "",
          }),
        };
      }),
    ),
  };
}
