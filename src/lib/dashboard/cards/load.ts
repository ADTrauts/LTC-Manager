import { hasAtLeastRole } from "@/lib/access";
import { staffingCautionForRooms } from "@/lib/runtime-location-state/staffing-status";
import type { SupervisorAssetExceptionItem } from "@/lib/asset-operations/load-runtime-assets";
import { projectWorkOrder } from "@/lib/timeline";
import { workOrderPriorityAuthorityLabel, workOrderStatusAuthorityLabel } from "@/lib/asset-operations/work-order-semantics";
import { buildQuickActions } from "@/lib/dashboard/shortcuts/build-quick-actions";
import { resolveCompositionConfig } from "@/lib/dashboard/shortcuts/workspace-composition";
import type { WorkspaceContext } from "@/lib/dashboard/shortcuts/types";
import { emptyPmRunBoardCounts, type PmRunBoardCounts } from "@/lib/preventive-maintenance/run-board";
import { presentHandoffsFromBoard } from "@/lib/staffing/handoffs/present-handoffs-from-board";
import { summarizeCallDowns } from "@/lib/scheduling/call-down";

import { mergeAttentionItems, scopeAttentionToViewer, type DashboardAttentionItem } from "../attention";
import { assetExceptionSourceId, attentionFromAssetExceptions } from "../attention-mappers/asset-exceptions";
import { attentionFromWorkOrders, type DashboardWorkOrderRow } from "../attention-mappers/work-orders";
import { attentionFromCoverage, callOffsForPlaces, unresolvedCallOffShiftIds, verifiedCallOffShiftIds } from "../attention-mappers/coverage";
import { attentionFromMenus } from "../attention-mappers/menus";
import { attentionFromPlantPm } from "../attention-mappers/plant-pm";
import { attentionFromPlantRequests } from "../attention-mappers/plant-requests";
import { attentionFromRecords } from "../attention-mappers/records";
import { attentionFromRuntimeLocations } from "../attention-mappers/runtime-locations";
import { isDashboardHrefAuthorized } from "../drill-down";
import type { DashboardFactPack } from "../facts";
import type { DashboardViewer } from "../viewer/types";

import {
  presentActivity,
  presentAttention,
  presentCallOffs,
  presentCoverage,
  presentDepartmentSetup,
  presentFacilitySetup,
  presentGlance,
  presentHandoff,
  presentMaintenance,
  presentMenus,
  presentPm,
  presentRecords,
  presentRounds,
  presentShiftNow,
  presentShortcuts,
  presentTimeline,
  presentTriage,
  quiet,
  type GlanceRow,
} from "./present";
import type { CardLoadInput, CardResult, DashboardReadyModel, DashboardSummaryModel } from "./types";

const WRITE_SHORTCUTS = new Set(["report-issue", "assignment-board"]);
const HIDDEN_SHORTCUTS = new Set(["new-inspection", "operations-center"]);

async function safe<T>(load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load();
  } catch {
    return fallback;
  }
}

/** PM reads only. A thrown message is an operational failure. Permission is an explicit flag or canView. */
async function readPmBoard<T extends { authority?: { canView?: boolean } | null }>(
  load: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; denied: boolean }> {
  try {
    const value = await load();
    if (value.authority?.canView === false) return { ok: false, denied: true };
    return { ok: true, value };
  } catch (error) {
    const denied = Boolean(
      error &&
        typeof error === "object" &&
        "authorizationDenied" in error &&
        (error as { authorizationDenied?: boolean }).authorizationDenied === true,
    );
    return { ok: false, denied };
  }
}

async function readSource<T>(load: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; denied: boolean }> {
  try {
    return { ok: true, value: await load() };
  } catch (error) {
    const denied = Boolean(
      error &&
        typeof error === "object" &&
        ("authorizationDenied" in error
          ? (error as { authorizationDenied?: boolean }).authorizationDenied
          : error instanceof Error && /denied/i.test(error.message)),
    );
    return { ok: false, denied };
  }
}

/** Facility cards cannot use one mode for every Department. None contributes nothing. */
function departmentContribution(viewer: DashboardViewer, departmentId: string): "detail" | "summary" | "none" {
  const access = viewer.departmentAccess;
  if (!access || Object.keys(access).length === 0) return "detail";
  const mode = access[departmentId];
  if (mode === "SUMMARY") return "summary";
  if (mode === "MANAGE" || mode === "VIEW") return "detail";
  return "none";
}

function repairOwnedBy(departmentId: string, order: DashboardWorkOrderRow): boolean {
  const responsible = order.workOrder.responsibleDepartmentId;
  return !responsible || responsible === departmentId;
}

function teamPlaces(viewer: DashboardViewer): ReadonlySet<string> | null {
  return viewer.scope?.kind === "TEAM" ? new Set(viewer.scope.roomIds) : null;
}

function listedWorkOrders(value: unknown): {
  rows: DashboardWorkOrderRow[];
  openCount: number | null;
  detailIncomplete: boolean;
} {
  const rows = Array.isArray(value) ? (value as DashboardWorkOrderRow[]) : [];
  const meta = value as { openCount?: unknown; detailIncomplete?: unknown } | null;
  return {
    rows,
    openCount: typeof meta?.openCount === "number" ? meta.openCount : null,
    detailIncomplete: meta?.detailIncomplete === true,
  };
}

