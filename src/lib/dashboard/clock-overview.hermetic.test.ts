import assert from "node:assert/strict";
import test from "node:test";

import type { KeyTimeDayTiming } from "@/lib/operational-cycles/key-time-day-expectation";
import { selectCurrentDayKeyTimeGroups } from "@/lib/operational-cycles/present-run-operation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { projectEstablishedKeyPoint } from "@/lib/timeline/project-key-point";

import { clockLivePeriodId, projectDashboardClock } from "./clock-overview";

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const TZ = "America/New_York";
const DATE = "2026-12-14";
const NOW = new Date("2026-12-14T17:08:00.000Z");
const ROOMS = ["room-a", "room-b"];

function cycle(
  partial: Partial<OperationalCycleDefinition> & Pick<OperationalCycleDefinition, "stableKey">,
): OperationalCycleDefinition {
  const nodeKind = partial.nodeKind ?? "PERIOD";
  return {
    id: partial.id ?? partial.stableKey,
    stableKey: partial.stableKey,
    parentStableKey: partial.parentStableKey ?? null,
    nodeKind,
    version: partial.version ?? 1,
    label: partial.label ?? partial.stableKey,
    description: null,
    cycleType: partial.cycleType ?? "CUSTOM",
    displaySequence: partial.displaySequence ?? 1,
    startLocal: partial.startLocal !== undefined ? partial.startLocal : nodeKind === "KEY_TIME" ? null : "10:00",
    endLocal: partial.endLocal !== undefined ? partial.endLocal : nodeKind === "KEY_TIME" ? null : "14:00",
    overnight: partial.overnight ?? false,
    applicableDaysOfWeek: partial.applicableDaysOfWeek ?? ALL_DAYS,
    effectiveFrom: partial.effectiveFrom ?? new Date("2026-01-01T00:00:00.000Z"),
    effectiveTo: null,
    mealType: partial.mealType ?? null,
    locationMode: partial.locationMode ?? "EXPLICIT_UNITS",
    locationInheritFromParent: partial.locationInheritFromParent ?? false,
    expectedMilestones: partial.expectedMilestones ?? [],
    status: partial.status ?? "PUBLISHED",
    unitIds: [],
    spaceIds: partial.spaceIds ?? ROOMS,
    milestoneTimes: [],
    keyTimeGroups: partial.keyTimeGroups ?? [],
    occurrenceTracking: partial.occurrenceTracking,
  };
}

function timing(partial: Partial<KeyTimeDayTiming> & Pick<KeyTimeDayTiming, "spaceId" | "cycleId" | "keyTimeGroupId">): KeyTimeDayTiming {
  return {
    expectationId: partial.expectationId ?? `${partial.cycleId}:${partial.spaceId}`,
    spaceId: partial.spaceId,
    cycleId: partial.cycleId,
    cycleStableKey: partial.cycleStableKey ?? partial.cycleId,
    cycleVersion: 1,
    cycleLabel: partial.cycleLabel ?? partial.cycleId,
    parentCycleLabel: "Lunch",
    displayPath: partial.cycleLabel ?? partial.cycleId,
    keyTimeGroupId: partial.keyTimeGroupId,
    configuredDueLocal: partial.configuredDueLocal ?? "12:00",
    adjustedDueLocal: partial.adjustedDueLocal ?? null,
    expectedToday: partial.expectedToday ?? partial.adjustedDueLocal ?? partial.configuredDueLocal ?? "12:00",
    actualDueLocal: partial.actualDueLocal ?? null,
    completedAt: partial.actualDueLocal ? NOW : null,
    adjustedAt: partial.adjustedDueLocal ? NOW : null,
    occurrenceTracking: partial.occurrenceTracking ?? "REQUIRED",
  };
}

