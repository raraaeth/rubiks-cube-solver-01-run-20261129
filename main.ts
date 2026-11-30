// main.ts — entry point for the rubiks-cube-solver-01 entry.
//
// Pass 1 gives every cube a moderate pooled scan that stops as soon as a
// cube is at 17 moves: pass 2 does the polishing, and the early stop saves
// about a quarter of pass 1's nodes at identical pass-1 lengths. Pass 2
// spends one shared node pool in round-robin visits over the cubes still
// above the target length, worst cubes first: the first sweep scans cubes
// of 18+ moves at a 36M per-direction cap against a target of 16; later
// sweeps mop up (17-move cubes at 20M, then a deeper 48M sweep against a
// target of 15, then anything still above 15 at 30M). A per-cube ledger
// records every direction already scanned, so no sweep ever re-scans a
// direction an earlier sweep covered. All budgets are node counts and
// every order is fixed, so the run is deterministic and byte-identical
// across runs.
//
// The budgets are sized for wall-clock margin, not just score. The
// phase-1 search in solver.ts was restructured (caller-side bound checks)
// to run roughly 1.3x faster per node at identical node counts, which
// buys back most of the round-7 allocation (850M pool, practice 822,408)
// that previously timed out on the dev grader. The pool here is 750M:
// one full pass takes roughly 28 s on this machine, keeping a safety
// margin under the grader's 60 s wall. (The full 850M pool measures
// ~30.4 s locally — over the self-imposed 30 s sizing — and the last
// 100M of it buys a single one-move improvement on one cube.)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveName, solveDirection, solveFacelets } from './solver.ts';

const PASS1_BUDGET_PER_CUBE = 12_000_000;
const PASS2_POOL = 750_000_000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const texts = new Map<string, string>();
const solutions = new Map<string, number[]>();
for (const id of ids) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  texts.set(id, text);
  solutions.set(id, solveFacelets(text, PASS1_BUDGET_PER_CUBE, Infinity, { targetLen: 17, dirCap: 1_000_000 }));
}

let pool = PASS2_POOL;
const scanned = new Map<string, Set<number>>();
for (const id of ids) scanned.set(id, new Set<number>());

/**
 * Round-robin deep direction scans over the cubes whose length is in
 * [minLen, maxLen] and above target: one fresh direction per visit at the
 * given per-direction cap, capped by the cube's incumbent, stopping at
 * the target. Cubes are served worst-first.
 */
function sweep(minLen: number, maxLen: number, dirCap: number, target: number): void {
  const order = ids
    .filter((id) => {
      const len = (solutions.get(id) as number[]).length;
      return len >= minLen && len <= maxLen && len > target;
    })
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
      if (current.length <= target || current.length < minLen || current.length > maxLen) continue;
      const seen = scanned.get(id) as Set<number>;
      if (seen.size >= 12) continue;
      const v = visits.get(id) as number;
      let di = ((offset.get(id) as number) + v) % 12;
      while (seen.has(di)) di = (di + 1) % 12;
      visits.set(id, v + 1);
      seen.add(di);
      active = true;
      const res = solveDirection(texts.get(id) as string, di, Math.min(dirCap, pool), current.length, target);
      pool -= res.used;
      if (res.sol !== null && res.sol.length > 0 && res.sol.length < current.length) solutions.set(id, res.sol);
    }
  }
}
sweep(18, Infinity, 36_000_000, 16);
if (pool > 0) sweep(17, 17, 20_000_000, 16);
if (pool > 0) sweep(18, Infinity, 48_000_000, 15);
if (pool > 0) sweep(16, Infinity, 30_000_000, 15);

for (const id of ids) {
  const moves = solutions.get(id) as number[];
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
