/**
 * One overdue Food Temperature requirement on the assigned dietary-pilot room.
 * Disposable VERIFY_DATABASE_URL only. The Lunch Key Point fixture stays as it is.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "@prisma/client";
import { tsImport } from "tsx/esm/api";

import { assertDisposableDatabaseUrl } from "./lib/database-target.mjs";

function clock(totalMinutes) {
  const minutes = ((totalMinutes % 1440) + 1440) % 1440;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function localMinutes(timeZone, now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  return hour * 60 + minute;
}

export async function prepareTimelineFoodTemperature(db, input) {
  assertDisposableDatabaseUrl(process.env.VERIFY_DATABASE_URL || process.env.DATABASE_URL);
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
  const existing = await db.logAttachment.findFirst({
    where: { facilityId: input.facilityId, stableKey },
    select: { id: true },
  });
  if (existing) return { attachmentId: existing.id, stableKey, created: false };

  const facility = await db.facility.findUniqueOrThrow({
    where: { id: input.facilityId },
    select: { timezone: true },
  });
  const now = new Date();
  const minutes = localMinutes(facility.timezone || "America/New_York", now);
  const attachment = await createLogAttachment(db, {
    facilityId: input.facilityId,
    departmentId: input.departmentId,
    catalogDefinitionId: catalog.id,
    target: { kind: "SPACE", spaceId: input.spaceId },
    timingMode: "DAILY_WINDOWS",
    dailyWindows: [{ label: "Lunch", startLocal: clock(minutes - 80), endLocal: clock(minutes - 20) }],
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
  const db = new PrismaClient();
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
