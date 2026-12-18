/**
 * Preventive Maintenance Run grouping.
 * Pure Facility-civil projections. Does not persist dashboard state.
 */

import type { TimelineMode } from "@/lib/timeline";
import { projectPreventiveMaintenance, type ProjectedPreventiveMaintenance } from "@/lib/timeline";

import type { CivilDate } from "./civil-date";
import { compareCivilDates, parseCivilDate } from "./civil-date";
import { getMaterializationDate, isOccurrenceEligibleForMaterialization } from "./schedule";
import {
  getOccurrenceCalendarState,
  presentPmOccurrence,
  type PmOccurrencePresentation,
} from "./version-semantics";
import { isPmActiveWorkOrderStatus } from "./active-work-order";
import { persistPmPriority, presentPmPriority } from "./presentation";

export type PmRunAttentionKind =
  | "OVERDUE"
  | "DUE_TODAY"
  | "DUE_SOON"
  | "UNASSIGNED"
  | "NEEDS_CONFIGURATION";

export type PmRunSecondaryKind = "COMPLETED" | "SKIPPED" | "PROJECTED";

export type PmRunWorkOrderSummary = {
  id: string;
  repairCode: string;
  status: string;
  assignedEmployeeId: string | null;
  assigneeLabel: string | null;
  priority: string;
  unitId?: string | null;
  spaceId?: string | null;
  /** Null when the repair snapshot has no room. Undefined on rows built before the snapshot was loaded. */
  locationLabel?: string | null;
};

export type PmRunConfigurationIssue = {
  code: string;
  message: string;
};

export type PmRunRowInput = {
  occurrenceId: string | null;
  planId: string;
  planName: string;
  planStatus: string;
  assetName: string;
  assetCode: string;
  assetStatus: string;
  locationLabel: string;
  locationIsPreview: boolean;
  scheduledDate: CivilDate | Date;
  occurrenceStatus: string;
  generationLeadDays: number;
  facilityToday: CivilDate | Date;
  categoryLabel: string | null;
  priority: string;
  procedureLabel: string | null;
  workOrders: PmRunWorkOrderSummary[];
  skipReason: string | null;
  skippedAt: string | null;
  skippedByLabel: string | null;
  completedAt: string | null;
  configurationIssue: PmRunConfigurationIssue | null;
  /** False when the stored version is not this occurrence's published or superseded pin. */
  versionDetailsEligible?: boolean;
  /** False when a plan link would open an unverified version. */
  planLinkEligible?: boolean;
  planVersionId?: string | null;
  departmentId?: string | null;
  assetId?: string | null;
  unitId?: string | null;
  spaceId?: string | null;
  timeline?: ProjectedPreventiveMaintenance | null;
};

export function presentPmWorkOrderKindLabel(kind: string | null | undefined): string {
  return kind === "PREVENTIVE" ? "Preventive" : "Corrective";
}

/** The row label comes from the shared projection when the loader attached one. */
export function pmRunStateLabel(row: PmRunRowInput): string {
  if (row.timeline) return row.timeline.entry.ownerStatusLabel;
  if (!row.occurrenceId) return presentPmOccurrenceStateLabel("PROJECTED");
  if (row.configurationIssue && row.occurrenceStatus === "OPEN") return "Needs configuration";
  return presentPmOccurrenceStateLabel(
    presentPmOccurrence({
      status: row.occurrenceStatus,
      scheduledDate: row.scheduledDate,
      facilityToday: row.facilityToday,
    }),
  );
}

export function withPmTimeline(
  row: PmRunRowInput,
  clock: { now: Date; timeZone?: string | null; mode?: TimelineMode },
): PmRunRowInput {
  const active = activePmRunWorkOrder(row.workOrders);
  const timeline = projectPreventiveMaintenance({
    occurrenceId: row.occurrenceId,
    planId: row.planId,
    planVersionId: row.planVersionId ?? null,
    scheduledDate: row.scheduledDate,
    status: row.occurrenceStatus,
    facilityToday: row.facilityToday,
    now: clock.now,
    timeZone: clock.timeZone,
    mode: row.occurrenceId ? clock.mode ?? "operational" : "forecast",
    departmentId: row.departmentId ?? null,
    placeId: row.spaceId ?? row.unitId ?? null,
    assetId: row.assetId ?? null,
    relatedRepairIds: row.workOrders.map((item) => item.id),
    activeRepairId: active?.id ?? null,
    label: row.planName,
    versionDetailsEligible: row.versionDetailsEligible,
    completedAt: row.completedAt,
    skippedAt: row.skippedAt,
    needsConfiguration: Boolean(row.configurationIssue),
  });
  return { ...row, timeline };
}

/** One obligation can sit in more than one group. A total uses the occurrence key once. */
export function distinctPmOccurrenceCount(rows: readonly PmRunRowInput[]): number {
  const keys = new Set<string>();
  for (const row of rows) {
    keys.add(
      row.timeline?.entry.identity.occurrenceKey ??
        (row.occurrenceId ? `pm:${row.occurrenceId}` : `${row.planId}:${String(row.scheduledDate)}`),
    );
  }
  return keys.size;
}

