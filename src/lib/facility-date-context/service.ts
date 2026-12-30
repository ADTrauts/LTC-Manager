import { Prisma, type FacilityDateAction, type FacilityDateStatus, type PrismaClient } from "@prisma/client";

import { lockFacilityForAdministratorChange, resolveCurrentInternalFacilityRole } from "@/lib/facility-access";
import { FACILITY_OPERATIONS_PAUSED_MESSAGE, facilityOperationsAreSuspended } from "@/lib/facility-operations-suspension";
import { resolveFacilityTimezone } from "@/lib/operational-time/resolve-facility-timezone";
import { facilityLocalDateToServiceDate, toServiceDateKey } from "@/lib/operational-time/service-date";
import { federalHolidayReferenceById } from "./federal-holidays";

type Actor = { facilityId: string; actorUserId: string };
type Db = PrismaClient | Prisma.TransactionClient;
type Access = "ADMIN" | "DRAFTER" | "MEMBER";
type ErrorCode = "FORBIDDEN" | "INVALID" | "CONFLICT" | "UNAVAILABLE";

export class DateContextError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
    this.name = "DateContextError";
  }
}

function forbidden() {
  return new DateContextError("FORBIDDEN", "You do not have access to this facility calendar action.");
}

function conflict() {
  return new DateContextError("CONFLICT", "This observance has changed. Reload it and review the current revision.");
}

function parseServiceDate(key: string) {
  if (typeof key === "string" && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(key)) {
    const date = facilityLocalDateToServiceDate(key);
    if (toServiceDateKey(date) === key) return date;
  }
  throw new DateContextError("INVALID", "Enter a valid facility date in YYYY-MM-DD format.");
}

// Facility access can be restored on the same row. A designation applies only to
// the grant active when the administrator made it, and to an activated account.
const activatedAccount = { isActive: true, emailVerifiedAt: { not: null }, passwordHash: { not: null } };
const grantSnapshot = { accessGrantedAt: true, access: { select: { grantedAt: true } } } as const;

function sameFacilityGrant(row: { accessGrantedAt: Date | null; access: { grantedAt: Date } }) {
  return row.accessGrantedAt?.getTime() === row.access.grantedAt.getTime();
}

/** Only the designation. The caller must independently establish the active internal role. */
export async function hasCurrentDateDraftDesignation(db: Db, actor: Actor): Promise<boolean> {
  const delegate = await db.facilityDateDrafter.findFirst({
    where: {
      facilityId: actor.facilityId, userId: actor.actorUserId,
      access: { isActive: true, revokedAt: null, user: activatedAccount },
    },
    select: grantSnapshot,
  });
  return delegate !== null && sameFacilityGrant(delegate);
}

export async function getDateContextAccess(db: Db, actor: Actor): Promise<Access | null> {
  const { facilityId, actorUserId: userId } = actor;
  const role = await resolveCurrentInternalFacilityRole(db, { facilityId, userId });
  if (!role) return null;
  if (role.roleKey === "FACILITY_ADMINISTRATOR") return "ADMIN";
  return await hasCurrentDateDraftDesignation(db, actor) ? "DRAFTER" : "MEMBER";
}

// The administrator transfer takes the same facility lock. Keep each affected live
// membership and user stable until the operation commits, including a simultaneous revocation.
async function authoringAccess(tx: Prisma.TransactionClient, actor: Actor, userIds: string[]) {
  const { facilityId } = actor;
  await lockFacilityForAdministratorChange(tx, facilityId);
  await tx.$queryRaw(Prisma.sql`
    SELECT a."id" FROM "UserFacilityAccess" a JOIN "User" u ON u."id" = a."userId"
    WHERE a."facilityId" = ${facilityId} AND a."userId" IN (${Prisma.join(userIds)})
    ORDER BY a."id" FOR SHARE OF a, u
  `);
  const access = await getDateContextAccess(tx, actor);
  if (access !== "ADMIN" && access !== "DRAFTER") throw forbidden();
  if (await facilityOperationsAreSuspended(tx, facilityId)) {
    throw new DateContextError("FORBIDDEN", FACILITY_OPERATIONS_PAUSED_MESSAGE);
  }
  return access;
}

