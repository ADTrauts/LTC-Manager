import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  loadGoverningActivations,
  type CalendarDecisionBoard,
  type GoverningNeed,
} from "@/lib/calendar-activation/governing";
import {
  comparePublishedConfiguration,
  type PreviewSources,
  type PreviewTemplate,
} from "@/lib/calendar-preview/comparison";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";

import {
  projectCalendarCoverage,
  type CalendarCoverageInput,
} from "./calendar-coverage";

const KEY = "2027-01-07";
const ZONE = "America/New_York";
const BOARD: CalendarDecisionBoard = {
  facilityId: "facility-a",
  departmentId: "dietary-a",
  serviceDateKey: KEY,
};
const MARKER = "private-coverage-marker";
const ALLOWED = [
  "cycleLabel",
  "cycleStableKey",
  "endLocal",
  "endsAt",
  "requiredCount",
  "roleKey",
  "roleLabel",
  "sourceItemId",
  "spaceId",
  "startLocal",
  "startsAt",
  "templateId",
  "templateStableKey",
  "templateVersion",
  "unitId",
].sort();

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
  overrides: Partial<OperationalCycleDefinition> &
    Pick<OperationalCycleDefinition, "id" | "stableKey" | "label">,
): OperationalCycleDefinition {
  return {
    parentStableKey: null,
    nodeKind: "PERIOD",
    version: 1,
    description: null,
    cycleType: "SERVICE",
    displaySequence: 1,
    startLocal: "10:00",
    endLocal: "14:00",
    overnight: false,
    applicableDaysOfWeek: [4],
    effectiveFrom: civil("2026-01-01"),
    effectiveTo: null,
    mealType: null,
    locationMode: "EXPLICIT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: [],
    status: "PUBLISHED",
    unitIds: ["retail"],
    spaceIds: [],
    milestoneTimes: [],
    keyTimeGroups: [],
    ...overrides,
  };
}

function item(
  id: string,
  roleKey: string,
  count: number,
  target: { unitId: string | null; spaceId: string | null },
  keys: string[],
  clocks: { startsAtLocal?: string | null; endsAtLocal?: string | null } = {},
): PreviewTemplate["items"][number] {
  return {
    id,
    roleKey,
    roleLabel: roleKey === "COOK" ? "Cook" : roleKey,
    requiredCount: count,
    unitId: target.unitId,
    spaceId: target.spaceId,
    applicableOperationalCycleStableKeys: keys,
    startsAtLocal: clocks.startsAtLocal ?? null,
    endsAtLocal: clocks.endsAtLocal ?? null,
  };
}

function ordinaryCycles(dateKey = KEY): OperationalCycleDefinition[] {
  const weekday = civil(dateKey).getUTCDay();
  return [
    cycle({
      id: "normal-r1",
      stableKey: "retail-normal",
      label: "Retail",
      applicableDaysOfWeek: [weekday],
    }),
    cycle({
      id: "resident-r1",
      stableKey: "resident",
      label: "Resident lunch",
      startLocal: "12:00",
      endLocal: "13:00",
      applicableDaysOfWeek: [weekday],
      unitIds: [],
      spaceIds: ["resident"],
    }),
    cycle({
      id: "cooler-r1",
      stableKey: "cooler",
      label: "Cooler check",
      startLocal: null,
      endLocal: null,
      applicableDaysOfWeek: [weekday],
      unitIds: [],
      spaceIds: [],
      nodeKind: "KEY_TIME",
      keyTimeGroups: [{ id: "chill", displaySequence: 1, dueLocal: "12:40", spaceIds: ["counter"] }],
    }),
  ];
}

function replacementCycle(
  changes: Partial<OperationalCycleDefinition> = {},
): OperationalCycleDefinition {
  return cycle({
    id: "short-r2",
    stableKey: "retail-short",
    label: "Reduced retail",
    version: 2,
    startLocal: "11:00",
    endLocal: "13:00",
    applicableDaysOfWeek: [6],
    ...changes,
  });
}

