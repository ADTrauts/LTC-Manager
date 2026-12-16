/**
 * Audit / Reports. Day Locations replay Runtime Location State answers (step 22).
 * Historical evidence / coverage / service tables stay the day record. See
 * docs/department-administration/14_RUN_SURFACE_REFERENCE_FREEZE.md
 */
import { cookies } from "next/headers";
import { unstable_noStore as noStore } from "next/cache";
import { redirect } from "next/navigation";

import { scopeAuditSlots } from "@/lib/audit/audit-records";
import { loadAuditOperationalRecords } from "@/lib/audit/load-audit-records";
import { loadOperationalTimingAudit } from "@/lib/audit/load-timing-audit";
import type { AuditRecordSlot } from "@/lib/audit/audit-records";
import type { TimingAuditRow } from "@/lib/audit/timing-audit";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { getSession } from "@/lib/auth";
import {
  loadOperationalReviewDay,
  loadOperationalReviewRange,
  presentOperationalReviewDay,
  presentOperationalReviewRange,
} from "@/lib/operational-review";
import { runWithSharedEvidenceSnapshot } from "@/lib/operational-review/evidence-snapshot";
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
  }>;
};

async function loadRecordAudit(input: {
  facilityId: string;
  departmentId: string | null;
  fromDateKey: string;
  toDateKey: string;
  catalogStableKey: string;
}): Promise<AuditRecordSlot[] | null> {
  if (!input.departmentId || !input.catalogStableKey) return null;
  try {
    const result = await loadAuditOperationalRecords(prisma, {
      facilityId: input.facilityId,
      departmentId: input.departmentId,
      fromDateKey: input.fromDateKey,
      toDateKey: input.toDateKey,
      catalogStableKey: input.catalogStableKey,
    });
    return result.slots;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2021") {
      return null;
    }
    throw error;
  }
}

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
  const spaceId = params.spaceId?.trim() || null;
  const definition = params.definition?.trim() || "";

  if (rangeMode) {
    return runWithSharedEvidenceSnapshot(() => renderRangeReport({
      facilityId,
      departmentId: deptNav.activeDepartmentId,
      spaceId,
      definition,
      start: params.start,
      end: params.end,
      now,
    }));
  }

  return runWithSharedEvidenceSnapshot(() => renderDayReport({
    facilityId,
    departmentId: deptNav.activeDepartmentId,
    spaceId,
    definition,
    serviceDate: params.date || start || end || undefined,
    now,
  }));
}

async function renderRangeReport(input: {
  facilityId: string;
  departmentId: string | null;
  spaceId: string | null;
  definition: string;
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
        validationMessage={loaded.validation.message}
        showLegacyReport={false}
      />
    );
  }
  const [auditSlots, timingRows] = await Promise.all([
    loadRecordAudit({
      facilityId,
      departmentId,
      fromDateKey: loaded.model.startServiceDate,
      toDateKey: loaded.model.endServiceDate,
      catalogStableKey: definition,
    }),
    loadTimingAudit({
      facilityId,
      departmentId,
      fromDateKey: loaded.model.startServiceDate,
      toDateKey: loaded.model.endServiceDate,
      locationId: spaceId,
      now,
    }),
  ]);
  return (
    <CanonicalRangeReview
      presentation={presentOperationalReviewRange(loaded.model, { spaceId, definition })}
      spaceId={spaceId}
      start={loaded.model.startServiceDate}
      end={loaded.model.endServiceDate}
      todayKey={loaded.model.todayKey}
      definition={definition}
      auditSlots={auditSlots ? scopeAuditSlots(auditSlots, spaceId) : null}
      timingRows={timingRows}
      departmentId={departmentId}
      showLegacyReport={false}
    />
  );
}

async function renderDayReport(input: {
  facilityId: string;
  departmentId: string | null;
  spaceId: string | null;
  definition: string;
  serviceDate: string | undefined;
  now: Date;
}) {
  const { facilityId, departmentId: requestedDepartmentId, spaceId, definition, now } = input;
  const { facts, model } = await loadOperationalReviewDay({
    client: prisma,
    facilityId,
    serviceDate: input.serviceDate,
    departmentId: requestedDepartmentId,
    now,
  });
  const presentation = presentOperationalReviewDay(model, {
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

  const [auditSlots, timingRows] = await Promise.all([
    loadRecordAudit({
      facilityId,
      departmentId: requestedDepartmentId,
      fromDateKey: facts.serviceDate,
      toDateKey: facts.serviceDate,
      catalogStableKey: definition,
    }),
    loadTimingAudit({
      facilityId,
      departmentId: requestedDepartmentId,
      fromDateKey: facts.serviceDate,
      toDateKey: facts.serviceDate,
      locationId: spaceId,
      now,
    }),
  ]);

  return (
    <CanonicalReview
      definition={definition}
      auditSlots={auditSlots ? scopeAuditSlots(auditSlots, spaceId) : null}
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
