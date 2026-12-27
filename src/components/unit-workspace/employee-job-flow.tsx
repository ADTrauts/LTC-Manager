"use client";

import Link from "next/link";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { useCallback, useContext, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";

import { Ico } from "@/components/dashboard/clock-pair/icons";
import { Scene } from "@/components/dashboard/clock-pair/scene";
import { CLOCK_PALETTES } from "@/lib/dashboard/clock-overview";
import type { ClockDetailGroup, DashboardClockDetail } from "@/lib/dashboard/clock-detail";
import type { DashboardClockOverview } from "@/lib/dashboard/clock-overview";
import type { EmployeeRuntimeExperienceView } from "@/lib/employee-runtime-flow";

import "./employee-job-flow.css";

type Clock = {
  overview: DashboardClockOverview;
  detail: DashboardClockDetail;
};

type Props = {
  view: EmployeeRuntimeExperienceView;
  clock: Clock | null;
  extras?: ReactNode;
  onRequestRefresh?: () => void;
  freshnessNote?: string | null;
};

type BrowseState = {
  selectedId: string | null;
  followLive: boolean;
  compact: boolean;
  fullShiftOpen: boolean;
};

function hue(index: number): CSSProperties {
  const palette = CLOCK_PALETTES[index] ?? CLOCK_PALETTES[1]!;
  return {
    "--tone": palette.tone,
    "--deep": palette.deep,
    "--pale": palette.pale,
    "--wash": palette.wash,
    "--edge": palette.edge,
  } as CSSProperties;
}

function storageKey(view: EmployeeRuntimeExperienceView, clock: Clock | null): string {
  return [
    "employee-job-flow",
    view.assignmentId ?? "none",
    view.landingUnitId,
    view.spaceId ?? "neighborhood",
    view.assignmentAvailability,
    clock?.detail.serviceDate ?? "none",
  ].join(":");
}

const browseMemory = new Map<string, BrowseState>();
const browseListeners = new Set<() => void>();
let lastExecutionBrowseKey = "";

function subscribeBrowse(listener: () => void): () => void {
  browseListeners.add(listener);
  return () => browseListeners.delete(listener);
}

function notifyBrowse(): void {
  for (const listener of browseListeners) listener();
}

function focusPeriodId(clock: Clock | null): string | null {
  return clock?.overview.focusedPeriodId ?? clock?.overview.periods.find((period) => period.isCurrent)?.id ?? null;
}

function remainingLabel(nowMs: number, atMs: number): string {
  const delta = Math.round((atMs - nowMs) / 60000);
  if (delta === 0) return "Now";
  if (delta > 0) return delta < 60 ? `In ${delta}m` : `In ${Math.floor(delta / 60)}h ${delta % 60}m`;
  const late = Math.abs(delta);
  return late < 60 ? `${late}m ago` : `${Math.floor(late / 60)}h ${late % 60}m ago`;
}

function employeeTag(group: ClockDetailGroup, nowMs: number): string {
  if (group.tracking === "NONE") return "Informational";
  if (group.tracking === "OPTIONAL") {
    if (group.tone === "done") return "Confirmed";
    return group.atMs > nowMs ? remainingLabel(nowMs, group.atMs) : "Optional";
  }
  if (group.tone === "done") return group.reviewCount > 0 ? "Confirmed · review" : "Confirmed";
  if (group.tone === "delay") return group.rooms[0]?.revisedLabel ? `Revised ${group.rooms[0].revisedLabel}` : "Revised";
  if (group.tone === "missing") return "Unconfirmed";
  if (group.tone === "due") return "Due now";
  return remainingLabel(nowMs, group.atMs);
}

function phaseForGroup(phases: Array<{ id: string; startMs: number; endMs: number }>, atMs: number) {
  return phases.find((phase) => atMs >= phase.startMs && atMs < phase.endMs) ?? null;
}

type ChronoRow = { kind: "group"; group: ClockDetailGroup } | { kind: "now" };

function chronologicalRows(groups: readonly ClockDetailGroup[], nowMs: number | null): ChronoRow[] {
  const rows: ChronoRow[] = [];
  let placedNow = nowMs == null;
  for (const group of groups) {
    if (!placedNow && nowMs != null && nowMs < group.atMs) {
      rows.push({ kind: "now" });
      placedNow = true;
    }
    rows.push({ kind: "group", group });
  }
  if (!placedNow) rows.push({ kind: "now" });
  return rows;
}

function PhasedTimeline({
  selected,
  live,
  nowMs,
  nowLabel,
  phaseOpen,
  groupsByPhase,
  unphased,
  onToggle,
  tag,
}: {
  selected: DashboardClockDetail["periods"][number];
  live: boolean;
  nowMs: number;
  nowLabel: string;
  phaseOpen: (phaseId: string) => boolean;
  groupsByPhase: Map<string, ClockDetailGroup[]>;
  unphased: ClockDetailGroup[];
  onToggle: (phaseId: string, open: boolean) => void;
  tag: (group: ClockDetailGroup) => string;
}) {
  let nowPlaced = !live;
  const nodes: ReactNode[] = [];
  const emitted = new Set<string>();
  const emitNow = (key: string) => {
    if (nowPlaced) return;
    nodes.push(
      <div key={key} className="employeeJobFlowNow">
        <span>{nowLabel}</span>
        <i aria-hidden="true" />
      </div>,
    );
    nowPlaced = true;
  };
  const emitGroup = (group: ClockDetailGroup) => {
    if (emitted.has(group.id)) return;
    if (live && nowMs < group.atMs) emitNow(`now-before-${group.id}`);
    emitted.add(group.id);
    nodes.push(
      <div key={group.id} className="employeeJobFlowRow">
        <span>{group.timeLabel}</span>
        <span>{group.name}</span>
        <span>{tag(group)}</span>
      </div>,
    );
  };

  for (const phase of selected.phases) {
    for (const group of unphased.filter((row) => row.atMs < phase.startMs)) emitGroup(group);
    if (live && nowMs < phase.startMs) emitNow(`now-before-phase-${phase.id}`);
    const open = phaseOpen(phase.id);
    const groups = groupsByPhase.get(phase.id) ?? [];
    const body: ReactNode[] = [];
    if (open) {
      for (const group of groups) {
        if (live && nowMs < group.atMs) {
          if (!nowPlaced) {
            body.push(
              <div key={`now-before-${group.id}`} className="employeeJobFlowNow">
                <span>{nowLabel}</span>
                <i aria-hidden="true" />
              </div>,
            );
            nowPlaced = true;
          }
        }
        body.push(
          <div key={group.id} className="employeeJobFlowRow">
            <span>{group.timeLabel}</span>
            <span>{group.name}</span>
            <span>{tag(group)}</span>
          </div>,
        );
      }
      if (groups.length === 0 && live && nowMs >= phase.startMs && nowMs < phase.endMs && !nowPlaced) {
        body.push(
          <div key={`now-phase-${phase.id}`} className="employeeJobFlowNow">
            <span>{nowLabel}</span>
            <i aria-hidden="true" />
          </div>,
        );
        nowPlaced = true;
      } else if (
        groups.length > 0 &&
        live &&
        nowMs >= groups[groups.length - 1]!.atMs &&
        nowMs < phase.endMs &&
        !nowPlaced
      ) {
        body.push(
          <div key={`now-after-${phase.id}`} className="employeeJobFlowNow">
            <span>{nowLabel}</span>
            <i aria-hidden="true" />
          </div>,
        );
        nowPlaced = true;
      }
    } else if (live && nowMs >= phase.startMs && nowMs < phase.endMs) {
      emitNow(`now-folded-${phase.id}`);
    }
    nodes.push(
      <div key={phase.id} className="employeeJobFlowPhase">
        <button type="button" aria-expanded={open} onClick={() => onToggle(phase.id, open)}>
          <span>
            {phase.name} · {phase.windowLabel}
          </span>
          <span>
            {phase.stateLabel} {open ? "▾" : "▸"}
          </span>
        </button>
        {body}
      </div>,
    );
  }
  for (const group of unphased) emitGroup(group);
  if (live) emitNow("now-end");
  return <>{nodes}</>;
}

function readStored(key: string): BrowseState | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) {
      browseMemory.delete(key);
      return null;
    }
    return JSON.parse(raw) as BrowseState;
  } catch {
    return browseMemory.get(key) ?? null;
  }
}

