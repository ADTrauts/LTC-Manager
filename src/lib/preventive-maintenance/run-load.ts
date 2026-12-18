/**
 * Preventive Maintenance Run loaders.
 * Read-only. Does not invoke the generator.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { isKnowledgeProcedureCategory } from "@/lib/knowledge/version-semantics";
import { formatAssetLocationLabel } from "@/lib/asset-operations";
import { isPlantRuntimeEnabled } from "@/lib/department-products/plant-runtime";
import { prisma } from "@/lib/prisma";
import { preventiveMaintenancePlanHref } from "@/lib/department-administration";

import { resolvePmPlanAuthority, type PmPlanAuthorityDecision } from "./authority";
import { type CivilDate, facilityCivilToday, parseCivilDate } from "./civil-date";
import { addMonthsClamped, projectPmSchedule } from "./schedule";
import { pmRepairSnapshot } from "./active-work-order";
import {
  groupPmRunBoard,
  isPmProcedureOptionalAbsence,
  presentPmConfigurationIssue,
  withPmTimeline,
  type PmRunBoardCounts,
  type PmRunConfigurationIssue,
  type PmRunRowInput,
  type PmRunWorkOrderSummary,
} from "./run-board";
import { formatCadenceSummary } from "./presentation";
import { isEligibleStoredPlanVersion, PINNED_CHECK_UNAVAILABLE } from "./version-semantics";

type DbClient = PrismaClient | Prisma.TransactionClient;

const occurrenceInclude = {
  plan: {
    select: {
      id: true,
      status: true,
      departmentId: true,
      asset: {
        select: {
          id: true,
          name: true,
          assetCode: true,
          status: true,
          unitId: true,
          spaceId: true,
          unit: { select: { id: true, name: true } },
          space: { select: { id: true, name: true } },
        },
      },
    },
  },
  planVersion: {
    select: {
      id: true,
      planId: true,
      version: true,
      name: true,
      status: true,
      intervalMonths: true,
      generationLeadDays: true,
      priority: true,
      maintenanceCategoryId: true,
      procedureVersionId: true,
      maintenanceCategory: { select: { label: true, archivedAt: true } },
      procedureVersion: {
        select: {
          version: true,
          title: true,
          status: true,
          article: { select: { title: true, category: true } },
        },
      },
      recordRequirements: {
        select: { templateName: true, templateVersion: true, catalogDefinitionId: true },
        orderBy: { sortOrder: "asc" as const },
      },
    },
  },
  skippedByUser: { select: { displayName: true } },
  workOrders: {
    select: {
      id: true,
      repairCode: true,
      status: true,
      assignedEmployeeId: true,
      priority: true,
      unitId: true,
      spaceId: true,
      unit: { select: { id: true, name: true } },
      space: { select: { id: true, name: true } },
      assignedEmployee: { select: { firstName: true, lastName: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }] as Prisma.RepairOrderByWithRelationInput[],
  },
} as const;

function assigneeLabel(row: {
  assignedEmployee?: { firstName: string; lastName: string } | null;
}): string | null {
  if (!row.assignedEmployee) return null;
  return `${row.assignedEmployee.firstName} ${row.assignedEmployee.lastName}`.trim();
}

function procedureLabel(version: {
  version: number;
  title: string;
  article?: { title: string } | null;
} | null): string | null {
  if (!version) return null;
  return `${version.article?.title || version.title} v${version.version}`;
}

async function diagnoseMissingWorkOrder(
  client: DbClient,
  input: {
    planStatus: string;
    assetStatus: string;
    version: {
      maintenanceCategoryId: string | null;
      maintenanceCategory: { archivedAt: Date | null } | null;
      procedureVersionId: string | null;
      procedureVersion: {
        status: string;
        article: { category: string };
      } | null;
      recordRequirements: Array<{
        templateName: string | null;
        catalogDefinitionId?: string | null;
      }>;
    };
  },
): Promise<PmRunConfigurationIssue> {
  if (input.planStatus === "RETIRED") {
    return presentPmConfigurationIssue("PLAN_RETIRED", "Plan is retired.");
  }
  if (input.assetStatus === "RETIRED") {
    return presentPmConfigurationIssue("ASSET_RETIRED", "Asset is retired.");
  }
  if (!input.version.maintenanceCategoryId || !input.version.maintenanceCategory) {
    return presentPmConfigurationIssue("CATEGORY_MISSING", "Maintenance category is missing.");
  }
  if (input.version.maintenanceCategory.archivedAt) {
    return presentPmConfigurationIssue("ARCHIVED_CATEGORY", "Maintenance category is archived.");
  }
  if (!isPmProcedureOptionalAbsence(input.version.procedureVersionId)) {
    if (!input.version.procedureVersion) {
      return presentPmConfigurationIssue("PROCEDURE_INVALID", "Pinned Procedure is missing.");
    }
    const procedure = input.version.procedureVersion;
    if (!isKnowledgeProcedureCategory(procedure.article.category)) {
      return presentPmConfigurationIssue(
        "PROCEDURE_INVALID",
        "Pinned Knowledge version is not a Procedure.",
      );
    }
    if (procedure.status !== "PUBLISHED" && procedure.status !== "SUPERSEDED") {
      return presentPmConfigurationIssue(
        "PROCEDURE_INVALID",
        "Pinned Procedure version is not historically published.",
      );
    }
  }
  for (const requirement of input.version.recordRequirements) {
    if (requirement.catalogDefinitionId) continue;
    return presentPmConfigurationIssue(
      "TEMPLATE_MISSING",
      `Required Record ${requirement.templateName ?? "Record"} is missing a Catalog form.`,
    );
  }
  return presentPmConfigurationIssue("WORK_ORDER_MISSING", "Work Order could not be generated.");
}

function toWorkOrders(
  rows: Array<{
    id: string;
    repairCode: string;
    status: string;
    assignedEmployeeId: string | null;
    priority: string;
    unitId?: string | null;
    spaceId?: string | null;
    unit?: { name: string } | null;
    space?: { name: string } | null;
    assignedEmployee: { firstName: string; lastName: string } | null;
  }>,
): PmRunWorkOrderSummary[] {
  return rows.map((row) => ({
    id: row.id,
    repairCode: row.repairCode,
    status: row.status,
    assignedEmployeeId: row.assignedEmployeeId,
    assigneeLabel: assigneeLabel(row),
    priority: row.priority,
    unitId: row.unitId ?? null,
    spaceId: row.spaceId ?? null,
    locationLabel: row.unit
      ? formatAssetLocationLabel({
          unitName: row.unit.name,
          spaceName: row.space?.name ?? null,
        })
      : null,
  }));
}

function snapshotLocation(wo: {
  unit: { name: string };
  space: { name: string } | null;
} | null): string | null {
  if (!wo) return null;
  return formatAssetLocationLabel({
    unitName: wo.unit.name,
    spaceName: wo.space?.name ?? null,
  });
}

export async function loadPlantRunDepartment(session: FacilitySession, client: DbClient = prisma) {
  const department = await client.department.findFirst({
    where: { facilityId: session.facilityId, key: "PLANT", isActive: true },
    select: { id: true, key: true, name: true },
  });
  if (!department) return null;
  if (!(await isPlantRuntimeEnabled(session.facilityId, session))) return null;
  return department;
}

function placeIdOf(row: { spaceId?: string | null; unitId?: string | null } | null | undefined): {
  spaceId: string | null;
  unitId: string | null;
} {
  return { spaceId: row?.spaceId ?? null, unitId: row?.unitId ?? null };
}

async function occurrenceToRow(
  client: DbClient,
  occurrence: Prisma.PreventiveMaintenanceOccurrenceGetPayload<{ include: typeof occurrenceInclude }>,
  facilityToday: CivilDate,
  clock: { now: Date; timeZone?: string | null },
): Promise<PmRunRowInput> {
  const { active, snapshot } = pmRepairSnapshot(occurrence.workOrders);
  const locationFromSnapshot = snapshotLocation(snapshot);
  const currentAssetLocation = formatAssetLocationLabel({
    unitName: occurrence.plan.asset.unit.name,
    spaceName: occurrence.plan.asset.space?.name ?? null,
  });
  const pin = occurrence.planVersion;
  const versionEligible = isEligibleStoredPlanVersion({
    planId: occurrence.planId,
    planVersionId: occurrence.planVersionId,
    version: pin,
  });
  const pinnedName = versionEligible && pin ? pin.name.trim() : "";
  let configurationIssue: PmRunConfigurationIssue | null = null;
  if (occurrence.status === "OPEN" && !active && occurrence.workOrders.length === 0) {
    configurationIssue = versionEligible && pin
      ? await diagnoseMissingWorkOrder(client, {
          planStatus: occurrence.plan.status,
          assetStatus: occurrence.plan.asset.status,
          version: pin,
        })
      : presentPmConfigurationIssue("WORK_ORDER_MISSING", "Work Order could not be generated.");
  }
  const repairPlace = placeIdOf(snapshot);
  const assetPlace = placeIdOf(occurrence.plan.asset);
  const place = locationFromSnapshot ? repairPlace : assetPlace;
  return withPmTimeline(
    {
      occurrenceId: occurrence.id,
      planId: occurrence.plan.id,
      planVersionId: occurrence.planVersionId,
      departmentId: occurrence.plan.departmentId,
      assetId: occurrence.plan.asset.id,
      unitId: place.unitId,
      spaceId: place.spaceId,
      planName: pinnedName || PINNED_CHECK_UNAVAILABLE,
      planStatus: occurrence.plan.status,
      assetName: occurrence.plan.asset.name,
      assetCode: occurrence.plan.asset.assetCode,
      assetStatus: occurrence.plan.asset.status,
      locationLabel: locationFromSnapshot ?? currentAssetLocation,
      locationIsPreview: !locationFromSnapshot,
      scheduledDate: parseCivilDate(occurrence.scheduledDate),
      occurrenceStatus: occurrence.status,
      generationLeadDays: versionEligible && pin ? pin.generationLeadDays : 0,
      facilityToday,
      categoryLabel: versionEligible && pin ? pin.maintenanceCategory?.label ?? null : null,
      priority: versionEligible && pin ? pin.priority : "MEDIUM",
      procedureLabel: versionEligible && pin ? procedureLabel(pin.procedureVersion) : null,
      versionDetailsEligible: versionEligible,
      planLinkEligible: Boolean(pinnedName),
      workOrders: toWorkOrders(occurrence.workOrders),
      skipReason: occurrence.skipReason,
      skippedAt: occurrence.skippedAt ? occurrence.skippedAt.toISOString() : null,
      skippedByLabel: occurrence.skippedByUser?.displayName ?? null,
      completedAt: occurrence.completedAt ? occurrence.completedAt.toISOString() : null,
      configurationIssue,
    },
    clock,
  );
}

/** Keep the governing place, then drop repairs whose room is outside the caller's rooms. */
function scopeReturnedHistory(
  row: PmRunRowInput,
  rooms: ReadonlySet<string>,
  clock: { now: Date; timeZone?: string | null },
): PmRunRowInput {
  const workOrders = row.workOrders.filter((order) => order.spaceId != null && rooms.has(order.spaceId));
  if (workOrders.length === row.workOrders.length) return row;
  return withPmTimeline({ ...row, workOrders }, { ...clock, mode: row.occurrenceId ? "operational" : "forecast" });
}

