import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import { cycleLocationOwner } from "@/lib/operational-cycles/effective-cycle-spaces";
import { cycleAppliesToSpace } from "@/lib/operational-cycles/resolve-operational-cycle";
import type { CoverageTemplateVersionRow } from "./publication";

/** Check the period as well as the item's target, including the room's parent Unit. */
export function coveragePeriodsAtRoom(
  cycles: ReadonlyMap<string, OperationalCycleDefinition>,
  spaceId: string,
  unitId: string | null,
) {
  return [...cycles.values()].filter((cycle) => {
    if (cycle.nodeKind !== "PERIOD") return false;
    if (cycleAppliesToSpace(cycle, spaceId, cycles)) return true;
    if (cycle.calendarApproval) return false;
    const owner = cycleLocationOwner(cycle, cycles);
    return !!unitId && owner?.locationMode === "EXPLICIT_UNITS" && owner.unitIds.includes(unitId);
  });
}

/**
 * Use exactly the approved items for the replacement period, including after republication.
 * Keep the normal date selection for every other slot, even on a shared multi-period item.
 * Never turn an item whose only period was removed into an independent (empty list) need.
 */
export function coverageForCalendarDay<T extends CoverageTemplateVersionRow>(
  selected: T[],
  versions: readonly T[],
  cycles: readonly OperationalCycleDefinition[],
): T[] {
  const replacement = cycles.find((cycle) => cycle.calendarApproval);
  if (!replacement?.calendarApproval) return selected;
  const key = replacement.stableKey;
  const pins = new Set(replacement.calendarApproval.coverageItemIds);
  const ordinaryIds = new Set(selected.map((row) => row.id));
  const output: T[] = [];
  for (const row of versions) {
    if (row.status === "DRAFT") continue;
    const ordinary = ordinaryIds.has(row.id);
    const items = row.items.flatMap((item) => {
      const approved = pins.has(item.id);
      const keys = item.applicableOperationalCycleStableKeys;
      if (approved) {
        if (!keys.includes(key))
          throw new Error("The approved Coverage item has changed. Review the decision.");
        pins.delete(item.id);
        return [ordinary ? item : { ...item, applicableOperationalCycleStableKeys: [key] }];
      }
      if (!ordinary) return [];
      if (!keys.includes(key)) return [item];
      const remaining = keys.filter((value) => value !== key);
      return remaining.length ? [{ ...item, applicableOperationalCycleStableKeys: remaining }] : [];
    });
    if (items.length) output.push({ ...row, items });
  }
  if (pins.size) throw new Error("An approved Coverage item is unavailable. Review the saved decision.");
  return output.sort((a, b) => a.stableKey.localeCompare(b.stableKey) || a.version - b.version);
}
