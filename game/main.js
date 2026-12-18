// ============================================================================
// TIBERIUM WATCH V2 — Main Application Bootstrap & Fixed-Timestep Loop
// ============================================================================
import { SIM_DT } from './core/constants.js';
import { EventBus } from './core/events.js';
import { createWorldState } from './core/state.js';
import { setLang } from './core/i18n.js';
import { Simulation } from './sim/simulation.js';
import { SceneRenderer } from './render/scene.js';
import { TerrainRenderer } from './render/terrain.js';
import { PropsRenderer } from './render/props.js';
import { ModelManager } from './models/glb-loader.js';
import { VFXSystem } from './models/vfx.js';
import { HUDController } from './ui/hud.js';
import { InputController } from './ui/input.js';
import { AudioEngine } from './audio/audio.js';

function parseParams() {
  const sp = new URLSearchParams(window.location.search);
  const hash = window.location.hash.replace(/^#/, '');
  if (hash) {
    for (const pair of hash.split('&')) {
      const [k, v] = pair.split('=');
      if (k && !sp.has(k)) sp.set(k, decodeURIComponent(v || '1'));
    }
  }
  return sp;
}

function boot() {
  const params = parseParams();
  const canvas = document.getElementById('gl');
  const uiRoot = document.getElementById('ui-root');
  const loader = document.getElementById('boot-loader');

  if (params.get('lang') === 'ar') setLang('ar');

  const initialFaction = params.get('faction') === 'nod' ? 'nod' : 'gdi';
  const initialMap = params.get('map') || 'dustbowl';
  const initialDiff = params.get('diff') || 'normal';
  const initialPreset = params.get('preset') === 'epic' ? 'epic' : 'classic';
  const initialFog = params.get('fog') !== '0';
  const directPlay = params.get('play') === '1' || params.has('preset');

  const bus = new EventBus();
  const state = createWorldState({
    mapId: initialMap,
    playerFaction: initialFaction,
    enemyFaction: initialFaction === 'gdi' ? 'nod' : 'gdi',
    difficulty: initialDiff,
    seed: Number(params.get('seed')) || 1337,
    fogEnabled: initialFog,
    preset: initialPreset,
  });

  // Core subsystems
  const sim = new Simulation(state, bus);
  const scene = new SceneRenderer(canvas, bus);
  const terrain = new TerrainRenderer(scene, bus);
  const props = new PropsRenderer(scene, bus);
  const models = new ModelManager(scene, bus);
  const vfx = new VFXSystem(scene, bus);
  const audio = new AudioEngine(bus, scene);

  models.setVisibilityFn((entity) => sim.isEntityVisibleToPlayer(entity));

  let hud = null;
  let input = null;

  function buildWorldVisuals(isTitleBackdrop = false) {
    scene.applyMapLighting(state.map.spec);
    terrain.buildForMap(state.map);
    models.clearEntities();
    props.buildForMap(state);

    // Focus camera on player base (or center clash for title backdrop)
    const start = state.map.spec.starts[state.playerTeam] || state.map.spec.starts[0];
    if (isTitleBackdrop) {
      scene.camState.tdist = 74;
      scene.camState.dist = 74;
      scene.focusOn(0, 0, true);
    } else if (start) {
      scene.camState.tdist = 56;
      scene.camState.dist = 56;
      scene.focusOn(start.x, start.z, true);
    }

    // Stream active faction GLBs with priority
    const activeFactions = [
      state.teams[0]?.faction || 'gdi',
      state.teams[1]?.faction || 'nod',
    ];
    models.loadManifest(activeFactions);
    audio.setFaction(state.teams[state.playerTeam]?.faction || 'gdi');
  }

  function startMatch(opts = {}) {
    audio.unlock();
    const playerFaction = opts.playerFaction || state.teams[0]?.faction || 'gdi';
    const enemyFaction = opts.enemyFaction || (playerFaction === 'gdi' ? 'nod' : 'gdi');
    const controlScheme = opts.controlScheme || state.controlScheme || 'modern';
    state.controlScheme = controlScheme;

    sim.initMatch({
      mapId: opts.mapId || state.mapId || 'dustbowl',
      playerFaction,
      enemyFaction,
      difficulty: opts.difficulty || state.teams[1]?.difficulty || 'normal',
      preset: opts.preset || 'classic',
      seed: opts.seed || Math.floor(Date.now() % 100000),
      fogEnabled: opts.fogEnabled ?? state.fogEnabled,
    });
    state.phase = 'play';
    buildWorldVisuals(false);
    // Warm one visual sync immediately so frame 1 is populated
    models.update(0.016, state, 1, (e) => sim.isEntityVisibleToPlayer(e));
    if (hud) hud.update(0.2);
  }

  function returnToTitle() {
    sim.initMatch({
      mapId: state.mapId || 'dustbowl',
      playerFaction: state.teams[0]?.faction || 'gdi',
      enemyFaction: state.teams[1]?.faction || 'nod',
      difficulty: 'normal',
      preset: 'epic',
      seed: 1337,
      fogEnabled: false,
    });
    state.phase = 'title';
    buildWorldVisuals(true);
    if (hud) hud.update(0.2);
  }

  hud = new HUDController(uiRoot, state, sim, scene, models, bus, {
    onStartMatch: (opts) => startMatch(opts),
    onToggleAudio: (muted) => {
      audio.unlock();
      audio.setMuted(muted);
      return audio.isMuted();
    },
    onSetVolumes: (vols) => {
      audio.unlock();
      return audio.setVolumes(vols);
    },
    getVolumes: () => audio.getVolumes(),
    onSetEvaSpeech: (enabled) => {
      audio.unlock();
      return audio.setEvaSpeech(enabled);
    },
    getEvaSpeech: () => audio.getEvaSpeech(),
    onSetQuality: (level) => scene.setQuality(level),
    getQuality: () => scene.getQuality(),
    onUpdateSettings: (opts) => (input ? input.applySettings(opts) : opts),
    getSettings: () => (input ? input.getSettings() : { edgeScroll: true, panSpeed: 1.0 }),
    onReturnTitle: () => returnToTitle(),
  });

  input = new InputController(canvas, state, sim, scene, hud, bus);

  // Unlock audio cleanly on any first user interaction
  const unlockOnce = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });

  // Resize handling
  window.addEventListener('resize', () => scene.resize());
  scene.resize();

  // Initialize either live skirmish or title backdrop
  if (directPlay) {
    startMatch({
      mapId: initialMap,
      playerFaction: initialFaction,
      difficulty: initialDiff,
      preset: initialPreset,
      fogEnabled: initialFog,
      seed: Number(params.get('seed')) || 1337,
    });
  } else {
    sim.initMatch({
      mapId: initialMap,
      playerFaction: initialFaction,
      enemyFaction: initialFaction === 'gdi' ? 'nod' : 'gdi',
      difficulty: initialDiff,
      preset: 'epic',
      seed: 1337,
      fogEnabled: false,
    });
    state.phase = 'title';
    state.alerts.length = 0;
    buildWorldVisuals(true);
    if (hud) hud.update(0.2);
  }

  // Optional fast-forward parameter for automated testing (?ff=5)
  const ffSec = Number(params.get('ff')) || 0;
  if (ffSec > 0) {
    const ticks = Math.min(2000, Math.round(ffSec / SIM_DT));
    for (let i = 0; i < ticks; i++) sim.step(SIM_DT);
  }

  // Main fixed-timestep simulation + smooth interpolated render loop
  let lastTime = performance.now();
  let accumulator = 0;
  let frameCount = 0;
  let fpsAccum = 0;
  let fps = 60;

  function loop(now) {
    requestAnimationFrame(loop);
    const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    // Slow scenic camera orbit on title screen
    if (state.phase === 'title') {
      scene.camState.tyaw += rawDt * 0.08;
    }

    // Fixed-step 20 Hz simulation (cap subSteps to 2 on iPad/mobile to avoid catch-up spirals)
    if (!state.paused && (state.phase === 'play' || state.phase === 'title')) {
      const simSpeed = state.phase === 'title' ? 1 : (state.speed || 1);
      const maxSubSteps = scene.isMobile ? 2 : 4;
      accumulator += rawDt * simSpeed;
      let subSteps = 0;
      while (accumulator >= SIM_DT && subSteps < maxSubSteps) {
        sim.step(SIM_DT);
        accumulator -= SIM_DT;
        subSteps++;
      }
      if (subSteps >= maxSubSteps) accumulator = 0;
    }

    const interpAlpha = state.paused ? 1 : Math.min(1, Math.max(0, accumulator / SIM_DT));

    // Update camera, input, visuals, VFX, HUD, audio
    input.update(rawDt);
    scene.update(rawDt);
    const overlayState = input.getOverlayState();
    terrain.update(rawDt, state, overlayState);
    props.update(rawDt, state);
    models.update(rawDt, state, interpAlpha, (e) => sim.isEntityVisibleToPlayer(e));
    vfx.update(rawDt, state);
    hud.update(rawDt);
    audio.update(rawDt);
    scene.render();

    // Lightweight FPS tracking
    fpsAccum += rawDt;
    frameCount++;
    if (fpsAccum >= 1.0) {
      fps = Math.round(frameCount / fpsAccum);
      fpsAccum = 0;
      frameCount = 0;
    }
  }

  // Expose QA & developer inspection handle
  window.__tw2 = {
    state,
    bus,
    sim,
    scene,
    terrain,
    props,
    models,
    vfx,
    hud,
    input,
    audio,
    startMatch,
    returnToTitle,
    getFPS: () => fps,
  };

  // Hide boot loader smoothly
  if (loader) {
    loader.classList.add('done');
    setTimeout(() => loader.remove(), 400);
  }

  requestAnimationFrame(loop);
}

try {
  boot();
} catch (err) {
  console.error('[TiberiumWatch V2] Boot failed:', err);
  const errBox = document.getElementById('boot-error');
  if (errBox) {
    errBox.style.display = 'block';
    errBox.textContent = 'Boot Error: ' + (err && err.stack ? err.stack : String(err));
  }
}