function day(extra: OperationalCycleDefinition[] = []): OperationalCycleDefinition[] {
  return [
    cycle({ stableKey: "breakfast", label: "Breakfast", mealType: "BREAKFAST", startLocal: "05:30", endLocal: "10:00", displaySequence: 1, spaceIds: ROOMS }),
    cycle({
      stableKey: "breakfast_ready",
      label: "Servery ready",
      parentStableKey: "breakfast",
      nodeKind: "KEY_TIME",
      displaySequence: 2,
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "b-ready", dueLocal: "07:40", spaceIds: ROOMS }],
    }),
    cycle({ stableKey: "lunch", label: "Lunch", mealType: "LUNCH", startLocal: "10:00", endLocal: "15:00", displaySequence: 3, spaceIds: ROOMS }),
    cycle({
      stableKey: "lunch_prep",
      label: "Prep",
      parentStableKey: "lunch",
      cycleType: "PREPARATION",
      startLocal: "10:00",
      endLocal: "12:00",
      displaySequence: 4,
      locationInheritFromParent: true,
      spaceIds: [],
    }),
    cycle({
      stableKey: "lunch_service",
      label: "Service",
      parentStableKey: "lunch",
      cycleType: "SERVICE",
      startLocal: "12:00",
      endLocal: "13:15",
      displaySequence: 5,
      locationInheritFromParent: true,
      spaceIds: [],
    }),
    cycle({
      stableKey: "lunch_started",
      label: "Service started",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      displaySequence: 6,
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "l-start", dueLocal: "12:00", spaceIds: ROOMS }],
    }),
    cycle({
      stableKey: "lunch_due",
      label: "Lunch due",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      displaySequence: 7,
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "l-due", dueLocal: "13:15", spaceIds: ROOMS }],
    }),
    cycle({
      stableKey: "lunch_cleanup",
      label: "Cleanup",
      parentStableKey: "lunch",
      cycleType: "CLOSEOUT",
      startLocal: "13:15",
      endLocal: "15:00",
      displaySequence: 8,
      locationInheritFromParent: true,
      spaceIds: [],
    }),
    cycle({ stableKey: "dinner", label: "Dinner", mealType: "DINNER", startLocal: "15:30", endLocal: "20:00", displaySequence: 9, spaceIds: ROOMS }),
    ...extra,
  ];
}

function project(timings: KeyTimeDayTiming[], cycles = day(), now = NOW, nowLocal = "12:08") {
  return projectDashboardClock({
    cycles,
    timings,
    now,
    facilityTimezone: TZ,
    operationalDateKey: DATE,
    nowLocalHhMm: nowLocal,
    departmentId: "dietary",
  });
}

test("the clock keeps finished groups, real gaps, and closeout phases", () => {
  const clock = project([
    timing({ spaceId: "room-a", cycleId: "breakfast_ready", keyTimeGroupId: "b-ready", configuredDueLocal: "07:40", actualDueLocal: "07:40" }),
    timing({ spaceId: "room-b", cycleId: "breakfast_ready", keyTimeGroupId: "b-ready", configuredDueLocal: "07:40", actualDueLocal: "07:41" }),
    timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start", configuredDueLocal: "12:00", actualDueLocal: "12:00" }),
    timing({ spaceId: "room-b", cycleId: "lunch_started", keyTimeGroupId: "l-start", configuredDueLocal: "12:00", adjustedDueLocal: "12:15" }),
    timing({ spaceId: "room-a", cycleId: "lunch_due", keyTimeGroupId: "l-due", configuredDueLocal: "13:15" }),
    timing({ spaceId: "room-b", cycleId: "lunch_due", keyTimeGroupId: "l-due", configuredDueLocal: "13:15" }),
  ]);
  assert.ok(clock);
  assert.equal(clock.focusedPeriodId, "lunch");
  assert.equal(clock.nowLabel, "12:08 PM");
  assert.deepEqual(
    clock.strip.map((entry) => entry.kind === "gap" ? `gap:${entry.title}` : entry.id),
    ["breakfast", "lunch", "gap:3:00 PM – 3:30 PM", "dinner"],
  );
  const breakfast = clock.periods.find((period) => period.id === "breakfast")!;
  assert.equal(breakfast.scene, 0);
  assert.equal(breakfast.artworkMapped, true);
  assert.equal(breakfast.allKeysComplete, true);
  assert.equal(breakfast.rows[0]?.fraction, "2 of 2");
  assert.equal(breakfast.rows[0]?.state, "done");
  const lunch = clock.periods.find((period) => period.id === "lunch")!;
  assert.equal(lunch.caption, "Service in progress");
  assert.equal(lunch.scene, 1);
  assert.deepEqual(lunch.rows.map((row) => row.name), ["Service started", "Lunch due", "Cleanup"]);
  assert.equal(lunch.rows[0]?.fraction, "1 of 2");
  assert.equal(lunch.rows[0]?.state, "delay");
  assert.equal(lunch.rows[0]?.timeLabel, "12:00 PM");
  assert.equal(lunch.rows[1]?.fraction, "In 1h 7m");
  assert.equal(lunch.rows[2]?.name, "Cleanup");
  assert.equal(lunch.rows[2]?.kind, "phase");
  assert.equal(lunch.rows.some((row) => row.name === "Prep"), false);
  assert.ok(lunch.progress !== null && lunch.progress > 0 && lunch.progress < 1);
  const dinner = clock.periods.find((period) => period.id === "dinner")!;
  assert.equal(dinner.caption, "Upcoming");
  assert.equal(dinner.scene, 2);
});

