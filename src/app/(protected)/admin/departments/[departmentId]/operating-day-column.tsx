"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from "react";

import {
  CycleScene,
  ClockIcon,
  CycleIcon,
  DiamondIcon,
  GripIcon,
  ListIcon,
  PencilIcon,
  PeriodGlyph,
  PhaseIcon,
  TimelineIcon,
  toneFromLabel,
  toneStyle,
  type DayTone,
} from "@/app/(protected)/admin/departments/[departmentId]/operating-day-artwork";
import { OPERATING_DAY_COLUMN_CSS } from "@/app/(protected)/admin/departments/[departmentId]/operating-day-column-styles";
import { formatCycleClock } from "@/lib/operational-cycles/cycle-display";
import {
  buildDayDisplayMap,
  formatDurationMinutes,
  localFromMinutes,
  assignOverlapSlots,
  laneTrackAt,
  movePeriodMinutes,
  movePointMinute,
  occupiedChildTracks,
  OVERLAP_KEY_RAIL_PX,
  planDayLanes,
  placeOperatingDay,
  resizePeriodMinutes,
  weekdayFromServiceDateKey,
  type DayColumnInput,
  type DayDisplayMap,
  type DayLanePlan,
  type PlacedDaySegment,
} from "@/lib/operational-cycles/day-column-layout";

const WEEKDAYS = [
  { day: 0, label: "Sun", name: "Sunday" },
  { day: 1, label: "Mon", name: "Monday" },
  { day: 2, label: "Tue", name: "Tuesday" },
  { day: 3, label: "Wed", name: "Wednesday" },
  { day: 4, label: "Thu", name: "Thursday" },
  { day: 5, label: "Fri", name: "Friday" },
  { day: 6, label: "Sat", name: "Saturday" },
] as const;

type DragMode = "move" | "start" | "end";

type DragState = {
  id: string;
  pointerId: number;
  originY: number;
  mode: DragMode;
  start: number;
  end: number | null;
  changed: boolean;
  signature: string;
};

type PreviewMap = Record<string, { start: number; end: number | null }>;

type KeyboardMove = {
  id: string;
  mode: DragMode;
  start: number;
  end: number | null;
};

