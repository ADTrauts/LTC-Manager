import type { Prisma, PrismaClient } from "@prisma/client";

import type { AppRole } from "@/lib/access";
import {
  vendorPeriodIdOnDate, whereForOperationPeriod, withOperatorPeriod, type OperatorPeriodRow,
} from "@/lib/department-authority/operator-period";
import { isFacilityAdministratorRole } from "@/lib/facility-admin";
import { isContractedDepartmentAuthorityEnabled } from "@/lib/feature-flags";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time/service-date";

/** Waivers have no operator stamp. Scope both their dates and the evidence stamp. */
export function targetHistoryPeriod(
  dates: readonly string[],
  today: string,
  facilityOrganizationId: string | null,
  periods: readonly OperatorPeriodRow[],
) {
  if (!facilityOrganizationId) return { dates, period: {} };
  const vendorOn = (day: string) => vendorPeriodIdOnDate({
    facilityOrganizationId, periods, serviceDate: facilityLocalDateToServiceDate(day),
  });
  const vendorPeriodId = vendorOn(today);
  return {
    dates: dates.filter((day) => vendorOn(day) === vendorPeriodId),
    period: whereForOperationPeriod({
      vendorPeriodId,
      facilityPeriodIds: periods.filter((p) => p.organizationId === facilityOrganizationId).map((p) => p.id),
    }),
  };
}

/** After department authorization, limit both the query and the expected checks.
 * A former operator's date must not become a missed check for its replacement.
 * Only facility compliance reads can request the administrator exception. */
export async function loadRecordHistoryScope(
  db: PrismaClient | Prisma.TransactionClient,
  input: {
    facilityId: string;
    departmentIds: readonly string[];
    dates: readonly string[];
    todayKey: string;
    viewerRole?: AppRole;
  },
) {
  if (!isContractedDepartmentAuthorityEnabled() ||
      (input.viewerRole && isFacilityAdministratorRole(input.viewerRole))) return null;

  const facility = await db.facility.findUnique({
    where: { id: input.facilityId }, select: { organizationId: true },
  });
  if (!facility?.organizationId) throw new Error("Record history scope unavailable.");
  const periods = await db.departmentOperatorRelationship.findMany({
    where: { departmentId: { in: [...input.departmentIds] }, department: { facilityId: input.facilityId } },
    select: { id: true, departmentId: true, organizationId: true, effectiveFrom: true, effectiveTo: true },
  });
  const byDepartment = new Map<string, ReadonlySet<string>>();
  const evidence: Prisma.OperationalEvidenceRecordWhereInput[] = [];
  const waivers: Prisma.OperationalRecordWaiverWhereInput[] = [];
  for (const departmentId of input.departmentIds) {
    const { dates, period } = targetHistoryPeriod(
      input.dates, input.todayKey, facility.organizationId,
      periods.filter((row) => row.departmentId === departmentId),
    );
    byDepartment.set(departmentId, new Set(dates));
    if (dates.length === 0) continue;
    const where = { departmentId, operationalDate: { in: dates.map((day) => facilityLocalDateToServiceDate(day)) } };
    waivers.push(where);
    evidence.push(withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>(where, period));
  }
  return {
    evidenceWhere: { OR: evidence },
    waiverWhere: { OR: waivers },
    includes: (departmentId: string, day: string) => byDepartment.get(departmentId)?.has(day) === true,
  };
}
