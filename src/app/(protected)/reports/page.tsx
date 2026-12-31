/**
 * Audit / Reports. Day Locations replay Runtime Location State answers (step 22).
 * Historical evidence / coverage / service tables stay the day record. See
 * docs/department-administration/14_RUN_SURFACE_REFERENCE_FREEZE.md
 */
import { cookies } from "next/headers";
import { unstable_noStore as noStore } from "next/cache";
import { redirect } from "next/navigation";

import { canOpenDepartmentBook } from "@/lib/operational-evidence/log-book";
import { loadOperationalTimingAudit } from "@/lib/audit/load-timing-audit";
import type { TimingAuditRow } from "@/lib/audit/timing-audit";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { getSession, type FacilitySession } from "@/lib/auth";
import {
  loadOperationalReviewDay,
  loadOperationalReviewRange,
  presentOperationalReviewDay,
  presentOperationalReviewRange,
} from "@/lib/operational-review";
import { runWithSharedEvidenceSnapshot } from "@/lib/operational-review/evidence-snapshot";
import {
  WORK_ORDER_ACTIVITY_UNAVAILABLE,
  loadHistoricalWorkOrderActivity,
  workOrdersOnServiceDate,
} from "@/lib/operational-review/historical-work-orders";
import {
  PREVENTIVE_MAINTENANCE_UNAVAILABLE,
  loadHistoricalPreventiveMaintenance,
  preventiveMaintenanceOnServiceDate,
} from "@/lib/operational-review/historical-preventive-maintenance";
import type { ReviewPreventiveMaintenance, ReviewWorkOrderActivity } from "@/lib/operational-review/types";
import { presentReviewLocationsFromRuntime } from "@/lib/operational-review/present-review-locations-from-runtime";
import { prisma } from "@/lib/prisma";
import { loadRuntimeLocationStates } from "@/lib/runtime-location-state";

import { CanonicalRangeReview } from "./canonical-range-review";
import { CanonicalReview } from "./canonical-review";

type ReportsPageProps = {
  searchParams: Promise<{
    view?: string;
    mode?: string;
    date?: string;
    spaceId?: string;
    start?: string;
    end?: string;
    unitId?: string;
    repairStatus?: string;
    definition?: string;
    assetId?: string;
  }>;
};

async function loadTimingAudit(input: {
  facilityId: string;
  departmentId: string | null;
  fromDateKey: string;
  toDateKey: string;
  locationId: string | null;
  now: Date;
}): Promise<TimingAuditRow[] | "unavailable" | null> {
  if (!input.departmentId) return null;
  const departmentId = input.departmentId;
  try {
    return await loadOperationalTimingAudit(prisma, { ...input, departmentId });
  } catch {
    // The authorized detail lookup failed. Keep independently verified summaries.
    return "unavailable";
  }
}

export default async function ReportsPage({ searchParams }: ReportsPageProps) {
  noStore();
  const params = await searchParams;

  const session = await getSession();
  if (!session?.facilityId) {
    redirect("/login");
  }

  if (Object.values(params).some(Array.isArray)) {
    return <p role="alert">Select each report filter once. <a href="/reports" className="underline">Reset filters</a></p>;
  }
  const facilityId = session.facilityId;
  if (params.view === "legacy") {
    const next = new URLSearchParams();
    if (params.date) next.set("date", params.date);
    if (params.spaceId) next.set("spaceId", params.spaceId);
    const query = next.toString();
    redirect(query ? `/reports?${query}` : "/reports");
  }

  const now = new Date();
  const start = params.start?.trim() || "";
  const end = params.end?.trim() || "";
  const rangeMode = Boolean(start && end && start !== end);
  const deptNav = await resolveActiveDepartmentForShell(session, await cookies());
  if (!deptNav.activeDepartmentId && !deptNav.showAllDepartmentNav) {
    return <p role="alert">Select a department you can review to open Reports.</p>;
  }
  const spaceId = params.spaceId?.trim() || null;
  const definition = params.definition?.trim() || "";
  const assetId = params.assetId?.trim() || null;

  if (rangeMode) {
    return runWithSharedEvidenceSnapshot(() => renderRangeReport({
      session,
      facilityId,
      departmentId: deptNav.activeDepartmentId,
      spaceId,
      definition,
      assetId,
      start: params.start,
      end: params.end,
      now,
    }));
  }

  return runWithSharedEvidenceSnapshot(() => renderDayReport({
    session,
    facilityId,
    departmentId: deptNav.activeDepartmentId,
    spaceId,
    definition,
    assetId,
    serviceDate: params.date || start || end || undefined,
    now,
  }));
}

