// Neon Glide v0.5.0 — Three.js presentation layer.
// Pure sim lives in physics.js (no DOM, no Three.js). This file owns
// rendering, input, audio, game feel and the screen stack.
import * as THREE from 'three';
import {
  VERSION, FIELDS, fieldById, createRun, slide, solveFrom, coresCollected,
  movesLeft, rankFor, recordBest, recordEndlessBest, generateEndlessField,
  defaultSave, parseSave, serializeSave,
  FEEDBACK, clamp, cellKey, liveScore, CORE_VALUE,
} from './physics.js';

const SAVE_KEY = 'neon-glide-save-v1';
const $ = (id) => document.getElementById(id);

let save;
try {
  save = parseSave(localStorage.getItem(SAVE_KEY) || '');
} catch {
  save = defaultSave();
}
function persistSave() {
  try { localStorage.setItem(SAVE_KEY, serializeSave(save)); } catch { /* private mode */ }
}
const settings = save.settings;

const params = new URLSearchParams(location.search);
const urlField = Number(params.get('field') || 0);
const urlUnlock = params.get('unlock') === '1';
const urlEndless = params.get('endless') === '1';
const urlSeed = Number(params.get('seed') || 0);

// ------------------------------------------------------------------ state
const state = {
  phase: 'menu', // 'menu' | 'playing' | 'paused' | 'complete' | 'gameover'
  screenStack: ['menu'],
  mode: 'campaign', // 'campaign' | 'endless' (M4)
  endless: { seed: 1, depth: 1, totalScore: 0, cleared: 0 },
  fieldId: 1,
  run: null,
  demoRun: null,
  demoStep: 0,
  demoTimer: 0,
  timeScale: 1,
  hitStopUntil: 0,
  trauma: 0,
  flashT: 0,
  anim: null, // { path, i, t, dur, fromX, fromY, outcome, dir }
  inputQueue: [],
  lastDenied: null,
  autopilot: false,
  autoTimer: 0,
  readyTimer: 0,
  selectedField: 1,
};
const fxCounts = { slide: 0, stop: 0, core: 0, wall: 0, exitlocked: 0, spike: 0, void: 0, budget: 0, won: 0, denied: 0, queuefull: 0 };

function currentField() {
  // The active run owns the field (campaign fields and generated
  // endless depths alike); the menu demo runs field 1.
  const run = activeRun();
  return run ? run.field : fieldById(1);
}
function activeRun() {
  return state.phase === 'menu' ? state.demoRun : state.run;
}

// ------------------------------------------------------------------ audio
let audioCtx = null;
let masterGain = null;
let musicOn = settings.music !== false;
let musicPlaying = false;
let musicStep = 0;
let nextNoteTime = 0;
let musicTimer = null;

function ensureAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = (settings.volume ?? 60) / 100 * 0.5;
    masterGain.connect(audioCtx.destination);
  } catch { audioCtx = null; }
}
function tone(freq, dur, type = 'sine', gain = 0.2, slideTo = null, delay = 0) {
  if (!audioCtx || settings.sfx === false || settings.muted) return;
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g); g.connect(masterGain);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
function playSfx(name) {
  if (!audioCtx) return;
  switch (name) {
    case 'slide': tone(520, 0.14, 'sine', 0.12, 880); break;
    case 'stop': tone(170, 0.1, 'triangle', 0.18, 80); tone(90, 0.08, 'sine', 0.14, 60, 0.01); break;
    case 'core': tone(880, 0.12, 'triangle', 0.2); tone(1318, 0.18, 'triangle', 0.16, null, 0.05); break;
    case 'wall': tone(140, 0.12, 'square', 0.16, 90); break;
    case 'exitlocked': tone(330, 0.12, 'square', 0.12, 262); break;
    case 'spike': tone(220, 0.3, 'sawtooth', 0.22, 55); break;
    case 'fall': tone(660, 0.4, 'sine', 0.2, 110); break;
    case 'fail': tone(196, 0.3, 'triangle', 0.2, 98); break;
    case 'solve': [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.2, null, i * 0.07)); break;
    case 'denied': tone(180, 0.09, 'square', 0.12, 140); break;
    case 'tick': tone(740, 0.05, 'sine', 0.08); break;
    case 'press': tone(440, 0.07, 'triangle', 0.14, 660); break;
    default: break;
  }
}
const SCALE = [0, 3, 5, 7, 10, 12, 15];
function musicLift() {
  const run = activeRun();
  if (!run) return 0;
  return Math.min(4, coresCollected(run));
}
function scheduleMusic() {
  if (!audioCtx || !musicPlaying) return;
  const lift = musicLift();
  while (nextNoteTime < audioCtx.currentTime + 0.25) {
    const beat = 60 / 112;
    const step = musicStep % 16;
    const root = 110; // A2
    if (step % 4 === 0) {
      const t0 = nextNoteTime;
      const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
      // Lift >= 2: the bass alternates up an octave, so collecting
      // cores audibly raises the whole loop, not just the arp.
      const bassRoot = lift >= 2 && step === 8 ? root * 2 : root;
      osc.type = 'triangle'; osc.frequency.value = bassRoot;
      g.gain.setValueAtTime(0.10, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + beat * 1.8);
      osc.connect(g); g.connect(masterGain); osc.start(t0); osc.stop(t0 + beat * 2);
    }
    if (step % 8 === 4) {
      const padNotes = lift >= 1 ? [0, 3, 7, 10] : [0, 3, 7];
      for (const semis of padNotes) {
        const t0 = nextNoteTime;
        const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
        osc.type = 'sine'; osc.frequency.value = root * 2 * Math.pow(2, semis / 12);
        g.gain.setValueAtTime(0.035, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + beat * 3);
        osc.connect(g); g.connect(masterGain); osc.start(t0); osc.stop(t0 + beat * 3.2);
      }
    }
    const density = step % Math.max(1, 5 - lift) === 0;
    if (density) {
      const semis = SCALE[(musicStep * 3 + lift) % SCALE.length] + (lift >= 3 ? 12 : 0);
      const t0 = nextNoteTime;
      const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
      osc.type = 'triangle'; osc.frequency.value = root * 4 * Math.pow(2, semis / 12);
      g.gain.setValueAtTime(0.05 + lift * 0.008, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + beat);
      osc.connect(g); g.connect(masterGain); osc.start(t0); osc.stop(t0 + beat * 1.1);
    }
    musicStep += 1;
    nextNoteTime += beat / 2;
  }
}
function startMusic() {
  ensureAudio();
  if (!audioCtx || !musicOn || musicPlaying) return;
  musicPlaying = true;
  nextNoteTime = audioCtx.currentTime + 0.05;
  musicTimer = setInterval(scheduleMusic, 80);
}
function stopMusic() {
  musicPlaying = false;
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
}
function audioInfo() {
  return {
    hasAudio: !!audioCtx,
    musicOn,
    musicPlaying,
    lift: musicLift(),
    volume: settings.volume ?? 60,
    muted: !!settings.muted,
  };
}

