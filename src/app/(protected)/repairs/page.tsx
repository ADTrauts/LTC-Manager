import Link from "next/link";
import { cookies } from "next/headers";
import { unstable_noStore as noStore } from "next/cache";
import { redirect } from "next/navigation";

import { hasAtLeastRole } from "@/lib/access";
import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import {
  assetNotRetiredWhere,
  compareRepairsForQueue,
  departmentDisplayLabel,
  formatAssetLocationLabel,
  parseRepairQueueFilter,
  preferredRepairProviderDisplayLabel,
  presentWorkOrderPriority,
  presentWorkOrderStatus,
  projectAssetResponsibility,
  repairDepartmentWhere,
  repairMatchesQueueFilter,
  repairOpenedAgeLabel,
  repairSourceCompactLine,
  repairSourceKind,
  responsibleOrganizationDisplayLabel,
  workOrderPriorityAuthorityLabel,
  workOrderStatusAuthorityLabel,
  type RepairQueueFilter,
} from "@/lib/asset-operations";
import { getOperationalEmployeeIdForSession } from "@/lib/session-employee";
import { repairCompanyWhere } from "@/lib/department-authority/asset-maintainers";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { presentPmWorkOrderContext } from "@/lib/preventive-maintenance/pm-context";
import { formatProjectedDateLabel } from "@/lib/preventive-maintenance/presentation";
import { presentPmWorkOrderKindLabel } from "@/lib/preventive-maintenance/run-board";
import { issueDetailPath } from "@/lib/work/issues/issue-copy";

import { RepairCreateForm } from "./repair-create-form";
import { RepairsPageClient } from "./repairs-page-client";

type RepairsPageProps = {
  searchParams: Promise<{ status?: string; q?: string }>;
};

const FILTER_TABS: Array<{ value: RepairQueueFilter; label: string }> = [
  { value: "OPEN", label: "Open work" },
  { value: "URGENT", label: "Emergency / Urgent" },
  { value: "UNASSIGNED", label: "Unassigned" },
  { value: "ASSIGNED", label: "Assigned" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "ON_HOLD", label: "On hold" },
  { value: "COMPLETED", label: "Completed" },
  { value: "MINE", label: "My work" },
  { value: "PREVENTIVE", label: "Preventive" },
  { value: "ALL", label: "All" },
];

function filterHref(status: RepairQueueFilter, q: string) {
  const params = new URLSearchParams();
  if (status !== "OPEN") params.set("status", status);
  if (q.trim()) params.set("q", q.trim());
  const qs = params.toString();
  return qs ? `/repairs?${qs}` : "/repairs";
}

