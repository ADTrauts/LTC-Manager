import Link from "next/link";

import type { TargetRunLogsView } from "@/lib/canonical-logs/load-target-run-logs";
import { RunLogRequirementList } from "@/components/canonical-logs/run-log-requirement-list";

type Props = {
  view: TargetRunLogsView;
  isManager: boolean;
};

function cellText(
  cell: TargetRunLogsView["history"][number]["days"][number]["cells"][number],
): string {
  if (cell.state === "NOT_REQUIRED" && !cell.stateLabel) return "";
  if (cell.displayValue) return [cell.displayValue, cell.stateLabel].filter(Boolean).join(" · ");
  return cell.stateLabel;
}

export function RunTargetLogsSection({ view, isManager }: Props) {
  const hasLive = view.requirements.length > 0 || view.adHocAttachments.length > 0;
  const testId =
    view.targetKind === "ASSET"
      ? "run-asset-logs-section"
      : view.targetKind === "SPACE"
        ? "run-space-logs-section"
        : view.targetKind === "DEPARTMENT"
          ? "run-department-logs-section"
          : "run-unit-logs-section";

  return (
    <section className="records-ui min-w-0 space-y-5" data-testid={testId} aria-labelledby={`${testId}-heading`}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id={`${testId}-heading`} className="records-title">
            Logs
          </h2>
          <p className="records-muted text-sm">{view.targetLabel}</p>
        </div>
        {isManager ? (
          <Link href={view.buildHref} className="records-secondary">
            Manage in Build
          </Link>
        ) : null}
      </div>

      {hasLive ? (
        <RunLogRequirementList
          requirements={view.requirements}
          adHocAttachments={view.adHocAttachments}
          includeNeedsSetup={isManager}
          isManager={isManager}
          upcoming={view.upcoming}
        />
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-zinc-600" data-testid={`${testId}-empty`}>
            {view.emptyLabel}
          </p>
          {view.upcoming.length > 0 ? (
            <ul className="space-y-1 text-xs text-zinc-600" data-testid={`${testId}-upcoming`}>
              {view.upcoming.map((row) => (
                <li key={`${row.displayName}-${row.startsOnLabel}`}>
                  <span className="font-medium text-zinc-800">{row.displayName}</span> —{" "}
                  {row.startsOnLabel}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}

      <RunLogHistory targetLabel={view.targetLabel} history={view.history} />
    </section>
  );
}

/** @deprecated Use RunTargetLogsSection */
export const RunAssetLogsSection = RunTargetLogsSection;

function historyTone(state: string) {
  switch (state) {
    case "OVERDUE":
    case "NOT_COMPLETE": return "bg-red-50 text-red-800";
    case "NEEDS_REVIEW":
    case "NEEDS_SETUP": return "bg-amber-50 text-amber-950";
    case "DUE": return "bg-blue-50 text-blue-900";
    case "COMPLETE_WITH_CORRECTIVE_ACTION": return "bg-amber-50/60 text-amber-900";
    case "UNAVAILABLE": return "bg-violet-50 text-violet-950";
    case "COMPLETE": return "text-teal-900";
    default: return "text-slate-600";
  }
}

/** Read only the projected states. A recheck or independent event never fills a dated cell. */
export function RunLogHistory({ history, targetLabel }: Pick<TargetRunLogsView, "history" | "targetLabel">) {
  const tables = history.filter((table) => table.unscheduled.length ||
    table.days.some((day) => day.cells.some((cell) => cell.state !== "NOT_REQUIRED" || cell.stateLabel)));
  if (!tables.length) return null;
  return (
    <div className="records-ui min-w-0 space-y-3" data-testid="target-log-history">
      <div className="flex items-center gap-3">
        <h3 className="records-kicker">Recent history</h3>
        <span aria-hidden className="h-px flex-1 bg-[var(--border)]" />
      </div>
      {tables.map((table) => (
        <section className="records-panel min-w-0" key={table.lineageKey}>
          <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3">
            <h4 className="break-words font-semibold">{table.displayName}</h4>
            <span className="records-muted text-sm">{targetLabel}</span>
          </header>
          {table.columns.length > 0 ? (
            <div className="overflow-x-auto border-t border-[var(--border)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700"
              role="region" aria-label={`${table.displayName} scheduled checks for ${targetLabel}`} tabIndex={0}>
              <table className="w-full border-separate border-spacing-0 text-left text-sm tabular-nums">
                <caption className="sr-only">
                  {table.displayName} history for {targetLabel}. A dash means no check was required.
                </caption>
                <thead className="bg-slate-50 text-xs text-slate-600">
                  <tr>
                    <th scope="col" className="sticky left-0 w-24 whitespace-nowrap border-r border-[var(--divider)] bg-slate-50 px-4 py-3 font-medium">Date</th>
                    {table.columns.map((col) => (
                      <th scope="col" key={col} className="min-w-40 px-3 py-3 font-medium">{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.days.map((day) => (
                    <tr key={day.operationalDateKey}>
                      <th scope="row" className="sticky left-0 whitespace-nowrap border-t border-r border-[var(--divider)] bg-white px-4 py-2 font-medium">
                        <time dateTime={day.operationalDateKey}>{day.dateLabel}</time>
                      </th>
                      {day.cells.map((cell) => (
                        <td key={cell.slotLabel} data-state={cell.state} aria-label={cell.accessibleLabel}
                          className={`border-t border-[var(--divider)] text-[13px] ${historyTone(cell.state)}`}>
                          {cell.recordId ? (
                            <Link href={`/staffing/logs/records/${cell.recordId}`}
                              aria-label={`${table.displayName}, ${targetLabel}, ${cell.accessibleLabel}`}
                              className="flex min-h-11 items-center px-3 py-2 font-medium underline decoration-current/35 underline-offset-4 hover:bg-teal-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700">
                              {cellText(cell)}
                            </Link>
                          ) : (
                            <span className="flex min-h-11 items-center px-3 py-2">{cellText(cell) || "—"}</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {table.unscheduled.length > 0 ? (
            <div className="border-t border-[var(--border)] px-4 pt-3 pb-1">
              <h5 className="records-muted text-xs font-medium">Additional entries</h5>
              <ul className="divide-y divide-[var(--divider)] text-sm">
                {table.unscheduled.map((row) => (
                  <li key={row.recordId}>
                    <Link href={`/staffing/logs/records/${row.recordId}`}
                      className="flex min-h-11 flex-wrap items-center gap-x-5 py-2 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"
                      aria-label={`${table.displayName}, ${targetLabel}, ${row.accessibleLabel}`}>
                      <time dateTime={row.operationalDateKey} className="min-w-16 font-medium">{row.dateLabel}</time>
                      <span className="text-teal-800 underline underline-offset-4">{row.contextLabel} · {row.display ?? "Submitted"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}
