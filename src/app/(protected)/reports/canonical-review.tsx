import Link from "next/link";

import type { AuditRecordSlot } from "@/lib/audit/audit-records";
import type { TimingAuditRow } from "@/lib/audit/timing-audit";
import { EmptyState, PageHeader } from "@/components/design-system";
import { WORK_ORDER_ACTIVITY_EMPTY } from "@/lib/operational-review/historical-work-orders";
import {
  presenceExceptionLabel,
  type OperationalReviewDayPresentation,
  type PresentedCoverageRow,
  type PresentedEvidenceRow,
} from "@/lib/operational-review/present-operational-review-day";

import {
  ReviewCard,
  ReviewCell,
  ReviewCountList,
  ReviewMuted,
  ReviewStatus,
  ReviewTable,
  ReviewTableRow,
} from "./review-layout";
import { RecordReviewDetail } from "./audit-records-panel";
import { TimingAuditPanel } from "./timing-audit-panel";
import { PreventiveMaintenanceReview } from "./preventive-maintenance-review";
import { ReviewDateForm } from "./review-date-form";
import { ReviewModeNav } from "./review-mode-nav";

function evidenceStatusKind(state: PresentedEvidenceRow["state"]) {
  if (state === "not_complete" || state === "overdue") return "alert" as const;
  if (state === "completed_with_corrective_action" || state === "needs_review" || state === "waived") {
    return "progress" as const;
  }
  if (state === "unavailable") return "neutral" as const;
  return "ok" as const;
}

function coverageStatusKind(state: PresentedCoverageRow["state"]) {
  if (state === "uncovered") return "alert" as const;
  if (state === "at_risk") return "progress" as const;
  if (state === "unavailable" || state === "not_confirmed" || state === "not_yet_assigned") return "neutral" as const;
  return "ok" as const;
}

function UnavailableBanner({ message }: { message: string }) {
  return (
    <p className="mb-3 rounded-md border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm text-zinc-800">
      <span className="font-semibold">Historical expectation unavailable. </span>
      {message}
    </p>
  );
}

function EvidenceTable({
  rows,
  caption,
}: {
  rows: PresentedEvidenceRow[];
  caption: string;
}) {
  return (
    <ReviewTable
      caption={caption}
      columns={["Location or equipment", "Requirement", "Window", "Status", "Occurred at", "Details"]}
    >
      {rows.map((row) => (
        <ReviewTableRow key={`${row.requirementKey}-${row.spaceId ?? "none"}`}>
          <ReviewCell>{row.locationLabel}</ReviewCell>
          <ReviewCell>{row.requirementLabel}</ReviewCell>
          <ReviewCell>{row.windowLabel ?? "—"}</ReviewCell>
          <ReviewCell>
            <ReviewStatus kind={evidenceStatusKind(row.state)}>{row.stateLabel}</ReviewStatus>
          </ReviewCell>
          <ReviewCell>{row.occurredAtLabel ?? "—"}</ReviewCell>
          <ReviewCell>
            {row.recordHref || row.recordedLater || row.recordedAtLabel ? (
              <details>
                <summary className="cursor-pointer text-zinc-700 hover:text-zinc-900">View</summary>
                <div className="mt-2 space-y-1 text-xs text-zinc-600">
                  {row.recordedAtLabel ? <p>Recorded at {row.recordedAtLabel}</p> : null}
                  {row.recordedLater ? <p>Recorded later</p> : null}
                  {row.recordHref ? (
                    <Link
                      href={row.recordHref}
                      className="flex min-h-[44px] min-w-[44px] w-fit max-w-full items-center justify-center rounded-md border border-zinc-300 bg-white px-2 py-1 text-center font-medium text-zinc-800 underline underline-offset-2 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      Open Log Book record
                    </Link>
                  ) : null}
                </div>
              </details>
            ) : (
              "—"
            )}
          </ReviewCell>
        </ReviewTableRow>
      ))}
    </ReviewTable>
  );
}

