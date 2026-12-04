import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { assertDisposableDatabaseUrl } from "@/lib/verify/database-target";
import type { PreviewAccess } from "./authority";
import { loadPreviewComparison } from "./data";

const url = process.env.VERIFY_DATABASE_URL;
if (url) assertDisposableDatabaseUrl(url);
const skip = url ? false : "Requires a migrated disposable VERIFY_DATABASE_URL.";
const date = (value: string) => new Date(value + "T00:00:00Z");

test(
  "adding a previous operator’s published versions, duplicates and cloned successors cannot change any preview field",
  { skip },
  async () => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    try {
      const facility = await db.facility.create({
        data: {
          displayName: "CAL-04 isolated provenance " + randomUUID(),
          timezone: "America/New_York",
          organization: { create: { name: "Current facility operator" } },
        },
      });
      const vendor = await db.organization.create({ data: { name: "Previous vendor" } });
      const facilityId = facility.id;
      const department = await db.department.create({
        data: { facilityId, key: "DIETARY", name: "Food and Nutrition" },
      });
      const departmentId = department.id;
      const unit = await db.unit.create({ data: { facilityId, name: "Retail", unitType: "RETAIL" } });
      const old = await db.departmentOperatorRelationship.create({
        data: {
          departmentId,
          organizationId: vendor.id,
          effectiveFrom: date("2026-01-01"),
          effectiveTo: date("2026-12-31"),
        },
      });
      const current = await db.departmentOperatorRelationship.create({
        data: { departmentId, organizationId: facility.organizationId, effectiveFrom: date("2027-01-01") },
      });
      const asOf = date("2027-01-20"),
        serviceDate = "2027-02-01"; // Monday
      const scope: PreviewAccess = {
        facilityId,
        departmentId,
        facilityOrganizationId: facility.organizationId,
        departmentName: department.name,
        operatingModel: "FACILITY_OPERATED",
        operatorPeriodId: current.id,
        operatorPeriods: [old, current],
        rhythmPeriodIds: [current.id],
        timezone: facility.timezone!,
        asOf,
        minDate: "2027-01-21",
        serviceDate,
        places: [{ kind: "UNIT", id: unit.id, unitId: unit.id, label: unit.name }],
        observances: [],
      };
      const authored = { createdAt: date("2027-01-04"), publishedAt: date("2027-01-06") };
      const previous = { createdAt: date("2026-10-04"), publishedAt: date("2026-10-06") };
      const common = {
        facilityId,
        departmentId,
        label: "Current facility hours",
        cycleType: "SERVICE" as const,
        status: "PUBLISHED" as const,
        startLocal: "10:00",
        endLocal: "14:00",
        applicableDaysOfWeek: [1],
        expectedMilestones: [],
        effectiveFrom: date("2026-01-01"),
      };
      const currentRhythm = await db.departmentOperationalCycle.create({
        data: { ...common, ...authored, stableKey: "current", operatorPeriodId: null },
      });
      const ordinaryNeed = {
        facilityId,
        departmentId,
        stableKey: "current",
        name: "Current facility Coverage",
        status: "PUBLISHED" as const,
        effectiveFrom: date("2026-01-01"),
        items: {
          create: {
            unitId: unit.id,
            roleKey: "host",
            roleLabel: "Host",
            requiredCount: 2,
            applicableOperationalCycleStableKeys: ["current"],
          },
        },
      };
      const currentTemplate = await db.operationalAssignmentTemplate.create({
        data: { ...ordinaryNeed, ...authored },
      });
      const read = () =>
        db.$transaction(
          async (tx) => {
            await tx.$executeRaw`SET TRANSACTION READ ONLY`;
            return loadPreviewComparison(tx, scope);
          },
          { isolationLevel: "RepeatableRead" },
        );

      const before = await read(),
        place = before.places[0];
      assert.equal(before.status, "ordinary");
      assert.ok(before.notices.length);
      assert.deepEqual(
        place.ordinary.periods.map((row) => row.id),
        [currentRhythm.id],
        "proven facility-authored null stamp after return",
      );
      assert.deepEqual(
        place.ordinary.coverage.map((row) => row.templateId),
        [currentTemplate.id],
      );

      const confidentialLabel = "Prior operator private details";
      await db.departmentOperationalCycle.create({
        data: {
          ...common,
          ...previous,
          stableKey: "hidden",
          label: confidentialLabel,
          operatorPeriodId: old.id,
        },
      });
      const predecessor = {
        ...common,
        ...previous,
        stableKey: "copied",
        label: confidentialLabel,
        operatorPeriodId: old.id,
      };
      await db.departmentOperationalCycle.create({
        data: { ...predecessor, status: "RETIRED", effectiveTo: date("2026-12-31") },
      });
      await db.departmentOperationalCycle.create({
        data: { ...predecessor, ...authored, version: 2, operatorPeriodId: current.id },
      });
      await db.departmentOperationalCycle.create({
        data: {
          ...common,
          ...previous,
          stableKey: "null-prior",
          label: confidentialLabel,
          operatorPeriodId: null,
        },
      });
      const hiddenRole = {
        ...ordinaryNeed,
        stableKey: "copied-coverage",
        name: confidentialLabel,
        items: {
          create: { unitId: unit.id, roleKey: "hidden", roleLabel: confidentialLabel, requiredCount: 77 },
        },
      };
      await db.operationalAssignmentTemplate.create({ data: { ...hiddenRole, ...previous } });
      await db.operationalAssignmentTemplate.create({ data: { ...hiddenRole, ...authored, version: 2 } });
      const after = await read();
      assert.deepEqual(after, before, "includes every choice, basis token, status, diagnostic and role count");
      assert.ok(!JSON.stringify(after).includes(confidentialLabel));

      await db.departmentOperationalCycle.create({
        data: { ...common, ...authored, stableKey: "future", effectiveFrom: date("2027-02-02") },
      });
      await db.departmentOperationalCycle.create({
        data: { ...common, ...authored, stableKey: "expired", effectiveTo: date("2027-01-31") },
      });
      await db.departmentOperationalCycle.create({
        data: { ...common, ...authored, stableKey: "draft", status: "DRAFT" },
      });
      await db.operationalAssignmentTemplate.create({
        data: { ...ordinaryNeed, ...authored, stableKey: "future", effectiveFrom: date("2027-02-02") },
      });
      await db.operationalAssignmentTemplate.create({
        data: { ...ordinaryNeed, ...authored, stableKey: "draft", status: "DRAFT" },
      });
      assert.deepEqual(
        await read(),
        before,
        "draft, expired and too-early versions never enter the candidate set",
      );
    } finally {
      await db.$disconnect();
    }
  },
);
