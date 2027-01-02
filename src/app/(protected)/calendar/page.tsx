import { readCalendarEntries } from "@/lib/run-calendar/store";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { CalendarDepartmentChoice } from "@/components/operational-calendar/calendar-department-choice";
import { RunCalendarClient } from "@/components/operational-calendar/run-calendar-client";
import { hasAtLeastRole } from "@/lib/access";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { getSession } from "@/lib/auth";
import { runCalendarDepartmentChoice } from "@/lib/calendar-preview/authority";
import { loadRunCalendar } from "@/lib/calendar-preview/manager-calendar";
import {
  managerCalendarEnabled,
  type ManagerCalendarQuery,
} from "@/lib/calendar-preview/manager-calendar-access";

export default async function RunCalendarPage({
  searchParams,
}: {
  searchParams: Promise<ManagerCalendarQuery>;
}) {
  if (!managerCalendarEnabled()) notFound();
  const session = await getSession();
  if (!session) redirect("/login");
  if (
    session.authKind !== "user" ||
    session.authMethod !== "PASSWORD" ||
    !hasAtLeastRole(session.role, "MANAGER")
  ) notFound();

  // The shell selection supplies a candidate only. The reader checks current authority again.
  const nav = await resolveActiveDepartmentForShell(session, await cookies());
  const departmentId = nav.activeDepartmentId;
  if (!departmentId) {
    const department = await runCalendarDepartmentChoice(session, nav);
    if (!department) notFound();
    return <CalendarDepartmentChoice department={department} />;
  }
  const result = await loadRunCalendar(session, departmentId, await searchParams);
  if (result.status === "denied") notFound();

  const calendarEntries = result.status === "display"
    ? await readCalendarEntries(session, departmentId, result.selection)
    : { status: "unavailable" as const };
  if (calendarEntries.status === "denied") notFound();
  return (
    <div data-run-calendar="">
      {result.status === "display" ? (
        <RunCalendarClient
          key={JSON.stringify([session.facilityId, departmentId, session.uid])}
          departmentId={departmentId}
          calendarEntries={calendarEntries}
          snapshot={result.snapshot}
          selection={result.selection}
        />
      ) : (
        <section className="space-y-2 py-6">
          <h1 className="text-2xl font-semibold">Calendar unavailable</h1>
          <p>
            {result.status === "invalid"
              ? "Choose an available date, view and location."
              : "The Calendar could not be read. Try again."}
          </p>
          <Link href="/calendar" prefetch={false} className="text-sm underline">Open Calendar</Link>
        </section>
      )}
    </div>
  );
}
