"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requirePasswordSession } from "@/lib/credential-policy";
import { DateContextError, changeObservance, setDateDrafter } from "@/lib/facility-date-context/service";
import { requireFacilitySession } from "@/lib/facility-context";
import { prisma } from "@/lib/prisma";

type Result = { ok: boolean; message: string } | null;

async function readActor(form: FormData) {
  const session = await requireFacilitySession();
  requirePasswordSession(session);
  if (session.authKind !== "user" || session.facilityId !== form.get("facilityId")) return null;
  return { facilityId: session.facilityId, actorUserId: session.uid };
}

function actionError(error: unknown): NonNullable<Result> {
  if (error instanceof DateContextError) return { ok: false, message: error.message };
  return { ok: false, message: "Could not save the change. Refresh the page and check your access." };
}

export async function saveObservanceAction(_previous: Result, form: FormData): Promise<Result> {
  let destination: string;
  try {
    const actor = await readActor(form);
    if (!actor) return { ok: false, message: "Reopen observances in the correct facility." };
    const action = form.get("operation");
    if (action !== "DRAFT" && action !== "PUBLISH" && action !== "CORRECT" && action !== "CANCEL") {
      return { ok: false, message: "Choose how to save the observance." };
    }
    const version = String(form.get("expectedRevision") ?? "");
    if (!/^\d+$/.test(version)) return { ok: false, message: "Refresh to load the current revision." };
    const revision = await changeObservance(prisma, {
      ...actor,
      occurrenceId: String(form.get("occurrenceId") ?? ""),
      expectedRevision: Number(version),
      action,
      label: String(form.get("label") ?? ""),
      serviceDate: String(form.get("serviceDate") ?? ""),
      referenceId: String(form.get("referenceId") ?? "") || null,
      reason: String(form.get("reason") ?? "") || null,
    });
    revalidatePath("/facility/observances");
    const params = new URLSearchParams({ year: revision.serviceDate.slice(0, 4), saved: action });
    destination = "/facility/observances?" + params.toString() + "#observance-" + revision.occurrenceId;
  } catch (error) {
    return actionError(error);
  }
  redirect(destination);
}

export async function setObservanceDrafterAction(_previous: Result, form: FormData): Promise<Result> {
  try {
    const actor = await readActor(form);
    if (!actor) return { ok: false, message: "Reopen observances in the correct facility." };
    const permission = form.get("permission");
    if (permission !== "grant" && permission !== "revoke") return { ok: false, message: "Choose a permission." };
    await setDateDrafter(prisma, {
      ...actor,
      userId: String(form.get("userId") ?? ""),
      enabled: permission === "grant",
    });
    revalidatePath("/facility/observances");
    revalidatePath("/account");
    return { ok: true, message: permission === "grant" ? "Draft access granted." : "Draft access removed." };
  } catch (error) {
    return actionError(error);
  }
}
