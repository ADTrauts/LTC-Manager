import assert from "node:assert/strict";
import test from "node:test";

import { APP_ROLES, type AppRole } from "@/lib/access";
import { resolveProductAreaLabel, resolveProductModeForPath } from "@/lib/product-mode";
import { authorizeRoute, roleMayAccessRoute } from "@/lib/route-registry/authorize";
import { platformNavItemsForRole } from "@/lib/route-registry/navigation";
import { PLATFORM_ROUTES } from "@/lib/route-registry/platform-routes";

const FLAGS = { };

function hrefsFor(role: AppRole, flags = FLAGS): string[] {
  return platformNavItemsForRole(role, flags).map((item) => item.href);
}

test("navigation — every offered link is a route the role may actually reach", () => {
  for (const role of APP_ROLES) {
    for (const item of platformNavItemsForRole(role, FLAGS)) {
      assert.equal(
        roleMayAccessRoute(item.href, role, FLAGS),
        true,
        `${role} was offered ${item.href} without access`,
      );
    }
  }
});

test("navigation — no role is offered a link outside its policy", () => {
  assert.equal(hrefsFor("STAFF").includes("/admin"), false);
  assert.equal(hrefsFor("STAFF").includes("/employees"), false);
  assert.equal(hrefsFor("STAFF").includes("/workspace"), false);
  assert.equal(hrefsFor("SUPERVISOR").includes("/admin"), false);
  assert.equal(hrefsFor("SUPERVISOR").includes("/employees"), false);
  assert.equal(hrefsFor("MANAGER").includes("/admin"), false);
  assert.equal(hrefsFor("GM").includes("/admin"), false);
  assert.equal(hrefsFor("FACILITY_ADMINISTRATOR").includes("/admin"), true);
});

test("navigation — Today's Work is not in the bar", () => {
  for (const role of APP_ROLES) {
    assert.equal(hrefsFor(role, { }).includes("/today"), false, role);
    assert.equal(hrefsFor(role).includes("/today"), false, role);
  }
  assert.equal(hrefsFor("SUPERVISOR").includes("/dashboard"), true);
});

test("navigation — the Run overview opens the Dashboard", () => {
  const items = platformNavItemsForRole("MANAGER", { });
  const dashboard = items.find((item) => item.label === "Dashboard");
  assert.equal(dashboard?.href, "/dashboard");
  assert.equal(dashboard?.zone, "WORKSPACE");
});

test("Run Calendar requires explicit visibility and the manager role floor", () => {
  for (const role of APP_ROLES) {
    const allowed = ["MANAGER", "GM", "FACILITY_ADMINISTRATOR"].includes(role);
    assert.equal(hrefsFor(role).includes("/calendar"), false);
    assert.equal(hrefsFor(role, { runCalendarVisible: false }).includes("/calendar"), false);
    assert.equal(hrefsFor(role, { runCalendarVisible: true }).includes("/calendar"), allowed);
    assert.equal(roleMayAccessRoute("/calendar", role, FLAGS), allowed);
  }
  const nav = platformNavItemsForRole("MANAGER", { runCalendarVisible: true });
  assert.deepEqual(nav.slice(0, 3).map((item) => item.href), ["/dashboard", "/calendar", "/units"]);
  assert.equal(nav[1]?.label, "Calendar");
  assert.equal(nav[1]?.zone, "WORKSPACE");
  assert.equal(resolveProductModeForPath("/calendar?view=Day"), "RUN");
  assert.equal(resolveProductAreaLabel("/calendar"), "Calendar");
  assert.equal(resolveProductModeForPath("/build/departments/dietary/calendar"), "BUILD");
});

test("Calendar uses an exact facility route and still requires a downstream check", () => {
  const registered = PLATFORM_ROUTES.find((route) => route.pattern === "/calendar");
  assert.equal(registered?.requiresDownstreamAuthorization, true);
  const anonymous = { pathname: "/calendar", role: null, featureFlags: FLAGS };
  assert.equal(authorizeRoute(anonymous).outcome, "REQUIRE_AUTHENTICATION");
  assert.notEqual(authorizeRoute({ ...anonymous, sessionScope: "partner" }).outcome, "ALLOW");
  assert.equal(authorizeRoute({ ...anonymous, pathname: "/calendar/other", role: "MANAGER" }).outcome, "NOT_FOUND");
});

test("navigation — items are ordered by the registry order", () => {
  const items = platformNavItemsForRole("FACILITY_ADMINISTRATOR", FLAGS);
  const orders = items.map(
    (item) => PLATFORM_ROUTES.find((route) => route.pattern === item.href)?.nav?.order ?? -1,
  );
  assert.deepEqual([...orders].sort((a, b) => a - b), orders);
  assert.equal(items[0]?.href, "/dashboard");
  assert.equal(items.at(-1)?.href, "/admin");
});

