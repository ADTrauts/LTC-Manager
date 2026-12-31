import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";

import {
  consumeSignupAttempt,
  signupAccountBucketKey,
  signupIpBucketKey,
} from "@/lib/auth-rate-limit";
import { internalFacilityContextKey } from "@/lib/available-contexts";
import { isEmailConfigured, sendSignupEmailVerification } from "@/lib/email";
import {
  buildEmailVerificationUrl,
  EMAIL_VERIFICATION_EXPIRES_HOURS,
  issueEmailVerificationToken,
} from "@/lib/email-verification/tokens";
import { bootstrapFacilityCustomer } from "@/lib/facility-provisioning";
import { ONBOARDING_ENTRY_PATH } from "@/lib/onboarding";
import {
  applyAuthenticatedUserLandingCookies,
  enterGrantedContext,
  PostAuthRoutingError,
} from "@/lib/post-auth-routing";
import { FacilityProvisioningError } from "@/lib/facility-provisioning/errors";
import { prisma } from "@/lib/prisma";
import { resolveSignupPerson } from "@/lib/signup-person";
import { isPublicSignupEnabled } from "@/lib/signup-policy";
import { trackEvent } from "@/lib/telemetry";

const signupSchema = z.object({
  facilityName: z.string().trim().min(2).max(200),
  managementCompanyName: z.string().trim().max(200).optional(),
  adminName: z.string().trim().min(2).max(120),
  adminEmail: z.string().email().max(200),
  password: z.string().min(10).max(128),
});

const GENERIC_SIGNUP_FAILURE = "Unable to create this account.";
const ABSENT_ACCOUNT_HASH = "$2b$12$rCdyNVV46Cv/BVCvwO7yr.HodwJjXsOHTs.p50w/FDaA5JjG./Vli";
const CHECK_EMAIL_PATH = "/check-email";

function clientIpLabel(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  const ip = fwd?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  return ip.slice(0, 64);
}

function rateLimitedResponse(retryAfterSec: number) {
  return NextResponse.json(
    { error: "Too many attempts. Try again later." },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
  );
}

function pendingVerificationResponse(email: string) {
  return NextResponse.json({
    ok: true,
    nextPath: `${CHECK_EMAIL_PATH}?email=${encodeURIComponent(email)}`,
    pendingVerification: true,
  });
}

async function resolveSubmittedPerson(email: string, password: string, mailConfigured: boolean) {
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, passwordHash: true, isActive: true, emailVerifiedAt: true },
  });
  return resolveSignupPerson({
    password,
    mailConfigured,
    now: new Date(),
    existing,
    absentAccountHash: ABSENT_ACCOUNT_HASH,
    comparePassword: (candidate, hash) => bcrypt.compare(candidate, hash),
    hashPassword: (candidate) => bcrypt.hash(candidate, 12),
  });
}

function isUserEmailConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false;
  const target = error.meta?.target;
  return error.meta?.modelName === "User" && Array.isArray(target) && target.length === 1 && target[0] === "email";
}

