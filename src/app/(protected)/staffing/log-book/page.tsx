import { formatEvidenceFieldDisplay, formatLocalDateLabel, formatLocalClockLabel } from "@/lib/canonical-logs/evidence-field-display";
import { readDisplaySnapshot } from "@/lib/canonical-logs/snapshot";
import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { PageHeader, StatusBadge } from "@/components/design-system";
import { hasAtLeastRole } from "@/lib/access";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { getSession } from "@/lib/auth";
import {
  equipmentRoomLabel, logBookChoices, logBookQuery, resolveLogBookDepartment,
} from "@/lib/operational-evidence/log-book";
import { formatInspectionLogBookLine, scoreInspectionSnapshotJson } from "@/lib/canonical-logs/inspection-score";
import { repeatLogBookSummary } from "@/lib/canonical-logs/template-structure";
import { searchEvidenceRecords, resolveEvidenceAuthority } from "@/lib/operational-evidence";
import { isCanonicalLogsEnabled } from "@/lib/feature-flags";
import {
  getFacilityServiceDate,
  loadFacilityTimezone,
  toServiceDateKey,
} from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function inspectionLine(row: {
  templateSnapshotJson: unknown;
  values: Array<{
    fieldKey: string;
    valueText?: string | null;
    valueNumber?: number | null;
    valueBoolean?: boolean | null;
    valueSelections?: string[];
  }>;
}): string {
  const line = formatInspectionLogBookLine(
    scoreInspectionSnapshotJson({
      templateSnapshotJson: row.templateSnapshotJson,
      values: row.values.filter((value) => !("groupKey" in value) || !value.groupKey),
    }),
  );
  return line ?? "";
}

