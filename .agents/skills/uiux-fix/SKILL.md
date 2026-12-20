---
name: uiux-fix
description: >
  Use after a UI/UX audit to implement fixes. Triggers: "implement the audit fixes", "fix the
  UI issues found", "apply the UX remediations", "start fixing the design issues", "fix the
  design inconsistencies". Reads findings from uiux_progress.md, builds a plan ordered by
  severity and flow criticality, gets approval, then executes lanes of related fixes in parallel waves, re-walking the
  affected flow after every change.
  Do NOT edit files before plan approval. Do NOT run a new audit — that is the uiux-audit skill's job.
metadata:
  depends_on: uiux-audit
---

# UI/UX Fix Skill

## Core Philosophy
Plan first, get approval, then execute in waves of fix lanes. UI/UX changes have a blast radius across tokens, component variants, breakpoints, theming, and accessibility contracts. The user knows things the audit doesn't — a visual inconsistency may be intentional brand expression, an accessibility deviation may have an approved exception, a proposed component swap may conflict with a design-system migration in progress. Surface that before touching any file.

**Scope: the experience only.** A fix changes how a state looks, reads, or behaves to the hand — never which state the app enters for a server outcome (that is `app-reliability-fix`) or the shape of the data behind it (`schema-alignment-fix`). If a finding turns out to need one of those, say so at review and defer it there.

Runs in **waves of lanes**. A **lane** is up to 4 interdependent fixes one sub-agent applies in order, in its own worktree, one commit per fix. A **wave** is up to 5 lanes that share no file and no re-walked screen, run in parallel, then merged, verified together, and **checkpointed once** (see **Parallel Execution**). Supports **checkpoint mode** (pauses after each wave, waits for `continue`) and **continuous mode** (auto-proceeds). Reply `continuous` / `checkpoint` at any checkpoint to switch, or `serial` for one fix at a time applied by the orchestrator. State lives in `uiux_fix_plan.md`, so a fresh session resumes from the plan alone — without losing the approval gate or re-applying a done fix.

## Output Economy
Write for a reader who scans and must see, at a glance, what each fix will do. Structure carries the meaning; words stay few.
- **Lead every fix with its `Change:` line** — plain English, what the user sees or does differently afterwards. Never the token or selector first.
- Severity emoji + tier in every fix heading and list row: 🔴 CRITICAL · 🟠 HIGH · 🟡 MEDIUM · ⚪ LOW. Mark `♿` on fixes carrying an accessibility criterion and `⚠️ behavior change` on effort fixes.
- Numbered lists for ordered steps (canonical first, then callers; execution order); `-` bullets for parallel facts; **bold label** at the start of each line. No prose paragraphs.
- One line per bullet. Cite `path:line`, never paste code into chat.
- Chat at a checkpoint: the wave block in 3-D, nothing more. Don't paste the plan back.

## Technology Neutrality
Framework- and library-agnostic. Fixes use the *project's own* tokens, shared primitives, variants, and accessibility semantics; describe them in terms of design-system constructs and user-facing behavior, never a specific library's component API, and never a raw value when a token exists. Named patterns (token, variant, focus ring, dialog, role/label) are generic. Accessibility criteria (e.g. WCAG) are a standard, not a library — cite one when the audit provided it.

---

## Artifacts
- **`uiux_fix_plan.md`** — single source of truth: Design System Patterns, Fix Inventory (per-fix status), Approach Details, Waves & Lanes, append-only Execution Log. Everything a resuming session needs is here.
- **`uiux_progress.md`** — read-only input; only annotated with `✅ FIXED` / `⏭️ DEFERRED` prefixes.
- **`uiux_traces.md`** — read-only, by targeted search: a flow's trace rows are the re-walk checklist.
- **`uiux_walkthrough.md`** — final summary, created once all fixes complete. Named per skill so the other fix skills' summaries never overwrite it.

> No separate task tracker. Per-fix state = the Fix Inventory **Status** column; next work = the first wave in Waves & Lanes with a `Pending` fix.

---

