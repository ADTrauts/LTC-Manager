import assert from "node:assert/strict";
import test from "node:test";

import type { EvidenceRequirement } from "@/lib/operational-evidence/types";
import { describeKeyTimeStatus } from "@/lib/operational-cycles/key-time-day-expectation";
import type { KeyTimeDayTiming } from "@/lib/operational-cycles/key-time-day-expectation";
import { selectCurrentDayKeyTimeGroups } from "@/lib/operational-cycles/present-run-operation";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import type { RunDepartmentOperationPresentation } from "@/lib/operational-cycles/present-run-operation";
import { presentTimeline } from "@/lib/dashboard/cards/present";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";
import { establishedKeyPointOccurrenceKey } from "@/lib/timeline";

import { parseFacilityLocalScheduledStartOnDate } from "@/lib/operational-time";
import { composeRuntimeLocationStates } from "@/lib/runtime-location-state";

import { composeEmployeeRuntimeFlow } from "./compose";
import { composeJobFlowItems, jobFlowItemFromMilestone, type JobFlowWorkOrderSource } from "./job-flow-item";
import { resolveEmployeeNextAction } from "./next-action";
import { offlineActionForJobFlowItem } from "./serialize-offline";
import { presentEmployeeRuntimeExperience } from "./present";
import type { EmployeeRuntimeMilestone } from "./types";

const DATE = "2026-12-14";
const LOCATIONS = Array.from({ length: 17 }, (_, index) => `s${index}`);

function cycle(): OperationalCycleDefinition {
  return {
    id: "c",
    stableKey: "start",
    parentStableKey: "lunch",
    nodeKind: "KEY_TIME",
    version: 4,
    label: "Lunch start",
    description: null,
    cycleType: "CUSTOM",
    displaySequence: 1,
    startLocal: null,
    endLocal: null,
    overnight: false,
    applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    effectiveTo: null,
    mealType: null,
    locationMode: "EXPLICIT_UNITS",
    locationInheritFromParent: false,
    expectedMilestones: [],
    status: "PUBLISHED",
    unitIds: ["u"],
    spaceIds: LOCATIONS,
    milestoneTimes: [],
    keyTimeGroups: [{ id: "g", dueLocal: "12:00", spaceIds: LOCATIONS }],
    occurrenceTracking: "REQUIRED",
  };
}

function timing(spaceId: string, actualDueLocal: string | null): KeyTimeDayTiming {
  return {
    expectationId: `exp-${spaceId}`,
    spaceId,
    cycleId: "c",
    cycleStableKey: "start",
    cycleVersion: 4,
    cycleLabel: "Lunch start",
    parentCycleLabel: "Lunch",
    displayPath: "Lunch → Lunch start",
    keyTimeGroupId: "g",
    configuredDueLocal: "12:00",
    adjustedDueLocal: null,
    expectedToday: "12:00",
    actualDueLocal,
    completedAt: actualDueLocal ? new Date(`${DATE}T17:03:00.000Z`) : null,
    adjustedAt: null,
    occurrenceTracking: "REQUIRED",
  };
}

