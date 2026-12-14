/**
 * Signed-in 17-room Lunch certification.
 * STAFF records one Lunch start. SUPERVISOR and GM see the same occurrence.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, chromium, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import { expectCanonicalOfflinePreparation } from "../offline-browser/canonical-journey";
import { setNetworkOffline, waitForServiceWorkerControl } from "../offline-browser/helpers";

type TimelineLunch = {
  facilityId: string;
  departmentId: string;
  serviceDateKey: string;
  unitId: string;
  staffEmail: string;
  assignmentId: string;
  planId: string;
  lunchStartCycleId: string;
  assignedSpaceId: string;
  assignedExpectationId: string;
  holdoutExpectationId: string;
  occurrenceKey: string;
  roomCount: number;
};

type Fixtures = {
  timelineLunch: TimelineLunch;
  supervisorEmail: string;
  gmEmail: string;
  adminEmail: string;
};

const profileDir = process.env.DIETARY_PILOT_PROFILE_DIR || "tmp/dietary-pilot-profile";

function loadFixtures(): Fixtures {
  const path =
    process.env.DIETARY_PILOT_FIXTURE_PATH ||
    join(process.cwd(), "tmp", "dietary-pilot-artifacts", "fixtures.json");
  return JSON.parse(readFileSync(path, "utf8")) as Fixtures;
}

function demoPassword(): string {
  const pw = process.env.SEED_DEMO_PASSWORD;
  if (!pw) throw new Error("SEED_DEMO_PASSWORD required");
  return pw;
}

async function openPersistent(suffix: string): Promise<{ context: BrowserContext; page: Page }> {
  const dir = `${profileDir}-${suffix}-${test.info().project.name}`;
  const context = await chromium.launchPersistentContext(dir, {
    headless: true,
    viewport: { width: 1280, height: 720 },
    baseURL: process.env.DIETARY_PILOT_BASE_URL,
    serviceWorkers: "allow",
  });
  const page = context.pages()[0] || (await context.newPage());
  return { context, page };
}

async function loginPassword(page: Page, email: string) {
  const context = page.context();
  const deviceCookies = (await context.cookies()).filter(
    (cookie) => cookie.name === "ltc_device_facility" || cookie.name === "ltc_device_unit",
  );
  const res = await page.request.post("/api/auth/login", {
    data: { email, password: demoPassword() },
    headers: { "content-type": "application/json" },
  });
  expect(res.ok(), `password login failed status=${res.status()}`).toBeTruthy();
  const unitCookie = deviceCookies.find((cookie) => cookie.name === "ltc_device_unit");
  if (unitCookie) await context.addCookies([unitCookie]);
  await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15_000 });
}

async function bindDevice(page: Page, unitId: string) {
  const result = await page.evaluate(async (uid) => {
    const res = await fetch("/api/auth/bind-device", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ unitId: uid }),
      credentials: "same-origin",
    });
    return { ok: res.ok, status: res.status };
  }, unitId);
  expect(result.ok, `bind-device failed status=${result.status}`).toBeTruthy();
}

test("17-room Lunch start stays one actual @ci-gate", async ({}, info) => {
  test.skip(info.project.name !== "chromium", "One completion of the open Lunch start room.");
  test.setTimeout(180_000);
  const fx = loadFixtures().timelineLunch;
  const accounts = loadFixtures();
  const db = new PrismaClient({
    datasources: { db: { url: process.env.VERIFY_DATABASE_URL || process.env.DATABASE_URL } },
  });
  const staff = await openPersistent("timeline-staff");
  const supervisor = await openPersistent("timeline-supervisor");
  const manager = await openPersistent("timeline-manager");
  try {
    await db.operationalAssignmentPlan.update({
      where: { id: fx.planId },
      data: { status: "CONFIRMED", confirmedAt: new Date() },
    });

    await loginPassword(staff.page, accounts.adminEmail);
    await bindDevice(staff.page, fx.unitId);
    const deviceCookies = (await staff.context.cookies()).filter(
      (cookie) => cookie.name === "ltc_device_facility" || cookie.name === "ltc_device_unit",
    );
    await staff.page.request.post("/api/auth/logout").catch(() => {});
    await staff.context.addCookies(deviceCookies);
    await loginPassword(staff.page, fx.staffEmail);

    const spaceUrl = `/unit/${fx.unitId}?space=${fx.assignedSpaceId}`;
    await staff.page.goto(spaceUrl, { waitUntil: "domcontentloaded" });
    await expect(staff.page.getByTestId("employee-runtime-experience")).toBeVisible({ timeout: 30_000 });
    const next = staff.page.getByTestId("employee-runtime-next");
    await expect(next.locator("p").first()).toHaveText("Lunch start");
    const start = next.getByRole("link", { name: "Start" });
    const startHref = await start.getAttribute("href");
    expect(startHref, "Employee Next Start link").toBeTruthy();
    const here = new URL(staff.page.url());
    const destination = new URL(startHref!, here);
    const sameScreen =
      destination.pathname === here.pathname &&
      destination.searchParams.get("space") === fx.assignedSpaceId;
    info.annotations.push({
      type: "start-destination",
      description: `${startHref} sameScreen=${sameScreen}`,
    });
    expect(destination.pathname).toBe(`/unit/${fx.unitId}`);
    expect(destination.searchParams.get("space")).toBe(fx.assignedSpaceId);
    await start.click();
    await expect(staff.page).toHaveURL(here.href);
    await expect(next.locator("p").first()).toHaveText("Lunch start");

    await expectCanonicalOfflinePreparation(staff.page);
    const markerOffered = await staff.page.getByTestId("space-key-time-actual").evaluateAll((buttons) =>
      buttons.some((button) => (button.parentElement?.textContent ?? "").includes("Service marker")),
    );
    expect(markerOffered).toBe(false);
    await waitForServiceWorkerControl(staff.page);
    await setNetworkOffline(staff.context, true, staff.page);
    await staff.page.reload({ waitUntil: "domcontentloaded" });
    await expect(staff.page.getByTestId("space-offline-status")).toContainText("Offline — prepared");
    const clickedLunch = await staff.page.getByTestId("space-key-time-actual").evaluateAll((buttons) => {
      const match = buttons.find((button) => (button.parentElement?.textContent ?? "").includes("Lunch start"));
      if (!(match instanceof HTMLButtonElement)) return false;
      match.click();
      return true;
    });
    expect(clickedLunch).toBe(true);
    await expect(staff.page.getByTestId("space-command-result")).toContainText("pending");

    const queued = await staff.page.evaluate(async () => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      const id = store.activeId();
      const row = (await store.envelopes()).find((entry: { id: string }) => entry.id === id);
      const { commands } = await store.read(row);
      return {
        id,
        commands: commands as Array<{ id: string; kind: string; target: string; status: string }>,
      };
    });
    expect(queued.commands.map((command) => command.kind)).toEqual(["KEY_TIME_ACTUAL"]);
    expect(queued.commands[0]?.target).toBe(fx.assignedExpectationId);

    await setNetworkOffline(staff.context, false, staff.page);
    const synced = staff.page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/offline/runtime-sync") &&
        response.request().method() === "POST" &&
        response.request().postDataJSON()?.action === "sync",
    );
    await staff.page.getByTestId("space-offline-sync").click();
    const syncResponse = await synced;
    expect(syncResponse.ok()).toBeTruthy();
    const { outcomes } = await syncResponse.json();
    expect(outcomes[0]?.id).toBe(queued.commands[0]!.id);
    expect(outcomes[0]?.status).toBe("committed");

    const replay = await staff.page.evaluate(async (body) => {
      const response = await fetch("/api/offline/runtime-sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      return { status: response.status };
    }, syncResponse.request().postDataJSON());
    expect(replay.status).toBe(200);

    const assigned = await db.operationalCycleKeyTimeDayExpectation.findUniqueOrThrow({
      where: { id: fx.assignedExpectationId },
    });
    const actualWhere = {
      cycleId: assigned.cycleId,
      spaceId: assigned.spaceId,
      serviceDate: assigned.serviceDate,
    };
    expect(await db.operationalCycleKeyPointActual.count({ where: actualWhere })).toBe(1);
    expect(await db.operationalCycleKeyPointActual.count({
      where: { cycleId: fx.lunchStartCycleId, serviceDate: assigned.serviceDate },
    })).toBe(16);
    const holdout = await db.operationalCycleKeyTimeDayExpectation.findUniqueOrThrow({
      where: { id: fx.holdoutExpectationId },
    });
    expect(await db.operationalCycleKeyPointActual.count({
      where: { cycleId: fx.lunchStartCycleId, spaceId: holdout.spaceId, serviceDate: assigned.serviceDate },
    })).toBe(0);
    const assignment = await db.operationalAssignment.findUniqueOrThrow({ where: { id: fx.assignmentId } });
    expect(assignment.status).not.toBe("COMPLETED");

    await staff.page.goto(spaceUrl, { waitUntil: "domcontentloaded" });
    await expect(staff.page.getByTestId("employee-runtime-next").locator("p").first()).toHaveText("Second side");
    const markerStillOffered = await staff.page.getByTestId("space-key-time-actual").evaluateAll((buttons) =>
      buttons.some((button) => (button.parentElement?.textContent ?? "").includes("Service marker")),
    );
    expect(markerStillOffered).toBe(false);

    await loginPassword(supervisor.page, accounts.supervisorEmail);
    await supervisor.page.goto("/staffing/cycles", { waitUntil: "domcontentloaded" });
    const groups = supervisor.page.getByTestId("supervisor-key-time-groups");
    const lunchGroup = groups.locator("div.rounded-xl").filter({ hasText: "Lunch start" });
    await expect(lunchGroup).toContainText("16/17 rooms complete", { timeout: 25_000 });
    const rooms = lunchGroup.getByTestId("supervisor-key-time-room");
    await expect(rooms).toHaveCount(17);
    await expect(rooms.filter({ hasText: /overdue/i })).toHaveCount(1);
    const markerGroup = groups.locator("div.rounded-xl").filter({ hasText: "Service marker" });
    await expect(markerGroup).toBeVisible();
    await expect(markerGroup.getByTestId("complete-key-time")).toHaveCount(0);

    await loginPassword(manager.page, accounts.gmEmail);
    await manager.page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    const timeline = manager.page.getByTestId("dashboard-card-timeline");
    await expect(timeline).toContainText("Lunch start");
    await expect(timeline).toContainText("16 of 17");
    // These two fields are built together in the fixture. The queued command
    // target above is the expectation id. The dated Employee Next key is
    // asserted on flow.next.sourceId in the hermetic eligibility test.
    expect(fx.occurrenceKey).toBe(`key-point:${fx.serviceDateKey}:${fx.assignedExpectationId}`);
  } finally {
    await staff.context.close();
    await supervisor.context.close();
    await manager.context.close();
    await db.$disconnect();
  }
});
