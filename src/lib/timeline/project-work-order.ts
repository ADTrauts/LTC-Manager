/**
 * One Work Order on the shared Timeline.
 * The repair supplies the deadline, status, and identity. This stores nothing
 * and does not decide who may see or close the repair.
 */

import { evaluateWorkOrderDueState, isOpenWorkOrderStatus, type WorkOrderDueState } from "@/lib/asset-operations/work-order-due-state";
import { workOrderRequiresImmediateResponse } from "@/lib/asset-operations/work-order-semantics";
import {
  formatFacilityLocalDate,
  getFacilityLocalParts,
  resolveFacilityTimezone,
  toServiceDateKey,
  getFacilityServiceDate,
} from "@/lib/operational-time";

import { workOrderOccurrenceKey } from "./identity";
import type { TimelineEntry, TimelineMode } from "./types";

const EMPLOYEE_EXECUTION = new Set(["OPEN", "ASSIGNED", "IN_PROGRESS"]);

export type ProjectedWorkOrder = {
  entry: TimelineEntry;
  repairId: string;
  dueState: WorkOrderDueState;
  /** The owner's deadline. Null stays null. */
  dueAt: Date | null;
  unitId: string | null;
  spaceId: string | null;
  assetId: string | null;
  assignedEmployeeId: string | null;
  priority: string | null;
  /** Immediate response stays with the owner. It does not change the deadline or the band. */
  immediateResponse: boolean;
  pmOccurrenceId: string | null;
};

function localClock(instant: Date, timeZone: string): { serviceDate: string; clock: string } {
  const parts = getFacilityLocalParts(instant, timeZone);
  return {
    serviceDate: formatFacilityLocalDate(parts),
    clock: `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`,
  };
}

function statusLabel(status: string): string {
  switch (status) {
    case "ASSIGNED":
      return "Assigned";
    case "IN_PROGRESS":
      return "In progress";
    case "ON_HOLD":
      return "On hold";
    case "WAITING_ON_VENDOR":
      return "Waiting on vendor";
    case "COMPLETED":
      return "Completed";
    case "CANCELLED":
      return "Cancelled";
    default:
      return "Open";
  }
}

/**
 * Project one repair. The occurrence key is `work-order:{Repair.id}`.
 * `dueAt` is the only deadline. A missing deadline is not replaced with
 * `requestedAt`, `targetDate`, a preventive date, midnight, or priority.
 */
export function projectWorkOrder(input: {
  id: string;
  status: string;
  dueAt: Date | null;
  now: Date;
  timeZone?: string | null;
  /** Viewing service date, used only when the repair has no deadline. */
  serviceDate?: string | null;
  departmentId: string | null;
  unitId: string | null;
  spaceId: string | null;
  assetId: string | null;
  assignedEmployeeId: string | null;
  priority?: string | null;
  responseRequirement?: string | null;
  pmOccurrenceId?: string | null;
  sourceRevision?: string | null;
  label: string;
  mode?: TimelineMode;
  completedAt?: Date | null;
  /** Cancellation timestamp from the owner. Status stays CANCELLED. */
  cancelledAt?: Date | null;
}): ProjectedWorkOrder {
  const mode = input.mode ?? "operational";
  const timeZone = resolveFacilityTimezone(input.timeZone);
  const dueAt = input.dueAt && !Number.isNaN(input.dueAt.getTime()) ? input.dueAt : null;
  const dueState = evaluateWorkOrderDueState({ status: input.status, dueAt, now: input.now });
  const deadlineLocal = dueAt ? localClock(dueAt, timeZone) : null;
  const closed = input.status === "COMPLETED" || input.status === "CANCELLED";
  const employeeOpen = mode === "operational" && EMPLOYEE_EXECUTION.has(input.status);
  const actual = input.status === "COMPLETED" ? input.completedAt ?? null : input.status === "CANCELLED" ? input.cancelledAt ?? null : null;
  const actualLocal = actual ? localClock(actual, timeZone).clock : null;
  const serviceDate =
    deadlineLocal?.serviceDate ??
    input.serviceDate ??
    toServiceDateKey(getFacilityServiceDate(timeZone, input.now));
  const entry: TimelineEntry = {
    identity: {
      ownerKind: "WORK_ORDER",
      occurrenceKey: workOrderOccurrenceKey(input.id),
      occurrenceId: mode === "forecast" ? null : input.id,
      serviceDate,
      sourceRevision: input.sourceRevision ?? null,
      departmentId: input.departmentId,
      placeId: input.spaceId ?? input.unitId,
      parentRef: input.assetId,
    },
    timing: {
      plannedLocal: null,
      adjustedLocal: null,
      effectiveLocal: deadlineLocal?.clock ?? null,
      actualLocal,
      recordedAt: actual,
      effectiveInstant: dueAt,
    },
    ownerStatus: input.status,
    ownerStatusLabel: statusLabel(input.status),
    factKind: mode === "forecast" ? "forecast" : "established",
    mode,
    executionOpen: employeeOpen && !closed,
    reviewRequired: false,
    acceptsCompletion: false,
    label: input.label,
  };
  return {
    entry,
    repairId: input.id,
    dueState,
    dueAt,
    unitId: input.unitId,
    spaceId: input.spaceId,
    assetId: input.assetId,
    assignedEmployeeId: input.assignedEmployeeId,
    priority: input.priority ?? null,
    immediateResponse: workOrderRequiresImmediateResponse({
      status: input.status,
      responseRequirement: input.responseRequirement,
    }),
    pmOccurrenceId: input.pmOccurrenceId ?? null,
  };
}

export function workOrderEmployeeAttention(input: {
  status: string;
  dueAt: Date | null;
  evaluatedAt: Date | null;
}): "needs_attention" | "upcoming" | "completed" | "informational" | "not_applicable" {
  if (input.status === "COMPLETED") return "completed";
  if (input.status === "CANCELLED") return "not_applicable";
  if (input.status === "ON_HOLD" || input.status === "WAITING_ON_VENDOR") return "informational";
  if (!isOpenWorkOrderStatus(input.status) || !EMPLOYEE_EXECUTION.has(input.status)) return "informational";
  if (!input.dueAt || !input.evaluatedAt) return "upcoming";
  const due = evaluateWorkOrderDueState({
    status: input.status,
    dueAt: input.dueAt,
    now: input.evaluatedAt,
  });
  return due === "OVERDUE" ? "needs_attention" : "upcoming";
}
