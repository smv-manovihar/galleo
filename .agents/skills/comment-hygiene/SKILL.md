---
name: comment-hygiene
description: >
  Use when asked to clean up, correct, or restructure code comments. Triggers: "the comments are
  useless", "remove the AI slop comments", "our comments lie", "fix the stale comments", "comment
  this code properly", "the docstrings are wrong", "too many comments", "document why not what",
  "the comments just repeat the code", "tag the important comments". Edits comment lines only;
  never changes behavior without approval. Writes `comment_audit.md` and `comment_escalations.md`
  to a gitignored `.artifacts/` or `.scratch/`. Parallelizes by file; orchestrator is the sole
  ledger writer. Not for READMEs, external docs, API reference sites, or logic review.
---

# Comment Hygiene

A comment is a claim the compiler never checks. It costs tokens to read and maintenance to stay
true. It earns those costs only by carrying information not recoverable from the code.

**Load-bearing test.** Delete it mentally. If a competent reader recovers the same understanding
from the code in ~30s, it was noise.

**Order of work, never inverted:** lies → noise → bloat → form. Polishing a comment that should be
deleted is wasted; shortening a wrong comment yields a shorter lie.

One file at a time, checkpoint after each. All state lives in the artifacts, so a fresh session
resumes from the ledger with no handoff.

**Output economy.** Fragments, never prose. One line per finding: `L<n> VERDICT — claim`. Never
paste a rewritten comment into chat (it is in the diff). Never quote a deletion in full; name it
(`4L header restating signature`). Checkpoints are 3 lines. Only escalations get 4 lines each.

---

## What a Comment Must Carry

Before keeping or writing any comment, name which payload it carries. **If you cannot name one, it
is restatement — `DELETE`.** This is the working form of the load-bearing test, and it is the step
that separates real cleanup from pattern-matching.

| Payload | Answers | Keep when |
|---|---|---|
| **Role** | what this code is *for* in the system | not recoverable from the name plus the file's position |
| **Mechanism** | the non-obvious *how*, and why it is correct | the technique is unnamed in the code, or correctness is not visible |
| **Rationale** | why this way and not the obvious way | a reasonable reader would try the obvious way |
| Invariant · contract · safety · security · perf · external ref | see Prefixes | always, and prefixed |

### Restatement vs role vs mechanism

The failure this skill exists to fix is **code translated into English**. It reads like a comment,
passes a spellcheck, and tells you nothing:

```
// Loop through the rows and add each total to the sum.              DELETE - restatement
// Running total feeds the invoice footer; callers render it verbatim.   KEEP - role
// Kahan summation: the float32 line totals drift ~0.5% over 10k rows.   KEEP - mechanism
```

**Restatement** describes the statements. Any comment whose words map one-to-one onto the tokens
below it, or that narrates control flow already visible (`// if the user is an admin, allow it`
above `if (user.isAdmin) allow()`), is restatement regardless of how fluent it is.

**Role** describes the code's job for its neighbors: what depends on this, what it feeds, what
would break upstream or downstream if it vanished. State it once, at the widest scope where it is
true - usually a file header or a doc, rarely inline.

**Mechanism** names the technique and hooks its correctness argument. Name the algorithm or
structure (`two-phase commit`, `Floyd cycle detection`, `double-buffered so readers never observe a
partial swap`) and state the property that makes it work. Do **not** walk through its steps - a
step-by-step mechanism comment is restatement wearing a better hat.

Mechanism earns space only when the technique is recognizable-but-unnamed in the code, when the
correctness argument lives outside the function, or when the obvious-looking simplification would
be wrong. An idiomatic pattern for the language does not need explaining.

---

## Prefixes

**Default: no prefix.** Most good comments are plain sentences. Role, mechanism, and rationale
comments are written bare.

A prefix is reserved for claims whose **significance exceeds their length** - where getting it
wrong breaks something, or where the whole set must be greppable.

