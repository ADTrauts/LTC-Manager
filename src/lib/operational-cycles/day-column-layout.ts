import { formatCycleClock } from "@/lib/operational-cycles/cycle-display";
import { formatLocalTime, parseLocalTime } from "@/lib/operational-time/local-window";

const DAY_MINUTES = 24 * 60;
/** Latest a dragged root period may reach: noon on the following civil day. */
const MAX_END_MINUTE = DAY_MINUTES + 12 * 60;

type TimedSegment = DayColumnInput & {
  startMinute: number;
  endMinute: number | null;
};

export type DayColumnKind = "cycle" | "phase" | "keypoint";

export type DayColumnInput = {
  id: string;
  parentId: string | null;
  kind: DayColumnKind;
  label: string;
  startLocal: string;
  endLocal: string | null;
  overnight: boolean;
  days: readonly number[];
  editable: boolean;
  attention: boolean;
  groupIndex?: number;
};

export type PlacedDaySegment = DayColumnInput & {
  startMinute: number;
  endMinute: number | null;
  top: number;
  height: number;
  lane: number;
  laneCount: number;
};

export type DayColumnTick = {
  top: number;
  label: string;
};

export type OperatingDayLayout = {
  origin: number;
  span: number;
  segments: PlacedDaySegment[];
  ticks: DayColumnTick[];
};

export function weekdayFromServiceDateKey(serviceDateKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(serviceDateKey);
  if (!match) return 0;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
}

export function minutesFromLocal(value: string | null | undefined): number | null {
  const parsed = parseLocalTime(value);
  if (!parsed) return null;
  return parsed.hours * 60 + parsed.minutes;
}

export function localFromMinutes(total: number): string {
  const wrapped = ((Math.round(total) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return formatLocalTime({
    hours: Math.floor(wrapped / 60),
    minutes: wrapped % 60,
  });
}

export function snapMinute(value: number, step = 5): number {
  return Math.round(value / step) * step;
}

function periodEndMinute(start: number, end: number, overnight: boolean): number {
  if (overnight || end < start) return end + DAY_MINUTES;
  return end;
}

function pointMinute(due: number, parentStart: number | null, parentEnd: number | null): number {
  if (parentStart == null || parentEnd == null) return due;
  if (due < parentStart && due + DAY_MINUTES <= parentEnd) return due + DAY_MINUTES;
  return due;
}

export function placeOperatingDay(
  inputs: readonly DayColumnInput[],
  weekday: number,
): OperatingDayLayout | null {
  const byId = new Map(inputs.map((input) => [input.id, input]));
  const applicable = inputs.filter((input) => input.days.includes(weekday));
  const cycles = applicable.filter((input) => input.kind === "cycle");
  const cycleIds = new Set(cycles.map((cycle) => cycle.id));
  const visible = applicable.filter(
    (input) => input.kind === "cycle" || (input.parentId != null && cycleIds.has(input.parentId)),
  );
  if (cycles.length === 0) return null;

  const resolved: TimedSegment[] = [];
  for (const input of visible) {
    const start = minutesFromLocal(input.startLocal);
    if (start == null) continue;
    if (input.kind === "keypoint") {
      const parent = input.parentId ? byId.get(input.parentId) : undefined;
      const parentStart = parent ? minutesFromLocal(parent.startLocal) : null;
      const parentEndLocal = parent ? minutesFromLocal(parent.endLocal) : null;
      const parentEnd =
        parentStart != null && parentEndLocal != null
          ? periodEndMinute(parentStart, parentEndLocal, parent?.overnight ?? false)
          : null;
      resolved.push({ ...input, startMinute: pointMinute(start, parentStart, parentEnd), endMinute: null });
      continue;
    }
    const end = minutesFromLocal(input.endLocal);
    if (end == null) continue;
    resolved.push({
      ...input,
      startMinute: start,
      endMinute: periodEndMinute(start, end, input.overnight),
    });
  }

  const cycleResolved = resolved.filter((segment) => segment.kind === "cycle" && segment.endMinute != null);
  if (cycleResolved.length === 0) return null;

  const origin = Math.min(...cycleResolved.map((segment) => segment.startMinute));
  const latest = Math.max(...cycleResolved.map((segment) => segment.endMinute ?? segment.startMinute));
  const span = Math.max(latest - origin, 60);

  const laneEnds: number[] = [];
  const lanes = new Map<string, number>();
  for (const cycle of [...cycleResolved].sort((a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id))) {
    const end = cycle.endMinute ?? cycle.startMinute;
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= cycle.startMinute);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(end);
    } else {
      laneEnds[lane] = end;
    }
    lanes.set(cycle.id, lane);
  }
  const laneCount = Math.max(laneEnds.length, 1);

  const segments: PlacedDaySegment[] = resolved.map((segment) => {
    const parentLane = segment.parentId ? lanes.get(segment.parentId) : undefined;
    const lane = segment.kind === "cycle" ? (lanes.get(segment.id) ?? 0) : (parentLane ?? 0);
    const top = ((segment.startMinute - origin) / span) * 100;
    const height =
      segment.endMinute == null ? 0 : ((segment.endMinute - segment.startMinute) / span) * 100;
    return { ...segment, top, height, lane, laneCount };
  });

  return { origin, span, segments, ticks: ticksForSpan(origin, span) };
}

