"use client";

import type { KeyboardEvent } from "react";
import {
  AlertCircle, CalendarDays, CalendarX, Check, Circle, ClipboardList, Ellipsis, Minus,
  Moon, Store, Sun, Sunrise, UserRoundX, type LucideIcon,
} from "lucide-react";

import {
  dayAt, gridDates, markers, move, shiftDate, summaryAt, summaryMarkers,
  type CalendarDaySummary, type Entry, type Selection, type Snapshot,
} from "./calendar-model";

const serviceIcons = { breakfast: Sunrise, lunch: Sun, dinner: Moon, period: Store };
const symbols: Record<string, LucideIcon> = {
  ...serviceIcons, point: ClipboardList, facility: CalendarDays, approved: Check,
  review: AlertCircle, unavailable: CalendarX, coverage: UserRoundX, empty: Minus, pending: Ellipsis,
  regular: Circle,
};
const CHIP_LIMIT = { Week: 4, Month: 2 } as const;
const STATUS = ["unavailable", "coverage", "review", "approved"];
const ORDINARY_SERVICE = new Set(["breakfast", "lunch", "dinner", "period"]);

type Marker = { title: string; label: string; tone: string };
type Service = NonNullable<CalendarDaySummary["services"]>[number];

export type ManagerCellModel = {
  items: Marker[];
  times: readonly Service[];
  empty: string;
  unloaded: boolean;
};

// A partial period still has selectable days. A Month's spillover is not part of that month.
export function previousManagerDate(selection: Selection, minDate: string): string | null {
  const previous = move(selection, -1);
  if (previous >= minDate) return previous;
  if (selection.view === "Month" && previous.slice(0, 7) === minDate.slice(0, 7)) return minDate;
  if (selection.view === "Week" && gridDates(previous, "Week").includes(minDate)) return minDate;
  return null;
}

export function managerArrowDate(date: string, delta: number, minDate: string): string | null {
  if (delta === -7) return previousManagerDate({ date, view: "Week", placeId: null }, minDate);
  const next = shiftDate(date, delta);
  return next >= minDate ? next : null;
}

export function ManagerSymbol({ tone }: { tone: string }) {
  const Icon = symbols[tone];
  return Icon ? <Icon aria-hidden="true" className={"oc-symbol " + tone} /> : null;
}

function compactMarkers(model: ManagerCellModel) {
  // Stated services already appear as approved or review items. Count only ordinary
  // services beside those items so a review marker is not counted twice.
  const ordinary = model.times.filter((row) => !row.state);
  const named = [...model.items.map((item) => item.tone), ...ordinary.map((row) => row.kind)];
  const uniqueNamed = new Set(named);
  // One compact symbol per named tone. Empty and loading indicators do not represent entries.
  const extra = named.length - uniqueNamed.size;
  const tones = new Set(model.items.map((item) => item.tone));
  if (ordinary.length) tones.add("regular");
  if (model.empty === "No published service") tones.add("empty");
  if (model.unloaded) tones.add("pending");
  return { tones: [...tones], extra };
}

function priorityMarkers(items: Marker[]) {
  return items.filter((item) => !ORDINARY_SERVICE.has(item.tone));
}

function quietCopy(times: readonly Service[], items: Marker[], unloaded: boolean) {
  if (unloaded) return "";
  if (!times.length) return "No published service";
  return items.length ? "" : "Regular service";
}

export function managerTones(model: ManagerCellModel) {
  return compactMarkers(model).tones;
}

// Keep one marker for each relevant decision or outage before filling remaining slots.
function bound(items: Marker[], view: "Week" | "Month") {
  const limit = CHIP_LIMIT[view];
  const pinned = STATUS.flatMap((tone) => items.filter((item) => item.tone === tone).slice(0, 1));
  const visible = items.length <= limit ? items : [...pinned, ...items.filter((item) => !pinned.includes(item))].slice(0, limit);
  return { visible, extra: items.length - visible.length, hiddenStates: pinned.slice(limit) };
}

export function isManagerService(row: Entry): row is Entry & Service {
  return Object.hasOwn(serviceIcons, row.kind);
}

