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

function cycle(version = 4, departmentId = "d", stableKey = lunch, occurrenceTracking = "REQUIRED", grain: "LOCATION" | "DEPARTMENT" = "LOCATION") {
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
    nodeKind: "KEY_TIME",
    parentStableKey: null,
    status: old ? "RETIRED" : "PUBLISHED",
    effectiveFrom: new Date(old ? "2026-12-01" : day),
    effectiveTo: old ? new Date(day) : null,
    displaySequence: version,
    locationMode: "ALL_DEPARTMENT_UNITS",
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    cycleType: "SERVICE",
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

async function review(client: PrismaClient, departmentId: string | null = "d") {
  const facts = await loadOperationalReviewDayFacts({
    client,
    facilityId: "f",
    departmentId,
    serviceDate: day,
    now,
  });
  const model = composeOperationalReviewDay(facts);
  const view = presentOperationalReviewDay(model, { todayKey: facts.todayKey });
  const range = await loadOperationalReviewRange({
    client,
    facilityId: "f",
    departmentId,
    startServiceDate: prior,
    endServiceDate: day,
    now,
  });
  assert.equal(range.ok, true);
  if (!range.ok) throw new Error("range");
  const count = (id: string) => view.summaryItems.find((item) => item.id === id)?.count ?? 0;
  return {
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
