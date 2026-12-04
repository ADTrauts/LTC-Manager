import { redirect } from "next/navigation";

import { CalendarPreviewPage, type PreviewSearchParams } from "@/components/calendar-preview/page";
import { getSession } from "@/lib/auth";

export default async function DepartmentCalendarPreviewPage({
  params, searchParams,
}: {
  params: Promise<{ departmentId: string }>;
  searchParams: Promise<PreviewSearchParams>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { departmentId } = await params;
  const departmentPath = `/build/departments/${encodeURIComponent(departmentId)}`;
  return (
    <CalendarPreviewPage
      session={session}
      departmentId={departmentId}
      searchParams={await searchParams}
      path={`${departmentPath}/calendar-preview`}
      departmentPath={departmentPath}
    />
  );
}
