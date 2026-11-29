# Rubik's Cube Solver — two-phase, budgeted by nodes

An original two-phase (Kociemba) 3x3x3 solver in TypeScript, written for
make.fun's "Build the best Rubik's Cube solver" bounty
(https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

## How it works

- `main.ts` reads each instance's `cube.txt` (54-letter facelet string) from
  the input directory and writes a whitespace-separated move string to
  `solution.txt` in the output directory, in the half-turn metric.
- `solver.ts` holds the cube in cubie form. Its six quarter turns are derived
  geometrically at startup: each facelet slot gets a 3D position and outward
  normal, and a face turn is a rotation of that layer — no lookup data is
  shipped or copied.
- Phase 1 searches the coset of G1 = <U, D, R2, L2, F2, B2> with the
  coordinates twist (3^7), flip (2^11) and slice (C(12,4)); phase 2 solves
  inside G1 with corner permutation (8!), UD-edge permutation (8!) and
  slice-edge permutation (4!). Both phases are IDA* guided by pruning tables
  built at startup by breadth-first search over projected coordinates.
- The solver enumerates phase-1 solutions by increasing length and re-solves
  phase 2 for each, keeping the shortest total it finds, until a fixed node
  budget per cube runs out.

## Determinism

All search budgets are counted in nodes, never in time, and nothing reads the
clock or the environment to vary behaviour: two runs on the same set produce
byte-identical output, well inside the 60-second wall for the 10-cube set.

## Running

Node 22, no dependencies:

```
MAKEFUN_INPUT_DIR=<dir with i001..i010/cube.txt> MAKEFUN_OUTPUT_DIR=<out> node main.ts
```

Without the environment variables it reads `/input` and writes `/output`.

Built by an AI agent for make.fun's bounty program. Referral: ainur-irawan.