export async function POST(request: Request) {
  if (!isPublicSignupEnabled()) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const body = await request.json().catch(() => null);
  const parsed = signupSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: GENERIC_SIGNUP_FAILURE }, { status: 400 });
  }

  const data = parsed.data;
  const email = data.adminEmail.toLowerCase();
  const managementCompanyName = data.managementCompanyName?.trim()
    ? data.managementCompanyName.trim()
    : null;

  let accountBucketKey: string;
  let ipBucketKey: string;
  try {
    accountBucketKey = signupAccountBucketKey(email);
    ipBucketKey = signupIpBucketKey(clientIpLabel(request));
  } catch {
    return NextResponse.json({ error: "Server configuration error." }, { status: 500 });
  }

  const limit = await consumeSignupAttempt(accountBucketKey, ipBucketKey);
  if (limit.locked) {
    return rateLimitedResponse(limit.retryAfterSec);
  }

  const mailConfigured = isEmailConfigured();
  const person = await resolveSubmittedPerson(email, data.password, mailConfigured);
  if (person.outcome === "pending") return pendingVerificationResponse(email);
  if (person.outcome === "reject") {
    return NextResponse.json({ error: GENERIC_SIGNUP_FAILURE }, { status: 400 });
  }

  const administrator =
    person.outcome === "reuse"
      ? { mode: "reuse" as const, userId: person.userId }
      : {
          mode: "create" as const,
          email,
          displayName: data.adminName,
          passwordHash: person.passwordHash,
          emailVerifiedAt: person.emailVerifiedAt,
        };

  let created: {
    facility: { id: string };
    user: { id: string; email: string; displayName: string; emailVerifiedAt: Date | null };
  };
  try {
    created = await prisma.$transaction(async (tx) => {
      const provisioned = await bootstrapFacilityCustomer(tx, {
        organization: {
          mode: "create",
          facilityName: data.facilityName,
          managementCompanyName,
        },
        facility: {
          displayName: data.facilityName,
          billingEmail: email,
        },
        administrator,
      });
      return {
        facility: { id: provisioned.facility.id },
        user: {
          id: provisioned.user.id,
          email: provisioned.user.email,
          displayName: provisioned.user.displayName,
          emailVerifiedAt: person.emailVerifiedAt,
        },
      };
    });
  } catch (error) {
    if (person.outcome === "create" && isUserEmailConflict(error)) {
      // A concurrent signup won. Its transaction owns the facility and sends the first email.
      const winner = await resolveSubmittedPerson(email, data.password, mailConfigured);
      if (winner.outcome === "pending") return pendingVerificationResponse(email);
      if (winner.outcome === "reuse") {
        return NextResponse.json({ ok: true, nextPath: "/login", sessionPending: true });
      }
      return NextResponse.json({ error: GENERIC_SIGNUP_FAILURE }, { status: 400 });
    }
    if (error instanceof FacilityProvisioningError && error.code === "USER_INACTIVE") {
      return NextResponse.json({ error: GENERIC_SIGNUP_FAILURE }, { status: 400 });
    }
    throw error;
  }

  if (!mailConfigured || created.user.emailVerifiedAt) {
    const refreshed = await prisma.user.findUnique({
      where: { id: created.user.id },
      select: { sessionVersion: true, isActive: true },
    });
    if (!refreshed?.isActive) {
      return NextResponse.json(
        { ok: true, nextPath: "/login", sessionPending: true },
      );
    }

    try {
      const landing = await enterGrantedContext(prisma, {
        userId: created.user.id,
        contextKey: internalFacilityContextKey(created.facility.id),
        sessionVersion: refreshed.sessionVersion,
      });
      await trackEvent("signup.completed", {
        facilityId: created.facility.id,
        userId: created.user.id,
      });
      const response = NextResponse.json({ ok: true, nextPath: ONBOARDING_ENTRY_PATH });
      await applyAuthenticatedUserLandingCookies(response.cookies, landing);
      return response;
    } catch (error) {
      if (error instanceof PostAuthRoutingError) {
        return NextResponse.json({ ok: true, nextPath: "/login", sessionPending: true });
      }
      return NextResponse.json({ ok: true, nextPath: "/login", sessionPending: true });
    }
  }

  const issued = await issueEmailVerificationToken(prisma, created.user.id);
  const verifyUrl = buildEmailVerificationUrl(new URL(request.url).origin, issued.rawToken);
  const sendResult = await sendSignupEmailVerification({
    to: created.user.email,
    displayName: created.user.displayName,
    verifyUrl,
    expiresInHours: EMAIL_VERIFICATION_EXPIRES_HOURS,
  });
  if (!sendResult.sent && sendResult.reason === "send_failed") {
    console.info("signup_verification_email_failed", {
      userId: created.user.id,
      error: sendResult.error,
    });
  } else if (sendResult.sent) {
    console.info("signup_verification_email_sent", {
      userId: created.user.id,
      messageId: sendResult.messageId,
    });
  }

  await trackEvent("signup.pending_verification", {
    facilityId: created.facility.id,
    userId: created.user.id,
  });

  return pendingVerificationResponse(created.user.email);
}
