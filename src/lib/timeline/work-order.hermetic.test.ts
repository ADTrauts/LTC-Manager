import assert from "node:assert/strict";
import test from "node:test";

import { assignedWorkOrderHistoryRange, assignedWorkOrderJobFlowQuery } from "@/lib/employee-runtime-flow/load-canonical-contributors";
import { composeJobFlowItems } from "@/lib/employee-runtime-flow/job-flow-item";
import type { JobFlowWorkOrderSource } from "@/lib/employee-runtime-flow/job-flow-item";
import { resolveEmployeeNextAction, resolveRoomNextAction } from "@/lib/employee-runtime-flow/next-action";
import { serializeEmployeeRuntimeJobFlowContext } from "@/lib/employee-runtime-flow/serialize-offline";
import { composeEmployeeRuntimeFlow } from "@/lib/employee-runtime-flow/compose";
import { presentEmployeeRuntimeExperience } from "@/lib/employee-runtime-flow/present";
import { serializeOfflineJobFlowItem } from "@/lib/employee-runtime-flow/serialize-offline";
import { getFacilityLocalTodayWindow } from "@/lib/operational-time";

import { projectRecordRequirement } from "./project-record";
import { projectStaffingResponsibility } from "./project-staffing";
import { projectWorkOrder, workOrderEmployeeAttention } from "./project-work-order";

const ZONE = "America/New_York";
const NOW = new Date("2026-12-15T17:08:00.000Z");

function repair(partial: Partial<JobFlowWorkOrderSource> & Pick<JobFlowWorkOrderSource, "id">): JobFlowWorkOrderSource {
  return {
    repairCode: partial.id,
    title: partial.title ?? partial.id,
    status: "ASSIGNED",
    dueAt: NOW,
    unitId: "unit-2c",
    spaceId: "2C",
    assetId: "cooler",
    pmOccurrenceId: null,
    workOrderKind: "CORRECTIVE",
    priority: "MEDIUM",
    ...partial,
  };
}

function project(row: JobFlowWorkOrderSource, now = NOW) {
  return projectWorkOrder({
    id: row.id,
    status: row.status,
    dueAt: row.dueAt,
    now,
    timeZone: ZONE,
    departmentId: "plant",
    unitId: row.unitId,
    spaceId: row.spaceId,
    assetId: row.assetId,
    assignedEmployeeId: "tech",
    priority: row.priority,
    responseRequirement: row.responseRequirement,
    pmOccurrenceId: row.pmOccurrenceId,
    label: row.title,
    completedAt: row.status === "COMPLETED" ? new Date(+NOW - 60_000) : null,
    cancelledAt: row.status === "CANCELLED" ? new Date(+NOW - 30_000) : null,
  });
}

test("one repair keeps one Timeline identity through deadline, hold, reassignment, and midnight", () => {
  const base = repair({ id: "cooler-repair" });
  const first = project(base, new Date(+NOW - 1));
  const exact = project(base, NOW);
  const after = project(base, new Date(+NOW + 1));
  const held = project({ ...base, status: "ON_HOLD" }, NOW);
  const moved = project(base, new Date("2026-12-16T05:00:00.000Z"));
  const reassigned = projectWorkOrder({
    ...{
      id: base.id,
      status: base.status,
      dueAt: base.dueAt,
      now: NOW,
      timeZone: ZONE,
      departmentId: "plant",
      unitId: base.unitId,
      spaceId: base.spaceId,
      assetId: base.assetId,
      priority: base.priority,
      pmOccurrenceId: null,
      label: base.title,
    },
    assignedEmployeeId: "other-tech",
  });
  for (const projected of [first, exact, after, held, moved, reassigned]) {
    assert.equal(projected.entry.identity.occurrenceKey, "work-order:cooler-repair");
    assert.equal(projected.entry.identity.occurrenceId, "cooler-repair");
    assert.equal(projected.entry.identity.parentRef, "cooler");
    assert.equal(projected.dueAt?.toISOString(), NOW.toISOString());
    assert.equal(projected.entry.timing.effectiveLocal, "12:08");
    assert.equal(projected.entry.acceptsCompletion, false);
  }
  assert.equal(exact.dueState, "OVERDUE");
  assert.equal(first.dueState, "NOT_DUE");
  assert.equal(after.dueState, "OVERDUE");
  assert.equal(workOrderEmployeeAttention({ status: "ASSIGNED", dueAt: NOW, evaluatedAt: new Date(+NOW - 1) }), "upcoming");
  assert.equal(workOrderEmployeeAttention({ status: "ASSIGNED", dueAt: NOW, evaluatedAt: NOW }), "needs_attention");
  assert.equal(workOrderEmployeeAttention({ status: "ASSIGNED", dueAt: new Date(+NOW + 1), evaluatedAt: NOW }), "upcoming");
});

