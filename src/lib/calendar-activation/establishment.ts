import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";

import type { PreviewAccess, PreviewSession } from "@/lib/calendar-preview/authority";
import { facilityLocalDateToServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { resolveAssignmentAuthority } from "@/lib/scheduling/operational-assignments/assignment-authority";
import { recordAssignmentEvent } from "@/lib/scheduling/operational-assignments/assignment-events";
import { assertCalendarBoardCurrent } from "./governing";

type Tx = Prisma.TransactionClient;
export type CalendarBoard = { facilityId: string; departmentId: string; serviceDateKey: string };
export type CalendarEstablishment = {
  state: "unprepared" | "prepared" | "confirmed" | "reopened" | "locked";
  planId: string | null;
  fingerprint: string;
  assignmentCount: number;
  establishedAt: Date | null;
};

function scopeOf({ facilityId, departmentId, serviceDateKey }: CalendarBoard) {
  return { facilityId, departmentId, serviceDate: facilityLocalDateToServiceDate(serviceDateKey) };
}

/**
 * Facility first (the CAL-03 writer and suspension triggers use the same row),
 * then the existing Coverage board key, then any employee locks. Even an empty
 * board participates, so activation cannot race the first saved placement.
 *
 * Serializable Coverage apply may have taken its snapshot before a lock wait.
 * Publishing advances the Department row's PostgreSQL tuple without changing
 * any field, including updatedAt. A stale FOR SHARE then raises 40001 and the
 * existing apply retry starts with a fresh snapshot and rechecks the selection.
 */
export async function lockCalendarBoard(tx: Tx, board: CalendarBoard, options?: { publish: boolean }) {
  const { facilityId, departmentId, serviceDateKey } = board;
  // Invalid dates such as February 30 must not normalize to another board while
  // acquiring a different lock from its canonical March service date.
  if (toServiceDateKey(facilityLocalDateToServiceDate(serviceDateKey)) !== serviceDateKey) {
    throw new Error("Choose a valid facility service date.");
  }
  await tx.$queryRaw`SELECT "id" FROM "Facility" WHERE "id" = ${facilityId} FOR SHARE`;
  const key = `coverage:${facilityId}:${departmentId}:${serviceDateKey}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  if (options?.publish) {
    await tx.$executeRaw`UPDATE "Department" SET "id" = "id" WHERE "id" = ${departmentId} AND "facilityId" = ${facilityId}`;
  } else {
    await tx.$queryRaw`SELECT "id" FROM "Department" WHERE "id" = ${departmentId} AND "facilityId" = ${facilityId} FOR SHARE`;
  }
}

/** Manual placement and confirmation forms must still describe the rendered Calendar basis.
 * Template apply has its own stronger selection digest, including the same decision ID. */
export async function requireReviewedCalendarBoard(
  tx: Tx,
  board: CalendarBoard,
  expected: FormDataEntryValue | null,
) {
  await lockCalendarBoard(tx, board);
  const current = await assertCalendarBoardCurrent(tx, board);
  if (expected !== (current ?? "")) {
    throw new Error("The Calendar decision changed. Reload and review Coverage before saving.");
  }
}

/** Include cancelled placements. A saved day cannot become a forecast again by cancelling the last row. */
export async function loadCalendarEstablishment(
  tx: Tx,
  board: CalendarBoard,
  operator?: PreviewAccess,
): Promise<CalendarEstablishment> {
  const where = scopeOf(board);
  const plan = await tx.operationalAssignmentPlan.findUnique({
    where: { facilityId_departmentId_serviceDate: where },
    select: {
      id: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      confirmedAt: true,
      reopenedAt: true,
      closedAt: true,
      coverageAcknowledgedAt: true,
    },
  });
  const placements = await tx.operationalAssignment.findMany({
    where,
    orderBy: { id: "asc" },
    select: {
      id: true,
      planId: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      employeeId: true,
      roleKey: true,
      startsAt: true,
      endsAt: true,
      unitId: true,
      templateItemId: true,
      locations: { select: { unitSpaceId: true }, orderBy: { unitSpaceId: "asc" } },
    },
  });
  // An active assignment may later be cancelled. Its execution evidence still governs.
  const executed =
    plan &&
    (await tx.operationalAssignmentEvent.findFirst({
      where: {
        facilityId: board.facilityId,
        planId: plan.id,
        OR: [
          { eventType: { in: ["PLAN_CLOSED", "ACTIVATED", "COMPLETED"] } },
          { fromStatus: { in: ["ACTIVE", "COMPLETED"] } },
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, createdAt: true },
    }));
  const history = [
    executed?.createdAt,
    plan?.confirmedAt,
    plan?.reopenedAt,
    plan?.closedAt,
    ...placements.map((row) => row.createdAt),
  ].filter((instant): instant is Date => !!instant);
  if (operator) {
    // The CAL-03 source writer also calls this module. Load the preview-only
    // ownership policy solely for the authorized manager's read.
    const { recordCreatedByPreviewOperator } = await import("@/lib/calendar-preview/authority");
    if (
      [plan?.createdAt, ...history].some(
        (instant) => instant && !recordCreatedByPreviewOperator(operator, instant),
      )
    ) {
      // Do not expose another operator's plan identity, placement count or timing.
      return {
        state: "locked",
        planId: null,
        fingerprint: "unavailable",
        assignmentCount: 0,
        establishedAt: null,
      };
    }
  }
  const immutable =
    !!executed ||
    plan?.status === "CLOSED" ||
    !!plan?.closedAt ||
    placements.some(
      (row) => !plan || row.planId !== plan.id || row.status === "ACTIVE" || row.status === "COMPLETED",
    );
  const state = immutable
    ? "locked"
    : plan?.status === "CONFIRMED"
      ? "confirmed"
      : plan?.status === "REOPENED" || plan?.reopenedAt
        ? "reopened"
        : placements.length || plan?.confirmedAt
          ? "prepared"
          : "unprepared";
  return {
    state,
    planId: plan?.id ?? null,
    fingerprint: createHash("sha256")
      .update(JSON.stringify({ where, plan, placements, executed }))
      .digest("hex"),
    assignmentCount: placements.length,
    establishedAt:
      history.reduce<Date | null>((first, at) => (!first || at < first ? at : first), null) ??
      (state !== "unprepared" ? (plan?.createdAt ?? null) : null),
  };
}

/** Called only in the locked approval transaction, after reviewing the same fingerprint. */
export async function recordCalendarBoardRevision(
  tx: Tx,
  input: CalendarBoard & {
    session: PreviewSession;
    actorUserId: string;
    decisionId: string;
    reason: string;
    now: Date;
  },
) {
  const { session, actorUserId, decisionId, reason, now } = input;
  const where = scopeOf(input);
  if (session.uid !== actorUserId || session.facilityId !== where.facilityId || !reason.trim()) {
    throw new Error("An authorized manager and a reason are required for this revision.");
  }
  const current = await loadCalendarEstablishment(tx, input);
  if (current.state === "unprepared") return;
  if (!current.planId || current.state === "locked") {
    throw new Error("This day contains established work. Keep its original staffing decision.");
  }
  const plan = await tx.operationalAssignmentPlan.findUniqueOrThrow({
    where: { id: current.planId },
    select: {
      id: true,
      status: true,
      confirmedByUserId: true,
      confirmedAt: true,
      reopenedByUserId: true,
      reopenedAt: true,
      reopenReason: true,
      coverageAcknowledgedAt: true,
      coverageAcknowledgedByUserId: true,
    },
  });
  const reopen = plan.status === "CONFIRMED";
  if (
    reopen &&
    (session.accessKind === "partner" ||
      !(await resolveAssignmentAuthority({ db: tx, ...where, session })).canReopen)
  ) {
    throw new Error("Ask the staffing owner to reopen this plan before approving the revision.");
  }
  const nextStatus = reopen ? "REOPENED" : plan.status;
  await tx.operationalAssignmentPlan.update({
    where: { id: plan.id },
    data: {
      ...(reopen
        ? { status: nextStatus, reopenedByUserId: actorUserId, reopenedAt: now, reopenReason: reason }
        : {}),
      lastChangedAt: now,
      lastChangedByUserId: actorUserId,
      coverageAcknowledgedAt: null,
      coverageAcknowledgedByUserId: null,
    },
  });
  await recordAssignmentEvent({
    ...where,
    client: tx,
    planId: plan.id,
    actorUserId,
    actorRole: session.role,
    authMethod: session.authMethod,
    eventType: "CALENDAR_REVISED",
    fromStatus: plan.status,
    toStatus: nextStatus,
    summary: reopen
      ? "Calendar revision reopened the plan. Review Coverage."
      : "Calendar revision approved. Review Coverage.",
    reason,
    priorValuesJson: JSON.stringify({ plan, fingerprint: current.fingerprint }),
    newValuesJson: JSON.stringify({ decisionId, status: nextStatus, coverageAcknowledgedAt: null }),
  });
}
