---
name: schema-alignment-fix
description: >
  Use when asked to remediate schema alignment findings across DB → server → wire → client.
  Triggers: "fix the schema mismatches", "apply the alignment fixes", "remove the dead fields",
  "slim down the payload", "make the DB the source of truth", "start fixing the contract issues".
  Reads findings from `schema_progress.md`, builds `schema_fix_plan.md`, gets approval, then executes
  lanes of related fixes in parallel waves with a checkpoint after every wave. Do NOT edit any file before plan
  approval. Do NOT run a new audit — that is the schema-alignment-audit skill's job.
metadata:
  depends_on: schema-alignment-audit
---

# Backend ↔ Frontend Schema Alignment Fix

## Core Philosophy
Plan first, get approval, then waves of fix lanes. Schema fixes are **deploy-ordered**: a change that's correct in the repo can still break production if server and client ship in the wrong order, or if a consumer you can't see is still reading the field you deleted. Every fix therefore carries a hop order, a deploy order, and a rollback note before it is applied.

Fix the **truth chain before the symptoms**. Aligning twelve hand-copied types by hand produces twelve fixes and no durable outcome; generating them from one source fixes the class. If a TRUTH finding is in scope, it goes first and collapses its dependents.

**Scope: the shape only.** A fix changes what a field is — type, nullability, encoding, home, presence — and every hop that carries it. Adding retries, error states, or cache invalidation is `app-reliability-fix`; restyling a state is `uiux-fix`. A fix that needs one of those to be correct names it under `Risk` instead of absorbing it.

Runs in **waves of lanes**. A **lane** is up to 4 interdependent fixes one sub-agent applies in order, in its own worktree, one commit per fix. A **wave** is up to 5 lanes that share no file and no contract, run in parallel, then merged, verified together, and **checkpointed once** (see **Parallel Execution**). Supports **checkpoint mode** (pauses after each wave, waits for `continue`) and **continuous mode** (auto-proceeds). Reply `continuous` / `checkpoint` at any checkpoint to switch, or `serial` for one fix at a time applied by the orchestrator. State lives in `schema_fix_plan.md`, so a fresh session resumes from the plan alone — without losing the approval gate or re-applying a done fix.

## Output Economy
Write for a reader who scans and must see, at a glance, what each fix will do. Structure carries the meaning; words stay few.
- **Lead every fix with its `Change:` line** — plain English, what the field now is or does, end to end. Never the file first.
- Severity emoji + tier in every fix heading and list row: 🔴 HIGH · 🟠 MED · 🟡 LOW. Mark `🗄️ migration` and `📡 wire-visible` where they apply — they set deploy order.
- Numbered lists for ordered steps (hops in truth order, deploy order); `-` bullets for parallel facts; **bold label** at the start of each line. No prose paragraphs.
- Plan rows: one line per field of the fix record. No restated findings, no code in the plan.
- Execution Log: bullets, ≤4 per fix. What changed, what verified, what surprised you.
- Chat at a checkpoint: the wave block in 3-D, nothing more. Never paste the plan back. No diffs in chat unless asked. Cite `path:line`.

---

## Artifacts
- **`schema_fix_plan.md`** — single source of truth: Conventions, Fix Inventory (per-fix status), Fix Records, Waves & Lanes, append-only Execution Log.
- **`schema_progress.md`** — read-only input; annotated only with `✅ FIXED` / `⏭️ DEFERRED` / `🚫 WONTFIX` prefixes on findings.
- **`schema_traces.md`** — read-only; the field tables are the acceptance target.
- **`schema_walkthrough.md`** — final summary, created once the queue is done. Named per skill so the other fix skills' summaries never overwrite it.

> No separate tracker. Per-fix state = the Inventory **Status** column; next work = the first wave in Waves & Lanes with a `pending` fix.
> Status values: `pending` · `in-flight` (its lane is dispatched) · `applied` (edited, verification not yet passed) · `done` (verified) · `deferred` · `wontfix`.

---

## Pre-Flight
1. **Resume?** `schema_fix_plan.md` exists → go to **Resuming**, not Phase 0.
2. **Fresh?** Read `schema_progress.md`. Missing or no findings → stop:
   > "No audit findings found. Run schema-alignment-audit first, then return here."
3. **Dirty tree?** Before Phase 3 starts, check `git status --porcelain` and ask whether those edits belong in the run; the run itself works in its own worktree — see REF: `reference/fix-runs.md` → Run branch.

