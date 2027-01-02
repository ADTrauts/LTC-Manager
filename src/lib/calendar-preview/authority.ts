import type { Prisma } from "@prisma/client";
import { cache } from "react";

import type { ActiveDepartmentNavResolution } from "@/lib/active-department-context";
import type { FacilitySession, PartnerFacilitySession } from "@/lib/auth";
import { isFacilityScopedSession, isPartnerFacilitySession } from "@/lib/auth";
import { isActiveDepartmentMember } from "@/lib/department-authority/heads";
import { partnerMaySetUpDepartment } from "@/lib/department-authority/partner-setup";
import { resolveDepartmentAccess } from "@/lib/department-authority/resolve";
import { isActionableDepartmentUnit } from "@/lib/department-administration/department-locations";
import { applyCalendarLocationLabels } from "./calendar-location-labels";
import { managerCalendarEnabled } from "./manager-calendar-access";
import { isDepartmentOperationalCyclesEnabled } from "@/lib/department-operations";
import { findPeriodForDate, periodsOverlap } from "@/lib/department-operators/periods";
import {
  loadFacilityDepartmentAccessContext,
  isDepartmentRowCustomerOperable,
} from "@/lib/department-products/load-facility-catalog";
import {
  getDepartmentProduct,
  matchDepartmentRecordForProduct,
  matchEntitlementStatusForProduct,
} from "@/lib/department-products/registry";
import { resolveCurrentInternalFacilityRole } from "@/lib/facility-access";
import { readPublishedDateContext } from "@/lib/facility-date-context/service";
import { isContractedDepartmentAuthorityEnabled } from "@/lib/feature-flags";
import { decideCycleAuthority } from "@/lib/operational-cycles/cycle-authority";
import { resolveFacilityTimezone } from "@/lib/operational-time/resolve-facility-timezone";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  toServiceDateKey,
} from "@/lib/operational-time/service-date";
import { resolveFacilityAuthorization } from "@/lib/partner-user-access";
import { prisma } from "@/lib/prisma";
import { decideCoverageAuthority } from "@/lib/scheduling/coverage-expectations/authority";

type Tx = Prisma.TransactionClient;
export type PreviewSession = FacilitySession | PartnerFacilitySession;
type OperatorPeriod = { id: string; organizationId: string; effectiveFrom: Date; effectiveTo: Date | null };
type OperatorScope = {
  operatorPeriodId: string | null;
  facilityOrganizationId: string;
  operatorPeriods: OperatorPeriod[];
  asOf: Date;
};
export type PreviewPlace = { id: string; kind: "UNIT" | "SPACE"; label: string; unitId: string | null };
export type PreviewAccess = OperatorScope & {
  facilityId: string;
  departmentId: string;
  departmentName: string;
  operatingModel: "FACILITY_OPERATED" | "CONTRACTED";
  timezone: string;
  serviceDate: string;
  minDate: string;
  /** Run starts today. The preview's minimum is tomorrow. Never infer this from a query. */
  runToday?: string;
  rhythmPeriodIds: (string | null)[];
  places: PreviewPlace[];
  observances: Awaited<ReturnType<typeof readPublishedDateContext>>["observances"];
};

const messages = {
  FORBIDDEN: "This comparison is unavailable for this account and Department.",
  UNAVAILABLE: "The comparison is unavailable for this date and scope.",
  INVALID_DATE: "Choose a future facility service date.",
};
export class PreviewAccessError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "PreviewAccessError";
  }
}

