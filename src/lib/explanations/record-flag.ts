import type { OperationalEvidenceRecord, Prisma } from "@prisma/client";

import { loadPublishedCyclesForLogsOnDate } from "@/lib/canonical-logs/load-published-cycles-for-logs";
import { resolveLogRequirementsForAttachment } from "@/lib/canonical-logs/resolve-log-requirements";
import { withOperatorPeriod } from "@/lib/department-authority/operator-period";
import { facilityLocalDateToServiceDate } from "@/lib/operational-time/service-date";

import {
  authorizeRecordReview, readRecordReviewEvidence,
  type RecordReaders, type RecordReference, type RecordReviewEvidence,
} from "./record-review";

export type FlagTarget = RecordReference & Pick<OperationalEvidenceRecord, "status" | "logAttachmentId" | "followsRecordId"> & {
  revision: string;
};

export type RecordFlag = { revision: string; evidence: RecordReviewEvidence | null };

/** Only the prior display revision comes from the URL. The signed-in page supplies the target. */
export async function readRecordFlag(
  target: FlagTarget,
  requested: string | string[] | undefined,
  readers: RecordReaders & { db: Prisma.TransactionClient },
): Promise<RecordFlag | null> {
  const { recordId, facilityId, departmentId, operationalDateKey, status, logAttachmentId, revision } = target;
  if (!recordId || !logAttachmentId || target.followsRecordId ||
      (status !== "NEEDS_REVIEW" && status !== "COMPLETED_WITH_CORRECTIVE_ACTION")) return null;

  let inScope = false;
  try {
    const scope = await authorizeRecordReview(target, readers);
    if (!scope) return null;
    const record = await readers.db.operationalEvidenceRecord.findFirst({
      where: withOperatorPeriod<Prisma.OperationalEvidenceRecordWhereInput>({
        id: recordId, facilityId, departmentId, logAttachmentId, followsRecordId: null,
        operationalDate: facilityLocalDateToServiceDate(operationalDateKey),
        scheduleKind: { not: "AD_HOC" }, logRequirementKey: { not: null },
      }, scope.period),
      select: { id: true, requirementKey: true, logRequirementKey: true, status: true, updatedAt: true },
    });
    if (!record) return null;
    if (requested === undefined) return { revision, evidence: null };
    inScope = true;
    if (requested !== revision || record.updatedAt.toISOString() !== revision || record.status !== status) {
      return { revision, evidence: { state: "stale" } };
    }

    const attachment = await readers.db.logAttachment.findFirst({
      // A successor can mark today’s segment inactive before its effective end.
      // Match Run Logs and let the resolver check the inclusive date range.
      where: { id: logAttachmentId, facilityId, departmentId, status: { not: "RETIRED" } },
      include: {
        dailyWindows: { orderBy: { displaySequence: "asc" } },
        cycleSelections: { orderBy: { displaySequence: "asc" } },
        catalogDefinition: {
          select: { id: true, name: true, purposeType: true, status: true, stableKey: true, version: true },
        },
      },
    });
    if (!attachment || attachment.catalogDefinition.stableKey !== attachment.catalogStableKey ||
        attachment.catalogDefinition.version !== attachment.catalogVersion) {
      return { revision, evidence: { state: "stale" } };
    }
    const publishedCycles = attachment.timingMode === "OPERATIONAL_CYCLE"
      ? await loadPublishedCyclesForLogsOnDate({
          client: readers.db, facilityId, departmentId, operationalDateKey, timezone: scope.timeZone,
        })
      : [];
    const matches = resolveLogRequirementsForAttachment({
      attachment: {
        ...attachment, localInstructions: null,
        catalogDefinition: { ...attachment.catalogDefinition, fields: [], instructions: null },
      },
      operationalDateKey, facilityTimezone: scope.timeZone, now: readers.now(),
      publishedCycles, existingRecords: [record],
    }).filter(slot => slot.recordId === recordId && slot.requirementKey === record.requirementKey);
    if (matches.length !== 1) return { revision, evidence: { state: "partial" } };

    // Recheck scope at the final evidence read and detect another submission for the same slot.
    const evidence = await readRecordReviewEvidence(matches[0], readers, revision);
    return evidence.state === "denied" ? null : { revision, evidence };
  } catch {
    // Optional explanation failures must never block the underlying Record.
    return inScope ? { revision, evidence: { state: "unavailable" } } : null;
  }
}
