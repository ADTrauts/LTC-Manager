import { facilityLocalDateToServiceDate } from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";
import { loadPlanningCoverageDay } from "../coverage-expectations/load-planning-day";
import { planningAssignmentTemplates } from "./load-templates";

import { activeAssignmentWindowScope } from "./enforce-overlap";
import { datedResponsibilityWindowsOverlap, resolveCoverageAssignmentWindow } from "./responsibility-window";
import { suggestEmployeeForPosition } from "./build-assignment-suggestions";
import { coverageActualFromBoard, coverageItemFulfillment } from "./build-assignment-fulfillment";
import type { AssignmentBoardEmployee, AssignmentBoardEntry } from "./types";
import type { TemplatePreview, TemplatePreviewPosition } from "./template-types";

export type LoadTemplatePreviewInput = {
  templateId: string;
  facilityId: string;
  departmentId: string;
  serviceDate: string;
};

export async function loadAssignmentTemplatePreview(
  input: LoadTemplatePreviewInput,
  boardEmployees: AssignmentBoardEmployee[],
  boardAssignments: AssignmentBoardEntry[],
): Promise<TemplatePreview> {
  const day = await loadPlanningCoverageDay(prisma, { ...input, serviceDateKey: input.serviceDate });
  const template = planningAssignmentTemplates(day).find(row => row.id === input.templateId);
  function unavailable(templateName: string, warning: string): TemplatePreview {
    return {
      templateId: input.templateId,
      templateName,
      serviceDate: input.serviceDate,
      operationInstanceId: null,
      operationLabel: null,
      positions: [],
      totalRequired: 0,
      alreadyFilled: 0,
      unfilled: 0,
      warnings: [warning],
    };
  }

  if (!template) {
    return unavailable("Template not found", "No applicable published Coverage requirement for this service date and place.");
  }

  const operationInstanceId: string | null = null;
  const operationLabel: string | null = null;

  const activeAssignments = boardAssignments.filter(
    (a) => (a.status === "PLANNED" || a.status === "ACTIVE") && !day.isCalledOff(a.employeeId,
      a.startsAt ? new Date(a.startsAt) : null, a.endsAt ? new Date(a.endsAt) : null),
  );

  const actuals = activeAssignments.map(coverageActualFromBoard);
  const serviceDate = facilityLocalDateToServiceDate(input.serviceDate);
  const employeeIds = boardEmployees.map(employee => employee.id);
  const [qualifications, commitments] = await Promise.all([
    prisma.employeeOperationalRoleQualification.findMany({
      where: { facilityId: input.facilityId, departmentId: input.departmentId, status: "ACTIVE", employeeId: { in: employeeIds } },
      select: { employeeId: true, roleKey: true },
    }),
    prisma.operationalAssignment.findMany({
      where: { ...activeAssignmentWindowScope(input.facilityId, serviceDate), employeeId: { in: employeeIds } },
      select: { employeeId: true, serviceDate: true, startsAt: true, endsAt: true, status: true },
    }),
  ]);
  const qualified = new Set(qualifications.map(row => `${row.employeeId}:${row.roleKey}`));

  const positions: TemplatePreviewPosition[] = [];
  const warnings: string[] = [];
  const alreadySuggestedIds = new Set<string>();
  let alreadyFilled = 0;

  for (const item of template.items) {
    const fill = coverageItemFulfillment(item, actuals);
    let window: ReturnType<typeof resolveCoverageAssignmentWindow>;
    try {
      window = resolveCoverageAssignmentWindow(input.serviceDate, item, day.timezone);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Review the selected Cycle and Assignment hours.";
      return unavailable(template.name, `Review the published hours for ${item.roleLabel} in ${template.name}. ${reason}`);
    }
    const proposed = { serviceDate, ...window };
    const overlapping = commitments.filter(row => datedResponsibilityWindowsOverlap(proposed, row, day.timezone));
    const eligible = boardEmployees.filter(employee =>
      qualified.has(`${employee.id}:${item.roleKey}`) && !fill.matchingEmployees.has(employee.id) &&
      !day.isCalledOff(employee.id, window.startsAt, window.endsAt));
    for (let i = 0; i < item.requiredCount; i++) {
      const isFilled = i < fill.filledCount;
      const existing = fill.commonAssignments[i];

      const suggestion = isFilled
        ? null
        : suggestEmployeeForPosition({
            roleKey: item.roleKey,
            unitId: item.unitId,
            scheduledEmployees: eligible.map(employee => ({ ...employee, hasCallDown: false })),
            existingAssignments: overlapping,
            alreadySuggestedIds,
          });

      if (suggestion) {
        alreadySuggestedIds.add(suggestion.employeeId);
      }
      if (isFilled) alreadyFilled++;

      positions.push({
        itemId: item.id,
        cycleStableKey: item.cycleStableKey,
        roleKey: item.roleKey,
        roleLabel: item.roleLabel,
        unitId: item.unitId,
        unitName: item.unitName,
        spaceId: item.spaceId, spaceName: item.spaceName, spaceUnitId: item.spaceUnitId,
        startsAtLocal: item.startsAtLocal,
        endsAtLocal: item.endsAtLocal,
        notes: item.notes,
        positionIndex: i,
        isFilled,
        assignedEmployeeId: existing?.employeeId ?? null,
        assignedEmployeeName: existing ? `Employee ${existing.employeeId.slice(-4)}` : null,
        existingAssignmentId: existing?.id ?? null,
        suggestedEmployeeId: suggestion?.employeeId ?? null,
        suggestedEmployeeName: suggestion?.employeeName ?? null,
        suggestedReason: suggestion?.reason ?? (isFilled ? null : "No eligible employee found"),
      });
    }
  }

  const totalRequired = positions.length;
  const unfilled = totalRequired - alreadyFilled - positions.filter((p) => !p.isFilled && p.suggestedEmployeeId).length;

  return {
    selectionRevision: template.selectionRevision,
    templateId: template.id,
    templateName: template.name,
    serviceDate: input.serviceDate,
    operationInstanceId,
    operationLabel,
    positions,
    totalRequired,
    alreadyFilled,
    unfilled: Math.max(0, unfilled),
    warnings,
  };
}
