import { calendarApprovalView } from "@/lib/calendar-activation/review";
import { Prisma, type PrismaClient } from "@prisma/client";

import type { FacilitySession, PartnerFacilitySession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { loadPreviewAccess, PreviewAccessError } from "./authority";
import { loadPreviewComparison } from "./data";
import type { PreviewSelection } from "./comparison";
import { loadPreviewContinuity } from "./continuity";

import type { CalendarPreviewQuery } from "./query";
export type { CalendarPreviewQuery } from "./query";

type Session = FacilitySession | PartnerFacilitySession;

function readSelection(
  query: CalendarPreviewQuery,
  occurrences: { id: string; revision: number }[],
): { selection: PreviewSelection | null; issue?: string } {
  const { occurrenceId, revision, placeKey, ordinaryPeriodId, alternativePeriodId, basis } = query;
  const requested = [placeKey, ordinaryPeriodId, alternativePeriodId, basis].some(
    (value) => value !== undefined,
  );
  if (!requested && occurrenceId === undefined && revision === undefined) return { selection: null };
  const occurrence = occurrences.find((row) => row.id === occurrenceId);
  if (!occurrence || String(occurrence.revision) !== revision) {
    return {
      selection: null,
      issue:
        "The published observance or its revision is unavailable for this date. Reload and choose again.",
    };
  }
  if (!requested) return { selection: null };
  if (!placeKey || !ordinaryPeriodId || !alternativePeriodId || !basis) {
    return {
      selection: null,
      issue: "Choose an authorized place and two published Cycles.",
    };
  }
  return { selection: { placeKey, ordinaryPeriodId, alternativePeriodId, basis, occurrenceId: occurrence.id, occurrenceRevision: occurrence.revision } };
}

export async function readPreviewInTransaction(
  tx: Prisma.TransactionClient, session: Session, departmentId: string, query: CalendarPreviewQuery, now: Date,
) {
  const scope = await loadPreviewAccess(tx, session, departmentId, query.date, now);
  const occurrences = scope.observances.map(({ id, number, label }) => ({
    id,
    revision: number,
    label,
  }));
  const { selection, issue } = readSelection(query, occurrences);
  const comparison = await loadPreviewComparison(tx, scope, selection);
  if (issue) {
    if (comparison.status !== "unavailable") comparison.status = "conflict";
    comparison.issues.push(issue);
  }
  const continuity = await loadPreviewContinuity(tx, session, scope, comparison, now);
  if (comparison.status === "alternative" && continuity.issues.length > 0) {
    comparison.status = "conflict";
  }
  return {scope, occurrences, comparison, continuity, selection};
}

export async function loadCalendarPreview(
  session: Session,
  departmentId: string,
  query: CalendarPreviewQuery,
  db: PrismaClient = prisma,
  now = new Date(),
) {
  try {
    return await db.$transaction(
      async (tx) => {
        // Includes authority, date context, both comparisons and the independent owner checks.
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const {scope, occurrences, comparison, continuity, selection} = await readPreviewInTransaction(tx, session, departmentId, query, now);
        const approval = await calendarApprovalView(tx, session, scope, comparison, selection);
        return {
          status: "ready" as const,
          departmentName: scope.departmentName,
          timezone: scope.timezone,
          date: scope.serviceDate,
          minDate: scope.minDate,
          occurrences,
          comparison,
          continuity,
          approval,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 },
    );
  } catch (error) {
    if (error instanceof PreviewAccessError) {
      if (error.code === "FORBIDDEN") return { status: "denied" as const };
      return { status: "unavailable" as const, message: error.message };
    }
    return {
      status: "unavailable" as const,
      message: "The complete comparison could not be read. Reload to try again.",
    };
  }
}
