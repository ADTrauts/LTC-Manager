import type {
  OperatingRhythmChildView,
  OperatingRhythmKeyTimeGroupView,
  OperatingRhythmRootView,
} from "@/lib/department-administration/operating-rhythm";
import { periodCrossesMidnight } from "@/lib/operational-cycles/day-column-layout";

export function rootColumnId(root: OperatingRhythmRootView): string {
  return root.draftCycleId ?? `live:${root.stableKey}`;
}

export function keyPointColumnId(
  child: Pick<OperatingRhythmChildView, "cycleId">,
  group: OperatingRhythmKeyTimeGroupView,
  index: number,
): string {
  return group.id ? `${child.cycleId}:${group.id}` : `${child.cycleId}:${index}`;
}

export function findKeyPointChild(
  roots: readonly OperatingRhythmRootView[],
  segmentId: string,
): OperatingRhythmChildView | null {
  return (
    roots
      .flatMap((root) => root.children)
      .find((child) => child.nodeKind === "KEY_TIME" && segmentId.startsWith(`${child.cycleId}:`)) ?? null
  );
}

export function findKeyTimeGroup(
  child: OperatingRhythmChildView,
  segmentId: string,
  groupIndex?: number,
): { group: OperatingRhythmKeyTimeGroupView; index: number } | null {
  const prefix = `${child.cycleId}:`;
  if (!segmentId.startsWith(prefix)) return null;
  const token = segmentId.slice(prefix.length);
  const byId = child.keyTimeGroups.findIndex((group) => group.id === token);
  if (byId >= 0) return { group: child.keyTimeGroups[byId]!, index: byId };
  // A real group id that is no longer present must not fall through to an old array index.
  if (token && !/^\d+$/.test(token)) return null;
  const numeric = Number(token);
  if (Number.isInteger(numeric) && child.keyTimeGroups[numeric]) {
    return { group: child.keyTimeGroups[numeric]!, index: numeric };
  }
  if (groupIndex != null && child.keyTimeGroups[groupIndex] && !child.keyTimeGroups[groupIndex]?.id) {
    return { group: child.keyTimeGroups[groupIndex]!, index: groupIndex };
  }
  return null;
}

export function replaceKeyTimeGroupDue(
  groups: readonly OperatingRhythmKeyTimeGroupView[],
  match: { id?: string; index: number },
  dueLocal: string,
): OperatingRhythmKeyTimeGroupView[] {
  return groups.map((group, index) => {
    const same = match.id ? group.id === match.id : index === match.index;
    return same ? { ...group, dueLocal } : group;
  });
}

export function overnightFromWindow(
  startLocal: string,
  endLocal: string | null,
  original?: { startLocal: string; endLocal: string; overnight: boolean },
): boolean {
  // The same clock pair can describe five minutes or a full day plus five minutes.
  if (original?.overnight && startLocal && endLocal &&
      startLocal === original.startLocal && endLocal === original.endLocal) {
    return true;
  }
  if (endLocal && startLocal && endLocal === startLocal) return true;
  return periodCrossesMidnight(startLocal, endLocal);
}

export function resolveRhythmSelection(
  roots: readonly OperatingRhythmRootView[],
  selectedId: string | null,
  fallback?: { cycleId: string; spaceIds: readonly string[]; dueLocal?: string } | null,
): string | null {
  if (!selectedId) return null;
  for (const root of roots) {
    if (rootColumnId(root) === selectedId) return selectedId;
    for (const child of root.children) {
      if (child.cycleId === selectedId) return selectedId;
      if (child.nodeKind !== "KEY_TIME") continue;
      const found = findKeyTimeGroup(child, selectedId);
      if (found) return keyPointColumnId(child, found.group, found.index);
    }
  }
  if (!fallback) return null;
  const child = roots.flatMap((root) => root.children).find((item) => item.cycleId === fallback.cycleId);
  if (!child || child.nodeKind !== "KEY_TIME") return null;
  const rooms = [...fallback.spaceIds].sort().join(",");
  const matches = child.keyTimeGroups
    .map((group, index) => ({ group, index }))
    .filter(({ group }) => [...group.spaceIds].sort().join(",") === rooms);
  if (matches.length === 1) return keyPointColumnId(child, matches[0]!.group, matches[0]!.index);
  return null;
}

