// Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, implemented from
// scratch. One program answers 10 scrambled cubes in a single run.
//
// The cube: 54-letter facelet strings in Kociemba order (faces U, R, F, D, L, B).
// A move is a face letter with an optional 2 or ' (half-turn metric). The solver
// works in cubie coordinates: corner/edge permutation and orientation, grouped
// into Kociemba's phase-1 coordinates (edge flip, corner twist, E-slice
// positions) and phase-2 coordinates (corner permutation, UD-edge permutation,
// E-slice order, corner parity). Every move table and pruning table is derived
// at startup by simulating the cubie model and by breadth-first search from
// the solved state; nothing is shipped as a lookup table.
//
// The search is iterative deepening on total length: phase 1 reaches the
// subgroup <U, D, R2, L2, F2, B2>, phase 2 finishes inside it. A fixed node
// budget bounds the work, so two runs on the same input write the same bytes:
// the search never reads the clock, randomness, or the environment.
//
// Basic quarter-turn cubie tables below were derived from the facelet geometry
// (3D rotations of the net) and checked against the reference model.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ the cube

const FACES = 'URFDLB';
// Corner positions URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edge positions UR,
// UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR. Each triple/pair lists the
// facelets of the position, primary (U/D, or F/B for slice edges) first.
const F = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [F('U', 9), F('R', 1), F('F', 3)], [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)], [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)], [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)], [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET = [
  [F('U', 6), F('R', 2)], [F('U', 8), F('F', 2)], [F('U', 4), F('L', 2)], [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)], [F('D', 2), F('F', 8)], [F('D', 4), F('L', 8)], [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)], [F('F', 4), F('L', 6)], [F('B', 6), F('L', 4)], [F('B', 4), F('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns as cubie permutations and orientation deltas.
// move[to] = the position the cubie at `to` came from; orientation deltas add
// to the incoming cubie's orientation (mod 3 corners, mod 2 edges).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A scratch cubie cube. apply(face, times) turns a face; coords read/write
// the coordinate values defined below.
function freshCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function applyFace(cube, face, times) {
  const m = BASIC[face];
  for (let k = 0; k < times; k++) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = cube.cp[from]; co[to] = (cube.co[from] + m.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = cube.ep[from]; eo[to] = (cube.eo[from] + m.eo[to]) % 2; }
    cube.cp = cp; cube.co = co; cube.ep = ep; cube.eo = eo;
  }
  return cube;
}

/** The cube a 54-letter facelet string names, or null when it names none. */
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cube = freshCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cube.cp[i] = j;
    cube.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    cube.ep[i] = j;
    cube.eo[i] = o;
  }
  if (renderFacelets(cube) !== s) return null;
  return cube;
}

function renderFacelets(cube) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + cube.co[i]) % 3]] = CORNER_COLOR[cube.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + cube.eo[i]) % 2]] = EDGE_COLOR[cube.ep[i]][n];
  return out.join('');
}

// ------------------------------------------------------------- combinatorics

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n <= 12; n++) { CNK[n][0] = 1; CNK[n][n] = 1; for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k]; }

// Rank of a k-subset of {0..n-1} given its sorted positions (combinadic).
function combRank(positions) {
  let rank = 0;
  for (let i = 0; i < positions.length; i++) rank += CNK[positions[i]][i + 1];
  return rank;
}
// Sorted positions of the combination with the given rank.
function combUnrank(rank, n, k) {
  const positions = new Array(k);
  let rest = rank;
  for (let i = k; i >= 1; i--) {
    let p = i - 1;
    while (CNK[p + 1][i] <= rest) p++;
    positions[i - 1] = p;
    rest -= CNK[p][i];
  }
  return positions;
}
// Lehmer rank of an ordering: `order` lists the cubie ids in position order;
// `ids` is the sorted list of the cubies involved.
function permRank(order, ids) {
  const rest = ids.slice();
  let rank = 0;
  for (let i = 0; i < order.length; i++) {
    const at = rest.indexOf(order[i]);
    rank += at * FACT[order.length - 1 - i];
    rest.splice(at, 1);
  }
  return rank;
}
function permUnrank(rank, ids) {
  const rest = ids.slice();
  const order = new Array(ids.length);
  for (let i = 0; i < ids.length; i++) {
    const f = FACT[ids.length - 1 - i];
    const at = (rank / f) | 0;
    rank -= at * f;
    order[i] = rest.splice(at, 1)[0];
  }
  return order;
}

