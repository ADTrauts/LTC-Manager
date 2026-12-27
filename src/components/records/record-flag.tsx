import { ArrowDown, ChevronUp, CircleHelp, ClipboardCheck, Flag, RefreshCw } from "lucide-react";

import type { RecordFlag } from "@/lib/explanations/record-flag";

const control = "inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-teal-900 hover:bg-teal-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

export function RecordFlagExplanation({ flag }: { flag: RecordFlag | null }) {
  if (!flag || flag.evidence?.state === "denied") return null;
  const { revision, evidence } = flag;
  const confirmed = evidence?.state === "verified" && evidence.facts.employeeWorkClosed &&
    evidence.facts.productState === "COMPLETED_WITH_EXCEPTION" && evidence.source.revision === revision;
  const review = confirmed && evidence.facts.needsSupervisorReview;
  const Icon = review ? Flag : ClipboardCheck;
  const clock = confirmed ? new Intl.DateTimeFormat("en-US", {
    timeZone: evidence.source.timeZone, month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }) : null;

  return (
    <div id="record-explanation" tabIndex={-1} className="scroll-mt-24 print:hidden">
      {/* A native GET refreshes the signed-in page on every open, including without JavaScript. */}
      <form action="#record-explanation" method="get">
        <button
          type="submit"
          name={evidence ? undefined : "explain"}
          value={evidence ? undefined : revision}
          aria-expanded={!!evidence}
          className={`${control} border border-teal-200 bg-teal-50`}
        >
          {evidence ? <ChevronUp size={17} aria-hidden /> : <CircleHelp size={17} aria-hidden />}
          {evidence ? "Hide explanation" : "Why is this flagged?"}
        </button>
        {confirmed && clock ? (
          <section
            aria-labelledby="record-flag-heading"
            className={`mt-2 rounded-lg border p-4 text-sm ${review ? "border-amber-200 bg-amber-50" : "border-teal-200 bg-teal-50"}`}
          >
            <h2 id="record-flag-heading" className="flex items-center gap-2 font-semibold text-slate-950">
              <Icon size={17} aria-hidden className={review ? "text-amber-800" : "text-teal-800"} />
              {review ? "Supervisor review needed" : "Corrective action recorded"}
            </h2>
            <p className="mt-1.5 leading-relaxed text-slate-800">
              {review
                ? "This check is complete. A supervisor still needs to review the exception recorded here."
                : "This check is complete. It’s flagged because a corrective action was recorded for an exception. No supervisor review is pending."}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 border-t border-slate-900/10 pt-2">
              <dl className="space-y-1 text-xs text-slate-700">
                {([["Recorded", evidence.source.recordedAt], ["Verified", evidence.observedAt]] as const).map(([label, iso]) => (
                  <div key={label} className="flex flex-wrap gap-x-2">
                    <dt className="w-16 font-medium">{label}</dt>
                    <dd><time dateTime={iso}>{clock.format(new Date(iso))}</time></dd>
                  </div>
                ))}
              </dl>
              <a className={`${control} -ml-3 underline underline-offset-4`} href="#recorded-values">
                View recorded values <ArrowDown size={15} aria-hidden />
              </a>
            </div>
          </section>
        ) : evidence ? (
          <div role="status" className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-4 pt-3 text-sm text-slate-800">
            <p>{evidence.state === "stale"
              ? "The Record or its schedule may have changed. Check again to verify the current flag."
              : "Vssyl could not verify this flag. Check again when the Record is up to date."}</p>
            <button type="submit" name="explain" value={revision} className={`${control} -ml-3`}>
              <RefreshCw size={15} aria-hidden /> Check again
            </button>
          </div>
        ) : null}
      </form>
    </div>
  );
}
