import type { SupervisorAssetExceptionItem } from "@/lib/asset-operations/load-runtime-assets";
import { presentDashboardWorkspace } from "@/lib/dashboard/runtime/from-runtime-state";
import type { WorkspaceActivityRaw } from "@/lib/dashboard/activity";
import type { RunLogRequirementView } from "@/lib/canonical-logs/run-presentation";
import type { PmRunBoardCounts } from "@/lib/preventive-maintenance/run-board";
import type { GmCycleSummary } from "@/lib/operational-cycles/load-gm-cycle-summary";
import type { RunDepartmentOperationPresentation } from "@/lib/operational-cycles/present-run-operation";
import type { RuntimeLocationState } from "@/lib/runtime-location-state";
import { staffingCautionForRooms } from "@/lib/runtime-location-state/staffing-status";
import type { SupervisorDailyCoverageProjection } from "@/lib/scheduling/supervisor-daily-coverage";
import type { CallDownData } from "@/lib/scheduling/call-down";
import type { HandoffData } from "@/lib/staffing/handoffs/handoffs";
import type { OperatingLocationStatus } from "@/lib/todays-work/operating-locations/types";
import { presentTimelineScope } from "@/lib/timeline";

import { plural, type DashboardAttentionItem } from "../attention";
import { attentionFromCoverage, callOffsForPlaces, unresolvedCallOffItems } from "../attention-mappers/coverage";
import { attentionFromRecords } from "../attention-mappers/records";
import type { PlantTriageRequestFact } from "../attention-mappers/plant-requests";
import type { NotConfiguredReason } from "../capabilities";
import type { DashboardFacilityReadiness, DashboardMenuFacts } from "../facts";
import type { DashboardDepartmentAccessMode } from "../viewer/types";

import type {
  CardResult,
  DashboardCardLine,
  DashboardMetric,
  DashboardReadyModel,
  DashboardSummaryModel,
} from "./types";

const QUIET = "No alerts reported.";

export function ready(metrics: DashboardMetric[], lines: DashboardCardLine[] = [], attention: DashboardAttentionItem[] = []): CardResult<DashboardReadyModel> {
  return { state: "ready", model: { metrics, lines }, attention };
}

export function summary(metrics: DashboardMetric[]): CardResult<DashboardSummaryModel> {
  return { state: "ready", model: { metrics }, attention: [] };
}

export function quiet(message = QUIET): CardResult<never> {
  return { state: "quiet", message };
}

function tone(late: number, attentionCount: number): DashboardMetric["tone"] {
  if (late > 0) return "late";
  if (attentionCount > 0) return "attention";
  return "ok";
}

function metric(label: string, value: number | string, metricTone: DashboardMetric["tone"]): DashboardMetric {
  return { label, value, tone: metricTone };
}

function line(input: {
  id: string;
  title: string;
  detail?: string | null;
  tone: DashboardMetric["tone"];
  href?: string | null;
}): DashboardCardLine {
  return {
    id: input.id,
    title: input.title,
    detail: input.detail ?? null,
    tone: input.tone,
    href: input.href ?? null,
  };
}

