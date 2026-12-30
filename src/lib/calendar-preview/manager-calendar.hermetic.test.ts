import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Prisma, PrismaClient } from "@prisma/client";
import { EmployeeStatus } from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { CANONICAL_CYCLE_LOCATION_MODES } from "@/lib/operational-cycles/effective-cycle-spaces";
import { matchPlatformRoute } from "@/lib/route-registry/match";

import {
  authorizedPlace,
  managerCalendarEnabled,
  readManagerCalendarQuery,
  showManagerCalendarLink,
} from "./manager-calendar-access";
import { managerCalendarHref } from "@/components/operational-calendar/calendar-model";
import { loadManagerCalendar } from "./manager-calendar";
import { ManagerCalendarPage } from "@/components/operational-calendar/manager-calendar-page";

const KEY = "2027-01-07";
const BEFORE_MIDNIGHT = new Date("2027-01-07T04:59:59.000Z");
const FACILITY_MIDNIGHT = new Date("2027-01-07T05:00:00.000Z");
const FACILITY = "facility-a";
const DEPARTMENT = "dietary-a";
const NORMAL = "retail-normal";
const SHORT = "retail-short";

function civil(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}

function session(overrides: Partial<FacilitySession> = {}): FacilitySession {
  return {
    uid: "manager-a",
    authKind: "user",
    authMethod: "PASSWORD",
    name: "Manager",
    email: "manager@example.test",
    scopeKind: "facility",
    role: "MANAGER",
    facilityId: FACILITY,
    primaryDepartmentId: DEPARTMENT,
    ...overrides,
  };
}

function item(
  id: string,
  roleKey: string,
  requiredCount: number,
  spaceId: string | null,
  unitId: string | null,
  keys: string[] = [],
  roleLabel = roleKey === "COOK" ? "Cook" : roleKey,
) {
  return {
    id, roleKey, roleLabel, requiredCount, spaceId, unitId,
    applicableOperationalCycleStableKeys: keys, startsAtLocal: null, endsAtLocal: null,
  };
}

function cycle(overrides: Record<string, unknown> & { id: string; stableKey: string; label: string }) {
  return {
    version: 1, description: null, cycleType: "SERVICE", nodeKind: "PERIOD", parentStableKey: null,
    displaySequence: 1, startLocal: "10:00", endLocal: "14:00", overnight: false,
    applicableDaysOfWeek: [4], effectiveFrom: civil("2026-03-01"), effectiveTo: null, mealType: null,
    locationMode: "EXPLICIT_UNITS", locationInheritFromParent: false, expectedMilestones: [],
    status: "PUBLISHED", occurrenceTracking: "NONE", keyPointGrain: "LOCATION",
    facilityId: FACILITY, departmentId: DEPARTMENT, operatorPeriodId: null,
    createdAt: civil("2026-02-01"), publishedAt: civil("2026-02-02"),
    locations: [{ unitId: "retail", spaceId: null }], milestoneTimes: [], keyTimeGroups: [],
    ...overrides,
  };
}

function ordinaryRows() {
  return [
    cycle({ id: "normal-r1", stableKey: NORMAL, label: "Retail", displaySequence: 1 }),
    cycle({
      id: "short-r2", stableKey: SHORT, label: "Holiday retail", version: 2,
      startLocal: "11:00", endLocal: "13:00", applicableDaysOfWeek: [6], displaySequence: 2,
      locations: [{ unitId: null, spaceId: "counter" }],
    }),
    cycle({
      id: "resident-r1", stableKey: "resident", label: "Resident lunch",
      startLocal: "12:00", endLocal: "13:00", displaySequence: 3,
      locations: [{ unitId: null, spaceId: "resident" }],
    }),
    cycle({
      id: "cooler-r1", stableKey: "cooler", label: "Cooler check", nodeKind: "KEY_TIME",
      cycleType: "CUSTOM", startLocal: null, endLocal: null, displaySequence: 4,
      occurrenceTracking: "REQUIRED", locations: [],
      keyTimeGroups: [{ id: "group", dueLocal: "12:40", displaySequence: 1, rooms: [{ spaceId: "counter" }] }],
    }),
  ];
}

