// Neon Glide v1.0.0 — pure simulation core (no DOM, no Three.js).
//
// A 3D neon ice-slide puzzle: a glowing light-prism sits on a floating
// ice field (grid). The ONE mechanic: momentum sliding. Tap a
// direction (a discrete tap, never a hold) and the prism slides in
// that direction until a wall or stopper blocks it. Every slide costs
// 1 move against the field's move budget. Collect every energy core
// on your slide lines, then reach the exit gate to clear the field.
// Touch spikes or slide off an open edge into the void and the run
// fails. Planning the slide is the skill.
//
// The slide animation is live feedback of the player's own action
// (like a trail), never a prediction oracle: it shows where the
// prism goes NOW, not which way to slide next. There is no
// auto-slide, no ghost path, and no hint that names the next
// direction.
//
// Coordinates: grid cells (x east, y south, matching screen rows when
// viewed from the south). Directions: 'E' | 'W' | 'N' | 'S'.
//
// Deterministic: fields are hand-built from fixed grids; the slide
// and the solver give identical results for identical inputs.

export const VERSION = '1.0.0';

export const DIRS = {
  E: { x: 1, y: 0 },
  W: { x: -1, y: 0 },
  N: { x: 0, y: -1 },
  S: { x: 0, y: 1 },
};
export const DIR_LIST = ['E', 'W', 'N', 'S'];

// ---------------------------------------------------------------- helpers
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function cellKey(x, y) { return x + ',' + y; }
export function maskCount(mask) {
  let n = 0;
  let m = mask;
  while (m) { n += m & 1; m >>= 1; }
  return n;
}

// ---------------------------------------------------------------- fields
// Grid legend: '#' wall/stopper (blocks the slide), '.' ice floor,
// ' ' void (no platform — sliding there drops the prism), 'S' start,
// 'X' exit gate, 'C' energy core, '^' spikes (touch = fail).
// parMoves is the solver's minimum (verified by tests/bot.js);
// budget gives the player slack above it.
function parseField(def) {
  const rows = def.grid.length;
  const cols = Math.max(...def.grid.map((r) => r.length));
  const floor = new Set();
  const walls = new Set();
  const spikes = new Set();
  const cores = [];
  let start = null;
  let exit = null;
  for (let y = 0; y < rows; y++) {
    const row = def.grid[y];
    for (let x = 0; x < cols; x++) {
      const ch = row[x] || ' ';
      if (ch === ' ') continue;
      floor.add(cellKey(x, y));
      if (ch === '#') walls.add(cellKey(x, y));
      else if (ch === '^') spikes.add(cellKey(x, y));
      else if (ch === 'S') start = { x, y };
      else if (ch === 'X') exit = { x, y };
      else if (ch === 'C') cores.push({ x, y, index: cores.length });
    }
  }
  return { ...def, cols, rows, floor, walls, spikes, cores, start, exit };
}

