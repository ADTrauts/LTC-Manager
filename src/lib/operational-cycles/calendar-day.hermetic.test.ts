import assert from "node:assert/strict";
import test from "node:test";
import { cycleOccursAtMenuLocation } from "@/lib/menu-runtime";
import {
  coverageForCalendarDay,
  coveragePeriodsAtRoom,
} from "@/lib/scheduling/coverage-expectations/calendar-coverage";
import type { CoverageTemplateVersionRow } from "@/lib/scheduling/coverage-expectations/publication";
import { projectCalendarDay, publishedCycleWindow } from "./calendar-day";
import { buildCyclesByStableKey } from "./effective-cycle-spaces";
import { cycleAppliesToUnit, resolveOperationalCycle } from "./resolve-operational-cycle";
import type { OperationalCycleDefinition } from "./types";

const date = "2026-12-24";
const spaces = [
  { id: "retail", unitId: "u" },
  { id: "dining", unitId: "u" },
  { id: "other", unitId: "v" },
];
const ordinary: OperationalCycleDefinition = {
  id: "lunch-v1",
  stableKey: "lunch",
  parentStableKey: null,
  nodeKind: "PERIOD",
  version: 1,
  label: "Lunch",
  description: null,
  cycleType: "SERVICE",
  displaySequence: 1,
  startLocal: "10:00",
  endLocal: "14:00",
  overnight: false,
  applicableDaysOfWeek: [4],
  effectiveFrom: new Date("2026-01-01"),
  effectiveTo: null,
  mealType: null,
  locationMode: "ALL_DEPARTMENT_UNITS",
  locationInheritFromParent: false,
  expectedMilestones: [],
  status: "PUBLISHED",
  unitIds: [],
  spaceIds: [],
  milestoneTimes: [],
  keyTimeGroups: [],
};
const replacement: OperationalCycleDefinition = {
  ...ordinary,
  id: "short-v1",
  stableKey: "short",
  label: "Short",
  startLocal: "11:00",
  endLocal: "13:00",
  applicableDaysOfWeek: [6],
  status: "RETIRED",
  effectiveTo: new Date("2026-12-01"),
};
function project(
  kind: "UNIT" | "SPACE" = "SPACE",
  original = ordinary,
  currentSpaces = spaces,
  historical = false,
) {
  const window = { startsAt: date + "T16:00:00.000Z", endsAt: date + "T18:00:00.000Z" };
  return projectCalendarDay({
    ordinary: [original],
    replacement,
    serviceDateKey: date,
    spaces: currentSpaces,
    historical,
    units: [{ id: "u" }, { id: "v" }],
    approval: {
      id: "approved",
      responsibleSpaceIds: kind === "SPACE" ? ["retail"] : ["retail", "dining"],
      timezone: "America/New_York",
      place: { kind, id: kind === "UNIT" ? "u" : "retail", label: "Selected", unitId: "u" },
      ordinaryStableKey: "lunch",
      alternativeStableKey: "short",
      alternativePeriodId: "short-v1",
      alternative: {
        periods: [{ ...replacement, ...window }],
        keyTimes: [],
        coverage: [
          {
            ...window,
            startLocal: "11:00",
            endLocal: "13:00",
            sourceItemId: "approved-item",
            templateId: "t1",
            templateStableKey: "staff",
            templateVersion: 1,
            roleKey: "COOK",
            roleLabel: "Cook",
            requiredCount: 1,
            cycleStableKey: "short",
            cycleLabel: "Short",
            unitId: null,
            spaceId: "retail",
          },
        ],
      },
    },
  });
}

test("one room is removed from an all-Department period without reintroducing its parent or changing siblings", () => {
  for (const scope of [
    ordinary,
    { ...ordinary, locationMode: "EXPLICIT_UNITS" as const, unitIds: ["u", "v"] },
  ]) {
    const cycles = project("SPACE", scope);
    const tree = buildCyclesByStableKey(cycles);
    for (const space of spaces) {
      const expected = space.id === "retail" ? "short" : "lunch";
      assert.deepEqual(
        coveragePeriodsAtRoom(tree, space.id, space.unitId).map((c) => c.stableKey),
        [expected],
      );
      const run = resolveOperationalCycle({
        cycles,
        spaceId: space.id,
        operationalDateKey: date,
        facilityTimezone: "America/New_York",
        now: new Date(date + "T16:30:00Z"),
      });
      assert.equal(run.state, "ACTIVE");
      assert.deepEqual(
        run.activeCycles.map((c) => c.stableKey),
        [expected],
      );
      assert.deepEqual(
        cycles
          .filter((root) =>
            cycleOccursAtMenuLocation({
              root,
              published: cycles,
              location: { spaceId: space.id, unitId: null },
              serviceDateKey: date,
            }),
          )
          .map((cycle) => cycle.stableKey),
        [expected],
      );
    }
    assert.equal(
      publishedCycleWindow(tree.get("short")!, date, "America/Los_Angeles")?.startsAt.toISOString(),
      date + "T16:00:00.000Z",
    );
    assert.equal(publishedCycleWindow(tree.get("short")!, "2026-12-31", "America/New_York"), null);
  }
  assert.deepEqual(replacement.applicableDaysOfWeek, [6]);
  assert.equal(ordinary.locationMode, "ALL_DEPARTMENT_UNITS");
});