export async function loadPmRunBoard(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    now?: Date;
    client?: DbClient;
    spaceIdFilter?: ReadonlySet<string>;
  },
): Promise<{
  authority: PmPlanAuthorityDecision;
  facilityToday: CivilDate;
  departmentId: string;
  publishedPlanCount: number;
  grouped: ReturnType<typeof groupPmRunBoard>;
  counts: PmRunBoardCounts;
}> {
  const client = input.client ?? prisma;
  const authority = await resolvePmPlanAuthority(
    session,
    input.facilityId,
    input.departmentId,
    client,
  );
  const facility = await client.facility.findFirst({
    where: { id: input.facilityId },
    select: { timezone: true },
  });
  const now = input.now ?? new Date();
  const facilityToday = facilityCivilToday(facility?.timezone, now);
  const clock = { now, timeZone: facility?.timezone };
  const empty = groupPmRunBoard([]);

  if (!authority.canView) {
    return {
      authority,
      facilityToday,
      departmentId: input.departmentId,
      publishedPlanCount: 0,
      grouped: empty,
      counts: empty.counts,
    };
  }

  if (input.spaceIdFilter && input.spaceIdFilter.size === 0) {
    const publishedPlanCount = await client.preventiveMaintenancePlan.count({
      where: { facilityId: input.facilityId, departmentId: input.departmentId, status: "PUBLISHED" },
    });
    return {
      authority,
      facilityToday,
      departmentId: input.departmentId,
      publishedPlanCount,
      grouped: empty,
      counts: empty.counts,
    };
  }

  const roomIds = input.spaceIdFilter ? [...input.spaceIdFilter] : null;
  const plans = await client.preventiveMaintenancePlan.findMany({
    where: {
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      // A room read still loads the full work-order history so the governing snapshot
      // can stay in the old room after the asset moves. Returned orders are scoped later.
      ...(roomIds
        ? {
            OR: [
              { asset: { spaceId: { in: roomIds } } },
              { occurrences: { some: { workOrders: { some: { spaceId: { in: roomIds } } } } } },
            ],
          }
        : {}),
    },
    include: {
      asset: {
        select: {
          id: true,
          name: true,
          assetCode: true,
          status: true,
          unitId: true,
          spaceId: true,
          unit: { select: { id: true, name: true } },
          space: { select: { id: true, name: true } },
        },
      },
      versions: {
        where: { status: { in: ["PUBLISHED", "SUPERSEDED"] } },
        select: {
          id: true,
          status: true,
          effectiveDate: true,
          intervalMonths: true,
          anchorDate: true,
          generationLeadDays: true,
          name: true,
          priority: true,
          maintenanceCategory: { select: { label: true } },
          procedureVersion: {
            select: { version: true, title: true, article: { select: { title: true } } },
          },
        },
        orderBy: { version: "asc" },
      },
      occurrences: {
        include: occurrenceInclude,
        orderBy: { scheduledDate: "asc" },
      },
    },
  });

  const loadedPublished = plans.filter((row) => row.status === "PUBLISHED").length;
  const publishedPlanCount =
    roomIds && typeof client.preventiveMaintenancePlan.count === "function"
      ? await client.preventiveMaintenancePlan.count({
          where: { facilityId: input.facilityId, departmentId: input.departmentId, status: "PUBLISHED" },
        })
      : loadedPublished;
  const rows: PmRunRowInput[] = [];
  const through = addMonthsClamped(facilityToday, 12);

  for (const plan of plans) {
    for (const occurrence of plan.occurrences) {
      rows.push(await occurrenceToRow(client, occurrence, facilityToday, clock));
    }
    if (plan.status !== "PUBLISHED") continue;
    const have = new Set(plan.occurrences.map((row) => parseCivilDate(row.scheduledDate)));
    const projected = projectPmSchedule(
      plan.versions.map((row) => ({
        id: row.id,
        status: row.status,
        effectiveDate: row.effectiveDate,
        intervalMonths: row.intervalMonths,
        anchorDate: row.anchorDate,
      })),
      { fromInclusive: facilityToday, throughInclusive: through },
    );
    const currentLocation = formatAssetLocationLabel({
      unitName: plan.asset.unit.name,
      spaceName: plan.asset.space?.name ?? null,
    });
    for (const item of projected) {
      if (have.has(item.scheduledDate)) continue;
      if (parseCivilDate(item.scheduledDate) === facilityToday) continue;
      const version = plan.versions.find((row) => row.id === item.planVersionId);
      if (!version) continue;
      rows.push(
        withPmTimeline(
          {
            occurrenceId: null,
            planId: plan.id,
            planVersionId: version.id,
            departmentId: plan.departmentId,
            assetId: plan.asset.id,
            unitId: plan.asset.unitId,
            spaceId: plan.asset.spaceId,
            planName: version.name,
            planStatus: plan.status,
            assetName: plan.asset.name,
            assetCode: plan.asset.assetCode,
            assetStatus: plan.asset.status,
            locationLabel: currentLocation,
            locationIsPreview: true,
            scheduledDate: item.scheduledDate,
            occurrenceStatus: "PROJECTED",
            generationLeadDays: version.generationLeadDays,
            facilityToday,
            categoryLabel: version.maintenanceCategory?.label ?? null,
            priority: version.priority,
            procedureLabel: procedureLabel(version.procedureVersion),
            workOrders: [],
            skipReason: null,
            skippedAt: null,
            skippedByLabel: null,
            completedAt: null,
            configurationIssue: null,
          },
          { ...clock, mode: "forecast" },
        ),
      );
    }
  }

  const visible = input.spaceIdFilter
    ? rows
        .filter((row) => Boolean(row.spaceId && input.spaceIdFilter!.has(row.spaceId)))
        .map((row) => scopeReturnedHistory(row, input.spaceIdFilter!, clock))
    : rows;
  const grouped = groupPmRunBoard(visible);
  return {
    authority,
    facilityToday,
    departmentId: input.departmentId,
    publishedPlanCount,
    grouped,
    counts: grouped.counts,
  };
}

