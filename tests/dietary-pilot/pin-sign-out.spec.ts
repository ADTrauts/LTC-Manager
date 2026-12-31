import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { prepareCanonicalResponsibility, type CanonicalOfflineFixture } from "../offline-browser/canonical-journey";
import { demoPassword, ensureDeviceBoundAsAdmin, prisma } from "../offline-browser/helpers";

type Fixture = { adminEmail: string; serviceDateKey: string; canonical: CanonicalOfflineFixture };

async function leave(page: Page, unbind = false) {
  await page.getByTestId("account-menu-trigger").filter({ visible: true }).click();
  const panel = page.getByTestId("account-menu-panel").filter({ visible: true });
  await expect(panel).toBeVisible();
  const path = unbind ? "/api/auth/logout-full" : "/api/auth/logout";
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === "POST"),
    panel.getByTestId(unbind ? "account-menu-unbind" : "account-menu-sign-out").click(),
  ]);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ outcome: "revoked" });
  await expect(page).toHaveURL(/\/login$/);
  const names = (await page.context().cookies()).map(c => c.name);
  expect(names).not.toContain("ltc_session");
  expect(names).not.toContain("ltc_offline_reauth");
  const binding = await page.request.get("/api/auth/device-facility");
  expect(binding.ok()).toBeTruthy();
  return binding.json();
}

test("shared tablet ends a PIN shift, retains the lock and lets only the admin unbind @ci-gate", async ({ page }) => {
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
  await expect(keypad).toBeVisible();
  for (const digit of pin) await page.getByRole("button", { name: digit, exact: true }).click();
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === `/unit/${unitId}`);
  await page.goto(room);
  const shift = page.getByTestId("employee-runtime-experience");
  await expect(shift).toBeVisible();
  await expect(shift).toHaveAttribute("data-grain", "space");
  await expect(page.getByTestId("employee-runtime-assignment")).not.toContainText("No confirmed assignment");
  await expect(page.getByTestId("account-menu-unbind")).toHaveCount(0);
  const denied = await page.request.post("/api/auth/logout-full", { data: {}, maxRedirects: 0 });
  expect(denied.status()).toBe(403);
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
