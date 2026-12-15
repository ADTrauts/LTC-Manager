import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildDietaryCoverageSummary } from "@/lib/scheduling/operational-assignments/build-coverage-summary";
import {
  consolidateEvaluatedCoverageSlots,
  evaluateCoverageSlots,
  flattenCoverageTemplateItems,
  resolveCoverageExpectationsForLocation,
  selectHistoricalCoverageTemplates,
  selectRuntimeCoverageTemplates,
  validateCoverageLocationTarget,
  type CoverageAssignmentActual,
  type CoverageExpectationItemInput,
  type CoverageLocationContext,
  type CoverageTemplateVersionRow,
} from "@/lib/scheduling/coverage-expectations";

const cycles = [
  { stableKey: "breakfast", label: "Breakfast" },
  { stableKey: "lunch", label: "Lunch" },
  { stableKey: "morning_clean", label: "Morning Clean" },
];

function room(spaceId: string, departmentId = "dietary"): CoverageLocationContext {
  return {
    departmentId,
    spaceId,
    unitId: "unit-1",
  };
}

function need(
  overrides: Partial<CoverageExpectationItemInput> &
    Pick<CoverageExpectationItemInput, "id" | "spaceId" | "roleKey">,
): CoverageExpectationItemInput {
  return {
    templateId: "tpl-1",
    templateStableKey: "coverage",
    templateVersion: 1,
    templateStatus: "PUBLISHED",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    roleLabel: overrides.roleKey,
    requiredCount: 2,
    unitId: null,
    applicableOperationalCycleStableKeys: ["breakfast"],
    ...overrides,
  };
}

function assignment(
  overrides: Partial<CoverageAssignmentActual> & Pick<CoverageAssignmentActual, "id">,
): CoverageAssignmentActual {
  return {
    roleKey: "SERVER",
    status: "ACTIVE",
    unitId: "unit-1",
    coveredSpaceIds: ["space-a"],
    startsAt: new Date("2026-03-15T11:00:00.000Z"),
    endsAt: new Date("2026-03-15T15:00:00.000Z"),
    ...overrides,
  };
}

const window = {
  startsAt: new Date("2026-03-15T11:00:00.000Z"),
  endsAt: new Date("2026-03-15T15:00:00.000Z"),
};

