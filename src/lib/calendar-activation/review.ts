import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { PreviewAccess, PreviewSession } from "@/lib/calendar-preview/authority";
import type { PreviewComparison, PreviewSelection } from "@/lib/calendar-preview/comparison";
import { resolveDepartmentAccess } from "@/lib/department-authority/resolve";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time";
import { loadCalendarEstablishment } from "./establishment";
import { decisionSnapshot, type DecisionSnapshot } from "./governing";
import { assertCalendarObligationsSafe } from "./obligations";

type Tx = Prisma.TransactionClient;
export type ApprovalChoice = "approve" | "withdraw" | "retain";

export function proposedSnapshot(
  scope: PreviewAccess,
  comparison: PreviewComparison,
  selection: PreviewSelection | null,
): DecisionSnapshot | null {
  if (!selection || comparison.status !== "alternative" || !comparison.reason) return null;
  const row = comparison.places.find((p) => p.key === selection.placeKey);
  const from = row?.ordinaryChoices.find((p) => p.id === selection.ordinaryPeriodId);
  const to = row?.alternativeChoices.find((p) => p.id === selection.alternativePeriodId);
  if (!row?.alternative || !from?.startsAt || !from.endsAt || !to?.startsAt || !to.endsAt) return null;
  return {
    ordinaryPeriodId: from.id,
    alternativePeriodId: to.id,
    ordinaryStableKey: from.stableKey,
    alternativeStableKey: to.stableKey,
    responsibleSpaceIds: scope.places
      .filter(
        (p) =>
          p.kind === "SPACE" &&
          (row.place.kind === "SPACE" ? p.id === row.place.id : p.unitId === row.place.id),
      )
      .map((p) => p.id)
      .sort(),
    placeKey: row.key,
    place: row.place,
    basis: row.basis,
    ordinary: row.ordinary,
    alternative: row.alternative,
    observance: comparison.reason,
    timezone: scope.timezone,
    operatorOrganizationId:
      scope.operatorPeriods.find((o) => o.id === scope.operatorPeriodId)?.organizationId ??
      scope.facilityOrganizationId,
  };
}

export async function assertScopeSafe(tx: Tx, scope: PreviewAccess, snapshot: DecisionSnapshot) {
  const { facilityId, departmentId, serviceDate: serviceDateKey } = scope;
  await assertCalendarObligationsSafe(tx, { facilityId, departmentId, serviceDateKey, ...snapshot });
  // A Unit-wide approval cannot silently substitute a child room's distinct requirement.
  // Also catch effective hidden-operator items omitted from the authorized comparison.
  const day = facilityLocalDateToServiceDate(serviceDateKey);
  const conflictingVersion = await tx.departmentOperationalCycle.findFirst({
    where: {
      facilityId,
      departmentId,
      stableKey: { in: [snapshot.ordinaryStableKey, snapshot.alternativeStableKey] },
      id: { notIn: [snapshot.ordinaryPeriodId, snapshot.alternativePeriodId] },
      effectiveFrom: { lte: day },
      AND: [
        { OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }] },
        { OR: [{ status: "PUBLISHED" }, { status: "RETIRED", effectiveTo: { not: null } }] },
      ],
    },
    select: { id: true },
  });
  if (conflictingVersion) throw new Error("Review overlapping Rhythm versions.");
  const place = snapshot.place;
  const ids = new Set(
    [...snapshot.ordinary.coverage, ...snapshot.alternative.coverage].map((c) => c.sourceItemId),
  );
  const needs = await tx.operationalAssignmentTemplateItem.findMany({
    where: {
      template: {
        facilityId,
        departmentId,
        isActive: true,
        status: "PUBLISHED",
        AND: [
          { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: day } }] },
          { OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }] },
        ],
      },
      applicableOperationalCycleStableKeys: {
        hasSome: [snapshot.ordinaryStableKey, snapshot.alternativeStableKey],
      },
      OR:
        place.kind === "UNIT"
          ? [{ unitId: place.id }, { space: { unitId: place.id } }]
          : [{ spaceId: place.id }, ...(place.unitId ? [{ unitId: place.unitId, spaceId: null }] : [])],
    },
    select: { id: true, spaceId: true },
  });
  if (needs.some((n) => !ids.has(n.id) || (place.kind === "UNIT" && n.spaceId !== null)))
    throw new Error("A wider staffing requirement needs review.");
}

