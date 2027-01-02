import { isDeepStrictEqual } from "node:util";
import { Prisma, type PrismaClient } from "@prisma/client";

import type { CalendarDraft, CalendarTemplate } from "@/components/operational-calendar/calendar-composer";
import { gridDates, validDate, type Selection } from "@/components/operational-calendar/calendar-model";
import { isFacilityScopedSession, type FacilitySession } from "@/lib/auth";
import {
  authorizeRunCalendar, previewDateGoverned, PreviewAccessError, type PreviewAccess,
} from "@/lib/calendar-preview/authority";
import {
  authorizedPlace, MANAGER_CALENDAR_VIEWS, managerCalendarEnabled,
} from "@/lib/calendar-preview/manager-calendar-access";
import { facilityOperationsAreSuspended } from "@/lib/facility-operations-suspension";
import {
  facilityLocalDateToServiceDate, formatFacilityLocalDate, getFacilityLocalParts,
  parseFacilityLocalScheduledStartOnDate, toServiceDateKey,
} from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";

import { occurrenceDates, parseCalendarDraft } from "./validation";

export type CalendarRecord = { id: string; values: CalendarDraft; canCancel: boolean };
export type CalendarEntryResult =
  | { status: "ready"; entries: CalendarRecord[]; templates: CalendarTemplate[] }
  | { status: "unavailable" }
  | { status: "denied" };
export type CalendarChangeResult = {
  status: "saved" | "denied" | "invalid" | "unavailable" | "conflict";
};

type Change =
  | { action: "create"; requestId: string; values: CalendarDraft }
  | { action: "template"; name: string; values: CalendarDraft }
  | { action: "cancel"; id: string; date: string };

const requestPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const labels = { meeting: "Meeting", event: "Event", reminder: "Reminder", request: "Service request" };

function parseChange(value: unknown): Change | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const exact = (...fields: string[]) => Object.keys(row).length === fields.length &&
    fields.every(field => Object.hasOwn(row, field));
  if (row.action === "cancel") {
    if (!exact("action", "id", "date") || typeof row.id !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(row.id) || typeof row.date !== "string" || !validDate(row.date)) return null;
    return { action: row.action, id: row.id, date: row.date };
  }
  const values = parseCalendarDraft(row.values);
  if (!values) return null;
  if (row.action === "create" && exact("action", "requestId", "values") &&
      typeof row.requestId === "string" && requestPattern.test(row.requestId)) {
    return { action: row.action, requestId: row.requestId.toLowerCase(), values };
  }
  if (row.action === "template" && exact("action", "name", "values") && typeof row.name === "string") {
    const name = row.name.trim();
    if (name && name.length <= 90 && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) {
      return { action: row.action, name, values };
    }
  }
  return null;
}

function enabled(session: FacilitySession) {
  return managerCalendarEnabled() && !!session && session.accessKind === undefined &&
    isFacilityScopedSession(session) && session.authKind === "user" && session.authMethod === "PASSWORD" &&
    typeof session.uid === "string" && !!session.uid.trim();
}

function partition({ facilityId, departmentId, operatorPeriodId }: PreviewAccess) {
  return { facilityId, departmentId, operatorPeriodId };
}

function audience(values: CalendarDraft) {
  return values.kind === "reminder" && values.visibility !== "team" ? "personal" : "team";
}

// A support request is a record on this manager's own Calendar. An entered
// recipient is descriptive text, never authority to write to another Department.
function organizerMatches(values: CalendarDraft, scope: PreviewAccess) {
  if (values.kind !== "request" && !values.support && values.organizer === undefined) return true;
  return values.organizer === scope.departmentName;
}

function wallTime(date: string, clock: string, timezone: string) {
  const value = parseFacilityLocalScheduledStartOnDate(clock, date, timezone);
  if (!value) return null;
  // Reject spring-forward gaps instead of silently moving an appointment.
  const parts = getFacilityLocalParts(value, timezone);
  return formatFacilityLocalDate(parts) === date &&
    parts.hour === Number(clock.slice(0, 2)) && parts.minute === Number(clock.slice(3)) ? value : null;
}

