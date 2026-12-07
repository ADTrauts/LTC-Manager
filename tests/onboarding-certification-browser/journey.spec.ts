import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import ExcelJS from "exceljs";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { canonicalColumnField } from "../../src/lib/bulk-import/template-columns";
import { bootstrapFacilityCustomer } from "../../src/lib/facility-provisioning/bootstrap";
import { applyFacilitySubscription } from "../../src/lib/billing/apply-stripe-event";
import { deliverImportActivation } from "../../src/lib/setup-imports/activation";
import { assertDisposableDatabaseUrl } from "../../src/lib/verify/database-target";
import type { FacilitySession } from "../../src/lib/auth";

const url = process.env.ONBOARDING_TEST_DATABASE_URL;
if (url) assertDisposableDatabaseUrl(url);
test.skip(!url, "Explicit disposable database and local opt-in server required.");
const db = new PrismaClient({ datasources: { db: { url } } });
const baseURL = process.env.ONBOARDING_BROWSER_BASE_URL || "http://127.0.0.1:55479";
const output = "tmp/onb07-verification";
test.afterAll(() => db.$disconnect());

function add(workbook: ExcelJS.Workbook, sheet: string, values: Record<string, string>) {
  const target = workbook.getWorksheet(sheet)!;
  target.addRow((target.getRow(1).values as ExcelJS.CellValue[]).slice(1).map(header => { const name = String(header); return values[canonicalColumnField(name)] ?? values[name] ?? ""; }));
}
async function csv(page: Page, dataset: string, value: string) {
  await page.goto("/employees/bulk-setup");
  await page.getByLabel("CSV dataset").selectOption(dataset);
  await page.getByLabel("CSV file", { exact: true }).setInputFiles({ name: `${dataset}.csv`, mimeType: "text/csv", buffer: Buffer.from(value) });
  await page.getByRole("button", { name: "Preview CSV — no mutations" }).click();
  await expect(page.getByRole("heading", { name: /^Review / })).toBeVisible();
  await page.getByRole("button", { name: "Confirm reviewed import (up to 25 rows)", exact: true }).click();
  await expect(page.getByTestId("setup-import-results").getByLabel("Outcome counts")).toContainText("committed: 1");
}
async function activate(browser: Browser, session: FacilitySession, email: string) {
  const employee = await db.employee.findFirstOrThrow({ where: { facilityId: session.facilityId, email } });
  const receipt = await db.setupImportResult.findFirstOrThrow({ where: { phase: "IMPORT", status: "committed", targetIds: { path: ["employeeId"], equals: employee.id }, batch: { dataset: "workforce", facilityId: session.facilityId } } });
  let invitation = "";
  await deliverImportActivation(db, session, { batchId: receipt.batchId, row: receipt.rowNumber, origin: baseURL }, { configured: () => true, send: async args => { invitation = args.inviteUrl; return { sent: true, messageId: "captured-local-only" }; } });
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await page.goto(invitation);
  await page.getByLabel("Password", { exact: true }).fill("Onb07-Local-Password!");
  await page.getByLabel("Confirm password", { exact: true }).fill("Onb07-Local-Password!");
  await page.getByRole("button", { name: "Create password and continue" }).click();
  await expect.poll(async () => Boolean((await db.user.findUniqueOrThrow({ where: { email } })).passwordHash)).toBe(true);
  // Use the real password login owner after acceptance, not a manufactured staff JWT.
  const login = await context.request.post("/api/auth/login", { data: { email, password: "Onb07-Local-Password!" } });
  expect(login.ok(), await login.text()).toBe(true);
  return { context, page, employee };
}

