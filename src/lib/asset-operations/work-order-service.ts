/**
 * Phase 10A Work Order services — Repair remains the Work Order SoT.
 * Completing a Work Order does not change Asset status or close an Asset Issue.
 * Work Order execution status is not copied onto OperationalRequest.status.
 */

import type {
  Prisma,
  RepairPriority,
  RepairStatus,
  RepairTrade,
  WorkOrderHoldReason,
  WorkOrderKind,
  WorkOrderResponseRequirement,
} from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { sessionUserIdForFk } from "@/lib/auth";
import { routeMaintainedWorkOrder } from "@/lib/department-authority/asset-maintainers";
import { isContractedDepartmentAuthorityEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";
import { requesterVisibleStatusLabel } from "@/lib/operational-requests/types";
import { suggestRepairDepartmentIds } from "@/lib/repair-routing";

import { requireWorkOrderManage, resolveAssetOperationsAuthority } from "./authority";
import { resolvePreferredRepairProviderForAsset } from "./responsibility";
import { isKnowledgeProcedureCategory } from "@/lib/knowledge/version-semantics";

import { ensureDefaultMaintenanceCategories } from "./maintenance-categories";
import { normalizeAssetStatus, OPEN_ASSET_ISSUE_STATUSES, OPEN_WORK_ORDER_STATUSES } from "./types";
import {
  appendRepairUpdate,
  loadWorkOrderScoped,
  newWorkOrderCuid,
  resolveWorkOrderActorAuthority,
  type DbClient,
} from "./work-order-access";
import { applyWorkOrderCloseoutCompletion } from "./work-order-closeout";
import {
  applyWorkOrderAssigneeChange,
  enqueueWorkOrderAssignmentEnded,
  recordInitialWorkOrderAssignment,
  runWorkOrderMutation,
} from "./work-order-assignment-attention";
import {
  recordCreatedResponseRequirement,
  recordWorkOrderResponseTerminal,
} from "./work-order-response";
import { syncWorkOrderDueAttention } from "./work-order-overdue-attention";
import { pmQueueOccurrenceSelect, presentPmWorkOrderContext } from "@/lib/preventive-maintenance/pm-context";
import {
  mapRepairTradeToCategoryKey,
  presentWorkOrder,
  resolveStoredHoldWrite,
} from "./work-order-semantics";

function cuidLike() {
  return newWorkOrderCuid();
}

const ALLOWED_WO_TRANSITIONS: Record<RepairStatus, RepairStatus[]> = {
  OPEN: ["ASSIGNED", "IN_PROGRESS", "WAITING_ON_VENDOR", "ON_HOLD", "CANCELLED"],
  ASSIGNED: ["IN_PROGRESS", "WAITING_ON_VENDOR", "ON_HOLD", "OPEN", "CANCELLED"],
  IN_PROGRESS: ["WAITING_ON_VENDOR", "ON_HOLD", "COMPLETED", "CANCELLED"],
  WAITING_ON_VENDOR: ["IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED"],
  ON_HOLD: ["OPEN", "ASSIGNED", "IN_PROGRESS", "WAITING_ON_VENDOR", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export async function nextRepairCode(client: DbClient): Promise<string> {
  const rows = await client.$queryRaw<Array<{ value: bigint }>>`
    SELECT nextval('"RepairCodeSequence"') AS value
  `;
  return `R-${String(rows[0]!.value).padStart(5, "0")}`;
}

function assertTransition(from: RepairStatus, to: RepairStatus) {
  const allowed = ALLOWED_WO_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new Error(`Invalid Work Order status transition ${from} → ${to}.`);
  }
}

export async function snapshotWorkOrderLocation(
  client: DbClient,
  input: {
    facilityId: string;
    assetId?: string | null;
    issueId?: string | null;
    unitId?: string | null;
    spaceId?: string | null;
    allowLocationOverride?: boolean;
  },
): Promise<{ assetId: string | null; unitId: string; spaceId: string | null }> {
  let asset: { id: string; unitId: string; spaceId: string | null; status: string } | null = null;
  if (input.assetId) {
    asset = await client.asset.findFirst({
      where: { id: input.assetId, unit: { facilityId: input.facilityId } },
      select: { id: true, unitId: true, spaceId: true, status: true },
    });
    if (!asset) throw new Error("Asset not found.");
    if (normalizeAssetStatus(asset.status) === "RETIRED") {
      throw new Error("Cannot open a Work Order against a retired Asset.");
    }
  }

  let issue: { id: string; unitId: string; spaceId: string | null; assetId: string | null } | null =
    null;
  if (input.issueId) {
    issue = await client.assetIssue.findFirst({
      where: { id: input.issueId, facilityId: input.facilityId },
      select: { id: true, unitId: true, spaceId: true, assetId: true },
    });
    if (!issue) throw new Error("Issue not found.");
  }

  const unitId = input.unitId?.trim() || issue?.unitId || asset?.unitId || null;
  if (!unitId) throw new Error("Work Order unit is required.");

  if (asset && unitId !== asset.unitId && !input.allowLocationOverride) {
    throw new Error("Work Order unit must match the Asset unit unless explicitly overridden.");
  }

  const unit = await client.unit.findFirst({
    where: { id: unitId, facilityId: input.facilityId },
    select: { id: true },
  });
  if (!unit) throw new Error("Unit not found.");

  const spaceId =
    input.spaceId !== undefined
      ? input.spaceId
      : (issue?.spaceId ?? asset?.spaceId ?? null);
  if (spaceId) {
    const space = await client.unitSpace.findFirst({
      where: {
        id: spaceId,
        facilityId: input.facilityId,
        OR: [{ unitId }, { unitId: null }],
      },
      select: { id: true },
    });
    if (!space) throw new Error("Space not found.");
  }

  return { assetId: asset?.id ?? issue?.assetId ?? null, unitId, spaceId };
}

async function assertPublishedProcedurePin(
  client: DbClient,
  input: { facilityId: string; procedureVersionId: string },
) {
  const version = await client.knowledgeArticleVersion.findFirst({
    where: { id: input.procedureVersionId },
    include: { article: { select: { facilityId: true, category: true } } },
  });
  if (!version) throw new Error("Procedure version not found.");
  if (version.article.facilityId !== input.facilityId) {
    throw new Error("Procedure version belongs to another facility.");
  }
  if (!isKnowledgeProcedureCategory(version.article.category)) {
    throw new Error("Work Orders may pin only Procedure (SOP) Knowledge versions.");
  }
  if (version.status !== "PUBLISHED") {
    throw new Error("Active Work Orders may pin only PUBLISHED Procedure versions.");
  }
}

async function resolveMaintenanceCategoryId(
  client: DbClient,
  input: {
    facilityId: string;
    maintenanceCategoryId?: string | null;
    categoryKey?: string | null;
    repairTrade?: RepairTrade;
  },
): Promise<string | null> {
  await ensureDefaultMaintenanceCategories(input.facilityId, client);
  if (input.maintenanceCategoryId) {
    const category = await client.maintenanceCategory.findFirst({
      where: { id: input.maintenanceCategoryId, facilityId: input.facilityId },
    });
    if (!category) throw new Error("Maintenance category not found.");
    if (category.archivedAt) throw new Error("Cannot assign an archived maintenance category.");
    return category.id;
  }
  const key = input.categoryKey ?? mapRepairTradeToCategoryKey(input.repairTrade ?? "GENERAL");
  const category = await client.maintenanceCategory.findFirst({
    where: { facilityId: input.facilityId, key, archivedAt: null },
  });
  return category?.id ?? null;
}

export type CreateWorkOrderDirectInput = {
  facilityId: string;
  departmentId: string;
  unitId?: string;
  spaceId?: string | null;
  assetId?: string | null;
  issueId?: string | null;
  title: string;
  description: string;
  priority?: RepairPriority;
  responseRequirement?: WorkOrderResponseRequirement;
  repairTrade?: RepairTrade;
  workOrderKind?: WorkOrderKind;
  vendorId?: string | null;
  responsibleDepartmentId?: string | null;
  assignedEmployeeId?: string | null;
  targetDate?: Date | null;
  dueAt?: Date | null;
  procedureVersionId?: string | null;
  maintenanceCategoryId?: string | null;
  categoryKey?: string | null;
  holdReason?: WorkOrderHoldReason | null;
  allowLocationOverride?: boolean;
};

/** Canonical create alias. Persistence remains Repair. */
export async function createWorkOrder(
  session: FacilitySession,
  input: CreateWorkOrderDirectInput & { client?: DbClient; now?: Date },
) {
  return createWorkOrderDirect(session, input);
}

export async function createWorkOrderDirect(
  session: FacilitySession,
  input: CreateWorkOrderDirectInput & { client?: DbClient; now?: Date },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
    client,
  );
  requireWorkOrderManage(authority);

  const location = await snapshotWorkOrderLocation(client, {
    facilityId: input.facilityId,
    assetId: input.assetId,
    issueId: input.issueId,
    unitId: input.unitId,
    spaceId: input.spaceId,
    allowLocationOverride: input.allowLocationOverride,
  });

  if (input.vendorId) {
    const vendor = await client.vendor.findFirst({
      where: { id: input.vendorId, facilityId: input.facilityId },
      select: { id: true },
    });
    if (!vendor) throw new Error("Vendor not found.");
  }

  if (input.assignedEmployeeId) {
    const employee = await client.employee.findFirst({
      where: { id: input.assignedEmployeeId, facilityId: input.facilityId },
      select: { id: true },
    });
    if (!employee) throw new Error("Employee not found.");
  }

  if (input.responsibleDepartmentId) {
    const dept = await client.department.findFirst({
      where: {
        id: input.responsibleDepartmentId,
        facilityId: input.facilityId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!dept) throw new Error("Responsible department not found.");
  }

  let linkedIssueId: string | null = null;
  if (input.issueId) {
    const issue = await client.assetIssue.findFirst({
      where: { id: input.issueId, facilityId: input.facilityId },
      select: { id: true },
    });
    if (!issue) throw new Error("Issue not found.");
    linkedIssueId = issue.id;
  }

  const repairTrade = input.repairTrade ?? "GENERAL";
  if (input.procedureVersionId) {
    await assertPublishedProcedurePin(client, {
      facilityId: input.facilityId,
      procedureVersionId: input.procedureVersionId,
    });
  }

  const maintenanceCategoryId = await resolveMaintenanceCategoryId(client, {
    facilityId: input.facilityId,
    maintenanceCategoryId: input.maintenanceCategoryId,
    categoryKey: input.categoryKey,
    repairTrade,
  });

  const routingClient =
    typeof (client as import("@prisma/client").PrismaClient).$transaction === "function"
      ? (client as import("@prisma/client").PrismaClient)
      : prisma;
  const suggested = await suggestRepairDepartmentIds(routingClient, {
    facilityId: input.facilityId,
    unitId: location.unitId,
    assetId: location.assetId,
    repairTrade,
    sessionPrimaryDepartmentId: session.primaryDepartmentId,
    forceRequestingDepartmentId: input.departmentId,
    explicitResponsibleDepartmentId: input.responsibleDepartmentId,
  });

  const actorUserId = sessionUserIdForFk(session);
  const now = input.now ?? new Date();
  const repairCode = await nextRepairCode(client);
  const initialStatus: RepairStatus = input.assignedEmployeeId ? "ASSIGNED" : "OPEN";
  const maintained =
    isContractedDepartmentAuthorityEnabled() && location.assetId
      ? await routeMaintainedWorkOrder(client, { facilityId: input.facilityId, assetId: location.assetId })
      : null;

  return runWorkOrderMutation(client, async (tx) => {
    const created = await tx.repair.create({
      data: {
        id: cuidLike(),
        repairCode,
        assetId: location.assetId,
        unitId: location.unitId,
        spaceId: location.spaceId,
        title: input.title.trim(),
        description: input.description.trim(),
        priority: input.priority ?? "MEDIUM",
        responseRequirement: input.responseRequirement ?? "STANDARD",
        status: initialStatus,
        workOrderKind: input.workOrderKind ?? "CORRECTIVE",
        repairTrade,
        requestingDepartmentId: suggested.requestingDepartmentId,
        responsibleDepartmentId:
          input.responsibleDepartmentId ?? maintained?.responsibleDepartmentId ?? suggested.responsibleDepartmentId,
        payerOrganizationId: maintained?.payerOrganizationId ?? null,
        assignedEmployeeId: input.assignedEmployeeId ?? null,
        vendorId: input.vendorId ?? null,
        targetDate: input.targetDate ?? null,
        dueAt: input.dueAt ?? null,
        requestedAt: now,
        reportedById: actorUserId,
        issueId: linkedIssueId,
        procedureVersionId: input.procedureVersionId ?? null,
        maintenanceCategoryId,
        holdReason: null,
        updates: {
          create: {
            id: cuidLike(),
            updateText: "Work Order created",
            statusAfterUpdate: initialStatus,
            updatedById: actorUserId,
          },
        },
      },
    });
    const responseOutboxIds = await recordCreatedResponseRequirement(tx, {
      repairId: created.id,
      responseRequirement: created.responseRequirement,
      changedByUserId: actorUserId,
      changedAt: now,
    });
    const attentionOutboxIds = [
      ...responseOutboxIds,
      ...(await recordInitialWorkOrderAssignment(tx, {
        repairId: created.id,
        actorUserId,
        occurredAt: now,
      })),
      ...(await syncWorkOrderDueAttention(tx, {
        repairId: created.id,
        before: { status: "OPEN", dueAt: null, assignedEmployeeId: null },
        after: {
          status: created.status,
          dueAt: created.dueAt,
          assignedEmployeeId: created.assignedEmployeeId,
        },
        historyEventId: null,
        occurredAt: now,
      })),
    ];
    return { value: created, attentionOutboxIds };
  });
}

export async function createWorkOrderFromIssue(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    issueId: string;
    title?: string | null;
    description?: string | null;
    priority?: RepairPriority;
    repairTrade?: RepairTrade;
    procedureVersionId?: string | null;
    maintenanceCategoryId?: string | null;
    categoryKey?: string | null;
    spaceId?: string | null;
    vendorId?: string | null;
    responsibleDepartmentId?: string | null;
    assignedEmployeeId?: string | null;
    targetDate?: Date | null;
    client?: DbClient;
    now?: Date;
  },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
    client,
  );
  requireWorkOrderManage(authority);

  const issue = await client.assetIssue.findFirst({
    where: {
      id: input.issueId,
      facilityId: input.facilityId,
      departmentId: input.departmentId,
    },
  });
  if (!issue) throw new Error("Issue not found.");
  if (!OPEN_ASSET_ISSUE_STATUSES.includes(issue.status) && issue.status !== "RESOLVED") {
    throw new Error("Cannot create a Work Order from a closed or cancelled Issue.");
  }

  let vendorId = input.vendorId ?? null;
  if (!vendorId && issue.assetId) {
    const asset = await client.asset.findFirst({
      where: { id: issue.assetId, unit: { facilityId: input.facilityId } },
      select: { vendorId: true },
    });
    vendorId = resolvePreferredRepairProviderForAsset({
      existingRepairVendorId: input.vendorId,
      assetPreferredVendorId: asset?.vendorId,
    });
  }

  const created = await createWorkOrderDirect(session, {
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    unitId: issue.unitId,
    spaceId: input.spaceId !== undefined ? input.spaceId : issue.spaceId,
    assetId: issue.assetId,
    issueId: issue.id,
    title: input.title?.trim() || issue.summary,
    description: input.description?.trim() || issue.description,
    priority: input.priority ?? issue.priority,
    repairTrade: input.repairTrade,
    procedureVersionId: input.procedureVersionId,
    maintenanceCategoryId: input.maintenanceCategoryId,
    categoryKey: input.categoryKey,
    vendorId,
    responsibleDepartmentId: input.responsibleDepartmentId,
    assignedEmployeeId: input.assignedEmployeeId,
    targetDate: input.targetDate,
    client,
    now: input.now,
  });

  const actorUserId = sessionUserIdForFk(session);
  await client.assetIssueUpdate.create({
    data: {
      id: cuidLike(),
      issueId: issue.id,
      updateText: `Work Order ${created.repairCode} linked`,
      statusAfterUpdate: issue.status,
      updatedByUserId: actorUserId,
    },
  });

  return created;
}

/**
 * Link an existing Work Order to an Issue. One Work Order → at most one Issue.
 * The link is Repair.issueId. AssetIssue.workOrderId is no longer written.
 */
export async function linkWorkOrderToIssue(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    issueId: string;
    client?: DbClient;
  },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
  );
  requireWorkOrderManage(authority);

  const issue = await client.assetIssue.findFirst({
    where: {
      id: input.issueId,
      facilityId: input.facilityId,
    },
  });
  if (!issue) throw new Error("Issue not found.");

  const repair = await loadWorkOrderScoped(client, input.repairId, input.facilityId);
  if (repair.issueId && repair.issueId !== issue.id) {
    throw new Error("Work Order is already linked to a different Issue.");
  }

  const updated = await client.repair.update({
    where: { id: repair.id },
    data: { issueId: issue.id },
  });

  const actorUserId = sessionUserIdForFk(session);
  await client.assetIssueUpdate.create({
    data: {
      id: cuidLike(),
      issueId: issue.id,
      updateText: `Work Order ${repair.repairCode} linked`,
      statusAfterUpdate: issue.status,
      updatedByUserId: actorUserId,
    },
  });

  return updated;
}

