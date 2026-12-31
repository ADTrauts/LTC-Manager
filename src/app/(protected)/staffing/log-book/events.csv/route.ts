import { cookies } from "next/headers";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { getSession } from "@/lib/auth";
import { contentDisposition, sanitizeReportToken } from "@/lib/compliance-report/report-filename";
import { resolveEvidenceAuthority } from "@/lib/operational-evidence/evidence-authority";
import {
  canOpenDepartmentBook, eventRegisterCsv, eventRegisterRoomLabel, logBookQuery, resolveLogBookDepartment,
  searchEvidenceRecords,
} from "@/lib/operational-evidence/log-book";
import { getFacilityServiceDate, loadFacilityTimezone, toServiceDateKey } from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request): Promise<Response> {
  const session = await getSession();
  if (!session?.facilityId) return new Response("Sign in required.", { status: 401 });
  if (!canOpenDepartmentBook(session)) return new Response("Access denied.", { status: 403 });
  const params = new URL(request.url).searchParams;
  const departmentId = params.get("department");
  if (!departmentId || params.get("kind") !== "events") {
    return new Response("Select a department and as-needed events.", { status: 400 });
  }
  const active = await resolveActiveDepartmentForShell(session, await cookies());
  const department = await resolveLogBookDepartment(session, active, departmentId);
  if (!department || !(await resolveEvidenceAuthority(session, session.facilityId, department.id)).canViewLogBook) {
    return new Response("Department unavailable.", { status: 403 });
  }
  const timezone = await loadFacilityTimezone(prisma, session.facilityId);
  const selected = logBookQuery(params, {
    facilityId: session.facilityId,
    departmentId: department.id,
    todayKey: toServiceDateKey(getFacilityServiceDate(timezone)),
  });
  if (!selected?.filters.eventsOnly) return new Response("Check the dates and filters.", { status: 400 });
  const result = await searchEvidenceRecords(session, selected.filters, "eventRegister");
  if (result.total !== result.records.length) {
    return new Response("The event list changed. Refresh and try again.", { status: 409 });
  }
  const roomLabel = await eventRegisterRoomLabel(session.facilityId, selected.filters.spaceId, result.records);
  const room = sanitizeReportToken(roomLabel ?? "");
  return new Response(eventRegisterCsv(result.records, department.name), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": contentDisposition(room ? `as-needed-events_${room}.csv` : "as-needed-events.csv"),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
