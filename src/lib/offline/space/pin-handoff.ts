import type { Prisma } from "@prisma/client";
import type { FacilitySession } from "@/lib/auth";

export function pinMetadata(envelope: Prisma.JsonValue) {
  return envelope && typeof envelope === "object" && !Array.isArray(envelope) ? envelope : null;
}

export function needsPinReview(envelope: Prisma.JsonValue, session: FacilitySession) {
  return session.authKind === "employee" && !!session.deviceSessionId &&
    pinMetadata(envelope)?.pinLogin !== session.deviceSessionId;
}
