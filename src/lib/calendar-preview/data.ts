import type { Prisma } from "@prisma/client";

import { CANONICAL_CYCLE_LOCATION_MODES } from "@/lib/operational-cycles/effective-cycle-spaces";
import { mapCycleRow } from "@/lib/operational-cycles/load-published-cycles";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time";
import { isCoverageTemplateEffectiveOnDate } from "@/lib/scheduling/coverage-expectations/publication";
import { coverageLineageBelongsToPreview, type PreviewAccess } from "./authority";
import { comparePublishedConfiguration, type PreviewSelection } from "./comparison";

function byStableKey<T extends { stableKey: string }>(versions: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const version of versions) {
    const group = groups.get(version.stableKey) ?? [];
    group.push(version);
    groups.set(version.stableKey, group);
  }
  return [...groups.values()];
}

async function readRhythm(
  db: Prisma.TransactionClient,
  scope: PreviewAccess,
  day: Date,
  hasOperatorBoundary: boolean,
) {
  const { facilityId, departmentId } = scope;
  let periodWhere: Prisma.DepartmentOperationalCycleWhereInput;
  if (hasOperatorBoundary) {
    // A successor may copy a prior operator’s version and receive the new stamp. Establish
    // authorship of its full version lineage before reading configuration or its room list.
    const metadata = await db.departmentOperationalCycle.findMany({
      where: { facilityId, departmentId },
      select: {
        id: true,
        stableKey: true,
        version: true,
        operatorPeriodId: true,
        createdAt: true,
        publishedAt: true,
        status: true,
        effectiveFrom: true,
        effectiveTo: true,
      },
      orderBy: [{ stableKey: "asc" }, { version: "asc" }],
    });
    const eligibleIds: string[] = [];
    for (const lineage of byStableKey(metadata)) {
      for (const row of lineage) {
        if (row.status === "DRAFT" || row.effectiveFrom > day || (row.effectiveTo && row.effectiveTo < day))
          continue;
        const ancestors = lineage.filter((source) => source.version <= row.version);
        const stampsMatch = ancestors.every(
          (source) =>
            source.operatorPeriodId === scope.operatorPeriodId ||
            (source.operatorPeriodId === null && scope.operatingModel === "FACILITY_OPERATED"),
        );
        if (stampsMatch && coverageLineageBelongsToPreview(scope, ancestors, row.version))
          eligibleIds.push(row.id);
      }
    }
    periodWhere = { id: { in: eligibleIds } };
  } else {
    const ids = scope.rhythmPeriodIds.filter((id): id is string => id !== null);
    const stamps: Prisma.DepartmentOperationalCycleWhereInput[] = [{ operatorPeriodId: { in: ids } }];
    if (scope.rhythmPeriodIds.includes(null)) stamps.push({ operatorPeriodId: null });
    periodWhere = { OR: stamps };
  }
  return db.departmentOperationalCycle.findMany({
    where: {
      facilityId,
      departmentId,
      locationMode: { in: [...CANONICAL_CYCLE_LOCATION_MODES] },
      effectiveFrom: { lte: day },
      AND: [
        { OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }] },
        { OR: [{ status: "PUBLISHED" }, { status: "RETIRED", effectiveTo: { not: null } }] },
        periodWhere,
      ],
    },
    include: {
      locations: { select: { unitId: true, spaceId: true } },
      milestoneTimes: { select: { unitId: true, milestone: true, configuredTime: true } },
      keyTimeGroups: {
        orderBy: [{ displaySequence: "asc" }, { id: "asc" }],
        select: {
          id: true,
          dueLocal: true,
          displaySequence: true,
          rooms: { select: { spaceId: true }, orderBy: { spaceId: "asc" } },
        },
      },
    },
    orderBy: [{ displaySequence: "asc" }, { stableKey: "asc" }, { version: "asc" }, { id: "asc" }],
  });
}