## Pre-Flight Check
1. **Resume?** If `uiux_fix_plan.md` already exists → go to **Resuming**, not Phase 0.
2. **Fresh start?** Read `uiux_progress.md`. If it doesn't exist or has no Findings Log entries, stop:
   > "No UI/UX audit findings found. Run the uiux-audit skill first, then return here."
3. **Dirty tree?** Before Phase 3 starts, check `git status --porcelain` and ask whether those edits belong in the run; the run itself works in its own worktree — see REF: `reference/fix-runs.md` → Run branch.

---

## The Five Phases
| Phase | Name | Hard stop? |
|---|---|---|
| 0 | Ingest & understand | — |
| 1 | Build `uiux_fix_plan.md` | — |
| 2 | Present for review | ⛔ no file touched until explicit approval |
| 3 | Execute a wave → verify → checkpoint → repeat | ⛔ stops after every wave (continuous mode skips the wait; red checks stop it in either mode) |
| 4 | Finalize `uiux_walkthrough.md` | — |

---

## Phase 0 — Ingest & Understand

**0-A. Read audit findings.** Per finding, extract: severity, dimension, flow + tier, file(s)/component(s), systemic flag, any `**Updated:**` blocks, and the `A11y` criterion if the audit attached one (e.g. WCAG `1.4.3 AA`) — accessibility findings must never be *silently* deferred. For each cited flow, grep its section in `uiux_traces.md` (`Trace — FLOW-NNN`); its rows are the re-walk checklist for 3-B. Copy **Design System Patterns** and the audit's **Pattern Map** (situation → canonical) verbatim — every fix matches them. Copy the **Intent Map** rows behind any Missing view / Visibility finding verbatim, with their evidence.

**0-B. Targeted read for planning — not whole files.** Fan out per **Planning wave**: one `fix-planner` per finding or systemic group. Per finding, read only what's needed to write a correct approach:
- the flagged region + the tokens/variables/theme values it already uses (use these, never raw values)
- which component variants exist (a fix must not silently break an untested variant)
- accessibility semantics present (roles, labels, semantic elements — altering these is a separate risk surface from visual changes)
- whether a visual-snapshot or component-story test exists (avoid unintended visual regression)
- whether the component is shared across pages (wider blast radius than it looks)

Don't slurp whole files, and don't trust the audit snippet alone. Widen only when the approach needs it. The authoritative fresh read happens at execution (3-B), only for fixes that run.

**0-C. Map dependencies.** Token/variable defs before consumers · shared components before page-level overrides · base type/spacing scale before individual fixes · breakpoint values before layout rules that use them · **accessibility fixes before cosmetic** (never regress accessibility in an aesthetic pass) · systemic findings as a group. These dependencies, plus shared files and re-walked screens, become the lanes (see **Lanes and waves**).

By dimension:
- **Duplication** — make the canonical component cover every case its duplicate handled (add a missing variant first, as its own fix) → migrate callers → delete the duplicate only once a search shows zero uses.
- **Fit** — one fix per situation, moving every site to the canonical pattern; a site whose context truly differs is listed as an exception with a reason, not silently skipped.
- **Correlation** — every surface showing the entity or state changes in the same fix; a half-applied rename is the defect being fixed.
- **Effort** — removing a step, adding prefill, a default, or a bulk action changes the flow itself, not its look. Prefix the Inventory title with `behavior change:`.
- **Dead end** — add the missing exit (retry, back, close, next step, reason on a disabled control) using the pattern the same situation already uses elsewhere. A new exit is a `behavior change:`.
- **Affordance** — match the signal to the behavior. Restyling is the default; making a static-looking element act, or removing an action users can trigger today, is a `behavior change:` and needs its own approval line. A clickable non-interactive element also gets the right role and keyboard access.
- **Missing view** — a new screen, panel, or action is a feature, not a polish: each is a `behavior change:` with its own approval line, built from the surfaces that already show the same entity. A row the audit left `❓ intended?` is not fixed until the user calls it a gap.
- **Visibility** — surface the existing entry where the need arises (a labeled action, a nav item, a lasting link after a tour); keep the old entry unless the user agrees to drop it. Adding status (saved, processing, waiting on) reuses the pattern the Pattern Map names for it.
- **Intent** — copy and orientation fixes (purpose heading, active nav, consequence before commit, reason on a decision) follow DESIGN.md microcopy; a reason the server doesn't send yet is out of scope for this run and goes back as a finding for `app-reliability-audit`.

