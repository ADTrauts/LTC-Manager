/**
 * Domain projection of Preventive Maintenance context on a Work Order.
 * Not a visual design. Used by existing Work Order load/list.
 * The scheduled obligation uses the same Timeline entry as Run.
 */

import { projectPreventiveMaintenance, type ProjectedPreventiveMaintenance } from "@/lib/timeline";

import { type CivilDate, facilityCivilToday, parseCivilDate } from "./civil-date";

export type WorkOrderPmContext = {
  occurrenceId: string;
  planId?: string;
  planName: string;
  scheduledDate: CivilDate;
  occurrenceStatus?: string;
  categoryLabel?: string | null;
  procedureLabel?: string | null;
  requirementLabels?: string[];
  assetName?: string | null;
  timeline: ProjectedPreventiveMaintenance;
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
      id?: string;
      name: string;
      maintenanceCategory?: { label: string } | null;
      procedureVersion?: { version: number; title: string; article?: { title: string } | null } | null;
      recordRequirements?: Array<{ templateName: string | null }>;
    } | null;
  } | null;
}): WorkOrderPmContext | null {
  if (input.workOrderKind !== "PREVENTIVE" || !input.pmOccurrence) return null;
  const planName = input.pmOccurrence.planVersion?.name?.trim();
  if (!planName) return null;
  const procedure = input.pmOccurrence.planVersion?.procedureVersion;
  const now = input.now ?? new Date();
  const scheduledDate = parseCivilDate(input.pmOccurrence.scheduledDate);
  const facilityToday = input.facilityToday ?? facilityCivilToday(input.timeZone, now);
  const timeline = projectPreventiveMaintenance({
    occurrenceId: input.pmOccurrence.id,
    planId: input.pmOccurrence.planId ?? "",
    planVersionId: input.pmOccurrence.planVersionId ?? input.pmOccurrence.planVersion?.id ?? null,
    scheduledDate,
    status: input.pmOccurrence.status ?? "OPEN",
    facilityToday,
    now,
    timeZone: input.timeZone,
    departmentId: input.departmentId ?? null,
    placeId: input.placeId ?? null,
    assetId: input.assetId ?? null,
    relatedRepairIds: input.repairId ? [input.repairId] : [],
    activeRepairId: input.repairId ?? null,
    label: planName,
    completedAt: input.pmOccurrence.completedAt,
    skippedAt: input.pmOccurrence.skippedAt,
  });
  return {
    occurrenceId: input.pmOccurrence.id,
    planId: input.pmOccurrence.planId,
    planName,
    scheduledDate,
    occurrenceStatus: input.pmOccurrence.status,
    categoryLabel: input.pmOccurrence.planVersion?.maintenanceCategory?.label ?? null,
    procedureLabel: procedure
      ? `${procedure.article?.title || procedure.title} v${procedure.version}`
      : null,
    requirementLabels:
      input.pmOccurrence.planVersion?.recordRequirements
        ?.flatMap((row) => (row.templateName ? [row.templateName] : [])) ?? [],
    assetName: input.pmOccurrence.plan?.asset?.name ?? null,
    timeline,
  };
}
