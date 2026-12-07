import Link from "next/link";
import { notFound } from "next/navigation";

import type { FacilitySession, PartnerFacilitySession } from "@/lib/auth";
import { loadCalendarPreview, type CalendarPreviewQuery } from "@/lib/calendar-preview/service";
import { previewQueryFields } from "@/lib/calendar-preview/query";
import { CalendarApproval } from "./approval";
import { CalendarPreviewScreen } from "./screen";

export type PreviewSearchParams = Record<string, string | string[] | undefined>;

export async function CalendarPreviewPage({ session, departmentId, searchParams, path, departmentPath }: {
  session: FacilitySession | PartnerFacilitySession;
  departmentId: string;
  searchParams: PreviewSearchParams;
  path: string;
  departmentPath: string;
}) {
  const query: CalendarPreviewQuery = {};
  for (const field of previewQueryFields) {
    const value = searchParams[field];
    if (Array.isArray(value)) notFound();
    if (value !== undefined) query[field] = value;
  }
  const result = await loadCalendarPreview(session, departmentId, query);
  if (result.status === "denied") notFound();
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link href={departmentPath} prefetch={false} className="text-sm underline underline-offset-2">
        Back to Department
      </Link>
      {result.status === "unavailable" ? (
        <section className="space-y-2">
          <h1 className="text-2xl font-semibold">Calendar preview unavailable</h1>
          <p>{result.message}</p>
          <Link href={path} prefetch={false} className="text-sm underline">Start a new preview</Link>
        </section>
      ) : (
        <>
          <CalendarPreviewScreen path={path} result={result} query={query} />
          {result.approval && <CalendarApproval key={result.approval.token} view={result.approval}
            query={{ ...query, date: result.date }} departmentId={departmentId} date={result.date} timezone={result.timezone} />}
        </>
      )}
    </div>
  );
}
