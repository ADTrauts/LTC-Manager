import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Prisma } from "@prisma/client";
import { EmployeeStatus } from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { CANONICAL_CYCLE_LOCATION_MODES } from "@/lib/operational-cycles/effective-cycle-spaces";

import { PreviewAccessError } from "./authority";
import { loadCalendarDayForManager } from "./load-calendar-day";

const KEY = "2027-01-07";
const TODAY = "2027-01-06";
const BEFORE_MIDNIGHT = new Date("2027-01-07T04:59:59.000Z");
const FACILITY_MIDNIGHT = new Date("2027-01-07T05:00:00.000Z");
const MARKER = "private-do-not-project";
const FACILITY = "facility-a";
const DEPARTMENT = "dietary-a";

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

function side(alternative: boolean) {
  const stableKey = alternative ? "retail-short" : "retail-normal";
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
      ordinaryStableKey: "retail-normal",
      alternativeStableKey: "retail-short",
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
    locations: [{ unitId: null, spaceId: "counter" }],
    milestoneTimes: [],
    keyTimeGroups: [],
    ...overrides,
  };
}

function ordinaryRows(): CycleRow[] {
  return [
    cycle({ id: "normal-r1", stableKey: "retail-normal", label: "Retail", displaySequence: 1 }),
    cycle({
      id: "short-r2",
      stableKey: "retail-short",
      label: "Holiday retail",
      version: 2,
      startLocal: "11:00",
      endLocal: "13:00",
      applicableDaysOfWeek: [6],
      displaySequence: 2,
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

function createStore(options: {
  decisions?: Decision[];
  rows?: CycleRow[];
  units?: PlaceUnit[];
  spaces?: PlaceSpace[];
  periods?: OperatorPeriod[];
  denyUser?: boolean;
  decisionDown?: boolean;
  rhythmDown?: boolean;
  employeeCreatedAt?: Date;
} = {}) {
  const calls: string[] = [];
  const store = {
    calls,
    decisions: options.decisions ?? [decision()],
    rows: options.rows ?? ordinaryRows(),
    units: options.units ?? defaultUnits(),
    spaces: options.spaces ?? defaultSpaces(),
    periods: options.periods ?? [],
    denyUser: options.denyUser ?? false,
    decisionDown: options.decisionDown ?? false,
    rhythmDown: options.rhythmDown ?? false,
    employeeCreatedAt: options.employeeCreatedAt ?? civil("2026-01-01"),
  };

  const tx = {
    department: {
      findMany: async () => {
        calls.push("department");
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
    departmentCalendarDecision: {
      findFirst: async (query: {
        where: { facilityId: string; departmentId: string; serviceDate: Date };
      }) => {
        calls.push("decision");
        if (store.decisionDown) throw new Error("Synthetic decision outage");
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
        calls.push(meta ? "lineage" : "rhythm");
        if (!meta && store.rhythmDown) throw new Error("Synthetic rhythm outage");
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
  };

  return { store, tx: tx as unknown as Prisma.TransactionClient };
}

async function load(
  tx: Prisma.TransactionClient,
  overrides: {
    session?: FacilitySession;
    departmentId?: string;
    date?: string;
    asOf?: Date;
  } = {},
) {
  return loadCalendarDayForManager(
    tx,
    overrides.session ?? session(),
    overrides.departmentId ?? DEPARTMENT,
    overrides.date ?? KEY,
    overrides.asOf ?? new Date(BEFORE_MIDNIGHT),
  );
}

function ids(rows: { id: string }[]) {
  return rows.map((row) => row.id);
}

function assertSecretFree(value: unknown) {
  const serialized = JSON.stringify(value);
  assert.doesNotMatch(
    serialized,
    /private-do-not-project|boardFingerprint|actorUserId|operatorOrganizationId|a{64}|b{64}/,
  );
}

function assertSwap(rows: Awaited<ReturnType<typeof loadCalendarDayForManager>>) {
  assert.deepEqual(ids(rows), ["resident-r1", "cooler-r1", "short-r2"]);
  const replacement = rows.at(-1)!;
  assert.deepEqual(replacement.calendarApproval?.coverageItemIds, ["short-r2-cook"]);
  assert.deepEqual(replacement.applicableDaysOfWeek, [4]);
  assert.equal(replacement.calendarApproval?.serviceDateKey, KEY);
  assert.equal(rows[0]?.startLocal, "12:00");
  assert.equal(rows[0]?.endLocal, "13:00");
  assert.deepEqual(rows[0]?.spaceIds, ["resident"]);
  assert.equal(rows[1]?.keyTimeGroups[0]?.dueLocal, "12:40");
  assert.equal(rows[1]?.occurrenceTracking, "REQUIRED");
  assertSecretFree(rows);
}

function assertOrdinary(rows: Awaited<ReturnType<typeof loadCalendarDayForManager>>) {
  assert.deepEqual(ids(rows), ["normal-r1", "resident-r1", "cooler-r1"]);
  assert.ok(rows.every((row) => !row.calendarApproval));
  assertSecretFree(rows);
}

async function refused(run: () => Promise<unknown>) {
  let error: unknown;
  try {
    await run();
  } catch (caught) {
    error = caught;
  }
  assert.ok(error instanceof Error);
  assertSecretFree(error.message);
  return error;
}

describe("loadCalendarDayForManager", () => {
  it("refuses a blank date instead of choosing tomorrow", async () => {
    const { tx, store } = createStore();
    await refused(() => load(tx, { date: "" }));
    assert.deepEqual(store.calls.filter((call) => call === "decision" || call === "rhythm"), []);
  });

  it("denies a non-manager before reading decisions or rhythm", async () => {
    const { tx, store } = createStore();
    const error = await refused(() => load(tx, { session: session({ role: "STAFF" }) }));
    assert.ok(error instanceof PreviewAccessError);
    assert.equal(store.calls.includes("decision"), false);
    assert.equal(store.calls.includes("rhythm"), false);
  });

  it("keeps the future-date boundary one second before facility midnight", async () => {
    const allowed = createStore({ decisions: [] });
    assertOrdinary(await load(allowed.tx, { date: KEY, asOf: new Date(BEFORE_MIDNIGHT) }));

    const today = createStore({ decisions: [] });
    const todayError = await refused(() =>
      load(today.tx, { date: TODAY, asOf: new Date(BEFORE_MIDNIGHT) }),
    );
    assert.ok(todayError instanceof PreviewAccessError);
    assert.equal(today.store.calls.includes("decision"), false);

    const midnight = createStore({ decisions: [] });
    const midnightError = await refused(() =>
      load(midnight.tx, { date: KEY, asOf: new Date(FACILITY_MIDNIGHT) }),
    );
    assert.ok(midnightError instanceof PreviewAccessError);
    assert.equal(midnight.store.calls.includes("decision"), false);
  });

  it("returns the ordinary Thursday when no decision is saved", async () => {
    const { tx } = createStore({ decisions: [] });
    assertOrdinary(await load(tx));
  });

  it("restores the ordinary Thursday after withdrawal", async () => {
    const { tx } = createStore({ decisions: [decision(), decision("WITHDRAW", 2)] });
    assertOrdinary(await load(tx));
  });

  it("applies the Thursday retail approval and keeps resident lunch and the cooler check", async () => {
    const { tx } = createStore();
    const rows = await load(tx);
    assertSwap(rows);
    assert.deepEqual(rows.at(-1)?.spaceIds, ["counter"]);
    assert.deepEqual(rows.at(-1)?.unitIds, []);
  });

  it("refuses an off-day Phase or Key Point on either selected root", async () => {
    for (const parent of ["retail-normal", "retail-short"] as const) {
      for (const nodeKind of ["PERIOD", "KEY_TIME"] as const) {
        const { tx } = createStore({
          rows: [
            ...ordinaryRows(),
            cycle({
              id: "child",
              stableKey: "child",
              label: "Hidden child",
              parentStableKey: parent,
              nodeKind,
              applicableDaysOfWeek: [6],
              startLocal: nodeKind === "KEY_TIME" ? null : "11:00",
              endLocal: nodeKind === "KEY_TIME" ? null : "13:00",
            }),
          ],
        });
        await refused(() => load(tx));
      }
    }
  });

  it("refuses competing versions of either saved root", async () => {
    const ordinary = createStore({
      rows: [
        ...ordinaryRows(),
        cycle({
          id: "also-normal",
          stableKey: "retail-normal",
          label: "Retail",
          version: 2,
          applicableDaysOfWeek: [1],
        }),
      ],
    });
    await refused(() => load(ordinary.tx));

    const alternative = createStore({
      rows: [
        ...ordinaryRows(),
        cycle({
          id: "also-short",
          stableKey: "retail-short",
          label: "Holiday retail",
          version: 3,
          startLocal: "11:00",
          endLocal: "13:00",
          applicableDaysOfWeek: [0],
        }),
      ],
    });
    await refused(() => load(alternative.tx));
  });

  it("reads operator lineage before configuration and refuses a previous vendor copy", async () => {
    const previous: OperatorPeriod = {
      id: "previous",
      departmentId: DEPARTMENT,
      organizationId: "vendor",
      effectiveFrom: civil("2025-01-01"),
      effectiveTo: civil("2026-08-31"),
      organization: {
        id: "vendor",
        name: "Vendor",
        displayName: "Vendor",
        legalName: null,
        organizationType: null,
        isActive: true,
      },
    };
    const current: OperatorPeriod = {
      id: "operator-home",
      departmentId: DEPARTMENT,
      organizationId: "home",
      effectiveFrom: civil("2026-09-01"),
      effectiveTo: null,
      organization: {
        id: "home",
        name: "Home",
        displayName: "Home",
        legalName: null,
        organizationType: null,
        isActive: true,
      },
    };
    const ownedRows: CycleRow[] = ordinaryRows().map((row) => ({
      ...row,
      operatorPeriodId: current.id,
      createdAt: row.id === "short-r2" ? civil("2026-09-04") : civil("2026-09-02"),
      publishedAt: row.id === "short-r2" ? civil("2026-09-05") : civil("2026-09-03"),
      effectiveFrom: row.id === "short-r2" ? civil("2026-09-04") : civil("2026-09-02"),
    }));
    ownedRows.push(
      cycle({
        id: "short-r1",
        stableKey: "retail-short",
        label: "Holiday retail",
        version: 1,
        startLocal: "11:00",
        endLocal: "13:00",
        applicableDaysOfWeek: [6],
        status: "RETIRED",
        effectiveFrom: civil("2026-03-01"),
        effectiveTo: civil("2026-09-01"),
        createdAt: civil("2026-09-02"),
        publishedAt: civil("2026-09-03"),
        operatorPeriodId: current.id,
      }),
    );
    const approved = decision();
    approved.operatorPeriodId = current.id;
    approved.snapshot.operatorOrganizationId = "home";
    const allowed = createStore({
      periods: [previous, current],
      rows: ownedRows,
      decisions: [approved],
      employeeCreatedAt: civil("2026-09-02"),
    });
    const rows = await load(allowed.tx);
    assertSwap(rows);
    assert.ok(allowed.store.calls.indexOf("lineage") >= 0);
    assert.ok(allowed.store.calls.indexOf("lineage") < allowed.store.calls.indexOf("rhythm"));

    const copied = ownedRows.map((row) =>
      row.id === "short-r1" ? { ...row, operatorPeriodId: previous.id } : row,
    );
    const denied = createStore({
      periods: [previous, current],
      rows: copied,
      decisions: [approved],
      employeeCreatedAt: civil("2026-09-02"),
    });
    await refused(() => load(denied.tx));
    assert.equal(denied.store.calls.includes("rhythm"), true);
  });

  it("keeps a standalone Space and a structural parent without granting Unit work", async () => {
    const standaloneDecision = decision();
    (standaloneDecision.snapshot.place as { unitId: string | null }).unitId = null;
    for (const sideName of ["ordinary", "alternative"] as const) {
      const coverage = (standaloneDecision.snapshot[sideName] as { coverage: { unitId: string | null }[] })
        .coverage[0]!;
      coverage.unitId = null;
    }
    const standalone = createStore({
      decisions: [standaloneDecision],
      spaces: [
        { id: "counter", name: "Retail counter", unitId: null },
        { id: "cafe", name: "Cafe", unitId: "retail" },
        { id: "resident", name: "Resident dining", unitId: "meals" },
      ],
    });
    assertSwap(await load(standalone.tx));

    const structuralDecision = decision();
    (structuralDecision.snapshot.place as { unitId: string | null }).unitId = "floor";
    for (const sideName of ["ordinary", "alternative"] as const) {
      const coverage = (structuralDecision.snapshot[sideName] as { coverage: { unitId: string | null }[] })
        .coverage[0]!;
      coverage.unitId = "floor";
    }
    const structural = createStore({
      decisions: [structuralDecision],
      units: [
        ...defaultUnits(),
        { id: "floor", name: "Floor", hierarchyRole: "FLOOR", parentUnitId: null },
      ],
      spaces: [
        { id: "counter", name: "Retail counter", unitId: "floor" },
        { id: "cafe", name: "Cafe", unitId: "retail" },
        { id: "resident", name: "Resident dining", unitId: "meals" },
      ],
    });
    assertSwap(await load(structural.tx));
  });

  it("keeps an approved Unit with zero child rooms", async () => {
    const unitDecision = decision();
    unitDecision.snapshot.placeKey = "UNIT:retail";
    unitDecision.snapshot.place = { id: "retail", kind: "UNIT", unitId: "retail", label: "Retail" };
    unitDecision.snapshot.responsibleSpaceIds = [];
    for (const sideName of ["ordinary", "alternative"] as const) {
      const coverage = (unitDecision.snapshot[sideName] as { coverage: { spaceId: string | null }[] })
        .coverage[0]!;
      coverage.spaceId = null;
    }
    const rows = ordinaryRows()
      .filter((row) => row.id !== "cooler-r1")
      .map((row) =>
        row.id === "normal-r1" || row.id === "short-r2"
          ? { ...row, locations: [{ unitId: "retail", spaceId: null }] }
          : row,
      );
    const { tx } = createStore({
      decisions: [unitDecision],
      rows,
      spaces: [{ id: "resident", name: "Resident dining", unitId: "meals" }],
    });
    const result = await load(tx);
    assert.deepEqual(ids(result), ["resident-r1", "short-r2"]);
    assert.deepEqual(result.at(-1)?.unitIds, ["retail"]);
    assert.deepEqual(result.at(-1)?.spaceIds, []);
  });

  it("refuses changed Unit membership", async () => {
    const unitDecision = decision();
    unitDecision.snapshot.placeKey = "UNIT:retail";
    unitDecision.snapshot.place = { id: "retail", kind: "UNIT", unitId: "retail", label: "Retail" };
    unitDecision.snapshot.responsibleSpaceIds = ["counter", "cafe"];
    for (const sideName of ["ordinary", "alternative"] as const) {
      const coverage = (unitDecision.snapshot[sideName] as { coverage: { spaceId: string | null }[] })
        .coverage[0]!;
      coverage.spaceId = null;
    }
    const rows = ordinaryRows().map((row) =>
      row.id === "normal-r1" || row.id === "short-r2"
        ? { ...row, locations: [{ unitId: "retail", spaceId: null }] }
        : row,
    );
    const { tx } = createStore({
      decisions: [unitDecision],
      rows,
      spaces: [...defaultSpaces(), { id: "new", name: "New room", unitId: "retail" }],
    });
    await refused(() => load(tx));
  });

  it("does not turn a storage failure into an ordinary day", async () => {
    const decisionDown = createStore({ decisionDown: true });
    await refused(() => load(decisionDown.tx));
    assert.equal(decisionDown.store.calls.includes("decision"), true);

    const rhythmDown = createStore({ rhythmDown: true });
    await refused(() => load(rhythmDown.tx));
    assert.equal(rhythmDown.store.calls.includes("rhythm"), true);
  });

  it("copies the evaluation instant before awaiting", async () => {
    const { tx } = createStore({
      decisions: [decision("REVIEW_REQUIRED", 1)],
    });
    const asOf = new Date(BEFORE_MIDNIGHT);
    const pending = loadCalendarDayForManager(tx, session(), DEPARTMENT, KEY, asOf);
    asOf.setTime(FACILITY_MIDNIGHT.getTime());
    const rows = await pending;
    assertSwap(rows);
    assert.equal(rows.at(-1)?.calendarApproval?.reviewRequired, true);
  });
});