export async function updateWorkOrderStatus(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    toStatus: RepairStatus;
    holdReason?: WorkOrderHoldReason | null;
    comment?: string | null;
    client?: DbClient;
    now?: Date;
  },
) {
  const client = input.client ?? prisma;
  await resolveWorkOrderActorAuthority(session, input.facilityId, input.departmentId, {
    repairId: input.repairId,
    client,
  });

  return runWorkOrderMutation(client, async (tx) => {
    const repair = await loadWorkOrderScoped(tx, input.repairId, input.facilityId);
    assertTransition(repair.status, input.toStatus);
    const stored = resolveStoredHoldWrite(input.toStatus, input.holdReason);

    const actorUserId = sessionUserIdForFk(session);
    const now = input.now ?? new Date();
    const data: Prisma.RepairUpdateInput = {
      status: stored.status,
      holdReason: stored.holdReason,
    };
    if (stored.status === "IN_PROGRESS" && !repair.startedAt) {
      data.startedAt = now;
    }
    if (stored.status === "COMPLETED") {
      data.completedAt = now;
    }
    if (stored.status === "CANCELLED") {
      data.completedAt = repair.completedAt ?? now;
    }

    const updated = await tx.repair.update({
      where: { id: repair.id },
      data,
    });

    const responseOutboxIds =
      stored.status === "COMPLETED" || stored.status === "CANCELLED"
        ? await recordWorkOrderResponseTerminal(tx, {
            repairId: repair.id,
            responseRequirement: repair.responseRequirement,
            transition: stored.status === "COMPLETED" ? "COMPLETED" : "CANCELLED",
            changedByUserId: actorUserId,
            changedAt: now,
          })
        : [];

    const historyId = await appendRepairUpdate(tx, {
      repairId: repair.id,
      updateText: input.comment?.trim() || `Status changed to ${stored.status}`,
      statusAfterUpdate: stored.status,
      updatedById: actorUserId,
    });

    const attentionOutboxIds: string[] = [...responseOutboxIds];
    if (
      (stored.status === "COMPLETED" || stored.status === "CANCELLED") &&
      repair.assignedEmployeeId
    ) {
      attentionOutboxIds.push(
        await enqueueWorkOrderAssignmentEnded(tx, {
          repairId: repair.id,
          assignmentEventId: historyId,
          occurredAt: now,
          cause: stored.status === "COMPLETED" ? "completed" : "cancelled",
        }),
      );
    }
    attentionOutboxIds.push(
      ...(await syncWorkOrderDueAttention(tx, {
        repairId: repair.id,
        before: {
          status: repair.status,
          dueAt: repair.dueAt,
          assignedEmployeeId: repair.assignedEmployeeId,
        },
        after: {
          status: updated.status,
          dueAt: updated.dueAt,
          assignedEmployeeId: updated.assignedEmployeeId,
        },
        historyEventId: historyId,
        occurredAt: now,
      })),
    );
    return { value: updated, attentionOutboxIds };
  });
}

