import type { RuntimeLocationState } from "@/lib/runtime-location-state";
import { staffingCautionForRooms } from "@/lib/runtime-location-state/staffing-status";

/** A service window is independent of whether staffing or any checks are due. */
export function scheduledServiceHours(state: RuntimeLocationState): string | null {
  const current = state.operation.current;
  if (current?.window.start && current.window.end) {
    return `${current.window.start}–${current.window.end}`;
  }
  const hours = state.program.locationProgram.cycles
    .filter((cycle) => !current || cycle.cycleStableKey === current.cycleStableKey)
    .filter((cycle) => cycle.startLocal && cycle.endLocal)
    .map((cycle) => {
      const window = `${cycle.startLocal}–${cycle.endLocal}`;
      return current ? window : `${cycle.label} · ${window}`;
    });
  return [...new Set(hours)].join(" · ") || null;
}

export function locationWorkLabel(states: readonly RuntimeLocationState[]) {
  if (!states.length) return null;
  const noPlan = states.every(({ operation, program }) =>
    !operation.current && !operation.upcoming &&
    !program.locationProgram.cycles.length && !program.cycleSetRef?.cycleRefs.length,
  );
  if (noPlan) return "No service plan";
  if (staffingCautionForRooms(states)) return null;

  let tracked = 0;
  let finished = true;
  for (const state of states) {
    const { evidence, operation } = state;
    const checks = state.milestones.items.filter(
      (item) => item.canonical && item.acceptsCompletion !== false,
    );
    if (
      state.answers.pace === "at_risk" || evidence.dueNow.length ||
      evidence.needsReview.length || evidence.overdue.length || evidence.correctiveOpen.length ||
      checks.some((item) => item.statusKey === "due" || item.statusKey === "overdue")
    ) return null;

    tracked += evidence.requiredToday + checks.length;
    if (
      operation.state === "ACTIVE" || operation.current || operation.upcoming || state.next ||
      evidence.upcoming.length ||
      evidence.requiredToday !== new Set(evidence.completed).size ||
      checks.some((item) => item.statusKey !== "completed_on_time" || !item.timing.actual)
    ) finished = false;
  }
  return tracked > 0 && finished ? "Tracked work complete" : "No work due";
}