test("a finished service group stays visible and one room's revision does not move the group clock", () => {
  const partial = project([
    timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start", actualDueLocal: "12:00" }),
    timing({ spaceId: "room-b", cycleId: "lunch_started", keyTimeGroupId: "l-start", adjustedDueLocal: "12:15" }),
  ]);
  assert.equal(partial?.periods.find((period) => period.id === "lunch")?.rows[0]?.timeLabel, "12:00 PM");

  const agreed = project([
    timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start", adjustedDueLocal: "12:15" }),
    timing({ spaceId: "room-b", cycleId: "lunch_started", keyTimeGroupId: "l-start", adjustedDueLocal: "12:15" }),
  ]);
  assert.equal(agreed?.periods.find((period) => period.id === "lunch")?.rows[0]?.timeLabel, "12:15 PM");

  const done = project([
    timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start", actualDueLocal: "12:00" }),
    timing({ spaceId: "room-b", cycleId: "lunch_started", keyTimeGroupId: "l-start", actualDueLocal: "12:03" }),
  ]);
  const started = done?.periods.find((period) => period.id === "lunch")?.rows.find((row) => row.name === "Service started");
  assert.equal(started?.fraction, "2 of 2");
  assert.equal(started?.state, "done");
});

test("overnight order, equal times, and an unmapped period keep their facts", () => {
  const night = project(
    [
      timing({ spaceId: "room-a", cycleId: "night_open", cycleLabel: "Open", keyTimeGroupId: "n-open", configuredDueLocal: "23:00", expectedToday: "23:00" }),
      timing({ spaceId: "room-a", cycleId: "night_close", cycleLabel: "Close", keyTimeGroupId: "n-close", configuredDueLocal: "01:00", expectedToday: "01:00" }),
      timing({ spaceId: "room-a", cycleId: "night_same", cycleLabel: "Alpha", keyTimeGroupId: "n-a", configuredDueLocal: "23:30", expectedToday: "23:30" }),
      timing({ spaceId: "room-a", cycleId: "night_same_b", cycleLabel: "Beta", keyTimeGroupId: "n-b", configuredDueLocal: "23:30", expectedToday: "23:30" }),
    ],
    [
      cycle({
        stableKey: "night",
        label: "Night",
        mealType: null,
        startLocal: "22:00",
        endLocal: "02:00",
        overnight: true,
        displaySequence: 1,
        spaceIds: ["room-a"],
      }),
      cycle({
        stableKey: "night_open",
        label: "Open",
        parentStableKey: "night",
        nodeKind: "KEY_TIME",
        displaySequence: 2,
        spaceIds: ["room-a"],
        keyTimeGroups: [{ id: "n-open", dueLocal: "23:00", spaceIds: ["room-a"] }],
      }),
      cycle({
        stableKey: "night_same",
        label: "Alpha",
        parentStableKey: "night",
        nodeKind: "KEY_TIME",
        displaySequence: 3,
        spaceIds: ["room-a"],
        keyTimeGroups: [{ id: "n-a", dueLocal: "23:30", spaceIds: ["room-a"] }],
      }),
      cycle({
        stableKey: "night_same_b",
        label: "Beta",
        parentStableKey: "night",
        nodeKind: "KEY_TIME",
        displaySequence: 4,
        spaceIds: ["room-a"],
        keyTimeGroups: [{ id: "n-b", dueLocal: "23:30", spaceIds: ["room-a"] }],
      }),
      cycle({
        stableKey: "night_close",
        label: "Close",
        parentStableKey: "night",
        nodeKind: "KEY_TIME",
        displaySequence: 5,
        spaceIds: ["room-a"],
        keyTimeGroups: [{ id: "n-close", dueLocal: "01:00", spaceIds: ["room-a"] }],
      }),
    ],
    new Date("2026-12-15T04:30:00.000Z"),
    "23:30",
  );
  const names = night?.periods[0]?.rows.map((row) => row.name);
  // All four expectations are dated Dec 14. The 1 AM close is earlier than the 11 PM opening.
  assert.deepEqual(names, ["Close", "Open", "Alpha", "Beta"]);
  assert.equal(night?.periods[0]?.artworkMapped, false);
  assert.equal(night?.periods[0]?.scene, null);
  const open = night?.periods[0]?.rows.find((row) => row.name === "Open");
  assert.equal(open?.fraction, "1 to review");
  assert.equal(open?.fraction.includes("17"), false);
});

