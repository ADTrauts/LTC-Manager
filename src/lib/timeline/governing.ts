import { isCycleEffectiveOnDate } from "@/lib/operational-cycles/cycle-lifecycle";
import type { KeyTimeDayTiming } from "@/lib/operational-cycles/key-time-day-expectation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { toServiceDateKey } from "@/lib/operational-time";

/**
 * The Key Point version that governs one service date.
 * A published version wins over a retired sibling that still overlaps the date.
 * A retired version remains governing when it is the only version effective that day.
 * Drafts are excluded. When the caller passed no Key Point definitions, timings stay
 * as already scoped.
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

export function selectGoverningKeyPointTimings(input: {
  cycles: readonly OperationalCycleDefinition[];
  timings: readonly KeyTimeDayTiming[];
  serviceDate?: string;
}): KeyTimeDayTiming[] {
  const keyTimes = input.cycles.filter((cycle) => cycle.nodeKind === "KEY_TIME");
  if (keyTimes.length === 0) return [...input.timings];
  const governing = new Map(
    governingKeyTimeCycles(input.cycles, input.serviceDate).map((cycle) => [cycle.id, cycle] as const),
  );
  return input.timings.filter((row) => {
    const cycle = governing.get(row.cycleId);
    if (!cycle) return false;
    const group = cycle.keyTimeGroups.find((item) => item.id === row.keyTimeGroupId);
    if (!group) return false;
    return group.spaceIds.includes(row.spaceId);
  });
}
