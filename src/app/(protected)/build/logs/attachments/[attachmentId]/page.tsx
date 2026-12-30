import { resumeDateKey } from "@/lib/canonical-logs/effective-from";
import { loadDepartmentVisibility } from "@/lib/department-authority/visibility";
import { catalogFormsWhereForViewer } from "@/lib/department-authority/catalog-forms";
import { notFound, redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";

import { AttachmentEditForm } from "@/components/canonical-logs/attachment-edit-form";
import { hasAtLeastRole } from "@/lib/access";
import { getSession } from "@/lib/auth";
import {
  loadCycleOptionsForDepartment,
  loadLogAttachmentForFacility,
  presentLogAttachment,
  cycleLabelMap,
  resolveAttachmentTargetLabel,
} from "@/lib/canonical-logs";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { getFacilityServiceDate, loadFacilityTimezone, toServiceDateKey } from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";

type Props = { params: Promise<{ attachmentId: string }> };

export default async function AttachmentEditPage({ params }: Props) {
  noStore();
  if (!isCanonicalLogsEnabled()) redirect("/build");
  const session = await getSession();
  if (!session?.facilityId) redirect("/login");
  if (!hasAtLeastRole(session.role, "MANAGER")) redirect("/build");

  const { attachmentId } = await params;
  const placement = await prisma.logAttachment.findFirst({
    where: { id: attachmentId, facilityId: session.facilityId },
    select: { departmentId: true },
  });
  if (!placement || session.authMethod === "QUICK_PIN") notFound();
  const visibility = await loadDepartmentVisibility(prisma, session, session.facilityId);
  if (visibility && !visibility.manageDepartmentIds.has(placement.departmentId)) notFound();
  const ownerWhere = await catalogFormsWhereForViewer(prisma, session, session.facilityId, placement.departmentId);
  const row = await loadLogAttachmentForFacility(prisma, session.facilityId, attachmentId, ownerWhere);
  if (!row) notFound();

  const cycleOptions = await loadCycleOptionsForDepartment(
    prisma,
    session.facilityId,
    row.departmentId,
  );
  const timezone = await loadFacilityTimezone(prisma, session.facilityId);
  const todayKey = toServiceDateKey(getFacilityServiceDate(timezone));
  const target = await resolveAttachmentTargetLabel(prisma, {
    facilityId: session.facilityId,
    targetKind: row.targetKind,
    assetId: row.assetId,
    spaceId: row.spaceId,
    unitId: row.unitId,
    targetDepartmentId: row.targetDepartmentId,
  });
  const presented = presentLogAttachment({
    row: {
      ...row,
      department: null,
      catalogDefinition: {
        name: row.catalogDefinition.name,
        recommendedCadence: row.catalogDefinition.recommendedCadence,
      },
    },
    cycleLabelByKey: cycleLabelMap(cycleOptions),
    publishedCycleStableKeys: cycleOptions.map((c) => c.stableKey),
    todayKey,
    targetLabel: target?.title ?? null,
  });

  const backHref =
    row.targetKind === "ASSET" && row.assetId
      ? `/build/logs/targets/asset/${row.assetId}`
      : row.targetKind === "SPACE" && row.spaceId
        ? `/build/logs/targets/space/${row.spaceId}`
        : row.targetKind === "UNIT" && row.unitId
          ? `/build/logs/targets/unit/${row.unitId}`
          : row.targetKind === "DEPARTMENT" && row.targetDepartmentId
            ? `/admin/departments/${row.targetDepartmentId}`
            : "/build/logs?tab=attachments";

  const effectiveFromKey = presented.effectiveFromKey;
  const latest = await prisma.catalogLogDefinition.findFirst({
    where: { stableKey: row.catalogStableKey, status: "PUBLISHED", AND: ownerWhere },
    orderBy: { version: "desc" },
    select: { version: true },
  });

  return (
    <AttachmentEditForm
      key={`${row.id}-${row.status}`}
      resumeKey={resumeDateKey(effectiveFromKey, todayKey)}
      endKey={row.effectiveTo ? toServiceDateKey(row.effectiveTo) : null}
      attachmentId={row.id}
      catalogName={row.catalogDefinition.name}
      catalogVersion={row.catalogVersion}
      timingMode={row.timingMode}
      dailyWindows={row.dailyWindows.map((w) => ({
        label: w.label,
        startLocal: w.startLocal,
        endLocal: w.endLocal,
      }))}
      cycleStableKeys={row.cycleSelections.map((c) => c.cycleStableKey)}
      cycleOptions={cycleOptions}
      calendarCadence={row.calendarCadence}
      calendarDaysOfWeek={row.calendarDaysOfWeek}
      calendarDayOfMonth={row.calendarDayOfMonth}
      calendarDueTimeLocal={row.calendarDueTimeLocal}
      localDisplayLabel={row.localDisplayLabel}
      localInstructions={row.localInstructions}
      status={row.status}
      needsSetup={presented.needsSetup}
      needsSetupReason={presented.needsSetupReason}
      backHref={backHref}
      backLabel={target?.title ? `Back to ${target.title}` : "Back to Attached Logs"}
      targetTitle={target?.title ?? null}
      allowAdHoc={row.allowAdHoc}
      hasBecomeEffective={effectiveFromKey <= todayKey}
      effectiveFromKey={effectiveFromKey}
      todayKey={todayKey}
      updateAvailable={latest != null && latest.version > row.catalogVersion}
      latestCatalogVersion={latest?.version ?? null}
    />
  );
}