function decision(action = "ACTIVATE", number = 1) {
  const alternative = action !== "WITHDRAW";
  void alternative;
  const side = (alt: boolean) => {
    const stableKey = alt ? SHORT : NORMAL;
    const id = alt ? "short-r2" : "normal-r1";
    return {
      periods: [{
        id, stableKey, version: alt ? 2 : 1, label: alt ? "Holiday retail" : "Retail",
        parentStableKey: null, startLocal: alt ? "11:00" : "10:00", endLocal: alt ? "13:00" : "14:00",
        overnight: false,
        startsAt: KEY + (alt ? "T16:00:00.000Z" : "T15:00:00.000Z"),
        endsAt: KEY + (alt ? "T18:00:00.000Z" : "T19:00:00.000Z"),
      }],
      coverage: [{
        sourceItemId: `${id}-cook`, templateId: "coverage-1", templateStableKey: "coverage",
        templateVersion: 1, roleKey: "COOK", roleLabel: "Cook", requiredCount: alt ? 1 : 2,
        cycleStableKey: stableKey, cycleLabel: alt ? "Holiday retail" : "Retail",
        unitId: "retail", spaceId: "counter",
        startsAt: KEY + (alt ? "T16:00:00.000Z" : "T15:00:00.000Z"),
        endsAt: KEY + (alt ? "T18:00:00.000Z" : "T19:00:00.000Z"),
        startLocal: alt ? "11:00" : "10:00", endLocal: alt ? "13:00" : "14:00",
      }],
      keyTimes: [],
    };
  };
  return {
    id: `decision-${number}`, number, action, facilityId: FACILITY, departmentId: DEPARTMENT,
    serviceDate: civil(KEY), operatorPeriodId: null, reason: "saved", actorUserId: "actor",
    boardFingerprint: "b".repeat(64),
    snapshot: {
      placeKey: "SPACE:counter",
      place: { id: "counter", kind: "SPACE", unitId: "retail", label: "Retail counter" },
      responsibleSpaceIds: ["counter"], ordinaryPeriodId: "normal-r1", alternativePeriodId: "short-r2",
      ordinaryStableKey: NORMAL, alternativeStableKey: SHORT, timezone: "America/New_York",
      operatorOrganizationId: "home", basis: "a".repeat(64), observance: "saved",
      ordinary: side(false), alternative: side(true),
    },
  };
}

