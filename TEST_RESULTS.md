# TEST_RESULTS — rubiks-cube-solver-01-run-20261206

All numbers below were measured locally with the kit's own generator,
scorer and checker (kit `rubiks-cube-solver-01-run-20261206-kit`,
bundle d1b66f22). Node v24 locally; the entry targets the grader's
Node 22 (erasable TypeScript only, standard library only).

## Practice set (kit `practice/`, scored by `program/scorer/score.ts`)

| instance | par | moves | points |
|----------|-----|-------|--------|
| i001 | 16 | 19 | 767.313 |
| i002 | 14 | 20 | 592.000 |
| i003 | 15 | 19 | 698.615 |
| i004 | 14 | 19 | 634.349 |
| i005 | 16 | 19 | 767.313 |
| i006 | 14 | 19 | 634.349 |
| i007 | 16 | 20 | 712.000 |
| i008 | 15 | 18 | 755.556 |
| i009 | 15 | 19 | 698.615 |
| i010 | 15 | 16 | 903.125 |

**Set score: 716,323 / 1,000,000 — passed 1, answered 10/10.**
House baseline (kit `baselines/two-phase`, cubejs two-phase, first
solution ≤ 22) on the same set: **585,405**. This entry beats it by
130,918.

Wall time for the practice run: **25–28 s** of the 60 s cap (this
machine, unloaded). Peak memory: end-of-run RSS **~152 MB** of the
512 MB cap (all tables are generated at startup; the repository ships
none).

## Benchmark: 12 freshly drawn sets (sandbox-sim)

Twelve sets drawn with the kit's own generator (`program/generator`)
from seeds of ours (sha256 of `rubiks-bench-01..12`) — the same code
and scramble distribution the grader uses, different seeds. Each set
was solved by the entry and scored by the kit scorer.

| set | score |
|-----|-------|
| 01 | 797,260 |
| 02 | 786,726 |
| 03 | 734,070 |
| 04 | 777,321 |
| 05 | 736,870 |
| 06 | 761,690 |
| 07 | 755,725 |
| 08 | 750,076 |
| 09 | 740,639 |
| 10 | 770,266 |
| 11 | 745,167 |
| 12 | 751,430 |

Per-set wall was not logged individually for this bench; the whole
12-set bench took ~331 s including set drawing and scoring, and the
last set's solve wall was 29 s. Practice-run walls (25–28 s) and the
earlier 480M bench's max wall (33 s) bound the same range.

**Set score: mean 758,937, median 753,578, min 734,070, max 797,260.**
Instance points (120 cubes): mean 758.9, median 755.6, min 592.0,
max 1000.0. Moves: mean 18.02, median 18, min 15, max 20.

Reference points on the same 120 cubes: the previous run's solver
(360M budget, same architecture) scored mean 732,634; a 600M-budget
variant scored 758,342. This entry matches the 600M figure at a 480M
budget and a shorter wall, after the judge-driven fixes (seam-aware
improvement, completion reserve, tail-miss pruning).

## Determinism

Two runs on the practice set write byte-identical `solution.txt`
files (`diff -r` clean). The search is budgeted purely in expanded
nodes; the program never reads a clock, randomness, or the
environment as a source of variation.

## Independent judge (gpt-6.1-sol, Mode MAX)

- Pass 1: **76/100, NOT READY** — 5 major findings (tail-table miss
  not pruning, endpoint batches discarded at budget exhaustion,
  seam-unaware pruning, shared stage-1 fallback budget, improvement-only
  budget accounting) + 7 minor.
- Fixes applied in `main.ts`: tail-miss pruning, 30% completion
  reserve per depth, seam-aware endpoints + seam-variant completions,
  joint-fixpoint move normalization, separate stage-1 budgets per
  view, cached-optimum lower-bound shortcut, physical input
  validation, non-directory input filtering, corrected parity
  comments, exact node accounting.
- Pass 2: **90/100, READY** — all majors verified fixed; two caveats
  (incomplete merge normalization after commuting rewrites; 1-node
  accounting leak per depth).
- Both caveats fixed (joint fixpoint in `mergeMoves`, exact-budget
  guard in both searches; merge unit check `[3,12,5,14] -> []`
  confirmed by execution).
- Pass 3: **99/100, READY** — both fixes verified correct, no
  remaining defect in scope. Practice and fresh-set numbers above are
  from the final code.

## Honest gap

The final-set winners of the previous run scored ~832,000
(near-God's-optimum WASM solvers, ~16.9 moves at par 15). This entry
averages 18.02 moves on fresh sets (~759,000): about one move per
cube short of that tier. The gap is algorithmic (two-phase
decomposition with a phase-1 depth cap of 12), not packaging: the
entry beats the house baseline by a wide margin and is deterministic
inside the wall on every measured set.