**Resuming:** read in this order and stop at the pointer.
1. **`schema_fix_plan.md` first.** Switch to the run branch the plan names, and clear leftover worktrees per REF: `reference/fix-runs.md` → Resume. No `APPROVED` marker in the Log while fixes sit `pending` → you are still behind the Phase 2 gate: present, don't execute.
2. **Approved → Inventory + Waves & Lanes.** An `in-flight` fix belongs to a wave that died — its lane worktree holds the state: a commit there → `applied`; none → `pending`. An `applied` fix comes first — merge and verify it before anything new. Then continue from the first wave with a `pending` fix, regrouping its lanes if fixes moved; skip anything `done`. The Status column outranks whatever you infer from the source tree.
3. **Execution Log — last 2–3 entries only**, to see what the previous session changed and whether a hop was left half-applied.
4. **`schema_progress.md` on demand only, by targeted search** — `grep -n "SA-07" schema_progress.md`, then read just that block. Never re-read the audit end to end; Phase 1 already distilled it into the plan.

---

## Phases

| Phase | Name | Hard stop? |
|---|---|---|
| 0 | Ingest & verify | — |
| 1 | Build `schema_fix_plan.md` | — |
| 2 | Present for review | ⛔ no file touched until explicit approval |
| 3 | Execute a wave → verify → checkpoint → repeat | ⛔ stops after every wave (continuous mode skips the wait; failed verification stops it in either mode) |
| 4 | Finalize `schema_walkthrough.md` | — |

---

## Phase 0 — Ingest & verify

**0-A.** Per finding extract: id, category, severity, contract + tier, hops touched, `symptom-of`, confidence, blast. Copy **Conventions** and **Truth Chain** from `schema_progress.md` verbatim — every fix conforms to them, or changes them deliberately as its own fix.

**0-B. Targeted reads only** — the cited lines plus the mapper/generator that owns them. Not whole files, not whole directories. Fan out per **Planning wave**.

**0-C. Re-verify before planning.** Any finding marked `unverified` or `confidence: low` must be confirmed or dropped now. For a `DEAD` finding, that means actually searching every consumer surface again — batched into the planning wave, one `audit-lookup` for all consumer searches. Report drops in one line each; don't plan work on a finding you couldn't confirm.

---

## Phase 1 — Build the plan

**1-A. Group.** Collapse findings that one change resolves (usually a TRUTH fix absorbing its dependents). One fix record per change, listing the ids it closes.

**1-B. Fix record** — fixed fields, one line each:

```
### F3 · 🔴 HIGH · C1 [P0] 📡 · closes SA-07, SA-11 · status: pending
> **Change:** order totals keep exact cents end to end; an edit no longer writes back a rounded float.
- **Hops:**
  1. wire — `schemas/order.py:41` serializes money as a decimal string
  2. client type — `types/order.ts:12` parses to a decimal type
  3. read sites — 4, listed in Files
- **Order:** server first — client tolerates string+number for one release
- **Compat:** tolerate-then-tighten; additive read tolerance, no wire break
- **Stays:** DB column, ORM type, existing rows untouched
- **Risk:** unaudited consumer parsing `total` as number · sort/compare sites
- **Verify:** round-trip a 12,2 value · typecheck both sides · contract test POST+GET · C1 `total_amount` rows OK
- **Rollback:** revert serializer; client already accepts both
- **Files:** `schemas/order.py` · `types/order.ts` · `OrderForm.tsx` · `OrderRow.tsx` · …
- **Lane:** B · step 1 of 2 · F6 follows on `types/order.ts`
```
Record the complete file set and contract: they decide which fixes share a lane and which lanes share a wave.

**1-C. The four fix strategies.** Pick one per fix and name it in `Compat`:

| Strategy | Use when | Shape |
|---|---|---|
| **Direct** | shape is internal, or both ends deploy atomically | change both hops, one commit |
| **Expand-migrate-contract** | wire-visible with live consumers | add new field → dual-populate → move readers → verify zero reads → remove old |
| **Generate** | TRUTH finding, hand-maintained hop | author once, generate the hop, delete the hand-written copy, add the CI drift gate |
| **Tolerate-then-tighten** | client can't ship in step with server | client accepts both shapes first, server changes, client tightens after |

