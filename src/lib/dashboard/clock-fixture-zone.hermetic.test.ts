import assert from "node:assert/strict";
import test from "node:test";

import { chooseZone } from "../../../scripts/verify/dashboard-clock-population.mjs";

// Exercise all UTC minutes, including the two US clock changes.
// The fixture places Breakfast 5 hours earlier and Dinner up to 4 hours later.
test("the synthetic manager Dashboard can start at any UTC minute", () => {
  const dates = ["2026-01-15", "2026-03-08", "2026-07-15", "2026-11-01"];
  const failed: Record<string, number> = {};
  let samples = 0;
  for (const day of dates) {
    const midnight = Date.parse(day + "T00:00:00Z");
    for (let minute = 0; minute < 1440; minute += 1) {
      const now = new Date(midnight + minute * 60_000);
      samples += 1;
      try {
        const choice = chooseZone(now);
        assert.ok(Number.isInteger(choice.minutes));
        assert.ok(choice.minutes >= 360 && choice.minutes < 1080);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith("No facility timezone")) throw error;
        failed[day] = (failed[day] ?? 0) + 1;
      }
    }
  }
  assert.equal(samples, 5760);
  assert.deepEqual(failed, {}, "UTC minutes without a usable synthetic facility clock");
});