test("navigation — labels come from the registry, not from database rows", () => {
  const byHref = new Map(
    platformNavItemsForRole("FACILITY_ADMINISTRATOR", FLAGS).map((item) => [item.href, item.label]),
  );
  assert.equal(byHref.get("/dashboard"), "Dashboard");
  assert.equal(byHref.get("/units"), "Locations");
  assert.equal(byHref.get("/reports"), "Audit / Reports");
  assert.equal(byHref.get("/admin"), "Admin");
  assert.equal(byHref.has("/today"), false);
  // Phase 13 product-mode surfaces.
  assert.equal(byHref.get("/staffing"), "Schedule");
  assert.equal(byHref.get("/employees"), "Employee Builder");
  assert.equal(byHref.get("/build/departments"), "Department Builder");
  assert.equal(byHref.get("/admin/facility/builder"), "Facility Builder");
  assert.equal(byHref.has("/build/knowledge"), false);
});

test("navigation — deferred Procedures stays hidden while its administrator URL remains reachable", () => {
  assert.equal(hrefsFor("FACILITY_ADMINISTRATOR").includes("/build/knowledge"), false);
  assert.equal(roleMayAccessRoute("/admin/knowledge", "FACILITY_ADMINISTRATOR", FLAGS), true);
  assert.equal(authorizeRoute({ pathname: "/build/knowledge", role: "FACILITY_ADMINISTRATOR", sessionScope: "facility", authKind: "user", featureFlags: FLAGS }).outcome, "NOT_FOUND");
});

test("navigation — absence from navigation does not deny access", () => {
  // /dashboard, /account, /help and the dynamic detail routes are intentionally hidden.
  // Facility RoleKey reachability still applies to AUTHENTICATED surfaces. /account is USER_SESSION.
  for (const path of ["/dashboard", "/help"]) {
    assert.equal(hrefsFor("STAFF").includes(path), false, `${path} should be hidden`);
    assert.equal(roleMayAccessRoute(path, "STAFF", FLAGS), true, `${path} should stay reachable`);
  }
  assert.equal(hrefsFor("STAFF").includes("/account"), false);
  assert.equal(
    authorizeRoute({
      pathname: "/account",
      role: "STAFF",
      sessionScope: "facility",
      authKind: "user",
      featureFlags: FLAGS,
    }).outcome,
    "ALLOW",
  );
  // The Run overview is offered as the Dashboard.
  assert.equal(hrefsFor("SUPERVISOR").includes("/dashboard"), true);
  assert.equal(roleMayAccessRoute("/dashboard", "SUPERVISOR", FLAGS), true);
});

test("navigation — Asset Builder is offered to SUPERVISOR+ but withheld from STAFF", () => {
  // Restored BUILD Asset Builder: reachable for the SUPERVISOR floor, never granted to frontline.
  assert.equal(hrefsFor("SUPERVISOR").includes("/assets/builder"), true);
  assert.equal(hrefsFor("MANAGER").includes("/assets/builder"), true);
  assert.equal(hrefsFor("FACILITY_ADMINISTRATOR").includes("/assets/builder"), true);
  assert.equal(hrefsFor("STAFF").includes("/assets/builder"), false);
  assert.equal(roleMayAccessRoute("/assets/builder", "STAFF", FLAGS), false);
  assert.equal(roleMayAccessRoute("/assets/builder", "SUPERVISOR", FLAGS), true);
});

test("navigation — Asset Builder label comes from the registry", () => {
  const byHref = new Map(
    platformNavItemsForRole("FACILITY_ADMINISTRATOR", FLAGS).map((item) => [item.href, item.label]),
  );
  assert.equal(byHref.get("/assets/builder"), "Asset Builder");
});

test("navigation — Phase 13 RUN Employees surface is offered to supervisors", () => {
  // /staffing became the canonical RUN Employees surface (today's workforce operations).
  assert.equal(hrefsFor("SUPERVISOR").includes("/staffing"), true);
  assert.equal(roleMayAccessRoute("/staffing", "SUPERVISOR", FLAGS), true);
});

test("navigation — Today's Work stays out of the bar for every role", () => {
  for (const role of APP_ROLES) {
    assert.equal(hrefsFor(role, {}).includes("/today"), false, role);
  }
});

test("navigation — redirect-only and internal routes never appear", () => {
  for (const role of APP_ROLES) {
    const hrefs = hrefsFor(role);
    assert.equal(hrefs.includes("/settings"), false, role);
    assert.equal(
      hrefs.some((href) => href.startsWith("/_next") || href.endsWith(".svg")),
      false,
      role,
    );
  }
});

test("navigation — /evs is absent for every role", () => {
  for (const role of APP_ROLES) {
    assert.equal(
      hrefsFor(role).some((href) => href.startsWith("/evs")),
      false,
      role,
    );
  }
});

test("navigation — role-specialized surfaces stay distinct", () => {
  const supervisor = hrefsFor("SUPERVISOR");
  assert.equal(supervisor.includes("/dashboard"), true);
  assert.equal(supervisor.includes("/today"), false);
  assert.equal(supervisor.includes("/units"), true);
  assert.equal(hrefsFor("STAFF").includes("/logs"), true);
});

test("navigation — the projection reads no database", () => {
  const source = platformNavItemsForRole.toString();
  assert.doesNotMatch(source, /prisma/i);
  assert.doesNotMatch(source, /await/);
});
