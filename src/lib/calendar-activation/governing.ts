import type { Prisma } from "@prisma/client";

import { findPeriodForDate } from "@/lib/department-operators/periods";
import {
  facilityLocalDateToServiceDate,
  formatFacilityLocalDate,
  getFacilityLocalParts,
  getFacilityServiceDate,
  parseFacilityLocalScheduledStartOnDate,
  isValidIanaTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { isStructurallyOvernight, parseLocalTime } from "@/lib/operational-time/local-window";
import { responsibilityWindowsOverlap } from "@/lib/scheduling/operational-assignments/responsibility-window";
import { forecastKeyPointIdentity } from "@/lib/timeline/identity";

export type CalendarDecisionBoard = {
  facilityId: string;
  departmentId: string;
  serviceDateKey: string;
};

export type GoverningPlace = {
  kind: "UNIT" | "SPACE";
  id: string;
  label: string;
  unitId: string | null;
};

export type GoverningPeriod = {
  id: string;
  stableKey: string;
  version: number;
  label: string;
  parentStableKey: string | null;
  startLocal: string | null;
  endLocal: string | null;
  overnight: boolean;
  startsAt: string | null;
  endsAt: string | null;
};

export type GoverningNeed = {
  sourceItemId: string;
  templateId: string;
  templateStableKey: string;
  templateVersion: number;
  roleKey: string;
  roleLabel: string;
  requiredCount: number;
  cycleStableKey: string | null;
  cycleLabel: string | null;
  unitId: string | null;
  spaceId: string | null;
  startsAt: string | null;
  endsAt: string | null;
  startLocal: string | null;
  endLocal: string | null;
};

export type GoverningKeyTime = {
  id: string;
  stableKey: string;
  version: number;
  label: string;
  dueLocal: string;
  spaceId: string | null;
  serviceDate?: string;
  forecastIdentity?: string;
  factKind?: "forecast";
  acceptsCompletion?: false;
};

export type GoverningSide = {
  periods: GoverningPeriod[];
  coverage: GoverningNeed[];
  keyTimes: GoverningKeyTime[];
};

export type GoverningActivation = {
  id: string;
  reviewRequired?: boolean;
  responsibleSpaceIds: string[];
  placeKey: string;
  place: GoverningPlace;
  ordinaryPeriodId: string;
  alternativePeriodId: string;
  ordinaryStableKey: string;
  alternativeStableKey: string;
  timezone: string;
  ordinary: GoverningSide;
  alternative: GoverningSide;
};

type DecisionReader = {
  departmentCalendarDecision: {
    findFirst: (args: {
      where: { facilityId: string; departmentId: string; serviceDate: Date };
      orderBy: { number: "desc" };
    }) => Promise<SavedDecision | null>;
  };
  departmentOperatorRelationship: {
    findMany: (args: {
      where: { departmentId: string; department: { facilityId: string } };
      select: {
        id: true;
        organizationId: true;
        effectiveFrom: true;
        effectiveTo: true;
      };
    }) => Promise<OperatorPeriodRow[]>;
  };
  facility: {
    findUnique: (args: {
      where: { id: string };
      select: { organizationId: true };
    }) => Promise<{ organizationId: string } | null>;
  };
};

type SavedDecision = {
  id: string;
  facilityId: string;
  departmentId: string;
  serviceDate: Date;
  number: number;
  action: string;
  operatorPeriodId: string | null;
  snapshot: Prisma.JsonValue;
};

type OperatorPeriodRow = {
  id: string;
  organizationId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

type SnapshotBasis = {
  placeKey: string;
  place: GoverningPlace;
  responsibleSpaceIds: string[];
  ordinaryPeriodId: string;
  alternativePeriodId: string;
  ordinaryStableKey: string;
  alternativeStableKey: string;
  timezone: string;
  operatorOrganizationId: string;
  ordinary: GoverningSide;
  alternative: GoverningSide;
};

const CURRENT_ACTIONS = new Set(["ACTIVATE", "REVISE", "RETAIN", "REVIEW_REQUIRED"]);

function reject(): never {
  throw new Error("The saved Calendar decision needs review.");
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) reject();
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) reject();
  return value;
}