| Prefix | Marks |
|---|---|
| `INVARIANT:` | a condition the code depends on, and who relies on it |
| `CONTRACT:` | an obligation on the caller the signature cannot express |
| `SAFETY:` | ordering, locking, reentrancy, or concurrency requirement |
| `SECURITY:` | trust assumption or known gap, and its blast radius |
| `PERF:` | measured constraint and the threshold where it bites |
| `REF:` | external anchor - ticket, RFC section, vendor bug, ADR path |
| `TODO: FIXME: HACK: WORKAROUND: DEPRECATED:` | work is owed - see Markers |

Rules:
- **Never prefix ordinary rationale.** `// WHY:` is not in the vocabulary; a why-comment is just a
  comment. Inflation destroys grep value faster than absence does.
- **One prefix per comment.** Two means two claims: split, or the second is noise.
- **Never invent a prefix** and never stretch one to dress up a weak comment.
- `SECURITY:` and `PERF:` are prefixes when the constraint is permanent, markers when work is owed.
  Marker tags already imply their category; do not stack a prefix on one.
- **Never prefix a comment you have not verified as true.** A prefix promotes apparent authority.
- **Do not prefix:** protected comments, ladder steps, API doc summary lines, file header prose.
- **Consistency is per category, repo-wide.** If you tag one `SECURITY:` claim, every security claim
  you touch gets tagged - a half-tagged category makes `rg 'SECURITY:'` silently incomplete. You are
  not obliged to introduce a category at all; if you do, finish it within the files you edit.

`rg 'SECURITY:|FIXME|HACK:'` is the risk register. `rg 'INVARIANT:|SAFETY:'` is the constraint set.
That is the only reason prefixes exist - if a tag would never be grepped as a set, it is noise.

---

## Verdict Procedure

Per comment, stop at first match.

1. **Protected?** → `SKIP`. Never touch, never count, never report. (`reference/patterns.md`)
2. **True?** Verify against the code it annotates.
   - describes *intended* behavior the code fails to deliver → `ESCALATE(suspected-bug)`.
     **Never rewrite the comment to match the code** - that erases the only evidence of the bug.
   - code moved on, comment left behind → `FIX(drift)`, rewrite to current truth.
   - cannot tell which is authoritative → `ESCALATE(ambiguous)`.
3. **Carries a nameable payload?** No → `DELETE`. Restatement, narration, and translated control
   flow all land here no matter how well written.
4. **Wants to be code?** → `ESCALATE(promote)`. A comment explaining a bad name wants a rename; a
   magic number wants a named constant; a block label wants an extracted function.
5. **Deferred work stated as prose?** → `MARK`.
6. **Longer than the information it carries?** → `COMPRESS`. Run the pass; do not eyeball.
7. **Wrong form, tier, or place - or an elevated claim left untagged, or a prefix on an ordinary
   one?** → `REWRITE`.
8. Else `KEEP`, silently. Never log kept comments.

Steps 5-7 may all apply to one comment. Order: mark, then compress, then place - compressing after
moving means redoing the claim inventory.

**Evidence rule.** No `FIX` or `ESCALATE` without citing the line that contradicts the comment.
Never infer contradiction from a function's name.

### Cheap mechanical checks (run before reasoning)

