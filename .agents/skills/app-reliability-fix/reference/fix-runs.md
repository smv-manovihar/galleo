# Fix Runs: Run Branch, Lane Worktrees, Commits

Run procedure for `app-reliability-fix`. The same procedure lives in `uiux-fix` and `schema-alignment-fix` `reference/fix-runs.md`; change all three together. The orchestrator runs every command here. A lane's `fixer` runs only `git add` / `git commit` inside its own worktree. Never push.

## Run branch
Every fix run happens on a throwaway branch in its own **run worktree**, so each wave is one revertible commit and the user gets one clean commit at the end. Everywhere the skill says "main tree", it means this run worktree. Never `git switch` or commit in the user's checkout: another session can switch it mid-run, and a wave commit then lands on the wrong branch.

1. **Pre-flight** — `git status --porcelain` in the user's checkout. Dirty → ask whether those edits belong in the run; never stash for them. If yes ("commit them and merge into your fix"), copy them into the run worktree after step 2 and commit them there as the run's first commit; the final squash folds them in. They never become a commit of their own on any branch.
2. **Start (before wave 1)** — `git worktree add -b lane/app-reliability-fix-run ../<repo>.worktrees/run HEAD`, then `npm ci` in each package the checks need. Every later command runs there. Record it in the plan header: `Run: lane/app-reliability-fix-run in ../<repo>.worktrees/run from <branch>@<sha>`. The Phase 2 message names it, so approval covers it.
3. **After each green wave** — one tracking commit: `git add -- <the wave's files>`, then `git commit -m "wave N: FIX-004 FIX-002 FIX-006"`. Tracking ids belong here; this branch is squashed away. Never `git add -A` — deploy files and stray edits must not ride along.
4. **Revert one fix** — `git revert --no-commit <its lane commit>`, then the same for every later fix in its lane that builds on it, newest first; tracking commit `revert FIX-NNN`. Lane branches stay until the final commit for exactly this.

## Lane worktrees
Every lane gets its own worktree, so its fixer can edit, check, and commit fix by fix without seeing another lane's half-applied work.

1. **Create** — one per lane, from the run branch tip, outside the repo so the main tree's tooling never globs it:
   `git worktree add -b lane/app-reliability-fix/w<N>-<lane> ../<repo>.worktrees/w<N>-<lane> HEAD`
   Manage worktrees yourself rather than through a sub-agent tool's automatic isolation: removal must unlink dependency links first (step 5), and automatic cleanup does not.
2. **Dependencies** — `npm ci` in each package the lane's checks need (preferred). Linking `node_modules` to the main checkout is faster; if you do, record every link in the Execution Log. Copy any gitignored config the checks read (e.g. `.env`); never commit it.
3. **Dispatch** — the lane assignment names the worktree and branch; the fixer edits, runs its scoped checks, and commits each fix there as `<fix id> <title>`.
4. **Merge back** — per lane, in Waves & Lanes order: `git cherry-pick --no-commit <run-tip>..lane/app-reliability-fix/w<N>-<lane>` into the main tree. Conflict → two lanes overlapped: `git cherry-pick --abort`, flag it, regroup that lane into the next wave. Wave verification runs on the merged main tree — the integrated result is what ships.
5. **Remove** — after the wave's tracking commit: unlink every dependency link **first**: `cmd /c rmdir "<link>"` (Windows junction, never `/s`) or `rm "<link>"` (symlink, never `-r`). `git worktree remove --force` and `rm -rf` follow links and delete the main checkout's real dependencies. Then `git worktree remove <wt>`, and confirm the main checkout's `node_modules/.bin` still exists. Keep the lane branch.

Checks that touch shared external state — a dev database, Redis locks, fixed ports, a running dev server — never run in a worktree: parallel runs collide. They stay in the orchestrator's main-tree wave verification.

## Resume
1. Plan header names a run branch → work in its run worktree (`git worktree list`); if it is gone, recreate it from the run branch (`git worktree add ../<repo>.worktrees/run <run branch>`).
2. A worktree still present for an `🔧 In-flight` lane → its commits are the lane's state: `git -C <wt> log --oneline <run-tip>..`. Fixes with a commit → merge back (step 4) and verify; fixes without → `Pending`. Then remove it (step 5).
3. `git worktree list` and `git branch --list 'lane/app-reliability-fix/*'` find anything orphaned; clean worktrees with step 5.

## Final commit
At finalize, or when the user asks to commit a paused run:
1. Show the proposed message; commit only on the user's yes.
2. In the run worktree: `git reset --soft <sha>` (the run's start, from the plan header), so every wave commit and any user-edits commit fold into one.
3. Unstage deploy / infra files (helm charts, k8s manifests, terraform) — they never ride with app commits (see AGENTS.md, Git & Commits). Leave them uncommitted and name them in the walkthrough, beside the `Infra (flagged, not fixed)` list: one row per infra finding with what is wrong and the values or template change that would fix it.
4. Commit on `lane/app-reliability-fix-run`, then delete every `lane/app-reliability-fix/*` branch — only once the squash commit exists. Keep the run branch and its worktree: the user merges it into their branch.

Message — the repo's template (load `caveman-commit` when present):
```
<type>(<scope>): <what the commit achieves>      ≤50 chars, cap 72

<Area>:
- <one behaviour change per line>; <why, only if not obvious>

Migration: / Env: / BREAKING CHANGE:     only when they apply
```
- **Subject** = the outcome, never a comma list of areas. Bundled unrelated work leads with the main change ("…, plus X follow-ups").
- **Body** — area headings only when 2+ areas changed. One bullet per behaviour change, as many as there are; no file lists, mechanisms, or restated constants. A small change is subject only.
- **No plan bookkeeping** — no `FIX-NNN`, `ISSUE-NNN`, wave or lane names, "per the plan". Describe the change itself.
- **No AI attribution** — no `Co-Authored-By`, no "Generated with". End at the last content line.
- **One commit** for the whole run unless the user asks to split.
