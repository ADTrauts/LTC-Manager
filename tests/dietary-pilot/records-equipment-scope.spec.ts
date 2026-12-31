import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import ExcelJS from "exceljs";

type History = {
  day: string;
  nextDay: string;
  assetId: string;
  assetName: string;
  otherAssetName: string;
  otherRecordId: string;
  formName: string;
  formKey: string;
  otherFormName: string;
  otherFormRecordId: string;
  recordId: string;
  value: number;
  recheckId: string;
  recheckValue: number;
};

async function filterAudit(page: Page, h: History, range: boolean) {
  await page.goto(range ? "/reports?start=" + h.day + "&end=" + h.nextDay : "/reports?date=" + h.day);
  const form = page.getByTestId(range ? "review-range-form" : "review-date-form");
  const equipment = form.locator('select[name="assetId"]');
  const definition = form.locator('select[name="definition"]');
  // Prove each filter excludes a real alternative. Select by displayed names only.
  await expect(equipment.getByRole("option", { name: h.otherAssetName, exact: true })).toHaveCount(1);
  await expect(definition.getByRole("option", { name: h.otherFormName, exact: true })).toHaveCount(1);
  await equipment.selectOption({ label: h.assetName });
  await definition.selectOption({ label: h.formName });
  await form.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL((url) =>
    url.searchParams.get("assetId") === h.assetId && url.searchParams.get("definition") === h.formKey);
  await page.reload();
  await expect(equipment.locator("option:checked")).toHaveText(h.assetName);
  await expect(definition.locator("option:checked")).toHaveText(h.formName);
  return page.getByTestId("record-audit");
}

async function download(audit: Locator, label: string, h: History, to = h.day) {
  const link = audit.getByRole("link", { name: label, exact: true });
  const page = audit.page();
  const scope = new URL((await link.getAttribute("href"))!, page.url()).searchParams;
  for (const [key, value] of Object.entries({ from: h.day, to, assetId: h.assetId, definition: h.formKey })) {
    expect(scope.getAll(key)).toEqual([value]);
  }
  const result = page.waitForEvent("download");
  await link.click();
  return (await result).path();
}

async function csvRows(path: string) {
  const sheet = await new ExcelJS.Workbook().csv.readFile(path, { map: (value: string) => value });
  const rows: Record<string, string>[] = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const fields: Record<string, string> = {};
    sheet.getRow(1).eachCell((header, column) => { fields[header.text] = row.getCell(column).text; });
    rows.push(fields);
  });
  return rows;
}

async function checkDownloads(audit: Locator, h: History) {
  const common = { recordId: h.recordId, serviceDate: h.day, outOfStandard: "true" };
  expect(await csvRows(await download(audit, "CSV records", h))).toEqual([
    expect.objectContaining({
      ...common, assetId: h.assetId, definition: h.formName, status: "NEEDS_REVIEW", value: String(h.value),
    }),
  ]);
  expect(await csvRows(await download(audit, "CSV responses", h))).toEqual([
    expect.objectContaining({ ...common, template: h.formName, fieldKey: "temperature", response: String(h.value) }),
  ]);

  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await download(audit, "Excel workbook", h));
  const summary = book.getWorksheet("Summary")!;
  const metric = (label: string) => summary.getCell(summary.getColumn(1).values.indexOf(label), 2).value;
  expect(metric("Filters")).toBe(h.assetName);
  expect(metric("Template key")).toBe(h.formKey);
  expect(metric("Exceptions")).toBe(1);
  expect(metric("Needs review")).toBe(1);
  for (const tab of ["Records", "Exceptions", "Responses"]) {
    const sheet = book.getWorksheet(tab)!;
    expect(sheet.rowCount).toBe(2);
    const headers = sheet.getRow(1).values as ExcelJS.CellValue[];
    const cell = (name: string) => sheet.getCell(2, headers.indexOf(name));
    expect(cell("Record ID").text).toBe(h.recordId);
    expect(cell(tab === "Responses" ? "Response" : "Value").text).toBe(String(h.value));
  }

  // The report renderer emits uncompressed PDFKit text. Count the record once in
  // detail and once in the exception index, even if the ID spans several text runs.
  const bytes = readFileSync(await download(audit, "PDF report", h));
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  const pdf = [...bytes.toString("latin1").matchAll(/<([0-9A-Fa-f]+)>/g)]
    .map((match) => Buffer.from(match[1], "hex").toString("latin1")).join("");
  expect(pdf).toContain("Filters: " + h.assetName);
  expect(pdf).toContain("Exceptions 1 ");
  expect(pdf).toContain("Needs review 1");
  const start = pdf.indexOf("Records");
  const index = pdf.lastIndexOf("Exceptions");
  expect(start).toBeGreaterThan(0);
  expect(index).toBeGreaterThan(start);
  const detail = pdf.slice(start, index);
  expect(detail).toContain("Temperature: " + h.value);
  expect(detail.split(h.recordId)).toHaveLength(2);
  expect(pdf.slice(index).split(h.recordId)).toHaveLength(2);
  expect(pdf).not.toContain(h.otherRecordId);
  expect(pdf).not.toContain(h.otherFormRecordId);
}

test("@ci-gate Records scopes a pending equipment check and keeps its recheck off the next slot", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Desktop report downloads");
  const origin = process.env.DIETARY_PILOT_BASE_URL;
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password || !origin || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) {
    throw new Error("Run with the disposable Dietary pilot browser runner");
  }
  const fixture = JSON.parse(readFileSync(process.env.DIETARY_PILOT_FIXTURE_PATH!, "utf8"));
  const h: History = fixture.equipmentHistory;
  const login = await page.request.post(origin + "/api/auth/login", {
    data: { email: fixture.timelineManagerEmail, password }, maxRedirects: 0,
  });
  expect(login.status()).toBe(200);

  const day = await filterAudit(page, h, false);
  const row = day.locator("tbody tr");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(h.assetName);
  await expect(row).toContainText("Needs review");
  await expect(row).toContainText(String(h.value));
  await expect(row.getByRole("link", { name: "Open record" })).toHaveAttribute("href", "/staffing/log-book/" + h.recordId);
  const exceptions = day.locator("details").filter({ has: page.locator("summary", { hasText: /^Exceptions 1$/ }) });
  await exceptions.locator("summary").click();
  const listed = exceptions.getByRole("link");
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText(h.assetName);
  await expect(listed).toHaveAttribute("href", "#" + (await row.locator("span[id]").getAttribute("id")));
  await checkDownloads(day, h);

  const range = await filterAudit(page, h, true);
  const rows = range.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  const original = rows.filter({ hasText: h.day });
  const next = rows.filter({ hasText: h.nextDay });
  await expect(original.getByRole("link", { name: "Recheck" })).toHaveAttribute("href", "/staffing/log-book/" + h.recheckId);
  await expect(original).toContainText(String(h.recheckValue));
  await expect(next).toContainText("Missed");
  await expect(next.getByRole("link")).toHaveCount(0);
  await expect(range.locator("summary", { hasText: /^Exceptions 1$/ })).toHaveCount(1);
  const slots = await csvRows(await download(range, "CSV records", h, h.nextDay));
  expect(slots).toHaveLength(2);
  expect(slots.find((slot) => slot.serviceDate === h.day)).toMatchObject({
    recordId: h.recordId, followUpIds: h.recheckId, followUp: String(h.recheckValue),
  });
  expect(slots.find((slot) => slot.serviceDate === h.nextDay)).toMatchObject({
    assetId: h.assetId, status: "NOT_COMPLETE", recordId: "", value: "", followUpIds: "",
  });
});
