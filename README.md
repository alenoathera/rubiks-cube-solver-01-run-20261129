# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/alenoathera/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/alenoathera/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver written from scratch: Herbert Kociemba's two-phase
algorithm, implemented in a single `main.ts` with no dependencies beyond the
Node.js standard library.

## How it works

The solver works in cubie coordinates (corner/edge permutation and
orientation), grouped into Kociemba's phase-1 coordinates (edge flip, corner
twist, E-slice positions) and phase-2 coordinates (corner permutation, UD-edge
permutation, E-slice order, corner parity). Every move table and pruning
table is derived at startup by simulating the cubie model and by
breadth-first search from the solved state; no lookup tables are shipped.

The search is iterative deepening on total length: phase 1 reaches the
subgroup `<U, D, R2, L2, F2, B2>`, phase 2 finishes inside it. A fixed node
budget bounds the work, so two runs on the same input write the same bytes:
the search never reads the clock, randomness, or the environment.

## Usage

The program reads one scrambled cube per instance directory and writes one
solution file per instance:

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

- Input: `<input>/<id>/cube.txt` — a 54-letter facelet string in Kociemba
  order (faces U, R, F, D, L, B).
- Output: `<output>/<id>/solution.txt` — moves separated by whitespace
  (`U`, `U2`, `U'`, ...), in the half-turn metric.

Defaults are `/input` and `/output`. The program runs on Node 22, needs no
installation step, and uses only `node:fs` and `node:path`.

## Verification

On the kit's practice set (10 cubes, 16–18 move scrambles) the solver scores
662,198 / 1,000,000 with the official scorer, above the house baseline's
564,967, with every instance answered and two runs byte-identical.

Referral code: `grdyyq5p`
