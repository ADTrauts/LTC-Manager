"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";

import { RoomStatusReasonPanel } from "@/components/room-status-reason";
import { getFacilityLocalParts } from "@/lib/operational-time";

import type {
  ClockDetailGroup,
  ClockDetailPhase,
  ClockDetailRoom,
  ClockDetailTone,
  DashboardClockDetail,
} from "@/lib/dashboard/clock-detail";
import { CLOCK_PALETTES, type DashboardClockOverview } from "@/lib/dashboard/clock-overview";

import { Ico } from "./icons";
import { Scene } from "./scene";

type Mode = "timeline" | "locations";
type Sheet =
  | { kind: "phase"; phaseId: string }
  | { kind: "group"; groupId: string; filter: "all" | "attention" }
  | { kind: "room"; groupId: string; spaceId: string; fromList: boolean; filter: "all" | "attention"; expectationId: string | null }
  | { kind: "alerts" };

function hue(index: number, flex?: number): CSSProperties {
  const palette = CLOCK_PALETTES[index] ?? CLOCK_PALETTES[3]!;
  return {
    "--tone": palette.tone,
    "--deep": palette.deep,
    "--high": palette.high,
    "--pale": palette.pale,
    "--wash": palette.wash,
    "--edge": palette.edge,
    "--bar": palette.bar,
    "--hover": palette.hover,
    ...(flex === undefined ? {} : { flex: String(flex) }),
  } as CSSProperties;
}

function rank(tone: ClockDetailTone): number {
  if (tone === "delay") return 0;
  if (tone === "missing") return 1;
  if (tone === "due") return 2;
  if (tone === "future" || tone === "active") return 3;
  return 4;
}

function facilityClock(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(ms);
}

function facilityMinute(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  return Number(parts.find((part) => part.type === "minute")?.value ?? "0");
}

function placeCards(anchors: readonly number[], height: number): number[] {
  const card = 70;
  const gap = 8;
  const tops = anchors.map((anchor) => anchor - 35);
  for (let index = 0; index < tops.length; index += 1) {
    const floor = index === 0 ? 0 : tops[index - 1]! + card + gap;
    tops[index] = Math.max(tops[index]!, floor, 0);
  }
  const overflow = (tops.at(-1) ?? 0) + card - height;
  if (overflow > 0) {
    for (let index = 0; index < tops.length; index += 1) tops[index] = Math.max(0, tops[index]! - overflow);
    for (let index = 1; index < tops.length; index += 1) {
      tops[index] = Math.max(tops[index]!, tops[index - 1]! + card + gap);
    }
  }
  return tops;
}

function roomApplies(group: ClockDetailGroup, spaceId: string | null): boolean {
  if (!spaceId) return true;
  return group.rooms.some((room) => room.spaceId === spaceId);
}

function roomActionable(group: ClockDetailGroup, spaceId: string | null): boolean {
  if (!group.selectable) return false;
  if (!spaceId) return group.rooms.some((room) => room.clickable) || group.rooms.length > 0;
  const room = group.rooms.find((item) => item.spaceId === spaceId);
  return Boolean(room?.clickable);
}

function roomView(group: ClockDetailGroup, spaceId: string | null): ClockDetailRoom | null {
  if (!spaceId) return null;
  return group.rooms.find((room) => room.spaceId === spaceId) ?? null;
}

function groupInstant(group: ClockDetailGroup, spaceId: string | null): number {
  return roomView(group, spaceId)?.effectiveAtMs ?? group.atMs;
}

// During a skipped or repeated hour the owner can disagree with an instant
// inferred from a wall-clock label. Only accept a decision for this deadline.
function groupHasArrived(group: ClockDetailGroup, spaceId: string | null, nowMs: number): boolean {
  const at = groupInstant(group, spaceId);
  const owner = spaceId
    ? roomView(group, spaceId)
    : group.rooms.find((room) => room.effectiveAtMs === at && room.ownerDueReached != null);
  return owner?.ownerDueReached ?? (at <= nowMs);
}

function groupClock(group: ClockDetailGroup, spaceId: string | null): string {
  const room = roomView(group, spaceId);
  if (!room) return group.timeLabel;
  return room.revisedLabel ?? room.configuredLabel ?? group.timeLabel;
}

function scopedGroupDone(group: ClockDetailGroup, spaceId: string | null): boolean {
  if (!group.selectable) return false;
  if (!spaceId) return group.denominator > 0 && group.confirmedCount === group.denominator;
  return roomView(group, spaceId)?.tone === "done";
}

function periodTicks(startMs: number, endMs: number, timeZone: string): number[] {
  const ticks = new Set<number>([startMs, endMs]);
  for (let ms = startMs; ms <= endMs; ms += 30 * 60000) ticks.add(ms);
  for (let ms = startMs; ms <= endMs; ms += 60000) {
    const parts = getFacilityLocalParts(new Date(ms), timeZone);
    if (parts.minute === 0) ticks.add(ms);
  }
  return [...ticks].sort((left, right) => left - right);
}

