import type { OfflineBundleIssuance, Prisma } from "@prisma/client";
import { z } from "zod";

import type { AppJwtPayload } from "@/lib/auth";
import { LIMITS, PROTOCOL } from "./contract";

// Only identifiers already on the device travel with an explicit sign-out.
// They cannot replace a signed session, current assignment or fresh PIN proof.
const commandIds = z.array(z.string().uuid()).min(1).max(LIMITS.commands);
const pendingList = z.array(z.object({
  issuanceId: z.string().cuid(), commandIds,
}).strict()).max(LIMITS.envelopes).refine(rows =>
  rows.reduce((count, row) => count + row.commandIds.length, 0) <= LIMITS.commands &&
  new Set(rows.map(row => row.issuanceId)).size === rows.length,
);
export type PendingPinWork = z.infer<typeof pendingList>;

export function pendingPinWork(value: unknown): PendingPinWork {
  const parsed = pendingList.safeParse(value);
  return parsed.success ? parsed.data : [];
}

const handoff = z.object({
  version: z.number().int().nonnegative(),
  endedAt: z.number().int().positive(),
  commandIds,
  review: z.string().length(64).optional(),
}).strict();

export function pinHandoff(envelope: Prisma.JsonValue) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return null;
  const parsed = handoff.safeParse(envelope.pinHandoff);
  return parsed.success ? parsed.data : null;
}

export function matchesPinOwner(row: OfflineBundleIssuance, session: AppJwtPayload) {
  return session.authKind === "employee" && session.authMethod === "QUICK_PIN" &&
    session.scopeKind === "facility" && !!session.activeUnitId &&
    session.facilityId === row.facilityId && row.deviceFacilityId === row.facilityId &&
    row.unitId === session.activeUnitId && row.deviceBoundUnitId === row.unitId &&
    row.actorEmployeeId === session.uid && !row.actorUserId && session.role === row.actorRole &&
    row.authMethod === "QUICK_PIN" && row.bundleVersion === PROTOCOL;
}

// Called only by the successful compare-and-increment in the logout transaction.
// Keep the original issuance, encryption inputs, lease and command identities.
// A later logout can narrow this list, never add work to an ended session.
export async function recordPinHandoffs(
  tx: Prisma.TransactionClient, session: AppJwtPayload, version: number, pending: PendingPinWork,
) {
  if (!pending.length || !session.facilityId || !session.activeUnitId) return;
  const rows = await tx.offlineBundleIssuance.findMany({
    where: {
      id: { in: pending.map(item => item.issuanceId) },
      facilityId: session.facilityId, actorEmployeeId: session.uid, unitId: session.activeUnitId,
      authMethod: "QUICK_PIN", bundleVersion: PROTOCOL,
    },
  });
  const now = Date.now();
  for (const row of rows) {
    const envelope = row.recoveryKeyEnvelope;
    if (!matchesPinOwner(row, session) || !envelope || typeof envelope !== "object" || Array.isArray(envelope)) continue;
    const request = pending.find(item => item.issuanceId === row.id);
    if (!request) continue;
    const previous = pinHandoff(envelope);
    const first = row.sessionVersion === version;
    if (!first && (row.sessionVersion > version || previous?.version !== version)) continue;
    const ids = first ? request.commandIds : request.commandIds.filter(id => previous!.commandIds.includes(id));
    if (!ids.length) continue;
    await tx.offlineBundleIssuance.update({
      where: { id: row.id },
      data: { recoveryKeyEnvelope: {
        ...envelope,
        pinHandoff: { version: version + 1, endedAt: first ? now : previous!.endedAt, commandIds: ids },
      } },
    });
  }
}