export const FIELDS = [
  parseField({
    id: 1,
    name: 'First Glide',
    hint: 'Tap a direction and the prism slides until something stops it. Collect every core, then reach the gate.',
    accent: '#22e6ff',
    grid: [
      '##########',
      '#S..C..#.#',
      '#........#',
      '#.....C..#',
      '#.......^#',
      '##..C....#',
      '#.....#..#',
      '#........#',
      '#......X.#',
      '##########',
    ],
    budget: 7, parMoves: 5, parTime: 60,
  }),
  parseField({
    id: 2,
    name: 'Crossdrift',
    hint: 'Stoppers are steering. Every wall decides where the next slide begins.',
    accent: '#ff3df0',
    grid: [
      '###########',
      '#S.C..#...#',
      '#.........#',
      '#....C....#',
      '#.........#',
      '#^...#....#',
      '#........C#',
      '#.#...C...#',
      '#........##',
      '#.......X.#',
      '###########',
    ],
    budget: 9, parMoves: 7, parTime: 90,
  }),
  parseField({
    id: 3,
    name: 'Void Ledge',
    hint: 'The edge is open here. Mind the void — and the spikes on the wrong lines.',
    accent: '#b26bff',
    grid: [
      '############',
      '#S..C..#...#',
      '#........#.#',
      '#.#..CC....#',
      '##..C......#',
      '#.....#..C. ',
      '#.C........#',
      '#^.........#',
      '#....C....##',
      '#.#........#',
      '#........X.#',
      '############',
    ],
    budget: 11, parMoves: 9, parTime: 120,
  }),
  // M2 (v0.2.0): nine more hand-crafted fields. Solver pars form a
  // strictly increasing curve across all 12 fields: 5, 7, 9, 10, 11,
  // 12, 13, 14, 15, 16, 17, 18 (verified by tests/bot.js). Layouts
  // mix switchback snakes, spirals and vertical currents; late
  // fields add detour cores off the main route, spikes on the wrong
  // lines and open void edges.
  parseField({
    id: 4,
    name: 'Switchback',
    hint: 'The field folds back on itself. Every switchback is a decision — spend no slide twice.',
    accent: '#ffdf2e',
    grid: [
      '############',
      '#S..C......#',
      '#^.........#',
      '#...C......#',
      '#.........##',
      '#.....C....#',
      '##.........#',
      '#......C...#',
      '#.........##',
      '#......C...#',
      '##........X#',
      '############',
    ],
    budget: 13, parMoves: 10, parTime: 150,
  }),
  parseField({
    id: 5,
    name: 'Spiral Drift',
    hint: 'Drift the spiral inward. Every wall decides where the next slide begins.',
    accent: '#7dff4d',
    grid: [
      '#############',
      '#S..C..#^...#',
      '#.......#...#',
      '#.....C...C.#',
      '#...........#',
      '##..C......C#',
      '#.....#.C...#',
      '#.C#...C....#',
      '#..........##',
      '#....C...#..#',
      '#.#.C.......#',
      '#........X#.#',
      '#############',
    ],
    budget: 14, parMoves: 11, parTime: 165,
  }),
  parseField({
    id: 6,
    name: 'Shardfall',
    hint: 'Shards fall in lines. Ride each line to its end before you turn.',
    accent: '#ff5200',
    grid: [
      '##############',
      '#S...C.......#',
      '#^...........#',
      '#....C.......#',
      '#...........##',
      '#......C.....#',
      '##...........#',
      '#........C...#',
      '#...........##',
      '#........C...#',
      '##...........#',
      '#......C.....#',
      '#X..........##',
      '##############',
    ],
    budget: 15, parMoves: 12, parTime: 180,
  }),
  parseField({
    id: 7,
    name: 'Twin Currents',
    hint: 'Currents run the length of the field. Cross them in order or drift in circles.',
    accent: '#00ffc8',
    grid: [
      '###############',
      '#S^...#...#...#',
      '#.............#',
      '#.............#',
      '#.............#',
      '#C.C..........#',
      '#.............#',
      '#....C.......C#',
      '#..........C..#',
      '#......C.C....#',
      '#.............#',
      '#.....^......X#',
      '#............##',
      '#...#...#...#.#',
      '###############',
    ],
    budget: 16, parMoves: 13, parTime: 195,
  }),
  parseField({
    id: 8,
    name: 'Glacier Maze',
    hint: 'A maze of stoppers on open ice. One core waits off the main route — detour for it.',
    accent: '#4dc3ff',
    grid: [
      '###############',
      '#S...C........#',
      '#C.........^..#',
      '#....C........#',
      '#............##',
      '#......C......#',
      '##............#',
      '#........C....#',
      '#..........^.##',
      '#........C....#',
      '##............#',
      '#.......C.....#',
      '#............##',
      '#......C...X#.#',
      '###############',
    ],
    budget: 17, parMoves: 14, parTime: 210,
  }),
  parseField({
    id: 9,
    name: 'Void Channels',
    hint: 'Void channels cut the field. The safe line is rarely the straight one.',
    accent: '#ff2e9e',
    grid: [
      '# #############',
      '#S...C........#',
      '##.....C.^....#',
      '#.......C...#.#',
      '#..#..........#',
      '#....C....#...#',
      '#....#........#',
      '#......X#..C..#',
      '#........C....#',
      '#..C#..C.....C ',
      '#C.......#....#',
      '#.#...C.......#',
      '#..........#..#',
      '#......C......#',
      '###############',
    ],
    budget: 19, parMoves: 15, parTime: 225,
  }),
  parseField({
    id: 10,
    name: 'Crystal Run',
    hint: 'A long crystal run. One core waits off the main run — plan the detour.',
    accent: '#00ff88',
    grid: [
      '#################',
      '#S....C.........#',
      '#C...........^..#',
      '#.....C.........#',
      '#..............##',
      '#.......C.......#',
      '##..............#',
      '#..........C....#',
      '#............^.##',
      '#..........C....#',
      '##..............#',
      '#........C......#',
      '#..............##',
      '#........C......#',
      '##..............#',
      '#...........#X..#',
      '#################',
    ],
    budget: 20, parMoves: 16, parTime: 240,
  }),
  parseField({
    id: 11,
    name: 'Aurora Field',
    hint: 'Aurora bands run end to end. Follow each band home before you chase the gate.',
    accent: '#ff9f1c',
    grid: [
      '#################',
      '#S^...#...#...#.#',
      '#...............#',
      '#...............#',
      '#...............#',
      '#C.C............#',
      '#...............#',
      '#....C..........#',
      '#..........C.C..#',
      '#...............#',
      '#......C.C......#',
      '#..............##',
      '#.C............X#',
      '#...............#',
      '#...#...#...#...#',
      '#################',
    ],
    budget: 21, parMoves: 17, parTime: 255,
  }),
  parseField({
    id: 12,
    name: 'Zero Drift',
    hint: 'Zero drift: every slide must land exactly. The crown field — spend nothing twice.',
    accent: '#ff3860',
    grid: [
      '# ###############',
      '#S....C.........#',
      '##.....^.C......#',
      '#........C....#.#',
      '#..#............#',
      '#.....C.....#...#',
      '#....#..........#',
      ' .......C.#.....#',
      '#......^.....C..#',
      '#.....#X...C....#',
      '#..C.C...#.....C#',
      '#C..#...C.......#',
      '#..........#....#',
      '#.#....C........#',
      '#......C.....#..#',
      '#.......C.......#',
      '#################',
    ],
    budget: 22, parMoves: 18, parTime: 270,
  }),
];

