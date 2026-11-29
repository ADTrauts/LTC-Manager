import { parseFacilityLocalScheduledStartOnDate } from "./build-operational-time-context";
import { resolveFacilityTimezone } from "./resolve-facility-timezone";
import { facilityLocalDateToServiceDate, toServiceDateKey } from "./service-date";

const HH_MM = /^(\d{1,2}):(\d{2})$/;

export type ParsedLocalTime = {
  hours: number;
  minutes: number;
};

/** Parse facility-local `HH:mm` (or `H:mm`). Returns null when unreadable. */
export function parseLocalTime(value: string | null | undefined): ParsedLocalTime | null {
  if (!value?.trim()) return null;
  const match = HH_MM.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

/** Format parsed local time as zero-padded `HH:mm`. */
export function formatLocalTime(parsed: ParsedLocalTime): string {
  return `${String(parsed.hours).padStart(2, "0")}:${String(parsed.minutes).padStart(2, "0")}`;
}

/**
 * True when a local window spans midnight: overnight flag, or endLocal is
 * strictly before startLocal on the clock.
 */
export function isStructurallyOvernight(
  startLocal: string,
  endLocal: string,
  overnight: boolean,
): boolean {
  if (overnight) return true;
  const start = parseLocalTime(startLocal);
  const end = parseLocalTime(endLocal);
  if (!start || !end) return overnight;
  const startMin = start.hours * 60 + start.minutes;
  const endMin = end.hours * 60 + end.minutes;
  return endMin < startMin;
}

/**
 * Resolve local start/end instants for an explicit service date in the facility timezone.
 * When overnight (or end < start structurally), end falls on the next facility-local day.
 */
export function resolveFacilityWindowInstants(input: {
  operationalDateKey: string;
  startLocal: string;
  endLocal: string;
  overnight?: boolean;
  facilityTimezone?: string | null;
}): { startsAt: Date; endsAt: Date } | null {
  const timezone = resolveFacilityTimezone(input.facilityTimezone);
  const overnight = isStructurallyOvernight(
    input.startLocal,
    input.endLocal,
    input.overnight ?? false,
  );

  const serviceDate = facilityLocalDateToServiceDate(input.operationalDateKey);
  const startsAt = parseFacilityLocalScheduledStartOnDate(input.startLocal, input.operationalDateKey, timezone);
  if (!startsAt) return null;

  const endDate = new Date(serviceDate);
  if (overnight) {
    endDate.setUTCDate(endDate.getUTCDate() + 1);
  }
  const endsAt = parseFacilityLocalScheduledStartOnDate(input.endLocal, toServiceDateKey(endDate), timezone);
  if (!endsAt) return null;

  return { startsAt, endsAt };
}
