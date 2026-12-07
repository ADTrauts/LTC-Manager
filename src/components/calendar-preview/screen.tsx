import type { PlaceComparison, PreviewPeriod, PreviewSide } from "@/lib/calendar-preview/comparison";
import type { CalendarPreviewQuery, loadCalendarPreview } from "@/lib/calendar-preview/service";
import { LocalComparisonForm, LocalExplanation } from "./local-explanation";
import { formatCycleClock } from "@/lib/operational-cycles/cycle-display";

type ReadyPreview = Extract<Awaited<ReturnType<typeof loadCalendarPreview>>, { status: "ready" }>;
type Occurrence = ReadyPreview["occurrences"][number];

const fieldClass = "mt-1 block w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm";
const buttonClass = "min-h-10 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium hover:bg-zinc-50";
const statusLabel: Record<ReadyPreview["comparison"]["status"], string> = {
  ordinary: "Ordinary operation",
  alternative: "Proposed alternative",
  conflict: "Conflict requires review",
  unavailable: "Comparison unavailable",
  unconfigured: "No ordinary configuration",
};
const continuityLabel = { continues: "Continues", established: "Established", review: "Needs review" };

function periodHours(row: PreviewPeriod) {
  if (!row.startLocal || !row.endLocal) return "Hours unavailable";
  return `${formatCycleClock(row.startLocal)}–${formatCycleClock(row.endLocal)}${row.overnight ? " (ends next day)" : ""}`;
}

