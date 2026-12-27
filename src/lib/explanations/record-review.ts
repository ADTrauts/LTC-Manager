import type { OperationalEvidenceRecord, PrismaClient } from "@prisma/client";

import { hasAtLeastRole } from "@/lib/access";
import type { FacilitySession } from "@/lib/auth";
import type { DepartmentAccess } from "@/lib/department-authority/access";
import { whereForOperationPeriod, withOperatorPeriod, type OperatorPeriodWhere } from "@/lib/department-authority/operator-period";
import { mapEvidenceStateToProductState } from "@/lib/logs-architecture/due-state";
import { buildLogRequirementKey } from "@/lib/logs-architecture/requirement-key";
import type { LogRequirement } from "@/lib/logs-architecture/types";
import type { EvidenceAuthorityDecision } from "@/lib/operational-evidence/evidence-authority";
import { facilityLocalDateToServiceDate, getFacilityServiceDate, toServiceDateKey } from "@/lib/operational-time/service-date";
import { isValidIanaTimezone } from "@/lib/operational-time/resolve-facility-timezone";
import { authorizeRoute } from "@/lib/route-registry/authorize";
import { recordExecutionClosed } from "@/lib/timeline/project-record";

import { readExplanationEvidence, type ExplanationEvidence } from "./evidence";

/** Supplied by the server's current Records projection, never by a client or a model. */
export type RecordSlot = Pick<LogRequirement,
  | "facilityId" | "departmentId" | "operationalDateKey" | "requirementKey"
  | "attachmentId" | "attachmentStableKey" | "catalogStableKey" | "catalogVersion"
  | "scheduleKind" | "cycleStableKey" | "windowStartLocal" | "windowEndLocal" | "target"
  | "recordId" | "recordStatus" | "productState" | "needsSupervisorReview"
>;

type RecordObservation = Pick<OperationalEvidenceRecord,
  | "id" | "status" | "templateVersion" | "occurredAt" | "recordedAt"
  | "logAttachmentId" | "attachmentStableKey" | "templateStableKey" | "scheduleKind"
  | "requirementKey" | "logRequirementKey" | "cycleStableKey" | "windowStartLocal" | "windowEndLocal"
  | "synchronizedAt" | "updatedAt" | "unitId" | "spaceId" | "assetId"
>;

type ReviewFacts = {
  productState: RecordSlot["productState"];
  employeeWorkClosed: boolean;
  needsSupervisorReview: boolean;
};

type RecordSource = {
  kind: "record";
  href: string;
  serviceDate: string;
  timeZone: string;
  occurredAt: string;
  recordedAt: string;
  revision: string;
  templateVersion: number;
};

export type RecordReviewEvidence = ExplanationEvidence<ReviewFacts, RecordSource>;

export type RecordReference = Pick<RecordSlot, "facilityId" | "departmentId" | "operationalDateKey" | "recordId">;

type Scope = { href: string; timeZone: string; period: OperatorPeriodWhere };

export type RecordReaders = {
  now: () => Date;
  session: () => Promise<FacilitySession | null>;
  activeDepartment: (session: FacilitySession) => Promise<string | null>;
  canonical: (slot: RecordReference) => Promise<boolean>;
  access: (session: FacilitySession, departmentId: string) =>
    Promise<Pick<DepartmentAccess, "mode" | "departmentId" | "operatingModel" | "operatorPeriodId"> | null>;
  authority: (session: FacilitySession, facilityId: string, departmentId: string) =>
    Promise<Pick<EvidenceAuthorityDecision, "canViewDepartment" | "canViewLogBook">>;
  timeZone: (facilityId: string) => Promise<string | null>;
  db: Pick<PrismaClient, "operationalEvidenceRecord">;
};

/**
 * Narrow read after Log Book and Department checks. Query by the complete slot rather
 * than the requested id alone so a second submission cannot silently win a tie.
 */
function readScheduledRecord(db: RecordReaders["db"], slot: RecordSlot, period: OperatorPeriodWhere) {
  return db.operationalEvidenceRecord.findMany({
    where: withOperatorPeriod({
      facilityId: slot.facilityId,
      departmentId: slot.departmentId,
      operationalDate: facilityLocalDateToServiceDate(slot.operationalDateKey),
      // Match the same candidates as Records, then verify both identities below.
      OR: [{ logRequirementKey: slot.requirementKey }, { requirementKey: slot.requirementKey }],
      followsRecordId: null,
    }, period),
    take: 2,
    select: {
      id: true, status: true, templateVersion: true,
      logAttachmentId: true, attachmentStableKey: true, templateStableKey: true, scheduleKind: true,
      requirementKey: true, logRequirementKey: true, cycleStableKey: true,
      windowStartLocal: true, windowEndLocal: true,
      occurredAt: true, recordedAt: true, updatedAt: true, synchronizedAt: true,
      unitId: true, spaceId: true, assetId: true,
    },
  });
}

function sameTarget(slot: RecordSlot, row: RecordObservation): boolean {
  const target = slot.target;
  switch (target.kind) {
    case "ASSET": return row.assetId === target.assetId;
    case "SPACE": return row.spaceId === target.spaceId;
    case "UNIT": return row.unitId === target.unitId;
    case "DEPARTMENT": return target.departmentId === slot.departmentId && !row.unitId && !row.assetId && !row.spaceId;
    case "FACILITY": return false;
  }
}

