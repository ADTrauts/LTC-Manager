import { registerLogin } from "@/lib/session-revocation/device-sessions";
import { verifySessionToken } from "@/lib/auth";
import { credentialProof, PROOF_COOKIE, proofCookieOptions } from "@/lib/offline/space/keys";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";

import {
  AuthRateLimitBucketType,
  checkAuthRateLimit,
  pinCandidateBucketKey,
  pinFacilityBucketKey,
  registerAuthFailure,
  resetAuthRateLimitBucket,
  type AuthRateLimitBucketRef,
} from "@/lib/auth-rate-limit";
import { createSessionToken, getAppSession, getCookieOptions, SESSION_COOKIE } from "@/lib/auth";
import { revokePushForDepartingUser } from "@/lib/notifications/push-subscription";
import { mayAuthenticateWithQuickPin } from "@/lib/credential-policy";
import {
  ACCOUNT_ACTIVATION_REQUIRED_MESSAGE,
  pinActivationDenied,
} from "@/lib/employee-identity";
import {
  DEVICE_FACILITY_COOKIE,
  DEVICE_UNIT_COOKIE,
  getDeviceCookieOptions,
} from "@/lib/device-cookie";
import { getEmployeeAllowedUnitIdSet, resolveInitialActiveUnitIdForPinLogin } from "@/lib/employee-units";
import { resolveDefaultHomePath } from "@/lib/nav-zones";
import { isValidPinFormat, pinDigestForFacility } from "@/lib/pin";
import { prisma } from "@/lib/prisma";
import { currentSessionVersionFor } from "@/lib/session-revocation";

const bodySchema = z.object({
  pin: z.string().trim().min(6).max(6),
});

/**
 * Single message for every authentication failure. A wrong PIN and an inactive Employee
 * must be indistinguishable to the caller.
 */
const GENERIC_PIN_FAILURE = "Invalid PIN.";

function rateLimitedResponse(retryAfterSec: number) {
  return NextResponse.json(
    { error: "Too many attempts. Try again later." },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
  );
}

/**
 * Only a diagnostic label on the kiosk audit record. It is never a rate-limit key, so a rotated
 * forwarded-for header cannot influence throttling.
 */
function clientIpLabel(request: Request): string | null {
  const fwd = request.headers.get("x-forwarded-for");
  const ip = fwd?.split(",")[0]?.trim() || request.headers.get("x-real-ip");
  return ip ? ip.slice(0, 64) : null;
}

