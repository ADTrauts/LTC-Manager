import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const review = readFileSync("docs/engineering/record-wording-review.html", "utf8");

// Fixed inputs independent of the reviewer's answer key and wording assignments.
function session(set: "A" | "B") {
  const a = set === "A";
  return [
    `Vssyl 7A.1 / set ${set} / AI off / synthetic`,
    "Case | wording | first | final | answer | changes | first sec | total sec",
    a ? "1 | current | C | B | B | 1 | 2.5 | 5.0" : "1 | short | B | B | B | 0 | 1.3 | 1.5",
    a ? "2 | short | A | B | A | 1 | 1.4 | 3.0" : "2 | current | A | A | A | 0 | 2.5 | 2.5",
    a ? "3 | short | C | C | C | 2 | 4.5 | 8.0" : "3 | current | C | C | C | 0 | 4.0 | 4.2",
    a ? "4 | unchanged | A | A | B | 2 | 1.2 | 8.9" : "4 | unchanged | A | A | B | 0 | 2.0 | 7.5",
    "5 | unchanged | A | A | A | 0 | 1.5 | 2.0",
    "6 | unchanged | C | C | C | 0 | 2.5 | 3.0",
    a ? "7 | current | B | B | B | 0 | 0.0 | 0.1" : "7 | short | B | B | B | 0 | 2.9 | 3.6",
  ].join(a ? "\n" : "\r\n");
}

async function compare(page: Page, a: string, b: string) {
  await page.getByLabel("Set A", { exact: true }).fill(a);
  await page.getByLabel("Set B", { exact: true }).fill(b);
  await page.getByRole("button", { name: "Compare results" }).click();
}

test("Offline review pairs the same case across readers and isolates controls @ci-gate", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", request => requests.push(request.url()));
  await page.context().setOffline(true);
  await page.setContent(review);
  await expect(page.locator("#report")).toBeHidden();
  await compare(page, session("A"), session("B"));
  const items = page.getByRole("article");
  await expect(items).toHaveCount(7);
  await expect(page.locator("#verdict")).toHaveText("Discuss these cases first · 1, 2, 3, 4");
  await expect(page.locator(".metric")).toHaveText([
    /Current · 3 of 4 correct first.*4 correct at the end · 1 corrected · 0 changed away/,
    /Shorter · 4 of 4 correct first.*3 correct at the end · 0 corrected · 1 changed away/,
  ]);
  await expect(items.locator("h3")).toHaveText([
    /^1 · Morning/, /^2 · Lunch/, /^3 · Two checks/, /^7 · A note/, /^4 · An edit/, /^5 · A tablet/, /^6 · A link/,
  ]);
  const pair = (index: number) => items.nth(index).locator(".result");
  await expect(pair(0).first()).toContainText("Corrected after first choice");
  await expect(pair(1).first()).toContainText("Current · Set B");
  await expect(pair(1).first()).toContainText("2.5 s to first choice · 2.5 s total");
  await expect(pair(1).last()).toContainText("Changed away from correct");
  await expect(pair(2).last()).toContainText("Returned to correct choice");
  await expect(pair(3).first()).toContainText("Current · Set A");
  // Identical first and final choices can conceal a change and a return.
  await expect(pair(4).first()).toContainText("First A → Final A · Changes 2");
  await expect(pair(4).last()).toContainText("First A → Final A · Changes 0");
  await expect(pair(4).first()).toContainText("Final choice incorrect");
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByLabel("Set B", { exact: true }).fill("");
  await expect(items).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Print review" })).toHaveCount(0);
  await page.getByRole("button", { name: "Clear both" }).click();
  await expect(page.getByLabel("Set A", { exact: true })).toHaveValue("");
  expect(requests).toEqual([]);
});

test("Offline review withholds scores for mismatched or impossible exports @ci-gate", async ({ page }) => {
  await page.setContent(review);
  const a = session("A");
  const b = session("B");
  for (const invalid of [
    a, b.replace("7A.1", "7A.2"), b.replace("answer", "key"), b.split("\r\n").slice(0, -1).join("\n"),
    b.replace("2 | current", "1 | current"), b.replace("1 | short", "1 | current"),
    b.replace("B | B | B", "B | B | A"), b.replace("B | B | B", "C | B | B"),
    b.replace("B | B | B | 0", "B | B | B | 1"), b.replace("1.3 | 1.5", "1.6 | 1.5"),
    b.replace("1.3", "NaN"), b.replace("1.3", "-1.0"), b.replace("1.3", "1e1"),
    b.replace("1.3", "<b>unexpected content</b>"), b + "\nextra",
  ]) {
    await compare(page, a, invalid);
    await expect(page.getByRole("alert")).toContainText("Set B");
    await expect(page.locator("#report")).toBeEmpty();
    await expect(page.locator("body")).not.toContainText("unexpected content");
  }
  await compare(page, b, a);
  await expect(page.getByRole("alert")).toContainText("Set A");
  await compare(page, a, b);
  await expect(page.getByRole("article")).toHaveCount(7);
  await page.getByRole("button", { name: "Clear both" }).click();
  await expect(page.locator("#report")).toBeEmpty();
  await expect(page.getByLabel("Set B", { exact: true })).toHaveValue("");
});
