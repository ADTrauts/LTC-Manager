<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Pre-launch policy — November 10, 2026

Vssyl has one actual product-owner user, no paid subscribers, and no external customer facilities. The accepted [01C pre-launch amendment](docs/product/01C_PRELAUNCH_CANONICAL_RESET_AMENDMENT_2026-11-10.md) takes precedence over older compatibility, retirement-phase, and release-gate wording. Codex and Cursor use task worktrees of the repository described below. Preserve canonical features, authentication, authorization and integrity; remove retired systems and obsolete persistence after rehoming legitimate current behavior. Historical migrations/tests/application versions are evidence, not a requirement for backward compatibility.

The owner has authorized the canonical consolidation and fresh baseline. Do not ask for a new decision for every retired model/reader or intermediate change. Verify exact infrastructure targets, remove certification dependencies, and keep unrelated resources safe. Use disposable local databases or the retained Neon organization. Use the [canonical cutover gate](docs/architecture/PRELAUNCH_CANONICAL_CUTOVER_GATE.md) for the one coordinated approval before moving public domains or changing active production database bindings. Verify the real owner on the protected production candidate first. Retain the compatible old deployment/database pair and saved recovery snapshot. Never disguise a schema mismatch or overwrite applied ledger history. The active migration path starts at the [canonical baseline](docs/architecture/PRELAUNCH_CANONICAL_BASELINE_2026-11-11.md). The historical chain is preserved in Git.

Verify actual populated UI → persistence/reload → runtime/Dashboard workflows. Retain explicit Unit/Space Coverage, descriptive Department notes, canonical Team room membership without permission inference, and supported ONE_OFF/offline behavior while retiring generic Work. Keep ARR findings tied to actual remaining dependencies, not indefinite historical obligations.

## Repository identity

