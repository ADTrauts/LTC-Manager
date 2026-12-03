import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { assertDisposableDatabaseUrl } from "../../src/lib/verify/database-target";
import { calendarPreviewOperationalState, createCalendarPreviewFixture } from "../fixtures/calendar-preview";

function localPreviewDatabase(baseURL: string | undefined) {
  const datasourceUrl = process.env.VERIFY_DATABASE_URL;
  assertDisposableDatabaseUrl(datasourceUrl);
  if (!baseURL || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(baseURL).hostname)) {
    throw new Error("The synthetic Calendar browser exercise requires a local app.");
  }
  return new PrismaClient({ datasourceUrl });
}

function parameterContainsMarker(value: string, marker: string) {
  if (value.includes(marker)) return true;
  try {
    return decodeURIComponent(value.replace(/\+/g, " ")).includes(marker);
  } catch {
    return false;
  }
}

test("calendar preview @ci-gate: an authorized manager compares two published Cycles without changing operations", async ({ page, baseURL }) => {
  const db = localPreviewDatabase(baseURL);
  try {
    const fx = await createCalendarPreviewFixture(db);
    const { facilityId, departmentId, session } = fx;
    await db.operationalAssignmentPlan.create({ data: {
      facilityId, departmentId, serviceDate: fx.date, status: "CONFIRMED", confirmedByUserId: session.uid, confirmedAt: fx.now,
    } });
    const login = await page.request.post("/api/auth/login", { data: { email: session.email, password: fx.password } });
    expect(login.status()).toBe(200);
    await page.goto(`/build/departments/${departmentId}`);
    const entry = page.getByRole("link", { name: "Calendar preview", exact: true });
    await expect(entry).toBeVisible();
    const before = await calendarPreviewOperationalState(db, fx);
    const methods: string[] = [];
    const privateMarker = randomUUID();
    const reason = "Shorter retail service " + privateMarker;
    let reasonSent = false;
    page.on("request", request => {
      const target = new URL(request.url());
      if (target.pathname.endsWith("/calendar-preview")) methods.push(request.method());
      const wireFields = [target.pathname, target.search, request.postData() ?? "", request.headers().referer ?? ""];
      if (wireFields.some(field => parameterContainsMarker(field, privateMarker))) reasonSent = true;
    });
    await entry.click();
    await expect(page.getByRole("heading", { name: "Calendar preview", exact: true })).toBeVisible();
    await page.getByLabel("Facility date", { exact: true }).fill(fx.dateKey);
    await page.getByRole("button", { name: "View date" }).click();
    await expect(page.getByRole("heading", { name: "Ordinary operation" })).toBeVisible();
    await page.getByRole("button", { name: /Choose Facility observance/ }).click();
    const retail = page.getByRole("article").filter({ has: page.getByRole("heading", { name: /Retail counter/ }) });
    const resident = page.getByRole("article").filter({ has: page.getByRole("heading", { name: /Resident meals/ }) });
    await retail.getByLabel("Ordinary Cycle to replace").selectOption(fx.ordinary.id);
    await retail.getByLabel("Alternative Cycle", { exact: true }).selectOption(fx.alternate.id);
    const reasonField = retail.getByLabel("Reason for this comparison");
    const compare = retail.getByRole("button", { name: "Compare at Retail counter" });
    await reasonField.fill("   ");
    await compare.click();
    expect(await reasonField.evaluate((element: HTMLInputElement) => element.validity.customError)).toBe(true);
    expect(new URL(page.url()).searchParams.has("basis")).toBe(false);
    await reasonField.fill(reason);
    await expect(reasonField).toHaveValue(reason);
    await compare.click();
    const result = page.getByRole("region", { name: "Comparison result" });
    await expect(result).toContainText(reason);
    await expect(retail).toContainText("11:00 AM–1:00 PM");
    await expect(retail).toContainText("1 fewer");
    await expect(resident).toContainText("Meal service · 2 required");
    await expect(resident.getByRole("heading", { name: "Alternative for this place" })).toHaveCount(0);
    const continuity = page.getByRole("region", { name: "Continuing obligations" });
    await expect(continuity).toContainText("Staffing board");
    await expect(continuity).toContainText("Established");
    await expect(continuity).toContainText("Preventive maintenance");
    const priorText = await result.innerText();
    const pinnedUrl = new URL(page.url());
    expect(pinnedUrl.searchParams.get("revision")).toBe("1");
    expect(pinnedUrl.searchParams.get("basis")).toBeTruthy();
    expect(pinnedUrl.searchParams.has("reason")).toBe(false);
    expect(new URLSearchParams(pinnedUrl.hash.slice(1)).get("reason")).toBe(reason);
    await page.reload();
    await expect(result).toContainText(reason);
    await expect(result).toHaveText(priorText, { useInnerText: true });
    await compare.click();
    await expect(result).toHaveText(priorText, { useInnerText: true });
    expect(page.url()).toBe(pinnedUrl.href);
    pinnedUrl.searchParams.set("revision", "99");
    await page.goto(pinnedUrl.href);
    await expect(result.getByRole("heading", { name: "Conflict requires review" })).toBeVisible();
    await expect(result).toContainText("published observance or its revision is unavailable");
    expect(methods.length).toBeGreaterThanOrEqual(6);
    expect(new Set(methods)).toEqual(new Set(["GET"]));
    expect(reasonSent).toBe(false);
    expect(await calendarPreviewOperationalState(db, fx)).toEqual(before);
  } finally {
    await db.$disconnect();
  }
});

