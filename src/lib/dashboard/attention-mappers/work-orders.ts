import { getFacilityLocalParts, resolveFacilityTimezone } from "@/lib/operational-time";
import { projectWorkOrder } from "@/lib/timeline";

import type { DashboardAttentionItem } from "../attention";

export type DashboardWorkOrderRow = {
  workOrder: {
    id: string;
    title?: string | null;
    repairCode?: string | null;
    status: string;
    dueAt?: Date | null;
    responsibleDepartmentId?: string | null;
    requestingDepartmentId?: string | null;
    unitId?: string | null;
    unit?: { name?: string | null } | null;
    spaceId?: string | null;
    assetId?: string | null;
    assignedEmployeeId?: string | null;
    priority?: string | null;
    pmOccurrenceId?: string | null;
  };
  presentation?: { priority?: string | null; status?: string | null };
};

/**
 * One attention row per repair. Overdue uses the owner's deadline.
 * A future deadline stays due soon. Priority does not make it late.
 * A repair with no deadline is not claimed as due.
 */
export function attentionFromWorkOrders(input: {
  departmentId: string;
  now: Date;
  timeZone?: string | null;
  orders: readonly DashboardWorkOrderRow[];
}): DashboardAttentionItem[] {
  const items: DashboardAttentionItem[] = [];
  for (const order of input.orders) {
    const workOrder = order.workOrder;
    const projected = projectWorkOrder({
      id: workOrder.id,
      status: workOrder.status,
      dueAt: workOrder.dueAt ?? null,
      now: input.now,
      timeZone: input.timeZone,
      departmentId: input.departmentId,
      unitId: workOrder.unitId ?? null,
      spaceId: workOrder.spaceId ?? null,
      assetId: workOrder.assetId ?? null,
      assignedEmployeeId: workOrder.assignedEmployeeId ?? null,
      priority: workOrder.priority ?? order.presentation?.priority ?? null,
      pmOccurrenceId: workOrder.pmOccurrenceId ?? null,
      label: workOrder.title?.trim() || workOrder.repairCode || "Work order",
    });
    if (projected.dueState === "NOT_APPLICABLE" || !projected.dueAt) continue;
    const overdue = projected.dueState === "OVERDUE";
    items.push({
      id: `maintenance:work_order:${workOrder.id}`,
      source: "maintenance",
      severity: overdue ? "act_now" : "due_soon",
      departmentId: workOrder.responsibleDepartmentId || input.departmentId,
      locationId: workOrder.unitId ?? null,
      title: projected.entry.label,
      detail: [workOrder.unit?.name, deadlineText(projected.dueAt, input.timeZone, overdue)].filter((part): part is string => Boolean(part)).join(" · ") || null,
      dueAt: projected.dueAt.toISOString(),
      href: `/repairs/${workOrder.id}`,
    });
  }
  return items;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Clock plus the local date, and a word for overdue or upcoming. Color is not the only distinction. */
function deadlineText(dueAt: Date, timeZone: string | null | undefined, overdue: boolean): string {
  const parts = getFacilityLocalParts(dueAt, resolveFacilityTimezone(timeZone));
  const hour = parts.hour % 12 || 12;
  const minute = String(parts.minute).padStart(2, "0");
  const clock = `${hour}:${minute} ${parts.hour >= 12 ? "PM" : "AM"}`;
  const date = `${MONTHS[parts.month - 1] ?? ""} ${parts.day}`.trim();
  return `${overdue ? "Overdue" : "Due"} · ${date} · ${clock}`;
}
