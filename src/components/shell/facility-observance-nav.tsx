import Link from "next/link";

import type { FacilitySession } from "@/lib/auth";
import { FOCUS_RING_CLASS } from "@/lib/design-system/focus";
import { hasCurrentDateDraftDesignation } from "@/lib/facility-date-context/service";
import { prisma } from "@/lib/prisma";

/** AppShell has already loaded the session and verified its role at the active facility. */
export async function loadObservanceNavigation(session: FacilitySession) {
  if (session.authKind !== "user" || session.authMethod !== "PASSWORD") return null;
  if (session.role !== "FACILITY_ADMINISTRATOR") {
    try {
      const designated = await hasCurrentDateDraftDesignation(prisma, {
        facilityId: session.facilityId, actorUserId: session.uid,
      });
      if (!designated) return null;
    } catch (error) {
      console.error("Could not load facility observance navigation.", error);
      return null;
    }
  }
  return (
    <nav aria-label="Facility governance" className="mt-3 border-t border-zinc-200 pt-2">
      <Link
        href="/facility/observances" prefetch={false}
        className={`flex min-h-11 items-center rounded-md px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-100 ${FOCUS_RING_CLASS}`}
      >
        Facility observances
      </Link>
    </nav>
  );
}