test("a missing deadline stays missing, and a forecast keeps the same key without a writable id", () => {
  const undated = project(repair({ id: "undated", dueAt: null }));
  assert.equal(undated.dueAt, null);
  assert.equal(undated.entry.timing.effectiveInstant, null);
  assert.equal(undated.entry.timing.plannedLocal, null);
  assert.equal(undated.dueState, "NOT_APPLICABLE");
  assert.equal(workOrderEmployeeAttention({ status: "ASSIGNED", dueAt: null, evaluatedAt: NOW }), "upcoming");
  const forecast = projectWorkOrder({
    id: "undated",
    status: "OPEN",
    dueAt: null,
    now: NOW,
    timeZone: ZONE,
    departmentId: "plant",
    unitId: "unit-2c",
    spaceId: null,
    assetId: null,
    assignedEmployeeId: null,
    label: "Forecast repair",
    mode: "forecast",
  });
  assert.equal(forecast.entry.identity.occurrenceKey, "work-order:undated");
  assert.equal(forecast.entry.identity.occurrenceId, null);
  assert.equal(forecast.entry.factKind, "forecast");
  assert.equal(forecast.entry.executionOpen, false);
});

test("cancellation keeps its own timestamp and is not completion", () => {
  const cancelled = project(repair({ id: "stopped", status: "CANCELLED", dueAt: null }));
  const completed = project(repair({ id: "finished", status: "COMPLETED", dueAt: null }));
  assert.equal(cancelled.entry.ownerStatus, "CANCELLED");
  assert.equal(cancelled.entry.ownerStatusLabel, "Cancelled");
  assert.equal(cancelled.entry.timing.recordedAt?.toISOString(), new Date(+NOW - 30_000).toISOString());
  assert.equal(workOrderEmployeeAttention({ status: "CANCELLED", dueAt: null, evaluatedAt: NOW }), "not_applicable");
  assert.equal(workOrderEmployeeAttention({ status: "COMPLETED", dueAt: null, evaluatedAt: NOW }), "completed");
  assert.equal(cancelled.entry.reviewRequired, false);
  assert.equal(completed.entry.reviewRequired, false);
  assert.notEqual(cancelled.entry.identity.occurrenceKey, completed.entry.identity.occurrenceKey);
});

test("a preventive occurrence stays linked and is not the repair identity", () => {
  const generated = project(repair({ id: "from-pm", pmOccurrenceId: "pm-occurrence-9", assetId: "cooler" }));
  assert.equal(generated.entry.identity.occurrenceKey, "work-order:from-pm");
  assert.equal(generated.entry.identity.occurrenceId, "from-pm");
  assert.equal(generated.pmOccurrenceId, "pm-occurrence-9");
  assert.equal(generated.entry.identity.parentRef, "cooler");
});

test("Records, Coverage, and a Work Order keep separate identities", () => {
  const record = projectRecordRequirement({
    requirementKey: "record:cooler-temp:2026-12-15",
    productState: "DUE",
    needsSupervisorReview: false,
    serviceDate: "2026-12-15",
    departmentId: "dietary",
    placeId: "2C",
    attachmentId: "attachment",
    recordId: "record-1",
    label: "Cooler temperature",
  });
  const staffing = projectStaffingResponsibility({
    facilityId: "facility",
    serviceDate: "2026-12-15",
    departmentId: "dietary",
    spaceId: "2C",
    unitId: "unit-2c",
    roleKey: "SERVER",
    roleLabel: "Server",
    cycleStableKey: null,
    state: "UNCOVERED",
    templateId: null,
    templateVersion: null,
    plannedLocal: null,
    effectiveLocal: null,
    effectiveInstant: null,
    fillingAssignments: [],
    absences: [],
  });
  const work = project(repair({ id: "cooler-repair" }));
  const keys = [
    record.identity.occurrenceKey,
    staffing.need.identity.occurrenceKey,
    work.entry.identity.occurrenceKey,
  ];
  assert.equal(new Set(keys).size, 3);
  assert.equal(record.identity.ownerKind, "RECORD_REQUIREMENT");
  assert.equal(staffing.need.identity.ownerKind, "COVERAGE_NEED");
  assert.equal(work.entry.identity.ownerKind, "WORK_ORDER");
  assert.equal(work.entry.acceptsCompletion, false);
  assert.equal(staffing.need.acceptsCompletion, false);
});