function beforeStart(values: CalendarDraft, scope: PreviewAccess) {
  const start = wallTime(values.date, values.start, scope.timezone);
  return !!start && start > scope.asOf;
}

function validNewOccurrence(values: CalendarDraft, scope: PreviewAccess) {
  const start = wallTime(values.date, values.start, scope.timezone);
  if (!start || start <= scope.asOf) return false;
  if (values.end) {
    const end = wallTime(values.date, values.end, scope.timezone);
    if (!end || end <= start) return false;
  }
  if (values.deliveryTime) {
    const due = wallTime(values.date, values.deliveryTime, scope.timezone);
    if (!due || due <= scope.asOf || due > start) return false;
  }
  return true;
}

function storedValues(row: { values: unknown; kind: string; visibility: string; serviceDate: Date }) {
  const values = parseCalendarDraft(row.values);
  if (!values || row.kind !== values.kind || row.visibility !== audience(values) ||
      toServiceDateKey(row.serviceDate) !== values.date) return null;
  return values;
}

/** Independent from published hours. Authorize the selection again here so a
 * stale page cannot confer access to the entry or personal template stores. */
export async function readCalendarEntries(
  session: FacilitySession,
  departmentId: string,
  selection: Selection,
  db: PrismaClient = prisma,
  asOf: Date = new Date(),
): Promise<CalendarEntryResult> {
  if (!enabled(session)) return { status: "denied" };
  if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) return { status: "unavailable" };
  if (!selection || typeof selection.date !== "string" || !validDate(selection.date) ||
      !MANAGER_CALENDAR_VIEWS.includes(selection.view)) return { status: "unavailable" };
  const { date, view, placeId } = selection;
  const ownerId = session.uid;
  const now = new Date(asOf.getTime());
  try {
    return await db.$transaction(async (tx): Promise<CalendarEntryResult> => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const scope = await authorizeRunCalendar(tx, session, departmentId, date, now);
      if (authorizedPlace(scope.places, placeId) === "invalid") return { status: "denied" };
      const suspended = await facilityOperationsAreSuspended(tx, scope.facilityId);
      const where = partition(scope);
      const dates = gridDates(date, view).filter(key => previewDateGoverned(scope, key));
      const entries: CalendarRecord[] = [];
      // Free-text locations do not grant or imply a Unit/Space association.
      if (placeId === null && dates.length) {
        const rows = await tx.runCalendarEntry.findMany({
          where: { ...where, cancelledAt: null, serviceDate: { in: dates.map(facilityLocalDateToServiceDate) },
            OR: [{ visibility: "team" }, { visibility: "personal", ownerId }] },
          select: { id: true, kind: true, ownerId: true, visibility: true, serviceDate: true, values: true },
          orderBy: [{ serviceDate: "asc" }, { id: "asc" }],
        });
        for (const row of rows) {
          const values = storedValues(row);
          if (!values || !dates.includes(values.date) || (row.visibility !== "team" && row.ownerId !== ownerId)) {
            return { status: "unavailable" };
          }
          entries.push({ id: row.id, values, canCancel: !suspended && row.ownerId === ownerId && beforeStart(values, scope) });
        }
        entries.sort((a, b) => a.values.date.localeCompare(b.values.date) || a.values.start.localeCompare(b.values.start));
      }
      const personal = await tx.runCalendarTemplate.findMany({
        where: { ...where, ownerId }, select: { id: true, name: true, values: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      });
      const templates: CalendarTemplate[] = [];
      for (const row of personal) {
        const values = parseCalendarDraft(row.values);
        if (!values) return { status: "unavailable" };
        templates.push({
          id: row.id, name: row.name, description: labels[values.kind] + " · " + values.title,
          values: { ...values, date },
        });
      }
      return { status: "ready", entries, templates };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 });
  } catch (error) {
    return { status: error instanceof PreviewAccessError && error.code === "FORBIDDEN" ? "denied" : "unavailable" };
  }
}