function alertBreakdown(alerts: readonly { room: ClockDetailRoom }[]): string {
  const delays = alerts.filter((item) => item.room.tone === "delay").length;
  const missing = alerts.length - delays;
  return [
    delays ? `${delays} ${delays === 1 ? "delay" : "delays"}` : "",
    missing ? `${missing} unconfirmed` : "",
  ].filter(Boolean).join(" · ");
}

function sheetStillValid(sheet: Sheet, detail: DashboardClockDetail): boolean {
  if (sheet.kind === "alerts") return true;
  if (sheet.kind === "phase") return detail.periods.some((period) => period.phases.some((phase) => phase.id === sheet.phaseId));
  const group = detail.periods.flatMap((period) => period.groups).find((item) => item.id === sheet.groupId);
  if (!group) return false;
  if (sheet.kind === "group") return true;
  return group.rooms.some((room) => room.spaceId === sheet.spaceId && room.clickable && room.expectationId === sheet.expectationId);
}

function roomSheet(group: ClockDetailGroup, spaceId: string, fromList: boolean, filter: "all" | "attention"): Sheet {
  return {
    kind: "room",
    groupId: group.id,
    spaceId,
    fromList,
    filter,
    expectationId: group.rooms.find((room) => room.spaceId === spaceId)?.expectationId ?? null,
  };
}

function density() {
  if (typeof window === "undefined") return 2;
  return window.innerWidth > 700 && window.innerHeight <= 750 ? 1.62 : 2;
}

function storageState(key: string | null) {
  if (!key || typeof window === "undefined") return null;
  try {
    return JSON.parse(window.sessionStorage.getItem(`${key}:detail`) ?? "null") as {
      mode?: Mode;
      spaceId?: string | null;
      folded?: string[];
    } | null;
  } catch {
    return null;
  }
}