function clearScopeBrowse(view: EmployeeRuntimeExperienceView): void {
  const prefix = [
    "employee-job-flow",
    view.assignmentId ?? "none",
    view.landingUnitId,
    view.spaceId ?? "neighborhood",
  ].join(":");
  for (const key of [...browseMemory.keys()]) {
    if (key.startsWith(prefix)) browseMemory.delete(key);
  }
  try {
    const keys: string[] = [];
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) sessionStorage.removeItem(key);
  } catch {
    /* storage denial still allows in-memory browsing */
  }
}

function writeStored(key: string, value: BrowseState): void {
  browseMemory.set(key, value);
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* browsing still works in memory */
  }
  notifyBrowse();
}

function liveBrowse(clock: Clock | null): BrowseState {
  return { selectedId: focusPeriodId(clock), followLive: true, compact: false, fullShiftOpen: false };
}

let browseSnapshotKey = "";
let browseSnapshot: BrowseState = { selectedId: null, followLive: true, compact: false, fullShiftOpen: false };

function stableBrowse(next: BrowseState): BrowseState {
  const key = JSON.stringify(next);
  if (key === browseSnapshotKey) return browseSnapshot;
  browseSnapshotKey = key;
  browseSnapshot = next;
  return browseSnapshot;
}

function readBrowse(view: EmployeeRuntimeExperienceView, clock: Clock | null, key: string): BrowseState {
  if (!view.showExecution) return stableBrowse(liveBrowse(clock));
  const stored = readStored(key) ?? browseMemory.get(key) ?? null;
  if (
    stored &&
    !stored.followLive &&
    clock?.detail.periods.some((period) => period.id === stored.selectedId)
  ) {
    return stableBrowse(stored);
  }
  const live = liveBrowse(clock);
  if (stored) {
    return stableBrowse({ ...live, compact: stored.compact, fullShiftOpen: stored.fullShiftOpen });
  }
  return stableBrowse(live);
}

