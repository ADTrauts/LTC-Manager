"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { isStaleSupervisorSelection } from "@/lib/dashboard/clock-pair-storage";
import type { ClockAttentionItem, ClockAttentionView } from "@/lib/dashboard/clock-attention";
import { clockDetailHasTargets, type DashboardClockDetail } from "@/lib/dashboard/clock-detail";
import {
  CLOCK_PALETTES,
  clockLivePeriodId,
  type ClockIconName,
  type ClockPeriod,
  type ClockRow,
  type ClockRowState,
  type DashboardClockOverview,
} from "@/lib/dashboard/clock-overview";

import { ClockDetailSurface } from "./clock-detail";
import { useClockPairExpansion } from "./clock-pair-shell";
import { Ico } from "./icons";
import { Scene } from "./scene";

export { ClockPairShell } from "./clock-pair-shell";

export type ClockTimelineActions = {
  onExpand?: () => void;
  onServeries?: () => void;
  onIllustration?: (periodId: string) => void;
  onSelectRow?: (row: { id: string; occurrenceKey: string | null; kind: ClockRow["kind"] }) => void;
};

export type ClockShiftStatus = {
  pace: string;
  paceTone: "late" | "attention" | "ok";
  staffingCaution?: string;
  firstOpen: string | null;
  planned: string | null;
};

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

function rowIcon(state: ClockRowState): ClockIconName {
  if (state === "done") return "tick";
  if (state === "delay") return "alert";
  if (state === "missing") return "help";
  if (state === "due") return "target";
  if (state === "active") return "active";
  return "clock";
}

const EMPTY_CLOCK: DashboardClockOverview = {
  departmentId: "",
  serviceDate: "",
  nowLabel: "",
  nowMs: 0,
  focusedPeriodId: "",
  returnLabel: "Now",
  periods: [],
  strip: [],
};

const periodListeners = new Set<() => void>();
const rememberedPeriods = new Map<string, string>();

function notifyPeriods() {
  for (const listener of periodListeners) listener();
}

export function forgetRememberedClockPeriods(keepKey: string | null) {
  let changed = false;
  for (const key of [...rememberedPeriods.keys()]) {
    if (isStaleSupervisorSelection(key, keepKey)) {
      rememberedPeriods.delete(key);
      changed = true;
    }
  }
  if (changed) notifyPeriods();
}

function useSelectedPeriod(clock: DashboardClockOverview, lockedPeriodId: string | undefined, storageKey: string | null) {
  const fallback = lockedPeriodId ?? clock.focusedPeriodId;
  const memoryKey = storageKey ?? `${clock.departmentId}:${clock.serviceDate}`;
  const liveId = clockLivePeriodId(clock);
  const selected = useSyncExternalStore(
    (listener) => {
      periodListeners.add(listener);
      return () => periodListeners.delete(listener);
    },
    () => {
      if (lockedPeriodId) return lockedPeriodId;
      let saved: string | null = null;
      try {
        if (storageKey) saved = window.sessionStorage.getItem(storageKey);
      } catch {
        // Use the in-memory selection.
      }
      if (saved && saved !== liveId && clock.periods.some((period) => period.id === saved)) return saved;
      const remembered = rememberedPeriods.get(memoryKey);
      if (remembered && remembered !== liveId && clock.periods.some((period) => period.id === remembered)) return remembered;
      return fallback;
    },
    () => fallback,
  );

  function followLive() {
    if (lockedPeriodId) return;
    try {
      if (storageKey) window.sessionStorage.removeItem(storageKey);
    } catch {
      // Storage is optional.
    }
    rememberedPeriods.delete(memoryKey);
    notifyPeriods();
  }

  function select(periodId: string) {
    if (lockedPeriodId || !clock.periods.some((period) => period.id === periodId)) return;
    if (periodId === liveId) {
      followLive();
      return;
    }
    try {
      if (storageKey) window.sessionStorage.setItem(storageKey, periodId);
    } catch {
      // Storage is optional.
    }
    rememberedPeriods.set(memoryKey, periodId);
    notifyPeriods();
  }

  return { selected, select, followLive, liveId };
}

