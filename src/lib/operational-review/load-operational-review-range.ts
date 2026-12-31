import { loadDepartmentReportRecords } from "@/lib/audit/load-audit-records";
import type { AuditRecordSlot } from "@/lib/audit/audit-records";
/**
 * Public range Review loader. Validates, batch-loads facts, composes each day, then aggregates.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import type { AppRole } from "@/lib/access";

import {
  getFacilityServiceDate,
  loadFacilityTimezone,
  resolveFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";

import { composeOperationalReviewDay } from "./compose-operational-review-day";
import { composeOperationalReviewRange } from "./compose-operational-review-range";
import { loadOperationalReviewRangeFacts } from "./load-operational-review-range-facts";
import { isReviewServiceDateKey } from "./present-operational-review-day";
import { validateReviewRange, type ReviewRangeValidation } from "./service-date-range";
import type { OperationalReviewRangeViewModel } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

export async function loadOperationalReviewRange(input: {
  client: Db;
  facilityId: string;
  startServiceDate?: string | null;
  endServiceDate?: string | null;
  departmentId?: string | null;
  now?: Date;
  omitFacilityWideFacts?: boolean;
  includeRecordAudit?: boolean;
  viewerRole?: AppRole;
}): Promise<
  | { ok: true; model: OperationalReviewRangeViewModel; auditSlots?: AuditRecordSlot[] | null }
  | { ok: false; validation: Extract<ReviewRangeValidation, { ok: false }>; todayKey: string }
> {
  const now = input.now ?? new Date();
  const timezone = resolveFacilityTimezone(
    await loadFacilityTimezone(input.client as PrismaClient, input.facilityId),
  );
  const todayKey = toServiceDateKey(getFacilityServiceDate(timezone, now));
  const startRaw = input.startServiceDate?.trim() ?? "";
  const endRaw = input.endServiceDate?.trim() ?? "";
  if (
    (startRaw && !isReviewServiceDateKey(startRaw)) ||
    (endRaw && !isReviewServiceDateKey(endRaw))
  ) {
    return {
      ok: false,
      todayKey,
      validation: {
        ok: false,
        code: "invalid_dates",
        message: "Enter a start and end facility service date.",
      },
    };
  }
  const validation = validateReviewRange({
    start: startRaw || todayKey,
    end: endRaw || todayKey,
    todayKey,
  });
  if (!validation.ok) {
    return { ok: false, validation, todayKey };
  }

  // The internal department report needs all Record definitions for its summary.
  // The partner and facility views retain their own established read scope.
  const auditDepartment = input.includeRecordAudit && !input.omitFacilityWideFacts
    ? input.departmentId
    : null;
  const [{ factsByDate }, audit] = await Promise.all([
    loadOperationalReviewRangeFacts({
      client: input.client,
      facilityId: input.facilityId,
      startServiceDate: validation.start,
      endServiceDate: validation.end,
      keys: validation.keys,
      departmentId: input.departmentId,
      now,
      omitFacilityWideFacts: input.omitFacilityWideFacts,
      recordsProvided: Boolean(auditDepartment),
      viewerRole: input.viewerRole,
    }),
    auditDepartment
      ? loadDepartmentReportRecords(input.client, {
          facilityId: input.facilityId,
          departmentId: auditDepartment,
          viewerRole: input.viewerRole,
          fromDateKey: validation.start,
          toDateKey: validation.end,
          now,
        })
      : undefined,
  ]);

  const days = validation.keys.map((serviceDate) => {
    const facts = factsByDate.get(serviceDate);
    if (!facts) {
      throw new Error(`Missing Review facts for ${serviceDate}.`);
    }
    return composeOperationalReviewDay(
      facts,
      audit ? { ...audit, slots: audit.slots.filter((slot) => slot.serviceDate === serviceDate) } : audit,
    );
  });

  return {
    ok: true,
    auditSlots: audit?.slots ?? null,
    model: composeOperationalReviewRange({
      days,
      startServiceDate: validation.start,
      endServiceDate: validation.end,
      todayKey,
    }),
  };
}