function focusPreparationControl(): boolean {
  const prepare = document.querySelector('[data-testid="space-offline-prepare"]');
  if (!(prepare instanceof HTMLElement)) return false;
  prepare.scrollIntoView({ block: "center" });
  prepare.focus();
  return true;
}

function focusExpectationControl(controlId: string | null): boolean {
  if (!controlId) return false;
  const target = document.getElementById(controlId);
  if (!(target instanceof HTMLElement)) return false;
  target.scrollIntoView({ block: "center" });
  target.focus();
  return true;
}

function nextClockBoundaryMs(clock: Clock | null): number | null {
  if (!clock) return null;
  const marks: number[] = [];
  for (const period of clock.detail.periods) {
    marks.push(period.startMs, period.endMs);
    for (const phase of period.phases) marks.push(phase.startMs, phase.endMs);
    for (const group of period.groups) marks.push(group.atMs);
  }
  const future = marks.filter((mark) => mark > clock.detail.nowMs).sort((a, b) => a - b);
  return future[0] ?? null;
}

function employeeRefreshBlocked(): boolean {
  if (!navigator.onLine) return true;
  const flow = document.querySelector(".employeeJobFlow");
  if (!flow) return true;

  // Only protect edits in this workspace. A shell search should not stop the clock.
  for (const field of flow.querySelectorAll("textarea, input, select")) {
    if (field instanceof HTMLSelectElement) {
      if (field.value && !field.disabled) return true;
    } else if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      if (field.type === "hidden" || field.disabled || field.readOnly) continue;
      if (field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio")) {
        if (field.checked !== field.defaultChecked) return true;
      } else if (field.value.trim()) return true;
    }
  }

  const panel = flow.querySelector('[data-testid="canonical-space-offline"]');
  if (!panel) return false;
  if (panel.getAttribute("aria-busy") === "true" || panel.getAttribute("data-has-pending") === "true") return true;
  // A tablet may still have a cached copy of the panel script.
  if (panel.querySelector('[data-testid="space-offline-prepare"]:disabled, [data-testid="space-offline-sync"]:disabled')) {
    return true;
  }
  return [...panel.querySelectorAll('[data-testid="space-command-result"]')].some(
    (result) => /\bpending\b/i.test(result.textContent ?? ""),
  );
}

// A result can outlive the pending flag, including after a conflict or an uncertain sync.
// Don't parse tablet messages or let this disclosure block the normal room refresh.
function roomReasonBlocked(): boolean {
  return document.visibilityState !== "visible" || employeeRefreshBlocked() ||
    Boolean(document.querySelector('[data-testid="canonical-space-offline"] [data-testid="space-command-result"]'));
}