test("employee bands follow the deadline, and immediate response does not reorder them", () => {
  const rows = [
    repair({ id: "future", title: "future", dueAt: new Date(+NOW + 3_600_000), priority: "URGENT", responseRequirement: "IMMEDIATE" }),
    repair({ id: "exact", title: "exact", dueAt: NOW, priority: "LOW" }),
    repair({ id: "held", title: "held", status: "ON_HOLD", dueAt: new Date(+NOW - 120_000) }),
    repair({ id: "vendor", title: "vendor", status: "WAITING_ON_VENDOR", dueAt: new Date(+NOW - 120_000) }),
    repair({ id: "unknown", title: "unknown", dueAt: null }),
    repair({ id: "done", title: "done", status: "COMPLETED", dueAt: new Date(+NOW - 360_000) }),
  ];
  const items = composeJobFlowItems({ workOrders: rows, evaluatedAt: NOW });
  const find = (id: string) => items.find((item) => item.ownerId === id);
  assert.equal(items.length, 6);
  assert.equal(find("exact")?.attention, "needs_attention");
  assert.equal(find("future")?.attention, "upcoming");
  assert.equal(find("unknown")?.time.dueAt, null);
  assert.notEqual(find("unknown")?.attention, "due_now");
  assert.equal(find("held")?.attention, "informational");
  assert.equal(find("vendor")?.attention, "informational");
  assert.equal(find("done")?.attention, "completed");
  assert.equal(find("exact")?.occurrenceKey, "work-order:exact");
  assert.equal(find("exact")?.acceptsCompletion, false);
  for (const item of items) assert.equal(serializeOfflineJobFlowItem(item).offlineAction, null);
  const winner = resolveEmployeeNextAction({
    items,
    evaluatedAt: NOW,
    currentAssignment: null,
    upcomingAssignment: null,
    locationNext: null,
  });
  assert.equal(winner.kind, "due_work_order");
  assert.equal(winner.sourceId, "exact");
  const blocked = resolveEmployeeNextAction({
    items: items.filter((item) => item.ownerId === "held" || item.ownerId === "vendor" || item.ownerId === "done"),
    evaluatedAt: NOW,
    currentAssignment: null,
    upcomingAssignment: null,
    locationNext: null,
  });
  assert.equal(blocked.kind, "none");
  const undated = composeJobFlowItems({ workOrders: [repair({ id: "unknown", dueAt: null })], evaluatedAt: NOW });
  assert.equal(undated[0]?.attention, "upcoming");
  assert.equal(
    resolveEmployeeNextAction({
      items: undated,
      evaluatedAt: NOW,
      currentAssignment: null,
      upcomingAssignment: null,
      locationNext: null,
    }).kind,
    "upcoming_work_order",
  );
});

test("equal priorities use the earlier deadline, then the stable repair id", () => {
  const items = composeJobFlowItems({
    workOrders: [
      repair({ id: "b", dueAt: new Date(+NOW - 60_000), priority: "HIGH" }),
      repair({ id: "a", dueAt: new Date(+NOW - 60_000), priority: "HIGH" }),
      repair({ id: "later", dueAt: NOW, priority: "HIGH" }),
    ],
    evaluatedAt: NOW,
  });
  const winner = resolveEmployeeNextAction({
    items,
    evaluatedAt: NOW,
    currentAssignment: null,
    upcomingAssignment: null,
    locationNext: null,
  });
  assert.equal(winner.sourceId, "a");
});