async function readWorkOrderActivity(input: {
  session: FacilitySession;
  facilityId: string;
  departmentIds: readonly string[];
  spaceId: string | null;
  activeDepartmentId: string | null;
  timeZone: string;
  startServiceDate: string;
  endServiceDate: string;
  now: Date;
}): Promise<ReviewWorkOrderActivity> {
  try {
    return await loadHistoricalWorkOrderActivity({ client: prisma, ...input });
  } catch {
    return {
      status: "unavailable",
      message: WORK_ORDER_ACTIVITY_UNAVAILABLE,
      limitation: null,
      events: [],
    };
  }
}

function preventiveDepartments(
  day: { departmentIds: string[]; locations: { spaceId: string; responsibleDepartmentIds?: string[] }[] },
  spaceId: string | null,
) {
  if (!spaceId) return day.departmentIds;
  const room = day.locations.find((row) => row.spaceId === spaceId);
  return day.departmentIds.filter((id) => room?.responsibleDepartmentIds?.includes(id));
}

async function readPreventiveMaintenance(input: {
  session: FacilitySession;
  facilityId: string;
  departmentIds: readonly string[];
  spaceId: string | null;
  activeDepartmentId: string | null;
  timeZone: string;
  startServiceDate: string;
  endServiceDate: string;
  now: Date;
}): Promise<ReviewPreventiveMaintenance> {
  try {
    return await loadHistoricalPreventiveMaintenance({ client: prisma, ...input });
  } catch {
    return {
      status: "unavailable",
      message: PREVENTIVE_MAINTENANCE_UNAVAILABLE,
      limitation: null,
      rows: [],
    };
  }
}

async function renderRangeReport(input: {
  session: FacilitySession;
  facilityId: string;
  departmentId: string | null;
  spaceId: string | null;
  definition: string;
  assetId: string | null;
  start: string | undefined;
  end: string | undefined;
  now: Date;
}) {
  const { facilityId, departmentId, spaceId, definition, now } = input;
  const loaded = await loadOperationalReviewRange({
    client: prisma,
    facilityId,
    startServiceDate: input.start,
    endServiceDate: input.end,
    includeRecordAudit: true,
    viewerRole: input.session.role,
    departmentId,
    now,
  });
  if (!loaded.ok) {
    const fallback = input.start?.trim() || loaded.todayKey;
    return (
      <CanonicalRangeReview
        presentation={null}
        spaceId={spaceId}
        start={fallback}
        end={input.end?.trim() || loaded.todayKey}
        todayKey={loaded.todayKey}
        definition={definition}
        assetId={input.assetId}
        validationMessage={loaded.validation.message}
        showLegacyReport={false}
      />
    );
  }
  const { auditSlots } = loaded;
  const timingRows = await loadTimingAudit({
    facilityId,
    departmentId,
    fromDateKey: loaded.model.startServiceDate,
    toDateKey: loaded.model.endServiceDate,
    locationId: spaceId,
    now,
  });
  const workOrders = await readWorkOrderActivity({
    session: input.session,
    facilityId,
    departmentIds: [...new Set(loaded.model.days.flatMap((day) =>
      !spaceId || day.locations.some((room) => room.spaceId === spaceId) ? day.departmentIds : [],
    ))],
    spaceId,
    activeDepartmentId: departmentId,
    timeZone: loaded.model.timezone,
    startServiceDate: loaded.model.startServiceDate,
    endServiceDate: loaded.model.endServiceDate,
    now,
  });
  const preventiveMaintenance = await readPreventiveMaintenance({
    session: input.session,
    facilityId,
    departmentIds: [...new Set(loaded.model.days.flatMap((day) => preventiveDepartments(day, spaceId)))],
    spaceId,
    activeDepartmentId: departmentId,
    timeZone: loaded.model.timezone,
    startServiceDate: loaded.model.startServiceDate,
    endServiceDate: loaded.model.endServiceDate,
    now,
  });
  return (
    <CanonicalRangeReview
      presentation={presentOperationalReviewRange({
        ...loaded.model,
        days: loaded.model.days.map((day) => ({
          ...day,
          workOrders: workOrdersOnServiceDate(workOrders, day.serviceDate),
          preventiveMaintenance: preventiveMaintenanceOnServiceDate(
            preventiveMaintenance, day.serviceDate, preventiveDepartments(day, spaceId),
          ),
        })),
      }, { spaceId, definition, assetId: input.assetId })}
      spaceId={spaceId}
      start={loaded.model.startServiceDate}
      end={loaded.model.endServiceDate}
      todayKey={loaded.model.todayKey}
      definition={definition}
      assetId={input.assetId}
      facilityZone={loaded.model.timezone}
      canOpenBook={canOpenDepartmentBook(input.session)}
      auditSlots={auditSlots}
      timingRows={timingRows}
      departmentId={departmentId}
      showLegacyReport={false}
    />
  );
}

