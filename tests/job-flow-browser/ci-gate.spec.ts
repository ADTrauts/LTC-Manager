import { readFileSync } from "node:fs";
import { join } from "node:path";

import { test, expect, chromium, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

import {
  bindDevice,
  setNetworkOffline,
  recordServeryReadyOffline,
  expectOfflineControlsReady,
  fetchBundleViaApi,
  inspectIndexedDb,
  signOut,
} from "../offline-browser/helpers";

type Fixtures = {
  facilityId: string;
  facilityTimezone?: string;
  departmentId: string;
  unitId: string;
  unitName: string;
  assignedUnitId: string;
  assignedSpaceId: string;
  assignedSpaceName: string;
  secondaryUnitId: string | null;
  secondaryUnitName: string | null;
  secondarySpaceId?: string | null;
  uncoveredUnitId: string;
  uncoveredUnitName: string;
  serveryCount: number;
  serviceDateKey: string;
  managerEmail: string;
  supervisorEmail: string;
  staffEmail: string;
  staffNoAssignEmail: string;
  faWithoutDietaryEmail: string;
  faWithoutFacilityId?: string;
  faWithDietaryEmail: string;
  staffEmployeeId: string;
  staffAssignmentId: string;
  draftCycleLabel: string;
  retiredCycleLabel: string;
  builderCyclesPath: string;
  unitWorkspacePath: string;
  operationsBoardPath: string;
  assignmentBoardPath: string;
};

const profileDir =
  process.env.JOB_FLOW_BROWSER_PROFILE_DIR || "tmp/job-flow-browser-profile";

function loadFixtures(): Fixtures {
  const path =
    process.env.JOB_FLOW_BROWSER_FIXTURE_PATH ||
    join(process.cwd(), "tmp", "job-flow-browser-artifacts", "fixtures.json");
  return JSON.parse(readFileSync(path, "utf8")) as Fixtures;
}

function demoPassword(): string {
  const pw = process.env.SEED_DEMO_PASSWORD;
  if (!pw) throw new Error("SEED_DEMO_PASSWORD required");
  return pw;
}

function prisma(): PrismaClient {
  const url = process.env.VERIFY_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("VERIFY_DATABASE_URL required");
  return new PrismaClient({ datasources: { db: { url } } });
}

async function openPersistent(
  suffix: string,
  opts?: { timezoneId?: string },
): Promise<{ context: BrowserContext; page: Page }> {
  const dir = `${profileDir}-${suffix}`;
  const context = await chromium.launchPersistentContext(dir, {
    headless: true,
    baseURL: process.env.JOB_FLOW_BROWSER_BASE_URL,
    ...(opts?.timezoneId ? { timezoneId: opts.timezoneId } : {}),
  });
  const page = context.pages()[0] || (await context.newPage());
  return { context, page };
}

/** Read plaintext jobFlowContext / bundle unit from IndexedDB (fetchBundleViaApi stores unencrypted). */
async function readJobFlowContext(page: Page) {
  return page.evaluate(async () => {
    return new Promise<{
      present: boolean;
      bundleUnitId: string | null;
      unitId: string | null;
      unitName: string | null;
      duty: string | null;
      state: string | null;
    }>((resolve, reject) => {
      const req = indexedDB.open("ltc-offline-runtime", 1);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (![...db.objectStoreNames].includes("bundle")) {
          resolve({
            present: false,
            bundleUnitId: null,
            unitId: null,
            unitName: null,
            duty: null,
            state: null,
          });
          return;
        }
        const tx = db.transaction("bundle", "readonly");
        const get = tx.objectStore("bundle").get("active");
        get.onerror = () => reject(get.error);
        get.onsuccess = () => {
          const raw = get.result as Record<string, unknown> | null;
          if (!raw || typeof raw !== "object") {
            resolve({
              present: false,
              bundleUnitId: null,
              unitId: null,
              unitName: null,
              duty: null,
              state: null,
            });
            return;
          }
          if ("v" in raw && "iv" in raw && "ct" in raw) {
            resolve({
              present: true,
              bundleUnitId: null,
              unitId: null,
              unitName: null,
              duty: null,
              state: null,
            });
            return;
          }
          const jf = (raw.jobFlowContext ?? null) as Record<string, unknown> | null;
          resolve({
            present: Boolean(jf),
            bundleUnitId: typeof raw.unitId === "string" ? raw.unitId : null,
            unitId: typeof jf?.unitId === "string" ? jf.unitId : null,
            unitName: typeof jf?.unitName === "string" ? jf.unitName : null,
            duty: typeof jf?.duty === "string" ? jf.duty : null,
            state: typeof jf?.state === "string" ? jf.state : null,
          });
        };
      };
    });
  });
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

async function loginQuickPin(page: Page, context: BrowserContext, adminEmail: string, unitId: string, pin: string) {
  await loginPassword(page, adminEmail);
  await bindDevice(page, unitId);
  const deviceCookies = (await context.cookies()).filter(
    (c) => c.name === "ltc_device_facility" || c.name === "ltc_device_unit",
  );
  await page.request.post("/api/auth/logout").catch(() => {});
  await context.addCookies(deviceCookies);

  const pinResult = await page.evaluate(async (p) => {
    const res = await fetch("/api/auth/pin-login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ pin: p }),
    });
    return { ok: res.ok, status: res.status, body: await res.text() };
  }, pin);
  expect(
    pinResult.ok,
    `pin-login failed status=${pinResult.status} body=${pinResult.body.slice(0, 120)}`,
  ).toBeTruthy();
}

