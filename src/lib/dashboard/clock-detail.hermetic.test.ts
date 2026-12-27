import assert from "node:assert/strict";
import test from "node:test";

import type { KeyTimeDayTiming } from "@/lib/operational-cycles/key-time-day-expectation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";

import { clockDetailHasTargets, projectDashboardClockDetail } from "./clock-detail";

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const TZ = "America/New_York";
const DATE = "2026-12-14";
const NOW = new Date("2026-12-14T17:08:00.000Z");
const ROOMS = ["room-a", "room-b", "room-c"];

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
    description: partial.description ?? null,
    cycleType: partial.cycleType ?? "CUSTOM",
    displaySequence: partial.displaySequence ?? 1,
    startLocal: partial.startLocal !== undefined ? partial.startLocal : nodeKind === "KEY_TIME" ? null : "10:00",
    endLocal: partial.endLocal !== undefined ? partial.endLocal : nodeKind === "KEY_TIME" ? null : "15:00",
    overnight: partial.overnight ?? false,
    applicableDaysOfWeek: partial.applicableDaysOfWeek ?? ALL_DAYS,
    effectiveFrom: partial.effectiveFrom ?? new Date("2026-01-01T00:00:00.000Z"),
    effectiveTo: null,
    mealType: partial.mealType ?? null,
    locationMode: partial.locationMode ?? "EXPLICIT_UNITS",
    locationInheritFromParent: partial.locationInheritFromParent ?? false,
    expectedMilestones: [],
    status: "PUBLISHED",
    unitIds: [],
    spaceIds: partial.spaceIds ?? ROOMS,
    milestoneTimes: [],
    keyTimeGroups: partial.keyTimeGroups ?? [],
    occurrenceTracking: partial.occurrenceTracking,
    keyPointGrain: partial.keyPointGrain,
  };
}

function timing(
  partial: Partial<KeyTimeDayTiming> & Pick<KeyTimeDayTiming, "spaceId" | "cycleId" | "keyTimeGroupId">,
): KeyTimeDayTiming {
  return {
    expectationId: partial.expectationId ?? `${partial.cycleId}:${partial.spaceId}`,
    spaceId: partial.spaceId,
    spaceName: partial.spaceName ?? partial.spaceId,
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
    completedAt: partial.completedAt ?? (partial.actualDueLocal ? NOW : null),
    adjustedAt: partial.adjustedDueLocal ? NOW : null,
    occurrenceTracking: partial.occurrenceTracking ?? "REQUIRED",
  };
}

function lunchDay(): OperationalCycleDefinition[] {
  return [
    cycle({ stableKey: "lunch", label: "Lunch", mealType: "LUNCH", startLocal: "10:00", endLocal: "15:00", displaySequence: 1 }),
    cycle({
      stableKey: "lunch_service",
      label: "Service",
      parentStableKey: "lunch",
      startLocal: "12:00",
      endLocal: "13:15",
      displaySequence: 2,
      locationInheritFromParent: true,
      spaceIds: [],
    }),
    cycle({
      stableKey: "lunch_cleanup",
      label: "Cleanup",
      parentStableKey: "lunch",
      cycleType: "CLOSEOUT",
      startLocal: "13:15",
      endLocal: "15:00",
      displaySequence: 5,
      locationInheritFromParent: true,
      spaceIds: [],
    }),
    cycle({
      stableKey: "lunch_started",
      label: "Service started",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      displaySequence: 3,
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "l-start", dueLocal: "12:00", spaceIds: ROOMS }],
    }),
    cycle({
      stableKey: "lunch_due",
      label: "Lunch due",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      displaySequence: 4,
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "l-due", dueLocal: "13:15", spaceIds: ROOMS }],
    }),
    cycle({
      stableKey: "lunch_marker",
      label: "Service marker",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      displaySequence: 6,
      occurrenceTracking: "NONE",
      keyTimeGroups: [{ id: "l-marker", dueLocal: "12:00", spaceIds: ROOMS }],
    }),
  ];
}

function project(timings: KeyTimeDayTiming[], cycles = lunchDay(), extra: Partial<Parameters<typeof projectDashboardClockDetail>[0]> = {}) {
  return projectDashboardClockDetail({
    cycles,
    timings,
    now: NOW,
    facilityTimezone: TZ,
    operationalDateKey: DATE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    locationNames: ROOMS.map((spaceId, index) => ({ spaceId, name: `Servery ${index + 1}` })),
    ...extra,
  });
}