async function renderDayReport(input: {
  session: FacilitySession;
  facilityId: string;
  departmentId: string | null;
  spaceId: string | null;
  definition: string;
  assetId: string | null;
  serviceDate: string | undefined;
  now: Date;
}) {
  const { facilityId, departmentId: requestedDepartmentId, spaceId, definition, now } = input;
  const { facts, model, auditSlots } = await loadOperationalReviewDay({
    client: prisma,
    facilityId,
    serviceDate: input.serviceDate,
    includeRecordAudit: true,
    viewerRole: input.session.role,
    departmentId: requestedDepartmentId,
    now,
  });
  const workOrders = await readWorkOrderActivity({
    session: input.session,
    facilityId,
    departmentIds: !spaceId || model.locations.some((room) => room.spaceId === spaceId) ? model.departmentIds : [],
    spaceId,
    activeDepartmentId: requestedDepartmentId,
    timeZone: model.timezone,
    startServiceDate: model.serviceDate,
    endServiceDate: model.serviceDate,
    now,
  });
  const preventiveMaintenance = await readPreventiveMaintenance({
    session: input.session,
    facilityId,
    departmentIds: preventiveDepartments(model, spaceId),
    spaceId,
    activeDepartmentId: requestedDepartmentId,
    timeZone: model.timezone,
    startServiceDate: model.serviceDate,
    endServiceDate: model.serviceDate,
    now,
  });
  const presentation = presentOperationalReviewDay({
    ...model,
    workOrders: workOrdersOnServiceDate(workOrders, model.serviceDate),
    preventiveMaintenance: preventiveMaintenanceOnServiceDate(
      preventiveMaintenance, model.serviceDate, preventiveDepartments(model, spaceId),
    ),
  }, {
    spaceId,
    todayKey: facts.todayKey,
  });
  const departmentId = facts.departmentId ?? facts.departmentIds[0] ?? "";
  // Today's optional live view rereads Key Point facts. Keep the scoped
  // report if the batch was unavailable or this second read fails.
  const wantsLiveLocations = facts.serviceDate === facts.todayKey && facts.spaces.length > 0;
  const runtime =
    wantsLiveLocations && facts.keyPointHistory !== "unavailable"
      ? await loadRuntimeLocationStates({
          facilityId,
          spaceRefs: facts.spaces.map((space) => ({
            spaceId: space.spaceId,
            departmentId,
            unitId: space.parentUnitId,
            displayName: space.displayLabel,
          })),
          now: facts.now,
          operationalDateKey: facts.serviceDate,
        }).catch(() => null)
      : null;

  const liveLocationsUnavailable = wantsLiveLocations && runtime === null;
  const replayStates = runtime?.states.filter(
    (state) => !spaceId || state.identity.location.spaceId === spaceId,
  ) ?? [];

  const timingRows = await loadTimingAudit({
    facilityId,
    departmentId: requestedDepartmentId,
    fromDateKey: facts.serviceDate,
    toDateKey: facts.serviceDate,
    locationId: spaceId,
    now,
  });

  return (
    <CanonicalReview
      definition={definition}
      assetId={input.assetId}
      facilityZone={model.timezone}
      canOpenBook={canOpenDepartmentBook(input.session)}
      auditSlots={auditSlots}
      timingRows={timingRows}
      departmentId={requestedDepartmentId}
      liveLocationsUnavailable={liveLocationsUnavailable}
      presentation={{
        ...presentation,
        locations:
          replayStates.length > 0
            ? presentReviewLocationsFromRuntime(replayStates)
            : presentation.locations,
      }}
      spaceId={spaceId}
      todayKey={facts.todayKey}
      showLegacyReport={false}
    />
  );
}