test.describe.configure({ mode: "default" });

test("staff job flow @ci-gate: PIN or password STAFF loads Job Flow with assignment, cycle, expectation, meal target, progress", async () => {
  const fx = loadFixtures();
  const staffPin = process.env.JOB_FLOW_BROWSER_STAFF_PIN;
  const { context, page } = await openPersistent("staff-job-flow");

  try {
    if (staffPin) {
      await loginQuickPin(page, context, fx.faWithDietaryEmail, fx.assignedUnitId, staffPin);
    } else {
      await loginPassword(page, fx.staffEmail);
    }

    await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
    const flow = page.getByTestId("employee-job-flow");
    await expect(flow).toBeVisible({ timeout: 25_000 });

    const assignment = flow.getByTestId("employee-runtime-assignment");
    await expect(assignment).toBeVisible();
    await expect(assignment).toContainText(/Server/i);
    await expect(assignment).toContainText(new RegExp(fx.assignedSpaceName, "i"));
    await expect(flow).not.toContainText(/Draft Only Duty/i);

    const timeline = flow.locator("#employee-job-flow-timeline").locator("xpath=ancestor::section[1]");
    await expect(timeline).toBeVisible();
    // The timeline follows the latest active period. The assigned 06:00 point belongs to
    // jf_lunch_period, even while Breakfast or the separate midday service has the focus.
    const dayParts = timeline.getByRole("group", { name: "Day parts" });
    const lunch = dayParts.getByRole("button", { name: /^Lunch Service(?: · now)?$/ });
    await expect(lunch).toHaveCount(1);
    const currentAction = flow.getByTestId("employee-runtime-next").getByRole("heading").first();
    await expect(currentAction).toContainText(/Lunch start|Confirm service start|Service started/i);
    const initialAction = await currentAction.innerText();
    if ((await lunch.getAttribute("aria-pressed")) !== "true") await lunch.click();
    await expect(lunch).toHaveAttribute("aria-pressed", "true");
    const lunchStart = timeline.getByText("Lunch start", { exact: true });
    await expect(lunchStart).toBeVisible();
    await expect(lunchStart.locator("xpath=..")).toContainText(/6:00 AM|06:00/);
    await expect(currentAction).toHaveText(initialAction);
    await expect(flow).not.toContainText(new RegExp(fx.retiredCycleLabel, "i"));

    const next = flow.getByTestId("employee-runtime-next");
    await expect(next).toBeVisible();
    await expect(next.getByRole("heading").first()).toContainText(/Lunch start|Confirm service start|Service started/i);
    const progress = next.getByLabel("Progress");
    await expect(progress).toBeVisible();
    await expect(progress).toContainText(/Upcoming|Current|Confirmed|Unconfirmed|Due now|Needs attention|Not confirmed|In \d+m|\d+m ago/i);

    // Phase 9A carry-forward: Not Confirmed is neutral (no failed / blocked language).
    const body = await flow.innerText();
    expect(body).not.toMatch(/failed|blocked|punitive/i);
    if (/not confirmed/i.test(body)) {
      expect(body).not.toMatch(/service did not happen|did not occur/i);
    }
  } finally {
    await context.close();
  }
});

test("no assignment @ci-gate: STAFF without confirmed Assignment sees neutral guidance", async () => {
  const fx = loadFixtures();
  const { context, page } = await openPersistent("no-assign");
  try {
    await loginPassword(page, fx.staffNoAssignEmail);
    await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
    const flow = page.getByTestId("employee-job-flow");
    await expect(flow).toBeVisible({ timeout: 25_000 });
    await expect(flow).toContainText(/No confirmed Assignment/i);
    await expect(flow).not.toContainText(/failed|blocked/i);
  } finally {
    await context.close();
  }
});

