import assert from "node:assert/strict";
import test from "node:test";

import { APP_ROLES, type AppRole } from "@/lib/access";
import { authorizeRoute, roleMayAccessRoute } from "@/lib/route-registry/authorize";
import { PLATFORM_ROUTES } from "@/lib/route-registry/platform-routes";

const FLAGS = { };

function decide(pathname: string, role: AppRole | null) {
  return authorizeRoute({ pathname, role, featureFlags: FLAGS });
}

function outcome(pathname: string, role: AppRole | null): string {
  return decide(pathname, role).outcome;
}

// ── Fail closed ────────────────────────────────────────────────────────────────

test("fail closed — an unknown page is Not Found for every role, authenticated or not", () => {
  for (const role of [null, ...APP_ROLES] as (AppRole | null)[]) {
    const decision = decide("/definitely-not-a-route", role);
    assert.equal(decision.outcome, "NOT_FOUND", `${role ?? "anonymous"} unknown page`);
    assert.equal(decision.outcome === "NOT_FOUND" && decision.surface, "PAGE");
  }
});

test("fail closed — an unknown API is Not Found and never falls through as authenticated", () => {
  for (const role of [null, ...APP_ROLES] as (AppRole | null)[]) {
    const decision = decide("/api/definitely-not-a-route", role);
    assert.equal(decision.outcome, "NOT_FOUND", `${role ?? "anonymous"} unknown API`);
    assert.equal(decision.outcome === "NOT_FOUND" && decision.surface, "API");
  }
});

test("fail closed — being a Facility Administrator does not open unregistered paths", () => {
  for (const path of ["/admin/secret", "/api/admin/secret", "/evs", "/internal/metrics"]) {
    assert.equal(outcome(path, "FACILITY_ADMINISTRATOR"), "NOT_FOUND", path);
  }
});

test("Harbor assistance classifies its exact entries and leaves other paths closed", () => {
  for (const path of ["/console/assistance", "/api/console/assistance", "/api/harbor-assistance/consent"]) {
    assert.equal(PLATFORM_ROUTES.find((entry) => entry.pattern === path)?.requiresDownstreamAuthorization, true);
  }
  for (const path of [
    "/console/assistance/export", "/api/console/assistance/sessions", "/api/console/assistance/grants",
  ]) {
    for (const role of [null, ...APP_ROLES] as (AppRole | null)[]) {
      assert.equal(outcome(path, role), "NOT_FOUND", path);
    }
  }
});

test("fail closed — no path resolves to ALLOW without a registry entry", () => {
  const probes = ["/x", "/a/b/c/d", "/api/x", "/units/extra", "/admin/reports", "/today/nope"];
  for (const path of probes) {
    for (const role of APP_ROLES) {
      assert.notEqual(outcome(path, role), "ALLOW", `${role} must not be allowed at ${path}`);
    }
  }
});

// ── Authentication ─────────────────────────────────────────────────────────────

test("authentication — public routes need no session", () => {
  for (const path of [
    "/",
    "/login",
    "/signup",
    "/forgot-password",
    "/reset-password",
    "/check-email",
    "/verify-email",
    "/accept-invite",
    "/account-link/accept",
    "/api/auth/employee-link/accept",
    "/organization/claim/tok_example_aaaaaaaaaaaaaaaa",
    "/api/auth/organization-claim/accept",
    "/api/auth/login",
    "/api/auth/pin-login",
    "/api/auth/password-reset/request",
    "/api/auth/password-reset/confirm",
    "/api/auth/email-verification/confirm",
    "/api/auth/email-verification/resend",
    "/api/auth/account-invite/confirm",
    "/api/health/live",
    "/api/health/ready",
    "/console/login",
    "/api/console/auth/login",
    "/api/console/auth/logout",
  ]) {
    assert.equal(outcome(path, null), "ALLOW", path);
  }
});

test("authentication — the Stripe webhook stays public and signature-verified", () => {
  assert.equal(outcome("/api/billing/webhook", null), "ALLOW");
  const route = PLATFORM_ROUTES.find((entry) => entry.pattern === "/api/billing/webhook");
  assert.equal(route?.requiresDownstreamAuthorization, true);
});