test("an assigned repair stays on Employee Next without a daily Assignment", () => {
  const flow = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: false,
    currentAssignment: null,
    upcomingAssignment: null,
    assignmentLocations: [],
    spaceRefs: [],
    states: [],
    templateEvidence: [],
    workOrders: [repair({ id: "cooler-repair", title: "Repair cooler" })],
    evaluatedAt: NOW,
  });
  assert.equal(flow.next.kind, "due_work_order");
  assert.equal(flow.next.sourceId, "cooler-repair");
  assert.equal(flow.items.some((item) => item.ownerKind === "KEY_POINT"), false);
  const view = presentEmployeeRuntimeExperience({
    flow,
    grain: "neighborhood",
    landingUnitId: "unit-2c",
    timezone: ZONE,
  });
  assert.equal(view.showExecution, false);
  assert.equal(view.workOrders.length, 1);
  assert.equal(view.workOrders[0]?.href, "/repairs/cooler-repair");
  assert.equal(view.workOrders[0]?.actionLabel, "Open");
  assert.equal(view.workOrders[0]?.stateLabel, "Overdue");
  assert.equal(view.next?.href, "/repairs/cooler-repair");
  assert.equal(view.next?.actionLabel, "Open");
  assert.equal(view.milestones.length, 0);
});

test("completed history uses the local day on both 2026 clock changes", () => {
  for (const [date, hours] of [
    ["2026-03-08", 23],
    ["2026-11-01", 25],
  ] as const) {
    const window = getFacilityLocalTodayWindow(ZONE, new Date(`${date}T17:00:00.000Z`));
    const range = assignedWorkOrderHistoryRange({ serviceDayStartsAt: window.start, serviceDayEndsAt: window.end });
    assert.equal(+window.end - +window.start, hours * 3_600_000);
    assert.equal(+range.gte, +window.start);
    assert.equal(+range.lt, +window.end);
  }
});

