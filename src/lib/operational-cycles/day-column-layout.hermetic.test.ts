import assert from "node:assert/strict";
import test from "node:test";

import {
  assignOverlapSlots,
  laneTrackAt,
  occupiedChildTracks,
  localFromMinutes,
  minutesFromLocal,
  movePeriodMinutes,
  overnightFromPlacedMinutes,
  periodCrossesMidnight,
  placeOperatingDay,
  planDayLanes,
  resizePeriodMinutes,
  weekdayFromServiceDateKey,
  type DayColumnInput,
} from "./day-column-layout";
import { buildCafeteriaDefaultCyclePlans } from "./cafeteria-starter";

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

test("resizePeriodMinutes keeps a short child inside a parent shorter than 15 minutes", () => {
  const resized = resizePeriodMinutes({
    start: 660,
    end: 667,
    edge: "end",
    minute: 672,
    parentStart: 660,
    parentEnd: 670,
  });
  assert.equal(resized.start, 660);
  assert.ok(resized.end <= 670);
});

test("assignOverlapSlots gives chained overlaps distinct slots while they share time", () => {
  const slots = assignOverlapSlots([
    { id: "a", startMinute: 600, endMinute: 660 },
    { id: "b", startMinute: 630, endMinute: 750 },
    { id: "c", startMinute: 720, endMinute: 780 },
  ]);
  assert.notEqual(slots.get("a")?.slot, slots.get("b")?.slot);
  assert.notEqual(slots.get("b")?.slot, slots.get("c")?.slot);
});

test("overnightFromPlacedMinutes keeps a lengthened full-day interval overnight", () => {
  assert.equal(overnightFromPlacedMinutes(360, 1805, "06:00", "06:05"), true);
  assert.equal(overnightFromPlacedMinutes(360, 1440, "06:00", "06:00"), true);
  assert.equal(overnightFromPlacedMinutes(1320, 1380, "22:00", "23:00"), false);
});

test("movePeriodMinutes preserves a valid seven-minute duration", () => {
  const moved = movePeriodMinutes({
    start: 663,
    end: 670,
    delta: 5,
    parentStart: 600,
    parentEnd: 720,
  });
  assert.equal(moved.start, 670);
  assert.equal(moved.end, 677);
  assert.equal(moved.end - moved.start, 7);
});

test("child lanes omit unused tracks and keep the original Cycle lane identity", () => {
  const owners = [0, 1, 2].map((lane) => ({ lane, laneCount: 3 }));
  const base = planDayLanes(owners, [], new Map());
  const single = occupiedChildTracks(base, [{ lane: 1 }, { lane: 1 }]);
  assert.equal(single.tracks.length, 1);
  assert.equal(laneTrackAt(single, 1).left, 0);
  assert.equal(single.width, base.tracks[1]!.width);
  const two = occupiedChildTracks(base, [{ lane: 2 }, { lane: 0 }]);
  assert.deepEqual(two.tracks.map((track) => track.lane), [0, 2]);
  const last = laneTrackAt(two, 2);
  assert.equal(last.lane, 2);
  assert.ok(last.left > two.tracks[0]!.width);
  assert.equal(last.left + last.width, two.width);
  assert.ok(two.width < base.width);
  assert.ok(occupiedChildTracks(base, []).width > 0);
  const plain = planDayLanes([{ lane: 0, laneCount: 1 }], [], new Map());
  assert.equal(occupiedChildTracks(plain, []), plain);
});

test("planDayLanes sizes overlapping owner tracks from simultaneous content", () => {
  const plan = planDayLanes(
    [
      { lane: 0, laneCount: 3 },
      { lane: 1, laneCount: 3 },
      { lane: 2, laneCount: 3 },
    ],
    [
      { id: "prep", lane: 1 },
      { id: "service", lane: 1 },
    ],
    new Map([
      ["prep", { slot: 0, slotCount: 1 }],
      ["service", { slot: 0, slotCount: 1 }],
    ]),
  );
  assert.equal(plan.overlapping, true);
  assert.equal(plan.tracks.length, 3);
  assert.ok(plan.tracks[2]!.left > plan.tracks[1]!.left);
  assert.ok(plan.tracks[1]!.left + plan.tracks[1]!.width <= plan.tracks[2]!.left);
  assert.ok(plan.width >= plan.tracks[2]!.left + plan.tracks[2]!.width);
  const split = planDayLanes(
    [{ lane: 0, laneCount: 2 }],
    [
      { id: "a", lane: 0 },
      { id: "b", lane: 0 },
    ],
    new Map([
      ["a", { slot: 0, slotCount: 2 }],
      ["b", { slot: 1, slotCount: 2 }],
    ]),
  );
  assert.equal(split.tracks[0]!.phaseSlots, 2);
  assert.ok(split.tracks[0]!.width >= 440);
});

test("placeOperatingDay keeps a Tuesday-only Closing phase after midnight", () => {
  const night = buildCafeteriaDefaultCyclePlans()
    .filter((plan) => plan.stableKey === "weekday_overnight" || plan.parentStableKey === "weekday_overnight")
    .map((plan) => ({
      id: plan.stableKey,
      parentId: plan.parentStableKey,
      kind: (plan.parentStableKey ? "phase" : "cycle") as "cycle" | "phase",
      label: plan.label,
      startLocal: plan.startLocal ?? "",
      endLocal: plan.endLocal,
      overnight: plan.overnight,
      days: plan.applicableDaysOfWeek,
      editable: true,
      attention: false,
    }));
  const layout = placeOperatingDay(night, 1);
  assert.ok(layout);
  const closing = layout.segments.find((segment) => segment.id === "weekday_overnight_closing");
  assert.ok(closing);
  assert.equal(closing.startMinute, 1770);
  assert.equal(closing.endMinute, 1800);
  assert.equal(closing.overnight, false);
  assert.equal(periodCrossesMidnight("05:30", "06:00"), false);
  assert.equal(periodCrossesMidnight("22:30", "05:30"), true);
});
