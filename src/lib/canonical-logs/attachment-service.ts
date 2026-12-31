import { lockLogWrite } from "./log-write-lock";
import type {
  LogAttachmentCalendarCadence,
  LogAttachmentStatus,
  LogAttachmentTimingMode,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { randomBytes } from "node:crypto";

import { catalogFormsWhereForViewer } from "@/lib/department-authority/catalog-forms";
import type { DepartmentAccessSession } from "@/lib/department-authority/resolve";
import { PLATFORM_CATALOG_OWNER } from "./catalog-ownership";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import { daypartWindowsForCadence } from "@/lib/logs-architecture/timing";
import { parseRecommendedFixedWindows } from "./catalog-authoring";
import { parseRecommendedWeekdays } from "@/lib/logs-architecture/recommended-weekdays";
import { targetIdentityKey } from "@/lib/logs-architecture/attachment-rules";
import {
  facilityLocalDateToServiceDate,
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";

import {
  validateAttachmentTarget,
  type AttachmentTargetInput,
} from "./attachment-validate";
import { ensureFacilityCatalogInstall } from "./facility-catalog-install";
import {
  attachmentRangesOverlap,
  classifyAttachmentUpdate,
  effectiveFromKeyFromDate,
  type AttachmentHistoricalSnapshot,
} from "./attachment-update-policy";

type Db = PrismaClient | Prisma.TransactionClient;

function cuidLike() {
  return `c${randomBytes(12).toString("hex")}`;
}

function requireFlag() {
  if (!isCanonicalLogsEnabled()) {
    throw new Error("Canonical Logs are not enabled (CANONICAL_LOGS_ENABLED).");
  }
}

const attachmentInclude = {
  dailyWindows: { orderBy: { displaySequence: "asc" as const } },
  cycleSelections: { orderBy: { displaySequence: "asc" as const } },
  catalogDefinition: {
    include: { fields: { orderBy: { displaySequence: "asc" as const } } },
  },
} satisfies Prisma.LogAttachmentInclude;

export type CreateLogAttachmentInput = {
  facilityId: string;
  session?: DepartmentAccessSession;
  departmentId: string;
  catalogDefinitionId: string;
  target: AttachmentTargetInput;
  timingMode?: LogAttachmentTimingMode;
  /** When omitted and Catalog recommends twice-daily etc., defaults apply. */
  dailyWindows?: Array<{ label: string; startLocal: string; endLocal: string }>;
  cycleStableKeys?: string[];
  calendarCadence?: LogAttachmentCalendarCadence | null;
  calendarDaysOfWeek?: number[];
  calendarDayOfMonth?: number | null;
  calendarDueTimeLocal?: string | null;
  allowAdHoc?: boolean;
  waiverAllowed?: boolean;
  localDisplayLabel?: string | null;
  localInstructions?: string | null;
  /** Facility-local YYYY-MM-DD. Defaults to today UTC-date key if omitted — callers should pass facility service date. */
  effectiveFromKey: string;
  effectiveToKey?: string | null;
  stableKey?: string;
};

export async function loadLogAttachmentForFacility(
  client: Db,
  facilityId: string,
  attachmentId: string,
  ownerWhere?: Prisma.CatalogLogDefinitionWhereInput,
) {
  return client.logAttachment.findFirst({
    where: { id: attachmentId, facilityId, catalogDefinition: ownerWhere },
    include: attachmentInclude,
  });
}

export async function createLogAttachment(client: Db, input: CreateLogAttachmentInput) {
  requireFlag();
  return "$transaction" in client
    ? client.$transaction((tx) => createInTransaction(tx, input))
    : createInTransaction(client, input);
}

async function createInTransaction(client: Prisma.TransactionClient, input: CreateLogAttachmentInput) {
  const ownerWhere = input.session
    ? await catalogFormsWhereForViewer(client, input.session, input.facilityId, input.departmentId)
    : PLATFORM_CATALOG_OWNER;
  const catalog = await client.catalogLogDefinition.findUnique({
    where: { id: input.catalogDefinitionId, AND: ownerWhere },
    include: { fields: { orderBy: { displaySequence: "asc" } } },
  });
  if (!catalog) throw new Error("Catalog definition not found.");
  if (catalog.status !== "PUBLISHED") {
    throw new Error("Attachments may only reference a published Catalog version.");
  }

  await lockLogWrite(client, "assignment", input.facilityId, catalog.stableKey);
  await ensureFacilityCatalogInstall(client, {
    facilityId: input.facilityId,
    catalogDefinitionId: catalog.id,
    catalogStableKey: catalog.stableKey,
    catalogVersion: catalog.version,
  }, ownerWhere);

  const target = await validateAttachmentTarget({
    client,
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    target: input.target,
  });

  const timingMode: LogAttachmentTimingMode =
    input.timingMode ??
    (catalog.recommendedScheduleKind === "OPERATIONAL_CYCLE"
      ? "OPERATIONAL_CYCLE"
      : catalog.recommendedCadence === "AD_HOC"
        ? "AD_HOC"
        : catalog.recommendedCadence === "WEEKLY" || catalog.recommendedCadence === "MONTHLY"
          ? "CALENDAR"
          : "DAILY_WINDOWS");

  let dailyWindows = input.dailyWindows ?? [];
  if (timingMode === "DAILY_WINDOWS" && dailyWindows.length === 0) {
    const recommendedWindows = parseRecommendedFixedWindows(catalog.recommendedFixedWindowsJson);
    dailyWindows =
      recommendedWindows.length > 0
        ? recommendedWindows.map((window, index) => ({
            label: window.label || catalog.recommendedDaypartLabels[index] || `Window ${index + 1}`,
            startLocal: window.startLocal,
            endLocal: window.endLocal,
          }))
        : daypartWindowsForCadence(catalog.recommendedCadence).map((w) => ({
            label: w.label,
            startLocal: w.startLocal,
            endLocal: w.endLocal,
          }));
  }

  const cycleStableKeys = input.cycleStableKeys ?? [];
  const allowAdHoc = input.allowAdHoc ?? timingMode === "AD_HOC";

  if (timingMode === "OPERATIONAL_CYCLE" && cycleStableKeys.length === 0) {
    // Allowed to create, but Needs Setup until cycles selected (derived at resolve time).
  }

  if (timingMode === "DAILY_WINDOWS" && dailyWindows.length === 0 && !allowAdHoc) {
    throw new Error("DAILY_WINDOWS timing requires at least one window.");
  }

  const calendarCadence = timingMode === "CALENDAR" ? (input.calendarCadence ?? "DAILY") : null;
  let calendarDaysOfWeek = timingMode === "CALENDAR" ? (input.calendarDaysOfWeek ?? []) : [];
  const calendarDayOfMonth =
    timingMode === "CALENDAR" ? (input.calendarDayOfMonth ?? null) : null;
  const calendarDueTimeLocal =
    timingMode === "CALENDAR" ? (input.calendarDueTimeLocal ?? null) : null;

  if (timingMode === "CALENDAR" && calendarCadence === "WEEKLY" && calendarDaysOfWeek.length === 0) {
    calendarDaysOfWeek = parseRecommendedWeekdays(catalog.recommendedDaypartLabels).daysOfWeek;
  }
  if (timingMode === "CALENDAR" && calendarCadence === "WEEKLY" && calendarDaysOfWeek.length === 0) {
    throw new Error("Weekly calendar timing requires at least one weekday.");
  }
  if (
    timingMode === "CALENDAR" &&
    calendarCadence === "MONTHLY" &&
    (calendarDayOfMonth == null || calendarDayOfMonth < 1)
  ) {
    throw new Error("Monthly calendar timing requires a day of month.");
  }

  const fingerprintFrom = input.effectiveFromKey;
  const fingerprintTo = input.effectiveToKey ?? null;
  const existingSameTarget = await client.logAttachment.findMany({
    where: {
      facilityId: input.facilityId,
      catalogStableKey: catalog.stableKey,
      targetKind: target.targetKind,
      assetId: target.assetId,
      spaceId: target.spaceId,
      unitId: target.unitId,
      targetDepartmentId: target.targetDepartmentId,
    },
    select: { effectiveFrom: true, effectiveTo: true },
  });

  for (const row of existingSameTarget) {
    if (
      attachmentRangesOverlap(
        {
          fromKey: toServiceDateKey(row.effectiveFrom),
          toKey: row.effectiveTo ? toServiceDateKey(row.effectiveTo) : null,
        },
        { fromKey: fingerprintFrom, toKey: fingerprintTo },
      )
    ) {
      const key = targetIdentityKey(target.target, input.facilityId);
      throw new Error(
        `An active Attachment already exists for Catalog "${catalog.stableKey}" on ${key}.`,
      );
    }
  }

  const stableKey =
    input.stableKey?.trim() ||
    `${catalog.stableKey}_${target.targetKind.toLowerCase()}_${cuidLike().slice(0, 10)}`;

  return client.logAttachment.create({
    data: {
      id: cuidLike(),
      stableKey,
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      catalogDefinitionId: catalog.id,
      catalogStableKey: catalog.stableKey,
      catalogVersion: catalog.version,
      status: "ACTIVE",
      effectiveFrom: facilityLocalDateToServiceDate(input.effectiveFromKey),
      effectiveTo: input.effectiveToKey
        ? facilityLocalDateToServiceDate(input.effectiveToKey)
        : null,
      localDisplayLabel: input.localDisplayLabel?.trim() || null,
      localInstructions: input.localInstructions?.trim() || null,
      targetKind: target.targetKind,
      assetId: target.assetId,
      spaceId: target.spaceId,
      unitId: target.unitId,
      targetDepartmentId: target.targetDepartmentId,
      timingMode,
      calendarCadence,
      calendarDaysOfWeek,
      calendarDayOfMonth,
      calendarDueTimeLocal,
      allowAdHoc,
      waiverAllowed: input.waiverAllowed ?? false,
      dailyWindows: {
        create: dailyWindows.map((w, i) => ({
          id: cuidLike(),
          label: w.label,
          startLocal: w.startLocal,
          endLocal: w.endLocal,
          displaySequence: (i + 1) * 10,
        })),
      },
      cycleSelections: {
        create: cycleStableKeys.map((key, i) => ({
          id: cuidLike(),
          cycleStableKey: key,
          displaySequence: (i + 1) * 10,
        })),
      },
    },
    include: attachmentInclude,
  });
}

async function resolveTodayKey(
  client: Db,
  facilityId: string,
  todayKey?: string,
  now?: Date,
): Promise<string> {
  if (todayKey) return todayKey;
  const tz = await loadFacilityTimezone(client, facilityId);
  return toServiceDateKey(getFacilityServiceDate(tz, now ?? new Date()));
}

function snapshotFromRow(row: {
  timingMode: string;
  dailyWindows: Array<{ label: string; startLocal: string; endLocal: string }>;
  cycleSelections?: Array<{ cycleStableKey: string }>;
  cycleStableKeys?: string[];
  calendarCadence: string | null;
  calendarDaysOfWeek: number[];
  calendarDayOfMonth: number | null;
  calendarDueTimeLocal: string | null;
  allowAdHoc: boolean;
  waiverAllowed?: boolean;
  catalogDefinitionId: string;
  catalogVersion: number;
  departmentId: string;
  targetKind: string;
  assetId: string | null;
  spaceId: string | null;
  unitId: string | null;
  targetDepartmentId: string | null;
}): AttachmentHistoricalSnapshot {
  return {
    timingMode: row.timingMode,
    dailyWindows: row.dailyWindows.map((w) => ({
      label: w.label,
      startLocal: w.startLocal,
      endLocal: w.endLocal,
    })),
    cycleStableKeys: row.cycleStableKeys ?? row.cycleSelections?.map((c) => c.cycleStableKey) ?? [],
    calendarCadence: row.calendarCadence,
    calendarDaysOfWeek: row.calendarDaysOfWeek,
    calendarDayOfMonth: row.calendarDayOfMonth,
    calendarDueTimeLocal: row.calendarDueTimeLocal,
    allowAdHoc: row.allowAdHoc,
    waiverAllowed: row.waiverAllowed ?? false,
    catalogDefinitionId: row.catalogDefinitionId,
    catalogVersion: row.catalogVersion,
    departmentId: row.departmentId,
    targetKind: row.targetKind,
    assetId: row.assetId,
    spaceId: row.spaceId,
    unitId: row.unitId,
    targetDepartmentId: row.targetDepartmentId,
  };
}

async function closeAttachmentSegment(
  tx: Prisma.TransactionClient,
  input: {
    id: string;
    closeEffectiveToKey: string;
    nextStatus: LogAttachmentStatus;
    existingEffectiveTo: Date | null;
    existingRetiredAt: Date | null;
    existingStatus: LogAttachmentStatus;
    revision: Date;
  },
) {
  const end = facilityLocalDateToServiceDate(input.closeEffectiveToKey);
  // Lock this exact version, including when resuming an already-closed segment.
  // The subsequent overlap check and creation share this transaction.
  return tx.logAttachment.update({
    where: {
      id: input.id, status: input.existingStatus,
      effectiveTo: input.existingEffectiveTo, updatedAt: input.revision,
    },
    data: {
      // A boundary-only update must not look like an in-place schedule edit to Audit.
      updatedAt: input.revision,
      status: input.nextStatus,
      effectiveTo: input.existingEffectiveTo && input.existingEffectiveTo < end
        ? input.existingEffectiveTo
        : end,
      retiredAt:
        input.nextStatus === "RETIRED" ? input.existingRetiredAt ?? new Date() : input.existingRetiredAt,
    },
  });
}

export async function setLogAttachmentStatus(
  client: Db,
  input: {
    facilityId: string;
    session?: DepartmentAccessSession;
    attachmentId: string;
    status: LogAttachmentStatus;
    expectedDay?: string;
    expectedStatus?: LogAttachmentStatus;
    todayKey?: string;
    now?: Date;
  },
) {
  requireFlag();
  return updateLogAttachment(client, {
    facilityId: input.facilityId,
    attachmentId: input.attachmentId,
    session: input.session,
    status: input.status,
    expectedDay: input.expectedDay,
    expectedStatus: input.expectedStatus,
    todayKey: input.todayKey,
    now: input.now,
  });
}

export type UpdateLogAttachmentInput = {
  facilityId: string;
  session?: DepartmentAccessSession;
  attachmentId: string;
  timingMode?: LogAttachmentTimingMode;
  dailyWindows?: Array<{ label: string; startLocal: string; endLocal: string }>;
  cycleStableKeys?: string[];
  calendarCadence?: LogAttachmentCalendarCadence | null;
  calendarDaysOfWeek?: number[];
  calendarDayOfMonth?: number | null;
  calendarDueTimeLocal?: string | null;
  allowAdHoc?: boolean;
  waiverAllowed?: boolean;
  localDisplayLabel?: string | null;
  localInstructions?: string | null;
  status?: LogAttachmentStatus;
  expectedDay?: string;
  expectedStatus?: LogAttachmentStatus;
  effectiveFromKey?: string;
  effectiveToKey?: string | null;
  catalogDefinitionId?: string;
  departmentId?: string;
  target?: AttachmentTargetInput;
  todayKey?: string;
  now?: Date;
};

export type UpdateLogAttachmentResult = Prisma.LogAttachmentGetPayload<{
  include: typeof attachmentInclude;
}>;

/**
 * Prospective Attachment updates.
 * Historical-significant changes on an already-effective row close the current
 * segment and create a successor starting the next facility service date.
 * Display-only edits and not-yet-effective rows may update in place.
 */
export async function updateLogAttachment(
  client: Db,
  input: UpdateLogAttachmentInput,
): Promise<UpdateLogAttachmentResult> {
  requireFlag();
  const existing = await client.logAttachment.findFirst({
    where: { id: input.attachmentId, facilityId: input.facilityId },
    include: { dailyWindows: true, cycleSelections: true },
  });
  if (!existing) throw new Error("Attachment not found.");

  const ownerWhere = input.session
    ? await catalogFormsWhereForViewer(client, input.session, input.facilityId, existing.departmentId)
    : PLATFORM_CATALOG_OWNER;
  const visible = await client.logAttachment.findFirst({
    where: { id: existing.id, facilityId: input.facilityId, catalogDefinition: ownerWhere },
    select: { id: true },
  });
  if (!visible) throw new Error("Attachment not found.");
  if (input.session) {
    const { loadDepartmentVisibility } = await import("@/lib/department-authority/visibility");
    const scope = await loadDepartmentVisibility(client, input.session, input.facilityId);
    if (input.session.authMethod === "QUICK_PIN" || (scope && !scope.manageDepartmentIds.has(existing.departmentId))) {
      throw new Error("Department management access required.");
    }
  }

  const todayKey = await resolveTodayKey(client, input.facilityId, input.todayKey, input.now);
  if ((input.expectedStatus && existing.status !== input.expectedStatus) ||
      (input.expectedDay && todayKey !== input.expectedDay)) {
    throw new Error("The assignment or service day changed. Refresh and check the dates.");
  }
  if (input.effectiveFromKey && input.effectiveFromKey < todayKey) {
    throw new Error("A Log cannot start before the current service date.");
  }
  const existingFromKey = effectiveFromKeyFromDate(existing.effectiveFrom);
  const existingToKey = existing.effectiveTo ? effectiveFromKeyFromDate(existing.effectiveTo) : null;
  if (input.effectiveFromKey && input.effectiveFromKey !== existingFromKey && existingFromKey <= todayKey) {
    throw new Error("An effective Log's start date cannot be changed. Create a prospective successor instead.");
  }

  const removePaused = existing.status === "INACTIVE" && input.status === "RETIRED";
  if (existing.status !== "ACTIVE" && input.status !== "ACTIVE" && !removePaused) {
    throw new Error("This Attachment segment is closed. Edit the current configuration.");
  }

  let catalogDefinitionId = existing.catalogDefinitionId;
  let catalogVersion = existing.catalogVersion;
  let catalogStableKey = existing.catalogStableKey;
  const departmentId = input.departmentId ?? existing.departmentId;
  if (
    (input.catalogDefinitionId && input.catalogDefinitionId !== existing.catalogDefinitionId) ||
    departmentId !== existing.departmentId
  ) {
    const nextOwnerWhere = input.session && departmentId !== existing.departmentId
      ? await catalogFormsWhereForViewer(client, input.session, input.facilityId, departmentId)
      : ownerWhere;
    const catalog = await client.catalogLogDefinition.findUnique({
      where: { id: input.catalogDefinitionId ?? existing.catalogDefinitionId, AND: nextOwnerWhere },
    });
    if (!catalog) throw new Error("Catalog definition not found.");
    if (catalog.status !== "PUBLISHED") {
      throw new Error("Attachments may only reference a published Catalog version.");
    }
    if (catalog.stableKey !== existing.catalogStableKey) {
      throw new Error("Catalog version adoption must stay on the same Catalog Log.");
    }
    catalogDefinitionId = catalog.id;
    catalogVersion = catalog.version;
    catalogStableKey = catalog.stableKey;
  }

  let targetKind = existing.targetKind;
  let assetId = existing.assetId;
  let spaceId = existing.spaceId;
  let unitId = existing.unitId;
  let targetDepartmentId = existing.targetDepartmentId;
  if (input.target) {
    const validated = await validateAttachmentTarget({
      client,
      facilityId: input.facilityId,
      departmentId,
      target: input.target,
    });
    targetKind = validated.targetKind;
    assetId = validated.assetId;
    spaceId = validated.spaceId;
    unitId = validated.unitId;
    targetDepartmentId = validated.targetDepartmentId;
  }

  const timingMode = input.timingMode ?? existing.timingMode;
  const dailyWindows =
    input.dailyWindows ??
    existing.dailyWindows.map((w) => ({
      label: w.label,
      startLocal: w.startLocal,
      endLocal: w.endLocal,
    }));
  const cycleStableKeys =
    input.cycleStableKeys ?? existing.cycleSelections.map((c) => c.cycleStableKey);
  const allowAdHoc = input.allowAdHoc ?? existing.allowAdHoc;
  const waiverAllowed = input.waiverAllowed ?? existing.waiverAllowed;
  const calendarCadence =
    input.calendarCadence !== undefined ? input.calendarCadence : existing.calendarCadence;
  const calendarDaysOfWeek = input.calendarDaysOfWeek ?? existing.calendarDaysOfWeek;
  const calendarDayOfMonth =
    input.calendarDayOfMonth !== undefined ? input.calendarDayOfMonth : existing.calendarDayOfMonth;
  const calendarDueTimeLocal =
    input.calendarDueTimeLocal !== undefined
      ? input.calendarDueTimeLocal
      : existing.calendarDueTimeLocal;

  if (timingMode === "DAILY_WINDOWS" && dailyWindows.length === 0 && !allowAdHoc) {
    throw new Error("DAILY_WINDOWS timing requires at least one window.");
  }
  if (timingMode === "CALENDAR" && calendarCadence === "WEEKLY" && calendarDaysOfWeek.length === 0) {
    throw new Error("Weekly calendar timing requires at least one weekday.");
  }
  if (
    timingMode === "CALENDAR" &&
    calendarCadence === "MONTHLY" &&
    (calendarDayOfMonth == null || calendarDayOfMonth < 1)
  ) {
    throw new Error("Monthly calendar timing requires a day of month.");
  }

  const localDisplayLabel =
    input.localDisplayLabel !== undefined
      ? input.localDisplayLabel?.trim() || null
      : existing.localDisplayLabel;
  const localInstructions =
    input.localInstructions !== undefined
      ? input.localInstructions?.trim() || null
      : existing.localInstructions;

  const existingSnap = snapshotFromRow(existing);
  const nextSnap = snapshotFromRow({
    timingMode,
    dailyWindows,
    cycleStableKeys,
    calendarCadence,
    calendarDaysOfWeek,
    calendarDayOfMonth,
    calendarDueTimeLocal,
    allowAdHoc,
    waiverAllowed,
    catalogDefinitionId,
    catalogVersion,
    departmentId,
    targetKind,
    assetId,
    spaceId,
    unitId,
    targetDepartmentId,
  });

  const classified = classifyAttachmentUpdate({
    effectiveFromKey: existingFromKey,
    todayKey,
    existing: existingSnap,
    next: nextSnap,
    localDisplayLabelChanged: localDisplayLabel !== existing.localDisplayLabel,
    localInstructionsChanged: localInstructions !== existing.localInstructions,
    existingStatus: existing.status,
    nextStatus: input.status ?? existing.status,
    existingEffectiveToKey: existingToKey,
  });

  const run = async (tx: Prisma.TransactionClient): Promise<UpdateLogAttachmentResult> => {
    await lockLogWrite(tx, "assignment", input.facilityId, existing.catalogStableKey);
    if (existing.status !== "ACTIVE") {
      // Do not resume or retire a predecessor via an old editor URL.
      const siblings = await tx.logAttachment.findMany({
        where: {
          id: { not: existing.id }, facilityId: existing.facilityId, departmentId: existing.departmentId,
          catalogStableKey: existing.catalogStableKey, targetKind: existing.targetKind,
          assetId: existing.assetId, spaceId: existing.spaceId, unitId: existing.unitId,
          targetDepartmentId: existing.targetDepartmentId,
        },
        select: { createdAt: true, effectiveFrom: true, status: true },
      });
      if (siblings.some((row) => row.status === "ACTIVE" || row.createdAt > existing.createdAt ||
          (row.createdAt.getTime() === existing.createdAt.getTime() && row.effectiveFrom > existing.effectiveFrom))) {
        throw new Error("A newer assignment exists. Open the current assignment in Build.");
      }
    }
    if (classified.mode === "CLOSE_ONLY") {
      await closeAttachmentSegment(tx, {
        id: existing.id,
        closeEffectiveToKey: classified.closeEffectiveToKey ?? todayKey,
        nextStatus: input.status ?? existing.status,
        existingEffectiveTo: existing.effectiveTo,
        existingRetiredAt: existing.retiredAt,
        existingStatus: existing.status,
        revision: existing.updatedAt,
      });
      const closed = await tx.logAttachment.findFirst({
        where: { id: existing.id },
        include: attachmentInclude,
      });
      if (!closed) throw new Error("Attachment not found.");
      return closed;
    }

    if (classified.mode === "SUCCESSOR") {
      const closeStatus: LogAttachmentStatus =
        existing.status === "RETIRED" ? "RETIRED" : "INACTIVE";
      await closeAttachmentSegment(tx, {
        id: existing.id,
        closeEffectiveToKey: classified.closeEffectiveToKey ?? todayKey,
        nextStatus: closeStatus,
        existingEffectiveTo: existing.effectiveTo,
        existingRetiredAt: existing.retiredAt,
        existingStatus: existing.status,
        revision: existing.updatedAt,
      });

      return createLogAttachment(tx, {
        facilityId: input.facilityId,
        session: input.session,
        departmentId,
        catalogDefinitionId,
        target: {
          kind: targetKind,
          assetId,
          spaceId,
          unitId,
          targetDepartmentId,
        },
        timingMode,
        dailyWindows,
        cycleStableKeys,
        calendarCadence,
        calendarDaysOfWeek,
        calendarDayOfMonth,
        calendarDueTimeLocal,
        allowAdHoc,
        waiverAllowed,
        localDisplayLabel,
        localInstructions,
        effectiveFromKey: existing.status !== "ACTIVE" && input.effectiveFromKey &&
          input.effectiveFromKey > (classified.successorFromKey ?? todayKey)
          ? input.effectiveFromKey
          : classified.successorFromKey ?? todayKey,
      });
    }

    const nextFromKey = input.effectiveFromKey ?? existingFromKey;
    if (nextFromKey !== existingFromKey || input.target) {
      const otherPlacements = await tx.logAttachment.findMany({
        where: {
          id: { not: existing.id },
          facilityId: input.facilityId,
          catalogStableKey,
          targetKind,
          assetId,
          spaceId,
          unitId,
          targetDepartmentId,
        },
        select: { effectiveFrom: true, effectiveTo: true },
      });
      if (otherPlacements.some((row) => attachmentRangesOverlap(
        {
          fromKey: toServiceDateKey(row.effectiveFrom),
          toKey: row.effectiveTo ? toServiceDateKey(row.effectiveTo) : null,
        },
        { fromKey: nextFromKey, toKey: existingToKey },
      ))) {
        throw new Error("Another Log placement already covers these service dates on this target.");
      }
    }

    const nextStatus = input.status ?? existing.status;
    const timingChanged =
      existingSnap.timingMode !== nextSnap.timingMode ||
      JSON.stringify(existingSnap.dailyWindows) !== JSON.stringify(nextSnap.dailyWindows) ||
      existingSnap.cycleStableKeys.join(",") !== nextSnap.cycleStableKeys.join(",") ||
      existingSnap.calendarCadence !== nextSnap.calendarCadence ||
      existingSnap.calendarDaysOfWeek.join(",") !== nextSnap.calendarDaysOfWeek.join(",") ||
      existingSnap.calendarDayOfMonth !== nextSnap.calendarDayOfMonth ||
      existingSnap.calendarDueTimeLocal !== nextSnap.calendarDueTimeLocal ||
      existingSnap.allowAdHoc !== nextSnap.allowAdHoc ||
      (existingSnap.waiverAllowed ?? false) !== (nextSnap.waiverAllowed ?? false) ||
      existing.catalogDefinitionId !== catalogDefinitionId;

    if (!timingChanged) {
      return tx.logAttachment.update({
        where: { id: existing.id, status: existing.status, updatedAt: existing.updatedAt, effectiveTo: existing.effectiveTo },
        data: {
          localDisplayLabel,
          localInstructions,
          waiverAllowed,
          status: nextStatus,
          departmentId,
          targetKind,
          assetId,
          spaceId,
          unitId,
          targetDepartmentId,
          effectiveFrom: input.effectiveFromKey
            ? facilityLocalDateToServiceDate(input.effectiveFromKey)
            : existing.effectiveFrom,
        },
        include: attachmentInclude,
      });
    }

    await tx.logAttachmentDailyWindow.deleteMany({ where: { attachmentId: existing.id } });
    await tx.logAttachmentCycleSelection.deleteMany({ where: { attachmentId: existing.id } });

    return tx.logAttachment.update({
      where: { id: existing.id, status: existing.status, updatedAt: existing.updatedAt, effectiveTo: existing.effectiveTo },
      data: {
        catalogDefinitionId,
        catalogStableKey,
        catalogVersion,
        departmentId,
        targetKind,
        assetId,
        spaceId,
        unitId,
        targetDepartmentId,
        timingMode,
        allowAdHoc,
        waiverAllowed,
        calendarCadence: timingMode === "CALENDAR" ? calendarCadence : null,
        calendarDaysOfWeek: timingMode === "CALENDAR" ? calendarDaysOfWeek : [],
        calendarDayOfMonth: timingMode === "CALENDAR" ? calendarDayOfMonth : null,
        calendarDueTimeLocal: timingMode === "CALENDAR" ? calendarDueTimeLocal : null,
        localDisplayLabel,
        localInstructions,
        status: nextStatus,
        retiredAt: nextStatus === "RETIRED" ? existing.retiredAt ?? new Date() : null,
        effectiveFrom: input.effectiveFromKey
          ? facilityLocalDateToServiceDate(input.effectiveFromKey)
          : existing.effectiveFrom,
        effectiveTo:
          input.effectiveToKey === undefined
            ? existing.effectiveTo
            : input.effectiveToKey
              ? facilityLocalDateToServiceDate(input.effectiveToKey)
              : null,
        dailyWindows: {
          create: dailyWindows.map((w, i) => ({
            id: cuidLike(),
            label: w.label,
            startLocal: w.startLocal,
            endLocal: w.endLocal,
            displaySequence: (i + 1) * 10,
          })),
        },
        cycleSelections: {
          create: cycleStableKeys.map((key, i) => ({
            id: cuidLike(),
            cycleStableKey: key,
            displaySequence: (i + 1) * 10,
          })),
        },
      },
      include: attachmentInclude,
    });
  };

  if ("$transaction" in client && typeof client.$transaction === "function") {
    return client.$transaction(run);
  }
  return run(client as Prisma.TransactionClient);
}

export async function adoptLogAttachmentCatalogVersion(
  client: Db,
  input: {
    facilityId: string;
    session?: DepartmentAccessSession;
    attachmentId: string;
    catalogDefinitionId?: string;
    todayKey?: string;
    now?: Date;
  },
) {
  requireFlag();
  const existing = await client.logAttachment.findFirst({
    where: { id: input.attachmentId, facilityId: input.facilityId },
    select: { catalogStableKey: true, catalogVersion: true, catalogDefinitionId: true, departmentId: true },
  });
  if (!existing) throw new Error("Attachment not found.");

  const ownerWhere = input.session
    ? await catalogFormsWhereForViewer(client, input.session, input.facilityId, existing.departmentId)
    : PLATFORM_CATALOG_OWNER;
  const latest =
    input.catalogDefinitionId
      ? await client.catalogLogDefinition.findUnique({ where: { id: input.catalogDefinitionId, AND: ownerWhere } })
      : await client.catalogLogDefinition.findFirst({
          where: { stableKey: existing.catalogStableKey, status: "PUBLISHED", AND: ownerWhere },
          orderBy: { version: "desc" },
        });
  if (!latest || latest.status !== "PUBLISHED") {
    throw new Error("Published Catalog version not found.");
  }
  if (latest.stableKey !== existing.catalogStableKey) {
    throw new Error("Catalog version adoption must stay on the same Catalog Log.");
  }
  if (latest.id === existing.catalogDefinitionId) {
    throw new Error("Already using this Catalog version.");
  }

  return updateLogAttachment(client, {
    facilityId: input.facilityId,
    attachmentId: input.attachmentId,
    session: input.session,
    catalogDefinitionId: latest.id,
    todayKey: input.todayKey,
    now: input.now,
  });
}
