/**
 * Historical Work Orders for Audit and Reports.
 * One authorized read of recorded activity. Plant keeps the repair.
 * The shared review cache does not call this: its key has no viewer.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import { recordedWorkOrderEvents } from "@/lib/asset-operations/work-order-activity";
import { resolveWorkOrderActorAuthority } from "@/lib/asset-operations/work-order-access";
import { isFacilityAdministratorRole } from "@/lib/facility-admin";
import type { FacilitySession } from "@/lib/auth";
import {
  formatFacilityLocalDate,
  getFacilityLocalParts,
  parseFacilityLocalScheduledStartOnDate,
  resolveFacilityTimezone,
} from "@/lib/operational-time";
import { resolveRequesterReportAuthority } from "@/lib/operational-requests/authority";
import { projectWorkOrder } from "@/lib/timeline/project-work-order";

import type { ReviewWorkOrderActivity, ReviewWorkOrderEvent } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

export const WORK_ORDER_ACTIVITY_LIMIT =
  "Work Orders with activity are repairs with a recorded event in this period. The current responsible department authorizes the read. An earlier open inventory, a changed deadline, and historical lateness are not reconstructed.";

export const WORK_ORDER_ACTIVITY_EMPTY = "No Work Order activity for this period.";
export const WORK_ORDER_ACTIVITY_UNAVAILABLE = "Work Orders are unavailable.";
export const WORK_ORDER_ACTIVITY_INCOMPLETE = "Work Order activity is incomplete.";
export const WORK_ORDER_ACTIVITY_WITHHELD = "Work Order details are not included in this view.";

const repairSelect = {
  id: true,
  repairCode: true,
  title: true,
  status: true,
  requestedAt: true,
  completedAt: true,
  dueAt: true,
  unitId: true,
  spaceId: true,
  assetId: true,
  responsibleDepartmentId: true,
  requestingDepartmentId: true,
  assignedEmployeeId: true,
  priority: true,
  responseRequirement: true,
  pmOccurrenceId: true,
  workPerformed: true,
  updates: {
    orderBy: { updatedAt: "asc" as const },
    select: {
      id: true,
      statusAfterUpdate: true,
      updatedAt: true,
      updateText: true,
      requesterVisible: true,
    },
  },
} satisfies Prisma.RepairSelect;

type RepairRow = Omit<Prisma.RepairGetPayload<{ select: typeof repairSelect }>, "priority" | "responseRequirement"> & {
  priority: string | null;
  responseRequirement: string | null;
};

function denied(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "authorizationDenied" in error &&
      (error as { authorizationDenied?: boolean }).authorizationDenied === true,
  );
}

export function nextCivilDateKey(serviceDate: string): string {
  const [year, month, day] = serviceDate.split("-").map(Number);
  const date = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1));
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** Facility-local midnight inclusive through the morning after the last service date. */
export function facilityServiceInterval(
  timeZone: string | null | undefined,
  startServiceDate: string,
  endServiceDate: string,
): { start: Date; end: Date } | null {
  const zone = resolveFacilityTimezone(timeZone);
  const start = parseFacilityLocalScheduledStartOnDate("00:00", startServiceDate, zone);
  const end = parseFacilityLocalScheduledStartOnDate("00:00", nextCivilDateKey(endServiceDate), zone);
  if (!start || !end || end.getTime() <= start.getTime()) return null;
  return { start, end };
}

function serviceDateOf(instant: Date, timeZone: string): string {
  return formatFacilityLocalDate(getFacilityLocalParts(instant, timeZone));
}

function withheld(): ReviewWorkOrderActivity {
  return {
    status: "withheld",
    message: WORK_ORDER_ACTIVITY_WITHHELD,
    limitation: null,
    events: [],
  };
}

function unavailable(message = WORK_ORDER_ACTIVITY_UNAVAILABLE): ReviewWorkOrderActivity {
  return { status: "unavailable", message, limitation: null, events: [] };
}