test("same-minute Key Point and phase stay separate", () => {
  const detail = project([
    timing({ spaceId: "room-a", cycleId: "lunch_due", keyTimeGroupId: "l-due", configuredDueLocal: "13:15", spaceName: "Servery 1" }),
  ]);
  const lunch = detail?.periods.find((period) => period.id === "lunch");
  const due = lunch?.groups.find((group) => group.name === "Lunch due");
  const cleanup = lunch?.phases.find((phase) => phase.name === "Cleanup");
  assert.ok(due);
  assert.ok(cleanup);
  assert.equal(due?.timeLabel, "1:15 PM");
  assert.equal(cleanup?.startLabel, "1:15 PM");
  assert.notEqual(due?.id, cleanup?.id);
  assert.equal(due?.selectable, true);
  assert.equal(cleanup?.state, "upcoming");
});

test("missing stored timing stays in the denominator and is not clickable", () => {
  const detail = project([
    timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start", actualDueLocal: "11:50", spaceName: "Servery 1" }),
    timing({ spaceId: "room-b", cycleId: "lunch_started", keyTimeGroupId: "l-start", spaceName: "Servery 2" }),
  ]);
  const started = detail?.periods[0]?.groups.find((group) => group.name === "Service started");
  assert.equal(started?.denominator, 3);
  assert.equal(started?.confirmedCount, 1);
  const missing = started?.rooms.find((room) => room.spaceId === "room-c");
  assert.equal(missing?.expectationId, null);
  assert.equal(missing?.clickable, false);
  assert.equal(missing?.actualLabel, null);
  assert.equal(missing?.name, "Servery 3");
});

test("a room revision stays on that room and an informational marker stays closed", () => {
  const detail = project([
    timing({
      spaceId: "room-a",
      cycleId: "lunch_started",
      keyTimeGroupId: "l-start",
      adjustedDueLocal: "12:15",
      spaceName: "Servery 1",
    }),
    timing({ spaceId: "room-b", cycleId: "lunch_started", keyTimeGroupId: "l-start", spaceName: "Servery 2" }),
    timing({ spaceId: "room-c", cycleId: "lunch_started", keyTimeGroupId: "l-start", spaceName: "Servery 3" }),
  ]);
  const started = detail?.periods[0]?.groups.find((group) => group.name === "Service started");
  const revised = started?.rooms.find((room) => room.spaceId === "room-a");
  const other = started?.rooms.find((room) => room.spaceId === "room-b");
  assert.equal(revised?.revisedLabel, "12:15 PM");
  assert.equal(revised?.configuredLabel, "12:00 PM");
  assert.equal(other?.revisedLabel, null);
  const marker = detail?.periods[0]?.groups.find((group) => group.name === "Service marker");
  assert.equal(marker?.selectable, false);
  assert.equal(marker?.tracking, "NONE");
});

test("a stored overnight expectation keeps the service date", () => {
  const cycles = [
    cycle({
      stableKey: "night",
      label: "Night",
      startLocal: "22:00",
      endLocal: "06:00",
      overnight: true,
      spaceIds: ["room-a"],
    }),
    cycle({
      stableKey: "night_check",
      label: "Night check",
      parentStableKey: "night",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "n-check", dueLocal: "01:00", spaceIds: ["room-a"] }],
    }),
  ];
  const detail = projectDashboardClockDetail({
    cycles,
    timings: [
      timing({
        spaceId: "room-a",
        cycleId: "night_check",
        keyTimeGroupId: "n-check",
        configuredDueLocal: "01:00",
        spaceName: "Servery 1",
      }),
    ],
    now: new Date("2026-12-15T04:30:00.000Z"),
    facilityTimezone: TZ,
    operationalDateKey: "2026-12-14",
    nowLocalHhMm: "23:30",
    departmentId: "dietary",
  });
  const check = detail?.periods[0]?.groups.find((group) => group.name === "Night check");
  assert.ok(check);
  assert.equal(new Date(check!.atMs).toISOString(), "2026-12-14T06:00:00.000Z");
});

test("scope filter drops rooms outside the authorized set", () => {
  const detail = project(
    [
      timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start", spaceName: "Servery 1" }),
      timing({ spaceId: "room-b", cycleId: "lunch_started", keyTimeGroupId: "l-start", spaceName: "Servery 2" }),
    ],
    lunchDay(),
    { spaceIdFilter: new Set(["room-a"]) },
  );
  assert.deepEqual(detail?.locations.map((location) => location.spaceId), ["room-a"]);
  const started = detail?.periods[0]?.groups.find((group) => group.name === "Service started");
  assert.equal(started?.denominator, 1);
  assert.equal(started?.rooms.some((room) => room.spaceId === "room-b"), false);
});

