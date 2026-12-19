// ============================================================================
// TIBERIUM WATCH V2 — Complete Data-Driven C&C 3 Catalog (GDI & Nod)
// 4-Tier Tech Tree, Cranes, Silos, Airfields w/ Ammo Reload, Multi-Model
// Squads, Asymmetric Harvesters, Walker Husks, Upgrades, Support Powers & Maps
// ============================================================================
import { ARMOR, CRUSH, QUEUE_TAB } from './constants.js';

// ----------------------------------------------------------------------------
// BUILDINGS (Tier 1 -> Tier 4)
// modelKey maps to assets/models/manifest.json buildings key (with graceful procedural fallback)
// ----------------------------------------------------------------------------
export const BUILDINGS = {
  // === TIER 0 / CORE ===
  cyard: {
    id: 'cyard', tier: 0, tab: null, radius: 4.8, buildRadius: 34, hp: 5000, cost: 3500, time: 30,
    power: 15, storage: 2500, armor: ARMOR.BUILDING, packable: true, queueGrants: ['structures', 'defenses'],
    gdi: { name: 'Construction Yard', modelKey: 'gdi:cyard' },
    nod: { name: 'Construction Yard', modelKey: 'nod:cyard' },
  },
  outpost: {
    id: 'outpost', tier: 0, tab: null, radius: 3.0, buildRadius: 24, hp: 2000, cost: 1500, time: 15,
    power: 0, armor: ARMOR.BUILDING,
    gdi: { name: 'Surveyor Outpost', modelKey: 'gdi:outpost' },
    nod: { name: 'Emissary Outpost', modelKey: 'nod:outpost' },
  },

  // === TIER 1 STRUCTURES ===
  power: {
    id: 'power', tier: 1, tab: QUEUE_TAB.STRUCTURES, radius: 3.2, buildRadius: 12, hp: 1400, cost: 700, time: 7,
    power: 25, req: ['cyard'], armor: ARMOR.BUILDING,
    gdi: { name: 'Power Plant', modelKey: 'gdi:power', desc: '+25 Power. Can be upgraded with Turbines.' },
    nod: { name: 'Power Plant', modelKey: 'nod:power', desc: '+25 Power. Powers Nod base & laser grid.' },
  },
  refinery: {
    id: 'refinery', tier: 1, tab: QUEUE_TAB.STRUCTURES, radius: 4.6, buildRadius: 18, hp: 2600, cost: 2000, time: 16,
    power: -10, storage: 2000, req: ['power'], spawnsHarvester: true, armor: ARMOR.BUILDING,
    gdi: { name: 'Tiberium Refinery', modelKey: 'gdi:refinery', desc: 'Processes Tiberium. Includes 1 Armored Harvester.' },
    nod: { name: 'Tiberium Refinery', modelKey: 'nod:refinery', desc: 'Processes Tiberium. Includes 1 Stealth Harvester.' },
  },
  silo: {
    id: 'silo', tier: 1, tab: QUEUE_TAB.STRUCTURES, radius: 2.3, buildRadius: 0, hp: 900, cost: 300, time: 4,
    power: 0, storage: 3000, req: ['refinery'], armor: ARMOR.BUILDING,
    gdi: { name: 'Tiberium Silo', modelKey: 'gdi:silo', desc: '+$3,000 Tiberium credit storage.' },
    nod: { name: 'Tiberium Silo', modelKey: 'nod:silo', desc: '+$3,000 Tiberium credit storage.' },
  },
  crane: {
    id: 'crane', tier: 1, tab: QUEUE_TAB.STRUCTURES, radius: 3.4, buildRadius: 22, hp: 1800, cost: 1500, time: 14,
    power: -10, req: ['power'], limit: 2, queueGrants: ['structures', 'defenses'], armor: ARMOR.BUILDING,
    gdi: { name: 'Crane', modelKey: 'gdi:crane', desc: 'Adds a simultaneous Structure & Defense build queue.' },
    nod: { name: 'Crane', modelKey: 'nod:crane', desc: 'Adds a simultaneous Structure & Defense build queue.' },
  },
  barracks: {
    id: 'barracks', tier: 1, tab: QUEUE_TAB.STRUCTURES, radius: 3.4, buildRadius: 14, hp: 1600, cost: 500, time: 6,
    power: -5, req: ['power'], produces: QUEUE_TAB.INFANTRY, healsInfantry: true, armor: ARMOR.BUILDING,
    gdi: { name: 'Barracks', modelKey: 'gdi:barracks', desc: 'Trains & reinforces GDI Infantry squads.' },
    nod: { name: 'Hand of Nod', modelKey: 'nod:barracks', desc: 'Trains & reinforces Brotherhood Infantry squads.' },
  },
  factory: {
    id: 'factory', tier: 1, tab: QUEUE_TAB.STRUCTURES, radius: 4.8, buildRadius: 16, hp: 3000, cost: 2000, time: 15,
    power: -10, req: ['refinery'], produces: QUEUE_TAB.VEHICLES, repairDrones: 3, armor: ARMOR.BUILDING,
    gdi: { name: 'War Factory', modelKey: 'gdi:factory', desc: 'Builds vehicles & deploys Repair Drones.' },
    nod: { name: 'War Factory', modelKey: 'nod:factory', desc: 'Builds Nod armor & deploys Repair Drones.' },
  },

  // === TIER 2 STRUCTURES ===
  radar: {
    id: 'radar', tier: 2, tab: QUEUE_TAB.STRUCTURES, radius: 3.6, buildRadius: 16, hp: 2000, cost: 1500, time: 13,
    power: -12, req: ['refinery'], grantsRadar: true, detect: 24, armor: ARMOR.BUILDING,
    gdi: { name: 'Command Post', modelKey: 'gdi:tech', desc: 'Activates Tactical Radar & Tier 2 units/powers.' },
    nod: { name: 'Operations Center', modelKey: 'nod:tech', desc: 'Activates Tactical Radar & Tier 2 units/powers.' },
  },
  airfield: {
    id: 'airfield', tier: 2, tab: QUEUE_TAB.STRUCTURES, radius: 4.8, buildRadius: 14, hp: 2200, cost: 1500, time: 14,
    power: -10, req: ['radar'], produces: QUEUE_TAB.AIRCRAFT, airPads: 4, armor: ARMOR.BUILDING,
    gdi: { name: 'Airfield', modelKey: 'gdi:airfield', desc: '4-pad VTOL Airfield. Builds & reloads Orcas and Firehawks.' },
    nod: { name: 'Air Tower', modelKey: 'nod:airfield', desc: '4-pad Air Tower. Builds & reloads Venoms and Vertigos.' },
  },
  armory: {
    id: 'armory', tier: 2, tab: QUEUE_TAB.STRUCTURES, radius: 3.4, buildRadius: 12, hp: 1900, cost: 1200, time: 11,
    power: -8, req: ['radar', 'barracks'], healsInfantry: true, armor: ARMOR.BUILDING,
    gdi: { name: 'Armory', modelKey: 'gdi:armory', desc: 'Unlocks Grenadiers, Snipers, Composite Armor & Zone upgrades.' },
    nod: { name: 'Secret Shrine', modelKey: 'nod:armory', desc: 'Unlocks Black Hand, Shadow Teams & Purifying Flame.' },
  },

  // === TIER 3 STRUCTURES ===
  techcenter: {
    id: 'techcenter', tier: 3, tab: QUEUE_TAB.STRUCTURES, radius: 4.4, buildRadius: 16, hp: 2800, cost: 3000, time: 20,
    power: -18, req: ['radar', 'factory'], armor: ARMOR.BUILDING,
    gdi: { name: 'Tech Center', modelKey: 'gdi:techcenter', desc: 'Tier 3 Tech: Mammoth Tanks, Juggernauts, Zone Troopers, Railguns.' },
    nod: { name: 'Tech Lab', modelKey: 'nod:techcenter', desc: 'Tier 3 Tech: Avatars, Stealth Tanks, Vertigos, Laser Capacitors.' },
  },

  // === TIER 4 SUPERWEAPONS ===
  superweapon: {
    id: 'superweapon', tier: 4, tab: QUEUE_TAB.DEFENSES, radius: 5.0, buildRadius: 14, hp: 4000, cost: 5000, time: 30,
    power: -25, req: ['techcenter'], limit: 1, armor: ARMOR.BUILDING,
    gdi: { name: 'Ion Cannon Control', modelKey: 'gdi:super', desc: 'Orbital Ion Cannon superweapon. Devastating precision strike.' },
    nod: { name: 'Temple of Nod', modelKey: 'nod:super', desc: 'Tiberium Nuclear Missile silo. Cataclysmic blast & fallout.' },
  },

  // === BASE DEFENSES ===
  def_antiinf: {
    id: 'def_antiinf', tier: 1, tab: QUEUE_TAB.DEFENSES, radius: 2.0, buildRadius: 0, hp: 1100, cost: 600, time: 6,
    power: -5, req: ['barracks'], detect: 20, armor: ARMOR.DEFENSE,
    gdi: { name: 'Watchtower', modelKey: 'gdi:turret1', wpn: 'gun', dmg: 26, rate: 0.35, range: 22, vsAir: false, needsPower: false, desc: 'Anti-infantry gatling tower. Detects stealth.' },
    nod: { name: 'Shredder Turret', modelKey: 'nod:turret1', wpn: 'gun', dmg: 24, rate: 0.30, range: 22, vsAir: false, needsPower: false, desc: 'Rapid anti-infantry shredder. Detects stealth.' },
  },
  def_antiveh: {
    id: 'def_antiveh', tier: 2, tab: QUEUE_TAB.DEFENSES, radius: 2.2, buildRadius: 0, hp: 1500, cost: 1200, time: 9,
    power: -8, req: ['factory'], armor: ARMOR.DEFENSE,
    gdi: { name: 'Guardian Cannon', modelKey: 'gdi:turret2', wpn: 'cannon', dmg: 115, rate: 1.65, range: 26, vsAir: false, needsPower: true, railUpgrade: true, desc: 'Anti-armor cannon. Upgradeable to Railguns.' },
    nod: { name: 'Laser Turret', modelKey: 'nod:turret2', wpn: 'laser', dmg: 95, rate: 1.25, range: 26, vsAir: false, needsPower: true, desc: 'High-precision anti-armor laser defense.' },
  },
  def_aa: {
    id: 'def_aa', tier: 2, tab: QUEUE_TAB.DEFENSES, radius: 2.1, buildRadius: 0, hp: 1100, cost: 800, time: 7,
    power: -6, req: ['radar'], armor: ARMOR.DEFENSE,
    gdi: { name: 'AA Battery', modelKey: 'gdi:aa', wpn: 'aa', dmg: 75, rate: 0.85, range: 30, vsAir: true, airOnly: true, needsPower: true, desc: 'Dedicated anti-aircraft flak battery.' },
    nod: { name: 'SAM Turret', modelKey: 'nod:aa', wpn: 'aa', dmg: 85, rate: 1.05, range: 32, vsAir: true, airOnly: true, needsPower: true, desc: 'Surface-to-air missile defense battery.' },
  },
  def_heavy: {
    id: 'def_heavy', tier: 3, tab: QUEUE_TAB.DEFENSES, radius: 2.6, buildRadius: 0, hp: 2200, cost: 2000, time: 14,
    power: -15, req: ['techcenter'], armor: ARMOR.DEFENSE,
    gdi: { name: 'Sonic Emitter', modelKey: 'gdi:obelisk', wpn: 'sonic', dmg: 260, rate: 2.4, range: 29, splash: 4.5, vsAir: false, needsPower: true, desc: 'Piercing sonic shockwave defense. Shreds armor columns.' },
    nod: { name: 'Obelisk of Light', modelKey: 'nod:obelisk', wpn: 'obelisk', dmg: 340, rate: 2.8, range: 31, splash: 2.0, vsAir: false, needsPower: true, chargeTime: 0.9, desc: 'Iconic Brotherhood thermal laser tower. Vaporizes heavy armor.' },
  },
};

