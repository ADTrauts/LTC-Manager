---
status: stale
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# Did the tablet save it twice?

**Check the command first.** A local queue proves intent. [`POST`](../../src/app/api/offline/runtime-sync/route.ts#L53-L109) separates two paths. Match the command ID to the returned outcome and authoritative record before claiming success.

- **Attachment-backed Record.** [`processEvidenceCommand`](../../src/lib/offline/process-sync-command.ts#L228-L308) passes the requirement key, occurrence time and client command ID to [canonical submission](../../src/lib/canonical-logs/submit-canonical-log.ts#L312-L362). The existing-row lookup uses Facility, Department and command ID. Reusing that ID can return the first Record. Compare the [replay test](../../src/lib/canonical-logs/phase-1-cooler-e2e.test.ts#L212-L226) and [failed evidence and attention](../../src/lib/canonical-logs/evidence-failed-attention.db.test.ts). These exercise the owner. Check the sync response and [dated evidence](../objects/record-entry.md) separately.
- **`space/1` Assignment or Key Point.** The [tablet](../../public/space-offline.js#L109-L134) reconciles before retrying unknown commands. [`syncSpace`](../../src/lib/offline/space/service.ts#L190-L262) checks scope, actor and command identity. A matching authorized retry returns its stored outcome. Changed intent can fail. A receipt can represent conflict. Look for `ACCEPTED` and `authoritativeRecordId` per command. Check [rollback and response loss](../../src/lib/offline/space/space.db.test.ts#L77-L166) and [interrupted browser sync](../../tests/offline-browser/ci-gate.spec.ts#L63-L120).

Replaying one command cannot establish that the whole batch saved. Neither flow authorizes overwriting an existing actual as a correction.

**Late delivery.** After command deduplication the [writer](../../src/lib/canonical-logs/submit-canonical-log.ts) checks the submitted service date against the assignment interval. A later pause does not change the original service date. [Eligibility tests](../../src/lib/canonical-logs/attachment-update-policy.hermetic.test.ts) cover the final day.

Pending verification on the integrated Records revision. The last verified revision above predates the assignment lifecycle change.

**Universal entry.** Repeated answers and calculations require the online writer. [Sync](../../src/lib/offline/process-sync-command.ts) rejects unexpected rows. An unsent form stays in the open tab and does not create a completed check.

**Records UI.** [Entry](../../src/components/canonical-logs/canonical-log-entry-form.tsx) shows connection status. Test an interrupted submission with a repeated value. Reconnecting must leave the operator in control of submitting the form.

**Integration checks.** A retry requires the original command context and a record in the applicable operator period. The [writer](../../src/lib/canonical-logs/submit-canonical-log.ts) keeps repeated submission online-only. The UI tests do not certify device replay across operator handovers.
