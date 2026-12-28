import type { PrismaClient } from "@prisma/client";
import { loadFacilityTimezone, resolveRequestedServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { loadPlanningCoverageDay } from "../coverage-expectations/load-planning-day";
import { loadAssignmentPlanView } from "./assignment-plan";
import { loadDailyAssignmentBoard, type LoadDailyAssignmentBoardInput } from "./load-daily-assignment-board";

/**
 * The page checks Assignment authority first. Read the inputs for a single displayed count
 * together, then release the transaction before explanation access, forms and history.
 */
export async function loadAssignmentBoardSnapshot(
  client: PrismaClient,
  input: Omit<LoadDailyAssignmentBoardInput, "serviceDate"> & { requestedDate?: string | string[] },
) {
  const { facilityId, departmentId, departmentKey, requestedDate } = input;
  return client.$transaction(async tx => {
    const facilityTimezone = await loadFacilityTimezone(tx, facilityId);
    const selectedDate = resolveRequestedServiceDate(requestedDate, facilityTimezone);
    const selectedDateIso = toServiceDateKey(selectedDate);
    const board = await loadDailyAssignmentBoard({
      facilityId, departmentId, departmentKey, serviceDate: selectedDateIso,
    }, tx);
    const day = departmentId ? { facilityId, departmentId, serviceDateKey: selectedDateIso } : null;
    const planView = day ? await loadAssignmentPlanView(tx, day) : null;
    const coverageDay = day ? await loadPlanningCoverageDay(tx, { ...day, facilityTimezone }) : null;
    return { board, planView, coverageDay, selectedDate, selectedDateIso, facilityTimezone };
  }, { isolationLevel: "RepeatableRead" });
}
