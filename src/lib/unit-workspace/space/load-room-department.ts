import {
  resolveSelectableDepartmentsForSession,
  type ActiveDepartmentNavResolution,
} from "@/lib/active-department-context";
import type { FacilitySession } from "@/lib/auth";
import { resolveDepartmentAccessMap } from "@/lib/department-authority/resolve";
import { isFacilityAdministratorRole } from "@/lib/facility-admin";
import { adaptProjectionToLocationsView } from "@/lib/locations/adapt-projection";
import { collectActionableLandingSpaces } from "@/lib/locations/landing/collect-spaces";
import { resolveSessionProjection } from "@/lib/locations/load-projected-location";
import type { LocationsViewModel } from "@/lib/locations/types";
import { prisma } from "@/lib/prisma";
import type { RuntimeLocationSpaceRef } from "@/lib/runtime-location-state";

import { chooseRoomDepartment, type RoomChoice } from "./room-department";

type Room = { ref: RuntimeLocationSpaceRef; choice: RoomChoice };

/** Both room entry points use the same assignment and access rules. Batch by physical room. */
export async function loadRoomChoices(
  session: FacilitySession,
  view: LocationsViewModel,
  refs: readonly RuntimeLocationSpaceRef[],
) {
  const rooms = new Map<string, Room>();
  const { facilityId } = session;
  const all = view.lensMode === "FACILITY";
  if (!refs.length || !facilityId || view.facilityId !== facilityId || view.purpose !== "LOCATIONS" ||
      session.scopeKind !== "facility" || session.accessKind != null ||
      (all ? !isFacilityAdministratorRole(session.role) || session.authMethod !== "PASSWORD"
        : view.departmentSnapshots.length !== 1)) return rooms;

  const selectedId = all ? null : view.departmentSnapshots[0]!.departmentId;
  const keys = new Map(view.departmentSnapshots.map((d) => [d.departmentId, d.departmentKey]));
  const groups = new Map<string, RuntimeLocationSpaceRef[]>();
  for (const ref of refs) {
    if (!ref.unitId || !keys.has(ref.departmentId)) continue;
    const group = groups.get(ref.spaceId) ?? [];
    group.push(ref);
    groups.set(ref.spaceId, group);
  }
  if (!groups.size) return rooms;

  const [selectable, access, spaces] = await Promise.all([
    resolveSelectableDepartmentsForSession(session),
    resolveDepartmentAccessMap(prisma, session, {
      facilityId, departmentIds: [...new Set(refs.map((r) => r.departmentId))],
    }),
    prisma.unitSpace.findMany({
      where: {
        facilityId, id: { in: [...groups.keys()] }, isActive: true,
        unit: { facilityId, isActive: true },
      },
      select: {
        id: true, unitId: true,
        responsibilities: {
          where: { department: { facilityId, isActive: true } },
          select: { departmentId: true },
        },
      },
    }),
  ]);
  const names = new Map(selectable.map((row) => [row.id, row.name]));
  const byId = new Map(spaces.map((space) => [space.id, space]));
  for (const [id, group] of groups) {
    const space = byId.get(id);
    if (!space?.unitId) continue;
    const current = group.filter((r) => r.unitId === space.unitId);
    const candidates = current.flatMap(({ departmentId }) => {
      const key = keys.get(departmentId);
      const name = names.get(departmentId);
      return key && name ? [{ id: departmentId, name, key }] : [];
    });
    const choice = chooseRoomDepartment({
      selectedId, candidates, access,
      assignedIds: new Set(space.responsibilities.map((r) => r.departmentId)),
    });
    if (choice.kind === "closed") continue;
    // A shared card may use only an allowed row's label, never another team's operational facts.
    const allowedId = choice.kind === "open" ? choice.department.id
      : choice.kind === "choose" ? choice.departments[0]!.id : choice.departmentId;
    const ref = current.find((r) => r.departmentId === allowedId);
    if (ref) rooms.set(id, { ref, choice });
  }
  return rooms;
}

export async function loadRoomDepartment(
  session: FacilitySession,
  nav: ActiveDepartmentNavResolution,
  unitId: string,
  spaceId: string,
) {
  const closed = { kind: "closed" } as const;
  const { activeDepartmentId: selectedId, activeOperationalDepartmentKey: key } = nav;
  if (nav.showAllDepartmentNav ? selectedId !== null || !isFacilityAdministratorRole(session.role)
    : !selectedId || !key) return closed;

  const projection = await resolveSessionProjection(session, {
    purpose: "LOCATIONS",
    lensOverride: selectedId && key
      ? { mode: "DEPARTMENT", departmentId: selectedId, departmentKey: key }
      : { mode: "FACILITY" },
  });
  const unavailable = { kind: "unavailable" } as const;
  if (!projection.ok) return unavailable;
  const { snapshot } = projection.runtime;
  const snapshots = [snapshot, ...(snapshot.facilityOverview?.departmentSnapshots ?? [])];
  if (snapshots.some((row) => row.diagnostics.issues.some((issue) =>
    issue.severity === "ERROR" && (
      issue.code === "SOURCE_INVALID" || issue.code === "UNKNOWN_DEPARTMENT" ||
      issue.code === "INACTIVE_DEPARTMENT" || issue.code === "PROJECTION_INVARIANT" ||
      issue.code === "PERMISSION_DENIED" || issue.code === "PERMISSION_LEAKAGE"
    ),
  ))) return unavailable;
  const view = adaptProjectionToLocationsView(snapshot, {
    audience: session.authKind === "harbor_staff" ? "internal" : "customer",
  });
  if (view.lensMode !== (selectedId ? "DEPARTMENT" : "FACILITY") ||
      (selectedId && (view.departmentKey !== key ||
        view.departmentSnapshots[0]?.departmentId !== selectedId))) return closed;
  const refs = collectActionableLandingSpaces(view).refs
    .filter((ref) => ref.spaceId === spaceId && ref.unitId === unitId);
  const result = await loadRoomChoices(session, view, refs);
  return result.get(spaceId)?.choice ?? closed;
}