function createStore(options: {
  decisions?: ReturnType<typeof decision>[];
  denyUser?: boolean;
  missingDecisionStore?: boolean;
  decisionDown?: boolean;
  rhythmDown?: boolean;
  historyDown?: boolean;
  itemsDown?: boolean;
  coverage?: ReturnType<typeof defaultCoverage>;
  rows?: ReturnType<typeof ordinaryRows>;
} = {}) {
  const calls: string[] = [];
  const store = {
    calls,
    decisions: options.decisions ?? [decision()],
    rows: options.rows ?? ordinaryRows(),
    units: [
      { id: "retail", name: "Retail", hierarchyRole: "NEIGHBORHOOD", parentUnitId: null },
      { id: "meals", name: "Meals", hierarchyRole: "NEIGHBORHOOD", parentUnitId: null },
    ],
    spaces: [
      { id: "counter", name: "Retail counter", unitId: "retail" },
      { id: "cafe", name: "Cafe", unitId: "retail" },
      { id: "resident", name: "Resident dining", unitId: "meals" },
    ],
    coverage: options.coverage ?? defaultCoverage(),
    denyUser: options.denyUser ?? false,
    decisionDown: options.decisionDown ?? false,
    rhythmDown: options.rhythmDown ?? false,
    historyDown: options.historyDown ?? false,
    itemsDown: options.itemsDown ?? false,
  };
  const mark = (name: string) => { calls.push(name); };
  const tx = {
    department: { findMany: async () => { mark("department"); return [{
      id: DEPARTMENT, key: "DIETARY", name: "Food and Nutrition", isActive: true,
      showInEmployeeApp: true, sortOrder: 1, trialInstalledAt: null, headEmployeeId: "employee-a",
    }]; } },
    facilityDepartmentEntitlement: { findMany: async () => [] },
    facilityBilling: { findUnique: async () => null },
    facility: { findUnique: async () => ({
      id: FACILITY, organizationId: "home", timezone: "America/New_York",
      onboardingCompletedAt: civil("2026-01-01"),
    }) },
    departmentOperatorRelationship: { findMany: async () => [] },
    employee: { findFirst: async () => ({
      id: "employee-a", roleType: "MANAGER", status: EmployeeStatus.ACTIVE, operatorPeriodId: null,
      createdAt: civil("2026-01-01"), primaryDepartmentId: DEPARTMENT,
      employeeDepartments: [{ departmentId: DEPARTMENT }],
    }) },
    user: { findUnique: async () => ({ isActive: !store.denyUser }) },
    userFacilityAccess: { findFirst: async () => ({
      id: "access-a", facilityId: FACILITY,
      rolePeriods: [{ id: "role-a", roleKey: "MANAGER", startsAt: civil("2026-01-01"), endsAt: null }],
    }) },
    role: { findFirst: async () => ({ id: "role-manager" }) },
    unit: { findMany: async () => structuredClone(store.units) },
    unitSpace: { findMany: async () => structuredClone(store.spaces) },
    facilityDateOccurrence: { findMany: async () => [] },
    departmentCalendarDecision: options.missingDecisionStore ? undefined : {
      findFirst: async (query: { where: { facilityId: string; departmentId: string; serviceDate: Date } }) => {
        mark("decision");
        if (store.decisionDown) throw new Error("decision down");
        return structuredClone([...store.decisions]
          .filter((row) => row.facilityId === query.where.facilityId && row.departmentId === query.where.departmentId
            && row.serviceDate.getTime() === query.where.serviceDate.getTime())
          .sort((a, b) => b.number - a.number)[0] ?? null);
      },
      findMany: async (query: { where: { facilityId: string; departmentId: string; serviceDate?: Date | { in?: Date[] } } }) => {
        mark("decision-range");
        if (store.decisionDown) throw new Error("decision down");
        const wanted = query.where.serviceDate;
        return structuredClone(store.decisions.filter((row) => {
          if (row.facilityId !== query.where.facilityId || row.departmentId !== query.where.departmentId) return false;
          if (!wanted) return true;
          if (wanted instanceof Date) return row.serviceDate.getTime() === wanted.getTime();
          return (wanted.in ?? []).some((date) => row.serviceDate.getTime() === date.getTime());
        }));
      },
      groupBy: async (query: { where: { facilityId: string; departmentId: string; serviceDate?: { in?: Date[] } } }) => {
        mark("decision-range");
        if (store.decisionDown) throw new Error("decision down");
        const latest = new Map<number, (typeof store.decisions)[number]>();
        for (const row of store.decisions) {
          if (row.facilityId !== query.where.facilityId || row.departmentId !== query.where.departmentId) continue;
          const stamp = row.serviceDate.getTime();
          if (query.where.serviceDate?.in && !query.where.serviceDate.in.some((date) => date.getTime() === stamp)) continue;
          const prior = latest.get(stamp);
          if (!prior || row.number > prior.number) latest.set(stamp, row);
        }
        return [...latest.values()].map((row) => ({ serviceDate: row.serviceDate, _max: { number: row.number } }));
      },
    },
    departmentOperationalCycle: {
      findMany: async (query: { select?: Record<string, unknown>; where: Record<string, unknown> }) => {
        const meta = Boolean(query.select);
        mark(meta ? "lineage" : "rhythm");
        if (!meta && store.rhythmDown) throw new Error("rhythm down");
        return structuredClone(store.rows.filter((row) => CANONICAL_CYCLE_LOCATION_MODES.includes(row.locationMode as "EXPLICIT_UNITS")));
      },
    },
    operationalAssignmentTemplate: {
      findMany: async (query: { select?: { items?: unknown } }) => {
        const details = Boolean(query.select?.items);
        mark(details ? "items" : "history");
        if (!details) {
          if (store.historyDown) throw new Error("history down");
          return store.coverage.map((row) => ({
            id: row.id, stableKey: row.stableKey, version: row.version, status: row.status,
            isActive: row.isActive, effectiveFrom: row.effectiveFrom, effectiveTo: row.effectiveTo,
            createdAt: row.createdAt, publishedAt: row.publishedAt,
          }));
        }
        if (store.itemsDown) throw new Error("items down");
        return store.coverage.map((row) => ({
          ...row, items: structuredClone(row.items), _count: { items: row.items.length },
        }));
      },
    },
  };
  return { store, tx: tx as unknown as Prisma.TransactionClient };
}

