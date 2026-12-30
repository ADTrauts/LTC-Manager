import { recordExportSearchParams, scopeAuditSlots, type AuditRecordSlot } from "@/lib/audit/audit-records";
import { complianceRows, followUpReading, isException } from "@/lib/compliance-report/compose-compliance-report";

import { createRecordWaiverAction } from "./waiver-action";
import { ReviewCard, ReviewCell, ReviewStatus, ReviewTable, ReviewTableRow } from "./review-layout";

function statusKind(state: AuditRecordSlot["slotState"]) {
  if (state === "NOT_COMPLETE" || state === "NEEDS_REVIEW") return "alert" as const;
  if (state === "WAIVED" || state === "COMPLETE_WITH_CORRECTIVE_ACTION" || state === "OVERDUE") {
    return "progress" as const;
  }
  if (state === "COMPLETE") return "ok" as const;
  return "neutral" as const;
}

function AnswerList({ answers }: { answers: ReturnType<typeof complianceRows>[number]["responses"] }) {
  if (!answers.length) return null;
  // Row keys are opaque. Assign a readable ordinal in saved report order within each group.
  const groupRows = new Map<string, Map<string, number>>();
  return (
    <details className="mt-1">
      <summary className="text-sm font-medium text-teal-800">
        {answers.length === 1 ? "View answer" : `All ${answers.length} answers`}
      </summary>
      <dl className="divide-y divide-slate-200 text-sm">
        {answers.map((answer, index) => {
          let rowLabel = "";
          if (answer.group && answer.row) {
            const ids = groupRows.get(answer.group) ?? new Map<string, number>();
            if (!ids.has(answer.row)) ids.set(answer.row, ids.size + 1);
            groupRows.set(answer.group, ids);
            rowLabel = `Row ${ids.get(answer.row)}`;
          }
          return (
            <div className="py-2" key={index}>
              <dt className="records-muted">
                {[answer.section, answer.group, rowLabel, answer.field].filter(Boolean).join(" · ")}
              </dt>
              <dd className="font-medium">
                {answer.notApplicable ? "N/A" : answer.response ? [answer.response, answer.unit].filter(Boolean).join(" ") : "No answer"}
                {answer.outOfStandard ? <span className="block text-amber-900">{answer.critical ? "Critical finding" : "Flagged"}</span> : null}
              </dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}

export function AuditRecordsPanel({
  slots,
  departmentId,
  exportHref,
  canOpenBook = false,
  facilityZone = "UTC",
}: {
  slots: readonly AuditRecordSlot[];
  departmentId: string;
  exportHref?: string | null;
  canOpenBook?: boolean;
  facilityZone?: string;
}) {
  const rows = complianceRows(slots);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: facilityZone, month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  function stamp(raw: string | null | undefined) {
    if (!raw || !Number.isFinite(Date.parse(raw))) return null;
    return <time className="records-muted block text-xs" dateTime={raw}>{clock.format(new Date(raw))}</time>;
  }
  const groups = [
    ["Expected", rows.filter((r) => r.countedAsScheduled)],
    ["Completed", rows.filter((r) => r.countedAsCompleted)],
    ["Missed", rows.filter((r) => r.countedAsMissed)],
    ["Waived", rows.filter((r) => r.slot.slotState === "WAIVED")],
    ["Exceptions", rows.filter(isException)],
    ["Needs review", rows.filter((r) => r.slot.slotState === "NEEDS_REVIEW")],
    ["Corrective action", rows.filter((r) => r.slot.slotState === "COMPLETE_WITH_CORRECTIVE_ACTION")],
    ["Overdue", rows.filter((r) => r.slot.slotState === "OVERDUE")],
    ["Due now", rows.filter((r) => r.slot.slotState === "DUE")],
    ["Upcoming", rows.filter((r) => r.slot.slotState === "UPCOMING")],
    ["Schedule unavailable", rows.filter((r) => r.slot.slotState === "UNAVAILABLE")],
  ] as const;
  // The same requirement key can occur in more than one dated source.
  const ids = new Map(rows.map(({ slot }, i) => [slot, `audit-row-${i}`]));
  const waiveable = slots.filter((slot) => slot.slotState === "NOT_COMPLETE" && slot.waiverAllowed);
  return (
    <div className="records-ui records-audit">
    <ReviewCard
      title="Record audit"
      subtitle="Open a total to find its checks. Completed checks can also have exceptions. Rechecks stay with the original entry."
      testId="record-audit"
    >
      {rows.length > 0 ? (
        <div className="mb-3 space-y-2 text-sm">
          {rows.some((row) => row.slot.slotState === "UNAVAILABLE") ? (
            <p role="status">Partial results. Checks with unavailable schedules are excluded from totals.</p>
          ) : null}
          <div className="records-totals flex flex-wrap items-start gap-2">
            {groups.map(([label, list]) => list.length ? (
              <details key={label} className="text-sm">
                <summary className="cursor-pointer">{label} <strong>{list.length}</strong></summary>
                <ul className="mb-2 max-h-56 divide-y divide-slate-200 overflow-auto">
                  {list.map(({ slot, statusLabel }) => (
                    <li key={ids.get(slot)}>
                      <a href={`#${ids.get(slot)}`} className="underline">
                        {slot.serviceDate} · {slot.placeLabel || slot.definitionLabel} · {slot.windowStartLocal || slot.slotLabel || slot.cycleStableKey || "Check"} · {statusLabel}
                      </a>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null)}
          </div>
        </div>
      ) : null}
      {exportHref && rows.length ? (
        <p className="mb-3 flex flex-wrap gap-3 text-sm">
          <a href={`${exportHref}&format=pdf`} className="records-secondary">
            PDF report
          </a>
          <a href={`${exportHref}&format=xlsx`} className="records-secondary">
            Excel workbook
          </a>
          <a href={`${exportHref}&format=csv&mode=slots`} className="records-secondary">
            CSV records
          </a>
          {!slots.some((slot) => slot.slotState === "UNAVAILABLE") ? (
            <a href={`${exportHref}&format=csv&mode=responses`} className="records-secondary">
              CSV responses
            </a>
          ) : null}
        </p>
      ) : null}
      {exportHref && rows.length ? (
        <p className="mb-3 text-xs text-zinc-500">PDF packets cover up to 93 service days. Excel and CSV cover a longer range.</p>
      ) : null}
      {slots.length === 0 ? (
        <p className="text-sm text-zinc-600">No scheduled checks match this form and target for the selected dates.</p>
      ) : (
        <ReviewTable
          caption="Record audit"
          columns={["Date", "Location", "Form", "Window", "Status", "Value", "Recorded", "Follow-up"]}
        >
          {rows.map(({ slot, statusLabel, responses }) => (
            <ReviewTableRow key={ids.get(slot)}>
              <ReviewCell>
                <span id={ids.get(slot)} className="scroll-mt-28 target:font-bold">{slot.serviceDate}</span>
                {canOpenBook && slot.record ? (
                  <a className="mt-1 block underline" href={`/staffing/log-book/${encodeURIComponent(slot.record.id)}`}>Open record</a>
                ) : null}
              </ReviewCell>
              <ReviewCell>
                {slot.placeLabel ?? (slot.unitId ? "Unit assignment" : "Department assignment")}
                {slot.placeLabelCertainty === "CURRENT_LABEL" ? (
                  <span className="mt-1 block text-xs text-zinc-500">Current label. Earlier name was not tracked.</span>
                ) : null}
              </ReviewCell>
              <ReviewCell>{slot.definitionLabel}
                <span className="mt-1 block text-xs">{slot.recordForm} · v{slot.record?.templateVersion ?? slot.catalogVersion}</span>
              </ReviewCell>
              <ReviewCell>
                {slot.slotLabel ?? slot.cycleStableKey ?? "—"}
                <span className="block">{[slot.windowStartLocal, slot.windowEndLocal].filter(Boolean).join("–")}</span>
              </ReviewCell>
              <ReviewCell>
                <ReviewStatus kind={statusKind(slot.slotState)}>{statusLabel}</ReviewStatus>
              </ReviewCell>
              <ReviewCell>
                {slot.record?.valueNumber != null
                  ? [slot.record.valueNumber, slot.record.unit].filter((v) => v !== "" && v != null).join(" ")
                  : slot.record?.valueText ?? "—"}
                {slot.record?.outOfStandard ? <span className="mt-1 block text-xs font-semibold text-amber-900">Flagged</span> : null}
                {slot.inspection ? (
                  <span className="mt-1 block text-sm">
                    {slot.inspection.percentage == null ? "No score" : `${slot.inspection.percentage}%`}
                    {slot.inspection.outcome === "FAIL" ? " · Failed" : slot.inspection.outcome === "PASS" ? " · Passed" : ""}
                  </span>
                ) : null}
                <AnswerList answers={responses} />
                {slot.record?.correctiveActionText ? (
                  <span className="mt-1 block text-sm"><strong>Action taken</strong> · {slot.record.correctiveActionText}</span>
                ) : null}
                {slot.corrections[0] ? (
                  <span className="mt-1 block text-xs">
                    Corrected from {slot.corrections[0].previousValue}. {slot.corrections[0].reason}
                  </span>
                ) : null}
                {slot.waiver ? <span className="mt-1 block text-xs">{slot.waiver.reason}</span> : null}
              </ReviewCell>
              <ReviewCell>
                {slot.record?.recordedByLabel ?? slot.waiver?.actorLabel ?? "—"}
                {stamp(slot.record?.recordedAt ?? slot.waiver?.recordedAt)}
              </ReviewCell>
              <ReviewCell>
                {slot.followUps.length ? slot.followUps.map((row) => (
                  <span key={row.id} className="block">
                    {canOpenBook ? <a href={`/staffing/log-book/${encodeURIComponent(row.id)}`} className="underline">Recheck</a> : "Recheck"}
                    {" · "}{followUpReading(row)}
                    {row.outOfStandard ? <span className="block text-xs text-amber-900">Flagged</span> : null}
                    {stamp(row.recordedAt)}
                  </span>
                )) : "—"}
              </ReviewCell>
            </ReviewTableRow>
          ))}
        </ReviewTable>
      )}
      {waiveable.length > 0 ? (
        <form action={createRecordWaiverAction} className="mt-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="departmentId" value={departmentId} />
          <label className="min-w-0 max-w-full space-y-1 text-sm">
            <span className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Waive slot
            </span>
            <select className="app-input w-full min-w-0 max-w-full" name="slot">
              {waiveable.map((slot) => (
                <option
                  key={slot.requirementKey}
                  value={JSON.stringify({
                    logAttachmentId: slot.requirementSegmentId,
                    operationalDateKey: slot.serviceDate,
                    requirementKey: slot.requirementKey,
                  })}
                >
                  {slot.serviceDate} {slot.placeLabel ?? slot.definitionLabel} {slot.slotLabel ?? slot.cycleStableKey} {slot.windowStartLocal ?? ""}
                </option>
              ))}
            </select>
          </label>
          <label className="min-w-0 max-w-full space-y-1 text-sm">
            <span className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">Reason</span>
            <input className="app-input" name="reason" required />
          </label>
          <button type="submit" className="app-button bg-zinc-900 text-white hover:bg-zinc-700">
            Record waiver
          </button>
        </form>
      ) : null}
    </ReviewCard>
    </div>
  );
}

export function RecordReviewDetail({
  slots, departmentId, definition, from, to, assetId, spaceId, canOpenBook,
  facilityZone,
}: {
  slots: readonly AuditRecordSlot[] | null;
  departmentId: string;
  definition: string;
  from: string;
  to: string;
  assetId: string | null;
  spaceId: string | null;
  canOpenBook: boolean;
  facilityZone?: string;
}) {
  const params = new URLSearchParams({ department: departmentId, from, to });
  if (spaceId) params.set("spaceId", spaceId);
  if (assetId) params.set("assetId", assetId);
  const scoped = slots && scopeAuditSlots(slots.filter((s) => s.departmentId === departmentId &&
    (!definition || s.catalogStableKey === definition)), spaceId, assetId);
  const conflict = Boolean(spaceId && assetId);
  return (
    <section className="records-ui min-w-0 space-y-3 text-sm" aria-label="Record detail">
      {canOpenBook ? (
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <a className="records-secondary" href={`/staffing/log-book?kind=events&${params}`}>As-needed entries and CSV</a>
          {spaceId ? <a className="records-secondary" href={`/staffing/log-book?${params}`}>Recorded in this room</a> : null}
          <span className="text-zinc-600">Log Book uses these dates and saved targets across all forms.</span>
        </p>
      ) : null}
      {conflict ? <p role="status">Choose one assignment target for scheduled checks. Log Book can show equipment recorded in a room.</p>
        : scoped === null ? <p role="status">Scheduled record details are unavailable.</p>
        : definition || assetId ? (
          <AuditRecordsPanel
            slots={scoped}
            facilityZone={facilityZone}
            canOpenBook={canOpenBook}
            departmentId={departmentId}
            exportHref={definition ? `/reports/export?${recordExportSearchParams({
              departmentId, definition, from, to, spaceId, assetId,
            })}` : null}
          />
        ) : scoped.length ? <p>Choose a scheduled form in Filters for individual checks and downloads.</p>
        : <p>No scheduled checks found for these dates and location.</p>}
      {definition || assetId ? <p className="text-xs text-zinc-600">The overview below covers all forms for the selected location. Form and equipment filters apply to Record audit only.</p> : null}
    </section>
  );
}
