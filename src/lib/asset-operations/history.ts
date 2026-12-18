/**
 * Phase 10A Asset history / timeline merge.
 */

import { isPartnerFacilitySession, type FacilitySession } from "@/lib/auth";
import { departmentFilterIdsForSession } from "@/lib/department-scope";
import { isFacilityAdministratorRole } from "@/lib/facility-admin";
import { resolveRequesterReportAuthority } from "@/lib/operational-requests/authority";
import { prisma } from "@/lib/prisma";

import { isAssetStatusHistoryLifecycleEvent } from "./ownership";
import { resolveWorkOrderActorAuthority } from "./work-order-access";
import { recordedWorkOrderEvents, type WorkOrderActivityRepair, type WorkOrderActivityUpdate } from "./work-order-activity";
import {
  assetStatusLabel,
  type AssetHistoryEvent,
} from "./types";

export type LoadAssetTimelineOptions = {
  viewer?: FacilitySession;
  limit?: number;
  /** ISO timestamp or Date — return events strictly older than this (keyset). */
  cursor?: Date | string | null;
};

/** Asset access alone grants no rights to Plant notes. Resolve each department once per read. */
export async function workOrderHistoryAccess(
  viewer: FacilitySession | undefined,
  repairs: readonly { responsibleDepartmentId: string | null; requestingDepartmentId: string | null }[],
) {
  const owners = new Set<string>();
  const requesters = new Set<string>();
  if (viewer && repairs.length && !isPartnerFacilitySession(viewer)) {
    const facilityId = viewer.facilityId;
    const administrator = isFacilityAdministratorRole(viewer.role);
    const membership = administrator ? [] : await departmentFilterIdsForSession(viewer).catch(() => []);
    const inScope = (id: string | null): id is string =>
      !!id && (administrator || !!membership?.includes(id));
    for (const departmentId of new Set(repairs.map((row) => row.responsibleDepartmentId).filter(inScope))) {
      try {
        const actor = await resolveWorkOrderActorAuthority(viewer, facilityId, departmentId, { purpose: "read" });
        // A facility-administrator view can pass a read check without owning the repair.
        if (actor.canManage) owners.add(departmentId);
      } catch {
        // Never substitute asset management rights for a denied or unavailable repair read.
      }
    }
    for (const departmentId of new Set(repairs.map((row) => row.requestingDepartmentId).filter(inScope))) {
      try {
        const rights = await resolveRequesterReportAuthority(viewer, facilityId, departmentId);
        if (rights.canViewRequesterStatus) requesters.add(departmentId);
      } catch {
        // Do not release a requester update without a verified requester.
      }
    }
  }
  return (repair: WorkOrderActivityRepair & {
    responsibleDepartmentId: string | null;
    requestingDepartmentId: string | null;
    updates: WorkOrderActivityUpdate[];
  }) => {
    const owner = owners.has(repair.responsibleDepartmentId ?? "");
    const requester = requesters.has(repair.requestingDepartmentId ?? "");
    // Legacy internal history calls without a viewer retain opening and closing stamps only.
    if (viewer && !owner && !requester) return { owner, events: [] };
    const events = recordedWorkOrderEvents({
      repair: owner ? repair : { ...repair, workPerformed: null },
      updates: owner ? repair.updates : requester
        ? repair.updates.filter((update) => update.requesterVisible === true)
        : [],
    });
    return { owner, events };
  };
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * Merge status history, issues, repairs, and evidence into a single descending timeline.
 */
export async function loadAssetTimeline(
  assetId: string,
  options: LoadAssetTimelineOptions = {},
): Promise<AssetHistoryEvent[]> {
  const limit = Math.min(Math.max(options.limit ?? 40, 1), 200);
  const cursorAt = options.cursor ? toDate(options.cursor) : null;
  const fetchTake = limit + 5;

  const cursorFilter = cursorAt ? { lt: cursorAt } : undefined;

  const [statusRows, issues, repairs, evidence] = await Promise.all([
    prisma.assetStatusHistory.findMany({
      where: {
        assetId,
        ...(cursorFilter ? { changedAt: cursorFilter } : {}),
      },
      orderBy: { changedAt: "desc" },
      take: fetchTake,
      select: {
        id: true,
        fromStatus: true,
        toStatus: true,
        reason: true,
        note: true,
        changedAt: true,
        sourceIssueId: true,
        sourceRepairId: true,
      },
    }),
    prisma.assetIssue.findMany({
      where: {
        assetId,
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
        triageNote: true,
        resolvedAt: true,
        closedAt: true,
      },
    }),
    prisma.repair.findMany({
      where: {
        assetId,
        ...(options.viewer ? { unit: { facilityId: options.viewer.facilityId } } : {}),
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
        vendorId: true,
        workPerformed: true,
        holdReason: true,
        procedureVersionId: true,
        procedureVersion: { select: { id: true, version: true, title: true } },
        maintenanceCategory: { select: { key: true, label: true } },
        returnToServiceReady: true,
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
        assetId,
        ...(cursorFilter ? { occurredAt: cursorFilter } : {}),
      },
      orderBy: { occurredAt: "desc" },
      take: fetchTake,
      select: {
        id: true,
        templateName: true,
        status: true,
        outOfStandard: true,
        occurredAt: true,
        correctiveActionText: true,
      },
    }),
  ]);

  const events: AssetHistoryEvent[] = [];

  for (const row of statusRows) {
    const kind =
      row.reason === "RETURN_TO_SERVICE"
        ? "RETURN_TO_SERVICE"
        : isAssetStatusHistoryLifecycleEvent(row)
          ? "ASSET_RETIRED"
          : row.reason === "INITIAL"
            ? "ASSET_CREATED"
            : "STATUS_CHANGED";
    events.push({
      id: `status:${row.id}`,
      kind,
      at: row.changedAt,
      title:
        kind === "ASSET_CREATED"
          ? "Asset registered"
          : kind === "RETURN_TO_SERVICE"
            ? "Returned to service"
            : kind === "ASSET_RETIRED"
              ? "Asset retired"
              : `Condition changed to ${assetStatusLabel(row.toStatus)}`,
      detail:
        row.note ??
        (row.fromStatus
          ? `${assetStatusLabel(row.fromStatus)} → ${assetStatusLabel(row.toStatus)}`
          : assetStatusLabel(row.toStatus)),
      href: `/assets/${assetId}`,
      status: row.toStatus,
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
    });
    if (issue.triageNote && (issue.status === "TRIAGED" || issue.status === "MONITORING")) {
      events.push({
        id: `issue-triage:${issue.id}`,
        kind: "ISSUE_TRIAGED",
        at: issue.resolvedAt ?? issue.reportedAt,
        title: `Issue triaged — ${issue.summary}`,
        detail: issue.triageNote,
        href: `/asset-issues/${issue.id}`,
        status: issue.status,
      });
    }
    if (issue.status === "RESOLVED" || issue.status === "CLOSED") {
      events.push({
        id: `issue-resolved:${issue.id}`,
        kind: "ISSUE_TRIAGED",
        at: issue.resolvedAt ?? issue.closedAt ?? issue.reportedAt,
        title: `Issue resolved — ${issue.summary}`,
        detail: issue.issueCode,
        href: `/asset-issues/${issue.id}`,
        status: issue.status,
      });
    }
  }

  const historyFor = await workOrderHistoryAccess(options.viewer, repairs);
  for (const repair of repairs) {
    const openingDetail = [
      repair.repairCode,
      repair.maintenanceCategory?.label,
      repair.procedureVersion ? `Procedure v${repair.procedureVersion.version}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const { owner, events: activityRows } = historyFor(repair);
    for (const activity of activityRows) {
      events.push({
        id: activity.id,
        kind: activity.historyKind,
        at: activity.at,
        title: activity.title,
        detail: owner && activity.activity === "requested" ? openingDetail : activity.detail,
        href: owner ? `/repairs/${repair.id}` : null,
        status: activity.status,
      });
    }
  }

  for (const record of evidence) {
    events.push({
      id: `evidence:${record.id}`,
      kind: record.correctiveActionText ? "CORRECTIVE_ACTION" : "EVIDENCE_RECORD",
      at: record.occurredAt,
      title: record.templateName,
      detail: record.correctiveActionText
        ? record.correctiveActionText
        : record.outOfStandard
          ? "Out of standard"
          : record.status,
      href: `/staffing/log-book/${record.id}`,
      status: record.status,
    });
  }

  events.sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id));

  const filtered = cursorAt
    ? events.filter((e) => e.at.getTime() < cursorAt.getTime())
    : events;

  return filtered.slice(0, limit);
}
