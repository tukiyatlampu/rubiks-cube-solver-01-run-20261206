# GATE-EVIDENCE — rubiks-cube-solver-01-run-20261206

Requirement-by-requirement evidence against the kit's RULES.txt
(`rubiks-cube-solver-01-run-20261206-kit`, bundle d1b66f22).
Verified locally 2026-12-06; the entry is NOT yet pushed or submitted.

## Checklist

| # | Requirement (RULES.txt) | Evidence |
|---|--------------------------|----------|
| 1 | `main.ts` at repo root, Node 22, JS/TS only, nothing installed | `main.ts` (47,523 bytes), erasable TypeScript, `node:fs`/`node:path` only. Runs as `node main.ts` locally (Node v24; same type-stripping). |
| 2 | Every instance answered in stated format (`/output/<id>/solution.txt`, UTF-8, ≤1024 bytes, moves space-separated) | Kit scorer on practice: `passed 1, answered 10/10`. Longest output 66 bytes. Every answer verified to solve its cube in-program before writing; unverified answers fall back to the verified stage-1 answer. |
| 3 | One run, ≤60 s wall for the whole set | Practice walls 25–28 s; 12 fresh sets max 29 s (last set), 480M-budget bench max 33 s. Peak RSS ~152 MB of 512 MB. |
| 4 | Two executions write the same bytes (deterministic) | Two practice runs byte-identical (`diff -r` clean). Search budgeted purely in expanded nodes; no clock, randomness, or env-as-variation reads. |
| 5 | Score: 200 + 800·min(1, par/moves)² per instance; score = 1000 × mean | Practice 716,323 (kit scorer). Fresh-set mean 758,937 over 120 cubes. See TEST_RESULTS.md. |
| 6 | Reward needs score strictly above house baseline two-phase 1.0.0 | Baseline on this practice set: 585,405 (measured with kit baseline). Entry: 716,323 (+130,918). |
| 7 | Repo ≤1 MiB total; size = file bytes + path bytes (starter-identical files count 0) | Total package **62,701 bytes** (main.ts 47,523 + TEST_RESULTS.md 4,329 + GATE-EVIDENCE.md 3,772 + prompt.txt 3,125 + README.md 2,829 + LICENSE 1,065 + .makefun/owner.json 58). Far under 1,048,576. |
| 8 | No environment secrets; everything run is in the repo | No secrets used. No network, no reads outside `/input`, no env reads except `MAKEFUN_INPUT_DIR`/`MAKEFUN_OUTPUT_DIR` (harness-provided paths). `list_secrets` for this competition returns `secrets: []`, `env_secrets: false`; RULES.txt disqualifies code read from a secret — none is used. |
| 9 | Entry fee: free | `get_entry_fee` → "sets no entry fee: it is free to enter". |
| 10 | Schedule: opens 2026-12-06T00:00Z, deadline 2026-12-08T00:00Z; final drand round 34628412 | Kit `competition.yaml` verified. Midpoint 2026-12-07T19:00 WIB is the submit target (parent handles submit). |
| 11 | Judge quality gate (skill: 2-pass critique ≥95) | gpt-6.1-sol Mode MAX: pass 1 76/100 NOT READY → fixes → pass 2 90/100 READY → final fixes → pass 3 **99/100 READY**, no remaining defect in scope. |

## Panel judge

- Judge: gpt-6.1-sol (SolAPI) Mode MAX, three passes, 2026-12-06.
- Pass 1 found 5 majors + 7 minors; all 5 majors fixed in code and
  re-verified (tail-miss pruning, completion reserve, seam-aware
  improvement, separate stage-1 budgets, budget accounting).
- Pass 3 verified the final two fixes (joint-fixpoint move
  normalization; exact node accounting) and scored 99/100 READY.

## Known limits (honest)

- The solver is two-phase with a phase-1 depth cap of 12: fresh-set
  mean 758,937 vs the previous run's winners at ~832,000
  (near-optimal WASM solvers). About one move per cube short of that
  tier; see TEST_RESULTS.md "Honest gap".
- Usage rows for the build session are not yet in `muse.db`
  (0 rows for agent `5f04f4e7-21cb-405e-9c28-99c33ee8ac5b` while the
  session is still running; sibling sessions show exactly one
  aggregated row each after completion). The parent must re-export
  `~/.makefun/muse-usage-rubiks-cube-solver-01-run-20261206.jsonl`
  after this session ends, before bundling.