function maintenanceStatusLabel(status: string): string {
  switch (status) {
    case "ASSIGNED":
    case "IN_PROGRESS":
    case "ON_HOLD":
    case "COMPLETED":
    case "CANCELED":
      return workOrderStatusAuthorityLabel(status);
    case "CANCELLED":
      return "Cancelled";
    case "WAITING_ON_VENDOR":
      return "Waiting on vendor";
    default:
      return workOrderStatusAuthorityLabel("OPEN");
  }
}

function maintenancePriorityLabel(priority: string | null | undefined): string | null {
  if (priority === "HIGH" || priority === "URGENT" || priority === "EMERGENCY") {
    return workOrderPriorityAuthorityLabel(priority);
  }
  return null;
}

function maintenanceTimeZone(input: CardLoadInput): string | null {
  return input.viewer.facilityTimezone ?? (input.facts as { timezone?: string }).timezone ?? null;
}

function departmentIdInScope(viewer: DashboardViewer): string | null {
  const scope = viewer.scope;
  if (!scope || scope.kind === "FACILITY") return null;
  return scope.departmentId;
}

function addPmCounts(left: PmRunBoardCounts, right: PmRunBoardCounts): PmRunBoardCounts {
  return {
    overdue: left.overdue + right.overdue,
    dueToday: left.dueToday + right.dueToday,
    dueSoon: left.dueSoon + right.dueSoon,
    unassigned: left.unassigned + right.unassigned,
    needsConfiguration: left.needsConfiguration + right.needsConfiguration,
    completed: left.completed + right.completed,
    skipped: left.skipped + right.skipped,
    projected: left.projected + right.projected,
  };
}

async function plantDepartmentIds(facts: DashboardFactPack): Promise<string[]> {
  const capabilities = await facts.capabilities();
  return facts.departmentIds.filter((id) => capabilities.get(id)?.has.has("plant.maintenance"));
}

async function coverageInput(input: CardLoadInput) {
  const { facts, viewer } = input;
  const places = teamPlaces(viewer);
  const [states, callOffResults, coverageResults] = await Promise.all([
    safe(() => facts.runtimeLocations(), []),
    Promise.all(facts.departmentIds.map((id) => readSource(() => facts.callOffs(id)))),
    Promise.all(facts.departmentIds.map((id) => readSource(() => facts.dailyCoverage(id)))),
  ]);
  const callOffs = callOffResults.flatMap((row) => (row.ok ? [row.value] : []));
  return {
    departmentIds: facts.departmentIds,
    states,
    callOffs: places ? callOffs.map((row) => callOffsForPlaces(row, states, places)) : callOffs,
    coverage: coverageResults.flatMap((row) => (row.ok ? [row.value] : [])),
    team: viewer.scope?.kind === "TEAM",
    places,
    callOffsUnavailable: callOffResults.some((row) => !row.ok),
    coverageUnavailable: coverageResults.some((row) => !row.ok),
  };
}

function emptyCallOffs() {
  return { items: [], summary: { total: 0, open: 0, covered: 0 }, dateIso: "" };
}

export async function loadCoverage(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  return presentCoverage({ ...(await coverageInput(input)), mode: "full" }) as CardResult<DashboardReadyModel>;
}

export async function loadCoverageSummary(input: CardLoadInput): Promise<CardResult<DashboardSummaryModel>> {
  return presentCoverage({ ...(await coverageInput(input)), mode: "summary" }) as CardResult<DashboardSummaryModel>;
}

export async function loadCallOffs(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const places = teamPlaces(input.viewer);
  if (places && places.size === 0) return quiet("No rooms are in this view.");
  const results = await Promise.all(input.facts.departmentIds.map((id) => readSource(() => input.facts.callOffs(id))));
  if (results.every((row) => !row.ok)) return { state: "unavailable", reason: "error" };
  let callOffs = results.flatMap((row) => (row.ok ? [row.value] : []));
  let states: Awaited<ReturnType<CardLoadInput["facts"]["runtimeLocations"]>> | null = null;
  try {
    states = await input.facts.runtimeLocations();
  } catch {
    states = null;
  }
  if (places && !states) return { state: "unavailable", reason: "error" };
  const scoped = states?.filter(({ identity: { location } }) =>
    input.facts.departmentIds.includes(location.departmentId) && (!places || places.has(location.spaceId)),
  );
  if (scoped && places) callOffs = callOffs.map((row) => callOffsForPlaces(row, scoped, places));
  // An unverified room cannot establish that no absences belong to this Team.
  const incomplete = !scoped || staffingCautionForRooms(scoped) !== null ||
    (places !== null && new Set(scoped.map(state => state.identity.location.spaceId)).size < places.size);
  return presentCallOffs({
    callOffs,
    unavailable: results.some((row) => !row.ok) || incomplete,
    unresolvedShiftIds: scoped ? unresolvedCallOffShiftIds(scoped, places) : null,
  });
}

