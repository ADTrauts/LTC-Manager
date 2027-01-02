import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Prisma, PrismaClient } from "@prisma/client";
import { EmployeeStatus } from "@prisma/client";

import type { FacilitySession, PartnerFacilitySession } from "@/lib/auth";
import { CANONICAL_CYCLE_LOCATION_MODES } from "@/lib/operational-cycles/effective-cycle-spaces";
import { gridDates } from "@/components/operational-calendar/calendar-model";
import { readCalendarEntries, saveCalendarChange } from "@/lib/run-calendar/store";

import { authorizeRunCalendar, previewDateGoverned, PreviewAccessError, type PreviewAccess } from "./authority";
import { loadAuthorizedCalendarRhythmForDates } from "./data";
import { loadManagerCalendar, loadRunCalendar } from "./manager-calendar";

const KEY = "2027-01-07";
const BEFORE_MIDNIGHT = new Date("2027-01-07T04:59:59.000Z");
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

function partnerSession(): PartnerFacilitySession {
  return {
    uid: "partner-a",
    authKind: "user",
    authMethod: "PASSWORD",
    name: "Partner",
    email: "partner@example.test",
    scopeKind: "facility",
    accessKind: "partner",
    partnerOrganizationId: "vendor",
    facilityPartnerOrganizationId: "link-a",
    facilityId: FACILITY,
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
      id: "cooler-r1", stableKey: "cooler", label: "Cooler check", nodeKind: "KEY_TIME",
      cycleType: "CUSTOM", startLocal: null, endLocal: null, displaySequence: 4,
      occurrenceTracking: "REQUIRED", locations: [],
      keyTimeGroups: [{ id: "group", dueLocal: "12:40", displaySequence: 1, rooms: [{ spaceId: "counter" }] }],
    }),
  ];
}