export async function loadPmOccurrenceDetail(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    occurrenceId: string;
    now?: Date;
    client?: DbClient;
  },
) {
  const client = input.client ?? prisma;
  const authority = await resolvePmPlanAuthority(
    session,
    input.facilityId,
    input.departmentId,
    client,
  );
  const facility = await client.facility.findFirst({
    where: { id: input.facilityId },
    select: { timezone: true },
  });
  const now = input.now ?? new Date();
  const facilityToday = facilityCivilToday(facility?.timezone, now);
  if (!authority.canView) {
    return {
      authority,
      facilityToday,
      row: null as PmRunRowInput | null,
      planHref: null as string | null,
      cadenceSummary: null as string | null,
      versionNumber: null as number | null,
    };
  }
  const occurrence = await client.preventiveMaintenanceOccurrence.findFirst({
    where: {
      id: input.occurrenceId,
      plan: { facilityId: input.facilityId, departmentId: input.departmentId },
    },
    include: occurrenceInclude,
  });
  if (!occurrence) return { authority, facilityToday, row: null as PmRunRowInput | null, planHref: null as string | null, cadenceSummary: null as string | null, versionNumber: null as number | null };

  const row = await occurrenceToRow(client, occurrence, facilityToday, { now, timeZone: facility?.timezone });
  const verified = Boolean(row.versionDetailsEligible && occurrence.planVersion);
  return {
    authority,
    facilityToday,
    row,
    planHref: row.planLinkEligible
      ? preventiveMaintenancePlanHref(input.departmentId, occurrence.plan.id)
      : null,
    cadenceSummary: verified ? formatCadenceSummary(occurrence.planVersion.intervalMonths) : null,
    versionNumber: verified ? occurrence.planVersion.version : null,
  };
}
