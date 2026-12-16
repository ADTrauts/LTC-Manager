/**
 * Historical Key Point interpretation for Audit and Reports.
 * One department and one facility service date. The governing definition,
 * the deadline, and the evidence each stay with their owner.
 */

import { currentKeyPointActual } from "@/lib/operational-cycles/cycle-canonical";
import {
  effectiveKeyPointDueLocal,
  type KeyPointTracking,
  type KeyTimeDayTiming,
} from "@/lib/operational-cycles/key-time-day-expectation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { parseFacilityLocalScheduledStartOnDate } from "@/lib/operational-time";

import { governingKeyTimeCycles, selectGoverningKeyPointTimings } from "./governing";
import { establishedKeyPointOccurrenceKey } from "./identity";
import { projectEstablishedKeyPoint } from "./project-key-point";

export type KeyPointHistoryExpectation = {
  id: string;
  facilityId?: string;
  departmentId: string;
  serviceDate: Date;
  cycleId: string;
  cycleStableKey: string;
  cycleVersion: number;
  cycleLabel: string;
  parentCycleLabel?: string | null;
  displayPath?: string | null;
  keyTimeGroupId: string;
  spaceId: string;
  configuredDueLocal: string;
  adjustedDueLocal: string | null;
  adjustedAt?: Date | null;
};

export type KeyPointHistoryActual = {
  id?: string;
  departmentId: string;
  serviceDate?: Date;
  cycleId?: string;
  cycleStableKey: string;
  cycleVersion: number;
  spaceId: string | null;
  actualLocal: string;
  recordedAt: Date;
  correctsActualId?: string | null;
};

export type KeyPointHistoryAdjustment = {
  departmentId: string;
  serviceDate?: Date;
  cycleId: string;
  adjustedDueLocal: string | null;
  recordedAt: Date;
};

export type KeyPointEvidenceKind = "obligation" | "plan_only" | "actual_only";

export type ReconstructedKeyPoint = {
  expectationId: string | null;
  occurrenceKey: string | null;
  departmentId: string;
  serviceDate: string;
  cycleId: string;
  cycleStableKey: string;
  governingVersion: number;
  actualVersion: number | null;
  cycleLabel: string;
  cycleStatus: string;
  keyTimeGroupId: string | null;
  spaceId: string | null;
  keyPointGrain: "DEPARTMENT" | "LOCATION";
  occurrenceTracking: KeyPointTracking;
  plannedLocal: string | null;
  adjustedLocal: string | null;
  effectiveLocal: string | null;
  actualLocal: string | null;
  recordedAt: Date | null;
  occurredAt: Date | null;
  evidenceKind: KeyPointEvidenceKind;
  /** An established point may still be upcoming or due this minute. */
  pending?: boolean;
  deadlineUncertain?: boolean;
  /** Count a required obligation separately from its missing/late status. */
  required: boolean;
};

type Grain = "DEPARTMENT" | "LOCATION";

function onServiceDate(
  serviceDate: Date | undefined,
  serviceDateKey: string,
  toKey: (value: Date) => string,
): boolean {
  if (!serviceDate) return true;
  return toKey(serviceDate) === serviceDateKey;
}

function grainOf(cycle: OperationalCycleDefinition): Grain {
  return cycle.keyPointGrain === "DEPARTMENT" ? "DEPARTMENT" : "LOCATION";
}

function placeKey(grain: Grain, spaceId: string | null): string {
  return grain === "DEPARTMENT" ? "" : (spaceId ?? "");
}

function historyGrain(departmentId: string, stableKey: string, grain: Grain, spaceId: string | null): string {
  return `${departmentId}:${stableKey}:${placeKey(grain, spaceId)}`;
}

function trackingOf(cycle: OperationalCycleDefinition, explicit?: KeyPointTracking | null): KeyPointTracking {
  return explicit ?? cycle.occurrenceTracking ?? "REQUIRED";
}

function requiredObligation(tracking: KeyPointTracking, evidenceKind: KeyPointEvidenceKind): boolean {
  return evidenceKind === "obligation" && tracking === "REQUIRED";
}