function defaultCoverage() {
  return [
    {
      id: "coverage-1", stableKey: "coverage", version: 1, status: "PUBLISHED" as const, isActive: true,
      effectiveFrom: civil("2026-11-01"), effectiveTo: null, createdAt: civil("2026-10-01"),
      publishedAt: civil("2026-10-02"),
      items: [
        item("normal-r1-cook", "COOK", 2, "counter", null, [NORMAL]),
        item("short-r2-cook", "COOK", 1, "counter", null, [SHORT]),
        item("cafe-coffee", "BARISTA", 1, "cafe", null, [NORMAL], "Cafe lead"),
        item("resident-meal", "MEAL", 2, "resident", null, ["resident"]),
      ],
    },
    {
      id: "independent", stableKey: "independent", version: 1, status: "PUBLISHED" as const, isActive: true,
      effectiveFrom: civil("2026-11-01"), effectiveTo: null, createdAt: civil("2026-10-01"),
      publishedAt: civil("2026-10-02"),
      items: [item("runner", "RUNNER", 1, null, "retail")],
    },
  ];
}

function dbFor(tx: Prisma.TransactionClient, log: string[] = []) {
  return {
    $transaction: async (fn: (client: Prisma.TransactionClient) => Promise<unknown>, opts?: { isolationLevel?: string }) => {
      assert.equal(opts?.isolationLevel, "RepeatableRead");
      log.push("begin");
      try { return await fn(tx); }
      finally { log.push("end"); }
    },
  } as unknown as PrismaClient;
}

async function load(options: Parameters<typeof createStore>[0] = {}, query: Record<string, string | string[] | undefined> = { date: KEY }, asOf = BEFORE_MIDNIGHT) {
  const created = createStore(options);
  const log: string[] = [];
  const rawTx = created.tx as unknown as Record<string, unknown>;
  rawTx.$executeRaw = async (parts: unknown, ...args: unknown[]) => {
    assert.equal(Array.isArray(parts) && (parts as { raw?: unknown }).raw !== undefined, true);
    assert.equal(args.length, 0);
    assert.equal(created.store.calls.length, 0);
    log.push("readonly");
    return 0;
  };
  const result = await loadManagerCalendar(session(), DEPARTMENT, query, dbFor(created.tx, log), asOf);
  return { result, calls: created.store.calls, log };
}

describe("manager Calendar query and rollout", () => {
  it("defaults missing fields and rejects unknown, repeated or blank input", () => {
    assert.deepEqual(readManagerCalendarQuery({}), { status: "ok", date: undefined, view: "Week", place: null });
    assert.equal(readManagerCalendarQuery({ view: "Day", place: "SPACE:counter" }).status, "ok");
    for (const query of [
      { date: "" }, { date: [KEY, KEY] }, { view: "Agenda" }, { view: ["Week", "Day"] },
      { place: "retail" }, { place: "" }, { place: ["SPACE:counter", "SPACE:cafe"] },
      { asOf: KEY }, { departmentId: "other" }, { basis: "untrusted" },
    ]) {
      assert.equal(readManagerCalendarQuery(query).status, "invalid");
    }
  });

  it("keeps Unit and Space identities distinct and refuses duplicate authorized keys", () => {
    const places = [
      { kind: "UNIT" as const, id: "retail", label: "Retail", unitId: "retail" },
      { kind: "SPACE" as const, id: "retail", label: "Counter twin", unitId: "retail" },
    ];
    const unit = authorizedPlace(places, "UNIT:retail");
    const space = authorizedPlace(places, "SPACE:retail");
    assert.equal(unit !== "invalid" && unit !== null ? unit.kind : unit, "UNIT");
    assert.equal(space !== "invalid" && space !== null ? space.kind : space, "SPACE");
    assert.equal(authorizedPlace(places, "retail"), "invalid");
    assert.equal(authorizedPlace([...places, places[0]!], "UNIT:retail"), "invalid");
  });

  it("defaults the rollout off and reuses the preview visibility decision", () => {
    assert.equal(managerCalendarEnabled(undefined), false);
    assert.equal(managerCalendarEnabled("false"), false);
    assert.equal(managerCalendarEnabled("true"), true);
    assert.equal(showManagerCalendarLink(true, false), false);
    assert.equal(showManagerCalendarLink(false, true), false);
    assert.equal(showManagerCalendarLink(true, true), true);
    assert.equal(
      managerCalendarHref("/partner/calendar", { date: KEY, view: "Day", placeId: "SPACE:counter" }),
      "/partner/calendar?date=2027-01-07&view=Day&place=SPACE%3Acounter",
    );
  });

  it("registers both Calendar paths ahead of the Department prefix", () => {
    assert.equal(matchPlatformRoute("/build/departments/cldept0001/calendar")?.pattern, "/build/departments/[departmentId]/calendar");
    assert.equal(matchPlatformRoute("/partner/calendar")?.pattern, "/partner/calendar");
    assert.equal(matchPlatformRoute("/build/departments/cldept0001/calendar-preview")?.pattern, "/build/departments/[departmentId]/calendar-preview");
  });
});

