import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { expectCanonicalOfflinePreparation, openCanonicalSpace, prepareCanonicalResponsibility, type CanonicalOfflineFixture } from "../offline-browser/canonical-journey";
import { demoPassword, ensureDeviceBoundAsAdmin, prisma, setNetworkOffline } from "../offline-browser/helpers";

type Fixture = { adminEmail: string; serviceDateKey: string; canonical: CanonicalOfflineFixture };

async function leave(page: Page, unbind = false, leavePending = false) {
  await page.getByTestId("account-menu-trigger").filter({ visible: true }).click();
  const panel = page.getByTestId("account-menu-panel").filter({ visible: true });
  await expect(panel).toBeVisible();
  const path = unbind ? "/api/auth/logout-full" : "/api/auth/logout";
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === "POST"),
    (async () => {
      await panel.getByTestId(unbind ? "account-menu-unbind" : "account-menu-sign-out").click();
      if (leavePending) {
        await expect(page.getByTestId("pin-sign-out-warning")).toBeVisible();
        await page.getByTestId("pin-sign-out-anyway").click();
      }
    })(),
  ]);
  expect(response.status()).toBe(200);
  // The menu navigates immediately after consuming the revocation JSON. A
  // second body read races Chromium discarding the previous page's resources.
  expect(response.headers()["content-type"]).toContain("application/json");
  await expect(page).toHaveURL(/\/login$/);
  const names = (await page.context().cookies()).map(c => c.name);
  expect(names).not.toContain("ltc_session");
  expect(names).not.toContain("ltc_offline_reauth");
  // Exercise the browser's secure device cookies on the loopback test server.
  return page.evaluate(async () => {
    const binding = await fetch("/api/auth/device-facility", { cache: "no-store" });
    if (!binding.ok) throw new Error("Cannot verify device binding");
    return binding.json();
  });
}

async function startBoundShift(page: Page) {
  const path = process.env.DIETARY_PILOT_FIXTURE_PATH ||
    join(process.cwd(), "tmp", "dietary-pilot-artifacts", "fixtures.json");
  const fx = JSON.parse(readFileSync(path, "utf8")) as Fixture;
  const pin = process.env.CANONICAL_STAFF_PIN;
  if (!pin || !/^\d{6}$/.test(pin)) throw new Error("Canonical PIN fixture required");
  const { facilityId, unitId, spaceId } = fx.canonical;
  const pinVersion = async () => {
    const db = prisma();
    try {
      const employee = await db.employee.findUniqueOrThrow({
        where: { id: fx.canonical.people.worker.employeeId },
        select: { sessionVersion: true },
      });
      return employee.sessionVersion;
    } finally {
      await db.$disconnect();
    }
  };
  const room = `/unit/${unitId}?space=${spaceId}`;
  const expected = { facility: { id: facilityId }, unit: { id: unitId } };
  const dialogs: string[] = [];
  page.on("dialog", async dialog => {
    const safe = dialog.type() === "confirm" && dialog.message().includes("removes 0 pending offline actions");
    dialogs.push(safe ? "empty unbind" : "unexpected");
    if (safe) await dialog.accept();
    else await dialog.dismiss();
  });

  await prepareCanonicalResponsibility(page, fx.canonical, fx.serviceDateKey);
  await ensureDeviceBoundAsAdmin(page, fx.adminEmail, unitId);
  await expect(page.getByTestId("account-menu-trigger").filter({ visible: true })).toBeVisible();
  expect(await leave(page)).toMatchObject(expected);
  const keypad = page.getByText("Enter your 6-digit PIN", { exact: true });
  const shift = page.getByTestId("employee-runtime-experience");
  const enter = async () => {
    await expect(keypad).toBeVisible();
    for (const digit of pin) await page.getByRole("button", { name: digit, exact: true }).click();
    await page.getByRole("button", { name: "Go", exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname === `/unit/${unitId}`);
    await page.goto(room);
    await expect(shift).toBeVisible();
    await expect(shift).toHaveAttribute("data-grain", "space");
    await expect(page.getByTestId("employee-runtime-assignment")).not.toContainText("No confirmed assignment");
  };
  await enter();
  return { fx, shift, enter, room, expected, dialogs, keypad, pinVersion };
}

test("shared tablet ends a PIN shift, retains the lock and lets only the admin unbind @ci-gate", async ({ page }) => {
  const { fx, shift, room, expected, dialogs, keypad, pinVersion } = await startBoundShift(page);
  await expect(page.getByTestId("account-menu-unbind")).toHaveCount(0);
  const denied = await page.evaluate(async () => (await fetch("/api/auth/logout-full", {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}", redirect: "error",
  })).status);
  expect(denied).toBe(403);
  const version = await pinVersion();
  expect(await leave(page)).toMatchObject(expected);
  await expect(keypad).toBeVisible();

  expect(await pinVersion()).toBe(version + 1);
  await page.goBack();
  await expect(shift).toHaveCount(0);
  await expect(keypad).toBeVisible();
  await page.reload();
  await expect(keypad).toBeVisible();
  await page.goto(room);
  await expect(page).toHaveURL(/\/login$/);
  await expect(shift).toHaveCount(0);
  await expect(keypad).toBeVisible();

  // Authenticate again without adding any cookies or reconstructing the lock.
  await page.getByRole("button", { name: "Sign in with email instead" }).click();
  await page.getByLabel("Email", { exact: true }).fill(fx.adminEmail);
  await page.getByLabel("Password", { exact: true }).fill(demoPassword());
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByTestId("account-menu-trigger").filter({ visible: true })).toBeVisible();
  expect(await leave(page, true)).toEqual({ facility: null, unit: null });
  await page.reload();
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  await expect(keypad).toHaveCount(0);
  expect(dialogs).toEqual(["empty unbind"]);
});

