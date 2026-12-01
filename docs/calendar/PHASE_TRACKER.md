# Calendar phase tracker

**Status on November 30, 2026.** CAL-02 is complete. The product owner approved the four Facility Date Context rules and authorized CAL-03 implementation in a separate PR for review before merge. CAL-04–08 await separate authorization.

| Phase | Status | Dependency and evidence required to exit |
| --- | --- | --- |
| CAL-00 · Discovery and feasibility | Complete, accepted by product owner | [Audit](CAL-00_TEMPORAL_ARCHITECTURE_AUDIT.md) at `9f3388ac`. 164 tests in 16 selected files passed during discovery. Timezone probes, ten scenarios, four alternatives and certification limits are recorded there. |
| CAL-01 · Architecture contracts | Documentation authorized and delivered for review. Product decisions pending. | Review [contracts and prerequisites](CAL-01_ARCHITECTURE_CONTRACTS.md) and [decision register](DECISIONS.md). Record owner dispositions and the exact scope of any next authorization. |
| CAL-02 · Temporal reconciliation | Complete · November 30, 2026 | [PR #59](https://github.com/ADTrauts/LTC-Manager/pull/59) merged at `eae29a36`. [Regression evidence and deferred gates](CAL-02_TEMPORAL_RECONCILIATION.md). Production verification is recorded below. |
| CAL-03 · Facility Date Context | Authorized November 30, 2026 · separate implementation PR for review | [Four approved rules](DECISIONS.md#cal-03-authorization--november-30-2026). Prove facility isolation, ordinary defaults, prospective revision and cancellation in the separately authorized scope. |
| CAL-04 · Operational preview | Proposed | Requires CAL-03 and the applicable CAL-02 preview gates. Demonstrate ordinary versus alternative owner-selected versions, places, staffing changes, continuing obligations and explainable conflicts, with zero operational writes. |
| CAL-05 · Controlled operational integration | Proposed | Requires an accepted preview, per-owner establishment and revision policy, write authority and activation gates. Demonstrate the same decision in preparation, application, Run, offline reconciliation and Review. |
| CAL-06 · Unified Temporal Projection | Approved architectural target in 01B; delivery proposed | Depends on permission-aware, bounded source projections. Prove source identity, deduplication, date meaning and forecast versus established status with at least one real owner. |
| CAL-07 · Calendar experience | Product direction recorded, implementation pending | The first usable Calendar includes federal holidays, local observances and one-off timed or all-day employee events. Prove an authorized delegate can publish a meeting to its intended employees. Broader recurrence, synchronization and impact automation require later decisions. |
| CAL-08 · Integrated certification | Proposed | Prove scenarios A–J, all seven TEMP findings for supported surfaces, operator handover, concurrent edits, independent compliance obligations, offline replay and historical provenance. Record gaps and evidence on the tested commit. |

## Gate record

- **CAL-00.** The product owner accepted discovery with prerequisites. The original audit’s provisional sequence is historical. Its option and scenario labels retain their original meaning.
- **CAL-01.** The authorized changes are the program documents, discovery archive, decision register and documentation indexes. Proposed contracts describe future behavior. [Decision status](DECISIONS.md)
- **CAL-02 authorization.** Tests and targeted corrections to the existing readers and writers for TEMP-01–03. Describe TEMP-04–07 restrictions in the handoff. The stop point is a reviewable PR. Calendar publishing, event authoring and operational activation remain future phases.

- **CAL-02 closeout.** The [merge checks](https://github.com/ADTrauts/LTC-Manager/actions/runs/46279793467) passed. The [successor production deployment](https://vercel.com/adtrauts-projects/ltc-manager/7rd41Gv5GxhzoDSrZk37FNRanrqx) served the same commit and passed readiness. On November 30 the scheduler received HTTP 200 for Plant preventive maintenance at 06:00:01 UTC and Support automation at 16:00:03 UTC. Employee self-completion after midnight remains deferred. TEMP-04–07 remain gates for the later surfaces identified in the reconciliation report.