function RoomNextReason({ reason, asOf }: { reason: string; asOf: string }) {
  const [state, setState] = useState<"closed" | "open" | "blocked">("closed");
  useEffect(() => {
    if (state !== "open") return;
    const invalidate = () => {
      if (roomReasonBlocked()) setState("blocked");
    };
    const observer = new MutationObserver(invalidate);
    const panel = document.querySelector('[data-testid="canonical-space-offline"]');
    if (panel) observer.observe(panel, {
      subtree: true, attributes: true, attributeFilter: ["aria-busy", "data-has-pending", "disabled"],
      childList: true, characterData: true,
    });
    window.addEventListener("offline", invalidate);
    document.addEventListener("visibilitychange", invalidate);
    document.addEventListener("input", invalidate);
    return () => {
      observer.disconnect();
      window.removeEventListener("offline", invalidate);
      document.removeEventListener("visibilitychange", invalidate);
      document.removeEventListener("input", invalidate);
    };
  }, [state]);

  return (
    <div>
      <button
        type="button"
        className="min-h-11 text-sm font-medium underline underline-offset-4"
        aria-expanded={state === "open"}
        onClick={() => setState(state === "open" ? "closed" : roomReasonBlocked() ? "blocked" : "open")}
      >
        Why is this next?
      </button>
      {state === "open" ? (
        <div role="status" className="employeeJobFlowMeta">
          <p>{reason}</p>
          <p>Job Flow as of {asOf}</p>
        </div>
      ) : state === "blocked" ? (
        <p role="status" className="employeeJobFlowMeta">This explanation is unavailable. Check the tablet results and return to the live room.</p>
      ) : null}
    </div>
  );
}

export function EmployeeJobFlowHost(props: Omit<Props, "onRequestRefresh" | "freshnessNote">) {
  const router = useContext(AppRouterContext);
  const nowMs = props.clock?.detail.nowMs ?? null;
  const boundary = nextClockBoundaryMs(props.clock);
  const [deferredAt, setDeferredAt] = useState<number | null>();
  const deferred = deferredAt === nowMs;

  const requestRefresh = useCallback(() => {
    if (!router || document.visibilityState !== "visible") return false;
    if (employeeRefreshBlocked()) {
      setDeferredAt(nowMs);
      return false;
    }
    router.refresh();
    return true;
  }, [router, nowMs]);

  useEffect(() => {
    if (!router) return;
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      // Only an authorized server response advances the display. Never replay offline work here.
      const requested = requestRefresh();
      if (nowMs != null) timer = window.setTimeout(check, requested ? 60_000 : 5_000);
    };
    if (nowMs != null && document.visibilityState === "visible") {
      const nextMinute = nowMs - (nowMs % 60_000) + 60_000;
      const nextMark = Math.min(boundary ?? nextMinute, nextMinute);
      timer = window.setTimeout(check, deferred ? 5_000 : Math.max(250, nextMark - nowMs + 250));
    }
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [router, nowMs, boundary, deferred, requestRefresh]);

  const freshnessNote = deferred
    ? props.clock ? `Last known time ${props.clock.detail.nowLabel}` : "Last known time is unchanged."
    : null;
  return <EmployeeJobFlow {...props} onRequestRefresh={requestRefresh} freshnessNote={freshnessNote} />;
}

