---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# A kitchen cooler repair closes

**Which party?** The [Asset](../../prisma/schema.prisma#L2481-L2507) separates use, title, maintainer and vendor. [Plant triage](../../src/lib/asset-operations/corrective-maintenance.ts#L161-L206) can create an Issue and [order from the Issue](../../src/lib/asset-operations/work-order-service.ts#L394-L465). Compare [direct creation from a Request](../../src/lib/asset-operations/work-order-service.ts#L866-L1008). Check stored requester and performer IDs and [history access](../../src/lib/asset-operations/history.ts#L27-L74) before showing repair details.

**Preventive Maintenance (PM).** [Repair completion](../../src/app/%28protected%29/repairs/actions.ts#L264-L279) reaches [`applyWorkOrderCloseoutCompletion`](../../src/lib/asset-operations/work-order-closeout.ts#L964-L1081). [`completePmOccurrenceForWorkOrder`](../../src/lib/preventive-maintenance/complete-occurrence.ts#L10-L36) stamps only an existing, linked, unskipped preventive occurrence. Closing a corrective repair gives no PM credit, even on the same Asset. Check [closeout](../../src/lib/asset-operations/phase-3d-work-order-closeout.test.ts#L567-L654) and [preventive completion](../../src/lib/preventive-maintenance/phase-4b-preventive-maintenance.test.ts#L549-L579).

**What the kitchen sees.** [`loadRequesterVisibleStatus`](../../src/lib/operational-requests/request-service.ts#L713-L792) supplies linked orders including Issue siblings to [`presentRequesterStatus`](../../src/lib/operational-requests/request-semantics.ts#L56-L103). An `UNDER_REVIEW` Request can move from In Progress to Accepted after the last active order closes. [Issue and optional Request resolution](../../src/lib/asset-operations/corrective-maintenance.ts#L402-L468) is separate. Check [requester labels](../../src/lib/operational-requests/request-semantics.hermetic.test.ts#L33-L66). The [Dashboard card for filed Requests](../../src/lib/dashboard/cards/dsh05.ts#L184-L218) supplies only the direct order. These tests cover separate pieces. Compare both surfaces with an open sibling before promising identical labels.