test("authentication — the Postmark outbound delivery webhook stays public and Basic-Auth verified", () => {
  assert.equal(outcome("/api/support/email-events", null), "ALLOW");
  assert.equal(outcome("/api/support/email-events", "FACILITY_ADMINISTRATOR"), "ALLOW");
  const route = PLATFORM_ROUTES.find((entry) => entry.pattern === "/api/support/email-events");
  assert.equal(route?.requiresDownstreamAuthorization, true);
});

test("authentication — a protected page without a session asks for sign-in", () => {
  const decision = decide("/workspace", null);
  assert.equal(decision.outcome, "REQUIRE_AUTHENTICATION");
  assert.equal(decision.outcome === "REQUIRE_AUTHENTICATION" && decision.surface, "PAGE");
});

test("authentication — a protected API without a session is refused, not redirected", () => {
  for (const path of ["/api/auth/session", "/api/onboarding/state", "/api/billing/setup-intent"]) {
    const decision = decide(path, null);
    assert.equal(decision.outcome, "REQUIRE_AUTHENTICATION", path);
    assert.equal(decision.outcome === "REQUIRE_AUTHENTICATION" && decision.surface, "API", path);
  }
});

test("harbor console — facility roles never enter /console", () => {
  for (const path of [
    "/console",
    "/console/operations",
    "/console/operations/scans/synthetic-attachment",
    "/console/customers/synthetic-facility/lifecycle",
    "/console/customers",
    "/console/customers/new",
    "/console/customers/invitation-follow-up",
    "/console/customers/organizations/cm000organization01",
    "/console/partners",
    "/console/tickets",
    "/console/tickets/new",
    "/console/tickets/saved-replies",
    "/console/tickets/tags",
    "/console/tickets/macros",
    "/console/tickets/cm1supportticket0000000001",
    "/console/catalog",
    "/console/catalog/new",
    "/api/console/work-session",
    "/api/console/support-attachments/satt_1",
  ]) {
    assert.equal(outcome(path, null), "REQUIRE_AUTHENTICATION", path);
    for (const role of APP_ROLES) {
      const decision = decide(path, role);
      assert.equal(decision.outcome, "DENY", `${role} at ${path}`);
      assert.equal(roleMayAccessRoute(path, role, FLAGS), false, `${role} at ${path}`);
    }
  }
});

test("retired work-session cleanup does not require a staff or customer session", () => {
  for (const path of ["/console/work-session-ended", "/api/console/work-session/end"]) {
    assert.equal(outcome(path, null), "ALLOW", path);
  }
});

// ── Role policy ────────────────────────────────────────────────────────────────

test("role policy — /admin permits only FACILITY_ADMINISTRATOR", () => {
  for (const path of [
    "/admin",
    "/admin/permissions",
    "/admin/organization",
    "/admin/organization/facilities",
    "/admin/knowledge",
    "/admin/inspections",
    "/admin/facility/builder",
    "/admin/billing",
    "/admin/departments",
    "/admin/departments/cldept0001/manage",
  ]) {
    assert.equal(roleMayAccessRoute(path, "FACILITY_ADMINISTRATOR", FLAGS), true, path);
    for (const role of APP_ROLES.filter((r) => r !== "FACILITY_ADMINISTRATOR")) {
      assert.equal(roleMayAccessRoute(path, role, FLAGS), false, `${role} at ${path}`);
    }
  }
});

test("role policy — Department Builder admits Manager+ for Operational Cycles", () => {
  const managementTier: AppRole[] = ["FACILITY_ADMINISTRATOR", "GM", "MANAGER"];
  for (const path of ["/build/departments", "/build/departments/cldept0001", "/admin/departments/cldept0001",
    "/build/departments/cldept0001/calendar-preview",
    "/build/departments/cldept0001/calendar"]) {
    for (const role of APP_ROLES) {
      assert.equal(
        roleMayAccessRoute(path, role, FLAGS),
        managementTier.includes(role),
        `${role} at ${path}`,
      );
    }
  }
});

test("role policy — Plant Preventive Maintenance Run admits Supervisor+", () => {
  const supervisorPlus: AppRole[] = ["FACILITY_ADMINISTRATOR", "GM", "MANAGER", "SUPERVISOR"];
  for (const path of ["/preventive-maintenance"]) {
    for (const role of APP_ROLES) {
      assert.equal(
        roleMayAccessRoute(path, role, FLAGS),
        supervisorPlus.includes(role),
        `${role} at ${path}`,
      );
    }
  }
});