async function shiftNowInput(input: CardLoadInput) {
  const departmentId = departmentIdInScope(input.viewer);
  if (!departmentId) return { presentation: null, states: [] };
  const [presentation, runtime] = await Promise.all([
    input.facts.runPresentation(departmentId),
    readSource(() => input.facts.runtimeLocations()),
  ]);
  const places = teamPlaces(input.viewer);
  const states = runtime.ok ? runtime.value.filter(({ identity: { location } }) =>
    location.departmentId === departmentId && (!places || places.has(location.spaceId)),
  ) : [];
  return { presentation, states, staffingUnavailable: !runtime.ok };
}

export async function loadShiftNow(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  return presentShiftNow({ ...(await shiftNowInput(input)), mode: "full" }) as CardResult<DashboardReadyModel>;
}

export async function loadShiftNowSummary(input: CardLoadInput): Promise<CardResult<DashboardSummaryModel>> {
  return presentShiftNow({ ...(await shiftNowInput(input)), mode: "summary" }) as CardResult<DashboardSummaryModel>;
}

export async function loadTimeline(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const departmentId = departmentIdInScope(input.viewer);
  if (!departmentId) return { state: "unavailable", reason: "error" };
  const [presentation, cycleSummary] = await Promise.all([
    input.facts.runPresentation(departmentId),
    input.facts.cycleSummary(departmentId),
  ]);
  return presentTimeline({ presentation, summary: cycleSummary, mode: "full" }) as CardResult<DashboardReadyModel>;
}

export async function loadTimelineSummary(input: CardLoadInput): Promise<CardResult<DashboardSummaryModel>> {
  const departmentId = departmentIdInScope(input.viewer);
  if (!departmentId) return { state: "unavailable", reason: "error" };
  const [presentation, cycleSummary] = await Promise.all([
    input.facts.runPresentation(departmentId),
    input.facts.cycleSummary(departmentId),
  ]);
  return presentTimeline({ presentation, summary: cycleSummary, mode: "summary" }) as CardResult<DashboardSummaryModel>;
}

export async function loadRecords(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const rows = await recordsInput(input);
  if (!rows) return { state: "unavailable", reason: "error" };
  const result = presentRecords({ ...rows, mode: "full" }) as CardResult<DashboardReadyModel>;
  if (rows.incomplete) {
    if (result.state !== "ready") return { state: "unavailable", reason: "error" };
    // Keep known alerts. Omit partial totals and all explanation shortcuts.
    result.model.metrics = [];
    result.model.lines.push({
      id: "records-incomplete", title: "Records need attention. Some could not be checked.",
      detail: null, tone: "attention", href: null,
    });
    return result;
  }
  if (result.state !== "ready" || input.size === "S") return result;

  // Only a scoped Run original can supply a revision. A room's watch priority alone cannot.
  const { viewer } = input;
  const { session } = viewer;
  if (session.scopeKind !== "facility" || session.accessKind != null || session.facilityId !== viewer.facilityId ||
      session.authKind !== "user" || session.authMethod !== "PASSWORD" ||
      !hasAtLeastRole(session.role, "SUPERVISOR")) return result;
  const originals = new Map<string, (typeof rows.requirements)[number] | null>();
  for (const row of rows.requirements) {
    const key = `records:${row.requirementKey}`;
    originals.set(key, originals.has(key) ? null : row);
  }
  for (const line of result.model.lines) {
    const row = originals.get(line.id);
    if (!row?.flagRevision || !row.recordId || !/^[a-zA-Z0-9_-]+$/.test(row.recordId) ||
        row.productState !== "COMPLETED_WITH_EXCEPTION" || row.operationalDateKey !== viewer.serviceDate ||
        viewer.departmentAccess[row.departmentId] !== "MANAGE" || !rows.departmentIds.includes(row.departmentId) ||
        line.href !== `/staffing/logs/records/${row.recordId}` || row.viewRecordHref !== line.href ||
        !isDashboardHrefAuthorized(viewer, line.href)) continue;
    line.flagRevision = row.flagRevision;
  }
  return result;
}

export async function loadRecordsSummary(input: CardLoadInput): Promise<CardResult<DashboardSummaryModel>> {
  const rows = await recordsInput(input);
  if (!rows || rows.incomplete) return { state: "unavailable", reason: "error" };
  return presentRecords({ ...rows, mode: "summary" }) as CardResult<DashboardSummaryModel>;
}

async function recordsInput(input: CardLoadInput) {
  const capabilities = await input.facts.capabilities();
  const departmentIds = input.facts.departmentIds.filter((id) => capabilities.get(id)?.has.has("records.canonical"));
  if (!departmentIds.length) return null;
  const [states, sources] = await Promise.all([
    readSource(() => input.facts.runtimeLocations()),
    Promise.all(departmentIds.map((id) => readSource(() => input.facts.runLogRequirements(id)))),
  ]);
  // A missing source cannot establish zero overdue checks or a quiet day.
  return {
    departmentIds,
    states: states.ok ? states.value : [],
    requirements: sources.flatMap(source => source.ok ? source.value : []),
    incomplete: !states.ok || sources.some(source => !source.ok),
  };
}

function closedWorkOrder(order: DashboardWorkOrderRow): boolean {
  const rawStatus = order.workOrder.status;
  const presentedStatus = order.presentation?.status ?? rawStatus;
  return presentedStatus === "COMPLETED" || presentedStatus === "CANCELED" || rawStatus === "COMPLETED" || rawStatus === "CANCELLED";
}

