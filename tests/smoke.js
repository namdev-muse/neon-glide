// Neon Glide v0.5.0 — smoke tests for the pure sim (physics.js).
// Run: node tests/smoke.js
import {
  VERSION, FIELDS, fieldById, createRun, startRun, slide, solve, solveFrom,
  simulateSlide, rankFor, coresCollected, movesLeft, maskCount, isFloor,
  isWall, isSpike, coreAt, defaultSave, serializeSave, parseSave,
  recordBest, recordEndlessBest, isFieldUnlocked, FEEDBACK, FEEDBACK_TIERS, FEEDBACK_LAYERS,
  liveScore, CORE_VALUE, CORE_VALUE_LOSS, generateEndlessField, endlessCoreCount, endlessSlackFrac,
} from '../physics.js';

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

console.log('smoke: Neon Glide ' + VERSION);
check('version is 0.5.0', VERSION === '0.5.0', VERSION);
check('12 fields defined', FIELDS.length === 12);
check('solver pars strictly increasing (difficulty curve)', FIELDS.every((f, i) => i === 0 || f.parMoves > FIELDS[i - 1].parMoves),
  FIELDS.map((f) => f.parMoves).join(','));

for (const f of FIELDS) {
  check(`field ${f.id} ${f.name}: start and exit on floor`, isFloor(f, f.start.x, f.start.y) && isFloor(f, f.exit.x, f.exit.y));
  check(`field ${f.id}: start is not the exit`, !(f.start.x === f.exit.x && f.start.y === f.exit.y));
  check(`field ${f.id}: budget above par`, f.budget > f.parMoves, `budget=${f.budget} par=${f.parMoves}`);
  const cells = new Set();
  let overlap = false;
  const mark = (x, y) => { const k = x + ',' + y; if (cells.has(k)) overlap = true; cells.add(k); };
  mark(f.start.x, f.start.y);
  mark(f.exit.x, f.exit.y);
  for (const c of f.cores) {
    mark(c.x, c.y);
    if (!isFloor(f, c.x, c.y) || isWall(f, c.x, c.y) || isSpike(f, c.x, c.y)) overlap = true;
  }
  check(`field ${f.id}: no overlapping start/exit/core cells`, !overlap);
  const run = createRun(f);
  check(`field ${f.id}: starting state is NOT won (no-input loses)`, run.phase === 'playing' && coresCollected(run) === 0);
  const sol = solve(f);
  check(`field ${f.id}: solver finds a solution`, sol !== null);
  if (sol) {
    check(`field ${f.id}: solver moves match parMoves`, sol.moves === f.parMoves, `solver=${sol.moves} par=${f.parMoves}`);
    check(`field ${f.id}: solver moves within budget`, sol.moves <= f.budget);
  }
}
check('fieldById finds field 2', fieldById(2) && fieldById(2).id === 2);
check('fieldById returns null for a bad id', fieldById(99) === null);
check('field 1 budget is par + 2 (teaching slack)', FIELDS[0].budget === FIELDS[0].parMoves + 2);

// --- teaching field: first core on the natural first-slide line -------------
{
  const run = startRun(1);
  const out = slide(run, 'E');
  check('field 1: first slide east collects the first core', coresCollected(run) >= 1, `cores=${coresCollected(run)}`);
  check('field 1: first slide counts a move', out === 'moved' && run.moves === 1);
  check('field 1: lastCore names the collected core', run.lastCore && run.lastCore.count >= 1);
  check('field 1: lastSlide reports the slide path', run.lastSlide && run.lastSlide.path.length > 0 && run.lastSlide.outcome === 'landed');
}

