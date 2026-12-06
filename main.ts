// rubiks-cube-solver-01-run-20261206 — a two-phase (Kociemba) Rubik's Cube solver
// written from scratch for this contest. Node 22 runs it as `node /bot/main.ts`;
// it answers every instance of the set (i001..i010) in one run.
//
// Design notes
// ------------
// * The cube is held in cubie form (corner/edge permutation + orientation), the
//   same conventions as the contest's checker: faces U R F D L B, corners
//   URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR,
//   and move numbers face*3 + power (power 0 = quarter clockwise, 1 = half,
//   2 = quarter counter-clockwise), the half-turn metric.
// * Phase 1 drives (twist, flip, slice) to the goal of the subgroup
//   H = <U, D, R2, L2, F2, B2>; phase 2 then solves inside H with the
//   coordinates (corner permutation, UD-edge permutation, slice permutation).
//   The phase-2 pruning tables carry permutation parity as an extra index
//   (a quarter turn flips it, a half turn does not); parity is in fact
//   determined by the permutation coordinates themselves, so the extra
//   dimension adds no pruning strength — it is kept only because the
//   uniform table shape is simpler, not because it tightens any bound.
// * Every lookup table is generated at startup by breadth-first search over
//   coordinate graphs; nothing is read from disk but the instances, so the
//   repository stays far under the 1 MiB cap.
// * The search is budgeted purely in expanded nodes — the program never reads
//   a clock — so two executions on the same set write byte-identical answers.
//   Stage 1 and improvement draw on separate allowances: stage 1 spends
//   ~20M nodes for a whole set in practice (each view capped at 20M), and
//   improvement is capped at TOTAL_BUDGET below; the measured whole-run
//   wall (at most ~33 s on this machine over 12 fresh sets) is what the
//   60-second wall is judged against, not the node counts alone.
// * After a first solution (the house baseline's stopping point) the solver
//   keeps improving within the node budget: it enumerates phase-1 prefixes by
//   increasing depth, collects their endpoints, attacks them in order of
//   increasing phase-2 lower bound and completes each with an optimal phase 2
//   (cached per endpoint). This runs in 6 views of the cube — the three
//   choices of which axis plays the U/D role, times the cube and its inverse
//   — because different views reach genuinely different decompositions.
//   Adjacent same-face moves at the phase seam are merged. Spreading the
//   same budget over all 24 rotations was measured to lose (each view then
//   gets too little to finish a depth-12 pass), so the improvement budget
//   stays concentrated on these six views.

import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cubie model
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';

// The six clockwise quarter turns as cubie permutations/orientation deltas.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

interface Cubie {
  cp: number[]; co: number[];
  ep: number[]; eo: number[];
}

function solvedCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** a := a * m (apply cubie permutation m after a), in place. */
function multiplyInPlace(a: Cubie, m: Cubie): void {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = a.cp[from];
    co[to] = (a.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = a.ep[from];
    eo[to] = (a.eo[from] + m.eo[to]) % 2;
  }
  a.cp = cp; a.co = co; a.ep = ep; a.eo = eo;
}

/** The cube of move number m (face*3 + power). */
function moveCubie(m: number): Cubie {
  const c = solvedCubie();
  const face = BASIC[(m / 3) | 0] as unknown as Cubie;
  for (let k = 0; k <= m % 3; k++) multiplyInPlace(c, face);
  return c;
}

const MOVE_CUBES: Cubie[] = [];
for (let m = 0; m < 18; m++) MOVE_CUBES.push(moveCubie(m));

