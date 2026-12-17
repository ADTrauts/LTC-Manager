/**
 * Batched historical facts across a facility service-date interval.
 * Partitioned per day, then composed with the same daily composer.
 */

import type { Prisma, PrismaClient } from "@prisma/client";

import { selectAuthoritativeLegacyMilestones } from "@/lib/dietary/meal-timing";
import { loadPublishedCyclesForLogsOnDate } from "@/lib/canonical-logs/load-published-cycles-for-logs";
import { loadPublishedCyclesForDate } from "@/lib/operational-cycles/load-published-cycles";
import { loadReviewMenuFacts } from "@/lib/menu-runtime-db";
import { readOperationalEvidence } from "@/lib/operational-review/evidence-snapshot";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  loadFacilityTimezone,
  resolveFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";

import {
  REVIEW_ATTACHMENT_INCLUDE,
  detectLocationChangedAssignmentIds,
  employeeDisplayName,
  mapReviewAssignments,
  mapReviewAttachmentSegments,
  mapReviewCoverageTemplates,
  mapReviewEvidenceRecords,
  mapReviewServeryEvents,
} from "./review-fact-maps";
import { reconstructReviewKeyPoints, reviewCyclesForServiceDate } from "./key-point-history";
import { operationalReviewSpaceWhere } from "./review-space-scope";
import { addServiceDateKey } from "./service-date-range";
import type { OperationalReviewDayFacts } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