function asNullableString(value: unknown): string | null {
  if (value === null) return null;
  return asString(value);
}

function asBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") reject();
  return value;
}

function asFiniteNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) reject();
  return value;
}

function asPositiveInteger(value: unknown): number {
  const number = asFiniteNumber(value);
  if (!Number.isSafeInteger(number) || number <= 0) reject();
  return number;
}

/** Stored pins are instants. A process-local time or a normalized invalid date is not a pin. */
function parseInstant(value: unknown): string {
  const raw = asString(value);
  const stamp = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(raw);
  if (!stamp) reject();
  parseBoardDate(stamp[1]);
  const instant = new Date(raw);
  if (!Number.isFinite(instant.getTime())) reject();
  return instant.toISOString();
}

function asClock(value: unknown): string {
  const clock = asString(value);
  if (!parseLocalTime(clock)) reject();
  return clock;
}

function pinnedBound(value: unknown, clock: unknown): string | null {
  if (value === null && clock === null) return null;
  asClock(clock);
  return parseInstant(value);
}

function checkWindow(
  row: GoverningPeriod | GoverningNeed,
  timezone: string,
  day: string,
  nextDay: string,
  linkedPeriod?: GoverningPeriod,
): void {
  const { startsAt, endsAt, startLocal, endLocal } = row;
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) reject();

  function check(pin: string | null, clock: string | null, date: string) {
    if (pin === null) return;
    const parts = getFacilityLocalParts(new Date(pin), timezone);
    const wall = parseLocalTime(clock);
    if (!wall || formatFacilityLocalDate(parts) !== date) reject();
    if (parts.hour === wall.hours && parts.minute === wall.minutes) return;
    // A spring gap can map to another wall time. Accept only the owner's mapping.
    // Either explicit instant in a repeated hour already matched the wall clock.
    const mapped = parseFacilityLocalScheduledStartOnDate(clock, date, timezone);
    if (mapped?.toISOString() !== pin) reject();
  }

  check(startsAt, startLocal, day);
  if ("overnight" in row) {
    if (!startLocal || !endLocal || (isStructurallyOvernight(startLocal, endLocal, false) && !row.overnight)) reject();
    check(endsAt, endLocal, row.overnight ? nextDay : day);
  } else if (endsAt) {
    // Only a need inheriting both pins can carry a lengthened Cycle's explicit next-day flag.
    const inherited = linkedPeriod && linkedPeriod.startsAt === startsAt && linkedPeriod.endsAt === endsAt;
    const overnight = inherited
      ? linkedPeriod.overnight
      : startLocal && endLocal && isStructurallyOvernight(startLocal, endLocal, false);
    check(endsAt, endLocal, overnight ? nextDay : day);
  }
}

function parsePlace(value: unknown): GoverningPlace {
  const place = asRecord(value);
  const kind = place.kind;
  if (kind !== "UNIT" && kind !== "SPACE") reject();
  return {
    kind,
    id: asString(place.id),
    label: asString(place.label),
    unitId: asNullableString(place.unitId),
  };
}

function parsePeriod(value: unknown): GoverningPeriod {
  const period = asRecord(value);
  return {
    id: asString(period.id),
    stableKey: asString(period.stableKey),
    version: asPositiveInteger(period.version),
    label: asString(period.label),
    parentStableKey: period.parentStableKey === null ? null : asString(period.parentStableKey),
    startLocal: asClock(period.startLocal),
    endLocal: asClock(period.endLocal),
    overnight: asBoolean(period.overnight),
    startsAt: parseInstant(period.startsAt),
    endsAt: parseInstant(period.endsAt),
  };
}

