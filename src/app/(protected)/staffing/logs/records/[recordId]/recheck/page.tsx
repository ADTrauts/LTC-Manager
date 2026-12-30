import { loadEvidenceRecordDetail } from "@/lib/operational-evidence/log-book";
import { loadDepartmentVisibility } from "@/lib/department-authority/visibility";
import { resolveEvidenceAuthority } from "@/lib/operational-evidence/evidence-authority";
import { departmentUsesCanonicalRecords } from "@/lib/canonical-logs/record-engine-store";
import { notFound, redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";

import { CanonicalLogEntryForm } from "@/components/canonical-logs/canonical-log-entry-form";
import { hasAtLeastRole } from "@/lib/access";
import { getSession } from "@/lib/auth";
import { loadCanonicalRecheckForm } from "@/lib/canonical-logs/load-canonical-recheck";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import {
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";

type Props = {
  params: Promise<{ recordId: string }>;
};

export default async function CanonicalLogRecheckPage({ params }: Props) {
  noStore();
  if (!isCanonicalLogsEnabled()) redirect("/logs");

  const session = await getSession();
  if (!session?.facilityId) redirect("/login");
  if (!hasAtLeastRole(session.role, "STAFF")) redirect("/workspace");

  const { recordId } = await params;
  const serviceDate = getFacilityServiceDate(await loadFacilityTimezone(prisma, session.facilityId));
  const operationalDateKey = toServiceDateKey(serviceDate);
  const visibility = await loadDepartmentVisibility(prisma, session, session.facilityId);
  const origin = await prisma.operationalEvidenceRecord.findFirst({
    where: {
      id: recordId, facilityId: session.facilityId,
      ...(visibility ? { departmentId: { in: [...visibility.pageDepartmentIds] } } : {}),
    },
    select: { departmentId: true },
  });
  if (!origin) notFound();
  if (!(await departmentUsesCanonicalRecords({
    facilityId: session.facilityId, departmentId: origin.departmentId, serviceDate: operationalDateKey,
  }))) notFound();
  const authority = await resolveEvidenceAuthority(session, session.facilityId, origin.departmentId);
  if (!authority.canSubmit) notFound();
  // The original may be outside this operator's period or another employee's private entry.
  const detail = await loadEvidenceRecordDetail({
    session, facilityId: session.facilityId, departmentId: origin.departmentId, recordId,
  }).catch(() => null);
  if (!detail) notFound();

  const form = await loadCanonicalRecheckForm({
    serviceDate,
    client: prisma,
    facilityId: session.facilityId,
    recordId,
  });
  if (!form || form.departmentId !== origin.departmentId || form.attachmentId !== detail.record.logAttachmentId) notFound();

  return (
    <section className="mx-auto w-full max-w-4xl space-y-4 px-3 py-4 sm:px-5" data-testid="canonical-recheck-form">
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 [overflow-wrap:anywhere]">
        <p className="font-medium text-zinc-900">Recheck {form.displayName}</p>
        <p className="mt-1">{form.targetLabel}</p>
        <p className="mt-1 text-xs text-zinc-600">
          Original reading: {form.originalValueLabel} · {form.originalAtLabel}
        </p>
        {form.expectedRangeLabel ? (
          <p className="text-xs text-zinc-600">Expected: {form.expectedRangeLabel}</p>
        ) : null}
        <p className="text-xs text-zinc-500">Catalog version {form.catalogVersion}</p>
      </div>
      <CanonicalLogEntryForm
        facilityId={form.facilityId}
        departmentId={form.departmentId}
        attachmentId={form.attachmentId}
        operationalDateKey={operationalDateKey}
        displayName={form.displayName}
        catalogDefinitionName={form.catalogDefinitionName}
        targetLabel={form.targetLabel}
        actorLabel={session.name}
        timingContextLabel="Recheck"
        catalogInstructions={form.catalogInstructions}
        localInstructions={form.localInstructions}
        fields={form.fields}
        purposeType={form.purposeType}
        sections={form.sections}
        passingScore={form.passingScore}
        criticalFailureForcesFailure={form.criticalFailureForcesFailure}
        repeatingGroups={form.repeatingGroups}
        calculations={form.calculations}
        requirementKey={null}
        cycleStableKey={null}
        cycleLabel={null}
        windowStartLocal={null}
        windowEndLocal={null}
        adHoc
        rules={form.rules}
        followsRecordId={form.recordId}
        cancelHref={`/staffing/logs/records/${form.recordId}`}
      />
    </section>
  );
}
