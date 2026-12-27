import type { FacilitySession } from "@/lib/auth";
import { loadDepartmentSnapshot } from "@/lib/explanations/department-snapshot";
import { isOpenWorkOrderStatus } from "./work-order-due-state";

export type CloseoutSnapshot = {
  repairId: string;
  departmentId: string;
  status: string;
  loadedAt: string;
};

/** The fallback Department used for older forms cannot establish responsibility. */
export async function loadCloseoutSnapshot(
  session: FacilitySession,
  repair: {
    id: string;
    status: string;
    completedAt: Date | null;
    responsibleDepartmentId: string | null;
    unit: { facilityId: string };
  },
  context: {
    repairId: string;
    viewerDepartmentIds: readonly string[] | null;
    timezone: string | null;
    now: Date;
  },
  canManage: (departmentId: string) => Promise<boolean>,
  readSnapshot = loadDepartmentSnapshot,
): Promise<CloseoutSnapshot | undefined> {
  const departmentId = repair.responsibleDepartmentId;
  if (!departmentId || !repair.id || context.repairId !== repair.id || repair.completedAt ||
      !isOpenWorkOrderStatus(repair.status) || session.facilityId !== repair.unit.facilityId ||
      (context.viewerDepartmentIds && !context.viewerDepartmentIds.includes(departmentId))) return;
  const snapshot = await readSnapshot(session, {
    facilityId: repair.unit.facilityId, departmentId, now: context.now, timezone: context.timezone,
  });
  if (!snapshot || !await canManage(departmentId).catch(() => false)) return;
  return { repairId: repair.id, departmentId, status: repair.status, loadedAt: snapshot.loadedAt };
}
