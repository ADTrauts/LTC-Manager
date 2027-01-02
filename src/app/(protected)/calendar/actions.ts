"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { hasAtLeastRole } from "@/lib/access";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { managerCalendarEnabled } from "@/lib/calendar-preview/manager-calendar-access";
import { saveCalendarChange, type CalendarChangeResult } from "@/lib/run-calendar/store";

/** Treat the posted department as a stale-window check, never an authorization. */
export async function changeCalendar(department: string, change: unknown): Promise<CalendarChangeResult> {
  if (!managerCalendarEnabled()) return {status:"denied"};
  const session = await getSession();
  if (!session || session.authKind !== "user" || session.authMethod !== "PASSWORD" ||
      !hasAtLeastRole(session.role, "MANAGER")) return {status:"denied"};
  const {activeDepartmentId} = await resolveActiveDepartmentForShell(session, await cookies());
  if (!activeDepartmentId || department !== activeDepartmentId) return {status:"denied"};
  const result = await saveCalendarChange(session, activeDepartmentId, change);
  if (result.status === "saved") revalidatePath("/calendar");
  return result;
}
