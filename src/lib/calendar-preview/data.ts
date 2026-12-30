import type { Prisma } from "@prisma/client";

import { CANONICAL_CYCLE_LOCATION_MODES } from "@/lib/operational-cycles/effective-cycle-spaces";
import { mapCycleRow } from "@/lib/operational-cycles/load-published-cycles";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time";
import { isCoverageTemplateEffectiveOnDate } from "@/lib/scheduling/coverage-expectations/publication";
import {
  coverageLineageBelongsToPreview,
  recordCreatedByPreviewOperator,
  type PreviewAccess,
} from "./authority";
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

function dateHasOperatorBoundary(scope: PreviewAccess, day: Date): boolean {
  return (
    scope.operatingModel === "CONTRACTED" ||
    scope.operatorPeriods.some(
      (period) => period.organizationId !== scope.facilityOrganizationId && period.effectiveFrom <= day,
    )
  );
}

type CycleMetadata = {
  id: string;
  stableKey: string;
  version: number;
  operatorPeriodId: string | null;
  createdAt: Date;
  publishedAt: Date | null;
  status: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

function lineageEligibleIds(
  metadata: CycleMetadata[],
  scope: PreviewAccess,
  day: Date,
): string[] {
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
  return eligibleIds;
}

function cycleEffectiveOn(row: { effectiveFrom: Date; effectiveTo: Date | null; status: string }, day: Date): boolean {
  if (row.effectiveFrom > day) return false;
  if (row.effectiveTo && row.effectiveTo < day) return false;
  return row.status === "PUBLISHED" || (row.status === "RETIRED" && row.effectiveTo !== null);
}

/** One overlapping rhythm read. Each authorized date keeps its own lineage and window. */
export async function loadAuthorizedCalendarRhythmForDates(
  db: Prisma.TransactionClient,
  scope: PreviewAccess,
  dateKeys: readonly string[],
) {
  const dates = dateKeys.map((dateKey) => ({ dateKey, day: facilityLocalDateToServiceDate(dateKey) }));
  const byDate = new Map<string, ReturnType<typeof mapCycleRow>[]>();
  if (!dates.length) return byDate;
  const first = dates.reduce((min, row) => (row.day < min ? row.day : min), dates[0]!.day);
  const last = dates.reduce((max, row) => (row.day > max ? row.day : max), dates[0]!.day);
  const anyBoundary = dates.some((row) => dateHasOperatorBoundary(scope, row.day));
  const { facilityId, departmentId } = scope;
  let metadata: CycleMetadata[] | null = null;
  if (anyBoundary) {
    metadata = await db.departmentOperationalCycle.findMany({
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
  }
  const allowedByDate = new Map<string, Set<string>>();
  const unionIds = new Set<string>();
  const stampDays: Date[] = [];
  for (const { dateKey, day } of dates) {
    if (metadata && dateHasOperatorBoundary(scope, day)) {
      const ids = new Set(lineageEligibleIds(metadata, scope, day));
      allowedByDate.set(dateKey, ids);
      for (const id of ids) unionIds.add(id);
    } else {
      stampDays.push(day);
    }
  }

  // A successor can carry the current stamp but copy a prior operator's configuration.
  // Only verified IDs may open those details, even when the eligible union is empty.
  const permitted: Prisma.DepartmentOperationalCycleWhereInput[] = [];
  if (unionIds.size) permitted.push({ id: { in: [...unionIds] } });
  if (stampDays.length) {
    const stamps: Prisma.DepartmentOperationalCycleWhereInput[] = [];
    if (scope.operatorPeriodId) stamps.push({ operatorPeriodId: scope.operatorPeriodId });
    if (scope.operatingModel === "FACILITY_OPERATED") stamps.push({ operatorPeriodId: null });
    // The selected date is read separately. Do not fetch rows effective only in a gap.
    if (stamps.length) permitted.push({
      AND: [
        { OR: stamps },
        { OR: stampDays.map((day) => ({
          effectiveFrom: { lte: day },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }],
        })) },
      ],
    });
  }
  if (!permitted.length) {
    for (const { dateKey } of dates) byDate.set(dateKey, []);
    return byDate;
  }
  const rows = await db.departmentOperationalCycle.findMany({
    where: {
      facilityId,
      departmentId,
      locationMode: { in: [...CANONICAL_CYCLE_LOCATION_MODES] },
      effectiveFrom: { lte: last },
      AND: [
        { OR: [{ effectiveTo: null }, { effectiveTo: { gte: first } }] },
        { OR: [{ status: "PUBLISHED" }, { status: "RETIRED", effectiveTo: { not: null } }] },
      ],
      OR: permitted,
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
  for (const { dateKey, day } of dates) {
    const allowed = allowedByDate.get(dateKey);
    const stampsForDate = new Set<string | null>(scope.operatorPeriodId ? [scope.operatorPeriodId] : []);
    if (
      scope.operatingModel === "FACILITY_OPERATED" &&
      !scope.operatorPeriods.some(
        (period) => period.organizationId !== scope.facilityOrganizationId && period.effectiveFrom <= day,
      )
    ) {
      stampsForDate.add(null);
    }
    byDate.set(
      dateKey,
      rows
        .filter((row) => cycleEffectiveOn(row, day))
        .filter((row) => (allowed ? allowed.has(row.id) : stampsForDate.has(row.operatorPeriodId)))
        .map(mapCycleRow),
    );
  }
  return byDate;
}

function readCoverageHistory(db: Prisma.TransactionClient, scope: PreviewAccess) {
  const { facilityId, departmentId } = scope;
  // Coverage has no operator stamp. Verify creation/publication and predecessor provenance
  // before reading any source label, role, location, headcount or time window.
  return db.operationalAssignmentTemplate.findMany({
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
  });
}

type CoverageHistory = Awaited<ReturnType<typeof readCoverageHistory>>;

function requireCoverageReview(): never {
  throw new Error("Calendar Coverage needs review.");
}

function validBound(value: Date | null): boolean {
  return value === null || (value instanceof Date && Number.isFinite(value.getTime()));
}

async function readScopedCoverage(
  db: Prisma.TransactionClient,
  scope: PreviewAccess,
  history: CoverageHistory,
  hasOperatorBoundary: boolean,
  purpose: "comparison" | "forecast",
) {
  const { facilityId, departmentId, serviceDate } = scope;
  const forecast = purpose === "forecast";
  if (forecast) {
    // Keep every predecessor for lineage, including superseded same-day versions.
    const ids = new Set<string>();
    for (const row of history) {
      if (
        !row.id.trim() || !row.stableKey.trim() || ids.has(row.id) ||
        !Number.isSafeInteger(row.version) || row.version < 1 ||
        typeof row.isActive !== "boolean" ||
        !["PUBLISHED", "DRAFT", "RETIRED"].includes(row.status) ||
        !validBound(row.effectiveFrom) || !validBound(row.effectiveTo)
      ) requireCoverageReview();
      ids.add(row.id);
    }
  }
  const visible = new Map<string, CoverageHistory[number]>();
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
    if (forecast) {
      for (const candidate of effective) {
        const prefix = lineage.filter((row) => row.version <= candidate.version);
        if (owned.includes(candidate)) {
          // A publication timestamp cannot turn an unissued draft into a predecessor.
          if (prefix.some((row) => row.status === "DRAFT")) requireCoverageReview();
          continue;
        }
        // A handover can hide another operator's work, including copied successors.
        // It cannot excuse a broken chain whose known creations are all ours.
        if (
          hasOperatorBoundary &&
          prefix.every((row) => recordCreatedByPreviewOperator(scope, row.createdAt))
        ) requireCoverageReview();
      }
    }
    if (!hasOperatorBoundary && effective.length !== owned.length) {
      sourceIssues.add("Coverage publication evidence is incomplete for this operator.");
    }
    if (owned.length > 1) {
      sourceIssues.add("Coverage cannot establish a unique published version for this date and operator.");
      continue;
    }
    if (owned[0]) visible.set(owned[0].id, owned[0]);
  }
  if (forecast && sourceIssues.size) requireCoverageReview();
  const visibleIds = [...visible.keys()];
  const roomIds = scope.places.filter((place) => place.kind === "SPACE").map((place) => place.id);
  const unitIds = [
    ...new Set(
      scope.places
        .map((place) => (place.kind === "UNIT" ? place.id : place.unitId))
        .filter((id): id is string => !!id),
    ),
  ];
  const itemWhere = {
    OR: [{ spaceId: { in: roomIds } }, { unitId: { in: unitIds }, spaceId: null }],
  };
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
          // Count only the same authorized items. No cross-scope totals.
          ...(forecast ? { _count: { select: { items: { where: itemWhere } } } } : {}),
          items: {
            where: itemWhere,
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

  if (forecast) {
    // Match the exact set, even for an independent template with no saved pin.
    const rooms = new Set(roomIds);
    const units = new Set(unitIds);
    const pending = new Map(visible);
    for (const template of templates) {
      const selected = pending.get(template.id);
      if (
        !selected || selected.stableKey !== template.stableKey ||
        selected.version !== template.version || selected.status !== template.status ||
        selected.isActive !== template.isActive ||
        !validBound(template.effectiveFrom) || !validBound(template.effectiveTo) ||
        selected.effectiveFrom?.getTime() !== template.effectiveFrom?.getTime() ||
        selected.effectiveTo?.getTime() !== template.effectiveTo?.getTime()
      ) requireCoverageReview();
      if (template._count?.items !== template.items.length) requireCoverageReview();
      pending.delete(template.id);
      for (const item of template.items) {
        if (item.spaceId !== null) {
          if (!rooms.has(item.spaceId)) requireCoverageReview();
        } else if (!item.unitId || !units.has(item.unitId)) {
          requireCoverageReview();
        }
      }
    }
    if (pending.size) requireCoverageReview();
  }
  return { templates, sourceIssues, notices };
}

/** Internal source read. The manager loader obtains scope in this same transaction. */
export async function loadAuthorizedCalendarCoverage(db: Prisma.TransactionClient, scope: PreviewAccess) {
  const { hasOperatorBoundary } = rhythmContext(scope);
  const history = await readCoverageHistory(db, scope);
  const { templates } = await readScopedCoverage(db, scope, history, hasOperatorBoundary, "forecast");
  return templates;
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
    readCoverageHistory(db, scope),
  ]);
  const { templates, sourceIssues, notices } = await readScopedCoverage(
    db, scope, history, hasOperatorBoundary, "comparison",
  );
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
