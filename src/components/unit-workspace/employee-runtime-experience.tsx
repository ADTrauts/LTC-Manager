import type { ReactNode } from "react";

import {
  EMPLOYEE_STALE_BUNDLE_LABEL,
  type EmployeeRuntimeExperienceView,
} from "@/lib/employee-runtime-flow";
import type { EmployeeJobFlowClock } from "@/lib/employee-runtime-flow/job-flow-clock";

import { EmployeeJobFlowHost } from "./employee-job-flow";

type Props = {
  view: EmployeeRuntimeExperienceView;
  clock?: EmployeeJobFlowClock | null;
  extras?: ReactNode;
};

export function EmployeeRuntimeExperience({ view, clock = null, extras }: Props) {
  return (
    <section
      className="employeeJobFlowShell mx-auto flex max-w-[1160px] flex-col gap-4"
      data-testid="employee-job-flow"
    >
      <section
        className="flex flex-col gap-4"
        data-testid="employee-runtime-experience"
        data-grain={view.grain}
      >
        {view.stale ? (
          <p
            className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            data-testid="employee-runtime-stale"
          >
            {EMPLOYEE_STALE_BUNDLE_LABEL}
          </p>
        ) : null}

        {view.assignmentAvailability !== "evaluated" ? (
          <p className="text-sm text-zinc-600" data-testid="employee-runtime-assignment">
            {view.assignmentTitle}
          </p>
        ) : null}
        {view.mismatchLabel ? (
          <p className="text-sm font-medium text-zinc-900" data-testid="employee-runtime-mismatch">
            {view.mismatchLabel}
          </p>
        ) : null}
        {view.spaceNotAssignedLabel ? (
          <p className="text-sm text-zinc-600" data-testid="employee-runtime-space-unassigned">
            {view.spaceNotAssignedLabel}
          </p>
        ) : null}

        <EmployeeJobFlowHost
          key={`${view.assignmentId ?? "none"}:${view.spaceId ?? "neighborhood"}:${view.assignmentAvailability}:${view.showExecution}`}
          view={view}
          clock={view.showExecution ? clock : null}
          extras={extras}
        />

        {view.showExecution && view.grain === "space" ? (
          <p className="sr-only" data-testid="employee-runtime-operation">
            {view.operationLabel}
          </p>
        ) : null}

        {view.showExecution ? (
          <p>
            <a
              href={
                view.spaceId
                  ? `/unit/${view.landingUnitId}?space=${encodeURIComponent(view.spaceId)}&reportProblem=1`
                  : `/unit/${view.landingUnitId}?reportProblem=1`
              }
              className="text-sm font-medium underline underline-offset-2"
              data-testid="employee-report-problem"
            >
              Report a problem
            </a>
          </p>
        ) : null}
      </section>
    </section>
  );
}