export async function assignVendor(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    vendorId: string | null;
    comment?: string | null;
    client?: DbClient;
  },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
  );
  requireWorkOrderManage(authority);
  if (!authority.canAssignVendor) {
    throw new Error(authority.reason ?? "Vendor assignment denied.");
  }

  const repair = await loadWorkOrderScoped(client, input.repairId, input.facilityId);

  if (input.vendorId) {
    const vendor = await client.vendor.findFirst({
      where: { id: input.vendorId, facilityId: input.facilityId },
      select: { id: true, name: true },
    });
    if (!vendor) throw new Error("Vendor not found.");
  }

  const actorUserId = sessionUserIdForFk(session);
  const updated = await client.repair.update({
    where: { id: repair.id },
    data: {
      vendorId: input.vendorId,
      ...(repair.status === "OPEN" && input.vendorId
        ? { status: "ON_HOLD" as RepairStatus, holdReason: "WAITING_FOR_VENDOR" as WorkOrderHoldReason }
        : {}),
    },
  });

  await appendRepairUpdate(client, {
    repairId: repair.id,
    updateText:
      input.comment?.trim() ||
      (input.vendorId ? "Vendor assigned" : "Vendor cleared"),
    statusAfterUpdate: updated.status,
    updatedById: actorUserId,
  });

  return updated;
}

