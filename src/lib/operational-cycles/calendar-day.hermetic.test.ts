import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  loadGoverningActivations,
  type CalendarDecisionBoard,
  type GoverningActivation,
} from "@/lib/calendar-activation/governing";

import { projectCalendarDay, publishedCycleWindow, type CalendarDayCycle } from "./calendar-day";
import { cycleAppliesToUnit } from "./resolve-operational-cycle";
import type { OperationalCycleDefinition } from "./types";

const KEY = "2027-01-07";
const NEXT = "2027-01-08";
const BOARD: CalendarDecisionBoard = {
  facilityId: "facility-a",
  departmentId: "dietary-a",
  serviceDateKey: KEY,
};
const BEFORE_MIDNIGHT = new Date("2027-01-07T04:59:59.000Z");
const FACILITY_MIDNIGHT = new Date("2027-01-07T05:00:00.000Z");
const MARKER = "private-do-not-project";

type Decision = {
  id: string;
  number: number;
  action: string;
  facilityId: string;
  departmentId: string;
  serviceDate: Date;
  operatorPeriodId: string | null;
  snapshot: Record<string, unknown>;
  reason?: string;
  actorUserId?: string;
  boardFingerprint?: string;
};

function civil(key: string): Date {
  return new Date(`${key}T00:00:00.000Z`);
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function cycle(
  overrides: Partial<OperationalCycleDefinition> & Pick<OperationalCycleDefinition, "id" | "stableKey" | "label">,
): OperationalCycleDefinition {
  return {
    parentStableKey: null,
    nodeKind: "PERIOD",
    version: 1,
    description: null,
    cycleType: "SERVICE",
    displaySequence: 2,
    startLocal: "10:00",
    endLocal: "14:00",
    overnight: false,
    applicableDaysOfWeek: [4],
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    effectiveTo: null,
    mealType: null,
    locationMode: "EXPLICIT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: [],
    status: "PUBLISHED",
    unitIds: [],
    spaceIds: ["counter"],
    milestoneTimes: [],
    keyTimeGroups: [],
    ...overrides,
  };
}

function side(options: {
  alternative: boolean;
  dateKey?: string;
  startLocal?: string;
  endLocal?: string;
  overnight?: boolean;
  startsAt?: string;
  endsAt?: string;
  spaceId?: string | null;
  unitId?: string | null;
}) {
  const dateKey = options.dateKey ?? KEY;
  const alternative = options.alternative;
  const startLocal = options.startLocal ?? (alternative ? "11:00" : "10:00");
  const endLocal = options.endLocal ?? (alternative ? "13:00" : "14:00");
  const startsAt = options.startsAt ?? dateKey + (alternative ? "T16:00:00.000Z" : "T15:00:00.000Z");
  const endsAt = options.endsAt ?? dateKey + (alternative ? "T18:00:00.000Z" : "T19:00:00.000Z");
  const stableKey = alternative ? "retail-short" : "retail-normal";
  const id = alternative ? "short-r2" : "normal-r1";
  const label = alternative ? "Holiday retail" : "Retail";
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
        overnight: options.overnight ?? false,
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
        unitId: options.unitId === undefined ? "retail" : options.unitId,
        spaceId: options.spaceId === undefined ? "counter" : options.spaceId,
        startsAt,
        endsAt,
        startLocal,
        endLocal,
      },
    ],
    keyTimes: [],
  };
}

function decision(
  action = "ACTIVATE",
  number = 1,
  overrides: Partial<Decision> = {},
  sideOptions: Parameters<typeof side>[0] extends infer T ? Omit<T, "alternative"> : never = {},
): Decision {
  const dateKey =
    overrides.serviceDate instanceof Date ? overrides.serviceDate.toISOString().slice(0, 10) : KEY;
  return {
    id: `decision-${number}`,
    number,
    action,
    facilityId: BOARD.facilityId,
    departmentId: BOARD.departmentId,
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
      ordinary: side({ alternative: false, dateKey, ...sideOptions }),
      alternative: side({ alternative: true, dateKey, ...sideOptions }),
    },
    ...overrides,
  };
}

