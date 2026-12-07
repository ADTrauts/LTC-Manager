import { lockCalendarBoard } from "@/lib/calendar-activation/establishment";
import { assertCalendarBoardCurrent } from "@/lib/calendar-activation/governing";
import { prisma } from "@/lib/prisma";
import { runSerializableTransaction } from "@/lib/setup-imports/transaction";
import { facilityLocalDateToServiceDate, loadFacilityTimezone } from "@/lib/operational-time";
import { getRoleDefinition, isRoleValidForDepartment } from "@/lib/scheduling/assignment-roles";
import { loadPlanningCoverageDay } from "../coverage-expectations/load-planning-day";
import { planningAssignmentTemplates } from "./load-templates";
import { coverageItemFulfillment } from "./build-assignment-fulfillment";
import { requireAssignmentEligibility } from "@/lib/employee-operational-qualifications/assignment-eligibility";
import { writeAssignmentChangeAttention } from "./assignment-change";
import { loadCoverageSlotSnapshot } from "../coverage-episodes/observe";
import { processNotificationOutboxAfterCommit } from "@/lib/notifications/live-publishers";
import { ensureAssignmentPlan } from "./assignment-plan";
import { lockEmployeeAssignmentDay, assertNoOverlappingActiveAssignments } from "./enforce-overlap";
import { resolveAssignmentLocationWrites, replaceAssignmentLocations, requireAssignmentLocationScope } from "./location-scope";
import { resolveCoverageAssignmentWindow } from "./responsibility-window";
import type { ApplyTemplateResult, TemplatePreviewPosition } from "./template-types";

export type ApplyTemplateInput = {
  facilityId: string; departmentId: string; departmentKey: string; serviceDate: string;
  positions: TemplatePreviewPosition[]; createdByUserId: string | null;
  templateId?: string;
  expectedSelection?: string;
};