/**
 * Changes the operational deadline. It does not change Work Order status.
 * `targetDate` stays the planning date.
 */
export async function recordWorkOrderDeadline(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    dueAt: Date | null;
    client?: DbClient;
    now?: Date;
  },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
    client,
  );
  requireWorkOrderManage(authority);
  const actorUserId = sessionUserIdForFk(session);
  const now = input.now ?? new Date();
  return runWorkOrderMutation(client, async (tx) => {
    const repair = await tx.repair.findFirst({
      where: { id: input.repairId, unit: { facilityId: input.facilityId } },
    });
    if (!repair) throw new Error("Work Order not found.");
    if (repair.status === "COMPLETED" || repair.status === "CANCELLED") {
      throw new Error("A completed or cancelled Work Order deadline cannot change.");
    }
    const updated = await tx.repair.update({
      where: { id: repair.id },
      data: { dueAt: input.dueAt },
    });
    const historyId = await appendRepairUpdate(tx, {
      repairId: repair.id,
      updateText: input.dueAt ? "Work Order deadline changed" : "Work Order deadline cleared",
      statusAfterUpdate: repair.status,
      updatedById: actorUserId,
    });
    const attentionOutboxIds = await syncWorkOrderDueAttention(tx, {
      repairId: repair.id,
      before: {
        status: repair.status,
        dueAt: repair.dueAt,
        assignedEmployeeId: repair.assignedEmployeeId,
      },
      after: {
        status: updated.status,
        dueAt: updated.dueAt,
        assignedEmployeeId: updated.assignedEmployeeId,
      },
      historyEventId: historyId,
      occurredAt: now,
    });
    return { value: updated, attentionOutboxIds };
  });
}

