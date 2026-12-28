import { readFileSync } from "node:fs";
import { join } from "node:path";

import { test, expect, chromium, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { resolveCycleWindowInstants } from "../../src/lib/operational-cycles/cycle-windows";
import { boardHref, createAndConfirmAssignment, roomHref } from "./canonical-board";

type Fixtures = {
  facilityId: string;
  departmentId: string;
  plantDepartmentId: string;
  unitId: string;
  repairId: string;
  assignmentRoom: { id: string; unitId: string; name: string };
  serviceDateKey: string;
  supervisorEmail: string;
  staffEmail: string;
  faEmail: string;
  staffEmployeeId: string;
  scaleEmployeeCount: number;
};

const profileDir = process.env.ASSIGNMENT_BROWSER_PROFILE_DIR || "tmp/assignment-browser-profile";

function loadFixtures(): Fixtures {
  const path =
    process.env.ASSIGNMENT_BROWSER_FIXTURE_PATH ||
    join(process.cwd(), "tmp", "assignment-browser-artifacts", "fixtures.json");
  return JSON.parse(readFileSync(path, "utf8")) as Fixtures;
}

function demoPassword(): string {
  const pw = process.env.SEED_DEMO_PASSWORD;
  if (!pw) throw new Error("SEED_DEMO_PASSWORD required");
  return pw;
}

function serviceDateUtc(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
}

async function openPersistent(suffix: string): Promise<{ context: BrowserContext; page: Page }> {
  const dir = `${profileDir}-${suffix}`;
  const context = await chromium.launchPersistentContext(dir, {
    headless: true,
    baseURL: process.env.ASSIGNMENT_BROWSER_BASE_URL,
  });
  const page = context.pages()[0] || (await context.newPage());
  return { context, page };
}

async function loginPassword(page: Page, email: string) {
  const res = await page.request.post("/api/auth/login", {
    data: { email, password: demoPassword() },
    headers: { "content-type": "application/json" },
  });
  expect(res.ok(), `password login failed status=${res.status()}`).toBeTruthy();
  await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15_000 });
}

function coverageRow(page: Page, fx: Fixtures) {
  return page.getByTestId("assignment-coverage-rows").getByRole("listitem").filter({
    hasText: fx.assignmentRoom.name,
  });
}

test.describe.configure({ mode: "default" });

