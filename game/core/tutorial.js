// ============================================================================
// TIBERIUM WATCH V2 — Full Interactive Guided Tutorial ("Commander Bootcamp")
// Hands-on 9-step live mission teaching every core RTS & TW2 mechanic!
// ============================================================================

export const TUTORIAL_STORAGE_KEY = 'tw2_tutorial_done_v1';

export function isTutorialCompleted() {
  try {
    return localStorage.getItem(TUTORIAL_STORAGE_KEY) === '1';
  } catch (_err) {
    return false;
  }
}

export function markTutorialCompleted() {
  try {
    localStorage.setItem(TUTORIAL_STORAGE_KEY, '1');
  } catch (_err) {}
}

function findPlayerBuilding(state, type) {
  return state.buildings.find((b) => !b.dead && b.team === 0 && b.type === type) || null;
}

function findEnemyOutpostCenter(state) {
  const b = state.buildings.find((x) => !x.dead && x.team === 1);
  if (b) return { x: b.x, z: b.z };
  const u = state.units.find((x) => !x.dead && x.team === 1);
  if (u) return { x: u.x, z: u.z };
  return { x: 24, z: -22 };
}

export const TUTORIAL_STEPS = [
  {
    id: 'camera',
    num: 1,
    title: 'Look Around the Battlefield',
    badge: 'CAMERA & RADAR',
    bodyDesktop: 'Welcome, Commander! Move your camera with W/A/S/D (or arrow keys), scroll the mouse wheel to zoom, or hold Q/E to rotate.',
    bodyTouch: 'Welcome, Commander! Drag with 1 finger to pan across the battlefield, pinch with 2 fingers to zoom, or twist 2 fingers to rotate.',
    tip: 'You can also click or drag anywhere on the top-right Mini-Map to jump instantly!',
    evaVoice: 'Welcome to Commander Bootcamp. Try panning or zooming your camera to survey the battlefield.',
    highlightSelector: '.tw-radar-frame',
    focusTarget: (state) => {
      const cy = findPlayerBuilding(state, 'cyard');
      return cy ? { x: cy.x, z: cy.z } : { x: -64, z: 62 };
    },
    check: (_state, tracker) => tracker.cameraMoved >= 6 || tracker.cameraZoomed,
  },
  {
    id: 'select_hq',
    num: 2,
    title: 'Select Your Construction Yard (HQ)',
    badge: 'BASE COMMAND',
    bodyDesktop: 'Click your Construction Yard (the large yellow HQ building in the center of your base) to open its Command Deck at the bottom of the screen.',
    bodyTouch: 'Tap your Construction Yard (the large yellow HQ building in your base) to open its Command Deck at the bottom of the screen.',
    tip: 'Clicking ANY friendly building shows everything it can build, research, or fire right in the bottom Command Deck!',
    evaVoice: 'Click your Construction Yard to access base construction controls.',
    highlightSelector: null,
    focusTarget: (state) => {
      const cy = findPlayerBuilding(state, 'cyard');
      return cy ? { x: cy.x, z: cy.z } : { x: -64, z: 62 };
    },
    onEnter: (sim, state) => {
      const cy = findPlayerBuilding(state, 'cyard');
      if (cy && sim.bus) {
        sim.bus.emit('ui:ping', { team: 0, x: cy.x, z: cy.z, color: '#ffd84d' });
      }
    },
    check: (state) => {
      const cy = findPlayerBuilding(state, 'cyard');
      return !!(cy && state.selection.includes(cy.id));
    },
  },
  {
    id: 'build_place',
    num: 3,
    title: 'Build & Place a Structure',
    badge: 'PARALLEL CONSTRUCTION',
    bodyDesktop: 'Click Power Plant (or Barracks) in the bottom Command Deck or right sidebar. You can even build up to 3 buildings at once! When it flashes READY, click it and place it on green ground.',
    bodyTouch: 'Tap Power Plant (or Barracks) in the bottom Command Deck or sidebar. When it flashes READY, tap it and tap green ground near your base to deploy!',
    tip: 'Keep your green Power Bar above demand so your base defenses and radar stay at 100% speed.',
    evaVoice: 'Construct a Power Plant or Barracks, then place it on open ground near your base.',
    highlightSelector: '.tw-deck-tile[data-deck-id="power"], .tw-tile[data-item-id="power"]',
    focusTarget: (state) => {
      const cy = findPlayerBuilding(state, 'cyard');
      return cy ? { x: cy.x + 6, z: cy.z - 4 } : { x: -58, z: 58 };
    },
    onEnter: (_sim, state) => {
      if (state.teams[0].credits < 4000) state.teams[0].credits = 10000;
    },
    check: (state, tracker) => (state.teams[0]?.stats?.buildingsBuilt || 0) > tracker.startBuildingsBuilt,
  },
  {
    id: 'economy',
    num: 4,
    title: 'How Tiberium & Money Work',
    badge: 'ECONOMY',
    bodyDesktop: 'Your Harvester automatically mines glowing green Tiberium crystals and delivers cash to your Refinery. Rare Blue Tiberium is worth 2x more! Click your Harvester or Refinery (or press NEXT).',
    bodyTouch: 'Your Harvester automatically mines glowing Tiberium crystals and brings cash to your Refinery. Blue crystals pay 2x more! Tap your Harvester or Refinery (or tap NEXT).',
    tip: 'Protect your Harvesters! Extra Refineries give you a free Harvester and more cash storage.',
    evaVoice: 'Your Harvester mines glowing Tiberium crystals automatically to fund your army.',
    highlightSelector: '.tw-credits-box',
    manualNextAllowed: true,
    focusTarget: (state) => {
      const harv = state.units.find((u) => !u.dead && u.team === 0 && u.spec?.harvester);
      if (harv) return { x: harv.x, z: harv.z };
      const ref = findPlayerBuilding(state, 'refinery');
      return ref ? { x: ref.x, z: ref.z } : { x: -50, z: 54 };
    },
    onEnter: (sim, state) => {
      const harv = state.units.find((u) => !u.dead && u.team === 0 && u.spec?.harvester);
      if (harv && sim.bus) {
        sim.bus.emit('ui:ping', { team: 0, x: harv.x, z: harv.z, color: '#38e882' });
      }
    },
    check: (state) => {
      for (const id of state.selection) {
        const u = state.units.find((x) => x.id === id && x.team === 0 && x.spec?.harvester);
        if (u) return true;
        const b = state.buildings.find((x) => x.id === id && x.team === 0 && x.type === 'refinery');
        if (b) return true;
      }
      return false;
    },
  },
  {
    id: 'train_tanks',
    num: 5,
    title: 'Build Tanks from Your War Factory',
    badge: 'ARMOR PRODUCTION',
    bodyDesktop: 'Click your War Factory (or open the VEH tab on the right) and click Predator Tank to manufacture heavy armor! Build 2 tanks to strengthen your strike force.',
    bodyTouch: 'Tap your War Factory (or the VEH tab) and tap Predator Tank twice to roll out heavy battle tanks!',
    tip: 'Having 2+ War Factories automatically builds tanks in parallel at the exact same time!',
    evaVoice: 'Select your War Factory and manufacture two Predator Tanks.',
    highlightSelector: '.tw-deck-tile[data-deck-id="gdi_predator"], .tw-tile[data-item-id="gdi_predator"], .tw-cat-tab[data-tab="vehicles"]',
    focusTarget: (state) => {
      const wf = findPlayerBuilding(state, 'factory');
      return wf ? { x: wf.x, z: wf.z } : { x: -56, z: 54 };
    },
    onEnter: (sim, state) => {
      let wf = findPlayerBuilding(state, 'factory');
      if (!wf) {
        const cy = findPlayerBuilding(state, 'cyard');
        const sx = cy ? cy.x + 11 : -54;
        const sz = cy ? cy.z - 8 : 54;
        wf = sim._spawnBuildingDirect(0, 'factory', sx, sz, -Math.PI * 0.75, true);
        sim._recalcTeamStats();
      }
      if (wf) {
        state.selection = [wf.id];
        sim.bus?.emit?.('ui:selectionChanged', { ids: [wf.id] });
        sim.bus?.emit?.('ui:ping', { team: 0, x: wf.x, z: wf.z, color: '#4cc3ff' });
      }
    },
    check: (state, tracker) => {
      const built = (state.teams[0]?.stats?.unitsBuilt || 0) - tracker.stepStartUnitsBuilt;
      const queued = state.buildings
        .filter((b) => !b.dead && b.team === 0 && b.type === 'factory')
        .reduce((acc, b) => acc + (b.queues?.vehicles?.length || 0), 0);
      return built + queued >= 2;
    },
  },
  {
    id: 'move_army',
    num: 6,
    title: 'Select & Command Your Army',
    badge: 'UNIT CONTROLS',
    bodyDesktop: 'Left-click & drag a box around your tanks/soldiers to select them, then Right-Click near the central bridge to march them forward!',
    bodyTouch: 'Tap BOX in the bottom touch bar and drag over your tanks/soldiers, then tap the ground near the bridge to march them forward!',
    tip: 'Tanks automatically form the front line while infantry and support move behind them.',
    evaVoice: 'Select your combat forces and move them forward toward the bridge.',
    highlightSelector: '.tw-touch-btn[data-touch-cmd="boxSelect"]',
    focusTarget: (state) => {
      const u = state.units.find((x) => !x.dead && x.team === 0 && !x.spec?.harvester);
      return u ? { x: u.x, z: u.z } : { x: -42, z: 42 };
    },
    onEnter: (sim, state) => {
      const br = state.bridges?.[0] || { x: 0, z: 0 };
      sim.bus?.emit?.('ui:ping', { team: 0, x: br.x - 14, z: br.z + 14, color: '#38e882' });
    },
    check: (_state, tracker) => tracker.moveCommands >= 1,
  },
  {
    id: 'doctrine',
    num: 7,
    title: 'Unlock a Commander Doctrine Perk',
    badge: 'COMMANDER RANK',
    bodyDesktop: 'Click the glowing ★ DOCTRINE button in the top bar (or press D) and unlock any perk — try "Steel Talons Drop" for instant Veteran reinforcements!',
    bodyTouch: 'Tap the glowing ★ DOCTRINE button in the top bar and pick any Commander Perk for an immediate battlefield boost!',
    tip: 'Destroying enemies and harvesting Tiberium earns Command XP to unlock even more Doctrines.',
    evaVoice: 'Commander Doctrine point ready. Open the Doctrine menu to deploy a tactical perk.',
    highlightSelector: '[data-action="doctrine"]',
    focusTarget: (state) => {
      const cy = findPlayerBuilding(state, 'cyard');
      return cy ? { x: cy.x, z: cy.z } : { x: -64, z: 62 };
    },
    onEnter: (_sim, state) => {
      if ((state.teams[0].doctrinePoints || 0) <= 0 && Object.keys(state.teams[0].doctrines || {}).length === 0) {
        state.teams[0].doctrinePoints = 1;
      }
    },
    check: (state) => Object.keys(state.teams[0]?.doctrines || {}).length >= 1,
  },
  {
    id: 'support_power',
    num: 8,
    title: 'Call In an Orca Airstrike!',
    badge: 'SUPPORT POWERS',
    bodyDesktop: 'We deployed an Airfield for you! Click AIRSTRIKE on the left Support Powers bar, then Left-Click the Nod Training Outpost across the river to rain missiles from above!',
    bodyTouch: 'Tap AIRSTRIKE on the left Support Powers bar, then tap the Nod Training Outpost across the river to call in strike jets!',
    tip: 'Click 🎯 SHOW ME anytime to center the camera directly on the Nod outpost.',
    evaVoice: 'Air support online. Select Orca Airstrike and target the Nod training outpost.',
    highlightSelector: '.tw-power-btn[data-power-id="gdi_orca"]',
    focusTarget: (state) => findEnemyOutpostCenter(state),
    onEnter: (sim, state) => {
      // Ensure player has Radar + Airfield + ready Orca Airstrike + credits!
      const cy = findPlayerBuilding(state, 'cyard');
      const bx = cy ? cy.x : -64;
      const bz = cy ? cy.z : 62;
      if (!findPlayerBuilding(state, 'radar')) {
        sim._spawnBuildingDirect(0, 'radar', bx - 11, bz - 5, -Math.PI * 0.75, true);
      }
      if (!findPlayerBuilding(state, 'airfield')) {
        sim._spawnBuildingDirect(0, 'airfield', bx - 8, bz + 11, -Math.PI * 0.75, true);
      }
      sim._recalcTeamStats();
      if (state.teams[0].lowPower) {
        const spot = state.map.findFreeSpot(bx - 16, bz + 4, 3.4);
        sim._spawnBuildingDirect(0, 'power', spot.x, spot.z, -Math.PI * 0.75, true);
        sim._recalcTeamStats();
      }
      state.teams[0].powerCooldowns.gdi_orca = 0;
      state.teams[0].powerCooldowns.gdi_scan = 0;
      if (state.teams[0].credits < 3000) state.teams[0].credits = 6000;
      const target = findEnemyOutpostCenter(state);
      sim.bus?.emit?.('ui:ping', { team: 0, x: target.x, z: target.z, color: '#ff4658' });
    },
    check: (_state, tracker) => tracker.powersUsed >= 1,
  },
  {
    id: 'destroy_outpost',
    num: 9,
    title: 'Final Test: Destroy the Nod Outpost!',
    badge: 'COMBAT GRADUATION',
    bodyDesktop: 'Lead your army across the bridge and destroy the remaining Nod Training Outpost! Try pressing T (or ⚡ SLOW) during battle for cinematic Bullet-Time command.',
    bodyTouch: 'Send your army across the bridge and destroy the Nod Training Outpost! Tap ⚡ SLOW in the top bar anytime for tactical Bullet-Time.',
    tip: 'Press A (or tap ATK) for Attack-Move so your units automatically stop and fire at enemies along the way!',
    evaVoice: 'Final exercise: advance across the bridge and neutralize the Nod training outpost.',
    highlightSelector: '[data-action="slowmo"]',
    focusTarget: (state) => findEnemyOutpostCenter(state),
    onEnter: (sim, state) => {
      const target = findEnemyOutpostCenter(state);
      sim.bus?.emit?.('ui:ping', { team: 0, x: target.x, z: target.z, color: '#ff4658' });
    },
    check: (state) => !state.buildings.some((b) => !b.dead && b.team === 1),
  },
];