function PublishedSide({ title, side, clock }: { title: string; side: PreviewSide; clock: Intl.DateTimeFormat }) {
  return (
    <div className="min-w-0 space-y-3 rounded-md bg-zinc-50 p-3">
      <h4 className="font-semibold">{title}</h4>
      <div>
        <h5 className="text-sm font-semibold">Operating Rhythm</h5>
        {side.periods.length === 0 ? <p>No applicable published hours.</p> : (
          <ul className="mt-1 space-y-1">
            {side.periods.map(row => (
              <li key={row.id}>
                {row.label} · {periodHours(row)} · v{row.version}
                {row.parentStableKey && " · Phase"}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h5 className="text-sm font-semibold">Coverage required</h5>
        {side.coverage.length === 0 ? <p>No applicable published staffing requirement.</p> : (
          <ul className="mt-1 space-y-2">
            {side.coverage.map(row => (
              <li key={JSON.stringify([row.sourceItemId, row.cycleStableKey])}>
                {row.roleLabel} · {row.requiredCount} required · {row.spaceId ? "Space" : "Unit"} · {row.cycleLabel ?? "Independent of Cycle"}
                <span className="block text-zinc-600">
                  {row.startsAt && row.endsAt
                    ? `${clock.format(new Date(row.startsAt))} – ${clock.format(new Date(row.endsAt))}`
                    : "Hours unspecified or unavailable"} · Coverage v{row.templateVersion}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {side.keyTimes.length > 0 && (
        <div>
          <h5 className="text-sm font-semibold">Key Points</h5>
          <ul>{side.keyTimes.map(row => (
            <li key={JSON.stringify([row.id, row.spaceId, row.dueLocal])}>{row.label} · {formatCycleClock(row.dueLocal)} · v{row.version}</li>
          ))}</ul>
        </div>
      )}
    </div>
  );
}

function PeriodSelect({ name, id, label, choices, value }: {
  name: string; id: string; label: string; choices: PreviewPeriod[]; value?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <select id={id} name={name} defaultValue={value ?? ""} required className={fieldClass}>
        <option value="">Choose a published Cycle</option>
        {choices.map(row => <option key={row.id} value={row.id}>{row.label} · {periodHours(row)} · v{row.version}</option>)}
      </select>
    </div>
  );
}

function PlaceForm({ row, occurrence, path, date, query }: {
  row: PlaceComparison; occurrence: Occurrence; path: string; date: string; query: CalendarPreviewQuery;
}) {
  const selected = query.placeKey === row.key && query.basis === row.basis;
  if (!row.ordinaryChoices.length || !row.alternativeChoices.length) {
    return <p className="text-sm text-zinc-600">No published pair of ordinary and alternative Cycles is available for this place.</p>;
  }
  return (
    <LocalComparisonForm path={path} selected={selected} placeKey={row.key} label={row.place.label}
      fieldClass={fieldClass} buttonClass={buttonClass}>
      <input type="hidden" name="date" value={date} />
      <input type="hidden" name="occurrenceId" value={occurrence.id} />
      <input type="hidden" name="revision" value={occurrence.revision} />
      <input type="hidden" name="placeKey" value={row.key} />
      <input type="hidden" name="basis" value={row.basis} />
      <p className="text-sm">Compare Cycles for {row.place.label} on {occurrence.label}.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <PeriodSelect name="ordinaryPeriodId" id={`ordinary-${row.key}`} label="Ordinary Cycle to replace" choices={row.ordinaryChoices}
          value={selected ? query.ordinaryPeriodId : undefined} />
        <PeriodSelect name="alternativePeriodId" id={`alternative-${row.key}`} label="Alternative Cycle" choices={row.alternativeChoices}
          value={selected ? query.alternativePeriodId : undefined} />
      </div>
    </LocalComparisonForm>
  );
}

export function CalendarPreviewScreen({ result, query, path }: {
  result: ReadyPreview; query: CalendarPreviewQuery; path: string;
}) {
  const { date, timezone, occurrences, comparison, continuity } = result;
  const selected = occurrences.find(row => row.id === query.occurrenceId && String(row.revision) === query.revision);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm text-zinc-600">{result.departmentName}</p>
        <h1 className="text-2xl font-semibold tracking-tight">Calendar preview</h1>
        <p className="mt-1 text-sm text-zinc-600">Compare published hours and staffing for a future facility date. The preview leaves operations unchanged.</p>
        {result.approval?.active && <a href="#operating-decision" className="mt-2 block font-medium underline">
          {result.approval.history[0]?.action === "REVIEW_REQUIRED" ? "The observance changed. Review the prepared plan." : "View the approved operating change for this date"}
        </a>}
      </header>
      <form method="get" action={path} className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">Facility date
          <input type="date" name="date" defaultValue={date} min={result.minDate} required className={fieldClass} />
        </label>
        <button type="submit" className={buttonClass}>View date</button>
      </form>
      <section aria-label="Published facility observances" className="space-y-2">
        <h2 className="text-lg font-semibold">Published facility observances</h2>
        <p className="text-sm text-zinc-600">{date} · {timezone}</p>
        {occurrences.length ? (
          <>
            <p className="text-sm">An observance by itself leaves ordinary hours and staffing in effect.</p>
            <ul className="flex flex-wrap gap-2">
              {occurrences.map(row => (
                <li key={row.id}><form method="get" action={path}>
                  <input type="hidden" name="date" value={date} />
                  <input type="hidden" name="occurrenceId" value={row.id} />
                  <input type="hidden" name="revision" value={row.revision} />
                  <button type="submit" aria-pressed={row.id === selected?.id} className={buttonClass}>
                    {row.id === selected?.id ? "Selected" : "Choose"} {row.label} · revision {row.revision}
                  </button>
                </form></li>
              ))}
            </ul>
          </>
        ) : <p className="text-sm">{result.approval?.active ? "No published observance remains. The saved Department decision still applies." : "Ordinary day · no published facility observances."}</p>}
      </section>
      <section aria-label="Comparison result" className="space-y-3">
        <h2 className="text-lg font-semibold">{result.approval?.active && comparison.status === "ordinary" ? "Ordinary hours before the approved change" : statusLabel[comparison.status]}</h2>
        {comparison.reason && <><p className="text-sm"><strong>Comparison source</strong> · {comparison.reason}</p><LocalExplanation /></>}
        {comparison.notices.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm">{comparison.notices.map(notice => <li key={notice}>{notice}</li>)}</ul>}
        {comparison.issues.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm">{comparison.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
        {comparison.departmentKeyTimes.length > 0 && (
          <div className="rounded-md border border-zinc-200 p-3 text-sm">
            <h3 className="font-semibold">Department-wide Key Points</h3>
            <ul>{comparison.departmentKeyTimes.map(row => (
              <li key={JSON.stringify([row.id, row.dueLocal])}>{row.label} · {formatCycleClock(row.dueLocal)} · v{row.version}</li>
            ))}</ul>
          </div>
        )}
        {!comparison.places.length && <p className="text-sm">No authorized places are available for comparison.</p>}
        {comparison.places.map(row => (
          <article key={row.key} className="space-y-3 rounded-lg border border-zinc-200 bg-white p-4 text-sm">
            <h3 className="text-base font-semibold">{row.place.label} <span className="font-normal text-zinc-600">· {row.place.kind === "SPACE" ? "Space" : "Unit"}</span></h3>
            <div className={row.alternative ? "grid gap-3 md:grid-cols-2" : ""}>
              <PublishedSide side={row.ordinary} title="Ordinary published operation" clock={clock} />
              {row.alternative && <PublishedSide side={row.alternative} title="Alternative for this place" clock={clock} />}
            </div>
            {row.staffingChanges.length > 0 && <div>
              <h4 className="font-semibold">Staffing differences</h4>
              <ul>{row.staffingChanges.map(change => (
                <li key={change.sourceKey ?? JSON.stringify([change.roleKey, change.unitId, change.spaceId])}>
                  {change.roleLabel} · {change.ordinaryCount ?? "No published requirement"} → {change.alternativeCount ?? "No published requirement"}
                  {change.delta === 0 ? " (same count)" : ` (${Math.abs(change.delta)} ${change.delta > 0 ? "more" : "fewer"})`}
                </li>
              ))}</ul>
            </div>}
            {selected && comparison.status !== "unavailable" && (
              <PlaceForm row={row} occurrence={selected} path={path} date={date} query={query} />
            )}
          </article>
        ))}
      </section>
      <section className="space-y-2" aria-label="Continuing obligations">
        <h2 className="text-lg font-semibold">Continuing obligations and established work</h2>
        {continuity.items.length > 0 && <ul className="divide-y divide-zinc-200 rounded-md border border-zinc-200 px-3">
          {continuity.items.map((item, index) => <li key={index} className="py-2 text-sm">
            <strong>{item.label}</strong> · {item.place} · {continuityLabel[item.state]}
            <span className="block text-zinc-600">{item.detail}</span>
          </li>)}
        </ul>}
        {continuity.issues.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm">{continuity.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
        {!continuity.items.length && !continuity.issues.length && <p className="text-sm">No continuing obligations or established work were reported for this scope.</p>}
      </section>
    </div>
  );
}