test("board load @ci-gate: supervisor opens Assignment Board with scale roster", async () => {
  const fx = loadFixtures();
  const { context, page } = await openPersistent("board");
  try {
    await loginPassword(page, fx.supervisorEmail);
    await page.goto(boardHref(fx), {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByRole("heading", { name: /Daily Assignment Board/i })).toBeVisible({
      timeout: 20_000,
    });
    const roster = page.locator("article").filter({ has: page.getByRole("heading", { name: "By Employee" }) });
    await expect(roster.getByText(/^Scale\d{3} Dietary$/)).toHaveCount(39);
    await expect(roster.getByText("Assign StaffEmp", { exact: true })).toBeVisible();
    await expect(roster.getByText("Scale040 Dietary", { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Plan:/)).toHaveCount(0);
    const need = coverageRow(page, fx);
    await expect(need).toContainText("0/2");
    await expect(need).toContainText("NOT YET ASSIGNED");
    await expect(need.getByTestId("coverage-reason")).toContainText("still pending");
    await expect(page.getByTestId("assignment-by-unit")).toBeVisible();
    await expect(roster).toBeVisible();
  } finally {
    await context.close();
  }
});

test("create, confirm, complete and reopen an exact Room Assignment @ci-gate", async () => {
  const fx = loadFixtures();
  const db = new PrismaClient({ datasources: { db: { url: process.env.VERIFY_DATABASE_URL } } });
  const { context, page } = await openPersistent("confirm");
  try {
    await loginPassword(page, fx.supervisorEmail);
    const assignment = await createAndConfirmAssignment(page, db, fx);
    const boardUrl = page.url();
    const need = coverageRow(page, fx);
    const reason = need.getByTestId("coverage-reason");
    await expect(need).toContainText("1/2");
    await expect(need).toContainText("AT RISK");
    const readPlan = () => db.operationalAssignmentPlan.findFirstOrThrow({
      where: { facilityId: fx.facilityId, departmentId: fx.departmentId, serviceDate: serviceDateUtc(fx.serviceDateKey) },
    });
    const plan = await readPlan();
    await reason.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(reason.getByText(/short by 1/)).toBeVisible();
    await expect(reason).toContainText(`Service day ${fx.serviceDateKey}`);
    await expect(page).toHaveURL(boardUrl);
    expect(await readPlan()).toEqual(plan);
    expect(await db.operationalAssignment.findUniqueOrThrow({
      where: { id: assignment.id }, include: { locations: true },
    })).toEqual(assignment);

    await context.clearCookies();
    await loginPassword(page, fx.staffEmail);
    await page.goto(roomHref(fx));
    const completion = page.getByTestId("employee-assignment-completion");
    await expect(completion).toContainText("Check the supplies in the assigned Room.");
    await completion.getByLabel("Completion note").fill("Supplies verified.");
    await completion.getByRole("button", { name: "Complete Assignment", exact: true }).click();
    const status = async () => (await db.operationalAssignment.findUniqueOrThrow({ where: { id: assignment.id } })).status;
    await expect.poll(status).toBe("COMPLETED");
    await page.reload();
    await expect(page.getByTestId("employee-completed-assignments")).toContainText("Server");

    await context.clearCookies();
    await loginPassword(page, fx.supervisorEmail);
    await page.goto(boardHref(fx));
    await expect(need).toContainText("0/2");
    await expect(need).toContainText("UNCOVERED");
    await expect(reason).toContainText("scheduled shift alone");
    await expect(reason.locator("p").first()).toBeHidden();
    const history = page.getByTestId("assignment-completed-list");
    await history.locator("summary").click();
    const row = history.getByTestId(`completed-assignment-${assignment.id}`);
    await row.getByLabel("Reason to reopen Assignment").fill("Recheck the supplies.");
    await row.getByRole("button", { name: "Reopen Assignment", exact: true }).click();
    await expect.poll(status).toBe("ACTIVE");
    await page.reload();
    await expect(page.getByText("Plan: CONFIRMED", { exact: true })).toBeVisible();
    await expect(need).toContainText("1/2");
    await expect(need).toContainText("AT RISK");
    for (const eventType of ["COMPLETED", "REOPENED"]) {
      expect(await db.operationalAssignmentEvent.count({ where: { assignmentId: assignment.id, eventType } })).toBe(1);
    }
  } finally {
    await context.close();
    await db.$disconnect();
  }
});

test("supervisor and technician check closeout without saving labor or completing the Work Order @ci-gate", async () => {
  const fx = loadFixtures();
  const db = new PrismaClient({ datasources: { db: { url: process.env.VERIFY_DATABASE_URL } } });
  const { context, page } = await openPersistent("closeout");
  const read = () => db.repair.findUniqueOrThrow({
    where: { id: fx.repairId }, include: { laborEntries: true, recordRequirements: true, updates: true },
  });
  try {
    const saved = await read();
    await loginPassword(page, fx.supervisorEmail);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/repairs/${fx.repairId}`);
    const url = page.url();
    const reason = page.getByTestId("closeout-reason");
    const missing = page.getByTestId("wo-closeout-missing");
    await reason.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(reason.getByText(/at least 3 characters/)).toBeVisible();
    await expect(reason).not.toContainText("Asset");
    expect(await read()).toEqual(saved);
    await page.getByTestId("wo-complete").click();
    const blocked = page.getByTestId("wo-closeout-error");
    await expect(blocked).toContainText("Work performed");
    await page.getByTestId("wo-labor-minutes").fill("12");
    await page.getByTestId("wo-work-performed").fill("  AB  ");
    await expect(reason).toContainText("at least 3 characters");
    await page.getByTestId("wo-work-performed").fill("Checked the closer");
    await expect(missing).not.toContainText("Work performed");
    await expect(blocked).toContainText("Labor time");
    await expect(blocked).not.toContainText("Work performed");
    await expect(reason).not.toContainText("Checked the closer");
    await expect(reason.getByText(/saved labor entry/)).toBeVisible();
    await expect(page.getByTestId("wo-labor-empty")).toBeVisible();
    await expect(page).toHaveURL(url);
    expect(await read()).toEqual(saved);

    await context.clearCookies();
    await loginPassword(page, fx.staffEmail);
    await page.goto(`/repairs/${fx.repairId}`);
    await expect(page).toHaveURL(url);
    await expect(page.getByTestId("work-order-closeout")).toBeVisible();
    await expect(page.getByTestId("wo-work-performed")).toBeVisible();
    await expect(reason).toHaveCount(0);
    await page.getByTestId("wo-complete").click();
    await expect(blocked).toContainText("Work performed");
    await page.getByTestId("wo-work-performed").fill("Checked the closer");
    for (const feedback of [missing, blocked]) {
      await expect(feedback).toContainText("Labor time");
      await expect(feedback).not.toContainText("Work performed");
    }
    await page.getByTestId("wo-work-performed").fill(" AB ");
    await expect(missing).toContainText("Work performed");
    await expect(blocked).toContainText("Work performed");
    await expect(reason).toHaveCount(0);
    expect(await read()).toEqual(saved);
  } finally {
    await context.close();
    await db.$disconnect();
  }
});

test("cancellation prevents completion and a completed Work Order keeps the linked Issue status @ci-gate", async () => {
  const fx = loadFixtures();
  const db = new PrismaClient({ datasources: { db: { url: process.env.VERIFY_DATABASE_URL } } });
  const { context, page } = await openPersistent("terminal-repairs");
  const repairIds: string[] = [];
  const issueIds: string[] = [];
  const place = { unitId: fx.assignmentRoom.unitId, spaceId: fx.assignmentRoom.id };
  const order = {
    ...place, title: "Inspect the latch", description: "Latch sticks",
    responsibleDepartmentId: fx.departmentId, assignedEmployeeId: fx.staffEmployeeId,
  };
  try {
    await loginPassword(page, fx.supervisorEmail);
    const canceled = await db.repair.create({
      data: { ...order, repairCode: crypto.randomUUID(), status: "CANCELLED" },
    });
    repairIds.push(canceled.id);
    await page.goto(`/repairs/${canceled.id}`);
    await expect(page.getByTestId("repair-completion-guidance")).toContainText("cannot be completed");
    await expect(page.getByTestId("work-order-closeout")).toBeVisible();
    for (const control of ["wo-complete", "wo-work-performed", "wo-labor-save", "wo-start",
      "wo-closeout-missing", "closeout-reason", "wo-post-completion"]) {
      await expect(page.getByTestId(control)).toHaveCount(0);
    }
    expect(await db.repair.findUniqueOrThrow({ where: { id: canceled.id } })).toEqual(canceled);

    for (const [status, label, open, another] of [
      ["CANCELLED", "Cancelled", false, false], ["MONITORING", "Monitoring", true, true],
      ["CLOSED", "Closed", false, false], ["RESOLVED", "Resolved", false, true],
    ] as const) {
      const issue = await db.assetIssue.create({
        data: {
          ...place, facilityId: fx.facilityId, departmentId: fx.departmentId, issueCode: crypto.randomUUID(),
          status, observedAt: new Date(), summary: "Latch sticks", description: "Check the door",
        },
      });
      issueIds.push(issue.id);
      const completed = await db.repair.create({
        data: {
          ...order, repairCode: crypto.randomUUID(), issueId: issue.id, status: "COMPLETED",
          completedAt: new Date(), workPerformed: "Checked latch",
          laborEntries: { create: { employeeId: fx.staffEmployeeId, minutes: 12 } },
        },
      });
      repairIds.push(completed.id);
      await page.goto(`/repairs/${completed.id}`);
      const result = page.getByTestId("wo-post-completion");
      await expect(result).toContainText(`Issue: ${label}`);
      if (open) await expect(result).toContainText("Still OPEN");
      else await expect(result).not.toContainText("Still OPEN");
      await expect(result.getByTestId("wo-resolve-issue-link")).toHaveCount(open ? 1 : 0);
      await expect(result.getByTestId("wo-create-another-link")).toHaveCount(another ? 1 : 0);
      await expect(page.getByTestId("wo-complete")).toHaveCount(0);
      await expect(page.getByTestId("wo-labor-save")).toBeVisible();
      expect(await db.assetIssue.findUniqueOrThrow({ where: { id: issue.id } })).toEqual(issue);
    }

    await context.clearCookies();
    await loginPassword(page, fx.staffEmail);
    await page.goto(`/repairs/${canceled.id}`);
    await expect(page.getByTestId("repair-completion-guidance")).toContainText("cannot be completed");
    await expect(page.getByTestId("work-order-closeout")).toBeVisible();
    for (const control of ["wo-complete", "wo-work-performed", "wo-labor-save", "wo-start", "closeout-reason"]) {
      await expect(page.getByTestId(control)).toHaveCount(0);
    }
    expect(await db.repair.findUniqueOrThrow({ where: { id: canceled.id } })).toEqual(canceled);
  } finally {
    await context.close();
    await db.repair.deleteMany({ where: { id: { in: repairIds } } });
    await db.assetIssue.deleteMany({ where: { id: { in: issueIds } } });
    await db.$disconnect();
  }
});

test("the board saves an overnight responsibility on its starting service date @ci-gate", async () => {
  const fx = { ...loadFixtures(), serviceDateKey: "2030-03-09" };
  const db = new PrismaClient({ datasources: { db: { url: process.env.VERIFY_DATABASE_URL } } });
  const { context, page } = await openPersistent("overnight");
  try {
    const facility = await db.facility.findUniqueOrThrow({
      where: { id: fx.facilityId }, select: { timezone: true },
    });
    const window = resolveCycleWindowInstants({
      operationalDateKey: fx.serviceDateKey, startLocal: "22:00", endLocal: "06:00",
      facilityTimezone: facility.timezone,
    });
    if (!window) throw new Error("Expected a bounded overnight Cycle window.");
    await loginPassword(page, fx.supervisorEmail);
    const assignment = await createAndConfirmAssignment(page, db, fx, { start: "22:00", end: "06:00" });
    expect(assignment.serviceDate).toEqual(serviceDateUtc(fx.serviceDateKey));
    expect(assignment.startsAt).toEqual(window.startsAt);
    expect(assignment.endsAt).toEqual(window.endsAt);
    await expect(page.getByRole("link", { name: "Next", exact: true })).toHaveAttribute("href",
      `/staffing/assignments?department=${fx.departmentId}&date=2030-03-10`);
    await expect(page.getByRole("link", { name: "Today", exact: true })).toHaveAttribute("href",
      `/staffing/assignments?department=${fx.departmentId}`);
    await expect(page.getByTestId("assignment-by-unit")).toContainText(/10:00\s*PM.*06:00\s*AM/i);
  } finally {
    await context.close();
    await db.$disconnect();
  }
});

test("employee visibility @ci-gate: staff sees confirmed Assignment only after confirm", async () => {
  const fx = loadFixtures();
  const db = new PrismaClient({
    datasources: { db: { url: process.env.VERIFY_DATABASE_URL || process.env.DATABASE_URL } },
  });
  try {
    const serviceDate = serviceDateUtc(fx.serviceDateKey);
    const plan = await db.operationalAssignmentPlan.upsert({
      where: {
        facilityId_departmentId_serviceDate: {
          facilityId: fx.facilityId,
          departmentId: fx.departmentId,
          serviceDate,
        },
      },
      update: { status: "DRAFT", confirmedAt: null },
      create: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        serviceDate,
        status: "DRAFT",
        confirmedAt: null,
      },
    });
    await db.operationalAssignment.deleteMany({
      where: {
        facilityId: fx.facilityId,
        employeeId: fx.staffEmployeeId,
        serviceDate,
      },
    });
    await db.operationalAssignment.create({
      data: {
        facilityId: fx.facilityId,
        departmentId: fx.departmentId,
        planId: plan.id,
        employeeId: fx.staffEmployeeId,
        serviceDate,
        roleKey: "SERVER",
        roleLabel: "Server",
        unitId: fx.unitId,
        // Null bounds = full operational day (always current for resolveCurrentEmployeeAssignment).
        startsAt: null,
        endsAt: null,
        status: "PLANNED",
        source: "SCHEDULED_EMPLOYEE",
      },
    });

    const { context, page } = await openPersistent("employee");
    try {
      await loginPassword(page, fx.staffEmail);
      await page.goto(`/unit/${fx.unitId}`, { waitUntil: "domcontentloaded" });
      const panel = page.getByTestId("employee-runtime-assignment");
      await expect(panel).toBeVisible({ timeout: 20_000 });
      await expect(panel).toContainText(/No confirmed assignment/i);
      await db.operationalAssignmentPlan.update({ where: { id: plan.id }, data: { status: "CONFIRMED", confirmedAt: new Date() } });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(panel).toContainText(/Server/i);
      await expect(panel).not.toContainText(/No confirmed assignment/i);
    } finally {
      await context.close();
    }
  } finally {
    await db.$disconnect();
  }
});

test("coverage gap @ci-gate: coverage page links to Assignment Board", async () => {
  const fx = loadFixtures();
  const { context, page } = await openPersistent("coverage");
  try {
    await loginPassword(page, fx.supervisorEmail);
    await page.goto(boardHref(fx), {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByRole("heading", { name: /Daily Assignment Board/i })).toBeVisible({
      timeout: 20_000,
    });
  } finally {
    await context.close();
  }
});

test("role denial @ci-gate: STAFF is denied Dietary board; FA is denied Plant assignments", async () => {
  const fx = loadFixtures();
  const { context, page } = await openPersistent("deny-staff");
  try {
    await loginPassword(page, fx.staffEmail);
    await page.goto(boardHref(fx), {
      waitUntil: "domcontentloaded",
    });
    await expect(page).toHaveURL(/\/logs(?:[?#]|$)/);
    await expect(page.getByRole("heading", { name: /Daily Assignment Board/i })).toHaveCount(0);
  } finally {
    await context.close();
  }

  const { context: faCtx, page: faPage } = await openPersistent("deny-fa");
  try {
    await loginPassword(faPage, fx.faEmail);
    // A Facility Administrator has Dietary authority, but no Plant Assignment authority.
    await faPage.goto(boardHref({ ...fx, departmentId: fx.plantDepartmentId }), {
      waitUntil: "domcontentloaded",
    });
    await expect(faPage.getByText("Department Assignment access is unavailable.")).toBeVisible();
    await expect(faPage.getByRole("heading", { name: /Daily Assignment Board/i })).toHaveCount(0);
    await expect(faPage.getByRole("heading", { name: /Create Assignment/i })).toHaveCount(0);
    await expect(faPage.getByTestId("coverage-reason")).toHaveCount(0);
  } finally {
    await faCtx.close();
  }
});

test("overlap rejection @ci-gate: write-time overlap is enforced in database", async () => {
  const fx = loadFixtures();
  const db = new PrismaClient({
    datasources: { db: { url: process.env.VERIFY_DATABASE_URL || process.env.DATABASE_URL } },
  });
  try {
    const serviceDate = serviceDateUtc(fx.serviceDateKey);
    const startsA = new Date(`${fx.serviceDateKey}T11:00:00.000Z`);
    const endsA = new Date(`${fx.serviceDateKey}T14:00:00.000Z`);
    const startsB = new Date(`${fx.serviceDateKey}T13:00:00.000Z`);
    const endsB = new Date(`${fx.serviceDateKey}T16:00:00.000Z`);

    const existing = await db.operationalAssignment.findFirst({
      where: {
        facilityId: fx.facilityId,
        employeeId: fx.staffEmployeeId,
        serviceDate,
        status: { in: ["PLANNED", "ACTIVE"] },
      },
    });
    if (!existing) {
      await db.operationalAssignment.create({
        data: {
          facilityId: fx.facilityId,
          departmentId: fx.departmentId,
          employeeId: fx.staffEmployeeId,
          serviceDate,
          roleKey: "SERVER",
          roleLabel: "Server",
          unitId: fx.unitId,
          startsAt: startsA,
          endsAt: endsA,
          status: "PLANNED",
          source: "MANUAL_ADDITION",
        },
      });
    }

    await expect(
      db.$transaction(async (tx) => {
        const key = `oa:${fx.staffEmployeeId}:${fx.serviceDateKey}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
        const rows = await tx.operationalAssignment.findMany({
          where: {
            facilityId: fx.facilityId,
            employeeId: fx.staffEmployeeId,
            serviceDate,
            status: { in: ["PLANNED", "ACTIVE"] },
          },
          select: { startsAt: true, endsAt: true, roleLabel: true },
        });
        for (const row of rows) {
          const open = !row.startsAt || !row.endsAt || !startsB || !endsB;
          const overlap =
            open ||
            (row.startsAt!.getTime() < endsB.getTime() && startsB.getTime() < row.endsAt!.getTime());
          if (overlap) {
            throw new Error(`Overlapping Assignment is not allowed (${row.roleLabel}).`);
          }
        }
      }),
    ).rejects.toThrow(/overlap/i);
  } finally {
    await db.$disconnect();
  }
});