export async function loadMaintenance(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const places = teamPlaces(input.viewer);
  if (places && places.size === 0) return quiet("Nothing is waiting on a repair.");
  const reads = await Promise.all(
    input.facts.departmentIds.map(async (departmentId) => {
      const access = departmentContribution(input.viewer, departmentId);
      if (access === "none") return null;
      const [exceptionResult, orderResult] = await Promise.all([
        readSource(() => input.facts.assetExceptions(departmentId)),
        readSource(() => input.facts.workOrders(departmentId)),
      ]);
      const listed = orderResult.ok ? listedWorkOrders(orderResult.value) : null;
      return {
        departmentId,
        access,
        orderOk: orderResult.ok,
        orderFailed: !orderResult.ok && !orderResult.denied,
        exceptionOk: exceptionResult.ok,
        exceptionFailed: !exceptionResult.ok && !exceptionResult.denied,
        detailIncomplete: Boolean(listed?.detailIncomplete || (exceptionResult.ok && (exceptionResult.value as { detailIncomplete?: boolean }).detailIncomplete)),
        ownerCount: listed?.openCount ?? null,
        rows: listed?.rows ?? [],
        exceptions: exceptionResult.ok ? exceptionResult.value : [],
      };
    }),
  );
  const departments = reads.filter((read): read is NonNullable<typeof read> => read != null);
  if (departments.length === 0) return { state: "unavailable", reason: "error" };
  const failed = departments.some((read) => read.orderFailed || read.exceptionFailed || read.detailIncomplete);
  const saw = departments.some((read) => read.orderOk || read.exceptionOk || read.orderFailed || read.exceptionFailed);
  if (!saw) return { state: "unavailable", reason: "error" };

  const countedOwners = new Set(departments.filter((read) => read.orderOk && read.ownerCount != null).map((read) => read.departmentId));
  const orders: { id: string; title: string; detail: string; late: boolean; href: string }[] = [];
  const orderIds = new Set<string>();
  const countedIds = new Set<string>();
  // Only a failed, authorized owner read can be recovered through a requesting department.
  const failedOwners = new Set(
    departments.filter((read) => read.access === "detail" && read.orderFailed).map((read) => read.departmentId),
  );
  for (const read of departments) {
    if (!read.orderOk || read.access === "summary") continue;
    for (const order of read.rows) {
      if (closedWorkOrder(order)) continue;
      const ownerId = order.workOrder.responsibleDepartmentId;
      const show = repairOwnedBy(read.departmentId, order) ||
        (ownerId && failedOwners.has(ownerId) && order.workOrder.requestingDepartmentId === read.departmentId);
      if (!show || orderIds.has(order.workOrder.id)) continue;
      if (!(ownerId && countedOwners.has(ownerId))) countedIds.add(order.workOrder.id);
      orderIds.add(order.workOrder.id);
      const rawStatus = order.workOrder.status;
      const presentedStatus = order.presentation?.status ?? rawStatus;
      const projected = projectWorkOrder({
        id: order.workOrder.id,
        status: rawStatus,
        dueAt: order.workOrder.dueAt ?? null,
        now: input.facts.now,
        timeZone: maintenanceTimeZone(input),
        departmentId: ownerId ?? read.departmentId,
        unitId: order.workOrder.unitId ?? null,
        spaceId: order.workOrder.spaceId ?? null,
        assetId: order.workOrder.assetId ?? null,
        assignedEmployeeId: order.workOrder.assignedEmployeeId ?? null,
        priority: order.workOrder.priority ?? order.presentation?.priority ?? null,
        label: order.workOrder.title?.trim() || order.workOrder.repairCode || "Work order",
      });
      orders.push({
        id: order.workOrder.id,
        title: projected.entry.label,
        detail: [maintenanceStatusLabel(presentedStatus), maintenancePriorityLabel(order.presentation?.priority), order.workOrder.unit?.name]
          .filter((part): part is string => Boolean(part))
          .join(" · "),
        late: projected.dueState === "OVERDUE",
        href: `/repairs/${order.workOrder.id}`,
      });
    }
  }
  const exceptions: SupervisorAssetExceptionItem[] = [];
  const exceptionIds = new Set<string>();
  for (const read of departments) {
    if (read.access === "summary") continue;
    for (const item of read.exceptions) {
      if (item.workOrderId && !item.issueId) {
        const owner = item.workOrderOwnerDepartmentId ?? read.departmentId;
        if (!read.orderFailed || !failedOwners.has(owner) || orderIds.has(item.workOrderId)) continue;
      }
      const key = assetExceptionSourceId(item);
      if (exceptionIds.has(key)) continue;
      exceptionIds.add(key);
      exceptions.push(item);
    }
  }
  const ownerTotal = departments.reduce((sum, read) => sum + (read.orderOk && read.ownerCount != null ? read.ownerCount : 0), 0);
  const openCount = ownerTotal + countedIds.size + exceptions.length;
  return presentMaintenance({ exceptions, orders, openCount, incomplete: failed });
}