export function ClockDetailSurface({
  clock,
  detail,
  periodId,
  storageKey,
  initialMode,
  initialFocus = null,
  explicitRequest = false,
  onSelectPeriod,
  onClose,
  onFocusConsumed,
  title = "Today's timeline",
  staffingCaution,
}: {
  clock: DashboardClockOverview;
  detail: DashboardClockDetail;
  periodId: string;
  storageKey: string | null;
  initialMode: Mode;
  initialFocus?: { id: string; kind: "key" | "phase" } | null;
  explicitRequest?: boolean;
  onSelectPeriod: (periodId: string) => void;
  onClose: () => void;
  onFocusConsumed?: () => void;
  title?: string;
  staffingCaution?: string;
}) {
  const saved = storageState(storageKey);
  const [mode, setMode] = useState<Mode>(explicitRequest ? initialMode : saved?.mode ?? initialMode);
  const [spaceId, setSpaceId] = useState<string | null>(
    saved?.spaceId && detail.locations.some((location) => location.spaceId === saved.spaceId) ? saved.spaceId : null,
  );
  const [folded, setFolded] = useState<Set<string>>(() => {
    if (explicitRequest) return new Set(clock.periods.filter((period) => period.id !== periodId).map((period) => period.id));
    return new Set(saved?.folded ?? clock.periods.filter((period) => period.id !== periodId).map((period) => period.id));
  });
  const [sheet, setSheet] = useState<Sheet | null>(() => {
    if (!initialFocus) return null;
    if (initialFocus.kind === "phase") return { kind: "phase", phaseId: initialFocus.id };
    const group = detail.periods.flatMap((period) => period.groups).find((item) => item.id === initialFocus.id || item.occurrenceKey === initialFocus.id);
    return group?.selectable ? { kind: "group", groupId: group.id, filter: "all" } : null;
  });
  const [scale, setScale] = useState(() => density());
  const opener = useRef<HTMLElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (initialFocus) onFocusConsumed?.();
  }, [initialFocus, onFocusConsumed]);

  useEffect(() => {
    const onResize = () => setScale(density());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!storageKey) return;
    try {
      window.sessionStorage.setItem(`${storageKey}:detail`, JSON.stringify({ expanded: true, mode, spaceId, folded: [...folded] }));
    } catch {
      // Keep the current selection in React when persistence is unavailable.
    }
  }, [storageKey, mode, spaceId, folded]);

  const activeSpaceId = spaceId && detail.locations.some((location) => location.spaceId === spaceId) ? spaceId : null;
  const period = detail.periods.find((item) => item.id === periodId) ?? detail.periods.find((item) => item.id === clock.focusedPeriodId) ?? detail.periods[0]!;
  const focusedFace = clock.periods.find((item) => item.id === clock.focusedPeriodId) ?? null;
  const currentPeriod = focusedFace?.isCurrent ? focusedFace : clock.periods.find((item) => item.isCurrent) ?? null;
  const live = currentPeriod ? detail.periods.find((item) => item.id === currentPeriod.id) ?? period : null;
  const overview = clock.periods.find((item) => item.id === (live?.id ?? period.id));
  const visibleLocations = activeSpaceId ? detail.locations.filter((location) => location.spaceId === activeSpaceId) : detail.locations;
  const scopeLabel = activeSpaceId ? detail.locations.find((location) => location.spaceId === activeSpaceId)?.name ?? "Servery" : `All ${detail.locations.length} serveries`;

  const scopedRooms = (group: ClockDetailGroup) =>
    group.rooms.filter((room) => !activeSpaceId || room.spaceId === activeSpaceId);

  const liveGroup = useMemo(() => {
    if (!live) return null;
    const groups = live.groups.filter((group) => group.selectable && roomApplies(group, activeSpaceId));
    const arrived = groups
      .filter((group) => groupHasArrived(group, activeSpaceId, detail.nowMs))
      .sort((left, right) => groupInstant(left, activeSpaceId) - groupInstant(right, activeSpaceId));
    return arrived.at(-1) ?? null;
  }, [live, detail.nowMs, activeSpaceId]);

  const alerts = detail.periods.flatMap((item) =>
    item.groups.flatMap((group) => scopedRooms(group).filter((room) => room.needsAttention).map((room) => ({ group, room, period: item }))),
  );
  const nextGroup = detail.periods
    .flatMap((item) => item.groups)
    .filter((group) => group.selectable && roomApplies(group, activeSpaceId) && !groupHasArrived(group, activeSpaceId, detail.nowMs) && scopedRooms(group).some((room) => !room.actualLabel))
    .sort((left, right) => groupInstant(left, activeSpaceId) - groupInstant(right, activeSpaceId) || left.name.localeCompare(right.name))[0] ?? null;
  const alertRooms = new Set(alerts.map((item) => item.room.spaceId)).size;

  function openSheet(next: Sheet, source: HTMLElement) {
    opener.current = source;
    setSheet(next);
  }

  function closeSheet() {
    setSheet(null);
    onFocusConsumed?.();
    opener.current?.focus();
  }

  function jumpNow() {
    setMode("timeline");
    onSelectPeriod(clock.focusedPeriodId);
    setFolded((current) => {
      const next = new Set(current);
      next.delete(clock.focusedPeriodId);
      return next;
    });
    window.requestAnimationFrame(() => {
      const target = document.getElementById(`clock-period-${clock.focusedPeriodId}`);
      target?.scrollIntoView({ block: "nearest" });
      const focusable = target?.matches("button") ? target : target?.querySelector("button");
      if (focusable instanceof HTMLElement) focusable.focus();
    });
  }

  const confirmed = liveGroup ? scopedRooms(liveGroup).filter((room) => room.actualLabel).length : 0;
  const total = liveGroup ? scopedRooms(liveGroup).length : 0;
  const percent = total > 0 ? Math.round((confirmed / total) * 100) : 0;
  const nowTitle = currentPeriod ? currentPeriod.label : clock.returnLabel;
  const nowDetail = liveGroup
    ? `${confirmed} of ${total} confirmed · ${liveGroup.name}`
    : currentPeriod
      ? "No current Key Point"
      : "No active period";
  const visibleSheet = sheet && sheetStillValid(sheet, detail) ? sheet : sheet?.kind === "room" && detail.periods.some((period) => period.groups.some((group) => group.id === sheet.groupId))
    ? { kind: "group" as const, groupId: sheet.groupId, filter: sheet.filter }
    : null;

  return (
    <div data-clock-detail="" data-testid="dashboard-clock-detail">
      <div className="inplace">
        <div className="inplaceTop">
          <button type="button" className="button" data-intent="compact" onClick={onClose}>
            <Ico name="shrink" />
            Back to overview
          </button>
          <h2>{title}</h2>
        </div>
        <div className="inplaceTools">
          <label className="loc">
            <i><Ico name="building" /></i>
            <select aria-label="Filter by servery" value={activeSpaceId ?? ""} onChange={(event) => setSpaceId(event.target.value || null)}>
              <option value="">All {detail.locations.length} serveries</option>
              {detail.locations.map((location) => (
                <option key={location.spaceId} value={location.spaceId}>{location.name}</option>
              ))}
            </select>
            <i><Ico name="down" /></i>
          </label>
          <button type="button" className="button dark" data-intent="jump-now" onClick={jumpNow}>
            <Ico name="target" />
            Jump to now
          </button>
        </div>
      </div>

      {staffingCaution ? <div className="ritem"><b data-tone="attention">{staffingCaution}</b></div> : null}
      <div className="summary" aria-label="Service overview">
        {liveGroup ? (
          <button type="button" className="stat nowstat" onClick={(event) => openSheet(activeSpaceId && roomActionable(liveGroup, activeSpaceId) ? roomSheet(liveGroup, activeSpaceId, false, "all") : { kind: "group", groupId: liveGroup.id, filter: "all" }, event.currentTarget)}>
            <span className="ring" style={hue(overview?.paletteIndex ?? 1)}>
              <svg viewBox="0 0 62 62" aria-hidden="true">
                <circle cx="31" cy="31" r="26" fill="none" stroke="var(--bar)" strokeWidth="5.5" />
                <circle cx="31" cy="31" r="26" stroke="var(--tone)" fill="none" pathLength={100} strokeWidth="5.5" strokeDasharray={`${percent} 100`} strokeLinecap="round" transform="rotate(-90 31 31)" />
              </svg>
              <b>{percent}%</b>
            </span>
            <span className="statBody">
              <span className="cap">Now · {detail.nowLabel}</span>
              <strong>{nowTitle}</strong>
              <small>{nowDetail}</small>
            </span>
          </button>
        ) : (
          <div className="stat nowstat">
            <span className="statBody">
              <span className="cap">Now · {detail.nowLabel}</span>
              <strong>{nowTitle}</strong>
              <small>{nowDetail}</small>
            </span>
          </div>
        )}
        {alerts.length ? (
          <button type="button" className="stat warnstat" onClick={(event) => openSheet({ kind: "alerts" }, event.currentTarget)}>
            <span className="badgeIcon amber"><Ico name="alert" /></span>
            <span className="statBody">
              <span className="cap">Service alerts</span>
              <strong>{alertRooms === 1 ? "1 servery" : `${alertRooms} serveries`}</strong>
              <small>{alertBreakdown(alerts)}</small>
            </span>
          </button>
        ) : (
          <div className="stat">
            <span className="badgeIcon slate"><Ico name="info" /></span>
            <span className="statBody">
              <span className="cap">Service alerts</span>
              <strong>None reported</strong>
            </span>
          </div>
        )}
        {nextGroup && (!activeSpaceId || roomActionable(nextGroup, activeSpaceId)) ? (
          <button type="button" className="stat nextstat" onClick={(event) => openSheet(activeSpaceId && roomActionable(nextGroup, activeSpaceId) ? roomSheet(nextGroup, activeSpaceId, false, "all") : { kind: "group", groupId: nextGroup.id, filter: "all" }, event.currentTarget)}>
            <span className="badgeIcon slate"><Ico name="clock" /></span>
            <span className="statBody">
              <span className="cap">Up next</span>
              <strong>{nextGroup.name}</strong>
              <small>{groupClock(nextGroup, activeSpaceId)}</small>
            </span>
          </button>
        ) : nextGroup ? (
          <div className="stat nextstat">
            <span className="badgeIcon slate"><Ico name="clock" /></span>
            <span className="statBody">
              <span className="cap">Up next</span>
              <strong>{nextGroup.name}</strong>
              <small>{groupClock(nextGroup, activeSpaceId)}</small>
            </span>
          </div>
        ) : (
          <div className="stat nextstat">
            <span className="badgeIcon slate"><Ico name="clock" /></span>
            <span className="statBody">
              <span className="cap">Up next</span>
              <strong>No more key times</strong>
            </span>
          </div>
        )}
      </div>

      <section className="panel" aria-label="Operating timeline">
        <div className="stick">
          <div className="controls">
            <nav className="days" aria-label="Day parts">
              {clock.strip.map((entry) => {
                if (entry.kind === "gap") return <div key={entry.id} className="spacebar" title={entry.title} />;
                const item = clock.periods.find((candidate) => candidate.id === entry.id);
                if (!item) return null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`jump${item.isCurrent ? " current" : ""}`}
                    style={hue(item.paletteIndex, item.durationMinutes)}
                    aria-pressed={mode === "timeline" ? !folded.has(item.id) : item.id === period.id}
                    onClick={() => {
                      onSelectPeriod(item.id);
                      setMode("timeline");
                      setFolded((current) => {
                        const next = new Set(current);
                        next.delete(item.id);
                        return next;
                      });
                      window.requestAnimationFrame(() => {
                        document.getElementById(`clock-period-${item.id}`)?.scrollIntoView({ block: "nearest" });
                      });
                    }}
                  >
                    <Ico name={item.icon} />
                    <span>{item.label}</span>
                    {item.isCurrent ? <b>Now</b> : null}
                    {item.progress !== null ? <i style={{ width: `${item.progress * 100}%` }} /> : null}
                  </button>
                );
              })}
            </nav>
            <div className="seg" role="group" aria-label="Display">
              <button type="button" aria-pressed={mode === "timeline"} onClick={() => setMode("timeline")}><Ico name="timeline" /><span>Timeline</span></button>
              <button type="button" aria-pressed={mode === "locations"} onClick={() => setMode("locations")}><Ico name="building" /><span>Serveries</span></button>
            </div>
          </div>
          {mode === "timeline" ? (
            <div className="cols lanes">
              <div><Ico name="clock" />Time</div>
              <div><Ico name="square" />Day parts</div>
              <div><Ico name="sub" />Sub-day parts</div>
              <div>
                <Ico name="diamond" />Key times
                <button
                  type="button"
                  className="text"
                  onClick={() => setFolded(folded.size === 0 ? new Set(clock.periods.map((item) => item.id)) : new Set())}
                >
                  {folded.size === 0 ? "Collapse all" : "Expand all"}
                </button>
              </div>
            </div>
          ) : (
            <div className="matrixhead">
              <strong>{period.label} by servery</strong>
              <span>{visibleLocations.length === 1 ? "1 servery" : `${visibleLocations.length} serveries`} · Exceptions first</span>
            </div>
          )}
        </div>
        <div className="surface">
          {mode === "timeline"
            ? clock.strip.map((entry) => {
                if (entry.kind === "gap") {
                  return <div key={entry.id} className="breakrow"><Ico name="clock" />Between meals <span>{entry.title}</span></div>;
                }
                const item = detail.periods.find((candidate) => candidate.id === entry.id);
                const face = clock.periods.find((candidate) => candidate.id === entry.id);
                if (!item || !face) return null;
                if (folded.has(item.id)) {
                  const trackedGroups = item.groups.filter((group) => group.selectable && roomApplies(group, activeSpaceId));
                  const confirmedGroups = trackedGroups.filter((group) => scopedGroupDone(group, activeSpaceId)).length;
                  const tracked = trackedGroups.length;
                  const foldDone = tracked > 0 && confirmedGroups === tracked;
                  return (
                    <button key={item.id} type="button" className="fold" id={`clock-period-${item.id}`} style={hue(face.paletteIndex)} aria-expanded="false" onClick={() => setFolded((current) => { const next = new Set(current); next.delete(item.id); return next; })}>
                      <span className="foldTime">{item.windowLabel.split(" – ")[0]}</span>
                      <span className="foldName"><Ico name={face.icon} />{item.label}</span>
                      <span className="foldRange">{item.windowLabel}</span>
                      <span className="foldMeta">{tracked === 0 ? "No tracked Key Points" : `${confirmedGroups} of ${tracked} milestones confirmed`}</span>
                      {tracked === 0 ? null : <span className={`tag ${foldDone ? "done" : "future"}`}>{foldDone ? "All confirmed" : confirmedGroups > 0 ? "In progress" : "Upcoming"}</span>}
                      <Ico name="down" />
                    </button>
                  );
                }
                return (
                  <PeriodBlock
                    key={item.id}
                    detail={detail}
                    period={item}
                    face={face}
                    scale={scale}
                    spaceId={activeSpaceId}
                    onFold={() => setFolded((current) => new Set(current).add(item.id))}
                    onPhase={(phase, source) => openSheet({ kind: "phase", phaseId: phase.id }, source)}
                    onGroup={(group, source) => {
                      if (!roomActionable(group, activeSpaceId) && !(group.selectable && !activeSpaceId)) return;
                      if (activeSpaceId) {
                        if (!roomActionable(group, activeSpaceId)) return;
                        openSheet(roomSheet(group, activeSpaceId, false, "all"), source);
                      } else openSheet({ kind: "group", groupId: group.id, filter: "all" }, source);
                    }}
                  />
                );
              })
            : <Matrix period={period} locations={visibleLocations} spaceId={activeSpaceId} onRoom={(group, room, source) => room.clickable && openSheet(roomSheet(group, room.spaceId, false, "all"), source)} onFilter={setSpaceId} />}
        </div>
        <footer>
          <div className="legend">
            {mode === "timeline" ? (
              <>
                <span><Ico name="tick" />Confirmed</span>
                <span><Ico name="alert" />Needs attention</span>
                <span><Ico name="clock" />Upcoming</span>
              </>
            ) : (
              <span>Select a time to view the servery record.</span>
            )}
          </div>
        </footer>
      </section>
      {visibleSheet ? (
        <DetailSheet
          clock={clock}
          detail={detail}
          period={period}
          sheet={visibleSheet}
          spaceId={activeSpaceId}
          scopeLabel={scopeLabel}
          closeButton={closeButton}
          onClose={closeSheet}
          onSheet={setSheet}
        />
      ) : null}
    </div>
  );
}

