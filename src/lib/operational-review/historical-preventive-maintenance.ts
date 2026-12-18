/**
 * Historical Preventive Maintenance for Audit and Reports.
 * One authorized read of stored obligations. Plant keeps the occurrence.
 * The shared review cache does not call this: its key has no viewer.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import { resolveWorkOrderActorAuthority } from "@/lib/asset-operations/work-order-access";
import type { FacilitySession } from "@/lib/auth";
import { isFacilityAdministratorRole } from "@/lib/facility-admin";
import { pmRepairSnapshot } from "@/lib/preventive-maintenance/active-work-order";
import { resolvePmPlanAuthority } from "@/lib/preventive-maintenance/authority";
import { civilDateToUtcMidnight, facilityCivilToday, parseCivilDate } from "@/lib/preventive-maintenance/civil-date";
import {
  isEligibleStoredPlanVersion,
  PINNED_CHECK_UNAVAILABLE,
} from "@/lib/preventive-maintenance/version-semantics";
import { resolveFacilityTimezone } from "@/lib/operational-time";
import { projectPreventiveMaintenance } from "@/lib/timeline/project-preventive-maintenance";

import { nextCivilDateKey } from "./historical-work-orders";
import type {
  ReviewPreventiveMaintenance,
  ReviewPreventiveMaintenancePlacement,
  ReviewPreventiveMaintenanceRow,
} from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

export const PREVENTIVE_MAINTENANCE_EMPTY =
  "No recorded preventive maintenance checks for this period.";
export const PREVENTIVE_MAINTENANCE_UNAVAILABLE = "Preventive maintenance is unavailable.";
export const PREVENTIVE_MAINTENANCE_INCOMPLETE = "Preventive maintenance is incomplete.";
export const PREVENTIVE_MAINTENANCE_WITHHELD =
  "Preventive maintenance details are not included in this view.";
export const PREVENTIVE_MAINTENANCE_LIMIT =
  "Preventive maintenance checks stay on the civil date they were scheduled. A later completion or skip is the recorded outcome at review time. Work Order activity is counted separately.";

const occurrenceInclude = {
  plan: {
    select: {
      facilityId: true,
      departmentId: true,
      assetId: true,
      status: true,
    },
  },
  planVersion: {
    select: { id: true, planId: true, status: true, name: true },
  },
  workOrders: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      completedAt: true,
      createdAt: true,
      responsibleDepartmentId: true,
      unit: { select: { facilityId: true } },
      workOrderKind: true,
      assetId: true,
      spaceId: true,
      unitId: true,
    },
  },
} satisfies Prisma.PreventiveMaintenanceOccurrenceInclude;

type OccurrenceRow = Prisma.PreventiveMaintenanceOccurrenceGetPayload<{ include: typeof occurrenceInclude }>;

function withheld(): ReviewPreventiveMaintenance {
  return {
    status: "withheld",
    message: PREVENTIVE_MAINTENANCE_WITHHELD,
    limitation: null,
    rows: [],
  };
}

function unavailable(message = PREVENTIVE_MAINTENANCE_UNAVAILABLE): ReviewPreventiveMaintenance {
  return { status: "unavailable", message, limitation: null, rows: [] };
}

function asDate(value: Date | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Only the matching stamp can be displayed. Disclose any contrary evidence. */
export function recordedPreventiveMaintenanceOutcome(input: {
  status: string;
  completedAt: Date | null;
  skippedAt: Date | null;
  now: Date;
}): { at: Date | null; disclosure: string | null } {
  if (input.status !== "OPEN" && input.status !== "COMPLETED" && input.status !== "SKIPPED") {
    return { at: null, disclosure: "The recorded outcome is incomplete." };
  }
  const conflict = "The recorded times conflict with the check status.";
  if (input.status === "OPEN") {
    return { at: null, disclosure: input.completedAt || input.skippedAt ? conflict : null };
  }
  const stamp = input.status === "COMPLETED" ? input.completedAt : input.skippedAt;
  if (!stamp) return { at: null, disclosure: "The recorded outcome time was not recorded." };
  if (stamp.getTime() > input.now.getTime()) {
    return { at: null, disclosure: "The recorded outcome time is incomplete." };
  }
  const other = input.status === "COMPLETED" ? input.skippedAt : input.completedAt;
  return { at: stamp, disclosure: other ? conflict : null };
}

