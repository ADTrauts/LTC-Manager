/**
 * Canonical Dietary coverage engine (Phase 5B).
 *
 * Consumes published/effective coverage expectations (adapted assignment
 * templates) and OperationalAssignment actuals. Never falls back to
 * ScheduleEntry. Team membership is not demand and does not fill a slot.
 *
 * OPERATIONAL_ASSIGNMENTS_ENABLED:
 * - When false, this function still evaluates OA actuals passed in by the
 *   caller. It does not read ScheduleEntry and never labels schedule presence
 *   as COVERED. Pages that used to mix schedule heuristics stay on their
 *   legacy engines. This function is the one migrated Dietary consumer.
 * - When true, callers already load OA rows; those are the only actuals.
 *
 * Coverage state is derived. Do not persist isCovered.
 */

import { explainCoverageSlot, matchesBoardDay, type BoardExplanation } from "./explain-board-coverage";
import type { Prisma, PrismaClient } from "@prisma/client";

import { loadPlanningCoverageDay, type PlanningCoverageDay } from "../coverage-expectations/load-planning-day";
import {
  consolidateEvaluatedCoverageSlots,
  evaluateCoverageSlots,
  planLifecycleFromStatus,
  type CoverageAssignmentActual,
} from "@/lib/scheduling/coverage-expectations";

export type CoverageState =
  | "COVERED"
  | "AT_RISK"
  | "UNCOVERED"
  | "NOT_YET_ASSIGNED"
  | "NOT_APPLICABLE"
  | "NOT_CONFIRMED";

export type UnitCoverageRow = {
  unitId: string | null;
  unitName: string;
  spaceId?: string | null;
  spaceName?: string | null;
  cycleStableKey?: string | null;
  cycleLabel?: string | null;
  roleKey: string;
  roleLabel: string;
  requiredCount: number;
  filledCount: number;
  state: CoverageState;
  templateItemId: string | null;
  explanation?: string;
};

export type CoverageSummary = {
  planStatus: string | null;
  covered: number;
  atRisk: number;
  uncovered: number;
  notYetAssigned: number;
  notConfirmed: number;
  notApplicable: number;
  rows: UnitCoverageRow[];
  unassignedScheduledCount: number;
  callOffAffectedCount: number;
  /**
   * canonical-oa: expectation vs OperationalAssignment only.
   * Never schedule-derived. When OPERATIONAL_ASSIGNMENTS_ENABLED is false,
   * callers should not present this as schedule coverage.
   */
  engine: "canonical-oa";
};

type DbClient = PrismaClient | Prisma.TransactionClient;

export type DietaryCoverageAssignmentInput = {
  employeeId?: string | null;
  id?: string;
  unitId: string | null;
  unitName: string | null;
  roleKey: string;
  status: string;
  hasCallDown?: boolean;
  startsAt?: Date | string | null;
  endsAt?: Date | string | null;
  coveredSpaceIds?: string[];
};

/**
 * Coverage from published/effective expectations vs eligible OperationalAssignments.
 * A coverage gap is operational risk, not proof that service failed.
 */
