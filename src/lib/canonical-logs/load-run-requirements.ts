/**
 * Load today's canonical Log requirements for RUN.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import { hasAtLeastRole } from "@/lib/access";
import { sessionUserIdForFk, type FacilitySession } from "@/lib/auth";
import { operationPeriodWhere, withOperatorPeriod } from "@/lib/department-authority/operator-period";
import { isFacilityAdministratorRole } from "@/lib/facility-admin";
import { resolveEvidenceAuthority } from "@/lib/operational-evidence/evidence-authority";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import {
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";


import { dedupeLocationLogRequirements } from "./log-operational-type-applicability";
import { loadPublishedCyclesForLogsOnDate } from "./load-published-cycles-for-logs";
import { parseCatalogEvidenceRules } from "./evidence-rules";
import { parseInspectionSections } from "./inspection-score";
import { parseCalculations, parseRepeatingGroups } from "./template-structure";
import { resolveLogRequirementsForAttachment } from "./resolve-log-requirements";
import { resolveAttachmentTargetLabel } from "./target-labels";
import {
  presentRunLogRequirement,
  type RunAdHocAttachmentView,
  type RunLogRequirementView,
  type UpcomingRunLogView,
} from "./run-presentation";
import { attachmentWhereOn, describeAttachmentStart, isUpcomingAttachment } from "./effective-from";

type Db = PrismaClient;

export type RunRecordAuthority = (
  session: FacilitySession,
  facilityId: string,
  departmentId: string,
) => Promise<{ canViewOwn: boolean; canViewLogBook: boolean }>;

type RunViewer = { partnerRead: true } | { partnerRead?: false; session: FacilitySession };

/** Completion is shared, but saved answers and links follow Log Book access.
 * Read only the permitted IDs, once per department across all displayed days.
 * Partners already passed the active department and logs.read checks upstream.
 */
export async function scopeRunRecordLinks(
  rows: RunLogRequirementView[],
  input: RunViewer & { client: Db; facilityId: string },
  now: Date,
  history: readonly { id: string; departmentId: string }[] = [],
  authority: RunRecordAuthority = resolveEvidenceAuthority,
): Promise<ReadonlySet<string>> {
  const grouped = new Map<string, Set<string>>();
  const add = (departmentId: string, id: string) => {
    const ids = grouped.get(departmentId) ?? new Set<string>();
    ids.add(id);
    grouped.set(departmentId, ids);
  };
  for (const row of rows) if (row.recordId) add(row.departmentId, row.recordId);
  for (const row of history) add(row.departmentId, row.id);
  const visible = new Set<string>();
  for (const [departmentId, ids] of grouped) {
    const { client, facilityId } = input;
    const session = input.partnerRead ? null : input.session;
    const permission = session?.uid && session.facilityId === facilityId
      ? await authority(session, facilityId, departmentId)
      : null;
    const owner = session?.authKind === "employee" && session.uid
      ? { recordedByEmployeeId: session.uid }
      : session && sessionUserIdForFk(session) ? { recordedByUserId: session.uid } : null;
    const all = input.partnerRead || permission?.canViewLogBook;
    if (!all && !(permission?.canViewOwn && owner)) continue;
    const period = session && isFacilityAdministratorRole(session.role)
      ? {}
      : await operationPeriodWhere(client, { facilityId, departmentId, at: now });
    const records = await client.operationalEvidenceRecord.findMany({
      where: withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
        facilityId, departmentId, id: { in: [...ids] },
        ...(all ? {} : owner),
      }, period),
      select: { id: true },
    });
    for (const record of records) visible.add(record.id);
  }
  for (const row of rows) {
    if (!row.recordId || visible.has(row.recordId)) continue;
    row.recordId = null;
    if (row.viewRecordHref && !row.openHref && !row.buildSettingsHref) row.primaryActionLabel = null;
    row.viewRecordHref = null;
    delete row.flagRevision;
  }
  return visible;
}

type RunLogLoadResult = {
  operationalDateKey: string;
  requirements: RunLogRequirementView[];
  adHocAttachments: RunAdHocAttachmentView[];
  upcoming: UpcomingRunLogView[];
  otherDepartmentNames: string[];
  timezone: string;
};