async function save(
  tx: Prisma.TransactionClient, session: FacilitySession, departmentId: string, input: Change, now: Date,
): Promise<CalendarChangeResult> {
  const date = input.action === "cancel" ? input.date : input.values.date;
  const scope = await authorizeRunCalendar(tx, session, departmentId, date, now);
  if (await facilityOperationsAreSuspended(tx, scope.facilityId)) return { status: "denied" };
  const owner = { ...partition(scope), ownerId: session.uid };

  if (input.action === "cancel") {
    const where = { ...owner, id: input.id, serviceDate: facilityLocalDateToServiceDate(date), cancelledAt: null };
    const row = await tx.runCalendarEntry.findFirst({
      where, select: { kind: true, visibility: true, values: true, serviceDate: true },
    });
    if (!row) return { status: "denied" };
    const values = storedValues(row);
    if (!values || !beforeStart(values, scope)) return { status: "denied" };
    const result = await tx.runCalendarEntry.updateMany({ where, data: { cancelledAt: now } });
    return { status: result.count === 1 ? "saved" : "conflict" };
  }
  if (!organizerMatches(input.values, scope)) return { status: "invalid" };
  if (input.action === "template") {
    const where = { ...owner, name: input.name };
    const current = await tx.runCalendarTemplate.findFirst({ where, select: { values: true } });
    if (current) {
      return { status: isDeepStrictEqual(parseCalendarDraft(current.values), input.values) ? "saved" : "conflict" };
    }
    await tx.runCalendarTemplate.create({ data: { ...where, values: input.values }, select: { id: true } });
    return { status: "saved" };
  }

  const dates = occurrenceDates(input.values);
  if (!dates.length || dates[0] !== date || new Set(dates).size !== dates.length) return { status: "invalid" };
  const series = { ...owner, seriesId: input.requestId };
  const occurrences = dates.map(day => ({ ...input.values, date: day }));
  // The entire series must be authorized before any insert. Even the last
  // repeat can cross a different operator's start date.
  for (const day of dates) {
    if (!previewDateGoverned(scope, day)) return { status: "denied" };
  }
  // Even an old, canceled or moved series reserves its key. Inspect only the
  // count first, then load payloads exclusively for the authorized occurrence dates.
  const count = await tx.runCalendarEntry.count({ where: series });
  if (count) {
    if (count !== occurrences.length) return { status: "conflict" };
    const prior = await tx.runCalendarEntry.findMany({
      where: { ...series, serviceDate: { in: dates.map(facilityLocalDateToServiceDate) } },
      select: { kind: true, visibility: true, serviceDate: true, values: true, cancelledAt: true },
      orderBy: { serviceDate: "asc" },
    });
    const matches = prior.length === occurrences.length && prior.every((row, i) =>
      !row.cancelledAt && isDeepStrictEqual(storedValues(row), occurrences[i]));
    return { status: matches ? "saved" : "conflict" };
  }
  if (!occurrences.every(values => validNewOccurrence(values, scope))) return { status: "invalid" };
  const result = await tx.runCalendarEntry.createMany({
    data: occurrences.map(values => ({
      ...series, kind: values.kind, visibility: audience(values),
      serviceDate: facilityLocalDateToServiceDate(values.date), values,
    })),
  });
  if (result.count !== occurrences.length) throw new Error("Incomplete Calendar series");
  return { status: "saved" };
}

export async function saveCalendarChange(
  session: FacilitySession,
  departmentId: string,
  change: unknown,
  db: PrismaClient = prisma,
  asOf: Date = new Date(),
): Promise<CalendarChangeResult> {
  if (!enabled(session)) return { status: "denied" };
  if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) return { status: "unavailable" };
  const input = parseChange(change);
  if (!input) return { status: "invalid" };
  const now = new Date(asOf.getTime());
  // Only known rollbacks are retried. A concurrent duplicate is read back
  // under the same authority and must match the complete normalized series.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await db.$transaction(tx => save(tx, session, departmentId, input, now), {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000,
      });
    } catch (error) {
      if (error instanceof PreviewAccessError) {
        return { status: error.code === "INVALID_DATE" ? "invalid" : "denied" };
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === "P2002" || error.code === "P2034")) {
        if (attempt === 0) continue;
        return { status: "conflict" };
      }
      return { status: "unavailable" };
    }
  }
  return { status: "conflict" };
}
