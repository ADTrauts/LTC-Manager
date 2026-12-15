/**
 * Records pilot guards. These cases must not open a database connection.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { resolveLogRequirementsForAttachment } from "@/lib/canonical-logs/resolve-log-requirements";
import { getFacilityServiceDate, toServiceDateKey } from "@/lib/operational-time";
import { overdueWindowClocks, requireBoundVerificationDatabase } from "../../../scripts/verify/lib/timeline-records-guard.mjs";

const SECRET = "s3cret-should-never-appear";

function url(db: string) {
  return `postgresql://ltc_admin:${SECRET}@127.0.0.1:5432/${db}`;
}

test("a Records pilot write requires one disposable database on every URL", () => {
  assert.throws(() => requireBoundVerificationDatabase({}), /VERIFY_DATABASE_URL is required/);
  assert.throws(
    () => requireBoundVerificationDatabase({ VERIFY_DATABASE_URL: url("ltc_manager"), DATABASE_URL: url("ltc_manager") }),
    /forbidden|not disposable|ltc_manager/i,
  );
  assert.throws(
    () => requireBoundVerificationDatabase({ VERIFY_DATABASE_URL: url("ltc_dev_canonical"), DATABASE_URL: url("ltc_dev_canonical") }),
    /not disposable|disposable/i,
  );
  assert.throws(
    () =>
      requireBoundVerificationDatabase({
        VERIFY_DATABASE_URL: url("ltc_verify_tl02a"),
        DATABASE_URL: url("ltc_dev_canonical"),
      }),
    /does not match/,
  );
  assert.throws(
    () =>
      requireBoundVerificationDatabase({
        VERIFY_DATABASE_URL: url("ltc_verify_tl02a"),
        DATABASE_URL: url("ltc_verify_tl02a"),
        DIRECT_URL: url("ltc_verify_other"),
      }),
    /DIRECT_URL/,
  );
  const bound = requireBoundVerificationDatabase({
    VERIFY_DATABASE_URL: url("ltc_verify_tl02a"),
    DATABASE_URL: url("ltc_verify_tl02a"),
    DIRECT_URL: url("ltc_verify_tl02a"),
  });
  assert.equal(bound, url("ltc_verify_tl02a"));
  assert.equal(bound.includes(SECRET), true);
});

test("spring-forward windows are overdue when minutes are removed from the instant", () => {
  for (const now of [new Date("2026-03-08T07:05:00.000Z"), new Date("2027-03-14T07:05:00.000Z")]) {
    const clocks = overdueWindowClocks("America/New_York", now);
    assert.equal(clocks.startLocal, "00:45");
    assert.equal(clocks.endLocal, "01:45");
    const operationalDateKey = toServiceDateKey(getFacilityServiceDate("America/New_York", now));
    const [requirement] = resolveLogRequirementsForAttachment({
      attachment: {
        id: "a",
        stableKey: "temp",
        catalogStableKey: "food-temp",
        catalogVersion: 1,
        status: "ACTIVE",
        facilityId: "pilot",
        departmentId: "dietary",
        effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
        effectiveTo: null,
        timingMode: "DAILY_WINDOWS",
        targetKind: "SPACE",
        spaceId: "2C",
        allowAdHoc: false,
        cycleSelections: [],
        dailyWindows: [{ label: "Lunch", startLocal: clocks.startLocal, endLocal: clocks.endLocal, displaySequence: 1 }],
        catalogDefinition: { id: "catalog", status: "PUBLISHED", name: "Food Temperature", fields: [{ fieldType: "TEMPERATURE" }] },
      } as never,
      operationalDateKey,
      now,
      facilityTimezone: "America/New_York",
      publishedCycles: [],
      existingRecords: [],
    });
    assert.equal(requirement?.productState, "OVERDUE");
  }
});
