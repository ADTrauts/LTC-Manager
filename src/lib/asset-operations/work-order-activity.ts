/**
 * Recorded Work Order activity.
 * Request time, a stamped close, and a status observation are separate facts.
 * The current vendor, assignee, priority, hold, or edit time does not date them.
 */

import type { RepairStatus } from "@prisma/client";

import { workOrderStatusLabel } from "./types";

export type WorkOrderActivityName = "requested" | "cancelled" | "completed" | "status_observed";

export type RecordedWorkOrderEvent = {
  id: string;
  repairId: string;
  at: Date;
  activity: WorkOrderActivityName;
  historyKind: "WORK_ORDER_OPENED" | "WORK_ORDER_STATUS_CHANGED" | "WORK_COMPLETED";
  title: string;
  detail: string | null;
  status: string | null;
  /** A requester may see this event. Internal notes stay on the owner read. */
  requesterVisible: boolean;
  /** A status row, not a verified open or close. */
  observation: boolean;
};

export type WorkOrderActivityRepair = {
  id: string;
  repairCode: string;
  title: string;
  status: string;
  requestedAt: Date | null;
  completedAt: Date | null;
  workPerformed?: string | null;
};

export type WorkOrderActivityUpdate = {
  id: string;
  statusAfterUpdate: string | null;
  updatedAt: Date | null;
  updateText?: string | null;
  requesterVisible?: boolean | null;
};

function validInstant(value: Date | null | undefined): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function label(status: string): string {
  return workOrderStatusLabel(status as RepairStatus);
}

function terminalStatus(status: string): "COMPLETED" | "CANCELLED" | null {
  if (status === "COMPLETED" || status === "CANCELLED") return status;
  return null;
}

/**
 * Events a repair's stored clocks and status observations can support.
 * A missing close stays missing. A repeated terminal snapshot is not another close.
 * Observations that share a timestamp and disagree are omitted.
 */
export function recordedWorkOrderEvents(input: {
  repair: WorkOrderActivityRepair;
  updates?: readonly WorkOrderActivityUpdate[] | null;
  onConflict?: (at: Date) => void;
  /** Events strictly after this instant are still in the future. */
  now?: Date | null;
}): RecordedWorkOrderEvent[] {
  const repair = input.repair;
  const now = validInstant(input.now) ? input.now : null;
  const visible = (at: Date) => !now || at.getTime() <= now.getTime();
  const events: RecordedWorkOrderEvent[] = [];
  const closed = terminalStatus(repair.status);
  const closedAt = closed && validInstant(repair.completedAt) ? repair.completedAt : null;

  if (validInstant(repair.requestedAt) && visible(repair.requestedAt)) {
    events.push({
      id: `wo-open:${repair.id}`,
      repairId: repair.id,
      at: repair.requestedAt,
      activity: "requested",
      historyKind: "WORK_ORDER_OPENED",
      title: `Work Order opened — ${repair.title}`,
      detail: repair.repairCode,
      status: null,
      requesterVisible: true,
      observation: false,
    });
  }

  if (closed && closedAt && visible(closedAt)) {
    const cancelled = closed === "CANCELLED";
    events.push({
      id: cancelled ? `wo-cancel:${repair.id}` : `wo-complete:${repair.id}`,
      repairId: repair.id,
      at: closedAt,
      activity: cancelled ? "cancelled" : "completed",
      historyKind: cancelled ? "WORK_ORDER_STATUS_CHANGED" : "WORK_COMPLETED",
      title: cancelled
        ? `Work Order canceled — ${repair.title}`
        : `Work Order completed — ${repair.title}`,
      detail: cancelled ? repair.repairCode : repair.workPerformed?.trim() || repair.repairCode,
      status: closed,
      requesterVisible: true,
      observation: false,
    });
  }

  const groups = new Map<number, WorkOrderActivityUpdate[]>();
  for (const update of input.updates ?? []) {
    if (!update.statusAfterUpdate || !validInstant(update.updatedAt) || !visible(update.updatedAt)) continue;
    const at = update.updatedAt.getTime();
    const list = groups.get(at) ?? [];
    list.push(update);
    groups.set(at, list);
  }

  const ordered = [...groups.keys()].sort((left, right) => left - right);
  // The database can stamp a status update at transaction start, before the
  // application stamps completedAt. Reconcile the final run on either side
  // of that clock, without erasing a separately observed earlier cycle.
  let lastActiveBeforeClose = -Infinity;
  if (closedAt) {
    for (const time of ordered) {
      if (time >= closedAt.getTime()) break;
      const batch = groups.get(time) ?? [];
      if (batch.every((item) => !terminalStatus(item.statusAfterUpdate ?? ""))) {
        lastActiveBeforeClose = time;
      }
    }
  }
  let previous: string | null = null;
  let awaitingReopen = false;
  let crossedClose = false;
  for (const atTime of ordered) {
    if (!crossedClose && closedAt && atTime > closedAt.getTime()) {
      crossedClose = true;
      awaitingReopen = true;
    }
    const group = groups.get(atTime) ?? [];
    const statuses = new Set(group.map((update) => update.statusAfterUpdate));
    if (statuses.size !== 1) {
      input.onConflict?.(new Date(atTime));
      previous = null;
      awaitingReopen = false;
      continue;
    }
    const status = group[0]?.statusAfterUpdate;
    const at = group[0]?.updatedAt;
    if (!status || !validInstant(at)) continue;
    if (closedAt && status === closed && atTime > lastActiveBeforeClose) continue;
    const activeAfterClose = awaitingReopen && (status === "OPEN" || status === "ASSIGNED" || status === "IN_PROGRESS");
    // A note can read active work and commit after another writer closes it.
    // Keep its observed status. Only an earlier cycle can restart before a verified final close.
    const reopened = activeAfterClose && (!closedAt || atTime < closedAt.getTime());
    // An opening snapshot is redundant. A return from a hold or assignment is not.
    if (status === "OPEN" && !activeAfterClose && (previous == null || previous === "OPEN")) continue;
    previous = status;
    awaitingReopen = terminalStatus(status) != null;
    const visibleNote = group.find((update) => update.requesterVisible === true);
    const selected = visibleNote ?? group[0];
    const note = selected?.updateText?.trim() || null;
    events.push({
      id: `wo-update:${selected?.id ?? `${repair.id}:${atTime}`}`,
      repairId: repair.id,
      at,
      activity: "status_observed",
      historyKind: "WORK_ORDER_STATUS_CHANGED",
      title: reopened
        ? `Work Order reopened — ${repair.title}`
        : `Work Order status observed — ${label(status)}`,
      detail: note,
      status,
      requesterVisible: group.some((update) => update.requesterVisible === true),
      observation: true,
    });
  }

  return events;
}