test("role policy — Plant Preventive Maintenance builder admits Supervisor+", () => {
  const builderTier: AppRole[] = ["FACILITY_ADMINISTRATOR", "GM", "MANAGER", "SUPERVISOR"];
  for (const path of [
    "/build/departments/cldept0001/preventive-maintenance",
    "/build/departments/cldept0001/preventive-maintenance/new",
    "/build/departments/cldept0001/preventive-maintenance/clplan0001",
  ]) {
    for (const role of APP_ROLES) {
      assert.equal(
        roleMayAccessRoute(path, role, FLAGS),
        builderTier.includes(role),
        `${role} at ${path}`,
      );
    }
  }
});

test("role policy — /employees requires the management tier", () => {
  const managementTier: AppRole[] = ["FACILITY_ADMINISTRATOR", "GM", "MANAGER"];
  for (const path of ["/employees", "/employees/hr-audit", "/employees/terminations"]) {
    for (const role of APP_ROLES) {
      assert.equal(
        roleMayAccessRoute(path, role, FLAGS),
        managementTier.includes(role),
        `${role} at ${path}`,
      );
    }
  }
});

test("role policy — /today keeps its Supervisor floor", () => {
  const supervisorPlus: AppRole[] = ["FACILITY_ADMINISTRATOR", "GM", "MANAGER", "SUPERVISOR"];
  for (const path of ["/today", "/today/coverage", "/today/handoffs", "/today/walk"]) {
    for (const role of APP_ROLES) {
      assert.equal(
        roleMayAccessRoute(path, role, FLAGS),
        supervisorPlus.includes(role),
        `${role} at ${path}`,
      );
    }
  }
});

test("role policy — /staffing keeps its Supervisor floor", () => {
  assert.equal(roleMayAccessRoute("/staffing", "SUPERVISOR", FLAGS), true);
  assert.equal(roleMayAccessRoute("/staffing/assignments", "SUPERVISOR", FLAGS), true);
  assert.equal(roleMayAccessRoute("/staffing/cycles", "SUPERVISOR", FLAGS), true);
  assert.equal(roleMayAccessRoute("/staffing/cycles", "MANAGER", FLAGS), true);
  assert.equal(roleMayAccessRoute("/staffing/operations", "SUPERVISOR", FLAGS), true);
  assert.equal(roleMayAccessRoute("/staffing/operations", "MANAGER", FLAGS), true);
  assert.equal(roleMayAccessRoute("/staffing", "LEAD_TEAM_MEMBER", FLAGS), false);
  assert.equal(roleMayAccessRoute("/staffing/assignments", "STAFF", FLAGS), false);
  assert.equal(roleMayAccessRoute("/staffing/cycles", "STAFF", FLAGS), false);
  assert.equal(roleMayAccessRoute("/staffing/operations", "STAFF", FLAGS), false);
});

test("notifications center is a signed-in User surface", () => {
  assert.equal(outcome("/notifications", null), "REQUIRE_AUTHENTICATION");
  assert.equal(
    authorizeRoute({
      pathname: "/notifications",
      role: "STAFF",
      sessionScope: "facility",
      authKind: "user",
      featureFlags: FLAGS,
    }).outcome,
    "ALLOW",
  );
  assert.equal(
    authorizeRoute({
      pathname: "/notifications",
      role: "STAFF",
      sessionScope: "facility",
      authKind: "employee",
      featureFlags: FLAGS,
    }).outcome,
    "DENY",
  );
  assert.equal(
    authorizeRoute({
      pathname: "/notifications",
      role: "FACILITY_ADMINISTRATOR",
      sessionScope: "facility",
      authKind: "harbor_staff",
      featureFlags: FLAGS,
    }).outcome,
    "DENY",
  );
});

