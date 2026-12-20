---
name: app-reliability-fix
description: >
  Use after a reliability audit to implement fixes. Triggers: "implement the audit fixes",
  "fix the issues found", "apply the remediations", "start fixing", "fix the reliability issues".
  Reads findings from audit_progress.md, builds a plan ordered by severity and flow criticality,
  gets approval, then executes lanes of related fixes in parallel waves — full-stack where the flaw spans legs (shared
  contract → server → client) — re-walking the flow end to end after every change. Do NOT edit
  files before plan approval. Do NOT run a new audit — that is the reliability-audit skill's job.
metadata:
  depends_on: app-reliability-audit
---

# App Reliability Fix Skill

## Core Philosophy
Plan first, get approval, then execute in waves of fix lanes. Each fix has dependencies, a blast radius, and regression risk. The user knows things the audit doesn't — an approach may clash with a library decision, or a pattern may be intentional policy. Surface that before touching any file.

A fix is done when the flow is correct end to end, not when the flagged line changed. The audit traced each flow from UI trigger through the server and back to the render; the fix is verified the same way. A server that now returns a 409 is half a fix if the client still shows a success toast.

Runs in **waves of lanes**. A **lane** is up to 4 interdependent fixes one sub-agent applies in order, in its own worktree, one commit per fix. A **wave** is up to 5 lanes that share no file and no flow, run in parallel, then merged, verified together, and **checkpointed once** (see **Parallel Execution**). Supports **checkpoint mode** (pauses after each wave, waits for `continue`) and **continuous mode** (auto-proceeds). Reply `continuous` / `checkpoint` at any checkpoint to switch, or `serial` for one fix at a time applied by the orchestrator. State lives in `fix_plan.md`, so a fresh session resumes from the plan alone — without losing the approval gate or re-applying a done fix.

## Output Economy
Write for a reader who scans and must see, at a glance, what each fix will do. Structure carries the meaning; words stay few.
- **Lead every fix with its `Change:` line** — plain English, what behaves differently afterwards for the user or the system. Never the mechanism first.
- Severity emoji + tier in every fix heading and list row: 🚨 CRITICAL · 🔴 HIGH · 🟠 MEDIUM · 🟡 LOW.
- Numbered lists for ordered steps (legs in contract order, execution order); `-` bullets for parallel facts; **bold label** at the start of each line. No prose paragraphs.
- One line per bullet. Cite `path:line`, never paste code into chat.
- Chat at a checkpoint: the wave block in 3-D, nothing more. Don't paste the plan back.

---

## Artifacts
- **`fix_plan.md`** — single source of truth: Project Patterns, Fix Inventory (per-fix status), Approach Details, Waves & Lanes, append-only Execution Log. Everything a resuming session needs is here.
- **`audit_progress.md`** — read-only input; only annotated with `✅ FIXED` / `⏭️ DEFERRED` prefixes.
- **`audit_backlog.md` / `audit_traces.md`** — read-only input, by targeted search only: a flow's tier and trace rows, never edited.
- **`reliability_walkthrough.md`** — final summary, created once all fixes complete. Named per skill so the other fix skills' summaries never overwrite it.

> No separate task tracker. Per-fix state = the Fix Inventory **Status** column; next work = the first wave in Waves & Lanes with a `Pending` fix.

---

## Pre-Flight Check
1. **Resume?** If `fix_plan.md` already exists → go to **Resuming** below, not Phase 0.
2. **Fresh start?** Read `audit_progress.md`. If it doesn't exist or has no Findings Log entries, stop:
   > "No audit findings found. Run the reliability-audit skill first, then return here."
3. **Dirty tree?** Before Phase 3 starts, check `git status --porcelain` and ask whether those edits belong in the run; the run itself works in its own worktree — see REF: `reference/fix-runs.md` → Run branch.

---

## The Five Phases

