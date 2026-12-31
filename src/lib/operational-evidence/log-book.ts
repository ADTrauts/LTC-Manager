import { hasAtLeastRole } from "@/lib/access";
import { assertComplianceRecordsDepartment } from "@/lib/department-authority/visibility";
import { isAnyStaffingOperationalFeatureEnabled, resolveStaffingOperationalDepartment } from "@/lib/department-operations";
import { isCanonicalLogsEnabled, isContractedDepartmentAuthorityEnabled } from "@/lib/feature-flags";
import { dayBefore } from "@/lib/operational-cycles/cycle-lifecycle";
import { formatEvidenceFieldDisplay } from "@/lib/canonical-logs/evidence-field-display";
import { readDisplaySnapshot } from "@/lib/canonical-logs/snapshot";
import type { Prisma } from "@prisma/client";

import type { FacilitySession } from "@/lib/auth";
import { operationPeriodWhere, withOperatorPeriod } from "@/lib/department-authority/operator-period";
import { isFacilityAdministratorRole } from "@/lib/facility-admin";
import { sessionUserIdForFk } from "@/lib/auth";
import { facilityLocalDateToServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";

import {
  requireEvidenceLogBook,
  resolveEvidenceAuthority,
} from "./evidence-authority";
import { logBookRoomChoices, selectedRoomLabel, type RoomReader } from "./record-room-choices";
import type { EvidenceLogBookFilters } from "./types";

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

function clampPage(page: number | undefined): number {
  if (page == null || !Number.isFinite(page) || page < 1) return 1;
  return Math.floor(page);
}

function clampPageSize(pageSize: number | undefined): number {
  if (pageSize == null || !Number.isFinite(pageSize) || pageSize < 1) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(MAX_PAGE_SIZE, Math.floor(pageSize));
}

/**
 * Search durable Evidence Records for the Log Book.
 * STAFF/LEAD (canViewOwn only) are limited to their own records.
 */
export async function searchEvidenceRecords(
  session: FacilitySession,
  filters: LogBookFilters,
  mode: "page" | "eventRegister" = "page",
) {
  const authority = await resolveEvidenceAuthority(
    session,
    filters.facilityId,
    filters.departmentId,
  );
  requireEvidenceLogBook(authority);
  if (mode === "eventRegister" && (
    !authority.canViewLogBook || !canOpenDepartmentBook(session) || !filters.eventsOnly
  )) throw new Error("Department event export denied.");

  const page = clampPage(filters.page);
  const pageSize = clampPageSize(filters.pageSize);
  const skip = mode === "page" ? (page - 1) * pageSize : 0;

  const where: Prisma.OperationalEvidenceRecordWhereInput = {
    facilityId: filters.facilityId,
    departmentId: filters.departmentId,
  };

  if (filters.dateFromKey || filters.dateToKey) {
    where.operationalDate = {};
    if (filters.dateFromKey) {
      where.operationalDate.gte = facilityLocalDateToServiceDate(filters.dateFromKey);
    }
    if (filters.dateToKey) {
      where.operationalDate.lte = facilityLocalDateToServiceDate(filters.dateToKey);
    }
  }

  if (filters.eventsOnly) where.AND = [eventPredicate()];
  if (filters.unitId) where.unitId = filters.unitId;
  if (filters.assetId) where.assetId = filters.assetId;
  if (filters.templateStableKey) where.templateStableKey = filters.templateStableKey;
  if (filters.purposeType) where.purposeType = filters.purposeType;
  if (filters.status) where.status = filters.status;
  if (filters.recordedOnline != null) where.recordedOnline = filters.recordedOnline;
  if (filters.correctiveOnly) {
    where.OR = [
      { outOfStandard: true },
      { correctiveActionText: { not: null } },
      { status: "COMPLETED_WITH_CORRECTIVE_ACTION" },
    ];
  }
  if (filters.correctedOnly) {
    where.corrections = { some: {} };
  }

  if (!authority.canViewLogBook) {
    // Own-only: match by employee id when present, else user id.
    const ownOr: Prisma.OperationalEvidenceRecordWhereInput[] = [];
    if (session.authKind === "employee" && session.uid) {
      ownOr.push({ recordedByEmployeeId: session.uid });
    }
    const userId = sessionUserIdForFk(session);
    if (userId) {
      ownOr.push({ recordedByUserId: userId });
    }
    if (ownOr.length === 0) {
      return {
        records: [],
        total: 0,
        page,
        pageSize,
        canViewDepartment: false,
        canCorrect: authority.canCorrect,
      };
    }
    // A requested employee can narrow personal history but can never authorize it.
    if (filters.recordedByEmployeeId) where.recordedByEmployeeId = filters.recordedByEmployeeId;
    where.AND = [...(filters.eventsOnly ? [eventPredicate()] : []), { OR: ownOr }];
  } else if (filters.recordedByEmployeeId) {
    where.recordedByEmployeeId = filters.recordedByEmployeeId;
  }

  const scopedWhere = withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>(
    filters.spaceId ? { AND: [where, savedRoomPredicate(filters.spaceId)] } : where,
    await evidencePeriod(session, filters),
  );
  const [total, records] = await Promise.all([
    prisma.operationalEvidenceRecord.count({ where: scopedWhere }),
    prisma.operationalEvidenceRecord.findMany({
      where: scopedWhere,
      include: {
        values: { orderBy: { fieldKey: "asc" } },
        _count: { select: { corrections: true, attachments: true } },
      },
      orderBy: [{ operationalDate: "desc" }, { recordedAt: "desc" }, { id: "desc" }],
      skip,
      // One ordered database read keeps the event register independent of UI pagination.
      take: mode === "page" ? pageSize : undefined,
    }),
  ]);

  return {
    records,
    total,
    page,
    pageSize,
    canViewDepartment: authority.canViewLogBook,
    canCorrect: authority.canCorrect,
  };
}

// A saved Dashboard link and the Log Book list must follow the same operator handover.
// Facility Administrators keep compliance history subject to their existing authority.
async function evidencePeriod(session: FacilitySession, scope: { facilityId: string; departmentId: string }) {
  if (isFacilityAdministratorRole(session.role)) return {};
  return operationPeriodWhere(prisma, { facilityId: scope.facilityId, departmentId: scope.departmentId });
}

/**
 * Load one Evidence Record with field values and append-preserving corrections history.
 */
export async function loadEvidenceRecordDetail(input: {
  session: FacilitySession;
  facilityId: string;
  departmentId: string;
  recordId: string;
}) {
  const authority = await resolveEvidenceAuthority(
    input.session,
    input.facilityId,
    input.departmentId,
  );
  requireEvidenceLogBook(authority);

  const record = await prisma.operationalEvidenceRecord.findFirst({
    where: withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
      id: input.recordId,
      facilityId: input.facilityId,
      departmentId: input.departmentId,
    }, await evidencePeriod(input.session, input)),
    include: {
      values: { orderBy: { fieldKey: "asc" } },
      corrections: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!record) throw new Error("Evidence record not found.");

  if (!authority.canViewLogBook) {
    const userId = sessionUserIdForFk(input.session);
    const isOwn =
      (input.session.authKind === "employee" &&
        record.recordedByEmployeeId === input.session.uid) ||
      (userId != null && record.recordedByUserId === userId);
    if (!isOwn) {
      throw new Error("Insufficient Operational Evidence Log Book authority.");
    }
  }

  return {
    record,
    canCorrect: authority.canCorrect,
    canViewDepartment: authority.canViewLogBook,
  };
}

export type LogBookFilters = EvidenceLogBookFilters & { eventsOnly?: boolean };

export function canOpenDepartmentBook(session: Pick<FacilitySession, "role" | "authMethod">): boolean {
  return session.authMethod === "PASSWORD" && hasAtLeastRole(session.role, "SUPERVISOR");
}

/** A manually started entry on a scheduled form keeps the form cadence but has no dated key.
 * Rechecks also have no dated key, and are never independent events. */
export function eventPredicate(): Prisma.OperationalEvidenceRecordWhereInput {
  return {
    followsRecordId: null,
    NOT: { requirementKey: { startsWith: "followup|" } },
    OR: [
      { scheduleKind: "AD_HOC" },
      { attachmentStableKey: { not: null }, logRequirementKey: null },
    ],
  };
}

export async function resolveLogBookDepartment(
  session: FacilitySession,
  active: { activeDepartmentId: string | null; activeOperationalDepartmentKey: string | null },
  requested: string | null,
) {
  if (!canOpenDepartmentBook(session)) return null;
  if (requested && isContractedDepartmentAuthorityEnabled()) {
    const dept = await prisma.department.findFirst({
      where: { id: requested, facilityId: session.facilityId, isActive: true },
      select: { id: true, name: true, key: true },
    });
    if (!dept) return null;
    await assertComplianceRecordsDepartment(prisma, session, session.facilityId, dept.id);
    return dept;
  }
  if (!isAnyStaffingOperationalFeatureEnabled("evidence", active.activeOperationalDepartmentKey) &&
      !isCanonicalLogsEnabled()) return null;
  const dept = await resolveStaffingOperationalDepartment({
    facilityId: session.facilityId, activeDepartmentId: active.activeDepartmentId,
    feature: "evidence", skipFeatureGate: isCanonicalLogsEnabled(),
  });
  // A stale or forbidden deep link cannot silently switch departments.
  return requested && dept?.id !== requested ? null : dept;
}

/** Use the saved service day even if a record was entered after midnight or reopened later. */
export function logBookDayHref(departmentId: string, serviceDay: string): string {
  const params = new URLSearchParams({ department: departmentId, from: serviceDay, to: serviceDay });
  return `/staffing/log-book?${params}`;
}

type BookScope = { facilityId: string; departmentId: string; todayKey: string };
export function logBookQuery(params: URLSearchParams, scope: BookScope) {
  const read = (key: string) => params.get(key)?.trim() || null;
  const keys = ["department", "kind", "unitId", "assetId", "spaceId", "template", "purpose",
    "status", "corrective", "range", "from", "to", "page"];
  if (keys.some(key => params.getAll(key).length > 1)) return null;
  if (read("department") && read("department") !== scope.departmentId) return null;
  const purpose = read("purpose"), status = read("status"), kind = read("kind");
  if (purpose !== null && purpose !== "LOG" && purpose !== "CHECKLIST" && purpose !== "INSPECTION") return null;
  if (status !== null && status !== "COMPLETED" && status !== "COMPLETED_WITH_CORRECTIVE_ACTION" && status !== "NEEDS_REVIEW") return null;
  if (kind && kind !== "events") return null;
  const preset = read("range");
  if (preset && !["today", "week", "month"].includes(preset)) return null;
  if (read("corrective") && read("corrective") !== "1") return null;
  const from = read("from"), to = read("to");
  const validDate = (s: string) => Number.isFinite(Date.parse(s)) && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    toServiceDateKey(facilityLocalDateToServiceDate(s)) === s;
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) return null;
  const range = resolveLogBookRange({ range: preset, from, to, todayKey: scope.todayKey });
  const page = Number(read("page") ?? "1");
  if (!Number.isSafeInteger(page) || page < 1 || (page - 1) * 50 > 2_147_483_647) return null;
  const filters: LogBookFilters = {
    facilityId: scope.facilityId, departmentId: scope.departmentId,
    unitId: read("unitId"), assetId: read("assetId"), spaceId: read("spaceId"),
    templateStableKey: read("template"), purposeType: purpose, status,
    correctiveOnly: read("corrective") === "1", eventsOnly: kind === "events",
    dateFromKey: range.from, dateToKey: range.to, page, pageSize: 50,
  };
  // Pin the resolved service dates, including when a viewer pages after midnight.
  const query = new URLSearchParams({ department: scope.departmentId });
  for (const key of keys) {
    const value = read(key);
    if (value && !["range", "page", "from", "to"].includes(key)) query.set(key, value);
  }
  if (range.from) query.set("from", range.from);
  if (range.to) query.set("to", range.to);
  return { filters, range, query, page };
}

