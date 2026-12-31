import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { OperatingLocationWalkList } from "@/components/todays-work/operating-location-board";
import { WalkListSummaryCards } from "@/components/todays-work/walk-list-summary";

import { emptyLocationProgram } from "@/lib/department-administration/location-program";
import type { RuntimeCoverageState, RuntimeLocationState } from "@/lib/runtime-location-state";
import { DEFERRED_READINESS, withRuntimeLocationAnswers } from "@/lib/runtime-location-state";

import {
  COVERAGE_UNAVAILABLE_LABEL,
  aggregateOperationFromRuntime,
  presentCoverageFromRuntime,
  projectOperatingLocationBoardFromRuntime,
  projectOperatingLocationFromRuntime,
} from "./from-runtime-state";
import type { SupervisorOperatingLocation } from "./types";

function coverage(state: RuntimeCoverageState["slots"][number]["state"]): RuntimeCoverageState {
  return {
    availability: "evaluated",
    planLifecycle: "RUNTIME_VISIBLE",
    slots: [
      {
        expectationId: "e1",
        templateStableKey: "dietary-coverage",
        templateVersion: 1,
        roleKey: "SERVER",
        roleLabel: "Server",
        requiredCount: 1,
        filledCount: state === "COVERED" ? 1 : 0,
        state,
        cycleStableKey: "breakfast",
        assignmentIds: state === "COVERED" ? ["oa-1"] : [],
        assignmentRefs:
          state === "COVERED"
            ? [{ assignmentId: "oa-1", employeeId: null, employeeDisplayName: null }]
            : [],
      },
    ],
  };
}

function state(partial: {
  spaceId: string;
  cycle?: string | null;
  coverage?: RuntimeCoverageState;
  exceptions?: RuntimeLocationState["exceptions"];
  overdue?: boolean;
  nextAt?: Date | null;
  impact?: boolean;
}): RuntimeLocationState {
  const location = {
    kind: "SPACE" as const,
    spaceId: partial.spaceId,
    unitId: "unit-1a",
    departmentId: "dept-1",
    facilityId: "fac-1",
  };
  const exceptions = partial.exceptions ?? [
    ...(partial.coverage?.slots.some((slot) => slot.state === "UNCOVERED")
      ? [
          {
            source: "coverage" as const,
            state: "UNCOVERED",
            location,
            operationalContext: { cycleStableKey: "breakfast" },
            label: "Server uncovered",
            href: null,
          },
        ]
      : []),
    ...(partial.overdue
      ? [
          {
            source: "evidence" as const,
            state: "OVERDUE",
            location,
            operationalContext: { cycleStableKey: "breakfast" },
            label: "Food Temperature overdue",
            href: null,
          },
        ]
      : []),
    ...(partial.impact
      ? [
          {
            source: "asset_issue" as const,
            state: "SERVICE_AT_RISK",
            location,
            operationalContext: { cycleStableKey: "breakfast" },
            label: "Hot well at risk",
            href: "/asset-issues/x",
          },
        ]
      : []),
  ];

  return withRuntimeLocationAnswers({
    identity: {
      location,
      displayName: partial.spaceId,
      hierarchy: {
        facilityName: "Harbor",
        departmentName: "Dietary",
        floorName: "Floor 1",
        neighborhoodName: "1A – Naval Park",
        unitName: "1A – Naval Park",
        spaceName: partial.spaceId,
      },
      physical: { roomTypeKey: "servery", roomTypeLabel: "Servery" },
    },
    program: {
      locationProgram: emptyLocationProgram({
        departmentId: "dept-1",
        departmentName: "Dietary",
        spaceId: partial.spaceId,
        name: partial.spaceId,
      }),
      cycleSetRef: null,
      coverageExpectationRefs: [],
      logAttachmentRefs: [],
    },
    operation: {
      state: partial.cycle ? "ACTIVE" : "NONE",
      current: partial.cycle
        ? {
            cycleStableKey: partial.cycle,
            cycleVersion: 1,
            label: partial.cycle === "breakfast" ? "Breakfast" : partial.cycle,
            hierarchyLabel: partial.cycle === "breakfast" ? "Breakfast" : partial.cycle,
            cycleLabel: null,
            phaseLabel: null,
            window: { start: "06:00", end: "10:00" },
            timing: {
              configured: "06:00",
              adjusted: null,
              expectedToday: "06:00",
              actual: null,
              recordedAt: null,
            },
          }
        : null,
      upcoming: null,
      provenance: "NEW_PERIOD_KEY_TIME",
    },
    coverage: partial.coverage ?? coverage("COVERED"),
    evidence: {
      requiredToday: partial.overdue ? 1 : 0,
      dueNow: [],
      upcoming: [],
      completed: [],
      overdue: partial.overdue ? ["food-temp"] : [],
      needsReview: [],
      correctiveOpen: [],
      items: [],
    },
    assets: {
      assets: [],
      openIssues: [],
      issuesAffectingOperation: [],
    },
    milestones: { items: [] },
    readiness: DEFERRED_READINESS,
    changes: [],
    exceptions,
    next: partial.nextAt
      ? { kind: "cycle_end", at: partial.nextAt, label: "Breakfast ends", sourceId: "breakfast" }
      : null,
    asOf: {
      now: new Date("2026-08-17T11:30:00.000Z"),
      operationalDateKey: "2026-08-17",
      timezone: "UTC",
    },
  });
}

