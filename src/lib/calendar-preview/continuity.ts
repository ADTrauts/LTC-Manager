import type { Prisma } from "@prisma/client";

import {
  resolveLogRequirementsForAttachment,
  type LogAttachmentForResolve,
  type PublishedCycleForLogs,
} from "@/lib/canonical-logs/resolve-log-requirements";
import { departmentUsesCanonicalRecords } from "@/lib/canonical-logs/record-engine-store";
import { catalogFormsWhereForViewer } from "@/lib/department-authority/catalog-forms";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time";
import { recordCreatedByPreviewOperator, type PreviewAccess, type PreviewSession } from "./authority";
import type { PlaceComparison, PreviewComparison } from "./comparison";

type ContinuityItem = {
  label: string;
  place: string;
  detail: string;
  state: "continues" | "review" | "established";
};
type Continuity = { items: ContinuityItem[]; issues: string[] };

type Target = Pick<LogAttachmentForResolve, "targetKind" | "spaceId" | "unitId"> & {
  asset: { spaceId: string | null; unitId: string } | null;
};

function recordPlaces(target: Target, places: PlaceComparison[]) {
  if (target.targetKind === "DEPARTMENT" || target.targetKind === "FACILITY") return places;
  const spaceId = target.targetKind === "ASSET" ? target.asset?.spaceId : target.spaceId;
  const unitId = target.targetKind === "ASSET" ? target.asset?.unitId : target.unitId;
  if (spaceId) return places.filter((row) => row.place.kind === "SPACE" && row.place.id === spaceId);
  if (!unitId) return [];
  return places.filter((row) => row.place.unitId === unitId);
}

function periodsForRecords(places: PlaceComparison[], alternative: boolean) {
  const cycles = new Map<string, PublishedCycleForLogs>();
  for (const row of places) {
    const side = (alternative && row.alternative) || row.ordinary;
    for (const cycle of side.periods) {
      // Records bind to published root PERIODs. Child Phases and Key Points have their own semantics.
      if (cycle.parentStableKey || !cycle.startLocal || !cycle.endLocal || !cycle.startsAt || !cycle.endsAt)
        continue;
      cycles.set(cycle.stableKey, {
        stableKey: cycle.stableKey,
        label: cycle.label,
        startLocal: cycle.startLocal,
        endLocal: cycle.endLocal,
        overnight: cycle.overnight,
        startsAt: new Date(cycle.startsAt),
        endsAt: new Date(cycle.endsAt),
      });
    }
  }
  return [...cycles.values()];
}