export function fieldById(id) {
  return FIELDS.find((f) => f.id === id) || null;
}

export function coreAt(field, x, y) {
  return field.cores.find((c) => c.x === x && c.y === y) || null;
}
export function isFloor(field, x, y) { return field.floor.has(cellKey(x, y)); }
export function isWall(field, x, y) { return field.walls.has(cellKey(x, y)); }
export function isSpike(field, x, y) { return field.spikes.has(cellKey(x, y)); }

// ---------------------------------------------------------------- slide sim
// Pure slide: from (x, y) in direction dir, step cell by cell until
// a wall stops the prism. Returns the path (cells entered, in
// order), the landing cell, cores collected along the way (indexes
// into field.cores), the updated mask, and the outcome:
// 'landed' | 'spike' | 'void' | 'exit' (exit only counts as a win
// when every core is collected — the caller decides; here 'exit'
// just means the prism entered the gate cell with the mask complete)
// | 'blocked' (a wall is immediately adjacent: no movement).

export function simulateSlide(field, x, y, dir, collectedMask) {
  const d = DIRS[dir];
  const total = field.cores.length;
  const fullMask = (1 << total) - 1;
  let mask = collectedMask;
  const path = [];
  const got = [];
  let cx = x;
  let cy = y;
  const startCore = coreAt(field, cx, cy);
  if (startCore && !(mask & (1 << startCore.index))) {
    mask |= (1 << startCore.index);
    got.push(startCore.index);
  }
  if (cx === field.exit.x && cy === field.exit.y && mask === fullMask) {
    return { path, x: cx, y: cy, mask, got, outcome: 'exit' };
  }
  while (true) {
    const nx = cx + d.x;
    const ny = cy + d.y;
    if (!isFloor(field, nx, ny)) {
      return { path, x: cx, y: cy, mask, got, outcome: 'void' };
    }
    if (isWall(field, nx, ny)) {
      return { path, x: cx, y: cy, mask, got, outcome: path.length === 0 ? 'blocked' : 'landed' };
    }
    cx = nx; cy = ny;
    path.push({ x: cx, y: cy });
    if (isSpike(field, cx, cy)) {
      return { path, x: cx, y: cy, mask, got, outcome: 'spike' };
    }
    const c = coreAt(field, cx, cy);
    if (c && !(mask & (1 << c.index))) {
      mask |= (1 << c.index);
      got.push(c.index);
    }
    if (cx === field.exit.x && cy === field.exit.y && mask === fullMask) {
      return { path, x: cx, y: cy, mask, got, outcome: 'exit' };
    }
  }
}