function reader(options: { rows?: Decision[]; down?: boolean } = {}) {
  const rows = options.rows ?? [decision()];
  return {
    departmentCalendarDecision: {
      findFirst: async (query: {
        where: { facilityId: string; departmentId: string; serviceDate: Date };
      }) => {
        if (options.down) throw new Error("Synthetic store unavailable");
        return (
          [...rows]
            .filter(
              (row) =>
                row.facilityId === query.where.facilityId &&
                row.departmentId === query.where.departmentId &&
                row.serviceDate.getTime() === query.where.serviceDate.getTime(),
            )
            .sort((a, b) => b.number - a.number)[0] ?? null
        );
      },
    },
    departmentOperatorRelationship: { findMany: async () => [] },
    facility: { findUnique: async () => ({ organizationId: "home" }) },
  };
}

async function load(
  options: { rows?: Decision[]; down?: boolean } = {},
  board: CalendarDecisionBoard = BOARD,
  now = BEFORE_MIDNIGHT,
) {
  return loadGoverningActivations(reader(options) as never, board, now);
}

function ordinaryRetail() {
  return cycle({
    id: "normal-r1",
    stableKey: "retail-normal",
    label: "Retail",
    version: 1,
    spaceIds: ["counter"],
  });
}

function replacementRetail() {
  return cycle({
    id: "short-r2",
    stableKey: "retail-short",
    label: "Holiday retail",
    version: 2,
    startLocal: "11:00",
    endLocal: "13:00",
    applicableDaysOfWeek: [6],
    spaceIds: ["counter"],
  });
}

function residentLunch() {
  return cycle({
    id: "resident-1",
    stableKey: "resident",
    label: "Resident lunch",
    startLocal: "12:00",
    endLocal: "13:00",
    displaySequence: 3,
    spaceIds: ["resident"],
  });
}

function coolerCheck() {
  return cycle({
    id: "cooler-1",
    stableKey: "cooler",
    label: "Cooler check",
    nodeKind: "KEY_TIME",
    cycleType: "CUSTOM",
    startLocal: null,
    endLocal: null,
    displaySequence: 4,
    spaceIds: [],
    keyTimeGroups: [{ id: "group", dueLocal: "12:40", spaceIds: ["counter"] }],
  });
}

const SPACES = [
  { id: "counter", unitId: "retail" },
  { id: "cafe", unitId: "retail" },
  { id: "resident", unitId: "meals" },
];
const UNITS = [{ id: "retail" }, { id: "meals" }];

function inputFor(
  activations: readonly GoverningActivation[],
  extra: Partial<Parameters<typeof projectCalendarDay>[0]> = {},
) {
  const input = {
    board: { ...BOARD },
    source: { board: { ...BOARD }, activations },
    ordinary: [ordinaryRetail(), residentLunch(), coolerCheck()],
    replacement: replacementRetail(),
    spaces: SPACES.map((space) => ({ ...space })),
    units: UNITS.map((unit) => ({ ...unit })),
    ...extra,
  };
  // Fixtures may mutate their own input lists before the projection freezes them.
  return { ...input, ordinary: [...input.ordinary], spaces: [...input.spaces], units: [...input.units] };
}

function projectFrozen(input: Parameters<typeof projectCalendarDay>[0]) {
  const snapshot = JSON.stringify(input);
  freeze(input);
  const output = projectCalendarDay(input);
  assert.equal(JSON.stringify(input), snapshot);
  return output;
}

function covers(rows: readonly CalendarDayCycle[], spaceId: string, unitId: string) {
  return rows
    .filter(
      (cycle) =>
        cycle.nodeKind === "PERIOD" &&
        (cycle.locationMode === "ALL_DEPARTMENT_UNITS" ||
          cycle.spaceIds.includes(spaceId) ||
          cycle.unitIds.includes(unitId)),
    )
    .map((cycle) => cycle.stableKey)
    .sort();
}

function replacementOf(rows: readonly CalendarDayCycle[]) {
  const found = rows.filter((cycle) => cycle.stableKey === "retail-short");
  assert.equal(found.length, 1);
  return found[0]!;
}