function decision(action = "ACTIVATE", number = 1, date = KEY) {
  const side = (alt: boolean) => {
    const stableKey = alt ? SHORT : NORMAL;
    const id = alt ? "short-r2" : "normal-r1";
    return {
      periods: [{
        id, stableKey, version: alt ? 2 : 1, label: alt ? "Holiday retail" : "Retail",
        parentStableKey: null, startLocal: alt ? "11:00" : "10:00", endLocal: alt ? "13:00" : "14:00",
        overnight: false,
        startsAt: date + (alt ? "T16:00:00.000Z" : "T15:00:00.000Z"),
        endsAt: date + (alt ? "T18:00:00.000Z" : "T19:00:00.000Z"),
      }],
      coverage: [{
        sourceItemId: `${id}-cook`, templateId: "coverage-1", templateStableKey: "coverage",
        templateVersion: 1, roleKey: "COOK", roleLabel: "Cook", requiredCount: alt ? 1 : 2,
        cycleStableKey: stableKey, cycleLabel: alt ? "Holiday retail" : "Retail",
        unitId: "retail", spaceId: "counter",
        startsAt: date + (alt ? "T16:00:00.000Z" : "T15:00:00.000Z"),
        endsAt: date + (alt ? "T18:00:00.000Z" : "T19:00:00.000Z"),
        startLocal: alt ? "11:00" : "10:00", endLocal: alt ? "13:00" : "14:00",
      }],
      keyTimes: [],
    };
  };
  return {
    id: `decision-${date}-${number}`, number, action, facilityId: FACILITY, departmentId: DEPARTMENT,
    serviceDate: civil(date), operatorPeriodId: null, reason: "saved", actorUserId: "actor",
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
  historyDown?: boolean;
  decisionDown?: boolean;
  rhythmDown?: boolean;
  rows?: ReturnType<typeof ordinaryRows>;
  operators?: Array<{ id: string; organizationId: string; effectiveFrom: Date; effectiveTo: Date | null }>;
  observances?: Array<{ date: string; label: string; revision?: number; current?: number; status?: string }>;
} = {}) {
  const calls: string[] = [];
  const store = {
    calls,
    decisions: options.decisions ?? [decision("REVIEW_REQUIRED")],
    rows: options.rows ?? ordinaryRows(),
    operators: options.operators ?? [],
    observances: options.observances ?? [],
    denyUser: options.denyUser ?? false,
    historyDown: options.historyDown ?? false,
    decisionDown: options.decisionDown ?? false,
    rhythmDown: options.rhythmDown ?? false,
  };
  const mark = (name: string) => { calls.push(name); };
  const matchesDate = (rowDate: Date, wanted: Date | { in?: Date[] } | undefined) => {
    if (!wanted) return true;
    if (wanted instanceof Date) return rowDate.getTime() === wanted.getTime();
    return (wanted.in ?? []).some((date) => rowDate.getTime() === date.getTime());
  };
  const tx = {
    department: { findMany: async () => [{
      id: DEPARTMENT, key: "DIETARY", name: "Food and Nutrition", isActive: true,
      showInEmployeeApp: true, sortOrder: 1, trialInstalledAt: null, headEmployeeId: "employee-a",
    }] },
    facilityDepartmentEntitlement: { findMany: async () => [] },
    facilityBilling: { findUnique: async () => null },
    facility: { findUnique: async () => ({
      id: FACILITY, organizationId: "home", timezone: "America/New_York",
      onboardingCompletedAt: civil("2026-01-01"),
    }) },
    departmentOperatorRelationship: { findMany: async (query: { where?: { effectiveFrom?: { lte?: Date } }; include?: unknown }) => {
      const cutoff = query.where?.effectiveFrom?.lte;
      const rows = cutoff
        ? store.operators.filter((row) => row.effectiveFrom.getTime() <= cutoff.getTime() && (!row.effectiveTo || row.effectiveTo.getTime() >= cutoff.getTime()))
        : store.operators;
      return structuredClone(rows.map((row) => query.include ? {
        ...row, departmentId: DEPARTMENT,
        organization: { id: row.organizationId, name: row.organizationId, displayName: null, legalName: null, organizationType: null, isActive: true },
        notes: null, externalAccountCode: null, contractReference: null, createdByUserId: null,
        createdAt: row.effectiveFrom, updatedAt: row.effectiveFrom,
      } : row));
    } },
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
    unit: { findMany: async () => ([
      { id: "retail", name: "Retail", hierarchyRole: "NEIGHBORHOOD", parentUnitId: null },
      { id: "meals", name: "Meals", hierarchyRole: "NEIGHBORHOOD", parentUnitId: null },
    ]) },
    unitSpace: { findMany: async () => ([
      { id: "counter", name: "Retail counter", unitId: "retail" },
      { id: "cafe", name: "Cafe", unitId: "retail" },
    ]) },
    facilityDateOccurrence: { findMany: async (query: { where?: { revisions?: { some?: { serviceDate?: Date | { in?: Date[] } } } } }) => {
      mark("observance");
      const wanted = query.where?.revisions?.some?.serviceDate;
      return store.observances
        .filter((row) => matchesDate(civil(row.date), wanted))
        .map((row, index) => ({
          id: `obs-${index}`, classificationKey: "special", currentRevision: row.current ?? 1,
          revisions: [{ number: row.revision ?? 1, label: row.label, status: row.status ?? "PUBLISHED", serviceDate: civil(row.date), referenceId: null }],
        }));
    } },
    departmentCalendarDecision: {
      findFirst: async (query: { where: { facilityId: string; departmentId: string; serviceDate: Date } }) => {
        mark("decision");
        if (store.decisionDown) throw new Error("decision down");
        return structuredClone([...store.decisions]
          .filter((row) => row.facilityId === query.where.facilityId && row.departmentId === query.where.departmentId
            && row.serviceDate.getTime() === query.where.serviceDate.getTime())
          .sort((a, b) => b.number - a.number)[0] ?? null);
      },
      groupBy: async (query: { where: { facilityId: string; departmentId: string; serviceDate: { in: Date[] } } }) => {
        mark("decision-range");
        if (store.decisionDown) throw new Error("decision down");
        const maxima = new Map<number, number>();
        for (const row of store.decisions) {
          if (row.facilityId !== query.where.facilityId || row.departmentId !== query.where.departmentId ||
              !matchesDate(row.serviceDate, query.where.serviceDate)) continue;
          maxima.set(+row.serviceDate, Math.max(maxima.get(+row.serviceDate) ?? 0, row.number));
        }
        return [...maxima].map(([stamp, number]) => ({ serviceDate: new Date(stamp), _max: { number } }));
      },
      findMany: async (query: { where: {
        facilityId: string; departmentId: string; serviceDate: { in: Date[] };
        OR: { serviceDate: Date; number: number }[];
      } }) => {
        mark("decision-pairs");
        if (store.decisionDown) throw new Error("decision down");
        return structuredClone(store.decisions.filter((row) =>
          row.facilityId === query.where.facilityId && row.departmentId === query.where.departmentId
          && matchesDate(row.serviceDate, query.where.serviceDate)
          && query.where.OR.some((pair) => pair.number === row.number && +pair.serviceDate === +row.serviceDate)));
      },
    },
    departmentOperationalCycle: {
      findMany: async (query: { select?: Record<string, unknown> }) => {
        mark(query.select ? "lineage" : "rhythm");
        if (!query.select && store.rhythmDown) throw new Error("rhythm down");
        return structuredClone(store.rows.filter((row) => CANONICAL_CYCLE_LOCATION_MODES.includes(row.locationMode as "EXPLICIT_UNITS")));
      },
    },
    operationalAssignmentTemplate: {
      findMany: async (query: { select?: { items?: unknown } }) => {
        const details = Boolean(query.select?.items);
        mark(details ? "items" : "history");
        if (!details && store.historyDown) throw new Error("history down");
        return [];
      },
    },
  };
  return { store, tx: tx as unknown as Prisma.TransactionClient };
}