export function presentCoverage(input: {
  departmentIds: readonly string[];
  states: readonly RuntimeLocationState[];
  callOffs: readonly CallDownData[];
  coverage: readonly SupervisorDailyCoverageProjection[];
  team: boolean;
  mode: "full" | "summary";
  places?: ReadonlySet<string> | null;
  callOffsUnavailable?: boolean;
  coverageUnavailable?: boolean;
}): CardResult<DashboardReadyModel> | CardResult<DashboardSummaryModel> {
  if (input.places && input.places.size === 0) {
    return quiet("No rooms are in this view.");
  }
  const states = input.states.filter(({ identity: { location } }) =>
    input.departmentIds.includes(location.departmentId) && (!input.places || input.places.has(location.spaceId)),
  );
  const caution = states.length === 0 ? "Staffing unavailable" : staffingCautionForRooms(states);
  const applicable = states.some((state) => state.coverage.availability === "evaluated"
    && state.answers.responsible.need.some((row) => row.state !== "NOT_APPLICABLE"));
  const callOffs = input.places
    ? input.callOffs.map((row) => callOffsForPlaces(row, states, input.places ?? null))
    : input.callOffs;
  const gaps = input.departmentIds.flatMap((departmentId) =>
    attentionFromCoverage({ departmentId, states, callDowns: null, places: input.places }),
  );
  const gapCallOffs = unresolvedCallOffItems(callOffs, states, input.places ?? null);
  const verifiedCallOffItems = callOffs.reduce((sum, row) => sum + row.items.length, 0);
  const floorsUncovered = input.team
    ? 0
    : input.coverage.reduce((sum, row) => sum + row.summary.floorUncoveredCount, 0);
  const needingPlace = input.team
    ? 0
    : input.coverage.reduce(
        (sum, row) => sum + row.employees.filter((employee) => employee.relationship === "SCHEDULED_UNASSIGNED").length,
        0,
      );
  const sourceFailed = Boolean(input.callOffsUnavailable || input.coverageUnavailable);
  if (
    sourceFailed &&
    gaps.length === 0 &&
    gapCallOffs.length === 0 &&
    verifiedCallOffItems === 0 &&
    floorsUncovered === 0 &&
    needingPlace === 0
  ) {
    return { state: "unavailable", reason: "error" };
  }
  const gapMetric = caution && gaps.length === 0
    ? metric("Coverage", caution, "attention")
    : !applicable
      ? metric("Coverage", "No current need", "ok")
      : metric("Coverage gaps", gaps.length, tone(gaps.length, 0));
  const callOffCountKnown = (!input.callOffsUnavailable || verifiedCallOffItems > 0)
    && ((!caution && applicable) || gapCallOffs.length > 0);
  const callOffMetric = metric(
    "Call-offs not covered",
    callOffCountKnown ? gapCallOffs.length : "Unavailable",
    callOffCountKnown ? tone(gapCallOffs.length, 0) : "attention",
  );
  if (input.mode === "summary") {
    return summary([
      gapMetric,
      ...(caution && gaps.length > 0 ? [metric("Coverage", caution, "attention")] : []),
      callOffMetric,
      ...(sourceFailed ? [metric("Coverage results", "Incomplete", "attention")] : []),
    ]);
  }
  if (
    !sourceFailed &&
    !caution &&
    gaps.length === 0 &&
    gapCallOffs.length === 0 &&
    floorsUncovered === 0 &&
    needingPlace === 0
  ) {
    return quiet(applicable ? "Coverage is in place." : "No current staffing need.");
  }
  const lines = [
    ...gaps.map((item) => line({ id: item.id, title: item.title, detail: item.detail, tone: "late", href: item.href })),
    ...(input.callOffsUnavailable
      ? [line({ id: "call-offs-incomplete", title: "Some call-off results are incomplete", tone: "attention" })]
      : []),
    ...(input.coverageUnavailable || (caution && gaps.length > 0)
      ? [line({ id: "coverage-incomplete", title: caution ?? "Some coverage results are incomplete", tone: "attention" })]
      : []),
    ...gapCallOffs.map((item) =>
      line({
        id: item.id,
        title: item.employeeName,
        detail: item.reason,
        tone: "late",
        href: item.staffingHref,
      }),
    ),
    ...(input.team
      ? []
      : input.coverage.flatMap((row) =>
          row.employees
            .filter((employee) => employee.relationship === "SCHEDULED_UNASSIGNED")
            .map((employee) =>
              line({
                id: employee.employeeId,
                title: `${employee.employeeFirstName} ${employee.employeeLastName}`.trim(),
                detail: employee.relationshipLabel,
                tone: "attention",
                href: employee.assignCoverageHref,
              }),
            ),
        )),
  ];
  return ready(
    [
      gapMetric,
      callOffMetric,
      ...(floorsUncovered > 0 ? [metric("Floors uncovered", floorsUncovered, "late")] : []),
      ...(needingPlace > 0 ? [metric("People needing a place", needingPlace, "attention")] : []),
    ],
    lines,
  );
}