test("pending PIN work stays private and commits once after reviewed recovery @ci-gate", async ({ page, context }) => {
  page.setDefaultTimeout(25_000);
  const { fx, expected, enter, dialogs } = await startBoundShift(page);
  await expectCanonicalOfflinePreparation(page);
  const status = page.getByTestId("space-offline-status");
  const result = page.getByTestId("space-command-result");
  const recovery = page.getByTestId("space-offline-recovery");
  const actions = page.getByTestId("space-recover-issuance");
  await setNetworkOffline(context, true, page);
  try {
    await expect(status).toContainText("Offline");
    await page.getByTestId("space-assignment-complete").click();
    await expect(result).toContainText("pending");
  } finally {
    await setNetworkOffline(context, false, page);
  }
  const queued = await page.evaluate(async () => {
    const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
    const row = (await store.envelopes()).find((r: { id: string }) => r.id === store.activeId());
    const [command] = (await store.read(row)).commands;
    return { issuance: row.id as string, command: command.id as string, assignment: command.target as string };
  });
  // Reconnecting keeps the offline-only view until the worker explicitly
  // returns to the live Space. That is where the account menu is available.
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
  await page.getByRole("link", { name: "Return to live Space", exact: true }).click();
  await expect(page.getByTestId("account-menu-trigger").filter({ visible: true })).toBeVisible();
  await expect(result).toContainText("pending");
  expect(await leave(page, false, true)).toMatchObject(expected);
  await openCanonicalSpace(page, fx.canonical, fx.canonical.people.secondWorker.email);
  await expect(status).toContainText("No unlocked");
  await recovery.click();
  await expect(page.getByText(/Sign in again with the same account/)).toBeVisible();
  await expect(actions).toHaveCount(0);
  await expect(result).toHaveCount(0);
  expect(await leave(page)).toMatchObject(expected);

  await enter();
  await recovery.click();
  await expect(actions.filter({ hasText: queued.issuance })).toBeVisible();
  await actions.filter({ hasText: queued.issuance }).click();
  await expect(status).toContainText("intent review only");
  await expect(result).toContainText("pending");
  await expect(page.getByTestId("space-assignment-complete")).toHaveCount(0);

  // Review must submit the original identity. Reconciliation after a lost
  // response and a second click must never create another completion.
  const db = prisma();
  try {
    const receipts = () => db.offlineSyncReceipt.findMany({ where: { issuanceId: queued.issuance } });
    expect(await receipts()).toHaveLength(0);
    const sync = page.getByTestId("space-offline-sync");
    await sync.click();
    await expect(result).toContainText("committed");
    await sync.click();
    expect(await receipts()).toMatchObject([{
      clientCommandId: queued.command, actorEmployeeId: fx.canonical.people.worker.employeeId,
      resultCategory: "ACCEPTED", authoritativeRecordId: queued.assignment, serverAcceptedAt: expect.any(Date),
    }]);
    expect(await db.offlineConflict.count({ where: { clientCommandId: queued.command } })).toBe(0);
    const assignment = await db.operationalAssignment.findUniqueOrThrow({ where: { id: queued.assignment } });
    expect(assignment.status).toBe("COMPLETED");
  } finally {
    await db.$disconnect();
  }
  expect(await leave(page)).toMatchObject(expected);
  expect(dialogs).toEqual([]);
});

test("PIN warning allows cancellation and explicit sync before leaving @ci-gate", async ({ page }) => {
  page.setDefaultTimeout(25_000);
  const { expected, pinVersion, dialogs } = await startBoundShift(page);
  await expectCanonicalOfflinePreparation(page);
  const version = await pinVersion();
  const result = page.getByTestId("space-command-result");
  await page.getByTestId("space-assignment-complete").click();
  await expect(result).toContainText("pending");
  await page.getByTestId("account-menu-trigger").filter({ visible: true }).click();
  const leaveButton = page.getByTestId("account-menu-sign-out").filter({ visible: true });
  const warning = page.getByTestId("pin-sign-out-warning");
  await leaveButton.click();
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("Work still needs review");
  await expect(page.getByTestId("pin-sign-out-anyway")).toBeVisible();
  expect(await warning.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  })).toBe(true);
  await page.getByTestId("pin-sign-out-cancel").click();
  await expect(warning).toHaveCount(0);
  await expect(result).toContainText("pending");
  await leaveButton.click();
  await page.getByTestId("pin-sign-out-review").click();
  const sync = page.getByTestId("space-offline-sync");
  await expect(sync).toBeFocused();
  expect(await pinVersion()).toBe(version);
  await expect(result).toContainText("pending");
  await sync.click();
  await expect(result).toContainText("committed");
  expect(await leave(page)).toMatchObject(expected);
  expect(await pinVersion()).toBe(version + 1);
  expect(dialogs).toEqual([]);
});
