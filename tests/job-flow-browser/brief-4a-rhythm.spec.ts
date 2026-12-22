import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { test, expect, chromium, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import { assertDisposableDatabaseUrl } from "../../src/lib/verify/database-target";

type Fixtures = {
  facilityId: string;
  departmentId: string;
  assignedSpaceId: string;
  secondarySpaceId?: string | null;
  serviceDateKey: string;
  managerEmail: string;
  supervisorEmail: string;
  builderCyclesPath: string;
};

const profileDir = process.env.JOB_FLOW_BROWSER_PROFILE_DIR || "tmp/job-flow-browser-profile";

function loadFixtures(): Fixtures {
  const path =
    process.env.JOB_FLOW_BROWSER_FIXTURE_PATH ||
    join(process.cwd(), "tmp", "job-flow-browser-artifacts", "fixtures.json");
  return JSON.parse(readFileSync(path, "utf8")) as Fixtures;
}

function demoPassword(): string {
  const pw = process.env.SEED_DEMO_PASSWORD;
  if (!pw) throw new Error("SEED_DEMO_PASSWORD required");
  return pw;
}

function prisma(): PrismaClient {
  const url = process.env.VERIFY_DATABASE_URL;
  if (!url) throw new Error("VERIFY_DATABASE_URL required");
  assertDisposableDatabaseUrl(url);
  return new PrismaClient({ datasources: { db: { url } } });
}

async function openPersistent(suffix: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await chromium.launchPersistentContext(`${profileDir}-${suffix}`, {
    headless: true,
    baseURL: process.env.JOB_FLOW_BROWSER_BASE_URL,
  });
  const page = context.pages()[0] || (await context.newPage());
  return { context, page };
}

async function loginPassword(page: Page, email: string) {
  const res = await page.request.post("/api/auth/login", {
    data: { email, password: demoPassword() },
    headers: { "content-type": "application/json" },
  });
  expect(res.ok(), `password login failed status=${res.status()}`).toBeTruthy();
  await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15_000 });
}

async function latestDraft(db: PrismaClient, departmentId: string, stableKey: string) {
  return db.departmentOperationalCycle.findFirstOrThrow({
    where: { departmentId, stableKey, status: "DRAFT" },
    orderBy: { version: "desc" },
    include: { keyTimeGroups: { include: { rooms: true }, orderBy: { displaySequence: "asc" } } },
  });
}

