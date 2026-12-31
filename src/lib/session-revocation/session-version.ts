import type { Prisma, PrismaClient } from "@prisma/client";

import type { AppJwtPayload } from "@/lib/auth";
import { isAccountSession, userSessionKey } from "@/lib/auth";
import { recordPinHandoffs, type PendingPinWork } from "@/lib/offline/space/pin-handoff";
import { mayAuthenticateWithQuickPin } from "@/lib/credential-policy";
import { resolveCurrentInternalFacilityRole } from "@/lib/facility-access/internal-facility-role";

/**
 * Any Prisma surface that can increment a session version — the client itself or a transaction
 * handle. Revocation almost always belongs inside the same transaction as the authority change it
 * accompanies, so every helper here accepts either.
 */
export type PrismaLike = PrismaClient | Prisma.TransactionClient;

type RevocationLookup = {
  revokedUserSession?: {
    findUnique: (args: {
      where: { jti: string };
      select: { userId: true };
    }) => Promise<{ userId: string } | null>;
  };
};

/**
 * A full User credential must name one session. A denylist row ends that session.
 * Partial clients used by older hermetic fakes have no table; production Prisma does.
 * A missing table on the real client throws and the request fails closed.
 */
export async function findRevokedUserSession(
  client: PrismaLike,
  session: AppJwtPayload,
): Promise<SessionValidation | null> {
  if (session.authKind !== "user") return null;
  const jti = userSessionKey(session);
  // No session key means there is nothing to look up in the denylist. Signed user
  // JWTs always carry a jti; hand-built disposable fixtures may omit one.
  if (!jti) return null;
  const table = (client as PrismaLike & RevocationLookup).revokedUserSession;
  if (!table?.findUnique) return null;
  const row = await table.findUnique({ where: { jti }, select: { userId: true } });
  if (!row || row.userId !== session.uid) {
    return row ? { valid: false, reason: "SESSION_REVOKED" } : null;
  }
  return { valid: false, reason: "SESSION_REVOKED" };
}

/**
 * The value every identity starts at, and the value the migration backfills onto existing rows.
 *
 * Deterministic rather than random: a fresh identity and a pre-existing one are indistinguishable,
 * so nothing has to special-case "this row predates revocation".
 */
export const INITIAL_SESSION_VERSION = 0;

/**
 * Why a session was rejected. Reported to the caller so pages, APIs, and Server Actions can each
 * respond appropriately, and so the reason can be logged without logging the token.
 */
export type SessionRejection =
  | "IDENTITY_NOT_FOUND"
  | "IDENTITY_INACTIVE"
  | "VERSION_CLAIM_MISSING"
  | "VERSION_STALE"
  | "SESSION_UNIDENTIFIED"
  | "SESSION_REVOKED"
  | "ROLE_STALE"
  | "AUTH_METHOD_NOT_ALLOWED"
  | "FACILITY_ACCESS_REVOKED";

export type SessionValidation =
  | {
      valid: true;
      /**
       * Department authority the identity still holds. Null when the session's department claim is
       * no longer backed by a relationship, so a caller reading this instead of the raw claim
       * cannot act on removed department authority.
       */
      effectiveDepartmentId: string | null;
    }
  | { valid: false; reason: SessionRejection };

/**
 * Identity failures end the session entirely.
 * Context failures may recover into an account session when the User is still valid.
 */
export type SessionRejectionClass = "identity" | "context";

export function classifySessionRejection(reason: SessionRejection): SessionRejectionClass {
  switch (reason) {
    case "IDENTITY_NOT_FOUND":
    case "IDENTITY_INACTIVE":
    case "VERSION_CLAIM_MISSING":
    case "VERSION_STALE":
    case "SESSION_UNIDENTIFIED":
    case "SESSION_REVOKED":
    case "AUTH_METHOD_NOT_ALLOWED":
      return "identity";
    case "ROLE_STALE":
    case "FACILITY_ACCESS_REVOKED":
      return "context";
  }
}

/**
 * Validate a signature-valid session against current server-owned state.
 *
 * A signed token proves the server issued the session. It does not prove the holder still has the
 * authority the session was issued under, which is the whole point of this check: termination, a
 * role change, or a password reset must take effect before the token's twelve-hour expiry rather
 * than after it.
 *
 * Internal Facility sessions resolve the current grant role after the User identity
 * lookup. Organization and partner sessions keep their own membership/assignment reads.
 */
