---
name: uiux-audit
description: >
  Use when asked to audit a codebase for UI/UX problems, design inconsistencies, user flow
  breakdowns, or interface clutter. Triggers: "audit my UI", "review my UX", "find design
  inconsistencies", "check my user flows", "audit my frontend", "UX review", "is my interface
  consistent?", "are we using two components for the same thing", "too many clicks". Traces
  every flow (all screens, overlays, states), queued by criticality, and maps which component
  serves each recurring situation: catches component duplication, wrong control for the
  activity, excess interaction effort, dead ends, wrong affordances, and cross-screen drift.
  Maps every intent each role brings to the surface serving it: catches missing views, unserved
  or half-served intents, hidden or undiscoverable features, screens with no clear purpose or
  place, and invisible system status. Artifacts: `uiux_backlog.md`,
  `uiux_traces.md`, `uiux_progress.md`. Audits only — NEVER fixes or guesses paths. Do NOT
  use for profiler runs, formal WCAG conformance, security, SEO, whether the UI shows the right
  outcome for a server response (app-reliability-audit), or type mismatches
  (schema-alignment-audit).
---

# UI/UX Audit Skill

## Core Philosophy
Trace real user flows end-to-end. Bad UI/UX is an accumulation — "Submit" on one screen, "Continue" on the next; a spinner on three flows, nothing on the fourth — compounding into an interface users don't trust. Avoid over-flagging (every spacing nit as HIGH) and surface-only scanning (only the landing page). The worst debt lives in secondary screens, error states, and edge-case flows nobody demos.

**One situation, one pattern.** Most inconsistency is not a bad screen but two good-looking screens that solve the same situation differently — a confirm dialog here, a browser prompt there, nothing on the third; two status badges that disagree on a color. A flow walk sees one screen at a time, so the audit keeps a **Pattern Map** (0-B2) of every recurring situation and the component serving it at each site; every walk checks against it and adds to it.

**What isn't there counts.** A flow walk judges the screens that exist; the costliest gaps are the ones no screen shows — an intent the product invites with no surface (a user can submit but never see what came of it), a feature that exists but nobody finds (reachable only by deep link or a hover menu), a screen that never says what it is for or what happens next. The audit keeps an **Intent Map** (0-C2): every goal each role brings, against the surface that serves it, checked from the user's side rather than the router's.

**Coverage is total; order is by criticality.** Every screen and overlay (dialog, drawer, sheet) is owned by a flow, and every flow is walked through its loading, empty, error, and success states — not just the happy path. The queue runs the flows where friction costs the most first, so a paused audit has already covered the core tasks.

**Scope: the experience, not the data.** This skill judges whether a state exists, is consistent, and is understandable. Whether the state shown is the *right* one for what the server did (success toast after a failed save, stale list after a write) is `app-reliability-audit`; a field whose type or name drifts between server and client is `schema-alignment-audit`. Note those in one line under **Out of scope** in the Final Summary; don't rate them.

Every finding is judged against **The Golden Rules of UI Design**: the rules are the standard, the Audit Dimensions are where you look. The audit runs in **waves**: up to 5 independent flows walked at once by sub-agents, merged by the orchestrator, and **checkpointed once per wave** (see **Delegating to Sub-Agents**). No fixed flow cap — it runs until the flow queue is exhausted or you pause. State lives in the artifact files, so a fresh session continues from where the last left off.

The audit supports two modes: **checkpoint mode** (pauses after each wave, waits for `continue`) and **continuous mode** (auto-proceeds and pipelines waves). Reply `continuous` at any checkpoint to switch, or `checkpoint` to switch back.

## Output Economy
Write for a reader who scans. Artifacts and chat both use dense fragments, not prose; structure carries the meaning.
- Severity emoji leads every finding heading and checkpoint row: 🔴 CRITICAL · 🟠 HIGH · 🟡 MEDIUM · ⚪ LOW. Mark `♿` on accessibility findings.
- `-` bullets with a **bold label** first for parallel facts; numbered lists for ordered steps. One line per bullet.
- Findings: problem → user impact → recommendation in the fewest unambiguous words.
- Trace/log rows: one line per screen transition; never restate context already on the page.
- Chat at a checkpoint: 2–3 lines — done / next / how to continue. Don't paste the artifact back.
- Fill a template field or omit it.

## Read-Only Constraint
Never write code, diffs, or before/after snippets. Every finding ends with a plain-English **Recommendation**. Catch yourself writing markup/styles → stop, delete, describe the problem and desired outcome instead.

## Technology Neutrality
Framework- and library-agnostic. Describe problems and fixes in terms of user-facing behavior and design principles, never a specific UI library, component name, or styling system. Named control types (dialog, tooltip, toast, banner) are generic interaction patterns, not library components. The project's *own* component names may appear as evidence — Pattern Map sites, `Files` rows — since duplication can't be shown without them; Recommendations still describe the behavior and the canonical pattern, not code.

---

## What Counts as a Flow
Starts at an entry point (landing, dashboard link, deep-link), passes through all intermediate screens/modals/conditional states, and **ends at a terminal state** (success, redirect, or error recovery). Auditing a component in isolation is an audit failure.

A walk covers every branch a user can reach in the flow: first visit (empty), loading, success, validation error, server error, and the cancel / back path. A flow walked only on its happy path is half-audited.

---

## Phase 0 — Discover the Real Project (Mandatory)

**Do not open any component until Phase 0 is complete. Do not guess paths.**

