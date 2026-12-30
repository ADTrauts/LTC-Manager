/**
 * Run Locations — exception-first cards from Runtime Location State answers.
 * Do not copy the frozen hierarchy / OT / dump. See
 * docs/department-administration/14_RUN_SURFACE_REFERENCE_FREEZE.md
 */
import { unstable_noStore as noStore } from "next/cache";
import { cookies } from "next/headers";
import { redirect, notFound } from "next/navigation";

import { ExceptionFirstLocationsBoard } from "@/components/exception-first-locations-board";
import { RoundsScreen } from "@/components/locations/rounds-screen";
import { getSession } from "@/lib/auth";
import { ResetRoomDepartment } from "@/components/unit-workspace/room-department-picker";
import { DEVICE_FACILITY_COOKIE, DEVICE_UNIT_COOKIE } from "@/lib/device-cookie";
import { resolveDefaultHomePath } from "@/lib/nav-zones";
import { roomDeviceAllows } from "@/lib/unit-workspace/space/room-department";
import { ACTIVE_DEPARTMENT_COOKIE } from "@/lib/department-nav";
import { loadRoomChoices } from "@/lib/unit-workspace/space/load-room-department";
import { resolveDepartmentAccess } from "@/lib/department-authority/resolve";
import { locationReasonScope } from "@/lib/locations/exception-first/explain-risk";
import { prisma } from "@/lib/prisma";
import { hasAtLeastRole } from "@/lib/access";
import {
  collectActionableLandingSpaces,
  loadLocationsView,
  presentExceptionFirstLocationBoard,
} from "@/lib/locations";
import { loadRuntimeLocationStates } from "@/lib/runtime-location-state";

function lensSummaryLabel(view: {
  lensMode: "DEPARTMENT" | "FACILITY";
  departmentKey: string | null;
  departmentSnapshots: readonly { label: string }[];
}): string | null {
  if (view.lensMode === "FACILITY") return "Facility Overview";
  const label = view.departmentSnapshots[0]?.label;
  if (label) return label;
  if (view.departmentKey) return view.departmentKey;
  return null;
}

export default async function UnitsPage({
  searchParams,
}: {
  searchParams?: Promise<{ view?: string | string[] | undefined }>;
}) {
  noStore();

  const session = await getSession();
  if (!session?.facilityId) {
    redirect("/login");
  }

  const query = searchParams ? await searchParams : {};
  if (query.view === "rounds") {
    return <RoundsScreen />;
  }

  const cookieJar = await cookies();
  if (session.authKind === "employee" || session.authMethod === "QUICK_PIN") {
    // PIN users work from their own assignment list, never the full supervisor board.
    const lockedUnitId = cookieJar.get(DEVICE_UNIT_COOKIE)?.value?.trim() || undefined;
    if (!roomDeviceAllows({
      facilityId: session.facilityId,
      deviceFacilityId: cookieJar.get(DEVICE_FACILITY_COOKIE)?.value,
      deviceUnitId: lockedUnitId,
      activeUnitId: session.activeUnitId,
    })) notFound();
    redirect(resolveDefaultHomePath({ ...session, authKind: "employee", lockedUnitId }));
  }

  const canConfigureFacility = hasAtLeastRole(session.role, "MANAGER");

  const loaded = await loadLocationsView(session);
  const collected =
    loaded.view && !loaded.error
      ? collectActionableLandingSpaces(loaded.view)
      : { refs: [], ancestry: [] };
  const saved = cookieJar.get(ACTIVE_DEPARTMENT_COOKIE)?.value?.trim();
  const stale = saved && (loaded.view?.lensMode !== "DEPARTMENT" ||
    loaded.view.departmentSnapshots[0]?.departmentId !== saved);
  if (stale && !loaded.error) return <ResetRoomDepartment />;
  const choices = loaded.view
    ? await loadRoomChoices(session, loaded.view, collected.refs)
    : new Map<string, never>();
  // Runtime groups by physical room. Never give it two competing departments.
  const refs = [...choices.values()].flatMap(({ ref, choice }) =>
    choice.kind === "open" ? [ref] : []);
  const prompts = [...choices.values()].flatMap(({ ref, choice }) => {
    if (!ref.unitId || (choice.kind !== "choose" && choice.kind !== "setup")) return [];
    return [{
      spaceId: ref.spaceId,
      name: ref.displayName || "Room",
      place: [ref.floorName, ref.neighborhoodName].filter(Boolean).join(" · "),
      label: choice.kind === "choose" ? "Choose a department" : "Room setup",
      href: `/unit/${encodeURIComponent(ref.unitId)}?space=${encodeURIComponent(ref.spaceId)}`,
    }];
  });
  const denied = collected.refs.length > 0 && !choices.size;
  const now = new Date();
  const [runtime, reasonScope] = await Promise.all([
    refs.length > 0
      ? loadRuntimeLocationStates({ facilityId: session.facilityId, spaceRefs: refs, now })
      : { states: [] },
    locationReasonScope(session, loaded.view, refs, now, departmentId =>
      resolveDepartmentAccess(prisma, session, { facilityId: session.facilityId, departmentId, now })),
  ]);
  const board = presentExceptionFirstLocationBoard({
    states: runtime.states.filter(({ identity: { location } }) => {
      const allowed = choices.get(location.spaceId);
      return allowed?.choice.kind === "open" && location.facilityId === session.facilityId &&
        location.departmentId === allowed.ref.departmentId && location.unitId === allowed.ref.unitId;
    }),
    reasonScope,
    spaceOrder: [...choices.keys()],
  });

  const view = loaded.view ?? {
    facilityId: session.facilityId,
    purpose: "LOCATIONS" as const,
    lensMode: "DEPARTMENT" as const,
    lensKey: "fail-closed",
    departmentKey: null,
    revision: {
      hierarchyRevision: "none",
      assignmentRevision: "none",
      profileRevision: "none",
      bindingRevision: "none",
      policyRevision: "none",
      experienceRegistryVersion: 0,
      accessClassRevision: "none",
    },
    departmentSnapshots: [],
    projectedUnitIds: [],
    diagnostics: [],
  };

  return (
    <ExceptionFirstLocationsBoard
      board={board}
      prompts={prompts}
      roomOrder={[...choices.keys()]}
      projectionError={loaded.error}
      canConfigureFacility={canConfigureFacility && !denied}
      lensSummary={denied || loaded.error ? null : lensSummaryLabel(view)}
      departmentLabel={
        !denied && !loaded.error && view.departmentSnapshots.length === 1
          ? view.departmentSnapshots[0]!.label
          : null
      }
    />
  );
}