/**
 * The later owner adjustment wins, including a restoration to the configured minute.
 * An older expectation overlay does not stay in force after that restoration.
 */
function winningDue(
  configuredDueLocal: string,
  expectationAdjustedDueLocal: string | null,
  expectationAdjustedAt: Date | null,
  adjustment: DueAdjustment | undefined,
): { dueLocal: string; adjustedDueLocal: string | null; adjustedAt: Date | null; uncertain: boolean } {
  const uncertain = Boolean(adjustment?.conflict && (
    !expectationAdjustedDueLocal || !expectationAdjustedAt ||
    adjustment.at.getTime() >= expectationAdjustedAt.getTime()
  ));
  const effective = effectiveKeyPointDueLocal({
    configuredDueLocal,
    expectationAdjustedDueLocal,
    expectationAdjustedAt,
    latestAdjustmentDueLocal: adjustment?.dueLocal,
    latestAdjustmentAt: adjustment?.at,
  });
  const cycleWins =
    Boolean(adjustment) &&
    (!expectationAdjustedAt || adjustment!.at.getTime() >= expectationAdjustedAt.getTime());
  const dueLocal = effective ?? configuredDueLocal;
  return {
    dueLocal,
    uncertain,
    adjustedDueLocal: !uncertain && dueLocal !== configuredDueLocal ? dueLocal : null,
    adjustedAt: cycleWins ? (adjustment?.at ?? null) : expectationAdjustedAt,
  };
}

type DueAdjustment = { dueLocal: string; at: Date; conflict?: boolean };

function latestAdjustments(
  adjustments: readonly KeyPointHistoryAdjustment[],
): Map<string, DueAdjustment> {
  const latest = new Map<string, DueAdjustment>();
  const ordered = [...adjustments].sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
  for (const row of ordered) {
    if (!row.adjustedDueLocal) continue;
    const winner = latest.get(row.cycleId);
    if (winner) {
      // No append sequence is stored. Equal instants with different minutes
      // cannot establish a deadline by database order.
      if (winner.at.getTime() === row.recordedAt.getTime() && winner.dueLocal !== row.adjustedDueLocal) {
        winner.conflict = true;
      }
      continue;
    }
    latest.set(row.cycleId, { dueLocal: row.adjustedDueLocal, at: row.recordedAt });
  }
  return latest;
}

/** Published and retired Key Points that govern this date, plus every other cycle. */
export function visibleCyclesForServiceDate<T extends OperationalCycleDefinition>(
  cycles: readonly T[],
  serviceDate: string,
): T[] {
  const governing = new Set(governingKeyTimeCycles(cycles, serviceDate).map((cycle) => cycle.id));
  return cycles.filter((cycle) => cycle.nodeKind !== "KEY_TIME" || governing.has(cycle.id));
}

/**
 * Governing Key Points for one authorized department on one facility date.
 * A stored expectation without a governing definition is not an obligation.
 * A past date does not gain a row just because today's group lists the room.
 */