export function presentCallOffs(input: {
  callOffs: readonly CallDownData[];
  unavailable?: boolean;
  /** Shift ids whose evaluated need is still open. Null means coverage could not be established. */
  unresolvedShiftIds?: ReadonlySet<string> | null;
}): CardResult<DashboardReadyModel> {
  const items = input.callOffs.flatMap((row) => row.items);
  if (input.unresolvedShiftIds === undefined) {
    const open = input.callOffs.reduce((sum, row) => sum + row.summary.open, 0);
    const covered = input.callOffs.reduce((sum, row) => sum + row.summary.covered, 0);
    if (input.unavailable && open === 0 && covered === 0) return { state: "unavailable", reason: "error" };
    if (open === 0) return quiet(covered > 0 ? "Today's call-offs are covered." : "No call-offs today.");
    const lines = items
      .filter((item) => item.status === "open")
      .map((item) =>
        line({
          id: item.id,
          title: item.employeeName,
          detail: item.reason,
          tone: "late",
          href: item.staffingHref,
        }),
      );
    return ready(
      [metric("Not covered", open, "late"), metric("Covered", covered, "ok")],
      input.unavailable
        ? [...lines, line({ id: "call-offs-incomplete", title: "Some call-off results are incomplete", tone: "attention" })]
        : lines,
    );
  }
  if (items.length === 0 && input.unavailable) return { state: "unavailable", reason: "error" };
  if (items.length === 0 && input.unresolvedShiftIds === null) return { state: "unavailable", reason: "error" };
  if (items.length === 0) return quiet("No call-offs today.");
  const unresolved = input.unresolvedShiftIds;
  const gaps = unresolved ? items.filter((item) => unresolved.has(item.id)) : [];
  const recorded = unresolved ? items.filter((item) => !unresolved.has(item.id)) : items;
  const lines = [
    ...gaps.map((item) =>
      line({ id: item.id, title: item.employeeName, detail: item.reason, tone: "late", href: item.staffingHref }),
    ),
    ...recorded.map((item) =>
      line({ id: item.id, title: item.employeeName, detail: item.reason, tone: "ok", href: item.staffingHref }),
    ),
    ...(input.unavailable || unresolved === null
      ? [line({ id: "call-offs-incomplete", title: "Some call-off results are incomplete", tone: "attention" })]
      : []),
  ];
  return ready(
    [
      ...(gaps.length > 0 ? [metric("Not covered", gaps.length, "late")] : []),
      metric("Recorded", recorded.length, recorded.length > 0 ? "ok" : "ok"),
    ],
    lines,
  );
}

function trackedWork(presentation: RunDepartmentOperationPresentation) {
  const tracked = presentation.keyTimeSummaries.filter((row) => row.occurrenceTracking !== "NONE" && row.total > 0);
  const remaining = tracked.filter((row) => row.completed < row.total);
  const status = presentation.configuration === "not_configured"
    ? "No service plan"
    : presentation.configuration === "missing_participation"
      ? "Service locations unconfirmed"
      : remaining.length > 0
        ? "Key Points pending"
        : tracked.length > 0 ? "Tracked Key Points complete" : "No Key Points due";
  return { remaining, status };
}

export function presentShiftNow(input: {
  presentation: RunDepartmentOperationPresentation | null;
  states: readonly RuntimeLocationState[];
  staffingUnavailable?: boolean;
  mode: "full" | "summary";
}): CardResult<DashboardReadyModel> | CardResult<DashboardSummaryModel> {
  const { presentation } = input;
  if (!presentation) return { state: "unavailable", reason: "error" };
  const { remaining, status } = trackedWork(presentation);
  const late = presentDashboardWorkspace(input.states).pace.at_risk > 0 || presentation.overdueIncompleteCount > 0;
  const caution = input.staffingUnavailable ? "Staffing unavailable" : staffingCautionForRooms(input.states);
  const current = presentation.currentOperations[0];
  const next = presentation.nextOperation;
  const where = (current
    ? [current.cycleLabel, current.phaseLabel, current.windowLabel]
    : [next?.label, next?.windowLabel]).filter(Boolean).join(" · ");
  const rhythm = late ? "Late" : status;
  const metrics = [
    metric("Operating Rhythm", rhythm, late ? "late" : presentation.configuration === "configured" ? "ok" : "attention"),
    ...(caution ? [metric("Coverage", caution, "attention")] : []),
  ];
  if (input.mode === "summary") return summary(metrics);
  if (!where && !late && !caution && !remaining.length) return quiet(`${status}.`);
  const nextKey = remaining[0];
  return ready(
    [...(where ? [metric(current ? "Now" : "Next", where, late ? "late" : "ok")] : []), ...metrics],
    nextKey
      ? [line({ id: "next-key", title: nextKey.label, detail: nextKey.dueLabel, tone: nextKey.overdue > 0 ? "late" : "ok" })]
      : [],
  );
}