// A permutation coordinate: which positions hold the cubies in `ids` (a
// combination of the universe) and in what order. index = comb * k! + perm.
// With `reverse`, combinations are numbered from the end of the universe, so
// the solved arrangement has combination rank 0 (the slice coordinate uses
// this: the slice edges belong at the last four edge positions). The order is
// always the cubies' order scanning positions in ascending order.
function permCoordGet(perm, ids, universe, reverse = false) {
  const positions = [];
  const order = [];
  for (let j = 0; j < universe; j++) {
    const v = perm[j];
    if (v !== -1 && ids.includes(v)) { positions.push(reverse ? universe - 1 - j : j); order.push(v); }
  }
  positions.sort((a, b) => a - b);
  return combRank(positions) * FACT[ids.length] + permRank(order, ids);
}
function permCoordSet(perm, ids, universe, index, reverse = false) {
  for (let j = 0; j < universe; j++) perm[j] = -1;
  const comb = (index / FACT[ids.length]) | 0;
  const positions = combUnrank(comb, universe, ids.length);
  const order = permUnrank(index % FACT[ids.length], ids);
  for (let t = 0; t < ids.length; t++) {
    const j = reverse ? universe - 1 - positions[ids.length - 1 - t] : positions[t];
    perm[j] = order[t];
  }
  return perm;
}

const SLICE_EDGES = [8, 9, 10, 11]; // FR, FL, BL, BR
const UD_CORNERS = [0, 1, 2, 3, 4, 5]; // URF..DLF
const UD_EDGES = [0, 1, 2, 3, 4, 5]; // UR..DF
// The UD-edge coordinate is split in two halves for phase 1: the first three
// UD edges and the last three. Each half is meaningful for every cube (unlike
// the combined coordinate, which only spans its table inside the subgroup),
// and the two halves merge back into it once phase 1 is reached.
const UD_EDGES_A = [0, 1, 2]; // UR, UF, UL
const UD_EDGES_B = [3, 4, 5]; // UB, DR, DF

function twistGet(cube) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; }
function twistSet(cube, v) {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { cube.co[i] = v % 3; parity += cube.co[i]; v = (v / 3) | 0; }
  cube.co[7] = (3 - (parity % 3)) % 3;
}
function flipGet(cube) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; }
function flipSet(cube, v) {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { cube.eo[i] = v % 2; parity += cube.eo[i]; v = (v / 2) | 0; }
  cube.eo[11] = parity % 2;
}

// ------------------------------------------------------------------- tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495; // combinations of 4 slice edges among 12 slots
const N_SLICE_ORDER = 24; // their order
const N_SL = N_SLICE * N_SLICE_ORDER; // 11880
const N_CP6 = 20160; // corners 0..5 among 8
const N_EP6 = 20160; // edges 0..5 among the 8 UD positions (subgroup only)
const N_SUB = 1320; // three UD edges among 12 positions
const N_MERGE = 336; // three UD edges among the 8 UD positions

const T = {};
let TABLES_READY = false;

// Move table for one coordinate: table[coord * 18 + move], built by simu-
// lating the cubie model. `set`/`get` read the coordinate on a scratch cube.
function buildMoveTable(size, set, get) {
  const table = new Int32Array(size * 18);
  const cube = freshCube();
  for (let i = 0; i < size; i++) {
    set(cube, i);
    for (let face = 0; face < 6; face++) {
      for (let power = 0; power < 3; power++) {
        applyFace(cube, face, 1);
        table[i * 18 + face * 3 + power] = get(cube);
      }
      applyFace(cube, face, 1); // fourth quarter turn restores the cube
    }
  }
  return table;
}

// Breadth-first distances from index 0 over `moves`, with `next(i, m)`.
// Queue BFS: every state is settled the first time it is reached.
function buildPruneTable(size, moves, next) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  dist[0] = 0;
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = dist[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (dist[j] === 255) { dist[j] = d; queue[tail++] = j; }
    }
  }
  return dist;
}

