import { displayMeasurementFields } from "@/lib/canonical-logs/snapshot";
import { loadDepartmentVisibility } from "@/lib/department-authority/visibility";
import { resolveEvidenceAuthority } from "@/lib/operational-evidence/evidence-authority";
import { departmentUsesCanonicalRecords } from "@/lib/canonical-logs/record-engine-store";
import { parseRepeatingGroups, parseCalculations } from "@/lib/canonical-logs/template-structure";
import { attachmentWhereOn } from "@/lib/canonical-logs/effective-from";
import { notFound, redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";

import { CanonicalLogEntryForm } from "@/components/canonical-logs/canonical-log-entry-form";
import { parseCatalogEvidenceRules } from "@/lib/canonical-logs/evidence-rules";
import { parseInspectionSections } from "@/lib/canonical-logs/inspection-score";
import { hasAtLeastRole } from "@/lib/access";
import { getSession } from "@/lib/auth";
import { resolveAttachmentTargetLabel } from "@/lib/canonical-logs/target-labels";
import {
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

type Props = {
  params: Promise<{ attachmentId: string }>;
};

export default async function AdHocCanonicalLogPage({ params }: Props) {
  noStore();
  if (!isCanonicalLogsEnabled()) redirect("/logs");

  const session = await getSession();
  if (!session?.facilityId) redirect("/login");
  if (!hasAtLeastRole(session.role, "STAFF")) redirect("/workspace");

  const { attachmentId } = await params;
  const serviceDate = getFacilityServiceDate(await loadFacilityTimezone(prisma, session.facilityId));
  const visibility = await loadDepartmentVisibility(prisma, session, session.facilityId);
  const attachment = await prisma.logAttachment.findFirst({
    where: {
      id: attachmentId,
      facilityId: session.facilityId,
      ...(visibility ? { departmentId: { in: [...visibility.pageDepartmentIds] } } : {}),
      catalogDefinition: { status: "PUBLISHED" },
      AND: [
        attachmentWhereOn(serviceDate),
        { OR: [{ timingMode: "AD_HOC" }, { allowAdHoc: true }] },
      ],
    },
    include: {
      department: { select: { name: true } },
      catalogDefinition: {
        include: { fields: { orderBy: { displaySequence: "asc" } } },
      },
    },
  });
  if (!attachment) notFound();

  const operationalDateKey = toServiceDateKey(serviceDate);
  if (!(await departmentUsesCanonicalRecords({
    facilityId: session.facilityId, departmentId: attachment.departmentId, serviceDate: operationalDateKey,
  }))) notFound();
  const authority = await resolveEvidenceAuthority(session, session.facilityId, attachment.departmentId);
  if (!authority.canSubmit) notFound();
  const target = await resolveAttachmentTargetLabel(prisma, {
      facilityId: session.facilityId,
      targetKind: attachment.targetKind,
      assetId: attachment.assetId,
      spaceId: attachment.spaceId,
      unitId: attachment.unitId,
      targetDepartmentId: attachment.targetDepartmentId,
    });

  const catalogName = attachment.catalogDefinition.name;
  const displayName = attachment.localDisplayLabel?.trim() || catalogName;

  return (
    <section className="mx-auto w-full max-w-4xl px-3 py-4 sm:px-5" data-testid="adhoc-log-form">
      <CanonicalLogEntryForm
        facilityId={session.facilityId}
        departmentId={attachment.departmentId}
        attachmentId={attachment.id}
        operationalDateKey={operationalDateKey}
        displayName={displayName}
        catalogDefinitionName={catalogName}
        targetLabel={target?.title ?? "Target"}
        placeLabel={target?.subtitle}
        actorLabel={session.name}
        departmentLabel={attachment.department.name}
        timingContextLabel="As needed"
        catalogInstructions={attachment.catalogDefinition.instructions}
        localInstructions={attachment.localInstructions}
        fields={displayMeasurementFields(attachment.catalogStableKey, attachment.localDisplayLabel, attachment.catalogDefinition.fields).map((f) => ({
          fieldKey: f.fieldKey,
          label: f.label,
          fieldType: f.fieldType,
          isRequired: f.isRequired,
          displaySequence: f.displaySequence,
          helpText: f.helpText,
          unitLabel: f.unitLabel,
          minNumber: f.minNumber,
          maxNumber: f.maxNumber,
          allowedSelections: f.allowedSelections,
          correctiveActionTrigger: f.correctiveActionTrigger,
          correctiveActionRequired: f.correctiveActionRequired,
          sectionKey: f.sectionKey,
          scoreWeight: f.scoreWeight,
          critical: f.critical,
          creditValues: f.creditValues,
        }))}
        purposeType={attachment.catalogDefinition.purposeType}
        repeatingGroups={parseRepeatingGroups(attachment.catalogDefinition.repeatingGroupsJson)}
        calculations={parseCalculations(attachment.catalogDefinition.calculationsJson)}
        sections={parseInspectionSections(attachment.catalogDefinition.sectionsJson)}
        passingScore={attachment.catalogDefinition.passingScore}
        criticalFailureForcesFailure={attachment.catalogDefinition.criticalFailureForcesFailure}
        requirementKey={null}
        cycleStableKey={null}
        cycleLabel={null}
        windowStartLocal={null}
        windowEndLocal={null}
        adHoc
        rules={parseCatalogEvidenceRules(attachment.catalogDefinition.rulesJson)}
        cancelHref="/staffing/logs"
      />
    </section>
  );
}
