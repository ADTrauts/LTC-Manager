export type {
  CanonicalCoverageState,
  CoverageAssignmentActual,
  CoverageCycleRef,
  CoverageExpectationItemInput,
  CoverageExpectationStatus,
  CoverageLocationContext,
  CoveragePerspective,
  CoveragePlanLifecycle,
  CoverageProvenanceSource,
  ResolvedCoverageExpectation,
} from "./types";
export {
  dayAfter,
  dayBefore,
  flattenCoverageTemplateItems,
  isCoverageTemplateEffectiveOnDate,
  isHistoricalCoverageTemplateEffectiveOnDate,
  resolveCoveragePublishEffectiveFromKey,
  selectCoverageTemplatesForPerspective,
  selectHistoricalCoverageTemplates,
  selectRuntimeCoverageTemplates,
  selectWorkingCoverageTemplates,
  type CoverageTemplateVersionRow,
  type HistoricalCoverageSelection,
} from "./publication";
export {
  dedupeResolvedExpectations,
  describeCoverageApplicability,
  itemTargetsCycle,
  matchCoverageItemToLocation,
  resolveCoverageExpectationsForLocation,
  validateCoverageCycleStableKeys,
  validateCoverageLocationTarget,
} from "./match-expectation";
export {
  assignmentCoversLocation,
  assignmentOverlapsCycle,
  consolidateEvaluatedCoverageSlots,
  coverageStateSeverity,
  evaluateCoverageSlotState,
  evaluateCoverageSlots,
  matchingAssignmentsForSlot,
  planLifecycleFromStatus,
  preferCoverageNeed,
  type EvaluatedCoverageSlot,
} from "./evaluate-coverage";
export {
  decideCoverageAuthority,
  requireCoverageManage,
  resolveCoverageAuthority,
  type CoverageAuthorityDecision,
} from "./authority";
export {
  loadCoverageCatalog,
  loadWorkingCoverageExpectations,
  toCoverageExpectationView,
} from "./load-coverage";
// service.ts is server-only (Prisma + `@/lib/auth` / `next/headers`).
// Import writes from `@/lib/scheduling/coverage-expectations/service`.
export type {
  CoverageCatalog,
  CoverageCycleOption,
  CoverageExpectationItemView,
  CoverageExpectationView,
  CoverageRoleOption,
  CoverageSpaceOption,
  CoverageUnitOption,
} from "./views";