export async function validateSessionAuthority(
  session: AppJwtPayload,
  client: PrismaLike,
): Promise<SessionValidation> {
  // A token minted before this release carries no version, so it cannot be compared against
  // anything. Treating "unknown" as "current" would let exactly the sessions we cannot vouch for
  // survive, so the missing claim fails closed and the holder signs in again once.
  if (typeof session.sessionVersion !== "number") {
    return { valid: false, reason: "VERSION_CLAIM_MISSING" };
  }

  if (session.authKind === "harbor_staff") {
    return { valid: false, reason: "FACILITY_ACCESS_REVOKED" };
  }

  return session.authKind === "employee"
    ? validateEmployeeSession(session, client)
    : validateUserSession(session, client);
}

async function validateUserSession(
  session: AppJwtPayload,
  client: PrismaLike,
): Promise<SessionValidation> {
  const result = await validateUserSessionAuthority(session, client);
  if (!result.valid) return result;
  const revoked = await findRevokedUserSession(client, session);
  return revoked ?? result;
}

async function validateUserSessionAuthority(
  session: AppJwtPayload,
  client: PrismaLike,
): Promise<SessionValidation> {
  if (session.scopeKind === "account" || isAccountSession(session)) {
    return validateAccountUserSession(session, client);
  }
  if (session.scopeKind === "organization") {
    return validateOrganizationUserSession(session, client);
  }
  if (session.scopeKind === "facility" && session.accessKind === "partner") {
    return validatePartnerFacilitySession(session, client);
  }

  const user = await client.user.findUnique({
    where: { id: session.uid },
    select: {
      isActive: true,
      sessionVersion: true,
      primaryDepartmentId: true,
    },
  });

  if (!user) {
    return { valid: false, reason: "IDENTITY_NOT_FOUND" };
  }
  if (!user.isActive) {
    return { valid: false, reason: "IDENTITY_INACTIVE" };
  }
  if (user.sessionVersion !== session.sessionVersion) {
    return { valid: false, reason: "VERSION_STALE" };
  }
  if (!session.facilityId) {
    return { valid: false, reason: "FACILITY_ACCESS_REVOKED" };
  }

  const resolved = await resolveCurrentInternalFacilityRole(client, {
    userId: session.uid,
    facilityId: session.facilityId,
  });
  if (!resolved) {
    return { valid: false, reason: "FACILITY_ACCESS_REVOKED" };
  }
  if (!session.role || resolved.roleKey !== session.role) {
    return { valid: false, reason: "ROLE_STALE" };
  }

  return { valid: true, effectiveDepartmentId: user.primaryDepartmentId };
}

/**
 * Account sessions prove only that this User is still the authenticated identity.
 * No Organization, Facility, or partner relationship is required.
 */
async function validateAccountUserSession(
  session: AppJwtPayload,
  client: PrismaLike,
): Promise<SessionValidation> {
  const user = await client.user.findUnique({
    where: { id: session.uid },
    select: { isActive: true, sessionVersion: true },
  });
  if (!user) {
    return { valid: false, reason: "IDENTITY_NOT_FOUND" };
  }
  if (!user.isActive) {
    return { valid: false, reason: "IDENTITY_INACTIVE" };
  }
  if (user.sessionVersion !== session.sessionVersion) {
    return { valid: false, reason: "VERSION_STALE" };
  }
  return { valid: true, effectiveDepartmentId: null };
}

async function validateOrganizationUserSession(
  session: AppJwtPayload,
  client: PrismaLike,
): Promise<SessionValidation> {
  if (!session.organizationId) {
    return { valid: false, reason: "FACILITY_ACCESS_REVOKED" };
  }

  const user = await client.user.findUnique({
    where: { id: session.uid },
    select: {
      isActive: true,
      sessionVersion: true,
      facilityId: true,
      roleId: true,
    },
  });
  if (!user) {
    return { valid: false, reason: "IDENTITY_NOT_FOUND" };
  }
  if (!user.isActive) {
    return { valid: false, reason: "IDENTITY_INACTIVE" };
  }
  if (user.sessionVersion !== session.sessionVersion) {
    return { valid: false, reason: "VERSION_STALE" };
  }

  const { getCurrentOrganizationRole } = await import("@/lib/organization-membership");
  const role = await getCurrentOrganizationRole(client, {
    userId: session.uid,
    organizationId: session.organizationId,
  });
  if (!role) {
    return { valid: false, reason: "FACILITY_ACCESS_REVOKED" };
  }

  return { valid: true, effectiveDepartmentId: null };
}

