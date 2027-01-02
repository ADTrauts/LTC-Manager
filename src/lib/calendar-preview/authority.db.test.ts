import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";

import type { FacilitySession, PartnerFacilitySession } from "@/lib/auth";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import {
  coverageLineageBelongsToPreview,
  loadPreviewAccess,
  PreviewAccessError,
  recordCreatedByPreviewOperator,
  type PreviewSession,
} from "./authority";

const url = process.env.VERIFY_DATABASE_URL;
if (url) assertDisposableDatabaseUrl(url);
const skip = url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.";
const now = new Date("2026-12-03T23:30:00Z"); // December 4, 13:30 in Kiritimati.
const date = (key: string) => new Date(key + "T00:00:00Z");
const start = date("2020-01-01");

async function withDb(body: (db: PrismaClient) => Promise<void>) {
  const oldCda = process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED;
  const oldBilling = process.env.BILLING_ENTITLEMENTS_ENABLED;
  process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = "true";
  process.env.BILLING_ENTITLEMENTS_ENABLED = "true";
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    await body(db);
  } finally {
    for (const [key, value] of [
      ["CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED", oldCda],
      ["BILLING_ENTITLEMENTS_ENABLED", oldBilling],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await db.$disconnect();
  }
}

async function fixture(db: PrismaClient) {
  const facility = await db.facility.create({
    data: {
      displayName: "CAL-04 authority " + randomUUID(),
      timezone: "Pacific/Kiritimati",
      organization: { create: { name: "Test owner" } },
    },
  });
  const facilityId = facility.id;
  const department = await db.department.create({
    data: { facilityId, key: "DIETARY", name: "Food and Nutrition" },
  });
  const departmentId = department.id;
  const billing = await db.facilityBilling.create({ data: { facilityId } });
  const entitlement = await db.facilityDepartmentEntitlement.create({
    data: { facilityId, facilityBillingId: billing.id, departmentId, departmentKey: "DIETARY" },
  });
  const role = await db.role.upsert({
    where: { key: "MANAGER" },
    update: {},
    create: { key: "MANAGER", name: "Manager" },
  });
  const user = await db.user.create({
    data: { facilityId, roleId: role.id, displayName: "Manager", email: randomUUID() + "@example.test" },
  });
  const grant = await db.userFacilityAccess.create({
    data: { facilityId, userId: user.id, rolePeriods: { create: { startsAt: start, roleKey: "MANAGER" } } },
  });
  const employee = await db.employee.create({
    data: {
      facilityId,
      userId: user.id,
      firstName: "Department",
      lastName: "Manager",
      roleType: "MANAGER",
      primaryDepartmentId: departmentId,
    },
  });
  const session: FacilitySession = {
    scopeKind: "facility",
    authKind: "user",
    authMethod: "PASSWORD",
    facilityId,
    role: "MANAGER",
    uid: user.id,
    name: user.displayName,
    email: user.email,
    sessionVersion: user.sessionVersion,
  };
  const read = (who: PreviewSession = session, target?: string, deptId = departmentId) =>
    db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return loadPreviewAccess(tx, who, deptId, target, now);
      },
      { isolationLevel: "RepeatableRead" },
    );
  return { facility, facilityId, departmentId, entitlement, session, grant, employee, read };
}

async function addOccurrence(
  db: PrismaClient,
  f: Awaited<ReturnType<typeof fixture>>,
  label: string,
  states: ("PUBLISHED" | "DRAFT" | "CANCELLED")[],
) {
  const id = randomUUID();
  await db.facilityDateOccurrence.create({
    data: {
      id,
      facilityId: f.facilityId,
      classificationKey: id,
      currentRevision: states.length,
      revisions: {
        create: states.map((status, i) => ({
          number: i + 1,
          status,
          action: status === "DRAFT" ? "DRAFT" : status === "PUBLISHED" ? "PUBLISH" : "CANCEL",
          serviceDate: date("2026-12-05"),
          governingTimezone: f.facility.timezone,
          actorUserId: f.session.uid,
          label,
        })),
      },
    },
  });
  return id;
}

