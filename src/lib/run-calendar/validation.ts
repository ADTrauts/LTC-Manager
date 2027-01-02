import { z } from "zod";

import type { CalendarDraft } from "@/components/operational-calendar/calendar-composer";
import { shiftDate, validDate } from "@/components/operational-calendar/calendar-model";

// Browser form constraints are repeated at the trust boundary. PostgreSQL JSONB
// cannot store NUL or unpaired surrogates. Keep line breaks only in long text.
const singleLine = (limit: number) => z.string().max(limit + 32).trim().max(limit)
  .refine(value => !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value));
const longText = z.string().max(1100).transform(value => value.replace(/\r\n?/g, "\n").trim())
  .refine(value => value.length <= 550 && !/[\p{Cc}\p{Cs}]/u.test(value.replace(/[\n\t]/g, "")));
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const shape = z.strictObject({
  kind: z.enum(["meeting", "event", "request", "reminder"]),
  date: z.string().length(10).refine(validDate),
  title: singleLine(90).refine(value => value.length > 0),
  start: clock,
  end: clock.optional(),
  location: singleLine(100).optional(),
  guests: z.number().int().min(1).max(5000).optional(),
  note: longText.optional(),
  support: z.boolean().optional(),
  templateId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
  organizer: singleLine(120).optional(),
  recipient: singleLine(120).optional(),
  instructions: longText.optional(),
  deliveryTime: clock.optional(),
  attendees: singleLine(180).optional(),
  repeat: z.enum(["once", "weekly", "daily", "biweekly"]).optional(),
  visibility: z.enum(["personal", "team"]).optional(),
});

/** Return a new, minimal JSON value. A template is a copy, never a link or a grant.
 * Free-text names are descriptions only. The authenticated store owns the scope.
 */
export function parseCalendarDraft(value: unknown): CalendarDraft | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if ((prototype !== null && prototype !== Object.prototype) || Object.hasOwn(value, "__proto__")) return null;
  const parsed = shape.safeParse(value);
  if (!parsed.success) return null;
  const input = parsed.data;
  const { kind, title, date, start } = input;
  const support = kind === "request" || input.support === true;
  const draft: CalendarDraft = { kind, title, date, start, support };
  if (input.location) draft.location = input.location;
  if (kind !== "request" && input.note) draft.note = input.note;

  if (kind === "reminder") {
    if (support) return null;
    draft.visibility = input.visibility ?? "personal";
    return draft;
  }

  // Never allow an explicitly private reminder to become a team entry by
  // changing its kind. Organizers cannot send requests just by naming a team.
  if (input.visibility !== undefined || !input.location) return null;
  if (input.organizer) draft.organizer = input.organizer;
  if (kind === "request" && input.support === false) return null;
  if (kind === "event" || kind === "meeting") {
    if (!input.end || input.end <= start) return null;
    draft.end = input.end;
    if (kind === "event" && input.guests !== undefined) draft.guests = input.guests;
    if (kind === "meeting") {
      if (input.attendees) draft.attendees = input.attendees;
      draft.repeat = input.repeat ?? "once";
      if (support && draft.repeat !== "once") return null;
    }
  }

  if (support) {
    if (!input.organizer || !input.recipient || !input.instructions ||
        input.organizer.toLowerCase() === input.recipient.toLowerCase()) return null;
    draft.recipient = input.recipient;
    draft.instructions = input.instructions;
    if (kind !== "request") {
      if (!input.deliveryTime || input.deliveryTime > start) return null;
      draft.deliveryTime = input.deliveryTime;
    }
  }
  return draft;
}

/** Expand civil dates, never elapsed hours. The store validates every occurrence
 * against the operator period, facility clock and local time zone before writing.
 */
export function occurrenceDates(draft: CalendarDraft): string[] {
  if (!validDate(draft.date)) return [];
  if (draft.kind !== "meeting" || !draft.repeat || draft.repeat === "once") return [draft.date];
  if (draft.support) return [];
  const step = { daily: 1, weekly: 7, biweekly: 14 }[draft.repeat];
  if (!step) return [];
  const dates = Array.from({ length: step === 1 ? 5 : 4 }, (_, i) => shiftDate(draft.date, i * step));
  return dates.every(validDate) ? dates : [];
}