describe("explicit space coverage", () => {
  it("matches the stored room and leaves the next servery unmatched", () => {
    const items = [need({ id: "a", spaceId: "space-a", roleKey: "SERVER" })];
    const matched = resolveCoverageExpectationsForLocation({
      items,
      context: room("space-a"),
      cycles,
      cycleStableKey: "breakfast",
    });
    const other = resolveCoverageExpectationsForLocation({
      items,
      context: room("space-b"),
      cycles,
      cycleStableKey: "breakfast",
    });
    assert.equal(matched[0]?.requiredCount, 2);
    assert.equal(matched[0]?.roleKey, "SERVER");
    assert.deepEqual(other, []);
  });

  it("does not give a new servery an existing servery need", () => {
    const items = [
      need({ id: "a", spaceId: "space-a", roleKey: "SERVER" }),
      need({ id: "b", spaceId: "space-b", roleKey: "SERVER" }),
      need({ id: "c", spaceId: "space-c", roleKey: "SERVER" }),
    ];
    const created = resolveCoverageExpectationsForLocation({
      items,
      context: room("space-d"),
      cycles,
      cycleStableKey: "breakfast",
    });
    assert.deepEqual(created, []);
  });

  it("resolves bulk-authored rooms from their own space ids", () => {
    const items = ["space-a", "space-b", "space-c"].map((spaceId) =>
      need({ id: spaceId, spaceId, roleKey: "SERVER", requiredCount: 2 }),
    );
    for (const spaceId of ["space-a", "space-b", "space-c"]) {
      const resolved = resolveCoverageExpectationsForLocation({
        items,
        context: room(spaceId),
        cycles,
        cycleStableKey: "breakfast",
      });
      assert.equal(resolved.length, 1);
      assert.equal(resolved[0]?.id, `${spaceId}:breakfast`);
    }
  });

  it("resolves two departments on one room from their own items", () => {
    const dietary = [
      need({
        id: "fn",
        spaceId: "space-shared",
        roleKey: "SERVER",
        requiredCount: 2,
        applicableOperationalCycleStableKeys: ["lunch"],
      }),
    ];
    const evs = [
      need({
        id: "evs",
        templateStableKey: "evs-coverage",
        spaceId: "space-shared",
        roleKey: "CLEANING_ROUND",
        requiredCount: 1,
        applicableOperationalCycleStableKeys: ["morning_clean"],
      }),
    ];
    const lunch = resolveCoverageExpectationsForLocation({
      items: dietary,
      context: room("space-shared", "dietary"),
      cycles,
      cycleStableKey: "lunch",
    });
    const clean = resolveCoverageExpectationsForLocation({
      items: evs,
      context: room("space-shared", "evs"),
      cycles,
      cycleStableKey: "morning_clean",
    });
    assert.equal(lunch[0]?.requiredCount, 2);
    assert.equal(lunch[0]?.roleKey, "SERVER");
    assert.equal(clean[0]?.requiredCount, 1);
    assert.equal(clean[0]?.roleKey, "CLEANING_ROUND");
  });

  it("uses the template effective interval and ignores Location Function keys", () => {
    const shared = {
      stableKey: "servery-meals",
      isActive: true,
      items: [
        {
          id: "item",
          roleKey: "SERVER",
          roleLabel: "Server",
          requiredCount: 2,
          unitId: null,
          spaceId: "space-a",
          applicableOperationalCycleStableKeys: ["lunch"],
        },
      ],
    } satisfies Omit<CoverageTemplateVersionRow, "id" | "version" | "status" | "effectiveFrom" | "effectiveTo">;
    const earlier: CoverageTemplateVersionRow = {
      ...shared,
      id: "v1",
      version: 1,
      status: "RETIRED",
      isActive: false,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-06-30",
    };
    const later: CoverageTemplateVersionRow = {
      ...shared,
      id: "v2",
      version: 2,
      status: "PUBLISHED",
      effectiveFrom: "2026-07-01",
      effectiveTo: null,
      items: [{ ...shared.items[0]!, id: "item-2", requiredCount: 1 }],
    };

    const march = selectHistoricalCoverageTemplates([earlier, later], "2026-03-15");
    const august = selectHistoricalCoverageTemplates([earlier, later], "2026-08-15");
    assert.equal(march.status, "evaluated");
    assert.equal(august.status, "evaluated");
    if (march.status !== "evaluated" || august.status !== "evaluated") return;

    const marchNeed = resolveCoverageExpectationsForLocation({
      items: flattenCoverageTemplateItems(march.templates),
      context: room("space-a"),
      cycles,
      cycleStableKey: "lunch",
    });
    const augustNeed = resolveCoverageExpectationsForLocation({
      items: flattenCoverageTemplateItems(august.templates),
      context: room("space-a"),
      cycles,
      cycleStableKey: "lunch",
    });
    const otherServery = resolveCoverageExpectationsForLocation({
      items: flattenCoverageTemplateItems(march.templates),
      context: room("space-d"),
      cycles,
      cycleStableKey: "lunch",
    });
    assert.equal(marchNeed[0]?.requiredCount, 2);
    assert.equal(augustNeed[0]?.requiredCount, 1);
    assert.deepEqual(otherServery, []);
  });

  it("keeps a draft off the runtime date", () => {
    const published: CoverageTemplateVersionRow = {
      id: "pub",
      stableKey: "servery-meals",
      version: 1,
      status: "PUBLISHED",
      isActive: true,
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      items: [
        {
          id: "pub-item",
          roleKey: "SERVER",
          roleLabel: "Server",
          requiredCount: 2,
          unitId: null,
          spaceId: "space-a",
          applicableOperationalCycleStableKeys: ["breakfast"],
        },
      ],
    };
    const draft: CoverageTemplateVersionRow = {
      ...published,
      id: "draft",
      version: 2,
      status: "DRAFT",
      items: [{ ...published.items[0]!, id: "draft-item", requiredCount: 9 }],
    };
    const runtime = flattenCoverageTemplateItems(
      selectRuntimeCoverageTemplates([published, draft], "2026-03-15"),
    );
    assert.equal(runtime[0]?.requiredCount, 2);
    assert.equal(runtime[0]?.templateStatus, "PUBLISHED");
  });

  it("counts operational assignments on this room, and a call-down stays filled", () => {
    const expectations = resolveCoverageExpectationsForLocation({
      items: [need({ id: "a", spaceId: "space-a", roleKey: "SERVER", requiredCount: 2 })],
      context: room("space-a"),
      cycles,
      cycleStableKey: "breakfast",
    });
    const covered = evaluateCoverageSlots({
      expectations,
      assignments: [assignment({ id: "one" }), assignment({ id: "two" })],
      spaceId: "space-a",
      unitId: "unit-1",
      plan: "RUNTIME_VISIBLE",
      cycleWindows: new Map([["breakfast", window]]),
    });
    assert.equal(covered[0]?.filledCount, 2);
    assert.equal(covered[0]?.state, "COVERED");

    const calledDown = evaluateCoverageSlots({
      expectations,
      assignments: [
        assignment({ id: "one" }),
        assignment({ id: "two", hasCallDown: true }),
      ],
      spaceId: "space-a",
      unitId: "unit-1",
      plan: "RUNTIME_VISIBLE",
      cycleWindows: new Map([["breakfast", window]]),
    });
    assert.equal(calledDown[0]?.filledCount, 2);
    assert.equal(calledDown[0]?.state, "AT_RISK");
  });

  it("does not count a server assigned to a different room", () => {
    const expectations = resolveCoverageExpectationsForLocation({
      items: [need({ id: "a", spaceId: "space-a", roleKey: "SERVER", requiredCount: 2 })],
      context: room("space-a"),
      cycles,
      cycleStableKey: "breakfast",
    });
    const slots = evaluateCoverageSlots({
      expectations,
      assignments: [
        assignment({ id: "here", coveredSpaceIds: ["space-a"] }),
        assignment({ id: "elsewhere", coveredSpaceIds: ["space-b"] }),
      ],
      spaceId: "space-a",
      unitId: "unit-1",
      plan: "RUNTIME_VISIBLE",
      cycleWindows: new Map([["breakfast", window]]),
    });
    assert.equal(slots[0]?.filledCount, 1);
    assert.equal(slots[0]?.state, "AT_RISK");
  });

  it("applies Unit-wide requirements only to Spaces in that Unit; rejects place-less rows", () => {
    const items = [
      need({
        id: "unit",
        spaceId: null,
        unitId: "unit-1",
        roleKey: "SERVER",
      }),
      need({
        id: "dept",
        spaceId: null,
        unitId: null,
        roleKey: "PREP",
        applicableOperationalCycleStableKeys: ["breakfast"],
      }),
    ];
    const onRoom = resolveCoverageExpectationsForLocation({
      items,
      context: room("space-a"),
      cycles,
      cycleStableKey: "breakfast",
    });
    assert.equal(onRoom.length, 1);
    assert.equal(onRoom[0]?.roleKey, "SERVER");
    assert.equal(onRoom[0]?.provenance, "EXPLICIT_LOCATION");

    const otherUnit = resolveCoverageExpectationsForLocation({
      items,
      context: { ...room("space-z"), unitId: "unit-other" },
      cycles,
      cycleStableKey: "breakfast",
    });
    assert.deepEqual(otherUnit, []);
  });

  it("requires exactly one explicit Unit or Space target", () => {
    assert.throws(
      () =>
        validateCoverageLocationTarget({}),
      /Choose a Unit or a specific Space/,
    );
    assert.throws(() => validateCoverageLocationTarget({ unitId: "unit", spaceId: "room" }), /not both/);
    assert.deepEqual(validateCoverageLocationTarget({ unitId: "unit" }), { unitId: "unit", spaceId: null });
  });
});


