import { catalogFormsWhereForViewer } from "@/lib/department-authority/catalog-forms";
import { unstable_noStore as noStore } from "next/cache";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";

import { CatalogBrowseClient } from "@/components/canonical-logs/catalog-browse-client";
import { BuildPageHeader } from "@/components/build/build-breadcrumb";
import { getSession } from "@/lib/auth";
import {
  departmentIsVisible,
  loadDepartmentVisibility,
} from "@/lib/department-authority/visibility";
import { buildPageIntro } from "@/lib/build-hub";
import {
  filterCatalogCardsToInstalled,
  listFacilityAttachments,
  listInstalledCatalogStableKeys,
  listPublishedCatalogBrowseCards,
  loadCycleOptionsForDepartment,
} from "@/lib/canonical-logs";
import { hasAtLeastRole } from "@/lib/access";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { getFacilityServiceDate, loadFacilityTimezone, toServiceDateKey } from "@/lib/operational-time";
import { loadCustomerOperableDepartments } from "@/lib/department-products";
import { prisma } from "@/lib/prisma";

type SearchParams = Promise<{ tab?: string; departmentId?: string; state?: string }>;

export default async function BuildLogsPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  if (!isCanonicalLogsEnabled()) {
    redirect("/build");
  }

  const session = await getSession();
  if (!session?.facilityId) redirect("/login");
  if (!hasAtLeastRole(session.role, "MANAGER") || session.authMethod === "QUICK_PIN") redirect("/build");

  const query = await searchParams;
  const tab =
    query.tab === "attachments" ? "attachments" : query.tab === "library" ? "library" : "catalog";
  const facilityId = session.facilityId;

  const visibility = await loadDepartmentVisibility(prisma, session, facilityId);
  if (query.departmentId && !departmentIsVisible(visibility, query.departmentId)) {
    notFound();
  }
  const departments = (await loadCustomerOperableDepartments(prisma, facilityId))
    .filter((row) => !visibility || visibility.pageDepartmentIds.has(row.id))
    .map((row) => ({
      id: row.id,
      name: row.name,
    }));

  const ownerWhere = await catalogFormsWhereForViewer(prisma, session, facilityId, query.departmentId);
  const [catalogCards, installedStableKeys] = await Promise.all([
    listPublishedCatalogBrowseCards(prisma, ownerWhere),
    listInstalledCatalogStableKeys(prisma, facilityId),
  ]);
  const libraryCards = filterCatalogCardsToInstalled(catalogCards, installedStableKeys);

  const state = query.state === "paused" ? "paused" : query.state === "removed" ? "removed" : "active";
  const departmentQuery = query.departmentId ? `&departmentId=${encodeURIComponent(query.departmentId)}` : "";
  let attachments: Awaited<ReturnType<typeof listFacilityAttachments>> = [];
  if (tab === "attachments") {
    const cycleLabelByKey = new Map<string, string>();
    const publishedByDept = new Map<string, readonly string[]>();
    for (const dept of departments) {
      const options = await loadCycleOptionsForDepartment(prisma, facilityId, dept.id);
      for (const o of options) cycleLabelByKey.set(o.stableKey, o.label);
      publishedByDept.set(
        dept.id,
        options.map((o) => o.stableKey),
      );
    }
    attachments = await listFacilityAttachments(prisma, {
      facilityId,
      ownerWhere,
      departmentId: query.departmentId || null,
      cycleLabelByKey,
      publishedCycleStableKeysByDepartment: publishedByDept,
      status: state === "paused" ? "INACTIVE" : state === "removed" ? "RETIRED" : "ACTIVE",
      manageableDepartmentIds: departments.filter((d) => !visibility || visibility.manageDepartmentIds.has(d.id))
        .map((d) => d.id),
      todayKey: toServiceDateKey(
        getFacilityServiceDate(await loadFacilityTimezone(prisma, facilityId)),
      ),
    });
  }

  const needsSetupCount = attachments.filter((a) => a.status === "ACTIVE" && a.needsSetup).length;

  return (
    <section className="records-ui space-y-4" data-testid="build-logs-page">
      <BuildPageHeader title="Logs" subtitle={buildPageIntro("/build/logs")} />

      <nav className="records-panel flex flex-wrap gap-1 p-1.5" aria-label="Logs sections">
        {([
          ["catalog", "Catalog", `/build/logs?tab=catalog${departmentQuery}`],
          ["library", "Library", `/build/logs?tab=library${departmentQuery}`],
          ["attachments", "Assignments", `/build/logs?tab=attachments${departmentQuery}`],
        ] as const).map(([value, label, href]) => (
          <Link key={value} href={href} aria-current={tab === value ? "page" : undefined}
            className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold ${
              tab === value ? "bg-teal-50 text-teal-900 ring-1 ring-inset ring-teal-200" : "text-slate-700 hover:bg-slate-50"
            }`}>
            {label}
            {value === "library" ? <span className="text-xs">{libraryCards.length}</span> : null}
            {value === "attachments" && needsSetupCount > 0 ?
              <span className="text-xs text-amber-900">{needsSetupCount} need setup</span> : null}
          </Link>
        ))}
      </nav>

      {tab === "catalog" ? (
        <div className="space-y-2">
          <p className="records-muted text-sm">
            Install a log onto this facility, then place it on one or more targets. Installing alone creates no checks.
          </p>
          <CatalogBrowseClient
            cards={catalogCards}
            installedStableKeys={installedStableKeys}
            detailHrefPrefix="/build/logs/catalog/"
          />
        </div>
      ) : tab === "library" ? (
        <div className="space-y-2">
          <p className="records-muted text-sm">
            Choose a reusable form to assign to rooms, equipment, units or departments.
          </p>
          <CatalogBrowseClient
            cards={libraryCards}
            installedStableKeys={installedStableKeys}
            detailHrefPrefix="/build/logs/catalog/"
            emptyMessage="No logs installed yet. Install from Catalog."
          />
        </div>
      ) : (
        <div className="records-panel space-y-3 p-4 sm:p-5" data-testid="attachments-index">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="records-title">Assignments</h2>
            <p className="records-muted text-sm">{attachments.length} {state}</p>
          </div>
          <nav aria-label="Assignment status" className="flex flex-wrap gap-2">
            {(["active", "paused", "removed"] as const).map((filter) => (
              <Link key={filter} href={`/build/logs?tab=attachments&state=${filter}${departmentQuery}`}
                aria-current={filter === state ? "page" : undefined}
                className={`inline-flex min-h-11 items-center rounded-lg border px-3 text-sm font-medium capitalize ${filter === state ? "border-teal-700 bg-teal-700 text-white" : "border-slate-300 bg-white"}`}>
                {filter}
              </Link>
            ))}
          </nav>
          <p className="records-muted text-sm">
            {state === "active" ? "Manage the schedule for each target." :
              "Open an assignment to see when it can restart. Saved entries stay in the Log Book."}
          </p>
          {attachments.length === 0 ? (
            <p className="text-sm text-zinc-500">No {state} assignments.</p>
          ) : (
            <ul className="divide-y divide-slate-200 border-t border-slate-200">
              {attachments.map((row) => (
                <li key={row.id} className="grid items-center gap-3 py-4 sm:grid-cols-2 xl:grid-cols-[1.3fr_1fr_1.2fr_auto]">
                  <div>
                    <p className="font-semibold">{row.displayName}</p>
                    <p className="records-muted mt-1 text-sm">
                      {row.catalogName !== row.displayName ? `${row.catalogName} · ` : ""}Version {row.catalogVersion}
                    </p>
                  </div>
                  <div className="text-sm">
                    {row.targetHref && row.targetLabel ? (
                      <Link href={row.targetHref} className="inline-flex min-h-11 items-center font-medium text-teal-800 underline underline-offset-2">
                        {row.targetLabel}
                      </Link>
                    ) : <p className="font-medium">{row.targetLabel ?? "Target unavailable"}</p>}
                    <p className="records-muted">{row.departmentName ?? "Department unavailable"}</p>
                  </div>
                  <div className="space-y-1 text-sm">
                    <p className={row.needsSetup && state === "active" ? "font-semibold text-amber-900" : "font-medium"}>
                      {state === "active" ? row.primaryStateLabel : state === "paused" ? "Paused" : "Removed"}
                    </p>
                    <p>{row.timingSummary}</p>
                    <p className="records-muted">
                      {state === "active" ? row.startsOnLabel ?? row.effectiveLabel : `Original start · ${row.effectiveFromKey}`}
                    </p>
                  </div>
                  <Link href={row.editHref} className="records-secondary justify-self-start sm:justify-self-end">
                    {state === "active" ? "Edit" : state === "paused" ? "Resume or remove" : "Restore"}
                    <span className="sr-only"> {row.displayName} · {row.targetLabel} · {row.departmentName}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