/** Only offer names observed in the authorized department, period and service-date window. */
export async function logBookChoices(session: FacilitySession, filters: LogBookFilters) {
  const { facilityId, departmentId } = filters;
  if (!canOpenDepartmentBook(session) ||
      !(await resolveEvidenceAuthority(session, facilityId, departmentId)).canViewLogBook) {
    throw new Error("Department Log Book unavailable.");
  }
  const scope = withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
    facilityId, departmentId,
    operationalDate: {
      gte: filters.dateFromKey ? facilityLocalDateToServiceDate(filters.dateFromKey) : undefined,
      lte: filters.dateToKey ? facilityLocalDateToServiceDate(filters.dateToKey) : undefined,
    },
  }, await evidencePeriod(session, filters));
  const matches = await prisma.operationalEvidenceRecord.groupBy({
    by: ["templateStableKey", "templateName", "assetId", "spaceId", "placeLabelSnapshot"],
    where: scope, _max: { recordedAt: true }, orderBy: { _max: { recordedAt: "asc" } },
  });
  const assets = new Map<string, string>(), rooms = new Map<string, string>(), forms = new Map<string, string>();
  for (const row of matches) {
    if (row.assetId) assets.set(row.assetId, `Equipment · ${row.assetId.slice(-6)}`);
    if (row.spaceId) rooms.set(row.spaceId, row.placeLabelSnapshot || "Room");
    forms.set(row.templateStableKey, row.templateName);
  }
  const equipment = await bookEquipment(facilityId, departmentId, [...assets.keys()]);
  for (const [id, item] of equipment) assets.set(id, item.name);

  if (matches.some(row => row.assetId && !row.spaceId && row.placeLabelSnapshot)) {
    // Only offer rooms actually recorded in the authorized period. Page the
    // projection so a long range never loads all snapshots into memory.
    let after: string | undefined;
    for (;;) {
      const batch = await prisma.operationalEvidenceRecord.findMany({
        where: { AND: [scope, {
          assetId: { not: null }, spaceId: null, placeLabelSnapshot: { not: null },
          ...(after ? { id: { gt: after } } : {}),
        }] },
        select: { id: true, placeLabelSnapshot: true, templateSnapshotJson: true },
        orderBy: { id: "asc" }, take: 200,
      });
      for (const row of batch) {
        const id = equipmentRoomId(row.templateSnapshotJson);
        if (id && !rooms.has(id) && row.placeLabelSnapshot) rooms.set(id, row.placeLabelSnapshot);
      }
      if (batch.length < 200) break;
      after = batch[batch.length - 1]!.id;
    }
  }
  const roomChoices = await logBookRoomChoices(prisma, facilityId, departmentId, rooms);
  return { assets, equipment, rooms: roomChoices, forms };
}

