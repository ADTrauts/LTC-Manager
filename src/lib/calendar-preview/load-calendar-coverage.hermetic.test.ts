import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";

import type { Prisma } from "@prisma/client";
import { EmployeeStatus } from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { CANONICAL_CYCLE_LOCATION_MODES } from "@/lib/operational-cycles/effective-cycle-spaces";

import { PreviewAccessError } from "./authority";
import { loadCalendarCoverageForManager, loadCalendarDayForManager } from "./load-calendar-day";

const KEY = "2027-01-07";
const BEFORE_MIDNIGHT = new Date("2027-01-07T04:59:59.000Z");
const FACILITY_MIDNIGHT = new Date("2027-01-07T05:00:00.000Z");
const MARKER = "private-do-not-project";
const FACILITY = "facility-a";
const DEPARTMENT = "dietary-a";
const PRIMARY = "normal-r1-cook";
const ALT = "short-r2-cook";
const NORMAL = "retail-normal";
const SHORT = "retail-short";

type CycleRow = {
  id: string;
  stableKey: string;
  version: number;
  label: string;
  description: null;
  cycleType: "SERVICE" | "CUSTOM";
  nodeKind: "PERIOD" | "KEY_TIME";
  parentStableKey: string | null;
  displaySequence: number;
  startLocal: string | null;
  endLocal: string | null;
  overnight: boolean;
  applicableDaysOfWeek: number[];
  effectiveFrom: Date;
  effectiveTo: Date | null;
  mealType: null;
  locationMode: "EXPLICIT_UNITS" | "ALL_DEPARTMENT_UNITS";
  locationInheritFromParent: boolean;
  expectedMilestones: string[];
  status: "PUBLISHED" | "RETIRED" | "DRAFT";
  occurrenceTracking: "NONE" | "REQUIRED";
  keyPointGrain: "LOCATION";
  facilityId: string;
  departmentId: string;
  operatorPeriodId: string | null;
  createdAt: Date;
  publishedAt: Date;
  locations: { unitId: string | null; spaceId: string | null }[];
  milestoneTimes: { unitId: string; milestone: string; configuredTime: string }[];
  keyTimeGroups: {
    id: string;
    dueLocal: string;
    displaySequence: number;
    rooms: { spaceId: string }[];
  }[];
};

type PlaceUnit = {
  id: string;
  name: string;
  hierarchyRole: "NEIGHBORHOOD" | "FLOOR" | null;
  parentUnitId: string | null;
};

type PlaceSpace = { id: string; name: string; unitId: string | null };

type CoverageItem = {
  id: string;
  roleKey: string;
  roleLabel: string;
  requiredCount: number;
  unitId: string | null;
  spaceId: string | null;
  applicableOperationalCycleStableKeys: string[];
  startsAtLocal: string | null;
  endsAtLocal: string | null;
};

type CoverageTemplate = {
  id: string;
  stableKey: string;
  version: number;
  status: "PUBLISHED" | "DRAFT" | "RETIRED";
  isActive: boolean;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  createdAt: Date;
  publishedAt: Date | null;
  items: CoverageItem[];
};

type Decision = {
  id: string;
  number: number;
  action: string;
  facilityId: string;
  departmentId: string;
  serviceDate: Date;
  operatorPeriodId: string | null;
  snapshot: Record<string, unknown>;
  reason: string;
  actorUserId: string;
  boardFingerprint: string;
};

type OperatorPeriod = {
  id: string;
  departmentId: string;
  organizationId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  organization: {
    id: string;
    name: string;
    displayName: string | null;
    legalName: string | null;
    organizationType: string | null;
    isActive: boolean;
  };
};

type HistoryQuery = {
  where: { facilityId?: string; departmentId?: string };
  select?: Record<string, unknown>;
  include?: unknown;
};

type DetailQuery = {
  where: {
    id?: { in: string[] };
    facilityId?: string;
    departmentId?: string;
    status?: string;
    isActive?: boolean;
  };
  select?: {
    items?: {
      where?: {
        OR?: Array<{ spaceId?: { in: string[] } | null; unitId?: { in: string[] } }>;
      };
      select?: Record<string, unknown>;
    };
    _count?: { select?: { items?: { where?: unknown } } };
  } & Record<string, unknown>;
  include?: unknown;
};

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
): CoverageItem {
  return {
    id,
    roleKey,
    roleLabel: roleKey === "COOK" ? "Cook" : roleKey,
    requiredCount,
    spaceId,
    unitId,
    applicableOperationalCycleStableKeys: keys,
    startsAtLocal: null,
    endsAtLocal: null,
  };
}

function template(id: string, items: CoverageItem[], props: Partial<CoverageTemplate> = {}): CoverageTemplate {
  return {
    id,
    stableKey: id,
    version: 1,
    status: "PUBLISHED",
    isActive: true,
    effectiveFrom: civil("2026-11-01"),
    effectiveTo: null,
    createdAt: civil("2026-10-01"),
    publishedAt: civil("2026-10-02"),
    items,
    ...props,
  };
}

