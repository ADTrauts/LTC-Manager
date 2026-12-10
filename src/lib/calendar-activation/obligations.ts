import type { LogAttachmentTargetKind, Prisma } from "@prisma/client";
import type { PreviewPlace, PreviewSide } from "@/lib/calendar-preview/comparison";
import type { OperationalCycleDefinition } from "@/lib/operational-cycles/types";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  toServiceDateKey,
} from "@/lib/operational-time";
import { loadGoverningActivations } from "./governing";

type Tx = Prisma.TransactionClient;
type Department = { facilityId: string; departmentId: string };
type Binding = {
  targetKind: LogAttachmentTargetKind;
  spaceId: string | null;
  unitId: string | null;
  assetId: string | null;
};

function conflict(): never {
  // This must be safe even when the approver has no access to the protected form or room.
  throw new Error("A timing conflict requires review by the responsible owner.");
}

function intersects(
  place: PreviewPlace,
  target: { targetKind: LogAttachmentTargetKind; spaceId: string | null; unitId: string | null },
) {
  if (target.targetKind === "FACILITY" || target.targetKind === "DEPARTMENT") return true;
  if (!target.spaceId && !target.unitId) return true;
  if (place.kind === "UNIT") return place.id === target.unitId;
  return target.spaceId ? place.id === target.spaceId : target.unitId === place.unitId;
}

/**
 * A manager's visible comparison is not proof that all owner-only obligations survive.
 * Inspect only target ids. Never copy the private form, its owner, evidence or waiver
 * into Calendar. Any affected Cycle binding needs the owning workflow to resolve it.
 */
