"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { ArrowRight, ClipboardCheck, Clock3, FileCheck2, Gauge, ListChecks, MapPin, Plus, Search, Thermometer } from "lucide-react";

import type {
  RunAdHocAttachmentView,
  RunLogRequirementView,
  UpcomingRunLogView,
} from "@/lib/canonical-logs/run-presentation";
import { groupRunLogRequirements } from "@/lib/canonical-logs/run-presentation";

type Props = {
  requirements: RunLogRequirementView[];
  adHocAttachments: RunAdHocAttachmentView[];
  includeNeedsSetup: boolean;
  isManager: boolean;
  upcoming?: UpcomingRunLogView[];
  otherDepartmentNames?: string[];
  departmentName?: string | null;
};

function checkIcon(item: RunLogRequirementView) {
  if (item.purposeType === "INSPECTION") return ClipboardCheck;
  if (item.purposeType === "CHECKLIST") return ListChecks;
  const types = [...item.fields.map((f) => f.fieldType),
    ...item.repeatingGroups.flatMap((group) => group.columns.map((field) => field.fieldType))];
  if (types.includes("TEMPERATURE")) return Thermometer;
  if (types.includes("NUMBER")) return Gauge;
  return FileCheck2;
}

export function RunLogRequirementList({
  requirements,
  adHocAttachments,
  includeNeedsSetup,
  isManager,
  upcoming = [],
  otherDepartmentNames = [],
  departmentName = null,
}: Props) {
  const heading = useId();
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState("");
  const groups = groupRunLogRequirements(requirements, adHocAttachments, {
    includeNeedsSetup,
  });

  // Only search items the existing Run projection actually exposes.
  const groupFilter = groups.some((group) => group.id === choice) ? choice : "";
  const term = query.trim().toLowerCase();
  const matches = (...labels: (string | null)[]) => !term || labels.some((label) => label?.toLowerCase().includes(term));
  const result = groups
    .filter((group) => !groupFilter || groupFilter === group.id)
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => matches(item.displayName, item.catalogDefinitionName,
        item.targetLabel, item.timingContextLabel, item.stateLabel)),
      adHoc: group.adHoc.filter((item) => matches(item.displayName, item.catalogDefinitionName, item.targetLabel)),
    }))
    .filter((group) => group.items.length + group.adHoc.length);
  const starts = groupFilter ? [] : upcoming.filter((item) => matches(item.displayName, item.targetLabel, item.startsOnLabel));
  const count = result.reduce((total, group) => total + group.items.length + group.adHoc.length, 0) + starts.length;
  const filtered = Boolean(term || groupFilter);
  const reset = () => { setQuery(""); setChoice(""); };

  if (groups.length === 0) {
    return (
      <div
        className="records-ui records-panel px-5 py-6 text-sm"
        data-testid="run-logs-empty"
        role="status"
      >
        <p className="font-medium text-zinc-800">
          {departmentName ? `No Logs for ${departmentName} today` : "No Logs for today"}
        </p>
        {upcoming.length > 0 ? (
          <UpcomingLogsList upcoming={upcoming} />
        ) : otherDepartmentNames.length > 0 ? (
          <p className="mt-1 text-xs" data-testid="run-logs-other-department">
            {otherDepartmentNames.join(", ")}{" "}
            {otherDepartmentNames.length === 1 ? "has" : "have"} Logs. Switch department in the
            header to see them.
          </p>
        ) : (
          <p className="mt-1 text-xs">
            Check the selected department or open a room to see its assigned logs.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="records-ui records-queue space-y-5" data-testid="run-logs-list">
      <div className="records-controls" role="search" aria-label="Find a log">
        <label>
          <Search aria-hidden size={19} className="records-muted shrink-0" />
          <input type="search" aria-label="Search by form, room or equipment" placeholder="Find a form, room or equipment"
            value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <select aria-label="Filter by log group" value={groupFilter} onChange={(e) => setChoice(e.target.value)}>
          <option value="">All groups</option>
          {groups.map((group) => <option key={group.id} value={group.id}>{group.label} ({group.items.length + group.adHoc.length})</option>)}
        </select>
        {filtered ? <button className="records-secondary" onClick={reset} type="button">Clear filters</button> : null}
      </div>
      <p role="status" className={filtered ? "records-muted text-sm" : "sr-only"}>
        {filtered ? (count ? `${count} matching ${count === 1 ? "item" : "items"}` : "No matches. Try another name or clear the filters.") : ""}
      </p>
      {result.map((group) => (
        <section key={group.id} data-group={group.id} aria-labelledby={`${heading}-${group.id}`}>
          <h2 id={`${heading}-${group.id}`} className="records-section-heading">
            {group.label}<span>{group.items.length + group.adHoc.length}</span>
          </h2>
          <ul className="records-panel">
            {group.items.map((item) => {
              const Icon = checkIcon(item);
              const context = [item.displayName, item.targetLabel, item.timingContextLabel].filter(Boolean).join(" · ");
              return (
                <li key={item.requirementKey} className="records-row" data-testid="run-log-card"
                  data-state={item.productState} data-requirement-key={item.requirementKey}>
                  <span className="records-symbol"><Icon aria-hidden size={22} strokeWidth={1.8} /></span>
                  <div className="records-subject min-w-0">
                    <p className="font-semibold">{item.displayName}</p>
                    {item.displayName !== item.catalogDefinitionName ? <p className="records-muted text-sm">{item.catalogDefinitionName}</p> : null}
                    <div className="records-context">
                      <span><MapPin size={15} aria-hidden />{item.targetLabel}</span>
                      {item.timingContextLabel ? <span><Clock3 size={15} aria-hidden />{item.timingContextLabel}</span> : null}
                    </div>
                    {item.showLocalInstructionsOnCard && item.localInstructions ? (
                      <p className="records-muted mt-1 text-sm">{item.localInstructions}</p>
                    ) : null}
                    {item.productState === "NEEDS_SETUP" ? (
                      <p className="mt-1 text-sm text-amber-900">
                        This log needs a schedule.{!isManager ? " Ask a manager to update Build settings." : null}
                      </p>
                    ) : null}
                  </div>
                  <span className="records-tag">{item.stateLabel}</span>
                  <div className="records-buttons flex flex-wrap gap-2">
                    {item.openHref && item.primaryActionLabel ? (
                      <Link href={item.openHref} aria-label={`${item.primaryActionLabel} · ${context}`} className="records-primary">
                        {item.primaryActionLabel}<ArrowRight size={17} aria-hidden />
                      </Link>
                    ) : null}
                    {item.viewRecordHref ? (
                      <Link href={item.viewRecordHref} aria-label={`View record · ${context}`} className="records-secondary">
                        View record
                      </Link>
                    ) : null}
                    {isManager && item.buildSettingsHref ? (
                      <Link href={item.buildSettingsHref} aria-label={`Open Build settings · ${context}`} className="records-secondary">
                        Open Build settings
                      </Link>
                    ) : null}
                  </div>
                </li>
              );
            })}
            {group.adHoc.map((item) => (
              <li key={item.attachmentId} className="records-row" data-testid="run-log-adhoc-card">
                <span className="records-symbol"><Plus size={22} aria-hidden /></span>
                <div className="records-subject min-w-0">
                  <p className="font-semibold">{item.displayName}</p>
                  {item.displayName !== item.catalogDefinitionName ? <p className="records-muted text-sm">{item.catalogDefinitionName}</p> : null}
                  <div className="records-context"><span><MapPin size={15} aria-hidden />{item.targetLabel}</span></div>
                </div>
                <span className="records-tag">As needed</span>
                {item.startHref ? (
                  <div className="records-buttons flex">
                    <Link href={item.startHref} aria-label={`Start log · ${item.displayName} · ${item.targetLabel}`} className="records-primary">
                      Start log<ArrowRight size={17} aria-hidden />
                    </Link>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {starts.length > 0 ? <UpcomingLogsList upcoming={starts} /> : null}
    </div>
  );
}

function UpcomingLogsList({ upcoming }: { upcoming: UpcomingRunLogView[] }) {
  return (
    <div className="records-panel mt-3 space-y-2 p-4" data-testid="run-logs-upcoming">
      <p className="text-xs font-medium text-zinc-700">Assigned, not due yet</p>
      <ul className="records-muted space-y-2 text-sm">
        {upcoming.map((row) => (
          <li key={`${row.displayName}-${row.startsOnLabel}-${row.targetLabel ?? ""}`}>
            <span className="font-medium text-zinc-800">{row.displayName}</span>
            {row.targetLabel ? ` · ${row.targetLabel}` : ""} — {row.startsOnLabel}
          </li>
        ))}
      </ul>
    </div>
  );
}