export function reconstructKeyPointHistory(input: {
  cycles: readonly OperationalCycleDefinition[];
  expectations: readonly KeyPointHistoryExpectation[];
  actuals: readonly KeyPointHistoryActual[];
  adjustments: readonly KeyPointHistoryAdjustment[];
  serviceDate: string;
  departmentId: string;
  timeZone: string;
  todayKey: string;
  nowLocalHhMm: string;
  serviceDateKeyOf?: (value: Date) => string;
  /** Verified report rooms for evidence from an earlier effective version. */
  visibleSpaceIds?: ReadonlySet<string>;
}): ReconstructedKeyPoint[] {
  const dateKeyOf = input.serviceDateKeyOf ?? ((value: Date) => value.toISOString().slice(0, 10));
  const sameDate = (value: Date | undefined) => onServiceDate(value, input.serviceDate, dateKeyOf);
  const expectations = input.expectations.filter(
    (row) => row.departmentId === input.departmentId && sameDate(row.serviceDate),
  );
  const actuals = input.actuals.filter(
    (row) => row.departmentId === input.departmentId && sameDate(row.serviceDate),
  );
  const adjustments = latestAdjustments(
    input.adjustments.filter((row) => row.departmentId === input.departmentId && sameDate(row.serviceDate)),
  );
  const governing = governingKeyTimeCycles(input.cycles, input.serviceDate);
  if (governing.length === 0) return [];
  const cycleById = new Map(governing.map((cycle) => [cycle.id, cycle] as const));
  const actualsByGrain = new Map<string, KeyPointHistoryActual[]>();
  for (const actual of actuals) {
    const cycle = governing.find((row) => row.stableKey === actual.cycleStableKey);
    if (!cycle) continue;
    const grain = grainOf(cycle);
    // A department point and a room point do not share evidence.
    if (grain === "DEPARTMENT" ? Boolean(actual.spaceId) : !actual.spaceId) continue;
    const key = historyGrain(input.departmentId, actual.cycleStableKey, grain, grain === "DEPARTMENT" ? null : actual.spaceId);
    const list = actualsByGrain.get(key) ?? [];
    list.push(actual);
    actualsByGrain.set(key, list);
  }

  const timings: KeyTimeDayTiming[] = [];
  const uncertainIds = new Set<string>();
  for (const expectation of expectations) {
    const cycle = cycleById.get(expectation.cycleId);
    if (!cycle) continue;
    const due = winningDue(
      expectation.configuredDueLocal,
      expectation.adjustedDueLocal,
      expectation.adjustedAt ?? null,
      adjustments.get(expectation.cycleId),
    );
    const grain = grainOf(cycle);
    if (due.uncertain) uncertainIds.add(expectation.id);
    const placeId = grain === "DEPARTMENT" ? null : expectation.spaceId;
    const actual = currentKeyPointActual(
      actualsByGrain.get(historyGrain(input.departmentId, expectation.cycleStableKey, grain, placeId)) ?? [],
    );
    timings.push({
      expectationId: expectation.id,
      spaceId: expectation.spaceId,
      cycleId: expectation.cycleId,
      cycleStableKey: expectation.cycleStableKey,
      cycleVersion: cycle.version,
      cycleLabel: cycle.label,
      parentCycleLabel: expectation.parentCycleLabel ?? null,
      displayPath: expectation.displayPath?.trim() || cycle.label,
      keyTimeGroupId: expectation.keyTimeGroupId,
      configuredDueLocal: expectation.configuredDueLocal,
      adjustedDueLocal: due.adjustedDueLocal,
      expectedToday: due.dueLocal,
      actualDueLocal: actual?.actualLocal ?? null,
      completedAt: actual?.recordedAt ?? null,
      adjustedAt: due.adjustedAt,
      occurrenceTracking: trackingOf(cycle),
      keyPointGrain: grain,
    });
  }

  const selected = selectGoverningKeyPointTimings({
    cycles: input.cycles,
    timings: timings.filter((row) => cycleById.get(row.cycleId)?.keyPointGrain !== "DEPARTMENT"),
    serviceDate: input.serviceDate,
    catalog: "authoritative",
  });
  // Old fixtures may have anchored a department checkpoint to one or more rooms.
  // Only one such anchor can represent the department's single due group.
  const anchored = new Set<string>();
  for (const timing of [...timings].sort((a, b) =>
    (b.adjustedAt?.getTime() ?? 0) - (a.adjustedAt?.getTime() ?? 0) ||
    a.expectationId.localeCompare(b.expectationId)
  )) {
    const cycle = cycleById.get(timing.cycleId);
    if (!cycle || grainOf(cycle) !== "DEPARTMENT") continue;
    const group = cycle.keyTimeGroups.find((item) => item.id === timing.keyTimeGroupId);
    if (!group || anchored.has(cycle.id)) continue;
    anchored.add(cycle.id);
    selected.push(timing);
  }

  const covered = new Set<string>();
  const rows: ReconstructedKeyPoint[] = [];
  for (const timing of selected) {
    const cycle = cycleById.get(timing.cycleId);
    if (!cycle) continue;
    const grain = grainOf(cycle);
    const placeId = grain === "DEPARTMENT" ? null : timing.spaceId;
    const key = historyGrain(input.departmentId, timing.cycleStableKey, grain, placeId);
    covered.add(key);
    const actual = currentKeyPointActual(actualsByGrain.get(key) ?? []);
    const tracking = trackingOf(cycle, timing.occurrenceTracking);
    const entry = projectEstablishedKeyPoint({
      timing,
      serviceDate: input.serviceDate,
      todayKey: input.todayKey,
      timeZone: input.timeZone,
      nowLocalHhMm: input.nowLocalHhMm,
      departmentId: input.departmentId,
      cycleStatus: cycle.status,
    });
    const deadlineUncertain = uncertainIds.has(timing.expectationId);
    const effectiveLocal = deadlineUncertain ? null : entry?.timing.effectiveLocal ?? timing.expectedToday;
    const actualLocal = actual?.actualLocal ?? null;
    rows.push({
      expectationId: timing.expectationId,
      occurrenceKey: establishedKeyPointOccurrenceKey({
        serviceDate: input.serviceDate,
        expectationId: timing.expectationId,
      }),
      departmentId: input.departmentId,
      serviceDate: input.serviceDate,
      cycleId: cycle.id,
      cycleStableKey: cycle.stableKey,
      governingVersion: cycle.version,
      actualVersion: actual?.cycleVersion ?? null,
      cycleLabel: cycle.label,
      cycleStatus: cycle.status,
      keyTimeGroupId: timing.keyTimeGroupId,
      spaceId: placeId,
      keyPointGrain: grain,
      occurrenceTracking: tracking,
      plannedLocal: timing.configuredDueLocal,
      adjustedLocal: timing.adjustedDueLocal,
      effectiveLocal,
      actualLocal,
      recordedAt: actual?.recordedAt ?? null,
      occurredAt: actualLocal
        ? parseFacilityLocalScheduledStartOnDate(actualLocal, input.serviceDate, input.timeZone)
        : null,
      evidenceKind: "obligation",
      required: requiredObligation(tracking, "obligation"),
      deadlineUncertain,
      pending: tracking === "REQUIRED" && !actual &&
        (deadlineUncertain ? input.serviceDate >= input.todayKey : entry?.ownerStatus !== "overdue"),
    });
  }

  for (const [key, group] of actualsByGrain) {
    if (covered.has(key)) continue;
    const actual = currentKeyPointActual(group);
    if (!actual) continue;
    const cycle = governing.find((row) => row.stableKey === actual.cycleStableKey);
    if (!cycle) continue;
    const grain = grainOf(cycle);
    const placeId = grain === "DEPARTMENT" ? null : actual.spaceId;
    if (grain === "LOCATION" && !cycle.keyTimeGroups.some((item) => placeId && item.spaceIds.includes(placeId))) {
      // A superseded room can retain its evidence, never a new obligation.
      if (!placeId || !input.visibleSpaceIds?.has(placeId)) continue;
      const source = input.cycles.find((item) =>
        item.id === actual.cycleId && item.stableKey === actual.cycleStableKey &&
        item.version === actual.cycleVersion && grainOf(item) === "LOCATION"
      );
      if (!source?.keyTimeGroups.some((item) => item.spaceIds.includes(placeId))) continue;
    }
    if (grain === "DEPARTMENT" && actual.spaceId) continue;
    const evidenceKey = historyGrain(input.departmentId, cycle.stableKey, grain, placeId);
    if (covered.has(evidenceKey)) continue;
    covered.add(evidenceKey);
    const tracking = trackingOf(cycle);
    // Department points have one dated definition and a null-space actual.
    // The room expectation planner produces no row for this grain.
    const departmentGroup = grain === "DEPARTMENT" && cycle.keyTimeGroups.length === 1
      ? cycle.keyTimeGroups[0] : null;
    const due = departmentGroup
      ? winningDue(departmentGroup.dueLocal, null, null, adjustments.get(cycle.id))
      : null;
    rows.push({
      expectationId: null,
      occurrenceKey: null,
      departmentId: input.departmentId,
      serviceDate: input.serviceDate,
      cycleId: cycle.id,
      cycleStableKey: cycle.stableKey,
      governingVersion: cycle.version,
      actualVersion: actual.cycleVersion,
      cycleLabel: cycle.label,
      cycleStatus: cycle.status,
      keyTimeGroupId: departmentGroup?.id ?? null,
      spaceId: placeId,
      keyPointGrain: grain,
      occurrenceTracking: tracking,
      plannedLocal: departmentGroup?.dueLocal ?? null,
      adjustedLocal: due?.adjustedDueLocal ?? null,
      deadlineUncertain: due?.uncertain,
      effectiveLocal: due?.uncertain ? null : due?.dueLocal ?? null,
      actualLocal: actual.actualLocal,
      recordedAt: actual.recordedAt,
      occurredAt: parseFacilityLocalScheduledStartOnDate(actual.actualLocal, input.serviceDate, input.timeZone),
      evidenceKind: due ? "obligation" : "actual_only",
      required: Boolean(due) && tracking === "REQUIRED",
    });
  }

  if (input.serviceDate !== input.todayKey) return rows;

  for (const cycle of governing) {
    const grain = grainOf(cycle);
    const tracking = trackingOf(cycle);
    if (grain === "DEPARTMENT") {
      const key = historyGrain(input.departmentId, cycle.stableKey, grain, null);
      if (covered.has(key)) continue;
      const group = cycle.keyTimeGroups[0];
      if (!group) continue;
      rows.push(
        planOnly({
          cycle,
          departmentId: input.departmentId,
          serviceDate: input.serviceDate,
          grain,
          tracking,
          spaceId: null,
          groupId: group.id ?? null,
          dueLocal: group.dueLocal,
          adjustment: adjustments.get(cycle.id),
        }),
      );
      continue;
    }
    for (const group of cycle.keyTimeGroups) {
      for (const spaceId of group.spaceIds) {
        const key = historyGrain(input.departmentId, cycle.stableKey, grain, spaceId);
        if (covered.has(key)) continue;
        rows.push(
          planOnly({
            cycle,
            departmentId: input.departmentId,
            serviceDate: input.serviceDate,
            grain,
            tracking,
            spaceId,
            groupId: group.id ?? null,
            dueLocal: group.dueLocal,
            adjustment: adjustments.get(cycle.id),
          }),
        );
      }
    }
  }
  return rows;
}