test("assignment change @ci-gate: updated Unit becomes visible; prior Assignment row intact", async () => {
  const fx = loadFixtures();
  expect(fx.secondaryUnitId && fx.secondarySpaceId, "moved assignment room").toBeTruthy();

  const db = prisma();
  const { context, page } = await openPersistent("assign-change");
  try {
    await loginPassword(page, fx.staffEmail);
    await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("employee-job-flow")).toContainText(new RegExp(fx.assignedSpaceName, "i"), {
      timeout: 20_000,
    });

    await db.operationalAssignment.update({
      where: { id: fx.staffAssignmentId },
      data: { unitId: fx.secondaryUnitId, roleLabel: "Server (moved)" },
    });
    await db.operationalAssignmentLocation.deleteMany({ where: { assignmentId: fx.staffAssignmentId } });
    await db.operationalAssignmentLocation.create({
      data: {
        assignmentId: fx.staffAssignmentId,
        unitSpaceId: fx.secondarySpaceId!,
        unitId: fx.secondaryUnitId,
        labelSnapshot: fx.secondaryUnitName,
        sortOrder: 0,
      },
    });

    await page.goto(`/unit/${fx.secondaryUnitId}?space=${fx.secondarySpaceId}`, { waitUntil: "domcontentloaded" });
    const flow = page.getByTestId("employee-job-flow");
    await expect(flow).toBeVisible({ timeout: 25_000 });
    await expect(flow).toContainText(/Server \(moved\)|Server/i);
    await expect(flow).toContainText(new RegExp(fx.secondaryUnitName!, "i"));

    const stillThere = await db.operationalAssignment.findUnique({
      where: { id: fx.staffAssignmentId },
      select: { id: true, unitId: true },
    });
    expect(stillThere?.id).toBe(fx.staffAssignmentId);
    expect(stillThere?.unitId).toBe(fx.secondaryUnitId);
  } finally {
    // Restore primary assignment for later tests in this process.
    await db.operationalAssignment
      .update({
        where: { id: fx.staffAssignmentId },
        data: { unitId: fx.assignedUnitId, roleLabel: "Server" },
      })
      .catch(() => {});
    await db.operationalAssignmentLocation.deleteMany({ where: { assignmentId: fx.staffAssignmentId } }).catch(() => {});
    await db.operationalAssignmentLocation
      .create({
        data: {
          assignmentId: fx.staffAssignmentId,
          unitSpaceId: fx.assignedSpaceId,
          unitId: fx.assignedUnitId,
          labelSnapshot: fx.assignedSpaceName,
          sortOrder: 0,
        },
      })
      .catch(() => {});
    await db.$disconnect();
    await context.close();
  }
});

test("offline ready @ci-gate: Offline Ready shows Saved on This Tablet; reconnect path available", async () => {
  const fx = loadFixtures();
  const staffPin = process.env.JOB_FLOW_BROWSER_STAFF_PIN;
  const { context, page } = await openPersistent("offline-ready");

  try {
    await loginPassword(page, fx.faWithDietaryEmail);
    await bindDevice(page, fx.assignedUnitId);
    if (staffPin) {
      await loginQuickPin(page, context, fx.faWithDietaryEmail, fx.assignedUnitId, staffPin);
    } else {
      await loginPassword(page, fx.staffEmail);
    }

    await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("employee-job-flow")).toBeVisible({ timeout: 25_000 });

    await expect(page.getByTestId("canonical-space-offline")).toBeVisible({ timeout: 30_000 });
    const prepareResponse = page.waitForResponse((r) => r.url().includes("/api/offline/runtime-bundle") && r.request().method() === "POST");
    await page.getByTestId("space-offline-prepare").click();
    const prepared = await prepareResponse;
    expect(prepared.ok(), `SPACE prepare HTTP ${prepared.status()}: ${await prepared.text()}`).toBeTruthy();
    await expect(page.getByTestId("space-offline-status")).toContainText(/Prepared on this tablet/i, { timeout: 30_000 });

    const readyBtn = page.locator('[data-testid="space-key-time-actual"][data-expectation-id]').first();
    await expect(readyBtn).toBeVisible({ timeout: 30_000 });
    const targetId = await readyBtn.getAttribute("data-expectation-id");
    expect(targetId, "offline Key Point target").toBeTruthy();
    await setNetworkOffline(context, true, page);
    await readyBtn.click();
    await expect(page.getByTestId("space-command-result").first()).toContainText(/pending/i, { timeout: 15_000 });

    const pending = await page.evaluate(async () => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      const id = store.activeId();
      const row = (await store.envelopes()).find((entry: { id: string }) => entry.id === id);
      const data = await store.read(row);
      return {
        issuanceId: id,
        unitId: data.bundle?.scope?.unitId ?? null,
        commands: data.commands as Array<{ id: string; kind: string; target: string; status: string; issuanceId: string }>,
      };
    });
    const queued = pending.commands.filter((command) => command.kind === "KEY_TIME_ACTUAL" && command.target === targetId);
    expect(queued).toHaveLength(1);
    expect(pending.issuanceId).toBeTruthy();
    expect(pending.unitId).toBe(fx.assignedUnitId);
    expect(queued[0]?.id).toBeTruthy();
    expect(queued[0]?.issuanceId).toBe(pending.issuanceId);
    expect(queued[0]?.status).toBe("pending");

    await setNetworkOffline(context, false, page);
    const sync = page.getByTestId("space-offline-sync");
    if ((await sync.count()) > 0) {
      await sync.click();
    } else {
      const retry = page.getByRole("button", { name: /Retry synchronization|Sync/i });
      await expect(retry.first()).toBeVisible({ timeout: 15_000 });
      await retry.first().click();
    }
    await expect(page.getByTestId("space-command-result").first()).toContainText(/committed|reused|Already confirmed/i, {
      timeout: 30_000,
    });
    await expect(page.getByTestId("space-command-result").first()).not.toContainText(/conflict/i);

    const readSettled = () => page.evaluate(async () => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      const id = store.activeId();
      const row = (await store.envelopes()).find((entry: { id: string }) => entry.id === id);
      const data = await store.read(row);
      return {
        issuanceId: id,
        commands: data.commands as Array<{ id: string; issuanceId: string; kind: string; target: string; status: string }>,
      };
    });
    const verifyAcknowledgement = async () => {
      const settled = await readSettled();
      expect(settled.issuanceId).toBe(pending.issuanceId);
      const matching = settled.commands.filter((command) => command.kind === "KEY_TIME_ACTUAL" && command.target === targetId);
      expect(matching).toHaveLength(1);
      expect(matching[0]?.id).toBe(queued[0]!.id);
      expect(matching[0]?.issuanceId).toBe(pending.issuanceId);
      expect(["committed", "reused"]).toContain(matching[0]?.status);
    };
    await verifyAcknowledgement();

    if ((await sync.count()) > 0) {
      await sync.click();
    }
    await verifyAcknowledgement();
  } finally {
    await setNetworkOffline(context, false, page).catch(() => {});
    await context.close();
  }
});

