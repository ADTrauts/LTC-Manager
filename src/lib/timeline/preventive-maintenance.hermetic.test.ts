/**
 * Preventive Maintenance on the shared Timeline.
 * The scheduled obligation and the generated Work Order stay different entries.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";

import { workOrderDeadlineFromCivilDate } from "@/lib/asset-operations/work-order-due-state";
import { loadAttention, loadPm } from "@/lib/dashboard/cards/load";
import type { DashboardFactPack } from "@/lib/dashboard/facts";
import type { DashboardViewer } from "@/lib/dashboard/viewer/types";
import { composeJobFlowItems } from "@/lib/employee-runtime-flow/job-flow-item";
import type { JobFlowWorkOrderSource } from "@/lib/employee-runtime-flow/job-flow-item";
import { resolveEmployeeNextAction } from "@/lib/employee-runtime-flow/next-action";
import { facilityCivilToday } from "@/lib/preventive-maintenance/civil-date";
import { presentPmRepairDetail, presentPmWorkOrderContext } from "@/lib/preventive-maintenance/pm-context";
import {
  distinctPmOccurrenceCount,
  groupPmRunBoard,
  withPmTimeline,
  type PmRunRowInput,
} from "@/lib/preventive-maintenance/run-board";
import { enumerateScheduledDates } from "@/lib/preventive-maintenance/schedule";
import { SKIP_REASON_MIN_LENGTH } from "@/lib/preventive-maintenance/skip";

import { projectPreventiveMaintenance } from "./project-preventive-maintenance";
import { projectWorkOrder } from "./project-work-order";

const ZONE = "America/New_York";
const BEFORE_MIDNIGHT = new Date("2026-12-16T04:59:59.000Z");
const AT_MIDNIGHT = new Date("2026-12-16T05:00:00.000Z");

function row(partial: Partial<PmRunRowInput> & Pick<PmRunRowInput, "scheduledDate" | "occurrenceStatus">): PmRunRowInput {
  return withPmTimeline(
    {
      occurrenceId: "o1",
      planId: "plan",
      planVersionId: "v1",
      departmentId: "p",
      assetId: "a",
      unitId: "u",
      spaceId: "2C",
      planName: "Check cooler",
      planStatus: "PUBLISHED",
      assetName: "Cooler",
      assetCode: "C1",
      assetStatus: "OPERATIONAL",
      locationLabel: "Second floor → 2C",
      locationIsPreview: false,
      facilityToday: "2026-12-15",
      generationLeadDays: 7,
      categoryLabel: "Cooling",
      priority: "MEDIUM",
      procedureLabel: null,
      workOrders: [],
      skipReason: null,
      skippedAt: null,
      skippedByLabel: null,
      completedAt: null,
      configurationIssue: null,
      ...partial,
    },
    { now: BEFORE_MIDNIGHT, timeZone: ZONE },
  );
}

test("a stored obligation keeps one key and does not accept technician completion", () => {
  const open = row({ scheduledDate: "2026-12-15", occurrenceStatus: "OPEN" });
  const entry = open.timeline!.entry;
  assert.equal(entry.identity.ownerKind, "PREVENTIVE_MAINTENANCE");
  assert.equal(entry.identity.occurrenceKey, "pm:o1");
  assert.equal(entry.identity.occurrenceId, "o1");
  assert.equal(entry.identity.serviceDate, "2026-12-15");
  assert.equal(entry.identity.sourceRevision, "v1");
  assert.equal(entry.identity.departmentId, "p");
  assert.equal(entry.identity.placeId, "2C");
  assert.equal(entry.timing.plannedLocal, null);
  assert.equal(entry.timing.effectiveLocal, null);
  assert.equal(entry.timing.effectiveInstant, null);
  assert.equal(entry.executionOpen, false);
  assert.equal(entry.acceptsCompletion, false);
  assert.equal(entry.factKind, "established");
  assert.equal(open.timeline!.calendarBand, "DUE");

  const moved = row({
    scheduledDate: "2026-12-15",
    occurrenceStatus: "OPEN",
    spaceId: "2C",
    workOrders: [
      {
        id: "r2",
        repairCode: "R2",
        status: "OPEN",
        assignedEmployeeId: null,
        assigneeLabel: null,
        priority: "MEDIUM",
        spaceId: "2C",
      },
    ],
  });
  assert.equal(moved.timeline!.entry.identity.occurrenceKey, "pm:o1");
  assert.equal(moved.timeline!.activeRepairId, "r2");
  assert.deepEqual(moved.timeline!.relatedRepairIds, ["r2"]);
});

test("a future stored obligation inside the lead window is established, and a forecast is a different read-only key", () => {
  const upcoming = row({ scheduledDate: "2026-12-20", occurrenceStatus: "OPEN" });
  assert.equal(upcoming.timeline!.entry.factKind, "established");
  assert.equal(upcoming.timeline!.calendarBand, "UPCOMING");
  assert.equal(upcoming.timeline!.entry.acceptsCompletion, false);

  const forecast = row({
    occurrenceId: null,
    planVersionId: "v2",
    scheduledDate: "2027-01-15",
    occurrenceStatus: "PROJECTED",
    locationIsPreview: true,
    spaceId: "2D",
  });
  const entry = forecast.timeline!.entry;
  assert.equal(entry.factKind, "forecast");
  assert.equal(entry.mode, "forecast");
  assert.equal(entry.identity.occurrenceId, null);
  assert.equal(entry.identity.occurrenceKey, "forecast:pm:plan:v2:2027-01-15");
  assert.equal(entry.identity.sourceRevision, "v2");
  assert.notEqual(entry.identity.occurrenceKey, "pm:o1");
  assert.equal(entry.acceptsCompletion, false);
  assert.equal(entry.executionOpen, false);

  const historical = projectPreventiveMaintenance({
    occurrenceId: "o1",
    planId: "plan",
    planVersionId: "v1",
    scheduledDate: "2026-12-15",
    status: "OPEN",
    facilityToday: "2026-12-16",
    now: AT_MIDNIGHT,
    timeZone: ZONE,
    mode: "historical",
    departmentId: "p",
    placeId: "2C",
    assetId: "a",
    label: "Check cooler",
  });
  assert.equal(historical.entry.mode, "historical");
  assert.equal(historical.entry.factKind, "established");
  assert.equal(historical.entry.identity.occurrenceId, "o1");
  assert.equal(historical.entry.acceptsCompletion, false);
  assert.equal(historical.calendarBand, "OVERDUE");
});

test("facility midnight, both 2026 New York clock changes, and a Los Angeles date stay civil", () => {
  assert.equal(facilityCivilToday(ZONE, BEFORE_MIDNIGHT), "2026-12-15");
  assert.equal(facilityCivilToday(ZONE, AT_MIDNIGHT), "2026-12-16");
  const due = row({ scheduledDate: "2026-12-15", occurrenceStatus: "OPEN" });
  const overdue = withPmTimeline(
    { ...due, facilityToday: "2026-12-16" },
    { now: AT_MIDNIGHT, timeZone: ZONE },
  );
  assert.equal(due.timeline!.calendarBand, "DUE");
  assert.equal(overdue.timeline!.calendarBand, "OVERDUE");
  assert.equal(due.timeline!.entry.identity.serviceDate, overdue.timeline!.entry.identity.serviceDate);

  assert.equal(workOrderDeadlineFromCivilDate("2026-12-15", ZONE).toISOString(), "2026-12-16T05:00:00.000Z");
  assert.equal(workOrderDeadlineFromCivilDate("2026-03-08", ZONE).toISOString(), "2026-03-09T04:00:00.000Z");
  assert.equal(workOrderDeadlineFromCivilDate("2026-11-01", ZONE).toISOString(), "2026-11-02T05:00:00.000Z");
  assert.equal(facilityCivilToday(ZONE, new Date("2026-03-09T03:59:59.000Z")), "2026-03-08");
  assert.equal(facilityCivilToday(ZONE, new Date("2026-03-09T04:00:00.000Z")), "2026-03-09");
  assert.equal(facilityCivilToday(ZONE, new Date("2026-11-02T04:59:59.000Z")), "2026-11-01");
  assert.equal(facilityCivilToday(ZONE, new Date("2026-11-02T05:00:00.000Z")), "2026-11-02");

  const laNow = new Date("2026-12-15T07:30:00.000Z");
  assert.equal(facilityCivilToday("America/Los_Angeles", laNow), "2026-12-14");
  const losAngeles = projectPreventiveMaintenance({
    occurrenceId: "o-la",
    planId: "plan",
    planVersionId: "v1",
    scheduledDate: new Date("2026-12-15T00:00:00.000Z"),
    status: "OPEN",
    facilityToday: facilityCivilToday("America/Los_Angeles", laNow),
    now: laNow,
    timeZone: "America/Los_Angeles",
    departmentId: "p",
    placeId: "2C",
    assetId: "a",
    label: "Check cooler",
  });
  assert.equal(losAngeles.entry.identity.serviceDate, "2026-12-15");
  assert.equal(losAngeles.calendarBand, "UPCOMING");
  assert.equal(losAngeles.entry.timing.effectiveInstant, null);
  assert.equal(
    workOrderDeadlineFromCivilDate("2026-12-15", "America/Los_Angeles").toISOString(),
    "2026-12-16T08:00:00.000Z",
  );
});

test("month-end cadence, pinned versions, and late completion do not move the next date", () => {
  assert.deepEqual(
    enumerateScheduledDates({
      anchorDate: "2026-01-31",
      intervalMonths: 1,
      fromInclusive: "2026-02-01",
      throughInclusive: "2026-03-31",
    }),
    ["2026-02-28", "2026-03-31"],
  );
  const completed = row({
    scheduledDate: "2026-12-15",
    occurrenceStatus: "COMPLETED",
    completedAt: "2026-12-20T18:00:00.000Z",
  });
  assert.equal(completed.timeline!.entry.ownerStatus, "COMPLETED");
  assert.equal(completed.timeline!.calendarBand, "COMPLETED");
  assert.equal(completed.timeline!.completedAt?.toISOString(), "2026-12-20T18:00:00.000Z");
  assert.equal(completed.timeline!.skippedAt, null);
  assert.equal(completed.timeline!.entry.identity.serviceDate, "2026-12-15");
  assert.deepEqual(
    enumerateScheduledDates({
      anchorDate: "2026-01-15",
      intervalMonths: 1,
      fromInclusive: "2026-12-15",
      throughInclusive: "2027-01-15",
    }),
    ["2026-12-15", "2027-01-15"],
  );
});

test("skip keeps its own timestamp and is not a completion", () => {
  const skipped = row({
    scheduledDate: "2026-12-15",
    occurrenceStatus: "SKIPPED",
    skipReason: "Compressor already replaced this month",
    skippedAt: "2026-12-15T15:00:00.000Z",
  });
  assert.equal(skipped.timeline!.entry.ownerStatus, "SKIPPED");
  assert.equal(skipped.timeline!.calendarBand, "SKIPPED");
  assert.equal(skipped.timeline!.completedAt, null);
  assert.equal(skipped.timeline!.skippedAt?.toISOString(), "2026-12-15T15:00:00.000Z");
  assert.equal(skipped.timeline!.entry.timing.recordedAt?.toISOString(), "2026-12-15T15:00:00.000Z");
  assert.ok(SKIP_REASON_MIN_LENGTH >= 8);
  const grouped = groupPmRunBoard([skipped]);
  assert.equal(grouped.counts.skipped, 1);
  assert.equal(grouped.counts.completed, 0);
});

test("one occurrence can be overdue and unassigned without becoming two obligations", () => {
  const shared = row({
    scheduledDate: "2026-12-14",
    occurrenceStatus: "OPEN",
    workOrders: [
      {
        id: "r-old",
        repairCode: "R-old",
        status: "CANCELLED",
        assignedEmployeeId: "tech",
        assigneeLabel: "Pat",
        priority: "MEDIUM",
        spaceId: "2C",
        locationLabel: "Second floor → 2C",
      },
      {
        id: "r-new",
        repairCode: "R-new",
        status: "OPEN",
        assignedEmployeeId: null,
        assigneeLabel: null,
        priority: "MEDIUM",
        spaceId: "2C",
        locationLabel: "Second floor → 2C",
      },
    ],
  });
  const grouped = groupPmRunBoard([shared]);
  assert.equal(grouped.counts.overdue, 1);
  assert.equal(grouped.counts.unassigned, 1);
  assert.equal(grouped.counts.needsConfiguration, 0);
  assert.equal(grouped.overdue[0]?.timeline?.entry.identity.occurrenceKey, "pm:o1");
  assert.equal(grouped.unassigned[0]?.timeline?.entry.identity.occurrenceKey, "pm:o1");
  assert.equal(distinctPmOccurrenceCount([...grouped.overdue, ...grouped.unassigned]), 1);
});

test("hold and vendor wait stay on the obligation and are not a missing Work Order", () => {
  for (const status of ["ON_HOLD", "WAITING_ON_VENDOR"]) {
    const held = row({
      scheduledDate: "2026-12-15",
      occurrenceStatus: "OPEN",
      workOrders: [
        {
          id: "r-hold",
          repairCode: "R-hold",
          status,
          assignedEmployeeId: "tech",
          assigneeLabel: "Pat",
          priority: "MEDIUM",
        },
      ],
    });
    const grouped = groupPmRunBoard([held]);
    assert.equal(grouped.counts.needsConfiguration, 0, status);
    assert.equal(grouped.counts.unassigned, 0, status);
    assert.equal(held.timeline!.entry.executionOpen, false);
    assert.equal(held.timeline!.activeRepairId, "r-hold");
  }
});

test("the repair context uses the same obligation entry, and the Work Order keeps its own deadline", () => {
  const context = presentPmWorkOrderContext({
    workOrderKind: "PREVENTIVE",
    now: BEFORE_MIDNIGHT,
    timeZone: ZONE,
    facilityToday: "2026-12-15",
    departmentId: "p",
    placeId: "2C",
    assetId: "a",
    repairId: "r1",
    repairs: [{ id: "r1", status: "ASSIGNED", spaceId: "2C", unitId: "u" }],
    pmOccurrence: {
      id: "o1",
      planId: "plan",
      planVersionId: "v1",
      scheduledDate: "2026-12-15",
      status: "OPEN",
      planVersion: { id: "v1", name: "Check cooler" },
    },
  });
  assert.equal(context?.timeline?.entry.identity.occurrenceKey, "pm:o1");
  assert.equal(context?.timeline?.entry.ownerStatusLabel, "Due today");
  assert.equal(context?.timeline?.entry.acceptsCompletion, false);
  const repair = projectWorkOrder({
    id: "r1",
    status: "ASSIGNED",
    dueAt: workOrderDeadlineFromCivilDate("2026-12-15", ZONE),
    now: BEFORE_MIDNIGHT,
    timeZone: ZONE,
    departmentId: "p",
    unitId: "u",
    spaceId: "2C",
    assetId: "a",
    assignedEmployeeId: "tech",
    pmOccurrenceId: "o1",
    label: "Cooler",
  });
  assert.equal(repair.entry.identity.occurrenceKey, "work-order:r1");
  assert.equal(repair.pmOccurrenceId, "o1");
  assert.notEqual(repair.entry.identity.occurrenceKey, context?.timeline?.entry.identity.occurrenceKey);
  assert.equal(repair.dueAt.toISOString(), "2026-12-16T05:00:00.000Z");
});

test("Employee Next is the assigned Work Order, and the live loader does not add a second PM task", () => {
  const now = new Date("2026-12-15T17:08:00.000Z");
  const repair: JobFlowWorkOrderSource = {
    id: "r1",
    repairCode: "R1",
    title: "Check cooler",
    status: "ASSIGNED",
    dueAt: workOrderDeadlineFromCivilDate("2026-12-15", ZONE),
    unitId: "u",
    spaceId: "2C",
    assetId: "a",
    pmOccurrenceId: "o1",
    workOrderKind: "PREVENTIVE",
    priority: "MEDIUM",
    assignedEmployeeId: "tech",
    responsibleDepartmentId: "p",
  };
  const held: JobFlowWorkOrderSource = { ...repair, id: "held", status: "ON_HOLD", title: "Held" };
  const waiting: JobFlowWorkOrderSource = { ...repair, id: "vendor", status: "WAITING_ON_VENDOR", title: "Vendor" };
  const items = composeJobFlowItems({
    workOrders: [repair, held, waiting],
    preventiveMaintenance: [],
    evaluatedAt: now,
    timeZone: ZONE,
  });
  assert.equal(items.filter((item) => item.ownerKind === "PREVENTIVE_MAINTENANCE").length, 0);
  assert.equal(items.filter((item) => item.ownerKind === "WORK_ORDER").length, 3);
  const next = resolveEmployeeNextAction({
    items,
    evaluatedAt: now,
    currentAssignment: null,
    upcomingAssignment: null,
    locationNext: null,
  });
  assert.equal(next.sourceId, "r1");
  assert.equal(items.find((item) => item.ownerId === "held")?.attention, "informational");
  assert.equal(items.find((item) => item.ownerId === "vendor")?.attention, "informational");
  assert.match(
    readFileSync("src/lib/employee-runtime-flow/load-flow.ts", "utf8"),
    /preventiveMaintenance:\s*\[\]/,
  );
});

function viewer(access: Record<string, "MANAGE" | "VIEW" | "SUMMARY" | "NONE">): DashboardViewer {
  return {
    role: "FACILITY_ADMINISTRATOR",
    authority: "FACILITY_ADMINISTRATOR",
    session: { role: "FACILITY_ADMINISTRATOR", facilityId: "f", authKind: "user" },
    facilityId: "f",
    routeFlags: {},
    scope: { kind: "DEPARTMENT", departmentId: "p" },
    scopeDepartmentIds: Object.keys(access),
    departmentAccess: access,
    departments: Object.keys(access).map((id) => ({ id, name: id })),
    operators: {},
  } as unknown as DashboardViewer;
}

function boardFacts(
  pmBoard: DashboardFactPack["pmBoard"],
  departmentIds = ["p"],
): DashboardFactPack {
  return {
    departmentIds,
    now: new Date("2026-12-15T17:08:00.000Z"),
    timezone: ZONE,
    capabilities: async () =>
      new Map(departmentIds.map((id) => [id, { has: new Set(["plant.maintenance", "maintenance.shared"]) }])),
    runtimeLocations: async () => [],
    assetExceptions: async () => [],
    workOrders: async () => [],
    triage: async () => [],
    callOffs: async () => ({ items: [], dateIso: "2026-12-15", summary: { total: 0, open: 0, covered: 0 } }),
    pmBoard,
  } as unknown as DashboardFactPack;
}

test("Dashboard keeps due soon, configuration, retired work, and a failed read", async () => {
  const counts = {
    overdue: 0,
    dueToday: 0,
    dueSoon: 1,
    unassigned: 0,
    needsConfiguration: 0,
    completed: 0,
    skipped: 0,
    projected: 0,
  };
  const pmBoard = async () => ({
    departmentId: "p",
    facilityToday: "2026-12-15",
    authority: { canView: true },
    grouped: groupPmRunBoard([]),
    counts,
    publishedPlanCount: 1,
  });
  const input = { viewer: viewer({ p: "MANAGE" }), facts: boardFacts(pmBoard as DashboardFactPack["pmBoard"]), size: "M" as const };
  const dueSoon = await loadPm(input);
  assert.equal(dueSoon.state, "ready");
  if (dueSoon.state === "ready") {
    assert.equal(dueSoon.model.metrics.find((metric) => metric.label === "Due soon")?.value, 1);
  }
  const attention = await loadAttention(input);
  assert.equal(attention.state, "quiet");

  const blocked = await loadPm({
    ...input,
    facts: boardFacts(async () => ({
      ...pmBoard(),
      counts: { ...counts, dueSoon: 1, needsConfiguration: 1 },
    }) as DashboardFactPack["pmBoard"]),
  });
  assert.equal(blocked.state, "ready");
  if (blocked.state === "ready") {
    assert.equal(blocked.model.metrics.find((metric) => metric.label === "Needs configuration")?.value, 1);
    assert.match(blocked.model.lines.map((line) => line.title).join(" "), /configur/i);
  }

  const retired = await loadPm({
    ...input,
    facts: boardFacts(async () => ({
      departmentId: "p",
      facilityToday: "2026-12-15",
      authority: { canView: true },
      grouped: groupPmRunBoard([]),
      counts: { ...counts, dueSoon: 0, overdue: 1 },
      publishedPlanCount: 0,
    }) as DashboardFactPack["pmBoard"]),
  });
  assert.equal(retired.state, "ready");
  if (retired.state === "ready") assert.equal(retired.model.metrics.find((metric) => metric.label === "Overdue")?.value, 1);

  const failedFacts = boardFacts(async () => {
    throw new Error("temporary PM read failure");
  });
  const failed = await loadPm({ ...input, facts: failedFacts });
  const failedAttention = await loadAttention({ ...input, facts: failedFacts });
  assert.equal(failed.state, "unavailable");
  assert.equal(failedAttention.state, "unavailable");

  const none = await loadPm({
    viewer: viewer({ p: "NONE" }),
    facts: boardFacts(async () => {
      throw new Error("should not be queried");
    }),
    size: "M",
  });
  assert.equal(none.state, "quiet");
  if (none.state === "quiet") assert.equal(none.message, "Preventive maintenance is restricted.");
});

test("Summary attention stays aggregate, and a partial failure keeps the verified row", async () => {
  const counts = {
    overdue: 1,
    dueToday: 0,
    dueSoon: 0,
    unassigned: 1,
    needsConfiguration: 0,
    completed: 0,
    skipped: 0,
    projected: 0,
  };
  const pmBoard = async (id: string) => {
    if (id === "q") throw new Error("temporary PM read failure");
    return {
      departmentId: id,
      facilityToday: "2026-12-15",
      authority: { canView: true },
      counts,
      publishedPlanCount: 1,
    };
  };
  const summary = await loadAttention({
    viewer: viewer({ p: "SUMMARY" }),
    facts: boardFacts(pmBoard as DashboardFactPack["pmBoard"]),
    size: "S",
  });
  assert.equal(summary.state, "ready");
  if (summary.state === "ready") {
    const pm = summary.attention?.filter((item) => item.source === "plant_pm") ?? [];
    assert.equal(pm.length, 2);
    assert.ok(pm.every((item) => item.href == null));
  }

  const partial = await loadAttention({
    viewer: viewer({ p: "VIEW", q: "MANAGE" }),
    facts: boardFacts(pmBoard as DashboardFactPack["pmBoard"], ["p", "q"]),
    size: "S",
  });
  assert.equal(partial.state, "ready");
  if (partial.state === "ready") {
    assert.ok(partial.attention?.some((item) => item.source === "plant_pm" && item.severity === "act_now"));
    assert.ok(partial.model.lines.some((line) => line.id === "pm-incomplete"));
  }

  const managed = await loadAttention({
    viewer: viewer({ p: "MANAGE" }),
    facts: boardFacts(async () => pmBoard("p") as ReturnType<typeof pmBoard>),
    size: "M",
  });
  if (managed.state === "ready") {
    assert.ok(managed.attention?.some((item) => item.href === "/preventive-maintenance"));
  }
});

test("an all-clear requires a successful authorized preventive maintenance read", async () => {
  const zeros = {
    overdue: 0,
    dueToday: 0,
    dueSoon: 0,
    unassigned: 0,
    needsConfiguration: 0,
    completed: 0,
    skipped: 0,
    projected: 0,
  };
  const healthy = await loadPm({
    viewer: viewer({ p: "MANAGE" }),
    facts: boardFacts(async () => ({
      authority: { canView: true },
      counts: zeros,
      publishedPlanCount: 1,
      departmentId: "p",
    })),
    size: "S",
  });
  assert.equal(healthy.state, "quiet");
  if (healthy.state === "quiet") assert.equal(healthy.message, "Preventive maintenance is up to date.");

  const overdue = await loadPm({
    viewer: viewer({ p: "VIEW" }),
    facts: boardFacts(async () => ({
      authority: { canView: true },
      counts: { ...zeros, overdue: 1 },
      publishedPlanCount: 1,
      departmentId: "p",
    })),
    size: "S",
  });
  assert.equal(overdue.state, "ready");
  if (overdue.state === "ready") assert.equal(overdue.model.metrics.find((metric) => metric.label === "Overdue")?.value, 1);

  const deniedFacts = boardFacts(async () => ({
    authority: { canView: false },
    counts: zeros,
    publishedPlanCount: 0,
    departmentId: "p",
  }));
  const denied = await loadPm({ viewer: viewer({ p: "SUMMARY" }), facts: deniedFacts, size: "S" });
  const deniedAttention = await loadAttention({ viewer: viewer({ p: "SUMMARY" }), facts: deniedFacts, size: "S" });
  assert.equal(denied.state, "quiet");
  if (denied.state === "quiet") assert.equal(denied.message, "Preventive maintenance is restricted.");
  assert.notEqual(denied.state === "quiet" ? denied.message : "", "Preventive maintenance is up to date.");
  assert.equal(deniedAttention.state, "quiet");

  const summary = await loadAttention({
    viewer: viewer({ p: "SUMMARY" }),
    facts: boardFacts(async () => ({
      authority: { canView: true },
      counts: { ...zeros, overdue: 1 },
      publishedPlanCount: 1,
      departmentId: "p",
    })),
    size: "M",
  });
  assert.equal(summary.state, "ready");
  if (summary.state === "ready") assert.ok(summary.attention?.every((item) => item.source !== "plant_pm" || item.href == null));

  for (const message of ["database connection lost", "database connection denied"]) {
    const facts = boardFacts(async () => {
      throw new Error(message);
    });
    const card = await loadPm({ viewer: viewer({ p: "VIEW" }), facts, size: "S" });
    const attention = await loadAttention({ viewer: viewer({ p: "MANAGE" }), facts, size: "M" });
    assert.equal(card.state, "unavailable", message);
    assert.equal(attention.state, "unavailable", message);
  }

  const flagged = boardFacts(async () => {
    throw Object.assign(new Error("Preventive maintenance view is not permitted"), { authorizationDenied: true });
  });
  const permission = await loadPm({ viewer: viewer({ p: "VIEW" }), facts: flagged, size: "S" });
  const permissionAttention = await loadAttention({ viewer: viewer({ p: "VIEW" }), facts: flagged, size: "S" });
  assert.equal(permission.state, "quiet");
  if (permission.state === "quiet") assert.equal(permission.message, "Preventive maintenance is restricted.");
  assert.equal(permissionAttention.state, "quiet");

  const partialFacts = boardFacts(async (id: string) => {
    if (id === "q") throw new Error("database connection denied");
    return { authority: { canView: true }, counts: { ...zeros, overdue: 1 }, publishedPlanCount: 1, departmentId: id };
  }, ["p", "q"]);
  const partialCard = await loadPm({ viewer: viewer({ p: "VIEW", q: "MANAGE" }), facts: partialFacts, size: "S" });
  const partialAttention = await loadAttention({
    viewer: viewer({ p: "VIEW", q: "MANAGE" }),
    facts: partialFacts,
    size: "M",
  });
  assert.equal(partialCard.state, "ready");
  if (partialCard.state === "ready") {
    assert.equal(partialCard.model.metrics.find((metric) => metric.label === "Overdue")?.value, 1);
    assert.ok(partialCard.model.lines.some((line) => line.id === "pm-incomplete"));
  }
  assert.equal(partialAttention.state, "ready");
  if (partialAttention.state === "ready") assert.ok(partialAttention.model.lines.some((line) => line.id === "pm-incomplete"));

  const unrelated = boardFacts(async () => ({
    authority: { canView: true },
    counts: zeros,
    publishedPlanCount: 1,
    departmentId: "p",
  }));
  unrelated.workOrders = async () => {
    throw new Error("access denied");
  };
  const preserved = await loadAttention({ viewer: viewer({ p: "MANAGE" }), facts: unrelated, size: "S" });
  assert.equal(preserved.state, "quiet");
});

test("Run and detail share the pinned entry, and a denied detail reads nothing", async () => {
  const require = createRequire(import.meta.url);
  const authorityId = require.resolve("../preventive-maintenance/authority.ts");
  let allowed = true;
  let detailReads = 0;
  require.cache[authorityId] = {
    id: authorityId,
    filename: authorityId,
    loaded: true,
    exports: {
      resolvePmPlanAuthority: async () => ({ canView: allowed, canManage: false, canSkip: allowed, canDraft: false, canPublish: false, canRetire: false, reason: null }),
    },
  } as NodeModule;
  const { loadPmOccurrenceDetail, loadPmRunBoard } = require("../preventive-maintenance/run-load.ts") as typeof import("../preventive-maintenance/run-load");
  const unit = { id: "u", name: "Second floor" };
  const asset = {
    id: "a",
    assetCode: "C1",
    name: "Cooler",
    status: "OPERATIONAL",
    unitId: "u",
    unit,
    spaceId: "2D",
    space: { id: "2D", name: "2D" },
  };
  const version = {
    id: "v1",
    planId: "p1",
    version: 1,
    name: "Check cooler",
    intervalMonths: 1,
    generationLeadDays: 7,
    status: "SUPERSEDED",
    priority: "MEDIUM",
    effectiveDate: "2026-01-01",
    anchorDate: "2026-01-15",
    maintenanceCategory: { label: "Cooling", archivedAt: null },
    procedureVersion: null,
    recordRequirements: [],
  };
  const successor = { ...version, id: "v2", version: 2, status: "PUBLISHED", effectiveDate: "2027-01-01" };
  const repair = {
    id: "r1",
    repairCode: "R1",
    workOrderKind: "PREVENTIVE" as const,
    status: "ASSIGNED",
    assignedEmployeeId: "tech",
    unitId: "u",
    unit,
    spaceId: "2C",
    space: { id: "2C", name: "2C" },
    priority: "MEDIUM",
    assignedEmployee: null,
  };
  const unverified = {
    ...repair,
    id: "r-unknown",
    repairCode: "R-unknown",
    spaceId: null,
    space: null,
    pmOccurrenceId: "o-unknown",
  };
  const occurrence = {
    id: "o1",
    planId: "p1",
    planVersionId: "v1",
    scheduledDate: new Date("2026-12-15T00:00:00.000Z"),
    status: "OPEN",
    skipReason: null,
    skippedAt: null,
    skippedByUser: null,
    completedAt: null,
    plan: { id: "p1", facilityId: "f", departmentId: "p", status: "PUBLISHED", asset },
    planVersion: version,
    workOrders: [repair],
  };
  const unknownOccurrence = {
    ...occurrence,
    id: "o-unknown",
    planVersionId: "v1",
    workOrders: [unverified],
    plan: { ...occurrence.plan, id: "p-unknown", asset: { ...asset, spaceId: null, space: null } },
  };
  const plans = [
    { ...occurrence.plan, versions: [version, successor], occurrences: [occurrence, unknownOccurrence] },
  ];
  let lastPlanWhere: { departmentId?: string } | null = null;
  const client = {
    facility: { findFirst: async () => ({ timezone: ZONE }) },
    preventiveMaintenancePlan: {
      findMany: async (args?: { where?: { departmentId?: string } }) => {
        lastPlanWhere = args?.where ?? null;
        return args?.where?.departmentId === "dietary" ? [] : plans;
      },
      count: async () => 1,
    },
    preventiveMaintenanceOccurrence: {
      findFirst: async () => {
        detailReads += 1;
        return occurrence;
      },
    },
  };
  const session = { role: "SUPERVISOR", facilityId: "f", primaryDepartmentId: "p" } as never;
  const loaded = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
  });
  const due = loaded.grouped.dueToday.find((item) => item.occurrenceId === "o1");
  const forecast = loaded.grouped.projected.find((item) => item.scheduledDate === "2027-01-15");
  assert.equal(loaded.facilityToday, "2026-12-15");
  assert.equal(due?.timeline?.entry.identity.occurrenceKey, "pm:o1");
  assert.equal(due?.timeline?.entry.identity.sourceRevision, "v1");
  assert.equal(due?.locationIsPreview, false);
  assert.match(due?.locationLabel ?? "", /2C/);
  assert.equal(forecast?.timeline?.entry.factKind, "forecast");
  assert.equal(forecast?.timeline?.entry.identity.sourceRevision, "v2");
  assert.equal(forecast?.timeline?.entry.identity.occurrenceId, null);
  assert.equal(forecast?.locationIsPreview, true);
  assert.match(forecast?.locationLabel ?? "", /2D/);
  assert.equal(loaded.grouped.projected.some((item) => item.scheduledDate === "2026-12-15"), false);
  const detail = await loadPmOccurrenceDetail(session, {
    facilityId: "f",
    departmentId: "p",
    occurrenceId: "o1",
    now: BEFORE_MIDNIGHT,
    client: client as never,
  });
  assert.equal(detail.row?.timeline?.entry.identity.occurrenceKey, due?.timeline?.entry.identity.occurrenceKey);

  const roomC = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
    spaceIdFilter: new Set(["2C"]),
  });
  assert.equal(roomC.grouped.dueToday.some((item) => item.occurrenceId === "o1"), true);
  assert.equal(roomC.grouped.projected.some((item) => item.scheduledDate === "2027-01-15"), false);
  assert.equal(roomC.grouped.dueToday.some((item) => item.occurrenceId === "o-unknown"), false);
  const roomD = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
    spaceIdFilter: new Set(["2D"]),
  });
  assert.equal(roomD.grouped.dueToday.some((item) => item.occurrenceId === "o1"), false);
  assert.ok(roomD.grouped.projected.some((item) => item.locationIsPreview && item.scheduledDate === "2027-01-15"));
  const emptyRooms = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
    spaceIdFilter: new Set(),
  });
  assert.equal(emptyRooms.counts.dueToday, 0);
  assert.equal(emptyRooms.counts.projected, 0);
  assert.equal(emptyRooms.publishedPlanCount, 1);
  const otherDepartment = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "dietary",
    now: BEFORE_MIDNIGHT,
    client: client as never,
  });
  assert.equal(otherDepartment.grouped.dueToday.length, 0);

  const cancelled = {
    ...repair,
    status: "CANCELLED",
    repairCode: "OLD-C",
    assignedEmployeeId: "former-tech",
    assignedEmployee: { firstName: "Former", lastName: "Technician" },
  };
  const replacement = {
    ...repair,
    id: "r2",
    repairCode: "NEW-D",
    status: "ASSIGNED",
    spaceId: "2D",
    space: { id: "2D", name: "2D" },
    assignedEmployeeId: "next-tech",
    assignedEmployee: { firstName: "New", lastName: "Technician" },
  };
  occurrence.workOrders = [cancelled];
  const cancelOnlyOld = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
    spaceIdFilter: new Set(["2C"]),
  });
  const cancelOnlyNew = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
    spaceIdFilter: new Set(["2D"]),
  });
  assert.equal(cancelOnlyOld.counts.dueToday, 1);
  assert.equal(cancelOnlyNew.counts.dueToday, 0);
  occurrence.workOrders = [cancelled, replacement];
  const departmentBoard = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
  });
  const oldRoom = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
    spaceIdFilter: new Set(["2C"]),
  });
  const newRoom = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
    spaceIdFilter: new Set(["2D"]),
  });
  const departmentRow = departmentBoard.grouped.dueToday.find((item) => item.occurrenceId === "o1");
  const scopedRow = newRoom.grouped.dueToday.find((item) => item.occurrenceId === "o1");
  assert.deepEqual(departmentRow?.workOrders.map((item) => item.id).sort(), ["r1", "r2"]);
  assert.equal(departmentRow?.timeline?.activeRepairId, "r2");
  assert.equal(oldRoom.counts.dueToday, 0);
  assert.equal(newRoom.counts.dueToday, 1);
  assert.equal(scopedRow?.spaceId, "2D");
  assert.deepEqual(scopedRow?.workOrders.map((item) => item.id), ["r2"]);
  assert.deepEqual(scopedRow?.timeline?.relatedRepairIds, ["r2"]);
  assert.equal(scopedRow?.timeline?.entry.identity.occurrenceKey, departmentRow?.timeline?.entry.identity.occurrenceKey);
  assert.equal(/OLD-C|former-tech|Former Technician|2C|"r1"/.test(JSON.stringify(newRoom.grouped)), false);
  assert.match(JSON.stringify(lastPlanWhere), /workOrders/);
  assert.match(JSON.stringify(lastPlanWhere), /2D/);
  const emptyAfter = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
    spaceIdFilter: new Set(),
  });
  assert.equal(emptyAfter.counts.dueToday, 0);
  assert.equal(emptyAfter.publishedPlanCount, 1);

  function viewed(order: typeof replacement) {
    return presentPmRepairDetail({
      now: BEFORE_MIDNIGHT,
      timeZone: ZONE,
      departmentId: "p",
      assetId: "a",
      repair: order,
      occurrence: {
        id: occurrence.id,
        planId: "p1",
        planVersionId: "v1",
        scheduledDate: occurrence.scheduledDate,
        status: occurrence.status,
        completedAt: occurrence.completedAt,
        skippedAt: occurrence.skippedAt,
        plan: { asset: { name: "Cooler" } },
        planVersion: { id: "v1", name: "Check cooler" },
      },
      authorizedRepairs: occurrence.workOrders.map((item) => ({
        id: item.id,
        status: item.status,
        spaceId: item.spaceId,
        unitId: item.unitId,
      })),
    })?.timeline;
  }
  const openDetail = await loadPmOccurrenceDetail(session, {
    facilityId: "f",
    departmentId: "p",
    occurrenceId: "o1",
    now: BEFORE_MIDNIGHT,
    client: client as never,
  });
  assert.equal(openDetail.row?.timeline?.entry.identity.placeId, "2D");
  for (const order of [cancelled, replacement]) {
    assert.deepEqual(viewed(order)?.entry.identity, openDetail.row?.timeline?.entry.identity);
  }
  assert.equal(viewed(cancelled)?.activeRepairId, openDetail.row?.timeline?.activeRepairId);
  assert.equal(viewed(replacement)?.activeRepairId, "r2");
  assert.deepEqual(
    [...(viewed(cancelled)?.relatedRepairIds ?? [])].sort(),
    [...(openDetail.row?.timeline?.relatedRepairIds ?? [])].sort(),
  );
  const staffView = presentPmRepairDetail({
    now: BEFORE_MIDNIGHT,
    timeZone: ZONE,
    departmentId: "p",
    assetId: "a",
    repair: replacement,
    occurrence: {
      id: occurrence.id,
      scheduledDate: occurrence.scheduledDate,
      status: occurrence.status,
      planVersion: { name: "Check cooler" },
    },
    authorizedRepairs: [{ id: "r2", status: "ASSIGNED", spaceId: "2D", unitId: "u" }],
  });
  assert.deepEqual(staffView?.timeline?.relatedRepairIds, ["r2"]);
  assert.equal(JSON.stringify(staffView).includes("r1"), false);
  const originalOnly = presentPmRepairDetail({
    now: BEFORE_MIDNIGHT,
    timeZone: ZONE,
    departmentId: "p",
    assetId: "a",
    repair: cancelled,
    occurrence: {
      id: occurrence.id,
      scheduledDate: occurrence.scheduledDate,
      status: occurrence.status,
      planVersion: { name: "Check cooler" },
    },
    authorizedRepairs: [cancelled],
  });
  assert.equal(originalOnly?.timeline?.entry.identity.placeId, "2C");
  assert.equal(originalOnly?.timeline?.activeRepairId, null);
  assert.deepEqual(originalOnly?.timeline?.relatedRepairIds, ["r1"]);
  const held = presentPmRepairDetail({
    now: BEFORE_MIDNIGHT,
    timeZone: ZONE,
    departmentId: "p",
    assetId: "a",
    repair: cancelled,
    occurrence: {
      id: occurrence.id,
      scheduledDate: occurrence.scheduledDate,
      status: "OPEN",
      planVersion: { name: "Check cooler" },
    },
    authorizedRepairs: [
      { id: "r1", status: "CANCELLED", spaceId: "2C", unitId: "u" },
      { id: "hold", status: "ON_HOLD", spaceId: "2D", unitId: "u" },
    ],
  });
  assert.equal(held?.timeline?.entry.identity.placeId, "2D");
  assert.equal(held?.timeline?.activeRepairId, "hold");
  assert.equal(held?.timeline?.entry.acceptsCompletion, false);
  occurrence.status = "COMPLETED";
  occurrence.completedAt = BEFORE_MIDNIGHT;
  occurrence.workOrders = [cancelled, { ...replacement, status: "COMPLETED" }];
  const closedRoom = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
    spaceIdFilter: new Set(["2D"]),
  });
  const closedDepartment = await loadPmRunBoard(session, {
    facilityId: "f",
    departmentId: "p",
    now: BEFORE_MIDNIGHT,
    client: client as never,
  });
  assert.equal(closedRoom.counts.completed, 1);
  assert.equal(/OLD-C|former-tech|Former Technician|2C|"r1"/.test(JSON.stringify(closedRoom.grouped)), false);
  assert.deepEqual(
    closedDepartment.grouped.completed.find((item) => item.occurrenceId === "o1")?.workOrders.map((item) => item.id).sort(),
    ["r1", "r2"],
  );
  const closedDetail = await loadPmOccurrenceDetail(session, {
    facilityId: "f",
    departmentId: "p",
    occurrenceId: "o1",
    now: BEFORE_MIDNIGHT,
    client: client as never,
  });
  assert.equal(closedDetail.row?.timeline?.entry.identity.placeId, "2D");
  for (const order of [cancelled, { ...replacement, status: "COMPLETED" }]) {
    assert.deepEqual(viewed(order)?.entry.identity, closedDetail.row?.timeline?.entry.identity);
  }
  const closedRepair = { ...replacement, status: "COMPLETED", space: null, spaceId: null };
  occurrence.workOrders = [closedRepair];
  const unitDetail = await loadPmOccurrenceDetail(session, {
    facilityId: "f",
    departmentId: "p",
    occurrenceId: "o1",
    now: BEFORE_MIDNIGHT,
    client: client as never,
  });
  const unitPage = presentPmRepairDetail({
    now: BEFORE_MIDNIGHT,
    timeZone: ZONE,
    departmentId: "p",
    assetId: "a",
    repair: closedRepair,
    occurrence: {
      id: occurrence.id,
      scheduledDate: occurrence.scheduledDate,
      status: occurrence.status,
      completedAt: occurrence.completedAt,
      planVersion: { id: "v1", name: "Check cooler" },
    },
    authorizedRepairs: [{ id: closedRepair.id, status: closedRepair.status, spaceId: null, unitId: "u" }],
  });
  assert.equal(unitDetail.row?.timeline?.entry.identity.placeId, "u");
  assert.equal(unitPage?.timeline?.entry.identity.placeId, "u");
  assert.equal(closedDetail.row?.timeline?.activeRepairId, null);
  assert.equal(viewed({ ...replacement, status: "COMPLETED" })?.activeRepairId, null);
  const labelOnly = presentPmWorkOrderContext({
    workOrderKind: "PREVENTIVE",
    now: BEFORE_MIDNIGHT,
    timeZone: ZONE,
    pmOccurrence: { id: occurrence.id, scheduledDate: occurrence.scheduledDate, planVersion: { name: "Check cooler" } },
  });
  assert.equal(labelOnly?.planName, "Check cooler");
  assert.notEqual(labelOnly?.timeline?.entry?.ownerStatus, "OPEN");

  allowed = false;
  const before = detailReads;
  const denied = await loadPmOccurrenceDetail(session, {
    facilityId: "f",
    departmentId: "p",
    occurrenceId: "o1",
    now: BEFORE_MIDNIGHT,
    client: client as never,
  });
  assert.equal(denied.row, null);
  assert.equal(denied.planHref, null);
  assert.equal(denied.cadenceSummary, null);
  assert.equal(denied.versionNumber, null);
  assert.equal(detailReads, before);
  assert.equal(JSON.stringify(denied).includes("2C"), false);
  assert.equal(JSON.stringify(denied).includes("Check cooler"), false);
});
