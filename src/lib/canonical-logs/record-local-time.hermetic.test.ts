import assert from "node:assert/strict";
import test from "node:test";
import { formatLocalClockLabel, formatLocalDateLabel, recordTimestampFormat } from "./evidence-field-display";

test("record times show the facility day and zone without shifting a service day or window", () => {
  const stamp = recordTimestampFormat("America/New_York");
  assert.equal(stamp.format(new Date("2026-12-30T01:04:05Z")), "Dec 29, 2026, 8:04:05 PM EST");
  assert.equal(formatLocalDateLabel("2026-12-30"), "December 30, 2026");
  assert.equal(formatLocalClockLabel("14:00"), "2:00 PM");
});

test("the fall-back hour keeps both local timestamps distinct", () => {
  const stamp = recordTimestampFormat("America/New_York");
  assert.match(stamp.format(new Date("2026-11-01T05:20:00Z")), /1:20:00 AM EDT$/);
  assert.match(stamp.format(new Date("2026-11-01T06:20:00Z")), /1:20:00 AM EST$/);
});
