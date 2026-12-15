import { spaceHref } from "@/lib/dashboard/runtime/from-runtime-state";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";
import { summarizeCallDowns, type CallDownData } from "@/lib/scheduling/call-down";

import { plural, type DashboardAttentionItem } from "../attention";

export function employeesPlacedOnStates(states: readonly RuntimeLocationState[]): Set<string> {
  const ids = new Set<string>();
  for (const state of states) {
    for (const slot of state.coverage.slots) {
      for (const ref of slot.assignmentRefs) {
        if (ref.employeeId) ids.add(ref.employeeId);
      }
      for (const absence of slot.absences ?? []) {
        if (absence.employeeId) ids.add(absence.employeeId);
      }
    }
  }
  return ids;
}

/** Team rooms keep call-offs whose confirmed Assignment is in those rooms. A Shift unit is not a placement. */
export function callOffsForPlaces(
  callOffs: CallDownData,
  states: readonly RuntimeLocationState[],
  places: ReadonlySet<string> | null,
): CallDownData {
  if (!places) return callOffs;
  if (places.size === 0) {
    return { ...callOffs, items: [], summary: { total: 0, open: 0, covered: 0 } };
  }
  const rooms = states.filter((state) => places.has(state.identity.location.spaceId));
  const employees = employeesPlacedOnStates(rooms);
  const items = callOffs.items.filter((item) => Boolean(item.employeeId && employees.has(item.employeeId)));
  return { ...callOffs, items, summary: summarizeCallDowns(items) };
}

export function attentionFromCoverage(input: {
  departmentId: string;
  states: readonly RuntimeLocationState[];
  callDowns: CallDownData | null;
  places?: ReadonlySet<string> | null;
}): DashboardAttentionItem[] {
  if (input.places && input.places.size === 0) return [];
  const states = input.places
    ? input.states.filter((state) => input.places!.has(state.identity.location.spaceId))
    : input.states;
  const callDowns = input.callDowns
    ? callOffsForPlaces(input.callDowns, states, input.places ?? null)
    : null;
  const items: DashboardAttentionItem[] = [];
  for (const state of states) {
    const { spaceId, unitId, departmentId } = state.identity.location;
    if (departmentId !== input.departmentId || state.coverage.availability !== "evaluated") continue;
    const need = state.answers.responsible.need;
    const uncovered = need.filter((row) => row.state === "UNCOVERED");
    const atRisk = need.filter((row) => row.state === "AT_RISK");
    if (uncovered.length === 0 && atRisk.length === 0) continue;
    const parts = [
      ...(uncovered.length > 0 ? [`${plural(uncovered.length, "role")} uncovered`] : []),
      ...(atRisk.length > 0 ? [`${plural(atRisk.length, "role")} at risk`] : []),
    ];
    items.push({
      id: `coverage:${spaceId}`,
      source: "coverage",
      severity: uncovered.length > 0 ? "act_now" : "due_soon",
      departmentId,
      locationId: spaceId,
      title: state.identity.displayName,
      detail: parts.join(" · "),
      dueAt: null,
      href: unitId ? spaceHref(unitId, spaceId, "coverage") : "/staffing/assignments",
    });
  }

  const open = callDowns?.summary.open ?? 0;
  if (callDowns && open > 0) {
    items.push({
      id: `coverage:call_offs:${input.departmentId}`,
      source: "coverage",
      severity: "act_now",
      departmentId: input.departmentId,
      locationId: null,
      title: `${plural(open, "call-off")} not covered`,
      detail: null,
      dueAt: null,
      href: `/staffing?date=${callDowns.dateIso}`,
    });
  }
  return items;
}
