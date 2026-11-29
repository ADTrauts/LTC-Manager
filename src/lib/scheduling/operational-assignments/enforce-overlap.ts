import type { Prisma, PrismaClient } from "@prisma/client";

import { loadFacilityTimezone, facilityLocalDateToServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { adjacentAssignmentDates, datedResponsibilityWindowsOverlap } from "./responsibility-window";

type DbClient = PrismaClient | Prisma.TransactionClient;

export type OverlapCandidate = {
  id: string;
  startsAt: Date | null;
  endsAt: Date | null;
  status: string;
};

/** Commitments follow the employee across all Departments in the facility. */
export function activeAssignmentWindowScope(facilityId: string, serviceDate: Date): Prisma.OperationalAssignmentWhereInput {
  return {
    facilityId,
    serviceDate: { in: adjacentAssignmentDates(serviceDate) },
    status: { in: ["PLANNED", "ACTIVE"] },
  };
}

/**
 * Write-time overlap check for the same employee on the same or adjacent operational dates.
 * Excludes CANCELLED/COMPLETED and optionally an assignment being edited.
 */
export async function assertNoOverlappingActiveAssignments(
  client: DbClient,
  input: {
    facilityId: string;
    employeeId: string;
    serviceDate: Date;
    timezone?: string;
    startsAt: Date | null;
    endsAt: Date | null;
    excludeAssignmentId?: string;
  },
): Promise<void> {
  const existing = await client.operationalAssignment.findMany({
    where: {
      ...activeAssignmentWindowScope(input.facilityId, input.serviceDate),
      employeeId: input.employeeId,
      ...(input.excludeAssignmentId ? { id: { not: input.excludeAssignmentId } } : {}),
    },
    select: { id: true, serviceDate: true, startsAt: true, endsAt: true, roleLabel: true },
  });

  if (existing.length === 0) return;
  const timezone = input.timezone ?? await loadFacilityTimezone(client, input.facilityId);
  for (const row of existing) {
    if (datedResponsibilityWindowsOverlap(input, row, timezone)) {
      if (row.serviceDate.getTime() !== input.serviceDate.getTime()) {
        throw new Error("Overlapping Assignment on an adjacent service date is not allowed.");
      }
      throw new Error(
        `Overlapping Assignment is not allowed. Conflicts with "${row.roleLabel}" (${row.id}).`,
      );
    }
  }
}

/**
 * Acquire a per-employee advisory lock inside a transaction to serialize overlap checks.
 * Uses PostgreSQL hashtext of a stable key.
 */
export async function lockEmployeeAssignmentDay(
  client: DbClient,
  employeeId: string,
  serviceDateKey: string,
): Promise<void> {
  // Lock in civil-date order. Tomorrow’s authors must observe today’s overnight writes.
  const [, today, tomorrow] = adjacentAssignmentDates(facilityLocalDateToServiceDate(serviceDateKey));
  for (const date of [today, tomorrow]) {
    const key = `oa:${employeeId}:${toServiceDateKey(date)}`;
    await client.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }
}