Dead identifier (comment names a symbol, grep returns nothing) · number disagreement ("retries 3
times" vs `MAX_RETRIES = 5`) · unit/timezone claim vs the literal · return-shape claim ("null on
miss" vs `return []`) · param-name drift · throw claim vs error-value return · nullability claim vs
unchecked optional · unresolvable ticket or URL (flag, never delete the reference) · marker whose
work already exists (stale, delete) · marker gated on a version that already shipped (actionable
now, escalate).

### Delete on sight

**Restatement family** (the bulk of the volume): transliteration (`// set the user name` over
`setUserName(x)`) · narrated control flow (`// if empty, return early`) · comment tokens that are a
subset of the identifiers below · signature echo (`// takes a user, returns a bool`) ·
step-by-step walkthroughs of a mechanism · `Args:`/`@param` blocks restating types in a typed
language · JSDoc type tags in TS · enumerations of the branches or params already visible.

**Everything else**: narration scaffolding (`// First, we...`) · doc on a self-evident name
(`isEven`, `toJSON`) · usage examples a test already covers · 3+ sentences of narrative prose ·
ceremonial labels (`// Constructor`, `// Helper function`) · decoration and ASCII banners ·
self-congratulation (`// magic happens here`) · changelog notes (`// added by X`, `// was: foo()`) ·
commented-out code (delete with VCS, escalate without) · bare `// TODO` with no claim · `// end if`
outside languages that need it.

**Verbosity is never resolved by deleting.** Excess comment volume triggers `COMPRESS`, not
`DELETE`. `DELETE` requires zero surviving claims, not a small one.

**No API exemption.** Declaration files, type modules, and API clients are where doc bloat
concentrates, not where it is excused - a file that is *all* exported surface would otherwise exempt
itself from every ratio rule it most needs. The threshold is looser there (see File-Level Passes),
never absent.

---

## Budgets

One claim is the default. More must earn itself.

**A comment may not be bigger than the thing it explains.** One field gets one line. One function
gets a few. One module gets a short header. A paragraph above a single property is out of
proportion no matter how true it is - the reader is scanning a type, not reading an essay, and the
weight of the comment tells them this field is complicated when it is not.

**Count claims, never lines or characters.** Line counts are a wrap artifact - the same prose is 4
lines at a 95-char wrap and 8 at 55 - and char limits just push authors into terser restatement,
which is still restatement. Unwrap the comment to one string and count assertions.

| Tier | Target | Hard cap |
|---|---|---|
| Field, property, enum member, or type alias | 1 short line, or none | **1 claim** |
| Inline trailing | 1 claim | 1 claim, must not wrap |
| Ladder step | 1 claim | 1 claim |
| Block (`//` above code) | 1 claim | 2 claims |
| Exported function or class doc | 1 claim | 3 claims |
| File header | 2 claims | 5 claims |

- **Auto-triggers into compression** (any one is sufficient, no judgment call):
  - the comment exceeds its tier's claim cap;
  - a **blank `*` separator inside a `/** */` block** - a paragraph break is 2+ claims by
    definition, and on a field it is over cap before you read it;
  - the comment restates a concept documented elsewhere in the file (see File-Level Passes).
- **Counting:** delimiters and blank `*` lines are syntax, not claims. A consecutive `//` run is one
  comment. A clause that only restates the member's name or type is not a claim - it is the thing
  being deleted, so it never counts toward a budget it would justify.

### Small things get small comments

A short comment on a field is fine and often good. A *paragraph* on a field is the problem. Keep it
to one line saying the one thing the type cannot:

- **who writes it** - server-composed, client-owned, read-only in practice
- **coupling to another member** - positional pairing, mutual exclusivity, ordering
- **what absent means**, when `?` is not the whole story
- **a unit, range, timezone, or encoding** not visible in the type
- **an invariant** the field must satisfy that nothing enforces

```ts
/** Server-composed; a save carries `answers` and this key is stripped. */
questions: QaItem[];
```

That is the size of a field comment. Cut it entirely when it only expands the field's name into a
sentence (`/** Section scaffold */` over `outline: OutlineSection[]`), or when it is a **union
gloss** - prose walking through what each literal means (`` `generating` means a run is in
flight ``). The literals already say it, and the gloss rots the next time a member is added.

Rationale for a *design decision* is never a field doc. "Split out of X because sharing cost both
sides" explains the module's shape, not the member it sits above - move it to the file header or
`REF:` an ADR. Same for anything needing a second claim: it is usually a file-wide convention stated
in the wrong place, or a sign the field's type wants a name of its own.
- **Never re-tier to buy budget.** Converting a `//` note into `/** */` for the 8-line cap games the
  budget. Tier is set by what the comment is, never by which cap you would prefer.
- **A wrapped sentence is not multi-line** - it is one wordy claim. Compress it.
- **Multi-line is justified only for:** a cited algorithm, a contract with several distinct caller
  obligations (one line each), a protocol or state-machine invariant, a security/concurrency
  warning. If you cannot name which applies, it is one line.
- **Relocation beats a long comment.** Paragraphs belong in an ADR or ticket, with a pointer left
  behind: `// REF: retry policy and 502 failover window - docs/adr/012-retry-policy.md`. Try
  relocation and promotion *before* granting any exception.
- **Exceptions are logged.** A comment that genuinely cannot fit stays over cap tagged
  `OVER-BUDGET(reason)`. Untagged over-cap is a defect the gate must catch.

### Tiers

**File header** - only when the module's role is not obvious from its path: purpose, boundary,
file-wide invariants. This is where role belongs by default.

**API doc** - the caller's contract, never the implementation. Only what the type system cannot
say: units, ranges, nullability, ownership, side effects, error behavior, concurrency, idempotency,
ordering.

*Naming test.* Write a doc **iff** name plus signature leaves the caller guessing. Name is enough
(`isEven`, `clamp(min, max)`) → no doc, delete one if present. Name cannot carry it (side effects,
throws, units, blocking cost, domain terms) → doc required, and it is `ADD-DOC` if missing on a
complex function. Name is bad and the doc compensates → `ESCALATE(promote)` a rename; a name is
checked at every call site, a doc is read once.

**Block** - one claim above a non-obvious block, carrying its counterfactual. Mechanism and
rationale live here.

**Ladder** - numbered one-liners over a multi-stage procedure. Use **iff** ≥3 stages, the staging
is not already visible in the code, and the reader needs the map. Each line names the stage's
*purpose*, not its statements (`// 2. Open a read-only session - writes bypass the audit log`, not
`// 2. Call openSession()`). Numbering contiguous; renumber when editing. If every stage is one
self-explanatory call, the calls are the ladder - delete it. If extraction is the better answer,
`ESCALATE(promote)` instead.

**Inline trailing** - one surprising token: a magic value, a unit, an off-by-one.

### Writing rules

Lead with the claim; never "This function", "Here we". One idea per comment. Present tense,
declarative, no hedging. Always carry the *because*:
`// Retry 3x - upstream returns 502 during their 04:00 UTC failover.` Cite external anchors wherever
they exist; they are the densest comments in any codebase.

Rot resistance, in order of preference: invariants and rationale > constraints and external refs >
role and mechanism > behavior descriptions > line-by-line walkthroughs. Never restate a value that
lives in code, never describe call sites, never assert an ordering the code does not enforce.

---

## Compression

The common waste is not junk comments - it is a true, load-bearing comment padded to eight lines.
It survives every grep above and costs tokens on every read.

**1. Inventory the claims.** Split into atomic assertions and verdict each *independently*; the
comment as a whole gets no verdict. `KEEP` (names a payload, not recoverable in 30s) · `DROP`
(restates code, type, name, or a constant) · `DEDUPE` (already stated at a wider scope) · `MOVE`
(wrong tier) · `SPLIT` (two ideas fused, re-verdict each).

**2. Strip, in order:** preamble ("This function is responsible for") · meta-talk ("Note that",
"Basically", "As you can see") · hedges ("generally", "should probably" - state the condition or
drop the claim) · transitions ("Then", "Additionally") · restated values · enumerations of the
obvious · mechanism walkthroughs, keeping only the technique name and its correctness hook ·
circular justification · passive→active→verb ("A validation of the payload is performed" →
"Validates the payload" → usually `DROP`, the function is named `validatePayload`).

**3. Rebuild** each surviving `KEEP` in its tier's form, prefixed only if it is an elevated claim.

**4. Gate.** Every `KEEP` claim present in the rewrite - compare against the inventory, not memory;
this is compression's failure mode. No claim strengthened ("usually retries" must not become
"always retries"). Within the hard cap. Nothing new asserted; a rewrite is not a place to add
knowledge. A `KEEP` that will not fit gets relocated or promoted before `OVER-BUDGET` is even
considered.

