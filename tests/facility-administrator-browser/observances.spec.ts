import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

test("observances @ci-gate: a designated colleague drafts and the administrator publishes, moves and cancels it", async ({ browser, baseURL }) => {
  const fixturePath = process.env.FACILITY_ADMINISTRATOR_BROWSER_FIXTURE_PATH ??
    join(process.cwd(), "tmp", "facility-administrator-browser-artifacts", "fixtures.json");
  const { administrator, observanceDrafter } = JSON.parse(readFileSync(fixturePath, "utf8")).view;
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password) throw new Error("SEED_DEMO_PASSWORD required");
  const admin = await browser.newContext({ baseURL });
  const drafter = await browser.newContext({ baseURL });
  const path = "/facility/observances?year=2027";
  const label = `Facility Independence Day ${randomUUID().slice(0, 8)}`;
  try {
    const a = await admin.newPage();
    const d = await drafter.newPage();
    for (const [context, email] of [[admin, administrator.email], [drafter, observanceDrafter.email]] as const) {
      expect((await context.request.post("/api/auth/login", { data: { email, password } })).ok()).toBe(true);
    }
    await a.goto("/admin/organization");
    await a.getByRole("link", { name: /manage facility dates and draft access/i }).click();
    await expect(a.getByRole("heading", { name: "Facility observances", exact: true })).toBeVisible();
    // A Playwright retry can reuse the synthetic account from an interrupted run.
    if (await a.getByLabel("Current drafters").locator("option", { hasText: /Observance Drafter/ }).count()) {
      await a.getByLabel("Current drafters").selectOption(observanceDrafter.userId);
      await a.getByRole("button", { name: "Remove draft access" }).click();
    }
    await a.getByLabel("Designate a drafter").selectOption(observanceDrafter.userId);
    await a.getByRole("button", { name: "Grant draft access" }).click();
    await expect(a.getByLabel("Current drafters").locator("option", { hasText: /Observance Drafter/ })).toHaveCount(1);

    await d.goto("/help");
    const facilityLink = d.getByTestId("workspace-shell-rail").getByRole("link", { name: "Facility observances", exact: true });
    await expect(facilityLink).toBeVisible();
    await d.setViewportSize({ width: 390, height: 844 });
    await d.getByRole("button", { name: "Open navigation" }).click();
    await d.getByTestId("shell-run-nav-drawer").getByRole("link", { name: "Facility observances", exact: true }).click();
    await expect(d.getByRole("heading", { name: "Facility observances", exact: true })).toBeVisible();
    await d.setViewportSize({ width: 1366, height: 768 });
    await d.getByLabel("Year", { exact: true }).fill("2027");
    await d.getByRole("button", { name: "Show year" }).click();
    const create = d.locator("section").filter({ has: d.getByRole("heading", { name: "New private draft" }) });
    await create.getByLabel("Federal reference").selectOption({ label: "Independence Day · Federal observed · 2027-07-05" });
    await expect(create.getByLabel("Facility observance date")).toHaveValue("2027-07-05");
    await create.getByLabel("Facility observance name").fill(label);
    await create.getByLabel("Facility observance date").fill("2027-07-06");
    await create.getByRole("button", { name: "Save private draft" }).click();
    await expect(d.getByRole("heading", { name: label })).toBeVisible();
    await expect(d.getByRole("button", { name: "Publish observance", includeHidden: true })).toHaveCount(0);

    await a.goto(path);
    const entry = a.locator('li[id^="observance-"]').filter({ has: a.getByRole("heading", { name: label }) });
    await entry.getByText("Review or publish draft", { exact: true }).click();
    await entry.getByRole("button", { name: "Publish observance" }).click();
    await expect(entry.getByText("2027-07-06 · Published", { exact: true })).toBeVisible();
    await a.reload();
    await entry.getByText("Correct or cancel observance", { exact: true }).click();
    await entry.getByLabel("Facility observance date").fill("2027-07-07");
    await entry.getByLabel("Reason for correction or cancellation").fill("Facility selected Wednesday.");
    await entry.getByRole("button", { name: "Publish correction" }).click();
    await expect(entry.getByText("2027-07-07 · Published", { exact: true })).toBeVisible();
    await a.reload();
    await entry.getByText("Correct or cancel observance", { exact: true }).click();
    await entry.getByLabel("Reason for correction or cancellation").fill("Facility withdrew the observance.");
    await entry.getByRole("button", { name: "Cancel observance" }).click();
    await expect(entry.getByText("2027-07-07 · Cancelled", { exact: true })).toBeVisible();
    await entry.getByText("Revision history", { exact: true }).click();
    await expect(entry.getByText("Facility selected Wednesday.")).toBeVisible();
    await expect(entry.getByText("Facility withdrew the observance.")).toBeVisible();
    await expect(entry.getByText(new RegExp("Published.*" + label + ".*2027-07-06"))).toBeVisible();

    await a.getByLabel("Current drafters").selectOption(observanceDrafter.userId);
    await a.getByRole("button", { name: "Remove draft access" }).click();
    await expect(a.getByLabel("Designate a drafter").locator("option", { hasText: /Observance Drafter/ })).toHaveCount(1);
    await d.goto("/help");
    await expect(facilityLink).toHaveCount(0);
  } finally {
    await Promise.all([admin.close(), drafter.close()]);
  }
});