export default async function RepairsPage({ searchParams }: RepairsPageProps) {
  noStore();

  const session = await getSession();
  if (!session?.facilityId) {
    redirect("/login");
  }
  const facilityId = session.facilityId;
  const params = await searchParams;
  const isTechnicianView = !hasAtLeastRole(session.role, "SUPERVISOR");
  const statusFilter = parseRepairQueueFilter(
    typeof params.status === "string"
      ? params.status
      : isTechnicianView
        ? "MINE"
        : undefined,
  );
  const q = typeof params.q === "string" ? params.q.trim() : "";
  const viewerEmployeeId = await getOperationalEmployeeIdForSession(session);

  const cookieStore = await cookies();
  const deptNav = await resolveActiveDepartmentForShell(session, cookieStore);
  const departmentWhere = repairDepartmentWhere(deptNav.activeDepartmentId);
  const companyWhere = await repairCompanyWhere(prisma, session, facilityId);

  const [units, assets, vendors, repairs] = await Promise.all([
    prisma.unit.findMany({
      where: { isActive: true, facilityId },
      orderBy: { displayOrder: "asc" },
      select: { id: true, name: true },
    }),
    prisma.asset.findMany({
      where: {
        unit: { facilityId },
        ...assetNotRetiredWhere(),
      },
      orderBy: { assetCode: "asc" },
      select: {
        id: true,
        assetCode: true,
        name: true,
        unitId: true,
        vendorId: true,
        vendor: { select: { name: true } },
      },
    }),
    prisma.vendor.findMany({
      where: { facilityId, ...companyWhere },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.repair.findMany({
      where: {
        unit: { facilityId },
        ...departmentWhere,
        ...(q
          ? {
              OR: [
                { title: { contains: q, mode: "insensitive" } },
                { repairCode: { contains: q, mode: "insensitive" } },
                { description: { contains: q, mode: "insensitive" } },
                { asset: { name: { contains: q, mode: "insensitive" } } },
                { asset: { assetCode: { contains: q, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      include: {
        unit: { select: { name: true } },
        asset: {
          select: {
            assetCode: true,
            name: true,
            criticality: true,
            department: { select: { id: true, name: true } },
            responsibleOrganization: {
              select: { id: true, name: true, isActive: true },
            },
            vendor: {
              select: {
                id: true,
                name: true,
                phone: true,
                email: true,
                contactName: true,
              },
            },
            space: { select: { name: true } },
          },
        },
        vendor: { select: { id: true, name: true } },
        responsibleDepartment: { select: { id: true, name: true } },
        assignedEmployee: { select: { firstName: true, lastName: true } },
        maintenanceCategory: { select: { label: true } },
        space: { select: { name: true } },
        issue: { select: { id: true, summary: true, status: true } },
        pmOccurrence: {
          select: {
            id: true,
            scheduledDate: true,
            planVersion: { select: { name: true } },
          },
        },
      },
    }),
  ]);

  const filtered = repairs
    .filter((repair) =>
      repairMatchesQueueFilter(repair.status, statusFilter, {
        priority: repair.priority,
        assignedEmployeeId: repair.assignedEmployeeId,
        viewerEmployeeId,
        workOrderKind: repair.workOrderKind,
      }),
    )
    .sort(compareRepairsForQueue);

  const emptyMessage =
    repairs.length === 0 && !q
      ? null
      : filtered.length === 0
        ? "No Work Orders match these filters."
        : null;
  const isEmpty = repairs.length === 0 && !q;

  return (
    <section className="space-y-6" data-testid="repairs-page">
      <RepairsPageClient
        role={session.role}
        isEmpty={isEmpty}
        technicianView={isTechnicianView}
        createForm={<RepairCreateForm units={units} assets={assets} vendors={vendors} />}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <nav
          className="flex flex-wrap gap-2"
          aria-label="Work Order status filters"
          data-testid="repairs-status-filters"
        >
          {FILTER_TABS.map((tab) => {
            const active = statusFilter === tab.value;
            return (
              <Link
                key={tab.value}
                href={filterHref(tab.value, q)}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "inline-flex min-h-10 items-center rounded-md bg-zinc-900 px-3 text-sm font-semibold text-white"
                    : "inline-flex min-h-10 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
                }
                data-testid={`repairs-filter-${tab.value}`}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
        <form method="get" className="flex min-h-10 gap-2" role="search">
          {statusFilter !== "OPEN" ? (
            <input type="hidden" name="status" value={statusFilter} />
          ) : null}
          <label className="sr-only" htmlFor="repairs-search">
            Search Work Orders
          </label>
          <input
            id="repairs-search"
            name="q"
            defaultValue={q}
            placeholder="Search asset or title"
            className="min-w-0 flex-1 rounded-md border border-zinc-300 px-3 py-2 text-sm sm:w-56"
          />
          <button
            type="submit"
            className="inline-flex min-h-10 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-900 hover:bg-zinc-50"
          >
            Search
          </button>
        </form>
      </div>

      {!isEmpty ? (
      <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
        <h2 className="sr-only">Work Order queue</h2>
        <div className="space-y-3" data-testid="repairs-queue">
          {filtered.map((repair) => {
            const linkedIssue = repair.issue;
            const sourceKind = repairSourceKind({
              workOrderKind: repair.workOrderKind,
              hasLinkedAssetIssue: Boolean(linkedIssue),
            });
            const pmContext = presentPmWorkOrderContext({
              workOrderKind: repair.workOrderKind,
              pmOccurrence: repair.pmOccurrence,
            });
            const sourceLine = pmContext
              ? `Preventive Maintenance · ${pmContext.planName} · Scheduled ${formatProjectedDateLabel(pmContext.scheduledDate, { includeYear: true })}`
              : repairSourceCompactLine({
                  kind: sourceKind,
                  issueSummary: linkedIssue?.summary ?? null,
                });
            const responsibility = projectAssetResponsibility({
              department: repair.asset?.department ?? repair.responsibleDepartment,
              responsibleOrganization: repair.asset?.responsibleOrganization ?? null,
              preferredRepairProvider: repair.asset?.vendor ?? null,
            });
            const locationLabel = formatAssetLocationLabel({
              unitName: repair.unit.name,
              spaceName: repair.space?.name ?? (repair.workOrderKind === "PREVENTIVE" ? null : repair.asset?.space?.name ?? null),
            });
            const assigneeName = repair.assignedEmployee
              ? `${repair.assignedEmployee.firstName} ${repair.assignedEmployee.lastName}`.trim()
              : "Unassigned";
            const woStatus = workOrderStatusAuthorityLabel(presentWorkOrderStatus(repair.status));
            const woPriority = workOrderPriorityAuthorityLabel(
              presentWorkOrderPriority(repair.priority),
            );
            const subject = repair.asset
              ? `${repair.asset.assetCode} · ${repair.asset.name}`
              : repair.title;
            const actualProvider = repair.vendor?.name ?? null;

            return (
              <article
                key={repair.id}
                className="rounded-lg border border-zinc-200 p-3"
                data-testid="repair-queue-row"
                data-source-kind={sourceKind}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-semibold text-zinc-900">
                      <span className="text-zinc-500">{repair.repairCode}</span>
                      {" · "}
                      {repair.title}
                    </p>
                    <p className="text-sm text-zinc-800">{subject}</p>
                    <p className="text-xs text-zinc-600">{locationLabel}</p>
                    <p className="text-xs font-medium text-zinc-800" data-testid="repair-queue-kind">
                      {presentPmWorkOrderKindLabel(repair.workOrderKind)}
                    </p>
                    <p className="text-xs text-zinc-700" data-testid="repair-queue-source">
                      {sourceLine}
                    </p>
                    <dl className="mt-1 grid gap-x-4 gap-y-0.5 text-xs text-zinc-600 sm:grid-cols-2">
                      <div>
                        <dt className="inline text-zinc-500">Department: </dt>
                        <dd className="inline">
                          {departmentDisplayLabel(responsibility.department)}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline text-zinc-500">Maintainer: </dt>
                        <dd className="inline">
                          {responsibleOrganizationDisplayLabel(
                            responsibility.responsibleOrganization,
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline text-zinc-500">Vendor: </dt>
                        <dd className="inline">
                          {actualProvider ?? "No external provider assigned"}
                        </dd>
                      </div>
                      {!actualProvider && responsibility.preferredRepairProvider ? (
                        <div>
                          <dt className="inline text-zinc-500">Preferred vendor: </dt>
                          <dd className="inline">
                            {preferredRepairProviderDisplayLabel(
                              responsibility.preferredRepairProvider,
                            )}
                          </dd>
                        </div>
                      ) : null}
                      <div>
                        <dt className="inline text-zinc-500">Technician: </dt>
                        <dd className="inline">{assigneeName}</dd>
                      </div>
                      {repair.maintenanceCategory ? (
                        <div>
                          <dt className="inline text-zinc-500">Category: </dt>
                          <dd className="inline">{repair.maintenanceCategory.label}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt className="inline text-zinc-500">Opened: </dt>
                        <dd className="inline">{repairOpenedAgeLabel(repair.requestedAt)}</dd>
                      </div>
                    </dl>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span
                      className="rounded bg-zinc-100 px-2 py-1 text-xs font-medium text-zinc-800"
                      data-testid="repair-queue-status"
                    >
                      {woStatus}
                      {` · ${woPriority}`}
                      {repair.holdReason ? ` · ${repair.holdReason}` : ""}
                    </span>
                    <Link
                      href={issueDetailPath(repair.id)}
                      className="inline-flex min-h-10 items-center rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-900 hover:bg-zinc-50"
                    >
                      Open Work Order
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
          {emptyMessage ? (
            <p className="text-sm text-zinc-500" data-testid="repairs-empty">
              {emptyMessage}
            </p>
          ) : null}
        </div>
      </section>
      ) : null}
      </RepairsPageClient>
    </section>
  );
}
