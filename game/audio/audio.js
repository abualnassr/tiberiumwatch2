// ============================================================================
// TIBERIUM WATCH V2 — Dynamic Web Audio Engine, Positional SFX & EVA/CABAL
// 100% Procedural Web Audio API Synthesis (Zero External Audio Assets)
// ============================================================================
import { clamp, lerp, damp } from '../core/math.js';

// Musical scales & industrial-electronic C&C 3 soundtrack patterns
// GDI: Heroic brassy D-minor industrial (D1=36.71Hz, D2=73.42Hz)
// Nod: Dark ominous C#-Phrygian electronic metal (C#1=34.65Hz, C#2=69.30Hz)
const SOUNDTRACKS = {
  gdi: {
    bpmCalm: 120,
    bpmCombat: 130,
    droneRoot: 36.71,      // D1
    droneFifth: 55.0,      // A1
    droneSub: 73.42,       // D2
    sonarFreqs: [880.0, 1174.66, 659.25, 1046.5], // A5, D6, E5, C6
    // 16-step dark recon arpeggio (D minor tension pulse)
    arp: [
      146.83, 0, 220.0, 174.61, 146.83, 0, 164.81, 0,
      146.83, 0, 220.0, 233.08, 220.0, 0, 174.61, 164.81,
    ],
    // 16-step driving Frank Klepacki synth-rock bassline (D2 root)
    bass: [
      73.42, 73.42, 0, 73.42, 87.31, 73.42, 98.0, 87.31,
      73.42, 73.42, 65.41, 73.42, 55.0, 55.0, 65.41, 73.42,
    ],
    // 32-step heroic brassy lead stabs (2 bars)
    lead: [
      293.66, 0, 0, 293.66, 0, 0, 349.23, 0,
      329.63, 0, 293.66, 0, 220.0, 0, 261.63, 0,
      293.66, 0, 0, 349.23, 0, 0, 392.0, 0,
      349.23, 0, 329.63, 0, 293.66, 0, 0, 0,
    ],
    // Industrial drum patterns (16 steps)
    kick:  [1, 0, 0, 0.7, 0, 0, 0.9, 0, 1, 0, 0.75, 0, 0, 0, 0.8, 0.45],
    snare: [0, 0, 0, 0, 1, 0, 0, 0.3, 0, 0, 0, 0, 1, 0, 0, 0.35],
    hat:   [0.5, 0.85, 0.45, 0.9, 0.55, 0.85, 0.45, 0.95, 0.5, 0.85, 0.45, 0.9, 0.55, 0.85, 0.5, 1.0],
    clang: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.6, 0],
  },
  nod: {
    bpmCalm: 124,
    bpmCombat: 136,
    droneRoot: 34.65,      // C#1
    droneFifth: 51.91,     // G#1
    droneSub: 73.42,       // D2 (ominous Phrygian flat-2nd tension)
    sonarFreqs: [830.61, 880.0, 622.25, 1108.73], // G#5, A5, D#5, C#6
    // 16-step sinister C#-Phrygian recon pulse (C#, D, G#, E)
    arp: [
      138.59, 0, 146.83, 138.59, 0, 103.83, 138.59, 0,
      164.81, 146.83, 138.59, 0, 123.47, 138.59, 146.83, 0,
    ],
    // 16-step grinding industrial-metal bassline (C#2 Phrygian chug)
    bass: [
      69.3, 69.3, 73.42, 69.3, 69.3, 0, 82.41, 73.42,
      69.3, 73.42, 69.3, 61.74, 55.0, 61.74, 69.3, 73.42,
    ],
    // 32-step menacing electronic-metal lead stabs (C# Phrygian)
    lead: [
      277.18, 0, 293.66, 0, 277.18, 0, 0, 207.65,
      220.0, 0, 207.65, 0, 277.18, 0, 293.66, 0,
      329.63, 0, 293.66, 0, 277.18, 0, 246.94, 0,
      293.66, 0, 277.18, 0, 207.65, 0, 0, 0,
    ],
    // Relentless double-kick industrial metal drum pattern
    kick:  [1, 0, 0.75, 0, 0, 0.7, 1, 0, 1, 0.65, 0, 0.8, 0, 0, 0.9, 0.7],
    snare: [0, 0, 0, 0, 1, 0, 0, 0.25, 0, 0, 0, 0, 1, 0, 0.4, 0],
    hat:   [0.6, 0.9, 0.55, 0.95, 0.6, 0.9, 0.55, 0.95, 0.6, 0.9, 0.55, 0.95, 0.6, 0.9, 0.65, 1.0],
    clang: [1, 0, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 0, 0.55, 0, 0, 0],
  },
};

// Minimum interval (seconds) between consecutive plays of the same SFX to avoid clipping/spam
const SFX_MIN_GAP = {
  gun: 0.055,
  sniper: 0.12,
  grenade: 0.08,
  flame: 0.095,
  rocket: 0.06,
  cannon: 0.055,
  railgun: 0.075,
  laser: 0.055,
  obeliskCharge: 0.25,
  obelisk: 0.16,
  sonic: 0.14,
  artillery: 0.09,
  bomb: 0.08,
  aa: 0.06,
  epic: 0.16,
  c4: 0.15,
  explosionSmall: 0.045,
  explosionBig: 0.085,
  tibExplosion: 0.10,
  ionCharge: 0.5,
  ionBlast: 0.5,
  nukeLaunch: 0.5,
  nukeBlast: 0.5,
  deploy: 0.08,
  sell: 0.08,
  repair: 0.12,
  promote: 0.25,
  capture: 0.25,
  click: 0.03,
  cancel: 0.05,
  alert: 0.22,
  ready: 0.18,
  coin: 0.07,
  cloak: 0.18,
  jumpjet: 0.14,
  scan: 0.25,
  victory: 0.5,
  defeat: 0.5,
};

// Sounds that should remain clearly audible across the entire 180x180 battlefield
const GLOBAL_FLOOR_SFX = {
  ionCharge: 0.68,
  ionBlast: 0.75,
  nukeLaunch: 0.68,
  nukeBlast: 0.75,
  tibExplosion: 0.35,
  explosionBig: 0.25,
  epic: 0.3,
  obelisk: 0.22,
  artillery: 0.22,
};

// Aliases for flexible compatibility across modules
const SFX_ALIASES = {
  rifle: 'gun',
  boomSmall: 'explosionSmall',
  boom: 'explosionBig',
  boomBig: 'explosionBig',
  eva: 'ready',
  upgrade: 'capture',
  super: 'ionCharge',
};

function makeDistortionCurve(amount = 30) {
  const samples = 512;
  const curve = new Float32Array(samples);
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function nowSec() {
  if (typeof performance !== 'undefined' && performance.now) {
    return performance.now() * 0.001;
  }
  return Date.now() * 0.001;
}

const AUDIO_STORAGE_KEY = 'tw2_audio_v1';
const DEFAULT_VOLUMES = { music: 0.72, sfx: 0.85, voice: 0.85 };
const BARK_COOLDOWN_SEC = 1.6;

let _activeAudioEngine = null;

function loadStoredVolumes() {
  const out = { ...DEFAULT_VOLUMES };
  if (typeof localStorage === 'undefined') return out;
  try {
    const raw = localStorage.getItem(AUDIO_STORAGE_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (Number.isFinite(Number(parsed.music))) out.music = clamp(Number(parsed.music), 0, 1);
      if (Number.isFinite(Number(parsed.sfx))) out.sfx = clamp(Number(parsed.sfx), 0, 1);
      if (Number.isFinite(Number(parsed.voice))) out.voice = clamp(Number(parsed.voice), 0, 1);
    }
  } catch (_err) {}
  return out;
}

function saveStoredVolumes(vols) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(AUDIO_STORAGE_KEY, JSON.stringify({
      music: clamp(Number(vols.music ?? DEFAULT_VOLUMES.music), 0, 1),
      sfx: clamp(Number(vols.sfx ?? DEFAULT_VOLUMES.sfx), 0, 1),
      voice: clamp(Number(vols.voice ?? DEFAULT_VOLUMES.voice), 0, 1),
    }));
  } catch (_err) {}
}

export function setVolumes(opts = {}) {
  if (_activeAudioEngine) {
    return _activeAudioEngine.setVolumes(opts);
  }
  const cur = loadStoredVolumes();
  if (opts.music !== undefined) cur.music = clamp(Number(opts.music), 0, 1);
  if (opts.sfx !== undefined) cur.sfx = clamp(Number(opts.sfx), 0, 1);
  if (opts.voice !== undefined) cur.voice = clamp(Number(opts.voice), 0, 1);
  saveStoredVolumes(cur);
  return { ...cur };
}

export function getVolumes() {
  if (_activeAudioEngine) {
    return _activeAudioEngine.getVolumes();
  }
  return loadStoredVolumes();
}

