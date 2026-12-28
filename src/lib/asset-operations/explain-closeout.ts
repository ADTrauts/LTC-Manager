import type { RepairStatus } from "@prisma/client";
import { isRepairOpenStatus } from "./repair-presentation";
import type { CloseoutSnapshot } from "./closeout-snapshot";
import { WORK_PERFORMED_MIN_LENGTH, type WorkOrderCloseoutMissingFact } from "./work-order-closeout-gate";

const reasons: Record<WorkOrderCloseoutMissingFact, string> = {
  WORK_PERFORMED: `Describe the work in at least ${WORK_PERFORMED_MIN_LENGTH} characters. Leading and trailing spaces do not count.`,
  LABOR: "Closeout needs a saved labor entry. Typing minutes alone does not save them. Use Save labor to record the entry.",
  REQUIRED_RECORD: "A required Record is still pending. A completed Record must be linked to the requirement. A waived requirement no longer blocks closeout.",
  ASSET_CONDITION_REVIEW: "This Work Order has an Asset. Select its condition after the work. Choose No change if the condition stayed the same.",
};

/** Only the gate's categories may reach the explanation, never Record names or form text. */
export function explainCloseout(
  form: { repairId: string; departmentId: string; status: RepairStatus; completed: boolean; canExecute: boolean; canSupervise: boolean },
  snapshot: CloseoutSnapshot | undefined,
  missing: readonly WorkOrderCloseoutMissingFact[],
  pending: boolean,
) {
  if (!snapshot || pending || !missing.length || !form.canExecute || !form.canSupervise || form.completed ||
      !isRepairOpenStatus(form.status) || snapshot.repairId !== form.repairId || snapshot.departmentId !== form.departmentId ||
      snapshot.status !== form.status) return;
  return { loadedAt: snapshot.loadedAt, reasons: missing.map(fact => reasons[fact]) };
}