// ---------------------------------------------------------------- solver
// BFS over (position, collected-core mask). Returns { moves, path }
// with path a list of directions, or null if unsolvable. This is
// the decision bot's brain: real search decisions, exercised through
// the same slide() hook the player uses (tests/bot.js replays the
// solution move by move).
export function solve(field) {
  const fullMask = (1 << field.cores.length) - 1;
  const startKey = field.start.x + ',' + field.start.y + '|' + 0;
  const queue = [{ x: field.start.x, y: field.start.y, mask: 0, path: [] }];
  const seen = new Set([startKey]);
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const dir of DIR_LIST) {
      const s = simulateSlide(field, cur.x, cur.y, dir, cur.mask);
      const path = [...cur.path, dir];
      if (s.outcome === 'exit') return { moves: path.length, path };
      if (s.outcome !== 'landed') continue;
      const k = s.x + ',' + s.y + '|' + s.mask;
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push({ x: s.x, y: s.y, mask: s.mask, path });
    }
  }
  return null;
}

// Solve from a live run state (used by the in-game autopilot/demo so
// it can recover from any position, not just the field start).
export function solveFrom(field, x, y, collectedMask) {
  const fullMask = (1 << field.cores.length) - 1;
  const startKey = x + ',' + y + '|' + collectedMask;
  const queue = [{ x, y, mask: collectedMask, path: [] }];
  const seen = new Set([startKey]);
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const dir of DIR_LIST) {
      const s = simulateSlide(field, cur.x, cur.y, dir, cur.mask);
      const path = [...cur.path, dir];
      if (s.outcome === 'exit') return { moves: path.length, path };
      if (s.outcome !== 'landed') continue;
      const k = s.x + ',' + s.y + '|' + s.mask;
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push({ x: s.x, y: s.y, mask: s.mask, path });
    }
  }
  return null;
}

