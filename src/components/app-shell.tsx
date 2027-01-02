import { SpaceIdentityBoundary } from "@/components/offline/canonical-space-panel";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";

import { KioskUnitAccessBanner } from "@/components/kiosk-unit-access-banner";
import { FacilityOperationsPauseBanner } from "@/components/facility-operations-pause-banner";
import { ProductModeBanner } from "@/components/product-mode-banner";
import { ShellBrandBlock } from "@/components/shell-brand-block";
import { WorkspaceSelector } from "@/components/shell/workspace-selector";
import { ShellModeNav } from "@/components/shell/shell-mode-nav";
import { WorkspaceShellHeader } from "@/components/shell/workspace-shell-header";
import { WorkspaceShellRail } from "@/components/shell/workspace-shell-rail";
import { loadObservanceNavigation } from "@/components/shell/facility-observance-nav";
import { ShellModeCue } from "@/components/shell-mode-cue";
import { ShellModeFrame } from "@/components/shell-mode-frame";
import { ShellSidebar } from "@/components/shell-sidebar";
import { ShellZoneIndicator } from "@/components/shell-zone-indicator";
import { AccountMenu } from "@/components/sign-out-controls";
import { ActiveDepartmentRouteSync } from "@/components/active-department-route-sync";
import { DepartmentScopeSwitcher } from "@/components/department-scope-switcher";
import { AttentionBellSlot } from "@/components/notifications/attention-bell-slot";
import { ShellOfflineIndicator } from "@/components/offline/shell-offline-indicator";
import { ResponsiveShellNav } from "@/components/responsive-shell-nav";
import { hasAtLeastRole } from "@/lib/access";
import {
  loadWorkspaceSelectorModel,
  presentCurrentContextFromSession,
} from "@/lib/available-contexts";
import {
  getAppSession,
  isAccountSession,
  getSession,
  isOrganizationScopedSession,
} from "@/lib/auth";
import { getHarborSession } from "@/lib/harbor-console/auth";
import {
  resolveActiveDepartmentForShell,
  resolveSelectableDepartmentsForSession,
} from "@/lib/active-department-context";
import { buildSidebarNavItems } from "@/lib/build-hub";
import { mayEnterCalendarPreview, runCalendarDepartmentChoice } from "@/lib/calendar-preview/authority";
import { managerCalendarEnabled } from "@/lib/calendar-preview/manager-calendar-access";
import { rewriteDepartmentBuilderNavHref } from "@/lib/department-administration";
import { filterNavItemsForDepartmentScope } from "@/lib/department-nav";
import { DEVICE_UNIT_COOKIE } from "@/lib/device-cookie";
import { isFacilityAdministratorRole } from "@/lib/facility-admin";
import { getFacilityForSession } from "@/lib/facility-context";
import { dashboardNavHref, resolveDefaultHomePath } from "@/lib/nav-zones";
import { roleMayAccessRoute } from "@/lib/route-registry";
import {
  isCanonicalLogsEnabled,
} from "@/lib/feature-flags";
import { applyMaintenanceNavRewrite } from "@/lib/asset-operations/maintenance-nav";
import { applyRunLogsNav } from "@/lib/canonical-logs/run-nav";
import { departmentUsesCanonicalRecords } from "@/lib/canonical-logs/record-engine-store";
import { loadSidebarProjection } from "@/lib/locations";
import { prisma } from "@/lib/prisma";
import { createProjectionRuntimeRequestScope } from "@/lib/projection";
import { groupNavItemsByMode } from "@/lib/product-mode";
import { platformNavItemsForRole } from "@/lib/route-registry";
import type { SidebarUnit } from "@/lib/units";

type AppShellProps = {
  children: React.ReactNode;
};

/**
 * Application shell.
 *
 * Desktop (xl+): global bar owns Vssyl, Workspace, Mode, and identity.
 * Compact (&lt;xl): Menu / brand / Workspace / avatar; Mode and Department live in Menu.
 * The rail owns Workspace/Mode destinations only.
 */
