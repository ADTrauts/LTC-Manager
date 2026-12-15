import { buildCyclesByStableKey } from "@/lib/operational-cycles/effective-cycle-spaces";
import { cycleAppliesToSpace, cycleAppliesToUnit } from "@/lib/operational-cycles/resolve-operational-cycle";
import type { CycleUnitScope, OperationalCycleDefinition } from "@/lib/operational-cycles/types";

type CoveragePlace = {
  id: string | null;
  unitId: string | null;
  unit: { unitType: CycleUnitScope["unitType"] } | null;
};

/**
 * The same room scope Planning uses before it evaluates a need.
 * An explicit cycle stays on its rooms. A department-wide cycle still reaches every responsible room.
 */
export function coverageCyclesForPlace<T extends OperationalCycleDefinition>(
  cycles: readonly T[],
  place: CoveragePlace,
): T[] {
  const byStableKey = buildCyclesByStableKey(cycles);
  return cycles.filter((cycle) => cycle.nodeKind === "PERIOD").filter((cycle) =>
    place.unitId && place.unit
      ? cycleAppliesToUnit(
          cycle,
          {
            id: place.unitId,
            unitType: place.unit.unitType,
            spaceIds: place.id ? [place.id] : [],
          },
          byStableKey,
        )
      : place.id !== null && cycleAppliesToSpace(cycle, place.id, byStableKey),
  );
}