export function presentPmOccurrenceStateLabel(state: PmOccurrencePresentation | "PROJECTED"): string {
  switch (state) {
    case "OVERDUE":
      return "Overdue";
    case "DUE":
      return "Due today";
    case "UPCOMING":
      return "Due soon";
    case "COMPLETED":
      return "Completed";
    case "SKIPPED":
      return "Skipped";
    case "PROJECTED":
      return "Upcoming schedule";
    default:
      return "Scheduled";
  }
}

export function isPmDueSoon(input: {
  occurrenceStatus: string;
  scheduledDate: CivilDate | Date;
  facilityToday: CivilDate | Date;
  generationLeadDays: number;
  versionDetailsEligible?: boolean;
}): boolean {
  if (input.occurrenceStatus !== "OPEN" || input.versionDetailsEligible === false) return false;
  const calendar = getOccurrenceCalendarState(input);
  if (calendar !== "UPCOMING") return false;
  return isOccurrenceEligibleForMaterialization({
    scheduledDate: input.scheduledDate,
    generationLeadDays: input.generationLeadDays,
    facilityToday: input.facilityToday,
  });
}

export function activePmRunWorkOrder(
  workOrders: PmRunWorkOrderSummary[],
): PmRunWorkOrderSummary | null {
  return workOrders.find((row) => isPmActiveWorkOrderStatus(row.status)) ?? null;
}

export function isPmRunUnassigned(input: {
  occurrenceStatus: string;
  workOrders: PmRunWorkOrderSummary[];
}): boolean {
  if (input.occurrenceStatus !== "OPEN") return false;
  const active = activePmRunWorkOrder(input.workOrders);
  return Boolean(active && !active.assignedEmployeeId);
}

/**
 * Absence of a Procedure on a published PM Plan is valid configuration.
 * A configured (non-null) Procedure that cannot be loaded or is historically
 * invalid remains a configuration exception.
 */
export function isPmProcedureOptionalAbsence(
  procedureVersionId: string | null | undefined,
): boolean {
  return !procedureVersionId;
}

export function presentPmProcedureField(label: string | null | undefined): string {
  const trimmed = label?.trim() ?? "";
  return trimmed || "None";
}

export function presentPmConfigurationIssue(code: string, message: string): PmRunConfigurationIssue {
  if (code === "ARCHIVED_CATEGORY") {
    return { code, message: message || "Maintenance category is archived." };
  }
  if (code === "CATEGORY_MISSING") {
    return { code, message: message || "Maintenance category is missing." };
  }
  if (code === "PROCEDURE_INVALID") {
    return { code, message: message || "Pinned Procedure is not valid." };
  }
  if (code === "TEMPLATE_MISSING") {
    return { code, message: message || "A required Record template is missing." };
  }
  if (code === "CATALOG_FORM") {
    return { code, message: message || "A required Record is not a form of the Department running this work." };
  }
  return { code, message: message || "Work Order could not be generated." };
}

export function classifyPmRunAttention(input: PmRunRowInput): PmRunAttentionKind[] {
  const kinds: PmRunAttentionKind[] = [];
  if (input.occurrenceStatus !== "OPEN" || !input.occurrenceId) return kinds;
  const calendar = getOccurrenceCalendarState(input);
  const inWindow =
    calendar !== "UPCOMING" ||
    isPmDueSoon(input);
  const active = activePmRunWorkOrder(input.workOrders);
  if (inWindow && !active && input.workOrders.length === 0) {
    kinds.push("NEEDS_CONFIGURATION");
  }
  if (calendar === "OVERDUE") kinds.push("OVERDUE");
  if (calendar === "DUE") kinds.push("DUE_TODAY");
  if (isPmDueSoon(input)) kinds.push("DUE_SOON");
  if (isPmRunUnassigned(input)) kinds.push("UNASSIGNED");
  return kinds;
}

export type PmRunBoardCounts = {
  overdue: number;
  dueToday: number;
  dueSoon: number;
  unassigned: number;
  needsConfiguration: number;
  completed: number;
  skipped: number;
  projected: number;
};

export function emptyPmRunBoardCounts(): PmRunBoardCounts {
  return {
    overdue: 0,
    dueToday: 0,
    dueSoon: 0,
    unassigned: 0,
    needsConfiguration: 0,
    completed: 0,
    skipped: 0,
    projected: 0,
  };
}

function priorityRank(priority: string): number {
  const stored = persistPmPriority(priority);
  if (stored === "URGENT" || stored === "EMERGENCY") return 0;
  if (stored === "HIGH") return 1;
  return 2;
}

