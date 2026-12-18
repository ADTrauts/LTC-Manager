/**
 * Location History is a projection over stored source facts.
 * There is no LocationHistory ledger table.
 *
 * Placement uses the location stored on the source row. Live Asset location
 * is never used to rewrite historical Request / Issue / Repair entries.
 * Repair stores unitId and optional spaceId. Historical rows may have spaceId null.
 */

import { workOrderHistoryAccess } from "@/lib/asset-operations/history";
import type { FacilitySession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

import {
  LOCATION_HISTORY_SOURCES,
  type LocationHistorySource,
} from "./history-boundaries";

export type LocationHistoryEventKind =
  | "REQUEST_SUBMITTED"
  | "ISSUE_REPORTED"
  | "WORK_ORDER_OPENED"
  | "WORK_ORDER_STATUS_CHANGED"
  | "WORK_COMPLETED"
  | "EVIDENCE_RECORD"
  | "KEY_POINT_ACTUAL"
  | "ASSIGNMENT"
  | "PLACE_NAME_CHANGED";

export type LocationHistoryEvent = {
  id: string;
  kind: LocationHistoryEventKind;
  at: Date;
  title: string;
  detail: string | null;
  href: string | null;
  status?: string | null;
  source: LocationHistorySource;
  sourceId: string;
  unitId: string | null;
  spaceId: string | null;
};

export type LoadLocationHistoryInput = {
  facilityId: string;
  unitId: string;
  spaceId?: string | null;
  viewer?: FacilitySession;
  limit?: number;
  cursor?: Date | string | null;
};

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function matchesSpaceFilter(
  storedSpaceId: string | null | undefined,
  spaceId: string | null | undefined,
): boolean {
  if (!spaceId) return true;
  return storedSpaceId === spaceId;
}

export async function loadLocationHistory(
  input: LoadLocationHistoryInput,
): Promise<LocationHistoryEvent[]> {
  if (input.viewer && input.viewer.facilityId !== input.facilityId) throw new Error("Location not found.");
  const unit = await prisma.unit.findFirst({
    where: { id: input.unitId, facilityId: input.facilityId },
    select: { id: true },
  });
  if (!unit) {
    throw new Error("Location not found.");
  }

  const limit = Math.min(Math.max(input.limit ?? 40, 1), 200);
  const cursorAt = input.cursor ? toDate(input.cursor) : null;
  const fetchTake = limit + 8;
  const cursorFilter = cursorAt ? { lt: cursorAt } : undefined;
  const spaceId = input.spaceId ?? null;

  const spaces = await prisma.unitSpace.findMany({
    where: { unitId: unit.id },
    select: { id: true },
  });
  const spaceIds = spaces.map((row) => row.id);

  const [
    requests,
    issues,
    repairs,
    evidence,
    keyPoints,
    assignments,
    placeChanges,
  ] = await Promise.all([
    prisma.operationalRequest.findMany({
      where: {
        facilityId: input.facilityId,
        unitId: unit.id,
        ...(spaceId ? { spaceId } : {}),
        ...(cursorFilter ? { reportedAt: cursorFilter } : {}),
      },
      orderBy: { reportedAt: "desc" },
      take: fetchTake,
      select: {
        id: true,
        requestCode: true,
        summary: true,
        status: true,
        reportedAt: true,
        unitId: true,
        spaceId: true,
      },
    }),
    prisma.assetIssue.findMany({
      where: {
        facilityId: input.facilityId,
        unitId: unit.id,
        ...(spaceId ? { spaceId } : {}),
        ...(cursorFilter ? { reportedAt: cursorFilter } : {}),
      },
      orderBy: { reportedAt: "desc" },
      take: fetchTake,
      select: {
        id: true,
        issueCode: true,
        summary: true,
        status: true,
        reportedAt: true,
        unitId: true,
        spaceId: true,
      },
    }),
    prisma.repair.findMany({
      where: {
        unitId: unit.id,
        unit: { facilityId: input.facilityId },
        ...(cursorFilter ? { requestedAt: cursorFilter } : {}),
      },
      orderBy: { requestedAt: "desc" },
      take: fetchTake,
      select: {
        id: true,
        repairCode: true,
        responsibleDepartmentId: true,
        requestingDepartmentId: true,
        title: true,
        status: true,
        requestedAt: true,
        completedAt: true,
        unitId: true,
        spaceId: true,
        updates: {
          // Preserve predecessor status through later notes. Limit the resulting events instead.
          where: { statusAfterUpdate: { not: null } },
          orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            updateText: true,
            requesterVisible: true,
            statusAfterUpdate: true,
            updatedAt: true,
          },
        },
      },
    }),
    prisma.operationalEvidenceRecord.findMany({
      where: {
        facilityId: input.facilityId,
        unitId: unit.id,
        ...(spaceId ? { spaceId } : {}),
        ...(cursorFilter ? { occurredAt: cursorFilter } : {}),
      },
      orderBy: { occurredAt: "desc" },
      take: fetchTake,
      select: {
        id: true,
        templateName: true,
        status: true,
        occurredAt: true,
        unitId: true,
        spaceId: true,
        placeLabelSnapshot: true,
      },
    }),
    spaceIds.length
      ? prisma.operationalCycleKeyPointActual.findMany({
          where: {
            facilityId: input.facilityId,
            spaceId: spaceId ?? { in: spaceIds },
            ...(cursorFilter ? { recordedAt: cursorFilter } : {}),
          },
          orderBy: { recordedAt: "desc" },
          take: fetchTake,
          select: {
            id: true,
            cycleStableKey: true,
            actualLocal: true,
            recordedAt: true,
            spaceId: true,
          },
        })
      : Promise.resolve([]),
    prisma.operationalAssignment.findMany({
      where: {
        facilityId: input.facilityId,
        ...(spaceId
          ? { locations: { some: { unitSpaceId: spaceId } } }
          : {
              OR: [
                { unitId: unit.id },
                { locations: { some: { unitId: unit.id } } },
              ],
            }),
        ...(cursorFilter ? { createdAt: cursorFilter } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: fetchTake,
      select: {
        id: true,
        roleLabel: true,
        status: true,
        createdAt: true,
        unitId: true,
        locations: {
          select: { unitId: true, unitSpaceId: true, labelSnapshot: true },
          take: 4,
        },
      },
    }),
    prisma.placeNameChange.findMany({
      where: {
        facilityId: input.facilityId,
        ...(spaceId
          ? { unitSpaceId: spaceId }
          : {
              OR: [{ unitId: unit.id }, { unitSpaceId: { in: spaceIds } }],
            }),
        ...(cursorFilter ? { recordedAt: cursorFilter } : {}),
      },
      orderBy: { recordedAt: "desc" },
      take: fetchTake,
      select: {
        id: true,
        previousLabel: true,
        newLabel: true,
        recordedAt: true,
        unitId: true,
        unitSpaceId: true,
      },
    }),
  ]);

  const events: LocationHistoryEvent[] = [];

  for (const request of requests) {
    events.push({
      id: `request:${request.id}`,
      kind: "REQUEST_SUBMITTED",
      at: request.reportedAt,
      title: `Request submitted — ${request.summary}`,
      detail: request.requestCode,
      href: `/operational-requests/${request.id}`,
      status: request.status,
      source: "OperationalRequest",
      sourceId: request.id,
      unitId: request.unitId,
      spaceId: request.spaceId,
    });
  }

  for (const issue of issues) {
    events.push({
      id: `issue:${issue.id}`,
      kind: "ISSUE_REPORTED",
      at: issue.reportedAt,
      title: `Issue reported — ${issue.summary}`,
      detail: issue.issueCode,
      href: `/asset-issues/${issue.id}`,
      status: issue.status,
      source: "AssetIssue",
      sourceId: issue.id,
      unitId: issue.unitId,
      spaceId: issue.spaceId,
    });
  }

  const historyFor = await workOrderHistoryAccess(input.viewer, repairs);
  for (const repair of repairs) {
    if (!matchesSpaceFilter(repair.spaceId, spaceId)) {
      continue;
    }
    const { owner, events: activityRows } = historyFor(repair);
    for (const activity of activityRows) {
      events.push({
        id: activity.id,
        kind: activity.historyKind,
        at: activity.at,
        title: activity.title,
        detail: activity.activity === "status_observed" ? activity.detail : repair.repairCode,
        href: owner ? `/repairs/${repair.id}` : null,
        status: activity.status,
        source: "Repair",
        sourceId: repair.id,
        unitId: repair.unitId,
        spaceId: repair.spaceId,
      });
    }
  }

  for (const record of evidence) {
    events.push({
      id: `evidence:${record.id}`,
      kind: "EVIDENCE_RECORD",
      at: record.occurredAt,
      title: record.templateName,
      detail: record.placeLabelSnapshot ?? record.status,
      href: `/staffing/log-book/${record.id}`,
      status: record.status,
      source: "OperationalEvidenceRecord",
      sourceId: record.id,
      unitId: record.unitId,
      spaceId: record.spaceId,
    });
  }

  for (const actual of keyPoints) {
    events.push({
      id: `key-point:${actual.id}`,
      kind: "KEY_POINT_ACTUAL",
      at: actual.recordedAt,
      title: actual.cycleStableKey,
      detail: actual.actualLocal,
      href: null,
      status: null,
      source: "OperationalCycleKeyPointActual",
      sourceId: actual.id,
      unitId: unit.id,
      spaceId: actual.spaceId,
    });
  }

  for (const assignment of assignments) {
    const location = assignment.locations[0];
    events.push({
      id: `assignment:${assignment.id}`,
      kind: "ASSIGNMENT",
      at: assignment.createdAt,
      title: assignment.roleLabel,
      detail: location?.labelSnapshot ?? assignment.status,
      href: null,
      status: assignment.status,
      source: "OperationalAssignment",
      sourceId: assignment.id,
      unitId: assignment.unitId ?? location?.unitId ?? unit.id,
      spaceId: location?.unitSpaceId ?? null,
    });
  }

  for (const change of placeChanges) {
    events.push({
      id: `place:${change.id}`,
      kind: "PLACE_NAME_CHANGED",
      at: change.recordedAt,
      title: `Place renamed to ${change.newLabel}`,
      detail: change.previousLabel,
      href: null,
      status: null,
      source: "PlaceNameChange",
      sourceId: change.id,
      unitId: change.unitId ?? unit.id,
      spaceId: change.unitSpaceId,
    });
  }

  events.sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id));
  const filtered = cursorAt
    ? events.filter((event) => event.at.getTime() < cursorAt.getTime())
    : events;
  return filtered.slice(0, limit);
}

export { LOCATION_HISTORY_SOURCES };
