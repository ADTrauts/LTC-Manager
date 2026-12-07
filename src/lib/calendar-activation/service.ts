import { isDeepStrictEqual } from "node:util";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { PreviewAccess, PreviewSession } from "@/lib/calendar-preview/authority";
import { loadPreviewComparison } from "@/lib/calendar-preview/data";
import { readPreviewInTransaction, type CalendarPreviewQuery } from "@/lib/calendar-preview/service";
import { lockFacilityForAdministratorChange } from "@/lib/facility-access";
import { assertFacilityOperationsAvailable } from "@/lib/facility-operations-suspension";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";
import { loadCalendarEstablishment, lockCalendarBoard, recordCalendarBoardRevision } from "./establishment";
import { decisionSnapshot, latestCalendarDecision, type DecisionSnapshot } from "./governing";
import { assertScopeSafe, calendarApprovalView, proposedSnapshot, type ApprovalChoice } from "./review";

export type CalendarApprovalInput = {
  departmentId: string;
  query: CalendarPreviewQuery;
  choice: ApprovalChoice;
  token: string;
  reason: string;
  reviewed: boolean;
};

function conflict(): never {
  throw new Error(
    "This date, decision or staffing board has changed. Reload and review the current comparison.",
  );
}

// Retaining a prepared plan after a cancellation is an explicit Department decision.
// Recheck both sides against today's configuration, substituting only the original
// observance identity. A changed slot, place or published version needs a fresh comparison.
async function checkRetained(
  tx: Prisma.TransactionClient,
  scope: PreviewAccess,
  saved: DecisionSnapshot,
  occurrenceId: string,
  number: number,
) {
  const source = await tx.facilityDateOccurrence.findUniqueOrThrow({
    where: { id: occurrenceId },
    select: { classificationKey: true },
  });
  const pinned = {
    ...scope,
    observances: [
      {
        id: occurrenceId,
        number,
        label: saved.observance,
        serviceDate: scope.serviceDate,
        classificationKey: source.classificationKey,
        referenceId: null,
      },
    ],
  };
  const ordinary = await loadPreviewComparison(tx, pinned);
  const row = ordinary.places.find((p) => p.key === saved.placeKey);
  if (!row) conflict();
  const selection = {
    occurrenceId,
    occurrenceRevision: number,
    basis: row.basis,
    placeKey: saved.placeKey,
    ordinaryPeriodId: saved.ordinaryPeriodId,
    alternativePeriodId: saved.alternativePeriodId,
  };
  const fresh = proposedSnapshot(pinned, await loadPreviewComparison(tx, pinned, selection), selection);
  if (!fresh || !isDeepStrictEqual({ ...fresh, basis: saved.basis }, saved)) conflict();
  await assertScopeSafe(tx, scope, saved);
}

/** Recheck authority after obtaining these locks. In particular, a partner role ceiling
 * or user grant cannot be lowered between the decision and its commit. */
async function lockApprover(tx: Prisma.TransactionClient, session: PreviewSession, departmentId: string) {
  const { uid, facilityId } = session;
  const [actor] = await tx.$queryRaw<{ sessionVersion: number }[]>`SELECT "sessionVersion" FROM "User"
    WHERE id=${uid} AND "isActive" AND "emailVerifiedAt" IS NOT NULL FOR SHARE`;
  if (!actor || actor.sessionVersion !== session.sessionVersion) conflict();
  await tx.$queryRaw`SELECT id FROM "DepartmentOperatorRelationship" WHERE "departmentId"=${departmentId} FOR SHARE`;
  if (session.accessKind === "partner") {
    const id = session.facilityPartnerOrganizationId;
    await tx.$queryRaw`SELECT id FROM "FacilityPartnerOrganization" WHERE id=${id} AND "facilityId"=${facilityId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "FacilityPartnerAccessPeriod" WHERE "facilityPartnerOrganizationId"=${id} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "FacilityPartnerDepartmentScope" WHERE "facilityPartnerOrganizationId"=${id} AND "departmentId"=${departmentId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "FacilityPartnerRoleCeilingPeriod" WHERE "facilityPartnerOrganizationId"=${id} FOR SHARE`;
    await tx.$queryRaw`SELECT a.id FROM "PartnerUserFacilityAccess" a JOIN "PartnerUserRolePeriod" r ON r."partnerUserFacilityAccessId"=a.id
      WHERE a."facilityPartnerOrganizationId"=${id} AND a."userId"=${uid} FOR SHARE OF a,r`;
    await tx.$queryRaw`SELECT m.id FROM "UserOrganizationMembership" m JOIN "UserOrganizationRolePeriod" r ON r."membershipId"=m.id
      WHERE m."userId"=${uid} AND m."organizationId"=${session.partnerOrganizationId} FOR SHARE OF m,r`;
  } else {
    await tx.$queryRaw`SELECT a.id FROM "UserFacilityAccess" a JOIN "UserFacilityRolePeriod" r ON r."userFacilityAccessId"=a.id
      WHERE a."userId"=${uid} AND a."facilityId"=${facilityId} FOR SHARE OF a,r`;
    await tx.$queryRaw`SELECT id FROM "Employee" WHERE "userId"=${uid} AND "facilityId"=${facilityId} FOR SHARE`;
    await tx.$queryRaw`SELECT m.id FROM "EmployeeDepartment" m JOIN "Employee" e ON e.id=m."employeeId"
      WHERE e."userId"=${uid} AND m."departmentId"=${departmentId} FOR SHARE OF m`;
  }
}