function PeriodBlock({
  detail,
  period,
  face,
  scale,
  spaceId,
  onFold,
  onPhase,
  onGroup,
}: {
  detail: DashboardClockDetail;
  period: DashboardClockDetail["periods"][number];
  face: DashboardClockOverview["periods"][number];
  scale: number;
  spaceId: string | null;
  onFold: () => void;
  onPhase: (phase: ClockDetailPhase, source: HTMLElement) => void;
  onGroup: (group: ClockDetailGroup, source: HTMLElement) => void;
}) {
  const shortestPhase = period.phases.reduce((min, phase) => Math.min(min, (phase.endMs - phase.startMs) / 60000), Number.POSITIVE_INFINITY);
  const usedScale = Number.isFinite(shortestPhase) && shortestPhase > 0 ? Math.max(scale, 44 / shortestPhase) : scale;
  const height = Math.max(180, ((period.endMs - period.startMs) / 60000) * usedScale, period.groups.length * 82);
  const top = (ms: number) => ((ms - period.startMs) / 60000) * usedScale;
  const groups = spaceId
    ? [...period.groups].sort((a, b) => groupInstant(a, spaceId) - groupInstant(b, spaceId))
    : period.groups;
  const coords = groups.map((group) => {
    const atMs = groupInstant(group, spaceId);
    if (atMs < period.startMs || atMs > period.endMs) return 8;
    return top(atMs);
  });
  const cardTops = placeCards(coords, height);
  const ticks = periodTicks(period.startMs, period.endMs, detail.facilityTimezone);
  const live = detail.nowMs >= period.startMs && detail.nowMs < period.endMs;
  return (
    <article id={`clock-period-${period.id}`} className={`period${live ? " live" : ""}`} style={{ ...hue(face.paletteIndex), ["--height" as string]: `${height}px` }}>
      <div className="lanes timeGrid">
        {ticks.map((ms) => {
          const major = ms === period.startMs || ms === period.endMs || facilityMinute(ms, detail.facilityTimezone) === 0;
          const nearBoundary = ms !== period.startMs && ms !== period.endMs &&
            Math.min(top(ms), top(period.endMs) - top(ms)) < 18;
          const collide = nearBoundary || (live && Math.abs(top(detail.nowMs) - top(ms)) < 22);
          return (
            <div key={ms} className={`tick${major ? "" : " half"}${collide ? " nearNow" : ""}`} style={{ top: top(ms) }}>
              {major ? <time>{facilityClock(ms, detail.facilityTimezone)}</time> : null}
            </div>
          );
        })}
        <div />
        <button type="button" className="scenery" aria-expanded="true" aria-label={`Collapse ${period.label}`} onClick={onFold}>
          {face.scene === null ? null : <Scene variant={face.scene} />}
          <span className="foldBtn"><Ico name="up" /></span>
          <span className="sky"><Ico name={face.icon} /></span>
          <strong>{period.label}</strong>
          <span>{period.windowLabel}</span>
          {live ? <span className="dayBadge"><Ico name="active" />In progress</span> : null}
        </button>
        <div className="stages">
          {period.phases.map((phase) => (
            <button
              key={phase.id}
              type="button"
              className={`phaseBox${phase.state === "in_progress" ? " present" : ""}${phase.state === "elapsed" ? " elapsed" : ""}`}
              style={{ top: top(phase.startMs), height: Math.max(1, top(phase.endMs) - top(phase.startMs)) }}
              onClick={(event) => onPhase(phase, event.currentTarget)}
            >
              <span className={`stageIcon ${phase.state === "in_progress" ? "blue" : "slate"}`}><Ico name={phase.state === "in_progress" ? "active" : "clock"} /></span>
              <span className="stageText"><b>{phase.name}</b><small>{phase.windowLabel}</small></span>
              <span className="stageEnd">{phase.state === "in_progress" ? <b>In progress</b> : null}<small>{phase.remainingLabel}</small></span>
            </button>
          ))}
        </div>
        <div className="keyLane">
          <div className="spine" />
          {groups.map((group, index) => {
            const anchor = coords[index] ?? 0;
            const placed = cardTops[index] ?? 0;
            const rooms = group.rooms.filter((room) => !spaceId || room.spaceId === spaceId);
            const review = rooms.filter((room) => room.needsAttention).length;
            const actionable = spaceId ? roomActionable(group, spaceId) : group.selectable;
            const tone = spaceId ? rooms[0]?.tone ?? group.tone : group.tone;
            const when = group.dateLabel ? `${group.dateLabel} · ${groupClock(group, spaceId)}` : groupClock(group, spaceId);
            return (
              <span key={group.id}>
                <svg className={`link ${tone}`} style={{ top: anchor }} aria-hidden="true"><path d={`M0 0 C16 0 10 ${placed + 35 - anchor} 28 ${placed + 35 - anchor}`} fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                <span className={`mark ${tone}`} style={{ top: anchor, left: 15 }} />
                {actionable ? (
                  <button type="button" className={`milestone ${tone}`} style={{ top: placed }} onClick={(event) => onGroup(group, event.currentTarget)}>
                    <span className="mTime">{when}</span>
                    <span className="mName"><b>{group.name}</b><small>{spaceId ? rooms[0]?.detail ?? group.cardDetail : group.cardDetail}</small></span>
                    <span className={`tag ${tone}`}>{spaceId ? rooms[0]?.statusLabel ?? group.tagLabel : review ? `${review} to review` : group.tagLabel}</span>
                    <Ico name="right" />
                  </button>
                ) : (
                  <div className={`milestone ${tone}`} style={{ top: placed }}>
                    <span className="mTime">{when}</span>
                    <span className="mName"><b>{group.name}</b><small>{spaceId ? rooms[0]?.detail ?? "Not in this servery" : group.cardDetail}</small></span>
                    <span className={`tag ${tone}`}>{spaceId ? rooms[0]?.statusLabel ?? "Not applicable" : group.tagLabel}</span>
                  </div>
                )}
              </span>
            );
          })}
        </div>
        {live ? (
          <div className="needle" style={{ top: top(detail.nowMs), ["--elapsed" as string]: `${((detail.nowMs - period.startMs) / (period.endMs - period.startMs)) * 100}%` }}>
            <time>{detail.nowLabel}</time>
            <b />
          </div>
        ) : null}
      </div>
    </article>
  );
}

