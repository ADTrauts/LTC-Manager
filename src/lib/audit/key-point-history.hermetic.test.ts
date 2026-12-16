/**
 * TL-02F Key Point reconstruction for Audit and Reports.
 * Synthetic rows and the real loaders. No database.
 */
import assert from "node:assert/strict";
import test from "node:test";

import type { PrismaClient } from "@prisma/client";

import { loadOperationalTimingAudit } from "@/lib/audit/load-timing-audit";
import { mapCycleRow } from "@/lib/operational-cycles/load-published-cycles";
import { milestoneVarianceLabel } from "@/lib/operational-review/milestone-variance";
import { composeOperationalReviewDay } from "@/lib/operational-review/compose-operational-review-day";
import { loadOperationalReviewDayFacts } from "@/lib/operational-review/load-operational-review-day-facts";
import { loadOperationalReviewRange } from "@/lib/operational-review/load-operational-review-range";
import { presentOperationalReviewRange } from "@/lib/operational-review/present-operational-review-range";
import { planKeyTimeDayExpectations } from "@/lib/operational-cycles/plan-key-time-day-expectations";
import { presentOperationalReviewDay } from "@/lib/operational-review/present-operational-review-day";
import { parseFacilityLocalScheduledStartOnDate } from "@/lib/operational-time";
import { reconstructKeyPointHistory } from "@/lib/timeline/reconstruct-key-points";

const zone = "America/New_York";
const day = "2026-12-14";
const prior = "2026-12-13";
const now = new Date("2026-12-16T17:08:00Z");
const lunch = "lunch_service_started";

function stamp(clock: string, serviceDate = day) {
  return new Date(`${serviceDate}T${clock}:00Z`);
}

type Row = Record<string, unknown>;

function matches(row: Row, where: Row = {}) {
  for (const [key, filter] of Object.entries(where)) {
    if (key === "OR") {
      if (!(filter as Row[]).some((item) => matches(row, item))) return false;
      continue;
    }
    if (key === "AND") {
      if (!(filter as Row[]).flat().every((item) => matches(row, item as Row))) return false;
      continue;
    }
    if (!(key in row) || filter === undefined) continue;
    const value = row[key];
    if (filter instanceof Date) {
      if (+(value as Date) !== +filter) return false;
      continue;
    }
    if (!filter || typeof filter !== "object") {
      if (value !== filter) return false;
      continue;
    }
    const clause = filter as { in?: unknown[]; not?: unknown; gte?: unknown; lte?: unknown; lt?: unknown };
    if (clause.in && !clause.in.includes(value)) return false;
    if ("not" in clause && value === clause.not) return false;
    if (clause.gte && !((value as number) >= (clause.gte as number))) return false;
    if (clause.lte && !((value as number) <= (clause.lte as number))) return false;
    if (clause.lt && !((value as number) < (clause.lt as number))) return false;
  }
  return true;
}

function read(rows: Row[]) {
  const findMany = async (query: { where?: Row; orderBy?: Row | Row[]; select?: Record<string, boolean> } = {}) => {
    const found = rows.filter((row) => matches(row, query.where));
    if (query.orderBy) {
      found.sort((left, right) => {
        for (const order of [query.orderBy].flat()) {
          for (const [key, direction] of Object.entries(order ?? {})) {
            const delta = (left[key] as number) > (right[key] as number) ? 1 : (left[key] as number) < (right[key] as number) ? -1 : 0;
            if (delta) return direction === "desc" ? -delta : delta;
          }
        }
        return 0;
      });
    }
    return found.map((row) =>
      query.select ? Object.fromEntries(Object.entries(row).filter(([key]) => query.select?.[key])) : { ...row },
    );
  };
  const first = async (query?: { where?: Row; select?: Record<string, boolean> }) => (await findMany(query))[0] ?? null;
  return { findMany, findFirst: first, findUnique: first };
}

