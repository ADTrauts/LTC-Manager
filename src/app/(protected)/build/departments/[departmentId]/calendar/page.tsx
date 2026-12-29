import { redirect } from "next/navigation";

import {
  ManagerCalendarPage,
  type ManagerCalendarSearchParams,
} from "@/components/operational-calendar/manager-calendar-page";
import { getSession } from "@/lib/auth";
import { managerCalendarEnabled } from "@/lib/calendar-preview/manager-calendar-access";
import { notFound } from "next/navigation";

export default async function DepartmentCalendarPage({
  params, searchParams,
}: {
  params: Promise<{ departmentId: string }>;
  searchParams: Promise<ManagerCalendarSearchParams>;
}) {
  if (!managerCalendarEnabled()) notFound();
  const session = await getSession();
  if (!session) redirect("/login");
  const { departmentId } = await params;
  const departmentPath = `/build/departments/${encodeURIComponent(departmentId)}`;
  return (
    <ManagerCalendarPage
      session={session}
      departmentId={departmentId}
      searchParams={await searchParams}
      path={`${departmentPath}/calendar`}
      departmentPath={departmentPath}
    />
  );
}