function parseNeed(value: unknown): GoverningNeed {
  const need = asRecord(value);
  return {
    sourceItemId: asString(need.sourceItemId),
    templateId: asString(need.templateId),
    templateStableKey: asString(need.templateStableKey),
    templateVersion: asPositiveInteger(need.templateVersion),
    roleKey: asString(need.roleKey),
    roleLabel: asString(need.roleLabel),
    requiredCount: asPositiveInteger(need.requiredCount),
    cycleStableKey: asNullableString(need.cycleStableKey),
    cycleLabel: asNullableString(need.cycleLabel),
    unitId: asNullableString(need.unitId),
    spaceId: asNullableString(need.spaceId),
    startsAt: pinnedBound(need.startsAt, need.startLocal),
    endsAt: pinnedBound(need.endsAt, need.endLocal),
    startLocal: asNullableString(need.startLocal),
    endLocal: asNullableString(need.endLocal),
  };
}

function parseKeyTime(value: unknown): GoverningKeyTime {
  const point = asRecord(value);
  const parsed: GoverningKeyTime = {
    id: asString(point.id),
    stableKey: asString(point.stableKey),
    version: asPositiveInteger(point.version),
    label: asString(point.label),
    dueLocal: asClock(point.dueLocal),
    spaceId: asNullableString(point.spaceId),
  };
  const fields = ["forecastIdentity", "serviceDate", "factKind", "acceptsCompletion"];
  if (fields.some((key) => key in point)) {
    parsed.forecastIdentity = asString(point.forecastIdentity);
    parsed.serviceDate = asString(point.serviceDate);
    if (point.factKind !== "forecast" || point.acceptsCompletion !== false) reject();
    parsed.factKind = "forecast";
    parsed.acceptsCompletion = false;
  }
  return parsed;
}

function parseSide(value: unknown): GoverningSide {
  const side = asRecord(value);
  if (!Array.isArray(side.periods) || !Array.isArray(side.coverage) || !Array.isArray(side.keyTimes)) {
    reject();
  }
  return {
    periods: side.periods.map(parsePeriod),
    coverage: side.coverage.map(parseNeed),
    keyTimes: side.keyTimes.map(parseKeyTime),
  };
}

function sameRows(before: readonly unknown[], after: readonly unknown[]): void {
  // Only compare the allow-listed projections. Row order and private metadata are immaterial.
  const rows = (list: readonly unknown[]) => list.map((r) => JSON.stringify(r)).sort();
  const a = rows(before);
  const b = rows(after);
  if (a.length !== b.length || a.some((v, i) => v !== b[i])) reject();
}

