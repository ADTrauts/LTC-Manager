/**
 * Domain projection of Preventive Maintenance context on a Work Order.
 * Not a visual design. Used by existing Work Order load/list.
 * The scheduled obligation uses the same Timeline entry as Run.
 */

import { projectPreventiveMaintenance, type ProjectedPreventiveMaintenance } from "@/lib/timeline";

import { pmRepairSnapshot } from "./active-work-order";
import { type CivilDate, facilityCivilToday, parseCivilDate } from "./civil-date";
import {
  isEligibleStoredPlanVersion,
  PINNED_CHECK_UNAVAILABLE,
  storedPlanVersionTitle,
} from "./version-semantics";

/** The queue needs the same stored identity as the repair detail. */
export const pmQueueOccurrenceSelect = {
  id: true,
  scheduledDate: true,
  planId: true,
  planVersionId: true,
  planVersion: { select: { id: true, planId: true, status: true, name: true } },
} as const;

/** One repair the caller is allowed to include in this obligation's history. */
export type PmAuthorizedRepair = {
  id: string;
  status: string;
  spaceId?: string | null;
  unitId?: string | null;
};

export type WorkOrderPmContext = {
  occurrenceId: string;
  planId?: string;
  planName: string;
  scheduledDate: CivilDate;
  occurrenceStatus?: string;
  categoryLabel?: string | null;
  procedureLabel?: string | null;
  requirementLabels?: string[];
  /** True when the stored version failed the pin check and its details were withheld. */
  detailsWithheld?: boolean;
  assetName?: string | null;
  /** Absent when the caller did not supply the stored occurrence status. */
  timeline: ProjectedPreventiveMaintenance | null;
};

export function presentPmWorkOrderContext(input: {
  workOrderKind?: string | null;
  now?: Date;
  timeZone?: string | null;
  facilityToday?: CivilDate | Date;
  departmentId?: string | null;
  placeId?: string | null;
  assetId?: string | null;
  repairId?: string | null;
  /** Authorized history. The active repair is the owner's active status in this list, not the viewed id. */
  repairs?: readonly PmAuthorizedRepair[];
  pmOccurrence?: {
    id: string;
    scheduledDate: Date | string;
    status?: string;
    planId?: string;
    planVersionId?: string | null;
    completedAt?: Date | string | null;
    skippedAt?: Date | string | null;
    plan?: { asset?: { name: string } | null } | null;
    planVersion?: {
      id?: string | null;
      planId?: string | null;
      status?: string | null;
      name: string;
      maintenanceCategory?: { label: string } | null;
      procedureVersion?: { version: number; title: string; article?: { title: string } | null } | null;
      recordRequirements?: Array<{ templateName: string | null }>;
    } | null;
  } | null;
}): WorkOrderPmContext | null {
  if (input.workOrderKind !== "PREVENTIVE" || !input.pmOccurrence) return null;
  const version = input.pmOccurrence.planVersion ?? null;
  const identityLoaded = Boolean(
    input.pmOccurrence.planVersionId || (version && ("status" in version || "planId" in version)),
  );
  let detailsWithheld = false;
  let planName = version?.name?.trim() ?? "";
  if (identityLoaded && version) {
    const eligible = isEligibleStoredPlanVersion({
      planId: input.pmOccurrence.planId,
      planVersionId: input.pmOccurrence.planVersionId,
      version,
    });
    detailsWithheld = !eligible;
    planName = storedPlanVersionTitle(version.name, eligible);
  } else if (!planName) {
    if (input.pmOccurrence.planId && input.pmOccurrence.planVersionId) {
      detailsWithheld = true;
      planName = PINNED_CHECK_UNAVAILABLE;
    } else {
      return null;
    }
  }
  const procedure = detailsWithheld ? null : version?.procedureVersion;
  const scheduledDate = parseCivilDate(input.pmOccurrence.scheduledDate);
  const labels = {
    occurrenceId: input.pmOccurrence.id,
    planId: input.pmOccurrence.planId,
    planName,
    scheduledDate,
    occurrenceStatus: input.pmOccurrence.status,
    categoryLabel: detailsWithheld ? null : version?.maintenanceCategory?.label ?? null,
    procedureLabel: procedure
      ? `${procedure.article?.title || procedure.title} v${procedure.version}`
      : null,
    requirementLabels: detailsWithheld
      ? []
      : version?.recordRequirements?.flatMap((row) => (row.templateName ? [row.templateName] : [])) ?? [],
    ...(detailsWithheld ? { detailsWithheld: true } : {}),
    assetName: input.pmOccurrence.plan?.asset?.name ?? null,
    timeline: null as ProjectedPreventiveMaintenance | null,
  };
  const status = input.pmOccurrence.status;
  if (!status) return labels;
  const now = input.now ?? new Date();
  const facilityToday = input.facilityToday ?? facilityCivilToday(input.timeZone, now);
  const history = input.repairs ?? [];
  const { active, snapshot } = pmRepairSnapshot(history);
  labels.timeline = projectPreventiveMaintenance({
    occurrenceId: input.pmOccurrence.id,
    planId: input.pmOccurrence.planId ?? "",
    planVersionId: detailsWithheld
      ? input.pmOccurrence.planVersionId ?? null
      : input.pmOccurrence.planVersionId ?? version?.id ?? null,
    scheduledDate,
    status,
    facilityToday,
    now,
    timeZone: input.timeZone,
    departmentId: input.departmentId ?? null,
    placeId: snapshot ? snapshot.spaceId ?? snapshot.unitId ?? null : input.placeId ?? null,
    assetId: input.assetId ?? null,
    relatedRepairIds: history.map((row) => row.id),
    activeRepairId: active?.id ?? null,
    label: planName,
    versionDetailsEligible: !detailsWithheld,
    completedAt: input.pmOccurrence.completedAt,
    skippedAt: input.pmOccurrence.skippedAt,
  });
  return labels;
}

/** The repair page's adapter. Place falls back to the unit. History is only the list the caller may see. */
export function presentPmRepairDetail(input: {
  now?: Date;
  timeZone?: string | null;
  facilityToday?: CivilDate | Date;
  departmentId?: string | null;
  assetId?: string | null;
  repair: {
    id: string;
    workOrderKind?: string | null;
    unitId?: string | null;
    space?: { id: string } | null;
  };
  occurrence: NonNullable<Parameters<typeof presentPmWorkOrderContext>[0]["pmOccurrence"]>;
  authorizedRepairs: readonly PmAuthorizedRepair[];
}): WorkOrderPmContext | null {
  return presentPmWorkOrderContext({
    workOrderKind: input.repair.workOrderKind,
    now: input.now,
    timeZone: input.timeZone,
    facilityToday: input.facilityToday,
    departmentId: input.departmentId,
    placeId: input.repair.space?.id ?? input.repair.unitId ?? null,
    assetId: input.assetId,
    repairId: input.repair.id,
    repairs: input.authorizedRepairs,
    pmOccurrence: input.occurrence,
  });
}
