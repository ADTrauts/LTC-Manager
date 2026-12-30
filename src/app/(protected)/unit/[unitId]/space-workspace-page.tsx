/**
 * Phase 6E — Canonical SPACE workspace.
 * Initial operational truth: one loadRuntimeLocationState call.
 * Neighborhood `/unit/[unitId]` without space is not loaded here.
 */

import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { ReportProblemForm } from "@/components/operational-requests/report-problem-form";
import { SpaceWorkspaceView } from "@/components/unit-workspace/space-workspace-view";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { getSession } from "@/lib/auth";
import { hasDietaryDomainCapabilities } from "@/lib/department-admission";
import { RoomDepartmentPicker, ResetRoomDepartment } from "@/components/unit-workspace/room-department-picker";
import { roomDeviceAllows } from "@/lib/unit-workspace/space/room-department";
import { resolveDefaultHomePath } from "@/lib/nav-zones";
import { ACTIVE_DEPARTMENT_COOKIE } from "@/lib/department-nav";
import { DEVICE_FACILITY_COOKIE, DEVICE_UNIT_COOKIE } from "@/lib/device-cookie";
import { resolveRequesterReportAuthority } from "@/lib/operational-requests/authority";
import { loadRoomDepartment } from "@/lib/unit-workspace/space/load-room-department";
import { resolveSelectedRoomForUnit } from "@/lib/operational-cycles";
import { prisma } from "@/lib/prisma";
import { resolveApplicableMenus } from "@/lib/menu-runtime-db";
import { loadRuntimeLocationState } from "@/lib/runtime-location-state";
import {
  presentSpaceWorkspace,
  resolveSpaceWorkspaceViewer,
} from "@/lib/unit-workspace/space";
import { tryRenderEmployeeRuntimeExperience } from "./employee-runtime-page";
import { renderServeryActionChrome } from "./servery-action-chrome";

