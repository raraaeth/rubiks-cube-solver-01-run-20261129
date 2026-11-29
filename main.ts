// main.ts — entry point for the rubiks-cube-solver-01 entry.
//
// Pass 1 gives every cube a moderate pooled scan. Pass 2 spends one shared
// node pool in round-robin visits over the cubes still above the target
// length: each visit deep-scans a single direction (rotating per cube) with
// a large per-direction cap, capped by the cube's incumbent and stopping
// at the target. A final sweep repeats the visits against a tighter
// target while pool remains. All budgets are node counts and every order
// is fixed, so the run is deterministic and byte-identical across runs.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveName, solveDirection, solveFacelets } from './solver.ts';

const PASS1_BUDGET_PER_CUBE = 12_000_000;
const PASS2_POOL = 820_000_000;
const DIR_CAP = 36_000_000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const texts = new Map<string, string>();
const solutions = new Map<string, number[]>();
for (const id of ids) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  texts.set(id, text);
  solutions.set(id, solveFacelets(text, PASS1_BUDGET_PER_CUBE));
}

let pool = PASS2_POOL;
/** Round-robin deep direction scans over cubes longer than target. */
function sweep(target: number): void {
  const order = ids
    .filter((id) => (solutions.get(id) as number[]).length > target)
    .sort((a, b) => (solutions.get(b) as number[]).length - (solutions.get(a) as number[]).length || (a < b ? -1 : 1));
  const offset = new Map<string, number>();
  const visits = new Map<string, number>();
  order.forEach((id, i) => { offset.set(id, (i * 5) % 12); visits.set(id, 0); });
  let active = true;
  while (pool > 0 && active) {
    active = false;
    for (const id of order) {
      if (pool <= 0) break;
      const current = solutions.get(id) as number[];
      if (current.length <= target) continue;
      const v = visits.get(id) as number;
      if (v >= 12) continue;
      visits.set(id, v + 1);
      active = true;
      const di = ((offset.get(id) as number) + v) % 12;
      const res = solveDirection(texts.get(id) as string, di, Math.min(DIR_CAP, pool), current.length, target);
      pool -= res.used;
      if (res.sol !== null && res.sol.length > 0 && res.sol.length < current.length) solutions.set(id, res.sol);
    }
  }
}
sweep(16);
if (pool > 0) sweep(15);

for (const id of ids) {
  const moves = solutions.get(id) as number[];
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