export function presentTimeline(input: {
  presentation: RunDepartmentOperationPresentation | null;
  summary: GmCycleSummary | null;
  mode: "full" | "summary";
}): CardResult<DashboardReadyModel> | CardResult<DashboardSummaryModel> {
  if (!input.presentation) return { state: "unavailable", reason: "error" };
  const lateCount = (input.summary?.readiness.late ?? 0) + input.presentation.keyTimeSummaries.reduce((sum, row) => sum + row.overdue, 0);
  const { remaining, status } = trackedWork(input.presentation);
  const scope = presentTimelineScope({ availability: "evaluated", entries: remaining });
  const late = lateCount > 0;
  const unconfirmed = (input.summary?.readiness.notConfirmed ?? 0) > 0;
  if (input.mode === "summary") {
    return summary([metric(
      "Operating Rhythm",
      late ? "Late" : unconfirmed ? "Readiness unconfirmed" : status,
      late ? "late" : unconfirmed || input.presentation.configuration !== "configured" ? "attention" : "ok",
    )]);
  }
  if (scope.isEmpty && !late) return quiet(unconfirmed ? "Readiness unconfirmed." : `${status}.`);
  return ready(
    [
      metric("Late", lateCount, tone(lateCount, 0)),
      metric("Still to come", remaining.length, tone(0, remaining.length)),
    ],
    remaining.map((row) =>
      line({
        id: row.occurrenceKey ?? row.label,
        title: row.label,
        detail: `${row.completed} of ${row.total} · ${row.dueLabel}`,
        tone: row.overdue > 0 ? "late" : "attention",
      }),
    ),
  );
}

export function presentRecords(input: {
  departmentIds: readonly string[];
  states: readonly RuntimeLocationState[];
  requirements: readonly RunLogRequirementView[];
  mode: "full" | "summary";
}): CardResult<DashboardReadyModel> | CardResult<DashboardSummaryModel> {
  const attention = input.departmentIds.flatMap((departmentId) =>
    attentionFromRecords({
      departmentId,
      engine: "CANONICAL",
      states: input.states,
      requirements: input.requirements,
    }),
  );
  const overdue = attention.filter((item) => item.severity === "act_now").length;
  const due = attention.filter((item) => item.severity === "due_soon").length;
  const completed = input.requirements.filter((row) => row.productState === "COMPLETED" || row.productState === "COMPLETED_WITH_EXCEPTION").length;
  if (input.mode === "summary") {
    return summary([
      metric("Overdue", overdue, tone(overdue, 0)),
      metric("Due", due, tone(0, due)),
      metric("Completed", completed, "ok"),
    ]);
  }
  if (attention.length === 0) return quiet("No Records need attention in this view.");
  return ready(
    [metric("Overdue", overdue, tone(overdue, 0)), metric("Due", due, tone(0, due)), metric("Completed", completed, "ok")],
    attention.map((item) =>
      line({
        id: item.id,
        title: item.title,
        detail: item.detail,
        tone: item.severity === "act_now" ? "late" : "attention",
        href: item.href,
      }),
    ),
  );
}

