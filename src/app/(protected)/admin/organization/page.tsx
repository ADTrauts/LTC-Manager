import Link from "next/link";
import { redirect } from "next/navigation";

import { AdminPageHeader } from "@/components/administration/admin-page-header";
import { ROLE_PRIORITY, type AppRole } from "@/lib/access";
import { getSession } from "@/lib/auth";
import { getFacilityForSession } from "@/lib/facility-context";
import { loadOrganizationContextForSessionFacility } from "@/lib/organization";
import { prisma } from "@/lib/prisma";
import { resolveWorkspaceHomeHref } from "@/lib/shell/workspace-home";

import { BindDeviceForm } from "@/components/bind-device-form";

import { FacilitySettingsForm } from "./facility-settings-form";
import { OrganizationSettingsForm } from "./organization-settings-form";
import { UnionHandbookSettings } from "./union-handbook-settings";

export default async function AdminOrganizationPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (ROLE_PRIORITY[session.role as AppRole] < ROLE_PRIORITY.FACILITY_ADMINISTRATOR) {
    redirect(resolveWorkspaceHomeHref(session));
  }

  const facility =
    (await getFacilityForSession()) ??
    (await prisma.facility.findUnique({
      where: { id: session.facilityId },
      select: {
        id: true,
        displayName: true,
        managementCompanyName: true,
        brandColor: true,
        timezone: true,
        organizationId: true,
        organization: {
          select: {
            id: true,
            name: true,
            legalName: true,
            displayName: true,
            organizationType: true,
            isActive: true,
          },
        },
        unionHandbookPdfPath: true,
        unionHandbookOriginalFilename: true,
        unionHandbookUploadedAt: true,
        unionHandbookEffectiveDate: true,
      },
    }));

  if (!facility) {
    redirect(resolveWorkspaceHomeHref(session));
  }

  const organizationContext = await loadOrganizationContextForSessionFacility(facility.id);
  const organization = facility.organization ?? null;

  const units = await prisma.unit.findMany({
    where: { facilityId: facility.id, isActive: true },
    orderBy: { displayOrder: "asc" },
    select: { id: true, name: true },
  });

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <AdminPageHeader
        title="Organization Settings"
        trail={[{ label: "Organization Settings" }]}
        subtitle="Organization is the parent business entity; Facility remains the login and operational scope. Only Facility Administrators can edit these settings."
        below={
          <div
            className="rounded-xl border border-zinc-200 bg-white px-4 py-3 shadow-sm sm:px-5"
            data-testid="org-facilities-secondary-nav"
          >
            <p className="text-sm font-medium text-zinc-900">Facilities &amp; User Access</p>
            <p className="mt-0.5 text-sm text-zinc-600">
              Optional multi-site facility visibility and explicit user facility grants. Not required for
              normal single-facility operation.
            </p>
            <Link
              href="/admin/organization/facilities"
              className="mt-2 inline-flex text-sm font-semibold text-zinc-900 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
            >
              Open Facilities &amp; User Access →
            </Link>
            <div className="mt-4 border-t border-zinc-100 pt-3">
              <p className="text-sm font-medium text-zinc-900">Facility Administrator</p>
              <p className="mt-0.5 text-sm text-zinc-600">
                One per facility. Hand the role to someone else here; it moves when they accept.
              </p>
              <Link
                href="/admin/organization/facility-administrator"
                className="mt-2 inline-flex text-sm font-semibold text-zinc-900 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
                data-testid="org-facility-administrator-nav-link"
              >
                Open Facility Administrator →
              </Link>
            </div>
            <div className="mt-4 border-t border-zinc-100 pt-3">
              <p className="text-sm font-medium text-zinc-900">Facility observances</p>
              <Link href="/facility/observances" className="mt-1 inline-flex text-sm font-semibold underline-offset-2 hover:underline">
                Manage facility dates and draft access →
              </Link>
            </div>
            <div className="mt-4 border-t border-zinc-100 pt-3">
              <p className="text-sm font-medium text-zinc-900">External Partners</p>
              <p className="mt-0.5 text-sm text-zinc-600">
                Attach a company that already exists in Vssyl Console, then authorize
                Departments for later partner access. Does not grant user access yet.
              </p>
              <Link
                href="/admin/organization/partners"
                className="mt-2 inline-flex text-sm font-semibold text-zinc-900 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900"
                data-testid="org-partners-nav-link"
              >
                Open External Partners →
              </Link>
            </div>
          </div>
        }
      />

      {organization ? (
        <OrganizationSettingsForm
          organization={{
            id: organization.id,
            name: organization.name,
            legalName: organization.legalName,
            displayName: organization.displayName,
            organizationType: organization.organizationType,
          }}
        />
      ) : (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          Organization relation is missing for this facility. Run the Wave 11 migration/backfill.
        </section>
      )}

      <FacilitySettingsForm
        facility={{
          id: facility.id,
          displayName: facility.displayName,
          managementCompanyName: facility.managementCompanyName,
          brandColor: facility.brandColor,
          timezone: facility.timezone ?? "America/New_York",
          organizationName:
            organizationContext?.organizationName ??
            organization?.displayName ??
            organization?.name ??
            "Unassigned",
        }}
      />
      <UnionHandbookSettings
        hasPdf={Boolean(facility.unionHandbookPdfPath)}
        originalFilename={facility.unionHandbookOriginalFilename}
        uploadedAtIso={facility.unionHandbookUploadedAt?.toISOString() ?? null}
        effectiveDateIso={
          facility.unionHandbookEffectiveDate
            ? facility.unionHandbookEffectiveDate.toISOString().slice(0, 10)
            : null
        }
      />
      <BindDeviceForm units={units} />
    </div>
  );
}