describe("loadManagerCalendar", () => {
  it("opens a read-only transaction before access and returns approved Thursday hours", async () => {
    const { result, calls, log } = await load();
    assert.deepEqual(log, ["begin", "readonly", "end"]);
    assert.equal(result.status, "display");
    if (result.status !== "display") return;
    assert.equal(result.snapshot.today, "2027-01-06");
    assert.equal(result.selection.date, KEY);
    const day = result.snapshot.days[KEY];
    assert.equal(day?.status, "ready");
    if (day?.status !== "ready") return;
    assert.ok(day.rows.some((row) => row.title === "Holiday retail" && row.clock.startsWith("11")));
    assert.match(JSON.stringify(day), /1 Cook required/);
    assert.match(JSON.stringify(day), /Cafe lead/);
    assert.equal(calls.filter((name) => name === "decision").length, 2);
    assert.equal(calls.filter((name) => name === "history").length, 1);
  });

  it("defaults a missing date to facility tomorrow and keeps ordinary hours without a decision", async () => {
    const { result } = await load({ decisions: [] }, {});
    assert.equal(result.status, "display");
    if (result.status !== "display") return;
    assert.equal(result.selection.date, KEY);
    assert.equal(result.selection.view, "Week");
    const day = result.snapshot.days[KEY];
    assert.equal(day?.status, "ready");
    if (day?.status !== "ready") return;
    assert.ok(day.rows.some((row) => row.title === "Retail"));
    assert.doesNotMatch(JSON.stringify(day), /Holiday retail|Approved|Needs review/);
    assert.match(JSON.stringify(day), /2 Cooks required/);
  });

  it("denies a forbidden manager before decision or Coverage reads", async () => {
    const { result, calls } = await load({ denyUser: true });
    assert.deepEqual(result, { status: "denied" });
    assert.equal(calls.includes("decision"), false);
    assert.equal(calls.includes("history"), false);
  });

  it("treats facility midnight and non-future dates as invalid", async () => {
    const midnight = await load({}, { date: KEY }, FACILITY_MIDNIGHT);
    assert.deepEqual(midnight.result, { status: "invalid" });
    assert.equal(midnight.calls.includes("decision"), false);
    const today = await load({}, { date: "2027-01-06" });
    assert.deepEqual(today.result, { status: "invalid" });
  });

  it("returns unavailable without staffing when Coverage history fails", async () => {
    const { result, calls } = await load({ historyDown: true });
    assert.equal(result.status, "display");
    if (result.status !== "display") return;
    const day = result.snapshot.days[KEY];
    assert.equal(day?.status, "ready");
    if (day?.status !== "ready") return;
    assert.equal(day.coverage, "unavailable");
    assert.ok(day.rows.some((row) => row.title === "Holiday retail"));
    assert.doesNotMatch(JSON.stringify(day), /"staffing"|Cook|BARISTA|Cafe lead|RUNNER|MEAL/);
    assert.equal(calls.includes("history"), true);
  });

  it("returns a scoped unavailable day and skips Coverage when the day read fails", async () => {
    const { result, calls } = await load({ missingDecisionStore: true });
    assert.equal(result.status, "display");
    if (result.status !== "display") return;
    assert.deepEqual(Object.keys(result.snapshot.days[KEY] ?? {}).sort(), ["date", "observances", "placeId", "status"]);
    assert.equal(result.snapshot.days[KEY]?.status, "unavailable");
    assert.equal(calls.includes("history"), false);
  });

  it("scopes counter, cafe, resident and retail Unit without leaking sibling rooms", async () => {
    const counter = await load({}, { date: KEY, view: "Day", place: "SPACE:counter" });
    assert.equal(counter.result.status, "display");
    if (counter.result.status === "display") {
      const day = counter.result.snapshot.days[KEY];
      assert.equal(day?.status, "ready");
      if (day?.status === "ready") {
        assert.deepEqual(day.rows.map((row) => row.title).sort(), ["Cooler check", "Holiday retail"]);
        assert.doesNotMatch(JSON.stringify(day), /Cafe lead|Resident|RUNNER|barista/i);
      }
    }
    const cafe = await load({ decisions: [decision("REVIEW_REQUIRED")] }, { date: KEY, place: "SPACE:cafe" });
    assert.equal(cafe.result.status, "display");
    if (cafe.result.status === "display") {
      const encoded = JSON.stringify(cafe.result.snapshot.days[KEY]);
      assert.match(encoded, /Cafe lead/);
      assert.doesNotMatch(encoded, /Holiday retail|Cooler check|Cook|RUNNER|Resident|Approved|Needs review/);
    }
    const resident = await load({}, { date: KEY, view: "Month", place: "SPACE:resident" });
    assert.equal(resident.result.status, "display");
    if (resident.result.status === "display") {
      assert.match(JSON.stringify(resident.result.snapshot.days[KEY]), /Resident lunch/);
      assert.doesNotMatch(JSON.stringify(resident.result.snapshot.days[KEY]), /Holiday retail|Cook|Cafe lead/);
    }
    const unit = await load({}, { date: KEY, view: "Day", place: "UNIT:retail" });
    assert.equal(unit.result.status, "display");
    if (unit.result.status === "display") {
      const encoded = JSON.stringify(unit.result.snapshot.days[KEY]);
      assert.match(encoded, /Holiday retail/);
      assert.match(encoded, /RUNNER/);
      assert.doesNotMatch(encoded, /Resident lunch/);
    }
  });

  it("keeps review hours and omits a withdrawal banner", async () => {
    const review = await load({ decisions: [decision("REVIEW_REQUIRED")] });
    assert.equal(review.result.status, "display");
    if (review.result.status === "display") {
      assert.match(JSON.stringify(review.result.snapshot.days[KEY]), /Needs review/);
      assert.match(JSON.stringify(review.result.snapshot.days[KEY]), /Holiday retail/);
    }
    const withdrawn = await load({ decisions: [decision(), decision("WITHDRAW", 2)] });
    assert.equal(withdrawn.result.status, "display");
    if (withdrawn.result.status === "display") {
      assert.doesNotMatch(JSON.stringify(withdrawn.result.snapshot.days[KEY]), /Withdrawn|Holiday retail|Approved/);
      assert.match(JSON.stringify(withdrawn.result.snapshot.days[KEY]), /2 Cooks required/);
    }
  });

  it("rejects unknown places before Calendar readers and never returns a day after denial", async () => {
    const unknown = await load({}, { date: KEY, place: "SPACE:unknown" });
    assert.deepEqual(unknown.result, { status: "invalid" });
    assert.equal(unknown.calls.includes("decision"), false);
    const denied = await load({ denyUser: true }, { date: KEY, place: "SPACE:counter" });
    assert.deepEqual(denied.result, { status: "denied" });
  });
});

