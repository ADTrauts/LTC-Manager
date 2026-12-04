import { redirect } from "next/navigation";

import { CalendarPreviewPage, type PreviewSearchParams } from "@/components/calendar-preview/page";
import { getPartnerFacilitySession } from "@/lib/auth";
import { requirePartnerOperationalContext } from "@/lib/partner-operational-context";

export default async function PartnerCalendarPreviewPage({
  searchParams,
}: {
  searchParams: Promise<PreviewSearchParams>;
}) {
  const session = await getPartnerFacilitySession();
  if (!session) redirect("/login");
  const context = await requirePartnerOperationalContext();
  return (
    <CalendarPreviewPage
      session={session}
      departmentId={context.activeDepartmentId}
      searchParams={await searchParams}
      path="/partner/calendar-preview"
      departmentPath="/partner/department"
    />
  );
}
