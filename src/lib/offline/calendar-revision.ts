import { createHash } from "node:crypto";

/** Unit tablets receive only the revision fingerprint, never an approval reason. */
export function calendarRevisionSuffix(ids: string[]) {
  return ids.length
    ? ".cal." +
        createHash("sha256")
          .update(JSON.stringify([...ids].sort()))
          .digest("hex")
          .slice(0, 32)
    : "";
}