test("supervisor board @ci-gate: Operations Board shows cycles, serverys, exceptions, navigation", async () => {
  const fx = loadFixtures();
  const { context, page } = await openPersistent("supervisor-board");
  try {
    await loginPassword(page, fx.supervisorEmail);
    await page.goto(fx.operationsBoardPath, { waitUntil: "domcontentloaded" });
    const board = page.getByTestId("supervisor-operations-board");
    await expect(board).toBeVisible({ timeout: 25_000 });

    await expect(board).toContainText(/Current operation/i);
    await expect(board).toContainText(/Assignment & Coverage/i);
    await expect(board).toContainText(/Needs Attention/i);

    // Presence and OA/coverage language — not schedule-derived Unassigned or Ready/Started chips.
    await expect(board).toContainText(/Scheduled|Assignment unavailable|Call-offs/i);
    await expect(board.getByText(/Unassigned:/)).toHaveCount(0);

    const locationsLink = page.getByTestId("supervisor-ops-view-locations");
    await expect(locationsLink).toBeVisible();
    await expect(locationsLink).toHaveAttribute("href", "/units");

    const exceptions = page.getByTestId("supervisor-operations-exception");
    const quiet = page.getByTestId("supervisor-ops-attention-quiet");
    const exceptionCount = await exceptions.count();
    const quietVisible = await quiet.count();
    expect(exceptionCount + quietVisible).toBeGreaterThan(0);
    if (exceptionCount > 0) {
      const exceptionText = (await exceptions.allInnerTexts()).join("\n");
      expect(
        /uncovered|at risk|overdue|late|needs review|unavailable|past due|call-off/i.test(
          exceptionText,
        ),
      ).toBeTruthy();
    }

    // Source navigation from an exception.
    const firstLink = exceptions.first().getByRole("link").first();
    await expect(firstLink).toBeVisible();
    const href = await firstLink.getAttribute("href");
    expect(href).toMatch(/\/staffing\/assignments|\/unit\/|\/admin\/departments/);
  } finally {
    await context.close();
  }
});

test("role denial @ci-gate: STAFF and FA without Dietary cannot open Supervisor Operations Board", async () => {
  const fx = loadFixtures();

  const { context: staffCtx, page: staffPage } = await openPersistent("deny-staff-board");
  try {
    await loginPassword(staffPage, fx.staffEmail);
    await staffPage.goto(fx.operationsBoardPath, { waitUntil: "domcontentloaded" });
    await expect(staffPage.getByTestId("supervisor-operations-board")).toHaveCount(0);
    await expect(staffPage).not.toHaveURL(/\/staffing\/operations/);
  } finally {
    await staffCtx.close();
  }

  const db = prisma();
  const { context: faCtx, page: faPage } = await openPersistent("deny-fa-board");
  try {
    const fa = await db.user.findUniqueOrThrow({
      where: { email: fx.faWithoutDietaryEmail },
      select: { id: true, facilityId: true, role: { select: { key: true } } },
    });
    expect(fa.role?.key).toBe("FACILITY_ADMINISTRATOR");
    expect(fa.facilityId).toBeTruthy();
    expect(fa.facilityId).not.toBe(fx.facilityId);
    if (fx.faWithoutFacilityId) expect(fa.facilityId).toBe(fx.faWithoutFacilityId);
    const dietaryOnFaFacility = await db.department.count({
      where: { facilityId: fa.facilityId!, key: "DIETARY", isActive: true },
    });
    expect(dietaryOnFaFacility).toBe(0);
    const grant = await db.userFacilityAccess.findFirst({
      where: { userId: fa.id, facilityId: fa.facilityId!, isActive: true },
    });
    expect(grant, "isolated FA grant").toBeTruthy();

    await loginPassword(faPage, fx.faWithoutDietaryEmail);
    await expect(faPage).not.toHaveURL(/\/login/);
    await faPage.goto(fx.operationsBoardPath, { waitUntil: "domcontentloaded" });
    await expect(faPage.getByTestId("supervisor-operations-board")).toHaveCount(0);
    await expect(faPage.getByText(/Scheduled:/i)).toHaveCount(0);
    await expect(faPage).not.toHaveURL(/\/login/);
  } finally {
    await db.$disconnect();
    await faCtx.close();
  }
});

