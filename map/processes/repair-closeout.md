---
status: verified
verified_on: 2026-12-27
revision: d9bd391d597138ab8ae7978feaf2f3de99ddfa14
---

# A kitchen cooler repair closes

**Which party?** The [Asset](../../prisma/schema.prisma#L2481-L2507) separates use, title, maintainer and vendor. [Plant triage](../../src/lib/asset-operations/corrective-maintenance.ts#L161-L206) can create an Issue and [order from the Issue](../../src/lib/asset-operations/work-order-service.ts#L394-L465). Compare [direct creation from a Request](../../src/lib/asset-operations/work-order-service.ts#L866-L1008). Check stored requester and performer IDs and [history access](../../src/lib/asset-operations/history.ts#L27-L74) before showing repair details.

## Why can’t I complete this Work Order?

In Repairs, open the Work Order and check Closeout. [The detail page](../../src/app/%28protected%29/repairs/[id]/page.tsx#L304-L311) checks the [open order and responsible Department](../../src/lib/asset-operations/closeout-snapshot.ts) and the Work Order manager’s authority. A fallback Department or technician assignment alone cannot authorize an explanation. Require a [direct Facility password session](../../src/lib/explanations/department-snapshot.ts) at Supervisor or above, membership or leadership, and MANAGE access.

The [form](../../src/components/work-orders/work-order-closeout-panel.tsx#L108-L122) uses [the same validation](../../src/lib/asset-operations/work-order-closeout-gate.ts#L73-L108) as its submit button. It evaluates the current work description and Asset choice alongside saved labor and required Records. The [checklist and blocked message](../../src/components/work-orders/work-order-closeout-panel.tsx#L533-L617) follow edits by an assigned technician or supervisor. The technician still has no supervisor explanation. Typing minutes cannot replace a saved entry. A saved zero-minute entry counts. A location-only repair has no Asset review. A pending requirement blocks closeout until satisfied, waived or removed.

The [explanation](../../src/lib/asset-operations/explain-closeout.ts) describes missing categories without copying names or notes. When none are missing the reason disappears. [Submission](../../src/lib/asset-operations/work-order-closeout.ts#L972-L1007) checks authority and facts again. Check [form edits, denials and crossed orders](../../src/lib/asset-operations/explain-closeout.hermetic.test.ts), [the unchanged form and closeout decision](../../src/lib/asset-operations/explain-closeout.hermetic.test.ts#L65-L77), [saved labor](../../src/lib/asset-operations/work-order-closeout.hermetic.test.ts#L43-L65) and [keyboard use without saving](../../tests/assignment-browser/ci-gate.spec.ts#L163-L222).

**What if the order was canceled?** Only [open orders](../../src/lib/asset-operations/types.ts#L36-L57) offer completion. [The detail page](../../src/app/%28protected%29/repairs/[id]/page.tsx#L759-L814) shows cancellation and preserves history. Completing a different order does not determine its linked Issue’s [status](../../src/lib/asset-operations/types.ts#L87-L106). Monitoring stays open. A canceled, closed or resolved Issue cannot be described as still open. Check [cancellation for both roles, Issue labels and allowed controls](../../tests/assignment-browser/ci-gate.spec.ts#L224-L296).

## What happens after completion?

**Preventive Maintenance (PM).** [Repair completion](../../src/app/%28protected%29/repairs/actions.ts#L264-L279) reaches [`applyWorkOrderCloseoutCompletion`](../../src/lib/asset-operations/work-order-closeout.ts#L955-L1072). [`completePmOccurrenceForWorkOrder`](../../src/lib/preventive-maintenance/complete-occurrence.ts#L10-L36) stamps only an existing, linked, unskipped preventive occurrence. Closing a corrective repair gives no PM credit, even on the same Asset. Check [closeout](../../src/lib/asset-operations/phase-3d-work-order-closeout.test.ts#L567-L654) and [preventive completion](../../src/lib/preventive-maintenance/phase-4b-preventive-maintenance.test.ts#L549-L579).

**What the kitchen sees.** [`loadRequesterVisibleStatus`](../../src/lib/operational-requests/request-service.ts#L713-L792) supplies linked orders including Issue siblings to [`presentRequesterStatus`](../../src/lib/operational-requests/request-semantics.ts#L56-L103). An `UNDER_REVIEW` Request can move from In Progress to Accepted after the last active order closes. [Issue and optional Request resolution](../../src/lib/asset-operations/corrective-maintenance.ts#L402-L468) is separate. Check [requester labels](../../src/lib/operational-requests/request-semantics.hermetic.test.ts#L33-L66). The [Dashboard card for filed Requests](../../src/lib/dashboard/cards/dsh05.ts#L184-L218) supplies only the direct order. These tests cover separate pieces. Compare both surfaces with an open sibling before promising identical labels.