test("an elapsed informational marker stays visible and out of required completion", () => {
  const rooms = ["2C", "2D"];
  const meal = cycle({
    stableKey: "Lunch",
    label: "Lunch",
    mealType: "LUNCH",
    startLocal: "10:00",
    endLocal: "15:00",
    spaceIds: rooms,
  });
  const start = cycle({
    stableKey: "Start",
    label: "Start",
    parentStableKey: "Lunch",
    nodeKind: "KEY_TIME",
    occurrenceTracking: "REQUIRED",
    spaceIds: [],
    keyTimeGroups: [{ id: "Start-g", dueLocal: "12:00", spaceIds: rooms }],
  });
  const marker = cycle({
    stableKey: "Service marker",
    label: "Service marker",
    parentStableKey: "Lunch",
    nodeKind: "KEY_TIME",
    occurrenceTracking: "NONE",
    keyPointGrain: "LOCATION",
    displaySequence: 2,
    spaceIds: [],
    keyTimeGroups: [{ id: "Service marker-g", dueLocal: "12:05", spaceIds: rooms }],
  });
  const timings = rooms.map((spaceId) =>
    timing({
      spaceId,
      cycleId: "Start",
      keyTimeGroupId: "Start-g",
      configuredDueLocal: "12:00",
      actualDueLocal: "12:00",
    }),
  );
  const during = project(timings, [meal, start, marker]);
  const shown = during?.periods[0]?.rows.filter((row) => row.name === "Service marker") ?? [];
  assert.equal(shown.length, 1);
  assert.equal(shown[0]?.state, "elapsed");
  assert.equal(shown[0]?.selectable, false);
  assert.equal(during?.periods[0]?.allKeysComplete, true);
  const after = project(timings, [meal, start, marker], new Date("2026-12-14T20:08:00.000Z"), "15:08");
  assert.equal(after?.periods[0]?.allKeysComplete, true);
  const alone = project([], [meal, marker]);
  assert.equal(alone?.periods[0]?.rows.some((row) => row.name === "Service marker"), true);
  assert.equal(alone?.periods[0]?.allKeysComplete, false);
});

test("overlapping periods keep the projected focus as the only live target", () => {
  const clock = project(
    [],
    [
      cycle({ stableKey: "AllDay", label: "AllDay", startLocal: "08:00", endLocal: "16:00", spaceIds: ["2C"] }),
      cycle({ stableKey: "Lunch", label: "Lunch", mealType: "LUNCH", startLocal: "12:00", endLocal: "13:00", spaceIds: ["2D"] }),
    ],
  );
  assert.deepEqual(
    clock?.periods.filter((period) => period.isCurrent).map((period) => period.id),
    ["AllDay", "Lunch"],
  );
  assert.equal(clock?.focusedPeriodId, "Lunch");
  assert.equal(clock ? clockLivePeriodId(clock) : "", "Lunch");
  assert.notEqual(clock?.periods.find((period) => period.isCurrent)?.id, clock?.focusedPeriodId);
});

