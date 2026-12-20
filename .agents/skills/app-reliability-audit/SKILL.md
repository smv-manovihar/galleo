---
name: app-reliability-audit
description: >
  Use when asked to audit a codebase for reliability, resilience, or production-readiness issues.
  Traces every flow full-stack and both ways (UI event → client hook → API → service → store →
  response → cache → render), covering the whole app, queued by criticality. Triggers: "audit my
  codebase", "find reliability issues", "review for production", "trace user flows end to end",
  "check for race conditions / timeouts / N+1 queries", "SRE review", "find vulnerabilities", "why
  does the UI show stale data". Also covers performance ("why is this slow", "check algorithmic
  complexity", "why does this re-render") and dead code ("find unused exports", "do we have
  circular dependencies"). Outputs `audit_backlog.md`, `audit_traces.md`, `audit_progress.md`.
  Covers code-level security (authz, IDOR, injection, secrets, sessions), observability and data
  lifecycle too: "security review", "check for IDOR / XSS / injection", "would we notice if this
  failed". NEVER executes code changes. Do NOT use for active pen-testing, dependency / CVE scanning, type-checking,
  profiler / benchmark runs, or visual / copy UX review (that is uiux-audit).
---

# App Reliability & Resilience Audit Skill

## Core Philosophy
Trace real flows full-stack, end to end: from the gesture that starts them, through the client and the server, to the storage boundary, and back to what the user sees. Production failures are cascades of small gaps — a missing timeout, a swallowed exception, a schema mismatch, a mutation that never invalidates the cache — not single catastrophic bugs. A backend-only trace misses half of them: the server returns a clean 409 and the client shows a success toast. Avoid alarm fatigue (flagging every TODO as HIGH) and false confidence (stopping at the controller layer, or at the server's response).

Coverage is total; order is by criticality. Every page, user action, endpoint, and background job is owned by a flow, and the queue runs auth, money, and data-loss flows first — so a paused audit has already covered what matters most.

A security hole is a reliability failure with an adversary, and a failure nobody notices is an outage that has not been reported yet. Trace every flow twice: as the honest user, and as someone sending another user's id, a forged or missing token, or hostile input. A server leg that trusts the client, or a response that carries more than the screen shows, is a finding even when every honest request succeeds.

Slowness is a reliability failure on a delay. An `O(n^2)` app-side join and an N+1 access pattern are outages waiting for enough rows — audit a flow's algorithm and access shape with the same rigor as its error handling. But a perf finding without a realistic `n` is noise: see the **Performance Gate**.

The audit runs in **waves**: up to 5 independent flows traced at once by sub-agents, merged by the orchestrator, and **checkpointed once per wave** (see **Delegating to Sub-Agents**). No fixed flow/file cap — it proceeds until the flow queue is exhausted or you pause. State lives entirely in the three artifact files, so a fresh session continues from where the last left off.

The audit supports two modes: **checkpoint mode** (pauses after each wave, waits for `continue`) and **continuous mode** (auto-proceeds and pipelines waves). Reply `continuous` at any checkpoint to switch, or `checkpoint` to switch back.

## Output Economy
Write for a reader who scans. Both artifact files and chat updates use dense fragments, not prose; structure carries the meaning.
- Severity emoji leads every finding heading and checkpoint row: 🚨 CRITICAL · 🔴 HIGH · 🟠 MEDIUM · 🟡 LOW.
- `-` bullets with a **bold label** first for parallel facts; numbered lists for ordered steps. One line per bullet.
- Findings: state trigger → failure → fix in the fewest unambiguous words; no lead-in sentences.
- Code in a finding: only the lines that show the flaw (≤10), never a whole function.
- Log/trace rows: one line per event; never restate context already on the page.
- Chat at a checkpoint: 2–3 lines — done / next / how to continue. Don't paste the artifact back.
- Fill a template field or omit it; don't write "N/A because…".

---

## What Counts as a Flow
A flow is one trigger followed through every layer it touches, there and back. Tracing half a flow is an audit failure.

**User-triggered** (page load, form submit, a click that mutates, deep link) — five legs, all mandatory:

| Leg | Layers | Ends when |
|---|---|---|
| **UI** | route page → orchestration component → event handler | the handler calls a hook |
| **Client** | custom hook → query / mutation / store layer → API client | the request leaves the browser |
| **Wire** | method, path, payload shape, auth header / cookie | the server router matches |
| **Server** | router → middleware (auth, validation) → controller → service → repository / external client | storage or external service boundary |
| **Return** | status + body → API client parse → cache update / invalidation → re-render of every surface showing that data, incl. loading, error, empty states | the user sees the final state |

**System-triggered** (cron, queue consumer, webhook, startup task) — Server leg to the boundary, then the Return leg for the UI surface that later reads what it wrote (status badge, list, notification). A job whose output no UI reads ends at the boundary.

A user-triggered trace that stops at the controller, the DB write, or the server's response is incomplete. A leg you cannot follow (external SDK, dynamic dispatch) is marked as a gap in the trace, never skipped silently.

---

## Phase 0 — Learn the Project First (Mandatory)

### 0-A. Build the Structural Map
Answer by reading landmark files only:
1. **Project type?** — `package.json`, `pyproject.toml`, etc. Note frameworks, ORMs, HTTP clients, AI SDKs.
2. **Service boundaries?** — `docker-compose.yml`, `.env.example`, `config/`. List every external service.
3. **Entry points?** — server: routing files first (`routes`, `router`, `app`, `server`, `main`). Client: the route table, page components, root providers (auth, query client, error boundary).
4. **Client data layer?** — API client modules, query/mutation hooks, global store, shared contract package. Note retry defaults, the cache-invalidation convention, and how errors reach the UI (toast, inline, boundary).
5. **Data models?** — `*.prisma`, `models.py`, `*.schema.ts`, `types.ts`. Ground truth.
6. **File count?** — `git ls-files --cached --others --exclude-standard | wc -l` or `(git ls-files --cached --others --exclude-standard).Count`. (IMPORTANT: scope the listing to required folders only)

Write into **Project Profile**.

### 0-A2. Establish the Scale Baseline
Perf findings need an `n`. Collect once, cheaply, from what the repo already states:
- **Row volumes** — which tables grow unbounded (events, logs, submissions) vs. fixed (roles, statuses). Sources: migrations, seed files, retention jobs.
- **Declared indexes** per table, and the column each one leads with.
- **Caches and pools** — cache layers, TTLs, DB pool size, queue concurrency.
- **Hot paths** — entry points hit per session (auth, list, dashboard, poll) vs. once a day. Include client-driven load: polling intervals, refetch-on-focus, requests fired per rendered row.

No basis in the repo → ask the user for real volumes, or record `unknown`. Never invent a number. Write into **Project Profile** as `Scale baseline`.

### 0-A3. Harvest Static Signals (dead code, duplication, cycles)
One repo-wide pass, before tracing. This finds what flow-tracing structurally cannot: code that **no flow reaches**. Read-only — it inspects, it never edits.

```bash
npx fallow                                           # full pipeline: dead code + duplication + health
npx fallow audit                                     # scoped to what a PR changed
npx fallow audit --format json --quiet 2>/dev/null   # machine-readable, for agents and scripts
```

Use the full pipeline for a whole-repo audit; use `audit` when the review is scoped to a diff. `npm install --save-dev fallow` if the repo vendors its own tooling, otherwise zero-install `npx` is fine. Save raw output under the artifacts folder (`.artifacts/fallow.json`).

**Exit codes:** `0` and `1` both mean the run **succeeded** (`1` = findings exist). Only `2` is a real error, reported as a JSON envelope on stdout. Never treat `1` as a failure.

Record the headline counts verbatim in **Static Signals**:
```
Unused files 44 · unused exports 111 · unused types 41 · unused class members 5 · circular deps 1
```

Non-JS/TS repo, tool absent, or exit `2` → record `Static signals: unavailable ([reason])` and continue. The audit never blocks on a tool.

#### Static signals are leads, not findings
A count is not a finding, and no list is ever copied into the Findings Log wholesale. Before promoting an entry, rule out the standard false positives — grep for the symbol first:
- **Dynamic reference** — reached by string or glob (`require(path)`, `import()`, route auto-registration, DI container, job registry)
- **Framework convention** — called by the framework, not by your code (route module, migration, seed, worker, `*.config.*`, test helper, story)
- **Published surface** — exported via the package `main`/`exports`, or consumed by another workspace in the monorepo
- **Type-only reach** — used solely in a `.d.ts`, a generic constraint, or an inferred contract the tool cannot follow
- **Out of the tool's scope** — excluded path, unresolved tsconfig alias, so the tool never saw the caller

One unverified "delete this" costs more trust than ten correct ones.

#### Which signals earn a finding
Promote only where dead code creates real risk:
- **Diverged stale duplicate** — an unused file/export shadowing a live one; the next reader edits the dead copy (§10, MEDIUM+)
- **Half-removed feature** — dead code paired with a live table, route, env var, or flag still shipped; say which half survives
- **Circular dependency** — a reliability defect, not hygiene: partial module init, `undefined` at import time, TDZ crash, non-deterministic bundle order. Trace the cycle and name the binding that is `undefined` at load; rate by whether it sits on a startup or request path.
- **Dead error handling** — a guard, retry, or fallback nothing can reach: protection you believe you have and do not

Everything else is **one** batched LOW finding carrying the counts and the artifact path. Never write 111 findings.

### 0-B. Learn the Documentation Pattern
Read 2–3 well-documented files to capture: comment style, error message format, naming conventions, logging pattern (structured vs. plain), return conventions (tuples / exceptions / Result types), test coverage. Record in **Project Patterns**. All remediations mirror these exactly.

### 0-C. Calibrate the Quality Baseline
Silently read one complete flow without flagging. Determine: is error handling absent or just inconsistent? TODOs on critical paths? Is defensive coding the norm? A systemic pattern outranks an isolated one on severity.

### 0-D. Build the Flow Inventory — Full Coverage
The audit is not done until every surface is owned by a flow. Inventory from all three sides, then reconcile.

1. **UI side** — every route page, and on each page every action that reads or writes server state (load, submit, save draft, delete, approve, upload, poll). Add the shell flows every user hits: app bootstrap / session restore, login, logout, session expiry mid-action, route error boundary, lazy-chunk load failure.
2. **API side** — every registered route (method + path), admin and internal ones included.
3. **System side** — scheduled jobs, queue consumers, webhook receivers, startup tasks, scripts that touch production data.

Group into flows: one flow = one user intent (or one system trigger) plus every endpoint it calls. A page that loads three endpoints and submits to one is two flows (load, submit), not four. Write each with its real full-stack path:

```
FLOW-001 Submit resource → click Submit on `/resources/:id` → `useSubmitResource` → `api.submitResource` → `POST /api/resources/:id/submit` → `service.submit` → `store.updateStatus` → DB write → invalidate detail + list → `ResourceDetail` re-render
FLOW-002 Nightly rollup  → cron `rollup` → `service.rollup` → `store.bulkUpsert` → DB write → read by `Dashboard` totals
```

**Reconcile into the Coverage Matrix** (in `audit_backlog.md`): every endpoint, page, and job maps to a Flow ID. Mismatches are leads, often findings:
- **Endpoint with no client caller** — dead route, API-only consumer (another service, a script), or a feature whose UI was removed. Resolve which in one line; dead but still mounted is a §10 finding.
- **Client API call with no matching endpoint** (or a method/path mismatch) — a §1 contract break; that action fails every time.
- **Page or action with no flow** — inventory gap; add the flow.

Cross-check entry points against 0-A3's unused-files list: an entry point reported unused is either a dead route or a tool false positive — resolve which, in one line, before queueing. Do not queue a flow for code nothing can reach.

The backlog is the **source of truth** for all known flows. Flows discovered mid-audit (a call chain reveals an undocumented path) are added at their tier position (0-E) with a Coverage Matrix row.

### 0-E. Rank by Criticality
Every flow gets a tier, and the queue runs P0 first. Tier = the highest row the flow matches.

| Tier | The flow... |
|---|---|
| **P0** | crosses an auth or permission boundary; moves money, points, payouts, or grades; writes irreversibly (delete, submit, finalize, a state transition with no undo); can lose user-authored work; or is app bootstrap / session restore |
| **P1** | is a core-journey write; calls a paid or rate-limited external service (AI, payment, email); drives a state machine; or is a per-session hot read that gates the main journey |
| **P2** | is a secondary read, list, search, or filter; or an admin / config write with a limited audience |
| **P3** | is a static or rarely used read, diagnostics, or an internal tool |

Within a tier, order by **traffic** (per request/render > per session > daily > rare) → **blast radius** (all users > one tenant > one user > admins) → **reversibility** (no recovery > manual DB fix > user retry). Record a one-line reason per flow (`P0: finalizes assessment, irreversible`) so a reader can contest it.

Re-tier when tracing reveals more — a "read" that writes, a P2 flow racing a P0 flow on the same table. Note it as `P1 (was P2: <reason>)` and move the flow to its new position.

---

## Phase 1 — Initialize `audit_backlog.md`

Create in project root before scanning any source file. The flow queue plus the coverage ledger.

```markdown
# Audit Backlog

## Flow Queue
_Sorted by tier, then traffic → blast radius → reversibility._
| Flow ID | Tier | Status | Trigger | Flow Path | Tier reason |
|---------|------|--------|---------|-----------|-------------|
| FLOW-001 | P0 | ⏳ Pending | Submit on `/resources/:id` | `Page` → `useHook` → `api.fn` → `POST /api/x` → `service` → `store` → DB → invalidate → `Page` | irreversible transition |

Status: ⏳ Pending / 🔍 Current / ✅ Done / ⛔ Dead-end / 🚫 Excluded (reason required)

## Coverage Matrix
| Surface | Kind | Flow ID(s) | Note |
|---|---|---|---|
| `POST /api/x` | endpoint | FLOW-001 | |
| `/resources/:id` | page | FLOW-001, FLOW-004 | |
| `rollup` | job | FLOW-002 | |
| `DELETE /api/legacy` | endpoint | — | no client caller → `ISSUE-007` |

Coverage: endpoints N/N · pages N/N · jobs N/N
```

**Mutation Rules:**
| Section | Rule |
|---|---|
| Flow status | Move from ⏳ → 🔍 → ✅ (or ⛔ / 🚫). Never delete entries. |
| Discovered flows | Insert as ⏳ Pending at their tier position; IDs stay unique, not sequential. |
| Tier | Re-tier in place as `P1 (was P2: reason)` and move the row. |
| Coverage Matrix | Every newly found surface gets a row. `—` only with a note naming an `ISSUE-NNN` or an exclusion reason. |

---

## Phase 1.5 — Initialize `audit_traces.md`

Per-flow walkthrough with findings inline. One section per flow, every leg present (see **Flow Trace Template**).

```markdown
# Reliability Audit — Flow Traces
```

---

## Phase 1.75 — Initialize `audit_progress.md`

```markdown
<!-- FINAL SUMMARY prepended here on completion -->

# Reliability Audit — Progress

## Status
| Field | Value |
|---|---|
| Phase | Phase 0 / Auditing wave N (`FLOW-NNN`, …) / ⏸️ Checkpoint / ✅ Queue exhausted |
| Flows done | X / Y (P0 a/b · P1 a/b · P2 a/b · P3 a/b) |
| Coverage | endpoints N/N · pages N/N · jobs N/N |
| Findings | N (🚨 CRITICAL N · 🔴 HIGH N · 🟠 MEDIUM N · 🟡 LOW N) |
| Last checkpoint | after wave N |

## Project Profile
- Language/runtime · Framework · ORM/DB client · External services · Total files · Key risk areas
- Scale baseline: growing tables · declared indexes · caches/TTLs · pool + concurrency limits · hot paths

## Static Signals
- `fallow` run [date] · unused files N · unused exports N · unused types N · unused class members N · circular deps N · raw: `.artifacts/fallow.json`
- Verified / dismissed as false positive: N / N

## Project Patterns
- Error handling · Logging · Naming · Return conventions · Test coverage
- Client: query/mutation retry defaults · invalidation convention · error → UI convention (toast / inline / boundary)

## Findings Log
_(Append-only. Findings reference Flow IDs linked from audit_traces.)_
```

### Mutation Rules
| Section | Rule |
|---|---|
| Status | Overwrite on every file read |
| Project Profile / Patterns | Fill once; overwrite with `*(revised)*` if corrected |
| Findings Log | Append only. Add `**Updated:**` line if severity escalated or blast radius changed. |

---

## Phase 2 — Execution Loop

One wave at a time; checkpoint after each. Repeat until the queue is empty or the user pauses.

**2-A. Select next wave** — build it from the front of the queue in `audit_backlog.md` per **Flow waves**. Never skip a pending higher-tier flow for a lower one. Mark every flow in the wave `🔍 Current`, then dispatch.

**2-B. Walk the flow** — each sub-agent walks its unit; the steps below are what its walk must cover. Follow the real call chain through every leg in **What Counts as a Flow**: UI → Client → Wire → Server → boundary → Return. At each step, append a row to `audit_traces.md` (leg | file | function | action). On the Return leg, find every surface that displays the data this flow wrote (grep the query key, store slice, or API function) and check each one updates; then inject failures (server 4xx/5xx, timeout, 401 mid-flow, double submit, navigate away while pending) and record what the user is left with. The orchestrator merges what comes back and still writes every row. While walking, tally the flow's access shape — every client request (and whether they waterfall), DB query, cache read, and outbound HTTP call, plus any loop whose bound is user data — so the trace's **Cost** line can be filled at the boundary. A round trip inside a loop is the highest-yield thing this walk catches.

**2-C. Write findings** — when a flaw is found, write it to `audit_progress.md` Findings Log using the Finding Template. Link the finding ID in `audit_traces.md` Action column. If a new flow or surface is discovered mid-audit, insert it into `audit_backlog.md` as `⏳ Pending` at its tier position and add its Coverage Matrix row.

**2-D. Checkpoint** — no fixed budget; checkpoint at natural boundaries so the run is pausable/resumable. Triggers:
```
wave merged (every Return leg traced) → CHECKPOINT (wave done)
last flow of a tier done          → CHECKPOINT + tier line (P0 done: N findings, worst: ...)
3 consecutive dead ends           → CHECKPOINT (mark ⛔ Dead-end)
user pause / context long         → CHECKPOINT
flow queue empty                  → CHECKPOINT + coverage check + Final Summary
```
The queue is not exhausted while a Coverage Matrix row reads `—` with no issue or exclusion note — add the missing flow first.

At every checkpoint: flush all three files; update the Coverage line; mark the wave's flows `✅ Done` (or `⛔ Dead-end`) in backlog; set Status `⏸️ Checkpoint`; emit the checkpoint block. In **checkpoint mode**: stop and wait for user. In **continuous mode**: auto-proceed to the next wave (loop back to 2-A; see **Pipelining**).

**Checkpoint block:**
```
**Checkpoint — wave N done:** `FLOW-NNN`, `FLOW-NNN` [P?] — [Y]/[X] flows · P0 [a]/[b] · coverage [N]%
- **Findings:** [N] · 🚨 [n] · 🔴 [n] · 🟠 [n] · 🟡 [n]
- **Top:** [one line]
**Next wave:** `FLOW-NNN`, `FLOW-NNN` [P?]
Reply **continue**, or `continuous` to auto-proceed, or resume from `audit_backlog.md`.
```

---

## Delegating to Sub-Agents

Tracing a flow is read-only, independent, and has a fixed output shape — the most delegable work in this audit. Fan out the reading; keep the judgment and the pen. Parallelism is the default, not an optimization: every dispatch below goes out as **one message carrying every sub-agent call**, so they run concurrently.

### The one hard rule
**The orchestrator is the sole writer of `audit_backlog.md`, `audit_traces.md`, and `audit_progress.md`.** Sub-agents return structured text and never open an artifact file. Concurrent writers corrupt the ledger, and the ledger is the only thing that makes a paused audit resumable.

### Delegate
| Work | Shape | Agent |
|---|---|---|
| Trace one flow end to end | one sub-agent per flow | `reliability-tracer` |
| "Where is `X` called from?" / "is this guarded elsewhere?" (chain step 5) | one sub-agent, questions batched | `audit-lookup` |
| Verify a `fallow` unused list against the false-positive checklist (0-A3) | one sub-agent for the whole list | `audit-lookup` |
| Locate entry points and routing files in an unfamiliar repo (0-A, 0-D) | one sub-agent | `audit-lookup` |
| Inventory one side of the app — UI pages + actions, API routes, or system triggers (0-D) | one sub-agent per side, in parallel | `audit-lookup` |
| "Which surfaces read the data this flow wrote?" (Return leg) | one sub-agent, keys batched | `audit-lookup` |
| Confirm an index / read migrations for the scale baseline (0-A2) | one sub-agent, batched | `audit-lookup` |

### Never delegate
- **0-B and 0-C** — Project Patterns and the quality baseline are the calibration every severity call rests on. Read them yourself or every downstream rating is guesswork.
- **Tiering (0-E) and Coverage Matrix reconciliation** — sub-agents list surfaces; the orchestrator assigns tiers and decides what an unmatched surface means.
- **Severity, the Performance Gate, the Reasoning-Before-Flagging chain** — sub-agents propose, the orchestrator rates. An agent that has seen one flow cannot judge *systemic*, does not know what 0-C established as normal for this repo, and will over-rate.
- **Checkpoint decisions, artifact writes, the Final Summary.**

### Phase 0 recon wave
Open Phase 0 with one dispatch of every recon row above that applies: one inventory agent per side (UI, API, system — each locates its own entry points), the scale-baseline reads, and the migration / index reads. Start `fallow` in the background in the same turn; its false-positive check goes out the moment the output lands. Read 0-B and 0-C yourself while they run. Tier and reconcile (0-E, Coverage Matrix) only once every recon agent has returned.

### Flow waves
A **unit** is one flow, or one **cluster**: flows you must reason about *together* — two writers to the same table in a race investigation, a create/delete pair checked for symmetry (§11), a write flow plus the read flows that must show its result (§12 stale after write). A cluster goes to one sub-agent, because cross-flow reasoning needs one context; it counts as one unit.

1. **Build** — scan the queue front to back and take up to 5 units, so P0 finishes before P1 starts. A cluster pulls its members forward with it.
2. **Mark** every flow in the wave `🔍 Current` **before** dispatch.
3. **Dispatch** one `reliability-tracer` per unit, all in one message, each with its assignment (see **Dispatch**).
4. **Merge** returned traces in **backlog order, not completion order** — artifacts stay deterministic across runs.
5. **Verify** (see **Trust, then verify**). Lookups raised while verifying — callers, guards elsewhere, Return-leg readers — go to one `audit-lookup` per wave, batched, never one per question.
6. **Write** findings, insert discovered flows, then one checkpoint for the wave.
7. A sub-agent that fails or returns nothing → set that flow back to `⏳ Pending` with the reason. Never strand a flow at `🔍`.

Fewer pending units than a wave, or no sub-agents available → trace in the orchestrator; nothing else changes.

### Pipelining
**Continuous mode only.** Dispatch wave N+1 the moment wave N's sub-agents have all returned, then merge and verify wave N while N+1 runs — the orchestrator's merge time stops being dead time. Flows discovered or re-tiered while merging wave N join wave N+2 at the earliest. Checkpoint mode does not pipeline: the pause after each wave is the user's review point, and a wave already in flight would pre-empt their reply.

### Dispatch
Routine prompts live in project agents: the rules, the walk, and the exact return shape. A dispatch carries **only the assignment** — the parts that change per unit.
- `reliability-tracer` — Sonnet, read-only. REF: `.claude/agents/reliability-tracer.md`
- `audit-lookup` — Haiku, read-only; every lookup row above, questions numbered and batched. REF: `.claude/agents/audit-lookup.md`

Never restate an agent's rules or return shape in the prompt; to change them, edit the agent file. Agent types unavailable on this host → paste the agent file's body above the assignment.

```
Unit: FLOW-012 [P0] Submit resource — `ResourcePage.onSubmit` → `useSubmitResource` → `api.submitResource`
      → `POST /api/resources/:id/submit` → `resource.service.submit` → `resource.repository.updateStatus`
Project patterns: [error handling · logging · return conventions]
Client patterns: [query layer · retry defaults · invalidation · error → UI]
Scale baseline: [volumes / indexes / hot-path status for this unit]
Categories: 2, 4, 5, 11, 12, 13, 14
Cluster: none | [other flows + the question tying them]
```
```
Scope: server/src, client/src
Questions:
1. Every caller of `resource.service.submit`
2. Every surface reading query key `['resource', id]`
```

### Trust, then verify
A sub-agent's finding is a claim, not a fact. Before any CRITICAL or HIGH enters the Findings Log, open the cited lines and confirm them yourself — the standard failure is a confident report about code that does not read the way it was described. Demote to a lead and re-check when the cited lines do not exist, the symbol names do not match, or the failure story depends on a call path you cannot see. MEDIUM and LOW can be taken on report; spot-check them.

---

## Reasoning Before Flagging

Before writing any finding, run this chain — it separates a real flaw from a style preference or missing feature.

1. **Intended behavior?** A missing null check is only a flaw if `null` can actually arrive here.
2. **What input breaks it?** Name it concretely ("empty array", "concurrent second request", "504 from the AI API"). For security, name the attacker (anonymous, any signed-in user, a role) and the request they send. Can't name it → not a finding yet; keep reading.
3. **What happens on break?** Throws and propagates cleanly? Swallows and returns corrupt data? Partial write → inconsistent state? The failure mode sets severity, not the pattern.
4. **Right layer to fix?** A missing check in B may be a design gap in A. Flag where the fix is most durable.
5. **Already handled elsewhere?** Middleware, base class, wrapper, DB constraint, global query-client `onError`, error boundary, a server-side re-check of a client rule. Confirm the guard exists before skipping — flagging a guarded issue is noise.
6. **Flaw or choice?** Unbounded query on a ≤50-row table, no timeout on a loopback call, optimistic update with client rollback — if intentional (comment/config/test), downgrade or skip and note the assumption.

Only after all six should you write a finding.

---

## Performance Gate

Applies to **Algo**, **Access**, and **Perf** findings only. A perf finding needs a number, not a smell. State all five before writing one:

1. **Realistic `n`** — items/rows/calls at p50 and at the plausible ceiling, plus where the figure came from (schema, seed data, page-size default, an existing `LIMIT`, the user). No basis → write `n` unknown and cap at LOW.
2. **Complexity now → after** — `O(n^2)` app-side join → `O(n)` via a `Map` index; 1+N round trips → 2. If neither the complexity class nor the round-trip count changes, it is a constant-factor rewrite.
3. **Where the cost lands** — request latency, blocked event loop, DB CPU, memory ceiling, or upstream quota. The landing zone sets severity, not how ugly the code is.
4. **Hot path?** — per request, per rendered row, or per queue message outranks a nightly job at identical complexity.
5. **Bounded by construction?** — fixed enum, config list, `LIMIT 50` already applied upstream. If `n` provably cannot grow, say so and skip or downgrade.

Constant-factor rewrites are LOW at most, and only when they cost nothing in clarity. Never flag a perf issue with a fix you have not sized: "add an index" is not a finding unless you name the column order and the query it serves.

---

## The Audit Categories

### 1 — Schema & Model Alignment
Flag only mismatches that break the flow being traced. Field-by-field contract tracing, dead fields, and payload weight across the app are `schema-alignment-audit`.
- **Frontend → API**: field names, casing, required vs. optional
- **Pydantic / TS optionality**: logically required fields (`project_id`, `user_id`) must not be `Optional`
- **API → Service**: destructured fields match the service signature
- **Service → DB**: ORM model matches column names, types, nullability
- **AI response → DB**: validated against schema before persistence
- **API response → Frontend**: DTO field names/types match what the frontend consumes

### 2 — Exception & Error Handling
Every error must bubble, be logged with context, or be explicitly handled. Flag: empty catch / `.catch(() => {})` (CRITICAL on write/payment/auth); unawaited promise-returning calls; errors with no operation/entity/input context; caller getting success after an error was caught and not re-thrown.

### 3 — Timeout & Back-Pressure
Every cross-process call needs an explicit timeout (HTTP, DB on large sets, queue polls, remote file I/O). Also: retries without exponential backoff + jitter; no circuit breaker on high-traffic AI/payment deps; unbounded loops over DB records with no chunking/pagination.

### 4 — Database Safety
- **N+1**: per-iteration DB call where a bulk query serves the same purpose
- **Missing transactions**: 2+ writes that must succeed/fail together, unwrapped
- **Connection per request**: DB client built inside a per-request handler
- **Missing indexes**: filter/sort fields on large tables absent from the schema

### 5 — Concurrency & Race Conditions
Check-then-act without atomicity (fix: `upsert` + unique constraint); missing idempotency keys on payment/order/subscription endpoints; shared mutable state without sync in a multi-process/thread context; optimistic concurrency without version/timestamp check before write.

### 6 — Rate Limiting & Back-Pressure
Public write/expensive endpoints without rate limiting; background jobs without a concurrency cap; outbound calls to rate-limited upstreams without a 429 handler / token bucket; webhook receivers without signature verification.

### 7 — Algorithmic Complexity & Data Structures
The work done per item, in application code. Rate by complexity class × realistic `n` (Performance Gate), never by aesthetics.
- **Nested iteration over the same data**: `O(n^2)` app-side join, dedupe, or lookup where indexing one side into a `Map`/`Set` makes it `O(n)` — the most common real offender
- **Linear scan inside a loop**: `.find` / `.includes` / `.indexOf` / `x in list` against a growing array per iteration → build the keyed index once, outside the loop
- **Sorting for the wrong reason**: sorting inside a loop; a full `O(n log n)` sort to take min/max/top-k; re-sorting data the source could have returned ordered
- **Wrong container for the access**: array used for membership or keyed lookup; `shift`/`unshift`/`splice(0,…)` as a queue (`O(n)` per op); ordered iteration over a hash, re-sorted on every call
- **Quadratic accumulation**: string `+=` in a loop, `[...acc, x]` or `{...acc}` spread inside a `reduce`, repeated `concat` — allocate once, push, join once
- **Redundant deep work**: `JSON.parse(JSON.stringify(x))`, deep clone, or full re-serialization per item where a shallow copy or a reference serves
- **Recursion hazards**: overlapping subproblems with no memoization; recursion depth tied to user input (stack overflow, not slowness)
- **Whole-set work for a partial answer**: load-then-filter, map-then-take-one, count-by-materializing — push the predicate, the limit, and the aggregate down to the source
- **Loop-invariant derivation**: value recomputed per item from data that is constant across the loop — hoist it

### 8 — Data Access Patterns
How data is *reached* across a whole flow. Judge the flow's access shape, not one call site — a single query is fine; the same query 200 times is the outage.
- **Round-trip count**: total DB + cache + HTTP calls for one request. Sequential *dependent* round trips are the latency floor. Collapse chains into one query, one batch, or one join.
- **Batching absent**: per-item fetch where the source takes a set (`WHERE id = ANY($1)`, `mget`, a bulk endpoint). N+1 generalized to cache and HTTP, not just the DB (§4 covers the DB case).
- **Index/predicate mismatch**: filter, join, or sort columns with no matching index; wrong leading column in a composite index; a predicate that defeats the index (`LOWER(email) = …`, leading-wildcard `LIKE`, cast on the column side).
- **Pagination strategy**: `OFFSET` deep-paging on a growing table (cost rises with the offset) → keyset/cursor. Also: no `LIMIT` on a user-supplied filter, no maximum page size, unindexed `COUNT(*)` for every page.
- **Projection**: rows, columns, or relations fetched but never read; a relation eager-loaded for one conditional branch.
- **Read-modify-write round trips**: fetch → mutate in app → write, where one atomic `UPDATE`/upsert does it. Also a race (§5) — flag once, cite both.
- **Cache correctness**: key omits something the value depends on (tenant, user, locale, schema version); no TTL or no invalidation on the write path; stampede on expiry with no lock or jitter; caching a per-process-stable value per request, or the reverse.
- **Client-side waterfalls**: dependent fetches in sequential effects; a fetch keyed on an unstable dep so it refires every render; one request per rendered row.
- **Write amplification**: one logical action fanning out to many single-row writes where a bulk insert inside one transaction serves.
- **Hot-path scan of cold storage**: full table scan, unindexed `COUNT(*)`, or object-store listing on a per-request path.

### 9 — Runtime Performance & Efficiency
Cost that is neither the algorithm nor the access shape. Flag only where it degrades under *realistic* load.
- **Redundant computation**: same value derived >once per request with no memoization
- **Sequential I/O**: `await a(); await b();` where `a`,`b` are independent and parallelizable
- **Hot-path re-init**: config parse, regex compile, schema object, SDK client built per request (belongs at module load)
- **Unbounded memory**: append to an in-memory structure with no cap/flush (streams, background jobs)
- **Blocking I/O on async thread**: sync file reads, `JSON.parse` of huge payloads, CPU-heavy transforms on the event loop
- **Payload weight**: response size driven by unbounded nesting or a large blob column on a list endpoint

**Render path** (React and other component UIs). Apply the Performance Gate with `n` = list length × render frequency:
- **Re-render cascade**: state held above the components that read it — one keystroke repaints a page. Colocate the state or split the component.
- **Unstable props and deps**: inline object / array / function literals passed to memoized children; `useMemo`/`useCallback` dependencies whose identity changes every render. Memo present, benefit zero.
- **Context thrash**: one provider carrying unrelated values, so every consumer re-renders when any field changes — split by change frequency.
- **Index keys on reorderable lists**: remounts, lost input state, wrong DOM reuse (a correctness bug that looks like a perf bug).
- **Unvirtualized long lists**: 1000+ rows mounted with no windowing or pagination.
- **Work in render**: sort / filter / derive over a large array on every render (§7), or a value duplicated into `useState` + `useEffect` where deriving it during render is correct.
- **Layout thrash**: reading `getBoundingClientRect` / `offsetWidth` then writing style in the same frame; animating properties that trigger layout instead of `transform` / `opacity`.
- **Eager bundle weight**: a heavy dependency imported at a route root, a barrel import pulling a whole library, no code splitting on rarely visited routes.


### 10 — Duplication, Dead Code & Abstraction Flaws
Flag only when duplication or dead surface creates real divergence risk.
- **Diverged duplicates**: same logic in 2+ places, one updated and the other not (the only immediate reliability risk)
- **Inline reimplementation** of an existing utility (cite its location)
- **Copy-pasted validation** without a shared schema — one will drift
- **Parallel type hierarchies** (DB model / DTO / API type) kept in sync by hand, no mapper
- **Repeated try/catch boilerplate** where a wrapper/middleware would centralize
- **Unreachable surface**: files, exports, types, or class members no flow reaches — confirm against 0-A3's false-positive list, then batch (one LOW finding) unless it shadows live code or strands half a removed feature
- **Circular imports**: `A → B → A` at module load — name the binding that is `undefined` during init and the path (startup vs. request) that hits it

### 11 — Logic Flaws & Behavioral Correctness
Hardest to find, most damaging — they look like working code.
- **Boundary conditions**: off-by-one pagination, wrong operator (`>` vs `>=`), date fence-posts — trace the math
- **Assumption violations**: assumes sorted list / non-empty / UTC / lowercase without upstream guarantee — read producer + consumer together
- **Silent default substitution**: `|| 0`, `?? ''`, `or []` masking an unexpected missing value with no log
- **State-machine violations**: any caller can write any state; no transition guard or DB constraint
- **Wrong aggregation scope**: missing `WHERE`, row-multiplying join, or filter applied after aggregation
- **Auth after fetch**: ownership filtered in app code after the query — predicate must be *in* the query
- **Asymmetric create/delete**: create writes N stores, delete cleans up fewer — trace both

### 12 — Client Flow Resilience
What state the user is left in after each server outcome. Rate by what the user believes or loses, not how the screen looks — layout, copy, and visual consistency belong to `uiux-audit`.
- **Error not surfaced**: hook catches or ignores a rejected request; UI stays on a spinner, or shows success, after a 4xx/5xx
- **Status-code blindness**: 401/403/409/422/429 collapse into one generic error; the server's conflict or validation detail never reaches the field that caused it
- **Stale after write**: mutation succeeds but a cache key or store slice that displays the data is not invalidated or updated — list, detail, counts, badges elsewhere keep the old value. Check every surface found on the Return leg.
- **Optimistic update without rollback**: cache patched before the server answers; error path does not restore the snapshot
- **Double submit**: action not disabled or deduped while pending; a non-idempotent POST fires twice (cite §5 if the server also lacks a guard)
- **Out-of-order responses**: an older request resolves after a newer one (search typing, fast tab switches) and overwrites it — no abort, no latest-only key
- **Retry on non-idempotent work**: the query layer retries a write or an expensive AI call by default
- **Lost work on failure**: form or editor state reset on error, on a 401 redirect, or on navigation with a save pending; no draft persistence for user-authored content
- **Session expiry mid-flow**: a 401 inside a multi-step flow drops the user to login with no return path and loses progress
- **Leaks after unmount**: polling, subscription, or timer not cleared; state set after navigation
- **Missing failure boundary**: a render error or lazy-chunk load failure blanks the app instead of the route
- **Client-only enforcement**: a rule enforced only in the UI (disabled button, hidden field, client validation) that the server never re-checks — cite the missing server step; rate with §11

### 13 — Security
Trace every flow that crosses the Wire leg as an attacker would call it: another user's id, a missing or forged token, a lower role, hostile or oversized input, a replayed request. Read the code only; no exploits, scanners or live requests.
- **Missing or wrong guard**: a route with no auth or permission middleware; a guard checking the wrong resource or action; an admin or internal route reachable by any signed-in user; a role rule enforced only in the client
- **Object-level access (IDOR)**: an id from the URL or body used without proving the caller owns it or may act on it; a list filtered by a client-supplied user id
- **Mass assignment**: the request body spread into an insert or update, so a caller can set status, role, owner, amounts or ids
- **Injection**: SQL built by string concatenation or interpolated identifiers; shell arguments from input; a regex built from input (ReDoS); a file path joined with input (traversal); an outbound fetch of a user-supplied URL (SSRF)
- **Untrusted content rendered or obeyed**: `dangerouslySetInnerHTML` or markdown/HTML rendered without sanitizing; user text placed raw into email HTML; user or document text fed to an LLM that holds tools or writes data (prompt injection)
- **Sensitive data exposure**: a response carrying fields no screen shows (hashes, tokens, other users' emails, internal notes); secrets, tokens or PII in logs, analytics, error messages or URLs; stack traces or SQL errors returned to the client
- **Sessions and tokens**: cookies without `HttpOnly` / `Secure` / `SameSite`; a cookie-authenticated state change with no CSRF defence; tokens that outlive logout, password change or role change; refresh-token reuse not detected; an open redirect after login
- **Secrets and crypto**: secrets in code or the client bundle (`VITE_*`); `Math.random` for tokens; non-constant-time comparison of secrets or signatures; weak or unsalted hashing
- **File handling**: upload type trusted from the extension or client MIME; no size cap; presigned URLs with long expiry or broad key scope; user-controlled names in storage keys or `Content-Disposition`
- **Abuse limits**: login, sign-up, reset, invite and verification endpoints without rate limits or lockout; responses that reveal whether an account exists
- **Replay**: a signed webhook or one-time link accepted twice (no timestamp window, nonce or idempotency record)

Auth after fetch (§11) and missing webhook signatures (§6) stay under those categories; flag a flaw once.

### 14 — Observability & Operability
Whether a failure in this flow would be noticed, diagnosed and recovered from without reading the code.
- **Silent failure**: an error logged below warn, or without the operation, entity id and actor; a background job failing with no alert, retry record or visible status
- **No correlation**: one request's or job's logs cannot be tied together (no request id carried into jobs and outbound calls)
- **Missing audit trail**: role, permission, money or deletion actions with no record of who did what to whom
- **Health that lies**: a readiness check that passes while a required dependency is down, or fails on an optional one
- **Boot and shutdown**: config not validated at start, so a bad env fails on first use; no graceful drain of in-flight requests and jobs on SIGTERM
- **Stuck forever**: a status a crash mid-flow leaves behind (`processing`, `generating`) with no sweep, timeout or manual way out
- **Unsafe defaults**: a flag, limit or kill switch that falls back to on or unlimited when its env var is missing

### 15 — Data Lifecycle, Privacy & Migrations
- **Privacy deletion gaps**: account deletion or a privacy request leaves personal data in logs, analytics, object storage, caches or third parties (row-level create/delete symmetry is §11)
- **Retention**: personal or fast-growing data kept with no retention rule or purge job
- **PII spread**: personal data copied into analytics events, LLM prompts or third-party calls beyond what the feature needs
- **Soft-delete leaks**: a read that forgets the soft-delete filter
- **Backup coverage**: tables or buckets the backup skips; a restore that breaks foreign keys, sequences or file references
- **Migration safety**: a migration that locks a large table (non-concurrent index, column rewrite), cannot be rolled back, destroys data with no copy or backfill, or must deploy in lockstep with code that is not ready for both shapes

---

## Severity Rubric

| Severity | Condition |
|---|---|
| **CRITICAL** | Data loss, silent corruption, full outage, or auth boundary crossed. Wrong outcome every time, regardless of load. |
| **HIGH** | Significant user-facing failure / data inconsistency under realistic load or normal retries. Needs a deploy or manual DB fix to recover. |
| **MEDIUM** | Degrades gracefully but causes visible errors, measurable perf regression, or latent divergence that will surface later. |
| **LOW** | Code-quality / abstraction / optimization gap, no current user impact. |

**Perf severity**: rate by the landing zone at realistic `n`. Times out, exhausts the pool, or blocks the loop under normal load → HIGH. Measurable but survivable regression → MEDIUM. Structural gap with `n` provably bounded small → LOW. A worse *complexity class* on a growing table is HIGH even when it is fast today — name the `n` at which it breaks.

**Dead-code severity**: LOW by default — unreachable code has no user impact. Escalate only for a stale duplicate of live code (MEDIUM), a half-removed feature whose live half still runs (MEDIUM), or a circular dependency on a startup/request path (MEDIUM–HIGH, rated by what is `undefined` when it fires). Volume never escalates dead code; 111 unused exports is still one LOW finding.

**Client severity**: rate by what the user is left with. Shown success after a failed write, or user-authored work lost → HIGH (CRITICAL on a P0 flow: money, grades, auth). Stale or wrong data fixed by a refresh → MEDIUM. Missing loading/empty state with correct data → LOW.

**Security severity**: rate by who can do it and what they gain. Anyone unauthenticated, or any signed-in user, reading or changing another user's data, escalating a role, moving money, or reading secrets → CRITICAL. The same reach limited to a narrower role, or needing a precondition an attacker can plausibly meet → HIGH. A leak with no direct gain (stack trace, internal ids, account enumeration) → MEDIUM. A hardening gap another layer already covers → LOW, and name that layer.

**Ops and data severity**: rate by time to detect and to recover. Failure nobody sees until users report it, or data that cannot be restored or purged on request → HIGH. Seen but slow to diagnose → MEDIUM. Missing polish on an already-visible signal → LOW.

**Tier is not severity**: a flow's tier sets audit order; each finding is still rated by this rubric. A LOW on a P0 flow stays LOW.

**Systemic upgrade**: same flaw in 3+ files → escalate one level; state reason + files.
**Don't escalate** a zero-impact LOW just for frequency. Frequency amplifies impact-based severity, not zero-impact severity.

---

## Finding Template

```markdown
### 🔴 HIGH · ISSUE-NNN — <specific title>
`FLOW-NNN` [P0] · Server · `path:X–Y` · Exception · systemic: no

- **Flaw:** trigger input → what breaks
- **Impact:** what fails, for whom, how visibly · auto-recover or manual
- **Fix:** what changes, in the project's own error class, logger, naming · note any migration / schema / config change
- **Cost:** `n` = [value + source] · now `O(?)` / N round trips → after `O(?)` / N · lands on [latency|DB CPU|event loop|memory|quota]

[≤10 lines of code showing the flaw — only when the Flaw line can't carry it]
```
- **Meta line:** flow [tier] · leg (UI / Client / Wire / Server / Return) · file + lines · category (Schema / Exception / Timeout / DB / Race / RateLimit / Algo / Access / Perf / Duplication / DeadCode / Logic / Client / Security / Ops / Data) · `systemic: yes (fileA, fileB)` or `no`.
- **Cost** only on Algo / Access / Perf findings; omit it everywhere else.

---

## Flow Trace Template

```markdown
### 🔍 Trace — FLOW-NNN [P?]: [desc]
| # | Leg | File | Function | Action |
|---|---|---|---|---|
| 1 | UI | `ResourcePage.tsx` | `onSubmit` | disabled while pending? |
| 2 | Client | `useSubmitResource.ts` | `mutate` | retry policy, error path |
| 3 | Wire | `api/resources.ts` | `submitResource` | `POST /api/resources/:id/submit`; payload vs server schema |
| 4 | Server | `routes/resources.ts` | route | auth + validation middleware |
| 5 | Server | `resource.service.ts` | `submit` | transition guard, transaction |
| 6 | Server | `resource.repository.ts` | `updateStatus` | atomic write + error bubbling |
| 7 | Return | `useSubmitResource.ts` | `onSuccess` / `onError` | invalidates detail + list keys? maps 409/422? |
| 8 | Return | `ResourceList.tsx` | render | shows new status without refresh? |

**Simulated:** [1–2 lines: the user intent and the failures injected — 500, timeout, 401 mid-flow, double submit, navigate away — and the attacker requests tried: another user's id, a lower role, hostile input.]
**Cost:** [N client · N DB · N cache · N HTTP] round trips, [sequential|batched] · dominant complexity `O(?)` on `n` = [what] · payload note (e.g. 40 cols fetched, 3 read).
**Client states:** loading ✅ · error ⚠️ `ISSUE-NNN` · empty ✅ · double submit ✅ · stale after write ⚠️ `ISSUE-NNN` · navigate away ✅
```

System-triggered flows start at the Server leg and omit **Client states** unless a UI surface reads their output.

---

## Final Summary Block

Prepend to top of `audit_progress.md` when the queue is exhausted or the user ends at a checkpoint.

```markdown
<!-- ════════════════════════════════════════════════════════ -->
## ⛔ FINAL SUMMARY

Checkpoint reason: Queue exhausted / User ended
Flows done: Y / X · P0 a/b · P1 a/b · P2 a/b · P3 a/b
Coverage: endpoints N/N · pages N/N · jobs N/N · unowned: [surfaces or none]

### Health: 🔴 Critical / 🟠 High Risk / 🟡 Moderate / 🟢 Healthy
_(one paragraph: worst finding, most pervasive pattern, highest-density layer, isolated vs. systemic)_

### Counts
🚨 CRITICAL N · 🔴 HIGH N · 🟠 MEDIUM N · 🟡 LOW N · **Total N**
By tier: P0 N · P1 N · P2 N · P3 N · By leg: UI N · Client N · Wire N · Server N · Return N

### Top 3 Fixes
1. `[file:lines]` — issue → fix
2. `[file:lines]` — issue → fix
3. `[file:lines]` — issue → fix

### Top Security Risks
_(Omit if no Security finding is MEDIUM or above.)_
1. `[file:lines]` — who can do what → fix
2. `[file:lines]` — …

### Top 3 Perf Wins
_(Omit if no Algo/Access/Perf finding cleared the Performance Gate.)_
1. `[file:lines]` — `O(?)` / N round trips → target, at `n` = [value]
2. `[file:lines]` — …
3. `[file:lines]` — …
<!-- ════════════════════════════════════════════════════════ -->
```

Then send:
> **Audit complete — queue exhausted.** [N] findings · [Y]/[X] flows · coverage [N]%. Most urgent: [one line]. Unaudited flows and unowned surfaces in `audit_backlog.md`.

---

## Resuming
State lives in the artifact files. Read them in this order and stop as soon as you have the pointer — resuming should cost a few hundred lines, not the whole audit.

1. **`audit_progress.md` first.** The Status block *is* the pointer: phase, flows done X/Y, findings count, last checkpoint. Re-read Project Profile, Scale baseline, and Project Patterns while you are here — every severity call rests on that calibration, and it is short.
2. **Current flows?** Any flow at `🔍 Current` belongs to a wave that died mid-flight — its trace was never merged. Reset every one to `⏳ Pending`; the next wave picks them up.
3. **No current flow → `audit_backlog.md`.** Take the first `⏳ Pending` in queue order; skip `✅ Done`, `⛔ Dead-end`, and `🚫 Excluded`. Nothing pending → check the Coverage Matrix for unowned rows; none left → the queue is exhausted; write the Final Summary.
4. **`audit_traces.md` on demand only, and only by targeted search.** It is the largest artifact and grows without bound. Never read it whole, and never read it to get oriented — steps 1–3 already did that. Grep the one section you need:

```bash
grep -n "Trace — FLOW-042" .artifacts/audit_traces.md   # locate the section
sed -n '120,150p' .artifacts/audit_traces.md              # read only that block
```

Open it when a decision depends on what an earlier flow established: whether this file was already walked, where a shared service terminated, what Cost line the flow hitting this same table recorded.
5. **Findings, same rule.** Grep the Findings Log for the `ISSUE-NNN` or the file path in question. Do not re-read the log end to end.

Never re-derive Phase 0. A filled Project Profile and Project Patterns are authoritative — re-running 0-A/0-B burns a context and risks a second, conflicting baseline.

---

## Project-Level Conventions

### Plans & Artifacts Folder
Place all plan documents and audit artifacts inside a dedicated folder at the project root that is gitignored. The recommended names are `.artifacts/` or `.scratch/` (add to `.gitignore`). Inside it, each run gets its own folder, `reliability/<YYYY-MM-DD>-<scope>/`; a fix run writes into its audit's folder. To resume a run, or to find the audit a fix run reads, use the newest dated folder holding its artifacts; ask when more than one is unfinished. If the folder has a `README.md` index, add the run's line when it starts and set its status when it ends. Delete regenerable dumps (e.g. fallow JSON) once the run ends.

### Sub-Agent Usage
During an audit, **Delegating to Sub-Agents** governs — it is more specific than this convention. Generally: for broad exploration tasks (finding files, understanding file patterns, searching code), use a sub-agent with the minimum-cost model available to avoid context rot and preserve budget for the main task. For large repetitive refactors (e.g., renaming a function across 20+ files, updating the same pattern in many modules), delegate to a sub-agent with clear per-file instructions and a checkpoint after every batch. Verify each batch's output before starting the next.
