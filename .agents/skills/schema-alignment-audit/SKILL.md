---
name: schema-alignment-audit
description: >
  Use when asked to audit how data shapes agree (or don't) across DB → server → wire → client.
  Triggers: "audit our schema alignment", "backend and frontend types don't match", "are we
  losing data in the API", "why is this payload so big", "find dead fields", "check our API
  contracts", "is the DB the source of truth", "find backward-compat cruft". Traces every
  contract hop by hop, queued by criticality. Outputs `schema_backlog.md`, `schema_traces.md`,
  `schema_progress.md`. NEVER edits code or migrations. Do NOT use for DB performance tuning,
  index design, auth/permission review, runtime failure handling (that is app-reliability-audit),
  or how states look (that is uiux-audit).
---

# Schema Alignment Audit Skill

## Core Philosophy
Audit **contracts, not files**. A contract is one data shape crossing a boundary, traced end to end: `DB column → server model → serializer/DTO → wire payload → client type → client read site`. Bugs live in the joints, not the layers — a nullable column read as required, a `numeric` flattened to float, a field the UI stopped reading two quarters ago and the server still hydrates.

Most individual mismatches are **symptoms**. The disease is a broken truth chain: the same shape authored by hand in three places with nothing forcing agreement. Diagnose the chain first (Phase 0), then every finding either points back to it or is genuinely local.

**Scope: the shape, not the behavior.** This skill asks whether a field means the same thing — type, nullability, units, encoding — at every hop, and whether it has a durable home. What the app *does* when a call fails (timeouts, retries, swallowed errors, client error states, cache invalidation) is `app-reliability-audit`; how a state looks is `uiux-audit`. A suspect that belongs there gets one line under **Watch** in the Final Summary, not a rated finding.

**Coverage is total; order is by criticality.** Every contract in the app gets a queue row, and the queue runs P0 first — so a paused audit has already covered the shapes that carry money, grades, PII, and auth.

The audit runs in **waves**: up to 5 independent contracts traced at once by sub-agents, merged by the orchestrator, and **checkpointed once per wave** (see **Delegating to Sub-Agents**). No fixed cap — it proceeds until the contract queue is exhausted or you pause. State lives entirely in the three artifact files, so a fresh session continues from where the last left off.

The audit supports two modes: **checkpoint mode** (pauses after each wave, waits for `continue`) and **continuous mode** (auto-proceeds and pipelines waves). Reply `continuous` at any checkpoint to switch, or `checkpoint` to switch back.

## Output Economy
Write for a reader who scans. Artifacts and chat both use dense fragments, not prose; structure carries the meaning.
- Severity emoji leads every finding heading and checkpoint row: 🔴 HIGH · 🟠 MED · 🟡 LOW.
- `-` bullets with a **bold label** first for parallel facts; numbered lists for ordered steps. One line per bullet.
- Findings: the fixed shape in **Finding Template**. No restated code, no paragraph of reasoning.
- Aligned fields are **not** listed — one count line (`Aligned: 14/19`). Only verdicts ≠ OK get a row.
- Never paste a payload, type definition, or migration into an artifact. Cite `path:line`.
- Chat at a checkpoint: the checkpoint block in 2-D, nothing more. Don't paste the artifact back.
- Fill a template field or omit it; don't write "N/A because…".

---

## What Counts as a Contract
One data shape crossing one boundary, traced through every hop it touches. A route's request and response are **one** contract. Tracing half a contract is an audit failure.

| Hop | Layers | Ends when |
|---|---|---|
| **DB** | migration / schema → column type, nullability, constraint, default | the column's durable definition |
| **Server** | ORM model or struct → service write / read path | the value enters or leaves the serializer |
| **Wire** | serializer / DTO / validator → declared contract (OpenAPI, GraphQL, proto) or undeclared payload | the payload leaves the server |
| **Client** | API client → client type → parse / mapping | the value lands in a typed object |
| **Consumer** | every read site (render, compute, re-submit) and every write site (form, optimistic patch) | the last place the field is used |

**Boundary kinds:** HTTP routes (admin and internal included) · GraphQL fields · RPC methods · event / queue topics · webhook payloads · form submits · job writes a screen later reads.

A hop you cannot read (generated artifact with no input in the repo, external consumer) is marked **unreachable** in the trace, never skipped silently.

---

## Evidence Rules (non-negotiable)
1. **Two ends or no finding.** Never assert a mismatch from one side. Read the producer *and* the consumer, or mark the finding `unverified` and name the file you couldn't reach.
2. **Dead is a claim about the whole world.** Before calling a field dead, check: client read sites, server write sites, tests/fixtures, and non-repo consumers (mobile builds, analytics/warehouse jobs, partner integrations, saved exports). If any consumer is outside this repo, severity caps at MED and confidence is `low`.
3. **Generated files are evidence, not truth.** If a type is generated, the mismatch is upstream. Cite the generator input, not the artifact.
4. **Don't grade intent.** A shim may be deliberate policy. Report the cost and the removal condition; don't assume it's an accident.
5. **Runtime beats reading.** If a coercion or truncation is ambiguous, say what one-line check would settle it (a sample row, a live payload) rather than guessing.
6. **Presence isn't persistence, persistence isn't enforcement.** A field appearing in a model or validator is not proof anything stores it — find the write path. A column existing is not proof the shape holds — find the constraint. State which of the two you actually verified.

---

## Phase 0 — Learn the Project First (Mandatory)

### 0-A. Map the Truth Chain
Where is each shape authored, and what forces the layers to agree? Record in **Truth Chain** (`schema_progress.md`):

```
DB         <migration tool / path>
Server     <ORM models | hand-written structs>   ← generated from DB? Y/N
Wire       <OpenAPI/GraphQL/proto | undeclared>  ← generated from server? Y/N
Client     <generated client | hand-written types> ← generated from wire? Y/N
Validation <where inbound payloads are checked; derived or hand-written>
Rating     generated | partial (N hand-maintained hops) | unenforced
Drift gate CI check exists? Y/N
```
Every hand-maintained hop is a `TRUTH` finding candidate, opened once here — not repeated per contract.

### 0-B. Record Conventions
Casing at each hop, null-vs-absent policy, date/time and money representation, enum encoding, error envelope, pagination shape, id type. Record in **Conventions**. These are the yardstick; deviations become findings instead of taste arguments.

### 0-C. Harvest Static Signals (JS/TS repos)
Dead fields hide in dead types, and one repo-wide pass gives leads before you trace a single contract. Read-only.

```bash
npx fallow                                           # unused files / exports / types / class members + cycles
npx fallow audit --format json --quiet 2>/dev/null   # machine-readable, for agents and scripts
```

**Exit codes:** `0` and `1` both mean the run **succeeded** (`1` = findings exist). Only `2` is a real error, reported as a JSON envelope on stdout. Record the counts in **Static Signals**.

An unused type or export is a **lead** toward a `DEAD` or `MIS-phantom` field — never the finding itself. Evidence Rule 2 applies in full, including the non-repo consumers a static tool cannot see, and Rule 3 applies to generated types (an unused generated type points at its generator input). Tool absent, non-JS repo, or exit `2` → record `Static signals: unavailable ([reason])` and continue.

### 0-D. Build the Contract Inventory — Full Coverage
The audit is not done until every boundary is owned by a contract. Inventory from both sides, then reconcile.

1. **Server side** — every registered route, resolver, RPC method, topic producer, webhook receiver, and job that writes something a screen reads.
2. **Client side** — every API client call, form submit, subscription, and topic consumer.
3. **Storage side** — every table / collection, for the reverse sweep (Phase 3).

**Reconcile into the Coverage Matrix** (`schema_backlog.md`). Mismatches are leads, often findings:
- **Server boundary with no client caller** — dead route, external-only consumer, or removed UI. Resolve which in one line; dead but still mounted is a `DEAD` finding.
- **Client call with no matching boundary** (or a method/path mismatch) — `MIS-phantom`; that call fails every time.
- **Table no contract reads** — a reverse-sweep lead.

Contracts discovered mid-audit are inserted at their tier position (0-E) with a Coverage Matrix row.

### 0-E. Rank by Criticality
Tier = the highest row the contract matches. The queue runs P0 first.

| Tier | The contract... |
|---|---|
| **P0** | carries money, points, grades, PII, or auth / permission fields; or is a write that finalizes or cannot be undone |
| **P1** | is any other write; or a read on the core journey |
| **P2** | is a secondary read, list, or search; or an admin / config shape |
| **P3** | is static, rarely used, or internal-only |

Within a tier: hand-maintained hop > generated · high-traffic > rare · known-buggy > quiet. Record a one-line tier reason per contract. Re-tier in place as `P1 (was P2: <reason>)` when tracing reveals more.

### 0-F. Phase 0 Checkpoint
Stop in both modes — the yardstick and the queue are the user's to contest:
```
**Phase 0 done** — truth chain: partial (2 hand-maintained hops) · drift gate: none
- **Queue:** 41 contracts · P0 7 · P1 14 · P2 15 · P3 5
- **Coverage:** server boundaries 38/38 · client calls 44/44 · tables 22 (sweep at close)
- **Static signals:** unused types 41 · unused exports 111
**Top 5:** C1 POST /orders · C2 GET /orders · …
Reply **continue**, or reorder / exclude contracts first.
```

---

## Phase 1 — Initialize `schema_backlog.md`

Create before tracing any contract. The contract queue plus the coverage ledger.

```markdown
# Schema Audit — Backlog

## Contract Queue
_Sorted by tier, then hand-maintained → traffic → known-buggy._
| ID | Tier | Status | Contract | Hop path | Tier reason |
|----|------|--------|----------|----------|-------------|
| C1 | P0 | ⏳ Pending | POST /orders | `orders` → `models/order.py` → `schemas/order.py` → `types/order.ts` → `OrderForm` | money, finalizing write |

Status: ⏳ Pending / 🔍 Current / ✅ Done / ⛔ Unreachable / 🚫 Excluded (reason required)

## Coverage Matrix
| Boundary | Kind | Contract ID(s) | Note |
|---|---|---|---|
| `POST /orders` | route | C1 | |
| `orders.placed` | topic | C9 | |
| `GET /legacy/export` | route | — | no client caller → `SA-12` |

Coverage: server boundaries N/N · client calls N/N
```

**Mutation Rules:**
| Section | Rule |
|---|---|
| Contract status | Move from ⏳ → 🔍 → ✅ (or ⛔ / 🚫). Never delete entries. |
| Discovered contracts | Insert as ⏳ Pending at their tier position; IDs stay unique, not sequential. |
| Tier | Re-tier in place as `P1 (was P2: reason)` and move the row. |
| Coverage Matrix | Every newly found boundary gets a row. `—` only with a note naming an `SA-NN` or an exclusion reason. |

---

## Phase 1.5 — Initialize `schema_traces.md`

Per-contract field tables, one section per contract (see **Contract Trace Template**).

```markdown
# Schema Audit — Contract Traces
```

---

## Phase 1.75 — Initialize `schema_progress.md`

```markdown
<!-- FINAL SUMMARY prepended here on completion -->

# Schema Audit — Progress

## Status
| Field | Value |
|---|---|
| Phase | Phase 0 / Auditing wave N (`C1`, …) / ⏸️ Checkpoint / Reverse sweep / ✅ Queue exhausted |
| Contracts done | X / Y (P0 a/b · P1 a/b · P2 a/b · P3 a/b) |
| Coverage | server boundaries N/N · client calls N/N · tables swept N/N |
| Findings | N (🔴 HIGH N · 🟠 MED N · 🟡 LOW N) |
| Last checkpoint | after wave N |

## Truth Chain
_(0-A block)_

## Conventions
- Casing per hop · null-vs-absent · date/time · money · enums · error envelope · pagination · id type

## Static Signals
- `fallow` run [date] · unused types N · unused exports N · raw: `.artifacts/fallow.json`
- Verified / dismissed as false positive: N / N

## Findings Log
_(Append-only. Findings reference contract IDs linked from schema_traces.)_
```

### Mutation Rules
| Section | Rule |
|---|---|
| Status | Overwrite at every checkpoint |
| Truth Chain / Conventions | Fill once; overwrite with `*(revised)*` if corrected |
| Findings Log | Append only. Add `**Updated:**` line if severity escalated or blast radius changed. |

---

## Phase 2 — Execution Loop

One wave at a time; checkpoint after each. Repeat until the queue is empty or the user pauses.

**2-A. Select next wave** — build it from the front of the queue in `schema_backlog.md` per **Contract waves**. Never skip a pending higher-tier contract for a lower one. Mark every contract in the wave `🔍 Current`, then dispatch.

**2-B. Trace the contract** — each sub-agent traces its unit hop by hop through every row of **What Counts as a Contract**, reading only the files on the path — never a whole directory. The orchestrator turns the raw field table into a verdict table in `schema_traces.md` (see **Contract Trace Template**), applying **The Eight Dimensions**. A `—` in the **db** column is never left bare: it resolves to `derived` (and then: does the client treat it read-only?) or to an `ORIGIN` finding. Same for a value that names a blob path or a non-authoritative store.

**2-C. Write findings** — each verdict ≠ OK that survives the Evidence Rules goes to the Findings Log (see **Finding Template**), its ID linked in the trace's verdict column. A newly found boundary goes into `schema_backlog.md` as `⏳ Pending` at its tier position, with its Coverage Matrix row.

**2-D. Checkpoint** — no fixed budget; checkpoint at natural boundaries so the run is pausable and resumable. Triggers:
```
wave merged (every hop traced)    → CHECKPOINT (wave done)
last contract of a tier done      → CHECKPOINT + tier line (P0 done: N findings, worst: ...)
3 consecutive unreachable         → CHECKPOINT (mark ⛔ Unreachable)
user pause / context long         → CHECKPOINT
contract queue empty              → Phase 3 (reverse sweep + Final Summary)
```
The queue is not exhausted while a Coverage Matrix row reads `—` with no finding or exclusion note — add the missing contract first.

At every checkpoint: flush all three files; update the Coverage line; mark the wave's contracts `✅ Done` (or `⛔ Unreachable`); set Status `⏸️ Checkpoint`; emit the checkpoint block. In **checkpoint mode**: stop and wait for the user. In **continuous mode**: auto-proceed to the next wave (loop back to 2-A; see **Pipelining**).

**Checkpoint block:**
```
**Checkpoint — wave 2 done** — P0 3/7 · total 3/41 · coverage 92%
- C1 POST /orders [P0] — 🔴 2 HIGH · 3 MED · 1 LOW (SA-04…SA-09)
- C3 PATCH /orders/:id [P0] — clean
**Top:** SA-07 — money serialized as float, written back on update
**Next wave:** C2 GET /orders, C4 GET /orders/:id [P0]
Reply **continue**, or `continuous` to auto-proceed, or resume from `schema_backlog.md`.
```

---

## Delegating to Sub-Agents

One contract is an independent, read-only, hop-by-hop trace — the delegable unit here. Fan out the tracing; keep the verdicts. Parallelism is the default, not an optimization: every dispatch below goes out as **one message carrying every sub-agent call**, so they run concurrently.

### The one hard rule
**The orchestrator is the sole writer of `schema_backlog.md`, `schema_traces.md`, and `schema_progress.md`.** Sub-agents return structured text and never open an artifact file. Concurrent writers corrupt the ledger, and the ledger is the only thing that makes a paused audit resumable.

### Delegate
| Work | Shape | Agent |
|---|---|---|
| Trace one contract, db → server → wire → client → consumer | one sub-agent per contract | `schema-tracer` |
| "Every read site of field `X`", "every write path touching `Y`" (Evidence Rules 1–2) | one sub-agent, questions batched | `audit-lookup` |
| Enumerate the columns of a table group (Phase 3 sweep) | one sub-agent per table group | `audit-lookup` |
| Check a `fallow` unused-type list against real imports (0-C) | one sub-agent for the whole list | `audit-lookup` |
| Locate migrations, generated clients, validator definitions (0-A) | one sub-agent | `audit-lookup` |
| Inventory one side — server boundaries, client calls, tables (0-D) | one sub-agent per side, in parallel | `audit-lookup` |

### Never delegate
- **0-A truth chain rating and 0-B conventions** — the yardstick every later verdict is measured against. Derive them yourself or the verdicts are unanchored.
- **Tiering (0-E) and Coverage Matrix reconciliation** — sub-agents list boundaries; the orchestrator assigns tiers and decides what an unmatched boundary means.
- **Verdicts, severity, and confidence** — sub-agents report what each hop *says*; the orchestrator decides `MIS` / `ORIGIN` / `DEAD` and rates it. An agent that saw one contract cannot judge systemic, and Rule 4 (don't grade intent) needs the whole picture.
- **The Phase 3 sweep diff** — delegating column *lists* is fine; diffing them against the union of surfaced fields needs the full map in one context.
- **Checkpoint decisions, artifact writes, the Final Summary.**

### Phase 0 recon wave
Open Phase 0 with one dispatch: locate migrations, generated clients, and validators (0-A), plus one inventory agent per side (0-D). Start `fallow` in the background in the same turn; its unused-type check goes out the moment the output lands. Rate the truth chain and record conventions (0-A, 0-B) yourself from what the locate agent returns. Tier and reconcile (0-E, Coverage Matrix) only once every recon agent has returned.

### Contract waves
A **unit** is one contract, or one **cluster**: contracts sharing one serializer / DTO or one client type (a list and its detail on the same model). A cluster goes to one sub-agent so the shared hop is read once and reported once; it counts as one unit.

1. **Build** — scan the queue front to back and take up to 5 units, so P0 finishes before P1 starts. A cluster pulls its members forward with it.
2. **Mark** every contract in the wave `🔍 Current` **before** dispatch.
3. **Dispatch** one `schema-tracer` per unit, all in one message, each with its assignment (see **Dispatch**).
4. **Merge** in **queue order, not completion order** — artifacts stay deterministic across runs.
5. **Verify** (see **Trust, then verify**). Read-site and write-path lookups raised while verifying go to one `audit-lookup` per wave, batched.
6. **Write** verdict tables and findings, insert discovered contracts, then one checkpoint for the wave.
7. A sub-agent that fails or returns nothing → set that contract back to `⏳ Pending` with the reason. Never strand a contract at `🔍`.

Fewer pending units than a wave, or no sub-agents available → trace in the orchestrator; nothing else changes.

### Pipelining
**Continuous mode only.** Dispatch wave N+1 the moment wave N's sub-agents have all returned, then merge and verify wave N while N+1 runs. Contracts discovered or re-tiered while merging wave N join wave N+2 at the earliest. Checkpoint mode does not pipeline: the pause after each wave is the user's review point.

### Dispatch
Routine prompts live in project agents: the rules, the trace, and the exact return shape. A dispatch carries **only the assignment** — the parts that change per unit.
- `schema-tracer` — Sonnet, read-only. REF: `.claude/agents/schema-tracer.md`
- `audit-lookup` — Haiku, read-only; every lookup row above, questions numbered and batched. REF: `.claude/agents/audit-lookup.md`

Never restate an agent's rules or return shape in the prompt; to change them, edit the agent file. Agent types unavailable on this host → paste the agent file's body above the assignment.

```
Unit: C1 · POST /orders [P0]
Truth chain: [db → server → wire → client · hand-maintained hops]
Conventions: [casing per hop · null-vs-absent · date + money encoding · id type]
Cluster: none | [other contracts sharing this DTO / client type]
```
```
Scope: client/src, server/src, scripts/
Questions:
1. Every read site of `order.legacy_ref`
2. Every write path touching `orders.gift_note`
```

### Trust, then verify
Evidence Rule 1 does not relax because a sub-agent did the reading. Before any HIGH reaches the Findings Log, open both cited ends yourself. A returned row with no `file:line` on both sides is a lead, not evidence — verify it or send it back. MED and LOW can be taken on report; spot-check them.

---

## The Eight Dimensions

**ORIGIN · does the field have a durable home** — ask this *before* asking whether the types agree. Four directions, all four checked:
- **Accepted but not persisted** — client sends it, server's validator accepts it, no write path stores it. Silently discarded; the user thinks they saved. Always HIGH: a save that reports success and loses the value is worse than a rejection.
- **Read but not stored** — wire returns it, no column backs it. Legitimate if computed/derived — then confirm the client treats it read-only. If the client can *edit* a derived field, that's HIGH.
- **Stored but unreachable** — column exists, no contract surfaces it. Found by the reverse sweep (Phase 3), not by tracing.
- **Stored somewhere else** — the value's real home is a cache, blob column, another service, a config file, or hardcoded. Name the actual store; "the DB" may not be where it lives.

Then: **presence ≠ enforcement.** Grade the home, don't just confirm it — typed column with constraints · typed column, no constraint · JSON/blob column with no schema · schemaless collection with no validator · denormalized copy in an analytical store. Anything below a constrained column means the server, not the DB, is holding the invariant — record that and check the server actually does.

**Multi-store:** where a field lives in several stores, name which one is authoritative and which are derived. A write against a derived copy is a finding regardless of whether the types line up.

**MIS · misalignment**
nullability (nullable column ↔ non-optional type; `?` vs `| null` vs absent) · required/optional inverted between create and update · type width (int64→JS number, `numeric`→float, uuid→string with no format check) · enum drift (values in DB not in client union; no fallback branch) · date/time (naive vs tz-aware, epoch vs ISO, date vs datetime) · casing/naming drift with no mapper · phantom fields the client sends or reads that the wire never had · shape drift (single vs array, object vs id, wrapped vs bare) · defaults applied at one hop only.

**LOSS · data loss / corruption**
fields dropped in a mapper (spread + rename, `pick`, manual DTO missing a column) · precision/scale loss (decimal→float, bigint→number, microseconds→seconds) · tz dropped on the way in or out · `PUT`/full-object update clobbering fields the client never loaded · partial-update semantics missing (can't distinguish "set null" from "don't touch") · lossy enum/union fallback to a default that then gets written back · silent coercion in validators (`""`→null, `"0"`→0, truthy strings) · encoding/collation truncation at write · optimistic client state overwriting authoritative server fields · array order or dedup lost on round-trip.

**PAYLOAD · excessive content**
response fields no client reads (measure it — cite the read site count) · unbounded collections with no pagination or cap · nested expansion the caller didn't ask for · blobs/base64/HTML/raw markdown inline instead of a URL · server-internal fields leaked (audit columns, internal ids, flags, soft-delete columns) · duplicated data in the same document (embedded copy + reference) · full-object refetch where a delta or single field would do · per-row hydration to render a list of names · no field selection / sparse fieldset support on a wide resource · over-posting from the client (whole entity sent for a one-field edit).

**COMPAT · backward-compatibility marks**
paired old/new fields both populated · `v1`/`v2`/`_new`/`_old`/`legacy_` names · `@deprecated` with no removal date or owner · aliasing in the serializer to keep an old key alive · tolerant reads accepting three shapes for one field · version branches in client parsing · dual-write to two columns/tables · feature-flagged shapes where the flag is now permanently on/off · migration backfill code still shipping after the backfill finished.
For each: **removal condition** (what must be true to delete it) and whether it's now met.

**DEAD · dead fields**
column written never read · column read never written (always default) · wire field with zero client read sites · client type field never rendered or submitted · enum member with no producer · endpoint/param with no caller · fixture-only fields. Apply Evidence Rule 2.

**TRUTH · source-of-truth gaps**
shape hand-authored at ≥2 hops · client types hand-written against a generated or declared wire · validation rules duplicated (DB constraint, server validator, client validator) and already divergent · no schema/contract artifact at all · migration applied with no corresponding contract change · generated file edited by hand · no CI drift gate · seed/fixture data that no longer satisfies current constraints.

**HANDLING · the contract each side enforces**

| | Server | Client |
|---|---|---|
| input | validate at the boundary with one schema; reject unknown fields where it matters; constraints match the DB | client validation derived from the same schema, not a hand copy |
| output | one error envelope shape; status codes match the envelope; no stack / internal leak | parses the envelope it actually receives; validates responses where the hop is hand-maintained |
| writes | partial update distinguishes "set null" from "absent"; concurrency token issued where updates race | sends only changed fields; echoes the token |
| lists | pagination contract declared (cursor / total / has_more), max page size | consumes the declared contract; never infers the end from length |
| evolution | additive changes; unknown-field tolerance on read | ignores unknown fields; never breaks on a new enum member |
| types | one nullability story | no `any` / `unknown` cast or non-null assertion that erases the contract at the boundary |

Out of scope here, note under **Watch**: swallowed errors, missing loading / error states, retries, timeouts, cache invalidation — those are `app-reliability-audit`.

---

## Severity Rubric

| Severity | Condition |
|---|---|
| 🔴 **HIGH** | Data is lost, corrupted, or written back wrong; a write silently fails or clobbers; a PII / money / auth field leaks or mismatches; an unbounded payload that will fall over at real scale. |
| 🟠 **MED** | A shape mismatch that breaks a real read path (crash on null, unparsed error envelope, phantom field read as required); compat cruft with a met removal condition; over-fetch with measurable cost; a hand-maintained hop on an active contract. |
| 🟡 **LOW** | Dead field, cosmetic naming drift, tidy-up with no user-visible effect. |

**Nothing is HIGH because it's ugly. Nothing is LOW because it's old.**

**Tier is not severity**: a contract's tier sets audit order; each finding is still rated by this rubric. A LOW on a P0 contract stays LOW.

**Systemic upgrade**: the same mismatch on 3+ contracts with no shared cause → escalate one level and state the contracts. When one TRUTH finding causes them, rate it instead and mark each dependent `symptom-of`.

**External consumer cap**: a finding that depends on a consumer outside the repo caps at MED, confidence `low` (Evidence Rule 2).

---

## Finding Template

```markdown
### 🔴 HIGH · SA-07 · LOSS · confidence: high
`C1` [P0] · Wire → Client · systemic: no

- **Where:** db `orders.total_amount numeric(12,2)` → `api/schemas/order.py:41` → `web/src/types/order.ts:12`
- **What:** Decimal serialized via float(); client re-sends the float on update
- **Why:** cents drift, then written back — DB is silently corrupted, not just displayed wrong
- **Fix:** serialize as string; parse to a decimal type client-side · symptom-of: SA-01
```
- **Meta line:** contract [tier] · hops involved (DB / Server / Wire / Client / Consumer) · `systemic: yes (C1, C4)` or `no`.
- **Where** is the path, not a sentence. **What** is the mechanism. **Why** is the consequence to a user or to the data, never a restatement of What. **Fix** is one line, no code.
- Add `symptom-of: <id>` when a TRUTH finding is the real cause; `blast: <n> call sites` when it reaches wider than the traced contract; `unverified: <file you couldn't reach>` under Evidence Rule 1.

---

## Contract Trace Template

```markdown
### 🔍 Trace — C1 [P0]: POST /orders
db `orders` → `api/models/order.py` → `api/schemas/order.py:31` → `web/src/types/order.ts:12` → `OrderForm.tsx`

| field | db | server | wire | client | verdict |
|---|---|---|---|---|---|
| total_amount | numeric(12,2) | Decimal | number | number | MIS-precision `SA-07` |
| gift_note | — | accepted | string | string | ORIGIN-discarded `SA-08` |
| tax_rate | jsonb.meta | dict | number | editable input | ORIGIN-unenforced `SA-09` |
| coupon_code | — | — | absent | string (required) | MIS-phantom `SA-10` |
| legacy_ref | varchar null | str? | str? | unread | DEAD? `SA-11` |

**Aligned:** 14/19 · **Unreachable:** `partner_meta` (external consumer)
**Home:** typed + constrained 12 · typed, no constraint 4 · JSON blob 2 · derived 1
```

---

## Phase 3 — Close Out (queue exhausted or user stops)

**3-A. Reverse sweep (bottom-up).** The contract trace only finds fields something asks for; now go the other way. Queue exhausted → sweep **every** table / collection; user stopped early → sweep only those the audited contracts touched and list the rest as `unswept`. For each table, diff its columns against the union of fields the contracts surfaced. Every unsurfaced column is one of:
1. **internal / audit** — fine; note and move on
2. **surfaced by a contract still in the queue**
3. **genuinely orphaned** — `ORIGIN-unreachable`, usually LOW; HIGH if something writes it, nothing reads it, and a feature appears to depend on it

One line per column, grouped, under `## Reverse Sweep` in `schema_traces.md`. Skip nothing silently; an unexplained column is the cheapest place a whole missing contract hides.

**3-B. Final Summary.** Prepend to the top of `schema_progress.md`:

```markdown
<!-- ════════════════════════════════════════════════════════ -->
## ⛔ FINAL SUMMARY

Reason: Queue exhausted / User ended
Contracts done: Y / X · P0 a/b · P1 a/b · P2 a/b · P3 a/b
Coverage: server boundaries N/N · client calls N/N · tables swept N/N · unowned: [boundaries or none]

### Health: 🔴 Data at risk / 🟠 Drifting / 🟡 Moderate / 🟢 Aligned
_(one paragraph: truth-chain rating, worst finding, most pervasive dimension, isolated vs. systemic)_

### Counts
🔴 HIGH N · 🟠 MED N · 🟡 LOW N · **Total N**
By dimension: ORIGIN N · MIS N · LOSS N · PAYLOAD N · COMPAT N · DEAD N · TRUTH N · HANDLING N

### Systemic
1. `SA-NN` — the TRUTH finding most findings hang off · N dependents

### Do First
1. `SA-NN` — one clause
2. `SA-NN` — one clause
3. `SA-NN` — one clause

### Watch
- unverified: `SA-NN` — the one check that settles it
- out of scope: [suspect] → `app-reliability-audit` / `uiux-audit`
<!-- ════════════════════════════════════════════════════════ -->
```
No recommendations section, no roadmap — that is the fix skill's job. Then send:
> **Audit complete — queue exhausted.** [N] findings · [Y]/[X] contracts · coverage [N]%. Most urgent: [one line]. Unaudited contracts and unowned boundaries in `schema_backlog.md`.

---

## Resuming
State lives in the artifact files. Read them in this order and stop as soon as you have the pointer — resuming should cost a few hundred lines, not the whole audit.

1. **`schema_progress.md` first.** The Status block *is* the pointer: phase, contracts done X/Y, findings count, last checkpoint. Re-read the Truth Chain and Conventions while you are here — every verdict rests on that yardstick, and it is short.
2. **Current contracts?** Any contract at `🔍 Current` belongs to a wave that died mid-flight — its trace was never merged. Reset every one to `⏳ Pending`; the next wave picks them up.
3. **No current contract → `schema_backlog.md`.** Take the first `⏳ Pending` in queue order; skip `✅ Done`, `⛔ Unreachable`, and `🚫 Excluded`. Nothing pending → check the Coverage Matrix for unowned rows; none left → Phase 3.
4. **`schema_traces.md` on demand only, and only by targeted search.** It is the largest artifact and grows without bound. Never read it whole, and never read it to get oriented — steps 1–3 already did that. Grep the one section you need:

```bash
grep -n "Trace — C14" .artifacts/schema_traces.md   # locate the section
sed -n '120,150p' .artifacts/schema_traces.md          # read only that block
```

Open it when a decision depends on what an earlier contract established: whether a shared DTO was already traced, how a sibling contract encoded the same field.
5. **Findings, same rule.** Grep the Findings Log for the `SA-NN` or the field name. Do not re-read the log end to end.

Never re-derive Phase 0. A filled Truth Chain is authoritative — re-rating it risks a second, conflicting yardstick.

---

## Project-Level Conventions

### Plans & Artifacts Folder
Place all plan documents and audit artifacts inside a dedicated folder at the project root that is gitignored. The recommended names are `.artifacts/` or `.scratch/` (add to `.gitignore`). Inside it, each run gets its own folder, `schema/<YYYY-MM-DD>-<scope>/`; a fix run writes into its audit's folder. To resume a run, or to find the audit a fix run reads, use the newest dated folder holding its artifacts; ask when more than one is unfinished. If the folder has a `README.md` index, add the run's line when it starts and set its status when it ends. Delete regenerable dumps (e.g. fallow JSON) once the run ends.

### Sub-Agent Usage
During an audit, **Delegating to Sub-Agents** governs — it is more specific than this convention. Generally: for broad exploration tasks (finding files, understanding file patterns, searching code), use a sub-agent with the minimum-cost model available to avoid context rot and preserve budget for the main task. For large repetitive refactors (e.g., renaming a function across 20+ files, updating the same pattern in many modules), delegate to a sub-agent with clear per-file instructions and a checkpoint after every batch. Verify each batch's output before starting the next.
