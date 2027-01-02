/** Display inputs only. The caller authorizes the exact Department, place and date.
 * A missing key means the day has not been read. Never expand it into a schedule.
 * Day positions use facility wall minutes for the drawing only. The server owns
 * the clock labels, service date, overnight placement, eligibility and all counts.
 */
export type CalendarView = "Month" | "Week" | "Day";
export type Selection = { date: string; placeId: string | null; view: CalendarView };
export type Place = { id: string; label: string };
export type WindowLabel = { hours: string; staffing?: string };
export type Plan = {
  gridLabel?: string;
  usualLabel?: string;
  title: string;
  state: "proposed" | "approved" | "review";
  usual: WindowLabel;
  alternative: WindowLabel;
  hoursNote: string;
  staffingNote?: string;
};
export type Entry = {
  id: string;
  title: string;
  kind: "breakfast" | "lunch" | "dinner" | "period" | "point" | "event" | "meeting" | "request" | "reminder";
  start: number;
  end?: number;
  clock: string;
  until?: string;
  place?: string;
  staffing?: string;
  note?: string;
  compare?: boolean;
  state?: "approved" | "review";
  /** No unambiguous wall-clock interval, so use the labelled agenda only. */
  textOnly?: boolean;
  linkedEntryId?: string;
  rooms?: readonly { id: string; label: string; hours: string; detail?: string; staffing?: string }[];
};
// Independently supplied calendar entries must never stand in for verified service.
export type EventEntry = Omit<Entry, "kind" | "rooms" | "staffing" | "compare"> & {
  kind: "meeting" | "event" | "request" | "reminder";
};
type DayKey = {
  date: string;
  placeId: string | null;
  observances: readonly string[];
};
export type CalendarDay = DayKey & (
  | { status: "unavailable" | "unloaded"; events?: readonly EventEntry[] }
  | {
    status: "ready";
    coverage: "available" | "unavailable";
    rows: readonly Entry[];
    plan?: Plan;
    withdrawn?: boolean;
    highlights?: readonly { title: string; hours: string; staffing?: string; state?: "approved" | "review" }[];
  }
);
export type CalendarDaySummary = {
  date: string;
  placeId: string | null;
  status: "ready" | "unavailable";
  observances?: readonly string[];
  services?: readonly {
    title: string;
    clock: string;
    kind: "breakfast" | "lunch" | "dinner" | "period";
    state?: "approved" | "review";
  }[];
  points?: readonly { title: string; clock: string }[];
};
export type Snapshot = {
  /** Change on any permission, Department, facility or data revision. */
  revision: string;
  today: string;
  timezone: string;
  department: string;
  places: readonly Place[];
  placeId: string | null;
  days: Readonly<Partial<Record<string, CalendarDay>>>;
  summaries?: Readonly<Partial<Record<string, CalendarDaySummary>>>;
  timesLabel?: string;
};
export type ManagerView = {
  minDate: string;
};
export function validDate(key: string): boolean {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(key)) return false;
  const d = new Date(key + "T00:00:00Z");
  return Number.isFinite(d.valueOf()) && iso(d) === key;
}
function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}
export function shiftDate(key: string, offset: number): string {
  const d = new Date(key + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + offset);
  return iso(d);
}
export function move(selection: Selection, step: -1 | 1): string {
  if (selection.view !== "Month") return shiftDate(selection.date, step * (selection.view === "Week" ? 7 : 1));
  const d = new Date(selection.date + "T00:00:00Z");
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step + 1, 0));
  target.setUTCDate(Math.min(target.getUTCDate(), d.getUTCDate()));
  return iso(target);
}
export function gridDates(key: string, view: CalendarView): string[] {
  if (view === "Day") return [key];
  const first = view === "Week" ? key : key.slice(0, 8) + "01";
  const d = new Date(first + "T00:00:00Z");
  const offset = (d.getUTCDay() + 6) % 7;
  const count = view === "Week" ? 7 : 7 * Math.ceil((offset + new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, 0)).getUTCDate()) / 7);
  return Array.from({ length: count }, (_, i) => shiftDate(first, i - offset));
}
export function matchesScope(snapshot: Snapshot, selection: Selection) {
  return Boolean(snapshot.revision && validDate(selection.date) && validDate(snapshot.today) &&
    snapshot.placeId === selection.placeId &&
    (selection.placeId === null || (selection.placeId && snapshot.places.filter(p => p.id === selection.placeId).length === 1)));
}
export function dayAt(snapshot: Snapshot, key: string): CalendarDay | undefined {
  const day = snapshot.days[key];
  if (!day || day.date !== key || day.placeId !== snapshot.placeId) return;
  if (day.status === "ready" && !(day.withdrawn && day.plan)) return day;
  // Discard stale operational fields, even if a failed read was spread over a previous day.
  const events = day.status === "ready" ? [] : (day.events ?? [])
    .filter(e => ["meeting", "event", "request", "reminder"].includes(e.kind))
    .map(({id, kind, title, start, end, clock, until, place, note, linkedEntryId}) =>
      ({id, kind, title, start, end, clock, until, place, note, linkedEntryId}));
  return { date: key, placeId: snapshot.placeId, observances: day.observances,
    status: day.status === "unloaded" ? "unloaded" : "unavailable", events };
}
export function planLabel(plan: Plan) {
  return plan.state === "review" ? "Needs review" : plan.state === "approved" ? "Approved" : "Proposed";
}
export function planTone(plan: Plan) {
  return plan.state === "review" ? "review" : plan.state;
}
export function rowTone(entry: Entry) {
  return entry.kind === "event" ? "facility" : entry.kind;
}
export function summaryAt(snapshot: Snapshot, key: string): CalendarDaySummary | undefined {
  const summary = snapshot.summaries?.[key];
  if (!summary || summary.date !== key || summary.placeId !== snapshot.placeId) return;
  if (summary.status === "unavailable") return { date: key, placeId: snapshot.placeId, status: "unavailable" };
  return summary;
}
export function summaryMarkers(summary?: CalendarDaySummary) {
  if (!summary) return [];
  if (summary.status === "unavailable") {
    return [{ title: "Day unavailable", label: "Hours unverified", tone: "unavailable" }];
  }
  const result = (summary.observances ?? []).map(title => ({ title, label: "All day", tone: "facility" }));
  for (const row of summary.services ?? []) {
    if (row.state) result.push({ title: row.title, label: row.state === "review" ? "Needs review" : "Approved", tone: row.state });
    else result.push({ title: row.title, label: row.clock, tone: row.kind });
  }
  for (const row of summary.points ?? []) {
    result.push({ title: row.title, label: row.clock, tone: "point" });
  }
  return result;
}
export function markers(day?: CalendarDay) {
  if (!day) return [];
  const result = day.observances.map(title => ({ title, label: "All day", tone: "facility" }));
  if (day.status === "unavailable") {
    result.push({ title: "Day unavailable", label: "Hours unverified", tone: "unavailable" });
  }
  if (day.status === "ready") {
    if (day.plan) result.push({ title: day.plan.gridLabel ?? day.plan.title, label: planLabel(day.plan), tone: planTone(day.plan) });
    if (!day.plan && !day.withdrawn) {
      for (const row of day.rows) {
        if (row.state) result.push({ title: row.title, label: row.state === "review" ? "Needs review" : "Approved", tone: row.state });
      }
    }
    if (day.coverage !== "available") result.push({ title: "Coverage", label: "Unavailable", tone: "unavailable" });
    if (day.withdrawn) result.push({ title: "Change withdrawn", label: "Usual hours", tone: "withdrawn" });
  }
  for (const row of day.status === "ready" ? day.rows : day.events ?? []) {
    if (["meeting", "event", "request", "reminder"].includes(row.kind)) {
      result.push({ title: row.title, label: row.clock, tone: rowTone(row) });
    }
  }
  return result;
}
export function railFor(rows: readonly Entry[]) {
  // Repeated hours and malformed ranges still have exact text in the agenda.
  if (!rows.length || rows.some(({start,end,textOnly}) => textOnly || !Number.isInteger(start) || start < 0 || start >= 2880 ||
      (end !== undefined && (!Number.isInteger(end) || end <= start || end > 2880)))) return null;
  const startHour = Math.floor(Math.min(...rows.map(r => r.start)) / 60);
  const endHour = Math.ceil(Math.max(...rows.map(r => r.end ?? r.start)) / 60);
  const step = Math.max(1, Math.ceil((endHour - startHour) / 6));
  return { origin: startHour * 60, span: 6 * step * 60, labels: Array.from({ length: 7 }, (_, i) => {
    const h = startHour + i * step;
    return `${h % 12 || 12} ${h % 24 < 12 ? "AM" : "PM"}${h >= 24 ? " +" + Math.floor(h / 24) : ""}`;
  }) };
}

export function managerCalendarHref(
  path: string,
  selection: { date: string; view: CalendarView; placeId: string | null },
): string {
  const params = new URLSearchParams();
  params.set("date", selection.date);
  params.set("view", selection.view);
  if (selection.placeId) params.set("place", selection.placeId);
  return `${path}?${params.toString()}`;
}