// Historical Coverage has no governing timezone stamp. Check the whole possible
// civil-date interval so changing the current facility timezone cannot transfer ownership.
const hourMs = 3_600_000;
function governedInterval(scope: OperatorScope, startDate: Date, endDate: Date): boolean {
  const span = { effectiveFrom: startDate, effectiveTo: endDate };
  const overlapping = scope.operatorPeriods.filter((period) => periodsOverlap(period, span));
  if (overlapping.some((period) => period.id !== scope.operatorPeriodId)) return false;
  const owner = overlapping[0];
  if (owner && owner.effectiveFrom <= startDate && (!owner.effectiveTo || owner.effectiveTo >= endDate))
    return true;
  // Before contracting, legacy self-operated configuration may predate the first
  // explicit facility relationship. A gap after any vendor period is insufficient evidence.
  const vendorHasOperated = scope.operatorPeriods.some(
    (period) => period.organizationId !== scope.facilityOrganizationId && period.effectiveFrom <= endDate,
  );
  const selfOperated =
    !scope.operatorPeriodId ||
    scope.operatorPeriods.some(
      (period) =>
        period.id === scope.operatorPeriodId && period.organizationId === scope.facilityOrganizationId,
    );
  return selfOperated && !vendorHasOperated;
}

function governedInstants(scope: OperatorScope, first: Date, last: Date): boolean {
  const from = first.getTime();
  const to = last.getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to || to > scope.asOf.getTime()) return false;
  const earliest = facilityLocalDateToServiceDate(toServiceDateKey(new Date(from - 12 * hourMs)));
  const latest = facilityLocalDateToServiceDate(toServiceDateKey(new Date(to + 14 * hourMs)));
  return governedInterval(scope, earliest, latest);
}

export function recordCreatedByPreviewOperator(scope: OperatorScope, createdAt: Date): boolean {
  return governedInstants(scope, createdAt, createdAt);
}

type CoverageVersion = { version: number; createdAt: Date; publishedAt: Date | null };

/** Every prior version can supply copied items. The creation and publication instants
 * are independent evidence. Neither one identifies the person who published a version. */
export function coverageLineageBelongsToPreview(
  scope: OperatorScope,
  versions: readonly CoverageVersion[],
  candidateVersion: number,
): boolean {
  if (!Number.isSafeInteger(candidateVersion) || candidateVersion < 1) return false;
  const lineage = versions
    .filter((row) => row.version <= candidateVersion)
    .sort((a, b) => a.version - b.version);
  if (lineage.length !== candidateVersion) return false;
  return lineage.every(
    (row, index) =>
      row.version === index + 1 &&
      row.publishedAt !== null &&
      (index === 0 || lineage[index - 1].publishedAt! <= row.createdAt) &&
      governedInstants(scope, row.createdAt, row.publishedAt),
  );
}

