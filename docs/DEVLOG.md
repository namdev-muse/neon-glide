# Neon Glide — Devlog

## v1.0.0 — M6 release

Release-only: the exact M5 build that earned its live FUN playtest
GO, version-bumped to 1.0.0 with no gameplay, feel or UI code
changes. README status + screenshots refreshed, full self-test
(smoke + bot + headless render check + size sweep) re-run on the
bumped tree, live site verified serving 1.0.0, final live FUN
playthrough on the pushed build, release tag v1.0.0 on main.
Known issues carried over honestly from M5 (see below): headless
fps reads ~28–30 (real-device fps unverified, play stayed smooth),
portrait keeps vertical empty space around a square field, and a
wall-denied slide spends a move by design (anti-spam).

## v0.5.0 — M5 polish & robustness

Portrait framing fixed: the camera distance in portrait is now
computed from the actual horizontal FOV (the old fixed 2.4x pullback
overshot and left the field small with huge empty bands), and the
field is lifted above the D-pad zone; the render check asserts the
field fills 70–102% of the portrait width on screen. HUD honesty:
cores now bank at full value (250) on a loss too — the loss penalty
is the missing clear/efficiency/time bonuses, so the live HUD score
is exactly what a failed run banks (at the old 100/core the endless
total visibly dropped on a loss). Endless par time runs at the
campaign rate (12s/move instead of 8), so a par-exact clear can earn
rank S; the complete screen names the S condition when a clear
didn't earn it. Spikes sit on red pads so the hazard cell reads
across the field. Known-issue sweep from M1–M4 playtests: "1 depths"
grammar fixed everywhere, the wall-denied toast no longer lingers
onto the menu or end screens, ultrawide HUD scales up. FPS guard
(render-scale step-down on demand) and the accessibility toggles
(shake, reduce flashing, text size, high contrast) are asserted in
the render check.

## v0.4.0 — M4 progression & depth

Endless Glide: seeded scaling depths on the same slide core. Each
depth is a fresh generated field (9×9 → 16×16, cores 3 → 10,
stoppers, spikes from depth 3, open void edges from depth 5, budget
slack shrinking 47% → 15%), verified solvable by the BFS solver
inside a par band before it reaches the player. Cores are placed
constructively — only on cells crossed by a non-lethal slide
between reachable landing cells — after measurement showed random
placement left most late-depth cores off every slide line (depths
8+ unsolvable). Generation is deterministic from (seed, depth), so
a retry replays the identical run. One fail ends the run; best
depths cleared and best total score are saved and shown on the
menu. Per-field S/A/B ranks (saved since M1) are shown as badges on
field cards and the complete screen, with a rank tally on the menu.
Bot gates: the decision bot rides endless depths 1–10 on two seeds;
random-slide and spam bots fail depths 1–3.

## v0.3.0 — M3 feel & juice

Feedback bundles are now timed to the motion instead of the input:
the slide whoosh fires at the origin, ice-spray trail particles kick
up behind the prism, core bursts (+250 pops) fire as the prism passes
each core cell, and a stop thud + landing ring marks every clean
landing; spike/void/budget/clear bundles fire on arrival. The HUD
score is live during play (cores banked at clear value; bonuses land
on the win), the cores readout pulses on pickup, and the MOVES meter
warns gold under 30% before the red low pulse. Generative music
lifts harder with cores (denser arp, octave bass, wider pad).
Readability: spikes pulse, the open gate throws a light beam, every
accepted input flashes the D-pad (queued inputs are never silent).
Decision bot still clears all 12 fields at par; random/spam/no-input
bots still lose everywhere.

## v0.2.0 — M2 field craft

12 hand-crafted fields with a solver-verified difficulty curve
(pars 5, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18). New fields mix
switchback snakes, spirals and vertical currents across 12×12 to
17×17 grids, with staggered core placement, detour cores off the
main route (Glacier Maze, Crystal Run, Aurora Field, Zero Drift),
spikes on the wrong lines and open void edges (Void Channels,
Zero Drift). Decision bot clears all 12 at par; no-input, spam and
random-slide bots lose on all 12. Menu field strip scrolls for
12 cards.

## v0.1.0 — M1 core (local)

Game #19 in the sprint chain, the first 3D game of the next loop.
Neon Glide is a 3D neon ice-slide puzzle built with Three.js: tap a
direction and the light-prism slides until a wall stops it. Every
slide costs a move; collect every core, then reach the gate.

- Momentum-slide core: discrete taps only (arrows/WASD, D-pad, swipe),
  never a hold — so tap-only playtest tooling can genuinely play it.
- 3 dense hand-crafted fields (First Glide, Crossdrift, Void Ledge)
  with solver pars 5/7/9 and budgets 7/9/11. Field 1 teaches with the
  first core on the natural first-slide line.
- Live 3D menu (the solver glides the prism behind the panel), HUD
  with moves bar, Web Audio synth SFX + generative music that lifts
  with cores, full game-feel tiers, settings + FPS guard.
- Test harness: smoke (sim rules), bot gates (decision BFS bot clears
  all 3 fields at par; no-input / spam / random bots all lose),
  headless render check, size-sweep screenshots.
- Anti-slop: no auto-slide, no hint naming the next direction, no
  ghost-path prediction oracle.

Status: local tree only. Repo creation, GitHub Pages and the live
playtest happen at the first milestone run.
