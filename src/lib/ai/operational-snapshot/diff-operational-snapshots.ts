import { hashOperationalSnapshot } from "./sanitize-snapshot";
import type {
  DiffOperationalSnapshotsInput,
  OperationalSnapshotDiff,
  SnapshotDiffDirection,
  SnapshotDiffItem,
} from "./snapshot-diff-types";
import type {
  OperationalSnapshot,
  OperationalSnapshotHandoff,
  OperationalSnapshotPriorityLocation,
  SnapshotReadinessState,
} from "./types";

const STATE_RANK: Record<SnapshotReadinessState, number> = {
  ready: 0,
  in_progress: 1,
  needs_attention: 2,
};

function directionForStateChange(
  from: SnapshotReadinessState,
  to: SnapshotReadinessState,
): SnapshotDiffDirection {
  if (from === to) return "unchanged";
  return STATE_RANK[to] > STATE_RANK[from] ? "worsened" : "improved";
}

function handoffKey(h: OperationalSnapshotHandoff): string {
  return `${h.type}|${h.location}|${h.sourcePath}`;
}

function locationMap(snapshot: OperationalSnapshot): Map<string, OperationalSnapshotPriorityLocation> {
  return new Map(snapshot.priorityLocations.map((loc) => [loc.unitId, loc]));
}

function handoffMap(snapshot: OperationalSnapshot): Map<string, OperationalSnapshotHandoff> {
  return new Map(snapshot.handoffs.map((h) => [handoffKey(h), h]));
}

function pushItem(
  items: SnapshotDiffItem[],
  item: Omit<SnapshotDiffItem, "sortKey"> & { sortKey?: string },
): void {
  items.push({
    ...item,
    sortKey: item.sortKey ?? `${item.category}:${item.direction}:${item.text}`,
  });
}

function compareCounts(
  items: SnapshotDiffItem[],
  category: SnapshotDiffItem["category"],
  label: string,
  before: number | null | undefined,
  after: number | null | undefined,
  sourcePath: string | null,
  worsenIsNew = true,
): void {
  if (before == null || after == null || before === after) return;
  // A lower count does not identify what happened to any one item.
  pushItem(items, {
    category,
    text: `Reported ${label} changed from ${before} to ${after}.`,
    direction: after < before ? "decreased" : worsenIsNew ? "new" : "worsened",
    sourcePath,
  });
}

export function sameSnapshotScope(current: OperationalSnapshot, baseline: OperationalSnapshot): boolean {
  return baseline.serviceDate === current.serviceDate &&
    baseline.timezone === current.timezone &&
    baseline.activeDepartment === current.activeDepartment &&
    baseline.departmentId === current.departmentId;
}

/**
 * Deterministic, provider-independent comparison of two sanitized snapshots.
 * When baseline is null, returns baselineAvailable=false with empty change items.
 */
