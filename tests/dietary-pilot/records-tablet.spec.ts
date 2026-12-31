import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true });

const portrait = { width: 768, height: 1024 };
const landscape = { width: 1024, height: 768 };

async function logIn(page: Page, email: string) {
  const password = process.env.SEED_DEMO_PASSWORD;
  const origin = process.env.DIETARY_PILOT_BASE_URL;
  if (!password || !origin || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) {
    throw new Error("Run with the disposable Dietary pilot browser runner");
  }
  const response = await page.request.post(origin + "/api/auth/login", {
    data: { email, password }, maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
  return (await response.json()).redirectPath as string;
}

async function openStaffLanding(page: Page, email: string) {
  // Exercise the password landing returned by the server, without skipping over /logs.
  const landing = await logIn(page, email);
  expect(landing).toBe("/logs");
  await page.goto(landing);
  await expect(page).toHaveURL(/\/staffing\/logs(?:\?|$)/);
  await expect(page.getByTestId("canonical-run-logs-page")).toBeVisible();
}

async function tapReportLink(link: Locator) {
  await expect(link).toBeVisible();
  const box = await link.evaluate((element) => {
    const { width, height } = element.getBoundingClientRect();
    return { width, height, rects: element.getClientRects().length };
  });
  // Wrapped inline text can leave the center of the link between two hit regions.
  expect(box.rects).toBe(1);
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await link.tap();
}

async function fitsTablet(page: Page, width: number) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const size = await page.evaluate(() => ({
    viewport: window.innerWidth,
    width: document.documentElement.scrollWidth,
  }));
  expect(size.viewport).toBe(width);
  expect(size.width).toBeLessThanOrEqual(width + 1);
}

async function enterReading(page: Page, attachment: string, ppm: number) {
  const card = page.getByTestId("run-log-adhoc-card").filter({ hasText: "Pilot chemical dishwasher" });
  const open = card.getByRole("link", { name: /Start log/ });
  await expect(open).toHaveAttribute("href", "/staffing/logs/adhoc/" + attachment);
  await open.tap();
  const form = page.getByTestId("canonical-log-entry-form");
  const field = form.getByTestId("log-field-sanitizer_concentration");
  await expect(field).toContainText("ppm");
  await expect(field).not.toContainText("°F");
  await field.locator("input").fill(String(ppm));
  await form.getByRole("button", { name: "Pass", exact: true }).tap();
  const submit = form.getByTestId("submit-log");
  await expect(submit).toBeEnabled();
  await expect(form.getByRole("button", { name: "Pass", exact: true })).toHaveAttribute("aria-pressed", "true");
  await fitsTablet(page, page.viewportSize()!.width);
  await submit.tap();
  const record = page.getByTestId("canonical-log-record");
  await expect(record.locator("#recorded-values")).toContainText(ppm + " ppm");
  await expect(record.locator("#recorded-values")).not.toContainText("°F");
  const saved = new URL(page.url()).pathname;
  await page.reload();
  await expect(record.locator("#recorded-values")).toContainText(ppm + " ppm");
  return saved;
}

test("@ci-gate Records tablet shares a saved reading with a supervisor and protects other staff entries", async ({
  page, context,
}, testInfo) => {
  test.skip(testInfo.project.name !== "tablet", "Exercises the touch-enabled tablet project");
  const fixture = JSON.parse(readFileSync(process.env.DIETARY_PILOT_FIXTURE_PATH!, "utf8"));
  const { staffEmail, supervisorEmail, readingAttachmentId, assignmentRoom } = fixture;
  await page.setViewportSize(portrait);
  await openStaffLanding(page, staffEmail);
  const logs = page.getByTestId("canonical-run-logs-page");
  await expect(logs.getByRole("link", { name: "Log Book" })).toHaveCount(0);
  await expect(logs.getByRole("link", { name: "Catalog" })).toHaveCount(0);
  await fitsTablet(page, portrait.width);
  const ownPath = await enterReading(page, readingAttachmentId, 115);
  await page.setViewportSize(landscape);
  await fitsTablet(page, landscape.width);

  await context.clearCookies();
  await logIn(page, supervisorEmail);
  await page.goto("/staffing/logs");
  await expect(logs).toBeVisible();
  await expect(logs.getByRole("link", { name: "Catalog" })).toHaveCount(0);
  await logs.getByRole("link", { name: "Log Book", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Log Book", exact: true })).toBeVisible();
  const item = page.getByTestId("log-book-row-" + ownPath.split("/").pop());
  await expect(item).toContainText("Pilot chemical dishwasher");
  await expect(item).toContainText("115 ppm");
  await expect(item).toContainText("Recorded in " + assignmentRoom.name);
  await fitsTablet(page, landscape.width);
  await item.getByRole("link", { name: /Open Sanitizer concentration/ }).tap();
  const detail = page.getByTestId("evidence-record-detail");
  await expect(detail).toContainText("115 ppm");
  await expect(detail).toContainText("Recorded in " + assignmentRoom.name);
  await expect(detail).toContainText(/Occurred .+ (AM|PM)/);
  await expect(detail).not.toContainText(/Canonical view|\d{2}:\d{2}\.\d{3}Z|ppm \/ °F/);
  await expect(detail.getByRole("link", { name: "Open in Logs" })).toHaveAttribute("href", ownPath);
  await page.setViewportSize(portrait);
  await fitsTablet(page, portrait.width);
  await detail.getByRole("link", { name: "Back to Log Book" }).tap();
  await expect(page.getByRole("heading", { name: "Log Book", exact: true })).toBeVisible();
  await fitsTablet(page, portrait.width);
  await page.setViewportSize(landscape);
  await page.goto("/staffing/logs");
  const colleaguePath = await enterReading(page, readingAttachmentId, 125);

  await context.clearCookies();
  await openStaffLanding(page, staffEmail);
  await page.goto(ownPath);
  await expect(page.getByTestId("canonical-log-record")).toContainText("115 ppm");
  await page.goto(colleaguePath);
  await expect(page.locator("body")).not.toContainText("Application error");
  await expect(page.getByTestId("canonical-log-record")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("125 ppm");
});

test("@ci-gate Records tablet keeps the reported service day through Log Book", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "tablet", "Exercises the touch-enabled tablet project");
  const fixture = JSON.parse(readFileSync(process.env.DIETARY_PILOT_FIXTURE_PATH!, "utf8"));
  const { timelineManagerEmail, departmentId, reportDay, serviceDateKey, reportRecordId, reportFormName } = fixture;
  await logIn(page, timelineManagerEmail);
  for (const viewport of [landscape, portrait]) {
    await page.setViewportSize(viewport);
    await page.goto(`/reports?start=${reportDay}&end=${serviceDateKey}`);
    const totals = page.getByTestId("review-range-summary");
    await expect(totals.getByText(reportFormName, { exact: true })).toBeVisible();
    await expect(totals).not.toContainText("Pilot dinner");
    const day = page.getByRole("table", { name: "Service days" }).locator(`a[href="/reports?date=${reportDay}"]`);
    await tapReportLink(day);
    await page.locator("summary").filter({ hasText: /^Completed records/ }).tap();
    const row = page.getByRole("row").filter({ hasText: "Pilot chemical dishwasher" });
    await expect(row).toContainText("Pilot dinner");
    await row.locator("summary").filter({ hasText: "View" }).tap();
    const open = row.getByRole("link", { name: "Open Log Book record" });
    await expect(open).toHaveAttribute("href", "/staffing/logs/records/" + reportRecordId);
    await fitsTablet(page, viewport.width);
    await tapReportLink(open);
    const record = page.getByTestId("canonical-log-record");
    await expect(record).toContainText("120 ppm");
    await record.getByRole("link", { name: "Log Book", exact: true }).tap();
    const item = page.getByTestId("log-book-row-" + reportRecordId);
    await expect(item).toContainText("120 ppm");
    expect(new URL(page.url()).searchParams.get("department")).toBe(departmentId);
    await page.reload();
    await expect(page.getByLabel("From", { exact: true })).toHaveValue(reportDay);
    await expect(page.getByLabel("To", { exact: true })).toHaveValue(reportDay);
    await expect(item).toContainText("120 ppm");
    await fitsTablet(page, viewport.width);
  }
});
