// solver.ts — a two-phase (Kociemba) 3x3x3 solver, written from scratch for this entry.
//
// Method: the cube is held in cubie form (corner/edge permutations + orientations). Phase 1
// searches the coset space of the subgroup G1 = <U, D, R2, L2, F2, B2> with the coordinates
// twist (3^7), flip (2^11) and slice (C(12,4)); phase 2 solves inside G1 with the coordinates
// corner permutation (8!), UD-edge permutation (8!) and slice-edge permutation (4!). Both
// phases are IDA* driven by pruning tables that are built at startup by breadth-first search
// (nothing is shipped as data: the tables live only in memory). Phase-1 solutions are
// processed the moment the search reaches them, phase-2 results are memoized per search, and
// every finished solution is passed through a reducer that merges same-face neighbours and
// commutes same-axis turns to expose further merges (both rewrites preserve the exact cubie
// effect). Each cube is attacked from six orientations (every face in the U role) and from
// the inverse cube, with later searches capped by the best solution found so far: they only
// hunt for something strictly shorter. All budgets are counted in search nodes, never in
// time, so two runs of the program produce byte-identical answers.
//
// The cube's notation (facelet order, corner/edge numbering, move numbering) follows the
// competition's subject definition: faces U R F D L B, corners URF UFL ULB UBR DFR DLF DBL
// DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR, move = face * 3 + power (0 quarter
// clockwise, 1 half, 2 quarter counter-clockwise).

// ---------------------------------------------------------------------------
// Facelet layout of the subject cube (definitional tables).
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
const f9 = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;