async function loadPlaces(tx: Tx, facilityId: string, departmentId: string): Promise<PreviewPlace[]> {
  const [units, spaces, hierarchyUnits] = await Promise.all([
    tx.unit.findMany({
      where: { facilityId, isActive: true, departmentResponsibilities: { some: { departmentId } } },
      select: { id: true, name: true, hierarchyRole: true, parentUnitId: true },
      orderBy: [{ displayOrder: "asc" }, { name: "asc" }, { id: "asc" }],
    }),
    tx.unitSpace.findMany({
      where: {
        facilityId,
        isActive: true,
        responsibilities: { some: { departmentId } },
        OR: [
          { unitId: null },
          {
            unit: {
              is: {
                facilityId,
                isActive: true,
                OR: [{ hierarchyRole: null }, { hierarchyRole: { not: "STAGED" } }],
              },
            },
          },
        ],
      },
      select: { id: true, name: true, unitId: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
    }),
    tx.unit.findMany({
      where: {
        facilityId,
        isActive: true,
        OR: [{ hierarchyRole: null }, { hierarchyRole: { not: "STAGED" } }],
      },
      select: { id: true, name: true, hierarchyRole: true, parentUnitId: true },
    }),
  ]);
  const places = [
    ...units.filter(isActionableDepartmentUnit).map((unit) => ({
      kind: "UNIT" as const,
      id: unit.id,
      name: unit.name,
      unitId: unit.id,
    })),
    ...spaces.map((space) => ({
      kind: "SPACE" as const,
      id: space.id,
      name: space.name,
      unitId: space.unitId,
    })),
  ];
  const labels = applyCalendarLocationLabels(
    places,
    new Map(hierarchyUnits.map((unit) => [unit.id, unit])),
  );
  return places.map((place, index) => ({
    kind: place.kind,
    id: place.id,
    label: labels[index] ?? place.name,
    unitId: place.unitId,
  }));
}

function operatorOnDate(periods: OperatorPeriod[], date: Date, errorCode: "UNAVAILABLE" | "FORBIDDEN") {
  try {
    return findPeriodForDate(periods, date);
  } catch {
    throw new PreviewAccessError(errorCode);
  }
}

/** The session has already passed request authentication. Recheck live Department,
 * module and operator authority in the caller's read-only transaction. */
async function loadPreviewManager(tx: Tx, session: PreviewSession, departmentId: string, now: Date) {
  const deny = () => new PreviewAccessError("FORBIDDEN");
  if (
    !session ||
    session.authKind !== "user" ||
    session.authMethod !== "PASSWORD" ||
    (!isFacilityScopedSession(session) && !isPartnerFacilitySession(session))
  )
    throw deny();
  const { facilityId } = session;
  const product = getDepartmentProduct("HEALTHCARE_FOOD_NUTRITION");
  if (!product) throw deny();
  const catalog = await loadFacilityDepartmentAccessContext(tx, facilityId);
  const department = matchDepartmentRecordForProduct(catalog.departments, product);
  if (
    !department ||
    department.id !== departmentId ||
    !isDepartmentRowCustomerOperable({
      key: department.key,
      isActive: department.isActive,
      billingStatus: catalog.billingStatus,
      entitlementsEnforced: catalog.entitlementsEnforced,
      entitlementStatus: matchEntitlementStatusForProduct(catalog.entitlements, product),
    })
  )
    throw deny();
  const [facility, operatorPeriods, access] = await Promise.all([
    tx.facility.findUnique({ where: { id: facilityId }, select: { organizationId: true, timezone: true } }),
    tx.departmentOperatorRelationship.findMany({
      where: { departmentId, department: { facilityId } },
      select: { id: true, organizationId: true, effectiveFrom: true, effectiveTo: true },
    }),
    resolveDepartmentAccess(tx, session, { facilityId, departmentId, now }),
  ]);
  if (!facility || access?.mode !== "MANAGE") throw deny();
  const isPartner = isPartnerFacilitySession(session);
  if (isPartner && !isContractedDepartmentAuthorityEnabled()) throw deny();
  const timezone = resolveFacilityTimezone(facility.timezone);
  const today = getFacilityServiceDate(timezone, now);
  const current = operatorOnDate(operatorPeriods, today, "FORBIDDEN");
  const priorVendor = operatorPeriods.some(
    (period) => period.organizationId !== facility.organizationId && period.effectiveFrom <= today,
  );
  if (isPartner) {
    if (current?.organizationId !== session.partnerOrganizationId) throw deny();
    const { authorization } = await resolveFacilityAuthorization(tx, {
      userId: session.uid,
      facilityId,
      instant: now,
      accessKind: "partner",
      facilityPartnerOrganizationId: session.facilityPartnerOrganizationId,
    });
    if (
      authorization.path !== "partner" ||
      authorization.facilityId !== facilityId ||
      authorization.partnerOrganizationId !== session.partnerOrganizationId ||
      authorization.facilityPartnerOrganizationId !== session.facilityPartnerOrganizationId ||
      !authorization.allowedDepartmentIds.includes(departmentId) ||
      !partnerMaySetUpDepartment({
        mode: access.mode,
        isHead: access.isHead,
        effectiveRole: authorization.effectiveRole,
      })
    )
      throw deny();
  } else {
    if (current ? current.organizationId !== facility.organizationId : priorVendor) throw deny();
    const role = await resolveCurrentInternalFacilityRole(tx, {
      userId: session.uid,
      facilityId,
      instant: now,
    });
    if (!role || role.roleKey !== session.role) throw deny();
    const moduleInput = {
      role: role.roleKey,
      authMethod: session.authMethod,
      facilityId,
      sessionFacilityId: session.facilityId,
      departmentExists: true,
      departmentId,
      primaryDepartmentId: session.primaryDepartmentId,
    };
    if (
      !decideCoverageAuthority(moduleInput).canManage ||
      !decideCycleAuthority({
        ...moduleInput,
        flagEnabled: isDepartmentOperationalCyclesEnabled(department.key),
      }).canManage
    )
      throw deny();
    if (role.roleKey !== "FACILITY_ADMINISTRATOR" || isContractedDepartmentAuthorityEnabled()) {
      const workforce = await tx.employee.findFirst({
        where: { userId: session.uid, facilityId },
        select: {
          status: true,
          operatorPeriodId: true,
          createdAt: true,
          primaryDepartmentId: true,
          employeeDepartments: { select: { departmentId: true } },
        },
      });
      if (!workforce || !isActiveDepartmentMember(workforce, departmentId)) throw deny();
      if (workforce.operatorPeriodId) {
        if (workforce.operatorPeriodId !== current?.id) throw deny();
      } else if (
        priorVendor &&
        !recordCreatedByPreviewOperator(
          {
            operatorPeriods,
            operatorPeriodId: current?.id ?? null,
            facilityOrganizationId: facility.organizationId,
            asOf: now,
          },
          workforce.createdAt,
        )
      )
        throw deny();
    }
  }
  return {
    facilityId,
    departmentId,
    departmentName: department.name,
    timezone,
    today,
    asOf: now,
    facilityOrganizationId: facility.organizationId,
    operatorPeriods,
    operatorPeriodId: current?.id ?? null,
    operatingModel: isPartner ? ("CONTRACTED" as const) : ("FACILITY_OPERATED" as const),
  };
}

/** All departments is a navigation choice, never a combined Calendar scope.
 * Only offer a selectable department after the regular manager check. The
 * page and every write still require a specific active department. */
export async function runCalendarDepartmentChoice(
  session: FacilitySession,
  nav: ActiveDepartmentNavResolution,
  db = prisma,
  now?: Date,
) {
  if (
    !nav.showAllDepartmentNav || nav.activeDepartmentId !== null ||
    session.role !== "FACILITY_ADMINISTRATOR" || session.authKind !== "user" ||
    session.authMethod !== "PASSWORD" || !managerCalendarEnabled()
  ) return null;
  return readCalendarChoice(session, db, now);
}

const readCalendarChoice = cache(async (session: FacilitySession, db: typeof prisma, now?: Date) => {
  try {
    const product = getDepartmentProduct("HEALTHCARE_FOOD_NUTRITION");
    if (!product) return null;
    const catalog = await loadFacilityDepartmentAccessContext(db, session.facilityId);
    const department = matchDepartmentRecordForProduct(catalog.departments, product);
    if (!department?.showInEmployeeApp || !department.isActive) return null;
    return await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const scope = await loadPreviewManager(tx, session, department.id, now ?? new Date());
      return { id: scope.departmentId, name: scope.departmentName };
    }, { isolationLevel: "RepeatableRead" });
  } catch {
    return null;
  }
});