function locationState(statusKey: string, actual: string | null): RuntimeLocationState {
  const occurrenceKey = establishedKeyPointOccurrenceKey({
    serviceDate: DATE,
    expectationId: "exp-s7",
  });
  return {
    identity: {
      location: { kind: "SPACE", spaceId: "s7", unitId: "u", departmentId: "dietary", facilityId: "fac" },
      displayName: "2C Servery",
      hierarchy: {
        facilityName: "Front Park",
        departmentName: "Food and Nutrition",
        floorName: null,
        neighborhoodName: null,
        unitName: "2C",
        spaceName: "2C Servery",
      },
      physical: { roomTypeKey: null, roomTypeLabel: null },
    },
    operation: {
      state: "ACTIVE",
      current: {
        cycleStableKey: "lunch",
        cycleVersion: 4,
        label: "Lunch",
        hierarchyLabel: "Lunch",
        cycleLabel: "Lunch",
        phaseLabel: null,
        window: { start: "11:00", end: "13:00" },
        timing: {
          configured: "11:00",
          adjusted: null,
          expectedToday: "11:00",
          actual: null,
          recordedAt: null,
        },
      },
      upcoming: null,
      provenance: "NEW_PERIOD_KEY_TIME",
    },
    milestones: {
      items: [
        {
          kind: "KEY_TIME",
          cycleStableKey: "start",
          label: "Lunch start",
          canonical: true,
          statusKey: statusKey as "overdue",
          timing: {
            configured: "12:00",
            expectedToday: "12:00",
            adjusted: null,
            actual,
            recordedAt: actual ? new Date(`${DATE}T17:03:00.000Z`) : null,
          },
          occurrence: {
            expectationId: "exp-s7",
            serviceDate: DATE,
            cycleId: "c",
            cycleVersion: 4,
            keyTimeGroupId: "g",
            departmentId: "dietary",
            occurrenceKey,
          },
        },
      ],
    },
    assets: { assets: [], issuesAffectingOperation: [], openIssues: [] },
    next: {
      kind: "key_time",
      at: new Date("2026-12-14T17:30:00.000Z"),
      label: "Second side",
      sourceId: "second-side",
    },
    asOf: {
      now: new Date("2026-12-14T17:08:00.000Z"),
      operationalDateKey: DATE,
      timezone: "America/New_York",
    },
  } as RuntimeLocationState;
}

function presentLunch(actual: string | null) {
  const rows = LOCATIONS.map((spaceId, index) =>
    timing(spaceId, index === 7 ? actual : index === 2 ? null : "12:00"),
  );
  const groups = selectCurrentDayKeyTimeGroups([cycle()], rows, "12:08", undefined, DATE);
  const department = presentTimeline({
    presentation: {
      keyTimeSummaries: groups.map((group) => ({
        label: group.label,
        dueLabel: group.dueLabel,
        completed: group.completed,
        total: group.total,
        overdue: group.overdue,
        occurrenceKey: group.occurrenceKey,
      })),
    } as RunDepartmentOperationPresentation,
    summary: null,
    mode: "full",
  });
  const status = describeKeyTimeStatus({
    configuredDueLocal: "12:00",
    adjustedDueLocal: null,
    actualDueLocal: actual,
    nowLocalHhMm: "12:08",
    occurrenceTracking: "REQUIRED",
  });
  const flow = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: false,
    templateEvidence: [],
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: "u",
      unitName: "2C",
      scopeKind: "SPACES",
      status: "ACTIVE",
      startsAt: new Date("2026-12-14T12:00:00.000Z"),
      endsAt: new Date("2026-12-15T00:30:00.000Z"),
    },
    upcomingAssignment: null,
    assignmentLocations: [
      {
        unitSpaceId: "s7",
        unitId: "u",
        label: "2C Servery",
        sortOrder: 0,
        roomNumber: null,
        spaceName: "2C Servery",
        unitName: "2C",
      },
    ],
    spaceRefs: [{ spaceId: "s7", departmentId: "dietary", unitId: "u", displayName: "2C Servery" }],
    states: [locationState(status.key, actual)],
  });
  const view = presentEmployeeRuntimeExperience({
    flow,
    grain: "space",
    spaceId: "s7",
    landingUnitId: "u",
    timezone: "America/New_York",
  });
  return { groups, department, status, flow, view };
}