export async function loadPm(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const plantIds = await plantDepartmentIds(input.facts);
  if (plantIds.length === 0) return quiet("Preventive maintenance is up to date.");
  const reads = await Promise.all(
    plantIds.map(async (id) => {
      if (departmentContribution(input.viewer, id) === "none") return { kind: "none" as const };
      try {
        const board = await input.facts.pmBoard(id);
        if (board.authority && board.authority.canView === false) return { kind: "denied" as const };
        return { kind: "ok" as const, board };
      } catch (error) {
        const denied = Boolean(
          error &&
            typeof error === "object" &&
            "authorizationDenied" in error &&
            (error as { authorizationDenied?: boolean }).authorizationDenied === true,
        );
        return denied ? { kind: "denied" as const } : { kind: "failed" as const };
      }
    }),
  );
  const present = reads.flatMap((row) => (row.kind === "ok" ? [row.board] : []));
  const failed = reads.some((row) => row.kind === "failed");
  if (present.length === 0 && failed) return { state: "unavailable", reason: "error" };
  if (present.length === 0) return { state: "quiet", message: "Preventive maintenance is restricted.", restricted: true };
  const counts = present.reduce((sum, board) => addPmCounts(sum, board.counts), emptyPmRunBoardCounts());
  const publishedPlanCount = present.reduce((sum, board) => sum + board.publishedPlanCount, 0);
  return presentPm({ counts, publishedPlanCount, incomplete: failed });
}

export async function loadTriage(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const plantIds = await plantDepartmentIds(input.facts);
  const queues = await Promise.all(plantIds.map((id) => safe(() => input.facts.triage(id), null)));
  const requests = queues.flatMap((queue) => queue ?? []);
  if (queues.every((queue) => queue == null)) return presentTriage(null);
  return presentTriage(requests);
}

