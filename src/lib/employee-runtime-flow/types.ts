/**
 * Phase 6J — derived Employee Runtime Flow.
 *
 * Not persisted. Not a second operational truth engine.
 * OA = responsibility. RLS = place operation / Harbor evidence / impact / milestones.
 * Each contributor keeps its canonical owner and authorization.
 * Phase 2C-2A adds `items` as owner-referenced Job Flow rows (see job-flow-item.ts).
 */

import type { AssetOperationalImpact } from "@prisma/client";

import type { JobFlowAssignmentSnapshot } from "@/lib/dietary-job-flow/types";
import type { EvidenceRequirement } from "@/lib/operational-evidence/types";
import type { LogRequirementProductState } from "@/lib/logs-architecture/types";
import type { RuntimeMilestoneKind } from "@/lib/runtime-location-state";
import type { TimelineMode } from "@/lib/timeline";

import type { JobFlowItem } from "./job-flow-item";

export type {
  JobFlowItem,
  JobFlowItemAttention,
  JobFlowItemPlace,
  JobFlowItemTime,
  JobFlowOwnerKind,
} from "./job-flow-item";

export type EmployeeRuntimeAssignmentAvailability =
  | "evaluated"
  | "unavailable"
  | "no_confirmed_assignment";

export type EmployeeRuntimeScopeKind = "SPACES" | "UNIT" | "NONE";

export type EmployeeRuntimeEvidenceMode = "harbor" | "template" | "none";

export type EmployeeRuntimeOperation =
  | { kind: "shared"; cycleStableKey: string; label: string }
  | { kind: "mixed"; count: number; labels: string[] }
  | { kind: "none" };

export type EmployeeEvidenceCategory =
  | "needs_attention"
  | "due_now"
  | "upcoming"
  | "completed";

export type EmployeeRuntimeLocation = {
  spaceId: string;
  displayName: string;
  unitId: string | null;
  unitName: string | null;
  floorName: string | null;
  neighborhoodName: string | null;
  operationLabel: string | null;
  operationState: "ACTIVE" | "NONE";
  /** This room's own next event. Never borrowed from another assigned room. */
  locationNext: EmployeeRuntimeLocationNext | null;
};

export type EmployeeRuntimeEvidenceItem = {
  attachmentId: string;
  requirementKey: string;
  displayName: string;
  spaceId: string;
  productState: LogRequirementProductState;
  category: EmployeeEvidenceCategory;
  window: {
    start: string | null;
    end: string | null;
    startsAt?: Date | null;
    endsAt?: Date | null;
  };
  recordId: string | null;
  href: string | null;
  catalogStableKey: string | null;
  /** From the Record Timeline entry. Absent when a caller built the row by hand. */
  acceptsCompletion?: boolean;
  reviewRequired?: boolean;
  timelineMode?: TimelineMode;
  serviceDate?: string;
};

export type EmployeeRuntimeMilestone = {
  /** Governing room and deadline verified for this observation. Used only for the explanation. */
  explanationSnapshot?: { observedMs: number; timezone: string };
  spaceId: string;
  spaceName: string;
  kind: RuntimeMilestoneKind;
  label: string;
  statusKey: string;
  /** Published Cycle stable key when the milestone is a Key Point. */
  cycleStableKey?: string | null;
  configuredLocal?: string | null;
  expectedLocal?: string | null;
  adjustedLocal?: string | null;
  actualLocal?: string | null;
  /** Entry instant when the owner recorded an actual. Absent when unknown. */
  recordedAt?: Date | null;
  href?: string | null;
  /** Facility service date for this occurrence. Required to keep identity across days. */
  serviceDate?: string | null;
  /** OperationalCycleKeyTimeDayExpectation id when the row exists. */
  expectationId?: string | null;
  /** Dated Timeline key. Absent on legacy servery milestones. */
  occurrenceKey?: string | null;
  /** Effective instant on the service date. Null when the owner supplied no time. */
  effectiveAt?: Date | null;
  /** False for an informational Key Point. Absent on legacy servery milestones. */
  acceptsCompletion?: boolean;
};

export type EmployeeRuntimeIssue = {
  spaceId: string;
  spaceName: string;
  assetId: string;
  issueId: string;
  summary: string;
  impact: AssetOperationalImpact;
  href: string | null;
};

export type EmployeeRuntimeNextKind =
  | "overdue_evidence"
  | "due_evidence"
  | "due_work_order"
  | "upcoming_work_order"
  | "milestone"
  | "assignment_transition"
  | "upcoming_evidence"
  | "location_next"
  | "none";

export type EmployeeRuntimeNextAction = {
  kind: EmployeeRuntimeNextKind;
  label: string;
  spaceId: string | null;
  sourceId: string;
};

export type EmployeeRuntimeLocationNext = {
  /** Dated Key Point source, when the next event comes from a Key Point. */
  keyPointSourceId?: string;
  /** Owner kind of the location event, when it is a Key Point or a Record. */
  ownerKind?: "OPERATING_RHYTHM_KEY_POINT" | "RECORD_REQUIREMENT";
  /** The owner's occurrence key. Exact; not derived from the room id. */
  sourceId?: string;
  spaceId: string;
  label: string;
  at: Date;
};

export type EmployeeRuntimeFlow = {
  assignmentAvailability: EmployeeRuntimeAssignmentAvailability;
  currentAssignment: JobFlowAssignmentSnapshot | null;
  upcomingAssignment: JobFlowAssignmentSnapshot | null;
  previousAssignment: JobFlowAssignmentSnapshot | null;
  dayAssignments: JobFlowAssignmentSnapshot[];
  responsibility: {
    roleKey: string | null;
    roleLabel: string | null;
    unitId: string | null;
    unitName: string | null;
    scopeKind: EmployeeRuntimeScopeKind;
    assignedSpaceIds: string[];
  };
  locations: EmployeeRuntimeLocation[];
  operation: EmployeeRuntimeOperation;
  evidenceMode: EmployeeRuntimeEvidenceMode;
  /** Assigned rooms with contradictory copies of a Record or dated Key Point. */
  conflictingSpaceIds?: string[];
  evidence: EmployeeRuntimeEvidenceItem[];
  templateEvidence: EvidenceRequirement[];
  /**
   * Owner-referenced Job Flow composition (Phase 2C-2A).
   * Includes compatibility Work plus Records / Key Points already on the flow.
   * Work Order / PM / Assignment exception slots stay empty until later wiring.
   */
  items: JobFlowItem[];
  milestones: EmployeeRuntimeMilestone[];
  issues: EmployeeRuntimeIssue[];
  next: EmployeeRuntimeNextAction;
  /** The instant used to choose the next action. */
  evaluatedAt?: Date | null;
  locationNext: EmployeeRuntimeLocationNext | null;
  device: {
    boundUnitId: string | null;
    assignmentUnitId: string | null;
    mismatch: boolean;
  };
  offline: {
    bundleRevision: string | null;
    lastSyncedAt: string | null;
    stale: boolean;
  };
};

export const EMPLOYEE_ASSIGNMENT_UNAVAILABLE_LABEL = "Assignment unavailable";
export const EMPLOYEE_NO_ACTIVE_OPERATION_LABEL = "No active operation";