test("a late lunch completion counts once and leaves the employee execution queue", () => {
  const missing = presentLunch(null);
  const onTime = presentLunch("12:00");
  const late = presentLunch("12:03");

  assert.equal(missing.status.key, "overdue");
  assert.equal(missing.groups[0]?.completed, 15);
  assert.equal(missing.groups[0]?.overdue, 2);
  assert.equal(missing.view.next?.label, "Lunch start");

  assert.equal(onTime.status.key, "completed_on_time");
  assert.equal(onTime.groups[0]?.completed, 16);
  assert.equal(onTime.groups[0]?.overdue, 1);
  assert.equal(onTime.view.next?.label, "Second side");

  assert.equal(late.status.key, "completed_late");
  assert.equal(late.groups[0]?.completed, 16);
  assert.equal(late.groups[0]?.total, 17);
  assert.equal(late.groups[0]?.overdue, 1);
  assert.equal(late.department.state, "ready");
  if (late.department.state === "ready") {
    assert.equal(late.department.model.lines[0]?.detail, "16 of 17 · 12:00 PM");
    assert.equal(late.department.model.lines[0]?.id, "key-point-group:2026-12-14:c:g");
    assert.notEqual(late.department.model.lines[0]?.id, late.department.model.lines[0]?.title);
  }
  assert.equal(late.view.next?.label, "Second side");
  assert.equal(late.view.locationNext?.label, "Second side");
  const item = late.flow.items.find((row) => row.ownerKind === "OPERATING_RHYTHM_KEY_POINT");
  assert.equal(item?.ownerId, "key-point:2026-12-14:exp-s7");
  assert.equal(item?.ownerState, "completed_late");
  assert.equal(item?.attention, "completed");
  assert.equal(item?.reviewRequired, true);
  assert.equal(late.view.milestones.some((row) => row.label === "Lunch start"), false);
  assert.equal(offlineActionForJobFlowItem(item!), null);
});

test("a separately required follow-up stays actionable after late completion", () => {
  const milestone: EmployeeRuntimeMilestone = {
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Lunch start",
    statusKey: "completed_late",
    cycleStableKey: "start",
    serviceDate: DATE,
    expectationId: "exp-s7",
    expectedLocal: "12:00",
    actualLocal: "12:03",
  };
  const followUp = {
    requirementKey: "corrective-temp",
    state: "NEEDS_REVIEW",
    stateLabel: "Needs review",
    operationalDateKey: DATE,
    templateId: "tpl",
    templateStableKey: "temp",
    templateVersion: 1,
    templateName: "Corrective temperature",
    purposeType: "LOG",
    scheduleKind: "ONCE_PER_OPERATIONAL_DATE",
    cycleStableKey: null,
    cycleLabel: null,
    windowStartLocal: null,
    windowEndLocal: null,
    windowStartsAt: null,
    windowEndsAt: null,
    unitId: "u",
    spaceId: "s7",
    assetId: null,
    assetType: null,
    spaceType: null,
    recordId: null,
    recordStatus: null,
    fields: [],
    instructions: null,
  } as EvidenceRequirement;
  const items = composeJobFlowItems({ milestones: [milestone, milestone], templateEvidence: [followUp] });
  assert.equal(items.filter((row) => row.ownerKind === "OPERATING_RHYTHM_KEY_POINT").length, 1);
  const next = resolveEmployeeNextAction({
    items,
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: "u",
      unitName: "2C",
      status: "ACTIVE",
      startsAt: null,
      endsAt: null,
    },
    upcomingAssignment: null,
    locationNext: null,
  });
  assert.equal(next.label, "Corrective temperature");
  assert.notEqual(next.label, "Lunch start");
});