async function rejectsCode(read: Promise<unknown>, code: PreviewAccessError["code"]) {
  await assert.rejects(read, (e) => e instanceof PreviewAccessError && e.code === code);
}

test(
  "Food and Nutrition managers read current published dates and explicit responsible places only",
  { skip },
  () =>
    withDb(async (db) => {
      const f = await fixture(db);
      const { facilityId, departmentId } = f;
      const other = await db.department.create({
        data: { facilityId, key: "EVS", name: "Private other Department" },
      });
      const unit = await db.unit.create({
        data: {
          facilityId,
          name: "Neighborhood",
          unitType: "OTHER",
          hierarchyRole: "NEIGHBORHOOD",
          departmentResponsibilities: { create: { departmentId } },
        },
      });
      const room = await db.unitSpace.create({
        data: {
          facilityId,
          unitId: unit.id,
          name: "Retail",
          spaceType: "SERVICE_AREA",
          responsibilities: { create: { departmentId } },
        },
      });
      const standalone = await db.unitSpace.create({
        data: {
          facilityId,
          name: "Standalone",
          spaceType: "SERVICE_AREA",
          responsibilities: { create: { departmentId } },
        },
      });
      await db.unitSpace.create({
        data: { facilityId, unitId: unit.id, name: "Other room", spaceType: "STORAGE" },
      });
      const publishedId = await addOccurrence(db, f, "Observed day", ["PUBLISHED"]);
      await addOccurrence(db, f, "Private draft", ["DRAFT"]);
      await addOccurrence(db, f, "Withdrawn", ["PUBLISHED", "CANCELLED"]);
      const access = await f.read();
      assert.equal(access.minDate, "2026-12-05");
      assert.equal(access.serviceDate, access.minDate);
      assert.deepEqual(access.places, [
        { kind: "UNIT", id: unit.id, label: unit.name, unitId: unit.id },
        { kind: "SPACE", id: room.id, label: room.name, unitId: unit.id },
        { kind: "SPACE", id: standalone.id, label: standalone.name, unitId: null },
      ]);
      assert.deepEqual(access.observances, [
        {
          id: publishedId,
          classificationKey: publishedId,
          number: 1,
          label: "Observed day",
          serviceDate: access.minDate,
          referenceId: null,
        },
      ]);
      assert.deepEqual(access.rhythmPeriodIds, [null]);
      await rejectsCode(f.read(f.session, "2026-12-04"), "INVALID_DATE");
      await rejectsCode(f.read(f.session, "2027-02-30"), "INVALID_DATE");
      await rejectsCode(f.read(f.session, undefined, other.id), "FORBIDDEN");
      await rejectsCode(f.read({ ...f.session, authMethod: "QUICK_PIN" }), "FORBIDDEN");
      await rejectsCode(f.read({ ...f.session, role: "SUPERVISOR" }), "FORBIDDEN");
      await db.employee.update({ where: { id: f.employee.id }, data: { primaryDepartmentId: other.id } });
      for (const flag of ["true", "false"]) {
        process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = flag;
        await rejectsCode(f.read(), "FORBIDDEN");
      }
      await db.employee.update({ where: { id: f.employee.id }, data: { primaryDepartmentId: departmentId } });
      assert.equal(
        (await f.read()).departmentId,
        departmentId,
        "self-operated management also works during CDA rollout",
      );
      await db.facilityDepartmentEntitlement.update({
        where: { id: f.entitlement.id },
        data: { status: "REVOKED" },
      });
      await rejectsCode(f.read(), "FORBIDDEN");
      await db.facilityDepartmentEntitlement.update({
        where: { id: f.entitlement.id },
        data: { status: "ACTIVE" },
      });
      await db.userFacilityAccess.update({ where: { id: f.grant.id }, data: { revokedAt: new Date() } });
      await rejectsCode(f.read(), "FORBIDDEN");
    }),
);