/** Apply effective published Coverage. Canonical persisted items supply the role and place. */
export async function applyAssignmentTemplate(input: ApplyTemplateInput): Promise<ApplyTemplateResult> {
  const serviceDate = facilityLocalDateToServiceDate(input.serviceDate);
  const pending = input.positions.flatMap(position => {
    const employeeId = position.suggestedEmployeeId ?? position.assignedEmployeeId;
    return employeeId && !position.isFilled && !position.existingAssignmentId ? [{ employeeId, position }] : [];
  });
  if (!pending.length) return { created: 0, skipped: input.positions.length, warnings: [] };

  let committed: { created: number; outboxIds: Array<string | null> };
  try {
    committed = await runSerializableTransaction(prisma, async tx => {
      // Lock competing applications before counting open positions. Acquire employee locks in consistent order.
      const board = { facilityId: input.facilityId, departmentId: input.departmentId, serviceDateKey: input.serviceDate };
      await lockCalendarBoard(tx, board);
      await assertCalendarBoardCurrent(tx, board);
      for (const employeeId of [...new Set(pending.map(row => row.employeeId))].sort()) {
        await lockEmployeeAssignmentDay(tx, employeeId, input.serviceDate);
      }
      const timezone = await loadFacilityTimezone(tx, input.facilityId);
      const day = await loadPlanningCoverageDay(tx, { ...input, serviceDateKey: input.serviceDate, facilityTimezone: timezone });
      const templates = planningAssignmentTemplates(day).filter(t => !input.templateId || t.id === input.templateId);
      if (input.expectedSelection && (templates.length !== 1 || templates[0].selectionRevision !== input.expectedSelection)) {
        throw new Error("Published Coverage changed. Review the Assignment board before applying.");
      }
      const items = templates.flatMap(template => template.items);
      let created = 0;
      const outboxIds: Array<string | null> = [];
      for (const { employeeId, position } of pending) {
        const item = items.find(row => row.id === position.itemId && (row.cycleStableKey ?? null) === (position.cycleStableKey ?? null));
        if (!item || !Number.isInteger(position.positionIndex) || position.positionIndex < 0 || position.positionIndex >= item.requiredCount) {
          throw new Error("Coverage is no longer applicable to this position. Review the Assignment board.");
        }
        const role = getRoleDefinition(item.roleKey);
        if (!role || !isRoleValidForDepartment(item.roleKey, input.departmentKey)) throw new Error("Coverage role does not belong to this Department.");
        await requireAssignmentEligibility(tx, { facilityId: input.facilityId, departmentId: input.departmentId,
          employeeId, roleKey: item.roleKey, canOverride: false });
        const existing = await tx.operationalAssignment.findMany({ where: { facilityId: input.facilityId,
          departmentId: input.departmentId, serviceDate, roleKey: item.roleKey,
          status: { in: ["PLANNED", "ACTIVE"] } }, include: { locations: true } });
        const actuals = existing.filter(row => !day.isCalledOff(row.employeeId, row.startsAt, row.endsAt)).map(row => ({
          id: row.id, employeeId: row.employeeId, status: row.status, roleKey: row.roleKey, unitId: row.unitId,
          coveredSpaceIds: row.locations.map(location => location.unitSpaceId), startsAt: row.startsAt, endsAt: row.endsAt,
        }));
        const fill = coverageItemFulfillment(item, actuals);
        if (fill.filledCount >= item.requiredCount || fill.matchingEmployees.has(employeeId)) continue;
        const locations = await resolveAssignmentLocationWrites(tx, { facilityId: input.facilityId,
          departmentId: input.departmentId, unitId: item.unitId, unitSpaceIds: item.spaceId ? [item.spaceId] : [] });
        await requireAssignmentLocationScope(tx, { facilityId: input.facilityId, departmentId: input.departmentId,
          unitId: item.unitId, spaceIds: locations.map(row => row.unitSpaceId) });
        const { startsAt, endsAt } = resolveCoverageAssignmentWindow(input.serviceDate, item, timezone);
        if (day.isCalledOff(employeeId, startsAt, endsAt)) throw new Error("The suggested employee called off. Review the Assignment board.");
        await assertNoOverlappingActiveAssignments(tx, { facilityId: input.facilityId, employeeId, serviceDate, startsAt, endsAt, timezone });
        const plan = await ensureAssignmentPlan(tx, { facilityId: input.facilityId, departmentId: input.departmentId,
          serviceDateKey: input.serviceDate, actorUserId: input.createdByUserId });
        if (plan.status === "CLOSED") throw new Error("Reopen the closed Assignment plan before applying Coverage.");
        const coverageBefore = await loadCoverageSlotSnapshot(tx, { facilityId: input.facilityId,
          departmentId: input.departmentId, serviceDateKey: input.serviceDate });
        const assignment = await tx.operationalAssignment.create({ data: { facilityId: input.facilityId,
          departmentId: input.departmentId, employeeId, planId: plan.id, serviceDate, roleKey: item.roleKey,
          roleLabel: role.label, unitId: item.spaceId ? item.spaceUnitId ?? null : item.unitId, templateItemId: item.id, startsAt, endsAt,
          source: "COVERAGE", notes: item.notes, createdByUserId: input.createdByUserId } });
        await replaceAssignmentLocations(tx, assignment.id, locations);
        const attention = await writeAssignmentChangeAttention(tx, { assignmentId: assignment.id,
          facilityId: input.facilityId, departmentId: input.departmentId, employeeId,
          serviceDate, subjectLabel: role.label, unitId: assignment.unitId, spaceId: item.spaceId, coverageBefore,
          event: { assignmentId: assignment.id, planId: plan.id, facilityId: input.facilityId,
            departmentId: input.departmentId, employeeId, eventType: "CREATED", actorUserId: input.createdByUserId,
            toStatus: "PLANNED", summary: `Published Coverage applied: ${role.label}`,
            newValuesJson: JSON.stringify({ templateItemId: item.id, spaceId: item.spaceId, unitId: item.unitId, roleKey: item.roleKey }) } });
        outboxIds.push(attention.assignmentOutboxId, ...attention.coverageOutboxIds);
        created++;
      }
      return { created, outboxIds };
    }, { maxWait: 10_000, timeout: 30_000, retryEvent: "assignment.coverage.transaction_retry" });
  } catch (error) {
    // Database and connection errors can include internal query text. Ask the
    // manager to refresh before retrying, including after an uncertain commit.
    const warning = error instanceof Error && !error.name.startsWith("Prisma")
      ? error.message
      : "Refresh the Assignment board to check which positions are filled, then retry the open positions.";
    return { created: 0, skipped: input.positions.length, warnings: [warning] };
  }
  const warnings: string[] = [];
  for (const id of committed.outboxIds) {
    try { await processNotificationOutboxAfterCommit(id); }
    catch { warnings.push("Assignments were saved. Notification delivery is pending."); }
  }
  return { created: committed.created, skipped: input.positions.length - committed.created, warnings };
}