const CORNER_FACELET: number[][] = [
  [f9('U', 9), f9('R', 1), f9('F', 3)], [f9('U', 7), f9('F', 1), f9('L', 3)],
  [f9('U', 1), f9('L', 1), f9('B', 3)], [f9('U', 3), f9('B', 1), f9('R', 3)],
  [f9('D', 3), f9('F', 9), f9('R', 7)], [f9('D', 1), f9('L', 9), f9('F', 7)],
  [f9('D', 7), f9('B', 9), f9('L', 7)], [f9('D', 9), f9('R', 9), f9('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [f9('U', 6), f9('R', 2)], [f9('U', 8), f9('F', 2)], [f9('U', 4), f9('L', 2)], [f9('U', 2), f9('B', 2)],
  [f9('D', 6), f9('R', 8)], [f9('D', 2), f9('F', 8)], [f9('D', 4), f9('L', 8)], [f9('D', 8), f9('B', 8)],
  [f9('F', 6), f9('R', 4)], [f9('F', 4), f9('L', 6)], [f9('B', 6), f9('L', 4)], [f9('B', 4), f9('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ---------------------------------------------------------------------------
// Cubie cube and its moves. The six quarter turns are derived geometrically:
// every facelet slot gets a 3D position and an outward normal on the cube
// (x = R, y = U, z = F); a clockwise turn of a face, seen from outside, is a
// -90 degree rotation about that face's outward normal applied to the layer.
// ---------------------------------------------------------------------------

export interface Cubie {
  cp: number[]; co: number[];
  ep: number[]; eo: number[];
}

function solvedCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** a after b: the cubie permutation/orientation of doing b's turn on a. */
function multiply(a: Cubie, b: Cubie): Cubie {
  const cp = new Array<number>(8), co = new Array<number>(8);
  const ep = new Array<number>(12), eo = new Array<number>(12);
  for (let i = 0; i < 8; i++) { const s = b.cp[i]; cp[i] = a.cp[s]; co[i] = (a.co[s] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const s = b.ep[i]; ep[i] = a.ep[s]; eo[i] = (a.eo[s] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// Position (x, y, z) and normal of each of the 54 facelet slots.
const SLOT_POS: number[][] = [];
const SLOT_NOR: number[][] = [];
{
  const put = (pos: number[], nor: number[]): void => { SLOT_POS.push(pos); SLOT_NOR.push(nor); };
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) put([c - 1, 1, r - 1], [0, 1, 0]);   // U
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) put([1, 1 - r, 1 - c], [1, 0, 0]);   // R
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) put([c - 1, 1 - r, 1], [0, 0, 1]);   // F
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) put([c - 1, -1, 1 - r], [0, -1, 0]); // D
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) put([-1, 1 - r, c - 1], [-1, 0, 0]); // L
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) put([1 - c, 1 - r, -1], [0, 0, -1]); // B
}
const NOR_CODE = (n: number[]): number =>
  n[0] === 1 ? 0 : n[0] === -1 ? 1 : n[1] === 1 ? 2 : n[1] === -1 ? 3 : n[2] === 1 ? 4 : 5;
const SLOT_AT = new Map<number, number>();
for (let s = 0; s < 54; s++) {
  const p = SLOT_POS[s];
  SLOT_AT.set((((p[0] + 1) * 3 + (p[1] + 1)) * 3 + (p[2] + 1)) * 6 + NOR_CODE(SLOT_NOR[s]), s);
}

/** Rotate vector v by q quarter turns of -90 degrees about the +axis (0=x, 1=y, 2=z). */
function rotQ(v: number[], axis: number, q: number): number[] {
  let [x, y, z] = v;
  for (let i = 0; i < (q & 3); i++) {
    if (axis === 0) { const t = y; y = z; z = -t; }
    else if (axis === 1) { const t = x; x = -z; z = t; }
    else { const t = x; x = y; y = -t; }
  }
  return [x, y, z];
}

// Per face: rotation axis, layer coordinate on it, quarter turns for one clockwise turn.
const FACE_AXIS = [1, 0, 2, 1, 0, 2];
const FACE_LAYER = [1, 1, 1, -1, -1, -1];
const FACE_Q = [1, 1, 1, 3, 3, 3];

/** Destination slot of every facelet under one clockwise quarter turn of `face`. */
function quarterDest(face: number): number[] {
  const axis = FACE_AXIS[face], layer = FACE_LAYER[face], q = FACE_Q[face];
  const dest = new Array<number>(54);
  for (let s = 0; s < 54; s++) {
    const p = SLOT_POS[s];
    if (p[axis] !== layer) { dest[s] = s; continue; }
    const p2 = rotQ(p, axis, q), n2 = rotQ(SLOT_NOR[s], axis, q);
    const key = (((p2[0] + 1) * 3 + (p2[1] + 1)) * 3 + (p2[2] + 1)) * 6 + NOR_CODE(n2);
    dest[s] = SLOT_AT.get(key) as number;
  }
  return dest;
}

// Maps from a cubie's home facelet set to its index.
const CORNER_BY_SET = new Map<string, number>();
const EDGE_BY_SET = new Map<string, number>();
for (let j = 0; j < 8; j++) CORNER_BY_SET.set(CORNER_FACELET[j].slice().sort((a, b) => a - b).join(','), j);
for (let j = 0; j < 12; j++) EDGE_BY_SET.set(EDGE_FACELET[j].slice().sort((a, b) => a - b).join(','), j);

/** Read the cubie form of a facelet-content array (content[slot] = home slot of the sticker there). */
function cubieFromContent(content: number[]): Cubie {
  const c = solvedCubie();
  for (let i = 0; i < 8; i++) {
    const slots = CORNER_FACELET[i];
    const home = slots.map((s) => content[s]);
    const j = CORNER_BY_SET.get(home.slice().sort((a, b) => a - b).join(',')) as number;
    c.cp[i] = j;
    for (let n = 0; n < 3; n++) {
      const hf = (home[n] / 9) | 0;
      if (hf === 0 || hf === 3) { c.co[i] = n; break; }
    }
  }
  for (let i = 0; i < 12; i++) {
    const slots = EDGE_FACELET[i];
    const home = slots.map((s) => content[s]);
    const j = EDGE_BY_SET.get(home.slice().sort((a, b) => a - b).join(',')) as number;
    c.ep[i] = j;
    c.eo[i] = FACES[(home[0] / 9) | 0] === EDGE_COLOR[j][0] ? 0 : 1;
  }
  return c;
}

/** The 18 moves as cubie turns: MOVES[face * 3 + power]. */
export const MOVES: Cubie[] = [];
for (let face = 0; face < 6; face++) {
  const dest = quarterDest(face);
  const content = new Array<number>(54);
  for (let s = 0; s < 54; s++) content[s] = s;
  for (let p = 0; p < 3; p++) {
    const next = new Array<number>(54);
    for (let s = 0; s < 54; s++) next[dest[s]] = content[s];
    for (let s = 0; s < 54; s++) content[s] = next[s];
    MOVES.push(cubieFromContent(content));
  }
}

export function applyMoves(c: Cubie, moves: number[]): Cubie {
  let out = c;
  for (const m of moves) out = multiply(out, MOVES[m]);
  return out;
}

export function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

/** Parse a 54-letter facelet string into cubie form, or null when it names no cube. */
export function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>(), seenE = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const want = s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(want);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b), o = 0;
    if (j < 0) { j = EDGE_COLOR.indexOf(b + a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// Coordinates. Phase 1: twist, flip, slice. Phase 2: corner permutation,
// UD-edge permutation, slice-edge permutation.
// ---------------------------------------------------------------------------

export function getTwist(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
export function getFlip(c: Cubie): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) CNK[n].push(k > n ? 0 : k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k]);
}
const comb = (n: number, k: number): number => (k < 0 || k > n || n < 0 ? 0 : CNK[n][k]);

/** Combination index of the positions the four slice edges (cubies 8..11) occupy. */
export function getSlice(c: Cubie): number {
  let idx = 0, k = 0;
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) { k++; idx += comb(i, k); }
  return idx;
}
function slicePositions(idx: number): number[] {
  const pos: number[] = [];
  let rest = idx;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (comb(p + 1, k) <= rest) p++;
    pos.unshift(p);
    rest -= comb(p, k);
  }
  return pos;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(p: number[]): number {
  let rank = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[p.length - 1 - i];
  }
  return rank;
}
function permUnrank(rank: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out: number[] = [];
  let r = rank;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (r / f) | 0;
    r -= k * f;
    out.push(avail.splice(k, 1)[0]);
  }
  return out;
}
export function getCornPerm(c: Cubie): number { return permRank(c.cp); }
export function getUdEdgePerm(c: Cubie): number { return permRank(c.ep.slice(0, 8)); }
export function getSlicePerm(c: Cubie): number { return permRank(c.ep.slice(8, 12).map((e) => e - 8)); }