function cycle(version = 4, departmentId = "d", stableKey = lunch, occurrenceTracking: "NONE" | "OPTIONAL" | "REQUIRED" = "REQUIRED", grain: "LOCATION" | "DEPARTMENT" = "LOCATION") {
  const old = version === 3;
  const key = `${departmentId}${version}${stableKey}`;
  const title = stableKey === lunch ? "Lunch" : stableKey === "department_ready" ? "Department ready" : "Second side";
  return {
    id: `c${key}`,
    facilityId: "f",
    departmentId,
    stableKey,
    version,
    label: `${title} v${version}`,
    description: null,
    nodeKind: "KEY_TIME" as const,
    parentStableKey: null,
    status: old ? "RETIRED" as const : "PUBLISHED" as const,
    effectiveFrom: new Date(old ? "2026-12-01" : day),
    effectiveTo: old ? new Date(day) : null,
    displaySequence: version,
    locationMode: "ALL_DEPARTMENT_UNITS" as const,
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    cycleType: "SERVICE" as const,
    mealType: null,
    startLocal: null,
    endLocal: null,
    overnight: false,
    occurrenceTracking,
    keyPointGrain: grain,
    locations: [],
    milestoneTimes: [],
    expectedMilestones: [],
    keyTimeGroups: [
      {
        id: `g${key}`,
        dueLocal: old ? "11:45" : "12:00",
        displaySequence: 0,
        rooms: grain === "DEPARTMENT" ? [] : [{ spaceId: "2C" }],
      },
    ],
  };
}

function identity(row: { departmentId: string; id: string; stableKey: string; version: number }, serviceDate = day) {
  return {
    facilityId: "f",
    departmentId: row.departmentId,
    serviceDate: new Date(serviceDate),
    cycleId: row.id,
    cycleStableKey: row.stableKey,
    cycleVersion: row.version,
  };
}

function expectation(row: ReturnType<typeof cycle>, adjustedDueLocal: string | null = null, serviceDate = day) {
  return {
    ...identity(row, serviceDate),
    id: `exp-${row.id}-${serviceDate}`,
    cycleLabel: row.label,
    displayPath: row.label,
    parentCycleLabel: null,
    spaceId: "2C",
    keyTimeGroupId: row.keyTimeGroups[0]!.id,
    configuredDueLocal: row.keyTimeGroups[0]!.dueLocal,
    adjustedDueLocal,
    adjustedAt: adjustedDueLocal ? stamp("16:45", serviceDate) : null,
    actualDueLocal: null,
    completedAt: null,
  };
}

function actual(row: ReturnType<typeof cycle>, actualLocal = "12:03", recorded = "17:06", correctsActualId: string | null = null, spaceId: string | null = "2C") {
  return {
    ...identity(row),
    id: `act-${row.id}-${recorded}`,
    spaceId,
    actualLocal,
    recordedAt: stamp(recorded),
    correctsActualId,
    correctionReason: correctsActualId ? "Corrected entry" : null,
  };
}

function clientFor(cycles: Row[], expectations: Row[], actuals: Row[] = [], changes: Row[] = []) {
  const departments = [...new Set(["d", ...cycles.map((row) => String(row.departmentId))])].map((id, index) => ({
    id,
    facilityId: "f",
    name: index ? "Environmental Services" : "Dietary",
    key: index ? "EVS" : "DIETARY",
    sortOrder: index,
    isActive: true,
  }));
  const client = {
    facility: read([{ id: "f", displayName: "Fixture", timezone: zone }]),
    department: read(departments),
    unit: read([{ id: "u", facilityId: "f", name: "North" }]),
    unitSpace: read([{ id: "2C", name: "Renamed 2C", unitId: "u", isActive: true }]),
    placeNameChange: read([
      {
        facilityId: "f",
        placeKind: "SPACE",
        unitSpaceId: "2C",
        unitId: null,
        previousLabel: "Front Park",
        newLabel: "Renamed 2C",
        effectiveFrom: new Date("2026-12-15"),
      },
    ]),
    departmentOperationalCycle: read(cycles),
    operationalCycleKeyTimeDayExpectation: read(expectations),
    operationalCycleKeyPointActual: read(actuals),
    operationalCycleTimingAdjustment: read(changes),
  };
  for (const key of [
    "logAttachment",
    "operationalEvidenceRecord",
    "operationalAssignmentTemplate",
    "operationalAssignmentPlan",
    "operationalAssignment",
    "scheduleEntry",
    "assetIssue",
    "operationalAssignmentEvent",
    "operationalRecordWaiver",
    "menu",
  ]) {
    (client as Record<string, unknown>)[key] = read([]);
  }
  return client as unknown as PrismaClient;
}

