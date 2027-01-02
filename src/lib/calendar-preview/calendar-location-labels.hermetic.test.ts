import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  applyCalendarLocationLabels,
  calendarHierarchyContext,
  type CalendarHierarchyUnit,
  type CalendarPlaceLabelInput,
} from "./calendar-location-labels";

function units(rows: CalendarHierarchyUnit[]): Map<string, CalendarHierarchyUnit> {
  return new Map(rows.map((row) => [row.id, row]));
}

const tree = units([
  { id: "b1", name: "Main building", hierarchyRole: "BUILDING", parentUnitId: null },
  { id: "f1", name: "Floor 1", hierarchyRole: "FLOOR", parentUnitId: "b1" },
  { id: "f2", name: "Floor 2", hierarchyRole: "FLOOR", parentUnitId: "b1" },
  { id: "n-a", name: "1A - Naval Park", hierarchyRole: "NEIGHBORHOOD", parentUnitId: "f1" },
  { id: "n-b", name: "1B - Lighthouse", hierarchyRole: "NEIGHBORHOOD", parentUnitId: "f1" },
  { id: "n-c", name: "2A - Harbor", hierarchyRole: "NEIGHBORHOOD", parentUnitId: "f2" },
  { id: "kitchen", name: "Main Kitchen", hierarchyRole: null, parentUnitId: null },
]);

describe("calendar location labels", () => {
  it("keeps unique stored names, including a standalone kitchen", () => {
    const places: CalendarPlaceLabelInput[] = [
      { kind: "UNIT", id: "kitchen", name: "Main Kitchen", unitId: "kitchen" },
      { kind: "SPACE", id: "office", name: "Diet Office", unitId: "kitchen" },
      { kind: "SPACE", id: "s-a", name: "Servery", unitId: "n-a" },
    ];
    assert.deepEqual(applyCalendarLocationLabels(places, tree), [
      "Main Kitchen",
      "Diet Office",
      "Servery",
    ]);
  });

  it("adds neighborhood context when the same room name appears in several neighborhoods", () => {
    const places: CalendarPlaceLabelInput[] = [
      { kind: "SPACE", id: "s-a", name: "Servery", unitId: "n-a" },
      { kind: "SPACE", id: "s-b", name: "Servery", unitId: "n-b" },
      { kind: "SPACE", id: "s-c", name: "Servery", unitId: "n-c" },
      { kind: "SPACE", id: "office", name: "Diet Office", unitId: "kitchen" },
    ];
    assert.deepEqual(applyCalendarLocationLabels(places, tree), [
      "1A - Naval Park · Servery",
      "1B - Lighthouse · Servery",
      "2A - Harbor · Servery",
      "Diet Office",
    ]);
  });

  it("adds floor context when neighborhood names still leave identical room labels", () => {
    const sameNeighborhoodName = units([
      { id: "f1", name: "Floor 1", hierarchyRole: "FLOOR", parentUnitId: null },
      { id: "f2", name: "Floor 2", hierarchyRole: "FLOOR", parentUnitId: null },
      { id: "n1", name: "West", hierarchyRole: "NEIGHBORHOOD", parentUnitId: "f1" },
      { id: "n2", name: "West", hierarchyRole: "NEIGHBORHOOD", parentUnitId: "f2" },
    ]);
    const places: CalendarPlaceLabelInput[] = [
      { kind: "SPACE", id: "s1", name: "Servery", unitId: "n1" },
      { kind: "SPACE", id: "s2", name: "Servery", unitId: "n2" },
    ];
    assert.deepEqual(applyCalendarLocationLabels(places, sameNeighborhoodName), [
      "Floor 1 · West · Servery",
      "Floor 2 · West · Servery",
    ]);
  });

  it("keeps a missing-parent duplicate readable without exposing an internal id", () => {
    const places: CalendarPlaceLabelInput[] = [
      { kind: "SPACE", id: "space-secret-aaa111", name: "Servery", unitId: null },
      { kind: "SPACE", id: "space-secret-bbb222", name: "Servery", unitId: "missing-parent" },
    ];
    const labels = applyCalendarLocationLabels(places, tree);
    assert.deepEqual(labels, ["Servery", "Servery"]);
    assert.equal(labels.some((label) => /secret|aaa111|bbb222|missing-parent/.test(label)), false);
  });

  it("does not repeat a neighborhood name that already matches the room", () => {
    const places: CalendarPlaceLabelInput[] = [
      { kind: "UNIT", id: "n-a", name: "Resident meals", unitId: "n-a" },
      { kind: "SPACE", id: "n-a", name: "Resident meals", unitId: "n-a" },
    ];
    const named = units([
      { id: "n-a", name: "Resident meals", hierarchyRole: "NEIGHBORHOOD", parentUnitId: null },
    ]);
    assert.deepEqual(applyCalendarLocationLabels(places, named), [
      "Resident meals",
      "Resident meals",
    ]);
  });

  it("does not use unauthorized sibling rooms when deciding whether a name is unique", () => {
    const authorized: CalendarPlaceLabelInput[] = [
      { kind: "SPACE", id: "s-a", name: "Servery", unitId: "n-a" },
    ];
    assert.deepEqual(applyCalendarLocationLabels(authorized, tree), ["Servery"]);
    assert.deepEqual(calendarHierarchyContext("n-a", tree), {
      neighborhoodName: "1A - Naval Park",
      floorName: "Floor 1",
    });
  });
});