// ------------------------------------------------------------------ three
let renderer = null;
let scene = null;
let camera = null;
let dprCap = 2;
let guardActive = false;
let particleScale = 1;
const cameraTarget = new THREE.Vector3();
const cameraPos = new THREE.Vector3();
const camOffset = new THREE.Vector3();
let fieldGroup = null;
let prism = null;
let prismEdges = null;
let coreVisuals = [];
let spikeVisuals = [];
let exitVisual = null;
let stopRing = null;
let stopRingT = 0;
let stars = null;
let webglOk = true;

function initThree() {
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    webglOk = false;
    $('webgl-error').classList.remove('hidden');
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  $('game-container').appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (state.phase === 'playing') pauseGame();
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    buildFieldScene(currentField());
    syncPrism(true);
  });

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050514);
  scene.fog = new THREE.Fog(0x050514, 30, 70);
  camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 200);

  const hemi = new THREE.HemisphereLight(0x8fd8ff, 0x1a0a3a, 0.9);
  scene.add(hemi);
  const dirLight = new THREE.DirectionalLight(0xffffff, 0.9);
  dirLight.position.set(6, 12, 4);
  scene.add(dirLight);
  const rim = new THREE.PointLight(0x22e6ff, 40, 40);
  rim.position.set(-6, 4, -6);
  scene.add(rim);

  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(400 * 3);
  for (let i = 0; i < 400; i++) {
    const r = 34 + Math.random() * 20;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    starPos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * 0.6 - 4;
    starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0x9fd8ff, size: 0.12 }));
  scene.add(stars);

  initParticles();
  window.addEventListener('resize', onResize);
}
function onResize() {
  if (!renderer) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  frameCamera(currentField());
}