function side(alternative: boolean) {
  const stableKey = alternative ? SHORT : NORMAL;
  const id = alternative ? "short-r2" : "normal-r1";
  const startLocal = alternative ? "11:00" : "10:00";
  const endLocal = alternative ? "13:00" : "14:00";
  const label = alternative ? "Holiday retail" : "Retail";
  const startsAt = KEY + (alternative ? "T16:00:00.000Z" : "T15:00:00.000Z");
  const endsAt = KEY + (alternative ? "T18:00:00.000Z" : "T19:00:00.000Z");
  return {
    periods: [
      {
        id,
        stableKey,
        version: alternative ? 2 : 1,
        label,
        parentStableKey: null,
        startLocal,
        endLocal,
        overnight: false,
        startsAt,
        endsAt,
      },
    ],
    coverage: [
      {
        sourceItemId: `${id}-cook`,
        templateId: "coverage-1",
        templateStableKey: "coverage",
        templateVersion: 1,
        roleKey: "COOK",
        roleLabel: "Cook",
        requiredCount: alternative ? 1 : 2,
        cycleStableKey: stableKey,
        cycleLabel: label,
        unitId: "retail",
        spaceId: "counter",
        startsAt,
        endsAt,
        startLocal,
        endLocal,
      },
    ],
    keyTimes: [],
  };
}

function decision(action = "ACTIVATE", number = 1, overrides: Partial<Decision> = {}): Decision {
  return {
    id: `decision-${number}`,
    number,
    action,
    facilityId: FACILITY,
    departmentId: DEPARTMENT,
    serviceDate: civil(KEY),
    operatorPeriodId: null,
    reason: `${MARKER}-reason`,
    actorUserId: `${MARKER}-actor`,
    boardFingerprint: "b".repeat(64),
    snapshot: {
      placeKey: "SPACE:counter",
      place: { id: "counter", kind: "SPACE", unitId: "retail", label: "Retail counter" },
      responsibleSpaceIds: ["counter"],
      ordinaryPeriodId: "normal-r1",
      alternativePeriodId: "short-r2",
      ordinaryStableKey: NORMAL,
      alternativeStableKey: SHORT,
      timezone: "America/New_York",
      operatorOrganizationId: "home",
      basis: "a".repeat(64),
      observance: `${MARKER}-observance`,
      ordinary: side(false),
      alternative: side(true),
    },
    ...overrides,
  };
}

function cycle(overrides: Partial<CycleRow> & Pick<CycleRow, "id" | "stableKey" | "label">): CycleRow {
  return {
    version: 1,
    description: null,
    cycleType: "SERVICE",
    nodeKind: "PERIOD",
    parentStableKey: null,
    displaySequence: 1,
    startLocal: "10:00",
    endLocal: "14:00",
    overnight: false,
    applicableDaysOfWeek: [4],
    effectiveFrom: civil("2026-03-01"),
    effectiveTo: null,
    mealType: null,
    locationMode: "EXPLICIT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: [],
    status: "PUBLISHED",
    occurrenceTracking: "NONE",
    keyPointGrain: "LOCATION",
    facilityId: FACILITY,
    departmentId: DEPARTMENT,
    operatorPeriodId: null,
    createdAt: civil("2026-02-01"),
    publishedAt: civil("2026-02-02"),
    locations: [{ unitId: "retail", spaceId: null }],
    milestoneTimes: [],
    keyTimeGroups: [],
    ...overrides,
  };
}

function ordinaryRows(): CycleRow[] {
  return [
    cycle({ id: "normal-r1", stableKey: NORMAL, label: "Retail", displaySequence: 1 }),
    cycle({
      id: "short-r2",
      stableKey: SHORT,
      label: "Holiday retail",
      version: 2,
      startLocal: "11:00",
      endLocal: "13:00",
      applicableDaysOfWeek: [6],
      displaySequence: 2,
      locations: [{ unitId: null, spaceId: "counter" }],
    }),
    cycle({
      id: "resident-r1",
      stableKey: "resident",
      label: "Resident lunch",
      startLocal: "12:00",
      endLocal: "13:00",
      displaySequence: 3,
      locations: [{ unitId: null, spaceId: "resident" }],
    }),
    cycle({
      id: "cooler-r1",
      stableKey: "cooler",
      label: "Cooler check",
      nodeKind: "KEY_TIME",
      cycleType: "CUSTOM",
      startLocal: null,
      endLocal: null,
      displaySequence: 4,
      occurrenceTracking: "REQUIRED",
      locations: [],
      keyTimeGroups: [{ id: "group", dueLocal: "12:40", displaySequence: 1, rooms: [{ spaceId: "counter" }] }],
    }),
  ];
}

function defaultUnits(): PlaceUnit[] {
  return [
    { id: "retail", name: "Retail", hierarchyRole: "NEIGHBORHOOD", parentUnitId: null },
    { id: "meals", name: "Meals", hierarchyRole: "NEIGHBORHOOD", parentUnitId: null },
  ];
}

function defaultSpaces(): PlaceSpace[] {
  return [
    { id: "counter", name: "Retail counter", unitId: "retail" },
    { id: "cafe", name: "Cafe", unitId: "retail" },
    { id: "resident", name: "Resident dining", unitId: "meals" },
  ];
}

