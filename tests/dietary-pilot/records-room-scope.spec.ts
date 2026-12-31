import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import ExcelJS from "exceljs";

type Room = {
  id: string;
  parent: string;
  name: string;
  scheduledId: string;
  scheduledValue: number;
  eventId: string;
  eventValue: number;
};

function label(room: Room) {
  return room.parent + " / " + room.name;
}

async function checkChoices(select: Locator, rooms: Room[]) {
  await expect(select).toBeVisible();
  const choices = await select.locator("option").evaluateAll((options) =>
    options.map((option) => [(option as HTMLOptionElement).value, option.textContent?.trim()]),
  );
  expect(choices).toEqual(expect.arrayContaining(rooms.map((room) => [room.id, label(room)])));
}

async function applyRoom(page: Page, form: Locator, room: Room) {
  const select = form.locator('select[name="spaceId"]');
  // Choose by the same visible words as the manager. The fixture ID is only an assertion.
  await expect(select.getByRole("option", { name: label(room), exact: true })).toHaveCount(1);
  await select.selectOption({ label: label(room) });
  await form.getByRole("button", { name: /^Apply( filters)?$/ }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("spaceId") === room.id);
  await page.reload();
  expect(new URL(page.url()).searchParams.getAll("spaceId")).toEqual([room.id]);
  await expect(select).toHaveValue(room.id);
  await expect(select.locator("option:checked")).toHaveText(label(room));
}

async function downloadForRoom(page: Page, link: Locator, room: Room) {
  const href = await link.getAttribute("href");
  expect(new URL(href!, page.url()).searchParams.getAll("spaceId")).toEqual([room.id]);
  const pending = page.waitForEvent("download");
  await link.click();
  return pending;
}

test("@ci-gate Records keeps the selected neighborhood and room in Reports and Log Book downloads", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Run this read-only journey once in desktop Chromium");
  const origin = process.env.DIETARY_PILOT_BASE_URL;
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password || !origin || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) {
    throw new Error("Run with the disposable Dietary pilot browser runner");
  }
  const fixture = JSON.parse(readFileSync(process.env.DIETARY_PILOT_FIXTURE_PATH!, "utf8"));
  const { day, end, rooms, formName }: {
    day: string; end: string; rooms: Room[]; formName: string;
  } = fixture.roomHistory;
  const login = await page.request.post(origin + "/api/auth/login", {
    data: { email: fixture.timelineManagerEmail, password }, maxRedirects: 0,
  });
  expect(login.status()).toBe(200);

  const targets = rooms.filter((room) => room.parent === "1B Lighthouse");
  expect(targets.map((room) => room.name)).toEqual(["Servery", "Dining Room", "Room 101"]);
  expect(targets.map((target) => rooms.filter((room) => room.name === target.name).length)).toEqual([17, 2, 2]);

  for (const [formId, url] of [
    ["review-date-form", "/reports?date=" + day],
    ["review-range-form", "/reports?start=" + day + "&end=" + end],
  ]) {
    await page.goto(url);
    const form = page.getByTestId(formId);
    await checkChoices(form.locator('select[name="spaceId"]'), rooms);
    await form.locator('select[name="definition"]').selectOption({ label: formName });
    for (const room of targets) {
      await applyRoom(page, form, room);
      const detail = page.getByRole("region", { name: "Record detail", exact: true });
      const record = detail.getByRole("link", { name: "Open record", exact: true });
      await expect(record).toHaveCount(1);
      await expect(record).toHaveAttribute("href", "/staffing/log-book/" + room.scheduledId);
      await expect(detail.getByRole("row").filter({ hasText: "Open record" })).toContainText(String(room.scheduledValue));
      if (formId === "review-range-form") {
        const file = await downloadForRoom(page, detail.getByRole("link", { name: "Excel workbook" }), room);
        expect(file.suggestedFilename()).toContain("1B_Lighthouse_" + room.name.replaceAll(" ", "_"));
        const book = new ExcelJS.Workbook();
        await book.xlsx.readFile(await file.path());
        const summary = book.getWorksheet("Summary")!;
        const filters = summary.getColumn(1).values.indexOf("Filters");
        expect(filters).toBeGreaterThan(0);
        expect(summary.getCell(filters, 2).text).toContain(label(room));
        const records = book.getWorksheet("Records")!;
        expect(records.rowCount).toBe(2);
        // Current filter context stays distinct from the original room name in evidence.
        const headings = records.getRow(1).values as ExcelJS.CellValue[];
        const value = (column: string) => records.getCell(2, headings.indexOf(column)).value;
        expect(value("Record ID")).toBe(room.scheduledId);
        expect(value("Service Date")).toBe(day);
        expect(value("Location")).toBe(room.name);
        expect(value("Value")).toBe(room.scheduledValue);
      }
    }
  }

  await page.goto("/staffing/log-book?department=" + fixture.departmentId + "&from=" + day + "&to=" + day);
  const form = page.getByTestId("log-book-filters");
  await form.locator("summary").filter({ hasText: "Location, type and status" }).click();
  await checkChoices(form.locator('select[name="spaceId"]'), rooms);
  await form.locator('select[name="kind"]').selectOption({ label: "As-needed events" });
  for (const room of targets) {
    await applyRoom(page, form, room);
    const results = page.getByTestId("log-book-results");
    await expect(results.getByRole("listitem")).toHaveCount(1);
    await expect(results.getByTestId("log-book-row-" + room.eventId)).toContainText("Count · " + room.eventValue);
    const file = await downloadForRoom(page, results.getByRole("link", { name: /Export all matching events/ }), room);
    expect(file.suggestedFilename()).toBe("as-needed-events_1B_Lighthouse_" + room.name.replaceAll(" ", "_") + ".csv");
    // One scalar per synthetic event, so the CSV has exactly one data line.
    const lines = readFileSync(await file.path(), "utf8").trim().split(/\r?\n/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('"' + room.eventId + '"');
    expect(lines[1]).toContain('"' + room.name + '","","' + room.id + '"');
    expect(lines[1]).toContain("Count = " + room.eventValue);
  }
});
