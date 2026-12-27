import { hasAtLeastRole } from "@/lib/access";
import type { FacilitySession } from "@/lib/auth";
import type { DepartmentAccess } from "@/lib/department-authority/access";
import { keyPointReason, roomObservation, type RoomStatusReason } from "@/lib/explanations/room-status";
import type { RuntimeException, RuntimeLocationSpaceRef, RuntimeLocationState } from "@/lib/runtime-location-state";
import { establishedKeyPointOccurrenceKey } from "@/lib/timeline/identity";

import type { LocationsViewModel } from "../types";
import { EXCEPTION_FIRST_WRONG_LIMIT } from "./types";

type ReasonScope = {
  facilityId: string;
  departmentId: string;
  rooms: ReadonlyMap<string, string>;
  nowMs: number;
};

/** One access check per Department view. Never repurpose a shared physical room across lenses. */
export async function locationReasonScope(
  session: FacilitySession,
  view: LocationsViewModel | null,
  refs: readonly RuntimeLocationSpaceRef[],
  now: Date,
  readAccess: (departmentId: string) => Promise<Pick<DepartmentAccess, "departmentId" | "mode"> | null>,
): Promise<ReasonScope | undefined> {
  if (session.scopeKind !== "facility" || session.accessKind != null || session.authKind !== "user" ||
      session.authMethod !== "PASSWORD" || !hasAtLeastRole(session.role, "SUPERVISOR") ||
      !view || view.facilityId !== session.facilityId || view.lensMode !== "DEPARTMENT" ||
      view.purpose !== "LOCATIONS" || view.departmentSnapshots.length !== 1 || !refs.length) return;
  const { departmentId, departmentKey } = view.departmentSnapshots[0];
  if (!departmentId || view.departmentKey !== departmentKey) return;
  const rooms = new Map<string, string>();
  for (const ref of refs) {
    if (ref.departmentId !== departmentId || !ref.spaceId || rooms.has(ref.spaceId)) return;
    if (ref.unitId) rooms.set(ref.spaceId, ref.unitId);
  }
  if (!rooms.size) return;
  const access = await readAccess(departmentId).catch(() => null);
  if (access?.departmentId !== departmentId || access.mode !== "MANAGE") return;
  return { facilityId: view.facilityId, departmentId, rooms, nowMs: now.getTime() };
}

// Explain the type of visible exception. Do not quote notes, identify people or assert a cause.
function reasonFor(state: RuntimeLocationState, issue: RuntimeException): string | undefined {
  const { source, state: status } = issue;
  switch (source) {
    case "milestone": {
      if (status !== "overdue" && status !== "completed_late") return;
      const matches = state.milestones.items.filter(row => row.canonical && row.statusKey === status);
      const point = matches[0];
      const id = point?.occurrence;
      if (matches.length !== 1 || point.kind !== "KEY_TIME" || !id?.expectationId ||
          !id.cycleId || !id.keyTimeGroupId || !(id.cycleVersion > 0) ||
          id.departmentId !== issue.location.departmentId || id.serviceDate !== state.asOf.operationalDateKey ||
          id.occurrenceKey !== establishedKeyPointOccurrenceKey(id) ||
          state.milestones.items.some(row => row !== point && row.occurrence?.expectationId === id.expectationId)) return;
      return keyPointReason(status, point.timing, state.asOf.now.getTime());
    }
    case "coverage":
      if (state.coverage.availability !== "evaluated" ||
          !state.coverage.slots.some(slot => slot.state === status && slot.expectationId)) return;
      if (status === "UNCOVERED") return "Coverage shows an unfilled staffing need in this room. Check the assignment before assuming who is present.";
      if (status === "AT_RISK") return "Coverage flagged a staffing need for review. The team may still have enough people assigned.";
      return;
    case "evidence":
      if (status === "OVERDUE" && state.evidence.items.some(row =>
        row.productState === status && !row.recordId && state.evidence.overdue.includes(row.requirementKey))) {
        return "A required Record is past its due time. Check the room’s Records for a saved entry.";
      }
      return;
    case "corrective_action":
      if (status === "COMPLETED_WITH_EXCEPTION" && state.evidence.items.some(row =>
        row.productState === status && row.recordId)) {
        return "A check was saved with an exception. The check is complete. Open the saved Record to see whether review is needed.";
      }
      return;
    case "asset_issue":
      if (!state.assets.issuesAffectingOperation.some(issue => issue.impact === status && issue.issueId)) return;
      if (status === "EQUIPMENT_UNAVAILABLE") return "An equipment issue marks an item in this room as unavailable. Check the asset for updates.";
      if (status === "SERVICE_AT_RISK") return "An equipment issue could disrupt service in this room. Check the asset for updates.";
  }
}

export function explainLocationRisk(state: RuntimeLocationState, scope: ReasonScope): RoomStatusReason | undefined {
  const room = state.identity.location;
  if (room.kind !== "SPACE" || !room.unitId || scope.rooms.get(room.spaceId) !== room.unitId ||
      room.facilityId !== scope.facilityId || room.departmentId !== scope.departmentId ||
      state.answers.pace !== "at_risk" || state.answers.happening.state === "unprogrammed" ||
      scope.nowMs !== state.asOf.now.getTime()) return;
  const snapshot = roomObservation(state.asOf.now, state.asOf.operationalDateKey, state.asOf.timezone);
  if (!snapshot) return;
  const reasons = new Set<string>();
  for (const [index, issue] of state.answers.wrong.slice(0, EXCEPTION_FIRST_WRONG_LIMIT).entries()) {
    const place = issue.location;
    if (state.exceptions[index] !== issue || place.kind !== "SPACE" || place.spaceId !== room.spaceId ||
        place.unitId !== room.unitId || place.departmentId !== room.departmentId || place.facilityId !== room.facilityId) return;
    const reason = reasonFor(state, issue);
    if (reason) reasons.add(reason);
  }
  if (reasons.size) return { ...snapshot, reasons: [...reasons] };
}
