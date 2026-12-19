import { isPartnerFacilitySession } from "@/lib/auth";

import type { DashboardViewer } from "./viewer/types";

export type ClockPairCard = {
  id: string;
  form: string;
  accessMode: string;
};

/**
 * The first clock treatment is only the built-in Department view for an
 * internal manager who already has both cards with management access.
 */
export function dashboardClockPairApplies(input: {
  homePath: string;
  editing: boolean;
  operationsSuspended: boolean;
  viewer: Pick<DashboardViewer, "authority" | "scope" | "session">;
  chosenLayout: unknown;
  cards: readonly ClockPairCard[];
}): boolean {
  if (input.homePath !== "/dashboard" || input.editing || input.operationsSuspended) return false;
  if (input.viewer.session.authKind !== "user" || isPartnerFacilitySession(input.viewer.session)) return false;
  if (input.viewer.authority !== "MANAGER" || input.viewer.scope?.kind !== "DEPARTMENT") return false;
  if (input.chosenLayout !== null) return false;
  const timeline = input.cards.find((card) => card.id === "timeline");
  const attention = input.cards.find((card) => card.id === "attention");
  if (!timeline || !attention) return false;
  return timeline.form === "full" && attention.form === "full" && timeline.accessMode === "MANAGE" && attention.accessMode === "MANAGE";
}