type RunLogLoadCommon = {
  client: Db;
  facilityId: string;
  now?: Date;
  /**
   * Team room ids. Omitted means the whole department, including targets that
   * are not a room. An empty set matches no space id, so room Records stay out.
   * A target without a space id remains on that unfiltered department read.
   */
  spaceIdFilter?: ReadonlySet<string>;
};

function spaceTargetWhere(spaceIdFilter: ReadonlySet<string> | undefined) {
  if (!spaceIdFilter) return {};
  return { spaceId: { in: [...spaceIdFilter] } };
}

/**
 * Internal callers may pass `departmentId: null` for All Departments.
 * Partner reads must use `{ partnerRead: true, departmentId: string }`.
 * A missing Department on that branch throws. It does not mean the whole Facility.
 */
export async function loadFacilityRunLogRequirements(
  input: RunLogLoadCommon &
    (
      | {
          session: FacilitySession;
          departmentId: string | null;
          partnerRead?: false;
          includeFlagRevisions?: boolean;
        }
      | {
          departmentId: string;
          partnerRead: true;
        }
    ),
): Promise<RunLogLoadResult> {
  if (input.partnerRead && !input.departmentId) {
    throw new Error("Partner Log reads require a Department.");
  }

  if (!isCanonicalLogsEnabled()) {
    return {
      operationalDateKey: toServiceDateKey(new Date()),
      requirements: [],
      adHocAttachments: [],
      upcoming: [],
      otherDepartmentNames: [],
      timezone: "UTC",
    };
  }

  const now = input.now ?? new Date();
  const timezone = await loadFacilityTimezone(input.client, input.facilityId);
  const operationalDateKey = toServiceDateKey(getFacilityServiceDate(timezone, now));
  const isManager = input.partnerRead ? false : hasAtLeastRole(input.session.role, "MANAGER");
  const todayDate = new Date(`${operationalDateKey}T00:00:00.000Z`);

  const attachments = await input.client.logAttachment.findMany({
    where: {
      facilityId: input.facilityId,
      ...(input.departmentId ? { departmentId: input.departmentId } : {}),
      ...attachmentWhereOn(todayDate),
      ...spaceTargetWhere(input.spaceIdFilter),
    },
    include: {
      dailyWindows: { orderBy: { displaySequence: "asc" } },
      cycleSelections: { orderBy: { displaySequence: "asc" } },
      catalogDefinition: {
        include: { fields: { orderBy: { displaySequence: "asc" } } },
      },
    },
  });

  const departmentIds = [
    ...new Set(
      [
        input.departmentId,
        ...attachments.map((a) => a.departmentId),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];

  const publishedCyclesByDepartment = new Map<string, Awaited<ReturnType<typeof loadPublishedCyclesForLogsOnDate>>>();
  for (const departmentId of departmentIds) {
    publishedCyclesByDepartment.set(
      departmentId,
      await loadPublishedCyclesForLogsOnDate({
        client: input.client,
        facilityId: input.facilityId,
        departmentId,
        operationalDateKey,
        timezone,
      }),
    );
  }

  const attachmentIds = attachments.map((a) => a.id);
  const existingRecords =
    attachmentIds.length === 0
      ? []
      : await input.client.operationalEvidenceRecord.findMany({
          where: {
            facilityId: input.facilityId,
            ...(input.departmentId ? { departmentId: input.departmentId } : {}),
            operationalDate: todayDate,
            logAttachmentId: { in: attachmentIds },
          },
          select: {
            id: true,
            requirementKey: true,
            logRequirementKey: true,
            status: true,
            ...(!input.partnerRead && input.includeFlagRevisions
              ? { updatedAt: true, synchronizedAt: true, followsRecordId: true }
              : {}),
          },
        });

  const requirements: RunLogRequirementView[] = [];
  const adHocAttachments: RunAdHocAttachmentView[] = [];
  const collected: ReturnType<typeof resolveLogRequirementsForAttachment> = [];
  const presented: Array<{
    requirement: (typeof collected)[number];
    catalogDefinitionName: string;
    localDisplayLabel: string | null;
    localInstructions: string | null;
    catalogInstructions: string | null;
    targetLabel: string;
    rules: ReturnType<typeof parseCatalogEvidenceRules>;
    sections: ReturnType<typeof parseInspectionSections>;
    passingScore: number | null;
    criticalFailureForcesFailure: boolean;
    repeatingGroups: ReturnType<typeof parseRepeatingGroups>;
    calculations: ReturnType<typeof parseCalculations>;
  }> = [];

  function catalogForResolve(attachment: (typeof attachments)[number]) {
    return {
      id: attachment.catalogDefinition.id,
      name: attachment.catalogDefinition.name,
      purposeType: attachment.catalogDefinition.purposeType,
      instructions: attachment.catalogDefinition.instructions,
      status: attachment.catalogDefinition.status,
      fields: attachment.catalogDefinition.fields.map((f) => ({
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
      })),
    };
  }

  for (const attachment of attachments) {
    const targetLabel =
      (
        await resolveAttachmentTargetLabel(input.client, {
          facilityId: input.facilityId,
          targetKind: attachment.targetKind,
          assetId: attachment.assetId,
          spaceId: attachment.spaceId,
          unitId: attachment.unitId,
          targetDepartmentId: attachment.targetDepartmentId,
          departmentId: attachment.departmentId,
        })
      )?.title ?? "Target";

    if ((attachment.timingMode === "AD_HOC" || attachment.allowAdHoc) &&
        attachment.catalogDefinition.status === "PUBLISHED") {
      const catalogName = attachment.catalogDefinition.name;
      adHocAttachments.push({
        attachmentId: attachment.id,
        departmentId: attachment.departmentId,
        displayName: attachment.localDisplayLabel?.trim() || catalogName,
        catalogDefinitionName: catalogName,
        targetLabel,
        startHref: `/staffing/logs/adhoc/${attachment.id}`,
      });
    }
    if (attachment.timingMode === "AD_HOC") continue;

    const resolved = resolveLogRequirementsForAttachment({
      attachment: {
        ...attachment,
        catalogDefinition: catalogForResolve(attachment),
      },
      operationalDateKey,
      now,
      facilityTimezone: timezone,
      publishedCycles: publishedCyclesByDepartment.get(attachment.departmentId) ?? [],
      existingRecords,
    });

    for (const req of resolved) {
      if (req.productState === "NEEDS_SETUP" && !isManager) continue;
      collected.push(req);
      presented.push({
        requirement: req,
        catalogDefinitionName: attachment.catalogDefinition.name,
        localDisplayLabel: attachment.localDisplayLabel,
        localInstructions: attachment.localInstructions,
        catalogInstructions: attachment.catalogDefinition.instructions,
        targetLabel,
        rules: parseCatalogEvidenceRules(attachment.catalogDefinition.rulesJson),
        sections: parseInspectionSections(attachment.catalogDefinition.sectionsJson),
        passingScore: attachment.catalogDefinition.passingScore,
        criticalFailureForcesFailure: attachment.catalogDefinition.criticalFailureForcesFailure,
        repeatingGroups: parseRepeatingGroups(attachment.catalogDefinition.repeatingGroupsJson),
        calculations: parseCalculations(attachment.catalogDefinition.calculationsJson),
      });
    }
  }

  // Carry the version already observed by Run rather than fetching one row per card line.
  const revisions = new Map<string, { key: string; version: string }>();
  if (!input.partnerRead && input.includeFlagRevisions) {
    for (const row of existingRecords) {
      if (row.followsRecordId === null && row.synchronizedAt && row.updatedAt &&
          row.requirementKey && row.requirementKey === row.logRequirementKey &&
          (row.status === "NEEDS_REVIEW" || row.status === "COMPLETED_WITH_CORRECTIVE_ACTION")) {
        revisions.set(row.id, { key: row.requirementKey, version: row.updatedAt.toISOString() });
      }
    }
  }
  const kept = new Set(dedupeLocationLogRequirements(collected).map((row) => row.requirementKey));
  for (const item of presented) {
    if (!kept.has(item.requirement.requirementKey)) continue;
    const presentedRow = presentRunLogRequirement({
      requirement: item.requirement,
      catalogDefinitionName: item.catalogDefinitionName,
      localDisplayLabel: item.localDisplayLabel,
      localInstructions: item.localInstructions,
      catalogInstructions: item.catalogInstructions,
      targetLabel: item.targetLabel,
      isManager,
      rules: item.rules,
      sections: item.sections,
      passingScore: item.passingScore,
      criticalFailureForcesFailure: item.criticalFailureForcesFailure,
      repeatingGroups: item.repeatingGroups,
      calculations: item.calculations,
    });
    const revision = presentedRow.recordId ? revisions.get(presentedRow.recordId) : null;
    if (revision && revision.key === presentedRow.requirementKey) presentedRow.flagRevision = revision.version;
    requirements.push(presentedRow);
  }

  await scopeRunRecordLinks(requirements, input, now);

  const upcomingRows = await input.client.logAttachment.findMany({
    where: {
      facilityId: input.facilityId,
      ...(input.departmentId ? { departmentId: input.departmentId } : {}),
      status: "ACTIVE",
      effectiveFrom: { gt: todayDate },
      ...spaceTargetWhere(input.spaceIdFilter),
    },
    orderBy: { effectiveFrom: "asc" },
    take: 24,
    select: {
      localDisplayLabel: true,
      effectiveFrom: true,
      effectiveTo: true,
      status: true,
      targetKind: true,
      assetId: true,
      spaceId: true,
      unitId: true,
      targetDepartmentId: true,
      catalogDefinition: { select: { name: true } },
    },
  });

  const upcoming: UpcomingRunLogView[] = [];
  for (const row of upcomingRows) {
    if (!isUpcomingAttachment(row, operationalDateKey)) continue;
    const fromKey = toServiceDateKey(row.effectiveFrom);
    const start = describeAttachmentStart({ effectiveFromKey: fromKey, todayKey: operationalDateKey });
    const targetLabel =
      (
        await resolveAttachmentTargetLabel(input.client, {
          facilityId: input.facilityId,
          targetKind: row.targetKind,
          assetId: row.assetId,
          spaceId: row.spaceId,
          unitId: row.unitId,
          targetDepartmentId: row.targetDepartmentId,
          departmentId: undefined,
        })
      )?.title ?? null;
    upcoming.push({
      displayName: row.localDisplayLabel?.trim() || row.catalogDefinition.name,
      startsOnLabel: start.startsOnLabel ?? start.effectiveLabel,
      targetLabel,
    });
  }

  let otherDepartmentNames: string[] = [];
  if (
    !input.partnerRead &&
    input.departmentId &&
    requirements.length === 0 &&
    adHocAttachments.length === 0 &&
    upcoming.length === 0
  ) {
    const { loadDepartmentVisibility } = await import("@/lib/department-authority/visibility");
    const visibility = await loadDepartmentVisibility(input.client, input.session, input.facilityId);
    const otherIds = visibility
      ? [...visibility.pageDepartmentIds].filter((id) => id !== input.departmentId)
      : null;
    const others = otherIds && otherIds.length === 0
      ? []
      : await input.client.logAttachment.findMany({
      where: {
        facilityId: input.facilityId,
        departmentId: otherIds ? { in: otherIds } : { not: input.departmentId },
        OR: [attachmentWhereOn(todayDate), { status: "ACTIVE", effectiveFrom: { gt: todayDate } }],
      },
      distinct: ["departmentId"],
      select: { departmentId: true, department: { select: { name: true } } },
      take: 8,
    });
    otherDepartmentNames = [
      ...new Set(others.map((row) => row.department?.name).filter((name): name is string => Boolean(name))),
    ];
  }

  return {
    operationalDateKey,
    requirements,
    adHocAttachments,
    upcoming,
    otherDepartmentNames,
    timezone,
  };
}

export async function loadRunLogRequirementByKey(input: {
  client: Db;
  session: FacilitySession;
  facilityId: string;
  attachmentId: string;
  requirementKey: string;
  now?: Date;
}): Promise<RunLogRequirementView | null> {
  const attachment = await input.client.logAttachment.findFirst({
    where: { id: input.attachmentId, facilityId: input.facilityId },
    select: { departmentId: true },
  });
  if (!attachment) return null;

  const bundle = await loadFacilityRunLogRequirements({
    client: input.client,
    session: input.session,
    facilityId: input.facilityId,
    departmentId: attachment.departmentId,
    now: input.now,
  });

  return bundle.requirements.find((r) => r.requirementKey === input.requirementKey) ?? null;
}
