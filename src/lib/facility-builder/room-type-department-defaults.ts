/**
 * Facility Room Type → Department defaults.
 *
 * Authoring lives on FacilityRoomTypeDepartmentDefault.
 * Runtime fact store stays UnitSpaceResponsibility.
 * Per-room opt-out is UnitSpaceResponsibilityExclusion.
 *
 * Does not invent Logs, Coverage, Cycles, Teams, or permissions.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import { pruneTeamRoomsAfterResponsibilityRemoved } from "@/lib/department-teams";

type DbClient = PrismaClient | Prisma.TransactionClient;

export type TypeDefaultMaterializationPlan = {
  /** Department IDs to create on UnitSpaceResponsibility. */
  toCreate: string[];
  /** Department IDs to remove from UnitSpaceResponsibility (type-managed only). */
  toDelete: string[];
};

/**
 * Diff type-managed defaults against a room's current responsibility rows.
 *
 * - `managedDepartmentIds`: depts this sync may add/remove (oldDefaults ∪ newDefaults)
 * - `desiredDepartmentIds`: (newDefaults − exclusions) for this room
 * - Manual room assignments outside `managed` are never deleted
 */
export function planTypeDefaultMaterialization(input: {
  managedDepartmentIds: readonly string[];
  desiredDepartmentIds: readonly string[];
  existingDepartmentIds: readonly string[];
}): TypeDefaultMaterializationPlan {
  const managed = new Set(input.managedDepartmentIds);
  const desired = new Set(input.desiredDepartmentIds);
  const existing = new Set(input.existingDepartmentIds);

  const toCreate = [...desired].filter((id) => !existing.has(id));
  const toDelete = [...existing].filter((id) => managed.has(id) && !desired.has(id));
  return { toCreate, toDelete };
}

/** Desired type-owned departments for one room. */
export function desiredDepartmentsFromTypeDefaults(input: {
  defaultDepartmentIds: readonly string[];
  excludedDepartmentIds: readonly string[];
}): string[] {
  const excluded = new Set(input.excludedDepartmentIds);
  return [...new Set(input.defaultDepartmentIds)].filter((id) => !excluded.has(id));
}

/** When a room checkbox set changes, which type-default depts need exclusion rows. */
export function planResponsibilityExclusionsFromCheckboxSync(input: {
  typeDefaultDepartmentIds: readonly string[];
  previousSelectedDepartmentIds: readonly string[];
  nextSelectedDepartmentIds: readonly string[];
}): { exclusionsToAdd: string[]; exclusionsToClear: string[] } {
  const defaults = new Set(input.typeDefaultDepartmentIds);
  const previous = new Set(input.previousSelectedDepartmentIds);
  const next = new Set(input.nextSelectedDepartmentIds);

  const exclusionsToAdd: string[] = [];
  const exclusionsToClear: string[] = [];

  for (const departmentId of defaults) {
    const wasSelected = previous.has(departmentId);
    const isSelected = next.has(departmentId);
    if (wasSelected && !isSelected) exclusionsToAdd.push(departmentId);
    if (!wasSelected && isSelected) exclusionsToClear.push(departmentId);
  }

  return { exclusionsToAdd, exclusionsToClear };
}

export async function listRoomTypeDefaultDepartmentIds(
  facilityRoomTypeId: string,
  client: DbClient,
): Promise<string[]> {
  const rows = await client.facilityRoomTypeDepartmentDefault.findMany({
    where: { facilityRoomTypeId },
    select: { departmentId: true },
    orderBy: { departmentId: "asc" },
  });
  return rows.map((row) => row.departmentId);
}

async function loadSpaceExclusionDepartmentIds(
  spaceId: string,
  client: DbClient,
): Promise<string[]> {
  const rows = await client.unitSpaceResponsibilityExclusion.findMany({
    where: { spaceId },
    select: { departmentId: true },
  });
  return rows.map((row) => row.departmentId);
}

