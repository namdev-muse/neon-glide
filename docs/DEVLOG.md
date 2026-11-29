# Neon Glide — Devlog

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
