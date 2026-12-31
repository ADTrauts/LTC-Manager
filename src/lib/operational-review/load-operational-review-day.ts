import { loadDepartmentReportRecords } from "@/lib/audit/load-audit-records";
import type { AuditRecordSlot } from "@/lib/audit/audit-records";
/**
 * Public single-day Review loader. One batched facts read, then compose.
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
import { loadOperationalReviewDayFacts } from "./load-operational-review-day-facts";
import { isReviewServiceDateKey } from "./present-operational-review-day";
import type { OperationalReviewDayFacts, OperationalReviewDayViewModel } from "./types";

type Db = PrismaClient | Prisma.TransactionClient;

export async function loadOperationalReviewDay(input: {
  client: Db;
  facilityId: string;
  serviceDate?: string | null;
  departmentId?: string | null;
  now?: Date;
  omitFacilityWideFacts?: boolean;
  includeRecordAudit?: boolean;
  viewerRole?: AppRole;
}): Promise<{
  facts: OperationalReviewDayFacts;
  model: OperationalReviewDayViewModel;
  auditSlots?: AuditRecordSlot[] | null;
}> {
  const now = input.now ?? new Date();
  let serviceDate = input.serviceDate?.trim() ?? "";
  if (!isReviewServiceDateKey(serviceDate)) {
    const timezone = resolveFacilityTimezone(
      await loadFacilityTimezone(input.client as PrismaClient, input.facilityId),
    );
    serviceDate = toServiceDateKey(getFacilityServiceDate(timezone, now));
  }

  // The internal department report needs all Record definitions for its summary.
  // The partner and facility views retain their own established read scope.
  const auditDepartment = input.includeRecordAudit && !input.omitFacilityWideFacts
    ? input.departmentId
    : null;
  const [facts, audit] = await Promise.all([
    loadOperationalReviewDayFacts({
      client: input.client,
      facilityId: input.facilityId,
      serviceDate,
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
          fromDateKey: serviceDate,
          toDateKey: serviceDate,
          now,
        })
      : undefined,
  ]);

  return {
    facts,
    model: composeOperationalReviewDay(facts, audit),
    auditSlots: audit?.slots ?? null,
  };
}