function defaultItems(options: { unit?: boolean; legacy?: boolean } = {}): PreviewTemplate["items"] {
  const target = options.unit
    ? { unitId: "retail", spaceId: null }
    : { unitId: options.legacy ? "retail" : null, spaceId: "counter" };
  const rows = [
    item("normal-r1-cook", "COOK", 2, target, ["retail-normal"]),
    item("short-r2-cook", "COOK", 1, target, ["retail-short"]),
    item("resident-meal", "MEAL", 2, { unitId: null, spaceId: "resident" }, ["resident"]),
    item("runner", "RUNNER", 1, { unitId: "retail", spaceId: null }, []),
  ];
  if (!options.unit) {
    rows.push(item("cafe-coffee", "BARISTA", 1, { unitId: null, spaceId: "cafe" }, ["retail-normal"]));
  }
  return rows;
}

function template(items: PreviewTemplate["items"], changes: Partial<PreviewTemplate> = {}): PreviewTemplate {
  return {
    id: "coverage-1",
    stableKey: "coverage",
    version: 1,
    status: "PUBLISHED",
    isActive: true,
    effectiveFrom: civil("2026-03-01"),
    effectiveTo: null,
    items,
    ...changes,
  };
}

function places() {
  return {
    units: [{ id: "retail" }, { id: "meals" }],
    spaces: [
      { id: "counter", unitId: "retail" as string | null },
      { id: "cafe", unitId: "retail" as string | null },
      { id: "resident", unitId: "meals" as string | null },
    ],
  };
}

function previewSources(
  options: {
    dateKey?: string;
    unit?: boolean;
    items?: PreviewTemplate["items"];
    replacement?: OperationalCycleDefinition;
  } = {},
): PreviewSources {
  const dateKey = options.dateKey ?? KEY;
  const scope = places();
  const replacement = options.replacement ?? replacementCycle();
  return {
    facilityId: BOARD.facilityId,
    departmentId: BOARD.departmentId,
    serviceDate: dateKey,
    timezone: ZONE,
    places: [
      ...scope.units.map((unit) => ({
        kind: "UNIT" as const,
        id: unit.id,
        label: unit.id,
        unitId: unit.id,
      })),
      ...scope.spaces.map((space) => ({
        kind: "SPACE" as const,
        id: space.id,
        label: space.id,
        unitId: space.unitId,
      })),
    ],
    observances: [{ id: "obs", number: 1, label: "Date only" }],
    cycles: [...ordinaryCycles(dateKey), replacement],
    templates: [template(options.items ?? defaultItems({ unit: options.unit }))],
    sourceIssues: [],
  };
}