/** The caller supplies selection keys, never a staffing count, clock, identity or approval record. */
export async function decideCalendarChange(
  session: PreviewSession,
  input: CalendarApprovalInput,
  db: PrismaClient = prisma,
) {
  const { departmentId, query, choice, token } = input;
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const serviceDateKey = query.date;
  if (
    !reason ||
    reason.length > 500 ||
    !serviceDateKey ||
    !/^\d{4}-\d{2}-\d{2}$/.test(serviceDateKey) ||
    !departmentId ||
    !token ||
    session.authKind !== "user" ||
    session.authMethod !== "PASSWORD"
  )
    conflict();
  const facilityId = session.facilityId;
  const board = { facilityId, departmentId, serviceDateKey };
  return db.$transaction(
    async (tx) => {
      await lockFacilityForAdministratorChange(tx, facilityId);
      await assertFacilityOperationsAvailable(tx, facilityId);
      await lockCalendarBoard(tx, board, { publish: true });
      // Hold live grants and configuration through commit. The facility lock serializes
      // observance edits, pause changes and new operational rows in the same tenant.
      await lockApprover(tx, session, departmentId);
      const now = new Date();
      const { scope, comparison, selection } = await readPreviewInTransaction(
        tx,
        session,
        departmentId,
        query,
        now,
      );
      const view = await calendarApprovalView(tx, session, scope, comparison, selection);
      if (!view || view.token !== token || !view.actions.includes(choice)) conflict();
      const established = await loadCalendarEstablishment(tx, board, scope);
      if (established.state === "locked" || (established.state !== "unprepared" && input.reviewed !== true))
        conflict();
      const latest = await latestCalendarDecision(tx, board);
      const active = latest && latest.action !== "WITHDRAW" ? latest : null;
      const proposal = choice === "approve" ? proposedSnapshot(scope, comparison, selection) : null;
      if (choice === "approve" && (!proposal || !selection)) conflict();
      if (choice !== "approve" && !active) conflict();
      const snapshot = proposal ?? decisionSnapshot(active!);
      if (choice === "retain")
        await checkRetained(tx, scope, snapshot, active!.occurrenceId, active!.occurrenceRevision);
      const action =
        choice === "withdraw"
          ? "WITHDRAW"
          : choice === "retain"
            ? "RETAIN"
            : active || established.state !== "unprepared"
              ? "REVISE"
              : "ACTIVATE";
      const decision = await tx.departmentCalendarDecision.create({
        data: {
          facilityId,
          departmentId,
          serviceDate: facilityLocalDateToServiceDate(serviceDateKey),
          number: (latest?.number ?? 0) + 1,
          action,
          snapshot,
          operatorPeriodId: scope.operatorPeriodId,
          occurrenceId: proposal ? selection!.occurrenceId : active!.occurrenceId,
          occurrenceRevision: proposal ? selection!.occurrenceRevision : active!.occurrenceRevision,
          sourceChange: proposal ? null : active!.sourceChange,
          actorUserId: session.uid,
          reason,
          recordedAt: now,
          boardState: established.state,
          boardFingerprint: established.fingerprint,
        },
      });
      if (established.state !== "unprepared")
        await recordCalendarBoardRevision(tx, {
          ...board,
          session,
          actorUserId: session.uid,
          decisionId: decision.id,
          now,
          reason,
        });
      return { id: decision.id, number: decision.number, action: decision.action };
    },
    { isolationLevel: "ReadCommitted", timeout: 20000 },
  );
}
