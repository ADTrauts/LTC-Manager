"use server";

import { lockCalendarBoard, requireReviewedCalendarBoard } from "@/lib/calendar-activation/establishment";
import { revalidatePath } from "next/cache";
import {
  OperationalAssignmentSource,
} from "@prisma/client";
import { z } from "zod";

import { sessionUserIdForFk } from "@/lib/auth";
import { requireFacilitySession } from "@/lib/facility-context";
import { prisma } from "@/lib/prisma";
import {
  facilityLocalDateToServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";

import { loadFacilityHierarchy } from "@/lib/facility-builder/load-facility-hierarchy";
import {
  describeAssignmentReferenceRejection,
  resolveAssignmentReferences,
} from "@/lib/staffing/assignment-references";
import { getRoleDefinition, isRoleValidForDepartment } from "@/lib/scheduling/assignment-roles";
import {
  processNotificationOutboxAfterCommit,
} from "@/lib/notifications/live-publishers";
import {
  recordAssignmentEvent,
} from "@/lib/scheduling/operational-assignments/assignment-events";
import {
  requireAssignmentManage,
  resolveAssignmentAuthority,
} from "@/lib/scheduling/operational-assignments/assignment-authority";
import {
  ensureAssignmentPlan,
} from "@/lib/scheduling/operational-assignments/assignment-plan";
import {
  assertNoOverlappingActiveAssignments,
  lockEmployeeAssignmentDay,
} from "@/lib/scheduling/operational-assignments/enforce-overlap";
import {
  resolveAssignmentWindow,
} from "@/lib/scheduling/operational-assignments/responsibility-window";
import {
  assertNoLocationResponsibilityOverlaps,
  replaceAssignmentLocations,
  resolveAssignmentLocationWrites,
  requireAssignmentLocationScope,
} from "@/lib/scheduling/operational-assignments/location-scope";

import {
  resolveDepartmentRoomUnitSpaceIdsFromFloorSelection,
  resolveDepartmentRoomUnitSpaceIdsFromNeighborhoodSelection,
} from "@/lib/scheduling/operational-assignments/location-scope/department-room-selection";
import { requireAssignmentEligibility, recordAssignmentEligibilityOverride } from "@/lib/employee-operational-qualifications/assignment-eligibility";
import { loadCoverageSlotSnapshot } from "@/lib/scheduling/coverage-episodes/observe";
import { transitionAssignment } from "@/lib/scheduling/operational-assignments/lifecycle";
import { writeAssignmentChangeAttention } from "@/lib/scheduling/operational-assignments/assignment-change";
import { recordCoverageEpisodeTransitions } from "@/lib/scheduling/coverage-episodes/record";


function parseUnitSpaceIds(raw: string | undefined): string[] {
  if (!raw) return [];
  return [
    ...new Set(
      raw
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

const sourceValues = [
  OperationalAssignmentSource.MANUAL,
  OperationalAssignmentSource.TEMPLATE,
  OperationalAssignmentSource.COVERAGE,
  OperationalAssignmentSource.REASSIGNMENT,
  OperationalAssignmentSource.SCHEDULED_EMPLOYEE,
  OperationalAssignmentSource.UNSCHEDULED_COVERAGE,
  OperationalAssignmentSource.SUPERVISOR_OVERRIDE,
  OperationalAssignmentSource.CALL_OFF_REPLACEMENT,
  OperationalAssignmentSource.MANUAL_ADDITION,
] as const;

const createSchema = z.object({
  employeeId: z.string().min(1),
  departmentId: z.string().min(1),
  roleKey: z.string().min(1),
  serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  unitId: z.string().min(1).optional(),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  source: z.enum(sourceValues).optional(),
  eligibilityExceptionReason: z.string().max(500).optional(),
  notes: z.string().max(4000).optional(),
  changeReason: z.string().max(500).optional(),
  clientCommandId: z.string().max(120).optional(),
  replacementAssignmentId: z.string().min(1).optional(),
  /** Explicit UnitSpace ids. Empty requires a responsible Unit. */
  unitSpaceIds: z.string().optional(),
});

const editSchema = z.object({
  assignmentId: z.string().min(1),
  roleKey: z.string().min(1).optional(),
  unitId: z.string().optional(),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  eligibilityExceptionReason: z.string().max(500).optional(),
  notes: z.string().max(4000).optional(),
  changeReason: z.string().min(1).max(500).optional(),
  unitSpaceIds: z.string().optional(),
});

const lifecycleSchema = z.object({
  assignmentId: z.string().min(1),
  action: z.enum(["activate", "complete", "cancel", "reopen"]),
  expectedUpdatedAt: z.string().datetime().optional(),
  changeReason: z.string().max(500).optional(),
});

const planSchema = z.object({
  expectedPlanUpdatedAt: z.string().datetime(),
  departmentId: z.string().min(1),
  serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  acknowledgeCoverageGaps: z.enum(["true", "false"]).optional(),
  reopenReason: z.string().max(500).optional(),
});

function opt(v: FormDataEntryValue | null): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length === 0 ? undefined : t;
}

function revalidateAssignmentViews() {
  revalidatePath("/staffing/assignments");
  revalidatePath("/staffing");
  revalidatePath("/today");
  revalidatePath("/today/coverage");
  revalidatePath("/unit/[unitId]", "page");
  revalidatePath("/dashboard");
}

async function requireManageForDepartment(session: Awaited<ReturnType<typeof requireFacilitySession>>, departmentId: string) {
  const decision = await resolveAssignmentAuthority({
    session,
    departmentId,
    facilityId: session.facilityId,
  });
  requireAssignmentManage(decision);
  return decision;
}

export async function createAssignmentAction(formData: FormData) {
  const session = await requireFacilitySession();
  const parsed = createSchema.parse({
    employeeId: formData.get("employeeId"),
    departmentId: formData.get("departmentId"),
    roleKey: opt(formData.get("roleKey")),
    serviceDate: formData.get("serviceDate"),
    unitId: opt(formData.get("unitId")),
    startsAt: opt(formData.get("startsAt")),
    endsAt: opt(formData.get("endsAt")),
    source: opt(formData.get("source")) as OperationalAssignmentSource | undefined,
    eligibilityExceptionReason: opt(formData.get("eligibilityExceptionReason")),
    notes: opt(formData.get("notes")),
    changeReason: opt(formData.get("changeReason")),
    clientCommandId: opt(formData.get("clientCommandId")),
    replacementAssignmentId: opt(formData.get("replacementAssignmentId")),
    unitSpaceIds: opt(formData.get("unitSpaceIds")),
  });

  const authority = await requireManageForDepartment(session, parsed.departmentId);

  const source = parsed.source ?? OperationalAssignmentSource.MANUAL_ADDITION;
  if (
    (source === "UNSCHEDULED_COVERAGE" || source === "CALL_OFF_REPLACEMENT" || source === "SUPERVISOR_OVERRIDE") &&
    !parsed.changeReason &&
    !parsed.notes
  ) {
    throw new Error("Unscheduled coverage and overrides require a reason.");
  }

  const [employee, department, timezone] = await Promise.all([
    prisma.employee.findFirst({ where: { id: parsed.employeeId, facilityId: session.facilityId, status: "ACTIVE" }, select: { id: true } }),
    prisma.department.findFirst({ where: { id: parsed.departmentId, facilityId: session.facilityId, isActive: true }, select: { id: true, key: true } }),
    loadFacilityTimezone(prisma, session.facilityId),
  ]);
  if (!employee || !department) throw new Error("Active employee and Department are required.");
  const effectiveRoleKey = parsed.roleKey;
  const roleDef = getRoleDefinition(effectiveRoleKey);
  if (!roleDef || !isRoleValidForDepartment(effectiveRoleKey, department.key)) {
    throw new Error("Choose an operational role from this Department's registry.");
  }
  const roleLabel = roleDef.label;

  const references = await resolveAssignmentReferences(prisma, {
    facilityId: session.facilityId,
    departmentId: parsed.departmentId,
    serviceDateKey: parsed.serviceDate,
    unitId: parsed.unitId,
  });
  if (!references.ok) {
    throw new Error(describeAssignmentReferenceRejection(references.reason));
  }

  let unitSpaceIds = parseUnitSpaceIds(parsed.unitSpaceIds);
  let unitIdForScope: string | null = parsed.unitId ?? null;

  // EVS: if the manager selects a structural Floor / Neighborhood unit AND leaves Room/Space scope empty,
  // resolve that selection into actual Department-operating Rooms.
  if (department.key === "EVS" && unitSpaceIds.length === 0 && unitIdForScope) {
    const unitRow = await prisma.unit.findFirst({
      where: { id: unitIdForScope, facilityId: session.facilityId, isActive: true },
      select: { id: true, hierarchyRole: true },
    });

    if (unitRow?.hierarchyRole === "FLOOR") {
      const facilityHierarchy = await loadFacilityHierarchy(session.facilityId);
      const unitsTree = facilityHierarchy.units as unknown as Parameters<
        typeof resolveDepartmentRoomUnitSpaceIdsFromFloorSelection
      >[0]["units"];

      unitSpaceIds = resolveDepartmentRoomUnitSpaceIdsFromFloorSelection({
        departmentId: parsed.departmentId,
        units: unitsTree,
        floorUnitIds: [unitRow.id],
      });
      if (unitSpaceIds.length === 0) {
        throw new Error("Selected Floor has no Department-operating Rooms.");
      }
      // Scope is now explicit rooms/spaces — do not persist the Floor as a unit-wide scope id.
      unitIdForScope = null;
    } else if (unitRow?.hierarchyRole === "NEIGHBORHOOD") {
      const facilityHierarchy = await loadFacilityHierarchy(session.facilityId);
      const unitsTree = facilityHierarchy.units as unknown as Parameters<
        typeof resolveDepartmentRoomUnitSpaceIdsFromNeighborhoodSelection
      >[0]["units"];

      const resolved = resolveDepartmentRoomUnitSpaceIdsFromNeighborhoodSelection({
        departmentId: parsed.departmentId,
        units: unitsTree,
        neighborhoodUnitId: unitRow.id,
      });

      if (resolved.unitWideSemantics) {
        // Neighborhood is actionable but has no Rooms at all — preserve UNIT-scoped semantics.
        unitSpaceIds = [];
      } else {
        if (resolved.roomUnitSpaceIds.length === 0) {
          throw new Error("Selected Neighborhood has no Department-operating Rooms.");
        }
        unitSpaceIds = resolved.roomUnitSpaceIds;
        unitIdForScope = null;
      }
    }
  }

  const locationWrites = await resolveAssignmentLocationWrites(prisma, {
    facilityId: session.facilityId,
    departmentId: parsed.departmentId,
    unitId: unitIdForScope,
    unitSpaceIds,
  });

  await requireAssignmentLocationScope(prisma, { facilityId: session.facilityId, departmentId: parsed.departmentId,
    unitId: unitIdForScope, spaceIds: locationWrites.map(row => row.unitSpaceId) });

  const serviceDate = facilityLocalDateToServiceDate(parsed.serviceDate);
  const { startsAt, endsAt } = resolveAssignmentWindow(parsed.serviceDate, parsed.startsAt, parsed.endsAt, timezone);
  const actorUserId = sessionUserIdForFk(session);

  if (parsed.clientCommandId) {
    const existing = await prisma.operationalAssignment.findFirst({
      where: { facilityId: session.facilityId, clientCommandId: parsed.clientCommandId },
      select: { id: true },
    });
    if (existing) {
      revalidateAssignmentViews();
      return;
    }
  }

  const attentionOutboxIds: string[] = [];
  await prisma.$transaction(async (tx) => {
    const board = { facilityId: session.facilityId, departmentId: parsed.departmentId, serviceDateKey: parsed.serviceDate };
    await requireReviewedCalendarBoard(tx, board, formData.get("expectedCalendarDecision"));
    await lockEmployeeAssignmentDay(tx, parsed.employeeId, parsed.serviceDate);
    const eligibilityReason = await requireAssignmentEligibility(tx, { facilityId: session.facilityId,
      departmentId: parsed.departmentId, employeeId: parsed.employeeId, roleKey: effectiveRoleKey,
      canOverride: authority.canOverride, exceptionReason: parsed.eligibilityExceptionReason });
    const plan = await ensureAssignmentPlan(tx, {
      facilityId: session.facilityId,
      departmentId: parsed.departmentId,
      serviceDateKey: parsed.serviceDate,
      actorUserId,
    });
    if (plan.status === "CLOSED") throw new Error("Reopen the closed Assignment plan first.");
    const coverageBefore = await loadCoverageSlotSnapshot(tx, {
      facilityId: session.facilityId,
      departmentId: parsed.departmentId,
      serviceDateKey: parsed.serviceDate,
    });

    if (parsed.replacementAssignmentId) {
      const replaced = await transitionAssignment(tx, { session, assignmentId: parsed.replacementAssignmentId,
        action: "cancel", reason: parsed.changeReason ?? parsed.notes ?? "Replaced by reassignment",
        departmentId: parsed.departmentId, serviceDateKey: parsed.serviceDate, deferCoverageObservation: true });
      attentionOutboxIds.push(...replaced.outboxIds);
    }

    await assertNoOverlappingActiveAssignments(tx, {
      timezone,
      facilityId: session.facilityId,
      employeeId: parsed.employeeId,
      serviceDate,
      startsAt,
      endsAt,
    });

    if (department.key === "EVS" && (locationWrites.length > 0 || unitIdForScope)) {
      await assertNoLocationResponsibilityOverlaps(tx, {
        timezone,
        facilityId: session.facilityId,
        departmentId: parsed.departmentId,
        serviceDate,
        employeeId: parsed.employeeId,
        unitId: unitIdForScope,
        unitSpaceIds: locationWrites.map((l) => l.unitSpaceId),
        startsAt,
        endsAt,
      });
    }

    const created = await tx.operationalAssignment.create({
      data: {
        facilityId: session.facilityId,
        departmentId: parsed.departmentId,
        planId: plan.id,
        employeeId: parsed.employeeId,
        serviceDate,
        roleKey: effectiveRoleKey,
        roleLabel,
        unitId: unitIdForScope,
        startsAt,
        endsAt,
        source,
        notes: parsed.notes ?? null,
        changeReason: parsed.changeReason ?? null,
        clientCommandId: parsed.clientCommandId ?? null,
        createdByUserId: actorUserId,
        lastChangedByUserId: actorUserId,
        lastChangedAt: new Date(),
      },
    });

    if (locationWrites.length > 0) {
      await replaceAssignmentLocations(tx, created.id, locationWrites);
    }
    await recordAssignmentEligibilityOverride(tx, { facilityId: session.facilityId,
      departmentId: parsed.departmentId, employeeId: parsed.employeeId, roleKey: effectiveRoleKey,
      assignmentId: created.id, actorUserId, actorRole: session.role, authMethod: session.authMethod,
      reason: eligibilityReason });

    await tx.operationalAssignmentPlan.update({
      where: { id: plan.id },
      data: { lastChangedByUserId: actorUserId, lastChangedAt: new Date() },
    });

    const attention = await writeAssignmentChangeAttention(tx, {
      facilityId: session.facilityId,
      departmentId: parsed.departmentId,
      assignmentId: created.id,
      employeeId: parsed.employeeId,
      serviceDate,
      subjectLabel: roleLabel,
      unitId: unitIdForScope,
      spaceId: locationWrites.length === 1 ? locationWrites[0]?.unitSpaceId ?? null : null,
      coverageBefore,
      event: {
        assignmentId: created.id,
        facilityId: session.facilityId,
        departmentId: parsed.departmentId,
        employeeId: parsed.employeeId,
        unitId: unitIdForScope,
        serviceDate,
        eventType: "CREATED",
        actorUserId,
        actorRole: session.role,
        authMethod: session.authMethod,
        toStatus: "PLANNED",
        summary:
          locationWrites.length > 0
            ? `Assignment created: ${roleLabel} · ${locationWrites.length} Rooms/Spaces`
            : `Assignment created: ${roleLabel}`,
        reason: parsed.changeReason ?? null,
        newValuesJson: JSON.stringify({
          unitId: unitIdForScope,
          unitSpaceIds: locationWrites.map((l) => l.unitSpaceId),
          locationCount: locationWrites.length,
        }),
      },
    });
    attentionOutboxIds.push(attention.assignmentOutboxId, ...attention.coverageOutboxIds);
  });

  for (const outboxId of attentionOutboxIds) {
    await processNotificationOutboxAfterCommit(outboxId);
  }
  revalidateAssignmentViews();
}

export async function editAssignmentAction(formData: FormData) {
  const session = await requireFacilitySession();

  const parsed = editSchema.parse({
    assignmentId: formData.get("assignmentId"),
    roleKey: opt(formData.get("roleKey")),
    unitId: formData.has("unitId") ? String(formData.get("unitId") ?? "") : undefined,
    startsAt: opt(formData.get("startsAt")),
    endsAt: opt(formData.get("endsAt")),
    eligibilityExceptionReason: opt(formData.get("eligibilityExceptionReason")),
    notes: formData.has("notes") ? String(formData.get("notes") ?? "") : undefined,
    changeReason: opt(formData.get("changeReason")),
    unitSpaceIds: formData.has("unitSpaceIds") ? String(formData.get("unitSpaceIds") ?? "") : undefined,
  });

  const assignment = await prisma.operationalAssignment.findFirst({
    where: { id: parsed.assignmentId, facilityId: session.facilityId },
    select: {
      id: true,
      updatedAt: true,
      status: true,
      departmentId: true,
      serviceDate: true,
      unitId: true,
      employeeId: true,
      roleKey: true,
      roleLabel: true,
      startsAt: true,
      endsAt: true,
      plan: { select: { status: true } },
      department: { select: { key: true } },
      locations: { select: { unitSpaceId: true } },
    },
  });
  if (!assignment) throw new Error("Assignment not found.");
  const authority = await requireManageForDepartment(session, assignment.departmentId);

  if (assignment.status === "COMPLETED" || assignment.status === "CANCELLED") {
    throw new Error("Cannot edit a completed or cancelled assignment.");
  }
  if (
    assignment.plan &&
    (assignment.plan.status === "CONFIRMED" || assignment.plan.status === "CLOSED") &&
    !parsed.changeReason
  ) {
    throw new Error("Post-confirmation Assignment changes require a reason.");
  }

  const timezone = await loadFacilityTimezone(prisma, session.facilityId);
  const serviceDateKey = toServiceDateKey(assignment.serviceDate);
  const data: Record<string, unknown> = {};
  const prior = {
    unitId: assignment.unitId,
    startsAt: assignment.startsAt?.toISOString() ?? null,
    endsAt: assignment.endsAt?.toISOString() ?? null,
    unitSpaceIds: assignment.locations.map((l) => l.unitSpaceId),
  };

  if (parsed.roleKey) {
    if (!isRoleValidForDepartment(parsed.roleKey, assignment.department.key)) {
      throw new Error(`Role "${parsed.roleKey}" is not valid for this department.`);
    }
    data.roleKey = parsed.roleKey;
  }

  const nextUnitId = parsed.unitId !== undefined ? parsed.unitId || null : assignment.unitId;
  const references = await resolveAssignmentReferences(prisma, {
    facilityId: session.facilityId,
    departmentId: assignment.departmentId,
    serviceDateKey,
    unitId: nextUnitId,
  });
  if (!references.ok) {
    throw new Error(describeAssignmentReferenceRejection(references.reason));
  }

  if (parsed.unitId !== undefined) data.unitId = parsed.unitId || null;

  const { startsAt: nextStarts, endsAt: nextEnds } = resolveAssignmentWindow(
    serviceDateKey, parsed.startsAt, parsed.endsAt, timezone, assignment,
  );
  if (parsed.startsAt !== undefined) data.startsAt = nextStarts;
  if (parsed.endsAt !== undefined) data.endsAt = nextEnds;
  if (parsed.notes !== undefined) data.notes = parsed.notes || null;
  if (parsed.changeReason) data.changeReason = parsed.changeReason;

  let locationWrites: Awaited<ReturnType<typeof resolveAssignmentLocationWrites>> | null = null;
  if (parsed.unitSpaceIds !== undefined) {
    locationWrites = await resolveAssignmentLocationWrites(prisma, {
      facilityId: session.facilityId,
      departmentId: assignment.departmentId,
      unitId: nextUnitId,
      unitSpaceIds: parseUnitSpaceIds(parsed.unitSpaceIds),
    });
  }

  await requireAssignmentLocationScope(prisma, { facilityId: session.facilityId, departmentId: assignment.departmentId,
    unitId: nextUnitId, spaceIds: locationWrites?.map(row => row.unitSpaceId) ?? assignment.locations.map(row => row.unitSpaceId) });

  const actorUserId = sessionUserIdForFk(session);
  data.lastChangedByUserId = actorUserId;
  data.lastChangedAt = new Date();
  const subjectLabel =
    typeof data.roleKey === "string"
      ? getRoleDefinition(data.roleKey)?.label ?? assignment.roleLabel
      : assignment.roleLabel;

  let attentionOutboxIds: string[] = [];
  await prisma.$transaction(async (tx) => {
    await lockCalendarBoard(tx, { facilityId: session.facilityId, departmentId: assignment.departmentId, serviceDateKey });
    await lockEmployeeAssignmentDay(tx, assignment.employeeId, serviceDateKey);
    const current = await tx.operationalAssignment.findUnique({
      where: { id: assignment.id }, select: { updatedAt: true, plan: { select: { status: true } } },
    });
    if (!current || current.updatedAt.getTime() !== assignment.updatedAt.getTime() ||
      current.plan?.status !== assignment.plan?.status || current.plan?.status === "CLOSED") {
      throw new Error("Assignment changed. Refresh the board before editing.");
    }
    const coverageBefore = await loadCoverageSlotSnapshot(tx, {
      facilityId: session.facilityId,
      departmentId: assignment.departmentId,
      serviceDateKey,
    });
    await assertNoOverlappingActiveAssignments(tx, {
      timezone,
      facilityId: session.facilityId,
      employeeId: assignment.employeeId,
      serviceDate: assignment.serviceDate,
      startsAt: nextStarts,
      endsAt: nextEnds,
      excludeAssignmentId: assignment.id,
    });

    const spaceIdsForOverlap =
      locationWrites?.map((l) => l.unitSpaceId) ??
      assignment.locations.map((l) => l.unitSpaceId);
    if (assignment.department.key === "EVS" && (spaceIdsForOverlap.length > 0 || nextUnitId)) {
      await assertNoLocationResponsibilityOverlaps(tx, {
        timezone,
        facilityId: session.facilityId,
        departmentId: assignment.departmentId,
        serviceDate: assignment.serviceDate,
        employeeId: assignment.employeeId,
        unitId: nextUnitId,
        unitSpaceIds: spaceIdsForOverlap,
        startsAt: nextStarts,
        endsAt: nextEnds,
        excludeAssignmentId: assignment.id,
      });
    }

    const eligibilityRoleKey = parsed.roleKey ?? assignment.roleKey;
    const eligibilityReason = await requireAssignmentEligibility(tx, { facilityId: session.facilityId,
      departmentId: assignment.departmentId, employeeId: assignment.employeeId, roleKey: eligibilityRoleKey,
      canOverride: authority.canOverride, exceptionReason: parsed.eligibilityExceptionReason });
    await tx.operationalAssignment.update({ where: { id: assignment.id }, data });
    await recordAssignmentEligibilityOverride(tx, { facilityId: session.facilityId,
      departmentId: assignment.departmentId, employeeId: assignment.employeeId, roleKey: eligibilityRoleKey,
      assignmentId: assignment.id, actorUserId, actorRole: session.role, authMethod: session.authMethod,
      reason: eligibilityReason });
    if (locationWrites) {
      await replaceAssignmentLocations(tx, assignment.id, locationWrites);
    }
    const attention = await writeAssignmentChangeAttention(tx, {
      facilityId: session.facilityId,
      departmentId: assignment.departmentId,
      assignmentId: assignment.id,
      employeeId: assignment.employeeId,
      serviceDate: assignment.serviceDate,
      subjectLabel,
      unitId: (data.unitId as string | null | undefined) ?? assignment.unitId,
      spaceId: locationWrites?.length === 1 ? locationWrites[0]?.unitSpaceId ?? null : null,
      coverageBefore,
      event: {
        assignmentId: assignment.id,
        facilityId: session.facilityId,
        departmentId: assignment.departmentId,
        employeeId: assignment.employeeId,
        unitId: (data.unitId as string | null | undefined) ?? assignment.unitId,
        serviceDate: assignment.serviceDate,
        eventType: "UPDATED",
        actorUserId,
        actorRole: session.role,
        authMethod: session.authMethod,
        summary: `Assignment updated: ${Object.keys(data).filter((k) => k !== "roleLabel").join(", ")}`,
        reason: parsed.changeReason ?? null,
        priorValuesJson: JSON.stringify(prior),
        newValuesJson: JSON.stringify({
          unitId: data.unitId ?? assignment.unitId,
          startsAt: nextStarts?.toISOString() ?? null,
          endsAt: nextEnds?.toISOString() ?? null,
          unitSpaceIds: locationWrites?.map((l) => l.unitSpaceId) ?? prior.unitSpaceIds,
          locationCount: locationWrites?.length ?? prior.unitSpaceIds.length,
        }),
      },
    });
    attentionOutboxIds = [attention.assignmentOutboxId, ...attention.coverageOutboxIds];
  });

  for (const outboxId of attentionOutboxIds) {
    await processNotificationOutboxAfterCommit(outboxId);
  }
  revalidateAssignmentViews();
}

export async function assignmentLifecycleAction(formData: FormData) {
  const session = await requireFacilitySession();
  const parsed = lifecycleSchema.parse({
    assignmentId: formData.get("assignmentId"), action: formData.get("action"),
    changeReason: opt(formData.get("changeReason")), expectedUpdatedAt: opt(formData.get("expectedUpdatedAt")),
  });
  await transitionAssignment(prisma, { session, assignmentId: parsed.assignmentId, action: parsed.action,
    reason: parsed.changeReason, expectedUpdatedAt: parsed.expectedUpdatedAt });
  revalidateAssignmentViews();
}

export async function reassignAction(formData: FormData) {
  const session = await requireFacilitySession();
  const existingId = opt(formData.get("existingAssignmentId"));
  const mode = opt(formData.get("mode")) ?? "coverage";

  const parsed = createSchema.parse({
    employeeId: formData.get("employeeId"),
    departmentId: formData.get("departmentId"),
    roleKey: opt(formData.get("roleKey")),
    serviceDate: formData.get("serviceDate"),
    unitId: opt(formData.get("unitId")),
    startsAt: opt(formData.get("startsAt")),
    endsAt: opt(formData.get("endsAt")),
    eligibilityExceptionReason: opt(formData.get("eligibilityExceptionReason")),
    notes: opt(formData.get("notes")),
    changeReason: opt(formData.get("changeReason")) ?? opt(formData.get("notes")),
    unitSpaceIds: opt(formData.get("unitSpaceIds")),
  });

  await requireManageForDepartment(session, parsed.departmentId);
  if (!parsed.changeReason && !parsed.notes) {
    throw new Error("Coverage and reassignment require a reason.");
  }

  formData.set("source", mode === "reassignment" ? "REASSIGNMENT" : "CALL_OFF_REPLACEMENT");
  formData.set("changeReason", parsed.changeReason ?? parsed.notes ?? "Coverage");
  if (parsed.unitSpaceIds) formData.set("unitSpaceIds", parsed.unitSpaceIds);
  if (mode === "replace") {
    if (!existingId) throw new Error("Choose the Assignment to replace.");
    formData.set("replacementAssignmentId", existingId);
  }

  await createAssignmentAction(formData);
}

export async function confirmAssignmentPlanAction(formData: FormData) {
  const session = await requireFacilitySession();
  const parsed = planSchema.parse({
    expectedPlanUpdatedAt: formData.get("expectedPlanUpdatedAt"),
    departmentId: formData.get("departmentId"),
    serviceDate: formData.get("serviceDate"),
    acknowledgeCoverageGaps: opt(formData.get("acknowledgeCoverageGaps")),
  });
  await requireManageForDepartment(session, parsed.departmentId);

  const actorUserId = sessionUserIdForFk(session);
  const overlaps = await prisma.$transaction(async (tx) => {
    const board = { facilityId: session.facilityId, departmentId: parsed.departmentId, serviceDateKey: parsed.serviceDate };
    await requireReviewedCalendarBoard(tx, board, formData.get("expectedCalendarDecision"));
    const plan = await tx.operationalAssignmentPlan.findUnique({
      where: { facilityId_departmentId_serviceDate: { facilityId: session.facilityId,
        departmentId: parsed.departmentId, serviceDate: facilityLocalDateToServiceDate(parsed.serviceDate) } },
    });
    if (!plan || plan.updatedAt.toISOString() !== parsed.expectedPlanUpdatedAt ||
      (plan.status !== "DRAFT" && plan.status !== "REOPENED")) {
      throw new Error("The staffing decision changed. Reload and review Coverage before confirming.");
    }

    const active = await tx.operationalAssignment.findMany({
      where: {
        facilityId: session.facilityId,
        departmentId: parsed.departmentId,
        serviceDate: facilityLocalDateToServiceDate(parsed.serviceDate),
        status: { in: ["PLANNED", "ACTIVE"] },
      },
      select: { id: true, employeeId: true, startsAt: true, endsAt: true, roleLabel: true },
    });

    // Hard-block confirmation on overlaps.
    const byEmployee = new Map<string, typeof active>();
    for (const row of active) {
      const list = byEmployee.get(row.employeeId) ?? [];
      list.push(row);
      byEmployee.set(row.employeeId, list);
    }
    for (const [, list] of byEmployee) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i]!;
          const b = list[j]!;
          const aOpen = !a.startsAt || !a.endsAt;
          const bOpen = !b.startsAt || !b.endsAt;
          const overlap =
            aOpen || bOpen
              ? true
              : a.startsAt!.getTime() < b.endsAt!.getTime() && b.startsAt!.getTime() < a.endsAt!.getTime();
          if (overlap) {
            throw new Error(
              `Cannot confirm plan: overlapping Assignments "${a.roleLabel}" and "${b.roleLabel}".`,
            );
          }
        }
      }
    }

    const now = new Date();
    const priorStatus = plan.status;
    const coverageBefore = await loadCoverageSlotSnapshot(tx, {
      facilityId: session.facilityId,
      departmentId: parsed.departmentId,
      serviceDateKey: parsed.serviceDate,
    });
    await tx.operationalAssignmentPlan.update({
      where: { id: plan.id },
      data: {
        status: "CONFIRMED",
        confirmedByUserId: actorUserId,
        confirmedAt: now,
        lastChangedByUserId: actorUserId,
        lastChangedAt: now,
        coverageAcknowledgedAt:
          parsed.acknowledgeCoverageGaps === "true" ? now : plan.coverageAcknowledgedAt,
        coverageAcknowledgedByUserId:
          parsed.acknowledgeCoverageGaps === "true"
            ? actorUserId
            : plan.coverageAcknowledgedByUserId,
      },
    });

    const confirmed = await recordAssignmentEvent({
      planId: plan.id,
      facilityId: session.facilityId,
      departmentId: parsed.departmentId,
      serviceDate: facilityLocalDateToServiceDate(parsed.serviceDate),
      eventType: "PLAN_CONFIRMED",
      actorUserId,
      actorRole: session.role,
      authMethod: session.authMethod,
      fromStatus: priorStatus,
      toStatus: "CONFIRMED",
      summary: "Assignment plan confirmed",
      reason:
        parsed.acknowledgeCoverageGaps === "true"
          ? "Coverage risks acknowledged at confirmation"
          : null,
      client: tx,
    });
    const coverageOutboxIds = await recordCoverageEpisodeTransitions(tx, {
      facilityId: session.facilityId,
      departmentId: parsed.departmentId,
      serviceDateKey: parsed.serviceDate,
      before: coverageBefore,
      occurredAt: confirmed.createdAt,
      sourceType: "assignment_plan_event",
      sourceId: confirmed.id,
    });

    if (parsed.acknowledgeCoverageGaps === "true") {
      await recordAssignmentEvent({
        planId: plan.id,
        facilityId: session.facilityId,
        departmentId: parsed.departmentId,
        serviceDate: facilityLocalDateToServiceDate(parsed.serviceDate),
        eventType: "COVERAGE_ACKNOWLEDGED",
        actorUserId,
        actorRole: session.role,
        authMethod: session.authMethod,
        summary: "Coverage gaps acknowledged",
        client: tx,
      });
    }

    return coverageOutboxIds;
  });

  for (const outboxId of overlaps) {
    await processNotificationOutboxAfterCommit(outboxId);
  }
  revalidateAssignmentViews();
}

