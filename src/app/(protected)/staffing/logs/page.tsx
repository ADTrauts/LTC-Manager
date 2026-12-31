import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { RunLogRequirementList } from "@/components/canonical-logs/run-log-requirement-list";
import { PageHeader } from "@/components/design-system";
import { hasAtLeastRole } from "@/lib/access";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { getSession } from "@/lib/auth";
import { loadDepartmentVisibility } from "@/lib/department-authority/visibility";
import { loadFacilityRunLogRequirements } from "@/lib/canonical-logs/load-run-requirements";
import {
  resolveStaffingOperationalDepartment,
} from "@/lib/department-operations";
import { departmentUsesCanonicalRecords } from "@/lib/canonical-logs/record-engine-store";
import { staffLogsLandingHref } from "@/lib/canonical-logs/run-nav";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

export default async function CanonicalRunLogsPage() {
  noStore();

  const session = await getSession();
  if (!session?.facilityId) redirect("/login");
  if (!hasAtLeastRole(session.role, "STAFF")) redirect("/workspace");

  const cookieStore = await cookies();
  const deptNav = await resolveActiveDepartmentForShell(session, cookieStore);
  const logsEnabled = isCanonicalLogsEnabled();
  if (!logsEnabled) {
    redirect("/staffing/log-book");
  }

  let departmentId: string | null = deptNav.activeDepartmentId;
  const facilityWide = deptNav.showAllDepartmentNav && !deptNav.activeDepartmentId;
  const visibility = await loadDepartmentVisibility(prisma, session, session.facilityId);
  if (visibility && departmentId && !visibility.pageDepartmentIds.has(departmentId)) {
    departmentId = null;
  }

  if (!facilityWide && !departmentId) {
    const dept = await resolveStaffingOperationalDepartment({
      facilityId: session.facilityId,
      activeDepartmentId: null,
      feature: "evidence",
    }).catch(() => null);
    departmentId = dept?.id ?? null;
  }
  if (visibility && departmentId && !visibility.pageDepartmentIds.has(departmentId)) {
    departmentId = null;
  }
  if (!facilityWide && !departmentId && !(visibility && visibility.pageDepartmentIds.size === 0)) {
    const fallback = await prisma.department.findFirst({
      where: visibility
        ? { id: { in: [...visibility.pageDepartmentIds] }, facilityId: session.facilityId, isActive: true }
        : { facilityId: session.facilityId, isActive: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    });
    departmentId = fallback?.id ?? null;
  }
  if (
    !facilityWide &&
    (!departmentId || !(await departmentUsesCanonicalRecords({
      facilityId: session.facilityId,
      departmentId,
    })))
  ) {
    // Only unit and PIN sessions still stop at /logs. Forwarded sessions must
    // terminate here when access or the department engine is unavailable.
    if (!hasAtLeastRole(session.role, "SUPERVISOR") && !staffLogsLandingHref(session, logsEnabled)) {
      redirect("/logs");
    }
    const message = departmentId
      ? "Logs are unavailable for this department. Ask your supervisor where to record work."
      : "No department available for Logs.";
    return (
      <section className="mx-auto max-w-3xl space-y-3">
        <PageHeader title="Logs" subtitle={message} compact />
      </section>
    );
  }

  const department = departmentId
    ? await prisma.department.findFirst({
        where: { id: departmentId, facilityId: session.facilityId },
        select: { id: true, name: true },
      })
    : null;

  const bundle = await loadFacilityRunLogRequirements({
    client: prisma,
    session,
    facilityId: session.facilityId,
    departmentId,
  });

  const isManager = hasAtLeastRole(session.role, "MANAGER");

  return (
    <section className="records-ui mx-auto w-full max-w-6xl space-y-5" data-testid="canonical-run-logs-page">
      <PageHeader
        title="Logs"
        subtitle={`${department?.name ?? (facilityWide ? "All Departments" : "Department")} · ${bundle.operationalDateKey}`}
        compact
        actions={
          <div className="flex flex-wrap gap-3 text-sm">
            {hasAtLeastRole(session.role, "SUPERVISOR") && session.authMethod !== "QUICK_PIN" ? (
              <Link href="/staffing/log-book" className="records-secondary">
                Log Book
              </Link>
            ) : null}
            {hasAtLeastRole(session.role, "MANAGER") ? (
              <Link href="/build/logs" className="records-secondary">
                Catalog
              </Link>
            ) : null}
          </div>
        }
      />
      <RunLogRequirementList
        requirements={bundle.requirements}
        adHocAttachments={bundle.adHocAttachments}
        includeNeedsSetup={isManager}
        isManager={isManager}
        upcoming={bundle.upcoming}
        otherDepartmentNames={bundle.otherDepartmentNames}
        departmentName={department?.name ?? null}
      />
    </section>
  );
}