export function presentMaintenance(input: {
  exceptions: readonly SupervisorAssetExceptionItem[];
  orders: readonly { id: string; title: string; detail: string; late: boolean; href: string }[];
  openCount?: number;
  incomplete?: boolean;
}): CardResult<DashboardReadyModel> {
  const open = input.openCount ?? input.exceptions.length + input.orders.length;
  if (open === 0 && input.incomplete) return { state: "unavailable", reason: "error" };
  if (open === 0) return quiet("Nothing is waiting on a repair.");
  const late = input.exceptions.filter((item) => item.temporal === "Late").length + input.orders.filter((order) => order.late).length;
  const lines = [
    ...input.exceptions.map((item) =>
      line({
        id: item.issueId ?? item.workOrderId ?? item.assetId ?? item.sourceHref,
        title: item.status,
        detail: item.unitName,
        tone: item.temporal === "Late" ? "late" : "attention",
        href: item.sourceHref,
      }),
    ),
    ...input.orders.map((order) =>
      line({ id: order.id, title: order.title, detail: order.detail, tone: order.late ? "late" : "attention", href: order.href }),
    ),
    ...(input.incomplete
      ? [line({ id: "maintenance-incomplete", title: "Some work order results are incomplete", tone: "attention" })]
      : []),
  ];
  return ready(
    [metric("Open", open, tone(late, open))],
    lines,
  );
}

export function presentPm(input: {
  counts: PmRunBoardCounts;
  publishedPlanCount: number;
  incomplete?: boolean;
}): CardResult<DashboardReadyModel> {
  const actionable =
    input.counts.overdue +
    input.counts.dueToday +
    input.counts.dueSoon +
    input.counts.unassigned +
    input.counts.needsConfiguration;
  if (input.publishedPlanCount === 0 && actionable === 0 && !input.incomplete) {
    return { state: "not_configured", reason: { capability: "plant.maintenance", message: "No preventive maintenance plans are published." } };
  }
  const lines = [
    ...(input.counts.needsConfiguration > 0
      ? [line({ id: "pm-needs-configuration", title: "Needs configuration", tone: "attention" })]
      : []),
    ...(input.incomplete
      ? [line({ id: "pm-incomplete", title: "Some preventive maintenance results are incomplete", tone: "attention" })]
      : []),
  ];
  if (actionable === 0) {
    if (input.incomplete) {
      return ready([metric("Overdue", 0, "ok")], lines);
    }
    return quiet("Preventive maintenance is up to date.");
  }
  return ready(
    [
      metric("Overdue", input.counts.overdue, tone(input.counts.overdue, 0)),
      metric("Due today", input.counts.dueToday, tone(0, input.counts.dueToday)),
      metric("Unassigned", input.counts.unassigned, tone(0, input.counts.unassigned)),
      ...(input.counts.dueSoon > 0 ? [metric("Due soon", input.counts.dueSoon, tone(0, input.counts.dueSoon))] : []),
      ...(input.counts.needsConfiguration > 0
        ? [metric("Needs configuration", input.counts.needsConfiguration, tone(0, input.counts.needsConfiguration))]
        : []),
    ],
    lines,
  );
}

export function presentTriage(requests: readonly PlantTriageRequestFact[] | null): CardResult<DashboardReadyModel> {
  const waiting = requests ?? [];
  if (waiting.length === 0) return quiet("Nothing is waiting to be routed.");
  const late = waiting.filter((request) => request.priority === "EMERGENCY" || request.priority === "URGENT").length;
  return ready(
    [metric("Waiting", waiting.length, tone(late, waiting.length))],
    waiting.map((request) =>
      line({
        id: request.id,
        title: request.summary,
        detail: request.requestingDepartment.name,
        tone: request.priority === "EMERGENCY" || request.priority === "URGENT" ? "late" : "attention",
        href: "/repairs",
      }),
    ),
  );
}

export function presentAttention(items: readonly DashboardAttentionItem[], caution?: string | null): CardResult<DashboardReadyModel> {
  if (items.length === 0 && !caution) return quiet();
  const warnings = caution ? [line({ id: "coverage-incomplete", title: caution, tone: "attention" })] : [];
  const late = items.filter((item) => item.severity === "act_now").length;
  return ready(
    items.length ? [metric("Needs someone", items.length, tone(late, items.length))] : [],
    [...warnings, ...items.map((item) =>
      line({
        id: item.id,
        title: item.title,
        detail: item.detail,
        tone: item.severity === "act_now" ? "late" : item.severity === "due_soon" ? "attention" : "ok",
        href: item.href,
      }),
    )],
    [...items],
  );
}