function ticksForSpan(origin: number, span: number): DayColumnTick[] {
  const step = span > 12 * 60 ? 120 : 60;
  const ticks: DayColumnTick[] = [];
  const first = Math.ceil(origin / step) * step;
  for (let minute = first; minute < origin + span; minute += step) {
    ticks.push({
      top: ((minute - origin) / span) * 100,
      label: formatCycleClock(localFromMinutes(minute)),
    });
  }
  const endMinute = origin + span;
  if (ticks.length === 0 || ticks[ticks.length - 1].top < 98) {
    ticks.push({ top: 100, label: formatCycleClock(localFromMinutes(endMinute)) });
  }
  if (ticks[0]?.top > 2) {
    ticks.unshift({ top: 0, label: formatCycleClock(localFromMinutes(origin)) });
  }
  return ticks;
}

export function movePeriodMinutes(input: {
  start: number;
  end: number;
  delta: number;
  parentStart?: number | null;
  parentEnd?: number | null;
}): { start: number; end: number } {
  const duration = Math.max(input.end - input.start, 15);
  let start = snapMinute(input.start + input.delta);
  let end = start + duration;
  if (input.parentStart != null && input.parentEnd != null) {
    start = Math.max(input.parentStart, Math.min(start, input.parentEnd - duration));
    end = start + duration;
  } else {
    start = Math.max(0, start);
    end = start + duration;
    if (end > MAX_END_MINUTE) {
      end = MAX_END_MINUTE;
      start = end - duration;
    }
  }
  return { start, end };
}

export function resizePeriodMinutes(input: {
  start: number;
  end: number;
  edge: "start" | "end";
  minute: number;
  parentStart?: number | null;
  parentEnd?: number | null;
}): { start: number; end: number } {
  let start = input.start;
  let end = input.end;
  const minute = snapMinute(input.minute);
  if (input.edge === "start") {
    start = Math.min(minute, end - 15);
  } else {
    end = Math.max(minute, start + 15);
  }
  if (input.parentStart != null) start = Math.max(start, input.parentStart);
  if (input.parentEnd != null) end = Math.min(end, input.parentEnd);
  if (input.parentStart == null && input.parentEnd == null) {
    start = Math.max(0, start);
    end = Math.min(end, MAX_END_MINUTE);
  }
  if (end - start < 15) {
    if (input.edge === "start") start = Math.max(0, end - 15);
    else end = start + 15;
  }
  return { start, end };
}

export function movePointMinute(input: {
  minute: number;
  parentStart?: number | null;
  parentEnd?: number | null;
}): number {
  let minute = snapMinute(input.minute);
  if (input.parentStart != null) minute = Math.max(minute, input.parentStart);
  if (input.parentEnd != null) minute = Math.min(minute, input.parentEnd);
  return minute;
}
