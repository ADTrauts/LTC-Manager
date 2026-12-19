import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

type Fixtures = {
  populated: { email: string };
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

test("populated manager clock @ci-gate: Lunch is current and the row can be browsed", async ({ browser }) => {
  test.setTimeout(180_000);
  const fx = loadFixtures();
  const { context, page } = await signIn(browser, fx.populated.email);
  const artifactDir = process.env.DASHBOARD_BROWSER_ARTIFACT_DIR || join(process.cwd(), "tmp", "dashboard-browser-artifacts");
  try {
    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("dashboard-v2")).toBeVisible();
    await expect(page.locator(":text('Loading…'):visible")).toHaveCount(0);
    const pair = page.getByTestId("dashboard-clock-pair");
    const timeline = page.locator("[data-testid='dashboard-card-timeline']:visible");
    const attention = page.locator("[data-testid='dashboard-card-attention']:visible");
    await expect(pair).toHaveCount(1);
    await expect(timeline).toHaveCount(1);
    await expect(attention).toHaveCount(1);
    await expect(timeline).toHaveAttribute("data-clock", "overview");
    await expect(page.locator("[aria-pressed='true']")).toContainText("Lunch");
    await expect(timeline.getByText("Servery ready")).toBeVisible();
    await expect(timeline.getByText("Service started")).toBeVisible();
    await expect(timeline.getByText("Service marker")).toBeVisible();
    await expect(timeline.getByText("Lunch due")).toBeVisible();
    await expect(timeline.getByText("Cleanup")).toBeVisible();
    await expect(timeline.locator(".timeRow")).toHaveCount(5);
    await expect(page.getByRole("button", { name: "Expand" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Serveries" })).toHaveCount(1);
    await expect(timeline.locator("button.timeRow")).toHaveCount(4);
    await expect(timeline.locator(".timeRow", { hasText: "Service marker" })).toHaveCount(1);
    await expect(timeline.locator("button.timeRow", { hasText: "Service marker" })).toHaveCount(0);
    await expect(timeline.getByText("2 of 3")).toBeVisible();
    await expect(attention.getByText("Servery 1")).toBeVisible();

    await page.screenshot({ path: join(artifactDir, "populated-dashboard-1440.png"), fullPage: true });
    await pair.screenshot({ path: join(artifactDir, "populated-pair-1440.png") });

    const viewAll = attention.getByRole("button", { name: "View all" });
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      if (!(await dialog.isVisible())) await viewAll.click();
      await expect(dialog).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await expect(dialog.getByText("Servery 1")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(viewAll).toBeFocused();

    await page.getByRole("button", { name: /^Breakfast/ }).click();
    await expect(page.locator("[aria-pressed='true']")).toContainText("Breakfast");
    await expect(page.getByRole("button", { name: "Now" })).toBeVisible();
    await page.getByRole("button", { name: "Now" }).click();
    await expect(page.locator("[aria-pressed='true']")).toContainText("Lunch");
    await expect(page.getByRole("button", { name: "Now" })).toHaveCount(0);
    await expect(attention.getByText("Servery 1")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(artifactDir, "populated-dashboard-390.png"), fullPage: true });
    await pair.screenshot({ path: join(artifactDir, "populated-pair-390.png") });
    await page.getByRole("button", { name: /^Breakfast/ }).click();
    await expect(page.locator("[aria-pressed='true']")).toContainText("Breakfast");
    await page.getByRole("button", { name: /^Lunch/ }).click();
    await expect(page.locator("[aria-pressed='true']")).toContainText("Lunch");
    await expect(page.getByRole("button", { name: "Now" })).toHaveCount(0);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Expand" }).click();
    const detail = page.getByTestId("dashboard-clock-detail");
    await expect(detail).toBeVisible();
    await expect(page.getByTestId("dashboard-clock-pair")).toHaveAttribute("data-expanded", "true");
    await expect(detail.locator("button.milestone", { hasText: "Lunch due" })).toBeVisible();
    await expect(detail.locator("button.phaseBox", { hasText: "Cleanup" })).toBeVisible();
    await detail.locator("button.milestone", { hasText: "Lunch due" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("heading", { name: "Lunch due" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await detail.locator("button.phaseBox", { hasText: "Cleanup" }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Cleanup" })).toBeVisible();
    await expect(page.getByRole("dialog").getByText("This is a scheduled window.")).toBeVisible();
    await page.keyboard.press("Escape");
    await detail.getByRole("button", { name: "Serveries", exact: true }).click();
    await expect(detail.getByText("Lunch by servery")).toBeVisible();
    await expect(detail.locator(".unitrow").filter({ hasText: "Servery 1" })).toHaveCount(1);
    await expect(detail.getByText("Service marker")).toHaveCount(0);
    await detail.getByRole("button", { name: "Back to overview" }).click();
    await expect(page.getByTestId("dashboard-clock-pair")).toHaveAttribute("data-expanded", "false");
    await expect(page.getByRole("button", { name: "Expand" })).toBeFocused();
    await expect(page.locator("[aria-pressed='true']")).toContainText("Lunch");

    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = attention.getByRole("button", { name: "1 more to review" });
    await overflow.scrollIntoViewIfNeeded();
    await expect(overflow).toBeVisible();
    await attention.screenshot({ path: join(artifactDir, "populated-attention-390-end.png") });
    await overflow.click();
    const mobileDialog = page.getByRole("dialog");
    await expect(mobileDialog).toBeVisible();
    const dialogTitles = await mobileDialog.locator("strong").allTextContents();
    expect(dialogTitles).toHaveLength(4);
    await expect(mobileDialog.getByText(dialogTitles[3]!, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(mobileDialog).toBeHidden();
    await expect(overflow).toBeFocused();
  } finally {
    await context.close();
  }
});