async function review(client: PrismaClient, departmentId: string | null = "d", at = now, date = day, from = prior) {
  const facts = await loadOperationalReviewDayFacts({
    client,
    facilityId: "f",
    departmentId,
    serviceDate: date,
    now: at,
  });
  const model = composeOperationalReviewDay(facts);
  const view = presentOperationalReviewDay(model, { todayKey: facts.todayKey });
  const range = await loadOperationalReviewRange({
    client,
    facilityId: "f",
    departmentId,
    startServiceDate: from,
    endServiceDate: date,
    now: at,
  });
  assert.equal(range.ok, true);
  if (!range.ok) throw new Error("range");
  const count = (id: string) => view.summaryItems.find((item) => item.id === id)?.count ?? 0;
  return {
    model,
    range: range.model,
    items: model.milestones.items,
    shown: view.service.cycles.flatMap((cycle) => cycle.milestones),
    missing: count("service-missing"),
    late: count("service-late"),
    totals: range.model.totals,
  };
}

test("governing deadline, both clocks, and department boundaries survive storage order", async () => {
  const v3 = cycle(3);
  const v4 = cycle();
  const overlay = expectation(v3, "13:30");
  const current = expectation(v4);
  const recorded = actual(v4);
  const first = await loadOperationalTimingAudit(clientFor([v3, v4], [overlay, current], [recorded]), {
    facilityId: "f",
    departmentId: "d",
    fromDateKey: day,
    toDateKey: day,
    locationId: "2C",
    now,
  });
  const last = await loadOperationalTimingAudit(clientFor([v3, v4], [current, overlay], [recorded]), {
    facilityId: "f",
    departmentId: "d",
    fromDateKey: day,
    toDateKey: day,
    locationId: "2C",
    now,
  });
  const deadline = (row: { adjustedLocal: string | null; plannedLocal: string | null }) => row.adjustedLocal ?? row.plannedLocal;
  assert.deepEqual(first.map(deadline), ["12:00"]);
  assert.deepEqual(last.map(deadline), ["12:00"]);
  assert.equal(first[0]?.locationLabel, "Front Park");
  assert.equal(first[0]?.actual, "12:03");
  assert.equal(first[0]?.enteredLocal, "12:06");
  assert.equal(first[0]?.cycleVersion, 4);

  const viewed = await review(clientFor([v4], [current], [recorded]));
  assert.equal(viewed.items[0]?.actualOccurredAt, stamp("17:03").toISOString());
  assert.equal(viewed.items[0]?.actualRecordedAt, recorded.recordedAt.toISOString());
  assert.deepEqual(viewed.shown.map((row) => row.varianceLabel), ["3 min late"]);
  assert.equal(viewed.shown[0]?.enteredTimeLabel, "12:06 PM");
  assert.deepEqual(
    [viewed.late, viewed.missing, viewed.totals.serviceLate, viewed.totals.serviceRecorded, viewed.totals.serviceNotRecorded],
    [1, 0, 1, 1, 0],
  );

  const corrected = actual(v4, "12:00", "17:10", recorded.id);
  const correctedView = await review(clientFor([v4], [current], [corrected, recorded]));
  assert.deepEqual(
    [correctedView.late, correctedView.totals.serviceLate, correctedView.totals.serviceRecorded],
    [0, 0, 1],
  );

  for (const tracking of ["NONE", "OPTIONAL"] as const) {
    const open = await review(clientFor([cycle(4, "d", lunch, tracking)], [current]));
    assert.equal(open.missing, 0);
    assert.equal(open.totals.serviceNotRecorded, 0);
  }

  const evs = cycle(4, "e");
  const shared = clientFor([v4, evs], [current, expectation(evs)], [recorded]);
  const dietary = await review(shared, "d");
  const other = await review(shared, "e");
  const both = await review(shared, null);
  const reverse = await review(clientFor([evs, v4], [expectation(evs), current], [recorded]), null);
  const totals = (row: Awaited<ReturnType<typeof review>>) => [
    row.totals.serviceExpected,
    row.totals.serviceRecorded,
    row.totals.serviceNotRecorded,
    row.totals.serviceLate,
  ];
  assert.deepEqual(totals(dietary), [1, 1, 0, 1]);
  assert.deepEqual(totals(other), [1, 0, 1, 0]);
  assert.deepEqual([both.late, both.missing, both.shown.length], [1, 1, 2]);
  assert.deepEqual(totals(both), totals(reverse));
});

