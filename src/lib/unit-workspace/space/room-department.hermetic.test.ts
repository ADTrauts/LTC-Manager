import assert from "node:assert/strict";
import test from "node:test";
import type { DepartmentAccessMode } from "@/lib/department-authority/access";
import { chooseRoomDepartment, roomDeviceAllows } from "./room-department";

const food = { id: "food", key: "DIETARY", name: "Food and Nutrition" };
const plant = { id: "plant", key: "PLANT", name: "Plant" };
const evs = { id: "evs", key: "EVS", name: "Environmental Services" };
const cafe = { id: "cafe", key: "CAFETERIA", name: "Cafeteria Dining" };
function choose(
  assigned: string[], selectedId: string | null = null,
  mode: DepartmentAccessMode = "VIEW", candidates = [plant, food],
) {
  const access = new Map(candidates.map(({ id }) => [
    id, { departmentId: id, mode: id === food.id ? mode : "MANAGE" as const },
  ]));
  return chooseRoomDepartment({ assignedIds: new Set(assigned), candidates, access, selectedId });
}

test("one room-only assignment beats policy coverage in either order", () => {
  for (const candidates of [[plant, food], [food, plant], [food, food, plant]]) {
    assert.deepEqual(choose(["food"], null, "VIEW", candidates), {
      kind: "open", department: food, readOnly: true,
    });
  }
});

test("only explicitly assigned departments are inferred, including Cafeteria", () => {
  assert.deepEqual(choose(["cafe"], null, "VIEW", [plant, cafe]), {
    kind: "open", department: cafe, readOnly: false,
  });
  assert.deepEqual(choose(["plant"]), { kind: "open", department: plant, readOnly: false });
  assert.deepEqual(choose([], null, "VIEW", [plant]), { kind: "setup", departmentId: plant.id });
});

test("summary, revoked and absent departments do not fall back to Plant", () => {
  for (const mode of ["SUMMARY", "NONE"] as const) {
    assert.deepEqual(choose(["food"], null, mode), { kind: "closed" });
    assert.deepEqual(choose(["food"], "food", mode), { kind: "closed" });
  }
  assert.deepEqual(choose(["food"], null, "VIEW", [plant]), { kind: "closed" });
  assert.deepEqual(choose([], null, "VIEW", []), { kind: "closed" });
});

test("an explicit permitted choice stays on that team, including a Plant policy view", () => {
  assert.deepEqual(choose(["food"], "plant"), { kind: "open", department: plant, readOnly: false });
  assert.deepEqual(choose(["food"], "evs"), { kind: "closed" });
  assert.deepEqual(choose([], "food"), { kind: "closed" });
  assert.deepEqual(choose(["evs"], "food"), { kind: "closed" });
  assert.deepEqual(choose([], null, "MANAGE", [food]), { kind: "closed" });
});

test("two permitted assignments require a choice with no hard-coded team preference", () => {
  for (const candidates of [[plant, evs, food], [food, evs, plant]]) {
    assert.deepEqual(choose(["food", "evs"], null, "VIEW", candidates), {
      kind: "choose", departments: [{ id: evs.id, name: evs.name }, { id: food.id, name: food.name }],
    });
    assert.deepEqual(choose(["food", "evs"], null, "SUMMARY", candidates), {
      kind: "open", department: evs, readOnly: false,
    });
  }
});

test("a missing or inconsistent access result never gives room access", () => {
  const access = new Map([["food", { departmentId: "evs", mode: "MANAGE" as const }]]);
  const input = { candidates: [food], selectedId: null, assignedIds: new Set(["food"]), access };
  assert.deepEqual(chooseRoomDepartment(input), { kind: "closed" });
  access.clear();
  assert.deepEqual(chooseRoomDepartment(input), { kind: "closed" });
});

test("shared rooms keep the chosen EVS assignment in either projection order", () => {
  for (const group of [[food, evs, plant], [evs, food, evs, plant]]) {
    assert.deepEqual(choose(["food", "evs"], "evs", "VIEW", group), {
      kind: "open", department: evs, readOnly: false,
    });
    assert.deepEqual(choose(["food"], "evs", "VIEW", group), { kind: "closed" });
    assert.deepEqual(choose(["food", "evs"], "food", "NONE", group), { kind: "closed" });
  }
});

test("one Cafeteria installation needs no other product", () => {
  assert.deepEqual(choose(["cafe"], "cafe", "VIEW", [cafe]), {
    kind: "open", department: cafe, readOnly: false,
  });
  assert.deepEqual(choose(["food"], "cafe", "VIEW", [cafe]), { kind: "closed" });
});

test("a bound PIN requires the correct facility, current device and destination", () => {
  const device = { facilityId: "f", deviceFacilityId: "f", activeUnitId: "u", deviceUnitId: "u" };
  assert.equal(roomDeviceAllows(device), true);
  assert.equal(roomDeviceAllows({ ...device, requestedUnitId: "u" }), true);
  assert.equal(roomDeviceAllows({ ...device, deviceFacilityId: "other" }), false);
  assert.equal(roomDeviceAllows({ ...device, activeUnitId: null }), false);
  assert.equal(roomDeviceAllows({ ...device, requestedUnitId: "other" }), false);
  assert.equal(roomDeviceAllows({ ...device, deviceUnitId: undefined, requestedUnitId: "other" }), true);
});