export default async function EvidenceLogBookPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();

  const session = await getSession();
  if (!session?.facilityId) redirect("/login");
  if (!hasAtLeastRole(session.role, "SUPERVISOR")) redirect("/workspace");
  if (session.authMethod === "QUICK_PIN") {
    return (
      <section className="mx-auto max-w-5xl space-y-4">
        <PageHeader
          title="Log Book"
          subtitle="Password sign-in is required for the Department Log Book."
          compact
        />
      </section>
    );
  }

  const cookieStore = await cookies();
  const params = await searchParams;
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value != null) for (const part of [value].flat()) search.append(name, part);
  }
  const deptNav = await resolveActiveDepartmentForShell(session, cookieStore);
  const department = await resolveLogBookDepartment(session, deptNav, search.get("department"));
  if (!department) {
    return (
      <section className="mx-auto max-w-5xl">
        <PageHeader title="Log Book" subtitle="No operational department found." compact />
      </section>
    );
  }

  const authority = await resolveEvidenceAuthority(session, session.facilityId, department.id);
  if (!authority.canViewLogBook) {
    return (
      <section className="mx-auto max-w-5xl" data-testid="evidence-log-book-denied">
        <PageHeader title="Log Book" compact />
      </section>
    );
  }

  const timezone = await loadFacilityTimezone(prisma, session.facilityId);
  const selected = logBookQuery(search, {
    facilityId: session.facilityId,
    departmentId: department.id,
    todayKey: toServiceDateKey(getFacilityServiceDate(timezone)),
  });
  if (!selected) {
    return (
      <section className="mx-auto max-w-5xl">
        <PageHeader title="Log Book" subtitle="Check the dates and filters." compact />
        <Link href={`/staffing/log-book?department=${encodeURIComponent(department.id)}`}>Reset filters</Link>
      </section>
    );
  }
  const { filters, range, query, page } = selected;
  const { unitId, assetId, spaceId, templateStableKey, purposeType, status, correctiveOnly, eventsOnly } = filters;
  const [result, choices] = await Promise.all([
    searchEvidenceRecords(session, filters),
    logBookChoices(session, filters),
  ]);
  if (!result.canViewDepartment) redirect("/workspace");
  const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize));
  if (page > pageCount) redirect(bookPageUrl(query, pageCount));
  function rangeUrl(value: string) {
    const next = new URLSearchParams(query);
    next.delete("from");
    next.delete("to");
    next.set("range", value);
    return `/staffing/log-book?${next.toString()}`;
  }
  function options(names: Map<string, string>, selectedId: string | null | undefined) {
    const entries = [...names];
    if (selectedId && !names.has(selectedId)) entries.push([selectedId, "Selected filter (no matches)"]);
    const unique = new Set<string>(), duplicates = new Set<string>();
    for (const [, name] of entries) {
      if (unique.has(name)) duplicates.add(name);
      unique.add(name);
    }
    return entries.sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => (
      <option key={id} value={id}>{name}{duplicates.has(name) ? ` · ${id.slice(-6)}` : ""}</option>
    ));
  }

  const unitIds = [...new Set(result.records.map((r) => r.unitId).filter(Boolean))] as string[];
  const [unitsNamed, units] = await Promise.all([
    unitIds.length
      ? prisma.unit.findMany({
          where: { id: { in: unitIds }, facilityId: session.facilityId },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    prisma.unit.findMany({
      where: {
        facilityId: session.facilityId,
        isActive: true,
        departmentResponsibilities: { some: { departmentId: department.id } },
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 100,
    }),
  ]);
  const unitNameById = new Map(unitsNamed.map((u) => [u.id, u.name]));
  const assetNameById = choices.assets;
  const extraFilters = [unitId, spaceId, assetId, purposeType, status, correctiveOnly].filter(Boolean).length;
  const resetUrl = `/staffing/log-book?department=${encodeURIComponent(department.id)}`;
  const control = "mt-1 min-h-11 w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-white px-2 text-sm font-normal text-slate-900 focus-visible:outline-2 focus-visible:outline-teal-700";

  return (
    <section className="records-ui mx-auto min-w-0 max-w-6xl space-y-4" data-testid="evidence-log-book">
      <PageHeader
        title="Log Book"
        eyebrow={department.name}
        subtitle="Find saved entries by date, form or location."
        compact
        actions={
          isCanonicalLogsEnabled() ? (
            <Link href="/staffing/logs" className="records-secondary">
              Today&apos;s logs
            </Link>
          ) : (
            <Link href="/staffing/templates" className="records-secondary">
              Template Builder
            </Link>
          )
        }
      />

      {isCanonicalLogsEnabled() ? (
        <p className="records-muted text-sm" data-testid="canonical-log-book-note" role="status">
          {eventsOnly
            ? "As-needed events exclude rechecks. They do not add scheduled checks."
            : "Includes scheduled submissions, as-needed events and rechecks."}
        </p>
      ) : null}

      <form key={query.toString()} className="records-panel space-y-3 p-4" data-testid="log-book-filters" method="get">
        <input type="hidden" name="department" value={department.id} />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <nav className="flex flex-wrap gap-1" aria-label="Date range">
            {([["today", "Today"], ["week", "Last 7 days"], ["month", "This month"]] as const).map(([value, label]) => (
              <Link key={value} href={rangeUrl(value)} aria-current={range.range === value ? "true" : undefined}
                className={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-teal-700 ${
                  range.range === value ? "bg-teal-700 text-white" : "text-slate-700 hover:bg-slate-100"
                }`}>
                {label}
              </Link>
            ))}
          </nav>
          <Link href={resetUrl} className="inline-flex min-h-11 items-center text-sm text-teal-800 underline underline-offset-4">Reset filters</Link>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="min-w-0 text-xs font-medium text-slate-700">
            From
            <input
              name="from"
              type="date"
              defaultValue={range.from ?? ""}
              className={control}
            />
          </label>
          <label className="min-w-0 text-xs font-medium text-slate-700">
            To
            <input
              name="to"
              type="date"
              defaultValue={range.to ?? ""}
              className={control}
            />
          </label>
          <label className="min-w-0 text-xs font-medium text-slate-700">
            Entries
            <select name="kind" defaultValue={eventsOnly ? "events" : ""}
              className={control}>
              <option value="">All saved entries</option>
              <option value="events">As-needed events</option>
            </select>
          </label>
          <label className="min-w-0 text-xs font-medium text-slate-700">
            Form
            <select name="template" defaultValue={templateStableKey ?? ""}
              className={control}>
              <option value="">All forms</option>
              {options(choices.forms, templateStableKey)}
            </select>
          </label>
        </div>
        <details open={extraFilters > 0} className="border-t border-[var(--divider)]">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-teal-800">
            Location, type and status{extraFilters > 0 ? ` (${extraFilters} applied)` : ""}
          </summary>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="min-w-0 text-xs font-medium text-slate-700">
              Location
              <select
                name="unitId"
                defaultValue={unitId ?? ""}
                className={control}
                data-testid="log-book-filter-unit"
              >
                <option value="">All locations</option>
                {unitId && !units.some(unit => unit.id === unitId)
                  ? <option value={unitId}>Selected location</option> : null}
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 text-xs font-medium text-slate-700">
              Room
              <select name="spaceId" defaultValue={spaceId ?? ""}
                className={control}>
                <option value="">All rooms</option>
                {options(choices.rooms, spaceId)}
              </select>
            </label>
            <label className="min-w-0 text-xs font-medium text-slate-700">
              Equipment
              <select name="assetId" defaultValue={assetId ?? ""} data-testid="log-book-filter-asset"
                className={control}>
                <option value="">All equipment</option>
                {options(choices.assets, assetId)}
              </select>
            </label>
            <label className="min-w-0 text-xs font-medium text-slate-700">
              Type
              <select
                name="purpose"
                defaultValue={purposeType ?? ""}
                className={control}
              >
                <option value="">All types</option>
                <option value="LOG">Log</option>
                <option value="CHECKLIST">Checklist</option>
                <option value="INSPECTION">Inspection</option>
              </select>
            </label>
            <label className="min-w-0 text-xs font-medium text-slate-700">
              Submission status
              <select name="status" defaultValue={status ?? ""}
                className={control}>
                <option value="">All statuses</option>
                <option value="COMPLETED">Completed</option>
                <option value="COMPLETED_WITH_CORRECTIVE_ACTION">Action recorded</option>
                <option value="NEEDS_REVIEW">Needs review</option>
              </select>
            </label>
            <label className="flex min-h-11 items-center gap-2 self-end text-sm text-slate-700">
              <input className="size-5 shrink-0 accent-teal-700" type="checkbox" name="corrective" value="1" defaultChecked={correctiveOnly} />
              Exceptions and corrective action
            </label>
          </div>
        </details>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="records-muted text-xs">Dates follow the facility service day.</span>
          <button type="submit" className="records-primary" data-testid="log-book-apply-filters">Apply filters</button>
        </div>
      </form>

      <BookResults records={result.records} total={result.total} page={page} pageCount={pageCount}
        query={query} timezone={timezone} eventsOnly={eventsOnly} unitNameById={unitNameById} assetNameById={assetNameById}
        equipment={choices.equipment} />
    </section>
  );
}

type BookRow = Awaited<ReturnType<typeof searchEvidenceRecords>>["records"][number];

function bookPageUrl(query: URLSearchParams, page: number) {
  return `/staffing/log-book?${query.toString()}&page=${page}`;
}

/** Only summarize saved answers. Keep each repeated answer attached to its row in the full record. */
function answerSummary(row: BookRow) {
  const catalog = readDisplaySnapshot(row.templateSnapshotJson)?.catalog;
  const fields = new Map(catalog?.fields?.map((field) => [field.fieldKey, field]));
  const rows = new Set<string>();
  const exceptions = new Set<string>();
  const scalar = [];
  for (const value of row.values) {
    if (value.groupKey) {
      const id = JSON.stringify([value.groupKey, value.rowKey]);
      rows.add(id);
      if (value.outOfStandard) exceptions.add(id);
    } else if (!["PHOTO", "FILE", "SIGNATURE", "OPTIONAL_COMMENT", "LONG_TEXT"].includes(value.fieldType)) {
      const field = fields.get(value.fieldKey);
      const answer = formatEvidenceFieldDisplay({ ...value, unitLabel: field?.unitLabel });
      if (answer && answer !== "—") scalar.push({
        text: `${field?.label ?? value.label} · ${answer}`, sequence: field?.displaySequence ?? Number.MAX_SAFE_INTEGER,
        flagged: value.outOfStandard,
      });
    }
  }
  scalar.sort((a, b) => Number(b.flagged) - Number(a.flagged) || a.sequence - b.sequence);
  const score = inspectionLine(row);
  const repeat = repeatLogBookSummary({ rowCount: rows.size, exceptionCount: exceptions.size });
  return [score, repeat, ...scalar.slice(0, score || repeat ? 1 : 3).map((item) => item.text)].filter(Boolean);
}

function BookResults({
  records, total, page, pageCount, query, timezone, eventsOnly, unitNameById, assetNameById, equipment,
}: {
  records: BookRow[];
  total: number;
  page: number;
  pageCount: number;
  query: URLSearchParams;
  timezone: string;
  eventsOnly?: boolean;
  unitNameById: ReadonlyMap<string, string>;
  assetNameById: ReadonlyMap<string, string>;
  equipment: Awaited<ReturnType<typeof logBookChoices>>["equipment"];
}) {
  const timestamp = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, year: "numeric", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
  const instant = (date: Date) => <time dateTime={date.toISOString()}>{timestamp.format(date)}</time>;
  const back = encodeURIComponent(`${query.toString()}&page=${page}`);
  return (
    <section className="records-ui records-panel" data-testid="log-book-results">
      <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 px-4 py-2">
        <h2 className="font-semibold" aria-live="polite">
          {total} {eventsOnly ? "event" : "record"}{total === 1 ? "" : "s"}
          {pageCount > 1 ? <span className="records-muted text-sm font-normal"> · Page {page} of {pageCount}</span> : null}
        </h2>
        {eventsOnly && total > 0 ? (
          <a className="records-secondary" href={`/staffing/log-book/events.csv?${query.toString()}`}>
            Export all matching events (CSV)
          </a>
        ) : null}
      </header>
      <ul className="divide-y divide-[var(--divider)] border-t border-[var(--divider)]">
        {!records.length ? (
          <li className="records-muted px-4 py-6 text-sm">No records match these filters. Try another date or reset filters.</li>
        ) : records.map((row) => {
          const date = toServiceDateKey(row.operationalDate);
          const recheck = row.followsRecordId || row.requirementKey.startsWith("followup|");
          const kind = recheck ? "Follow-up / recheck" :
            row.scheduleKind === "AD_HOC" || (row.attachmentStableKey && !row.logRequirementKey)
              ? "As needed" : "Scheduled";
          const window = [row.windowStartLocal, row.windowEndLocal].filter((time): time is string => !!time)
            .map(formatLocalClockLabel).join("–");
          const asset = row.assetId ? assetNameById.get(row.assetId) : null;
          const location = row.unitId ? unitNameById.get(row.unitId) : null;
          const answers = answerSummary(row);
          const pending = row.status === "NEEDS_REVIEW";
          const action = row.status === "COMPLETED_WITH_CORRECTIVE_ACTION";
          return (
            <li key={row.id} className="p-4 text-sm [overflow-wrap:anywhere]" data-testid={`log-book-row-${row.id}`}>
              <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <h3 className="font-semibold">{row.templateName}</h3>
                    <span className="records-muted text-xs">v{row.templateVersion}</span>
                  </div>
                  <p><time dateTime={date}>{formatLocalDateLabel(date)}</time>{window && !recheck ? ` · ${window}` : ""}</p>
                  <p className="records-muted text-xs">{kind}{row.recordedByLabel ? ` · ${row.recordedByLabel}` : ""}</p>
                </div>
                <div className="space-y-1">
                  {asset ? <p className="font-medium">{asset}</p> : null}
                  {row.assetId ? (
                    <p className="records-muted">{equipmentRoomLabel(
                      row.placeLabelSnapshot, equipment.get(row.assetId)?.currentRoom,
                    )}</p>
                  ) : row.placeLabelSnapshot || location ? <p>{row.placeLabelSnapshot || location}</p> : null}
                  {answers.map((line, index) => <p key={index} className="line-clamp-2 text-[13px] text-slate-700">{line}</p>)}
                </div>
                <div className="flex flex-wrap items-center gap-3 md:justify-end">
                  <div className="space-y-1">
                    <StatusBadge variant={pending ? "warning" : action ? "in_progress" : "success"}
                      prominence={pending || action || row.outOfStandard ? "default" : "quiet"}>
                      {pending ? "Needs review" : action ? "Action recorded" : "Completed"}
                    </StatusBadge>
                    {row.outOfStandard ? <p className="text-xs font-medium text-amber-900">Out of standard</p> : null}
                  </div>
                  <Link href={`/staffing/log-book/${row.id}?book=${back}`} className="records-secondary"
                    aria-label={`Open ${row.templateName}, ${kind}, ${formatLocalDateLabel(date)}, ${timestamp.format(row.recordedAt)}`}
                    data-testid={`log-book-open-${row.id}`}>
                    Open
                  </Link>
                </div>
              </div>
              <details className="records-muted mt-1 text-xs">
                <summary className="min-h-11 cursor-pointer py-3">
                  Entry details · {row.recordedOnline ? "Online" : "Offline"}
                  {row._count.corrections ? " · Corrected" : ""}
                  {row._count.attachments ? ` · ${row._count.attachments} attachment${row._count.attachments === 1 ? "" : "s"}` : ""}
                </summary>
                <div className="space-y-1 rounded-lg bg-slate-50 p-3 leading-5 text-slate-700">
                  <p>Occurred {instant(row.occurredAt)}</p>
                  <p>Recorded {instant(row.recordedAt)}</p>
                  {row.synchronizedAt ? <p>Synced {instant(row.synchronizedAt)}</p> : null}
                  {asset ? <p>Equipment uses its current name. {row.placeLabelSnapshot
                    ? "The room was saved with this entry."
                    : "This entry has no saved room. Room filters use saved locations only."}</p> : null}
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      {pageCount > 1 ? (
        <nav aria-label="Log Book pages" className="flex flex-wrap items-center justify-center gap-4 border-t border-[var(--divider)] p-3 text-sm">
          {page > 1 ? <Link href={bookPageUrl(query, page - 1)} className="records-secondary">Previous</Link> : null}
          <span>Page {page} of {pageCount}</span>
          {page < pageCount ? <Link href={bookPageUrl(query, page + 1)} className="records-secondary">Next</Link> : null}
        </nav>
      ) : null}
    </section>
  );
}
