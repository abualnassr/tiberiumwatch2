// ============================================================================
// TIBERIUM WATCH V2 — Modernized C&C 3 Tactical Command HUD Controller
// DOM + SVG + Live Canvas Radar (Throttled Diffing, Zero Layout Thrashing)
// ============================================================================
import {
  FACTION_THEME,
  GRID_RES,
  MAP_HALF,
  MAP_SIZE,
  QUEUE_TAB,
  STANCE,
} from '../core/constants.js';
import {
  BUILDINGS,
  MAPS,
  POWERS,
  UNITS,
  UPGRADES,
  getBuildingSpec,
  getFactionDoctrines,
  getFactionPowers,
  getFactionUnits,
  getFactionUpgrades,
} from '../core/factions.js';
import { CAMPAIGN_MISSIONS, loadCampaignProgress } from '../core/campaign.js';
import { TUTORIAL_STEPS, isTutorialCompleted, markTutorialCompleted } from '../core/tutorial.js';
import { getLang, isRtl, setLang, t } from '../core/i18n.js';
import { clamp } from '../core/math.js';

const RADAR_SIZE = 220;
const POWER_CELLS = 20;

const IS_TOUCH_DEVICE =
  typeof window !== 'undefined' &&
  ((navigator.maxTouchPoints > 1) ||
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    /iPad|iPhone|iPod|Android/i.test(navigator.userAgent || ''));

const TABS = [
  { id: QUEUE_TAB.STRUCTURES, labelKey: 'tabStructures', isStructure: true },
  { id: QUEUE_TAB.DEFENSES, labelKey: 'tabDefenses', isStructure: true },
  { id: QUEUE_TAB.INFANTRY, labelKey: 'tabInfantry', isStructure: false },
  { id: QUEUE_TAB.VEHICLES, labelKey: 'tabVehicles', isStructure: false },
  { id: QUEUE_TAB.AIRCRAFT, labelKey: 'tabAircraft', isStructure: false },
];

const STANCE_DEFS = [
  { id: STANCE.AGGRESSIVE, labelKey: 'stanceAggressive' },
  { id: STANCE.GUARD, labelKey: 'stanceGuard' },
  { id: STANCE.HOLD_GROUND, labelKey: 'stanceHold' },
  { id: STANCE.HOLD_FIRE, labelKey: 'stanceHoldFire' },
];

const ABILITY_META = {
  foxhole:    { label: 'DIG IN',     short: 'FOXHOLE',    targeting: false, desc: 'Riflemen dig a defensive sandbag Foxhole bunker.' },
  jumpjet:    { label: 'JUMPJET',    short: 'JUMPJET',    targeting: true,  desc: 'Leap over cliffs and obstacles to target ground.' },
  deploy:     { label: 'DEPLOY',     short: 'DEPLOY',     targeting: false, desc: 'Unpack into a stationary build-radius structure.' },
  evacuate:   { label: 'EVACUATE',   short: 'EVACUATE',   targeting: false, desc: 'Unload all garrisoned infantry passengers.' },
  commandeer: { label: 'COMMANDEER', short: 'COMMANDEER', targeting: true,  desc: 'Strip a friendly Flame Tank, Stealth Tank, or Attack Bike for permanent Avatar upgrades.' },
  rtb:        { label: 'RTB RELOAD', short: 'RTB',        targeting: false, desc: 'Return to nearest Airfield / Air Tower to rearm & repair.' },
  strato:     { label: 'STRATO',     short: 'STRATO',     targeting: true,  desc: 'Stratofighter high-altitude booster strike to target location.' },
  rage:       { label: 'RAGE GEN',   short: 'RAGE GEN',   targeting: false, desc: 'Emit psychic rage pulse forcing nearby enemies to attack each other!' },
};

const CURSOR_CLASSES = [
  'cursor-move',
  'cursor-attack',
  'cursor-attackMove',
  'cursor-capture',
  'cursor-repair',
  'cursor-sell',
  'cursor-power',
  'cursor-garrison',
  'cursor-commandeer',
  'cursor-super',
  'cursor-invalid',
];

