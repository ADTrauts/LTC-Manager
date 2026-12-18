/**
 * Phase 10A Asset identity + operational status services.
 * Status changes are explicit only — Work Order completion never mutates Asset status here.
 */

import type {
  AssetCriticality,
  AssetStatus,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { randomBytes } from "node:crypto";

import type { FacilitySession } from "@/lib/auth";
import { sessionUserIdForFk } from "@/lib/auth";
import { applyMaintainerChoice, assertRepairCompanyMatchesMaintainer } from "@/lib/department-authority/asset-maintainers";
import { isContractedDepartmentAuthorityEnabled } from "@/lib/feature-flags";
import { departmentUsesCanonicalRecords } from "@/lib/canonical-logs/record-engine-store";
import { prisma } from "@/lib/prisma";
import { enqueueAssetStatusAttention, processAssetStatusAttention } from "./asset-status-attention";
import { listAttachmentsForAsset } from "@/lib/attachments";

import {
  requireAssetManage,
  requireAssetStatusChange,
  resolveAssetOperationsAuthority,
} from "./authority";
import { loadAssetTimeline } from "./history";
import {
  assetAvailableForProspectiveUseWhere,
  assetNotRetiredWhere,
} from "./ownership";
import {
  type ChangeAssetStatusInput,
  isAssetAvailableForProspectiveUse,
  normalizeAssetStatus,
  OPEN_ASSET_ISSUE_STATUSES,
  OPEN_WORK_ORDER_STATUSES,
  type AssetOperationalStatus,
} from "./types";

type DbClient = PrismaClient | Prisma.TransactionClient;

function cuidLike() {
  return `c${randomBytes(12).toString("hex")}`;
}

function toAssetStatus(status: AssetOperationalStatus): AssetStatus {
  return status as AssetStatus;
}

async function nextAssetCode(client: DbClient): Promise<string> {
  // Explicit imported codes can occupy future sequence values after migration.
  // Each reservation is atomic; skip occupied values without rewriting identity.
  for (let attempt = 0; attempt < 8; attempt++) {
    const rows = await client.$queryRaw<Array<{ value: bigint }>>`
      SELECT nextval('"AssetCodeSequence"') AS value
    `;
    const candidate = `A-${String(rows[0]!.value).padStart(5, "0")}`;
    if (!await client.asset.findUnique({ where: { assetCode: candidate }, select: { id: true } })) return candidate;
  }
  return `A-${cuidLike().slice(1, 9).toUpperCase()}`;
}

async function assertFacilityUnit(
  client: DbClient,
  unitId: string,
  facilityId: string,
) {
  const unit = await client.unit.findFirst({
    where: { id: unitId, facilityId },
    select: { id: true },
  });
  if (!unit) throw new Error("Unit not found.");
  return unit;
}

async function assertFacilityDepartment(
  client: DbClient,
  departmentId: string,
  facilityId: string,
) {
  const department = await client.department.findFirst({
    where: { id: departmentId, facilityId, isActive: true },
    select: { id: true },
  });
  if (!department) throw new Error("Department not found.");
  return department;
}

async function loadScopedAsset(
  client: DbClient,
  assetId: string,
  facilityId: string,
) {
  const asset = await client.asset.findFirst({
    where: { id: assetId, unit: { facilityId } },
  });
  if (!asset) throw new Error("Asset not found.");
  return asset;
}

/**
 * Reject foreign-facility or retired Assets for prospective template binding.
 */
export function assertAssetEligibleForProspectiveTemplateBinding(asset: {
  status: AssetStatus | string;
  facilityId?: string | null;
  unitFacilityId?: string | null;
  expectedFacilityId: string;
}) {
  const facilityId = asset.facilityId ?? asset.unitFacilityId ?? null;
  if (facilityId && facilityId !== asset.expectedFacilityId) {
    throw new Error("Cross-facility Asset template binding denied.");
  }
  if (normalizeAssetStatus(asset.status) === "RETIRED") {
    throw new Error("Retired Assets cannot be bound to new templates.");
  }
  if (!isAssetAvailableForProspectiveUse(asset.status)) {
    throw new Error(
      "Only Operational or Degraded Assets may be bound prospectively to templates.",
    );
  }
}

export type CreateAssetInput = {
  facilityId: string;
  departmentId: string;
  unitId: string;
  spaceId?: string | null;
  assetCode?: string | null;
  name: string;
  equipmentType: string;
  manufacturer?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  facilityAssetNumber?: string | null;
  description?: string | null;
  vendorId?: string | null;
  responsibleOrganizationId?: string | null;
  criticality?: AssetCriticality;
  notes?: string | null;
  procedureInstructions?: string | null;
  inServiceDate?: Date | null;
  warrantyExpiresAt?: Date | null;
  status?: AssetOperationalStatus;
};

export async function createAsset(
  session: FacilitySession,
  input: CreateAssetInput & { client?: DbClient },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
    client,
  );
  requireAssetManage(authority);

  await assertFacilityUnit(client, input.unitId, input.facilityId);
  await assertFacilityDepartment(client, input.departmentId, input.facilityId);

  if (input.spaceId) {
    const space = await client.unitSpace.findFirst({
      where: {
        id: input.spaceId,
        facilityId: input.facilityId,
        unitId: input.unitId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!space) throw new Error("Room not found for the selected location.");
  }

  if (input.vendorId) {
    const vendor = await client.vendor.findFirst({
      where: { id: input.vendorId, facilityId: input.facilityId },
      select: { id: true },
    });
    if (!vendor) throw new Error("Vendor not found.");
    await assertRepairCompanyMatchesMaintainer(client, {
      facilityId: input.facilityId,
      vendorId: input.vendorId,
      maintainerFacilityOrganizationId: input.responsibleOrganizationId ?? null,
    });
  }

  if (input.responsibleOrganizationId) {
    const org = await client.facilityOrganization.findFirst({
      where: {
        id: input.responsibleOrganizationId,
        facilityId: input.facilityId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!org) throw new Error("Responsible organization not found.");
  }

  const actorUserId = sessionUserIdForFk(session);
  const initialStatus = toAssetStatus(input.status ?? "OPERATIONAL");
  const assetCode = input.assetCode?.trim() || (await nextAssetCode(client));

  const created = await client.asset.create({
    data: {
      id: cuidLike(),
      assetCode,
      name: input.name.trim(),
      equipmentType: input.equipmentType.trim(),
      unitId: input.unitId,
      spaceId: input.spaceId ?? null,
      departmentId: input.departmentId,
      responsibleOrganizationId: input.responsibleOrganizationId ?? null,
      manufacturer: input.manufacturer?.trim() || null,
      model: input.model?.trim() || null,
      serialNumber: input.serialNumber?.trim() || null,
      facilityAssetNumber: input.facilityAssetNumber?.trim() || null,
      description: input.description?.trim() || null,
      vendorId: input.vendorId ?? null,
      status: initialStatus,
      criticality: input.criticality ?? "ROUTINE",
      notes: input.notes?.trim() || null,
      procedureInstructions: input.procedureInstructions?.trim() || null,
      inServiceDate: input.inServiceDate ?? null,
      warrantyExpiresAt: input.warrantyExpiresAt ?? null,
      createdByUserId: actorUserId,
      lastChangedByUserId: actorUserId,
      statusHistory: {
        create: {
          id: cuidLike(),
          fromStatus: null,
          toStatus: initialStatus,
          reason: "INITIAL",
          note: "Asset registered",
          changedByUserId: actorUserId,
        },
      },
    },
  });

  return created;
}

export type UpdateAssetIdentityInput = {
  facilityId: string;
  departmentId: string;
  assetId: string;
  name?: string;
  equipmentType?: string;
  spaceId?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  facilityAssetNumber?: string | null;
  description?: string | null;
  vendorId?: string | null;
  responsibleOrganizationId?: string | null;
  criticality?: AssetCriticality;
  notes?: string | null;
  procedureInstructions?: string | null;
  inServiceDate?: Date | null;
  warrantyExpiresAt?: Date | null;
  /** Relocate within the same facility only. */
  unitId?: string;
  departmentIdNext?: string | null;
};

export async function updateAssetIdentity(
  session: FacilitySession,
  input: UpdateAssetIdentityInput & { client?: DbClient },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
  );
  requireAssetManage(authority);

  const asset = await loadScopedAsset(client, input.assetId, input.facilityId);
  if (normalizeAssetStatus(asset.status) === "RETIRED") {
    throw new Error("Retired Assets cannot have identity updated. Preserve history.");
  }

  const nextUnitId = input.unitId ?? asset.unitId;
  const unitChanged = nextUnitId !== asset.unitId;
  if (unitChanged) {
    await assertFacilityUnit(client, nextUnitId, input.facilityId);
  }

  const nextDepartmentId =
    input.departmentIdNext !== undefined
      ? input.departmentIdNext
      : asset.departmentId;
  if (nextDepartmentId) {
    await assertFacilityDepartment(client, nextDepartmentId, input.facilityId);
  }

  /** When Unit changes, never silently keep a Room from the previous Unit. */
  let nextSpaceId: string | null | undefined = input.spaceId;
  if (unitChanged && input.spaceId === undefined) {
    nextSpaceId = null;
  }

  if (nextSpaceId) {
    const space = await client.unitSpace.findFirst({
      where: {
        id: nextSpaceId,
        facilityId: input.facilityId,
        unitId: nextUnitId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!space) throw new Error("Room not found for the selected location.");
  }

  if (input.vendorId) {
    const vendor = await client.vendor.findFirst({
      where: { id: input.vendorId, facilityId: input.facilityId },
      select: { id: true },
    });
    if (!vendor) throw new Error("Vendor not found.");
  }

  if (input.responsibleOrganizationId) {
    const org = await client.facilityOrganization.findFirst({
      where: {
        id: input.responsibleOrganizationId,
        facilityId: input.facilityId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!org) throw new Error("Responsible organization not found.");
  }

  const actorUserId = sessionUserIdForFk(session);
  const data: Prisma.AssetUpdateInput = {
    ...(actorUserId
      ? { lastChangedByUser: { connect: { id: actorUserId } } }
      : {}),
  };
  if (input.name !== undefined) data.name = input.name.trim();
  if (input.equipmentType !== undefined) data.equipmentType = input.equipmentType.trim();
  if (input.unitId !== undefined) data.unit = { connect: { id: input.unitId } };
  if (nextSpaceId !== undefined) {
    data.space = nextSpaceId
      ? { connect: { id: nextSpaceId } }
      : { disconnect: true };
  }
  if (input.departmentIdNext !== undefined) {
    data.department = input.departmentIdNext
      ? { connect: { id: input.departmentIdNext } }
      : { disconnect: true };
  }
  if (input.manufacturer !== undefined) {
    data.manufacturer = input.manufacturer?.trim() || null;
  }
  if (input.model !== undefined) data.model = input.model?.trim() || null;
  if (input.serialNumber !== undefined) {
    data.serialNumber = input.serialNumber?.trim() || null;
  }
  if (input.facilityAssetNumber !== undefined) {
    data.facilityAssetNumber = input.facilityAssetNumber?.trim() || null;
  }
  if (input.description !== undefined) {
    data.description = input.description?.trim() || null;
  }
  if (input.vendorId !== undefined) {
    data.vendor = input.vendorId
      ? { connect: { id: input.vendorId } }
      : { disconnect: true };
  }
  if (input.responsibleOrganizationId !== undefined) {
    let applyOrganization = true;
    if (isContractedDepartmentAuthorityEnabled()) {
      const choice = await applyMaintainerChoice(client, {
        session,
        facilityId: input.facilityId,
        assetId: asset.id,
        usingDepartmentId: nextDepartmentId,
        currentOrganizationId: asset.responsibleOrganizationId,
        proposedFacilityOrganizationId: input.responsibleOrganizationId,
      });
      applyOrganization = choice.apply;
    }
    if (applyOrganization) {
      data.responsibleOrganization = input.responsibleOrganizationId
        ? { connect: { id: input.responsibleOrganizationId } }
        : { disconnect: true };
    }
    if (input.vendorId) {
      await assertRepairCompanyMatchesMaintainer(client, {
        facilityId: input.facilityId,
        vendorId: input.vendorId,
        maintainerFacilityOrganizationId: applyOrganization
          ? input.responsibleOrganizationId
          : asset.responsibleOrganizationId,
      });
    }
  }
  if (input.vendorId && input.responsibleOrganizationId === undefined) {
    await assertRepairCompanyMatchesMaintainer(client, {
      facilityId: input.facilityId,
      vendorId: input.vendorId,
      maintainerFacilityOrganizationId: asset.responsibleOrganizationId,
    });
  }
  if (input.criticality !== undefined) data.criticality = input.criticality;
  if (input.notes !== undefined) data.notes = input.notes?.trim() || null;
  if (input.procedureInstructions !== undefined) {
    data.procedureInstructions = input.procedureInstructions?.trim() || null;
  }
  if (input.inServiceDate !== undefined) data.inServiceDate = input.inServiceDate;
  if (input.warrantyExpiresAt !== undefined) {
    data.warrantyExpiresAt = input.warrantyExpiresAt;
  }

  return client.asset.update({
    where: { id: asset.id },
    data,
  });
}

export async function changeAssetStatus(
  session: FacilitySession,
  input: ChangeAssetStatusInput & {
    facilityId: string;
    departmentId: string;
    client?: DbClient;
    now?: Date;
    allowWorkOrderCloseoutTechnician?: boolean;
  },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
  );
  if (!input.allowWorkOrderCloseoutTechnician) {
    requireAssetStatusChange(authority);
  }

  const asset = await loadScopedAsset(client, input.assetId, input.facilityId);
  const fromStatus = asset.status;
  const toStatus = toAssetStatus(input.toStatus);

  if (normalizeAssetStatus(fromStatus) === "RETIRED" && input.toStatus !== "RETIRED") {
    throw new Error("Retired Assets cannot return to service without a correction workflow.");
  }

  if (fromStatus === toStatus) {
    return { ...asset, attentionOutboxIds: [] as string[] };
  }

  const actorUserId = sessionUserIdForFk(session);
  const now = input.now ?? new Date();
  const historyId = cuidLike();
  const retired =
    input.toStatus === "RETIRED"
      ? {
          retiredAt: now,
          retiredReason: input.note?.trim() || "Retired",
        }
      : input.toStatus === "OPERATIONAL"
        ? { retiredAt: null, retiredReason: null }
        : {};

  const owns = typeof (client as PrismaClient).$transaction === "function";
  const write = async (tx: DbClient) => {
    const updated = await tx.asset.update({
      where: { id: asset.id },
      data: {
        status: toStatus,
        ...(actorUserId
          ? { lastChangedByUser: { connect: { id: actorUserId } } }
          : {}),
        ...retired,
        statusHistory: {
          create: {
            id: historyId,
            fromStatus,
            toStatus,
            reason: input.reason,
            note: input.note?.trim() || null,
            changedByUserId: actorUserId,
            sourceIssueId: input.sourceIssueId ?? null,
            sourceRepairId: input.sourceRepairId ?? null,
            changedAt: now,
          },
        },
      },
    });
    const attentionOutboxIds = await enqueueAssetStatusAttention(tx, {
      facilityId: input.facilityId,
      assetId: asset.id,
      historyId,
      fromStatus,
      toStatus,
      reason: input.reason,
      occurredAt: now,
    });
    return { ...updated, attentionOutboxIds };
  };

  if (!owns) return write(client);
  const written = await (client as PrismaClient).$transaction((tx) => write(tx));
  await processAssetStatusAttention(client as PrismaClient, written.attentionOutboxIds);
  return written;
}

/** Explicit return-to-service — never called automatically from Work Order complete. */
export async function returnAssetToService(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    assetId: string;
    note?: string | null;
    sourceIssueId?: string | null;
    sourceRepairId?: string | null;
    client?: DbClient;
    now?: Date;
  },
) {
  return changeAssetStatus(session, {
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    assetId: input.assetId,
    toStatus: "OPERATIONAL",
    reason: "RETURN_TO_SERVICE",
    note: input.note ?? "Returned to service",
    sourceIssueId: input.sourceIssueId,
    sourceRepairId: input.sourceRepairId,
    client: input.client,
    now: input.now,
  });
}

export async function retireAsset(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    assetId: string;
    reason?: string | null;
    client?: DbClient;
    now?: Date;
  },
) {
  return changeAssetStatus(session, {
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    assetId: input.assetId,
    toStatus: "RETIRED",
    reason: "RETIREMENT",
    note: input.reason ?? "Asset retired",
    client: input.client,
    now: input.now,
  });
}

export async function listAssetsForFacility(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    unitId?: string | null;
    includeRetired?: boolean;
    /** When true, only Operational/Degraded Assets suitable for template binding. */
    prospectiveTemplateBinding?: boolean;
  },
) {
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
  );
  if (!authority.canViewRuntime && !authority.canManageAssets) {
    throw new Error(authority.reason ?? "Asset list denied.");
  }

  const statusFilter: Prisma.AssetWhereInput = input.prospectiveTemplateBinding
    ? assetAvailableForProspectiveUseWhere()
    : input.includeRetired
      ? {}
      : assetNotRetiredWhere();

  const rows = await prisma.asset.findMany({
    where: {
      unit: { facilityId: input.facilityId },
      ...(input.departmentId
        ? {
            OR: [{ departmentId: input.departmentId }, { departmentId: null }],
          }
        : {}),
      ...(input.unitId ? { unitId: input.unitId } : {}),
      ...statusFilter,
    },
    orderBy: [{ assetCode: "asc" }],
    select: {
      id: true,
      assetCode: true,
      name: true,
      equipmentType: true,
      status: true,
      criticality: true,
      unitId: true,
      departmentId: true,
      spaceId: true,
      manufacturer: true,
      model: true,
      serialNumber: true,
      facilityAssetNumber: true,
      vendorId: true,
      unit: { select: { id: true, name: true, facilityId: true } },
    },
  });

  if (input.prospectiveTemplateBinding) {
    for (const row of rows) {
      assertAssetEligibleForProspectiveTemplateBinding({
        status: row.status,
        unitFacilityId: row.unit.facilityId,
        expectedFacilityId: input.facilityId,
      });
    }
  }

  return rows.map((row) => ({
    ...row,
    operationalStatus: normalizeAssetStatus(row.status),
    availableForProspectiveUse: isAssetAvailableForProspectiveUse(row.status),
  }));
}

export async function getAssetProfile(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    assetId: string;
    historyLimit?: number;
    evidenceLimit?: number;
  },
) {
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
  );
  if (!authority.canViewRuntime && !authority.canManageAssets) {
    throw new Error(authority.reason ?? "Asset profile denied.");
  }

  const asset = await prisma.asset.findFirst({
    where: { id: input.assetId, unit: { facilityId: input.facilityId } },
    include: {
      unit: { select: { id: true, name: true, facilityId: true } },
      space: { select: { id: true, name: true, spaceType: true } },
      department: { select: { id: true, name: true, key: true } },
      responsibleOrganization: {
        select: { id: true, name: true, isActive: true },
      },
      vendor: authority.canViewVendorDetails
        ? {
            select: {
              id: true,
              name: true,
              phone: true,
              email: true,
              contactName: true,
            },
          }
        : { select: { id: true, name: true } },
    },
  });
  if (!asset) throw new Error("Asset not found.");

  const evidenceLimit = input.evidenceLimit ?? 10;
  const historyLimit = input.historyLimit ?? 40;

  const canonicalRecords = await departmentUsesCanonicalRecords({
    facilityId: input.facilityId,
    departmentId: input.departmentId,
  });
  const [recentEvidence, openIssues, activeWorkOrders, history, photos] =
    await Promise.all([
      prisma.operationalEvidenceRecord.findMany({
        where: {
          assetId: asset.id,
          facilityId: input.facilityId,
        },
        orderBy: { occurredAt: "desc" },
        take: evidenceLimit,
        select: {
          id: true,
          templateName: true,
          status: true,
          outOfStandard: true,
          occurredAt: true,
          operationalDate: true,
          requirementKey: true,
        },
      }),
      prisma.assetIssue.findMany({
        where: {
          assetId: asset.id,
          facilityId: input.facilityId,
          status: { in: OPEN_ASSET_ISSUE_STATUSES },
        },
        orderBy: { reportedAt: "desc" },
        take: 25,
        select: {
          id: true,
          issueCode: true,
          summary: true,
          status: true,
          priority: true,
          operationalImpact: true,
          reportedAt: true,
          workOrders: {
            orderBy: { requestedAt: "asc" },
            take: 1,
            select: { id: true },
          },
        },
      }),
      prisma.repair.findMany({
        where: {
          assetId: asset.id,
          unit: { facilityId: input.facilityId },
          status: { in: OPEN_WORK_ORDER_STATUSES },
        },
        orderBy: { requestedAt: "desc" },
        take: 25,
        select: {
          id: true,
          repairCode: true,
          title: true,
          status: true,
          priority: true,
          returnToServiceReady: true,
          requestedAt: true,
          vendorId: true,
          issueId: true,
          issue: {
            select: { id: true, issueCode: true, summary: true },
          },
        },
      }),
      loadAssetTimeline(asset.id, { limit: historyLimit, viewer: session }),
      listAttachmentsForAsset(input.facilityId, asset.id),
    ]);

  const retired = normalizeAssetStatus(asset.status) === "RETIRED";
  const prospectiveTemplateBindingNote = canonicalRecords
    ? null
    : retired
    ? "Retired Assets cannot be bound to new templates. History is preserved."
    : !isAssetAvailableForProspectiveUse(asset.status)
      ? "Out-of-service Assets are not eligible for prospective template binding."
      : asset.unit.facilityId !== input.facilityId
        ? "Cross-facility Asset template binding denied."
        : null;

  return {
    identity: {
      id: asset.id,
      assetCode: asset.assetCode,
      name: asset.name,
      equipmentType: asset.equipmentType,
      manufacturer: asset.manufacturer,
      model: asset.model,
      serialNumber: asset.serialNumber,
      facilityAssetNumber: asset.facilityAssetNumber,
      description: asset.description,
      procedureInstructions: authority.canViewManagementNotes
        ? asset.procedureInstructions
        : null,
      notes: authority.canViewManagementNotes ? asset.notes : null,
      inServiceDate: asset.inServiceDate,
      warrantyExpiresAt: asset.warrantyExpiresAt,
      criticality: asset.criticality,
      unit: asset.unit,
      space: asset.space,
      department: asset.department,
      responsibleOrganization: asset.responsibleOrganization,
      vendor: asset.vendor,
    },
    status: {
      raw: asset.status,
      operational: normalizeAssetStatus(asset.status),
      retiredAt: asset.retiredAt,
      retiredReason: asset.retiredReason,
    },
    templates: [],
    recentEvidence,
    openIssues,
    activeWorkOrders: activeWorkOrders.map((wo) => ({
      ...wo,
      vendorId: authority.canViewVendorDetails ? wo.vendorId : null,
    })),
    history,
    photos,
    prospectiveTemplateBindingNote,
    availableForProspectiveUse: isAssetAvailableForProspectiveUse(asset.status),
  };
}