it("counts one employee once across multiple matching Assignments and retains their provenance", () => {
  const expectations = resolveCoverageExpectationsForLocation({ items: [need({ id: "people", spaceId: "space-a", roleKey: "SERVER", requiredCount: 2 })],
    context: room("space-a"), cycles, cycleStableKey: "breakfast" });
  const evaluate = (assignments: CoverageAssignmentActual[]) => evaluateCoverageSlots({ expectations, assignments,
    spaceId: "space-a", unitId: "unit-1", plan: "RUNTIME_VISIBLE", cycleWindows: new Map([["breakfast", window]]) });
  const samePerson = [assignment({ id: "first", employeeId: "worker-a" }), assignment({ id: "second", employeeId: "worker-a" })];
  const one = evaluate(samePerson)[0];
  assert.equal(one.filledCount, 1); assert.equal(one.state, "AT_RISK");
  assert.deepEqual(one.fillingAssignmentIds, ["first", "second"]);
  const two = evaluate([...samePerson, assignment({ id: "third", employeeId: "worker-b" })])[0];
  assert.equal(two.filledCount, 2); assert.equal(two.state, "COVERED");
});

function consolidated(items: CoverageExpectationItemInput[], people: CoverageAssignmentActual[]) {
  const expectations = resolveCoverageExpectationsForLocation({
    items,
    context: room("space-a"),
    cycles,
  });
  return consolidateEvaluatedCoverageSlots(
    evaluateCoverageSlots({
      expectations,
      assignments: people,
      spaceId: "space-a",
      unitId: "unit-1",
      plan: "RUNTIME_VISIBLE",
      cycleWindows: new Map([["breakfast", window]]),
    }),
    {
      facilityId: "f",
      serviceDate: "2026-03-15",
      departmentId: "dietary",
      spaceId: "space-a",
      unitId: "unit-1",
    },
  ).map((slot) => [slot.filledCount, slot.expectation.requiredCount, slot.state]);
}