export async function calendarApprovalView(
  tx: Tx,
  session: PreviewSession,
  scope: PreviewAccess,
  comparison: PreviewComparison,
  selection: PreviewSelection | null,
) {
  const { facilityId, departmentId, serviceDate: serviceDateKey } = scope;
  const board = { facilityId, departmentId, serviceDateKey };
  const serviceDate = facilityLocalDateToServiceDate(serviceDateKey);
  const rows = await tx.departmentCalendarDecision.findMany({
    where: { facilityId, departmentId, serviceDate },
    include: { actor: { select: { displayName: true } } },
    orderBy: { number: "desc" },
  });
  const current = rows[0];
  const active = current && current.action !== "WITHDRAW" ? current : null;
  const proposed = proposedSnapshot(scope, comparison, selection);
  if (!current && !proposed) return null;
  const org =
    scope.operatorPeriods.find((o) => o.id === scope.operatorPeriodId)?.organizationId ??
    scope.facilityOrganizationId;
  const visible = rows.filter(
    (row) =>
      row.operatorPeriodId === scope.operatorPeriodId && decisionSnapshot(row).operatorOrganizationId === org,
  );
  if (active && !visible.includes(active)) return null;
  if (
    session.role === "FACILITY_ADMINISTRATOR" &&
    !(await resolveDepartmentAccess(tx, session, { facilityId, departmentId, now: scope.asOf }))?.isHead
  )
    return null;
  const prior = active ? decisionSnapshot(active) : null;
  const establishment = await loadCalendarEstablishment(tx, board, scope);
  const facility = await tx.facility.findUniqueOrThrow({
    where: { id: facilityId },
    select: { timezone: true, operationsSuspendedAt: true },
  });
  const actions: ApprovalChoice[] = [];
  const blocked =
    establishment.state === "locked" ||
    !!facility.operationsSuspendedAt ||
    facility.timezone !== scope.timezone ||
    (prior &&
      (!scope.places.some(
        (p) => p.id === prior.place.id && p.kind === prior.place.kind && p.unitId === prior.place.unitId,
      ) ||
        prior.timezone !== scope.timezone ||
        prior.responsibleSpaceIds.some(
          (id) =>
            !scope.places.some((p) => p.kind === "SPACE" && p.id === id && p.unitId === prior.place.unitId),
        )));
  let issue: string | null = blocked
    ? "This date is locked or its operating scope has changed. Preserve existing work and review with the responsible owner."
    : null;
  if (!blocked && active) {
    actions.push("withdraw");
    if (active.action === "REVIEW_REQUIRED") actions.push("retain");
  }
  if (!blocked && proposed && selection) {
    const source = await tx.facilityDateRevision.findUnique({
      where: {
        occurrenceId_number: { occurrenceId: selection.occurrenceId, number: selection.occurrenceRevision },
      },
      select: { governingTimezone: true },
    });
    if (source?.governingTimezone !== scope.timezone)
      issue = "The observance and operating time zones differ. Review the facility date first.";
    else if (
      prior &&
      (prior.placeKey !== proposed.placeKey ||
        prior.ordinaryPeriodId !== proposed.ordinaryPeriodId ||
        active?.occurrenceId !== selection.occurrenceId)
    )
      issue = "A different change already governs this date. Resolve it before approving another.";
    else if (
      !prior ||
      prior.basis !== proposed.basis ||
      prior.alternativePeriodId !== proposed.alternativePeriodId ||
      active?.action === "REVIEW_REQUIRED"
    ) {
      try {
        await assertScopeSafe(tx, scope, proposed);
        actions.push("approve");
      } catch {
        issue = "A protected timing or staffing requirement needs review by its owner. Approval is blocked.";
      }
    }
  }
  const token = createHash("sha256")
    .update(
      JSON.stringify([
        session.uid,
        facilityId,
        departmentId,
        serviceDateKey,
        scope.operatorPeriodId,
        current?.id,
        establishment.fingerprint,
        scope.observances.map((o) => [o.id, o.number]).sort(),
        selection,
        proposed,
        actions,
      ]),
    )
    .digest("hex");
  const history = visible.map((r) => {
    const saved = decisionSnapshot(r);
    const period = saved.alternative.periods.find((p) => p.id === saved.alternativePeriodId)!;
    const before = saved.ordinary.periods.find((p) => p.id === saved.ordinaryPeriodId)!;
    return {
      number: r.number,
      action: r.action,
      actor: r.actor.displayName,
      reason: r.reason,
      recordedAt: r.recordedAt.toISOString(),
      place: saved.place.label,
      source: saved.observance,
      sourceRevision: r.occurrenceRevision,
      sourceChange: r.sourceChange,
      from: before.startLocal + "–" + before.endLocal,
      to: period.startLocal + "–" + period.endLocal,
      needs: saved.alternative.coverage
        .filter((c) => c.cycleStableKey === saved.alternativeStableKey)
        .map((c) => c.roleLabel + " × " + c.requiredCount),
    };
  });
  return {
    token,
    history,
    actions,
    issue,
    active: !!active,
    state: establishment.state,
    assignmentCount: establishment.assignmentCount,
  };
}
export type ApprovalView = NonNullable<Awaited<ReturnType<typeof calendarApprovalView>>>;