test("equally urgent work orders use the earliest effective time, then stable identity", () => {
  const orders: JobFlowWorkOrderSource[] = [
    {
      id: "Z check",
      repairCode: "Z check",
      title: "Z check",
      status: "ASSIGNED",
      unitId: "u",
      spaceId: "s7",
      assetId: null,
      pmOccurrenceId: null,
      workOrderKind: "REPAIR",
      dueAt: new Date("2026-12-14T17:30:00.000Z"),
      priority: "HIGH",
    },
    {
      id: "A check",
      repairCode: "A check",
      title: "A check",
      status: "ASSIGNED",
      unitId: "u",
      spaceId: "s7",
      assetId: null,
      pmOccurrenceId: null,
      workOrderKind: "REPAIR",
      dueAt: new Date("2026-12-14T19:30:00.000Z"),
      priority: "HIGH",
    },
  ];
  const next = resolveEmployeeNextAction({
    items: composeJobFlowItems({ workOrders: orders }),
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: "u",
      unitName: "2C",
      status: "ACTIVE",
      startsAt: null,
      endsAt: null,
    },
    upcomingAssignment: null,
    locationNext: null,
  });
  assert.equal(next.label, "Z check");

  const emergencyFirst = resolveEmployeeNextAction({
    items: composeJobFlowItems({
      workOrders: [
        { ...orders[0]!, priority: "ROUTINE" },
        { ...orders[1]!, id: "A check", title: "A check", priority: "EMERGENCY" },
      ],
    }),
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: "u",
      unitName: "2C",
      status: "ACTIVE",
      startsAt: null,
      endsAt: null,
    },
    upcomingAssignment: null,
    locationNext: null,
  });
  assert.equal(emergencyFirst.label, "A check");

  const undated = resolveEmployeeNextAction({
    items: composeJobFlowItems({
      workOrders: [
        { ...orders[1]!, id: "zzz", title: "A check", dueAt: null, priority: "HIGH" },
        { ...orders[0]!, id: "aaa", title: "Z check", dueAt: null, priority: "HIGH" },
      ],
    }),
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: "u",
      unitName: "2C",
      status: "ACTIVE",
      startsAt: null,
      endsAt: null,
    },
    upcomingAssignment: null,
    locationNext: null,
  });
  assert.equal(undated.label, "Z check");
  assert.equal(undated.sourceId, "aaa");
});

test("a superseded v3 lunch stays out of the employee queue after v4 is completed", () => {
  const published = cycle();
  const retired: OperationalCycleDefinition = {
    ...published,
    id: "c3",
    version: 3,
    status: "RETIRED",
    effectiveTo: new Date("2026-12-13T00:00:00.000Z"),
    keyTimeGroups: [{ id: "g3", dueLocal: "12:00", spaceIds: LOCATIONS }],
  };
  const rows = LOCATIONS.map((spaceId, index) =>
    timing(spaceId, index === 7 ? "12:03" : index === 2 ? null : "12:00"),
  );
  const superseded = {
    ...timing("s7", null),
    expectationId: "exp-v3",
    cycleId: "c3",
    cycleVersion: 3,
    keyTimeGroupId: "g3",
  };
  const groups = selectCurrentDayKeyTimeGroups(
    [retired, published],
    [...rows, superseded],
    "12:08",
    undefined,
    DATE,
    DATE,
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.completed, 16);
  assert.equal(groups[0]?.total, 17);
  assert.equal(groups[0]?.cycleId, "c");

  const now = new Date("2026-12-14T17:08:00.000Z");
  const state = composeRuntimeLocationStates({
    facilityId: "fac",
    facilityName: "Harbor",
    now,
    operationalDateKey: DATE,
    timezone: "America/New_York",
    nowLocalHhMm: "12:08",
    operationalAssignmentsEnabled: false,
    spaces: [{
      spaceId: "s7",
      name: "2C Servery",
      unitId: "u",
      unitName: "2C",
      departmentId: "dietary",
      departmentKey: "DIETARY",
      departmentLabel: "Dietary",
      floorName: null,
      neighborhoodName: null,
      roomTypeKey: null,
      roomTypeLabel: null,
      facilityRoomTypeId: null,
    }],
    runModelsByDepartmentId: new Map([[
      "dietary",
      {
        cycles: [retired, published],
        timings: [...rows, superseded],
        provenance: "NEW_PERIOD_KEY_TIME",
        timezone: "America/New_York",
        operationalDateKey: DATE,
        now,
        nowLocalHhMm: "12:08",
      },
    ]]),
    coverageTemplatesByDepartmentId: new Map(),
    coveragePlanByDepartmentId: new Map(),
    assignmentsByDepartmentId: new Map(),
    evidenceBySpaceId: new Map(),
    assetsBySpaceId: new Map(),
    issuesBySpaceId: new Map(),
    serveryEventsByUnitId: new Map(),
    programsBySpaceId: new Map(),
  })[0]!;
  assert.equal(state.milestones.items.some((item) => item.occurrence?.expectationId === "exp-v3"), false);
  assert.equal(
    state.milestones.items.find((item) => item.occurrence?.expectationId === "exp-s7")?.statusKey,
    "completed_late",
  );
  const flow = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: false,
    templateEvidence: [],
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: "u",
      unitName: "2C",
      scopeKind: "SPACES",
      status: "ACTIVE",
      startsAt: now,
      endsAt: new Date("2026-12-15T00:30:00.000Z"),
    },
    upcomingAssignment: null,
    assignmentLocations: [{
      unitSpaceId: "s7",
      unitId: "u",
      label: "2C Servery",
      sortOrder: 0,
      roomNumber: null,
      spaceName: "2C Servery",
      unitName: "2C",
    }],
    spaceRefs: [{ spaceId: "s7", departmentId: "dietary", unitId: "u", displayName: "2C Servery" }],
    states: [state],
  });
  assert.equal(flow.items.some((row) => row.ownerId.endsWith("exp-v3")), false);
  assert.notEqual(flow.next.label, "Lunch start");
});

