import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UnitHierarchyRole } from "@prisma/client";

import {
  ASSET_CSV_TEMPLATE,
  exportAssetsCsv,
  parseAssetImportCsv,
  planAssetImport,
  type AssetImportCatalog,
} from "./asset-import";
import { requireBulkImportAuthority } from "./authority";

function catalog(overrides?: Partial<AssetImportCatalog>): AssetImportCatalog {
  return {
    units: [
      {
        id: "f1",
        name: "Floor 1",
        hierarchyRole: UnitHierarchyRole.FLOOR,
        parentUnitId: null,
        isActive: true,
      },
      {
        id: "n1",
        name: "1A - Naval Park",
        hierarchyRole: UnitHierarchyRole.NEIGHBORHOOD,
        parentUnitId: "f1",
        isActive: true,
      },
    ],
    spaces: [
      {
        id: "sp1",
        unitId: "n1",
        name: "Servery",
        isActive: true,
      },
    ],
    departments: [
      { id: "d1", name: "Dietary", key: "DIETARY", isActive: true },
    ],
    responsibilities: [{ unitId: "n1", departmentId: "d1", kind: "PRIMARY" }],
    assets: [],
    assetOpsEnabled: true,
    ...overrides,
  };
}

describe("asset import CSV parse", () => {
  it("template has headers only; sample rows require explicit upload", () => {
    assert.equal(ASSET_CSV_TEMPLATE.trim().split("\n").length, 1);
    assert.match(ASSET_CSV_TEMPLATE, /^name\*,equipmentType\*,floor\*,wing\*,/);
    const parsed = parseAssetImportCsv(ASSET_CSV_TEMPLATE);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) assert.match(parsed.error, /data rows/);
  });

  it("accepts a wing column, including the required-column asterisk", () => {
    const csv = `name*,equipmentType*,floor*,wing*,assetCode
Walk-in Cooler,Refrigerator,Floor 1,1A - Naval Park,TV-COOL-01
`;
    const parsed = parseAssetImportCsv(csv);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.rows[0]!.neighborhood, "1A - Naval Park");
    assert.equal(parsed.rows[0]!.name, "Walk-in Cooler");
  });
});

describe("asset import plan", () => {
  it("resolves human-readable locations and plans creates", () => {
    const csv = `name,equipmentType,floor,neighborhood,space,assetCode,department,status
Walk-in Cooler,Refrigerator,Floor 1,1A - Naval Park,Servery,TV-COOL-01,Dietary,OPERATIONAL
`;
    const parsed = parseAssetImportCsv(csv);
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    const plan = planAssetImport(parsed.rows, catalog());
    assert.equal(plan.createCount, 1);
    assert.equal(plan.rows[0]!.unitId, "n1");
    assert.equal(plan.rows[0]!.spaceId, "sp1");
    assert.equal(plan.canConfirm, true);
  });

  it("rejects missing / ambiguous / inactive locations", () => {
    const cat = catalog({
      units: [
        {
          id: "f1",
          name: "Floor 1",
          hierarchyRole: UnitHierarchyRole.FLOOR,
          parentUnitId: null,
          isActive: true,
        },
        {
          id: "f9",
          name: "Floor 9",
          hierarchyRole: UnitHierarchyRole.FLOOR,
          parentUnitId: null,
          isActive: false,
        },
        {
          id: "n1",
          name: "1A - Naval Park",
          hierarchyRole: UnitHierarchyRole.NEIGHBORHOOD,
          parentUnitId: "f1",
          isActive: true,
        },
      ],
    });
    const csv = `name,equipmentType,floor,neighborhood,space
A,Fridge,Missing Floor,1A - Naval Park,Servery
B,Fridge,Floor 9,1A - Naval Park,Servery
C,Fridge,Floor 1,Missing Nbh,Servery
D,Fridge,Floor 1,1A - Naval Park,Missing Space
`;
    const parsed = parseAssetImportCsv(csv);
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    const plan = planAssetImport(parsed.rows, cat);
    assert.ok(plan.counts.invalidRows >= 4);
    assert.ok(plan.issues.some((i) => /not found/i.test(i.message)));
    assert.ok(plan.issues.some((i) => /inactive/i.test(i.message)));
  });

  it("skips exact asset code / serial matches and conflicts on serial mismatch", () => {
    const cat = catalog({
      assets: [
        {
          id: "a1",
          assetCode: "TV-COOL-01",
          name: "Walk-in Cooler",
          equipmentType: "Refrigerator",
          serialNumber: "SN-1",
          facilityAssetNumber: null,
          unitId: "n1",
          spaceId: "sp1",
          status: "OPERATIONAL",
        },
        {
          id: "a2",
          assetCode: "OTHER",
          name: "Different",
          equipmentType: "Oven",
          serialNumber: "SN-CONFLICT",
          facilityAssetNumber: null,
          unitId: "n1",
          spaceId: null,
          status: "OPERATIONAL",
        },
      ],
    });
    const csv = `name,equipmentType,floor,neighborhood,space,assetCode,serialNumber
Walk-in Cooler,Refrigerator,Floor 1,1A - Naval Park,Servery,TV-COOL-01,
New Thing,Oven,Floor 1,1A - Naval Park,Servery,,SN-CONFLICT
`;
    const parsed = parseAssetImportCsv(csv);
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    const plan = planAssetImport(parsed.rows, cat);
    assert.equal(plan.rows[0]!.status, "skip");
    assert.equal(plan.rows[1]!.status, "conflict");
    assert.equal(plan.canConfirm, false);
  });

  it("rejects invalid asset status and department", () => {
    const csv = `name,equipmentType,floor,neighborhood,status,department
A,Fridge,Floor 1,1A - Naval Park,RETIRED,Dietary
B,Fridge,Floor 1,1A - Naval Park,OPERATIONAL,NoSuchDept
`;
    const parsed = parseAssetImportCsv(csv);
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    const plan = planAssetImport(parsed.rows, catalog());
    assert.ok(plan.issues.some((i) => i.field === "status"));
    assert.ok(plan.issues.some((i) => i.field === "department"));
  });

  it("previews missing/ambiguous defaults, Plant preference and conflicting stable identifiers", () => {
    const parsed=parseAssetImportCsv("name,equipmentType,floor,neighborhood,assetCode,serialNumber\nCooler,Fridge,Floor 1,1A - Naval Park,COOL-1,SN-1\n");
    assert.ok(parsed.ok);if(!parsed.ok)return;
    assert.equal(planAssetImport(parsed.rows,catalog({responsibilities:[]})).rows[0]!.action,"none");
    const departments=[...catalog().departments,{id:"d2",key:"CUSTOM",name:"Other",isActive:true}];
    const responsibilities=[{unitId:"n1",departmentId:"d1",kind:"PRIMARY"},{unitId:"n1",departmentId:"d2",kind:"PRIMARY"}];
    assert.equal(planAssetImport(parsed.rows,catalog({departments,responsibilities})).rows[0]!.action,"none");
    departments[1]!.key="PLANT";
    assert.equal(planAssetImport(parsed.rows,catalog({departments,responsibilities})).rows[0]!.departmentId,"d2");
    assert.equal(planAssetImport(parsed.rows,catalog({foreignAssetCodes:["COOL-1"]})).rows[0]!.action,"none");
    const a={id:"a1",assetCode:"COOL-1",name:"Cooler",equipmentType:"Fridge",serialNumber:null,facilityAssetNumber:null,unitId:"n1",spaceId:null,status:"OPERATIONAL"};
    const b={...a,id:"a2",assetCode:"OTHER",serialNumber:"SN-1"};
    assert.match(planAssetImport(parsed.rows,catalog({assets:[a]})).rows[0]!.errors.map(x=>x.reason).join(" "),/stable identifiers disagree/);
    assert.match(planAssetImport(parsed.rows,catalog({assets:[a,b]})).rows[0]!.errors.map(x=>x.reason).join(" "),/different Assets/);
    assert.match(planAssetImport(parsed.rows,catalog({assets:[{...a,departmentId:"d2"}]})).rows[0]!.errors.map(x=>x.reason).join(" "),/different Department/);
  });

  it("same-file duplicate asset codes skip safely", () => {
    const csv = `name,equipmentType,floor,neighborhood,assetCode
Asset A,Fridge,Floor 1,1A - Naval Park,CODE-1
Asset B,Fridge,Floor 1,1A - Naval Park,CODE-1
`;
    const parsed = parseAssetImportCsv(csv);
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    const plan = planAssetImport(parsed.rows, catalog());
    assert.equal(plan.createCount, 1);
    assert.ok(plan.rows.some((r) => r.status === "skip"));
  });
});

