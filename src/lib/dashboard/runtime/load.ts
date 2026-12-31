/**
 * Projection-visible SPACE refs → one RLS batch → Dashboard view model.
 */

import type { FacilitySession } from "@/lib/auth";
import { collectActionableLandingSpaces, loadLocationsView } from "@/lib/locations";
import { loadDisplayLocationStates as loadRuntimeLocationStates } from "@/lib/runtime-location-state";

import { presentDashboardWorkspace } from "./from-runtime-state";
import type { DashboardWorkspaceViewModel } from "./types";

export async function loadDashboardRuntime(
  session: FacilitySession,
): Promise<DashboardWorkspaceViewModel> {
  if (!session.facilityId) {
    return presentDashboardWorkspace([]);
  }

  const locations = await loadLocationsView(session);
  if (!locations.view) {
    return presentDashboardWorkspace([]);
  }

  const collected = collectActionableLandingSpaces(locations.view);
  if (collected.refs.length === 0) {
    return presentDashboardWorkspace([]);
  }

  const loaded = await loadRuntimeLocationStates({
    facilityId: session.facilityId,
    spaceRefs: collected.refs,
  });
  return presentDashboardWorkspace(loaded.states);
}
