import { catalogAssignmentReview, type CatalogAssignView } from "./catalog-assign-model";
import assert from "node:assert/strict";
import test from "node:test";

import {
  CATALOG_UNASSIGN_NOTICE,
  computeCatalogAssignDiff,
  includeUnitInCatalogAssign,
  parseTargetAssignKey,
  targetAssignKey,
} from "./catalog-assign";

test("target keys round-trip and reject floors-as-kinds", () => {
  assert.equal(targetAssignKey("SPACE", "room-1"), "SPACE:room-1");
  assert.deepEqual(parseTargetAssignKey("SPACE:room-1"), { kind: "SPACE", id: "room-1" });
  assert.equal(parseTargetAssignKey("OPERATIONAL_TYPE:dept-1:servery"), null);
  assert.equal(parseTargetAssignKey("FACILITY:x"), null);
  assert.equal(parseTargetAssignKey("FLOOR:x"), null);
  assert.equal(parseTargetAssignKey("UNIT:"), null);
});

test("assign diff adds new checks and retires unchecked live attachments", () => {
  const diff = computeCatalogAssignDiff({
    selectedKeys: ["SPACE:a", "SPACE:c"],
    liveAssignments: [
      { key: "SPACE:a", attachmentId: "att-a" },
      { key: "SPACE:b", attachmentId: "att-b" },
    ],
  });
  assert.deepEqual(diff.addKeys, ["SPACE:c"]);
  assert.deepEqual(diff.remove, [{ key: "SPACE:b", attachmentId: "att-b" }]);
});

test("unassign copy tells the user records stay in the Log Book", () => {
  assert.match(CATALOG_UNASSIGN_NOTICE, /no longer be required/i);
  assert.match(CATALOG_UNASSIGN_NOTICE, /Log Book/);
});

test("floors and buildings are grouping only unless already assigned", () => {
  assert.equal(
    includeUnitInCatalogAssign({
      hierarchyRole: "FLOOR",
      parentUnitId: null,
      alreadyAssigned: false,
    }),
    false,
  );
  assert.equal(
    includeUnitInCatalogAssign({
      hierarchyRole: "BUILDING",
      parentUnitId: null,
      alreadyAssigned: false,
    }),
    false,
  );
  assert.equal(
    includeUnitInCatalogAssign({
      hierarchyRole: "STAGED",
      parentUnitId: "floor-1",
      alreadyAssigned: false,
    }),
    false,
  );
  assert.equal(
    includeUnitInCatalogAssign({
      hierarchyRole: "NEIGHBORHOOD",
      parentUnitId: "floor-1",
      alreadyAssigned: false,
    }),
    true,
  );
  assert.equal(
    includeUnitInCatalogAssign({
      hierarchyRole: "FLOOR",
      parentUnitId: null,
      alreadyAssigned: true,
    }),
    true,
  );
});

test("manager review binds the same adds and removals across tabs, assignments, dates and scopes", () => {
  const view: CatalogAssignView = {
    catalogStableKey: "x", catalogName: "Room cleaning", catalogDefinitionId: "x1",
    recommendedCadenceLabel: "Daily", timingSummary: "Daily", usingRecommendedSchedule: true,
    catalogNeedsSetup: false, catalogNeedsSetupReason: null, effectiveFromKey: "2026-12-31",
    effectiveLabel: "Tomorrow", categories: [{ kind: "SPACE", label: "Rooms", targets: [{
      kind: "SPACE", id: "b", key: "SPACE:b", label: "Room B", groupLabel: "North",
      departmentId: "d", departmentName: "EVS", proposedTiming: "Morning", assigned: false,
      suggested: false, disabled: false, disabledReason: null, attachmentId: null,
    }] }],
  };
  const reviewed = { addKeys: ["SPACE:b"], remove: [{ key: "SPACE:a", attachmentId: "old" }] };
  const stamp = catalogAssignmentReview(view, reviewed);
  assert.equal(stamp, catalogAssignmentReview(structuredClone(view), reviewed));
  assert.notEqual(stamp, catalogAssignmentReview(view, { ...reviewed, remove: [] }));
  assert.notEqual(stamp, catalogAssignmentReview(view, { ...reviewed, remove: [...reviewed.remove, {key:"ASSET:z", attachmentId:"third"}] }));
  assert.notEqual(stamp, catalogAssignmentReview(view, { ...reviewed, remove: [{key:"SPACE:a", attachmentId:"replacement"}] }));
  assert.notEqual(stamp, catalogAssignmentReview({ ...view, effectiveFromKey: "2027-01-01" }, reviewed));
  assert.notEqual(stamp, catalogAssignmentReview({ ...view, catalogDefinitionId: "x2" }, reviewed));
  for (const change of [{departmentId:"other"}, {proposedTiming:"Evening"}, {groupLabel:"South"}]) {
    const altered = structuredClone(view);
    Object.assign(altered.categories[0]!.targets[0]!, change);
    assert.notEqual(stamp, catalogAssignmentReview(altered, reviewed));
  }
});