// Authentic C&C 3-style military radio callouts per faction & unit class
const UNIT_BARKS = {
  // === GDI INFANTRY ===
  gdi_rifle: {
    select: ['Riflemen ready.', 'Reporting for duty.', 'Squad standing by.'],
    move: ['Moving out!', 'Double time!', 'On the move.'],
    attack: ['Engaging hostiles!', 'Open fire!', 'Suppressing target!'],
    ability: ['Digging foxhole!', 'Fortifying position!'],
  },
  gdi_missile: {
    select: ['Missile squad ready.', 'Anti-armor standing by.'],
    move: ['Copy that, moving.', 'Advancing!'],
    attack: ['Target locked!', 'Rockets away!'],
    ability: ['Standing by!'],
  },
  gdi_eng: {
    select: ['Engineer ready.', 'Tools ready, Commander.'],
    move: ['On my way.', 'Heading over.'],
    attack: ['Moving to capture.', 'Engineering on site.'],
    ability: ['Repairs underway.'],
  },
  gdi_grenadier: {
    select: ['Grenadiers ready.', 'Got the grenades!'],
    move: ['Advancing!', 'Moving in!'],
    attack: ['Frag out!', 'Clearing them out!'],
    ability: ['Breaching target!'],
  },
  gdi_sniper: {
    select: ['Sniper team in position.', 'Eyes on target.'],
    move: ['Relocating.', 'Staying low.'],
    attack: ['One shot, one kill.', 'Target sighted.'],
    ability: ['Marking coordinates.'],
  },
  gdi_zone: {
    select: ['Zone Troopers ready!', 'Exo-suits online.'],
    move: ['Advancing!', 'Thrusters ready, moving.'],
    attack: ['Railguns hot!', 'Light them up!'],
    ability: ['Jumpjets engaged!', 'Airborne!'],
  },
  gdi_commando: {
    select: ['Commando ready!', 'Got a present for ya!'],
    move: ['On the move!', 'Watch this!'],
    attack: ['Time to rock and roll!', 'C4 armed!'],
    ability: ['Jumpjets hot!'],
  },
  // === GDI VEHICLES & WALKERS ===
  gdi_harv: {
    select: ['Harvester online.', 'Ready to harvest.'],
    move: ['En route to Tiberium.', 'Rolling out.'],
    attack: ['Defensive gun online.'],
    ability: ['Returning to Refinery.'],
  },
  gdi_pitbull: {
    select: ['Pitbull ready to roll.', 'Recon online.'],
    move: ['Full throttle!', 'Scouting ahead.'],
    attack: ['Locking on!', 'Rockets hot!'],
    ability: ['Scanning sector.'],
  },
  gdi_apc: {
    select: ['Guardian APC ready.', 'Armored transport online.'],
    move: ['Rolling out.', 'Moving to coordinates.'],
    attack: ['Autocannon firing!', 'Engaging hostiles!'],
    ability: ['Deploying troops!', 'Evacuating passengers!'],
  },
  gdi_predator: {
    select: ['Predator ready.', 'Armor division standing by.'],
    move: ['Acknowledged, moving.', 'Rolling to position.'],
    attack: ['Target acquired!', 'Fire at will!'],
    ability: ['Main gun ready!'],
  },
  gdi_surveyor: {
    select: ['Surveyor ready.', 'Outpost rig online.'],
    move: ['Heading to expansion.', 'Moving out.'],
    attack: ['Moving to sector.'],
    ability: ['Deploying outpost!'],
  },
  gdi_jugg: {
    select: ['Juggernaut online.', 'Artillery walker ready.'],
    move: ['Heavy walker advancing.', 'Stomping forward.'],
    attack: ['Bombardment commencing!', 'Rain of fire!'],
    ability: ['Locking artillery grid!'],
  },
  gdi_mammoth: {
    select: ['Mammoth tank assembled.', 'Armor superiority online.'],
    move: ['Rolling over them.', 'Mammoth advancing.'],
    attack: ['Crush them all!', 'Twin cannons engaging!'],
    ability: ['Unstoppable!'],
  },
  gdi_marv: {
    select: ['MARV online!', 'Reclamation vehicle operational.'],
    move: ['Nothing stops the MARV.', 'Rolling over them.'],
    attack: ['Sonic cannons firing!', 'Obliterating target!'],
    ability: ['Full reclamation power!'],
  },
  gdi_mcv: {
    select: ['MCV standing by.', 'Construction rig ready.'],
    move: ['Relocating base.', 'Moving to build site.'],
    attack: ['Moving out.'],
    ability: ['Deploying Construction Yard!'],
  },
  // === GDI AIRCRAFT ===
  gdi_orca: {
    select: ['Orca airborne!', 'Gunship ready for orders.'],
    move: ['Adjusting flight path.', 'Inbound.'],
    attack: ['Locked on, firing!', 'Orca engaging!'],
    ability: ['Returning to Airfield.'],
  },
  gdi_firehawk: {
    select: ['Firehawk supersonic!', 'Cleared for takeoff.'],
    move: ['Vector locked.', 'High speed transit.'],
    attack: ['Bombs away!', 'Strike run initiated!'],
    ability: ['Stratofighter boosters engaged!', 'Returning to Airfield.'],
  },
  // === NOD INFANTRY ===
  nod_militant: {
    select: ['For the Brotherhood!', 'Militants ready.'],
    move: ['We march for Kane!', 'Moving!'],
    attack: ['Down with GDI!', 'Strike them down!'],
    ability: ['For Kane!'],
  },
  nod_rocket: {
    select: ['Rocket militants ready.', 'For the Brotherhood!'],
    move: ['Advancing in Kane name.', 'On the move.'],
    attack: ['Rockets away!', 'Burn their armor!'],
    ability: ['Brotherhood missiles armed!'],
  },
  nod_eng: {
    select: ['Saboteur ready.', 'Infiltration tools prepared.'],
    move: ['Slipping through.', 'Moving in.'],
    attack: ['Claiming for Nod!', 'Sabotage underway.'],
    ability: ['Securing structure!'],
  },
  nod_blackhand: {
    select: ['The Black Hand has arrived.', 'Purify them in flame!'],
    move: ['Marching forward.', 'Advancing!'],
    attack: ['Burn them all!', 'Cleanse the heretics!'],
    ability: ['Purifying flame!'],
  },
  nod_shadow: {
    select: ['Shadows awaiting orders.', 'Silent and deadly.'],
    move: ['Gliding in.', 'Moving unseen.'],
    attack: ['Strike from the shadows!', 'Charges ready!'],
    ability: ['Deploying gliders!'],
  },
  nod_commando: {
    select: ['Brotherhood assassin ready.', 'Watch closely.'],
    move: ['Vanishing.', 'Swift and silent.'],
    attack: ['Target eliminated.', 'Time to die!'],
    ability: ['Silent strike!'],
  },
  // === NOD VEHICLES & WALKERS ===
  nod_harv: {
    select: ['Stealth harvester ready.', 'Cloak operational.'],
    move: ['Harvesting the crystal.', 'Moving unseen.'],
    attack: ['Relocating.'],
    ability: ['Returning to Refinery.'],
  },
  nod_bike: {
    select: ['Attack bike ready!', 'Fast and lethal.'],
    move: ['Full speed!', 'Flanking!'],
    attack: ['Hit and run!', 'Missiles away!'],
    ability: ['Recon sweep!'],
  },
  nod_scorpion: {
    select: ['Scorpion ready.', 'Brotherhood armor online.'],
    move: ['Advancing for Nod.', 'Moving out.'],
    attack: ['Sting them!', 'Engaging target!'],
    ability: ['Powering lasers!'],
  },
  nod_flame: {
    select: ['Flame tank fueled.', 'The fire rises.'],
    move: ['Rolling forward.', 'Bringing the flame.'],
    attack: ['Incinerate them!', 'Burn!'],
    ability: ['Igniting!'],
  },
  nod_stealth: {
    select: ['Unseen, unheard.', 'Cloak engaged.'],
    move: ['Moving under cover.', 'Phantom online.'],
    attack: ['Ambush sprung!', 'Missiles locked!'],
    ability: ['Stealth field active.'],
  },
  nod_emissary: {
    select: ['Emissary ready.', 'Brotherhood expansion rig.'],
    move: ['Expanding the Brotherhood.', 'Moving out.'],
    attack: ['Advancing.'],
    ability: ['Deploying outpost!'],
  },
  nod_avatar: {
    select: ['Avatar ready.', 'Peace through power!'],
    move: ['Advancing!', 'They will fall.'],
    attack: ['Laser locked!', 'Obliterate them!'],
    ability: ['Commandeering upgrade!', 'Power absorbed!'],
  },
  nod_redeemer: {
    select: ['The Redeemer awakens!', 'Peace through power!'],
    move: ['March of destruction!', 'None shall stand.'],
    attack: ['Witness our wrath!', 'Obliterate them!'],
    ability: ['Rage generator active!'],
  },
  nod_mcv: {
    select: ['Nod MCV ready.', 'Mobile base online.'],
    move: ['Relocating base.', 'Moving to build zone.'],
    attack: ['Moving out.'],
    ability: ['Deploying Construction Yard!'],
  },
  // === NOD AIRCRAFT ===
  nod_venom: {
    select: ['Venom patrol airborne.', 'Scanning below.'],
    move: ['Hovering to sector.', 'Moving fast.'],
    attack: ['Strafing run!', 'Opening fire!'],
    ability: ['Sweeping sector.'],
  },
  nod_vertigo: {
    select: ['Vertigo cloaked and ready.', 'Payload armed.'],
    move: ['Stealth approach.', 'Inbound unseen.'],
    attack: ['Dropping warhead!', 'Bombs away!'],
    ability: ['Returning to Air Tower.'],
  },
  // === FALLBACKS ===
  _gdi: {
    select: ['Unit ready.', 'Awaiting orders, Commander.'],
    move: ['Roger that, moving.', 'Affirmative.'],
    attack: ['Engaging target!', 'Attacking!'],
    ability: ['Executing order!'],
  },
  _nod: {
    select: ['For the Brotherhood!', 'Peace through power!'],
    move: ['For Kane!', 'Moving out.'],
    attack: ['Destroy them!', 'Strike now!'],
    ability: ['In Kane name!'],
  },
};

