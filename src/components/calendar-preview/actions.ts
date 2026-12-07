"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getAppSession, isFacilityScopedSession, isPartnerFacilitySession } from "@/lib/auth";
import { decideCalendarChange } from "@/lib/calendar-activation/service";
import { previewQueryFields, type CalendarPreviewQuery } from "@/lib/calendar-preview/query";
import { requirePartnerOperationalContext } from "@/lib/partner-operational-context";

export async function saveCalendarDecision(_previous: string, form: FormData): Promise<string> {
  const session = await getAppSession();
  if (!session || (!isFacilityScopedSession(session) && !isPartnerFacilitySession(session)))
    redirect("/login");
  const departmentId = String(form.get("departmentId") ?? "");
  const partner = isPartnerFacilitySession(session);
  if (partner && (await requirePartnerOperationalContext()).activeDepartmentId !== departmentId)
    return "Return to your active Department and review the date.";
  const choice = form.get("choice");
  const reason = String(form.get("approvalReason") ?? "").trim();
  if (!reason || reason.length > 500)
    return "Enter a reason of up to 500 characters for the decision history.";
  if (choice !== "approve" && choice !== "withdraw" && choice !== "retain")
    return "Choose how to handle this day.";
  const query: CalendarPreviewQuery = {};
  for (const field of previewQueryFields) {
    const value = form.get(field);
    if (typeof value === "string") query[field] = value;
  }
  try {
    await decideCalendarChange(session, {
      departmentId,
      query,
      choice,
      reason,
      token: String(form.get("token") ?? ""),
      reviewed: form.get("reviewed") === "yes",
    });
  } catch {
    return "Nothing was saved. Reload the date and check your access, the comparison and the staffing board. A confirmed board may require its staffing owner to reopen it.";
  }
  const path = partner
    ? "/partner/calendar-preview"
    : "/build/departments/" + encodeURIComponent(departmentId) + "/calendar-preview";
  revalidatePath(path);
  redirect(path + "?date=" + encodeURIComponent(query.date!));
}