test("fifteen through seventeen keeps the completed row and leaves the next row alone", () => {
  const rooms = Array.from({ length: 17 }, (_, index) => `room-${index}`);
  const cycles = [
    cycle({ stableKey: "lunch", label: "Lunch", mealType: "LUNCH", startLocal: "10:00", endLocal: "15:00", spaceIds: rooms }),
    cycle({
      stableKey: "start",
      label: "Lunch start",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      spaceIds: [],
      keyTimeGroups: [{ id: "g", dueLocal: "12:00", spaceIds: rooms }],
    }),
    cycle({
      stableKey: "side",
      label: "Second side",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      displaySequence: 3,
      spaceIds: [],
      keyTimeGroups: [{ id: "side-g", dueLocal: "12:30", spaceIds: rooms }],
    }),
  ];
  function at(done: number) {
    const timings = rooms.slice(0, done).map((spaceId) =>
      timing({ spaceId, cycleId: "start", keyTimeGroupId: "g", configuredDueLocal: "12:00", actualDueLocal: "12:00" }),
    );
    const clock = project(timings, cycles);
    const starts = clock?.periods[0]?.rows.filter((row) => row.name === "Lunch start") ?? [];
    const next = clock?.periods[0]?.rows.find((row) => row.name === "Second side");
    return { starts, next, complete: clock?.periods[0]?.allKeysComplete };
  }
  const fifteen = at(15);
  assert.equal(fifteen.starts.length, 1);
  assert.equal(fifteen.starts[0]?.fraction, "15 of 17");
  assert.equal(fifteen.starts[0]?.state, "missing");
  assert.equal(fifteen.next?.name, "Second side");
  const sixteen = at(16);
  assert.equal(sixteen.starts.length, 1);
  assert.equal(sixteen.starts[0]?.fraction, "16 of 17");
  assert.equal(sixteen.next?.fraction, fifteen.next?.fraction);
  const seventeen = at(17);
  assert.equal(seventeen.starts.length, 1);
  assert.equal(seventeen.starts[0]?.fraction, "17 of 17");
  assert.equal(seventeen.starts[0]?.state, "done");
  assert.equal(seventeen.next?.name, "Second side");
  assert.equal(seventeen.next?.state, "future");
});

function nightCheck(adjustedDueLocal: string | null = null, actualDueLocal: string | null = null) {
  const rooms = ["room-a"];
  const cycles = [
    cycle({ stableKey: "night", startLocal: "22:00", endLocal: "02:00", overnight: true, spaceIds: rooms }),
    cycle({
      stableKey: "check", label: "Close", parentStableKey: "night", nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED", spaceIds: rooms,
      keyTimeGroups: [{ id: "check-group", dueLocal: "01:00", spaceIds: rooms }],
    }),
    cycle({
      stableKey: "cleanup", label: "Cleanup", parentStableKey: "night", cycleType: "CLOSEOUT",
      startLocal: "01:15", endLocal: "02:00", spaceIds: rooms,
    }),
  ];
  const point = timing({
    expectationId: "recorded-expectation", spaceId: "room-a", cycleId: "check",
    keyTimeGroupId: "check-group", configuredDueLocal: "01:00", adjustedDueLocal, actualDueLocal,
  });
  const now = new Date("2026-12-15T04:30:00Z"); // Dec 14, 11:30 PM in New York
  const clock = project([point], cycles, now, "23:30")!;
  const entry = projectEstablishedKeyPoint({
    timing: point, cycleStatus: "PUBLISHED", departmentId: "dietary", serviceDate: DATE,
    todayKey: DATE, timeZone: TZ, nowLocalHhMm: "23:30",
  })!;
  const [group] = selectCurrentDayKeyTimeGroups(cycles, [point], "23:30", undefined, DATE, DATE);
  const rows = clock.periods[0]!.rows;
  const row = rows.find((item) => item.occurrenceKey === group!.occurrenceKey)!;
  const cleanup = rows.find((item) => item.kind === "phase")!;
  assert.equal(rows.length, 2);
  assert.equal(cleanup.atMs, Date.parse("2026-12-15T06:15:00Z"));
  assert.equal(cleanup.state, "future");
  assert.equal(row.atMs, entry.timing.effectiveInstant!.getTime(), "a stored Key Point keeps its service date");
  assert.ok(row.atMs < clock.nowMs && clock.nowMs < cleanup.atMs);
  return { row, group: group!, entry };
}