function formatCredits(n) {
  return '$' + Math.max(0, Math.round(n)).toLocaleString('en-US');
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getProducerPrefix(type) {
  switch (type) {
    case 'cyard': return 'CY';
    case 'crane': return 'CR';
    case 'barracks': return 'BR';
    case 'factory': return 'WF';
    case 'airfield': return 'AF';
    default: return 'PR';
  }
}

function makeFallbackPortrait(label, faction, accentOverride) {
  const isNod = faction === 'nod';
  const bg1 = isNod ? '#2b0d12' : '#132236';
  const bg2 = isNod ? '#0c0406' : '#08101a';
  const stroke = accentOverride || (isNod ? '#ff4a58' : '#4cc3ff');
  const gold = isNod ? '#e82e3c' : '#f2b830';
  const code = escapeHtml((label || 'UNIT').replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 5).toUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>
    <rect width="128" height="128" fill="url(#g)"/>
    <path d="M12 24V12h12M104 12h12v12M116 104v12h-12M24 116H12v-12" fill="none" stroke="${stroke}" stroke-width="2.5" opacity="0.65"/>
    <polygon points="64,22 98,42 98,82 64,102 30,82 30,42" fill="none" stroke="${gold}" stroke-width="2" opacity="0.45"/>
    <text x="64" y="68" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="18" letter-spacing="2" fill="${stroke}">${code}</text>
  </svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

function getPowerIconSvg(powerId, color) {
  const c = color || '#4cc3ff';
  switch (powerId) {
    case 'gdi_scan':
      return `<svg viewBox="0 0 28 28" width="24" height="24"><circle cx="14" cy="14" r="10" fill="none" stroke="${c}" stroke-width="1.8"/><circle cx="14" cy="14" r="5" fill="none" stroke="${c}" stroke-width="1.4" opacity="0.65"/><line x1="14" y1="14" x2="21" y2="7" stroke="${c}" stroke-width="2"/><circle cx="14" cy="14" r="2" fill="${c}"/></svg>`;
    case 'gdi_orca':
      return `<svg viewBox="0 0 28 28" width="24" height="24"><path d="M14 3l4 8 7 3-7 2-2 9-2-6-2 6-2-9-7-2 7-3z" fill="${c}"/></svg>`;
    case 'gdi_droppods':
      return `<svg viewBox="0 0 28 28" width="24" height="24"><path d="M6 4l4 8M14 2v10M22 4l-4 8" stroke="${c}" stroke-width="1.8"/><polygon points="14,13 19,22 14,26 9,22" fill="${c}"/></svg>`;
    case 'nod_cloak':
      return `<svg viewBox="0 0 28 28" width="24" height="24"><path d="M4 14c3-5 7-7 10-7s7 2 10 7c-3 5-7 7-10 7s-7-2-10-7z" fill="none" stroke="${c}" stroke-width="1.8" stroke-dasharray="3 2"/><circle cx="14" cy="14" r="3.5" fill="${c}"/></svg>`;
    case 'nod_catalyst':
      return `<svg viewBox="0 0 28 28" width="24" height="24"><polygon points="14,3 24,23 4,23" fill="none" stroke="${c}" stroke-width="2"/><circle cx="14" cy="17" r="3.5" fill="${c}"/></svg>`;
    case 'nod_vapor':
      return `<svg viewBox="0 0 28 28" width="24" height="24"><circle cx="14" cy="14" r="8" fill="none" stroke="${c}" stroke-width="2"/><path d="M14 4v20M4 14h20" stroke="${c}" stroke-width="1.6"/><circle cx="14" cy="14" r="3.5" fill="${c}"/></svg>`;
    case 'ion':
      return `<svg viewBox="0 0 32 32" width="28" height="28"><circle cx="16" cy="16" r="12" fill="none" stroke="#4cc3ff" stroke-width="2" stroke-dasharray="5 3"/><line x1="16" y1="2" x2="16" y2="30" stroke="#ffffff" stroke-width="3"/><circle cx="16" cy="16" r="5" fill="#4cc3ff"/></svg>`;
    case 'nuke':
      return `<svg viewBox="0 0 32 32" width="28" height="28"><circle cx="16" cy="16" r="12" fill="none" stroke="#ff4a58" stroke-width="2"/><circle cx="16" cy="16" r="3.2" fill="#ffd84d"/><path d="M16 11L11 5h10zM12 18L5 22l3-8zM20 18l7 4-3-8z" fill="#ff4a58"/></svg>`;
    default:
      return `<svg viewBox="0 0 28 28" width="24" height="24"><polygon points="14,3 25,14 14,25 3,14" fill="none" stroke="${c}" stroke-width="2"/></svg>`;
  }
}

export class HUDController {
  constructor(rootEl, state, sim, sceneRenderer, modelManager, bus, callbacks = {}) {
    this.rootEl = rootEl;
    this.state = state;
    this.sim = sim;
    this.sceneRenderer = sceneRenderer;
    this.modelManager = modelManager;
    this.bus = bus;
    this.callbacks = callbacks || {};

    this.activeTab = QUEUE_TAB.STRUCTURES;
    this.muted = false;
    this._domAccum = 0;
    this._radarAccum = 0;
    this._lastPhase = null;
    this._lastFaction = null;
    this._activeCursor = '';
    this._fallbackPortraits = new Map();
    this._portraitCache = new Map();
    this._tileMap = new Map();
    this._tileGridSignature = '';
    this._subtabSignature = '';
    this._powerBarFaction = '';
    this._upgBarFaction = '';
    this._selSignature = '';
    this._lastSelStripHtml = '';
    this._lastActionRowHtml = '';
    this._alerts = [];
    this._pings = [];
    this._transmitTimer = 0;
    this._lastAlertPos = null;
    this._tooltipTarget = null;
    this._radarMapRef = null;
    this._radarTerrainCanvas = null;
    this._radarDragging = false;
    this._displayCredits = state.teams?.[state.playerTeam]?.credits ?? 10000;
    this.settingsOpen = false;
    this.doctrineOpen = false;
    this.photoMode = false;
    this.sidebarCollapsed = false;
    this._deckBuildTab = QUEUE_TAB.STRUCTURES;
    this._deckProdMap = new Map();
    this._deckProdSig = '';
    this._lastCampaignHtml = '';
    this._tutTracker = null;
    this._tutSpotlights = [];

    // Setup choices on title screen
    this.setup = {
      playerFaction: state.teams?.[0]?.faction || 'gdi',
      mapId: state.mapId || 'dustbowl',
      difficulty: state.teams?.[1]?.difficulty || 'normal',
      controlScheme: state.controlScheme || 'modern',
    };

    this._buildDOM();
    this._bindEvents();
    this._bindBus();
    this._syncTheme();
    this._renderTitleScreen();
    this._syncVisibility();
  }

  // --------------------------------------------------------------------------
  // DOM SKELETON CONSTRUCTION (Created once; updated in place for zero thrash)
  // --------------------------------------------------------------------------
  _buildDOM() {
    this.rootEl.classList.add('tw-root');
    if (IS_TOUCH_DEVICE) {
      this.rootEl.classList.add('is-touch');
    }
    this.rootEl.innerHTML = `
      <div id="marquee-box"></div>

      <!-- CINEMATIC TITLE / SKIRMISH SCREEN -->
      <section class="tw-title-screen" data-el="titleScreen"></section>

      <!-- IN-GAME HUD -->
      <div class="tw-hud tw-hidden" data-el="inGameHud">
        <!-- Cinematic Photo Mode Exit Pill (visible only when HUD is hidden via H or 📷) -->
        <button class="tw-photo-exit tw-hidden" data-el="photoExit" title="Exit Cinematic Photo Mode (H)">📷 EXIT PHOTO MODE (H)</button>

        <!-- Top Utility Bar -->
        <header class="tw-topbar tw-panel" data-el="topBar">
          <span class="tw-clock" data-el="clock">00:00</span>
          <span class="tw-storm-pill tw-hidden" data-el="stormPill">⚡ ION STORM</span>
          <span class="tw-top-sep"></span>
          <button class="tw-util-btn tw-doctrine-btn" data-action="doctrine" data-el="btnDoctrine" title="Commander Doctrine Perks (D)">★ DOCTRINE <span class="tw-doc-badge tw-hidden" data-el="docBadge">1</span></button>
          <button class="tw-util-btn tw-slowmo-btn" data-action="slowmo" title="Tactical Bullet-Time 0.35x (T)">⚡ SLOW</button>
          <button class="tw-util-btn" data-action="speed" title="Game Speed">1x</button>
          <button class="tw-util-btn" data-action="pause" title="Pause">II</button>
          <button class="tw-util-btn active" data-action="fog" title="Toggle Fog of War">FOG</button>
          <button class="tw-util-btn" data-action="controls" title="Toggle Control Scheme">MODERN</button>
          <span class="tw-top-sep"></span>
          <button class="tw-util-btn" data-action="photo" title="Cinematic Photo Mode — Hide HUD (H)">📷</button>
          <button class="tw-util-btn" data-action="lang">عربي</button>
          <button class="tw-util-btn" data-action="mute">SFX</button>
          <button class="tw-util-btn" data-action="settings" data-el="btnSettings" title="Settings &amp; Tactical Guide (F1)">⚙ <span class="tw-util-lbl">SETTINGS</span></button>
          <button class="tw-util-btn" data-action="menu">MENU</button>
        </header>

        <!-- Active Command / Placement Banner -->
        <div class="tw-mode-banner tw-hidden" data-el="modeBanner"></div>

        <!-- Interactive Beginner Tutorial Coach Card -->
        <section class="tw-tut-card tw-panel tw-brackets tw-hidden" data-el="tutCard"></section>

        <!-- Top-Left Generals Resource Pill + Compact EVA Live Comms + Campaign Objectives -->
        <aside class="tw-comms" data-el="commsBox">
          <div class="tw-gen-pill tw-interactive" data-el="genPill" title="Credits · Power Grid · Active Forces">
            <span class="tw-gp-item tw-gp-credits" data-el="genCredits">$10,000</span>
            <span class="tw-gp-sep"></span>
            <span class="tw-gp-item tw-gp-power" data-el="genPower">⚡ 0/0</span>
            <span class="tw-gp-sep"></span>
            <span class="tw-gp-item tw-gp-units" data-el="genUnits">🛡 0</span>
          </div>
          <div class="tw-comms-header tw-panel tw-brackets" data-el="commsHeader">
            <div class="tw-portrait-frame">
              <img data-el="evaPortrait" src="./assets/v2/ui/eva_gdi.webp" alt="EVA" />
            </div>
            <div class="tw-comms-meta">
              <div class="tw-comms-title-row">
                <span class="tw-comms-name" data-el="commsTitle">EVA // GDI TACTICAL</span>
                <div class="tw-comms-eq"><span></span><span></span><span></span><span></span></div>
              </div>
              <div class="tw-comms-active-msg" data-el="commsMsg">Battlefield control established.</div>
              <div class="tw-comms-hint" data-el="commsHint">SPACE: Focus Last Alert</div>
            </div>
          </div>
          <div class="tw-campaign-box tw-panel tw-hidden" data-el="campaignBox"></div>
          <div class="tw-alert-feed" data-el="alertFeed"></div>
        </aside>

        <!-- Left Support Powers & Superweapon Bar -->
        <aside class="tw-powers-bar" data-el="powersBar">
          <div class="tw-powers-label" data-el="powersLabel">SUPPORT POWERS</div>
          <div data-el="powersList" style="display:flex;flex-direction:column;gap:7px;"></div>
          <div data-el="superSlot"></div>
        </aside>

        <!-- Compact Floating Touch-Command Bar (auto-shown on coarse-pointer & .is-touch devices) -->
        <nav class="tw-touch-bar tw-panel" data-el="touchBar" aria-label="Touch Commands">
          <button class="tw-touch-btn" data-touch-cmd="boxSelect" data-el="touchBox">BOX</button>
          <button class="tw-touch-btn" data-touch-cmd="attackMove" data-el="touchAtk">ATK</button>
          <button class="tw-touch-btn" data-touch-cmd="reverse" data-el="touchRev">REV</button>
          <button class="tw-touch-btn" data-touch-cmd="stop" data-el="touchStop">STOP</button>
          <button class="tw-touch-btn tw-touch-btn-desel" data-touch-cmd="desel" data-el="touchDesel">DESEL</button>
        </nav>

        <!-- Right C&C 3 Command Sidebar + Inner Vertical Power Meter -->
        <aside class="tw-sidebar-wrap" data-el="sidebarWrap">
          <button class="tw-sidebar-toggle" data-el="sidebarToggle" title="Toggle Command Sidebar" aria-label="Toggle Command Sidebar">▶</button>

          <div class="tw-power-strip" data-el="powerStrip" title="Power Grid">
            <div class="tw-power-bolt">⚡</div>
            <div class="tw-power-cells" data-el="powerCells"></div>
            <div class="tw-power-readout" data-el="powerReadout">0/0</div>
          </div>

          <div class="tw-sidebar tw-panel" data-el="sidebar">
            <!-- Credits & Storage Gauge -->
            <div class="tw-econ-box" data-el="econBox">
              <div class="tw-econ-row">
                <span class="tw-credits-val" data-el="creditsVal">$10,000</span>
                <span class="tw-storage-cap" data-el="storageCap">/ $4,500</span>
              </div>
              <div class="tw-storage-track">
                <div class="tw-storage-fill" data-el="storageFill"></div>
              </div>
              <div class="tw-low-power-banner tw-hidden" data-el="lowPowerBanner">LOW POWER</div>
            </div>

            <!-- 220x220 Live Tactical Radar Minimap -->
            <div class="tw-radar-frame tw-brackets">
              <canvas class="tw-radar-canvas" width="${RADAR_SIZE}" height="${RADAR_SIZE}" data-el="radarCanvas"></canvas>
              <div class="tw-radar-offline tw-hidden" data-el="radarOffline">
                <div class="tw-radar-offline-title" data-el="radarOfflineTitle">RADAR OFFLINE</div>
                <div class="tw-radar-offline-sub" data-el="radarOfflineSub">Build Command Post / Ops Center</div>
              </div>
            </div>

            <!-- Mode Tool Strip -->
            <div class="tw-mode-strip" data-el="modeStrip">
              <button class="tw-mode-btn" data-mode="repair" data-el="btnRepair">REPAIR</button>
              <button class="tw-mode-btn" data-mode="sell" data-el="btnSell">SELL</button>
              <button class="tw-mode-btn" data-mode="powerDown" data-el="btnPwr">PWR</button>
              <button class="tw-mode-btn" data-mode="hq" data-el="btnHq">HQ</button>
            </div>

            <!-- 5 Production Category Tabs -->
            <div class="tw-cat-tabs" data-el="catTabs"></div>

            <!-- Multi-Queue Producer Sub-Tabs -->
            <div class="tw-subtabs" data-el="subTabs"></div>

            <!-- 2-Column Build Grid -->
            <div class="tw-build-grid" data-el="buildGrid"></div>

            <!-- Upgrades Strip -->
            <div class="tw-upgrades-section">
              <div class="tw-section-hdr">
                <span data-el="upgradesLabel">UPGRADES</span>
              </div>
              <div class="tw-upgrades-row" data-el="upgradesRow"></div>
            </div>
          </div>
        </aside>

        <!-- Bottom Selected Unit / Building Command Deck -->
        <section class="tw-command-deck tw-panel tw-brackets tw-hidden" data-el="commandDeck">
          <div class="tw-deck-top">
            <div class="tw-sel-summary" data-el="selSummary">
              <div class="tw-sel-title" data-el="selTitle"></div>
              <div class="tw-sel-sub" data-el="selSub"></div>
            </div>
            <div class="tw-sel-strip" data-el="selStrip"></div>
            <div class="tw-deck-controls" data-el="deckControls">
              <div class="tw-stance-row" data-el="stanceRow"></div>
              <div class="tw-action-row" data-el="actionRow"></div>
            </div>
          </div>
          <div class="tw-deck-prod-wrap tw-hidden" data-el="deckProdWrap">
            <div class="tw-deck-prod-hdr" data-el="deckProdHdr"></div>
            <div class="tw-deck-prod-row" data-el="deckProdRow"></div>
          </div>
        </section>

        <!-- Floating Rich Tooltip -->
        <div class="tw-tooltip tw-hidden" data-el="tooltip"></div>
      </div>

      <!-- SETTINGS, AUDIO MIXER & TACTICAL COUNTER GUIDE MODAL -->
      <section class="tw-settings-overlay tw-hidden" data-el="settingsModal" role="dialog" aria-modal="true"></section>

      <!-- COMMANDER DOCTRINE PERKS TREE MODAL -->
      <section class="tw-settings-overlay tw-hidden" data-el="doctrineModal" role="dialog" aria-modal="true"></section>

      <!-- VICTORY / DEFEAT DEBRIEF MODAL -->
      <section class="tw-debrief-overlay tw-hidden" data-el="debriefModal"></section>
    `;

    this.els = {};
    for (const node of this.rootEl.querySelectorAll('[data-el]')) {
      this.els[node.dataset.el] = node;
    }

    // Build 20 vertical power cells once
    const cellsFrag = document.createDocumentFragment();
    this._powerCellEls = [];
    for (let i = 0; i < POWER_CELLS; i++) {
      const cell = document.createElement('div');
      cell.className = 'tw-power-cell';
      cellsFrag.appendChild(cell);
      this._powerCellEls.push(cell);
    }
    this.els.powerCells.appendChild(cellsFrag);

    // Build 5 category tabs once
    this._catTabEls = {};
    for (const tab of TABS) {
      const btn = document.createElement('button');
      btn.className = 'tw-cat-tab';
      btn.dataset.tab = tab.id;
      btn.innerHTML = `<span class="tw-tab-label">${t(tab.labelKey)}</span><span class="tw-tab-dot tw-hidden"></span>`;
      this.els.catTabs.appendChild(btn);
      this._catTabEls[tab.id] = btn;
    }

    // Build 4 stance buttons once
    this._stanceEls = {};
    for (const st of STANCE_DEFS) {
      const btn = document.createElement('button');
      btn.className = 'tw-stance-btn';
      btn.dataset.stance = st.id;
      btn.textContent = t(st.labelKey);
      this.els.stanceRow.appendChild(btn);
      this._stanceEls[st.id] = btn;
    }

    this.radarCtx = this.els.radarCanvas.getContext('2d');
    this._syncSidebarToggleGlyph();
  }

  // --------------------------------------------------------------------------
  // EVENT BINDING (Delegated click/contextmenu/hover/radar)
  // --------------------------------------------------------------------------
  _bindEvents() {
    // Prevent native context menu on HUD panels
    this.rootEl.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.tw-sidebar, .tw-powers-bar, .tw-command-deck, .tw-topbar, .tw-touch-bar, .tw-settings-overlay')) {
        e.preventDefault();
      }
    });

    // Global F1 (Settings), T (Bullet-Time Slow-Mo), H (Photo Mode), D (Commander Doctrine)
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F1') {
        e.preventDefault();
        this.toggleSettings();
      } else if (e.code === 'KeyT' && this.state.phase === 'play' && !this.settingsOpen && !this.doctrineOpen) {
        e.preventDefault();
        if (typeof this.callbacks.onToggleSlowMo === 'function') {
          this.callbacks.onToggleSlowMo();
        } else {
          this.state.slowMo = !this.state.slowMo;
        }
        this._updateTopBarLabels();
      } else if (e.code === 'KeyH' && this.state.phase === 'play' && !this.settingsOpen && !this.doctrineOpen) {
        e.preventDefault();
        this.togglePhotoMode();
      } else if (e.code === 'KeyD' && this.state.phase === 'play' && !this.settingsOpen && !this.photoMode) {
        e.preventDefault();
        this.toggleDoctrine();
      } else if (e.code === 'Escape') {
        if (this.doctrineOpen) this.toggleDoctrine(false);
        else if (this.photoMode) this.togglePhotoMode(false);
        else if (this.settingsOpen && this.state.phase !== 'play') this.toggleSettings(false);
      }
    });

    this.els.photoExit?.addEventListener('click', () => this.togglePhotoMode(false));

    // Hybrid touch detection fallback (e.g. iPadOS with trackpad/Pencil initially reporting pointer:fine)
    if (!IS_TOUCH_DEVICE && typeof window !== 'undefined') {
      window.addEventListener('touchstart', () => {
        this.rootEl.classList.add('is-touch');
      }, { passive: true, once: true });
    }

    // Sidebar collapse/expand toggle (touch devices & narrow viewports <= 1024px)
    this.els.sidebarToggle.addEventListener('click', () => {
      this.sidebarCollapsed = !this.sidebarCollapsed;
      this.els.inGameHud.classList.toggle('sidebar-collapsed', this.sidebarCollapsed);
      this._syncSidebarToggleGlyph();
    });

    // Compact floating touch-command bar (BOX / ATK / REV / STOP / DESEL)
    this.els.touchBar.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-touch-cmd]');
      if (!btn) return;
      const cmd = btn.dataset.touchCmd;
      if (cmd === 'desel') {
        this.state.placingBuilding = null;
        this.state.commandMode = null;
        this.state.selection = [];
        this.bus?.emit?.('ui:selectionChanged', { ids: [] });
        this._syncCommandDeck();
        this._syncClockAndModeBanner();
      } else if (cmd === 'stop') {
        const unitIds = this._selectedPlayerUnitIds();
        if (unitIds.length > 0) this.sim?.commandStop?.(unitIds);
        this.state.commandMode = null;
      } else {
        this.state.placingBuilding = null;
        this.state.commandMode = this.state.commandMode === cmd ? null : cmd;
      }
      this._syncModeButtons();
    });

    // Top utility bar actions
    this.els.topBar.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const act = btn.dataset.action;
      if (act === 'doctrine') {
        this.toggleDoctrine();
      } else if (act === 'photo') {
        this.togglePhotoMode();
      } else if (act === 'slowmo') {
        if (typeof this.callbacks.onToggleSlowMo === 'function') {
          this.callbacks.onToggleSlowMo();
        } else {
          this.state.slowMo = !this.state.slowMo;
        }
        this._updateTopBarLabels();
      } else if (act === 'speed') {
        this.state.speed = this.state.speed >= 2 ? 1 : 2;
        btn.textContent = `${this.state.speed}x`;
        btn.classList.toggle('active', this.state.speed > 1);
      } else if (act === 'pause') {
        this.state.paused = !this.state.paused;
        btn.textContent = this.state.paused ? '▶' : 'II';
        btn.classList.toggle('active', this.state.paused);
      } else if (act === 'fog') {
        this.state.fogEnabled = !this.state.fogEnabled;
        btn.classList.toggle('active', this.state.fogEnabled);
      } else if (act === 'controls') {
        this.state.controlScheme = this.state.controlScheme === 'modern' ? 'classic' : 'modern';
        this.setup.controlScheme = this.state.controlScheme;
        this._updateTopBarLabels();
        if (this.settingsOpen) this._renderSettingsModal();
      } else if (act === 'lang') {
        setLang(getLang() === 'en' ? 'ar' : 'en');
        this.refreshLanguage();
      } else if (act === 'mute') {
        this.muted = !this.muted;
        if (typeof this.callbacks.onToggleAudio === 'function') {
          const res = this.callbacks.onToggleAudio(this.muted);
          if (typeof res === 'boolean') this.muted = res;
        }
        btn.textContent = this.muted ? 'MUTE' : 'SFX';
        btn.classList.toggle('active', !this.muted);
      } else if (act === 'settings') {
        this.toggleSettings();
      } else if (act === 'menu') {
        this.toggleSettings(false);
        this.toggleDoctrine(false);
        this.togglePhotoMode(false);
        this._clearModes();
        if (typeof this.callbacks.onReturnTitle === 'function') {
          this.callbacks.onReturnTitle();
        } else {
          this.state.phase = 'title';
        }
        this._syncVisibility();
      }
    });

    // Mode tool strip (REPAIR / SELL / PWR / HQ)
    this.els.modeStrip.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mode]');
      if (!btn) return;
      const mode = btn.dataset.mode;
      if (mode === 'hq') {
        this.focusHQ();
        return;
      }
      this.state.placingBuilding = null;
      this.state.commandMode = this.state.commandMode === mode ? null : mode;
      this._syncModeButtons();
    });

    // 5 Category Tabs
    this.els.catTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tab]');
      if (!btn) return;
      const tabId = btn.dataset.tab;
      this.activeTab = tabId;
      this._tileGridSignature = '';
      this._syncSidebar(true);
    });

    // Multi-queue Producer Sub-Tabs
    this.els.subTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-producer-id]');
      if (!btn) return;
      const prodId = Number(btn.dataset.producerId);
      const team = this._playerTeam();
      if (team) {
        team.activeQueueProducer[this.activeTab] = prodId;
        this._syncSidebar(true);
      }
    });

    this.els.subTabs.addEventListener('dblclick', (e) => {
      const btn = e.target.closest('[data-producer-id]');
      if (!btn) return;
      const prodId = Number(btn.dataset.producerId);
      const b = this.state.buildings.find((x) => x.id === prodId && !x.dead);
      if (b && this.sceneRenderer?.focusOn) {
        this.sceneRenderer.focusOn(b.x, b.z, false);
      }
    });

    // Build Grid left-click (queue/place) & right-click (cancel/refund)
    this.els.buildGrid.addEventListener('click', (e) => {
      const tile = e.target.closest('[data-item-id]');
      if (!tile) return;
      const itemId = tile.dataset.itemId;
      const isStruct = tile.dataset.isStruct === '1';
      this._handleBuildTileClick(itemId, isStruct, e.shiftKey);
    });

    this.els.buildGrid.addEventListener('contextmenu', (e) => {
      const tile = e.target.closest('[data-item-id]');
      if (!tile) return;
      e.preventDefault();
      const itemId = tile.dataset.itemId;
      const isStruct = tile.dataset.isStruct === '1';
      this._handleBuildTileCancel(itemId, isStruct);
    });

    // Upgrades strip click / right-click
    this.els.upgradesRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-upg-id]');
      if (!btn || btn.classList.contains('done') || btn.classList.contains('locked')) return;
      const upgId = btn.dataset.upgId;
      this.sim?.queueUpgrade?.(this.state.playerTeam, upgId);
      this._syncUpgrades();
    });

    this.els.upgradesRow.addEventListener('contextmenu', (e) => {
      const btn = e.target.closest('[data-upg-id]');
      if (!btn) return;
      e.preventDefault();
      const team = this._playerTeam();
      if (team?.researchQueue?.id === btn.dataset.upgId) {
        this.sim?.cancelUpgrade?.(this.state.playerTeam);
        this._syncUpgrades();
      }
    });

    // Support Powers & Superweapon clicks
    this.els.powersBar.addEventListener('click', (e) => {
      const pBtn = e.target.closest('[data-power-id]');
      if (pBtn && !pBtn.classList.contains('locked') && !pBtn.classList.contains('cooling')) {
        const pid = pBtn.dataset.powerId;
        const mode = `power:${pid}`;
        this.state.placingBuilding = null;
        this.state.commandMode = this.state.commandMode === mode ? null : mode;
        this._syncModeButtons();
        return;
      }
      const sBtn = e.target.closest('[data-super-btn]');
      if (sBtn) {
        const team = this._playerTeam();
        if (team?.superweapon?.ready) {
          this.state.placingBuilding = null;
          this.state.commandMode = this.state.commandMode === 'superweapon' ? null : 'superweapon';
          this._syncModeButtons();
        }
      }
    });

    // Stance buttons
    this.els.stanceRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-stance]');
      if (!btn) return;
      const unitIds = this._selectedPlayerUnitIds();
      if (unitIds.length > 0) {
        this.sim?.setStance?.(unitIds, btn.dataset.stance);
        this._syncCommandDeck();
      }
    });

    // Contextual action buttons
    this.els.actionRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cmd]');
      if (!btn) return;
      this._handleDeckAction(btn.dataset.cmd);
    });

    // Contextual asset production / upgrades / powers shelf inside Command Deck
    this.els.deckProdWrap.addEventListener('click', (e) => {
      const tabBtn = e.target.closest('[data-deck-tab]');
      if (tabBtn) {
        this._deckBuildTab = tabBtn.dataset.deckTab;
        this._deckProdSig = '';
        this._syncCommandDeck();
        return;
      }
      const tile = e.target.closest('[data-deck-kind]');
      if (!tile) return;
      this._handleDeckProdClick(tile.dataset.deckKind, tile.dataset.deckId, tile.dataset.deckProdId, e.shiftKey);
    });

    this.els.deckProdWrap.addEventListener('contextmenu', (e) => {
      const tile = e.target.closest('[data-deck-kind]');
      if (!tile) return;
      e.preventDefault();
      this._handleDeckProdCancel(tile.dataset.deckKind, tile.dataset.deckId, tile.dataset.deckProdId);
    });

    // Selection card click (focus single or shift-remove)
    this.els.selStrip.addEventListener('click', (e) => {
      const card = e.target.closest('[data-ent-id]');
      if (!card) return;
      const id = Number(card.dataset.entId);
      if (e.shiftKey) {
        this.state.selection = this.state.selection.filter((x) => x !== id);
      } else {
        this.state.selection = [id];
        const ent = this._findEntityById(id);
        if (ent && this.sceneRenderer?.focusOn) {
          this.sceneRenderer.focusOn(ent.x, ent.z, false);
        }
      }
      this.bus?.emit?.('ui:selectionChanged', { ids: this.state.selection });
      this._syncCommandDeck();
    });

    // Alert feed click -> jump camera to alert coords
    this.els.alertFeed.addEventListener('click', (e) => {
      const item = e.target.closest('[data-alert-x]');
      if (!item) return;
      const ax = parseFloat(item.dataset.alertX);
      const az = parseFloat(item.dataset.alertZ);
      if (Number.isFinite(ax) && Number.isFinite(az)) {
        this.sceneRenderer?.focusOn?.(ax, az, false);
      }
    });

    // Floating Tooltip hover delegation (skip touch pointers so taps never leave stuck tooltips on iPad)
    const handleHover = (e) => {
      if (e.pointerType === 'touch') return;
      const target = e.target.closest('[data-tt-kind]');
      if (!target) {
        if (this._tooltipTarget) {
          this._tooltipTarget = null;
          this.els.tooltip.classList.add('tw-hidden');
        }
        return;
      }
      if (target !== this._tooltipTarget) {
        this._tooltipTarget = target;
        this._renderTooltip(target);
      }
      this._positionTooltip(target);
    };
    this.els.sidebar.addEventListener('pointermove', handleHover);
    this.els.powersBar.addEventListener('pointermove', handleHover);
    this.els.actionRow.addEventListener('pointermove', handleHover);
    this.els.sidebar.addEventListener('pointerleave', () => this._hideTooltip());
    this.els.powersBar.addEventListener('pointerleave', () => this._hideTooltip());
    this.els.actionRow.addEventListener('pointerleave', () => this._hideTooltip());

    // Interactive Radar Canvas
    const radar = this.els.radarCanvas;
    radar.addEventListener('contextmenu', (e) => e.preventDefault());
    radar.addEventListener('pointerdown', (e) => {
      const team = this._playerTeam();
      if (!team || !team.hasRadar || team.lowPower) return;
      const pt = this._radarClientToWorld(e.clientX, e.clientY);
      if (!pt) return;

      if (e.button === 0) {
        // If targeting a support power or superweapon, fire at minimap coords!
        if (this.state.commandMode === 'superweapon') {
          this.sim?.fireSuperweapon?.(this.state.playerTeam, pt.x, pt.z);
          this.state.commandMode = null;
          this._syncModeButtons();
          return;
        }
        if (this.state.commandMode && this.state.commandMode.startsWith('power:')) {
          const pid = this.state.commandMode.slice(6);
          this.sim?.activateSupportPower?.(this.state.playerTeam, pid, pt.x, pt.z);
          this.state.commandMode = null;
          this._syncModeButtons();
          return;
        }
        this._radarDragging = true;
        radar.setPointerCapture?.(e.pointerId);
        this.sceneRenderer?.focusOn?.(pt.x, pt.z, true);
      } else if (e.button === 2) {
        const unitIds = this._selectedPlayerUnitIds();
        if (unitIds.length > 0) {
          const isAM = this.state.commandMode === 'attackMove';
          const isRev = this.state.commandMode === 'reverse';
          this.sim?.commandMove?.(unitIds, pt.x, pt.z, {
            attackMove: isAM,
            reverse: isRev,
          });
          if (isAM || isRev) {
            this.state.commandMode = null;
            this._syncModeButtons();
          }
        }
      }
    });

    radar.addEventListener('pointermove', (e) => {
      if (!this._radarDragging) return;
      const pt = this._radarClientToWorld(e.clientX, e.clientY);
      if (pt) this.sceneRenderer?.focusOn?.(pt.x, pt.z, true);
    });

    const endRadarDrag = () => { this._radarDragging = false; };
    radar.addEventListener('pointerup', endRadarDrag);
    radar.addEventListener('pointercancel', endRadarDrag);
  }

  _bindBus() {
    if (!this.bus?.on) return;

    this.bus.on('eva:alert', (payload) => {
      if (!payload) return;
      if (payload.team != null && payload.team !== this.state.playerTeam) return;
      this.pushAlert(payload);
    });

    this.bus.on('ui:ping', (payload) => {
      if (!payload) return;
      if (payload.team != null && payload.team !== this.state.playerTeam) return;
      this._pings.push({
        x: payload.x,
        z: payload.z,
        color: payload.color || '#ff4a58',
        age: 0,
        maxAge: 2.6,
      });
    });

    this.bus.on('ui:selectionChanged', () => {
      const teamId = this.state.playerTeam;
      const team = this._playerTeam();
      if (team && this.state.selection.length === 1) {
        const ent = this._findEntityById(this.state.selection[0]);
        if (ent && !ent.dead && ent.kind === 'building' && ent.team === teamId && ent.constructProg >= 1) {
          if (ent.spec?.produces) {
            this.activeTab = ent.spec.produces;
            team.activeQueueProducer[ent.spec.produces] = ent.id;
            this._tileGridSignature = '';
            this._syncSidebar(true);
          } else if (Array.isArray(ent.spec?.queueGrants) && ent.spec.queueGrants.length > 0) {
            const targetTab = (this.activeTab === QUEUE_TAB.STRUCTURES || this.activeTab === QUEUE_TAB.DEFENSES)
              ? this.activeTab
              : QUEUE_TAB.STRUCTURES;
            this.activeTab = targetTab;
            this._deckBuildTab = targetTab;
            team.activeQueueProducer[targetTab] = ent.id;
            this._tileGridSignature = '';
            this._syncSidebar(true);
          }
        }
      }
      this._deckProdSig = '';
      this._syncCommandDeck();
    });

    this.bus.on('portraits:updated', () => {
      this._refreshPortraits();
    });

    this.bus.on('ui:commandMarker', (payload) => {
      if (this._tutTracker && payload && (payload.kind === 'move' || payload.kind === 'attackMove' || payload.kind === 'attack')) {
        this._tutTracker.moveCommands++;
      }
    });

    this.bus.on('power:activated', () => {
      if (this._tutTracker) {
        this._tutTracker.powersUsed++;
      }
    });

    this.bus.on('match:start', () => {
      this._alerts = [];
      this._pings = [];
      this._radarMapRef = null;
      this._tileGridSignature = '';
      this._powerBarFaction = '';
      this._upgBarFaction = '';
      this._lastAlertPos = null;
      const team = this._playerTeam();
      this._displayCredits = team?.credits ?? 10000;
      this._syncTheme();
      this._syncVisibility();
      this._syncSidebar(true);
      this._syncPowers();
      this._syncUpgrades();
      this._syncCommandDeck();
      if (this.state.tutorial?.active) {
        this._initTutorialRun();
      } else {
        this._stopTutorialUi();
      }
    });

    this.bus.on('match:end', () => {
      if (this.state.tutorial?.active && this.state.phase === 'victory') {
        markTutorialCompleted();
      }
      this._stopTutorialUi();
      this._clearModes();
      this._renderDebrief();
      this._syncVisibility();
    });
  }

  _refreshPortraits() {
    const team = this._playerTeam();
    const faction = team?.faction || 'gdi';
    for (const ref of this._tileMap.values()) {
      const fresh = this._getPortraitUrl(ref.modelKey, ref.item?.name, faction);
      if (fresh && ref.img && ref.img.src !== fresh) {
        ref.img.src = fresh;
      }
    }
    if (this.state.selection && this.state.selection.length > 0) {
      this._lastSelStripHtml = '';
      this._syncCommandDeck();
    }
  }

  // --------------------------------------------------------------------------
  // PUBLIC API
  // --------------------------------------------------------------------------
  setCursor(cursorClass) {
    const next = cursorClass || '';
    if (next === this._activeCursor) return;
    const target = this.sceneRenderer?.canvas || document.body;
    if (this._activeCursor) {
      target.classList.remove(this._activeCursor);
      document.body.classList.remove(this._activeCursor);
    }
    this._activeCursor = next;
    if (next && CURSOR_CLASSES.includes(next)) {
      target.classList.add(next);
    }
  }

  getLastAlertPos() {
    return this._lastAlertPos ? { ...this._lastAlertPos } : null;
  }

  focusHQ() {
    const teamId = this.state.playerTeam;
    const cy = this.state.buildings.find((b) => !b.dead && b.team === teamId && b.type === 'cyard');
    if (cy) {
      this.sceneRenderer?.focusOn?.(cy.x, cy.z, false);
      return;
    }
    const mcv = this.state.units.find((u) => !u.dead && u.team === teamId && u.spec?.deployTo === 'cyard');
    if (mcv) {
      this.sceneRenderer?.focusOn?.(mcv.x, mcv.z, false);
      return;
    }
    const anyBldg = this.state.buildings.find((b) => !b.dead && b.team === teamId);
    if (anyBldg) {
      this.sceneRenderer?.focusOn?.(anyBldg.x, anyBldg.z, false);
    }
  }

  pushAlert(alert) {
    const text = alert.key ? t(alert.key, alert.text || alert.key) : (alert.text || '');
    if (!text) return;
    const entry = {
      id: Date.now() + Math.random(),
      text,
      color: alert.color || null,
      x: Number.isFinite(alert.x) ? alert.x : null,
      z: Number.isFinite(alert.z) ? alert.z : null,
      age: 0,
    };
    this._alerts.unshift(entry);
    if (this._alerts.length > 6) this._alerts.length = 6;

    if (entry.x !== null && entry.z !== null) {
      this._lastAlertPos = { x: entry.x, z: entry.z };
      this._pings.push({
        x: entry.x,
        z: entry.z,
        color: entry.color || '#f2b830',
        age: 0,
        maxAge: 2.8,
      });
    }

    this._transmitTimer = 3.2;
    this.els.commsMsg.textContent = text;
    this.els.commsHeader.classList.add('transmitting');
    this._renderAlerts();
  }

  refreshLanguage() {
    this._renderTitleScreen();
    this._updateTopBarLabels();
    this.els.btnRepair.textContent = t('repair');
    this.els.btnSell.textContent = t('sell');
    this.els.btnPwr.textContent = t('powerToggle');
    this.els.upgradesLabel.textContent = t('upgrades');
    this.els.powersLabel.textContent = t('powers');
    this.els.radarOfflineTitle.textContent = t('radarOffline');
    this.els.radarOfflineSub.textContent = t('buildRadar');
    this.els.lowPowerBanner.textContent = t('lowPower');

    if (this.els.touchBox) this.els.touchBox.textContent = t('touchBox');
    if (this.els.touchAtk) this.els.touchAtk.textContent = t('touchAtk');
    if (this.els.touchRev) this.els.touchRev.textContent = t('touchRev');
    if (this.els.touchStop) this.els.touchStop.textContent = t('touchStop');
    if (this.els.touchDesel) this.els.touchDesel.textContent = t('touchDesel', getLang() === 'ar' ? 'إلغاء' : 'DESEL');
    if (this.els.sidebarToggle) this.els.sidebarToggle.title = t('toggleSidebar');
    this._syncSidebarToggleGlyph();

    for (const tab of TABS) {
      const lbl = this._catTabEls[tab.id]?.querySelector('.tw-tab-label');
      if (lbl) lbl.textContent = t(tab.labelKey);
    }
    for (const st of STANCE_DEFS) {
      if (this._stanceEls[st.id]) this._stanceEls[st.id].textContent = t(st.labelKey);
    }
    if (this.settingsOpen) {
      this._renderSettingsModal();
    }
    if (this.state.phase === 'victory' || this.state.phase === 'defeat') {
      this._renderDebrief();
    }
  }

  isSettingsOpen() {
    return !!this.settingsOpen;
  }

  toggleSettings(forceOpen) {
    const next = typeof forceOpen === 'boolean' ? forceOpen : !this.settingsOpen;
    this.settingsOpen = next;
    if (this.els.btnSettings) {
      this.els.btnSettings.classList.toggle('active', next);
    }
    if (next) {
      this._hideTooltip();
      this._renderSettingsModal();
      this.els.settingsModal.classList.remove('tw-hidden');
    } else {
      this.els.settingsModal.classList.add('tw-hidden');
    }
  }

  _syncSidebarToggleGlyph() {
    if (!this.els?.sidebarToggle) return;
    const rtl = isRtl();
    // LTR sidebar is on right: ▶ collapses right, ◀ expands left. RTL flips!
    const glyph = rtl
      ? (this.sidebarCollapsed ? '▶' : '◀')
      : (this.sidebarCollapsed ? '◀' : '▶');
    this.els.sidebarToggle.textContent = glyph;
    this.els.sidebarToggle.setAttribute('aria-expanded', this.sidebarCollapsed ? 'false' : 'true');
  }

  _readVolumes() {
    const defaults = { music: 0.72, sfx: 0.85, voice: 0.88 };
    if (typeof this.callbacks.getVolumes === 'function') {
      try {
        const res = this.callbacks.getVolumes();
        if (res && typeof res === 'object') {
          return {
            music: clamp(Number(res.music ?? defaults.music), 0, 1),
            sfx: clamp(Number(res.sfx ?? defaults.sfx), 0, 1),
            voice: clamp(Number(res.voice ?? defaults.voice), 0, 1),
          };
        }
      } catch (_err) {}
    }
    try {
      const raw = localStorage.getItem('tw2_audio_v2');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          music: clamp(Number(parsed.music ?? defaults.music), 0, 1),
          sfx: clamp(Number(parsed.sfx ?? defaults.sfx), 0, 1),
          voice: clamp(Number(parsed.voice ?? defaults.voice), 0, 1),
        };
      }
    } catch (_err) {}
    return defaults;
  }

  _writeVolumes(patch) {
    const next = { ...this._readVolumes(), ...patch };
    if (typeof this.callbacks.onSetVolumes === 'function') {
      try {
        this.callbacks.onSetVolumes(next);
      } catch (_err) {}
    } else {
      try {
        const evaSpeech = this._readEvaSpeech();
        localStorage.setItem('tw2_audio_v2', JSON.stringify({ ...next, evaSpeech }));
      } catch (_err) {}
    }
    return next;
  }

  _readEvaSpeech() {
    if (typeof this.callbacks.getEvaSpeech === 'function') {
      try {
        return !!this.callbacks.getEvaSpeech();
      } catch (_err) {}
    }
    try {
      const raw = localStorage.getItem('tw2_audio_v2');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.evaSpeech === 'boolean') return parsed.evaSpeech;
      }
    } catch (_err) {}
    return true;
  }

  _writeEvaSpeech(enabled) {
    const next = !!enabled;
    if (typeof this.callbacks.onSetEvaSpeech === 'function') {
      try {
        const res = this.callbacks.onSetEvaSpeech(next);
        if (typeof res === 'boolean') return res;
      } catch (_err) {}
    } else {
      try {
        const vols = this._readVolumes();
        localStorage.setItem('tw2_audio_v2', JSON.stringify({ ...vols, evaSpeech: next }));
      } catch (_err) {}
    }
    return next;
  }

  _readQuality() {
    const valid = (v) => (v === 'low' || v === 'medium' || v === 'high' ? v : null);
    if (typeof this.callbacks.getQuality === 'function') {
      try {
        const res = valid(String(this.callbacks.getQuality() || '').toLowerCase());
        if (res) return res;
      } catch (_err) {}
    }
    try {
      const raw = localStorage.getItem('tw2_quality_v1');
      const res = valid(String(raw || '').toLowerCase());
      if (res) return res;
    } catch (_err) {}
    return 'high';
  }

  _writeQuality(level) {
    const next = level === 'low' || level === 'medium' ? level : 'high';
    if (typeof this.callbacks.onSetQuality === 'function') {
      try {
        const res = this.callbacks.onSetQuality(next);
        if (res === 'low' || res === 'medium' || res === 'high') return res;
      } catch (_err) {}
    }
    try {
      localStorage.setItem('tw2_quality_v1', next);
    } catch (_err) {}
    return next;
  }

  _readSettings() {
    const defaults = { edgeScroll: true, panSpeed: 1.0 };
    if (typeof this.callbacks.getSettings === 'function') {
      try {
        const res = this.callbacks.getSettings();
        if (res && typeof res === 'object') {
          return {
            edgeScroll: typeof res.edgeScroll === 'boolean' ? res.edgeScroll : defaults.edgeScroll,
            panSpeed: clamp(Number(res.panSpeed ?? defaults.panSpeed), 0.4, 2.2),
          };
        }
      } catch (_err) {}
    }
    try {
      const raw = localStorage.getItem('tw2_settings_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          edgeScroll: typeof parsed.edgeScroll === 'boolean' ? parsed.edgeScroll : defaults.edgeScroll,
          panSpeed: clamp(Number(parsed.panSpeed ?? defaults.panSpeed), 0.4, 2.2),
        };
      }
    } catch (_err) {}
    return defaults;
  }

  _writeSettings(patch) {
    const next = { ...this._readSettings(), ...patch };
    if (typeof this.callbacks.onUpdateSettings === 'function') {
      try {
        this.callbacks.onUpdateSettings(next);
      } catch (_err) {}
    } else {
      try {
        localStorage.setItem('tw2_settings_v1', JSON.stringify({
          edgeScroll: !!next.edgeScroll,
          panSpeed: clamp(Number(next.panSpeed ?? 1.0), 0.4, 2.2),
        }));
      } catch (_err) {}
    }
    return next;
  }

  _renderSettingsModal() {
    const vols = this._readVolumes();
    const evaSpeech = this._readEvaSpeech();
    const quality = this._readQuality();
    const sets = this._readSettings();
    const scheme = this.state.controlScheme || 'modern';

    const hotkeys = [
      ['A', t('hkAttackMove')],
      ['Ctrl+Click', t('hkForceFire')],
      ['V', t('hkReverse')],
      ['X', t('hkScatter')],
      ['Q / E', t('hkOrbit')],
      ['Drag-Move', t('hkFormation')],
      ['1–9', t('hkGroups')],
      ['Space / H', t('hkAlertHq')],
      ['F1', t('hkSettings')],
    ];

    const counters = [
      { badge: 'INF', cls: 'cnt-inf', title: t('cntInfTitle'), desc: t('cntInfDesc') },
      { badge: 'AT', cls: 'cnt-arm', title: t('cntArmTitle'), desc: t('cntArmDesc') },
      { badge: '+50%', cls: 'cnt-flank', title: t('cntFlankTitle'), desc: t('cntFlankDesc') },
      { badge: 'HUSK', cls: 'cnt-husk', title: t('cntHuskTitle'), desc: t('cntHuskDesc') },
      { badge: 'BLUE', cls: 'cnt-blue', title: t('cntBlueTitle'), desc: t('cntBlueDesc') },
    ];

    this.els.settingsModal.innerHTML = `
      <div class="tw-settings-card tw-panel tw-brackets">
        <div class="tw-settings-hdr">
          <div class="tw-settings-title">
            <span class="tw-settings-gear">⚙</span>
            <span>${escapeHtml(t('settingsTitle'))}</span>
          </div>
          <div class="tw-settings-hdr-actions">
            <button class="tw-util-btn" data-set-lang="1">${getLang() === 'en' ? 'عربي' : 'EN'}</button>
            <button class="tw-util-btn tw-settings-close" data-set-close="1">✕ ${escapeHtml(t('close'))}</button>
          </div>
        </div>

        <div class="tw-settings-body">
          <!-- Left Column: Audio Mixer + Controls & Graphics -->
          <div class="tw-settings-col">
            <section class="tw-settings-section">
              <div class="tw-settings-sec-hdr">${escapeHtml(t('secAudio'))}</div>

              <label class="tw-slider-row">
                <div class="tw-slider-top">
                  <span>${escapeHtml(t('volMusic'))}</span>
                  <span class="tw-slider-val" data-val-for="music">${Math.round(vols.music * 100)}%</span>
                </div>
                <input class="tw-range" type="range" min="0" max="100" step="1" value="${Math.round(vols.music * 100)}" data-vol="music" />
              </label>

              <label class="tw-slider-row">
                <div class="tw-slider-top">
                  <span>${escapeHtml(t('volSfx'))}</span>
                  <span class="tw-slider-val" data-val-for="sfx">${Math.round(vols.sfx * 100)}%</span>
                </div>
                <input class="tw-range" type="range" min="0" max="100" step="1" value="${Math.round(vols.sfx * 100)}" data-vol="sfx" />
              </label>

              <label class="tw-slider-row">
                <div class="tw-slider-top">
                  <span>${escapeHtml(t('volVoice'))}</span>
                  <span class="tw-slider-val" data-val-for="voice">${Math.round(vols.voice * 100)}%</span>
                </div>
                <input class="tw-range" type="range" min="0" max="100" step="1" value="${Math.round(vols.voice * 100)}" data-vol="voice" />
              </label>

              <div class="tw-setting-block tw-eva-toggle-block">
                <div class="tw-setting-label">${escapeHtml(t('evaSpeechLabel'))}</div>
                <button class="tw-toggle-pill tw-eva-toggle ${evaSpeech ? 'active' : ''}" data-set-eva-speech="1" aria-pressed="${evaSpeech ? 'true' : 'false'}">
                  ${escapeHtml(evaSpeech ? t('evaSpeechOn') : t('evaSpeechOff'))}
                </button>
              </div>
            </section>

            <section class="tw-settings-section">
              <div class="tw-settings-sec-hdr">${escapeHtml(t('secControls'))}</div>

              <div class="tw-setting-block">
                <div class="tw-setting-label">${escapeHtml(t('graphicsQuality'))}</div>
                <div class="tw-seg-row tw-seg-row-3">
                  <button class="tw-seg-btn ${quality === 'low' ? 'active' : ''}" data-set-quality="low">${escapeHtml(t('qualLow'))}</button>
                  <button class="tw-seg-btn ${quality === 'medium' ? 'active' : ''}" data-set-quality="medium">${escapeHtml(t('qualMedium'))}</button>
                  <button class="tw-seg-btn ${quality === 'high' ? 'active' : ''}" data-set-quality="high">${escapeHtml(t('qualHigh'))}</button>
                </div>
              </div>

              <div class="tw-setting-block">
                <div class="tw-setting-label">${escapeHtml(t('controls'))}</div>
                <div class="tw-seg-row">
                  <button class="tw-seg-btn ${scheme === 'modern' ? 'active' : ''}" data-set-scheme="modern">${escapeHtml(t('ctrlModern'))}</button>
                  <button class="tw-seg-btn ${scheme === 'classic' ? 'active' : ''}" data-set-scheme="classic">${escapeHtml(t('ctrlClassic'))}</button>
                </div>
              </div>

              <div class="tw-toggle-row">
                <span class="tw-setting-label">${escapeHtml(t('edgeScroll'))}</span>
                <button class="tw-toggle-pill ${sets.edgeScroll ? 'active' : ''}" data-set-edge="1" aria-pressed="${sets.edgeScroll ? 'true' : 'false'}">
                  ${escapeHtml(sets.edgeScroll ? t('enabled') : t('disabled'))}
                </button>
              </div>

              <label class="tw-slider-row">
                <div class="tw-slider-top">
                  <span>${escapeHtml(t('panSpeed'))}</span>
                  <span class="tw-slider-val" data-val-for="panSpeed">${sets.panSpeed.toFixed(1)}x</span>
                </div>
                <input class="tw-range" type="range" min="50" max="200" step="10" value="${Math.round(sets.panSpeed * 100)}" data-set-pan="1" />
              </label>
            </section>
          </div>

          <!-- Right Column: Tactical Hotkeys & C&C 3 Counter Guide -->
          <div class="tw-settings-col">
            <section class="tw-settings-section">
              <div class="tw-settings-sec-hdr">${escapeHtml(t('secHotkeys'))}</div>
              <div class="tw-hotkey-grid">
                ${hotkeys.map(([k, desc]) => `
                  <div class="tw-hotkey-item">
                    <kbd class="tw-kbd">${escapeHtml(k)}</kbd>
                    <span class="tw-hk-desc">${escapeHtml(desc)}</span>
                  </div>
                `).join('')}
              </div>
            </section>

            <section class="tw-settings-section">
              <div class="tw-settings-sec-hdr">${escapeHtml(t('secCounters'))}</div>
              <div class="tw-counter-list">
                ${counters.map((c) => `
                  <div class="tw-counter-card ${c.cls}">
                    <span class="tw-counter-badge">${escapeHtml(c.badge)}</span>
                    <div class="tw-counter-copy">
                      <div class="tw-counter-title">${escapeHtml(c.title)}</div>
                      <div class="tw-counter-desc">${escapeHtml(c.desc)}</div>
                    </div>
                  </div>
                `).join('')}
              </div>
            </section>
          </div>
        </div>
      </div>
    `;

    const modal = this.els.settingsModal;
    modal.onclick = (e) => {
      if (e.target === modal || e.target.closest('[data-set-close]')) {
        this.toggleSettings(false);
        return;
      }
      if (e.target.closest('[data-set-lang]')) {
        setLang(getLang() === 'en' ? 'ar' : 'en');
        this.refreshLanguage();
        return;
      }
      const evaBtn = e.target.closest('[data-set-eva-speech]');
      if (evaBtn) {
        const nextEva = this._writeEvaSpeech(!this._readEvaSpeech());
        evaBtn.classList.toggle('active', nextEva);
        evaBtn.setAttribute('aria-pressed', nextEva ? 'true' : 'false');
        evaBtn.textContent = nextEva ? t('evaSpeechOn') : t('evaSpeechOff');
        return;
      }
      const qualBtn = e.target.closest('[data-set-quality]');
      if (qualBtn) {
        const nextQual = this._writeQuality(qualBtn.dataset.setQuality);
        modal.querySelectorAll('[data-set-quality]').forEach((b) => {
          b.classList.toggle('active', b.dataset.setQuality === nextQual);
        });
        return;
      }
      const schemeBtn = e.target.closest('[data-set-scheme]');
      if (schemeBtn) {
        const nextScheme = schemeBtn.dataset.setScheme === 'classic' ? 'classic' : 'modern';
        this.state.controlScheme = nextScheme;
        this.setup.controlScheme = nextScheme;
        this._updateTopBarLabels();
        this._writeSettings({ controlScheme: nextScheme });
        modal.querySelectorAll('[data-set-scheme]').forEach((b) => {
          b.classList.toggle('active', b.dataset.setScheme === nextScheme);
        });
        return;
      }
      const edgeBtn = e.target.closest('[data-set-edge]');
      if (edgeBtn) {
        const cur = this._readSettings();
        const nextEdge = !cur.edgeScroll;
        this._writeSettings({ edgeScroll: nextEdge });
        edgeBtn.classList.toggle('active', nextEdge);
        edgeBtn.setAttribute('aria-pressed', nextEdge ? 'true' : 'false');
        edgeBtn.textContent = nextEdge ? t('enabled') : t('disabled');
      }
    };

    modal.oninput = (e) => {
      const volInput = e.target.closest('[data-vol]');
      if (volInput) {
        const ch = volInput.dataset.vol;
        const pct = clamp(Number(volInput.value) || 0, 0, 100);
        const valEl = modal.querySelector(`[data-val-for="${ch}"]`);
        if (valEl) valEl.textContent = `${Math.round(pct)}%`;
        this._writeVolumes({ [ch]: pct / 100 });
        return;
      }
      const panInput = e.target.closest('[data-set-pan]');
      if (panInput) {
        const speed = clamp((Number(panInput.value) || 100) / 100, 0.5, 2.0);
        const valEl = modal.querySelector('[data-val-for="panSpeed"]');
        if (valEl) valEl.textContent = `${speed.toFixed(1)}x`;
        this._writeSettings({ panSpeed: speed });
      }
    };
  }

  update(dt) {
    const safeDt = Math.min(dt || 0.016, 0.1);

    // Check phase transitions
    if (this.state.phase !== this._lastPhase) {
      this._lastPhase = this.state.phase;
      if (this.state.phase === 'victory' || this.state.phase === 'defeat') {
        this._renderDebrief();
      }
      this._syncVisibility();
    }

    const team = this._playerTeam();
    if (team && team.faction !== this._lastFaction) {
      this._syncTheme();
    }

    if (this.state.phase !== 'play') return;

    // Smooth rolling credits display
    if (team) {
      const diff = team.credits - this._displayCredits;
      if (Math.abs(diff) < 1) {
        this._displayCredits = team.credits;
      } else {
        this._displayCredits += diff * Math.min(1, safeDt * 12);
      }
    }

    // Comms equalizer decay & alert aging
    if (this._transmitTimer > 0) {
      this._transmitTimer -= safeDt;
      if (this._transmitTimer <= 0) {
        this.els.commsHeader.classList.remove('transmitting');
      }
    }

    let alertsChanged = false;
    for (let i = this._alerts.length - 1; i >= 0; i--) {
      this._alerts[i].age += safeDt;
      if (this._alerts[i].age > 16) {
        this._alerts.splice(i, 1);
        alertsChanged = true;
      }
    }
    if (alertsChanged) this._renderAlerts();

    // Update pings
    for (let i = this._pings.length - 1; i >= 0; i--) {
      this._pings[i].age += safeDt;
      if (this._pings[i].age >= this._pings[i].maxAge) {
        this._pings.splice(i, 1);
      }
    }

    // 12 Hz live radar canvas redraw (2.5x lower Canvas 2D overhead, still silky smooth)
    this._radarAccum += safeDt;
    if (this._radarAccum >= 1 / 12) {
      this._radarAccum = 0;
      this._renderRadar();
    }

    // 8 Hz throttled periodic DOM reconciliation (instant updates remain on clicks & selection)
    this._domAccum += safeDt;
    if (this._domAccum >= 1 / 8) {
      this._domAccum = 0;
      this._syncEconomyAndPower();
      this._syncClockAndModeBanner();
      this._syncModeButtons();
      this._syncSidebar(false);
      this._syncUpgrades();
      this._syncPowers();
      this._syncCommandDeck();
      this._syncCampaignBox();
      this._syncDoctrineButton();
      this._syncTutorial(safeDt);
    }
  }

  // --------------------------------------------------------------------------
  // TITLE / SKIRMISH & 3-MISSION CAMPAIGN SCREEN
  // --------------------------------------------------------------------------
  _renderTitleScreen() {
    const s = this.setup;
    const mapSpec = MAPS.find((m) => m.id === s.mapId) || MAPS[0];
    const campProg = loadCampaignProgress();
    const tutDone = isTutorialCompleted();

    this.els.titleScreen.innerHTML = `
      <div class="tw-title-topbar">
        <div class="tw-title-brand">
          <div class="tw-title-kicker">COMMAND &amp; CONQUER // NEXT-GEN WEBGL2 RTS</div>
          <h1 class="tw-title-logo">${escapeHtml(t('title').replace(/\s*2\s*$/, ''))}<span class="tw-v2-tag">II</span></h1>
          <div class="tw-title-sub">${escapeHtml(t('subtitle'))}</div>
        </div>
        <div class="tw-title-links">
          <span class="tw-showcase-badge">✦ BUILT WITH ANTIGRAVITY × NEON</span>
          <button class="tw-pill-btn" data-title-action="lang">${getLang() === 'en' ? 'عربي' : 'ENGLISH'}</button>
          <a class="tw-pill-btn" href="./v1-diorama/">${escapeHtml(t('archiveV1'))} ↗</a>
        </div>
      </div>

      <div class="tw-title-console">
        <!-- 3-Mission Tactical Campaign Strip -->
        <div class="tw-campaign-strip">
          <div class="tw-config-label">★ TACTICAL CAMPAIGN · 3 SCRIPTED OPERATIONS</div>
          <div class="tw-campaign-cards">
            ${CAMPAIGN_MISSIONS.map((m) => {
              const cleared = campProg.completed.includes(m.id);
              return `
                <button class="tw-camp-card ${m.faction === 'nod' ? 'nod' : 'gdi'} ${cleared ? 'cleared' : ''}" data-campaign-id="${m.id}">
                  <div class="tw-camp-top">
                    <span class="tw-camp-code">${escapeHtml(m.code)} · ${m.faction.toUpperCase()}</span>
                    ${cleared ? '<span class="tw-camp-done">✓ CLEARED</span>' : '<span class="tw-camp-play">DEPLOY ▶</span>'}
                  </div>
                  <div class="tw-camp-title">${escapeHtml(m.title)}</div>
                </button>
              `;
            }).join('')}
          </div>
        </div>

        <div class="tw-title-grid">
          <!-- Faction Selection -->
          <div class="tw-config-group">
            <div class="tw-config-label">${escapeHtml(t('faction'))}</div>
            <div class="tw-faction-cards">
              <button class="tw-faction-card ${s.playerFaction === 'gdi' ? 'active' : ''}" data-faction="gdi">
                <span class="fc-name">${escapeHtml(t('gdi'))}</span>
                <span class="fc-sub">Mammoths · Railguns · Ion Cannon</span>
              </button>
              <button class="tw-faction-card ${s.playerFaction === 'nod' ? 'active' : ''}" data-faction="nod">
                <span class="fc-name">${escapeHtml(t('nod'))}</span>
                <span class="fc-sub">Stealth · Obelisk · Avatars · Nuke</span>
              </button>
            </div>
          </div>

          <!-- Theater of War -->
          <div class="tw-config-group">
            <div class="tw-config-label">${escapeHtml(t('battlefield'))}</div>
            <div class="tw-option-pills">
              ${MAPS.map((m) => `
                <button class="tw-opt-pill ${s.mapId === m.id ? 'active' : ''}" data-map="${m.id}">
                  <span class="zone-dot ${m.zoneType}"></span>${escapeHtml(m.name)}
                </button>
              `).join('')}
            </div>
            <div class="tw-map-subtitle">${escapeHtml(mapSpec.subtitle)}</div>
          </div>

          <!-- AI Difficulty & Controls -->
          <div class="tw-config-group">
            <div class="tw-config-label">${escapeHtml(t('difficulty'))}</div>
            <div class="tw-option-pills">
              ${['easy', 'normal', 'hard', 'brutal'].map((d) => `
                <button class="tw-opt-pill ${s.difficulty === d ? 'active' : ''}" data-diff="${d}">
                  ${escapeHtml(t(d))}
                </button>
              `).join('')}
            </div>

            <div class="tw-config-label" style="margin-top:4px;">${escapeHtml(t('controls'))}</div>
            <div class="tw-option-pills">
              <button class="tw-opt-pill ${s.controlScheme === 'modern' ? 'active' : ''}" data-ctrl="modern">${escapeHtml(t('ctrlModern'))}</button>
              <button class="tw-opt-pill ${s.controlScheme === 'classic' ? 'active' : ''}" data-ctrl="classic">${escapeHtml(t('ctrlClassic'))}</button>
            </div>
          </div>
        </div>

        <div class="tw-title-actions">
          <div class="tw-cta-row">
            <button class="tw-cta-tutorial" data-start-tutorial="1">
              🎓 PLAY INTERACTIVE TUTORIAL
              <span class="tw-tut-pill-tag">${tutDone ? '✓ COMPLETED' : 'NEW PLAYERS'}</span>
            </button>
            <button class="tw-cta-primary" data-launch="epic">⚡ ${escapeHtml(t('quickEpic'))}</button>
            <button class="tw-cta-secondary" data-launch="classic">⚔ ${escapeHtml(t('playSkirmish'))}</button>
          </div>
          <div class="tw-map-subtitle">
            WASD: Pan · Q/E: Orbit · T: Slow-Mo · D: Doctrines · H: Photo Mode · 2-Finger Pinch/Twist (iPad)
          </div>
        </div>
      </div>
    `;

    // Wire title screen clicks cleanly once per render
    this.els.titleScreen.onclick = (e) => {
      const tutBtn = e.target.closest('[data-start-tutorial]');
      if (tutBtn) {
        this.setup.playerFaction = 'gdi';
        this.setup.mapId = 'dustbowl';
        this.setup.difficulty = 'easy';
        this.state.controlScheme = this.setup.controlScheme;
        const opts = {
          tutorial: true,
          mapId: 'dustbowl',
          playerFaction: 'gdi',
          enemyFaction: 'nod',
          difficulty: 'easy',
          controlScheme: this.setup.controlScheme,
          preset: 'classic',
          fogEnabled: false,
        };
        if (typeof this.callbacks.onStartMatch === 'function') {
          this.callbacks.onStartMatch(opts);
        } else {
          this.sim?.initMatch?.(opts);
          this.state.phase = 'play';
        }
        this._syncTheme();
        this._syncVisibility();
        return;
      }
      const campBtn = e.target.closest('[data-campaign-id]');
      if (campBtn) {
        const campaignId = campBtn.dataset.campaignId;
        const m = CAMPAIGN_MISSIONS.find((x) => x.id === campaignId);
        if (m) {
          this.setup.playerFaction = m.faction;
          this.setup.mapId = m.mapId;
          this.setup.difficulty = m.difficulty;
          this.state.controlScheme = this.setup.controlScheme;
          const opts = {
            campaignId: m.id,
            mapId: m.mapId,
            playerFaction: m.faction,
            enemyFaction: m.enemyFaction,
            difficulty: m.difficulty,
            controlScheme: this.setup.controlScheme,
            preset: m.preset,
          };
          if (typeof this.callbacks.onStartMatch === 'function') {
            this.callbacks.onStartMatch(opts);
          } else {
            this.sim?.initMatch?.(opts);
            this.state.phase = 'play';
          }
          this._syncTheme();
          this._syncVisibility();
        }
        return;
      }
      const fBtn = e.target.closest('[data-faction]');
      if (fBtn) {
        this.setup.playerFaction = fBtn.dataset.faction;
        this._applyThemeClass(this.setup.playerFaction);
        this._renderTitleScreen();
        return;
      }
      const mBtn = e.target.closest('[data-map]');
      if (mBtn) {
        this.setup.mapId = mBtn.dataset.map;
        this._renderTitleScreen();
        return;
      }
      const dBtn = e.target.closest('[data-diff]');
      if (dBtn) {
        this.setup.difficulty = dBtn.dataset.diff;
        this._renderTitleScreen();
        return;
      }
      const cBtn = e.target.closest('[data-ctrl]');
      if (cBtn) {
        this.setup.controlScheme = cBtn.dataset.ctrl;
        this.state.controlScheme = this.setup.controlScheme;
        this._renderTitleScreen();
        return;
      }
      const lBtn = e.target.closest('[data-title-action="lang"]');
      if (lBtn) {
        setLang(getLang() === 'en' ? 'ar' : 'en');
        this.refreshLanguage();
        return;
      }
      const launchBtn = e.target.closest('[data-launch]');
      if (launchBtn) {
        const preset = launchBtn.dataset.launch;
        const playerFaction = this.setup.playerFaction;
        const enemyFaction = playerFaction === 'gdi' ? 'nod' : 'gdi';
        this.state.controlScheme = this.setup.controlScheme;
        const opts = {
          mapId: this.setup.mapId,
          playerFaction,
          enemyFaction,
          difficulty: this.setup.difficulty,
          controlScheme: this.setup.controlScheme,
          preset,
        };
        if (typeof this.callbacks.onStartMatch === 'function') {
          this.callbacks.onStartMatch(opts);
        } else {
          this.sim?.initMatch?.(opts);
          this.state.phase = 'play';
        }
        this._syncTheme();
        this._syncVisibility();
      }
    };
  }

  // --------------------------------------------------------------------------
  // THEME & PHASE VISIBILITY
  // --------------------------------------------------------------------------
  _applyThemeClass(faction) {
    const isNod = faction === 'nod';
    this.rootEl.classList.toggle('theme-gdi', !isNod);
    this.rootEl.classList.toggle('theme-nod', isNod);
  }

  _syncTheme() {
    const team = this._playerTeam();
    const faction = team?.faction || this.setup.playerFaction || 'gdi';
    this._lastFaction = faction;
    this._applyThemeClass(faction);

    const theme = FACTION_THEME[faction] || FACTION_THEME.gdi;
    if (this.els.evaPortrait) {
      this.els.evaPortrait.src = theme.portrait;
    }
    if (this.els.commsTitle) {
      this.els.commsTitle.textContent = faction === 'nod' ? 'CABAL // NOD CORE' : 'EVA // GDI TACTICAL';
    }
    this._updateTopBarLabels();
  }

  _updateTopBarLabels() {
    const ctrlBtn = this.els.topBar.querySelector('[data-action="controls"]');
    if (ctrlBtn) {
      ctrlBtn.textContent = this.state.controlScheme === 'modern' ? 'MODERN' : 'CLASSIC';
    }
    const langBtn = this.els.topBar.querySelector('[data-action="lang"]');
    if (langBtn) {
      langBtn.textContent = getLang() === 'en' ? 'عربي' : 'EN';
    }
    const slowBtn = this.els.topBar.querySelector('[data-action="slowmo"]');
    if (slowBtn) {
      slowBtn.classList.toggle('active', !!this.state.slowMo);
      slowBtn.textContent = this.state.slowMo ? '⚡ 0.35x' : '⚡ SLOW';
    }
    if (this.els.stormPill) {
      this.els.stormPill.classList.toggle('tw-hidden', !this.state.ionStorm?.active);
    }
    const spdBtn = this.els.topBar.querySelector('[data-action="speed"]');
    if (spdBtn) {
      spdBtn.textContent = `${this.state.speed || 1}x`;
      spdBtn.classList.toggle('active', (this.state.speed || 1) > 1);
    }
    const pauseBtn = this.els.topBar.querySelector('[data-action="pause"]');
    if (pauseBtn) {
      pauseBtn.textContent = this.state.paused ? '▶' : 'II';
      pauseBtn.classList.toggle('active', !!this.state.paused);
    }
    const fogBtn = this.els.topBar.querySelector('[data-action="fog"]');
    if (fogBtn) {
      fogBtn.classList.toggle('active', !!this.state.fogEnabled);
    }
    const setBtn = this.els.btnSettings;
    if (setBtn) {
      const lbl = setBtn.querySelector('.tw-util-lbl');
      if (lbl) lbl.textContent = t('settings');
      setBtn.title = `${t('settings')} (F1)`;
      setBtn.classList.toggle('active', !!this.settingsOpen);
    }
  }

  _syncVisibility() {
    const phase = this.state.phase;
    this.els.titleScreen.classList.toggle('tw-hidden', phase !== 'title');
    this.els.inGameHud.classList.toggle('tw-hidden', phase !== 'play');
    this.els.debriefModal.classList.toggle('tw-hidden', phase !== 'victory' && phase !== 'defeat');
    if (phase !== 'play') {
      this.setCursor('');
      this._hideTooltip();
    }
  }

  // --------------------------------------------------------------------------
  // ECONOMY, POWER METER & TOP BAR
  // --------------------------------------------------------------------------
  _syncEconomyAndPower() {
    const team = this._playerTeam();
    if (!team) return;

    this.els.creditsVal.textContent = formatCredits(this._displayCredits);
    const cap = Math.max(1, team.storageCap || 2500);
    this.els.storageCap.textContent = `/ ${formatCredits(cap)}`;
    const fillPct = clamp((team.credits / cap) * 100, 0, 100);
    this.els.storageFill.style.width = `${fillPct.toFixed(1)}%`;
    this.els.econBox.classList.toggle('capped', team.credits >= cap);

    this.els.lowPowerBanner.classList.toggle('tw-hidden', !team.lowPower);

    // Vertical Power Meter
    const gen = Math.max(0, Math.round(team.powerGen || 0));
    const use = Math.max(0, Math.round(team.powerUse || 0));
    const scaleMax = Math.max(100, gen, use);
    const genCells = Math.round((gen / scaleMax) * POWER_CELLS);
    const useCells = Math.round((use / scaleMax) * POWER_CELLS);

    const status = team.lowPower || gen < use ? 'low' : (gen - use < 15 ? 'warn' : 'ok');
    this.els.powerStrip.classList.toggle('low', status === 'low');
    this.els.powerStrip.classList.toggle('warn', status === 'warn');
    this.els.powerStrip.title = `${t('power')}: ${gen} GEN / ${use} USE${team.lowPower ? ' — ' + t('lowPower') : ''}`;
    this.els.powerReadout.textContent = `${gen}/${use}`;

    const litClass = status === 'low' ? 'lit-low' : status === 'warn' ? 'lit-warn' : 'lit-ok';
    for (let i = 0; i < POWER_CELLS; i++) {
      const cell = this._powerCellEls[i];
      let cls = 'tw-power-cell';
      if (i < genCells) {
        cls += ' ' + litClass;
      } else if (i < useCells) {
        cls += ' used-mark';
      }
      if (cell.className !== cls) cell.className = cls;
    }

    // Sync compact top-left Generals resource pill ($Credits · ⚡ Power · 🛡 Active Units)
    if (this.els.genCredits) {
      this.els.genCredits.textContent = formatCredits(this._displayCredits);
    }
    if (this.els.genPower) {
      this.els.genPower.textContent = `⚡ ${gen}/${use}`;
      this.els.genPower.classList.toggle('low', status === 'low');
      this.els.genPower.classList.toggle('warn', status === 'warn');
    }
    if (this.els.genUnits) {
      let activeUnits = 0;
      const units = this.state?.units || [];
      const pt = this.state?.playerTeam ?? 0;
      for (let i = 0; i < units.length; i++) {
        if (!units[i].dead && units[i].team === pt) activeUnits++;
      }
      this.els.genUnits.textContent = `🛡 ${activeUnits}`;
    }

    // Radar online/offline state
    const radarOff = !team.hasRadar || team.lowPower;
    this.els.radarOffline.classList.toggle('tw-hidden', !radarOff);
  }

  _syncClockAndModeBanner() {
    this.els.clock.textContent = formatTime(this.state.time);
    if (this.els.stormPill) {
      this.els.stormPill.classList.toggle('tw-hidden', !this.state.ionStorm?.active);
    }

    let banner = '';
    const isTouchUi = this.rootEl?.classList?.contains('is-touch');
    if (this.state.placingBuilding) {
      const spec = getBuildingSpec(this.state.placingBuilding.type, this._playerTeam()?.faction);
      banner = isTouchUi
        ? `PLACE ${spec?.name || 'STRUCTURE'} — DRAG TO POSITION · LIFT TO PLACE · DESEL TO CANCEL`
        : `PLACE ${spec?.name || 'STRUCTURE'} — L-CLICK PLACE · R-CLICK CANCEL`;
    } else if (this.state.commandMode) {
      const m = this.state.commandMode;
      if (m === 'repair') banner = 'REPAIR MODE — CLICK DAMAGED STRUCTURE';
      else if (m === 'sell') banner = 'SELL MODE — CLICK FRIENDLY STRUCTURE (50% REFUND)';
      else if (m === 'powerDown') banner = 'POWER GRID TOGGLE — CLICK FRIENDLY STRUCTURE';
      else if (m === 'boxSelect') banner = 'BOX SELECT — DRAG ON BATTLEFIELD TO SELECT UNITS';
      else if (m === 'attackMove') banner = 'ATTACK-MOVE — CLICK TARGET LOCATION';
      else if (m === 'reverse') banner = 'REVERSE MOVE — CLICK TARGET LOCATION';
      else if (m === 'rally') banner = 'SET RALLY POINT — CLICK DESTINATION';
      else if (m === 'superweapon') {
        banner = this._playerTeam()?.faction === 'nod'
          ? 'NUCLEAR MISSILE TARGETING — SELECT GROUND ZERO'
          : 'ION CANNON TARGETING — SELECT ORBITAL STRIKE ZONE';
      } else if (m.startsWith('power:')) {
        const p = POWERS[m.slice(6)];
        banner = `${(p?.name || 'SUPPORT POWER').toUpperCase()} — SELECT TARGET ZONE`;
      } else if (m.startsWith('ability:')) {
        const a = ABILITY_META[m.slice(8)];
        banner = `${a?.label || 'ABILITY'} — SELECT TARGET`;
      }
    }

    if (banner) {
      this.els.modeBanner.textContent = banner;
      this.els.modeBanner.classList.remove('tw-hidden');
    } else {
      this.els.modeBanner.classList.add('tw-hidden');
    }
  }

  _syncModeButtons() {
    const mode = this.state.commandMode;
    this.els.btnRepair.classList.toggle('active', mode === 'repair');
    this.els.btnSell.classList.toggle('active', mode === 'sell');
    this.els.btnPwr.classList.toggle('active', mode === 'powerDown');
    if (this.els.touchBox) this.els.touchBox.classList.toggle('active', mode === 'boxSelect');
    if (this.els.touchAtk) this.els.touchAtk.classList.toggle('active', mode === 'attackMove');
    if (this.els.touchRev) this.els.touchRev.classList.toggle('active', mode === 'reverse');
    if (this.els.touchDesel) {
      const hasCancel = !!(this.state.placingBuilding || mode || (this.state.selection && this.state.selection.length > 0));
      this.els.touchDesel.classList.toggle('has-cancel', hasCancel);
    }
  }

  // --------------------------------------------------------------------------
  // SIDEBAR: TABS, MULTI-QUEUE PRODUCER SUB-TABS & 2-COLUMN BUILD GRID
  // --------------------------------------------------------------------------
  _getProducers(tabId) {
    const teamId = this.state.playerTeam;
    if (this.sim?.getProducersForTab) {
      return this.sim.getProducersForTab(teamId, tabId) || [];
    }
    return this.state.buildings.filter((b) => {
      if (b.dead || b.team !== teamId || b.constructProg < 1) return false;
      if (tabId === QUEUE_TAB.STRUCTURES || tabId === QUEUE_TAB.DEFENSES) {
        return Array.isArray(b.spec?.queueGrants) && b.spec.queueGrants.includes(tabId);
      }
      return b.spec?.produces === tabId;
    });
  }

  _getActiveProducer(tabId, producers) {
    const team = this._playerTeam();
    if (!producers || producers.length === 0) return null;
    const savedId = team?.activeQueueProducer?.[tabId];
    const found = producers.find((p) => p.id === savedId);
    if (found) return found;
    if (team) team.activeQueueProducer[tabId] = producers[0].id;
    return producers[0];
  }

  _getBuildSlots(prod, tab) {
    const q = prod?.queues?.[tab];
    if (Array.isArray(q)) return q;
    return q ? [q] : [];
  }

  _getMaxBuildSlots(prod, tab) {
    if (this.sim?.getMaxParallelBuildSlots) {
      return this.sim.getMaxParallelBuildSlots(prod, tab);
    }
    if (tab === QUEUE_TAB.STRUCTURES) return prod?.type === 'cyard' ? 3 : 2;
    if (tab === QUEUE_TAB.DEFENSES) return 2;
    return 12;
  }

  _syncSidebar(forceRebuild) {
    const team = this._playerTeam();
    if (!team) return;
    const faction = team.faction;

    // 1. Update Category Tabs badges & disabled state
    for (const tab of TABS) {
      const btn = this._catTabEls[tab.id];
      const prods = this._getProducers(tab.id);
      const hasProd = prods.length > 0;
      btn.classList.toggle('active', this.activeTab === tab.id);
      btn.classList.toggle('disabled', !hasProd);

      let anyBuilding = false;
      let anyReady = false;
      for (const p of prods) {
        const slots = this._getBuildSlots(p, tab.id);
        if (slots.length > 0) {
          anyBuilding = true;
          if (tab.isStructure) {
            for (const sl of slots) {
              if (sl.ready || sl.progress >= 0.999) {
                anyReady = true;
                break;
              }
            }
          }
        }
      }
      const dot = btn.querySelector('.tw-tab-dot');
      if (dot) {
        dot.classList.toggle('tw-hidden', !anyBuilding);
        dot.classList.toggle('ready', anyReady);
      }
    }

    // 2. Multi-Queue Producer Sub-Tabs
    const activeProducers = this._getProducers(this.activeTab);
    const activeProd = this._getActiveProducer(this.activeTab, activeProducers);
    const isStructTab = this.activeTab === QUEUE_TAB.STRUCTURES || this.activeTab === QUEUE_TAB.DEFENSES;

    const subSig = activeProducers.map((p) => `${p.id}:${p.type}`).join('|') + `@${activeProd?.id || 0}:${this.activeTab}`;
    if (forceRebuild || subSig !== this._subtabSignature) {
      this._subtabSignature = subSig;
      if (activeProducers.length === 0) {
        this.els.subTabs.innerHTML = `<span class="tw-subtabs-empty">No active producer</span>`;
      } else {
        const typeCounts = {};
        const html = activeProducers.map((p) => {
          typeCounts[p.type] = (typeCounts[p.type] || 0) + 1;
          const prefix = getProducerPrefix(p.type);
          const lbl = p.type === 'cyard' && typeCounts[p.type] === 1 ? 'CY' : `${prefix}${typeCounts[p.type]}`;
          const isActive = activeProd && p.id === activeProd.id;
          return `<button class="tw-subtab ${isActive ? 'active' : ''}" data-producer-id="${p.id}" title="Click to select queue · Double-click to focus">
            <span data-sublbl="${p.id}">${lbl}</span>
            <span class="tw-subtab-prog" data-subprog="${p.id}" style="width:0%"></span>
          </button>`;
        }).join('');
        this.els.subTabs.innerHTML = html;
      }
    }

    // Update live synced progress bars & parallel slot counts on producer sub-tabs
    const subTypeCounts = {};
    for (const p of activeProducers) {
      subTypeCounts[p.type] = (subTypeCounts[p.type] || 0) + 1;
      const btn = this.els.subTabs.querySelector(`[data-producer-id="${p.id}"]`);
      const progEl = this.els.subTabs.querySelector(`[data-subprog="${p.id}"]`);
      const lblEl = this.els.subTabs.querySelector(`[data-sublbl="${p.id}"]`);
      if (!btn || !progEl) continue;
      let pct = 0;
      let ready = false;
      const slots = this._getBuildSlots(p, this.activeTab);
      if (isStructTab && slots.length > 0) {
        for (const sl of slots) {
          const sp = sl.ready ? 100 : clamp((sl.progress || 0) * 100, 0, 100);
          if (sp > pct) pct = sp;
          if (sl.ready || sp >= 99.9) ready = true;
        }
        if (lblEl) {
          const prefix = getProducerPrefix(p.type);
          const base = p.type === 'cyard' && subTypeCounts[p.type] === 1 ? 'CY' : `${prefix}${subTypeCounts[p.type]}`;
          lblEl.textContent = `${base} ${slots.length}/${this._getMaxBuildSlots(p, this.activeTab)}`;
        }
      } else if (!isStructTab && slots.length > 0) {
        const head = slots[0];
        pct = clamp((head.progress || 0) * 100, 0, 100);
        if (lblEl) {
          const prefix = getProducerPrefix(p.type);
          const base = p.type === 'cyard' && subTypeCounts[p.type] === 1 ? 'CY' : `${prefix}${subTypeCounts[p.type]}`;
          lblEl.textContent = `${base} (${slots.length})`;
        }
      } else if (lblEl) {
        const prefix = getProducerPrefix(p.type);
        const base = p.type === 'cyard' && subTypeCounts[p.type] === 1 ? 'CY' : `${prefix}${subTypeCounts[p.type]}`;
        lblEl.textContent = base;
      }
      progEl.style.width = `${pct.toFixed(0)}%`;
      btn.classList.toggle('ready-sub', ready);
    }

    // 3. Build Grid items for active tab
    const items = isStructTab
      ? Object.values(BUILDINGS)
          .filter((b) => b.tab === this.activeTab)
          .map((b) => getBuildingSpec(b.id, faction))
      : getFactionUnits(faction).filter((u) => u.tab === this.activeTab);

    const gridSig = `${faction}:${this.activeTab}:${items.map((i) => i.id).join(',')}`;
    if (forceRebuild || gridSig !== this._tileGridSignature) {
      this._tileGridSignature = gridSig;
      this._tileMap.clear();
      this.els.buildGrid.innerHTML = '';

      const frag = document.createDocumentFragment();
      for (const item of items) {
        const tile = document.createElement('div');
        tile.className = 'tw-tile';
        tile.dataset.itemId = item.id;
        tile.dataset.isStruct = isStructTab ? '1' : '0';
        tile.dataset.ttKind = isStructTab ? 'building' : 'unit';
        tile.dataset.ttId = item.id;

        const portraitUrl = this._getPortraitUrl(item.modelKey, item.name, faction);

        tile.innerHTML = `
          <img class="tw-tile-img" src="${portraitUrl}" alt="" />
          <div class="tw-tile-vignette"></div>
          <div class="tw-radial-sweep tw-hidden"></div>
          <span class="tw-tile-tier">T${item.tier || 1}</span>
          <span class="tw-tile-cost">$${item.cost}</span>
          <span class="tw-tile-count tw-hidden"></span>
          <span class="tw-tile-timer tw-hidden"></span>
          <span class="tw-tile-ready-badge tw-hidden">READY — PLACE</span>
          <span class="tw-tile-name">${escapeHtml(item.name)}</span>
        `;
        frag.appendChild(tile);
        this._tileMap.set(item.id, {
          el: tile,
          img: tile.querySelector('.tw-tile-img'),
          sweep: tile.querySelector('.tw-radial-sweep'),
          cost: tile.querySelector('.tw-tile-cost'),
          count: tile.querySelector('.tw-tile-count'),
          timer: tile.querySelector('.tw-tile-timer'),
          ready: tile.querySelector('.tw-tile-ready-badge'),
          item,
          modelKey: item.modelKey,
        });
      }
      this.els.buildGrid.appendChild(frag);
    }

    // 4. Reconcile tile states in-place across ALL parallel producers
    const prodSpeedMult = team.lowPower ? 0.5 : 1.0;
    for (const [id, ref] of this._tileMap.entries()) {
      const item = ref.item;
      // Upgrade portrait lazily once GLB snapshot finishes baking
      const freshPortrait = this._getPortraitUrl(ref.modelKey, item.name, faction);
      if (freshPortrait && ref.img.src !== freshPortrait) {
        ref.img.src = freshPortrait;
      }

      const canCheck = isStructTab
        ? this._canBuildStructure(id)
        : this._canTrainUnit(id);
      const techOk = canCheck.techOk;
      const canAfford = team.credits >= item.cost;

      let isBuilding = false;
      let isReady = false;
      let progPct = 0;
      let remSec = 0;
      let count = 0;

      if (isStructTab) {
        let bestProg = -1;
        let bestSlot = null;
        for (const p of activeProducers) {
          const slots = this._getBuildSlots(p, this.activeTab);
          for (const sl of slots) {
            if (sl.type !== id) continue;
            count++;
            if (sl.ready || sl.progress >= 0.999) {
              isReady = true;
            } else {
              isBuilding = true;
              const pVal = clamp(sl.progress || 0, 0, 1);
              if (pVal > bestProg) {
                bestProg = pVal;
                bestSlot = sl;
              }
            }
          }
        }
        if (bestSlot) {
          progPct = clamp((bestSlot.progress || 0) * 100, 0, 100);
          remSec = Math.max(1, Math.ceil(((1 - clamp(bestSlot.progress || 0, 0, 1)) * (bestSlot.time || 1)) / prodSpeedMult));
        }
      } else {
        let bestProg = -1;
        let bestHead = null;
        for (const p of activeProducers) {
          const q = this._getBuildSlots(p, this.activeTab);
          for (let i = 0; i < q.length; i++) {
            if (q[i].type === id) {
              count++;
              if (i === 0) {
                isBuilding = true;
                const pVal = clamp(q[0].progress || 0, 0, 1);
                if (pVal > bestProg) {
                  bestProg = pVal;
                  bestHead = q[0];
                }
              }
            }
          }
        }
        if (bestHead) {
          progPct = clamp((bestHead.progress || 0) * 100, 0, 100);
          remSec = Math.max(1, Math.ceil(((1 - clamp(bestHead.progress || 0, 0, 1)) * (bestHead.time || 1)) / prodSpeedMult));
        }
      }

      const locked = !activeProd || (!techOk && !isBuilding && !isReady && count === 0);
      ref.el.classList.toggle('locked', locked);
      ref.el.classList.toggle('building', isBuilding && !isReady);
      ref.el.classList.toggle('ready-place', isReady);
      ref.cost.classList.toggle('unaffordable', !canAfford && !isReady);

      if (isBuilding && !isReady) {
        ref.sweep.classList.remove('tw-hidden');
        ref.sweep.style.setProperty('--prog', progPct.toFixed(1));
        if (ref.timer) {
          ref.timer.textContent = `${remSec}s`;
          ref.timer.classList.remove('tw-hidden');
        }
      } else {
        ref.sweep.classList.add('tw-hidden');
        if (ref.timer) ref.timer.classList.add('tw-hidden');
      }

      ref.ready.classList.toggle('tw-hidden', !isReady);

      if (count > 1 || (!isStructTab && count > 0)) {
        ref.count.textContent = `x${count}`;
        ref.count.classList.remove('tw-hidden');
      } else {
        ref.count.classList.add('tw-hidden');
      }
    }
  }

  _handleBuildTileClick(itemId, isStruct, shiftKey) {
    const teamId = this.state.playerTeam;
    const prods = this._getProducers(this.activeTab);
    const activeProd = this._getActiveProducer(this.activeTab, prods);
    if (!activeProd) return;

    if (isStruct) {
      // If any producer has a READY instance of this building, immediately enter placement mode!
      let readyProd = null;
      const ordered = [activeProd, ...prods.filter((p) => p !== activeProd)];
      for (const p of ordered) {
        const slots = this._getBuildSlots(p, this.activeTab);
        if (slots.some((sl) => sl.type === itemId && (sl.ready || sl.progress >= 0.999))) {
          readyProd = p;
          break;
        }
      }
      if (readyProd) {
        this.state.commandMode = null;
        this.state.placingBuilding = { type: itemId, producerId: readyProd.id };
        this._syncModeButtons();
        return;
      }
      // Otherwise start building in parallel (auto-load-balances across ConYard + Cranes!)
      this.sim?.queueBuilding?.(teamId, itemId, activeProd.id);
    } else {
      const n = shiftKey ? 5 : 1;
      for (let i = 0; i < n; i++) {
        // Pass null producerId so multiple War Factories / Barracks / Airfields build IN PARALLEL!
        this.sim?.queueUnit?.(teamId, itemId, null);
      }
    }
    this._syncSidebar(false);
    this._syncCommandDeck();
  }

  _handleBuildTileCancel(itemId, isStruct) {
    const teamId = this.state.playerTeam;
    const prods = this._getProducers(this.activeTab);
    const activeProd = this._getActiveProducer(this.activeTab, prods);
    if (!activeProd) return;

    if (isStruct) {
      this.sim?.cancelBuildingQueue?.(teamId, this.activeTab, activeProd.id, itemId);
    } else {
      this.sim?.cancelUnitQueue?.(teamId, this.activeTab, -1, null, itemId);
    }
    this._syncSidebar(false);
    this._syncCommandDeck();
  }

  // --------------------------------------------------------------------------
  // UPGRADES STRIP
  // --------------------------------------------------------------------------
  _syncUpgrades() {
    const team = this._playerTeam();
    if (!team) return;
    const faction = team.faction;
    const upgrades = getFactionUpgrades(faction);

    if (this._upgBarFaction !== faction) {
      this._upgBarFaction = faction;
      this.els.upgradesRow.innerHTML = upgrades.map((u) => `
        <button class="tw-upg-btn" data-upg-id="${u.id}" data-tt-kind="upgrade" data-tt-id="${u.id}">
          <div class="tw-radial-sweep tw-hidden"></div>
          <span class="tw-upg-name">${escapeHtml(u.name)}</span>
          <span class="tw-upg-meta">$${u.cost}</span>
        </button>
      `).join('');
    }

    const prodSpeedMult = team.lowPower ? 0.5 : 1.0;
    for (const u of upgrades) {
      const btn = this.els.upgradesRow.querySelector(`[data-upg-id="${u.id}"]`);
      if (!btn) continue;
      const done = !!team.upgrades?.[u.id];
      const researching = team.researchQueue?.id === u.id;
      const reqOk = this._hasAllReqs(u.req);
      const locked = !done && !researching && !reqOk;

      btn.classList.toggle('done', done);
      btn.classList.toggle('researching', researching);
      btn.classList.toggle('locked', locked);

      const meta = btn.querySelector('.tw-upg-meta');
      const sweep = btn.querySelector('.tw-radial-sweep');
      if (done) {
        meta.textContent = '✓ DONE';
        sweep.classList.add('tw-hidden');
      } else if (researching) {
        const prog = clamp(team.researchQueue.progress || 0, 0, 1);
        const pct = prog * 100;
        const remSec = Math.max(1, Math.ceil(((1 - prog) * (team.researchQueue.time || 1)) / prodSpeedMult));
        meta.textContent = `${remSec}s · ${Math.round(pct)}%`;
        sweep.classList.remove('tw-hidden');
        sweep.style.setProperty('--prog', pct.toFixed(1));
      } else {
        meta.textContent = `$${u.cost}`;
        sweep.classList.add('tw-hidden');
      }
    }
  }

  // --------------------------------------------------------------------------
  // LEFT SUPPORT POWERS & SUPERWEAPON BAR
  // --------------------------------------------------------------------------
  _syncPowers() {
    const team = this._playerTeam();
    if (!team) return;
    const faction = team.faction;
    const powers = getFactionPowers(faction);

    if (this._powerBarFaction !== faction) {
      this._powerBarFaction = faction;
      this.els.powersList.innerHTML = powers.map((p) => `
        <button class="tw-power-btn" data-power-id="${p.id}" data-tt-kind="power" data-tt-id="${p.id}">
          <div class="tw-radial-sweep tw-hidden"></div>
          <span class="tw-power-cost">$${p.cost}</span>
          <span class="tw-power-icon">${getPowerIconSvg(p.id, p.color)}</span>
          <span class="tw-power-short">${escapeHtml(p.short)}</span>
          <span class="tw-power-cd-text tw-hidden"></span>
        </button>
      `).join('');

      const superTitle = faction === 'nod' ? 'NUKE' : 'ION CANNON';
      const superIcon = faction === 'nod' ? getPowerIconSvg('nuke') : getPowerIconSvg('ion');
      this.els.superSlot.innerHTML = `
        <button class="tw-super-btn locked" data-super-btn="1" data-tt-kind="super" data-tt-id="${faction}" title="${escapeHtml(t('superLockedHint'))}">
          <div class="tw-radial-sweep tw-hidden"></div>
          <span class="tw-power-icon">${superIcon}</span>
          <span class="tw-power-short">${superTitle}</span>
          <span class="tw-super-timer">${escapeHtml(t('superLockedBadge'))}</span>
        </button>
      `;
    }

    for (const p of powers) {
      const btn = this.els.powersList.querySelector(`[data-power-id="${p.id}"]`);
      if (!btn) continue;
      const reqOk = this._hasAllReqs(p.req);
      const cd = Math.max(0, team.powerCooldowns?.[p.id] || 0);
      const canAfford = team.credits >= p.cost;
      const isReady = reqOk && cd <= 0 && canAfford;
      const isActive = this.state.commandMode === `power:${p.id}`;

      btn.classList.toggle('locked', !reqOk);
      btn.classList.toggle('cooling', reqOk && cd > 0);
      btn.classList.toggle('ready', isReady);
      btn.classList.toggle('active-mode', isActive);

      const sweep = btn.querySelector('.tw-radial-sweep');
      const cdEl = btn.querySelector('.tw-power-cd-text');
      if (reqOk && cd > 0) {
        const pct = clamp((1 - cd / p.cd) * 100, 0, 100);
        sweep.classList.remove('tw-hidden');
        sweep.style.setProperty('--prog', pct.toFixed(1));
        cdEl.classList.remove('tw-hidden');
        cdEl.textContent = `${Math.ceil(cd)}s`;
      } else {
        sweep.classList.add('tw-hidden');
        cdEl.classList.add('tw-hidden');
      }
    }

    // Superweapon slot (always visible; subtle locked state + tooltip until Tier 4 building is constructed)
    const swBtn = this.els.superSlot.querySelector('[data-super-btn]');
    if (swBtn) {
      const sw = team.superweapon;
      const swBldg = sw?.buildingId
        ? this.state.buildings.find((b) => b.id === sw.buildingId && !b.dead)
        : this.state.buildings.find((b) => b.team === team.id && !b.dead && b.type === 'superweapon');

      const sweep = swBtn.querySelector('.tw-radial-sweep');
      const timerEl = swBtn.querySelector('.tw-super-timer');

      swBtn.classList.remove('tw-hidden');
      if (!swBldg) {
        swBtn.classList.add('locked');
        swBtn.classList.remove('ready', 'active-mode');
        swBtn.title = t('superLockedHint');
        sweep.classList.add('tw-hidden');
        timerEl.textContent = `🔒 ${t('superLockedBadge')}`;
      } else {
        swBtn.classList.remove('locked');
        swBtn.title = '';
        const ready = !!sw?.ready;
        const maxC = Math.max(1, sw?.maxCharge || 180);
        const curC = clamp(sw?.charge || 0, 0, maxC);
        const rem = Math.max(0, maxC - curC);
        const pct = clamp((curC / maxC) * 100, 0, 100);

        swBtn.classList.toggle('ready', ready);
        swBtn.classList.toggle('active-mode', this.state.commandMode === 'superweapon');

        if (ready) {
          sweep.classList.add('tw-hidden');
          timerEl.textContent = 'READY!';
        } else {
          sweep.classList.remove('tw-hidden');
          sweep.style.setProperty('--prog', pct.toFixed(1));
          timerEl.textContent = formatTime(rem);
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // BOTTOM SELECTED UNIT / BUILDING COMMAND DECK
  // --------------------------------------------------------------------------
  _syncCommandDeck() {
    const selEntities = [];
    for (const id of this.state.selection) {
      const ent = this._findEntityById(id);
      if (ent && !ent.dead) selEntities.push(ent);
    }

    if (selEntities.length === 0) {
      this.els.commandDeck.classList.add('tw-hidden');
      this._selSignature = '';
      return;
    }

    this.els.commandDeck.classList.remove('tw-hidden');

    const teamId = this.state.playerTeam;
    const units = selEntities.filter((e) => e.kind === 'unit' && e.team === teamId);
    const buildings = selEntities.filter((e) => e.kind === 'building' && e.team === teamId);
    const garrisons = selEntities.filter((e) => e.kind === 'garrison' && e.owner === teamId);

    // Summary header
    if (selEntities.length === 1) {
      const e = selEntities[0];
      this.els.selTitle.textContent = e.name || e.type || 'Entity';
      const hpStr = `${Math.max(0, Math.round(e.hp || 0))} / ${Math.round(e.maxHp || 0)} HP`;
      if (e.kind === 'unit' && e.spec?.squadSize > 1) {
        this.els.selSub.textContent = `${e.aliveMembers}/${e.spec.squadSize} · ${hpStr}`;
      } else if (e.kind === 'unit' && e.spec?.harvester) {
        this.els.selSub.textContent = `Cargo $${Math.round(e.cargo || 0)} · ${hpStr}`;
      } else if (e.kind === 'building') {
        const status = e.poweredDown ? 'OFFLINE' : e.repairing ? 'REPAIRING' : `${Math.round((e.constructProg ?? 1) * 100)}%`;
        this.els.selSub.textContent = `${hpStr} · ${status}`;
      } else {
        this.els.selSub.textContent = hpStr;
      }
    } else {
      this.els.selTitle.textContent = `${selEntities.length} SELECTED`;
      this.els.selSub.textContent = units.length > 0 ? `${units.length} Combat / Support Units` : `${selEntities.length} Structures`;
    }

    // Portrait strip (up to 12 cards)
    const shown = selEntities.slice(0, 12);
    const cardHtml = shown.map((e) => {
      const faction = e.faction || this._playerTeam()?.faction || 'gdi';
      const key = e.spec?.modelKey || e.type;
      const portrait = this._getPortraitUrl(key, e.name, faction);
      const hpRatio = clamp((e.hp || 0) / Math.max(1, e.maxHp || 1), 0, 1);
      const hpCls = hpRatio < 0.35 ? 'low' : hpRatio < 0.68 ? 'mid' : '';
      const vetStr = e.vet > 0 ? '★'.repeat(Math.min(3, e.vet)) : '';

      let badge = '';
      if (e.kind === 'unit' && e.spec?.squadSize > 1) {
        badge = `${e.aliveMembers}/${e.spec.squadSize}`;
      } else if (e.kind === 'unit' && e.spec?.transportCap) {
        badge = `INF ${e.passengers?.length || 0}/${e.spec.transportCap}`;
      } else if (e.kind === 'unit' && e.spec?.harvester) {
        badge = `${Math.round(((e.cargo || 0) / Math.max(1, e.spec.cap || 1400)) * 100)}%`;
      } else if (e.kind === 'garrison') {
        badge = `GAR ${e.squads?.length || 0}`;
      }

      // Aircraft ammo pips
      let pipsHtml = '';
      if (e.kind === 'unit' && e.maxAmmo > 0) {
        const pips = [];
        for (let i = 0; i < e.maxAmmo; i++) {
          pips.push(`<span class="tw-sel-pip ${i < (e.ammo || 0) ? 'filled' : ''}"></span>`);
        }
        pipsHtml = `<div class="tw-sel-pips">${pips.join('')}</div>`;
      }

      // Avatar Commandeer stolen module badges
      let modsHtml = '';
      if (e.kind === 'unit' && e.avatarMods) {
        const m = [];
        if (e.avatarMods.flame) m.push('FLM');
        if (e.avatarMods.stealth) m.push('STL');
        if (e.avatarMods.detect) m.push('DET');
        if (m.length > 0) {
          modsHtml = `<div class="tw-sel-mods">${m.map((x) => `<span class="tw-sel-mod">${x}</span>`).join('')}</div>`;
        }
      }

      return `
        <div class="tw-sel-card" data-ent-id="${e.id}" title="${escapeHtml(e.name || '')}">
          <img src="${portrait}" alt="" />
          ${vetStr ? `<span class="tw-sel-vet">${vetStr}</span>` : ''}
          ${badge ? `<span class="tw-sel-badge">${badge}</span>` : ''}
          ${modsHtml}
          ${pipsHtml}
          <div class="tw-sel-hp-track">
            <div class="tw-sel-hp-fill ${hpCls}" style="width:${(hpRatio * 100).toFixed(0)}%"></div>
          </div>
        </div>
      `;
    }).join('');
    if (cardHtml !== this._lastSelStripHtml) {
      this._lastSelStripHtml = cardHtml;
      this.els.selStrip.innerHTML = cardHtml;
    }

    // Stance row (only for friendly units)
    const showStances = units.length > 0;
    this.els.stanceRow.classList.toggle('tw-hidden', !showStances);
    if (showStances) {
      const commonStance = units.every((u) => u.stance === units[0].stance) ? units[0].stance : null;
      for (const st of STANCE_DEFS) {
        this._stanceEls[st.id].classList.toggle('active', commonStance === st.id);
      }
    }

    // Contextual action buttons
    const actions = [];
    if (units.length > 0) {
      actions.push({ cmd: 'attackMove', label: 'ATK-MOVE', key: 'A', active: this.state.commandMode === 'attackMove' });
      actions.push({ cmd: 'reverse', label: 'REVERSE', key: 'V', active: this.state.commandMode === 'reverse' });
      actions.push({ cmd: 'stop', label: 'STOP', key: 'S' });
      actions.push({ cmd: 'scatter', label: 'SCATTER', key: 'X' });

      // Collect unique abilities across selected units
      const seenAbilities = new Set();
      for (const u of units) {
        for (const ab of (u.spec?.abilities || [])) {
          if (!seenAbilities.has(ab) && ABILITY_META[ab]) {
            seenAbilities.add(ab);
            const meta = ABILITY_META[ab];
            actions.push({
              cmd: `ability:${ab}`,
              label: meta.label,
              special: true,
              active: this.state.commandMode === `ability:${ab}`,
              ttKind: 'ability',
              ttId: ab,
            });
          }
        }
      }
    } else if (buildings.length > 0) {
      const b = buildings[0];
      if (b.spec?.packable) {
        actions.push({ cmd: 'packMcv', label: 'PACK MCV', special: true });
      }
      if (b.spec?.produces) {
        actions.push({ cmd: 'rally', label: 'SET RALLY', active: this.state.commandMode === 'rally' });
      }
      actions.push({ cmd: 'bldgPower', label: b.poweredDown ? 'POWER ON' : 'POWER OFF', active: !!b.poweredDown });
      actions.push({ cmd: 'bldgRepair', label: 'REPAIR', active: !!b.repairing });
      actions.push({ cmd: 'bldgSell', label: 'SELL' });
    } else if (garrisons.length > 0) {
      actions.push({ cmd: 'evacGarrison', label: 'EVACUATE', special: true });
    }

    const actionHtml = actions.map((a) => `
      <button class="tw-cmd-btn ${a.special ? 'special' : ''} ${a.active ? 'active' : ''}"
              data-cmd="${a.cmd}"
              ${a.ttKind ? `data-tt-kind="${a.ttKind}" data-tt-id="${a.ttId}"` : ''}>
        <span>${escapeHtml(a.label)}</span>
        ${a.key ? `<span class="tw-cmd-key">[${a.key}]</span>` : ''}
      </button>
    `).join('');
    if (actionHtml !== this._lastActionRowHtml) {
      this._lastActionRowHtml = actionHtml;
      this.els.actionRow.innerHTML = actionHtml;
    }

    // Contextual production / upgrade / support power shelf for any selected friendly building
    this._syncDeckProduction(buildings, units);
  }

  _syncDeckProduction(buildings, units) {
    const wrap = this.els.deckProdWrap;
    if (!wrap) return;

    // Show contextual build/research/power shelf whenever a friendly completed building is selected (and no units mixed in)
    if (units.length > 0 || buildings.length === 0) {
      wrap.classList.add('tw-hidden');
      this._deckProdSig = '';
      return;
    }

    const b = buildings[0];
    const team = this._playerTeam();
    if (!team || b.constructProg < 1) {
      wrap.classList.add('tw-hidden');
      this._deckProdSig = '';
      return;
    }

    const faction = team.faction;
    const isConBuilder = Array.isArray(b.spec?.queueGrants) && b.spec.queueGrants.length > 0;
    const entries = [];
    let hdrTitle = '';
    let showBuildTabs = false;

    if (isConBuilder) {
      showBuildTabs = true;
      const tab = (this._deckBuildTab === QUEUE_TAB.DEFENSES) ? QUEUE_TAB.DEFENSES : QUEUE_TAB.STRUCTURES;
      const slots = this._getBuildSlots(b, tab);
      const maxSlots = this._getMaxBuildSlots(b, tab);
      hdrTitle = `${tab === QUEUE_TAB.DEFENSES ? 'DEFENSES' : 'STRUCTURES'} · ${slots.length}/${maxSlots} PARALLEL`;
      const structs = Object.values(BUILDINGS)
        .filter((x) => x.tab === tab)
        .map((x) => getBuildingSpec(x.id, faction));
      for (const spec of structs) {
        entries.push({
          kind: 'building',
          id: spec.id,
          name: spec.name,
          cost: spec.cost,
          tier: spec.tier || 1,
          modelKey: spec.modelKey,
          prodId: b.id,
          tab,
          ttKind: 'building',
          ttId: spec.id,
        });
      }
    } else if (b.spec?.produces) {
      const tab = b.spec.produces;
      const tabLabel = tab === QUEUE_TAB.VEHICLES ? 'VEHICLE ASSEMBLY'
        : tab === QUEUE_TAB.INFANTRY ? 'INFANTRY TRAINING'
        : 'AIRCRAFT BAY';
      hdrTitle = `${tabLabel} · CLICK TO BUILD · RIGHT-CLICK CANCEL`;
      const unitList = getFactionUnits(faction).filter((u) => u.tab === tab);
      for (const u of unitList) {
        entries.push({
          kind: 'unit',
          id: u.id,
          name: u.name,
          cost: u.cost,
          tier: u.tier || 1,
          modelKey: u.modelKey,
          prodId: b.id,
          tab,
          ttKind: 'unit',
          ttId: u.id,
        });
      }
    }

    // Add any Upgrades whose tech requirement includes this building (e.g. Tech Center, Armory, Radar, Nod War Factory)
    const linkedUpgrades = getFactionUpgrades(faction).filter((u) => Array.isArray(u.req) && u.req.includes(b.type));
    for (const u of linkedUpgrades) {
      entries.push({
        kind: 'upgrade',
        id: u.id,
        name: u.name,
        cost: u.cost,
        ttKind: 'upgrade',
        ttId: u.id,
      });
    }

    // Add any Support Powers whose tech requirement includes this building (e.g. Radar, Airfield, Tech Center)
    const linkedPowers = getFactionPowers(faction).filter((p) => Array.isArray(p.req) && p.req.includes(b.type));
    for (const p of linkedPowers) {
      entries.push({
        kind: 'power',
        id: p.id,
        name: p.short || p.name,
        cost: p.cost,
        color: p.color,
        ttKind: 'power',
        ttId: p.id,
      });
    }

    // Helpful shortcuts on Economy buildings (Refinery -> Harvester / Silo, Power Plant -> Power Plant)
    if (b.type === 'refinery') {
      const harvId = faction === 'nod' ? 'nod_harv' : 'gdi_harv';
      const harvSpec = UNITS[harvId];
      if (harvSpec) {
        entries.push({
          kind: 'unit',
          id: harvSpec.id,
          name: harvSpec.name,
          cost: harvSpec.cost,
          tier: harvSpec.tier || 1,
          modelKey: harvSpec.modelKey,
          prodId: null,
          tab: harvSpec.tab,
          ttKind: 'unit',
          ttId: harvSpec.id,
        });
      }
      const siloSpec = getBuildingSpec('silo', faction);
      if (siloSpec) {
        entries.push({
          kind: 'building',
          id: siloSpec.id,
          name: siloSpec.name,
          cost: siloSpec.cost,
          tier: siloSpec.tier || 1,
          modelKey: siloSpec.modelKey,
          prodId: null,
          tab: siloSpec.tab,
          ttKind: 'building',
          ttId: siloSpec.id,
        });
      }
      if (!hdrTitle) hdrTitle = 'ECONOMY ACTIONS';
    } else if (b.type === 'power') {
      const pwrSpec = getBuildingSpec('power', faction);
      if (pwrSpec) {
        entries.push({
          kind: 'building',
          id: pwrSpec.id,
          name: pwrSpec.name,
          cost: pwrSpec.cost,
          tier: pwrSpec.tier || 1,
          modelKey: pwrSpec.modelKey,
          prodId: null,
          tab: pwrSpec.tab,
          ttKind: 'building',
          ttId: pwrSpec.id,
        });
      }
      if (!hdrTitle) hdrTitle = 'POWER GRID EXPANSION';
    } else if (b.type === 'superweapon') {
      entries.push({
        kind: 'superweapon',
        id: faction === 'nod' ? 'nuke' : 'ion',
        name: faction === 'nod' ? 'LAUNCH NUKE' : 'FIRE ION CANNON',
        cost: 0,
        ttKind: 'super',
        ttId: faction,
      });
      if (!hdrTitle) hdrTitle = 'STRATEGIC SUPERWEAPON CONTROL';
    } else if (!hdrTitle && (linkedUpgrades.length > 0 || linkedPowers.length > 0)) {
      hdrTitle = 'RESEARCH UPGRADES & TACTICAL POWERS';
    }

    if (entries.length === 0) {
      wrap.classList.add('tw-hidden');
      this._deckProdSig = '';
      return;
    }

    wrap.classList.remove('tw-hidden');

    // Header (with optional Structures/Defenses mini toggle for ConYard & Crane)
    const hdrHtml = showBuildTabs
      ? `<span class="tw-deck-prod-title">${escapeHtml(hdrTitle)}</span>
         <span class="tw-deck-tab-group">
           <button class="tw-deck-mini-tab ${this._deckBuildTab !== QUEUE_TAB.DEFENSES ? 'active' : ''}" data-deck-tab="${QUEUE_TAB.STRUCTURES}">STRUCTURES</button>
           <button class="tw-deck-mini-tab ${this._deckBuildTab === QUEUE_TAB.DEFENSES ? 'active' : ''}" data-deck-tab="${QUEUE_TAB.DEFENSES}">DEFENSES</button>
         </span>`
      : `<span class="tw-deck-prod-title">${escapeHtml(hdrTitle)}</span>`;
    if (this.els.deckProdHdr.innerHTML !== hdrHtml) {
      this.els.deckProdHdr.innerHTML = hdrHtml;
    }

    // Build / cache cards only when selection or tab changes
    const sig = `${faction}:${b.id}:${b.type}:${showBuildTabs ? this._deckBuildTab : ''}:${entries.map((e) => `${e.kind}:${e.id}`).join(',')}`;
    if (sig !== this._deckProdSig) {
      this._deckProdSig = sig;
      this._deckProdMap.clear();
      this.els.deckProdRow.innerHTML = '';

      const frag = document.createDocumentFragment();
      for (const entry of entries) {
        const card = document.createElement('div');
        card.className = `tw-deck-tile tw-deck-kind-${entry.kind}`;
        card.dataset.deckKind = entry.kind;
        card.dataset.deckId = entry.id;
        card.dataset.deckProdId = entry.prodId != null ? String(entry.prodId) : '';
        card.dataset.ttKind = entry.ttKind;
        card.dataset.ttId = entry.ttId;

        let visualHtml = '';
        if (entry.kind === 'building' || entry.kind === 'unit') {
          const portraitUrl = this._getPortraitUrl(entry.modelKey, entry.name, faction);
          visualHtml = `<img class="tw-deck-tile-img" src="${portraitUrl}" alt="" /><div class="tw-tile-vignette"></div>`;
        } else if (entry.kind === 'power') {
          visualHtml = `<div class="tw-deck-tile-icon">${getPowerIconSvg(entry.id, entry.color)}</div>`;
        } else if (entry.kind === 'superweapon') {
          visualHtml = `<div class="tw-deck-tile-icon">${getPowerIconSvg(entry.id)}</div>`;
        } else {
          visualHtml = `<div class="tw-deck-tile-icon tw-deck-upg-ico">▲</div>`;
        }

        const costLabel = entry.cost > 0 ? `$${entry.cost}` : (entry.kind === 'superweapon' ? 'SUPER' : 'FREE');

        card.innerHTML = `
          ${visualHtml}
          <div class="tw-radial-sweep tw-hidden"></div>
          <span class="tw-deck-tile-cost">${costLabel}</span>
          <span class="tw-deck-tile-count tw-hidden"></span>
          <span class="tw-deck-tile-timer tw-hidden"></span>
          <span class="tw-deck-tile-ready tw-hidden">READY</span>
          <span class="tw-deck-tile-name">${escapeHtml(entry.name)}</span>
        `;
        frag.appendChild(card);
        this._deckProdMap.set(`${entry.kind}:${entry.id}`, {
          el: card,
          img: card.querySelector('.tw-deck-tile-img'),
          sweep: card.querySelector('.tw-radial-sweep'),
          cost: card.querySelector('.tw-deck-tile-cost'),
          count: card.querySelector('.tw-deck-tile-count'),
          timer: card.querySelector('.tw-deck-tile-timer'),
          ready: card.querySelector('.tw-deck-tile-ready'),
          entry,
        });
      }
      this.els.deckProdRow.appendChild(frag);
    }

    // Reconcile live synced progress, countdown, ready badges & locks in-place
    const prodSpeedMult = team.lowPower ? 0.5 : 1.0;
    for (const ref of this._deckProdMap.values()) {
      const entry = ref.entry;
      if (ref.img && entry.modelKey) {
        const freshPortrait = this._getPortraitUrl(entry.modelKey, entry.name, faction);
        if (freshPortrait && ref.img.src !== freshPortrait) ref.img.src = freshPortrait;
      }

      let locked = false;
      let isBuilding = false;
      let isReady = false;
      let isDone = false;
      let isActiveMode = false;
      let progPct = 0;
      let timerText = '';
      let count = 0;
      const canAfford = team.credits >= (entry.cost || 0);

      if (entry.kind === 'building') {
        const prods = this._getProducers(entry.tab);
        const canCheck = this._canBuildStructure(entry.id);
        let bestProg = -1;
        let bestSlot = null;
        for (const p of prods) {
          for (const sl of this._getBuildSlots(p, entry.tab)) {
            if (sl.type !== entry.id) continue;
            count++;
            if (sl.ready || sl.progress >= 0.999) {
              isReady = true;
            } else {
              isBuilding = true;
              const pv = clamp(sl.progress || 0, 0, 1);
              if (pv > bestProg) {
                bestProg = pv;
                bestSlot = sl;
              }
            }
          }
        }
        if (bestSlot) {
          progPct = clamp((bestSlot.progress || 0) * 100, 0, 100);
          timerText = `${Math.max(1, Math.ceil(((1 - clamp(bestSlot.progress || 0, 0, 1)) * (bestSlot.time || 1)) / prodSpeedMult))}s`;
        }
        locked = prods.length === 0 || (!canCheck.techOk && !isBuilding && !isReady && count === 0);
      } else if (entry.kind === 'unit') {
        const targetProds = entry.prodId != null ? [b] : this._getProducers(entry.tab);
        const canCheck = this._canTrainUnit(entry.id);
        let bestProg = -1;
        let bestHead = null;
        for (const p of targetProds) {
          const q = this._getBuildSlots(p, entry.tab);
          for (let i = 0; i < q.length; i++) {
            if (q[i].type === entry.id) {
              count++;
              if (i === 0) {
                isBuilding = true;
                const pv = clamp(q[0].progress || 0, 0, 1);
                if (pv > bestProg) {
                  bestProg = pv;
                  bestHead = q[0];
                }
              }
            }
          }
        }
        if (bestHead) {
          progPct = clamp((bestHead.progress || 0) * 100, 0, 100);
          timerText = `${Math.max(1, Math.ceil(((1 - clamp(bestHead.progress || 0, 0, 1)) * (bestHead.time || 1)) / prodSpeedMult))}s`;
        }
        locked = targetProds.length === 0 || b.poweredDown || (!canCheck.techOk && !isBuilding && count === 0);
      } else if (entry.kind === 'upgrade') {
        const upg = UPGRADES[entry.id];
        isDone = !!team.upgrades?.[entry.id];
        const researching = team.researchQueue?.id === entry.id;
        const reqOk = this._hasAllReqs(upg?.req);
        locked = !isDone && !researching && !reqOk;
        if (researching) {
          isBuilding = true;
          const prog = clamp(team.researchQueue.progress || 0, 0, 1);
          progPct = prog * 100;
          timerText = `${Math.max(1, Math.ceil(((1 - prog) * (team.researchQueue.time || 1)) / prodSpeedMult))}s`;
        }
      } else if (entry.kind === 'power') {
        const p = POWERS[entry.id];
        const reqOk = this._hasAllReqs(p?.req);
        const cd = Math.max(0, team.powerCooldowns?.[entry.id] || 0);
        locked = !reqOk;
        isActiveMode = this.state.commandMode === `power:${entry.id}`;
        if (reqOk && cd > 0) {
          isBuilding = true;
          progPct = clamp((1 - cd / Math.max(1, p?.cd || 1)) * 100, 0, 100);
          timerText = `${Math.ceil(cd)}s`;
        } else if (reqOk && canAfford) {
          isReady = true;
        }
      } else if (entry.kind === 'superweapon') {
        const sw = team.superweapon;
        const ready = !!sw?.ready;
        const maxC = Math.max(1, sw?.maxCharge || 180);
        const curC = clamp(sw?.charge || 0, 0, maxC);
        const rem = Math.max(0, maxC - curC);
        isActiveMode = this.state.commandMode === 'superweapon';
        if (ready) {
          isReady = true;
        } else {
          isBuilding = true;
          progPct = clamp((curC / maxC) * 100, 0, 100);
          timerText = formatTime(rem);
        }
      }

      ref.el.classList.toggle('locked', locked);
      ref.el.classList.toggle('building', isBuilding && !isReady);
      ref.el.classList.toggle('ready-place', isReady);
      ref.el.classList.toggle('done', isDone);
      ref.el.classList.toggle('active-mode', isActiveMode);
      if (ref.cost) {
        ref.cost.classList.toggle('unaffordable', !canAfford && !isReady && !isDone && entry.cost > 0);
        if (isDone) ref.cost.textContent = '✓ DONE';
        else if (entry.kind === 'superweapon') ref.cost.textContent = isReady ? 'READY' : 'CHARGING';
        else ref.cost.textContent = entry.cost > 0 ? `$${entry.cost}` : 'FREE';
      }

      if (isBuilding && !isReady && !isDone) {
        ref.sweep.classList.remove('tw-hidden');
        ref.sweep.style.setProperty('--prog', progPct.toFixed(1));
        ref.timer.textContent = timerText;
        ref.timer.classList.remove('tw-hidden');
      } else {
        ref.sweep.classList.add('tw-hidden');
        ref.timer.classList.add('tw-hidden');
      }

      if (ref.ready) {
        const showReadyBadge = isReady && (entry.kind === 'building' || entry.kind === 'superweapon');
        ref.ready.textContent = entry.kind === 'superweapon' ? 'FIRE!' : 'PLACE';
        ref.ready.classList.toggle('tw-hidden', !showReadyBadge);
      }

      if (ref.count) {
        if (count > 1 || (entry.kind === 'unit' && count > 0)) {
          ref.count.textContent = `x${count}`;
          ref.count.classList.remove('tw-hidden');
        } else {
          ref.count.classList.add('tw-hidden');
        }
      }
    }
  }

  _handleDeckProdClick(kind, id, prodIdStr, shiftKey) {
    const teamId = this.state.playerTeam;
    const prodId = prodIdStr ? Number(prodIdStr) : null;

    if (kind === 'building') {
      const spec = getBuildingSpec(id, this._playerTeam()?.faction || 'gdi');
      if (!spec) return;
      const prods = this._getProducers(spec.tab);
      let readyProd = null;
      for (const p of prods) {
        const slots = this._getBuildSlots(p, spec.tab);
        if (slots.some((sl) => sl.type === id && (sl.ready || sl.progress >= 0.999))) {
          readyProd = p;
          break;
        }
      }
      if (readyProd) {
        this.state.commandMode = null;
        this.state.placingBuilding = { type: id, producerId: readyProd.id };
        this._syncModeButtons();
        return;
      }
      this.sim?.queueBuilding?.(teamId, id, prodId);
    } else if (kind === 'unit') {
      const n = shiftKey ? 5 : 1;
      for (let i = 0; i < n; i++) {
        this.sim?.queueUnit?.(teamId, id, prodId);
      }
    } else if (kind === 'upgrade') {
      this.sim?.queueUpgrade?.(teamId, id);
      this._syncUpgrades();
    } else if (kind === 'power') {
      const p = POWERS[id];
      const team = this._playerTeam();
      if (!p || !team || !this._hasAllReqs(p.req) || (team.powerCooldowns?.[id] || 0) > 0) return;
      const mode = `power:${id}`;
      this.state.placingBuilding = null;
      this.state.commandMode = this.state.commandMode === mode ? null : mode;
      this._syncModeButtons();
    } else if (kind === 'superweapon') {
      const team = this._playerTeam();
      if (team?.superweapon?.ready) {
        this.state.placingBuilding = null;
        this.state.commandMode = this.state.commandMode === 'superweapon' ? null : 'superweapon';
        this._syncModeButtons();
      }
    }
    this._syncSidebar(false);
    this._syncCommandDeck();
  }

  _handleDeckProdCancel(kind, id, prodIdStr) {
    const teamId = this.state.playerTeam;
    const prodId = prodIdStr ? Number(prodIdStr) : null;

    if (kind === 'building') {
      const spec = getBuildingSpec(id, this._playerTeam()?.faction || 'gdi');
      if (spec) this.sim?.cancelBuildingQueue?.(teamId, spec.tab, prodId, id);
    } else if (kind === 'unit') {
      const spec = UNITS[id];
      if (spec) this.sim?.cancelUnitQueue?.(teamId, spec.tab, -1, prodId, id);
    } else if (kind === 'upgrade') {
      const team = this._playerTeam();
      if (team?.researchQueue?.id === id) {
        this.sim?.cancelUpgrade?.(teamId);
        this._syncUpgrades();
      }
    }
    this._syncSidebar(false);
    this._syncCommandDeck();
  }

  _handleDeckAction(cmd) {
    const teamId = this.state.playerTeam;
    const unitIds = this._selectedPlayerUnitIds();
    const bldg = this.state.selection
      .map((id) => this.state.buildings.find((b) => b.id === id && !b.dead && b.team === teamId))
      .find(Boolean);

    if (cmd === 'attackMove') {
      this.state.placingBuilding = null;
      this.state.commandMode = this.state.commandMode === 'attackMove' ? null : 'attackMove';
    } else if (cmd === 'reverse') {
      this.state.placingBuilding = null;
      this.state.commandMode = this.state.commandMode === 'reverse' ? null : 'reverse';
    } else if (cmd === 'stop') {
      this.sim?.commandStop?.(unitIds);
      this.state.commandMode = null;
    } else if (cmd === 'scatter') {
      this.sim?.commandScatter?.(unitIds);
      this.state.commandMode = null;
      if (unitIds.length > 0) {
        const lead = this.state.units.find((u) => u.id === unitIds[0] && !u.dead);
        if (lead) this.bus?.emit?.('unit:bark', { faction: lead.faction, unitType: lead.type, action: 'move' });
      }
    } else if (cmd.startsWith('ability:')) {
      const ab = cmd.slice(8);
      const meta = ABILITY_META[ab];
      if (meta?.targeting) {
        this.state.placingBuilding = null;
        this.state.commandMode = this.state.commandMode === cmd ? null : cmd;
      } else {
        this.sim?.triggerUnitAbility?.(unitIds, ab, null);
        if (unitIds.length > 0) {
          const lead = this.state.units.find((u) => u.id === unitIds[0] && !u.dead);
          if (lead) this.bus?.emit?.('unit:bark', { faction: lead.faction, unitType: lead.type, action: 'ability' });
        }
      }
    } else if (cmd === 'packMcv' && bldg) {
      this.sim?.packConYard?.(bldg.id);
    } else if (cmd === 'rally' && bldg) {
      this.state.placingBuilding = null;
      this.state.commandMode = this.state.commandMode === 'rally' ? null : 'rally';
    } else if (cmd === 'bldgPower' && bldg) {
      this.sim?.togglePowerDown?.(bldg.id);
    } else if (cmd === 'bldgRepair' && bldg) {
      this.sim?.toggleRepair?.(bldg.id);
    } else if (cmd === 'bldgSell' && bldg) {
      this.sim?.sellBuilding?.(bldg.id);
    } else if (cmd === 'evacGarrison') {
      const g = this.state.selection
        .map((id) => this.state.garrisons.find((x) => x.id === id && !x.dead && x.owner === teamId))
        .find(Boolean);
      if (g) {
        if (this.sim?.evacuateGarrison) {
          this.sim.evacuateGarrison(g.id);
        } else if (this.sim?._evacuateGarrison) {
          this.sim._evacuateGarrison(g);
        }
      }
    }
    this._syncModeButtons();
    this._syncCommandDeck();
  }

  // --------------------------------------------------------------------------
  // FLOATING TOOLTIP
  // --------------------------------------------------------------------------
  _renderTooltip(targetEl) {
    const kind = targetEl.dataset.ttKind;
    const id = targetEl.dataset.ttId;
    const team = this._playerTeam();
    const faction = team?.faction || 'gdi';

    let title = '';
    let tierStr = '';
    let statsHtml = '';
    let reqs = [];
    let desc = '';
    let tags = [];

    if (kind === 'building') {
      const spec = getBuildingSpec(id, faction);
      if (!spec) return;
      title = spec.name;
      tierStr = `TIER ${spec.tier || 1}`;
      const pwrCls = spec.power >= 0 ? 'tw-tt-stat-pwr-pos' : 'tw-tt-stat-pwr-neg';
      const pwrTxt = spec.power >= 0 ? `+${spec.power} PWR` : `${spec.power} PWR`;
      statsHtml = `
        <span class="tw-tt-stat-cost">$${spec.cost}</span>
        <span class="${pwrCls}">${pwrTxt}</span>
        <span class="tw-tt-stat-time">${spec.time}s</span>
        <span>${spec.hp} HP</span>
      `;
      reqs = spec.req || [];
      desc = spec.desc || '';
      if (spec.vsAir) tags.push('ANTI-AIR');
      if (spec.detect) tags.push('STEALTH DETECTOR');
      if (spec.storage) tags.push(`+$${spec.storage} STORAGE`);
      if (spec.repairDrones) tags.push('REPAIR DRONES');
    } else if (kind === 'unit') {
      const spec = UNITS[id];
      if (!spec) return;
      title = spec.name;
      tierStr = `TIER ${spec.tier || 1}`;
      const hp = spec.squadSize ? spec.squadSize * spec.memberHp : spec.hp;
      statsHtml = `
        <span class="tw-tt-stat-cost">$${spec.cost}</span>
        <span class="tw-tt-stat-time">${spec.time}s</span>
        <span>${hp} HP</span>
        ${spec.dmg ? `<span>${spec.dmg} DMG</span>` : ''}
      `;
      reqs = spec.req || [];
      desc = spec.desc || '';
      if (spec.squadSize > 1) tags.push(`${spec.squadSize}-SOLDIER SQUAD`);
      if (spec.vsAir) tags.push('ANTI-AIR');
      if (spec.stealth || spec.harvestStealth) tags.push('STEALTH');
      if (spec.detect) tags.push('DETECTOR');
      if (spec.clearsGarrison) tags.push('CLEARS GARRISONS');
      if (spec.c4) tags.push('C4 CHARGES');
      if (spec.maxAmmo > 0) tags.push(`${spec.maxAmmo} AMMO`);
      if (spec.leavesHusk) tags.push('LEAVES HUSK');
    } else if (kind === 'upgrade') {
      const upg = UPGRADES[id];
      if (!upg) return;
      title = upg.name;
      tierStr = 'UPGRADE';
      statsHtml = `<span class="tw-tt-stat-cost">$${upg.cost}</span><span class="tw-tt-stat-time">${upg.time}s</span>`;
      reqs = upg.req || [];
      desc = upg.desc || '';
    } else if (kind === 'power') {
      const p = POWERS[id];
      if (!p) return;
      title = p.name;
      tierStr = 'SUPPORT POWER';
      statsHtml = `<span class="tw-tt-stat-cost">$${p.cost}</span><span class="tw-tt-stat-time">CD ${p.cd}s</span>`;
      reqs = p.req || [];
      desc = p.desc || '';
    } else if (kind === 'super') {
      const isNod = faction === 'nod';
      const hasSuper = this._hasBuildingType('superweapon');
      title = isNod ? 'Tiberium Nuclear Missile' : 'Orbital Ion Cannon';
      tierStr = hasSuper ? 'SUPERWEAPON' : 'LOCKED · TIER 4';
      reqs = ['superweapon'];
      desc = hasSuper
        ? (isNod
          ? 'Cataclysmic thermonuclear Tiberium warhead. Obliterates bases and leaves radiation fallout.'
          : 'Focused orbital particle beam strike. Vaporizes armor, defenses, and structures.')
        : t('superLockedHint');
      if (!hasSuper) {
        tags.push(isNod ? 'TEMPLE OF NOD' : 'ION CANNON CONTROL');
        tags.push('DEFENSE TAB · TIER 4');
      }
    } else if (kind === 'ability') {
      const ab = ABILITY_META[id];
      if (!ab) return;
      title = ab.label;
      tierStr = 'UNIT ABILITY';
      desc = ab.desc;
    }

    let reqHtml = '';
    if (reqs.length > 0) {
      const pills = reqs.map((reqType) => {
        const has = this._hasBuildingType(reqType);
        const rSpec = getBuildingSpec(reqType, faction);
        return `<span class="tw-tt-req-pill ${has ? '' : 'missing'}">${has ? '✓' : '✕'} ${escapeHtml(rSpec?.name || reqType)}</span>`;
      });
      reqHtml = `<div class="tw-tt-reqs">${pills.join('')}</div>`;
    }

    const tagsHtml = tags.length > 0
      ? `<div class="tw-tt-tags">${tags.map((x) => `<span class="tw-tt-tag">${x}</span>`).join('')}</div>`
      : '';

    this.els.tooltip.innerHTML = `
      <div class="tw-tt-header">
        <span class="tw-tt-title">${escapeHtml(title)}</span>
        <span class="tw-tt-tier">${escapeHtml(tierStr)}</span>
      </div>
      ${statsHtml ? `<div class="tw-tt-stats">${statsHtml}</div>` : ''}
      ${reqHtml}
      <div class="tw-tt-desc">${escapeHtml(desc)}</div>
      ${tagsHtml}
    `;
    this.els.tooltip.classList.remove('tw-hidden');
  }

  _positionTooltip(targetEl) {
    const tt = this.els.tooltip;
    const rect = targetEl.getBoundingClientRect();
    const ttW = tt.offsetWidth || 268;
    const ttH = tt.offsetHeight || 130;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left;
    let top = clamp(rect.top, 12, vh - ttH - 12);

    if (targetEl.closest('.tw-sidebar')) {
      left = isRtl() ? rect.right + 32 : rect.left - ttW - 32;
    } else if (targetEl.closest('.tw-powers-bar')) {
      left = isRtl() ? rect.left - ttW - 14 : rect.right + 14;
    } else {
      left = clamp(rect.left + rect.width / 2 - ttW / 2, 12, vw - ttW - 12);
      top = Math.max(12, rect.top - ttH - 12);
    }

    left = clamp(left, 10, vw - ttW - 10);
    tt.style.left = `${Math.round(left)}px`;
    tt.style.top = `${Math.round(top)}px`;
  }

  _hideTooltip() {
    this._tooltipTarget = null;
    this.els.tooltip.classList.add('tw-hidden');
  }

  // --------------------------------------------------------------------------
  // ALERTS FEED
  // --------------------------------------------------------------------------
  _renderAlerts() {
    this.els.alertFeed.innerHTML = this._alerts.map((a) => {
      const styleColor = a.color ? `border-inline-start-color:${a.color};` : '';
      const locAttrs = a.x !== null && a.z !== null ? `data-alert-x="${a.x.toFixed(1)}" data-alert-z="${a.z.toFixed(1)}"` : '';
      const locBadge = a.x !== null ? `<span class="tw-alert-loc">⌖ LOC</span>` : '';
      const opacity = a.age > 11 ? clamp(1 - (a.age - 11) / 5, 0.2, 1) : 1;
      return `
        <div class="tw-alert-item" style="${styleColor}opacity:${opacity.toFixed(2)}" ${locAttrs}>
          <span>${escapeHtml(a.text)}</span>
          ${locBadge}
        </div>
      `;
    }).join('');
  }

  // --------------------------------------------------------------------------
  // LIVE 220x220 INTERACTIVE TACTICAL RADAR MINIMAP
  // --------------------------------------------------------------------------
  _buildRadarTerrainCache() {
    const map = this.state.map;
    if (!map) return;
    this._radarMapRef = map;

    if (!this._radarTerrainCanvas) {
      this._radarTerrainCanvas = document.createElement('canvas');
      this._radarTerrainCanvas.width = RADAR_SIZE;
      this._radarTerrainCanvas.height = RADAR_SIZE;
    }

    const ctx = this._radarTerrainCanvas.getContext('2d');
    const img = ctx.createImageData(RADAR_SIZE, RADAR_SIZE);
    const data = img.data;

    const mapSpec = MAPS.find((m) => m.id === this.state.mapId) || MAPS[0];
    const basePalette = mapSpec.zoneType === 'blue'
      ? [64, 92, 56]
      : mapSpec.zoneType === 'red'
        ? [52, 58, 54]
        : [118, 94, 62];
    const rockCol = [74, 72, 70];
    const roadCol = [46, 50, 56];
    const concCol = [108, 114, 120];
    const waterCol = mapSpec.zoneType === 'red' ? [20, 68, 52] : [24, 72, 98];

    const VERTS = GRID_RES + 1;
    const heights = map.heights;
    const splat = map.splat;
    const waterLevel = map.waterLevel ?? -1.8;

    for (let py = 0; py < RADAR_SIZE; py++) {
      const vz = clamp(Math.floor((py / RADAR_SIZE) * GRID_RES), 0, GRID_RES);
      for (let px = 0; px < RADAR_SIZE; px++) {
        const vx = clamp(Math.floor((px / RADAR_SIZE) * GRID_RES), 0, GRID_RES);
        const vi = vz * VERTS + vx;
        const h = heights ? heights[vi] : 0;
        const di = (py * RADAR_SIZE + px) * 4;

        if (h < waterLevel + 0.1) {
          data[di] = waterCol[0];
          data[di + 1] = waterCol[1];
          data[di + 2] = waterCol[2];
          data[di + 3] = 255;
        } else {
          let r = basePalette[0];
          let g = basePalette[1];
          let b = basePalette[2];
          if (splat) {
            const si = vi * 4;
            const wBase = splat[si] / 255;
            const wRock = splat[si + 1] / 255;
            const wRoad = splat[si + 2] / 255;
            const wConc = splat[si + 3] / 255;
            r = basePalette[0] * wBase + rockCol[0] * wRock + roadCol[0] * wRoad + concCol[0] * wConc;
            g = basePalette[1] * wBase + rockCol[1] * wRock + roadCol[1] * wRoad + concCol[1] * wConc;
            b = basePalette[2] * wBase + rockCol[2] * wRock + roadCol[2] * wRoad + concCol[2] * wConc;
          }
          // Subtle elevation shading
          const shade = clamp(0.84 + h * 0.045, 0.65, 1.25);
          data[di] = clamp(Math.round(r * shade), 0, 255);
          data[di + 1] = clamp(Math.round(g * shade), 0, 255);
          data[di + 2] = clamp(Math.round(b * shade), 0, 255);
          data[di + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  _worldToRadar(wx, wz) {
    return {
      x: ((wx + MAP_HALF) / MAP_SIZE) * RADAR_SIZE,
      y: ((wz + MAP_HALF) / MAP_SIZE) * RADAR_SIZE,
    };
  }

  _radarClientToWorld(clientX, clientY) {
    const rect = this.els.radarCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const u = clamp((clientX - rect.left) / rect.width, 0, 1);
    const v = clamp((clientY - rect.top) / rect.height, 0, 1);
    return {
      x: u * MAP_SIZE - MAP_HALF,
      z: v * MAP_SIZE - MAP_HALF,
    };
  }

  _renderRadar() {
    const team = this._playerTeam();
    if (!team || !team.hasRadar || team.lowPower) return;
    if (!this.state.map) return;

    if (this._radarMapRef !== this.state.map) {
      this._buildRadarTerrainCache();
    }

    const ctx = this.radarCtx;
    if (this._radarTerrainCanvas) {
      ctx.drawImage(this._radarTerrainCanvas, 0, 0);
    } else {
      ctx.fillStyle = '#0c1620';
      ctx.fillRect(0, 0, RADAR_SIZE, RADAR_SIZE);
    }

    const scale = RADAR_SIZE / MAP_SIZE;
    const playerTeam = this.state.playerTeam;
    const fog = this.state.fog;
    const fogOn = !!this.state.fogEnabled;

    const cellFog = (wx, wz) => {
      if (!fogOn || !fog) return 2;
      const gx = clamp(Math.floor(wx + MAP_HALF), 0, GRID_RES - 1);
      const gz = clamp(Math.floor(wz + MAP_HALF), 0, GRID_RES - 1);
      return fog[gz * GRID_RES + gx];
    };

    // 1. Tiberium Fields
    for (const field of this.state.tiberiumFields || []) {
      ctx.fillStyle = field.blue ? '#28d8ff' : '#32ff6a';
      for (const c of field.crystals || []) {
        if (c.amount <= 0) continue;
        if (cellFog(c.x, c.z) === 0) continue;
        const p = this._worldToRadar(c.x, c.z);
        ctx.fillRect(p.x - 1, p.y - 1, 2.2, 2.2);
      }
    }

    // 2. Bridges
    for (const br of this.state.bridges || []) {
      const p = this._worldToRadar(br.x, br.z);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(-br.yaw);
      ctx.fillStyle = br.destroyed ? '#5c2626' : '#c8cdd4';
      const bw = Math.max(4, (br.width || 6) * scale);
      const bl = Math.max(8, (br.length || 16) * scale);
      ctx.fillRect(-bw / 2, -bl / 2, bw, bl);
      ctx.restore();
    }

    // 3. Urban Garrisons & Tiberium Spikes
    for (const g of this.state.garrisons || []) {
      if (g.dead) continue;
      if (cellFog(g.x, g.z) === 0) continue;
      const p = this._worldToRadar(g.x, g.z);
      const isNeutral = g.owner == null || g.owner < 0;
      ctx.fillStyle = g.owner === playerTeam
        ? (team.faction === 'nod' ? '#ff4a58' : '#f2b830')
        : !isNeutral ? '#ff4444' : '#9aa4b0';
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }

    for (const sp of this.state.spikes || []) {
      if (cellFog(sp.x, sp.z) === 0) continue;
      const p = this._worldToRadar(sp.x, sp.z);
      const isNeutral = sp.owner == null || sp.owner < 0;
      ctx.fillStyle = sp.owner === playerTeam ? '#38ff8c' : !isNeutral ? '#ff4444' : '#e0f0ff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Buildings
    for (const b of this.state.buildings || []) {
      if (b.dead) continue;
      if (b.team !== playerTeam && cellFog(b.x, b.z) === 0) continue;
      const p = this._worldToRadar(b.x, b.z);
      const sz = Math.max(3.5, (b.radius || 3) * scale * 1.45);
      const fTheme = FACTION_THEME[b.faction] || FACTION_THEME.gdi;
      ctx.fillStyle = b.team === playerTeam ? fTheme.primary : fTheme.primary;
      if (b.team !== playerTeam && b.faction === team.faction) ctx.fillStyle = '#ff3848';
      ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
    }

    // 5. Units
    for (const u of this.state.units || []) {
      if (u.dead) continue;
      if (u.team !== playerTeam) {
        if (this.sim?.isEntityVisibleToPlayer) {
          if (!this.sim.isEntityVisibleToPlayer(u)) continue;
        } else if (cellFog(u.x, u.z) < 2 || (u.cloaked && (u.revealTimer || 0) <= 0)) {
          continue;
        }
      }
      const p = this._worldToRadar(u.x, u.z);
      const fTheme = FACTION_THEME[u.faction] || FACTION_THEME.gdi;
      ctx.fillStyle = u.team === playerTeam
        ? (u.spec?.harvester ? '#38ff8c' : fTheme.primary)
        : (u.faction === team.faction ? '#ff3848' : fTheme.primary);
      const r = u.spec?.epic ? 3.2 : u.spec?.air ? 2.4 : 2.0;
      ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    }

    // 6. Fog of War overlay (sampled cleanly at 4px steps for ultra-fast 30Hz draw)
    if (fogOn && fog) {
      const step = 4;
      for (let py = 0; py < RADAR_SIZE; py += step) {
        const gz = clamp(Math.floor((py / RADAR_SIZE) * GRID_RES), 0, GRID_RES - 1);
        for (let px = 0; px < RADAR_SIZE; px += step) {
          const gx = clamp(Math.floor((px / RADAR_SIZE) * GRID_RES), 0, GRID_RES - 1);
          const v = fog[gz * GRID_RES + gx];
          if (v === 0) {
            ctx.fillStyle = 'rgba(4, 7, 12, 0.90)';
            ctx.fillRect(px, py, step, step);
          } else if (v === 1) {
            ctx.fillStyle = 'rgba(4, 8, 14, 0.45)';
            ctx.fillRect(px, py, step, step);
          }
        }
      }
    }

    // 7. Active tactical alert pings
    for (const ping of this._pings) {
      const p = this._worldToRadar(ping.x, ping.z);
      const frac = ping.age / ping.maxAge;
      const rad = 4 + frac * 22;
      ctx.save();
      ctx.strokeStyle = ping.color;
      ctx.globalAlpha = 1 - frac;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 8. Live Camera Frustum View Trapezoid
    const quad = this.sceneRenderer?.getGroundViewQuad?.();
    if (quad && quad.length === 4) {
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const rp = this._worldToRadar(quad[i].x, quad[i].z);
        if (i === 0) ctx.moveTo(rp.x, rp.y);
        else ctx.lineTo(rp.x, rp.y);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    } else if (this.sceneRenderer?.camState) {
      const cs = this.sceneRenderer.camState;
      const rp = this._worldToRadar(cs.x, cs.z);
      const half = clamp((cs.dist || 58) * 0.42 * scale, 10, 48);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.3;
      ctx.strokeRect(rp.x - half, rp.y - half * 0.72, half * 2, half * 1.44);
    }
  }

  // --------------------------------------------------------------------------
  // CINEMATIC PHOTO MODE, COMMANDER DOCTRINE TREE & CAMPAIGN OBJECTIVES
  // --------------------------------------------------------------------------
  togglePhotoMode(force) {
    const next = typeof force === 'boolean' ? force : !this.photoMode;
    this.photoMode = next;
    if (this.els.inGameHud) {
      this.els.inGameHud.classList.toggle('photo-mode', next);
    }
    if (this.els.photoExit) {
      this.els.photoExit.classList.toggle('tw-hidden', !next);
    }
  }

  _syncDoctrineButton() {
    const team = this._playerTeam();
    if (!team || !this.els.btnDoctrine || !this.els.docBadge) return;
    const pts = team.doctrinePoints || 0;
    this.els.btnDoctrine.classList.toggle('has-points', pts > 0);
    this.els.btnDoctrine.classList.toggle('active', !!this.doctrineOpen);
    if (pts > 0) {
      this.els.docBadge.textContent = String(pts);
      this.els.docBadge.classList.remove('tw-hidden');
    } else {
      this.els.docBadge.classList.add('tw-hidden');
    }
  }

  toggleDoctrine(force) {
    const next = typeof force === 'boolean' ? force : !this.doctrineOpen;
    this.doctrineOpen = next;
    if (next) {
      if (this.settingsOpen) this.toggleSettings(false);
      this._renderDoctrineModal();
      this.els.doctrineModal.classList.remove('tw-hidden');
    } else {
      this.els.doctrineModal.classList.add('tw-hidden');
    }
    this._syncDoctrineButton();
  }

  _renderDoctrineModal() {
    const team = this._playerTeam();
    if (!team) return;
    const faction = team.faction || 'gdi';
    const docs = getFactionDoctrines(faction);
    const pts = team.doctrinePoints || 0;
    const rank = team.commandRank || 1;
    const xp = team.commandXp || 0;
    const thresholds = [0, 320, 750, 1300, 2000, 2900, 4000];
    const prevT = thresholds[Math.min(rank - 1, thresholds.length - 1)] || 0;
    const nextT = thresholds[Math.min(rank, thresholds.length - 1)] || 4000;
    const xpPct = rank >= thresholds.length ? 100 : clamp(((xp - prevT) / Math.max(1, nextT - prevT)) * 100, 0, 100);

    this.els.doctrineModal.innerHTML = `
      <div class="tw-settings-card tw-doctrine-card tw-panel tw-brackets">
        <div class="tw-settings-hdr">
          <div>
            <div class="tw-settings-kicker">${faction === 'nod' ? 'BROTHERHOOD COMMAND DOCTRINE' : 'GDI COMMANDER DOCTRINE'} // RANK ${rank}</div>
            <h2 class="tw-settings-title">★ TACTICAL DOCTRINE TREE</h2>
          </div>
          <div class="tw-doc-points-pill ${pts > 0 ? 'ready' : ''}">
            ${pts} DOCTRINE POINT${pts === 1 ? '' : 'S'} READY
          </div>
          <button class="tw-settings-close" data-doc-close="1" title="Close (ESC)">✕</button>
        </div>

        <div class="tw-doc-xp-bar-wrap">
          <div class="tw-doc-xp-meta">
            <span>COMMANDER RANK ${rank}</span>
            <span>${xp} / ${nextT} XP (Earn XP from kills &amp; Tiberium!)</span>
          </div>
          <div class="tw-doc-xp-track">
            <div class="tw-doc-xp-fill" style="width:${xpPct.toFixed(1)}%"></div>
          </div>
        </div>

        <div class="tw-doc-grid">
          ${docs.map((d) => {
            const owned = !!team.doctrines?.[d.id];
            const canPick = !owned && pts > 0;
            return `
              <button class="tw-doc-perk ${owned ? 'owned' : canPick ? 'unlockable' : 'locked'}" data-doc-id="${d.id}">
                <div class="tw-doc-perk-top">
                  <span class="tw-doc-perk-ico">${d.icon}</span>
                  <span class="tw-doc-perk-tier">TIER ${d.tier}</span>
                  <span class="tw-doc-perk-state">${owned ? '✓ ACTIVE' : canPick ? 'UNLOCK' : 'LOCKED'}</span>
                </div>
                <div class="tw-doc-perk-name">${escapeHtml(d.name)}</div>
                <div class="tw-doc-perk-desc">${escapeHtml(d.desc)}</div>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;

    this.els.doctrineModal.onclick = (e) => {
      if (e.target === this.els.doctrineModal || e.target.closest('[data-doc-close]')) {
        this.toggleDoctrine(false);
        return;
      }
      const btn = e.target.closest('[data-doc-id]');
      if (!btn || btn.classList.contains('owned') || btn.classList.contains('locked')) return;
      const docId = btn.dataset.docId;
      if (this.sim?.unlockDoctrine?.(this.state.playerTeam, docId)) {
        this._renderDoctrineModal();
        this._syncDoctrineButton();
        this._syncCampaignBox();
      }
    };
  }

  _syncCampaignBox() {
    const box = this.els.campaignBox;
    if (!box) return;
    const camp = this.state.campaign;
    if (!camp || this.state.phase !== 'play') {
      if (!box.classList.contains('tw-hidden')) {
        box.classList.add('tw-hidden');
        this._lastCampaignHtml = '';
      }
      return;
    }
    box.classList.remove('tw-hidden');
    const html = `
      <div class="tw-camp-hud-hdr">${escapeHtml(camp.code)} · ${escapeHtml(camp.title)}</div>
      <ul class="tw-camp-obj-list">
        ${(camp.objectives || []).map((o) => `
          <li class="tw-camp-obj ${o.done ? 'done' : ''}">
            <span class="tw-camp-chk">${o.done ? '✓' : '○'}</span>
            <span>${escapeHtml(o.label)}</span>
          </li>
        `).join('')}
      </ul>
    `;
    if (html !== this._lastCampaignHtml) {
      this._lastCampaignHtml = html;
      box.innerHTML = html;
    }
  }

  // --------------------------------------------------------------------------
  // INTERACTIVE GUIDED TUTORIAL COACH ("COMMANDER BOOTCAMP")
  // --------------------------------------------------------------------------
  _initTutorialRun() {
    const cs = this.sceneRenderer?.camState || { x: 0, z: 0, dist: 56 };
    this._tutTracker = {
      stepIdx: 0,
      celebrating: 0,
      warmup: 0.65,
      lastCamX: cs.x || 0,
      lastCamZ: cs.z || 0,
      lastCamDist: cs.dist || 56,
      cameraMoved: 0,
      cameraZoomed: false,
      startBuildingsBuilt: this.state.teams?.[0]?.stats?.buildingsBuilt || 0,
      stepStartUnitsBuilt: this.state.teams?.[0]?.stats?.unitsBuilt || 0,
      moveCommands: 0,
      powersUsed: 0,
    };
    this._enterTutorialStep(0);
  }

  _stopTutorialUi() {
    this._clearTutorialSpotlights();
    this._tutTracker = null;
    if (this.els.tutCard) {
      this.els.tutCard.classList.add('tw-hidden');
      this.els.tutCard.innerHTML = '';
    }
  }

  _clearTutorialSpotlights() {
    for (const el of this._tutSpotlights) {
      el?.classList?.remove('tw-tut-spotlight');
    }
    this._tutSpotlights = [];
  }

  _applyTutorialSpotlights(selector) {
    this._clearTutorialSpotlights();
    if (!selector) return;
    try {
      const nodes = this.rootEl.querySelectorAll(selector);
      for (const n of nodes) {
        n.classList.add('tw-tut-spotlight');
        this._tutSpotlights.push(n);
      }
    } catch (_err) {}
  }

  _enterTutorialStep(idx) {
    if (!this._tutTracker || !this.state.tutorial?.active) return;
    if (idx >= TUTORIAL_STEPS.length) {
      // Graduated! Mark completed and celebrate!
      markTutorialCompleted();
      this._stopTutorialUi();
      if (this.state.phase === 'play') {
        this.state.phase = 'victory';
        this.state.winnerTeam = 0;
        this.bus?.emit?.('match:end', { winner: 0, tutorial: true });
      }
      return;
    }

    this._tutTracker.stepIdx = idx;
    this._tutTracker.celebrating = 0;
    this._tutTracker.moveCommands = 0;
    this._tutTracker.powersUsed = 0;
    this._tutTracker.startBuildingsBuilt = this.state.teams?.[0]?.stats?.buildingsBuilt || 0;
    this._tutTracker.stepStartUnitsBuilt = this.state.teams?.[0]?.stats?.unitsBuilt || 0;
    this.state.tutorial.stepIndex = idx;

    const step = TUTORIAL_STEPS[idx];
    if (typeof step.onEnter === 'function') {
      try {
        step.onEnter(this.sim, this.state);
      } catch (_err) {}
    }

    if (step.evaVoice && this.bus) {
      this.bus.emit('eva:alert', {
        team: 0,
        text: step.evaVoice,
        color: '#38e882',
        sound: idx === 0 ? 'eva_online' : 'upgrade_complete',
      });
    }

    this._renderTutorialCard(step, false);
    this._applyTutorialSpotlights(step.highlightSelector);
  }

  _renderTutorialCard(step, doneFlash = false) {
    const card = this.els.tutCard;
    if (!card || !step) return;
    card.classList.remove('tw-hidden');
    card.classList.toggle('step-done', doneFlash);
    const total = TUTORIAL_STEPS.length;
    const isTouch = this.rootEl.classList.contains('is-touch') || IS_TOUCH_DEVICE;
    const bodyText = isTouch ? (step.bodyTouch || step.bodyDesktop) : step.bodyDesktop;
    const dotsHtml = TUTORIAL_STEPS.map((s, i) => {
      const cls = i < step.num - 1 ? 'done' : i === step.num - 1 ? 'active' : '';
      return `<span class="tw-tut-dot ${cls}"></span>`;
    }).join('');

    card.innerHTML = `
      <div class="tw-tut-top">
        <span class="tw-tut-step-pill">🎓 STEP ${step.num} / ${total} · ${escapeHtml(step.badge)}</span>
        <div class="tw-tut-dots">${dotsHtml}</div>
        <button class="tw-tut-mini-btn exit" data-tut-act="exit" title="Exit Tutorial">✕</button>
      </div>
      <div class="tw-tut-title">${doneFlash ? '✓ STEP COMPLETE! GREAT JOB, COMMANDER!' : escapeHtml(step.title)}</div>
      <div class="tw-tut-body">${escapeHtml(bodyText)}</div>
      ${step.tip ? `<div class="tw-tut-tip">💡 ${escapeHtml(step.tip)}</div>` : ''}
      <div class="tw-tut-actions">
        <button class="tw-tut-btn focus" data-tut-act="focus">🎯 SHOW ME</button>
        <button class="tw-tut-btn next" data-tut-act="next">${step.manualNextAllowed ? 'GOT IT — NEXT ›' : 'SKIP STEP ›'}</button>
      </div>
    `;

    card.onclick = (e) => {
      const btn = e.target.closest('[data-tut-act]');
      if (!btn) return;
      const act = btn.dataset.tutAct;
      if (act === 'focus') {
        const pt = typeof step.focusTarget === 'function' ? step.focusTarget(this.state) : null;
        if (pt && this.sceneRenderer?.focusOn) {
          this.sceneRenderer.focusOn(pt.x, pt.z, false);
          this.bus?.emit?.('ui:ping', { team: 0, x: pt.x, z: pt.z, color: '#ffd84d' });
        }
      } else if (act === 'next') {
        this._enterTutorialStep((this._tutTracker?.stepIdx ?? 0) + 1);
      } else if (act === 'exit') {
        if (this.state.tutorial) this.state.tutorial.active = false;
        this._stopTutorialUi();
      }
    };
  }

  _syncTutorial(dt) {
    if (!this.state.tutorial?.active || !this._tutTracker || this.state.phase !== 'play') {
      if (this._tutTracker) this._stopTutorialUi();
      return;
    }

    const tr = this._tutTracker;
    const step = TUTORIAL_STEPS[tr.stepIdx];
    if (!step) return;

    // Track camera movement & zoom for Step 1 (after initial 0.65s focus-to-base settle)
    const cs = this.sceneRenderer?.camState;
    if (cs) {
      if (tr.warmup > 0) {
        tr.warmup = Math.max(0, tr.warmup - dt);
        tr.lastCamX = cs.x || 0;
        tr.lastCamZ = cs.z || 0;
        tr.lastCamDist = cs.dist || 56;
      } else {
        const moved = Math.hypot((cs.x || 0) - tr.lastCamX, (cs.z || 0) - tr.lastCamZ);
        if (moved > 0.05) {
          tr.cameraMoved += moved;
          tr.lastCamX = cs.x || 0;
          tr.lastCamZ = cs.z || 0;
        }
        if (Math.abs((cs.dist || 56) - tr.lastCamDist) > 3.5) {
          tr.cameraZoomed = true;
        }
      }
    }

    // Keep spotlights synced if Command Deck or Sidebar tiles appear dynamically
    if (step.highlightSelector && this._tutSpotlights.every((el) => !el.isConnected)) {
      this._applyTutorialSpotlights(step.highlightSelector);
    }

    if (tr.celebrating > 0) {
      tr.celebrating -= dt;
      if (tr.celebrating <= 0) {
        this._enterTutorialStep(tr.stepIdx + 1);
      }
      return;
    }

    if (typeof step.check === 'function' && step.check(this.state, tr)) {
      tr.celebrating = 0.95;
      this._renderTutorialCard(step, true);
      this._clearTutorialSpotlights();
      if (this.bus) {
        this.bus.emit('eva:alert', {
          team: 0,
          text: `Step ${step.num} complete!`,
          voice: false,
          sound: 'ready',
          color: '#38e882',
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // VICTORY / DEFEAT DEBRIEF MODAL + BATTLE TIMELINE GRAPH + SHAREABLE PNG CARD
  // --------------------------------------------------------------------------
  _renderTimelineSvg(samples, pColor, eColor) {
    if (!Array.isArray(samples) || samples.length < 2) {
      return `<div class="tw-timeline-empty">Play 20+ seconds to generate live Tactical Army Value timeline.</div>`;
    }
    const W = 440;
    const H = 96;
    const pad = 10;
    const maxVal = Math.max(1000, ...samples.map((s) => Math.max(s.pArmy, s.eArmy)));
    const ptsFor = (key) =>
      samples
        .map((s, idx) => {
          const x = pad + (idx / Math.max(1, samples.length - 1)) * (W - pad * 2);
          const y = H - pad - (s[key] / maxVal) * (H - pad * 2);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
    return `
      <svg class="tw-timeline-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
        <line x1="${pad}" y1="${H / 2}" x2="${W - pad}" y2="${H / 2}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="4 4" stroke-width="1"/>
        <polyline fill="none" stroke="${eColor}" stroke-width="2.2" stroke-opacity="0.82" points="${ptsFor('eArmy')}"/>
        <polyline fill="none" stroke="${pColor}" stroke-width="2.8" points="${ptsFor('pArmy')}"/>
      </svg>
    `;
  }

  _downloadBattleCard() {
    try {
      const isWin = this.state.phase === 'victory';
      const you = this.state.teams?.[this.state.playerTeam];
      const ai = this.state.teams?.[this.state.playerTeam === 0 ? 1 : 0];
      const ys = you?.stats || {};
      const cv = document.createElement('canvas');
      cv.width = 1200;
      cv.height = 630;
      const ctx = cv.getContext('2d');

      // Cinematic dark military card background
      const bg = ctx.createLinearGradient(0, 0, 1200, 630);
      bg.addColorStop(0, '#07101c');
      bg.addColorStop(1, you?.faction === 'nod' ? '#24080c' : '#0b1e36');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1200, 630);

      // Border accents
      const accent = you?.faction === 'nod' ? '#ff3a4c' : '#4cc3ff';
      const gold = '#f5b82e';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 4;
      ctx.strokeRect(24, 24, 1152, 582);

      // Header
      ctx.fillStyle = accent;
      ctx.font = '800 22px Orbitron, sans-serif';
      ctx.fillText('TIBERIUM WATCH II // BATTLEFIELD AFTER-ACTION REPORT', 56, 78);

      ctx.fillStyle = isWin ? '#38e882' : '#ff4d5c';
      ctx.font = '900 72px Orbitron, sans-serif';
      ctx.fillText(isWin ? 'VICTORY' : 'DEFEAT', 56, 158);

      ctx.fillStyle = '#d8e8f8';
      ctx.font = '600 26px sans-serif';
      const titleLine = this.state.campaign
        ? `${this.state.campaign.code}: ${this.state.campaign.title} · ${formatTime(this.state.time)}`
        : `${(you?.faction || 'gdi').toUpperCase()} vs ${(ai?.faction || 'nod').toUpperCase()} · ${this.state.mapId.toUpperCase()} · ${formatTime(this.state.time)}`;
      ctx.fillText(titleLine, 56, 204);

      // Stat Cards
      const cards = [
        ['TIBERIUM HARVESTED', formatCredits(ys.tiberiumHarvested || 0)],
        ['ENEMY UNITS DESTROYED', String(ys.unitsKilled || 0)],
        ['STRUCTURES RAZED', String(ys.buildingsDestroyed || 0)],
        ['COMMANDER RANK', `RANK ${you?.commandRank || 1}`],
      ];
      cards.forEach(([lbl, val], idx) => {
        const cx = 56 + idx * 276;
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(cx, 242, 256, 116);
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx, 242, 256, 116);
        ctx.fillStyle = '#9bb2c8';
        ctx.font = '700 14px sans-serif';
        ctx.fillText(lbl, cx + 18, 276);
        ctx.fillStyle = gold;
        ctx.font = '900 38px Orbitron, monospace';
        ctx.fillText(val, cx + 18, 330);
      });

      // Army Value Timeline Graph
      const samples = this.state.telemetry?.samples || [];
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.fillRect(56, 386, 1088, 150);
      ctx.fillStyle = '#9bb2c8';
      ctx.font = '700 15px sans-serif';
      ctx.fillText('ARMY STRENGTH TIMELINE (COMMANDER vs ENEMY AI)', 74, 412);
      if (samples.length >= 2) {
        const maxV = Math.max(1000, ...samples.map((s) => Math.max(s.pArmy, s.eArmy)));
        const drawLine = (key, color, w) => {
          ctx.beginPath();
          samples.forEach((s, i) => {
            const x = 76 + (i / (samples.length - 1)) * 1048;
            const y = 522 - (s[key] / maxV) * 92;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.strokeStyle = color;
          ctx.lineWidth = w;
          ctx.stroke();
        };
        drawLine('eArmy', '#ff4d5c', 3);
        drawLine('pArmy', accent, 4.5);
      }

      // Footer showcase badge
      ctx.fillStyle = '#ffd84d';
      ctx.font = '800 20px Orbitron, sans-serif';
      ctx.fillText('✦ BUILT WITH ANTIGRAVITY × NEON  ·  abualnassr.github.io/tiberiumwatch2', 56, 582);

      const a = document.createElement('a');
      a.download = `tiberium-watch-2-${isWin ? 'victory' : 'battle'}.png`;
      a.href = cv.toDataURL('image/png');
      a.click();
    } catch (_err) {}
  }

  _renderDebrief() {
    this.toggleDoctrine(false);
    this.togglePhotoMode(false);
    const isWin = this.state.phase === 'victory';
    const you = this.state.teams?.[this.state.playerTeam];
    const ai = this.state.teams?.[this.state.playerTeam === 0 ? 1 : 0];
    const ys = you?.stats || {};
    const as = ai?.stats || {};
    const pColor = you?.faction === 'nod' ? '#ff4658' : '#4cc3ff';
    const eColor = ai?.faction === 'nod' ? '#ff4658' : '#f5b82e';
    const timelineSvg = this._renderTimelineSvg(this.state.telemetry?.samples || [], pColor, eColor);
    const campTitle = this.state.campaign ? `${this.state.campaign.code}: ${this.state.campaign.title} · ` : '';

    this.els.debriefModal.innerHTML = `
      <div class="tw-debrief-card tw-panel tw-brackets ${isWin ? 'victory' : 'defeat'}">
        <h2 class="tw-debrief-title">${escapeHtml(isWin ? t('victory') : t('defeat'))}</h2>
        <div class="tw-debrief-sub">
          ${escapeHtml(campTitle)}${escapeHtml((you?.faction || 'gdi').toUpperCase())} vs ${escapeHtml((ai?.faction || 'nod').toUpperCase())} · ${formatTime(this.state.time)} · RANK ${you?.commandRank || 1}
        </div>
        <div class="tw-timeline-box">
          <div class="tw-timeline-hdr">
            <span>ARMY VALUE TIMELINE</span>
            <span><i style="color:${pColor}">■</i> COMMANDER · <i style="color:${eColor}">■</i> ENEMY AI</span>
          </div>
          ${timelineSvg}
        </div>
        <table class="tw-stats-table">
          <thead>
            <tr>
              <th>METRIC</th>
              <th class="num">COMMANDER</th>
              <th class="num">ENEMY AI</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Tiberium Harvested</td><td class="num you">${formatCredits(ys.tiberiumHarvested || 0)}</td><td class="num ai">${formatCredits(as.tiberiumHarvested || 0)}</td></tr>
            <tr><td>Units Built</td><td class="num you">${ys.unitsBuilt || 0}</td><td class="num ai">${as.unitsBuilt || 0}</td></tr>
            <tr><td>Enemy Units Destroyed</td><td class="num you">${ys.unitsKilled || 0}</td><td class="num ai">${as.unitsKilled || 0}</td></tr>
            <tr><td>Units Lost</td><td class="num you">${ys.unitsLost || 0}</td><td class="num ai">${as.unitsLost || 0}</td></tr>
            <tr><td>Buildings Constructed</td><td class="num you">${ys.buildingsBuilt || 0}</td><td class="num ai">${as.buildingsBuilt || 0}</td></tr>
            <tr><td>Structures Destroyed</td><td class="num you">${ys.buildingsDestroyed || 0}</td><td class="num ai">${as.buildingsDestroyed || 0}</td></tr>
          </tbody>
        </table>
        <div class="tw-debrief-actions">
          <button class="tw-cta-primary" data-debrief="again">${escapeHtml(t('playAgain'))}</button>
          <button class="tw-cta-secondary" data-debrief="share">📸 SAVE BATTLE CARD</button>
          <button class="tw-cta-secondary" data-debrief="menu">${escapeHtml(t('mainMenu'))}</button>
        </div>
      </div>
    `;

    this.els.debriefModal.onclick = (e) => {
      const btn = e.target.closest('[data-debrief]');
      if (!btn) return;
      if (btn.dataset.debrief === 'share') {
        this._downloadBattleCard();
        return;
      }
      if (btn.dataset.debrief === 'again') {
        const playerFaction = this.setup.playerFaction;
        const opts = {
          campaignId: this.state.campaign?.id || null,
          mapId: this.setup.mapId,
          playerFaction,
          enemyFaction: playerFaction === 'gdi' ? 'nod' : 'gdi',
          difficulty: this.setup.difficulty,
          controlScheme: this.state.controlScheme,
          preset: this.state.preset || 'classic',
        };
        if (typeof this.callbacks.onStartMatch === 'function') {
          this.callbacks.onStartMatch(opts);
        } else {
          this.sim?.initMatch?.(opts);
          this.state.phase = 'play';
        }
      } else {
        if (typeof this.callbacks.onReturnTitle === 'function') {
          this.callbacks.onReturnTitle();
        } else {
          this.state.phase = 'title';
        }
        this._renderTitleScreen();
      }
      this._syncVisibility();
    };
  }

  // --------------------------------------------------------------------------
  // HELPERS
  // --------------------------------------------------------------------------
  _playerTeam() {
    return this.state.teams?.[this.state.playerTeam] || null;
  }

  _clearModes() {
    this.state.placingBuilding = null;
    this.state.commandMode = null;
    this._syncModeButtons();
  }

  _findEntityById(id) {
    return (
      this.state.units.find((u) => u.id === id) ||
      this.state.buildings.find((b) => b.id === id) ||
      this.state.garrisons.find((g) => g.id === id) ||
      this.state.husks.find((h) => h.id === id) ||
      null
    );
  }

  _selectedPlayerUnitIds() {
    const teamId = this.state.playerTeam;
    const ids = [];
    for (const id of this.state.selection) {
      const u = this.state.units.find((x) => x.id === id && !x.dead && x.team === teamId);
      if (u) ids.push(u.id);
    }
    return ids;
  }

  _hasBuildingType(type) {
    const teamId = this.state.playerTeam;
    return this.state.buildings.some((b) => !b.dead && b.team === teamId && b.type === type && b.constructProg >= 1);
  }

  _hasAllReqs(reqs) {
    if (!reqs || reqs.length === 0) return true;
    for (const r of reqs) {
      if (!this._hasBuildingType(r)) return false;
    }
    return true;
  }

  _canBuildStructure(type) {
    const teamId = this.state.playerTeam;
    const spec = BUILDINGS[type];
    if (!spec) return { techOk: false };
    const reqOk = this._hasAllReqs(spec.req);
    if (!reqOk) return { techOk: false };
    if (spec.limit) {
      const count = this.state.buildings.filter((b) => !b.dead && b.team === teamId && b.type === type).length;
      if (count >= spec.limit) return { techOk: false };
    }
    if (this.sim?.canBuildStructure) {
      const res = this.sim.canBuildStructure(teamId, type);
      if (typeof res === 'boolean') return { techOk: res };
      if (res && typeof res === 'object' && res.reason && /req|limit|tech|need/i.test(res.reason)) {
        return { techOk: false };
      }
    }
    return { techOk: true };
  }

  _canTrainUnit(type) {
    const teamId = this.state.playerTeam;
    const spec = UNITS[type];
    if (!spec) return { techOk: false };
    const reqOk = this._hasAllReqs(spec.req);
    if (!reqOk) return { techOk: false };
    if (spec.limit) {
      const count = this.state.units.filter((u) => !u.dead && u.team === teamId && u.type === type).length;
      if (count >= spec.limit) return { techOk: false };
    }
    if (this.sim?.canTrainUnit) {
      const res = this.sim.canTrainUnit(teamId, type);
      if (typeof res === 'boolean') return { techOk: res };
      if (res && typeof res === 'object' && res.reason && /req|limit|tech|need/i.test(res.reason)) {
        return { techOk: false };
      }
    }
    return { techOk: true };
  }

  _getPortraitUrl(modelKey, name, faction) {
    const cacheKey = `${faction}:${modelKey}`;
    if (this.modelManager?.getPortrait) {
      const p = this.modelManager.getPortrait(modelKey, faction);
      if (p) {
        this._portraitCache.set(cacheKey, p);
        return p;
      }
    }
    if (this._portraitCache.has(cacheKey)) {
      return this._portraitCache.get(cacheKey);
    }
    let fb = this._fallbackPortraits.get(cacheKey);
    if (!fb) {
      fb = makeFallbackPortrait(name || modelKey, faction);
      this._fallbackPortraits.set(cacheKey, fb);
    }
    return fb;
  }
}