Do not compress toward a ratio - report it, never target it; an already-tight file comes out
unchanged. Do not compress protected comments, license text, or external anchors. Do not compress a
comment you have not verified as true.

---

## File-Level Passes

**These run on every file, unconditionally, even when no individual comment tripped a trigger.**
This is the gap that lets a bloated file pass: every rule above is per-comment, so a file of twelve
individually-legal docs that say the same thing four times clears them all.

**1. Claim ledger.** After verdicting individual comments, list every surviving claim in the file
with its location. Not the comments - the claims.

**2. Repeated concept.** A claim asserted at 2+ locations is documented **once, at the widest scope
where it is true**, and referenced elsewhere by name. Four fields each explaining that `signature`
is a content fingerprint compared on re-entry is one file-header sentence plus four bare field docs
naming *what* each one fingerprints. The echoes are `DEDUPE`, not `KEEP`.

Same for a shared pattern: when N members follow one convention (client-owned vs server-owned,
read-shape vs write-shape, absent-reads-as-default), state the convention once and let each member
say only which side it is on.

**3. Coverage.** For a declaration or API-surface file, count **documented members / total members**
and **claims per documented member**. Over half the members carrying a doc, or any member carrying
more than one claim, puts **the whole file** into compression - every comment, including ones that
individually passed. For ordinary code, the same applies when comment volume rivals code volume.
Report the numbers; never target them.