export function diffOperationalSnapshots(
  input: DiffOperationalSnapshotsInput,
): OperationalSnapshotDiff {
  const { current } = input;
  const baseline = input.baseline && sameSnapshotScope(current, input.baseline) ? input.baseline : null;
  const currentHash = input.currentHash || hashOperationalSnapshot(current);
  const allowed = Array.from(new Set(current.allowedSourcePaths));

  if (!baseline) {
    return {
      baselineAvailable: false,
      baselineHash: null,
      currentHash,
      windowStart: null,
      windowEnd: current.generatedAt,
      items: [],
      readinessMoves: { toReady: 0, toInProgress: 0, toNeedsAttention: 0 },
      allowedSourcePaths: allowed,
    };
  }

  const baselineHash = input.baselineHash ?? hashOperationalSnapshot(baseline);
  const items: SnapshotDiffItem[] = [];
  const readinessMoves = { toReady: 0, toInProgress: 0, toNeedsAttention: 0 };

  const beforeLocs = locationMap(baseline);
  const afterLocs = locationMap(current);
  // Both lists are samples. Only a current observation can supply a row or link.
  for (const unitId of Array.from(afterLocs.keys()).sort()) {
    const before = beforeLocs.get(unitId);
    const after = afterLocs.get(unitId);

    if (!before && after && after.state !== "ready") {
      pushItem(items, {
        category: "location",
        text: `${after.name} is listed as ${labelState(after.state)}. ${after.primaryReason}`,
        direction: "new",
        sourcePath: after.sourcePath,
        sortKey: `location:new:${after.name}`,
      });
    }

    if (before && after) {
      if (before.state !== after.state) {
        if (after.state === "ready") readinessMoves.toReady += 1;
        if (after.state === "in_progress") readinessMoves.toInProgress += 1;
        if (after.state === "needs_attention") readinessMoves.toNeedsAttention += 1;
        pushItem(items, {
          category: "readiness",
          text: `${after.name} moved from ${labelState(before.state)} to ${labelState(after.state)}`,
          direction: directionForStateChange(before.state, after.state),
          sourcePath: after.sourcePath,
          sortKey: `readiness:${after.name}:${before.state}->${after.state}`,
        });
      } else if (before.primaryReason !== after.primaryReason) {
        pushItem(items, {
          category: "location",
          text: `${after.name} reason changed: ${after.primaryReason}`,
          direction: "unchanged",
          sourcePath: after.sourcePath,
          sortKey: `location:reason:${after.name}`,
        });
      }
    }
  }

  compareCounts(
    items,
    "staffing",
    "coverage gaps",
    baseline.staffing.gaps,
    current.staffing.gaps,
    "/today/coverage",
  );
  compareCounts(
    items,
    "staffing",
    "thin coverage locations",
    baseline.staffing.thinCoverage,
    current.staffing.thinCoverage,
    "/today/coverage",
  );
  compareCounts(
    items,
    "staffing",
    "call-offs",
    baseline.staffing.openCallDowns,
    current.staffing.openCallDowns,
    "/staffing",
  );

  const urgentHighBefore = baseline.issues && baseline.issues.urgent + baseline.issues.high;
  const urgentHighAfter = current.issues && current.issues.urgent + current.issues.high;
  compareCounts(items, "issues", "urgent/high issues", urgentHighBefore, urgentHighAfter, "/repairs");
  compareCounts(
    items,
    "issues",
    "issues in progress",
    baseline.issues?.inProgress,
    current.issues?.inProgress,
    "/repairs",
    false,
  );
  compareCounts(
    items,
    "issues",
    "supply shortages",
    baseline.issues?.supplyShorts,
    current.issues?.supplyShorts,
    "/repairs",
  );

  compareCounts(
    items,
    "inspections",
    "overdue inspections",
    baseline.inspections?.overdue,
    current.inspections?.overdue,
    "/admin/inspections",
  );
  compareCounts(
    items,
    "inspections",
    "due-now inspections",
    baseline.inspections?.dueNow,
    current.inspections?.dueNow,
    "/admin/inspections",
  );
  compareCounts(
    items,
    "inspections",
    "open inspection findings",
    baseline.inspections?.openFindings,
    current.inspections?.openFindings,
    "/admin/inspections",
  );

  const beforeHandoffs = handoffMap(baseline);
  const afterHandoffs = handoffMap(current);
  for (const key of Array.from(afterHandoffs.keys()).sort()) {
    const before = beforeHandoffs.get(key);
    const after = afterHandoffs.get(key);
    if (!before && after) {
      pushItem(items, {
        category: "handoffs",
        text: `Now listed in handoffs — ${after.summary}`,
        direction: "new",
        sourcePath: after.sourcePath,
        sortKey: `handoffs:new:${key}`,
      });
    }
  }

  items.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  return {
    baselineAvailable: true,
    baselineHash,
    currentHash,
    windowStart: input.windowStart ?? baseline.generatedAt,
    windowEnd: current.generatedAt,
    items: items.map((item) =>
      item.sourcePath && !allowed.includes(item.sourcePath) ? { ...item, sourcePath: null } : item,
    ),
    readinessMoves,
    allowedSourcePaths: allowed,
  };
}

function labelState(state: SnapshotReadinessState): string {
  if (state === "needs_attention") return "Needs Attention";
  if (state === "in_progress") return "In Progress";
  return "Ready";
}

export type { OperationalSnapshotDiff, SnapshotDiffItem, SnapshotDiffDirection };