export const BUILDING_LIST = Object.keys(BUILDINGS);

// ----------------------------------------------------------------------------
// UNITS (GDI & Nod — Multi-Model Squads, Vehicles, Airfield Aircraft, Epics)
// ----------------------------------------------------------------------------
export const UNITS = {
  // ======================= GDI INFANTRY =======================
  gdi_rifle: {
    id: 'gdi_rifle', faction: 'gdi', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['barracks'], tier: 1,
    name: 'Rifleman Squad', modelKey: 'gdi_rifle', cost: 300, time: 4,
    squadSize: 6, memberHp: 55, spd: 5.8, rad: 0.9, range: 17, dmg: 9, rate: 0.55,
    wpn: 'gun', armor: ARMOR.INF, crushedBy: CRUSH.INFANTRY,
    abilities: ['foxhole'], desc: '6-man anti-infantry squad. Can Dig In to build a Foxhole bunker.',
  },
  gdi_missile: {
    id: 'gdi_missile', faction: 'gdi', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['barracks'], tier: 1,
    name: 'Missile Squad', modelKey: 'gdi_missile', cost: 400, time: 5,
    squadSize: 2, memberHp: 110, spd: 5.2, rad: 0.85, range: 22, dmg: 44, rate: 1.85,
    wpn: 'rocket', armor: ARMOR.INF, crushedBy: CRUSH.INFANTRY, vsAir: true,
    desc: 'Anti-vehicle & anti-air rocket infantry. Deadly inside APCs or garrisons.',
  },
  gdi_eng: {
    id: 'gdi_eng', faction: 'gdi', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['barracks'], tier: 1,
    name: 'Engineer', modelKey: 'gdi_eng', cost: 500, time: 5,
    squadSize: 1, memberHp: 120, spd: 5.0, rad: 0.65, range: 0, dmg: 0, rate: 1,
    wpn: null, armor: ARMOR.INF, crushedBy: CRUSH.INFANTRY, engineer: true,
    desc: 'Captures enemy buildings & Tiberium Spikes, revives Walker Husks, repairs bridges & friendly structures.',
  },
  gdi_grenadier: {
    id: 'gdi_grenadier', faction: 'gdi', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['armory'], tier: 2,
    name: 'Grenadier Squad', modelKey: 'gdi_rifle', cost: 800, time: 7,
    squadSize: 4, memberHp: 115, spd: 5.3, rad: 0.9, range: 18, dmg: 32, rate: 1.45, splash: 3.2,
    wpn: 'grenade', armor: ARMOR.INF, crushedBy: CRUSH.INFANTRY, clearsGarrison: true,
    desc: 'Heavy assault squad. EMP & HE grenades clear garrisoned buildings.',
  },
  gdi_sniper: {
    id: 'gdi_sniper', faction: 'gdi', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['armory'], tier: 2,
    name: 'Sniper Team', modelKey: 'gdi_commando', cost: 1000, time: 8,
    squadSize: 2, memberHp: 85, spd: 5.4, rad: 0.8, range: 31, dmg: 75, rate: 2.1,
    wpn: 'sniper', armor: ARMOR.INF, crushedBy: CRUSH.INFANTRY, stealth: true, spotter: true,
    desc: 'Stealthed long-range anti-infantry snipers. Spots targets for Juggernaut bombardment!',
  },
  gdi_zone: {
    id: 'gdi_zone', faction: 'gdi', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['techcenter'], tier: 3,
    name: 'Zone Troopers', modelKey: 'gdi_zone', cost: 1300, time: 10,
    squadSize: 4, memberHp: 210, spd: 5.5, rad: 1.0, range: 21, dmg: 52, rate: 1.35,
    wpn: 'railgun', armor: ARMOR.HEAVY_INF, crushedBy: CRUSH.HEAVY_INF, tibImmune: true,
    abilities: ['jumpjet'], desc: 'Powered railgun exo-squad. Tiberium-immune with Jumpjets.',
  },
  gdi_commando: {
    id: 'gdi_commando', faction: 'gdi', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['techcenter'], tier: 3,
    name: 'GDI Commando', modelKey: 'gdi_commando', cost: 2000, time: 14, limit: 1, hero: true,
    squadSize: 1, memberHp: 620, spd: 6.8, rad: 0.8, range: 20, dmg: 120, rate: 0.55,
    wpn: 'railgun', armor: ARMOR.HEAVY_INF, crushedBy: CRUSH.HEAVY_INF, tibImmune: true, c4: true,
    abilities: ['jumpjet'], desc: 'Elite hero. Instant C4 vs buildings & walkers, railgun melts infantry, Jumpjets.',
  },

  // ======================= GDI VEHICLES =======================
  gdi_harv: {
    id: 'gdi_harv', faction: 'gdi', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['refinery'], tier: 1,
    name: 'GDI Harvester', modelKey: 'gdi_harv', cost: 1400, time: 11,
    hp: 1850, spd: 5.4, rad: 1.7, range: 15, dmg: 18, rate: 0.5, wpn: 'gun', turret: true,
    armor: ARMOR.HEAVY, crushLevel: CRUSH.INFANTRY, crushedBy: CRUSH.HEAVY_VEH,
    harvester: true, cap: 1400, desc: 'Heavily armored Tiberium Harvester with self-defense machine gun.',
  },
  gdi_pitbull: {
    id: 'gdi_pitbull', faction: 'gdi', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['factory'], tier: 1,
    name: 'Pitbull', modelKey: 'gdi_pitbull', cost: 700, time: 6,
    hp: 680, spd: 11.2, rad: 1.3, range: 21, dmg: 44, rate: 1.35, wpn: 'rocket', turret: true,
    armor: ARMOR.LIGHT, crushLevel: CRUSH.NONE, crushedBy: CRUSH.LIGHT_VEH, vsAir: true, detect: 22,
    desc: 'Fast stealth-detecting recon buggy with AA/AT rockets. Upgradeable with Mortars.',
  },
  gdi_apc: {
    id: 'gdi_apc', faction: 'gdi', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['factory'], tier: 1,
    name: 'Guardian APC', modelKey: 'gdi_pitbull', cost: 700, time: 6,
    hp: 1050, spd: 8.6, rad: 1.45, range: 19, dmg: 26, rate: 0.42, wpn: 'gun', turret: true,
    armor: ARMOR.LIGHT, crushLevel: CRUSH.INFANTRY, crushedBy: CRUSH.LIGHT_VEH, vsAir: true,
    transportCap: 1, firingPorts: true, abilities: ['evacuate'],
    desc: 'Armored transport with firing ports — garrisoned infantry fire safely from inside!',
  },
  gdi_predator: {
    id: 'gdi_predator', faction: 'gdi', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['factory'], tier: 1,
    name: 'Predator Tank', modelKey: 'gdi_predator', cost: 1100, time: 9,
    hp: 1450, spd: 6.4, rad: 1.75, range: 22, dmg: 110, rate: 1.75, wpn: 'cannon', turret: true,
    armor: ARMOR.HEAVY, crushLevel: CRUSH.INFANTRY, crushedBy: CRUSH.HEAVY_VEH, railUpgrade: true,
    desc: 'GDI main battle tank. Strong frontal armor; upgradeable to Railguns.',
  },
  gdi_surveyor: {
    id: 'gdi_surveyor', faction: 'gdi', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['factory'], tier: 1,
    name: 'Surveyor', modelKey: 'gdi_surveyor', cost: 1500, time: 11,
    hp: 1100, spd: 6.0, rad: 1.6, range: 0, dmg: 0, rate: 1, wpn: null,
    armor: ARMOR.LIGHT, crushLevel: CRUSH.NONE, crushedBy: CRUSH.LIGHT_VEH,
    deployTo: 'outpost', abilities: ['deploy'], desc: 'Mobile expansion vehicle. Unpacks into a build-radius Outpost.',
  },
  gdi_jugg: {
    id: 'gdi_jugg', faction: 'gdi', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['techcenter'], tier: 3,
    name: 'Juggernaut', modelKey: 'gdi_jugg', cost: 2200, time: 16,
    hp: 2100, spd: 4.8, rad: 2.0, range: 44, minRange: 10, dmg: 115, rate: 3.1, splash: 5.5,
    wpn: 'artillery', turret: true, armor: ARMOR.HEAVY, crushLevel: CRUSH.LIGHT_VEH, crushedBy: CRUSH.HEAVY_VEH,
    leavesHusk: true, artillery: true, desc: 'Triple-barrel artillery walker. Links to Sniper Teams for global range. Leaves capturable Husk.',
  },
  gdi_mammoth: {
    id: 'gdi_mammoth', faction: 'gdi', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['techcenter'], tier: 3,
    name: 'Mammoth Tank', modelKey: 'gdi_mammoth', cost: 2500, time: 18,
    hp: 3600, spd: 4.4, rad: 2.35, range: 24, dmg: 185, rate: 1.9, splash: 2.6,
    wpn: 'cannon', turret: true, armor: ARMOR.HEAVY, crushLevel: CRUSH.LIGHT_VEH, crushedBy: CRUSH.HEAVY_VEH,
    vsAir: true, railUpgrade: true, dualCannon: true, desc: 'Iconic heavy assault tank. Twin cannons + AA missiles + crushes light vehicles.',
  },
  gdi_marv: {
    id: 'gdi_marv', faction: 'gdi', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['techcenter', 'superweapon'], tier: 4,
    name: 'GDI MARV', modelKey: 'gdi_marv', cost: 5000, time: 30, limit: 1, epic: true,
    hp: 9500, spd: 3.6, rad: 3.2, range: 28, dmg: 320, rate: 2.1, splash: 5.0,
    wpn: 'epic', turret: true, armor: ARMOR.HEAVY, crushLevel: CRUSH.HEAVY_VEH, crushedBy: CRUSH.UNCRUSHABLE,
    vsAir: true, marvHarvest: true, desc: 'Epic Reclamation Vehicle. Triple sonic cannons, crushes tanks, harvests Tiberium on drive-over!',
  },
  gdi_mcv: {
    id: 'gdi_mcv', faction: 'gdi', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['factory'], tier: 2,
    name: 'GDI MCV', modelKey: 'gdi_mcv', cost: 3500, time: 24,
    hp: 4500, spd: 4.2, rad: 2.4, range: 0, dmg: 0, rate: 1, wpn: null,
    armor: ARMOR.HEAVY, crushLevel: CRUSH.LIGHT_VEH, crushedBy: CRUSH.UNCRUSHABLE,
    deployTo: 'cyard', abilities: ['deploy'], desc: 'Mobile Construction Vehicle. Deploys into a full Construction Yard.',
  },

  // ======================= GDI AIRCRAFT (Airfield + Ammo Reload!) =======================
  gdi_orca: {
    id: 'gdi_orca', faction: 'gdi', tab: QUEUE_TAB.AIRCRAFT, prod: 'airfield', req: ['airfield'], tier: 2,
    name: 'Orca Gunship', modelKey: 'gdi_orca', cost: 1100, time: 9,
    hp: 760, spd: 13.5, rad: 1.5, range: 21, dmg: 95, rate: 0.65, wpn: 'rocket',
    armor: ARMOR.AIR, air: true, vsAir: false, maxAmmo: 4, reloadTime: 5.5,
    abilities: ['rtb'], desc: 'VTOL tank-buster. Fires 4 high-damage rockets, then returns to Airfield to reload.',
  },
  gdi_firehawk: {
    id: 'gdi_firehawk', faction: 'gdi', tab: QUEUE_TAB.AIRCRAFT, prod: 'airfield', req: ['airfield', 'techcenter'], tier: 3,
    name: 'Firehawk', modelKey: 'gdi_orca', cost: 1500, time: 12,
    hp: 950, spd: 17.5, rad: 1.6, range: 24, dmg: 220, rate: 0.45, splash: 4.2, wpn: 'bomb',
    armor: ARMOR.AIR, air: true, vsAir: true, maxAmmo: 2, reloadTime: 6.5,
    abilities: ['rtb', 'strato'], desc: 'Supersonic strike fighter-bomber. Devastates buildings & bridges; returns to Airfield to rearm.',
  },

  // ======================= NOD INFANTRY =======================
  nod_militant: {
    id: 'nod_militant', faction: 'nod', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['barracks'], tier: 1,
    name: 'Militant Squad', modelKey: 'nod_militant', cost: 200, time: 3.5,
    squadSize: 9, memberHp: 38, spd: 6.2, rad: 1.0, range: 16, dmg: 7, rate: 0.5,
    wpn: 'gun', armor: ARMOR.INF, crushedBy: CRUSH.INFANTRY,
    desc: '9-man Brotherhood swarm infantry. Cheap and effective in numbers.',
  },
  nod_rocket: {
    id: 'nod_rocket', faction: 'nod', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['barracks'], tier: 1,
    name: 'Militant Rocket', modelKey: 'nod_rocket', cost: 400, time: 4.8,
    squadSize: 2, memberHp: 100, spd: 5.5, rad: 0.85, range: 22, dmg: 43, rate: 1.75,
    wpn: 'rocket', armor: ARMOR.INF, crushedBy: CRUSH.INFANTRY, vsAir: true, tibMissUpgrade: true,
    desc: 'Anti-vehicle & anti-air missile squad. Upgradeable with Tiberium Core Missiles.',
  },
  nod_eng: {
    id: 'nod_eng', faction: 'nod', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['barracks'], tier: 1,
    name: 'Saboteur', modelKey: 'nod_eng', cost: 500, time: 5,
    squadSize: 1, memberHp: 120, spd: 5.3, rad: 0.65, range: 0, dmg: 0, rate: 1,
    wpn: null, armor: ARMOR.INF, crushedBy: CRUSH.INFANTRY, engineer: true,
    desc: 'Captures enemy structures & Spikes, revives Walker Husks, repairs bridges & friendly bases.',
  },
  nod_blackhand: {
    id: 'nod_blackhand', faction: 'nod', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['armory'], tier: 2,
    name: 'Black Hand', modelKey: 'nod_blackhand', cost: 900, time: 7.5,
    squadSize: 6, memberHp: 135, spd: 5.4, rad: 1.0, range: 14, dmg: 26, rate: 0.55, splash: 2.8,
    wpn: 'flame', armor: ARMOR.HEAVY_INF, crushedBy: CRUSH.HEAVY_INF, clearsGarrison: true, tibImmune: true,
    desc: 'Fanatical heavy flamethrower troops. Incinerates infantry & instantly clears garrisons.',
  },
  nod_shadow: {
    id: 'nod_shadow', faction: 'nod', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['armory'], tier: 2,
    name: 'Shadow Team', modelKey: 'nod_commando', cost: 800, time: 7,
    squadSize: 4, memberHp: 90, spd: 7.0, rad: 0.9, range: 17, dmg: 22, rate: 0.55,
    wpn: 'gun', armor: ARMOR.INF, crushedBy: CRUSH.INFANTRY, stealth: true, c4: true,
    abilities: ['jumpjet'], desc: 'Stealthed glider strike squad. Leaps cliffs & plants C4 on enemy buildings!',
  },
  nod_commando: {
    id: 'nod_commando', faction: 'nod', tab: QUEUE_TAB.INFANTRY, prod: 'barracks', req: ['techcenter'], tier: 3,
    name: 'Nod Commando', modelKey: 'nod_commando', cost: 2000, time: 14, limit: 1, hero: true,
    squadSize: 1, memberHp: 560, spd: 7.6, rad: 0.8, range: 20, dmg: 125, rate: 0.45,
    wpn: 'laser', armor: ARMOR.HEAVY_INF, crushedBy: CRUSH.HEAVY_INF, stealth: true, tibImmune: true, c4: true,
    desc: 'Stealthed Brotherhood assassin. Rapid laser carbine + instant C4 vs structures & walkers.',
  },

  // ======================= NOD VEHICLES =======================
  nod_harv: {
    id: 'nod_harv', faction: 'nod', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['refinery'], tier: 1,
    name: 'Nod Harvester', modelKey: 'nod_harv', cost: 1400, time: 11,
    hp: 1550, spd: 5.9, rad: 1.7, range: 0, dmg: 0, rate: 1, wpn: null,
    armor: ARMOR.HEAVY, crushLevel: CRUSH.INFANTRY, crushedBy: CRUSH.HEAVY_VEH,
    harvester: true, cap: 1400, harvestStealth: true, desc: 'Cloaks while harvesting Tiberium! Visible only when unloading or detected.',
  },
  nod_bike: {
    id: 'nod_bike', faction: 'nod', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['factory'], tier: 1,
    name: 'Attack Bike', modelKey: 'nod_bike', cost: 600, time: 5.5,
    hp: 520, spd: 13.0, rad: 1.15, range: 21, dmg: 52, rate: 1.45, wpn: 'rocket',
    armor: ARMOR.LIGHT, crushLevel: CRUSH.NONE, crushedBy: CRUSH.LIGHT_VEH, vsAir: true, detect: 24, tibMissUpgrade: true,
    desc: 'Blistering fast stealth-detecting raider. Excels at flanking & harvester hunts.',
  },
  nod_scorpion: {
    id: 'nod_scorpion', faction: 'nod', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['factory'], tier: 1,
    name: 'Scorpion Tank', modelKey: 'nod_scorpion', cost: 800, time: 7,
    hp: 1120, spd: 7.8, rad: 1.6, range: 21, dmg: 92, rate: 1.55, wpn: 'cannon', turret: true,
    armor: ARMOR.HEAVY, crushLevel: CRUSH.INFANTRY, crushedBy: CRUSH.HEAVY_VEH, laserUpgrade: true, dozerUpgrade: true,
    desc: 'Agile light-main battle tank. Upgradeable with Dozer Blades & Laser Capacitors.',
  },
  nod_flame: {
    id: 'nod_flame', faction: 'nod', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['radar', 'factory'], tier: 2,
    name: 'Flame Tank', modelKey: 'nod_flame', cost: 1200, time: 10,
    hp: 1650, spd: 6.2, rad: 1.85, range: 15, dmg: 72, rate: 0.5, splash: 3.6, wpn: 'flame', turret: true,
    armor: ARMOR.HEAVY, crushLevel: CRUSH.INFANTRY, crushedBy: CRUSH.HEAVY_VEH, clearsGarrison: true,
    desc: 'Heavy siege incinerator. Melts structures, infantry & garrisons in seconds.',
  },
  nod_stealth: {
    id: 'nod_stealth', faction: 'nod', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['techcenter'], tier: 3,
    name: 'Stealth Tank', modelKey: 'nod_stealth', cost: 1500, time: 11,
    hp: 860, spd: 11.4, rad: 1.5, range: 24, dmg: 115, rate: 1.75, wpn: 'rocket',
    armor: ARMOR.LIGHT, crushLevel: CRUSH.NONE, crushedBy: CRUSH.LIGHT_VEH, stealth: true, vsAir: true, tibMissUpgrade: true,
    desc: 'Cloaked ambush tank. Fires deadly AA/AT missile salvos, then vanishes back into stealth.',
  },
  nod_emissary: {
    id: 'nod_emissary', faction: 'nod', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['factory'], tier: 1,
    name: 'Emissary', modelKey: 'nod_emissary', cost: 1500, time: 11,
    hp: 1050, spd: 6.4, rad: 1.6, range: 0, dmg: 0, rate: 1, wpn: null,
    armor: ARMOR.LIGHT, crushLevel: CRUSH.NONE, crushedBy: CRUSH.LIGHT_VEH,
    deployTo: 'outpost', abilities: ['deploy'], desc: 'Brotherhood expansion rig. Unpacks into a build-radius Outpost.',
  },
  nod_avatar: {
    id: 'nod_avatar', faction: 'nod', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['techcenter'], tier: 3,
    name: 'Avatar Warmech', modelKey: 'nod_avatar', cost: 2200, time: 16,
    hp: 3100, spd: 5.4, rad: 2.15, range: 25, dmg: 220, rate: 1.85, wpn: 'laser', turret: true,
    armor: ARMOR.HEAVY, crushLevel: CRUSH.LIGHT_VEH, crushedBy: CRUSH.HEAVY_VEH,
    leavesHusk: true, canCommandeer: true, abilities: ['commandeer'],
    desc: 'Towering Nod warmech. Use COMMANDEER to strip your own Flame Tank, Stealth Tank, or Bike for permanent upgrades! Leaves capturable Husk.',
  },
  nod_redeemer: {
    id: 'nod_redeemer', faction: 'nod', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['techcenter', 'superweapon'], tier: 4,
    name: 'Nod Redeemer', modelKey: 'nod_redeemer', cost: 5000, time: 30, limit: 1, epic: true,
    hp: 9200, spd: 4.2, rad: 3.1, range: 28, dmg: 340, rate: 2.0, splash: 4.8,
    wpn: 'epic', turret: true, armor: ARMOR.HEAVY, crushLevel: CRUSH.HEAVY_VEH, crushedBy: CRUSH.UNCRUSHABLE,
    vsAir: true, abilities: ['rage'], desc: 'Epic quad-legged warmech. Tri-Obelisk laser + Rage Generator causes enemy armies to attack each other!',
  },
  nod_mcv: {
    id: 'nod_mcv', faction: 'nod', tab: QUEUE_TAB.VEHICLES, prod: 'factory', req: ['factory'], tier: 2,
    name: 'Nod MCV', modelKey: 'nod_mcv', cost: 3500, time: 24,
    hp: 4300, spd: 4.5, rad: 2.4, range: 0, dmg: 0, rate: 1, wpn: null,
    armor: ARMOR.HEAVY, crushLevel: CRUSH.LIGHT_VEH, crushedBy: CRUSH.UNCRUSHABLE,
    deployTo: 'cyard', abilities: ['deploy'], desc: 'Mobile Construction Vehicle. Deploys into a Nod Construction Yard.',
  },

  // ======================= NOD AIRCRAFT (Air Tower + Ammo Reload!) =======================
  nod_venom: {
    id: 'nod_venom', faction: 'nod', tab: QUEUE_TAB.AIRCRAFT, prod: 'airfield', req: ['airfield'], tier: 2,
    name: 'Venom Patrol Craft', modelKey: 'nod_venom', cost: 900, time: 7.5,
    hp: 640, spd: 14.5, rad: 1.4, range: 21, dmg: 34, rate: 0.55, wpn: 'gun',
    armor: ARMOR.AIR, air: true, vsAir: true, detect: 24, laserUpgrade: true,
    desc: 'Agile hover gunship & stealth detector. Unlimited ammo; upgradeable with Laser Capacitors.',
  },
  nod_vertigo: {
    id: 'nod_vertigo', faction: 'nod', tab: QUEUE_TAB.AIRCRAFT, prod: 'airfield', req: ['airfield', 'techcenter'], tier: 3,
    name: 'Vertigo Bomber', modelKey: 'nod_venom', cost: 1800, time: 13,
    hp: 1000, spd: 16.5, rad: 1.7, range: 20, dmg: 460, rate: 0.8, splash: 5.5, wpn: 'bomb',
    armor: ARMOR.AIR, air: true, vsAir: false, stealth: true, maxAmmo: 1, reloadTime: 7.5,
    abilities: ['rtb'], desc: 'Stealthed strategic bomber. Drops one devastating warhead, then stealth-flies back to Air Tower.',
  },
};