export async function loadAttention(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const { facts, viewer } = input;
  const [states, capabilities] = await Promise.all([facts.runtimeLocations(), facts.capabilities()]);
  const lists = [attentionFromRuntimeLocations(states)];
  const places = teamPlaces(viewer);
  let callOffReadFailed = false;
  let maintenanceReadFailed = false;
  let pmReadFailed = false;
  let recordsReadFailed = false;
  let menusReadFailed = false;
  const repairCandidates: { id: string; item: DashboardAttentionItem | null; verified: boolean; suppress: boolean }[] = [];
  const selectedOwners = new Set(facts.departmentIds.filter((id) => departmentContribution(viewer, id) === "detail"));
  const ownerReads = new Map<string, "ok" | "denied" | "failed">();
  await Promise.all(
    facts.departmentIds.map(async (departmentId) => {
      const capability = capabilities.get(departmentId);
      const teamHasNoRooms = Boolean(places && places.size === 0);
      const [callOffResult, requirementsResult, exceptionResult, orderResult] = await Promise.all([
        teamHasNoRooms
          ? Promise.resolve({ ok: true as const, value: emptyCallOffs() })
          : readSource(() => facts.callOffs(departmentId)),
        capability?.has.has("records.canonical")
          ? readSource(() => facts.runLogRequirements(departmentId))
          : Promise.resolve({ ok: true as const, value: [] as Awaited<ReturnType<DashboardFactPack["runLogRequirements"]>> }),
        teamHasNoRooms
          ? Promise.resolve({ ok: true as const, value: [] as SupervisorAssetExceptionItem[] })
          : readSource(() => facts.assetExceptions(departmentId)),
        teamHasNoRooms
          ? Promise.resolve({ ok: true as const, value: [] as DashboardWorkOrderRow[] })
          : readSource(() => facts.workOrders(departmentId)),
      ]);
      if (capability?.has.has("records.canonical") && !requirementsResult.ok) recordsReadFailed = true;
      const requirements = requirementsResult.ok ? requirementsResult.value : [];
      if (!callOffResult.ok) {
        callOffReadFailed = true;
      } else {
        const scopedCallOffs = places ? callOffsForPlaces(callOffResult.value, states, places) : callOffResult.value;
        lists.push(attentionFromCoverage({ departmentId, states, callDowns: scopedCallOffs, places }));
      }
      lists.push(
        attentionFromRecords({
          departmentId,
          engine: capability?.has.has("records.canonical") ? "CANONICAL" : "LEGACY",
          states,
          requirements,
        }),
      );
      const access = departmentContribution(viewer, departmentId);
      if (access !== "none") {
        if (access === "detail") ownerReads.set(departmentId, orderResult.ok ? "ok" : orderResult.denied ? "denied" : "failed");
        if (!orderResult.ok && !orderResult.denied) maintenanceReadFailed = true;
        if (!exceptionResult.ok && !exceptionResult.denied) maintenanceReadFailed = true;
        if (exceptionResult.ok) {
          const meta = exceptionResult.value as { detailIncomplete?: boolean };
          if (meta.detailIncomplete) maintenanceReadFailed = true;
        }
        if (orderResult.ok) {
          const listed = listedWorkOrders(orderResult.value);
          if (listed.detailIncomplete) maintenanceReadFailed = true;
          if (access === "detail") {
            const visible = listed.rows.filter((order) => repairOwnedBy(departmentId, order) || order.workOrder.requestingDepartmentId === departmentId);
            const execution = visible.filter((order) => {
              const ownerId = order.workOrder.responsibleDepartmentId;
              return !ownerId || selectedOwners.has(ownerId);
            });
            const alerts = attentionFromWorkOrders({
              departmentId,
              now: facts.now,
              timeZone: maintenanceTimeZone(input),
              orders: execution,
            });
            const alerted = new Set(alerts.map((item) => item.id));
            for (const item of alerts) repairCandidates.push({ id: item.id, item, verified: true, suppress: false });
            for (const order of execution) {
              const id = `maintenance:work_order:${order.workOrder.id}`;
              if (!alerted.has(id)) repairCandidates.push({ id, item: null, verified: true, suppress: true });
            }
            for (const order of visible) {
              const ownerId = order.workOrder.responsibleDepartmentId;
              if (!ownerId || selectedOwners.has(ownerId) || departmentContribution(viewer, ownerId) === "summary") continue;
              const workOrder = order.workOrder;
              repairCandidates.push({
                id: `maintenance:work_order:${workOrder.id}`,
                verified: true,
                suppress: false,
                item: {
                  id: `maintenance:work_order:${workOrder.id}`,
                  source: "maintenance",
                  severity: "watch",
                  departmentId,
                  locationId: workOrder.unitId ?? null,
                  title: workOrder.title?.trim() || workOrder.repairCode || "Work order",
                  detail: [workOrder.unit?.name, maintenanceStatusLabel(order.presentation?.status ?? workOrder.status)].filter(Boolean).join(" · ") || null,
                  dueAt: null,
                  href: `/repairs/${workOrder.id}`,
                },
              });
            }
          }
        }
        if (access === "detail" && exceptionResult.ok) {
          const keepException = !orderResult.ok && !orderResult.denied;
          const residual = exceptionResult.value.filter((item) => keepException || !(item.workOrderId && !item.issueId));
          for (const item of attentionFromAssetExceptions({ departmentId, items: residual })) {
            if (item.id.startsWith("maintenance:work_order:")) {
              repairCandidates.push({ id: item.id, item, verified: false, suppress: false });
            } else {
              lists.push([item]);
            }
          }
        }
      }
      if (capability?.has.has("menus")) {
        const menusResult = await readSource(() => facts.menus(departmentId));
        if (!menusResult.ok || menusResult.value.unavailable) {
          menusReadFailed = true;
        } else {
          lists.push(
            attentionFromMenus({
              departmentId,
              menus: menusResult.value.menus.map((menu) => ({
                menuId: menu.id,
                name: menu.name,
                attention: [
                  ...(menu.locationCount === 0
                    ? [{ code: "ACTIVE_WITHOUT_LOCATIONS" as const, message: "This active Menu has no locations yet." }]
                    : []),
                  ...(menu.cycleCount === 0
                    ? [{ code: "ACTIVE_WITHOUT_CYCLES" as const, message: "This active Menu has no Operational Cycles yet." }]
                    : []),
                ],
              })),
            }),
          );
        }
      }
      if (capability?.has.has("plant.maintenance")) {
        const access = departmentContribution(viewer, departmentId);
        if (access !== "none") {
          const boardResult = await readPmBoard(() => facts.pmBoard(departmentId));
          if (!boardResult.ok) {
            if (!boardResult.denied) pmReadFailed = true;
          } else {
            const items = attentionFromPlantPm({ departmentId, counts: boardResult.value.counts });
            lists.push(access === "summary" ? items.map((item) => ({ ...item, href: null })) : items);
          }
        }
        const queue = await safe(() => facts.triage(departmentId), null);
        if (queue) lists.push(attentionFromPlantRequests({ plantDepartmentId: departmentId, requests: queue }));
      }
    }),
  );
  const repairs = new Map<string, { item: DashboardAttentionItem | null; verified: boolean; suppress: boolean }>();
  for (const candidate of repairCandidates) {
    // All department reads have finished. A requester can corroborate a failed owner
    // read only when that owner was selected and allowed to contribute detail.
    const ownerRead = candidate.item && ownerReads.get(candidate.item.departmentId);
    if (ownerRead === "denied" || (!candidate.verified && ownerRead !== "failed")) continue;
    const current = repairs.get(candidate.id);
    const candidateWins = !current
      || (candidate.verified && !current.verified)
      || (candidate.verified && current.verified && current.suppress && !candidate.suppress && Boolean(candidate.item?.dueAt))
      || (candidate.verified && current.verified && !current.suppress && !candidate.suppress && !current.item?.dueAt && Boolean(candidate.item?.dueAt));
    if (candidateWins) repairs.set(candidate.id, candidate);
  }
  const repairAlerts = [...repairs.values()].flatMap((candidate) => (candidate.suppress || !candidate.item ? [] : [candidate.item]));
  if (repairAlerts.length > 0) lists.push(repairAlerts);
  const scopedAttention = scopeAttentionToViewer(viewer, mergeAttentionItems(...lists)).map((item) =>
    viewer.scope?.kind === "TEAM" && item.source === "menus" && item.locationId == null && !item.title.startsWith("Department · ")
      ? { ...item, title: `Department · ${item.title}` }
      : item,
  );
  const scopedStates = states.filter(({ identity: { location } }) =>
    facts.departmentIds.includes(location.departmentId) && (!places || places.has(location.spaceId)),
  );
  const presented = presentAttention(scopedAttention, staffingCautionForRooms(scopedStates));
  if (maintenanceReadFailed && presented.state !== "ready") return { state: "unavailable", reason: "error" };
  const withMaintenance = maintenanceReadFailed && presented.state === "ready" && !presented.model.lines.some((line) => line.id === "maintenance-incomplete")
    ? {
        ...presented,
        model: {
          ...presented.model,
          lines: [
            ...presented.model.lines,
            {
              id: "maintenance-incomplete",
              title: "Some work order results are incomplete",
              detail: null,
              tone: "attention" as const,
              href: null,
            },
          ],
        },
      }
    : presented;
  const withPm = pmReadFailed && withMaintenance.state !== "ready"
    ? { state: "unavailable" as const, reason: "error" as const }
    : pmReadFailed && withMaintenance.state === "ready" && !withMaintenance.model.lines.some((line) => line.id === "pm-incomplete")
      ? {
          ...withMaintenance,
          model: {
            ...withMaintenance.model,
            lines: [
              ...withMaintenance.model.lines,
              {
                id: "pm-incomplete",
                title: "Some preventive maintenance results are incomplete",
                detail: null,
                tone: "attention" as const,
                href: null,
              },
            ],
          },
        }
      : withMaintenance;
  const withCallOffs = !callOffReadFailed
    ? withPm
    : withPm.state !== "ready"
      ? { state: "unavailable" as const, reason: "error" as const }
      : {
          ...withPm,
          model: {
            ...withPm.model,
            lines: [
              ...withPm.model.lines,
              {
                id: "call-offs-incomplete",
                title: "Some call-off results are incomplete",
                detail: null,
                tone: "attention" as const,
                href: null,
              },
            ],
          },
        };
  const withRecords = !recordsReadFailed
    ? withCallOffs
    : withCallOffs.state !== "ready"
      ? { state: "unavailable" as const, reason: "error" as const }
      : {
          ...withCallOffs,
          model: {
            ...withCallOffs.model,
            lines: [
              ...withCallOffs.model.lines,
              {
                id: "records-incomplete",
                title: "Some records results are incomplete",
                detail: null,
                tone: "attention" as const,
                href: null,
              },
            ],
          },
        };
  if (!menusReadFailed) return withRecords;
  if (withRecords.state !== "ready") return { state: "unavailable", reason: "error" };
  return {
    ...withRecords,
    model: {
      ...withRecords.model,
      lines: [
        ...withRecords.model.lines,
        {
          id: "menus-incomplete",
          title: "Some menu results are incomplete",
          detail: null,
          tone: "attention",
          href: null,
        },
      ],
    },
  };
}

