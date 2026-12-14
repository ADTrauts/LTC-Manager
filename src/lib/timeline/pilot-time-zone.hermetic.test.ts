import assert from "node:assert/strict";
import test from "node:test";

import { pilotTimeZone } from "../../../scripts/verify/timeline-lunch-fixture.mjs";

function localMinutes(timeZone: string, now: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  return hour * 60 + minute;
}

const SAFE_START = 3 * 60;
const SAFE_END = 22 * 60;

/** One minute per step across winter, summer, and both 2026 US daylight-saving days. */
const SAMPLE_DAYS = [
  "2026-01-15T00:00:00.000Z",
  "2026-03-08T00:00:00.000Z",
  "2026-07-15T00:00:00.000Z",
  "2026-11-01T00:00:00.000Z",
];

test("the disposable pilot clock stays off midnight across 5,760 minutes", () => {
  let samples = 0;
  for (const start of SAMPLE_DAYS) {
    const origin = new Date(start);
    let keptNewYork = 0;
    let usedHonolulu = 0;
    for (let minute = 0; minute < 1440; minute += 1) {
      const now = new Date(origin.getTime() + minute * 60_000);
      const zone = pilotTimeZone("America/New_York", now);
      const minutes = localMinutes(zone, now);
      assert.ok(
        minutes >= SAFE_START && minutes < SAFE_END,
        `${now.toISOString()} resolved to ${zone} at minute ${minutes}`,
      );
      const newYork = localMinutes("America/New_York", now);
      if (newYork >= SAFE_START && newYork < SAFE_END) {
        assert.equal(zone, "America/New_York");
        keptNewYork += 1;
      } else {
        assert.equal(zone, "Pacific/Honolulu");
        usedHonolulu += 1;
      }
      samples += 1;
    }
    assert.ok(keptNewYork > 0, `${start} never stayed on New York`);
    assert.ok(usedHonolulu > 0, `${start} never used Honolulu`);
  }
  assert.equal(samples, 5760);
});

test("a preferred zone that is already safe is kept", () => {
  const afternoon = new Date("2026-07-15T19:00:00.000Z");
  assert.equal(pilotTimeZone("America/New_York", afternoon), "America/New_York");
  assert.equal(pilotTimeZone("Pacific/Honolulu", afternoon), "Pacific/Honolulu");
});
