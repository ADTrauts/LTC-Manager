import { AssignmentEligibilityFields } from "./assignment-eligibility-fields";
import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { DepartmentViewNotice } from "@/components/department-view-notice";
import { hasAtLeastRole } from "@/lib/access";
import { departmentViewOnlyNotice } from "@/lib/department-authority/view-notice";
import { loadDepartmentSnapshot } from "@/lib/explanations/department-snapshot";
import { getSession } from "@/lib/auth";
import { loadFacilityTimezone, resolveRequestedServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { shiftScheduleIsoDate } from "@/lib/scheduling/schedule-week-range";
import { isAnyStaffingOperationalFeatureEnabled } from "@/lib/department-operations";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import {
  loadDailyAssignmentBoard,
  loadAssignmentFormOptions,
  loadAssignmentEvents,
  buildAssignmentFulfillmentSummary,
  resolveAssignmentAuthority,
  type AssignmentEventView,
} from "@/lib/scheduling/operational-assignments";
import {
  loadAssignmentPlanView,
} from "@/lib/scheduling/operational-assignments/assignment-plan";
import { buildDietaryCoverageSummary } from "@/lib/scheduling/operational-assignments/build-coverage-summary";
import { prisma } from "@/lib/prisma";
import { loadPlanningCoverageDay } from "@/lib/scheduling/coverage-expectations/load-planning-day";
import { planningAssignmentTemplates } from "@/lib/scheduling/operational-assignments/load-templates";
import { assignmentStatusLabel } from "@/lib/scheduling/operational-assignments/assignment-status";
import type { TemplateView } from "@/lib/scheduling/operational-assignments/template-types";

import {
  createAssignmentAction,
  editAssignmentAction,
  assignmentLifecycleAction,
  reassignAction,
  confirmAssignmentPlanAction,
  reopenAssignmentPlanAction,
} from "./actions";

void editAssignmentAction;
import { applyTemplateAction } from "./template-actions";
import { isCoverageTemplateEffectiveOnDate } from "@/lib/scheduling/coverage-expectations/publication";
import { loadDepartmentVisibility } from "@/lib/department-authority/visibility";
import { AssignmentSpaceScopePicker } from "@/components/assignments/assignment-space-scope-picker";

type AssignmentPageProps = {
  searchParams?: Promise<{ date?: string | string[] | undefined; department?: string | string[] | undefined; notice?: string }>;
};

export default async function AssignmentBoardPage({ searchParams }: AssignmentPageProps) {
  noStore();

  const session = await getSession();
  if (!session?.facilityId) {
    redirect("/login");
  }

  const cookieStore = await cookies();
  const deptNav = await resolveActiveDepartmentForShell(session, cookieStore);
  const query = searchParams ? await searchParams : undefined;
  const visibility = await loadDepartmentVisibility(prisma, session, session.facilityId);
  const requestedDepartmentId = typeof query?.department === "string" ? query.department.trim() : "";
  let boardDepartmentId = deptNav.activeDepartmentId;
  let deptKey = deptNav.activeOperationalDepartmentKey;
  if (
    requestedDepartmentId &&
    (!visibility || visibility.pageDepartmentIds.has(requestedDepartmentId))
  ) {
    const requested = await prisma.department.findFirst({
      where: { id: requestedDepartmentId, facilityId: session.facilityId, isActive: true },
      select: { id: true, key: true },
    });
    if (requested) {
      boardDepartmentId = requested.id;
      deptKey = requested.key;
    }
  }

  const assignmentAuthority = await resolveAssignmentAuthority({
    session,
    departmentId: boardDepartmentId ?? "",
    facilityId: session.facilityId,
  });
  const viewNotice = departmentViewOnlyNotice(assignmentAuthority.reason);
  const canEdit = hasAtLeastRole(session.role, "SUPERVISOR") && assignmentAuthority.canManage && !viewNotice;

  if (!assignmentAuthority.canViewDepartment) {
    return <main className="mx-auto max-w-4xl p-6"><p>Department Assignment access is unavailable.</p><Link href="/dashboard">Open your Dashboard</Link></main>;
  }

  const facilityTimezone = await loadFacilityTimezone(prisma, session.facilityId);
  const selectedDate = resolveRequestedServiceDate(query?.date, facilityTimezone);
  const selectedDateIso = toServiceDateKey(selectedDate);
  function boardDateHref(date?: string) {
    const params = new URLSearchParams();
    if (boardDepartmentId) params.set("department", boardDepartmentId);
    if (date) params.set("date", date);
    const query = params.toString();
    return query ? `/staffing/assignments?${query}` : "/staffing/assignments";
  }
  const assignmentTime = new Intl.DateTimeFormat(undefined, {
    timeZone: facilityTimezone, hour: "2-digit", minute: "2-digit",
  });
  const board = await loadDailyAssignmentBoard({
    facilityId: session.facilityId,
    serviceDate: selectedDateIso,
    departmentId: boardDepartmentId,
    departmentKey: deptKey,
  });

  const planView =
    boardDepartmentId != null
      ? await loadAssignmentPlanView(prisma, {
            facilityId: session.facilityId,
            departmentId: boardDepartmentId!,
            serviceDateKey: selectedDateIso,
          })
      : null;

  const coverageDay = boardDepartmentId ? await loadPlanningCoverageDay(prisma, {
    facilityId: session.facilityId, departmentId: boardDepartmentId, serviceDateKey: selectedDateIso, facilityTimezone,
  }) : null;
  const snapshot = canEdit && boardDepartmentId && coverageDay?.locations.some(row => row.expectations.length) &&
    board.facilityId === session.facilityId && board.serviceDate === selectedDateIso && board.departmentKey === deptKey
    ? await loadDepartmentSnapshot(session, {
        facilityId: board.facilityId, departmentId: boardDepartmentId, timezone: facilityTimezone, now: new Date(),
      })
    : undefined;
  const coverage = boardDepartmentId && coverageDay
    ? await buildDietaryCoverageSummary(prisma, {
        day: coverageDay,
        boardExplanation: snapshot ? { snapshot, plan: planView } : undefined,
        facilityId: session.facilityId,
        departmentId: boardDepartmentId,
        serviceDateKey: selectedDateIso,
        planStatus: planView?.status ?? null,
        assignments: board.assignments.map((a) => {
          const emp = board.employees.find((e) => e.id === a.employeeId);
          return {
            id: a.id,
            employeeId: a.employeeId,
            unitId: a.unitId,
            unitName: a.unitName,
            roleKey: a.roleKey,
            status: a.status,
            coveredSpaceIds: a.spaceIds ?? [],
            startsAt: a.startsAt,
            endsAt: a.endsAt,
            hasCallDown: emp?.hasCallDown ?? false,
          };
        }),
        scheduledEmployeeIds: board.employees.filter((e) => !e.hasCallDown).map((e) => e.id),
        assignedEmployeeIds: board.assignments
          .filter((a) => a.status === "PLANNED" || a.status === "ACTIVE")
          .map((a) => a.employeeId),
        callOffEmployeeIds: board.employees.filter((e) => e.hasCallDown).map((e) => e.id),
      })
    : null;


  const formOptions = canEdit && boardDepartmentId && deptKey
      ? await loadAssignmentFormOptions({
          facilityId: session.facilityId,
          departmentId: boardDepartmentId,
          departmentKey: deptKey,
        })
      : null;
  const templates = canEdit && coverageDay ? planningAssignmentTemplates(coverageDay) : [];

  const fulfillment = templates.length > 0
    ? buildAssignmentFulfillmentSummary({
        templates,
        assignments: board.assignments.filter(row => !coverageDay!.isCalledOff(row.employeeId,
          row.startsAt ? new Date(row.startsAt) : null, row.endsAt ? new Date(row.endsAt) : null)),
        scheduledEmployeeCount: board.employees.filter((e) => !e.hasCallDown).length,
        serviceDate: selectedDateIso,
      })
    : { available: false as const };

  const allAssignmentIds = board.assignments.map((a) => a.id);
  const events =
    allAssignmentIds.length > 0 || planView?.id
      ? await loadAssignmentEvents(allAssignmentIds, session.facilityId, planView?.id ?? null)
      : [];

  const selectedDateLabel = selectedDate.toLocaleDateString(undefined, {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const assignmentsByEmployee = new Map<string, typeof board.assignments>();
  for (const a of board.assignments) {
    const list = assignmentsByEmployee.get(a.employeeId) ?? [];
    list.push(a);
    assignmentsByEmployee.set(a.employeeId, list);
  }

  const activeAssignments = board.assignments.filter((a) => a.status === "PLANNED" || a.status === "ACTIVE");
  const historyAssignments = board.assignments.filter((a) => a.status === "COMPLETED" || a.status === "CANCELLED");

  return (
    <section className="space-y-6">
      {query?.notice ? <p role="status" className="rounded-md bg-zinc-100 p-3 text-sm">{query.notice.slice(0, 2000)}</p> : null}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
            Daily Assignment Board
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-zinc-600">
            Who is working where during each responsibility window — Schedule (hours) stays on the
            Schedule View. Assignment is the official Unit responsibility plan.
            {board.departmentKey ? ` Showing ${board.departmentKey}.` : ""}
          </p>
          {viewNotice ? (
            <div className="mt-3">
              <DepartmentViewNotice notice={viewNotice} />
            </div>
          ) : null}
          {planView ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-zinc-600">
              <span className="rounded-full border border-zinc-300 bg-zinc-50 px-2 py-0.5 font-medium text-zinc-800">
                Plan: {planView.status}
              </span>
              {planView.confirmedByName ? (
                <span>
                  Confirmed by {planView.confirmedByName}
                  {planView.confirmedAt
                    ? ` · ${new Date(planView.confirmedAt).toLocaleString(undefined, { timeZone: facilityTimezone })}`
                    : ""}
                </span>
              ) : null}
              {planView.lastChangedAt ? (
                <span>Last changed {new Date(planView.lastChangedAt).toLocaleString(undefined, { timeZone: facilityTimezone })}</span>
              ) : null}
            </div>
          ) : null}
          {coverage ? (
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              <span className="rounded-md bg-emerald-50 px-2 py-1 text-emerald-800">
                Covered {coverage.covered}
              </span>
              <span className="rounded-md bg-amber-50 px-2 py-1 text-amber-900">
                At Risk {coverage.atRisk}
              </span>
              <span className="rounded-md bg-rose-50 px-2 py-1 text-rose-800">
                Uncovered {coverage.uncovered}
              </span>
              <span className="rounded-md bg-zinc-100 px-2 py-1 text-zinc-700">
                Not Yet Assigned {coverage.notYetAssigned}
              </span>
              <span className="rounded-md bg-zinc-100 px-2 py-1 text-zinc-700">
                Unassigned scheduled {coverage.unassignedScheduledCount}
              </span>
              <span className="rounded-md bg-zinc-100 px-2 py-1 text-zinc-700">
                Call-offs {coverage.callOffAffectedCount}
              </span>
            </div>
          ) : null}
          {canEdit && boardDepartmentId && planView ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {(planView.status === "DRAFT" || planView.status === "REOPENED") && (
                <form action={confirmAssignmentPlanAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="departmentId" value={boardDepartmentId} />
                  <input type="hidden" name="serviceDate" value={selectedDateIso} />
                  <label className="flex items-center gap-2 text-xs text-zinc-700">
                    <input type="checkbox" name="acknowledgeCoverageGaps" value="true" />
                    Acknowledge remaining coverage risks
                  </label>
                  <button
                    type="submit"
                    className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-800"
                  >
                    Confirm plan
                  </button>
                </form>
              )}
              {(planView.status === "CONFIRMED" || planView.status === "CLOSED") && (
                <form action={reopenAssignmentPlanAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="departmentId" value={boardDepartmentId} />
                  <input type="hidden" name="serviceDate" value={selectedDateIso} />
                  <input
                    name="reopenReason"
                    required
                    placeholder="Reason to reopen"
                    className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm"
                  />
                  <button
                    type="submit"
                    className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-800 hover:bg-zinc-50"
                  >
                    Reopen plan
                  </button>
                </form>
              )}
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-900">
              {selectedDateLabel}
            </span>
            <Link href={boardDateHref(shiftScheduleIsoDate(selectedDateIso, -1))} className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-800 hover:bg-zinc-50">
              Previous
            </Link>
            <Link href={boardDateHref(shiftScheduleIsoDate(selectedDateIso, 1))} className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-800 hover:bg-zinc-50">
              Next
            </Link>
            <Link href={boardDateHref()} className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-800 hover:bg-zinc-50">
              Today
            </Link>
            <Link href={`/staffing?date=${selectedDateIso}`} className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-900 hover:bg-emerald-100">
              Schedule
            </Link>
            {isAnyStaffingOperationalFeatureEnabled("cycles", deptKey) ? (
              <Link
                href="/staffing/cycles"
                className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-800 hover:bg-zinc-50"
              >
                Cycle overview
              </Link>
            ) : null}
            {isAnyStaffingOperationalFeatureEnabled("jobFlow", deptKey) ? (
              <Link
                href="/staffing/operations"
                className="rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-zinc-800 hover:bg-zinc-50"
              >
                Operations Board
              </Link>
            ) : null}
          </div>
        </div>
      </header>

      {board.warnings.length > 0 && (
        <article className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <h2 className="text-sm font-semibold text-amber-900">
            Warnings ({board.warnings.length})
          </h2>
          <ul className="mt-2 space-y-1">
            {board.warnings.map((w, i) => (
              <li key={`${w.kind}-${w.employeeId}-${w.assignmentId ?? i}`} className="text-sm text-amber-800">
                {w.message}
              </li>
            ))}
          </ul>
        </article>
      )}

      {/* Create / Reassign forms for Manager+ */}
      {canEdit && formOptions && boardDepartmentId && (
        <div className="grid gap-4 lg:grid-cols-2">
          <article className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold text-zinc-900">Create Assignment</h2>
            <form action={createAssignmentAction} className="mt-3 space-y-2">
              <input type="hidden" name="departmentId" value={boardDepartmentId} />
              <input type="hidden" name="serviceDate" value={selectedDateIso} />
              <AssignmentEligibilityFields employees={formOptions.employees} roles={formOptions.roles} canOverride={assignmentAuthority.canOverride} />
              <select name="unitId" className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm">
                <option value="">Unit (optional)…</option>
                {formOptions.units.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
              {formOptions.spaces.length > 0 ? (
                <AssignmentSpaceScopePicker spaces={formOptions.spaces} />
              ) : null}
              <div className="grid gap-2 sm:grid-cols-2">
                <input type="time" name="startsAt" className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm" placeholder="Start" />
                <input type="time" name="endsAt" className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm" placeholder="End" />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <select name="source" className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm">
                  <option value="SCHEDULED_EMPLOYEE">Scheduled employee</option>
                  <option value="MANUAL_ADDITION">Manual addition</option>
                  <option value="UNSCHEDULED_COVERAGE">Unscheduled coverage</option>
                  <option value="SUPERVISOR_OVERRIDE">Supervisor override</option>
                </select>
                <input
                  type="text"
                  name="changeReason"
                  placeholder="Reason (required for unscheduled / override)"
                  maxLength={500}
                  className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm"
                />
              </div>
              <textarea name="notes" aria-label="Assignment instructions" placeholder="Instructions (optional)" maxLength={4000} className="w-full rounded-md border border-zinc-300 px-2 py-1.5 text-sm" />
              <button type="submit" className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-800">
                Create Assignment
              </button>
            </form>
          </article>

          <article className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold text-zinc-900">Add Coverage / Reassign</h2>
            <form action={reassignAction} className="mt-3 space-y-2">
              <input type="hidden" name="departmentId" value={boardDepartmentId} />
              <input type="hidden" name="serviceDate" value={selectedDateIso} />
              <AssignmentEligibilityFields employees={formOptions.employees} roles={formOptions.roles} canOverride={assignmentAuthority.canOverride} />
              <div className="grid gap-2 sm:grid-cols-2">
                <select name="unitId" className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm">
                  <option value="">Unit (optional)…</option>
                  {formOptions.units.map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
                <select name="mode" className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm">
                  <option value="coverage">Add coverage</option>
                  <option value="reassignment">Temporary reassignment</option>
                  <option value="replace">Replace existing</option>
                </select>
              </div>
              {formOptions.spaces.length > 0 ? (
                <AssignmentSpaceScopePicker spaces={formOptions.spaces} />
              ) : null}
              <div className="grid gap-2 sm:grid-cols-2">
                <input type="time" name="startsAt" className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm" placeholder="Start" />
                <input type="time" name="endsAt" className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm" placeholder="End" />
              </div>
              <select name="existingAssignmentId" className="w-full rounded-md border border-zinc-300 px-2 py-1.5 text-sm">
                <option value="">Replace assignment (optional)…</option>
                {activeAssignments.map((a) => {
                  const emp = board.employees.find((e) => e.id === a.employeeId);
                  const name = emp ? `${emp.lastName}, ${emp.firstName}` : a.employeeId.slice(-6);
                  return (
                    <option key={a.id} value={a.id}>
                      {name} · {a.roleLabel}
                      {a.unitName ? ` · ${a.unitName}` : ""}
                    </option>
                  );
                })}
              </select>
              <input
                type="text"
                name="changeReason"
                required
                placeholder="Reason (required)"
                maxLength={500}
                className="w-full rounded-md border border-zinc-300 px-2 py-1.5 text-sm"
              />
              <textarea name="notes" aria-label="Assignment instructions" placeholder="Instructions (optional)" maxLength={4000} className="w-full rounded-md border border-zinc-300 px-2 py-1.5 text-sm" />
              <button type="submit" className="rounded-md bg-indigo-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-600">
                Add Coverage
              </button>
            </form>
          </article>
        </div>
      )}

      {/* Fulfillment Summary */}
      {fulfillment.available && (
        <article className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold text-zinc-900">Required Position Fulfillment</h2>
          <div className="mt-2 flex flex-wrap gap-4 text-sm">
            <span className="text-zinc-700">
              <strong>{fulfillment.requiredPositions}</strong> required
            </span>
            <span className="text-green-700">
              <strong>{fulfillment.filledPositions}</strong> filled
            </span>
            {fulfillment.unfilledPositions > 0 && (
              <span className="text-amber-700">
                <strong>{fulfillment.unfilledPositions}</strong> unfilled
              </span>
            )}
            {fulfillment.conflicts > 0 && (
              <span className="text-red-700">
                <strong>{fulfillment.conflicts}</strong> conflict{fulfillment.conflicts !== 1 ? "s" : ""}
              </span>
            )}
            {fulfillment.activeCoverageAssignments > 0 && (
              <span className="text-blue-700">
                <strong>{fulfillment.activeCoverageAssignments}</strong> coverage
              </span>
            )}
            {fulfillment.scheduledOnlyEmployees > 0 && (
              <span className="text-zinc-500">
                <strong>{fulfillment.scheduledOnlyEmployees}</strong> scheduled only
              </span>
            )}
          </div>
        </article>
      )}

      {/* Template Management for Manager+ */}
      {canEdit && formOptions && boardDepartmentId && (
        <TemplateManagementSection
          templates={templates}
          departmentId={boardDepartmentId}
          serviceDate={selectedDateIso}
        />
      )}

      {/* Coverage requirement rows */}
      {coverage && coverage.rows.length > 0 && (
        <article className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm" data-testid="assignment-coverage-rows">
          <h2 className="text-sm font-semibold text-zinc-900">Coverage by Unit / Duty</h2>
          <p className="mt-1 text-xs text-zinc-500">
            Staffing coverage is not proof that meal service succeeded.
          </p>
          <ul className="mt-3 divide-y divide-zinc-100">
            {coverage.rows.map((row) => (
              <li key={`${row.templateItemId ?? row.roleKey}-${row.spaceId ?? row.unitId ?? "any"}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="text-zinc-800">
                  {row.spaceName ?? row.unitName} · {row.roleLabel}{row.cycleLabel && ` · ${row.cycleLabel}`}
                  <span className="ml-2 text-xs text-zinc-500">
                    {row.filledCount}/{row.requiredCount}
                  </span>
                </span>
                <span
                  className={
                    row.state === "COVERED"
                      ? "rounded-md bg-emerald-50 px-2 py-0.5 text-xs text-emerald-800"
                      : row.state === "AT_RISK"
                        ? "rounded-md bg-amber-50 px-2 py-0.5 text-xs text-amber-900"
                        : row.state === "UNCOVERED"
                          ? "rounded-md bg-rose-50 px-2 py-0.5 text-xs text-rose-800"
                          : "rounded-md bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700"
                  }
                >
                  {row.state.replaceAll("_", " ")}
                </span>
                {snapshot && row.explanation ? (
                  <details
                    key={JSON.stringify([boardDepartmentId, selectedDateIso, snapshot.loadedAt, coverage.planStatus, row.state, row.filledCount, row.requiredCount])}
                    className="w-full min-w-0 print:hidden"
                    data-testid="coverage-reason"
                  >
                    <summary className="min-h-11 cursor-pointer py-3 font-medium text-teal-800 underline underline-offset-4 focus-visible:outline-2">
                      Why this coverage count?
                      <span className="sr-only"> {row.spaceName ?? row.unitName} · {row.roleLabel} {row.cycleLabel}</span>
                    </summary>
                    <div className="space-y-2 rounded-lg border border-teal-100 bg-teal-50/50 p-3 leading-relaxed text-slate-800">
                      <p>{row.explanation}</p>
                      <p>
                        Vssyl counts each person once for this role and place. Only planned or active Assignments count.
                        A call-off can exclude an Assignment.
                        {row.cycleStableKey ? " When both time windows are known, the Assignment must overlap this Operational Cycle." : ""}
                      </p>
                      <p className="text-xs text-slate-600">Service day {selectedDateIso} · Board loaded {snapshot.loadedAt}</p>
                    </div>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </article>
      )}

      {/* Active assignments by unit */}
      <article className="rounded-xl border border-zinc-200 bg-white shadow-sm" data-testid="assignment-by-unit">
        <div className="border-b border-zinc-200 px-4 py-3">
          <h2 className="text-lg font-semibold text-zinc-900">By Unit</h2>
          <p className="text-sm text-zinc-600">
            Grouped by assigned Unit. Unassigned-to-unit rows appear under Unassigned.
          </p>
        </div>
        <div className="divide-y divide-zinc-100">
          {Array.from(
            activeAssignments.reduce((map, a) => {
              const key = a.unitId ?? "__none__";
              const list = map.get(key) ?? [];
              list.push(a);
              map.set(key, list);
              return map;
            }, new Map<string, typeof activeAssignments>()),
          )
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([unitKey, list]) => {
              const unitName = list[0]?.unitName ?? "Unassigned unit";
              return (
                <div key={unitKey} className="px-4 py-3">
                  <p className="text-sm font-semibold text-zinc-900">{unitName}</p>
                  <ul className="mt-2 space-y-1">
                    {list.map((a) => {
                      const emp = board.employees.find((e) => e.id === a.employeeId);
                      return (
                        <li key={a.id} className="text-sm text-zinc-700">
                          {emp ? `${emp.lastName}, ${emp.firstName}` : "Employee"} · {a.roleLabel}
                          {a.startsAt && a.endsAt
                            ? ` · ${assignmentTime.format(new Date(a.startsAt))}–${assignmentTime.format(new Date(a.endsAt))}`
                            : ""}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          {activeAssignments.length === 0 && (
            <p className="px-4 py-6 text-center text-sm text-zinc-500">No active assignments for this date.</p>
          )}
        </div>
      </article>

      {/* Active assignments by employee */}
      <article className="rounded-xl border border-zinc-200 bg-white shadow-sm">
        <div className="border-b border-zinc-200 px-4 py-3">
          <h2 className="text-lg font-semibold text-zinc-900">By Employee</h2>
          <p className="text-sm text-zinc-600">
            {board.employees.length} scheduled employee{board.employees.length !== 1 ? "s" : ""} ·{" "}
            {activeAssignments.length} active assignment{activeAssignments.length !== 1 ? "s" : ""}
          </p>
        </div>
        <div className="divide-y divide-zinc-100">
          {board.employees.length === 0 && (
            <p className="px-4 py-6 text-center text-sm text-zinc-500">
              No scheduled employees for this date.
            </p>
          )}
          {board.employees.map((emp) => {
            const empAssignments = (assignmentsByEmployee.get(emp.id) ?? [])
              .filter((a) => a.status === "PLANNED" || a.status === "ACTIVE");
            return (
              <div key={emp.id} className="px-4 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-zinc-900">
                      {emp.firstName} {emp.lastName}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {emp.departmentName ?? ""}
                      {emp.scheduledShift ? ` · ${emp.scheduledShift}` : ""}
                      {emp.plannedStart && emp.plannedEnd ? ` · ${emp.plannedStart}–${emp.plannedEnd}` : ""}
                      {emp.unitName ? ` · ${emp.unitName}` : ""}
                    </p>
                  </div>
                  {emp.hasCallDown && (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
                      Call-down: {emp.callDownReason ?? "Unknown"}
                    </span>
                  )}
                </div>

                {empAssignments.length > 0 ? (
                  <div className="mt-2 space-y-1.5">
                    {empAssignments.map((a) => {
                      const statusInfo = assignmentStatusLabel(a.status);
                      const toneClasses = {
                        neutral: "border-zinc-200 bg-zinc-50",
                        active: "border-blue-200 bg-blue-50",
                        completed: "border-green-200 bg-green-50",
                        cancelled: "border-zinc-200 bg-zinc-100 opacity-60",
                      }[statusInfo.tone];
                      return (
                        <div key={a.id} className={`rounded-lg border p-2 ${toneClasses}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium text-zinc-900">
                              {a.roleLabel}
                              {a.source !== "MANUAL" && (
                                <span className="ml-1.5 text-xs font-normal text-zinc-500">
                                  ({a.source.toLowerCase()})
                                </span>
                              )}
                            </span>
                            <div className="flex items-center gap-1">
                              <span className="rounded-full bg-white px-2 py-0.5 text-xs text-zinc-600 shadow-sm">
                                {statusInfo.label}
                              </span>
                              {canEdit && (
                                <LifecycleButtons assignmentId={a.id} status={a.status} />
                              )}
                            </div>
                          </div>
                          <p className="mt-0.5 text-xs text-zinc-600">
                            {a.unitName ?? "No unit"}
                            {a.operationLabel ? ` · ${a.operationLabel}` : ""}
                            {a.startsAt && a.endsAt
                              ? ` · ${assignmentTime.format(new Date(a.startsAt))}–${assignmentTime.format(new Date(a.endsAt))}`
                              : ""}
                          </p>
                          {a.scopeKind === "SPACES" ? (
                            <p className="mt-0.5 text-xs text-zinc-600" data-testid="assignment-location-scope">
                              {a.scopeSummaryLabel}
                            </p>
                          ) : a.unitName ? (
                            <p className="mt-0.5 text-xs text-zinc-500">Entire Unit</p>
                          ) : null}
                          {a.notes && (
                            <p className="mt-1 text-xs italic text-zinc-500">{a.notes}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  !emp.hasCallDown && (
                    <p className="mt-1 text-xs text-zinc-400">No assignments</p>
                  )
                )}
              </div>
            );
          })}
        </div>
      </article>

      {/* History */}
      {historyAssignments.length > 0 && (
        <details className="rounded-xl border border-zinc-200 bg-white shadow-sm" data-testid="assignment-completed-list">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-zinc-700">
            Completed / Cancelled ({historyAssignments.length})
          </summary>
          <div className="divide-y divide-zinc-100 border-t border-zinc-100">
            {historyAssignments.map((a) => {
              const statusInfo = assignmentStatusLabel(a.status);
              return (
                <div key={a.id} className="px-4 py-2" data-testid={`completed-assignment-${a.id}`}>
                  <p className="text-sm text-zinc-700">
                    {a.roleLabel} — {a.scopeSummaryLabel}
                    <span className="ml-2 text-xs text-zinc-500">{statusInfo.label}</span>
                  </p>
                  {a.notes ? <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-600">{a.notes}</p> : null}
                  {canEdit && assignmentAuthority.canReopen && a.status === "COMPLETED" ? <form action={assignmentLifecycleAction} className="mt-2 flex gap-2">
                    <input type="hidden" name="assignmentId" value={a.id} />
                    <input type="hidden" name="action" value="reopen" />
                    <input name="changeReason" aria-label="Reason to reopen Assignment" required maxLength={500} placeholder="Reason to reopen" className="rounded-md border border-zinc-300 p-2 text-sm" />
                    <button type="submit" className="rounded-md border border-zinc-300 px-3 py-2 text-sm">Reopen Assignment</button>
                  </form> : null}
                </div>
              );
            })}
          </div>
        </details>
      )}
      {/* Assignment History */}
      {events.length > 0 && (
        <AssignmentHistory events={events} facilityTimezone={facilityTimezone} />
      )}
    </section>
  );
}

function AssignmentHistory({ events, facilityTimezone }: { events: AssignmentEventView[]; facilityTimezone: string }) {
  return (
    <details className="rounded-xl border border-zinc-200 bg-white shadow-sm">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-zinc-700">
        Assignment History ({events.length})
      </summary>
      <div className="max-h-64 divide-y divide-zinc-100 overflow-y-auto border-t border-zinc-100">
        {events.map((e) => (
          <div key={e.id} className="px-4 py-2 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-medium text-zinc-800">{e.summary}</span>
              <span className="whitespace-nowrap text-xs text-zinc-400">
                {new Date(e.createdAt).toLocaleString(undefined, {
                  timeZone: facilityTimezone,
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </div>
            <p className="text-xs text-zinc-500">
              {e.actorName ?? "System"}
              {e.fromStatus && e.toStatus ? ` · ${e.fromStatus} → ${e.toStatus}` : ""}
            </p>
          </div>
        ))}
      </div>
    </details>
  );
}

function TemplateManagementSection({
  templates,
  departmentId,
  serviceDate,
}: {
  templates: TemplateView[];
  departmentId: string;
  serviceDate: string;
}) {
  const applicable = templates.filter(
    (template) =>
      template.status != null &&
      isCoverageTemplateEffectiveOnDate(
        {
          status: template.status,
          isActive: template.isActive,
          effectiveFrom: template.effectiveFrom ?? null,
          effectiveTo: template.effectiveTo ?? null,
        },
        serviceDate,
      ),
  );

  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-zinc-900">Apply published Coverage</h2>
      <p className="mt-1 text-xs text-zinc-600">
        Coverage requirements are configured in Department Builder. This board can place people
        from a published requirement that is effective on this date. A draft cannot be applied.
      </p>
      <p className="mt-2 text-xs">
        <a
          className="font-medium text-zinc-800 underline-offset-2 hover:underline"
          href={`/build/departments/${departmentId}?tab=people`}
        >
          Open Coverage requirements
        </a>
      </p>
      {applicable.length > 0 ? (
        <form action={applyTemplateAction} className="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="departmentId" value={departmentId} />
          <input type="hidden" name="serviceDate" value={serviceDate} />
          {applicable.map(template => <input key={template.id} type="hidden" name={`selection:${template.id}`} value={template.selectionRevision} />)}
          <select name="templateId" required className="rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm">
            <option value="">Select published Coverage…</option>
            {applicable.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name} ({template.totalPositions} required)
              </option>
            ))}
          </select>
          <button type="submit" className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-800">
            Apply
          </button>
        </form>
      ) : (
        <p className="mt-3 text-sm text-zinc-500">No published Coverage is effective on this date.</p>
      )}
    </section>
  );
}

function LifecycleButtons({ assignmentId, status }: { assignmentId: string; status: string }) {
  return (
    <span className="flex gap-0.5">
      {status === "PLANNED" && (
        <form action={assignmentLifecycleAction} className="inline">
          <input type="hidden" name="assignmentId" value={assignmentId} />
          <input type="hidden" name="action" value="activate" />
          <button type="submit" className="rounded border border-blue-300 bg-blue-50 px-1.5 py-0.5 text-xs text-blue-800 hover:bg-blue-100" title="Mark Active">
            Activate
          </button>
        </form>
      )}
      {status === "ACTIVE" && (
        <form action={assignmentLifecycleAction} className="inline">
          <input type="hidden" name="assignmentId" value={assignmentId} />
          <input type="hidden" name="action" value="complete" />
          <button type="submit" className="rounded border border-green-300 bg-green-50 px-1.5 py-0.5 text-xs text-green-800 hover:bg-green-100" title="Mark Complete">
            Complete
          </button>
        </form>
      )}
      {(status === "PLANNED" || status === "ACTIVE") && (
        <form action={assignmentLifecycleAction} className="inline">
          <input type="hidden" name="assignmentId" value={assignmentId} />
          <input type="hidden" name="action" value="cancel" />
          <button type="submit" className="rounded border border-zinc-300 bg-zinc-50 px-1.5 py-0.5 text-xs text-zinc-600 hover:bg-zinc-100" title="Cancel">
            Cancel
          </button>
        </form>
      )}
    </span>
  );
}
