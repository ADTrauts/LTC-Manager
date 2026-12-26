---
status: verified
verified_on: 2026-12-26
revision: b1f162bb3f36e76a63f884bceab834a663d139f8
---

# Which instructions appear beside an open Record?

The [Record page](../../src/app/%28protected%29/staffing/logs/open/page.tsx#L80-L92) passes the session Facility, Department filter and Attachment links to [`loadContextualKnowledge`](../../src/lib/knowledge/contextual/load-contextual-knowledge.ts#L68-L101). It opts out of general Facility references and requests up to six articles.

1. [`buildPublishedKnowledgeWhere`](../../src/lib/knowledge/visibility.ts#L9-L35) applies Facility, publication and Department scope. A null Department filter permits all Departments within that Facility. An empty list allows only articles without a Department. [`departmentFilterIdsForSession`](../../src/lib/department-scope.ts#L9-L35) can return null for missing memberships. Verify the intended audience before reusing this reader.
2. [`buildContextualKnowledgeWhere`](../../src/lib/knowledge/contextual/build-contextual-knowledge-where.ts#L18-L59) also requires a relevant object link or an opted-in reference. Missing context with no opt-in yields no results. Test [missing context, drafts and unrelated Departments](../../src/lib/knowledge/contextual/contextual-knowledge.test.ts#L35-L92).

**Impact.** Changes to shared filtering also reach the [repair page](../../src/app/%28protected%29/repairs/[id]/page.tsx#L220). An article can guide work. It cannot satisfy a [Record requirement](record-requirement.md) or authorize a write. Absence from a limited list does not establish that no policy exists.
