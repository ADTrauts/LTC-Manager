/**
 * Department-level operating rhythm presentation for Teams.
 * Cycles belong to the department. Teams may link them.
 */

import { formatCycleWindow } from "@/lib/operational-cycles/cycle-display";
import {
  isCycleEffectiveOnDate,
  partitionCyclesForLifecycle,
  type CycleLifecycleRow,
} from "@/lib/operational-cycles/cycle-lifecycle";
import { isCanonicalCycleLocationMode } from "@/lib/operational-cycles/effective-cycle-spaces";
import { toServiceDateKey } from "@/lib/operational-time";

export type OperatingRhythmKeyTimeGroupView = {
  id?: string;
  dueLocal: string;
  spaceIds: string[];
  displaySequence?: number;
};

export type OperatingRhythmChildView = {
  stableKey: string;
  cycleId: string;
  nodeKind: "PERIOD" | "KEY_TIME";
  label: string;
  window: string;
  status: "DRAFT" | "PUBLISHED";
  description: string | null;
  cycleType: string;
  applicableDaysOfWeek: number[];
  effectiveFrom: string | null;
  parentStableKey: string | null;
  startLocal: string | null;
  endLocal: string | null;
  mealType: string | null;
  locationInheritFromParent: boolean;
  locationMode: CycleLifecycleRow["locationMode"];
  unitIds: string[];
  spaceIds: string[];
  overnight: boolean;
  effectiveTo: string | null;
  expectedMilestones: string[];
  milestoneTimes: Array<{ unitId: string; milestone: string; configuredTime: string }>;
  occurrenceTracking?: "NONE" | "OPTIONAL" | "REQUIRED";
  /** Explicit room groups. Empty space ids are not a saved location. */
  keyPointGrain: "DEPARTMENT" | "LOCATION";
  keyTimeGroups: OperatingRhythmKeyTimeGroupView[];
};

export type OperatingRhythmRootView = {
  stableKey: string;
  label: string;
  liveWindow: string | null;
  draftWindow: string | null;
  draftStartLocal: string | null;
  draftEndLocal: string | null;
  draftCycleId: string | null;
  draftEffectiveFrom: string | null;
  draftDays: number[];
  draftLocationMode: CycleLifecycleRow["locationMode"];
  draftDescription: string | null;
  draftCycleType: string;
  draftOvernight: boolean;
  draftEffectiveTo: string | null;
  draftUnitIds: string[];
  draftSpaceIds: string[];
  draftExpectedMilestones: string[];
  draftMilestoneTimes: Array<{ unitId: string; milestone: string; configuredTime: string }>;
  mealType: string | null;
  scheduledEffectiveFrom: string | null;
  /** Times drawn on the day column: the draft when one exists, otherwise the live or scheduled window. */
  windowStartLocal: string | null;
  windowEndLocal: string | null;
  windowOvernight: boolean;
  daysOfWeek: number[];
  children: OperatingRhythmChildView[];
};

