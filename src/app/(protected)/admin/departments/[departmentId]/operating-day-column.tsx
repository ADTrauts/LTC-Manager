"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { formatCycleClock } from "@/lib/operational-cycles/cycle-display";
import {
  localFromMinutes,
  movePeriodMinutes,
  movePointMinute,
  placeOperatingDay,
  resizePeriodMinutes,
  weekdayFromServiceDateKey,
  type DayColumnInput,
  type PlacedDaySegment,
} from "@/lib/operational-cycles/day-column-layout";

const WEEKDAYS = [
  { day: 0, label: "Su", name: "Sunday" },
  { day: 1, label: "Mo", name: "Monday" },
  { day: 2, label: "Tu", name: "Tuesday" },
  { day: 3, label: "We", name: "Wednesday" },
  { day: 4, label: "Th", name: "Thursday" },
  { day: 5, label: "Fr", name: "Friday" },
  { day: 6, label: "Sa", name: "Saturday" },
] as const;

type DragState = {
  id: string;
  pointerId: number;
  originY: number;
  mode: "move" | "start" | "end";
  start: number;
  end: number | null;
  changed: boolean;
};

export function OperatingDayColumn({
  inputs,
  todayKey,
  selectedId,
  onSelect,
  onCommit,
}: {
  inputs: readonly DayColumnInput[];
  todayKey: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCommit: (segment: PlacedDaySegment, startLocal: string, endLocal: string | null) => Promise<{ ok: boolean; message: string }>;
}) {
  const [weekday, setWeekday] = useState(() => weekdayFromServiceDateKey(todayKey));
  const [preview, setPreview] = useState<Record<string, { start: number; end: number | null }>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const signature = inputs.map((input) => `${input.id}:${input.startLocal}:${input.endLocal ?? ""}`).join("|");
  const [previewSignature, setPreviewSignature] = useState(signature);
  if (signature !== previewSignature) {
    setPreviewSignature(signature);
    setPreview({});
  }
  const activePreview = useMemo(
    () => (signature === previewSignature ? preview : {}),
    [signature, previewSignature, preview],
  );
  const previewRef = useRef(activePreview);

  useEffect(() => {
    previewRef.current = activePreview;
  }, [activePreview]);

  const layout = placeOperatingDay(inputs, weekday);
  const displayed = layout
    ? {
        ...layout,
        segments: layout.segments.map((segment) => {
          const next = activePreview[segment.id];
          if (!next) return segment;
          const startMinute = next.start;
          const endMinute = segment.kind === "keypoint" ? null : next.end;
          const top = ((startMinute - layout.origin) / layout.span) * 100;
          const height =
            endMinute == null ? 0 : ((endMinute - startMinute) / layout.span) * 100;
          return { ...segment, startMinute, endMinute, top, height };
        }),
      }
    : null;

  function parentBounds(segment: PlacedDaySegment) {
    if (!displayed || !segment.parentId) return { parentStart: null, parentEnd: null };
    const parent = displayed.segments.find((item) => item.id === segment.parentId);
    if (!parent || parent.endMinute == null) return { parentStart: null, parentEnd: null };
    return { parentStart: parent.startMinute, parentEnd: parent.endMinute };
  }

  function minuteAt(clientY: number): number | null {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || !layout || rect.height <= 0) return null;
    const ratio = (clientY - rect.top) / rect.height;
    return layout.origin + ratio * layout.span;
  }

  function beginDrag(event: React.PointerEvent<HTMLElement>, segment: PlacedDaySegment, mode: DragState["mode"]) {
    if (saving) return;
    event.stopPropagation();
    if (!segment.editable) {
      onSelect(segment.id);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      id: segment.id,
      pointerId: event.pointerId,
      originY: event.clientY,
      mode,
      start: segment.startMinute,
      end: segment.endMinute,
      changed: false,
    };
    setMessage(null);
  }

  function updateDrag(event: React.PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !displayed) return;
    if (Math.abs(event.clientY - drag.originY) < 4 && !drag.changed) return;
    const segment = displayed.segments.find((item) => item.id === drag.id);
    const minute = minuteAt(event.clientY);
    if (!segment || minute == null) return;
    const bounds = parentBounds(segment);
    drag.changed = true;
    const anchor = minuteAt(drag.originY) ?? segment.startMinute;
    if (segment.kind === "keypoint") {
      const next = movePointMinute({ minute: drag.start + (minute - anchor), ...bounds });
      const value = { start: next, end: null };
      previewRef.current = { ...previewRef.current, [segment.id]: value };
      setPreview(previewRef.current);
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
    const value = { start: next.start, end: next.end };
    previewRef.current = { ...previewRef.current, [segment.id]: value };
    setPreview(previewRef.current);
  }

  async function finishDrag(event: React.PointerEvent<HTMLElement>, segment: PlacedDaySegment) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (!drag.changed) {
      onSelect(segment.id);
      return;
    }
    const next = previewRef.current[segment.id];
    if (!next) return;
    const startLocal = localFromMinutes(next.start);
    const endLocal = next.end == null ? null : localFromMinutes(next.end);
    if (startLocal === segment.startLocal && (endLocal ?? "") === (segment.endLocal ?? "")) {
      setPreview((current) => {
        const rest = { ...current };
        delete rest[segment.id];
        return rest;
      });
      return;
    }
    setSaving(true);
    const result = await onCommit(
      { ...segment, startMinute: next.start, endMinute: next.end },
      startLocal,
      endLocal,
    );
    setSaving(false);
    setMessage(result.ok ? null : result.message);
    if (!result.ok) {
      setPreview((current) => {
        const rest = { ...current };
        delete rest[segment.id];
        return rest;
      });
    }
  }

  return (
    <div data-testid="operating-day-column">
      <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Weekday">
        {WEEKDAYS.map((day) => (
          <button
            key={day.day}
            type="button"
            aria-pressed={weekday === day.day}
            aria-label={day.name}
            className={`min-h-9 min-w-9 rounded-md px-2 text-xs font-medium ${
              weekday === day.day
                ? "bg-zinc-900 text-white"
                : "bg-white text-zinc-700 ring-1 ring-zinc-200"
            }`}
            onClick={() => setWeekday(day.day)}
          >
            {day.label}
          </button>
        ))}
      </div>
      {displayed ? (
        <div className="grid grid-cols-[4.25rem_minmax(0,1fr)] gap-2">
          <div className="relative h-[32rem]" aria-hidden>
            {displayed.ticks.map((tick) => (
              <span
                key={`${tick.top}-${tick.label}`}
                className="absolute right-0 -translate-y-1/2 text-[11px] tabular-nums text-zinc-500"
                style={{ top: `${tick.top}%` }}
              >
                {tick.label}
              </span>
            ))}
          </div>
          <div
            ref={trackRef}
            className="relative h-[32rem] rounded-md bg-zinc-50"
            role="group"
            aria-label="Operating day"
          >
            {displayed.segments
              .filter((segment) => segment.kind === "cycle")
              .map((cycle) => (
                <div
                  key={cycle.id}
                  className={`absolute overflow-hidden rounded-md border bg-white ${
                    selectedId === cycle.id ? "border-zinc-900 ring-2 ring-zinc-900" : "border-zinc-300"
                  }`}
                  style={{
                    top: `${cycle.top}%`,
                    height: `${cycle.height}%`,
                    left: `calc(${cycle.lane} * (100% / ${cycle.laneCount}) + 4px)`,
                    width: `calc(100% / ${cycle.laneCount} - 8px)`,
                  }}
                  data-testid="operating-rhythm-root"
                >
                  <button
                    type="button"
                    className={`absolute inset-y-0 left-0 z-10 w-16 truncate px-1.5 text-left text-xs font-medium text-zinc-900 ${
                      cycle.editable ? "cursor-grab" : ""
                    }`}
                    aria-pressed={selectedId === cycle.id}
                    onPointerDown={(event) => beginDrag(event, cycle, "move")}
                    onPointerMove={updateDrag}
                    onPointerUp={(event) => void finishDrag(event, cycle)}
                  >
                    {cycle.label}
                  </button>
                  {cycle.editable ? (
                    <>
                      <div
                        className="absolute inset-x-0 top-0 z-20 h-1.5 cursor-ns-resize"
                        onPointerDown={(event) => beginDrag(event, cycle, "start")}
                        onPointerMove={updateDrag}
                        onPointerUp={(event) => void finishDrag(event, cycle)}
                      />
                      <div
                        className="absolute inset-x-0 bottom-0 z-20 h-1.5 cursor-ns-resize"
                        onPointerDown={(event) => beginDrag(event, cycle, "end")}
                        onPointerMove={updateDrag}
                        onPointerUp={(event) => void finishDrag(event, cycle)}
                      />
                    </>
                  ) : null}
                  <div className="absolute inset-y-0 left-16 right-1">
                    {displayed.segments
                      .filter((segment) => segment.kind === "phase" && segment.parentId === cycle.id)
                      .map((phase) => (
                        <button
                          key={phase.id}
                          type="button"
                          className={`absolute inset-x-0 overflow-hidden rounded-sm border border-zinc-200 bg-zinc-50 px-1.5 text-left text-xs font-medium text-zinc-800 ${
                            selectedId === phase.id ? "ring-2 ring-zinc-900" : ""
                          } ${phase.editable ? "cursor-grab" : ""}`}
                          style={{
                            top: `${((phase.startMinute - cycle.startMinute) / Math.max((cycle.endMinute ?? cycle.startMinute) - cycle.startMinute, 1)) * 100}%`,
                            height: `${(phase.height / Math.max(cycle.height, 0.01)) * 100}%`,
                          }}
                          aria-pressed={selectedId === phase.id}
                          onPointerDown={(event) => beginDrag(event, phase, event.nativeEvent.offsetY < 8 ? "start" : event.currentTarget.clientHeight - event.nativeEvent.offsetY < 8 ? "end" : "move")}
                          onPointerMove={updateDrag}
                          onPointerUp={(event) => void finishDrag(event, phase)}
                        >
                          {phase.label}
                        </button>
                      ))}
                  </div>
                </div>
              ))}
            {labelOffsets(displayed.segments.filter((segment) => segment.kind === "keypoint")).map(
              ({ point, offset }) => (
                <button
                  key={point.id}
                  type="button"
                  className={`absolute right-1 left-16 z-30 h-3.5 -translate-y-1/2 ${
                    point.editable ? "cursor-grab" : ""
                  }`}
                  style={{ top: `${point.top}%` }}
                  aria-pressed={selectedId === point.id}
                  aria-label={`${point.label} ${formatCycleClock(localFromMinutes(point.startMinute))}`}
                  onPointerDown={(event) => beginDrag(event, point, "move")}
                  onPointerMove={updateDrag}
                  onPointerUp={(event) => void finishDrag(event, point)}
                >
                  <span className="absolute top-1.5 right-0 left-0 h-0.5 bg-zinc-900" />
                  <span
                    className={`absolute right-0 text-[11px] tabular-nums ${
                      point.attention ? "text-amber-800" : "text-zinc-600"
                    }`}
                    style={{ top: `${12 + offset}px` }}
                  >
                    {point.label} {formatCycleClock(localFromMinutes(point.startMinute))}
                  </span>
                </button>
              ),
            )}
          </div>
        </div>
      ) : (
        <p className="text-sm text-zinc-500">Nothing is scheduled on this day.</p>
      )}
      {message ? <p className="mt-2 text-sm text-amber-800">{message}</p> : null}
      {saving ? <p className="mt-2 text-xs text-zinc-500">Saving draft times.</p> : null}
    </div>
  );
}

function labelOffsets(points: PlacedDaySegment[]): Array<{ point: PlacedDaySegment; offset: number }> {
  const ordered = [...points].sort((a, b) => a.top - b.top || a.id.localeCompare(b.id));
  let lastTop = -100;
  let stack = 0;
  return ordered.map((point) => {
    if (point.top - lastTop < 3) stack += 1;
    else stack = 0;
    lastTop = point.top;
    return { point, offset: stack * 14 };
  });
}