// ---------------------------------------------------------------- endless
// M4: Endless Glide — seeded scaling depths. Each depth is a fresh
// generated ice field (bigger, more cores, more stoppers, spikes from
// depth 3, open void edges from depth 5, less budget slack as you
// descend), verified solvable by the same BFS solver before it is
// handed to the player. Generation is deterministic from (seed,
// depth): the same pair always builds the same depth, so a restart
// replays the identical run and the bot harness can gate every depth.
//
// Cores are placed constructively: only on cells crossed by a
// non-lethal slide between reachable landing cells, so every core is
// collectible by construction (random placement left most late-depth
// cores off every slide line — measured, then fixed). The solver
// still has the final say: a candidate whose par falls outside the
// depth's band is rejected and the next candidate is drawn. Two
// phases (strict band, then any solvable depth) so generation can
// never hang or hand back an impossible puzzle.
export const ENDLESS_ACCENTS = ['#22e6ff', '#ff3df0', '#b26bff', '#ffd23d', '#7dff4d', '#ff9f1c'];
export function endlessCoreCount(depth) {
  return Math.min(10, 2 + depth);
}
export function endlessSlackFrac(depth) {
  // Budget slack above par shrinks as you descend: ~47% at depth 1
  // (teaching), ~20% at depth 10, floored at 15% — the deeper you
  // go, the fewer wasted slides you can afford.
  return Math.max(0.15, 0.5 - depth * 0.03);
}
// Cells crossed by non-lethal slides between reachable landing cells
// (the constructive core-placement surface for the generator).
function slideLineCells(field) {
  const seen = new Set([cellKey(field.start.x, field.start.y)]);
  const queue = [{ x: field.start.x, y: field.start.y }];
  const crossed = new Map();
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const dir of DIR_LIST) {
      const s = simulateSlide(field, cur.x, cur.y, dir, 0);
      if (s.outcome !== 'landed' && s.outcome !== 'exit') continue;
      for (const c of s.path) crossed.set(cellKey(c.x, c.y), c);
      const k = cellKey(s.x, s.y);
      if (!seen.has(k)) { seen.add(k); queue.push({ x: s.x, y: s.y }); }
    }
  }
  return crossed;
}
export function generateEndlessField(seed, depth) {
  const cols = Math.min(16, 9 + Math.floor(depth / 2));
  const rows = Math.min(16, 9 + Math.floor(depth / 2));
  const coreTotal = endlessCoreCount(depth);
  const wallTotal = Math.min(12, 2 + depth);
  const spikeTotal = depth >= 3 ? Math.min(4, depth - 2) : 0;
  const voidTotal = depth >= 5 ? Math.min(2, Math.floor((depth - 3) / 3)) : 0;
  const minPar = 4 + Math.min(6, depth);
  const maxPar = 16 + depth * 2;
  const rng = mulberry32((Math.imul(seed + 1, 2654435761) + Math.imul(depth, 40503)) >>> 0);
  const pick = (n) => Math.floor(rng() * n);
  for (let phase = 0; phase < 2; phase++) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const grid = Array.from({ length: rows }, (_, y) =>
        Array.from({ length: cols }, (_, x) => (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) ? '#' : '.'));
      const start = { x: 1 + pick(2), y: 1 + pick(2) };
      const exit = { x: cols - 2 - pick(2), y: rows - 2 - pick(2) };
      if (Math.abs(exit.x - start.x) + Math.abs(exit.y - start.y) < Math.floor((cols + rows) * 0.55)) continue;
      const taken = new Set([cellKey(start.x, start.y), cellKey(exit.x, exit.y)]);
      const far = (x, y, d) => Math.abs(x - start.x) + Math.abs(y - start.y) >= d && Math.abs(x - exit.x) + Math.abs(y - exit.y) >= d;
      let wallsPlaced = 0;
      let guard = 0;
      while (wallsPlaced < wallTotal && guard++ < 300) {
        const x = 1 + pick(cols - 2);
        const y = 1 + pick(rows - 2);
        if (taken.has(cellKey(x, y)) || !far(x, y, 1)) continue;
        taken.add(cellKey(x, y));
        grid[y][x] = '#';
        wallsPlaced++;
      }
      let spikesPlaced = 0;
      guard = 0;
      while (spikesPlaced < spikeTotal && guard++ < 300) {
        const x = 1 + pick(cols - 2);
        const y = 1 + pick(rows - 2);
        if (taken.has(cellKey(x, y)) || !far(x, y, 2)) continue;
        taken.add(cellKey(x, y));
        grid[y][x] = '^';
        spikesPlaced++;
      }
      let voidsPlaced = 0;
      guard = 0;
      while (voidsPlaced < voidTotal && guard++ < 100) {
        const side = pick(4);
        let x;
        let y;
        if (side === 0) { x = 1 + pick(cols - 2); y = 0; }
        else if (side === 1) { x = 1 + pick(cols - 2); y = rows - 1; }
        else if (side === 2) { x = 0; y = 1 + pick(rows - 2); }
        else { x = cols - 1; y = 1 + pick(rows - 2); }
        if (grid[y][x] !== '#') continue;
        grid[y][x] = ' ';
        voidsPlaced++;
      }
      grid[start.y][start.x] = 'S';
      grid[exit.y][exit.x] = 'X';
      const bare = parseField({
        id: 'E' + depth, name: 'Depth ' + depth, hint: '', accent: '#22e6ff',
        grid: grid.map((r) => r.join('')), budget: 0, parMoves: 0, parTime: 0,
      });
      const crossed = slideLineCells(bare);
      const candidates = [...crossed.values()].filter((c) =>
        !(c.x === start.x && c.y === start.y) && !(c.x === exit.x && c.y === exit.y) && far(c.x, c.y, 2));
      if (candidates.length < coreTotal) continue;
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = pick(i + 1);
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
      const cores = [];
      for (const c of candidates) {
        if (cores.length >= coreTotal) break;
        if (cores.some((o) => Math.abs(o.x - c.x) + Math.abs(o.y - c.y) < 3)) continue;
        cores.push(c);
      }
      if (cores.length < coreTotal) continue;
      for (const c of cores) grid[c.y][c.x] = 'C';
      const field = parseField({
        id: 'E' + depth,
        name: 'Depth ' + depth,
        hint: depth === 1
          ? 'Endless Glide — clear depths to climb. One fail ends the run; every depth is deeper and tighter than the last.'
          : `Endless depth ${depth} — collect every core, then the gate. The deeper you go, the less slack you get.`,
        accent: ENDLESS_ACCENTS[(depth - 1) % ENDLESS_ACCENTS.length],
        grid: grid.map((r) => r.join('')),
        budget: 0, parMoves: 0, parTime: 0,
      });
      const sol = solve(field);
      if (!sol) continue;
      if (phase === 0 && (sol.moves < minPar || sol.moves > maxPar)) continue;
      field.parMoves = sol.moves;
      field.budget = sol.moves + Math.max(2, Math.round(sol.moves * endlessSlackFrac(depth)));
      // M5: par time at the campaign rate (~12s/move, e.g. field 1 is
      // 60s for par 5) so a par-exact endless clear can actually earn
      // rank S — at the old 8s/move a perfect clear still ranked A.
      field.parTime = sol.moves * 12;
      field.seed = seed;
      field.depth = depth;
      field.endless = true;
      return field;
    }
  }
  return null;
}