// ---------------------------------------------------------------------------
// Move and pruning tables, built once at startup. Pruning tables are exact
// BFS distances in projected coordinate spaces, hence admissible heuristics.
// ---------------------------------------------------------------------------

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495;
const N_CORN = 40320, N_UDEDGE = 40320, N_SLICEP = 24;
const SLICE_HOME = 494; // getSlice of the solved cube: positions {8, 9, 10, 11}
const ALL_MOVES: number[] = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

let twistMove: Uint16Array, flipMove: Uint16Array, sliceMove: Uint16Array;
let cornMove: Uint16Array, udMove: Uint16Array, slicePMove: Uint16Array;
let prunTS: Int8Array, prunFS: Int8Array, prunTF: Int8Array, prunCP: Int8Array, prunUE: Int8Array;
let tablesReady = false;

function cubeForTwist(t: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; sum += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function cubeForFlip(f: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = f % 2; sum += c.eo[i]; f >>= 1; }
  c.eo[11] = sum % 2;
  return c;
}
function cubeForSlice(s: number): Cubie {
  const c = solvedCubie();
  const pos = slicePositions(s);
  const inPos = new Set(pos);
  let sliceCubie = 8, udCubie = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = inPos.has(i) ? sliceCubie++ : udCubie++;
  return c;
}
function cubeForCornPerm(r: number): Cubie {
  const c = solvedCubie();
  c.cp = permUnrank(r, 8);
  return c;
}
function cubeForUdEdge(r: number): Cubie {
  const c = solvedCubie();
  const p = permUnrank(r, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function cubeForSlicePerm(r: number): Cubie {
  const c = solvedCubie();
  const p = permUnrank(r, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i] + 8;
  return c;
}

function coordMoveTable(size: number, rep: (n: number) => Cubie, read: (c: Cubie) => number, moves: number[]): Uint16Array {
  const table = new Uint16Array(size * moves.length);
  for (let n = 0; n < size; n++) {
    const c = rep(n);
    for (let mi = 0; mi < moves.length; mi++) table[n * moves.length + mi] = read(multiply(c, MOVES[moves[mi]]));
  }
  return table;
}

/** Exact BFS distances over pairs (a, b); index = b * nA + a. */
function bfsPair(nA: number, nB: number, startA: number, startB: number,
  moveA: Uint16Array, moveB: Uint16Array, stride: number): Int8Array {
  const size = nA * nB;
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  const start = startB * nA + startA;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = cur % nA, b = (cur / nA) | 0;
    const d = dist[cur] + 1;
    const aRow = a * stride, bRow = b * stride;
    for (let mi = 0; mi < stride; mi++) {
      const nxt = moveB[bRow + mi] * nA + moveA[aRow + mi];
      if (dist[nxt] < 0) { dist[nxt] = d; queue[tail++] = nxt; }
    }
  }
  return dist;
}

export function buildTables(): void {
  if (tablesReady) return;
  twistMove = coordMoveTable(N_TWIST, cubeForTwist, getTwist, ALL_MOVES);
  flipMove = coordMoveTable(N_FLIP, cubeForFlip, getFlip, ALL_MOVES);
  sliceMove = coordMoveTable(N_SLICE, cubeForSlice, getSlice, ALL_MOVES);
  cornMove = coordMoveTable(N_CORN, cubeForCornPerm, getCornPerm, G1_MOVES);
  udMove = coordMoveTable(N_UDEDGE, cubeForUdEdge, getUdEdgePerm, G1_MOVES);
  slicePMove = coordMoveTable(N_SLICEP, cubeForSlicePerm, getSlicePerm, G1_MOVES);
  prunTS = bfsPair(N_TWIST, N_SLICE, 0, SLICE_HOME, twistMove, sliceMove, 18);
  prunFS = bfsPair(N_FLIP, N_SLICE, 0, SLICE_HOME, flipMove, sliceMove, 18);
  prunTF = bfsPair(N_TWIST, N_FLIP, 0, 0, twistMove, flipMove, 18);
  prunCP = bfsPair(N_CORN, N_SLICEP, 0, 0, cornMove, slicePMove, 10);
  prunUE = bfsPair(N_UDEDGE, N_SLICEP, 0, 0, udMove, slicePMove, 10);
  tablesReady = true;
}

// ---------------------------------------------------------------------------
// Search. A single node counter budgets all work; nothing reads the clock.
// ---------------------------------------------------------------------------

let nodes = 0;
let nodeLimit = 0;
let origin: Cubie = solvedCubie();
let best: number[] | null = null;
let bestLen = 0;
const path1: number[] = [];
const path2: number[] = [];

function moveOk(m: number, prev: number): boolean {
  if (prev < 0) return true;
  const f = (m / 3) | 0, pf = (prev / 3) | 0;
  if (f === pf) return false;
  if (f % 3 === pf % 3 && f < pf) return false; // same axis: keep one canonical order
  return true;
}

function dfs2(corn: number, ud: number, sp: number, depth: number, prev: number): boolean {
  if (corn === 0 && ud === 0 && sp === 0) return true;
  if (depth === 0 || nodes > nodeLimit) return false;
  nodes++;
  const h = Math.max(prunCP[sp * N_CORN + corn], prunUE[sp * N_UDEDGE + ud]);
  if (h > depth) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = G1_MOVES[mi];
    if (!moveOk(m, prev)) continue;
    path2.push(m);
    if (dfs2(cornMove[corn * 10 + mi], udMove[ud * 10 + mi], slicePMove[sp * 10 + mi], depth - 1, m)) return true;
    path2.pop();
    if (nodes > nodeLimit) return false;
  }
  return false;
}

