// ============================================================================
// TIBERIUM WATCH V2 — Canonical WorldState & Entity Factories
// Single source of truth shared between Sim, Renderer, Models, HUD & Audio
// ============================================================================
import { ECON, GRID_RES, QUEUE_TAB, STANCE } from './constants.js';
import { BUILDINGS, UNITS, getBuildingSpec, getFactionPowers } from './factions.js';

export function createTeamState(id, faction, isHuman, difficulty = 'normal', aiStyle = 'balanced') {
  const powerCooldowns = {};
  for (const p of getFactionPowers(faction)) {
    powerCooldowns[p.id] = 15; // Brief initial lock
  }
  return {
    id,
    faction,
    isHuman,
    difficulty,
    aiStyle,
    eliminated: false,
    credits: ECON.START_CREDITS,
    creditsDisplay: ECON.START_CREDITS,
    storageCap: ECON.BASE_STORAGE,
    powerGen: 0,
    powerUse: 0,
    lowPower: false,
    hasRadar: false,
    upgrades: {},
    researchQueue: null, // { id, cost, paid, time, progress }
    // Commander Doctrine progression (Command XP -> Ranks -> Branching Perks)
    commandXp: 0,
    commandRank: 1,
    doctrinePoints: isHuman ? 1 : 0, // Start with 1 Tactical Doctrine Point ready to customize your strategy!
    doctrines: {},
    doctrineMods: {
      powerMult: 1,
      prodMult: 1,
      harvestMult: 1,
      vehArmorMult: 1,
      dmgMult: 1,
      superChargeMult: 1,
      powerCdMult: 1,
      speedMult: 1,
    },
    harvested: 0,
    powerCooldowns,
    superweapon: {
      buildingId: null,
      charge: 0,
      maxCharge: ECON.SUPERWEAPON_CHARGE_SEC,
      ready: false,
    },
    // Active selected sub-queue tab per category (buildingId or null for first available)
    activeQueueProducer: {
      [QUEUE_TAB.STRUCTURES]: null,
      [QUEUE_TAB.DEFENSES]: null,
      [QUEUE_TAB.INFANTRY]: null,
      [QUEUE_TAB.VEHICLES]: null,
      [QUEUE_TAB.AIRCRAFT]: null,
    },
    stats: {
      unitsBuilt: 0,
      unitsLost: 0,
      unitsKilled: 0,
      buildingsBuilt: 0,
      buildingsDestroyed: 0,
      tiberiumHarvested: 0,
    },
    // AI memory (generous peaceful base-building window on Easy & Normal!)
    ai: {
      thinkT: difficulty === 'easy' ? 3.5 : 0.8,
      waveT: difficulty === 'easy' ? 135 : difficulty === 'normal' ? 62 : difficulty === 'hard' ? 36 : 22,
      waveNum: 0,
      scoutSent: false,
      expanded: false,
      lastThreat: null,
    },
  };
}

export function createBuildingEntity(id, teamId, faction, type, x, y, z, yaw = 0, instant = false) {
  const spec = getBuildingSpec(type, faction);
  const queues = {};
  if (spec.queueGrants) {
    for (const q of spec.queueGrants) queues[q] = []; // Multi-slot simultaneous construction array!
  }
  if (spec.produces) {
    queues[spec.produces] = []; // Array of queued unit items per Barracks/Factory/Airfield
  }
  const pads = spec.airPads
    ? Array.from({ length: spec.airPads }, (_, i) => ({ index: i, unitId: null }))
    : null;

  return {
    id,
    kind: 'building',
    team: teamId,
    faction,
    type,
    name: spec.name,
    spec,
    x,
    y,
    z,
    yaw,
    turretYaw: yaw,
    radius: spec.radius,
    buildRadius: spec.buildRadius || 0,
    hp: instant ? spec.hp : Math.max(100, Math.round(spec.hp * 0.25)),
    maxHp: spec.hp,
    armor: spec.armor,
    constructProg: instant ? 1 : 0, // 0 -> 1 unfolds/builds visibly!
    poweredDown: false,             // C&C 3 manual power-down toggle!
    repairing: false,
    dead: false,
    cd: 0,
    chargeT: 0,                     // Obelisk charge-up timer
    rallyX: x + Math.sin(yaw) * (spec.radius + 5.5),
    rallyZ: z + Math.cos(yaw) * (spec.radius + 5.5),
    queues,
    pads,
    detect: spec.detect || 0,
    _flash: 0,
  };
}