export async function setDateDrafter(db: PrismaClient, input: Actor & { userId: string; enabled: boolean }) {
  return db.$transaction(async (tx) => {
    const { facilityId, actorUserId, userId, enabled } = input;
    if (await authoringAccess(tx, input, [actorUserId, userId]) !== "ADMIN") throw forbidden();
    if (typeof enabled !== "boolean" || !userId) {
      throw new DateContextError("INVALID", "Choose a facility account and its draft permission.");
    }
    if (!enabled) {
      await tx.facilityDateDrafter.deleteMany({ where: { facilityId, userId } });
      return;
    }
    const role = await resolveCurrentInternalFacilityRole(tx, { facilityId, userId });
    const grant = role && role.roleKey !== "FACILITY_ADMINISTRATOR"
      ? await tx.userFacilityAccess.findFirst({
        where: { id: role.accessId, user: activatedAccount }, select: { grantedAt: true },
      })
      : null;
    if (!grant) {
      throw new DateContextError("INVALID", "Choose an activated colleague with access to this facility.");
    }
    const where = { facilityId_userId: { facilityId, userId } };
    const previous = await tx.facilityDateDrafter.findUnique({ where, select: { accessGrantedAt: true } });
    if (previous?.accessGrantedAt?.getTime() === grant.grantedAt.getTime()) return;
    const designation = { accessGrantedAt: grant.grantedAt, grantedByUserId: actorUserId };
    await tx.facilityDateDrafter.upsert({
      where, create: { facilityId, userId, ...designation }, update: { ...designation, grantedAt: new Date() },
    });
  }, { isolationLevel: "ReadCommitted" });
}

const revisionFields = {
  occurrenceId: true, number: true, action: true, status: true, label: true, serviceDate: true,
  referenceId: true, governingTimezone: true, actorUserId: true, recordedAt: true, reason: true,
  actor: { select: { displayName: true } },
} satisfies Prisma.FacilityDateRevisionSelect;

type StoredRevision = Prisma.FacilityDateRevisionGetPayload<{ select: typeof revisionFields }>;

function revisionView({ actor, serviceDate, ...revision }: StoredRevision) {
  return { ...revision, serviceDate: toServiceDateKey(serviceDate), actorName: actor.displayName };
}

type Change = Actor & {
  occurrenceId: string;
  expectedRevision: number;
  action: FacilityDateAction;
  label: string;
  serviceDate: string;
  referenceId?: string | null;
  reason?: string | null;
};

function changeContent(input: Change, previous?: StoredRevision) {
  const action = input.action;
  const reason = input.reason?.trim() || null;
  if ((action === "CANCEL" || action === "CORRECT") && !reason) {
    throw new DateContextError("INVALID", "Give a reason for changing or cancelling the published observance.");
  }
  if (reason && reason.length > 1000) {
    throw new DateContextError("INVALID", "Keep the reason to 1,000 characters or fewer.");
  }
  if (action === "CANCEL" && previous) {
    return { label: previous.label, serviceDate: previous.serviceDate, referenceId: previous.referenceId, reason };
  }
  const label = input.label?.trim();
  if (!label || label.length > 160) {
    throw new DateContextError("INVALID", "Enter an observance name of up to 160 characters.");
  }
  const serviceDate = parseServiceDate(input.serviceDate);
  const referenceId = input.referenceId || null;
  if (referenceId && !federalHolidayReferenceById(referenceId)) {
    throw new DateContextError("INVALID", "Choose a known federal holiday reference.");
  }
  if (previous && referenceId !== previous.referenceId) {
    throw new DateContextError("INVALID", "Keep the original holiday reference when revising this observance.");
  }
  return { label, serviceDate, referenceId, reason };
}

function nextStatus(action: FacilityDateAction, previous?: StoredRevision): FacilityDateStatus {
  if (!previous || previous.status === "DRAFT") {
    if (action === "DRAFT") return "DRAFT";
    if (action === "PUBLISH") return "PUBLISHED";
  } else if (previous.status === "PUBLISHED") {
    if (action === "CORRECT") return "PUBLISHED";
    if (action === "CANCEL") return "CANCELLED";
  }
  throw new DateContextError("INVALID", "This action is unavailable for the current observance status.");
}

