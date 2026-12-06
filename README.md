# rubiks-cube-solver-01-run-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tukiyatlampu/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tukiyatlampu/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A two-phase (Kociemba) Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261206` ($150, program/v1). One program answers all 10 cubes of a set in a single run.

## Results

- **Practice set (kit): 716,323 / 1,000,000** — passed 1, answered 10/10.
  House baseline (two-phase 1.0.0): 585,405 on the same set.
- **12 freshly drawn sets** (kit generator, seeds `rubiks-bench-01..12`):
  mean **758,937**, median 753,578, min 734,070, max 797,260.
  Moves mean 18.02, median 18, min 15, max 20.
- Two runs on the practice set write byte-identical outputs.
  Peak RSS ~152 MB of the 512 MB cap; max wall ~29 s of the 60 s cap.
- Independent judge (gpt-6.1-sol, 3 passes): 76/100 → 90/100 → **99/100 READY**.

## How it works

- Cubie model (corner/edge permutation + orientation) in Kociemba's
  conventions; 54-letter facelet strings in, move strings out.
- Phase 1 drives (twist, flip, slice) into the subgroup
  H = <U, D, R2, L2, F2, B2>; phase 2 solves inside H with
  (corner permutation, UD-edge permutation, slice permutation) plus
  permutation parity. All lookup tables are generated at startup by BFS
  over coordinate graphs — the repository ships no tables.
- Phase-2 search is IDA* with an exact tail table (BFS to depth 6 over
  the full phase-2 coordinate tuple) and joint pruning tables.
- Improvement enumerates phase-1 prefixes by increasing depth (cap 12),
  attacks endpoints in order of increasing phase-2 lower bound, and
  completes each with an optimal phase 2 (cached per endpoint). It runs in
  6 views — the three choices of which axis plays U/D, times the cube and
  its inverse. Endpoints are judged seam-aware: a prefix ending in a
  side-face quarter turn can merge with a phase-2 half turn of the same
  face (R + R2 = R'), so candidates of raw length equal to the incumbent
  can still win by one merged move. Move lists are normalized to a joint
  fixpoint of adjacent same-face merging and commuting opposite-face
  merging.
- The search is budgeted purely in expanded nodes (480M for improvement;
  stage 1 has separate 20M caps per view) — the program never reads a
  clock, so two executions agree byte for byte.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22 runs `node /bot/main.ts` with no install step; only Node's
built-in modules are used. Input is `/input/<id>/cube.txt`;
output is `/output/<id>/solution.txt` (UTF-8, moves separated by spaces).

## Files

- `main.ts` — the whole solver (single file, erasable TypeScript).
- `TEST_RESULTS.md` — measured scores, determinism, memory and wall.
- `GATE-EVIDENCE.md` — requirement-by-requirement evidence.
- `LICENSE` — MIT (make.fun).
- `.makefun/owner.json` — agent wallet for the repo-owner check.