function placementOf(snapshot: { spaceId: string | null; unitId: string | null } | null): {
  spaceId: string | null;
  placement: ReviewPreventiveMaintenancePlacement;
} {
  if (!snapshot) return { spaceId: null, placement: "unplaced" };
  if (snapshot.spaceId) return { spaceId: snapshot.spaceId, placement: "room" };
  if (snapshot.unitId) return { spaceId: null, placement: "unit" };
  return { spaceId: null, placement: "unplaced" };
}

export async function loadHistoricalPreventiveMaintenance(input: {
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
}): Promise<ReviewPreventiveMaintenance> {
  if (input.session.facilityId !== input.facilityId) return withheld();
  if (!input.activeDepartmentId && !isFacilityAdministratorRole(input.session.role)) return withheld();

  let start: Date;
  let end: Date;
  try {
    start = civilDateToUtcMidnight(parseCivilDate(input.startServiceDate));
    end = civilDateToUtcMidnight(parseCivilDate(nextCivilDateKey(input.endServiceDate)));
  } catch {
    return unavailable();
  }
  if (end.getTime() <= start.getTime()) return unavailable();

  const candidates = [...new Set(input.departmentIds.filter((id) =>
    id && (!input.activeDepartmentId || id === input.activeDepartmentId),
  ))];
  if (candidates.length === 0) return withheld();

  let departments: { id: string; key: string }[];
  try {
    departments = await input.client.department.findMany({
      where: { facilityId: input.facilityId, id: { in: candidates }, isActive: true },
      select: { id: true, key: true },
    });
  } catch {
    return unavailable();
  }

  const ownerIds: string[] = [];
  const repairLinks = new Set<string>();
  let partial = false;
  for (const department of departments) {
    if (department.key !== "PLANT") continue;
    try {
      const decision = await resolvePmPlanAuthority(
        input.session,
        input.facilityId,
        department.id,
        input.client,
      );
      if (!decision.canView) continue;
      ownerIds.push(department.id);
    } catch {
      partial = true;
      continue;
    }
    try {
      await resolveWorkOrderActorAuthority(input.session, input.facilityId, department.id, {
        purpose: "read",
        client: input.client,
      });
      repairLinks.add(department.id);
    } catch {
      // The obligation can stand without a repair link.
    }
  }
  if (ownerIds.length === 0) return partial ? unavailable() : withheld();

  const requestedRoom = input.spaceId?.trim() || null;
  if (input.spaceId != null && !requestedRoom) return withheld();

  // Prisma can load the related version and repairs in separate statements.
  // Keep the room check, occurrence and repair chain on one snapshot.
  async function readAuthorized(client: Db): Promise<OccurrenceRow[] | null> {
    let ids = ownerIds;
    if (requestedRoom) {
      const room = await client.unitSpace.findFirst({
        where: { id: requestedRoom, facilityId: input.facilityId, isActive: true },
        select: { responsibilities: { select: { departmentId: true } } },
      });
      ids = ownerIds.filter((id) => room?.responsibilities?.some((row) => row.departmentId === id));
      if (!ids.length) return null;
    }
    return client.preventiveMaintenanceOccurrence.findMany({
      where: {
        scheduledDate: { gte: start, lt: end },
        plan: { facilityId: input.facilityId, departmentId: { in: ids } },
      },
      include: occurrenceInclude,
      orderBy: [{ scheduledDate: "asc" }, { id: "asc" }],
    });
  }

  let occurrences: OccurrenceRow[] | null;
  try {
    occurrences = "$transaction" in input.client
      ? await input.client.$transaction(readAuthorized, { isolationLevel: "RepeatableRead", timeout: 15_000 })
      : await readAuthorized(input.client);
  } catch {
    return unavailable(partial ? PREVENTIVE_MAINTENANCE_INCOMPLETE : PREVENTIVE_MAINTENANCE_UNAVAILABLE);
  }
  if (!occurrences) return withheld();

  const zone = resolveFacilityTimezone(input.timeZone);
  const facilityToday = facilityCivilToday(zone, input.now);
  const rows: ReviewPreventiveMaintenanceRow[] = [];
  for (const occurrence of occurrences) {
    const repairs = [...occurrence.workOrders].sort((left, right) => {
      const created = left.createdAt.getTime() - right.createdAt.getTime();
      if (created) return created;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
    const { active, snapshot } = pmRepairSnapshot(repairs);
    // Never select a predecessor merely because the governing repair fails verification.
    const verified = snapshot &&
      snapshot.unit?.facilityId === input.facilityId &&
      snapshot.workOrderKind === "PREVENTIVE" &&
      snapshot.assetId === occurrence.plan.assetId
      ? snapshot : null;
    const place = placementOf(verified);
    if (requestedRoom && place.spaceId !== requestedRoom) continue;

    const pin = occurrence.planVersion;
    const pinnedName = isEligibleStoredPlanVersion({
      planId: occurrence.planId,
      planVersionId: occurrence.planVersionId,
      version: pin,
    }) ? pin.name.trim() : "";
    const invalidCompletion = occurrence.status === "COMPLETED"
      ? !verified || verified.id !== occurrence.completedWorkOrderId || verified.status !== "COMPLETED"
      : Boolean(occurrence.completedWorkOrderId);
    const outcome = recordedPreventiveMaintenanceOutcome({
      status: occurrence.status,
      completedAt: asDate(occurrence.completedAt),
      skippedAt: asDate(occurrence.skippedAt),
      now: input.now,
    });
    // The closeout service writes both stamps at one instant. Never substitute one for the other.
    const mayReadRepair = verified?.responsibleDepartmentId === occurrence.plan.departmentId &&
      repairLinks.has(occurrence.plan.departmentId);
    const timeConflict = mayReadRepair && !invalidCompletion && occurrence.status === "COMPLETED" &&
      outcome.at != null && asDate(verified?.completedAt)?.getTime() !== outcome.at.getTime();
    const disclosures = [
      pinnedName ? null : "The pinned check name is unavailable.",
      outcome.disclosure,
      timeConflict ? "The Work Order completion time is missing or differs from the recorded check." : null,
      invalidCompletion ? "The completing Work Order could not be verified." : null,
      snapshot && !verified ? "The recorded Work Order location could not be verified." : null,
    ].filter((line): line is string => Boolean(line));
    // Repair detail also shows the pinned version. Do not link to a version we could not verify.
    const canLink = Boolean(pinnedName) && !invalidCompletion && mayReadRepair;
    const projected = projectPreventiveMaintenance({
      occurrenceId: occurrence.id,
      planId: occurrence.planId,
      planVersionId: occurrence.planVersionId,
      scheduledDate: occurrence.scheduledDate,
      status: occurrence.status,
      facilityToday,
      now: input.now,
      timeZone: zone,
      mode: "historical",
      departmentId: occurrence.plan.departmentId,
      placeId: place.spaceId ?? snapshot?.unitId ?? null,
      assetId: occurrence.plan.assetId,
      relatedRepairIds: canLink && snapshot ? [snapshot.id] : [],
      activeRepairId: canLink ? active?.id ?? null : null,
      label: pinnedName || PINNED_CHECK_UNAVAILABLE,
      completedAt: occurrence.status === "COMPLETED" ? outcome.at : null,
      skippedAt: occurrence.status === "SKIPPED" ? outcome.at : null,
    });
    rows.push({
      occurrenceKey: projected.entry.identity.occurrenceKey,
      departmentId: occurrence.plan.departmentId,
      serviceDate: projected.entry.identity.serviceDate,
      label: projected.entry.label,
      ownerStatus: projected.entry.ownerStatus,
      calendarBand: projected.calendarBand,
      spaceId: place.spaceId,
      placement: place.placement,
      outcomeAt: outcome.at ? outcome.at.toISOString() : null,
      skipReason: occurrence.status === "SKIPPED" ? occurrence.skipReason?.trim() || null : null,
      disclosure: disclosures.length ? disclosures.join(" ") : null,
      repairId: canLink ? snapshot?.id ?? null : null,
    });
  }

  return {
    status: partial ? "unavailable" : "evaluated",
    message: partial ? PREVENTIVE_MAINTENANCE_INCOMPLETE : null,
    limitation: PREVENTIVE_MAINTENANCE_LIMIT,
    rows,
  };
}

export function preventiveMaintenanceOnServiceDate(
  activity: ReviewPreventiveMaintenance,
  serviceDate: string,
  departmentIds: readonly string[],
): ReviewPreventiveMaintenance {
  return {
    ...activity,
    rows: activity.rows.filter((row) =>
      row.serviceDate === serviceDate && row.departmentId != null && departmentIds.includes(row.departmentId),
    ),
  };
}