function Matrix({
  period,
  locations,
  spaceId,
  onRoom,
  onFilter,
}: {
  period: DashboardClockDetail["periods"][number];
  locations: DashboardClockDetail["locations"];
  spaceId: string | null;
  onRoom: (group: ClockDetailGroup, room: ClockDetailRoom, source: HTMLElement) => void;
  onFilter: (spaceId: string) => void;
}) {
  const columns = period.groups.filter((group) => group.selectable);
  if (columns.length === 0) {
    return <p className="note" style={{ padding: "16px 22px" }}>No tracked Key Points for this day part.</p>;
  }
  const rows = locations
    .map((location) => ({
      location,
      cells: columns.map((group) => group.rooms.find((room) => room.spaceId === location.spaceId) ?? null),
    }))
    .sort((a, b) => {
      const left = Math.min(...a.cells.map((cell) => (cell ? rank(cell.tone) : 9)));
      const right = Math.min(...b.cells.map((cell) => (cell ? rank(cell.tone) : 9)));
      return left - right || a.location.name.localeCompare(b.location.name);
    });
  return (
    <div className="matrix" style={{ ["--cols" as string]: String(Math.max(1, columns.length)) }}>
      <div className="unitrow titles">
        <span>Servery</span>
        {columns.map((group) => <span key={group.id}>{group.name} <small>{group.timeLabel}</small></span>)}
      </div>
      {rows.map((row) => (
        <div key={row.location.spaceId} className="unitrow">
          <button type="button" onClick={() => onFilter(row.location.spaceId)}>{row.location.name}<Ico name="right" /></button>
          {row.cells.map((cell, index) => {
            const group = columns[index]!;
            if (!cell) return <span key={group.id}>Not in this group</span>;
            const label = cell.actualLabel ? `Actual ${cell.actualLabel}` : cell.revisedLabel ? `Revised ${cell.revisedLabel}` : cell.statusLabel === "Unconfirmed" ? "Unconfirmed" : `Planned ${cell.configuredLabel ?? group.timeLabel}`;
            if (!cell.clickable) {
              return <span key={group.id}><span className="mobileTitle">{group.name}</span><span className={`tag ${cell.tone}`}>{label}</span></span>;
            }
            return (
              <button key={group.id} type="button" aria-label={`${row.location.name} · ${group.name} · ${label}`} onClick={(event) => onRoom(group, cell, event.currentTarget)}>
                <span className="mobileTitle">{group.name}</span>
                <span className={`tag ${cell.tone}`}>{label}</span>
              </button>
            );
          })}
        </div>
      ))}
      {spaceId ? null : null}
    </div>
  );
}

