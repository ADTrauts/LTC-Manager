# Calendar decision register

November 25, 2026. “Accepted” below records an explicit product-owner decision or cites a pre-existing authoritative contract. “Proposed” records the CAL-01 recommendation awaiting product-owner architecture review. A proposed decision has no effect on access, operating configuration, Product release status or phase authorization. The [phase tracker](PHASE_TRACKER.md) governs execution.

## Accepted direction

| ID | Decision | Authority |
| --- | --- | --- |
| CAL-D00 | Accept CAL-00 discovery with its stated prerequisites. Pursue Option C first. Preserve Option D as a possible long-term direction. Authorize CAL-01 documentation and reconciliation only. | Product-owner CAL-01 authorization, November 25, 2026. [Discovery verdict and evidence](CAL-00_TEMPORAL_ARCHITECTURE_AUDIT.md) |
| Existing contracts | Operational Time, domain recurrence, the common evaluation clock, and a future projected timeline have assigned responsibilities. Progressive configuration, domain-owned evidence, workforce responsibility, and Department authority continue to apply. | [01B](../product/01B_PHASE_1_ARCHITECTURE_CONTRACTS_AMENDMENT_2026-11-08.md), [01C](../product/01C_PRELAUNCH_CANONICAL_RESET_AMENDMENT_2026-11-10.md), [CDA](../contracted-departments/ARCHITECTURE.md). |

## Product-owner direction · November 29, 2026

| Decisions | Direction recorded | Details still open |
| --- | --- | --- |
| D01–03 · Facility and Department | For U.S. facilities, show federal holidays with actual and federal observed dates where they differ. The facility may observe its own dates and publish local holidays. Each installed Department decides whether and where service continues, changes hours, or uses different Coverage. A holiday or event alone leaves ordinary operations in effect. | Exact facility publication and draft permissions, and the form of a dated Department response. |
| D10 · Access and delegation | The Facility Administrator manages facility-wide entries. Department heads and authorized Department management have access within their scope. A head can delegate Department calendar access, for example to a catering manager. Employees see holidays and events relevant to them in their existing daily operations. Contracted Department boundaries still apply. | Event-specific view, publish, edit and cancel permissions and audience defaults. Operational changes continue to require their own existing authority. |
| D11 · First usable Calendar | Include one-off timed and all-day events, employee meetings and facility or Department gatherings. An organizer can select an audience. A meeting can appear on the employee’s day while service hours and staffing remain ordinary. General recurrence, external synchronization and automatic cross-Department changes are later decisions. | Detailed event lifecycle, broader invitations and first-release delivery phase. |

D04–09 remain proposals. The product owner authorized tests and targeted fixes to existing date, Coverage and overnight workflows under CAL-02, followed by a separate PR for review before merge. This authorization covers temporal reconciliation. [Phase tracker](PHASE_TRACKER.md)

## CAL-03 authorization · November 30, 2026

The product owner approved the following four rules for Facility Date Context and authorized a separate implementation PR for review before merge.

| Decision | Approved scope |
| --- | --- |
| Facility ownership (D01–03) | Each facility owns its observances. Each installed Department keeps authority over service, hours and staffing. Publication has no operational effect. |
| Publication and delegation (D01, D10) | Only the current Facility Administrator publishes, corrects or cancels a facility-wide observance. An administrator may designate colleagues to prepare private drafts. Department delegation remains scoped to that Department. |
| Occurrence identity (D01, D08) | A named occurrence has a stable identity and one facility-local civil date per revision. The federal actual and observed dates are separately identifiable and linked when they differ. A facility's adoption and chosen date are explicit and distinct from that reference. |
| Revision and cancellation (D04, D07–08) | Preserve published revisions, actor, recorded time and reason. Future lookups reflect corrections and cancellations. An ordinary date retains normal behavior. Previously established boards and assignments retain their basis. |

These approvals cover the facility date record. The questions below concerning Department responses, operational conflict resolution, historical reconstruction, employee events and offline activity continue to govern their respective later phases.

## CAL-04 authorization · December 3, 2026

