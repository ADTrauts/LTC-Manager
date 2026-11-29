import type { Prisma } from "@prisma/client";

import type { AppRole } from "@/lib/access";
import { isOnboardingComplete, ONBOARDING_ENTRY_PATH } from "@/lib/onboarding";

const GUIDED_SETUP_WORKSPACE_PREFIXES = [
  "/setup",
  "/access",
  "/admin/billing",
  "/admin/facility/builder",
  "/assets/builder",
  "/employees",
  "/admin/departments",
] as const;

function normalizePathname(pathname: string): string {
  const withoutQuery = pathname.trim().split("?")[0]?.split("#")[0] ?? pathname;
  if (!withoutQuery || withoutQuery === "/") return "/";
  return withoutQuery.endsWith("/") && withoutQuery.length > 1
    ? withoutQuery.slice(0, -1)
    : withoutQuery;
}

/** Call with a resolved internal Facility context or a validated Facility session. */
export async function canContinueFacilityAdministratorSetup(
  db: Pick<Prisma.TransactionClient, "facility">,
  context: { facilityId?: string; role?: AppRole },
): Promise<boolean> {
  if (context.role !== "FACILITY_ADMINISTRATOR" || !context.facilityId) return false;

  try {
    const facility = await db.facility.findFirst({
      where: { id: context.facilityId, organization: { isActive: true } },
      select: { onboardingCompletedAt: true },
    });
    return facility !== null && !isOnboardingComplete(facility);
  } catch {
    // The invite may already be consumed. Keep the resolved destination when setup status is unavailable.
    return false;
  }
}

export function facilityAdministratorLandingPath(
  role: AppRole | undefined,
  onboardingCompletedAt: Date | null | undefined,
  fallback: string,
): string {
  if (
    role === "FACILITY_ADMINISTRATOR" &&
    !isOnboardingComplete({ onboardingCompletedAt: onboardingCompletedAt ?? null })
  ) {
    return ONBOARDING_ENTRY_PATH;
  }
  return fallback;
}

export function isGuidedSetupWorkspacePath(pathname: string): boolean {
  const path = normalizePathname(pathname);
  return GUIDED_SETUP_WORKSPACE_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

/** Return `/setup` when an incomplete Facility Administrator leaves the guided workspace. */
export async function incompleteFacilityAdministratorSetupDestination(
  db: Pick<Prisma.TransactionClient, "facility">,
  context: { facilityId?: string; role?: AppRole },
  pathname?: string,
): Promise<string | null> {
  if (pathname && isGuidedSetupWorkspacePath(pathname)) return null;
  if (!(await canContinueFacilityAdministratorSetup(db, context))) return null;
  return ONBOARDING_ENTRY_PATH;
}