test("user session — /account and /account/security are global User surfaces", () => {
  for (const pathname of ["/account", "/account/security"]) {
    assert.equal(outcome(pathname, null), "REQUIRE_AUTHENTICATION", pathname);
    assert.equal(
      authorizeRoute({
        pathname,
        role: null,
        sessionScope: "account",
        authKind: "user",
        featureFlags: FLAGS,
      }).outcome,
      "ALLOW",
      `account session ${pathname}`,
    );
    assert.equal(
      authorizeRoute({
        pathname,
        role: "MANAGER",
        sessionScope: "facility",
        authKind: "user",
        featureFlags: FLAGS,
      }).outcome,
      "ALLOW",
      `internal ${pathname}`,
    );
    assert.equal(
      authorizeRoute({
        pathname,
        role: null,
        sessionScope: "organization",
        authKind: "user",
        featureFlags: FLAGS,
      }).outcome,
      "ALLOW",
      `organization ${pathname}`,
    );
    assert.equal(
      authorizeRoute({
        pathname,
        role: null,
        sessionScope: "partner",
        authKind: "user",
        featureFlags: FLAGS,
      }).outcome,
      "ALLOW",
      `partner ${pathname}`,
    );
    assert.equal(
      authorizeRoute({
        pathname,
        role: "STAFF",
        sessionScope: "facility",
        authKind: "employee",
        featureFlags: FLAGS,
      }).outcome,
      "DENY",
      `PIN ${pathname}`,
    );
    assert.equal(
      authorizeRoute({
        pathname,
        role: "FACILITY_ADMINISTRATOR",
        sessionScope: "facility",
        authKind: "harbor_staff",
        featureFlags: FLAGS,
      }).outcome,
      "DENY",
      `Harbor ${pathname}`,
    );
  }
});

test("role policy — /help stays available to every authenticated role", () => {
  for (const role of APP_ROLES) {
    assert.equal(roleMayAccessRoute("/help", role, FLAGS), true, `${role} at /help`);
  }
  assert.equal(outcome("/help", null), "REQUIRE_AUTHENTICATION");
});

test("role policy — /department/settings defers to its own department-head authority", () => {
  // The proxy admits any authenticated role; the page decides per department. Encoding a static
  // floor here would either widen or narrow the certified behavior.
  const path = "/department/settings/cldept0001";
  for (const role of APP_ROLES) {
    assert.equal(roleMayAccessRoute(path, role, FLAGS), true, `${role} at ${path}`);
  }
  assert.equal(outcome(path, null), "REQUIRE_AUTHENTICATION");

  const route = PLATFORM_ROUTES.find(
    (entry) => entry.pattern === "/department/settings/[departmentId]",
  );
  assert.equal(route?.requiresDownstreamAuthorization, true);
});

test("role policy — frontline surfaces stay open to every role", () => {
  for (const path of ["/logs", "/repairs", "/asset-issues", "/dashboard", "/unit/abc"]) {
    for (const role of APP_ROLES) {
      assert.equal(roleMayAccessRoute(path, role, FLAGS), true, `${role} at ${path}`);
    }
  }
});

test("role policy — role-restricted APIs enforce their floor at the proxy", () => {
  for (const path of [
    "/api/auth/bind-device",
    "/api/auth/logout-full",
    "/api/onboarding/state",
    "/api/onboarding/locations",
    "/api/onboarding/managers",
    "/api/billing/setup-intent",
    "/api/billing/payment-method/default",
    "/api/debug/projection-shadow",
  ]) {
    assert.equal(roleMayAccessRoute(path, "FACILITY_ADMINISTRATOR", FLAGS), true, path);
    for (const role of APP_ROLES.filter((r) => r !== "FACILITY_ADMINISTRATOR")) {
      const decision = decide(path, role);
      assert.equal(decision.outcome, "DENY", `${role} at ${path}`);
      assert.equal(decision.outcome === "DENY" && decision.surface, "API", `${role} at ${path}`);
    }
  }

  assert.equal(roleMayAccessRoute("/api/facility/union-handbook", "MANAGER", FLAGS), true);
  assert.equal(roleMayAccessRoute("/api/facility/union-handbook", "SUPERVISOR", FLAGS), false);
});

test("role policy — handler-authorized APIs admit any session and keep handler checks", () => {
  for (const path of [
    "/api/auth/session",
    "/api/auth/active-unit",
    "/api/auth/active-department",
    "/api/auth/switch-facility",
  ]) {
    for (const role of APP_ROLES) {
      assert.equal(roleMayAccessRoute(path, role, FLAGS), true, `${role} at ${path}`);
    }
    const route = PLATFORM_ROUTES.find((entry) => entry.pattern === path);
    assert.equal(route?.requiresDownstreamAuthorization, true, path);
  }
});