export async function assignResponsibleEmployee(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    assignedEmployeeId: string | null;
    responsibleDepartmentId?: string | null;
    comment?: string | null;
    client?: DbClient;
    now?: Date;
  },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
    client,
  );
  requireWorkOrderManage(authority);

  if (input.assignedEmployeeId) {
    const employee = await client.employee.findFirst({
      where: { id: input.assignedEmployeeId, facilityId: input.facilityId },
      select: { id: true },
    });
    if (!employee) throw new Error("Employee not found.");
  }

  if (input.responsibleDepartmentId) {
    const dept = await client.department.findFirst({
      where: {
        id: input.responsibleDepartmentId,
        facilityId: input.facilityId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!dept) throw new Error("Responsible department not found.");
  }

  const actorUserId = sessionUserIdForFk(session);
  const now = input.now ?? new Date();
  return runWorkOrderMutation(client, async (tx) => {
    const before = await tx.repair.findFirst({
      where: { id: input.repairId },
      select: { status: true, dueAt: true, assignedEmployeeId: true, responsibleDepartmentId: true },
    });
    const changed = await applyWorkOrderAssigneeChange(tx, {
      repairId: input.repairId,
      nextEmployeeId: input.assignedEmployeeId,
      actorUserId,
      occurredAt: now,
      comment: input.comment,
      responsibleDepartmentId: input.responsibleDepartmentId,
    });
    const dueIds = before
      ? await syncWorkOrderDueAttention(tx, {
          repairId: input.repairId,
          before,
          after: {
            status: changed.repair.status,
            dueAt: changed.repair.dueAt,
            assignedEmployeeId: changed.repair.assignedEmployeeId,
            responsibleDepartmentId: changed.repair.responsibleDepartmentId,
          },
          historyEventId: null,
          occurredAt: now,
        })
      : [];
    return { value: changed.repair, attentionOutboxIds: [...changed.outboxIds, ...dueIds] };
  });
}

/**
 * Completes the Work Order through the Phase 3D closeout gate.
 * Does NOT resolve Issue or Request. Asset condition changes only on explicit review.
 */
export async function completeWorkOrder(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    workPerformed?: string | null;
    resolution?: string | null;
    followUpRequired?: boolean;
    followUpNote?: string | null;
    comment?: string | null;
    assetConditionReview?: import("./work-order-closeout").RepairAssetConditionReviewChoice | null;
    requesterVisible?: boolean;
    client?: DbClient;
    now?: Date;
  },
) {
  return runWorkOrderMutation(input.client ?? prisma, async (client) => {
    const completed = await applyWorkOrderCloseoutCompletion(session, {
      ...input,
      client,
    });
    return {
      value: completed.repair,
      attentionOutboxIds: completed.attentionOutboxIds,
    };
  });
}

/**
 * Explicit Work Order create from an Operational Request (Phase 12A).
 * Never automatic. Completing the WO does not close the Request or mutate Asset status.
 */