This is the current **Vssyl — Current Operations** application and VSSYL Console: [ADTrauts/LTC-Manager](https://github.com/ADTrauts/LTC-Manager). The `ltc-manager` package/folder name is retained. [ADTrauts/Vssyl](https://github.com/ADTrauts/Vssyl) is the mothballed **Vssyl — Legacy Platform** predecessor; do not use its architecture as current implementation guidance.

Start new work from GitHub `main` on a feature branch. Use local or disposable PostgreSQL, run tests appropriate to the change, and open a PR with the required Verify checks and a protected Vercel Preview. Merging to `main` builds a staged Production deployment. Review that deployment and apply any approved forward migrations in release order before separately authorizing promotion. Follow the [local development and release guide](docs/engineering/LOCAL_DEVELOPMENT_AND_RELEASE.md).

### Parallel worktrees for Codex and Cursor

**Owner direction — December 2, 2026:** Errors, Calendar and Cafeteria may proceed in parallel. This replaces the single-checkout restriction. Keep one writer per working folder and one active task branch per worktree; other worktrees do not need to be idle or clean.

The existing repository on Andrew’s Mac is `/Users/andrewtrautman/Desktop/LTC Manager/vssyl`. Preserve any task already using it. Use linked Git worktrees of that repository for additional tasks. Codex-managed worktrees are allowed; manually created ones may live under the sibling `vssyl-worktrees/` directory. Do not create independent clones or copy a project folder to establish another source of truth.

- **Identify the task and folder.** Before editing, check `git rev-parse --show-toplevel`, `git remote get-url origin`, `git status --short --branch`, `git rev-parse HEAD` and `git worktree list --porcelain`. Confirm `ADTrauts/LTC-Manager`, the assigned task and its worktree. Record the path, branch, base commit and current PR in the task handoff.
- **Isolate writers.** Codex and Cursor may write simultaneously in different worktrees. Use a deliberate handoff if both need the same worktree or branch. Do not switch, reset, stash, commit or clean another task’s files. An occupied primary checkout is not a reason to block unrelated work.
- **Start from current truth.** Fetch `origin` and create each new task branch from fresh `origin/main`, unless an explicit dependency requires an existing feature branch. Continue an existing PR in its existing worktree/branch and inspect its relationship to current main. Do not assume the chat’s earlier branch or audit commit is still current. A Codex-managed detached worktree is allowed; create its task branch before committing or publishing work.
- **Keep branches focused.** Errors uses one branch/PR per bug or tightly related fix; Calendar and Cafeteria use one per reviewable phase. These are workstream labels, not permanent divergent versions of Vssyl. A branch already checked out elsewhere must be continued there after handoff, not forced into a second worktree.
- **Isolate running environments.** When running code, each worktree uses its own dependencies, generated files, available port, ignored local environment and separate local/disposable development and test databases. Shared staging, migrations and deployment operations require coordination. Documentation-only work does not require installing dependencies or provisioning a database.
- **Integrate without overwriting.** Stage only task files, review the staged diff and push the named task branch. Before merge, fetch and reconcile current `origin/main`, including shared documentation and schema changes. Prefer merging main into a published task branch over rewriting others’ history. Never replace whole files with an older branch’s copy or force-push over another writer. Keep existing review and release approvals.
- **Preserve and hand off.** Unexpected changes in your own worktree require coordination with its writer; another worktree’s changes do not block you. Report path, branch, commit, PR, uncommitted files and any running port/database label. Remove a worktree only after its writer releases it and its work is preserved; never force removal or discard another task’s changes.

Use the [worktree setup and integration guide](docs/engineering/LOCAL_DEVELOPMENT_AND_RELEASE.md#parallel-workstreams) for adoption, commands and runtime isolation. Existing conversations must receive their assigned path and this policy explicitly; a GitHub update does not change their checked-out files automatically. Approved cloud or GitHub-only tasks may use a separate task branch of the same repository, record the starting commit and coordinate branch ownership; they must not claim to have changed the Mac checkout.

The November 6 overwrite of newer work and November 23 use of a stale checkout remain reasons to verify the current base and review the complete integration diff. Worktrees prevent working-folder collisions; they do not replace integration review.

Start with the [canonical documentation index](docs/README.md). For a new Department Product follow the [implementation guide](docs/product/NEW_DEPARTMENT_PRODUCT_IMPLEMENTATION_GUIDE.md), then verify the owning services, schema and relevant tests. The [status register](docs/DOCUMENTATION_STATUS.md) identifies approved targets and historical or superseded material.

The accepted onboarding program lives in [docs/onboarding](docs/onboarding/README.md). Its phase tracker records authorized scope; ONB identifiers do not replace historical wave numbers.

The accepted Dashboard program lives in [docs/dashboard](docs/dashboard/README.md). It replaces Business Workspace (`/workspace`) and retires Today's Work (`/today*`) phase by phase; its phase tracker records authorized scope (`DSH-` identifiers). Do not extend Business Workspace or Today's Work. Department Products contribute Dashboard capabilities, never dashboard UI ([contract](docs/dashboard/DEPARTMENT_DASHBOARD_CONTRACT.md)).

The accepted Contracted Department Authority program lives in [docs/contracted-departments](docs/contracted-departments/README.md) (`CDA-` identifiers). Model:
- Each facility has one Facility Administrator, who keeps governance and can transfer the role.
- Every Department is run by its head and its members, within role.
- The Facility Administrator only views a self-operated Department unless they are its head.
- A vendor-run Department is controlled by the vendor, who also owns its data. The Facility Administrator sees summaries, plus compliance Records read-only.
- People see only their own Department's data (employees, assigned rooms, schedules). An operating partner can add assets for its Department and set title, maintainer, and repair vendor. Title is the facility or that partner. Assets on site are shared with Plant. Facility-titled equipment stays when a contract ends; partner-titled equipment leaves, and the facility keeps a closed note (CDA-D22). The maintainer runs and pays for repairs.

The code default of `CONTRACTED_DEPARTMENT_AUTHORITY_ENABLED` stays false. The production project sets it true. New write actions must be classified in the write manifest; do not add Department writes that check only a role.

The Legacy Retirement program lives in [docs/legacy-retirement](docs/legacy-retirement/README.md) (`LEG-` identifiers). Nothing legacy may be in use at the first real customer; every account today is a test account. Do not extend legacy surfaces (`/logs`, `/admin/inspections`, `OperationalTemplate`, `/staffing/legacy`, `/issues`, projection fallback flags, Task Sync). Do not add new readers or writers of their stores. Retired pre-launch persistence removal is authorized by 01C; active production database replacement/reset uses its single coordinated checkpoint.

## Vssyl architecture

Current authority is the [current foundation](docs/product/01_PRODUCT_CONSTITUTION.md#current-foundation--october-26-2026) in `docs/product/01_PRODUCT_CONSTITUTION.md`, including the [October 29, 2026 Notifications amendment](docs/product/01_PRODUCT_CONSTITUTION.md#foundation-amendment--october-29-2026), [01A Department Builder](docs/product/01A_DEPARTMENT_BUILDER_FOUNDATION_AMENDMENT_2026-11-01.md), and [01B Phase 1 contracts](docs/product/01B_PHASE_1_ARCHITECTURE_CONTRACTS_AMENDMENT_2026-11-08.md). Later accepted amendments win over older long-form paragraphs. Phase 0 discovery: [docs/architecture/PHASE_0_README.md](docs/architecture/PHASE_0_README.md). Phase 1 report: [docs/architecture/PHASE_1_ARCHITECTURE_CONTRACTS_RECONCILIATION_2026-11-08.md](docs/architecture/PHASE_1_ARCHITECTURE_CONTRACTS_RECONCILIATION_2026-11-08.md).

**Agent safeguards (Phase 1):** Consult [15 Platform Primitives & Engines Registry](docs/product/15_PLATFORM_PRIMITIVES_AND_ENGINES_REGISTRY.md) before new storage or engines. Reuse Operational Time (`src/lib/operational-time`), Scheduled Evaluation (`src/lib/scheduled-evaluation`), Facility tree, Records Catalog chain, workforce Shift/Assignment/Coverage, and Notifications. **Never revive** generic Work, Location Function / Department profile / archetype, or Department Job Role as forward design. Distinguish Implemented / Implemented with gaps / Approved target / Retired-compatibility. Keep Build, Run, and Audit separate; screens compose and do not own facts. Preserve progressive configuration: missing optional config must not invent overdue/missed/uncovered results. Forward-only migrations; never edit applied migrations or reset DBs without explicit opt-in. Major changes stop for product-owner approval.

### Department Builder guardrail — accepted November 1, 2026

Department Builder is the configuration and information hub for one installed Department. Its core sections are **Overview, Facility, Operating Rhythm, People & Coverage, and Records**. Department Products may append genuine Product-specific extensions: Food and Nutrition has **Menus** and Facility Plant Operations has **Preventive Maintenance**.

- **Facility Builder owns the physical tree and Department responsibility.** Department Builder → Facility consumes that tree. Never add `DepartmentLocation`, another room tree, or another responsibility store.
- **There is no Location Function.** Department Builder → Facility reads responsible places. Engines store canonical location ids. Do not add Location Function, Operational Type, `DepartmentRoomArchetype`, archetype bindings, `DepartmentOperationalProfile`, Experiences, or Operational Areas. The Experience package and Department profile types are removed. Do not reintroduce them. Test data is reseeded, not migrated. The trace is [08](docs/department-administration/visual-audit/08_LOCATION_FUNCTION_ELIMINATION_AUDIT.md).
- **Key Point room groups are explicit UnitSpace ids.** They are not Cycle applicability. A department-wide Cycle follows Facility responsibility, including a place assigned later. A Key Point group does not. Floor, neighborhood, and Facility room type only filter the Operating Rhythm picker. Do not add another location targeting store. The current operational day prepares missing expectation rows from the published group. A past day stays as stored.
- **Employee Builder owns the person, HR title, Department membership, Teams, and operational eligibility.** Department → Team → Role → Employee is a presentation, not a database tree. Operational role identity stays `OPERATIONAL_ROLE_REGISTRY`. Eligibility is `EmployeeOperationalRoleQualification` (Employee + Department + registry key). Team membership does not grant it, and an Assignment does not change Team membership. Department Builder People & Coverage reads that workforce and authors Coverage requirements. Team create, rename, lead, and archive stay in Employee Builder. Partner `/partner/coverage` may create a Team only for a vendor-run Department (CDA), not as a second facility authoring surface, and does not author Coverage requirements. The staffing assignment board may apply a published, effective Coverage requirement and must not create or edit a draft. A ScheduleEntry does not fill Coverage. Do not create a second operational role catalog or nest a role under a Team. Platform `RoleKey` stays authorization. Department Job Role, Default Assignment, workstation eligibility, `EmployeeDepartment.roleType`, and `ScheduleEntry.roleType` / `unitId` are removed. An assignment exception is an authorization event; a later change appends another row and does not create a qualification.
- **Generic Work is retired.** Do not add features, consumers, routes, migrations, presets, Marketplace items, or documentation for `DepartmentWorkPlan`, Expected Work, Work occurrences, generic Work applicability, or a renamed catch-all Task/Activity/Duty/Routine system. Records stay Records; timing stays Operating Rhythm; staffing stays People/Coverage; Plant execution stays Work Orders/PM.
- **Zones are not a required Facility layer.** Existing Department operational Zones are a retirement candidate used only as groupings; do not add new Zone dependencies while their remaining readers/writers are traced.
- **Display can compose; editing follows ownership.** Department Builder may show Facility, people, rhythm, Records, Assets, Menus, and Plant facts together. It does not persist merged shadow copies.

Layers: Platform → licensed Department Product → Marketplace items added inside a Department, each Included or Paid. Today Records forms are the forward Catalog item. Operating Rhythm starters and Department-specific templates may reuse the same Catalog when intentionally designed. Generic Work presets are retired and must not be added to Marketplace. Capabilities come with the installed Department. Department capability switches were retired in LEG-05 (LEG-D20). Do not add new ones. New item kinds reuse the Catalog; do not add a second catalog.

Ownership: the shift (`ScheduleEntry`) says who works, for which Department and when; the daily Assignment (`OperationalAssignment`) says where and what they cover. Operational eligibility says which registry role that person may perform in that Department. Coverage stores the need (Department, room, role, period, count), not the person or the Team. "What's happening now" is only the published Cycle and Phase; never guess from meal times. A personal/floor composition may show the current Assignment, current Cycle/Phase, Records due, and domain-specific actions such as assigned Plant Work Orders/PM without merging their stores. It must not depend on generic Work Plans going forward.

Manager language is Operational Cycle, Phase, Key Point, Records, Audit / Reports, People & Coverage, Team, Role, Work Order, and Preventive Maintenance. **Location Function**, **Operational Type**, archetype, Experience, and generic Work are not forward concepts. Facility Plant Operations V1 is AVAILABLE as of October 7, 2026; Environmental Services is AVAILABLE as of November 24, 2026. See the [Plant release addendum](docs/plant/FACILITY_PLANT_OPERATIONS_V1_RELEASE_CERTIFICATION_2026-10-06.md#release-addendum--2026-10-07) and [EVS status](docs/evs/README.md). Onboarding work must not change Product release status, sellability, or billing packaging as a side effect. New Plant features or migrations require explicit scope.

Forward Records (when `CANONICAL_LOGS_ENABLED=true`): `CatalogLogDefinition` → `FacilityCatalogInstall` → `LogAttachment` → derived requirement → `OperationalEvidenceRecord`. Log Book and Review are projections, not fact stores. `OperationalTemplate` is not the next layer after Catalog. Legacy `/logs` is compatibility while the flag is off. Do not add a parallel template, requirement, or evidence model.

## Prisma migrations (guardrails)

Use the canonical baseline for empty databases. Keep the old migration chain and its receipts in history. Add future schema changes as new migrations.

- **Never edit migration files that are already applied** (or that exist under `prisma/migrations/` in a shared repo) to “fix” drift, typos, or shadow-database failures. Changing them breaks checksums and makes `prisma migrate dev` report modified migrations / drift.
- **Never suggest or run `prisma migrate reset`** (or any command that drops the database) unless the user explicitly opts in to losing data.
- **Prefer forward-only fixes:** add a **new** migration for schema fixes, or use documented Prisma repair flows with the user’s approval.
- If `migrate dev` is blocked but the user must keep data: consider **`prisma migrate deploy`** for applying **pending** migrations to the real database (no shadow DB), after the migration history/checksums are consistent—or ask the user how they want to reconcile history vs. live DB.
- Menu Builder reads should use **`listMenus`** / **`loadMenu`** in `src/lib/menu-db.ts`. Applicability uses **`loadMenuApplicability`** / **`replaceMenuApplicability`** in `src/lib/menu-applicability-db.ts`. Runtime reads use **`resolveApplicableMenus`** in `src/lib/menu-runtime-db.ts` (exact location + date-effective root Operational Cycle + facility service date).
- Menu applicability is explicit Department locations (`unitId` XOR `spaceId`) plus root PERIOD `cycleStableKey` rows with a `menuPeriodKey` mapping. Do not infer rooms from neighborhoods. Do not bind `DepartmentOperationalCycle.id`. Do not choose a Menu winner. Do not migrate `/logs` onto the Runtime resolver unless explicitly asked.

## Prisma client vs. runtime errors

- After schema changes, run **`prisma generate`** and **restart the Next dev server** so `prisma.menu / prisma.menuCycleSettings` / new models are not undefined on the server bundle.

## Maintenance (RUN Assets + Repairs)

- RUN top nav shows one **Maintenance** item. Assets (`/assets`) and Repairs (`/repairs`) stay separate screens; they are not peer header links.
- SUPERVISOR+ land on `/assets`. STAFF land on `/repairs` (Assets is supervisor-gated).
- Maintenance local nav uses **three square / lightly rounded sub-tabs** (not pills): **Assets**, **Repairs**, **Vendors**. Vendors is still `?subtab=vendors` on `/assets`.
- **Assets** tab: operational registry (condition, open issues/repairs). Asset identity configuration lives on BUILD **Asset Builder** (`/assets/builder`).
- **Repairs** tab: work-order queue.
- **Vendors** tab: add-vendor form and vendor list.
