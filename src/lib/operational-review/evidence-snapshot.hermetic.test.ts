import assert from "node:assert/strict";
import test from "node:test";

import { readOperationalEvidence, runWithSharedEvidenceSnapshot } from "./evidence-snapshot";

test("one request reuses the first evidence read", async () => {
  let reads = 0;
  const result = await runWithSharedEvidenceSnapshot(async () => {
    const first = await readOperationalEvidence(async () => {
      reads += 1;
      return ["first"];
    });
    const second = await readOperationalEvidence(async () => {
      reads += 1;
      return ["later"];
    });
    return { first: first.rows, second: second.rows, reads };
  });
  assert.deepEqual(result, { first: ["first"], second: ["first"], reads: 1 });
});

test("a failed evidence read stays unavailable for the rest of the request", async () => {
  const result = await runWithSharedEvidenceSnapshot(async () => {
    const first = await readOperationalEvidence(async () => {
      throw new Error("Synthetic record lookup failure");
    });
    const second = await readOperationalEvidence(async () => ["later"]);
    return [first, second];
  });
  assert.deepEqual(result, [
    { rows: [], unavailable: true },
    { rows: [], unavailable: true },
  ]);
});

test("an evidence failure outside a report request still throws", async () => {
  await assert.rejects(
    () => readOperationalEvidence(async () => {
      throw new Error("Synthetic record lookup failure");
    }),
    /Synthetic record lookup failure/,
  );
});