test(
  "vendor preview proves the current partnership, manager or accepted head, and exact governing contract",
  { skip },
  () =>
    withDb(async (db) => {
      const f = await fixture(db);
      const { facilityId, departmentId } = f;
      const vendor = await db.organization.create({ data: { name: "Test vendor" } });
      const old = await db.departmentOperatorRelationship.create({
        data: {
          organizationId: f.facility.organizationId,
          departmentId,
          effectiveFrom: start,
          effectiveTo: date("2026-10-31"),
        },
      });
      const contract = await db.departmentOperatorRelationship.create({
        data: {
          organizationId: vendor.id,
          departmentId,
          effectiveFrom: date("2026-11-01"),
          effectiveTo: date("2026-12-09"),
        },
      });
      await db.departmentOperatorRelationship.create({
        data: {
          organizationId: vendor.id,
          departmentId,
          effectiveFrom: date("2026-12-10"),
        },
      });
      const user = await db.user.create({
        data: { displayName: "Vendor", email: randomUUID() + "@example.test" },
      });
      await db.userOrganizationMembership.create({
        data: {
          userId: user.id,
          organizationId: vendor.id,
          rolePeriods: { create: { role: "ORG_MEMBER", startsAt: start } },
        },
      });
      const partnership = await db.facilityPartnerOrganization.create({
        data: {
          facilityId,
          organizationId: vendor.id,
          accessPeriods: { create: { startsAt: start } },
          roleCeilingPeriods: { create: { maxPartnerRole: "PARTNER_MANAGER", startsAt: start } },
          departmentScopes: { create: { departmentId, startsAt: start } },
          partnerUserAccesses: {
            create: {
              userId: user.id,
              rolePeriods: {
                create: {
                  partnerRole: "PARTNER_MANAGER",
                  startsAt: start,
                  createdByAuthorityKind: "facility_admin",
                },
              },
            },
          },
        },
      });
      const partner: PartnerFacilitySession = {
        scopeKind: "facility",
        accessKind: "partner",
        authKind: "user",
        authMethod: "PASSWORD",
        uid: user.id,
        name: user.displayName,
        email: user.email,
        sessionVersion: user.sessionVersion,
        facilityId,
        facilityPartnerOrganizationId: partnership.id,
        partnerOrganizationId: vendor.id,
      };
      const publicId = await addOccurrence(db, f, "Facility notice", ["DRAFT", "PUBLISHED"]);
      await addOccurrence(db, f, "Private notice", ["DRAFT"]);
      const scope = await f.read(partner);
      assert.equal(scope.operatorPeriodId, contract.id);
      assert.deepEqual(scope.rhythmPeriodIds, [contract.id]);
      assert.ok(!scope.rhythmPeriodIds.includes(old.id));
      assert.deepEqual(
        scope.observances.map(({ id, label, number }) => ({ id, label, number })),
        [{ id: publicId, label: "Facility notice", number: 2 }],
      );
      const version = { version: 1, createdAt: date("2026-11-05"), publishedAt: date("2026-11-12") };
      assert.ok(coverageLineageBelongsToPreview(scope, [version], 1));
      assert.ok(!coverageLineageBelongsToPreview(scope, [{ ...version, createdAt: date("2026-10-30") }], 1));
      assert.ok(
        !coverageLineageBelongsToPreview(
          scope,
          [
            { ...version, createdAt: date("2026-10-30") },
            { version: 2, createdAt: date("2026-11-17"), publishedAt: date("2026-11-20") },
          ],
          2,
        ),
      );
      assert.ok(!coverageLineageBelongsToPreview(scope, [{ ...version, version: 2 }], 2));
      assert.ok(!coverageLineageBelongsToPreview(scope, [{ ...version, publishedAt: null }], 1));
      assert.ok(
        !recordCreatedByPreviewOperator(scope, new Date("2026-11-01T01:00:00Z")),
        "unstamped local date ambiguous across timezone change",
      );
      await rejectsCode(f.read(partner, "2026-12-10"), "UNAVAILABLE");
      await rejectsCode(f.read(), "FORBIDDEN");
      await rejectsCode(f.read({ ...partner, facilityPartnerOrganizationId: f.facility.id }), "FORBIDDEN");
      await db.facilityPartnerRoleCeilingPeriod.updateMany({
        where: { facilityPartnerOrganizationId: partnership.id },
        data: { maxPartnerRole: "PARTNER_OPERATOR" },
      });
      await rejectsCode(f.read(partner), "FORBIDDEN");
      await db.departmentVendorHeadAssignment.create({
        data: {
          departmentId,
          operatorRelationshipId: contract.id,
          assignedByUserId: f.session.uid,
          assigneeUserId: user.id,
          status: "ACCEPTED",
          acceptedAt: start,
        },
      });
      assert.equal((await f.read(partner)).operatorPeriodId, contract.id, "accepted head in this period");
      process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = "false";
      await rejectsCode(f.read(partner), "FORBIDDEN");
      await rejectsCode(f.read(), "FORBIDDEN");
      process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED = "true";
      await db.facilityPartnerDepartmentScope.updateMany({
        where: { facilityPartnerOrganizationId: partnership.id },
        data: { endsAt: date("2026-11-30") },
      });
      await rejectsCode(f.read(partner), "FORBIDDEN");
    }),
);