function defaultCoverage(): CoverageTemplate[] {
  return [
    template(
      "coverage-1",
      [
        item(PRIMARY, "COOK", 2, "counter", null, [NORMAL]),
        item(ALT, "COOK", 1, "counter", null, [SHORT]),
        item("cafe-coffee", "BARISTA", 1, "cafe", null, [NORMAL]),
        item("resident-meal", "MEAL", 2, "resident", null, ["resident"]),
      ],
      { stableKey: "coverage" },
    ),
    template("independent", [item("runner", "RUNNER", 1, null, "retail")]),
  ];
}

class SimulatedCoverageOutage extends Error {}

function createStore(
  context: TestContext,
  options: {
    decisions?: Decision[];
    rows?: CycleRow[];
    units?: PlaceUnit[];
    spaces?: PlaceSpace[];
    periods?: OperatorPeriod[];
    coverage?: CoverageTemplate[];
    denyUser?: boolean;
    decisionDown?: boolean;
    rhythmDown?: boolean;
    historyDown?: boolean;
    itemsDown?: boolean;
    missingDecisionStore?: boolean;
    employeeCreatedAt?: Date;
    changeDetails?: (rows: Array<Record<string, unknown>>) => Array<Record<string, unknown>>;
  } = {},
) {
  const calls: string[] = [];
  const requestedIds: string[] = [];
  const historyQueries: HistoryQuery[] = [];
  const detailQueries: DetailQuery[] = [];
  const store = {
    calls,
    requestedIds,
    historyQueries,
    detailQueries,
    decisions: options.decisions ?? [decision()],
    rows: options.rows ?? ordinaryRows(),
    units: options.units ?? defaultUnits(),
    spaces: options.spaces ?? defaultSpaces(),
    periods: options.periods ?? [],
    coverage: options.coverage ?? defaultCoverage(),
    denyUser: options.denyUser ?? false,
    decisionDown: options.decisionDown ?? false,
    rhythmDown: options.rhythmDown ?? false,
    historyDown: options.historyDown ?? false,
    itemsDown: options.itemsDown ?? false,
    employeeCreatedAt: options.employeeCreatedAt ?? civil("2026-01-01"),
    changeDetails: options.changeDetails,
  };

  const mark = (name: string) => {
    calls.push(name);
  };

  const tx = {
    department: {
      findMany: async () => {
        mark("department");
        return [
          {
            id: DEPARTMENT,
            key: "DIETARY",
            name: "Food and Nutrition",
            isActive: true,
            showInEmployeeApp: true,
            sortOrder: 1,
            trialInstalledAt: null,
            headEmployeeId: "employee-a",
          },
        ];
      },
    },
    facilityDepartmentEntitlement: {
      findMany: async () => [],
    },
    facilityBilling: {
      findUnique: async () => null,
    },
    facility: {
      findUnique: async () => ({
        id: FACILITY,
        organizationId: "home",
        timezone: "America/New_York",
        onboardingCompletedAt: civil("2026-01-01"),
      }),
    },
    departmentOperatorRelationship: {
      findMany: async () => structuredClone(store.periods),
    },
    employee: {
      findFirst: async () => ({
        id: "employee-a",
        roleType: "MANAGER",
        status: EmployeeStatus.ACTIVE,
        operatorPeriodId: null,
        createdAt: store.employeeCreatedAt,
        primaryDepartmentId: DEPARTMENT,
        employeeDepartments: [{ departmentId: DEPARTMENT }],
      }),
    },
    user: {
      findUnique: async () => ({ isActive: !store.denyUser }),
    },
    userFacilityAccess: {
      findFirst: async () => ({
        id: "access-a",
        facilityId: FACILITY,
        rolePeriods: [{ id: "role-a", roleKey: "MANAGER", startsAt: civil("2026-01-01"), endsAt: null }],
      }),
    },
    role: {
      findFirst: async () => ({ id: "role-manager" }),
    },
    unit: {
      findMany: async () => structuredClone(store.units),
    },
    unitSpace: {
      findMany: async () => structuredClone(store.spaces),
    },
    facilityDateOccurrence: {
      findMany: async () => [],
    },
    departmentCalendarDecision: options.missingDecisionStore
      ? undefined
      : {
          findFirst: async (query: {
            where: { facilityId: string; departmentId: string; serviceDate: Date };
            orderBy: { number: "desc" };
          }) => {
            mark("decision");
            const observed = structuredClone(query);
            context.after(() => {
              assert.deepEqual(observed.where, {
                facilityId: FACILITY, departmentId: DEPARTMENT, serviceDate: civil(KEY),
              });
              assert.deepEqual(observed.orderBy, { number: "desc" });
            });
            if (store.decisionDown) throw new Error(`Synthetic decision outage ${MARKER}`);
            return (
              structuredClone(
                [...store.decisions]
                  .filter(
                    (row) =>
                      row.facilityId === query.where.facilityId &&
                      row.departmentId === query.where.departmentId &&
                      row.serviceDate.getTime() === query.where.serviceDate.getTime(),
                  )
                  .sort((a, b) => b.number - a.number)[0] ?? null,
              ) ?? null
            );
          },
        },
    departmentOperationalCycle: {
      findMany: async (query: {
        where: Record<string, unknown>;
        select?: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) => {
        const meta = Boolean(query.select);
        mark(meta ? "lineage" : "rhythm");
        if (!meta && store.rhythmDown) throw new Error(`Synthetic rhythm outage ${MARKER}`);
        const day = civil(KEY);
        const where = query.where as {
          facilityId?: string;
          departmentId?: string;
          locationMode?: { in: string[] };
          effectiveFrom?: { lte: Date };
          AND?: Array<Record<string, unknown>>;
        };
        const selected = store.rows.filter((row) => {
          if (row.facilityId !== FACILITY || row.departmentId !== DEPARTMENT) return false;
          if (meta) return true;
          if (where.locationMode && !where.locationMode.in.includes(row.locationMode)) return false;
          if (where.effectiveFrom?.lte && row.effectiveFrom.getTime() > where.effectiveFrom.lte.getTime()) {
            return false;
          }
          if (row.effectiveTo && row.effectiveTo.getTime() < day.getTime()) return false;
          if (row.status !== "PUBLISHED" && !(row.status === "RETIRED" && row.effectiveTo)) return false;
          const ownership = where.AND?.[2] as
            | { id?: { in: string[] }; OR?: Array<{ operatorPeriodId: null | { in: string[] } }> }
            | undefined;
          if (ownership?.id) return ownership.id.in.includes(row.id);
          if (ownership?.OR) {
            return ownership.OR.some((clause) =>
              clause.operatorPeriodId === null
                ? row.operatorPeriodId === null
                : Boolean(
                    clause.operatorPeriodId &&
                      "in" in clause.operatorPeriodId &&
                      row.operatorPeriodId &&
                      clause.operatorPeriodId.in.includes(row.operatorPeriodId),
                  ),
            );
          }
          return CANONICAL_CYCLE_LOCATION_MODES.includes(row.locationMode);
        });
        return structuredClone(selected);
      },
    },
    operationalAssignmentTemplate: {
      findMany: async (query: HistoryQuery | DetailQuery) => {
        const details = Boolean((query as DetailQuery).select?.items);
        mark(details ? "items" : "history");
        assert.equal(query.where.facilityId, FACILITY);
        assert.equal(query.where.departmentId, DEPARTMENT);
        assert.equal(query.include, undefined);
        if (!details) {
          const historyQuery = query as HistoryQuery;
          historyQueries.push(structuredClone(historyQuery));
          assert.deepEqual(Object.keys(historyQuery.where).sort(), ["departmentId", "facilityId"]);
          assert.deepEqual(Object.keys(historyQuery.select ?? {}).sort(), [
            "createdAt",
            "effectiveFrom",
            "effectiveTo",
            "id",
            "isActive",
            "publishedAt",
            "stableKey",
            "status",
            "version",
          ]);
          if (store.historyDown) throw new SimulatedCoverageOutage(`Synthetic history outage ${MARKER} SQL`);
          return structuredClone(
            store.coverage.map((row) => ({
              id: row.id,
              stableKey: row.stableKey,
              version: row.version,
              status: row.status,
              isActive: row.isActive,
              effectiveFrom: row.effectiveFrom,
              effectiveTo: row.effectiveTo,
              createdAt: row.createdAt,
              publishedAt: row.publishedAt,
            })),
          );
        }
        const detailQuery = query as DetailQuery;
        detailQueries.push(structuredClone(detailQuery));
        assert.equal(detailQuery.where.status, "PUBLISHED");
        assert.equal(detailQuery.where.isActive, true);
        const ids = detailQuery.where.id?.in ?? [];
        assert.ok(ids.length > 0);
        requestedIds.push(...ids);
        const itemWhere = detailQuery.select?.items?.where;
        assert.deepEqual(detailQuery.select?._count?.select?.items?.where, itemWhere);
        const rooms = itemWhere?.OR?.find((clause) => clause.spaceId && typeof clause.spaceId === "object")
          ?.spaceId as { in: string[] } | undefined;
        const units = itemWhere?.OR?.find((clause) => clause.spaceId === null)?.unitId;
        assert.ok(rooms?.in);
        assert.ok(units?.in);
        if (store.itemsDown) throw new SimulatedCoverageOutage(`Synthetic details outage ${MARKER} P2021`);
        const rows = store.coverage
          .filter((row) => ids.includes(row.id))
          .map((row) => {
            const items = row.items.filter((entry) =>
              entry.spaceId !== null ? rooms.in.includes(entry.spaceId) : Boolean(entry.unitId && units.in.includes(entry.unitId)),
            );
            return {
              id: row.id,
              stableKey: row.stableKey,
              version: row.version,
              status: row.status,
              isActive: row.isActive,
              effectiveFrom: row.effectiveFrom,
              effectiveTo: row.effectiveTo,
              items: structuredClone(items),
              _count: { items: items.length },
            };
          });
        return store.changeDetails ? store.changeDetails(rows) : rows;
      },
    },
  };

  // The production reader intentionally masks storage errors. A broken mock or
  // query assertion must still fail the test, even when it expects a refusal.
  const queryCoverage = tx.operationalAssignmentTemplate.findMany;
  tx.operationalAssignmentTemplate.findMany = async (query) => {
    try {
      return await queryCoverage(query);
    } catch (error) {
      if (!(error instanceof SimulatedCoverageOutage)) {
        context.after(() => { throw error; });
      }
      throw error;
    }
  };

  return { store, tx: tx as unknown as Prisma.TransactionClient };
}

function count(store: { calls: string[] }, name: string) {
  return store.calls.filter((call) => call === name).length;
}

async function loadCoverage(
  tx: Prisma.TransactionClient,
  overrides: {
    session?: FacilitySession;
    departmentId?: string;
    date?: string;
    asOf?: Date;
  } = {},
) {
  return loadCalendarCoverageForManager(
    tx,
    overrides.session ?? session(),
    overrides.departmentId ?? DEPARTMENT,
    overrides.date ?? KEY,
    overrides.asOf ?? new Date(BEFORE_MIDNIGHT),
  );
}

function need(
  result: Awaited<ReturnType<typeof loadCalendarCoverageForManager>>,
  sourceItemId: string,
) {
  const rows = result.needs.filter((row) => row.sourceItemId === sourceItemId);
  assert.equal(rows.length, 1, sourceItemId);
  return rows[0]!;
}

function absent(result: Awaited<ReturnType<typeof loadCalendarCoverageForManager>>, sourceItemId: string) {
  assert.equal(
    result.needs.some((row) => row.sourceItemId === sourceItemId),
    false,
    sourceItemId,
  );
}

function assertSecretFree(value: unknown, options: { error?: boolean } = {}) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  assert.doesNotMatch(
    serialized,
    /private-do-not-project|boardFingerprint|actorUserId|operatorOrganizationId|a{64}|b{64}|P2021|SQL/,
  );
  if (options.error) assert.doesNotMatch(serialized, /coverage-1|old-private|old-secret/);
}