test("a room Next stays on that room, and cancellation history uses the terminal instant", () => {
  const assignment = {
    id: "daily",
    roleKey: "TECH",
    roleLabel: "Plant",
    unitId: "u",
    unitName: "u",
    startsAt: null,
    endsAt: null,
    status: "ACTIVE",
    scopeKind: "SPACES" as const,
  };
  const workOrders = ["2C", "2A"].map((id) => repair({ id, title: id, spaceId: id }));
  const flow = composeEmployeeRuntimeFlow({
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: false,
    currentAssignment: assignment,
    upcomingAssignment: null,
    assignmentLocations: [],
    spaceRefs: [{ spaceId: "2C", departmentId: "plant", unitId: "u", displayName: "2C" }],
    states: [],
    templateEvidence: [],
    workOrders,
    evaluatedAt: NOW,
    deviceBoundUnitId: "u",
  });
  const room = presentEmployeeRuntimeExperience({ flow, grain: "space", spaceId: "2C", landingUnitId: "u", timezone: ZONE });
  const other = presentEmployeeRuntimeExperience({ flow, grain: "space", spaceId: "2D", landingUnitId: "u", timezone: ZONE });
  const mismatch = presentEmployeeRuntimeExperience({
    flow: composeEmployeeRuntimeFlow({
      operationalAssignmentsEnabled: true,
      canonicalLogsEnabled: false,
      currentAssignment: assignment,
      upcomingAssignment: null,
      assignmentLocations: [],
      spaceRefs: [{ spaceId: "2C", departmentId: "plant", unitId: "u", displayName: "2C" }],
      states: [],
      templateEvidence: [],
      workOrders,
      evaluatedAt: NOW,
      deviceBoundUnitId: "v",
    }),
    grain: "neighborhood",
    landingUnitId: "u",
    timezone: ZONE,
  });
  assert.equal(room.workOrders.length, 1);
  assert.equal(room.workOrders[0]?.id, "2C");
  assert.equal(room.next?.label, "2C");
  assert.equal(room.next?.href, "/repairs/2C");
  assert.equal(other.next, null);
  assert.equal(other.workOrders.some((item) => item.actionLabel === "Open"), false);
  assert.equal(mismatch.deviceMismatch, true);
  assert.equal(mismatch.next, null);
  assert.equal(mismatch.workOrders.some((item) => item.actionLabel === "Open"), false);

  const cancelled = presentEmployeeRuntimeExperience({
    flow: composeEmployeeRuntimeFlow({
      operationalAssignmentsEnabled: true,
      canonicalLogsEnabled: false,
      currentAssignment: null,
      upcomingAssignment: null,
      assignmentLocations: [],
      spaceRefs: [],
      states: [],
      templateEvidence: [],
      workOrders: [repair({ id: "cancel", title: "cancel", status: "CANCELLED", completedAt: NOW })],
      evaluatedAt: NOW,
    }),
    grain: "neighborhood",
    landingUnitId: "u",
    timezone: ZONE,
  });
  assert.equal(cancelled.next, null);
  assert.equal(cancelled.workOrders[0]?.actionLabel, "View");
  assert.match(cancelled.workOrders[0]?.stateLabel ?? "", /cancelled/i);

  const window = getFacilityLocalTodayWindow(ZONE, NOW);
  const query = assignedWorkOrderJobFlowQuery({
    facilityId: "f",
    departmentId: "plant",
    employeeId: "tech",
    serviceDayStartsAt: window.start,
    serviceDayEndsAt: window.end,
  });
  const clause = query.where.OR.find((entry) => "status" in entry && entry.status === "CANCELLED");
  assert.equal(query.select.completedAt, true);
  assert.ok(clause && "completedAt" in clause);
  const range = clause && "completedAt" in clause ? clause.completedAt : null;
  const events = [
    { id: "yesterday", status: "CANCELLED", completedAt: new Date(+window.start - 60_000), updatedAt: NOW },
    { id: "today", status: "CANCELLED", completedAt: NOW, updatedAt: new Date(+window.end + 60_000) },
  ];
  const kept = events.filter((row) => range && row.completedAt >= range.gte && row.completedAt < range.lt).map((row) => row.id);
  assert.deepEqual(kept, ["today"]);

  const exact = repair({ id: "exact", title: "exact" });
  const future = repair({ id: "future", title: "future", priority: "URGENT", dueAt: new Date(+NOW + 3_600_000) });
  const online = composeJobFlowItems({ workOrders: [exact, future], evaluatedAt: NOW });
  const cached = online.map((item) => serializeOfflineJobFlowItem(item));
  assert.equal(online.find((item) => item.ownerId === "exact")?.attention, "needs_attention");
  assert.equal(cached.find((item) => item.ownerId === "future")?.attention, "upcoming");
  assert.equal(cached.every((item) => item.offlineAction === null), true);
});

