import type { OperationalDepartmentKey } from "@/lib/department-nav";

export type SnapshotReadinessState = "ready" | "in_progress" | "needs_attention";

export type OperationalSnapshotActiveOperation = {
  label: string;
  phase: string | null;
  scheduledTime: string | null;
  source: "published_cycle";
};

export type OperationalSnapshotPriorityLocation = {
  unitId: string;
  name: string;
  state: SnapshotReadinessState;
  primaryReason: string;
  signals: string[];
  sourcePath: string;
};

export type OperationalSnapshotHandoff = {
  type: string;
  location: string;
  summary: string;
  sourcePath: string;
};

export type OperationalSnapshot = {
  generatedAt: string;
  facilityLocalTime: string;
  timezone: string;
  serviceDate: string;
  activeDepartment: OperationalDepartmentKey | "ALL";
  /** Server-selected Department. Older unscoped cache entries lack this ID. */
  departmentId?: string;
  /** Published Cycle and Phase underway now. Null when none is. */
  activeOperation: OperationalSnapshotActiveOperation | null;
  /** Null means the reader did not establish this signal. Zero is a measured count. */
  readiness: null | {
    ready: number;
    inProgress: number;
    needsAttention: number;
  };
  priorityLocations: OperationalSnapshotPriorityLocation[];
  staffing: {
    gaps: number | null;
    thinCoverage: number | null;
    openCallDowns: number;
  };
  issues: null | {
    urgent: number;
    high: number;
    inProgress: number;
    supplyShorts: number;
  };
  inspections: null | {
    overdue: number;
    dueNow: number;
    openFindings: number;
  };
  handoffs: OperationalSnapshotHandoff[];
  /** Allowlisted source paths the model may cite. */
  allowedSourcePaths: string[];
};

export type BuildOperationalSnapshotInput = {
  facilityId: string;
  departmentContext?: OperationalDepartmentKey | null;
  departmentId?: string;
  includeOperation?: boolean;
  now?: Date;
};