test("operating rhythm editor @ci-gate: signed-in draft identity, drag, keyboard, overnight and publication", async () => {
  test.setTimeout(180_000);
  const fx = loadFixtures();
  const roomB = fx.secondarySpaceId;
  if (!roomB || roomB === fx.assignedSpaceId) throw new Error("Two distinct fixture rooms are required");
  const probeEffectiveTo = new Date(`${fx.serviceDateKey}T00:00:00Z`);
  probeEffectiveTo.setUTCDate(probeEffectiveTo.getUTCDate() + 30);
  const db = prisma();
  const createdIds: string[] = [];
  const { context, page } = await openPersistent("brief-4a-rhythm");
  try {
    const lunch = await db.departmentOperationalCycle.create({
      data: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        stableKey: "brief4a_lunch_probe",
        version: 1,
        label: "Brief4A Lunch Probe",
        description: "Keep Lunch Probe",
        cycleType: "CUSTOM",
        displaySequence: 210,
        nodeKind: "PERIOD",
        startLocal: "10:00",
        endLocal: "14:00",
        overnight: false,
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: new Date(`${fx.serviceDateKey}T00:00:00Z`),
        effectiveTo: probeEffectiveTo,
        mealType: "LUNCH",
        locationMode: "ALL_DEPARTMENT_UNITS",
        status: "DRAFT",
      },
    });
    const dinner = await db.departmentOperationalCycle.create({
      data: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        stableKey: "brief4a_dinner_probe",
        version: 1,
        label: "Brief4A Dinner Probe",
        description: "Keep Dinner Probe",
        cycleType: "CUSTOM",
        displaySequence: 220,
        nodeKind: "PERIOD",
        startLocal: "16:00",
        endLocal: "19:00",
        overnight: false,
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: new Date(`${fx.serviceDateKey}T00:00:00Z`),
        effectiveTo: probeEffectiveTo,
        mealType: "DINNER",
        locationMode: "ALL_DEPARTMENT_UNITS",
        status: "DRAFT",
      },
    });
    const overnight = await db.departmentOperationalCycle.create({
      data: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        stableKey: "brief4a_overnight_probe",
        version: 1,
        label: "Brief4A Overnight Probe",
        description: "Keep Overnight Probe",
        cycleType: "CUSTOM",
        displaySequence: 230,
        nodeKind: "PERIOD",
        startLocal: "22:00",
        endLocal: "06:00",
        overnight: true,
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: new Date(`${fx.serviceDateKey}T00:00:00Z`),
        mealType: null,
        locationMode: "ALL_DEPARTMENT_UNITS",
        status: "DRAFT",
      },
    });
    const closing = await db.departmentOperationalCycle.create({
      data: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        stableKey: "brief4a_closing_probe",
        parentStableKey: "brief4a_overnight_probe",
        version: 1,
        label: "Brief4A Closing Probe",
        description: "Keep Closing Probe",
        cycleType: "CLOSEOUT",
        displaySequence: 231,
        nodeKind: "PERIOD",
        startLocal: "05:30",
        endLocal: "06:00",
        overnight: false,
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: new Date(`${fx.serviceDateKey}T00:00:00Z`),
        locationMode: "ALL_DEPARTMENT_UNITS",
        locationInheritFromParent: true,
        status: "DRAFT",
      },
    });
    const ready = await db.departmentOperationalCycle.create({
      data: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        stableKey: "brief4a_ready_probe",
        parentStableKey: "brief4a_lunch_probe",
        version: 1,
        label: "Brief4A Ready Probe",
        description: "Keep Ready Probe",
        cycleType: "CUSTOM",
        displaySequence: 211,
        nodeKind: "KEY_TIME",
        startLocal: null,
        endLocal: null,
        overnight: false,
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: new Date(`${fx.serviceDateKey}T00:00:00Z`),
        effectiveTo: probeEffectiveTo,
        mealType: "LUNCH",
        locationMode: "EXPLICIT_UNITS",
        occurrenceTracking: "REQUIRED",
        keyPointGrain: "LOCATION",
        status: "DRAFT",
      },
    });
    await db.departmentOperationalCycleKeyTimeGroup.create({
      data: {
        cycleId: ready.id,
        dueLocal: "11:25",
        displaySequence: 0,
        rooms: { create: [{ cycleId: ready.id, spaceId: fx.assignedSpaceId }] },
      },
    });
    await db.departmentOperationalCycleKeyTimeGroup.create({
      data: {
        cycleId: ready.id,
        dueLocal: "12:00",
        displaySequence: 1,
        rooms: { create: [{ cycleId: ready.id, spaceId: roomB }] },
      },
    });
    createdIds.push(lunch.id, dinner.id, overnight.id, closing.id, ready.id);

    const publishedLunch = await db.departmentOperationalCycle.findFirstOrThrow({
      where: { departmentId: fx.departmentId, stableKey: "jf_lunch_period", status: "PUBLISHED" },
    });

    await loginPassword(page, fx.managerEmail);
    await page.goto(fx.builderCyclesPath, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Operating Rhythm" })).toBeVisible({ timeout: 20_000 });
    mkdirSync("/tmp/vssyl-4a-signed-in", { recursive: true });
    await page.screenshot({ path: "/tmp/vssyl-4a-signed-in/build-shell.png", fullPage: true });

    await page.getByRole("button", { name: "Select Brief4A Lunch Probe" }).click();
    const editor = page.getByTestId("operating-rhythm-editor");
    await expect(editor.getByLabel("Name")).toHaveValue("Brief4A Lunch Probe");
    await page.getByRole("button", { name: "Select Brief4A Dinner Probe" }).click();
    await expect(editor.getByLabel("Name")).toHaveValue("Brief4A Dinner Probe");
    await editor.getByLabel("End time").fill("19:15");
    await editor.getByRole("button", { name: "Save period" }).click();
    await expect
      .poll(async () => {
        const row = await latestDraft(db, fx.departmentId, "brief4a_dinner_probe");
        return `${row.id}:${row.endLocal}`;
      })
      .toBe(`${dinner.id}:19:15`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Select Brief4A Dinner Probe" }).click();
    await expect(editor.getByLabel("Name")).toHaveValue("Brief4A Dinner Probe");
    await expect(editor.getByLabel("End time")).toHaveValue("19:15");
    const dinnerAfterSwitch = await latestDraft(db, fx.departmentId, "brief4a_dinner_probe");
    expect(dinnerAfterSwitch.id).toBe(dinner.id);
    expect(dinnerAfterSwitch.startLocal).toBe("16:00");
    expect(dinnerAfterSwitch.endLocal).toBe("19:15");
    expect(dinnerAfterSwitch.mealType).toBe("DINNER");
    expect(dinnerAfterSwitch.description).toBe("Keep Dinner Probe");
    const lunchUnchanged = await latestDraft(db, fx.departmentId, "brief4a_lunch_probe");
    expect(lunchUnchanged.id).toBe(lunch.id);
    expect(lunchUnchanged.startLocal).toBe("10:00");
    expect(lunchUnchanged.endLocal).toBe("14:00");

    const roomA = await db.unitSpace.findUniqueOrThrow({ where: { id: fx.assignedSpaceId } });
    const roomBRow = await db.unitSpace.findUniqueOrThrow({ where: { id: roomB } });
    await page.getByRole("button", { name: "List view" }).click();
    await page.getByRole("button", { name: /Edit Brief4A Ready Probe 11:25 AM/ }).click();
    await expect(editor.locator("p").first()).toContainText("11:25 AM");
    await expect(editor.locator("p").first()).not.toContainText("12:00 PM");
    const readySummary = editor.getByTestId("key-point-location-summary");
    await expect(readySummary.locator("li").filter({ hasText: "11:25 AM" })).toHaveText(`11:25 AM · ${roomA.name}`);
    await page.screenshot({ path: "/tmp/vssyl-4a-signed-in/selected-room.png", fullPage: true });
    const readyBeforeSwitch = await latestDraft(db, fx.departmentId, "brief4a_ready_probe");
    expect(readyBeforeSwitch.keyTimeGroups.find((group) => group.dueLocal === "11:25")?.rooms.map((room) => room.spaceId)).toEqual([
      fx.assignedSpaceId,
    ]);
    await page.getByRole("button", { name: /Edit Brief4A Ready Probe 12:00 PM/ }).click();
    await expect(editor.locator("p").first()).toContainText("12:00 PM");
    await expect(editor.locator("p").first()).not.toContainText("11:25 AM");
    await expect(readySummary.locator("li").filter({ hasText: "12:00 PM" })).toHaveText(`12:00 PM · ${roomBRow.name}`);
    const readyAfterSwitch = await latestDraft(db, fx.departmentId, "brief4a_ready_probe");
    expect(readyAfterSwitch.keyTimeGroups.find((group) => group.dueLocal === "12:00")?.rooms.map((room) => room.spaceId)).toEqual([roomB]);
    expect(readyAfterSwitch.keyTimeGroups.find((group) => group.dueLocal === "11:25")?.rooms.map((room) => room.spaceId)).toEqual([
      fx.assignedSpaceId,
    ]);
    await page.getByRole("button", { name: "Timeline view" }).click();

    await page.getByRole("button", { name: "Select Brief4A Lunch Probe" }).click();
    await editor.getByLabel("Name").fill("");
    await editor.getByRole("button", { name: "Save period" }).click();
    await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 10_000 });
    expect((await latestDraft(db, fx.departmentId, "brief4a_lunch_probe")).label).toBe("Brief4A Lunch Probe");
    await editor.getByRole("button", { name: "Close" }).click();

    const readyGrip = page.locator('[data-item]').filter({ hasText: "Brief4A Ready Probe" }).locator(".od-grip").first();
    await readyGrip.evaluate((node) => {
      (node.closest("[data-item]") ?? node).scrollIntoView({ block: "center", inline: "center" });
    });
    let gripBox = await readyGrip.boundingBox();
    expect(gripBox).toBeTruthy();
    await readyGrip.focus();
    await page.mouse.move(gripBox!.x + gripBox!.width / 2, gripBox!.y + gripBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(gripBox!.x + gripBox!.width / 2, gripBox!.y + gripBox!.height / 2 + 40, { steps: 6 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect
      .poll(async () => {
        const row = await latestDraft(db, fx.departmentId, "brief4a_ready_probe");
        return row.keyTimeGroups.map((group) => group.dueLocal).sort().join(",");
      })
      .toBe("11:25,12:00");
    await expect(page.locator('[data-item]').filter({ hasText: "Brief4A Ready Probe" }).first()).toContainText("11:25 AM");

    await readyGrip.evaluate((node) => {
      (node.closest("[data-item]") ?? node).scrollIntoView({ block: "center", inline: "center" });
    });
    gripBox = await readyGrip.boundingBox();
    expect(gripBox).toBeTruthy();
    const originY = gripBox!.y + gripBox!.height / 2;
    const dropY = originY + 35;
    expect(dropY).toBeLessThan(700);
    const readyBeforeDrag = await latestDraft(db, fx.departmentId, "brief4a_ready_probe");
    const startDue = readyBeforeDrag.keyTimeGroups.find((group) => group.dueLocal !== "12:00")?.dueLocal ?? "11:25";
    const startMinute = Number(startDue.slice(0, 2)) * 60 + Number(startDue.slice(3));
    const scaledDue = await page.evaluate(
      ({ originY: startY, dropY: endY, startMinute, parentStart, parentEnd }) => {
        const sheet = document.querySelector(".od-sheet");
        if (!sheet) throw new Error("Missing operating day sheet");
        const display = JSON.parse(sheet.getAttribute("data-display") || "null") as {
          pieces: Array<{ start: number; end: number; y: number; height: number }>;
        } | null;
        if (!display?.pieces?.length) throw new Error("Missing display map");
        const rect = sheet.getBoundingClientRect();
        const minuteAt = (clientY: number) => {
          const offset = clientY - rect.top - 16;
          const piece =
            display.pieces.find((item) => offset <= item.y + item.height) ?? display.pieces[display.pieces.length - 1]!;
          const span = Math.max(piece.height, 1);
          const ratio = Math.max(0, Math.min(1, (offset - piece.y) / span));
          return piece.start + ratio * (piece.end - piece.start);
        };
        const snap = (value: number) => Math.round(value / 5) * 5;
        let minute = snap(startMinute + (minuteAt(endY) - minuteAt(startY)));
        minute = Math.max(parentStart, Math.min(minute, parentEnd));
        if (minute >= parentEnd) minute = parentEnd - 5;
        const hours = String(Math.floor(minute / 60)).padStart(2, "0");
        const minutes = String(minute % 60).padStart(2, "0");
        return `${hours}:${minutes}`;
      },
      { originY, dropY, startMinute, parentStart: 10 * 60, parentEnd: 14 * 60 },
    );
    await readyGrip.hover();
    await page.mouse.move(gripBox!.x + gripBox!.width / 2, originY);
    await page.mouse.down();
    await page.mouse.move(gripBox!.x + gripBox!.width / 2, dropY, { steps: 8 });
    const previewLabel = await page.locator('[data-item]').filter({ hasText: "Brief4A Ready Probe" }).first().locator("time").innerText();
    await page.mouse.up();
    const previewMatch = previewLabel.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    expect(previewMatch).toBeTruthy();
    let previewHour = Number(previewMatch![1]);
    const previewMinute = previewMatch![2];
    const previewPeriod = previewMatch![3]!.toUpperCase();
    if (previewPeriod === "PM" && previewHour !== 12) previewHour += 12;
    if (previewPeriod === "AM" && previewHour === 12) previewHour = 0;
    const previewDue = `${String(previewHour).padStart(2, "0")}:${previewMinute}`;
    expect(scaledDue).not.toBe(startDue);
    expect(scaledDue).not.toBe("12:00");
    expect(previewDue).toBe(scaledDue);
    await expect
      .poll(async () => {
        const row = await latestDraft(db, fx.departmentId, "brief4a_ready_probe");
        return row.keyTimeGroups.map((group) => group.dueLocal).sort().join(",");
      })
      .toBe([scaledDue, "12:00"].sort().join(","));
    const readyAfterDrag = await latestDraft(db, fx.departmentId, "brief4a_ready_probe");
    expect(readyAfterDrag.id).toBe(ready.id);
    const movedGroup = readyAfterDrag.keyTimeGroups.find((group) => group.dueLocal === scaledDue);
    expect(movedGroup?.dueLocal).toBe(scaledDue);
    expect(movedGroup?.rooms.map((room) => room.spaceId)).toEqual([fx.assignedSpaceId]);
    const untouchedGroup = readyAfterDrag.keyTimeGroups.find((group) => group.dueLocal === "12:00");
    expect(untouchedGroup?.rooms.map((room) => room.spaceId)).toEqual([roomB]);
    await page.reload({ waitUntil: "domcontentloaded" });
    const readyAfterReload = await latestDraft(db, fx.departmentId, "brief4a_ready_probe");
    expect(readyAfterReload.id).toBe(ready.id);
    expect(readyAfterReload.keyTimeGroups.map((group) => group.dueLocal).sort()).toEqual([scaledDue, "12:00"].sort());
    expect(readyAfterReload.keyTimeGroups.find((group) => group.dueLocal === scaledDue)?.rooms.map((room) => room.spaceId)).toEqual([
      fx.assignedSpaceId,
    ]);
    expect(readyAfterReload.keyTimeGroups.find((group) => group.dueLocal === "12:00")?.rooms.map((room) => room.spaceId)).toEqual([roomB]);

    await page.getByRole("button", { name: "Monday" }).click();
    const dinnerGrip = page.getByRole("button", { name: "Move Brief4A Dinner Probe" });
    await dinnerGrip.scrollIntoViewIfNeeded();
    await dinnerGrip.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await latestDraft(db, fx.departmentId, "brief4a_dinner_probe")).startLocal)
      .toBe("16:05");
    const dinnerAfterKeyboard = await latestDraft(db, fx.departmentId, "brief4a_dinner_probe");
    expect(dinnerAfterKeyboard.endLocal).toBe("19:20");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Monday" }).click();
    await expect(page.getByRole("button", { name: "Select Brief4A Dinner Probe" })).toBeVisible();
    expect((await latestDraft(db, fx.departmentId, "brief4a_dinner_probe")).startLocal).toBe("16:05");
    expect((await latestDraft(db, fx.departmentId, "brief4a_dinner_probe")).endLocal).toBe("19:20");
    await page.screenshot({ path: "/tmp/vssyl-4a-signed-in/reloaded-draft.png", fullPage: true });

    await page.getByRole("button", { name: "Select Brief4A Overnight Probe" }).click();
    await editor.getByRole("button", { name: "Close" }).click();
    await page.locator('[aria-label="Edit Brief4A Closing Probe"]').first().evaluate((node) => (node as HTMLElement).click());
    await expect(page.getByTestId("operating-rhythm-editor").getByRole("button", { name: "Save phase" })).toBeVisible();
    await editor.locator('input[name="endLocal"]').fill("05:55");
    await editor.getByRole("button", { name: "Save phase" }).click();
    await expect
      .poll(async () => (await latestDraft(db, fx.departmentId, "brief4a_closing_probe")).endLocal)
      .toBe("05:55");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator('[aria-label="Edit Brief4A Closing Probe"]').first().evaluate((node) => (node as HTMLElement).click());
    await expect(page.getByTestId("operating-rhythm-editor").getByRole("button", { name: "Save phase" })).toBeVisible();
    await expect(editor.locator('input[name="endLocal"]')).toHaveValue("05:55");
    await expect(editor.locator('input[name="startLocal"]')).toHaveValue("05:30");
    const closingSaved = await latestDraft(db, fx.departmentId, "brief4a_closing_probe");
    expect(closingSaved.overnight).toBe(false);
    expect(closingSaved.startLocal).toBe("05:30");
    expect(closingSaved.endLocal).toBe("05:55");
    const overnightParent = await latestDraft(db, fx.departmentId, "brief4a_overnight_probe");
    expect(overnightParent.startLocal).toBe("22:00");
    expect(overnightParent.endLocal).toBe("06:00");
    expect(overnightParent.overnight).toBe(true);

    const publishedAfter = await db.departmentOperationalCycle.findUniqueOrThrow({
      where: { id: publishedLunch.id },
    });
    expect(publishedAfter.status).toBe("PUBLISHED");
    expect(publishedAfter.startLocal).toBe(publishedLunch.startLocal);
    expect(publishedAfter.endLocal).toBe(publishedLunch.endLocal);

    const incomplete = await db.departmentOperationalCycle.create({
      data: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        stableKey: "brief4a_incomplete_probe",
        parentStableKey: "brief4a_lunch_probe",
        version: 1,
        label: "Brief4A Incomplete Probe",
        cycleType: "CUSTOM",
        displaySequence: 212,
        nodeKind: "KEY_TIME",
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: new Date(`${fx.serviceDateKey}T00:00:00Z`),
        locationMode: "EXPLICIT_UNITS",
        occurrenceTracking: "REQUIRED",
        keyPointGrain: "LOCATION",
        status: "DRAFT",
        keyTimeGroups: { create: [{ dueLocal: "11:50", displaySequence: 0 }] },
      },
    });
    createdIds.push(incomplete.id);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("make-operating-rhythm-live").click();
    await expect(page.getByRole("alert").or(page.getByRole("status")).first()).toBeVisible({ timeout: 10_000 });
    expect(
      (await db.departmentOperationalCycle.findFirstOrThrow({
        where: { departmentId: fx.departmentId, stableKey: "brief4a_lunch_probe", status: "DRAFT" },
      })).status,
    ).toBe("DRAFT");

    const supervisor = await openPersistent("brief-4a-supervisor");
    try {
      await loginPassword(supervisor.page, fx.supervisorEmail);
      await supervisor.page.goto(fx.builderCyclesPath, { waitUntil: "domcontentloaded" });
      await expect(supervisor.page.getByRole("heading", { name: "Operating Rhythm" })).toHaveCount(0);
      await expect(supervisor.page.getByTestId("operating-rhythm-editor")).toHaveCount(0);
      await expect(supervisor.page.getByTestId("make-operating-rhythm-live")).toHaveCount(0);
    } finally {
      await supervisor.context.close();
    }
  } finally {
    if (createdIds.length > 0) {
      await db.departmentOperationalCycle.deleteMany({
        where: { departmentId: fx.departmentId, stableKey: { startsWith: "brief4a_" } },
      });
    }
    await db.$disconnect();
    await context.close();
  }
});