test("an earlier upcoming Key Point wins over a later adjusted Key Point", () => {
  const second = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Second side",
    statusKey: "upcoming",
    cycleStableKey: "second",
    serviceDate: DATE,
    expectationId: "exp-second",
    expectedLocal: "12:30",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("12:30", DATE, "America/New_York"),
  });
  const adjusted = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Adjusted Key Point",
    statusKey: "adjusted",
    cycleStableKey: "adjusted",
    serviceDate: DATE,
    expectationId: "exp-adjusted",
    expectedLocal: "14:30",
    adjustedLocal: "14:30",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("14:30", DATE, "America/New_York"),
  });
  const next = resolveEmployeeNextAction({
    items: [adjusted, second],
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: "u",
      unitName: "2C",
      status: "ACTIVE",
      startsAt: null,
      endsAt: null,
    },
    upcomingAssignment: null,
    locationNext: null,
  });
  assert.equal(next.label, "Second side");
  assert.equal(next.sourceId, "key-point:2026-12-14:exp-second");
  assert.notEqual(next.sourceId, "key-point:2026-12-14:exp-adjusted");
});

test("an elapsed untracked marker does not take the next slot from Second side", () => {
  const evaluatedAt = new Date("2026-12-14T17:08:00.000Z");
  const marker = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Morning marker",
    statusKey: "upcoming",
    cycleStableKey: "am",
    serviceDate: DATE,
    expectationId: "exp-am",
    expectedLocal: "07:00",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("07:00", DATE, "America/New_York"),
  });
  const second = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Second side",
    statusKey: "upcoming",
    cycleStableKey: "second",
    serviceDate: DATE,
    expectationId: "exp-second",
    expectedLocal: "12:30",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("12:30", DATE, "America/New_York"),
  });
  const adjusted = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Adjusted Key Point",
    statusKey: "adjusted",
    cycleStableKey: "adjusted",
    serviceDate: DATE,
    expectationId: "exp-adjusted",
    expectedLocal: "14:30",
    adjustedLocal: "14:30",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("14:30", DATE, "America/New_York"),
  });
  const assignment = {
    id: "shift",
    roleKey: "SERVER",
    roleLabel: "Server",
    unitId: "u",
    unitName: "2C",
    status: "ACTIVE" as const,
    startsAt: null,
    endsAt: null,
  };
  const alone = resolveEmployeeNextAction({
    items: [marker],
    currentAssignment: assignment,
    upcomingAssignment: null,
    locationNext: null,
    evaluatedAt,
  });
  assert.equal(alone.kind, "none");
  assert.notEqual(alone.sourceId, "key-point:2026-12-14:exp-am");
  const next = resolveEmployeeNextAction({
    items: [adjusted, marker, second],
    currentAssignment: assignment,
    upcomingAssignment: null,
    locationNext: null,
    evaluatedAt,
  });
  assert.equal(next.label, "Second side");
  assert.equal(next.sourceId, "key-point:2026-12-14:exp-second");
});