export async function createWorkOrderFromOperationalRequest(
  session: FacilitySession,
  input: {
    facilityId: string;
    plantDepartmentId: string;
    requestId: string;
    title?: string | null;
    description?: string | null;
    priority?: RepairPriority;
    repairTrade?: RepairTrade;
    vendorId?: string | null;
    assignedEmployeeId?: string | null;
    targetDate?: Date | null;
    client?: DbClient;
    now?: Date;
  },
) {
  const client = input.client ?? prisma;
  const actor = await resolveWorkOrderActorAuthority(
    session,
    input.facilityId,
    input.plantDepartmentId,
    { client },
  );
  if (!actor.canManage) {
    throw new Error("Work Order creation denied.");
  }

  const request = await client.operationalRequest.findFirst({
    where: {
      id: input.requestId,
      facilityId: input.facilityId,
      responsibleDepartmentId: input.plantDepartmentId,
    },
  });
  if (!request) throw new Error("Operational Request not found.");
  if (request.workOrderId) {
    const existing = await client.repair.findFirst({
      where: { id: request.workOrderId },
    });
    if (existing) return existing;
  }
  if (
    request.status === "CLOSED" ||
    request.status === "CANCELLED"
  ) {
    throw new Error("Cannot create a Work Order from a closed or cancelled Request.");
  }

  if (input.vendorId) {
    const vendor = await client.vendor.findFirst({
      where: { id: input.vendorId, facilityId: input.facilityId },
      select: { id: true },
    });
    if (!vendor) throw new Error("Vendor not found.");
  }

  if (input.assignedEmployeeId) {
    const employee = await client.employee.findFirst({
      where: { id: input.assignedEmployeeId, facilityId: input.facilityId },
      select: { id: true },
    });
    if (!employee) throw new Error("Employee not found.");
  }

  const actorUserId = sessionUserIdForFk(session);
  const now = input.now ?? new Date();
  const repairCode = await nextRepairCode(client);
  const initialStatus: RepairStatus = input.assignedEmployeeId ? "ASSIGNED" : "OPEN";

  const location = await snapshotWorkOrderLocation(client, {
    facilityId: input.facilityId,
    assetId: request.assetId,
    unitId: request.unitId,
    spaceId: request.spaceId,
  });
  const requestTrade = input.repairTrade ?? "GENERAL";
  const requestCategoryId = await resolveMaintenanceCategoryId(client, {
    facilityId: input.facilityId,
    repairTrade: requestTrade,
  });

  return runWorkOrderMutation(client, async (tx) => {
    const created = await tx.repair.create({
      data: {
        id: cuidLike(),
        repairCode,
        assetId: location.assetId,
        unitId: location.unitId,
        spaceId: location.spaceId,
        title: input.title?.trim() || request.summary,
        description: input.description?.trim() || request.description,
        priority: input.priority ?? request.priority,
        responseRequirement: "STANDARD",
        status: initialStatus,
        workOrderKind: "CORRECTIVE",
        repairTrade: requestTrade,
        requestingDepartmentId: request.requestingDepartmentId,
        responsibleDepartmentId: request.responsibleDepartmentId,
        assignedEmployeeId: input.assignedEmployeeId ?? null,
        vendorId: input.vendorId ?? null,
        targetDate: input.targetDate ?? null,
        requestedAt: now,
        reportedById: actorUserId,
        maintenanceCategoryId: requestCategoryId,
        updates: {
          create: {
            id: cuidLike(),
            updateText: `Work Order created from request ${request.requestCode}`,
            statusAfterUpdate: initialStatus,
            updatedById: actorUserId,
            requesterVisible: false,
          },
        },
      },
    });

    const nextRequestStatus =
      request.status === "UNDER_REVIEW" ||
      request.status === "MONITORING" ||
      request.status === "REOPENED"
        ? request.status
        : "UNDER_REVIEW";

    await tx.operationalRequest.update({
      where: { id: request.id },
      data: {
        workOrderId: created.id,
        status: nextRequestStatus,
        requesterVisibleStatusSummary: requesterVisibleStatusLabel(nextRequestStatus),
      },
    });

    await tx.operationalRequestUpdate.create({
      data: {
        id: cuidLike(),
        requestId: request.id,
        updateText: `Work Order ${created.repairCode} linked`,
        statusAfterUpdate: nextRequestStatus,
        updatedByUserId: actorUserId,
        requesterVisible: true,
      },
    });

    const attentionOutboxIds = [
      ...(await recordInitialWorkOrderAssignment(tx, {
        repairId: created.id,
        actorUserId,
        occurredAt: now,
      })),
      ...(await syncWorkOrderDueAttention(tx, {
        repairId: created.id,
        before: { status: "OPEN", dueAt: null, assignedEmployeeId: null },
        after: {
          status: created.status,
          dueAt: created.dueAt,
          assignedEmployeeId: created.assignedEmployeeId,
        },
        historyEventId: null,
        occurredAt: now,
      })),
    ];
    return { value: created, attentionOutboxIds };
  });
}

/**
 * Technician / supervisor Work Order action path (Plant or Asset-ops department).
 * Completing does NOT change Asset status and does NOT auto-close Request / AssetIssue.
 */