describe("manager Calendar page helper", () => {
  it("hides the route before reads when the rollout is off", async () => {
    let called = 0;
    await assert.rejects(() => ManagerCalendarPage({
      session: session(),
      departmentId: DEPARTMENT,
      searchParams: {},
      path: "/partner/calendar",
      departmentPath: "/partner/department",
      enabled: false,
      load: async () => {
        called += 1;
        return { status: "denied" };
      },
    }));
    assert.equal(called, 0);
  });

  it("returns notFound for a denied manager and a recovery path for invalid input", async () => {
    await assert.rejects(() => ManagerCalendarPage({
      session: session(),
      departmentId: DEPARTMENT,
      searchParams: { date: KEY },
      path: "/build/departments/dietary-a/calendar",
      departmentPath: "/build/departments/dietary-a",
      enabled: true,
      load: async () => ({ status: "denied" }),
    }));
    const invalid = await ManagerCalendarPage({
      session: session(),
      departmentId: DEPARTMENT,
      searchParams: { view: "Agenda" },
      path: "/build/departments/dietary-a/calendar",
      departmentPath: "/build/departments/dietary-a",
      enabled: true,
      load: async () => ({ status: "invalid" }),
    });
    assert.ok(invalid);
  });
});

describe("manager Calendar location and time boundaries", () => {
  it("names a sole Unit once but keeps its staffing distinct from a child Space", async () => {
    for (const withChild of [false, true]) {
      for (const place of [undefined, "UNIT:meals"]) {
        const rows = ordinaryRows();
        Object.assign(rows[2]!, { locations: [{ unitId: "meals", spaceId: null }] });
        const coverage = defaultCoverage();
        coverage[0]!.items[3] = item("meal", "MEAL", 2, null, "meals", ["resident"], "Meal service");
        const { store, tx } = createStore({ decisions: [], rows, coverage });
        const unit = store.units.find(u => u.id === "meals")!;
        unit.name = "Resident meals";
        const room = store.spaces.find(s => s.unitId === unit.id)!;
        // The Unit and Space may even share a name and raw id. Their kinds still differ.
        if (withChild) Object.assign(room, { id: unit.id, name: unit.name });
        else store.spaces.splice(store.spaces.indexOf(room), 1);
        Object.assign(tx, { $executeRaw: async () => 0 });
        const result = await loadManagerCalendar(session(), DEPARTMENT, { date: KEY, place }, dbFor(tx), BEFORE_MIDNIGHT);
        assert.equal(result.status, "display");
        const day = result.snapshot.days[KEY];
        assert.equal(day?.status, "ready");
        const lunch = day.rows.find(row => row.title === "Resident lunch");
        assert.equal(lunch?.place, "Resident meals");
        assert.equal(lunch.staffing, withChild ? "Resident meals · 2 Meal services required" : "2 Meal services required");
      }
    }
  });

  it("restores ordinary Unit hours at the counter and withdrawn café without sharing their needs", async () => {
    for (const place of ["SPACE:counter", "SPACE:cafe"]) {
      const decisions = place === "SPACE:counter" ? [] : [decision(), decision("WITHDRAW", 2)];
      const { result } = await load({ decisions }, { date: KEY, place });
      assert.equal(result.status, "display");
      const day = result.snapshot.days[KEY];
      assert.equal(day?.status, "ready");
      const row = day.rows.find(entry => entry.title === "Retail");
      assert.equal(row?.start, 600);
      assert.equal(row.end, 840);
      assert.match(row.staffing ?? "", place === "SPACE:counter" ? /2 Cooks/ : /Cafe lead/);
      assert.doesNotMatch(JSON.stringify(day), place === "SPACE:counter" ? /Cafe|RUNNER/ : /Cook|counter|RUNNER/);
    }
  });

  it("filters the detail list itself and presents a partial need at its own hours", async () => {
    const rows = ordinaryRows();
    Object.assign(rows[0]!, {
      locations: ["counter", "cafe", "resident"].map(spaceId => ({ unitId: null, spaceId })),
    });
    const coverage = defaultCoverage();
    Object.assign(coverage[0]!.items[0]!, { startsAtLocal: "11:20", endsAtLocal: "13:35" });
    const { result } = await load({ decisions: [], rows, coverage }, { date: KEY, place: "UNIT:retail" });
    assert.equal(result.status, "display");
    const day = result.snapshot.days[KEY];
    assert.equal(day?.status, "ready");
    const retail = day.rows.find(r => r.title === "Retail");
    assert.deepEqual(retail?.rooms?.map(r => r.label).sort(), ["Cafe", "Retail counter"]);
    assert.doesNotMatch(JSON.stringify(retail), /Cook|resident/i);
    const cook = day.highlights?.find(item => item.staffing?.includes("Cook"));
    assert.match(cook?.title ?? "", /Retail counter/);
    assert.match(cook?.hours ?? "", /11:20 AM.*1:35 PM/);
    assert.deepEqual(JSON.parse(JSON.stringify(day)), day);
  });

  it("places inherited Closing and its independent room check after midnight", async () => {
    const rows = ordinaryRows();
    rows.push(cycle({ id: "late", stableKey: "night", label: "Late", startLocal: "22:00", endLocal: "03:00", overnight: true }),
      cycle({ id: "closer", stableKey: "closing", label: "Closing", parentStableKey: "night",
        locationInheritFromParent: true, locations: [], startLocal: "01:30", endLocal: "02:00" }));
    Object.assign(rows[3]!, {
      parentStableKey: "night",
      keyTimeGroups: [{ id: "late-check", dueLocal: "01:15", displaySequence: 1, rooms: [{ spaceId: "counter" }] }],
    });
    const { result } = await load({ decisions: [], rows }, { date: KEY, place: "SPACE:counter" });
    assert.equal(result.status, "display");
    const day = result.snapshot.days[KEY];
    assert.equal(day?.status, "ready");
    assert.deepEqual(day.rows.slice(-3).map(r => [r.title, r.start]),
      [["Late", 1320], ["Cooler check", 1515], ["Closing", 1530]]);
    assert.match(day.rows.at(-1)!.clock, /next day/);
  });
});

