import { presentClockAttention } from "@/lib/dashboard/clock-attention";
import { applyClockLocationNames } from "@/lib/dashboard/clock-detail";
import type { CardResult, CardSize, DashboardReadyModel } from "@/lib/dashboard/cards/types";
import { dashboardHrefForViewer, isDashboardHrefAuthorized } from "@/lib/dashboard/drill-down";
import type { DashboardFactPack } from "@/lib/dashboard/facts";
import type { EligibleDashboardCard } from "@/lib/dashboard/cards/eligibility";
import type { DashboardViewer } from "@/lib/dashboard/viewer/types";

import { ClockAttentionCard, ClockTimelineCard } from "./clock-pair";

function departmentIdOf(viewer: DashboardViewer): string | null {
  return viewer.scope?.kind === "DEPARTMENT" ? viewer.scope.departmentId : null;
}

async function loadPlacedCard(
  viewer: DashboardViewer,
  facts: DashboardFactPack,
  eligible: EligibleDashboardCard,
  size: CardSize,
  faultCardId: string | null,
): Promise<CardResult<DashboardReadyModel>> {
  try {
    if (faultCardId === eligible.card.id) throw new Error("Dashboard card fault injection");
    return (await eligible.card.load({ viewer, facts, size })) as CardResult<DashboardReadyModel>;
  } catch {
    return { state: "unavailable", reason: "error" };
  }
}

function authorizedDrillDown(
  viewer: DashboardViewer,
  eligible: EligibleDashboardCard,
  result: CardResult<DashboardReadyModel>,
): string | null {
  if (result.state === "unavailable" || result.state === "not_configured") return null;
  if (result.state === "quiet" && result.restricted) return null;
  const href = eligible.drillDown?.href;
  if (!href || !isDashboardHrefAuthorized(viewer, href)) return null;
  return dashboardHrefForViewer(viewer, href);
}

function cardMessage(result: CardResult<DashboardReadyModel>): string | null {
  if (result.state === "quiet") return result.message;
  if (result.state === "not_configured") return result.reason.message;
  if (result.state === "unavailable") return "This card could not be loaded.";
  const metrics = result.model.metrics.map((metric) => `${metric.label}: ${metric.value}`);
  const lines = result.model.lines.map((line) => [line.title, line.detail].filter(Boolean).join(" · "));
  return [...metrics, ...lines].join(" · ") || "Nothing is left on today's rhythm.";
}

export async function DashboardClockTimeline({
  storageKey,
  viewer,
  facts,
  eligible,
  size,
  rows,
  faultCardId,
}: {
  storageKey: string | null;
  viewer: DashboardViewer;
  facts: DashboardFactPack;
  eligible: EligibleDashboardCard;
  size: CardSize;
  rows: 1 | 2 | 3;
  faultCardId: string | null;
}) {
  const result = await loadPlacedCard(viewer, facts, eligible, size, faultCardId);
  const departmentId = departmentIdOf(viewer);
  let clock = null;
  let detail = null;
  if (departmentId && result.state !== "unavailable" && result.state !== "not_configured") {
    try {
      const presentation = await facts.runPresentation(departmentId);
      clock = presentation?.dashboardClock ?? null;
      detail = presentation?.dashboardClockDetail ?? null;
      if (detail) {
        try {
          const states = await facts.runtimeLocations();
          detail = applyClockLocationNames(
            detail,
            states
              .filter((state) => state.identity.location.departmentId === departmentId)
              .map((state) => ({ spaceId: state.identity.location.spaceId, name: state.identity.displayName })),
          );
        } catch {
          // Timing names remain when the authorized location read is unavailable.
        }
      }
    } catch {
      clock = null;
      detail = null;
    }
  }
  return (
    <ClockTimelineCard
      clock={clock}
      detail={detail}
      state={clock ? "ready" : result.state}
      message={cardMessage(result)}
      size={size}
      rows={String(rows)}
      storageKey={storageKey}
      headerHref={authorizedDrillDown(viewer, eligible, result)}
    />
  );
}

export async function DashboardClockAttention({
  viewer,
  facts,
  eligible,
  size,
  rows,
  faultCardId,
}: {
  viewer: DashboardViewer;
  facts: DashboardFactPack;
  eligible: EligibleDashboardCard;
  size: CardSize;
  rows: 1 | 2 | 3;
  faultCardId: string | null;
}) {
  const loaded = await loadPlacedCard(viewer, facts, eligible, size, faultCardId);
  const result =
    loaded.state === "ready"
      ? {
          ...loaded,
          attention: loaded.attention.map((item) => ({
            ...item,
            href:
              item.href && isDashboardHrefAuthorized(viewer, item.href)
                ? dashboardHrefForViewer(viewer, item.href)
                : null,
          })),
        }
      : loaded;
  let states: Awaited<ReturnType<DashboardFactPack["runtimeLocations"]>> = [];
  if (loaded.state !== "unavailable") {
    try {
      states = await facts.runtimeLocations();
    } catch {
      states = [];
    }
  }
  return (
    <ClockAttentionCard
      view={presentClockAttention(result, { now: facts.now, timeZone: viewer.facilityTimezone, states })}
      size={size}
      rows={String(rows)}
      headerHref={authorizedDrillDown(viewer, eligible, loaded)}
    />
  );
}