// ----------------------------------------------------------------------------
// TECH UPGRADES (Researched inside Armory / Tech Center / Radar!)
// ----------------------------------------------------------------------------
export const UPGRADES = {
  gdi_armor:   { id: 'gdi_armor',   faction: 'gdi', name: 'Composite Armor',     req: ['armory'],     cost: 1500, time: 14, desc: 'Riflemen, Missile, Grenadiers & Zone Troopers: +30% HP.' },
  gdi_mortar:  { id: 'gdi_mortar',  faction: 'gdi', name: 'Pitbull Mortar',      req: ['radar'],      cost: 1000, time: 10, desc: 'Pitbulls gain +40% splash damage vs infantry & structures.' },
  gdi_railgun: { id: 'gdi_railgun', faction: 'gdi', name: 'Railguns',            req: ['techcenter'], cost: 3000, time: 22, desc: 'Predators, Mammoths & Guardian Cannons fire piercing Railgun beams (+38% dmg).' },
  nod_dozer:   { id: 'nod_dozer',   faction: 'nod', name: 'Dozer Blades',        req: ['factory'],    cost: 1200, time: 12, desc: 'Scorpion Tanks gain +25% HP & crush heavy infantry.' },
  nod_tibmiss: { id: 'nod_tibmiss', faction: 'nod', name: 'Tiberium Core Missiles', req: ['techcenter'], cost: 2000, time: 18, desc: 'Rocket Squads, Attack Bikes & Stealth Tanks deal +30% damage + splash.' },
  nod_laser:   { id: 'nod_laser',   faction: 'nod', name: 'Laser Capacitors',    req: ['techcenter'], cost: 2500, time: 20, desc: 'Scorpions & Venoms fire high-energy Laser beams (+35% dmg).' },
};