test("a room chooses one next action, and a mismatched device does not name the repair", () => {
  const assignment = {
    id: "daily",
    roleKey: "TECH",
    roleLabel: "Plant",
    unitId: "u",
    unitName: "u",
    startsAt: null,
    endsAt: null,
    status: "ACTIVE",
    scopeKind: "SPACES" as const,
  };
  const base = {
    operationalAssignmentsEnabled: true,
    canonicalLogsEnabled: false,
    currentAssignment: assignment,
    upcomingAssignment: null,
    assignmentLocations: [],
    spaceRefs: [{ spaceId: "2C", departmentId: "plant", unitId: "u", displayName: "2C" }],
    states: [],
    templateEvidence: [],
    evaluatedAt: NOW,
    deviceBoundUnitId: "u",
  };
  const outside = repair({ id: "pump-A", title: "2A pump", spaceId: "2A", dueAt: new Date(+NOW - 30 * 60_000) });
  const local = repair({ id: "cooler-C", title: "2C cooler", spaceId: "2C" });
  const both = presentEmployeeRuntimeExperience({
    flow: composeEmployeeRuntimeFlow({ ...base, workOrders: [outside, local] }),
    grain: "space",
    spaceId: "2C",
    landingUnitId: "u",
    timezone: ZONE,
  });
  assert.equal(both.next?.label, "2C cooler");
  assert.equal(both.next?.href, "/repairs/cooler-C");
  for (const status of ["ON_HOLD", "WAITING_ON_VENDOR", "COMPLETED", "CANCELLED"] as const) {
    const view = presentEmployeeRuntimeExperience({
      flow: composeEmployeeRuntimeFlow({
        ...base,
        workOrders: [outside, repair({ id: "cooler-C", title: "2C cooler", spaceId: "2C", status, completedAt: NOW })],
      }),
      grain: "space",
      spaceId: "2C",
      landingUnitId: "u",
      timezone: ZONE,
    });
    assert.equal(view.next, null, status);
  }
  const empty = presentEmployeeRuntimeExperience({
    flow: composeEmployeeRuntimeFlow({ ...base, workOrders: [outside] }),
    grain: "space",
    spaceId: "2C",
    landingUnitId: "u",
    timezone: ZONE,
  });
  assert.equal(empty.next, null);
  // Before the assignment starts, only work already due can outrank the transition.
  for (const minutes of [22, -2]) {
    const flow = composeEmployeeRuntimeFlow({
      ...base,
      currentAssignment: null,
      upcomingAssignment: {
        ...assignment,
        status: "PLANNED",
        startsAt: new Date(+NOW + 10 * 60_000),
        endsAt: new Date(+NOW + 60 * 60_000),
      },
      workOrders: [{ ...local, dueAt: new Date(+NOW + minutes * 60_000) }],
    });
    const room = presentEmployeeRuntimeExperience({
      flow,
      grain: "space",
      spaceId: "2C",
      landingUnitId: "u",
      timezone: ZONE,
    });
    assert.equal(room.next?.label, minutes > 0 ? "Next assignment: Plant" : "2C cooler");
    assert.equal(room.next?.href, minutes > 0 ? null : "/repairs/cooler-C");
  }
  const record = resolveRoomNextAction({
    items: [
      {
        ownerKind: "RECORD_REQUIREMENT",
        ownerId: "temp",
        place: { unitId: "u", spaceId: "2C", assetId: null },
        time: { windowStartsAt: NOW, windowEndsAt: null, dueAt: NOW, windowStartLocal: null, windowEndLocal: null },
        ownerState: "DUE",
        attention: "due_now",
        label: "Cooler temperature",
        href: "/records/temp",
        acceptsCompletion: true,
      },
      {
        ownerKind: "WORK_ORDER",
        ownerId: "pump-A",
        place: { unitId: "u", spaceId: "2A", assetId: null },
        time: { windowStartsAt: null, windowEndsAt: null, dueAt: new Date(+NOW - 60_000), windowStartLocal: null, windowEndLocal: null },
        ownerState: "ASSIGNED",
        attention: "needs_attention",
        label: "2A pump",
        href: "/repairs/pump-A",
        acceptsCompletion: false,
      },
    ],
    spaceId: "2C",
    currentAssignment: assignment,
    upcomingAssignment: null,
    locationNext: null,
    evaluatedAt: NOW,
  });
  assert.equal(record.label, "Cooler temperature");
  assert.equal(record.kind, "due_evidence");
  const mismatch = composeEmployeeRuntimeFlow({ ...base, workOrders: [local], deviceBoundUnitId: "v" });
  const cached = serializeEmployeeRuntimeJobFlowContext(mismatch, {
    state: "ASSIGNED",
    unitId: "v",
    unitName: "Other",
    bundleRevision: "v",
    lastSyncedAt: NOW.toISOString(),
  });
  assert.equal(cached.expectation.includes("2C cooler"), false);
  assert.match(cached.expectation, /another location/i);

  const losAngeles = projectWorkOrder({
    id: "exact",
    status: "ASSIGNED",
    dueAt: new Date("2026-12-15T06:00:00.000Z"),
    now: new Date("2026-12-15T06:00:00.000Z"),
    timeZone: "America/Los_Angeles",
    departmentId: "p",
    unitId: "u",
    spaceId: "s",
    assetId: null,
    assignedEmployeeId: "tech",
    responseRequirement: "IMMEDIATE",
    label: "exact",
  });
  assert.equal(losAngeles.entry.identity.serviceDate, "2026-12-14");
  assert.equal(losAngeles.entry.timing.effectiveLocal, "22:00");
  assert.equal(losAngeles.entry.identity.departmentId, "p");
  assert.equal(losAngeles.assignedEmployeeId, "tech");
  assert.equal(losAngeles.immediateResponse, true);
  assert.equal(losAngeles.entry.identity.occurrenceKey, "work-order:exact");
});