The product owner approved four choices for the read-only Department preview and requested a separate implementation PR for review before merge. [Implementation PR #65](https://github.com/ADTrauts/LTC-Manager/pull/65)

| Choice | Approved scope |
| --- | --- |
| First example | Compare retail counter service with resident meal service in one installed Food and Nutrition Department on a future facility service date. |
| Authority | Existing Department management authority governs access to Rhythm and Coverage, including the governing operator of a contracted Department. |
| Comparison | Show ordinary and proposed hours, roles and headcounts by place, the reason and source for the change, and obligations that continue. A published observance alone preserves ordinary operations. |
| Conflict and history | Show the responsible owner when a proposed change would remove an obligation, such as a cooler-inspection slot. Opening or repeating the comparison leaves operational records intact. |

## CAL-05 authorization · December 7, 2026

The product owner accepted the [CAL-04 successor receipts](PHASE_TRACKER.md#cal-04-production-closeout) and approved these four choices for a separate implementation PR. Merge and deployment require further review.

| Choice | Approved scope |
| --- | --- |
| One dated change | Explicitly approve a comparison for one future service date at one responsible location in one Food and Nutrition Department. Leave other services, individual assignments and shifts with their owners. An observance alone makes no change. |
| Who approves | Require Department management authority over both Rhythm and Coverage at that location under the governing operator. Facility publication alone confers no such right. Record who approved, when, why and the exact sources. |
| Changes after preparation | Recalculate unprepared days when the source changes. The first saved assignment counts as preparation, even on a draft. Require manager review once prepared and an explicit revision for a confirmed or reopened board. Preserve earlier decisions and completed or closed work. |
| Conflicts | Block activation until the responsible owner resolves the conflict. A lost inspection slot cannot be waived by Calendar. Preserve independent Records, preventive maintenance and existing evidence. |

The [activation gate](CAL-01_ARCHITECTURE_CONTRACTS.md#evidence-required-at-each-gate) applies to this scope. Broader automation, employee events and synchronization remain separate decisions. The proposals below apply beyond the approved scope.

## Calendar-specific decisions and remaining review

| ID | Proposed decision and refinement | Owner decision required |
| --- | --- | --- |
| CAL-D01 | The current Facility Administrator publishes or cancels shared date classifications under facility governance. A published classification declares a facility fact; it grants no control of vendor or self-operated Department plans. | Approved for CAL-03 on November 30. The current Facility Administrator publishes and can designate private drafters. |
| CAL-D02 | The authorized owner of each affected installed Department publishes its Rhythm and Coverage responses within existing module, role, installation and operator boundaries. A Product default requires local adoption. | Confirm which existing owner actions can approve each response, including a vendor-run Department. |
| CAL-D03 | A published classification is informational until an applicable, published domain rule references it. Each owner can explain the exact link that changed an expectation. | Approve the explicit opt-in and evidence required for that link. |
| CAL-D04 | An authorized, successful lookup with no classification or matching alternative preserves ordinary weekday and effective-date behavior. Missing optional setup stays visible as unconfigured. Unavailable, unauthorized and conflicting reads never establish a baseline decision. | Approve these distinct result states. |
| CAL-D05 | Compatible effects may coexist. Two incompatible changes to the same obligation, place and operating interval require explicit resolution. Ordinary overlapping Phases and distinct Coverage slots remain valid. | Approve conflict rejection for the first release and the domain owner who may publish an explicit dated resolution. |
| CAL-D06 | Rhythm and Coverage retain their published, versioned definitions. Each rule names which baseline requirements it retains, replaces, adds or removes with an explicit reason. Reuse Cycle stable keys, Coverage items and canonical Unit/Space targeting. | Confirm the first supported scope and replacement semantics. A retired Department profile cannot represent the decision. |
| CAL-D07 | Once an owner establishes an expectation, a revised classification or cancellation produces an impact difference. An authorized revision preserves the original. A populated draft Assignment board counts as prepared. | Confirm establishment points for each owner and revision authority for a confirmed, reopened, active or closed plan. |
| CAL-D08 | The source owns occurrence revisions. Each participating operational owner retains the date context, scope, configuration versions and subsequent changes needed to explain its decisions. Missing historical basis is disclosed. | Accept minimum provenance and historical timezone policy, including pre-existing dates. |
| CAL-D09 | Records, inspections, PM, Work Order closeout and other independent obligations continue under their owner. An effect that would orphan a required Cycle-bound slot needs resolution before publication. | Confirm the blocking behavior and the affected owner's review of exceptions. |
| CAL-D10 | Determine source visibility, affected locations, acting principal and each receiving Department’s authority independently. Current viewer permissions and the historical operator period serve different purposes. | Confirm the first release audience, contracted-Department detail limits and later shareable notice policy. |
| CAL-D11 | Include single-date meetings and events in the first usable Calendar. Defer general recurrence, synchronization, a comprehensive calendar UI and automated cross-Department impact management. | Review the detailed event workflow and evidence for a broader integrated experience. |

## Questions to settle before operational influence

1. **Date and interval.** Can actual and observed dates both influence the same obligation? Which service date governs a shift beginning before midnight, and when does an interruption use interval overlap? The proposal uses explicit occurrence identity, the start service date for a recurring operating window, and actual overlap for a timed interruption. See TEMP-03.
2. **Publication and conflict.** Who may publish a facility occurrence, a Department response and a one-date resolution? Does a response replace specific requirements or add compatible ones? A January rule revision must never change the explanation for a December board. See CAL-D01–08.
3. **Visibility and continuity.** What minimal information about an impact can cross operators? Who may resolve an orphaned safety obligation? What can an employee on an offline device learn or submit after an authorized revision? See CAL-D09–10 and TEMP-05/07.

Record each disposition with the decision ID, date, approving authority, any amendment and the phase it authorizes. The [proposed contract](CAL-01_ARCHITECTURE_CONTRACTS.md) describes how to verify the choices.