function applyMoves(c: Cubie, moves: number[]): Cubie {
  for (const m of moves) multiplyInPlace(c, MOVE_CUBES[m]);
  return c;
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function inverseCubie(c: Cubie): Cubie {
  const inv = solvedCubie();
  for (let i = 0; i < 8; i++) inv.cp[c.cp[i]] = i;
  for (let i = 0; i < 12; i++) inv.ep[c.ep[i]] = i;
  for (let i = 0; i < 8; i++) inv.co[i] = (3 - c.co[inv.cp[i]]) % 3;
  for (let i = 0; i < 12; i++) inv.eo[i] = c.eo[inv.ep[i]];
  return inv;
}

// Facelet string (Kociemba order) <-> cubie form.
const fl = (face: string, n: number) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fl('U', 9), fl('R', 1), fl('F', 3)], [fl('U', 7), fl('F', 1), fl('L', 3)],
  [fl('U', 1), fl('L', 1), fl('B', 3)], [fl('U', 3), fl('B', 1), fl('R', 3)],
  [fl('D', 3), fl('F', 9), fl('R', 7)], [fl('D', 1), fl('L', 9), fl('F', 7)],
  [fl('D', 7), fl('B', 9), fl('L', 7)], [fl('D', 9), fl('R', 9), fl('B', 7)],
];
const EDGE_FACELET = [
  [fl('U', 6), fl('R', 2)], [fl('U', 8), fl('F', 2)], [fl('U', 4), fl('L', 2)], [fl('U', 2), fl('B', 2)],
  [fl('D', 6), fl('R', 8)], [fl('D', 2), fl('F', 8)], [fl('D', 4), fl('L', 8)], [fl('D', 8), fl('B', 8)],
  [fl('F', 6), fl('R', 4)], [fl('F', 4), fl('L', 6)], [fl('B', 6), fl('L', 4)], [fl('B', 4), fl('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const want = s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(want);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  // Physical invariants of a real cube: corner twists sum to 0 mod 3, edge
  // flips sum to 0 mod 2, and corner and edge permutations share parity.
  let twistSum = 0;
  for (let i = 0; i < 8; i++) twistSum += c.co[i];
  if (twistSum % 3 !== 0) return null;
  let flipSum = 0;
  for (let i = 0; i < 12; i++) flipSum += c.eo[i];
  if (flipSum % 2 !== 0) return null;
  if (permParity(c.cp) !== permParity(c.ep)) return null;
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

const N_TWIST = 2187; // 3^7
const N_FLIP = 2048; // 2^11
const N_SLICE = 495; // C(12,4)
const N_PERM8 = 40320; // 8!
const N_SLICE_PERM = 24; // 4!

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM: number[][] = [];
for (let n = 0; n <= 12; n++) {
  const row = new Array<number>(13).fill(0);
  row[0] = 1;
  if (n > 0) {
    for (let k = 1; k <= n; k++) row[k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
  BINOM.push(row);
}

function twistOf(c: Cubie): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
function flipOf(c: Cubie): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
function sliceOf(c: Cubie): number {
  // Rank of the set of positions holding the four slice edges (8..11).
  let rank = 0;
  let k = 0;
  for (let p = 0; p < 12; p++) {
    if (c.ep[p] >= 8) {
      k++;
      rank += BINOM[p][k] ?? 0;
    }
  }
  return rank;
}
function permRank(p: number[]): number {
  let rank = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[p.length - 1 - i];
  }
  return rank;
}
function cornPermOf(c: Cubie): number {
  return permRank(c.cp);
}
function udEdgePermOf(c: Cubie): number {
  return permRank(c.ep.slice(0, 8));
}
function slicePermOf(c: Cubie): number {
  return permRank([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
}

/** A representative cube holding exactly the given coordinate (others solved). */
function repTwist(t: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = t % 3;
    sum += c.co[i];
    t = (t / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}
function repFlip(f: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = f % 2;
    sum += c.eo[i];
    f = (f / 2) | 0;
  }
  c.eo[11] = sum % 2;
  return c;
}
function repSlice(s: number): Cubie {
  const c = solvedCubie();
  const pos: number[] = [];
  let rest = s;
  for (let k = 4; k >= 1; k--) {
    let p = 11;
    while ((BINOM[p][k] ?? 0) > rest) p--;
    pos.push(p);
    rest -= BINOM[p][k];
  }
  pos.reverse();
  const used = new Set(pos);
  let nextSlice = 8;
  let nextOther = 0;
  for (let p = 0; p < 12; p++) c.ep[p] = used.has(p) ? nextSlice++ : nextOther++;
  return c;
}
function permUnrank(rank: number, n: number): number[] {
  const items: number[] = [];
  for (let i = 0; i < n; i++) items.push(i);
  const out: number[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const idx = (rank / FACT[i]) | 0;
    rank -= idx * FACT[i];
    out.push(items.splice(idx, 1)[0]);
  }
  return out;
}
function repCornPerm(r: number): Cubie {
  const c = solvedCubie();
  c.cp = permUnrank(r, 8);
  return c;
}
function repUdEdgePerm(r: number): Cubie {
  const c = solvedCubie();
  const p = permUnrank(r, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function repSlicePerm(r: number): Cubie {
  const c = solvedCubie();
  const p = permUnrank(r, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i] + 8;
  return c;
}

// ---------------------------------------------------------------------------
// Move tables and pruning tables (all generated at startup)
// ---------------------------------------------------------------------------

function buildMoveTable(size: number, rep: (n: number) => Cubie, coord: (c: Cubie) => number): Uint16Array {
  const table = new Uint16Array(size * 18);
  for (let n = 0; n < size; n++) {
    for (let m = 0; m < 18; m++) {
      const c = rep(n);
      multiplyInPlace(c, MOVE_CUBES[m]);
      table[n * 18 + m] = coord(c);
    }
  }
  return table;
}

const twistMove = buildMoveTable(N_TWIST, repTwist, twistOf);
const flipMove = buildMoveTable(N_FLIP, repFlip, flipOf);
const sliceMove = buildMoveTable(N_SLICE, repSlice, sliceOf);
const cornMove = buildMoveTable(N_PERM8, repCornPerm, cornPermOf);
const udEdgeMove = buildMoveTable(N_PERM8, repUdEdgePerm, udEdgePermOf);
const slicePermMove = buildMoveTable(N_SLICE_PERM, repSlicePerm, slicePermOf);

// Phase 2 lives in H: U and D turn freely, the side faces only half turns.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

/**
 * Breadth-first distances over a product coordinate graph.
 * index(a, b) = a * bSize + b; the step of move m maps (a, b) through the two
 * move tables. Distances are exact in the projected graph, hence admissible.
 */
function buildPruning(aSize: number, bSize: number, aTab: Uint16Array, bTab: Uint16Array, moves: number[], goalA: number, goalB: number): Uint8Array {
  const size = aSize * bSize;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  const start = goalA * bSize + goalB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / bSize) | 0;
    const b = cur - a * bSize;
    const d = dist[cur] + 1;
    const aRow = a * 18;
    const bRow = b * 18;
    for (const m of moves) {
      const nxt = aTab[aRow + m] * bSize + bTab[bRow + m];
      if (dist[nxt] === 255) {
        dist[nxt] = d;
        queue[tail++] = nxt;
      }
    }
  }
  return dist;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const SLICE_GOAL = sliceOf(solvedCubie()); // the slice coordinate of a solved cube

const sliceTwistPrun = buildPruning(N_SLICE, N_TWIST, sliceMove, twistMove, ALL_MOVES, SLICE_GOAL, 0);
const sliceFlipPrun = buildPruning(N_SLICE, N_FLIP, sliceMove, flipMove, ALL_MOVES, SLICE_GOAL, 0);
// Twist and flip are correlated (the F and B quarter turns drive both), so
// their joint distance — BFS over the (twist, flip) product graph — is a
// strictly stronger phase-1 bound than either marginal on its own.
const twistFlipPrun = buildPruning(N_TWIST, N_FLIP, twistMove, flipMove, ALL_MOVES, 0, 0);

/**
 * Phase-2 pruning over (permutation, slicePerm, parity): a quarter turn is an
 * odd permutation of both corners and edges, a half turn an even one, so the
 * parity bit is tracked through the BFS. Note it adds no pruning strength:
 * parity is determined by the permutation coordinates themselves (corner
 * parity by the corner permutation; total edge parity by UD-edge parity XOR
 * slice-permutation parity), so half the indexed entries are unreachable
 * and reachable distances equal the non-parity product graph's. The
 * dimension is kept for the uniform table shape. Index:
 * ((perm * 24) + slicePerm) * 2 + parity.
 */
function buildPruningParity(permTab: Uint16Array): Uint8Array {
  const size = N_PERM8 * N_SLICE_PERM * 2;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const parity = cur & 1;
    const sp = ((cur / 2) | 0) % N_SLICE_PERM;
    const perm = (cur / (2 * N_SLICE_PERM)) | 0;
    const d = dist[cur] + 1;
    const pRow = perm * 18;
    const sRow = sp * 18;
    for (const m of P2_MOVES) {
      const np = parity ^ (m % 3 === 1 ? 0 : 1);
      const nxt = (permTab[pRow + m] * N_SLICE_PERM + slicePermMove[sRow + m]) * 2 + np;
      if (dist[nxt] === 255) {
        dist[nxt] = d;
        queue[tail++] = nxt;
      }
    }
  }
  return dist;
}

const cornSlicePrun = buildPruningParity(cornMove);
const edgeSlicePrun = buildPruningParity(udEdgeMove);

/** Permutation parity (0 even, 1 odd) of a cubie permutation array. */
function permParity(p: number[]): number {
  let inv = 0;
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) inv++;
  return inv & 1;
}

/** Phase 1 lower bound for a coordinate triple. */
function bound1(twist: number, flip: number, slice: number): number {
  const a = sliceTwistPrun[slice * N_TWIST + twist];
  const b = sliceFlipPrun[slice * N_FLIP + flip];
  const c = twistFlipPrun[twist * N_FLIP + flip];
  const m = a > b ? a : b;
  return m > c ? m : c;
}

/**
 * Does the phase-1 bound exceed `left`? The enumeration only ever asks
 * this, and asking it component by component — cheapest table first, the
 * big (twist, flip) table last — prunes most nodes without paying for the
 * full bound.
 */
function bound1Exceeds(twist: number, flip: number, slice: number, left: number): boolean {
  if (sliceTwistPrun[slice * N_TWIST + twist] > left) return true;
  if (sliceFlipPrun[slice * N_FLIP + flip] > left) return true;
  return twistFlipPrun[twist * N_FLIP + flip] > left;
}

/** Phase 2 lower bound for a coordinate triple plus permutation parity. */
function bound2(corn: number, udEdge: number, slicePerm: number, parity: number): number {
  const base = (corn * N_SLICE_PERM + slicePerm) * 2 + parity;
  const a = cornSlicePrun[base];
  const b = edgeSlicePrun[(udEdge * N_SLICE_PERM + slicePerm) * 2 + parity];
  return a > b ? a : b;
}

// ---------------------------------------------------------------------------
// Phase-2 tail table: an exact BFS from the solved state over the full
// phase-2 coordinate tuple, out to TAIL_DEPTH moves. The pruning bounds
// above underestimate the true distance by two moves or more on typical
// states, which is exactly where IDA* spends its nodes; inside the tail the
// search instead reads off the exact distance and, when it matches the
// remaining depth, walks the stored first moves straight to the goal.
// Values pack distance and first move: value = dist * 32 + firstMove.
// ---------------------------------------------------------------------------

const TAIL_DEPTH = 6;

function tailKey(corn: number, udEdge: number, slicePerm: number, parity: number): number {
  return ((corn * N_PERM8 + udEdge) * N_SLICE_PERM + slicePerm) * 2 + parity;
}

const tailTable = new Map<number, number>();
{
  const cap = 4_000_000;
  const qCorn = new Int32Array(cap);
  const qEdge = new Int32Array(cap);
  const qSlice = new Int32Array(cap);
  const qPar = new Int32Array(cap);
  let head = 0;
  let tail = 0;
  tailTable.set(0, 0);
  qCorn[tail] = 0; qEdge[tail] = 0; qSlice[tail] = 0; qPar[tail] = 0; tail++;
  while (head < tail) {
    const c = qCorn[head];
    const e = qEdge[head];
    const s = qSlice[head];
    const p = qPar[head];
    head++;
    const d = (tailTable.get(tailKey(c, e, s, p)) as number) / 32 | 0;
    if (d >= TAIL_DEPTH) continue;
    const cRow = c * 18;
    const eRow = e * 18;
    const sRow = s * 18;
    for (const m of P2_MOVES) {
      const nc = cornMove[cRow + m];
      const ne = udEdgeMove[eRow + m];
      const ns = slicePermMove[sRow + m];
      const np = p ^ (m % 3 === 1 ? 0 : 1);
      const key = tailKey(nc, ne, ns, np);
      if (!tailTable.has(key)) {
        // The move that takes the neighbour back toward the goal is the
        // inverse of the move that reached it.
        const back = ((m / 3) | 0) * 3 + [2, 1, 0][m % 3];
        tailTable.set(key, (d + 1) * 32 + back);
        qCorn[tail] = nc; qEdge[tail] = ne; qSlice[tail] = ns; qPar[tail] = np; tail++;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Search. Everything is counted in expanded nodes; budgets run out by a flag
// the depth-first searches check as they unwind — never by an exception and
// never by the clock — so a stopped search leaves every shared path array
// exactly as it found it, and two executions agree byte for byte.
// ---------------------------------------------------------------------------

interface Budget {
  left: number;
}

/** May move m follow a move of face lastFace? Canonical form: no face twice
 *  running, and opposite faces only in increasing face order (U<D, R<L, F<B).
 *  Opposite turns commute, so every sequence has a canonical twin. */
function moveAllowed(m: number, lastFace: number): boolean {
  const f = (m / 3) | 0;
  if (f === lastFace) return false;
  if (lastFace >= 0 && f === (lastFace + 3) % 6 && f < lastFace) return false;
  return true;
}

// The legal continuations after each last face (index 6 = no previous move),
// precomputed once: the inner loops of both searches iterate these directly.
const NEXT1: Int8Array[] = [];
const NEXT2: Int8Array[] = [];
for (let last = 0; last <= 6; last++) {
  const all: number[] = [];
  const p2: number[] = [];
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    const ok = last === 6 || (f !== last && !(f === (last + 3) % 6 && f < last));
    if (ok) {
      all.push(m);
      if (P2_MOVES.includes(m)) p2.push(m);
    }
  }
  NEXT1.push(Int8Array.from(all));
  NEXT2.push(Int8Array.from(p2));
}

const path1: number[] = [];
const path2: number[] = [];

/**
 * Depth-first enumeration of phase-1 paths of exactly `depth` moves that end
 * in the subgroup H. For every endpoint, `visit` receives its phase-2
 * coordinates and permutation parity; it returns true to stop the
 * enumeration early. Stops cleanly when the budget runs out.
 */
function enumPhase1(
  cube: Cubie,
  depth: number,
  budget: Budget,
  visit: (corn: number, udEdge: number, slicePerm: number, parity: number) => boolean,
): void {
  const twist0 = twistOf(cube);
  const flip0 = flipOf(cube);
  const slice0 = sliceOf(cube);
  let stopped = false;

  function dfs(twist: number, flip: number, slice: number, left: number, lastIdx: number): void {
    if (stopped) return;
    // Exact accounting: a node is processed only while budget remains.
    // Hitting zero marks the budget exhausted (-1) without processing a
    // further node, so the negative sentinel still distinguishes a
    // budget-cut search from an exhaustive one (the lower-bound cache
    // relies on that distinction).
    if (budget.left <= 0) {
      if (budget.left === 0) budget.left = -1;
      return;
    }
    budget.left--;
    if (left === 0) {
      if (twist === 0 && flip === 0 && slice === SLICE_GOAL) {
        // The endpoint's permutation coordinates come from actually turning a
        // copy of the cube along the current path (endpoints are rare next to
        // the nodes spent reaching them).
        const end = applyMoves(
          { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() },
          path1,
        );
        if (visit(cornPermOf(end), udEdgePermOf(end), slicePermOf(end), permParity(end.cp))) stopped = true;
      }
      return;
    }
    if (bound1Exceeds(twist, flip, slice, left)) return;
    const next = NEXT1[lastIdx];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path1.push(m);
      dfs(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], left - 1, (m / 3) | 0);
      path1.pop();
      if (stopped || budget.left < 0) return;
    }
  }

  dfs(twist0, flip0, slice0, depth, 6);
}

/**
 * IDA* over phase 2: finds a solution of exactly `depth` moves for the
 * endpoint coordinates, or null. First solution wins (callers iterate depth).
 * Stops cleanly (returning null) when the budget runs out.
 */
function searchPhase2(corn: number, udEdge: number, slicePerm: number, parity: number, depth: number, budget: Budget): number[] | null {
  let found: number[] | null = null;

  function dfs(c: number, e: number, s: number, p: number, left: number, lastIdx: number): void {
    if (found !== null) return;
    // Exact accounting, as in enumPhase1: a node is processed only while
    // budget remains; hitting zero marks the budget exhausted (-1) without
    // processing a further node, preserving the sentinel that tells a
    // budget-cut search apart from an exhaustive one.
    if (budget.left <= 0) {
      if (budget.left === 0) budget.left = -1;
      return;
    }
    budget.left--;
    if (left === 0) {
      if (c === 0 && e === 0 && s === 0) found = path2.slice();
      return;
    }
    if (left <= TAIL_DEPTH) {
      const hit = tailTable.get(tailKey(c, e, s, p));
      // The tail table is a complete BFS out to TAIL_DEPTH over the full
      // phase-2 coordinate tuple (fewer than 1,111,111 states, far below
      // the 4,000,000 queue cap), so a missing entry proves the exact
      // distance exceeds TAIL_DEPTH — and therefore exceeds `left`.
      if (hit === undefined) return;
      const td = (hit / 32) | 0;
      // Exact distance: it either matches this depth (walk straight to
      // the goal) or rules the branch out — a shorter completion belongs
      // to an earlier iterative-deepening round, which already ran.
      if (td !== left) return;
      let cc = c;
      let ee = e;
      let ss = s;
      let pp = p;
      for (let i = 0; i < td; i++) {
        const mv = (tailTable.get(tailKey(cc, ee, ss, pp)) as number) % 32;
        path2.push(mv);
        const nc = cornMove[cc * 18 + mv];
        const ne = udEdgeMove[ee * 18 + mv];
        const ns = slicePermMove[ss * 18 + mv];
        pp = pp ^ (mv % 3 === 1 ? 0 : 1);
        cc = nc; ee = ne; ss = ns;
      }
      found = path2.slice();
      for (let i = 0; i < td; i++) path2.pop();
      return;
    }
    if (bound2(c, e, s, p) > left) return;
    const next = NEXT2[lastIdx];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path2.push(m);
      dfs(cornMove[c * 18 + m], udEdgeMove[e * 18 + m], slicePermMove[s * 18 + m], p ^ (m % 3 === 1 ? 0 : 1), left - 1, (m / 3) | 0);
      path2.pop();
      if (found !== null || budget.left < 0) return;
    }
  }

  dfs(corn, udEdge, slicePerm, parity, depth, 6);
  return found;
}

/** Solve phase 2 with iterative deepening from its lower bound up to limit.
 *  The first solution found is phase-2-optimal for the endpoint. */
function solvePhase2(corn: number, udEdge: number, slicePerm: number, parity: number, limit: number, budget: Budget): number[] | null {
  const lb = bound2(corn, udEdge, slicePerm, parity);
  for (let d = lb; d <= limit; d++) {
    if (budget.left < 0) return null;
    const sol = searchPhase2(corn, udEdge, slicePerm, parity, d, budget);
    if (sol !== null) return sol;
  }
  return null;
}

/** Merge adjacent same-face moves (the phase seam especially); returns the
 *  shortened sequence. Powers add mod 4; a full turn drops out. Opposite
 *  faces commute, so a same-face pair split by one opposite-face move also
 *  merges (L R2 L2 -> R2 L'). The two rules run to a joint fixpoint: a
 *  commuting rewrite can create a new adjacent same-face pair (R L R' L'
 *  -> L L' -> empty), which only a further adjacent pass removes. Every
 *  rewrite shortens the sequence, so the loop terminates. */
function mergeMoves(moves: number[]): number[] {
  let out = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const merged: number[] = [];
    for (const m of out) {
      const face = (m / 3) | 0;
      const power = (m % 3) + 1; // quarter turns: 1, 2, 3
      const last = merged[merged.length - 1];
      if (last !== undefined && ((last / 3) | 0) === face) {
        const total = ((last % 3) + 1 + power) % 4;
        merged.pop();
        if (total !== 0) merged.push(face * 3 + (total - 1));
        changed = true;
      } else {
        merged.push(m);
      }
    }
    out = merged;
    for (let i = 0; i + 2 < out.length; i++) {
      const a = out[i];
      const b = out[i + 1];
      const c = out[i + 2];
      const fa = (a / 3) | 0;
      const fb = (b / 3) | 0;
      const fc = (c / 3) | 0;
      if (fa === fc && fb === (fa + 3) % 6) {
        // a and c turn the same face, b the opposite face: b commutes with
        // both, so [a, b, c] is [b, a+c] with powers added mod 4.
        const total = (((a % 3) + 1) + ((c % 3) + 1)) % 4;
        if (total === 0) {
          out.splice(i, 3, b);
        } else {
          out.splice(i, 3, b, fa * 3 + (total - 1));
        }
        changed = true;
        break;
      }
    }
  }
  return out;
}

/** Invert a move sequence (for the inverse-cube view). */
function invertMoves(moves: number[]): number[] {
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    const inv = [2, 1, 0][m % 3];
    out.push(((m / 3) | 0) * 3 + inv);
  }
  return out;
}

const MAX_ACCEPT = 22; // never ship worse than the baseline's cap

// Phase-2 moves as a set, for the endpoint rule below.
const IN_P2 = new Uint8Array(18);
for (const m of P2_MOVES) IN_P2[m] = 1;

/**
 * Stage 1: a first complete solution of at most MAX_ACCEPT moves, phase-1
 * depth ascending — the house baseline's stopping point. Endpoints whose
 * last phase-1 move is itself a phase-2 move are skipped: the same total is
 * reachable from the prefix one move shorter with that move counted in
 * phase 2, so nothing is lost and a third of the endpoints disappear.
 */
function firstSolution(cube: Cubie, budget: Budget): number[] | null {
  let best: number[] | null = null;
  const lb1 = bound1(twistOf(cube), flipOf(cube), sliceOf(cube));
  for (let d1 = lb1; d1 <= MAX_ACCEPT && best === null; d1++) {
    if (budget.left < 0) return null;
    enumPhase1(cube, d1, budget, (corn, udEdge, slicePerm, parity) => {
      if (d1 > 0 && IN_P2[path1[d1 - 1]] === 1) return false;
      const sol2 = solvePhase2(corn, udEdge, slicePerm, parity, MAX_ACCEPT - d1, budget);
      if (sol2 !== null) {
        const merged = mergeMoves([...path1, ...sol2]);
        if (best === null || merged.length < best.length) best = merged;
        return true; // one endpoint is enough for stage 1
      }
      return false;
    });
  }
  return best;
}

/**
 * Stage 2: improve an incumbent solution within the node budget.
 *
 * For each phase-1 depth from `fromDepth` up to `cap` (ascending), the
 * endpoints are first collected, then attacked in order of increasing
 * phase-2 lower bound: the most promising completions run first, and every
 * improvement tightens the limit for the rest. A cache remembers phase-2
 * optima and proven lower bounds per endpoint coordinate triple, so an
 * H-state reached again by a longer prefix is never solved twice. Passes
 * never re-enumerate a depth an earlier pass covered: the caller sets
 * fromDepth to the first depth this pass owns.
 *
 * Two guards keep the budget useful. First, each depth's enumeration runs
 * on a child budget that reserves 30% of the depth's starting budget for
 * completions: an enumeration that spends everything would otherwise leave
 * every endpoint it collected unattempted. Second, endpoints are judged
 * seam-aware: a phase-1 prefix ending in a side-face quarter turn can merge
 * with a phase-2 half turn of the same face (R + R2 = R'), so a candidate
 * whose raw length equals the incumbent can still win by one merged move;
 * each endpoint is therefore also tried from the state its seam half-turn
 * reaches.
 */
function improveSolution(cube: Cubie, budget: Budget, incumbent: number[], fromDepth: number, cap: number): number[] {
  let best = incumbent;
  let bestLen = incumbent.length;
  const lb1 = bound1(twistOf(cube), flipOf(cube), sliceOf(cube));
  const solved2 = new Map<number, number[]>(); // coords key -> optimal phase-2 moves
  const lower2 = new Map<number, number>(); // coords key -> proven lower bound on phase-2 length
  const keyOf = (corn: number, udEdge: number, slicePerm: number, parity: number) =>
    ((corn * N_PERM8 + udEdge) * N_SLICE_PERM + slicePerm) * 2 + parity;

  // Try to complete one endpoint from the given phase-2 state and adopt
  // the result if it shortens the incumbent. `extra` is a move prepended
  // to the phase-2 solution before merging (the seam half-turn, or -1).
  // A cached optimum is exact (a phase-2 search only returns a solution
  // after every shallower depth completed), so one longer than the limit
  // proves the state cannot fit and is recorded as a lower bound.
  const tryComplete = (
    ep: { path: number[] },
    d1: number,
    corn: number, udEdge: number, slicePerm: number, parity: number,
    extra: number,
  ): void => {
    if (budget.left < 0) return;
    const key = keyOf(corn, udEdge, slicePerm, parity);
    const limit = bestLen - 1 - d1;
    let sol2 = solved2.get(key) ?? null;
    if (sol2 !== null) {
      if (sol2.length > limit) {
        lower2.set(key, Math.max(lower2.get(key) ?? 0, sol2.length));
        return;
      }
    } else {
      const known = lower2.get(key);
      if (known !== undefined && known > limit) return;
      sol2 = solvePhase2(corn, udEdge, slicePerm, parity, limit, budget);
      if (sol2 !== null) {
        solved2.set(key, sol2);
      } else if (budget.left >= 0) {
        // A completed search that found nothing proves phase 2 needs more
        // than `limit` from here (unless the budget cut it short).
        lower2.set(key, Math.max(known ?? 0, limit + 1));
      } else {
        return;
      }
    }
    if (sol2 !== null) {
      const raw = extra >= 0 ? [...ep.path, extra, ...sol2] : [...ep.path, ...sol2];
      const merged = mergeMoves(raw);
      if (merged.length < bestLen) {
        best = merged;
        bestLen = merged.length;
      }
    }
  };

  for (let d1 = Math.max(lb1, fromDepth); d1 <= Math.min(bestLen - 1, cap); d1++) {
    if (budget.left < 0) break;
    const reserve = Math.floor(budget.left * 0.3);
    const enumBudget: Budget = { left: budget.left - reserve };
    const endpoints: {
      corn: number; udEdge: number; slicePerm: number; parity: number; b2: number; path: number[];
      seam: number; seamCorn: number; seamUd: number; seamSlice: number; seamPar: number; b2s: number;
    }[] = [];
    enumPhase1(cube, d1, enumBudget, (corn, udEdge, slicePerm, parity) => {
      if (d1 > 0 && IN_P2[path1[d1 - 1]] === 1) return false;
      const b2 = bound2(corn, udEdge, slicePerm, parity);
      let b2s = 255;
      let seam = -1;
      let sc = 0;
      let se = 0;
      let ss = 0;
      let sp = 0;
      if (d1 > 0) {
        const last = path1[d1 - 1];
        const face = (last / 3) | 0;
        // A side-face quarter turn can merge with a phase-2 half turn of
        // the same face, saving one move off the raw total.
        if (last % 3 !== 1 && face !== 0 && face !== 3) {
          seam = face * 3 + 1;
          sc = cornMove[corn * 18 + seam];
          se = udEdgeMove[udEdge * 18 + seam];
          ss = slicePermMove[slicePerm * 18 + seam];
          sp = parity; // a half turn does not change permutation parity
          b2s = bound2(sc, se, ss, sp);
        }
      }
      if (d1 + b2 >= bestLen && d1 + b2s >= bestLen) return false;
      endpoints.push({ corn, udEdge, slicePerm, parity, b2, path: path1.slice(), seam, seamCorn: sc, seamUd: se, seamSlice: ss, seamPar: sp, b2s });
      return false;
    });
    budget.left = reserve + Math.max(0, enumBudget.left);
    endpoints.sort((a, b) => Math.min(a.b2, a.b2s) - Math.min(b.b2, b.b2s));
    for (const ep of endpoints) {
      if (budget.left < 0) break;
      if (d1 + Math.min(ep.b2, ep.b2s) >= bestLen) continue;
      if (d1 + ep.b2 < bestLen) {
        tryComplete(ep, d1, ep.corn, ep.udEdge, ep.slicePerm, ep.parity, -1);
      }
      if (ep.seam >= 0 && d1 + ep.b2s < bestLen) {
        tryComplete(ep, d1, ep.seamCorn, ep.seamUd, ep.seamSlice, ep.seamPar, ep.seam);
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations: the two-phase split favours one axis (U/D here), and
// a scrambled cube usually decomposes more kindly along one axis than the
// others — and differently again under the other rotations that keep that
// axis. All 24 proper rotations are generated (axis permutations with
// determinant +1), each times the cube and its inverse, for 48 views.
// A rotation is a signed permutation of the spatial coordinates; applying it
// to every facelet's (position, normal) pair gives the rotated facelet
// string, and a solution of the rotated cube maps back by sending each
// turned face through the inverse rotation (proper rotations preserve
// turning direction, so powers carry over unchanged).
// ---------------------------------------------------------------------------

type Vec = [number, number, number];
interface Rot { axes: [number, number, number]; signs: [number, number, number]; }

/** All 24 proper rotations, identity first. The first three are the three
 *  choices of which axis plays the U/D role (identity, 90 deg about the
 *  F/B axis, 90 deg about the R/L axis); the next three are the half-turns
 *  about each axis; the rest follow in generated order. Configs that take
 *  only the first N rotations therefore always keep the axis choices. */
const ROTATIONS: Rot[] = (() => {
  const first: Rot[] = [
    { axes: [0, 1, 2], signs: [1, 1, 1] }, // identity: U/D axis
    { axes: [1, 0, 2], signs: [1, -1, 1] }, // [y,-x,z]: R/L axis plays U/D
    { axes: [0, 2, 1], signs: [1, -1, 1] }, // [x,-z,y]: F/B axis plays U/D
    { axes: [0, 1, 2], signs: [-1, -1, 1] }, // [-x,-y,z]: half-turn about F/B
    { axes: [0, 1, 2], signs: [1, -1, -1] }, // [x,-y,-z]: half-turn about R/L
    { axes: [0, 1, 2], signs: [-1, 1, -1] }, // [-x,y,-z]: half-turn about U/D
  ];
  const perms: [number, number, number][] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const permSign = [1, -1, -1, 1, 1, -1];
  const seen = new Set(first.map((r) => r.axes.join(',') + '|' + r.signs.join(',')));
  const out: Rot[] = [...first];
  for (let pi = 0; pi < 6; pi++) {
    for (let mask = 0; mask < 8; mask++) {
      const signs: [number, number, number] = [
        (mask & 1) ? -1 : 1, (mask & 2) ? -1 : 1, (mask & 4) ? -1 : 1,
      ];
      if (permSign[pi] * signs[0] * signs[1] * signs[2] !== 1) continue;
      const r: Rot = { axes: perms[pi], signs };
      const key = r.axes.join(',') + '|' + r.signs.join(',');
      if (!seen.has(key)) { seen.add(key); out.push(r); }
    }
  }
  return out;
})();

function applyRot(v: Vec, r: Rot): Vec {
  return [r.signs[0] * v[r.axes[0]], r.signs[1] * v[r.axes[1]], r.signs[2] * v[r.axes[2]]];
}

const FACE_AXIS: Vec[] = [
  [0, 1, 0], // U
  [1, 0, 0], // R
  [0, 0, 1], // F
  [0, -1, 0], // D
  [-1, 0, 0], // L
  [0, 0, -1], // B
];
const AXIS_FACE = new Map<string, number>();
FACE_AXIS.forEach((v, i) => AXIS_FACE.set(v.join(','), i));

/** (position, normal) of every facelet index, from the net's geometry. */
const FACELET_GEO: { pos: Vec; nrm: Vec }[] = (() => {
  const geo: { pos: Vec; nrm: Vec }[] = new Array(54);
  const axisOf = (letter: string): Vec => FACE_AXIS[FACES.indexOf(letter)];
  const posOf = (name: string): Vec => {
    const v: Vec = [0, 0, 0];
    for (const ch of name) {
      const a = axisOf(ch);
      v[0] += a[0]; v[1] += a[1]; v[2] += a[2];
    }
    return v;
  };
  for (let f = 0; f < 6; f++) geo[9 * f + 4] = { pos: FACE_AXIS[f], nrm: FACE_AXIS[f] };
  CORNER_FACELET.forEach((slots, ci) => {
    const pos = posOf(CORNER_COLOR[ci]);
    slots.forEach((idx) => {
      geo[idx] = { pos, nrm: FACE_AXIS[(idx / 9) | 0] };
    });
  });
  EDGE_FACELET.forEach((slots, ei) => {
    const pos = posOf(EDGE_COLOR[ei]);
    slots.forEach((idx) => {
      geo[idx] = { pos, nrm: FACE_AXIS[(idx / 9) | 0] };
    });
  });
  return geo;
})();

const GEO_INDEX = new Map<string, number>();
FACELET_GEO.forEach((g, i) => GEO_INDEX.set(g.pos.join(',') + '|' + g.nrm.join(','), i));

/** For each rotation: the facelet permutation and the face maps both ways. */
const ROT_DATA = ROTATIONS.map((rot) => {
  const perm = new Array<number>(54); // rotated[j] = original[perm[j]]
  for (let i = 0; i < 54; i++) {
    const g = FACELET_GEO[i];
    const j = GEO_INDEX.get(applyRot(g.pos, rot).join(',') + '|' + applyRot(g.nrm, rot).join(',')) as number;
    perm[j] = i;
  }
  const faceFwd = new Array<number>(6); // original face -> rotated face
  const faceBack = new Array<number>(6); // rotated face -> original face
  for (let f = 0; f < 6; f++) {
    const rf = AXIS_FACE.get(applyRot(FACE_AXIS[f], rot).join(',')) as number;
    faceFwd[f] = rf;
    faceBack[rf] = f;
  }
  return { perm, faceFwd, faceBack };
});

function rotateFacelets(s: string, rot: number): string {
  if (rot === 0) return s;
  const { perm, faceFwd } = ROT_DATA[rot];
  const out = new Array<string>(54);
  // Move every sticker by the rotation, then rename each colour by where its
  // centre travelled: the rotated cube described in the fixed frame, whose
  // centres are canonical again (a bare rotation permutes the centres, and
  // the cubie model — like the contest's checker — keeps centres fixed).
  for (let j = 0; j < 54; j++) out[j] = FACES[faceFwd[FACES.indexOf(s[perm[j]])]];
  return out.join('');
}

function mapMoves(moves: number[], faceMap: number[]): number[] {
  return moves.map((m) => faceMap[(m / 3) | 0] * 3 + (m % 3));
}

interface View {
  rot: number;
  inverse: boolean;
}

/** 6 views: the three axis choices, plain and inverted. */
const VIEWS: View[] = [];
for (let rot = 0; rot < 3; rot++) {
  VIEWS.push({ rot, inverse: false }, { rot, inverse: true });
}

/** The cube a view presents to the solver. */
function viewCube(facelets: string, view: View): Cubie {
  const parsed = fromFacelets(rotateFacelets(facelets, view.rot));
  if (parsed === null) throw new Error('rotated cube does not parse');
  return view.inverse ? inverseCubie(parsed) : parsed;
}

/** An original-cube solution expressed in the view's moves. */
function toViewMoves(moves: number[], view: View): number[] {
  const rotated = mapMoves(moves, ROT_DATA[view.rot].faceFwd);
  return view.inverse ? invertMoves(rotated) : rotated;
}

/** A view solution expressed back in the original cube's moves. */
function fromViewMoves(moves: number[], view: View): number[] {
  const unInverted = view.inverse ? invertMoves(moves) : moves;
  return mapMoves(unInverted, ROT_DATA[view.rot].faceBack);
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

const MOVE_NAME = (m: number) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Total improvement budget in expanded nodes, shared across the whole set
// as fair shares over every (cube, view) call. Sized from measurement: the
// 480M budget runs in at most ~29 s on this machine (12 fresh sets), leaving
// headroom for a slower grading CPU — a timeout would zero the set, which
// no marginal improvement is worth risking. 360M measured 732,634 and 600M
// measured 758,342 on the same 120 fresh cubes; the 480M budget with the
// seam-aware improvement measured 758,937 there, matching the 600M figure
// at a safer wall.
const TOTAL_BUDGET = 480_000_000;

function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

function solves(cube: Cubie, moves: number[]): boolean {
  return isSolved(applyMoves(cloneCubie(cube), moves));
}

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();

  const cubes: { id: string; facelets: string; cube: Cubie }[] = [];
  // Only directories are instances; a stray file in the input root must not
  // abort the set.
  for (const id of ids) {
    if (!lstatSync(join(I, id)).isDirectory()) continue;
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(facelets);
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    cubes.push({ id, facelets, cube });
  }

  // Stage 1 for every cube first (the inverse view only if the plain view
  // fails): a guaranteed answer on paper before any improvement starts.
  // Each view gets its own budget object, so a plain search that exhausts
  // its allowance cannot starve the inverse fallback it is supposed to
  // cover. The caps are far above anything a first solution has ever needed
  // (measured stage-1 spend is ~20M nodes for a whole set); they exist so a
  // pathological cube fails loudly instead of hanging.
  const answers = new Map<string, number[]>();
  for (const { id, cube } of cubes) {
    let sol = firstSolution(cube, { left: 20_000_000 });
    if (sol === null) {
      const inv = firstSolution(inverseCubie(cube), { left: 20_000_000 });
      if (inv !== null) sol = invertMoves(inv);
    }
    if (sol === null) throw new Error(`${id}: no solution found`);
    if (!solves(cube, sol)) throw new Error(`${id}: internal error — stage-1 solution does not solve the cube`);
    answers.set(id, sol);
  }
  const stage1Answers = new Map(answers);

  // One improvement call: run improveSolution in the view's frame from the
  // incumbent, keep the result only if it is shorter and verified. Returns
  // the nodes spent (grant minus what is left of the budget object).
  const improveCall = (ci: number, vi: number, budget: Budget, fromDepth: number, cap: number): number => {
    const entry = cubes[ci];
    const view = VIEWS[vi];
    const granted = budget.left;
    const incumbent = answers.get(entry.id) as number[];
    const viewIncumbent = toViewMoves(incumbent, view);
    const sol = improveSolution(viewCube(entry.facelets, view), budget, viewIncumbent, fromDepth, cap);
    const moves = fromViewMoves(sol, view);
    if (moves.length < incumbent.length && solves(entry.cube, moves)) {
      answers.set(entry.id, moves);
    }
    return granted - Math.max(0, budget.left);
  };

  // Improvement: fair shares over every (cube, view) call, recomputed as
  // calls finish so unspent nodes roll to the calls still to come. Each call
  // starts from the incumbent (expressed in the view's moves), so its whole
  // share goes into finding something shorter. Depths run progressively
  // from the lower bound to 12 inside each call, so cheap depths bank wins
  // before the expensive depth-12 enumeration starts.
  let budgetLeft = TOTAL_BUDGET;
  let remainingCalls = cubes.length * VIEWS.length;
  for (let ci = 0; ci < cubes.length; ci++) {
    for (let vi = 0; vi < VIEWS.length; vi++) {
      if (budgetLeft <= 0) break;
      const share: Budget = { left: Math.floor(budgetLeft / remainingCalls) };
      const granted = share.left;
      remainingCalls--;
      const spent = improveCall(ci, vi, share, 0, 12);
      budgetLeft -= granted - Math.max(0, share.left);
    }
  }

  // Final verification: any answer that somehow fails to solve falls back to
  // its verified stage-1 answer. Nothing unverified is ever written.
  for (const { id, cube } of cubes) {
    let moves = answers.get(id) as number[];
    if (!solves(cube, moves)) moves = stage1Answers.get(id) as number[];
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(MOVE_NAME).join(' ') + '\n');
  }
}

main();