async function governedInput(
  options: {
    action?: string;
    noDecision?: boolean;
    unit?: boolean;
    emptyUnit?: boolean;
    standalone?: boolean;
    legacy?: boolean;
    overnight?: boolean;
    fold?: boolean;
    savedCounterParent?: boolean;
    capturedChild?: boolean;
    explicitFold?: boolean;
    noAlternativeNeed?: boolean;
    dateKey?: string;
    items?: PreviewTemplate["items"];
  } = {},
): Promise<CalendarCoverageInput> {
  const dateKey = options.dateKey ?? (options.fold ? "2027-11-07" : KEY);
  const scope = places();
  if (options.emptyUnit) scope.spaces.splice(0, 2);
  if (options.standalone) scope.spaces[0]!.unitId = null;
  const replacement = replacementCycle({
    applicableDaysOfWeek: [6],
    ...(options.overnight ? { startLocal: "22:00", endLocal: "02:00", overnight: true } : {}),
    ...(options.fold ? { startLocal: "01:25", endLocal: "02:30" } : {}),
  });
  const items = options.items ?? defaultItems({ unit: options.unit, legacy: options.legacy });
  if (options.noAlternativeNeed) {
    const index = items.findIndex((row) => row.id === "short-r2-cook");
    if (index >= 0) items.splice(index, 1);
  }
  const sources = previewSources({ dateKey, unit: options.unit, items, replacement });
  sources.places = [
    ...scope.units.map((unit) => ({
      kind: "UNIT" as const,
      id: unit.id,
      label: unit.id,
      unitId: unit.id,
    })),
    ...scope.spaces.map((space) => ({
      kind: "SPACE" as const,
      id: space.id,
      label: space.id,
      unitId: space.unitId,
    })),
  ];
  if (options.standalone) {
    for (const row of sources.cycles) {
      if (row.stableKey === "retail-normal" || row.stableKey === "retail-short") {
        row.spaceIds = [...row.spaceIds, "counter"];
      }
    }
  }
  const pk = options.unit ? "UNIT:retail" : "SPACE:counter";
  const before = comparePublishedConfiguration(sources);
  const chosen = before.places.find((place) => place.key === pk);
  assert.ok(chosen);
  const after = comparePublishedConfiguration(sources, {
    placeKey: pk,
    basis: chosen.basis,
    ordinaryPeriodId: "normal-r1",
    alternativePeriodId: "short-r2",
    occurrenceId: "obs",
    occurrenceRevision: 1,
  });
  assert.equal(after.status, "alternative", JSON.stringify(after.issues));
  const pair = after.places.find((place) => place.key === pk);
  assert.ok(pair?.alternative);
  const saved = {
    placeKey: pk,
    place: clone(pair.place),
    responsibleSpaceIds: options.unit
      ? scope.spaces.filter((space) => space.unitId === "retail").map((space) => space.id)
      : ["counter"],
    ordinaryPeriodId: "normal-r1",
    alternativePeriodId: "short-r2",
    ordinaryStableKey: "retail-normal",
    alternativeStableKey: "retail-short",
    timezone: ZONE,
    operatorOrganizationId: "org",
    basis: MARKER,
    ordinary: clone(pair.ordinary),
    alternative: clone(pair.alternative),
  };
  if (options.fold) {
    saved.alternative.periods.find((period) => period.id === "short-r2")!.startsAt =
      `${dateKey}T06:25:00.000Z`;
    saved.alternative.coverage.find((need) => need.sourceItemId === "short-r2-cook")!.startsAt =
      `${dateKey}T06:25:00.000Z`;
  }
  if (options.savedCounterParent || options.capturedChild) {
    for (const side of [saved.ordinary, saved.alternative]) {
      const cook = side.coverage.find((n) => n.roleKey === "COOK")!;
      cook.unitId = "retail";
      cook.spaceId = "counter";
      if (options.capturedChild) items.find((i) => i.id === cook.sourceItemId)!.spaceId = "counter";
    }
  }
  if (options.explicitFold) {
    const cook = saved.alternative.coverage.find((n) => n.sourceItemId === "short-r2-cook")!;
    Object.assign(cook, {
      startLocal: "01:35", endLocal: "01:50",
      startsAt: "2027-11-07T06:35:00.000Z", endsAt: "2027-11-07T06:50:00.000Z",
    });
    const source = items.find((i) => i.id === cook.sourceItemId)!;
    source.startsAtLocal = "01:35";
    source.endsAtLocal = "01:50";
  }
  const row = options.noDecision
    ? null
    : {
        id: "decision-one",
        number: 1,
        facilityId: BOARD.facilityId,
        departmentId: BOARD.departmentId,
        serviceDate: civil(dateKey),
        operatorPeriodId: null,
        action: options.action ?? "ACTIVATE",
        snapshot: saved,
        actorUserId: MARKER,
      };
  const reader = {
    departmentCalendarDecision: { findFirst: async () => clone(row) },
    facility: { findUnique: async () => ({ organizationId: "org" }) },
    departmentOperatorRelationship: { findMany: async () => [] },
  };
  const board = { ...BOARD, serviceDateKey: dateKey };
  const activations = await loadGoverningActivations(
    reader,
    board,
    new Date(`${dateKey}T03:59:59.000Z`),
  );
  const ordinary = ordinaryCycles(dateKey);
  if (options.standalone) ordinary[0]!.spaceIds = ["counter"];
  return {
    board,
    timezone: ZONE,
    spaces: scope.spaces,
    units: scope.units,
    source: { board: { ...board }, activations },
    ordinary,
    replacement: activations.length ? replacement : null,
    coverage: { board: { ...board }, templates: [template(clone(items))] },
  };
}

