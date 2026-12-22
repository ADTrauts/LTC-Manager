/**
 * Brief 3B — room-scoped Employee Job Flow presentation.
 * Permanent coverage for the five #91 failures.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { composeEmployeeRuntimeFlow } from "./compose";
import { presentEmployeeRuntimeExperience } from "./present";
import { spaceRefsFromAssignmentLocations } from "./assigned-spaces";
import type { JobFlowAssignmentSnapshot } from "@/lib/dietary-job-flow/types";
import { emptyLocationProgram } from "@/lib/department-administration/location-program";
import {
  DEFERRED_READINESS,
  withRuntimeLocationAnswers,
  type RuntimeLocationState,
} from "@/lib/runtime-location-state";

const NOW = new Date("2026-12-14T17:08:00.000Z");
const DAY = "2026-12-14";

function assignment(): JobFlowAssignmentSnapshot {
  return {
    id: "shift",
    roleKey: "SERVER",
    roleLabel: "Server",
    unitId: "front-park",
    unitName: "2C Front Park",
    startsAt: new Date("2026-12-14T12:00:00.000Z"),
    endsAt: new Date("2026-12-15T00:30:00.000Z"),
    status: "ACTIVE",
    scopeKind: "SPACES",
    locationLabels: ["2C Front Park", "2C Pantry"],
  };
}

function state(input: {
  spaceId: string;
  name: string;
  operation: string;
  nextLabel: string | null;
  nextAt: Date | null;
  overdueStart?: boolean;
}): RuntimeLocationState {
  return withRuntimeLocationAnswers({
    identity: {
      location: {
        kind: "SPACE",
        spaceId: input.spaceId,
        unitId: "front-park",
        departmentId: "dietary",
        facilityId: "demo",
      },
      displayName: input.name,
      hierarchy: {
        facilityName: "Sample",
        departmentName: "Food",
        floorName: "2",
        neighborhoodName: "2C",
        unitName: "2C Front Park",
        spaceName: input.name,
      },
      physical: { roomTypeKey: "SERVERY", roomTypeLabel: "Servery" },
    },
    asOf: { now: NOW, operationalDateKey: DAY, timezone: "America/New_York" },
    program: {
      locationProgram: emptyLocationProgram({
        departmentId: "dietary",
        departmentName: "Food",
        spaceId: input.spaceId,
        name: input.name,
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
        cycleStableKey: input.operation.toLowerCase(),
        cycleVersion: 1,
        label: input.operation,
        hierarchyLabel: input.operation,
        cycleLabel: input.operation,
        phaseLabel: "Service",
        window: { start: "10:00", end: "15:00" },
        timing: { configured: "10:00", adjusted: null, expectedToday: "10:00", actual: null, recordedAt: null },
      },
      upcoming: null,
      provenance: "NEW_PERIOD_KEY_TIME",
    },
    coverage: { availability: "evaluated", planLifecycle: "RUNTIME_VISIBLE", slots: [] },
    milestones: {
      items: input.overdueStart
        ? [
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
                expectationId: `${input.spaceId}-start`,
                serviceDate: DAY,
                cycleId: "start",
                cycleVersion: 1,
                keyTimeGroupId: "start-group",
                departmentId: "dietary",
                occurrenceKey: `key-point:${DAY}:${input.spaceId}-start`,
              },
            },
          ]
        : [],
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
    next:
      input.nextLabel && input.nextAt
        ? { kind: "key_time", at: input.nextAt, label: input.nextLabel, sourceId: `${input.spaceId}-next` }
        : null,
    asOf: { now: NOW, operationalDateKey: DAY, timezone: "America/New_York" },
  });
}

function flow(states: RuntimeLocationState[]) {
  const locations = states.map((row, sortOrder) => ({
    unitSpaceId: row.identity.location.spaceId,
    unitId: "front-park",
    label: row.identity.displayName,
    sortOrder,
    roomNumber: null,
    spaceName: row.identity.displayName,
    unitName: "2C Front Park",
  }));
  return composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: true,
    currentAssignment: assignment(),
    upcomingAssignment: null,
    assignmentLocations: locations,
    spaceRefs: spaceRefsFromAssignmentLocations(locations, "dietary"),
    states,
    templateEvidence: [],
    evaluatedAt: NOW,
    timeZone: "America/New_York",
  });
}

test("a room keeps Lunch when another assigned room has a different operation", () => {
  const composed = flow([
    state({
      spaceId: "s07",
      name: "2C Front Park",
      operation: "Lunch",
      nextLabel: "Second side",
      nextAt: new Date("2026-12-14T17:30:00.000Z"),
    }),
    state({
      spaceId: "annex",
      name: "2C Pantry",
      operation: "Pantry",
      nextLabel: "Pantry only",
      nextAt: new Date("2026-12-14T17:14:00.000Z"),
    }),
  ]);
  const neighborhood = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "neighborhood",
    landingUnitId: "front-park",
    timezone: "America/New_York",
  });
  const room = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "space",
    landingUnitId: "front-park",
    spaceId: "s07",
    timezone: "America/New_York",
  });
  assert.equal(neighborhood.operationLabel, "2 active operations");
  assert.equal(room.operationLabel, "Lunch");
  assert.equal(room.locationNext?.label, "Second side");
  assert.equal(room.locationNext?.timeLabel, "12:30 PM");
});

test("a quiet room does not inherit another room's event", () => {
  const composed = flow([
    state({
      spaceId: "s07",
      name: "2C Front Park",
      operation: "Lunch",
      nextLabel: null,
      nextAt: null,
    }),
    state({
      spaceId: "annex",
      name: "2C Pantry",
      operation: "Pantry",
      nextLabel: "Pantry only",
      nextAt: new Date("2026-12-14T17:14:00.000Z"),
    }),
  ]);
  const room = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "space",
    landingUnitId: "front-park",
    spaceId: "s07",
    timezone: "America/New_York",
  });
  assert.equal(room.locationNext, null);
});

test("an overdue required Key Point is named on the assigned room row", () => {
  const composed = flow([
    state({
      spaceId: "s07",
      name: "2C Front Park",
      operation: "Lunch",
      nextLabel: "Second side",
      nextAt: new Date("2026-12-14T17:30:00.000Z"),
      overdueStart: true,
    }),
  ]);
  const view = presentEmployeeRuntimeExperience({
    flow: composed,
    grain: "neighborhood",
    landingUnitId: "front-park",
    timezone: "America/New_York",
  });
  assert.match(view.assignedSpaces[0]?.attentionLabel ?? "", /Service started/);
  assert.doesNotMatch(view.assignedSpaces[0]?.attentionLabel ?? "", /no work currently due/i);
});

test("an equal opaque id from another domain does not steal the Food Temperature destination", () => {
  const composed = flow([
    state({
      spaceId: "s07",
      name: "2C Front Park",
      operation: "Lunch",
      nextLabel: null,
      nextAt: null,
    }),
  ]);
  const food = {
    ownerKind: "RECORD_REQUIREMENT" as const,
    ownerId: "shared-id",
    place: { unitId: "front-park", spaceId: "s07", assetId: null },
    time: {
      windowStartsAt: NOW,
      windowEndsAt: NOW,
      dueAt: NOW,
      windowStartLocal: "12:00",
      windowEndLocal: "12:15",
    },
    ownerState: "DUE",
    attention: "due_now" as const,
    label: "Food Temperature",
    href: "/staffing/logs/open?attachmentId=attachment-s07&requirementKey=shared-id&spaceId=s07",
    acceptsCompletion: true,
  };
  const repair = {
    ...food,
    ownerKind: "WORK_ORDER" as const,
    ownerState: "COMPLETED",
    attention: "completed" as const,
    label: "Closed repair",
    href: "/repairs/closed-repair",
    acceptsCompletion: false,
  };
  for (const items of [
    [repair, food],
    [food, repair],
  ]) {
    const view = presentEmployeeRuntimeExperience({
      flow: { ...composed, items, next: { kind: "due_evidence", label: "Food Temperature", spaceId: "s07", sourceId: "shared-id" } },
      grain: "space",
      landingUnitId: "front-park",
      spaceId: "s07",
      timezone: "America/New_York",
    });
    assert.equal(view.next?.label, "Food Temperature");
    assert.equal(view.next?.href, food.href);
  }
});
