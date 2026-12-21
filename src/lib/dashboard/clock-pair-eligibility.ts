import { isPartnerFacilitySession } from "@/lib/auth";

import type { DashboardViewer } from "./viewer/types";

export type ClockPairCard = {
  id: string;
  form: string;
  accessMode: string;
};

type ClockPairGate = {
  homePath: string;
  editing: boolean;
  operationsSuspended: boolean;
  viewer: Pick<DashboardViewer, "authority" | "scope" | "session">;
  chosenLayout: unknown;
  cards: readonly ClockPairCard[];
};

function builtInInternalDashboard(input: ClockPairGate): boolean {
  if (input.homePath !== "/dashboard" || input.editing || input.operationsSuspended) return false;
  if (input.viewer.session.authKind !== "user" || isPartnerFacilitySession(input.viewer.session)) return false;
  if (input.chosenLayout !== null) return false;
  return true;
}

function placedFullManage(cards: readonly ClockPairCard[], id: string): boolean {
  const card = cards.find((item) => item.id === id);
  return Boolean(card && card.form === "full" && card.accessMode === "MANAGE");
}

/**
 * The first clock treatment is only the built-in Department view for an
 * internal manager who already has both cards with management access.
 */
export function dashboardClockPairApplies(input: ClockPairGate): boolean {
  if (!builtInInternalDashboard(input)) return false;
  if (input.viewer.authority !== "MANAGER" || input.viewer.scope?.kind !== "DEPARTMENT") return false;
  return placedFullManage(input.cards, "timeline") && placedFullManage(input.cards, "attention");
}

/**
 * Supervisor Shift now uses the same clock artwork beside Needs attention.
 * Department remains the default. The existing Team lens may narrow the same pair.
 */
export function dashboardSupervisorClockPairApplies(input: ClockPairGate): boolean {
  if (!builtInInternalDashboard(input)) return false;
  if (input.viewer.authority !== "SUPERVISOR") return false;
  if (input.viewer.scope?.kind !== "DEPARTMENT" && input.viewer.scope?.kind !== "TEAM") return false;
  return placedFullManage(input.cards, "shift_now") && placedFullManage(input.cards, "attention");
}

export function dashboardClockStorageKey(
  viewer: Pick<DashboardViewer, "facilityId" | "serviceDate" | "authority" | "scope" | "layoutOwner">,
  pair: "manager" | "supervisor",
): string | null {
  const owner = viewer.layoutOwner;
  if (!owner || !viewer.scope || viewer.scope.kind === "FACILITY") return null;
  const ownerId = owner.kind === "USER" ? owner.userId : owner.employeeId;
  if (pair === "manager") {
    if (viewer.scope.kind !== "DEPARTMENT") return null;
    return ["vssyl-dashboard-clock", viewer.facilityId, viewer.scope.departmentId, viewer.serviceDate, owner.kind, ownerId].join(":");
  }
  const lens = viewer.scope.kind === "TEAM" ? `team:${viewer.scope.departmentId}` : `department:${viewer.scope.departmentId}`;
  const membership =
    viewer.scope.kind === "TEAM"
      ? [...viewer.scope.teamIds].slice().sort().join(",") + "|" + [...viewer.scope.roomIds].slice().sort().join(",")
      : "department";
  return [
    "vssyl-dashboard-clock",
    viewer.facilityId,
    viewer.scope.departmentId,
    viewer.serviceDate,
    owner.kind,
    ownerId,
    viewer.authority,
    lens,
    membership,
  ].join(":");
}