export async function loadHistoricalWorkOrderActivity(input: {
  client: Db;
  session: FacilitySession;
  facilityId: string;
  departmentIds: readonly string[];
  spaceId?: string | null;
  activeDepartmentId: string | null;
  timeZone: string;
  startServiceDate: string;
  endServiceDate: string;
  now: Date;
}): Promise<ReviewWorkOrderActivity> {
  if (input.session.facilityId !== input.facilityId) return withheld();
  // A failed department selection must never expand a manager's authority.
  if (!input.activeDepartmentId && !isFacilityAdministratorRole(input.session.role)) return withheld();
  const interval = facilityServiceInterval(input.timeZone, input.startServiceDate, input.endServiceDate);
  if (!interval) return unavailable();

  const ownerIds: string[] = [];
  const requesterIds: string[] = [];
  let partial = false;
  const departments = [...new Set(input.departmentIds.filter((id) =>
    id && (!input.activeDepartmentId || id === input.activeDepartmentId),
  ))];
  for (const departmentId of departments) {
    try {
      await resolveWorkOrderActorAuthority(input.session, input.facilityId, departmentId, {
        purpose: "read",
        client: input.client,
      });
      ownerIds.push(departmentId);
    } catch (error) {
      if (!denied(error)) partial = true;
    }
    if (input.activeDepartmentId !== departmentId) continue;
    try {
      const requester = await resolveRequesterReportAuthority(
        input.session,
        input.facilityId,
        departmentId,
      );
      if (requester.canViewRequesterStatus) requesterIds.push(departmentId);
    } catch (error) {
      if (!denied(error)) partial = true;
    }
  }

  if (ownerIds.length === 0 && requesterIds.length === 0) {
    return partial ? unavailable() : withheld();
  }

  const activity = [
    { requestedAt: { gte: interval.start, lt: interval.end } },
    { completedAt: { gte: interval.start, lt: interval.end } },
    { updates: { some: { updatedAt: { gte: interval.start, lt: interval.end } } } },
  ];
  const rows: RepairRow[] = [];
  let successfulReads = 0;
  async function readAuthorizedRows(client: Db) {
    if (ownerIds.length) {
      try {
        const owned = await client.repair.findMany({
          where: {
            unit: { facilityId: input.facilityId },
            ...(input.spaceId ? { spaceId: input.spaceId } : {}),
            responsibleDepartmentId: { in: ownerIds },
            OR: activity,
          },
          select: repairSelect,
        });
        rows.push(...owned);
        successfulReads++;
      } catch {
        partial = true;
      }
    }
    if (requesterIds.length) {
      try {
        // A requester gets status only. Restrict the query itself and never
        // replace a failed owner read with a second copy of the same repair.
        const requested = await client.repair.findMany({
          where: {
            unit: { facilityId: input.facilityId },
            ...(input.spaceId ? { spaceId: input.spaceId } : {}),
            requestingDepartmentId: { in: requesterIds },
            AND: [
              { OR: activity },
              ...(ownerIds.length ? [{ OR: [
                { responsibleDepartmentId: null },
                { responsibleDepartmentId: { notIn: ownerIds } },
              ] }] : []),
            ],
          },
          select: {
            id: true, repairCode: true, title: true, status: true,
            requestedAt: true, completedAt: true, unitId: true, spaceId: true,
            responsibleDepartmentId: true, requestingDepartmentId: true,
            updates: { ...repairSelect.updates, where: { requesterVisible: true } },
          },
        });
        for (const row of requested) {
          if (row.responsibleDepartmentId && ownerIds.includes(row.responsibleDepartmentId)) continue;
          rows.push({
            ...row, dueAt: null, assetId: null, assignedEmployeeId: null, workPerformed: null,
            pmOccurrenceId: null, priority: null, responseRequirement: null,
          });
        }
        successfulReads++;
      } catch {
        partial = true;
      }
    }
  }

  // A transfer between owner and requester queries can otherwise duplicate or lose a repair.
  // Transaction clients already participate in their caller's snapshot.
  if (ownerIds.length && requesterIds.length && "$transaction" in input.client) {
    try {
      await input.client.$transaction(readAuthorizedRows, { isolationLevel: "RepeatableRead", timeout: 15_000 });
    } catch {
      return unavailable();
    }
  } else {
    await readAuthorizedRows(input.client);
  }
  if (!successfulReads) return unavailable();

  const zone = resolveFacilityTimezone(input.timeZone);
  const events: ReviewWorkOrderEvent[] = [];
  const conflicts: NonNullable<ReviewWorkOrderActivity["conflicts"]> = [];
  for (const repair of rows) {
    const ownerDetail = Boolean(
      repair.responsibleDepartmentId && ownerIds.includes(repair.responsibleDepartmentId),
    );
    const requesterDetail =
      !ownerDetail &&
      Boolean(repair.requestingDepartmentId && requesterIds.includes(repair.requestingDepartmentId));
    if (!ownerDetail && !requesterDetail) continue;
    const projected = projectWorkOrder({
      id: repair.id,
      status: repair.status,
      dueAt: repair.dueAt,
      now: input.now,
      timeZone: zone,
      departmentId: repair.responsibleDepartmentId,
      unitId: repair.unitId,
      spaceId: repair.spaceId,
      assetId: repair.assetId,
      assignedEmployeeId: repair.assignedEmployeeId,
      priority: repair.priority,
      responseRequirement: repair.responseRequirement,
      pmOccurrenceId: repair.pmOccurrenceId,
      label: repair.title,
      mode: "historical",
      completedAt: repair.status === "COMPLETED" ? repair.completedAt : null,
      cancelledAt: repair.status === "CANCELLED" ? repair.completedAt : null,
    });
    for (const activityEvent of recordedWorkOrderEvents({
      repair,
      updates: repair.updates,
      onConflict(at) {
        if (at >= interval.start && at < interval.end) {
          conflicts.push({ serviceDate: serviceDateOf(at, zone), spaceId: repair.spaceId });
        }
      },
      now: input.now,
    })) {
      if (activityEvent.at.getTime() < interval.start.getTime() || activityEvent.at.getTime() >= interval.end.getTime()) {
        continue;
      }
      if (!ownerDetail && activityEvent.observation && !activityEvent.requesterVisible) continue;
      events.push({
        id: activityEvent.id,
        occurrenceKey: projected.entry.identity.occurrenceKey,
        repairId: repair.id,
        repairCode: repair.repairCode,
        title: repair.title,
        spaceId: repair.spaceId,
        unitId: repair.unitId,
        serviceDate: serviceDateOf(activityEvent.at, zone),
        kind: activityEvent.activity,
        observedStatus: activityEvent.observation ? activityEvent.status : null,
        at: activityEvent.at.toISOString(),
        ownerDetail,
        detail:
          ownerDetail || (activityEvent.observation && activityEvent.requesterVisible)
            ? activityEvent.detail
            : null,
        pmOccurrenceId: repair.pmOccurrenceId,
        attribution: repair.responsibleDepartmentId
          ? null
          : "Responsible department was not recorded. This event stays unattributed.",
      });
    }
  }

  events.sort((left, right) => left.at.localeCompare(right.at) || left.id.localeCompare(right.id));
  return {
    status: partial ? "unavailable" : "evaluated",
    message: partial ? WORK_ORDER_ACTIVITY_INCOMPLETE : null,
    limitation: WORK_ORDER_ACTIVITY_LIMIT,
    events,
    conflicts,
  };
}

export function workOrdersOnServiceDate(
  activity: ReviewWorkOrderActivity,
  serviceDate: string,
): ReviewWorkOrderActivity {
  return {
    ...activity,
    conflicts: activity.conflicts?.filter((row) => row.serviceDate === serviceDate),
    events: activity.events.filter((event) => event.serviceDate === serviceDate),
  };
}