function groupByDateKey<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export async function loadOperationalReviewRangeFacts(input: {
  client: Db;
  facilityId: string;
  startServiceDate: string;
  endServiceDate: string;
  keys: string[];
  departmentId?: string | null;
  now?: Date;
  /** Partner Review omits facts that have no Department owner. */
  omitFacilityWideFacts?: boolean;
  /** A complete department audit supplies the Records domain for this request. */
  recordsProvided?: boolean;
}): Promise<{
  todayKey: string;
  timezone: string;
  factsByDate: Map<string, OperationalReviewDayFacts>;
}> {
  if (input.omitFacilityWideFacts && !input.departmentId) {
    throw new Error("Partner Review requires one Department.");
  }
  const now = input.now ?? new Date();
  const timezone = resolveFacilityTimezone(
    await loadFacilityTimezone(input.client as PrismaClient, input.facilityId),
  );
  const todayKey = toServiceDateKey(getFacilityServiceDate(timezone, now));
  const startDate = facilityLocalDateToServiceDate(input.startServiceDate);
  const endExclusive = facilityLocalDateToServiceDate(addServiceDateKey(input.endServiceDate, 1));

  const [facility, departments, spaces] = await Promise.all([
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
        unit: { select: { id: true, name: true } },
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
  ]);

  if (!facility) {
    throw new Error("Facility not found.");
  }

  const departmentIds = departments.map((row) => row.id);
  const visibleSpaceIds = new Set(spaces.map((row) => row.id));
  // Failure of any required source invalidates the timing batch. Never infer
  // missed service from the other two reads. Preserve unrelated report domains.
  let timingUnavailable = false;
  function timingReadFailed(): never[] {
    timingUnavailable = true;
    return [];
  }
  const spaceFacts = spaces.map((space) => ({
    spaceId: space.id,
    displayLabel: space.name,
    parentUnitId: space.unitId,
    parentUnitLabel: space.unit?.name ?? null,
  }));

  const [attachments, evidenceRead, templates, plans, assignments, scheduleEntries, serveryEvents, keyTimes, keyPointActuals, timingAdjustments, assetIssues, legacyRows] =
    await Promise.all([
      input.recordsProvided ? [] : input.client.logAttachment.findMany({
        where: {
          facilityId: input.facilityId,
          ...(input.departmentId ? { departmentId: input.departmentId } : {}),
        },
        include: REVIEW_ATTACHMENT_INCLUDE,
      }),
      input.recordsProvided ? { rows: [], unavailable: false } : readOperationalEvidence(() => input.client.operationalEvidenceRecord.findMany({
        where: {
          facilityId: input.facilityId,
          operationalDate: { gte: startDate, lt: endExclusive },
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
        ? Promise.resolve([])
        : input.client.operationalAssignmentTemplate.findMany({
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
          }),
      departmentIds.length === 0
        ? Promise.resolve([])
        : input.client.operationalAssignmentPlan.findMany({
            where: {
              facilityId: input.facilityId,
              departmentId: { in: departmentIds },
              serviceDate: { gte: startDate, lt: endExclusive },
            },
            select: { departmentId: true, status: true, serviceDate: true },
          }),
      input.client.operationalAssignment.findMany({
        where: {
          facilityId: input.facilityId,
          serviceDate: { gte: startDate, lt: endExclusive },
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
          serviceDate: true,
          employee: { select: { firstName: true, lastName: true } },
          locations: { select: { unitSpaceId: true } },
        },
      }),
      input.client.scheduleEntry.findMany({
        where: {
          date: { gte: startDate, lt: endExclusive },
          employee: { facilityId: input.facilityId },
          ...(input.departmentId ? { departmentId: input.departmentId } : {}),
        },
        select: {
          id: true,
          date: true,
          employeeId: true,
          departmentId: true,
          shift: true,
          calledOffAt: true,
          callOffReason: true,
          employee: { select: { firstName: true, lastName: true } },
        },
      }),
      input.omitFacilityWideFacts
        ? Promise.resolve([])
        : Promise.resolve([] as Array<{
            serviceDate: Date;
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
              serviceDate: { gte: startDate, lt: endExclusive },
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
              serviceDate: { gte: startDate, lt: endExclusive },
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
              serviceDate: { gte: startDate, lt: endExclusive },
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
          observedAt: { gte: startDate, lt: endExclusive },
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
        ? Promise.resolve([])
        : Promise.resolve([] as Array<{ submittedAt: Date }>),
    ]);

  const assignmentIds = assignments.map((row) => row.id);
  const locationEvents =
    assignmentIds.length === 0
      ? []
      : await input.client.operationalAssignmentEvent.findMany({
          where: {
            facilityId: input.facilityId,
            assignmentId: { in: assignmentIds },
            eventType: { in: ["UPDATED", "REASSIGNED"] },
          },
          select: { assignmentId: true, priorValuesJson: true, newValuesJson: true },
        });
  const changedAssignmentIds = detectLocationChangedAssignmentIds(locationEvents);

  const attachmentSegments = mapReviewAttachmentSegments(attachments);
  const coverageTemplates = mapReviewCoverageTemplates(templates);
  const evidenceByDate = groupByDateKey(mapReviewEvidenceRecords(evidenceRead.rows), (row) => row.operationalDateKey);
  const waiverRows = input.recordsProvided ? [] : await input.client.operationalRecordWaiver.findMany({
    where: {
      facilityId: input.facilityId,
      operationalDate: { gte: startDate, lt: endExclusive },
      ...(input.departmentId ? { departmentId: input.departmentId } : {}),
    },
    select: { requirementKey: true, operationalDate: true, reason: true },
  });
  const waiversByDate = groupByDateKey(
    waiverRows.map((row) => ({
      requirementKey: row.requirementKey,
      operationalDateKey: toServiceDateKey(row.operationalDate),
      reason: row.reason,
    })),
    (row) => row.operationalDateKey,
  );
  const plansByDate = groupByDateKey(plans, (row) => toServiceDateKey(row.serviceDate));
  const assignmentsByDate = groupByDateKey(assignments, (row) => toServiceDateKey(row.serviceDate));
  const scheduleByDate = groupByDateKey(scheduleEntries, (row) => toServiceDateKey(row.date));
  const callOffsByDate = groupByDateKey(
    scheduleEntries.filter((row) => row.calledOffAt),
    (row) => toServiceDateKey(row.date),
  );
  const serveryByDate = groupByDateKey(serveryEvents, (row) => toServiceDateKey(row.serviceDate));
  const keyTimesByDate = groupByDateKey(keyTimes, (row) => toServiceDateKey(row.serviceDate));
  const keyPointActualsByDate = groupByDateKey(keyPointActuals, (row) =>
    toServiceDateKey(row.serviceDate),
  );
  const adjustmentsByDate = groupByDateKey(timingAdjustments, (row) => toServiceDateKey(row.serviceDate));
  const assetsByDate = groupByDateKey(assetIssues, (row) => toServiceDateKey(row.observedAt));
  const legacyByDate = groupByDateKey(legacyRows, (row) => toServiceDateKey(row.submittedAt));

  const cycleLoads = await Promise.all(
    input.keys.flatMap((serviceDate) =>
      departmentIds.map(async (departmentId) => ({
        serviceDate,
        cycles: (
          await loadPublishedCyclesForDate(
            input.facilityId,
            departmentId,
            serviceDate,
            input.client,
            { includeKeyTimes: true },
          )
        ).map((cycle) => ({ ...cycle, departmentId })),
        publishedCyclesForLogs: input.recordsProvided ? [] : (
          await loadPublishedCyclesForLogsOnDate({
            client: input.client as PrismaClient,
            facilityId: input.facilityId,
            departmentId,
            operationalDateKey: serviceDate,
            timezone,
          })
        ).map((cycle) => ({ ...cycle, departmentId })),
      })),
    ),
  );
  const cyclesByDate = groupByDateKey(cycleLoads, (row) => row.serviceDate);

  const todayMenuFacts = await loadReviewMenuFacts({
    client: input.client,
    facilityId: input.facilityId,
    departments,
    serviceDate: todayKey,
    todayKey,
  });

  const factsByDate = new Map<string, OperationalReviewDayFacts>();
  for (const serviceDate of input.keys) {
    const dayAssignments = assignmentsByDate.get(serviceDate) ?? [];
    const dayServery = serveryByDate.get(serviceDate) ?? [];
    const dayCycles = cyclesByDate.get(serviceDate) ?? [];
    factsByDate.set(serviceDate, {
      facilityId: facility.id,
      facilityLabel: facility.displayName,
      departmentId: input.departmentId ?? null,
      departmentIds,
      serviceDate,
      timezone,
      now,
      todayKey,
      spaces: spaceFacts,
      attachmentSegments,
      evidenceRecords: evidenceByDate.get(serviceDate) ?? [],
      recordsSourceUnavailable: evidenceRead.unavailable,
      waivers: waiversByDate.get(serviceDate) ?? [],
      coverageTemplates,
      assignments: mapReviewAssignments(dayAssignments, changedAssignmentIds),
      plans: (plansByDate.get(serviceDate) ?? []).map((row) => ({
        departmentId: row.departmentId,
        status: row.status,
      })),
      cycles: dayCycles.flatMap((row) => reviewCyclesForServiceDate(row.cycles, serviceDate)),
      publishedCyclesForLogs: dayCycles.flatMap((row) => row.publishedCyclesForLogs),
      serveryMilestoneActuals: selectAuthoritativeLegacyMilestones(
        mapReviewServeryEvents(dayServery),
        dayCycles.flatMap((row) => row.cycles),
      ),
      keyPointHistory: timingUnavailable ? "unavailable" : "reconstructed",
      keyTimeActuals: timingUnavailable ? [] : departmentIds.flatMap((departmentId) =>
        reconstructReviewKeyPoints({
          visibleSpaceIds,
          cycles: dayCycles.flatMap((row) => row.cycles).filter((cycle) => cycle.departmentId === departmentId),
          expectations: keyTimesByDate.get(serviceDate) ?? [],
          actuals: keyPointActualsByDate.get(serviceDate) ?? [],
          adjustments: adjustmentsByDate.get(serviceDate) ?? [],
          serviceDate,
          departmentId,
          timeZone: timezone,
          todayKey,
          now,
        }),
      ),
      scheduledPresence: (scheduleByDate.get(serviceDate) ?? []).map((row) => ({
        id: row.id,
        employeeId: row.employeeId,
        employeeDisplayName: employeeDisplayName(row.employee),
        unitId: null,
        departmentId: row.departmentId,
        shift: row.shift,
      })),
      presenceExceptions: (callOffsByDate.get(serviceDate) ?? []).map((row) => ({
        id: row.id,
        employeeId: row.employeeId,
        employeeDisplayName: employeeDisplayName(row.employee),
        reason: row.callOffReason ?? "Call-off",
        oldUnitId: null,
        newUnitId: "",
      })),
      assetImpacts: (assetsByDate.get(serviceDate) ?? [])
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
      legacySubmissionPresent: (legacyByDate.get(serviceDate) ?? []).length > 0,
      menuDepartmentIds: serviceDate === todayKey ? todayMenuFacts.menuDepartmentIds : [],
      menuCandidates: serviceDate === todayKey ? todayMenuFacts.menuCandidates : [],
      menuItems: serviceDate === todayKey ? todayMenuFacts.menuItems : [],
    });
  }

  return { todayKey, timezone, factsByDate };
}