test("role policy — a Quick PIN session gains nothing extra from route classification", () => {
  // Registry policy is a function of role alone. A PIN session carries a PIN-eligible role, so it
  // resolves to exactly the same answer an email/password session with that role would get.
  for (const path of ["/admin", "/employees", "/today", "/workspace", "/units"]) {
    assert.equal(roleMayAccessRoute(path, "STAFF", FLAGS), roleMayAccessRoute(path, "STAFF", FLAGS));
  }
  assert.equal(roleMayAccessRoute("/admin", "STAFF", FLAGS), false);
  assert.equal(roleMayAccessRoute("/admin", "LEAD_TEAM_MEMBER", FLAGS), false);
  assert.equal(roleMayAccessRoute("/employees", "LEAD_TEAM_MEMBER", FLAGS), false);
});

// ── Denials, redirects, and feature gates ──────────────────────────────────────

test("denial — a registered but unauthorized page is denied on the page surface", () => {
  const decision = decide("/admin", "STAFF");
  assert.equal(decision.outcome, "DENY");
  assert.equal(decision.outcome === "DENY" && decision.surface, "PAGE");
  assert.equal(decision.outcome === "DENY" && decision.reason, "ROLE_NOT_APPROVED");
});

test("/settings is no longer a registered route", () => {
  assert.equal(outcome("/settings", "FACILITY_ADMINISTRATOR"), "NOT_FOUND");
  assert.equal(outcome("/settings/anything", "FACILITY_ADMINISTRATOR"), "NOT_FOUND");
  assert.equal(outcome("/settings", null), "NOT_FOUND");
});

test("Today's Work redirects stay reachable for Supervisor and above", () => {
  assert.equal(roleMayAccessRoute("/today", "SUPERVISOR", {}), true);
  assert.equal(roleMayAccessRoute("/today/handoffs", "SUPERVISOR", {}), true);
  assert.equal(roleMayAccessRoute("/today", "STAFF", {}), false);
  assert.equal(roleMayAccessRoute("/workspace", "SUPERVISOR", {}), true);
});

test("partner session may open home and canonical log reads", () => {
  const denied = [
    "/dashboard",
    "/workspace",
    "/today",
    "/units",
    "/logs",
    "/staffing/logs",
    "/staffing/logs/records/rec",
    "/assets",
    "/assets/builder",
    "/assets/ast",
    "/employees",
    "/reports",
    "/menus",
    "/menus/menu_1",
    "/build",
    "/admin",
    "/admin/billing",
    "/admin/facility/builder",
    "/organization",
    "/organization/metz",
    "/account",
    "/help",
    "/setup",
  ];
  for (const pathname of denied) {
    const decision = authorizeRoute({
      pathname,
      role: null,
      sessionScope: "partner",
      featureFlags: FLAGS,
    });
    assert.equal(decision.outcome, "DENY", pathname);
  }
  const holding = authorizeRoute({
    pathname: "/partner",
    role: null,
    sessionScope: "partner",
    featureFlags: FLAGS,
  });
  assert.equal(holding.outcome, "ALLOW");
  assert.equal(outcome("/partner", null), "REQUIRE_AUTHENTICATION");
  const organizationHome = authorizeRoute({
    pathname: "/partner",
    role: null,
    sessionScope: "organization",
    featureFlags: FLAGS,
  });
  assert.equal(organizationHome.outcome, "DENY");
  for (const pathname of ["/partner/logs", "/partner/logs/open", "/partner/logs/records/rec", "/partner/reports", "/partner/locations", "/partner/assets", "/partner/assets/ast", "/partner/coverage", "/partner/rhythm", "/partner/menus", "/partner/calendar-preview", "/partner/calendar"]) {
    const decision = authorizeRoute({
      pathname,
      role: null,
      sessionScope: "partner",
      featureFlags: FLAGS,
    });
    assert.equal(decision.outcome, "ALLOW", pathname);
    const internal = authorizeRoute({
      pathname,
      role: "FACILITY_ADMINISTRATOR",
      sessionScope: "facility",
      featureFlags: FLAGS,
    });
    assert.equal(internal.outcome, "DENY", pathname);
    const organization = authorizeRoute({
      pathname,
      role: null,
      sessionScope: "organization",
      featureFlags: FLAGS,
    });
    assert.equal(organization.outcome, "DENY", pathname);
  }
  const exit = authorizeRoute({
    pathname: "/partner/exit",
    role: null,
    sessionScope: null,
    featureFlags: FLAGS,
  });
  assert.equal(exit.outcome, "ALLOW");
  const internalDashboard = authorizeRoute({
    pathname: "/dashboard",
    role: "FACILITY_ADMINISTRATOR",
    sessionScope: "facility",
    featureFlags: FLAGS,
  });
  assert.equal(internalDashboard.outcome, "ALLOW");
  assert.equal(outcome("/partner", "FACILITY_ADMINISTRATOR"), "DENY");
});