let p2memo = new Map<number, number>();
let p2cut = false;

/** Shortest phase-2 solution of length <= maxDepth, or null. */
function solvePhase2(corn: number, ud: number, sp: number, maxDepth: number): number[] | null {
  p2cut = false;
  const lb = Math.max(prunCP[sp * N_CORN + corn], prunUE[sp * N_UDEDGE + ud]);
  for (let d = lb; d <= maxDepth; d++) {
    path2.length = 0;
    if (dfs2(corn, ud, sp, d, -1)) return path2.slice();
    if (nodes > nodeLimit) { p2cut = true; return null; }
  }
  return null;
}

/** Phase 2 via the memo: optimal lengths and completed failures are reused. */
function solvePhase2Memo(corn: number, ud: number, sp: number, cap: number): number[] | null {
  const key = (corn * N_UDEDGE + ud) * N_SLICEP + sp;
  const memo = p2memo.get(key);
  if (memo !== undefined) {
    if (memo >= 0) {
      if (memo > cap) return null;
      return solvePhase2(corn, ud, sp, memo);
    }
    if (-memo - 1 >= cap) return null;
  }
  const sol2 = solvePhase2(corn, ud, sp, cap);
  if (sol2 !== null) p2memo.set(key, sol2.length);
  else if (!p2cut) p2memo.set(key, -(cap + 1));
  return sol2;
}