// ------------------------------------------------------------------ particles (pooled)
const P_MAX = 300;
const pPos = new Float32Array(P_MAX * 3);
const pCol = new Float32Array(P_MAX * 3);
const pVel = new Float32Array(P_MAX * 3);
const pLife = new Float32Array(P_MAX);
let pCursor = 0;
let pGeo = null;
function initParticles() {
  pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const mat = new THREE.PointsMaterial({ size: 0.14, vertexColors: true, transparent: true, opacity: 0.95 });
  const pts = new THREE.Points(pGeo, mat);
  pts.frustumCulled = false;
  scene.add(pts);
}
function spawnParticles(x, y, z, hex, n, spread = 1.6, up = 2.4) {
  if (!pGeo) return;
  const c = new THREE.Color(hex);
  const count = Math.max(1, Math.round(n * particleScale));
  for (let i = 0; i < count; i++) {
    const idx = pCursor; pCursor = (pCursor + 1) % P_MAX;
    pPos[idx * 3] = x; pPos[idx * 3 + 1] = y; pPos[idx * 3 + 2] = z;
    pCol[idx * 3] = c.r; pCol[idx * 3 + 1] = c.g; pCol[idx * 3 + 2] = c.b;
    pVel[idx * 3] = (Math.random() - 0.5) * spread;
    pVel[idx * 3 + 1] = Math.random() * up;
    pVel[idx * 3 + 2] = (Math.random() - 0.5) * spread;
    pLife[idx] = 0.5 + Math.random() * 0.5;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}
function updateParticles(dt) {
  if (!pGeo) return;
  for (let i = 0; i < P_MAX; i++) {
    if (pLife[i] <= 0) { pPos[i * 3 + 1] = -100; continue; }
    pLife[i] -= dt;
    pVel[i * 3 + 1] -= 3.2 * dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
  }
  pGeo.attributes.position.needsUpdate = true;
}
function particlesAlive() {
  let n = 0;
  for (let i = 0; i < P_MAX; i++) if (pLife[i] > 0) n++;
  return n;
}

// ------------------------------------------------------------------ feel
function addTrauma(amount) { state.trauma = clamp(state.trauma + amount, 0, 1); }
function hitStop(dur) {
  if (dur <= 0) return;
  state.timeScale = 0.05;
  state.hitStopUntil = performance.now() + dur * 1000;
}
function flashScreen(strength) {
  if (settings.flash === false || strength <= 0) return;
  state.flashT = Math.max(state.flashT, strength);
}
function worldToScreen(x, y, z) {
  const v = new THREE.Vector3(x, y, z).project(camera);
  return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
}
function scorePop(text, screenX, screenY) {
  const el = document.createElement('div');
  el.className = 'pop';
  el.textContent = text;
  el.style.left = screenX + 'px';
  el.style.top = screenY + 'px';
  $('pops').appendChild(el);
  setTimeout(() => el.remove(), 1100);
}
let toastTimer = null;
function toast(msg, seconds = 2.2) {
  const el = $('hud-toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  el.classList.add('show');
  $('sr-status').textContent = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, seconds * 1000);
}
function hideToast() {
  const el = $('hud-toast');
  el.classList.remove('show');
}
function feedback(event, worldPos = null, popText = null) {
  const tier = FEEDBACK[event] || FEEDBACK.denied;
  if (fxCounts[event] !== undefined) fxCounts[event] += 1;
  playSfx(tier.sfx);
  addTrauma(tier.trauma);
  hitStop(tier.hitStop);
  flashScreen(tier.flash);
  if (worldPos && tier.particles > 0) {
    spawnParticles(worldPos.x, worldPos.y, worldPos.z, currentField().accent, tier.particles);
  }
  if (popText && worldPos) {
    const s = worldToScreen(worldPos.x, worldPos.y + 0.8, worldPos.z);
    scorePop(popText, s.x, s.y);
  }
}
function feelInfo() {
  const shakeSetting = (settings.shake ?? 100) / 100;
  return {
    trauma: state.trauma,
    timeScale: state.timeScale,
    flashT: state.flashT,
    flashEnabled: settings.flash !== false,
    shakeSetting,
    shakeAmp: state.trauma * state.trauma * shakeSetting,
    particlesAlive: particlesAlive(),
    fxCounts: { ...fxCounts },
  };
}

// ------------------------------------------------------------------ scene build
function cellToWorld(field, x, y) {
  return new THREE.Vector3(x - (field.cols - 1) / 2, 0, y - (field.rows - 1) / 2);
}
function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) { if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose()); else obj.material.dispose(); }
  });
  scene.remove(group);
}
function buildFieldScene(field) {
  if (!scene) return;
  if (fieldGroup) disposeGroup(fieldGroup);
  fieldGroup = new THREE.Group();
  coreVisuals = [];
  spikeVisuals = [];
  stopRingT = 0;
  const accent = new THREE.Color(field.accent);
  const tileGeo = new THREE.BoxGeometry(0.94, 0.16, 0.94);
  const tileMat = new THREE.MeshStandardMaterial({ color: 0x14204a, emissive: 0x0a1a3e, roughness: 0.35, metalness: 0.3 });
  const tileEdgeMat = new THREE.LineBasicMaterial({ color: 0x3a7bd5, transparent: true, opacity: 0.85 });
  const wallGeo = new THREE.BoxGeometry(0.94, 0.85, 0.94);
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a1450, emissive: 0x3d1a78, emissiveIntensity: 0.55, roughness: 0.5 });
  const wallEdgeMat = new THREE.LineBasicMaterial({ color: 0x9d4dff });
  const spikeGeo = new THREE.ConeGeometry(0.26, 0.95, 4);
  const spikeMat = new THREE.MeshStandardMaterial({ color: 0xff5470, emissive: 0xff2050, emissiveIntensity: 0.7, roughness: 0.4 });

  for (let y = 0; y < field.rows; y++) {
    for (let x = 0; x < field.cols; x++) {
      if (!field.floor.has(cellKey(x, y))) continue;
      const w = cellToWorld(field, x, y);
      const tile = new THREE.Mesh(tileGeo, tileMat);
      tile.position.set(w.x, -0.08, w.z);
      fieldGroup.add(tile);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(tileGeo), tileEdgeMat);
      edges.position.copy(tile.position);
      fieldGroup.add(edges);
      if (field.walls.has(cellKey(x, y))) {
        const wall = new THREE.Mesh(wallGeo, wallMat);
        wall.position.set(w.x, 0.34, w.z);
        fieldGroup.add(wall);
        const we = new THREE.LineSegments(new THREE.EdgesGeometry(wallGeo), wallEdgeMat);
        we.position.copy(wall.position);
        fieldGroup.add(we);
      } else if (field.spikes.has(cellKey(x, y))) {
        // M5: a red pad under every spike so the hazard cell reads at
        // a glance from across the field, not just the small cone.
        const pad = new THREE.Mesh(
          new THREE.CylinderGeometry(0.36, 0.4, 0.07, 20),
          new THREE.MeshStandardMaterial({ color: 0x2a0a10, emissive: 0xff2050, emissiveIntensity: 0.4 }),
        );
        pad.position.set(w.x, 0.035, w.z);
        fieldGroup.add(pad);
        const spike = new THREE.Mesh(spikeGeo, spikeMat.clone());
        spike.position.set(w.x, 0.47, w.z);
        fieldGroup.add(spike);
        spikeVisuals.push(spike);
      }
    }
  }
  // Start pad ring.
  {
    const w = cellToWorld(field, field.start.x, field.start.y);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.42, 24),
      new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(w.x, 0.02, w.z);
    fieldGroup.add(ring);
  }
  // Cores: glowing gems on pads.
  for (const c of field.cores) {
    const w = cellToWorld(field, c.x, c.y);
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.34, 0.38, 0.08, 20),
      new THREE.MeshStandardMaterial({ color: 0x2a2a10, emissive: 0xffd23d, emissiveIntensity: 0.35 }),
    );
    pad.position.set(w.x, 0.04, w.z);
    fieldGroup.add(pad);
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.32),
      new THREE.MeshStandardMaterial({ color: 0xffd23d, emissive: 0xffb800, emissiveIntensity: 1.5, roughness: 0.2 }),
    );
    gem.position.set(w.x, 0.55, w.z);
    fieldGroup.add(gem);
    coreVisuals.push({ index: c.index, gem, pad, cx: c.x, cy: c.y });
  }
  // Exit gate: torus + disc.
  {
    const w = cellToWorld(field, field.exit.x, field.exit.y);
    const torus = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.07, 12, 28),
      new THREE.MeshStandardMaterial({ color: 0xffd23d, emissive: 0xffb800, emissiveIntensity: 0.9 }),
    );
    torus.position.set(w.x, 0.55, w.z);
    fieldGroup.add(torus);
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(0.36, 24),
      new THREE.MeshBasicMaterial({ color: 0xffd23d, transparent: true, opacity: 0.25, side: THREE.DoubleSide }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(w.x, 0.03, w.z);
    fieldGroup.add(disc);
    // Beam of light once every core is gathered: the open gate must
    // read from across the field, not just up close.
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.3, 3.2, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd23d, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
    );
    beam.position.set(w.x, 1.6, w.z);
    fieldGroup.add(beam);
    exitVisual = { torus, disc, beam };
  }
  // The prism: a glowing octahedron-ish shard.
  {
    const geo = new THREE.OctahedronGeometry(0.38);
    prism = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: accent, emissive: accent, emissiveIntensity: 0.9, roughness: 0.15, metalness: 0.1,
    }));
    prismEdges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xffffff }));
    prism.add(prismEdges);
    fieldGroup.add(prism);
  }
  // Stop ring: flashes on the landing cell when a slide ends, so the
  // stop reads even when the prism lands far from the camera focus.
  {
    stopRing = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.46, 28),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide }),
    );
    stopRing.rotation.x = -Math.PI / 2;
    stopRing.position.set(0, 0.03, 0);
    fieldGroup.add(stopRing);
  }
  scene.add(fieldGroup);
  frameCamera(field);
}
function frameCamera(field) {
  if (!camera || !field) return;
  const span = Math.max(field.cols, field.rows);
  let dist = span * 1.05 + 3.5;
  // Portrait: the horizontal FOV shrinks with aspect, so the camera
  // must sit far enough back for the field width to fit it. M5:
  // compute that distance from the actual horizontal FOV instead of
  // a fixed pullback multiplier — the old 2.4x cap overshot and left
  // the field small with huge empty bands above and below.
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  let targetZ = 0;
  if (aspect < 1.2) {
    const tanHalfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.max(0.3, aspect);
    // View-axis distance needed for the field half-span (+ margin for
    // walls/gate height) to fit the horizontal FOV; cameraPos sits at
    // dist * |(0, 0.95, 0.72)| = dist * 1.192 from the target.
    const need = ((span / 2) + 1.1) / Math.max(0.05, tanHalfH) / 1.192;
    dist = Math.max(dist, need);
    // Lift the field above screen centre so the D-pad zone at the
    // bottom stays clear of the near wall.
    if (aspect < 1) targetZ = span * 0.1;
  }
  cameraTarget.set(0, 0, targetZ);
  cameraPos.set(0, dist * 0.95, dist * 0.72 + targetZ);
}
function syncPrism(snap = false) {
  const run = activeRun();
  if (!run || !prism) return;
  const field = currentField();
  if (state.anim && !snap) return; // animation owns the prism
  const w = cellToWorld(field, run.x, run.y);
  prism.position.set(w.x, 0.55, w.z);
}
function syncCoreVisuals(run, t) {
  const field = currentField();
  for (const v of coreVisuals) {
    const got = run && (run.collectedMask & (1 << v.index)) !== 0;
    v.gem.visible = !got;
    if (!got) {
      v.gem.rotation.y = t * 2 + v.index;
      v.gem.position.y = 0.55 + Math.sin(t * 3 + v.index * 1.7) * 0.07;
    }
    v.pad.material.emissiveIntensity = got ? 0.05 : 0.35 + Math.sin(t * 4 + v.index) * 0.1;
  }
  if (exitVisual) {
    const open = run && coresCollected(run) === field.cores.length;
    // The gate stands upright facing the camera and pulses — a
    // y-spin would turn it edge-on (invisible) half the time.
    const s = 1 + Math.sin(t * 3) * 0.06;
    exitVisual.torus.scale.set(s, s, s);
    exitVisual.torus.material.emissiveIntensity = open ? 1.4 + Math.sin(t * 5) * 0.3 : 0.45;
    exitVisual.disc.material.opacity = open ? 0.45 : 0.18;
    if (exitVisual.beam) exitVisual.beam.material.opacity = open ? 0.28 + Math.sin(t * 4) * 0.08 : 0;
  }
  // Spikes breathe: a pulsing hazard reads as danger at a glance
  // (M1/M2 note: small red spikes were easy to overlook).
  for (let i = 0; i < spikeVisuals.length; i++) {
    spikeVisuals[i].material.emissiveIntensity = 0.7 + Math.sin(t * 4 + i * 1.3) * 0.35;
  }
  if (stopRing) {
    stopRing.material.opacity = stopRingT > 0 ? stopRingT * 0.85 : 0;
    const rs = 1 + (1 - stopRingT) * 0.7;
    stopRing.scale.set(rs, rs, rs);
  }
}

