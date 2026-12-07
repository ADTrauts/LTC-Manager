import type { DepartmentCalendarDecision, Prisma } from "@prisma/client";
import type { PreviewPlace, PreviewSide } from "@/lib/calendar-preview/comparison";
import { findPeriodForDate } from "@/lib/department-operators/periods";
import { facilityLocalDateToServiceDate, getFacilityServiceDate } from "@/lib/operational-time";
import type { CalendarBoard } from "./establishment";

export type GoverningActivation = {
  id: string;
  reviewRequired?: boolean;
  responsibleSpaceIds: string[];
  placeKey: string;
  place: PreviewPlace;
  ordinaryPeriodId: string;
  alternativePeriodId: string;
  ordinaryStableKey: string;
  alternativeStableKey: string;
  timezone: string;
  ordinary: PreviewSide;
  alternative: PreviewSide;
};
export type DecisionSnapshot = Omit<GoverningActivation, "id" | "reviewRequired"> & {
  basis: string;
  observance: string;
  operatorOrganizationId: string;
};

export function decisionSnapshot(row: DepartmentCalendarDecision): DecisionSnapshot {
  const value = row.snapshot as unknown as DecisionSnapshot;
  if (
    !value?.place?.id ||
    !value.alternative?.periods?.some((p) => p.id === value.alternativePeriodId) ||
    !value.ordinary?.periods?.some((p) => p.id === value.ordinaryPeriodId)
  ) {
    throw new Error("The saved Calendar decision needs review.");
  }
  return value;
}

export function latestCalendarDecision(tx: Prisma.TransactionClient, board: CalendarBoard) {
  return tx.departmentCalendarDecision.findFirst({
    where: {
      facilityId: board.facilityId,
      departmentId: board.departmentId,
      serviceDate: facilityLocalDateToServiceDate(board.serviceDateKey),
    },
    orderBy: { number: "desc" },
  });
}

// Operational readers receive only the approved projections, never the manager's reason,
// actor, private comparison notes or another operator's source labels.
export async function loadGoverningActivations(
  tx: Prisma.TransactionClient,
  board: CalendarBoard,
  now = new Date(),
): Promise<GoverningActivation[]> {
  const row = await latestCalendarDecision(tx, board);
  if (!row || row.action === "WITHDRAW") return [];
  const snapshot = decisionSnapshot(row);
  const periods = await tx.departmentOperatorRelationship.findMany({
    where: { departmentId: board.departmentId, department: { facilityId: board.facilityId } },
    select: { id: true, organizationId: true, effectiveFrom: true, effectiveTo: true },
  });
  const owner = findPeriodForDate(periods, row.serviceDate);
  if (
    (owner?.id ?? null) !== row.operatorPeriodId ||
    (owner && owner.organizationId !== snapshot.operatorOrganizationId)
  ) {
    throw new Error("The operator for this date has changed. Review the Calendar decision.");
  }
  const {
    placeKey,
    place,
    ordinaryPeriodId,
    alternativePeriodId,
    ordinaryStableKey,
    alternativeStableKey,
    timezone,
    ordinary,
    alternative,
  } = snapshot;
  return [
    {
      id: row.id,
      responsibleSpaceIds: snapshot.responsibleSpaceIds,
      reviewRequired:
        row.action === "REVIEW_REQUIRED" && row.serviceDate > getFacilityServiceDate(snapshot.timezone, now),
      placeKey,
      place,
      ordinaryPeriodId,
      alternativePeriodId,
      ordinaryStableKey,
      alternativeStableKey,
      timezone,
      ordinary,
      alternative,
    },
  ];
}

/** Never release a different forecast by passage of time. Once service starts, staff
 * can fulfill the prepared basis. The unresolved review entry stays in history. */
export async function assertCalendarBoardCurrent(
  tx: Prisma.TransactionClient,
  board: CalendarBoard,
  now = new Date(),
) {
  const [saved] = await loadGoverningActivations(tx, board, now);
  if (!saved) return null;
  if (saved.reviewRequired) {
    throw new Error(
      "The observance changed after staffing was prepared. Review the Calendar decision first.",
    );
  }
  const { facilityId, departmentId } = board;
  const { place } = saved;
  const unit =
    place.kind === "UNIT"
      ? await tx.unit.findFirst({
          where: {
            facilityId,
            id: place.id,
            isActive: true,
            departmentResponsibilities: { some: { departmentId } },
          },
          select: { id: true },
        })
      : null;
  const rooms = await tx.unitSpace.count({
    where: {
      facilityId,
      id: { in: saved.responsibleSpaceIds },
      unitId: place.kind === "UNIT" ? place.id : place.unitId,
      isActive: true,
      responsibilities: { some: { departmentId } },
      OR: [
        { unitId: null },
        { unit: { isActive: true, OR: [{ hierarchyRole: null }, { hierarchyRole: { not: "STAGED" } }] } },
      ],
    },
  });
  if ((place.kind === "UNIT" && !unit) || rooms !== saved.responsibleSpaceIds.length)
    throw new Error("The operating location has changed. Review the saved Calendar decision.");
  return saved.id;
}
