import type { DepartmentSnapshot } from "@/lib/explanations/department-snapshot";
import { evaluateCoverageSlotState, planLifecycleFromStatus, type EvaluatedCoverageSlot } from "../coverage-expectations/evaluate-coverage";
import type { PlanningCoverageDay } from "../coverage-expectations/load-planning-day";
import type { AssignmentPlanView } from "./assignment-plan";

export type BoardExplanation = {
  snapshot: DepartmentSnapshot;
  plan: Pick<AssignmentPlanView, "facilityId" | "departmentId" | "serviceDate" | "status"> | null;
};

/** Only the full service day on the Assignment board. No point-in-time or Dashboard rows. */
export function matchesBoardDay(
  input: { facilityId: string; departmentId: string; serviceDateKey: string; planStatus: string | null; asOf?: Date },
  day: PlanningCoverageDay,
  { snapshot, plan }: BoardExplanation,
) {
  return !input.asOf && snapshot.facilityId === input.facilityId && snapshot.departmentId === input.departmentId &&
    day.facilityId === input.facilityId && day.departmentId === input.departmentId &&
    day.timezone === snapshot.timezone && day.serviceDateKey === input.serviceDateKey &&
    (plan ? plan.facilityId === input.facilityId && plan.departmentId === input.departmentId &&
      plan.serviceDate === day.serviceDateKey && plan.status === input.planStatus : input.planStatus === null);
}

/** Describe the winning evaluated need in place. Never join back by name or count rows as people. */
export function explainCoverageSlot(
  slot: EvaluatedCoverageSlot,
  place: { id: string | null; unitId: string | null },
  planStatus: string | null,
): string | undefined {
  const { expectation: need, state, filledCount: count } = slot;
  const required = need.requiredCount;
  if (!need.id || !need.roleKey || !need.templateId || need.templateStatus !== "PUBLISHED" ||
      !(need.templateVersion > 0) || need.provenance !== "EXPLICIT_LOCATION" ||
      !(need.spaceId ? need.spaceId === place.id : need.unitId && need.unitId === place.unitId) ||
      !Number.isSafeInteger(required) || required < 1 || !Number.isSafeInteger(count) || count < 0) return;

  const plan = planLifecycleFromStatus(planStatus);
  // There is no verified individual cause on the board, including a full count flagged at risk.
  if ((plan === "DRAFT" && planStatus !== "DRAFT") ||
      state !== evaluateCoverageSlotState({ plan, requiredCount: required, filledCount: count, hasCallDownRisk: false })) return;
  switch (state) {
    case "NOT_YET_ASSIGNED":
      return plan === "MISSING"
        ? "There is no Assignment plan for this day. The need is still pending."
        : "The plan is a draft. No Assignment counts toward this need yet.";
    case "NOT_CONFIRMED":
      return "The matches shown are provisional until the Assignment plan is confirmed.";
    case "UNCOVERED":
      return "No planned or active Assignment counts toward this need. A scheduled shift alone cannot fill it.";
    case "AT_RISK": {
      const gap = required - count;
      return `The plan needs ${required} people. It is short by ${gap}. A scheduled shift alone cannot fill the gap.`;
    }
    case "COVERED":
      return "Enough people have matching Assignments. This count cannot confirm attendance or completed service.";
  }
}