// ------------------------------------------------------------------ screens (stack)
const SCREENS = ['menu', 'fields', 'howto', 'settings', 'complete', 'gameover', 'pause'];
function showScreen(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
  const playing = id === null;
  $('hud').classList.toggle('hidden', !playing);
  $('touch-controls').classList.toggle('hidden', !playing);
}
function pushScreen(id, focusId) {
  state.screenStack.push(id);
  showScreen(id);
  if (focusId && $(focusId)) $(focusId).focus();
}
function popScreen(focusId) {
  state.screenStack.pop();
  const top = state.screenStack[state.screenStack.length - 1] || null;
  showScreen(top);
  if (focusId && $(focusId)) $(focusId).focus();
  return top;
}
function resetScreens(top) {
  state.screenStack = top ? [top] : [];
  showScreen(top);
}

// ------------------------------------------------------------------ HUD
function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}
// "1 depth", never "1 depths" (M4 playtest note, fixed in M5).
function depthWord(n) { return n === 1 ? 'depth' : 'depths'; }
let lastHudCores = -1;
function updateHud() {
  const run = state.run;
  if (!run) return;
  const field = run.field;
  $('hud-field').textContent = state.mode === 'endless'
    ? `Endless Glide · Depth ${state.endless.depth}`
    : `Field ${field.id} — ${field.name}`;
  $('hud-time').textContent = fmtTime(run.time);
  // Live score: cores banked so far (bonuses land on the clear). In
  // endless the HUD shows the run total so far plus this depth's live
  // score — current run state only, never a stale max (Tide lesson).
  const banked = state.mode === 'endless' ? state.endless.totalScore : 0;
  $('hud-score').textContent = 'Score ' + (banked + liveScore(run));
  const coresNow = coresCollected(run);
  const coresEl = $('hud-cores');
  coresEl.textContent = `Cores ${coresNow}/${field.cores.length}`;
  if (coresNow > lastHudCores && lastHudCores >= 0) {
    coresEl.classList.remove('pulse');
    void coresEl.offsetWidth; // restart the pulse animation
    coresEl.classList.add('pulse');
  }
  lastHudCores = coresNow;
  const left = movesLeft(run);
  const leftEl = $('hud-moves-left');
  leftEl.textContent = left + ' left';
  leftEl.classList.toggle('low', left <= 2);
  const pct = Math.max(0, Math.min(100, (left / field.budget) * 100));
  const fill = $('hud-moves-fill');
  fill.style.width = pct + '%';
  fill.classList.toggle('low', left <= 2);
  fill.classList.toggle('warn', left > 2 && left / field.budget <= 0.3);
}