/**
 * Materialize type defaults onto one room. Preserves non-managed (manual) responsibilities.
 */
export async function applyRoomTypeDefaultsToSpace(
  input: {
    spaceId: string;
    /** Current type default department IDs (may be empty). */
    defaultDepartmentIds: readonly string[];
    /** Prior type defaults when the room type or default set changed. */
    previousDefaultDepartmentIds?: readonly string[];
    /** When true, drop all exclusions before applying (room type changed). */
    clearExclusions?: boolean;
  },
  client: DbClient,
): Promise<TypeDefaultMaterializationPlan> {
  if (input.clearExclusions) {
    await client.unitSpaceResponsibilityExclusion.deleteMany({
      where: { spaceId: input.spaceId },
    });
  }

  const excludedDepartmentIds = input.clearExclusions
    ? []
    : await loadSpaceExclusionDepartmentIds(input.spaceId, client);

  const existing = await client.unitSpaceResponsibility.findMany({
    where: { spaceId: input.spaceId },
    select: { id: true, departmentId: true },
  });

  const previous = input.previousDefaultDepartmentIds ?? input.defaultDepartmentIds;
  const managedDepartmentIds = [...new Set([...previous, ...input.defaultDepartmentIds])];
  const desiredDepartmentIds = desiredDepartmentsFromTypeDefaults({
    defaultDepartmentIds: input.defaultDepartmentIds,
    excludedDepartmentIds,
  });

  const plan = planTypeDefaultMaterialization({
    managedDepartmentIds,
    desiredDepartmentIds,
    existingDepartmentIds: existing.map((row) => row.departmentId),
  });

  if (plan.toDelete.length > 0) {
    const deleteIds = existing
      .filter((row) => plan.toDelete.includes(row.departmentId))
      .map((row) => row.id);
    await client.unitSpaceResponsibility.deleteMany({
      where: { id: { in: deleteIds } },
    });
    for (const departmentId of plan.toDelete) {
      await pruneTeamRoomsAfterResponsibilityRemoved(client, {
        spaceId: input.spaceId,
        departmentId,
      });
    }
  }

  for (const departmentId of plan.toCreate) {
    await client.unitSpaceResponsibility.create({
      data: {
        spaceId: input.spaceId,
        departmentId,
        capabilities: [],
      },
    });
  }

  // Drop exclusions for departments the type no longer defaults.
  const removedFromType = previous.filter((id) => !input.defaultDepartmentIds.includes(id));
  if (removedFromType.length > 0) {
    await client.unitSpaceResponsibilityExclusion.deleteMany({
      where: { spaceId: input.spaceId, departmentId: { in: removedFromType } },
    });
  }

  return plan;
}

/**
 * Replace the default department set for a Room Type and sync every room of that type.
 */
export async function replaceRoomTypeDepartmentDefaults(
  input: {
    facilityId: string;
    facilityRoomTypeId: string;
    departmentIds: readonly string[];
  },
  client: DbClient,
): Promise<{ roomCount: number; defaultCount: number }> {
  const roomType = await client.facilityRoomType.findFirst({
    where: { id: input.facilityRoomTypeId, facilityId: input.facilityId },
    select: { id: true },
  });
  if (!roomType) throw new Error("Room Type not found.");

  const desired = [...new Set(input.departmentIds)];
  if (desired.length > 0) {
    const departments = await client.department.findMany({
      where: { facilityId: input.facilityId, id: { in: desired }, isActive: true },
      select: { id: true },
    });
    if (departments.length !== desired.length) {
      throw new Error("One or more departments are not in this facility.");
    }
  }

  const previousDefaults = await listRoomTypeDefaultDepartmentIds(
    input.facilityRoomTypeId,
    client,
  );

  await client.facilityRoomTypeDepartmentDefault.deleteMany({
    where: {
      facilityRoomTypeId: input.facilityRoomTypeId,
      ...(desired.length > 0 ? { departmentId: { notIn: desired } } : {}),
    },
  });

  for (const departmentId of desired) {
    await client.facilityRoomTypeDepartmentDefault.upsert({
      where: {
        facilityRoomTypeId_departmentId: {
          facilityRoomTypeId: input.facilityRoomTypeId,
          departmentId,
        },
      },
      create: {
        facilityRoomTypeId: input.facilityRoomTypeId,
        departmentId,
      },
      update: {},
    });
  }

  const spaces = await client.unitSpace.findMany({
    where: { facilityId: input.facilityId, facilityRoomTypeId: input.facilityRoomTypeId },
    select: { id: true },
  });

  for (const space of spaces) {
    await applyRoomTypeDefaultsToSpace(
      {
        spaceId: space.id,
        defaultDepartmentIds: desired,
        previousDefaultDepartmentIds: previousDefaults,
      },
      client,
    );
  }

  return { roomCount: spaces.length, defaultCount: desired.length };
}