describe("Calendar day projection", () => {
  it("projects the Thursday retail swap and keeps resident lunch and the fixed cooler check", async () => {
    const [activation] = await load();
    const rows = projectFrozen(inputFor([activation!]));
    assert.deepEqual(covers(rows, "counter", "retail"), ["retail-short"]);
    assert.deepEqual(covers(rows, "resident", "meals"), ["resident"]);
    assert.deepEqual(
      rows.find((cycle) => cycle.stableKey === "resident"),
      residentLunch(),
    );
    assert.deepEqual(
      rows.find((cycle) => cycle.stableKey === "cooler"),
      coolerCheck(),
    );
    const replacement = replacementOf(rows);
    assert.deepEqual(replacement.applicableDaysOfWeek, [4]);
    assert.equal(replacement.effectiveFrom.toISOString(), `${KEY}T00:00:00.000Z`);
    assert.equal(replacement.effectiveTo?.toISOString(), `${KEY}T00:00:00.000Z`);
    assert.deepEqual(replacement.spaceIds, ["counter"]);
    assert.deepEqual(replacement.unitIds, []);
    assert.equal(replacement.calendarApproval?.id, "decision-1");
    assert.deepEqual(replacement.calendarApproval?.coverageItemIds, ["short-r2-cook"]);
    const serialized = JSON.stringify(rows);
    assert.equal(serialized.includes(MARKER), false);
    assert.equal(serialized.includes("a".repeat(64)), false);
    assert.equal(serialized.includes("b".repeat(64)), false);
  });

  it("keeps saved New York instants when the window is queried in another zone or on another date", async () => {
    const [activation] = await load();
    const replacement = replacementOf(projectFrozen(inputFor([activation!])));
    const pinned = publishedCycleWindow(replacement, KEY, "America/Chicago");
    assert.equal(pinned?.startsAt.toISOString(), `${KEY}T16:00:00.000Z`);
    assert.equal(pinned?.endsAt.toISOString(), `${KEY}T18:00:00.000Z`);
    assert.equal(publishedCycleWindow(replacement, NEXT, "America/New_York"), null);
    const lunch = publishedCycleWindow(residentLunch(), KEY, "America/New_York");
    assert.equal(lunch?.startsAt.toISOString(), `${KEY}T17:00:00.000Z`);
    assert.equal(lunch?.endsAt.toISOString(), `${KEY}T18:00:00.000Z`);
  });

  it("carries only the linked Coverage item and leaves an independent runner behind", async () => {
    const [activation] = await load();
    const withRunner = clone(activation!);
    withRunner.alternative.coverage.push({
      ...withRunner.alternative.coverage[0]!,
      sourceItemId: "runner",
      roleKey: "RUNNER",
      roleLabel: "Runner",
      cycleStableKey: null,
      cycleLabel: null,
      spaceId: null,
      startLocal: null,
      endLocal: null,
      startsAt: null,
      endsAt: null,
    });
    const replacement = replacementOf(projectFrozen(inputFor([withRunner])));
    assert.deepEqual(replacement.calendarApproval?.coverageItemIds, ["short-r2-cook"]);
  });

  it("preserves reviewRequired on both sides of facility midnight", async () => {
    const rows = [decision(), decision("REVIEW_REQUIRED", 2)];
    const [before] = await load({ rows }, BOARD, BEFORE_MIDNIGHT);
    const [midnight] = await load({ rows }, BOARD, FACILITY_MIDNIGHT);
    assert.equal(before?.reviewRequired, true);
    assert.equal(midnight?.reviewRequired, false);
    assert.equal(
      replacementOf(projectFrozen(inputFor([before!]))).calendarApproval?.reviewRequired,
      true,
    );
    assert.equal(
      replacementOf(projectFrozen(inputFor([midnight!]))).calendarApproval?.reviewRequired,
      false,
    );
  });

  it("keeps sibling rooms when a Space exception splits a parent Unit or the whole Department", async () => {
    const [activation] = await load();
    for (const all of [false, true]) {
      const ordinary = ordinaryRetail();
      ordinary.locationMode = all ? "ALL_DEPARTMENT_UNITS" : "EXPLICIT_UNITS";
      ordinary.unitIds = all ? [] : ["retail"];
      ordinary.spaceIds = [];
      const rows = projectFrozen(inputFor([activation!], { ordinary: [ordinary, residentLunch(), coolerCheck()] }));
      assert.deepEqual(covers(rows, "counter", "retail"), ["retail-short"]);
      assert.deepEqual(covers(rows, "cafe", "retail"), ["retail-normal"]);
      assert.deepEqual(
        covers(rows, "resident", "meals"),
        all ? ["resident", "retail-normal"].sort() : ["resident"],
      );
      const surviving = rows.find((cycle) => cycle.stableKey === "retail-normal");
      assert.ok(surviving);
      assert.equal(surviving?.spaceIds.includes("counter"), false);
      assert.equal(surviving?.unitIds.includes("retail"), false);
    }
  });

  it("projects a Unit decision onto exactly the captured rooms", async () => {
    const row = decision();
    Object.assign(row.snapshot, {
      placeKey: "UNIT:retail",
      place: { kind: "UNIT", id: "retail", unitId: "retail", label: "Retail" },
      responsibleSpaceIds: ["counter", "cafe"],
    });
    const [activation] = await load({ rows: [row] });
    const ordinary = ordinaryRetail();
    ordinary.unitIds = ["retail"];
    ordinary.spaceIds = [];
    const replacement = replacementRetail();
    replacement.unitIds = ["retail"];
    replacement.spaceIds = [];
    const rows = projectFrozen(
      inputFor([activation!], {
        ordinary: [ordinary, residentLunch(), coolerCheck()],
        replacement,
      }),
    );
    assert.deepEqual(replacementOf(rows).unitIds, ["retail"]);
    assert.deepEqual([...replacementOf(rows).spaceIds].sort(), ["cafe", "counter"]);
    assert.deepEqual(covers(rows, "cafe", "retail"), ["retail-short"]);
    assert.deepEqual(covers(rows, "resident", "meals"), ["resident"]);
  });

  it("preserves Unit-level Coverage even when there are no child Spaces", async () => {
    const row = decision("ACTIVATE", 1, {}, { spaceId: null });
    Object.assign(row.snapshot, {
      placeKey: "UNIT:retail",
      place: { kind: "UNIT", id: "retail", unitId: "retail", label: "Retail" },
      responsibleSpaceIds: [],
    });
    const atUnit = { unitIds: ["retail"], spaceIds: [] };
    const input = inputFor(await load({ rows: [row] }), {
      ordinary: [{ ...ordinaryRetail(), ...atUnit }, residentLunch()],
      replacement: { ...replacementRetail(), ...atUnit },
      spaces: [{ id: "resident", unitId: "meals" }],
    });
    const replacement = replacementOf(projectFrozen(input));
    assert.deepEqual(replacement.unitIds, ["retail"]);
    assert.deepEqual(replacement.spaceIds, []);
    assert.equal(cycleAppliesToUnit(replacement, { id: "retail", unitType: "COMMON_AREA" }), true);
    assert.equal(cycleAppliesToUnit(replacement, { id: "meals", unitType: "COMMON_AREA" }), false);
    assert.deepEqual(replacement.calendarApproval?.coverageItemIds, ["short-r2-cook"]);
  });

  it("does not turn individually listed Spaces into a Unit-wide decision", async () => {
    const row = decision();
    Object.assign(row.snapshot, {
      placeKey: "UNIT:retail",
      place: { kind: "UNIT", id: "retail", unitId: "retail", label: "Retail" },
      responsibleSpaceIds: ["counter", "cafe"],
    });
    const input = inputFor(await load({ rows: [row] }));
    input.ordinary[0]!.spaceIds = ["counter", "cafe"];
    input.replacement!.spaceIds = ["counter", "cafe"];
    assert.throws(() => projectFrozen(input), /selected Unit/);
  });

  it("accepts a standalone Space and a verified floor without granting floor-wide work", async () => {
    for (const unitId of [null, "floor"]) {
      const row = decision("ACTIVATE", 1, {}, { unitId: null });
      Object.assign(row.snapshot, { place: { id: "counter", kind: "SPACE", unitId, label: "Counter" } });
      const input = inputFor(await load({ rows: [row] }), {
        spaces: [{ id: "counter", unitId }, { id: "resident", unitId: "meals" }],
        units: unitId ? [{ id: "meals" }, { id: unitId, actionable: false }] : [{ id: "meals" }],
      });
      const target = replacementOf(projectFrozen(input));
      assert.deepEqual(target.spaceIds, ["counter"]);
      assert.deepEqual(target.unitIds, []);
      if (unitId) {
        const floorOnly = { ...replacementRetail(), unitIds: [unitId], spaceIds: [] };
        assert.throws(() => projectFrozen({ ...input, replacement: floorOnly }), /selected room/);
      }
    }
  });

  it("returns the ordinary list unchanged when there is no decision or the latest action withdrew", async () => {
    for (const rows of [[], [decision(), decision("WITHDRAW", 2)]]) {
      const activations = await load({ rows });
      assert.deepEqual(activations, []);
      const input = inputFor(activations, { replacement: null });
      const ordinary = clone(input.ordinary);
      assert.deepEqual(projectFrozen(input), ordinary);
    }
  });

  it("refuses a reader failure instead of treating it as an ordinary day", async () => {
    await assert.rejects(() => load({ down: true }), /unavailable/);
  });

  it("refuses cross-date, cross-tenant, missing, and competing inputs", async () => {
    const [activation] = await load();
    const cases: Array<(input: ReturnType<typeof inputFor>) => void> = [
      (input) => {
        input.board.serviceDateKey = input.source.board.serviceDateKey = "2027-01-14";
      },
      (input) => {
        input.source.board.facilityId = "elsewhere";
      },
      (input) => {
        input.source.board.departmentId = "elsewhere";
      },
      (input) => {
        input.board.serviceDateKey = input.source.board.serviceDateKey = "2027-02-30";
      },
      (input) => {
        input.source.activations = [activation!, { ...activation!, id: "duplicate" }];
      },
      (input) => {
        input.replacement = null;
      },
      (input) => {
        input.ordinary[0]!.startLocal = "09:00";
      },
      (input) => {
        input.ordinary[0]!.status = "DRAFT";
      },
      (input) => {
        input.replacement!.status = "DRAFT";
      },
      (input) => {
        input.replacement!.status = "RETIRED";
      },
      (input) => {
        input.units.shift();
      },
      (input) => {
        input.spaces[0]!.unitId = "meals";
      },
      (input) => {
        input.spaces.shift();
      },
      (input) => {
        input.spaces.push({ ...input.spaces[0]! });
      },
      (input) => {
        input.ordinary.push({
          ...ordinaryRetail(),
          id: "dependent",
          stableKey: "dependent",
          parentStableKey: "retail-normal",
          locationInheritFromParent: true,
        });
      },
    ];
    for (const edit of cases) {
      const input = inputFor([clone(activation!)]);
      edit(input);
      assert.throws(() => projectFrozen(input), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message.includes(MARKER), false);
        return true;
      });
    }
  });

  it("does not let an unrelated room change invalidate a valid Space swap", async () => {
    const [activation] = await load();
    const input = inputFor([activation!]);
    input.spaces.push({ id: "pantry", unitId: "meals" });
    input.units.push({ id: "support" });
    const rows = projectFrozen(input);
    assert.deepEqual(covers(rows, "counter", "retail"), ["retail-short"]);
    assert.deepEqual(covers(rows, "resident", "meals"), ["resident"]);
  });

  it("requires review when a Unit gains a room", async () => {
    const row = decision();
    Object.assign(row.snapshot, {
      placeKey: "UNIT:retail",
      place: { kind: "UNIT", id: "retail", unitId: "retail", label: "Retail" },
      responsibleSpaceIds: ["counter", "cafe"],
    });
    const [activation] = await load({ rows: [row] });
    const ordinary = ordinaryRetail();
    ordinary.unitIds = ["retail"];
    ordinary.spaceIds = [];
    const replacement = replacementRetail();
    replacement.unitIds = ["retail"];
    replacement.spaceIds = [];
    const input = inputFor([activation!], {
      ordinary: [ordinary, residentLunch()],
      replacement,
    });
    input.spaces.push({ id: "new", unitId: "retail" });
    assert.throws(() => projectFrozen(input), /review/);
  });

  it("checks inclusive effective dates and both weekday rules before pinning Thursday", async () => {
    const activations = await load();
    for (const selected of ["ordinary", "replacement"]) {
      const input = inputFor(activations);
      const root = selected === "ordinary" ? input.ordinary[0]! : input.replacement!;
      root.effectiveFrom = civil(KEY);
      root.effectiveTo = civil(KEY);
      assert.equal(replacementOf(projectFrozen(clone(input))).id, "short-r2");
      root.effectiveTo = civil("2027-01-06");
      assert.throws(() => projectFrozen(clone(input)), /published dates/);
      root.effectiveTo = null;
      root.effectiveFrom = civil(NEXT);
      assert.throws(() => projectFrozen(clone(input)), /published dates/);
      root.effectiveFrom = civil(KEY);
      root.applicableDaysOfWeek = selected === "ordinary" ? [6] : [4, 6];
      assert.throws(() => projectFrozen(input), /weekdays/);
    }
  });

  it("rejects a colliding replacement id and a stale projected list after withdrawal", async () => {
    const activations = await load();
    const collision = inputFor(activations);
    collision.ordinary[1]!.id = collision.replacement!.id;
    assert.throws(() => projectFrozen(collision), /identity/);
    const projected = projectFrozen(inputFor(activations));
    const withdrawn = await load({ rows: [decision(), decision("WITHDRAW", 2)] });
    assert.throws(() => projectFrozen(inputFor(withdrawn, {
      ordinary: projected, replacement: null,
    })), /fresh published/);
  });

  it("keeps both possible New York 01:30 instants on the fall-back Sunday", async () => {
    const key = "2027-11-07";
    const board = { ...BOARD, serviceDateKey: key };
    for (const start of ["05:30", "06:30"]) {
      const row = decision("ACTIVATE", 1, { serviceDate: civil(key) });
      row.snapshot.alternative = side({
        alternative: true, dateKey: key, startLocal: "01:30", endLocal: "02:30",
        startsAt: key + "T" + start + ":00.000Z", endsAt: key + "T07:30:00.000Z",
      });
      const activations = await load({ rows: [row] }, board);
      const input = inputFor(activations, {
        board, source: { board, activations },
        ordinary: [{ ...ordinaryRetail(), applicableDaysOfWeek: [0] }],
        replacement: { ...replacementRetail(), startLocal: "01:30", endLocal: "02:30" },
      });
      const projected = replacementOf(projectFrozen(input));
      const window = publishedCycleWindow(projected, key, "America/Chicago");
      assert.equal(window?.startsAt.toISOString(), key + "T" + start + ":00.000Z");
      assert.equal(window?.endsAt.toISOString(), key + "T07:30:00.000Z");
    }
  });

  it("projects a valid overnight replacement and keeps the next-day end pin", async () => {
    const overnight = {
      startLocal: "22:00",
      endLocal: "06:00",
      overnight: true,
      startsAt: "2027-01-08T03:00:00.000Z",
      endsAt: "2027-01-08T11:00:00.000Z",
    };
    const ordinaryPins = {
      startLocal: "21:00",
      endLocal: "05:00",
      overnight: true,
      startsAt: "2027-01-08T02:00:00.000Z",
      endsAt: "2027-01-08T10:00:00.000Z",
    };
    const row = decision("ACTIVATE", 1, {}, overnight);
    (row.snapshot.ordinary as ReturnType<typeof side>).periods[0] = {
      ...(row.snapshot.ordinary as ReturnType<typeof side>).periods[0]!,
      ...ordinaryPins,
    };
    Object.assign((row.snapshot.ordinary as ReturnType<typeof side>).coverage[0]!, ordinaryPins);
    const [activation] = await load({ rows: [row] });
    const ordinary = ordinaryRetail();
    Object.assign(ordinary, ordinaryPins);
    const replacement = replacementRetail();
    Object.assign(replacement, overnight);
    const rows = projectFrozen(
      inputFor([activation!], {
        ordinary: [ordinary, residentLunch()],
        replacement,
      }),
    );
    const projected = replacementOf(rows);
    const window = publishedCycleWindow(projected, KEY, "America/Chicago");
    assert.equal(window?.startsAt.toISOString(), overnight.startsAt);
    assert.equal(window?.endsAt.toISOString(), overnight.endsAt);
  });

  it("keeps a daylight-saving offset on a later Thursday", async () => {
    const dstKey = "2027-03-18";
    const board = { ...BOARD, serviceDateKey: dstKey };
    const pins = {
      startLocal: "11:00",
      endLocal: "13:00",
      startsAt: `${dstKey}T15:00:00.000Z`,
      endsAt: `${dstKey}T17:00:00.000Z`,
    };
    const ordinaryPins = {
      startLocal: "10:00",
      endLocal: "14:00",
      startsAt: `${dstKey}T14:00:00.000Z`,
      endsAt: `${dstKey}T18:00:00.000Z`,
    };
    const row = decision("ACTIVATE", 1, { serviceDate: civil(dstKey) }, pins);
    (row.snapshot.ordinary as ReturnType<typeof side>).periods[0] = {
      ...(row.snapshot.ordinary as ReturnType<typeof side>).periods[0]!,
      ...ordinaryPins,
    };
    Object.assign((row.snapshot.ordinary as ReturnType<typeof side>).coverage[0]!, ordinaryPins);
    const [activation] = await loadGoverningActivations(
      reader({ rows: [row] }) as never,
      board,
      new Date("2027-03-17T16:00:00.000Z"),
    );
    const ordinary = ordinaryRetail();
    Object.assign(ordinary, ordinaryPins);
    const replacement = replacementRetail();
    Object.assign(replacement, pins);
    const rows = projectFrozen({
      ...inputFor([activation!], {
        ordinary: [ordinary, residentLunch()],
        replacement,
      }),
      board,
      source: { board: { ...board }, activations: [activation!] },
    });
    const window = publishedCycleWindow(replacementOf(rows), dstKey, "America/New_York");
    assert.equal(window?.startsAt.toISOString(), pins.startsAt);
    assert.equal(window?.endsAt.toISOString(), pins.endsAt);
  });
});