it("keeps one required count when overlapping needs are reversed", () => {
  const low = need({ id: "i", spaceId: "space-a", roleKey: "SERVER", requiredCount: 1 });
  const high = need({ id: "j", spaceId: "space-a", roleKey: "SERVER", requiredCount: 2 });
  const person = [assignment({ id: "oa-a", employeeId: "A" })];
  assert.deepEqual(consolidated([low, high], person), consolidated([high, low], person));
  assert.deepEqual(consolidated([low, high], person), [[1, 2, "AT_RISK"]]);
  const none: CoverageAssignmentActual[] = [];
  assert.deepEqual(consolidated([low, high], none), [[0, 2, "UNCOVERED"]]);
  assert.deepEqual(consolidated([high, low], none), [[0, 2, "UNCOVERED"]]);
  const wider = need({ id: "k", spaceId: "space-a", roleKey: "SERVER", requiredCount: 3 });
  const two = need({ id: "i", spaceId: "space-a", roleKey: "SERVER", requiredCount: 2 });
  assert.deepEqual(consolidated([two, wider], person), [[1, 3, "AT_RISK"]]);
  assert.deepEqual(consolidated([wider, two], person), [[1, 3, "AT_RISK"]]);
});

it("keeps one untimed need for the same room and role", () => {
  const first = need({ id: "i", spaceId: "space-a", roleKey: "SERVER", requiredCount: 1, applicableOperationalCycleStableKeys: [] });
  const second = need({ id: "j", spaceId: "space-a", roleKey: "SERVER", requiredCount: 2, applicableOperationalCycleStableKeys: [] });
  assert.deepEqual(consolidated([first, second], [assignment({ id: "oa-a", employeeId: "A" })]), [[1, 2, "AT_RISK"]]);
});

