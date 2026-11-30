// Neon Glide v0.5.0 — headless browser render check.
// Serves the game dir over local HTTP, loads it in a headless browser,
// and asserts the M1 core + M2 field craft, by hook and by eye:
//   - the menu renders over a LIVE 3D demo (the solver glides the prism
//     on field 1 behind the menu), with no version/engine text
//     anywhere the player can see, one clear primary Play action,
//     and 12 field cards
//   - Play starts field 1 with the HUD; sliding moves the prism ON
//     SCREEN (screen-space asserted) and collects the first core
//   - named denied cues: sliding into a wall names the reason and
//     spends the move (Tide lesson), never silence
//   - the autopilot (solver bot) clears field 1, field 3 and field 12
//     in the real browser, the complete screen shows score + parts +
//     rank, the best score is saved, field 2 unlocks
//   - pause focuses Resume; Enter resumes
//   - ?field=3 and ?field=12 jump straight into those fields (the
//     playtest path); field 12 is the last field (All Fields Clear)
//   - feel state returns to rest; shake/flash/music toggles work; the
//     FPS guard steps the DPR cap down on a 2x-DPI page
//   - portrait layout fits with the HUD visible
//   - zero console errors and zero page errors
//
// Run: node tests/render-check.js (chromium headless shell; Three.js is
// fulfilled from a local curl cache via page.route so the check does
// not depend on CDN reachability from the browser — the shipped game
// still loads Three.js from the CDN, same setup as neon-tumble).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';

const GAME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS_DIR = path.join(os.tmpdir(), 'neon-glide-render-check');
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const THREE_CACHE = path.join(os.tmpdir(), 'neon-glide-three-0.160.0.module.js');

