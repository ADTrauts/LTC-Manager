import { loadDepartmentVisibility } from "@/lib/department-authority/visibility";
import { resolveEvidenceAuthority } from "@/lib/operational-evidence/evidence-authority";
import { departmentUsesCanonicalRecords } from "@/lib/canonical-logs/record-engine-store";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";

import { CanonicalLogEntryForm } from "@/components/canonical-logs/canonical-log-entry-form";
import { ContextualKnowledgePanel } from "@/components/knowledge/contextual-knowledge-panel";
import { hasAtLeastRole } from "@/lib/access";
import { getSession } from "@/lib/auth";
import { loadRunLogRequirementByKey } from "@/lib/canonical-logs/load-run-requirements";
import { departmentFilterIdsForSession } from "@/lib/department-scope";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { loadContextualKnowledge } from "@/lib/knowledge/contextual";
import { prisma } from "@/lib/prisma";

type SearchParams = Promise<{
  attachmentId?: string;
  requirementKey?: string;
}>;

export default async function OpenCanonicalLogPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  if (!isCanonicalLogsEnabled()) redirect("/logs");

  const session = await getSession();
  if (!session?.facilityId) redirect("/login");
  if (!hasAtLeastRole(session.role, "STAFF")) redirect("/workspace");

  const query = await searchParams;
  const attachmentId = query.attachmentId?.trim();
  const requirementKey = query.requirementKey?.trim();
  if (!attachmentId || !requirementKey) redirect("/staffing/logs");

  const view = await loadRunLogRequirementByKey({
    client: prisma,
    session,
    facilityId: session.facilityId,
    attachmentId,
    requirementKey,
  });
  if (!view || view.attachmentId !== attachmentId) notFound();
  const visibility = await loadDepartmentVisibility(prisma, session, session.facilityId);
  if (visibility && !visibility.pageDepartmentIds.has(view.departmentId)) notFound();

  if (
    view.productState === "COMPLETED" ||
    view.productState === "COMPLETED_WITH_EXCEPTION"
  ) {
    if (view.recordId) redirect(`/staffing/logs/records/${view.recordId}`);
    redirect("/staffing/logs");
  }

  if (view.productState === "NEEDS_SETUP") {
    return (
      <section className="mx-auto max-w-xl space-y-3 p-4">
        <h1 className="text-lg font-semibold">Needs setup</h1>
        <p className="text-sm text-zinc-700">
          This Log cannot run until its schedule is updated.
        </p>
        {hasAtLeastRole(session.role, "MANAGER") ? (
          <Link
            href={`/build/logs/attachments/${view.attachmentId}`}
            className="inline-flex min-h-11 items-center rounded-md border border-zinc-900 bg-zinc-900 px-3 text-sm font-medium text-white"
          >
            Open Build settings
          </Link>
        ) : (
          <p className="text-xs text-zinc-500">Ask a manager to update Build settings.</p>
        )}
        <Link href="/staffing/logs" className="block text-sm underline">
          Back to Logs
        </Link>
      </section>
    );
  }

  if (!(await departmentUsesCanonicalRecords({
    facilityId: session.facilityId, departmentId: view.departmentId, serviceDate: view.operationalDateKey,
  }))) notFound();
  const authority = await resolveEvidenceAuthority(session, session.facilityId, view.departmentId);
  if (!authority.canSubmit) notFound();

  const attachment = await prisma.logAttachment.findFirst({
    where: { id: view.attachmentId, facilityId: session.facilityId, departmentId: view.departmentId },
    select: {
      catalogDefinitionId: true, unitId: true, assetId: true,
      department: { select: { name: true } },
      asset: { select: {
        unit: { select: { name: true, facilityId: true } },
        space: { select: { name: true, facilityId: true } },
      } },
    },
  });
  const asset = attachment?.asset;
  const place = asset && asset.unit.facilityId === session.facilityId
    ? [asset.unit.name, asset.space?.facilityId === session.facilityId ? asset.space.name : null].filter(Boolean).join(" → ")
    : null;
  const recordKnowledge = attachment
    ? await loadContextualKnowledge({
        facilityId: session.facilityId,
        viewerDepartmentIds: await departmentFilterIdsForSession(session),
        unitId: attachment.unitId,
        assetId: attachment.assetId,
        catalogDefinitionId: attachment.catalogDefinitionId,
        includeFacilityWideReference: false,
        limit: 6,
      })
    : { articles: [], count: 0 };

  return (
    <section className="mx-auto w-full max-w-4xl space-y-4 px-3 py-4 sm:px-5">
      <ContextualKnowledgePanel articles={recordKnowledge.articles} />
      <CanonicalLogEntryForm
        facilityId={session.facilityId}
        departmentId={view.departmentId}
        attachmentId={view.attachmentId}
        operationalDateKey={view.operationalDateKey}
        displayName={view.displayName}
        catalogDefinitionName={view.catalogDefinitionName}
        targetLabel={view.targetLabel}
        placeLabel={place}
        departmentLabel={attachment?.department.name}
        actorLabel={session.name}
        timingContextLabel={view.timingContextLabel}
        catalogInstructions={view.catalogInstructions}
        localInstructions={view.localInstructions}
        fields={view.fields}
        purposeType={view.purposeType}
        sections={view.sections}
        repeatingGroups={view.repeatingGroups}
        calculations={view.calculations}
        passingScore={view.passingScore}
        criticalFailureForcesFailure={view.criticalFailureForcesFailure}
        requirementKey={view.requirementKey}
        cycleStableKey={view.cycleStableKey}
        cycleLabel={view.cycleLabel}
        windowStartLocal={view.windowStartLocal}
        windowEndLocal={view.windowEndLocal}
        rules={view.rules}
        cancelHref="/staffing/logs"
      />
    </section>
  );
}