export function comparePmRunRows(
  kind: PmRunAttentionKind | PmRunSecondaryKind,
  a: PmRunRowInput,
  b: PmRunRowInput,
): number {
  const dateCmp = compareCivilDates(parseCivilDate(a.scheduledDate), parseCivilDate(b.scheduledDate));
  if (
    kind === "OVERDUE" ||
    kind === "DUE_SOON" ||
    kind === "PROJECTED" ||
    kind === "COMPLETED" ||
    kind === "SKIPPED" ||
    kind === "NEEDS_CONFIGURATION"
  ) {
    if (dateCmp !== 0) return kind === "COMPLETED" || kind === "SKIPPED" ? -dateCmp : dateCmp;
  }
  if (kind === "DUE_TODAY" || kind === "UNASSIGNED") {
    const p = priorityRank(a.priority) - priorityRank(b.priority);
    if (p !== 0) return p;
    if (dateCmp !== 0) return dateCmp;
  }
  return a.planName.localeCompare(b.planName);
}

export function groupPmRunBoard(rows: PmRunRowInput[]): {
  overdue: PmRunRowInput[];
  dueToday: PmRunRowInput[];
  unassigned: PmRunRowInput[];
  dueSoon: PmRunRowInput[];
  needsConfiguration: PmRunRowInput[];
  completed: PmRunRowInput[];
  skipped: PmRunRowInput[];
  projected: PmRunRowInput[];
  unverifiable?: PmRunRowInput[];
  counts: PmRunBoardCounts;
} {
  const overdue: PmRunRowInput[] = [];
  const dueToday: PmRunRowInput[] = [];
  const unassigned: PmRunRowInput[] = [];
  const dueSoon: PmRunRowInput[] = [];
  const needsConfiguration: PmRunRowInput[] = [];
  const completed: PmRunRowInput[] = [];
  const skipped: PmRunRowInput[] = [];
  const projected: PmRunRowInput[] = [];
  const unverifiable: PmRunRowInput[] = [];

  for (const row of rows) {
    if (!row.occurrenceId) {
      projected.push(row);
      continue;
    }
    const presented = presentPmOccurrence({
      status: row.occurrenceStatus,
      scheduledDate: row.scheduledDate,
      facilityToday: row.facilityToday,
    });
    if (presented === "COMPLETED") {
      completed.push(row);
      continue;
    }
    if (presented === "SKIPPED") {
      skipped.push(row);
      continue;
    }
    const attention = classifyPmRunAttention(row);
    // Keep a stored check in view when its lead window cannot be verified.
    // A row already assigned to an attention group needs no second copy.
    if (row.versionDetailsEligible === false && row.occurrenceStatus === "OPEN" && !attention.length) {
      unverifiable.push(row);
    }
    if (attention.includes("OVERDUE")) overdue.push(row);
    if (attention.includes("DUE_TODAY")) dueToday.push(row);
    if (attention.includes("UNASSIGNED")) unassigned.push(row);
    if (attention.includes("DUE_SOON")) dueSoon.push(row);
    if (attention.includes("NEEDS_CONFIGURATION")) needsConfiguration.push(row);
  }

  const sort = (kind: PmRunAttentionKind | PmRunSecondaryKind, list: PmRunRowInput[]) =>
    [...list].sort((a, b) => comparePmRunRows(kind, a, b));

  return {
    overdue: sort("OVERDUE", overdue),
    dueToday: sort("DUE_TODAY", dueToday),
    unassigned: sort("UNASSIGNED", unassigned),
    dueSoon: sort("DUE_SOON", dueSoon),
    needsConfiguration: sort("NEEDS_CONFIGURATION", needsConfiguration),
    completed: sort("COMPLETED", completed),
    skipped: sort("SKIPPED", skipped),
    projected: sort("PROJECTED", projected),
    ...(unverifiable.length ? { unverifiable: sort("DUE_SOON", unverifiable) } : {}),
    counts: {
      overdue: overdue.length,
      dueToday: dueToday.length,
      dueSoon: dueSoon.length,
      unassigned: unassigned.length,
      needsConfiguration: needsConfiguration.length,
      completed: completed.length,
      skipped: skipped.length,
      projected: projected.length,
    },
  };
}

export function pmRunCalendarState(input: {
  occurrenceId: string | null;
  occurrenceStatus: string;
  scheduledDate: CivilDate | Date;
  facilityToday: CivilDate | Date;
}): PmOccurrencePresentation | "PROJECTED" {
  if (!input.occurrenceId) return "PROJECTED";
  return presentPmOccurrence({
    status: input.occurrenceStatus,
    scheduledDate: input.scheduledDate,
    facilityToday: input.facilityToday,
  });
}

export function formatPmRunPriority(priority: string): string {
  return presentPmPriority(priority);
}

export function materializationHorizonDate(
  scheduledDate: CivilDate | Date,
  generationLeadDays: number,
): CivilDate {
  return getMaterializationDate(scheduledDate, generationLeadDays);
}

export function hasPmAttention(counts: PmRunBoardCounts): boolean {
  return (
    counts.overdue +
      counts.dueToday +
      counts.dueSoon +
      counts.unassigned +
      counts.needsConfiguration >
    0
  );
}