function checkReplacement(snapshot: SnapshotBasis, day: string): void {
  const {
    place, timezone, ordinary, alternative, ordinaryPeriodId, alternativePeriodId,
    ordinaryStableKey, alternativeStableKey,
  } = snapshot;
  if (ordinaryPeriodId === alternativePeriodId || ordinaryStableKey === alternativeStableKey) reject();
  const next = parseBoardDate(day);
  next.setUTCDate(next.getUTCDate() + 1);
  const nextDay = toServiceDateKey(next);

  function unchanged(side: GoverningSide, id: string, key: string) {
    const periods = new Map(side.periods.map(p => [p.stableKey, p]));
    if (periods.size !== side.periods.length || new Set(side.periods.map(p => p.id)).size !== periods.size) reject();
    const selected = periods.get(key);
    if (!selected || selected.id !== id || selected.parentStableKey !== null) reject();
    for (const period of side.periods) {
      if (period.parentStableKey === ordinaryStableKey || period.parentStableKey === alternativeStableKey) reject();
      checkWindow(period, timezone, day, nextDay);
    }

    const slots = new Set<string>();
    for (const need of side.coverage) {
      const { unitId, spaceId, cycleStableKey } = need;
      if (spaceId !== null) {
        // Keep an explicit Space narrow even if an older row also names its parent.
        if (place.kind === "UNIT") {
          if (unitId !== place.id || !snapshot.responsibleSpaceIds.includes(spaceId)) reject();
        } else if (spaceId !== place.id || (unitId !== null && unitId !== place.unitId)) reject();
      } else {
        if (!unitId || unitId !== place.unitId) reject();
        if (place.kind === "SPACE" && cycleStableKey === key) reject();
      }
      const slot = JSON.stringify([need.templateId, need.roleKey, cycleStableKey, spaceId ? null : unitId, spaceId]);
      if (slots.has(slot)) reject();
      slots.add(slot);
      const cycle = cycleStableKey === null ? undefined : periods.get(cycleStableKey);
      checkWindow(need, timezone, day, nextDay, cycle);
      if (cycleStableKey !== null) {
        if (!cycle || !cycle.startsAt || !cycle.endsAt || (!need.startsAt && !need.endsAt)) reject();
        if (need.startsAt && need.endsAt && !responsibilityWindowsOverlap(
          new Date(need.startsAt), new Date(need.endsAt), new Date(cycle.startsAt), new Date(cycle.endsAt),
        )) reject();
      }
    }

    for (const point of side.keyTimes) {
      if (place.kind !== "SPACE" || point.spaceId !== place.id) reject();
      if (point.forecastIdentity === undefined) continue;
      const identity = forecastKeyPointIdentity({
        serviceDate: day, cycleId: point.id, version: point.version,
        spaceId: point.spaceId, dueLocal: point.dueLocal,
      });
      if (point.serviceDate !== day || point.forecastIdentity !== identity) reject();
    }
    return {
      periods: side.periods.filter(p => p.id !== id),
      coverage: side.coverage.filter(n => n.cycleStableKey !== key),
    };
  }

  const before = unchanged(ordinary, ordinaryPeriodId, ordinaryStableKey);
  const after = unchanged(alternative, alternativePeriodId, alternativeStableKey);
  sameRows(before.periods, after.periods);
  sameRows(before.coverage, after.coverage);
  sameRows(ordinary.keyTimes, alternative.keyTimes);
}

function parseSnapshot(value: Prisma.JsonValue, day: string): SnapshotBasis {
  const snapshot = asRecord(value);
  const place = parsePlace(snapshot.place);
  const placeKey = asString(snapshot.placeKey);
  if (placeKey !== `${place.kind}:${place.id}`) reject();
  if (!Array.isArray(snapshot.responsibleSpaceIds)) {
    reject();
  }
  const responsibleSpaceIds = snapshot.responsibleSpaceIds.map(asString);
  if (new Set(responsibleSpaceIds).size !== responsibleSpaceIds.length) reject();
  if (place.kind === "SPACE") {
    if (responsibleSpaceIds.length !== 1 || responsibleSpaceIds[0] !== place.id) reject();
  } else if (place.unitId !== place.id) {
    reject();
  }
  const timezone = asString(snapshot.timezone);
  if (!isValidIanaTimezone(timezone)) reject();
  const ordinary = parseSide(snapshot.ordinary);
  const alternative = parseSide(snapshot.alternative);
  const ordinaryPeriodId = asString(snapshot.ordinaryPeriodId);
  const alternativePeriodId = asString(snapshot.alternativePeriodId);
  const ordinaryStableKey = asString(snapshot.ordinaryStableKey);
  const alternativeStableKey = asString(snapshot.alternativeStableKey);
  const basis = {
    placeKey,
    place,
    responsibleSpaceIds,
    ordinaryPeriodId,
    alternativePeriodId,
    ordinaryStableKey,
    alternativeStableKey,
    timezone,
    operatorOrganizationId: asString(snapshot.operatorOrganizationId),
    ordinary,
    alternative,
  };
  checkReplacement(basis, day);
  return basis;
}

