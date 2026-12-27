"use server";

import { hasAtLeastRole } from "@/lib/access";
import { getOrGenerateShiftTransition } from "@/lib/ai/shift-transition";
import { cookies } from "next/headers";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { resolveBriefScope } from "@/lib/ai/operational-snapshot/brief-scope";
import { requireFacilitySession } from "@/lib/facility-context";
import { isAiShiftSummaryEnabled } from "@/lib/feature-flags";
import type { ShiftTransitionView } from "@/lib/ai/shift-transition/types";

export type ShiftTransitionActionResult =
  | { ok: true; summary: ShiftTransitionView }
  | { ok: false; message: string };

/** Manager+ may trigger provider generation / refresh for shift transition. */
export async function refreshShiftTransitionAction(input: {
  departmentKey?: string | null;
  forceRefresh?: boolean;
}): Promise<ShiftTransitionActionResult> {
  try {
    const session = await requireFacilitySession();
    if (!hasAtLeastRole(session.role, "MANAGER")) {
      return { ok: false, message: "Only managers can refresh the Shift Transition Summary." };
    }
    if (!isAiShiftSummaryEnabled()) {
      return { ok: false, message: "Shift Transition Summary AI is disabled." };
    }

    const nav = await resolveActiveDepartmentForShell(session, await cookies());
    const scope = await resolveBriefScope(session, nav, input.departmentKey);
    if (!scope) return { ok: false, message: "This summary is unavailable for the selected Department." };

    const summary = await getOrGenerateShiftTransition({
      ...scope,
      allowProvider: true,
      forceRefresh: Boolean(input.forceRefresh),
    });

    return { ok: true, summary };
  } catch {
    return { ok: false, message: "Unable to load the operational summary." };
  }
}

export async function ensureShiftTransitionAction(input: {
  departmentKey?: string | null;
}): Promise<ShiftTransitionActionResult> {
  return refreshShiftTransitionAction({ ...input, forceRefresh: false });
}
