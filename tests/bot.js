// Neon Glide v0.3.0 — bot harness (anti-slop gates).
// Run: node tests/bot.js
//
// Gates:
//  - Decision bot (real BFS search over position + collected-core
//    mask, replayed through slide()) clears every field within
//    budget, in exactly parMoves.
//  - No-input bot loses every field (starting state unwon).
//  - Spam-N/E/S/W bots (same slide every move) lose every field —
//    a slide into a wall still spends the move, so spamming burns
//    the budget, and the open lines meet spikes or the void.
//  - Random-slide bot (uniform random direction each move, 50 seeds
//    per field) wins 0/50 on every field: planning the slide is the
//    skill, flailing is not.
import { FIELDS, startRun, slide, solve, mulberry32, DIR_LIST } from '../physics.js';

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

for (const field of FIELDS) {
  const sol = solve(field);
  check(`field ${field.id} ${field.name}: solver finds a solution`, sol !== null);
  if (sol) {
    const run = startRun(field.id);
    for (const d of sol.path) slide(run, d);
    check(`field ${field.id}: decision bot clears within budget`, run.phase === 'won' && run.moves <= field.budget,
      `phase=${run.phase} moves=${run.moves}/${field.budget}`);
    check(`field ${field.id}: decision bot moves == parMoves (${field.parMoves})`, sol.moves === field.parMoves,
      `solver=${sol.moves}`);
  }

  const idle = startRun(field.id);
  check(`field ${field.id}: no-input bot loses`, idle.phase !== 'won');

  for (const dir of DIR_LIST) {
    const spam = startRun(field.id);
    while (spam.phase === 'playing') slide(spam, dir);
    check(`field ${field.id}: spam-${dir} bot loses`, spam.phase === 'lost', `phase=${spam.phase}`);
  }

  let wins = 0;
  const SEEDS = 50;
  for (let s = 0; s < SEEDS; s++) {
    const rng = mulberry32(1000 + field.id * 101 + s);
    const run = startRun(field.id);
    while (run.phase === 'playing') {
      slide(run, DIR_LIST[Math.floor(rng() * DIR_LIST.length)]);
    }
    if (run.phase === 'won') wins++;
  }
  check(`field ${field.id}: random-slide bot wins 0/${SEEDS}`, wins === 0, `wins=${wins}`);
}

if (failed > 0) { console.error(`bot: ${failed} failure(s)`); process.exit(1); }
console.log('bot: all gates pass');
