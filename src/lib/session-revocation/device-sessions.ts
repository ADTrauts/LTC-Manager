import type { DeviceSession, Prisma } from "@prisma/client";

import type { AppJwtPayload } from "@/lib/auth";
import { revokeAllPushSubscriptionsForUser } from "@/lib/notifications/push-subscription";

type DB = Prisma.TransactionClient;
type Session = AppJwtPayload;
function owner(session: Session) {
  return { actorRef: session.authKind + ":" + session.uid, sessionVersion: session.sessionVersion! };
}

function matches(row: DeviceSession, session: Session) {
  return row.actorRef === owner(session).actorRef && row.sessionVersion === session.sessionVersion;
}

// A display hint only. Never store the raw user agent, IP address, JWT or PIN.
function deviceLabel(ua: string) {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return "Tablet";
  if (/Mobile|iPhone/i.test(ua)) return "Phone";
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return "Computer";
  return "Browser";
}

function registration(session: Session, ua: string) {
  if (!session.deviceSessionId || !session.uid || !session.exp || !session.iat ||
      session.authKind === "harbor_staff" || !Number.isSafeInteger(session.sessionVersion)) {
    throw new Error("Session identifier required.");
  }
  return {
    ...owner(session), sessionKey: session.deviceSessionId,
    label: deviceLabel(ua), unitId: session.authKind === "employee" ? session.activeUnitId ?? null : null,
    signedInAt: new Date(session.iat * 1000), expiresAt: new Date(session.exp * 1000),
  };
}

/** Both proxy and server actions check this, even for a stale workspace about to be reminted. */
export async function deviceRevoked(db: DB, session: Session): Promise<boolean> {
  // Only internal service payloads and test doubles can omit the key. Verified cookies carry one.
  if (!session.deviceSessionId || !db.deviceSession) return false;
  const row = await db.deviceSession.findUnique({ where: { sessionKey: session.deviceSessionId } });
  if (!row) return false; // A legacy User or a new context may be observed before first registration.
  if (!matches(row, session)) return true;
  if (!row.revokedAt) return false;
  if (!row.acknowledgedAt) {
    await db.deviceSession.updateMany({
      where: { id: row.id, ...owner(session), acknowledgedAt: null },
      data: { acknowledgedAt: new Date() },
    });
  }
  return true;
}

/** Never clear revocation, even if a delayed tab checks in after a remote sign-out. */
export async function observeDevice(db: DB, session: Session, ua: string) {
  const data = registration(session, ua);
  let row = await db.deviceSession.findUnique({ where: { sessionKey: data.sessionKey } });
  if (!row) {
    await db.deviceSession.createMany({ data: [data], skipDuplicates: true });
    row = await db.deviceSession.findUniqueOrThrow({ where: { sessionKey: data.sessionKey } });
  }
  if (!matches(row, session) || row.revokedAt) return null;
  if (Date.now() - +row.lastActiveAt > 45000 || row.unitId !== data.unitId || +data.expiresAt > +row.expiresAt) {
    const refreshed = await db.deviceSession.updateMany({
      where: { id: row.id, ...owner(session), revokedAt: null },
      data: {
        lastActiveAt: new Date(), unitId: data.unitId,
        ...(+data.expiresAt > +row.expiresAt ? { expiresAt: data.expiresAt } : {}),
      },
    });
    if (!refreshed.count) return null;
  }
  return row;
}

export async function endDeviceSession(db: DB, session: Session): Promise<"revoked" | "skipped"> {
  if (!session.deviceSessionId || !session.uid || !session.exp || !session.iat ||
      !Number.isSafeInteger(session.sessionVersion) || session.sessionVersion! < 0) return "skipped";
  const now = new Date();
  const data = registration(session, "");
  await db.deviceSession.createMany({
    data: [{ ...data, revokedAt: now, acknowledgedAt: now }], skipDuplicates: true,
  });
  const updated = await db.deviceSession.updateMany({
    where: { ...owner(session), sessionKey: data.sessionKey, revokedAt: null },
    data: { revokedAt: now, acknowledgedAt: now },
  });
  if (updated.count) return "revoked";
  const prior = await db.deviceSession.findUnique({ where: { sessionKey: data.sessionKey } });
  return prior?.revokedAt && matches(prior, session) ? "revoked" : "skipped";
}

export async function registerLogin(db: DB, session: Session, previous: Session | null, ua: string) {
  if (previous?.deviceSessionId && previous.deviceSessionId !== session.deviceSessionId) {
    await endDeviceSession(db, previous);
  }
  if (!await observeDevice(db, session, ua)) throw new Error("Sign in again.");
  // No signed token from an expired login can outlive the additional cookie lifetime.
  await db.deviceSession.deleteMany({
    where: { actorRef: owner(session).actorRef, expiresAt: { lt: new Date(Date.now() - 86400000) } },
  });
}

export async function ownDevices(db: DB, session: Session, currentId: string) {
  const rows = await db.deviceSession.findMany({
    where: { ...owner(session), expiresAt: { gt: new Date() }, acknowledgedAt: null },
    orderBy: [{ lastActiveAt: "desc" }, { id: "asc" }],
    select: { id: true, label: true, signedInAt: true, lastActiveAt: true, revokedAt: true, unitId: true },
  });
  const units = session.authKind === "employee" && session.facilityId
    ? await db.unit.findMany({
      where: { facilityId: session.facilityId, id: { in: rows.flatMap(row => row.unitId ? [row.unitId] : []) } },
      select: { id: true, name: true },
    }) : [];
  const names = new Map(units.map(unit => [unit.id, unit.name]));
  return rows.map(({ unitId, ...row }) => ({
    ...row, current: row.id === currentId, unitName: unitId ? names.get(unitId) ?? null : null,
  })).sort((a,b) => Number(b.current) - Number(a.current));
}

/** Restrict the mutation itself to the authenticated identity and exclude the caller. */
export async function revokeOtherDevices(db: DB, session: Session, currentId: string, id?: string) {
  const now = new Date();
  const live = { ...owner(session), revokedAt: null, expiresAt: { gt: now } };
  const current = await db.deviceSession.findFirst({
    where: { ...live, id: currentId, sessionKey: session.deviceSessionId }, select: { id: true },
  });
  if (!current || id === current.id) return false;
  const result = await db.deviceSession.updateMany({
    where: { ...live, id: id ?? { not: current.id } }, data: { revokedAt: now },
  });
  // Push subscriptions are User-scoped today. Retain the existing conservative logout policy.
  if (result.count && session.authKind === "user") {
    await revokeAllPushSubscriptionsForUser(db, { userId: session.uid, now });
  }
  return !id || result.count === 1;
}