// ---------------------------------------------------------------- run state

export function createRun(field) {
  return {
    field,
    x: field.start.x,
    y: field.start.y,
    moves: 0,
    time: 0,
    phase: 'playing', // 'playing' | 'won' | 'lost'
    collectedMask: 0,
    deniedReason: null, // 'wall' | 'budget' | 'none' — read by the game for the post-action cue
    lastSlide: null, // { path, outcome, got, fromX, fromY, dir } — the game animates + announces this
    lastCore: null, // { index, count, total } — the core the game should announce
    lastEvent: null, // { type, ... } for the game layer's feedback
    failReason: null, // 'spike' | 'void' | 'budget' on a loss
    score: 0,
    scoreParts: null, // { clear, cores, efficiency, time } on a win, { cores } on a loss
  };
}

export function startRun(fieldId) {
  const field = fieldById(fieldId);
  if (!field) return null;
  return createRun(field);
}

export function coresCollected(run) {
  return maskCount(run.collectedMask);
}
export function movesLeft(run) {
  return run.field.budget - run.moves;
}
export function allCores(run) {
  return coresCollected(run) === run.field.cores.length;
}

export const CORE_VALUE = 250; // points per core (live HUD score)
// M5: a core banks at full value win or lose — the loss penalty is
// the missing clear/efficiency/time bonuses, not a clawback. At the
// old 100/core the endless HUD showed 250/core during play and the
// banked total visibly dropped on a loss, which read as lost points.
export const CORE_VALUE_LOSS = 250; // points per core banked on a loss

export function finishScore(run) {
  const cores = coresCollected(run);
  if (run.phase === 'won') {
    const eff = Math.max(0, run.field.budget - run.moves) * 100;
    const timeBonus = Math.max(0, Math.round((run.field.parTime - run.time) * 10));
    run.scoreParts = { clear: 1000, cores: cores * CORE_VALUE, efficiency: eff, time: timeBonus };
    run.score = 1000 + cores * CORE_VALUE + eff + timeBonus;
  } else {
    run.scoreParts = { cores: cores * CORE_VALUE_LOSS };
    run.score = cores * CORE_VALUE_LOSS;
  }
  return run.score;
}

// Live (provisional) score shown on the HUD during play: cores banked
// so far at clear value. The clear/efficiency/time bonuses only land
// on the win, so the HUD never promises points the run hasn't earned
// yet — but it also never sits at 0 while cores are being collected
// (M1/M2 playtest note, closed in M3).
export function liveScore(run) {
  if (!run) return 0;
  if (run.phase === 'won' || run.phase === 'lost') return run.score;
  return coresCollected(run) * CORE_VALUE;
}