// ------------------------------------------------------------------ flow
function startField(id) {
  const field = fieldById(id);
  if (!field) return;
  state.mode = 'campaign';
  state.fieldId = id;
  lastHudCores = -1;
  state.run = createRun(field);
  state.anim = null;
  state.inputQueue = [];
  state.lastDenied = null;
  state.readyTimer = 0.6;
  state.phase = 'playing';
  resetScreens(null);
  buildFieldScene(field);
  syncPrism(true);
  updateHud();
  ensureAudio();
  startMusic();
  toast(field.hint, 3);
}
// M4: Endless Glide — seeded scaling depths. One fail ends the run;
// the total score and cleared-depth count bank into the endless bests.
function startEndless(seed) {
  state.mode = 'endless';
  state.endless = {
    seed: Number.isInteger(seed) && seed > 0 ? seed : (Date.now() % 100000) + 1,
    depth: 1, totalScore: 0, cleared: 0,
  };
  loadEndlessDepth(1);
}
function loadEndlessDepth(depth) {
  const field = generateEndlessField(state.endless.seed, depth);
  if (!field) { quitToMenu(); return; } // generator never returns null in practice
  state.endless.depth = depth;
  lastHudCores = -1;
  state.run = createRun(field);
  state.anim = null;
  state.inputQueue = [];
  state.lastDenied = null;
  state.readyTimer = 0.6;
  state.phase = 'playing';
  resetScreens(null);
  buildFieldScene(field);
  syncPrism(true);
  updateHud();
  ensureAudio();
  startMusic();
  toast(field.hint, 3);
}
function restartCurrent() {
  // Endless restart replays the current depth (same seed + depth =
  // the identical puzzle); campaign restart replays the field.
  if (state.mode === 'endless') loadEndlessDepth(state.endless.depth);
  else startField(state.fieldId);
}
function startDemo() {
  state.demoRun = createRun(fieldById(1));
  state.demoStep = 0;
  state.demoTimer = 0.8;
  buildFieldScene(fieldById(1));
  syncPrism(true);
}
function quitToMenu() {
  // M5: a toast (e.g. the wall-denied cue) must not linger onto the
  // menu — it describes a run that no longer exists.
  hideToast();
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  state.phase = 'menu';
  state.mode = 'campaign';
  state.autopilot = false;
  resetScreens('menu');
  renderFieldCards();
  updateMenuLines();
  startDemo();
  $('btn-play').focus();
}
function pauseGame() {
  if (state.phase !== 'playing') return;
  state.phase = 'paused';
  pushScreen('pause', 'btn-resume');
}
function resumeGame() {
  if (state.phase !== 'paused') return;
  state.phase = 'playing';
  popScreen();
  showScreen(null);
}
function onRunEnd() {
  hideToast(); // the end screen speaks for itself (M5)
  const run = state.run;
  const field = run.field;
  const endless = state.mode === 'endless';
  if (run.phase === 'won') {
    if (endless) {
      // Bank this depth into the run total; bests bank when the run
      // ends. Replaying an already-cleared depth never double-banks.
      if (state.endless.depth > state.endless.cleared) {
        state.endless.totalScore += run.score;
        state.endless.cleared = state.endless.depth;
      }
    } else {
      recordBest(save, field.id, { won: true, score: run.score, moves: run.moves, time: run.time, run });
      persistSave();
    }
    state.phase = 'complete';
    $('complete-title').textContent = endless
      ? `Depth ${state.endless.depth} Cleared`
      : (field.id === FIELDS.length ? 'All Fields Clear' : 'Field Cleared');
    $('complete-score').textContent = 'Score ' + run.score;
    const p = run.scoreParts;
    $('complete-parts').textContent = `Clear ${p.clear} + Cores ${p.cores} + Efficiency ${p.efficiency} + Time ${p.time} = ${run.score}`;
    $('complete-detail').textContent = endless
      ? `Depth ${state.endless.depth} cleared in ${run.moves} slides · ${fmtTime(run.time)} · par ${field.parMoves} slides · Endless total ${state.endless.totalScore}`
      : `${field.name} cleared in ${run.moves} slides · ${fmtTime(run.time)} · par ${field.parMoves} slides`;
    if (endless) {
      $('complete-best').textContent = save.endless.bestScore > 0
        ? `Endless best: ${save.endless.bestDepth} ${depthWord(save.endless.bestDepth)} · ${save.endless.bestScore} pts` : '';
    } else {
      const best = save.best[field.id];
      $('complete-best').textContent = best ? `Best ${best.score}` : '';
    }
    const rank = rankFor(run);
    const rankEl = $('complete-rank');
    rankEl.textContent = rank ? 'RANK ' + rank : '';
    rankEl.className = 'complete-best complete-rank-badge' + (rank ? ' rank-' + rank : '');
    // M5: name what S takes when the clear didn't earn it — post-clear
    // information only, never a hint during play (M4 rank-opacity note).
    $('complete-rank-hint').textContent = rank && rank !== 'S'
      ? `Rank S: clear in ${field.parMoves} slides or fewer within ${fmtTime(field.parTime)}.`
      : '';
    $('btn-next').classList.toggle('hidden', !endless && field.id >= FIELDS.length);
    $('btn-next').textContent = endless ? 'Next Depth' : 'Next Field';
    pushScreen('complete', !endless && field.id >= FIELDS.length ? 'btn-replay' : 'btn-next');
  } else {
    state.phase = 'gameover';
    const why = {
      spike: 'The prism shattered on the spikes.',
      void: 'The prism slid off the edge into the void.',
      budget: 'Out of moves — the field goes dark.',
    }[run.failReason] || 'The run ended.';
    if (endless) {
      state.endless.totalScore += run.score; // cores banked on the loss
      recordEndlessBest(save, state.endless.cleared, state.endless.totalScore);
      persistSave();
      $('gameover-title').textContent = 'Endless Run Over';
      $('gameover-detail').textContent = `${why} Depth ${state.endless.depth} reached · ${state.endless.cleared} ${depthWord(state.endless.cleared)} cleared · Total score ${state.endless.totalScore}.`;
      $('gameover-best').textContent = `Endless best: ${save.endless.bestDepth} ${depthWord(save.endless.bestDepth)} · ${save.endless.bestScore} pts`;
    } else {
      $('gameover-title').textContent = 'Field Failed';
      $('gameover-detail').textContent = `${why} Cores ${coresCollected(run)}/${field.cores.length} · ${run.moves} slides used.`;
      const best = save.best[field.id];
      $('gameover-best').textContent = best ? `Best ${best.score}` : '';
    }
    pushScreen('gameover', 'btn-retry');
  }
}