export function EmployeeJobFlow({ view, clock, extras, onRequestRefresh, freshnessNote }: Props) {
  const focusId = focusPeriodId(clock);
  const browseKey = storageKey(view, clock);
  const browse = useSyncExternalStore(
    subscribeBrowse,
    () => readBrowse(view, clock, browseKey),
    () => stableBrowse(liveBrowse(clock)),
  );
  const [phaseState, setPhaseState] = useState<{ key: string; open: Record<string, boolean> }>({
    key: browseKey,
    open: {},
  });
  const [pendingIntent, setPendingIntent] = useState<{ key: string; controlId: string | null } | null>(null);
  const openPhases = phaseState.key === browseKey ? phaseState.open : {};
  const pendingControlId = pendingIntent?.key === browseKey ? pendingIntent.controlId : null;
  const setOpenPhases = (next: Record<string, boolean> | ((current: Record<string, boolean>) => Record<string, boolean>)) => {
    setPhaseState((current) => {
      const open = current.key === browseKey ? current.open : {};
      return { key: browseKey, open: typeof next === "function" ? next(open) : next };
    });
  };

  const selectedId = browse.followLive
    ? focusId
    : clock?.detail.periods.some((period) => period.id === browse.selectedId)
      ? browse.selectedId
      : focusId;
  const selected =
    clock?.detail.periods.find((period) => period.id === selectedId) ??
    clock?.detail.periods.find((period) => period.id === focusId) ??
    null;
  const overviewPeriod = clock?.overview.periods.find((period) => period.id === selected?.id) ?? null;
  // In a gap the shared focus can preview a future meal. Only a current meal owns Now.
  const selectedIsLive = overviewPeriod?.isCurrent === true && overviewPeriod.id === focusId;
  const livePhaseId = selected?.phases.find((phase) => phase.state === "in_progress")?.id ?? null;
  const phaseOpen = (phaseId: string) => openPhases[phaseId] ?? phaseId === livePhaseId;

  const updateBrowse = (next: BrowseState) => {
    writeStored(browseKey, next);
  };

  useEffect(() => {
    if (view.showExecution) {
      lastExecutionBrowseKey = browseKey;
      return;
    }
    if (lastExecutionBrowseKey) {
      browseMemory.delete(lastExecutionBrowseKey);
      try {
        sessionStorage.removeItem(lastExecutionBrowseKey);
      } catch {
        /* storage denial still allows in-memory browsing */
      }
      lastExecutionBrowseKey = "";
    }
    clearScopeBrowse(view);
    notifyBrowse();
  }, [browseKey, view, view.showExecution]);

  useEffect(() => {
    if (!pendingControlId) return;
    if (focusExpectationControl(pendingControlId)) return;
    const root = document.getElementById("canonical-space-offline");
    if (!root) return;
    const observer = new MutationObserver(() => {
      if (focusExpectationControl(pendingControlId)) observer.disconnect();
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [pendingControlId]);

  const focusAction = (controlId: string | null) => {
    if (focusExpectationControl(controlId)) {
      setPendingIntent(null);
      return;
    }
    setPendingIntent({ key: browseKey, controlId });
    focusPreparationControl();
  };

  const jumpToNow = () => {
    updateBrowse({ selectedId: focusId, followLive: true, compact: false, fullShiftOpen: false });
    setOpenPhases({});
    onRequestRefresh?.();
  };

  const selectMeal = (periodId: string) => {
    if (selected?.id === periodId) {
      updateBrowse({ ...browse, selectedId: periodId, followLive: periodId === focusId && browse.followLive, compact: !browse.compact });
      return;
    }
    updateBrowse({ selectedId: periodId, followLive: false, compact: false, fullShiftOpen: browse.fullShiftOpen });
  };

  const groupsByPhase = (() => {
    const map = new Map<string, ClockDetailGroup[]>();
    const unphased: ClockDetailGroup[] = [];
    if (!selected) return { map, unphased };
    for (const phase of selected.phases) map.set(phase.id, []);
    for (const group of selected.groups) {
      const phase = phaseForGroup(selected.phases, group.atMs);
      if (phase) map.get(phase.id)!.push(group);
      else unphased.push(group);
    }
    return { map, unphased };
  })();

  const showUpNext = Boolean(
    view.upNext &&
      (view.upNext.sourceId !== view.next?.sourceId || view.upNext.ownerKind !== view.next?.ownerKind),
  );
  const roomLabel = view.next?.spaceName ?? view.locationSummary;
  const canAct = Boolean(view.currentAssignment && view.next?.actionLabel);

  return (
    <div className="employeeJobFlow">
      <header
        className="employeeJobFlowHead"
        data-testid={view.assignmentAvailability === "evaluated" ? "employee-runtime-assignment" : undefined}
      >
        <div>
          <h1>My job flow</h1>
          <p className="employeeJobFlowMeta">
            {[view.locationSummary, view.roleLabel, view.shiftWindowLabel].filter(Boolean).join(" · ")}
          </p>
        </div>
        {clock && view.showExecution ? (
          <button type="button" className="employeeJobFlowJump" onClick={jumpToNow}>
            Jump to now
          </button>
        ) : null}
      </header>

      {view.upcomingAssignment ? (
        <p className="employeeJobFlowMeta" data-testid="employee-runtime-upcoming">
          Upcoming: {view.upcomingAssignment.locationSummary ?? view.upcomingAssignment.roleLabel}
          {view.upcomingAssignment.startsAtLabel ? ` · ${view.upcomingAssignment.startsAtLabel}` : ""}
        </p>
      ) : null}

      {view.grain === "neighborhood" && view.assignedSpaces.length > 0 ? (
        <nav className="employeeJobFlowRooms" aria-label="Assigned rooms">
          {view.assignedSpaces.map((space) => (
            <Link key={space.spaceId} href={space.href}>
              {space.name}
              {space.attentionLabel ? ` · ${space.attentionLabel}` : ""}
            </Link>
          ))}
        </nav>
      ) : null}

      {view.showExecution ? (
        <div className="employeeJobFlowGrid">
          <section className="employeeJobFlowCard" aria-labelledby="employee-job-flow-timeline">
            <div className="employeeJobFlowHead">
              <h2 id="employee-job-flow-timeline">Today&apos;s timeline</h2>
              {clock && selected && selected.phases.length > 0 ? (
                <div className="employeeJobFlowTools">
                  <button
                    type="button"
                    className="employeeJobFlowGhost"
                    onClick={() =>
                      setOpenPhases(Object.fromEntries(selected.phases.map((phase) => [phase.id, true])))
                    }
                  >
                    Expand all
                  </button>
                  <button
                    type="button"
                    className="employeeJobFlowGhost"
                    onClick={() =>
                      setOpenPhases(Object.fromEntries(selected.phases.map((phase) => [phase.id, false])))
                    }
                  >
                    Fold all
                  </button>
                </div>
              ) : null}
            </div>
            {view.clockUnavailable ? (
              <p className="employeeJobFlowMeta">The day schedule could not be loaded. Assigned work remains listed below.</p>
            ) : null}
            {freshnessNote ? <p className="employeeJobFlowMeta">{freshnessNote}</p> : null}
            {clock && selected ? (
              <>
                <div className="employeeJobFlowStrip" role="group" aria-label="Day parts">
                  {clock.overview.strip.map((entry) => {
                    if (entry.kind === "gap") {
                      return <span key={entry.id} className="employeeJobFlowGap" title={entry.title} />;
                    }
                    const period = clock.overview.periods.find((row) => row.id === entry.id);
                    if (!period) return null;
                    return (
                      <button
                        key={period.id}
                        type="button"
                        className="employeeJobFlowMeal"
                        style={hue(period.paletteIndex)}
                        aria-pressed={selected.id === period.id}
                        onClick={() => selectMeal(period.id)}
                      >
                        <Ico name={period.icon} />
                        {period.label}
                        {period.isCurrent ? " · now" : ""}
                      </button>
                    );
                  })}
                </div>
                {!clock.overview.periods.some((period) => period.isCurrent) ? (
                  <p className="employeeJobFlowMeta">No period is live right now.</p>
                ) : null}
                <div className="employeeJobFlowBody">
                  <button
                    type="button"
                    className="employeeJobFlowArt"
                    style={hue(overviewPeriod?.paletteIndex ?? 1)}
                    onClick={() =>
                      updateBrowse({
                        ...browse,
                        selectedId: selected.id,
                        compact: !browse.compact,
                      })
                    }
                    aria-expanded={!browse.compact}
                  >
                    {overviewPeriod?.scene != null ? <Scene variant={overviewPeriod.scene} /> : <Ico name="sun" />}
                    <strong>{selected.label}</strong>
                    <span>{selected.windowLabel}</span>
                    <span>{overviewPeriod?.caption ?? view.operationLabel}</span>
                  </button>
                  <div>
                    {browse.compact ? (
                      <ol className="employeeJobFlowCompact">
                        {chronologicalRows(selected.groups, selectedIsLive ? clock.detail.nowMs : null).map((row) =>
                          row.kind === "now" ? (
                            <li key="now" className="employeeJobFlowNow">
                              <span>{clock.detail.nowLabel}</span>
                              <i aria-hidden="true" />
                            </li>
                          ) : (
                            <li key={row.group.id}>
                              <span>{row.group.timeLabel}</span>
                              <span>{row.group.name}</span>
                              <span>{employeeTag(row.group, clock.detail.nowMs)}</span>
                            </li>
                          ),
                        )}
                      </ol>
                    ) : selected.phases.length === 0 ? (
                      chronologicalRows(selected.groups, selectedIsLive ? clock.detail.nowMs : null).map((row) =>
                        row.kind === "now" ? (
                          <div key="now" className="employeeJobFlowNow">
                            <span>{clock.detail.nowLabel}</span>
                            <i aria-hidden="true" />
                          </div>
                        ) : (
                          <div key={row.group.id} className="employeeJobFlowRow">
                            <span>{row.group.timeLabel}</span>
                            <span>{row.group.name}</span>
                            <span>{employeeTag(row.group, clock.detail.nowMs)}</span>
                          </div>
                        ),
                      )
                    ) : (
                      <PhasedTimeline
                        selected={selected}
                        live={selectedIsLive}
                        nowMs={clock.detail.nowMs}
                        nowLabel={clock.detail.nowLabel}
                        phaseOpen={phaseOpen}
                        groupsByPhase={groupsByPhase.map}
                        unphased={groupsByPhase.unphased}
                        onToggle={(phaseId, open) =>
                          setOpenPhases((current) => ({ ...current, [phaseId]: !open }))
                        }
                        tag={(group) => employeeTag(group, clock.detail.nowMs)}
                      />
                    )}
                  </div>
                </div>
              </>
            ) : (
              <ul className="employeeJobFlowList">
                {view.fullShift.length === 0 ? (
                  <li>No Operating Rhythm is available for this assignment.</li>
                ) : (
                  view.fullShift.map((row) => (
                    <li key={`${row.ownerKind}:${row.sourceId}`}>
                      <span>
                        {row.timeLabel ? `${row.timeLabel} · ` : ""}
                        {row.label}
                      </span>
                      <span>{row.statusLabel}</span>
                    </li>
                  ))
                )}
              </ul>
            )}
          </section>

          <div className="employeeJobFlowSide">
            <section className="employeeJobFlowCard" data-testid="employee-runtime-next">
              <h2>{view.next?.label ?? "No current action"}</h2>
              {view.next?.statusLabel ? (
                <p className="employeeJobFlowStatus" aria-label="Progress">
                  {view.next.statusLabel}
                </p>
              ) : null}
              <p className="employeeJobFlowMeta">
                {[
                  view.next?.plannedTimeLabel ? `Planned ${view.next.plannedTimeLabel}` : null,
                  view.next?.revisedTimeLabel ? `Revised ${view.next.revisedTimeLabel}` : null,
                  roomLabel,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {canAct && view.next?.href && view.grain === "neighborhood" ? (
                <p>
                  <Link href={view.next.href} className="employeeJobFlowPrimary">
                    {view.next.actionLabel}
                  </Link>
                </p>
              ) : null}
              {canAct && view.grain === "space" && view.next?.actionLabel ? (
                <p>
                  {view.next.href?.startsWith("#") || view.next.controlId ? (
                    <button
                      type="button"
                      className="employeeJobFlowPrimary"
                      aria-controls={view.next.controlId ?? "canonical-space-offline"}
                      onClick={() => focusAction(view.next?.controlId ?? null)}
                    >
                      {view.next.actionLabel}
                    </button>
                  ) : view.next.href ? (
                    <Link href={view.next.href} className="employeeJobFlowPrimary">
                      {view.next.actionLabel}
                    </Link>
                  ) : null}
                </p>
              ) : null}
              {view.grain === "space" && canAct && !view.stale && !freshnessNote && view.next?.explanation ? (
                <RoomNextReason
                  key={`${view.assignmentId}:${view.spaceId}:${view.next.ownerKind}:${view.next.sourceId}:${view.next.explanation.observedMs}`}
                  {...view.next.explanation}
                />
              ) : null}
              {view.grain === "space" && canAct && view.next?.ownerKind === "OPERATING_RHYTHM_KEY_POINT" ? (
                <p className="employeeJobFlowMeta">
                  Confirm the actual time for this Key Point. Opening this card does not record the time.
                </p>
              ) : null}
            </section>

            {showUpNext && view.upNext ? (
              <section className="employeeJobFlowCard">
                <h2>Up next</h2>
                <p className="employeeJobFlowMeta">{view.upNext.timeLabel}</p>
                <p>
                  <strong>{view.upNext.label}</strong>
                  {view.upNext.spaceName && view.grain === "neighborhood" ? ` · ${view.upNext.spaceName}` : ""}
                </p>
                {view.upNext.href && view.grain === "neighborhood" ? (
                  <Link href={view.upNext.href} className="employeeJobFlowGhost">
                    Open
                  </Link>
                ) : view.upNext.controlId && view.grain === "space" ? (
                  <button
                    type="button"
                    className="employeeJobFlowGhost"
                    aria-controls={view.upNext.controlId}
                    onClick={() => focusAction(view.upNext?.controlId ?? null)}
                  >
                    Open
                  </button>
                ) : view.upNext.href ? (
                  <Link href={view.upNext.href} className="employeeJobFlowGhost">
                    Open
                  </Link>
                ) : null}
              </section>
            ) : null}
          </div>

          <section className="employeeJobFlowCard employeeJobFlowFull">
            <button
              type="button"
              className="employeeJobFlowHead"
              style={{ width: "100%", background: "transparent", border: 0, padding: 0 }}
              aria-expanded={browse.fullShiftOpen}
              onClick={() => updateBrowse({ ...browse, fullShiftOpen: !browse.fullShiftOpen })}
            >
              <h2>Full shift{view.shiftWindowLabel ? ` · ${view.shiftWindowLabel}` : ""}</h2>
              <span>{browse.fullShiftOpen ? "Hide" : "View schedule"}</span>
            </button>
            {browse.fullShiftOpen ? (
              <ul className="employeeJobFlowList">
                {view.fullShift.map((row) => (
                  <li key={`${row.ownerKind}:${row.sourceId}:full`}>
                    <span>
                      {row.timeLabel ? `${row.timeLabel} · ` : ""}
                      {row.label}
                      {row.spaceName && view.grain === "neighborhood" ? ` · ${row.spaceName}` : ""}
                    </span>
                    <span>{row.statusLabel}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>
      ) : null}

      {view.grain === "neighborhood" && view.showExecution ? (
        <section className="employeeJobFlowCard" data-testid="employee-runtime-spaces">
          <h2>Your assigned locations</h2>
          <ul className="employeeJobFlowList">
            {view.assignedSpaces.map((space) => (
              <li key={space.spaceId} data-testid="employee-runtime-space-row">
                <Link href={space.href}>
                  {space.name}
                  {space.operationLabel ? ` · ${space.operationLabel}` : ""}
                  {space.attentionLabel ? ` · ${space.attentionLabel}` : ""}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {view.evidenceGroups.length > 0 ? (
        <section className="employeeJobFlowCard" data-testid="employee-runtime-work-evidence">
          <h2>Records</h2>
          {view.evidenceGroups.map((group) => (
            <div key={group.id}>
              <h3>{group.title}</h3>
              <ul className="employeeJobFlowList">
                {group.items.map((item) => (
                  <li key={item.id} data-testid="employee-runtime-evidence-item">
                    <span>
                      {item.label}
                      {item.spaceName && view.grain === "neighborhood" ? ` · ${item.spaceName}` : ""}
                      {` · ${item.stateLabel}`}
                    </span>
                    {item.href && item.actionLabel ? (
                      <Link href={item.href} className="employeeJobFlowGhost">
                        {item.actionLabel}
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}

      {view.workOrders.length > 0 ? (
        <section className="employeeJobFlowCard">
          <h2>Work orders</h2>
          <ul className="employeeJobFlowList">
            {view.workOrders.map((item) => (
              <li key={item.id} data-testid="employee-runtime-work-order-item">
                <span>
                  {item.label}
                  {item.spaceName && view.grain === "neighborhood" ? ` · ${item.spaceName}` : ""}
                  {` · ${item.stateLabel}`}
                </span>
                {item.href && item.actionLabel ? (
                  <Link href={item.href} className="employeeJobFlowGhost">
                    {item.actionLabel}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {view.issues.length > 0 || view.exceptions.length > 0 || view.plantMessages.length > 0 ? (
        <section className="employeeJobFlowCard" data-testid="employee-runtime-issues">
          <h2>Operational notices</h2>
          {view.exceptions.map((row) => (
            <p key={row.id}>
              {row.label} · {row.stateLabel}
            </p>
          ))}
          {view.issues.map((row) => (
            <p key={row.issueId}>
              {row.summary} · {row.impactLabel}
            </p>
          ))}
          {view.plantMessages.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </section>
      ) : null}

      {extras}
    </div>
  );
}