for (const width of [1280, 768]) test(`operator provision → two Products → XLSX/CSV → explicit eligibility and Assignment → actual Run at ${width}px`, async ({ page, context, browser }) => {
  await mkdir(output, { recursive: true });
  const id = randomUUID(), email = `admin-${id}@example.com`, managerEmail = `manager-${id}@example.com`, workerEmail = `worker-${id}@example.com`;
  const administratorPasswordHash = await bcrypt.hash("Onb07-Local-Password!", 4);
  const provision = await db.$transaction(tx => bootstrapFacilityCustomer(tx, {
    organization: { mode: "create", facilityName: `ONB07 synthetic ${id}` },
    facility: { displayName: `Certification ${width}`, billingEmail: email, timezone: "America/New_York" },
    administrator: { mode: "create", email, displayName: "Certification Owner", passwordHash: administratorPasswordHash, emailVerifiedAt: new Date() },
  }));
  const session = { uid: provision.user.id, facilityId: provision.facility.id, authKind: "user", authMethod: "PASSWORD", scopeKind: "facility", role: "FACILITY_ADMINISTRATOR", name: provision.user.displayName, email, sessionVersion: 0 } as FacilitySession;
  const adminLogin = await context.request.post("/api/auth/login", { data: { email, password: "Onb07-Local-Password!" } });
  expect(adminLogin.ok(), await adminLogin.text()).toBe(true);
  await page.setViewportSize({ width, height: 1024 });
  const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
  await page.goto("/setup");
  await page.getByRole("checkbox", { name: /I confirm this is the timezone/ }).check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Which Products should this facility run?" })).toBeVisible();
  expect(await db.department.count({ where: { facilityId: session.facilityId } })).toBe(0);
  for (const name of [/Food and Nutrition/, /Facility Plant Operations/]) await page.getByRole("checkbox", { name }).check();
  expect(await db.department.count({ where: { facilityId: session.facilityId } })).toBe(0);
  // Controlled provider boundary: no live subscription or money. Canonical billing/install owner.
  await applyFacilitySubscription({ facilityId: session.facilityId, status: "ACTIVE", departmentKeys: ["DIETARY", "PLANT"] }, db);
  const dietary = await db.department.findUniqueOrThrow({ where: { facilityId_key: { facilityId: session.facilityId, key: "DIETARY" } } });
  const plant = await db.department.findUniqueOrThrow({ where: { facilityId_key: { facilityId: session.facilityId, key: "PLANT" } } });
  await page.goto("/employees/bulk-setup?mode=workbook");
  const download = page.waitForEvent("download"); await page.getByRole("button", { name: "Download Facility workbook", exact: true }).click();
  const file = await download, path = `${output}/whole-${width}.xlsx`; await file.saveAs(path);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(await readFile(path) as unknown as ExcelJS.Buffer);
  add(workbook, "Locations", { rowRef: "wing", floor: "Floor 1", neighborhood: "Shared Wing" });
  add(workbook, "Locations", { rowRef: "room", floor: "Floor 1", neighborhood: "Shared Wing", locationName: "Shared Room", locationType: "Resident Room", roomNumber: "001" });
  add(workbook, "People", { rowRef: "manager", email: managerEmail, firstName: "Customer", lastName: "Manager", roleType: "MANAGER", employmentType: "FULL_TIME", primaryDepartment: "DIETARY" });
  for (const department of ["DIETARY", "PLANT"]) {
    add(workbook, "Department Locations", { rowRef: `wing-${department}`, department, locationType: "UNIT", locationId: "ref:wing", kind: department === "DIETARY" ? "PRIMARY" : "SUPPORT" });
    add(workbook, "Department Locations", { rowRef: `room-${department}`, department, locationType: "ROOM", locationId: "ref:room" });
  }
  await page.getByLabel("Completed XLSX workbook").setInputFiles({ name: "setup.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
  await page.getByRole("button", { name: "Preview all sheets — no mutations", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Complete workbook review", exact: true })).toBeVisible();
  expect(await db.unitSpace.count({ where: { facilityId: session.facilityId } })).toBe(0);
  await page.getByRole("button", { name: "Confirm reviewed workbook (up to 25 rows)", exact: true }).click();
  await expect(page.getByTestId("workbook-results").getByLabel("Workbook outcome counts")).toContainText("committed: 7");
  const unit = await db.unit.findFirstOrThrow({ where: { facilityId: session.facilityId, name: "Shared Wing" } });
  const room = await db.unitSpace.findFirstOrThrow({ where: { facilityId: session.facilityId } });
  expect(await db.unitSpaceResponsibility.count({ where: { spaceId: room.id } })).toBe(2);
  await csv(page, "workforce", `email,firstName,lastName,roleType,employmentType,primaryDepartment\n${workerEmail},Actual,Worker,STAFF,FULL_TIME,DIETARY\n`);
  const manager = await activate(browser, session, managerEmail), worker = await activate(browser, session, workerEmail);
  try {
    await manager.page.setViewportSize({ width, height: 1024 }); await worker.page.setViewportSize({ width, height: 1024 });
    await page.goto(`/admin/departments/${dietary.id}/manage`);
    await page.getByTestId("change-department-manager").click();
    await page.getByTestId("department-manager-select").selectOption(manager.employee.id);
    await page.getByTestId("save-department-manager").click();
    await expect.poll(async () => (await db.department.findUniqueOrThrow({ where: { id: dietary.id } })).headEmployeeId).toBe(manager.employee.id);
    await manager.page.goto("/employees");
    const card = manager.page.locator(`#employee-${worker.employee.id}`);
    await card.getByRole("button", { name: /Actual Worker/ }).click();
    const eligibility = card.getByTestId("operational-eligibility").locator("form");
    await eligibility.getByRole("checkbox", { name: "Server", exact: true }).check();
    await eligibility.getByRole("button", { name: "Save eligibility" }).click();
    await expect.poll(() => db.employeeOperationalRoleQualification.count({ where: {
      employeeId: worker.employee.id, departmentId: dietary.id, roleKey: "SERVER", status: "ACTIVE",
    } })).toBe(1);
    // The other Department remains without operational configuration.
    expect(await db.operationalAssignment.count({ where: { departmentId: plant.id } })).toBe(0);
    await worker.page.goto(`/unit/${unit.id}`);
    await expect(worker.page.getByTestId("employee-runtime-assignment")).toContainText("No confirmed assignment");
    await manager.page.goto("/staffing/assignments");
    const form = manager.page.locator("form").filter({ has: manager.page.getByRole("button", { name: "Create Assignment", exact: true }) });
    await form.getByLabel("Operational role", { exact: true }).selectOption("SERVER");
    await form.getByLabel("Employee", { exact: true }).selectOption(worker.employee.id);
    await form.getByTestId("assignment-space-scope-picker").getByRole("checkbox", { name: /Shared Room/ }).check();
    await form.getByLabel("Assignment instructions").fill("Check shared room supplies");
    await form.getByRole("button", { name: "Create Assignment", exact: true }).click();
    await expect.poll(() => db.operationalAssignment.count({ where: { employeeId: worker.employee.id } })).toBe(1);
    await manager.page.reload();
    const confirm = manager.page.locator("form").filter({ has: manager.page.getByRole("button", { name: "Confirm plan", exact: true }) });
    const ack = confirm.locator('input[name="acknowledgeCoverageGaps"]'); if (await ack.count()) await ack.check();
    await confirm.getByRole("button", { name: "Confirm plan", exact: true }).click();
    await expect.poll(async () => (await db.operationalAssignmentPlan.findFirstOrThrow({ where: { facilityId: session.facilityId, departmentId: dietary.id } })).status).toBe("CONFIRMED");
    await worker.page.reload();
    await expect(worker.page.getByTestId("employee-assignment-completion")).toContainText("Check shared room supplies");
    await worker.page.getByRole("button", { name: "Complete Assignment", exact: true }).click();
    await expect(worker.page.getByTestId("employee-completed-assignments")).toContainText("Check shared room supplies");
    const completed = await db.operationalAssignment.findFirstOrThrow({ where: { facilityId: session.facilityId, employeeId: worker.employee.id } });
    expect(completed.status).toBe("COMPLETED");
    expect(await db.operationalAssignmentEvent.count({ where: { assignmentId: completed.id, eventType: "COMPLETED" } })).toBe(1);
    await applyFacilitySubscription({ facilityId: session.facilityId, status: "UNPAID", departmentKeys: ["DIETARY", "PLANT"] }, db);
    await worker.page.reload(); await expect(worker.page.getByRole("button", { name: "Complete Assignment", exact: true })).toHaveCount(0);
    await applyFacilitySubscription({ facilityId: session.facilityId, status: "ACTIVE", departmentKeys: ["DIETARY", "PLANT"] }, db);
    expect(await db.operationalAssignment.findUniqueOrThrow({ where: { id: completed.id } })).toEqual(completed);
    expect(await db.department.count({ where: { facilityId: session.facilityId } })).toBe(2);
    await worker.page.goto(`/unit/${unit.id}`); await expect(worker.page.getByTestId("employee-completed-assignments")).toContainText("Check shared room supplies");
    expect(await worker.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await worker.page.screenshot({ path: `${output}/whole-run-${width}.png`, fullPage: true });
    await writeFile(`${output}/whole-${width}-facts.json`, JSON.stringify({ facilityId: session.facilityId, dietaryId: dietary.id, plantId: plant.id, sharedRoomId: room.id, assignmentId: completed.id, synthetic: true, liveProvider: false }, null, 2));
    expect(errors).toEqual([]);
  } finally { await manager.context.close(); await worker.context.close(); }
});

test("public signup launch-off denies writes; explicitly enabled local signup creates only minimal entry", async ({ browser }) => {
  const email = `signup-${randomUUID()}@example.com`, data = { facilityName: "Local signup certification", adminName: "Signup Owner", adminEmail: email, password: "Onb07-Local-Password!" };
  const off = await browser.newContext({ baseURL: process.env.ONBOARDING_CLOSED_SIGNUP_BASE_URL || "http://127.0.0.1:55478" });
  const enabled = await browser.newContext({ baseURL });
  try {
    expect((await off.request.get("/signup")).status()).toBe(404);
    expect((await off.request.post("/api/auth/signup", { data })).status()).toBe(404);
    expect(await db.user.findUnique({ where: { email } })).toBeNull();
    const closedPage = await off.newPage();
    await closedPage.goto("/");
    await expect(closedPage.getByRole("heading", { name: "Your operations. All together." })).toBeVisible();
    await expect(closedPage.locator('a[href="/signup"]')).toHaveCount(0);

    const page = await enabled.newPage();
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/");
    const headerSignup = page.getByRole("banner").getByRole("link", { name: "Sign up", exact: true });
    const hero = page.getByRole("region", { name: "Your operations. All together.", exact: true });
    await expect(headerSignup).toBeVisible();
    await expect(hero.getByRole("link", { name: "Sign up", exact: true })).toBeVisible();
    await headerSignup.click();
    await expect(page).toHaveURL(/\/signup$/);
    await expect(page.getByRole("heading", { name: "Create your Vssyl account" })).toBeVisible();
    await page.getByLabel("Facility Name").fill(data.facilityName); await page.getByLabel("Your Name (Admin)").fill(data.adminName);
    await page.getByLabel("Admin Email").fill(email); await page.getByLabel("Password", { exact: true }).fill(data.password);
    await page.getByRole("button", { name: "Create account and start setup" }).click();
    await expect(page).toHaveURL(/\/setup/);
    const user = await db.user.findUniqueOrThrow({ where: { email }, include: { role: true } });
    expect(user.role?.key).toBe("FACILITY_ADMINISTRATOR");
    expect(await db.department.count({ where: { facilityId: user.facilityId! } })).toBe(0);
    expect(await db.facilityBilling.count({ where: { facilityId: user.facilityId! } })).toBe(0);
    expect(await db.userFacilityAccess.count({ where: { userId: user.id, facilityId: user.facilityId!, isActive: true } })).toBe(1);
    // Mail is deliberately unconfigured here. Provider delivery and production launch remain pending.
    expect(user.emailVerifiedAt).not.toBeNull();
  } finally { await off.close(); await enabled.close(); }
});