test("calendar preview @ci-gate: the partner module observes current operator scope on entry and reload", async ({ page, baseURL }) => {
  test.skip(process.env.CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED !== "true", "Requires enabled contracted Department authority.");
  const db = localPreviewDatabase(baseURL);
  try {
    const fx = await createCalendarPreviewFixture(db);
    const { facilityId, departmentId, session } = fx;
    const startsAt = new Date(fx.now.getTime() - 30 * 86_400_000);
    const vendor = await db.organization.create({ data: { name: "Dining partner " + randomUUID() } });
    const operator = await db.departmentOperatorRelationship.create({ data: {
      departmentId, organizationId: vendor.id, effectiveFrom: startsAt,
    } });
    // Only these two Cycles belong to the contracting partner.
    await db.departmentOperationalCycle.updateMany({ where: {
      facilityId, departmentId, id: { in: [fx.ordinary.id, fx.alternate.id] },
    }, data: { operatorPeriodId: operator.id } });
    await db.userOrganizationMembership.create({ data: {
      userId: session.uid, organizationId: vendor.id, rolePeriods: { create: { role: "ORG_MEMBER", startsAt } },
    } });
    const partnership = await db.facilityPartnerOrganization.create({ data: {
      facilityId, organizationId: vendor.id, accessPeriods: { create: { startsAt } },
      roleCeilingPeriods: { create: { maxPartnerRole: "PARTNER_MANAGER", startsAt } },
      departmentScopes: { create: { departmentId, startsAt } },
      partnerUserAccesses: { create: { userId: session.uid, rolePeriods: { create: {
        partnerRole: "PARTNER_MANAGER", startsAt, createdByAuthorityKind: "facility_admin",
      } } } },
    } });
    const login = await page.request.post("/api/auth/login", { data: { email: session.email, password: fx.password } });
    expect(login.status()).toBe(200);
    await page.goto("/access");
    const openPartner = page.locator("form").filter({ has: page.locator(`input[value="facility_partner:${partnership.id}"]`) });
    await openPartner.getByRole("button").click();
    await expect(page).toHaveURL(/\/partner\/?$/);
    await page.getByRole("link", { name: "Department", exact: true }).filter({ visible: true }).click();
    await page.getByRole("link", { name: "Calendar preview", exact: true }).click();
    await expect(page).toHaveURL(/\/partner\/calendar-preview$/);
    await page.getByLabel("Facility date", { exact: true }).fill(fx.dateKey);
    await page.getByRole("button", { name: "View date" }).click();
    await expect(page.getByRole("button", { name: /Choose Facility observance/ })).toBeVisible();
    await expect(page.getByText(/Retail lunch · 10:00 AM/)).toBeVisible();
    await expect(page.getByText(/Resident lunch/)).toHaveCount(0);
    await db.facilityPartnerRoleCeilingPeriod.updateMany({ where: {
      facilityPartnerOrganizationId: partnership.id,
    }, data: { maxPartnerRole: "PARTNER_OPERATOR" } });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Calendar preview", exact: true })).toHaveCount(0);
    await expect(page.getByText(/Retail lunch/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Choose Facility observance/ })).toHaveCount(0);
  } finally {
    await db.$disconnect();
  }
});