function teamLocations<T extends { location: { rooms: readonly { spaceId: string }[] } }>(
  viewer: DashboardViewer,
  locations: readonly T[],
): T[] {
  if (viewer.scope?.kind !== "TEAM" || viewer.scope.roomIds.length === 0) return [...locations];
  const rooms = new Set(viewer.scope.roomIds);
  return locations.filter((location) => location.location.rooms.some((room) => rooms.has(room.spaceId)));
}

export async function loadRounds(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const departmentId = departmentIdInScope(input.viewer);
  if (!departmentId) return quiet("No rounds due.");
  const board = await input.facts.operatingBoard(departmentId);
  return presentRounds(teamLocations(input.viewer, board.walkLocations));
}

export async function loadHandoff(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const departmentId = departmentIdInScope(input.viewer);
  if (!departmentId) return quiet("The next shift has a clear handoff.");
  const places = teamPlaces(input.viewer);
  if (places && places.size === 0) return quiet("No rooms are in this view.");
  const [board, callOffResult, statesResult] = await Promise.all([
    input.facts.operatingBoard(departmentId),
    readSource(() => input.facts.callOffs(departmentId)),
    readSource(() => input.facts.runtimeLocations()),
  ]);
  const locations = teamLocations(input.viewer, board.board.locations);
  let callOffs = callOffResult.ok ? callOffResult.value : emptyCallOffs();
  const placementUnverified = Boolean(places && !statesResult.ok);
  if (places && statesResult.ok) {
    const allowed = verifiedCallOffShiftIds(statesResult.value, places);
    const items = callOffs.items.filter((item) => allowed.has(item.id));
    callOffs = { ...callOffs, items, summary: summarizeCallDowns(items) };
  }
  if (placementUnverified) callOffs = emptyCallOffs();
  const presented = presentHandoff(
    presentHandoffsFromBoard({
      board: { ...board.board, locations },
      callOffs,
      operationContext: board.operationContext,
    }),
  );
  if (callOffResult.ok && !placementUnverified) return presented;
  if (presented.state !== "ready") return { state: "unavailable", reason: "error" };
  return {
    ...presented,
    model: {
      ...presented.model,
      lines: [
        ...presented.model.lines,
        {
          id: "call-offs-incomplete",
          title: "Some call-off results are incomplete",
          detail: null,
          tone: "attention",
          href: null,
        },
      ],
    },
  };
}