function assertForecastShape(result: Awaited<ReturnType<typeof loadCalendarCoverageForManager>>) {
  assert.deepEqual(Object.keys(result).sort(), ["needs", "reviewRequired"]);
  assert.equal(typeof result.reviewRequired, "boolean");
  assertSecretFree(result);
}

function assertOrdinaryThursday(result: Awaited<ReturnType<typeof loadCalendarCoverageForManager>>) {
  assertForecastShape(result);
  const cook = need(result, PRIMARY);
  assert.equal(cook.requiredCount, 2);
  assert.equal(cook.roleKey, "COOK");
  assert.equal(cook.startLocal, "10:00");
  assert.equal(cook.endLocal, "14:00");
  assert.equal(cook.spaceId, "counter");
  absent(result, ALT);
  const cafe = need(result, "cafe-coffee");
  assert.equal(cafe.requiredCount, 1);
  assert.equal(cafe.roleKey, "BARISTA");
  assert.equal(cafe.startLocal, "10:00");
  assert.equal(cafe.endLocal, "14:00");
  const meal = need(result, "resident-meal");
  assert.equal(meal.requiredCount, 2);
  assert.equal(meal.startLocal, "12:00");
  assert.equal(meal.endLocal, "13:00");
  const runner = need(result, "runner");
  assert.equal(runner.requiredCount, 1);
  assert.equal(runner.startsAt, null);
  assert.equal(runner.endsAt, null);
  assert.equal(result.needs.length, 4);
  assert.equal(result.reviewRequired, false);
}

