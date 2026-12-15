/**
 * Guards for the signed-in Records pilot. Validation never opens a connection.
 */
import { assertDisposableDatabaseUrl } from "./database-target.mjs";

function clean(value) {
  return String(value ?? "").trim();
}

/** The one disposable URL every Records pilot client must use. */
export function requireBoundVerificationDatabase(env = process.env) {
  const verify = clean(env.VERIFY_DATABASE_URL);
  const database = clean(env.DATABASE_URL);
  const direct = clean(env.DIRECT_URL);
  if (!verify) {
    throw new Error("VERIFY_DATABASE_URL is required before a Records pilot write.");
  }
  assertDisposableDatabaseUrl(verify);
  if (!database) {
    throw new Error("DATABASE_URL is required and must match VERIFY_DATABASE_URL.");
  }
  if (database !== verify) {
    throw new Error("DATABASE_URL does not match the checked VERIFY_DATABASE_URL.");
  }
  if (direct && direct !== verify) {
    throw new Error("DIRECT_URL does not match the checked VERIFY_DATABASE_URL.");
  }
  return verify;
}

function formatClock(timeZone, instant) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const hour = parts.find((part) => part.type === "hour")?.value ?? "00";
  const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
  return `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
}

/**
 * Local clocks for a window that has already ended.
 * Elapsed minutes are subtracted from the instant, then formatted in the facility zone.
 */
export function overdueWindowClocks(timeZone, now, startMinutesAgo = 80, endMinutesAgo = 20) {
  const start = new Date(now.getTime() - startMinutesAgo * 60 * 1000);
  const end = new Date(now.getTime() - endMinutesAgo * 60 * 1000);
  return {
    startLocal: formatClock(timeZone, start),
    endLocal: formatClock(timeZone, end),
  };
}