test("an empty catalog and a cross-version actual do not invent or move the governing row", async () => {
  const v4 = cycle();
  const current = expectation(v4);
  assert.equal(
    (
      await loadOperationalTimingAudit(clientFor([], [current]), {
        facilityId: "f",
        departmentId: "d",
        fromDateKey: day,
        toDateKey: day,
        locationId: "2C",
        now,
      })
    ).length,
    0,
  );
  const earlier = { ...actual(cycle(3), "12:03", "17:06"), cycleVersion: 3 };
  const rows = await loadOperationalTimingAudit(clientFor([cycle(3), v4], [expectation(cycle(3), null, prior), current], [earlier]), {
    facilityId: "f",
    departmentId: "d",
    fromDateKey: day,
    toDateKey: day,
    locationId: "2C",
    now,
  });
  assert.deepEqual(rows.map((row) => [row.cycleVersion, row.actual, row.plannedLocal]), [[4, "12:03", "12:00"]]);
  assert.equal(rows[0]?.recordedAt, earlier.recordedAt.toISOString());
});

test("a department point stays distinct from the room that shares the service minute", async () => {
  const room = cycle();
  const department = cycle(4, "d", "department_ready", "REQUIRED", "DEPARTMENT");
  const viewed = await review(
    clientFor(
      [room, department],
      [expectation(room), expectation(department)],
      [actual(room, "12:00", "17:06"), actual(department, "12:03", "17:06", null, null)],
    ),
  );
  assert.deepEqual(
    viewed.items
      .map((row) => [row.spaceId, row.required, Boolean(row.actualOccurredAt)] as const)
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    [
      ["2C", true, true],
      [null, true, true],
    ],
  );
  assert.equal(viewed.late, 1);
  assert.equal(viewed.missing, 0);
  const uncleared = await review(clientFor([room], [expectation(room)], [actual(room, "12:03", "17:06", null, null)]));
  assert.equal(uncleared.missing, 1);
  assert.equal(uncleared.items[0]?.actualOccurredAt, null);
});

test("both 2026 New York clock changes keep a three-minute local variance", () => {
  for (const serviceDate of ["2026-03-08", "2026-11-01"]) {
    const occurredAt = parseFacilityLocalScheduledStartOnDate("12:03", serviceDate, zone);
    assert.ok(occurredAt);
    const [row] = reconstructKeyPointHistory({
      cycles: [
        mapCycleRow({
          ...cycle(),
          effectiveFrom: new Date("2026-01-01"),
          effectiveTo: null,
        }),
      ],
      expectations: [{ ...expectation(cycle()), serviceDate: new Date(serviceDate) }],
      actuals: [{ ...actual(cycle(), "12:03", "17:06"), serviceDate: new Date(serviceDate) }],
      adjustments: [],
      serviceDate,
      departmentId: "d",
      timeZone: zone,
      todayKey: "2026-12-16",
      nowLocalHhMm: "12:08",
    });
    assert.equal(row?.occurredAt?.toISOString(), occurredAt.toISOString());
    assert.equal(row?.recordedAt?.toISOString(), stamp("17:06").toISOString());
    assert.equal(
      milestoneVarianceLabel({
        serviceDate,
        timezone: zone,
        expectedTimeLocal: "12:00",
        actualOccurredAt: occurredAt.toISOString(),
      }),
      "3 min late",
    );
  }
});

