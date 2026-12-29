import { notFound, redirect } from "next/navigation";

import {
  ManagerCalendarPage,
  type ManagerCalendarSearchParams,
} from "@/components/operational-calendar/manager-calendar-page";
import { getPartnerFacilitySession } from "@/lib/auth";
import { managerCalendarEnabled } from "@/lib/calendar-preview/manager-calendar-access";
import { requirePartnerOperationalContext } from "@/lib/partner-operational-context";

export default async function PartnerCalendarPage({
  searchParams,
}: {
  searchParams: Promise<ManagerCalendarSearchParams>;
}) {
  if (!managerCalendarEnabled()) notFound();
  const session = await getPartnerFacilitySession();
  if (!session) redirect("/login");
  const context = await requirePartnerOperationalContext();
  return (
    <ManagerCalendarPage
      session={session}
      departmentId={context.activeDepartmentId}
      searchParams={await searchParams}
      path="/partner/calendar"
      departmentPath="/partner/department"
    />
  );
}