export async function buildDietaryCoverageSummary(
  client: DbClient,
  input: {
    facilityId: string;
    departmentId: string;
    serviceDateKey: string;
    planStatus: string | null;
    assignments: DietaryCoverageAssignmentInput[];
    scheduledEmployeeIds: string[];
    assignedEmployeeIds: string[];
    callOffEmployeeIds: string[];
    day?: PlanningCoverageDay;
    boardExplanation?: BoardExplanation;
    asOf?: Date;
    facilityTimezone?: string | null;
  },
): Promise<CoverageSummary> {
  const assigned = new Set(input.assignedEmployeeIds);
  const unassignedScheduledCount = input.scheduledEmployeeIds.filter((id) => !assigned.has(id)).length;
  const callOffAffectedCount = input.callOffEmployeeIds.length;

  const day = input.day ?? await loadPlanningCoverageDay(client, input);
  const explain = input.boardExplanation && matchesBoardDay(input, day, input.boardExplanation) &&
    input.assignments.every(row => row.employeeId && row.id);
  const cycleWindows = day.windows;
  const counting = input.assignments.filter(row => !row.employeeId ||
    !day.isCalledOff(row.employeeId, toDate(row.startsAt), toDate(row.endsAt)));
  const actuals: CoverageAssignmentActual[] = counting.map((assignment, index) => ({
    id: assignment.id ?? `oa-${index}-${assignment.roleKey}-${assignment.unitId ?? "none"}`,
    employeeId: assignment.employeeId,
    roleKey: assignment.roleKey,
    status: assignment.status,
    unitId: assignment.unitId,
    coveredSpaceIds: assignment.coveredSpaceIds ?? [],
    startsAt: toDate(assignment.startsAt),
    endsAt: toDate(assignment.endsAt),
    hasCallDown: !assignment.employeeId && assignment.hasCallDown,
  }));

  const plan = planLifecycleFromStatus(input.planStatus);
  const rows: UnitCoverageRow[] = [];
  let covered = 0;
  let atRisk = 0;
  let uncovered = 0;
  let notYetAssigned = 0;
  let notConfirmed = 0;
  let notApplicable = 0;

  if (day.templates.length === 0) {
    notApplicable = 1;
    return {
      planStatus: input.planStatus,
      covered,
      atRisk,
      uncovered,
      notYetAssigned,
      notConfirmed,
      notApplicable,
      rows,
      unassignedScheduledCount,
      callOffAffectedCount,
      engine: "canonical-oa",
    };
  }

  const asOf = input.asOf ?? null;
  const activeCycleKeysAtAsOf = new Set<string>();
  if (asOf) {
    for (const [stableKey, window] of cycleWindows) {
      if (!window.startsAt || !window.endsAt) continue;
      if (asOf.getTime() >= window.startsAt.getTime() && asOf.getTime() < window.endsAt.getTime()) {
        activeCycleKeysAtAsOf.add(stableKey);
      }
    }
  }

  for (const { space, applicableCycles, expectations: dailyExpectations } of day.locations) {
    const expectations = asOf ? dailyExpectations.filter(slot =>
      slot.cycleStableKey === null || activeCycleKeysAtAsOf.has(slot.cycleStableKey)) : dailyExpectations;
    if (asOf && expectations.length === 0 && !applicableCycles.some(cycle => activeCycleKeysAtAsOf.has(cycle.stableKey))) {
      if (dailyExpectations.length > 0) {
        notApplicable += 1;
        rows.push({
          unitId: space.unitId,
          unitName: space.unit?.name ?? "Unit",
          spaceId: space.id,
          spaceName: space.name,
          cycleStableKey: null,
          cycleLabel: null,
          roleKey: "",
          roleLabel: "No applicable Operational Cycle",
          requiredCount: 0,
          filledCount: 0,
          state: "NOT_APPLICABLE",
          templateItemId: null,
        });
      }
      continue;
    }

    const evaluated = consolidateEvaluatedCoverageSlots(
      evaluateCoverageSlots({
        expectations,
        assignments: actuals,
        spaceId: space.id,
        unitId: space.unitId,
        plan,
        cycleWindows,
      }),
      {
        facilityId: input.facilityId,
        serviceDate: input.serviceDateKey,
        departmentId: input.departmentId,
        spaceId: space.id,
        unitId: space.unitId,
      },
    );

    for (const slot of evaluated) {
      incrementState(slot.state);
      const explanation = explain ? explainCoverageSlot(slot, space, input.planStatus) : undefined;
      rows.push({
        unitId: space.unitId,
        unitName: space.unit?.name ?? (slot.expectation.unitId ? "Unit" : "Any unit"),
        spaceId: space.id,
        spaceName: space.name,
        cycleStableKey: slot.expectation.cycleStableKey,
        cycleLabel: slot.expectation.cycleLabel,
        roleKey: slot.expectation.roleKey,
        roleLabel: slot.expectation.roleLabel,
        requiredCount: slot.expectation.requiredCount,
        filledCount: slot.filledCount,
        state: slot.state,
        templateItemId: slot.expectation.id,
        ...(explanation ? { explanation } : {}),
      });
    }
  }

  if (rows.length === 0) {
    notApplicable = 1;
  }

  return {
    planStatus: input.planStatus,
    covered,
    atRisk,
    uncovered,
    notYetAssigned,
    notConfirmed,
    notApplicable,
    rows,
    unassignedScheduledCount,
    callOffAffectedCount,
    engine: "canonical-oa",
  };

  function incrementState(state: CoverageState) {
    if (state === "COVERED") covered += 1;
    else if (state === "AT_RISK") atRisk += 1;
    else if (state === "UNCOVERED") uncovered += 1;
    else if (state === "NOT_YET_ASSIGNED") notYetAssigned += 1;
    else if (state === "NOT_CONFIRMED") notConfirmed += 1;
    else notApplicable += 1;
  }
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