function assertApprovedThursday(result: Awaited<ReturnType<typeof loadCalendarCoverageForManager>>) {
  assertForecastShape(result);
  const cook = need(result, ALT);
  assert.equal(cook.requiredCount, 1);
  assert.equal(cook.roleKey, "COOK");
  assert.equal(cook.startLocal, "11:00");
  assert.equal(cook.endLocal, "13:00");
  absent(result, PRIMARY);
  assert.equal(need(result, "cafe-coffee").startLocal, "10:00");
  assert.equal(need(result, "resident-meal").requiredCount, 2);
  assert.equal(need(result, "runner").startsAt, null);
  assert.equal(result.needs.length, 4);
}

async function refused(run: () => Promise<unknown>) {
  let error: unknown;
  try {
    await run();
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof Error);
  assertSecretFree(error.message, { error: true });
  return error;
}

function handoverPeriods(): OperatorPeriod[] {
  const organization = (id: string) => ({
    id,
    name: id,
    displayName: null,
    legalName: null,
    organizationType: null,
    isActive: true,
  });
  return [
    {
      id: "previous",
      departmentId: DEPARTMENT,
      organizationId: "vendor",
      effectiveFrom: civil("2025-01-01"),
      effectiveTo: civil("2026-08-31"),
      organization: organization("vendor"),
    },
    {
      id: "operator-home",
      departmentId: DEPARTMENT,
      organizationId: "home",
      effectiveFrom: civil("2026-09-01"),
      effectiveTo: null,
      organization: organization("home"),
    },
  ];
}

function handoverRows(): CycleRow[] {
  const rows: CycleRow[] = ordinaryRows().map((row) => ({
    ...row,
    operatorPeriodId: "operator-home",
    createdAt: row.id === "short-r2" ? civil("2026-09-04") : civil("2026-09-02"),
    publishedAt: row.id === "short-r2" ? civil("2026-09-05") : civil("2026-09-03"),
    effectiveFrom: civil("2026-09-02"),
  }));
  rows.push(
    cycle({
      id: "short-r1",
      stableKey: SHORT,
      label: "Holiday retail",
      version: 1,
      startLocal: "11:00",
      endLocal: "13:00",
      applicableDaysOfWeek: [6],
      status: "RETIRED",
      effectiveFrom: civil("2026-09-02"),
      effectiveTo: civil("2026-09-03"),
      createdAt: civil("2026-09-02"),
      publishedAt: civil("2026-09-03"),
      operatorPeriodId: "operator-home",
      locations: [{ unitId: null, spaceId: "counter" }],
    }),
  );
  return rows;
}