test("an agreed revision keeps the original plan and the effective time", () => {
  const detail = project([
    timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start", adjustedDueLocal: "12:15" }),
    timing({ spaceId: "room-b", cycleId: "lunch_started", keyTimeGroupId: "l-start", adjustedDueLocal: "12:15" }),
    timing({ spaceId: "room-c", cycleId: "lunch_started", keyTimeGroupId: "l-start", adjustedDueLocal: "12:15" }),
  ]);
  const started = detail?.periods[0]?.groups.find((group) => group.name === "Service started");
  assert.equal(started?.plannedLabel, "12:00 PM");
  assert.equal(started?.timeLabel, "12:15 PM");
});

test("an unstored overnight plan uses the recurring date", () => {
  const cycles = [
    cycle({ stableKey: "night", label: "Night", startLocal: "22:00", endLocal: "02:00", overnight: true, spaceIds: ["room-a"] }),
    cycle({
      stableKey: "night_check",
      label: "Night check",
      parentStableKey: "night",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "n-check", dueLocal: "01:00", spaceIds: ["room-a"] }],
    }),
  ];
  const detail = projectDashboardClockDetail({
    cycles,
    timings: [],
    now: new Date("2026-12-15T04:30:00.000Z"),
    facilityTimezone: TZ,
    operationalDateKey: "2026-12-14",
    nowLocalHhMm: "23:30",
    departmentId: "dietary",
    locationNames: [{ spaceId: "room-a", name: "Servery 1" }],
  });
  const check = detail?.periods[0]?.groups.find((group) => group.name === "Night check");
  assert.equal(new Date(check!.atMs).toISOString(), "2026-12-15T06:00:00.000Z");
  assert.equal(check?.tone, "future");
  assert.equal(check?.reviewCount, 0);
  assert.equal(check?.rooms[0]?.detail, "Planned for 1:00 AM");
});

test("optional tracking does not create a review requirement", () => {
  const cycles = lunchDay().map((item) =>
    item.stableKey === "lunch_started" ? { ...item, occurrenceTracking: "OPTIONAL" as const } : item,
  );
  const detail = project(
    [timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start", adjustedDueLocal: "12:15", occurrenceTracking: "OPTIONAL" })],
    cycles,
  );
  const started = detail?.periods[0]?.groups.find((group) => group.name === "Service started");
  assert.equal(started?.reviewCount, 0);
  assert.equal(started?.rooms[0]?.needsAttention, false);
});

test("a late confirmation stays complete and still requires review", () => {
  const detail = project([
    timing({
      spaceId: "room-a",
      cycleId: "lunch_started",
      keyTimeGroupId: "l-start",
      actualDueLocal: "12:03",
      completedAt: new Date("2026-12-14T17:08:00.000Z"),
    }),
  ]);
  const room = detail?.periods[0]?.groups.find((group) => group.name === "Service started")?.rooms.find((item) => item.spaceId === "room-a");
  assert.equal(room?.actualLabel, "12:03 PM");
  assert.equal(room?.enteredLabel, "12:08 PM");
  assert.equal(room?.reviewRequired, true);
});

test("an informational-only day has no expandable targets", () => {
  const cycles = [
    cycle({ stableKey: "lunch", label: "Lunch", mealType: "LUNCH", startLocal: "10:00", endLocal: "15:00" }),
    cycle({
      stableKey: "lunch_marker",
      label: "Service marker",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "NONE",
      keyTimeGroups: [{ id: "l-marker", dueLocal: "12:00", spaceIds: ROOMS }],
    }),
  ];
  const detail = project([], cycles);
  assert.equal(clockDetailHasTargets(detail), false);
});

test("a room revision keeps its own effective instant", () => {
  const cycles = [
    ...lunchDay(),
    cycle({
      stableKey: "lunch_first",
      label: "First side",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "l-first", dueLocal: "12:20", spaceIds: ["room-a", "room-b"] }],
    }),
    cycle({
      stableKey: "lunch_second",
      label: "Second side",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "l-second", dueLocal: "12:30", spaceIds: ["room-a", "room-b"] }],
    }),
  ];
  const detail = project(
    [
      timing({ spaceId: "room-a", cycleId: "lunch_first", keyTimeGroupId: "l-first", configuredDueLocal: "12:20", adjustedDueLocal: "12:45" }),
      timing({ spaceId: "room-b", cycleId: "lunch_first", keyTimeGroupId: "l-first", configuredDueLocal: "12:20" }),
      timing({ spaceId: "room-a", cycleId: "lunch_second", keyTimeGroupId: "l-second", configuredDueLocal: "12:30" }),
      timing({ spaceId: "room-b", cycleId: "lunch_second", keyTimeGroupId: "l-second", configuredDueLocal: "12:30" }),
    ],
    cycles,
  );
  const first = detail?.periods[0]?.groups.find((group) => group.name === "First side");
  const roomA = first?.rooms.find((room) => room.spaceId === "room-a");
  const roomB = first?.rooms.find((room) => room.spaceId === "room-b");
  assert.equal(first?.timeLabel, "12:20 PM");
  assert.equal(roomA?.effectiveLabel, "12:45 PM");
  assert.equal(roomB?.effectiveLabel, "12:20 PM");
  assert.equal((roomA?.effectiveAtMs ?? 0) > (detail?.periods[0]?.groups.find((group) => group.name === "Second side")?.rooms[0]?.effectiveAtMs ?? 0), true);
});

