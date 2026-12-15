/**
 * Canonical Dietary coverage state.
 *
 * Assigned language only. Never Present / punched-in / on the floor.
 * ScheduleEntry and Team membership never satisfy a slot.
 *
 * Call-down AT_RISK uses the existing AssignmentOverride signal already
 * attached to a filling OperationalAssignment (`hasCallDown`). No new
 * text heuristics. If that field is absent, only partial-fill AT_RISK applies.
 */

import { coverageGrainKey } from "@/lib/scheduling/coverage-episodes/decide";
import { responsibilityWindowsOverlap } from "@/lib/scheduling/operational-assignments/responsibility-window";
import { isPlanFrontlineVisible } from "@/lib/scheduling/operational-assignments/assignment-plan";

import type {
  CanonicalCoverageState,
  CoverageAssignmentActual,
  CoveragePlanLifecycle,
  ResolvedCoverageExpectation,
} from "./types";

const ELIGIBLE_ASSIGNMENT_STATUSES = new Set(["PLANNED", "ACTIVE"]);

const COVERAGE_STATE_SEVERITY: Record<CanonicalCoverageState, number> = {
  UNCOVERED: 5,
  AT_RISK: 4,
  NOT_CONFIRMED: 3,
  NOT_YET_ASSIGNED: 2,
  COVERED: 1,
  NOT_APPLICABLE: 0,
};

/** Higher means the need is less filled. One grain keeps the more severe state. */
export function coverageStateSeverity(state: CanonicalCoverageState): number {
  return COVERAGE_STATE_SEVERITY[state];
}

/**
 * One decision for equivalent evaluated needs.
 * The more severe state wins. When the states match, the larger required count wins.
 * When those also match, the lexicographically smaller source id wins.
 * Callers keep every source id and filling reference, and do not add the counts.
 */
export function preferCoverageNeed<T>(input: {
  candidate: T;
  existing: T;
  state: (row: T) => CanonicalCoverageState;
  requiredCount: (row: T) => number;
  sourceId: (row: T) => string;
}): T {
  const severity =
    coverageStateSeverity(input.state(input.candidate)) - coverageStateSeverity(input.state(input.existing));
  if (severity > 0) return input.candidate;
  if (severity < 0) return input.existing;
  const required = input.requiredCount(input.candidate) - input.requiredCount(input.existing);
  if (required > 0) return input.candidate;
  if (required < 0) return input.existing;
  const candidateId = input.sourceId(input.candidate);
  const existingId = input.sourceId(input.existing);
  return candidateId < existingId ? input.candidate : input.existing;
}

function evaluatedNeedKey(
  slot: EvaluatedCoverageSlot,
  place: {
    facilityId: string;
    serviceDate: string;
    departmentId: string;
    spaceId: string | null;
    unitId: string | null;
  },
): string {
  const cycleStableKey = slot.expectation.cycleStableKey;
  if (cycleStableKey && place.spaceId) {
    return coverageGrainKey({
      facilityId: place.facilityId,
      serviceDate: place.serviceDate,
      departmentId: place.departmentId,
      spaceId: place.spaceId,
      responsibility: slot.expectation.roleKey,
      cycleStableKey,
    });
  }
  const located = place.spaceId
    ? `space:${place.spaceId}`
    : place.unitId
      ? `unit:${place.unitId}`
      : "unplaced";
  return `coverage-need:${place.serviceDate}:${place.departmentId}:${located}:${slot.expectation.roleKey}:no-cycle`;
}

/** Collapse equivalent needs before a room, the assignment board, or the Timeline counts them. */
export function consolidateEvaluatedCoverageSlots(
  slots: readonly EvaluatedCoverageSlot[],
  place: {
    facilityId: string;
    serviceDate: string;
    departmentId: string;
    spaceId: string | null;
    unitId: string | null;
  },
): EvaluatedCoverageSlot[] {
  const merged = new Map<string, EvaluatedCoverageSlot>();
  for (const slot of slots) {
    const key = evaluatedNeedKey(slot, place);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, slot);
      continue;
    }
    const winner = preferCoverageNeed({
      candidate: slot,
      existing,
      state: (row) => row.state,
      requiredCount: (row) => row.expectation.requiredCount,
      sourceId: (row) => row.expectation.sourceItemId ?? row.expectation.id,
    });
    const other = winner === slot ? existing : slot;
    merged.set(key, {
      ...winner,
      fillingAssignmentIds: [...new Set([...winner.fillingAssignmentIds, ...other.fillingAssignmentIds])],
    });
  }
  return [...merged.values()];
}