// ------------------------------------------------------------------ input + slides
const QUEUE_MAX = 6;
function flashDpad(dir) {
  const id = { N: 'btn-slide-n', S: 'btn-slide-s', W: 'btn-slide-w', E: 'btn-slide-e' }[dir];
  const el = id && $(id);
  if (!el) return;
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 160);
}
function queueSlide(dir) {
  if (state.phase !== 'playing') return;
  // Every accepted input gets a visible ack, even when queued
  // behind the current slide or the ready beat — never silence.
  flashDpad(dir);
  if (state.anim || state.readyTimer > 0) {
    if (state.inputQueue.length >= QUEUE_MAX) {
      state.lastDenied = 'queuefull';
      feedback('queuefull');
      toast('Too fast — slide queue full.');
      return;
    }
    state.inputQueue.push(dir);
    return;
  }
  doSlide(dir);
}
function doSlide(dir) {
  const run = state.run;
  if (!run || run.phase !== 'playing') return;
  if (state.readyTimer > 0) return;
  const out = slide(run, dir);
  const field = run.field;
  const w = cellToWorld(field, run.x, run.y);
  const worldPos = { x: w.x, y: 0.6, z: w.z };
  if (out === 'wall') {
    state.lastDenied = 'wall';
    feedback('wall', worldPos);
    toast('Already against that wall — move spent.');
  } else if (out === 'nomoves') {
    state.lastDenied = 'budget';
    feedback('denied', worldPos);
    toast('No moves left.');
  } else if (out === 'over') {
    state.lastDenied = 'none';
    feedback('denied', worldPos);
    toast('The field is over — restart to glide again.');
  } else {
    // Animate along the slide path (live feedback of the player's own
    // action). Bundles are timed to the motion, not the input (M3):
    // the whoosh fires now at the origin, core bursts fire as the
    // prism passes each core cell, and stop / fail / clear bundles
    // fire on arrival — so every event lands within ~100ms of the
    // thing it describes.
    const ls = run.lastSlide;
    const fromW = cellToWorld(field, ls ? ls.fromX : run.x, ls ? ls.fromY : run.y);
    const originPos = { x: fromW.x, y: 0.6, z: fromW.z };
    feedback('slide', originPos);
    const gotCells = new Map();
    if (ls) {
      for (const idx of ls.got) {
        const c = field.cores[idx];
        if (c) gotCells.set(idx, { x: c.x, y: c.y });
      }
    }
    const exitlocked = !!(run.lastEvent && run.lastEvent.type === 'exitlocked');
    if (exitlocked) state.lastDenied = 'exitlocked';
    if (ls && ls.path.length > 0) {
      state.anim = {
        cells: [{ x: ls.fromX, y: ls.fromY }, ...ls.path],
        i: 0, t: 0, segDur: Math.max(0.05, 0.42 / ls.path.length),
        outcome: ls.outcome, dir, got: ls.got,
        gotCells, firedCores: new Set(),
        coresBefore: coresCollected(run) - ls.got.length,
        totalCores: field.cores.length,
        runOutcome: out, exitlocked, silent: false,
      };
      // A core sitting on the start cell is collected instantly.
      for (const [idx, cell] of gotCells) {
        if (cell.x === ls.fromX && cell.y === ls.fromY) {
          state.anim.firedCores.add(idx);
          const n = state.anim.coresBefore + state.anim.firedCores.size;
          feedback('core', originPos, `+${CORE_VALUE} · Core ${n}/${field.cores.length}`);
          toast(`Core ${n}/${field.cores.length}`);
        }
      }
    } else {
      // No travel (degenerate slide): fire the arrival bundles now.
      if (run.lastCore) {
        feedback('core', worldPos, `+${CORE_VALUE} · Core ${run.lastCore.count}/${run.lastCore.total}`);
        toast(`Core ${run.lastCore.count}/${run.lastCore.total}`);
      }
      if (exitlocked) {
        feedback('exitlocked', worldPos, 'Gate locked');
        toast(`Gate locked — ${run.lastEvent.count}/${run.lastEvent.total} cores.`);
      }
      if (out === 'spike') { feedback('spike', worldPos, 'Shattered!'); }
      if (out === 'void') { feedback('void', worldPos, 'Void!'); }
      if (out === 'budget') { feedback('budget', worldPos, 'Out of moves'); }
      if (out === 'won') { feedback('won', worldPos, `Score ${run.score}`); }
    }
  }
  updateHud();
  if (run.phase !== 'playing' && !state.anim) onRunEnd();
}
function updateAnim(dt) {
  const anim = state.anim;
  if (!anim || !prism) return;
  const field = currentField();
  anim.t += dt;
  while (anim.t >= anim.segDur && anim.i < anim.cells.length - 1) {
    anim.t -= anim.segDur;
    anim.i += 1;
    // Core burst as the prism enters the core's cell (M3 timing).
    if (!anim.silent && anim.gotCells) {
      const cell = anim.cells[anim.i];
      for (const [idx, c] of anim.gotCells) {
        if (!anim.firedCores.has(idx) && c.x === cell.x && c.y === cell.y) {
          anim.firedCores.add(idx);
          const n = anim.coresBefore + anim.firedCores.size;
          const cw = cellToWorld(field, c.x, c.y);
          feedback('core', { x: cw.x, y: 0.6, z: cw.z }, `+${CORE_VALUE} · Core ${n}/${anim.totalCores}`);
          toast(`Core ${n}/${anim.totalCores}`);
        }
      }
    }
  }
  const a = cellToWorld(field, anim.cells[anim.i].x, anim.cells[anim.i].y);
  const bCell = anim.cells[Math.min(anim.i + 1, anim.cells.length - 1)];
  const b = cellToWorld(field, bCell.x, bCell.y);
  const k = anim.i >= anim.cells.length - 1 ? 0 : Math.min(1, anim.t / anim.segDur);
  const e = 1 - Math.pow(1 - k, 2); // ease-out
  prism.position.set(a.x + (b.x - a.x) * e, 0.55 + Math.sin(k * Math.PI) * 0.06, a.z + (b.z - a.z) * e);
  prism.rotation.y += dt * 6;
  const squash = 1 - Math.sin(k * Math.PI) * 0.12;
  prism.scale.set(1 / squash, squash, 1 / squash);
  // Slide trail: ice spray kicked up behind the prism as it glides.
  if (anim.i < anim.cells.length - 1) {
    spawnParticles(prism.position.x, 0.25, prism.position.z, field.accent, 2, 0.7, 0.9);
  }
  if (anim.i >= anim.cells.length - 1) {
    prism.scale.set(1, 1, 1);
    state.anim = null;
    syncPrism(true);
    const run = activeRun();
    // Arrival bundles (M3): stop thud + ring on a clean landing,
    // then the terminal bundle for how the slide ended.
    if (!anim.silent && run) {
      const landW = cellToWorld(field, run.x, run.y);
      const landPos = { x: landW.x, y: 0.6, z: landW.z };
      const out = anim.runOutcome;
      if (out === 'moved' || out === 'won' || out === 'budget') {
        feedback('stop', landPos);
        if (stopRing) { stopRing.position.set(landW.x, 0.03, landW.z); stopRingT = 1; }
      }
      if (anim.exitlocked && run.lastEvent) {
        feedback('exitlocked', landPos, 'Gate locked');
        toast(`Gate locked — ${run.lastEvent.count}/${run.lastEvent.total} cores.`);
      }
      if (out === 'spike') { feedback('spike', landPos, 'Shattered!'); }
      if (out === 'void') { feedback('void', landPos, 'Void!'); }
      if (out === 'budget') { feedback('budget', landPos, 'Out of moves'); }
      if (out === 'won') { feedback('won', landPos, `Score ${run.score}`); }
    }
    if (state.phase === 'playing' && run && run.phase !== 'playing') {
      onRunEnd();
      return;
    }
    if (state.phase === 'playing' && state.inputQueue.length > 0) {
      doSlide(state.inputQueue.shift());
    }
  }
}
function demoStep(dt) {
  const run = state.demoRun;
  if (!run) return;
  state.demoTimer -= dt;
  if (state.demoTimer > 0 || state.anim) return;
  if (run.phase !== 'playing') {
    state.demoRun = createRun(fieldById(1));
    state.demoStep = 0;
    state.demoTimer = 0.6;
    syncPrism(true);
    return;
  }
  const sol = solveFrom(run.field, run.x, run.y, run.collectedMask);
  if (!sol || sol.path.length === 0) {
    state.demoRun = createRun(fieldById(1));
    state.demoStep = 0;
    return;
  }
  const dir = sol.path[0];
  slide(run, dir);
  state.demoStep += 1;
  const ls = run.lastSlide;
  if (ls && ls.path.length > 0) {
    state.anim = {
      cells: [{ x: ls.fromX, y: ls.fromY }, ...ls.path],
      i: 0, t: 0, segDur: Math.max(0.05, 0.42 / ls.path.length),
      outcome: ls.outcome, dir, got: ls.got, silent: true,
    };
  }
  state.demoTimer = 0.55;
}
function autopilotStep(dt) {
  if (!state.autopilot || state.phase !== 'playing' || state.anim) return;
  state.autoTimer -= dt;
  if (state.autoTimer > 0) return;
  const run = state.run;
  if (!run || run.phase !== 'playing') return;
  const sol = solveFrom(run.field, run.x, run.y, run.collectedMask);
  if (!sol || sol.path.length === 0) return;
  doSlide(sol.path[0]);
  state.autoTimer = 0.35;
}

// ------------------------------------------------------------------ menu cards
function fieldUnlocked(id) {
  return urlUnlock || id <= save.unlocked;
}
function renderFieldCards() {
  const make = (container, compact) => {
    container.innerHTML = '';
    for (const f of FIELDS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'track-card';
      const unlocked = fieldUnlocked(f.id);
      const best = save.best[f.id];
      btn.disabled = !unlocked;
      let sub;
      if (!unlocked && !best) sub = 'Locked';
      else if (best) sub = `Best ${best.score}`;
      else sub = `Par ${f.parMoves} · ${f.budget} moves`;
      const rankBadge = unlocked && best && best.rank
        ? `<span class="tc-rank rank-${best.rank}">RANK ${best.rank}</span>` : '';
      btn.innerHTML = `<span class="tc-name">${f.id}. ${f.name}</span><span class="tc-sub">${sub}</span>${rankBadge}`;
      btn.addEventListener('click', () => {
        playSfx('press');
        state.selectedField = f.id;
        $('field-hint').textContent = f.hint;
        $('fields-hint').textContent = f.hint;
        startField(f.id);
      });
      btn.addEventListener('mouseenter', () => {
        playSfx('tick');
        $('field-hint').textContent = f.hint;
        $('fields-hint').textContent = f.hint;
      });
      container.appendChild(btn);
    }
  };
  make($('field-select'), true);
  make($('field-grid'), false);
}
function updateMenuLines() {
  const ranks = { S: 0, A: 0, B: 0 };
  let bestTotal = 0;
  for (const f of FIELDS) {
    const b = save.best[f.id];
    if (b) { bestTotal += b.score; if (b.rank) ranks[b.rank] += 1; }
  }
  $('menu-best').textContent = bestTotal > 0
    ? `Best total ${bestTotal} · Ranks S×${ranks.S} A×${ranks.A} B×${ranks.B}` : '';
  $('menu-endless-best').textContent = save.endless.bestScore > 0
    ? `Endless best: ${save.endless.bestDepth} ${depthWord(save.endless.bestDepth)} · ${save.endless.bestScore} pts` : '';
  $('menu-hint').textContent = '';
}

