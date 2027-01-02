// Isolated typecheck programs do not load ambient declarations automatically.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- keep the existing web-push module visible
/// <reference path="../../types/web-push-module.ts" />
import { randomUUID } from "node:crypto";

import { Prisma, type PrismaClient } from "@prisma/client";

import type { FacilitySession, PartnerFacilitySession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

import { authorizeRunCalendar, loadPreviewAccess, PreviewAccessError, type PreviewAccess } from "./authority";
import { loadCalendarCoverageForManager, loadCalendarDayForManager } from "./load-calendar-day";
import {
  authorizedPlace,
  managerCalendarEnabled,
  readManagerCalendarQuery,
  type ManagerCalendarQuery,
  type ManagerCalendarView,
} from "./manager-calendar-access";
import {
  managerSnapshot,
  projectManagerDay,
  unavailableDay,
} from "./manager-calendar-model";
import { loadManagerRangeSummaries, unavailableRange } from "./manager-calendar-range";
import type { Snapshot } from "@/components/operational-calendar/calendar-model";

type Session = FacilitySession | PartnerFacilitySession;

export type ManagerCalendarSelection = {
  date: string;
  view: ManagerCalendarView;
  placeId: string | null;
};

export type ManagerCalendarResult =
  | { status: "display"; selection: ManagerCalendarSelection; snapshot: Snapshot }
  | { status: "denied" }
  | { status: "invalid" }
  | { status: "unavailable" };

function accessFailure(error: unknown): ManagerCalendarResult | null {
  if (!(error instanceof PreviewAccessError)) return null;
  if (error.code === "FORBIDDEN") return { status: "denied" };
  if (error.code === "INVALID_DATE") return { status: "invalid" };
  return { status: "unavailable" };
}

function capturedInstant(asOf: Date): Date | null {
  if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) return null;
  return new Date(asOf.getTime());
}

export async function loadManagerCalendar(
  session: Session,
  departmentId: string,
  query: ManagerCalendarQuery,
  db: PrismaClient = prisma,
  asOf: Date = new Date(),
): Promise<ManagerCalendarResult> {
  return readCalendar(session, departmentId, query, db, asOf, "preview");
}

/** Run is an internal route, never a query option on Build or partner Calendar. */
export async function loadRunCalendar(
  session: FacilitySession,
  departmentId: string,
  query: ManagerCalendarQuery,
  db: PrismaClient = prisma,
  asOf: Date = new Date(),
): Promise<ManagerCalendarResult> {
  if (!managerCalendarEnabled()) return { status: "denied" };
  return readCalendar(session, departmentId, query, db, asOf, "run");
}

async function readCalendar(
  session: Session,
  departmentId: string,
  query: ManagerCalendarQuery,
  db: PrismaClient,
  asOf: Date,
  surface: "preview" | "run",
): Promise<ManagerCalendarResult> {
  const parsed = readManagerCalendarQuery(query);
  if (parsed.status !== "ok") return { status: "invalid" };
  const instant = capturedInstant(asOf);
  if (!instant || typeof departmentId !== "string" || departmentId.trim() === "") {
    return { status: "unavailable" };
  }

  try {
    return await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        let scope: PreviewAccess;
        try {
          const authorize = surface === "run" ? authorizeRunCalendar : loadPreviewAccess;
          scope = await authorize(tx, session, departmentId, parsed.date, instant);
        } catch (error) {
          return accessFailure(error) ?? { status: "unavailable" };
        }

        const selected = authorizedPlace(scope.places, parsed.place);
        if (selected === "invalid") return { status: "invalid" };

        const selection: ManagerCalendarSelection = {
          date: scope.serviceDate,
          view: parsed.view,
          placeId: selected ? `${selected.kind}:${selected.id}` : null,
        };

        let summaries: Awaited<ReturnType<typeof loadManagerRangeSummaries>> = {};
        try {
          summaries = await loadManagerRangeSummaries(tx, scope, selected, parsed.view);
        } catch (error) {
          const failed = accessFailure(error);
          if (failed) return failed;
          // Propagate driver failures to the transaction boundary. For an uncoded
          // source failure keep only the verified shell and mark every day unavailable.
          // Neither branch may issue another query in this transaction.
          if (!(error instanceof Error) || "code" in error || error.name.startsWith("Prisma")) throw error;
          return {
            status: "display" as const,
            selection,
            snapshot: managerSnapshot({
              revision: randomUUID(),
              scope,
              selected,
              day: unavailableDay(scope, selected),
              summaries: unavailableRange(scope, selection.placeId, parsed.view),
            }),
          };
        }

        let cycles;
        try {
          cycles = await loadCalendarDayForManager(tx, session, departmentId, scope.serviceDate, instant, surface);
        } catch (error) {
          const failed = accessFailure(error);
          if (failed) return failed;
          return {
            status: "display" as const,
            selection,
            snapshot: managerSnapshot({
              revision: randomUUID(),
              scope,
              selected,
              day: unavailableDay(scope, selected),
              summaries,
            }),
          };
        }

        let needs: Awaited<ReturnType<typeof loadCalendarCoverageForManager>> | null = null;
        let coverage: "available" | "unavailable" = "available";
        try {
          needs = await loadCalendarCoverageForManager(tx, session, departmentId, scope.serviceDate, instant, surface);
        } catch (error) {
          const failed = accessFailure(error);
          if (failed) return failed;
          coverage = "unavailable";
        }

        const day = projectManagerDay({
          scope,
          selected,
          cycles,
          needs: needs?.needs ?? null,
          reviewRequired: needs?.reviewRequired === true,
          coverage,
        });
        return {
          status: "display" as const,
          selection,
          snapshot: managerSnapshot({
            revision: randomUUID(),
            scope,
            selected,
            day,
            summaries,
          }),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 },
    );
  } catch (error) {
    return accessFailure(error) ?? { status: "unavailable" };
  }
}

export type { ManagerCalendarQuery };
