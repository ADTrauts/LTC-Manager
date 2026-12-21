import { presentClockAttention } from "@/lib/dashboard/clock-attention";
import { applyClockLocationNames, type DashboardClockDetail } from "@/lib/dashboard/clock-detail";
import type { DashboardClockOverview } from "@/lib/dashboard/clock-overview";
import type { CardResult, CardSize, DashboardReadyModel } from "@/lib/dashboard/cards/types";
import { dashboardHrefForViewer, isDashboardHrefAuthorized } from "@/lib/dashboard/drill-down";
import type { DashboardFactPack } from "@/lib/dashboard/facts";
import type { EligibleDashboardCard } from "@/lib/dashboard/cards/eligibility";
import type { DashboardViewer } from "@/lib/dashboard/viewer/types";

import { ClockAttentionCard, ClockTimelineCard, type ClockShiftStatus } from "./clock-pair";

function departmentIdOf(viewer: DashboardViewer): string | null {
  if (viewer.scope?.kind === "DEPARTMENT" || viewer.scope?.kind === "TEAM") return viewer.scope.departmentId;
  return null;
}

function teamHasNoRooms(viewer: DashboardViewer): boolean {
  return viewer.scope?.kind === "TEAM" && viewer.scope.roomIds.length === 0;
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

function shiftStatusFrom(result: CardResult<DashboardReadyModel>): ClockShiftStatus | null {
  if (result.state !== "ready") return null;
  const pace = result.model.metrics.find((metric) => metric.label === "Operating Rhythm");
  const first = result.model.lines.find((line) => line.id === "next-key") ?? result.model.lines[0];
  if (!pace) return null;
  return {
    pace: String(pace.value),
    paceTone: pace.tone === "late" ? "late" : "ok",
    firstOpen: first?.title ?? null,
    planned: first?.detail ?? null,
  };
}

async function loadClockModels(
  viewer: DashboardViewer,
  facts: DashboardFactPack,
  departmentId: string,
): Promise<{ clock: DashboardClockOverview | null; detail: DashboardClockDetail | null }> {
  const presentation = await facts.runPresentation(departmentId);
  const clock = presentation?.dashboardClock ?? null;
  let detail = presentation?.dashboardClockDetail ?? null;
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
  return { clock, detail };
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
      ({ clock, detail } = await loadClockModels(viewer, facts, departmentId));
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

export async function DashboardClockShiftNow({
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
  const emptyTeam = teamHasNoRooms(viewer);
  const result = emptyTeam
    ? ({ state: "quiet", message: "This team has no assigned rooms." } as CardResult<DashboardReadyModel>)
    : await loadPlacedCard(viewer, facts, eligible, size, faultCardId);
  const departmentId = departmentIdOf(viewer);
  let clock = null;
  let detail = null;
  if (
    !emptyTeam &&
    departmentId &&
    result.state !== "unavailable" &&
    result.state !== "not_configured" &&
    result.state !== "quiet"
  ) {
    try {
      ({ clock, detail } = await loadClockModels(viewer, facts, departmentId));
    } catch {
      clock = null;
      detail = null;
    }
  }
  const failed =
    !emptyTeam &&
    result.state !== "unavailable" &&
    result.state !== "not_configured" &&
    result.state !== "quiet" &&
    !clock;
  return (
    <ClockTimelineCard
      clock={clock}
      detail={detail}
      state={clock ? "ready" : emptyTeam || result.state === "quiet" ? "quiet" : failed ? "unavailable" : result.state}
      message={
        emptyTeam
          ? "This team has no assigned rooms."
          : result.state === "quiet"
            ? cardMessage(result)
            : failed
              ? "This card could not be loaded."
              : cardMessage(result)
      }
      size={size}
      rows={String(rows)}
      storageKey={storageKey}
      headerHref={emptyTeam ? null : authorizedDrillDown(viewer, eligible, result)}
      title="Shift now"
      cardId="shift_now"
      shiftStatus={clock ? shiftStatusFrom(result) : null}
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
  if (teamHasNoRooms(viewer)) {
    return (
      <ClockAttentionCard
        view={{ state: "quiet", message: "No rooms to review in this team.", total: 0, items: [], warnings: [] }}
        size={size}
        rows={String(rows)}
      />
    );
  }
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