const neighborhood: SupervisorOperatingLocation = {
  id: "neighborhood:unit-1a",
  kind: "NEIGHBORHOOD",
  displayName: "1A – Naval Park",
  unitId: "unit-1a",
  departmentKey: "DIETARY",
  departmentLabel: "Dietary",
  floorLabel: "Floor 1",
  facilityOrder: 0,
  rooms: [
    {
      spaceId: "space-a",
      unitId: "unit-1a",
      name: "Servery A",
      href: "/unit/unit-1a?space=space-a",
      roomTypeLabel: "Servery",
    },
    {
      spaceId: "space-b",
      unitId: "unit-1a",
      name: "Servery B",
      href: "/unit/unit-1a?space=space-b",
      roomTypeLabel: "Servery",
    },
    {
      spaceId: "space-c",
      unitId: "unit-1a",
      name: "Servery C",
      href: "/unit/unit-1a?space=space-c",
      roomTypeLabel: "Servery",
    },
  ],
};

test("OA disabled presents Staffing unavailable, not Uncovered", () => {
  const staffing = presentCoverageFromRuntime(
    [
      {
        availability: "feature_disabled",
        planLifecycle: null,
        slots: [],
      },
    ],
    1,
  );
  assert.equal(staffing.kind, "unknown");
  assert.equal(staffing.label, COVERAGE_UNAVAILABLE_LABEL);
  assert.notEqual(staffing.kind, "uncovered");
});

test("standalone card projects a single SPACE state", () => {
  const location: SupervisorOperatingLocation = {
    ...neighborhood,
    id: "room:space-a",
    kind: "STANDALONE_ROOM",
    displayName: "Servery A",
    rooms: [neighborhood.rooms[0]!],
  };
  const row = projectOperatingLocationFromRuntime({
    location,
    states: [state({ spaceId: "space-a", cycle: "breakfast" })],
  });
  assert.equal(row.currentOperation.label, "Breakfast");
  assert.equal(row.currentOperation.detail, "06:00–10:00");
  assert.equal(row.workLabel, "No work due");
  assert.equal(row.staffing.kind, "covered");
  assert.equal(row.derivedStatus, "on_track");
});

test("neighborhood aggregates SPACE states without picking an arbitrary cycle", () => {
  const states = [
    state({ spaceId: "space-a", cycle: "breakfast", coverage: coverage("COVERED") }),
    state({
      spaceId: "space-b",
      cycle: "breakfast",
      coverage: coverage("UNCOVERED"),
      overdue: true,
    }),
    state({
      spaceId: "space-c",
      cycle: "breakfast",
      coverage: coverage("COVERED"),
      impact: true,
      nextAt: new Date("2026-08-17T12:00:00.000Z"),
    }),
  ];

  const operation = aggregateOperationFromRuntime(states);
  assert.equal(operation.label, "Breakfast");
  assert.equal(operation.phaseCount, 1);

  const staffing = presentCoverageFromRuntime(
    states.map((row) => row.coverage),
    3,
  );
  assert.match(staffing.label, /2 of 3 location responsibilities covered/);
  assert.equal(staffing.kind, "uncovered");

  const row = projectOperatingLocationFromRuntime({
    location: neighborhood,
    states,
  });
  assert.equal(row.displayName, "1A – Naval Park");
  assert.equal(row.currentOperation.label, "Breakfast");
  assert.ok(row.issues.some((issue) => issue.kind === "staffing" && issue.spaceId === "space-b"));
  assert.ok(row.issues.some((issue) => issue.kind === "log" && issue.spaceId === "space-b"));
  assert.ok(row.issues.some((issue) => issue.kind === "repair" && issue.spaceId === "space-c"));
  assert.equal(row.derivedStatus, "needs_attention");
});

test("mixed cycles on a neighborhood stay mixed, not an arbitrary pick", () => {
  const operation = aggregateOperationFromRuntime([
    state({ spaceId: "space-a", cycle: "breakfast" }),
    state({ spaceId: "space-b", cycle: "lunch" }),
  ]);
  assert.equal(operation.label, "2 active phases");
  assert.match(operation.detail ?? "", /Breakfast/);
  assert.match(operation.detail ?? "", /lunch/);
});

