import type { Prisma, PrismaClient } from "@prisma/client";
import { resolveCycleWindowInstants } from "@/lib/operational-cycles/cycle-windows";
import { buildCyclesByStableKey } from "@/lib/operational-cycles/effective-cycle-spaces";
import { loadPublishedCyclesForDate } from "@/lib/operational-cycles/load-published-cycles";
import { cycleAppliesToSpace, cycleAppliesToUnit } from "@/lib/operational-cycles/resolve-operational-cycle";
import { calledOffShiftExcludesAssignment } from "../call-off-window";
import { facilityLocalDateToServiceDate, loadFacilityTimezone, toServiceDateKey } from "@/lib/operational-time";
import { resolveCoverageExpectationsForLocation } from "./match-expectation";
import { flattenCoverageTemplateItems, selectRuntimeCoverageTemplates } from "./publication";

export async function loadPlanningCoverageDay(
  client: PrismaClient | Prisma.TransactionClient,
  input: { facilityId: string; departmentId: string; serviceDateKey: string; facilityTimezone?: string | null },
) {
  const { facilityId, departmentId, serviceDateKey } = input;
  const date = facilityLocalDateToServiceDate(serviceDateKey);
  const previous = new Date(date);
  previous.setUTCDate(previous.getUTCDate() - 1);
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + 1);
  const [versions, cycles, spaces, unitsWithoutRooms, shiftCallOffs, timezone] = await Promise.all([
    client.operationalAssignmentTemplate.findMany({
      where: { facilityId, departmentId, status: "PUBLISHED", isActive: true },
      include: {
        department: { select: { key: true } },
        workShift: { select: { name: true } },
        items: {
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          include: { unit: { select: { name: true } }, space: { select: { name: true, unitId: true } } },
        },
      },
    }),
    loadPublishedCyclesForDate(facilityId, departmentId, serviceDateKey, client),
    client.unitSpace.findMany({
      where: {
        facilityId, isActive: true, OR: [{ unitId: null }, { unit: { isActive: true } }],
        responsibilities: { some: { departmentId } },
      },
      select: { id: true, name: true, unitId: true, unit: { select: { name: true, unitType: true } } },
      orderBy: { id: "asc" },
    }),
    client.unit.findMany({
      where: {
        facilityId, isActive: true, departmentResponsibilities: { some: { departmentId } },
        childSpaces: { none: { isActive: true, responsibilities: { some: { departmentId } } } },
      },
      select: { id: true, name: true, unitType: true },
      orderBy: { id: "asc" },
    }),
    client.scheduleEntry.findMany({
      where: { employee: { facilityId }, departmentId, calledOffAt: { not: null }, date: { gte: previous, lte: next } },
      select: { employeeId: true, departmentId: true, plannedStart: true, plannedEnd: true, date: true },
    }),
    input.facilityTimezone ?? loadFacilityTimezone(client, facilityId),
  ]);
  const templates = selectRuntimeCoverageTemplates(versions, serviceDateKey);
  const items = flattenCoverageTemplateItems(templates);
  const byStableKey = buildCyclesByStableKey(cycles);
  const periods = cycles.filter(cycle => cycle.nodeKind === "PERIOD");
  const windows = new Map(periods.map(cycle => {
    const window = cycle.startLocal && cycle.endLocal ? resolveCycleWindowInstants({
      facilityTimezone: timezone, operationalDateKey: serviceDateKey,
      startLocal: cycle.startLocal, endLocal: cycle.endLocal, overnight: cycle.overnight,
    }) : null;
    return [cycle.stableKey, { startsAt: window?.startsAt ?? null, endsAt: window?.endsAt ?? null }] as const;
  }));

  // A published Unit need may survive after its last responsible child Space is removed.
  // Direct Department responsibility still permits a Unit-wide placement.
  const places = [...spaces, ...unitsWithoutRooms.map(unit => ({ id: null, name: null, unitId: unit.id, unit }))];
  const locations = places.map(space => {
    const applicableCycles = periods.filter(cycle => space.unitId && space.unit
      ? cycleAppliesToUnit(cycle, { id: space.unitId, unitType: space.unit.unitType, spaceIds: space.id ? [space.id] : [] }, byStableKey)
      : space.id !== null && cycleAppliesToSpace(cycle, space.id, byStableKey));
    const expectations = resolveCoverageExpectationsForLocation({
      items, context: { departmentId, spaceId: space.id, unitId: space.unitId }, cycles: applicableCycles,
    });
    return { space, applicableCycles, expectations };
  });
  const callOffs = shiftCallOffs.map(shift => ({ ...shift, serviceDateKey: toServiceDateKey(shift.date) }));
  function isCalledOff(employeeId: string, startsAt: Date | null, endsAt: Date | null) {
    return callOffs.some(shift => calledOffShiftExcludesAssignment({ shift,
      assignment: { employeeId, departmentId, serviceDateKey, startsAt, endsAt }, timeZone: timezone }));
  }
  return { facilityId, departmentId, serviceDateKey, templates, locations, cycles: byStableKey, windows, timezone, isCalledOff };
}

export type PlanningCoverageDay = Awaited<ReturnType<typeof loadPlanningCoverageDay>>;