function afterHandover(context: TestContext) {
  const approved = decision();
  approved.operatorPeriodId = "operator-home";
  approved.snapshot.operatorOrganizationId = "home";
  return createStore(context, {
    periods: handoverPeriods(),
    rows: handoverRows(),
    decisions: [approved],
    employeeCreatedAt: civil("2026-09-02"),
  });
}

describe("loadCalendarCoverageForManager", () => {
  it("returns the approved Thursday table and keeps cafe, lunch, runner and review state", async (context) => {
    const approved = createStore(context);
    const approvedResult = await loadCoverage(approved.tx);
    assertApprovedThursday(approvedResult);
    assert.equal(approvedResult.reviewRequired, false);
    assert.deepEqual([...approved.store.requestedIds].sort(), ["coverage-1", "independent"]);
    assert.equal(count(approved.store, "history"), 1);
    assert.equal(count(approved.store, "items"), 1);
    assert.ok(approved.store.calls.indexOf("history") < approved.store.calls.indexOf("items"));

    const ordinary = createStore(context, { decisions: [] });
    assertOrdinaryThursday(await loadCoverage(ordinary.tx));

    const withdrawn = createStore(context, { decisions: [decision(), decision("WITHDRAW", 2)] });
    assertOrdinaryThursday(await loadCoverage(withdrawn.tx));

    const review = createStore(context, { decisions: [decision("REVIEW_REQUIRED")] });
    const reviewResult = await loadCoverage(review.tx);
    assertApprovedThursday(reviewResult);
    assert.equal(reviewResult.reviewRequired, true);
  });

  it("stops a denied manager and the facility midnight cutoff before Coverage reads", async (context) => {
    const denied = createStore(context, { denyUser: true });
    const deniedError = await refused(() => loadCoverage(denied.tx));
    assert.ok(deniedError instanceof PreviewAccessError);
    assert.equal(count(denied.store, "decision"), 0);
    assert.equal(count(denied.store, "rhythm"), 0);
    assert.equal(count(denied.store, "history"), 0);
    assert.equal(count(denied.store, "items"), 0);

    const staff = createStore(context);
    const staffError = await refused(() => loadCoverage(staff.tx, { session: session({ role: "STAFF" }) }));
    assert.ok(staffError instanceof PreviewAccessError);
    assert.equal(count(staff.store, "history"), 0);

    const midnight = createStore(context);
    const midnightError = await refused(() =>
      loadCoverage(midnight.tx, { asOf: new Date(FACILITY_MIDNIGHT) }),
    );
    assert.ok(midnightError instanceof PreviewAccessError);
    assert.equal(count(midnight.store, "decision"), 0);
    assert.equal(count(midnight.store, "history"), 0);
  });

  it("refuses a changed saved count or role key and keeps a wording-only label", async (context) => {
    const ordinaryCount = createStore(context, {
      changeDetails: (rows) => {
        const coverage = rows.find((row) => row.id === "coverage-1") as { items: CoverageItem[] };
        coverage.items[0]!.requiredCount = 9;
        return rows;
      },
    });
    await refused(() => loadCoverage(ordinaryCount.tx));

    const alternativeCount = createStore(context, {
      changeDetails: (rows) => {
        const coverage = rows.find((row) => row.id === "coverage-1") as { items: CoverageItem[] };
        coverage.items[1]!.requiredCount = 8;
        return rows;
      },
    });
    await refused(() => loadCoverage(alternativeCount.tx));

    const roleKey = createStore(context, {
      changeDetails: (rows) => {
        const coverage = rows.find((row) => row.id === "coverage-1") as { items: CoverageItem[] };
        coverage.items[1]!.roleKey = "OTHER";
        return rows;
      },
    });
    await refused(() => loadCoverage(roleKey.tx));

    const outgoing = createStore(context);
    outgoing.store.coverage[0]!.items[0]!.roleKey = "OTHER";
    await refused(() => loadCoverage(outgoing.tx));

    const labeled = createStore(context);
    labeled.store.coverage[0]!.items[1]!.roleLabel = "Retail cook";
    const labeledResult = await loadCoverage(labeled.tx);
    const cook = need(labeledResult, ALT);
    assert.equal(cook.roleKey, "COOK");
    assert.equal(cook.roleLabel, "Retail cook");
    assert.equal(labeledResult.needs.filter((row) => row.sourceItemId === "runner").length, 1);
    assert.equal(need(labeledResult, "runner").cycleStableKey, null);
  });

  it("reads template history before details and keeps lineage private", async (context) => {
    const historyFirst = createStore(context);
    await loadCoverage(historyFirst.tx);
    assert.ok(historyFirst.store.calls.indexOf("history") >= 0);
    assert.ok(historyFirst.store.calls.indexOf("history") < historyFirst.store.calls.indexOf("items"));
    assert.equal(historyFirst.store.historyQueries.length, 1);

    const duplicate = createStore(context);
    duplicate.store.coverage.push({
      ...structuredClone(duplicate.store.coverage[1]!),
      id: "competitor",
      version: 2,
      createdAt: civil("2026-11-02"),
      publishedAt: civil("2026-11-03"),
    });
    await refused(() => loadCoverage(duplicate.tx));
    assert.equal(count(duplicate.store, "history"), 1);
    assert.equal(count(duplicate.store, "items"), 0);

    const missing = createStore(context);
    missing.store.coverage[0]!.version = 2;
    await refused(() => loadCoverage(missing.tx));
    assert.equal(count(missing.store, "items"), 0);

    const superseded = createStore(context);
    const earlier = structuredClone(superseded.store.coverage[1]!);
    earlier.id = "earlier";
    earlier.effectiveTo = civil("2026-10-31");
    superseded.store.coverage[1]!.version = 2;
    superseded.store.coverage[1]!.createdAt = civil("2026-10-03");
    superseded.store.coverage[1]!.publishedAt = civil("2026-10-04");
    superseded.store.coverage.push(earlier);
    const supersededResult = await loadCoverage(superseded.tx);
    assert.equal(need(supersededResult, "runner").templateVersion, 2);
    assert.equal(superseded.store.requestedIds.includes("earlier"), false);

    const hidden = afterHandover(context);
    hidden.store.coverage.push(
      template("old-private", [item("old-secret", MARKER, 25, null, "meals")], {
        createdAt: civil("2026-05-01"),
        publishedAt: civil("2026-06-01"),
      }),
    );
    hidden.store.coverage.push({
      ...structuredClone(hidden.store.coverage.at(-1)!),
      id: "copied",
      version: 2,
      createdAt: civil("2026-11-01"),
      publishedAt: civil("2026-11-02"),
    });
    const hiddenResult = await loadCoverage(hidden.tx);
    assertApprovedThursday(hiddenResult);
    assert.deepEqual([...hidden.store.requestedIds].sort(), ["coverage-1", "independent"]);
    assert.equal(hidden.store.requestedIds.includes("old-private"), false);
    assert.equal(hidden.store.requestedIds.includes("copied"), false);
    assert.equal(
      hiddenResult.needs.some((row) => row.sourceItemId === "old-secret"),
      false,
    );
  });

  it("refuses incomplete current-operator history after handover before reading any staffing details", async (context) => {
    const invalid: Partial<CoverageTemplate>[] = [
      { version: 2 },
      { publishedAt: null },
      { publishedAt: civil("2026-09-22") },
      { publishedAt: civil("2027-01-08") },
    ];
    for (const change of invalid) {
      const { store, tx } = afterHandover(context);
      Object.assign(store.coverage[1]!, change);
      const failure = await refused(() => loadCoverage(tx));
      assert.equal(failure.message, "Calendar Coverage is unavailable and needs review.");
      assert.equal(count(store, "history"), 1);
      assert.equal(count(store, "items"), 0);
    }
  });

  it("rejects a draft predecessor but keeps a later draft out of the published lineage", async (context) => {
    const { store, tx } = afterHandover(context);
    const current = store.coverage[1]!;
    const draft: CoverageTemplate = {
      ...structuredClone(current), id: "draft-runner", version: 2, status: "DRAFT",
      createdAt: civil("2026-11-02"), publishedAt: null,
    };
    store.coverage.push(draft);
    assertApprovedThursday(await loadCoverage(tx));
    assert.ok(!store.requestedIds.includes(draft.id));
    draft.publishedAt = civil("2026-11-03");
    store.coverage.push({
      ...structuredClone(current), id: "runner-v3", version: 3,
      createdAt: civil("2026-11-04"), publishedAt: civil("2026-11-05"),
    });
    current.effectiveTo = civil("2026-11-04");
    await refused(() => loadCoverage(tx));
    assert.equal(count(store, "history"), 2);
    assert.equal(count(store, "items"), 1);
  });

  it("refuses mismatched details, a missing counted item, failed reads and private errors", async (context) => {
    const omitted = createStore(context, {
      changeDetails: (rows) => rows.slice(0, 1),
    });
    await refused(() => loadCoverage(omitted.tx));

    const extra = createStore(context, {
      changeDetails: (rows) => [...rows, { ...structuredClone(rows[1]!), id: "extra" }],
    });
    await refused(() => loadCoverage(extra.tx));

    const mismatched = createStore(context, {
      changeDetails: (rows) => {
        rows[1]!.stableKey = "changed";
        return rows;
      },
    });
    await refused(() => loadCoverage(mismatched.tx));

    const missingRunner = createStore(context, {
      changeDetails: (rows) => {
        const independent = rows.find((row) => row.id === "independent") as {
          items: CoverageItem[];
          _count: { items: number };
        };
        independent.items = [];
        independent._count = { items: 1 };
        return rows;
      },
    });
    await refused(() => loadCoverage(missingRunner.tx));
    assert.equal(count(missingRunner.store, "items"), 1);

    const empty = createStore(context);
    empty.store.coverage[1]!.items = [];
    const emptyResult = await loadCoverage(empty.tx);
    absent(emptyResult, "runner");
    assert.equal(emptyResult.needs.length, 3);

    const historyDown = createStore(context, { historyDown: true });
    const historyError = await refused(() => loadCoverage(historyDown.tx));
    assert.equal(historyError.message, "Calendar Coverage is unavailable and needs review.");
    assert.equal(count(historyDown.store, "items"), 0);

    const itemsDown = createStore(context, { itemsDown: true });
    const itemsError = await refused(() => loadCoverage(itemsDown.tx));
    assert.equal(itemsError.message, "Calendar Coverage is unavailable and needs review.");

    const missingStore = createStore(context, { missingDecisionStore: true });
    const missingError = await refused(() => loadCoverage(missingStore.tx));
    assert.equal(missingError.message, "Calendar Coverage is unavailable and needs review.");
    assert.equal(count(missingStore.store, "history"), 0);
  });

  it("keeps structural parents, sibling rooms and a childless Unit inside authorized scope", async (context) => {
    const structural = createStore(context, {
      units: [
        { id: "retail", name: "Retail", hierarchyRole: "FLOOR", parentUnitId: null },
        { id: "meals", name: "Meals", hierarchyRole: "NEIGHBORHOOD", parentUnitId: null },
      ],
      rows: ordinaryRows().map((row) =>
        row.id === "normal-r1"
          ? {
              ...row,
              locations: [
                { unitId: null, spaceId: "counter" },
                { unitId: null, spaceId: "cafe" },
              ],
            }
          : row.id === "short-r2"
            ? { ...row, locations: [{ unitId: null, spaceId: "counter" }] }
            : row,
      ),
    });
    const structuralResult = await loadCoverage(structural.tx);
    absent(structuralResult, "runner");
    assert.equal(need(structuralResult, ALT).spaceId, "counter");
    assert.equal(need(structuralResult, "cafe-coffee").spaceId, "cafe");
    assert.equal(need(structuralResult, "resident-meal").spaceId, "resident");

    const parentFilter = structural.store.detailQueries[0]!.select?.items?.where?.OR
      ?.find((clause) => clause.spaceId === null)?.unitId?.in;
    assert.ok(parentFilter?.includes("retail"));
    structural.store.coverage[1]!.items.push(item("floor-cross", "PARENT", 1, null, "retail", [NORMAL]));
    await refused(() => loadCoverage(structural.tx));
    assert.equal(count(structural.store, "items"), 2);

    const crossed = createStore(context);
    crossed.store.coverage[1]!.items.push(item("parent", "PARENT", 1, null, "retail", [NORMAL]));
    await refused(() => loadCoverage(crossed.tx));
    assert.equal(count(crossed.store, "items"), 1);

    const childless = createStore(context, {
      units: [...defaultUnits(), { id: "shop", name: "Shop", hierarchyRole: "NEIGHBORHOOD", parentUnitId: null }],
      spaces: [...defaultSpaces(), { id: "cart", name: "Cart", unitId: null }],
    });
    childless.store.coverage[1]!.items.push(
      item("shop-runner", "SHOP", 1, null, "shop"),
      item("cart-aide", "AIDE", 1, "cart", null),
    );
    const childlessResult = await loadCoverage(childless.tx);
    assert.equal(need(childlessResult, ALT).requiredCount, 1);
    assert.equal(need(childlessResult, "shop-runner").unitId, "shop");
    assert.equal(need(childlessResult, "cart-aide").spaceId, "cart");
    assert.equal(need(childlessResult, "cafe-coffee").spaceId, "cafe");
    assert.equal(need(childlessResult, "resident-meal").spaceId, "resident");
    assert.equal(need(childlessResult, "runner").unitId, "retail");
  });

  it("isolates concurrent caller transactions, leaves the day-only reader free of Coverage, and refuses an off-day dependent", async (context) => {
    const approved = createStore(context);
    const ordinary = createStore(context, { decisions: [] });
    const [first, second] = await Promise.all([loadCoverage(approved.tx), loadCoverage(ordinary.tx)]);
    assertApprovedThursday(first);
    assertOrdinaryThursday(second);
    for (const { store } of [approved, ordinary]) {
      for (const stage of ["decision", "rhythm", "history", "items"]) assert.equal(count(store, stage), 1);
    }

    for (const decisions of [[], [decision()], [decision(), decision("WITHDRAW", 2)]]) {
      const day = createStore(context, { decisions, historyDown: true, itemsDown: true });
      const rows = await loadCalendarDayForManager(
        day.tx,
        session(),
        DEPARTMENT,
        KEY,
        new Date(BEFORE_MIDNIGHT),
      );
      assert.equal(count(day.store, "history"), 0);
      assert.equal(count(day.store, "items"), 0);
      assert.equal(rows.find((row) => row.id === "cooler-r1")?.keyTimeGroups[0]?.dueLocal, "12:40");
    }

    const dependent = createStore(context, {
      rows: [
        ...ordinaryRows(),
        cycle({
          id: "other",
          stableKey: "child",
          label: "Other",
          applicableDaysOfWeek: [6],
          parentStableKey: SHORT,
        }),
      ],
    });
    await refused(() => loadCoverage(dependent.tx));
    assert.equal(count(dependent.store, "history"), 0);
    assert.equal(count(dependent.store, "items"), 0);
  });
});