/**
 * Partner Facility tokens name a context. Authority is the live Path B result.
 * This function does not replace cookies or mint another session.
 */
async function validatePartnerFacilitySession(
  session: AppJwtPayload,
  client: PrismaLike,
): Promise<SessionValidation> {
  if (
    session.scopeKind !== "facility" ||
    session.accessKind !== "partner" ||
    session.authKind !== "user" ||
    !session.facilityId ||
    !session.partnerOrganizationId ||
    !session.facilityPartnerOrganizationId
  ) {
    return { valid: false, reason: "FACILITY_ACCESS_REVOKED" };
  }

  const user = await client.user.findUnique({
    where: { id: session.uid },
    select: { isActive: true, sessionVersion: true },
  });
  if (!user) {
    return { valid: false, reason: "IDENTITY_NOT_FOUND" };
  }
  if (!user.isActive) {
    return { valid: false, reason: "IDENTITY_INACTIVE" };
  }
  if (user.sessionVersion !== session.sessionVersion) {
    return { valid: false, reason: "VERSION_STALE" };
  }

  const { usesRequestPartnerCache, resolvePartnerAuthorizationForPrismaRequest } = await import(
    "@/lib/partner-path-request"
  );
  const resolved = usesRequestPartnerCache(client)
    ? await resolvePartnerAuthorizationForPrismaRequest(
        session.uid,
        session.facilityId,
        session.facilityPartnerOrganizationId,
      )
    : await (
        await import("@/lib/partner-user-access")
      ).resolveFacilityAuthorization(client, {
        userId: session.uid,
        facilityId: session.facilityId,
        accessKind: "partner",
        facilityPartnerOrganizationId: session.facilityPartnerOrganizationId,
      });
  if (resolved.authorization.path !== "partner") {
    return { valid: false, reason: "FACILITY_ACCESS_REVOKED" };
  }
  if (
    resolved.authorization.facilityPartnerOrganizationId !== session.facilityPartnerOrganizationId ||
    resolved.authorization.partnerOrganizationId !== session.partnerOrganizationId ||
    resolved.authorization.facilityId !== session.facilityId ||
    resolved.authorization.allowedDepartmentIds.length === 0
  ) {
    return { valid: false, reason: "FACILITY_ACCESS_REVOKED" };
  }

  return { valid: true, effectiveDepartmentId: null };
}

async function validateEmployeeSession(
  session: AppJwtPayload,
  client: PrismaLike,
): Promise<SessionValidation> {
  const employee = await client.employee.findUnique({
    where: { id: session.uid },
    select: {
      status: true,
      sessionVersion: true,
      facilityId: true,
      roleType: true,
      primaryDepartmentId: true,
      employeeDepartments: { select: { departmentId: true } },
    },
  });

  if (!employee) {
    return { valid: false, reason: "IDENTITY_NOT_FOUND" };
  }
  // `OFF` means off-shift, not deactivated, and Phase 3 already established that an employee
  // covering an unscheduled shift keeps their operational authority. Only separation ends a session.
  if (employee.status === "TERMINATED") {
    return { valid: false, reason: "IDENTITY_INACTIVE" };
  }
  if (employee.sessionVersion !== session.sessionVersion) {
    return { valid: false, reason: "VERSION_STALE" };
  }
  if (employee.roleType !== session.role) {
    return { valid: false, reason: "ROLE_STALE" };
  }
  if (session.authMethod === "QUICK_PIN" && !mayAuthenticateWithQuickPin(employee.roleType)) {
    return { valid: false, reason: "AUTH_METHOD_NOT_ALLOWED" };
  }
  if (employee.facilityId !== session.facilityId) {
    return { valid: false, reason: "FACILITY_ACCESS_REVOKED" };
  }

  const departmentIds = new Set<string>([
    ...(employee.primaryDepartmentId ? [employee.primaryDepartmentId] : []),
    ...employee.employeeDepartments.map((row) => row.departmentId),
  ]);
  const claimed = session.primaryDepartmentId ?? null;

  return {
    valid: true,
    // A removed membership drops the department claim rather than ending the session: the employee
    // still works here, they just no longer carry that department's authority.
    effectiveDepartmentId: claimed && departmentIds.has(claimed) ? claimed : null,
  };
}

