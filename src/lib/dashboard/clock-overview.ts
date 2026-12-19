import { isCycleEffectiveOnDate } from "@/lib/operational-cycles/cycle-lifecycle";
import { effectiveMealType } from "@/lib/operational-cycles/cycle-hierarchy";
import { isApplicableWeekday, resolveCycleWindowInstants } from "@/lib/operational-cycles/cycle-windows";
import { formatClock12 } from "@/lib/operational-cycles/day-expectation";
import {
  buildCyclesByStableKey,
  effectiveCycleSpaceIds,
  isCanonicalCycleLocationMode,
} from "@/lib/operational-cycles/effective-cycle-spaces";
import {
  describeKeyTimeStatus,
  type KeyTimeDayTiming,
} from "@/lib/operational-cycles/key-time-day-expectation";
import {
  selectCurrentDayKeyTimeGroups,
  type CurrentDayKeyTimeGroupSummary,
} from "@/lib/operational-cycles/present-run-operation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  parseFacilityLocalScheduledStartOnDate,
  toServiceDateKey,
} from "@/lib/operational-time";

export type ClockIconName =
  | "sunrise"
  | "sun"
  | "moon"
  | "layers"
  | "check"
  | "tick"
  | "alert"
  | "help"
  | "clock"
  | "target"
  | "active"
  | "building"
  | "expand"
  | "right"
  | "food"
  | "users"
  | "clipboard"
  | "maintenance"
  | "info"
  | "x"
  | "shrink"
  | "timeline"
  | "up"
  | "down"
  | "square"
  | "sub"
  | "diamond";

export type ClockPalette = {
  tone: string;
  deep: string;
  high: string;
  pale: string;
  wash: string;
  edge: string;
  bar: string;
  hover: string;
};

/** Supplied day-part palettes, in the reference order. */
export const CLOCK_PALETTES: readonly ClockPalette[] = [
  { tone: "#e38324", deep: "#813f0c", high: "#975017", pale: "#fff5e7", wash: "#fffaf3", edge: "#f1d1a4", bar: "#ffedcf", hover: "#ffe2b3" },
  { tone: "#3786d3", deep: "#184d80", high: "#225f97", pale: "#edf6ff", wash: "#f5faff", edge: "#bdd8f2", bar: "#deeeff", hover: "#cfe6fc" },
  { tone: "#8663ce", deep: "#4d3488", high: "#6044a1", pale: "#f4f0ff", wash: "#faf8ff", edge: "#d7cbf3", bar: "#eae3ff", hover: "#ddd3fc" },
  { tone: "#1b9682", deep: "#145e52", high: "#176d61", pale: "#e9f8f4", wash: "#f4fcfa", edge: "#afdfd4", bar: "#d6f2ec", hover: "#c6ebe2" },
  { tone: "#d5617c", deep: "#88384c", high: "#9d3e56", pale: "#fff0f3", wash: "#fff8fa", edge: "#f3bfca", bar: "#ffe1e8", hover: "#fdd4df" },
];

export type ClockRowState = "done" | "delay" | "missing" | "due" | "future" | "active" | "elapsed";

export type ClockRow = {
  id: string;
  occurrenceKey: string | null;
  kind: "key" | "phase";
  atMs: number;
  timeLabel: string;
  name: string;
  state: ClockRowState;
  fraction: string;
  sequence: number;
  /** Informational markers stay visible and do not accept a row action. */
  selectable?: boolean;
};

export type ClockPeriod = {
  id: string;
  label: string;
  windowLabel: string;
  durationMinutes: number;
  paletteIndex: number;
  icon: "sunrise" | "sun" | "moon" | "layers";
  /** Null when meal type does not map to the supplied landscapes. */
  scene: 0 | 1 | 2 | null;
  artworkMapped: boolean;
  isCurrent: boolean;
  allKeysComplete: boolean;
  /** 0–1 elapsed share of this period. Set only while the period contains the evaluation instant. */
  progress: number | null;
  caption: string;
  captionLive: boolean;
  rows: ClockRow[];
};

export type ClockStripEntry =
  | { kind: "period"; id: string }
  | { kind: "gap"; id: string; title: string };

export type DashboardClockOverview = {
  departmentId: string;
  serviceDate: string;
  nowLabel: string;
  nowMs: number;
  focusedPeriodId: string;
  returnLabel: "Now" | "End of day" | "Between meals";
  periods: ClockPeriod[];
  strip: ClockStripEntry[];
};

