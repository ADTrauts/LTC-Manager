/**
 * Production-shaped Key Point eligibility.
 * Database methods are simulated. No row is written.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { projectDashboardClockDetail } from "@/lib/dashboard/clock-detail";
import { explainLocationRisk } from "@/lib/locations/exception-first/explain-risk";
import type { KeyPointOccurrenceSource } from "@/lib/operational-cycles/cycle-canonical";
import { materializeKeyTimeDayExpectations } from "@/lib/operational-cycles/materialize-key-time-day-expectations";
import { loadPublishedCyclesWithKeyTimesForDate } from "@/lib/operational-cycles/load-published-cycles";
import {
  presentLocationRunOperation,
  selectCurrentDayKeyTimeGroups,
} from "@/lib/operational-cycles/present-run-operation";
import { composeRuntimeLocationStates } from "@/lib/runtime-location-state";
import { composeEmployeeRuntimeFlow } from "@/lib/employee-runtime-flow/compose";
import { presentEmployeeRuntimeExperience } from "@/lib/employee-runtime-flow/present";

const now = new Date("2026-12-14T12:08:00-05:00");
const timezone = "America/New_York";
const operationalDateKey = "2026-12-14";
const nowLocalHhMm = "12:08";
const facilityId = "f";
const departmentId = "d";
const spaceId = "s";
const unitId = "u";
const place = {
  spaceId,
  unitId,
  departmentId,
  name: "2C Servery",
  unitName: "2C",
  departmentLabel: "Food and Nutrition",
  departmentKey: "DIETARY",
  floorName: null,
  neighborhoodName: null,
  roomTypeKey: null,
  roomTypeLabel: null,
  facilityRoomTypeId: null,
};
const location = { spaceId, unitId, title: place.name, roomTypeLabel: null, contextLabel: place.unitName };
const parent = {
  id: "day",
  stableKey: "day",
  label: "Day",
  nodeKind: "PERIOD" as const,
  status: "PUBLISHED" as const,
  locations: [] as { unitId: string | null; spaceId?: string | null }[],
  version: 1,
  locationMode: "ALL_DEPARTMENT_UNITS" as const,
  effectiveFrom: new Date("2026-01-01T00:00:00Z"),
  effectiveTo: null,
  applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
  displaySequence: 1,
  cycleType: "CUSTOM" as const,
  startLocal: "06:00",
  endLocal: "19:00",
  overnight: false,
  expectedMilestones: [],
  milestoneTimes: [],
  keyTimeGroups: [] as { id: string; dueLocal: string; rooms: { spaceId: string }[] }[],
  description: null,
  mealType: null,
};

type Point = {
  id: string;
  label: string;
  due: string;
  tracking: "NONE" | "OPTIONAL" | "REQUIRED";
  adjusted?: string;
  stale?: boolean;
  saved?: {
    cycleVersion?: number;
    cycleStableKey?: string;
    configuredDueLocal?: string;
    adjustedAt?: Date | null;
  };
};

const first: Point = { id: "am", label: "Morning marker", due: "07:00", tracking: "NONE" };
const second: Point = { id: "side", label: "Second side", due: "12:30", tracking: "REQUIRED" };
const last: Point = { id: "check", label: "Later check", due: "14:00", tracking: "REQUIRED", adjusted: "14:30" };

async function readCase(points: Point[], day = operationalDateKey, actuals: KeyPointOccurrenceSource[] = []) {
  const db = {
    facility: { findUnique: async () => ({ timezone }) },
    departmentOperationalCycle: {
      findMany: async () => [
        parent,
        ...points.filter((point) => !point.stale).map((point) => ({
          ...parent,
          id: point.id,
          stableKey: point.id,
          label: point.label,
          nodeKind: "KEY_TIME" as const,
          keyPointGrain: "LOCATION" as const,
          parentStableKey: parent.stableKey,
          startLocal: null,
          endLocal: null,
          occurrenceTracking: point.tracking,
          keyTimeGroups: [{ id: `${point.id}-g`, dueLocal: point.due, rooms: [{ spaceId }] }],
        })),
      ],
    },
    operationalCycleKeyTimeDayExpectation: {
      findMany: async () => points.map((point) => ({
        id: `exp-${point.id}`,
        spaceId,
        cycleId: point.id,
        cycleStableKey: point.id,
        cycleVersion: 1,
        cycleLabel: point.label,
        parentCycleLabel: "Day",
        displayPath: `Day → ${point.label}`,
        keyTimeGroupId: `${point.id}-g`,
        configuredDueLocal: point.due,
        adjustedDueLocal: point.adjusted ?? null,
        actualDueLocal: null,
        completedAt: null,
        adjustedAt: null,
        ...point.saved,
        space: { unitId, name: place.name, unit: { name: place.unitName } },
      })),
    },
    operationalCycleKeyPointActual: {
      // Honor the actual select. A full-row stub can hide a lost correction link.
      findMany: async ({ select }: { select: Record<string, boolean> }) =>
        actuals.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => select[key]))),
    },
  };
  const cycles = await loadPublishedCyclesWithKeyTimesForDate(facilityId, departmentId, day, db as never);
  const { timings } = await materializeKeyTimeDayExpectations({
    facilityId,
    departmentId,
    now,
    operationalDateKey: day,
    createIfMissing: false,
  }, db as never);
  const model = {
    cycles,
    timings,
    timezone,
    now,
    nowLocalHhMm,
    operationalDateKey: day,
    provenance: "NEW_PERIOD_KEY_TIME" as const,
  };
  const groups = selectCurrentDayKeyTimeGroups(cycles, timings, nowLocalHhMm, undefined, day, operationalDateKey);
  const run = presentLocationRunOperation({
    ...model,
    spaceId,
    location,
    facilityTimezone: timezone,
    canComplete: true,
    canAdjust: true,
  });
  const [state] = composeRuntimeLocationStates({
    facilityId,
    facilityName: "Test",
    now,
    operationalDateKey: day,
    timezone,
    nowLocalHhMm,
    spaces: [place],
    operationalAssignmentsEnabled: false,
    runModelsByDepartmentId: new Map([[departmentId, model]]),
    coverageTemplatesByDepartmentId: new Map(),
    coveragePlanByDepartmentId: new Map(),
    assignmentsByDepartmentId: new Map(),
    evidenceBySpaceId: new Map(),
    assetsBySpaceId: new Map(),
    issuesBySpaceId: new Map(),
    serveryEventsByUnitId: new Map(),
    programsBySpaceId: new Map(),
  });
  const flow = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: false,
    templateEvidence: [],
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId,
      unitName: "2C",
      scopeKind: "SPACES",
      status: "ACTIVE",
      startsAt: new Date("2026-12-14T06:00:00-05:00"),
      endsAt: new Date("2026-12-14T19:00:00-05:00"),
    },
    upcomingAssignment: null,
    assignmentLocations: [{
      unitSpaceId: spaceId,
      unitId,
      label: place.name,
      sortOrder: 0,
      roomNumber: null,
      spaceName: place.name,
      unitName: "2C",
    }],
    spaceRefs: [{ spaceId, departmentId, unitId, displayName: place.name }],
    states: state ? [state] : [],
  });
  const view = presentEmployeeRuntimeExperience({
    flow,
    grain: "space",
    spaceId,
    landingUnitId: unitId,
    timezone,
  });
  return { groups, run, state, flow, view, model };
}

test("12:30 Second side stays ahead of an adjusted 2:30 check", async () => {
  const row = await readCase([second, last]);
  assert.equal(row.flow.next.sourceId, "key-point:2026-12-14:exp-side");
  assert.equal(row.view.next?.label, "Second side");
});

test("an elapsed NONE marker stays visible without overdue work or completion", async () => {
  const row = await readCase([first, second, last]);
  assert.equal(row.groups.every((group) => group.overdue === 0), true);
  assert.equal(row.run.keyTimes.some((item) => /overdue/i.test(item.statusLabel)), false);
  assert.equal(row.run.keyTimes.find((item) => item.expectationId === "exp-am")?.canComplete, false);
  assert.equal(row.run.keyTimes.some((item) => item.expectationId === "exp-am"), true);
  assert.equal(row.state?.next?.label, "Second side");
  assert.equal(row.view.next?.label, "Second side");
  assert.equal(row.flow.next.sourceId, "key-point:2026-12-14:exp-side");
});

test("a later informational marker stays visible and does not take Second side or Start", async () => {
  const row = await readCase([
    { id: "marker", label: "Service marker", due: "12:15", tracking: "NONE" },
    second,
    last,
  ]);
  const marker = row.run.keyTimes.find((item) => item.expectationId === "exp-marker");
  assert.ok(marker);
  assert.equal(marker.canComplete, false);
  assert.equal(/overdue/i.test(marker.statusLabel), false);
  assert.equal(row.state?.milestones.items.some((item) => item.label === "Service marker"), true);
  assert.equal(row.state?.next?.label, "Service marker");
  assert.equal(row.flow.next.label, "Second side");
  assert.equal(row.flow.next.sourceId, "key-point:2026-12-14:exp-side");
  assert.equal(row.view.next?.label, "Second side");
  assert.equal(row.view.next?.href, "#employee-key-time-exp-side");
  assert.equal(row.flow.items.find((item) => item.label === "Service marker")?.acceptsCompletion, false);
});

test("a lone NONE marker stays in Location Next without an employee action", async () => {
  const row = await readCase([{ ...first, label: "Service marker", due: "12:15" }]);
  assert.equal(row.run.keyTimes[0]?.canComplete, false);
  assert.equal(row.view.locationNext?.label, "Service marker");
  assert.equal(row.flow.next.kind, "none");
  assert.equal(row.view.next, null);
});

test("an elapsed OPTIONAL marker can be recorded and does not displace Second side", async () => {
  const row = await readCase([{ ...first, tracking: "OPTIONAL", due: "08:00" }, second, last]);
  assert.equal(row.groups.every((group) => group.overdue === 0), true);
  assert.equal(row.run.keyTimes.some((item) => /overdue/i.test(item.statusLabel)), false);
  assert.equal(row.run.keyTimes.find((item) => item.expectationId === "exp-am")?.canComplete, true);
  assert.equal(row.view.next?.label, "Second side");
  assert.equal(row.flow.next.sourceId, "key-point:2026-12-14:exp-side");
});

test("a stored expectation with no applicable definition is not active work", async () => {
  const row = await readCase([{ ...first, tracking: "REQUIRED", stale: true }]);
  assert.equal(row.groups.length, 0);
  assert.equal(row.run.keyTimes.some((item) => item.expectationId === "exp-am"), false);
  assert.notEqual(row.flow.next.sourceId, "key-point:2026-12-14:exp-am");
  assert.notEqual(row.view.next?.label, "Morning marker");
});

test("yesterday at noon is overdue across the date and stays read-only", async () => {
  const row = await readCase([{ ...second, due: "12:00" }], "2026-12-13");
  const old = row.run.keyTimes[0];
  assert.ok(old);
  assert.match(old.statusLabel, /overdue/i);
  assert.equal(/overdue 8 min/i.test(old.statusLabel), false);
  assert.equal(old.statusLabel, "Overdue 1448 min");
  assert.equal(old.canComplete, false);
});

test("tomorrow at noon stays a read-only due label", async () => {
  const row = await readCase([{ ...second, due: "12:00" }], "2026-12-15");
  const upcoming = row.run.keyTimes[0];
  assert.ok(upcoming);
  assert.equal(/overdue/i.test(upcoming.statusLabel), false);
  assert.equal(upcoming.canComplete, false);
  assert.equal(upcoming.statusLabel, "Due 12:00 PM");
});

for (const order of ["01", "10", "012", "021", "102", "120", "201", "210"]) {
  for (const late of [false, true]) {
    test(`tied corrections in order ${order} end ${late ? "late" : "on time"} on Timeline and Locations`, async () => {
      // Descending IDs ensure sorting identifiers cannot stand in for following the chain.
      const ids = order.length === 2 ? ["z", "a"] : ["z", "b", "a"];
      const finalTime = late ? "12:05" : "11:59";
      const superseded = late ? ["11:59", "11:58"] : ["12:05", "12:04"];
      const rows = ids.map((id, i) => ({
        id, correctsActualId: ids[i - 1] ?? null, cycleId: second.id, spaceId, recordedAt: now,
        actualLocal: i === ids.length - 1 ? finalTime : superseded[i],
      }));
      const { state, model } = await readCase(
        [{ ...second, due: "12:00" }], operationalDateKey, [...order].map(i => rows[Number(i)]),
      );
      assert.equal(model.timings[0].actualDueLocal, finalTime);
      const room = projectDashboardClockDetail({
        ...model, departmentId, facilityTimezone: timezone, locationNames: [place], explainOnDay: operationalDateKey,
      })?.periods[0]?.groups[0]?.rooms[0];
      assert.ok(room?.explanation);
      assert.equal(room.reviewRequired, late);
      assert.equal(room.actualLabel, late ? "12:05 PM" : "11:59 AM");
      assert.ok(state);
      assert.equal(state.milestones.items[0]?.statusKey, late ? "completed_late" : "completed_on_time");
      assert.equal(state.answers.pace, late ? "at_risk" : "ready");
      const why = explainLocationRisk(state, {
        facilityId, departmentId, rooms: new Map([[spaceId, unitId]]), nowMs: now.getTime(),
      });
      assert.deepEqual(why?.reasons, late ? room.explanation.reasons : undefined);
    });
  }
}

for (const { name, adjusted, saved, expected } of [
  { name: "original plan", adjusted: undefined, saved: {}, expected: /planned time of 12:00 PM/ },
  { name: "revision at observation", adjusted: "12:01", saved: { adjustedAt: now }, expected: /revised time of 12:01 PM/ },
  { name: "future revision", adjusted: "12:01", saved: { adjustedAt: new Date(now.getTime() + 60_000) } },
  { name: "undated revision", adjusted: "12:01", saved: {} },
  { name: "wrong version", saved: { cycleVersion: 2 } },
  { name: "wrong stable key", saved: { cycleStableKey: "other" } },
  { name: "wrong configured time", saved: { configuredDueLocal: "11:45" } },
]) {
  test(`Timeline, Locations and Job Flow agree on when to explain a noon Key Point: ${name}`, async () => {
    const { state, model, view } = await readCase([{ ...second, due: "12:00", adjusted, saved }]);
    const room = projectDashboardClockDetail({
      ...model, departmentId, facilityTimezone: timezone, locationNames: [place], explainOnDay: operationalDateKey,
    })?.periods[0]?.groups[0]?.rooms[0];
    assert.ok(room?.needsAttention);
    assert.ok(state);
    assert.equal(state.milestones.items[0]?.statusKey, "overdue");
    assert.equal(state.answers.pace, "at_risk");
    const explanation = explainLocationRisk(state, {
      facilityId, departmentId, rooms: new Map([[spaceId, unitId]]), nowMs: now.getTime(),
    });
    if (expected) assert.match(room.explanation?.reasons[0] ?? "", expected);
    else assert.equal(room.explanation, undefined);
    assert.deepEqual(explanation, room.explanation);
    assert.equal(view.next?.sourceId, "key-point:2026-12-14:exp-side");
    assert.equal(view.next?.href, "#employee-key-time-exp-side");
    assert.equal(view.next?.actionLabel, "Start");
    if (expected) assert.match(view.next?.explanation?.reason ?? "", /Key Point is overdue/);
    else assert.equal(view.next?.explanation, undefined);
    if (adjusted) assert.equal(state.milestones.items[0].timing.adjustedAt, model.timings[0].adjustedAt);
  });
}

test("a corrected late actual cannot validate a deadline revision saved after observation", async () => {
  const point = {
    ...second, due: "12:00", adjusted: "12:01", saved: { adjustedAt: new Date(now.getTime() + 60_000) },
  };
  const original = { id: "z", correctsActualId: null, cycleId: second.id, spaceId, recordedAt: now, actualLocal: "11:59" };
  const correction = { ...original, id: "a", correctsActualId: original.id, actualLocal: "12:05" };
  for (const rows of [[original, correction], [correction, original]]) {
    const { state, model } = await readCase([point], operationalDateKey, rows);
    const room = projectDashboardClockDetail({
      ...model, departmentId, facilityTimezone: timezone, locationNames: [place], explainOnDay: operationalDateKey,
    })?.periods[0]?.groups[0]?.rooms[0];
    assert.ok(room?.reviewRequired);
    assert.equal(room.actualLabel, "12:05 PM");
    assert.equal(room.explanation, undefined);
    assert.ok(state);
    assert.equal(state.milestones.items[0]?.statusKey, "completed_late");
    assert.equal(state.answers.pace, "at_risk");
    assert.equal(explainLocationRisk(state, {
      facilityId, departmentId, rooms: new Map([[spaceId, unitId]]), nowMs: now.getTime(),
    }), undefined);
  }
});

// Both rooms share a published time. A later change to one must not move the
// other room or supply evidence for it, regardless of database row order.
for (const [label, delta] of [["at observation", 0], ["after observation", 1]] as const) {
  test(`one room's Lunch revision saved ${label} leaves its neighbor's reason intact`, async () => {
    const { model } = await readCase([{ ...second, label: "Lunch" }]);
    const neighbor = { ...place, spaceId: "neighbor", name: "Other servery" };
    const cycles = model.cycles.map(cycle => ({
      ...cycle,
      keyTimeGroups: cycle.keyTimeGroups?.map(group => ({ ...group, spaceIds: [spaceId, neighbor.spaceId] })),
    }));
    const base = model.timings[0];
    const changed = {
      ...base, adjustedDueLocal: "12:45", expectedToday: "12:45",
      adjustedAt: new Date(now.getTime() + delta),
    };
    const unchanged = { ...base, expectationId: "other", spaceId: neighbor.spaceId, spaceName: neighbor.name };
    for (const timings of [[changed, unchanged], [unchanged, changed]]) {
      const input = {
        ...model, cycles, timings, departmentId, facilityTimezone: timezone,
        locationNames: [place, neighbor], explainOnDay: operationalDateKey,
      };
      const snapshot = structuredClone(input);
      const detail = projectDashboardClockDetail(input);
      const rooms = detail?.periods.flatMap(period => period.groups.flatMap(group => group.rooms));
      assert.equal(rooms?.length, 2);
      const target = rooms?.find(room => room.spaceId === spaceId);
      const other = rooms?.find(room => room.spaceId === neighbor.spaceId);
      assert.equal(target?.expectationId, changed.expectationId);
      assert.equal(other?.expectationId, unchanged.expectationId);
      if (delta === 0) assert.match(target?.explanation?.reasons[0] ?? "", /12:30 PM to 12:45 PM/);
      else assert.equal(target?.explanation, undefined);
      assert.equal(other?.revisedLabel, null);
      assert.match(other?.explanation?.reasons[0] ?? "", /scheduled for 12:30 PM/);
      assert.deepEqual(input, snapshot);
    }
  });
}
