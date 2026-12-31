import { hasPlantDomainCapabilities } from "@/lib/department-admission";
import type { DepartmentAccess } from "@/lib/department-authority/access";

type Department = { id: string; name: string; key: string };
export type RoomChoice =
  | { kind: "closed" }
  | { kind: "setup"; departmentId: string }
  | { kind: "choose"; departments: { id: string; name: string }[] }
  | { kind: "open"; department: Department; readOnly: boolean };

/** The caller supplies only selectable, actionable departments for this exact room. */
export function chooseRoomDepartment(input: {
  candidates: readonly Department[];
  assignedIds: ReadonlySet<string>;
  access: ReadonlyMap<string, Pick<DepartmentAccess, "departmentId" | "mode">>;
  selectedId: string | null;
}): RoomChoice {
  const permitted = new Map<string, Department>();
  for (const department of input.candidates) {
    const grant = input.access.get(department.id);
    if (!grant || grant.departmentId !== department.id) continue;
    if (grant.mode === "MANAGE" || grant.mode === "VIEW") {
      permitted.set(department.id, department);
    }
  }

  // Plant may service a room via policy. Visibility alone never assigns its daily work.
  // An explicit sidebar selection can use that policy, but may never fall through to another team.
  if (!permitted.size) return { kind: "closed" };
  if (input.selectedId === null && input.assignedIds.size === 0) {
    // An assignment that disappeared after projection is not proof of setup access.
    const plant = [...permitted.values()].find((row) => hasPlantDomainCapabilities(row.key));
    return plant ? { kind: "setup", departmentId: plant.id } : { kind: "closed" };
  }
  const matches = [...permitted.values()].filter((department) =>
    input.selectedId !== null
      ? department.id === input.selectedId &&
        (input.assignedIds.has(department.id) || hasPlantDomainCapabilities(department.key))
      : input.assignedIds.has(department.id),
  );
  if (matches.length === 0) return { kind: "closed" };
  if (matches.length > 1) {
    const departments = matches.map(({ id, name }) => ({ id, name }));
    departments.sort((a, b) => a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
    return { kind: "choose", departments };
  }
  const department = matches[0];
  return { kind: "open", department, readOnly: input.access.get(department.id)?.mode !== "MANAGE" };
}

/** A facility-only PIN may have an initial unit, which is not a device binding. */
export function roomDeviceAllows(input: {
  facilityId: string;
  deviceFacilityId?: string;
  deviceUnitId?: string;
  activeUnitId?: string | null;
  requestedUnitId?: string;
}) {
  if (!input.facilityId || input.facilityId !== input.deviceFacilityId) return false;
  const lock = input.deviceUnitId?.trim();
  return !lock || (lock === input.activeUnitId && (!input.requestedUnitId || lock === input.requestedUnitId));
}
