# Local development and releases

GitHub `ADTrauts/LTC-Manager` is the repository, and `main` is the integrated source. Codex and Cursor use separate linked Git worktrees for concurrent tasks. Follow [Parallel worktrees for Codex and Cursor](../../AGENTS.md#parallel-worktrees-for-codex-and-cursor). The owner approved parallel Errors, Calendar and Cafeteria workstreams on December 2, 2026; this supersedes the earlier single-checkout policy. Existing branches, worktrees and stashes preserve work and must not be discarded during setup.

## Parallel workstreams

A project or conversation groups related work. A worktree is the actual folder a writer edits. A task branch is the change submitted for review. Use one worktree per simultaneously active task; reuse it for a later task only after the earlier writer has handed it back and its work is preserved.

| Workstream | Working-folder example | Branch and review scope |
| --- | --- | --- |
| Errors | `vssyl-worktrees/errors-<issue>/` | One `fix/<issue>` branch and PR per bug or tightly related fix |
| Calendar | `vssyl-worktrees/calendar-<phase>/` | Continue the current Calendar PR; use a new task branch for the next authorized phase |
| Cafeteria | `vssyl-worktrees/cafeteria-<task>/` | Continue the existing blueprint or implementation PR appropriate to the authorized task |

These paths are conventions, not mandatory locations. Codex-managed worktrees are equally valid. The existing `vssyl/` folder can remain assigned to its current task; it need not be renamed, emptied or switched to main to let another task begin. Do not create long-lived `errors`, `calendar` and `cafeteria` integration branches.

### Adopt the workflow without moving unfinished work

1. Inventory the actual local repository and worktrees. The primary checkout’s previously reported branch may have changed. Identify the writer, branch, uncommitted files and open PR before assigning a folder.
2. Keep each occupied folder and its branch intact. Reuse an existing registered worktree for its task. For an unrelated task, create a new worktree on its own branch from fetched `origin/main`; an unrelated dirty checkout is not a blocker.
3. If an existing PR branch is checked out elsewhere, continue there after handoff. To move that same task, have its writer preserve all work and perform a deliberate worktree handoff; do not bypass Git’s branch protection with `--force` or reset a branch with `-B`.
4. Give each Codex/Cursor conversation its assigned absolute path, branch, PR, authorized scope and this policy. Read the instructions in that worktree. Older branches may still contain the superseded restriction: apply the owner’s December 2 direction and reconcile the policy commit into the branch when ready, without replacing unrelated newer instructions.
5. Verify the task’s editor, terminal and any preview server actually use its assigned worktree. Record a short handoff. Do not infer the Mac’s local state from GitHub.

Documentation-only work can begin after those checks. Configure the following runtime resources only if the task needs to run code.

### Create a task worktree

First inspect the existing repository. These commands do not switch its branch or alter its working files:

```sh
vssyl_repo="/Users/andrewtrautman/Desktop/LTC Manager/vssyl"
git -C "$vssyl_repo" rev-parse --show-toplevel
git -C "$vssyl_repo" remote get-url origin
git -C "$vssyl_repo" status --short --branch
git -C "$vssyl_repo" worktree list --porcelain
git -C "$vssyl_repo" fetch origin
git -C "$vssyl_repo" rev-parse origin/main
```

After confirming the folder and branch name are unused, a new independent bug fix can use the following example. Replace `short-description` with the actual task; do not run this to recreate an existing PR.

```sh
vssyl_worktree_root="/Users/andrewtrautman/Desktop/LTC Manager/vssyl-worktrees"
mkdir -p "$vssyl_worktree_root"
git -C "$vssyl_repo" worktree add --no-track -b fix/short-description "$vssyl_worktree_root/errors-short-description" origin/main
git -C "$vssyl_worktree_root/errors-short-description" status --short --branch
```

`--no-track` prevents the task branch from using `origin/main` as its upstream. Later push the explicit task branch with `git push -u origin fix/short-description` from that worktree. For an existing PR, inspect its local and remote branch and reuse or attach its released branch instead of creating a new branch at main and copying files over.

Codex’s Worktree mode can create the linked folder instead. Select the correct starting branch and confirm it is current. For an independent task, do not choose an occupied feature branch or carry its uncommitted changes into the new task. A managed worktree can start at detached HEAD; create a named task branch there before the first commit/push. Open Cursor at that worktree’s actual path when handing over the same task.

Git refs, repository configuration and stashes remain shared across worktrees. Normal fetches may update remote-tracking refs. Do not reset, delete or rewrite another task’s branch refs. Do not treat `git worktree lock` as a writer lock; it protects worktree administration rather than preventing file edits.

### Runtime isolation

| Resource | Rule when running code concurrently |
| --- | --- |
| Dependencies and generated files | Install in the task worktree. Do not symlink or share `node_modules`, the generated Prisma client, `.next` or test output directories between branches. |
| Local ports | Use a free port for each dev/test server. Suggested starting ports are Errors `3001`, Calendar `3002` and Cafeteria `3003`; inspect actual listeners before using them. Record the owner and URL; do not kill another task’s process. |
| Local environment | Create an ignored local configuration from `.env.example` when absent. Preserve existing files and inspect all active environment overrides without printing secrets. Give the task its own local database targets and verify its local app/auth URL against its port. |
| Development database | Use a different local database per concurrently active worktree, such as `ltc_dev_errors_<task>`, `ltc_dev_calendar_<task>` or `ltc_dev_cafeteria_<task>`. Both Prisma URLs must target that task’s database. |
| Test databases | Use distinct disposable `ltc_verify_*`, `ltc_test_*` or `ltc_ci_*` targets. A destructive test runner must not recreate another task’s database; if the runner cannot isolate its targets or port, serialize that test suite. |
| Local sign-in tests | Use separate browser profiles or isolated test contexts when checking different local databases. Different localhost ports alone do not isolate domain cookies. |
| Shared staging and Git Previews | Verify the target before writes. Existing Git Previews share canonical staging, so migrations, destructive fixtures and incompatible schema changes must be coordinated. A separate worktree or Preview URL does not isolate a shared database. |

After its local environment and database target are verified, a Calendar worktree can start its own dev server with `npm run dev -- --port 3002`. Use the actual assigned port. Documentation edits do not need a running server.

Do not automatically copy a working `.env`, production credentials or a broad ignored-file pattern into every worktree. Git does not transfer ignored runtime configuration by itself; any Codex setup/copy configuration must preserve the same isolation. No new cloud database or Vercel project is required merely to edit in parallel.

### Shared files, dependencies and handoff

Two branches may edit the same documentation index or shared service. Make focused changes, identify the overlap in the PR and reconcile both sets of intended edits before merge. This is an integration responsibility, not a global editing lock. Schema changes retain unique migration identities and forward-only history, with combined ordering verified before shared application.

New independent tasks start from fresh `origin/main`. If Calendar needs a platform fix from Errors, merge that prerequisite first when approved, or document an explicit dependent branch/PR and its base. Do not silently cherry-pick the same fix into several branches and describe each as independent. An older feature branch must not restore removed code or older architecture merely to resolve a conflict.

At start and handoff, report:

| Item | Record |
| --- | --- |
| Task and writer | Workstream, specific authorized scope, active conversation/editor |
| Git identity | Absolute worktree path, branch, base SHA, current SHA, PR URL |
| Local state | Uncommitted files, running process/port and database label if applicable; no secrets |
| Dependencies | Shared files affected, prerequisite PRs, next review or merge step |

`git worktree list` and GitHub are the live sources for registered folders and PRs. The handoff is a convenience, not a new central lock or a reason to wait for every other project. Push reviewable checkpoints and record substantive phase findings in the repository so another conversation can inspect them.

After the writer releases a worktree, confirm all intended work is committed and pushed or otherwise explicitly preserved before removing it with `git worktree remove`. Preserve needed ignored local files as well. Do not use forced removal, delete unmerged branches or prune another task’s work as part of setup.

### Integration and existing approvals

Parallel editing does not expand product implementation scope. Calendar phase approvals, Cafeteria Product registration decisions, database permissions and release approvals still apply. A workflow change does not authorize merging another PR or promoting a deployment.

Before an authorized merge, fetch current main, reconcile it with the task branch and review the full diff against that main. Merge main into an already-published task branch rather than rewriting a branch another writer relies on. If main advances in a way that affects the change, recheck the combined behavior before integration.

Integrate one reviewed PR at a time. Keep shared staging migrations and production release steps coordinated under the existing release process. Only those shared operations need sequencing; unrelated edits and isolated local tests can continue.

References: [Git worktree](https://git-scm.com/docs/git-worktree) · [Codex worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees)

## Local runtime setup

For first-time runtime setup in a task worktree, copy `.env.example` to an ignored `.env` if one does not already exist. Preserve existing local configuration. Use an empty, task-specific local PostgreSQL database from the isolation table, such as `ltc_dev_calendar_<task>`, with a local role. Set both Prisma URLs to that same local database and generate a separate local `AUTH_SECRET`. Use `ltc_verify_*`, `ltc_test_*` or `ltc_ci_*` for disposable verification databases. Keep hosted Vercel credentials out of local development configuration.

```sh
npm ci
npm run db:generate
npx prisma migrate deploy
npx prisma migrate status
npm run dev
```

The active migration history starts with `20261111120000_canonical_baseline`. Apply it only to a clean canonical database. Use `npm run db:seed:canonical` with the explicit operator inputs in the [canonical baseline instructions](../architecture/PRELAUNCH_CANONICAL_BASELINE_2026-11-11.md) to create a local owner and Facility. Use the demo seed and verification fixtures for disposable tests. Keep the previous migration chain available through Git history at `9e3ab45`. Add subsequent schema changes as new migrations.

Choose local checks based on the change. For application changes, use `npm run typecheck`, `npm run test:hermetic`, and `npm run verify:build` as appropriate. Run relevant SQL and browser tests with `VERIFY_DATABASE_URL` pointing to a disposable local database. Set `VERIFY_DATABASE_ADMIN_URL` and `VERIFY_MANAGE_DATABASE=1` only for a test cluster where the runner may recreate its named test databases.

| Environment | Database and release behavior |
| --- | --- |
| Local development and CI | Loopback PostgreSQL or a disposable CI service database. GitHub Actions verifies the PR. |
| Protected staging | `ltc-manager-staging` is the dedicated staging project. The canonical staging database is `raspy-mode-86368121` / `br-aged-river-b8b7c2a1` / `vssyl_canonical_prelaunch_20261111`. Use synthetic accounts and data. |
| Vercel Git Preview | The production project has an isolated Preview scope that uses the canonical staging database. Protect generated URLs with Vercel Authentication. |
| Vercel Production | `ltc-manager` tracks GitHub `main` and uses only the canonical Production database variables. Its database is `damp-hill-35484256` / `br-jolly-math-avwiz3dt` / `vssyl_canonical_20261111`. Production schedules follow the promoted deployment. |
| Rollback | Keep the last known good canonical deployment and verify that it can use the current schema and recover existing offline data. The legacy deployment and its `neondb` database are a separate rollback pair. See the [cutover report](../architecture/PRELAUNCH_CANONICAL_CUTOVER_GATE.md). |

The original direct credential remains stored in the production project's Vercel Development scope for rollback. Use the loopback values from the local template instead of pulling that project's Development environment.

## Routine releases

1. In the assigned task worktree, verify identity, ownership and status. Fetch `origin`; start new independent work from current `origin/main` or continue the existing PR branch. Leave other worktrees intact and follow the parallel-workstream checks above.
2. Develop against the worktree’s isolated local/disposable environment and run checks relevant to the change. Documentation-only changes need content, diff and link checks; do not provision a database solely for Markdown edits.
3. Push the branch and open a PR into `main`. Wait for the Verify jobs **Static and hermetic**, **Database integration**, **Offline browser gate**, **Assignment browser gate**, and **Dietary pilot gate**. Review the protected Vercel Preview and verify its staging database scope. Use synthetic data for any Preview writes.
4. After current-main reconciliation, required review and merge approval, merge one PR at a time with a merge commit. Vercel tracks `main` for automatic builds. Verify that a staged build exists for the merged SHA with Production settings. If the webhook produces no deployment, use the exact Git SHA for a protected, staged Production build and verify its scope before promotion review. Auto-assign Custom Production Domains is disabled, so the result is a staged deployment.
5. Check the staged build's Git SHA, Prisma generation, build result, database environment and offline recovery settings. Confirm its public aliases are empty, check protected readiness, and smoke-test the changed behavior. Verify the applied ledger and test any pending forward migration against staging before applying it to Production with approval. If the candidate needs that migration, verify it again after the migration and before promotion.
6. With separate release approval, promote the verified deployment by ID. Verify apex health, the WWW redirect, the changed public workflow, and that both scheduled jobs now belong to the promoted deployment. Retain the last compatible deployment and recovery resources.

Vercel's Ignored Build Step is set to **Automatic** with no custom command. Documentation changes can queue a build. The legacy `scripts/vercel-ignore-build.mjs` classifies executable files under documentation directories as documentation and can skip source changes in a multi-commit push when the previous Git SHA is unavailable.

Production cron runs on the promoted deployment. Plant preventive maintenance is scheduled at 06:00 UTC and Support automation at 16:00 UTC. The owner deferred scanner hosting and scheduling on November 19, 2026; no attachment-scan cron is configured. Verify the active cron deployment and record actual invocation results separately when available.