function buildTables() {
  if (TABLES_READY) return;
  T.twist = buildMoveTable(N_TWIST,
    (c, v) => twistSet(c, v), (c) => twistGet(c));
  T.flip = buildMoveTable(N_FLIP,
    (c, v) => flipSet(c, v), (c) => flipGet(c));
  T.sl = buildMoveTable(N_SL,
    (c, v) => permCoordSet(c.ep, SLICE_EDGES, 12, v, true),
    (c) => permCoordGet(c.ep, SLICE_EDGES, 12, true), false);
  T.cp6 = buildMoveTable(N_CP6,
    (c, v) => permCoordSet(c.cp, UD_CORNERS, 8, v),
    (c) => permCoordGet(c.cp, UD_CORNERS, 8), true);
  T.ep6 = buildMoveTable(N_EP6,
    (c, v) => permCoordSet(c.ep, UD_EDGES, 12, v),
    (c) => permCoordGet(c.ep, UD_EDGES, 12), false);
  T.urtoul = buildMoveTable(N_SUB,
    (c, v) => permCoordSet(c.ep, UD_EDGES_A, 12, v),
    (c) => permCoordGet(c.ep, UD_EDGES_A, 12), false);
  T.ubtodf = buildMoveTable(N_SUB,
    (c, v) => permCoordSet(c.ep, UD_EDGES_B, 12, v),
    (c) => permCoordGet(c.ep, UD_EDGES_B, 12), false);
  // Merge the two edge halves into the combined UD-edge coordinate. Only
  // subgroup states occur here (both halves under 336), where the halves
  // place disjoint edges and combine into one arrangement.
  T.merge = new Int32Array(N_MERGE * N_MERGE).fill(-1);
  {
    const a = freshCube();
    const b = freshCube();
    const merged = new Array(12);
    for (let x = 0; x < N_MERGE; x++) {
      for (let y = 0; y < N_MERGE; y++) {
        permCoordSet(a.ep, UD_EDGES_A, 12, x);
        permCoordSet(b.ep, UD_EDGES_B, 12, y);
        let clash = false;
        for (let i = 0; i < 12; i++) {
          if (a.ep[i] !== -1) {
            if (b.ep[i] !== -1) { clash = true; break; }
            merged[i] = a.ep[i];
          } else merged[i] = b.ep[i];
        }
        if (!clash) T.merge[x * N_MERGE + y] = permCoordGet(merged, UD_EDGES, 12);
      }
    }
  }

  const ALL = Array.from({ length: 18 }, (_, m) => m);
  // Phase-1 pruning: (flip, slice) and (twist, slice). The slice coordinate
  // of a state is the combination part of its slice coordinate; the order part
  // (0 here) cannot affect which combination a move reaches.
  const sliceAfter = (slice, m) => (T.sl[(slice * N_SLICE_ORDER) * 18 + m] / N_SLICE_ORDER) | 0;
  T.pruneFlipSlice = buildPruneTable(N_FLIP * N_SLICE, ALL, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + sliceAfter(slice, m);
  });
  T.pruneTwistSlice = buildPruneTable(N_TWIST * N_SLICE, ALL, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + sliceAfter(slice, m);
  });
  // Phase-2 pruning: (corner perm, slice order, parity) and (edge perm,
  // slice order, parity). A quarter turn flips corner parity, a half turn
  // does not. Inside phase 2 the slice combination is fixed, so only the
  // slice order (0..23) varies, and the slice move table rows 0..23 apply.
  const P2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
  const parityAfter = (parity, m) => parity ^ (m % 3 === 1 ? 0 : 1);
  T.pruneCp = buildPruneTable(N_CP6 * N_SLICE_ORDER * 2, P2, (i, m) => {
    const parity = i % 2;
    const sl = ((i / 2) | 0) % N_SLICE_ORDER;
    const cp = ((i / 2 / N_SLICE_ORDER) | 0);
    return (T.cp6[cp * 18 + m] * N_SLICE_ORDER + T.sl[sl * 18 + m]) * 2 + parityAfter(parity, m);
  });
  T.pruneEp = buildPruneTable(N_EP6 * N_SLICE_ORDER * 2, P2, (i, m) => {
    const parity = i % 2;
    const sl = ((i / 2) | 0) % N_SLICE_ORDER;
    const ep = ((i / 2 / N_SLICE_ORDER) | 0);
    return (T.ep6[ep * 18 + m] * N_SLICE_ORDER + T.sl[sl * 18 + m]) * 2 + parityAfter(parity, m);
  });
  TABLES_READY = true;
}

// ------------------------------------------------------------------- search

// Moves: face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVE_NAMES = Array.from({ length: 18 }, (_, m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]);
// Phase-2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Allowed successors after a move of face `last` (6 = none): never the same
// face twice running, and opposite faces only in the order U D, R L, F B.
function nextLists(moves) {
  return Array.from({ length: 7 }, (_, last) => {
    const out = [];
    for (const m of moves) {
      const face = (m / 3) | 0;
      if (last !== 6 && (face === last || last === face + 3)) continue;
      out.push(m);
    }
    return out;
  });
}
const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
const NEXT1 = nextLists(ALL_MOVES);
const NEXT2 = nextLists(MOVES2);

// Fixed node budget per cube: the search counts nodes, never the clock.
const NODE_BUDGET = 30000000;

