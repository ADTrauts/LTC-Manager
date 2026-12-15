import { spaceHref } from "@/lib/dashboard/runtime/from-runtime-state";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";
import { summarizeCallDowns, type CallDownData, type CallDownItem } from "@/lib/scheduling/call-down";

import { plural, type DashboardAttentionItem } from "../attention";

function statesInPlaces(
  states: readonly RuntimeLocationState[],
  places: ReadonlySet<string> | null,
): readonly RuntimeLocationState[] {
  if (!places) return states;
  return states.filter((state) => places.has(state.identity.location.spaceId));
}

function verifiedSlots(states: readonly RuntimeLocationState[]) {
  return states.flatMap((state) => {
    if (state.coverage.availability !== "evaluated") return [];
    if (state.coverage.planLifecycle !== "RUNTIME_VISIBLE") return [];
    return state.coverage.slots;
  });
}

/** Shift ids linked to a visible Assignment on an authorized room. Employee identity is not enough. */
export function verifiedCallOffShiftIds(
  states: readonly RuntimeLocationState[],
  places: ReadonlySet<string> | null,
): Set<string> {
  const ids = new Set<string>();
  for (const slot of verifiedSlots(statesInPlaces(states, places))) {
    for (const absence of slot.absences ?? []) {
      if (absence.shiftId) ids.add(absence.shiftId);
    }
  }
  return ids;
}

/** A call-off is unresolved only when a linked, evaluated need is still uncovered or at risk. */
export function unresolvedCallOffShiftIds(
  states: readonly RuntimeLocationState[],
  places: ReadonlySet<string> | null,
): Set<string> {
  const ids = new Set<string>();
  for (const slot of verifiedSlots(statesInPlaces(states, places))) {
    if (slot.state !== "UNCOVERED" && slot.state !== "AT_RISK") continue;
    for (const absence of slot.absences ?? []) {
      if (absence.shiftId) ids.add(absence.shiftId);
    }
  }
  return ids;
}

/**
 * Team rooms keep a call-off only when its Shift is linked to a visible Assignment in those rooms.
 * A draft plan, an employee id, or a legacy Shift unit does not authorize that detail.
 * A department view keeps the recorded absences already loaded for its scope.
 */
export function callOffsForPlaces(
  callOffs: CallDownData,
  states: readonly RuntimeLocationState[],
  places: ReadonlySet<string> | null,
): CallDownData {
  if (!places) return callOffs;
  if (places.size === 0) {
    return { ...callOffs, items: [], summary: { total: 0, open: 0, covered: 0 } };
  }
  const allowed = verifiedCallOffShiftIds(states, places);
  const items = callOffs.items.filter((item) => allowed.has(item.id));
  return { ...callOffs, items, summary: summarizeCallDowns(items) };
}

export function unresolvedCallOffItems(
  callOffs: readonly CallDownData[],
  states: readonly RuntimeLocationState[],
  places: ReadonlySet<string> | null,
): CallDownItem[] {
  const unresolved = unresolvedCallOffShiftIds(states, places);
  return callOffs.flatMap((row) => row.items.filter((item) => unresolved.has(item.id)));
}

export function attentionFromCoverage(input: {
  departmentId: string;
  states: readonly RuntimeLocationState[];
  callDowns: CallDownData | null;
  places?: ReadonlySet<string> | null;
}): DashboardAttentionItem[] {
  if (input.places && input.places.size === 0) return [];
  const departmentStates = input.states.filter(
    (state) => state.identity.location.departmentId === input.departmentId,
  );
  const states = input.places
    ? departmentStates.filter((state) => input.places!.has(state.identity.location.spaceId))
    : departmentStates;
  const callDowns = input.callDowns
    ? callOffsForPlaces(input.callDowns, departmentStates, input.places ?? null)
    : null;
  const unresolved = callDowns
    ? unresolvedCallOffItems([callDowns], departmentStates, input.places ?? null)
    : [];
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

  if (unresolved.length > 0 && callDowns) {
    items.push({
      id: `coverage:call_offs:${input.departmentId}`,
      source: "coverage",
      severity: "act_now",
      departmentId: input.departmentId,
      locationId: null,
      title: `${plural(unresolved.length, "call-off")} not covered`,
      detail: null,
      dueAt: null,
      href: `/staffing?date=${callDowns.dateIso}`,
    });
  }
  return items;
}
