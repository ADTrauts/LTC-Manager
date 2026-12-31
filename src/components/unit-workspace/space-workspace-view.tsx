import Link from "next/link";
import type { ReactNode } from "react";

import { PageHeader, StatusBadge } from "@/components/design-system";
import {
  SPACE_COVERAGE_UNAVAILABLE_LABEL,
  SPACE_NO_COVERAGE_EXPECTATION_LABEL,
  spaceWorkspaceAnchorId,
  spaceWorkspaceEvidenceAnchorId,
  type SpaceWorkspaceSectionId,
  type SpaceWorkspaceViewModel,
} from "@/lib/unit-workspace/space";
import { SpaceWorkspaceFocus } from "@/components/unit-workspace/space-workspace-focus";
import { TodaysMenuBlock } from "@/components/unit-workspace/todays-menu-block";
import type { MenuResolutionResult } from "@/lib/menu-runtime";

type Props = {
  roomContext?: { name: string; readOnly: boolean; canReport: boolean };
  view: SpaceWorkspaceViewModel;
  extras?: Partial<Record<SpaceWorkspaceSectionId, ReactNode>>;
  todaysMenu?: MenuResolutionResult | null;
};

function Card({
  id,
  title,
  children,
  className = "",
}: {
  id: string;
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      className={`scroll-mt-20 rounded-xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-5 ${className}`}
      data-testid={`space-workspace-${id}`}
    >
      <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

function sectionOrderClass(
  id: SpaceWorkspaceSectionId,
  employee: boolean,
): string {
  if (employee) return "";
  switch (id) {
    case "overview":
      return "order-1";
    case "coverage":
      return "order-3 md:order-2";
    case "evidence":
      return "order-2 md:order-3";
    case "assets":
      return "order-4";
    case "milestones":
      return "order-5";
    case "today":
      return "order-6";
  }
}

function Overview({ view, todaysMenu, roomContext }: Props) {
  const card = view.card;
  const hierarchy = view.identity.breadcrumbs.map((row) => row.label).join(" → ");
  const happeningLine = [card.happeningLabel, card.cycleLabel]
    .filter((line): line is string => Boolean(line) && line !== card.badge.label)
    .join(" · ");
  return (
    <section
      id={spaceWorkspaceAnchorId("overview")}
      className="scroll-mt-20 space-y-4"
      data-testid="space-workspace-overview"
    >
      <PageHeader
        icon="locations"
        title={card.name}
        subtitle={[hierarchy, card.place].filter(Boolean).join(" · ")}
        compact
        actions={
          !roomContext?.readOnly && view.configureHref ? (
            <Link
              href={view.configureHref}
              className="inline-flex min-h-11 items-center text-sm font-medium text-zinc-800 underline underline-offset-2"
            >
              Configure this location
            </Link>
          ) : null
        }
      />

      {roomContext ? (
        <p className="text-sm font-medium text-zinc-700">
          {roomContext.name}{roomContext.readOnly ? " · View only" : ""}
        </p>
      ) : null}
      <div className="space-y-2" data-testid="space-workspace-answers">
        <StatusBadge variant={card.badge.variant} prominence={card.badge.prominence}>
          {card.badge.label}
        </StatusBadge>
        {happeningLine ? (
          <p className="text-sm font-semibold text-zinc-900" data-testid="space-workspace-happening">
            {happeningLine}
          </p>
        ) : null}
        {card.responsibleLabel ? (
          <p className="text-sm text-zinc-600" data-testid="space-workspace-responsible">
            {card.responsibleLabel}
          </p>
        ) : null}
        {card.wrongLabels.length > 0 ? (
          <p className="text-sm font-medium text-zinc-900" data-testid="space-workspace-exceptions">
            {card.wrongLabels.join(" · ")}
            {card.moreWrongCount > 0 ? ` · +${card.moreWrongCount} more` : ""}
          </p>
        ) : null}
        {card.evidenceLabel ? (
          <p className="text-sm text-zinc-600" data-testid="space-workspace-evidence-due">
            {card.evidenceLabel}
          </p>
        ) : null}
        {card.nextLabel ? (
          <p className="text-sm text-zinc-700" data-testid="space-workspace-next">
            {card.nextLabel}
          </p>
        ) : null}
      </div>

      {view.recentChanges.length > 0 ? (
        <ul className="space-y-1 text-sm text-zinc-600" data-testid="space-workspace-recent-changes">
          {view.recentChanges.map((row) => (
            <li key={`${row.atLabel}-${row.detail}`}>
              {row.atLabel ? `${row.atLabel} · ` : null}
              {row.detail}
            </li>
          ))}
        </ul>
      ) : null}

      <TodaysMenuBlock result={todaysMenu ?? null} />
    </section>
  );
}

function Coverage({ view }: { view: SpaceWorkspaceViewModel }) {
  return (
    <Card id={spaceWorkspaceAnchorId("coverage")} title="Staffing & Coverage">
      {view.coverage.unavailable ? (
        <p className="text-sm text-zinc-600" data-testid="space-workspace-coverage-unavailable">
          {SPACE_COVERAGE_UNAVAILABLE_LABEL}
        </p>
      ) : view.coverage.noExpectation ? (
        <p className="text-sm text-zinc-600">{SPACE_NO_COVERAGE_EXPECTATION_LABEL}</p>
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-md border border-zinc-200">
          {view.coverage.slots.map((slot) => (
            <li key={slot.expectationId} className="px-3 py-3" data-testid="space-workspace-coverage-slot">
              <p className="text-sm font-semibold text-zinc-900">{slot.roleLabel}</p>
              <p className="mt-1 text-sm text-zinc-600">
                Required: {slot.requiredCount}
                {" · "}
                Assigned: {slot.filledCount}
                {" · "}
                Coverage: {slot.coverageLabel}
              </p>
              <p className="text-sm text-zinc-600">{slot.assignedSummary}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Evidence({ view, roomContext }: Props) {
  return (
    <Card id={spaceWorkspaceAnchorId("evidence")} title="Work & Evidence">
      {view.retiredLogsTab ? (
        <p className="text-xs text-zinc-500">Logs is now part of Work & Evidence.</p>
      ) : null}
      {view.evidence.groups.length === 0 ? (
        <p className="text-sm text-zinc-600">No required evidence for this location right now.</p>
      ) : (
        view.evidence.groups.map((group) => (
          <div key={group.id}>
            <h3 className="text-sm font-semibold text-zinc-800">{group.title}</h3>
            <ul className="mt-2 divide-y divide-zinc-200 rounded-md border border-zinc-200">
              {group.items.map((item) => (
                <li
                  key={item.requirementKey}
                  id={spaceWorkspaceEvidenceAnchorId(item.requirementKey)}
                  className={`flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between ${
                    item.focused ? "bg-amber-50" : ""
                  }`}
                  data-testid="space-workspace-evidence-item"
                >
                  <div>
                    <p className="text-sm font-semibold text-zinc-900">{item.displayName}</p>
                    {item.windowLabel ? (
                      <p className="text-xs text-zinc-600">{item.windowLabel}</p>
                    ) : null}
                  </div>
                  {item.href && item.actionLabel && (!roomContext?.readOnly ||
                    item.productState === "COMPLETED" || item.productState === "COMPLETED_WITH_EXCEPTION") ? (
                    <Link
                      href={item.href}
                      className="inline-flex min-h-11 min-w-[7rem] items-center justify-center rounded-md border border-zinc-900 bg-zinc-900 px-3 text-sm font-medium text-white"
                    >
                      {item.actionLabel}
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
      {!roomContext?.readOnly && view.evidence.logBookHref ? (
        <Link
          href={view.evidence.logBookHref}
          className="inline-flex min-h-11 items-center text-sm font-medium text-zinc-800 underline underline-offset-2"
        >
          Open Log Book
        </Link>
      ) : null}
    </Card>
  );
}

function Assets({ view, extra, roomContext }: Props & { extra?: ReactNode }) {
  return (
    <Card id={spaceWorkspaceAnchorId("assets")} title="Assets & Issues">
      {roomContext?.canReport !== false ? (
        <p className="mb-3">
          <Link
            href={view.assets.reportProblemHref}
            className="text-sm font-medium underline underline-offset-2"
            data-testid="space-report-problem"
          >
            Report a problem
          </Link>
        </p>
      ) : null}
      {view.assets.items.length === 0 ? (
        <p className="text-sm text-zinc-600">No local assets.</p>
      ) : (
        <ul className="space-y-3">
          {view.assets.items.map((asset) => (
            <li
              key={asset.assetId}
              className="rounded-md border border-zinc-200 px-3 py-3"
              data-testid="space-workspace-asset"
            >
              <p className="text-sm font-semibold text-zinc-900">{asset.name}</p>
              <p className="text-sm text-zinc-600">{asset.statusLabel}</p>
              <p className="text-xs text-zinc-500">
                Issues: {asset.openIssueCount}
                {" · "}
                Work orders: {asset.openWorkOrderCount}
              </p>
              {asset.issues.map((issue) => (
                <p key={issue.issueId} className="mt-1 text-sm text-zinc-700">
                  {issue.summary}
                  {" · "}
                  Impact: {issue.impactLabel}
                  {issue.href ? (
                    <>
                      {" · "}
                      <Link href={issue.href} className="underline underline-offset-2">
                        Open issue
                      </Link>
                    </>
                  ) : null}
                </p>
              ))}
              <div className="mt-2 flex flex-wrap gap-3">
                <Link href={asset.href} className="text-sm underline underline-offset-2">
                  Open asset
                </Link>
                {roomContext?.canReport !== false ? (
                  <Link href={asset.reportHref} className="text-sm underline underline-offset-2">
                    Report problem
                  </Link>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {view.managerLinks.maintenanceHref ? (
        <Link
          href={view.managerLinks.maintenanceHref}
          className="inline-flex min-h-11 items-center text-sm font-medium text-zinc-800 underline underline-offset-2"
        >
          Open Maintenance
        </Link>
      ) : null}
      {extra}
    </Card>
  );
}

function Milestones({
  view,
  extra,
}: {
  view: SpaceWorkspaceViewModel;
  extra?: ReactNode;
}) {
  return (
    <Card id={spaceWorkspaceAnchorId("milestones")} title="Operations & Milestones">
      {view.milestones.items.length === 0 ? (
        <p className="text-sm text-zinc-600">No milestones for this location today.</p>
      ) : (
      <ul className="space-y-3">
        {view.milestones.items.map((item) => (
          <li key={`${item.kind}-${item.label}`} data-testid="space-workspace-milestone">
            <p className="text-sm font-semibold text-zinc-900">{item.label}</p>
            <dl className="mt-1 grid gap-1 text-sm text-zinc-600">
              {item.timing.configured ? (
                <div>
                  <dt className="inline text-zinc-500">Configured: </dt>
                  <dd className="inline">{item.timing.configured}</dd>
                </div>
              ) : null}
              {item.timing.adjusted ? (
                <div>
                  <dt className="inline text-zinc-500">Adjusted: </dt>
                  <dd className="inline">{item.timing.adjusted}</dd>
                </div>
              ) : null}
              {item.timing.actual ? (
                <div>
                  <dt className="inline text-zinc-500">Actual: </dt>
                  <dd className="inline">{item.timing.actual}</dd>
                </div>
              ) : null}
              {item.timing.recorded ? (
                <div>
                  <dt className="inline text-zinc-500">Recorded: </dt>
                  <dd className="inline">{item.timing.recorded}</dd>
                </div>
              ) : null}
            </dl>
          </li>
        ))}
      </ul>
      )}
      {extra}
    </Card>
  );
}

function Today({ view }: { view: SpaceWorkspaceViewModel }) {
  return (
    <Card id={spaceWorkspaceAnchorId("today")} title="Today">
      <ol className="space-y-2" data-testid="space-workspace-today">
        {view.today.items.map((row) => (
          <li key={`${row.atLabel}-${row.detail}`} className="text-sm text-zinc-700">
            {row.atLabel ? <span className="font-medium text-zinc-900">{row.atLabel}</span> : null}
            {row.atLabel ? " · " : null}
            {row.detail}
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function SpaceWorkspaceView({ view, extras, todaysMenu, roomContext }: Props) {
  const employee = view.sectionOrder[1] === "evidence";
  const present = new Set(view.sections.filter((row) => row.present).map((row) => row.id));
  const focusId =
    view.evidence.focusRequirementKey
      ? spaceWorkspaceEvidenceAnchorId(view.evidence.focusRequirementKey)
      : view.focusSectionId
        ? spaceWorkspaceAnchorId(view.focusSectionId)
        : null;

  return (
    <section
      className="mx-auto flex max-w-5xl flex-col gap-5 sm:gap-6"
      data-testid="space-workspace"
    >
      <SpaceWorkspaceFocus targetId={focusId} />
      {view.sectionOrder.map((id) => {
        if (id !== "overview" && !present.has(id)) {
          if (id === "assets" && extras?.assets) {
            return (
              <div key={id} className={sectionOrderClass(id, employee)}>
                <Assets view={view} roomContext={roomContext} extra={extras.assets} />
              </div>
            );
          }
          if (id === "milestones" && extras?.milestones) {
            return (
              <div key={id} className={sectionOrderClass(id, employee)}>
                <Milestones view={view} extra={extras.milestones} />
              </div>
            );
          }
          return null;
        }
        const className = sectionOrderClass(id, employee);
        switch (id) {
          case "overview":
            return (
              <div key={id} className={className}>
                <Overview view={view} roomContext={roomContext} todaysMenu={todaysMenu} />
              </div>
            );
          case "coverage":
            return (
              <div key={id} className={className}>
                <Coverage view={view} />
              </div>
            );
          case "evidence":
            return (
              <div key={id} className={className}>
                <Evidence view={view} roomContext={roomContext} />
              </div>
            );
          case "assets":
            return (
              <div key={id} className={className}>
                <Assets view={view} roomContext={roomContext} extra={extras?.assets} />
              </div>
            );
          case "milestones":
            return (
              <div key={id} className={className}>
                <Milestones view={view} extra={extras?.milestones} />
              </div>
            );
          case "today":
            return (
              <div key={id} className={className}>
                <Today view={view} />
              </div>
            );
        }
      })}
    </section>
  );
}
