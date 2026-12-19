// ============================================================================
// TIBERIUM WATCH V2 — Studio-Grade Procedural Web Audio Engine & Tactical Comms
// Zero External Assets · Analog-Modeled DSP · Foley Weapons · C&C 3 Soundtrack
// ============================================================================
import { clamp, lerp, damp } from '../core/math.js';

const IS_TOUCH_DEVICE =
  typeof window !== 'undefined' &&
  ((navigator.maxTouchPoints > 1) ||
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    /iPad|iPhone|iPod|Android/i.test(navigator.userAgent || ''));

// ============================================================================
// MUSICAL SCALES & DYNAMIC LAYERED C&C 3 SOUNDTRACK PATTERNS
// GDI: Heroic D-minor industrial-rock / orchestral tactical pulse (D1=36.71Hz)
// Nod: Dark brooding C#-Phrygian electronic industrial (C#1=34.65Hz)
// ============================================================================
const SOUNDTRACKS = {
  gdi: {
    bpmCalm: 116,
    bpmCombat: 128,
    droneRoot: 36.71,      // D1
    droneFifth: 55.0,      // A1
    dronePadChord: [146.83, 174.61, 220.0, 261.63], // Dm7 warm orchestral pad
    sonarFreqs: [587.33, 880.0, 659.25, 1174.66],   // D5, A5, E5, D6
    // 16-step dark recon pulse (D minor atmospheric arpeggio)
    arp: [
      146.83, 0, 220.0, 174.61, 146.83, 0, 164.81, 0,
      146.83, 0, 220.0, 233.08, 220.0, 0, 174.61, 164.81,
    ],
    // 16-step palm-muted driving industrial-rock bassline (D2 root)
    bass: [
      73.42, 73.42, 0, 73.42, 87.31, 73.42, 98.0, 87.31,
      73.42, 73.42, 65.41, 73.42, 55.0, 55.0, 65.41, 73.42,
    ],
    // 32-step heroic orchestral-brass lead stabs (2 bars)
    lead: [
      293.66, 0, 0, 293.66, 0, 0, 349.23, 0,
      329.63, 0, 293.66, 0, 220.0, 0, 261.63, 0,
      293.66, 0, 0, 349.23, 0, 0, 392.0, 0,
      349.23, 0, 329.63, 0, 293.66, 0, 0, 0,
    ],
    // Punchy industrial rock drum patterns (16 steps)
    kick:  [1, 0, 0, 0.72, 0, 0, 0.88, 0, 1, 0, 0.78, 0, 0, 0, 0.82, 0.45],
    snare: [0, 0, 0, 0, 1, 0, 0, 0.28, 0, 0, 0, 0, 1, 0, 0, 0.32],
    hat:   [0.5, 0.82, 0.42, 0.88, 0.55, 0.82, 0.42, 0.92, 0.5, 0.82, 0.42, 0.88, 0.55, 0.82, 0.48, 0.96],
    clang: [0.9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.55, 0],
  },
  nod: {
    bpmCalm: 120,
    bpmCombat: 134,
    droneRoot: 34.65,      // C#1
    droneFifth: 51.91,     // G#1
    dronePadChord: [138.59, 146.83, 207.65, 246.94], // C# Phrygian ominous dark pad
    sonarFreqs: [622.25, 830.61, 554.37, 880.0],     // D#5, G#5, C#5, A5
    // 16-step brooding C#-Phrygian electronic recon pulse
    arp: [
      138.59, 0, 146.83, 138.59, 0, 103.83, 138.59, 0,
      164.81, 146.83, 138.59, 0, 123.47, 138.59, 146.83, 0,
    ],
    // 16-step dark grinding Phrygian palm-muted industrial bassline
    bass: [
      69.3, 69.3, 73.42, 69.3, 69.3, 0, 82.41, 73.42,
      69.3, 73.42, 69.3, 61.74, 55.0, 61.74, 69.3, 73.42,
    ],
    // 32-step ominous dark industrial synth-brass lead (C# Phrygian)
    lead: [
      277.18, 0, 293.66, 0, 277.18, 0, 0, 207.65,
      220.0, 0, 207.65, 0, 277.18, 0, 293.66, 0,
      329.63, 0, 293.66, 0, 277.18, 0, 246.94, 0,
      293.66, 0, 277.18, 0, 207.65, 0, 0, 0,
    ],
    // Driving dark double-kick electronic industrial drums
    kick:  [1, 0, 0.74, 0, 0, 0.68, 1, 0, 1, 0.64, 0, 0.78, 0, 0, 0.88, 0.66],
    snare: [0, 0, 0, 0, 1, 0, 0, 0.24, 0, 0, 0, 0, 1, 0, 0.38, 0],
    hat:   [0.58, 0.88, 0.5, 0.92, 0.58, 0.88, 0.5, 0.92, 0.58, 0.88, 0.5, 0.92, 0.58, 0.88, 0.62, 0.98],
    clang: [0.95, 0, 0, 0, 0, 0, 0.65, 0, 0, 0, 0, 0, 0.52, 0, 0, 0],
  },
};

// Minimum interval (seconds) between consecutive plays of the same SFX to avoid mud/spam
const SFX_MIN_GAP = {
  gun: 0.095,
  sniper: 0.14,
  grenade: 0.09,
  flame: 0.12,
  rocket: 0.085,
  cannon: 0.085,
  railgun: 0.085,
  laser: 0.085,
  obeliskCharge: 0.28,
  obelisk: 0.18,
  sonic: 0.16,
  artillery: 0.10,
  bomb: 0.09,
  aa: 0.07,
  epic: 0.18,
  c4: 0.18,
  explosionSmall: 0.10,
  explosionBig: 0.13,
  tibExplosion: 0.11,
  ionCharge: 0.5,
  ionBlast: 0.5,
  nukeLaunch: 0.5,
  nukeBlast: 0.5,
  deploy: 0.09,
  sell: 0.09,
  repair: 0.13,
  promote: 0.25,
  capture: 0.25,
  click: 0.032,
  cancel: 0.055,
  alert: 0.28,
  ready: 0.22,
  evaOnline: 0.4,
  evaAlert: 0.35,
  evaSuperReady: 0.5,
  evaSuperLaunch: 0.5,
  coin: 0.08,
  cloak: 0.2,
  jumpjet: 0.15,
  scan: 0.28,
  victory: 0.6,
  defeat: 0.6,
};

// Sounds that remain clearly audible across the entire 180x180 battlefield
const GLOBAL_FLOOR_SFX = {
  ionCharge: 0.70,
  ionBlast: 0.78,
  nukeLaunch: 0.70,
  nukeBlast: 0.78,
  tibExplosion: 0.36,
  explosionBig: 0.26,
  epic: 0.32,
  obelisk: 0.24,
  artillery: 0.24,
};

// Complete alias table including every simulation.js EVA & combat sound key
const SFX_ALIASES = {
  rifle: 'gun',
  boomSmall: 'explosionSmall',
  boom: 'explosionBig',
  boomBig: 'explosionBig',
  explosion_big: 'explosionBig',
  eva: 'ready',
  eva_online: 'evaOnline',
  eva_build_done: 'ready',
  eva_unit_ready: 'ready',
  eva_captured: 'capture',
  upgrade: 'capture',
  upgrade_complete: 'promote',
  eva_silos: 'evaAlert',
  eva_alert: 'evaAlert',
  eva_base_attack: 'alert',
  eva_harv_attack: 'alert',
  super: 'ionCharge',
  super_ready: 'evaSuperReady',
  super_launch: 'evaSuperLaunch',
};

// ============================================================================
// WARM ANALOG TUBE / TAPE SATURATION CURVES (Zero Harsh Digital Clipping!)
// ============================================================================
function makeWarmTapeCurve(drive = 1.8, asym = 0.04) {
  const samples = 1024;
  const curve = new Float32Array(samples);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    // Soft hyperbolic-tangent saturation with tiny asymmetric even-harmonic tube warmth
    const biased = x + asym * x * x;
    curve[i] = clamp(Math.tanh(biased * drive) / norm, -1, 1);
  }
  return curve;
}

function nowSec() {
  if (typeof performance !== 'undefined' && performance.now) {
    return performance.now() * 0.001;
  }
  return Date.now() * 0.001;
}

// ============================================================================
// PERSISTED AUDIO SETTINGS (tw2_audio_v1)
// ============================================================================
const AUDIO_STORAGE_KEY = 'tw2_audio_v2';
const DEFAULT_VOLUMES = { music: 0.72, sfx: 0.85, voice: 0.88 };
const DEFAULT_EVA_SPEECH = true;
const BARK_COOLDOWN_SEC = 0.24; // Crisp responsive tactical radio feedback without spam

let _activeAudioEngine = null;

function loadStoredAudioState() {
  const out = { ...DEFAULT_VOLUMES, evaSpeech: DEFAULT_EVA_SPEECH };
  if (typeof localStorage === 'undefined') return out;
  try {
    const raw = localStorage.getItem(AUDIO_STORAGE_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (Number.isFinite(Number(parsed.music))) out.music = clamp(Number(parsed.music), 0, 1);
      if (Number.isFinite(Number(parsed.sfx))) out.sfx = clamp(Number(parsed.sfx), 0, 1);
      if (Number.isFinite(Number(parsed.voice))) out.voice = clamp(Number(parsed.voice), 0, 1);
      if (typeof parsed.evaSpeech === 'boolean') out.evaSpeech = parsed.evaSpeech;
    }
  } catch (_err) {}
  return out;
}

function saveStoredAudioState(state) {
  if (typeof localStorage === 'undefined') return;
  try {
    const existing = loadStoredAudioState();
    localStorage.setItem(AUDIO_STORAGE_KEY, JSON.stringify({
      music: clamp(Number(state.music ?? existing.music), 0, 1),
      sfx: clamp(Number(state.sfx ?? existing.sfx), 0, 1),
      voice: clamp(Number(state.voice ?? existing.voice), 0, 1),
      evaSpeech: typeof state.evaSpeech === 'boolean' ? state.evaSpeech : existing.evaSpeech,
    }));
  } catch (_err) {}
}

export function setVolumes(opts = {}) {
  if (_activeAudioEngine) {
    return _activeAudioEngine.setVolumes(opts);
  }
  const cur = loadStoredAudioState();
  if (opts.music !== undefined && Number.isFinite(Number(opts.music))) cur.music = clamp(Number(opts.music), 0, 1);
  if (opts.sfx !== undefined && Number.isFinite(Number(opts.sfx))) cur.sfx = clamp(Number(opts.sfx), 0, 1);
  if (opts.voice !== undefined && Number.isFinite(Number(opts.voice))) cur.voice = clamp(Number(opts.voice), 0, 1);
  saveStoredAudioState(cur);
  return { music: cur.music, sfx: cur.sfx, voice: cur.voice };
}

export function getVolumes() {
  if (_activeAudioEngine) {
    return _activeAudioEngine.getVolumes();
  }
  const cur = loadStoredAudioState();
  return { music: cur.music, sfx: cur.sfx, voice: cur.voice };
}

export function setEvaSpeech(enabled) {
  if (_activeAudioEngine) {
    return _activeAudioEngine.setEvaSpeech(enabled);
  }
  const next = !!enabled;
  saveStoredAudioState({ evaSpeech: next });
  return next;
}

export function getEvaSpeech() {
  if (_activeAudioEngine) {
    return _activeAudioEngine.getEvaSpeech();
  }
  return loadStoredAudioState().evaSpeech;
}

// Classify any unitType string into its foley archetype for playBark()
function classifyUnitArchetype(unitType) {
  const ut = String(unitType || '').toLowerCase();
  if (/jugg|avatar|redeemer/.test(ut)) return 'walker';
  if (/orca|firehawk|venom|vertigo/.test(ut)) {
    return /vertigo/.test(ut) ? 'stealthAir' : 'aircraft';
  }
  if (/harv|surveyor|emissary/.test(ut)) return 'harvester';
  if (/stealth|shadow|sniper/.test(ut)) return 'stealth';
  if (/predator|mammoth|scorpion|flame|marv|mcv|apc|pitbull|bike/.test(ut)) {
    return /mammoth|marv|mcv/.test(ut) ? 'superHeavyArmor' : /pitbull|bike/.test(ut) ? 'lightVehicle' : 'heavyArmor';
  }
  if (/rifle|missile|rocket|grenadier|zone|commando|militant|blackhand|eng/.test(ut)) {
    return /commando/.test(ut) && /nod/.test(ut) ? 'stealth' : 'infantry';
  }
  return 'infantry';
}

// ============================================================================
// AUDIO ENGINE CLASS
// ============================================================================
export class AudioEngine {
  constructor(bus, sceneRenderer) {
    this.bus = bus || null;
    this.sceneRenderer = sceneRenderer || null;

    this.ready = false;
    this.muted = false;
    this.paused = false;
    this.voiceEnabled = true;
    this.faction = 'gdi';

    // Persisted 3-channel mixer levels + opt-in EVA browser speech (default OFF)
    const stored = loadStoredAudioState();
    this.volumes = {
      music: stored.music,
      sfx: stored.sfx,
      voice: stored.voice,
    };
    this.evaSpeech = stored.evaSpeech;

    // Web Audio nodes
    this.ctx = null;
    this.masterGlue = null;
    this.masterLowShelf = null;
    this.masterHighShelf = null;
    this.masterComp = null;
    this.masterGain = null;
    this.muteGain = null;

    this.musicGain = null;
    this.sfxGain = null;
    this.voiceGain = null;

    this.sfxBus = null;
    this.musicBus = null;
    this.reconBus = null;
    this.combatBus = null;
    this.voiceBus = null;

    this.reverbNode = null;
    this.reverbGain = null;
    this.musicReverbNode = null;
    this.musicReverbGain = null;
    this.voiceReverbNode = null;
    this.voiceReverbGain = null;

    // Reusable noise buffers & warm analog saturation curves
    this.bufWhite = null;
    this.bufPink = null;
    this.bufBrown = null;
    this.curveGlue = makeWarmTapeCurve(1.35, 0.02);
    this.curveTape = makeWarmTapeCurve(2.2, 0.05);
    this.curveTube = makeWarmTapeCurve(3.4, 0.07);
    this.curveDrive = makeWarmTapeCurve(5.0, 0.06);

    // Persistent recon warm analog pad/drone nodes
    this._drone = null;

    // Soundtrack dynamics state
    this.combatHeat = 0;       // Instantaneous combat excitement (0..1)
    this.combatIntensity = 0;  // Smoothed combat crossfade level (0..1)
    this.quietTimer = 12;      // Seconds elapsed since last combat stimulus
    this._stepTimer = 0;
    this._stepIndex = 0;
    this._barIndex = 0;

    // Polyphony & throttling trackers
    this._lastSfxAt = Object.create(null);
    this._activeVoices = 0;
    this._maxVoices = IS_TOUCH_DEVICE ? 8 : 16;

    // Strategic EVA / CABAL voice & tactical unit bark state
    this._voicesLoaded = false;
    this._evaVoiceGdi = null;
    this._evaVoiceNod = null;
    this._lastSpeakKey = Object.create(null);
    this._lastSpeakAny = -10;
    this._lastBarkAt = -10;
    this._barkSeq = 0;

    // Cleanup handles
    this._unsubs = [];
    this._gestureBound = false;
    this._onGesture = () => this.unlock();

    _activeAudioEngine = this;
    this._bindGestureUnlock();
    this._initSpeechVoices();
    this._wireBusEvents();
  }