async function inspectRecords(
  tx: Prisma.TransactionClient,
  session: PreviewSession,
  scope: PreviewAccess,
  comparison: PreviewComparison,
  now: Date,
  result: Continuity,
) {
  const { facilityId, departmentId, serviceDate } = scope;
  if (!(await departmentUsesCanonicalRecords({ facilityId, departmentId, serviceDate, client: tx }))) {
    result.issues.push("Records are unavailable in this environment. Inspection timing requires review.");
    return;
  }
  const day = facilityLocalDateToServiceDate(serviceDate);
  const units = scope.places.filter((place) => place.kind === "UNIT").map((place) => place.id);
  const spaces = scope.places.filter((place) => place.kind === "SPACE").map((place) => place.id);
  const visible = await catalogFormsWhereForViewer(tx, session, facilityId, departmentId);
  // Ownership of a form does not transfer a previous operator's local labels,
  // windows or selections. Resolve the attachment's origin before loading its content.
  const candidates = await tx.logAttachment.findMany({
    where: {
      facilityId,
      departmentId,
      status: { not: "RETIRED" },
      effectiveFrom: { lte: day },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }],
      catalogDefinition: {
        AND: [
          visible,
          {
            OR: [
              { ownerKind: { in: ["VSSYL", "FACILITY"] } },
              ...(scope.operatorPeriodId
                ? [{ ownerKind: "ORGANIZATION" as const, operatorPeriodId: scope.operatorPeriodId }]
                : []),
            ],
          },
        ],
      },
      AND: [
        {
          OR: [
            { targetKind: "DEPARTMENT", targetDepartmentId: departmentId },
            { targetKind: "FACILITY" },
            { targetKind: "UNIT", unitId: { in: units } },
            { targetKind: "SPACE", spaceId: { in: spaces } },
            {
              targetKind: "ASSET",
              asset: {
                unit: { facilityId },
                OR: [{ spaceId: { in: spaces } }, { spaceId: null, unitId: { in: units } }],
              },
            },
          ],
        },
      ],
    },
    select: {
      id: true,
      createdAt: true,
      catalogVersion: true,
      catalogStableKey: true,
      catalogDefinition: { select: { stableKey: true, version: true, purposeType: true, status: true } },
    },
  });
  const authorized = candidates.filter(
    (row) =>
      recordCreatedByPreviewOperator(scope, row.createdAt) &&
      row.catalogDefinition.purposeType !== "PROCEDURE",
  );
  const verified = authorized.filter(
    (row) =>
      row.catalogDefinition.status === "PUBLISHED" &&
      row.catalogDefinition.stableKey === row.catalogStableKey &&
      row.catalogDefinition.version === row.catalogVersion,
  );
  if (verified.length !== authorized.length) {
    result.issues.push(
      "A Records requirement needs a verified published form version. Review with the Records owner.",
    );
  }
  const ids = verified.map((row) => row.id);
  if (!ids.length) return;
  const attachments = await tx.logAttachment.findMany({
    where: { id: { in: ids }, facilityId, departmentId },
    include: {
      asset: { select: { departmentId: true, unitId: true, spaceId: true } },
      cycleSelections: { orderBy: [{ displaySequence: "asc" }, { id: "asc" }] },
      dailyWindows: { orderBy: [{ displaySequence: "asc" }, { id: "asc" }] },
      catalogDefinition: {
        select: { id: true, name: true, purposeType: true, status: true, instructions: true },
      },
    },
    orderBy: { id: "asc" },
  });

  const slots = attachments.flatMap((row) => {
    const locations = recordPlaces(row, comparison.places);
    if (row.asset?.departmentId && row.asset.departmentId !== departmentId) {
      // The attachment belongs to this Department. The using Department owns the asset detail.
      const selectedKeys = new Set(row.cycleSelections.map((selection) => selection.cycleStableKey));
      const affected =
        row.timingMode === "OPERATIONAL_CYCLE" &&
        locations.some((location) => {
          if (!location.alternative) return false;
          const before = location.ordinary.periods.filter((period) => selectedKeys.has(period.stableKey));
          const after = location.alternative.periods.filter((period) => selectedKeys.has(period.stableKey));
          return (
            before.length !== after.length ||
            before.some((period) => !after.some((other) => other.id === period.id))
          );
        });
      if (affected)
        result.issues.push("An attached Records requirement needs review with its responsible Department.");
      return [];
    }
    const attachment = { ...row, catalogDefinition: { ...row.catalogDefinition, fields: [] } };
    const derive = (alternative: boolean) =>
      resolveLogRequirementsForAttachment({
        attachment,
        operationalDateKey: serviceDate,
        facilityTimezone: scope.timezone,
        now,
        publishedCycles: periodsForRecords(locations, alternative),
        existingRecords: [],
      });
    const ordinary = derive(false);
    const proposed = derive(true);
    // A unit-, Department- or facility-wide slot can still exist at a second place.
    // Preserve that obligation while identifying a changed service window at the first.
    const changedLocations = new Map<string, string[]>();
    for (const location of locations.filter((item) => item.alternative !== null)) {
      const next = new Map(periodsForRecords([location], true).map((period) => [period.stableKey, period]));
      for (const period of periodsForRecords([location], false)) {
        const alternative = next.get(period.stableKey);
        if (
          alternative?.startsAt.getTime() === period.startsAt.getTime() &&
          alternative.endsAt.getTime() === period.endsAt.getTime()
        )
          continue;
        const labels = changedLocations.get(period.stableKey) ?? [];
        labels.push(location.place.label);
        changedLocations.set(period.stableKey, labels);
      }
    }
    const currentKeys = new Set(ordinary.map((slot) => slot.requirementKey));
    const proposedKeys = new Set(
      proposed.filter((slot) => slot.productState !== "NEEDS_SETUP").map((slot) => slot.requirementKey),
    );
    const place =
      row.targetKind === "DEPARTMENT"
        ? scope.departmentName
        : row.targetKind === "FACILITY"
          ? "Facility"
          : (locations.find(
              (item) =>
                item.place.kind === "UNIT" &&
                item.place.id === (row.asset?.unitId ?? row.unitId) &&
                !(row.asset?.spaceId ?? row.spaceId),
            )?.place.label ??
            locations[0]?.place.label ??
            scope.departmentName);
    return [
      ...ordinary,
      ...proposed.filter(
        (slot) => !currentKeys.has(slot.requirementKey) && slot.productState !== "NEEDS_SETUP",
      ),
    ].map((slot) => ({
      key: slot.requirementKey,
      label: slot.catalogName,
      place,
      version: row.catalogVersion,
      window: [slot.windowStartLocal, slot.windowEndLocal].filter(Boolean).join("–"),
      cycle: slot.cycleLabel,
      setup: slot.productState === "NEEDS_SETUP",
      lost: !proposedKeys.has(slot.requirementKey),
      added: !currentKeys.has(slot.requirementKey),
      changedLocations: slot.cycleStableKey ? (changedLocations.get(slot.cycleStableKey) ?? []) : [],
    }));
  });
  const keys = slots.map((slot) => slot.key);
  if (!keys.length) return;
  const [evidence, waivers] = await Promise.all([
    tx.operationalEvidenceRecord.findMany({
      where: {
        facilityId,
        departmentId,
        operationalDate: day,
        followsRecordId: null,
        OR: [{ requirementKey: { in: keys } }, { logRequirementKey: { in: keys } }],
      },
      select: {
        requirementKey: true,
        logRequirementKey: true,
        operatorPeriodId: true,
        actingPartnerOrganizationId: true,
        recordedAt: true,
      },
    }),
    tx.operationalRecordWaiver.findMany({
      where: { facilityId, departmentId, operationalDate: day, requirementKey: { in: keys } },
      select: { requirementKey: true, recordedAt: true },
    }),
  ]);
  const submitted = new Set(
    evidence
      .filter((record) => {
        if (
          record.actingPartnerOrganizationId &&
          record.actingPartnerOrganizationId !== session.partnerOrganizationId
        )
          return false;
        if (record.operatorPeriodId !== null)
          return record.operatorPeriodId === scope.operatorPeriodId && record.recordedAt <= scope.asOf;
        return (
          scope.operatingModel === "FACILITY_OPERATED" &&
          recordCreatedByPreviewOperator(scope, record.recordedAt)
        );
      })
      .flatMap((record) => [record.requirementKey, record.logRequirementKey]),
  );
  const waived = new Set(
    waivers
      .filter((row) => recordCreatedByPreviewOperator(scope, row.recordedAt))
      .map((row) => row.requirementKey),
  );
  for (const slot of slots) {
    const reason = slot.setup
      ? "Records timing needs setup."
      : slot.lost
        ? "The alternative removes or moves this required slot."
        : slot.added
          ? "The alternative introduces a different Records slot."
          : slot.changedLocations.length
            ? `The required slot continues at its broader target. Review its changed service window at ${slot.changedLocations.join(", ")}.`
            : "The required slot continues.";
    const established = submitted.has(slot.key)
      ? "Submitted evidence stays with the original slot."
      : waived.has(slot.key)
        ? "The existing waiver stays with the original slot."
        : "";
    const review = slot.setup || slot.lost || slot.added || slot.changedLocations.length > 0;
    const detail = [`Record v${slot.version}.`, slot.cycle, slot.window, reason, established]
      .filter(Boolean)
      .join(" ");
    result.items.push({
      label: slot.label,
      place: slot.place,
      detail,
      state: review ? "review" : established ? "established" : "continues",
    });
    if (review)
      result.issues.push(`${slot.label} at ${slot.place}: ${reason} Review with the Records owner.`);
  }
}