**1-D. Ordering rules.** Waves & Lanes obey all of:
1. TRUTH/generation fixes before the symptoms they collapse.
2. Within a fix, hops in truth order: source (DB/schema) → server → wire → client. **Never client-first** — that hides the mismatch instead of fixing it.
3. Data-loss fixes before payload trimming. Stop the bleeding before tidying.
4. Additive before subtractive. Every removal lands after its replacement is proven in use.
5. Field removals last, and only where Evidence Rule 2 was satisfied. External consumer → deprecate with an owner and a date, don't delete.
6. Widening a type or loosening a validator to silence an error is **not** a fix. If a stricter type is correct, fix the producer.
7. **An `ORIGIN-discarded` field has two opposite fixes** — give it a column, or remove it from the client. Which one is right depends on whether the feature was supposed to work, and that is not yours to decide. Ask, in one line, before planning it. Same for a derived field the client can edit: lock the input, or make it real. Never resolve either by quietly deleting the UI.
8. Adding a durable home comes before anything that reads it, and the constraint ships with the column — a nullable unconstrained column added "to fix it later" just relocates the finding.
9. Where rules 1–8 leave a choice: severity first, then tier — a HIGH on a P0 contract before a HIGH on a P2 one.

**1-E. Inventory + defer list.** Table of `id | closes | severity | contract [tier] | strategy | lane | status`. Anything you recommend not doing: one line and a reason (deliberate policy, external dependency, cost > benefit).

**1-F. At a Glance + Waves & Lanes.** Top of the plan, every fix grouped by wave and lane per **Lanes and waves**:
```
## At a Glance
**Wave 1**
- **Lane A** — alone: generation, the orchestrator runs it
  1. **F1** 🔴 P0 — client order types generated from the server schema; hand copies deleted (collapses 6)
**Wave 2**
- **Lane B** — shares `types/order.ts`
  1. **F3** 🔴 P0 📡 — order totals keep exact cents end to end
  2. **F6** 🟡 P2 — order list stops sending the full line-item array
- **Lane C**
  1. **F5** 🟠 P1 — user list stops sending `password_hash` and audit columns
**Wave 3**
- **Lane D** — alone: migration, the orchestrator runs it
  1. **F7** 🟠 P1 🗄️ — gift notes are saved instead of silently dropped

## Waves & Lanes
### Wave 1
- **Lane A** (1) — F1 · C1–C6 · alone: generation collapses its dependents
### Wave 2 — after Wave 1
- **Lane B** (2) — F3 → F6 · C1, C2 · both edit `types/order.ts`
- **Lane C** (1) — F5 · C8
### Wave 3 — after Wave 2
- **Lane D** (1) — F7 · C1 · alone: migration
```

---

## Phase 2 — Present (⛔ gate)

≤20 lines in chat:
```
**N fixes closing M findings** — P0 contracts touched: n

[At a Glance, verbatim — waves, lanes, and one Change: line per fix]

- **📡 Wire-visible:** F3, F5 — server ships first
- **🗄️ Migrations:** F7 adds a column + constraint, no backfill
- **Alone in their wave:** F1 (generation), F7 (migration) — the orchestrator runs them
- **Run branch:** `lane/schema-alignment-fix-run` from `<branch>`
- **Deferring:** SA-19 — partner integration owns the field

**Need from you:**
1. Is `legacy_ref` deliberate?
2. Can server and client deploy independently?

Approve to start Wave 1?
```
Then stop. Do not touch a file. Record `APPROVED <scope>` in the Log when granted; approval covers the listed fixes and their waves and lanes only. Regrouping later (a deferral, a stopped lane) is announced in the next 3-A block.

---

## Phase 3 — Execute one wave (repeat)

**3-A. Announce the wave** — per lane, one numbered item per fix, two lines each:
```
**Wave 2** — 2 lanes in parallel · no other files touched
- **Lane B**
  1. **F3** 🔴 P0 📡 — order totals keep exact cents end to end
     hops: wire → client type → 4 read sites · verify: 12,2 round-trip · deploy: server first
  2. **F6** 🟡 P2 — order list stops sending the full line-item array
     hops: serializer → client type · verify: contract test GET /orders · deploy: any order
- **Lane C**
  1. **F5** 🟠 P1 — user list stops sending `password_hash` and audit columns
     hops: serializer → client type · verify: contract test GET /users · deploy: any order
```

**3-B. Apply**, source hop outward — each lane's `fixer` applies its fixes in order per **Parallel Execution**, or the orchestrator one at a time in `serial` mode. Rules:
- Edit the generator input, never a generated file. If a generated file was hand-edited before, restore generation and note the loss.
- One fix per commit-sized change. No opportunistic refactors, no drive-by renames.
- Match the recorded Conventions. If a fix needs to change a convention, that's a separate fix.
- Migrations: additive and reversible, or say plainly that it isn't and get a second yes. Never destructive in the same step as the code that stops using the column.
- Removing a field: delete readers first, then the producer, then the column — separate fixes if any step is wire-visible.
- Update fixtures, seeds, and contract tests in the same fix. A fix that leaves fixtures stale isn't done.