export function OperatingDayColumn({
  inputs,
  todayKey,
  selectedId,
  onSelect,
  onCommit,
  onWeekdayChange,
}: {
  inputs: readonly DayColumnInput[];
  todayKey: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCommit: (
    segment: PlacedDaySegment,
    startLocal: string,
    endLocal: string | null,
  ) => Promise<{ ok: boolean; message: string }>;
  onWeekdayChange?: (weekday: number) => void;
}) {
  const [weekday, setWeekday] = useState(() => weekdayFromServiceDateKey(todayKey));
  const [preview, setPreview] = useState<PreviewMap>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [view, setView] = useState<"timeline" | "list">("timeline");
  const [narrow, setNarrow] = useState(false);
  const [keyboard, setKeyboard] = useState<KeyboardMove | null>(null);
  const [dragLabel, setDragLabel] = useState<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const commitLock = useRef(false);
  const signature = inputs
    .map((input) => `${input.id}:${input.startLocal}:${input.endLocal ?? ""}:${input.editable ? 1 : 0}:${input.detail ?? ""}`)
    .join("|");
  const [previewSignature, setPreviewSignature] = useState(signature);
  if (signature !== previewSignature) {
    setPreviewSignature(signature);
    setPreview({});
    setKeyboard(null);
    setDragLabel(null);
    dragRef.current = null;
  }
  const activePreview = useMemo(
    () => (signature === previewSignature ? preview : {}),
    [signature, previewSignature, preview],
  );
  const previewRef = useRef(activePreview);
  const displayedRef = useRef<typeof displayed>(null);
  const finishDragRef = useRef<(event: { pointerId: number }, segment: PlacedDaySegment) => Promise<void>>(async () => {});
  const updateDragRef = useRef<(event: { pointerId: number; clientY: number }) => void>(() => {});

  useEffect(() => {
    previewRef.current = activePreview;
  }, [activePreview]);

  useEffect(() => {
    const node = boardRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? node.clientWidth;
      setNarrow(width > 0 && width < 660);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    function onMove(event: globalThis.PointerEvent) {
      if (!dragRef.current) return;
      updateDragRef.current(event);
    }
    function onUp(event: globalThis.PointerEvent) {
      const drag = dragRef.current;
      const current = displayedRef.current;
      if (!drag || !current || drag.pointerId !== event.pointerId) return;
      const segment = current.segments.find((item) => item.id === drag.id);
      if (!segment) return;
      void finishDragRef.current({ pointerId: drag.pointerId }, segment);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const layout = placeOperatingDay(inputs, weekday);
  const displayed = layout
    ? {
        ...layout,
        segments: layout.segments.map((segment) => {
          const next = activePreview[segment.id] ?? (keyboard?.id === segment.id ? keyboard : null);
          if (!next) return segment;
          const startMinute = next.start;
          const endMinute = segment.kind === "keypoint" ? null : next.end;
          const top = ((startMinute - layout.origin) / layout.span) * 100;
          const height = endMinute == null ? 0 : ((endMinute - startMinute) / layout.span) * 100;
          return { ...segment, startMinute, endMinute, top, height };
        }),
      }
    : null;
  const displayMap = displayed ? buildDayDisplayMap(displayed) : null;
  displayedRef.current = displayed;
  const [userView, setUserView] = useState(false);
  const mode = !userView && narrow ? "list" : view;
  useEffect(() => {
    dragRef.current = null;
    previewRef.current = {};
    setPreview({});
    setKeyboard(null);
    setDragLabel(null);
  }, [mode]);
  const cycles = displayed?.segments.filter((segment) => segment.kind === "cycle") ?? [];
  const phases = displayed?.segments.filter((segment) => segment.kind === "phase") ?? [];
  const points = displayed?.segments.filter((segment) => segment.kind === "keypoint") ?? [];

  function parentBounds(segment: PlacedDaySegment) {
    if (!displayed || !segment.parentId) return { parentStart: null, parentEnd: null };
    const parent = displayed.segments.find((item) => item.id === segment.parentId);
    if (!parent || parent.endMinute == null) return { parentStart: null, parentEnd: null };
    return { parentStart: parent.startMinute, parentEnd: parent.endMinute };
  }

  function minuteAt(clientY: number, originY?: number, originMinute?: number): number | null {
    const rect = sheetRef.current?.getBoundingClientRect();
    if (rect && displayMap && rect.height > 0) {
      return displayMap.minuteAt(clientY - rect.top - 16);
    }
    if (originY != null && originMinute != null) {
      return originMinute + Math.round((clientY - originY) / 12) * 5;
    }
    return null;
  }

  function applyPreview(segment: PlacedDaySegment, start: number, end: number | null) {
    const value = { start, end };
    previewRef.current = { ...previewRef.current, [segment.id]: value };
    setPreview(previewRef.current);
    const range =
      end == null
        ? formatCycleClock(localFromMinutes(start))
        : `${formatCycleClock(localFromMinutes(start))} – ${formatCycleClock(localFromMinutes(end))}`;
    setDragLabel(`${segment.label} · ${range}`);
  }

  function clearPending() {
    dragRef.current = null;
    previewRef.current = {};
    setPreview({});
    setKeyboard(null);
    setDragLabel(null);
  }

  function beginDrag(event: PointerEvent<HTMLElement>, segment: PlacedDaySegment, dragMode: DragMode) {
    if (saving) return;
    if (event.button !== 0) return;
    if (event.isPrimary === false) return;
    event.stopPropagation();
    if (!segment.editable) {
      onSelect(segment.id);
      return;
    }
    if (dragRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      id: segment.id,
      pointerId: event.pointerId,
      originY: event.clientY,
      mode: dragMode,
      start: segment.startMinute,
      end: segment.endMinute,
      changed: false,
      signature,
    };
    setMessage(null);
    setKeyboard(null);
    setPreview({});
    setDragLabel(null);
  }

  function updateDrag(event: PointerEvent<HTMLElement> | { pointerId: number; clientY: number }) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !displayed) return;
    if (drag.signature !== signature) {
      cancelDrag();
      return;
    }
    if (Math.abs(event.clientY - drag.originY) < 4) {
      if (drag.changed) {
        drag.changed = false;
        setPreview((current) => {
          const rest = { ...current };
          delete rest[drag.id];
          return rest;
        });
        setDragLabel(null);
      }
      return;
    }
    const segment = displayed.segments.find((item) => item.id === drag.id);
    const minute = minuteAt(event.clientY, drag.originY, drag.start);
    if (!segment || minute == null) return;
    if (!segment.editable) {
      cancelDrag();
      return;
    }
    const bounds = parentBounds(segment);
    drag.changed = true;
    const anchor = minuteAt(drag.originY, drag.originY, drag.start) ?? segment.startMinute;
    if (segment.kind === "keypoint") {
      applyPreview(segment, movePointMinute({ minute: drag.start + (minute - anchor), ...bounds }), null);
      return;
    }
    if (drag.end == null) return;
    const next =
      drag.mode === "move"
        ? movePeriodMinutes({ start: drag.start, end: drag.end, delta: minute - anchor, ...bounds })
        : resizePeriodMinutes({
            start: drag.start,
            end: drag.end,
            edge: drag.mode,
            minute,
            ...bounds,
          });
    applyPreview(segment, next.start, next.end);
  }
  updateDragRef.current = updateDrag;

  async function commitPreview(segment: PlacedDaySegment, next: { start: number; end: number | null }) {
    if (commitLock.current) return;
    const startLocal = localFromMinutes(next.start);
    const endLocal = next.end == null ? null : localFromMinutes(next.end);
    const bounds = parentBounds(segment);
    if (segment.kind === "keypoint" && bounds.parentEnd != null && next.start >= bounds.parentEnd) {
      setMessage("A Key Point must stay inside its Operational Cycle and cannot sit on the end time.");
      setPreview((current) => {
        const rest = { ...current };
        delete rest[segment.id];
        return rest;
      });
      setKeyboard(null);
      setDragLabel(null);
      return;
    }
    if (segment.kind === "cycle" && next.start >= 24 * 60) {
      setMessage("This period cannot wrap onto the same weekday. Keep the start on this service day.");
      setPreview((current) => {
        const rest = { ...current };
        delete rest[segment.id];
        return rest;
      });
      setKeyboard(null);
      setDragLabel(null);
      return;
    }
    if (startLocal === segment.startLocal && (endLocal ?? "") === (segment.endLocal ?? "")) {
      setPreview((current) => {
        const rest = { ...current };
        delete rest[segment.id];
        return rest;
      });
      setKeyboard(null);
      setDragLabel(null);
      return;
    }
    commitLock.current = true;
    setSaving(true);
    try {
      const result = await onCommit({ ...segment, startMinute: next.start, endMinute: next.end }, startLocal, endLocal);
      setMessage(result.ok ? result.message || "Draft times saved. Run is unchanged." : result.message);
      if (!result.ok) {
        setPreview((current) => {
          const rest = { ...current };
          delete rest[segment.id];
          return rest;
        });
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The draft times could not be saved.");
      setPreview((current) => {
        const rest = { ...current };
        delete rest[segment.id];
        return rest;
      });
    } finally {
      setSaving(false);
      setKeyboard(null);
      setDragLabel(null);
      commitLock.current = false;
    }
  }

  async function finishDrag(event: PointerEvent<HTMLElement> | { pointerId: number }, segment: PlacedDaySegment) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (!drag.changed) {
      setDragLabel(null);
      return;
    }
    const next = previewRef.current[drag.id];
    if (!next) return;
    const original = layout?.segments.find((item) => item.id === drag.id);
    if (!original || !original.editable || original.id !== segment.id) {
      clearPending();
      return;
    }
    await commitPreview(original, next);
  }
  finishDragRef.current = finishDrag;

  function cancelDrag() {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragLabel(null);
    if (!drag) return;
    setPreview((current) => {
      const rest = { ...current };
      delete rest[drag.id];
      return rest;
    });
  }

  function selectItem(id: string) {
    if (keyboard?.id !== id || dragRef.current) clearPending();
    onSelect(id);
  }

  function nudgeKeyboard(segment: PlacedDaySegment, mode: DragMode, direction: number) {
    if (!segment.editable || saving) return;
    if (keyboard && keyboard.id !== segment.id) {
      previewRef.current = {};
      setPreview({});
    }
    const current = keyboard?.id === segment.id ? keyboard : { id: segment.id, mode, start: segment.startMinute, end: segment.endMinute };
    const bounds = parentBounds(segment);
    if (segment.kind === "keypoint") {
      const start = movePointMinute({ minute: current.start + direction * 5, ...bounds });
      setKeyboard({ id: segment.id, mode: "move", start, end: null });
      applyPreview(segment, start, null);
      return;
    }
    if (current.end == null) return;
    const next =
      mode === "move"
        ? movePeriodMinutes({ start: current.start, end: current.end, delta: direction * 5, ...bounds })
        : resizePeriodMinutes({
            start: current.start,
            end: current.end,
            edge: mode,
            minute: (mode === "start" ? current.start : current.end) + direction * 5,
            ...bounds,
          });
    setKeyboard({ id: segment.id, mode, start: next.start, end: next.end });
    applyPreview(segment, next.start, next.end);
  }

  function onHandleKey(event: KeyboardEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragMode) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelDrag();
      setKeyboard(null);
      setDragLabel(null);
      previewRef.current = {};
      setPreview({});
      return;
    }
    if (event.key === "Enter" && keyboard?.id === segment.id) {
      event.preventDefault();
      const original = layout?.segments.find((item) => item.id === segment.id);
      if (!original?.editable) {
        clearPending();
        return;
      }
      void commitPreview(original, { start: keyboard.start, end: keyboard.end });
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      nudgeKeyboard(segment, mode, event.key === "ArrowUp" ? -1 : 1);
    }
  }

  function changeWeekday(day: number) {
    setWeekday(day);
    setKeyboard(null);
    setPreview({});
    setDragLabel(null);
    setMessage(null);
    dragRef.current = null;
    onWeekdayChange?.(day);
  }

  const cycleCount = cycles.length;
  const phaseCount = phases.length;
  const pointCount = points.length;

  return (
    <div
      className={`od-root${cycles.some((cycle) => cycle.laneCount > 1) ? " od-overlap" : ""}`}
      data-testid="operating-day-column"
      ref={boardRef}
    >
      <style>{OPERATING_DAY_COLUMN_CSS}</style>
      <div className="od-toolbar">
        <div className="od-days" role="group" aria-label="Weekday">
          {WEEKDAYS.map((day) => (
            <button
              key={day.day}
              type="button"
              aria-pressed={weekday === day.day}
              aria-label={day.name}
              onClick={() => changeWeekday(day.day)}
            >
              {day.label}
            </button>
          ))}
        </div>
        <div className="od-modes" role="group" aria-label="View">
          <button type="button" aria-pressed={mode === "timeline"} aria-label="Timeline view" onClick={() => { clearPending(); setUserView(true); setView("timeline"); }}>
            <TimelineIcon />
            Timeline
          </button>
          <button type="button" aria-pressed={mode === "list"} aria-label="List view" onClick={() => { clearPending(); setUserView(true); setView("list"); }}>
            <ListIcon />
            List
          </button>
        </div>
      </div>
      <p className="od-hint">
        Drag the grip to move, pull the top or bottom edge to resize, or select an item to edit. Arrow keys preview a
        five-minute change; Enter saves the draft and Escape cancels.
      </p>
      {displayed && displayMap ? (
        <>
          <Overview cycles={cycles} layoutEnd={displayed.origin + displayed.span} origin={displayed.origin} />
          {mode === "timeline" ? (
            <div className="od-scroll">
              <div className="od-cols" style={laneGridStyle(planDayLanes(cycles, phases, phaseSlotMap(phases)), phases, points)}>
                <div className="od-clock od-clock-gutter">
                  <ClockIcon />
                  Time
                </div>
                <div>
                  <CycleIcon />
                  Operational Cycles
                </div>
                <div>
                  <PhaseIcon />
                  Phases
                </div>
                <div>
                  <DiamondIcon />
                  Key Points
                </div>
              </div>
              <div className="od-board">
                <TimelineSheet
                  displayMap={displayMap}
                  cycles={cycles}
                  phases={phases}
                  points={points}
                  selectedId={selectedId}
                  sheetRef={sheetRef}
                  onSelect={selectItem}
                  onBeginDrag={beginDrag}
                  onDrag={updateDrag}
                  onFinish={finishDrag}
                  onCancel={cancelDrag}
                  onHandleKey={onHandleKey}
                />
              </div>
            </div>
          ) : (
            <ListSheet
              cycles={cycles}
              phases={phases}
              points={points}
              selectedId={selectedId}
              onSelect={selectItem}
              onBeginDrag={beginDrag}
              onDrag={updateDrag}
              onFinish={finishDrag}
              onCancel={cancelDrag}
              onHandleKey={onHandleKey}
            />
          )}
          <p className="od-status ok">
            {WEEKDAYS[weekday]?.name} · {cycleCount} Operational Cycle{cycleCount === 1 ? "" : "s"} · {phaseCount} Phase
            {phaseCount === 1 ? "" : "s"} · {pointCount} Key Point{pointCount === 1 ? "" : "s"}
          </p>
        </>
      ) : (
        <p className="od-empty">Nothing is scheduled on this day.</p>
      )}
      {dragLabel ? <p className="od-status ok">{dragLabel}</p> : null}
      {message ? <p className={`od-status ${message.toLowerCase().includes("saved") ? "ok" : "warn"}`}>{message}</p> : null}
      {saving ? <p className="od-status ok">Saving draft times. Run stays unchanged.</p> : null}
    </div>
  );
}

