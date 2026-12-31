import { headers } from "next/headers";
import { getAppSession, verifySessionToken } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { registerLogin } from "@/lib/session-revocation/device-sessions";
import { applyAccountSessionCookies, applyContextTransitionCookies, type CookieWriter } from "@/lib/context-entry/cookies";

import type { AuthenticatedUserLanding } from "./types";

export async function applyAuthenticatedUserLandingCookies(
  jar: CookieWriter,
  landing: AuthenticatedUserLanding,
): Promise<void> {
  // An invitation or signup can be a first login. Register before writing the
  // cookie, even if the browser never opens the account menu.
  const session = await verifySessionToken(landing.token);
  const previous = await getAppSession();
  const ua = (await headers()).get("user-agent") ?? "";
  await prisma.$transaction(tx => registerLogin(tx, session, previous, ua));

  if (landing.kind === "account") {
    applyAccountSessionCookies(jar, landing.token);
    return;
  }
  applyContextTransitionCookies(jar, {
    kind: landing.destinationKind,
    token: landing.token,
    facilityId: landing.facilityId,
    facilityPartnerOrganizationId: landing.facilityPartnerOrganizationId,
    allowedDepartmentIds: landing.allowedDepartmentIds,
  });
}