function need(result: { needs: GoverningNeed[] }, id: string): GoverningNeed {
  const rows = result.needs.filter((row) => row.sourceItemId === id);
  assert.equal(rows.length, 1, id);
  return rows[0]!;
}

function ids(result: { needs: GoverningNeed[] }): string[] {
  return result.needs.map((row) => row.sourceItemId).sort();
}

function refused(input: CalendarCoverageInput): void {
  const before = clone(input);
  assert.throws(
    () => projectCalendarCoverage(freeze(input)),
    (error: unknown) =>
      error instanceof Error &&
      error.name === "Error" &&
      /review/i.test(error.message) &&
      !error.message.includes(MARKER),
  );
  assert.deepEqual(input, before);
}

function accepted(input: CalendarCoverageInput) {
  const before = clone(input);
  const result = projectCalendarCoverage(freeze(input));
  assert.deepEqual(Object.keys(result).sort(), ["needs", "reviewRequired"]);
  assert.equal(typeof result.reviewRequired, "boolean");
  for (const row of result.needs) {
    assert.deepEqual(Object.keys(row).sort(), ALLOWED);
    assert.ok(Number.isSafeInteger(row.requiredCount) && row.requiredCount > 0);
  }
  assert.equal(JSON.stringify(result).includes(MARKER), false);
  assert.deepEqual(input, before);
  return result;
}

