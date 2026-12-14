import assert from "node:assert/strict";
import test from "node:test";

import type { KeyTimeDayTiming } from "@/lib/operational-cycles/key-time-day-expectation";
import { parseFacilityLocalScheduledStartOnDate } from "@/lib/operational-time";

import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";

import { selectGoverningKeyPointTimings } from "./governing";
import { compareByEffectiveInstantThenIdentity, compareTimelineActionOrder } from "./order";
import { projectEstablishedKeyPoint, projectForecastKeyPoint } from "./project-key-point";
import { presentTimelineScope } from "./scope";

const ZONE = "America/New_York";
const TODAY = "2026-12-14";

function timing(partial: Partial<KeyTimeDayTiming> & Pick<KeyTimeDayTiming, "expectationId" | "spaceId">): KeyTimeDayTiming {
  return {
    expectationId: partial.expectationId,
    spaceId: partial.spaceId,
    spaceName: partial.spaceName ?? partial.spaceId,
    cycleId: partial.cycleId ?? "lunch-start",
    cycleStableKey: partial.cycleStableKey ?? "lunch-start",
    cycleVersion: partial.cycleVersion ?? 4,
    cycleLabel: partial.cycleLabel ?? "Lunch start",
    parentCycleLabel: partial.parentCycleLabel ?? "Lunch",
    displayPath: partial.displayPath ?? "Lunch → Lunch start",
    keyTimeGroupId: partial.keyTimeGroupId ?? "group-lunch",
    configuredDueLocal: partial.configuredDueLocal ?? "12:00",
    adjustedDueLocal: partial.adjustedDueLocal ?? null,
    expectedToday: partial.expectedToday ?? partial.adjustedDueLocal ?? partial.configuredDueLocal ?? "12:00",
    actualDueLocal: partial.actualDueLocal ?? null,
    completedAt: partial.completedAt ?? null,
    adjustedAt: partial.adjustedAt ?? null,
    occurrenceTracking: partial.occurrenceTracking,
    keyPointGrain: partial.keyPointGrain,
  };
}