/** Navigation calls the same manager gate as the page; it never reads operational content. */
export async function mayEnterCalendarPreview(
  session: PreviewSession,
  departmentId: string,
): Promise<boolean> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await loadPreviewManager(tx, session, departmentId, new Date());
        return true;
      },
      { isolationLevel: "RepeatableRead" },
    );
  } catch {
    return false;
  }
}

/** Per-date ownership for a neighboring civil day. Ambiguity and gaps stay unavailable. */
export function previewDateGoverned(scope: PreviewAccess, dateKey: string): boolean {
  if (typeof dateKey !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(dateKey)) return false;
  try {
    const date = facilityLocalDateToServiceDate(dateKey);
    if (toServiceDateKey(date) !== dateKey || dateKey < scope.minDate) return false;
    const today = facilityLocalDateToServiceDate(scope.runToday ?? scope.minDate);
    if (!scope.runToday) today.setUTCDate(today.getUTCDate() - 1);
    const target = findPeriodForDate(scope.operatorPeriods, date);
    return (target?.id ?? null) === scope.operatorPeriodId && governedInterval(scope, today, date);
  } catch {
    return false;
  }
}

export function previewRhythmPeriodIds(scope: PreviewAccess, dateKey: string): (string | null)[] {
  const date = facilityLocalDateToServiceDate(dateKey);
  const rhythmPeriodIds: (string | null)[] = scope.operatorPeriodId ? [scope.operatorPeriodId] : [];
  const vendorHistory = scope.operatorPeriods.some(
    (period) => period.organizationId !== scope.facilityOrganizationId && period.effectiveFrom <= date,
  );
  if (scope.operatingModel === "FACILITY_OPERATED" && !vendorHistory) rhythmPeriodIds.push(null);
  return rhythmPeriodIds;
}