// ----------------------------------------------------------------------------
// COMMANDER SUPPORT POWERS (Left-side C&C 3 tactical bar!)
// ----------------------------------------------------------------------------
export const POWERS = {
  gdi_scan:     { id: 'gdi_scan',     faction: 'gdi', name: 'Radar Scan',          short: 'SCAN',     req: ['radar'],      cost: 300,  cd: 35, radius: 26, color: '#4cc3ff', desc: 'Reveals shroud & stealth in target area for 15s.' },
  gdi_orca:     { id: 'gdi_orca',     faction: 'gdi', name: 'Orca Airstrike',      short: 'AIRSTRIKE',req: ['airfield'],   cost: 1200, cd: 60, radius: 12, color: '#f2b830', desc: 'Calls an off-map Orca missile barrage on target coordinates.' },
  gdi_droppods: { id: 'gdi_droppods', faction: 'gdi', name: 'Zone Drop Pods',      short: 'DROP PODS',req: ['techcenter'], cost: 2200, cd: 75, radius: 10, color: '#ffd858', desc: 'Drops 3 veteran Zone Trooper squads from orbit anywhere on the map.' },
  nod_cloak:    { id: 'nod_cloak',    faction: 'nod', name: 'Cloaking Field',      short: 'CLOAK',    req: ['radar'],      cost: 600,  cd: 45, radius: 16, color: '#ff4252', desc: 'Cloaks friendly vehicles in target zone for 18s (destroys unshielded infantry!).' },
  nod_catalyst: { id: 'nod_catalyst', faction: 'nod', name: 'Catalyst Missile',    short: 'CATALYST', req: ['techcenter'], cost: 1800, cd: 65, radius: 16, color: '#44ff78', desc: 'Triggers a violent chain detonation across Tiberium fields, Refineries & Harvesters.' },
  nod_vapor:    { id: 'nod_vapor',    faction: 'nod', name: 'Tiberium Vapor Bomb', short: 'VAPOR BOMB',req: ['airfield', 'techcenter'], cost: 2000, cd: 75, radius: 14, color: '#ff6038', desc: 'Stealth bomber drops a massive thermobaric Tiberium warhead.' },
};