describe("manager Calendar partial Coverage windows", () => {
  for (const side of ["start", "end"] as const) {
    it("withholds staffing if the only " + side + " belongs to the morning before Closing", async () => {
      const rows = ordinaryRows();
      rows.push(
        cycle({ id: "night-v1", stableKey: "night", label: "Night", startLocal: "22:00", endLocal: "03:00", overnight: true }),
        cycle({ id: "closing-v1", stableKey: "closing", label: "Closing", parentStableKey: "night",
          locationInheritFromParent: true, locations: [], startLocal: "01:30", endLocal: "02:00" }),
      );
      const coverage = defaultCoverage();
      Object.assign(coverage[0]!.items[0]!, {
        applicableOperationalCycleStableKeys: ["closing"],
        startsAtLocal: side === "start" ? "01:35" : null,
        endsAtLocal: side === "end" ? "01:50" : null,
      });
      const { result } = await load({ decisions: [], rows, coverage }, { date: KEY, place: "UNIT:retail" });
      assert.equal(result.status, "display");
      const day = result.snapshot.days[KEY];
      assert.equal(day?.status, "ready");
      assert.match(day.rows.find(row => row.title === "Closing")?.clock ?? "", /1:30 AM.*next day/);
      assert.equal(day.coverage, "unavailable");
      assert.doesNotMatch(JSON.stringify(day), /staffing|Cook|Cafe lead|RUNNER/i);
    });
  }

  it("keeps compatible partial hours and withholds disjoint staffing at either service boundary", async () => {
    for (const [from, until, expected] of [
      ["11:25", null, "From 11:25 AM"], [null, "13:40", "Until 1:40 PM"],
      [null, "10:00", null], ["14:00", null, null],
    ] as const) {
      const coverage = defaultCoverage();
      Object.assign(coverage[0]!.items[0]!, { startsAtLocal: from, endsAtLocal: until });
      const { result } = await load({ decisions: [], coverage }, { date: KEY, place: "SPACE:counter" });
      assert.equal(result.status, "display");
      const day = result.snapshot.days[KEY];
      assert.equal(day?.status, "ready");
      assert.equal(day.rows.find(r => r.title === "Retail")?.start, 600);
      assert.equal(day.coverage, expected ? "available" : "unavailable");
      if (expected) assert.equal(day.highlights?.find(h => h.staffing?.includes("Cook"))?.hours, expected);
      else assert.doesNotMatch(JSON.stringify(day), /staffing|Cook/i);
    }
  });
});