async function timing(client: PrismaClient, locationId: string | null = null, at = now) {
  return loadOperationalTimingAudit(client, {
    facilityId: "f", departmentId: "d", fromDateKey: day, toDateKey: day, locationId, now: at,
  });
}

test("room Range excludes null-space misses and late actuals just like Day and timing", async () => {
  const room = cycle();
  const dept = cycle(4, "d", "department_ready", "REQUIRED", "DEPARTMENT");
  for (const done of [false, true]) {
    const client = clientFor([room, dept], [expectation(room), expectation(dept)], [
      actual(room, "12:00"), ...(done ? [actual(dept, "12:03", "17:06", null, null)] : []),
    ]);
    const result = await review(client);
    const id = done ? "service-late" : "service-missing";
    assert.equal(presentOperationalReviewRange(result.range).summaryItems.find(item => item.id === id)?.count, 1);
    assert.equal(presentOperationalReviewDay(result.model, { spaceId: "2C" }).summaryItems.some(item => item.id === id), false);
    assert.deepEqual((await timing(client, "2C")).map(row => row.locationId), ["2C"]);
    assert.equal(presentOperationalReviewRange(result.range, { spaceId: "2C" }).summaryItems.some(item => item.id === id), false);
  }
});

test("room filters cannot recover a room excluded from the authorized space list", async () => {
  const room = cycle();
  const client = clientFor([room], [expectation(room)], [actual(room)]);
  const rooms = read([{ id: "2C", name: "Renamed 2C", unitId: "u", isActive: true }]);
  Object.assign(client.unitSpace, { findMany: (q: { where: Row }) =>
    q.where.responsibilities ? Promise.resolve([]) : rooms.findMany(q) });
  const result = await review(client);
  const opts = { spaceId: "2C" };
  const late = (view: {summaryItems: {id: string}[]}) => view.summaryItems.some(item => item.id === "service-late");
  assert.deepEqual([late(presentOperationalReviewDay(result.model, opts)),
    late(presentOperationalReviewRange(result.range, opts)), (await timing(client, "2C")).length], [false, false, 0]);
});

test("one canonical Lunch start replaces only its matching legacy milestone", async () => {
  const point = cycle();
  const period = { ...cycle(4, "d", "lunch"), nodeKind: "PERIOD", mealType: "LUNCH",
    label: "Lunch", keyTimeGroups: [], expectedMilestones: ["READY", "SERVICE_STARTED"], startLocal: "11:30", endLocal: "13:00" };
  const client = clientFor([period, point], [expectation(point)], [actual(point, "12:00")]);
  const result = await review(client);
  assert.equal((await timing(client)).length, 2);
  assert.deepEqual([result.missing, result.totals.serviceExpected, result.totals.serviceNotRecorded], [1, 2, 1]);
  assert.deepEqual(result.items.map(row => row.kind).sort(), ["KEY_TIME", "SERVERY_READY"]);
  const sibling = { ...period, id: "other-lunch", departmentId: "e" };
  const facility = await review(clientFor([sibling, point], [expectation(point)], [actual(point, "12:00")]), null);
  assert.equal(facility.totals.serviceExpected, 3);
});