export class AudioEngine {
  constructor(bus, sceneRenderer) {
    this.bus = bus || null;
    this.sceneRenderer = sceneRenderer || null;

    this.ready = false;
    this.muted = false;
    this.paused = false;
    this.voiceEnabled = true;
    this.faction = 'gdi';

    // Persisted 3-channel mixer levels (music, sfx, voice)
    this.volumes = loadStoredVolumes();

    // Web Audio nodes
    this.ctx = null;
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
    this.reverbNode = null;
    this.reverbGain = null;
    this.musicReverbNode = null;
    this.musicReverbGain = null;

    // Reusable noise buffers & distortion curves
    this.bufWhite = null;
    this.bufPink = null;
    this.bufBrown = null;
    this.curveSoft = makeDistortionCurve(18);
    this.curveHard = makeDistortionCurve(65);
    this.curveMetal = makeDistortionCurve(120);

    // Persistent recon analog bass drone nodes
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
    this._maxVoices = 30;

    // EVA / CABAL speech & tactical unit bark state
    this._voicesLoaded = false;
    this._evaVoiceGdi = null;
    this._evaVoiceNod = null;
    this._lastSpeakKey = Object.create(null);
    this._lastSpeakAny = -10;
    this._lastBarkAt = -10;
    this._barkCursor = Object.create(null);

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
  }

  _unbindGestureUnlock() {
    if (typeof window === 'undefined' || !this._gestureBound) return;
    this._gestureBound = false;
    window.removeEventListener('pointerdown', this._onGesture);
    window.removeEventListener('keydown', this._onGesture);
    window.removeEventListener('touchstart', this._onGesture);
  }