test("publish draft @ci-gate: manager publishes draft Closeout via UI; retired label stays hidden", async () => {
  const fx = loadFixtures();
  const db = prisma();
  const { context, page } = await openPersistent("publish-draft");
  try {
    const draft = await db.departmentOperationalCycle.findFirstOrThrow({
      where: { departmentId: fx.departmentId, label: fx.draftCycleLabel },
    });
    expect(draft.status).toBe("DRAFT");
    const currentPublished = await db.departmentOperationalCycle.count({
      where: { departmentId: fx.departmentId, status: "PUBLISHED" },
    });
    expect(currentPublished).toBeGreaterThan(0);

    await loginPassword(page, fx.managerEmail);
    await page.goto(fx.builderCyclesPath, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Operating Rhythm" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: `Select ${fx.draftCycleLabel}` }).click();
    await expect(page.getByText(new RegExp(fx.draftCycleLabel, "i")).first()).toBeVisible();
    const publish = page.getByTestId("make-operating-rhythm-live");
    await expect(publish).toBeVisible();
    await expect(publish).toBeEnabled();
    await publish.scrollIntoViewIfNeeded();
    const publicationNotice = page.getByRole("status").filter({ hasText: /Scheduled|Published|effective|Saved/i });
    await publish.click();
    await expect(publicationNotice.first()).toBeVisible({ timeout: 10_000 });
    await expect
      .poll(async () => {
        const row = await db.departmentOperationalCycle.findFirst({
          where: { id: draft.id, departmentId: fx.departmentId, stableKey: draft.stableKey, status: "PUBLISHED" },
          select: { id: true },
        });
        return Boolean(row);
      }, { timeout: 20_000 })
      .toBeTruthy();
    await page.reload({ waitUntil: "domcontentloaded" });

    const published = await db.departmentOperationalCycle.findUniqueOrThrow({ where: { id: draft.id } });
    expect(published).toMatchObject({
      departmentId: fx.departmentId, stableKey: draft.stableKey, version: draft.version, status: "PUBLISHED",
    });
    expect(published.publishedAt).toBeTruthy();
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: fx.facilityTimezone || "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(published.publishedAt!);
    const part = (key: string) => Number(parts.find((row) => row.type === key)?.value);
    // Use calendar arithmetic on the local date, including across DST and month boundaries.
    const expectedDate = new Date(Date.UTC(part("year"), part("month") - 1, part("day") + 1));
    expect(published.effectiveFrom.toISOString().slice(0, 10)).toBe(expectedDate.toISOString().slice(0, 10));
    await expect(page.getByText(new RegExp(fx.draftCycleLabel, "i")).first()).toBeVisible();

    await loginPassword(page, fx.staffEmail);
    await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
    const flow = page.getByTestId("employee-job-flow");
    await expect(flow).toBeVisible({ timeout: 25_000 });
    await expect(flow).not.toContainText(new RegExp(fx.retiredCycleLabel, "i"));
    await expect(flow).not.toContainText(new RegExp(fx.draftCycleLabel, "i"));
  } finally {
    await db.$disconnect();
    await context.close();
  }
});

test("missing cycle config @ci-gate: retired published cycles produce safe Job Flow (scenario 16)", async () => {
  const fx = loadFixtures();
  const db = prisma();
  const { context, page } = await openPersistent("missing-cycle");
  const publishedBefore = await db.departmentOperationalCycle.findMany({
    where: { departmentId: fx.departmentId, status: "PUBLISHED" },
    select: { id: true, status: true, retiredAt: true, publishedAt: true },
  });
  try {
    await db.departmentOperationalCycle.updateMany({
      where: { id: { in: publishedBefore.map((row) => row.id) } },
      data: { status: "RETIRED", retiredAt: new Date() },
    });

    await loginPassword(page, fx.staffEmail);
    await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
    const flow = page.getByTestId("employee-job-flow");
    await expect(flow).toBeVisible({ timeout: 25_000 });
    // Safe NOT_CONFIGURED copy — never "Blocked" / "failed".
    await expect(flow).toContainText(/Operational cycles are not configured|No published operational cycles|No Operating Rhythm is available/i);
    const body = await flow.innerText();
    expect(body).not.toMatch(/\bfailed\b|\bblocked\b/i);
  } finally {
    const cleanupErrors: string[] = [];
    for (const row of publishedBefore) {
      try {
        await db.departmentOperationalCycle.update({
          where: { id: row.id },
          data: { status: row.status, retiredAt: row.retiredAt, publishedAt: row.publishedAt },
        });
      } catch (error) {
        cleanupErrors.push(`${row.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    await db.$disconnect();
    await context.close();
    if (cleanupErrors.length > 0) {
      throw new Error(`missing-cycle cleanup failed: ${cleanupErrors.join("; ")}`);
    }
  }
});

test("UTC parity @ci-gate: UTC and Facility-local browsers resolve the same Job Flow (scenario 17)", async () => {
  const fx = loadFixtures();
  const facilityTz = fx.facilityTimezone || "America/New_York";

  async function captureFlow(suffix: string, timezoneId: string) {
    const { context, page } = await openPersistent(suffix, { timezoneId });
    try {
      await loginPassword(page, fx.staffEmail);
      await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
      const flow = page.getByTestId("employee-job-flow");
      await expect(flow).toBeVisible({ timeout: 25_000 });
      await expect(page.getByTestId("space-offline-status")).toBeVisible({ timeout: 25_000 });
      await expect(page.getByTestId("space-offline-status")).not.toContainText(/Preparing offline controls/i);
      const liveNow = (await flow.locator(".employeeJobFlowNow span").first().innerText().catch(() => "")).trim();
      const text = (await flow.innerText())
        .replace(/Offline for this Space[\s\S]*?(?=Lunch Service|Report a problem)/, "")
        .replace(/\s+/g, " ")
        .trim();
      return liveNow ? text.replace(liveNow, "LIVE_NOW") : text;
    } finally {
      await context.close();
    }
  }

  const utcText = await captureFlow("tz-utc", "UTC");
  const localText = await captureFlow("tz-facility", facilityTz);
  expect(utcText.length).toBeGreaterThan(20);
  expect(localText).toBe(utcText);
});

test("pending offline sync @ci-gate: Supervisor Board shows Pending offline sync (scenario 26)", async () => {
  const fx = loadFixtures();
  const db = prisma();
  const { context, page } = await openPersistent("pending-offline");
  try {
    await db.offlineSyncReceipt.upsert({
      where: {
        facilityId_unitId_clientCommandId: {
          facilityId: fx.facilityId,
          unitId: fx.unitId,
          clientCommandId: "jf-ci-pending-retry",
        },
      },
      update: { resultCategory: "RETRY_REQUIRED", reasonCode: "MEAL_NOT_CONFIGURED" },
      create: {
        facilityId: fx.facilityId,
        unitId: fx.unitId,
        clientCommandId: "jf-ci-pending-retry",
        commandType: "RECORD_SERVERY_READY",
        resultCategory: "RETRY_REQUIRED",
        reasonCode: "MEAL_NOT_CONFIGURED",
        sessionVersion: 0,
        locallyRecordedAt: new Date(),
      },
    });

    await loginPassword(page, fx.supervisorEmail);
    await page.goto(fx.operationsBoardPath, { waitUntil: "domcontentloaded" });
    const board = page.getByTestId("supervisor-operations-board");
    await expect(board).toBeVisible({ timeout: 25_000 });

    const pending = page
      .getByTestId("supervisor-ops-sync-row")
      .filter({ hasText: /Pending offline sync/i });
    await expect(pending.first()).toBeVisible({ timeout: 15_000 });
    const link = pending.first().getByRole("link").first();
    await expect(link).toHaveAttribute("href", `/unit/${fx.unitId}`);
  } finally {
    await db.$disconnect();
    await context.close();
  }
});

test("offline conflict @ci-gate: Supervisor Board shows conflict with Unit source nav (scenario 27)", async () => {
  const fx = loadFixtures();
  const db = prisma();
  const { context, page } = await openPersistent("offline-conflict");
  try {
    await db.offlineConflict.upsert({
      where: {
        facilityId_unitId_clientCommandId: {
          facilityId: fx.facilityId,
          unitId: fx.unitId,
          clientCommandId: "jf-ci-pending-conflict",
        },
      },
      update: { resolution: "PENDING", conflictCategory: "DUPLICATE_DIFFERENT_COMMAND" },
      create: {
        facilityId: fx.facilityId,
        unitId: fx.unitId,
        clientCommandId: "jf-ci-pending-conflict",
        conflictCategory: "DUPLICATE_DIFFERENT_COMMAND",
        commandPayload: { clientCommandId: "jf-ci-pending-conflict" },
        authoritativeState: {},
        reasonCode: "AUTHORITATIVE_READY_EXISTS",
        resolution: "PENDING",
      },
    });

    await loginPassword(page, fx.supervisorEmail);
    await page.goto(fx.operationsBoardPath, { waitUntil: "domcontentloaded" });
    const board = page.getByTestId("supervisor-operations-board");
    await expect(board).toBeVisible({ timeout: 25_000 });

    const conflict = page
      .getByTestId("supervisor-ops-sync-row")
      .filter({ hasText: /Conflict review required/i });
    await expect(conflict.first()).toBeVisible({ timeout: 15_000 });
    const link = conflict.first().getByRole("link", { name: /Resolve offline conflict/i });
    await expect(link).toHaveAttribute("href", `/unit/${fx.unitId}`);
  } finally {
    await db.$disconnect();
    await context.close();
  }
});

test("user change @ci-gate: sign-out clears Job Flow context for next user (scenario 32)", async () => {
  const fx = loadFixtures();
  const { context, page } = await openPersistent("user-change");
  try {
    // User A: bind + bundle → offline Job Flow context present.
    await loginPassword(page, fx.faWithDietaryEmail);
    await bindDevice(page, fx.assignedUnitId);
    await loginPassword(page, fx.staffEmail);
    await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("employee-job-flow")).toBeVisible({ timeout: 25_000 });
    await page.getByTestId("space-offline-prepare").click();
    await expect(page.getByTestId("space-offline-status")).toContainText(/Prepared on this tablet/i, { timeout: 30_000 });

    await page.reload({ waitUntil: "domcontentloaded" });
    const strip = page.getByTestId("canonical-space-offline");
    await expect(strip).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("employee-job-flow")).toContainText(/Server/i);
    const aContext = await page.evaluate(async () => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      return { activeId: store.activeId(), envelopes: (await store.envelopes()).length };
    });
    expect(aContext.activeId).toBeTruthy();
    expect(aContext.envelopes).toBeGreaterThan(0);

    // Sign-out clears offline via clearForSignOut — A's context must be gone.
    await signOut(page);
    const afterSignOut = await page.evaluate(async () => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      return store.activeId();
    });
    expect(afterSignOut).toBeFalsy();
    await expect(page.getByTestId("canonical-space-offline")).toHaveCount(0);

    // User B: login + bundle — must not inherit A's duty.
    await loginPassword(page, fx.staffNoAssignEmail);
    await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });

    await expect(page.getByTestId("employee-job-flow")).toContainText(/No confirmed assignment/i);
  } finally {
    await context.close();
  }
});

test("unit rebind @ci-gate: rebind updates Job Flow context; prior commands keep Unit A (scenario 33)", async () => {
  const fx = loadFixtures();
  expect(fx.secondaryUnitId, "secondary unit for rebind").toBeTruthy();

  const db = prisma();
  const { context, page } = await openPersistent("unit-rebind");
  try {
    await db.operationalCycleKeyPointActual.deleteMany({
      where: { spaceId: fx.assignedSpaceId },
    });
    await db.operationalCycleKeyTimeDayExpectation.updateMany({
      where: { spaceId: fx.assignedSpaceId },
      data: { actualDueLocal: null, completedAt: null, completedByUserId: null },
    });
    await loginPassword(page, fx.faWithDietaryEmail);
    await bindDevice(page, fx.assignedUnitId);
    await loginPassword(page, fx.staffEmail);
    await page.goto(`${fx.unitWorkspacePath}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("canonical-space-offline")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("space-offline-prepare").click();
    await expect(page.getByTestId("space-offline-status")).toContainText(/Prepared on this tablet/i, { timeout: 30_000 });
    const before = await page.evaluate(async () => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      const id = store.activeId();
      const row = (await store.envelopes()).find((entry: { id: string }) => entry.id === id);
      const data = await store.read(row);
      return {
        issuanceId: id,
        unitId: data.bundle?.scope?.unitId ?? null,
        spaceId: data.bundle?.scope?.spaceId ?? null,
      };
    });
    expect(before.issuanceId).toBeTruthy();
    expect(before.unitId).toBe(fx.assignedUnitId);
    expect(before.spaceId).toBe(fx.assignedSpaceId);

    const actual = page.locator('[data-testid="space-key-time-actual"][data-expectation-id]').first();
    await expect(actual).toBeVisible({ timeout: 20_000 });
    const targetId = await actual.getAttribute("data-expectation-id");
    expect(targetId).toBeTruthy();
    await setNetworkOffline(context, true, page);
    await actual.click();
    const queued = await page.evaluate(async () => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      const id = store.activeId();
      const row = (await store.envelopes()).find((entry: { id: string }) => entry.id === id);
      const data = await store.read(row);
      return {
        issuanceId: id,
        commands: data.commands as Array<{ id: string; kind: string; status: string; target: string; issuanceId: string }>,
      };
    });
    const unitACommand = queued.commands.find((command) => command.kind === "KEY_TIME_ACTUAL" && command.target === targetId);
    expect(unitACommand?.id).toBeTruthy();
    expect(unitACommand?.issuanceId).toBe(before.issuanceId);
    expect(unitACommand?.status).toBe("pending");
    await setNetworkOffline(context, false, page);

    // FA rebinds the tablet. Staff is assigned to Unit B so that Space can hold its own bundle.
    expect(fx.secondarySpaceId, "secondary space for Unit B bundle").toBeTruthy();
    await db.operationalAssignment.update({
      where: { id: fx.staffAssignmentId },
      data: { unitId: fx.secondaryUnitId },
    });
    await db.operationalAssignmentLocation.deleteMany({ where: { assignmentId: fx.staffAssignmentId } });
    await db.operationalAssignmentLocation.create({
      data: {
        assignmentId: fx.staffAssignmentId,
        unitSpaceId: fx.secondarySpaceId!,
        unitId: fx.secondaryUnitId,
        labelSnapshot: fx.secondaryUnitName,
        sortOrder: 0,
      },
    });
    await loginPassword(page, fx.faWithDietaryEmail);
    await bindDevice(page, fx.secondaryUnitId!);
    await loginPassword(page, fx.staffEmail);
    await page.goto(`/unit/${fx.secondaryUnitId}?space=${fx.secondarySpaceId}`, { waitUntil: "domcontentloaded" });
    const cookies = await context.cookies();
    expect(cookies.find((cookie) => cookie.name === "ltc_device_unit")?.value).toBe(fx.secondaryUnitId);
    await expect(page.getByTestId("canonical-space-offline")).toBeVisible({ timeout: 30_000 });
    const prepareB = page.getByTestId("space-offline-prepare");
    await expect(prepareB).toBeVisible({ timeout: 30_000 });
    await prepareB.click();
    await expect(page.getByTestId("space-offline-status")).toContainText(/Prepared on this tablet/i, { timeout: 30_000 });
    const after = await page.evaluate(async (prior) => {
      const store = await import(/* webpackIgnore: true */ String("/space-offline-store.js"));
      const rows = await store.envelopes();
      const activeId = store.activeId();
      const activeRow = rows.find((row: { id: string }) => row.id === activeId);
      if (!activeRow) throw new Error("Missing active Unit B issuance");
      const { bundle } = await store.read(activeRow);
      if (!bundle) throw new Error("Unit B must have a readable operational bundle");
      const commandIds = (row: { commands: Array<{ id: string }> }) => row.commands.map((command) => command.id);
      const priorRow = rows.find((row: { id: string }) => row.id === prior.issuanceId);
      // The old issuance may be locked. Use only its retained scope and command identifiers.
      return {
        activeId,
        active: {
          issuanceId: bundle.issuanceId,
          unitId: bundle.scope.unitId,
          spaceId: bundle.scope.spaceId,
          commandIds: commandIds(activeRow),
        },
        unitA: priorRow ? {
          unitId: priorRow.meta.scope.unitId,
          spaceId: priorRow.meta.scope.spaceId,
          commandIds: commandIds(priorRow),
        } : null,
      };
    }, { issuanceId: before.issuanceId });
    expect(after.activeId).toBeTruthy();
    expect(after.activeId).not.toBe(before.issuanceId);
    expect(after.active.issuanceId).toBe(after.activeId);
    expect(after.active.unitId).toBe(fx.secondaryUnitId);
    expect(after.active.spaceId).toBe(fx.secondarySpaceId);
    expect(after.unitA, "Unit A issuance remains stored").toBeTruthy();
    expect(after.unitA?.unitId).toBe(fx.assignedUnitId);
    expect(after.unitA?.spaceId).toBe(fx.assignedSpaceId);
    expect(after.unitA?.commandIds).toContain(unitACommand!.id);
    expect(after.active.commandIds).not.toContain(unitACommand!.id);
  } finally {
    await db.operationalAssignment
      .update({
        where: { id: fx.staffAssignmentId },
        data: { unitId: fx.assignedUnitId, roleLabel: "Server" },
      })
      .catch(() => {});
    await db.operationalAssignmentLocation.deleteMany({ where: { assignmentId: fx.staffAssignmentId } }).catch(() => {});
    await db.operationalAssignmentLocation
      .create({
        data: {
          assignmentId: fx.staffAssignmentId,
          unitSpaceId: fx.assignedSpaceId,
          unitId: fx.assignedUnitId,
          labelSnapshot: fx.assignedSpaceName,
          sortOrder: 0,
        },
      })
      .catch(() => {});
    await setNetworkOffline(context, false, page).catch(() => {});
    await db.$disconnect();
    await context.close();
  }
});
