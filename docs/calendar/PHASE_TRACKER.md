# Calendar phase tracker

**Status on December 4, 2026.** CAL-02 and CAL-03 are complete. The read-only CAL-04 implementation is open for product-owner review in [PR #65](https://github.com/ADTrauts/LTC-Manager/pull/65).

| Phase | Status | Dependency and evidence required to exit |
| --- | --- | --- |
| CAL-00 · Discovery and feasibility | Complete, accepted by product owner | [Audit](CAL-00_TEMPORAL_ARCHITECTURE_AUDIT.md) at `9f3388ac`. 164 tests in 16 selected files passed during discovery. Timezone probes, ten scenarios, four alternatives and certification limits are recorded there. |
| CAL-01 · Architecture contracts | Documentation authorized and delivered for review. Product decisions pending. | Review [contracts and prerequisites](CAL-01_ARCHITECTURE_CONTRACTS.md) and [decision register](DECISIONS.md). Record owner dispositions and the exact scope of any next authorization. |
| CAL-02 · Temporal reconciliation | Complete · November 30, 2026 | [PR #59](https://github.com/ADTrauts/LTC-Manager/pull/59) merged at `eae29a36`. [Regression evidence and deferred gates](CAL-02_TEMPORAL_RECONCILIATION.md). Production verification is recorded below. |
| CAL-03 · Facility Date Context | Complete · December 4, 2026 | [PR #61](https://github.com/ADTrauts/LTC-Manager/pull/61) shipped at `22573f05`. The production QA workflow and both scheduled requests passed. See the [production receipts](#cal-03-production-closeout). |
| CAL-04 · Operational preview | Authorized December 3, 2026 · implementation in review | Compare ordinary and proposed hours and staffing at a responsible Food and Nutrition location. Surface conflicts and continuing obligations without writing operational records. [Approved scope](DECISIONS.md#cal-04-authorization--december-3-2026) · [Implementation PR #65](https://github.com/ADTrauts/LTC-Manager/pull/65) |
| CAL-05 · Controlled operational integration | Proposed | Requires an accepted preview, per-owner establishment and revision policy, write authority and activation gates. Demonstrate the same decision in preparation, application, Run, offline reconciliation and Review. |
| CAL-06 · Unified Temporal Projection | Approved architectural target in 01B; delivery proposed | Depends on permission-aware, bounded source projections. Prove source identity, deduplication, date meaning and forecast versus established status with at least one real owner. |
| CAL-07 · Calendar experience | Product direction recorded, implementation pending | The first usable Calendar includes federal holidays, local observances and one-off timed or all-day employee events. Prove an authorized delegate can publish a meeting to its intended employees. Broader recurrence, synchronization and impact automation require later decisions. |
| CAL-08 · Integrated certification | Proposed | Prove scenarios A–J, all seven TEMP findings for supported surfaces, operator handover, concurrent edits, independent compliance obligations, offline replay and historical provenance. Record gaps and evidence on the tested commit. |

## Gate record

- **CAL-00.** The product owner accepted discovery with prerequisites. The original audit’s provisional sequence is historical. Its option and scenario labels retain their original meaning.
- **CAL-01.** The authorized changes are the program documents, discovery archive, decision register and documentation indexes. Proposed contracts describe future behavior. [Decision status](DECISIONS.md)
- **CAL-02 authorization.** Tests and targeted corrections to the existing readers and writers for TEMP-01–03. Describe TEMP-04–07 restrictions in the handoff. The stop point is a reviewable PR. Calendar publishing, event authoring and operational activation remain future phases.

- **CAL-02 closeout.** The [merge checks](https://github.com/ADTrauts/LTC-Manager/actions/runs/46279793467) passed. The [successor production deployment](https://vercel.com/adtrauts-projects/ltc-manager/7rd41Gv5GxhzoDSrZk37FNRanrqx) served the same commit and passed readiness. On November 30 the scheduler received HTTP 200 for Plant preventive maintenance at 06:00:01 UTC and Support automation at 16:00:03 UTC. Employee self-completion after midnight remains deferred. TEMP-04–07 remain gates for the later surfaces identified in the reconciliation report.

### CAL-03 production closeout

The two Facility Date Context migrations were applied in production. The QA facility verified publication, correction and cancellation with the original revisions retained. Both scheduled jobs then returned HTTP 200 on the promoted deployment `dpl_8u1JAedmaF5zmTwfgYEEfWLghMh3`, built from merge commit `22573f056cf8445571ccdc2788c5ba26f81fd623`. [Release PR #61](https://github.com/ADTrauts/LTC-Manager/pull/61) · [Production deployment](https://vercel.com/adtrauts-projects/ltc-manager/8u1JAedmaF5zmTwfgYEEfWLghMh3)

| Scheduled production GET | Time (UTC) | HTTP | Vercel request ID |
| --- | --- | --- | --- |
| `/api/internal/support/automation` | December 3, 2026 at 16:00:03.085 | 200 | `lghzn-1796313603085-2a2993a44e79` |
| `/api/internal/plant/preventive-maintenance` | December 4, 2026 at 06:00:01.284 | 200 | `55mtt-1796364001284-493053033e01` |

Vercel recorded `vercel-cron/1.0` on both requests. The December 4 Plant receipt satisfies the product owner’s final closeout condition.
