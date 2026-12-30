/**
 * Canonical RUN Logs for a single Attachment target (Asset / Room / Unit / Department).
 * The requirement stays on that canonical target.
 * A room does not inherit Asset Logs, and Location Function does not add rooms.
 */

import { readDisplaySnapshot } from "@/lib/canonical-logs/snapshot";
import { loadDepartmentVisibility } from "@/lib/department-authority/visibility";
import {
  vendorPeriodIdOnDate, whereForOperationPeriod, withOperatorPeriod, type OperatorPeriodRow,
} from "@/lib/department-authority/operator-period";
import { attachmentHistoryReliability, catalogDefinitionForHistory } from "@/lib/operational-review/historical-attachment";
import type { ReviewAttachmentSegmentFact } from "@/lib/operational-review/types";
import type { LogAttachmentTargetKind, PrismaClient } from "@prisma/client";

import { hasAtLeastRole } from "@/lib/access";
import type { FacilitySession } from "@/lib/auth";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { parseInspectionSections } from "@/lib/canonical-logs/inspection-score";
import { dayBefore } from "@/lib/operational-cycles/cycle-lifecycle";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";

import {
  enumerateServiceDateKeys,
  projectLogExpectationHistory,
} from "./expectation-history";
import { presentHistoryTable, type TargetRunLogHistoryTable } from "./history-presentation";
import { scopeRunRecordLinks, type RunRecordAuthority } from "./load-run-requirements";
import { loadPublishedCyclesForLogsDateRange } from "./load-published-cycles-for-logs";
import { groupLogicalLogAttachments } from "./logical-attachment";
import { dedupeLocationLogRequirements } from "./log-operational-type-applicability";
import {
  resolveLogRequirementsForAttachment,
  type LogAttachmentForResolve,
  type PublishedCycleForLogs,
} from "./resolve-log-requirements";
import {
  presentRunLogRequirement,
  type RunAdHocAttachmentView,
  type RunLogRequirementView,
  type UpcomingRunLogView,
} from "./run-presentation";
import { resolveAttachmentTargetLabel } from "./target-labels";
import { attachmentAppliesOn, describeAttachmentStart, isUpcomingAttachment } from "./effective-from";

const attachmentInclude = {
  dailyWindows: { orderBy: { displaySequence: "asc" as const } },
  cycleSelections: { orderBy: { displaySequence: "asc" as const } },
  catalogDefinition: {
    include: { fields: { orderBy: { displaySequence: "asc" as const } } },
  },
};

export type RunTargetRef = {
  kind: Exclude<LogAttachmentTargetKind, "FACILITY">;
  id: string;
};

export type TargetRunLogsView = {
  operationalDateKey: string;
  targetKind: RunTargetRef["kind"];
  targetLabel: string;
  emptyLabel: string;
  requirements: RunLogRequirementView[];
  adHocAttachments: RunAdHocAttachmentView[];
  upcoming: UpcomingRunLogView[];
  history: TargetRunLogHistoryTable[];
  buildHref: string;
};

/** Direct-target where clause — Room never includes Asset attachments. */
export function targetRunAttachmentWhere(
  facilityId: string,
  target: RunTargetRef,
): {
  facilityId: string;
  targetKind: RunTargetRef["kind"];
  assetId?: string;
  spaceId?: string;
  unitId?: string;
  targetDepartmentId?: string;
} {
  switch (target.kind) {
    case "ASSET":
      return { facilityId, targetKind: "ASSET", assetId: target.id };
    case "SPACE":
      return { facilityId, targetKind: "SPACE", spaceId: target.id };
    case "UNIT":
      return { facilityId, targetKind: "UNIT", unitId: target.id };
    case "DEPARTMENT":
      return { facilityId, targetKind: "DEPARTMENT", targetDepartmentId: target.id };
  }
}

export function targetRunBuildHref(target: RunTargetRef): string {
  switch (target.kind) {
    case "ASSET":
      return `/build/logs/targets/asset/${target.id}`;
    case "SPACE":
      return `/build/logs/targets/space/${target.id}`;
    case "UNIT":
      return `/build/logs/targets/unit/${target.id}`;
    case "DEPARTMENT":
      return `/admin/departments/${target.id}`;
  }
}

function emptyLabelFor(kind: RunTargetRef["kind"]): string {
  switch (kind) {
    case "ASSET":
      return "No Logs due on this asset today.";
    case "SPACE":
      return "No Logs due in this room today.";
    case "UNIT":
      return "No Logs due on this unit today.";
    case "DEPARTMENT":
      return "No Logs due for this department today.";
  }
}