// ----------------------------------------------------------------------------
// FULL-SCALE 180x180 BATTLEFIELD MAPS (Authentic C&C 3 Theaters!)
// ----------------------------------------------------------------------------
export const MAPS = [
  {
    id: 'dustbowl',
    name: 'Tournament Dustbowl',
    zoneType: 'yellow',
    subtitle: 'Yellow Zone · Golden-Hour Desert Oasis & Highway Crossing',
    baseTex: 'desert',
    cliffTex: 'rock',
    sunColor: 0xffe4ad,
    sunIntensity: 3.45,
    sunPos: [122, 62, 56],
    hemiSky: 0x9ac6ee,
    hemiGround: 0xa2794c,
    fogColor: 0xc8a372,
    skyTop: 0x2c649e,
    skyHorizon: 0xdfba84,
    waterColor: 0x1e8c98,
    // SW vs NE main bases + 2 natural expansions + central Blue Tiberium basin + 3 bridges!
    starts: [
      { x: -64, z: 62, yaw: -Math.PI * 0.75 },
      { x: 64, z: -62, yaw: Math.PI * 0.25 },
    ],
  },
  {
    id: 'smalltown',
    name: 'Small Town USA',
    zoneType: 'blue',
    subtitle: 'Blue Zone · Crisp Coastal Morning & Urban River Crossing',
    baseTex: 'grass',
    cliffTex: 'rock',
    sunColor: 0xfff3db,
    sunIntensity: 3.18,
    sunPos: [92, 96, 82],
    hemiSky: 0x9cd0ff,
    hemiGround: 0x3b5234,
    fogColor: 0x1c2f3f,
    skyTop: 0x143e72,
    skyHorizon: 0x8db9dc,
    waterColor: 0x186c94,
    starts: [
      { x: -64, z: 60, yaw: -Math.PI * 0.75 },
      { x: 64, z: -60, yaw: Math.PI * 0.25 },
    ],
  },
  {
    id: 'redzone',
    name: 'Redzone Rampage',
    zoneType: 'red',
    subtitle: 'Red Zone · Emerald Ion Twilight & Glowing Basalt Craters',
    baseTex: 'rock',
    cliffTex: 'rock',
    sunColor: 0xcfffe4,
    sunIntensity: 3.32,
    sunPos: [84, 76, -80],
    hemiSky: 0x5ca68f,
    hemiGround: 0x264438,
    fogColor: 0x11231b,
    skyTop: 0x091a16,
    skyHorizon: 0x2f6e55,
    waterColor: 0x166e4a,
    starts: [
      { x: -64, z: 64, yaw: -Math.PI * 0.75 },
      { x: 64, z: -64, yaw: Math.PI * 0.25 },
    ],
  },
];