function dbFor(tx: Prisma.TransactionClient) {
  return {
    $transaction: async (fn: (client: Prisma.TransactionClient) => Promise<unknown>, opts?: { isolationLevel?: string }) => {
      assert.equal(opts?.isolationLevel, "RepeatableRead");
      return fn(tx);
    },
  } as unknown as PrismaClient;
}

async function load(options: Parameters<typeof createStore>[0] = {}, query: Record<string, string | undefined> = { date: "2027-01-08", view: "Week", place: "SPACE:counter" }, asOf = BEFORE_MIDNIGHT, who: FacilitySession | PartnerFacilitySession = session()) {
  const created = createStore(options);
  Object.assign(created.tx, { $executeRaw: async () => 0 });
  const result = await loadManagerCalendar(who, DEPARTMENT, query, dbFor(created.tx), asOf);
  return { result, calls: created.store.calls };
}

describe("manager Calendar range windows", () => {
  it("keeps Monday-first weeks, 28/35/42 month cells, leap day and Tomorrow eligibility", () => {
    assert.deepEqual(gridDates("2027-01-08", "Week"), ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"]);
    assert.equal(gridDates("2027-02-10", "Month").length, 28);
    assert.equal(gridDates("2027-01-08", "Month").length, 35);
    const may = gridDates("2027-05-18", "Month");
    assert.equal(may.length, 42);
    assert.equal(may[0], "2027-04-26");
    assert.equal(may[41], "2027-06-06");
    const leap = gridDates("2028-02-29", "Month");
    assert.equal(leap.length, 35);
    assert.equal(leap.includes("2028-02-29"), true);
    assert.equal(gridDates("2027-01-01", "Week")[0], "2026-12-28");
  });
});

describe("manager Calendar range summaries", () => {
  it("loads compact neighbor summaries without staffing and keeps one selected day", async () => {
    const { result, calls } = await load();
    assert.equal(result.status, "display");
    if (result.status !== "display") return;
    assert.deepEqual(Object.keys(result.snapshot.days), ["2027-01-08"]);
    assert.equal(result.snapshot.summaries?.["2027-01-07"]?.status, "ready");
    assert.match(JSON.stringify(result.snapshot.summaries?.["2027-01-07"]), /Needs review|Holiday retail|11 AM/);
    assert.match(JSON.stringify(result.snapshot.summaries?.["2027-01-09"]), /Holiday retail|11 AM/);
    assert.equal(result.snapshot.summaries?.["2027-01-10"]?.services?.length ?? 0, 0);
    assert.doesNotMatch(JSON.stringify(result.snapshot.summaries), /Cook required|staffing|actorUserId|boardFingerprint/);
    assert.equal(calls.filter((name) => name === "decision").length, 2);
    assert.equal(calls.filter((name) => name === "decision-range").length, 1);
    assert.equal(calls.filter((name) => name === "decision-pairs").length, 1);
    assert.equal(calls.filter((name) => name === "history").length, 1);
  });

  it("keeps cafe hours independent and Day view free of neighbor summaries", async () => {
    const cafe = await load({}, { date: "2027-01-08", view: "Week", place: "SPACE:cafe" });
    assert.equal(cafe.result.status, "display");
    if (cafe.result.status === "display") {
      assert.doesNotMatch(JSON.stringify(cafe.result.snapshot.summaries?.["2027-01-07"]), /Holiday retail|Needs review|Cooler/);
      assert.match(JSON.stringify(cafe.result.snapshot.summaries?.["2027-01-07"]), /Retail|10 AM/);
    }
    const day = await load({}, { date: KEY, view: "Day", place: "SPACE:counter" });
    assert.equal(day.result.status, "display");
    if (day.result.status === "display") assert.equal(day.result.snapshot.summaries, undefined);
    assert.equal(day.calls.includes("decision-range"), false);
  });

  it("isolates a corrupt latest edition, restores withdrawal, and hides a successor date", async () => {
    const bad = decision("REVISE", 2);
    bad.snapshot.ordinaryPeriodId = "corrupt";
    const corrupt = await load({ decisions: [decision("ACTIVATE"), bad] });
    assert.equal(corrupt.result.status, "display");
    if (corrupt.result.status === "display") {
      assert.equal(corrupt.result.snapshot.summaries?.["2027-01-07"]?.status, "unavailable");
      assert.equal(corrupt.result.snapshot.summaries?.["2027-01-09"]?.status, "ready");
    }
    const withdrawn = await load({ decisions: [decision("ACTIVATE"), decision("WITHDRAW", 2)] });
    assert.equal(withdrawn.result.status, "display");
    if (withdrawn.result.status === "display") {
      assert.match(JSON.stringify(withdrawn.result.snapshot.summaries?.["2027-01-07"]), /Retail|10 AM/);
      assert.doesNotMatch(JSON.stringify(withdrawn.result.snapshot.summaries?.["2027-01-07"]), /Needs review|Holiday retail|Approved/);
    }
    const handover = await load({
      operators: [{ id: "next-operator", organizationId: "successor", effectiveFrom: civil("2027-01-09"), effectiveTo: null }],
      observances: [{ date: "2027-01-09", label: "Orchard Day" }],
    });
    assert.equal(handover.result.status, "display");
    if (handover.result.status === "display") {
      assert.equal(handover.result.snapshot.summaries?.["2027-01-09"]?.status, "unavailable");
      assert.doesNotMatch(JSON.stringify(handover.result.snapshot.summaries?.["2027-01-09"]), /Orchard Day|successor|Holiday retail|11 AM/);
      assert.doesNotMatch(JSON.stringify(handover.result), /Orchard Day|successor/);
    }
  });

  it("places a published observance on its own date and drops a moved revision", async () => {
    const published = await load({ observances: [{ date: "2027-01-09", label: "Orchard Day" }] });
    assert.equal(published.result.status, "display");
    if (published.result.status === "display") {
      assert.deepEqual(published.result.snapshot.summaries?.["2027-01-09"]?.observances, ["Orchard Day"]);
      assert.equal(published.result.snapshot.summaries?.["2027-01-07"]?.observances?.includes("Orchard Day") ?? false, false);
    }
    const moved = await load({ observances: [{ date: "2027-01-10", label: "Orchard Day", revision: 2, current: 2 }] });
    assert.equal(moved.result.status, "display");
    if (moved.result.status === "display") {
      assert.equal(moved.result.snapshot.summaries?.["2027-01-09"]?.observances?.includes("Orchard Day") ?? false, false);
    }
  });

  it("matches independent Day reads and keeps Coverage failure on the selected day", async () => {
    const week = await load();
    const thursday = await load({}, { date: KEY, view: "Day", place: "SPACE:counter" });
    assert.equal(week.result.status, "display");
    assert.equal(thursday.result.status, "display");
    if (week.result.status === "display" && thursday.result.status === "display") {
      const selected = thursday.result.snapshot.days[KEY];
      assert.equal(selected?.status, "ready");
      assert.match(JSON.stringify(week.result.snapshot.summaries?.[KEY]), /Holiday retail/);
    }
    const fault = await load({ historyDown: true }, { date: KEY, view: "Week", place: "SPACE:counter" });
    assert.equal(fault.result.status, "display");
    if (fault.result.status === "display") {
      const day = fault.result.snapshot.days[KEY];
      assert.equal(day?.status, "ready");
      if (day?.status === "ready") assert.equal(day.coverage, "unavailable");
      assert.equal(fault.result.snapshot.summaries?.["2027-01-09"]?.status, "ready");
    }
  });

  it("withholds neighbor facts after a failed batch and denies before operational reads", async () => {
    const failed = await load({ rhythmDown: true });
    assert.equal(failed.result.status, "display");
    if (failed.result.status === "display") {
      assert.equal(failed.result.snapshot.summaries?.["2027-01-09"]?.status, "unavailable");
    }
    const denied = await load({ denyUser: true });
    assert.deepEqual(denied.result, { status: "denied" });
    assert.equal(denied.calls.includes("decision-range"), false);
  });

  it("keeps two approved dates independent and overnight labels on their own civil day", async () => {
    const later = decision("ACTIVATE", 1, "2027-01-14");
    const both = await load({ decisions: [decision("ACTIVATE"), later] }, { date: "2027-01-08", view: "Month", place: "SPACE:counter" });
    assert.equal(both.result.status, "display");
    if (both.result.status === "display") {
      assert.match(JSON.stringify(both.result.snapshot.summaries?.["2027-01-07"]), /Approved|Holiday retail/);
      assert.match(JSON.stringify(both.result.snapshot.summaries?.["2027-01-14"]), /Approved|Holiday retail/);
      assert.doesNotMatch(JSON.stringify(both.result.snapshot.summaries?.["2027-01-21"] ?? {}), /Approved|Holiday retail/);
    }
    assert.equal(both.calls.filter((name) => name === "decision-range").length, 1);
    assert.equal(both.calls.filter((name) => name === "decision-pairs").length, 1);
    const rows = ordinaryRows();
    rows.push(cycle({
      id: "late", stableKey: "night", label: "Late", startLocal: "22:00", endLocal: "03:00", overnight: true,
      applicableDaysOfWeek: [5],
    }));
    const overnight = await load({ decisions: [], rows }, { date: "2027-01-08", view: "Week", place: "UNIT:retail" });
    assert.equal(overnight.result.status, "display");
    if (overnight.result.status === "display") {
      assert.match(JSON.stringify(overnight.result.snapshot.summaries?.["2027-01-08"] ?? overnight.result.snapshot.days["2027-01-08"]), /Late|10 PM|next day/);
    }
  });

  it("reads a 42-cell month and a partner session without per-date decision lookups", async () => {
    const month = await load({ decisions: [] }, { date: "2027-05-18", view: "Month", place: "SPACE:counter" });
    assert.equal(month.result.status, "display");
    if (month.result.status === "display") {
      assert.equal(Object.keys(month.result.snapshot.summaries ?? {}).length >= 30, true);
    }
    assert.equal(month.calls.filter((name) => name === "decision-range").length, 1);
    assert.equal(month.calls.filter((name) => name === "decision-pairs").length, 0);
    const partner = await load({}, { date: "2027-01-08", view: "Week", place: "SPACE:counter" }, BEFORE_MIDNIGHT, partnerSession());
    assert.equal(partner.result.status === "denied" || partner.result.status === "unavailable", true);
    assert.equal("snapshot" in partner.result, false);
    assert.equal(partner.calls.includes("decision-range"), false);
    assert.equal(partner.calls.includes("decision"), false);
    assert.equal(partner.calls.includes("history"), false);
  });
});

describe("preview date governance", () => {
  it("rejects a successor date against the current operator interval", () => {
    const scope = {
      operatorPeriodId: null,
      facilityOrganizationId: "home",
      operatorPeriods: [{ id: "next-operator", organizationId: "successor", effectiveFrom: civil("2027-01-09"), effectiveTo: null }],
      asOf: BEFORE_MIDNIGHT,
      minDate: "2027-01-07",
    };
    assert.equal(previewDateGoverned(scope as never, "2027-01-08"), true);
    assert.equal(previewDateGoverned(scope as never, "2027-01-09"), false);
  });
});

describe("range rhythm detail scope", () => {
  function scope(model: PreviewAccess["operatingModel"], handover = true): PreviewAccess {
    return {
      facilityId: FACILITY, departmentId: DEPARTMENT, departmentName: "Dietary",
      timezone: "America/New_York", serviceDate: "2027-01-08", minDate: KEY, asOf: BEFORE_MIDNIGHT,
      facilityOrganizationId: "home", operatingModel: model, places: [], observances: [],
      operatorPeriodId: handover ? "current" : null, rhythmPeriodIds: handover ? ["current"] : [null],
      operatorPeriods: handover ? [
        { id: "prior", organizationId: "previous", effectiveFrom: civil("2025-01-01"), effectiveTo: civil("2025-12-31") },
        { id: "current", organizationId: model === "CONTRACTED" ? "partner" : "home", effectiveFrom: civil("2026-01-01"), effectiveTo: null },
      ] : [],
    };
  }

  function witness(rows: ReturnType<typeof cycle>[]) {
    const details: Prisma.DepartmentOperationalCycleWhereInput[] = [];
    const tx = { departmentOperationalCycle: {
      findMany: async (args: Prisma.DepartmentOperationalCycleFindManyArgs) => {
        if (args.select) return rows;
        assert.ok(args.where);
        details.push(args.where);
        return rows;
      },
    } } as unknown as Prisma.TransactionClient;
    return { tx, details };
  }

  it("never falls back to current or null stamps when every successor failed lineage", async () => {
    const prior = cycle({
      id: "prior-v1", stableKey: NORMAL, label: "Prior", operatorPeriodId: "prior",
      createdAt: civil("2025-01-15"), publishedAt: civil("2025-02-01"), effectiveFrom: civil("2025-02-07"),
      status: "RETIRED", effectiveTo: civil("2025-12-31"),
    });
    const copy = cycle({ id: "copy", stableKey: NORMAL, label: "Copy", version: 2, operatorPeriodId: "current" });
    for (const model of ["CONTRACTED", "FACILITY_OPERATED"] as const) {
      const { tx, details } = witness([prior, copy]);
      const result = await loadAuthorizedCalendarRhythmForDates(tx, scope(model), [KEY, "2027-01-09"]);
      assert.deepEqual([...result], [[KEY, []], ["2027-01-09", []]]);
      assert.equal(details.length, 0);
    }
  });

  it("authorizes only effective IDs for the requested dates after handover", async () => {
    const rows = [
      cycle({ id: "ok", stableKey: NORMAL, label: "Retail", operatorPeriodId: "current", effectiveTo: civil(KEY) }),
      cycle({ id: "gap", stableKey: "gap", label: "Gap", operatorPeriodId: "current",
        effectiveFrom: civil("2027-01-08"), effectiveTo: civil("2027-01-08") }),
      cycle({ id: "orphan", stableKey: "orphan", label: "Orphan", operatorPeriodId: "current", version: 2 }),
    ];
    const { tx, details } = witness(rows);
    const result = await loadAuthorizedCalendarRhythmForDates(tx, scope("CONTRACTED"), [KEY, "2027-01-09"]);
    assert.deepEqual(details.map((where) => where.OR), [[{ id: { in: ["ok"] } }]]);
    assert.deepEqual(result.get(KEY)?.map((row) => row.id), ["ok"]);
    assert.deepEqual(result.get("2027-01-09"), []);
  });

  it("limits legacy stamp detail reads to the requested dates on both sides of a gap", async () => {
    const dates = [KEY, "2027-01-09"];
    const { tx, details } = witness([]);
    await loadAuthorizedCalendarRhythmForDates(tx, scope("FACILITY_OPERATED", false), dates);
    assert.deepEqual(details.map((where) => where.OR), [[{
      AND: [
        { OR: [{ operatorPeriodId: null }] },
        { OR: dates.map((date) => ({
          effectiveFrom: { lte: civil(date) },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: civil(date) } }],
        })) },
      ],
    }]]);
  });
});