// ------------------------------------------------------------------ settings
function applySettings() {
  document.body.classList.toggle('text-large', settings.textSize === 'large');
  document.body.classList.toggle('text-xlarge', settings.textSize === 'xlarge');
  document.body.classList.toggle('high-contrast', !!settings.contrast);
  $('volume-range').value = settings.volume ?? 60;
  $('volume-value').textContent = (settings.volume ?? 60) + '%';
  $('shake-range').value = settings.shake ?? 100;
  $('shake-value').textContent = (settings.shake ?? 100) + '%';
  $('shake-range-pause').value = settings.shake ?? 100;
  $('shake-value-pause').textContent = (settings.shake ?? 100) + '%';
  $('music-toggle').checked = settings.music !== false;
  $('sfx-toggle').checked = settings.sfx !== false;
  $('reduce-flashing').checked = settings.flash === false;
  $('text-size-select').value = settings.textSize || 'normal';
  $('high-contrast-toggle').checked = !!settings.contrast;
  const soundLabel = settings.muted ? 'Sound: Off' : 'Sound: On';
  $('btn-mute-hud').textContent = soundLabel;
  $('btn-mute-menu').textContent = soundLabel;
  $('btn-mute-pause').textContent = soundLabel;
  if (masterGain) masterGain.gain.value = settings.muted ? 0 : (settings.volume ?? 60) / 100 * 0.5;
}
function setMuted(m) {
  settings.muted = m;
  persistSave();
  applySettings();
}
function setShake(v01) {
  settings.shake = Math.round(clamp(v01, 0, 1) * 100);
  persistSave();
  applySettings();
}
function setFlash(on) {
  settings.flash = on;
  persistSave();
  applySettings();
}
function setMusic(on) {
  settings.music = on;
  musicOn = on;
  persistSave();
  applySettings();
  if (on) startMusic(); else stopMusic();
}
function setTextSize(v) {
  settings.textSize = v;
  persistSave();
  applySettings();
}
function setContrast(on) {
  settings.contrast = on;
  persistSave();
  applySettings();
}
function triggerFpsGuard() {
  if (dprCap > 1) dprCap = Math.max(1, dprCap - 0.5);
  guardActive = dprCap < 2;
  particleScale = guardActive ? 0.5 : 1;
  onResize();
}
let fpsFrames = 0;
let fpsTime = 0;
let fpsValue = 60;
let lowFpsStreak = 0;
function fpsInfo() {
  return { fps: fpsValue, dprCap, guardActive };
}
function updatePerfLine() {
  $('perf-line').textContent = `Performance: ${fpsValue} fps · render scale ${dprCap.toFixed(1)}x${guardActive ? ' (FPS guard active)' : ''}`;
}

// ------------------------------------------------------------------ info hook
function info() {
  const run = activeRun();
  const field = currentField();
  let prismScreen = { x: 0, y: 0 };
  if (prism && camera) prismScreen = worldToScreen(prism.position.x, prism.position.y, prism.position.z);
  // Screen-space field span (M5): fraction of the viewport width the
  // field's corners cover, so the render check can assert the portrait
  // camera actually fills the width instead of trusting the math.
  let fieldSpanFrac = 0;
  if (camera && field) {
    const corners = [[0, 0], [field.cols - 1, 0], [0, field.rows - 1], [field.cols - 1, field.rows - 1]];
    let minX = Infinity;
    let maxX = -Infinity;
    for (const [cx, cy] of corners) {
      const w = cellToWorld(field, cx, cy);
      const s = worldToScreen(w.x, 0, w.z);
      if (s.x < minX) minX = s.x;
      if (s.x > maxX) maxX = s.x;
    }
    fieldSpanFrac = (maxX - minX) / Math.max(1, window.innerWidth);
  }
  return {
    phase: state.phase,
    mode: state.mode,
    fieldId: state.phase === 'menu' ? 1 : (run ? run.field.id : state.fieldId),
    depth: state.mode === 'endless' ? state.endless.depth : null,
    endlessTotal: state.mode === 'endless' ? state.endless.totalScore : null,
    x: run ? run.x : null,
    y: run ? run.y : null,
    moves: run ? run.moves : 0,
    movesLeft: run ? movesLeft(run) : 0,
    cores: run ? coresCollected(run) : 0,
    total: field.cores.length,
    score: run ? liveScore(run) : 0,
    time: run ? run.time : 0,
    lastDenied: state.lastDenied,
    demoStep: state.demoStep,
    prismScreen,
    fieldSpanFrac,
  };
}

// ------------------------------------------------------------------ main loop
let lastNow = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const rawDt = Math.min(0.1, (now - lastNow) / 1000);
  lastNow = now;
  // FPS tracking + guard.
  fpsFrames += 1;
  fpsTime += rawDt;
  if (fpsTime >= 0.5) {
    fpsValue = Math.round(fpsFrames / fpsTime);
    fpsFrames = 0; fpsTime = 0;
    if (fpsValue < 28) { lowFpsStreak += 1; if (lowFpsStreak >= 3) { triggerFpsGuard(); lowFpsStreak = 0; } }
    else lowFpsStreak = 0;
    updatePerfLine();
  }
  if (state.hitStopUntil && now > state.hitStopUntil) {
    state.timeScale = 1;
    state.hitStopUntil = 0;
  }
  const dt = rawDt * state.timeScale;
  // Trauma decays in real time.
  state.trauma = Math.max(0, state.trauma - rawDt * 1.6);
  stopRingT = Math.max(0, stopRingT - rawDt * 2.2);
  state.flashT = Math.max(0, state.flashT - rawDt * 2.5);
  $('hit-flash').style.opacity = state.flashT > 0 ? String(Math.min(0.5, state.flashT)) : '0';

  if (state.phase === 'playing') {
    if (state.readyTimer > 0) state.readyTimer -= rawDt;
    if (!state.anim && state.readyTimer <= 0 && state.inputQueue.length > 0) {
      doSlide(state.inputQueue.shift());
    }
    if (state.run && state.run.phase === 'playing' && state.readyTimer <= 0) {
      state.run.time += dt;
      updateHud();
    }
    autopilotStep(rawDt);
  } else if (state.phase === 'menu') {
    demoStep(rawDt);
  }
  updateAnim(dt);
  updateParticles(dt);
  const run = activeRun();
  syncCoreVisuals(run, now / 1000);
  if (prism && !state.anim && state.phase !== 'paused') {
    prism.rotation.y += rawDt * 1.2;
    prism.position.y = 0.55 + Math.sin(now / 600) * 0.05;
  }
  if (stars) stars.rotation.y += rawDt * 0.01;
  // Camera: fixed framing + trauma shake on the offset only.
  const shakeAmp = state.trauma * state.trauma * ((settings.shake ?? 100) / 100);
  camOffset.set(
    (Math.random() - 0.5) * shakeAmp * 0.6,
    (Math.random() - 0.5) * shakeAmp * 0.4,
    (Math.random() - 0.5) * shakeAmp * 0.6,
  );
  if (camera) {
    camera.position.copy(cameraPos).add(camOffset);
    camera.lookAt(cameraTarget);
  }
  if (renderer && scene && camera) renderer.render(scene, camera);
}

