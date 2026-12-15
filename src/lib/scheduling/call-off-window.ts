/**
 * A call-off marks a Shift absent for its whole planned window.
 * calledOffAt is when the absence was recorded. It does not start a partial shift.
 * Coverage, On-Duty Supervisor, and On-Call Coverage use this window.
 * The Assignment row stays. It stops counting while the window covers it.
 */

import {
  parseFacilityLocalScheduledStartOnDate,
  toServiceDateKey,
  facilityLocalDateToServiceDate,
} from "@/lib/operational-time";
import { resolveFacilityWindowInstants } from "@/lib/operational-time/local-window";
import { serviceDateWindow } from "@/lib/scheduling/operational-assignments/on-duty-supervisor";

export type CalledOffShift = {
  id?: string | null;
  employeeId: string;
  departmentId: string | null;
  serviceDateKey: string;
  plannedStart: string | null;
  plannedEnd: string | null;
};

export function previousServiceDateKey(serviceDateKey: string): string {
  const date = facilityLocalDateToServiceDate(serviceDateKey);
  date.setUTCDate(date.getUTCDate() - 1);
  return toServiceDateKey(date);
}

export function nextServiceDateKey(serviceDateKey: string): string {
  const date = facilityLocalDateToServiceDate(serviceDateKey);
  date.setUTCDate(date.getUTCDate() + 1);
  return toServiceDateKey(date);
}

/** Previous, current, and next service dates. Planning, the owner snapshot, and Runtime use this same set. */
export function coverageCallOffQueryDates(serviceDateKey: string): Date[] {
  return [previousServiceDateKey(serviceDateKey), serviceDateKey, nextServiceDateKey(serviceDateKey)].map((key) =>
    facilityLocalDateToServiceDate(key),
  );
}

export function calledOffShiftInterval(
  shift: Pick<CalledOffShift, "plannedStart" | "plannedEnd" | "serviceDateKey">,
  timeZone: string,
): { start: Date; end: Date } | null {
  const day = serviceDateWindow(shift.serviceDateKey, timeZone);
  if (!day) return null;
  if (shift.plannedStart && shift.plannedEnd) {
    const desired = {
      operationalDateKey: shift.serviceDateKey,
      startLocal: shift.plannedStart,
      endLocal: shift.plannedEnd,
      facilityTimezone: timeZone,
      // A Shift with equal endpoint clocks spans the following civil day.
      overnight: shift.plannedStart.trim().padStart(5, "0") === shift.plannedEnd.trim().padStart(5, "0"),
    };
    let window = resolveFacilityWindowInstants(desired);
    if (window && window.endsAt <= window.startsAt) {
      // A spring gap may map different requested clocks to reversed or equal instants.
      // Shift's existing end-at-or-before-start rule also applies to that case.
      window = resolveFacilityWindowInstants({ ...desired, overnight: true });
    }
    if (window) return { start: window.startsAt, end: window.endsAt };
  }
  const start = shift.plannedStart
    ? parseFacilityLocalScheduledStartOnDate(shift.plannedStart, shift.serviceDateKey, timeZone)
    : null;
  const end = shift.plannedEnd
    ? parseFacilityLocalScheduledStartOnDate(shift.plannedEnd, shift.serviceDateKey, timeZone)
    : null;
  return { start: start ?? day.start, end: end ?? day.end };
}

export function calledOffShiftCoversInstant(input: {
  plannedStart: string | null;
  plannedEnd: string | null;
  serviceDateKey: string;
  at: Date;
  timeZone: string;
}): boolean {
  const interval = calledOffShiftInterval(input, input.timeZone);
  if (!interval) return false;
  return input.at.getTime() >= interval.start.getTime() && input.at.getTime() < interval.end.getTime();
}

/**
 * The Assignment stops counting when this called-off Shift is the same Employee
 * and Department and the windows overlap. A Shift with no Department does not
 * change another Department's Coverage.
 */
export function calledOffShiftExcludesAssignment(input: {
  shift: CalledOffShift;
  assignment: {
    employeeId: string;
    departmentId: string;
    startsAt: Date | null;
    endsAt: Date | null;
    serviceDateKey: string;
  };
  timeZone: string;
}): boolean {
  if (input.shift.employeeId !== input.assignment.employeeId) return false;
  if (!input.shift.departmentId || input.shift.departmentId !== input.assignment.departmentId) {
    return false;
  }
  const shiftWindow = calledOffShiftInterval(input.shift, input.timeZone);
  const day = serviceDateWindow(input.assignment.serviceDateKey, input.timeZone);
  if (!shiftWindow || !day) return false;
  const assignmentStart = input.assignment.startsAt ?? day.start;
  const assignmentEnd = input.assignment.endsAt ?? day.end;
  return (
    shiftWindow.start.getTime() < assignmentEnd.getTime() &&
    assignmentStart.getTime() < shiftWindow.end.getTime()
  );
}

/**
 * Coverage counts an Assignment only when no called-off Shift in the same
 * Department covers it. Several matching Shifts still exclude the Assignment.
 * The Shift id is returned only when exactly one Shift establishes the link.
 */
export function assignmentCallOffExclusion(input: {
  employeeId: string;
  departmentId: string;
  startsAt: Date | null;
  endsAt: Date | null;
  serviceDateKey: string;
  callOffs: readonly CalledOffShift[];
  timeZone: string;
}): { excluded: boolean; shiftId: string | null; serviceDateKey: string | null } {
  const matches = input.callOffs.filter((shift) =>
    calledOffShiftExcludesAssignment({
      shift,
      assignment: {
        employeeId: input.employeeId,
        departmentId: input.departmentId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        serviceDateKey: input.serviceDateKey,
      },
      timeZone: input.timeZone,
    }),
  );
  if (matches.length === 0) return { excluded: false, shiftId: null, serviceDateKey: null };
  const identified = matches.filter((shift) => shift.id);
  const shiftIds = [...new Set(identified.map((shift) => shift.id).filter((id): id is string => Boolean(id)))];
  if (shiftIds.length !== 1) return { excluded: true, shiftId: null, serviceDateKey: null };
  const dates = [
    ...new Set(identified.filter((shift) => shift.id === shiftIds[0]).map((shift) => shift.serviceDateKey)),
  ];
  return {
    excluded: true,
    shiftId: shiftIds[0]!,
    serviceDateKey: dates.length === 1 ? dates[0]! : null,
  };
}