**0-D. Draft an approach per fix.** Decide: exact lines/selectors/props/attributes, which design-system construct (exact token, variant, accessibility pattern, breakpoint var), any new token/import, the accessibility criterion satisfied if applicable, what could go wrong. A Responsive fix draws its pattern from `mobile-frontend-design` (load it now, not earlier) and names the widths the re-walk checks. → **Approach Details**, the review surface. Also record each fix's complete file set and the screens its re-walk covers: they decide which fixes share a lane and which lanes share a wave.

---

## Phase 1 — Build `uiux_fix_plan.md`

```markdown
# UI/UX Fix Implementation Plan
> Status: Draft — Awaiting Review · Source: `uiux_progress.md` · Updated: [what/why]

## At a Glance
_(every fix, grouped by wave and lane, in execution order — the first thing the reviewer reads)_
**Wave 1**
- **Lane A** — alone: spacing token change, every screen re-renders
  1. **FIX-002** 🟡 P1 — list rows breathe on the shared spacing scale
**Wave 2**
- **Lane B** — shares `Button.tsx`
  1. **FIX-001** 🟠 P0 ♿ — every button and input shows a visible focus ring
  2. **FIX-004** 🟡 P1 — delete everywhere asks through the same confirm dialog
- **Lane C**
  1. **FIX-007** 🟡 P0 ⚠️ behavior change — checkout prefills the saved address

## Design System Patterns (from audit)
- Design system / component lib · Color tokens · Spacing scale · Type scale · Breakpoints · Icon set · Theming approach · Accessibility target
- Canonical patterns: [situation → component, from the audit's Pattern Map; `?` until the user decides]
- Intents in scope: [role → intent · evidence · status, from the audit's Intent Map; `❓` until the user calls it a gap]

## Fix Inventory
| ID | Issue(s) | Sev | Flow(s) | Tier | Title | File(s)/Component(s) | Dimension | A11y | Depends on | Lane | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| FIX-001 | ISSUE-001 | 🟠 | FLOW-001, FLOW-004 | P0 | Missing focus indicator | `Button`, `Input` | Interaction | WCAG 2.4.7 | FIX-002 | B | Pending |
_(Status: Pending / 🔧 In-flight / ✅ Done / ⚠️ Partial / ⏭️ Deferred. Tier = highest tier among the flows the fix touches.)_

## Approach Details
_(one subsection per fix — the review surface)_
### FIX-001 · 🟠 P0 ♿ · Missing focus indicator
> **Change:** tabbing through any form shows a clear ring on the focused button or input.
- **Flows:** `FLOW-001`, `FLOW-004` — every flow rendering the changed element
- **A11y:** WCAG 2.4.7 AA
- **How:**
  1. `Button` — focus-visible state uses the `focus-ring` token
  2. `Input` — same token; drop the `outline: none` override
- **Keeps:** hover/pressed look · props · validation
- **Risk:** dark theme contrast → ring token already has a dark value
- **Re-walk:** FLOW-001 rows 1–3 · error branch · phone width · keyboard only
- **Files:** `Button.tsx` · `Input.tsx`
- **Lane:** B · step 1 of 2 · FIX-004 follows on `Button.tsx`

## Waves & Lanes
_(built per **Lanes and waves**; token/shared-primitive lanes → accessibility → the rest by severity, then tier → cosmetic; one line per lane: fixes in order · screens · why grouped or alone)_
### Wave 1
- **Lane A** (1) — FIX-002 · every screen · alone: spacing token change re-renders every screen
### Wave 2 — after Wave 1
- **Lane B** (2) — FIX-001 → FIX-004 · FLOW-001, FLOW-004 · both edit `Button.tsx`
- **Lane C** (1) — FIX-007 · FLOW-009 checkout

## Deferred / Excluded
_(empty until review)_

## Execution Log
_(append-only)_

## Verification Plan
- Re-walk each affected flow's trace rows through every branch the audit walked (empty · loading · success · error · cancel).
- Systemic fix → spot-check every file the finding listed, not only the first.
- Visual check at all relevant breakpoints per fix.
- Keyboard + assistive-tech pass for every accessibility fix.
- Tokens resolve correctly across themes (e.g. light/dark).
- Run snapshot tests where present; confirm diffs are intentional.
```

