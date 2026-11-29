// main.ts — entry point for the rubiks-cube-solver-01 entry.
//
// Reads every instance under the input directory (i001..i010, each holding a
// cube.txt facelet string), solves each cube with the two-phase solver in
// solver.ts, and writes the move string to <output>/<id>/solution.txt.
//
// The node budget is spent in two passes. Pass 1 gives every cube the same
// moderate share. Pass 2 then splits a larger pool evenly over the cubes
// whose pass-1 solution is still long (>= 18 moves), each re-search capped
// by its current best so it only hunts for something strictly shorter; a
// pass-2 result replaces the pass-1 one only when it is shorter. Every
// share is a fixed node count and every order is fixed, so the whole run
// is deterministic and two runs answer byte-identically.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveName, solveFacelets } from './solver.ts';

const PASS1_BUDGET_PER_CUBE = 24_000_000;
const PASS2_POOL = 540_000_000;
const PASS2_MIN_MOVES = 18;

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
const needy = ids.filter((id) => (solutions.get(id) as number[]).length >= PASS2_MIN_MOVES);
if (needy.length > 0) {
  const share = Math.floor(PASS2_POOL / needy.length);
  for (const id of needy) {
    const current = solutions.get(id) as number[];
    const better = solveFacelets(texts.get(id) as string, share, current.length);
    if (better.length > 0 && better.length < current.length) solutions.set(id, better);
  }
}
for (const id of ids) {
  const moves = solutions.get(id) as number[];
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
