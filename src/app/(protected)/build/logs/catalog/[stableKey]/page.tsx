import { catalogFormsWhereForViewer } from "@/lib/department-authority/catalog-forms";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";

import { BuildPageHeader } from "@/components/build/build-breadcrumb";
import { CatalogAddToTarget } from "@/components/canonical-logs/catalog-add-to-target";
import { CatalogInstallButton } from "@/components/canonical-logs/catalog-install-button";
import { hasAtLeastRole } from "@/lib/access";
import { getSession } from "@/lib/auth";
import { isCatalogInstalled, loadPublishedCatalogDetail } from "@/lib/canonical-logs";
import { loadCatalogAssignView } from "@/lib/canonical-logs/catalog-assign";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

type Props = { params: Promise<{ stableKey: string }> };

export default async function CatalogDetailPage({ params }: Props) {
  noStore();
  if (!isCanonicalLogsEnabled()) redirect("/build");

  const session = await getSession();
  if (!session?.facilityId) redirect("/login");
  if (!hasAtLeastRole(session.role, "MANAGER")) redirect("/build");

  const { stableKey } = await params;
  const ownerWhere = await catalogFormsWhereForViewer(prisma, session, session.facilityId);
  const detail = await loadPublishedCatalogDetail(prisma, stableKey, ownerWhere);
  if (!detail) notFound();

  const [assignView, installed] = await Promise.all([
    loadCatalogAssignView({
      client: prisma,
      facilityId: session.facilityId,
      session,
      catalogStableKey: stableKey,
    }),
    isCatalogInstalled(prisma, session.facilityId, stableKey),
  ]);
  if (!assignView) notFound();

  return (
    <section className="records-ui space-y-4" data-testid="catalog-detail-page">
      <BuildPageHeader
        title={detail.name}
        subtitle={`${detail.categoryLabel} · ${detail.purposeLabel}`}
      />
      <p className="text-sm text-zinc-700">{detail.description}</p>
      <p className="text-xs text-zinc-500">{detail.maintainedByLtcCorp ? "Vssyl catalog" : "Private form"} · Catalog version {detail.version}</p>

      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-zinc-500">Recommended cadence</dt>
          <dd className="text-sm text-zinc-900">{detail.recommendedCadenceLabel}</dd>
        </div>
        {detail.suggestedForLabels.length > 0 ? (
          <div>
            <dt className="text-xs font-medium text-zinc-500">Suggested for</dt>
            <dd className="text-sm text-zinc-900">{detail.suggestedForLabels.join(" · ")}</dd>
          </div>
        ) : null}
      </dl>

      <div className="grid items-start gap-4 lg:grid-cols-[1.45fr_1fr]">
      <section className="records-panel space-y-3 p-5">
        <p className="records-kicker">Read-only preview</p>
        <h2 className="text-sm font-semibold text-zinc-900">What staff will complete</h2>
        <p className="text-xs text-zinc-600">{detail.instructions}</p>
        <ul className="divide-y divide-zinc-200 rounded-md border border-zinc-200 bg-white">
          {detail.fields.map((field, index) => (
            <li key={field.key ?? index} className="space-y-1 px-3 py-3">
              {field.group ? <p className="records-kicker">{field.group} · repeating</p> : null}
              <p className="text-sm font-semibold">{field.label}
                {field.unitLabel ? ` · ${field.unitLabel}` : null}
              </p>
              <p className="records-muted text-sm">
                {field.allowedSelections?.length ? field.allowedSelections.join(" / ") : field.fieldType.replaceAll("_", " ").toLowerCase()}
                {field.isRequired && field.fieldType !== "OPTIONAL_COMMENT" ? " · Required" : ""}
                {field.correctiveActionRequired ? " · Action required if flagged" : ""}
              </p>
              {field.rangeLabel ? (
                <p className="text-xs text-zinc-600">{field.rangeLabel}</p>
              ) : null}
              {field.helpText ? <p className="text-xs text-zinc-500">{field.helpText}</p> : null}
            </li>
          ))}
        </ul>
        {detail.correctiveActionSummary ? (
          <p className="text-xs text-zinc-700">{detail.correctiveActionSummary}</p>
        ) : null}
        <p className="text-xs text-zinc-500">
          Catalog fields and ranges are read-only for facility users.
        </p>
      </section>

      {installed ? (
        <CatalogAddToTarget view={assignView} />
      ) : (
        <section className="records-panel space-y-3 p-5">
          <h2 className="text-sm font-semibold text-zinc-900">Install on this facility</h2>
          <p className="text-xs text-zinc-600">
            Install this log onto the facility, then place it on rooms, assets, units, or
            departments.
          </p>
          <CatalogInstallButton catalogStableKey={stableKey} size="default" />
        </section>
      )}

      </div>
      <Link
        href="/build/logs"
        className="inline-flex min-h-9 items-center rounded-md border border-zinc-300 px-2.5 text-sm"
      >
        Back to Catalog
      </Link>
    </section>
  );
}