Plan ends Phase 1 with **Status: Draft — Awaiting Review**.

---

## Phase 2 — Present for Review (Hard Stop)

Present `uiux_fix_plan.md`. Your message:
1. **Headline** — counts by severity, how many touch P0 flows, and how many carry an accessibility criterion, one line.
2. **At a Glance** — paste the plan's numbered list verbatim: one `Change:` line per fix. This is the only part of the plan pasted into chat.
3. **Waves & Lanes** — one line per lane + one line for any lane that runs alone in its wave (esp. why token-level lands before component-level) + the run branch it will work on.
4. **Point at Approach Details:**
   > "Approach Details says exactly what each fix does — which token, which accessibility pattern, which element/rule, which lines. Read each before I write a line of code. Wrong token name, an accessibility pattern your team prefers, or an exception already approved for this element? Catch it now."
5. **Gating questions:** Any to skip? defer? change approach? run serially? Plus two that only the user can answer, as numbered lists so each gets its own reply:
   - every situation whose canonical is `?` — propose one pattern with a one-line reason and ask; never pick by taste
   - every `⚠️ behavior change` (effort fixes) — listed separately, since they change what the user does, not how it looks
6. **Prompt:** *"Reply 'approved' to begin, or share feedback and I'll revise first."*

**On approval:** set plan header **Status → ✅ Approved**. Only this transition unlocks source edits — here or on any future resumed session. Approval covers the waves and lanes too; regrouping later (a deferral, a new fix, a stopped lane) is announced in the next 3-A block.

### Handling Feedback — one operation per item
| User says | Operation |
|---|---|
| "Skip FIX-X, intentional" | → Deferred/Excluded w/ reason |
| "Defer FIX-X till after the DS migration" | → Deferred/Excluded w/ reason |
| "Do FIX-X before FIX-Y" | Move it earlier in its lane, or to an earlier wave, in Waves & Lanes; note reason |
| "Use approach X not Y — our base styles override Y" | Update Approach Details; mark *(user-revised)* |
| "The token is `focus-ring` not `color-focus-ring`" | Update Design System Patterns *(user-corrected)* + every Approach Details using the old name |
| "FIX-X also needs to work on the brand background" | Add the extra contrast check to Approach Details; mark *(user-revised)* |
| "Add a fix for X" | Add to Inventory + At a Glance + Approach Details + Waves & Lanes |

Set Status `Revised — Awaiting Approval`; list changes in Updated; re-present. Repeat until explicit approval. **Silence ≠ approval.**

---

## Phase 3 — Execute, Checkpoint, Repeat

Two modes: **checkpoint mode** (pauses after each wave) and **continuous mode** (auto-proceeds). Default is checkpoint mode. Reply `continuous` at any checkpoint to switch, `checkpoint` to switch back, or `serial` for one fix at a time applied by the orchestrator in the main tree.

### 3-A. Announce the wave (before touching files)
```
**Wave 2** — 2 lanes in parallel · no other files touched
- **Lane B** — `Button.tsx` · `Input.tsx` · `ConfirmDialog.tsx`
  1. **FIX-001** 🟠 P0 ♿ WCAG 2.4.7 — every button and input shows a visible focus ring
  2. **FIX-004** 🟡 P1 — delete everywhere asks through the same confirm dialog
- **Lane C** — `CheckoutForm.tsx`
  1. **FIX-007** 🟡 P0 ⚠️ behavior change — checkout prefills the saved address
```
Each fix line is its `Change:` line as approved. A regrouped or deviated fix says so on its line.

