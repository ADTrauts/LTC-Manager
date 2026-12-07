import type { Prisma } from "@prisma/client";
import { getFacilityServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { loadCalendarEstablishment, lockCalendarBoard } from "./establishment";
import { decisionSnapshot, latestCalendarDecision } from "./governing";

/** The CAL-03 writer already holds the facility lock. Never move an approval to a new date.
 * Corrections invalidate an unprepared forecast. Prepared days keep their exact original
 * projections until the Department explicitly revises, restores or retains them. */
export async function reconcileCalendarSource(
  tx: Prisma.TransactionClient,
  change: {
    facilityId: string;
    occurrenceId: string;
    actorUserId: string;
    number: number;
    action: "CORRECT" | "CANCEL";
    recordedAt: Date;
  },
) {
  const { facilityId, occurrenceId, actorUserId, recordedAt } = change;
  const days = await tx.departmentCalendarDecision.findMany({
    where: { facilityId, occurrenceId },
    distinct: ["departmentId", "serviceDate"],
    select: { departmentId: true, serviceDate: true },
    orderBy: [{ departmentId: "asc" }, { serviceDate: "asc" }],
  });
  for (const { departmentId, serviceDate } of days) {
    const board = { facilityId, departmentId, serviceDateKey: toServiceDateKey(serviceDate) };
    await lockCalendarBoard(tx, board, { publish: true });
    const prior = await latestCalendarDecision(tx, board);
    if (!prior || prior.occurrenceId !== occurrenceId || prior.action === "WITHDRAW") continue;
    const snapshot = decisionSnapshot(prior);
    if (serviceDate <= getFacilityServiceDate(snapshot.timezone, recordedAt)) continue;
    const established = await loadCalendarEstablishment(tx, board);
    if (established.state === "locked") continue;
    const withdraw = established.state === "unprepared";
    await tx.departmentCalendarDecision.create({
      data: {
        facilityId,
        departmentId,
        serviceDate,
        actorUserId,
        recordedAt,
        occurrenceId,
        action: withdraw ? "WITHDRAW" : "REVIEW_REQUIRED",
        number: prior.number + 1,
        occurrenceRevision: prior.occurrenceRevision,
        sourceChange: change.number,
        reason:
          (change.action === "CANCEL" ? "Observance cancelled. " : "Observance corrected. ") +
          (withdraw
            ? "Ordinary operation restored before preparation."
            : "Prepared work keeps its basis pending Department review."),
        boardState: established.state,
        boardFingerprint: established.fingerprint,
        operatorPeriodId: prior.operatorPeriodId,
        snapshot,
      },
    });
  }
}
