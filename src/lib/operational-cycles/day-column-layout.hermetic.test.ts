import assert from "node:assert/strict";
import test from "node:test";

import {
  localFromMinutes,
  minutesFromLocal,
  movePeriodMinutes,
  placeOperatingDay,
  weekdayFromServiceDateKey,
  type DayColumnInput,
} from "./day-column-layout";

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function period(
  id: string,
  kind: "cycle" | "phase",
  startLocal: string,
  endLocal: string,
  parentId: string | null = null,
  days: number[] = ALL_DAYS,
): DayColumnInput {
  return {
    id,
    parentId,
    kind,
    label: id,
    startLocal,
    endLocal,
    overnight: false,
    days,
    editable: true,
    attention: false,
  };
}

test("weekdayFromServiceDateKey uses the civil date", () => {
  assert.equal(weekdayFromServiceDateKey("2026-12-09"), 3);
  assert.equal(minutesFromLocal("05:30"), 330);
  assert.equal(localFromMinutes(330), "05:30");
  assert.equal(localFromMinutes(20 * 60), "20:00");
});

test("placeOperatingDay sizes the Food and Nutrition day and leaves the afternoon gap", () => {
  const layout = placeOperatingDay(
    [
      period("breakfast", "cycle", "05:30", "10:00"),
      period("breakfast-prep", "phase", "05:30", "07:10", "breakfast"),
      period("breakfast-service", "phase", "07:10", "09:00", "breakfast"),
      period("breakfast-cleanup", "phase", "09:00", "10:00", "breakfast"),
      {
        id: "ready",
        parentId: "breakfast",
        kind: "keypoint",
        label: "Ready",
        startLocal: "07:05",
        endLocal: null,
        overnight: false,
        days: ALL_DAYS,
        editable: true,
        attention: true,
      },
      period("lunch", "cycle", "10:00", "14:00"),
      period("dinner", "cycle", "15:30", "20:00"),
    ],
    3,
  );
  assert.ok(layout);
  assert.equal(layout.origin, 330);
  assert.equal(layout.span, 870);
  const breakfast = layout.segments.find((segment) => segment.id === "breakfast");
  const lunch = layout.segments.find((segment) => segment.id === "lunch");
  const dinner = layout.segments.find((segment) => segment.id === "dinner");
  const ready = layout.segments.find((segment) => segment.id === "ready");
  assert.ok(breakfast && lunch && dinner && ready);
  assert.equal(breakfast.top, 0);
  assert.ok(Math.abs(breakfast.height - (270 / 870) * 100) < 0.01);
  assert.ok(dinner.top - (lunch.top + lunch.height) > 9);
  assert.ok(ready.top > breakfast.top && ready.top < breakfast.top + breakfast.height);
  assert.equal(breakfast.laneCount, 1);
});

test("placeOperatingDay hides cycles that do not apply on the chosen weekday", () => {
  const layout = placeOperatingDay(
    [period("weekday", "cycle", "08:00", "12:00", null, [1, 2, 3, 4, 5])],
    0,
  );
  assert.equal(layout, null);
});

test("placeOperatingDay puts an overnight cycle past midnight and lanes an overlap", () => {
  const layout = placeOperatingDay(
    [
      { ...period("overnight", "cycle", "22:00", "06:00"), overnight: true },
      period("late", "cycle", "23:00", "23:30"),
    ],
    1,
  );
  assert.ok(layout);
  const overnight = layout.segments.find((segment) => segment.id === "overnight");
  const late = layout.segments.find((segment) => segment.id === "late");
  assert.ok(overnight && late);
  assert.equal(overnight.endMinute, 6 * 60 + 24 * 60);
  assert.equal(overnight.laneCount, 2);
  assert.notEqual(overnight.lane, late.lane);
});

test("movePeriodMinutes keeps a phase inside its cycle", () => {
  const moved = movePeriodMinutes({
    start: 330,
    end: 430,
    delta: -120,
    parentStart: 330,
    parentEnd: 600,
  });
  assert.equal(moved.start, 330);
  assert.equal(moved.end, 430);
});

test("movePeriodMinutes does not wrap a root period into the previous evening", () => {
  const moved = movePeriodMinutes({ start: 330, end: 600, delta: -400 });
  assert.equal(moved.start, 0);
  assert.equal(moved.end, 270);
});