export async function loadPreviewAccess(
  tx: Tx,
  session: PreviewSession,
  departmentId: string,
  dateKey?: string,
  now: Date = new Date(),
): Promise<PreviewAccess> {
  return loadCalendarAccess(tx, session, departmentId, dateKey, now, "preview");
}

/** Only a password-authenticated internal manager may read Run. Verify the
 * current manager, product, operator and chosen date in the caller's transaction. */
export async function authorizeRunCalendar(
  tx: Tx,
  session: PreviewSession,
  departmentId: string,
  dateKey: string | undefined,
  now: Date,
): Promise<PreviewAccess> {
  if (!managerCalendarEnabled() || !session || session.accessKind !== undefined ||
      !isFacilityScopedSession(session)) throw new PreviewAccessError("FORBIDDEN");
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new PreviewAccessError("UNAVAILABLE");
  if (dateKey === "") throw new PreviewAccessError("INVALID_DATE");
  return loadCalendarAccess(tx, session, departmentId, dateKey, new Date(now.getTime()), "run");
}

async function loadCalendarAccess(
  tx: Tx,
  session: PreviewSession,
  departmentId: string,
  dateKey: string | undefined,
  now: Date,
  surface: "preview" | "run",
): Promise<PreviewAccess> {
  const { today, ...scope } = await loadPreviewManager(tx, session, departmentId, now);
  const earliest = new Date(today);
  if (surface === "preview") earliest.setUTCDate(earliest.getUTCDate() + 1);
  const minDate = toServiceDateKey(earliest);
  const serviceDate = dateKey === undefined || dateKey === "" ? minDate : dateKey;
  if (typeof serviceDate !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(serviceDate))
    throw new PreviewAccessError("INVALID_DATE");
  const date = facilityLocalDateToServiceDate(serviceDate);
  if (toServiceDateKey(date) !== serviceDate || serviceDate < minDate)
    throw new PreviewAccessError("INVALID_DATE");
  const target = operatorOnDate(scope.operatorPeriods, date, "UNAVAILABLE");
  if ((target?.id ?? null) !== scope.operatorPeriodId || !governedInterval(scope, today, date)) {
    throw new PreviewAccessError("UNAVAILABLE");
  }
  const rhythmPeriodIds: (string | null)[] = scope.operatorPeriodId ? [scope.operatorPeriodId] : [];
  const vendorHistory = scope.operatorPeriods.some(
    (period) => period.organizationId !== scope.facilityOrganizationId && period.effectiveFrom <= date,
  );
  if (scope.operatingModel === "FACILITY_OPERATED" && !vendorHistory) rhythmPeriodIds.push(null);
  const [places, { observances }] = await Promise.all([
    loadPlaces(tx, scope.facilityId, departmentId),
    readPublishedDateContext(tx, scope.facilityId, serviceDate),
  ]);
  return {
    ...scope, serviceDate, minDate, rhythmPeriodIds, places, observances,
    ...(surface === "run" ? { runToday: minDate } : {}),
  };
}