export async function changeObservance(db: PrismaClient, input: Change) {
  const { occurrenceId, facilityId, actorUserId, expectedRevision, action } = input;
  return db.$transaction(async (tx) => {
    const access = await authoringAccess(tx, input, [actorUserId]);
    if (access === "DRAFTER" && action !== "DRAFT") throw forbidden();
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(occurrenceId) ||
        !Number.isInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= 2_147_483_647) {
      throw new DateContextError("INVALID", "Reload the observance before saving.");
    }
    const occurrence = await tx.facilityDateOccurrence.findFirst({
      where: { id: occurrenceId, facilityId },
      select: {
        currentRevision: true,
        revisions: {
          where: { number: { in: [1, expectedRevision, expectedRevision + 1] } },
          select: revisionFields,
        },
      },
    });
    const first = occurrence?.revisions.find((revision) => revision.number === 1);
    if (access === "DRAFTER" && first && (first.actorUserId !== actorUserId || first.action !== "DRAFT")) {
      throw forbidden();
    }
    const previous = occurrence?.revisions.find((revision) => revision.number === expectedRevision);
    if (expectedRevision > 0 && !previous) throw conflict();
    const existing = occurrence?.revisions.find((revision) => revision.number === expectedRevision + 1);
    if (existing && (existing.action !== action || existing.actorUserId !== actorUserId)) throw conflict();
    const content = changeContent(input, previous);
    if (existing) {
      if (existing.label !== content.label || existing.serviceDate.getTime() !== content.serviceDate.getTime() ||
          existing.reason !== content.reason || existing.referenceId !== content.referenceId) throw conflict();
      return revisionView(existing);
    }
    if ((occurrence?.currentRevision ?? 0) !== expectedRevision) throw conflict();
    const status = nextStatus(action, previous);
    const number = expectedRevision + 1;
    // CURRENT_TIMESTAMP is the transaction start, which can precede a lock wait.
    // Record the instant this change was accepted and the service date's governing zone.
    const [basis] = await tx.$queryRaw<Array<{ timezone: string; recordedAt: Date }>>`
      SELECT "timezone", clock_timestamp() AS "recordedAt" FROM "Facility" WHERE "id" = ${facilityId}
    `;
    if (!occurrence) {
      const reference = content.referenceId ? federalHolidayReferenceById(content.referenceId) : null;
      // skipDuplicates gives the same conflict for an ID already owned by another facility.
      const { count } = await tx.facilityDateOccurrence.createMany({
        data: { id: occurrenceId, facilityId, currentRevision: number, classificationKey: reference?.classificationKey ?? occurrenceId },
        skipDuplicates: true,
      });
      if (count !== 1) throw conflict();
    } else {
      await tx.facilityDateOccurrence.update({ where: { id: occurrenceId }, data: { currentRevision: number } });
    }
    const row = await tx.facilityDateRevision.create({
      data: {
        occurrenceId, number, action, status, ...content, actorUserId,
        governingTimezone: resolveFacilityTimezone(basis.timezone), recordedAt: basis.recordedAt,
      },
      select: revisionFields,
    });
    return revisionView(row);
  }, { isolationLevel: "ReadCommitted" });
}

async function readSnapshot<T>(db: PrismaClient, read: (tx: Prisma.TransactionClient) => Promise<T>) {
  try {
    return await db.$transaction(read, { isolationLevel: "RepeatableRead" });
  } catch (error) {
    if (error instanceof DateContextError) throw error;
    throw new DateContextError("UNAVAILABLE", "Facility date context is temporarily unavailable.");
  }
}

export function readDateContext(db: PrismaClient, input: Actor & { serviceDate: string }) {
  return readSnapshot(db, async (tx) => {
    if (!await getDateContextAccess(tx, input)) throw forbidden();
    return readPublishedDateContext(tx, input.facilityId, input.serviceDate);
  });
}

function publishedObservances(
  dateKey: string,
  serviceDate: Date,
  candidates: Array<{
    id: string;
    classificationKey: string;
    currentRevision: number;
    revisions: Array<{
      number: number;
      label: string;
      status: string;
      serviceDate: Date;
      referenceId: string | null;
    }>;
  }>,
) {
  return candidates.flatMap(({ id, classificationKey, currentRevision, revisions: [current] }) => {
    if (!current || current.number !== currentRevision) {
      throw new DateContextError("UNAVAILABLE", "Facility date context is temporarily unavailable.");
    }
    if (current.status !== "PUBLISHED" || current.serviceDate.getTime() !== serviceDate.getTime()) return [];
    return [{ id, classificationKey, number: current.number, label: current.label, serviceDate: dateKey, referenceId: current.referenceId }];
  });
}