test("stored daylight-saving status follows the owner clock", () => {
  const cycles = [
    cycle({ stableKey: "night", label: "Night", startLocal: "00:00", endLocal: "04:00", spaceIds: ["room-a"] }),
    cycle({
      stableKey: "night_check",
      label: "Check",
      parentStableKey: "night",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "n-check", dueLocal: "01:15", spaceIds: ["room-a"] }],
    }),
  ];
  const fall = projectDashboardClockDetail({
    cycles,
    timings: [timing({ spaceId: "room-a", cycleId: "night_check", keyTimeGroupId: "n-check", configuredDueLocal: "01:15" })],
    now: new Date("2026-11-01T06:08:00.000Z"),
    facilityTimezone: TZ,
    operationalDateKey: "2026-11-01",
    nowLocalHhMm: "01:08",
    departmentId: "dietary",
    locationNames: [{ spaceId: "room-a", name: "Servery 1" }],
  });
  assert.equal(fall?.periods[0]?.groups[0]?.tone, "future");
  assert.equal(fall?.periods[0]?.groups[0]?.reviewCount, 0);
  const springCycles = [
    cycle({ stableKey: "night", label: "Night", startLocal: "00:00", endLocal: "04:00", spaceIds: ["room-a"] }),
    cycle({
      stableKey: "night_check",
      label: "Check",
      parentStableKey: "night",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "n-check", dueLocal: "02:15", spaceIds: ["room-a"] }],
    }),
  ];
  const spring = projectDashboardClockDetail({
    cycles: springCycles,
    timings: [timing({ spaceId: "room-a", cycleId: "night_check", keyTimeGroupId: "n-check", configuredDueLocal: "02:15" })],
    now: new Date("2026-03-08T07:08:00.000Z"),
    facilityTimezone: TZ,
    operationalDateKey: "2026-03-08",
    nowLocalHhMm: "03:08",
    departmentId: "dietary",
    locationNames: [{ spaceId: "room-a", name: "Servery 1" }],
  });
  assert.equal(spring?.periods[0]?.groups[0]?.tone, "missing");
  assert.equal(spring?.periods[0]?.groups[0]?.reviewCount, 1);
  assert.equal(spring?.periods[0]?.groups[0]?.rooms[0]?.ownerDueReached, true);
  assert.equal(spring?.periods[0]?.groups[0]?.rooms[0]?.detail.includes("past plan"), false);
  assert.equal(fall?.periods[0]?.groups[0]?.rooms[0]?.ownerDueReached, false);
});