// ------------------------------------------------------------------ wiring
function wire() {
  const press = (id, fn) => {
    const el = $(id);
    el.addEventListener('click', () => { ensureAudio(); playSfx('press'); fn(); });
    el.addEventListener('mouseenter', () => playSfx('tick'));
  };
  press('btn-play', () => startField(state.selectedField || 1));
  press('btn-endless', () => startEndless());
  press('btn-fields', () => pushScreen('fields', 'btn-fields-back'));
  press('btn-fields-back', () => popScreen('btn-play'));
  press('btn-howto', () => pushScreen('howto', 'btn-howto-close'));
  press('btn-howto-close', () => popScreen('btn-play'));
  press('btn-settings', () => pushScreen('settings', 'btn-settings-close'));
  press('btn-settings-close', () => popScreen('btn-play'));
  press('btn-pause', pauseGame);
  press('btn-resume', resumeGame);
  press('btn-restart', () => restartCurrent());
  press('btn-quit', quitToMenu);
  press('btn-next', () => {
    if (state.mode === 'endless') loadEndlessDepth(state.endless.depth + 1);
    else startField(Math.min(FIELDS.length, state.fieldId + 1));
  });
  press('btn-replay', () => restartCurrent());
  press('btn-retry', () => {
    // Endless: a fresh run on the same seed, so the retry is fair.
    if (state.mode === 'endless') startEndless(state.endless.seed);
    else startField(state.fieldId);
  });
  press('btn-menu-complete', quitToMenu);
  press('btn-menu-over', quitToMenu);
  const mute = () => setMuted(!settings.muted);
  press('btn-mute-hud', mute);
  press('btn-mute-menu', mute);
  press('btn-mute-pause', mute);
  press('btn-slide-n', () => queueSlide('N'));
  press('btn-slide-s', () => queueSlide('S'));
  press('btn-slide-w', () => queueSlide('W'));
  press('btn-slide-e', () => queueSlide('E'));

  $('volume-range').addEventListener('input', (e) => {
    settings.volume = Number(e.target.value);
    persistSave(); applySettings();
  });
  const shakeInput = (e) => setShake(Number(e.target.value) / 100);
  $('shake-range').addEventListener('input', shakeInput);
  $('shake-range-pause').addEventListener('input', shakeInput);
  $('music-toggle').addEventListener('change', (e) => setMusic(e.target.checked));
  $('sfx-toggle').addEventListener('change', (e) => { settings.sfx = e.target.checked; persistSave(); applySettings(); });
  $('reduce-flashing').addEventListener('change', (e) => setFlash(!e.target.checked));
  $('text-size-select').addEventListener('change', (e) => setTextSize(e.target.value));
  $('high-contrast-toggle').addEventListener('change', (e) => setContrast(e.target.checked));

  const KEY_DIRS = {
    ArrowUp: 'N', ArrowDown: 'S', ArrowLeft: 'W', ArrowRight: 'E',
    KeyW: 'N', KeyS: 'S', KeyA: 'W', KeyD: 'E',
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (state.phase === 'paused') { resumeGame(); return; }
      if (state.screenStack.length > 1) { popScreen('btn-play'); return; }
      if (state.phase === 'playing') pauseGame();
      return;
    }
    if (e.code === 'KeyP' && (state.phase === 'playing' || state.phase === 'paused')) {
      state.phase === 'playing' ? pauseGame() : resumeGame();
      return;
    }
    if (e.code === 'KeyM') { setMuted(!settings.muted); return; }
    if (e.code === 'KeyR' && (state.phase === 'playing' || state.phase === 'paused' || state.phase === 'complete' || state.phase === 'gameover')) {
      restartCurrent();
      return;
    }
    const dir = KEY_DIRS[e.code];
    if (dir && state.phase === 'playing') {
      e.preventDefault();
      ensureAudio();
      queueSlide(dir);
    }
  });
  // Swipe to slide.
  let touchStart = null;
  window.addEventListener('pointerdown', (e) => { touchStart = { x: e.clientX, y: e.clientY }; });
  window.addEventListener('pointerup', (e) => {
    if (!touchStart || state.phase !== 'playing') { touchStart = null; return; }
    const dx = e.clientX - touchStart.x;
    const dy = e.clientY - touchStart.y;
    touchStart = null;
    if (Math.hypot(dx, dy) < 24) return;
    queueSlide(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N'));
  });
  window.addEventListener('pointerdown', ensureAudio, { once: true });
}

// ------------------------------------------------------------------ boot
initThree();
applySettings();
renderFieldCards();
updateMenuLines();
wire();
if (urlEndless) {
  startEndless(urlSeed > 0 ? urlSeed : undefined);
} else if (urlField >= 1 && urlField <= FIELDS.length) {
  state.selectedField = urlField;
  startField(urlField);
} else {
  state.phase = 'menu';
  resetScreens('menu');
  startDemo();
  $('btn-play').focus();
}
requestAnimationFrame(loop);

// Test hooks (public input/state surface for the bot + render checks).
window.__glide = {
  version: VERSION,
  fields: FIELDS,
  state,
  save,
  info,
  feel: feelInfo,
  audio: audioInfo,
  fps: fpsInfo,
  slide: (dir) => queueSlide(dir),
  startField,
  startEndless,
  endlessInfo: () => ({
    mode: state.mode,
    seed: state.endless.seed,
    depth: state.endless.depth,
    totalScore: state.endless.totalScore,
    cleared: state.endless.cleared,
    bestDepth: save.endless.bestDepth,
    bestScore: save.endless.bestScore,
  }),
  pause: pauseGame,
  resume: resumeGame,
  quitToMenu,
  autopilot: (on) => { state.autopilot = !!on; },
  setFlash,
  setMusic,
  setShake,
  setTextSize,
  setContrast,
  triggerFpsGuard,
  get dprCap() { return dprCap; },
};