function planOnly(input: {
  cycle: OperationalCycleDefinition;
  departmentId: string;
  serviceDate: string;
  grain: Grain;
  tracking: KeyPointTracking;
  spaceId: string | null;
  groupId: string | null;
  dueLocal: string;
  adjustment?: DueAdjustment;
}): ReconstructedKeyPoint {
  const due = winningDue(input.dueLocal, null, null, input.adjustment);
  return {
    expectationId: null,
    occurrenceKey: null,
    departmentId: input.departmentId,
    serviceDate: input.serviceDate,
    cycleId: input.cycle.id,
    cycleStableKey: input.cycle.stableKey,
    governingVersion: input.cycle.version,
    actualVersion: null,
    cycleLabel: input.cycle.label,
    cycleStatus: input.cycle.status,
    keyTimeGroupId: input.groupId,
    spaceId: input.spaceId,
    keyPointGrain: input.grain,
    occurrenceTracking: input.tracking,
    plannedLocal: input.dueLocal,
    adjustedLocal: due.adjustedDueLocal,
    deadlineUncertain: due.uncertain,
    effectiveLocal: due.uncertain ? null : due.dueLocal,
    actualLocal: null,
    recordedAt: null,
    occurredAt: null,
    evidenceKind: "plan_only",
    required: requiredObligation(input.tracking, "plan_only"),
  };
}