export function managerCellModel(
  snapshot: Snapshot,
  key: string,
  selected: string,
  futureOnly: boolean,
): ManagerCellModel {
  const blank = { items: [], times: [], empty: "", unloaded: false };
  if (futureOnly) return blank;
  if (key === selected) {
    const day = dayAt(snapshot, key);
    if (!day || day.status === "unloaded") return { ...blank, unloaded: true };
    if (day.status !== "ready") return { ...blank, items: markers(day) };
    const times = day.rows.filter(isManagerService);
    const items = priorityMarkers(summaryMarkers({
      date: day.date, placeId: day.placeId, status: "ready", observances: day.observances,
      services: times, points: day.rows.filter((row) => row.kind === "point"),
    }));
    if (day.coverage !== "available") items.push({ title: "Coverage", label: "Unavailable", tone: "coverage" });
    return { items, times, empty: quietCopy(times, items, false), unloaded: false };
  }
  const summary = summaryAt(snapshot, key);
  if (!summary) return { ...blank, unloaded: true };
  const items = priorityMarkers(summaryMarkers(summary));
  if (summary.status === "unavailable") return { ...blank, items };
  if (!Array.isArray(summary.services)) return { ...blank, unloaded: true };
  const times = summary.services;
  return { items, times, empty: quietCopy(times, items, false), unloaded: false };
}

export function ManagerGridCell({
  dateKey, selected, today, out, week, showTimes, futureOnly, model, label, short, onSelect, onKeyDown,
}: {
  dateKey: string;
  selected: boolean;
  today: boolean;
  out: boolean;
  week: boolean;
  showTimes: boolean;
  futureOnly: boolean;
  model: ManagerCellModel;
  label: string;
  short: string;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const { visible, extra, hiddenStates } = bound(model.items, week ? "Week" : "Month");
  const compact = compactMarkers(model);
  const times = showTimes && week ? model.times : [];
  // A pinned service must keep its own start even if earlier rows fill the strip.
  const starts = times.length <= CHIP_LIMIT.Week ? times :
    [...times.filter((row) => row.state), ...times.filter((row) => !row.state)].slice(0, CHIP_LIMIT.Week);
  const serviceText = model.times.map((row) => [
    row.title, row.clock, row.state === "review" ? "Needs review" : row.state === "approved" ? "Approved" : "",
  ].filter(Boolean).join(" ")).join(", ");
  const summary = model.unloaded ? "Not loaded" : model.empty;
  const showQuiet = Boolean(summary) && (summary !== "Regular service" || (week && !showTimes));
  const aria = [
    label,
    futureOnly ? "Future dates only" : "",
    serviceText ? `Published service ${serviceText}` : "",
    ...model.items.filter((item) => item.tone === "point").map((item) => `${item.title} ${item.label}`),
    ...model.items.filter((item) => item.tone === "facility" || item.tone === "unavailable").map((item) => item.title),
    model.items.some((item) => item.tone === "coverage") ? "Coverage unavailable" : "",
    summary,
  ].filter(Boolean).join(", ");
  return (
    <button key={dateKey} type="button" className="oc-cell"
      aria-label={aria}
      aria-pressed={selected} aria-current={today ? "date" : undefined}
      data-out={out} tabIndex={selected ? 0 : -1}
      disabled={futureOnly}
      onClick={onSelect}
      onKeyDown={onKeyDown}>
      <span className="oc-num">{short}<b>{Number(dateKey.slice(-2))}</b></span>
      <span className="oc-dots">{compact.tones.map((tone) => <ManagerSymbol key={tone} tone={tone} />)}</span>
      {visible.map((item, index) => (
        <span key={index} className={"oc-chip " + item.tone}>
          <b><ManagerSymbol tone={item.tone} />{item.title}</b>
          {(STATUS.includes(item.tone) || (week && ["facility", "point"].includes(item.tone))) && <small>{item.label}</small>}
        </span>
      ))}
      {extra > 0 && <small className="oc-extra oc-extra-wide">+{extra} more{hiddenStates.map((item) => " · " + item.label)}</small>}
      {compact.extra > 0 && <small className="oc-extra oc-extra-compact">+{compact.extra} more</small>}
      {showQuiet && <small className={summary === "Regular service" ? "oc-muted oc-quiet" : "oc-muted"}>{summary}</small>}
      {times.length > 0 && (
        <span className="oc-times">{starts.map((row, index) => {
          const Icon = serviceIcons[row.kind];
          return <span key={index} className={row.kind} title={row.title}><Icon />{row.clock}</span>;
        })}
          {times.length > CHIP_LIMIT.Week && <small>+{times.length - CHIP_LIMIT.Week} starts</small>}
        </span>
      )}
    </button>
  );
}
