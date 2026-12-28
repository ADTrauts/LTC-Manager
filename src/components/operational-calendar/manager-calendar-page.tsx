import Link from "next/link";
import { notFound } from "next/navigation";

import type { FacilitySession, PartnerFacilitySession } from "@/lib/auth";
import {
  managerCalendarEnabled,
  type ManagerCalendarQuery,
} from "@/lib/calendar-preview/manager-calendar-access";
import {
  loadManagerCalendar,
  type ManagerCalendarResult,
} from "@/lib/calendar-preview/manager-calendar";

import { ManagerCalendarClient } from "./manager-calendar-client";

export type ManagerCalendarSearchParams = ManagerCalendarQuery;

function tomorrowAfter(today: string): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export async function ManagerCalendarPage({
  session,
  departmentId,
  searchParams,
  path,
  departmentPath,
  enabled = managerCalendarEnabled(),
  load = loadManagerCalendar,
}: {
  session: FacilitySession | PartnerFacilitySession;
  departmentId: string;
  searchParams: ManagerCalendarSearchParams;
  path: string;
  departmentPath: string;
  enabled?: boolean;
  load?: typeof loadManagerCalendar;
}) {
  if (!enabled) notFound();
  const result: ManagerCalendarResult = await load(session, departmentId, searchParams);
  if (result.status === "denied") notFound();
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link href={departmentPath} prefetch={false} className="text-sm underline underline-offset-2">
        Back to Department
      </Link>
      {result.status === "invalid" ? (
        <section className="space-y-2">
          <h1 className="text-2xl font-semibold">Calendar selection unavailable</h1>
          <p>Choose a future facility date, a Week, Month or Day view, and an authorized place.</p>
          <Link href={path} prefetch={false} className="text-sm underline">Open tomorrow</Link>
        </section>
      ) : result.status === "unavailable" ? (
        <section className="space-y-2">
          <h1 className="text-2xl font-semibold">Calendar unavailable</h1>
          <p>The Calendar could not be read. Reload to try again.</p>
          <Link href={path} prefetch={false} className="text-sm underline">Open tomorrow</Link>
        </section>
      ) : (
        <ManagerCalendarClient
          path={path}
          minDate={tomorrowAfter(result.snapshot.today)}
          selection={result.selection}
          snapshot={result.snapshot}
        />
      )}
    </div>
  );
}