export async function reopenAssignmentPlanAction(formData: FormData) {
  const session = await requireFacilitySession();
  const parsed = planSchema.parse({
    expectedPlanUpdatedAt: formData.get("expectedPlanUpdatedAt"),
    departmentId: formData.get("departmentId"),
    serviceDate: formData.get("serviceDate"),
    reopenReason: opt(formData.get("reopenReason")),
  });
  if (!parsed.reopenReason) throw new Error("Reopening a confirmed plan requires a reason.");
  await requireManageForDepartment(session, parsed.departmentId);

  const actorUserId = sessionUserIdForFk(session);
  const serviceDate = facilityLocalDateToServiceDate(parsed.serviceDate);
  await prisma.$transaction(async (tx) => {
    const where = { facilityId: session.facilityId, departmentId: parsed.departmentId, serviceDate };
    await lockCalendarBoard(tx, { ...where, serviceDateKey: parsed.serviceDate });
    const plan = await tx.operationalAssignmentPlan.findUnique({
      where: { facilityId_departmentId_serviceDate: where },
    });
    if (!plan || plan.updatedAt.toISOString() !== parsed.expectedPlanUpdatedAt) {
      throw new Error("The staffing decision changed. Reload and review the plan before reopening.");
    }
    if (plan.status !== "CONFIRMED" && plan.status !== "CLOSED") {
      throw new Error("Only confirmed or closed plans can be reopened.");
    }
    const now = new Date();
    await tx.operationalAssignmentPlan.update({
      where: { id: plan.id },
      data: {
        status: "REOPENED",
        reopenedByUserId: actorUserId,
        reopenedAt: now,
        reopenReason: parsed.reopenReason,
        lastChangedByUserId: actorUserId,
        lastChangedAt: now,
      },
    });
    await recordAssignmentEvent({
      ...where, client: tx,
      planId: plan.id,
      eventType: "PLAN_REOPENED",
      actorUserId,
      actorRole: session.role,
      authMethod: session.authMethod,
      fromStatus: plan.status,
      toStatus: "REOPENED",
      summary: "Assignment plan reopened",
      reason: parsed.reopenReason,
    });
  });

  revalidateAssignmentViews();
}