function csvCell(value: string) {
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/u.test(value) || /^[\t\r\n]/.test(value) ? "'" + value : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

type RegisterEntry = Awaited<ReturnType<typeof searchEvidenceRecords>>["records"][number];

/** Use only after the event register has been authorized and filtered by savedRoomPredicate. */
export async function eventRegisterRoomLabel(
  facilityId: string, spaceId: string | null | undefined, rows: readonly RegisterEntry[], client: RoomReader = prisma,
): Promise<string | null> {
  if (!spaceId) return null;
  const match = rows.find(row => row.facilityId === facilityId && (
    row.spaceId === spaceId ||
    (row.spaceId == null && row.assetId && row.placeLabelSnapshot != null && equipmentRoomId(row.templateSnapshotJson) === spaceId)
  ));
  return match ? selectedRoomLabel(client, facilityId, spaceId, [{ spaceId, departmentId: match.departmentId }]) : null;
}

export function eventRegisterCsv(rows: readonly RegisterEntry[], departmentName: string): string {
  const lines = [["Record ID", "Department", "Service date", "Occurred (UTC)", "Recorded (UTC)", "Form",
    "Version", "Place at capture", "Unit ID", "Room ID", "Equipment ID", "Recorded by", "Status",
    "Out of standard", "Corrective action", "Corrections", "Original answers"].map(csvCell).join(",")];
  for (const row of rows) {
    const catalog = readDisplaySnapshot(row.templateSnapshotJson)?.catalog;
    const answers = row.values.map(value => {
      const group = value.groupKey ? catalog?.repeatingGroups?.find(g => g.groupKey === value.groupKey) : null;
      const field = value.groupKey
        ? group?.columns?.find(c => c.columnKey === value.fieldKey)
        : catalog?.fields?.find(f => f.fieldKey === value.fieldKey);
      const prefix = value.groupKey ? `${group?.label || value.groupKey} [${value.rowKey}] · ` : "";
      const media = ["PHOTO", "FILE", "SIGNATURE"].includes(value.fieldType);
      const answer = media ? "See record" : formatEvidenceFieldDisplay({ ...value, unitLabel: field?.unitLabel });
      return `${prefix}${field?.label ?? value.label} = ${answer}${value.outOfStandard ? " (out of standard)" : ""}`;
    });
    lines.push([row.id, departmentName, toServiceDateKey(row.operationalDate), row.occurredAt.toISOString(),
      row.recordedAt.toISOString(), row.templateName, String(row.templateVersion), row.placeLabelSnapshot ?? "",
      row.unitId ?? "", row.spaceId ?? (row.assetId ? equipmentRoomId(row.templateSnapshotJson) : null) ?? "", row.assetId ?? "", row.recordedByLabel ?? "", row.status,
      row.outOfStandard ? "Yes" : "No", row.correctiveActionText ?? "", String(row._count.corrections),
      answers.join("\n")].map(csvCell).join(","));
  }
  return lines.join("\r\n");
}

function resolveLogBookRange(input: {
  range: string | null;
  from: string | null;
  to: string | null;
  todayKey: string;
}): { from: string | null; to: string | null; range: "today" | "week" | "month" | "custom" } {
  if (input.from || input.to) {
    return { from: input.from, to: input.to, range: "custom" };
  }
  if (input.range === "week") {
    let from = input.todayKey;
    for (let i = 0; i < 6; i += 1) from = dayBefore(from);
    return { from, to: input.todayKey, range: "week" };
  }
  if (input.range === "month") {
    const from = `${input.todayKey.slice(0, 8)}01`;
    return { from, to: input.todayKey, range: "month" };
  }
  return { from: input.todayKey, to: input.todayKey, range: "today" };
}

/** The equipment's present placement must never change historical search results. */
export function savedRoomPredicate(spaceId: string): Prisma.OperationalEvidenceRecordWhereInput {
  return { OR: [
    { spaceId },
    { assetId: { not: null }, spaceId: null, placeLabelSnapshot: { not: null },
      templateSnapshotJson: { path: ["equipmentRoomId"], equals: spaceId } },
  ] };
}

function equipmentRoomId(snapshot: unknown): string | null {
  if (!snapshot || typeof snapshot !== "object" || !("equipmentRoomId" in snapshot)) return null;
  return typeof snapshot.equipmentRoomId === "string" ? snapshot.equipmentRoomId : null;
}

async function bookEquipment(facilityId: string, departmentId: string, ids: string[]) {
  const result = new Map<string, { name: string; currentRoom: string | null }>();
  if (!ids.length) return result;
  const equipment = await prisma.asset.findMany({
    where: { id: { in: ids }, unit: { facilityId }, departmentId },
    select: {
      id: true, name: true, assetCode: true, unitId: true,
      space: { select: { name: true, unitId: true, facilityId: true } },
    },
  });
  for (const item of equipment) {
    const room = item.space;
    result.set(item.id, {
      name: `${item.name} (${item.assetCode})`,
      currentRoom: room && room.facilityId === facilityId && room.unitId === item.unitId ? room.name : null,
    });
  }
  return result;
}

export function equipmentRoomLabel(saved?: string | null, current?: string | null) {
  if (saved?.trim()) return `Recorded in ${saved.trim()}`;
  return current?.trim() ? `Current room · ${current.trim()}` : "Room not recorded";
}

/** Use only after the viewer's access to this record has been checked. */
export async function savedLogTargetLabel(record: {
  facilityId: string; departmentId: string; assetId: string | null; placeLabelSnapshot: string | null;
}) {
  if (!record.assetId) return record.placeLabelSnapshot;
  const equipment = await bookEquipment(record.facilityId, record.departmentId, [record.assetId]);
  const item = equipment.get(record.assetId);
  return [item ? `${item.name} (current name)` : "Equipment",
    equipmentRoomLabel(record.placeLabelSnapshot, item?.currentRoom)].join(" · ");
}