test("a published Key Point keeps one occurrence key across adjustment and late completion", () => {
  const open = projectEstablishedKeyPoint({
    timing: timing({ expectationId: "exp-front-park", spaceId: "front-park" }),
    serviceDate: TODAY,
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  const adjusted = projectEstablishedKeyPoint({
    timing: timing({
      expectationId: "exp-front-park",
      spaceId: "front-park",
      adjustedDueLocal: "12:10",
      expectedToday: "12:10",
      cycleVersion: 5,
    }),
    serviceDate: TODAY,
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  const late = projectEstablishedKeyPoint({
    timing: timing({
      expectationId: "exp-front-park",
      spaceId: "front-park",
      actualDueLocal: "12:03",
      completedAt: new Date("2026-12-14T17:03:00.000Z"),
    }),
    serviceDate: TODAY,
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  assert.ok(open && adjusted && late);
  assert.equal(open.identity.occurrenceKey, "key-point:2026-12-14:exp-front-park");
  assert.equal(adjusted.identity.occurrenceKey, open.identity.occurrenceKey);
  assert.equal(late.identity.occurrenceKey, open.identity.occurrenceKey);
  assert.equal(adjusted.identity.sourceRevision, "5");
  assert.equal(adjusted.timing.effectiveLocal, "12:10");
  assert.equal(open.mode, "operational");
  assert.equal(open.ownerStatus, "overdue");
  assert.equal(open.executionOpen, true);
  assert.equal(open.acceptsCompletion, true);
  assert.equal(late.ownerStatus, "completed_late");
  assert.equal(late.executionOpen, false);
  assert.equal(late.reviewRequired, true);
  assert.equal(late.acceptsCompletion, false);
  assert.equal(late.timing.actualLocal, "12:03");
});

test("the same label on another service date is a different occurrence", () => {
  const monday = projectEstablishedKeyPoint({
    timing: timing({ expectationId: "exp-mon", spaceId: "front-park" }),
    serviceDate: "2026-12-14",
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  const tuesday = projectEstablishedKeyPoint({
    timing: timing({ expectationId: "exp-tue", spaceId: "front-park" }),
    serviceDate: "2026-12-15",
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  assert.ok(monday && tuesday);
  assert.equal(monday.label, tuesday.label);
  assert.notEqual(monday.identity.occurrenceKey, tuesday.identity.occurrenceKey);
});

test("a draft Operating Rhythm does not enter the Timeline", () => {
  assert.equal(
    projectEstablishedKeyPoint({
      timing: timing({ expectationId: "exp-draft", spaceId: "front-park" }),
      serviceDate: TODAY,
      todayKey: TODAY,
      timeZone: ZONE,
      nowLocalHhMm: "12:08",
      departmentId: "dietary",
      cycleStatus: "DRAFT",
    }),
    null,
  );
});

test("a past missing required Key Point stays overdue and a future one does not", () => {
  const past = projectEstablishedKeyPoint({
    timing: timing({ expectationId: "exp-past", spaceId: "front-park" }),
    serviceDate: "2026-12-13",
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "08:00",
    departmentId: "dietary",
    cycleStatus: "RETIRED",
  });
  const future = projectEstablishedKeyPoint({
    timing: timing({ expectationId: "exp-future", spaceId: "front-park" }),
    serviceDate: "2026-12-15",
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "18:00",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  assert.equal(past?.ownerStatus, "overdue");
  assert.equal(past?.ownerStatusLabel, "Overdue 1200 min");
  assert.equal(past?.mode, "historical");
  assert.equal(past?.executionOpen, true);
  assert.equal(past?.acceptsCompletion, false);
  assert.equal(future?.ownerStatus, "upcoming");
  assert.equal(future?.mode, "forecast");
  assert.equal(future?.executionOpen, false);
  assert.equal(future?.acceptsCompletion, false);
  assert.equal(future?.ownerStatusLabel.includes("Overdue"), false);
  const hourPast = projectEstablishedKeyPoint({
    timing: timing({ expectationId: "exp-hour", spaceId: "front-park", configuredDueLocal: "12:00", expectedToday: "12:00" }),
    serviceDate: "2026-12-15",
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "13:00",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  assert.equal(hourPast?.ownerStatus, "upcoming");
  assert.equal(hourPast?.ownerStatusLabel, "Due 12:00 PM");
  assert.equal(hourPast?.mode, "forecast");
  assert.equal(hourPast?.acceptsCompletion, false);
});

test("location and department Key Points keep separate places", () => {
  const room = projectEstablishedKeyPoint({
    timing: timing({ expectationId: "exp-room", spaceId: "front-park", keyPointGrain: "LOCATION" }),
    serviceDate: TODAY,
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  const department = projectEstablishedKeyPoint({
    timing: timing({
      expectationId: "exp-dept",
      spaceId: "department",
      keyPointGrain: "DEPARTMENT",
      cycleId: "handoff",
    }),
    serviceDate: TODAY,
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  assert.equal(room?.identity.placeId, "front-park");
  assert.equal(department?.identity.placeId, "department");
  assert.notEqual(room?.identity.occurrenceKey, department?.identity.occurrenceKey);
});

test("two departments and two overlapping locations stay distinct", () => {
  const dietary = projectForecastKeyPoint({
    serviceDate: TODAY,
    cycleId: "dietary-lunch",
    version: 2,
    label: "Lunch start",
    dueLocal: "12:00",
    spaceId: "front-park",
    departmentId: "dietary",
    timeZone: ZONE,
  });
  const evs = projectForecastKeyPoint({
    serviceDate: TODAY,
    cycleId: "evs-rounds",
    version: 2,
    label: "Lunch start",
    dueLocal: "12:00",
    spaceId: "front-park",
    departmentId: "evs",
    timeZone: ZONE,
  });
  const otherRoom = projectEstablishedKeyPoint({
    timing: timing({
      expectationId: "exp-other",
      spaceId: "lighthouse",
      adjustedDueLocal: "12:20",
      expectedToday: "12:20",
    }),
    serviceDate: TODAY,
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  const front = projectEstablishedKeyPoint({
    timing: timing({ expectationId: "exp-front", spaceId: "front-park" }),
    serviceDate: TODAY,
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  assert.notEqual(dietary.identity.occurrenceKey, evs.identity.occurrenceKey);
  assert.equal(dietary.acceptsCompletion, false);
  assert.equal(dietary.factKind, "forecast");
  assert.equal(dietary.identity.occurrenceId, null);
  assert.notEqual(dietary.identity.occurrenceKey, front?.identity.occurrenceKey);
  assert.ok(front?.timing.effectiveInstant && otherRoom?.timing.effectiveInstant);
  assert.ok(front.timing.effectiveInstant.getTime() < otherRoom.timing.effectiveInstant.getTime());
  assert.notEqual(front.identity.occurrenceKey, otherRoom.identity.occurrenceKey);
});

test("overnight wall times on one service date keep their civil order", () => {
  const afterMidnight = parseFacilityLocalScheduledStartOnDate("00:15", TODAY, ZONE);
  const lateEvening = parseFacilityLocalScheduledStartOnDate("23:30", TODAY, ZONE);
  assert.ok(afterMidnight && lateEvening);
  assert.ok(afterMidnight.getTime() < lateEvening.getTime());
  assert.equal(
    compareByEffectiveInstantThenIdentity(
      { effectiveInstant: lateEvening, stableId: "late" },
      { effectiveInstant: afterMidnight, stableId: "early" },
    ) > 0,
    true,
  );
});

test("daylight-saving boundaries use Operational Time and do not fork the instant", () => {
  const beforeGap = parseFacilityLocalScheduledStartOnDate("01:30", "2026-03-08", ZONE);
  const afterGap = parseFacilityLocalScheduledStartOnDate("03:30", "2026-03-08", ZONE);
  assert.ok(beforeGap && afterGap);
  assert.ok(beforeGap.getTime() < afterGap.getTime());
  const first = parseFacilityLocalScheduledStartOnDate("01:30", "2026-11-01", ZONE);
  const second = parseFacilityLocalScheduledStartOnDate("01:30", "2026-11-01", ZONE);
  assert.equal(first?.getTime(), second?.getTime());
});

test("equal priority uses the earliest instant, then stable identity, and leaves undated items undated", () => {
  const later = { domainPriorityRank: 3, effectiveInstant: new Date("2026-12-14T19:30:00.000Z"), stableId: "WORK_ORDER:A check" };
  const earlier = { domainPriorityRank: 3, effectiveInstant: new Date("2026-12-14T17:30:00.000Z"), stableId: "WORK_ORDER:Z check" };
  const undatedA = { domainPriorityRank: 3, effectiveInstant: null, stableId: "WORK_ORDER:zzz" };
  const undatedZ = { domainPriorityRank: 3, effectiveInstant: null, stableId: "WORK_ORDER:aaa" };
  assert.ok(compareTimelineActionOrder(earlier, later) < 0);
  assert.ok(compareTimelineActionOrder(earlier, undatedA) < 0);
  assert.equal(undatedA.effectiveInstant, null);
  assert.ok(compareTimelineActionOrder(undatedZ, undatedA) < 0);
  const emergency = { domainPriorityRank: 0, effectiveInstant: later.effectiveInstant, stableId: "WORK_ORDER:A check" };
  assert.ok(compareTimelineActionOrder(emergency, earlier) < 0);
});

test("unauthorized and unavailable scopes are not an empty day", () => {
  assert.equal(presentTimelineScope({ availability: "evaluated", entries: [] }).isEmpty, true);
  assert.equal(presentTimelineScope({ availability: "unauthorized", entries: [] }).isEmpty, false);
  assert.equal(presentTimelineScope({ availability: "unavailable", entries: [] }).isEmpty, false);
  const scoped = presentTimelineScope({
    availability: "evaluated",
    entries: [projectForecastKeyPoint({
      serviceDate: TODAY,
      cycleId: "lunch",
      version: 1,
      label: "Lunch start",
      dueLocal: "12:00",
      spaceId: null,
      departmentId: "dietary",
    })],
  });
  assert.equal(scoped.isEmpty, false);
  assert.equal(scoped.entries[0]?.identity.placeId, null);
});

function keyPointCycle(partial: Partial<OperationalCycleDefinition> & Pick<OperationalCycleDefinition, "id" | "version" | "status">): OperationalCycleDefinition {
  return {
    id: partial.id,
    stableKey: "lunch-start",
    parentStableKey: "lunch",
    nodeKind: "KEY_TIME",
    version: partial.version,
    label: "Lunch start",
    description: null,
    cycleType: "CUSTOM",
    displaySequence: 1,
    startLocal: null,
    endLocal: null,
    overnight: false,
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    effectiveFrom: partial.effectiveFrom ?? new Date("2026-01-01T00:00:00.000Z"),
    effectiveTo: partial.effectiveTo ?? null,
    mealType: null,
    locationMode: "EXPLICIT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: [],
    status: partial.status,
    unitIds: [],
    spaceIds: ["s7"],
    milestoneTimes: [],
    keyTimeGroups: partial.keyTimeGroups ?? [{ id: partial.id === "v3" ? "g3" : "g4", dueLocal: "12:00", spaceIds: ["s7"] }],
  };
}

test("a superseded expectation is not governing beside the published version", () => {
  const cycles = [
    keyPointCycle({
      id: "v3",
      version: 3,
      status: "RETIRED",
      effectiveTo: new Date("2026-12-13T00:00:00.000Z"),
    }),
    keyPointCycle({
      id: "v4",
      version: 4,
      status: "PUBLISHED",
      effectiveFrom: new Date("2026-12-14T00:00:00.000Z"),
    }),
  ];
  const timings = [
    timing({ expectationId: "exp-v3", spaceId: "s7", cycleId: "v3", cycleVersion: 3, keyTimeGroupId: "g3" }),
    timing({
      expectationId: "exp-v4",
      spaceId: "s7",
      cycleId: "v4",
      cycleVersion: 4,
      keyTimeGroupId: "g4",
      actualDueLocal: "12:03",
    }),
  ];
  const governing = selectGoverningKeyPointTimings({ cycles, timings, serviceDate: TODAY });
  assert.deepEqual(governing.map((row) => row.expectationId), ["exp-v4"]);
  const historical = selectGoverningKeyPointTimings({
    cycles,
    timings: [timings[0]!],
    serviceDate: "2026-12-13",
  });
  assert.deepEqual(historical.map((row) => row.expectationId), ["exp-v3"]);
});

test("an authoritative empty catalog drops a stored expectation", () => {
  const stored = timing({ expectationId: "exp-am", spaceId: "s7", cycleId: "am", keyTimeGroupId: "am-g" });
  assert.deepEqual(
    selectGoverningKeyPointTimings({ cycles: [], timings: [stored], serviceDate: TODAY }),
    [],
  );
});

test("a parent Cycle without Key Point definitions drops a stored expectation", () => {
  const period = keyPointCycle({ id: "day", version: 1, status: "PUBLISHED" });
  period.nodeKind = "PERIOD";
  period.keyTimeGroups = [];
  const stored = timing({ expectationId: "exp-am", spaceId: "s7", cycleId: "am", keyTimeGroupId: "am-g" });
  assert.deepEqual(
    selectGoverningKeyPointTimings({ cycles: [period], timings: [stored], serviceDate: TODAY }),
    [],
  );
});

test("explicitly pre-scoped timings stay selected when the catalog is empty", () => {
  const stored = timing({ expectationId: "exp-am", spaceId: "s7", cycleId: "am", keyTimeGroupId: "am-g" });
  assert.equal(
    selectGoverningKeyPointTimings({
      cycles: [],
      timings: [stored],
      serviceDate: TODAY,
      catalog: "pre-scoped",
    })[0]?.expectationId,
    "exp-am",
  );
});

test("the governing definition supplies occurrence tracking the stored row omitted", () => {
  const cycle = keyPointCycle({ id: "am", version: 1, status: "PUBLISHED" });
  cycle.occurrenceTracking = "NONE";
  cycle.keyTimeGroups = [{ id: "am-g", dueLocal: "07:00", spaceIds: ["s7"] }];
  const [row] = selectGoverningKeyPointTimings({
    cycles: [cycle],
    timings: [timing({
      expectationId: "exp-am",
      spaceId: "s7",
      cycleId: "am",
      keyTimeGroupId: "am-g",
      configuredDueLocal: "07:00",
      expectedToday: "07:00",
    })],
    serviceDate: TODAY,
  });
  assert.equal(row?.occurrenceTracking, "NONE");
  const projected = projectEstablishedKeyPoint({
    timing: row!,
    serviceDate: TODAY,
    todayKey: TODAY,
    timeZone: ZONE,
    nowLocalHhMm: "12:08",
    departmentId: "dietary",
    cycleStatus: "PUBLISHED",
  });
  assert.equal(projected?.ownerStatus, "upcoming");
  assert.equal(projected?.ownerStatusLabel, "Due 7:00 AM");
  assert.equal(projected?.acceptsCompletion, false);
});
