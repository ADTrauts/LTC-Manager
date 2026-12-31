import { PROOF_COOKIE, proofCookieOptions } from "@/lib/offline/space/keys";
import { NextResponse } from "next/server";

import { hasAtLeastRole, type AppRole } from "@/lib/access";
import { getCookieOptions, getSession, SESSION_COOKIE } from "@/lib/auth";
import { requirePasswordSession } from "@/lib/credential-policy";
import {
  DEVICE_FACILITY_COOKIE,
  DEVICE_UNIT_COOKIE,
  getDeviceCookieOptions,
} from "@/lib/device-cookie";
import { revokeAllPushSubscriptionsForUser } from "@/lib/notifications/push-subscription";
import { prisma } from "@/lib/prisma";
import { revokeOwnSessions } from "@/lib/session-revocation";

export async function POST(request: Request) {
  const session = await getSession();
  if (!session?.facilityId) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    requirePasswordSession(session);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Forbidden." },
      { status: 403 },
    );
  }

  if (!hasAtLeastRole(session.role as AppRole, "FACILITY_ADMINISTRATOR")) {
    return NextResponse.json({ error: "Only Facility Administrators can unbind this device." }, { status: 403 });
  }

  // Unbinding the device is a security action, so it ends every session for this identity rather
  // than only the cookie on this browser. A tablet handed back to the facility should not leave a
  // usable session behind on any device.
  try {
    if (session.authKind === "user") {
      await revokeAllPushSubscriptionsForUser(prisma, { userId: session.uid, now: new Date() });
    }
    await revokeOwnSessions(prisma, {
      kind: session.authKind === "employee" ? "employee" : "user",
      id: session.uid,
    });
  } catch {
    return NextResponse.json(
      { error: "Sign out stopped. Browser alerts are still tied to this account." },
      { status: 503 },
    );
  }

  // AccountMenu needs explicit confirmation. Form submissions still navigate.
  const wantsJson = (request.headers.get("content-type") ?? "").includes("application/json");
  const response = wantsJson
    ? NextResponse.json({ outcome: "revoked" })
    : NextResponse.redirect(new URL("/login", request.url), 303);
  response.cookies.set(SESSION_COOKIE, "", { ...getCookieOptions(), maxAge: 0 });
  response.cookies.set(DEVICE_FACILITY_COOKIE, "", { ...getDeviceCookieOptions(), maxAge: 0 });
  response.cookies.set(DEVICE_UNIT_COOKIE, "", { ...getDeviceCookieOptions(), maxAge: 0 });
  response.cookies.set(PROOF_COOKIE, "", { ...proofCookieOptions(), maxAge: 0 });
  return response;
}