export async function AppShell({ children }: AppShellProps) {
  const anySession = await getAppSession();
  if (!anySession) {
    const harbor = await getHarborSession();
    if (harbor) {
      redirect("/console");
    }
    redirect("/login");
  }
  if (isAccountSession(anySession)) {
    redirect("/access");
  }
  if (isOrganizationScopedSession(anySession)) {
    redirect(`/organization/${anySession.organizationId}`);
  }

  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  const cookieStore = await cookies();
  const deptNav = await resolveActiveDepartmentForShell(session, cookieStore);
  const memo = createProjectionRuntimeRequestScope();

  const setupHalo = (await headers()).get("x-vssyl-setup-halo") === "1";
  const [sidebarProjection, facility, workspaceSelector, observanceNavigation, runCalendarVisible] = await Promise.all([
    loadSidebarProjection(session, { memo }),
    getFacilityForSession(),
    loadWorkspaceSelectorModel(session),
    setupHalo ? null : loadObservanceNavigation(session),
    !setupHalo &&
    managerCalendarEnabled() &&
    session.authKind === "user" &&
    session.authMethod === "PASSWORD" &&
    hasAtLeastRole(session.role, "MANAGER")
      ? deptNav.activeDepartmentId
        ? mayEnterCalendarPreview(session, deptNav.activeDepartmentId)
        : runCalendarDepartmentChoice(session, deptNav).then(Boolean)
      : false,
  ]);

  const deviceUnitId = cookieStore.get(DEVICE_UNIT_COOKIE)?.value;
  const lockedUnitId =
    session.authKind === "employee" &&
    typeof deviceUnitId === "string" &&
    deviceUnitId.length > 0 &&
    session.activeUnitId === deviceUnitId
      ? deviceUnitId
      : undefined;

  let kioskBannerUnitName: string | null = null;
  if (session.kioskUnitAccessWarning && session.activeUnitId) {
    const u = await prisma.unit.findFirst({
      where: { id: session.activeUnitId, facilityId: session.facilityId, isActive: true },
      select: { name: true },
    });
    kioskBannerUnitName = u?.name ?? "this unit";
  }

  const authKind = session.authKind ?? "user";
  const showGmUnbind =
    authKind === "user" && hasAtLeastRole(session.role, "FACILITY_ADMINISTRATOR");
  const navFeatureFlags = {
    dietaryOperationalEvidenceEnabled: true,
    runCalendarVisible,
    canonicalLogsEnabled: isCanonicalLogsEnabled(),
  };
  const rawNavItems = platformNavItemsForRole(session.role, navFeatureFlags);

  const menuShowBuild = roleMayAccessRoute("/build", session.role, navFeatureFlags);
  const menuShowAdmin = roleMayAccessRoute("/admin", session.role, navFeatureFlags);
  const menuRunHomeHref = resolveDefaultHomePath({
    authKind,
    role: session.role,
    activeUnitId: session.activeUnitId,
    lockedUnitId,
  });
  const scopeDepartments = await resolveSelectableDepartmentsForSession(session);
  const shellSelectedDepartmentId =
    deptNav.showAllDepartmentNav && isFacilityAdministratorRole(session.role)
      ? null
      : deptNav.activeDepartmentId;

  const navItemsRaw = filterNavItemsForDepartmentScope(rawNavItems, {
    showAllDepartmentNav: deptNav.showAllDepartmentNav,
    activeOperationalDepartmentKey: deptNav.activeOperationalDepartmentKey,
  });
  const canonicalForDepartment = deptNav.activeDepartmentId
    ? await departmentUsesCanonicalRecords({
        facilityId: session.facilityId,
        departmentId: deptNav.activeDepartmentId,
      })
    : false;
  const navItems = applyMaintenanceNavRewrite(
    applyRunLogsNav(navItemsRaw, {
      capabilityEnabled: isCanonicalLogsEnabled(),
      activeDepartmentId: deptNav.activeDepartmentId,
      departmentUsesCanonical: canonicalForDepartment,
      canViewLogBook: hasAtLeastRole(session.role, "SUPERVISOR"),
    }),
    { canViewAssets: hasAtLeastRole(session.role, "SUPERVISOR") },
  ).map((item) => ({ ...item, href: dashboardNavHref(item.href) }));
  const buildGroup = groupNavItemsByMode(navItems).find((group) => group.mode === "BUILD");
  const buildNavItems = rewriteDepartmentBuilderNavHref(
    buildSidebarNavItems(buildGroup?.items ?? []),
    deptNav.activeDepartmentId,
  );

  const sidebarUnits: SidebarUnit[] = [];
  const projectionSections = sidebarProjection.view?.sections ?? [];
  const projectionUnavailable = Boolean(sidebarProjection.error);

  const currentWorkspace =
    authKind === "user"
      ? presentCurrentContextFromSession(session, {
          facilityName: facility?.displayName,
        })
      : null;

  if (setupHalo) {
    return (
      <ShellModeFrame brandColor={facility?.brandColor ?? "#0f766e"}>
        <main data-shell-main className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6">
          <SpaceIdentityBoundary session={anySession} />
          {facility?.operationsSuspendedAt ? <FacilityOperationsPauseBanner administrator={isFacilityAdministratorRole(session.role)} /> : null}
          {children}
        </main>
      </ShellModeFrame>
    );
  }

  const workspaceSelectorNode = () =>
    workspaceSelector ? (
      <WorkspaceSelector
        current={currentWorkspace}
        currentContextKey={workspaceSelector.currentContextKey}
        items={workspaceSelector.items}
      />
    ) : null;

  const departmentSwitcherNode = () =>
    scopeDepartments.length > 0 ? (
      <DepartmentScopeSwitcher
        departments={scopeDepartments}
        selectedDepartmentId={shellSelectedDepartmentId}
        isFacilityAdministrator={isFacilityAdministratorRole(session.role)}
      />
    ) : null;

  const homeHref = menuRunHomeHref;
  const modeNavNode = () => (
    <ShellModeNav
      key="shell-mode-nav"
      runHomeHref={menuRunHomeHref}
      showBuild={menuShowBuild}
      showAdmin={menuShowAdmin}
    />
  );

  return (
    <ShellModeFrame brandColor={facility?.brandColor ?? "#0f766e"}>
      {scopeDepartments.length > 0 ? (
        <ActiveDepartmentRouteSync
          selectedDepartmentId={shellSelectedDepartmentId}
          selectableDepartmentIds={scopeDepartments.map((d) => d.id)}
        />
      ) : null}
      <WorkspaceShellHeader
        menu={
          <ResponsiveShellNav
            key="compact-shell-nav"
            navItems={navItems}
            buildNavItems={buildNavItems}
            units={sidebarUnits}
            projectionSections={projectionSections}
            projectionUnavailable={projectionUnavailable}
            lockedUnitId={lockedUnitId}
            department={departmentSwitcherNode()}
            modeNav={modeNavNode()}
            facilityNavigation={observanceNavigation}
          />
        }
        brand={<ShellBrandBlock key="shell-brand" href={homeHref} />}
        workspace={
          authKind === "user" ? (
            workspaceSelectorNode()
          ) : (
            <p className="truncate text-sm font-medium text-zinc-700">
              {facility?.displayName ?? "Facility"}
            </p>
          )
        }
        mode={
          <ShellModeCue
            runHomeHref={menuRunHomeHref}
            showBuild={menuShowBuild}
            showAdmin={menuShowAdmin}
          />
        }
        trailing={
          <>
            {authKind === "user" && session.uid ? (
              <AttentionBellSlot userId={session.uid} facilityId={session.facilityId} />
            ) : null}
            <ShellOfflineIndicator key="shell-offline" />
          </>
        }
        account={
          <AccountMenu
            key="account-menu"
            showUnbind={showGmUnbind}
            showMyAccess={authKind === "user"}
            menuLabel={session.name}
            compactTrigger
          />
        }
      />

      <ProductModeBanner />
      {facility?.operationsSuspendedAt ? <FacilityOperationsPauseBanner administrator={isFacilityAdministratorRole(session.role)} /> : null}

      {kioskBannerUnitName ? <KioskUnitAccessBanner unitName={kioskBannerUnitName} /> : null}

      <div className="flex min-h-0 w-full min-w-0 flex-1 overflow-hidden">
        <WorkspaceShellRail
          department={departmentSwitcherNode()}
          destinations={
            <>
              <ShellSidebar
                navItems={navItems}
                buildNavItems={buildNavItems}
                units={sidebarUnits}
                projectionSections={projectionSections}
                projectionUnavailable={projectionUnavailable}
                lockedUnitId={lockedUnitId}
              />
              {observanceNavigation}
            </>
          }
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <ShellZoneIndicator />
          <main
            data-shell-main
            className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-4 lg:p-6"
          >
            <SpaceIdentityBoundary session={anySession}/>
          {children}
          </main>
        </div>
      </div>
    </ShellModeFrame>
  );
}