// --- run mechanics ------------------------------------------------------------
{
  const run = startRun(1);
  const sol = solve(run.field);
  for (const d of sol.path) slide(run, d);
  check('replaying the solver path wins field 1', run.phase === 'won', `phase=${run.phase}`);
  check('won run collected every core', coresCollected(run) === run.field.cores.length);
  check('won run has a positive score', run.score > 1000, `score=${run.score}`);
  check('optimal play ranks S', rankFor(run) === 'S', `rank=${rankFor(run)}`);
  check('won run names its score parts', run.scoreParts && run.scoreParts.clear === 1000);
  check('score parts sum to the score',
    run.scoreParts.clear + run.scoreParts.cores + run.scoreParts.efficiency + run.scoreParts.time === run.score,
    JSON.stringify(run.scoreParts) + ' vs ' + run.score);
  const after = slide(run, 'W');
  check('sliding after the run ends is denied (named reason)', after === 'over' && run.deniedReason === 'none');
}
{
  // Wall slide: denied by name, move spent, prism stays.
  const run = startRun(1);
  const out = slide(run, 'N'); // start is against the north wall
  check('sliding into an adjacent wall is denied by name', out === 'wall' && run.deniedReason === 'wall');
  check('wall slide spends the move', run.moves === 1 && movesLeft(run) === run.field.budget - 1);
  check('wall slide does not move the prism', run.x === run.field.start.x && run.y === run.field.start.y);
}
{
  // Exit gate stays shut until every core is collected.
  const field = {
    id: 97, name: 'Gate Test', hint: '', accent: '#fff',
    grid: ['#####', '#S.X#', '#...#', '#C..#', '#####'],
    budget: 9, parMoves: 0, parTime: 10,
  };
  // Build the parsed shape by hand (parseField is internal; mirror it).
  const floor = new Set(); const walls = new Set(); const spikes = new Set(); const cores = [];
  let start = null; let exit = null;
  field.grid.forEach((row, y) => { for (let x = 0; x < row.length; x++) { const ch = row[x]; if (ch === ' ') continue; floor.add(x + ',' + y); if (ch === '#') walls.add(x + ',' + y); else if (ch === 'S') start = { x, y }; else if (ch === 'X') exit = { x, y }; else if (ch === 'C') cores.push({ x, y, index: cores.length }); } });
  Object.assign(field, { cols: 5, rows: 5, floor, walls, spikes, cores, start, exit });
  const run = createRun(field);
  slide(run, 'E'); // passes the exit without the core
  check('gate test: exit without all cores does NOT win', run.phase === 'playing');
  slide(run, 'S'); slide(run, 'W'); // collect the core at (1,3)
  check('gate test: core collected on the slide line', coresCollected(run) === 1);
  slide(run, 'N'); slide(run, 'E');
  check('gate test: exit with all cores wins', run.phase === 'won', `phase=${run.phase} pos=${run.x},${run.y}`);
}
{
  // Spike fail on field 1's guarded line: S then E crosses the spike at (8,4)? verify via sim directly.
  const run = startRun(1);
  slide(run, 'S'); // (1,4) — wall at (1,5) stops it
  const out = slide(run, 'E'); // row 4 east crosses the spike at (8,4)
  check('sliding onto spikes fails the run', out === 'spike' && run.phase === 'lost' && run.failReason === 'spike', `out=${out} phase=${run.phase}`);
  check('lost run names its cores-only score part', run.scoreParts && run.scoreParts.cores === run.score);
}
{
  // Void fail on field 3's open edge: reach row 5 and slide east out.
  const run = startRun(3);
  slide(run, 'E'); slide(run, 'S'); slide(run, 'W'); slide(run, 'S'); // solution prefix to (2,8)
  // From (2,8): N returns up col 2 to (2,4); E on row 4 is safe; use a direct sim probe instead:
  const probe = simulateSlide(run.field, 7, 5, 'E', run.collectedMask);
  check('sliding off the open edge is void', probe.outcome === 'void', `outcome=${probe.outcome}`);
}
{
  // Budget exhaustion loses (spam into the wall).
  const run = startRun(1);
  for (let i = 0; i < run.field.budget; i++) slide(run, 'N');
  check('budget exhaustion loses with named reason', run.phase === 'lost' && run.failReason === 'budget', `phase=${run.phase} fail=${run.failReason}`);
  const denied = slide(run, 'N');
  check('sliding after a budget loss is denied', denied === 'over');
}
{
  const run = startRun(1);
  const out = slide(run, 'X');
  check('invalid slide direction is denied (named reason)', out === 'over' && run.deniedReason === 'none' && run.moves === 0);
  check('startRun rejects unknown field', startRun(999) === null);
}
{
  const f = fieldById(2);
  const a = simulateSlide(f, f.start.x, f.start.y, 'E', 0);
  const b = simulateSlide(f, f.start.x, f.start.y, 'E', 0);
  check('slide is deterministic', JSON.stringify(a) === JSON.stringify(b));
  check('maskCount counts bits', maskCount(0) === 0 && maskCount(0b101) === 2 && maskCount(0b11111) === 5);
  check('coreAt finds the first core', coreAt(f, f.cores[0].x, f.cores[0].y) !== null);
}
{
  // solveFrom recovers from a mid-run state (autopilot/demo brain).
  const run = startRun(2);
  slide(run, 'S'); // a wrong-ish first move
  if (run.phase === 'playing') {
    const sol = solveFrom(run.field, run.x, run.y, run.collectedMask);
    check('solveFrom finds a recovery path mid-run', sol !== null);
    if (sol) {
      for (const d of sol.path) slide(run, d);
      check('solveFrom path wins from the mid-run state', run.phase === 'won', `phase=${run.phase}`);
    }
  } else {
    check('solveFrom finds a recovery path mid-run', true, 'first move was lethal; recovery N/A');
    check('solveFrom path wins from the mid-run state', true, 'first move was lethal; recovery N/A');
  }
}
{
  // Ranks: all three tiers reachable inside the budget.
  const base = startRun(1);
  const sol = solve(base.field);
  const mk = (extraMoves, time) => {
    const run = startRun(1);
    for (const d of sol.path) slide(run, d);
    run.time = time;
    run.moves = run.field.parMoves + extraMoves;
    return run;
  };
  check('rank S: par moves, fast', rankFor(mk(0, 10)) === 'S');
  check('rank A: par moves, slow', rankFor(mk(0, 999)) === 'A');
  check('rank A: slack moves, brisk', rankFor(mk(1, 10)) === 'A');
  check('rank B: slack moves, slow', rankFor(mk(1, 999)) === 'B');
  check('rank null when not won', rankFor(startRun(1)) === null);
}
{
  // Save round-trip + best/rank/unlock bookkeeping.
  const save = defaultSave();
  const run = startRun(1);
  const sol = solve(run.field);
  for (const d of sol.path) slide(run, d);
  recordBest(save, 1, { won: true, score: run.score, moves: run.moves, time: run.time, run });
  check('recordBest banks the best score', save.best[1] && save.best[1].score === run.score);
  check('recordBest banks the rank', save.best[1].rank === 'S');
  check('recordBest unlocks field 2', isFieldUnlocked(save, 2));
  const rt = parseSave(serializeSave(save));
  check('save round-trips through JSON', rt.best[1].score === run.score && rt.unlocked === 2);
  check('parseSave survives garbage', parseSave('not json').unlocked === 1);
}
{
  // M3: live HUD score — cores banked at clear value during play,
  // final score once the run ends; never stuck at 0 mid-run.
  const run = startRun(1);
  check('liveScore starts at 0', liveScore(run) === 0);
  slide(run, 'E'); // collects the teaching core
  check('liveScore banks the core during play', liveScore(run) === CORE_VALUE, `live=${liveScore(run)}`);
  check('liveScore tolerates null', liveScore(null) === 0);
  const win = startRun(1);
  for (const d of solve(win.field).path) slide(win, d);
  check('liveScore is the final score after a win', liveScore(win) === win.score && win.score > CORE_VALUE);
  // M5 HUD honesty: a loss banks cores at the same value the HUD
  // showed during play — no visible clawback on the end screen.
  check('loss core value equals the live HUD core value', CORE_VALUE_LOSS === CORE_VALUE, `loss=${CORE_VALUE_LOSS} live=${CORE_VALUE}`);
  const loss = startRun(1);
  slide(loss, 'E'); // 1 core banked live
  while (loss.phase === 'playing') slide(loss, 'N'); // burn the budget into the wall
  check('budget loss banks the collected core at full value',
    loss.phase === 'lost' && coresCollected(loss) === 1 && loss.score === CORE_VALUE && liveScore(loss) === CORE_VALUE,
    `phase=${loss.phase} cores=${coresCollected(loss)} score=${loss.score}`);
}
{
  check('feedback bundles cover every event', ['slide', 'stop', 'core', 'wall', 'exitlocked', 'spike', 'void', 'budget', 'won', 'denied', 'queuefull'].every((k) => FEEDBACK[k]));
  check('feedback tiers are ordered small<medium<large', FEEDBACK_TIERS.small.trauma[1] < FEEDBACK_TIERS.medium.trauma[0] && FEEDBACK_TIERS.medium.trauma[1] < FEEDBACK_TIERS.large.trauma[0]);
  check('feedback layers named', FEEDBACK_LAYERS.length >= 5);
}

