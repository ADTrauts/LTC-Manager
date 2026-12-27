import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { RecordReviewEvidence } from "@/lib/explanations/record-review";
import { RecordFlagExplanation } from "./record-flag";

const revision = "2026-12-27T01:00:00.000Z";
const verified = {
  state: "verified", observedAt: "2026-12-27T02:04:00.000Z",
  facts: { employeeWorkClosed: true, needsSupervisorReview: true, productState: "COMPLETED_WITH_EXCEPTION" },
  source: {
    kind: "record", serviceDate: "2026-12-26", href: "/staffing/logs/records/check",
    timeZone: "America/New_York", templateVersion: 2, revision,
    occurredAt: "2026-12-26T14:00:00.000Z", recordedAt: "2026-12-26T14:07:00.000Z",
  },
} as const;

function render(evidence: RecordReviewEvidence | null) {
  return renderToStaticMarkup(<RecordFlagExplanation flag={{ revision, evidence }} />);
}

test("the closed Record control requests only the displayed revision", () => {
  const html = render(null);
  assert.match(html, /Why is this flagged\?/);
  assert.match(html, /method="get"/);
  assert.match(html, /name="explain"/);
  assert.ok(html.includes(revision));
  assert.doesNotMatch(html, /<a |<time|Supervisor review needed|Corrective action recorded/);
});

test("only verified exceptions show review state, local recording and observation times and the source", () => {
  const input = { ...verified, correctiveActionText: "private note", recordedByLabel: "private name" };
  const pending = render(input);
  assert.match(pending, /Supervisor review needed/);
  assert.match(pending, /Dec 26, 9:07 AM EST/);
  assert.match(pending, /Dec 26, 9:04 PM EST/);
  assert.doesNotMatch(pending, /No supervisor review|private|9:00 AM|8:00 PM/);
  const corrected = render({ ...input, facts: { ...input.facts, needsSupervisorReview: false } });
  assert.match(corrected, /Corrective action recorded/);
  assert.match(corrected, /No supervisor review is pending/);
  assert.doesNotMatch(corrected, /Supervisor review needed|private/);
  for (const html of [pending, corrected]) {
    assert.match(html, /This check is complete/);
    assert.match(html, /href="#recorded-values"/);
    assert.doesNotMatch(html, /resolved|Start|recheck|name="explain"/i);
  }
});

test("denial removes the panel and all other failures withhold claims, times and links", () => {
  assert.equal(renderToStaticMarkup(<RecordFlagExplanation flag={null} />), "");
  assert.equal(render({ state: "denied" }), "");
  for (const html of [
    ...(["partial", "stale", "unavailable", "empty"] as const).map(state => render({ state })),
    render({ ...verified, source: { ...verified.source, revision: "previous" } }),
    render({ ...verified, facts: { ...verified.facts, employeeWorkClosed: false } }),
  ]) {
    assert.match(html, /Check again/);
    assert.doesNotMatch(html, /<a |<time|check is complete|review needed|Corrective action recorded/);
  }
});
