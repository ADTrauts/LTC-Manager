import type { GoverningNeed } from "@/lib/calendar-activation/governing";
import {
  publishedCycleWindow,
  type CalendarDayCycle,
} from "@/lib/operational-cycles/calendar-day";
import {
  buildCyclesByStableKey,
  cycleLocationOwner,
} from "@/lib/operational-cycles/effective-cycle-spaces";
import { cycleAppliesToSpace } from "@/lib/operational-cycles/resolve-operational-cycle";
import { placeOnPeriod, placeWindow } from "@/lib/operational-cycles/period-placement";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import {
  formatFacilityLocalDate,
  getFacilityLocalParts,
  getFacilityServiceDate,
} from "@/lib/operational-time";

import { datedResponsibilityWindowsOverlap } from "@/lib/scheduling/operational-assignments/responsibility-window";
import type { PreviewAccess, PreviewPlace } from "./authority";
import { placeKey } from "./comparison";
import type { CalendarDay, Entry, Place, Snapshot } from "@/components/operational-calendar/calendar-model";

type Need = GoverningNeed;
type ScopePlace = PreviewPlace;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function civilShift(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function facilityTodayFromMinDate(minDate: string): string {
  return civilShift(minDate, -1);
}

function hour12(hour: number): { hour: number; period: "AM" | "PM" } {
  return { hour: hour % 12 === 0 ? 12 : hour % 12, period: hour >= 12 ? "PM" : "AM" };
}

export function formatManagerClock(hour: number, minute: number, extra = ""): string {
  const clock = hour12(hour);
  const base = minute === 0 ? `${clock.hour} ${clock.period}` : `${clock.hour}:${pad(minute)} ${clock.period}`;
  return extra ? `${base} · ${extra}` : base;
}

function dayOffset(serviceDate: string, localDate: string): number {
  const start = Date.parse(`${serviceDate}T00:00:00Z`);
  const current = Date.parse(`${localDate}T00:00:00Z`);
  return Math.round((current - start) / 86_400_000);
}

// Keep real instants for sorting and matching. Wall minutes are drawing coordinates only.
function displayClock(scope: PreviewAccess) {
  const { serviceDate, timezone } = scope;
  const cache = new Map<number, { start: number; clock: string; offset: number; ambiguous: boolean }>();
  const utcOffset = (at: number) => {
    const p = getFacilityLocalParts(new Date(at), timezone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
  };
  return (instant: Date) => {
    const at = instant.getTime();
    const prior = cache.get(at);
    if (prior) return prior;
    const p = getFacilityLocalParts(instant, timezone);
    const local = formatFacilityLocalDate(p);
    const delta = dayOffset(serviceDate, local);
    const offset = utcOffset(at);
    // Check both sides of a potential fold. Not every clock change is one hour.
    const ambiguous = [-86_400_000, 86_400_000].some((direction) => {
      const other = utcOffset(at + direction);
      return other !== offset && utcOffset(at + offset - other) === other;
    });
    const minutes = Math.floor(Math.abs(offset) / 60_000);
    const zone = `UTC${offset < 0 ? "-" : "+"}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
    const extra = [
      delta === 0 ? "" : delta === 1 ? "next day" : delta === -1 ? "previous day" : local,
      ambiguous ? zone : "",
    ].filter(Boolean).join(" · ");
    const result = { start: delta * 1440 + p.hour * 60 + p.minute,
      clock: formatManagerClock(p.hour, p.minute, extra), offset, ambiguous };
    cache.set(at, result);
    return result;
  };
}

function mealKind(cycle: OperationalCycleDefinition): Entry["kind"] {
  if (cycle.mealType === "BREAKFAST") return "breakfast";
  if (cycle.mealType === "LUNCH") return "lunch";
  if (cycle.mealType === "DINNER") return "dinner";
  return "period";
}

export function staffingLabel(need: Pick<Need, "requiredCount" | "roleLabel">): string {
  const { roleLabel, requiredCount } = need;
  const suffix = requiredCount === 1 || /s$/i.test(roleLabel) ? ""
    : /^[A-Z]+$/.test(roleLabel) ? " positions" : "s";
  return `${requiredCount} ${roleLabel}${suffix} required`;
}

// A partial requirement belongs to the civil day of its saved bound. A Phase
// placed after midnight may be on a different day. Never move the saved time.
function conflictsWithService(need: Need, startsAt: Date, endsAt: Date, timezone: string): boolean {
  const from = need.startsAt ? new Date(need.startsAt) : null;
  const until = need.endsAt ? new Date(need.endsAt) : null;
  if ((from && !(from < endsAt)) || (until && !(until > startsAt))) return true;
  if (from && until) return !(from < until);
  const bound = from ?? until;
  if (!bound) return false;
  return !datedResponsibilityWindowsOverlap(
    { serviceDate: getFacilityServiceDate(timezone, bound), startsAt: from, endsAt: until },
    { serviceDate: getFacilityServiceDate(timezone, startsAt), startsAt, endsAt },
    timezone,
  );
}

function windowsMatch(need: Need, startsAt: Date, endsAt: Date): boolean {
  return Boolean(need.startsAt && need.endsAt &&
    Date.parse(need.startsAt) === startsAt.getTime() && Date.parse(need.endsAt) === endsAt.getTime());
}

function scopedLocations(scope: PreviewAccess, selected: ScopePlace | null) {
  const units = new Map(scope.places.filter(p => p.kind === "UNIT").map(p => [p.id, p]));
  const spaces = new Map(scope.places.filter(p => p.kind === "SPACE").map(p => [p.id, p]));
  function visible(p: ScopePlace) {
    if (!selected) return true;
    if (selected.kind === "SPACE") return p.kind === "SPACE" && p.id === selected.id;
    return (p.kind === "UNIT" ? p.id : p.unitId) === selected.id;
  }
  function target(n: Need) {
    const p = n.spaceId ? spaces.get(n.spaceId) : n.unitId ? units.get(n.unitId) : undefined;
    return p && visible(p) ? p : undefined;
  }
  const visibleSpaces = [...spaces.values()].filter(visible);
  const visibleUnits = [...units.values()].filter(visible);
  return { units, visibleSpaces, visibleUnits, target };
}

export function projectManagerDay(input: {
  scope: PreviewAccess;
  selected: ScopePlace | null;
  cycles: readonly (CalendarDayCycle & { runUsual?: { startsAt: string; endsAt: string } })[];
  needs: readonly Need[] | null;
  reviewRequired: boolean;
  coverage: "available" | "unavailable";
}): Extract<CalendarDay, { status: "ready" }> {
  const { scope, selected, cycles } = input;
  const { timezone, serviceDate } = scope;
  const clock = displayClock(scope);
  const { units, visibleSpaces, visibleUnits, target } = scopedLocations(scope, selected);
  const needs = input.coverage === "available" ? (input.needs ?? []).filter(n => target(n)) : [];
  const byKey = buildCyclesByStableKey(cycles);
  const entries: { at: number; row: Entry }[] = [];
  const highlights: { title: string; hours: string; staffing?: string; state?: "approved" | "review" }[] = [];
  let plan: Extract<CalendarDay, { status: "ready" }>["plan"];
  const attached = new Set<Need>();
  let coverage = input.coverage;
  const displayLabels = (rooms: ScopePlace[]) =>
    rooms.length <= 1 ? rooms.map(p => p.label).join(" · ") : `${rooms.length} locations`;

  for (const cycle of cycles) {
    const parent = cycle.parentStableKey ? byKey.get(cycle.parentStableKey) : undefined;
    const parentWindow = parent ? publishedCycleWindow(parent, serviceDate, timezone) : null;
    if (cycle.nodeKind === "KEY_TIME") {
      const department = cycle.keyPointGrain === "DEPARTMENT";
      if (department && selected) continue;
      for (const group of cycle.keyTimeGroups) {
        const rooms = department ? [] : visibleSpaces.filter(p => group.spaceIds.includes(p.id));
        if (!department && !rooms.length) continue;
        const at = placeOnPeriod(group.dueLocal, serviceDate, timezone, parentWindow);
        if (!at) throw new Error("Calendar time unavailable");
        const due = clock(at);
        entries.push({ at: at.getTime(), row: {
          id: `point:${entries.length}`, title: cycle.label, kind: "point",
          start: due.start, clock: due.clock, place: department ? scope.departmentName : displayLabels(rooms),
          ...(due.ambiguous ? { textOnly: true } : {}),
          ...(rooms.length > 1 ? { rooms: rooms.map(p => ({ id: placeKey(p), label: p.label, hours: due.clock })) } : {}),
        } });
      }
      continue;
    }
    const owner = cycleLocationOwner(cycle, byKey);
    if (!owner) throw new Error("Calendar location unavailable");
    // Calendar Coverage treats an explicitly assigned actionable Unit as covering its Spaces.
    const coversUnit = (id: string) => units.has(id) && (owner.locationMode === "ALL_DEPARTMENT_UNITS" ||
      (owner.locationMode === "EXPLICIT_UNITS" && owner.unitIds.includes(id)));
    const rooms = visibleSpaces.filter(p => cycleAppliesToSpace(cycle, p.id, byKey) ||
      (p.unitId && coversUnit(p.unitId)));
    const groups = visibleUnits.filter(p => coversUnit(p.id));
    if (!rooms.length && !groups.length) continue;
    const window = parentWindow && cycle.startLocal && cycle.endLocal && !cycle.calendarApproval
      ? placeWindow(cycle.startLocal, cycle.endLocal, cycle.overnight, serviceDate, timezone, parentWindow)
      : publishedCycleWindow(cycle, serviceDate, timezone);
    if (!window || window.endsAt <= window.startsAt) throw new Error("Calendar hours unavailable");
    const { startsAt, endsAt } = window;
    const start = clock(startsAt);
    const end = clock(endsAt);
    const hours = `${start.clock} – ${end.clock}`;
    const applicable = needs.filter(n => n.cycleStableKey === cycle.stableKey &&
      (n.spaceId ? rooms.some(p => p.id === n.spaceId) : groups.some(p => p.id === n.unitId)));
    if (applicable.some(n => conflictsWithService(n, startsAt, endsAt, timezone))) {
      coverage = "unavailable";
    }
    const exact = applicable.filter(n => windowsMatch(n, startsAt, endsAt));
    exact.forEach(n => attached.add(n));
    const locations = [...rooms, ...groups.filter(p => !rooms.some(room => room.unitId === p.id))];
    const details = rooms.length > 1 ? rooms.map(room => {
      const staffing = exact.filter(n => n.spaceId === room.id).map(staffingLabel).join(" · ");
      return { id: placeKey(room), label: room.label, hours, ...(staffing ? { staffing } : {}) };
    }) : undefined;
    const staffing = exact.map(n => {
      const location = target(n)!;
      // A single visible Space can still have a separate Unit-wide requirement.
      const alreadyNamed = locations.length === 1 && placeKey(locations[0]!) === placeKey(location);
      return alreadyNamed ? staffingLabel(n) : `${location.label} · ${staffingLabel(n)}`;
    }).join(" · ");
    const state = cycle.calendarApproval
      ? cycle.calendarApproval.reviewRequired || input.reviewRequired ? "review" : "approved"
      : undefined;
    const note = state === "review" ? "Needs review" : state === "approved" ? "Approved" : undefined;
    const place = displayLabels(locations);
    if (state && cycle.runUsual && scope.runToday && cycle.calendarApproval?.timezone === timezone) {
      // Only form the comparison after the approved row survived location scoping.
      // The current Coverage count cannot describe the period it replaced.
      const from = clock(new Date(cycle.runUsual.startsAt));
      const until = clock(new Date(cycle.runUsual.endsAt));
      plan = {
        title: cycle.label, state, hoursNote: place, usualLabel: "Usual hours",
        usual: { hours: from.clock + " – " + until.clock },
        alternative: { hours },
      };
    } else if (note && state) highlights.push({ title: note, hours: `${cycle.label} · ${place} · ${hours}`, state });
    entries.push({ at: startsAt.getTime(), row: {
      id: `period:${entries.length}`, title: cycle.label, kind: mealKind(cycle),
      start: start.start, end: end.start, clock: start.clock, until: end.clock, place,
      ...(start.ambiguous || end.ambiguous || start.offset !== end.offset ? { textOnly: true } : {}),
      ...(details ? { rooms: details } : {}),
      ...(note && state ? { note, state } : {}),
      ...(staffing ? { staffing } : {}),
    } });
  }

  if (coverage === "available") {
    for (const need of needs) {
      if (attached.has(need)) continue;
      const start = need.startsAt ? clock(new Date(need.startsAt)).clock : null;
      const end = need.endsAt ? clock(new Date(need.endsAt)).clock : null;
      const hours = start && end ? `${start} – ${end}` : start ? `From ${start}`
        : end ? `Until ${end}` : "Untimed requirement";
      const title = [target(need)!.label, need.cycleLabel].filter(Boolean).join(" · ");
      highlights.push({ title, hours, staffing: staffingLabel(need) });
    }
  }
  entries.sort((a, b) => a.at - b.at || a.row.title.localeCompare(b.row.title));
  const rows = entries.map(({ row }) => {
    if (coverage === "unavailable") {
      delete row.staffing;
      row.rooms?.forEach(room => { delete room.staffing; });
    }
    return row;
  });
  return {
    date: serviceDate, placeId: selected ? placeKey(selected) : null,
    observances: scope.observances.map(row => row.label),
    status: "ready", coverage, rows,
    ...(plan ? { plan } : {}),
    ...(highlights.length ? { highlights } : {}),
  };
}

export function managerPlaces(places: readonly ScopePlace[]): Place[] {
  return places.map((place) => ({ id: placeKey(place), label: place.label }));
}

export function unavailableDay(scope: PreviewAccess, selected: ScopePlace | null): CalendarDay {
  return {
    date: scope.serviceDate,
    placeId: selected ? placeKey(selected) : null,
    observances: scope.observances.map((row) => row.label),
    status: "unavailable",
  };
}

export function managerSnapshot(input: {
  revision: string;
  scope: PreviewAccess;
  selected: ScopePlace | null;
  day: CalendarDay;
  summaries?: Snapshot["summaries"];
}): Snapshot {
  return {
    revision: input.revision,
    today: input.scope.runToday ?? facilityTodayFromMinDate(input.scope.minDate),
    timezone: input.scope.timezone,
    department: input.scope.departmentName,
    places: managerPlaces(input.scope.places),
    placeId: input.selected ? placeKey(input.selected) : null,
    days: { [input.scope.serviceDate]: input.day },
    ...(input.summaries && Object.keys(input.summaries).length ? { summaries: input.summaries } : {}),
    timesLabel: "Service times",
  };
}