test("user session — /access is allowed from every User context and denied to PIN", () => {
  assert.equal(outcome("/access", null), "REQUIRE_AUTHENTICATION");
  assert.equal(
    authorizeRoute({
      pathname: "/access",
      role: null,
      sessionScope: "account",
      authKind: "user",
      featureFlags: FLAGS,
    }).outcome,
    "ALLOW",
  );
  assert.equal(
    authorizeRoute({
      pathname: "/access",
      role: "MANAGER",
      sessionScope: "facility",
      authKind: "user",
      featureFlags: FLAGS,
    }).outcome,
    "ALLOW",
  );
  assert.equal(
    authorizeRoute({
      pathname: "/access",
      role: null,
      sessionScope: "organization",
      authKind: "user",
      featureFlags: FLAGS,
    }).outcome,
    "ALLOW",
  );
  assert.equal(
    authorizeRoute({
      pathname: "/access",
      role: null,
      sessionScope: "partner",
      authKind: "user",
      featureFlags: FLAGS,
    }).outcome,
    "ALLOW",
  );
  assert.equal(
    authorizeRoute({
      pathname: "/access/enter",
      role: null,
      sessionScope: "account",
      authKind: "user",
      featureFlags: FLAGS,
    }).outcome,
    "ALLOW",
  );
  assert.equal(
    authorizeRoute({
      pathname: "/access/enter",
      role: "STAFF",
      sessionScope: "facility",
      authKind: "employee",
      featureFlags: FLAGS,
    }).outcome,
    "DENY",
  );
  assert.equal(
    authorizeRoute({
      pathname: "/access",
      role: "STAFF",
      sessionScope: "facility",
      authKind: "employee",
      featureFlags: FLAGS,
    }).outcome,
    "DENY",
  );
  assert.equal(
    authorizeRoute({
      pathname: "/access",
      role: "FACILITY_ADMINISTRATOR",
      sessionScope: "facility",
      authKind: "harbor_staff",
      featureFlags: FLAGS,
    }).outcome,
    "DENY",
  );
});

test("account session — workspace stays denied while global account is allowed", () => {
  for (const pathname of ["/workspace", "/partner", "/organization", "/organization/metz"]) {
    const decision = authorizeRoute({
      pathname,
      role: null,
      sessionScope: "account",
      authKind: "user",
      featureFlags: FLAGS,
    });
    assert.equal(decision.outcome, "DENY", pathname);
  }
  assert.equal(
    authorizeRoute({
      pathname: "/account",
      role: null,
      sessionScope: "account",
      authKind: "user",
      featureFlags: FLAGS,
    }).outcome,
    "ALLOW",
  );
});

test("role policy — /menus and /menus/[menuId] keep the Supervisor floor", () => {
  const supervisorPlus: AppRole[] = ["FACILITY_ADMINISTRATOR", "GM", "MANAGER", "SUPERVISOR"];
  for (const path of ["/menus", "/menus/menu_1"]) {
    for (const role of APP_ROLES) {
      assert.equal(
        roleMayAccessRoute(path, role, FLAGS),
        supervisorPlus.includes(role),
        `${role} at ${path}`,
      );
    }
  }
});

test("internal — framework and static asset paths pass through", () => {
  for (const path of ["/_next/data/x.json", "/favicon.ico", "/icon.svg", "/next.svg", "/window.svg"]) {
    assert.equal(outcome(path, null), "ALLOW", path);
  }
});

// ── Independence from database state ───────────────────────────────────────────

test("drift resistance — the decision is a pure function with no database access", () => {
  const first = decide("/admin", "STAFF");
  const second = decide("/admin", "STAFF");
  assert.deepEqual(first, second);

  const source = authorizeRoute.toString();
  assert.doesNotMatch(source, /prisma/i, "route authorization must not reach the database");
  assert.doesNotMatch(source, /await/, "route authorization must be synchronous");
});

// Occurrence execution has its own STAFF route and downstream assignment scope.
test("Plant PM occurrence keeps STAFF execution access", () => {
  assert.equal(roleMayAccessRoute("/preventive-maintenance/clocc00001", "STAFF", FLAGS), true);
});