export function presentRounds(locations: readonly OperatingLocationStatus[]): CardResult<DashboardReadyModel> {
  const walking = locations.filter((location) => location.derivedStatus !== "on_track");
  if (walking.length === 0) return quiet("No rounds due.");
  return ready(
    [metric("To walk", walking.length, tone(locations.filter((row) => row.derivedStatus === "needs_attention").length, walking.length))],
    walking.map((location) =>
      line({
        id: location.location.id,
        title: location.displayName,
        detail: location.derivedStatus === "unverified"
          ? location.staffing.label
          : location.issueSummary ?? location.currentOperation.label,
        tone: location.derivedStatus === "needs_attention" ? "late" : "attention",
        href: location.href,
      }),
    ),
  );
}

export function presentHandoff(data: HandoffData): CardResult<DashboardReadyModel> {
  if (data.isClear) return quiet("The next shift has a clear handoff.");
  const late = data.summary.critical + data.summary.high;
  const items = data.sections.flatMap((section) => section.items);
  return ready(
    [metric("To hand off", data.summary.total, tone(late, data.summary.total))],
    items.map((item) =>
      line({
        id: item.id,
        title: item.title,
        detail: item.detail,
        tone: item.priority === "critical" || item.priority === "high" ? "late" : "attention",
        href: item.primaryHref,
      }),
    ),
  );
}

export function presentMenus(input: { menus: DashboardMenuFacts; roomIds: readonly string[] }): CardResult<DashboardReadyModel> {
  if (input.menus.unavailable) return { state: "unavailable", reason: "error" };
  const active = input.menus.menus;
  const missingSetup = active.filter((menu) => menu.locationCount === 0 || menu.cycleCount === 0);
  const covered = new Set(active.flatMap((menu) => menu.spaceIds));
  const missingRooms = input.roomIds.filter((roomId) => !covered.has(roomId)).length;
  if (active.length === 0) {
    return ready([metric("Active menus", 0, "attention")], [line({ id: "none", title: "No Menu is active", tone: "attention", href: "/menus" })]);
  }
  return ready(
    [
      metric("Active menus", active.length, "ok"),
      metric("Locations without a Menu", missingRooms, tone(0, missingRooms)),
    ],
    [
      ...active.map((menu) => line({ id: menu.id, title: menu.name, detail: "Active", tone: "ok", href: `/menus/${menu.id}` })),
      ...missingSetup.map((menu) =>
        line({
          id: `${menu.id}:setup`,
          title: menu.name,
          detail: menu.locationCount === 0 ? "This active Menu has no locations yet." : "This active Menu has no Operational Cycles yet.",
          tone: "attention",
          href: `/menus/${menu.id}`,
        }),
      ),
    ],
  );
}

export type GlanceRow = {
  departmentId: string;
  name: string;
  access: DashboardDepartmentAccessMode;
  operatingModel: "SELF_OPERATED" | "VENDOR_RUN";
  operatorName: string | null;
  attention: number;
  coverageGaps: number;
  overdueRecords: number;
  openWorkOrders: number;
  openRequests: number;
  workOrdersUnavailable?: boolean;
  staffingCaution?: string | null;
};

