export type TemplateItemView = {
  /** Distinguishes the same published need in multiple applicable Periods. */
  cycleStableKey?: string | null;
  cycleStartsAt?: string | null;
  cycleEndsAt?: string | null;
  /** Source zone on a calendar-approved period with explicit Coverage clocks. */
  governingTimezone?: string;
  /** Responsible Spaces where this published need applies for this Period. */
  applicableSpaceIds?: readonly string[];
  id: string;
  roleKey: string;
  roleLabel: string;
  unitId: string | null;
  unitName: string | null;
  spaceId?: string | null;
  spaceName?: string | null;
  spaceUnitId?: string | null;
  startsAtLocal: string | null;
  endsAtLocal: string | null;
  requiredCount: number;
  sortOrder: number;
  notes: string | null;
};

export type TemplateView = {
  selectionRevision?: string;
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  status?: "DRAFT" | "PUBLISHED" | "RETIRED";
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  departmentId: string;
  departmentKey: string;
  operationDefinitionId: string | null;
  operationLabel: string | null;
  workShiftId: string | null;
  workShiftName: string | null;
  items: TemplateItemView[];
  totalPositions: number;
};

export type TemplatePreviewPosition = {
  /** Multiple room placements can fill a Unit position without one Unit-wide assignee. */
  isFilled?: boolean;
  cycleStableKey?: string | null;
  itemId: string;
  roleKey: string;
  roleLabel: string;
  unitId: string | null;
  unitName: string | null;
  spaceId?: string | null;
  spaceName?: string | null;
  spaceUnitId?: string | null;
  startsAtLocal: string | null;
  endsAtLocal: string | null;
  notes: string | null;
  positionIndex: number;
  assignedEmployeeId: string | null;
  assignedEmployeeName: string | null;
  existingAssignmentId: string | null;
  suggestedEmployeeId: string | null;
  suggestedEmployeeName: string | null;
  suggestedReason: string | null;
};

export type TemplatePreview = {
  selectionRevision?: string;
  templateId: string;
  templateName: string;
  serviceDate: string;
  operationInstanceId: string | null;
  operationLabel: string | null;
  positions: TemplatePreviewPosition[];
  totalRequired: number;
  alreadyFilled: number;
  unfilled: number;
  warnings: string[];
};

export type ApplyTemplateResult = {
  created: number;
  skipped: number;
  warnings: string[];
};