| Phase | Name | Hard stop? |
|---|---|---|
| 0 | Ingest & understand | — |
| 1 | Build `fix_plan.md` | — |
| 2 | Present for review | ⛔ no file touched until explicit approval |
| 3 | Execute a wave → verify → checkpoint → repeat | ⛔ stops after every wave (continuous mode skips the wait; red checks stop it in either mode) |
| 4 | Finalize `reliability_walkthrough.md` | — |

---

## Phase 0 — Ingest & Understand

**0-A. Read audit findings.** Per finding, extract: severity, category, flow + tier, leg, file+lines, systemic flag, any `**Updated:**` blocks. Copy **Project Patterns** verbatim, including the Client line — every fix matches it. For each flow a finding cites, pull its trace section from `audit_traces.md` by grep (`Trace — FLOW-NNN`); its rows are the re-walk checklist for 3-C.

**0-A2. Group findings that are one flaw.** A flaw seen on several legs of the same flow is one fix: the server swallows a conflict (Server) and the client shows success (Return); a payload field renamed on the server (Server) and still read under the old name (Client). Splitting them leaves the wire inconsistent between fixes.

**0-B. Targeted read for planning — not whole files.** Fan out per **Planning wave**: one `fix-planner` per fix group from 0-A2. Per finding, read only what's needed to write a correct approach: the flagged line range + a small surrounding window, the enclosing function signature, and the file's imports. Don't slurp entire files, and don't trust the audit snippet alone (may be stale/clipped). Widen only when the approach genuinely needs whole-module context (e.g. extracting a shared utility across many sites). Note what the fix must preserve (signatures, tests). The authoritative full read happens just-in-time at execution (3-B), on the freshest file, only for fixes that run.

**0-C. Map fix dependencies.** Shared infra (DB singleton, error class, query-client defaults) before its users · schema alignment before logic · transactions before idempotency · server behavior before the client handling that reads it (status code, error shape) · systemic fixes as a group (no partial state). A contract change moves shared type → server → client inside one fix, never across two. These dependencies, plus shared files and flows, become the lanes (see **Lanes and waves**).

**0-D. Draft an approach per fix.** Decide: exact lines per leg, which project-pattern constructs (error class, logger, txn API, query invalidation, error → UI convention), new imports, what could go wrong, and which trace rows the re-walk must re-check. These become **Approach Details** — the thing the user reviews. Also record each fix's complete file set and flow: they decide which fixes share a lane and which lanes share a wave.

---

## Phase 1 — Build `fix_plan.md`