export async function loadMenus(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const departmentId = departmentIdInScope(input.viewer);
  if (!departmentId) return quiet("No Menu is active.");
  const [menus, states] = await Promise.all([input.facts.menus(departmentId), input.facts.runtimeLocations()]);
  return presentMenus({
    menus,
    roomIds: states
      .filter((state) => state.identity.location.departmentId === departmentId)
      .map((state) => state.identity.location.spaceId),
  });
}

export async function loadGlance(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const { facts, viewer } = input;
  const [states, capabilities] = await Promise.all([facts.runtimeLocations(), facts.capabilities()]);
  const plantIds = facts.departmentIds.filter((id) => capabilities.get(id)?.has.has("plant.maintenance"));
  const queues = await Promise.all(plantIds.map((id) => safe(() => facts.triage(id), null)));
  const requests = queues.flatMap((queue) => queue ?? []);
  const rows: GlanceRow[] = await Promise.all(
    facts.departmentIds.map(async (departmentId) => {
      const department = viewer.departments.find((row) => row.id === departmentId);
      const operator = viewer.operators[departmentId];
      const capability = capabilities.get(departmentId);
      const [requirements, orderResult] = await Promise.all([
        capability?.has.has("records.canonical") ? safe(() => facts.runLogRequirements(departmentId), []) : Promise.resolve([]),
        readSource(() => facts.workOrders(departmentId)),
      ]);
      const listed = orderResult.ok ? listedWorkOrders(orderResult.value) : null;
      const owned = listed?.rows.filter((order) => repairOwnedBy(departmentId, order)) ?? [];
      const openRows = owned.filter((order) => {
        const status = order.presentation?.status ?? order.workOrder.status;
        return status !== "COMPLETED" && status !== "CANCELED" && order.workOrder.status !== "CANCELLED";
      });
      const openWorkOrders = listed ? (listed.openCount != null ? listed.openCount : openRows.length) : 0;
      const workOrdersUnavailable = Boolean(orderResult.ok === false && !orderResult.denied);
      const openRequests = capability?.has.has("plant.maintenance")
        ? requests.length
        : requests.filter((request) => request.requestingDepartment.id === departmentId).length;
      return {
        departmentId,
        name: department?.name ?? "Department",
        access: viewer.departmentAccess[departmentId] ?? "VIEW",
        operatingModel: operator?.operatingModel ?? "SELF_OPERATED",
        operatorName: operator?.operatorName ?? null,
        attention: attentionFromRuntimeLocations(states).filter((item) => item.departmentId === departmentId).length,
        coverageGaps: attentionFromCoverage({ departmentId, states, callDowns: null }).length,
        staffingCaution: staffingCautionForRooms(states.filter((state) => state.identity.location.departmentId === departmentId)),
        overdueRecords: attentionFromRecords({
          departmentId,
          engine: capability?.has.has("records.canonical") ? "CANONICAL" : "LEGACY",
          states,
          requirements,
        }).filter((item) => item.severity === "act_now").length,
        openWorkOrders,
        openRequests,
        workOrdersUnavailable,
      };
    }),
  );
  return presentGlance(rows);
}

export async function loadDepartmentSetup(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  return presentDepartmentSetup({ ...(await setupInput(input)), mode: "full" }) as CardResult<DashboardReadyModel>;
}

export async function loadDepartmentSetupSummary(input: CardLoadInput): Promise<CardResult<DashboardSummaryModel>> {
  return presentDepartmentSetup({ ...(await setupInput(input)), mode: "summary" }) as CardResult<DashboardSummaryModel>;
}

async function setupInput(input: CardLoadInput) {
  const departmentId = departmentIdInScope(input.viewer);
  const capabilities = await input.facts.capabilities();
  return { reasons: departmentId ? capabilities.get(departmentId)?.notConfigured ?? [] : [] };
}

export async function loadFacilitySetup(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  return presentFacilitySetup(await input.facts.facilityReadiness());
}

export async function loadActivity(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  const extras = await input.facts.recentActivity();
  return presentActivity(extras.activity);
}

export function selectShortcuts(viewer: DashboardViewer): { id: string; title: string; href: string }[] {
  const scope = viewer.scope;
  if (!scope) return [];
  const department = scope.kind === "FACILITY" ? null : viewer.departments.find((row) => row.id === scope.departmentId);
  const context: WorkspaceContext = department
    ? {
        mode: "department",
        departmentId: department.id,
        departmentKey: department.key,
        departmentName: department.name,
      }
    : { mode: "facility", departmentId: null, departmentKey: null, departmentName: null };
  const manages =
    scope.kind === "FACILITY"
      ? viewer.scopeDepartmentIds.every((id) => viewer.departmentAccess[id] === "MANAGE")
      : viewer.departmentAccess[scope.departmentId] === "MANAGE";
  return buildQuickActions({
    supervisor: viewer.authority === "SUPERVISOR",
    context,
    config: resolveCompositionConfig(context),
  })
    .filter((action) => !HIDDEN_SHORTCUTS.has(action.id))
    .filter((action) => manages || !WRITE_SHORTCUTS.has(action.id))
    .filter((action) => isDashboardHrefAuthorized(viewer, action.href))
    .map((action) => ({ id: action.id, title: action.title, href: action.href }));
}

export async function loadShortcuts(input: CardLoadInput): Promise<CardResult<DashboardReadyModel>> {
  return presentShortcuts(selectShortcuts(input.viewer));
}