function onPhase1Solution(): void {
  const used = path1.length;
  if (used >= bestLen) return;
  const c2 = applyMoves(origin, path1);
  const corn = getCornPerm(c2), ud = getUdEdgePerm(c2), sp = getSlicePerm(c2);
  const lb2 = Math.max(prunCP[sp * N_CORN + corn], prunUE[sp * N_UDEDGE + ud]);
  if (used + lb2 >= bestLen) return;
  const cap = bestLen === Infinity ? 24 : bestLen - used - 1;
  const sol2 = solvePhase2Memo(corn, ud, sp, cap);
  if (sol2 !== null) setBest(path1.concat(sol2));
}

function dfs1(twist: number, flip: number, slice: number, depth: number, prev: number): void {
  if (nodes > nodeLimit) return;
  if (depth === 0) {
    if (twist === 0 && flip === 0 && slice === SLICE_HOME) onPhase1Solution();
    return;
  }
  nodes++;
  const h = Math.max(prunTS[slice * N_TWIST + twist], prunFS[slice * N_FLIP + flip], prunTF[flip * N_TWIST + twist]);
  if (h > depth || h === 0) return; // h == 0 here means goal passed early: dominated, see solveCube
  for (let m = 0; m < 18; m++) {
    if (!moveOk(m, prev)) continue;
    path1.push(m);
    dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth - 1, m);
    path1.pop();
    if (nodes > nodeLimit) return;
  }
}

/** First-solution-only phase 1 (fallback path): returns true once any full solution is set. */
function dfs1First(twist: number, flip: number, slice: number, depth: number, prev: number): boolean {
  if (nodes > nodeLimit) return false;
  nodes++;
  if (twist === 0 && flip === 0 && slice === SLICE_HOME) {
    const c2 = applyMoves(origin, path1);
    const sol2 = solvePhase2(getCornPerm(c2), getUdEdgePerm(c2), getSlicePerm(c2), 28);
    if (sol2 !== null) { setBest(path1.concat(sol2)); return true; }
    return false;
  }
  if (depth === 0) return false;
  const h = Math.max(prunTS[slice * N_TWIST + twist], prunFS[slice * N_FLIP + flip], prunTF[flip * N_TWIST + twist]);
  if (h > depth) return false;
  for (let m = 0; m < 18; m++) {
    if (!moveOk(m, prev)) continue;
    path1.push(m);
    if (dfs1First(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth - 1, m)) return true;
    path1.pop();
  }
  return false;
}

const AXIS_OF_FACE = [0, 1, 2, 0, 1, 2]; // U,D -> 0; R,L -> 1; F,B -> 2