test("department-wide timing with a real actual needs no artificial room expectation", async () => {
  const point = cycle(4, "d", "department_ready", "REQUIRED", "DEPARTMENT");
  const definition = mapCycleRow(point);
  assert.deepEqual(planKeyTimeDayExpectations({ cycles: [definition] }), []);
  const client = clientFor([point], [], [actual(point, "12:03", "17:06", null, null)]);
  const result = await review(client);
  assert.equal(result.items[0]?.occurrenceKey, null);
  assert.deepEqual(await timing(client, "2C"), []);
  const [row] = await timing(client);
  assert.deepEqual([row?.plannedLocal, row?.actual, result.shown[0]?.varianceLabel,
    result.totals.serviceRecorded, result.totals.serviceLate], ["12:00", "12:03", "3 min late", 1, 1]);
});

test("a second stored room anchor cannot count a department actual twice", async () => {
  const point = cycle(4, "d", "department_ready", "REQUIRED", "DEPARTMENT");
  const anchor = expectation(point);
  const client = clientFor([point], [anchor, { ...anchor, id: "two", spaceId: "2D" }],
    [actual(point, "12:03", "17:06", null, null)]);
  const result = await review(client);
  assert.deepEqual([(await timing(client)).length, result.shown.length, result.totals.serviceRecorded], [1, 1, 1]);
});

test("an explicit correction wins tied timestamps whichever row was read first", async () => {
  const point = cycle();
  const original = actual(point);
  const correction = { ...actual(point, "12:00", "17:06", original.id), id: "correction" };
  for (const rows of [[original, correction], [correction, original]]) {
    const client = clientFor([point], [expectation(point)], rows);
    const result = await review(client);
    assert.deepEqual([(await timing(client))[0]?.actual, result.late, result.totals.serviceLate], ["12:00", 0, 0]);
  }
});

test("next-day entry retains its date even when the local hour and minute match", async () => {
  const point = cycle();
  const client = clientFor([point], [expectation(point)], [{ ...actual(point), recordedAt: stamp("17:03", "2026-12-15") }]);
  const result = await review(client);
  assert.equal(result.shown[0]?.varianceLabel, "3 min late");
  assert.match(result.shown[0]?.enteredTimeLabel ?? "", /15/);
  assert.match((await timing(client))[0]?.enteredLocal ?? "", /15/);
  const control = clientFor([point], [expectation(point)], [actual(point, "12:03", "17:03")]);
  assert.equal((await timing(control))[0]?.enteredLocal, null);
});

for (const [date, from, timezone, due, minute, recorded, label] of [
  [day, prior, "Pacific/Auckland", "12:00", "12:03", "2026-12-13T23:06Z", "3 min late"],
  ["2026-03-08", "2026-03-07", zone, "02:30", "03:02", "2026-03-08T07:06Z", "32 min late"],
  ["2026-11-01", "2026-10-31", zone, "01:59", "02:02", "2026-11-01T07:06Z", "3 min late"],
] as const) {
  test("Day and Range use the owner's facility minutes for " + timezone + " " + date, async () => {
    const point = { ...cycle(), effectiveFrom: new Date(date) };
    point.keyTimeGroups[0]!.dueLocal = due;
    const client = clientFor([point], [expectation(point, null, date)], [
      { ...actual(point, minute), serviceDate: new Date(date), recordedAt: new Date(recorded) },
    ]);
    Object.assign(client.facility, read([{ id: "f", displayName: "Fixture", timezone }]));
    const result = await review(client, "d", now, date, from);
    assert.deepEqual([result.shown[0]?.varianceLabel, result.late, result.totals.serviceLate], [label, 1, 1]);
  });
}

test("today's plan-only row carries the adjustment without manufacturing a miss", async () => {
  const point = cycle();
  const at = stamp("17:08");
  const client = clientFor([point], [], [], [
    { ...identity(point), recordedAt: stamp("16:00"), adjustedDueLocal: "14:30" },
  ]);
  const result = await review(client, "d", at);
  const [row] = await timing(client, null, at);
  assert.deepEqual([row?.adjustedLocal, result.items[0]?.occurrenceKey, result.items[0]?.expectedTimeLocal,
    result.missing, result.totals.serviceNotRecorded], ["14:30", null, "14:30", 0, 0]);
});