export async function loadPreviewContinuity(
  tx: Prisma.TransactionClient,
  session: PreviewSession,
  scope: PreviewAccess,
  comparison: PreviewComparison,
  now: Date,
): Promise<Continuity> {
  const result: Continuity = { items: [], issues: [] };
  await inspectRecords(tx, session, scope, comparison, now, result);
  const board = await tx.operationalAssignmentPlan.findUnique({
    where: {
      facilityId_departmentId_serviceDate: {
        facilityId: scope.facilityId,
        departmentId: scope.departmentId,
        serviceDate: facilityLocalDateToServiceDate(scope.serviceDate),
      },
    },
    select: { id: true, status: true, createdAt: true, confirmedAt: true, closedAt: true, reopenedAt: true },
  });
  if (board && recordCreatedByPreviewOperator(scope, board.createdAt)) {
    const decisionAt =
      board.status === "CLOSED"
        ? board.closedAt
        : board.status === "CONFIRMED"
          ? board.confirmedAt
          : board.reopenedAt;
    let established = decisionAt !== null && recordCreatedByPreviewOperator(scope, decisionAt);
    if (board.status === "DRAFT" && !decisionAt) {
      const placements = await tx.operationalAssignment.findMany({
        where: {
          facilityId: scope.facilityId,
          departmentId: scope.departmentId,
          planId: board.id,
          serviceDate: facilityLocalDateToServiceDate(scope.serviceDate),
        },
        select: { createdAt: true },
      });
      established = placements.some((row) => recordCreatedByPreviewOperator(scope, row.createdAt));
    }
    if (established)
      result.items.push({
        label: "Staffing board",
        place: scope.departmentName,
        state: "established",
        detail: `The ${board.reopenedAt && board.status === "DRAFT" ? "reopened" : board.status.toLowerCase()} board keeps its existing assignments and their basis.`,
      });
  }
  if (
    scope.operatorPeriods.some(
      (period) =>
        period.organizationId !== scope.facilityOrganizationId &&
        period.effectiveFrom <= facilityLocalDateToServiceDate(scope.serviceDate),
    )
  ) {
    // Independent of hidden-row existence, including a previous contract with the same company.
    result.items.push({
      label: "Operator scope",
      place: scope.departmentName,
      state: "review",
      detail:
        "Only Records and staffing decisions attributable to the current operator are shown. The Records owner reviews obligations outside this scope.",
    });
  }
  result.items.push({
    label: "Preventive maintenance",
    place: "Plant Operations",
    state: "continues",
    detail:
      "Maintenance dates and work orders follow their own plans. This Food and Nutrition comparison excludes other Departments’ private schedules.",
  });
  result.issues = [...new Set(result.issues)];
  return result;
}