  // --------------------------------------------------------------------------
  // Gesture Unlock & AudioContext Lifecycle
  // --------------------------------------------------------------------------
  _bindGestureUnlock() {
    if (typeof window === 'undefined' || this._gestureBound) return;
    this._gestureBound = true;
    window.addEventListener('pointerdown', this._onGesture, { passive: true });
    window.addEventListener('keydown', this._onGesture, { passive: true });
    window.addEventListener('touchstart', this._onGesture, { passive: true });
    window.addEventListener('touchend', this._onGesture, { passive: true });
  }

  _unbindGestureUnlock() {
    if (typeof window === 'undefined' || !this._gestureBound) return;
    this._gestureBound = false;
    window.removeEventListener('pointerdown', this._onGesture);
    window.removeEventListener('keydown', this._onGesture);
    window.removeEventListener('touchstart', this._onGesture);
    window.removeEventListener('touchend', this._onGesture);
  }

  _primeWebKitAudio(ctx) {
    try {
      const silent = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch (_err) {}
  }

  unlock() {
    this._pickVoices();
    if (typeof window === 'undefined') return false;

    if (this.ctx) {
      if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
        this._primeWebKitAudio(this.ctx);
        this.ctx.resume().then(() => {
          if (this.ctx && this.ctx.state === 'running') {
            this._unbindGestureUnlock();
          }
        }).catch(() => {});
      } else if (this.ctx.state === 'running') {
        this._unbindGestureUnlock();
      }
      return true;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      ctx.onstatechange = () => {
        if (!this.ctx) return;
        if (this.ctx.state === 'running') {
          this._unbindGestureUnlock();
        } else if ((this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') && !this.paused) {
          this._bindGestureUnlock();
        }
      };

      // Studio Mastering Chain: Warm Analog Glue -> Subtle Tilt EQ -> Bus Compressor -> Output
      const masterGlue = ctx.createWaveShaper();
      masterGlue.curve = this.curveGlue;
      masterGlue.oversample = IS_TOUCH_DEVICE ? 'none' : '2x';

      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 90;
      lowShelf.gain.value = 2.0;

      const highShelf = ctx.createBiquadFilter();
      highShelf.type = 'highshelf';
      highShelf.frequency.value = 10500;
      highShelf.gain.value = -2.4; // Smooths digital top-end harshness

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -13;
      comp.knee.value = 18;
      comp.ratio.value = 5.0;
      comp.attack.value = 0.005;
      comp.release.value = 0.16;

      const masterGain = ctx.createGain();
      masterGain.gain.value = 0.88;

      const muteGain = ctx.createGain();
      muteGain.gain.value = this.muted ? 0 : 1;

      masterGlue.connect(lowShelf);
      lowShelf.connect(highShelf);
      highShelf.connect(comp);
      comp.connect(masterGain);
      masterGain.connect(muteGain);
      muteGain.connect(ctx.destination);

      this.masterGlue = masterGlue;
      this.masterLowShelf = lowShelf;
      this.masterHighShelf = highShelf;
      this.masterComp = comp;
      this.masterGain = masterGain;
      this.muteGain = muteGain;

      // 3 Independent Master Mixer Channels feeding mastering chain:
      // 1) Music Channel
      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = this.volumes.music;
      this.musicGain.connect(masterGlue);

      // 2) Combat / World SFX Channel
      this.sfxGain = ctx.createGain();
      this.sfxGain.gain.value = this.volumes.sfx;
      this.sfxGain.connect(masterGlue);

      // 3) EVA / CABAL Stingers & Unit Tactical Radio Channel
      this.voiceGain = ctx.createGain();
      this.voiceGain.gain.value = this.volumes.voice;
      this.voiceGain.connect(masterGlue);

      // SFX Bus -> sfxGain
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.92;
      this.sfxBus.connect(this.sfxGain);

      // Voice Bus -> voiceGain
      this.voiceBus = ctx.createGain();
      this.voiceBus.gain.value = 0.94;
      this.voiceBus.connect(this.voiceGain);

      // Music Bus with Recon/Ambient and Combat sub-layers -> musicGain
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = 0.36;
      this.musicBus.connect(this.musicGain);

      this.reconBus = ctx.createGain();
      this.reconBus.gain.value = 0.92;
      this.reconBus.connect(this.musicBus);

      this.combatBus = ctx.createGain();
      this.combatBus.gain.value = 0.0001;
      this.combatBus.connect(this.musicBus);

      // Low-CPU Shared Spatial Ambience Bus:
      // - iPadOS / Touch WebKit: ZERO ConvolverNodes! Single stereo slapback DelayNode
      //   (75ms delay, 1800Hz lowpass, 0.18 feedback) — 50x lighter on WebKit's audio thread.
      // - Desktop: Single shared short ConvolverNode (0.95s stereo IR) instead of 3 Convolvers.
      const sr = ctx.sampleRate;
      let sharedReverbIn = null;
      if (IS_TOUCH_DEVICE) {
        const slapHp = this._createFilter(null, 'highpass', 38, 0.7);
        const slapDelay = ctx.createDelay(0.25);
        slapDelay.delayTime.value = 0.072;
        const slapLp = this._createFilter(null, 'lowpass', 1800, 0.7);
        const slapFeedback = ctx.createGain();
        slapFeedback.gain.value = 0.14;
        const slapOut = ctx.createGain();
        slapOut.gain.value = 0.85;

        slapHp.connect(slapDelay);
        slapDelay.connect(slapLp);
        slapLp.connect(slapFeedback);
        slapFeedback.connect(slapHp);
        slapLp.connect(slapOut);
        slapOut.connect(masterGlue);

        sharedReverbIn = slapHp;
      } else {
        const sharedIR = this._buildReverbImpulse(sr, 0.95, 0.30, 0.24, true);
        const sharedConv = ctx.createConvolver();
        sharedConv.buffer = sharedIR;
        const sharedRevHp = this._createFilter(null, 'highpass', 160, 0.7);
        sharedConv.connect(sharedRevHp);
        sharedRevHp.connect(masterGlue);

        sharedReverbIn = sharedConv;
      }

      // Pre-allocated 7-bucket StereoPanner banks (ZERO per-shot StereoPannerNode allocations or leaks!)
      this._pannerBanks = new Map();
      const buildBank = (bus) => {
        if (!ctx.createStereoPanner) return null;
        const pans = [-0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9];
        const arr = pans.map((pv) => {
          const p = ctx.createStereoPanner();
          p.pan.value = pv;
          p.connect(bus);
          return p;
        });
        this._pannerBanks.set(bus, arr);
        return arr;
      };
      buildBank(this.sfxBus);
      buildBank(this.voiceBus);

      // Per-channel volume-tracked send trims feeding the single shared spatial bus
      this.reverbGain = ctx.createGain();
      this.reverbGain.gain.value = this.volumes.sfx * 0.26;
      this.reverbGain.connect(sharedReverbIn);
      this.reverbNode = this.reverbGain;

      this.musicReverbGain = ctx.createGain();
      this.musicReverbGain.gain.value = this.volumes.music * 0.22;
      this.musicReverbGain.connect(sharedReverbIn);
      this.musicReverbNode = this.musicReverbGain;

      this.voiceReverbGain = ctx.createGain();
      this.voiceReverbGain.gain.value = this.volumes.voice * 0.18;
      this.voiceReverbGain.connect(sharedReverbIn);
      this.voiceReverbNode = this.voiceReverbGain;

      // Generate Studio Noise Buffers (White, 7-pole Pink, Smooth Brown)
      this._buildNoiseBuffers(sr);

      // Start continuous warm analog Recon pad/drone
      this._startReconDrone();

      // Suspend/resume cleanly when tab/iPad app is backgrounded so audio never sticks or jitters
      if (typeof document !== 'undefined' && !this._visBound) {
        this._visBound = true;
        this._onVisibility = () => {
          if (!this.ctx) return;
          if (document.hidden) {
            this.ctx.suspend().catch(() => {});
          } else if (!this.muted && !this.paused) {
            this.ctx.resume().catch(() => {});
          }
        };
        document.addEventListener('visibilitychange', this._onVisibility);
      }

      this._primeWebKitAudio(ctx);
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        ctx.resume().then(() => {
          if (this.ctx && this.ctx.state === 'running') {
            this._unbindGestureUnlock();
          }
        }).catch(() => {});
      } else if (ctx.state === 'running') {
        this._unbindGestureUnlock();
      }

      this.ready = true;
      return true;
    } catch (_err) {
      return false;
    }
  }

