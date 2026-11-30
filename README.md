# Neon Glide

A 3D neon ice-slide puzzle. Slide a glowing light-prism across floating
ice fields — it glides until a wall or stopper blocks it. Collect every
energy core on your slide lines, then reach the exit gate before your
moves run out. Planning the slide is the skill.

![Menu](docs/screenshots/menu-1280x720.png)
![Gameplay](docs/screenshots/gameplay-1280x720.png)

## Status

v0.5.0 — M5 polish & robustness: portrait camera framing (the field
fills the phone width instead of floating in empty bands), honest
scoring (cores bank at full value win or lose, so the HUD never
promises points a loss claws back), fair endless rank times (par
time at the campaign rate, so a par-exact clear can earn S), the
rank-S condition named on the complete screen, spike pads for
readability, ultrawide HUD scaling, and the FPS guard + accessibility
toggles asserted in the render check. On top of M4's Endless Glide
(seeded scaling depths, solver-verified, bests saved) and the M3 feel
pass. 12 hand-crafted fields plus endless
depths, live on GitHub Pages
at https://namdev-muse.github.io/neon-glide/ (repo
https://github.com/namdev-muse/neon-glide). Run it locally with
`npm run serve` and open http://localhost:8944/.

## How to play

- Tap a direction (arrow keys / WASD, on-screen D-pad, or swipe) and the
  prism slides that way until a wall stops it. Every slide costs 1 move
  against the field's budget — even a slide straight into a wall.
- Collect every energy core on your slide lines, then slide onto the
  gold exit gate. The gate stays locked until all cores are gathered.
- Spikes end the run on touch; sliding off an open edge drops the prism
  into the void. Run out of moves and the field fails.
- Score rewards clearing, cores, move efficiency and speed. Each clear
  earns a rank: S (in par moves, fast), A (a clean clear), B (spent
  slack moves slowly). Best score and rank are saved per field;
  clearing a field unlocks the next.
- **Endless Glide**: seeded depths that grow bigger and tighter the
  deeper you go — more cores, more stoppers, spikes from depth 3,
  open void edges from depth 5, and less budget slack. Clear a depth
  to climb to the next; one fail ends the run. Best depths cleared
  and best total score are saved.

## Fields

| # | Field | Cores | Par | Budget | Par time |
|---|-------|-------|-----|--------|----------|
| 1 | First Glide | 3 | 5 | 7 | 1:00 |
| 2 | Crossdrift | 4 | 7 | 9 | 1:30 |
| 3 | Void Ledge | 7 | 9 | 11 | 2:00 |
| 4 | Switchback | 5 | 10 | 13 | 2:30 |
| 5 | Spiral Drift | 10 | 11 | 14 | 2:45 |
| 6 | Shardfall | 6 | 12 | 15 | 3:00 |
| 7 | Twin Currents | 7 | 13 | 16 | 3:15 |
| 8 | Glacier Maze | 8 | 14 | 17 | 3:30 |
| 9 | Void Channels | 12 | 15 | 19 | 3:45 |
| 10 | Crystal Run | 8 | 16 | 20 | 4:00 |
| 11 | Aurora Field | 8 | 17 | 21 | 4:15 |
| 12 | Zero Drift | 15 | 18 | 22 | 4:30 |

Pars are solver-verified minima (BFS over position + cores collected);
the bot harness replays each solution through the public slide hook and
gates that no-input, spam-one-direction and random-slide bots all lose.

## Tech

- Three.js 0.160.0 via import map (CDN), no build step, static files.
- `physics.js` is a pure simulation core (no DOM, no Three.js): grid
  fields, cell-by-cell slide simulation, BFS solver, scoring and ranks.
- `game.js` is the presentation layer: isometric-ish 3D scene, live
  menu demo, Web Audio synth SFX + generative music, game-feel tiers
  (trauma shake, hit-stop, pooled particles, flash, number pops).
- Tests: `npm test` (smoke + bot gates), `npm run render-check`
  (headless Chromium), `npm run screenshots` (size sweep).

## Dev note

Game #19 in the rolling sprint chain (the first 3D game of the next
loop), built milestone-driven: quality over quantity, no feature-count
target. M1 is the core: momentum sliding, live 3D menu, full test
harness. M2 is field craft: 12 hand-crafted fields in a solver-verified
difficulty curve (pars 5–18), mixing switchback snakes, spirals and
vertical currents with detour cores, spikes and void edges. M3 is
feel & juice: every event fires its feedback bundle (sound, particles,
shake, flash, number pop) timed to the motion, the HUD score is live,
and the generative music lifts as cores are eaten. M4 is progression
& depth: Endless Glide (seeded, solver-verified scaling depths with
constructively placed cores — every core sits on a reachable slide
line by construction) plus per-field S/A/B ranks shown on field cards
and the complete screen. M5 is polish & robustness: portrait framing
computed from the real horizontal FOV (screen-space asserted in the
render check), HUD honesty (full-value core banking on a loss, no
stale state), fair rank times, and a known-issue sweep from the
M1–M4 playtests. No auto-slide, no hint that names the next
direction, no prediction oracle — the slide animation is feedback of
the player's own action only.