function catalogForResolve(def: {
  id: string;
  name: string;
  purposeType: LogAttachmentForResolve["catalogDefinition"]["purposeType"];
  instructions: string | null;
  status: LogAttachmentForResolve["catalogDefinition"]["status"];
  fields: Array<{
    fieldKey: string;
    label: string;
    fieldType: LogAttachmentForResolve["catalogDefinition"]["fields"][number]["fieldType"];
    isRequired: boolean;
    displaySequence: number;
    helpText: string | null;
    unitLabel: string | null;
    minNumber: number | null;
    maxNumber: number | null;
    allowedSelections: string[];
    correctiveActionTrigger: boolean;
    correctiveActionRequired: boolean;
    sectionKey?: string | null;
    scoreWeight?: number | null;
    critical?: boolean;
    creditValues?: string[];
  }>;
}): LogAttachmentForResolve["catalogDefinition"] {
  return {
    id: def.id,
    name: def.name,
    purposeType: def.purposeType,
    instructions: def.instructions,
    status: def.status,
    fields: def.fields.map((f) => ({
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

async function targetExists(
  client: PrismaClient,
  facilityId: string,
  target: RunTargetRef,
): Promise<boolean> {
  switch (target.kind) {
    case "ASSET":
      return Boolean(
        await client.asset.findFirst({
          where: { id: target.id, unit: { facilityId } },
          select: { id: true },
        }),
      );
    case "SPACE":
      return Boolean(
        await client.unitSpace.findFirst({
          where: { id: target.id, facilityId },
          select: { id: true },
        }),
      );
    case "UNIT":
      return Boolean(
        await client.unit.findFirst({
          where: { id: target.id, facilityId },
          select: { id: true },
        }),
      );
    case "DEPARTMENT":
      return Boolean(
        await client.department.findFirst({
          where: { id: target.id, facilityId },
          select: { id: true },
        }),
      );
  }
}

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

export async function loadTargetRunLogs(input: {
  client: PrismaClient;
  session: FacilitySession;
  facilityId: string;
  target: RunTargetRef;
  historyDays?: number;
  now?: Date;
}, authority?: RunRecordAuthority): Promise<TargetRunLogsView | null> {
  if (!isCanonicalLogsEnabled()) return null;
  if (input.session.facilityId !== input.facilityId || !hasAtLeastRole(input.session.role, "STAFF")) return null;
  const visibility = await loadDepartmentVisibility(input.client, input.session, input.facilityId);
  if (visibility && input.target.kind === "DEPARTMENT" && !visibility.pageDepartmentIds.has(input.target.id)) return null;
  if (!(await targetExists(input.client, input.facilityId, input.target))) return null;

  const now = input.now ?? new Date();
  const timezone = await loadFacilityTimezone(input.client, input.facilityId);
  const todayKey = toServiceDateKey(getFacilityServiceDate(timezone, now));
  const historyDays = Math.min(Math.max(input.historyDays ?? 14, 1), 31);
  let fromKey = todayKey;
  for (let i = 1; i < historyDays; i += 1) fromKey = dayBefore(fromKey);

  const targetLabel =
    (
      await resolveAttachmentTargetLabel(input.client, {
        facilityId: input.facilityId,
        targetKind: input.target.kind,
        assetId: input.target.kind === "ASSET" ? input.target.id : null,
        spaceId: input.target.kind === "SPACE" ? input.target.id : null,
        unitId: input.target.kind === "UNIT" ? input.target.id : null,
        targetDepartmentId: input.target.kind === "DEPARTMENT" ? input.target.id : null,
      })
    )?.title ?? input.target.kind;

  const emptyView = (): TargetRunLogsView => ({
    operationalDateKey: todayKey,
    targetKind: input.target.kind,
    targetLabel,
    emptyLabel: emptyLabelFor(input.target.kind),
    requirements: [],
    adHocAttachments: [],
    upcoming: [],
    history: [],
    buildHref: targetRunBuildHref(input.target),
  });

  const rows = await input.client.logAttachment.findMany({
    where: {
      ...targetRunAttachmentWhere(input.facilityId, input.target),
      ...(visibility ? { departmentId: { in: [...visibility.pageDepartmentIds] } } : {}),
    },
    include: attachmentInclude,
  });
  if (rows.length === 0) return emptyView();

  const isManager = hasAtLeastRole(input.session.role, "MANAGER");
  const coveringToday = rows.filter((row) => attachmentAppliesOn(row, todayKey));
  const upcoming: UpcomingRunLogView[] = rows
    .filter((row) => isUpcomingAttachment(row, todayKey))
    .map((row) => {
      const fromKey = toServiceDateKey(row.effectiveFrom);
      const start = describeAttachmentStart({ effectiveFromKey: fromKey, todayKey });
      return {
        displayName: row.localDisplayLabel?.trim() || row.catalogDefinition.name,
        startsOnLabel: start.startsOnLabel ?? start.effectiveLabel,
        targetLabel: null,
      };
    });

  const dateKeys = enumerateServiceDateKeys(fromKey, todayKey);
  const departmentIds = [...new Set(rows.map((row) => row.departmentId))];
  const operator = visibility ? await input.client.facility.findUnique({
    where: { id: input.facilityId }, select: { organizationId: true },
  }) : null;
  if (visibility && !operator?.organizationId) return null;
  const periods = visibility ? await input.client.departmentOperatorRelationship.findMany({
    where: { departmentId: { in: departmentIds }, department: { facilityId: input.facilityId } },
    select: { id: true, departmentId: true, organizationId: true, effectiveFrom: true, effectiveTo: true },
  }) : [];
  const scopes = departmentIds.map((departmentId) => {
    const assignments = rows.filter((r) => r.departmentId === departmentId);
    const { dates, period } = targetHistoryPeriod(
      dateKeys, todayKey, operator?.organizationId ?? null, periods.filter((p) => p.departmentId === departmentId),
    );
    return { departmentId, assignments, dates, period, ids: assignments.map((row) => row.id) };
  });

  const evidence = await input.client.operationalEvidenceRecord.findMany({
    where: {
      facilityId: input.facilityId,
      OR: scopes.map(({ departmentId, dates, period, ids }) => withOperatorPeriod({
        departmentId,
        logAttachmentId: { in: ids },
        operationalDate: { in: dates.map((day) => facilityLocalDateToServiceDate(day)) },
      }, period)),
    },
    orderBy: [{ occurredAt: "desc" }, { recordedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      departmentId: true,
      logAttachmentId: true,
      followsRecordId: true,
      scheduleKind: true,
      occurredAt: true,
      requirementKey: true,
      logRequirementKey: true,
      status: true,
      operationalDate: true,
      catalogDefinitionId: true,
      templateVersion: true,
      templateSnapshotJson: true,
      outOfStandard: true,
      values: {
        select: { valueNumber: true, fieldType: true, fieldKey: true },
        orderBy: { fieldKey: "asc" },
      },
    },
  });

  // Only closed service dates can be waived. Never expose a reason, actor or waiver identifier on staff pages.
  const closed = scopes.filter((scope) => scope.dates.some((day) => day < todayKey));
  const waivers = closed.length ? await input.client.operationalRecordWaiver.findMany({
    where: {
      facilityId: input.facilityId,
      OR: closed.map(({ departmentId, dates, assignments, ids }) => ({
        departmentId,
        operationalDate: { in: dates.filter((day) => day < todayKey).map((day) => facilityLocalDateToServiceDate(day)) },
        OR: [
          { logAttachmentId: { in: ids } },
          // Old key-only rows still must match the exact dated requirement in the projector.
          { logAttachmentId: null, OR: assignments.map((row) => ({
            requirementKey: { startsWith: `${row.stableKey}|` },
          })) },
        ],
      })),
    },
    select: { departmentId: true, logAttachmentId: true, requirementKey: true, operationalDate: true },
  }).catch(() => null) : [];
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" });
  const submissions = evidence.map((row) => {
    const numeric = row.values.find((v) => v.valueNumber != null);
    const captured = readDisplaySnapshot(row.templateSnapshotJson);
    const field = captured?.catalog.fields?.find((f) => f.fieldKey === numeric?.fieldKey);
    return {
      id: row.id,
      logAttachmentId: row.logAttachmentId,
      followsRecordId: row.followsRecordId,
      scheduleKind: row.scheduleKind,
      timeLabel: row.occurredAt ? clock.format(row.occurredAt) : undefined,
      requirementKey: row.requirementKey,
      logRequirementKey: row.logRequirementKey,
      status: row.status,
      operationalDateKey: toServiceDateKey(row.operationalDate),
      catalogVersion: row.templateVersion,
      valueNumber: numeric?.valueNumber ?? null,
      unitLabel: field?.unitLabel ?? null,
      outOfStandard: row.outOfStandard,
    };
  });

  const cyclesByDepartment = new Map<string, Record<string, PublishedCycleForLogs[]>>();
  for (const departmentId of departmentIds) {
    cyclesByDepartment.set(
      departmentId,
      await loadPublishedCyclesForLogsDateRange({
        client: input.client,
        facilityId: input.facilityId,
        departmentId,
        fromDateKey: fromKey,
        toDateKey: todayKey,
        timezone,
      }),
    );
  }

  const todayEvidence = evidence.filter((e) => toServiceDateKey(e.operationalDate) === todayKey);
  const requirements: RunLogRequirementView[] = [];
  const collected: ReturnType<typeof resolveLogRequirementsForAttachment> = [];
  const presented: Array<{
    requirement: (typeof collected)[number];
    catalogDefinitionName: string;
    localDisplayLabel: string | null;
    localInstructions: string | null;
    catalogInstructions: string | null;
    sections: ReturnType<typeof parseInspectionSections>;
    passingScore: number | null;
    criticalFailureForcesFailure: boolean;
  }> = [];
  const adHocAttachments: RunAdHocAttachmentView[] = [];

  for (const attachment of coveringToday) {
    const catalogName = attachment.catalogDefinition.name;
    if ((attachment.timingMode === "AD_HOC" || attachment.allowAdHoc) &&
        attachment.catalogDefinition.status === "PUBLISHED") {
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

    const todayCycles = cyclesByDepartment.get(attachment.departmentId)?.[todayKey] ?? [];
    const resolved = resolveLogRequirementsForAttachment({
      attachment: {
        ...attachment,
        catalogDefinition: catalogForResolve(attachment.catalogDefinition),
      },
      operationalDateKey: todayKey,
      now,
      facilityTimezone: timezone,
      publishedCycles: todayCycles,
      existingRecords: todayEvidence,
    });

    for (const req of resolved) {
      if (req.productState === "NEEDS_SETUP" && !isManager) continue;
      collected.push(req);
      presented.push({
        requirement: req,
        catalogDefinitionName: catalogName,
        localDisplayLabel: attachment.localDisplayLabel,
        localInstructions: attachment.localInstructions,
        catalogInstructions: attachment.catalogDefinition.instructions,
        sections: parseInspectionSections(attachment.catalogDefinition.sectionsJson),
        passingScore: attachment.catalogDefinition.passingScore,
        criticalFailureForcesFailure: attachment.catalogDefinition.criticalFailureForcesFailure,
      });
    }
  }

  const kept = new Set(dedupeLocationLogRequirements(collected).map((row) => row.requirementKey));
  for (const item of presented) {
    if (!kept.has(item.requirement.requirementKey)) continue;
    requirements.push(
      presentRunLogRequirement({
        ...item,
        targetLabel,
        isManager,
      }),
    );
  }

  const visibleRecordIds = await scopeRunRecordLinks(requirements, input, now, evidence, authority);

  const history: TargetRunLogHistoryTable[] = [];
  for (const scope of scopes) {
    const departmentWaivers = waivers?.filter((row) => row.departmentId === scope.departmentId).map((row) => ({
      ...row, operationalDateKey: toServiceDateKey(row.operationalDate),
    }));
    for (const group of groupLogicalLogAttachments(scope.assignments)) {
      const ids = new Set([group.current.id, ...group.prior.map((row) => row.id)]);
      const current = scope.assignments.find((row) => row.id === group.current.id)!;
      const segments: ReviewAttachmentSegmentFact[] = scope.assignments.filter((row) => ids.has(row.id)).map((row) => ({
        ...row, catalogDefinition: catalogForResolve(row.catalogDefinition),
      }));
      // Use the same schedule proof as Audit. Keep actuals visible independently on uncertain days.
      const uncertainDates = new Set<string>();
      const submissionsHere = submissions.filter((record) => record.logAttachmentId && ids.has(record.logAttachmentId));
      const days = scope.dates.flatMap((day) => {
        const proof = attachmentHistoryReliability({
          segments, lineageSegments: segments, serviceDateKey: day, timezone,
        });
        if (proof.status === "unavailable") uncertainDates.add(day);
        return projectLogExpectationHistory({
          segments: proof.status === "reliable" ? [catalogDefinitionForHistory(proof.covering)] : [],
          fromDateKey: day, toDateKey: day, todayKey, now, facilityTimezone: timezone,
          publishedCycles: cyclesByDepartment.get(scope.departmentId)?.[day] ?? [],
          submissions: submissionsHere,
          waivers: departmentWaivers,
        });
      });
      history.push(presentHistoryTable(
        current.localDisplayLabel?.trim() || current.catalogDefinition.name, current.timingMode, days,
        {
          lineageKey: JSON.stringify([scope.departmentId, group.lineageKey]),
          visibleRecordIds,
          waiversUnavailable: waivers == null,
          uncertainDates,
        },
      ));
    }
  }

  return {
    operationalDateKey: todayKey,
    targetKind: input.target.kind,
    targetLabel,
    emptyLabel: emptyLabelFor(input.target.kind),
    requirements,
    adHocAttachments,
    upcoming,
    history,
    buildHref: targetRunBuildHref(input.target),
  };
}
