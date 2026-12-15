import assert from "node:assert/strict";
import test from "node:test";

import { assignedWorkOrderHistoryRange } from "@/lib/employee-runtime-flow/load-canonical-contributors";
import { composeJobFlowItems } from "@/lib/employee-runtime-flow/job-flow-item";
import type { JobFlowWorkOrderSource } from "@/lib/employee-runtime-flow/job-flow-item";
import { resolveEmployeeNextAction } from "@/lib/employee-runtime-flow/next-action";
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
    assert.equal(range.lt ? +range.lt : NaN, +window.end);
  }
});