```markdown
# Fix Implementation Plan
> Status: Draft — Awaiting Review · Source: `audit_progress.md` · Updated: [what/why]

## At a Glance
_(every fix, grouped by wave and lane, in execution order — the first thing the reviewer reads)_
**Wave 1**
- **Lane A** — shares the txn helper
  1. **FIX-004** 🚨 P0 — orders now created atomically; a failed line item rolls the whole order back
  2. **FIX-002** 🔴 P0 — Submit shows the conflict inline instead of a success toast
- **Lane B**
  1. **FIX-006** 🟠 P1 — upload retries back off instead of hammering the API
**Wave 2**
- **Lane C** — shares `orderService.ts`
  1. **FIX-001** 🚨 P0 — …

## Project Patterns (from audit)
- Error handling · Logging · Naming · Return conventions · Doc style
- Client: query/mutation retry defaults · invalidation convention · error → UI convention

## Fix Inventory
| ID | Issue(s) | Sev | Flow | Tier | Leg(s) | Title | File(s) | Category | Depends on | Lane | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| FIX-001 | ISSUE-012 | 🚨 | FLOW-003 | P0 | Server | Missing txn on order create | `orderService.ts:88` | DB | FIX-004 | C | Pending |
| FIX-002 | ISSUE-015, ISSUE-016 | 🔴 | FLOW-001 | P0 | Server, Return | 409 swallowed; client shows success | `resource.service.ts:40`, `useSubmit.ts:22` | Exception, Client | FIX-004 | A | Pending |
_(Status: Pending / 🔧 In-flight / ✅ Done / ⚠️ Partial / ⏭️ Deferred)_

## Approach Details
_(one subsection per fix — the review surface)_
### FIX-002 · 🔴 P0 · 409 swallowed; client shows success
> **Change:** Submit on a stale resource shows "Someone else changed this — reload" inline; nothing is saved.
- **Flow:** `FLOW-001` · legs: Server, Return
- **How:**
  1. Server — `resource.service.ts:40-52`: rethrow `ConflictError` instead of returning the stale row
  2. Return — `useSubmit.ts:22`: map 409 to the inline form error; drop the success toast on that path
- **Errors:** `ConflictError`, logged `warn` with `resourceId`, `version`
- **Keeps:** `submit()` signature · validation · happy-path toast
- **Risk:** other `submit()` callers expect a row → 2 callers found, both already catch `AppError`
- **Re-walk:** rows 4–8 · inject 409, double submit
- **Files:** `resource.service.ts` · `useSubmit.ts`
- **Lane:** A · step 2 of 2 · after FIX-004

## Waves & Lanes
_(built per **Lanes and waves**; one line per lane: fixes in order · flows · why grouped or alone)_
### Wave 1
- **Lane A** (2) — FIX-004 → FIX-002 · FLOW-001 · FIX-002 builds on FIX-004's txn helper
- **Lane B** (1) — FIX-006 · FLOW-005
### Wave 2 — after Wave 1
- **Lane C** (2) — FIX-001 → FIX-007 · FLOW-003 · both edit `orderService.ts`

## Deferred / Excluded
_(empty until review)_

## Execution Log
_(append-only)_

## Verification Plan
- Run existing tests per changed file, server and client; run the project's typecheck and lint.
- Re-walk the flow's trace rows end to end; re-inject the failure that produced the finding.
- For a write-path fix, confirm every surface the audit's Return leg listed shows the new state.
```

Plan ends Phase 1 with **Status: Draft — Awaiting Review**.

---

## Phase 2 — Present for Review (Hard Stop)

Present `fix_plan.md`. Your message:
1. **Headline** — finding counts by severity and by tier (how many P0 flows the plan touches), one line.
2. **At a Glance** — paste the plan's numbered list verbatim: one `Change:` line per fix. This is the only part of the plan pasted into chat.
3. **Waves & Lanes** — one line per lane (`Wave 1 · Lane A — FIX-004 → FIX-002 · shares the txn helper`) + one line for any lane that runs alone in its wave + the run branch it will work on.
4. **Point at Approach Details:**
   > "Approach Details says exactly what each fix does — which API, error class, log fields, lines. Read each before I write a line of code. Wrong library, wrong error class, different architectural preference? Catch it now."
5. **Gating questions:** Any to skip? defer? change approach? run serially?
6. **Prompt:** *"Reply 'approved' to begin, or share feedback and I'll revise first."*

**On approval:** set plan header **Status → ✅ Approved**. This is the only transition that unlocks source edits — here or on any future resumed session. Approval covers the waves and lanes too; regrouping later (a deferral, a new fix, a stopped lane) is announced in the next 3-A block.

### Handling Feedback — one operation per item
| User says | Operation |
|---|---|
| "Skip FIX-X, intentional" | → Deferred/Excluded w/ reason |
| "Defer FIX-X till after release" | → Deferred/Excluded w/ reason |
| "Do FIX-X last" | Move it to a later lane or wave in Waves & Lanes; note reason |
| "Use X not Y" | Update Approach Details; mark *(user-revised)* |
| "Error class is `ServiceError` not `AppError`" | Update Project Patterns *(user-corrected)* + every Approach Details referencing the old name |
| "Add a fix for X" | Add to Inventory + At a Glance + Approach Details + Waves & Lanes |

Set Status `Revised — Awaiting Approval`; list changes in Updated; re-present. Repeat until explicit approval. **Silence ≠ approval.**

---

## Phase 3 — Execute, Checkpoint, Repeat

Two modes: **checkpoint mode** (pauses after each wave) and **continuous mode** (auto-proceeds). Default is checkpoint mode. Reply `continuous` at any checkpoint to switch, `checkpoint` to switch back, or `serial` for one fix at a time applied by the orchestrator in the main tree.