  unlock() {
    this._pickVoices();
    if (typeof window === 'undefined') return false;

    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (this.ctx.state === 'running') {
        this._unbindGestureUnlock();
      }
      return true;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Master bus with DynamicsCompressor so massive skirmishes hit hard without clipping
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 16;
      comp.ratio.value = 6.5;
      comp.attack.value = 0.004;
      comp.release.value = 0.18;

      const masterGain = ctx.createGain();
      masterGain.gain.value = 0.84;

      const muteGain = ctx.createGain();
      muteGain.gain.value = this.muted ? 0 : 1;

      comp.connect(masterGain);
      masterGain.connect(muteGain);
      muteGain.connect(ctx.destination);

      this.masterComp = comp;
      this.masterGain = masterGain;
      this.muteGain = muteGain;

      // 3 Independent Master Mixer Channels feeding masterComp:
      // 1) Music Channel
      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = this.volumes.music;
      this.musicGain.connect(comp);

      // 2) Combat / World SFX Channel
      this.sfxGain = ctx.createGain();
      this.sfxGain.gain.value = this.volumes.sfx;
      this.sfxGain.connect(comp);

      // 3) EVA / CABAL & Tactical Unit Voice Channel (radio squelch & voice FX)
      this.voiceGain = ctx.createGain();
      this.voiceGain.gain.value = this.volumes.voice;
      this.voiceGain.connect(comp);

      // SFX Bus -> sfxGain
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.90;
      this.sfxBus.connect(this.sfxGain);

      // Music Bus with Recon/Ambient and Combat sub-layers -> musicGain
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = 0.34;
      this.musicBus.connect(this.musicGain);

      this.reconBus = ctx.createGain();
      this.reconBus.gain.value = 0.90;
      this.reconBus.connect(this.musicBus);

      this.combatBus = ctx.createGain();
      this.combatBus.gain.value = 0.0001;
      this.combatBus.connect(this.musicBus);

      // Stereo Metallic-Canyon Reverb Sends (isolated per SFX & Music mixer channel)
      const sr = ctx.sampleRate;
      const revLen = Math.floor(sr * 1.65);
      const impulse = ctx.createBuffer(2, revLen, sr);
      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < revLen; i++) {
          const white = Math.random() * 2 - 1;
          lp += (white - lp) * (ch === 0 ? 0.24 : 0.21);
          const env = Math.exp(-i / (sr * 0.42)) * (1 - i / revLen);
          data[i] = lp * env;
        }
      }
      this.reverbNode = ctx.createConvolver();
      this.reverbNode.buffer = impulse;
      this.reverbGain = ctx.createGain();
      this.reverbGain.gain.value = 0.24;
      this.reverbNode.connect(this.reverbGain);
      this.reverbGain.connect(this.sfxGain);

      this.musicReverbNode = ctx.createConvolver();
      this.musicReverbNode.buffer = impulse;
      this.musicReverbGain = ctx.createGain();
      this.musicReverbGain.gain.value = 0.20;
      this.musicReverbNode.connect(this.musicReverbGain);
      this.musicReverbGain.connect(this.musicGain);

      // Generate White, Pink, and Brown noise buffers (2 seconds each)
      this._buildNoiseBuffers(sr);

      // Start continuous dark analog Recon bass drone
      this._startReconDrone();

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      if (ctx.state === 'running') {
        this._unbindGestureUnlock();
      }

      this.ready = true;
      return true;
    } catch (_err) {
      return false;
    }
  }

  _buildNoiseBuffers(sr) {
    const len = sr * 2;
    this.bufWhite = this.ctx.createBuffer(1, len, sr);
    this.bufPink = this.ctx.createBuffer(1, len, sr);
    this.bufBrown = this.ctx.createBuffer(1, len, sr);

    const dw = this.bufWhite.getChannelData(0);
    const dp = this.bufPink.getChannelData(0);
    const db = this.bufBrown.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
    let lastBrown = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      dw[i] = w;

      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.950 * b2 + w * 0.048;
      b3 = 0.880 * b3 + w * 0.065;
      dp[i] = clamp((b0 + b1 + b2 + b3 + w * 0.11) * 1.35, -1, 1);

      lastBrown = (lastBrown + 0.04 * w) / 1.04;
      db[i] = clamp(lastBrown * 3.4, -1, 1);
    }
  }

  _startReconDrone() {
    if (!this.ctx || !this.reconBus || this._drone) return;
    const ctx = this.ctx;
    const tr = SOUNDTRACKS[this.faction] || SOUNDTRACKS.gdi;
    const t = ctx.currentTime;

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const oscFifth = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'sawtooth';
    oscFifth.type = 'triangle';

    oscA.frequency.setValueAtTime(tr.droneRoot, t);
    oscB.frequency.setValueAtTime(tr.droneRoot * 1.006, t); // Fat analog detune
    oscFifth.frequency.setValueAtTime(tr.droneFifth, t);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(160, t);
    filter.Q.value = 3.2;

    // Slow moody LFO sweeping the drone lowpass cutoff
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.11, t);
    lfoGain.gain.setValueAtTime(75, t);
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const droneGain = ctx.createGain();
    droneGain.gain.setValueAtTime(0.14, t);

    const fifthGain = ctx.createGain();
    fifthGain.gain.setValueAtTime(0.32, t);

    oscA.connect(filter);
    oscB.connect(filter);
    oscFifth.connect(fifthGain);
    fifthGain.connect(filter);
    filter.connect(droneGain);
    droneGain.connect(this.reconBus);

    // Subtle dark reverb tail on the drone (routed into Music mixer reverb)
    if (this.musicReverbNode) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.22;
      droneGain.connect(revSend);
      revSend.connect(this.musicReverbNode);
    }

    oscA.start(t);
    oscB.start(t);
    oscFifth.start(t);
    lfo.start(t);

    this._drone = { oscA, oscB, oscFifth, filter, lfo, droneGain };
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

    saveStoredVolumes(this.volumes);

    if (this.ctx) {
      const t = this.ctx.currentTime;
      if (this.musicGain) {
        this.musicGain.gain.setTargetAtTime(this.volumes.music, t, 0.03);
      }
      if (this.sfxGain) {
        this.sfxGain.gain.setTargetAtTime(this.volumes.sfx, t, 0.03);
      }
      if (this.voiceGain) {
        this.voiceGain.gain.setTargetAtTime(this.volumes.voice, t, 0.03);
      }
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
    // Smoothly glide persistent recon drone into the new faction's musical key
    if (this._drone && this.ctx) {
      const tr = SOUNDTRACKS[this.faction];
      const t = this.ctx.currentTime;
      this._drone.oscA.frequency.setTargetAtTime(tr.droneRoot, t, 0.45);
      this._drone.oscB.frequency.setTargetAtTime(tr.droneRoot * 1.006, t, 0.45);
      this._drone.oscFifth.frequency.setTargetAtTime(tr.droneFifth, t, 0.45);
      // Nod uses darker, more resonant filter coloration
      this._drone.filter.Q.setTargetAtTime(next === 'nod' ? 4.4 : 2.8, t, 0.4);
    }
  }

  dispose() {
    this._unbindGestureUnlock();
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
    this.ready = false;
  }

  // --------------------------------------------------------------------------
  // Low-Level Synthesis Primitives (Click-Free, Polyphony-Tracked)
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
    if (!this.ctx.createStereoPanner || Math.abs(panVal) < 0.01) return dest;
    const p = this.ctx.createStereoPanner();
    p.pan.value = clamp(panVal, -1, 1);
    p.connect(dest);
    return p;
  }

  _createShaper(dest, curve) {
    const ws = this.ctx.createWaveShaper();
    ws.curve = curve;
    ws.oversample = '2x';
    if (dest) ws.connect(dest);
    return ws;
  }

  _osc({
    type = 'sawtooth',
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
    filterF0 = 2400,
    filterF1 = 600,
    filterQ = 1,
    dist = null,
    expFreq = true,
  }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + Math.max(0, delay);
    const d = Math.max(0.015, dur);
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(clamp(f0, 20, 20000), t);
    if (detune) o.detune.setValueAtTime(detune, t);
    if (f1 !== f0) {
      const targetF = clamp(f1, 18, 20000);
      if (expFreq) {
        o.frequency.exponentialRampToValueAtTime(targetF, t + d);
      } else {
        o.frequency.linearRampToValueAtTime(targetF, t + d);
      }
    }

    const g = this.ctx.createGain();
    const peak = Math.max(0.0002, gain);
    const atk = Math.min(attack, d * 0.35);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);

    let chain = o;
    if (dist) {
      const ws = this._createShaper(null, dist);
      chain.connect(ws);
      chain = ws;
    }
    if (filterType) {
      const flt = this._createFilter(null, filterType, filterF0, filterQ);
      flt.frequency.setValueAtTime(clamp(filterF0, 25, 20000), t);
      if (filterF1 !== filterF0) {
        flt.frequency.exponentialRampToValueAtTime(clamp(filterF1, 25, 20000), t + d);
      }
      chain.connect(flt);
      chain = flt;
    }
    chain.connect(g);
    g.connect(dest);

    if (rev > 0) {
      const isMusicDest = dest === this.reconBus || dest === this.combatBus || dest === this.musicBus;
      const revTarget = isMusicDest ? this.musicReverbNode : (dest === this.voiceGain ? null : this.reverbNode);
      if (revTarget) {
        const rg = this._createGain(revTarget, rev);
        g.connect(rg);
      }
    }

    this._activeVoices++;
    o.onended = () => {
      this._activeVoices = Math.max(0, this._activeVoices - 1);
    };
    o.start(t);
    o.stop(t + d + 0.04);
  }

  _noise({
    buf = 'white',
    dur = 0.2,
    f0 = 1200,
    f1 = 400,
    type = 'bandpass',
    q = 1.2,
    gain = 0.2,
    dest = this.sfxBus,
    rev = 0,
    attack = 0.006,
    delay = 0,
    dist = null,
  }) {
    if (!this.ctx || !this.bufWhite) return;
    const t = this.ctx.currentTime + Math.max(0, delay);
    const d = Math.max(0.015, dur);
    const src = this.ctx.createBufferSource();
    src.buffer = buf === 'pink' ? this.bufPink : buf === 'brown' ? this.bufBrown : this.bufWhite;
    src.loop = true;

    const flt = this._createFilter(null, type, f0, q);
    flt.frequency.setValueAtTime(clamp(f0, 25, 20000), t);
    if (f1 !== f0) {
      flt.frequency.exponentialRampToValueAtTime(clamp(f1, 25, 20000), t + d);
    }

    const g = this.ctx.createGain();
    const peak = Math.max(0.0002, gain);
    const atk = Math.min(attack, d * 0.25);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);

    let chain = src;
    if (dist) {
      const ws = this._createShaper(null, dist);
      chain.connect(ws);
      chain = ws;
    }
    chain.connect(flt);
    flt.connect(g);
    g.connect(dest);

    if (rev > 0) {
      const isMusicDest = dest === this.reconBus || dest === this.combatBus || dest === this.musicBus;
      const revTarget = isMusicDest ? this.musicReverbNode : (dest === this.voiceGain ? null : this.reverbNode);
      if (revTarget) {
        const rg = this._createGain(revTarget, rev);
        g.connect(rg);
      }
    }

    this._activeVoices++;
    src.onended = () => {
      this._activeVoices = Math.max(0, this._activeVoices - 1);
    };
    src.start(t, Math.random() * 1.4);
    src.stop(t + d + 0.04);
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

    // Screen-right axis in XZ plane for standard Three.js orbit yaw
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
      // Smooth quadratic roll-off for natural battlefield depth
      atten = (1 - norm) * (1 - norm);
    }
    atten = Math.max(floor, atten);
    return { pan, atten };
  }

  // --------------------------------------------------------------------------
  // Procedural Combat, Base, Superweapon & UI SFX Synthesizer
  // --------------------------------------------------------------------------
  play(sfxName, worldX = null, worldZ = null, gain = 1) {
    if (!this.ready || this.muted || this.paused || !this.ctx) return;
    if (this.ctx.state === 'suspended') {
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
    const v = clamp(gain * atten, 0, 1.6);
    if (v < 0.035) return;

    // Soft polyphony protection during massive 80-unit clashes (never drop superweapons/explosions)
    const highPriority = GLOBAL_FLOOR_SFX[name] !== undefined || name === 'click' || name === 'alert' || name === 'ready';
    if (!highPriority && this._activeVoices >= this._maxVoices) {
      return;
    }

    this._lastSfxAt[name] = t;
    const dst = this._createPanner(this.sfxBus, pan);
    // Subtle organic pitch variation for combat weapons so rapid bursts feel alive
    const rnd = 0.94 + Math.random() * 0.12;

    switch (name) {
      // ================== WEAPONS ==================
      case 'gun': {
        this._noise({ buf: 'white', dur: 0.065, f0: 2900 * rnd, f1: 820, type: 'bandpass', q: 1.8, gain: 0.24 * v, dest: dst, rev: 0.08 });
        this._osc({ type: 'triangle', f0: 210 * rnd, f1: 65, dur: 0.05, gain: 0.16 * v, dest: dst });
        break;
      }
      case 'sniper': {
        // High-velocity supersonic crack + crisp metallic whip + long echo
        this._noise({ buf: 'white', dur: 0.09, f0: 4600 * rnd, f1: 900, type: 'bandpass', q: 1.4, gain: 0.34 * v, dest: dst, rev: 0.45, dist: this.curveSoft });
        this._osc({ type: 'sawtooth', f0: 1950 * rnd, f1: 160, dur: 0.14, gain: 0.24 * v, dest: dst, rev: 0.4 });
        this._osc({ type: 'sine', f0: 135, f1: 38, dur: 0.14, gain: 0.28 * v, dest: dst, rev: 0.25 });
        break;
      }
      case 'grenade': {
        // Hollow launcher thoomp + muffled propellant pop
        this._osc({ type: 'triangle', f0: 230 * rnd, f1: 72, dur: 0.15, gain: 0.30 * v, dest: dst, rev: 0.18 });
        this._noise({ buf: 'pink', dur: 0.13, f0: 950, f1: 240, type: 'bandpass', q: 1.5, gain: 0.20 * v, dest: dst, rev: 0.15 });
        break;
      }
      case 'flame': {
        // Roaring turbulent firestream with mid-low pressure & high crackle
        this._noise({ buf: 'pink', dur: 0.34, f0: 780 * rnd, f1: 210, type: 'bandpass', q: 0.9, gain: 0.30 * v, dest: dst, rev: 0.2, attack: 0.03 });
        this._noise({ buf: 'white', dur: 0.24, f0: 2600, f1: 1100, type: 'bandpass', q: 2.2, gain: 0.11 * v, dest: dst, attack: 0.02 });
        break;
      }
      case 'rocket': {
        // Solid-fuel missile ignition pop + high-velocity exhaust whoosh
        this._osc({ type: 'triangle', f0: 160 * rnd, f1: 48, dur: 0.11, gain: 0.22 * v, dest: dst });
        this._noise({ buf: 'white', dur: 0.34, f0: 2200 * rnd, f1: 520, type: 'bandpass', q: 1.3, gain: 0.26 * v, dest: dst, rev: 0.22, attack: 0.025 });
        break;
      }
      case 'cannon': {
        // Heavy tank cannon boom (sub punch + compressed muzzle blast + breech ring)
        this._osc({ type: 'sine', f0: 148 * rnd, f1: 32, dur: 0.28, gain: 0.48 * v, dest: dst, rev: 0.35, dist: this.curveSoft });
        this._noise({ buf: 'pink', dur: 0.25, f0: 1100, f1: 160, type: 'lowpass', q: 1.1, gain: 0.38 * v, dest: dst, rev: 0.3, dist: this.curveSoft });
        this._osc({ type: 'triangle', f0: 420 * rnd, f1: 110, dur: 0.08, gain: 0.18 * v, dest: dst });
        break;
      }
      case 'railgun': {
        // Iconic C&C 3 GDI Railgun: crisp supersonic electromagnetic crack + sub-thump!
        this._osc({ type: 'sawtooth', f0: 3400 * rnd, f1: 180, dur: 0.24, gain: 0.34 * v, dest: dst, rev: 0.45, dist: this.curveHard, filterType: 'bandpass', filterF0: 3600, filterF1: 650, filterQ: 1.4 });
        this._noise({ buf: 'white', dur: 0.16, f0: 5200, f1: 950, type: 'highpass', q: 1.2, gain: 0.32 * v, dest: dst, rev: 0.35 });
        this._osc({ type: 'sine', f0: 135, f1: 28, dur: 0.26, gain: 0.48 * v, dest: dst, rev: 0.3 });
        this._osc({ type: 'square', f0: 920 * rnd, f1: 240, dur: 0.18, gain: 0.14 * v, dest: dst, rev: 0.35 });
        break;
      }
      case 'laser': {
        // Crisp high-energy Nod crimson pulse laser
        this._osc({ type: 'sawtooth', f0: 1750 * rnd, f1: 290, dur: 0.16, gain: 0.25 * v, dest: dst, rev: 0.28, filterType: 'bandpass', filterF0: 2600, filterF1: 520, filterQ: 2.0 });
        this._osc({ type: 'square', f0: 880 * rnd, f1: 190, dur: 0.12, gain: 0.14 * v, dest: dst, rev: 0.2 });
        break;
      }
      case 'obeliskCharge': {
        // Iconic Nod Obelisk of Light rising harmonic hum (~0.88s)
        this._osc({ type: 'sawtooth', f0: 110, f1: 880, dur: 0.88, gain: 0.24 * v, dest: dst, rev: 0.45, attack: 0.08, filterType: 'bandpass', filterF0: 320, filterF1: 2800, filterQ: 3.5 });
        this._osc({ type: 'triangle', f0: 220, f1: 1760, dur: 0.88, gain: 0.16 * v, dest: dst, rev: 0.45, attack: 0.12 });
        this._osc({ type: 'sine', f0: 55, f1: 220, dur: 0.85, gain: 0.22 * v, dest: dst, rev: 0.3, attack: 0.08 });
        break;
      }
      case 'obelisk': {
        // Searing high-voltage Obelisk thermal beam discharge!
        this._osc({ type: 'sawtooth', f0: 1950, f1: 120, dur: 0.48, gain: 0.44 * v, dest: dst, rev: 0.55, dist: this.curveHard });
        this._osc({ type: 'square', f0: 980, f1: 95, dur: 0.42, gain: 0.24 * v, dest: dst, rev: 0.5, detune: 14 });
        this._noise({ buf: 'white', dur: 0.38, f0: 3800, f1: 420, type: 'bandpass', q: 1.5, gain: 0.34 * v, dest: dst, rev: 0.45, dist: this.curveSoft });
        this._osc({ type: 'sine', f0: 140, f1: 28, dur: 0.42, gain: 0.42 * v, dest: dst, rev: 0.35 });
        break;
      }
      case 'sonic': {
        // Deep resonant dubstep-like GDI Sonic Emitter acoustic shockwave!
        const t0 = this.ctx.currentTime;
        const dur = 0.46;
        const osc1 = this.ctx.createOscillator();
        const osc2 = this.ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc2.type = 'sine';
        osc1.frequency.setValueAtTime(190 * rnd, t0);
        osc1.frequency.exponentialRampToValueAtTime(48, t0 + dur);
        osc2.frequency.setValueAtTime(380 * rnd, t0);
        osc2.frequency.exponentialRampToValueAtTime(96, t0 + dur);

        const flt = this._createFilter(null, 'bandpass', 620, 5.5);
        const wobble = this.ctx.createOscillator();
        const wobbleG = this.ctx.createGain();
        wobble.type = 'sine';
        wobble.frequency.setValueAtTime(22, t0);
        wobble.frequency.exponentialRampToValueAtTime(7, t0 + dur);
        wobbleG.gain.value = 340;
        wobble.connect(wobbleG);
        wobbleG.connect(flt.frequency);

        const ws = this._createShaper(null, this.curveSoft);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.46 * v, t0 + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

        osc1.connect(ws);
        osc2.connect(ws);
        ws.connect(flt);
        flt.connect(g);
        g.connect(dst);
        if (this.reverbNode) {
          const rg = this._createGain(this.reverbNode, 0.5);
          g.connect(rg);
        }

        this._activeVoices++;
        osc1.onended = () => { this._activeVoices = Math.max(0, this._activeVoices - 1); };
        osc1.start(t0); osc2.start(t0); wobble.start(t0);
        osc1.stop(t0 + dur + 0.04); osc2.stop(t0 + dur + 0.04); wobble.stop(t0 + dur + 0.04);

        // Sub pressure wave foundation
        this._osc({ type: 'sine', f0: 115, f1: 30, dur: 0.42, gain: 0.42 * v, dest: dst, rev: 0.35 });
        break;
      }
      case 'artillery': {
        // Thunderous Juggernaut siege artillery roar
        this._osc({ type: 'sine', f0: 120 * rnd, f1: 24, dur: 0.55, gain: 0.56 * v, dest: dst, rev: 0.55, dist: this.curveSoft });
        this._noise({ buf: 'brown', dur: 0.52, f0: 850, f1: 95, type: 'lowpass', q: 1.0, gain: 0.46 * v, dest: dst, rev: 0.5 });
        this._noise({ buf: 'white', dur: 0.14, f0: 2400, f1: 420, type: 'bandpass', q: 1.1, gain: 0.26 * v, dest: dst, rev: 0.35 });
        break;
      }
      case 'bomb': {
        // Descending air-dropped ordnance whistle + heavy bay release
        this._osc({ type: 'sine', f0: 1350 * rnd, f1: 320, dur: 0.42, gain: 0.18 * v, dest: dst, rev: 0.35 });
        this._noise({ buf: 'pink', dur: 0.35, f0: 1400, f1: 280, type: 'bandpass', q: 2.0, gain: 0.18 * v, dest: dst, rev: 0.25 });
        break;
      }
      case 'aa': {
        // Punchy flak autocannon / SAM battery bark
        this._osc({ type: 'square', f0: 340 * rnd, f1: 95, dur: 0.09, gain: 0.24 * v, dest: dst, rev: 0.2, filterType: 'bandpass', filterF0: 1400, filterF1: 420 });
        this._noise({ buf: 'white', dur: 0.11, f0: 3000 * rnd, f1: 650, type: 'bandpass', q: 1.6, gain: 0.26 * v, dest: dst, rev: 0.22 });
        break;
      }
      case 'epic': {
        // Colossal MARV / Redeemer seismic devastation discharge
        this._osc({ type: 'sine', f0: 110, f1: 20, dur: 0.72, gain: 0.65 * v, dest: dst, rev: 0.65, dist: this.curveSoft });
        this._osc({ type: 'sawtooth', f0: 680 * rnd, f1: 68, dur: 0.56, gain: 0.36 * v, dest: dst, rev: 0.6, dist: this.curveHard });
        this._noise({ buf: 'pink', dur: 0.62, f0: 1900, f1: 120, type: 'lowpass', q: 1.2, gain: 0.46 * v, dest: dst, rev: 0.55 });
        break;
      }
      case 'c4': {
        // Iconic Commando / Shadow Team C4 rapid arming chirps + breaching blast
        this._osc({ type: 'sine', f0: 1760, f1: 1760, dur: 0.055, gain: 0.22 * v, dest: dst, delay: 0 });
        this._osc({ type: 'sine', f0: 2093, f1: 2093, dur: 0.055, gain: 0.24 * v, dest: dst, delay: 0.08 });
        this._osc({ type: 'sine', f0: 2637, f1: 2637, dur: 0.07, gain: 0.26 * v, dest: dst, delay: 0.16 });
        this._osc({ type: 'sine', f0: 95, f1: 22, dur: 0.5, gain: 0.52 * v, dest: dst, rev: 0.5, delay: 0.24 });
        this._noise({ buf: 'pink', dur: 0.48, f0: 900, f1: 110, type: 'lowpass', q: 1.2, gain: 0.44 * v, dest: dst, rev: 0.45, delay: 0.24, dist: this.curveSoft });
        break;
      }

      // ================== EXPLOSIONS & SUPERWEAPONS ==================
      case 'explosionSmall': {
        this._osc({ type: 'sine', f0: 120 * rnd, f1: 28, dur: 0.32, gain: 0.38 * v, dest: dst, rev: 0.35 });
        this._noise({ buf: 'pink', dur: 0.30, f0: 760, f1: 110, type: 'lowpass', q: 1.1, gain: 0.34 * v, dest: dst, rev: 0.3, dist: this.curveSoft });
        break;
      }
      case 'explosionBig': {
        this._osc({ type: 'sine', f0: 88 * rnd, f1: 18, dur: 0.92, gain: 0.66 * v, dest: dst, rev: 0.7, dist: this.curveSoft });
        this._noise({ buf: 'brown', dur: 0.95, f0: 520, f1: 55, type: 'lowpass', q: 1.0, gain: 0.56 * v, dest: dst, rev: 0.65 });
        this._noise({ buf: 'white', dur: 0.26, f0: 2200, f1: 280, type: 'bandpass', q: 1.0, gain: 0.28 * v, dest: dst, rev: 0.45 });
        break;
      }
      case 'tibExplosion': {
        // Crystalline volatile Blue Tiberium chain detonation
        this._osc({ type: 'sine', f0: 96, f1: 20, dur: 0.95, gain: 0.60 * v, dest: dst, rev: 0.72 });
        this._noise({ buf: 'pink', dur: 0.85, f0: 1250, f1: 95, type: 'lowpass', q: 1.4, gain: 0.48 * v, dest: dst, rev: 0.65, dist: this.curveSoft });
        // Shimmering crystalline shatter overtones
        [1480, 1975, 2637, 3322].forEach((freq, i) => {
          this._osc({ type: 'triangle', f0: freq * rnd, f1: freq * 0.42, dur: 0.36 + i * 0.06, gain: 0.14 * v, dest: dst, rev: 0.65, delay: i * 0.025 });
        });
        break;
      }
      case 'ionCharge': {
        // Orbital Ion Cannon 8-beam spiral convergence (~2.6s rising celestial plasma hum)
        this._osc({ type: 'sawtooth', f0: 110, f1: 880, dur: 2.6, gain: 0.26 * v, dest: dst, rev: 0.75, attack: 0.35, filterType: 'bandpass', filterF0: 260, filterF1: 3600, filterQ: 2.5 });
        this._osc({ type: 'triangle', f0: 165, f1: 1320, dur: 2.6, gain: 0.20 * v, dest: dst, rev: 0.75, attack: 0.45 });
        this._osc({ type: 'sine', f0: 55, f1: 220, dur: 2.5, gain: 0.34 * v, dest: dst, rev: 0.6, attack: 0.25 });
        this._noise({ buf: 'white', dur: 2.5, f0: 500, f1: 4200, type: 'bandpass', q: 2.2, gain: 0.18 * v, dest: dst, rev: 0.65, attack: 0.5 });
        break;
      }
      case 'ionBlast': {
        // Cataclysmic orbital Ion Cannon strike!
        this._osc({ type: 'sine', f0: 220, f1: 18, dur: 2.0, gain: 0.78 * v, dest: dst, rev: 0.85, dist: this.curveSoft });
        this._osc({ type: 'sawtooth', f0: 1560, f1: 75, dur: 1.55, gain: 0.42 * v, dest: dst, rev: 0.85, dist: this.curveHard });
        this._noise({ buf: 'pink', dur: 1.9, f0: 2400, f1: 90, type: 'lowpass', q: 1.2, gain: 0.60 * v, dest: dst, rev: 0.8 });
        this._noise({ buf: 'white', dur: 0.55, f0: 4800, f1: 600, type: 'highpass', q: 1.0, gain: 0.35 * v, dest: dst, rev: 0.7 });
        break;
      }
      case 'nukeLaunch': {
        // Nod Temple of Nod missile silo klaxon + roaring rocket booster ascent
        this._osc({ type: 'sawtooth', f0: 520, f1: 390, dur: 0.28, gain: 0.22 * v, dest: dst, rev: 0.35, delay: 0 });
        this._osc({ type: 'sawtooth', f0: 520, f1: 390, dur: 0.28, gain: 0.22 * v, dest: dst, rev: 0.35, delay: 0.38 });
        this._noise({ buf: 'brown', dur: 2.1, f0: 220, f1: 1400, type: 'bandpass', q: 0.9, gain: 0.44 * v, dest: dst, rev: 0.6, attack: 0.35, delay: 0.15 });
        this._osc({ type: 'sine', f0: 62, f1: 115, dur: 1.9, gain: 0.32 * v, dest: dst, rev: 0.4, attack: 0.3, delay: 0.15 });
        break;
      }
      case 'nukeBlast': {
        // Apocalyptic Tiberium nuclear detonation + lingering sub-rumble
        this._noise({ buf: 'white', dur: 0.12, f0: 3600, f1: 300, type: 'bandpass', q: 1.0, gain: 0.45 * v, dest: dst, rev: 0.6 });
        this._osc({ type: 'sine', f0: 76, f1: 15, dur: 2.4, gain: 0.82 * v, dest: dst, rev: 0.9, dist: this.curveSoft, delay: 0.04 });
        this._noise({ buf: 'brown', dur: 2.5, f0: 460, f1: 42, type: 'lowpass', q: 1.0, gain: 0.68 * v, dest: dst, rev: 0.88, delay: 0.04 });
        this._noise({ buf: 'pink', dur: 1.7, f0: 1400, f1: 85, type: 'lowpass', q: 1.2, gain: 0.44 * v, dest: dst, rev: 0.78, delay: 0.08, dist: this.curveSoft });
        break;
      }

      // ================== BASE, UTILITY & UI SFX ==================
      case 'deploy': {
        // Heavy hydraulic MCV/building lock: pneumatic hiss -> piston slam -> steel latch
        this._noise({ buf: 'white', dur: 0.16, f0: 2400, f1: 700, type: 'bandpass', q: 1.8, gain: 0.20 * v, dest: dst, rev: 0.2 });
        this._osc({ type: 'triangle', f0: 165, f1: 46, dur: 0.28, gain: 0.42 * v, dest: dst, rev: 0.25, delay: 0.06 });
        this._noise({ buf: 'pink', dur: 0.26, f0: 380, f1: 95, type: 'lowpass', q: 1.4, gain: 0.34 * v, dest: dst, rev: 0.25, delay: 0.06 });
        this._osc({ type: 'square', f0: 420, f1: 210, dur: 0.07, gain: 0.16 * v, dest: dst, delay: 0.20 });
        break;
      }
      case 'sell': {
        // Deconstruction hydraulic drop + crisp credit chime
        this._osc({ type: 'sawtooth', f0: 320, f1: 95, dur: 0.22, gain: 0.18 * v, dest: dst, filterType: 'lowpass', filterF0: 900, filterF1: 240 });
        this._osc({ type: 'sine', f0: 880, f1: 1175, dur: 0.11, gain: 0.16 * v, dest: dst, rev: 0.2, delay: 0.12 });
        this._osc({ type: 'sine', f0: 1318, f1: 1568, dur: 0.14, gain: 0.16 * v, dest: dst, rev: 0.25, delay: 0.20 });
        break;
      }
      case 'repair': {
        // Metallic welding arc spark + ratchet wrench lock
        this._noise({ buf: 'white', dur: 0.14, f0: 4200, f1: 1800, type: 'bandpass', q: 3.0, gain: 0.18 * v, dest: dst, rev: 0.2 });
        this._osc({ type: 'sawtooth', f0: 540, f1: 720, dur: 0.09, gain: 0.14 * v, dest: dst, delay: 0.08 });
        this._osc({ type: 'triangle', f0: 720, f1: 960, dur: 0.10, gain: 0.14 * v, dest: dst, rev: 0.2, delay: 0.16 });
        break;
      }
      case 'promote': {
        // Heroic military brass-synth promotion triad
        [587.33, 739.99, 880.0, 1174.66].forEach((freq, i) => {
          this._osc({ type: 'triangle', f0: freq, f1: freq * 1.005, dur: 0.28, gain: 0.18 * v, dest: dst, rev: 0.4, delay: i * 0.075 });
          this._osc({ type: 'sawtooth', f0: freq * 0.5, f1: freq * 0.5, dur: 0.22, gain: 0.07 * v, dest: dst, rev: 0.3, delay: i * 0.075, filterType: 'lowpass', filterF0: 1600, filterF1: 900 });
        });
        break;
      }
      case 'capture': {
        // Triumphant 4-note tactical acquisition chime
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
          this._osc({ type: 'triangle', f0: freq, f1: freq, dur: 0.24, gain: 0.18 * v, dest: dst, rev: 0.35, delay: i * 0.068 });
        });
        break;
      }
      case 'click': {
        // Crisp tactile military switch click
        this._osc({ type: 'triangle', f0: 1050, f1: 620, dur: 0.04, gain: 0.15 * v, dest: dst });
        this._noise({ buf: 'white', dur: 0.02, f0: 3600, f1: 1800, type: 'highpass', q: 1.2, gain: 0.08 * v, dest: dst });
        break;
      }
      case 'cancel': {
        // Sharp two-step tactical abort buzz
        this._osc({ type: 'sawtooth', f0: 390, f1: 210, dur: 0.095, gain: 0.14 * v, dest: dst, filterType: 'lowpass', filterF0: 1200, filterF1: 400 });
        this._osc({ type: 'sawtooth', f0: 260, f1: 150, dur: 0.10, gain: 0.12 * v, dest: dst, delay: 0.075, filterType: 'lowpass', filterF0: 900, filterF1: 300 });
        break;
      }
      case 'alert': {
        // Urgent C&C tactical warning double-chirp
        this._osc({ type: 'sawtooth', f0: 740, f1: 520, dur: 0.12, gain: 0.16 * v, dest: dst, rev: 0.22, filterType: 'bandpass', filterF0: 1600, filterF1: 900 });
        this._osc({ type: 'sawtooth', f0: 740, f1: 520, dur: 0.14, gain: 0.16 * v, dest: dst, rev: 0.22, delay: 0.15, filterType: 'bandpass', filterF0: 1600, filterF1: 900 });
        break;
      }
      case 'ready': {
        // Iconic EVA/CABAL confirmation two-tone chime
        const fA = this.faction === 'nod' ? 466.16 : 523.25;
        const fB = this.faction === 'nod' ? 698.46 : 783.99;
        this._osc({ type: 'sine', f0: fA, f1: fA, dur: 0.095, gain: 0.15 * v, dest: dst, rev: 0.25 });
        this._osc({ type: 'sine', f0: fB, f1: fB, dur: 0.18, gain: 0.17 * v, dest: dst, rev: 0.3, delay: 0.085 });
        break;
      }
      case 'coin': {
        // Crisp Tiberium credit deposit ping
        this._osc({ type: 'sine', f0: 987.77, f1: 1479.98, dur: 0.11, gain: 0.15 * v, dest: dst, rev: 0.2 });
        this._osc({ type: 'triangle', f0: 1975.53, f1: 1975.53, dur: 0.09, gain: 0.07 * v, dest: dst, rev: 0.2, delay: 0.05 });
        break;
      }
      case 'cloak': {
        // Nod stealth shimmering phase shift
        this._osc({ type: 'sine', f0: 1040, f1: 260, dur: 0.42, gain: 0.22 * v, dest: dst, rev: 0.5 });
        this._noise({ buf: 'white', dur: 0.32, f0: 2800, f1: 600, type: 'bandpass', q: 2.5, gain: 0.14 * v, dest: dst, rev: 0.4 });
        break;
      }
      case 'jumpjet': {
        // Zone Trooper / Shadow glider thruster burst
        this._noise({ buf: 'pink', dur: 0.42, f0: 1400, f1: 380, type: 'bandpass', q: 1.2, gain: 0.30 * v, dest: dst, rev: 0.28 });
        this._osc({ type: 'sawtooth', f0: 240, f1: 620, dur: 0.32, gain: 0.14 * v, dest: dst, rev: 0.22 });
        break;
      }
      case 'scan': {
        // GDI Radar Scan orbital ping sweep
        this._osc({ type: 'sine', f0: 1320, f1: 880, dur: 0.36, gain: 0.18 * v, dest: dst, rev: 0.55 });
        this._osc({ type: 'sine', f0: 1760, f1: 1320, dur: 0.42, gain: 0.12 * v, dest: dst, rev: 0.6, delay: 0.18 });
        break;
      }
      case 'victory': {
        // Heroic victory fanfare
        [293.66, 369.99, 440.0, 587.33].forEach((freq, i) => {
          this._osc({ type: 'triangle', f0: freq, f1: freq, dur: 0.6, gain: 0.20 * v, dest: this.sfxBus, rev: 0.6, delay: i * 0.11 });
          this._osc({ type: 'sawtooth', f0: freq * 0.5, f1: freq * 0.5, dur: 0.55, gain: 0.10 * v, dest: this.sfxBus, rev: 0.5, delay: i * 0.11, filterType: 'lowpass', filterF0: 1400, filterF1: 600 });
        });
        break;
      }
      case 'defeat': {
        // Grim defeat chord descent
        [293.66, 261.63, 220.0, 146.83].forEach((freq, i) => {
          this._osc({ type: 'sawtooth', f0: freq, f1: freq * 0.98, dur: 0.65, gain: 0.16 * v, dest: this.sfxBus, rev: 0.65, delay: i * 0.16, filterType: 'lowpass', filterF0: 950, filterF1: 260 });
        });
        break;
      }
      default: {
        // Graceful fallback for unknown SFX names
        this._osc({ type: 'triangle', f0: 660, f1: 440, dur: 0.08, gain: 0.12 * v, dest: dst });
        break;
      }
    }
  }

  // --------------------------------------------------------------------------
  // EVA (GDI) / CABAL (Nod) Tactical Voice System (Web Speech API)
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

    const enVoices = voices.filter((v) => /^en/i.test(v.lang || ''));
    const pool = enVoices.length ? enVoices : voices;

    // GDI EVA: crisp female/clear tactical officer voice
    this._evaVoiceGdi =
      pool.find((v) => /(Samantha|Zira|Karen|Victoria|Google US English|Google UK English Female|Microsoft Aria)/i.test(v.name)) ||
      pool[0] ||
      null;

    // Nod CABAL: cold deep synthetic/male voice
    this._evaVoiceNod =
      pool.find((v) => /(Daniel|Alex|David|Fred|Google UK English Male|Microsoft Guy|Microsoft Mark)/i.test(v.name)) ||
      pool[pool.length - 1] ||
      this._evaVoiceGdi;
  }

  _playRadioSquelch(faction = this.faction, isBark = false) {
    if (!this.ready || !this.ctx || !this.voiceGain || this.muted || this.paused) return;
    if (this.volumes.voice <= 0.01) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    const isNod = faction === 'nod';
    // Brief subtle military radio push-to-talk squelch click routed through voiceGain
    this._noise({
      buf: 'white',
      dur: isBark ? 0.032 : 0.045,
      f0: isNod ? 1750 : 2700,
      f1: isNod ? 720 : 1250,
      type: 'bandpass',
      q: isBark ? 3.2 : 2.6,
      gain: isBark ? 0.065 : 0.085,
      dest: this.voiceGain,
      rev: 0,
    });
    this._osc({
      type: 'triangle',
      f0: isNod ? 920 : 1380,
      f1: isNod ? 640 : 1020,
      dur: 0.022,
      gain: isBark ? 0.042 : 0.055,
      dest: this.voiceGain,
      rev: 0,
    });
  }

  speak(text, faction = this.faction, dedupKey = text, minGapSec = 4.2) {
    if (!text || this.muted || !this.voiceEnabled || this.paused) return;
    if (this.volumes.voice <= 0.01) return;
    if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;

    const now = nowSec();
    const key = dedupKey || text;
    if (this._lastSpeakKey[key] !== undefined && now - this._lastSpeakKey[key] < minGapSec) {
      return;
    }
    if (now - this._lastSpeakAny < 1.35) {
      return;
    }

    this._lastSpeakKey[key] = now;
    this._lastSpeakAny = now;

    try {
      if (!this._voicesLoaded) this._pickVoices();
      const fac = faction === 'nod' ? 'nod' : 'gdi';

      // Subtle tactical radio squelch chirp right before transmission (routed through voiceGain)
      this._playRadioSquelch(fac, false);

      if (speechSynthesis.speaking) {
        speechSynthesis.cancel();
      }
      const utter = new SpeechSynthesisUtterance(String(text));
      const vScale = clamp(this.volumes.voice, 0, 1);
      if (fac === 'nod') {
        if (this._evaVoiceNod) utter.voice = this._evaVoiceNod;
        utter.rate = 0.94;
        utter.pitch = 0.68;
        utter.volume = clamp(0.86 * vScale, 0, 1);
      } else {
        if (this._evaVoiceGdi) utter.voice = this._evaVoiceGdi;
        utter.rate = 1.08;
        utter.pitch = 1.02;
        utter.volume = clamp(0.84 * vScale, 0, 1);
      }
      speechSynthesis.speak(utter);
    } catch (_err) {
      // Safely ignore speech synthesis browser restrictions
    }
  }

  // --------------------------------------------------------------------------
  // Tactical Unit Voice Barks (C&C 3 Radio Callouts, Rate-Limited ~1.6s)
  // --------------------------------------------------------------------------
  playBark(faction, unitType, action = 'select') {
    if (this.muted || !this.voiceEnabled || this.paused) return;
    if (this.volumes.voice <= 0.01) return;

    const now = nowSec();
    if (now - this._lastBarkAt < BARK_COOLDOWN_SEC) return;
    // Do not interrupt a high-priority EVA/CABAL transmission that just started
    if (now - this._lastSpeakAny < 1.1) return;

    const fac = faction === 'nod' || (typeof unitType === 'string' && unitType.startsWith('nod_')) ? 'nod' : 'gdi';
    const act = action === 'move' || action === 'attack' || action === 'ability' ? action : 'select';

    const unitEntry = (unitType && UNIT_BARKS[unitType]) || UNIT_BARKS[fac === 'nod' ? '_nod' : '_gdi'];
    const lines = (unitEntry && unitEntry[act]) || (unitEntry && unitEntry.select) || UNIT_BARKS[fac === 'nod' ? '_nod' : '_gdi'].select;
    if (!lines || lines.length === 0) return;

    const cursorKey = `${unitType || fac}:${act}`;
    const idx = (this._barkCursor[cursorKey] || 0) % lines.length;
    this._barkCursor[cursorKey] = idx + 1;
    const line = lines[idx];

    this._lastBarkAt = now;

    // Brief subtle radio-squelch click before the bark (routed through voiceGain)
    this._playRadioSquelch(fac, true);

    if (typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
    try {
      if (!this._voicesLoaded) this._pickVoices();
      if (speechSynthesis.speaking) {
        speechSynthesis.cancel();
      }
      const utter = new SpeechSynthesisUtterance(line);
      const vScale = clamp(this.volumes.voice, 0, 1);

      // Subtle vocal character tuning per unit weight & faction
      const ut = String(unitType || '');
      const isHeavyWalker = /mammoth|marv|jugg|avatar|redeemer|mcv/i.test(ut);
      const isAir = /orca|firehawk|venom|vertigo/i.test(ut);
      const isStealth = /stealth|shadow|sniper|commando/i.test(ut);

      if (fac === 'nod') {
        if (this._evaVoiceNod) utter.voice = this._evaVoiceNod;
        utter.pitch = isHeavyWalker ? 0.62 : isStealth ? 0.78 : isAir ? 0.88 : 0.76;
        utter.rate = isAir ? 1.12 : isHeavyWalker ? 0.90 : 1.02;
        utter.volume = clamp(0.80 * vScale, 0, 1);
      } else {
        if (this._evaVoiceNod && (isHeavyWalker || /rifle|missile|grenadier|zone|predator/i.test(ut))) {
          utter.voice = this._evaVoiceNod;
        } else if (this._evaVoiceGdi) {
          utter.voice = this._evaVoiceGdi;
        }
        utter.pitch = isHeavyWalker ? 0.72 : isAir ? 1.06 : isStealth ? 0.92 : 0.96;
        utter.rate = isAir ? 1.15 : isHeavyWalker ? 0.93 : 1.08;
        utter.volume = clamp(0.78 * vScale, 0, 1);
      }
      speechSynthesis.speak(utter);
    } catch (_err) {
      // Safely ignore speech synthesis browser restrictions
    }
  }

  // --------------------------------------------------------------------------
  // Dynamic Layered C&C 3 Soundtrack Sequencer & Combat Crossfade
  // --------------------------------------------------------------------------
  _boostCombat(amount) {
    this.combatHeat = clamp(this.combatHeat + amount, 0, 1);
    this.quietTimer = 0;
  }

  update(dt) {
    if (!this.ready || this.muted || this.paused || !this.ctx) return;
    if (this.ctx.state !== 'running') return;
    const clampedDt = clamp(dt || 0, 0, 0.1);

    // Track quiet time & smoothly crossfade combat layer back down after ~10s of quiet
    this.quietTimer += clampedDt;
    if (this.quietTimer < 10.0) {
      // Hold heat firmly during active skirmishes, with gentle bleed after 4s of lull
      if (this.quietTimer > 4.0) {
        this.combatHeat = Math.max(0.25, this.combatHeat - clampedDt * 0.055);
      }
    } else {
      // Smoothly crossfade combat layer down after 10s of quiet
      this.combatHeat = damp(this.combatHeat, 0, 0.45, clampedDt);
      if (this.combatHeat < 0.01) this.combatHeat = 0;
    }

    const rising = this.combatHeat > this.combatIntensity;
    this.combatIntensity = damp(this.combatIntensity, this.combatHeat, rising ? 1.85 : 0.42, clampedDt);

    // Smooth crossfade between Recon/Ambient layer and Combat layer
    const t = this.ctx.currentTime;
    const ci = this.combatIntensity;
    if (this.reconBus && this.combatBus) {
      this.reconBus.gain.setTargetAtTime(lerp(0.92, 0.34, ci), t, 0.12);
      this.combatBus.gain.setTargetAtTime(Math.max(0.0001, ci), t, 0.12);
    }

    // Advance 16th-note industrial step sequencer
    const tr = SOUNDTRACKS[this.faction] || SOUNDTRACKS.gdi;
    const bpm = lerp(tr.bpmCalm, tr.bpmCombat, ci);
    const stepDur = 60 / bpm / 4; // 16th note duration in seconds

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
    // LAYER 1: RECON / AMBIENT (Arpeggio Pulse & Radar Sonar)
    // --------------------------------------------------------
    const arpFreq = tr.arp[step];
    if (arpFreq > 0) {
      const arpAccent = step % 4 === 0 ? 1.0 : 0.62;
      this._osc({
        type: isNod ? 'sawtooth' : 'triangle',
        f0: arpFreq,
        f1: arpFreq * 0.996,
        dur: stepDur * 1.35,
        gain: 0.085 * arpAccent,
        dest: this.reconBus,
        rev: 0.35,
        attack: 0.01,
        filterType: 'lowpass',
        filterF0: isNod ? 920 : 1280,
        filterF1: 280,
        filterQ: isNod ? 3.8 : 2.2,
      });
    }

    // Subtle radar sonar pings on sparse downbeats during Recon
    if (step === 0 && bar % 2 === 1 && ci < 0.65) {
      const sf = tr.sonarFreqs[(bar >> 1) % tr.sonarFreqs.length];
      this._osc({
        type: 'sine',
        f0: sf,
        f1: sf,
        dur: 0.55,
        gain: 0.048 * (1 - ci * 0.7),
        dest: this.reconBus,
        rev: 0.72,
        attack: 0.008,
      });
    }

    // Low recon heartbeat thump every half-bar
    if ((step === 0 || step === 8) && ci < 0.55) {
      this._osc({
        type: 'sine',
        f0: 64,
        f1: 28,
        dur: 0.20,
        gain: 0.14 * (1 - ci * 0.5),
        dest: this.reconBus,
        rev: 0.15,
      });
    }

    // --------------------------------------------------------
    // LAYER 2: COMBAT (Distorted Synth-Rock Bass, Industrial Drums, Brassy Stabs)
    // --------------------------------------------------------
    if (ci < 0.03) return;

    // 1) Punchy Distorted Synth-Rock / Industrial-Metal Bassline
    const bassFreq = tr.bass[step];
    if (bassFreq > 0) {
      const accent = step % 4 === 0 ? 1.0 : 0.72;
      this._osc({
        type: 'sawtooth',
        f0: bassFreq,
        f1: bassFreq * 0.992,
        dur: stepDur * 1.12,
        gain: 0.24 * accent,
        dest: this.combatBus,
        rev: 0.12,
        attack: 0.005,
        dist: isNod ? this.curveMetal : this.curveHard,
        filterType: 'lowpass',
        filterF0: isNod ? 1450 : 1200,
        filterF1: 220,
        filterQ: isNod ? 3.5 : 2.6,
      });
      // Sub-octave weight on accented downbeats
      if (step % 4 === 0) {
        this._osc({
          type: 'sine',
          f0: bassFreq,
          f1: bassFreq * 0.98,
          dur: stepDur * 1.4,
          gain: 0.18,
          dest: this.combatBus,
        });
      }
    }

    // 2) Driving Industrial Drum Kit (Kick / Snare / Hi-Hat / Metallic Clang)
    const kickVel = tr.kick[step];
    if (kickVel > 0) {
      this._osc({
        type: 'sine',
        f0: isNod ? 128 : 112,
        f1: 30,
        dur: 0.15,
        gain: 0.34 * kickVel,
        dest: this.combatBus,
        attack: 0.003,
        dist: this.curveSoft,
      });
      // Beater click transient so kick cuts through tank fire
      this._noise({
        buf: 'white',
        dur: 0.018,
        f0: 2800,
        f1: 1100,
        type: 'bandpass',
        q: 1.5,
        gain: 0.10 * kickVel,
        dest: this.combatBus,
      });
    }

    const snareVel = tr.snare[step];
    if (snareVel > 0) {
      this._noise({
        buf: 'white',
        dur: 0.14,
        f0: isNod ? 2200 : 1850,
        f1: 420,
        type: 'bandpass',
        q: 1.1,
        gain: 0.26 * snareVel,
        dest: this.combatBus,
        rev: 0.32,
        dist: this.curveSoft,
      });
      this._osc({
        type: 'triangle',
        f0: isNod ? 215 : 190,
        f1: 95,
        dur: 0.085,
        gain: 0.18 * snareVel,
        dest: this.combatBus,
      });
    }

    const hatVel = tr.hat[step];
    if (hatVel > 0) {
      const openHat = step === 14 || step === 7;
      this._noise({
        buf: 'white',
        dur: openHat ? 0.095 : 0.032,
        f0: isNod ? 6800 : 5800,
        f1: 3600,
        type: 'highpass',
        q: 1.4,
        gain: 0.075 * hatVel,
        dest: this.combatBus,
        rev: openHat ? 0.12 : 0,
      });
    }

    const clangVel = tr.clang[step];
    if (clangVel > 0 && ci > 0.35 && bar % 2 === 0) {
      // Iconic C&C metallic industrial anvil hit
      const baseClang = isNod ? 442 : 495;
      this._osc({
        type: 'square',
        f0: baseClang,
        f1: baseClang * 0.96,
        dur: 0.18,
        gain: 0.065 * clangVel,
        dest: this.combatBus,
        rev: 0.45,
        filterType: 'bandpass',
        filterF0: 1950,
        filterF1: 1100,
        filterQ: 4.0,
      });
    }

    // 3) Aggressive Brassy Lead Stabs (enters strongly when combatIntensity > 0.28)
    if (ci > 0.28) {
      const leadIdx = (bar % 2) * 16 + step;
      const leadFreq = tr.lead[leadIdx];
      if (leadFreq > 0) {
        const leadAmp = clamp((ci - 0.22) / 0.78, 0.15, 1.0);
        // Stacked detuned brassy sawtooth + fifth harmonic for monumental war-theme punch
        this._osc({
          type: 'sawtooth',
          f0: leadFreq,
          f1: leadFreq * 0.996,
          dur: stepDur * 2.1,
          gain: 0.13 * leadAmp,
          dest: this.combatBus,
          rev: 0.38,
          attack: 0.018,
          detune: -9,
          dist: this.curveSoft,
          filterType: 'lowpass',
          filterF0: isNod ? 2600 : 3200,
          filterF1: 520,
          filterQ: 2.2,
        });
        this._osc({
          type: 'sawtooth',
          f0: leadFreq * 1.498, // Power-chord fifth!
          f1: leadFreq * 1.492,
          dur: stepDur * 1.85,
          gain: 0.075 * leadAmp,
          dest: this.combatBus,
          rev: 0.34,
          attack: 0.02,
          detune: 9,
          filterType: 'lowpass',
          filterF0: 2400,
          filterF1: 480,
          filterQ: 1.8,
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // Automatic EventBus Wiring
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
      this.combatHeat = 0;
      this.combatIntensity = 0;
      this.quietTimer = 12;
    });

    on('match:end', (payload) => {
      if (!payload) return;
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
      const heavy = wpn === 'cannon' || wpn === 'railgun' || wpn === 'obelisk' || wpn === 'sonic' || wpn === 'artillery' || wpn === 'epic' || wpn === 'bomb';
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
        this.play('ready', null, null, 1.05);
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
      // Only play local player's EVA/CABAL comms
      if (e.team !== undefined && e.team !== null && e.team !== 0) return;

      if (e.sound) {
        // UI/EVA alerts play centered unless world-specific SFX requested
        const centered = e.sound === 'alert' || e.sound === 'ready' || e.sound === 'coin' || e.sound === 'cancel' || e.sound === 'click';
        this.play(e.sound, centered ? null : e.x, centered ? null : e.z, 0.95);
      } else if (e.color && /#?(ff|e8|f0|d9|c8)[0-4]/i.test(e.color)) {
        this.play('alert', null, null, 0.85);
      } else {
        this.play('ready', null, null, 0.78);
      }

      if (e.voice !== false) {
        const line = typeof e.voice === 'string' && e.voice.length > 0 ? e.voice : e.text;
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
  }
}