function sameSlot(slot: RecordSlot, row: RecordObservation): boolean {
  return row.requirementKey === slot.requirementKey && row.logRequirementKey === slot.requirementKey &&
    row.logAttachmentId === slot.attachmentId && row.attachmentStableKey === slot.attachmentStableKey &&
    row.templateStableKey === slot.catalogStableKey && row.scheduleKind === slot.scheduleKind &&
    row.cycleStableKey === slot.cycleStableKey && row.windowStartLocal === slot.windowStartLocal &&
    row.windowEndLocal === slot.windowEndLocal;
}

function isCurrentDay(slot: RecordReference, timeZone: string, now: Date): boolean {
  return slot.operationalDateKey === toServiceDateKey(getFacilityServiceDate(timeZone, now));
}

export async function authorizeRecordReview(slot: RecordReference, readers: RecordReaders): Promise<Scope | null> {
  const session = await readers.session();
  if (!session || session.scopeKind !== "facility" || session.accessKind != null ||
      session.authKind !== "user" || session.authMethod !== "PASSWORD" ||
      !hasAtLeastRole(session.role, "SUPERVISOR") || session.facilityId !== slot.facilityId ||
      !slot.departmentId || !slot.recordId || !/^[a-zA-Z0-9_-]+$/.test(slot.recordId)) return null;

  if (await readers.activeDepartment(session) !== slot.departmentId) return null;
  const access = await readers.access(session, slot.departmentId);
  if (access?.departmentId !== slot.departmentId || access.mode !== "MANAGE") return null;
  const vendor = access.operatingModel === "CONTRACTED";
  if (vendor ? !access.operatorPeriodId : access.operatingModel !== "FACILITY_OPERATED") return null;
  const period = whereForOperationPeriod({
    vendorPeriodId: vendor ? access.operatorPeriodId : null,
    facilityPeriodIds: !vendor && access.operatorPeriodId ? [access.operatorPeriodId] : [],
  });
  const authority = await readers.authority(session, session.facilityId, slot.departmentId);
  if (!authority.canViewDepartment || !authority.canViewLogBook) return null;

  const timeZone = await readers.timeZone(session.facilityId);
  if (!timeZone || !isValidIanaTimezone(timeZone) || !isCurrentDay(slot, timeZone, readers.now())) return null;
  const canonicalLogsEnabled = await readers.canonical(slot);
  const href = `/staffing/logs/records/${slot.recordId}`;
  if (!canonicalLogsEnabled || authorizeRoute({
    pathname: href, role: session.role, sessionScope: session.scopeKind,
    authKind: session.authKind, featureFlags: { canonicalLogsEnabled },
  }).outcome !== "ALLOW") return null;
  return { href, timeZone, period };
}

/** Verify one scheduled Record. Dashboard severity and a missing row are never evidence. */
export function readRecordReviewEvidence(
  slot: RecordSlot,
  readers: RecordReaders,
  expectedRevision?: string,
): Promise<RecordReviewEvidence> {
  return readExplanationEvidence<Scope, RecordObservation[], ReviewFacts, RecordSource>({
    now: readers.now,
    authorize: async () => {
      if (!slot.facilityId || slot.scheduleKind === "AD_HOC" || slot.target.kind === "FACILITY" ||
          !slot.attachmentId || !slot.attachmentStableKey || !slot.catalogStableKey ||
          slot.requirementKey !== buildLogRequirementKey(slot)) return null;
      return authorizeRecordReview(slot, readers);
    },
    read: ({ period }) => readScheduledRecord(readers.db, slot, period),
    project: ({ timeZone, href }, rows, observedAt) => {
      const row = rows[0];
      if (!row || !rows.some(item => item.id === slot.recordId && sameTarget(slot, item))) {
        return { state: "denied" };
      }
      if (rows.length !== 1 || !sameSlot(slot, row) || !row.synchronizedAt) return { state: "partial" };
      if (!isCurrentDay(slot, timeZone, observedAt) || row.templateVersion !== slot.catalogVersion ||
          row.status !== slot.recordStatus || (expectedRevision !== undefined &&
            expectedRevision !== row.updatedAt.toISOString())) return { state: "stale" };

      const times = [row.occurredAt, row.recordedAt, row.synchronizedAt, row.updatedAt];
      if (times.some(time => !Number.isFinite(time.getTime()) || time > observedAt) ||
          row.updatedAt < row.recordedAt || row.synchronizedAt < row.recordedAt || row.occurredAt > row.recordedAt) return { state: "partial" };

      const state = mapEvidenceStateToProductState(row.status);
      if (state.productState !== slot.productState || state.needsSupervisorReview !== slot.needsSupervisorReview) {
        return { state: "stale" };
      }
      return {
        state: "verified",
        facts: { ...state, employeeWorkClosed: recordExecutionClosed(state.productState) },
        source: {
          kind: "record", href, serviceDate: slot.operationalDateKey, timeZone,
          occurredAt: row.occurredAt.toISOString(), recordedAt: row.recordedAt.toISOString(),
          revision: row.updatedAt.toISOString(), templateVersion: row.templateVersion,
        },
      };
    },
  });
}