### 0-A. Discover the Frontend Structure
1. Read the project root; open every directory (don't assume contents).
2. Locate frontend root(s) — common names: `src/ app/ pages/ views/ frontend/ client/ web/ ui/ components/`. Monorepo → all frontend packages.
3. Understand the page/screen structure and component hierarchy.

> Can't list a directory? Say so. Never fabricate a path.

### 0-B. Identify the Design System (or its absence)
Detect by category — filenames vary by stack, treat as signals:
| Signal | Typically lives in |
|---|---|
| UI library / framework | the dependency manifest |
| Design tokens (color/spacing/type) | theme / token / CSS-variable files, or a utility-CSS config |
| Shared component library | a components/ui directory |
| Global overrides that may conflict | the global stylesheet(s) |
| Brand / style reference | a design-guidelines doc, if any |

Record in **Design System Profile**. No design system → every consistency finding is systemic by default.

### 0-B2. Build the Pattern Map
One repo-wide pass before walking any flow — duplication and mismatches only show across screens.

1. **Component inventory** — the shared library's primitives, plus every app-level component that plays the same role. Search by role, not by one name: dialog / modal / confirm, sheet / drawer, picker, badge / status / pill, table / list, empty state, toast / banner / alert, tabs, stepper. Add raw elements styled to look like a primitive. A clone detector (in JS/TS, the duplication output of `npx fallow`) gives leads, never findings.
2. **Situation catalog** — the recurring situations the app handles, and which pattern serves each, with site counts:

```
| Situation | Pattern(s) in use (sites) | Canonical |
|---|---|---|
| Confirm a destructive action | ConfirmDialog (6) · browser confirm (1) · none (2) | ConfirmDialog |
| Show an entity's status | StatusBadge (4) · colored text (3) | StatusBadge |
| Report a save outcome | toast (5) · inline banner (2) | ? |
| Choose 1 of ≤5 options | radio group (3) · select (4) | radio group |
| Edit a record | dialog form (2) · full page (3) · inline (1) | ? |
| Represent status `submitted` | "Submitted"/blue (4) · "Pending review"/amber (2) | ? |
```
Seed it with the situations every app has (confirm, status, save outcome, error, empty, loading, choose, pick date, edit record, navigate, filter / sort, upload) plus each entity state and format the UI displays (dates, numbers, money, names). **Canonical** = what the design-system doc prescribes, else the shared-library primitive, else `?` — never your taste; the fix skill asks the user to settle `?`.

Record in **Pattern Map** (`uiux_progress.md`). Walks add sites and situations as they find them.

### 0-C. Build the Flow Backlog — Full Coverage
Read the routing/navigation layer by role (route defs, top-level app/layout, pages/screens dir, nav/sidebar/header). Inventory every **surface**: each route screen, and each **overlay** reachable from it — any UI that opens over a page without its own URL: dialogs (a delete confirmation), drawers / sheets (a slide-in filter panel), popovers holding a form, in-page wizards. Routes alone miss them, so grep for the dialog / sheet primitives. Add the shell surfaces every user sees: app loading, global navigation, not-found, route error fallback, session-expired.

Group surfaces into flows — one flow = one user goal, entry to terminal state:

```
FLOW-001 Onboarding     → Landing → Sign Up → Verify → Dashboard
FLOW-002 Auth           → Sign In → Dashboard / Forgot → Reset
FLOW-003 Core Feature   → Dashboard → Entry → [Steps] → Confirmation
```

Every surface must map to at least one flow in the **Coverage Matrix** (`uiux_backlog.md`). A surface no flow reaches is either a dead screen (note it) or an inventory gap (add the flow).

### 0-C1. Find the Flows Nobody Listed
Routes and navigation show the flows someone designed; users also take the ones nobody did. Sweep every lens below, then add each new flow to the queue with **Found by** `lens: <name>`. These are the flows the user most likely missed, so they surface at the Phase 0 checkpoint.

| # | Lens | Where to look | The flow it finds |
|---|---|---|---|
| 1 | **Roles** | permission checks, role guards, role-conditional rendering | the same screen as each role sees it: contributor, reviewer, admin, signed-out |
| 2 | **Entity lifecycle** | status enums, state machines, status-conditional UI | each state's screen: draft, submitted, in review, sent back, rejected, reopened, archived |
| 3 | **Side entrances** | deep links, email / notification links, redirects, query params, share links, auth return URLs | landing mid-flow without the usual context or while signed out |
| 4 | **Interruptions** | draft persistence, unload guards, session-expiry handling, multi-tab state | refresh mid-step, back button, second tab, expired session, resuming a draft |
| 5 | **Firsts and limits** | empty states, quota / limit checks, feature flags, plan or permission gates | first run with nothing yet; the wall hit at a limit, a flag off, a missing permission |
| 6 | **Handoffs** | each terminal state's redirect; links out of toasts, notifications, emails | the join between two flows: where finishing one drops the user |
| 7 | **Orphan actions** | every link, button, menu item, and shortcut that navigates or opens an overlay | an action no flow in the Coverage Matrix owns |
| 8 | **Written intent** | e2e specs, tours, guidance copy, help pages, analytics event names, design docs | steps the product says exist |
| 9 | **Dead ends** | screens and states with no forward or back action | a user with nowhere to go |

Each candidate becomes its own flow or a branch of an existing one — a branch when it shares the goal and the terminal state. Never drop one silently: one that proves unreachable gets a Coverage Matrix row with a note.

### 0-C2. Build the Intent Map
Routes show what was built; intents show what users came to do. List every intent each role brings, then find the surface that serves it — or record that none does.

**Sources** — an intent enters the map only with evidence, and its row cites it:
| Source | The intents it implies |
|---|---|
| **Entities × role** | per entity the role creates or acts on: find it, see it, create, edit, remove / withdraw, track its status, see its history |
| **Lifecycle** | per state the user's entity reaches: learn it changed, understand why (sent back, rejected, flagged, expired), act on it (fix, resubmit, appeal, reopen) |
| **Server capability** | an endpoint or action with no client caller; a field the user entered that no screen shows back |
| **Promises** | notification and email links, tour steps, help and docs, empty-state and onboarding copy: every "you can …" and every link target |
| **Account & self** | sign-in recovery, profile and settings, preferences, leave or delete the account, get help |
| **Scale** | a list that grows without bound → search, filter, sort; acting on many rows → bulk action |

Never add an intent from taste ("users might like export"). No evidence → not on the map.

**Status** per intent:
| Status | Meaning |
|---|---|
| ✅ served | a visible entry point where the need arises, and a path to completion |
| 👁 hidden | served, but the entry is only a deep link, hover, unlabeled icon menu, keyboard shortcut, or tour, or sits 3+ levels from where the need arises |
| 🧩 partial | the user can start but not finish: creates but can't edit, sees the status but not the reason, acts but can't see the result |
| ❌ missing | no surface serves it |
| ❓ intended? | missing or partial, and plausibly a product decision; the user settles it at the 0-E checkpoint |

```
| Role | Intent | Evidence | Served at | Status | Finding |
|---|---|---|---|---|---|
| contributor | see why a contribution was sent back | `sent_back` state + email "see feedback" | `/contributions/:id` note panel | ✅ | |
| contributor | edit a submitted contribution | `PATCH /contributions/:id`, no client caller | — | ❌ | |
| reviewer | find a past decision | decisions list grows per review | list, no search | 🧩 | |
| reviewer | export decisions | — | — | ❓ | |
```
A served intent whose path no queued flow walks becomes a flow (**Found by** `🆕 intent`). ❌ / 🧩 / 👁 rows become findings (dimensions 17 and 19), ❓ rows only once the user calls them gaps.

Record in **Intent Map** (`uiux_progress.md`). Walks add rows when they meet an intent the map lacks.

### 0-C3. Rank by Criticality
Tier = the highest row a flow matches. The queue runs P0 first.

| Tier | The flow... |
|---|---|
| **P0** | is a core task the product exists for; ends in an irreversible or high-stakes action (submit, delete, pay, finalize); or is a first-run path (onboarding, sign-in) where friction loses the user |
| **P1** | is a high-traffic primary journey; or a multi-step form or wizard |
| **P2** | is a secondary screen, settings, or an admin surface with a limited audience |
| **P3** | is rare, informational, or internal |

Within a tier: traffic (per session > daily > rare) → audience (all users > one role > admins) → recoverability of a mistake. Unknown traffic → route registration order. Record a one-line tier reason per flow. Flows discovered mid-audit (e.g., an undocumented modal path) are **inserted** at their tier position, with a Coverage Matrix row.

### 0-D. Calibrate the Baseline
Silently read one full flow, no findings. Ask: consistent? deliberate or ad-hoc? signs of multiple authors? unfinished screens in prod paths? Sets isolated-vs-systemic calibration (systemic ranks higher).

### 0-E. Phase 0 Checkpoint
Stop in both modes — the user knows which discovered flows are real, intended, or out of scope:
```
**Phase 0 done** — 31 flows · P0 6 · P1 11 · P2 9 · P3 5 · screens 42 · overlays 18
**Flows you may have missed** — 9 found by lens:
1. 🆕 FLOW-024 [P0] Reviewer reopens a decided contribution — lifecycle
2. 🆕 FLOW-025 [P1] Open a "sent back" email link while signed out — side entrance
3. 🆕 FLOW-026 [P1] Daily quick take limit reached mid-draft — limits
**Intents not served** — 42 mapped · ❌ 3 · 🧩 2 · 👁 2 · ❓ 2:
1. ❌ contributor edits a submitted contribution — `PATCH` exists, no UI
2. 👁 reviewer reassigns a review — only in the row's hover menu
3. ❓ reviewer exports decisions — gap or intended?
**Dead ends:** `/legacy-report` — no way back to the dashboard
**Unowned:** [surfaces no flow reaches, or none]
Reply **continue**, or drop / merge / add flows and settle the ❓ intents first.
```

---

## Phase 1 — Initialize `uiux_backlog.md`

Create before auditing any file. The flow queue plus the coverage ledger.

```markdown
# UI/UX Audit — Backlog

## Flow Queue
_Sorted by tier, then traffic → audience → recoverability._
| Flow ID | Tier | Status | Flow Path | Tier reason | Found by |
|---------|------|--------|-----------|-------------|----------|
| FLOW-001 | P0 | ⏳ Pending | entry → step → terminal | irreversible submit | nav |
| FLOW-024 | P0 | ⏳ Pending | decided → Reopen → review | irreversible decision undone | 🆕 lens: lifecycle |
| FLOW-031 | P1 | ⏳ Pending | toast "View" → detail | handoff from submit | 🆕 walk FLOW-003 |

Status: ⏳ Pending / 🔍 Current / ✅ Done / ⛔ Dead-end / 🚫 Excluded (reason required)

## Coverage Matrix
| Surface | Kind | Flow ID(s) | Note |
|---|---|---|---|
| `/settings` | screen | FLOW-007 | |
| Delete confirmation | dialog | FLOW-003 | |
| `/legacy-report` | screen | — | unlinked from nav → `ISSUE-012` |

Coverage: screens N/N · overlays N/N
```

**Mutation Rules:**
| Section | Rule |
|---|---|
| Flow status | Move from ⏳ → 🔍 → ✅ (or ⛔ / 🚫). Never delete entries. |
| Discovered flows | Insert as ⏳ Pending at their tier position; IDs stay unique, not sequential. |
| Found by | Set once: `nav` (routes / navigation), `🆕 lens: <name>` (0-C1), `🆕 intent` (0-C2), or `🆕 walk FLOW-NNN` (found mid-walk). |
| Coverage Matrix | Every newly found surface gets a row. `—` only with a note naming an `ISSUE-NNN` or an exclusion reason. |

---

## Phase 1.5 — Initialize `uiux_traces.md`

Per-flow walkthrough with findings inline. One section per flow, using the **Flow Trace Template**.

```markdown
# UI/UX Audit — Flow Traces
```

---

## Phase 1.75 — Initialize `uiux_progress.md`

```markdown
<!-- FINAL SUMMARY prepended here on completion -->

# UI/UX Audit — Progress

## Status
| Field | Value |
|---|---|
| Phase | Phase 0 / Auditing wave N (`FLOW-NNN`, …) / ⏸️ Checkpoint / ✅ Queue exhausted |
| Flows done | X / Y (P0 a/b · P1 a/b · P2 a/b · P3 a/b) |
| Coverage | screens N/N · overlays N/N |
| Intents | N · ✅ n · 👁 n · 🧩 n · ❌ n · ❓ n |
| Findings | N (🔴 CRITICAL N · 🟠 HIGH N · 🟡 MEDIUM N · ⚪ LOW N) |
| Last checkpoint | after wave N |

## Design System Profile
- UI library · Styling approach · Tokens · Shared components · Brand ref

## Pattern Map
| Situation | Pattern(s) in use (sites) | Canonical | Finding |
|---|---|---|---|
Duplicate components: [pairs, e.g. `ConfirmDialog` ≈ `DeleteModal`]

## Intent Map
| Role | Intent | Evidence | Served at | Status | Finding |
|---|---|---|---|---|---|

## Findings Log
_(Append-only. Findings reference Flow IDs linked from uiux_traces.)_
```

### Mutation Rules
| Section | Rule |
|---|---|
| Status | Overwrite on every file read |
| Design System Profile | Fill once; overwrite with `*(revised)*` if corrected |
| Pattern Map | Add situations and site counts as found; Canonical set once, `*(revised)*` if corrected |
| Intent Map | Add intents as found, each with evidence; Status moves as walks confirm it; a ❓ resolves only by the user's call |
| Findings Log | Append only. Add `**Updated:**` line if severity escalated or blast radius changed. |

---

## Phase 2 — Conduct the Audit

**2-A. Select next wave** — build it from the front of the queue in `uiux_backlog.md` per **Flow waves**; never skip a pending higher-tier flow. Mark every flow in the wave `🔍 Current`, then dispatch.

**2-B. Walk the flow** — each sub-agent walks its unit; the steps below are what its walk must cover. Follow every screen/component in the flow from entry to terminal state, through every branch in **What Counts as a Flow** (empty, loading, success, validation error, server error, cancel / back). At each step, append a row to `uiux_traces.md` (file | element / logic | action). While walking, tally what the **States**, **Exits**, **Orientation**, **Intents**, **Patterns**, **Effort**, and **Cost** lines need — which of loading/empty/error/disabled each screen has; every way out of each state; whether each screen says what it is for, where the user is, and what happens on commit; each Intent Map row the flow serves, how its entry point is found, and what the user would want next at each state that nothing offers; each recurring situation met and the pattern used for it (check against the Pattern Map, add new sites); screens, clicks, and fields to the terminal state, and any data the user re-enters; the largest list rendered and what repaints on input. The orchestrator merges what comes back and still writes every row.

**2-C. Write findings** — when a flaw is found, write it to `uiux_progress.md` Findings Log using the Finding Template. Link the finding ID in `uiux_traces.md` Action column. If a new flow or surface is discovered mid-audit, insert it into `uiux_backlog.md` as `⏳ Pending` at its tier position and add its Coverage Matrix row.

**2-D. Checkpoint** — after every flow in the wave reaches its terminal state. See Checkpoints section below.

---

### The Golden Rules of UI Design
The standard the interface is held to. **Every finding cites ≥1 rule it violates** — that citation is how the audit enforces them. Rules 1–8 are the classic set; 9–14 extend it with common usability heuristics.

| # | Principle | Good looks like (illustrative) |
|---|---|---|
| 1 | **Consistency** | Same meaning → same treatment: same icon for a concept, conventional icon choices, uniform terms/labels, recurring controls in the same spot. The token catalog is a start, not the boundary. |
| 2 | **Universal usability** | Novices + experts at once: icon+color for scanning, shortcuts for power users, responsive layout via shared primitives, sensible defaults, legible contrast. |
| 3 | **Informative feedback** | Acknowledge every action — callout/alert/badge, descriptive confirmation ("[noun] [verb]", e.g. "Draft saved"), loading/skeleton states, hover/focus cues. Feedback weight = action weight. |
| 4 | **Closure** | Clear beginning → middle → end; every flow ends with an explicit outcome; confirm completion, don't go silent. |
| 5 | **Prevent errors** | Validate early at the input layer, constrain/format inputs, gate destructive actions behind confirmation, disable/explain unavailable options, always offer a way back. |
| 6 | **Easy reversal** | Prefer reversible affordances; undo where feasible; label the irreversible ("can't be undone") and require deliberate confirmation. |
| 7 | **User in control** | No surprise state changes or hijacked flows; color reinforces named text, never replaces it; user initiates, UI responds. |
| 8 | **Low memory load** | No recall across screens — recognizable icons/labels, consistent placement, visible options over remembered ones, one vocabulary. |
| 9 | **Match the real world** | User's language and real-world conventions; group/order info the way users think; no internal jargon or system-centric labels. |
| 10 | **Aesthetic economy** | Every element earns its place; remove decoration/redundancy/noise; visual weight tracks importance. |
| 11 | **Discoverability & help** | Important actions findable without prior knowledge; what is interactive looks interactive, what isn't doesn't; non-obvious steps carry lightweight in-context guidance. |
| 12 | **Minimal effort** | Shortest reasonable path to the goal; never re-ask what the app already knows; effort scales with stakes — friction only where a mistake is costly. |
| 13 | **Visible status & place** | Users always know where they are (named screen, active nav, path back), what state their work is in (saved, processing, waiting on someone), and what changed since they last looked; long work shows progress; others' actions that affect them reach them. |
| 14 | **Every intent served** | Each goal the product invites has a surface and a path to finish: what users create they can find, see again, and change or withdraw within the product's rules; every state they reach says why and what they can do next. |

#### Microcopy & Progressive Disclosure
- **Short & actionable.** Scannable, not prose — short imperative phrases. Positive framing by default (what it *does*). When a caveat must not be missed, use direct negative framing + informational/warning/destructive styling. Never stack a benefit and a caveat in one multi-clause sentence.
- **Separate caveat from action.** Label states the action only. Nuance goes separately — a compact status note beside the control, or an on-demand disclosure (tooltip, popover, expandable detail, info dialog) via a small info affordance.
- **Lean on visual/contextual cues.** Copy never works alone — let surrounding view and adjacent controls carry meaning so words stay terse. Icons/color/status convey intent at a glance; add words only where a cue alone is ambiguous. Never restate what layout/label/icon already shows.

---

### The Audit Dimensions

**1 Visual consistency** — typography scale · colors from tokens (no stray hard-coded values) · consistent spacing scale · one icon library, consistent sizes · button variants used semantically · consistent radius/elevation.

**2 Flow coherence** — same action → same CTA label everywhere · multi-step shows position + total · consistent back nav · destructive actions gated + cancelable · success state always shown, same pattern · consistent submit trigger, validation before submit, consistent placement · typed input survives refresh, back, and session expiry, or the user is warned before losing it.

**3 Loading & async** — every fetch has a loading indicator · one indicator type app-wide · no empty-then-shift from missing skeleton · no unintentional scroll/pagination mix.

**4 Empty states** — every list/table/feed/widget has one · includes an actionable next step (not just "No results") · consistent visual pattern.

**5 Error states & validation** — inline errors near the field, consistent color/icon · one error voice across forms · page errors include retry (never blank) · errors contained at component level, don't crash the page.

For 3–5, judge whether the state **exists, is consistent, and is understandable**. Whether the right state appears for a given server response is `app-reliability-audit` (see **Scope**).

**6 Responsive & adaptive** — one breakpoint set (no per-component custom) · nav adapts consistently at mobile · no overflow/overlap/disappearing at narrow widths · everything hover reveals on desktop (tooltip, row actions, preview, menu) is reachable on touch, in some form · desktop center-modals become sheets/full-screen on mobile · safe-area insets respected · forms usable with the on-screen keyboard open. Walk every P0/P1 flow at phone width, not only desktop. For the mobile pattern behind a finding, load `mobile-frontend-design` on demand (see **Skill References**).

**7 Information hierarchy & clutter** — one dominant primary action per screen (≤2–3 primary CTAs visible) · progressive disclosure where dense · no redundant labels · icon-only actions have tooltips/accessible labels.

**8 Interaction & feedback** — consistent hover states · visible, consistent focus rings · immediate click feedback · consistent transition/animation timing+easing · toasts in a consistent position + dismiss duration · keyboard reachable in a sensible order · text and essential icons legible against their background.

**9 Microcopy & progressive disclosure** — terse imperative copy, one idea per line · positive default, must-not-miss caveats use negative framing + status styling · caveats separated from the action label · icons/color/context carry meaning, no restated cues · one voice/term per concept.

**10 Render & perceived performance** — typing, scrolling, and toggling stay responsive (no whole-page re-render per keystroke) · long lists virtualized or paginated, not 1000 rows mounted · skeleton matches the final layout so nothing shifts · images and media carry dimensions (no layout jump on load) · transitions animate `transform`/`opacity`, not layout-triggering properties · heavy route-level dependencies code-split so first paint isn't blocked · immediate or optimistic feedback on any action whose response is slow. Judge what the **user perceives**; for the mechanism behind a finding, load `vercel-react-best-practices` on demand (see **Skill References**).

**11 Situation ↔ component fit** — one situation, one pattern: a Pattern Map row with 2+ patterns is **one** systemic finding listing every site, not one per site · the control fits the activity: navigation is a link, an action is a button · choice control matches the option count (2 → toggle / radio, ≤5 → radio / segmented, many → select, many + search → combobox) · a long or multi-step form is not crammed into a small dialog · an error the user must act on is not a vanishing toast · a blocking confirmation is not used for a reversible action (offer undo instead) · the same entity opens the same way everywhere (a dialog from one list, a full page from another) · feedback weight matches the action (a success page for a one-field toggle is too heavy; a silent toast for a submission is too light).

**12 Component duplication** — two components doing one job (two confirm dialogs, two empty states, two status badges) · near-duplicates whose user-visible behavior has diverged (one closes on Esc, one doesn't; one traps focus, one doesn't) · raw elements styled to look like a shared primitive · a one-off variant duplicating an existing one · copy-pasted page sections that render the same block. Rate by what the user experiences: identical behavior duplicated in code is LOW; divergence the user can hit is MEDIUM+. Duplicated *logic* is `app-reliability-audit` §10.

**13 Interaction effort** — count it per flow: screens, clicks, and fields to the terminal state · data the app already has asked for again (no prefill) · confirmation on low-stakes or reversible actions · forced detours (leave the page to create a dependency, lose your place on return) · related controls far apart · no bulk action where users act on many rows · no default on the most common choice · a mode switch per field (open → edit → save → reopen). Rate by extra effort × frequency: one extra step on a P0 per-session flow outranks three on a P3 one.

**14 Cross-surface correlation** — the same entity, state, or term looks and reads the same on every surface that shows it: status label, color, icon; date, number, and money format; entity names and verbs · a change one surface got and its siblings didn't (label renamed on the list but not the detail; a new pattern on 3 of 5 screens — a half-done migration) · related summaries shown in the same form wherever they appear (a count badge and the list it counts). Whether the numbers agree on real data is `app-reliability-audit`; whether they're presented consistently is here.

**15 Dead ends** — every state a flow can reach has a way forward or back: an error with no retry and no way out · an empty, denied, or limit-reached screen with no next step (create the first one, request access, upgrade) · a success or terminal state with no next action · an overlay with no close, Esc, or cancel · a disabled control with no reason shown and no path to enable it · a long-running step with no cancel · a not-found / catch-all route with no link home · browser back that loops or skips past where the user came from. List each state's exits; zero exits, or an exit only through browser back / reload that loses input, is a dead end. Lens 9 (0-C1) finds dead screens; this checks every state inside a walked flow.

**16 Affordances** — every element signals what it does, and only that: looks interactive but isn't (pointer cursor, hover style, underline, link color, a button-like chip or card with no action) · is interactive but looks static (clickable row, card, text, or icon with no cue; actions found only by trying) · looks disabled but acts, or looks enabled but is blocked · signals the wrong outcome (a link-styled control that deletes; a chevron that navigates instead of expanding; a checkbox that saves instantly beside fields that need Save; an input that looks editable but is read-only; a destructive action in neutral or primary styling) · an icon whose conventional meaning differs from its action · direction and motion that promise a different result: an indicator pointing where the content won't go (down → expands in place below, right → goes a level deeper or slides in from the side, up → collapses), an indicator that doesn't flip once open, a panel, sheet, or menu entering from an edge unrelated to its trigger or leaving a different way than it came, a new tab or external site with no outbound cue, a label that asks for more input before acting (a dialog, a picker) styled as if it acts at once. Which element type fits the activity (link vs. button) is 11; how the element reads to the user is here. A clickable non-interactive element is also ♿ (WCAG 4.1.2).

**17 Missing views** — judged against the Intent Map, from the user's side: something the user creates that they can never find, see again, edit, or withdraw · a list that grows without bound with no search, filter, or sort · a lifecycle state the user's entity reaches with no screen that shows it or why (sent back, rejected, flagged, expired) · data the user entered that no screen shows back · a notification, email, tour, or piece of copy promising a view that doesn't exist or lands somewhere generic · a server capability with no client entry · a terminal state with no view of the result (submitted, then nothing to look at). Every finding cites its evidence (the state, endpoint, promise, or stored field); a feature wanted from taste is not a finding. A missing exit *inside* a state is 15; a missing screen is here.

**18 Intent & orientation** — every screen answers, without prior knowledge: what is this for, where am I, what do I do first, what happens if I do it · a heading that names the screen's purpose in the user's terms, not an internal entity name · the current place marked in navigation, and a path to the parent on deep screens · one obvious first step on arrival, first visit included · consequences stated before commit: who will see it, whether it can be changed afterwards, how long it takes, what it uses up (credits, quota, a daily limit) · a system decision the user is subject to (automated screening, a rejection, a blocked action, a limit) says why and what to do about it · a mode or context (role, workspace, draft vs. live, preview, impersonation) visible for as long as it applies.

**19 Feature visibility & status** — every Intent Map row the flow serves has an entry point where the need arises: not only a deep link, hover, keyboard shortcut, long-press, tour, or unlabeled icon menu; not 3+ levels from where it is needed; not behind a label that doesn't hint at it · a capability introduced once (tour, dismissible banner) with no lasting entry · essential information truncated with no way to read it whole · status visible while it matters: saving / saved / unsaved, background work with progress and an outcome the user is told about, waiting on another person (who, since when), what changed since the last visit (new feedback, a status moved) · a change by someone else that affects the user reaches them in-app, not only by email. Whether an element *looks* actionable is 16; whether the user can *find* it at all is here.

Every walk applies 15–19, whatever subset the dispatch names.

**Accessibility affordances** are audited inside 6–8 (icon labels, focus, keyboard order, contrast); target size is not audited. When a finding is one, tag it with the criterion it fails (e.g. WCAG 2.4.7 focus visible) so the fix skill can trace it. Formal conformance testing is out of scope.

---

## Delegating to Sub-Agents

A flow walk is read-only, independent, and has a fixed output shape — the most delegable work here. Fan out the walking; keep the judgment and the pen. Parallelism is the default, not an optimization: every dispatch below goes out as **one message carrying every sub-agent call**, so they run concurrently.

### The one hard rule
**The orchestrator is the sole writer of `uiux_backlog.md`, `uiux_traces.md`, and `uiux_progress.md`.** Sub-agents return structured text and never open an artifact file. Concurrent writers corrupt the ledger, and the ledger is the only thing that makes a paused audit resumable.

### Delegate
| Work | Shape | Agent |
|---|---|---|
| Walk one flow, entry to terminal state | one sub-agent per flow | `uiux-walker` |
| "Every usage of this primitive / variant", "which screens lack an empty state" | one sub-agent, questions batched | `audit-lookup` |
| Inventory the design system — tokens, primitives, variants (0-B) | one sub-agent | `audit-lookup` |
| Locate screens, routes, component roots in an unfamiliar repo (0-A) | one sub-agent | `audit-lookup` |
| Inventory surfaces — routes, then overlays per route (0-C) | one sub-agent | `audit-lookup` |
| Component inventory by role + site counts per situation (0-B2) | one sub-agent, roles batched | `audit-lookup` |
| Sweep the missed-flow lenses (0-C1) | two sub-agents: lenses 1–5, lenses 6–9 | `audit-lookup` |
| Intent evidence (0-C2): entities × roles × lifecycle states · server actions with no client caller · stored user input no screen shows · link targets in notifications, emails, tours, help | one sub-agent, sources batched | `audit-lookup` |

### Never delegate
- **The Design System Profile and the Golden Rules calibration** — the standard every finding is judged against. Derive it yourself, or every rating downstream is taste.
- **Intent Map judgments** — sub-agents list evidence; the orchestrator decides what counts as an intent, its status, and which rows go to the user as ❓.
- **Tiering (0-C3) and Coverage Matrix reconciliation** — sub-agents list surfaces; the orchestrator groups them into flows and assigns tiers.
- **Missed-flow calls** — sub-agents report candidates per lens; the orchestrator decides what is a new flow, what is a branch, and what is unreachable.
- **Pattern Map judgments** — sub-agents report which component serves which situation; the orchestrator decides what counts as the same situation, what is canonical, and which components are duplicates.
- **Severity and the systemic call** — sub-agents report what a screen does; the orchestrator rates it. One flow cannot reveal that the same inconsistency spans six.
- **Checkpoint decisions, artifact writes, the Final Summary.**

### Phase 0 recon wave
Open Phase 0 with one dispatch of every recon row above: locate screens and component roots (0-A), the design-system inventory (0-B), the surface inventory (0-C), the component inventory by role (0-B2, roles batched), the missed-flow sweep (0-C1, two lens batches), and the intent evidence (0-C2). Read 0-D's calibration flow yourself while they run. Build the Design System Profile, the Pattern Map's canonical column, the Intent Map, tiers, and the Coverage Matrix only once every recon agent has returned.

### Flow waves
A **unit** is one flow, or one **cluster**: flows you are comparing *against each other* in a way the Pattern Map does not capture — the same entity opened two ways, a sibling pair mid-migration. A cluster goes to one sub-agent, because the comparison needs both screens in one context; it counts as one unit. The Pattern Map is what keeps clusters rare: each sub-agent reports situation → pattern per site, and the orchestrator compares every report against the one map.

1. **Build** — scan the queue front to back and take up to 5 units, so P0 finishes before P1 starts. A cluster pulls its members forward with it.
2. **Mark** every flow in the wave `🔍 Current` **before** dispatch.
3. **Dispatch** one `uiux-walker` per unit, all in one message, each with its assignment and the Pattern Map as it stands (see **Dispatch**).
4. **Merge** returned traces in **backlog order, not completion order** — artifacts stay deterministic across runs. Add every reported site to the Pattern Map and every reported intent to the Intent Map before judging any finding in the wave. Turn every DISCOVERED item into a new flow (`🆕 walk FLOW-NNN`) or a branch of the walked one.
5. **Verify** (see **Trust, then verify**). Lookups raised while verifying — every usage of a primitive, which screens lack a state — go to one `audit-lookup` per wave, batched.
6. **Write** findings, insert discovered flows, then one checkpoint for the wave.
7. A sub-agent that fails or returns nothing → set that flow back to `⏳ Pending` with the reason. Never strand a flow at `🔍`.

Fewer pending units than a wave, or no sub-agents available → walk in the orchestrator; nothing else changes.

### Pipelining
**Continuous mode only.** Dispatch wave N+1 the moment wave N's sub-agents have all returned, then merge and verify wave N while N+1 runs. Wave N+1 walks against the Pattern Map before wave N's sites were added — harmless, since sub-agents report what is there and the orchestrator does the comparing. Flows discovered or re-tiered while merging wave N join wave N+2 at the earliest. Checkpoint mode does not pipeline: the pause after each wave is the user's review point.

### Dispatch
Routine prompts live in project agents: the rules, the walk, and the exact return shape. A dispatch carries **only the assignment** — the parts that change per unit.
- `uiux-walker` — Sonnet, read-only. REF: `.claude/agents/uiux-walker.md`
- `audit-lookup` — Haiku, read-only; every lookup row above, questions numbered and batched. REF: `.claude/agents/audit-lookup.md`

Never restate an agent's rules or return shape in the prompt; to change them, edit the agent file. Agent types unavailable on this host → paste the agent file's body above the assignment.

```
Unit: FLOW-003 [P0] Delete resource — `/resources/:id` → Delete → confirm dialog → list with toast
Design system: [primitives + tokens · where they live]
Conventions: [button labels · spacing scale · loading / empty / error patterns]
Pattern Map: [situation → canonical, rows this flow is likely to meet]
Intent Map: [role → intent · status, rows this flow should serve]
Dimensions: 2, 3, 5, 11, 13, 15–19
Cluster: none | [other flows + what is being compared]
```
```
Scope: client/src
Questions:
1. Every usage of `ConfirmDialog` and of `window.confirm`
2. Screens rendering a list with no empty state
```

### Trust, then verify
A sub-agent's finding is a claim, not a fact. Before any HIGH enters the Findings Log, open the cited lines and confirm them yourself — the standard failure is a confident report about a component that does not render the way it was described. Demote to a lead when the cited lines do not exist or the component names do not match. MEDIUM and LOW can be taken on report; spot-check them.

---

## Severity Rubric
| Severity | Condition |
|---|---|
| **CRITICAL** | User can't complete a core task; flow broken/misleading → failure, data loss, or irrecoverable confusion. |
| **HIGH** | Significant friction → measurable abandonment or repeated errors on a high-traffic flow. |
| **MEDIUM** | Noticeable inconsistency/clutter degrading trust, not blocking completion. |
| **LOW** | Minor cosmetic deviation, no user impact. |

**Systemic escalation**: same dimension failing in 4+ files → escalate one level; state files + reason. Don't escalate a zero-impact LOW on frequency alone.

**Tier is not severity**: a flow's tier sets audit order; each finding is still rated by this rubric. A LOW on a P0 flow stays LOW.

**Hover parity severity**: an action or piece of information reachable only by hover → HIGH when it blocks a P0/P1 task on a phone, MEDIUM otherwise.

**Dead end severity**: strands the user mid-task on a P0 flow, or the only escape loses their input → CRITICAL; any other dead end on a P0/P1 flow → HIGH; elsewhere → MEDIUM.

**Affordance severity**: a false signal that triggers an unintended irreversible action, or hides the only path forward on a P0/P1 flow → HIGH; users clicking dead elements or missing live ones → MEDIUM; a stray cue (pointer cursor, hover tint) with no other misleading signal → LOW.

**Fit & duplication severity**: the same situation behaving differently in a way that causes errors (a destructive action confirmed in one place, unguarded in another) → HIGH on a P0/P1 flow. A visible inconsistency the user notices but works through → MEDIUM. Duplicate components with identical behavior → LOW. **Effort severity**: extra effort × frequency — a removable step or re-entered field on a P0 per-session flow is HIGH; the same on a P3 flow is LOW.

**Missing view severity**: no way to recover or see again the user's own work on a core task → CRITICAL; an intent the product invites (a promise, a lifecycle state the user reaches, a server action) with no surface on a P0/P1 flow → HIGH; 🧩 partial, or off the P0/P1 path → MEDIUM.

**Visibility & intent severity**: a feature a P0/P1 task needs reachable only through a hidden entry, or a consequence or decision reason missing before an irreversible action → HIGH; a hidden feature elsewhere, status the user must infer, or a screen with no clear purpose or place → MEDIUM; an entry one level deeper than ideal → LOW.

---

## Finding Template
```markdown
### 🟠 HIGH · ISSUE-NNN — <specific title>
`FLOW-NNN` [P0] `entry`→`terminal` · `pages/Screen`, `components/Widget` · Fit · rule #1 Consistency · systemic: no

- **Problem:** screen, element, conflicting behavior. Plain English, no code.
- **User impact:** what the user experiences + how many screens/flows.
- **Recommendation:** behavior + principle, never a library/component. Systemic → the one principle across listed files.
- **Pattern:** situation → canonical vs. found (sites)
- **Intent:** role → intent · evidence · 👁 / 🧩 / ❌
- **A11y:** ♿ WCAG 2.4.7
```
- **Meta line:** flow [tier] + entry → terminal · files · dimension (Visual / Flow / Loading / Empty / Error / Responsive / Hierarchy / Interaction / Microcopy / Render / Fit / Duplication / Effort / Correlation / Dead end / Affordance / Missing view / Intent / Visibility) · golden rule #N · `systemic: yes (FileA, FileB)` or `no`.
- **Pattern** only on Fit / Duplication / Correlation; **Intent** only on Missing view / Visibility; **A11y** only on an accessibility affordance. Omit each otherwise.

---

## Flow Trace Template

```markdown
### 🔍 Trace — FLOW-NNN [P?]: [desc]
| # | File | Element / Logic | Action |
|---|---|---|---|
| 1 | `pages/Login` | form, submit CTA | label, validation, loading |
| 2 | `pages/Login` | server error branch | message placement, retry, input preserved |
| 3 | `components/AuthModal` | modal wrapper | mobile behavior, close affordance |
| 4 | `pages/Dashboard` | post-login redirect | success state, first-load empty state |

**Simulated:** [1–2 lines: the journey, the branches walked, and the UX concern tested.]
**States:** per screen — loading · empty · error · disabled: [present | missing | n/a].
**Exits:** per state — [forward · back · close · retry | ⛔ none → `ISSUE-NNN`].
**Orientation:** per screen — purpose · where-am-I · first step · consequence before commit · status shown: [clear | ⚠️ `ISSUE-NNN`].
**Intents:** [role → intent: ✅ entry at screen | 👁 hidden: how | 🧩 / ❌ `ISSUE-NNN`], one per Intent Map row the flow serves · next intent at the terminal state: [offered | ⚠️ `ISSUE-NNN`].
**Patterns:** [situation → pattern used: ✅ canonical | ⚠️ `ISSUE-NNN`], one per situation met.
**Effort:** [N screens · N clicks · N fields] to terminal · re-entered: [fields | none] · avoidable steps: [which | none].
**Cost:** [N screens · N lists mounted] · heaviest list `n` = [what + source] · repaint trigger: [what re-renders on input] · route-level heavy imports: [none | names].
```

---

## Checkpoints (no fixed budget)
No max-flows cap; checkpoint at natural boundaries so the run is pausable/resumable. Triggers:
```
wave merged (all branches walked) → CHECKPOINT (wave done)
last flow of a tier done       → CHECKPOINT + tier line (P0 done: N findings, worst: ...)
user pause / context long      → CHECKPOINT
flow queue empty               → CHECKPOINT + coverage check + Pattern Map + Intent Map reconciliation + Final Summary
```
The queue is not exhausted while a Coverage Matrix row reads `—` with no issue or exclusion note — add the missing flow first.

**Pattern Map reconciliation** (once, at queue end): every situation with 2+ patterns, every duplicate-component pair, and every entity represented differently across surfaces must have a finding in its row's **Finding** column — one systemic finding per row, listing all sites. Add any that per-flow walks missed.

**Intent Map reconciliation** (once, at queue end): every 👁 / 🧩 / ❌ row, and every ❓ the user called a gap, has a finding in its **Finding** column; every ✅ row's surface was walked by some flow. Intents sharing one cause (no edit for any submitted entity) are one systemic finding.

At every checkpoint: flush all three files; update the Coverage line; mark the wave's flows `✅ Done` (or `⛔ Dead-end`) in backlog; Status → `⏸️ Checkpoint`; emit the checkpoint block. In **checkpoint mode**: stop and wait for user. In **continuous mode**: auto-proceed to the next wave (loop back to 2-A; see **Pipelining**).

**Checkpoint block:**
```
**Checkpoint — wave N done:** `FLOW-NNN`, `FLOW-NNN` [P?] — [Y]/[X] flows · P0 [a]/[b] · coverage [N]%
- **Findings:** [N] · 🔴 [n] · 🟠 [n] · 🟡 [n] · ⚪ [n]
- **Top:** [one line + impact]
- **Intents:** ✅ [n] · 👁 [n] · 🧩 [n] · ❌ [n]
- **🆕 Discovered:** `FLOW-NNN` [P?] [one line], or none
**Next wave:** `FLOW-NNN`, `FLOW-NNN` [P?]
Reply **continue**, or `continuous` to auto-proceed, or resume from `uiux_backlog.md`.
```

---

## Final Summary Block
Prepend to top of `uiux_progress.md` when the queue is exhausted or the user ends at a checkpoint.
```markdown
<!-- ════════════════════════════════════════════════════════ -->
## ⛔ FINAL SUMMARY
Reason: Queue exhausted / User ended
Flows done: Y / X · P0 a/b · P1 a/b · P2 a/b · P3 a/b
Coverage: screens N/N · overlays N/N · unowned: [surfaces or none]
Discovered: N flows the inventory missed (lens N · walks N) · dead ends N
Patterns: N situations · N with conflicting patterns · N duplicate-component pairs · N canonical `?` (need a decision)
Intents: N · ✅ n · 👁 hidden n · 🧩 partial n · ❌ missing n · ❓ intended n

### UX Health: 🔴 Broken / 🟠 High Friction / 🟡 Moderate / 🟢 Polished
_(one paragraph: worst finding + behavior it causes; most pervasive inconsistency; biggest unserved or hidden intent; highest-density dimension; most-violated rule; isolated vs. systemic)_

### Counts  CRITICAL N · HIGH N · MEDIUM N · LOW N · **Total N**

### By dimension  Visual N · Flow N · Loading N · Empty N · Error N · Responsive N · Hierarchy N · Interaction N · Microcopy N · Render N · Fit N · Duplication N · Effort N · Correlation N · Dead end N · Affordance N · Missing view N · Intent N · Visibility N
### By golden rule  #1 N · #2 N · … (top violators)

### Top 5  1–5: `[screen]` — what it is + user experience

### Out of scope  one line each: suspect + owning skill (`app-reliability-audit` / `schema-alignment-audit`)
<!-- ════════════════════════════════════════════════════════ -->
```
Then send:
> **Audit complete — queue exhausted.** [N] findings · [Y]/[X] flows · coverage [N]%. Most urgent: [one line + impact]. Unaudited flows and unowned surfaces in `uiux_backlog.md`.

---

## Resuming
State lives in the artifact files. Read them in this order and stop as soon as you have the pointer — resuming should cost a few hundred lines, not the whole audit.

1. **`uiux_progress.md` first.** The Status block *is* the pointer: phase, flows done X/Y, findings count, last checkpoint. Re-read the Design System Profile, the Pattern Map, the Intent Map, and the Golden Rules while you are here — every severity call rests on that calibration, and it is short.
2. **Current flows?** Any flow at `🔍 Current` belongs to a wave that died mid-flight — its walk was never merged. Reset every one to `⏳ Pending`; the next wave picks them up.
3. **No current flow → `uiux_backlog.md`.** Take the first `⏳ Pending` in queue order; skip `✅ Done`, `⛔ Dead-end`, and `🚫 Excluded`. Nothing pending → check the Coverage Matrix for unowned rows; none left → the queue is exhausted; write the Final Summary.
4. **`uiux_traces.md` on demand only, and only by targeted search.** It is the largest artifact and grows without bound. Never read it whole, and never read it to get oriented — steps 1–3 already did that. Grep the one section you need:

```bash
grep -n "Trace — FLOW-042" .artifacts/uiux_traces.md   # locate the section
sed -n '120,150p' .artifacts/uiux_traces.md              # read only that block
```

Open it when a decision depends on what an earlier flow established: whether this screen was already walked, which primitive the sibling flow used, where the pattern first appeared.
5. **Findings, same rule.** Grep the Findings Log for the `ISSUE-NNN` or the file path in question. Do not re-read the log end to end.

Never re-derive Phase 0. A filled Design System Profile, Pattern Map, and Intent Map are authoritative — re-running discovery burns a context and risks a second, conflicting baseline.

---

## Audit Checklist
```
VISUAL       type scale · tokened colors · spacing scale · one icon set · semantic variants + radius/shadow
FLOW         matching CTA labels · step position · predictable back/cancel · gated+cancelable destructive · consistent success · input survives refresh/back/expiry
LOADING      indicator per fetch · consistent type · no empty-then-shift
EMPTY        every data surface · actionable next step · consistent pattern
ERROR        inline near field · one voice · page-error retry · component-contained
RESPONSIVE   shared breakpoints · nav adapts · hover parity on touch · no overflow/overlap · safe areas · keyboard-open forms · P0/P1 walked at phone width
HIERARCHY    one primary action · ≤2–3 primary CTAs · disclosure where dense · labeled icon-only actions
INTERACTION  hover states · focus rings · click feedback · consistent animation · consistent toasts · keyboard order · legible contrast
MICROCOPY    terse imperative · positive default (negative for must-not-miss + status style) · caveat separated · cues over words · one term/concept
RENDER       responsive input · long lists windowed · no layout shift · sized media · cheap transitions · split heavy routes
FIT          one pattern per situation · link navigates, button acts · choice control fits option count · feedback weight fits action
DUPLICATION  one component per job · no diverged near-duplicates · no raw element posing as a primitive
EFFORT       steps/clicks/fields counted · no re-entry · no needless confirm · bulk where many · sensible defaults
CORRELATION  same entity/state/format everywhere · no half-done migrations · siblings changed together
DEAD END     exits listed per state · errors retry or leave · next step on empty/denied/limit/success · overlays close · disabled explains itself
AFFORDANCE   looks clickable ⇔ is clickable · disabled looks disabled · styling matches outcome · icons mean what they do · direction/motion match where content goes · indicators flip with state
MISSING VIEW what users create they can find, see again, edit, withdraw · every reached state has a view + reason · growing lists searchable · every promise lands · evidence cited
INTENT       purpose · where-am-I · first step per screen · consequences before commit · decisions say why · mode visible
VISIBILITY   entry where the need arises · no hover/deep-link/shortcut/tour-only features · no lossy truncation · saved/processing/waiting/changed-since shown
COVERAGE     every screen + overlay owned by a flow · every branch walked · P0 first · Pattern Map + Intent Map reconciled
GOLDEN RULE  every finding cites ≥1 violated rule (#1–#14)
```

---

## Skill References (load on demand)
Depth this file deliberately does not inline. Invoke one **at the moment you need it** — never at Phase 0. A skill loaded before you know you need it is context spent for nothing.

| Skill | Load when |
|---|---|
| `vercel-react-best-practices` | a finding touches React/Next render cost, memoization, data fetching, or bundle size. It carries the current rules and the React 19 specifics — cite it, don't restate it. |
| `vercel-composition-patterns` | the change is to a component's API — boolean-prop proliferation, compound components, render props, context/provider design. |
| `mobile-frontend-design` | a Responsive finding needs the mobile pattern behind it — component substitution, safe areas, viewport units, touch interaction. |

Precedence: on React and mobile specifics the referenced skill wins; on audit process — severity, tiers, artifacts, checkpoints — this file wins.

---

## Project-Level Conventions

### Plans & Artifacts Folder
Place all plan documents and audit artifacts inside a dedicated folder at the project root that is gitignored. The recommended names are `.artifacts/` or `.scratch/` (add to `.gitignore`). Inside it, each run gets its own folder, `uiux/<YYYY-MM-DD>-<scope>/`; a fix run writes into its audit's folder. To resume a run, or to find the audit a fix run reads, use the newest dated folder holding its artifacts; ask when more than one is unfinished. If the folder has a `README.md` index, add the run's line when it starts and set its status when it ends. Delete regenerable dumps (e.g. fallow JSON) once the run ends.

### Sub-Agent Usage
During an audit, **Delegating to Sub-Agents** governs — it is more specific than this convention. Generally: for broad exploration tasks (finding files, understanding file patterns, searching code), use a sub-agent with the minimum-cost model available to avoid context rot and preserve budget for the main task. For large repetitive refactors (e.g., renaming a function across 20+ files, updating the same pattern in many modules), delegate to a sub-agent with clear per-file instructions and a checkpoint after every batch. Verify each batch's output before starting the next.