### 3-A. Announce the wave (before touching files)
```
**Wave 1** — 2 lanes in parallel · no other files touched
- **Lane A** — `txn.ts` · `resource.service.ts` · `useSubmit.ts`
  1. **FIX-004** 🚨 P0 — orders now created atomically; a failed line item rolls the whole order back
  2. **FIX-002** 🔴 P0 — Submit shows the conflict inline instead of a success toast
- **Lane B** — `upload.client.ts`
  1. **FIX-006** 🟠 P1 — upload retries back off instead of hammering the API
```
Each fix line is its `Change:` line as approved. A regrouped or deviated fix says so on its line.

### 3-B. Apply
Each lane's `fixer` applies its fixes in order per **Parallel Execution**; in `serial` mode the orchestrator applies one fix at a time in the main tree. Per fix, either way: first **re-read the target region fresh** (named lines + enough context to edit safely) so the patch is against current state, not the Phase-0 snapshot — matters most across sessions. If the file drifted from what Approach Details assumed, pause and flag before editing.
Then edit only this fix's files. Must: match Approach Details + Project Patterns exactly · not change public interface unless the fix says so · not add deps without announcing in 3-A. A multi-leg fix edits in contract order — shared type, server, client — and is not checkpointed until every leg is in, so the wire is never left inconsistent.

After editing, **re-walk the flow**: follow the approved Re-walk rows from the trigger through the Return leg against the changed code, and re-inject the failure. If a leg the fix did not touch now breaks (a caller of the changed signature, a surface reading the changed field), stop and flag before the checkpoint.

Then the orchestrator merges every lane and verifies the wave once — see **Running a wave**.

### 3-C. Update artifacts (after every fix in the wave)
1. Append to Execution Log, one entry per fix, in lane order:
```markdown
### ✅ FIX-NNN · [P?] · [title] (ISSUE-NNN) · wave N · lane A
- **Changed:** `path:lines` [leg], one line per leg
- **Kept:** [signature, unrelated logic]
- **Checks:** tests [pass/fail/gap] · typecheck [pass/fail] · lint [pass/fail]
- **Re-walk:** rows [N–M] OK · injected [failure] → [what the user now sees]
- **Deviation:** none / [what + why]
```
2. Set Fix Inventory Status → `✅ Done` (that + Waves & Lanes is the resume pointer).
3. In `audit_progress.md`, prepend `✅ FIXED — ` to the finding title. For deferrals: prepend `⏭️ DEFERRED — `, replace Remediation with a **Deferred Reason**, add the legend once:
```markdown
## Audit Legend
- `✅ FIXED` — resolved · `⏭️ DEFERRED` — acknowledged, out of scope this run
```

### 3-D. Checkpoint (after every wave)
```
**Wave 1 done** — 3/12 fixes · lanes merged · typecheck ✅ · lint ✅ · tests ✅
- **Lane A**
  - ✅ FIX-004 🚨 P0 — orders created atomically; FLOW-001 re-walked
  - ✅ FIX-002 🔴 P0 — conflict now shown inline
- **Lane B**
  - ⚠️ FIX-006 🟠 P1 — partial: client leg in, server backoff left (see log)
**Next — Wave 2:**
- **Lane C**
  1. **FIX-001** 🚨 P0 — [Change: line]
  2. **FIX-007** 🟠 P2 — [Change: line]
Reply `continue` · `pause` · `continuous` · `serial` — or feedback before the next wave.
```
In **checkpoint mode**: stop. Do not proceed until the user responds. In **continuous mode**: auto-proceed to the next wave (loop back to 3-A). A red check stops the run in either mode. The next `Pending` fix is the resume point.

