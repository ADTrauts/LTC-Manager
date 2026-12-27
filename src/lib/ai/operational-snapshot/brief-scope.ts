import type { ActiveDepartmentNavResolution } from "@/lib/active-department-context";
import type { FacilitySession } from "@/lib/auth";
import type { DashboardViewer } from "@/lib/dashboard/viewer/types";
import { parseOperationalDepartmentKey } from "@/lib/department-admission";

// Load Dashboard dependencies only when the optional summary has been requested.
async function loadViewer(session: FacilitySession, departmentId: string) {
  const { resolveDashboardViewer } = await import("@/lib/dashboard/viewer/resolve");
  const result = await resolveDashboardViewer(session, { scopeParam: `department:${departmentId}` });
  return result.kind === "viewer" ? result.viewer : null;
}

async function loadReadableCards(viewer: DashboardViewer): Promise<string[]> {
  const { resolveDepartmentDashboardCapabilities } = await import("@/lib/dashboard/capabilities");
  const { listEligibleCards } = await import("@/lib/dashboard/cards/eligibility");
  const capabilities = await resolveDepartmentDashboardCapabilities(viewer);
  return listEligibleCards(viewer, capabilities)
    .filter((entry) => entry.form === "full" && entry.drillDown != null)
    .map((entry) => entry.card.id);
}

/** Resolve on every render or refresh, before reading any snapshot or cache. */
export async function resolveBriefScope(
  session: FacilitySession,
  nav: ActiveDepartmentNavResolution,
  requestedKey?: string | null,
  readers = { loadViewer, loadReadableCards },
) {
  const { activeDepartmentId: departmentId, activeOperationalDepartmentKey: departmentKey } = nav;
  if (!departmentId || !departmentKey || departmentKey === "ALL") return null;
  if (requestedKey != null && parseOperationalDepartmentKey(requestedKey) !== departmentKey) return null;

  const viewer = await readers.loadViewer(session, departmentId);
  if (!viewer) return null;
  if (
    viewer.facilityId !== session.facilityId ||
    viewer.scope?.kind !== "DEPARTMENT" ||
    viewer.scope.departmentId !== departmentId ||
    !viewer.departments.some((row) => row.id === departmentId && row.key === departmentKey) ||
    viewer.departmentAccess[departmentId] !== "MANAGE"
  ) return null;

  const cards = await readers.loadReadableCards(viewer);
  if (!cards.includes("call_offs")) return null;
  return { facilityId: viewer.facilityId, departmentKey, departmentId, includeOperation: cards.includes("shift_now") };
}