**3-C. Verify** — the orchestrator, once per wave, after every lane is merged and each of its fixes sits `applied`. Run what each record said, no more. Typecheck both sides, contract/schema test, and one real round-trip for anything touching values. Then re-read the `schema_traces.md` field-table rows the fix closes against the changed code: each must now read OK at every hop. Report the actual result, including "not run, here's why". A fix with no verification is `applied`, not `done`.

**3-D. Checkpoint.** Per fix: update Status, append ≤4 Log bullets, annotate the closed findings in `schema_progress.md`. Then:
```
**Wave 2 done** — 4/9 fixes · lanes merged · typecheck ✅ both sides · contract tests ✅
- **Lane B**
  - ✅ F3 🔴 P0 — decimal string round-trips clean; 4 read sites updated
  - ✅ F6 🟡 P2 — list payload carries line-item counts, not the array
- **Lane C**
  - ❌ F5 🟠 P1 — `UserAdminRow.tsx:31` still reads `created_by` → narrow fix: keep the field on the admin route
**Next — Wave 3:**
- **Lane D**
  1. **F7** 🟠 P1 🗄️ — gift notes are saved instead of silently dropped
Continue?
```
In **checkpoint mode**: stop. If verification failed: put the failure and the proposed narrower fix or revert on the fix's line (as above), and wait. Don't chain a second attempt unprompted. In **continuous mode**: auto-proceed to the next wave (loop back to Phase 3) — but a failed verification stops the run in either mode.

Replies: `continue` · `continuous` / `checkpoint` (switch mode) · `serial` (one fix at a time, applied by the orchestrator in the main tree) · `pause` (Status stays, Log notes where it stopped) · `skip` (→ `deferred` with reason) · `revert F<n>` (its commit, plus every later fix in its lane that depends on it — name them → `pending`) · a changed approach (update the record, re-announce, wait).

---

## Parallel Execution

Planning reads and fix lanes fan out to sub-agents; the orchestrator keeps the judgment, the plan, the merge, and the integrated checks. Every dispatch goes out as **one message carrying every sub-agent call**, so they run concurrently.

**The one hard rule:** the orchestrator is the sole writer of `schema_fix_plan.md` and the findings annotations, and the sole runner of migrations, generators, installs, merges, main-tree checks, and git outside a lane's worktree. A lane's `fixer` works only inside its own worktree: it edits the files its fixes name, runs their scoped checks, and makes one commit per fix — nothing else. A fixer that marks its own fix `done` has skipped the integrated verification; `done` is the orchestrator's call after the merge.

Run branch, worktrees, and the final commit: REF: `reference/fix-runs.md`.

### Planning wave (Phase 0-B, 0-C)
One `fix-planner` per fix group, plus one `audit-lookup` carrying every `DEAD` / low-confidence consumer search, all in one message (see **Dispatch**). Grouping, strategy, ordering, and the fix records stay with the orchestrator.

### Lanes and waves
Built in Phase 1, written to **Waves & Lanes**, approved with the plan. Ordering rules 1–9 (1-D) hold inside every lane and across waves.