test("a stored 1 AM Key Point agrees with Run before the overnight phase crosses midnight", () => {
  const { row, group, entry } = nightCheck();
  assert.equal(entry.ownerStatus, "overdue");
  assert.equal(group.overdue, 1);
  assert.equal(row.state, "missing");
  assert.equal(row.fraction, "1 to review");
});

test("a revision inside the overnight window keeps the dated Key Point and the owner's count", () => {
  const { row, group, entry } = nightCheck("01:05");
  assert.equal(entry.ownerStatus, "overdue");
  assert.equal(group.overdue, 1);
  assert.equal(row.timeLabel, "1:05 AM");
  assert.equal(row.fraction, "1 to review");
});

test("a completed overnight Key Point stays on the correct side of Now", () => {
  const { row, group } = nightCheck(null, "01:00");
  assert.equal(group.overdue, 0);
  assert.equal(row.state, "done");
  assert.equal(row.fraction, "1 of 1");
});

test("a Team clock drops an excluded room's phase and an empty Team has no periods", () => {
  const cycles = [
    cycle({ stableKey: "lunch", label: "Lunch", mealType: "LUNCH", startLocal: "10:00", endLocal: "15:00", spaceIds: ["room-a", "room-b", "room-c"], locationMode: "ALL_DEPARTMENT_UNITS" }),
    cycle({
      stableKey: "prep",
      label: "Shared prep",
      parentStableKey: "lunch",
      cycleType: "PREPARATION",
      startLocal: "10:00",
      endLocal: "12:00",
      locationInheritFromParent: true,
      spaceIds: [],
    }),
    cycle({
      stableKey: "only-b-service",
      label: "Room B service",
      parentStableKey: "lunch",
      cycleType: "SERVICE",
      startLocal: "12:00",
      endLocal: "13:15",
      spaceIds: ["room-b"],
    }),
    cycle({
      stableKey: "only-b-cleanup",
      label: "Room B cleanup",
      parentStableKey: "lunch",
      cycleType: "CLOSEOUT",
      startLocal: "13:15",
      endLocal: "15:00",
      spaceIds: ["room-b"],
    }),
    cycle({
      stableKey: "lunch_started",
      label: "Service started",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      displaySequence: 5,
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "l-start", dueLocal: "12:00", spaceIds: ["room-a", "room-b", "room-c"] }],
    }),
  ];
  const team = projectDashboardClock({
    cycles,
    timings: [timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start", actualDueLocal: "12:00" })],
    now: NOW,
    facilityTimezone: TZ,
    operationalDateKey: DATE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    spaceIdFilter: new Set(["room-a", "room-c"]),
  });
  const lunch = team?.periods.find((period) => period.id === "lunch");
  assert.equal(lunch?.caption.includes("Room B service"), false);
  assert.equal(lunch?.rows.some((row) => row.name === "Room B cleanup"), false);
  assert.equal(JSON.stringify(team).includes("only-b-"), false);
  const empty = projectDashboardClock({
    cycles,
    timings: [],
    now: NOW,
    facilityTimezone: TZ,
    operationalDateKey: DATE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    spaceIdFilter: new Set(),
  });
  assert.equal(empty?.periods.length ?? 0, 0);
  const whole = projectDashboardClock({
    cycles,
    timings: [],
    now: NOW,
    facilityTimezone: TZ,
    operationalDateKey: DATE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
  });
  assert.equal(whole?.periods.find((period) => period.id === "lunch")?.caption, "Room B service in progress");
});