const MEAL_ART: Record<string, { paletteIndex: number; icon: ClockPeriod["icon"]; scene: 0 | 1 | 2 }> = {
  BREAKFAST: { paletteIndex: 0, icon: "sunrise", scene: 0 },
  LUNCH: { paletteIndex: 1, icon: "sun", scene: 1 },
  DINNER: { paletteIndex: 2, icon: "moon", scene: 2 },
};

export function lengthText(ms: number): string {
  if (ms > 0 && ms < 60_000) return "<1m";
  const n = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(n / 60);
  const rest = n % 60;
  return [hours ? `${hours}h` : "", rest ? `${rest}m` : ""].filter(Boolean).join(" ") || "<1m";
}

export function sameMinute(left: Date, right: Date): boolean {
  return Math.floor(left.getTime() / 60_000) === Math.floor(right.getTime() / 60_000);
}

function nextServiceDate(dateKey: string): string {
  const date = facilityLocalDateToServiceDate(dateKey);
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + 1);
  return toServiceDateKey(next);
}

/** One governing definition per stable key, using the shared Key Point version rule. */
export function governingDefinitions(
  cycles: readonly OperationalCycleDefinition[],
  serviceDate: string,
  facilityTimezone: string,
): OperationalCycleDefinition[] {
  const byStableKey = new Map<string, OperationalCycleDefinition[]>();
  for (const cycle of cycles) {
    if (cycle.status !== "PUBLISHED" && cycle.status !== "RETIRED") continue;
    if (!isCanonicalCycleLocationMode(cycle.locationMode)) continue;
    if (!isCycleEffectiveOnDate(cycle, serviceDate)) continue;
    if (!isApplicableWeekday(cycle.applicableDaysOfWeek, serviceDate, facilityTimezone)) continue;
    const list = byStableKey.get(cycle.stableKey) ?? [];
    list.push(cycle);
    byStableKey.set(cycle.stableKey, list);
  }
  const governing: OperationalCycleDefinition[] = [];
  for (const list of byStableKey.values()) {
    const published = list.filter((cycle) => cycle.status === "PUBLISHED");
    const pool = published.length > 0 ? published : list;
    pool.sort(
      (left, right) =>
        right.version - left.version ||
        toServiceDateKey(right.effectiveFrom).localeCompare(toServiceDateKey(left.effectiveFrom)) ||
        right.id.localeCompare(left.id),
    );
    const winner = pool[0];
    if (winner) governing.push(winner);
  }
  return governing;
}

export function windowLabel(startLocal: string, endLocal: string): string {
  const start = formatClock12(startLocal) ?? startLocal;
  const end = formatClock12(endLocal) ?? endLocal;
  return `${start} – ${end}`;
}

export function rootOf(
  cycle: OperationalCycleDefinition,
  byKey: ReadonlyMap<string, OperationalCycleDefinition>,
): OperationalCycleDefinition | null {
  let cursor: OperationalCycleDefinition | undefined = cycle;
  const seen = new Set<string>();
  while (cursor?.parentStableKey && !seen.has(cursor.stableKey)) {
    seen.add(cursor.stableKey);
    cursor = byKey.get(cursor.parentStableKey);
  }
  if (!cursor || cursor.nodeKind !== "PERIOD" || cursor.parentStableKey) return null;
  return cursor;
}

export function inScope(
  cycle: OperationalCycleDefinition,
  byKey: ReadonlyMap<string, OperationalCycleDefinition>,
  spaceIdFilter: ReadonlySet<string> | undefined,
): boolean {
  if (!spaceIdFilter) return true;
  if (cycle.locationMode === "ALL_DEPARTMENT_UNITS" && !cycle.locationInheritFromParent) return true;
  const spaces = effectiveCycleSpaceIds(cycle, byKey);
  if (spaces.some((id) => spaceIdFilter.has(id))) return true;
  const owner = rootOf(cycle, byKey);
  if (!owner) return false;
  if (owner.locationMode === "ALL_DEPARTMENT_UNITS") return true;
  return effectiveCycleSpaceIds(owner, byKey).some((id) => spaceIdFilter.has(id));
}