async function fetchThreeModule() {
  try {
    const st = fs.statSync(THREE_CACHE);
    if (st.size > 100000) return THREE_CACHE;
  } catch { /* not cached yet */ }
  await new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-o', THREE_CACHE, THREE_URL], (err) => (err ? reject(err) : resolve()));
  });
  const st = fs.statSync(THREE_CACHE);
  if (st.size < 100000) throw new Error('downloaded Three.js module is unexpectedly small');
  return THREE_CACHE;
}

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};
function findHeadlessShell() {
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    for (const entry of fs.readdirSync(base)) {
      const candidate = path.join(base, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* cache dir missing */ }
  return null;
}
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    '../node_modules/playwright-core',
    '../../neon-tumble/node_modules/playwright-core',
    '../../neon-surge/node_modules/playwright-core',
    '../../neon-hexfall/node_modules/playwright-core',
  ];
  for (const c of candidates) {
    try { return require(fileURLToPath(new URL(c, import.meta.url))); } catch { /* try next */ }
  }
  throw new Error('playwright-core not found (looked in neon-glide, neon-tumble, neon-surge and neon-hexfall node_modules)');
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(GAME_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(GAME_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const { chromium } = loadPlaywright();
const errors = [];
const failures = [];
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failures.push(name); console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

let browser;
try {
  const cached = await fetchThreeModule();
  const executablePath = findHeadlessShell();
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  async function newPage(context, tag) {
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`${tag} console: ${msg.text()}`); });
    page.on('pageerror', (err) => errors.push(`${tag} pageerror: ${String(err)}`));
    await page.route(THREE_URL, (route) => route.fulfill({ path: cached }));
    return page;
  }

  // --- menu ---------------------------------------------------------------
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page = await newPage(context, 'menu');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__glide, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const menuText = await page.evaluate(() => document.body.innerText);
  check('menu shows the game title', /NEON\s*GLIDE/i.test(menuText));
  check('menu has one clear primary Play action', await page.evaluate(() => {
    const b = document.getElementById('btn-play');
    return b && !b.classList.contains('hidden') && b.textContent.includes('Play');
  }));
  check('no version text on the player-facing menu', !/v0\.5\.0|0\.5\.0/.test(menuText), menuText.slice(0, 200));
  check('no engine text on the player-facing menu', !/three\.js|canvas 2d|webgl/i.test(menuText));
  check('menu lists 12 fields', await page.evaluate(() => window.__glide.fields.length === 12));
  const demo1 = await page.evaluate(() => window.__glide.info());
  check('live demo prism exists behind the menu', demo1.phase === 'menu' && demo1.x !== null, JSON.stringify(demo1));
  await page.waitForTimeout(4000);
  const demo2 = await page.evaluate(() => window.__glide.info());
  check('live demo glides behind the menu (prism moves / demo steps)',
    demo1.x !== demo2.x || demo1.y !== demo2.y || demo1.demoStep !== demo2.demoStep,
    `(${demo1.x},${demo1.y},step ${demo1.demoStep}) -> (${demo2.x},${demo2.y},step ${demo2.demoStep})`);
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'menu-1280x720.png') });
  console.log('render-check: menu shot captured');

  // --- field select ---------------------------------------------------------
  await page.click('#btn-fields');
  await page.waitForFunction(() => !document.getElementById('fields').classList.contains('hidden'), null, { timeout: 5000 });
  check('field select shows 12 field cards', await page.evaluate(() => document.querySelectorAll('#field-grid .track-card').length === 12));
  check('field 1 unlocked, fields 2-12 locked on a fresh save', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#field-grid .track-card')];
    return !cards[0].disabled && cards.slice(1).every((c) => c.disabled);
  }));
  check('locked cards show no rank badge', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#field-grid .track-card')];
    return cards.slice(1).every((c) => !c.querySelector('.tc-rank') && c.textContent.includes('Locked'));
  }));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'fields-1280x720.png') });
  await page.click('#btn-fields-back');
  await page.waitForFunction(() => window.__glide.state.phase === 'menu', null, { timeout: 5000 });

  // --- play: screen-space slide + wall denied + autopilot clear ---------------
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__glide.state.phase === 'playing', null, { timeout: 5000 });
  check('Play starts field 1', await page.evaluate(() => window.__glide.state.fieldId === 1));
  check('HUD is visible while playing', await page.evaluate(() => !document.getElementById('hud').classList.contains('hidden')));
  const audio = await page.evaluate(() => window.__glide.audio());
  check('music loop runs after Play (audio live, scheduler on)', audio.hasAudio && audio.musicOn && audio.musicPlaying, JSON.stringify(audio));
  await page.waitForTimeout(800); // ready beat
  const before = await page.evaluate(() => window.__glide.info());
  await page.evaluate(() => window.__glide.slide('E'));
  await page.waitForFunction(() => window.__glide.info().moves === 1, null, { timeout: 5000 });
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => window.__glide.info());
  check('screen space: sliding moves the prism ON SCREEN',
    Math.hypot(after.prismScreen.x - before.prismScreen.x, after.prismScreen.y - before.prismScreen.y) > 20,
    `(${before.prismScreen.x.toFixed(0)},${before.prismScreen.y.toFixed(0)}) -> (${after.prismScreen.x.toFixed(0)},${after.prismScreen.y.toFixed(0)})`);
  check('first slide collects the teaching core', after.cores >= 1, JSON.stringify(after));
  check('HUD moves counter follows the slide', await page.evaluate(() =>
    document.getElementById('hud-moves-left').textContent.includes('6 left')));
  check('slide bundle fired (slide counter)', await page.evaluate(() => window.__glide.feel().fxCounts.slide >= 1));
  check('core bundle fired (core counter)', await page.evaluate(() => window.__glide.feel().fxCounts.core >= 1));
  // The stop bundle fires when the glide lands; headless rendering
  // runs slower than real time, so wait for the counter, not a clock.
  await page.waitForFunction(() => window.__glide.feel().fxCounts.stop >= 1, null, { timeout: 15000 });
  check('stop bundle fired on landing (stop counter)', true);
  check('slide trail particles are alive after the glide', await page.evaluate(() => window.__glide.feel().particlesAlive > 0),
    await page.evaluate(() => String(window.__glide.feel().particlesAlive)));
  check('HUD score is live during play (250 after first core)', await page.evaluate(() =>
    document.getElementById('hud-score').textContent.includes('250') && window.__glide.info().score === 250),
    await page.evaluate(() => document.getElementById('hud-score').textContent + ' / ' + window.__glide.info().score));
  check('music lifts with the first core (lift >= 1)', await page.evaluate(() => window.__glide.audio().lift >= 1),
    await page.evaluate(() => JSON.stringify(window.__glide.audio())));
  check('MOVES meter tracks the budget (fill ~86% after 1 of 7 spent)', await page.evaluate(() => {
    const w = parseFloat(document.getElementById('hud-moves-fill').style.width);
    return w > 82 && w < 90;
  }), await page.evaluate(() => document.getElementById('hud-moves-fill').style.width));
  // Wall denied cue: restart, slide north into the perimeter wall.
  await page.evaluate(() => window.__glide.startField(1));
  await page.waitForTimeout(800);
  await page.evaluate(() => window.__glide.slide('N'));
  await page.waitForFunction(() => window.__glide.info().lastDenied === 'wall', null, { timeout: 5000 });
  check('wall slide is denied by name and spends the move', await page.evaluate(() =>
    window.__glide.info().moves === 1 && document.getElementById('hud-toast').textContent.includes('wall')));
  check('wall bundle fired (wall counter)', await page.evaluate(() => window.__glide.feel().fxCounts.wall >= 1));
  // Autopilot clear from a fresh field 1.
  await page.evaluate(() => window.__glide.startField(1));
  await page.evaluate(() => window.__glide.autopilot(true));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'gameplay-1280x720.png') });
  console.log('render-check: gameplay shot captured');
  await page.waitForFunction(() => window.__glide.state.phase === 'complete', null, { timeout: 60000 });
  const final = await page.evaluate(() => window.__glide.state.run);
  check('autopilot (solver bot) clears field 1 in the real browser', final.phase === 'won' && final.field.id === 1, JSON.stringify({ phase: final.phase, moves: final.moves }));
  check('complete screen shows the score', await page.evaluate(() => /Score \d/.test(document.getElementById('complete-score').textContent)));
  check('complete screen names the score parts', await page.evaluate(() =>
    /Clear 1000 \+ Cores \d+ \+ Efficiency \d+ \+ Time \d+ = \d+/.test(document.getElementById('complete-parts').textContent)),
    await page.evaluate(() => document.getElementById('complete-parts').textContent));
  check('complete screen shows the clear rank badge', await page.evaluate(() =>
    /^RANK [SAB]$/.test(document.getElementById('complete-rank').textContent.trim())));
  check('rank badge carries its tier color class', await page.evaluate(() =>
    /rank-[SAB]/.test(document.getElementById('complete-rank').className)));
  // M5: the S-condition hint appears only when the clear didn't earn S.
  check('rank hint is empty on an S clear, named otherwise', await page.evaluate(() => {
    const rank = document.getElementById('complete-rank').textContent.trim();
    const hint = document.getElementById('complete-rank-hint').textContent;
    return rank === 'RANK S' ? hint === '' : /Rank S: clear in \d+ slides or fewer within \d+:\d\d\./.test(hint);
  }), await page.evaluate(() => document.getElementById('complete-rank').textContent + ' / ' + document.getElementById('complete-rank-hint').textContent));
  check('solve bundle fired (won counter)', await page.evaluate(() => window.__glide.feel().fxCounts.won >= 1));
  check('best score is saved after the clear', await page.evaluate(() => {
    const s = window.__glide.save;
    return s.best && s.best[1] && s.best[1].score > 0;
  }));
  check('clearing field 1 unlocks field 2', await page.evaluate(() => window.__glide.save.unlocked >= 2));
  check('rank is saved per field (best.rank set)', await page.evaluate(() =>
    ['S', 'A', 'B'].includes(window.__glide.save.best[1].rank)));
  check('rank badge is not clipped under the Next button', await page.evaluate(() => {
    const r = document.getElementById('complete-rank').getBoundingClientRect();
    const b = document.getElementById('btn-next').getBoundingClientRect();
    return r.height > 0 && r.bottom <= b.top + 1;
  }));
  await page.keyboard.press('r');
  await page.waitForFunction(() => window.__glide.state.phase === 'playing' && window.__glide.info().moves === 0, null, { timeout: 5000 });
  check('R restarts the field from the complete screen', true);
  await page.evaluate(() => window.__glide.quitToMenu());
  await page.waitForFunction(() => window.__glide.state.phase === 'menu', null, { timeout: 5000 });
  await page.waitForTimeout(2500);
  const feelRest = await page.evaluate(() => window.__glide.feel());
  check('feel state returns to rest (trauma 0, timeScale 1, flash 0)',
    feelRest.trauma === 0 && feelRest.timeScale === 1 && feelRest.flashT === 0,
    JSON.stringify(feelRest));
  check('field card shows the saved rank badge', await page.evaluate(() => {
    const card = document.querySelector('#field-select .track-card');
    const badge = card && card.querySelector('.tc-rank');
    return badge && /^RANK [SAB]$/.test(badge.textContent.trim()) && /rank-[SAB]/.test(badge.className);
  }));
  check('menu line carries the rank tally', await page.evaluate(() =>
    /Ranks S×\d+ A×\d+ B×\d+/.test(document.getElementById('menu-best').textContent)),
    await page.evaluate(() => document.getElementById('menu-best').textContent));
  await context.close();

  // --- pause ------------------------------------------------------------------
  const context2 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page2 = await newPage(context2, 'pause');
  await page2.goto(`http://127.0.0.1:${port}/?field=2`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page2.waitForFunction(() => window.__glide, null, { timeout: 30000 });
  await page2.waitForFunction(() => window.__glide.state.phase === 'playing', null, { timeout: 5000 });
  check('?field=2 jumps straight into field 2', await page2.evaluate(() => window.__glide.state.fieldId === 2));
  await page2.evaluate(() => window.__glide.pause());
  await page2.waitForFunction(() => window.__glide.state.phase === 'paused', null, { timeout: 5000 });
  check('pause shows the pause screen with Resume focused', await page2.evaluate(() => document.activeElement && document.activeElement.id === 'btn-resume'));
  await page2.keyboard.press('Enter');
  await page2.waitForFunction(() => window.__glide.state.phase === 'playing', null, { timeout: 5000 });
  check('Enter resumes the run', true);
  // Rapid-input regression: batched slides must ALL execute through the queue.
  await page2.evaluate(() => window.__glide.startField(1));
  await page2.waitForTimeout(800);
  await page2.evaluate(() => { const G = window.__glide; for (const d of ['E', 'S', 'W', 'S']) G.slide(d); });
  await page2.waitForFunction(() => window.__glide.info().moves === 4, null, { timeout: 15000 });
  const rapid = await page2.evaluate(() => window.__glide.info());
  check('rapid batched input: all 4 slides execute, prism ends at (2,8)',
    rapid.moves === 4 && rapid.x === 2 && rapid.y === 8, JSON.stringify(rapid));
  // Queue-full drop must be NAMED (toast), never a silent buzz.
  await page2.evaluate(() => window.__glide.startField(1));
  await page2.waitForTimeout(800);
  await page2.evaluate(() => { const G = window.__glide; for (let i = 0; i < 9; i++) G.slide('E'); });
  check('queue-full drop names the reason (toast, never silence)', await page2.evaluate(() =>
    window.__glide.info().lastDenied === 'queuefull' &&
    document.getElementById('hud-toast').textContent.includes('Too fast')));
  check('queue-full bundle fired (queuefull counter)', await page2.evaluate(() => window.__glide.feel().fxCounts.queuefull >= 1));
  // MOVES meter low state at 2 moves left (field 1 budget 7: five wall slides).
  await page2.evaluate(() => window.__glide.startField(1));
  await page2.waitForTimeout(800);
  await page2.evaluate(() => { const G = window.__glide; for (let i = 0; i < 5; i++) G.slide('N'); });
  await page2.waitForFunction(() => window.__glide.info().movesLeft === 2, null, { timeout: 10000 });
  check('MOVES meter pulses low at 2 moves left', await page2.evaluate(() =>
    document.getElementById('hud-moves-fill').classList.contains('low') &&
    document.getElementById('hud-moves-left').textContent.includes('2 left')));
  // Spike fail fires its bundle on arrival and names the fail.
  await page2.evaluate(() => window.__glide.startField(1));
  await page2.waitForTimeout(800);
  await page2.evaluate(() => window.__glide.slide('S'));
  await page2.waitForFunction(() => window.__glide.info().moves === 1, null, { timeout: 5000 });
  await page2.waitForTimeout(700);
  await page2.evaluate(() => window.__glide.slide('E'));
  await page2.waitForFunction(() => window.__glide.state.phase === 'gameover', null, { timeout: 15000 });
  check('spike slide fails the run with the spike bundle', await page2.evaluate(() =>
    window.__glide.feel().fxCounts.spike >= 1 &&
    document.getElementById('gameover-detail').textContent.includes('spikes')));
  // M5: quitting to the menu must not leave the wall-denied toast
  // lingering over the menu.
  await page2.evaluate(() => window.__glide.startField(1));
  await page2.waitForTimeout(800);
  await page2.evaluate(() => window.__glide.slide('N'));
  await page2.waitForFunction(() => window.__glide.info().lastDenied === 'wall', null, { timeout: 5000 });
  check('wall-denied toast is showing during play', await page2.evaluate(() =>
    document.getElementById('hud-toast').classList.contains('show')));
  await page2.evaluate(() => window.__glide.quitToMenu());
  await page2.waitForFunction(() => window.__glide.state.phase === 'menu', null, { timeout: 5000 });
  check('quit to menu hides the toast (no linger)', await page2.evaluate(() =>
    !document.getElementById('hud-toast').classList.contains('show')));
  // M5: a non-S clear names what S takes. Waste one slide into the
  // wall, then let the autopilot clear at par+1 -> RANK A + hint.
  await page2.evaluate(() => window.__glide.startField(1));
  await page2.waitForTimeout(800);
  await page2.evaluate(() => window.__glide.slide('N'));
  await page2.waitForFunction(() => window.__glide.info().moves === 1, null, { timeout: 5000 });
  await page2.evaluate(() => window.__glide.autopilot(true));
  await page2.waitForFunction(() => window.__glide.state.phase === 'complete', null, { timeout: 60000 });
  await page2.evaluate(() => window.__glide.autopilot(false));
  check('par+1 clear ranks A and names the S condition', await page2.evaluate(() =>
    document.getElementById('complete-rank').textContent.trim() === 'RANK A' &&
    document.getElementById('complete-rank-hint').textContent.includes('Rank S: clear in 5 slides or fewer within 1:00.')),
    await page2.evaluate(() => document.getElementById('complete-rank').textContent + ' / ' + document.getElementById('complete-rank-hint').textContent));
  await context2.close();

  // --- ?field=3 playtest path ----------------------------------------------------
  const context3 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page3 = await newPage(context3, 'field3');
  await page3.goto(`http://127.0.0.1:${port}/?field=3`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page3.waitForFunction(() => window.__glide, null, { timeout: 30000 });
  await page3.waitForFunction(() => window.__glide.state.phase === 'playing', null, { timeout: 5000 });
  check('?field=3 jumps straight into field 3', await page3.evaluate(() => window.__glide.state.fieldId === 3));
  const c3 = await page3.evaluate(() => window.__glide.info());
  check('field 3 has 7 cores', c3.total === 7, JSON.stringify(c3));
  await page3.evaluate(() => window.__glide.autopilot(true));
  await page3.waitForFunction(() => window.__glide.state.phase === 'complete', null, { timeout: 120000 });
  check('autopilot clears field 3 (all cores collected)', await page3.evaluate(() => window.__glide.state.run.phase === 'won'));
  check('mid-field complete screen shows Next, titles Field Cleared', await page3.evaluate(() =>
    !document.getElementById('btn-next').classList.contains('hidden') &&
    document.getElementById('complete-title').textContent === 'Field Cleared'));
  await page3.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'field3-1280x720.png') });
  console.log('render-check: field 3 shot captured');
  await context3.close();

  // --- ?field=12 last-field playtest path -----------------------------------------
  const context12 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page12 = await newPage(context12, 'field12');
  await page12.goto(`http://127.0.0.1:${port}/?field=12`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page12.waitForFunction(() => window.__glide, null, { timeout: 30000 });
  await page12.waitForFunction(() => window.__glide.state.phase === 'playing', null, { timeout: 5000 });
  check('?field=12 jumps straight into field 12', await page12.evaluate(() => window.__glide.state.fieldId === 12));
  const c12 = await page12.evaluate(() => window.__glide.info());
  check('field 12 has 15 cores', c12.total === 15, JSON.stringify(c12));
  await page12.evaluate(() => window.__glide.autopilot(true));
  await page12.waitForFunction(() => window.__glide.state.phase === 'complete', null, { timeout: 180000 });
  check('autopilot clears field 12 (all cores collected)', await page12.evaluate(() => window.__glide.state.run.phase === 'won'));
  check('last-field complete screen hides Next, titles All Fields Clear', await page12.evaluate(() =>
    document.getElementById('btn-next').classList.contains('hidden') &&
    document.getElementById('complete-title').textContent === 'All Fields Clear'));
  await page12.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'field12-1280x720.png') });
  console.log('render-check: field 12 shot captured');
  await context12.close();

  // --- M4: Endless Glide flow ------------------------------------------------------
  const contextE = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageE = await newPage(contextE, 'endless');
  await pageE.goto(`http://127.0.0.1:${port}/?endless=1&seed=42`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageE.waitForFunction(() => window.__glide && window.__glide.state.phase === 'playing', null, { timeout: 30000 });
  check('?endless=1 starts Endless Glide at depth 1', await pageE.evaluate(() => {
    const e = window.__glide.endlessInfo();
    return e.mode === 'endless' && e.depth === 1 && e.seed === 42;
  }), await pageE.evaluate(() => JSON.stringify(window.__glide.endlessInfo())));
  check('endless HUD names the depth', await pageE.evaluate(() =>
    document.getElementById('hud-field').textContent.includes('Endless Glide') &&
    document.getElementById('hud-field').textContent.includes('Depth 1')),
    await pageE.evaluate(() => document.getElementById('hud-field').textContent));
  await pageE.evaluate(() => window.__glide.autopilot(true));
  await pageE.waitForFunction(() => window.__glide.state.phase === 'complete', null, { timeout: 120000 });
  check('autopilot clears endless depth 1', await pageE.evaluate(() => window.__glide.state.run.phase === 'won'));
  check('endless complete screen titles the depth and offers Next Depth', await pageE.evaluate(() =>
    document.getElementById('complete-title').textContent === 'Depth 1 Cleared' &&
    document.getElementById('btn-next').textContent === 'Next Depth' &&
    !document.getElementById('btn-next').classList.contains('hidden')),
    await pageE.evaluate(() => document.getElementById('complete-title').textContent));
  check('endless depth 1 banked into the run total', await pageE.evaluate(() => {
    const e = window.__glide.endlessInfo();
    return e.cleared === 1 && e.totalScore > 0;
  }), await pageE.evaluate(() => JSON.stringify(window.__glide.endlessInfo())));
  check('endless complete screen shows the depth rank', await pageE.evaluate(() =>
    /RANK [SAB]/.test(document.getElementById('complete-rank').textContent)),
    await pageE.evaluate(() => document.getElementById('complete-rank').textContent));
  await pageE.evaluate(() => window.__glide.autopilot(false));
  await pageE.click('#btn-next');
  await pageE.waitForFunction(() => window.__glide.state.phase === 'playing' && window.__glide.endlessInfo().depth === 2, null, { timeout: 10000 });
  check('Next Depth loads depth 2', await pageE.evaluate(() =>
    document.getElementById('hud-field').textContent.includes('Depth 2')),
    await pageE.evaluate(() => document.getElementById('hud-field').textContent));
  await pageE.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'endless-depth2-1280x720.png') });
  console.log('render-check: endless depth 2 shot captured');
  // Fail depth 2 by spamming north: every slide spends a move, so the
  // budget (or a spike on the line) ends the run — never a win.
  await pageE.waitForTimeout(800); // ready beat
  for (let i = 0; i < 40; i++) {
    const ph = await pageE.evaluate(() => window.__glide.state.phase);
    if (ph !== 'playing') break;
    await pageE.evaluate(() => window.__glide.slide('N'));
    await pageE.waitForTimeout(450);
  }
  await pageE.waitForFunction(() => window.__glide.state.phase === 'gameover', null, { timeout: 60000 });
  check('failing a depth ends the endless run', await pageE.evaluate(() =>
    document.getElementById('gameover-title').textContent === 'Endless Run Over'),
    await pageE.evaluate(() => document.getElementById('gameover-title').textContent));
  check('endless bests are banked on the run end', await pageE.evaluate(() => {
    const s = window.__glide.save.endless;
    return s.bestDepth >= 1 && s.bestScore > 0;
  }), await pageE.evaluate(() => JSON.stringify(window.__glide.save.endless)));
  check('gameover screen names the endless best', await pageE.evaluate(() =>
    document.getElementById('gameover-best').textContent.includes('Endless best')),
    await pageE.evaluate(() => document.getElementById('gameover-best').textContent));
  // M5 grammar: "1 depth", never "1 depths" (this run banked exactly 1).
  check('endless best line uses singular "1 depth"', await pageE.evaluate(() => {
    const t = document.getElementById('gameover-best').textContent;
    return !/\b1 depths\b/.test(t) && t.includes('1 depth ·');
  }), await pageE.evaluate(() => document.getElementById('gameover-best').textContent));
  await pageE.evaluate(() => window.__glide.quitToMenu());
  await pageE.waitForFunction(() => window.__glide.state.phase === 'menu', null, { timeout: 5000 });
  check('menu carries the endless best line', await pageE.evaluate(() =>
    document.getElementById('menu-endless-best').textContent.includes('Endless best')),
    await pageE.evaluate(() => document.getElementById('menu-endless-best').textContent));
  check('menu endless line uses singular "1 depth"', await pageE.evaluate(() => {
    const t = document.getElementById('menu-endless-best').textContent;
    return !/\b1 depths\b/.test(t) && t.includes('1 depth ·');
  }), await pageE.evaluate(() => document.getElementById('menu-endless-best').textContent));
  await contextE.close();

  // --- toggles + FPS guard -------------------------------------------------------
  const contextG = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageG = await newPage(contextG, 'fps-guard');
  await pageG.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageG.waitForFunction(() => window.__glide, null, { timeout: 30000 });
  await pageG.evaluate(() => window.__glide.setFlash(false));
  check('flash toggle turns flashing off (persisted)', await pageG.evaluate(() => window.__glide.feel().flashEnabled === false && window.__glide.save.settings.flash === false));
  await pageG.evaluate(() => window.__glide.setFlash(true));
  await pageG.evaluate(() => window.__glide.setMusic(false));
  check('music toggle stops the loop', await pageG.evaluate(() => window.__glide.audio().musicPlaying === false));
  await pageG.evaluate(() => window.__glide.setMusic(true));
  await pageG.evaluate(() => window.__glide.setShake(0));
  check('shake slider at 0 gates the shake (amplitude 0)', await pageG.evaluate(() => {
    const f = window.__glide.feel();
    return f.shakeSetting === 0 && f.shakeAmp === 0;
  }));
  await pageG.evaluate(() => window.__glide.setShake(1));
  check('shake slider restores to 100%', await pageG.evaluate(() => window.__glide.feel().shakeSetting === 1));
  await pageG.evaluate(() => window.__glide.setTextSize('large'));
  check('large text applies the text-large body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('text-large') && window.__glide.save.settings.textSize === 'large'));
  await pageG.evaluate(() => window.__glide.setContrast(true));
  check('high contrast applies the high-contrast body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('high-contrast') && window.__glide.save.settings.contrast === true));
  await pageG.evaluate(() => { window.__glide.setTextSize('normal'); window.__glide.setContrast(false); });
  check('accessibility toggles switch back off',
    await pageG.evaluate(() => !document.body.classList.contains('text-large') && !document.body.classList.contains('high-contrast')));
  await pageG.evaluate(() => window.__glide.startField(1));
  check('HUD resets to full moves on restart (no stale max)',
    await pageG.evaluate(() => document.getElementById('hud-moves-left').textContent.includes('7 left') &&
      document.getElementById('hud-cores').textContent.includes('Cores 0/3')));
  await pageG.waitForTimeout(1200);
  check('perf readout names fps and render scale',
    await pageG.evaluate(() => /\d+ fps · render scale [\d.]+x/.test(document.getElementById('perf-line').textContent)),
    await pageG.evaluate(() => document.getElementById('perf-line').textContent));
  check('fps hook reports the guard state',
    await pageG.evaluate(() => { const f = window.__glide.fps(); return typeof f.fps === 'number' && f.dprCap <= 2 && f.dprCap >= 1; }));
  const backingBefore = await pageG.evaluate(() => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    window.dispatchEvent(new Event('resize'));
    return document.querySelector('#game-container canvas').width;
  });
  // Slow headless rendering may already have stepped the guard down
  // from 2x; the backing store must still match 1280 * current cap.
  const capBefore = await pageG.evaluate(() => window.__glide.dprCap);
  check('high-DPI backing store matches the current DPR cap', backingBefore === Math.round(1280 * capBefore), `canvas width=${backingBefore} cap=${capBefore}`);
  await pageG.evaluate(() => { window.__glide.triggerFpsGuard(); window.__glide.triggerFpsGuard(); });
  check('FPS guard drops the DPR cap to 1', await pageG.evaluate(() => window.__glide.dprCap === 1));
  const backingAfter = await pageG.evaluate(() => document.querySelector('#game-container canvas').width);
  check('canvas backing store shrinks to 1x after the guard', backingAfter === 1280, `canvas width=${backingAfter}`);
  check('fps hook names the active FPS guard', await pageG.evaluate(() => window.__glide.fps().guardActive === true));
  await contextG.close();

  // --- portrait framing ------------------------------------------------------------
  const contextP = await browser.newContext({ viewport: { width: 540, height: 1170 }, timezoneId: 'Asia/Bangkok' });
  const pageP = await newPage(contextP, 'portrait');
  await pageP.goto(`http://127.0.0.1:${port}/?field=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageP.waitForFunction(() => window.__glide && window.__glide.state.phase === 'playing', null, { timeout: 30000 });
  check('portrait HUD is visible (no clipped HUD)',
    await pageP.evaluate(() => {
      const hud = document.getElementById('hud');
      const r = hud.getBoundingClientRect();
      return !hud.classList.contains('hidden') && r.width > 0 && r.top >= 0;
    }));
  // M5 portrait framing, screen-space asserted: the field fills the
  // portrait width (not tiny with empty bands) without clipping off it.
  const portraitSpan = await pageP.evaluate(() => window.__glide.info().fieldSpanFrac);
  check('portrait field fills the width (span frac 0.7-1.02)',
    portraitSpan > 0.7 && portraitSpan < 1.02, `frac=${portraitSpan}`);
  await pageP.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'portrait-gameplay.png') });
  console.log('render-check: portrait shot captured');
  await contextP.close();

  if (errors.length > 0) {
    console.error('render-check: console/page errors:');
    for (const e of errors) console.error('  ' + e);
    failures.push(`${errors.length} console/page error(s)`);
  }
} catch (err) {
  console.error('render-check: FAIL —', err.message);
  failures.push(err.message);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}

if (failures.length > 0) { console.error(`render-check: ${failures.length} failure(s)`); process.exit(1); }
console.log(`render-check: PASS — shots in ${SHOTS_DIR} — INSPECT BY EYE (menu, fields, gameplay, field 3, field 12, endless depth 2, portrait)`);
