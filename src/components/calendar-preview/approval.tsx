"use client";

import { useActionState } from "react";
import type { ApprovalView, ApprovalChoice } from "@/lib/calendar-activation/review";
import { previewQueryFields, type CalendarPreviewQuery } from "@/lib/calendar-preview/query";
import { saveCalendarDecision } from "./actions";

const names = {
  ACTIVATE: "Approved",
  REVISE: "Revised",
  WITHDRAW: "Ordinary operation restored",
  REVIEW_REQUIRED: "Manager review required",
  RETAIN: "Prepared hours retained",
};
export function CalendarApproval({
  view,
  query,
  departmentId,
  date,
  timezone,
}: {
  view: ApprovalView;
  query: CalendarPreviewQuery;
  departmentId: string;
  date: string;
  timezone: string;
}) {
  const [error, action, pending] = useActionState(saveCalendarDecision, "");
  const prepared = view.state !== "unprepared";
  const buttons: Record<ApprovalChoice, string> = {
    approve: prepared || view.active ? "Approve revision" : "Approve for this date",
    withdraw: "Restore ordinary operation",
    retain: "Keep prepared hours and staffing needs",
  };
  const latest = view.history[0];
  return (
    <section
      id="operating-decision"
      aria-label="Operating decision"
      className="rounded-lg border border-zinc-300 bg-white p-5 space-y-4 text-sm"
    >
      <h2 className="text-lg font-semibold">{latest ? names[latest.action] : "Approve this comparison"}</h2>
      {latest && (
        <div className="space-y-1">
          {view.active ? (
            <p>
              <strong>
                {latest.place} · {date}
              </strong>{" "}
              · {latest.from} → {latest.to} · {timezone}
              {latest.needs.length ? " · " + latest.needs.join(", ") : ""}
            </p>
          ) : (
            <p>The ordinary published hours and staffing needs apply on {date}.</p>
          )}
          <p>{latest.reason}</p>
          {latest.action === "REVIEW_REQUIRED" && (
            <p role="alert">
              The original decision still applies. Review the saved assignments before restoring ordinary
              service, keeping the prepared plan or approving a new comparison.
            </p>
          )}
          <details>
            <summary className="cursor-pointer font-medium underline">Decision history</summary>
            <ol className="mt-2 space-y-3">
              {view.history.map((item) => (
                <li key={item.number} className="border-l-2 border-zinc-200 pl-3">
                  <p className="font-medium">
                    {names[item.action]} · {item.place} · {item.actor}
                  </p>
                  <p>
                    {item.source} · revision {item.sourceRevision}
                    {item.sourceChange ? " · changed in revision " + item.sourceChange : ""} ·{" "}
                    {new Intl.DateTimeFormat("en-US", {
                      dateStyle: "medium",
                      timeStyle: "short",
                      timeZone: timezone,
                    }).format(new Date(item.recordedAt))}
                  </p>
                  <p>
                    {item.from} → {item.to} · {item.needs.join(", ")} · {item.reason}
                  </p>
                </li>
              ))}
            </ol>
          </details>
        </div>
      )}
      {view.issue && <p role="alert">{view.issue}</p>}
      {view.actions.length > 0 && (
        <form action={action} className="space-y-3">
          <input type="hidden" name="departmentId" value={departmentId} />
          <input type="hidden" name="token" value={view.token} />
          {previewQueryFields.map((name) =>
            query[name] !== undefined ? (
              <input key={name} type="hidden" name={name} value={query[name]} />
            ) : null,
          )}
          <p>
            Only this location’s hours and staffing needs can change on {date}. Employee shifts and individual
            assignments stay in place.
          </p>
          {prepared && (
            <div className="rounded-md bg-amber-50 p-3 space-y-2">
              <p>
                Staffing board · {view.state} · {view.assignmentCount} saved assignments.{" "}
                {view.state === "confirmed" ? "Approving reopens the board. " : ""}Review Coverage again after
                saving.
              </p>
              <label className="flex gap-2">
                <input type="checkbox" required name="reviewed" value="yes" />I reviewed the board and
                authorize this revision.
              </label>
            </div>
          )}
          <label className="block font-medium">
            Reason for the decision
            <textarea
              name="approvalReason"
              required
              maxLength={500}
              rows={2}
              aria-describedby="approval-hint"
              className="mt-1 w-full rounded-md border border-zinc-300 p-2"
            />
          </label>
          <p id="approval-hint" className="text-zinc-600">
            This reason is saved in Department history. Your private comparison note stays in this browser.
          </p>
          {error && (
            <p role="alert" className="text-red-800">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {view.actions.map((choice) => (
              <button
                key={choice}
                type="submit"
                name="choice"
                value={choice}
                disabled={pending}
                className={
                  choice === "approve"
                    ? "min-h-10 rounded-md bg-zinc-900 px-4 text-white disabled:opacity-50"
                    : "min-h-10 rounded-md border border-zinc-400 px-4 disabled:opacity-50"
                }
              >
                {buttons[choice]}
              </button>
            ))}
          </div>
        </form>
      )}
    </section>
  );
}