1. **Link** — join two fixes when one depends on the other, they share a file (shared types, generator inputs, fixtures, and seeds count), or they touch the same contract (a field-table re-check can't see a concurrent hop).
2. **Lane** — each linked group of up to **4** fixes is one lane, ordered by the 1-D rules. A larger group is cut along its dependency order into consecutive lanes; each later piece goes in a later wave, because it reads the earlier piece's result.
3. **Wire-visible expand step ends its lane** — the readers that move after it go in a later wave, so they move only after the integrated verification proves the expand step.
4. **Solo work** — a migration, a generation (TRUTH) fix, a convention change, or a wire-visible field removal is its own lane, alone in its wave, applied by the orchestrator, never a fixer.
5. **Wave** — a lane joins the earliest wave after every lane it depends on; up to **5** lanes per wave. Lanes in one wave share no file and no contract by construction.

A lane whose fix stops (red check, `DRIFT`, `UNSURE`) stops there: its later fixes stay `pending` and move to the next wave, since they build on that fix or share its files.

### Running a wave
1. Announce (3-A). Mark every fix in the wave `in-flight`. Create one worktree per lane from the run branch tip (REF: `reference/fix-runs.md` → Worktrees).
2. Dispatch one `fixer` per lane, all in one message, each with its lane assignment (see **Dispatch**).
3. On return, per lane: read each fix's commit against its record (`git -C <wt> show --stat <sha>`) → `applied`. A changed file outside the fix's set, or an edited generated file → stop and flag. Fixes the lane never reached → `pending`, regrouped into the next wave. A `DRIFT` / `UNSURE` / `BLOCKED` fix → the orchestrator applies it itself next wave, `serial`.
4. **Merge** — cherry-pick each lane's commits into the main tree in Waves & Lanes order. A conflict means two lanes overlapped: abort that lane's merge, flag it, regroup.
5. Verify the merged wave once on the main tree (3-C), mapping each failure to the fix whose commit owns the file → `done` or stays `applied`.
6. All `done` → one tracking commit for the wave, remove the lane worktrees. One checkpoint for the wave (3-D). Never start a wave while any fix sits `applied`.

### Dispatch
Routine prompts live in project agents: the rules, the steps, and the exact return shape. A dispatch carries **only the assignment** — the parts that change per fix.
- `fix-planner` — Sonnet, read-only; Phase 0 drafts. REF: `.claude/agents/fix-planner.md`
- `fixer` — Sonnet; applies one lane in its own worktree, one commit per fix. REF: `.claude/agents/fixer.md`
- `audit-lookup` — Haiku, read-only; batched consumer and caller searches. REF: `.claude/agents/audit-lookup.md`

Never restate an agent's rules or return shape in the prompt; to change them, edit the agent file. Agent types unavailable on this host → paste the agent file's body above the assignment.

```
Skill: schema-alignment-fix
Group: SA-07, SA-11 — db `orders.total_amount` → `schemas/order.py:41` → `types/order.ts:12`
Field rows: C1 `total_amount`
Patterns: [Conventions + Truth Chain, verbatim]
```
```
Skill: schema-alignment-fix
Lane: B (wave 2) · worktree ../<repo>.worktrees/w2-B · branch lane/schema-alignment-fix/w2-B
Patterns: [Conventions + Truth Chain, verbatim]
Checks: [typecheck both sides / contract tests]
Fixes, in order:
1. F3 — [fix record, verbatim] · Files: `schemas/order.py` · `types/order.ts` · `OrderForm.tsx` · … · Re-walk: C1 rows for `total_amount`
2. F6 — [fix record, verbatim] · Files: `schemas/order.py` · `types/order.ts` · `OrderList.tsx` · Re-walk: C2 rows for `line_items`
```

---

## Phase 4 — Finalize

`schema_walkthrough.md`, ≤20 lines:
```
## Fixed
F1 <one clause> — closes SA-02,03,05,08,12,14
## Truth chain now
<before → after, plus the CI gate added>
## Deploy order
1. server (F2, F5)  2. client (F2 tighten, F4)  3. migration F7 (safe any time)
## Deferred / wontfix
SA-19 — partner owns the field
## Still open
<contracts never audited, fields still hand-maintained>
```
Then one line in chat pointing at the file, plus the proposed squash commit per REF: `reference/fix-runs.md` → Final commit (its `Migration:` footer names every migration file and whether it is reversible). Commit only on the user's yes. No victory lap.

---

## Project-Level Conventions

### Plans & Artifacts Folder
Place all plan documents and audit artifacts inside a dedicated folder at the project root that is gitignored. The recommended names are `.artifacts/` or `.scratch/` (add to `.gitignore`). Inside it, each run gets its own folder, `schema/<YYYY-MM-DD>-<scope>/`; a fix run writes into its audit's folder. To resume a run, or to find the audit a fix run reads, use the newest dated folder holding its artifacts; ask when more than one is unfinished. If the folder has a `README.md` index, add the run's line when it starts and set its status when it ends. Delete regenerable dumps (e.g. fallow JSON) once the run ends.

### Sub-Agent Usage
During a fix run, **Parallel Execution** governs — it is more specific than this convention. Generally: for broad exploration tasks (finding files, understanding file patterns, searching code), use a sub-agent with the minimum-cost model available to avoid context rot and preserve budget for the main task. For large repetitive refactors (e.g., renaming a function across 20+ files, updating the same pattern in many modules), delegate to a sub-agent with clear per-file instructions and a checkpoint after every batch. Verify each batch's output before starting the next.