it("makes the assignment board use the same overlapping need", async () => {
  const low = need({ id: "i", spaceId: "space-a", roleKey: "SERVER", requiredCount: 1 });
  const high = need({ id: "j", spaceId: "space-a", roleKey: "SERVER", requiredCount: 2 });
  const person = assignment({ id: "oa-a", employeeId: "A" });
  async function board(items: CoverageExpectationItemInput[]) {
    const expectations = resolveCoverageExpectationsForLocation({ items, context: room("space-a"), cycles });
    const summary = await buildDietaryCoverageSummary({} as never, {
      facilityId: "f",
      departmentId: "dietary",
      serviceDateKey: "2026-03-15",
      planStatus: "CONFIRMED",
      assignments: [{ ...person, coveredSpaceIds: ["space-a"] }],
      scheduledEmployeeIds: ["A"],
      assignedEmployeeIds: ["A"],
      callOffEmployeeIds: [],
      day: {
        templates: [{ id: "tpl-1" }],
        windows: new Map([["breakfast", window]]),
        locations: [{
          space: { id: "space-a", unitId: "unit-1", unit: { name: "Unit" } },
          applicableCycles: cycles,
          expectations,
        }],
        isCalledOff: () => false,
      } as never,
    });
    return {
      rows: summary.rows.map((row) => [row.filledCount, row.requiredCount, row.state]),
      counts: [summary.covered, summary.atRisk, summary.uncovered],
    };
  }
  const forward = await board([low, high]);
  const reverse = await board([high, low]);
  assert.deepEqual(forward, reverse);
  assert.deepEqual(forward.rows, [[1, 2, "AT_RISK"]]);
  assert.deepEqual(forward.counts, [0, 1, 0]);
});

it("keeps separate periods and untimed needs on a directly responsible Unit with no child rooms", async () => {
  const target = { spaceId: null, unitId: "unit-1", roleKey: "SERVER", requiredCount: 1 };
  const timed = need({ ...target, id: "timed", applicableOperationalCycleStableKeys: ["breakfast", "lunch"] });
  const untimed = need({ ...target, id: "untimed", applicableOperationalCycleStableKeys: [] });
  const duplicate = need({ ...target, id: "second-breakfast", applicableOperationalCycleStableKeys: ["breakfast"] });
  const person = assignment({ id: "oa", employeeId: "A", coveredSpaceIds: [] });
  const later = { startsAt: new Date("2026-03-15T16:00Z"), endsAt: new Date("2026-03-15T18:00Z") };
  for (const items of [[timed, untimed, duplicate], [duplicate, untimed, timed]]) {
    const expectations = resolveCoverageExpectationsForLocation({
      items, context: { departmentId: "dietary", spaceId: null, unitId: "unit-1" }, cycles,
    });
    for (const filled of [false, true]) {
      const summary = await buildDietaryCoverageSummary({} as never, {
        facilityId: "f", departmentId: "dietary", serviceDateKey: "2026-03-15", planStatus: "CONFIRMED",
        assignments: filled ? [{ ...person, unitName: "Unit" }] : [],
        scheduledEmployeeIds: [], assignedEmployeeIds: filled ? ["A"] : [], callOffEmployeeIds: [],
        day: {
          templates: [{ id: "tpl-1" }],
          windows: new Map([["breakfast", window], ["lunch", later]]),
          locations: [{
            space: { id: null, unitId: "unit-1", unit: { name: "Unit" } },
            applicableCycles: cycles, expectations,
          }],
          isCalledOff: () => false,
        } as never,
      });
      assert.equal(summary.rows.length, 3);
      assert.equal(summary.uncovered, filled ? 1 : 3);
      const states = new Map(summary.rows.map(row => [row.cycleStableKey, row.state]));
      assert.equal(states.get("breakfast"), filled ? "COVERED" : "UNCOVERED");
      assert.equal(states.get("lunch"), "UNCOVERED");
      assert.equal(states.get(null), filled ? "COVERED" : "UNCOVERED");
    }
  }
});