export function ClockTimelineCard({
  clock,
  detail = null,
  state,
  message,
  size,
  rows,
  actions,
  lockedPeriodId,
  storageKey = null,
  onSelectPeriod,
  headerHref = null,
  title,
  cardId,
  shiftStatus = null,
}: {
  clock: DashboardClockOverview | null;
  detail?: DashboardClockDetail | null;
  state: string;
  message: string | null;
  size: string;
  rows: string;
  actions?: ClockTimelineActions;
  lockedPeriodId?: string;
  storageKey?: string | null;
  onSelectPeriod?: (periodId: string) => void;
  headerHref?: string | null;
  title?: string;
  cardId?: string;
  shiftStatus?: ClockShiftStatus | null;
}) {
  useLayoutEffect(() => {
    forgetRememberedClockPeriods(storageKey);
  }, [storageKey]);
  const selection = useSelectedPeriod(clock ?? EMPTY_CLOCK, lockedPeriodId, clock ? storageKey : null);
  const period = clock?.periods.find((item) => item.id === selection.selected) ?? clock?.periods.find((item) => item.id === clock.focusedPeriodId) ?? null;
  const showReturn = Boolean(clock && period && period.id !== selection.liveId);
  const expansion = useClockPairExpansion();
  const canDetail = Boolean(clock && clockDetailHasTargets(detail));
  const [detailMode, setDetailMode] = useState<"timeline" | "locations">("timeline");
  const [detailFocus, setDetailFocus] = useState<{ id: string; kind: ClockRow["kind"] } | null>(null);
  const [explicitRequest, setExplicitRequest] = useState(false);
  const expandButton = useRef<HTMLButtonElement | null>(null);
  const priorScroll = useRef(0);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (expansion?.expanded || !restoreFocus.current) return;
    restoreFocus.current = false;
    expandButton.current?.focus();
  }, [expansion?.expanded]);

  useEffect(() => {
    if (expansion?.expanded && !canDetail) expansion.setExpanded(false);
  }, [canDetail, expansion]);

  function choose(periodId: string) {
    selection.select(periodId);
    onSelectPeriod?.(periodId);
  }

  function openDetail(mode: "timeline" | "locations", focus: { id: string; kind: ClockRow["kind"] } | null = null) {
    priorScroll.current = window.scrollY;
    setDetailFocus(focus);
    setDetailMode(mode);
    setExplicitRequest(true);
    expansion?.setExpanded(true);
  }

  function closeDetail() {
    restoreFocus.current = true;
    setDetailFocus(null);
    setExplicitRequest(false);
    expansion?.setExpanded(false);
    window.scrollTo(0, priorScroll.current);
  }

  const showServeries = canDetail || Boolean(actions?.onServeries);
  const showExpand = canDetail || Boolean(actions?.onExpand);
  const onServeries = canDetail ? () => openDetail("locations") : actions?.onServeries;
  const onExpand = canDetail ? () => openDetail("timeline") : actions?.onExpand;
  const onIllustration = canDetail
    ? (periodId: string) => {
        choose(periodId);
        openDetail("timeline");
      }
    : actions?.onIllustration;
  const onSelectRow = canDetail
    ? (row: { id: string; occurrenceKey: string | null; kind: ClockRow["kind"] }) => {
        openDetail("timeline", { id: row.id, kind: row.kind });
      }
    : actions?.onSelectRow;

  if (canDetail && clock && detail && expansion?.expanded) {
    return (
      <ClockDetailSurface
        clock={clock}
        detail={detail}
        periodId={period?.id ?? clock.focusedPeriodId}
        storageKey={storageKey}
        initialMode={detailMode}
        initialFocus={detailFocus}
        explicitRequest={explicitRequest}
        onSelectPeriod={choose}
        onClose={closeDetail}
        onFocusConsumed={() => setDetailFocus(null)}
        title={title}
        staffingCaution={shiftStatus?.staffingCaution}
      />
    );
  }

  const cardTitle = title ?? "Today's timeline";
  return (
    <article
      className="dashCard"
      aria-label={cardTitle}
      data-testid={`dashboard-card-${cardId ?? "timeline"}`}
      data-state={state}
      data-size={size}
      data-rows={rows}
      data-clock={clock ? "overview" : "fallback"}
    >
      <div className="blockTop">
        <CardTitle href={headerHref}>{cardTitle}</CardTitle>
        <div className="push" />
        {showReturn && clock ? (
          <button type="button" className="text backNow" data-intent="now" onClick={() => choose(selection.liveId)}>
            {clock.returnLabel}
          </button>
        ) : null}
        {showServeries ? (
          <button type="button" className="text serv" data-intent="serveries" onClick={onServeries}>
            <Ico name="building" />
            Serveries
          </button>
        ) : null}
        {showExpand ? (
          <button ref={expandButton} type="button" className="button widen" data-intent="expand" onClick={onExpand}>
            <Ico name="expand" />
            Expand
          </button>
        ) : null}
      </div>
      {clock && period ? (
        <>
          <div className="miniStrip" role="group" aria-label="Day parts">
            {clock.strip.map((entry) => {
              if (entry.kind === "gap") return <div key={entry.id} className="timegap" title={entry.title} />;
              const item = clock.periods.find((candidate) => candidate.id === entry.id);
              if (!item) return null;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="miniJump"
                  data-intent="period"
                  data-period={item.id}
                  style={hue(item.paletteIndex, item.durationMinutes)}
                  aria-pressed={item.id === period.id}
                  title={`${item.label} · ${item.windowLabel}`}
                  onClick={() => choose(item.id)}
                >
                  <Ico name={item.icon} />
                  {item.label}
                  {item.isCurrent ? <span className="nowDot" /> : item.allKeysComplete ? <Ico name="check" /> : null}
                  {item.progress !== null ? <i style={{ width: `${item.progress * 100}%` }} /> : null}
                </button>
              );
            })}
          </div>
          <div className="miniBody" style={hue(period.paletteIndex)}>
            <PeriodArt period={period} onIllustration={onIllustration} />
            <div className={period.rows.length === 0 ? "miniRail empty" : "miniRail"}>
              <Rail clock={clock} period={period} onSelectRow={onSelectRow} />
            </div>
          </div>
        </>
      ) : (
        <div className="fallback">
          <p>{message ?? "Today's rhythm is unavailable."}</p>
        </div>
      )}
      {clock && shiftStatus ? (
        <div className="ritem">
          <span>
            Operating Rhythm <b data-tone={shiftStatus.paceTone}>{shiftStatus.pace}</b>
          </span>
          {shiftStatus.staffingCaution ? <span><b data-tone="attention">{shiftStatus.staffingCaution}</b></span> : null}
          {shiftStatus.firstOpen ? (
            <span>
              First open <strong>{shiftStatus.firstOpen}</strong>
              {shiftStatus.planned ? ` · planned ${shiftStatus.planned}` : ""}
            </span>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function PeriodArt({
  period,
  onIllustration,
}: {
  period: ClockPeriod;
  onIllustration?: (periodId: string) => void;
}) {
  const body = (
    <>
      {period.scene === null ? null : <Scene variant={period.scene} />}
      <span className="sky">
        <Ico name={period.icon} />
      </span>
      <strong>{period.label}</strong>
      <small>{period.windowLabel}</small>
      <span className="stageState">
        {period.captionLive ? <Ico name="active" /> : null}
        {period.caption}
      </span>
    </>
  );
  if (!onIllustration) return <div className="miniPart" style={hue(period.paletteIndex)}>{body}</div>;
  return (
    <button
      type="button"
      className="miniPart"
      data-intent="illustration"
      data-period={period.id}
      style={hue(period.paletteIndex)}
      title={`See the detailed timeline for ${period.label}`}
      onClick={() => onIllustration(period.id)}
    >
      {body}
    </button>
  );
}

function Rail({
  clock,
  period,
  onSelectRow,
}: {
  clock: DashboardClockOverview;
  period: ClockPeriod;
  onSelectRow?: ClockTimelineActions["onSelectRow"];
}) {
  if (period.rows.length === 0) {
    return <p className="emptyPart">No Key Points in this part.</p>;
  }
  const pieces: ReactNode[] = [];
  let placedNow = false;
  const marker = period.isCurrent ? (
    <div key="now" className="nowLine">
      <time>{clock.nowLabel}</time>
      <span />
      <b>Now</b>
    </div>
  ) : null;
  period.rows.forEach((row) => {
    if (marker && !placedNow && row.atMs > clock.nowMs) {
      pieces.push(marker);
      placedNow = true;
    }
    pieces.push(<TimeRow key={row.id} row={row} onSelectRow={onSelectRow} />);
  });
  if (marker && !placedNow) pieces.push(marker);
  return pieces;
}

function TimeRow({ row, onSelectRow }: { row: ClockRow; onSelectRow?: ClockTimelineActions["onSelectRow"] }) {
  const body = (
    <>
      <time>{row.timeLabel}</time>
      <span className={`timeBullet ${row.state}`}>
        <Ico name={rowIcon(row.state)} />
      </span>
      <b>{row.name}</b>
      <span className={`fraction ${row.state}`}>{row.fraction}</span>
      {onSelectRow && row.selectable !== false ? <Ico name="right" /> : null}
    </>
  );
  if (!onSelectRow || row.selectable === false) return <div className="timeRow">{body}</div>;
  return (
    <button
      type="button"
      className="timeRow"
      data-intent="row"
      data-row={row.id}
      data-kind={row.kind}
      onClick={() => onSelectRow({ id: row.id, occurrenceKey: row.occurrenceKey, kind: row.kind })}
    >
      {body}
    </button>
  );
}

function CardTitle({ href, children }: { href?: string | null; children: string }) {
  if (!href) return <h2>{children}</h2>;
  return (
    <h2>
      <Link href={href} className="cardLink">
        {children}
      </Link>
    </h2>
  );
}

export function ClockAttentionCard({
  view,
  size,
  rows,
  headerHref = null,
}: {
  view: ClockAttentionView;
  size: string;
  rows: string;
  headerHref?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const shown = view.items.slice(0, 3);
  const hidden = view.items.length - shown.length;
  const dialogItems = [...view.items, ...view.warnings];
  function bindDialog(node: HTMLDialogElement | null) {
    dialogRef.current = node;
    if (node && !node.open) node.showModal();
  }

  useEffect(() => {
    if (!open) return;
    const previous = opener.current;
    closeButton.current?.focus();
    return () => {
      previous?.focus();
    };
  }, [open]);

  function openList(source: HTMLButtonElement) {
    opener.current = source;
    setOpen(true);
  }

  function closeList() {
    setOpen(false);
  }

  const dialog =
    open && typeof document !== "undefined"
      ? createPortal(
          <dialog
            ref={bindDialog}
            className="clockSheet"
            aria-labelledby="clock-attention-title"
            onCancel={(event) => {
              event.preventDefault();
              closeList();
            }}
          >
            <div className="dialogHead">
              <div>
                <h2 id="clock-attention-title">Needs attention</h2>
              </div>
              <button ref={closeButton} type="button" className="icon" aria-label="Close" onClick={closeList}>
                <Ico name="x" />
              </button>
            </div>
            <div className="inside">
              <div className="actionRows">
                {dialogItems.map((item) => (
                  <AttentionRow key={item.id} item={item} />
                ))}
              </div>
            </div>
          </dialog>,
          document.body,
        )
      : null;

  return (
    <article
      className="dashCard attention"
      aria-label="Needs attention"
      data-testid="dashboard-card-attention"
      data-state={view.state === "not_configured" ? "not_configured" : view.state}
      data-size={size}
      data-rows={rows}
    >
      <div className="blockTop">
        <CardTitle href={headerHref}>Needs attention</CardTitle>
        {view.state === "ready" && view.total > 0 ? <span className="count">{view.total}</span> : null}
        <div className="push" />
        {view.items.length > 0 ? (
          <button type="button" className="text actLink" data-intent="view-all" onClick={(event) => openList(event.currentTarget)}>
            View all
          </button>
        ) : null}
      </div>
      {view.state === "ready" ? (
        <>
          <div className="actionRows">
            {shown.map((item) => (
              <AttentionRow key={item.id} item={item} />
            ))}
            {view.warnings.map((item) => (
              <AttentionRow key={item.id} item={item} />
            ))}
          </div>
          {hidden > 0 ? (
            <button type="button" className="text actLink seeall" data-intent="view-all" onClick={(event) => openList(event.currentTarget)}>
              {hidden} more to review
            </button>
          ) : null}
        </>
      ) : (
        <div className="fallback">
          <p>{view.message}</p>
        </div>
      )}
      {dialog}
    </article>
  );
}

function AttentionRow({ item }: { item: ClockAttentionItem }) {
  const body = (
    <>
      <span className={`alico ${item.tone}`}>
        <Ico name={item.icon} />
      </span>
      <span>
        <strong>{item.title}</strong>
        {item.detail ? <small>{item.detail}</small> : null}
        {item.note ? <em>{item.note}</em> : null}
      </span>
      {item.href ? <Ico name="right" /> : null}
    </>
  );
  if (!item.href) return <div className="alrow">{body}</div>;
  return (
    <Link className="alrow" href={item.href}>
      {body}
    </Link>
  );
}