function firstSearchValue(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export async function SpaceWorkspacePage({
  session,
  unitId,
  spaceId,
  query,
}: {
  session: NonNullable<Awaited<ReturnType<typeof getSession>>>;
  unitId: string;
  spaceId: string;
  query?: {
    unitTab?: string | string[];
    evidence?: string | string[];
    reportAsset?: string | string[];
    reportProblem?: string | string[];
    mealServiceEvent?: string | string[];
  };
}) {
  const viewer = resolveSpaceWorkspaceViewer(session);
  const cookieJar = await cookies();
  const deptNav = await resolveActiveDepartmentForShell(session, cookieJar);
  const saved = cookieJar.get(ACTIVE_DEPARTMENT_COOKIE)?.value?.trim();
  // A stale sidebar choice can belong to the previous person on a kiosk.
  // Offer recovery without looking up the requested room or revealing that it exists.
  if (saved && saved !== deptNav.activeDepartmentId) return <ResetRoomDepartment />;

  const unit = await prisma.unit.findFirst({
    where: { id: unitId, facilityId: session.facilityId, isActive: true },
    select: { id: true, name: true, unitType: true },
  });
  if (!unit) notFound();

  const resolved = await resolveSelectedRoomForUnit({
    facilityId: session.facilityId,
    unitId: unit.id,
    spaceId,
  });
  if (!resolved.ok && resolved.reason === "not_found") notFound();
  const actualUnitId = resolved.identity.unitId;
  if (!actualUnitId || resolved.identity.spaceId !== spaceId) notFound();
  if ((session.authMethod === "QUICK_PIN" || session.authKind === "employee") && !roomDeviceAllows({
    facilityId: session.facilityId,
    deviceFacilityId: cookieJar.get(DEVICE_FACILITY_COOKIE)?.value,
    deviceUnitId: cookieJar.get(DEVICE_UNIT_COOKIE)?.value,
    activeUnitId: session.activeUnitId,
    requestedUnitId: actualUnitId,
  })) notFound();
  const decision = await loadRoomDepartment(session, deptNav, actualUnitId, spaceId);
  if (decision.kind === "closed") notFound();

  // Never reveal the current parent of a room the viewer cannot open.
  if (!resolved.ok && resolved.reason === "wrong_unit") {
    if (decision.kind === "unavailable" || viewer.kind === "employee") notFound();
    const params = new URLSearchParams();
    params.set("space", spaceId);
    const unitTab = firstSearchValue(query?.unitTab);
    const evidence = firstSearchValue(query?.evidence);
    const reportAsset = firstSearchValue(query?.reportAsset);
    const reportProblem = firstSearchValue(query?.reportProblem);
    if (unitTab) params.set("unitTab", unitTab);
    if (evidence) params.set("evidence", evidence);
    if (reportAsset) params.set("reportAsset", reportAsset);
    if (reportProblem) params.set("reportProblem", reportProblem);
    redirect(`/unit/${resolved.identity.unitId}?${params.toString()}`);
  }

  if (decision.kind !== "open") {
    const [title, detail] = decision.kind === "unavailable"
      ? ["Room unavailable", "We could not verify the room details. Try again from Locations."]
      : decision.kind === "setup"
        ? ["Room setup", "No active department is assigned to this room. Check room responsibilities in Facility Builder."]
        : ["Choose a department", "Which department’s work do you want to see? Your sidebar will switch to that department."];
    return (
      <section className="mx-auto max-w-2xl space-y-4 rounded-xl border border-zinc-200 bg-white p-5">
        {decision.kind === "choose" ? (
          <p className="text-sm text-zinc-600">{[resolved.identity.contextLabel, resolved.identity.title].filter(Boolean).join(" · ")}</p>
        ) : null}
        <h1 className="text-xl font-semibold">{title}</h1>
        <p>{detail}</p>
        {decision.kind === "choose" ? (
          <RoomDepartmentPicker departments={decision.departments} />
        ) : null}
        <Link className="inline-flex min-h-11 items-center underline"
          href={viewer.kind === "employee" ? resolveDefaultHomePath(session) : "/units"}>
          {viewer.kind === "employee" ? "Back to my work" : "Back to Locations"}
        </Link>
      </section>
    );
  }
  const { department, readOnly } = decision;
  if (viewer.kind === "employee") {
    if (readOnly) notFound();
    const employeeRuntime = await tryRenderEmployeeRuntimeExperience({
      session, unitId: unit.id, spaceId, query, roomDepartmentId: department.id,
    });
    if (!employeeRuntime) notFound();
    return employeeRuntime;
  }

  const loaded = await loadRuntimeLocationState({
    facilityId: session.facilityId,
    spaceRef: {
      spaceId,
      departmentId: department.id,
      departmentLabel: department.name,
      unitId: unit.id,
    },
  });
  if (!loaded) notFound();
  const location = loaded.identity.location;
  if (location.facilityId !== session.facilityId || location.unitId !== unit.id ||
      location.spaceId !== spaceId || location.departmentId !== department.id) notFound();

  const view = presentSpaceWorkspace(loaded, {
    viewer,
    evidenceFocusKey: firstSearchValue(query?.evidence),
    unitTab: firstSearchValue(query?.unitTab),
    reportAsset: firstSearchValue(query?.reportAsset),
  });

  const reportAsset = firstSearchValue(query?.reportAsset);
  const reportProblem = firstSearchValue(query?.reportProblem);
  const canReport = !readOnly &&
    (await resolveRequesterReportAuthority(session, session.facilityId, department.id)).canReport;
  const showRequestIntake = canReport && Boolean(reportAsset || reportProblem);
  const currentOperation =
    loaded.operation.state === "ACTIVE" ? loaded.operation.current : null;
  const todaysMenu = currentOperation
    ? await resolveApplicableMenus({
        facilityId: session.facilityId,
        departmentId: department.id,
        serviceDateKey: loaded.asOf.operationalDateKey,
        location: { unitId: null, spaceId },
        cycleStableKey: currentOperation.cycleStableKey,
      })
    : null;

  const extras = {
    assets: showRequestIntake
      ? (
          <ReportProblemForm
            key={JSON.stringify([department.id, spaceId, reportAsset])}
            facilityId={session.facilityId}
            requestingDepartmentId={department.id}
            unitId={unit.id}
            spaceId={spaceId}
            defaultAssetId={reportAsset && reportAsset !== "1" ? reportAsset : null}
            assets={loaded.assets.assets.map((asset) => ({
              id: asset.assetId,
              name: asset.name,
              assetCode: "",
            }))}
            compact
          />
        )
      : null,
    milestones: !readOnly && view.milestones.showServeryControls &&
        hasDietaryDomainCapabilities(department.key)
      ? await renderServeryActionChrome({
          session,
          unitId: unit.id,
          roomDepartmentId: department.id,
          timezone: loaded.asOf.timezone,
          now: loaded.asOf.now,
        })
      : null,
  };

  return (
    <SpaceWorkspaceView
      view={view}
      extras={extras}
      todaysMenu={todaysMenu}
      roomContext={{ name: department.name, readOnly, canReport }}
    />
  );
}