export async function technicianUpdateWorkOrder(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    action:
      | "START"
      | "NOTE"
      | "HOLD"
      | "RESUME"
      | "WAITING_PARTS"
      | "WAITING_ON_VENDOR"
      | "COMPLETE"
      | "FOLLOW_UP";
    holdReason?: WorkOrderHoldReason | null;
    note?: string | null;
    requesterVisible?: boolean;
    workPerformed?: string | null;
    resolution?: string | null;
    assetConditionReview?: import("./work-order-closeout").RepairAssetConditionReviewChoice | null;
    followUpRequired?: boolean;
    followUpNote?: string | null;
    client?: DbClient;
    now?: Date;
  },
) {
  const client = input.client ?? prisma;
  await resolveWorkOrderActorAuthority(
    session,
    input.facilityId,
    input.departmentId,
    { repairId: input.repairId, client },
  );

  const repair = await loadWorkOrderScoped(client, input.repairId, input.facilityId);
  const actorUserId = sessionUserIdForFk(session);
  const now = input.now ?? new Date();
  const requesterVisible = input.requesterVisible === true;

  if (input.action === "NOTE") {
    if (!input.note?.trim()) throw new Error("Note text is required.");
    await appendRepairUpdate(client, {
      repairId: repair.id,
      updateText: input.note.trim(),
      statusAfterUpdate: repair.status,
      updatedById: actorUserId,
      requesterVisible,
    });
    return repair;
  }

  if (input.action === "FOLLOW_UP") {
    const updated = await client.repair.update({
      where: { id: repair.id },
      data: {
        followUpRequired: input.followUpRequired ?? true,
        followUpNote: input.followUpNote?.trim() || input.note?.trim() || repair.followUpNote,
      },
    });
    await appendRepairUpdate(client, {
      repairId: repair.id,
      updateText: input.note?.trim() || "Follow-up flagged",
      statusAfterUpdate: repair.status,
      updatedById: actorUserId,
      requesterVisible,
    });
    return updated;
  }

  let requestedStatus: RepairStatus;
  if (input.action === "START" || input.action === "RESUME") requestedStatus = "IN_PROGRESS";
  else if (input.action === "HOLD") requestedStatus = "ON_HOLD";
  else if (input.action === "WAITING_PARTS") requestedStatus = "ON_HOLD";
  else if (input.action === "WAITING_ON_VENDOR") requestedStatus = "WAITING_ON_VENDOR";
  else if (input.action === "COMPLETE") requestedStatus = "COMPLETED";
  else throw new Error("Unsupported Work Order action.");
  const storedHold = resolveStoredHoldWrite(requestedStatus, input.holdReason);
  const toStatus = storedHold.status;

  if (input.action === "COMPLETE") {
    return completeWorkOrder(session, {
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      repairId: input.repairId,
      workPerformed: input.workPerformed,
      resolution: input.resolution,
      followUpRequired: input.followUpRequired,
      followUpNote: input.followUpNote,
      comment: input.note,
      assetConditionReview: input.assetConditionReview,
      requesterVisible,
      client: input.client,
      now: input.now,
    });
  }

  assertTransition(repair.status, toStatus);
  const data: Prisma.RepairUpdateInput = {
    status: toStatus,
    holdReason: storedHold.holdReason,
  };
  if (toStatus === "IN_PROGRESS" && !repair.startedAt) {
    data.startedAt = now;
  }

  const updated = await client.repair.update({
    where: { id: repair.id },
    data,
  });

  await appendRepairUpdate(client, {
    repairId: repair.id,
    updateText: input.note?.trim() || `Status changed to ${toStatus}`,
    statusAfterUpdate: toStatus,
    updatedById: actorUserId,
    requesterVisible,
  });

  // Request authority stays intake/outcome. Linked Repair progress is projected, not stored.
  return updated;
}

/** Flag only — does not mutate Asset status. */
export async function markReturnToServiceReady(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    ready?: boolean;
    comment?: string | null;
    client?: DbClient;
  },
) {
  const client = input.client ?? prisma;
  const authority = await resolveAssetOperationsAuthority(
    session,
    input.facilityId,
    input.departmentId,
  );
  requireWorkOrderManage(authority);

  const repair = await loadWorkOrderScoped(client, input.repairId, input.facilityId);
  const ready = input.ready !== false;
  const actorUserId = sessionUserIdForFk(session);

  const updated = await client.repair.update({
    where: { id: repair.id },
    data: { returnToServiceReady: ready },
  });

  await appendRepairUpdate(client, {
    repairId: repair.id,
    updateText:
      input.comment?.trim() ||
      (ready
        ? "Marked return-to-service ready (Asset status unchanged)"
        : "Cleared return-to-service ready flag"),
    statusAfterUpdate: repair.status,
    updatedById: actorUserId,
  });

  return updated;
}

/** Return only the same verified PM title as the source line, without the internal version fields. */
function workOrderReadFields<T extends { pmOccurrence: { id: string; scheduledDate: Date } | null }>(
  repair: T,
  preventive: ReturnType<typeof presentPmWorkOrderContext>,
) {
  const { pmOccurrence, ...fields } = repair;
  return {
    ...fields,
    pmOccurrence: pmOccurrence && preventive
      ? { id: pmOccurrence.id, scheduledDate: pmOccurrence.scheduledDate, planVersion: { name: preventive.planName } }
      : null,
  };
}