/**
 * Apply type defaults after a room is created or its Room Type changes.
 */
export async function syncSpaceAfterRoomTypeChange(
  input: {
    spaceId: string;
    facilityId: string;
    previousFacilityRoomTypeId: string | null;
    nextFacilityRoomTypeId: string | null;
  },
  client: DbClient,
): Promise<void> {
  if (input.previousFacilityRoomTypeId === input.nextFacilityRoomTypeId) {
    if (!input.nextFacilityRoomTypeId) return;
    const defaults = await listRoomTypeDefaultDepartmentIds(
      input.nextFacilityRoomTypeId,
      client,
    );
    if (defaults.length === 0) return;
    await applyRoomTypeDefaultsToSpace(
      { spaceId: input.spaceId, defaultDepartmentIds: defaults },
      client,
    );
    return;
  }

  const previousDefaults = input.previousFacilityRoomTypeId
    ? await listRoomTypeDefaultDepartmentIds(input.previousFacilityRoomTypeId, client)
    : [];
  const nextDefaults = input.nextFacilityRoomTypeId
    ? await listRoomTypeDefaultDepartmentIds(input.nextFacilityRoomTypeId, client)
    : [];

  await applyRoomTypeDefaultsToSpace(
    {
      spaceId: input.spaceId,
      defaultDepartmentIds: nextDefaults,
      previousDefaultDepartmentIds: previousDefaults,
      clearExclusions: true,
    },
    client,
  );
}

/**
 * After a room's department checkbox set is replaced, keep exclusions in sync
 * so type-default re-applies do not undo an explicit opt-out.
 */
export async function syncExclusionsAfterSpaceDepartmentCheckboxSet(
  input: {
    spaceId: string;
    facilityRoomTypeId: string | null;
    previousSelectedDepartmentIds: readonly string[];
    nextSelectedDepartmentIds: readonly string[];
  },
  client: DbClient,
): Promise<void> {
  if (!input.facilityRoomTypeId) return;

  const typeDefaults = await listRoomTypeDefaultDepartmentIds(
    input.facilityRoomTypeId,
    client,
  );
  if (typeDefaults.length === 0) return;

  const plan = planResponsibilityExclusionsFromCheckboxSync({
    typeDefaultDepartmentIds: typeDefaults,
    previousSelectedDepartmentIds: input.previousSelectedDepartmentIds,
    nextSelectedDepartmentIds: input.nextSelectedDepartmentIds,
  });

  for (const departmentId of plan.exclusionsToAdd) {
    await client.unitSpaceResponsibilityExclusion.upsert({
      where: {
        spaceId_departmentId: { spaceId: input.spaceId, departmentId },
      },
      create: { spaceId: input.spaceId, departmentId },
      update: {},
    });
  }

  if (plan.exclusionsToClear.length > 0) {
    await client.unitSpaceResponsibilityExclusion.deleteMany({
      where: {
        spaceId: input.spaceId,
        departmentId: { in: plan.exclusionsToClear },
      },
    });
  }
}
