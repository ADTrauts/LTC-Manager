import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

type Fixtures = {
  populated: {
    email: string;
    supervisorEmail: string;
    departmentId: string;
  };
};

function loadFixtures(): Fixtures {
  const path =
    process.env.DASHBOARD_BROWSER_FIXTURE_PATH ||
    join(process.cwd(), "tmp", "dashboard-browser-artifacts", "fixtures.json");
  return JSON.parse(readFileSync(path, "utf8")) as Fixtures;
}

async function signIn(browser: Browser, email: string): Promise<{ context: BrowserContext; page: Page }> {
  const baseURL = process.env.DASHBOARD_BROWSER_BASE_URL;
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password) throw new Error("SEED_DEMO_PASSWORD required");
  const res = await page.request.post("/api/auth/login", {
    data: { email, password },
    headers: { "content-type": "application/json" },
  });
  expect(res.ok(), `password login failed status=${res.status()}`).toBeTruthy();
  return { context, page };
}

test("populated supervisor clock @ci-gate: Department and Team stay scoped", async ({ browser }) => {
  test.setTimeout(180_000);
  const fx = loadFixtures();
  const { context, page } = await signIn(browser, fx.populated.supervisorEmail);
  const artifactDir = process.env.DASHBOARD_BROWSER_ARTIFACT_DIR || join(process.cwd(), "tmp", "dashboard-browser-artifacts");
  try {
    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("dashboard-v2")).toBeVisible();
    await expect(page.locator(":text('Loading…'):visible")).toHaveCount(0);
    await expect(page.getByTestId("dashboard-scope")).toHaveText("Food & Nutrition");
    await expect(page.getByTestId("dashboard-lens")).toBeVisible();
    const pair = page.getByTestId("dashboard-clock-pair");
    const shift = page.locator("[data-testid='dashboard-card-shift_now']:visible");
    const attention = page.locator("[data-testid='dashboard-card-attention']:visible");
    await expect(pair).toHaveCount(1);
    await expect(shift).toHaveCount(1);
    await expect(attention).toHaveCount(1);
    await expect(page.getByTestId("dashboard-card-timeline")).toHaveCount(0);
    await expect(shift).toHaveAttribute("data-clock", "overview");
    await expect(shift.getByRole("heading", { name: "Shift now" })).toBeVisible();
    await expect(shift.locator(".timeRow", { hasText: "Servery ready" })).toContainText("2 of 3");
    await expect(shift.locator(".timeRow", { hasText: "Service started" })).toContainText("3 to review");
    await expect(shift.getByText("Service marker")).toBeVisible();
    await expect(shift.locator("button.timeRow", { hasText: "Service marker" })).toHaveCount(0);
    await expect(shift.getByText("Operating Rhythm")).toBeVisible();
    await expect(shift.getByText("First open")).toBeVisible();
    await expect(shift.locator(".ritem")).toContainText("Servery ready");
    await page.screenshot({ path: join(artifactDir, "supervisor-department-1440.png"), fullPage: true });
    await pair.screenshot({ path: join(artifactDir, "supervisor-department-pair-1440.png") });

    await expect(async () => {
      if ((await pair.getAttribute("data-expanded")) !== "true") {
        await page.locator("[data-intent='expand']").click();
      }
      await expect(pair).toHaveAttribute("data-expanded", "true", { timeout: 2_000 });
    }).toPass();
    const detail = page.getByTestId("dashboard-clock-detail");
    await expect(detail).toBeVisible();
    await expect(detail.getByRole("heading", { name: "Shift now" })).toBeVisible();
    await detail.getByRole("button", { name: "Serveries", exact: true }).click();
    await expect(detail.getByText("Lunch by servery")).toBeVisible();
    await expect(detail.locator(".unitrow").filter({ hasText: "Servery 1" })).toHaveCount(1);
    await expect(detail.locator(".unitrow").filter({ hasText: "Servery 2" })).toHaveCount(1);
    await expect(detail.locator(".unitrow").filter({ hasText: "Servery 3" })).toHaveCount(1);
    await expect(detail.getByText("Service marker")).toHaveCount(0);
    await page.screenshot({ path: join(artifactDir, "supervisor-department-matrix-1440.png"), fullPage: true });
    await detail.getByRole("button", { name: "Back to overview" }).click();
    await expect(page.getByTestId("dashboard-clock-pair")).toHaveAttribute("data-expanded", "false");
    await expect(page.getByRole("button", { name: "Expand" })).toBeFocused();

    await page.getByTestId(`dashboard-lens-team:${fx.populated.departmentId}`).click();
    await expect(page.getByTestId("dashboard-v2")).toBeVisible();
    await expect(page.getByTestId("dashboard-scope")).toContainText("Team");
    await expect(page.locator(":text('Loading…'):visible")).toHaveCount(0);
    const teamShift = page.locator("[data-testid='dashboard-card-shift_now']:visible");
    await expect(teamShift.locator(".timeRow", { hasText: "Servery ready" })).toContainText("1 of 2");
    await expect(teamShift.locator(".timeRow", { hasText: "Service started" })).toContainText("2 to review");
    await expect(teamShift.getByText("2 of 3")).toHaveCount(0);
    await expect(teamShift.getByText("3 to review")).toHaveCount(0);
    await expect(teamShift.getByText("Operating Rhythm")).toBeVisible();
    await expect(teamShift.getByText("First open")).toBeVisible();
    await expect(teamShift.locator(".ritem")).toContainText("Servery ready");
    await expect(teamShift.locator(".ritem")).toContainText("planned");
    await expect(teamShift.locator(".timeRow", { hasText: "Servery ready" })).toHaveAttribute("data-intent", "row");
    await expect(teamShift.locator("button.timeRow", { hasText: "Service marker" })).toHaveCount(0);
    await expect(page.getByTestId("dashboard-clock-pair").getByText("Servery 2")).toHaveCount(0);
    const teamAttention = page.locator("[data-testid='dashboard-card-attention']:visible");
    await expect(teamAttention.getByText("Servery 2")).toHaveCount(0);
    await expect(teamAttention.getByText("Department · House menu")).toBeVisible();
    await page.screenshot({ path: join(artifactDir, "supervisor-team-1440.png"), fullPage: true });
    await page.getByTestId("dashboard-clock-pair").screenshot({ path: join(artifactDir, "supervisor-team-pair-1440.png") });

    const teamPair = page.getByTestId("dashboard-clock-pair");
    await expect(async () => {
      if ((await teamPair.getAttribute("data-expanded")) !== "true") {
        await page.locator("[data-intent='expand']").click();
      }
      await expect(teamPair).toHaveAttribute("data-expanded", "true", { timeout: 2_000 });
    }).toPass();
    const teamDetail = page.getByTestId("dashboard-clock-detail");
    await teamDetail.getByRole("button", { name: "Serveries", exact: true }).click();
    await expect(teamDetail.getByLabel("Filter by servery")).toHaveValue("");
    await expect(teamDetail.getByLabel("Filter by servery")).toContainText("All 2 serveries");
    await expect(teamDetail.locator(".unitrow").filter({ hasText: "Servery 1" })).toHaveCount(1);
    await expect(teamDetail.locator(".unitrow").filter({ hasText: "Servery 3" })).toHaveCount(1);
    await expect(teamDetail.locator(".unitrow").filter({ hasText: "Servery 2" })).toHaveCount(0);
    await expect(teamDetail.getByText("Servery 2")).toHaveCount(0);
    await expect(page.getByTestId("dashboard-clock-pair").getByText("Servery 2")).toHaveCount(0);
    await page.screenshot({ path: join(artifactDir, "supervisor-team-matrix-1440.png"), fullPage: true });
    await teamDetail.getByRole("button", { name: "Back to overview" }).click();
    await expect(page.getByTestId("dashboard-clock-pair")).toHaveAttribute("data-expanded", "false");
    await expect(page.getByRole("button", { name: "Expand" })).toBeFocused();
    await expect(page.getByTestId("dashboard-scope")).toContainText("Team");

    await teamAttention.getByRole("button", { name: "View all" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByText("Department · House menu")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("dashboard-scope")).toContainText("Team");
    await expect(page.locator("[data-testid='dashboard-card-shift_now']:visible").locator(".timeRow", { hasText: "Servery ready" })).toContainText("1 of 2");
    await expect(page.locator("[data-testid='dashboard-card-shift_now']:visible").locator(".ritem")).toContainText("Servery ready");

    await page.getByTestId(`dashboard-lens-department:${fx.populated.departmentId}`).click();
    await expect(page.getByTestId("dashboard-scope")).toHaveText("Food & Nutrition");
    await expect(page.locator("[data-testid='dashboard-card-shift_now']:visible").locator(".timeRow", { hasText: "Servery ready" })).toContainText("2 of 3");
    await page.getByTestId(`dashboard-lens-team:${fx.populated.departmentId}`).click();
    await expect(page.getByTestId("dashboard-scope")).toContainText("Team");
    await expect(page.locator("[data-testid='dashboard-card-shift_now']:visible").locator(".timeRow", { hasText: "Servery ready" })).toContainText("1 of 2");

    await page.goto(`/dashboard?scope=team:${fx.populated.departmentId}&fault=shift_now`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-testid='dashboard-card-shift_now']:visible")).toHaveAttribute("data-state", "unavailable");
    await expect(page.locator("[data-testid='dashboard-card-attention']:visible")).toBeVisible();
    await page.screenshot({ path: join(artifactDir, "supervisor-team-fault-1440.png"), fullPage: true });
    await page.goto(`/dashboard?scope=team:${fx.populated.departmentId}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-testid='dashboard-card-shift_now']:visible")).toHaveAttribute("data-clock", "overview");

    await page.goto(`/dashboard?scope=team:${fx.populated.departmentId}&fault=attention`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-testid='dashboard-card-shift_now']:visible")).toHaveAttribute("data-clock", "overview");
    await expect(page.locator("[data-testid='dashboard-card-attention']:visible")).toHaveAttribute("data-state", "unavailable");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-testid='dashboard-card-shift_now']:visible")).toBeVisible();
    await page.screenshot({ path: join(artifactDir, "supervisor-department-390.png"), fullPage: true });
    await page.getByTestId("dashboard-clock-pair").screenshot({ path: join(artifactDir, "supervisor-department-pair-390.png") });
    await page.goto(`/dashboard?scope=team:${fx.populated.departmentId}`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-testid='dashboard-card-shift_now']:visible").locator(".ritem")).toContainText("Servery ready");
    await page.screenshot({ path: join(artifactDir, "supervisor-team-390.png"), fullPage: true });
    await page.getByTestId("dashboard-clock-pair").screenshot({ path: join(artifactDir, "supervisor-team-pair-390.png") });
  } finally {
    await context.close();
  }
});