test("the due minute is still available, the following minute is overdue", async () => {
  const point = cycle();
  const client = clientFor([point], [expectation(point)]);
  const results = [];
  for (const clock of ["16:59", "17:00", "17:01"]) {
    const result = await review(client, "d", stamp(clock));
    results.push([result.missing, result.totals.serviceNotRecorded]);
  }
  assert.deepEqual(results, [[0, 0], [0, 0], [1, 1]]);
});

for (const source of [
  "operationalCycleTimingAdjustment", "operationalCycleKeyPointActual", "operationalCycleKeyTimeDayExpectation",
] as const) {
  test("an unavailable " + source + " keeps unrelated domains and cannot create a miss", async () => {
    const point = cycle();
    const client = clientFor([point], [expectation(point)], [actual(point)]);
    Object.assign(client[source], { findMany: async () => { throw new Error("fixture read failed"); } });
    const result = await review(client);
    assert.equal(result.model.milestones.availability.status, "unavailable");
    assert.equal(result.model.coverage.availability.status, "evaluated");
    assert.equal(result.totals.serviceUnavailableDays, 2);
    assert.equal(result.totals.serviceNotRecorded, 0);
    assert.equal(result.totals.serviceLate, 0);
    assert.equal(result.missing, 0);
  });
}

test("a superseded room keeps authorized evidence without completing its successor's room", async () => {
  const earlier = cycle(3);
  const current = cycle();
  current.keyTimeGroups[0]!.rooms = [{ spaceId: "2D" }];
  const client = clientFor([earlier, current], [
    expectation(earlier), { ...expectation(current), spaceId: "2D" },
  ], [actual(earlier)]);
  Object.assign(client.unitSpace, read([
    { id: "2C", name: "Renamed 2C", unitId: "u", isActive: true },
    { id: "2D", name: "Other", unitId: "u", isActive: true },
  ]));
  const result = await review(client);
  assert.equal(result.missing, 1);
  assert.deepEqual(result.items.filter(row => row.required).map(row => row.spaceId), ["2D"]);
  const old = result.items.find(row => row.spaceId === "2C");
  assert.equal(old?.actualOccurredAt, stamp("17:03").toISOString());
  assert.equal(old?.occurrenceKey, null);
  assert.deepEqual((await timing(client, "2C")).map(row => [row.plannedLocal, row.actual]), [[null, "12:03"]]);
});

test("conflicting latest adjustments preserve the actual without guessing the variance", async () => {
  const point = cycle();
  const move = { ...identity(point), id: "move", adjustedDueLocal: "12:30", recordedAt: stamp("16:45") };
  const restore = { ...move, id: "restore", adjustedDueLocal: "12:00" };
  for (const rows of [[move, restore], [restore, move]]) {
    const client = clientFor([point], [expectation(point, "12:00")], [actual(point)], rows);
    const result = await review(client);
    const [row] = await timing(client);
    assert.deepEqual([result.shown[0]?.actualTimeLabel, result.shown[0]?.varianceLabel, row?.actual,
      result.totals.serviceRecorded, result.totals.serviceLate], ["12:03 PM", null, "12:03", 1, 0]);
    const dayView = presentOperationalReviewDay(result.model);
    const rangeView = presentOperationalReviewRange(result.range);
    assert.ok(dayView.unavailableDomains.some(item => /deadline/i.test(item.label)));
    assert.ok(rangeView.unavailableItems.some(item => /deadline/i.test(item.label)));
    const newer = { ...restore, id: "new", recordedAt: stamp("16:46") };
    const clear = await review(clientFor([point], [expectation(point)], [actual(point)], [...rows, newer]));
    assert.equal(clear.shown[0]?.varianceLabel, "3 min late");
    const latest = { ...expectation(point, "12:30"), adjustedAt: stamp("16:47") };
    assert.equal((await review(clientFor([point], [latest], [actual(point)], rows))).shown[0]?.varianceLabel, "27 min early");
  }
});
