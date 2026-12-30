import type { Prisma } from "@prisma/client";

/**
 * Both the row and the interval being claimed can be absent. Lock their logical
 * identity before checking availability, then read again under READ COMMITTED.
 * The assignment picker reviews the whole form, including all of its targets.
 */
export async function lockLogWrite(
  tx: Prisma.TransactionClient,
  kind: "assignment" | "scheduled",
  facilityId: string,
  key: string,
) {
  const scope = JSON.stringify(["canonical-log", kind, facilityId, key]);
  await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;
}
