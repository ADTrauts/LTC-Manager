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
  mealType?: string | null;
  detail?: string | null;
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

/** A period crosses midnight on the clock when its end is earlier than its start. */
export function periodCrossesMidnight(startLocal: string, endLocal: string | null | undefined): boolean {
  const start = minutesFromLocal(startLocal);
  const end = minutesFromLocal(endLocal);
  if (start == null || end == null) return false;
  return end < start;
}

function alignMinuteToParent(
  minute: number,
  parentStart: number | null,
  parentEnd: number | null,
): number {
  if (parentStart == null || parentEnd == null) return minute;
  if (minute < parentStart && minute + DAY_MINUTES <= parentEnd) return minute + DAY_MINUTES;
  return minute;
}

function alignPeriodToParent(
  startMinute: number,
  endMinute: number,
  parentStart: number | null,
  parentEnd: number | null,
): { startMinute: number; endMinute: number } {
  return {
    startMinute: alignMinuteToParent(startMinute, parentStart, parentEnd),
    endMinute: alignMinuteToParent(endMinute, parentStart, parentEnd),
  };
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
  const resolvedById = new Map<string, TimedSegment>();
  const ordered = [...visible].sort((a, b) => {
    const rank = (kind: DayColumnKind) => (kind === "cycle" ? 0 : kind === "phase" ? 1 : 2);
    return rank(a.kind) - rank(b.kind);
  });
  for (const input of ordered) {
    const start = minutesFromLocal(input.startLocal);
    if (start == null) continue;
    const parentInput = input.parentId ? byId.get(input.parentId) : undefined;
    const parentResolved = input.parentId ? resolvedById.get(input.parentId) : undefined;
    const parentStart =
      parentResolved?.startMinute ??
      (parentInput ? minutesFromLocal(parentInput.startLocal) : null);
    const parentEndLocal = parentInput ? minutesFromLocal(parentInput.endLocal) : null;
    const parentEnd =
      parentResolved?.endMinute ??
      (parentStart != null && parentEndLocal != null
        ? periodEndMinute(parentStart, parentEndLocal, parentInput?.overnight ?? false)
        : null);
    if (input.kind === "keypoint") {
      const point = {
        ...input,
        startMinute: pointMinute(start, parentStart, parentEnd),
        endMinute: null,
      };
      resolved.push(point);
      resolvedById.set(input.id, point);
      continue;
    }
    const end = minutesFromLocal(input.endLocal);
    if (end == null) continue;
    const aligned = alignPeriodToParent(
      start,
      periodEndMinute(start, end, input.overnight),
      input.kind === "phase" ? parentStart : null,
      input.kind === "phase" ? parentEnd : null,
    );
    const period = {
      ...input,
      startMinute: aligned.startMinute,
      endMinute: aligned.endMinute,
    };
    resolved.push(period);
    resolvedById.set(input.id, period);
  }

  const cycleResolved = resolved.filter((segment) => segment.kind === "cycle" && segment.endMinute != null);
  if (cycleResolved.length === 0) return null;

  const origin = Math.min(...cycleResolved.map((segment) => segment.startMinute));
  const latest = Math.max(...cycleResolved.map((segment) => segment.endMinute ?? segment.startMinute));
  const span = Math.max(latest - origin, 1);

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
  const step = 60;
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

export type DayDisplayPiece = {
  start: number;
  end: number;
  y: number;
  height: number;
};

export type DayDisplayMap = {
  origin: number;
  end: number;
  height: number;
  pieces: DayDisplayPiece[];
  y: (minute: number) => number;
  minuteAt: (offset: number) => number;
};

const PX_PER_MINUTE = 1.45;
const MIN_PHASE_PX = 60;
const MIN_CYCLE_PX = 106;
const KEY_CARD_PX = 53;

export function buildDayDisplayMap(
  layout: OperatingDayLayout,
  options?: { pxPerMinute?: number },
): DayDisplayMap {
  const pxPerMinute = options?.pxPerMinute ?? PX_PER_MINUTE;
  const origin = layout.origin;
  const end = layout.origin + layout.span;
  const cycles = layout.segments
    .filter((segment) => segment.kind === "cycle" && segment.endMinute != null)
    .sort((a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id));
  const phases = layout.segments.filter((segment) => segment.kind === "phase");
  const points = layout.segments.filter((segment) => segment.kind === "keypoint");

  const boundaries = new Set<number>([origin, end]);
  for (const cycle of cycles) {
    boundaries.add(cycle.startMinute);
    if (cycle.endMinute != null) boundaries.add(cycle.endMinute);
  }
  for (const phase of phases) {
    boundaries.add(phase.startMinute);
    if (phase.endMinute != null) boundaries.add(phase.endMinute);
  }
  const marks = [...boundaries].filter((minute) => minute >= origin && minute <= end).sort((a, b) => a - b);

  const pieces: DayDisplayPiece[] = [];
  let y = 0;
  for (let i = 0; i < marks.length - 1; i += 1) {
    const start = marks[i]!;
    const stop = marks[i + 1]!;
    if (stop <= start) continue;
    const duration = stop - start;
    let height = Math.max(duration * pxPerMinute, 22);
    const startingPhase = phases.some((phase) => phase.startMinute === start);
    if (startingPhase) height = Math.max(height, MIN_PHASE_PX);
    pieces.push({ start, end: stop, y, height });
    y += height;
  }

  for (const cycle of cycles) {
    const cyclePieces = pieces.filter(
      (piece) => piece.start >= cycle.startMinute && piece.end <= (cycle.endMinute ?? cycle.startMinute),
    );
    if (cyclePieces.length === 0) continue;
    const current = cyclePieces.reduce((sum, piece) => sum + piece.height, 0);
    const keyCount = points.filter((point) => point.parentId === cycle.id).length;
    const minimum = Math.max(MIN_CYCLE_PX, keyCount * KEY_CARD_PX + 18);
    if (current >= minimum) continue;
    const scale = minimum / current;
    let cursor = cyclePieces[0]!.y;
    for (const piece of cyclePieces) {
      piece.y = cursor;
      piece.height *= scale;
      cursor += piece.height;
    }
    const after = pieces.filter((piece) => piece.start >= (cycle.endMinute ?? cycle.startMinute));
    let nextY = cursor;
    for (const piece of after) {
      piece.y = nextY;
      nextY += piece.height;
    }
  }

  const height = pieces.reduce((sum, piece) => Math.max(sum, piece.y + piece.height), 0);

  function locate(minute: number): DayDisplayPiece {
    const clamped = Math.max(origin, Math.min(end, minute));
    return pieces.find((piece) => clamped <= piece.end) ?? pieces[pieces.length - 1]!;
  }

  return {
    origin,
    end,
    height: Math.max(height, 60),
    pieces,
    y(minute: number) {
      if (pieces.length === 0) return 0;
      const piece = locate(minute);
      const span = Math.max(piece.end - piece.start, 1);
      return piece.y + ((Math.max(origin, Math.min(end, minute)) - piece.start) * piece.height) / span;
    },
    minuteAt(offset: number) {
      if (pieces.length === 0) return origin;
      const piece =
        pieces.find((item) => offset <= item.y + item.height) ?? pieces[pieces.length - 1]!;
      const span = Math.max(piece.height, 1);
      const ratio = Math.max(0, Math.min(1, (offset - piece.y) / span));
      return piece.start + ratio * (piece.end - piece.start);
    },
  };
}

export function formatDurationMinutes(total: number): string {
  const minutes = Math.max(0, Math.round(total));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours}h` : "", rest ? `${rest}m` : hours ? "" : "0m"].filter(Boolean).join(" ");
}

export function movePeriodMinutes(input: {
  start: number;
  end: number;
  delta: number;
  parentStart?: number | null;
  parentEnd?: number | null;
}): { start: number; end: number } {
  const duration = Math.max(input.end - input.start, 1);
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
  const parentSpan =
    input.parentStart != null && input.parentEnd != null ? input.parentEnd - input.parentStart : null;
  const minimum = parentSpan != null && parentSpan < 15 ? Math.max(1, parentSpan) : 15;
  if (input.edge === "start") {
    start = Math.min(minute, end - minimum);
  } else {
    end = Math.max(minute, start + minimum);
  }
  if (input.parentStart != null) start = Math.max(start, input.parentStart);
  if (input.parentEnd != null) end = Math.min(end, input.parentEnd);
  if (input.parentStart == null && input.parentEnd == null) {
    start = Math.max(0, start);
    end = Math.min(end, MAX_END_MINUTE);
  }
  if (end - start < minimum) {
    if (input.edge === "start") start = Math.max(input.parentStart ?? 0, end - minimum);
    else end = Math.min(input.parentEnd ?? MAX_END_MINUTE, start + minimum);
  }
  if (input.parentStart != null) start = Math.max(start, input.parentStart);
  if (input.parentEnd != null) end = Math.min(end, input.parentEnd);
  return { start, end };
}

export function overnightFromPlacedMinutes(
  startMinute: number,
  endMinute: number | null,
  startLocal: string,
  endLocal: string | null,
): boolean {
  if (endMinute != null && endMinute - startMinute >= DAY_MINUTES) return true;
  return Boolean(endLocal && startLocal && endLocal === startLocal) || periodCrossesMidnight(startLocal, endLocal);
}

export function assignOverlapSlots(
  items: ReadonlyArray<{ id: string; startMinute: number; endMinute: number | null }>,
): Map<string, { slot: number; slotCount: number }> {
  const ordered = [...items].sort(
    (a, b) => a.startMinute - b.startMinute || a.id.localeCompare(b.id),
  );
  const parent = new Map(ordered.map((item) => [item.id, item.id]));
  const find = (id: string): string => {
    const next = parent.get(id) ?? id;
    if (next === id) return id;
    const root = find(next);
    parent.set(id, root);
    return root;
  };
  const overlaps = (
    a: { startMinute: number; endMinute: number | null },
    b: { startMinute: number; endMinute: number | null },
  ) => a.startMinute < (b.endMinute ?? b.startMinute) && b.startMinute < (a.endMinute ?? a.startMinute);
  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      if (!overlaps(ordered[i]!, ordered[j]!)) continue;
      const left = find(ordered[i]!.id);
      const right = find(ordered[j]!.id);
      if (left !== right) parent.set(right, left);
    }
  }
  const groups = new Map<string, typeof ordered>();
  for (const item of ordered) {
    const root = find(item.id);
    const list = groups.get(root) ?? [];
    list.push(item);
    groups.set(root, list);
  }
  const assigned = new Map<string, { slot: number; slotCount: number }>();
  for (const group of groups.values()) {
    const slotEnds: number[] = [];
    const slots = new Map<string, number>();
    for (const item of group) {
      const end = item.endMinute ?? item.startMinute;
      let slot = slotEnds.findIndex((slotEnd) => slotEnd <= item.startMinute);
      if (slot < 0) {
        slot = slotEnds.length;
        slotEnds.push(end);
      } else {
        slotEnds[slot] = end;
      }
      slots.set(item.id, slot);
    }
    const slotCount = Math.max(slotEnds.length, 1);
    for (const item of group) assigned.set(item.id, { slot: slots.get(item.id) ?? 0, slotCount });
  }
  return assigned;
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

export const OVERLAP_CYCLE_CARD_PX = 228;
export const OVERLAP_PHASE_SLOT_PX = 220;
export const OVERLAP_KEY_RAIL_PX = 48;
export const OVERLAP_KEY_CARD_PX = 328;
export const OVERLAP_LANE_GAP_PX = 10;

export type DayLaneTrack = {
  lane: number;
  left: number;
  width: number;
  phaseSlots: number;
};

export type DayLanePlan = {
  overlapping: boolean;
  width: number;
  tracks: DayLaneTrack[];
};

export function planDayLanes(
  cycles: ReadonlyArray<{ lane: number; laneCount: number }>,
  phases: ReadonlyArray<{ id: string; lane: number }>,
  phaseSlots: ReadonlyMap<string, { slot: number; slotCount: number }>,
): DayLanePlan {
  const laneCount = Math.max(1, ...cycles.map((cycle) => cycle.laneCount), 1);
  if (laneCount <= 1) {
    return {
      overlapping: false,
      width: 0,
      tracks: [{ lane: 0, left: 0, width: 0, phaseSlots: 1 }],
    };
  }
  const tracks: DayLaneTrack[] = [];
  let left = 0;
  for (let lane = 0; lane < laneCount; lane += 1) {
    const lanePhases = phases.filter((phase) => phase.lane === lane);
    const phaseSlotsNeeded = Math.max(
      1,
      ...lanePhases.map((phase) => phaseSlots.get(phase.id)?.slotCount ?? 1),
    );
    const width = Math.max(
      OVERLAP_CYCLE_CARD_PX,
      phaseSlotsNeeded * OVERLAP_PHASE_SLOT_PX,
      OVERLAP_KEY_RAIL_PX + OVERLAP_KEY_CARD_PX,
    );
    tracks.push({ lane, left, width, phaseSlots: phaseSlotsNeeded });
    left += width + (lane < laneCount - 1 ? OVERLAP_LANE_GAP_PX : 0);
  }
  return { overlapping: true, width: left, tracks };
}

// Keep each owner's lane number while dropping empty child tracks from the grid.
export function occupiedChildTracks(
  plan: DayLanePlan,
  children: ReadonlyArray<{ lane: number }>,
): DayLanePlan {
  if (!plan.overlapping) return plan;
  const occupied = new Set(children.map((child) => child.lane));
  const tracks: DayLaneTrack[] = [];
  let width = 0;
  for (const track of plan.tracks) {
    if (!occupied.has(track.lane)) continue;
    const left = width + (tracks.length ? OVERLAP_LANE_GAP_PX : 0);
    tracks.push({ ...track, left });
    width = left + track.width;
  }
  return { overlapping: true, width: width || OVERLAP_CYCLE_CARD_PX, tracks };
}

export function laneTrackAt(plan: DayLanePlan, lane: number): DayLaneTrack {
  return plan.tracks.find((track) => track.lane === lane) ?? plan.tracks[0] ?? { lane: 0, left: 0, width: 0, phaseSlots: 1 };
}