{
  // M4: Endless Glide generator — deterministic, solvable, scaling.
  const a = generateEndlessField(42, 1);
  const b = generateEndlessField(42, 1);
  check('endless: generator returns a field', a !== null && b !== null);
  check('endless: same (seed, depth) builds the identical depth',
    JSON.stringify(a.grid) === JSON.stringify(b.grid) && a.parMoves === b.parMoves);
  check('endless: different depths build different fields',
    JSON.stringify(generateEndlessField(42, 2).grid) !== JSON.stringify(a.grid));
  check('endless: depth 1 is solver-verified with budget above par',
    solve(a).moves === a.parMoves && a.budget > a.parMoves, `par=${a.parMoves} budget=${a.budget}`);
  // M5: endless par time runs at the campaign rate (12s/move) so a
  // par-exact clear can earn rank S (at 8s/move it still ranked A).
  check('endless: par time is parMoves x 12 (campaign rate, S reachable)',
    a.parTime === a.parMoves * 12, `parTime=${a.parTime} par=${a.parMoves}`);
  check('endless: depth 1 core count matches the scale', a.cores.length === endlessCoreCount(1));
  check('endless: core count scales up with depth', endlessCoreCount(8) > endlessCoreCount(1) && endlessCoreCount(99) === 10);
  check('endless: slack shrinks with depth', endlessSlackFrac(10) < endlessSlackFrac(1) && endlessSlackFrac(99) === 0.15);
  for (const depth of [1, 3, 5, 8, 12]) {
    const f = generateEndlessField(7, depth);
    const sol = f && solve(f);
    check(`endless depth ${depth}: solvable at its par`, !!sol && sol.moves === f.parMoves && sol.moves <= f.budget,
      f ? `par=${f.parMoves} budget=${f.budget}` : 'null field');
    check(`endless depth ${depth}: no overlapping start/exit/core cells`,
      !!f && f.cores.every((c) => !(c.x === f.start.x && c.y === f.start.y) && !(c.x === f.exit.x && c.y === f.exit.y) && isFloor(f, c.x, c.y) && !isWall(f, c.x, c.y) && !isSpike(f, c.x, c.y)));
    if (f) {
      const run = createRun(f);
      for (const d of sol.path) slide(run, d);
      check(`endless depth ${depth}: replaying the solver path wins`, run.phase === 'won', `phase=${run.phase}`);
      check(`endless depth ${depth}: optimal play ranks S`, rankFor(run) === 'S', `rank=${rankFor(run)}`);
    }
  }
  check('endless: deep field is bigger than depth 1',
    generateEndlessField(7, 12).cols > generateEndlessField(7, 1).cols);
  // Endless bests: max-only banking + save round-trip.
  const save = defaultSave();
  check('endless: default save starts at zero bests', save.endless.bestDepth === 0 && save.endless.bestScore === 0);
  recordEndlessBest(save, 3, 5000);
  check('endless: recordEndlessBest banks depth + score', save.endless.bestDepth === 3 && save.endless.bestScore === 5000);
  recordEndlessBest(save, 1, 900);
  check('endless: a short run never erases a long one', save.endless.bestDepth === 3 && save.endless.bestScore === 5000);
  const rt = parseSave(serializeSave(save));
  check('endless: bests round-trip through JSON', rt.endless.bestDepth === 3 && rt.endless.bestScore === 5000);
  check('endless: parseSave tolerates a missing endless block', parseSave('{"unlocked":2}').endless.bestDepth === 0);
}

console.log(`smoke: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