export function reduceSolution(moves: number[]): number[] {
  const mv = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i + 1 < mv.length; i++) {
      const a = mv[i], b = mv[i + 1];
      if (((a / 3) | 0) === ((b / 3) | 0)) {
        const sum = ((a % 3) + 1) + ((b % 3) + 1);
        const q = sum % 4;
        if (q === 0) mv.splice(i, 2);
        else mv.splice(i, 2, ((a / 3) | 0) * 3 + (q - 1));
        changed = true;
        break;
      }
    }
    if (changed) continue;
    for (let i = 0; i + 1 < mv.length; i++) {
      const a = mv[i], b = mv[i + 1];
      const fa = (a / 3) | 0, fb = (b / 3) | 0;
      if (fa === fb || AXIS_OF_FACE[fa] !== AXIS_OF_FACE[fb]) continue;
      const leftFace = i > 0 ? ((mv[i - 1] / 3) | 0) : -1;
      const rightFace = i + 2 < mv.length ? ((mv[i + 2] / 3) | 0) : -1;
      if (leftFace === fb || rightFace === fa) {
        mv[i] = b; mv[i + 1] = a;
        changed = true;
        break;
      }
    }
  }
  return mv;
}

function setBest(sol: number[]): void {
  const red = reduceSolution(sol);
  if (best === null || red.length < bestLen) {
    best = red;
    bestLen = red.length;
  }
}

/** The inverse cube state: solving it and inverting the answer solves the original. */
export function invertCubie(c: Cubie): Cubie {
  const out = solvedCubie();
  for (let i = 0; i < 8; i++) { const j = c.cp[i]; out.cp[j] = i; out.co[j] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const j = c.ep[i]; out.ep[j] = i; out.eo[j] = c.eo[i]; }
  return out;
}
const invMove = (m: number): number => ((m / 3) | 0) * 3 + [2, 1, 0][m % 3];

/** Best solution found for one cube within the node budget, or null.
 * capLen: only solutions strictly shorter than capLen count (Infinity = any). */
export function searchBest(cube: Cubie, budget: number, capLen: number): number[] | null {
  buildTables();
  if (isSolved(cube)) return [];
  origin = cube;
  best = null;
  bestLen = capLen;
  p2memo = new Map<number, number>();
  nodes = 0;
  nodeLimit = budget - Math.min(2_000_000, (budget / 8) | 0); // small fallback reserve
  const t0 = getTwist(cube), f0 = getFlip(cube), s0 = getSlice(cube);
  const lb1 = Math.max(prunTS[s0 * N_TWIST + t0], prunFS[s0 * N_FLIP + f0], prunTF[f0 * N_TWIST + t0]);
  for (let d1 = lb1; d1 <= 14; d1++) {
    if (d1 >= bestLen) break;
    path1.length = 0;
    dfs1(t0, f0, s0, d1, -1);
    if (nodes > nodeLimit) break;
  }
  if (best === null && capLen === Infinity) {
    nodeLimit = budget;
    for (let d1 = lb1; d1 <= 16 && best === null; d1++) {
      path1.length = 0;
      dfs1First(t0, f0, s0, d1, -1);
    }
  }
  return best;
}

/** Solve one oriented cube (it and its inverse, second capped by the first). */
export function solveCube(cube: Cubie, budget: number): number[] {
  buildTables();
  if (isSolved(cube)) return [];
  const half = Math.max(1, (budget / 2) | 0);
  const a = searchBest(cube, half, Infinity);
  const bRaw = searchBest(invertCubie(cube), budget - half, a === null ? Infinity : a.length);
  const b = bRaw === null ? null : bRaw.slice().reverse().map(invMove);
  if (a !== null && b !== null) return b.length < a.length ? b : a;
  return a ?? b ?? [];
}

// ---------------------------------------------------------------------------
// Whole-cube reorientation. Rotating every facelet slot (position + normal)
// by a fixed rotation and renaming each sticker's colour by the face its
// centre moved to gives the same physical cube relabelled: a valid state
// with centres in place, but with a different face playing the role of U —
// so phase 1 is built on a different axis. A solution found in the rotated
// frame maps back by sending each move's face through the inverse renaming.
// ---------------------------------------------------------------------------