export function appendPeriodDraftFields(
  form: FormData,
  input: {
    cycleId: string;
    label: string;
    description: string | null;
    cycleType: string;
    startLocal: string;
    endLocal: string;
    overnight?: boolean;
    days: readonly number[];
    effectiveFrom: string;
    effectiveTo: string | null;
    parentStableKey: string | null;
    locationMode: string;
    unitIds: readonly string[];
    spaceIds: readonly string[];
    inherit: boolean;
    mealType: string | null;
    expectedMilestones: readonly string[];
    milestoneTimes: ReadonlyArray<{ unitId: string; configuredTime: string }>;
  },
) {
  form.set("cycleId", input.cycleId);
  form.set("label", input.label);
  form.set("description", input.description ?? "");
  form.set("cycleType", input.cycleType);
  form.set("nodeKind", "PERIOD");
  form.set("startLocal", input.startLocal);
  form.set("endLocal", input.endLocal);
  form.set("applicableDaysOfWeek", input.days.join(","));
  form.set("effectiveFrom", input.effectiveFrom);
  form.set("effectiveTo", input.effectiveTo ?? "");
  form.set("parentStableKey", input.parentStableKey ?? "");
  form.set("locationMode", input.locationMode);
  form.set("unitIds", input.unitIds.join(","));
  form.set("spaceIds", input.spaceIds.join(","));
  form.set(
    "overnight",
    String(input.overnight ?? overnightFromWindow(input.startLocal, input.endLocal)),
  );
  form.set("locationInheritFromParent", input.inherit ? "true" : "false");
  form.set("expectedMilestones", input.expectedMilestones.join(","));
  form.set(
    "serviceStartTimes",
    JSON.stringify(
      input.milestoneTimes.map((time) => ({
        unitId: time.unitId,
        configuredTime: time.configuredTime,
      })),
    ),
  );
  if (input.mealType) form.set("mealType", input.mealType);
}

export function appendKeyPointDraftFields(
  form: FormData,
  child: OperatingRhythmChildView,
  groups: readonly OperatingRhythmKeyTimeGroupView[],
  nextDayKey: string,
) {
  form.set("cycleId", child.cycleId);
  form.set("label", child.label);
  form.set("description", child.description ?? "");
  form.set("cycleType", child.cycleType);
  form.set("nodeKind", "KEY_TIME");
  form.set("applicableDaysOfWeek", child.applicableDaysOfWeek.join(","));
  form.set("effectiveFrom", child.effectiveFrom ?? nextDayKey);
  form.set("effectiveTo", child.effectiveTo ?? "");
  form.set("parentStableKey", child.parentStableKey ?? "");
  form.set("locationMode", child.locationMode);
  form.set("unitIds", child.unitIds.join(","));
  form.set("spaceIds", child.spaceIds.join(","));
  form.set("locationInheritFromParent", child.locationInheritFromParent ? "true" : "false");
  form.set("overnight", String(child.overnight));
  form.set("expectedMilestones", child.expectedMilestones.join(","));
  form.set(
    "serviceStartTimes",
    JSON.stringify(
      child.milestoneTimes.map((time) => ({
        unitId: time.unitId,
        configuredTime: time.configuredTime,
      })),
    ),
  );
  if (child.mealType) form.set("mealType", child.mealType);
  form.set(
    "keyTimeGroups",
    JSON.stringify(groups.map((group) => ({ dueLocal: group.dueLocal, spaceIds: group.spaceIds }))),
  );
}
