import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test("@ci-gate Locations keeps service hours visible for a quiet room and an overdue room", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "chromium", "Run this read-only journey once in desktop Chromium");
  const origin = process.env.DIETARY_PILOT_BASE_URL;
  const password = process.env.SEED_DEMO_PASSWORD;
  const fixturePath = process.env.DIETARY_PILOT_FIXTURE_PATH;
  if (!fixturePath || !password || !origin || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) {
    throw new Error("Run with the disposable Dietary pilot browser runner");
  }
  const { timelineManagerEmail, timelineLunch } = JSON.parse(readFileSync(fixturePath, "utf8"));
  const login = await page.request.post(origin + "/api/auth/login", {
    data: { email: timelineManagerEmail, password }, maxRedirects: 0,
  });
  expect(login.status()).toBe(200);

  // Lunch stays active all day. Room 01 has an on-time actual, the holdout is
  // overdue, and neither is the assigned room used by the other pilot journeys.
  await page.goto(origin + "/units");
  const cards = page.getByTestId("exception-first-location-card");
  const quiet = cards.filter({ has: page.getByText("Timeline Lunch 01", { exact: true }) });
  const overdue = cards.filter({
    has: page.locator(`a[href^="/unit/${timelineLunch.unitId}?space=${timelineLunch.holdoutSpaceId}"]`),
  });
  for (const room of [quiet, overdue]) {
    await expect(room.getByText(/Lunch.*00:00–23:59/)).toBeVisible();
  }
  await expect(quiet.getByText("No work due", { exact: true })).toBeVisible();
  await expect(quiet.getByText(/^(Ready|On time|All clear|Shift complete|Covered)$/i)).toHaveCount(0);
  await expect(overdue.getByText("At risk", { exact: true })).toBeVisible();
  await expect(overdue.getByText("No work due", { exact: true })).toHaveCount(0);
});