/**
 * PIN credentials share one Employee version. Only advance the version that
 * signed out. A delayed retry must never end a newer PIN sign-in. The linked
 * User, other Employees and the tablet's facility/unit are independent.
 */
export async function endSignedOutPinCredential(
  client: Prisma.TransactionClient,
  session: AppJwtPayload,
  pending: PendingPinWork = [],
): Promise<"revoked" | "skipped"> {
  const version = session.sessionVersion;
  if (
    session.authKind !== "employee" || session.authMethod !== "QUICK_PIN" ||
    session.scopeKind !== "facility" || !session.facilityId || !session.uid ||
    version === undefined || !Number.isSafeInteger(version) || version < 0
  ) {
    return "skipped";
  }

  const where = { id: session.uid, facilityId: session.facilityId };
  const result = await client.employee.updateMany({
    where: { ...where, sessionVersion: version },
    data: { sessionVersion: { increment: 1 } },
  });
  if (result.count === 1) {
    if (pending.length) await recordPinHandoffs(client, session, version, pending);
    return "revoked";
  }

  // A repeated request is safe only when the same employee has moved on.
  const current = await client.employee.findFirst({ where, select: { sessionVersion: true } });
  return current && current.sessionVersion > version ? "revoked" : "skipped";
}

/**
 * Invalidate every session issued for a user before this moment.
 *
 * Increments rather than assigns, so two concurrent revocations both take effect and neither can
 * lower the version or restore a session the other ended.
 */
function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === "P2002"
  );
}

/**
 * Record the signed-out User credential. A second sign-out of the same id is success.
 * A User token with no id falls back to the User-wide version so it cannot stay usable.
 */
export async function endSignedOutUserCredential(
  client: PrismaLike,
  input: { userId: string; jti: string | null; expiresAt: Date },
): Promise<"session" | "legacy_version"> {
  if (!input.jti) {
    await revokeUserSessions(client, input.userId);
    return "legacy_version";
  }
  const table = client.revokedUserSession;
  const existing = await table.findUnique({
    where: { jti: input.jti },
    select: { userId: true },
  });
  if (existing) {
    if (existing.userId !== input.userId) throw new Error("session_owner_mismatch");
    return "session";
  }
  try {
    await table.create({
      data: {
        jti: input.jti,
        userId: input.userId,
        expiresAt: input.expiresAt,
      },
    });
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    const raced = await table.findUnique({
      where: { jti: input.jti },
      select: { userId: true },
    });
    if (raced?.userId !== input.userId) throw new Error("session_owner_mismatch");
  }
  return "session";
}

export async function revokeUserSessions(client: PrismaLike, userId: string): Promise<number> {
  const updated = await client.user.update({
    where: { id: userId },
    data: { sessionVersion: { increment: 1 } },
    select: { sessionVersion: true },
  });
  return updated.sessionVersion;
}

/** Invalidate every PIN session issued for an employee before this moment. */
export async function revokeEmployeeSessions(
  client: PrismaLike,
  employeeId: string,
): Promise<number> {
  const updated = await client.employee.update({
    where: { id: employeeId },
    data: { sessionVersion: { increment: 1 } },
    select: { sessionVersion: true },
  });
  return updated.sessionVersion;
}

/**
 * Revoke sessions for several users at once, for actions that change authority in bulk.
 *
 * Returns the number of rows affected rather than the new versions, because a bulk change has no
 * single version to report.
 */
export async function revokeUserSessionsMany(
  client: PrismaLike,
  userIds: string[],
): Promise<number> {
  if (userIds.length === 0) return 0;
  const result = await client.user.updateMany({
    where: { id: { in: userIds } },
    data: { sessionVersion: { increment: 1 } },
  });
  return result.count;
}

/** Revoke sessions for several employees at once. */
export async function revokeEmployeeSessionsMany(
  client: PrismaLike,
  employeeIds: string[],
): Promise<number> {
  if (employeeIds.length === 0) return 0;
  const result = await client.employee.updateMany({
    where: { id: { in: employeeIds } },
    data: { sessionVersion: { increment: 1 } },
  });
  return result.count;
}