export function memberIds(
  definition: OperationalCycleDefinition | undefined,
  group: CurrentDayKeyTimeGroupSummary,
  spaceIdFilter: ReadonlySet<string> | undefined,
): string[] {
  const defined = definition?.keyTimeGroups.find((item) => item.id === group.keyTimeGroupId)?.spaceIds ?? [];
  const unique = [...new Set(defined.filter(Boolean))];
  return spaceIdFilter ? unique.filter((id) => spaceIdFilter.has(id)) : unique;
}

export function agreedAdjustment(
  membership: readonly string[],
  rows: readonly KeyTimeDayTiming[],
  configured: string,
): string | null {
  if (membership.length === 0) return null;
  const bySpace = new Map(rows.filter((row) => membership.includes(row.spaceId)).map((row) => [row.spaceId, row]));
  const values: string[] = [];
  for (const id of membership) {
    const adjusted = bySpace.get(id)?.adjustedDueLocal;
    if (!adjusted) return null;
    values.push(adjusted);
  }
  if (new Set(values).size !== 1 || values[0] === configured) return null;
  return values[0] ?? null;
}

export function placeOnPeriod(
  local: string,
  operationalDateKey: string,
  facilityTimezone: string,
  parent: { startsAt: Date; endsAt: Date } | null,
): Date | null {
  const direct = parseFacilityLocalScheduledStartOnDate(local, operationalDateKey, facilityTimezone);
  if (!direct) return null;
  if (!parent) return direct;
  if (direct.getTime() >= parent.startsAt.getTime() && direct.getTime() <= parent.endsAt.getTime()) return direct;
  if (direct.getTime() < parent.startsAt.getTime()) {
    const shifted = parseFacilityLocalScheduledStartOnDate(local, nextServiceDate(operationalDateKey), facilityTimezone);
    if (shifted && shifted.getTime() >= parent.startsAt.getTime() && shifted.getTime() <= parent.endsAt.getTime()) {
      return shifted;
    }
  }
  return direct;
}

export function placeWindow(
  startLocal: string,
  endLocal: string,
  overnight: boolean,
  operationalDateKey: string,
  facilityTimezone: string,
  parent: { startsAt: Date; endsAt: Date } | null,
): { startsAt: Date; endsAt: Date } | null {
  const resolve = (dateKey: string) =>
    resolveCycleWindowInstants({
      operationalDateKey: dateKey,
      startLocal,
      endLocal,
      overnight,
      facilityTimezone,
    });
  const direct = resolve(operationalDateKey);
  if (!direct) return null;
  if (!parent) return direct;
  const inside =
    direct.startsAt.getTime() >= parent.startsAt.getTime() && direct.endsAt.getTime() <= parent.endsAt.getTime() + 1000;
  if (inside) return direct;
  if (direct.endsAt.getTime() <= parent.startsAt.getTime()) {
    const shifted = resolve(nextServiceDate(operationalDateKey));
    if (
      shifted &&
      shifted.startsAt.getTime() >= parent.startsAt.getTime() &&
      shifted.startsAt.getTime() < parent.endsAt.getTime()
    ) {
      return shifted;
    }
  }
  return direct;
}

/**
 * Full day-part overview for the Department clock.
 * Uses every scoped Key Point group, including groups that are already complete.
 */
/** One live target. Overlapping periods keep the projection's focus, not the first current period. */
export function clockLivePeriodId(clock: { focusedPeriodId: string }): string {
  return clock.focusedPeriodId;
}