function DetailSheet({
  clock,
  detail,
  period,
  sheet,
  spaceId,
  scopeLabel,
  closeButton,
  onClose,
  onSheet,
}: {
  clock: DashboardClockOverview;
  detail: DashboardClockDetail;
  period: DashboardClockDetail["periods"][number];
  sheet: Sheet;
  spaceId: string | null;
  scopeLabel: string;
  closeButton: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onSheet: (sheet: Sheet) => void;
}) {
  const phase = sheet.kind === "phase" ? detail.periods.flatMap((item) => item.phases).find((item) => item.id === sheet.phaseId) : null;
  const group = sheet.kind === "group" || sheet.kind === "room" ? detail.periods.flatMap((item) => item.groups).find((item) => item.id === sheet.groupId) : null;
  const owner = detail.periods.find((item) => item.phases.some((entry) => entry.id === phase?.id) || item.groups.some((entry) => entry.id === group?.id)) ?? period;
  const face = clock.periods.find((item) => item.id === owner.id);
  const room = sheet.kind === "room" ? group?.rooms.find((item) => item.spaceId === sheet.spaceId) : null;
  const rooms = group ? group.rooms.filter((item) => !spaceId || item.spaceId === spaceId) : [];
  const listed = sheet.kind === "group" && sheet.filter === "attention" ? rooms.filter((item) => item.needsAttention) : rooms;
  const sorted = [...listed].sort((a, b) => rank(a.tone) - rank(b.tone) || a.name.localeCompare(b.name));
  const alerts = detail.periods.flatMap((item) =>
    item.groups.flatMap((entry) => entry.rooms.filter((candidate) => candidate.needsAttention && (!spaceId || candidate.spaceId === spaceId)).map((candidate) => ({ group: entry, room: candidate, period: item }))),
  );

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const node = dialogRef.current;
    if (node && !node.open) node.showModal();
    closeButton.current?.focus();
  }, [closeButton, sheet]);

  const title = phase?.name ?? room?.name ?? group?.name ?? (sheet.kind === "alerts" ? "Service alerts" : "Detail");
  const eyebrow = room ? `${owner.label} · ${detail.nowLabel}` : `${owner.label} · ${scopeLabel}`;

  return createPortal(
    <dialog
      ref={dialogRef}
      className="clockDetailSheet"
      aria-labelledby="clock-detail-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dialogHead">
        <div>
          <span className="eyebrow">{eyebrow}</span>
          <h2 id="clock-detail-title">{title}</h2>
        </div>
        <button ref={closeButton} type="button" className="icon" aria-label="Close" onClick={onClose}><Ico name="x" /></button>
      </div>
      <div className="inside">
        {phase ? (
          <>
            <p className="note">{owner.label} · {owner.windowLabel}</p>
            <div className="keySummary" style={hue(face?.paletteIndex ?? 1)}>
              <span><small>Starts</small><b>{phase.startLabel}</b></span>
              <span><small>Ends</small><b>{phase.endLabel}</b></span>
              <span><small>Phase</small><b>{phase.stateLabel}</b></span>
            </div>
            <p className="note">This is a scheduled window. Service confirmations appear under their own Key Points.</p>
          </>
        ) : null}
        {group && sheet.kind === "group" ? (
          <>
            {group.description ? <p className="note">{group.description}</p> : null}
            <div className="keySummary" style={hue(face?.paletteIndex ?? 1)}>
              <span><small>Planned time</small><b>{spaceId ? roomView(group, spaceId)?.configuredLabel ?? group.plannedLabel : group.plannedLabel}</b></span>
              <span><small>Confirmed</small><b>{spaceId ? `${rooms.filter((item) => item.actualLabel).length} of ${rooms.length}` : `${group.confirmedCount} of ${group.denominator}`}</b></span>
              <span><small>To review</small><b>{spaceId ? rooms.filter((item) => item.needsAttention).length : group.reviewCount}</b></span>
            </div>
            {rooms.length > 1 ? (
              <div className="switches">
                <button type="button" className={sheet.filter === "all" ? "selected" : ""} aria-pressed={sheet.filter === "all"} onClick={() => onSheet({ kind: "group", groupId: group.id, filter: "all" })}>All {rooms.length}</button>
                <button type="button" className={sheet.filter === "attention" ? "selected" : ""} aria-pressed={sheet.filter === "attention"} disabled={group.reviewCount === 0} onClick={() => onSheet({ kind: "group", groupId: group.id, filter: "attention" })}>Needs attention ({rooms.filter((item) => item.needsAttention).length})</button>
              </div>
            ) : null}
            <div className="rows">
              {sorted.map((item) => (
                item.clickable ? (
                  <button key={item.spaceId} type="button" className="detailRow" onClick={() => onSheet(roomSheet(group, item.spaceId, true, sheet.kind === "group" ? sheet.filter : "all"))}>
                    <span><b>{item.name}</b><small>{item.detail}</small></span>
                    <span className={`tag ${item.tone}`}>{item.statusLabel}</span>
                    <Ico name="right" />
                  </button>
                ) : (
                  <div key={item.spaceId} className="detailRow">
                    <span><b>{item.name}</b><small>{item.detail}</small></span>
                    <span className={`tag ${item.tone}`}>{item.statusLabel}</span>
                  </div>
                )
              ))}
            </div>
          </>
        ) : null}
        {group && room && sheet.kind === "room" ? (
          <>
            {sheet.fromList ? <button type="button" className="text" onClick={() => onSheet({ kind: "group", groupId: group.id, filter: sheet.filter })}>Back to {group.name}</button> : null}
            <div className="recordTitle"><h3>{group.name}</h3><span className={`tag ${room.tone}`}>{room.statusLabel}</span></div>
            <div className="keySummary" style={hue(face?.paletteIndex ?? 1)}>
              <span><small>Planned</small><b>{room.configuredLabel ?? "—"}</b></span>
              <span><small>Revised</small><b>{room.revisedLabel ?? "—"}</b></span>
              <span><small>Actual</small><b>{room.actualLabel ?? "—"}</b></span>
            </div>
            <p className="note">
              {room.actualLabel
                ? `${room.enteredLabel ? `Recorded at ${room.enteredLabel}` : "Confirmation recorded"}${room.varianceMinutes && room.varianceMinutes > 0 ? ` · ${room.varianceMinutes} min late` : ""}${room.reviewRequired ? " · Review required" : ""}`
                : room.revisedLabel
                  ? room.revisedAtLabel
                    ? `Time revised at ${room.revisedAtLabel} for this servery.`
                    : "Time revised for this servery."
                  : room.needsAttention
                    ? "The planned time has passed. Service may have begun without a confirmation."
                    : "This is the planned time for this servery."}
            </p>
            {room.explanation && room.clickable && room.expectationId === sheet.expectationId &&
            (!spaceId || room.spaceId === spaceId) && detail.nowMs === room.explanation.observedMs ? (
              <RoomStatusReasonPanel
                key={JSON.stringify([detail.departmentId, detail.serviceDate, group.id, room.spaceId, room.expectationId])}
                source="Timeline" roomName={room.name} answer={room.explanation}
              />
            ) : null}
          </>
        ) : null}
        {sheet.kind === "alerts" ? (
          <div className="rows">
            {alerts.map((item) => (
              item.room.clickable ? (
                <button key={`${item.group.id}:${item.room.spaceId}`} type="button" className="detailRow" onClick={() => onSheet(roomSheet(item.group, item.room.spaceId, false, "attention"))}>
                  <span><b>{item.room.name}</b><small>{item.period.label} · {item.group.name} · {item.room.detail}</small></span>
                  <span className={`tag ${item.room.tone}`}>{item.room.statusLabel}</span>
                  <Ico name="right" />
                </button>
              ) : (
                <div key={`${item.group.id}:${item.room.spaceId}`} className="detailRow">
                  <span><b>{item.room.name}</b><small>{item.period.label} · {item.group.name} · {item.room.detail}</small></span>
                  <span className={`tag ${item.room.tone}`}>{item.room.statusLabel}</span>
                </div>
              )
            ))}
          </div>
        ) : null}
      </div>
    </dialog>,
    document.body,
  );
}
