import {
  facilityLocalDateToServiceDate,
  parseFacilityLocalScheduledStartOnDate,
  toServiceDateKey,
} from "@/lib/operational-time";

import { resolveCycleWindowInstants } from "./cycle-windows";

/** Next civil service date after a YYYY-MM-DD key. */
export function nextServiceDate(dateKey: string): string {
  const date = facilityLocalDateToServiceDate(dateKey);
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + 1);
  return toServiceDateKey(next);
}

/**
 * Place a local clock time on a period window.
 * A time before the parent start that lands inside the overnight window belongs
 * to the following civil morning. Stored expectations stay on the service date
 * and do not use this rule.
 */
export function placeOnPeriod(
  local: string,
  operationalDateKey: string,
  facilityTimezone: string,
  parent: { startsAt: Date; endsAt: Date } | null,
): Date | null {
  const direct = parseFacilityLocalScheduledStartOnDate(local, operationalDateKey, facilityTimezone);
  if (!direct) return null;
  if (!parent) return direct;
  if (direct.getTime() >= parent.startsAt.getTime() && direct.getTime() <= parent.endsAt.getTime()) return direct;
  if (direct.getTime() < parent.startsAt.getTime()) {
    const shifted = parseFacilityLocalScheduledStartOnDate(local, nextServiceDate(operationalDateKey), facilityTimezone);
    if (shifted && shifted.getTime() >= parent.startsAt.getTime() && shifted.getTime() <= parent.endsAt.getTime()) {
      return shifted;
    }
  }
  return direct;
}

export function placeWindow(
  startLocal: string,
  endLocal: string,
  overnight: boolean,
  operationalDateKey: string,
  facilityTimezone: string,
  parent: { startsAt: Date; endsAt: Date } | null,
): { startsAt: Date; endsAt: Date } | null {
  const resolve = (dateKey: string) =>
    resolveCycleWindowInstants({
      operationalDateKey: dateKey,
      startLocal,
      endLocal,
      overnight,
      facilityTimezone,
    });
  const direct = resolve(operationalDateKey);
  if (!direct) return null;
  if (!parent) return direct;
  const inside =
    direct.startsAt.getTime() >= parent.startsAt.getTime() && direct.endsAt.getTime() <= parent.endsAt.getTime() + 1000;
  if (inside) return direct;
  if (direct.endsAt.getTime() <= parent.startsAt.getTime()) {
    const shifted = resolve(nextServiceDate(operationalDateKey));
    if (
      shifted &&
      shifted.startsAt.getTime() >= parent.startsAt.getTime() &&
      shifted.startsAt.getTime() < parent.endsAt.getTime()
    ) {
      return shifted;
    }
  }
  return direct;
}