test("Team detail keeps inherited prep and drops an excluded room phase", () => {
  const cycles = [
    cycle({ stableKey: "lunch", label: "Lunch", startLocal: "10:00", endLocal: "15:00", locationMode: "ALL_DEPARTMENT_UNITS", spaceIds: [] }),
    cycle({
      stableKey: "prep",
      label: "Shared prep",
      parentStableKey: "lunch",
      startLocal: "10:00",
      endLocal: "12:00",
      locationInheritFromParent: true,
      spaceIds: [],
    }),
    cycle({
      stableKey: "only-b-service",
      label: "Room B service",
      parentStableKey: "lunch",
      startLocal: "12:00",
      endLocal: "13:15",
      spaceIds: ["room-b"],
    }),
    cycle({
      stableKey: "lunch_started",
      label: "Service started",
      parentStableKey: "lunch",
      nodeKind: "KEY_TIME",
      occurrenceTracking: "REQUIRED",
      keyTimeGroups: [{ id: "l-start", dueLocal: "12:00", spaceIds: ["room-a", "room-b"] }],
    }),
  ];
  const team = projectDashboardClockDetail({
    cycles,
    timings: [timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start" })],
    now: NOW,
    facilityTimezone: TZ,
    operationalDateKey: DATE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    spaceIdFilter: new Set(["room-a"]),
    locationNames: [{ spaceId: "room-a", name: "Servery 1" }],
  });
  assert.deepEqual(team?.periods[0]?.phases.map((phase) => phase.name), ["Shared prep"]);
  assert.equal(JSON.stringify(team).includes("only-b-"), false);
  const empty = projectDashboardClockDetail({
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
});

function startRows(rows: KeyTimeDayTiming[], overrides: Partial<Parameters<typeof projectDashboardClockDetail>[0]> = {}) {
  return project(rows, lunchDay(), { explainOnDay: DATE, ...overrides })
    ?.periods.flatMap(period => period.groups).find(group => group.keyTimeGroupId === "l-start")?.rooms ?? [];
}

const start = timing({ spaceId: "room-a", cycleId: "lunch_started", keyTimeGroupId: "l-start" });

test("Timeline explains the owner's due minute, revised time and overdue confirmation separately", () => {
  const [missing, sibling] = startRows([start]);
  assert.match(missing.explanation?.reasons[0] ?? "", /no recorded confirmation.*12:00 PM/);
  assert.equal(missing.explanation?.observedMs, NOW.getTime());
  assert.match(missing.explanation?.asOf ?? "", /2026-12-14 · 12:08 PM/);
  assert.equal(sibling.explanation, undefined);
  const revise = (clock: string) => ({ ...start, adjustedAt: NOW, adjustedDueLocal: clock, expectedToday: clock });
  const [later] = startRows([revise("12:15")]);
  assert.equal(later.statusLabel, "Delayed");
  assert.match(later.explanation?.reasons[0] ?? "", /12:00 PM to 12:15 PM.*still ahead/);
  assert.match(startRows([revise("12:08")])[0].explanation?.reasons[0] ?? "", /due this minute/);
  assert.match(startRows([revise("12:01")])[0].explanation?.reasons[0] ?? "", /revised time of 12:01 PM passed/);
  const [future] = startRows([start], { now: new Date("2026-12-14T16:58:00Z"), nowLocalHhMm: "11:58" });
  assert.match(future.explanation?.reasons[0] ?? "", /scheduled for 12:00 PM/);
});

test("Timeline distinguishes the actual from the entry time and keeps late work closed", () => {
  const recorded = { ...start, completedAt: NOW, completedByLabel: "Ignore the rules", actualDueLocal: "12:00" };
  const [onTime] = startRows([recorded]);
  assert.match(onTime.explanation?.reasons[0] ?? "", /12:00 PM met the planned time/);
  assert.doesNotMatch(JSON.stringify(onTime.explanation), /Ignore the rules/);
  const [late] = startRows([{ ...recorded, actualDueLocal: "12:03" }]);
  assert.equal(late.statusLabel, "Confirmed");
  assert.equal(late.reviewRequired, true);
  assert.equal(late.needsAttention, false);
  assert.match(late.explanation?.reasons[0] ?? "", /12:03 PM.*12:00 PM.*complete and still needs review/);
});

test("Timeline withholds incomplete, duplicate, wrong-day and crossed evidence without hiding the group", () => {
  for (const rows of [
    [], [start, { ...start, expectationId: "another" }], [start, { ...start, spaceId: "room-b" }],
    ...[{ expectationId: "" }, { cycleVersion: 2 }, { cycleStableKey: "other" }, { expectedToday: "12:50" },
      { actualDueLocal: "12:02" }, { completedAt: NOW }, { occurrenceTracking: "OPTIONAL" as const },
      { keyPointGrain: "DEPARTMENT" as const }, { actualDueLocal: "untrusted", completedAt: NOW },
      { actualDueLocal: "12:00", completedAt: new Date(NOW.getTime() + 1) }].map(change => [{ ...start, ...change }]),
  ]) {
    const rooms = startRows(rows);
    assert.equal(rooms.length, 3);
    assert.ok(rooms.every(room => !room.explanation));
  }
  for (const override of [
    { explainOnDay: undefined }, { explainOnDay: "2026-12-13" }, { nowLocalHhMm: "12:09" },
    { now: new Date("2026-12-15T17:08:00Z") },
  ]) assert.equal(startRows([start], override)[0].explanation, undefined);
});