// ----------------------------------------------------------------------------
// COMMANDER DOCTRINE PERKS (Unlocked with Command XP earned in battle!)
// ----------------------------------------------------------------------------
export const DOCTRINES = {
  // GDI Commander Doctrines (6 perks across 3 tiers)
  gdi_overcharge: {
    id: 'gdi_overcharge',
    faction: 'gdi',
    tier: 1,
    name: 'Overcharge Grid',
    short: 'OVERCHARGE',
    icon: '⚡',
    desc: '+30% base Power output & +20% structure/unit production speed.',
    mods: { powerMult: 1.30, prodMult: 1.20 },
  },
  gdi_tib_refining: {
    id: 'gdi_tib_refining',
    faction: 'gdi',
    tier: 1,
    name: 'Tiberium Surge',
    short: 'TIB SURGE',
    icon: '💎',
    desc: '+30% Harvester refining yield & instant +$1,200 tactical grant.',
    instantCredits: 1200,
    mods: { harvestMult: 1.30 },
  },
  gdi_composite_hull: {
    id: 'gdi_composite_hull',
    faction: 'gdi',
    tier: 2,
    name: 'Composite Plating',
    short: 'PLATING',
    icon: '🛡',
    desc: '+22% armor durability on all GDI vehicles & walkers + heals army 25%.',
    instantHeal: 0.25,
    mods: { vehArmorMult: 1.22 },
  },
  gdi_vet_drop: {
    id: 'gdi_vet_drop',
    faction: 'gdi',
    tier: 2,
    name: 'Steel Talons Drop',
    short: 'TALON DROP',
    icon: '🚁',
    desc: 'Immediately deploys 2 Veteran Predator Tanks & 2 Zone Trooper squads at HQ.',
    instantUnits: ['gdi_predator', 'gdi_predator', 'gdi_zone', 'gdi_zone'],
    instantVet: 1,
  },
  gdi_rail_overclock: {
    id: 'gdi_rail_overclock',
    faction: 'gdi',
    tier: 3,
    name: 'Hyper-Velocity Rounds',
    short: 'OVERCLOCK',
    icon: '🔥',
    desc: '+22% weapon damage across all GDI units & base defenses.',
    mods: { dmgMult: 1.22 },
  },
  gdi_orbital_accel: {
    id: 'gdi_orbital_accel',
    faction: 'gdi',
    tier: 3,
    name: 'Orbital Capacitor',
    short: 'ION BOOST',
    icon: '☄',
    desc: 'Superweapon charges 40% faster & Support Power cooldowns reduced 30%.',
    mods: { superChargeMult: 1.40, powerCdMult: 0.70 },
  },

  // Nod Commander Doctrines (6 perks across 3 tiers)
  nod_zeal: {
    id: 'nod_zeal',
    faction: 'nod',
    tier: 1,
    name: 'Fanatic Zeal',
    short: 'ZEAL',
    icon: '⚡',
    desc: '+22% production speed & +15% unit movement speed across all forces.',
    mods: { prodMult: 1.22, speedMult: 1.15 },
  },
  nod_black_market: {
    id: 'nod_black_market',
    faction: 'nod',
    tier: 1,
    name: 'Tiberium Alchemy',
    short: 'ALCHEMY',
    icon: '💎',
    desc: '+30% Harvester refining yield & instant +$1,200 Brotherhood war chest.',
    instantCredits: 1200,
    mods: { harvestMult: 1.30 },
  },
  nod_black_hand: {
    id: 'nod_black_hand',
    faction: 'nod',
    tier: 2,
    name: 'Black Hand Vanguard',
    short: 'VANGUARD',
    icon: '🔥',
    desc: 'Immediately deploys 2 Veteran Flame Tanks & 2 Black Hand squads at HQ.',
    instantUnits: ['nod_flame', 'nod_flame', 'nod_blackhand', 'nod_blackhand'],
    instantVet: 1,
  },
  nod_nano_repair: {
    id: 'nod_nano_repair',
    faction: 'nod',
    tier: 2,
    name: 'Cybernetic Chassis',
    short: 'CYBERNETICS',
    icon: '🛡',
    desc: '+20% armor durability on all Nod vehicles & heals active forces 25%.',
    instantHeal: 0.25,
    mods: { vehArmorMult: 1.20 },
  },
  nod_kanes_wrath: {
    id: 'nod_kanes_wrath',
    faction: 'nod',
    tier: 3,
    name: "Kane's Wrath",
    short: 'WRATH',
    icon: '☠',
    desc: '+24% weapon damage across all Nod units & Obelisks.',
    mods: { dmgMult: 1.24 },
  },
  nod_tiberium_core: {
    id: 'nod_tiberium_core',
    faction: 'nod',
    tier: 3,
    name: 'Tiberium Warhead Core',
    short: 'NUKE BOOST',
    icon: '☢',
    desc: 'Nuclear Missile charges 40% faster & Support Power cooldowns reduced 30%.',
    mods: { superChargeMult: 1.40, powerCdMult: 0.70 },
  },
};

export function getBuildingSpec(type, faction) {
  const base = BUILDINGS[type];
  if (!base) return null;
  const f = base[faction] || base.gdi;
  return { ...base, ...f };
}

export function getFactionUnits(faction) {
  return Object.values(UNITS).filter((u) => u.faction === faction);
}

export function getFactionUpgrades(faction) {
  return Object.values(UPGRADES).filter((u) => u.faction === faction);
}

export function getFactionPowers(faction) {
  return Object.values(POWERS).filter((p) => p.faction === faction);
}

export function getFactionDoctrines(faction) {
  return Object.values(DOCTRINES).filter((d) => d.faction === faction);
}