export function presentGlance(rows: readonly GlanceRow[]): CardResult<DashboardReadyModel> {
  if (rows.length === 0) return quiet("No Departments are on this Dashboard.");
  const needing = rows.filter(
    (row) =>
      row.workOrdersUnavailable || row.staffingCaution ||
      row.attention + row.coverageGaps + row.overdueRecords + row.openWorkOrders + row.openRequests > 0,
  );
  return ready(
    [metric("Departments needing attention", needing.length, tone(needing.length, 0))],
    rows.map((row) => {
      const countsOnly = row.access === "SUMMARY";
      const operator =
        row.operatingModel === "VENDOR_RUN"
          ? countsOnly || !row.operatorName
            ? "Vendor-run"
            : `Vendor-run · ${row.operatorName}`
          : "Self-operated";
      const counts = [
        row.attention > 0 ? plural(row.attention, "place needs attention", "places need attention") : null,
        row.coverageGaps > 0 ? plural(row.coverageGaps, "coverage gap") : null,
        row.staffingCaution,
        row.overdueRecords > 0 ? plural(row.overdueRecords, "overdue Record") : null,
        row.openWorkOrders > 0 ? plural(row.openWorkOrders, "open repair") : null,
        row.workOrdersUnavailable ? "Work order results are incomplete" : null,
        row.openRequests > 0 ? plural(row.openRequests, "open request to Plant") : null,
      ].filter((part): part is string => part != null);
      const hot = row.attention + row.overdueRecords + row.coverageGaps + row.openRequests;
      return line({
        id: row.departmentId,
        title: row.name,
        detail: counts.length > 0 ? `${operator} · ${counts.join(" · ")}` : operator,
        tone: tone(hot, row.workOrdersUnavailable || row.staffingCaution ? 1 : 0),
        href: countsOnly ? null : `/dashboard?scope=department:${row.departmentId}`,
      });
    }),
  );
}

export function presentDepartmentSetup(input: {
  reasons: readonly NotConfiguredReason[];
  mode: "full" | "summary";
}): CardResult<DashboardReadyModel> | CardResult<DashboardSummaryModel> {
  const open = input.reasons.length > 0;
  if (input.mode === "summary") {
    return summary([metric("Setup", open ? "Not complete" : "Complete", open ? "attention" : "ok")]);
  }
  if (!open) return quiet("Setup is complete.");
  return ready(
    [metric("Still to set up", input.reasons.length, "attention")],
    input.reasons.map((reason) =>
      line({ id: reason.capability, title: reason.message, tone: "attention", href: null }),
    ),
  );
}

export function presentFacilitySetup(readiness: DashboardFacilityReadiness): CardResult<DashboardReadyModel> {
  const missingLeader = readiness.needingHead.length;
  const missingPeople = readiness.unassignedPeople;
  const missingPlaces = readiness.locations === 0 ? 1 : 0;
  if (missingLeader === 0 && missingPeople === 0 && missingPlaces === 0) return quiet("The facility is set up.");
  return ready(
    [
      metric("Departments missing a leader", missingLeader, tone(0, missingLeader)),
      metric("People missing a Department", missingPeople, tone(0, missingPeople)),
      metric("Locations", readiness.locations, missingPlaces > 0 ? "attention" : "ok"),
    ],
    readiness.needingHead.map((department) =>
      line({
        id: department.id,
        title: department.name,
        detail: "Needs a head",
        tone: "attention",
        href: "/admin/departments",
      }),
    ),
  );
}

export function presentActivity(activity: WorkspaceActivityRaw): CardResult<DashboardReadyModel> {
  const lines = [
    ...activity.repairsOpened.map((row) =>
      line({ id: `opened:${row.id}`, title: row.title, detail: `${row.unitName} · opened`, tone: "attention", href: `/repairs/${row.id}` }),
    ),
    ...activity.repairsResolved.map((row) =>
      line({ id: `resolved:${row.id}`, title: row.title, detail: `${row.unitName} · resolved`, tone: "ok", href: `/repairs/${row.id}` }),
    ),
    ...activity.knowledgePublished.map((row) =>
      line({ id: `knowledge:${row.id}`, title: row.title, detail: "Procedure published", tone: "ok", href: "/admin/knowledge" }),
    ),
  ];
  if (lines.length === 0) return quiet("Nothing changed in the last seven days.");
  return ready([metric("Changes", lines.length, "ok")], lines);
}

export function presentShortcuts(
  actions: readonly { id: string; title: string; href: string }[],
): CardResult<DashboardReadyModel> {
  if (actions.length === 0) return quiet("No shortcuts are open for this role.");
  return ready(
    [],
    actions.map((action) => line({ id: action.id, title: action.title, tone: "ok", href: action.href })),
  );
}
