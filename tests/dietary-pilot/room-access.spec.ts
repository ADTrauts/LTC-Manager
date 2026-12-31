/** Only the local pilot runner's disposable database and its synthetic users. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import { requireBoundVerificationDatabase } from "../../scripts/verify/lib/timeline-records-guard.mjs";
import { savePhysicalResponsibility } from "../../src/lib/facility-builder/responsibility-service";

async function signIn(page: Page, email: string) {
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password || !email.endsWith("@ltc.local")) throw Error("Synthetic pilot account required");
  const response = await page.request.post("/api/auth/login", { data: { email, password } });
  expect(response.ok()).toBe(true);
}

test("Rooms 1B and 1C · one room, shared choice, refresh and restricted links @ci-gate", async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000);
  if (!baseURL || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL) ||
      baseURL !== process.env.DIETARY_PILOT_BASE_URL) throw Error("Local pilot server required");
  const fx = JSON.parse(readFileSync(process.env.DIETARY_PILOT_FIXTURE_PATH!, "utf8")) as {
    facilityId: string; departmentId: string; adminEmail: string; timelineManagerEmail: string;
    timelineLunch: { unitId: string };
  };
  const db = new PrismaClient({ datasources: { db: { url: requireBoundVerificationDatabase() } } });
  const facilityId = fx.facilityId;
  const tag = randomUUID().slice(0, 8);
  let unitId: string | undefined;
  let createdCafeId: string | undefined;
  const manager = await browser.newPage({ baseURL });
  try {
    const parent = await db.unit.findFirstOrThrow({
      where: { id: fx.timelineLunch.unitId, facilityId, isActive: true }, select: { parentUnitId: true },
    });
    const food = await db.department.findFirstOrThrow({ where: { id: fx.departmentId, facilityId, isActive: true } });
    const evs = await db.department.findFirstOrThrow({ where: { facilityId, key: "EVS", isActive: true } });
    let cafe = await db.department.findFirst({ where: { facilityId, key: "CAFETERIA" } });
    if (!cafe) {
      cafe = await db.department.create({ data: { facilityId, key: "CAFETERIA", name: "Pilot Café " + tag } });
      createdCafeId = cafe.id;
    }

    const unit = await db.unit.create({
      data: {
        facilityId, parentUnitId: parent.parentUnitId, hierarchyRole: "NEIGHBORHOOD",
        name: "Lighthouse " + tag, unitType: "SERVERY",
      },
    });
    unitId = unit.id;
    async function room(name: string, departmentIds: string[]) {
      const row = await db.unitSpace.create({
        data: { facilityId, unitId: unit.id, name: name + " " + tag, spaceType: "SERVICE_AREA" },
      });
      for (const departmentId of departmentIds) {
        await savePhysicalResponsibility(db, {
          facilityId, departmentId, locationType: "ROOM", locationId: row.id,
        });
      }
      return { ...row, href: "/unit/" + unit.id + "?space=" + row.id };
    }
    const kitchen = await room("Main Kitchen", [food.id]);
    const servery = await room("Servery", [food.id]);
    const shared = await room("Dining Room", [evs.id, food.id]);
    const station = await room("Grill Station", [cafe.id]);
    expect(await db.unitDepartmentResponsibility.count({ where: { unitId } })).toBe(0);

    await signIn(page, fx.adminEmail);
    const list = page.getByTestId("exception-first-locations");
    const overview = page.getByTestId("space-workspace-overview");
    for (const target of [kitchen, servery, station]) {
      await page.goto("/units");
      const link = list.locator('a[href^="' + target.href + '"]');
      await expect(link).toHaveCount(1);
      await link.click();
      await expect(overview).toContainText(target.name);
      await page.reload();
      await expect(overview).toContainText(target.name);
      await expect(overview).toContainText(target.id === station.id ? cafe.name : food.name);
      await page.goBack();
      await expect(list).toBeVisible();
    }

    await list.locator('a[href="' + shared.href + '"]').click();
    const chooser = page.getByRole("group", { name: "Department for this room" });
    await expect(chooser.getByRole("button")).toHaveCount(2);
    await expect(chooser).toContainText(food.name);
    await expect(overview).toHaveCount(0);
    await chooser.getByRole("button", { name: evs.name, exact: true }).click();
    await expect(overview).toContainText(evs.name);
    await page.reload();
    await expect(overview).toContainText(shared.name);
    await expect(overview).toContainText(evs.name);
    await expect(overview).not.toContainText(food.name);
    expect(new URL(page.url()).searchParams.get("space")).toBe(shared.id);

    // The manager has Dining membership only. A direct link cannot reveal the café.
    await signIn(manager, fx.timelineManagerEmail);
    await manager.goto(shared.href);
    await expect(manager.getByTestId("space-workspace-overview")).toContainText(food.name);
    await manager.goto(station.href);
    await expect(manager.getByTestId("space-workspace-overview")).toHaveCount(0);
    await expect(manager.getByRole("heading", { name: station.name })).toHaveCount(0);
    await expect(manager.getByTestId("space-report-problem")).toHaveCount(0);

    // Withdraw only this test's EVS assignment. No silent switch to Dining.
    await db.unitSpaceResponsibility.delete({
      where: { spaceId_departmentId: { spaceId: shared.id, departmentId: evs.id } },
    });
    await page.reload();
    await expect(overview).toHaveCount(0);
    await expect(chooser).toHaveCount(0);
    await expect(page.getByTestId("space-report-problem")).toHaveCount(0);
  } finally {
    await manager.close();
    if (unitId) {
      await db.unitSpace.deleteMany({ where: { facilityId, unitId } });
      await db.unit.delete({ where: { id: unitId, facilityId } });
    }
    if (createdCafeId) await db.department.delete({ where: { id: createdCafeId, facilityId } });
    await db.$disconnect();
  }
});