**4. Placement.** A claim about the module's architecture sitting on a field, or a field-specific
caveat sitting in the header, is `MOVE`. Rationale for a *design decision* ("split out of
`refinement` because sharing cost both sides") is a file-header or ADR concern, never a field doc -
it explains the shape of the module, not the member it happens to sit above.

### Worked example - a typed declaration file

Twelve interfaces, nearly every field carrying a two-paragraph doc, no individual violation under a
line-based cap. What the passes find:

- **Field docs shrink to one line each**, and the ones that only expand the field name or gloss a
  union's literals go entirely - no claim survives the strip.
- The fingerprint-comparison concept, stated on four separate `signature` fields → one header
  sentence, and each field keeps at most one clause naming *what it fingerprints*.
- The client-owned / server-owned split, restated per interface → one header paragraph naming the
  convention; each interface says which side it is on.
- Migration rationale ("used to carry both, sharing cost both sides") → file header or `REF:` an
  ADR. It is history about the module, not something a caller of the field needs.
- Absent-reads-as-ready semantics, spelled out per optional field → `INVARIANT:` once, at the header.

Net effect is a large reduction with **no claim lost** - which is the test. If the pass deletes
information rather than relocating it, it failed.

---

## Markers

Deferred work arrives as apologetic prose, not labels - and unlabelled it is ungreppable and
invisible. Convert it.

**Detect:** *for now · temporary · we should · eventually · come back to · revisit · TBD ·
placeholder · stub · not great but · quick fix · hack · until X lands · known issue · doesn't
handle · only handles · will break if*.

**Marker vs constraint:** "assumes UTC" is an invariant, not a `TODO`. It is a marker only if there
is work someone could actually do.

| Tag | Means | Must state |
|---|---|---|
| `TODO` | planned, not started | what done looks like |
| `FIXME` | defect in *this* code | the condition where it misbehaves |
| `HACK` | deliberately poor but working | what forced it, what replaces it |
| `WORKAROUND` | external defect | upstream reference (mandatory) |
| `PERF` | performance limit | the threshold where it bites |
| `SECURITY` | gap or trust assumption | the assumption and its blast radius |
| `DEPRECATED` | scheduled for removal | replacement, and version or date |

Never extend the vocabulary. `XXX`, `BUG`, `REVIEW`, `OPTIMIZE`, `REFACTOR`, `TEMP`, `WIP`, `LATER`,
`NB` all collapse into one of these seven. `NOTE:` is not a marker - if no work is implied, drop the
tag and write the comment plainly.

**Grammar:** `TAG(owner|ticket): imperative claim + the condition that makes it matter` - one claim, one line.

```
// FIXME(PLAT-482): returns unfiltered rows - server-side scope check blocked on permissions service
// WORKAROUND(nodejs/undici#3214): retry on ECONNRESET; remove after undici 6.19
// PERF(unassigned): O(n^2) join, fine under 5k rows, degrades past ~20k
```

**Never invent a ticket, owner, version, or date.** A fabricated `(#1234)` looks tracked and is not.
Recoverable from the repo (blame, adjacent reference, linked issue)? Use it. Otherwise
`TAG(unassigned):` plus an escalation entry so a human can file it.

**Stale markers:** work already in the code → `DELETE`. Unresolvable or closed ticket → flag, never
delete the reference. Shipped version gate → actionable now, escalate.

Normalizing prose into clean grammar must not make a real bug look handled. Every `FIXME` and
`SECURITY`, found or created, appears in the run report.

---

## Adding Comments

Only where the code holds a genuine surprise: an upstream bug workaround (cite it) · a deliberate
deviation from the obvious approach (say what was rejected) · a technique whose correctness is not
locally visible · non-obvious ordering, locking, or ownership · a unit/timezone/encoding assumption
invisible in the type · a security check whose removal looks harmless · a hot-path constraint
forbidding an obvious refactor · a role that cannot be inferred from the module's path and name.

Plus two structural additions, each gated by its own tier rule: `ADD-DOC` where the naming test
demands one, and a ladder over a genuinely multi-stage procedure.

Never add a comment answering *what*. Never add one to hit a quota. Never add one you cannot ground
in repo evidence - if you are guessing at the rationale or the mechanism, `ESCALATE(missing-
rationale)`. **An invented rationale is a new lie, and an invented mechanism is a worse one:** it
will be believed by the next reader instead of the code.

---

## Phase 0 - Recon (once)

**Resolve the artifact directory first, before anything else.** Use `.artifacts/` if it exists, else
`.scratch/` if it exists - never create a second one. If neither, create `.artifacts/` at the
project root. Ensure it is ignored (check `.gitignore`, `.git/info/exclude`, and global ignores
before appending, to avoid a duplicate rule), then verify with `git check-ignore -q <dir>`. Still
tracked → **stop and ask**; run state never enters a tracked tree.
Inside it, the run's files go in `comments/<YYYY-MM-DD>-<scope>/`; if the directory has a `README.md`
index, add the run's line when it starts and set its status when it ends. To resume a run, or to find the audit a fix run reads, use the newest dated folder holding its artifacts; ask when more than one is unfinished.

If `comment_audit.md` already exists there, this is a **resume**: read the ledger, jump to the first
`PENDING` row. Do not rebuild the queue or re-scan `DONE` files.

Record in the audit header: languages and doc conventions · typed or untyped (typed forbids
type-restating tags) · VCS present (`git rev-parse`; without it, commented-out code escalates rather
than deletes) · existing comment voice, sampled from 3 well-maintained files, matched not overridden
· which protected patterns from `reference/patterns.md` actually appear here · which prefix
categories are already in use, if any · lint/format/typecheck command.

Then build the ledger, ranked: highest comment-to-code ratio first, then recently machine-generated
files, then public API surfaces, then the rest. Vendored, generated, minified, and dependency
directories are excluded, not listed.

---

## Per-File Loop

1. Read the file whole. Comments are judged in context, never in isolation.
2. Mechanical checks → candidate list.
3. Verdict each comment; name the payload of every survivor.
4. **Run the file-level passes** - claim ledger, repeated concept, ratio, placement. Never skip
   these because the per-comment pass came back clean; that is precisely when they pay.
5. Apply `DELETE`/`FIX`/`MARK`/`COMPRESS`/`REWRITE`/`DEDUPE`/`MOVE`. Queue `ESCALATE` - never act
   on it.
6. **Gate** (all must pass):
   - `git diff -U0` touches comment lines only; zero executable lines changed.
   - Typecheck/lint clean, no new errors.
   - No protected pattern in the diff.
   - Docstring-only bodies still syntactically valid.
   - Every `COMPRESS` passed its own gate; no `KEEP` claim dropped.
   - Every prefix used is in the vocabulary; no elevated claim in this file left untagged in a
     category the repo already uses; no prefix on an ordinary comment.
   - No comment over its tier's claim cap without `OVER-BUDGET(reason)`. Count claims on the
     unwrapped text; do not eyeball line counts.
   - No blank `*` separator survives in a field, property, or type-alias doc.
   - The claim ledger holds no claim at two locations without an `OVER-BUDGET` or `MOVE` decision.
   - No field doc carries a second claim, a paragraph break, or a name expansion.
   - Member coverage recorded, and under threshold or explicitly accepted.
   - Any failure → revert the file, log `BLOCKED` with the reason, move on.
7. Append findings, set the ledger row, checkpoint. The ledger write happens before the next file
   opens, never batched.

```
12/47 DONE src/api/retry.ts - 9 del · 6 cmp · 4 mrk · 3 rw · 2 fix · 1 esc · 1 add · -187L / -104 claims
next: src/api/client.ts (35 pending)
continue / pause / skip-file / show-escalations
```

---

## Parallel Execution

Edits are comment-only and file-local, so the loop parallelizes cleanly. **Default to subagents
above a handful of `PENDING` rows.** The reason is context, not speed: auditing needs the whole file
in context, and one agent walking 40 files accumulates 40 files it no longer needs and makes worse
verdicts by file 20. Subagents keep source out of the orchestrator entirely.

**Orchestrator** (strongest model) owns recon, the ledger as **sole writer**, dispatch, escalation
triage, cross-file dedup, close-out.

**Subagent** (cheaper) owns one file or a small batch. Receives only the context bundle: conventions,
present protected patterns, payload classes, prefix table, budgets, delete-on-sight list,
verification command, its file list. Runs the loop and its own gate, returns a fixed-shape fragment.
Never writes either artifact, never touches an unassigned file, never runs repo-wide commands.

Tiering: recon, triage, close-out, ambiguous verdicts → strongest. Compression, truth verification,
mechanism and doc writing → mid. Delete-on-sight sweeps on simple files → cheapest. Escalate up,
never sideways: a subagent that cannot decide returns `UNSURE` with evidence and stops. It never
guesses to save a round trip and never rewrites a comment it could not verify.

Waves: mark rows `IN-FLIGHT` → dispatch → subagents gate independently → orchestrator commits rows,
appends findings, files escalations, checkpoints once → next wave.

**Never assign one file to two subagents** - the diff is one neither verified. **`IN-FLIGHT` is not
terminal**: on resume every `IN-FLIGHT` row reverts to `PENDING`, because unverified work did not
happen. This is exactly why subagents cannot write the ledger - a crashed subagent that marked
itself `DONE` drops a file from the audit forever.

`BLOCKED` retries once at a higher tier. Twice blocked is an escalation, not a third attempt.
Without subagents the loop runs sequentially; nothing else changes.

---

## Artifacts

Both in the resolved directory. Never the tracked tree, never the repo root, never the source dir.

### `comment_audit.md`

Header: scope, languages and conventions, VCS status, artifact dir, prefix categories in use,
verification command, running totals, last-write timestamp.

Ledger - one row per file; status is the only thing a fresh session needs:

```
| # | file                  | status  | del cmp mrk rw fix esc add | net  |
|---|-----------------------|---------|----------------------------|------|
| 1 | src/api/retry.ts      | DONE    | 9  6  4  3  2  1  1        | -187 |
| 3 | src/db/pool.ts        | BLOCKED | typecheck failed, reverted |    0 |
| 4 | src/db/migrate.ts     | PENDING |                            |      |
```

`PENDING` · `IN-FLIGHT` (dispatched, **not terminal**) · `DONE` (edited and gated) · `BLOCKED`
(gate failed, reverted, reason in cell) · `SKIPPED` · `CLEAN` (read, nothing to change).

Write the row immediately after the gate passes, before the next file opens - a crash mid-file must
leave that file `PENDING`, never half-marked. Never mark ahead of the work, never delete a row,
never rebuild an existing ledger. Nothing about resumption lives in chat.

Findings below the ledger, one line each:

```
L142  DELETE   restatement: narrates the loop bound
L58   COMPRESS 14L→2L; kept 502-on-failover rationale + REF ticket. dropped walkthrough, 3 restatements
L72   COMPRESS 6L→1L; deduped - role already in file header L4
L203  FIX      drift: claims "returns null", returns [] since the pagination change
L88   ESCALATE suspected-bug
L310  ADD      mechanism: 200ms sleep is the upstream rate-limit window
L44   ADD-DOC  syncTenant: CONTRACT side effects + partial-failure
L96   DELETE   doc on isExpired - name is enough
L151  MARK     3L prose → FIXME(PLAT-482); unfiltered rows
L178  MARK     TODO(unassigned) - no ticket recoverable, escalated
L120  REWRITE  SAFETY: on the lock-ordering note (elevated, was bare)
L133  REWRITE  dropped WHY: prefix - ordinary rationale
```

No before/after blocks, no explanations of obvious deletions.

### `comment_escalations.md`

Exactly four lines per item:

```
WHERE   src/auth/session.ts:88
CLAIM   comment: "acquires exclusive lock"; code: shared read lock (L91)
WHY     if the comment states the contract, the lock is a bug; if the code is right, the comment lies
ASK     which is authoritative? [fix comment / file bug / both]
```

`promote` items use the same shape, `ASK` naming the proposed code change.

---

## Never

Most rules above are self-enforcing. These are the ones whose violation is silent:

| Rule | Because |
|---|---|
| Never rewrite a comment to match possibly-buggy code | Destroys the only record of intended behavior |
| Never delete a comment you do not understand | Incomprehension is not evidence of worthlessness |
| Never keep a comment whose payload you cannot name | That is the definition of restatement |
| Never explain a mechanism step by step | Steps are the code; name the technique and its correctness hook |
| Never prefix ordinary rationale, or prefix unverified claims | Inflation destroys grep value faster than absence |
| Never change executable lines | Comment-only skill; code changes go through escalation |
| Never invent a rationale, mechanism, ticket, owner, version, or date | An invented mechanism is believed instead of the code |
| Never delete a ticket, issue, or spec reference | Unrecoverable from code even when the prose around it is junk |
| Never drop a `KEEP` claim while shortening | Compression that loses information is deletion with extra steps |
| Never leave an over-cap comment untagged | Silent exceptions turn a budget into a suggestion |
| Never budget by lines or characters | Lines are a wrap artifact; char caps just buy terser restatement |
| Never write a comment bigger than the thing it explains | Weight signals complexity; a paragraph on one field misreports it |
| Never gloss a union's literals in prose | The literals say it, and the gloss rots the next time a member is added |
| Never skip the file-level passes on a clean file | Twelve individually-legal docs saying the same thing four times pass every per-comment rule |
| Never exempt a declaration or API file from the ratio | An all-exported file would exempt itself from the rule it most needs |
| Never let a subagent write the ledger | A crashed subagent marking itself `DONE` drops a file permanently |
| Never mark `DONE` before the gate passes | A lying ledger skips unaudited files forever |
| Never mass-reformat comment style | Diff noise buries the real fixes |
| Never report `KEEP` verdicts | Silence means fine |

---

## Close-Out

No `PENDING` rows remain →

1. Repo-wide re-grep of the delete-on-sight list, to catch what the per-file pass missed.
2. Re-run dead-identifier and number checks across edited files; an edit elsewhere may have staled a
   comment here.
3. Confirm the aggregate diff is comment-only.
4. Prefix audit: no unknown tags, no category left half-tagged across the files touched, no prefixes
   on ordinary comments.
5. Reconcile: every row terminal, no `IN-FLIGHT` survivors, totals match findings.
6. Report inline: files touched · deletions, split out by restatement vs other · compressions with
   total claim delta (**kept separate** from deletions, since collapsing them hides whether verbosity
   actually fell) · rewrites · lies fixed · docs, ladders, and mechanism notes added · markers
   normalized · prefix counts by category · field docs removed · net claim and line delta · surviving multi-line comments ·
   `OVER-BUDGET` exceptions with reasons · every `FIXME`/`SECURITY` found or created · unassigned
   markers needing tickets · `BLOCKED` files · open escalations.
7. Escalations and `BLOCKED` rows are the deliverable. Surface them; do not bury them under cleanup
   stats. The ledger stays on disk for the next run.