export function presentOperatingRhythmRoots(
  rows: readonly CycleLifecycleRow[],
  todayKey: string,
): OperatingRhythmRootView[] {
  const canonicalRows = rows.filter((row) => isCanonicalCycleLocationMode(row.locationMode));
  const { current, drafts, scheduled } = partitionCyclesForLifecycle(canonicalRows, todayKey);
  const rootDrafts = drafts.filter((row) => row.parentStableKey == null && row.nodeKind === "PERIOD");
  const rootCurrent = current.filter((row) => row.parentStableKey == null && row.nodeKind === "PERIOD");
  const rootScheduled = scheduled.filter(
    (row) => row.parentStableKey == null && row.nodeKind === "PERIOD",
  );

  const byKeyOrder = [...rootCurrent, ...rootDrafts, ...rootScheduled];
  const orderedKeys: string[] = [];
  for (const row of byKeyOrder) {
    if (!orderedKeys.includes(row.stableKey)) orderedKeys.push(row.stableKey);
  }

  return orderedKeys.map((stableKey) => {
    const draft = rootDrafts.find((row) => row.stableKey === stableKey) ?? null;
    const live = rootCurrent.find((row) => row.stableKey === stableKey) ?? null;
    const upcoming = rootScheduled.find((row) => row.stableKey === stableKey) ?? null;
    const drawn = draft ?? live ?? upcoming;
    const scheduledOnly = Boolean(upcoming && !draft && !live);
    const childCandidates = canonicalRows.filter((row) => {
      if (row.parentStableKey !== stableKey) return false;
      if (row.status === "DRAFT") return !scheduledOnly;
      if (row.status !== "PUBLISHED") return false;
      if (scheduledOnly) return toServiceDateKey(row.effectiveFrom) > todayKey;
      return isCycleEffectiveOnDate(row, todayKey);
    });
    const childrenByKey = new Map<string, CycleLifecycleRow>();
    for (const row of childCandidates) {
      const current = childrenByKey.get(row.stableKey);
      if (!current) {
        childrenByKey.set(row.stableKey, row);
        continue;
      }
      const rowIsDraft = row.status === "DRAFT";
      const currentIsDraft = current.status === "DRAFT";
      if (rowIsDraft && !currentIsDraft) {
        childrenByKey.set(row.stableKey, row);
        continue;
      }
      if (rowIsDraft === currentIsDraft && row.version > current.version) {
        childrenByKey.set(row.stableKey, row);
      }
    }
    const children = [...childrenByKey.values()]
      .sort((a, b) => a.displaySequence - b.displaySequence || a.label.localeCompare(b.label))
      .map((row) => ({
        stableKey: row.stableKey,
        cycleId: row.id,
        nodeKind: row.nodeKind === "KEY_TIME" ? ("KEY_TIME" as const) : ("PERIOD" as const),
        label: row.label,
        window: formatCycleWindow(row.startLocal, row.endLocal, row.overnight),
        status: row.status === "DRAFT" ? ("DRAFT" as const) : ("PUBLISHED" as const),
        description: row.description,
        cycleType: row.cycleType,
        applicableDaysOfWeek: row.applicableDaysOfWeek,
        effectiveFrom: toServiceDateKey(row.effectiveFrom),
        parentStableKey: row.parentStableKey,
        startLocal: row.startLocal,
        endLocal: row.endLocal,
        mealType: row.mealType,
        locationInheritFromParent: row.locationInheritFromParent,
        locationMode: row.locationMode,
        unitIds: row.unitIds,
        spaceIds: row.spaceIds,
        overnight: row.overnight,
        effectiveTo: row.effectiveTo ? toServiceDateKey(row.effectiveTo) : null,
        expectedMilestones: [...row.expectedMilestones],
        milestoneTimes: row.milestoneTimes.map((time) => ({
          unitId: time.unitId,
          milestone: time.milestone,
          configuredTime: time.configuredTime,
        })),
        occurrenceTracking: row.occurrenceTracking,
        keyPointGrain: row.keyPointGrain ?? "LOCATION",
        keyTimeGroups: (row.keyTimeGroups ?? []).map((group) => ({
          ...(group.id ? { id: group.id } : {}),
          dueLocal: group.dueLocal,
          spaceIds: [...group.spaceIds],
          ...(group.displaySequence != null ? { displaySequence: group.displaySequence } : {}),
        })),
      }));

    return {
      stableKey,
      label: draft?.label ?? live?.label ?? upcoming?.label ?? stableKey,
      liveWindow: live ? formatCycleWindow(live.startLocal, live.endLocal, live.overnight) : null,
      draftWindow: draft ? formatCycleWindow(draft.startLocal, draft.endLocal, draft.overnight) : null,
      draftStartLocal: draft?.startLocal ?? null,
      draftEndLocal: draft?.endLocal ?? null,
      draftCycleId: draft?.id ?? null,
      draftEffectiveFrom: draft ? toServiceDateKey(draft.effectiveFrom) : null,
      draftDays: draft?.applicableDaysOfWeek ?? [],
      draftLocationMode: draft?.locationMode ?? "ALL_DEPARTMENT_UNITS",
      draftDescription: draft?.description ?? null,
      draftCycleType: draft?.cycleType ?? "CUSTOM",
      draftOvernight: draft?.overnight ?? false,
      draftEffectiveTo: draft?.effectiveTo ? toServiceDateKey(draft.effectiveTo) : null,
      draftUnitIds: draft?.unitIds ?? [],
      draftSpaceIds: draft?.spaceIds ?? [],
      draftExpectedMilestones: draft?.expectedMilestones ? [...draft.expectedMilestones] : [],
      draftMilestoneTimes: (draft?.milestoneTimes ?? []).map((time) => ({
        unitId: time.unitId,
        milestone: time.milestone,
        configuredTime: time.configuredTime,
      })),
      mealType: draft ? draft.mealType : (live?.mealType ?? upcoming?.mealType ?? null),
      scheduledEffectiveFrom: upcoming ? toServiceDateKey(upcoming.effectiveFrom) : null,
      windowStartLocal: drawn?.startLocal ?? null,
      windowEndLocal: drawn?.endLocal ?? null,
      windowOvernight: drawn?.overnight ?? false,
      daysOfWeek: drawn?.applicableDaysOfWeek ?? [],
      children,
    };
  });
}

export function currentOperatingRhythmLabels(
  rows: readonly CycleLifecycleRow[],
  todayKey: string,
): string[] {
  return presentOperatingRhythmRoots(rows, todayKey)
    .filter((root) => root.liveWindow)
    .map((root) => root.label);
}

export function draftOperatingRhythmRootCount(roots: readonly OperatingRhythmRootView[]): number {
  return roots.filter((root) => root.draftCycleId).length;
}