### 3-B. Apply
Each lane's `fixer` applies its fixes in order per **Parallel Execution**; in `serial` mode the orchestrator applies one fix at a time in the main tree. Per fix, either way: first **re-read the target region fresh** so the patch is against current state, not the Phase-0 snapshot — matters most across sessions. If the file drifted from what Approach Details assumed, pause and flag before editing.
Then edit only this fix's files. Must: match Approach Details exactly · use only project tokens/variants/accessibility semantics — never a raw color/size/spacing value when a token exists · not change appearance of unnamed elements · not alter accessibility semantics beyond what the fix specifies · not add deps without announcing in 3-A.
After editing, read the file back: no syntax error · the referenced token/role/element actually exists · no unintended adjacent line changed. Then **re-walk** the approved Re-walk rows against the changed code, every branch listed — a fix that looks right on the happy path and breaks the error state is not done.

Then the orchestrator merges every lane and verifies the wave once — see **Running a wave**.

### 3-C. Update artifacts (after every fix in the wave)
1. Append to Execution Log, one entry per fix, in lane order:
```markdown
### ✅ FIX-NNN · [P?] · [title] (ISSUE-NNN) · wave N · lane B
- **Changed:** `path` — [elements/tokens/attributes]
- **A11y:** [criterion satisfied] / —
- **Kept:** [appearance, props, unrelated logic]
- **Checks:** snapshots [updated/pass/gap] · typecheck [pass/fail] · lint [pass/fail]
- **Re-walk:** [flows + branches re-checked] OK / [what broke]
- **Deviation:** none / [what + why]
```
2. Set Fix Inventory Status → `✅ Done` (that + Waves & Lanes is the resume pointer).
3. In `uiux_progress.md`, prepend `✅ FIXED — ` to the finding title. For deferrals: prepend `⏭️ DEFERRED — `, replace Recommendation with a **Deferred Reason**, add the legend once:
```markdown
## Audit Legend
- `✅ FIXED` — resolved · `⏭️ DEFERRED` — acknowledged, out of scope this run
```

### 3-D. Checkpoint (after every wave)
```
**Wave 2 done** — 4/11 fixes · lanes merged · typecheck ✅ · lint ✅ · snapshots ✅ (2 updated, intentional)
- **Lane B**
  - ✅ FIX-001 🟠 P0 ♿ — focus ring on buttons and inputs; FLOW-001, FLOW-004 re-walked
  - ✅ FIX-004 🟡 P1 — one confirm dialog for every delete
- **Lane C**
  - ✅ FIX-007 🟡 P0 ⚠️ — checkout prefills the saved address
**Next — Wave 3:**
- **Lane D**
  1. **FIX-005** 🟡 P2 — [Change: line]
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
All fixes done → Status → `✅ Complete`; create `uiux_walkthrough.md`: changes made, accessibility criteria resolved, visual/accessibility tests run, follow-up gaps, final state. Then propose the squash commit per REF: `reference/fix-runs.md` → Final commit, and commit only on the user's yes.

### 3-G. Pause Summary
Prepend to `uiux_fix_plan.md`:
```markdown
<!-- ════════════════════════════════════════════════════════ -->
## 📋 UI/UX Implementation Summary — Paused / Complete
Fixes done: N / M · P0 flows fully fixed: a / b · Accessibility findings resolved: N / M

### Applied
| ID | Tier | Title | File(s) | a11y | Issue(s) | Deviation? |
### Remaining
| ID | Sev | Tier | Title | Issue(s) | Reason not applied |
### Deferred
| ID | Title | Issue(s) | Reason |
### Follow-up gaps (noticed, not in original audit)
- `file` — [what + related accessibility criterion if any]