export function planLifecycleFromStatus(
  status: string | null | undefined,
): CoveragePlanLifecycle {
  if (!status) return "MISSING";
  if (status === "DRAFT") return "DRAFT";
  return isPlanFrontlineVisible(status as "CONFIRMED" | "REOPENED" | "CLOSED")
    ? "RUNTIME_VISIBLE"
    : "DRAFT";
}

export function assignmentCoversLocation(
  assignment: CoverageAssignmentActual,
  spaceId: string | null,
  unitId: string | null,
): boolean {
  if (assignment.coveredSpaceIds.length > 0) {
    return spaceId !== null && assignment.coveredSpaceIds.includes(spaceId);
  }
  if (!assignment.unitId) return false;
  return Boolean(unitId && assignment.unitId === unitId);
}

export function assignmentOverlapsCycle(input: {
  assignment: CoverageAssignmentActual;
  cycleStartsAt: Date | null;
  cycleEndsAt: Date | null;
}): boolean {
  return responsibilityWindowsOverlap(
    input.assignment.startsAt,
    input.assignment.endsAt,
    input.cycleStartsAt,
    input.cycleEndsAt,
  );
}

export function matchingAssignmentsForSlot<T extends CoverageAssignmentActual>(input: {
  expectation: Pick<ResolvedCoverageExpectation, "roleKey">;
  assignments: readonly T[];
  spaceId: string | null;
  unitId: string | null;
  cycleStartsAt: Date | null;
  cycleEndsAt: Date | null;
}): T[] {
  const seen = new Set<string>();
  const matches: T[] = [];
  for (const assignment of input.assignments) {
    if (seen.has(assignment.id)) continue;
    if (!ELIGIBLE_ASSIGNMENT_STATUSES.has(assignment.status)) continue;
    if (assignment.roleKey !== input.expectation.roleKey) continue;
    if (!assignmentCoversLocation(assignment, input.spaceId, input.unitId)) continue;
    if (
      !assignmentOverlapsCycle({
        assignment,
        cycleStartsAt: input.cycleStartsAt,
        cycleEndsAt: input.cycleEndsAt,
      })
    ) {
      continue;
    }
    seen.add(assignment.id);
    matches.push(assignment);
  }
  return matches;
}

export function distinctCoveragePeople<T extends CoverageAssignmentActual>(matches: readonly T[]): T[] {
  const seen = new Set<string>();
  return matches.filter(row => {
    const person = row.employeeId ?? row.id;
    if (seen.has(person)) return false;
    seen.add(person);
    return true;
  });
}

export function evaluateCoverageSlotState(input: {
  plan: CoveragePlanLifecycle;
  requiredCount: number;
  filledCount: number;
  hasCallDownRisk: boolean;
}): CanonicalCoverageState {
  if (input.plan === "MISSING" || input.plan === "DRAFT") {
    return input.filledCount === 0 ? "NOT_YET_ASSIGNED" : "NOT_CONFIRMED";
  }
  if (input.filledCount <= 0) return "UNCOVERED";
  if (input.filledCount < input.requiredCount) return "AT_RISK";
  if (input.hasCallDownRisk) return "AT_RISK";
  return "COVERED";
}

export type EvaluatedCoverageSlot = {
  expectation: ResolvedCoverageExpectation;
  filledCount: number;
  fillingAssignmentIds: string[];
  state: CanonicalCoverageState;
};

export function evaluateCoverageSlots(input: {
  expectations: readonly ResolvedCoverageExpectation[];
  assignments: readonly CoverageAssignmentActual[];
  spaceId: string | null;
  unitId: string | null;
  plan: CoveragePlanLifecycle;
  cycleWindows: ReadonlyMap<string, { startsAt: Date | null; endsAt: Date | null }>;
}): EvaluatedCoverageSlot[] {
  return input.expectations.map((expectation) => {
    const window = expectation.cycleStableKey
      ? input.cycleWindows.get(expectation.cycleStableKey)
      : { startsAt: null, endsAt: null };
    const matches = matchingAssignmentsForSlot({
      expectation,
      assignments: input.assignments,
      spaceId: input.spaceId,
      unitId: input.unitId,
      cycleStartsAt: window?.startsAt ?? null,
      cycleEndsAt: window?.endsAt ?? null,
    });
    const filledCount = distinctCoveragePeople(matches).length;
    const hasCallDownRisk = matches.some((row) => row.hasCallDown === true);
    return {
      expectation,
      filledCount,
      fillingAssignmentIds: matches.map((row) => row.id),
      state: evaluateCoverageSlotState({
        plan: input.plan,
        requiredCount: expectation.requiredCount,
        filledCount,
        hasCallDownRisk,
      }),
    };
  });
}