test("a former operator's workforce membership cannot authorize its successor's preview", { skip }, () =>
  withDb(async (db) => {
    const f = await fixture(db);
    const vendor = await db.organization.create({ data: { name: "Old vendor" } });
    const outgoing = await db.departmentOperatorRelationship.create({
      data: {
        departmentId: f.departmentId,
        organizationId: vendor.id,
        effectiveFrom: start,
        effectiveTo: date("2026-10-31"),
      },
    });
    const incoming = await db.departmentOperatorRelationship.create({
      data: {
        departmentId: f.departmentId,
        organizationId: f.facility.organizationId,
        effectiveFrom: date("2026-11-01"),
      },
    });
    await db.employee.update({ where: { id: f.employee.id }, data: { operatorPeriodId: outgoing.id } });
    await rejectsCode(f.read(), "FORBIDDEN");
    await db.employee.update({
      where: { id: f.employee.id },
      data: { operatorPeriodId: null, createdAt: date("2026-10-01") },
    });
    await rejectsCode(f.read(), "FORBIDDEN");
    await db.employee.update({ where: { id: f.employee.id }, data: { operatorPeriodId: incoming.id } });
    assert.deepEqual((await f.read()).rhythmPeriodIds, [incoming.id]);
    await db.employee.update({ where: { id: f.employee.id }, data: { status: "TERMINATED" } });
    await rejectsCode(f.read(), "FORBIDDEN");
  }),
);

test(
  "an overlapping relationship inside the forecast interval blocks even a date past the overlap",
  { skip },
  () =>
    withDb(async (db) => {
      const f = await fixture(db);
      await db.departmentOperatorRelationship.create({
        data: {
          departmentId: f.departmentId,
          organizationId: f.facility.organizationId,
          effectiveFrom: start,
        },
      });
      const other = await db.organization.create({ data: { name: "Private operator" } });
      await db.departmentOperatorRelationship.create({
        data: {
          departmentId: f.departmentId,
          organizationId: other.id,
          effectiveFrom: date("2026-12-07"),
          effectiveTo: date("2026-12-08"),
        },
      });
      await rejectsCode(f.read(f.session, "2026-12-07"), "UNAVAILABLE");
      await rejectsCode(f.read(f.session, "2026-12-10"), "UNAVAILABLE");
    }),
);

