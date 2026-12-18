import Link from "next/link";

import { PREVENTIVE_MAINTENANCE_EMPTY } from "@/lib/operational-review/historical-preventive-maintenance";
import {
  preventiveMaintenanceActivityLabel,
  type PresentedPreventiveMaintenance,
} from "@/lib/operational-review/present-operational-review-day";

import { ReviewCard, ReviewMuted } from "./review-layout";

/** Read-only Preventive Maintenance section. It does not complete, skip, or generate a Work Order. */
export function PreventiveMaintenanceReview({
  data,
}: {
  data: PresentedPreventiveMaintenance | null;
}) {
  if (!data) return null;
  return (
    <ReviewCard
      title="Preventive maintenance"
      subtitle="Stored checks on the day they were scheduled."
      testId="review-preventive-maintenance"
    >
      {data.status === "unavailable" && data.message ? (
        <p role="status" className="text-sm text-amber-800">{data.message}</p>
      ) : null}
      {data.status === "withheld" && data.message ? (
        <ReviewMuted>{data.message}</ReviewMuted>
      ) : null}
      {data.status === "evaluated" && data.distinctCount > 0 ? (
        <p className="text-sm text-zinc-800">{preventiveMaintenanceActivityLabel(data)}</p>
      ) : null}
      {data.status === "evaluated" && data.rows.length === 0 ? (
        <ReviewMuted>{PREVENTIVE_MAINTENANCE_EMPTY}</ReviewMuted>
      ) : null}
      {data.rows.length > 0 ? (
        <ul className="space-y-2 text-sm text-zinc-800">
          {data.rows.map((row) => (
            <li key={row.occurrenceKey}>
              <span className="font-medium">{row.label}</span>
              {` · ${row.outcomeLabel}${row.outcomeAtLabel ? ` ${row.outcomeAtLabel}` : ""} · ${row.locationLabel}`}
              {row.scheduledDateLabel ? (
                <span className="mt-0.5 block text-zinc-600">Scheduled {row.scheduledDateLabel}</span>
              ) : null}
              {row.reason ? <span className="mt-0.5 block text-zinc-600">{row.reason}</span> : null}
              {row.disclosure ? <span className="mt-0.5 block text-zinc-600">{row.disclosure}</span> : null}
              {row.href ? (
                <span className="mt-0.5 block">
                  <Link href={row.href} className="underline underline-offset-2">
                    View Work Order
                  </Link>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {data.limitation ? (
        <p className="mt-3 text-xs text-zinc-500">{data.limitation}</p>
      ) : null}
    </ReviewCard>
  );
}
