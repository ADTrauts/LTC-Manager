/**
 * Unscheduled follow-up entry against an existing canonical evidence record.
 * Reuses the originating LogAttachment. Standards come from that record's snapshot.
 */

import { parseInspectionSections } from "./inspection-score";
import { parseCalculations, parseRepeatingGroups } from "./template-structure";
import { attachmentWhereOn } from "./effective-from";
import type { OperationalEvidenceFieldType, PrismaClient } from "@prisma/client";

import { parseCatalogEvidenceRules, type CatalogEvidenceRule } from "./evidence-rules";
import { formatEvidenceFieldDisplay } from "./evidence-field-display";
import { readDisplaySnapshot } from "./snapshot";
import { resolveAttachmentTargetLabel } from "./target-labels";

export type CanonicalRecheckForm = {
  recordId: string;
  facilityId: string;
  departmentId: string;
  attachmentId: string;
  displayName: string;
  catalogDefinitionName: string;
  catalogVersion: number;
  targetLabel: string;
  originalValueLabel: string;
  originalAtLabel: string;
  expectedRangeLabel: string | null;
  catalogInstructions: string | null;
  localInstructions: string | null;
  fields: Array<{
    fieldKey: string;
    label: string;
    fieldType: OperationalEvidenceFieldType;
    isRequired: boolean;
    displaySequence: number;
    helpText: string | null;
    unitLabel: string | null;
    minNumber: number | null;
    maxNumber: number | null;
    allowedSelections: string[];
    correctiveActionTrigger: boolean;
    correctiveActionRequired: boolean;
  }>;
  rules: CatalogEvidenceRule[];
  purposeType: string;
  sections: ReturnType<typeof parseInspectionSections>;
  passingScore: number | null;
  criticalFailureForcesFailure: boolean;
  repeatingGroups: ReturnType<typeof parseRepeatingGroups>;
  calculations: ReturnType<typeof parseCalculations>;
};

export async function loadCanonicalRecheckForm(input: {
  client: PrismaClient;
  facilityId: string;
  recordId: string;
  serviceDate: Date;
}): Promise<CanonicalRecheckForm | null> {
  const origin = await input.client.operationalEvidenceRecord.findFirst({
    where: { id: input.recordId, facilityId: input.facilityId },
    select: {
      id: true,
      facilityId: true,
      departmentId: true,
      logAttachmentId: true,
      outOfStandard: true,
      occurredAt: true,
      templateSnapshotJson: true,
      values: {
        orderBy: { fieldKey: "asc" },
        select: {
          fieldKey: true, groupKey: true, rowKey: true, rowSequence: true, outOfStandard: true, label: true,
          fieldType: true,
          valueText: true,
          valueNumber: true,
          valueBoolean: true,
          valueSelections: true,
        },
      },
    },
  });
  if (!origin?.logAttachmentId || !origin.outOfStandard) return null;

  const attachment = await input.client.logAttachment.findFirst({
    where: {
      id: origin.logAttachmentId,
      facilityId: input.facilityId,
      departmentId: origin.departmentId,
      catalogDefinition: { status: "PUBLISHED" },
      ...attachmentWhereOn(input.serviceDate),
    },
    select: { id: true, departmentId: true },
  });
  if (!attachment || attachment.departmentId !== origin.departmentId) return null;

  const snapshot = readDisplaySnapshot(origin.templateSnapshotJson);
  if (!snapshot) return null;

  const target =
    (await resolveAttachmentTargetLabel(input.client, {
      facilityId: input.facilityId,
      targetKind: snapshot.attachment.targetKind,
      assetId:
        snapshot.attachment.target.kind === "ASSET" ? snapshot.attachment.target.assetId : null,
      spaceId:
        snapshot.attachment.target.kind === "SPACE" ? snapshot.attachment.target.spaceId : null,
      unitId: snapshot.attachment.target.kind === "UNIT" ? snapshot.attachment.target.unitId : null,
      targetDepartmentId:
        snapshot.attachment.target.kind === "DEPARTMENT"
          ? snapshot.attachment.target.departmentId
          : null,
    }))?.title ?? "Target";

  // Use the flagged value's own column and the submitted version, not the first field alphabetically.
  const originalValue = origin.values.slice().sort((a, b) =>
    Number(b.outOfStandard) - Number(a.outOfStandard) ||
    Number(b.valueNumber != null) - Number(a.valueNumber != null) ||
    (a.rowSequence ?? 0) - (b.rowSequence ?? 0))[0];
  const group = snapshot.catalog.repeatingGroups?.find((g) => g.groupKey === originalValue?.groupKey);
  const primary = originalValue?.groupKey
    ? group?.columns.find((column) => column.columnKey === originalValue.fieldKey)
    : snapshot.catalog.fields.find((field) => field.fieldKey === originalValue?.fieldKey);
  const expectedRangeLabel =
    primary && (primary.minNumber != null || primary.maxNumber != null)
      ? primary.minNumber != null && primary.maxNumber != null
        ? `${primary.minNumber}${primary.unitLabel ?? ""}–${primary.maxNumber}${primary.unitLabel ?? ""}`
        : primary.minNumber != null
          ? `≥ ${primary.minNumber}${primary.unitLabel ?? ""}`
          : `≤ ${primary.maxNumber}${primary.unitLabel ?? ""}`
      : null;

  return {
    recordId: origin.id,
    facilityId: origin.facilityId,
    departmentId: origin.departmentId,
    attachmentId: attachment.id,
    displayName: snapshot.attachment.localDisplayLabel?.trim() || snapshot.catalog.name,
    catalogDefinitionName: snapshot.catalog.name,
    catalogVersion: snapshot.catalog.version,
    targetLabel: target,
    originalValueLabel: originalValue ? [
      group ? `${group.label} · row ${originalValue.rowSequence}` : null, primary?.label ?? originalValue.label,
      formatEvidenceFieldDisplay({ ...originalValue, unitLabel: primary?.unitLabel }),
    ].filter(Boolean).join(" · ") : "Recorded",
    originalAtLabel: origin.occurredAt.toLocaleString(),
    expectedRangeLabel,
    catalogInstructions: snapshot.catalog.instructions,
    localInstructions: snapshot.attachment.localInstructions,
    fields: snapshot.catalog.fields.map((field) => ({ ...field })),
    rules: parseCatalogEvidenceRules(snapshot.catalog.rules),
    purposeType: snapshot.catalog.purposeType,
    sections: parseInspectionSections(snapshot.catalog.sections ?? []),
    passingScore: snapshot.catalog.passingScore ?? null,
    criticalFailureForcesFailure: snapshot.catalog.criticalFailureForcesFailure === true,
    repeatingGroups: parseRepeatingGroups(snapshot.catalog.repeatingGroups),
    calculations: parseCalculations(snapshot.catalog.calculations),
  };
}