/** Destination slot of every facelet under a whole-cube rotation (axis, quarter turns). */
function rotationDest(axis: number, q: number): number[] {
  const dest = new Array<number>(54);
  for (let s = 0; s < 54; s++) {
    const p2 = rotQ(SLOT_POS[s], axis, q), n2 = rotQ(SLOT_NOR[s], axis, q);
    const key = (((p2[0] + 1) * 3 + (p2[1] + 1)) * 3 + (p2[2] + 1)) * 6 + NOR_CODE(n2);
    dest[s] = SLOT_AT.get(key) as number;
  }
  return dest;
}

export interface Rotation { axis: number; q: number; dest: number[]; faceMap: number[]; invFaceMap: number[] }

export function makeRotation(axis: number, q: number): Rotation {
  const dest = rotationDest(axis, q);
  const faceMap = new Array<number>(6);
  for (let f = 0; f < 6; f++) faceMap[f] = (dest[9 * f + 4] / 9) | 0;
  const invFaceMap = new Array<number>(6);
  for (let f = 0; f < 6; f++) invFaceMap[faceMap[f]] = f;
  return { axis, q, dest, faceMap, invFaceMap };
}

/** The facelet string of the same cube seen under rotation r. */
export function rotateFacelets(s: string, r: Rotation): string {
  const moved = new Array<string>(54);
  for (let sIdx = 0; sIdx < 54; sIdx++) moved[r.dest[sIdx]] = s[sIdx];
  let out = '';
  for (let i = 0; i < 54; i++) out += FACES[r.faceMap[FACES.indexOf(moved[i])]];
  return out;
}

const ROTATIONS: (Rotation | null)[] = [null, makeRotation(0, 1), makeRotation(0, 3), makeRotation(2, 3), makeRotation(2, 1), makeRotation(0, 2)];

/**
 * Solve from a facelet string: the budget is split evenly over the six
 * orientations; each orientation searches its cube then its inverse, and
 * every search after the first is capped by the global incumbent, so later
 * directions only hunt for strictly shorter solutions. initialCap caps the
 * whole search from the start (used by the second pass in main.ts, which
 * only wants cubes beaten, not re-solved).
 */
export function solveFacelets(text: string, budget: number, initialCap: number = Infinity): number[] {
  buildTables();
  const base = fromFacelets(text);
  if (base === null) return [];
  if (isSolved(base)) return [];
  const share = Math.max(1, (budget / ROTATIONS.length) | 0);
  let bestSol: number[] | null = null;
  for (const r of ROTATIONS) {
    if (bestSol !== null && bestSol.length <= 15) break;
    let sol: number[] | null = null;
    const capNow = bestSol === null ? initialCap : bestSol.length;
    if (r === null) {
      sol = solveCubeCapped(base, share, capNow);
    } else {
      const rotated = fromFacelets(rotateFacelets(text, r));
      if (rotated === null) continue;
      const raw = solveCubeCapped(rotated, share, capNow);
      sol = raw === null ? null : raw.map((m) => r.invFaceMap[(m / 3) | 0] * 3 + (m % 3));
    }
    if (sol !== null) {
      const red = reduceSolution(sol);
      if (bestSol === null || red.length < bestSol.length) bestSol = red;
    }
  }
  return bestSol === null ? [] : bestSol;
}

/** solveCube with an incumbent cap shared by both halves. */
function solveCubeCapped(cube: Cubie, budget: number, capLen: number): number[] | null {
  if (isSolved(cube)) return [];
  const half = Math.max(1, (budget / 2) | 0);
  const a = searchBest(cube, half, capLen);
  const capB = a === null ? capLen : a.length;
  const bRaw = searchBest(invertCubie(cube), budget - half, capB);
  const b = bRaw === null ? null : bRaw.slice().reverse().map(invMove);
  if (a !== null && b !== null) return b.length < a.length ? b : a;
  return a ?? b;
}
