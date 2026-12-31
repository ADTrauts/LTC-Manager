import type { RuntimeCoverageState, RuntimeLocationState } from "./types";

// A caution qualifies the work status. Known gaps still use the evaluated
// slots and exceptions, and a room without a current need is not a filled slot.
export function staffingCaution(coverage: RuntimeCoverageState): string | null {
  switch (coverage.availability) {
    case "not_applicable":
      return null;
    case "no_published_expectations":
      return "No staffing plan";
    case "unavailable":
    case "feature_disabled":
      return "Staffing unavailable";
    case "evaluated":
      if (coverage.planLifecycle === null) return "Staffing unavailable";
      if (coverage.planLifecycle === "MISSING") return "No staffing plan";
      if (coverage.planLifecycle === "DRAFT" || coverage.slots.some(
        slot => slot.state === "NOT_CONFIRMED" || slot.state === "NOT_YET_ASSIGNED",
      )) return "Staffing unconfirmed";
      return null;
  }
}

export function staffingCautionForRooms(
  states: readonly Pick<RuntimeLocationState, "coverage">[],
): string | null {
  const cautions = new Set(states.map(state => staffingCaution(state.coverage)));
  for (const label of ["Staffing unavailable", "No staffing plan", "Staffing unconfirmed"]) {
    if (cautions.has(label)) return label;
  }
  return null;
}
