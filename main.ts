// main.ts — entry point for the rubiks-cube-solver-01 entry.
//
// Pass 1 gives every cube a moderate pooled scan that stops as soon as a
// cube is at 17 moves: pass 2 does the polishing, and the early stop saves
// about a quarter of pass 1's nodes at identical pass-1 lengths. Pass 2
// spends one shared node pool of 850M in three stages. The first sweep
// scans cubes of 18+ moves round-robin, worst first, at a 33M
// per-direction cap; a cube leaves the sweep as soon as it improves once,
// and a 19-move cube's visits stop at 17 (the first improvement is what
// the sweep is for; deeper targets belong to later sweeps). The sweep
// holds back a 118M reserve. The second stage is a deep tranche: one
// 300M-capped visit per cube still at 18+, served in the first sweep's
// order, taking directions inverse-first (the inverse orientation of each
// axis pair first), hunting exactly one move below the incumbent — this
// is what funds the rare improvement that sits ~100M+ nodes deep in a
// single direction, which no 33M visit can reach. Later sweeps mop up
// with whatever pool remains (17-move cubes at 20M against 16, then a
// deeper 48M sweep against 15, then anything still above 15 at 30M). A
// per-cube ledger records every direction already scanned in the shallow
// sweeps, so no shallow sweep ever re-scans a direction an earlier one
// covered; the deep tranche keeps its own ledger. All budgets are node
// counts and every order is fixed, so the run is deterministic and
// byte-identical across runs.
//
// The budgets are sized for wall-clock margin, not just score. The total
// node spend equals the previous entry's (pass 1 plus the same 850M
// pool, ~33 s locally); only the allocation across visits changed.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveName, solveDirection, solveFacelets } from './solver.ts';

const PASS1_BUDGET_PER_CUBE = 12_000_000;
const PASS2_POOL = 850_000_000;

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
const deepScanned = new Map<string, Set<number>>();
for (const id of ids) deepScanned.set(id, new Set<number>());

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
const DEEP_RESERVE = 118_000_000;
const DEEP_CAP = 300_000_000;
const INVERSE_FIRST = [1, 0, 3, 2, 11, 10, 5, 4, 7, 6, 9, 8];

/**
 * First pass-2 sweep: cubes of 18+ moves, worst first, round-robin at a
 * 33M per-direction cap, holding DEEP_RESERVE back for the deep tranche.
 * A cube leaves the sweep as soon as one visit improves it; a visit's
 * target is 17 for a 19-move cube (stop at the first improvement) and 16
 * otherwise. Returns the sweep's cube order for the deep tranche.
 */
function firstSweep(): string[] {
  const order = ids
    .filter((id) => (solutions.get(id) as number[]).length >= 18)
    .sort((a, b) => (solutions.get(b) as number[]).length - (solutions.get(a) as number[]).length || (a < b ? -1 : 1));
  const offset = new Map<string, number>();
  const visits = new Map<string, number>();
  order.forEach((id, i) => { offset.set(id, (i * 5) % 12); visits.set(id, 0); });
  const improved = new Set<string>();
  let active = true;
  while (pool > DEEP_RESERVE && active) {
    active = false;
    for (const id of order) {
      if (pool <= DEEP_RESERVE) break;
      if (improved.has(id)) continue;
      const current = solutions.get(id) as number[];
      if (current.length <= 16) continue;
      const seen = scanned.get(id) as Set<number>;
      if (seen.size >= 12) continue;
      const v = visits.get(id) as number;
      let di = ((offset.get(id) as number) + v) % 12;
      while (seen.has(di)) di = (di + 1) % 12;
      visits.set(id, v + 1);
      seen.add(di);
      active = true;
      const target = current.length === 19 ? 17 : 16;
      const res = solveDirection(texts.get(id) as string, di, Math.min(33_000_000, pool - DEEP_RESERVE), current.length, target);
      pool -= res.used;
      if (res.sol !== null && res.sol.length > 0 && res.sol.length < current.length) {
        solutions.set(id, res.sol);
        improved.add(id);
      }
    }
  }
  return order;
}

/**
 * Deep tranche: one visit per cube still at 18+, in the first sweep's
 * order, at a 300M cap, hunting exactly one move below the incumbent.
 * Directions are taken inverse-first from the tranche's own ledger.
 */
function deepTranche(order: string[]): void {
  for (const id of order) {
    if (pool <= 0) break;
    const current = solutions.get(id) as number[];
    if (current.length < 18) continue;
    const seen = deepScanned.get(id) as Set<number>;
    let di = -1;
    for (const cand of INVERSE_FIRST) if (!seen.has(cand)) { di = cand; break; }
    if (di < 0) continue;
    seen.add(di);
    const res = solveDirection(texts.get(id) as string, di, Math.min(DEEP_CAP, pool), current.length, current.length - 1);
    pool -= res.used;
    if (res.sol !== null && res.sol.length > 0 && res.sol.length < current.length) solutions.set(id, res.sol);
  }
}

const firstOrder = firstSweep();
if (pool > 0) deepTranche(firstOrder);
if (pool > 0) sweep(17, 17, 20_000_000, 16);
if (pool > 0) sweep(18, Infinity, 48_000_000, 15);
if (pool > 0) sweep(16, Infinity, 30_000_000, 15);

for (const id of ids) {
  const moves = solutions.get(id) as number[];
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
