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
    select: { id: true, name: true },
  },
  workOrders: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      createdAt: true,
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

/** Keep a matching stamp. A missing, contradictory, or future stamp stays unknown. */
export function recordedPreventiveMaintenanceOutcome(input: {
  status: string;
  completedAt: Date | null;
  skippedAt: Date | null;
  now: Date;
}): { at: Date | null; disclosure: string | null } {
  if (input.status !== "OPEN" && input.status !== "COMPLETED" && input.status !== "SKIPPED") {
    return { at: null, disclosure: "The recorded outcome is incomplete." };
  }
  if (input.status === "OPEN") return { at: null, disclosure: null };
  const stamp = input.status === "COMPLETED" ? input.completedAt : input.skippedAt;
  if (!stamp) return { at: null, disclosure: "The recorded outcome time was not recorded." };
  if (stamp.getTime() > input.now.getTime()) {
    return { at: null, disclosure: "The recorded outcome time is incomplete." };
  }
  return { at: stamp, disclosure: null };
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

  let occurrences: OccurrenceRow[];
  try {
    occurrences = await input.client.preventiveMaintenanceOccurrence.findMany({
      where: {
        scheduledDate: { gte: start, lt: end },
        plan: { facilityId: input.facilityId, departmentId: { in: ownerIds } },
      },
      include: occurrenceInclude,
      orderBy: [{ scheduledDate: "asc" }, { id: "asc" }],
    });
  } catch {
    return unavailable(partial ? PREVENTIVE_MAINTENANCE_INCOMPLETE : PREVENTIVE_MAINTENANCE_UNAVAILABLE);
  }

  const zone = resolveFacilityTimezone(input.timeZone);
  const facilityToday = facilityCivilToday(zone, input.now);
  const requestedRoom = input.spaceId?.trim() || null;
  const rows: ReviewPreventiveMaintenanceRow[] = [];
  for (const occurrence of occurrences) {
    const repairs = [...occurrence.workOrders].sort((left, right) => {
      const created = left.createdAt.getTime() - right.createdAt.getTime();
      if (created) return created;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
    const { active, snapshot } = pmRepairSnapshot(repairs);
    const place = placementOf(snapshot);
    if (requestedRoom && place.spaceId !== requestedRoom) continue;

    const pin = occurrence.planVersion;
    const pinnedName = pin && pin.id === occurrence.planVersionId ? pin.name.trim() : "";
    const outcome = recordedPreventiveMaintenanceOutcome({
      status: occurrence.status,
      completedAt: asDate(occurrence.completedAt),
      skippedAt: asDate(occurrence.skippedAt),
      now: input.now,
    });
    const disclosures = [
      pinnedName ? null : "The pinned check name is unavailable.",
      outcome.disclosure,
    ].filter((line): line is string => Boolean(line));
    const canLink = repairLinks.has(occurrence.plan.departmentId);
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
      label: pinnedName || "Pinned check unavailable",
      completedAt: occurrence.status === "COMPLETED" ? outcome.at : null,
      skippedAt: occurrence.status === "SKIPPED" ? outcome.at : null,
    });
    rows.push({
      occurrenceKey: projected.entry.identity.occurrenceKey,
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
): ReviewPreventiveMaintenance {
  return {
    ...activity,
    rows: activity.rows.filter((row) => row.serviceDate === serviceDate),
  };
}