function occupiedUnion(cycles: PlacedDaySegment[]): Array<{ start: number; end: number }> {
  const intervals = [...cycles]
    .map((cycle) => ({ start: cycle.startMinute, end: cycle.endMinute ?? cycle.startMinute }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of intervals) {
    const last = merged[merged.length - 1];
    if (!last || interval.start > last.end) merged.push({ ...interval });
    else last.end = Math.max(last.end, interval.end);
  }
  return merged;
}

function Overview({
  cycles,
  origin,
  layoutEnd,
}: {
  cycles: PlacedDaySegment[];
  origin: number;
  layoutEnd: number;
}) {
  const ordered = [...cycles].sort((a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id));
  const covered = occupiedUnion(cycles);
  const items: Array<{ cycle?: PlacedDaySegment; start: number; end: number }> = [];
  let gapIndex = 0;
  let cursor = origin;
  const pushGap = (end: number) => {
    if (end - cursor >= 1) items.push({ start: cursor, end });
    cursor = Math.max(cursor, end);
  };
  for (const cycle of ordered) {
    const block = covered[gapIndex];
    if (block && cycle.startMinute >= block.start && cursor < block.start) pushGap(block.start);
    items.push({ cycle, start: cycle.startMinute, end: cycle.endMinute ?? cycle.startMinute });
    if (block && (cycle.endMinute ?? cycle.startMinute) >= block.end) {
      cursor = Math.max(cursor, block.end);
      gapIndex += 1;
    }
  }
  void layoutEnd;
  return (
    <nav className="od-overview" aria-label="Jump to an Operational Cycle">
      {items.map((item) => {
        const span = Math.max(item.end - item.start, 1);
        if (!item.cycle) {
          return (
            <div key={`gap-${item.start}`} className="od-gap" style={{ flex: span }}>
              {formatDurationMinutes(item.end - item.start)} open
            </div>
          );
        }
        const tone = toneFromLabel(item.cycle.label, item.cycle.mealType);
        return (
          <button
            key={item.cycle.id}
            type="button"
            className="od-jump"
            style={{ ...toneStyle(tone), flex: span }}
            aria-label={`Select ${item.cycle.label}`}
            onClick={() => {
              document.querySelector<HTMLElement>(`[data-item="${item.cycle!.id}"] .od-hit`)?.click();
            }}
          >
            <PeriodGlyph tone={tone} />
            <span>{item.cycle.label}</span>
            <small>
              {formatCycleClock(localFromMinutes(item.cycle.startMinute))} –{" "}
              {formatCycleClock(localFromMinutes(item.cycle.endMinute ?? item.cycle.startMinute))}
            </small>
          </button>
        );
      })}
    </nav>
  );
}

function TimelineSheet({
  displayMap,
  cycles,
  phases,
  points,
  selectedId,
  sheetRef,
  onSelect,
  onBeginDrag,
  onDrag,
  onFinish,
  onCancel,
  onHandleKey,
}: {
  displayMap: DayDisplayMap;
  cycles: PlacedDaySegment[];
  phases: PlacedDaySegment[];
  points: PlacedDaySegment[];
  selectedId: string | null;
  sheetRef: RefObject<HTMLDivElement | null>;
  onSelect: (id: string) => void;
  onBeginDrag: (event: PointerEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragMode) => void;
  onDrag: (event: PointerEvent<HTMLElement>) => void;
  onFinish: (event: PointerEvent<HTMLElement>, segment: PlacedDaySegment) => void;
  onCancel: () => void;
  onHandleKey: (event: KeyboardEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragMode) => void;
}) {
  const ticks: Array<{ minute: number; label: boolean }> = [];
  const first = Math.ceil(displayMap.origin / 30) * 30;
  ticks.push({ minute: displayMap.origin, label: true });
  for (let minute = first; minute < displayMap.end; minute += 30) {
    if (minute !== displayMap.origin) ticks.push({ minute, label: minute % 60 === 0 });
  }
  if (displayMap.end !== displayMap.origin) ticks.push({ minute: displayMap.end, label: true });
  const labeled = ticks.filter((tick) => tick.label);
  for (const tick of labeled) {
    if (tick.minute === displayMap.origin || tick.minute === displayMap.end) continue;
    const y = displayMap.y(tick.minute);
    if (Math.abs(y - displayMap.y(displayMap.origin)) < 13 || Math.abs(displayMap.y(displayMap.end) - y) < 13) {
      tick.label = false;
    }
  }
  const placedPoints = placeKeyCards(points, displayMap, cycles);
  const phaseSlots = phaseSlotMap(phases);
  const lanes = planDayLanes(cycles, phases, phaseSlots);
  const phaseTracks = occupiedChildTracks(lanes, phases);
  const pointTracks = occupiedChildTracks(lanes, points);

  return (
    <div
      ref={sheetRef}
      className="od-sheet"
      data-display={JSON.stringify({
        origin: displayMap.origin,
        end: displayMap.end,
        pieces: displayMap.pieces,
      })}
      style={{
        height: displayMap.height + 36,
        ...laneGridStyle(lanes, phases, points),
      }}
      role="group"
      aria-label="Operating day"
      onPointerCancel={onCancel}
    >
      {ticks.map((tick) => (
        <div
          key={`${tick.minute}-${tick.label}`}
          className={`od-line${tick.label ? "" : " half"}`}
          style={{ top: 16 + displayMap.y(tick.minute) }}
          aria-hidden
        />
      ))}
      <div className="od-clock-gutter">
        {ticks.map((tick) =>
          tick.label ? (
            <div key={tick.minute} className="od-line" style={{ top: displayMap.y(tick.minute) }}>
              <time>{formatCycleClock(localFromMinutes(tick.minute))}</time>
            </div>
          ) : null,
        )}
      </div>
      <div className="od-lane" style={laneTrackStyle(lanes)}>
        {gapBands(cycles, displayMap)}
        {cycles.map((cycle) => {
          const top = displayMap.y(cycle.startMinute) + 4;
          const height = Math.max(displayMap.y(cycle.endMinute ?? cycle.startMinute) - displayMap.y(cycle.startMinute) - 8, 28);
          const tone = toneFromLabel(cycle.label, cycle.mealType);
          const track = laneTrackAt(lanes, cycle.lane);
          return (
            <PeriodCard
              key={cycle.id}
              segment={cycle}
              tone={tone}
              selected={selectedId === cycle.id}
              className={`od-part${height < 71 ? " small" : height < 195 ? " tight" : ""}`}
              style={{
                ...toneStyle(tone),
                top,
                height,
                left: lanes.overlapping ? track.left : 0,
                width: lanes.overlapping ? Math.max(track.width - 12, 160) : undefined,
                right: lanes.overlapping ? "auto" : 0,
              }}
              illustrated
              onSelect={onSelect}
              onBeginDrag={onBeginDrag}
              onDrag={onDrag}
              onFinish={onFinish}
              onCancel={onCancel}
              onHandleKey={onHandleKey}
            />
          );
        })}
      </div>
      <div className="od-lane" style={laneTrackStyle(phaseTracks)}>
        {phases.map((phase) => {
          const parent = cycles.find((cycle) => cycle.id === phase.parentId);
          const top = displayMap.y(phase.startMinute) + 4;
          const height = Math.max(displayMap.y(phase.endMinute ?? phase.startMinute) - displayMap.y(phase.startMinute) - 8, 28);
          const tone = toneFromLabel(parent?.label ?? phase.label, parent?.mealType);
          const placed = phaseSlots.get(phase.id) ?? { slot: 0, slotCount: 1 };
          const split = placed.slotCount > 1;
          const track = laneTrackAt(phaseTracks, phase.lane);
          const slotWidth = lanes.overlapping ? track.width / placed.slotCount : 0;
          return (
            <PeriodCard
              key={phase.id}
              segment={phase}
              tone={tone}
              selected={selectedId === phase.id}
              className={`od-phase${height < 71 ? " small" : ""}`}
              style={{
                ...toneStyle(tone),
                top,
                height,
                left: lanes.overlapping
                  ? track.left + placed.slot * slotWidth
                  : split
                    ? `${(placed.slot * 100) / placed.slotCount}%`
                    : 0,
                width: lanes.overlapping
                  ? Math.max(slotWidth - 8, 120)
                  : split
                    ? `${100 / placed.slotCount}%`
                    : undefined,
                right: lanes.overlapping || split ? "auto" : 0,
              }}
              duration={formatDurationMinutes((phase.endMinute ?? phase.startMinute) - phase.startMinute)}
              onSelect={onSelect}
              onBeginDrag={onBeginDrag}
              onDrag={onDrag}
              onFinish={onFinish}
              onCancel={onCancel}
              onHandleKey={onHandleKey}
            />
          );
        })}
      </div>
      <div className="od-lane" style={laneTrackStyle(pointTracks)}>
        {lanes.overlapping
          ? pointTracks.tracks.map((track) => (
              <div key={`rail-${track.lane}`} className="od-rail" style={{ left: track.left + 15 }} />
            ))
          : <div className="od-rail" />}
        {placedPoints.map(({ point, cardTop, markerTop }) => {
          const parent = cycles.find((cycle) => cycle.id === point.parentId);
          const tone = toneFromLabel(parent?.label ?? point.label, parent?.mealType);
          const diff = cardTop - markerTop;
          const track = laneTrackAt(pointTracks, point.lane);
          const rail = lanes.overlapping ? track.left : 0;
          const cardLeft = lanes.overlapping ? track.left + OVERLAP_KEY_RAIL_PX : 39;
          const cardWidth = lanes.overlapping ? Math.max(track.width - OVERLAP_KEY_RAIL_PX, 180) : undefined;
          return (
            <div key={point.id}>
                <svg
                className="od-connector"
                style={{
                  ...toneStyle(tone),
                  top: markerTop,
                  height: 1,
                  left: rail + 15,
                  width: Math.max(cardLeft - (rail + 15), 26),
                }}
                aria-hidden
              >
                <path
                  d={`M0,0 C14,0 10,${diff} ${Math.max(cardLeft - (rail + 15), 26)},${diff}`}
                  fill="none"
                  stroke="var(--tone)"
                  strokeOpacity=".67"
                  strokeWidth="1.4"
                />
              </svg>
              <span className="od-marker" style={{ ...toneStyle(tone), top: markerTop, left: rail + 2 }} aria-hidden />
              <div className="od-moment" style={{ top: cardTop - 23 }}>
                <div
                  className={`od-key${selectedId === point.id ? " selected" : ""}`}
                  data-item={point.id}
                  data-owner={point.parentId ?? ""}
                  style={{
                    ...toneStyle(tone),
                    left: cardLeft,
                    right: lanes.overlapping ? "auto" : 0,
                    width: cardWidth,
                  }}
                >
                  {point.editable ? (
                    <button
                      type="button"
                      className="od-grip"
                      aria-label={`Move ${point.label} ${formatCycleClock(localFromMinutes(point.startMinute))}${point.detail ? ` ${point.detail}` : ""}`}
                      title={`Drag to move ${point.label} or use the up and down keys`}
                      onPointerDown={(event) => onBeginDrag(event, point, "move")}
                      onPointerMove={onDrag}
                      onPointerUp={(event) => void onFinish(event, point)}
                      onPointerCancel={onCancel}
                      onLostPointerCapture={onCancel}
                      onKeyDown={(event) => onHandleKey(event, point, "move")}
                    >
                      <GripIcon />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="od-hit"
                    aria-pressed={selectedId === point.id}
                    aria-label={`${point.editable ? "Edit" : "Inspect"} ${point.label} ${formatCycleClock(localFromMinutes(point.startMinute))}${point.detail ? ` ${point.detail}` : ""}`}
                    onClick={() => onSelect(point.id)}
                  >
                    <time>{formatCycleClock(localFromMinutes(point.startMinute))}</time>
                    <strong>{point.label}</strong>
                    {point.attention ? (
                      <span className="od-attention">No locations yet</span>
                    ) : point.detail ? (
                      <span className="od-detail">{point.detail}</span>
                    ) : null}
                  </button>
                  {point.editable ? (
                    <button
                      type="button"
                      className="od-pen"
                      aria-label={`Open ${point.label} ${formatCycleClock(localFromMinutes(point.startMinute))}${point.detail ? ` ${point.detail}` : ""} editor`}
                      onClick={() => onSelect(point.id)}
                    >
                      <PencilIcon />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PeriodCard({
  segment,
  tone,
  selected,
  className,
  style,
  illustrated,
  duration,
  onSelect,
  onBeginDrag,
  onDrag,
  onFinish,
  onCancel,
  onHandleKey,
}: {
  segment: PlacedDaySegment;
  tone: DayTone;
  selected: boolean;
  className: string;
  style: CSSProperties;
  illustrated?: boolean;
  duration?: string;
  onSelect: (id: string) => void;
  onBeginDrag: (event: PointerEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragMode) => void;
  onDrag: (event: PointerEvent<HTMLElement>) => void;
  onFinish: (event: PointerEvent<HTMLElement>, segment: PlacedDaySegment) => void;
  onCancel: () => void;
  onHandleKey: (event: KeyboardEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragMode) => void;
}) {
  const range = formatPeriodRange(segment);
  return (
    <div className={`${className}${selected ? " selected" : ""}`} data-item={segment.id} data-testid={segment.kind === "cycle" ? "operating-rhythm-root" : undefined} style={style}>
      {illustrated ? <CycleScene tone={tone} /> : null}
      <div className={illustrated ? "od-pbody" : undefined} style={illustrated ? undefined : { display: "contents" }}>
        {segment.editable ? (
          <button
            type="button"
            className="od-grip"
            aria-label={`Move ${segment.label}`}
            title={`Drag to move ${segment.label} or use the up and down keys`}
            onPointerDown={(event) => onBeginDrag(event, segment, "move")}
            onPointerMove={onDrag}
            onPointerUp={(event) => void onFinish(event, segment)}
            onPointerCancel={onCancel}
            onLostPointerCapture={onCancel}
            onKeyDown={(event) => onHandleKey(event, segment, "move")}
          >
            <GripIcon />
          </button>
        ) : null}
        <button
          type="button"
          className="od-hit"
          aria-pressed={selected}
          aria-label={`${segment.editable ? "Edit" : "Inspect"} ${segment.label}`}
          onClick={() => onSelect(segment.id)}
        >
          {illustrated ? <PeriodGlyph tone={tone} /> : null}
          <strong>{segment.label}</strong>
          <time>{range}</time>
        </button>
        {duration ? <span className="od-duration">{duration}</span> : null}
        {segment.editable ? (
          <button type="button" className="od-pen" aria-label={`Open ${segment.label} editor`} onClick={() => onSelect(segment.id)}>
            <PencilIcon />
          </button>
        ) : null}
      </div>
      {segment.editable ? (
        <>
          <button
            type="button"
            className="od-edge top"
            aria-label={`Change start of ${segment.label}`}
            title={`Drag to change start time of ${segment.label}`}
            onPointerDown={(event) => onBeginDrag(event, segment, "start")}
            onPointerMove={onDrag}
            onPointerUp={(event) => void onFinish(event, segment)}
            onPointerCancel={onCancel}
            onLostPointerCapture={onCancel}
            onKeyDown={(event) => onHandleKey(event, segment, "start")}
          />
          <button
            type="button"
            className="od-edge bottom"
            aria-label={`Change end of ${segment.label}`}
            title={`Drag to change end time of ${segment.label}`}
            onPointerDown={(event) => onBeginDrag(event, segment, "end")}
            onPointerMove={onDrag}
            onPointerUp={(event) => void onFinish(event, segment)}
            onPointerCancel={onCancel}
            onLostPointerCapture={onCancel}
            onKeyDown={(event) => onHandleKey(event, segment, "end")}
          />
        </>
      ) : null}
    </div>
  );
}

function ListSheet({
  cycles,
  phases,
  points,
  selectedId,
  onSelect,
  onBeginDrag,
  onDrag,
  onFinish,
  onCancel,
  onHandleKey,
}: {
  cycles: PlacedDaySegment[];
  phases: PlacedDaySegment[];
  points: PlacedDaySegment[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onBeginDrag: (event: PointerEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragMode) => void;
  onDrag: (event: PointerEvent<HTMLElement>) => void;
  onFinish: (event: PointerEvent<HTMLElement>, segment: PlacedDaySegment) => void;
  onCancel: () => void;
  onHandleKey: (event: KeyboardEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragMode) => void;
}) {
  return (
    <div className="od-agenda" role="group" aria-label="Operating day">
      {[...cycles]
        .sort((a, b) => a.startMinute - b.startMinute)
        .map((cycle) => {
          const tone = toneFromLabel(cycle.label, cycle.mealType);
          const children = [
            ...phases.filter((phase) => phase.parentId === cycle.id),
            ...points.filter((point) => point.parentId === cycle.id),
          ].sort(
            (a, b) =>
              a.startMinute - b.startMinute ||
              (a.kind === "phase" ? 0 : 1) - (b.kind === "phase" ? 0 : 1) ||
              a.id.localeCompare(b.id),
          );
          return (
            <section key={cycle.id} style={toneStyle(tone)}>
              <ListRow
                segment={cycle}
                selected={selectedId === cycle.id}
                className="od-row od-rootrow"
                onSelect={onSelect}
                onBeginDrag={onBeginDrag}
                onDrag={onDrag}
                onFinish={onFinish}
                onCancel={onCancel}
                onHandleKey={onHandleKey}
              />
              {children.map((child) => (
                <ListRow
                  key={child.id}
                  segment={child}
                  selected={selectedId === child.id}
                  className={`od-row ${child.kind === "keypoint" ? "od-keyrow" : "od-subrow"}`}
                  onSelect={onSelect}
                  onBeginDrag={onBeginDrag}
                  onDrag={onDrag}
                  onFinish={onFinish}
                  onCancel={onCancel}
                  onHandleKey={onHandleKey}
                />
              ))}
            </section>
          );
        })}
    </div>
  );
}

function ListRow({
  segment,
  selected,
  className,
  onSelect,
  onBeginDrag,
  onDrag,
  onFinish,
  onCancel,
  onHandleKey,
}: {
  segment: PlacedDaySegment;
  selected: boolean;
  className: string;
  onSelect: (id: string) => void;
  onBeginDrag: (event: PointerEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragMode) => void;
  onDrag: (event: PointerEvent<HTMLElement>) => void;
  onFinish: (event: PointerEvent<HTMLElement>, segment: PlacedDaySegment) => void;
  onCancel: () => void;
  onHandleKey: (event: KeyboardEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragMode) => void;
}) {
  const range =
    segment.kind === "keypoint"
      ? formatCycleClock(localFromMinutes(segment.startMinute))
      : formatPeriodRange(segment);
  return (
    <div className={className} data-item={segment.id}>
      {segment.editable ? (
        <button
          type="button"
          className="od-grip"
          aria-label={`Move ${segment.label} ${range}${segment.detail ? ` ${segment.detail}` : ""}`}
          onPointerDown={(event) => onBeginDrag(event, segment, "move")}
          onPointerMove={onDrag}
          onPointerUp={(event) => void onFinish(event, segment)}
          onPointerCancel={onCancel}
          onLostPointerCapture={onCancel}
          onKeyDown={(event) => onHandleKey(event, segment, "move")}
        >
          <GripIcon />
        </button>
      ) : null}
      {segment.kind === "keypoint" ? <span className="od-list-marker" aria-hidden /> : null}
      <button
        type="button"
        className="od-hit"
        aria-pressed={selected}
        aria-label={`${segment.editable ? "Edit" : "Inspect"} ${segment.label} ${range}${segment.detail ? ` ${segment.detail}` : ""}`}
        onClick={() => onSelect(segment.id)}
      >
        <strong>{segment.label}</strong>
        <time>{range}</time>
        {segment.attention ? (
          <span className="od-attention">No locations yet</span>
        ) : segment.detail ? (
          <span className="od-detail">{segment.detail}</span>
        ) : null}
      </button>
      {segment.editable ? (
        <button type="button" className="od-pen" aria-label={`Open ${segment.label} ${range}${segment.detail ? ` ${segment.detail}` : ""} editor`} onClick={() => onSelect(segment.id)}>
          <PencilIcon />
        </button>
      ) : null}
    </div>
  );
}

function phaseSlotMap(phases: PlacedDaySegment[]) {
  const phaseSlots = new Map<string, { slot: number; slotCount: number }>();
  for (const parentId of new Set(phases.map((phase) => phase.parentId ?? ""))) {
    const group = assignOverlapSlots(phases.filter((phase) => (phase.parentId ?? "") === parentId));
    for (const [id, slot] of group) phaseSlots.set(id, slot);
  }
  return phaseSlots;
}

function formatPeriodRange(segment: PlacedDaySegment): string {
  const range = `${formatCycleClock(localFromMinutes(segment.startMinute))} – ${formatCycleClock(localFromMinutes(segment.endMinute ?? segment.startMinute))}`;
  return segment.overnight ? `${range} next day` : range;
}

function laneTrackStyle(plan: DayLanePlan): CSSProperties | undefined {
  if (!plan.overlapping) return undefined;
  return { minWidth: plan.width, width: plan.width };
}

function laneGridStyle(
  plan: DayLanePlan,
  phases: PlacedDaySegment[],
  points: PlacedDaySegment[],
): CSSProperties | undefined {
  if (!plan.overlapping) return undefined;
  const phaseWidth = occupiedChildTracks(plan, phases).width;
  const pointWidth = occupiedChildTracks(plan, points).width;
  return {
    minWidth: 94 + 36 + plan.width + phaseWidth + pointWidth,
    gridTemplateColumns: `var(--clock) ${plan.width}px ${phaseWidth}px ${pointWidth}px`,
  };
}

function gapBands(cycles: PlacedDaySegment[], displayMap: DayDisplayMap) {
  const covered = occupiedUnion(cycles);
  const bands = [];
  for (let i = 1; i < covered.length; i += 1) {
    const start = covered[i - 1]!.end;
    const nextStart = covered[i]!.start;
    if (nextStart - start < 1) continue;
    const top = displayMap.y(start) + 5;
    const height = Math.max(displayMap.y(nextStart) - displayMap.y(start) - 10, 18);
    bands.push(
      <div key={`gap-${start}`} className="od-open od-openband" style={{ top, height }}>
        {formatDurationMinutes(nextStart - start)} open
      </div>,
    );
  }
  return bands;
}

function placeKeyCards(points: PlacedDaySegment[], displayMap: DayDisplayMap, cycles: PlacedDaySegment[]) {
  const ordered = [...points].sort((a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id));
  const placed: Array<{ point: PlacedDaySegment; cardTop: number; markerTop: number }> = [];
  const byParent = new Map<string, PlacedDaySegment[]>();
  for (const point of ordered) {
    const key = point.parentId ?? "";
    const list = byParent.get(key) ?? [];
    list.push(point);
    byParent.set(key, list);
  }
  for (const [parentId, group] of byParent) {
    const parent = cycles.find((cycle) => cycle.id === parentId);
    const parentTop = parent ? displayMap.y(parent.startMinute) : 0;
    const parentBottom = parent?.endMinute != null ? displayMap.y(parent.endMinute) : displayMap.height;
    const items = group.map((point) => {
      const markerTop = displayMap.y(point.startMinute);
      return { point, markerTop, momentTop: markerTop - 23 };
    });
    for (let i = 1; i < items.length; i += 1) {
      items[i]!.momentTop = Math.max(items[i]!.momentTop, items[i - 1]!.momentTop + 46);
    }
    const last = items[items.length - 1];
    if (last && last.momentTop + 46 > parentBottom) {
      const overflow = last.momentTop + 46 - parentBottom;
      for (const item of items) item.momentTop -= overflow;
    }
    if (items[0] && items[0].momentTop < parentTop) {
      items[0].momentTop = parentTop;
      for (let i = 1; i < items.length; i += 1) {
        items[i]!.momentTop = Math.max(items[i]!.momentTop, items[i - 1]!.momentTop + 46);
      }
    }
    if (last && last.momentTop + 46 > parentBottom) {
      last.momentTop = Math.max(parentTop, parentBottom - 46);
      for (let i = items.length - 2; i >= 0; i -= 1) {
        items[i]!.momentTop = Math.min(items[i]!.momentTop, items[i + 1]!.momentTop - 46);
      }
      if (items[0] && items[0].momentTop < parentTop) items[0].momentTop = parentTop;
    }
    for (const item of items) {
      placed.push({ point: item.point, cardTop: item.momentTop + 23, markerTop: item.markerTop });
    }
  }
  return placed;
}
