/**
 * One overdue Food Temperature requirement on the assigned dietary-pilot room.
 * Disposable VERIFY_DATABASE_URL only. The Lunch Key Point fixture stays as it is.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "@prisma/client";
import { tsImport } from "tsx/esm/api";

import { overdueWindowClocks, requireBoundVerificationDatabase } from "./lib/timeline-records-guard.mjs";

async function ensureAssignedLunchRecorded(db, input) {
  const { facilityLocalDateToServiceDate } = await tsImport(
    "../../src/lib/operational-time/service-date.ts",
    import.meta.url,
  );
  const serviceDate = facilityLocalDateToServiceDate(input.serviceDateKey);
  const cycle = await db.departmentOperationalCycle.findFirst({
    where: {
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      stableKey: "timeline_lunch_start",
    },
    select: { id: true, stableKey: true, version: true },
  });
  if (!cycle) throw new Error("Lunch start was not prepared for the assigned room");
  const expectation = await db.operationalCycleKeyTimeDayExpectation.findFirst({
    where: {
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      serviceDate,
      cycleId: cycle.id,
      spaceId: input.spaceId,
    },
    select: { id: true, completedAt: true },
  });
  if (!expectation) throw new Error("Lunch start expectation is missing for the assigned room");
  if (expectation.completedAt) return;
  const existingActual = await db.operationalCycleKeyPointActual.findFirst({
    where: { cycleId: cycle.id, spaceId: input.spaceId, serviceDate },
    select: { id: true, actualLocal: true, actorUserId: true },
  });
  if (existingActual) {
    await db.operationalCycleKeyTimeDayExpectation.update({
      where: { id: expectation.id },
      data: {
        actualDueLocal: existingActual.actualLocal,
        completedAt: new Date(),
        completedByUserId: existingActual.actorUserId,
      },
    });
    return;
  }
  const sample = await db.operationalCycleKeyPointActual.findFirst({
    where: { facilityId: input.facilityId },
    select: { actorUserId: true, actualLocal: true },
  });
  if (!sample?.actorUserId) throw new Error("Lunch start has no recorded room to copy an actor from");
  await db.operationalCycleKeyPointActual.create({
    data: {
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      serviceDate,
      cycleId: cycle.id,
      cycleStableKey: cycle.stableKey,
      cycleVersion: cycle.version,
      spaceId: input.spaceId,
      actualLocal: sample.actualLocal,
      actorUserId: sample.actorUserId,
    },
  });
  await db.operationalCycleKeyTimeDayExpectation.update({
    where: { id: expectation.id },
    data: {
      actualDueLocal: sample.actualLocal,
      completedAt: new Date(),
      completedByUserId: sample.actorUserId,
    },
  });
}

export async function prepareTimelineFoodTemperature(db, input) {
  requireBoundVerificationDatabase();
  process.env.CANONICAL_LOGS_ENABLED = "true";
  const { upsertPublishedCatalogSeeds } = await tsImport(
    "../../src/lib/canonical-logs/catalog-seed.ts",
    import.meta.url,
  );
  const { createLogAttachment } = await tsImport(
    "../../src/lib/canonical-logs/attachment-service.ts",
    import.meta.url,
  );

  await upsertPublishedCatalogSeeds(db);
  const catalog = await db.catalogLogDefinition.findFirst({
    where: { stableKey: "food_temperature_log", version: 1, status: "PUBLISHED" },
    select: { id: true },
  });
  if (!catalog) throw new Error("Food Temperature catalog was not published");

  const stableKey = "timeline-food-temp";
  await ensureAssignedLunchRecorded(db, input);
  const existing = await db.logAttachment.findFirst({
    where: { facilityId: input.facilityId, stableKey },
    select: { id: true },
  });
  if (existing) return { attachmentId: existing.id, stableKey, created: false };

  const facility = await db.facility.findUniqueOrThrow({
    where: { id: input.facilityId },
    select: { timezone: true },
  });
  const timeZone = facility.timezone || "America/New_York";
  const now = new Date();
  const clocks = overdueWindowClocks(timeZone, now);
  const { resolveLogRequirementsForAttachment } = await tsImport(
    "../../src/lib/canonical-logs/resolve-log-requirements.ts",
    import.meta.url,
  );
  const [preview] = resolveLogRequirementsForAttachment({
    attachment: {
      id: "preview",
      stableKey: "timeline-food-temp",
      catalogStableKey: "food_temperature_log",
      catalogVersion: 1,
      status: "ACTIVE",
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      effectiveFrom: new Date(`${input.serviceDateKey}T00:00:00.000Z`),
      effectiveTo: null,
      timingMode: "DAILY_WINDOWS",
      targetKind: "SPACE",
      spaceId: input.spaceId,
      allowAdHoc: false,
      cycleSelections: [],
      dailyWindows: [{ label: "Lunch", startLocal: clocks.startLocal, endLocal: clocks.endLocal, displaySequence: 1 }],
      catalogDefinition: { id: catalog.id, status: "PUBLISHED", name: "Food Temperature", fields: [{ fieldType: "TEMPERATURE" }] },
    },
    operationalDateKey: input.serviceDateKey,
    now,
    facilityTimezone: timeZone,
    publishedCycles: [],
    existingRecords: [],
  });
  if (preview?.productState !== "OVERDUE") {
    throw new Error(`Food Temperature window ${clocks.startLocal}-${clocks.endLocal} resolved as ${preview?.productState ?? "missing"}, not overdue`);
  }
  const attachment = await createLogAttachment(db, {
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    catalogDefinitionId: catalog.id,
    target: { kind: "SPACE", spaceId: input.spaceId },
    timingMode: "DAILY_WINDOWS",
    dailyWindows: [{ label: "Lunch", startLocal: clocks.startLocal, endLocal: clocks.endLocal }],
    effectiveFromKey: input.serviceDateKey,
    stableKey,
    localDisplayLabel: "Food Temperature",
  });
  return { attachmentId: attachment.id, stableKey, created: true };
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const fixturePath = process.env.DIETARY_PILOT_FIXTURE_PATH;
  if (!fixturePath) throw new Error("DIETARY_PILOT_FIXTURE_PATH is required");
  const lunch = JSON.parse(readFileSync(fixturePath, "utf8")).timelineLunch;
  const url = requireBoundVerificationDatabase();
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    const prepared = await prepareTimelineFoodTemperature(db, {
      facilityId: lunch.facilityId,
      departmentId: lunch.departmentId,
      spaceId: lunch.assignedSpaceId,
      serviceDateKey: lunch.serviceDateKey,
    });
    console.log(`TIMELINE_RECORD_FIXTURE ${JSON.stringify(prepared)}`);
  } finally {
    await db.$disconnect();
  }
}
