import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import {
  comparePublishedConfiguration,
  type PreviewSelection,
  type PreviewSources,
  type PreviewTemplate,
} from "./comparison";

function cycle(id: string, changes: Partial<OperationalCycleDefinition> = {}): OperationalCycleDefinition {
  return {
    id,
    stableKey: id,
    version: 1,
    label: id,
    parentStableKey: null,
    nodeKind: "PERIOD",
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
    locationMode: "EXPLICIT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: [],
    status: "PUBLISHED",
    unitIds: [],
    spaceIds: ["retail"],
    milestoneTimes: [],
    keyTimeGroups: [],
    ...changes,
  };
}

function need(
  id: string,
  changes: Partial<PreviewTemplate["items"][number]> = {},
): PreviewTemplate["items"][number] {
  return {
    id,
    roleKey: "server",
    roleLabel: "Server",
    requiredCount: 2,
    unitId: null,
    spaceId: "retail",
    applicableOperationalCycleStableKeys: ["standard"],
    startsAtLocal: null,
    endsAtLocal: null,
    ...changes,
  };
}
function sample(): PreviewSources {
  return {
    facilityId: "facility",
    departmentId: "dining",
    serviceDate: "2027-07-08",
    timezone: "America/New_York",
    places: [
      { kind: "SPACE", id: "retail", unitId: "food", label: "Retail counter" },
      { kind: "SPACE", id: "resident", unitId: "food", label: "Resident service" },
      { kind: "UNIT", id: "food", unitId: null, label: "Food service" },
    ],
    observances: [{ id: "independence", number: 2, label: "Facility observance" }],
    sourceIssues: [],
    cycles: [
      cycle("standard"),
      cycle("short", { version: 3, applicableDaysOfWeek: [0], startLocal: "11:00", endLocal: "13:00" }),
      cycle("residents", { spaceIds: ["resident"] }),
      cycle("cooler-round", {
        nodeKind: "KEY_TIME",
        startLocal: null,
        endLocal: null,
        keyTimeGroups: [{ id: "round", dueLocal: "12:40", spaceIds: ["retail"] }],
      }),
    ],
    templates: [
      {
        id: "template-2",
        stableKey: "meal-service",
        version: 2,
        status: "PUBLISHED",
        isActive: true,
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
        items: [
          need("ordinary"),
          need("alternate", { applicableOperationalCycleStableKeys: ["short"], requiredCount: 1 }),
          need("resident", {
            spaceId: "resident",
            applicableOperationalCycleStableKeys: ["residents"],
            requiredCount: 3,
          }),
          need("unit-runner", {
            roleKey: "runner",
            roleLabel: "Runner",
            spaceId: null,
            unitId: "food",
            applicableOperationalCycleStableKeys: [],
            requiredCount: 1,
          }),
        ],
      },
    ],
  };
}
function selection(source: PreviewSources, changes: Partial<PreviewSelection> = {}): PreviewSelection {
  const retail = comparePublishedConfiguration(source).places.find((row) => row.place.id === "retail")!;
  return {
    placeKey: retail.key,
    ordinaryPeriodId: "standard",
    alternativePeriodId: "short",
    basis: retail.basis,
    occurrenceId: "independence", occurrenceRevision: 2,
    ...changes,
  };
}

