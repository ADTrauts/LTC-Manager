import { createHash } from "node:crypto";
import type { PlanningCoverageDay } from "../coverage-expectations/load-planning-day";
import type { TemplateView } from "./template-types";

/** Room projections of one Unit need represent one placement per applicable Period. */
export function planningAssignmentTemplates(day: PlanningCoverageDay): TemplateView[] {
  const roomsByItem = new Map<string, Map<string | null, string[]>>();
  for (const { space, expectations } of day.locations) {
    for (const slot of expectations) {
      const sourceId = slot.sourceItemId!;
      const periods = roomsByItem.get(sourceId) ?? new Map<string | null, string[]>();
      const rooms = periods.get(slot.cycleStableKey) ?? [];
      if (space.id !== null) rooms.push(space.id);
      periods.set(slot.cycleStableKey, rooms);
      roomsByItem.set(sourceId, periods);
    }
  }
  return day.templates.flatMap(template => {
    const revision = createHash("sha256");
    revision.update(JSON.stringify([template.id, template.version, day.facilityId, day.departmentId, day.serviceDateKey, day.timezone]));
    for (const cycle of day.cycles.values()) {
      if (cycle.calendarApproval) revision.update(JSON.stringify(["calendar", cycle.calendarApproval.id]));
    }
    const items = template.items.flatMap(item => Array.from(roomsByItem.get(item.id) ?? [], ([key, spaces]) => {
      const cycle = key === null ? undefined : day.cycles.get(key);
      const window = key === null ? undefined : day.windows.get(key);
      revision.update(JSON.stringify([item.id, item.requiredCount, item.roleKey, item.unitId, item.spaceId, item.startsAtLocal,
        item.endsAtLocal, cycle?.id, cycle?.version, window?.startsAt, window?.endsAt, spaces]));
      return {
        id: item.id, roleKey: item.roleKey, roleLabel: item.roleLabel, requiredCount: item.requiredCount,
        unitId: item.unitId, unitName: item.unit?.name ?? null,
        spaceId: item.spaceId, spaceName: item.space?.name ?? null, spaceUnitId: item.space?.unitId ?? null,
        startsAtLocal: item.startsAtLocal, endsAtLocal: item.endsAtLocal, sortOrder: item.sortOrder, notes: item.notes,
        governingTimezone: cycle?.calendarApproval?.timezone,
        applicableSpaceIds: spaces, cycleStableKey: key, cycleStartsAt: window?.startsAt?.toISOString() ?? null,
        cycleEndsAt: window?.endsAt?.toISOString() ?? null,
      };
    }));
    if (!items.length) return [];
    return [{
      id: template.id, name: template.name, description: template.description, isActive: template.isActive,
      departmentId: template.departmentId, departmentKey: template.department.key, operationDefinitionId: null,
      operationLabel: null, workShiftId: template.workShiftId, workShiftName: template.workShift?.name ?? null,
      status: template.status, effectiveFrom: template.effectiveFrom?.toISOString().slice(0, 10) ?? null,
      effectiveTo: template.effectiveTo?.toISOString().slice(0, 10) ?? null, items,
      totalPositions: items.reduce((count, item) => count + item.requiredCount, 0),
      selectionRevision: revision.digest("hex"),
    }];
  });
}