export function CanonicalReview({
  presentation,
  spaceId,
  todayKey,
  definition = "",
  facilityZone,
  auditSlots = null,
  assetId = null,
  canOpenBook = false,
  timingRows: timingResult = null,
  liveLocationsUnavailable = false,
  departmentId = "",
  showLegacyReport = true,
}: {
  presentation: OperationalReviewDayPresentation;
  spaceId: string | null;
  todayKey: string;
  definition?: string;
  facilityZone?: string;
  auditSlots?: readonly AuditRecordSlot[] | null;
  assetId?: string | null;
  canOpenBook?: boolean;
  timingRows?: readonly TimingAuditRow[] | "unavailable" | null;
  liveLocationsUnavailable?: boolean;
  departmentId?: string | null;
  showLegacyReport?: boolean;
}) {
  const timingRows = timingResult === "unavailable" ? null : timingResult;
  const subtitle = presentation.isToday
    ? `${presentation.serviceDateLabel}. This is Audit / Reports for the current service day — live work continues in Run.`
    : `${presentation.serviceDateLabel}. What was supposed to happen, what actually happened, and where the operation differed.`;

  const partialService = presentation.unavailableDomains.find((item) => item.id === "service-partial");
  const serviceRows = presentation.service.cycles.flatMap((cycle) =>
    cycle.milestones.map((milestone, index) => ({
      key: milestone.occurrenceKey ?? `${cycle.stableKey}-${milestone.kindLabel}-${index}`,
      cycleLabel: cycle.periodLabel ? `${cycle.label} (${cycle.periodLabel})` : cycle.label,
      milestone,
    })),
  );

  return (
    <section className="space-y-6" data-testid="canonical-review">
      <PageHeader
        icon="review"
        title="Audit / Reports"
        subtitle={subtitle}
        below={
          <div className="space-y-4">
            <ReviewModeNav
              activeId="review"
              date={presentation.serviceDate}
              spaceId={spaceId}
              showLegacy={showLegacyReport}
            />
            <ReviewDateForm
              start={presentation.serviceDate}
              end={presentation.serviceDate}
              todayKey={todayKey}
              spaceId={spaceId}
              locationOptions={presentation.locationOptions}
              testId="review-date-form"
              definition={definition}
              assetId={assetId}
              auditSlots={departmentId ? auditSlots : null}
            />
          </div>
        }
      />

      {departmentId ? (
        <RecordReviewDetail
          slots={auditSlots}
          departmentId={departmentId}
          definition={definition}
          spaceId={spaceId}
          assetId={assetId}
          canOpenBook={canOpenBook}
          facilityZone={facilityZone}
          from={presentation.serviceDate}
          to={presentation.serviceDate}
        />
      ) : null}

      {presentation.empty ? (
        <EmptyState
          icon="review"
          tone="neutral"
          title="No Audit / Reports items were found for this service day."
        />
      ) : (
        <section className="grid gap-4 lg:grid-cols-2">
          <ReviewCard title="Day summary" testId="review-day-summary">
            {liveLocationsUnavailable ? (
              <p role="status" className="text-sm text-amber-800">Live location status is unavailable.</p>
            ) : null}
            {presentation.quiet && !liveLocationsUnavailable && presentation.summaryItems.length === 0 && presentation.unavailableDomains.length === 0 ? (
              <ReviewMuted>No operational exceptions were identified for this service day.</ReviewMuted>
            ) : (
              <div className="space-y-3">
                {presentation.summaryItems.length > 0 ? (
                  <ReviewCountList items={presentation.summaryItems} />
                ) : null}
                {presentation.unavailableDomains.length > 0 ? (
                  <ReviewCountList items={presentation.unavailableDomains} />
                ) : null}
              </div>
            )}
          </ReviewCard>

          {presentation.isToday ? (
          <ReviewCard
            title="Locations"
            subtitle={liveLocationsUnavailable ? "Room details from this report." : "What is happening in each space today."}
            testId="review-locations"
          >
            {presentation.locations.length === 0 ? (
              <ReviewMuted>No operational spaces matched this filter.</ReviewMuted>
            ) : (
              <ReviewTable
                caption="What happened for this service day"
                columns={["Location", "Happened", "Planned vs actual", "Issues"]}
              >
                {presentation.locations.map((location) => (
                  <ReviewTableRow key={location.spaceId}>
                    <ReviewCell>
                      {location.currentLocationHref ? (
                        <Link href={location.currentLocationHref} className="hover:underline">
                          {location.displayLabel}
                        </Link>
                      ) : (
                        location.displayLabel
                      )}
                      {location.contextLabel ? (
                        <span className="mt-0.5 block text-xs text-zinc-500">
                          {location.contextLabel}
                        </span>
                      ) : null}
                    </ReviewCell>
                    <ReviewCell>
                      {location.happeningLabel ?? location.paceLabel ?? "—"}
                      {location.paceLabel && location.happeningLabel !== location.paceLabel ? (
                        <span className="mt-0.5 block text-xs text-zinc-500">{location.paceLabel}</span>
                      ) : null}
                    </ReviewCell>
                    <ReviewCell>
                      {location.plannedLabel || location.actualLabel
                        ? [location.plannedLabel, location.actualLabel].filter(Boolean).join(" → ")
                        : (location.parentUnitLabel ?? "—")}
                      {location.assignedLabel ? (
                        <span className="mt-0.5 block text-xs text-zinc-500">{location.assignedLabel}</span>
                      ) : null}
                    </ReviewCell>
                    <ReviewCell>
                      <ReviewStatus kind={location.exceptionCount > 0 ? "alert" : location.observedDeficiencyCount ? "progress" : "ok"}>
                        {location.evidenceLabel ?? location.exceptionSummary}
                      </ReviewStatus>
                    </ReviewCell>
                  </ReviewTableRow>
                ))}
              </ReviewTable>
            )}
          </ReviewCard>
          ) : (
            <ReviewCard
              title="Locations"
              subtitle="Past location names come from Record audit, using the snapshot or place-name history."
              testId="review-locations-historical"
            >
              <ReviewMuted>
                This day does not replay today’s room labels. Record audit shows the historical place name.
              </ReviewMuted>
            </ReviewCard>
          )}
        </section>
      )}

      <ReviewCard
        title="Records"
        subtitle="Expected slots and submitted Records for this service day."
        testId="review-evidence"
      >
        {presentation.evidence.unavailableMessage ? (
          <UnavailableBanner message={presentation.evidence.unavailableMessage} />
        ) : null}
        {presentation.evidence.attention.length > 0 ? (
          <EvidenceTable rows={presentation.evidence.attention} caption="Records requiring attention" />
        ) : presentation.evidence.availability.status === "evaluated" &&
          presentation.evidence.completed.length === 0 &&
          presentation.evidence.scheduled.length === 0 ? (
          <ReviewMuted>No record expectations for this service day.</ReviewMuted>
        ) : null}
        {presentation.evidence.scheduled.length > 0 ? (
          <EvidenceTable rows={presentation.evidence.scheduled} caption="Scheduled records" />
        ) : null}
        {presentation.evidence.completed.length > 0 ? (
          <details className={presentation.evidence.attention.length > 0 ? "mt-4" : undefined}>
            <summary className="cursor-pointer text-sm font-medium text-zinc-700">
              Completed records ({presentation.evidence.completed.length})
            </summary>
            <div className="mt-3">
              <EvidenceTable rows={presentation.evidence.completed} caption="Completed records" />
            </div>
          </details>
        ) : null}
      </ReviewCard>

      <section className="grid gap-4 lg:grid-cols-2">
        <ReviewCard
          title="Staffing & Coverage"
          subtitle="Published responsibility versus assigned responsibility."
          testId="review-coverage"
        >
          {presentation.coverage.unavailableMessage ? (
            <UnavailableBanner message={presentation.coverage.unavailableMessage} />
          ) : null}
          {presentation.coverage.assignmentEditLimitation ? (
            <p className="mb-3 rounded-md border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm text-zinc-800">
              {presentation.coverage.assignmentEditLimitation}
            </p>
          ) : null}
          {presentation.coverage.slots.length === 0 &&
          presentation.coverage.availability.status === "evaluated" &&
          !presentation.unavailableDomains.some((item) => item.id === "coverage-interval") &&
          !presentation.coverage.unitHistoryUnavailable &&
          !presentation.coverage.periodTimingUnavailable ? (
            <ReviewMuted>No published coverage expectation for this service day.</ReviewMuted>
          ) : presentation.coverage.slots.length > 0 ? (
            <ReviewTable
              caption="Coverage expectation versus assigned actual"
              columns={["Location", "Cycle", "Role", "Required", "Assigned", "State"]}
            >
              {presentation.coverage.slots.map((row) => (
                <ReviewTableRow key={row.occurrenceKey ?? `${row.departmentId ?? ""}-${row.spaceId ?? row.locationLabel}-${row.roleKey}-${row.cycleStableKey ?? "none"}`}>
                  <ReviewCell>{row.locationLabel}</ReviewCell>
                  <ReviewCell>{row.cycleLabel ?? "—"}</ReviewCell>
                  <ReviewCell>{row.roleLabel}</ReviewCell>
                  <ReviewCell>{row.requiredCount}</ReviewCell>
                  <ReviewCell>{row.state === "unavailable" ? "Unknown" : row.assignedCount}</ReviewCell>
                  <ReviewCell>
                    <ReviewStatus kind={coverageStatusKind(row.state)}>{row.stateLabel}</ReviewStatus>
                  </ReviewCell>
                </ReviewTableRow>
              ))}
            </ReviewTable>
          ) : null}
          {presentation.coverage.observedEpisodes.map((episode) => (
            <p key={episode.id} className="mt-3 text-sm text-zinc-700">
              {episode.note}
            </p>
          ))}
        </ReviewCard>

        <ReviewCard title="Presence" subtitle="Schedule and call-off context only. This is not an attendance record.">
          {presentation.presence.scheduled.length === 0 &&
          presentation.presence.exceptions.length === 0 &&
          !presentation.coverage.scheduleReadUnavailable &&
          !(spaceId && presentation.coverage.assignmentReadUnavailable) ? (
            <ReviewMuted>No schedule or call-off entries for this service day.</ReviewMuted>
          ) : presentation.presence.scheduled.length > 0 || presentation.presence.exceptions.length > 0 ? (
            <ReviewTable caption="Presence context" columns={["Kind", "Person"]}>
              {presentation.presence.scheduled.map((row) => (
                <ReviewTableRow key={row.scheduleEntryId}>
                  <ReviewCell>Scheduled</ReviewCell>
                  <ReviewCell>{row.employeeDisplayName}</ReviewCell>
                </ReviewTableRow>
              ))}
              {presentation.presence.exceptions.map((row) => (
                <ReviewTableRow key={row.overrideId}>
                  <ReviewCell>{presenceExceptionLabel(row.kind)}</ReviewCell>
                  <ReviewCell>{row.employeeDisplayName}</ReviewCell>
                </ReviewTableRow>
              ))}
            </ReviewTable>
          ) : null}
          {presentation.coverage.assignments.length === 0 && presentation.coverage.assignmentReadUnavailable ? null : presentation.coverage.assignments.length > 0 ? (
            <div className="mt-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Assigned responsibility
              </p>
              <ReviewTable caption="Assigned responsibility" columns={["Person", "Role"]}>
                {presentation.coverage.assignments.map((row) => (
                  <ReviewTableRow key={row.id}>
                    <ReviewCell>{row.employeeDisplayName ?? "Unassigned"}</ReviewCell>
                    <ReviewCell>{row.roleKey}</ReviewCell>
                  </ReviewTableRow>
                ))}
              </ReviewTable>
            </div>
          ) : (
            <p className="mt-3 text-sm text-zinc-500">No operational assignments recorded.</p>
          )}
        </ReviewCard>
      </section>

      {timingResult === "unavailable" ? (
        <p role="status" className="text-sm text-amber-800">Operational timing details are unavailable.</p>
      ) : null}
      {timingRows && timingRows.length > 0 ? (
        <TimingAuditPanel rows={timingRows} />
      ) : (
      <ReviewCard
        title="Service"
        subtitle="Date-effective cycles. Recorded Key Points use the timing source effective that service date."
        testId="review-service"
      >
        {presentation.service.unavailableMessage ? (
          <UnavailableBanner message={presentation.service.unavailableMessage} />
        ) : null}
        {partialService ? <p role="status" className="text-sm text-amber-800">{partialService.label}</p> : null}
        {presentation.service.availability.status === "unavailable" ||
        ((timingResult === "unavailable" || partialService) && serviceRows.length === 0) ? null : presentation.service.cycles.length === 0 ? (
          <ReviewMuted>No service cycles were effective for this date.</ReviewMuted>
        ) : serviceRows.length === 0 ? (
          <ReviewMuted>No milestones configured for this cycle.</ReviewMuted>
        ) : (
          <ReviewTable
            caption="Service milestones"
            columns={["Cycle", "Key Point", "Expected", "Actual", "Status"]}
          >
            {serviceRows.map((row) => (
              <ReviewTableRow key={row.key}>
                <ReviewCell>{row.cycleLabel}</ReviewCell>
                <ReviewCell>{row.milestone.kindLabel}</ReviewCell>
                <ReviewCell>{row.milestone.expectedTimeLabel ?? "—"}</ReviewCell>
                <ReviewCell>
                  {row.milestone.actualTimeLabel ?? "—"}
                  {row.milestone.enteredTimeLabel ? (
                    <span className="block text-xs text-zinc-500">Entered {row.milestone.enteredTimeLabel}</span>
                  ) : null}
                </ReviewCell>
                <ReviewCell>
                  <ReviewStatus
                    kind={
                      row.milestone.varianceLabel?.includes("late")
                        ? "alert"
                        : row.milestone.missing
                          ? "alert"
                          : "ok"
                    }
                  >
                    {row.milestone.varianceLabel ??
                      (row.milestone.planOnly
                        ? "Plan only"
                        : row.milestone.pending
                        ? "Pending"
                        : row.milestone.actualTimeLabel
                        ? "Recorded"
                        : row.milestone.required
                          ? "Not recorded"
                          : "Not required")}
                  </ReviewStatus>
                </ReviewCell>
              </ReviewTableRow>
            ))}
          </ReviewTable>
        )}
      </ReviewCard>
      )}

      {presentation.menu.unavailableMessage || presentation.menu.rows.length > 0 ? (
        <ReviewCard
          title="Menu"
          subtitle="Expected service occurrences versus configured Menu content."
          testId="review-menu"
        >
          {presentation.menu.unavailableMessage ? (
            <UnavailableBanner message={presentation.menu.unavailableMessage} />
          ) : (
            <ul className="space-y-4" data-testid="review-menu-findings">
              {presentation.menu.rows.map((row, index) => (
                <li
                  key={`${row.code}-${row.spaceId ?? "none"}-${row.cycleLabel}-${row.menuName ?? "none"}-${index}`}
                  className="space-y-1"
                >
                  <p className="text-sm font-semibold text-zinc-900">
                    {row.locationLabel} · {row.cycleLabel}
                  </p>
                  <p className="text-sm text-zinc-700">{row.message}</p>
                  {row.peerNames.length > 0 ? (
                    <p className="text-sm text-zinc-600">{row.peerNames.join(" · ")}</p>
                  ) : null}
                  <p>
                    <Link href={row.href} className="text-sm underline underline-offset-2">
                      {row.hrefLabel}
                    </Link>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </ReviewCard>
      ) : null}

      {presentation.workOrders ? (
        <ReviewCard
          title="Work Orders"
          subtitle="Requests, recorded statuses, and closures in this period."
          testId="review-work-orders"
        >
          {presentation.workOrders.status === "unavailable" && presentation.workOrders.message ? (
            <p role="status" className="text-sm text-amber-800">{presentation.workOrders.message}</p>
          ) : null}
          {presentation.workOrders.status === "withheld" && presentation.workOrders.message ? (
            <ReviewMuted>{presentation.workOrders.message}</ReviewMuted>
          ) : null}
          {presentation.workOrders.status === "evaluated" && presentation.workOrders.rows.length === 0 ? (
            <ReviewMuted>{WORK_ORDER_ACTIVITY_EMPTY}</ReviewMuted>
          ) : null}
          {presentation.workOrders.rows.length > 0 ? (
            <ul className="space-y-2 text-sm text-zinc-800">
              {presentation.workOrders.rows.map((row) => (
                <li key={row.id}>
                  {row.href ? (
                    <Link href={row.href} className="font-medium underline underline-offset-2">
                      {row.repairCode}
                    </Link>
                  ) : (
                    <span className="font-medium">{row.repairCode}</span>
                  )}
                  {` ${row.title} ${row.kindLabel}${row.atLabel ? ` ${row.atLabel}` : ""} · ${row.locationLabel}`}
                  {row.attribution ? <span className="mt-0.5 block text-xs text-zinc-500">{row.attribution}</span> : null}
                  {row.detail ? <span className="mt-0.5 block text-zinc-600">{row.detail}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {presentation.workOrders.limitation ? (
            <p className="mt-3 text-xs text-zinc-500">{presentation.workOrders.limitation}</p>
          ) : null}
        </ReviewCard>
      ) : null}

      <PreventiveMaintenanceReview data={presentation.preventiveMaintenance} />

      {presentation.assets.rows.length > 0 ? (
        <ReviewCard title="Asset impact" subtitle="Issues that affected operation that day." testId="review-assets">
          <ReviewTable caption="Asset operational impacts" columns={["Impact", "Location", "Observed", "Record"]}>
            {presentation.assets.rows.map((row) => (
              <ReviewTableRow key={row.issueId}>
                <ReviewCell>{row.impactLabel}</ReviewCell>
                <ReviewCell>{row.locationLabel || "—"}</ReviewCell>
                <ReviewCell>{row.observedAtLabel || "—"}</ReviewCell>
                <ReviewCell>
                  <Link href={row.href} className="underline underline-offset-2">
                    Asset issue
                  </Link>
                </ReviewCell>
              </ReviewTableRow>
            ))}
          </ReviewTable>
        </ReviewCard>
      ) : null}
    </section>
  );
}