test("a Unit uses its approved version only in that Unit and its responsible rooms", () => {
  const tree = buildCyclesByStableKey(project("UNIT"));
  assert.deepEqual(tree.get("short")?.spaceIds, ["retail", "dining"]);
  assert.deepEqual(tree.get("lunch")?.spaceIds, ["other"]);
  assert.deepEqual(tree.get("lunch")?.unitIds, ["v"]);
});

test("an incoming identity that now occurs on the same day cannot displace a different published version", () => {
  assert.throws(
    () => project("SPACE", { ...ordinary, stableKey: replacement.stableKey }),
    /competing versions/,
  );
});

test("a Unit approval cannot acquire a new child, follow a moved room or rewrite its original membership", () => {
  const moved = [
    { id: "retail", unitId: "v" },
    { id: "dining", unitId: "u" },
    { id: "later", unitId: "u" },
    { id: "other", unitId: "v" },
  ];
  const live = buildCyclesByStableKey(project("UNIT", ordinary, moved));
  assert.deepEqual(live.get("short")?.spaceIds, ["dining"]);
  assert.deepEqual(
    coveragePeriodsAtRoom(live, "later", "u").map((c) => c.stableKey),
    ["lunch"],
  );
  assert.deepEqual(coveragePeriodsAtRoom(live, "retail", "v"), []);
  assert.deepEqual(
    coveragePeriodsAtRoom(live, "other", "v").map((c) => c.stableKey),
    ["lunch"],
  );
  assert.equal(
    cycleAppliesToUnit(live.get("short")!, { id: "u", spaceIds: ["later"], unitType: "COMMON_AREA" }, live),
    false,
  );
  assert.deepEqual(buildCyclesByStableKey(project("UNIT", ordinary, moved, true)).get("short")?.spaceIds, [
    "retail",
    "dining",
  ]);
  assert.ok(!project("SPACE", ordinary, moved).some((c) => c.calendarApproval));
});

test("a retired version supplies only its pinned need, while independent and shared items follow normal selection", () => {
  const cycles = project();
  const item = {
    id: "approved-item",
    roleKey: "COOK",
    roleLabel: "Cook",
    requiredCount: 1,
    unitId: null,
    spaceId: "retail",
    applicableOperationalCycleStableKeys: ["short", "unrelated"],
  };
  const retired: CoverageTemplateVersionRow = {
    id: "t1",
    stableKey: "staff",
    version: 1,
    status: "RETIRED",
    isActive: false,
    effectiveFrom: "2026-01-01",
    effectiveTo: "2026-12-01",
    items: [item],
  };
  const current: CoverageTemplateVersionRow = {
    ...retired,
    id: "t2",
    version: 2,
    status: "PUBLISHED",
    isActive: true,
    effectiveTo: null,
    items: [
      { ...item, id: "new", requiredCount: 4 },
      { ...item, id: "independent", applicableOperationalCycleStableKeys: [] },
      { ...item, id: "not-approved", applicableOperationalCycleStableKeys: ["short"] },
    ],
  };
  const projected = coverageForCalendarDay([current], [retired, current], cycles);
  assert.deepEqual(
    projected.flatMap((t) =>
      t.items.map((row) => [t.version, row.id, row.applicableOperationalCycleStableKeys]),
    ),
    [
      [1, "approved-item", ["short"]],
      [2, "new", ["unrelated"]],
      [2, "independent", []],
    ],
  );
  assert.throws(() => coverageForCalendarDay([current], [current], cycles), /approved Coverage item/);
  assert.deepEqual(coverageForCalendarDay([current], [retired, current], [ordinary]), [current]);
});