### Resume
New session → say "resume the UI/UX fixes". Plan Status + Fix Inventory show the state;
work starts at the first `Pending` fix. (Never edit source unless Status = Approved.)
<!-- ════════════════════════════════════════════════════════ -->
```

---

## Parallel Execution

Planning reads and fix lanes fan out to sub-agents; the orchestrator keeps the judgment, the plan, the merge, and the integrated checks. Every dispatch goes out as **one message carrying every sub-agent call**, so they run concurrently.

### The one hard rule
**The orchestrator is the sole writer of `uiux_fix_plan.md` and the audit annotations, and the sole runner of installs, snapshot updates, merges, main-tree checks, and git outside a lane's worktree.** A lane's `fixer` works only inside its own worktree: it edits the files its fixes name, runs their scoped checks, and makes one commit per fix — nothing else. A fixer that marks its own fix Done has skipped the integrated verification; Done is the orchestrator's call after the merge.

Run branch, worktrees, and the final commit: REF: `reference/fix-runs.md`.

### Planning wave (Phase 0-B)
One `fix-planner` per finding or systemic group, up to 5 per message (see **Dispatch**). Never delegate dependency mapping (0-C), canonical choices, or the final Approach Details: the drafts are input, the orchestrator writes the plan.

### Lanes and waves
Built in Phase 1, written to **Waves & Lanes**, approved with the plan.

1. **Link** — join two fixes when one depends on the other (0-C), they share a file (token, theme, global-style, and breakpoint files count), or their re-walks cover the same screen (a re-walk can't see a concurrent edit).
2. **Lane** — each linked group of up to **4** fixes is one lane, ordered by dependency, then accessibility before cosmetic, then severity. A larger group is cut along its dependency order into consecutive lanes; each later piece goes in a later wave, because it reads the earlier piece's result.
3. **Solo work** — a token / theme / breakpoint definition, a shared-primitive change, a new dependency, or deleting a duplicate component (the zero-use search must see every migrated caller) is its own lane, alone in its wave — unless every fix that reads it fits in the same lane.
4. **Wave** — a lane joins the earliest wave after every lane it depends on; up to **5** lanes per wave. Lanes in one wave share no file and no re-walked screen by construction.
5. **Order** — waves run in order; within a wave, lanes are listed by their worst severity, then tier.

A lane whose fix stops (red check, `DRIFT`, `UNSURE`) stops there: its later fixes stay `Pending` and move to the next wave, since they build on that fix or share its files.

### Running a wave
1. Announce (3-A). Mark every fix in the wave `🔧 In-flight`. Create one worktree per lane from the run branch tip (REF: `reference/fix-runs.md` → Worktrees).
2. Dispatch one `fixer` per lane, all in one message, each with its lane assignment (see **Dispatch**).
3. On return, per lane: read each fix's commit against its Approach Details (`git -C <wt> show --stat <sha>`). A changed file outside the fix's set, or a raw value where a token exists → stop and flag. Fixes the lane never reached → `Pending`, regrouped into the next wave. A `DRIFT` / `UNSURE` / `BLOCKED` fix → the orchestrator applies it itself next wave, `serial`; never retry it sideways.
4. **Merge** — cherry-pick each lane's commits into the main tree in Waves & Lanes order. A conflict means two lanes overlapped: abort that lane's merge, flag it, regroup.
5. **Wave verification** — once, on the merged main tree: typecheck + lint per touched package, snapshot updates and component tests for changed files, then the keyboard pass for every `♿` fix. Map each failure to the fix whose commit owns the file.
6. Green → 3-C per fix, one tracking commit for the wave, remove the lane worktrees. Red → that fix is `⚠️ Partial`; fix it, or (checkpoint mode: with the user's yes) revert it and the later fixes in its lane that build on it. Never start a wave on red checks.
7. One checkpoint for the wave (3-D).

### Dispatch
Routine prompts live in project agents: the rules, the steps, and the exact return shape. A dispatch carries **only the assignment** — the parts that change per fix.
- `fix-planner` — Sonnet, read-only; Phase 0 drafts. REF: `.claude/agents/fix-planner.md`
- `fixer` — Sonnet; applies one lane in its own worktree, one commit per fix. REF: `.claude/agents/fixer.md`
- `audit-lookup` — Haiku, read-only; batched consumer and caller searches. REF: `.claude/agents/audit-lookup.md`

Never restate an agent's rules or return shape in the prompt; to change them, edit the agent file. Agent types unavailable on this host → paste the agent file's body above the assignment.

```
Skill: uiux-fix
Group: ISSUE-001 — `Button.tsx:12-30`, `Input.tsx:8-22`
Trace rows: FLOW-001 rows 1–3 · FLOW-004 rows 2–5
Patterns: [Design System Patterns + the Pattern Map and Intent Map rows it touches, verbatim]
```
```
Skill: uiux-fix
Lane: B (wave 2) · worktree ../<repo>.worktrees/w2-B · branch lane/uiux-fix/w2-B
Patterns: [Design System Patterns, verbatim]
Checks: [typecheck / lint / component tests for the lane's packages]
Fixes, in order:
1. FIX-001 — [Approach Details subsection, verbatim] · Files: `Button.tsx` · `Input.tsx` · Re-walk: FLOW-001 rows 1–3 · error branch · phone width · keyboard only
2. FIX-004 — [Approach Details subsection, verbatim] · Files: `Button.tsx` · `ConfirmDialog.tsx` · Re-walk: FLOW-004 rows 2–5 · cancel branch
```

---

## Resuming
State lives in `uiux_fix_plan.md`. Read in this order and stop at the pointer.

1. **`uiux_fix_plan.md` first.** Switch to the run branch the header names, and clear leftover worktrees per REF: `reference/fix-runs.md` → Resume. The header **Status** is the gate: `Draft`/`Revised` → re-present for review, **never edit source on an unapproved plan**. `Complete` → offer the walkthrough. Take Design System Patterns from the plan, not from a fresh read of the audit.
2. **Approved → Fix Inventory + Waves & Lanes.** Any `🔧 In-flight` fix belongs to a wave that died before verification — its lane worktree holds the state: a fix with a commit there → merge and verify it before anything new; a fix without one → back to `Pending`. Then resume at the first wave with a `Pending` fix via 3-A, regrouping its lanes if fixes moved; skip anything `✅ Done`. The Status column outranks whatever you infer from the source tree.
3. **Execution Log — last 2–3 entries only.** Enough to see what the previous session changed and whether a verification step was left hanging.
4. **`uiux_progress.md` on demand only, by targeted search.** Approach Details are the contract; the audit is the source behind them. Pull one finding back when the approach reads ambiguous:

```bash
grep -n "ISSUE-014" uiux_progress.md      # locate the finding
sed -n '210,240p' uiux_progress.md        # read only that block
```

Never re-read the audit end to end on a resume — Phase 0 already distilled it into the plan.
5. **Plan missing** → this is not a resume. Run Pre-Flight.

---

## Rules a Fix Must Never Break
| Rule | Why |
|---|---|
| No source edit on resume unless header Status = Approved | Approval gate must survive a context reset |
| One commit per fix, even inside a lane | Mixing makes visual regressions and accessibility failures untraceable |
| Lanes hold ≤4 fixes; waves hold ≤5 lanes | A bigger lane stops being reviewable; a bigger wave stops being mergeable |
| No two lanes in a wave share a file or a re-walked screen | A merge or re-walk can't isolate a concurrent edit |
| Token / theme / breakpoint / shared-primitive changes run alone in their wave | They re-render every screen at once |
| A fixer works only in its worktree: no plan, no main tree, no git beyond its own commits | A self-marked Done skips the integrated verification |
| No wave starts on red checks | Failures stack and stop being attributable |
| `🔧 In-flight` is not terminal | A dead wave's edits may be on disk; verify or reset before anything new |
| Unlink dependency links before removing a worktree | Removal follows links and deletes the main checkout's real dependencies |
| Final commit: one squash, repo template, no plan ids, no AI attribution, no deploy files | History records the change, not the run that made it |
| No deviation from approved Approach Details without announcing | Silent deviation breaks the review contract |
| No raw color/size/spacing value when a token exists | Hard-coded values break on theme switch or the next DS update |
| No accessibility semantics altered beyond the fix's scope | Roles/labels/semantic elements have a wider blast radius than they look |
| No visual change to elements not named in the fix | Unplanned tweaks bypass the safety model |
| No new dependency without announcing in 3-A | Affects the whole project |
| No "Done" on a partial fix | Mark ⚠️ Partial; note what remains |
| Never skip the checkpoint (one per wave) | Trivial-looking style fixes have caused regressions |
| A stopped fix stops the rest of its lane | Later fixes in a lane build on it or share its files |
| Record the accessibility criterion where the audit provided one | Traceability for compliance reporting |
| Never regress accessibility with a later cosmetic fix | Accessibility must monotonically improve — cosmetic fixes must not override focus styles, contrast, or semantics restored earlier |
| Re-read the target region fresh before editing | Files drift between plan and execution |
| Read the changed file back after editing | Verify no syntax error, no stray adjacent change, referenced token exists |
| Re-walk every affected flow and branch before "Done" | A shared element fixed on one screen can break on another |
| Delete a duplicate component only after a search shows zero uses | A leftover caller breaks the build or silently keeps the old behavior |
| No canonical pattern chosen without the user | Picking one of two live patterns is a product decision, not a code one |
| Only prepend `✅ FIXED`/`⏭️ DEFERRED` to `uiux_progress.md` | Altering audit data destroys the record |

---

## `uiux_fix_plan.md` Mutation Rules
| Section | Rule |
|---|---|
| Status / Updated | Overwrite on every phase transition |
| At a Glance | Overwrite when a fix is added, dropped, or regrouped |
| Design System Patterns | Overwrite on user correction; mark *(user-corrected)* |
| Fix Inventory | Status column overwrites; other columns fixed once written |
| Approach Details | Overwrite per subsection on revision; mark *(user-revised)* |
| Waves & Lanes | Overwrite when regrouping; note reason |
| Deferred / Excluded · Execution Log | Append-only; never edit a completed entry |

---

## Skill References (load on demand)
Depth this file deliberately does not inline. Invoke one **at the moment you need it** — drafting Approach Details, or applying the fix in 3-B — never up front. A skill loaded before you know you need it is context spent for nothing.

| Skill | Load when |
|---|---|
| `vercel-react-best-practices` | the fix touches React/Next render cost, memoization, data fetching, or bundle size. It carries the current rules and the React 19 specifics — cite it, don't restate it. |
| `vercel-composition-patterns` | the change is to a component's API — boolean-prop proliferation, compound components, render props, context/provider design. |
| `mobile-frontend-design` | the fix is a Responsive change — component substitution, safe areas, viewport units, touch interaction. |

Precedence: on React and mobile specifics the referenced skill wins; on fix process — the approval gate, one-fix-at-a-time, checkpoints, artifact rules — this file wins.

---

## Project-Level Conventions

### Plans & Artifacts Folder
Place all plan documents and audit artifacts inside a dedicated folder at the project root that is gitignored. The recommended names are `.artifacts/` or `.scratch/` (add to `.gitignore`). Inside it, each run gets its own folder, `uiux/<YYYY-MM-DD>-<scope>/`; a fix run writes into its audit's folder. To resume a run, or to find the audit a fix run reads, use the newest dated folder holding its artifacts; ask when more than one is unfinished. If the folder has a `README.md` index, add the run's line when it starts and set its status when it ends. Delete regenerable dumps (e.g. fallow JSON) once the run ends.

### Sub-Agent Usage
During a fix run, **Parallel Execution** governs — it is more specific than this convention. Generally: for broad exploration tasks (finding files, understanding file patterns, searching code), use a sub-agent with the minimum-cost model available to avoid context rot and preserve budget for the main task. For large repetitive refactors (e.g., renaming a function across 20+ files, updating the same pattern in many modules), delegate to a sub-agent with clear per-file instructions and a checkpoint after every batch. Verify each batch's output before starting the next.