import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decideCalendarChange, type CalendarApprovalInput } from "@/lib/calendar-activation/service";
import { loadCalendarPreview } from "@/lib/calendar-preview/service";
import type { createCalendarPreviewFixture } from "./calendar-preview";

type Fixture = Awaited<ReturnType<typeof createCalendarPreviewFixture>>;

export async function retailProposal(f: Fixture, db: PrismaClient = prisma): Promise<CalendarApprovalInput> {
  const start = await loadCalendarPreview(f.session, f.departmentId, { date: f.dateKey }, db);
  assert.equal(start.status, "ready");
  const place = start.comparison.places.find((p) => p.place.id === f.retail.id)!;
  const query = {
    date: f.dateKey,
    occurrenceId: f.occurrenceId,
    revision: String(start.occurrences.find((o) => o.id === f.occurrenceId)?.revision),
    ordinaryPeriodId: f.ordinary.id,
    alternativePeriodId: f.alternate.id,
    placeKey: place.key,
    basis: place.basis,
  };
  const preview = await loadCalendarPreview(f.session, f.departmentId, query, db);
  assert.equal(preview.status, "ready");
  assert.equal(preview.comparison.status, "alternative", preview.comparison.issues.join(", "));
  assert.ok(preview.approval, "Approval unavailable");
  assert.ok(preview.approval.actions.includes("approve"), preview.approval.issue ?? "Approval blocked");
  return {
    departmentId: f.departmentId,
    query,
    token: preview.approval.token,
    reason: "Short retail service for the observance",
    choice: "approve",
    reviewed: false,
  };
}
export async function activateRetail(f: Fixture, db: PrismaClient = prisma) {
  return (await decideCalendarChange(f.session, await retailProposal(f, db), db)).id;
}