describe("batch failure boundaries", () => {
  for (const [label, error, status] of [
    ["access loss", new PreviewAccessError("FORBIDDEN"), "denied"],
    ["lock timeout", Object.assign(new Error("private"), { code: "55P03" }), "unavailable"],
    ["driver error", Object.assign(new Error("private"), { code: "P2010" }), "unavailable"],
  ] as const) {
    it(`stops on ${label} before the next read`, async () => {
      const { tx, store } = createStore();
      let attempts = 0;
      Object.assign(tx, { $executeRaw: async () => 0 });
      Object.assign(tx.departmentCalendarDecision, { groupBy: async () => { attempts++; throw error; } });
      const result = await loadManagerCalendar(session(), DEPARTMENT, { date: "2027-01-08" }, dbFor(tx), BEFORE_MIDNIGHT);
      assert.equal(attempts, 1);
      assert.deepEqual(result, { status });
      assert.deepEqual(store.calls, ["observance", "observance"]);
    });
  }

  it("cannot silently restore an older edition if the latest detail is absent", async () => {
    const { tx } = createStore({ decisions: [decision(), decision("REVIEW_REQUIRED", 2)] });
    Object.assign(tx, { $executeRaw: async () => 0 });
    let pairs: unknown;
    Object.assign(tx.departmentCalendarDecision, { findMany: async ({ where }: { where: { OR: unknown } }) => {
      pairs = where.OR;
      return [];
    } });
    const result = await loadManagerCalendar(session(), DEPARTMENT, { date: "2027-01-08" }, dbFor(tx), BEFORE_MIDNIGHT);
    assert.deepEqual(pairs, [{ serviceDate: civil(KEY), number: 2 }]);
    assert.equal(result.status, "display");
    if (result.status === "display") {
      assert.equal(result.snapshot.summaries?.[KEY]?.status, "unavailable");
      assert.equal(result.snapshot.summaries?.["2027-01-09"]?.status, "ready");
    }
  });
});