function rhythmContext(scope: PreviewAccess) {
  const day = facilityLocalDateToServiceDate(scope.serviceDate);
  const hasOperatorBoundary =
    scope.operatingModel === "CONTRACTED" ||
    scope.operatorPeriods.some(
      (period) => period.organizationId !== scope.facilityOrganizationId && period.effectiveFrom <= day,
    );
  return { day, hasOperatorBoundary };
}

/** Full authorized definitions before weekday filtering. The caller obtains
 * fresh PreviewAccess in this same read-only transaction. */
export async function loadAuthorizedCalendarRhythm(db: Prisma.TransactionClient, scope: PreviewAccess) {
  const { day, hasOperatorBoundary } = rhythmContext(scope);
  const rows = await readRhythm(db, scope, day, hasOperatorBoundary);
  return rows.map(mapCycleRow);
}

/** All calls use the same authorized transaction and service date as the facility's published occurrence. */
export async function loadPreviewComparison(
  db: Prisma.TransactionClient,
  scope: PreviewAccess,
  selection: PreviewSelection | null = null,
) {
  const { facilityId, departmentId, serviceDate } = scope;
  const { day, hasOperatorBoundary } = rhythmContext(scope);
  const [rhythm, history] = await Promise.all([
    readRhythm(db, scope, day, hasOperatorBoundary),
    // Coverage has no operator stamp. Verify creation/publication and predecessor provenance
    // before reading any source label, role, location, headcount or time window.
    db.operationalAssignmentTemplate.findMany({
      where: { facilityId, departmentId },
      select: {
        id: true,
        stableKey: true,
        version: true,
        status: true,
        isActive: true,
        effectiveFrom: true,
        effectiveTo: true,
        createdAt: true,
        publishedAt: true,
      },
      orderBy: [{ stableKey: "asc" }, { version: "asc" }],
    }),
  ]);

  const visibleIds: string[] = [];
  const sourceIssues = new Set<string>();
  const notices = hasOperatorBoundary
    ? [
        "This comparison includes only configuration attributable to the governing operator. Other operators’ requirements remain outside this preview.",
      ]
    : [];
  for (const lineage of byStableKey(history)) {
    const effective = lineage.filter((version) => isCoverageTemplateEffectiveOnDate(version, serviceDate));
    const owned = effective.filter((version) =>
      coverageLineageBelongsToPreview(scope, lineage, version.version),
    );
    if (!hasOperatorBoundary && effective.length !== owned.length) {
      sourceIssues.add("Coverage publication evidence is incomplete for this operator.");
    }
    if (owned.length > 1) {
      sourceIssues.add("Coverage cannot establish a unique published version for this date and operator.");
      continue;
    }
    if (owned[0]) visibleIds.push(owned[0].id);
  }
  const roomIds = scope.places.filter((place) => place.kind === "SPACE").map((place) => place.id);
  const unitIds = [
    ...new Set(
      scope.places
        .map((place) => (place.kind === "UNIT" ? place.id : place.unitId))
        .filter((id): id is string => !!id),
    ),
  ];
  const templates = visibleIds.length
    ? await db.operationalAssignmentTemplate.findMany({
        where: { id: { in: visibleIds }, facilityId, departmentId, status: "PUBLISHED", isActive: true },
        select: {
          id: true,
          stableKey: true,
          version: true,
          status: true,
          isActive: true,
          effectiveFrom: true,
          effectiveTo: true,
          items: {
            where: { OR: [{ spaceId: { in: roomIds } }, { unitId: { in: unitIds }, spaceId: null }] },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              id: true,
              roleKey: true,
              roleLabel: true,
              requiredCount: true,
              unitId: true,
              spaceId: true,
              applicableOperationalCycleStableKeys: true,
              startsAtLocal: true,
              endsAtLocal: true,
            },
          },
        },
        orderBy: [{ stableKey: "asc" }, { version: "asc" }],
      })
    : [];
  return comparePublishedConfiguration(
    {
      facilityId,
      departmentId,
      serviceDate,
      timezone: scope.timezone,
      places: scope.places,
      observances: scope.observances,
      cycles: rhythm.map(mapCycleRow),
      templates,
      sourceIssues: [...sourceIssues],
      notices,
    },
    selection,
  );
}
