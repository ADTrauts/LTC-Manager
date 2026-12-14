import { isCycleEffectiveOnDate } from "@/lib/operational-cycles/cycle-lifecycle";
import type { KeyTimeDayTiming } from "@/lib/operational-cycles/key-time-day-expectation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { toServiceDateKey } from "@/lib/operational-time";

/**
 * The Key Point version that governs one service date.
 * A published version wins over a retired sibling that still overlaps the date.
 * A retired version remains governing when it is the only version effective that day.
 * Drafts are excluded.
 */
export function governingKeyTimeCycles(
  cycles: readonly OperationalCycleDefinition[],
  serviceDate?: string,
): OperationalCycleDefinition[] {
  const keyTimes = cycles.filter((cycle) => cycle.nodeKind === "KEY_TIME");
  if (keyTimes.length === 0) return [];
  const byStableKey = new Map<string, OperationalCycleDefinition[]>();
  for (const cycle of keyTimes) {
    if (cycle.status !== "PUBLISHED" && cycle.status !== "RETIRED") continue;
    if (serviceDate && !isCycleEffectiveOnDate(cycle, serviceDate)) continue;
    const list = byStableKey.get(cycle.stableKey) ?? [];
    list.push(cycle);
    byStableKey.set(cycle.stableKey, list);
  }
  const governing: OperationalCycleDefinition[] = [];
  for (const list of byStableKey.values()) {
    const published = list.filter((cycle) => cycle.status === "PUBLISHED");
    const pool = published.length > 0 ? published : list;
    pool.sort(
      (a, b) =>
        b.version - a.version ||
        toServiceDateKey(b.effectiveFrom).localeCompare(toServiceDateKey(a.effectiveFrom)) ||
        b.id.localeCompare(a.id),
    );
    const winner = pool[0];
    if (winner) governing.push(winner);
  }
  return governing;
}

/**
 * How the caller is offering the cycle list.
 * `authoritative` is the catalog: an empty list, or a parent with no Key Point
 * definitions, yields no active Key Points. Stored expectations stay in history.
 * `pre-scoped` means the caller already selected the timings. Array length is
 * not that signal.
 */
export type KeyPointTimingCatalog = "authoritative" | "pre-scoped";

/**
 * A supplied catalog with no Key Point definitions is authoritative: stored
 * expectations for a missing definition do not stay active.
 * A timing whose cycle is absent is not treated as published.
 * The governing definition supplies occurrence tracking when the stored row has none.
 */
export function selectGoverningKeyPointTimings(input: {
  cycles: readonly OperationalCycleDefinition[];
  timings: readonly KeyTimeDayTiming[];
  serviceDate?: string;
  catalog?: KeyPointTimingCatalog;
}): KeyTimeDayTiming[] {
  if (input.catalog === "pre-scoped") return [...input.timings];
  const keyTimes = input.cycles.filter((cycle) => cycle.nodeKind === "KEY_TIME");
  if (keyTimes.length === 0) return [];
  const governing = new Map(
    governingKeyTimeCycles(input.cycles, input.serviceDate).map((cycle) => [cycle.id, cycle] as const),
  );
  const selected: KeyTimeDayTiming[] = [];
  for (const row of input.timings) {
    const cycle = governing.get(row.cycleId);
    if (!cycle) continue;
    const group = cycle.keyTimeGroups.find((item) => item.id === row.keyTimeGroupId);
    if (!group || !group.spaceIds.includes(row.spaceId)) continue;
    if (row.occurrenceTracking == null && cycle.occurrenceTracking) {
      selected.push({ ...row, occurrenceTracking: cycle.occurrenceTracking });
    } else {
      selected.push(row);
    }
  }
  return selected;
}