describe("Calendar Coverage projection", () => {
  it("projects the approved Thursday retail swap from the comparison and governing reader", async () => {
    const input = await governedInput();
    const result = accepted(input);
    assert.equal(result.reviewRequired, false);
    assert.deepEqual(ids(result), ["cafe-coffee", "resident-meal", "runner", "short-r2-cook"]);
    const retail = need(result, "short-r2-cook");
    assert.deepEqual(
      [retail.requiredCount, retail.startLocal, retail.endLocal, retail.spaceId, retail.unitId],
      [1, "11:00", "13:00", "counter", null],
    );
    const lunch = need(result, "resident-meal");
    assert.deepEqual(
      [lunch.requiredCount, lunch.startLocal, lunch.endLocal, lunch.spaceId],
      [2, "12:00", "13:00", "resident"],
    );
    const cafe = need(result, "cafe-coffee");
    assert.deepEqual([cafe.cycleStableKey, cafe.startLocal], ["retail-normal", "10:00"]);
    const runner = need(result, "runner");
    assert.deepEqual(
      [runner.unitId, runner.spaceId, runner.cycleStableKey, runner.startsAt, runner.endsAt],
      ["retail", null, null, null, null],
    );
  });

  it("returns ordinary requirements when no decision is saved or the latest action withdrew", async () => {
    for (const options of [{ noDecision: true }, { action: "WITHDRAW" }]) {
      const result = accepted(await governedInput(options));
      assert.equal(result.reviewRequired, false);
      assert.deepEqual(ids(result), ["cafe-coffee", "normal-r1-cook", "resident-meal", "runner"]);
      const retail = need(result, "normal-r1-cook");
      assert.deepEqual([retail.requiredCount, retail.startLocal, retail.endLocal], [2, "10:00", "14:00"]);
    }
  });

  it("keeps reviewRequired visible on a still-valid approved day", async () => {
    const result = accepted(await governedInput({ action: "REVIEW_REQUIRED" }));
    assert.equal(result.reviewRequired, true);
    assert.deepEqual(ids(result), ["cafe-coffee", "resident-meal", "runner", "short-r2-cook"]);
  });

  it("refuses source drift on either saved side", async () => {
    const outgoing = await governedInput();
    outgoing.coverage.templates[0]!.items.find((row) => row.id === "normal-r1-cook")!.requiredCount = 3;
    refused(outgoing);
    const incoming = await governedInput();
    incoming.coverage.templates[0]!.items.find((row) => row.id === "short-r2-cook")!.roleKey = "LEAD";
    refused(incoming);
  });

  it("refuses a Coverage or decision board outside the requested scope", async () => {
    const coverage = await governedInput({ noDecision: true });
    coverage.coverage.board.facilityId = "other";
    refused(coverage);
    const decision = await governedInput();
    decision.source.board.departmentId = "other";
    refused(decision);
  });

  it("refuses competing eligible versions of one Coverage stable key", async () => {
    const input = await governedInput();
    input.coverage.templates = [
      ...input.coverage.templates,
      template(clone(input.coverage.templates[0]!.items), { id: "coverage-2", version: 2 }),
    ];
    refused(input);
  });

  it("refuses a Unit whose responsible rooms changed", async () => {
    const input = await governedInput({ unit: true });
    input.spaces = [...input.spaces, { id: "new-room", unitId: "retail" }];
    refused(input);
  });

  it("keeps a legacy dual target and a standalone Space on the Space", async () => {
    for (const options of [{ legacy: true }, { standalone: true }]) {
      const retail = need(accepted(await governedInput(options)), "short-r2-cook");
      assert.deepEqual([retail.unitId, retail.spaceId], [null, "counter"]);
    }
  });

  it("keeps one Unit requirement when the Unit has no child rooms", async () => {
    const result = accepted(await governedInput({ unit: true, emptyUnit: true }));
    assert.deepEqual(ids(result), ["resident-meal", "runner", "short-r2-cook"]);
    assert.equal(need(result, "short-r2-cook").unitId, "retail");
  });

  it("keeps extra Cycle keys without turning the item into unbound work", async () => {
    const input = await governedInput();
    input.ordinary = [
      ...input.ordinary,
      cycle({
        id: "early-r1",
        stableKey: "early",
        label: "Early",
        startLocal: "07:00",
        endLocal: "08:00",
        unitIds: [],
        spaceIds: ["counter"],
      }),
    ];
    for (const id of ["normal-r1-cook", "short-r2-cook"]) {
      const row = input.coverage.templates[0]!.items.find((entry) => entry.id === id)!;
      row.applicableOperationalCycleStableKeys = [...row.applicableOperationalCycleStableKeys, "early"];
    }
    const result = accepted(input);
    assert.deepEqual(
      result.needs.filter((row) => row.sourceItemId === "normal-r1-cook").map((row) => row.cycleStableKey),
      ["early"],
    );
    assert.deepEqual(
      result.needs
        .filter((row) => row.sourceItemId === "short-r2-cook")
        .map((row) => row.cycleStableKey)
        .sort(),
      ["early", "retail-short"],
    );
  });

  it("keeps a second publication independent of the first", async () => {
    const input = await governedInput();
    input.coverage.templates = [
      ...input.coverage.templates,
      template(
        [item("separate", "MEAL", 1, { unitId: null, spaceId: "resident" }, ["resident"])],
        { id: "second", stableKey: "second" },
      ),
    ];
    const result = accepted(input);
    assert.equal(need(result, "separate").requiredCount, 1);
    assert.equal(need(result, "resident-meal").requiredCount, 2);
  });

  it("does not invent staffing when the approved replacement list is empty", async () => {
    const result = accepted(await governedInput({ noAlternativeNeed: true }));
    assert.deepEqual(ids(result), ["cafe-coffee", "resident-meal", "runner"]);
  });

  it("keeps the saved second occurrence of a repeated hour", async () => {
    const result = accepted(await governedInput({ fold: true, dateKey: "2027-11-07" }));
    assert.equal(need(result, "short-r2-cook").startsAt, "2027-11-07T06:25:00.000Z");
  });

  it("keeps overnight replacement hours on the original service date", async () => {
    const retail = need(accepted(await governedInput({ overnight: true })), "short-r2-cook");
    assert.deepEqual(
      [retail.startsAt, retail.endsAt],
      ["2027-01-08T03:00:00.000Z", "2027-01-08T07:00:00.000Z"],
    );
  });

  it("resolves an inherited Phase against the parent rooms and the Phase's own times", async () => {
    for (const noDecision of [true, false]) {
      const input = await governedInput({ noDecision });
      const phase = cycle({
        id: "assist-1", stableKey: "assist", label: "Assist",
        parentStableKey: "resident", locationInheritFromParent: true,
        unitIds: [], spaceIds: ["counter"], startLocal: "12:15", endLocal: "12:45",
      });
      input.ordinary = [phase, ...input.ordinary];
      const original = input.coverage.templates[0]!;
      input.coverage.templates = [template([
        ...original.items,
        item("lunch-aide", "AIDE", 1, { unitId: null, spaceId: "resident" }, ["assist"]),
        item("wrong-room", "AIDE", 1, { unitId: null, spaceId: "counter" }, ["assist"]),
      ])];
      const forecast = accepted(input);
      const aide = need(forecast, "lunch-aide");
      assert.deepEqual([aide.spaceId, aide.startLocal, aide.endLocal], ["resident", "12:15", "12:45"]);
      assert.equal(ids(forecast).includes("wrong-room"), false);
    }
  });

  it("normalizes a saved Space with its parent on both sides", async () => {
    const forecast = accepted(await governedInput({ savedCounterParent: true }));
    const cook = need(forecast, "short-r2-cook");
    assert.deepEqual([cook.spaceId, cook.unitId], ["counter", null]);
  });

  it("retains only captured child demand inside a Unit decision", async () => {
    const input = await governedInput({ unit: true, capturedChild: true });
    const cook = need(accepted(clone(input)), "short-r2-cook");
    assert.deepEqual([cook.spaceId, cook.unitId], ["counter", null]);
    input.coverage.templates[0]!.items.find((i) => i.id === cook.sourceItemId)!.spaceId = "cafe";
    refused(input);
  });

  it("uses saved explicit second-hour instants before checking overlap", async () => {
    const input = await governedInput({ fold: true, explicitFold: true });
    const cook = need(accepted(clone(input)), "short-r2-cook");
    assert.deepEqual(
      [cook.startsAt, cook.endsAt],
      ["2027-11-07T06:35:00.000Z", "2027-11-07T06:50:00.000Z"],
    );
    input.coverage.templates[0]!.items.find((i) => i.id === cook.sourceItemId)!.startsAtLocal = "01:36";
    refused(input);
  });

  it("refuses a malformed publication instead of inventing a valid or empty day", async () => {
    for (const invalid of [
      { effectiveFrom: "2026-02-31" },
      { effectiveFrom: "2027-01-08", effectiveTo: KEY },
      { isActive: "false" },
      { status: "UNKNOWN" },
    ]) {
      const input = await governedInput({ noDecision: true });
      Object.assign(input.coverage.templates[0]!, invalid);
      refused(input);
    }
  });

  it("never widens a blank Space or turns a blank link into independent demand", async () => {
    for (const invalid of [
      { spaceId: " ", unitId: "meals" },
      { applicableOperationalCycleStableKeys: [" "] },
      { startsAtLocal: "" },
    ]) {
      const input = await governedInput();
      Object.assign(input.coverage.templates[0]!.items.find((i) => i.id === "resident-meal")!, invalid);
      refused(input);
    }
  });
});
