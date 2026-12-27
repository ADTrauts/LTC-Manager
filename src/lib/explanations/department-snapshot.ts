import { hasAtLeastRole } from "@/lib/access";
import type { FacilitySession } from "@/lib/auth";
import type { DepartmentAccess } from "@/lib/department-authority/access";
import { resolveDepartmentAccess } from "@/lib/department-authority/resolve";
import { isValidIanaTimezone } from "@/lib/operational-time/resolve-facility-timezone";
import { prisma } from "@/lib/prisma";

export type DepartmentSnapshot = {
  facilityId: string;
  departmentId: string;
  timezone: string;
  loadedAt: string;
};

type Access = Pick<DepartmentAccess, "departmentId" | "mode" | "isMember" | "isHead">;

/** Additional limit on explanations. Each caller must also check its own domain authority. */
export async function loadDepartmentSnapshot(
  session: FacilitySession,
  scope: { facilityId: string; departmentId: string; timezone: string | null; now: Date },
  readAccess: () => Promise<Access | null> = () => resolveDepartmentAccess(prisma, session, scope),
): Promise<DepartmentSnapshot | undefined> {
  const { facilityId, departmentId, timezone, now } = scope;
  if (session.scopeKind !== "facility" || session.accessKind != null ||
      session.authKind !== "user" || session.authMethod !== "PASSWORD" ||
      !hasAtLeastRole(session.role, "SUPERVISOR") || !facilityId || session.facilityId !== facilityId ||
      !departmentId || !timezone || !isValidIanaTimezone(timezone) || !Number.isFinite(now.getTime())) return;

  // MANAGE alone is insufficient when Department enforcement is disabled.
  const access = await readAccess().catch(() => null);
  if (access?.departmentId !== departmentId || access.mode !== "MANAGE" ||
      !(access.isMember || access.isHead)) return;
  const loadedAt = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(now);
  return { facilityId, departmentId, timezone, loadedAt };
}
