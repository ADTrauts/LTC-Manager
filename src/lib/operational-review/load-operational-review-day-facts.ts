/**
 * Batched date-effective reads for one facility service day.
 * Composer owns comparison. This module owns queries.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import type { AppRole } from "@/lib/access";
import { loadRecordHistoryScope } from "@/lib/audit/record-history-scope";

import { scoreInspectionSnapshotJson } from "@/lib/canonical-logs/inspection-score";
import { readOperationalEvidence } from "@/lib/operational-review/evidence-snapshot";
import { catalogPurposeForResolve } from "@/lib/operational-review/review-fact-maps";
import { selectAuthoritativeLegacyMilestones } from "@/lib/dietary/meal-timing";
import { loadPublishedCyclesForDate } from "@/lib/operational-cycles/load-published-cycles";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { loadPublishedCyclesForLogsOnDate } from "@/lib/canonical-logs/load-published-cycles-for-logs";
import { loadReviewMenuFacts } from "@/lib/menu-runtime-db";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  loadFacilityTimezone,
  resolveFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { coverageCallOffQueryDates } from "@/lib/scheduling/call-off-window";

import { reconstructReviewKeyPoints, reviewCyclesForServiceDate } from "./key-point-history";
import { mapReviewCoverageTemplates, readReviewRows } from "./review-fact-maps";
import { operationalReviewSpaceWhere } from "./review-space-scope";
import type {
  OperationalReviewDayFacts,
  ReviewAttachmentSegmentFact,
  ReviewAssignmentFact,
  ReviewCoverageEpisodeFact,
  ReviewEvidenceRecordFact,
} from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

const ATTACHMENT_INCLUDE = {
  dailyWindows: { orderBy: { displaySequence: "asc" as const } },
  cycleSelections: { orderBy: { displaySequence: "asc" as const } },
  catalogDefinition: {
    include: { fields: { orderBy: { displaySequence: "asc" as const } } },
  },
} as const;

export async function loadOperationalReviewDayFacts(input: {
  client: Db;
  facilityId: string;
  serviceDate: string;
  departmentId?: string | null;
  now?: Date;
  /** Partner Review omits facts that have no Department owner. */
  omitFacilityWideFacts?: boolean;
  /** A complete department audit supplies the Records domain for this request. */
  recordsProvided?: boolean;
  viewerRole?: AppRole;
}): Promise<OperationalReviewDayFacts> {
  if (input.omitFacilityWideFacts && !input.departmentId) {
    throw new Error("Partner Review requires one Department.");
  }
  const now = input.now ?? new Date();
  const timezone = resolveFacilityTimezone(
    await loadFacilityTimezone(input.client as PrismaClient, input.facilityId),
  );
  const todayKey = toServiceDateKey(getFacilityServiceDate(timezone, now));
  const serviceDate = facilityLocalDateToServiceDate(input.serviceDate);

  const [facility, departments, spaces, unitRead] = await Promise.all([
    input.client.facility.findFirst({
      where: { id: input.facilityId },
      select: { id: true, displayName: true, timezone: true },
    }),
    input.client.department.findMany({
      where: {
        facilityId: input.facilityId,
        isActive: true,
        ...(input.departmentId ? { id: input.departmentId } : {}),
      },
      select: { id: true, name: true, key: true },
      orderBy: { sortOrder: "asc" },
    }),
    input.client.unitSpace.findMany({
      where: operationalReviewSpaceWhere(input.facilityId, input.departmentId),
      select: {
        id: true,
        name: true,
        unitId: true,
        unit: { select: { id: true, name: true, unitType: true } },
        responsibilities: { select: { departmentId: true } },
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
    readReviewRows(() => input.client.unit.findMany({
      where: {
        facilityId: input.facilityId,
        isActive: true,
        ...(input.departmentId
          ? { departmentResponsibilities: { some: { departmentId: input.departmentId } } }
          : {}),
      },
      select: {
        id: true,
        name: true,
        unitType: true,
        departmentResponsibilities: { select: { departmentId: true } },
      },
    })),
  ]);
  const units = unitRead.rows;
  const unitHistoryUnavailable = unitRead.failed;

  if (!facility) {
    throw new Error("Facility not found.");
  }

  const departmentIds = departments.map((row) => row.id);
  const history = input.recordsProvided ? null : await loadRecordHistoryScope(input.client, {
    facilityId: input.facilityId, departmentIds, todayKey, dates: [input.serviceDate],
    viewerRole: input.omitFacilityWideFacts ? undefined : input.viewerRole,
  });
  const visibleSpaceIds = new Set(spaces.map((row) => row.id));
  // Failure of any required source invalidates the timing batch. Never infer
  // missed service from the other two reads. Preserve unrelated report domains.
  let timingUnavailable = false;
  function timingReadFailed(): never[] {
    timingUnavailable = true;
    return [];
  }

  const [
    attachments,
    evidenceRead,
    templateRead,
    planRead,
    assignmentRead,
    scheduleRead,
    serveryEvents,
    keyTimes,
    keyPointActuals,
    timingAdjustments,
    assetIssues,
    legacyCount,
  ] = await Promise.all([
    input.recordsProvided ? [] : input.client.logAttachment.findMany({
      where: {
        facilityId: input.facilityId,
        ...(input.departmentId ? { departmentId: input.departmentId } : {}),
      },
      include: ATTACHMENT_INCLUDE,
    }),
    input.recordsProvided ? { rows: [], unavailable: false } : readOperationalEvidence(() => input.client.operationalEvidenceRecord.findMany({
      where: {
        ...history?.evidenceWhere,
        facilityId: input.facilityId,
        operationalDate: serviceDate,
        ...(input.departmentId ? { departmentId: input.departmentId } : {}),
      },
      select: {
        id: true,
        logAttachmentId: true,
        attachmentStableKey: true,
        requirementKey: true,
        logRequirementKey: true,
        status: true,
        operationalDate: true,
        templateVersion: true,
        catalogDefinition: { select: { stableKey: true } },
        departmentId: true,
        spaceId: true,
        unitId: true,
        occurredAt: true,
        recordedAt: true,
        outOfStandard: true,
        templateSnapshotJson: true,
        followsRecordId: true,
        correctiveActionText: true,
        recordedByLabel: true,
        placeLabelSnapshot: true,
        corrections: true,
        values: {
          select: {
            fieldKey: true,
            fieldType: true,
            valueNumber: true,
            valueText: true,
            valueBoolean: true,
            valueSelections: true,
            groupKey: true,
            outOfStandard: true,
          },
          orderBy: { fieldKey: "asc" },
        },
      },
    })),
    departmentIds.length === 0
      ? Promise.resolve({ rows: [], failed: false })
      : readReviewRows(() => input.client.operationalAssignmentTemplate.findMany({
          where: {
            facilityId: input.facilityId,
            departmentId: { in: departmentIds },
            status: { in: ["PUBLISHED", "RETIRED"] },
          },
          include: {
            items: {
              orderBy: { sortOrder: "asc" },
              select: {
                id: true,
                roleKey: true,
                roleLabel: true,
                requiredCount: true,
                unitId: true,
                spaceId: true,
                applicableOperationalCycleStableKeys: true,
              },
            },
          },
        })),
    departmentIds.length === 0
      ? Promise.resolve({ rows: [], failed: false })
      : readReviewRows(() => input.client.operationalAssignmentPlan.findMany({
          where: {
            facilityId: input.facilityId,
            departmentId: { in: departmentIds },
            serviceDate,
          },
          select: { departmentId: true, status: true },
        })),
    readReviewRows(() => input.client.operationalAssignment.findMany({
      where: {
        facilityId: input.facilityId,
        serviceDate,
        ...(input.departmentId ? { departmentId: input.departmentId } : {}),
      },
      select: {
        id: true,
        departmentId: true,
        roleKey: true,
        status: true,
        unitId: true,
        startsAt: true,
        endsAt: true,
        employeeId: true,
        employee: { select: { firstName: true, lastName: true } },
        locations: { select: { unitSpaceId: true } },
      },
    })),
    readReviewRows(() => input.client.scheduleEntry.findMany({
      where: {
        date: { in: coverageCallOffQueryDates(input.serviceDate) },
        employee: { facilityId: input.facilityId },
        ...(input.departmentId ? { departmentId: input.departmentId } : {}),
      },
      select: {
        id: true,
        date: true,
        employeeId: true,
        departmentId: true,
        shift: true,
        plannedStart: true,
        plannedEnd: true,
        calledOffAt: true,
        callOffReason: true,
        employee: { select: { firstName: true, lastName: true } },
      },
    })),
    input.omitFacilityWideFacts
      ? Promise.resolve([])
      : Promise.resolve([] as Array<{
          unitId: string;
          mealType: string;
          mealServiceReadyAt: Date | null;
          readyRecordedAt: Date | null;
          mealServiceStartedAt: Date | null;
          startedRecordedAt: Date | null;
          entries: Array<{ milestone: string; occurredAt: Date; recordedAt: Date; kind: string }>;
        }>),
    departmentIds.length === 0
      ? Promise.resolve([])
      : input.client.operationalCycleKeyTimeDayExpectation.findMany({
          where: {
            facilityId: input.facilityId,
            departmentId: { in: departmentIds },
            serviceDate,
          },
          select: {
            id: true,
            departmentId: true,
            serviceDate: true,
            cycleId: true,
            cycleStableKey: true,
            cycleVersion: true,
            cycleLabel: true,
            parentCycleLabel: true,
            displayPath: true,
            keyTimeGroupId: true,
            spaceId: true,
            configuredDueLocal: true,
            adjustedDueLocal: true,
            adjustedAt: true,
          },
        }).catch(timingReadFailed),
    departmentIds.length === 0
      ? Promise.resolve([])
      : input.client.operationalCycleKeyPointActual.findMany({
          where: {
            facilityId: input.facilityId,
            departmentId: { in: departmentIds },
            serviceDate,
          },
          select: {
            id: true,
            departmentId: true,
            serviceDate: true,
            cycleId: true,
            spaceId: true,
            cycleStableKey: true,
            cycleVersion: true,
            actualLocal: true,
            recordedAt: true,
            correctsActualId: true,
          },
          orderBy: { recordedAt: "asc" },
        }).catch(timingReadFailed),
    departmentIds.length === 0
      ? Promise.resolve([])
      : input.client.operationalCycleTimingAdjustment.findMany({
          where: {
            facilityId: input.facilityId,
            departmentId: { in: departmentIds },
            serviceDate,
          },
          select: {
            departmentId: true,
            serviceDate: true,
            cycleId: true,
            adjustedDueLocal: true,
            recordedAt: true,
          },
        }).catch(timingReadFailed),
    input.client.assetIssue.findMany({
      where: {
        facilityId: input.facilityId,
        observedAt: {
          gte: serviceDate,
          lt: new Date(serviceDate.getTime() + 24 * 60 * 60 * 1000),
        },
        operationalImpact: { in: ["SERVICE_AT_RISK", "EQUIPMENT_UNAVAILABLE"] },
        ...(input.departmentId ? { departmentId: input.departmentId } : {}),
      },
      select: {
        id: true,
        spaceId: true,
        operationalImpact: true,
        observedAt: true,
      },
    }),
    input.omitFacilityWideFacts
      ? Promise.resolve(0)
      : Promise.resolve(0),
  ]);

  const templates = templateRead.rows;
  const plans = planRead.rows;
  const assignments = assignmentRead.rows;
  const scheduleEntries = scheduleRead.rows;
  const coverageSourcesUnavailable =
    templateRead.failed || planRead.failed || assignmentRead.failed || scheduleRead.failed;
  const assignmentIds = assignments.map((row) => row.id);
  let assignmentHistoryUnavailable = false;
  let locationEvents: Array<{ assignmentId: string | null; priorValuesJson: string | null; newValuesJson: string | null }> = [];
  if (assignmentIds.length > 0) {
    try {
      locationEvents = await input.client.operationalAssignmentEvent.findMany({
        where: {
          facilityId: input.facilityId,
          assignmentId: { in: assignmentIds },
          eventType: { in: ["UPDATED", "REASSIGNED"] },
        },
        select: { assignmentId: true, priorValuesJson: true, newValuesJson: true },
      });
    } catch {
      assignmentHistoryUnavailable = true;
      locationEvents = [];
    }
  }
  let episodeHistoryUnavailable = false;
  let coverageEpisodes: ReviewCoverageEpisodeFact[] = [];
  const episodeReader = (input.client as {
    coverageEpisode?: { findMany: (query: unknown) => Promise<Array<{
      id: string;
      departmentId: string;
      spaceId: string;
      responsibility: string;
      cycleStableKey: string;
      serviceDate: Date;
      closeReason: "RESTORED" | "SERVICE_WINDOW_ENDED" | "REQUIREMENT_REMOVED" | null;
      openingState: string;
    }>> };
  }).coverageEpisode?.findMany;
  if (episodeReader) {
    try {
      const rows = await episodeReader({
        where: {
          facilityId: input.facilityId,
          serviceDate,
          ...(input.departmentId ? { departmentId: input.departmentId } : {}),
        },
        select: {
          id: true,
          departmentId: true,
          spaceId: true,
          responsibility: true,
          cycleStableKey: true,
          serviceDate: true,
          closeReason: true,
          openingState: true,
        },
      });
      coverageEpisodes = rows.map((row) => ({
        id: row.id,
        departmentId: row.departmentId,
        spaceId: row.spaceId,
        responsibility: row.responsibility,
        cycleStableKey: row.cycleStableKey,
        serviceDateKey: toServiceDateKey(row.serviceDate),
        closeReason: row.closeReason,
        openingState: row.openingState,
      }));
    } catch {
      episodeHistoryUnavailable = true;
      coverageEpisodes = [];
    }
  }
  const changedAssignmentIds = new Set(
    locationEvents
      .filter((row) => {
        const prior = row.priorValuesJson ?? "";
        const next = row.newValuesJson ?? "";
        return /unitSpaceId|locations|spaceId/i.test(`${prior}${next}`);
      })
      .map((row) => row.assignmentId)
      .filter((id): id is string => Boolean(id)),
  );

  const attachmentSegments: ReviewAttachmentSegmentFact[] = attachments.map((row) => ({
    id: row.id,
    stableKey: row.stableKey,
    facilityId: row.facilityId,
    departmentId: row.departmentId,
    catalogStableKey: row.catalogStableKey,
    catalogVersion: row.catalogVersion,
    status: row.status,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
    timingMode: row.timingMode,
    allowAdHoc: row.allowAdHoc,
    calendarCadence: row.calendarCadence,
    calendarDaysOfWeek: row.calendarDaysOfWeek,
    calendarDayOfMonth: row.calendarDayOfMonth,
    calendarDueTimeLocal: row.calendarDueTimeLocal,
    localDisplayLabel: row.localDisplayLabel,
    localInstructions: row.localInstructions,
    targetKind: row.targetKind,
    assetId: row.assetId,
    spaceId: row.spaceId,
    unitId: row.unitId,
    targetDepartmentId: row.targetDepartmentId,
    dailyWindows: row.dailyWindows.map((window) => ({
      label: window.label,
      startLocal: window.startLocal,
      endLocal: window.endLocal,
      displaySequence: window.displaySequence,
    })),
    cycleSelections: row.cycleSelections.map((sel) => ({
      cycleStableKey: sel.cycleStableKey,
      displaySequence: sel.displaySequence,
    })),
    catalogDefinition: {
      id: row.catalogDefinition.id,
      name: row.catalogDefinition.name,
      purposeType: catalogPurposeForResolve(row.catalogDefinition.purposeType),
      instructions: row.catalogDefinition.instructions,
      status: row.catalogDefinition.status,
      fields: row.catalogDefinition.fields.map((field) => ({
        fieldKey: field.fieldKey,
        label: field.label,
        fieldType: field.fieldType,
        isRequired: field.isRequired,
        displaySequence: field.displaySequence,
        helpText: field.helpText,
        unitLabel: field.unitLabel,
        minNumber: field.minNumber,
        maxNumber: field.maxNumber,
        allowedSelections: field.allowedSelections,
        correctiveActionTrigger: field.correctiveActionTrigger,
        correctiveActionRequired: field.correctiveActionRequired,
      })),
    },
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
  }));

  const evidence = evidenceRead.rows;
  const evidenceRecords: ReviewEvidenceRecordFact[] = evidence.map((row) => {
    const numeric = row.values.find((value) => value.valueNumber != null);
    return {
      id: row.id,
      requirementKey: row.requirementKey,
      logRequirementKey: row.logRequirementKey,
      followsRecordId: row.followsRecordId,
      status: row.status,
      operationalDateKey: toServiceDateKey(row.operationalDate),
      catalogVersion: row.templateVersion,
      valueNumber: numeric?.valueNumber ?? null,
      unitLabel: null,
      outOfStandard: row.outOfStandard,
      inspection: (() => {
        const score = scoreInspectionSnapshotJson({
          templateSnapshotJson: row.templateSnapshotJson,
          values: row.values,
        });
        if (!score) return null;
        return {
          percentage: score.percentage,
          outcome: score.outcome,
          criticalFailureCount: score.criticalFailures.length,
          exceptionCount: score.exceptions.length,
        };
      })(),
      departmentId: row.departmentId,
      logAttachmentId: row.logAttachmentId,
      attachmentStableKey: row.attachmentStableKey,
      catalogStableKey: row.catalogDefinition?.stableKey ?? null,
      spaceId: row.spaceId,
      unitId: row.unitId,
      occurredAt: row.occurredAt,
      recordedAt: row.recordedAt,
    };
  });

  const assignmentFacts: ReviewAssignmentFact[] = assignments.map((row) => ({
    id: row.id,
    departmentId: row.departmentId,
    roleKey: row.roleKey,
    status: row.status,
    unitId: row.unitId,
    coveredSpaceIds: row.locations.map((loc) => loc.unitSpaceId),
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    hasCallDown: false,
    employeeId: row.employeeId,
    employeeDisplayName: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
    locationChangedDuringEdits: changedAssignmentIds.has(row.id),
  }));

  const cycleRows: Array<OperationalCycleDefinition & { departmentId: string }> = [];
  const publishedCyclesForLogs = [];
  const failedPeriods = new Set<string>();
  const logCycleFailures: string[] = [];
  for (const departmentId of departmentIds) {
    try {
      cycleRows.push(
        ...(
          await loadPublishedCyclesForDate(input.facilityId, departmentId, input.serviceDate, input.client, {
            includeKeyTimes: true,
          })
        ).map((cycle) => ({ ...cycle, departmentId })),
      );
    } catch {
      failedPeriods.add(departmentId);
    }
    if (input.recordsProvided) continue;
    try {
      publishedCyclesForLogs.push(
        ...(
          await loadPublishedCyclesForLogsOnDate({
            client: input.client as PrismaClient,
            facilityId: input.facilityId,
            departmentId,
            operationalDateKey: input.serviceDate,
            timezone,
          })
        ).map((cycle) => ({ ...cycle, departmentId })),
      );
    } catch {
      logCycleFailures.push(departmentId);
    }
  }
  const keyPointUnavailable = timingUnavailable || (departmentIds.length > 0 && failedPeriods.size === departmentIds.length);

  const menuFacts = await loadReviewMenuFacts({
    client: input.client,
    facilityId: input.facilityId,
    departments,
    serviceDate: input.serviceDate,
    todayKey,
  });

  const serveryMilestoneActuals = selectAuthoritativeLegacyMilestones(
    serveryEvents.flatMap((event) => {
    const latestReady =
      event.entries.find((entry) => entry.milestone === "READY") ??
      (event.mealServiceReadyAt
        ? {
            milestone: "READY" as const,
            occurredAt: event.mealServiceReadyAt,
            recordedAt: event.readyRecordedAt,
          }
        : null);
    const latestStarted =
      event.entries.find((entry) => entry.milestone === "SERVICE_STARTED") ??
      (event.mealServiceStartedAt
        ? {
            milestone: "SERVICE_STARTED" as const,
            occurredAt: event.mealServiceStartedAt,
            recordedAt: event.startedRecordedAt,
          }
        : null);
    return [latestReady, latestStarted]
      .filter((row): row is NonNullable<typeof row> => Boolean(row))
      .map((row) => ({
        unitId: event.unitId,
        mealType: event.mealType,
        milestone: row.milestone as "READY" | "SERVICE_STARTED",
        occurredAt: row.occurredAt,
        recordedAt: row.recordedAt ?? row.occurredAt,
      }));
  }),
    cycleRows,
  );

  const waiverRows = input.recordsProvided ? [] : await input.client.operationalRecordWaiver.findMany({
    where: {
      ...history?.waiverWhere,
      facilityId: input.facilityId,
      operationalDate: serviceDate,
      ...(input.departmentId ? { departmentId: input.departmentId } : {}),
    },
    select: { departmentId: true, logAttachmentId: true, requirementKey: true, reason: true },
  });

  return {
    facilityId: facility.id,
    facilityLabel: facility.displayName,
    departmentId: input.departmentId ?? null,
    departmentIds,
    serviceDate: input.serviceDate,
    timezone,
    now,
    todayKey,
    spaces: spaces.map((space) => ({
      spaceId: space.id,
      displayLabel: space.name,
      parentUnitId: space.unitId,
      parentUnitLabel: space.unit?.name ?? null,
      unitType: space.unit?.unitType ?? null,
      responsibleDepartmentIds: Array.isArray(space.responsibilities)
        ? space.responsibilities.map((row) => row.departmentId)
        : undefined,
    })),
    childlessUnits: unitHistoryUnavailable
      ? []
      : units
          .filter((unit) => !spaces.some((space) => space.unitId === unit.id))
          .map((unit) => ({
            id: unit.id,
            name: unit.name,
            unitType: unit.unitType ?? null,
            responsibleDepartmentIds: Array.isArray(unit.departmentResponsibilities)
              ? unit.departmentResponsibilities.map((row) => row.departmentId)
              : undefined,
          })),
    units: unitHistoryUnavailable
      ? []
      : units.map((unit) => ({
          id: unit.id,
          name: unit.name,
          unitType: unit.unitType ?? null,
          responsibleDepartmentIds: Array.isArray(unit.departmentResponsibilities)
            ? unit.departmentResponsibilities.map((row) => row.departmentId)
            : undefined,
        })),
    attachmentSegments: history ? attachmentSegments.filter((row) => history.includes(row.departmentId, input.serviceDate)) : attachmentSegments,
    evidenceRecords,
    waivers: waiverRows.map((row) => ({
      departmentId: row.departmentId,
      logAttachmentId: row.logAttachmentId,
      requirementKey: row.requirementKey,
      operationalDateKey: input.serviceDate,
      reason: row.reason,
    })),
    coverageTemplates: mapReviewCoverageTemplates(templates),
    coverageCallOffs: scheduleEntries
      .filter((row) => row.calledOffAt)
      .map((row) => ({
        id: row.id,
        employeeId: row.employeeId,
        departmentId: row.departmentId,
        serviceDateKey: toServiceDateKey(row.date),
        plannedStart: row.plannedStart,
        plannedEnd: row.plannedEnd,
      })),
    coverageEpisodes,
    coverageSourcesUnavailable,
    assignmentHistoryUnavailable,
    episodeHistoryUnavailable,
    unitHistoryUnavailable,
    periodTimingUnavailable: failedPeriods.size > 0,
    logCycleFailures,
    scheduleReadUnavailable: scheduleRead.failed,
    assignmentReadUnavailable: assignmentRead.failed,
    assignments: assignmentFacts,
    plans: plans.map((row) => ({ departmentId: row.departmentId, status: row.status })),
    cycles: departmentIds.flatMap((departmentId) =>
      reviewCyclesForServiceDate(
        cycleRows.filter((cycle) => cycle.departmentId === departmentId),
        input.serviceDate,
      ),
    ),
    publishedCyclesForLogs,
    serveryMilestoneActuals,
    keyPointHistory: keyPointUnavailable ? "unavailable" : "reconstructed",
    keyTimeActuals: keyPointUnavailable ? [] : departmentIds.filter((id) => !failedPeriods.has(id)).flatMap((departmentId) =>
      reconstructReviewKeyPoints({
        visibleSpaceIds,
        cycles: cycleRows.filter((cycle) => cycle.departmentId === departmentId),
        expectations: keyTimes,
        actuals: keyPointActuals,
        adjustments: timingAdjustments,
        serviceDate: input.serviceDate,
        departmentId,
        timeZone: timezone,
        todayKey,
        now,
      }),
    ),
    scheduledPresence: scheduleEntries
      .filter((row) => toServiceDateKey(row.date) === input.serviceDate)
      .map((row) => ({
        id: row.id,
        employeeId: row.employeeId,
        employeeDisplayName: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
        unitId: null,
        departmentId: row.departmentId,
        shift: row.shift,
        plannedStart: row.plannedStart,
        plannedEnd: row.plannedEnd,
      })),
    presenceExceptions: scheduleEntries
      .filter((row) => row.calledOffAt && toServiceDateKey(row.date) === input.serviceDate)
      .map((row) => ({
        id: row.id,
        employeeId: row.employeeId,
        employeeDisplayName: `${row.employee.firstName} ${row.employee.lastName}`.trim(),
        departmentId: row.departmentId,
        plannedStart: row.plannedStart,
        plannedEnd: row.plannedEnd,
        reason: row.callOffReason ?? "Call-off",
        oldUnitId: null,
        newUnitId: "",
        recordedCallOff: true,
      })),
    assetImpacts: assetIssues
      .filter(
        (row): row is typeof row & { operationalImpact: "SERVICE_AT_RISK" | "EQUIPMENT_UNAVAILABLE" } =>
          row.operationalImpact === "SERVICE_AT_RISK" ||
          row.operationalImpact === "EQUIPMENT_UNAVAILABLE",
      )
      .map((row) => ({
        issueId: row.id,
        spaceId: row.spaceId,
        operationalImpact: row.operationalImpact,
        observedAt: row.observedAt,
      })),
    recordsSourceUnavailable: evidenceRead.unavailable,
    legacySubmissionPresent: legacyCount > 0,
    menuDepartmentIds: menuFacts.menuDepartmentIds,
    menuCandidates: menuFacts.menuCandidates,
    menuItems: menuFacts.menuItems,
  };
}