  _buildReverbImpulse(sr, durSec, decaySec, dampAlpha, addCanyonReflections) {
    const len = Math.max(128, Math.floor(sr * durSec));
    const impulse = this.ctx.createBuffer(2, len, sr);
    const earlyTaps = addCanyonReflections
      ? [
          [0.011, 0.42, 0.35],
          [0.023, 0.30, 0.44],
          [0.041, 0.26, 0.22],
          [0.068, 0.20, 0.28],
          [0.112, 0.16, 0.14],
        ]
      : [
          [0.008, 0.38, 0.32],
          [0.017, 0.26, 0.36],
          [0.029, 0.20, 0.18],
        ];

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp1 = 0;
      let lp2 = 0;
      const alpha = ch === 0 ? dampAlpha : dampAlpha * 0.88;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        // Two-stage lowpass damping for lush dark room/canyon absorption
        lp1 += (white - lp1) * alpha;
        lp2 += (lp1 - lp2) * (alpha * 0.85);
        const env = Math.exp(-i / (sr * decaySec)) * (1 - i / len);
        data[i] = lp2 * env * 1.15;
      }
      // Inject discrete stereo early reflections for realistic spatial depth
      for (let k = 0; k < earlyTaps.length; k++) {
        const [timeSec, gL, gR] = earlyTaps[k];
        const idx = Math.floor(timeSec * sr);
        if (idx > 0 && idx < len - 1) {
          const amp = (ch === 0 ? gL : gR) * (k % 2 === 0 ? 1 : -1);
          data[idx] += amp * 0.45;
          data[idx + 1] += amp * 0.22;
        }
      }
    }
    return impulse;
  }

  _buildNoiseBuffers(sr) {
    const len = sr * 3;
    this.bufWhite = this.ctx.createBuffer(1, len, sr);
    this.bufPink = this.ctx.createBuffer(1, len, sr);
    this.bufBrown = this.ctx.createBuffer(1, len, sr);

    const dw = this.bufWhite.getChannelData(0);
    const dp = this.bufPink.getChannelData(0);
    const db = this.bufBrown.getChannelData(0);

    // Paul Kellet accurate 7-pole pink noise + silky brown noise
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let lastBrown = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      dw[i] = w;

      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.16;
      b6 = w * 0.115926;
      dp[i] = clamp(pink, -1, 1);

      lastBrown = (lastBrown + 0.028 * w) / 1.028;
      db[i] = clamp(lastBrown * 3.8, -1, 1);
    }
  }

  _startReconDrone() {
    if (!this.ctx || !this.reconBus || this._drone) return;
    const ctx = this.ctx;
    const tr = SOUNDTRACKS[this.faction] || SOUNDTRACKS.gdi;
    const t = ctx.currentTime;

    // Warm dual-detuned analog sub/drone + velvety fifth
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const oscFifth = ctx.createOscillator();
    const oscSub = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'sawtooth';
    oscFifth.type = 'triangle';
    oscSub.type = 'sine';

    oscA.frequency.setValueAtTime(tr.droneRoot * 2, t);
    oscB.frequency.setValueAtTime(tr.droneRoot * 2 * 1.0055, t);
    oscFifth.frequency.setValueAtTime(tr.droneFifth * 2, t);
    oscSub.frequency.setValueAtTime(tr.droneRoot, t);

    // Warm low-pass filter keeps the drone dark, lush, and completely non-fatiguing
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(195, t);
    filter.Q.value = 1.9;

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.085, t);
    lfoGain.gain.setValueAtTime(72, t);
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const droneGain = ctx.createGain();
    droneGain.gain.setValueAtTime(0.13, t);

    const fifthGain = ctx.createGain();
    fifthGain.gain.setValueAtTime(0.28, t);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.45, t);

    oscA.connect(filter);
    oscB.connect(filter);
    oscFifth.connect(fifthGain);
    fifthGain.connect(filter);
    oscSub.connect(subGain);
    subGain.connect(droneGain);
    filter.connect(droneGain);
    droneGain.connect(this.reconBus);

    if (this.musicReverbNode) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.28;
      droneGain.connect(revSend);
      revSend.connect(this.musicReverbNode);
    }

    oscA.start(t);
    oscB.start(t);
    oscFifth.start(t);
    oscSub.start(t);
    lfo.start(t);

    this._drone = { oscA, oscB, oscFifth, oscSub, filter, lfo, droneGain };
  }

  // --------------------------------------------------------------------------
  // Public Control API
  // --------------------------------------------------------------------------
  setVolumes({ music, sfx, voice } = {}) {
    if (music !== undefined && Number.isFinite(Number(music))) {
      this.volumes.music = clamp(Number(music), 0, 1);
    }
    if (sfx !== undefined && Number.isFinite(Number(sfx))) {
      this.volumes.sfx = clamp(Number(sfx), 0, 1);
    }
    if (voice !== undefined && Number.isFinite(Number(voice))) {
      this.volumes.voice = clamp(Number(voice), 0, 1);
    }

    saveStoredAudioState({ ...this.volumes, evaSpeech: this.evaSpeech });

    if (this.ctx) {
      const t = this.ctx.currentTime;
      if (this.musicGain) this.musicGain.gain.setTargetAtTime(this.volumes.music, t, 0.03);
      if (this.sfxGain) this.sfxGain.gain.setTargetAtTime(this.volumes.sfx, t, 0.03);
      if (this.voiceGain) this.voiceGain.gain.setTargetAtTime(this.volumes.voice, t, 0.03);
      if (this.reverbGain) this.reverbGain.gain.setTargetAtTime(this.volumes.sfx * 0.28, t, 0.03);
      if (this.musicReverbGain) this.musicReverbGain.gain.setTargetAtTime(this.volumes.music * 0.24, t, 0.03);
      if (this.voiceReverbGain) this.voiceReverbGain.gain.setTargetAtTime(this.volumes.voice * 0.20, t, 0.03);
    }

    if (this.volumes.voice <= 0.01 && typeof speechSynthesis !== 'undefined') {
      try {
        speechSynthesis.cancel();
      } catch (_err) {}
    }

    return this.getVolumes();
  }

  getVolumes() {
    return {
      music: this.volumes.music,
      sfx: this.volumes.sfx,
      voice: this.volumes.voice,
    };
  }

  setEvaSpeech(enabled) {
    this.evaSpeech = !!enabled;
    saveStoredAudioState({ ...this.volumes, evaSpeech: this.evaSpeech });
    if (!this.evaSpeech && typeof speechSynthesis !== 'undefined') {
      try {
        speechSynthesis.cancel();
      } catch (_err) {}
    }
    return this.evaSpeech;
  }

  getEvaSpeech() {
    return !!this.evaSpeech;
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.muteGain && this.ctx) {
      this.muteGain.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.035);
    }
    if (this.muted && typeof speechSynthesis !== 'undefined') {
      try {
        speechSynthesis.cancel();
      } catch (_err) {}
    }
  }

  isMuted() {
    return this.muted;
  }

  setPaused(paused) {
    this.paused = !!paused;
    if (!this.ctx) return;
    if (this.paused) {
      this.ctx.suspend().catch(() => {});
    } else if (!this.muted) {
      this.ctx.resume().catch(() => {});
    }
  }

  setFaction(faction) {
    const next = faction === 'nod' ? 'nod' : 'gdi';
    if (this.faction === next) return;
    this.faction = next;
    if (this._drone && this.ctx) {
      const tr = SOUNDTRACKS[this.faction];
      const t = this.ctx.currentTime;
      this._drone.oscA.frequency.setTargetAtTime(tr.droneRoot * 2, t, 0.45);
      this._drone.oscB.frequency.setTargetAtTime(tr.droneRoot * 2 * 1.0055, t, 0.45);
      this._drone.oscFifth.frequency.setTargetAtTime(tr.droneFifth * 2, t, 0.45);
      this._drone.oscSub.frequency.setTargetAtTime(tr.droneRoot, t, 0.45);
      this._drone.filter.Q.setTargetAtTime(next === 'nod' ? 2.8 : 1.9, t, 0.4);
    }
  }

  dispose() {
    this._unbindGestureUnlock();
    if (this._onVisibility && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibility);
      this._onVisibility = null;
    }
    for (let i = 0; i < this._unsubs.length; i++) {
      try {
        this._unsubs[i]();
      } catch (_err) {}
    }
    this._unsubs.length = 0;
    if (this._drone) {
      try {
        this._drone.oscA.stop();
        this._drone.oscB.stop();
        this._drone.oscFifth.stop();
        this._drone.oscSub.stop();
        this._drone.lfo.stop();
      } catch (_err) {}
      this._drone = null;
    }
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch (_err) {}
      this.ctx = null;
    }
    if (_activeAudioEngine === this) {
      _activeAudioEngine = null;
    }
    this.ready = false;
  }

  // --------------------------------------------------------------------------
  // Studio Low-Level Synthesis Primitives (Filtered, Click-Free, Warm)
  // --------------------------------------------------------------------------
  _createGain(dest, val = 0) {
    const g = this.ctx.createGain();
    g.gain.value = val;
    if (dest) g.connect(dest);
    return g;
  }

  _createFilter(dest, type, freq, q = 1) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = clamp(freq, 20, 20000);
    f.Q.value = q;
    if (dest) f.connect(dest);
    return f;
  }

  _createPanner(dest, panVal = 0) {
    if (Math.abs(panVal) < 0.08 || !this._pannerBanks) return dest;
    const bank = this._pannerBanks.get(dest);
    if (!bank) return dest;
    const idx = clamp(Math.round(((clamp(panVal, -0.9, 0.9) + 0.9) / 1.8) * (bank.length - 1)), 0, bank.length - 1);
    return bank[idx];
  }

  _createShaper(dest, curve) {
    const ws = this.ctx.createWaveShaper();
    ws.curve = curve;
    ws.oversample = IS_TOUCH_DEVICE ? 'none' : '2x';
    if (dest) ws.connect(dest);
    return ws;
  }

  _resolveReverbTarget(dest) {
    if (dest === this.reconBus || dest === this.combatBus || dest === this.musicBus) {
      return this.musicReverbNode;
    }
    if (dest === this.voiceBus || dest === this.voiceGain) {
      return this.voiceReverbNode;
    }
    const voiceBank = this._pannerBanks && this._pannerBanks.get(this.voiceBus);
    if (voiceBank && voiceBank.includes(dest)) {
      return this.voiceReverbNode;
    }
    return this.reverbNode;
  }

  _osc({
    type = 'triangle',
    f0 = 220,
    f1 = 220,
    dur = 0.2,
    gain = 0.2,
    dest = this.sfxBus,
    rev = 0,
    attack = 0.008,
    delay = 0,
    detune = 0,
    filterType = null,
    filterF0 = 2200,
    filterF1 = 520,
    filterQ = 1.2,
    dist = null,
    expFreq = true,
  }) {
    if (!this.ctx || !dest) return;
    const t = this.ctx.currentTime + Math.max(0, delay);
    const d = Math.max(0.012, dur);
    const o = this.ctx.createOscillator();
    o.type = type;
    const startF = clamp(f0, 18, 18000);
    const endF = clamp(f1, 18, 18000);
    o.frequency.setValueAtTime(startF, t);
    if (detune) o.detune.setValueAtTime(detune, t);
    if (endF !== startF) {
      if (expFreq) {
        o.frequency.exponentialRampToValueAtTime(endF, t + d);
      } else {
        o.frequency.linearRampToValueAtTime(endF, t + d);
      }
    }

    const g = this.ctx.createGain();
    const peak = Math.max(0.0002, gain);
    const atk = Math.min(Math.max(0.002, attack), d * 0.4);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);

    const tempNodes = [o, g];
    let chain = o;
    // Never allow raw unfiltered sawtooth or square waves — enforce warm studio lowpass floor
    const effectiveFilterType = filterType || (type === 'sawtooth' || type === 'square' ? 'lowpass' : null);
    if (dist) {
      const ws = this._createShaper(null, dist);
      chain.connect(ws);
      chain = ws;
      tempNodes.push(ws);
    }
    if (effectiveFilterType) {
      const flt = this._createFilter(null, effectiveFilterType, filterF0, filterQ);
      flt.frequency.setValueAtTime(clamp(filterF0, 25, 18000), t);
      if (filterF1 !== filterF0) {
        flt.frequency.exponentialRampToValueAtTime(clamp(filterF1, 25, 18000), t + d);
      }
      chain.connect(flt);
      chain = flt;
      tempNodes.push(flt);
    }
    chain.connect(g);
    g.connect(dest);

    if (rev > 0) {
      const revTarget = this._resolveReverbTarget(dest);
      if (revTarget) {
        const rg = this._createGain(revTarget, rev);
        g.connect(rg);
        tempNodes.push(rg);
      }
    }

    this._activeVoices++;
    o.onended = () => {
      this._activeVoices = Math.max(0, this._activeVoices - 1);
      for (let i = 0; i < tempNodes.length; i++) {
        try { tempNodes[i].disconnect(); } catch (_e) {}
      }
    };
    o.start(t);
    o.stop(t + d + 0.035);
  }

  _noise({
    buf = 'pink',
    dur = 0.2,
    f0 = 1200,
    f1 = 400,
    type = 'bandpass',
    q = 1.2,
    gain = 0.2,
    dest = this.sfxBus,
    rev = 0,
    attack = 0.005,
    delay = 0,
    dist = null,
    lfoRate = 0,
    lfoDepth = 0,
  }) {
    if (!this.ctx || !this.bufWhite || !dest) return;
    const t = this.ctx.currentTime + Math.max(0, delay);
    const d = Math.max(0.01, dur);
    const src = this.ctx.createBufferSource();
    src.buffer = buf === 'pink' ? this.bufPink : buf === 'brown' ? this.bufBrown : this.bufWhite;
    src.loop = true;

    const flt = this._createFilter(null, type, f0, q);
    flt.frequency.setValueAtTime(clamp(f0, 25, 18000), t);
    if (f1 !== f0) {
      flt.frequency.exponentialRampToValueAtTime(clamp(f1, 25, 18000), t + d);
    }

    const g = this.ctx.createGain();
    const tempNodes = [src, flt, g];

    if (lfoRate > 0 && lfoDepth > 0) {
      const lfo = this.ctx.createOscillator();
      const lfoG = this.ctx.createGain();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(lfoRate, t);
      lfoG.gain.setValueAtTime(lfoDepth, t);
      lfo.connect(lfoG);
      lfoG.connect(flt.frequency);
      lfo.start(t);
      lfo.stop(t + d + 0.035);
      tempNodes.push(lfo, lfoG);
    }

    const peak = Math.max(0.0002, gain);
    const atk = Math.min(Math.max(0.0015, attack), d * 0.35);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);

    let chain = src;
    if (dist) {
      const ws = this._createShaper(null, dist);
      chain.connect(ws);
      chain = ws;
      tempNodes.push(ws);
    }
    chain.connect(flt);
    flt.connect(g);
    g.connect(dest);

    if (rev > 0) {
      const revTarget = this._resolveReverbTarget(dest);
      if (revTarget) {
        const rg = this._createGain(revTarget, rev);
        g.connect(rg);
        tempNodes.push(rg);
      }
    }

    this._activeVoices++;
    src.onended = () => {
      this._activeVoices = Math.max(0, this._activeVoices - 1);
      for (let i = 0; i < tempNodes.length; i++) {
        try { tempNodes[i].disconnect(); } catch (_e) {}
      }
    };
    src.start(t, Math.random() * 2.2);
    src.stop(t + d + 0.035);
  }

  // --------------------------------------------------------------------------
  // Positional Stereo Panning & Distance Attenuation Relative to Camera
  // --------------------------------------------------------------------------
  _computeSpatial(sfxName, worldX, worldZ) {
    if (worldX == null || worldZ == null || Number.isNaN(worldX) || Number.isNaN(worldZ)) {
      return { pan: 0, atten: 1 };
    }
    const cam = this.sceneRenderer && this.sceneRenderer.camState;
    if (!cam) {
      return { pan: 0, atten: 1 };
    }

    const dx = worldX - (cam.x || 0);
    const dz = worldZ - (cam.z || 0);
    const yaw = cam.yaw || 0;
    const camDist = cam.dist || 58;

    const rightDist = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    const panWidth = Math.max(24, camDist * 0.65);
    const pan = clamp(rightDist / panWidth, -0.92, 0.92);

    const d = Math.hypot(dx, dz);
    const floor = GLOBAL_FLOOR_SFX[sfxName] || 0;
    const refDist = Math.max(26, camDist * 0.55);
    const maxDist = floor > 0 ? Math.max(150, camDist * 2.5) : Math.max(92, camDist * 1.75);

    let atten = 1;
    if (d > refDist) {
      const norm = clamp((d - refDist) / Math.max(1, maxDist - refDist), 0, 1);
      atten = (1 - norm) * (1 - norm);
    }
    atten = Math.max(floor, atten);
    return { pan, atten };
  }

  // --------------------------------------------------------------------------
  // Studio-Grade Weapon, Explosion, Superweapon & Tactical Stinger Synthesizer
  // --------------------------------------------------------------------------
  play(sfxName, worldX = null, worldZ = null, gain = 1) {
    if (!this.ready || this.muted || this.paused || !this.ctx) return;
    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
      this.ctx.resume().catch(() => {});
    }

    const name = SFX_ALIASES[sfxName] || sfxName;
    if (!name) return;

    const t = this.ctx.currentTime;
    const minGap = SFX_MIN_GAP[name] ?? 0.04;
    if (this._lastSfxAt[name] !== undefined && t - this._lastSfxAt[name] < minGap) {
      return;
    }

    const { pan, atten } = this._computeSpatial(name, worldX, worldZ);
    const v = clamp(gain * atten, 0, 1.55);
    if (v < 0.035) return;

    const highPriority =
      GLOBAL_FLOOR_SFX[name] !== undefined ||
      name === 'click' ||
      name === 'alert' ||
      name === 'ready' ||
      name === 'evaOnline' ||
      name === 'evaAlert' ||
      name === 'evaSuperReady' ||
      name === 'evaSuperLaunch';
    if (!highPriority && this._activeVoices >= this._maxVoices) {
      return;
    }

    this._lastSfxAt[name] = t;
    const isVoiceStinger =
      name === 'ready' ||
      name === 'alert' ||
      name === 'evaOnline' ||
      name === 'evaAlert' ||
      name === 'evaSuperReady' ||
      name === 'evaSuperLaunch';
    const baseBus = isVoiceStinger ? (this.voiceBus || this.sfxBus) : this.sfxBus;
    const dst = this._createPanner(baseBus, pan);
    const rnd = 0.94 + Math.random() * 0.12;

    switch (name) {
      // ================== BALLISTIC & ENERGY WEAPONS ==================
      case 'gun': {
        // Crisp ballistic rifle/MG burst: 18ms crack + dry metallic bolt + 180Hz body
        // On touch/iPadOS WebKit, use a tight 2-round burst (4 voices instead of 9) to stay well within 8-voice cap
        const rounds = IS_TOUCH_DEVICE ? 2 : 3;
        for (let i = 0; i < rounds; i++) {
          const dly = i * 0.056 + Math.random() * 0.005;
          const r = rnd * (0.96 + i * 0.03);
          const shotAmp = (i === 0 ? 1.0 : i === 1 ? 0.88 : 0.80) * v;
          // Tight 18ms bandpassed supersonic muzzle crack
          this._noise({
            buf: 'white', dur: 0.022, f0: 2700 * r, f1: 980, type: 'bandpass', q: 1.5,
            gain: 0.26 * shotAmp, dest: dst, rev: 0.14, attack: 0.0015, delay: dly, dist: this.curveTape,
          });
          // Dry metallic bolt/action click transient (desktop only)
          if (!IS_TOUCH_DEVICE) {
            this._noise({
              buf: 'white', dur: 0.011, f0: 5200 * r, f1: 2400, type: 'highpass', q: 1.1,
              gain: 0.10 * shotAmp, dest: dst, attack: 0.001, delay: dly + 0.006,
            });
          }
          // Punchy 180Hz ballistic chest thump
          this._osc({
            type: 'sine', f0: 185 * r, f1: 68, dur: 0.038, gain: 0.19 * shotAmp,
            dest: dst, attack: 0.002, delay: dly,
          });
        }
        break;
      }

      case 'sniper': {
        // High-caliber supersonic whip crack + rifle recoil thump + distant canyon echo tail
        this._noise({
          buf: 'white', dur: 0.026, f0: 3900 * rnd, f1: 1150, type: 'bandpass', q: 1.3,
          gain: 0.40 * v, dest: dst, rev: 0.56, attack: 0.0015, dist: this.curveTube,
        });
        this._osc({
          type: 'triangle', f0: 1650 * rnd, f1: 260, dur: 0.032, gain: 0.22 * v,
          dest: dst, rev: 0.35, attack: 0.0015,
        });
        this._osc({
          type: 'sine', f0: 155 * rnd, f1: 42, dur: 0.12, gain: 0.34 * v,
          dest: dst, rev: 0.28, attack: 0.002, dist: this.curveTape,
        });
        // Distant canyon slapback echo
        this._noise({
          buf: 'pink', dur: 0.32, f0: 1350, f1: 260, type: 'lowpass', q: 0.9,
          gain: 0.15 * v, dest: dst, rev: 0.65, attack: 0.015, delay: 0.11,
        });
        break;
      }

      case 'grenade': {
        // Hollow tactical launcher thoomp + propellant puff + tube ring
        this._osc({
          type: 'sine', f0: 215 * rnd, f1: 64, dur: 0.13, gain: 0.34 * v,
          dest: dst, rev: 0.20, attack: 0.003, dist: this.curveTape,
        });
        this._noise({
          buf: 'pink', dur: 0.11, f0: 760 * rnd, f1: 210, type: 'bandpass', q: 2.6,
          gain: 0.22 * v, dest: dst, rev: 0.18, attack: 0.004,
        });
        this._osc({
          type: 'triangle', f0: 460 * rnd, f1: 220, dur: 0.045, gain: 0.10 * v,
          dest: dst, attack: 0.002,
        });
        break;
      }

      case 'flame': {
        // Organic roaring turbulent jet-fuel flame whoosh — ZERO oscillators!
        this._noise({
          buf: 'brown', dur: 0.42, f0: 360 * rnd, f1: 150, type: 'bandpass', q: 1.0,
          gain: 0.44 * v, dest: dst, rev: 0.22, attack: 0.04, lfoRate: 11, lfoDepth: 95,
        });
        this._noise({
          buf: 'pink', dur: 0.36, f0: 1120 * rnd, f1: 310, type: 'bandpass', q: 1.25,
          gain: 0.32 * v, dest: dst, rev: 0.24, attack: 0.032, lfoRate: 17, lfoDepth: 220,
        });
        this._noise({
          buf: 'white', dur: 0.24, f0: 2900, f1: 1200, type: 'bandpass', q: 2.0,
          gain: 0.08 * v, dest: dst, attack: 0.025, lfoRate: 23, lfoDepth: 340,
        });
        break;
      }

      case 'rocket': {
        // Realistic solid-fuel rocket ignition pop + sustained turbulent exhaust whoosh
        this._osc({
          type: 'sine', f0: 155 * rnd, f1: 52, dur: 0.075, gain: 0.22 * v,
          dest: dst, attack: 0.003,
        });
        this._noise({
          buf: 'white', dur: 0.055, f0: 2600 * rnd, f1: 720, type: 'bandpass', q: 1.4,
          gain: 0.22 * v, dest: dst, rev: 0.15, attack: 0.004,
        });
        this._noise({
          buf: 'pink', dur: 0.38, f0: 2300 * rnd, f1: 520, type: 'bandpass', q: 1.05,
          gain: 0.28 * v, dest: dst, rev: 0.25, attack: 0.028, delay: 0.015,
        });
        this._noise({
          buf: 'brown', dur: 0.34, f0: 540, f1: 180, type: 'lowpass', q: 0.8,
          gain: 0.22 * v, dest: dst, rev: 0.18, attack: 0.03, delay: 0.018,
        });
        break;
      }

      case 'cannon': {
        // Massive chest-thumping tank cannon: 115->34Hz sub boom + 2400->220Hz gunpowder blast + breech clank
        // 0ms: Filtered gunpowder blast transient
        this._noise({
          buf: 'pink', dur: 0.28, f0: 2400 * rnd, f1: 220, type: 'lowpass', q: 1.0,
          gain: 0.44 * v, dest: dst, rev: 0.36, attack: 0.002, dist: this.curveTube,
        });
        // 0ms: Crisp metallic breech clank
        this._osc({
          type: 'triangle', f0: 760 * rnd, f1: 290, dur: 0.038, gain: 0.16 * v,
          dest: dst, attack: 0.0015,
        });
        this._noise({
          buf: 'white', dur: 0.024, f0: 3600 * rnd, f1: 1400, type: 'bandpass', q: 2.8,
          gain: 0.16 * v, dest: dst, attack: 0.0015,
        });
        // 6ms: Massive chest-thumping sub-bass boom (115->34Hz)
        this._osc({
          type: 'sine', f0: 115 * rnd, f1: 34, dur: 0.32, gain: 0.56 * v,
          dest: dst, rev: 0.38, attack: 0.003, delay: 0.006, dist: this.curveTape,
        });
        // 20ms: Warm brown-noise pressure body
        this._noise({
          buf: 'brown', dur: 0.34, f0: 420, f1: 78, type: 'lowpass', q: 0.9,
          gain: 0.34 * v, dest: dst, rev: 0.34, attack: 0.012, delay: 0.02,
        });
        break;
      }

      case 'artillery': {
        // Monumental Juggernaut siege barrage: deep sub-boom + filtered blast + rolling canyon rumble
        this._noise({
          buf: 'pink', dur: 0.32, f0: 2400 * rnd, f1: 210, type: 'lowpass', q: 1.0,
          gain: 0.46 * v, dest: dst, rev: 0.50, attack: 0.002, dist: this.curveTube,
        });
        this._osc({
          type: 'triangle', f0: 620 * rnd, f1: 210, dur: 0.048, gain: 0.18 * v,
          dest: dst, attack: 0.002,
        });
        this._osc({
          type: 'sine', f0: 112 * rnd, f1: 26, dur: 0.58, gain: 0.64 * v,
          dest: dst, rev: 0.56, attack: 0.004, delay: 0.008, dist: this.curveTape,
        });
        this._noise({
          buf: 'brown', dur: 0.66, f0: 560, f1: 68, type: 'lowpass', q: 0.9,
          gain: 0.50 * v, dest: dst, rev: 0.58, attack: 0.018, delay: 0.025,
        });
        break;
      }

      case 'railgun': {
        // Iconic C&C 3 hypersonic electromagnetic whip-crack (ZERO sci-fi pew-pew!)
        // 0ms: Razor-sharp high-voltage snap
        this._noise({
          buf: 'white', dur: 0.024, f0: 5400 * rnd, f1: 1500, type: 'bandpass', q: 1.3,
          gain: 0.42 * v, dest: dst, rev: 0.42, attack: 0.001, dist: this.curveDrive,
        });
        this._osc({
          type: 'triangle', f0: 2100 * rnd, f1: 340, dur: 0.036, gain: 0.22 * v,
          dest: dst, rev: 0.32, attack: 0.001,
        });
        // 4ms: Deep resonant electromagnetic coil bass thump
        this._osc({
          type: 'sine', f0: 132 * rnd, f1: 28, dur: 0.29, gain: 0.54 * v,
          dest: dst, rev: 0.36, attack: 0.003, delay: 0.004, dist: this.curveTape,
        });
        // 16ms: Airy hypersonic Doppler shock tail
        this._noise({
          buf: 'pink', dur: 0.34, f0: 3200 * rnd, f1: 360, type: 'bandpass', q: 1.9,
          gain: 0.32 * v, dest: dst, rev: 0.55, attack: 0.008, delay: 0.016,
        });
        break;
      }

      case 'laser': {
        // Focused futuristic energy sear: warm filtered high-mid sizzle + brief crisp zap (no shrill square!)
        this._noise({
          buf: 'white', dur: 0.028, f0: 3400 * rnd, f1: 1100, type: 'bandpass', q: 2.0,
          gain: 0.20 * v, dest: dst, rev: 0.24, attack: 0.0015, dist: this.curveTape,
        });
        this._osc({
          type: 'triangle', f0: 980 * rnd, f1: 260, dur: 0.075, gain: 0.19 * v,
          dest: dst, rev: 0.26, attack: 0.002,
        });
        this._osc({
          type: 'sawtooth', f0: 440 * rnd, f1: 190, dur: 0.15, gain: 0.17 * v,
          dest: dst, rev: 0.30, attack: 0.005, dist: this.curveTape,
          filterType: 'bandpass', filterF0: 1550, filterF1: 420, filterQ: 1.8,
        });
        this._noise({
          buf: 'pink', dur: 0.14, f0: 2100 * rnd, f1: 680, type: 'bandpass', q: 2.2,
          gain: 0.16 * v, dest: dst, rev: 0.26, attack: 0.006,
        });
        break;
      }

      case 'obeliskCharge': {
        // Iconic C&C 3 smooth ascending resonant capacitor hum + harmonic chorus shimmer (~0.88s)
        this._osc({
          type: 'sawtooth', f0: 98, f1: 440, dur: 0.88, gain: 0.18 * v, dest: dst, rev: 0.45,
          attack: 0.09, detune: -7, filterType: 'lowpass', filterF0: 260, filterF1: 2200, filterQ: 3.6,
        });
        this._osc({
          type: 'sawtooth', f0: 98, f1: 440, dur: 0.88, gain: 0.16 * v, dest: dst, rev: 0.45,
          attack: 0.09, detune: 8, filterType: 'lowpass', filterF0: 280, filterF1: 2350, filterQ: 3.2,
        });
        // Harmonic chorus shimmer (fifth above)
        this._osc({
          type: 'triangle', f0: 147, f1: 660, dur: 0.88, gain: 0.14 * v, dest: dst, rev: 0.50,
          attack: 0.14,
        });
        this._osc({
          type: 'sine', f0: 49, f1: 147, dur: 0.86, gain: 0.24 * v, dest: dst, rev: 0.30,
          attack: 0.08,
        });
        this._noise({
          buf: 'pink', dur: 0.82, f0: 420, f1: 2800, type: 'bandpass', q: 3.0,
          gain: 0.09 * v, dest: dst, rev: 0.42, attack: 0.20,
        });
        break;
      }

      case 'obelisk': {
        // Monumental plasma-arc thunderclap: blinding crack + warm saturated beam roar + sub concussion
        this._noise({
          buf: 'white', dur: 0.048, f0: 4200 * rnd, f1: 720, type: 'bandpass', q: 1.3,
          gain: 0.44 * v, dest: dst, rev: 0.52, attack: 0.0015, dist: this.curveDrive,
        });
        this._osc({
          type: 'sawtooth', f0: 320 * rnd, f1: 76, dur: 0.50, gain: 0.30 * v, dest: dst, rev: 0.58,
          attack: 0.006, detune: -6, dist: this.curveTube, filterType: 'lowpass', filterF0: 1850, filterF1: 260, filterQ: 2.0,
        });
        this._osc({
          type: 'sawtooth', f0: 480 * rnd, f1: 114, dur: 0.44, gain: 0.20 * v, dest: dst, rev: 0.54,
          attack: 0.008, detune: 8, dist: this.curveTape, filterType: 'lowpass', filterF0: 1650, filterF1: 280, filterQ: 1.8,
        });
        this._noise({
          buf: 'pink', dur: 0.46, f0: 1700, f1: 240, type: 'lowpass', q: 1.1,
          gain: 0.34 * v, dest: dst, rev: 0.52, attack: 0.008, delay: 0.01,
        });
        this._osc({
          type: 'sine', f0: 128, f1: 26, dur: 0.48, gain: 0.54 * v, dest: dst, rev: 0.42,
          attack: 0.004, delay: 0.008, dist: this.curveTape,
        });
        break;
      }

      case 'sonic': {
        // Deep pulsing acoustic shockwave: 75Hz resonant sub-pulse + sweeping formant wave
        const t0 = this.ctx.currentTime;
        const dur = 0.48;
        const osc1 = this.ctx.createOscillator();
        const osc2 = this.ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(150 * rnd, t0);
        osc1.frequency.exponentialRampToValueAtTime(48, t0 + dur);
        osc2.frequency.setValueAtTime(300 * rnd, t0);
        osc2.frequency.exponentialRampToValueAtTime(96, t0 + dur);

        const flt = this._createFilter(null, 'bandpass', 540, 4.2);
        flt.frequency.setValueAtTime(760, t0);
        flt.frequency.exponentialRampToValueAtTime(210, t0 + dur);

        const wobble = this.ctx.createOscillator();
        const wobbleG = this.ctx.createGain();
        wobble.type = 'sine';
        wobble.frequency.setValueAtTime(18, t0);
        wobble.frequency.exponentialRampToValueAtTime(6.5, t0 + dur);
        wobbleG.gain.value = 240;
        wobble.connect(wobbleG);
        wobbleG.connect(flt.frequency);

        const ws = this._createShaper(null, this.curveTape);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.42 * v, t0 + 0.022);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

        osc1.connect(ws);
        osc2.connect(ws);
        ws.connect(flt);
        flt.connect(g);
        g.connect(dst);
        let rg = null;
        if (this.reverbNode) {
          rg = this._createGain(this.reverbNode, 0.48);
          g.connect(rg);
        }

        const sonicNodes = [osc1, osc2, wobble, wobbleG, ws, flt, g, ...(rg ? [rg] : [])];
        this._activeVoices++;
        osc1.onended = () => {
          this._activeVoices = Math.max(0, this._activeVoices - 1);
          for (let i = 0; i < sonicNodes.length; i++) {
            try { sonicNodes[i].disconnect(); } catch (_e) {}
          }
        };
        osc1.start(t0);
        osc2.start(t0);
        wobble.start(t0);
        osc1.stop(t0 + dur + 0.04);
        osc2.stop(t0 + dur + 0.04);
        wobble.stop(t0 + dur + 0.04);

        // 75Hz resonant acoustic sub-pulse foundation
        this._osc({
          type: 'sine', f0: 78, f1: 30, dur: 0.44, gain: 0.52 * v, dest: dst, rev: 0.36,
          attack: 0.008, dist: this.curveTape,
        });
        this._noise({
          buf: 'pink', dur: 0.28, f0: 950, f1: 220, type: 'bandpass', q: 1.6,
          gain: 0.16 * v, dest: dst, rev: 0.4, attack: 0.015,
        });
        break;
      }

      case 'aa': {
        // Punchy flak autocannon thud + crisp metallic bark
        this._osc({
          type: 'sine', f0: 195 * rnd, f1: 58, dur: 0.10, gain: 0.34 * v,
          dest: dst, rev: 0.22, attack: 0.002, dist: this.curveTape,
        });
        this._noise({
          buf: 'white', dur: 0.032, f0: 2800 * rnd, f1: 820, type: 'bandpass', q: 1.4,
          gain: 0.26 * v, dest: dst, rev: 0.24, attack: 0.0015,
        });
        this._noise({
          buf: 'pink', dur: 0.11, f0: 1100, f1: 260, type: 'lowpass', q: 1.0,
          gain: 0.24 * v, dest: dst, rev: 0.22, attack: 0.004,
        });
        break;
      }

      case 'bomb': {
        // Realistic aerodynamic whistling ordnance drop + bay release clunk
        this._osc({
          type: 'sine', f0: 980 * rnd, f1: 330, dur: 0.44, gain: 0.14 * v,
          dest: dst, rev: 0.38, attack: 0.035,
        });
        this._noise({
          buf: 'pink', dur: 0.38, f0: 1450 * rnd, f1: 300, type: 'bandpass', q: 2.4,
          gain: 0.18 * v, dest: dst, rev: 0.30, attack: 0.03,
        });
        this._osc({
          type: 'sine', f0: 130, f1: 42, dur: 0.12, gain: 0.22 * v,
          dest: dst, attack: 0.003,
        });
        break;
      }

      case 'epic': {
        // Colossal MARV / Redeemer seismic titan weapon
        this._noise({
          buf: 'white', dur: 0.048, f0: 3600 * rnd, f1: 480, type: 'bandpass', q: 1.1,
          gain: 0.42 * v, dest: dst, rev: 0.55, attack: 0.002, dist: this.curveDrive,
        });
        this._osc({
          type: 'sine', f0: 102, f1: 21, dur: 0.78, gain: 0.68 * v, dest: dst, rev: 0.65,
          attack: 0.005, delay: 0.01, dist: this.curveTape,
        });
        this._osc({
          type: 'sawtooth', f0: 360 * rnd, f1: 62, dur: 0.56, gain: 0.26 * v, dest: dst, rev: 0.58,
          attack: 0.01, delay: 0.012, dist: this.curveTube, filterType: 'lowpass', filterF0: 1450, filterF1: 180, filterQ: 1.6,
        });
        this._noise({
          buf: 'brown', dur: 0.78, f0: 520, f1: 58, type: 'lowpass', q: 1.0,
          gain: 0.52 * v, dest: dst, rev: 0.62, attack: 0.025, delay: 0.03,
        });
        break;
      }

      case 'c4': {
        // Crisp C4 rapid arming telemetry pips + 3-layer breaching detonation
        [1568, 1760, 2093].forEach((freq, i) => {
          this._osc({
            type: 'sine', f0: freq, f1: freq, dur: 0.048, gain: 0.16 * v,
            dest: dst, rev: 0.15, attack: 0.003, delay: i * 0.075,
          });
        });
        // Delayed 3-layer breaching blast at 240ms
        this._noise({
          buf: 'white', dur: 0.04, f0: 3200, f1: 420, type: 'bandpass', q: 1.2,
          gain: 0.40 * v, dest: dst, rev: 0.45, attack: 0.0015, delay: 0.24, dist: this.curveTube,
        });
        this._osc({
          type: 'sine', f0: 98, f1: 22, dur: 0.56, gain: 0.56 * v,
          dest: dst, rev: 0.52, attack: 0.004, delay: 0.252, dist: this.curveTape,
        });
        this._noise({
          buf: 'brown', dur: 0.62, f0: 520, f1: 68, type: 'lowpass', q: 1.0,
          gain: 0.46 * v, dest: dst, rev: 0.52, attack: 0.02, delay: 0.275,
        });
        break;
      }

      // ================== 3-LAYER HOLLYWOOD EXPLOSIONS ==================
      case 'explosionSmall': {
        // Layer 1 (0ms): Sharp shock crack
        this._noise({
          buf: 'white', dur: 0.032, f0: 2900 * rnd, f1: 480, type: 'bandpass', q: 1.2,
          gain: 0.34 * v, dest: dst, rev: 0.30, attack: 0.0015, dist: this.curveTape,
        });
        // Layer 2 (12ms): Punchy sub-bass drop
        this._osc({
          type: 'sine', f0: 112 * rnd, f1: 28, dur: 0.30, gain: 0.44 * v,
          dest: dst, rev: 0.34, attack: 0.004, delay: 0.012, dist: this.curveTape,
        });
        // Layer 3 (32ms): Rolling low-passed brown-noise debris rumble
        this._noise({
          buf: 'brown', dur: 0.38, f0: 440, f1: 75, type: 'lowpass', q: 1.0,
          gain: 0.38 * v, dest: dst, rev: 0.36, attack: 0.016, delay: 0.032,
        });
        break;
      }

      case 'explosionBig': {
        // Layer 1 (0ms): Sharp shockwave crack
        this._noise({
          buf: 'white', dur: 0.052, f0: 3400 * rnd, f1: 360, type: 'bandpass', q: 1.1,
          gain: 0.48 * v, dest: dst, rev: 0.55, attack: 0.0015, dist: this.curveTube,
        });
        // Layer 2 (15ms): Massive sub-bass concussion drop
        this._osc({
          type: 'sine', f0: 94 * rnd, f1: 19, dur: 0.92, gain: 0.70 * v,
          dest: dst, rev: 0.68, attack: 0.005, delay: 0.015, dist: this.curveTape,
        });
        // Layer 3 (40ms): Rolling low-passed brown-noise debris rumble + fireball roar
        this._noise({
          buf: 'brown', dur: 1.10, f0: 500, f1: 52, type: 'lowpass', q: 1.0,
          gain: 0.60 * v, dest: dst, rev: 0.70, attack: 0.025, delay: 0.04,
        });
        this._noise({
          buf: 'pink', dur: 0.62, f0: 1200, f1: 140, type: 'lowpass', q: 1.0,
          gain: 0.34 * v, dest: dst, rev: 0.55, attack: 0.018, delay: 0.045, dist: this.curveTape,
        });
        break;
      }

      case 'tibExplosion': {
        // 3-layer volatile Blue Tiberium detonation + crystalline harmonic shatter
        this._noise({
          buf: 'white', dur: 0.048, f0: 3800 * rnd, f1: 420, type: 'bandpass', q: 1.2,
          gain: 0.44 * v, dest: dst, rev: 0.58, attack: 0.0015, dist: this.curveTube,
        });
        this._osc({
          type: 'sine', f0: 98, f1: 20, dur: 0.96, gain: 0.64 * v,
          dest: dst, rev: 0.70, attack: 0.005, delay: 0.015, dist: this.curveTape,
        });
        this._noise({
          buf: 'brown', dur: 1.05, f0: 540, f1: 56, type: 'lowpass', q: 1.1,
          gain: 0.52 * v, dest: dst, rev: 0.68, attack: 0.024, delay: 0.04,
        });
        // Shimmering crystalline shatter overtones
        [1174.66, 1567.98, 2093.0, 2793.83].forEach((freq, i) => {
          this._osc({
            type: 'sine', f0: freq * rnd, f1: freq * 0.55, dur: 0.38 + i * 0.07,
            gain: 0.11 * v, dest: dst, rev: 0.72, attack: 0.004, delay: 0.018 + i * 0.028,
          });
        });
        break;
      }

      case 'ionCharge': {
        // Orbital Ion Cannon 8-beam spiral convergence (~2.6s celestial energy swell)
        this._osc({
          type: 'sawtooth', f0: 98, f1: 587.33, dur: 2.6, gain: 0.20 * v, dest: dst, rev: 0.75,
          attack: 0.40, detune: -6, filterType: 'lowpass', filterF0: 280, filterF1: 2800, filterQ: 2.6,
        });
        this._osc({
          type: 'triangle', f0: 146.83, f1: 880, dur: 2.6, gain: 0.18 * v, dest: dst, rev: 0.75,
          attack: 0.48, detune: 7,
        });
        this._osc({
          type: 'sine', f0: 49, f1: 196, dur: 2.55, gain: 0.36 * v, dest: dst, rev: 0.58,
          attack: 0.30,
        });
        this._noise({
          buf: 'pink', dur: 2.5, f0: 420, f1: 3600, type: 'bandpass', q: 2.0,
          gain: 0.18 * v, dest: dst, rev: 0.68, attack: 0.55,
        });
        break;
      }

      case 'ionBlast': {
        // Cataclysmic orbital Ion Cannon 3-layer strike
        this._noise({
          buf: 'white', dur: 0.075, f0: 4600, f1: 420, type: 'bandpass', q: 1.0,
          gain: 0.56 * v, dest: dst, rev: 0.78, attack: 0.002, dist: this.curveDrive,
        });
        this._osc({
          type: 'sine', f0: 148, f1: 18, dur: 2.1, gain: 0.80 * v, dest: dst, rev: 0.85,
          attack: 0.006, delay: 0.015, dist: this.curveTape,
        });
        this._osc({
          type: 'sawtooth', f0: 660, f1: 68, dur: 1.5, gain: 0.28 * v, dest: dst, rev: 0.82,
          attack: 0.012, delay: 0.02, dist: this.curveTube, filterType: 'lowpass', filterF0: 2200, filterF1: 160, filterQ: 1.8,
        });
        this._noise({
          buf: 'brown', dur: 2.2, f0: 560, f1: 44, type: 'lowpass', q: 1.0,
          gain: 0.66 * v, dest: dst, rev: 0.84, attack: 0.03, delay: 0.042,
        });
        this._noise({
          buf: 'pink', dur: 1.6, f0: 1900, f1: 110, type: 'lowpass', q: 1.1,
          gain: 0.38 * v, dest: dst, rev: 0.78, attack: 0.025, delay: 0.05,
        });
        break;
      }

      case 'nukeLaunch': {
        // Temple of Nod silo warning horn + massive rocket booster ascent
        [0, 0.42].forEach((dly) => {
          this._osc({
            type: 'sawtooth', f0: 311.13, f1: 277.18, dur: 0.32, gain: 0.18 * v, dest: dst, rev: 0.40,
            attack: 0.025, delay: dly, filterType: 'lowpass', filterF0: 1050, filterF1: 520, filterQ: 2.2,
          });
        });
        this._noise({
          buf: 'brown', dur: 2.2, f0: 180, f1: 1200, type: 'bandpass', q: 0.85,
          gain: 0.48 * v, dest: dst, rev: 0.62, attack: 0.36, delay: 0.14,
        });
        this._noise({
          buf: 'pink', dur: 2.0, f0: 420, f1: 2100, type: 'bandpass', q: 1.1,
          gain: 0.28 * v, dest: dst, rev: 0.56, attack: 0.42, delay: 0.18,
        });
        this._osc({
          type: 'sine', f0: 58, f1: 108, dur: 1.95, gain: 0.34 * v, dest: dst, rev: 0.40,
          attack: 0.32, delay: 0.14,
        });
        break;
      }

      case 'nukeBlast': {
        // Apocalyptic 3-layer nuclear detonation + earth-shaking rumble
        this._noise({
          buf: 'white', dur: 0.09, f0: 3800, f1: 320, type: 'bandpass', q: 1.0,
          gain: 0.54 * v, dest: dst, rev: 0.72, attack: 0.002, dist: this.curveDrive,
        });
        this._osc({
          type: 'sine', f0: 76, f1: 16, dur: 2.5, gain: 0.84 * v, dest: dst, rev: 0.90,
          attack: 0.008, delay: 0.018, dist: this.curveTape,
        });
        this._noise({
          buf: 'brown', dur: 2.7, f0: 460, f1: 38, type: 'lowpass', q: 1.0,
          gain: 0.72 * v, dest: dst, rev: 0.88, attack: 0.035, delay: 0.045,
        });
        this._noise({
          buf: 'pink', dur: 1.85, f0: 1400, f1: 82, type: 'lowpass', q: 1.15,
          gain: 0.44 * v, dest: dst, rev: 0.78, attack: 0.03, delay: 0.06, dist: this.curveTape,
        });
        break;
      }

      // ================== MECHANICAL MILITARY BASE & UI SFX ==================
      case 'deploy': {
        // Heavy hydraulic MCV/building lock: pneumatic hiss -> steel piston slam -> precision latch
        this._noise({
          buf: 'pink', dur: 0.14, f0: 2400, f1: 680, type: 'bandpass', q: 1.6,
          gain: 0.22 * v, dest: dst, rev: 0.22, attack: 0.008,
        });
        this._osc({
          type: 'sine', f0: 142, f1: 40, dur: 0.28, gain: 0.48 * v,
          dest: dst, rev: 0.26, attack: 0.004, delay: 0.055, dist: this.curveTape,
        });
        this._noise({
          buf: 'brown', dur: 0.26, f0: 360, f1: 88, type: 'lowpass', q: 1.2,
          gain: 0.36 * v, dest: dst, rev: 0.26, attack: 0.008, delay: 0.055,
        });
        // Crisp steel lock latch at 195ms
        this._osc({
          type: 'triangle', f0: 540, f1: 240, dur: 0.048, gain: 0.16 * v,
          dest: dst, rev: 0.18, attack: 0.002, delay: 0.195,
        });
        this._noise({
          buf: 'white', dur: 0.022, f0: 3200, f1: 1400, type: 'bandpass', q: 2.4,
          gain: 0.12 * v, dest: dst, attack: 0.002, delay: 0.195,
        });
        break;
      }

      case 'sell': {
        // Smooth hydraulic deconstruction + warm twin credit telemetry chime
        this._osc({
          type: 'triangle', f0: 250, f1: 82, dur: 0.22, gain: 0.22 * v,
          dest: dst, rev: 0.18, attack: 0.006,
        });
        this._noise({
          buf: 'pink', dur: 0.16, f0: 1200, f1: 320, type: 'lowpass', q: 1.0,
          gain: 0.14 * v, dest: dst, attack: 0.01,
        });
        this._osc({
          type: 'sine', f0: 783.99, f1: 783.99, dur: 0.12, gain: 0.14 * v,
          dest: dst, rev: 0.26, attack: 0.005, delay: 0.11,
        });
        this._osc({
          type: 'sine', f0: 1174.66, f1: 1174.66, dur: 0.18, gain: 0.15 * v,
          dest: dst, rev: 0.32, attack: 0.005, delay: 0.19,
        });
        break;
      }

      case 'repair': {
        // Metallic ratchet lock + controlled welding arc sizzle + warm confirm
        this._noise({
          buf: 'white', dur: 0.12, f0: 3800, f1: 1600, type: 'bandpass', q: 2.8,
          gain: 0.14 * v, dest: dst, rev: 0.20, attack: 0.006,
        });
        this._osc({
          type: 'triangle', f0: 520, f1: 680, dur: 0.07, gain: 0.14 * v,
          dest: dst, attack: 0.003, delay: 0.07,
        });
        this._osc({
          type: 'sine', f0: 783.99, f1: 1046.5, dur: 0.13, gain: 0.14 * v,
          dest: dst, rev: 0.24, attack: 0.004, delay: 0.14,
        });
        break;
      }

      case 'promote': {
        // Heroic warm orchestral brass-synth military promotion triad
        [587.33, 739.99, 880.0, 1174.66].forEach((freq, i) => {
          this._osc({
            type: 'triangle', f0: freq, f1: freq, dur: 0.34, gain: 0.16 * v,
            dest: dst, rev: 0.45, attack: 0.012, delay: i * 0.072,
          });
          this._osc({
            type: 'sawtooth', f0: freq * 0.5, f1: freq * 0.5, dur: 0.30, gain: 0.09 * v,
            dest: dst, rev: 0.40, attack: 0.016, delay: i * 0.072,
            filterType: 'lowpass', filterF0: 1500, filterF1: 680, filterQ: 1.4,
          });
        });
        break;
      }

      case 'capture': {
        // Warm 4-note harmonic tactical acquisition telemetry chime
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
          this._osc({
            type: 'sine', f0: freq, f1: freq, dur: 0.26, gain: 0.15 * v,
            dest: dst, rev: 0.36, attack: 0.006, delay: i * 0.065,
          });
          this._osc({
            type: 'triangle', f0: freq * 0.5, f1: freq * 0.5, dur: 0.22, gain: 0.07 * v,
            dest: dst, rev: 0.28, attack: 0.008, delay: i * 0.065,
          });
        });
        break;
      }

      case 'click': {
        // Heavy tactile military steel switch click (zero harsh high-pitched chirp)
        this._osc({
          type: 'triangle', f0: 780, f1: 320, dur: 0.028, gain: 0.16 * v,
          dest: dst, attack: 0.0015,
        });
        this._osc({
          type: 'sine', f0: 210, f1: 95, dur: 0.025, gain: 0.12 * v,
          dest: dst, attack: 0.0015,
        });
        this._noise({
          buf: 'white', dur: 0.014, f0: 2900, f1: 1200, type: 'bandpass', q: 1.6,
          gain: 0.08 * v, dest: dst, attack: 0.001,
        });
        break;
      }

      case 'cancel': {
        // Tactile two-step mechanical abort switch (warm & damped)
        this._osc({
          type: 'triangle', f0: 330, f1: 195, dur: 0.075, gain: 0.14 * v,
          dest: dst, attack: 0.003,
        });
        this._osc({
          type: 'triangle', f0: 230, f1: 140, dur: 0.095, gain: 0.13 * v,
          dest: dst, attack: 0.004, delay: 0.068,
        });
        break;
      }

      case 'coin': {
        // Warm crystalline Tiberium credit deposit telemetry chime
        this._osc({
          type: 'sine', f0: 880, f1: 880, dur: 0.11, gain: 0.13 * v,
          dest: dst, rev: 0.24, attack: 0.004,
        });
        this._osc({
          type: 'sine', f0: 1318.51, f1: 1318.51, dur: 0.18, gain: 0.13 * v,
          dest: dst, rev: 0.30, attack: 0.004, delay: 0.052,
        });
        break;
      }

      case 'cloak': {
        // Sleek phase-cloak harmonic shimmer
        this._osc({
          type: 'sine', f0: 940, f1: 240, dur: 0.42, gain: 0.18 * v,
          dest: dst, rev: 0.52, attack: 0.02,
        });
        this._osc({
          type: 'triangle', f0: 1410, f1: 360, dur: 0.36, gain: 0.08 * v,
          dest: dst, rev: 0.55, attack: 0.03,
        });
        this._noise({
          buf: 'pink', dur: 0.34, f0: 2600, f1: 520, type: 'bandpass', q: 2.4,
          gain: 0.14 * v, dest: dst, rev: 0.45, attack: 0.02,
        });
        break;
      }

      case 'jumpjet': {
        // Organic thruster burst + compact turbine spool
        this._noise({
          buf: 'pink', dur: 0.42, f0: 1500, f1: 360, type: 'bandpass', q: 1.1,
          gain: 0.30 * v, dest: dst, rev: 0.28, attack: 0.02,
        });
        this._noise({
          buf: 'brown', dur: 0.36, f0: 460, f1: 160, type: 'lowpass', q: 0.9,
          gain: 0.24 * v, dest: dst, attack: 0.02,
        });
        this._osc({
          type: 'triangle', f0: 240, f1: 540, dur: 0.28, gain: 0.11 * v,
          dest: dst, rev: 0.20, attack: 0.02,
        });
        break;
      }

      case 'scan': {
        // GDI orbital radar scan harmonic sonar sweep
        this._osc({
          type: 'sine', f0: 1318.51, f1: 880, dur: 0.38, gain: 0.16 * v,
          dest: dst, rev: 0.58, attack: 0.008,
        });
        this._osc({
          type: 'sine', f0: 1760, f1: 1318.51, dur: 0.44, gain: 0.11 * v,
          dest: dst, rev: 0.62, attack: 0.01, delay: 0.17,
        });
        break;
      }

      // ================== ICONIC EVA / CABAL TACTICAL STINGERS ==================
      case 'ready': {
        // Iconic EVA/CABAL tactical completion telemetry chime
        if (this.faction === 'nod') {
          // Dark crimson Nod harmonic drone chime (C#4 -> G#4)
          this._osc({ type: 'triangle', f0: 277.18, f1: 277.18, dur: 0.28, gain: 0.15 * v, dest: dst, rev: 0.38, attack: 0.008 });
          this._osc({ type: 'sine', f0: 415.30, f1: 415.30, dur: 0.26, gain: 0.15 * v, dest: dst, rev: 0.42, attack: 0.008, delay: 0.085 });
          this._osc({ type: 'sine', f0: 554.37, f1: 554.37, dur: 0.30, gain: 0.11 * v, dest: dst, rev: 0.45, attack: 0.01, delay: 0.165 });
        } else {
          // Crisp GDI EVA harmonic telemetry chime (D5 -> A5)
          this._osc({ type: 'sine', f0: 587.33, f1: 587.33, dur: 0.14, gain: 0.15 * v, dest: dst, rev: 0.35, attack: 0.005 });
          this._osc({ type: 'sine', f0: 880.0, f1: 880.0, dur: 0.26, gain: 0.16 * v, dest: dst, rev: 0.42, attack: 0.005, delay: 0.085 });
          this._osc({ type: 'triangle', f0: 440.0, f1: 440.0, dur: 0.24, gain: 0.07 * v, dest: dst, rev: 0.35, attack: 0.008, delay: 0.085 });
        }
        break;
      }

      case 'evaOnline': {
        // Match-start battlefield control initialization motif
        const notes = this.faction === 'nod'
          ? [277.18, 329.63, 415.30, 554.37]
          : [440.0, 587.33, 659.25, 880.0];
        notes.forEach((f, i) => {
          this._osc({
            type: i === 0 ? 'triangle' : 'sine', f0: f, f1: f, dur: 0.32,
            gain: 0.13 * v, dest: dst, rev: 0.48, attack: 0.01, delay: i * 0.075,
          });
        });
        break;
      }

      case 'evaAlert': {
        // Non-combat tactical advisory chime (low funds / silos needed / cooldown)
        const fA = this.faction === 'nod' ? 415.30 : 523.25;
        const fB = this.faction === 'nod' ? 311.13 : 392.0;
        this._osc({ type: 'triangle', f0: fA, f1: fA, dur: 0.11, gain: 0.14 * v, dest: dst, rev: 0.28, attack: 0.006 });
        this._osc({ type: 'triangle', f0: fB, f1: fB, dur: 0.18, gain: 0.14 * v, dest: dst, rev: 0.32, attack: 0.006, delay: 0.10 });
        break;
      }

      case 'alert': {
        // Urgent C&C tactical warning klaxon (Base / Harvester under attack)
        const isNod = this.faction === 'nod';
        [0, 0.17].forEach((dly) => {
          this._osc({
            type: 'sawtooth', f0: isNod ? 554.37 : 659.25, f1: isNod ? 369.99 : 440.0,
            dur: 0.14, gain: 0.16 * v, dest: dst, rev: 0.32, attack: 0.008, delay: dly,
            filterType: 'bandpass', filterF0: 1450, filterF1: 720, filterQ: 2.0,
          });
          this._osc({
            type: 'sine', f0: isNod ? 277.18 : 329.63, f1: isNod ? 207.65 : 220.0,
            dur: 0.14, gain: 0.12 * v, dest: dst, rev: 0.25, attack: 0.008, delay: dly,
          });
        });
        break;
      }

      case 'evaSuperReady': {
        // High-priority superweapon armed stinger
        const notes = this.faction === 'nod' ? [277.18, 415.30, 554.37] : [293.66, 440.0, 587.33];
        this._osc({ type: 'sine', f0: 95, f1: 42, dur: 0.42, gain: 0.30 * v, dest: dst, rev: 0.35, attack: 0.01 });
        notes.forEach((f, i) => {
          this._osc({
            type: 'triangle', f0: f, f1: f, dur: 0.44, gain: 0.16 * v,
            dest: dst, rev: 0.55, attack: 0.012, delay: i * 0.09,
          });
        });
        break;
      }

      case 'evaSuperLaunch': {
        // Critical superweapon detected strategic alarm
        [0, 0.22, 0.44].forEach((dly) => {
          this._osc({
            type: 'sawtooth', f0: 622.25, f1: 415.30, dur: 0.18, gain: 0.18 * v,
            dest: dst, rev: 0.42, attack: 0.01, delay: dly,
            filterType: 'lowpass', filterF0: 1650, filterF1: 640, filterQ: 2.2,
          });
        });
        break;
      }

      case 'victory': {
        // Cinematic heroic victory fanfare
        [293.66, 369.99, 440.0, 587.33].forEach((freq, i) => {
          this._osc({
            type: 'triangle', f0: freq, f1: freq, dur: 0.72, gain: 0.20 * v,
            dest: this.sfxBus, rev: 0.62, attack: 0.02, delay: i * 0.12,
          });
          this._osc({
            type: 'sawtooth', f0: freq * 0.5, f1: freq * 0.5, dur: 0.68, gain: 0.11 * v,
            dest: this.sfxBus, rev: 0.55, attack: 0.025, delay: i * 0.12,
            filterType: 'lowpass', filterF0: 1350, filterF1: 580, filterQ: 1.5,
          });
        });
        break;
      }

      case 'defeat': {
        // Somber low-brass defeat chord descent
        [293.66, 261.63, 220.0, 146.83].forEach((freq, i) => {
          this._osc({
            type: 'sawtooth', f0: freq, f1: freq * 0.985, dur: 0.78, gain: 0.15 * v,
            dest: this.sfxBus, rev: 0.68, attack: 0.03, delay: i * 0.18,
            filterType: 'lowpass', filterF0: 900, filterF1: 240, filterQ: 1.4,
          });
        });
        break;
      }

      default: {
        // Warm tactile telemetry fallback (never a raw beep)
        this._osc({
          type: 'sine', f0: 587.33, f1: 440, dur: 0.08, gain: 0.10 * v,
          dest: dst, rev: 0.18, attack: 0.005,
        });
        break;
      }
    }
  }

  // --------------------------------------------------------------------------
  // 10x TACTICAL UNIT RADIO COMMS & MECHANICAL FOLEY (ZERO ROBOTIC TTS!)
  // --------------------------------------------------------------------------
  playBark(faction, unitType, action = 'select') {
    if (!this.ready || this.muted || !this.voiceEnabled || this.paused || !this.ctx) return;
    if (this.volumes.voice <= 0.01) return;
    if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
      this.ctx.resume().catch(() => {});
    }

    const now = nowSec();
    if (now - this._lastBarkAt < BARK_COOLDOWN_SEC) return;
    this._lastBarkAt = now;
    this._barkSeq = (this._barkSeq + 1) % 3;

    const fac = faction === 'nod' || (typeof unitType === 'string' && unitType.startsWith('nod_')) ? 'nod' : 'gdi';
    const isNod = fac === 'nod';
    const act = action === 'move' || action === 'attack' || action === 'ability' ? action : 'select';
    const arch = classifyUnitArchetype(unitType);

    const dst = this.voiceBus || this.voiceGain || this.sfxBus;
    const v = 0.92;
    // Slight organic pitch variation across repeated orders so unit responses feel alive
    const varMul = 0.97 + this._barkSeq * 0.03;
    const facPitch = isNod ? 0.88 : 1.0;

    // Helper: Encrypted tactical 2-note radio comm chirp tailored to action & faction
    const playCommChirp = (baseFreq, gainScale = 1, delay = 0.025) => {
      const f1 = baseFreq * facPitch * varMul;
      if (act === 'select') {
        // Welcoming ascending 2-note ready confirmation
        this._osc({ type: 'sine', f0: f1, f1: f1, dur: 0.048, gain: 0.11 * gainScale * v, dest: dst, rev: 0.22, attack: 0.003, delay });
        this._osc({ type: 'sine', f0: f1 * 1.25, f1: f1 * 1.25, dur: 0.068, gain: 0.12 * gainScale * v, dest: dst, rev: 0.25, attack: 0.003, delay: delay + 0.048 });
      } else if (act === 'move') {
        // Snappy crisp double-acknowledge cadence
        this._osc({ type: 'sine', f0: f1 * 1.12, f1: f1 * 1.12, dur: 0.042, gain: 0.11 * gainScale * v, dest: dst, rev: 0.18, attack: 0.002, delay });
        this._osc({ type: 'triangle', f0: f1 * 1.33, f1: f1 * 1.33, dur: 0.055, gain: 0.10 * gainScale * v, dest: dst, rev: 0.20, attack: 0.002, delay: delay + 0.044 });
      } else if (act === 'attack') {
        // Assertive aggressive target-lock cadence (sharp upward + bold lock)
        this._osc({ type: 'triangle', f0: f1 * 1.18, f1: f1 * 1.18, dur: 0.038, gain: 0.12 * gainScale * v, dest: dst, rev: 0.22, attack: 0.002, delay });
        this._osc({ type: 'triangle', f0: f1 * 1.50, f1: f1 * 1.50, dur: 0.042, gain: 0.13 * gainScale * v, dest: dst, rev: 0.24, attack: 0.002, delay: delay + 0.042 });
        this._osc({ type: 'sine', f0: f1 * 1.50, f1: f1 * 1.48, dur: 0.075, gain: 0.11 * gainScale * v, dest: dst, rev: 0.28, attack: 0.002, delay: delay + 0.088 });
      } else {
        // Ability: sleek 3-step tactical telemetry activation
        this._osc({ type: 'sine', f0: f1, f1: f1 * 1.2, dur: 0.05, gain: 0.11 * gainScale * v, dest: dst, rev: 0.25, attack: 0.003, delay });
        this._osc({ type: 'sine', f0: f1 * 1.5, f1: f1 * 1.5, dur: 0.08, gain: 0.12 * gainScale * v, dest: dst, rev: 0.30, attack: 0.003, delay: delay + 0.055 });
      }
    };

    // Helper: Crisp military walkie-talkie push-to-talk squelch
    const playSquelch = (gainScale = 1, delay = 0) => {
      this._noise({
        buf: 'white', dur: 0.028, f0: isNod ? 1950 : 2650, f1: isNod ? 860 : 1250,
        type: 'bandpass', q: 2.8, gain: 0.095 * gainScale * v, dest: dst, attack: 0.002, delay,
      });
    };

    switch (arch) {
      case 'infantry': {
        // Walkie-talkie squelch + encrypted 2-note comm chirp + subtle rifle bolt/gear click
        playSquelch(1.0, 0);
        playCommChirp(isNod ? 760 : 880, 1.0, 0.022);
        // Subtle metallic rifle bolt / gear click
        if (act === 'attack' || act === 'select') {
          this._noise({
            buf: 'white', dur: 0.014, f0: 4400 * varMul, f1: 1900, type: 'bandpass', q: 2.4,
            gain: 0.085 * v, dest: dst, attack: 0.001, delay: 0.048,
          });
          this._osc({
            type: 'triangle', f0: 620, f1: 280, dur: 0.022, gain: 0.07 * v,
            dest: dst, attack: 0.001, delay: 0.058,
          });
        } else {
          // Quick tactical gear rustle
          this._noise({
            buf: 'pink', dur: 0.036, f0: 1500, f1: 600, type: 'bandpass', q: 1.5,
            gain: 0.06 * v, dest: dst, attack: 0.004, delay: 0.04,
          });
        }
        break;
      }

      case 'heavyArmor':
      case 'superHeavyArmor':
      case 'lightVehicle': {
        // Deep diesel engine throttle rev/rumble + hydraulic turret servo click + radio confirm tone
        const isSuper = arch === 'superHeavyArmor';
        const isLight = arch === 'lightVehicle';
        const engF0 = isSuper ? 48 : isLight ? 78 : 60;
        const engPeak = act === 'move' || act === 'attack' ? engF0 * 1.48 : engF0 * 1.18;

        // Diesel engine throttle rumble (filtered brown noise + low warm pulse)
        this._noise({
          buf: 'brown', dur: isSuper ? 0.26 : 0.19, f0: isSuper ? 220 : 320, f1: isSuper ? 120 : 175,
          type: 'lowpass', q: 1.4, gain: (isSuper ? 0.28 : 0.21) * v, dest: dst, rev: 0.14, attack: 0.02,
        });
        this._osc({
          type: 'sawtooth', f0: engF0, f1: engPeak, dur: isSuper ? 0.22 : 0.16,
          gain: (isSuper ? 0.15 : 0.12) * v, dest: dst, rev: 0.10, attack: 0.018,
          dist: this.curveTape, filterType: 'lowpass', filterF0: isSuper ? 185 : 270, filterF1: 110, filterQ: 1.8,
        });
        // Heavy hydraulic turret servo click
        this._osc({
          type: 'triangle', f0: isSuper ? 340 : 460, f1: isSuper ? 160 : 220, dur: 0.042,
          gain: 0.11 * v, dest: dst, attack: 0.003, delay: 0.02,
        });
        this._noise({
          buf: 'white', dur: 0.018, f0: 2400, f1: 950, type: 'bandpass', q: 2.2,
          gain: 0.07 * v, dest: dst, attack: 0.002, delay: 0.022,
        });
        // Radio confirm tone
        playSquelch(0.75, 0.01);
        playCommChirp(isSuper ? 540 : isLight ? 780 : 640, 0.92, 0.036);
        break;
      }

      case 'walker': {
        // Resonant metallic hydraulic servo groan + heavy mech bass thrum + deep radio lock
        this._osc({
          type: 'sine', f0: 72, f1: 36, dur: 0.26, gain: 0.30 * v,
          dest: dst, rev: 0.24, attack: 0.01, dist: this.curveTape,
        });
        // Hydraulic servo groan (smooth sweeping filtered low-mid harmonic)
        this._osc({
          type: 'sawtooth', f0: act === 'attack' ? 195 : 155, f1: act === 'move' ? 245 : 118,
          dur: 0.24, gain: 0.13 * v, dest: dst, rev: 0.28, attack: 0.025, delay: 0.015,
          filterType: 'bandpass', filterF0: 480, filterF1: 290, filterQ: 4.0,
        });
        this._noise({
          buf: 'pink', dur: 0.14, f0: 1200, f1: 420, type: 'bandpass', q: 2.6,
          gain: 0.09 * v, dest: dst, rev: 0.22, attack: 0.012, delay: 0.02,
        });
        playCommChirp(490, 0.95, 0.048);
        break;
      }

      case 'aircraft':
      case 'stealthAir': {
        // Crisp VTOL turbine spool whistle + avionics radar lock double-beep
        const isStealthAir = arch === 'stealthAir';
        this._noise({
          buf: 'pink', dur: 0.24, f0: 1100 * varMul, f1: act === 'move' ? 2600 : 1850,
          type: 'bandpass', q: 2.2, gain: (isStealthAir ? 0.12 : 0.18) * v, dest: dst, rev: 0.26, attack: 0.025,
        });
        this._osc({
          type: 'sine', f0: 540 * varMul, f1: act === 'attack' ? 1180 : 920, dur: 0.20,
          gain: (isStealthAir ? 0.07 : 0.10) * v, dest: dst, rev: 0.28, attack: 0.022,
        });
        // Avionics HUD radar double-beep
        const avBase = isNod ? 1046.5 : 1174.66;
        this._osc({ type: 'sine', f0: avBase, f1: avBase, dur: 0.036, gain: 0.11 * v, dest: dst, rev: 0.20, attack: 0.002, delay: 0.03 });
        this._osc({
          type: 'sine',
          f0: act === 'attack' ? avBase * 1.33 : avBase * 1.18,
          f1: act === 'attack' ? avBase * 1.33 : avBase * 1.18,
          dur: 0.055, gain: 0.12 * v, dest: dst, rev: 0.24, attack: 0.002, delay: 0.078,
        });
        if (isStealthAir) {
          this._osc({ type: 'sine', f0: 760, f1: 310, dur: 0.22, gain: 0.09 * v, dest: dst, rev: 0.42, attack: 0.02, delay: 0.02 });
        }
        break;
      }

      case 'stealth': {
        // Sleek phase-cloak harmonic shimmer + hushed covert comm blip
        this._osc({
          type: 'sine', f0: 840 * varMul, f1: 340, dur: 0.24, gain: 0.13 * v,
          dest: dst, rev: 0.44, attack: 0.018,
        });
        this._osc({
          type: 'triangle', f0: 1260 * varMul, f1: 510, dur: 0.20, gain: 0.06 * v,
          dest: dst, rev: 0.46, attack: 0.022,
        });
        this._noise({
          buf: 'pink', dur: 0.16, f0: 2400, f1: 680, type: 'bandpass', q: 2.8,
          gain: 0.07 * v, dest: dst, rev: 0.35, attack: 0.015,
        });
        // Quiet covert comm blip
        playCommChirp(isNod ? 680 : 740, 0.72, 0.042);
        break;
      }

      case 'harvester': {
        // Heavy industrial hydraulic clunk + Tiberium mining resonator hum + radio confirm
        this._osc({
          type: 'sine', f0: 128, f1: 48, dur: 0.14, gain: 0.26 * v,
          dest: dst, rev: 0.18, attack: 0.004, dist: this.curveTape,
        });
        this._noise({
          buf: 'brown', dur: 0.12, f0: 340, f1: 110, type: 'lowpass', q: 1.2,
          gain: 0.18 * v, dest: dst, attack: 0.006,
        });
        // Mining resonator hum
        this._osc({
          type: 'triangle', f0: 220 * varMul, f1: 245 * varMul, dur: 0.20, gain: 0.10 * v,
          dest: dst, rev: 0.28, attack: 0.02, delay: 0.03,
        });
        playCommChirp(587.33, 0.85, 0.045);
        break;
      }
    }
  }

  // --------------------------------------------------------------------------
  // STRATEGIC EVA / CABAL VOICE (Opt-In High-Quality Speech, Default OFF)
  // --------------------------------------------------------------------------
  _initSpeechVoices() {
    if (typeof window === 'undefined' || typeof speechSynthesis === 'undefined') return;
    this._pickVoices();
    try {
      if ('onvoiceschanged' in speechSynthesis) {
        speechSynthesis.onvoiceschanged = () => this._pickVoices();
      }
    } catch (_err) {}
  }

  _pickVoices() {
    if (typeof speechSynthesis === 'undefined' || !speechSynthesis.getVoices) return;
    let voices = [];
    try {
      voices = speechSynthesis.getVoices() || [];
    } catch (_err) {
      return;
    }
    if (!voices.length) return;
    this._voicesLoaded = true;

    // Strictly filter out robotic/novelty/low-quality voices
    const enVoices = voices.filter(
      (v) => /^en/i.test(v.lang || '') && !/(espeak|festival|whisper|zarvox|trinoids|boing|bubbles|cellos|bad news|good news|hysterical|albert|bahh|bells|fred)/i.test(v.name || '')
    );
    const pool = enVoices.length ? enVoices : voices;

    // Prefer modern neural/natural OS & cloud voices
    this._evaVoiceGdi =
      pool.find((v) => /(Natural|Neural|Online|Aria|Jenny|Sonia|Samantha|Ava|Allison|Google US English|Google UK English Female|Karen|Moira)/i.test(v.name)) ||
      pool.find((v) => /female/i.test(v.name)) ||
      pool[0] ||
      null;

    this._evaVoiceNod =
      pool.find((v) => /(Natural|Neural|Online).*(Guy|Ryan|Andrew|Brian|Christopher|Eric|Steffan)/i.test(v.name)) ||
      pool.find((v) => /(Daniel|Guy|Ryan|Google UK English Male|Alex|Oliver|Arthur|Microsoft Mark)/i.test(v.name)) ||
      this._evaVoiceGdi;
  }

  _playRadioSquelch(opening = true, faction = this.faction) {
    if (!this.ready || this.muted || !this.ctx || this.ctx.state !== 'running') return;
    if (this.volumes.voice <= 0.01) return;
    try {
      const ctx = this.ctx;
      const t0 = ctx.currentTime;
      const isNod = faction === 'nod';
      const vScale = clamp(this.volumes.voice, 0, 1);

      // Subtle military PTT radio tone blip (GDI crisp tactical chirp; Nod sinister low synth click)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isNod ? 'sawtooth' : 'sine';
      const fStart = opening ? (isNod ? 920 : 1840) : (isNod ? 620 : 1320);
      const fEnd = opening ? (isNod ? 680 : 2360) : (isNod ? 440 : 980);
      osc.frequency.setValueAtTime(fStart, t0);
      osc.frequency.exponentialRampToValueAtTime(fEnd, t0 + 0.042);

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.055 * vScale, t0 + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.052);

      const dest = this.voiceBus || this.sfxBus || ctx.destination;
      osc.connect(gain);
      gain.connect(dest);
      osc.onended = () => {
        try { osc.disconnect(); gain.disconnect(); } catch (_e) {}
      };
      osc.start(t0);
      osc.stop(t0 + 0.056);
    } catch (_err) {}
  }

  _setVoiceDuck(active) {
    if (!this.ctx || !this.musicGain) return;
    try {
      const t = this.ctx.currentTime;
      const target = active ? this.volumes.music * 0.65 : this.volumes.music;
      this.musicGain.gain.setTargetAtTime(Math.max(0.0001, target), t, active ? 0.06 : 0.25);
    } catch (_err) {}
  }

  speak(text, faction = this.faction, dedupKey = text, minGapSec = 4.5) {
    if (!text || this.muted || !this.voiceEnabled || this.paused) return;
    if (this.volumes.voice <= 0.01) return;

    // EVA/CABAL tactical voice announcements (ON by default; toggleable in Settings)
    if (!this.evaSpeech) return;
    if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;

    const now = nowSec();
    const key = dedupKey || text;
    if (this._lastSpeakKey[key] !== undefined && now - this._lastSpeakKey[key] < minGapSec) {
      return;
    }
    if (now - this._lastSpeakAny < 1.6) {
      return;
    }

    this._lastSpeakKey[key] = now;
    this._lastSpeakAny = now;

    try {
      if (!this._voicesLoaded) this._pickVoices();
      const fac = faction === 'nod' ? 'nod' : 'gdi';

      if (speechSynthesis.speaking) {
        speechSynthesis.cancel();
      }
      const utter = new SpeechSynthesisUtterance(String(text));
      const vScale = clamp(this.volumes.voice, 0, 1);

      // Keep pitch & rate natural with faction radio identity
      if (fac === 'nod') {
        if (this._evaVoiceNod) utter.voice = this._evaVoiceNod;
        utter.rate = 0.94;
        utter.pitch = 0.82;
        utter.volume = clamp(0.88 * vScale, 0, 1);
      } else {
        if (this._evaVoiceGdi) utter.voice = this._evaVoiceGdi;
        utter.rate = 1.03;
        utter.pitch = 1.04;
        utter.volume = clamp(0.86 * vScale, 0, 1);
      }

      // Opening military radio squelch + smooth music ducking (with guaranteed failsafe unduck!)
      this._playRadioSquelch(true, fac);
      this._setVoiceDuck(true);
      if (this._duckFailsafe) clearTimeout(this._duckFailsafe);
      const releaseDuck = () => {
        if (this._duckFailsafe) {
          clearTimeout(this._duckFailsafe);
          this._duckFailsafe = null;
        }
        this._setVoiceDuck(false);
        this._playRadioSquelch(false, fac);
      };
      utter.onend = releaseDuck;
      utter.onerror = releaseDuck;
      this._duckFailsafe = setTimeout(() => {
        this._duckFailsafe = null;
        this._setVoiceDuck(false);
      }, 4500);

      speechSynthesis.speak(utter);
    } catch (_err) {
      this._setVoiceDuck(false);
    }
  }

  // --------------------------------------------------------------------------
  // DYNAMIC LAYERED C&C 3 SOUNDTRACK SEQUENCER & COMBAT CROSSFADE
  // --------------------------------------------------------------------------
  _boostCombat(amount) {
    this.combatHeat = clamp(this.combatHeat + amount, 0, 1);
    this.quietTimer = 0;
  }

  update(dt) {
    if (!this.ready || this.muted || this.paused || this._matchEnded || !this.ctx) return;
    if (this.ctx.state !== 'running') return;
    const clampedDt = clamp(dt || 0, 0, 0.1);

    // Track quiet time & smoothly crossfade combat layer back down after ~10s of quiet
    this.quietTimer += clampedDt;
    if (this.quietTimer < 10.0) {
      if (this.quietTimer > 4.0) {
        this.combatHeat = Math.max(0.25, this.combatHeat - clampedDt * 0.055);
      }
    } else {
      this.combatHeat = damp(this.combatHeat, 0, 0.45, clampedDt);
      if (this.combatHeat < 0.01) this.combatHeat = 0;
    }

    const rising = this.combatHeat > this.combatIntensity;
    this.combatIntensity = damp(this.combatIntensity, this.combatHeat, rising ? 1.85 : 0.42, clampedDt);

    // Smooth crossfade between Recon/Ambient layer and Combat layer
    const t = this.ctx.currentTime;
    const ci = this.combatIntensity;
    if (this.reconBus && this.combatBus) {
      this.reconBus.gain.setTargetAtTime(lerp(0.92, 0.34, ci), t, 0.14);
      this.combatBus.gain.setTargetAtTime(Math.max(0.0001, ci), t, 0.14);
    }

    // Advance 16th-note industrial step sequencer
    const tr = SOUNDTRACKS[this.faction] || SOUNDTRACKS.gdi;
    const bpm = lerp(tr.bpmCalm, tr.bpmCombat, ci);
    const stepDur = 60 / bpm / 4;

    this._stepTimer -= clampedDt;
    if (this._stepTimer <= 0) {
      this._stepTimer = Math.max(0.05, this._stepTimer + stepDur);
      this._triggerMusicStep(tr, stepDur, ci);
      this._stepIndex = (this._stepIndex + 1) % 16;
      if (this._stepIndex === 0) {
        this._barIndex = (this._barIndex + 1) % 8;
      }
    }
  }

  _triggerMusicStep(tr, stepDur, ci) {
    const step = this._stepIndex;
    const bar = this._barIndex;
    const isNod = this.faction === 'nod';

    // --------------------------------------------------------
    // LAYER 1: RECON / AMBIENT (Atmospheric Synth Strings/Pads + Dark Pulse)
    // --------------------------------------------------------
    // Lush dark synth strings pad swell on every 2nd bar during recon
    if (step === 0 && bar % 2 === 0 && ci < 0.72) {
      const padAmp = 0.048 * (1 - ci * 0.65);
      const chord = tr.dronePadChord;
      for (let i = 0; i < chord.length; i++) {
        this._osc({
          type: 'sawtooth',
          f0: chord[i],
          f1: chord[i] * 0.998,
          dur: stepDur * 26,
          gain: padAmp,
          dest: this.reconBus,
          rev: 0.62,
          attack: 0.45,
          detune: i % 2 === 0 ? -7 : 7,
          filterType: 'lowpass',
          filterF0: isNod ? 560 : 720,
          filterF1: 280,
          filterQ: 1.2,
        });
      }
    }

    // Warm dark recon arpeggio pulse
    const arpFreq = tr.arp[step];
    if (arpFreq > 0) {
      const arpAccent = step % 4 === 0 ? 1.0 : 0.62;
      this._osc({
        type: isNod ? 'sawtooth' : 'triangle',
        f0: arpFreq,
        f1: arpFreq,
        dur: stepDur * 1.35,
        gain: 0.08 * arpAccent,
        dest: this.reconBus,
        rev: 0.36,
        attack: 0.012,
        filterType: 'lowpass',
        filterF0: isNod ? 820 : 1080,
        filterF1: 280,
        filterQ: isNod ? 2.4 : 1.6,
      });
    }

    // Sparse atmospheric radar sonar shimmer during Recon
    if (step === 0 && bar % 2 === 1 && ci < 0.62) {
      const sf = tr.sonarFreqs[(bar >> 1) % tr.sonarFreqs.length];
      this._osc({
        type: 'sine',
        f0: sf,
        f1: sf,
        dur: 0.62,
        gain: 0.042 * (1 - ci * 0.7),
        dest: this.reconBus,
        rev: 0.72,
        attack: 0.012,
      });
    }

    // Subtle deep recon heartbeat sub-thump
    if ((step === 0 || step === 8) && ci < 0.55) {
      this._osc({
        type: 'sine',
        f0: 66,
        f1: 34,
        dur: 0.22,
        gain: 0.14 * (1 - ci * 0.5),
        dest: this.reconBus,
        rev: 0.14,
        attack: 0.008,
      });
    }

    // --------------------------------------------------------
    // LAYER 2: COMBAT GROOVE (Warm Analog Bass, Punchy Drums, Orchestral-Synth Brass)
    // --------------------------------------------------------
    if (ci < 0.03) return;

    // 1) Warm Analog-Modeled Palm-Muted Driving Bass Riff (cutoff 450-1100Hz — gritty, NEVER harsh!)
    const bassFreq = tr.bass[step];
    if (bassFreq > 0) {
      const isAccent = step % 4 === 0;
      const accent = isAccent ? 1.0 : 0.74;
      const fStart = isAccent ? (isNod ? 1080 : 960) : (isNod ? 720 : 620);
      const fEnd = isAccent ? 320 : 250;

      this._osc({
        type: 'sawtooth',
        f0: bassFreq,
        f1: bassFreq,
        dur: stepDur * 1.08,
        gain: 0.23 * accent,
        dest: this.combatBus,
        rev: 0.10,
        attack: 0.005,
        detune: -5,
        dist: this.curveTape,
        filterType: 'lowpass',
        filterF0: fStart,
        filterF1: fEnd,
        filterQ: isNod ? 2.6 : 2.1,
      });
      // Slight detuned analog double for studio width & thickness
      this._osc({
        type: 'sawtooth',
        f0: bassFreq,
        f1: bassFreq,
        dur: stepDur * 1.02,
        gain: 0.11 * accent,
        dest: this.combatBus,
        attack: 0.006,
        detune: 6,
        filterType: 'lowpass',
        filterF0: fStart * 0.85,
        filterF1: fEnd,
        filterQ: 1.6,
      });
      // Clean sub-bass sine anchor on accents
      if (isAccent) {
        this._osc({
          type: 'sine',
          f0: bassFreq,
          f1: bassFreq * 0.99,
          dur: stepDur * 1.35,
          gain: 0.20,
          dest: this.combatBus,
          attack: 0.004,
        });
      }
    }

    // 2) Warm, Punchy Studio Industrial Drum Kit
    const kickVel = tr.kick[step];
    if (kickVel > 0) {
      // Pitch-enveloped acoustic/808 kick (145->42Hz) + warm tape glue
      this._osc({
        type: 'sine',
        f0: isNod ? 148 : 142,
        f1: 42,
        dur: 0.165,
        gain: 0.36 * kickVel,
        dest: this.combatBus,
        attack: 0.002,
        dist: this.curveTape,
      });
      // Tight beater click transient so kick cuts cleanly through combat
      this._noise({
        buf: 'white',
        dur: 0.015,
        f0: 2600,
        f1: 950,
        type: 'bandpass',
        q: 1.4,
        gain: 0.11 * kickVel,
        dest: this.combatBus,
        attack: 0.001,
      });
    }

    const snareVel = tr.snare[step];
    if (snareVel > 0) {
      // Layered tight snare: 200Hz shell body + filtered crisp wire snap
      this._osc({
        type: 'triangle',
        f0: isNod ? 210 : 198,
        f1: 112,
        dur: 0.09,
        gain: 0.21 * snareVel,
        dest: this.combatBus,
        attack: 0.002,
        dist: this.curveTape,
      });
      this._noise({
        buf: 'pink',
        dur: 0.14,
        f0: isNod ? 2100 : 1850,
        f1: 520,
        type: 'bandpass',
        q: 0.95,
        gain: 0.24 * snareVel,
        dest: this.combatBus,
        rev: 0.28,
        attack: 0.002,
        dist: this.curveTape,
      });
      this._noise({
        buf: 'white',
        dur: 0.055,
        f0: 4200,
        f1: 1900,
        type: 'highpass',
        q: 1.0,
        gain: 0.10 * snareVel,
        dest: this.combatBus,
        rev: 0.22,
        attack: 0.0015,
      });
    }

    const hatVel = tr.hat[step];
    if (hatVel > 0) {
      const openHat = step === 14 || step === 7;
      this._noise({
        buf: 'white',
        dur: openHat ? 0.095 : 0.028,
        f0: isNod ? 7400 : 6600,
        f1: 4200,
        type: 'highpass',
        q: 1.2,
        gain: 0.068 * hatVel,
        dest: this.combatBus,
        rev: openHat ? 0.12 : 0,
        attack: 0.0015,
      });
    }

    const clangVel = tr.clang[step];
    if (clangVel > 0 && ci > 0.35 && bar % 2 === 0) {
      // Filtered industrial metallic percussive hit (clean metallic shimmer, zero square buzz)
      const baseClang = isNod ? 415 : 466;
      this._osc({
        type: 'triangle',
        f0: baseClang,
        f1: baseClang * 0.97,
        dur: 0.16,
        gain: 0.07 * clangVel,
        dest: this.combatBus,
        rev: 0.42,
        attack: 0.002,
        filterType: 'bandpass',
        filterF0: 1800,
        filterF1: 950,
        filterQ: 3.5,
      });
      this._noise({
        buf: 'white',
        dur: 0.075,
        f0: 3200,
        f1: 1400,
        type: 'bandpass',
        q: 4.0,
        gain: 0.07 * clangVel,
        dest: this.combatBus,
        rev: 0.40,
        attack: 0.002,
      });
    }

    // 3) Warm Brassy Orchestral-Synth Lead Stabs (enters when combatIntensity > 0.28)
    if (ci > 0.28) {
      const leadIdx = (bar % 2) * 16 + step;
      const leadFreq = tr.lead[leadIdx];
      if (leadFreq > 0) {
        const leadAmp = clamp((ci - 0.22) / 0.78, 0.15, 1.0);
        this._osc({
          type: 'sawtooth',
          f0: leadFreq,
          f1: leadFreq,
          dur: stepDur * 2.1,
          gain: 0.12 * leadAmp,
          dest: this.combatBus,
          rev: 0.36,
          attack: 0.022,
          detune: -8,
          dist: this.curveTape,
          filterType: 'lowpass',
          filterF0: isNod ? 1750 : 2100,
          filterF1: 460,
          filterQ: 1.8,
        });
        this._osc({
          type: 'sawtooth',
          f0: leadFreq * 1.498, // Power-chord fifth harmony
          f1: leadFreq * 1.498,
          dur: stepDur * 1.85,
          gain: 0.068 * leadAmp,
          dest: this.combatBus,
          rev: 0.34,
          attack: 0.026,
          detune: 8,
          filterType: 'lowpass',
          filterF0: 1650,
          filterF1: 420,
          filterQ: 1.5,
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // Automatic EventBus Wiring (Full Interface Preserved)
  // --------------------------------------------------------------------------
  _wireBusEvents() {
    if (!this.bus || typeof this.bus.on !== 'function') return;
    const on = (event, fn) => {
      const unsub = this.bus.on(event, fn);
      if (typeof unsub === 'function') this._unsubs.push(unsub);
    };

    on('match:start', (payload) => {
      const st = payload && payload.state;
      if (st && st.teams && st.teams[st.playerTeam]) {
        this.setFaction(st.teams[st.playerTeam].faction);
      }
      this._matchEnded = false;
      this.combatHeat = 0;
      this.combatIntensity = 0;
      this.quietTimer = 12;
      if (this.ctx && this.musicBus) {
        const t = this.ctx.currentTime;
        this.musicBus.gain.setTargetAtTime(0.36, t, 0.25);
      }
    });

    on('match:end', (payload) => {
      if (!payload) return;
      this._matchEnded = true;
      this.combatHeat = 0;
      this.combatIntensity = 0;
      this.quietTimer = 20;
      if (this.ctx) {
        const t = this.ctx.currentTime;
        if (this.combatBus) this.combatBus.gain.setTargetAtTime(0.0001, t, 0.15);
        if (this.musicBus) this.musicBus.gain.setTargetAtTime(0.08, t, 0.4);
      }
      const won = payload.winnerTeam === 0;
      this.play(won ? 'victory' : 'defeat', null, null, 1.0);
      this.speak(
        won ? 'Battle control terminated. Mission accomplished.' : 'Battle control terminated. Mission failed.',
        this.faction,
        'match_end',
        10
      );
    });

    on('weapon:fired', (e) => {
      if (!e) return;
      const wpn = e.wpn || 'gun';
      const heavy =
        wpn === 'cannon' ||
        wpn === 'railgun' ||
        wpn === 'obelisk' ||
        wpn === 'sonic' ||
        wpn === 'artillery' ||
        wpn === 'epic' ||
        wpn === 'bomb';
      this._boostCombat(heavy ? 0.24 : 0.14);
      const gain = e.heroic ? 1.14 : 1.0;
      this.play(wpn, e.sx, e.sz, gain);
    });

    on('projectile:impact', (e) => {
      if (!e) return;
      this._boostCombat(0.12);
      if (e.blueTib) {
        this.play('tibExplosion', e.x, e.z, 1.05);
      } else if (e.wpn === 'bomb' || e.wpn === 'artillery' || e.wpn === 'epic' || (e.splash && e.splash >= 4.0)) {
        this.play('explosionBig', e.x, e.z, 0.92);
      } else if (e.wpn === 'cannon' || e.wpn === 'rocket' || e.wpn === 'grenade' || (e.splash && e.splash > 0)) {
        this.play('explosionSmall', e.x, e.z, 0.80);
      }
    });

    on('unit:killed', (e) => {
      if (!e || !e.unit) return;
      this._boostCombat(0.28);
      const u = e.unit;
      const spec = u.spec || {};
      if (spec.epic || spec.leavesHusk || (u.maxHp && u.maxHp >= 2200)) {
        this.play('explosionBig', u.x, u.z, 1.12);
      } else if (u.armor === 'heavy' || u.armor === 'light' || u.armor === 'air') {
        this.play('explosionSmall', u.x, u.z, 0.95);
      } else if (e.crushed) {
        this.play('deploy', u.x, u.z, 0.45);
      } else {
        this.play('explosionSmall', u.x, u.z, 0.35);
      }
    });

    on('unit:promoted', (e) => {
      if (!e || !e.unit) return;
      const isPlayer = e.unit.team === 0;
      this.play('promote', isPlayer ? null : e.unit.x, isPlayer ? null : e.unit.z, isPlayer ? 0.95 : 0.55);
    });

    on('building:placed', (e) => {
      const b = e && e.building;
      this.play('deploy', b ? b.x : null, b ? b.z : null, 1.0);
    });

    on('building:complete', (e) => {
      const b = e && e.building;
      if (!b || b.team === 0) {
        this.play('ready', null, null, 0.95);
      }
    });

    on('building:destroyed', (e) => {
      if (!e || !e.building) return;
      const b = e.building;
      if (e.sold) {
        this.play('sell', b.x, b.z, 0.95);
      } else {
        this._boostCombat(0.42);
        this.play('explosionBig', b.x, b.z, 1.18);
      }
    });

    on('building:captured', (e) => {
      const b = e && e.building;
      this.play('capture', b ? b.x : null, b ? b.z : null, 1.0);
    });

    on('husk:revived', (e) => {
      const target = (e && (e.unit || e.husk)) || null;
      this.play('repair', target ? target.x : null, target ? target.z : null, 1.05);
      this.play('ready', null, null, 0.85);
    });

    on('tib:exploded', (e) => {
      if (!e) return;
      this._boostCombat(0.32);
      this.play('tibExplosion', e.x, e.z, 1.15);
    });

    on('bridge:destroyed', (e) => {
      const br = e && e.bridge;
      this._boostCombat(0.45);
      this.play('explosionBig', br ? br.x : null, br ? br.z : null, 1.25);
    });

    on('bridge:repaired', (e) => {
      const br = e && e.bridge;
      this.play('repair', br ? br.x : null, br ? br.z : null, 1.05);
    });

    on('superweapon:ready', (e) => {
      if (!e || e.team === 0) {
        this.play('evaSuperReady', null, null, 1.05);
      }
    });

    on('superweapon:fired', (e) => {
      const strike = e && e.strike;
      this._boostCombat(1.0);
      const kind = (strike && (strike.kind || strike.type)) || '';
      const isIon = /ion/i.test(kind) || (strike && strike.faction === 'gdi');
      this.play(isIon ? 'ionCharge' : 'nukeLaunch', strike ? strike.x : null, strike ? strike.z : null, 1.2);
    });

    on('superweapon:impact', (e) => {
      const strike = e && e.strike;
      this._boostCombat(1.0);
      const kind = (strike && (strike.kind || strike.type)) || '';
      const isIon = /ion/i.test(kind) || (strike && strike.faction === 'gdi');
      this.play(isIon ? 'ionBlast' : 'nukeBlast', strike ? strike.x : null, strike ? strike.z : null, 1.35);
    });

    on('power:activated', (e) => {
      if (!e) return;
      const id = e.powerId || '';
      if (id === 'gdi_scan') {
        this.play('scan', e.x, e.z, 1.0);
      } else if (id === 'gdi_orca') {
        this._boostCombat(0.45);
        this.play('rocket', e.x, e.z, 1.1);
      } else if (id === 'gdi_droppods') {
        this._boostCombat(0.40);
        this.play('jumpjet', e.x, e.z, 1.1);
        this.play('deploy', e.x, e.z, 0.95);
      } else if (id === 'nod_cloak') {
        this.play('cloak', e.x, e.z, 1.1);
      } else if (id === 'nod_catalyst') {
        this._boostCombat(0.65);
        this.play('tibExplosion', e.x, e.z, 1.2);
      } else if (id === 'nod_vapor') {
        this._boostCombat(0.70);
        this.play('bomb', e.x, e.z, 1.15);
      } else {
        this.play('ready', e.x, e.z, 0.95);
      }
    });

    on('spike:captured', (e) => {
      const sp = e && e.spike;
      this.play('capture', sp ? sp.x : null, sp ? sp.z : null, 0.95);
    });

    on('garrison:cleared', (e) => {
      if (!e) return;
      const gx = e.x ?? (e.garrison && e.garrison.x);
      const gz = e.z ?? (e.garrison && e.garrison.z);
      this.play('explosionSmall', gx, gz, 0.9);
    });

    on('ui:commandMarker', () => {
      this.play('click', null, null, 0.45);
    });

    on('eva:alert', (e) => {
      if (!e) return;
      if (e.team !== undefined && e.team !== null && e.team !== 0) return;

      // Always play an iconic musical C&C tactical stinger first
      if (e.sound) {
        const resolved = SFX_ALIASES[e.sound] || e.sound;
        const centered =
          resolved === 'alert' ||
          resolved === 'ready' ||
          resolved === 'evaOnline' ||
          resolved === 'evaAlert' ||
          resolved === 'evaSuperReady' ||
          resolved === 'evaSuperLaunch' ||
          resolved === 'coin' ||
          resolved === 'cancel' ||
          resolved === 'click' ||
          resolved === 'capture' ||
          resolved === 'promote';
        this.play(resolved, centered ? null : e.x, centered ? null : e.z, 0.95);
      } else if (e.color && /#?(ff|e8|f0|d9|c8)[0-4]/i.test(e.color)) {
        this.play('alert', null, null, 0.88);
      } else {
        this.play('ready', null, null, 0.82);
      }

      // Strategic EVA/CABAL tactical voice announcements (on by default; toggleable in Settings)
      if (e.voice !== false && this.evaSpeech) {
        const rawVoice = typeof e.voice === 'string' && e.voice.length > 0 && !/_/.test(e.voice) ? e.voice : '';
        const line = (typeof e.text === 'string' && e.text.length > 0)
          ? e.text
          : rawVoice || (typeof e.voice === 'string' ? e.voice.replace(/_/g, ' ') : '');
        if (line) {
          this.speak(line, this.faction, e.key || line);
        }
      }
    });

    on('unit:bark', (payload) => {
      if (!payload) return;
      const { faction, unitType, action } = payload;
      this.playBark(faction, unitType, action);
    });

    on('meteor:strike', (ev) => {
      if (!ev) return;
      this.play('explosionBig', ev.x ?? null, ev.z ?? null, 1.0);
      this._boostCombat(0.35);
    });
  }
}