### 3-E. Checkpoint responses
| User says | Action |
|---|---|
| continue / yes | apply next wave → 3-A |
| continuous | switch to continuous mode; auto-proceed to next wave (3-A) |
| serial | one fix at a time from here, applied by the orchestrator in the main tree; announce the next fix |
| revert FIX-X | revert its commit, plus every later fix in its lane that depends on it (name them); Status → Pending; wait |
| pause / stop | write Pause Summary (3-G); Status → ⏸️ Paused; stop |
| skip this one | → Deferred/Excluded; announce new next; wait |
| change approach to X | update Approach Details *(user-revised)*; re-announce (3-A); wait |
| add this fix first | add to Inventory + Approach Details + Waves & Lanes; announce; wait |

### 3-F. Finalize
All fixes done → Status → `✅ Complete`; create `reliability_walkthrough.md`: changes made, tests run, final state, follow-up gaps noticed, deploy files left uncommitted. Then propose the squash commit per REF: `reference/fix-runs.md` → Final commit, and commit only on the user's yes.

### 3-G. Pause Summary
Prepend to `fix_plan.md`:
```markdown
<!-- ════════════════════════════════════════════════════════ -->
## 📋 Implementation Summary — Paused / Complete
Fixes done: N / M · P0 flows fully fixed: a / b

### Applied
| ID | Tier | Title | File(s) | Issue(s) | Deviation? |
### Remaining
| ID | Sev | Tier | Title | Issue(s) | Reason not applied |
### Deferred
| ID | Title | Issue(s) | Reason |
### Follow-up gaps (noticed, not in original audit)
- `file` — [what]

### Resume
New session → say "resume the reliability fixes". Plan Status + Fix Inventory show the state;
work starts at the first `Pending` fix. (Never edit source unless Status = Approved.)
<!-- ════════════════════════════════════════════════════════ -->
```

---

## Parallel Execution

Planning reads and fix lanes fan out to sub-agents; the orchestrator keeps the judgment, the plan, the merge, and the integrated checks. Every dispatch goes out as **one message carrying every sub-agent call**, so they run concurrently.

### The one hard rule
**The orchestrator is the sole writer of `fix_plan.md` and the audit annotations, and the sole runner of installs, merges, main-tree checks, and git outside a lane's worktree.** A lane's `fixer` works only inside its own worktree: it edits the files its fixes name, runs their scoped checks, and makes one commit per fix — nothing else. A fixer that marks its own fix Done has skipped the integrated verification; Done is the orchestrator's call after the merge.

Run branch, worktrees, and the final commit: REF: `reference/fix-runs.md`.

### Planning wave (Phase 0-B)
One `fix-planner` per fix group, up to 5 per message (see **Dispatch**). Never delegate 0-A2 grouping, 0-C dependencies, or the final Approach Details: the drafts are input, the orchestrator writes the plan.

### Lanes and waves
Built in Phase 1, written to **Waves & Lanes**, approved with the plan.