test("a future informational Key Point does not take the next slot or a Start link", () => {
  const marker = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Service marker",
    statusKey: "upcoming",
    cycleStableKey: "marker",
    serviceDate: DATE,
    expectationId: "exp-marker",
    expectedLocal: "12:15",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("12:15", DATE, "America/New_York"),
    acceptsCompletion: false,
  });
  const second = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Second side",
    statusKey: "upcoming",
    cycleStableKey: "second",
    serviceDate: DATE,
    expectationId: "exp-second",
    expectedLocal: "12:30",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("12:30", DATE, "America/New_York"),
    acceptsCompletion: true,
  });
  const adjusted = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Adjusted Key Point",
    statusKey: "adjusted",
    cycleStableKey: "adjusted",
    serviceDate: DATE,
    expectationId: "exp-adjusted",
    expectedLocal: "14:30",
    adjustedLocal: "14:30",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("14:30", DATE, "America/New_York"),
    acceptsCompletion: true,
  });
  const next = resolveEmployeeNextAction({
    items: [marker, adjusted, second],
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: "u",
      unitName: "2C",
      status: "ACTIVE",
      startsAt: null,
      endsAt: null,
    },
    upcomingAssignment: null,
    locationNext: { spaceId: "s7", label: "Service marker", at: marker.time.dueAt! },
    evaluatedAt: new Date("2026-12-14T17:08:00.000Z"),
  });
  assert.equal(next.label, "Second side");
  assert.equal(next.sourceId, "key-point:2026-12-14:exp-second");
  assert.equal(marker.acceptsCompletion, false);
});

test("a required overdue Key Point still precedes a later upcoming point", () => {
  const evaluatedAt = new Date("2026-12-14T17:08:00.000Z");
  const overdue = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Morning start",
    statusKey: "overdue",
    cycleStableKey: "morning",
    serviceDate: DATE,
    expectationId: "exp-morning",
    expectedLocal: "07:00",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("07:00", DATE, "America/New_York"),
  });
  const second = jobFlowItemFromMilestone({
    spaceId: "s7",
    spaceName: "2C Servery",
    kind: "KEY_TIME",
    label: "Second side",
    statusKey: "upcoming",
    cycleStableKey: "second",
    serviceDate: DATE,
    expectationId: "exp-second",
    expectedLocal: "12:30",
    effectiveAt: parseFacilityLocalScheduledStartOnDate("12:30", DATE, "America/New_York"),
  });
  const next = resolveEmployeeNextAction({
    items: [second, overdue],
    currentAssignment: {
      id: "shift",
      roleKey: "SERVER",
      roleLabel: "Server",
      unitId: "u",
      unitName: "2C",
      status: "ACTIVE",
      startsAt: null,
      endsAt: null,
    },
    upcomingAssignment: null,
    locationNext: null,
    evaluatedAt,
  });
  assert.equal(next.label, "Morning start");
  assert.equal(next.sourceId, "key-point:2026-12-14:exp-morning");
});

test("an unassigned employee does not receive another person's Key Point as next work", () => {
  const flow = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: false,
    currentAssignment: null,
    upcomingAssignment: null,
    assignmentLocations: [],
    spaceRefs: [],
    states: [locationState("overdue", null)],
    templateEvidence: [],
  });
  assert.equal(flow.assignmentAvailability, "no_confirmed_assignment");
  assert.equal(flow.next.kind, "none");
  assert.equal(flow.items.some((row) => row.ownerKind === "OPERATING_RHYTHM_KEY_POINT"), false);
});