export function createUnitEntity(id, teamId, faction, type, x, y, z, yaw = 0) {
  const spec = UNITS[type];
  const squadSize = spec.squadSize || 1;
  const maxHp = spec.squadSize ? spec.squadSize * spec.memberHp : spec.hp;

  // Multi-model squad member offsets & individual HP!
  const members = [];
  for (let i = 0; i < squadSize; i++) {
    const angle = (i / Math.max(1, squadSize)) * Math.PI * 2;
    const ringR = squadSize <= 1 ? 0 : squadSize <= 3 ? 0.65 : (i % 2 === 0 ? 0.6 : 1.15);
    members.push({
      hp: spec.memberHp || maxHp,
      maxHp: spec.memberHp || maxHp,
      ox: Math.cos(angle) * ringR,
      oz: Math.sin(angle) * ringR,
      alive: true,
      recoil: 0,
    });
  }

  return {
    id,
    kind: 'unit',
    team: teamId,
    faction,
    type,
    name: spec.name,
    spec,
    x,
    y,
    z,
    prevX: x,
    prevY: y,
    prevZ: z,
    vx: 0,
    vz: 0,
    yaw,
    prevYaw: yaw,
    turretYaw: yaw,
    prevTurretYaw: yaw,
    radius: spec.rad,
    hp: maxHp,
    maxHp,
    armor: spec.armor,
    members,
    aliveMembers: squadSize,
    xp: 0,
    vet: 0, // 0..3
    stance: STANCE.GUARD,
    order: 'idle', // 'idle'|'move'|'attackMove'|'attack'|'harvest'|'capture'|'repair'|'garrison'|'commandeer'|'rtb'|'deploy'
    targetId: null,
    targetKind: null, // 'unit'|'building'|'husk'|'bridge'|'garrison'|'spike'|'ground'
    forceFirePos: null, // { x, z } for Ctrl+click force fire!
    moveX: x,
    moveZ: z,
    guardX: x,
    guardZ: z,
    desiredYaw: null, // Formation-drag facing!
    reverse: false,
    path: [],
    cd: 0,
    recoil: 0,
    dead: false,
    // Stealth & special states
    cloaked: !!spec.stealth,
    cloakTimer: 0, // From Nod Cloaking Field support power
    revealTimer: 0,
    rageTimer: 0,  // From Redeemer Rage Generator
    // Aircraft ammo & Airfield home pad
    ammo: spec.maxAmmo ?? -1,
    maxAmmo: spec.maxAmmo ?? -1,
    homeAirfieldId: null,
    homePadIdx: -1,
    landed: false,
    // Jumpjet / Shadow glider
    jumpTimer: 0,
    jumpCooldown: 0,
    jumpStart: null,
    jumpEnd: null,
    // Harvester
    cargo: 0,
    cargoBlue: false,
    harvState: spec.harvester ? 'seek' : null,
    harvFieldId: null,
    harvRefId: null,
    // APC transport & Foxhole
    passengers: [], // unit snapshots inside APC
    inFoxhole: false,
    // Avatar Commandeer stolen modules!
    avatarMods: { flame: false, stealth: false, detect: false, beam: false },
    // Misc
    abilityCooldown: 0,
    _flash: 0,
    _treadDist: 0,
  };
}

export function createHuskEntity(id, unit) {
  return {
    id,
    kind: 'husk',
    unitType: unit.type,
    faction: unit.faction,
    name: `${unit.name} Husk`,
    x: unit.x,
    y: unit.y,
    z: unit.z,
    yaw: unit.yaw,
    radius: unit.radius,
    hp: Math.round(unit.maxHp * 0.45),
    maxHp: Math.round(unit.maxHp * 0.45),
    armor: 'heavy',
    dead: false,
    age: 0,
  };
}

export function createWorldState({
  mapId = 'dustbowl',
  playerFaction = 'gdi',
  enemyFaction = 'nod',
  difficulty = 'normal',
  aiStyle = 'balanced',
  seed = 1337,
  fogEnabled = true,
  preset = 'classic', // 'classic' | 'epic'
} = {}) {
  return {
    tick: 0,
    time: 0,
    paused: false,
    speed: 1,
    phase: 'title', // 'title' | 'play' | 'victory' | 'defeat'
    winnerTeam: null,
    mapId,
    seed,
    fogEnabled,
    preset,
    playerTeam: 0,
    nextId: 1,
    teams: [
      createTeamState(0, playerFaction, true, difficulty, 'balanced'),
      createTeamState(1, enemyFaction, false, difficulty, aiStyle),
    ],
    map: null, // Populated by mapgen.js
    buildings: [],
    units: [],
    husks: [],
    projectiles: [],
    strikes: [],
    scans: [],
    falloutZones: [],   // [{ x, z, radius, team, timer, tickAcc }]
    meteorTimer: 92,    // Dynamic Blue Tiberium Meteor Strike countdown
    meteorCount: 0,
    campaign: null,     // { id, number, code, title, briefing, objectives: [{ id, label, done }] }
    tutorial: null,     // { active: true, stepIndex: 0 } during Interactive Commander Bootcamp
    telemetry: {
      nextSample: 0,
      samples: [],      // [{ t, pCred, eCred, pArmy, eArmy, pKills, eKills }]
    },
    tiberiumFields: [], // [{ id, x, z, blue, crystals: [{ x, y, z, amount, maxAmount, scale, rot }] }]
    bridges: [],        // [{ id, x, z, length, width, yaw, hp, maxHp, destroyed, cells: [[gx,gz]], hutA, hutB }]
    garrisons: [],      // [{ id, x, y, z, radius, hp, maxHp, owner, squads: [], cd, urbanStyle, dead }]
    spikes: [],         // [{ id, x, y, z, radius, owner, payTimer }]
    foxholes: [],       // [{ id, team, x, y, z, radius, hp, maxHp, squad, cd, dead }]
    // Fog of war grid for local player: 0 = unexplored shroud, 1 = explored fog, 2 = live vision
    fog: new Uint8Array(GRID_RES * GRID_RES),
    // Local UI state synced cleanly
    selection: [],
    controlGroups: {},
    placingBuilding: null, // { type, producerId }
    commandMode: null,     // null | 'attackMove' | 'forceFire' | 'reverse' | 'repair' | 'sell' | 'powerDown' | 'superweapon' | 'power:<id>' | 'ability:<id>'
    controlScheme: 'modern', // 'modern' (Right-Click) | 'classic' (C&C Left-Click)
    alerts: [],
  };
}
