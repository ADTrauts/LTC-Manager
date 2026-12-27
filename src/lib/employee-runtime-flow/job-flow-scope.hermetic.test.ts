/**
 * Brief 3B — room-scoped Employee Job Flow presentation.
 * Permanent coverage for the five #91 failures.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { jobFlowItemFromHarborEvidence } from "./job-flow-item";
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

function selectedFlow() {
  return flow([state({
    spaceId: "s07", name: "2C Front Park", operation: "Lunch",
    nextLabel: null, nextAt: null, overdueStart: true,
  })]);
}

function roomNext(value: ReturnType<typeof flow>, grain: "space" | "neighborhood" = "space") {
  return presentEmployeeRuntimeExperience({
    flow: value, grain, spaceId: grain === "space" ? "s07" : null,
    landingUnitId: "front-park", timezone: "America/New_York",
  }).next;
}

test("the assigned room explains the chosen Key Point using the same dated snapshot", () => {
  const value = selectedFlow();
  const next = roomNext(value);
  assert.equal(next?.expectationId, "s07-start");
  assert.equal(next?.explanation?.observedMs, NOW.getTime());
  assert.match(next?.explanation?.reason ?? "", /Key Point is overdue/);
  assert.equal(roomNext(value, "neighborhood")?.explanation, undefined);
  for (const changed of [
    { ...value, currentAssignment: null },
    { ...value, currentAssignment: { ...assignment(), endsAt: NOW } },
    { ...value, currentAssignment: { ...assignment(), startsAt: new Date(NOW.getTime() + 1) } },
    { ...value, evaluatedAt: undefined },
    { ...value, device: { ...value.device, mismatch: true } },
    { ...value, offline: { ...value.offline, stale: true } },
    { ...value, responsibility: { ...value.responsibility, assignedSpaceIds: [] } },
    { ...value, items: [...value.items, ...value.items] },
    ...[{ actualLocal: "12:03" }, { spaceId: "other" }, { expectationId: "wrong" },
      { serviceDate: "2026-12-13" }, { acceptsCompletion: false }, { effectiveAt: null },
      { statusKey: "recorded" }].map(patch => ({
        ...value, milestones: value.milestones.map(row => ({ ...row, ...patch })),
      })),
  ]) assert.equal(roomNext(changed)?.explanation, undefined);
});

test("only the exact open Record can explain its place in the room queue", () => {
  const value = selectedFlow();
  const row: typeof value.evidence[number] = {
    attachmentId: "a", requirementKey: "r", displayName: "Food temperature", spaceId: "s07",
    productState: "DUE", category: "due_now", serviceDate: DAY, timelineMode: "operational",
    recordId: null, href: null, catalogStableKey: null, acceptsCompletion: true,
    window: { start: "12:00", end: "12:30", endsAt: new Date("2026-12-14T17:30:00Z") },
  };
  const item = jobFlowItemFromHarborEvidence(row);
  const both = { ...value, evidence: [row], items: [item, ...value.items] };
  assert.match(roomNext(both)?.explanation?.reason ?? "", /Key Point/);
  const only = { ...both, items: [item] };
  assert.match(roomNext(only)?.explanation?.reason ?? "", /Record check is due/);
  assert.equal(roomNext({ ...only, evidence: [row, row] })?.explanation, undefined);
  assert.equal(roomNext({ ...only, items: [{ ...item, href: "/staffing/logs/open?attachmentId=other" }] })?.explanation, undefined);
  for (const change of [
    { recordId: "saved" }, { reviewRequired: true }, { acceptsCompletion: false },
    { serviceDate: "2026-12-13" }, { timelineMode: "forecast" as const },
    { spaceId: "other" }, { requirementKey: "different" },
  ]) {
    const changed = { ...only, evidence: [{ ...row, ...change }] };
    assert.equal(roomNext(changed)?.explanation, undefined);
  }
});