// Clear ranks: all three tiers must be reachable inside the move
// budget. S = par moves, fast; B = spent slack moves AND slow;
// everything else is A (same rule as Neon Prism M4 / Neon Pivot).
export function rankFor(run) {
  if (!run || run.phase !== 'won') return null;
  const { parMoves, parTime } = run.field;
  const efficient = run.moves <= parMoves;
  const swift = run.time <= parTime;
  if (efficient && swift) return 'S';
  if (!efficient && run.time > parTime * 1.5) return 'B';
  return 'A';
}

// Slide the prism. dir is 'E' | 'W' | 'N' | 'S'. Every slide costs 1
// move — including a slide into an adjacent wall, which is denied
// by name ('wall') but still spends the move, so spamming one
// direction burns the budget and loses. Returns an outcome string:
// 'moved' | 'won' | 'spike' | 'void' | 'budget' | 'wall' | 'nomoves'
// | 'over'. Never silence: every denial names its reason via
// run.deniedReason / run.lastEvent (Tide lesson).
export function slide(run, dir) {
  run.deniedReason = null;
  run.lastCore = null;
  if (run.phase !== 'playing') {
    run.deniedReason = 'none';
    run.lastEvent = { type: 'over' };
    return 'over';
  }
  if (!DIRS[dir]) {
    run.deniedReason = 'none';
    run.lastEvent = { type: 'over' };
    return 'over';
  }
  if (run.moves >= run.field.budget) {
    run.deniedReason = 'budget';
    run.lastEvent = { type: 'nomoves' };
    return 'nomoves';
  }
  const fromX = run.x;
  const fromY = run.y;
  const s = simulateSlide(run.field, fromX, fromY, dir, run.collectedMask);
  run.moves += 1;
  run.lastSlide = { ...s, fromX, fromY, dir };
  run.x = s.x;
  run.y = s.y;
  run.collectedMask = s.mask;
  if (s.got.length > 0) {
    run.lastCore = { index: s.got[s.got.length - 1], count: maskCount(s.mask), total: run.field.cores.length };
  }
  if (s.outcome === 'blocked') {
    run.deniedReason = 'wall';
    run.lastEvent = { type: 'wall', dir };
    if (run.moves >= run.field.budget) {
      run.phase = 'lost';
      run.failReason = 'budget';
      finishScore(run);
      return 'budget';
    }
    return 'wall';
  }
  if (s.outcome === 'exit') {
    run.phase = 'won';
    finishScore(run);
    run.lastEvent = { type: 'won' };
    return 'won';
  }
  if (s.outcome === 'spike' || s.outcome === 'void') {
    run.phase = 'lost';
    run.failReason = s.outcome;
    finishScore(run);
    run.lastEvent = { type: s.outcome, dir };
    return s.outcome;
  }
  // Landed.
  if (s.got.length > 0) {
    run.lastEvent = { type: 'core', index: run.lastCore.index, count: run.lastCore.count, total: run.lastCore.total };
  } else if (run.x === run.field.exit.x && run.y === run.field.exit.y && !allCores(run)) {
    run.lastEvent = { type: 'exitlocked', count: coresCollected(run), total: run.field.cores.length };
  } else {
    run.lastEvent = { type: 'moved', dir };
  }
  if (run.moves >= run.field.budget) {
    run.phase = 'lost';
    run.failReason = 'budget';
    finishScore(run);
    return 'budget';
  }
  return 'moved';
}

