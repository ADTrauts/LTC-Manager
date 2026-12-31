import Link from "next/link";

import type { AuditRecordSlot } from "@/lib/audit/audit-records";
import type { TimingAuditRow } from "@/lib/audit/timing-audit";
import { EmptyState, PageHeader } from "@/components/design-system";
import { WORK_ORDER_ACTIVITY_EMPTY } from "@/lib/operational-review/historical-work-orders";
import { workOrderActivityLabel } from "@/lib/operational-review/present-operational-review-day";
import type { OperationalReviewRangePresentation } from "@/lib/operational-review/present-operational-review-range";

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

export function CanonicalRangeReview({
  presentation,
  spaceId,
  start,
  end,
  todayKey,
  validationMessage,
  definition = "",
  facilityZone,
  auditSlots = null,
  assetId = null,
  canOpenBook = false,
  timingRows: timingResult = null,
  departmentId = "",
  showLegacyReport = true,
}: {
  presentation: OperationalReviewRangePresentation | null;
  spaceId: string | null;
  start: string;
  end: string;
  todayKey: string;
  validationMessage?: string | null;
  definition?: string;
  facilityZone?: string;
  auditSlots?: readonly AuditRecordSlot[] | null;
  assetId?: string | null;
  canOpenBook?: boolean;
  timingRows?: readonly TimingAuditRow[] | "unavailable" | null;
  departmentId?: string | null;
  showLegacyReport?: boolean;
}) {
  const timingRows = timingResult === "unavailable" ? null : timingResult;
  const locationOptions = presentation?.locationOptions ?? [];
  return (
    <section className="space-y-6" data-testid="canonical-range-review">
      <PageHeader
        icon="review"
        title="Audit / Reports"
        subtitle={
          presentation
            ? `${presentation.rangeLabel}. Exception patterns across independently evaluated service days.`
            : "Select an inclusive facility service-date range. Each day is evaluated on its own historical configuration."
        }
        below={
          <div className="space-y-4">
            <ReviewModeNav
              activeId="review"
              date={end || todayKey}
              spaceId={spaceId}
              showLegacy={showLegacyReport}
            />
            <ReviewDateForm
              start={start}
              end={end}
              todayKey={todayKey}
              spaceId={spaceId}
              locationOptions={locationOptions}
              testId="review-range-form"
              definition={definition}
              assetId={assetId}
              auditSlots={departmentId ? auditSlots : null}
            />
          </div>
        }
      />

      {presentation && departmentId ? (
        <RecordReviewDetail
          slots={auditSlots}
          departmentId={departmentId}
          definition={definition}
          spaceId={spaceId}
          assetId={assetId}
          canOpenBook={canOpenBook}
          facilityZone={facilityZone}
          from={start}
          to={end}
        />
      ) : null}

      {timingResult === "unavailable" ? (
        <p role="status" className="text-sm text-amber-800">Operational timing details are unavailable.</p>
      ) : null}
      {timingRows && timingRows.length > 0 ? <TimingAuditPanel rows={timingRows} /> : null}

      {validationMessage ? (
        <p
          className="rounded-md border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm text-zinc-800"
          data-testid="review-range-validation"
        >
          {validationMessage}
        </p>
      ) : null}

      {presentation ? (
        <>
          <section className="grid gap-4 lg:grid-cols-2">
            <ReviewCard title="Range summary" testId="review-range-summary">
              {presentation.empty ? (
                <EmptyState
                  icon="review"
                  tone="neutral"
                  title="No Audit / Reports items were found for this date range."
                />
              ) : presentation.quiet && presentation.summaryItems.length === 0 ? (
                <ReviewMuted>No operational exceptions were identified for this date range.</ReviewMuted>
              ) : (
                <div className="space-y-3">
                  {presentation.summaryItems.length > 0 ? (
                    <ReviewCountList items={presentation.summaryItems} />
                  ) : null}
                  {presentation.unavailableItems.length > 0 ? (
                    <ReviewCountList items={presentation.unavailableItems} />
                  ) : null}
                </div>
              )}
              {presentation.evidenceEvaluated ? (
                <p className="mt-3 text-sm text-zinc-600">{presentation.evidenceEvaluated}</p>
              ) : null}
            </ReviewCard>

            <ReviewCard
              title="Service days"
              subtitle="Each service day uses its own date-effective configuration."
              testId="review-range-days"
            >
              <ReviewTable caption="Service days" columns={["Service date", "Exceptions"]}>
                {presentation.days.map((day) => (
                  <ReviewTableRow key={day.serviceDate}>
                    <ReviewCell>
                      <Link
                        href={day.href}
                        className="flex min-h-[44px] min-w-[44px] w-fit max-w-full items-center font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2"
                      >
                        {day.serviceDateLabel}
                      </Link>
                    </ReviewCell>
                    <ReviewCell>
                      <ReviewStatus
                        kind={
                          day.empty
                            ? "neutral"
                            : day.quiet && day.unavailableLabels.length === 0
                              ? "ok"
                              : "alert"
                        }
                      >
                        {day.empty
                          ? "No Audit / Reports items"
                          : day.quiet && day.unavailableLabels.length === 0
                            ? "No exceptions"
                            : [...day.exceptionLabels, ...day.unavailableLabels].join(" · ") ||
                              "Open day"}
                      </ReviewStatus>
                    </ReviewCell>
                  </ReviewTableRow>
                ))}
              </ReviewTable>
            </ReviewCard>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <ReviewCard
              title="Records"
              subtitle="Repeated factual exceptions across the range."
              testId="review-range-evidence"
            >
              {presentation.repeatedEvidence.length > 0 ? (
                <ReviewTable caption="Repeated record exceptions" columns={["Requirement", "Missed days"]}>
                  {presentation.repeatedEvidence.map((row) => (
                    <ReviewTableRow key={row.id}>
                      <ReviewCell>
                        <Link href={row.href} className="hover:underline">
                          {row.label}
                        </Link>
                      </ReviewCell>
                      <ReviewCell>
                        <ReviewStatus kind="alert">{row.missedDays}</ReviewStatus>
                      </ReviewCell>
                    </ReviewTableRow>
                  ))}
                </ReviewTable>
              ) : (
                <ReviewMuted>
                  No repeated record exceptions in this range. Open a service day for detail.
                </ReviewMuted>
              )}
            </ReviewCard>

            <ReviewCard
              title="Staffing & Coverage"
              subtitle="Published responsibility versus operational assignment. Schedule is presence only."
              testId="review-range-coverage"
            >
              {presentation.presentedDays.some((day) =>
                day.coverage.scheduleReadUnavailable || (spaceId && day.coverage.assignmentReadUnavailable),
              ) ? null : (
              <ReviewCountList
                items={[
                  {
                    id: "scheduled",
                    name: "Scheduled presence entries",
                    count: presentation.presence.scheduledCount,
                    label: `${presentation.presence.scheduledCount} scheduled presence entries`,
                  },
                  {
                    id: "overrides",
                    name: "Call-off and override events",
                    count: presentation.presence.exceptionCount,
                    label: `${presentation.presence.exceptionCount} call-off and override events`,
                  },
                ]}
              />
              )}
              {presentation.presentedDays.flatMap((day) => day.coverage.observedEpisodes).map((episode) => (
                <p key={episode.id} className="mt-3 text-sm text-zinc-700">{episode.note}</p>
              ))}
              <p className="mt-3 text-xs text-zinc-500">This is not an attendance record.</p>
            </ReviewCard>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            {timingResult === "unavailable" || timingRows?.length ||
            presentation.unavailableItems.some((item) =>
              item.id === "service-unavailable-days" || item.id === "service-partial",
            ) ? null : (
            <ReviewCard
              title="Service"
              subtitle="Service timing is evaluated per day from the cycle version effective that date."
              testId="review-range-service"
            >
              <ReviewMuted>
                Open a service day when this range has no Key Point or legacy milestone rows.
              </ReviewMuted>
            </ReviewCard>
            )}

            {presentation.assets.impactCount > 0 ? (
              <ReviewCard title="Asset impact" testId="review-range-assets">
                <ReviewCountList
                  items={[
                    {
                      id: "asset-impacts",
                      name: "Operational impacts",
                      count: presentation.assets.impactCount,
                      label: `${presentation.assets.impactCount} operational impacts`,
                    },
                    {
                      id: "asset-days",
                      name: "Service days with impact",
                      count: presentation.assets.impactDays,
                      label: `${presentation.assets.impactDays} service days with impact`,
                    },
                  ]}
                />
              </ReviewCard>
            ) : (
              <ReviewCard title="Asset impact">
                <ReviewMuted>No operational asset impacts in this range.</ReviewMuted>
              </ReviewCard>
            )}
            {presentation.workOrders ? (
              <ReviewCard
                title="Work Orders"
                subtitle="Recorded activity across these service days. Daily counts are not added together."
                testId="review-range-work-orders"
              >
                {presentation.workOrders.status === "unavailable" && presentation.workOrders.message ? (
                  <p role="status" className="text-sm text-amber-800">{presentation.workOrders.message}</p>
                ) : null}
                {presentation.workOrders.status === "withheld" && presentation.workOrders.message ? (
                  <ReviewMuted>{presentation.workOrders.message}</ReviewMuted>
                ) : null}
                {presentation.workOrders.distinctCount > 0 ? (
                  <p className="text-sm text-zinc-800">{workOrderActivityLabel(presentation.workOrders)}</p>
                ) : null}
                {presentation.workOrders.status === "evaluated" && presentation.workOrders.rows.length === 0 ? (
                  <ReviewMuted>{WORK_ORDER_ACTIVITY_EMPTY}</ReviewMuted>
                ) : null}
                {presentation.presentedDays.some((day) => (day.workOrders?.rows.length ?? 0) > 0) ? (
                  <ul className="mt-3 space-y-2 text-sm text-zinc-800">
                    {presentation.presentedDays.flatMap((day) => {
                      const dayHref = presentation.days.find((row) => row.serviceDate === day.serviceDate)?.href
                        ?? `/reports?date=${day.serviceDate}`;
                      return (day.workOrders?.rows ?? []).map((row) => (
                        <li key={`${day.serviceDate}:${row.id}`}>
                          <Link href={dayHref} className="font-medium hover:underline">
                            {day.serviceDateLabel}
                          </Link>
                          {": "}
                          {row.href ? (
                            <Link href={row.href} className="underline underline-offset-2">
                              {row.repairCode}
                            </Link>
                          ) : (
                            <span className="font-medium">{row.repairCode}</span>
                          )}
                          {` ${row.title} ${row.kindLabel}${row.atLabel ? ` ${row.atLabel}` : ""}`}
                        </li>
                      ));
                    })}
                  </ul>
                ) : null}
                {presentation.workOrders.limitation ? (
                  <p className="mt-3 text-xs text-zinc-500">{presentation.workOrders.limitation}</p>
                ) : null}
              </ReviewCard>
            ) : null}
            <PreventiveMaintenanceReview data={presentation.preventiveMaintenance} />
          </section>
        </>
      ) : null}
    </section>
  );
}