/** The caller must establish a live facility audience in this same transaction. */
export async function readPublishedDateContext(tx: Prisma.TransactionClient, facilityId: string, dateKey: string) {
  const serviceDate = parseServiceDate(dateKey);
  const candidates = await tx.facilityDateOccurrence.findMany({
    where: { facilityId, revisions: { some: { status: "PUBLISHED", serviceDate } } },
    select: {
      id: true, classificationKey: true, currentRevision: true,
      revisions: {
        orderBy: { number: "desc" }, take: 1,
        select: { number: true, label: true, status: true, serviceDate: true, referenceId: true },
      },
    },
    orderBy: { id: "asc" },
  });
  const observances = publishedObservances(dateKey, serviceDate, candidates);
  return { kind: observances.length ? "classified" as const : "ordinary" as const, observances };
}

/** One current-revision read for authorized civil dates. A moved or withdrawn observance leaves its old date. */
export async function readPublishedDateContextRange(
  tx: Prisma.TransactionClient,
  facilityId: string,
  dateKeys: readonly string[],
) {
  const dates = [...new Set(dateKeys)].map((dateKey) => ({ dateKey, serviceDate: parseServiceDate(dateKey) }));
  if (!dates.length) return new Map<string, Awaited<ReturnType<typeof readPublishedDateContext>>["observances"]>();
  const stamps = dates.map((row) => row.serviceDate);
  const candidates = await tx.facilityDateOccurrence.findMany({
    where: { facilityId, revisions: { some: { status: "PUBLISHED", serviceDate: { in: stamps } } } },
    select: {
      id: true, classificationKey: true, currentRevision: true,
      revisions: {
        orderBy: { number: "desc" }, take: 1,
        select: { number: true, label: true, status: true, serviceDate: true, referenceId: true },
      },
    },
    orderBy: { id: "asc" },
  });
  return new Map(dates.map(({ dateKey, serviceDate }) => [
    dateKey,
    publishedObservances(dateKey, serviceDate, candidates),
  ]));
}

export function loadObservanceWorkspace(db: PrismaClient, input: Actor & { year: number }) {
  return readSnapshot(db, async (tx) => {
    const access = await getDateContextAccess(tx, input);
    if (access !== "ADMIN" && access !== "DRAFTER") throw forbidden();
    if (!Number.isInteger(input.year) || input.year < 1000 || input.year > 9999) {
      throw new DateContextError("INVALID", "Choose a four-digit calendar year.");
    }
    const visibleRevision: Prisma.FacilityDateRevisionWhereInput = access === "ADMIN" ? {} : {
      OR: [
        { status: { not: "DRAFT" } },
        { occurrence: { revisions: { some: { number: 1, status: "DRAFT", actorUserId: input.actorUserId } } } },
      ],
    };
    const rows = await tx.facilityDateOccurrence.findMany({
      where: {
        facilityId: input.facilityId,
        revisions: { some: {
          ...visibleRevision,
          serviceDate: { gte: parseServiceDate(`${input.year}-01-01`), lte: parseServiceDate(`${input.year}-12-31`) },
        } },
      },
      select: {
        id: true, classificationKey: true,
        revisions: { where: visibleRevision, select: revisionFields, orderBy: { number: "desc" } },
      },
      orderBy: { id: "asc" },
    });
    const now = new Date();
    const drafters = access === "ADMIN" ? await tx.facilityDateDrafter.findMany({
      where: {
        facilityId: input.facilityId,
        access: { isActive: true, revokedAt: null, user: activatedAccount, rolePeriods: { some: {
          startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }],
        } } },
      },
      select: { userId: true, ...grantSnapshot }, orderBy: { userId: "asc" },
    }) : [];
    return {
      access,
      observances: rows.map(({ id, classificationKey, revisions }) => ({ id, classificationKey, revisions: revisions.map(revisionView) })),
      drafterIds: drafters.filter(sameFacilityGrant).map(({ userId }) => userId),
    };
  });
}