describe("asset current export", () => {
  it("exports headers only when no assets exist", () => {
    const csv = exportAssetsCsv(catalog());
    assert.equal(csv.trim().split("\n").length, 1);
    assert.match(csv, /^name\*,equipmentType\*,floor\*,wing\*,/);
  });

  it("exports active assets with path names and skips retired rows; re-import skips identities", () => {
    const populated = catalog({
      assets: [
        {
          id: "a1",
          departmentId: "d1",
          assetCode: "TV-COOL-01",
          name: "Walk-in Cooler",
          equipmentType: "Refrigerator",
          serialNumber: null,
          facilityAssetNumber: null,
          unitId: "n1",
          spaceId: "sp1",
          status: "OPERATIONAL",
          manufacturer: null,
          model: null,
          criticality: "ROUTINE",
          notes: "=NOTE",
          description: null,
          retiredAt: null,
        },
        {
          id: "a2",
          departmentId: "d1",
          assetCode: "TV-OLD-01",
          name: "Retired Oven",
          equipmentType: "Oven",
          serialNumber: null,
          facilityAssetNumber: null,
          unitId: "n1",
          spaceId: "sp1",
          status: "RETIRED",
          retiredAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      ],
    });
    const csv = exportAssetsCsv(populated);
    assert.match(csv, /Walk-in Cooler/);
    assert.match(csv, /1A - Naval Park/);
    assert.match(csv, /'=NOTE/);
    assert.doesNotMatch(csv, /Retired Oven/);
    const parsed = parseAssetImportCsv(csv);
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    const plan = planAssetImport(parsed.rows, populated);
    assert.equal(plan.createCount, 0);
    assert.ok(plan.rows.every((row) => row.action === "skip" || row.status === "skip"));
  });
});

describe("asset import authority", () => {
  it("requires SUPERVISOR+ and denies Quick PIN", () => {
    assert.throws(
      () =>
        requireBulkImportAuthority(
          {
            uid: "u",
            authKind: "user",
            authMethod: "PASSWORD",
            role: "STAFF",
            name: "S",
            email: "s@x.com",
            facilityId: "f",
          } as never,
          "SUPERVISOR",
        ),
      /Insufficient/i,
    );
    assert.throws(
      () =>
        requireBulkImportAuthority(
          {
            uid: "u",
            authKind: "user",
            authMethod: "QUICK_PIN",
            role: "MANAGER",
            name: "M",
            email: "m@x.com",
            facilityId: "f",
          } as never,
          "SUPERVISOR",
        ),
      /Quick PIN/i,
    );
  });
});