function solveCube(cube) {
  buildTables();
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const sl0 = permCoordGet(cube.ep, SLICE_EDGES, 12, true);
  const slice0 = (sl0 / N_SLICE_ORDER) | 0;
  const cp60 = permCoordGet(cube.cp, UD_CORNERS, 8);
  const urtoul0 = permCoordGet(cube.ep, UD_EDGES_A, 12);
  const ubtodf0 = permCoordGet(cube.ep, UD_EDGES_B, 12);
  let parity0 = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) parity0++;
  parity0 %= 2;

  const path = new Int8Array(64);
  let best = null;
  let bestLen = 23; // one past the longest solution accepted
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) => Math.max(
    T.pruneFlipSlice[flip * N_SLICE + slice],
    T.pruneTwistSlice[twist * N_SLICE + slice]);
  const dist2 = (ep6, cp6, sl, parity) => Math.max(
    T.pruneEp[(ep6 * N_SLICE_ORDER + sl) * 2 + parity],
    T.pruneCp[(cp6 * N_SLICE_ORDER + sl) * 2 + parity]);

  function phase2(depth, togo, ep6, cp6, sl, parity, last) {
    if (++spent > NODE_BUDGET) { stop = true; return false; }
    if (togo === 0) return dist2(ep6, cp6, sl, parity) === 0;
    if (dist2(ep6, cp6, sl, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        T.ep6[ep6 * 18 + m], T.cp6[cp6 * 18 + m], T.sl[sl * 18 + m],
        parity ^ (m % 3 === 1 ? 0 : 1), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Replay the phase-1 path through the phase-2 coordinates, merging the
    // edge halves into the combined UD-edge coordinate at the subgroup.
    let cp6 = cp60, sl = sl0, parity = parity0;
    let urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      cp6 = T.cp6[cp6 * 18 + m];
      sl = T.sl[sl * 18 + m];
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
      parity ^= (m % 3 === 1 ? 0 : 1);
    }
    if (urtoul >= N_MERGE || ubtodf >= N_MERGE) return;
    const ep6 = T.merge[urtoul * N_MERGE + ubtodf];
    if (ep6 < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const slOrder = sl % N_SLICE_ORDER;
    for (let d2 = dist2(ep6, cp6, slOrder, parity); d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, ep6, cp6, slOrder, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > NODE_BUDGET) { stop = true; return; }
    if (togo === 0) {
      // In the subgroup, and the last phase-1 move is not itself a phase-2
      // move (a solution ending in one is found with a shorter phase 1).
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        (T.sl[(slice * N_SLICE_ORDER) * 18 + m] / N_SLICE_ORDER) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  if (best !== null) return best;

  // Fallback: a first-solution pass with a fresh budget, so an instance is
  // never left unanswered when any solution of at most 22 moves exists.
  spent = 0;
  stop = false;
  bestLen = 23;
  function phase1First(depth, togo, flip, twist, slice, last) {
    if (++spent > NODE_BUDGET * 4) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) {
        // Phase 2, first solution only, at most 22 moves total.
        let cp6 = cp60, sl = sl0, parity = parity0;
        let urtoul = urtoul0, ubtodf = ubtodf0;
        for (let i = 0; i < depth; i++) {
          const m = path[i];
          cp6 = T.cp6[cp6 * 18 + m];
          sl = T.sl[sl * 18 + m];
          urtoul = T.urtoul[urtoul * 18 + m];
          ubtodf = T.ubtodf[ubtodf * 18 + m];
          parity ^= (m % 3 === 1 ? 0 : 1);
        }
        if (urtoul >= N_MERGE || ubtodf >= N_MERGE) return;
        const ep6 = T.merge[urtoul * N_MERGE + ubtodf];
        if (ep6 < 0) return;
        const lastF = depth === 0 ? 6 : (path[depth - 1] / 3) | 0;
        const slOrder = sl % N_SLICE_ORDER;
        for (let d2 = dist2(ep6, cp6, slOrder, parity); depth + d2 <= 22; d2++) {
          if (phase2(depth, d2, ep6, cp6, slOrder, parity, lastF)) {
            best = Array.from(path.subarray(0, depth + d2));
            stop = true;
            return;
          }
          if (stop) return;
        }
      }
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1First(depth + 1, togo - 1,
        T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        (T.sl[(slice * N_SLICE_ORDER) * 18 + m] / N_SLICE_ORDER) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }
  // Note: phase2 shares `spent`/`stop` with the fallback; reset them above.
  for (let d1 = 0; d1 <= 22 && !stop && best === null; d1++) phase1First(0, d1, flip0, twist0, slice0, 6);
  return best ?? [];
}

// -------------------------------------------------------------------- driver

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(INPUT).sort()) {
  const cube = parseFacelets(readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