export async function assertCalendarObligationsSafe(
  tx: Tx,
  input: Department & {
    serviceDateKey: string;
    timezone: string;
    place: PreviewPlace;
    ordinary: PreviewSide;
    alternative: PreviewSide;
  },
) {
  const { facilityId, departmentId, place, ordinary, alternative } = input;
  const removed = ordinary.periods.filter((p) => !alternative.periods.some((next) => next.id === p.id));
  const added = alternative.periods.filter((p) => !ordinary.periods.some((previous) => previous.id === p.id));
  if (removed.length !== 1 || added.length !== 1) conflict();
  const changed = [removed[0], added[0]];
  const date = facilityLocalDateToServiceDate(input.serviceDateKey);
  const keys = changed.map((p) => p.stableKey);
  const bindings = await tx.logAttachment.findMany({
    where: {
      facilityId,
      departmentId,
      timingMode: "OPERATIONAL_CYCLE",
      status: { not: "RETIRED" },
      effectiveFrom: { lte: date },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }],
      cycleSelections: { some: { cycleStableKey: { in: keys } } },
      catalogDefinition: { purposeType: { not: "PROCEDURE" } },
    },
    select: {
      targetKind: true,
      spaceId: true,
      unitId: true,
      space: { select: { unitId: true } },
      asset: { select: { spaceId: true, unitId: true } },
    },
  });
  if (
    bindings.some((row) =>
      intersects(place, {
        targetKind: row.targetKind,
        spaceId: row.asset?.spaceId ?? row.spaceId,
        unitId: row.asset?.unitId ?? row.space?.unitId ?? row.unitId,
      }),
    )
  )
    conflict();

  // Department-grain points may have no room group. Check them directly, including
  // points that would be inherited from the replacement's usual weekday.
  const roots = await tx.departmentOperationalCycle.findMany({
    where: { facilityId, departmentId, id: { in: changed.map((p) => p.id) }, nodeKind: "PERIOD" },
    select: {
      id: true,
      applicableDaysOfWeek: true,
      expectedMilestones: true,
      milestoneTimes: { take: 1, select: { id: true } },
      dayExpectations: { where: { serviceDate: date }, take: 1, select: { id: true } },
    },
  });
  if (
    roots.length !== 2 ||
    roots.some(
      (row) => row.expectedMilestones.length || row.milestoneTimes.length || row.dayExpectations.length,
    )
  )
    conflict();
  const incomingDays = roots.find((row) => row.id === added[0].id)!.applicableDaysOfWeek;
  const room = place.kind === "SPACE" ? { spaceId: place.id } : { space: { unitId: place.id } };
  const linked = await tx.departmentOperationalCycle.findFirst({
    where: {
      facilityId,
      departmentId,
      nodeKind: "KEY_TIME",
      parentStableKey: { in: keys },
      AND: [
        {
          OR: [
            { keyPointGrain: "DEPARTMENT" },
            { keyTimeGroups: { some: { rooms: { some: room } } } },
            { keyTimeDayExpectations: { some: { serviceDate: date, ...room } } },
          ],
        },
        {
          OR: [
            { keyTimeDayExpectations: { some: { serviceDate: date, ...room } } },
            {
              keyPointActuals: {
                some: {
                  serviceDate: date,
                  ...(place.kind === "SPACE" ? { OR: [{ spaceId: null }, { spaceId: place.id }] } : {}),
                },
              },
            },
            {
              status: "PUBLISHED",
              effectiveFrom: { lte: date },
              AND: [
                { OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] },
                {
                  OR: [
                    { applicableDaysOfWeek: { has: date.getUTCDay() } },
                    { parentStableKey: added[0].stableKey, applicableDaysOfWeek: { hasSome: incomingDays } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    select: { id: true },
  });
  if (linked) conflict();
}

async function decisionDates(tx: Tx, scope: Department, from: Date, to: Date | null) {
  return tx.departmentCalendarDecision.findMany({
    where: {
      facilityId: scope.facilityId,
      departmentId: scope.departmentId,
      serviceDate: { gte: from, ...(to ? { lte: to } : {}) },
    },
    distinct: ["serviceDate"],
    select: { serviceDate: true },
  });
}

/** Called inside the existing Rhythm publication transaction. A new dependent
 * Phase or Key Point cannot bypass the check made when the date was approved. */
export async function assertRhythmChildSafe(
  tx: Tx,
  { facilityId, departmentId }: Department,
  cycle: OperationalCycleDefinition,
) {
  const parent = cycle.parentStableKey;
  if (!parent) return;
  const scope = { facilityId, departmentId };
  const dates = await decisionDates(tx, scope, cycle.effectiveFrom, cycle.effectiveTo);
  for (const { serviceDate } of dates) {
    const [saved] = await loadGoverningActivations(tx, {
      ...scope,
      serviceDateKey: toServiceDateKey(serviceDate),
    });
    if (!saved || (parent !== saved.ordinaryStableKey && parent !== saved.alternativeStableKey)) continue;
    const rooms = new Set(saved.responsibleSpaceIds);
    const affected =
      cycle.nodeKind === "KEY_TIME"
        ? cycle.keyPointGrain === "DEPARTMENT" ||
          cycle.keyTimeGroups.some((group) => group.spaceIds.some((id) => rooms.has(id)))
        : cycle.locationInheritFromParent ||
          cycle.locationMode === "ALL_DEPARTMENT_UNITS" ||
          (saved.place.unitId !== null && cycle.unitIds.includes(saved.place.unitId)) ||
          cycle.spaceIds.some((id) => rooms.has(id));
    if (!affected) continue;
    if (cycle.applicableDaysOfWeek.includes(serviceDate.getUTCDay())) conflict();
    if (parent !== saved.alternativeStableKey) continue;
    // Also protect duties that normally accompany the off-weekday replacement.
    const source = await tx.departmentOperationalCycle.findFirst({
      where: { ...scope, id: saved.alternativePeriodId },
      select: { applicableDaysOfWeek: true },
    });
    if (!source || source.applicableDaysOfWeek.some((d) => cycle.applicableDaysOfWeek.includes(d)))
      conflict();
  }
}

/** Serialize both directions of the dependency. Later Records authoring cannot
 * introduce a moving slot after a manager has already approved the date. */
export async function assertRecordBindingSafe(
  tx: Tx,
  input: Department & Binding & { cycleStableKeys: string[]; fromKey: string; toKey: string | null },
) {
  if (!input.cycleStableKeys.length) return;
  const { facilityId, departmentId } = input;
  const [facility] = await tx.$queryRaw<Array<{ timezone: string }>>`
    SELECT "timezone" FROM "Facility" WHERE "id" = ${facilityId} FOR UPDATE
  `;
  if (!facility) conflict();
  const today = toServiceDateKey(getFacilityServiceDate(facility.timezone, new Date()));
  const dates = await decisionDates(
    tx,
    input,
    facilityLocalDateToServiceDate(input.fromKey > today ? input.fromKey : today),
    input.toKey ? facilityLocalDateToServiceDate(input.toKey) : null,
  );
  if (!dates.length) return;
  const asset = input.assetId
    ? await tx.asset.findFirst({
        where: { id: input.assetId, unit: { facilityId } },
        select: { spaceId: true, unitId: true },
      })
    : null;
  const space = input.spaceId
    ? await tx.unitSpace.findFirst({
        where: { id: input.spaceId, facilityId },
        select: { unitId: true },
      })
    : null;
  const target = {
    targetKind: input.targetKind,
    spaceId: asset?.spaceId ?? input.spaceId,
    unitId: asset?.unitId ?? space?.unitId ?? input.unitId,
  };
  for (const { serviceDate } of dates) {
    const decisions = await loadGoverningActivations(tx, {
      facilityId,
      departmentId,
      serviceDateKey: toServiceDateKey(serviceDate),
    });
    if (
      decisions.some(
        (d) =>
          (input.cycleStableKeys.includes(d.ordinaryStableKey) ||
            input.cycleStableKeys.includes(d.alternativeStableKey)) &&
          intersects(d.place, target),
      )
    )
      conflict();
  }
}