1. **Link** — join two fixes when one depends on the other (0-C), they share a file (shared contract, query-key, barrel, and config files count), or they touch the same flow (a re-walk can't see a concurrent edit).
2. **Lane** — each linked group of up to **4** fixes is one lane, ordered by dependency, then severity. A larger group is cut along its dependency order into consecutive lanes; each later piece goes in a later wave, because it reads the earlier piece's result.
3. **Solo work** — a migration (the orchestrator runs it, never a fixer), a new dependency, or shared infra others read (error class, query-client defaults, DB singleton, middleware) is its own lane, alone in its wave — unless every fix that reads it fits in the same lane.
4. **Wave** — a lane joins the earliest wave after every lane it depends on; up to **5** lanes per wave. Lanes in one wave share no file and no flow by construction.
5. **Order** — waves run in order; within a wave, lanes are listed by their worst severity, then tier.

A lane whose fix stops (red check, `DRIFT`, `UNSURE`) stops there: its later fixes stay `Pending` and move to the next wave, since they build on that fix or share its files.

### Running a wave
1. Announce (3-A). Mark every fix in the wave `🔧 In-flight`. Create one worktree per lane from the run branch tip (REF: `reference/fix-runs.md` → Worktrees).
2. Dispatch one `fixer` per lane, all in one message, each with its lane assignment (see **Dispatch**).
3. On return, per lane: read each fix's commit against its Approach Details (`git -C <wt> show --stat <sha>`). A changed file outside the fix's set → stop and flag. Fixes the lane never reached → `Pending`, regrouped into the next wave. A `DRIFT` / `UNSURE` / `BLOCKED` fix → the orchestrator applies it itself next wave, `serial`; never retry it sideways.
4. **Merge** — cherry-pick each lane's commits into the main tree in Waves & Lanes order. A conflict means two lanes overlapped: abort that lane's merge, flag it, regroup.
5. **Wave verification** — once, on the merged main tree: typecheck + lint per touched package, tests for changed files, and any check that touches a shared DB, Redis, ports, or a dev server. Map each failure to the fix whose commit owns the file.
6. Green → 3-C per fix, one tracking commit for the wave, remove the lane worktrees. Red → that fix is `⚠️ Partial`; fix it, or (checkpoint mode: with the user's yes) revert it and the later fixes in its lane that build on it. Never start a wave on red checks.
7. One checkpoint for the wave (3-D).

### Dispatch
Routine prompts live in project agents: the rules, the steps, and the exact return shape. A dispatch carries **only the assignment** — the parts that change per fix.
- `fix-planner` — Sonnet, read-only; Phase 0 drafts. REF: `.claude/agents/fix-planner.md`
- `fixer` — Sonnet; applies one lane in its own worktree, one commit per fix. REF: `.claude/agents/fixer.md`
- `audit-lookup` — Haiku, read-only; batched consumer and caller searches. REF: `.claude/agents/audit-lookup.md`

Never restate an agent's rules or return shape in the prompt; to change them, edit the agent file. Agent types unavailable on this host → paste the agent file's body above the assignment.

```
Skill: app-reliability-fix
Group: ISSUE-015, ISSUE-016 — `resource.service.ts:40-52`, `useSubmit.ts:22`
Trace rows: FLOW-001 rows 4–8
Patterns: [Project Patterns, verbatim]
```
```
Skill: app-reliability-fix
Lane: A (wave 1) · worktree ../<repo>.worktrees/w1-A · branch lane/app-reliability-fix/w1-A
Patterns: [Project Patterns, verbatim]
Checks: [typecheck / lint / tests for the lane's packages]
Fixes, in order:
1. FIX-004 — [Approach Details subsection, verbatim] · Files: `txn.ts` · `order.service.ts` · Re-walk: FLOW-003 rows 3–6 · inject a failed line item
2. FIX-002 — [Approach Details subsection, verbatim] · Files: `resource.service.ts` · `useSubmit.ts` · Re-walk: FLOW-001 rows 4–8 · inject 409, double submit
```

---

## Resuming
State lives in `fix_plan.md`. Read in this order and stop at the pointer.

1. **`fix_plan.md` first.** Switch to the run branch the header names, and clear leftover worktrees per REF: `reference/fix-runs.md` → Resume. The header **Status** is the gate: `Draft`/`Revised` → re-present for review, **never edit source on an unapproved plan**. `Complete` → offer the walkthrough. Take Project Patterns from the plan, not from a fresh read of the audit.
2. **Approved → Fix Inventory + Waves & Lanes.** Any `🔧 In-flight` fix belongs to a wave that died before verification — its lane worktree holds the state: a fix with a commit there → merge and verify it before anything new; a fix without one → back to `Pending`. Then resume at the first wave with a `Pending` fix via 3-A, regrouping its lanes if fixes moved; skip anything `✅ Done`. The Status column outranks whatever you infer from the source tree.
3. **Execution Log — last 2–3 entries only.** Enough to see what the previous session actually changed and whether a verification step was left hanging. Not the whole log.
4. **`audit_progress.md` on demand only, by targeted search.** Approach Details are the contract; the audit is the source behind them. Pull one finding back when the approach reads ambiguous or blast radius needs confirming:

```bash
grep -n "ISSUE-014" audit_progress.md    # locate the finding
sed -n '210,240p' audit_progress.md      # read only that block
```

Never re-read the findings log end to end on a resume — Phase 0 already distilled it into the plan.
5. **Plan missing** → this is not a resume. Run Pre-Flight.

---

## Rules a Fix Must Never Break
| Rule | Why |
|---|---|
| No source edit on resume unless header Status = Approved | Approval gate must survive a context reset |
| One commit per fix, even inside a lane | A per-fix commit is what keeps a regression isolatable and a revert surgical |
| Lanes hold ≤4 fixes; waves hold ≤5 lanes | A bigger lane stops being reviewable; a bigger wave stops being mergeable |
| No two lanes in a wave share a file or a flow | A merge or re-walk can't isolate a concurrent edit |
| Migrations, new deps, and shared infra run alone in their wave | Their blast radius crosses every lane |
| A fixer works only in its worktree: no plan, no main tree, no git beyond its own commits | A self-marked Done skips the integrated verification |
| No wave starts on red checks | Failures stack and stop being attributable |
| `🔧 In-flight` is not terminal | A dead wave's edits may be on disk; verify or reset before anything new |
| Unlink dependency links before removing a worktree | Removal follows links and deletes the main checkout's real dependencies |
| Final commit: one squash, repo template, no plan ids, no AI attribution, no deploy files | History records the change, not the run that made it |
| No deviation from approved Approach Details without announcing | Silent deviation breaks the review contract |
| No public signature change unless the fix says so | Breaks callers |
| No new dependency without announcing in 3-A | Affects the whole project |
| No rewriting surrounding code outside the fix | Bypasses the safety model |
| No "Done" on a partial fix | Mark ⚠️ Partial; note what remains |
| Never skip the checkpoint (one per wave) | Trivial fixes have caused incidents |
| A stopped fix stops the rest of its lane | Later fixes in a lane build on it or share its files |
| Re-read the target region fresh before editing | Files drift between plan and execution |
| Read the changed file back after editing | A fix with a syntax error is worse than none |
| Re-walk the flow through the Return leg before "Done" | A server fix the client ignores is still a user-facing bug |
| One flaw across legs = one fix, applied in contract order | A half-applied contract change breaks the wire between checkpoints |
| Only prepend `✅ FIXED`/`⏭️ DEFERRED` to `audit_progress.md` | Altering audit data destroys the record |

---

## `fix_plan.md` Mutation Rules
| Section | Rule |
|---|---|
| Status / Updated | Overwrite on every phase transition |
| At a Glance | Overwrite when a fix is added, dropped, or regrouped |
| Project Patterns | Overwrite on user correction; mark *(user-corrected)* |
| Fix Inventory | Status column overwrites; other columns fixed once written |
| Approach Details | Overwrite per subsection on revision; mark *(user-revised)* |
| Waves & Lanes | Overwrite when regrouping; note reason |
| Deferred / Excluded · Execution Log | Append-only; never edit a completed entry |

---

## Project-Level Conventions

### Plans & Artifacts Folder
Place all plan documents and audit artifacts inside a dedicated folder at the project root that is gitignored. The recommended names are `.artifacts/` or `.scratch/` (add to `.gitignore`). Inside it, each run gets its own folder, `reliability/<YYYY-MM-DD>-<scope>/`; a fix run writes into its audit's folder. To resume a run, or to find the audit a fix run reads, use the newest dated folder holding its artifacts; ask when more than one is unfinished. If the folder has a `README.md` index, add the run's line when it starts and set its status when it ends. Delete regenerable dumps (e.g. fallow JSON) once the run ends.

### Sub-Agent Usage
During a fix run, **Parallel Execution** governs — it is more specific than this convention. Generally: for broad exploration tasks (finding files, understanding file patterns, searching code), use a sub-agent with the minimum-cost model available to avoid context rot and preserve budget for the main task. For large repetitive refactors (e.g., renaming a function across 20+ files, updating the same pattern in many modules), delegate to a sub-agent with clear per-file instructions and a checkpoint after every batch. Verify each batch's output before starting the next.