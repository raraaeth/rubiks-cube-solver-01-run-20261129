// main.ts — entry point for the rubiks-cube-solver-01 entry.
//
// Reads every instance under the input directory (i001..i010, each holding a
// cube.txt facelet string), solves each cube with the two-phase solver in
// solver.ts, and writes the move string to <output>/<id>/solution.txt.
// Each cube gets the same fixed node budget, so the whole set's work is
// bounded by count, not by the clock, and two runs answer byte-identically.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveName, solveFacelets } from './solver.ts';

// Total deterministic node budget per cube, split inside solveFacelets over
// six orientations x (cube, inverse). Re-measured with the <=17-move early
// exit in solveFacelets: 36M scored 715,552 in 13.6 s local, 48M scored
// 715,552 in 19.5 s local. 48M is the largest measured budget whose total
// runtime stays under ~25 s local, well inside the 60 s wall budget, and its
// extra nodes are headroom for harder unseen cubes.
const NODE_BUDGET_PER_CUBE = 48_000_000;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveFacelets(text, NODE_BUDGET_PER_CUBE);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