function parseBoardDate(serviceDateKey: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDateKey)) reject();
  const serviceDate = facilityLocalDateToServiceDate(serviceDateKey);
  if (toServiceDateKey(serviceDate) !== serviceDateKey) reject();
  return serviceDate;
}

function vendorHistoryExists(
  periods: readonly OperatorPeriodRow[],
  facilityOrganizationId: string,
  serviceDate: Date,
): boolean {
  const serviceKey = toServiceDateKey(serviceDate);
  return periods.some(
    (period) =>
      period.organizationId !== facilityOrganizationId &&
      toServiceDateKey(period.effectiveFrom) <= serviceKey,
  );
}

async function assertOperatorScope(
  tx: DecisionReader,
  board: CalendarDecisionBoard,
  row: SavedDecision,
  snapshot: SnapshotBasis,
  serviceDate: Date,
): Promise<void> {
  const facility = await tx.facility.findUnique({
    where: { id: board.facilityId },
    select: { organizationId: true },
  });
  if (!facility?.organizationId) reject();
  const periods = await tx.departmentOperatorRelationship.findMany({
    where: {
      departmentId: board.departmentId,
      department: { facilityId: board.facilityId },
    },
    select: { id: true, organizationId: true, effectiveFrom: true, effectiveTo: true },
  });
  let current: OperatorPeriodRow | null;
  try {
    current = findPeriodForDate(periods, serviceDate);
  } catch {
    reject();
  }
  if ((current?.id ?? null) !== row.operatorPeriodId) reject();
  if (row.operatorPeriodId) {
    if (!current || current.organizationId !== snapshot.operatorOrganizationId) reject();
    return;
  }
  if (current) reject();
  if (snapshot.operatorOrganizationId !== facility.organizationId) reject();
  if (vendorHistoryExists(periods, facility.organizationId, serviceDate)) reject();
}

function projectActivation(
  row: SavedDecision,
  snapshot: SnapshotBasis,
  now: Date,
): GoverningActivation {
  const today = getFacilityServiceDate(snapshot.timezone, now);
  return {
    id: row.id,
    reviewRequired:
      row.action === "REVIEW_REQUIRED" && row.serviceDate.getTime() > today.getTime(),
    responsibleSpaceIds: [...snapshot.responsibleSpaceIds],
    placeKey: snapshot.placeKey,
    place: snapshot.place,
    ordinaryPeriodId: snapshot.ordinaryPeriodId,
    alternativePeriodId: snapshot.alternativePeriodId,
    ordinaryStableKey: snapshot.ordinaryStableKey,
    alternativeStableKey: snapshot.alternativeStableKey,
    timezone: snapshot.timezone,
    ordinary: snapshot.ordinary,
    alternative: snapshot.alternative,
  };
}

/** Internal dated reader. Callers supply an already trusted facility, Department and date. */
export async function loadGoverningActivations(
  tx: DecisionReader,
  board: CalendarDecisionBoard,
  now = new Date(),
): Promise<GoverningActivation[]> {
  if (!board.facilityId || !board.departmentId) reject();
  const serviceDate = parseBoardDate(board.serviceDateKey);
  const row = await tx.departmentCalendarDecision.findFirst({
    where: {
      facilityId: board.facilityId,
      departmentId: board.departmentId,
      serviceDate,
    },
    orderBy: { number: "desc" },
  });
  if (!row || row.action === "WITHDRAW") return [];
  if (!CURRENT_ACTIONS.has(row.action)) reject();
  if (
    row.facilityId !== board.facilityId ||
    row.departmentId !== board.departmentId ||
    toServiceDateKey(row.serviceDate) !== board.serviceDateKey
  ) {
    reject();
  }
  const snapshot = parseSnapshot(row.snapshot, board.serviceDateKey);
  await assertOperatorScope(tx, board, row, snapshot, serviceDate);
  return [projectActivation(row, snapshot, now)];
}
