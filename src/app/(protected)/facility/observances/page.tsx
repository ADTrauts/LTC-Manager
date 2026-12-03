import { randomUUID } from "node:crypto";
import { notFound, redirect } from "next/navigation";

import { getSession } from "@/lib/auth";
import { listFacilityAdministratorCandidates } from "@/lib/facility-administrator";
import { federalHolidayReferenceById, federalHolidayReferencesForYear } from "@/lib/facility-date-context/federal-holidays";
import { getDateContextAccess, loadObservanceWorkspace } from "@/lib/facility-date-context/service";
import { getFacilityServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { prisma } from "@/lib/prisma";

import { DrafterAccessForm, ObservanceEditor } from "./forms";

const panel = "rounded-lg border border-zinc-200 bg-white p-4 sm:p-5";
const confirmation = new Map([
  ["DRAFT", "Private draft saved."], ["PUBLISH", "Observance published."],
  ["CORRECT", "Correction published."], ["CANCEL", "Observance cancelled."],
]);
const statusLabels = { DRAFT: "Private draft", PUBLISHED: "Published", CANCELLED: "Cancelled" } as const;

function describeReference(id: string | null) {
  const ref = id && federalHolidayReferenceById(id);
  return ref ? ref.label + " · " + (ref.kind === "observed" ? "Federal observed date" : "Actual date") + " " + ref.serviceDate : null;
}

export default async function FacilityObservancesPage({ searchParams }: {
  searchParams: Promise<{ year?: string; saved?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.authKind !== "user" || session.authMethod === "QUICK_PIN") notFound();
  const actor = { facilityId: session.facilityId, actorUserId: session.uid };
  const access = await getDateContextAccess(prisma, actor);
  if (access !== "ADMIN" && access !== "DRAFTER") notFound();
  const facility = await prisma.facility.findUniqueOrThrow({
    where: { id: session.facilityId }, select: { displayName: true, timezone: true },
  });
  const query = await searchParams;
  const today = toServiceDateKey(getFacilityServiceDate(facility.timezone));
  const year = typeof query.year === "string" && /^[1-9]\d{3}$/.test(query.year) ? Number(query.year) : Number(today.slice(0, 4));
  const [workspace, candidates] = await Promise.all([
    loadObservanceWorkspace(prisma, { ...actor, year }),
    access === "ADMIN" ? listFacilityAdministratorCandidates(prisma, {
      facilityId: actor.facilityId, excludeUserIds: [actor.actorUserId],
    }) : [],
  ]);
  const admin = workspace.access === "ADMIN";
  const references = federalHolidayReferencesForYear(year);
  const observances = workspace.observances.toSorted((left, right) =>
    left.revisions[0].serviceDate.localeCompare(right.revisions[0].serviceDate) ||
    left.revisions[0].label.localeCompare(right.revisions[0].label));
  const available = candidates.filter((candidate) => candidate.roleKey && !workspace.drafterIds.includes(candidate.userId))
    .map((candidate) => ({ id: candidate.userId, label: candidate.displayName + " (" + candidate.email + ")" }));
  const current = workspace.drafterIds.map((id) => {
    const user = candidates.find((candidate) => candidate.userId === id);
    return { id, label: user ? user.displayName + " (" + user.email + ")" : "Inactive designation (" + id + ")" };
  });
  const notice = query.saved && confirmation.get(query.saved);
  const draftId = randomUUID();

  return (
    <main className="mx-auto max-w-3xl space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Facility observances</h1>
        <p className="mt-1 text-sm text-zinc-600">{facility.displayName} · {facility.timezone}</p>
        <p className="mt-2 text-sm text-zinc-700">Departments continue to set their own service hours, coverage and assignments.</p>
      </header>

      {notice && <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">{notice}</p>}

      <form action="/facility/observances" className="flex items-end gap-2">
        <label className="text-sm font-medium">Year
          <input className="ml-2 w-24 rounded-md border border-zinc-300 px-2 py-1.5" type="number" name="year" min="1000" max="9999" required defaultValue={year} key={year} />
        </label>
        <button className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm">Show year</button>
      </form>

      <section className={panel}>
        <h2 className="text-lg font-semibold">Facility observances for {year}</h2>
        {observances.length === 0 ? <p className="mt-2 text-sm text-zinc-600">No facility observances or drafts visible to you for this year.</p> : (
          <ul className="mt-2 divide-y divide-zinc-200">
            {observances.map(({ id, revisions }) => {
              const latest = revisions[0];
              const editable = latest.status === "DRAFT";
              return (
                <li key={id} id={"observance-" + id} className="space-y-2 py-3">
                  <h3 className="font-semibold">{latest.label}</h3>
                  <p className="text-sm">{latest.serviceDate} · {statusLabels[latest.status]}</p>
                  {!latest.serviceDate.startsWith(String(year)) && (
                    <p className="text-sm text-zinc-600">Moved from {year}. Revision history shows the earlier date.</p>
                  )}
                  {latest.referenceId && <p className="text-sm text-zinc-600">U.S. reference · {describeReference(latest.referenceId)}</p>}
                  {(editable || (admin && latest.status === "PUBLISHED")) && (
                    <details className="rounded-md border border-zinc-200 p-3">
                      <summary className="cursor-pointer text-sm font-medium">{editable ? (admin ? "Review or publish draft" : "Edit private draft") : "Correct or cancel observance"}</summary>
                      <div className="mt-3">
                        <ObservanceEditor key={latest.number} facilityId={actor.facilityId} references={references} canPublish={admin}
                          mode={editable ? "draft" : "published"}
                          initial={{ id, revision: latest.number, label: latest.label, serviceDate: latest.serviceDate, referenceId: latest.referenceId }} />
                      </div>
                    </details>
                  )}
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">Revision history</summary>
                    <ol className="mt-2 space-y-2 border-l border-zinc-200 pl-3 text-sm">
                      {revisions.map((revision) => (
                        <li key={revision.number}>
                          <p>Revision {revision.number} · {statusLabels[revision.status]} · {revision.label} · {revision.serviceDate}</p>
                          <p className="text-zinc-600">{revision.actorName} · {revision.governingTimezone} · {revision.recordedAt.toLocaleString("en-US", {
                            timeZone: revision.governingTimezone, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
                          })}</p>
                          {revision.reason && <p className="text-zinc-700">{revision.reason}</p>}
                        </li>
                      ))}
                    </ol>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={panel}>
        <h2 className="mb-3 text-lg font-semibold">New private draft</h2>
        <ObservanceEditor key={draftId} mode="new" facilityId={actor.facilityId} canPublish={admin} references={references}
          initial={{ id: draftId, revision: 0, label: "", serviceDate: year === Number(today.slice(0, 4)) ? today : String(year) + "-01-01", referenceId: null }} />
      </section>

      <details className={panel}>
        <summary className="cursor-pointer font-semibold">Nationwide U.S. federal holidays for {year}</summary>
        <p className="mt-2 text-sm text-zinc-600">Federal observed dates follow the standard Monday–Friday workweek. Choose the dates this facility observes when preparing its drafts.</p>
        {references.length ? (
          <ul className="mt-2 divide-y divide-zinc-100 text-sm">
            {references.map((reference) => <li key={reference.id} className="py-1.5">{reference.serviceDate} · {reference.label} · {reference.kind === "observed" ? "Federal observed date" : "Actual date"}</li>)}
          </ul>
        ) : <p className="mt-2 text-sm">Federal reference dates are available from 2021.</p>}
      </details>

      {admin && <section className={panel}>
        <h2 className="text-lg font-semibold">Draft access</h2>
        <p className="mt-1 text-sm text-zinc-600">Designated colleagues can prepare their own private drafts for your review.</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <DrafterAccessForm facilityId={actor.facilityId} candidates={available} remove={false} />
          <DrafterAccessForm facilityId={actor.facilityId} candidates={current} remove />
        </div>
        {!available.length && !current.length && <p className="text-sm text-zinc-600">There are no other eligible accounts at this facility.</p>}
      </section>}
    </main>
  );
}