test("exception-first board sort: uncovered before on-track, facility order within rank", () => {
  const healthy: SupervisorOperatingLocation = {
    ...neighborhood,
    id: "n-healthy",
    displayName: "Healthy",
    facilityOrder: 0,
    rooms: [neighborhood.rooms[0]!],
  };
  const problem: SupervisorOperatingLocation = {
    ...neighborhood,
    id: "n-problem",
    displayName: "Problem",
    facilityOrder: 1,
    rooms: [neighborhood.rooms[1]!],
  };
  const board = projectOperatingLocationBoardFromRuntime({
    locations: [healthy, problem],
    states: [
      state({ spaceId: "space-a", cycle: "breakfast", coverage: coverage("COVERED") }),
      state({ spaceId: "space-b", cycle: "breakfast", coverage: coverage("UNCOVERED") }),
    ],
    sort: "board",
  });
  assert.equal(board.locations[0]?.displayName, "Problem");
  assert.equal(board.locations[1]?.displayName, "Healthy");
});

test("Rounds with incomplete staffing never report a covered neighborhood or an all-clear", () => {
  const scenarios: Array<[RuntimeCoverageState | null, string]> = [
    [{ availability: "no_published_expectations", planLifecycle: null, slots: [] }, "No staffing plan"],
    [{ ...coverage("NOT_YET_ASSIGNED"), planLifecycle: "MISSING" }, "No staffing plan"],
    [coverage("NOT_CONFIRMED"), "Staffing unconfirmed"],
    [coverage("NOT_YET_ASSIGNED"), "Staffing unconfirmed"],
    [{ availability: "unavailable", planLifecycle: null, slots: [] }, "Staffing unavailable"],
    [null, "Staffing unavailable"],
  ];
  for (const [unknown, expected] of scenarios) {
    const states = [
      state({ spaceId: "space-a", cycle: "breakfast" }),
      state({ spaceId: "space-b", cycle: "breakfast" }),
    ];
    if (unknown) states.push(state({ spaceId: "space-c", cycle: "breakfast", coverage: unknown }));
    const board = projectOperatingLocationBoardFromRuntime({ locations: [neighborhood], states });
    const row = board.locations[0]!;
    assert.equal(row.staffing.kind, "unknown");
    assert.equal(row.staffing.label, expected);
    assert.equal(row.staffing.assignedCount, null);
    assert.equal(row.derivedStatus, "unverified");
    assert.equal(board.summary.unverified, 1);
    assert.equal(board.summary.onTrack, 0);
    const html = renderToStaticMarkup(createElement(OperatingLocationWalkList, { locations: board.locations }));
    assert.match(html, /06:00–10:00/);
    assert.ok(html.includes(expected));
    assert.doesNotMatch(html, /on track|covered|complete/i);
    const summary = renderToStaticMarkup(createElement(WalkListSummaryCards, { summary: board.summary }));
    assert.match(summary, /Unverified/);
  }
});

test("a partial staffing check preserves confirmed shortages and excludes inapplicable rooms", () => {
  const disabled: RuntimeCoverageState = { availability: "feature_disabled", planLifecycle: null, slots: [] };
  const row = projectOperatingLocationFromRuntime({
    location: neighborhood,
    states: [
      state({ spaceId: "space-a", cycle: "breakfast", coverage: disabled }),
      state({ spaceId: "space-b", cycle: "breakfast", coverage: coverage("UNCOVERED") }),
    ],
  });
  assert.equal(row.derivedStatus, "needs_attention");
  assert.equal(row.staffing.kind, "uncovered");
  assert.equal(row.staffing.label, "Uncovered · Staffing unavailable");
  const irrelevant: RuntimeCoverageState = { availability: "not_applicable", planLifecycle: null, slots: [] };
  assert.equal(presentCoverageFromRuntime([irrelevant], 1).kind, "not_applicable");
  assert.equal(presentCoverageFromRuntime([coverage("COVERED"), irrelevant], 2).kind, "covered");

  const mixed = coverage("COVERED");
  mixed.slots.push({ ...coverage("NOT_CONFIRMED").slots[0]!, filledCount: 1 });
  assert.equal(presentCoverageFromRuntime([mixed], 1).kind, "unknown");
});

test("Rounds distinguish an absent service plan from finished checks", () => {
  const location = { ...neighborhood, rooms: [neighborhood.rooms[0]!] };
  const room = state({ spaceId: "space-a" });
  const present = () => projectOperatingLocationFromRuntime({ location, states: [room] });
  assert.equal(present().workLabel, "No service plan");
  assert.equal(present().derivedStatus, "unverified");
  room.program.cycleSetRef = {
    departmentId: "dept-1", publishedOn: "2026-08-16",
    cycleRefs: [{ stableKey: "breakfast", version: 1, label: "Breakfast" }],
  };
  assert.equal(present().workLabel, "No work due");
  room.milestones.items.push({
    kind: "KEY_TIME", canonical: true, statusKey: "completed_on_time", cycleStableKey: "breakfast",
    label: "Breakfast start",
    timing: { configured: "07:00", adjusted: null, expectedToday: "07:00", actual: "07:00", recordedAt: null },
  });
  assert.equal(present().workLabel, "Tracked work complete");
  room.milestones.items[0]!.statusKey = "due";
  assert.equal(present().workLabel, null);
  assert.notEqual(present().derivedStatus, "on_track");
});