export async function loadWorkOrder(
  session: FacilitySession,
  input: { facilityId: string; departmentId: string; repairId: string; client?: DbClient },
) {
  const client = input.client ?? prisma;
  await resolveWorkOrderActorAuthority(session, input.facilityId, input.departmentId, {
    repairId: input.repairId,
  });
  const repair = await client.repair.findFirst({
    where: { id: input.repairId, unit: { facilityId: input.facilityId } },
    include: {
      maintenanceCategory: true,
      procedureVersion: { select: { id: true, version: true, title: true, status: true } },
      vendor: true,
      assignedEmployee: { select: { id: true, firstName: true, lastName: true } },
      pmOccurrence: { select: pmQueueOccurrenceSelect },
    },
  });
  if (!repair) throw new Error("Work Order not found.");
  const preventive = presentPmWorkOrderContext(repair);
  return {
    workOrder: workOrderReadFields(repair, preventive),
    presentation: presentWorkOrder(repair),
    preventive,
  };
}

export const WORK_ORDER_QUEUE_DETAIL_LIMIT = 80;

export function workOrderQueueWhere(input: {
  facilityId: string;
  departmentId: string;
  spaceIdFilter?: ReadonlySet<string>;
}) {
  return {
    unit: { facilityId: input.facilityId },
    ...(input.spaceIdFilter ? { spaceId: { in: [...input.spaceIdFilter] } } : {}),
    OR: [
      { responsibleDepartmentId: input.departmentId },
      { requestingDepartmentId: input.departmentId },
    ],
    status: { in: [...OPEN_WORK_ORDER_STATUSES] },
  };
}

/** Open repairs this department owns. A request it only placed is not part of the count. */
export function ownedOpenWorkOrderWhere(input: {
  facilityId: string;
  departmentId: string;
  spaceIdFilter?: ReadonlySet<string>;
}) {
  return {
    unit: { facilityId: input.facilityId },
    ...(input.spaceIdFilter ? { spaceId: { in: [...input.spaceIdFilter] } } : {}),
    responsibleDepartmentId: input.departmentId,
    status: { in: [...OPEN_WORK_ORDER_STATUSES] },
  };
}

/**
 * Open repairs only, counted separately from the bounded detail page.
 * Newer closed repairs cannot push an older open repair out of the count.
 */
export async function queryWorkOrderQueue(
  client: DbClient,
  input: { facilityId: string; departmentId: string; take?: number; spaceIdFilter?: ReadonlySet<string> },
) {
  const where = workOrderQueueWhere(input);
  const ownedWhere = ownedOpenWorkOrderWhere(input);
  const take = input.take ?? WORK_ORDER_QUEUE_DETAIL_LIMIT;
  const [ownedOpenCount, queueCount, rows] = await Promise.all([
    client.repair.count({ where: ownedWhere }),
    client.repair.count({ where }),
    client.repair.findMany({
      where,
      include: {
        maintenanceCategory: true,
        pmOccurrence: { select: pmQueueOccurrenceSelect },
      },
      orderBy: [{ dueAt: "asc" }, { requestedAt: "asc" }],
      take,
    }),
  ]);
  const ownedOnPage = rows.filter((row) => row.responsibleDepartmentId === input.departmentId).length;
  return {
    openCount: ownedOpenCount,
    rows,
    detailIncomplete: ownedOpenCount > ownedOnPage || queueCount > rows.length,
  };
}

export async function listWorkOrders(
  session: FacilitySession,
  input: { facilityId: string; departmentId: string; take?: number; client?: DbClient; spaceIdFilter?: ReadonlySet<string> },
) {
  const client = input.client ?? prisma;
  await resolveWorkOrderActorAuthority(session, input.facilityId, input.departmentId, { purpose: "read" });
  const queue = await queryWorkOrderQueue(client, input);
  const listed = queue.rows.map((workOrder) => {
    const preventive = presentPmWorkOrderContext(workOrder);
    return {
      workOrder: workOrderReadFields(workOrder, preventive),
      presentation: presentWorkOrder(workOrder),
      preventive,
    };
  });
  return Object.assign(listed, { openCount: queue.openCount, detailIncomplete: queue.detailIncomplete });
}

export async function holdWorkOrder(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    holdReason: WorkOrderHoldReason;
    comment?: string | null;
    client?: DbClient;
    now?: Date;
  },
) {
  return updateWorkOrderStatus(session, {
    ...input,
    toStatus: "ON_HOLD",
  });
}

export async function linkEvidenceToWorkOrder(
  session: FacilitySession,
  input: {
    facilityId: string;
    departmentId: string;
    repairId: string;
    evidenceRecordId: string;
    note?: string | null;
    client?: DbClient;
  },
) {
  const client = input.client ?? prisma;
  await resolveWorkOrderActorAuthority(session, input.facilityId, input.departmentId, {
    repairId: input.repairId,
  });
  const repair = await loadWorkOrderScoped(client, input.repairId, input.facilityId);
  const evidence = await client.operationalEvidenceRecord.findFirst({
    where: { id: input.evidenceRecordId, facilityId: input.facilityId },
    select: { id: true },
  });
  if (!evidence) throw new Error("Evidence record not found.");
  const existing = await client.repairEvidenceLink.findFirst({
    where: { repairId: repair.id, evidenceRecordId: evidence.id },
  });
  if (existing) return existing;
  return client.repairEvidenceLink.create({
    data: {
      id: cuidLike(),
      repairId: repair.id,
      evidenceRecordId: evidence.id,
      linkedByUserId: sessionUserIdForFk(session),
      note: input.note?.trim() || null,
    },
  });
}