describe("internal Run Calendar", () => {
  const midnight = new Date("2027-01-07T05:00:00Z");

  async function withFlag<T>(value: string, read: () => Promise<T>) {
    const before = process.env.VSSYL_MANAGER_CALENDAR_ENABLED;
    process.env.VSSYL_MANAGER_CALENDAR_ENABLED = value;
    try {
      return await read();
    } finally {
      if (before === undefined) delete process.env.VSSYL_MANAGER_CALENDAR_ENABLED;
      else process.env.VSSYL_MANAGER_CALENDAR_ENABLED = before;
    }
  }

  function fixture(options: Parameters<typeof createStore>[0] = {}) {
    const { tx, store } = createStore(options);
    Object.assign(tx, { $executeRaw: async (query: TemplateStringsArray) => {
      assert.equal(query.join(""), "SET TRANSACTION READ ONLY");
      store.calls.push("read-only");
      return 0;
    } });
    return { tx, db: dbFor(tx), calls: store.calls };
  }

  it("starts at facility today across midnight and excludes past neighbor reads", () => withFlag("true", async () => {
    const { db, calls } = fixture({
      observances: [{ date: KEY, label: "Orchard Day" }, { date: "2027-01-06", label: "Yesterday" }],
    });
    const before = await loadRunCalendar(session(), DEPARTMENT, {}, db, BEFORE_MIDNIGHT);
    assert.equal(before.status, "display");
    if (before.status !== "display") return;
    assert.equal(before.selection.date, "2027-01-06");
    assert.equal(before.snapshot.today, "2027-01-06");
    assert.deepEqual(before.snapshot.summaries?.[KEY]?.observances, ["Orchard Day"]);
    assert.equal(calls[0], "read-only");
    const today = await loadRunCalendar(session(), DEPARTMENT, { place: "SPACE:counter" }, db, midnight);
    assert.equal(today.status, "display");
    if (today.status !== "display") return;
    assert.equal(today.selection.date, KEY);
    assert.equal(today.snapshot.today, KEY);
    assert.equal(today.selection.view, "Week");
    assert.deepEqual(Object.keys(today.snapshot.summaries ?? {}).sort(), ["2027-01-08", "2027-01-09", "2027-01-10"]);
    const day = today.snapshot.days[KEY];
    assert.equal(day?.status, "ready");
    if (day?.status !== "ready") return;
    assert.deepEqual(day.observances, ["Orchard Day"]);
    assert.ok(day.rows.some(r => r.title === "Holiday retail" && r.state === "approved"));
    assert.equal(day.plan?.state, "approved");
    assert.ok(day.plan?.usual.hours && day.plan.alternative.hours);
    assert.doesNotMatch(JSON.stringify(today.snapshot), /Yesterday|boardFingerprint|actorUserId|runUsual/);
    assert.equal(calls.filter(name => name === "history").length, 2);
    const next = await loadRunCalendar(session(), DEPARTMENT, { date: "2027-01-08" }, db, midnight);
    assert.equal(next.status, "display");
    if (next.status === "display") {
      assert.equal(next.snapshot.today, KEY);
      assert.deepEqual(next.snapshot.summaries?.[KEY]?.observances, ["Orchard Day"]);
    }
  }));

  it("keeps the Build default and rejects past reads and URL-based changes of surface", () => withFlag("true", async () => {
    const { db, calls } = fixture();
    for (const query of [{ date: "2027-01-06" }, { date: "2027-02-29" }, { surface: "run" }]) {
      assert.deepEqual(await loadRunCalendar(session(), DEPARTMENT, query, db, midnight), { status: "invalid" });
    }
    for (const query of [{ date: KEY }, { date: KEY, surface: "run" }, { mode: "run" }]) {
      assert.deepEqual(await loadManagerCalendar(session(), DEPARTMENT, query, db, midnight), { status: "invalid" });
    }
    assert.ok(calls.every(name => name === "read-only"));
    const build = await loadManagerCalendar(session(), DEPARTMENT, {}, db, midnight);
    assert.equal(build.status, "display");
    if (build.status === "display") {
      assert.equal(build.snapshot.today, KEY);
      assert.equal(build.selection.date, "2027-01-08");
      assert.equal(build.snapshot.summaries?.[KEY], undefined);
    }
  }));

  it("fails closed on disabled flag, partner, PIN, revoked manager, and out-of-scope location", async () => {
    const { tx, db, calls } = fixture();
    const denied = { status: "denied" };
    for (const value of ["", "TRUE", "false"]) {
      await withFlag(value, async () => {
        assert.deepEqual(await loadRunCalendar(session(), DEPARTMENT, {}, db, midnight), denied);
        await assert.rejects(authorizeRunCalendar(tx, session(), DEPARTMENT, KEY, midnight), PreviewAccessError);
      });
    }
    assert.equal(calls.length, 0);
    await withFlag("true", async () => {
      await assert.rejects(authorizeRunCalendar(tx, partnerSession(), DEPARTMENT, KEY, midnight), PreviewAccessError);
      assert.deepEqual(await loadRunCalendar(session({ authMethod: "QUICK_PIN" }), DEPARTMENT, {}, db, midnight), denied);
      const revoked = fixture({ denyUser: true });
      assert.deepEqual(await loadRunCalendar(session(), DEPARTMENT, {}, revoked.db, midnight), denied);
      assert.deepEqual(revoked.calls, ["read-only"]);
      assert.deepEqual(await loadRunCalendar(session(), DEPARTMENT, { place: "SPACE:hidden" }, db, midnight), { status: "invalid" });
      assert.equal(calls.some(name => name.includes("decision") || name === "history"), false);
    });
  });

  it("retains verified hours when Coverage fails and withholds dates after handover", () => withFlag("true", async () => {
    const { db } = fixture({
      historyDown: true,
      operators: [{ id: "next", organizationId: "successor", effectiveFrom: civil("2027-01-09"), effectiveTo: null }],
      observances: [{ date: "2027-01-09", label: "Hidden context" }],
    });
    const result = await loadRunCalendar(session(), DEPARTMENT, { place: "SPACE:counter" }, db, midnight);
    assert.equal(result.status, "display");
    if (result.status !== "display") return;
    const day = result.snapshot.days[KEY];
    assert.equal(day?.status, "ready");
    if (day?.status === "ready") {
      assert.equal(day.coverage, "unavailable");
      assert.ok(day.rows.some(row => row.title === "Holiday retail" && row.clock === "11 AM"));
    }
    assert.equal(result.snapshot.summaries?.["2027-01-09"]?.status, "unavailable");
    assert.doesNotMatch(JSON.stringify(result), /Hidden context|successor|staffing/);
    assert.deepEqual(await loadRunCalendar(session(), DEPARTMENT, { date: "2027-01-09" }, db, midnight), { status: "unavailable" });
  }));

  const requestId = "12345678-1234-4000-8000-123456789abc";
  const meeting = { kind: "meeting", title: "Service review", date: KEY, start: "09:00", end: "09:15",
    location: "Conference room", organizer: "Food and Nutrition", repeat: "weekly" };
  const create = { action: "create", requestId, values: meeting };
  const selection = { date: KEY, view: "Week" as const, placeId: null };

  function calendarStore(options: Parameters<typeof createStore>[0] = {}, paused = false) {
    const { tx, store } = createStore(options);
    const transactions: string[] = [];
    const facility = tx.facility.findUnique.bind(tx.facility);
    Object.assign(tx.facility, { findUnique: async () => ({
      ...await facility({ where: { id: FACILITY } }), operationsSuspendedAt: paused ? midnight : null,
    }) });
    Object.assign(tx, { $executeRaw: async (query: TemplateStringsArray) => {
      assert.equal(query.join(""), "SET TRANSACTION READ ONLY");
      store.calls.push("read-only");
      return 0;
    } });
    const db = { $transaction: async (fn: (client: Prisma.TransactionClient) => Promise<unknown>,
      opts: { isolationLevel: string }) => { transactions.push(opts.isolationLevel); return fn(tx); } } as unknown as PrismaClient;
    return { tx, db, transactions, calls: store.calls };
  }

  it("never opens Calendar storage with a disabled flag or accepts injected ownership", async () => {
    const { db, transactions } = calendarStore();
    await withFlag("TRUE", async () => {
      assert.equal((await readCalendarEntries(session(), DEPARTMENT, selection, db, midnight)).status, "denied");
      assert.equal((await saveCalendarChange(session(), DEPARTMENT, create, db, midnight)).status, "denied");
    });
    await withFlag("true", async () => {
      for (const input of [{ ...create, ownerId: "foreign" }, { ...create, requestId: "" },
        { ...create, values: { ...meeting, facilityId: "foreign" } }]) {
        assert.equal((await saveCalendarChange(session(), DEPARTMENT, input, db, midnight)).status, "invalid");
      }
    });
    assert.equal(transactions.length, 0);
  });

  it("does not insert a partial series across an operator boundary, impersonate, or write while paused", () =>
    withFlag("true", async () => {
      const changed = calendarStore({
        operators: [{ id: "next", organizationId: "successor", effectiveFrom: civil("2027-01-25"), effectiveTo: null }],
      });
      const denied = await saveCalendarChange(session(), DEPARTMENT, create, changed.db, midnight);
      assert.equal(denied.status, "denied");
      assert.deepEqual(changed.transactions, ["Serializable"]);
      const spoofed = { ...create, values: { ...meeting, organizer: "Another department" } };
      assert.equal((await saveCalendarChange(session(), DEPARTMENT, spoofed, calendarStore().db, midnight)).status, "invalid");
      const paused = calendarStore({}, true);
      assert.equal((await saveCalendarChange(session(), DEPARTMENT, create, paused.db, midnight)).status, "denied");
    }));

  it("stamps four authorized dates in one write and refuses a changed retry", () => withFlag("true", async () => {
    const { db, transactions, tx } = calendarStore();
    const inserts: Array<{ values: typeof meeting; serviceDate: Date; ownerId: string; seriesId: string }> = [];
    Object.assign(tx, { runCalendarEntry: {
      count: async () => inserts.length,
      findMany: async () => inserts,
      createMany: async ({ data }: { data: typeof inserts }) => { inserts.push(...data); return { count: data.length }; },
    } });
    assert.equal((await saveCalendarChange(session(), DEPARTMENT, create, db, midnight)).status, "saved");
    assert.equal((await saveCalendarChange(session(), DEPARTMENT, create, db, midnight)).status, "saved");
    const changed = { ...create, values: { ...meeting, title: "Changed" } };
    assert.equal((await saveCalendarChange(session(), DEPARTMENT, changed, db, midnight)).status, "conflict");
    assert.deepEqual(transactions, ["Serializable", "Serializable", "Serializable"]);
    assert.deepEqual(inserts.map(r => r.values.date), [KEY, "2027-01-14", "2027-01-21", "2027-01-28"]);
    for (const row of inserts) {
      assert.equal(row.ownerId, session().uid);
      assert.equal(row.seriesId, requestId);
      assert.deepEqual(row.serviceDate, civil(row.values.date));
    }
  }));

  it("keeps missing tables unavailable and excludes free-text entries from location results", () =>
    withFlag("true", async () => {
      const { tx, db, transactions } = calendarStore();
      assert.deepEqual(await readCalendarEntries(session(), DEPARTMENT, selection, db, midnight), { status: "unavailable" });
      Object.assign(tx, { runCalendarTemplate: { findMany: async () => [] } });
      const place = { ...selection, placeId: "SPACE:counter" };
      assert.deepEqual(await readCalendarEntries(session(), DEPARTMENT, place, db, midnight),
        { status: "ready", entries: [], templates: [] });
      assert.deepEqual(transactions, ["RepeatableRead", "RepeatableRead"]);
    }));
});
