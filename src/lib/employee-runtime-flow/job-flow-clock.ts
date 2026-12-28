/**
 * Employee Job Flow timeline geometry from assigned Runtime Location State
 * plus published Operating Rhythm. Does not load Dashboard facts.
 */

import { projectDashboardClockDetail, type DashboardClockDetail } from "@/lib/dashboard/clock-detail";
import { projectDashboardClock, type DashboardClockOverview } from "@/lib/dashboard/clock-overview";
import type { KeyTimeDayTiming } from "@/lib/operational-cycles/key-time-day-expectation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { getFacilityLocalParts } from "@/lib/operational-time";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";

import { checkJobFlowCopies } from "./job-flow-copies";

export type EmployeeJobFlowClock = {
  overview: DashboardClockOverview;
  detail: DashboardClockDetail;
};

export function timingsFromAssignedStates(
  states: readonly RuntimeLocationState[],
  assignedSpaceIds: ReadonlySet<string>,
  cycles: readonly OperationalCycleDefinition[] = [],
  scope?: { operationalDateKey?: string; departmentId?: string; selectedSpaceId?: string | null },
): KeyTimeDayTiming[] {
  const trackingByCycle = new Map(
    cycles.map((cycle) => [cycle.id, cycle.occurrenceTracking ?? (cycle.nodeKind === "KEY_TIME" ? "REQUIRED" : undefined)]),
  );
  const rows: KeyTimeDayTiming[] = [];
  const seen = new Set<string>();
  const scoped = states.filter(({ identity: { location } }) =>
    assignedSpaceIds.has(location.spaceId) && (!scope?.departmentId || location.departmentId === scope.departmentId));
  for (const state of checkJobFlowCopies(scoped, scope?.operationalDateKey ?? null, false).states) {
    const spaceId = state.identity.location.spaceId;
    // A disputed ID across assigned rooms must stay disputed on a single-room page.
    if (scope?.selectedSpaceId && spaceId !== scope.selectedSpaceId) continue;
    const serviceDate = state.asOf?.operationalDateKey ?? null;
    if (scope?.operationalDateKey && serviceDate && serviceDate !== scope.operationalDateKey) continue;
    for (const item of state.milestones.items) {
      const occurrence = item.occurrence;
      const configured = item.timing.configured;
      const expected = item.timing.expectedToday ?? item.timing.adjusted ?? configured;
      if (!occurrence || !configured || !expected) continue;
      if (serviceDate && occurrence.serviceDate !== serviceDate) continue;
      if (scope?.operationalDateKey && occurrence.serviceDate !== scope.operationalDateKey) continue;
      if (scope?.departmentId && occurrence.departmentId !== scope.departmentId) continue;
      if (seen.has(occurrence.occurrenceKey)) continue;
      seen.add(occurrence.occurrenceKey);
      rows.push({
        expectationId: occurrence.expectationId,
        spaceId,
        spaceName: state.identity.displayName,
        unitId: state.identity.location.unitId,
        unitName: state.identity.hierarchy.unitName,
        cycleId: occurrence.cycleId,
        cycleStableKey: item.cycleStableKey ?? occurrence.cycleId,
        cycleVersion: occurrence.cycleVersion,
        cycleLabel: item.label,
        parentCycleLabel: state.operation.current?.label ?? null,
        displayPath: item.label,
        keyTimeGroupId: occurrence.keyTimeGroupId,
        configuredDueLocal: configured,
        adjustedDueLocal: item.timing.adjusted,
        expectedToday: expected,
        actualDueLocal: item.timing.actual,
        completedAt: item.timing.recordedAt,
        adjustedAt: item.timing.adjustedAt ?? null,
        occurrenceTracking:
          trackingByCycle.get(occurrence.cycleId) ??
          (item.acceptsCompletion === false ? "NONE" : "REQUIRED"),
      });
    }
  }
  return rows;
}

export function projectEmployeeJobFlowClock(input: {
  cycles: readonly OperationalCycleDefinition[];
  states: readonly RuntimeLocationState[];
  assignedSpaceIds: readonly string[];
  selectedSpaceId?: string | null;
  now: Date;
  facilityTimezone: string;
  operationalDateKey: string;
  departmentId: string;
}): EmployeeJobFlowClock | null {
  if (input.cycles.length === 0 || input.assignedSpaceIds.length === 0) return null;
  const assigned = new Set(input.assignedSpaceIds);
  if (input.selectedSpaceId && !assigned.has(input.selectedSpaceId)) return null;
  const spaceIdFilter = input.selectedSpaceId ? new Set([input.selectedSpaceId]) : assigned;
  const parts = getFacilityLocalParts(input.now, input.facilityTimezone);
  const nowLocalHhMm = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
  const clockInput = {
    cycles: input.cycles,
    timings: timingsFromAssignedStates(input.states, assigned, input.cycles, {
      selectedSpaceId: input.selectedSpaceId,
      operationalDateKey: input.operationalDateKey,
      departmentId: input.departmentId,
    }),
    now: input.now,
    facilityTimezone: input.facilityTimezone,
    operationalDateKey: input.operationalDateKey,
    nowLocalHhMm,
    spaceIdFilter,
    departmentId: input.departmentId,
    locationNames: input.states
      .filter((state) => spaceIdFilter.has(state.identity.location.spaceId))
      .map((state) => ({
        spaceId: state.identity.location.spaceId,
        name: state.identity.displayName,
      })),
  };
  const overview = projectDashboardClock(clockInput);
  const detail = projectDashboardClockDetail(clockInput);
  if (!overview || !detail) return null;
  return { overview, detail };
}
