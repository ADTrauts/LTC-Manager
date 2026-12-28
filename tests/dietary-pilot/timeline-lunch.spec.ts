/**
 * Signed-in 17-room Lunch certification.
 * STAFF records one Lunch start. SUPERVISOR and GM see the same occurrence.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, chromium, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import { requireBoundVerificationDatabase } from "../../scripts/verify/lib/timeline-records-guard.mjs";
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
  timelineManagerEmail: string;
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
    datasources: { db: { url: requireBoundVerificationDatabase() } },
  });
  const staff = await openPersistent(`timeline-staff-${Date.now()}`);
  const supervisor = await openPersistent("timeline-supervisor");
  const lead = await openPersistent("timeline-manager");
  const manager = await openPersistent("timeline-non-head");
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
    let preparations = 0;
    staff.page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/offline/runtime-bundle" &&
        request.postDataJSON()?.action === "prepare"
      ) {
        preparations += 1;
      }
    });
    const next = staff.page.getByTestId("employee-runtime-next");
    const start = next.getByRole("button", { name: /Start|Confirm service start/ });
    const why = next.getByRole("button", { name: "Why is this next?" });

    // Only the disposable pilot's assigned room differs from the published definition.
    const expectation = db.operationalCycleKeyTimeDayExpectation;
    const where = { id: fx.assignedExpectationId };
    const original = await expectation.findUniqueOrThrow({ where, select: { cycleVersion: true, updatedAt: true } });
    try {
      await expectation.update({ where, data: { cycleVersion: original.cycleVersion + 1 } });
      await staff.page.goto(spaceUrl, { waitUntil: "domcontentloaded" });
      await expect(next.getByRole("heading").first()).toHaveText("Lunch start", { timeout: 30_000 });
      await expect(start).toBeVisible();
      await expect(start).toHaveAttribute("aria-controls", `employee-key-time-${encodeURIComponent(fx.assignedExpectationId)}`);
      await expect(why).toHaveCount(0);
      await expect(next).not.toContainText("Job Flow as of");
      expect(preparations).toBe(0);
    } finally {
      await expectation.update({ where, data: original });
    }

    await staff.page.goto(spaceUrl, { waitUntil: "domcontentloaded" });
    await expect(staff.page.getByTestId("employee-runtime-experience")).toBeVisible({ timeout: 30_000 });
    await expect(next.getByRole("heading").first()).toHaveText("Lunch start");
    await expect(start).toBeVisible();
    const controlId = await start.getAttribute("aria-controls");
    expect(controlId, "Employee Next focuses the Lunch start control").toBeTruthy();
    const here = new URL(staff.page.url());
    expect(here.pathname).toBe(`/unit/${fx.unitId}`);
    expect(here.searchParams.get("space")).toBe(fx.assignedSpaceId);
    const actualsBefore = await db.operationalCycleKeyPointActual.count({
      where: { cycleId: fx.lunchStartCycleId, spaceId: fx.assignedSpaceId },
    });
    await expect(staff.page.getByTestId("canonical-space-offline")).toBeVisible({ timeout: 30_000 });
    const prepare = staff.page.getByTestId("space-offline-prepare");
    await expect(prepare, "Lunch certification starts from an unprepared room").toBeVisible({ timeout: 30_000 });
    await why.click();
    await expect(next.getByRole("status")).toContainText("This Key Point");
    await expect(next.getByRole("status")).toContainText("Job Flow as of");
    expect(preparations).toBe(0);
    await expect(staff.page).toHaveURL(here.href);

    // Simulate the panel after reconciliation cleared its pending flag. No command is submitted.
    const tablet = staff.page.getByTestId("canonical-space-offline");
    await tablet.evaluate(root => {
      const result = document.createElement("p");
      result.dataset.testid = "space-command-result";
      result.dataset.syntheticResult = "true";
      result.textContent = "Result: conflict";
      root.append(result);
    });
    await expect(why).toHaveAttribute("aria-expanded", "false");
    await expect(next.getByRole("status")).toContainText("unavailable");
    await why.click();
    await expect(next).not.toContainText("Job Flow as of");
    await expect(why).toHaveAttribute("aria-expanded", "false");
    await tablet.locator('[data-synthetic-result="true"]').evaluate(el => el.remove());
    await why.click();
    await expect(why).toHaveAttribute("aria-expanded", "true");
    await why.click();
    await expect(why).toHaveAttribute("aria-expanded", "false");
    await start.click();
    await expect(staff.page).toHaveURL(here.href);
    await expect(prepare).toBeFocused();
    await expect(staff.page.locator(`#${controlId}`)).toHaveCount(0);
    expect(preparations, "Opening Start must not prepare the room").toBe(0);
    await expectCanonicalOfflinePreparation(staff.page);
    expect(preparations).toBe(1);
    const preparedId = await staff.page.evaluate(async () => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      return store.activeId() as string | null;
    });
    expect(preparedId, "Expected an active issuance after Save").toBeTruthy();
    await expect(staff.page.getByTestId("space-offline-status")).toContainText(/Prepared on this tablet/i, { timeout: 30_000 });
    await expect(staff.page.locator(`#${controlId}`)).toBeFocused();
    await expect(staff.page.locator(`#${controlId}`)).toHaveAttribute("data-expectation-id", fx.assignedExpectationId);
    await start.click();
    await expect(staff.page.locator(`#${controlId}`)).toBeFocused();
    await expect(staff.page.locator(`#${controlId}`)).toHaveAttribute("data-expectation-id", fx.assignedExpectationId);
    expect(
      await db.operationalCycleKeyPointActual.count({
        where: { cycleId: fx.lunchStartCycleId, spaceId: fx.assignedSpaceId },
      }),
    ).toBe(actualsBefore);
    await expect(next.getByRole("heading").first()).toHaveText("Lunch start");

    const lunchActual = staff.page.locator(`[data-testid="space-key-time-actual"][data-expectation-id="${fx.assignedExpectationId}"]`);
    await expect(lunchActual).toBeVisible();
    const markerOffered = await staff.page.getByTestId("space-key-time-actual").evaluateAll((buttons) =>
      buttons.some((button) => (button.parentElement?.textContent ?? "").includes("Service marker")),
    );
    expect(markerOffered).toBe(false);
    await waitForServiceWorkerControl(staff.page);
    await setNetworkOffline(staff.context, true, staff.page);
    await staff.page.reload({ waitUntil: "domcontentloaded" });
    await expect(staff.page.getByTestId("space-offline-status")).toContainText("Offline — prepared");
    await lunchActual.click();
    await expect(staff.page.getByTestId("space-command-result")).toContainText("pending");

    const queued = await staff.page.evaluate(async () => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      const id = store.activeId();
      const row = (await store.envelopes()).find((entry: { id: string }) => entry.id === id);
      const { commands } = await store.read(row);
      return {
        id,
        commands: commands as Array<{ id: string; issuanceId: string; kind: string; target: string; status: string }>,
      };
    });
    expect(queued.id, "Offline reload must preserve the initial issuance").toBe(preparedId);
    expect(queued.commands[0]?.issuanceId).toBe(preparedId);
    expect(queued.commands[0]?.id).toBeTruthy();
    expect(queued.commands[0]?.status).toBe("pending");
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
    expect(syncResponse.request().postDataJSON().commands).toMatchObject([
      { id: queued.commands[0]!.id, issuanceId: preparedId, kind: "KEY_TIME_ACTUAL", target: fx.assignedExpectationId },
    ]);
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
    await expect(staff.page.getByTestId("employee-runtime-next").getByRole("heading").first()).toHaveText("Second side");
    const markerStillOffered = await staff.page.getByTestId("space-key-time-actual").evaluateAll((buttons) =>
      buttons.some((button) => (button.parentElement?.textContent ?? "").includes("Service marker")),
    );
    expect(markerStillOffered).toBe(false);
    expect(preparations, "The entire Lunch journey uses exactly one Save").toBe(1);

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

    await loginPassword(lead.page, accounts.gmEmail);
    await lead.page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    const totals = lead.page.getByTestId("dashboard-card-timeline");
    await expect(totals).toContainText("Lunch start");
    await expect(totals).toContainText("16 of 17");
    await expect(totals.getByTestId("room-status-reason")).toHaveCount(0);

    await loginPassword(manager.page, accounts.timelineManagerEmail);
    const timeline = manager.page.getByTestId("dashboard-card-timeline");
    await expect(timeline).toHaveAttribute("data-clock", "overview");
    // One unconfirmed room, reached through both existing read-only surfaces.
    const room = await db.unitSpace.findUniqueOrThrow({ where: { id: holdout.spaceId }, select: { name: true } });
    const dashboardUrl = manager.page.url();
    const detail = manager.page.getByTestId("dashboard-clock-detail");
    await expect(async () => {
      if (!await detail.isVisible()) {
        await timeline.getByRole("button", { name: "Expand", exact: true }).click({ timeout: 1500 });
      }
      await expect(detail).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 20000 });
    const expandAll = detail.getByRole("button", { name: "Expand all", exact: true });
    if (await expandAll.isVisible()) await expandAll.click();
    await detail.locator("button.milestone", { hasText: "Lunch start" }).click();
    const sheet = manager.page.getByRole("dialog");
    await sheet.locator("button.detailRow", { hasText: room.name }).click();
    await expect(sheet.getByRole("heading", { level: 2 })).toContainText(room.name);
    await expect(sheet).toContainText("Unconfirmed");
    const status = sheet.getByTestId("room-status-reason");
    await status.locator("summary").click();
    await expect(status.locator("p").first()).toBeVisible();
    await expect(status).toContainText("no recorded confirmation");
    await expect(status).toContainText(`Timeline as of ${fx.serviceDateKey}`);
    await expect(manager.page).toHaveURL(dashboardUrl);
    await sheet.getByRole("button", { name: "Back to Lunch start" }).click();
    await expect(status).toHaveCount(0);
    await sheet.locator("button.detailRow", { hasText: room.name }).click();
    await expect(status.locator("p").first()).toBeHidden();
    await manager.page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    await supervisor.page.setViewportSize({ width: 390, height: 844 });
    await supervisor.page.goto("/units", { waitUntil: "domcontentloaded" });
    const locationsUrl = supervisor.page.url();
    const href = `/unit/${fx.unitId}?space=${holdout.spaceId}#milestones`;
    const card = supervisor.page.getByTestId("exception-first-location-card").filter({
      has: supervisor.page.locator(`a[href="${href}"]`),
    });
    await expect(card).toContainText("At risk");
    const risk = card.getByTestId("room-status-reason");
    await risk.locator("summary").focus();
    await supervisor.page.keyboard.press("Enter");
    await expect(risk.locator("p").first()).toBeVisible();
    await expect(risk).toContainText("no recorded confirmation");
    await expect(risk).toContainText(`Locations as of ${fx.serviceDateKey}`);
    await expect(card.getByRole("link")).toHaveAttribute("href", href);
    await expect(supervisor.page).toHaveURL(locationsUrl);
    expect(await risk.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    expect(await db.operationalCycleKeyTimeDayExpectation.findUniqueOrThrow({
      where: { id: fx.holdoutExpectationId },
    })).toEqual(holdout);
    expect(await db.operationalCycleKeyPointActual.count({
      where: { cycleId: fx.lunchStartCycleId, serviceDate: assigned.serviceDate },
    })).toBe(16);

    // These two fields are built together in the fixture. The queued command
    // target above is the expectation id. The dated Employee Next key is
    // asserted on flow.next.sourceId in the hermetic eligibility test.
    expect(fx.occurrenceKey).toBe(`key-point:${fx.serviceDateKey}:${fx.assignedExpectationId}`);
  } finally {
    await staff.context.close();
    await supervisor.context.close();
    await lead.context.close();
    await manager.context.close();
    await db.$disconnect();
  }
});