describe("date-effective Department Calendar comparison", () => {
  it("replaces only the selected retail period, traces actual versions and preserves independent needs and the resident service", () => {
    const source = sample();
    const unchanged = JSON.stringify(source);
    const result = comparePublishedConfiguration(source, selection(source));
    assert.equal(result.status, "alternative");
    const [retail, resident, unit] = result.places;
    assert.deepEqual(
      retail.ordinary.periods.map((p) => [p.id, p.version, p.startLocal, p.endLocal]),
      [["standard", 1, "10:00", "14:00"]],
    );
    assert.deepEqual(
      retail.alternative!.periods.map((p) => [p.id, p.version, p.startLocal, p.endLocal]),
      [["short", 3, "11:00", "13:00"]],
    );
    assert.deepEqual(
      retail.staffingChanges.map((v) => [v.roleKey, v.ordinaryCount, v.alternativeCount, v.delta]),
      [["server", 2, 1, -1]],
    );
    const server = retail.alternative!.coverage.find((v) => v.roleKey === "server")!;
    assert.deepEqual(
      [server.templateStableKey, server.templateVersion, server.sourceItemId, server.startsAt, server.endsAt],
      ["meal-service", 2, "alternate", "2027-07-08T15:00:00.000Z", "2027-07-08T17:00:00.000Z"],
    );
    assert.deepEqual(retail.ordinary.keyTimes, retail.alternative!.keyTimes);
    assert.equal(retail.ordinary.keyTimes[0].dueLocal, "12:40");
    assert.equal(retail.ordinary.keyTimes[0].factKind, "forecast");
    assert.equal(retail.ordinary.keyTimes[0].acceptsCompletion, false);
    assert.equal(
      retail.ordinary.keyTimes[0].forecastIdentity,
      "forecast:key-point:2027-07-08:cooler-round:v1:retail:12:40",
    );
    assert.equal(retail.alternative!.coverage.find((n) => n.roleKey === "runner")?.unitId, "food");
    assert.equal(resident.alternative, null);
    assert.deepEqual(
      resident.ordinary.coverage.map((r) => r.requiredCount),
      [3, 1],
    );
    assert.equal(unit.ordinary.periods.length, 0);
    assert.deepEqual(
      unit.ordinary.coverage.map((r) => r.sourceItemId),
      ["unit-runner"],
    );
    assert.equal(JSON.stringify(source), unchanged);
    assert.deepEqual(comparePublishedConfiguration(source, selection(source)), result);
  });

  it("uses Space precedence on legacy dual-target Coverage without warning or widening to a sibling", () => {
    const source = sample();
    Object.assign(source.templates[0].items[0], { unitId: "food" });
    const view = comparePublishedConfiguration(source, selection(source));
    assert.equal(view.status, "alternative");
    const before = view.places[0].ordinary.coverage.find((row) => row.sourceItemId === "ordinary")!;
    assert.deepEqual([before.unitId, before.spaceId], [null, "retail"]);
    assert.equal(view.places[0].staffingChanges[0].delta, -1);
    assert.ok(
      view.places
        .slice(1)
        .every((place) => !place.ordinary.coverage.some((need) => need.sourceItemId === "ordinary")),
    );
  });

  it("lists a Department-grain Key Time once and retains it when replacing an unrelated period", () => {
    const source = sample();
    const check = cycle("Department handover", {
      nodeKind: "KEY_TIME",
      keyPointGrain: "DEPARTMENT",
      startLocal: null,
      endLocal: null,
      keyTimeGroups: [{ id: "handover", dueLocal: "13:30", spaceIds: [] }],
    });
    source.cycles = [...source.cycles, check];
    const view = comparePublishedConfiguration(source, selection(source));
    assert.equal(view.status, "alternative");
    assert.deepEqual(
      view.departmentKeyTimes.map((row) => [row.id, row.dueLocal, row.spaceId]),
      [["Department handover", "13:30", null]],
    );
    assert.ok(view.places.every((p) => !p.ordinary.keyTimes.some((row) => row.id === check.id)));
    const linked = {
      ...source,
      cycles: [...source.cycles.filter((c) => c.id !== check.id), { ...check, parentStableKey: "standard" }],
    };
    assert.ok(
      comparePublishedConfiguration(linked, selection(linked)).issues.some((issue) =>
        issue.includes("Department handover"),
      ),
    );
  });

  it("flags incoming alternate-weekday checkpoints at the exact Space or its selected Unit without importing sibling checkpoints", () => {
    const source = sample();
    const checkpoint = cycle("Weekend fridge inspection", {
      nodeKind: "KEY_TIME",
      keyPointGrain: "LOCATION",
      startLocal: null,
      endLocal: null,
      parentStableKey: "short",
      applicableDaysOfWeek: [0],
      keyTimeGroups: [{ id: "weekend", dueLocal: "12:00", spaceIds: ["resident"] }],
    });
    source.cycles = [...source.cycles, checkpoint];
    const retail = comparePublishedConfiguration(source, selection(source));
    assert.equal(retail.status, "alternative");
    assert.ok(retail.issues.every((issue) => !issue.includes(checkpoint.label)));
    checkpoint.keyTimeGroups[0].spaceIds = ["retail"];
    const atRoom = comparePublishedConfiguration(source, selection(source));
    assert.equal(atRoom.status, "conflict");
    assert.ok(atRoom.issues.some((issue) => issue.includes(checkpoint.label)));
    assert.ok(!atRoom.places[0].alternative!.keyTimes.some((row) => row.id === checkpoint.id));
    for (const c of source.cycles.filter((c) => c.id === "standard" || c.id === "short")) c.unitIds = ["food"];
    const unit = comparePublishedConfiguration(source).places.find((p) => p.key === "UNIT:food")!;
    const atUnit = comparePublishedConfiguration(
      source,
      selection(source, { placeKey: unit.key, basis: unit.basis }),
    );
    assert.ok(atUnit.issues.some((issue) => issue.includes(checkpoint.label)));
  });

  it("keeps separately authored slots for one role and location traceable to their own requirements", () => {
    const source = sample();
    source.templates = [
      ...source.templates,
      {
        ...source.templates[0],
        id: "relief-1",
        stableKey: "relief",
        items: [
          need("relief-before", { requiredCount: 1, startsAtLocal: "12:00", endsAtLocal: "13:00" }),
          need("relief-after", {
            requiredCount: 1,
            startsAtLocal: "12:00",
            endsAtLocal: "13:00",
            applicableOperationalCycleStableKeys: ["short"],
          }),
        ],
      },
    ];
    const view = comparePublishedConfiguration(source, selection(source));
    assert.equal(view.status, "alternative");
    const changes = view.places[0].staffingChanges;
    assert.deepEqual(
      changes.map((row) => [row.ordinaryCount, row.alternativeCount]),
      [
        [2, 1],
        [1, 1],
      ],
    );
    assert.equal(new Set(changes.map((row) => row.sourceKey)).size, 2);
  });

  it("rejects stale source or observance revisions, ineligible IDs, missing observances and stale selections", () => {
    const source = sample(),
      request = selection(source);
    const changed = sample();
    changed.observances = [{ id: "independence", number: 3, label: "Revised observance" }];
    assert.equal(comparePublishedConfiguration(changed, request).status, "conflict");
    changed.observances = source.observances;
    changed.templates[0].items[1].requiredCount = 4;
    assert.equal(comparePublishedConfiguration(changed, request).status, "conflict");
    for (const update of [
      { alternativePeriodId: "residents" },
      { ordinaryPeriodId: "short" },
      { placeKey: "SPACE:sibling" },
      { occurrenceId: "unknown" }, { occurrenceRevision: 90 },
    ]) {
      const result = comparePublishedConfiguration(source, { ...request, ...update });
      assert.equal(result.status, "conflict");
      assert.ok(result.places.every((p) => !p.alternative));
    }
    assert.equal(comparePublishedConfiguration({ ...source, observances: [] }, request).status, "conflict");
    assert.equal(
      comparePublishedConfiguration({ ...source, cycles: [], templates: [] }).status,
      "unconfigured",
    );
    assert.equal(
      comparePublishedConfiguration({ ...source, sourceIssues: ["Coverage provenance unavailable."] }, request)
        .status,
      "unavailable",
    );
  });

  it("does not silently merge contradictory or wider Coverage and preserves parent/child obligations", () => {
    const source = sample();
    source.templates[0].items.push(need("ambiguous", { requiredCount: 8 }));
    assert.equal(comparePublishedConfiguration(source).status, "conflict");
    const shared = sample();
    Object.assign(shared.templates[0].items[1], { unitId: "food", spaceId: null });
    assert.equal(comparePublishedConfiguration(shared, selection(shared)).status, "conflict");
    const children = sample();
    children.cycles = [
      ...children.cycles,
      cycle("serving phase", { parentStableKey: "standard", locationInheritFromParent: true }),
    ];
    const rejected = comparePublishedConfiguration(children, selection(children));
    assert.equal(rejected.status, "conflict");
    assert.ok(!rejected.places[0].alternative);
  });

  it("keeps explicitly configured Coverage clocks and resolves a DST-crossing overnight window on its original service date", () => {
    const source = sample();
    source.serviceDate = "2027-03-13"; // Saturday night crosses the spring transition.
    source.cycles = source.cycles.map((c) =>
      c.id === "short" ? { ...c, startLocal: "23:00", endLocal: "04:00" } : { ...c, applicableDaysOfWeek: [6] },
    );
    const outcome = comparePublishedConfiguration(source, selection(source));
    assert.equal(outcome.status, "alternative");
    const window = outcome.places[0].alternative!.periods[0];
    assert.deepEqual(
      [window.startsAt, window.endsAt, window.overnight],
      ["2027-03-14T04:00:00.000Z", "2027-03-14T08:00:00.000Z", true],
    );
    const base = sample();
    Object.assign(base.templates[0].items[1], { startsAtLocal: "11:15", endsAtLocal: "12:30" });
    const picked = comparePublishedConfiguration(base, selection(base)).places[0].alternative!.coverage.find(
      (n) => n.roleKey === "server",
    )!;
    assert.deepEqual([picked.startLocal, picked.endLocal], ["11:15", "12:30"]);
    Object.assign(base.templates[0].items[1], { startsAtLocal: "17:00", endsAtLocal: "18:00" });
    assert.equal(comparePublishedConfiguration(base, selection(base)).status, "conflict");
  });
});