// ---------------------------------------------------------------- save
export const RANK_ORDER = { B: 1, A: 2, S: 3 };
export function defaultSave() {
  return {
    version: 1,
    best: {}, // fieldId -> { score, moves, time, won, rank? }
    unlocked: 1, // highest field id unlocked
    endless: { bestDepth: 0, bestScore: 0 }, // M4: Endless Glide bests (depths cleared, total score)
    settings: {
      muted: false, volume: 60, shake: 100, music: true, sfx: true,
      flash: true, textSize: 'normal', contrast: false,
    },
  };
}
export function serializeSave(save) { return JSON.stringify(save); }
export function parseSave(raw) {
  try {
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object') return defaultSave();
    const d = defaultSave();
    const best = {};
    for (const [id, entry] of Object.entries(s.best || {})) {
      if (!entry || typeof entry !== 'object') continue;
      const kept = { ...entry };
      if (kept.rank !== undefined && !['S', 'A', 'B'].includes(kept.rank)) delete kept.rank;
      best[id] = kept;
    }
    const endlessRaw = (s.endless && typeof s.endless === 'object') ? s.endless : {};
    return {
      version: 1,
      best,
      unlocked: Number.isInteger(s.unlocked) ? clamp(s.unlocked, 1, FIELDS.length) : 1,
      endless: {
        bestDepth: Number.isInteger(endlessRaw.bestDepth) && endlessRaw.bestDepth > 0 ? endlessRaw.bestDepth : 0,
        bestScore: Number.isInteger(endlessRaw.bestScore) && endlessRaw.bestScore > 0 ? endlessRaw.bestScore : 0,
      },
      settings: { ...d.settings, ...(s.settings || {}) },
    };
  } catch {
    return defaultSave();
  }
}
export function recordBest(save, fieldId, result) {
  if (!result.won) return save;
  const prev = save.best[fieldId];
  const better = !prev || result.score > prev.score;
  let rank = prev ? prev.rank : undefined;
  const r = rankFor(result.run || result);
  if (r && (!rank || RANK_ORDER[r] > RANK_ORDER[rank])) rank = r;
  if (better) {
    save.best[fieldId] = { score: result.score, moves: result.moves, time: result.time, won: true };
  }
  if (rank && save.best[fieldId]) save.best[fieldId].rank = rank;
  if (fieldId < FIELDS.length && save.unlocked < fieldId + 1) save.unlocked = fieldId + 1;
  return save;
}
export function isFieldUnlocked(save, fieldId) {
  return fieldId <= save.unlocked;
}
// M4: bank an Endless Glide run's cleared depths + total score
// (max-only, so a short run never erases a long one).
export function recordEndlessBest(save, depthsCleared, totalScore) {
  if (!save.endless) save.endless = { bestDepth: 0, bestScore: 0 };
  if (depthsCleared > save.endless.bestDepth) save.endless.bestDepth = depthsCleared;
  if (totalScore > save.endless.bestScore) save.endless.bestScore = totalScore;
  return save;
}

// ---------------------------------------------------------------- feedback
// Game-feel tiers (same shape as the other games): every event fires
// a bundle of layered responses within ~100ms.
export const FEEDBACK = {
  slide: { trauma: 0.1, hitStop: 0, sfx: 'slide', flash: 0, particles: 8 },
  stop: { trauma: 0.14, hitStop: 0, sfx: 'stop', flash: 0, particles: 12 },
  core: { trauma: 0.4, hitStop: 0.05, sfx: 'core', flash: 0.08, particles: 26 },
  wall: { trauma: 0.18, hitStop: 0, sfx: 'wall', flash: 0, particles: 6 },
  exitlocked: { trauma: 0.12, hitStop: 0, sfx: 'exitlocked', flash: 0, particles: 8 },
  spike: { trauma: 0.8, hitStop: 0.12, sfx: 'spike', flash: 0.18, particles: 30 },
  void: { trauma: 0.8, hitStop: 0.12, sfx: 'fall', flash: 0.18, particles: 30 },
  budget: { trauma: 0.6, hitStop: 0.1, sfx: 'fail', flash: 0.12, particles: 16 },
  won: { trauma: 0.85, hitStop: 0.13, sfx: 'solve', flash: 0.2, particles: 60 },
  denied: { trauma: 0.08, hitStop: 0, sfx: 'denied', flash: 0, particles: 0 },
  queuefull: { trauma: 0.08, hitStop: 0, sfx: 'denied', flash: 0, particles: 0 },
};
export const FEEDBACK_TIERS = {
  small: { trauma: [0.1, 0.2], hitStop: 0 },
  medium: { trauma: [0.3, 0.5], hitStop: [0.04, 0.06] },
  large: { trauma: [0.7, 1.0], hitStop: [0.1, 0.15] },
};
export const FEEDBACK_LAYERS = ['sound', 'particles', 'shake', 'flash', 'number-pop'];