export async function POST(request: Request) {
  const cookieStore = await cookies();
  const facilityId = cookieStore.get(DEVICE_FACILITY_COOKIE)?.value;
  if (!facilityId) {
    return NextResponse.json({ error: "This device is not bound to a facility." }, { status: 400 });
  }

  const facilityRow = await prisma.facility.findUnique({
    where: { id: facilityId },
    select: { id: true },
  });
  if (!facilityRow) {
    const res = NextResponse.json(
      {
        error:
          "This browser still has an old facility binding. Sign in with email once, or clear site cookies for this origin.",
      },
      { status: 400 },
    );
    res.cookies.set(DEVICE_FACILITY_COOKIE, "", { ...getDeviceCookieOptions(), maxAge: 0 });
    res.cookies.set(DEVICE_UNIT_COOKIE, "", { ...getDeviceCookieOptions(), maxAge: 0 });
    return res;
  }

  const rawDeviceUnitId = cookieStore.get(DEVICE_UNIT_COOKIE)?.value;
  let deviceUnitId: string | undefined;
  let clearStaleUnitCookie = false;
  if (rawDeviceUnitId) {
    const u = await prisma.unit.findFirst({
      where: { id: rawDeviceUnitId, facilityId, isActive: true },
      select: { id: true },
    });
    if (u) {
      deviceUnitId = u.id;
    } else {
      clearStaleUnitCookie = true;
    }
  }

  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success || !isValidPinFormat(parsed.data.pin)) {
    return NextResponse.json({ error: "Enter a valid 6-digit PIN." }, { status: 400 });
  }

  let candidateBucketKey: string;
  let buckets: AuthRateLimitBucketRef[];
  let digest: string;
  try {
    candidateBucketKey = pinCandidateBucketKey(facilityId, parsed.data.pin);
    buckets = [
      { key: candidateBucketKey, type: AuthRateLimitBucketType.PIN_CANDIDATE },
      { key: pinFacilityBucketKey(facilityId), type: AuthRateLimitBucketType.PIN_FACILITY },
    ];
    digest = pinDigestForFacility(facilityId, parsed.data.pin);
  } catch {
    return NextResponse.json({ error: "Server configuration error." }, { status: 500 });
  }

  const limit = await checkAuthRateLimit(buckets);
  if (limit.locked) {
    return rateLimitedResponse(limit.retryAfterSec);
  }

  const employee = await prisma.employee.findFirst({
    where: {
      facilityId,
      pinDigest: digest,
      status: "ACTIVE",
    },
    select: {
      id: true,
      sessionVersion: true,
      facilityId: true,
      firstName: true,
      lastName: true,
      email: true,
      roleType: true,
      primaryUnitId: true,
      primaryDepartmentId: true,
      userId: true,
    },
  });

  if (!employee) {
    await registerAuthFailure(buckets);
    return NextResponse.json({ error: GENERIC_PIN_FAILURE }, { status: 401 });
  }

  // Email/password and PIN are independent. Any known RoleKey may mint a session from PIN;
  // inactive employees are already excluded by the ACTIVE status filter above.
  if (!mayAuthenticateWithQuickPin(employee.roleType)) {
    await registerAuthFailure(buckets);
    return NextResponse.json({ error: GENERIC_PIN_FAILURE }, { status: 401 });
  }

  if (employee.userId) {
    const linkedUser = await prisma.user.findUnique({
      where: { id: employee.userId },
      select: {
        isActive: true,
        passwordHash: true,
        emailVerifiedAt: true,
        createdAt: true,
      },
    });
    if (pinActivationDenied(employee.userId, linkedUser)) {
      return NextResponse.json({ error: ACCOUNT_ACTIVATION_REQUIRED_MESSAGE }, { status: 403 });
    }
  }

  // Clears only the bucket this credential owns. The facility-wide bucket is left intact so one
  // valid login cannot wipe out evidence of concurrent guessing at the same facility.
  await resetAuthRateLimitBucket(candidateBucketKey);

  let activeUnitId: string | undefined;
  let kioskUnitAccessWarning = false;

  if (deviceUnitId) {
    activeUnitId = deviceUnitId;
    const allowed = await getEmployeeAllowedUnitIdSet(employee.id);
    const restricted = allowed !== null;
    const allowedHere = !restricted || allowed.has(deviceUnitId);
    if (!allowedHere) {
      kioskUnitAccessWarning = true;
      await prisma.kioskUnitPinLoginEvent.create({
        data: {
          facilityId: employee.facilityId,
          employeeId: employee.id,
          unitId: deviceUnitId,
          unassignedToUnit: true,
          clientIp: clientIpLabel(request),
        },
      });
    }
  } else {
    activeUnitId = await resolveInitialActiveUnitIdForPinLogin({
      id: employee.id,
      facilityId: employee.facilityId,
      primaryUnitId: employee.primaryUnitId,
    });
  }

  const version = await currentSessionVersionFor({ kind: "employee", id: employee.id }, prisma);
  if (version !== employee.sessionVersion) {
    return NextResponse.json({ error: GENERIC_PIN_FAILURE }, { status: 401 });
  }
  const token = await createSessionToken({
    uid: employee.id,
    authKind: "employee",
    authMethod: "QUICK_PIN",
    role: employee.roleType,
    name: `${employee.firstName} ${employee.lastName}`.trim(),
    email: employee.email ?? "",
    facilityId: employee.facilityId,
    activeUnitId,
    kioskUnitAccessWarning,
    primaryDepartmentId: employee.primaryDepartmentId,
    sessionVersion: version,
  });

  const redirectTo = resolveDefaultHomePath({
    authKind: "employee",
    role: employee.roleType,
    activeUnitId,
    lockedUnitId: deviceUnitId,
  });

  try {
    const previous = await getAppSession();
    await revokePushForDepartingUser(prisma, previous, null, new Date());
    const issued = await verifySessionToken(token);
    await prisma.$transaction(tx => registerLogin(tx, issued, previous, request.headers.get("user-agent") ?? ""));
  } catch {
    return NextResponse.json(
      { error: "Could not finish signing in. Please try again." },
      { status: 503 },
    );
  }

  const response = NextResponse.json({ ok: true, redirectTo });
  response.cookies.set(SESSION_COOKIE, token, getCookieOptions());
  response.cookies.set(DEVICE_FACILITY_COOKIE, facilityId, getDeviceCookieOptions());
  if (clearStaleUnitCookie) {
    response.cookies.set(DEVICE_UNIT_COOKIE, "", { ...getDeviceCookieOptions(), maxAge: 0 });
  }
  response.cookies.set(PROOF_COOKIE, credentialProof(`employee:${employee.id}`, employee.sessionVersion), proofCookieOptions());
  return response;
}
