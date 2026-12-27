import { cookies } from "next/headers";

import { resolveActiveDepartmentForShell } from "@/lib/active-department-context";
import { getSession } from "@/lib/auth";
import { departmentUsesCanonicalRecords } from "@/lib/canonical-logs/record-engine-store";
import { resolveDepartmentAccess } from "@/lib/department-authority/resolve";
import { resolveEvidenceAuthority } from "@/lib/operational-evidence/evidence-authority";
import { prisma } from "@/lib/prisma";

import { readRecordFlag, type FlagTarget } from "./record-flag";
import { readRecordReviewEvidence, type RecordReaders, type RecordSlot } from "./record-review";

// Only functions are shared. Resolve the session, active scope and source on every call.
const readers = {
  now: () => new Date(),
  session: getSession,
  activeDepartment: async (session) =>
    (await resolveActiveDepartmentForShell(session, await cookies())).activeDepartmentId,
  access: (session, departmentId) =>
    resolveDepartmentAccess(prisma, session, { facilityId: session.facilityId, departmentId }),
  authority: resolveEvidenceAuthority,
  canonical: ({ facilityId, departmentId, operationalDateKey }) =>
    departmentUsesCanonicalRecords({ facilityId, departmentId, serviceDate: operationalDateKey }),
  timeZone: async (id) =>
    (await prisma.facility.findUnique({ where: { id }, select: { timezone: true } }))?.timezone ?? null,
  db: prisma,
} satisfies RecordReaders;

export async function loadRecordReviewEvidence(slot: RecordSlot, expectedRevision?: string) {
  return readRecordReviewEvidence(slot, readers, expectedRevision);
}

export async function loadRecordFlag(target: FlagTarget, requested: string | string[] | undefined) {
  return readRecordFlag(target, requested, readers);
}
