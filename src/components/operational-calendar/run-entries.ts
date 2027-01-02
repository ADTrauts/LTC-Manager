import { dayAt, gridDates, matchesScope, type EventEntry, type Selection, type Snapshot } from "./calendar-model";
import type { CalendarRecord } from "@/lib/run-calendar/store";

function wallMinutes(text: string) {
  const [hour, minute] = text.split(":").map(Number);
  return hour * 60 + minute;
}
export function eventClock(text: string) {
  const [hour, minute] = text.split(":");
  return (Number(hour) % 12 || 12) + ":" + minute + (Number(hour) < 12 ? " AM" : " PM");
}

/** Entries are department-scoped. A typed room name never grants a location match.
 * Keep events separate from service summaries, including on unavailable days. */
export function withCalendarEntries(source: Snapshot, selection: Selection, records: CalendarRecord[]) {
  const events: Record<string, EventEntry[]> = {};
  const visible = new Set(gridDates(selection.date, selection.view));
  if (!matchesScope(source, selection) || selection.placeId) return {snapshot:source, events};
  for (const {id,values:v} of records) {
    if (!visible.has(v.date) || v.date < source.today) continue;
    (events[v.date] ??= []).push({
      id: "calendar:" + id, kind:v.kind, title:v.title, start:wallMinutes(v.start), clock:eventClock(v.start),
      ...(v.end && {end:wallMinutes(v.end), until:eventClock(v.end)}),
      place:v.location,
    });
  }
  const additions = events[selection.date];
  const day = dayAt(source, selection.date);
  if (!day || !additions?.length) return {snapshot:source, events};
  const combined = day.status === "ready"
    ? {...day,rows:[...day.rows,...additions].sort((a,b) => a.start-b.start)}
    : {...day,events:additions};
  return {events,snapshot:{...source,days:{...source.days,[selection.date]:combined}}};
}
