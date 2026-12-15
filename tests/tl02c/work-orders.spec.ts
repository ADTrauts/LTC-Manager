import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

type Fixture = {
  plantDepartmentId: string;
  unitId: string;
  assetId: string;
  repairId: string;
  dueAt: string;
  users: { supervisor: string; tech: string; other: string; requester: string };
  otherEmployeeId: string;
};

const fixture = JSON.parse(readFileSync(process.env.TL02C_FIXTURE_PATH || "", "utf8")) as Fixture;
const password = process.env.TL02C_FIXTURE_PASSWORD || "";
const deadline = new Date(fixture.dueAt)
  .toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", hour12: true })
  .replace(/[\u202f\u00a0]/g, " ");

async function login(page: Page, email: string) {
  await page.goto("/login");
  await expect(page.getByLabel(/^email$/i)).toBeVisible();
  await page.getByLabel(/^email$/i).fill(email);
  await page.getByLabel(/^password$/i).fill(password);
  await page.getByRole("button", { name: /^continue$/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"));
}

test("the assigned cooler repair is one overdue item, then one closeout", async ({ browser }) => {
  test.setTimeout(240_000);
  const supervisor = await browser.newContext();
  const supervisorPage = await supervisor.newPage();
  await login(supervisorPage, fixture.users.supervisor);
  await supervisorPage.goto(`/dashboard?scope=department:${fixture.plantDepartmentId}`);
  const maintenance = supervisorPage.getByTestId("dashboard-card-maintenance_open");
  const attention = supervisorPage.getByTestId("dashboard-card-attention");
  await expect(maintenance).toContainText("1");
  await expect(attention).toContainText("Repair cooler");
  await expect(attention).toContainText(deadline);
  await expect(attention.getByRole("link", { name: "Repair cooler" })).toHaveAttribute("href", `/repairs/${fixture.repairId}`);

  const tech = await browser.newContext();
  const techPage = await tech.newPage();
  await login(techPage, fixture.users.tech);
  await techPage.goto(`/unit/${fixture.unitId}`);
  const techItem = techPage.getByTestId("employee-runtime-work-order-item");
  await expect(techItem).toContainText("Repair cooler");
  await expect(techItem).toContainText("Overdue");
  await expect(techItem.getByRole("link", { name: "Open" })).toHaveAttribute("href", `/repairs/${fixture.repairId}`);
  await expect(techPage.getByTestId("employee-runtime-next").getByRole("link", { name: "Open" })).toHaveAttribute(
    "href",
    `/repairs/${fixture.repairId}`,
  );
  const bundleResponse = await techPage.evaluate(async (unitId) => {
    const response = await fetch("/api/offline/runtime-bundle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ unitId }),
    });
    return { ok: response.ok, body: await response.json() };
  }, fixture.unitId);
  expect(bundleResponse.ok).toBe(true);
  const cachedItems = (bundleResponse.body as { bundle?: { jobFlowItemContext?: { items?: Array<{ ownerId?: string; attention?: string; offlineAction?: string | null }> } } }).bundle?.jobFlowItemContext?.items ?? [];
  const cachedCooler = cachedItems.find((item) => item.ownerId === fixture.repairId);
  expect(cachedCooler?.attention).toBe("needs_attention");
  expect(cachedCooler?.offlineAction ?? null).toBeNull();
  await techPage.context().setOffline(true);
  await expect(techPage.getByRole("button", { name: "Complete Work Order" })).toHaveCount(0);
  await expect(techItem.getByRole("link", { name: "Open" })).toBeVisible();
  const cachedStrip = techPage.getByTestId("offline-job-flow-context");
  if (await cachedStrip.count()) {
    await expect(cachedStrip.getByTestId("offline-job-flow-item")).toContainText("Repair cooler");
    await expect(cachedStrip.getByRole("button", { name: "Complete Work Order" })).toHaveCount(0);
  }
  let freshOfflineDocument: "loaded" | "not-served" = "not-served";
  try {
    await techPage.reload({ timeout: 8_000, waitUntil: "domcontentloaded" });
    freshOfflineDocument = "loaded";
  } catch {
    freshOfflineDocument = "not-served";
  }
  test.info().annotations.push({ type: "fresh-offline-document", description: freshOfflineDocument });
  if (freshOfflineDocument === "loaded") {
    await expect(techPage.getByText("Repair cooler").first()).toBeVisible();
    await expect(techPage.getByRole("button", { name: "Complete Work Order" })).toHaveCount(0);
  }
  await techPage.context().setOffline(false);

  await supervisorPage.goto(`/repairs/${fixture.repairId}`);
  await supervisorPage.getByTestId("wo-hold").click();
  await expect(supervisorPage.getByText(/on hold/i).first()).toBeVisible();
  await techPage.reload();
  await expect(techPage.getByTestId("employee-runtime-next")).toHaveCount(0);

  await supervisorPage.getByTestId("wo-resume").click();
  await expect(supervisorPage.getByText("In progress").first()).toBeVisible();
  await techPage.reload();
  await expect(techPage.getByTestId("employee-runtime-next").getByRole("link", { name: "Open" })).toHaveAttribute(
    "href",
    `/repairs/${fixture.repairId}`,
  );

  const dietary = await browser.newContext();
  const dietaryPage = await dietary.newPage();
  await login(dietaryPage, fixture.users.requester);
  await dietaryPage.goto(`/repairs/${fixture.repairId}`);
  await expect(dietaryPage.getByText("You can view this Work Order. Assigned technicians execute the work.")).toBeVisible();
  await expect(dietaryPage.getByTestId("wo-complete")).toHaveCount(0);
  await expect(dietaryPage.getByTestId("wo-hold")).toHaveCount(0);
  await dietary.close();

  await supervisorPage.getByTestId("wo-assign-select").selectOption(fixture.otherEmployeeId);
  await supervisorPage.getByTestId("wo-assign").click();
  await expect(supervisorPage.locator("dd", { hasText: "Technician Two" })).toBeVisible();
  await techPage.reload();
  await expect(techPage.getByTestId("employee-runtime-work-order-item")).toHaveCount(0);
  await supervisor.close();
  await tech.close();

  const nextTech = await browser.newContext();
  const nextPage = await nextTech.newPage();
  await login(nextPage, fixture.users.other);
  await nextPage.goto(`/unit/${fixture.unitId}`);
  await nextPage.getByTestId("employee-runtime-work-order-item").getByRole("link", { name: "Open" }).click();
  await expect(nextPage).toHaveURL(new RegExp(`/repairs/${fixture.repairId}`));
  await nextPage.getByTestId("wo-labor-minutes").fill("15");
  await nextPage.getByTestId("wo-labor-save").click();
  await expect(nextPage.getByTestId("wo-labor-total")).toContainText("15");
  await nextPage.getByTestId("wo-work-performed").fill("Restored the cooler temperature");
  await nextPage.getByTestId("wo-asset-review-NO_CHANGE").check();
  await nextPage.getByTestId("wo-complete").click();
  await expect(nextPage.getByText(/completed/i).first()).toBeVisible();
  await nextPage.reload();
  await expect(nextPage.getByTestId("wo-complete")).toHaveCount(0);
  await nextPage.goto(`/unit/${fixture.unitId}`);
  const closed = nextPage.getByTestId("employee-runtime-work-order-item");
  await expect(closed).toContainText("Completed");
  await expect(closed.getByRole("link", { name: "Open" })).toHaveCount(0);
  await expect(nextPage.getByTestId("employee-runtime-next")).toHaveCount(0);
  await expect(closed.getByRole("link", { name: "View" })).toHaveAttribute("href", `/repairs/${fixture.repairId}`);
  await nextTech.close();

  const after = await browser.newContext();
  const afterPage = await after.newPage();
  await login(afterPage, fixture.users.supervisor);
  await afterPage.goto(`/dashboard?scope=department:${fixture.plantDepartmentId}`);
  await expect(afterPage.getByTestId("dashboard-card-maintenance_open")).toContainText("Nothing is waiting on a repair.");
  await after.close();
});