export function projectDashboardClock(input: {
  cycles: readonly OperationalCycleDefinition[];
  timings: readonly KeyTimeDayTiming[];
  now: Date;
  facilityTimezone: string;
  operationalDateKey: string;
  nowLocalHhMm: string;
  spaceIdFilter?: ReadonlySet<string>;
  departmentId: string;
}): DashboardClockOverview | null {
  const published = governingDefinitions(input.cycles, input.operationalDateKey, input.facilityTimezone);
  const byKey = buildCyclesByStableKey(published);
  const byId = new Map(published.map((cycle) => [cycle.id, cycle]));
  const todayKey = toServiceDateKey(getFacilityServiceDate(input.facilityTimezone, input.now));
  const groups = selectCurrentDayKeyTimeGroups(
    published,
    input.timings,
    input.nowLocalHhMm,
    input.spaceIdFilter,
    input.operationalDateKey,
    todayKey,
  );

  const roots = published
    .filter((cycle) => cycle.nodeKind === "PERIOD" && !cycle.parentStableKey && cycle.startLocal && cycle.endLocal)
    .filter((cycle) => inScope(cycle, byKey, input.spaceIdFilter))
    .map((cycle) => {
      const window = resolveCycleWindowInstants({
        operationalDateKey: input.operationalDateKey,
        startLocal: cycle.startLocal!,
        endLocal: cycle.endLocal!,
        overnight: cycle.overnight,
        facilityTimezone: input.facilityTimezone,
      });
      return window ? { cycle, window } : null;
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort(
      (a, b) =>
        a.window.startsAt.getTime() - b.window.startsAt.getTime() ||
        a.cycle.displaySequence - b.cycle.displaySequence ||
        a.cycle.stableKey.localeCompare(b.cycle.stableKey),
    );

  if (roots.length === 0) return null;

  const groupsByRoot = new Map<string, CurrentDayKeyTimeGroupSummary[]>();
  for (const group of groups) {
    const cycle = byId.get(group.cycleId);
    if (!cycle) continue;
    const root = rootOf(cycle, byKey);
    if (!root) continue;
    const list = groupsByRoot.get(root.stableKey) ?? [];
    list.push(group);
    groupsByRoot.set(root.stableKey, list);
  }

  let unmapped = 0;
  const periods: ClockPeriod[] = roots.map(({ cycle, window }) => {
    const meal = effectiveMealType({ mealType: cycle.mealType, stableKey: cycle.stableKey, rows: published });
    const art = meal ? MEAL_ART[meal] : undefined;
    const paletteIndex = art ? art.paletteIndex : 3 + (unmapped++ % 2);
    const startMs = window.startsAt.getTime();
    const endMs = window.endsAt.getTime();
    const isCurrent = input.now.getTime() >= startMs && input.now.getTime() < endMs;
    const durationMinutes = Math.max(1, Math.round((endMs - startMs) / 60_000));
    const childPhases = published
      .filter((child) => child.nodeKind === "PERIOD" && child.parentStableKey)
      .filter((child) => {
        const top = rootOf(child, byKey);
        return top?.stableKey === cycle.stableKey;
      })
      .map((child) => {
        if (!child.startLocal || !child.endLocal) return null;
        const childWindow = placeWindow(
          child.startLocal,
          child.endLocal,
          child.overnight,
          input.operationalDateKey,
          input.facilityTimezone,
          { startsAt: window.startsAt, endsAt: window.endsAt },
        );
        return childWindow ? { child, childWindow } : null;
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    const activePhase = childPhases
      .filter(({ childWindow }) => input.now.getTime() >= childWindow.startsAt.getTime() && input.now.getTime() < childWindow.endsAt.getTime())
      .sort((a, b) => b.childWindow.startsAt.getTime() - a.childWindow.startsAt.getTime() || b.child.displaySequence - a.child.displaySequence)[0];

    const parentSpan = { startsAt: window.startsAt, endsAt: window.endsAt };
    const keyRows: ClockRow[] = (groupsByRoot.get(cycle.stableKey) ?? []).flatMap((group): ClockRow[] => {
      const definition = byId.get(group.cycleId);
      const membership = memberIds(definition, group, input.spaceIdFilter);
      const members = input.timings.filter(
        (row) =>
          row.cycleId === group.cycleId &&
          row.keyTimeGroupId === group.keyTimeGroupId &&
          membership.includes(row.spaceId),
      );
      const agreed = agreedAdjustment(membership, members, group.configuredDueLocal);
      const shownLocal = agreed ?? group.configuredDueLocal;
      // Stored room expectations belong to the owner's civil service date, even
      // under an overnight parent. Only a plan without timings follows its window.
      const hasStoredTiming = members.length > 0;
      const dueAt = hasStoredTiming
        ? parseFacilityLocalScheduledStartOnDate(shownLocal, input.operationalDateKey, input.facilityTimezone)
        : placeOnPeriod(shownLocal, input.operationalDateKey, input.facilityTimezone, parentSpan);
      if (!dueAt) return [];
      // A future plan with no stored expectation stays a preview on the strip.
      const overdueMembers = !hasStoredTiming && dueAt > input.now ? 0 : group.overdue;
      const adjustedOpen = members.some((row) => !row.actualDueLocal && row.adjustedDueLocal);
      const tracking = definition?.occurrenceTracking ?? "REQUIRED";
      if (tracking === "NONE") {
        const past = input.now.getTime() > dueAt.getTime() && !sameMinute(input.now, dueAt);
        const upcoming = input.now.getTime() < dueAt.getTime() && !sameMinute(input.now, dueAt);
        return [{
          id: group.occurrenceKey ?? `${group.cycleId}:${group.keyTimeGroupId}`,
          occurrenceKey: group.occurrenceKey ?? null,
          kind: "key" as const,
          atMs: dueAt.getTime(),
          timeLabel: formatClock12(shownLocal) ?? shownLocal,
          name: group.label,
          state: sameMinute(input.now, dueAt) ? "due" : past ? "elapsed" : "future",
          fraction: sameMinute(input.now, dueAt)
            ? "Due now"
            : upcoming
              ? `In ${lengthText(dueAt.getTime() - input.now.getTime())}`
              : describeKeyTimeStatus({
                  configuredDueLocal: group.configuredDueLocal,
                  adjustedDueLocal: agreed,
                  nowLocalHhMm: input.nowLocalHhMm,
                  occurrenceTracking: "NONE",
                }).label,
          sequence: definition?.displaySequence ?? 0,
          selectable: false,
        }];
      }
      const complete = group.total > 0 && group.completed === group.total;
      let state: ClockRowState = "future";
      if (complete) state = "done";
      else if (adjustedOpen) state = "delay";
      else if (overdueMembers > 0) state = "missing";
      else if (sameMinute(input.now, dueAt)) state = "due";
      else if (group.completed > 0) state = "active";
      else if (input.now.getTime() < dueAt.getTime()) state = "future";
      let fraction: string;
      if (group.total > 0 && (complete || group.completed > 0)) fraction = `${group.completed} of ${group.total}`;
      else if (overdueMembers > 0) fraction = `${overdueMembers} to review`;
      else if (sameMinute(input.now, dueAt)) fraction = "Due now";
      else if (input.now.getTime() < dueAt.getTime()) fraction = `In ${lengthText(dueAt.getTime() - input.now.getTime())}`;
      else if (!agreed && members.some((row) => row.adjustedDueLocal)) fraction = `${group.completed} of ${group.total}`;
      else {
        fraction = describeKeyTimeStatus({
          configuredDueLocal: group.configuredDueLocal,
          adjustedDueLocal: agreed,
          nowLocalHhMm: input.nowLocalHhMm,
          occurrenceTracking: tracking,
        }).label;
      }
      return [{
        id: group.occurrenceKey ?? `${group.cycleId}:${group.keyTimeGroupId}`,
        occurrenceKey: group.occurrenceKey ?? null,
        kind: "key" as const,
        atMs: dueAt.getTime(),
        timeLabel: formatClock12(shownLocal) ?? shownLocal,
        name: group.label,
        state,
        fraction,
        sequence: definition?.displaySequence ?? 0,
      }];
    });

    const seenGroups = new Set(keyRows.map((row) => row.id));
    const markerRows: ClockRow[] = [];
    for (const point of published) {
      if (point.nodeKind !== "KEY_TIME") continue;
      if (rootOf(point, byKey)?.stableKey !== cycle.stableKey) continue;
      const informational = point.keyPointGrain === "DEPARTMENT" || point.occurrenceTracking === "NONE";
      if (!informational) continue;
      for (const group of point.keyTimeGroups) {
        const rooms = group.spaceIds.filter(Boolean);
        if (rooms.length > 0 || !group.dueLocal?.trim() || !group.id) continue;
        const id = `${point.id}:${group.id}`;
        if (seenGroups.has(id)) continue;
        const dueAt = placeOnPeriod(group.dueLocal, input.operationalDateKey, input.facilityTimezone, parentSpan);
        if (!dueAt) continue;
        const past = input.now.getTime() > dueAt.getTime() && !sameMinute(input.now, dueAt);
        markerRows.push({
          id,
          occurrenceKey: null,
          kind: "key",
          atMs: dueAt.getTime(),
          timeLabel: formatClock12(group.dueLocal) ?? group.dueLocal,
          name: point.label,
          state: sameMinute(input.now, dueAt) ? "due" : past ? "elapsed" : "future",
          fraction: sameMinute(input.now, dueAt)
            ? "Due now"
            : input.now.getTime() < dueAt.getTime()
              ? `In ${lengthText(dueAt.getTime() - input.now.getTime())}`
              : describeKeyTimeStatus({
                  configuredDueLocal: group.dueLocal,
                  nowLocalHhMm: input.nowLocalHhMm,
                  occurrenceTracking: "NONE",
                }).label,
          sequence: point.displaySequence,
          selectable: false,
        });
      }
    }

    const phaseRows: ClockRow[] = childPhases
      .filter(({ child }) => child.cycleType === "CLOSEOUT")
      .flatMap(({ child }) => {
        if (!child.startLocal || !child.endLocal) return [];
        const placed = placeWindow(
          child.startLocal,
          child.endLocal,
          child.overnight,
          input.operationalDateKey,
          input.facilityTimezone,
          parentSpan,
        );
        if (!placed) return [];
        const start = placed.startsAt.getTime();
        const phaseEnd = placed.endsAt.getTime();
        let state: ClockRowState = "future";
        let fraction = `In ${lengthText(start - input.now.getTime())}`;
        if (input.now.getTime() >= phaseEnd) {
          state = "elapsed";
          fraction = "Elapsed";
        } else if (input.now.getTime() >= start) {
          state = "active";
          fraction = `${lengthText(phaseEnd - input.now.getTime())} left`;
        }
        return [{
          id: `${cycle.stableKey}:phase:${child.stableKey}`,
          occurrenceKey: child.stableKey,
          kind: "phase" as const,
          atMs: start,
          timeLabel: formatClock12(child.startLocal) ?? child.startLocal ?? "",
          name: child.label,
          state,
          fraction,
          sequence: child.displaySequence,
        }];
      });

    const rows = [...keyRows, ...markerRows, ...phaseRows].sort(
      (a, b) => a.atMs - b.atMs || a.sequence - b.sequence || (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "key" ? -1 : 1),
    );
    const keyed = keyRows.filter((row) => row.selectable !== false);
    const allKeysComplete = keyed.length > 0 && keyed.every((row) => row.state === "done");
    let caption = "Upcoming";
    let captionLive = false;
    if (input.now.getTime() >= endMs) caption = "Ended";
    else if (isCurrent) {
      captionLive = true;
      caption = activePhase ? `${activePhase.child.label} in progress` : "In progress";
    }
    return {
      id: cycle.stableKey,
      label: cycle.label,
      windowLabel: windowLabel(cycle.startLocal!, cycle.endLocal!),
      durationMinutes,
      paletteIndex,
      icon: art?.icon ?? "layers",
      scene: art?.scene ?? null,
      artworkMapped: Boolean(art),
      isCurrent,
      allKeysComplete,
      progress: isCurrent ? Math.min(1, Math.max(0, (input.now.getTime() - startMs) / (endMs - startMs))) : null,
      caption,
      captionLive,
      rows,
    };
  });

  const upcoming = roots.find((root) => root.window.startsAt.getTime() > input.now.getTime());
  const focused =
    [...periods].reverse().find((period) => period.isCurrent) ??
    (upcoming ? periods.find((period) => period.id === upcoming.cycle.stableKey) : undefined) ??
    periods[periods.length - 1]!;
  const lastEnd = roots[roots.length - 1]!.window.endsAt.getTime();
  const returnLabel: DashboardClockOverview["returnLabel"] = periods.some((period) => period.isCurrent)
    ? "Now"
    : input.now.getTime() >= lastEnd
      ? "End of day"
      : "Between meals";

  const strip: ClockStripEntry[] = [];
  let coveredUntil: number | null = null;
  let coveredBy: (typeof roots)[number] | null = null;
  for (const root of roots) {
    const start = root.window.startsAt.getTime();
    if (coveredUntil != null && coveredBy && start > coveredUntil) {
      strip.push({
        kind: "gap",
        id: `${coveredBy.cycle.stableKey}:${root.cycle.stableKey}`,
        title: windowLabel(coveredBy.cycle.endLocal!, root.cycle.startLocal!),
      });
    }
    strip.push({ kind: "period", id: root.cycle.stableKey });
    const end = root.window.endsAt.getTime();
    if (coveredUntil == null || end > coveredUntil) {
      coveredUntil = end;
      coveredBy = root;
    }
  }

  return {
    departmentId: input.departmentId,
    serviceDate: input.operationalDateKey,
    nowLabel: formatClock12(input.nowLocalHhMm) ?? input.nowLocalHhMm,
    nowMs: input.now.getTime(),
    focusedPeriodId: focused.id,
    returnLabel,
    periods,
    strip,
  };
}