test(
  "Calendar place labels distinguish same-named authorized rooms without listing unauthorized places",
  { skip },
  () =>
    withDb(async (db) => {
      const f = await fixture(db);
      const { facilityId, departmentId } = f;
      const other = await db.department.create({
        data: { facilityId, key: "EVS", name: "Private other Department" },
      });
      const floor1 = await db.unit.create({
        data: { facilityId, name: "Floor 1", unitType: "OTHER", hierarchyRole: "FLOOR" },
      });
      const floor2 = await db.unit.create({
        data: { facilityId, name: "Floor 2", unitType: "OTHER", hierarchyRole: "FLOOR" },
      });
      const west1 = await db.unit.create({
        data: {
          facilityId,
          name: "West",
          unitType: "OTHER",
          hierarchyRole: "NEIGHBORHOOD",
          parentUnitId: floor1.id,
        },
      });
      const west2 = await db.unit.create({
        data: {
          facilityId,
          name: "West",
          unitType: "OTHER",
          hierarchyRole: "NEIGHBORHOOD",
          parentUnitId: floor2.id,
        },
      });
      const east = await db.unit.create({
        data: {
          facilityId,
          name: "1A - Naval Park",
          unitType: "OTHER",
          hierarchyRole: "NEIGHBORHOOD",
          parentUnitId: floor1.id,
        },
      });
      const kitchen = await db.unit.create({
        data: {
          facilityId,
          name: "Main Kitchen",
          unitType: "OTHER",
          departmentResponsibilities: { create: { departmentId } },
        },
      });
      const hidden = await db.unit.create({
        data: {
          facilityId,
          name: "Hidden wing",
          unitType: "OTHER",
          hierarchyRole: "NEIGHBORHOOD",
          parentUnitId: floor1.id,
          departmentResponsibilities: { create: { departmentId: other.id } },
        },
      });
      const kitchenOffice = await db.unitSpace.create({
        data: {
          facilityId,
          unitId: kitchen.id,
          name: "Diet Office",
          spaceType: "SERVICE_AREA",
          responsibilities: { create: { departmentId } },
        },
      });
      const serveryEast = await db.unitSpace.create({
        data: {
          facilityId,
          unitId: east.id,
          name: "Servery",
          spaceType: "SERVICE_AREA",
          responsibilities: { create: { departmentId } },
        },
      });
      const serveryWest1 = await db.unitSpace.create({
        data: {
          facilityId,
          unitId: west1.id,
          name: "Servery",
          spaceType: "SERVICE_AREA",
          responsibilities: { create: { departmentId } },
        },
      });
      const serveryWest2 = await db.unitSpace.create({
        data: {
          facilityId,
          unitId: west2.id,
          name: "Servery",
          spaceType: "SERVICE_AREA",
          responsibilities: { create: { departmentId } },
        },
      });
      const standaloneServery = await db.unitSpace.create({
        data: {
          facilityId,
          name: "Servery",
          spaceType: "SERVICE_AREA",
          responsibilities: { create: { departmentId } },
        },
      });
      const unauthorized = await db.unitSpace.create({
        data: {
          facilityId,
          unitId: hidden.id,
          name: "Servery",
          spaceType: "SERVICE_AREA",
          responsibilities: { create: { departmentId: other.id } },
        },
      });
      const places = (await f.read()).places;
      assert.deepEqual(
        places.map((place) => place.id).sort(),
        [kitchen.id, kitchenOffice.id, serveryEast.id, serveryWest1.id, serveryWest2.id, standaloneServery.id].sort(),
      );
      assert.equal(places.some((place) => place.id === unauthorized.id || place.id === hidden.id), false);
      const byId = new Map(places.map((place) => [place.id, place]));
      assert.equal(byId.get(kitchen.id)?.label, "Main Kitchen");
      assert.equal(byId.get(kitchenOffice.id)?.label, "Diet Office");
      assert.equal(byId.get(serveryEast.id)?.label, "1A - Naval Park · Servery");
      assert.equal(byId.get(serveryWest1.id)?.label, "Floor 1 · West · Servery");
      assert.equal(byId.get(serveryWest2.id)?.label, "Floor 2 · West · Servery");
      assert.equal(byId.get(standaloneServery.id)?.label, "Servery");
      assert.equal(
        places.some((place) => place.label.includes(place.id) || place.label.includes(unauthorized.id)),
        false,
      );
      assert.equal(places[0]?.kind, "UNIT");
      assert.equal(places[0]?.id, kitchen.id);
      assert.equal(places.slice(1).every((place) => place.kind === "SPACE"), true);
    }),
);