function windowMinutes(startLocal: string, endLocal: string, overnight: boolean): number {
  const start = Number(startLocal.slice(0, 2)) * 60 + Number(startLocal.slice(3));
  let end = Number(endLocal.slice(0, 2)) * 60 + Number(endLocal.slice(3));
  if (overnight || end < start) end += 24 * 60;
  return end - start;
}

test("operating rhythm editor @ci-gate: next-day rename keeps duration on the same draft", async () => {
  test.setTimeout(180_000);
  const fx = loadFixtures();
  const db = prisma();
  const { context, page } = await openPersistent("brief-4a-nextday");
  try {
    const overnight = await db.departmentOperationalCycle.create({
      data: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        stableKey: "brief4a_nextday_probe",
        version: 1,
        label: "Brief4A Next Day Probe",
        description: "Keep Next Day Probe",
        cycleType: "CUSTOM",
        displaySequence: 240,
        nodeKind: "PERIOD",
        startLocal: "06:00",
        endLocal: "06:05",
        overnight: true,
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: new Date(`${fx.serviceDateKey}T00:00:00Z`),
        mealType: null,
        locationMode: "ALL_DEPARTMENT_UNITS",
        status: "DRAFT",
      },
    });
    const five = await db.departmentOperationalCycle.create({
      data: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        stableKey: "brief4a_fivemin_probe",
        version: 1,
        label: "Brief4A Five Minute Probe",
        description: "Keep Five Minute Probe",
        cycleType: "CUSTOM",
        displaySequence: 241,
        nodeKind: "PERIOD",
        startLocal: "06:00",
        endLocal: "06:05",
        overnight: false,
        applicableDaysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        effectiveFrom: new Date(`${fx.serviceDateKey}T00:00:00Z`),
        mealType: null,
        locationMode: "ALL_DEPARTMENT_UNITS",
        status: "DRAFT",
      },
    });
    const publishedLunch = await db.departmentOperationalCycle.findFirstOrThrow({
      where: { departmentId: fx.departmentId, stableKey: "jf_lunch_period", status: "PUBLISHED" },
    });

    await loginPassword(page, fx.managerEmail);
    await page.goto(fx.builderCyclesPath, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Operating Rhythm" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("6:00 AM – 6:05 AM next day")).toBeVisible();

    const editor = page.getByTestId("operating-rhythm-editor");
    await page.getByRole("button", { name: "Select Brief4A Next Day Probe" }).click();
    await expect(editor.getByText("Ends next day")).toBeVisible();
    await editor.getByLabel("Name").fill("Brief4A Next Day Renamed");
    await editor.getByRole("button", { name: "Save period" }).click();
    await expect
      .poll(async () => (await latestDraft(db, fx.departmentId, "brief4a_nextday_probe")).label)
      .toBe("Brief4A Next Day Renamed");
    const renamed = await latestDraft(db, fx.departmentId, "brief4a_nextday_probe");
    expect(renamed.id).toBe(overnight.id);
    expect(renamed.overnight).toBe(true);
    expect(renamed.startLocal).toBe("06:00");
    expect(renamed.endLocal).toBe("06:05");
    expect(windowMinutes(renamed.startLocal!, renamed.endLocal!, renamed.overnight)).toBe(1445);

    await page.getByRole("button", { name: "Select Brief4A Five Minute Probe" }).click();
    await editor.getByLabel("Name").fill("Brief4A Five Minute Renamed");
    await editor.getByRole("button", { name: "Save period" }).click();
    await expect
      .poll(async () => (await latestDraft(db, fx.departmentId, "brief4a_fivemin_probe")).label)
      .toBe("Brief4A Five Minute Renamed");
    const fiveRenamed = await latestDraft(db, fx.departmentId, "brief4a_fivemin_probe");
    expect(fiveRenamed.id).toBe(five.id);
    expect(fiveRenamed.overnight).toBe(false);
    expect(windowMinutes(fiveRenamed.startLocal!, fiveRenamed.endLocal!, fiveRenamed.overnight)).toBe(5);

    await page.reload({ waitUntil: "domcontentloaded" });
    const overnightReload = await latestDraft(db, fx.departmentId, "brief4a_nextday_probe");
    expect(overnightReload.id).toBe(overnight.id);
    expect(overnightReload.label).toBe("Brief4A Next Day Renamed");
    expect(overnightReload.overnight).toBe(true);
    expect(windowMinutes(overnightReload.startLocal!, overnightReload.endLocal!, overnightReload.overnight)).toBe(1445);
    const fiveReload = await latestDraft(db, fx.departmentId, "brief4a_fivemin_probe");
    expect(fiveReload.id).toBe(five.id);
    expect(fiveReload.overnight).toBe(false);
    expect(windowMinutes(fiveReload.startLocal!, fiveReload.endLocal!, fiveReload.overnight)).toBe(5);
    const publishedAfter = await db.departmentOperationalCycle.findUniqueOrThrow({
      where: { id: publishedLunch.id },
    });
    expect(publishedAfter.status).toBe("PUBLISHED");
    expect(publishedAfter.startLocal).toBe(publishedLunch.startLocal);
    expect(publishedAfter.endLocal).toBe(publishedLunch.endLocal);
    expect(publishedAfter.overnight).toBe(publishedLunch.overnight);
  } finally {
    await db.departmentOperationalCycle.deleteMany({
      where: { departmentId: fx.departmentId, stableKey: { startsWith: "brief4a_" } },
    });
    await db.$disconnect();
    await context.close();
  }
});
