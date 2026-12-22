/**
 * Brief 3B correction pass — durable coverage for destinations, tracking and scope.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { composeEmployeeRuntimeFlow } from "./compose";
import { presentEmployeeRuntimeExperience } from "./present";
import { resolveFollowingEmployeeAction } from "./next-action";
import { projectEmployeeJobFlowClock, timingsFromAssignedStates } from "./job-flow-clock";
import { spaceRefsFromAssignmentLocations } from "./assigned-spaces";
import type { JobFlowAssignmentSnapshot } from "@/lib/dietary-job-flow/types";
import { emptyLocationProgram } from "@/lib/department-administration/location-program";
import {
  DEFERRED_READINESS,
  withRuntimeLocationAnswers,
  type RuntimeLocationState,
} from "@/lib/runtime-location-state";

const NOW = new Date("2026-12-14T17:08:00.000Z");

function assignment(partial: Partial<JobFlowAssignmentSnapshot> = {}): JobFlowAssignmentSnapshot {
  return {
    id: partial.id ?? "shift",
    roleKey: "SERVER",
    roleLabel: "Server",
    unitId: "front-park",
    unitName: "2C Front Park",
    startsAt: partial.startsAt ?? new Date("2026-12-14T12:00:00.000Z"),
    endsAt: partial.endsAt ?? new Date("2026-12-15T00:30:00.000Z"),
    status: partial.status ?? "ACTIVE",
    scopeKind: "SPACES",
    locationLabels: ["2C Front Park"],
  };
}

function room(): RuntimeLocationState {
  return withRuntimeLocationAnswers({
    identity: {
      location: {
        kind: "SPACE",
        spaceId: "s07",
        unitId: "front-park",
        departmentId: "dietary",
        facilityId: "demo",
      },
      displayName: "2C Front Park",
      hierarchy: {
        facilityName: "Sample",
        departmentName: "Food",
        floorName: "2",
        neighborhoodName: "2C",
        unitName: "2C Front Park",
        spaceName: "2C Front Park",
      },
      physical: { roomTypeKey: "SERVERY", roomTypeLabel: "Servery" },
    },
    program: {
      locationProgram: emptyLocationProgram({
        departmentId: "dietary",
        departmentName: "Food",
        spaceId: "s07",
        name: "2C Front Park",
      }),
      operationalType: {
        state: "assigned",
        key: "SERVERY",
        name: "Servery",
        id: "ot",
        profileId: "p1",
        profileVersion: 1,
        profileStatus: "ACTIVE",
      },
      cycleSetRef: null,
      coverageExpectationRefs: [],
      logAttachmentRefs: [],
    },
    operation: {
      state: "ACTIVE",
      current: {
        cycleStableKey: "lunch",
        cycleVersion: 1,
        label: "Lunch",
        hierarchyLabel: "Lunch",
        cycleLabel: "Lunch",
        phaseLabel: "Service",
        window: { start: "10:00", end: "15:00" },
        timing: { configured: "10:00", adjusted: null, expectedToday: "10:00", actual: null, recordedAt: null },
      },
      upcoming: null,
      provenance: "NEW_PERIOD_KEY_TIME",
    },
    coverage: { availability: "evaluated", planLifecycle: "RUNTIME_VISIBLE", slots: [] },
    milestones: {
      items: [
        {
          kind: "KEY_TIME",
          label: "Service started",
          cycleStableKey: "start",
          statusKey: "overdue",
          canonical: true,
          acceptsCompletion: true,
          timing: {
            configured: "12:00",
            adjusted: null,
            expectedToday: "12:00",
            actual: null,
            recordedAt: null,
          },
          occurrence: {
            expectationId: "s07-start",
            serviceDate: "2026-12-14",
            cycleId: "start",
            cycleVersion: 1,
            keyTimeGroupId: "start-group",
            departmentId: "dietary",
            occurrenceKey: "key-point:2026-12-14:s07-start",
          },
        },
      ],
    },
    evidence: {
      requiredToday: 0,
      dueNow: [],
      upcoming: [],
      completed: [],
      overdue: [],
      needsReview: [],
      correctiveOpen: [],
      items: [],
    },
    assets: { assets: [], issuesAffectingOperation: [], openIssues: [] },
    readiness: DEFERRED_READINESS,
    changes: [],
    exceptions: [],
    next: {
      kind: "key_time",
      at: new Date("2026-12-14T17:30:00.000Z"),
      label: "Second side",
      sourceId: "key-point:2026-12-14:s07-second",
    },
    asOf: { now: NOW, operationalDateKey: "2026-12-14", timezone: "America/New_York" },
  });
}

function flow(current: JobFlowAssignmentSnapshot | null, upcoming: JobFlowAssignmentSnapshot | null = null) {
  const locations = [
    {
      unitSpaceId: "s07",
      unitId: "front-park",
      label: "2C Front Park",
      sortOrder: 0,
      roomNumber: null,
      spaceName: "2C Front Park",
      unitName: "2C Front Park",
    },
  ];
  return composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    currentAssignment: current,
    upcomingAssignment: upcoming,
    assignmentLocations: locations,
    spaceRefs: spaceRefsFromAssignmentLocations(locations, "dietary"),
    states: [room()],
    templateEvidence: [],
    evaluatedAt: NOW,
    timeZone: "America/New_York",
  });
}

test("a room service action focuses the exact expectation control", () => {
  const view = presentEmployeeRuntimeExperience({
    flow: flow(assignment()),
    grain: "space",
    landingUnitId: "front-park",
    spaceId: "s07",
    timezone: "America/New_York",
  });
  assert.equal(view.next?.controlId, "employee-key-time-s07-start");
  assert.equal(view.next?.href, "#employee-key-time-s07-start");
  assert.equal(view.locationSummary, "2C Front Park");
});

test("an upcoming-only assignment does not offer a live service start", () => {
  const view = presentEmployeeRuntimeExperience({
    flow: flow(null, assignment({ id: "later", status: "PUBLISHED", startsAt: new Date("2026-12-14T18:00:00.000Z") })),
    grain: "space",
    landingUnitId: "front-park",
    spaceId: "s07",
    timezone: "America/New_York",
  });
  assert.equal(view.next?.label, "Next assignment: Server");
  assert.equal(view.next?.href, null);
  assert.equal(view.next?.timeLabel, "1:00 PM");
});

test("a colliding record id remains a distinct following action", () => {
  const composed = flow(assignment());
  const start = composed.items.find((item) => item.ownerKind === "OPERATING_RHYTHM_KEY_POINT");
  assert.ok(start);
  const food = {
    ownerKind: "RECORD_REQUIREMENT" as const,
    ownerId: start.ownerId,
    place: start.place,
    time: start.time,
    ownerState: "DUE",
    attention: "due_now" as const,
    label: "Food Temperature",
    href: "/staffing/logs/open?requirementKey=shared",
    acceptsCompletion: true,
  };
  const following = resolveFollowingEmployeeAction({
    items: [start, food],
    current: { kind: "milestone", label: start.label, spaceId: "s07", sourceId: start.ownerId },
    currentAssignment: assignment(),
    upcomingAssignment: null,
    evaluatedAt: NOW,
  });
  assert.equal(following.kind, "due_evidence");
  assert.equal(following.label, "Food Temperature");
});

test("a stale room snapshot cannot confirm today's clock occurrence", () => {
  const stale = room();
  stale.asOf.operationalDateKey = "2026-12-13";
  stale.milestones.items[0]!.occurrence!.serviceDate = "2026-12-13";
  stale.milestones.items[0]!.occurrence!.expectationId = "prior-start";
  stale.milestones.items[0]!.timing.actual = "12:02";
  stale.milestones.items[0]!.timing.recordedAt = new Date("2026-12-13T17:06:00.000Z");
  const rows = timingsFromAssignedStates([stale], new Set(["s07"]), [], {
    operationalDateKey: "2026-12-14",
    departmentId: "dietary",
  });
  assert.equal(rows.length, 0);
  const clock = projectEmployeeJobFlowClock({
    cycles: [],
    states: [stale],
    assignedSpaceIds: ["s07"],
    now: NOW,
    facilityTimezone: "America/New_York",
    operationalDateKey: "2026-12-14",
    departmentId: "dietary",
  });
  assert.equal(clock, null);
});

test("an injected prior-day obligation cannot replace today's Start", () => {
  const current = room();
  const prior = {
    ...current.milestones.items[0]!,
    label: "Prior service day sample",
    occurrence: {
      ...current.milestones.items[0]!.occurrence!,
      expectationId: "prior-start",
      serviceDate: "2026-12-13",
      occurrenceKey: "key-point:2026-12-13:prior-start",
    },
  };
  current.milestones.items = [prior, current.milestones.items[0]!];
  const locations = [
    {
      unitSpaceId: "s07",
      unitId: "front-park",
      label: "2C Front Park",
      sortOrder: 0,
      roomNumber: null,
      spaceName: "2C Front Park",
      unitName: "2C Front Park",
    },
  ];
  const composed = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    currentAssignment: assignment(),
    upcomingAssignment: null,
    assignmentLocations: locations,
    spaceRefs: spaceRefsFromAssignmentLocations(locations, "dietary"),
    states: [current],
    templateEvidence: [],
    evaluatedAt: NOW,
    timeZone: "America/New_York",
  });
  assert.equal(composed.next?.kind, "milestone");
  assert.equal(
    composed.milestones.some((row) => row.expectationId === "prior-start"),
    false,
  );
  assert.equal(composed.milestones.some((row) => row.expectationId === "s07-start"), true);
});

test("an upcoming-only assignment does not offer Record Start", () => {
  const locations = [
    {
      unitSpaceId: "s07",
      unitId: "front-park",
      label: "2C Front Park",
      sortOrder: 0,
      roomNumber: null,
      spaceName: "2C Front Park",
      unitName: "2C Front Park",
    },
  ];
  const composed = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: false,
    currentAssignment: null,
    upcomingAssignment: assignment({
      id: "later",
      status: "PUBLISHED",
      startsAt: new Date("2026-12-14T18:00:00.000Z"),
    }),
    assignmentLocations: locations,
    spaceRefs: spaceRefsFromAssignmentLocations(locations, "dietary"),
    states: [room()],
    templateEvidence: [
      {
        requirementKey: "form-s07",
        state: "DUE",
        stateLabel: "Due now",
        operationalDateKey: "2026-12-14",
        templateId: "t1",
        templateStableKey: "temp",
        templateVersion: 1,
        templateName: "Room temperature",
        purposeType: "LOG",
        scheduleKind: "FIXED_DAILY_WINDOW",
        cycleStableKey: null,
        cycleLabel: null,
        windowStartLocal: "12:00",
        windowEndLocal: "13:00",
        windowStartsAt: NOW,
        windowEndsAt: new Date("2026-12-14T18:00:00.000Z"),
        unitId: "front-park",
        spaceId: "s07",
        assetId: null,
        assetType: null,
        spaceType: "SERVERY",
        recordId: null,
        recordStatus: null,
        fields: [],
        instructions: null,
      },
    ],
    evaluatedAt: NOW,
    timeZone: "America/New_York",
  });
  const view = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "space",
    landingUnitId: "front-park",
    spaceId: "s07",
    timezone: "America/New_York",
  });
  const start = view.evidenceGroups
    .flatMap((group) => group.items)
    .find((item) => item.actionLabel === "Start");
  assert.equal(start, undefined);
});

test("a revised Key Point keeps the configured plan beside the revision", () => {
  const revised = room();
  revised.milestones.items[0]!.timing.adjusted = "12:15";
  revised.milestones.items[0]!.timing.expectedToday = "12:15";
  const locations = [
    {
      unitSpaceId: "s07",
      unitId: "front-park",
      label: "2C Front Park",
      sortOrder: 0,
      roomNumber: null,
      spaceName: "2C Front Park",
      unitName: "2C Front Park",
    },
  ];
  const composed = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    currentAssignment: assignment(),
    upcomingAssignment: null,
    assignmentLocations: locations,
    spaceRefs: spaceRefsFromAssignmentLocations(locations, "dietary"),
    states: [revised],
    templateEvidence: [],
    evaluatedAt: NOW,
    timeZone: "America/New_York",
  });
  assert.equal(composed.milestones[0]?.configuredLocal, "12:00");
  assert.equal(composed.milestones[0]?.adjustedLocal, "12:15");
  const view = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "space",
    landingUnitId: "front-park",
    spaceId: "s07",
    timezone: "America/New_York",
    clockUnavailable: true,
  });
  assert.equal(view.next?.plannedTimeLabel, "12:00 PM");
  assert.equal(view.next?.revisedTimeLabel, "12:15 PM");
  assert.equal(view.clockUnavailable, true);
});

test("Second side after a recorded start does not use the service-start action label", () => {
  const after = room();
  after.milestones.items[0]!.timing.actual = "12:03";
  after.milestones.items[0]!.timing.recordedAt = NOW;
  after.milestones.items[0]!.statusKey = "completed";
  after.milestones.items.push({
    kind: "KEY_TIME",
    label: "Second side",
    cycleStableKey: "second",
    statusKey: "upcoming",
    canonical: true,
    acceptsCompletion: true,
    timing: {
      configured: "12:30",
      adjusted: null,
      expectedToday: "12:30",
      actual: null,
      recordedAt: null,
    },
    occurrence: {
      expectationId: "s07-second",
      serviceDate: "2026-12-14",
      cycleId: "second",
      cycleVersion: 1,
      keyTimeGroupId: "second-group",
      departmentId: "dietary",
      occurrenceKey: "key-point:2026-12-14:s07-second",
    },
  });
  const locations = [
    {
      unitSpaceId: "s07",
      unitId: "front-park",
      label: "2C Front Park",
      sortOrder: 0,
      roomNumber: null,
      spaceName: "2C Front Park",
      unitName: "2C Front Park",
    },
  ];
  const composed = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    currentAssignment: assignment(),
    upcomingAssignment: null,
    assignmentLocations: locations,
    spaceRefs: spaceRefsFromAssignmentLocations(locations, "dietary"),
    states: [after],
    templateEvidence: [],
    evaluatedAt: NOW,
    timeZone: "America/New_York",
  });
  const view = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "space",
    landingUnitId: "front-park",
    spaceId: "s07",
    timezone: "America/New_York",
  });
  assert.equal(view.next?.label, "Second side");
  assert.equal(view.next?.actionLabel, "Start");
  assert.equal(view.next?.plannedTimeLabel, "12:30 PM");
});
