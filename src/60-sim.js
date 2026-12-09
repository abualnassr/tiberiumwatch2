const G = {
  M: null, t: 0, phase: 'play', phaseT: 0, winner: null, paused: false, speed: 1,
  playerFaction: 'gdi', enemyFaction: 'nod', diff: 'normal', zoneIdx: 0, seed: 42,
  preset: 'classic', nextPhase: 'play', nextPreset: 'classic',
  matchMode: '1v1', // '1v1' | '2v2'
  aiStyle: 'balanced', // 'balanced' | 'rusher' | 'turtle' | 'steamroller' | 'guerrilla'
  fogEnabled: true,
  myTeam: 0, // Local player team ID (0 for local/host, 1 for online 1v1 guest, 2 for online 2v2 co-op guest)
  teams: [], buildings: [], units: [], projs: [], strikes: [], spikes: [], garrisons: [],
  scans: [], storms: [], repairDrones: [], history: [],
  fog: new Uint8Array(MAP_N * MAP_N), _fogT: 0, _histT: 0,
  nextId: 1,
  // Player interaction state
  sel: [],
  placing: null,
  mode: null, // null | 'move' | 'attackMove' | 'reverse' | 'jump' | 'ping' | 'rally' | 'repair' | 'sell' | 'super' | 'pow:...'
  groups: {},
  alerts: [],
  pings: [],
  chats: [],
};

function isAlly(tA, tB) {
  if (tA === tB) return true;
  const a = G.teams[tA], b = G.teams[tB];
  return !!(a && b && a.ally === b.ally);
}
function isEnemy(tA, tB) {
  if (tA === tB) return false;
  const a = G.teams[tA], b = G.teams[tB];
  return !!(a && b && a.ally !== b.ally);
}
function factionHex(f) { return f === 'gdi' ? '#f0b844' : f === 'scrin' ? '#a86cff' : '#ff3a44'; }
function factionCol(f) { return f === 'gdi' ? COL.gdiA : f === 'scrin' ? COL.scrinA : COL.nodA; }
function factionName(f) { return f === 'gdi' ? 'GDI' : f === 'scrin' ? 'SCRIN' : 'NOD'; }

// Building Catalog (GDI, Nod & Scrin!)
const BDEF = {
  cyard:    { tab: -1, rad: 2.3, hp: 2300, cost: 2500, time: 18, pow: 8,   req: null,
              gdi: { name: 'Construction Yard' }, nod: { name: 'Construction Yard' }, scrin: { name: 'Drone Platform' } },
  outpost:  { tab: -1, rad: 1.5, hp: 1100, cost: 1200, time: 10, pow: 0,   req: null,
              gdi: { name: 'Surveyor Outpost' }, nod: { name: 'Emissary Outpost' }, scrin: { name: 'Explorer Outpost' } },
  power:    { tab: 0,  rad: 1.7, hp: 750,  cost: 500,  time: 6,  pow: 28,  req: 'cyard',
              gdi: { name: 'Power Plant' }, nod: { name: 'Power Plant' }, scrin: { name: 'Reactor' } },
  refinery: { tab: 0,  rad: 2.3, hp: 1350, cost: 1600, time: 12, pow: -8,  req: 'power',
              gdi: { name: 'Tiberium Refinery' }, nod: { name: 'Tiberium Refinery' }, scrin: { name: 'Extractor' } },
  barracks: { tab: 0,  rad: 1.8, hp: 900,  cost: 600,  time: 7,  pow: -5,  req: 'power',
              gdi: { name: 'Barracks' }, nod: { name: 'Hand of Nod' }, scrin: { name: 'Portal' } },
  factory:  { tab: 0,  rad: 2.3, hp: 1450, cost: 1500, time: 11, pow: -8,  req: 'refinery',
              gdi: { name: 'War Factory' }, nod: { name: 'War Factory' }, scrin: { name: 'Warp Sphere' } },
  tech:     { tab: 0,  rad: 1.9, hp: 1150, cost: 1800, time: 13, pow: -12, req: 'factory', detect: true,
              gdi: { name: 'Command Post' }, nod: { name: 'Operations Center' }, scrin: { name: 'Nerve Center' } },
  super:    { tab: 1,  rad: 2.3, hp: 1650, cost: 3200, time: 18, pow: -18, req: 'tech', limit: 1,
              gdi: { name: 'Ion Cannon Ctrl' }, nod: { name: 'Temple of Nod' }, scrin: { name: 'Rift Generator' } },
  turret1:  { tab: 1,  rad: 1.3, hp: 620,  cost: 550,  time: 6,  pow: -5,  req: 'barracks', detect: true,
              gdi:   { name: 'Watchtower',      dmg: 16, rate: 0.42, range: 8.8, wpn: 'bullet', air: false },
              nod:   { name: 'Shredder Turret', dmg: 15, rate: 0.36, range: 8.6, wpn: 'bullet', air: false },
              scrin: { name: 'Buzzer Hive',     dmg: 17, rate: 0.38, range: 8.4, wpn: 'bullet', air: false } },
  turret2:  { tab: 1,  rad: 1.4, hp: 820,  cost: 900,  time: 8,  pow: -8,  req: 'factory',
              gdi:   { name: 'Guardian Cannon', dmg: 52, rate: 1.55, range: 10.2, wpn: 'cannon', air: false },
              nod:   { name: 'Laser Turret',    dmg: 44, rate: 1.15, range: 10.0, wpn: 'laser',  air: true, needsPow: true },
              scrin: { name: 'Photon Cannon',   dmg: 48, rate: 1.25, range: 10.2, wpn: 'plasma', air: true, needsPow: true } },
  obelisk:  { tab: 1,  rad: 1.5, hp: 1150, cost: 1600, time: 12, pow: -14, req: 'tech',
              gdi:   { name: 'Sonic Emitter',    dmg: 125, rate: 2.2, range: 11.4, wpn: 'sonic',   air: false, needsPow: true },
              nod:   { name: 'Obelisk of Light', dmg: 165, rate: 2.6, range: 11.8, wpn: 'obelisk', air: false, needsPow: true },
              scrin: { name: 'Storm Column',     dmg: 145, rate: 2.3, range: 12.0, wpn: 'storm',   air: true,  needsPow: true } },
};
const BUILD_ORDER = ['power', 'refinery', 'barracks', 'factory', 'tech', 'turret1', 'turret2', 'obelisk', 'super'];

// Unit Catalog (GDI, Nod & Scrin — including Zone Troopers, Juggernaut, Stealth Tank, Avatar, Annihilator Tripod, Engineers & Outposts!)
const UDEF = {
  // --- GDI ---
  gdi_rifle:    { faction: 'gdi', tab: 2, prod: 'barracks', req: 'barracks', name: 'Rifle Squad',   cost: 300,  time: 4.5, hp: 150,  spd: 2.9, rad: 0.45, range: 6.2,  dmg: 13, rate: 0.55, wpn: 'bullet',  armor: 'inf',   squad: 3, air: false, vsAir: false },
  gdi_missile:  { faction: 'gdi', tab: 2, prod: 'barracks', req: 'barracks', name: 'Missile Squad', cost: 450,  time: 5.5, hp: 145,  spd: 2.6, rad: 0.45, range: 8.4,  dmg: 32, rate: 1.65, wpn: 'rocket',  armor: 'inf',   squad: 2, air: false, vsAir: true },
  gdi_zone:     { faction: 'gdi', tab: 2, prod: 'barracks', req: 'tech',     name: 'Zone Troopers', cost: 900,  time: 7.5, hp: 310,  spd: 2.8, rad: 0.52, range: 7.8,  dmg: 46, rate: 1.15, wpn: 'railgun', armor: 'inf',   squad: 2, air: false, vsAir: false, jumpjet: true },
  gdi_commando: { faction: 'gdi', tab: 2, prod: 'barracks', req: 'tech',     name: 'GDI Commando',  cost: 2000, time: 11.0,hp: 420,  spd: 3.5, rad: 0.54, range: 7.4,  dmg: 72, rate: 0.55, wpn: 'railgun', armor: 'inf',   squad: 1, air: false, vsAir: false, jumpjet: true, c4: true, hero: true, limit: 1 },
  gdi_eng:      { faction: 'gdi', tab: 2, prod: 'barracks', req: 'barracks', name: 'Engineer',      cost: 500,  time: 5.5, hp: 90,   spd: 2.7, rad: 0.42, range: 0,    dmg: 0,  rate: 1,    wpn: null,      armor: 'inf',   squad: 1, air: false, vsAir: false, engineer: true },
  gdi_harv:     { faction: 'gdi', tab: 3, prod: 'factory',  req: 'refinery', name: 'Harvester',     cost: 1100, time: 9.0, hp: 640,  spd: 2.8, rad: 0.85, range: 0,    dmg: 0,  rate: 1,    wpn: null,      armor: 'heavy', harv: true, cap: 700, air: false },
  gdi_pitbull:  { faction: 'gdi', tab: 3, prod: 'factory',  req: 'factory',  name: 'Pitbull',       cost: 650,  time: 6.0, hp: 265,  spd: 5.0, rad: 0.65, range: 7.8,  dmg: 26, rate: 1.25, wpn: 'rocket',  armor: 'light', turret: true, air: false, vsAir: true, detect: true },
  gdi_predator: { faction: 'gdi', tab: 3, prod: 'factory',  req: 'factory',  name: 'Predator Tank', cost: 1000, time: 8.0, hp: 560,  spd: 3.1, rad: 0.82, range: 8.4,  dmg: 56, rate: 1.7,  wpn: 'cannon',  armor: 'heavy', turret: true, air: false, vsAir: false },
  gdi_jugg:     { faction: 'gdi', tab: 3, prod: 'factory',  req: 'tech',     name: 'Juggernaut',    cost: 1750, time: 11.5,hp: 760,  spd: 2.3, rad: 0.92, range: 14.5, dmg: 78, rate: 2.5,  wpn: 'artillery',armor:'heavy', turret: true, air: false, vsAir: false, artillery: true },
  gdi_mammoth:  { faction: 'gdi', tab: 3, prod: 'factory',  req: 'tech',     name: 'Mammoth Tank',  cost: 2200, time: 13.0,hp: 1380, spd: 2.2, rad: 1.12, range: 9.4,  dmg: 94, rate: 1.85, wpn: 'mammoth', armor: 'heavy', turret: true, crush: true, air: false, vsAir: true },
  gdi_orca:     { faction: 'gdi', tab: 3, prod: 'factory',  req: 'tech',     name: 'Orca Gunship',  cost: 1200, time: 9.0, hp: 320,  spd: 5.8, rad: 0.75, range: 8.2,  dmg: 48, rate: 1.45, wpn: 'rocket',  armor: 'light', air: true, vsAir: true },
  gdi_surveyor: { faction: 'gdi', tab: 3, prod: 'factory',  req: 'factory',  name: 'Surveyor',      cost: 1200, time: 8.5, hp: 520,  spd: 3.0, rad: 0.78, range: 0,    dmg: 0,  rate: 1,    wpn: null,      armor: 'heavy', deploy: 'outpost', air: false },
  gdi_marv:     { faction: 'gdi', tab: 3, prod: 'factory',  req: 'tech',     name: 'GDI MARV',      cost: 4200, time: 20.0,hp: 4400, spd: 1.85,rad: 1.55, range: 11.2, dmg: 185,rate: 2.10, wpn: 'marv',    armor: 'heavy', turret: true, crush: true, air: false, vsAir: true, marvHarv: true, epic: true, limit: 1 },
  gdi_mcv:      { faction: 'gdi', tab: -1,prod: 'factory',  req: 'factory',  name: 'GDI MCV',       cost: 2500, time: 16,  hp: 2100, spd: 2.1, rad: 1.15, range: 0,    dmg: 0,  rate: 1,    wpn: null,      armor: 'heavy', deploy: 'cyard', crush: true, air: false },

  // --- NOD ---
  nod_militant: { faction: 'nod', tab: 2, prod: 'barracks', req: 'barracks', name: 'Militant Squad',cost: 250,  time: 4.0, hp: 140,  spd: 3.1, rad: 0.45, range: 6.0,  dmg: 12, rate: 0.50, wpn: 'bullet',  armor: 'inf',   squad: 4, air: false, vsAir: false },
  nod_rocket:   { faction: 'nod', tab: 2, prod: 'barracks', req: 'barracks', name: 'Rocket Squad',  cost: 420,  time: 5.2, hp: 135,  spd: 2.7, rad: 0.45, range: 8.4,  dmg: 31, rate: 1.60, wpn: 'rocket',  armor: 'inf',   squad: 2, air: false, vsAir: true },
  nod_blackhand:{ faction: 'nod', tab: 2, prod: 'barracks', req: 'factory',  name: 'Black Hand',    cost: 750,  time: 6.8, hp: 280,  spd: 2.8, rad: 0.50, range: 6.2,  dmg: 32, rate: 0.65, wpn: 'flame',   armor: 'inf',   squad: 2, air: false, vsAir: false, clearGarrison: true },
  nod_commando: { faction: 'nod', tab: 2, prod: 'barracks', req: 'tech',     name: 'Nod Commando',  cost: 2000, time: 11.0,hp: 380,  spd: 3.9, rad: 0.54, range: 7.4,  dmg: 74, rate: 0.48, wpn: 'laser',   armor: 'inf',   squad: 1, air: false, vsAir: false, stealth: true, c4: true, hero: true, limit: 1 },
  nod_eng:      { faction: 'nod', tab: 2, prod: 'barracks', req: 'barracks', name: 'Saboteur',      cost: 500,  time: 5.5, hp: 90,   spd: 2.8, rad: 0.42, range: 0,    dmg: 0,  rate: 1,    wpn: null,      armor: 'inf',   squad: 1, air: false, vsAir: false, engineer: true },
  nod_harv:     { faction: 'nod', tab: 3, prod: 'factory',  req: 'refinery', name: 'Nod Harvester', cost: 1100, time: 9.0, hp: 600,  spd: 3.0, rad: 0.85, range: 0,    dmg: 0,  rate: 1,    wpn: null,      armor: 'heavy', harv: true, cap: 700, air: false },
  nod_bike:     { faction: 'nod', tab: 3, prod: 'factory',  req: 'factory',  name: 'Attack Bike',   cost: 580,  time: 5.5, hp: 205,  spd: 5.7, rad: 0.55, range: 8.0,  dmg: 30, rate: 1.35, wpn: 'rocket',  armor: 'light', air: false, vsAir: true, detect: true },
  nod_scorpion: { faction: 'nod', tab: 3, prod: 'factory',  req: 'factory',  name: 'Scorpion Tank', cost: 850,  time: 7.2, hp: 465,  spd: 3.6, rad: 0.78, range: 8.2,  dmg: 48, rate: 1.50, wpn: 'cannon',  armor: 'heavy', turret: true, air: false, vsAir: false },
  nod_stealth:  { faction: 'nod', tab: 3, prod: 'factory',  req: 'tech',     name: 'Stealth Tank',  cost: 1250, time: 8.5, hp: 340,  spd: 5.2, rad: 0.72, range: 9.0,  dmg: 54, rate: 1.65, wpn: 'rocket',  armor: 'light', stealth: true, air: false, vsAir: true },
  nod_flame:    { faction: 'nod', tab: 3, prod: 'factory',  req: 'tech',     name: 'Flame Tank',    cost: 1350, time: 9.5, hp: 700,  spd: 3.0, rad: 0.88, range: 6.4,  dmg: 44, rate: 0.55, wpn: 'flame',   armor: 'heavy', turret: true, crush: true, air: false, vsAir: false, clearGarrison: true },
  nod_avatar:   { faction: 'nod', tab: 3, prod: 'factory',  req: 'tech',     name: 'Avatar Mech',   cost: 2150, time: 13.0,hp: 1320, spd: 2.5, rad: 1.05, range: 9.8,  dmg: 112,rate: 1.75, wpn: 'avatar',  armor: 'heavy', turret: true, crush: true, air: false, vsAir: false },
  nod_venom:    { faction: 'nod', tab: 3, prod: 'factory',  req: 'tech',     name: 'Venom Craft',   cost: 950,  time: 7.5, hp: 270,  spd: 6.2, rad: 0.70, range: 7.6,  dmg: 24, rate: 0.65, wpn: 'laser',   armor: 'light', air: true, vsAir: true, detect: true },
  nod_emissary: { faction: 'nod', tab: 3, prod: 'factory',  req: 'factory',  name: 'Emissary',      cost: 1200, time: 8.5, hp: 500,  spd: 3.2, rad: 0.76, range: 0,    dmg: 0,  rate: 1,    wpn: null,      armor: 'heavy', deploy: 'outpost', air: false },
  nod_redeemer: { faction: 'nod', tab: 3, prod: 'factory',  req: 'tech',     name: 'Nod Redeemer',  cost: 4200, time: 20.0,hp: 4200, spd: 2.05,rad: 1.45, range: 11.5, dmg: 195,rate: 1.95, wpn: 'redeemer',armor: 'heavy', turret: true, crush: true, air: false, vsAir: true, rage: true, epic: true, limit: 1 },
  nod_mcv:      { faction: 'nod', tab: -1,prod: 'factory',  req: 'factory',  name: 'Nod MCV',       cost: 2500, time: 16,  hp: 2050, spd: 2.2, rad: 1.15, range: 0,    dmg: 0,  rate: 1,    wpn: null,      armor: 'heavy', deploy: 'cyard', crush: true, air: false },

  // --- SCRIN ---
  scrin_buzzer:     { faction: 'scrin', tab: 2, prod: 'barracks', req: 'barracks', name: 'Buzzers',        cost: 240,  time: 3.8, hp: 135,  spd: 4.1, rad: 0.45, range: 3.8,  dmg: 20, rate: 0.40, wpn: 'bullet', armor: 'inf',   squad: 4, air: false, vsAir: false, clearGarrison: true },
  scrin_disint:     { faction: 'scrin', tab: 2, prod: 'barracks', req: 'barracks', name: 'Disintegrators', cost: 400,  time: 5.0, hp: 145,  spd: 2.8, rad: 0.45, range: 7.2,  dmg: 32, rate: 1.25, wpn: 'laser',  armor: 'inf',   squad: 3, air: false, vsAir: false },
  scrin_shock:      { faction: 'scrin', tab: 2, prod: 'barracks', req: 'tech',     name: 'Shock Troopers', cost: 850,  time: 7.2, hp: 295,  spd: 3.0, rad: 0.50, range: 8.0,  dmg: 44, rate: 1.10, wpn: 'plasma', armor: 'inf',   squad: 2, air: false, vsAir: true },
  scrin_mastermind: { faction: 'scrin', tab: 2, prod: 'barracks', req: 'tech',     name: 'Mastermind',     cost: 2200, time: 12.0,hp: 460,  spd: 3.3, rad: 0.54, range: 8.6,  dmg: 48, rate: 1.15, wpn: 'plasma', armor: 'inf',   squad: 1, air: false, vsAir: false, mindCtrl: true, hero: true, limit: 1 },
  scrin_eng:        { faction: 'scrin', tab: 2, prod: 'barracks', req: 'barracks', name: 'Assimilator',    cost: 500,  time: 5.5, hp: 95,   spd: 2.9, rad: 0.42, range: 0,    dmg: 0,  rate: 1,    wpn: null,     armor: 'inf',   squad: 1, air: false, vsAir: false, engineer: true },
  scrin_harv:       { faction: 'scrin', tab: 3, prod: 'factory',  req: 'refinery', name: 'Scrin Harv',     cost: 1100, time: 9.0, hp: 620,  spd: 3.0, rad: 0.85, range: 0,    dmg: 0,  rate: 1,    wpn: null,     armor: 'heavy', harv: true, cap: 700, air: false },
  scrin_seeker:     { faction: 'scrin', tab: 3, prod: 'factory',  req: 'factory',  name: 'Seeker Tank',    cost: 720,  time: 6.2, hp: 310,  spd: 5.1, rad: 0.68, range: 8.2,  dmg: 32, rate: 1.15, wpn: 'plasma', armor: 'light', air: false, vsAir: true, detect: true },
  scrin_devourer:   { faction: 'scrin', tab: 3, prod: 'factory',  req: 'factory',  name: 'Devourer Tank',  cost: 1050, time: 8.2, hp: 550,  spd: 3.2, rad: 0.84, range: 9.0,  dmg: 60, rate: 1.65, wpn: 'plasma', armor: 'heavy', turret: true, air: false, vsAir: false },
  scrin_tripod:     { faction: 'scrin', tab: 3, prod: 'factory',  req: 'tech',     name: 'Annih. Tripod',  cost: 2250, time: 13.5,hp: 1360, spd: 2.4, rad: 1.08, range: 9.6,  dmg: 102,rate: 1.65, wpn: 'tripod', armor: 'heavy', turret: true, crush: true, air: false, vsAir: true },
  scrin_stormrider: { faction: 'scrin', tab: 3, prod: 'factory',  req: 'tech',     name: 'Stormrider',     cost: 1100, time: 8.2, hp: 300,  spd: 6.4, rad: 0.72, range: 8.0,  dmg: 38, rate: 1.05, wpn: 'plasma', armor: 'light', air: true, vsAir: true },
  scrin_explorer:   { faction: 'scrin', tab: 3, prod: 'factory',  req: 'factory',  name: 'Explorer',       cost: 1200, time: 8.5, hp: 510,  spd: 3.2, rad: 0.76, range: 0,    dmg: 0,  rate: 1,    wpn: null,     armor: 'heavy', deploy: 'outpost', air: false },
  scrin_hexapod:    { faction: 'scrin', tab: 3, prod: 'factory',  req: 'tech',     name: 'Hexapod',        cost: 4400, time: 21.0,hp: 4500, spd: 2.0, rad: 1.52, range: 11.4, dmg: 190,rate: 1.85, wpn: 'hexapod',armor: 'heavy', turret: true, crush: true, air: false, vsAir: true, blink: true, epic: true, limit: 1 },
  scrin_mcv:        { faction: 'scrin', tab: -1,prod: 'factory',  req: 'factory',  name: 'Drone Ship',     cost: 2500, time: 16,  hp: 2100, spd: 2.2, rad: 1.15, range: 0,    dmg: 0,  rate: 1,    wpn: null,     armor: 'heavy', deploy: 'cyard', crush: true, air: false },
};

// Tech Upgrades (Researched in UPG tab once Command Post / Ops Center / Nerve Center is built!)
const UPGDEF = {
  gdi_railgun:  { faction: 'gdi',   name: 'Railguns',         short: 'RAILGUNS',  desc: 'Tanks & Guardian: Rail Beams', cost: 1500, time: 13, req: 'tech' },
  gdi_armor:    { faction: 'gdi',   name: 'Composite Armor',  short: 'COMP ARMOR',desc: 'Infantry & Pitbull: +30% HP',  cost: 1000, time: 10, req: 'tech' },
  nod_laser:    { faction: 'nod',   name: 'Laser Capacitors', short: 'LASER CAP', desc: 'Scorp/Venom/Bike: Laser Beam', cost: 1400, time: 12, req: 'tech' },
  nod_tibmiss:  { faction: 'nod',   name: 'Tib Core Missiles',short: 'TIB MISS',  desc: 'Rockets/Stealth: Tib Splash',  cost: 1150, time: 10, req: 'tech' },
  scrin_plasma: { faction: 'scrin', name: 'Plasma Discs',     short: 'PLASMA+',   desc: 'Seeker/Shock/Air: +35% Dmg',   cost: 1400, time: 12, req: 'tech' },
  scrin_shield: { faction: 'scrin', name: 'Forcefields',      short: 'SHIELDS',   desc: 'Devourer/Tripod: +35% Shield', cost: 1200, time: 11, req: 'tech' },
};

// Commander Support Powers (Unlocked when Tech Center is online!)
const POWDEF = {
  gdi_scan:     { faction: 'gdi',   name: 'Radar Scan',     short: 'SCAN',     cost: 150,  cd: 26, col: '#58d8ff', req: 'tech' },
  gdi_droppods: { faction: 'gdi',   name: 'Zone Drop Pods', short: 'DROP POD', cost: 1000, cd: 46, col: '#f0c448', req: 'tech' },
  nod_cloak:    { faction: 'nod',   name: 'Cloaking Field', short: 'CLOAK',    cost: 350,  cd: 34, col: '#ff5264', req: 'tech' },
  nod_catalyst: { faction: 'nod',   name: 'Catalyst Strike',short: 'CATALYST', cost: 850,  cd: 44, col: '#56ff78', req: 'tech' },
  scrin_storm:  { faction: 'scrin', name: 'Ion Storm',      short: 'ION STRM', cost: 750,  cd: 40, col: '#b878ff', req: 'tech' },
  scrin_phase:  { faction: 'scrin', name: 'Phase Field',    short: 'PHASE',    cost: 350,  cd: 34, col: '#48f2ff', req: 'tech' },
};

// Rock-paper-scissors damage multiplier matrix
function dmgMult(wpn, armor) {
  if (wpn === 'bullet')    return armor === 'inf' ? 1.50 : (armor === 'light' ? 0.72 : (armor === 'heavy' ? 0.32 : 0.30));
  if (wpn === 'cannon')    return armor === 'heavy' ? 1.25 : (armor === 'bldg' ? 1.05 : (armor === 'light' ? 0.95 : 0.45));
  if (wpn === 'artillery') return armor === 'bldg' ? 1.45 : (armor === 'heavy' ? 1.15 : (armor === 'inf' ? 0.95 : 0.95));
  if (wpn === 'railgun')   return armor === 'heavy' ? 1.38 : (armor === 'light' ? 1.20 : (armor === 'bldg' ? 1.10 : 0.85));
  if (wpn === 'rocket')    return armor === 'heavy' ? 1.15 : (armor === 'light' ? 1.28 : (armor === 'bldg' ? 0.95 : 0.50));
  if (wpn === 'mammoth')   return armor === 'heavy' ? 1.32 : (armor === 'bldg' ? 1.22 : 1.0);
  if (wpn === 'laser')     return armor === 'heavy' ? 1.18 : (armor === 'light' ? 1.12 : 0.85);
  if (wpn === 'avatar')    return armor === 'heavy' ? 1.35 : (armor === 'bldg' ? 1.28 : 1.0);
  if (wpn === 'plasma')    return armor === 'heavy' ? 1.20 : (armor === 'light' ? 1.18 : (armor === 'bldg' ? 1.05 : 0.85));
  if (wpn === 'tripod')    return armor === 'heavy' ? 1.34 : (armor === 'bldg' ? 1.25 : 1.05);
  if (wpn === 'marv')      return armor === 'heavy' ? 1.42 : (armor === 'bldg' ? 1.45 : (armor === 'inf' ? 1.35 : 1.25));
  if (wpn === 'redeemer')  return armor === 'heavy' ? 1.45 : (armor === 'bldg' ? 1.38 : (armor === 'inf' ? 1.40 : 1.28));
  if (wpn === 'hexapod')   return armor === 'heavy' ? 1.42 : (armor === 'bldg' ? 1.35 : (armor === 'inf' ? 1.35 : 1.30));
  if (wpn === 'storm')     return armor === 'heavy' ? 1.30 : (armor === 'light' ? 1.35 : (armor === 'inf' ? 1.35 : 1.15));
  if (wpn === 'obelisk')   return armor === 'heavy' ? 1.42 : (armor === 'bldg' ? 1.25 : 1.30);
  if (wpn === 'sonic')     return armor === 'inf' ? 1.50 : (armor === 'bldg' ? 1.30 : 1.10);
  if (wpn === 'flame')     return armor === 'inf' ? 1.95 : (armor === 'bldg' ? 1.48 : 0.62);
  return 1;
}

function makeTeam(id, faction, isPlayer, ally = 0, aiStyle = 'balanced') {
  const powCd = {};
  for (const k in POWDEF) if (POWDEF[k].faction === faction) powCd[k] = 8;
  return {
    id, faction, isPlayer, ally, aiStyle, eliminated: false,
    credits: 3000, creditsShown: 3000,
    powGen: 0, powUse: 0, lowPow: false, hasRadar: false,
    qBldg: null, qDef: null, qUpg: null,
    qInf: [], qVeh: [],
    primaryBldg: { barracks: null, factory: null },
    upgrades: {},
    powCd,
    superCharge: 0, superMax: 65, superReady: false,
    aiT: 1.5, aiWaveT: 25, aiWaveN: 0, lastThreat: null,
    stats: { kills: 0, built: 0, harvested: 0, peakArmy: 0, upgrades: 0 },
  };
}

function hasBuilding(teamId, type) {
  return G.buildings.some(b => !b.dead && b.team === teamId && b.type === type && b.unfold >= 0.95);
}
function countBuilding(teamId, type) {
  let n = 0; for (const b of G.buildings) if (!b.dead && b.team === teamId && b.type === type) n++; return n;
}
function getProducers(teamId, prodType) {
  const team = G.teams[teamId];
  const priId = team && team.primaryBldg ? team.primaryBldg[prodType] : null;
  const list = G.buildings.filter(b => !b.dead && b.team === teamId && b.type === prodType && b.unfold >= 0.95);
  list.sort((a, b) => (a.id === priId ? -1 : b.id === priId ? 1 : a.id - b.id));
  return list;
}
function setPrimaryBuilding(team, b) {
  if (!team || !b || b.dead || b.team !== team.id) return false;
  if (b.type !== 'barracks' && b.type !== 'factory') return false;
  team.primaryBldg[b.type] = b.id;
  if (team.id === G.myTeam) {
    fxTimed(b.x, b.y + 0.3, b.z, 1.0, 4.5, 2.5, 2.0, 0.4, 0.95, 0.55, 1, 1, 0.14);
    evaAlert(b.name + ' set as PRIMARY', '#ffd84a', 'click');
  }
  return true;
}
function canBuildStructure(team, type) {
  const d = BDEF[type]; if (!d || d.tab < 0) return false;
  if (d.req && !hasBuilding(team.id, d.req)) return false;
  if (d.limit && countBuilding(team.id, type) >= d.limit) return false;
  return true;
}
function countUnitWithQueue(team, type) {
  let n = 0;
  for (const u of G.units) if (!u.dead && u.team === team.id && u.type === type) n++;
  const q = UDEF[type] && UDEF[type].tab === 2 ? team.qInf : team.qVeh;
  if (q) for (const it of q) if (it.type === type) n++;
  return n;
}
function isUnitAtLimit(team, type) {
  const d = UDEF[type];
  return !!(d && d.limit && countUnitWithQueue(team, type) >= d.limit);
}
function canTrainUnit(team, type) {
  const d = UDEF[type]; if (!d || d.tab < 0 || d.faction !== team.faction) return false;
  if (!hasBuilding(team.id, d.prod)) return false;
  if (d.req && !hasBuilding(team.id, d.req)) return false;
  if (d.limit && countUnitWithQueue(team, type) >= d.limit) return false;
  return true;
}
function canResearchUpgrade(team, upgId) {
  const d = UPGDEF[upgId]; if (!d || d.faction !== team.faction) return false;
  if (team.upgrades[upgId]) return false;
  if (team.qUpg) return false;
  if (d.req && !hasBuilding(team.id, d.req)) return false;
  return true;
}
function canUsePower(team, powId) {
  const d = POWDEF[powId]; if (!d || d.faction !== team.faction) return false;
  if (d.req && !hasBuilding(team.id, d.req)) return false;
  if (team.lowPow) return false;
  if ((team.powCd[powId] || 0) > 0) return false;
  if (team.credits < d.cost) return false;
  return true;
}

function evaAlert(msg, col = '#56f088', snd = 'eva', voice = null) {
  if (G.phase === 'title') return;
  G.alerts.unshift({ msg, col, t: 3.6 });
  if (G.alerts.length > 4) G.alerts.pop();
  if (snd) sfx(snd, CAM.x, CAM.z, 0.85);
  if (voice) AU.speak(voice);
}

function recalcPower(team) {
  let gen = 0, use = 0, radar = false;
  for (const b of G.buildings) {
    if (b.dead || b.team !== team.id) continue;
    const p = BDEF[b.type].pow;
    if (p > 0) gen += p; else use += -p;
    if (b.type === 'tech' && b.unfold >= 0.95) radar = true;
  }
  const wasLow = team.lowPow;
  team.powGen = gen; team.powUse = use; team.lowPow = use > gen;
  team.hasRadar = radar && !team.lowPow;
  if (team.id === G.myTeam && team.lowPow && !wasLow && G.t > 2) evaAlert('LOW POWER · Build Power Plant', '#ff5444', 'alert', 'Low power.');
  for (const b of G.buildings) if (b.team === team.id) b.lowPow = team.lowPow;
}

function createBuilding(teamId, type, x, z, instant = false) {
  const team = G.teams[teamId], def = BDEF[type];
  const fdef = def[team.faction] || def.gdi;
  const y = G.M.heightAt(x, z);
  const { group, turret, dish } = buildStructureModel(team.faction, type);
  group.position.set(x, y, z);
  group.rotation.y = Math.atan2(-x, -z);
  if (!instant) group.scale.set(1, 0.05, 1);
  R.scene.add(group);
  G.M.markBuilding(x, z, def.rad, true);
  const rOff = type === 'factory' ? 4.6 : 3.6;
  const rawRx = clamp(x + (x < 0 ? rOff : -rOff), -MAP_H + 2, MAP_H - 2);
  const rawRz = clamp(z + (z > 0 ? -rOff : rOff), -MAP_H + 2, MAP_H - 2);
  const [rx, rz] = G.M.findFreeSpot ? G.M.findFreeSpot(rawRx, rawRz, 7) : [rawRx, rawRz];
  const b = {
    id: G.nextId++, isBldg: true, team: teamId, faction: team.faction, type, name: fdef.name,
    x, y, z, rad: def.rad, hp: def.hp, maxHp: def.hp, armor: 'bldg',
    group, turret, dish, turYaw: group.rotation.y,
    unfold: instant ? 1 : 0, cd: 0, charge: 0, repair: false, lowPow: false, dead: false,
    detect: !!def.detect,
    rallyX: rx, rallyZ: rz,
    wpn: fdef.wpn || null, dmg: fdef.dmg || 0, rate: fdef.rate || 1, range: fdef.range || 0, air: !!fdef.air, needsPow: !!fdef.needsPow,
  };
  G.buildings.push(b);
  if ((type === 'barracks' || type === 'factory') && !team.primaryBldg[type]) team.primaryBldg[type] = b.id;
  recalcPower(team);
  team.stats.built++;
  if (!instant) {
    sfx('deploy', x, z, 0.9);
    const fc = team.faction === 'gdi' ? [1.5, 1.2, 0.25] : team.faction === 'scrin' ? [1.1, 0.6, 2.2] : [1.8, 0.3, 0.25];
    fxTimed(x, y + 0.15, z, def.rad * 1.4, def.rad * 2.8, fc[0], fc[1], fc[2], 0.8, 0.45, 1, 1);
  }
  if (type === 'refinery') {
    const hType = team.faction + '_harv';
    const rawHx = clamp(x + (x < 0 ? 3.2 : -3.2), -MAP_H + 2, MAP_H - 2);
    const rawHz = clamp(z + (z > 0 ? -3.2 : 3.2), -MAP_H + 2, MAP_H - 2);
    const [hx, hz] = G.M.findFreeSpot ? G.M.findFreeSpot(rawHx, rawHz, 6, G.units, 0.85) : [rawHx, rawHz];
    const harv = spawnUnit(teamId, hType, hx, hz);
    if (harv) harv.harvState = 'seek';
  }
  return b;
}

function createSpike(x, z) {
  const y = G.M.heightAt(x, z);
  const { group, rotor } = buildSpikeModel();
  group.position.set(x, y, z);
  R.scene.add(group);
  G.M.markBuilding(x, z, 1.35, true);
  const sp = { id: G.nextId++, x, y, z, rad: 1.4, owner: -1, capTeam: -1, cap: 0, payT: 0, group, rotor };
  G.spikes.push(sp);
  return sp;
}

function createGarrison(x, z, urban = false) {
  const y = G.M.heightAt(x, z);
  const { group } = buildGarrisonModel(urban);
  group.position.set(x, y, z);
  R.scene.add(group);
  G.M.markBuilding(x, z, 1.45, true);
  const g = {
    id: G.nextId++, isGarrison: true, urban, x, y, z, rad: 1.5,
    hp: urban ? 1100 : 950, maxHp: urban ? 1100 : 950, armor: 'bldg',
    owner: -1, team: -1, squads: [], cd: 0, dead: false, group,
  };
  G.garrisons.push(g);
  return g;
}

function spawnUnit(teamId, type, x, z) {
  const team = G.teams[teamId], def = UDEF[type]; if (!def) return null;
  if (!def.air && G.M && G.M.isBlocked(...G.M.toCell(x, z)) && G.M.findFreeSpot) {
    [x, z] = G.M.findFreeSpot(x, z, 7, G.units, def.rad);
  }
  const y = def.air ? G.M.heightAt(x, z) + 3.2 : G.M.heightAt(x, z);
  let maxHp = def.hp;
  // Apply already-researched armor/shield upgrades!
  if (team.upgrades.gdi_armor && (def.armor === 'inf' || type === 'gdi_pitbull')) maxHp = Math.round(maxHp * 1.3);
  if (team.upgrades.scrin_shield && (type === 'scrin_devourer' || type === 'scrin_tripod' || type === 'scrin_seeker' || type === 'scrin_hexapod')) maxHp = Math.round(maxHp * 1.35);
  const u = {
    id: G.nextId++, isUnit: true, team: teamId, faction: team.faction, type, def,
    x, y, z, vx: 0, vz: 0, yaw: Math.atan2(-x, -z), turYaw: 0,
    hp: maxHp, maxHp, rad: def.rad, armor: def.armor,
    kills: 0, vet: 0,
    path: [], order: 'idle', targetId: null, moveX: x, moveZ: z, reverse: false,
    cd: rr(0, 0.25), flash: 0, ph: rr(0, TAU), recoil: 0, bank: 0, moving: 0, dead: false,
    // Stealth / Hero & Epic abilities
    cloaked: !!def.stealth, cloakT: 0, revealT: 0, phaseT: 0,
    jumpT: 0, jumpCD: 0, jx0: x, jz0: z, jx1: x, jz1: z,
    specCD: 0, rageT: 0, marvSum: 0,
    garrisonTargetId: null,
    // Harvester fields
    cargo: 0, cargoBlue: false, harvState: def.harv ? 'seek' : null, harvNode: null, harvRef: null, unloadSum: 0,
  };
  u.turYaw = u.yaw;
  G.units.push(u);
  team.stats.built++;
  const curArmy = G.units.filter(a => !a.dead && a.team === teamId && !a.def.harv).length;
  if (curArmy > team.stats.peakArmy) team.stats.peakArmy = curArmy;
  return u;
}

function queueBuilding(team, type) {
  if (!canBuildStructure(team, type)) return false;
  const def = BDEF[type];
  const slot = def.tab === 1 ? 'qDef' : 'qBldg';
  if (team[slot]) {
    if (team[slot].type === type && team[slot].ready && team.id === G.myTeam) { G.placing = type; G.mode = null; return true; }
    return false;
  }
  team[slot] = { type, cost: def.cost, paid: 0, time: def.time, prog: 0, ready: false };
  if (team.id === G.myTeam) sfx('click', CAM.x, CAM.z, 0.7);
  return true;
}

function cancelBuilding(team, slot) {
  const q = team[slot]; if (!q) return;
  team.credits += Math.round(q.paid);
  if (team.id === G.myTeam && G.placing === q.type) G.placing = null;
  team[slot] = null;
  if (team.id === G.myTeam) sfx('cancel', CAM.x, CAM.z, 0.7);
}

function queueUnit(team, type) {
  if (!canTrainUnit(team, type)) return false;
  const def = UDEF[type];
  const q = def.tab === 2 ? team.qInf : team.qVeh;
  const maxQ = 6 + Math.max(0, countBuilding(team.id, def.prod) - 1) * 3;
  if (q.length >= maxQ) return false;
  q.push({ type, cost: def.cost, paid: 0, time: def.time, prog: 0, prodId: null });
  if (team.id === G.myTeam) sfx('click', CAM.x, CAM.z, 0.7);
  return true;
}

function cancelUnit(team, type) {
  const def = UDEF[type]; if (!def) return;
  const q = def.tab === 2 ? team.qInf : team.qVeh;
  for (let i = q.length - 1; i >= 0; i--) {
    if (q[i].type === type) {
      team.credits += Math.round(q[i].paid);
      q.splice(i, 1);
      if (team.id === G.myTeam) sfx('cancel', CAM.x, CAM.z, 0.7);
      return;
    }
  }
}

function queueUpgrade(team, upgId) {
  if (!canResearchUpgrade(team, upgId)) return false;
  const d = UPGDEF[upgId];
  team.qUpg = { id: upgId, cost: d.cost, paid: 0, time: d.time, prog: 0 };
  if (team.id === G.myTeam) { sfx('click', CAM.x, CAM.z, 0.7); evaAlert('Researching ' + d.name + '...', '#74e0ff', null); }
  return true;
}

function cancelUpgrade(team) {
  if (!team.qUpg) return;
  team.credits += Math.round(team.qUpg.paid);
  team.qUpg = null;
  if (team.id === G.myTeam) sfx('cancel', CAM.x, CAM.z, 0.7);
}

function applyUpgradeComplete(team, upgId) {
  const d = UPGDEF[upgId]; if (!d) return;
  team.upgrades[upgId] = true;
  team.stats.upgrades++;
  // Immediately boost existing eligible units' max HP for armor/shield upgrades!
  if (upgId === 'gdi_armor') {
    for (const u of G.units) if (!u.dead && u.team === team.id && (u.def.armor === 'inf' || u.type === 'gdi_pitbull')) {
      const bonus = Math.round(u.def.hp * 0.3);
      u.maxHp += bonus; u.hp += bonus;
      fxTimed(u.x, u.y + 0.3, u.z, 0.3, 1.8, 0.5, 1.9, 2.8, 0.85, 0.45, 1, 1);
    }
  } else if (upgId === 'scrin_shield') {
    for (const u of G.units) if (!u.dead && u.team === team.id && (u.type === 'scrin_devourer' || u.type === 'scrin_tripod' || u.type === 'scrin_seeker')) {
      const bonus = Math.round(u.def.hp * 0.35);
      u.maxHp += bonus; u.hp += bonus;
      fxTimed(u.x, u.y + 0.3, u.z, 0.4, 2.2, 0.5, 2.2, 3.0, 0.9, 0.55, 1, 1);
    }
  }
  if (team.id === G.myTeam) {
    evaAlert('UPGRADE COMPLETE · ' + d.name.toUpperCase(), '#68f4ff', 'upgrade', d.name + ' online.');
  }
}

function placeReadyBuilding(team, type, x, z) {
  const def = BDEF[type], slot = def.tab === 1 ? 'qDef' : 'qBldg';
  const q = team[slot];
  if (!q || q.type !== type || !q.ready) return false;
  if (!G.M.canPlace(x, z, def.rad, team.id, G.buildings)) return false;
  team[slot] = null;
  createBuilding(team.id, type, x, z, false);
  if (team.id === G.myTeam) { G.placing = null; evaAlert((def[team.faction] || def.gdi).name + ' deployed', '#56f088', null); }
  return true;
}

// Pack Construction Yard -> MCV!
function packConstructionYard(b) {
  if (!b || b.dead || b.type !== 'cyard') return false;
  const team = G.teams[b.team];
  const mcvType = team.faction + '_mcv';
  const bx = b.x, bz = b.z, hpRat = b.hp / b.maxHp;
  destroyBuilding(b, true);
  const mcv = spawnUnit(team.id, mcvType, bx, bz);
  if (mcv) {
    mcv.hp = Math.max(150, Math.round(mcv.maxHp * hpRat));
    if (team.id === G.myTeam) { G.sel = [mcv.id]; evaAlert('MCV packed — relocate & DEPLOY', '#f0c450', 'deploy'); }
  }
  return true;
}

// Deploy MCV -> Construction Yard OR Surveyor/Emissary/Explorer -> Outpost!
function deployUnit(u) {
  if (!u || u.dead || !u.def.deploy) return false;
  const targetB = u.def.deploy;
  const def = BDEF[targetB];
  let dx = u.x, dz = u.z, ok = G.M.canPlace(dx, dz, def.rad, u.team, G.buildings, true);
  if (!ok) {
    for (let rad = 0.9; rad <= 3.6 && !ok; rad += 0.9) {
      for (let k = 0; k < 12 && !ok; k++) {
        const a = k * TAU / 12;
        const tx = u.x + Math.cos(a) * rad, tz = u.z + Math.sin(a) * rad;
        if (G.M.canPlace(tx, tz, def.rad, u.team, G.buildings, true)) { dx = tx; dz = tz; ok = true; }
      }
    }
  }
  if (!ok) {
    if (u.team === G.myTeam) evaAlert('Cannot deploy here — move to clear flat ground', '#ff6248', 'alert');
    return false;
  }
  const teamId = u.team, hpRat = u.hp / u.maxHp;
  u.dead = true;
  const si = G.sel.indexOf(u.id); if (si >= 0) G.sel.splice(si, 1);
  const b = createBuilding(teamId, targetB, dx, dz, false);
  if (b) {
    b.hp = Math.max(200, Math.round(b.maxHp * hpRat));
    if (teamId === G.myTeam) {
      G.sel = [b.id];
      evaAlert(b.name + ' deployed · Build radius expanded!', '#56ff88', 'deploy', 'Outpost established.');
    }
  }
  return true;
}

function sellBuilding(b) {
  if (!b || b.dead) return;
  const team = G.teams[b.team], def = BDEF[b.type];
  const refund = Math.round(def.cost * 0.5 * (0.4 + 0.6 * (b.hp / b.maxHp)));
  team.credits += refund;
  const inf = team.faction === 'gdi' ? 'gdi_rifle' : team.faction === 'scrin' ? 'scrin_buzzer' : 'nod_militant';
  spawnUnit(b.team, inf, b.x + rr(-1, 1), b.z + rr(-1, 1));
  fxPopup(b.x, b.y + 1.8, b.z, '+$' + refund, '#f0c450');
  destroyBuilding(b, true);
  if (team.id === G.myTeam) evaAlert('Sold +' + refund + ' cr', '#f0c450', 'coin');
}

function destroyBuilding(b, sold = false) {
  if (b.dead) return;
  b.dead = true;
  G.M.markBuilding(b.x, b.z, b.rad, false);
  R.scene.remove(b.group);
  b.group.traverse(o => { if (o.geometry && !o.userData.sharedGeo) o.geometry.dispose(); });
  const team = G.teams[b.team];
  if (team && (b.type === 'barracks' || b.type === 'factory') && team.primaryBldg[b.type] === b.id) {
    const next = G.buildings.find(x => !x.dead && x.team === b.team && x.type === b.type);
    team.primaryBldg[b.type] = next ? next.id : null;
  }
  if (team) recalcPower(team);
  if (!sold) {
    fxExplosion(b.x, b.y + 0.5, b.z, b.rad * 0.85);
    sfx('boomBig', b.x, b.z, 1.0);
    for (let i = 0; i < 12; i++) addDebris(KIT.chunk, b.x + rr(-1, 1), b.y + 0.8, b.z + rr(-1, 1), rr(-4, 4), rr(4, 9), rr(-4, 4), rr(0.8, 1.5), factionCol(b.faction));
    if (b.team === G.myTeam) evaAlert(b.name + ' lost!', '#ff4848', 'alert');
  }
  const si = G.sel.indexOf(b.id); if (si >= 0) G.sel.splice(si, 1);
}

// Engineer / Saboteur / Assimilator captures an enemy building!
function captureBuilding(eng, b) {
  if (!eng || eng.dead || !b || b.dead) return;
  const oldTeam = G.teams[b.team], newTeam = G.teams[eng.team];
  if (!newTeam) return;
  b.team = eng.team;
  b.lowPow = newTeam.lowPow;
  if (oldTeam) recalcPower(oldTeam);
  recalcPower(newTeam);
  if ((b.type === 'barracks' || b.type === 'factory') && !newTeam.primaryBldg[b.type]) newTeam.primaryBldg[b.type] = b.id;
  eng.dead = true;
  const si = G.sel.indexOf(eng.id); if (si >= 0) G.sel.splice(si, 1);
  fxTimed(b.x, b.y + 0.4, b.z, 0.8, 5.2, 0.4, 2.5, 1.2, 0.95, 0.65, 1, 1, 0.14);
  fxPopup(b.x, b.y + 2.4, b.z, 'CAPTURED!', '#56ff88');
  sfx('capture', b.x, b.z, 0.95);
  if (b.team === G.myTeam) evaAlert('Captured enemy ' + b.name + '!', '#56ff88', 'capture', 'Building captured.');
  else if (oldTeam && oldTeam.id === G.myTeam) evaAlert('Enemy captured our ' + b.name + '!', '#ff4848', 'alert', 'Building lost.');
}

// Garrisonable Neutral Buildings
function garrisonUnits(units, g) {
  if (!g || g.dead) return false;
  let sent = false;
  for (const u of units) {
    if (u.dead || u.def.armor !== 'inf' || u.def.engineer) continue;
    if (g.owner >= 0 && isEnemy(g.owner, u.team)) continue;
    if (g.squads.length >= 2) continue;
    u.order = 'garrison'; u.garrisonTargetId = g.id; u.targetId = null; u.reverse = false;
    u.path = G.M.findPath(u.x, u.z, g.x, g.z);
    sent = true;
  }
  if (sent) evaAlert('Infantry moving to garrison', '#74e0ff', 'click');
  return sent;
}

function evacuateGarrison(g) {
  if (!g || !g.squads.length) return;
  const ejected = [];
  for (const s of g.squads) {
    const a = rr(0, TAU);
    const u = spawnUnit(s.team, s.type, clamp(g.x + Math.cos(a) * 2.4, -MAP_H + 2, MAP_H - 2), clamp(g.z + Math.sin(a) * 2.4, -MAP_H + 2, MAP_H - 2));
    if (u) { u.hp = Math.min(u.maxHp, s.hp); u.vet = s.vet; u.kills = s.kills; ejected.push(u); }
  }
  g.squads.length = 0; g.owner = -1; g.team = -1;
  if (ejected.length && ejected[0].team === G.myTeam) {
    G.sel = ejected.map(u => u.id);
    evaAlert('Garrison evacuated', '#74e0ff', 'click');
  }
}

function clearGarrisonFire(g, attackerTeam) {
  if (!g || g.dead || !g.squads.length) return;
  const killed = g.squads.length;
  g.squads.length = 0; g.owner = -1; g.team = -1;
  if (G.teams[attackerTeam]) G.teams[attackerTeam].stats.kills += killed;
  fxPopup(g.x, g.y + 2.6, g.z, 'GARRISON CLEARED!', '#ff8030');
  fxExplosion(g.x, g.y + 1.2, g.z, 0.9);
}

// Zone Trooper Jumpjets!
function jumpUnits(units, tx, tz) {
  let jumped = false;
  const gx = clamp(tx, -MAP_H + 2, MAP_H - 2), gz = clamp(tz, -MAP_H + 2, MAP_H - 2);
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.dead || !u.def.jumpjet || u.jumpT > 0 || u.jumpCD > 0) continue;
    const ox = (i % 3 - 1) * 1.1, oz = (Math.floor(i / 3) - 0.5) * 1.1;
    const lx = clamp(gx + ox, -MAP_H + 2, MAP_H - 2), lz = clamp(gz + oz, -MAP_H + 2, MAP_H - 2);
    if (G.M.isBlocked(...G.M.toCell(lx, lz))) continue;
    u.jx0 = u.x; u.jz0 = u.z; u.jx1 = lx; u.jz1 = lz;
    u.jumpT = 1.05; u.jumpCD = 11.0;
    u.path.length = 0; u.order = 'idle'; u.targetId = null;
    u.yaw = Math.atan2(lx - u.x, lz - u.z);
    sfx('jumpjet', u.x, u.z, 0.85);
    fxTimed(u.x, u.y + 0.2, u.z, 0.4, 2.0, 2.8, 1.6, 0.4, 0.9, 0.4, 1, 1);
    jumped = true;
  }
  if (jumped) evaAlert(units.some(u => u.type === 'gdi_commando') ? 'Commando jumpjetting!' : 'Zone Troopers jumpjetting!', '#68d8ff', null);
  return jumped;
}

// Scrin Mastermind Mind-Control (Permanently converts a non-epic enemy unit!)
function mindControlUnit(mm, target) {
  if (!mm || mm.dead || !mm.def.mindCtrl || mm.specCD > 0) return false;
  if (!target || target.dead || !target.isUnit || !isEnemy(target.team, mm.team)) {
    if (mm.team === G.myTeam) evaAlert('Tap a non-epic enemy unit to mind-control', '#d878ff', 'alert');
    return false;
  }
  if (target.def.epic || target.def.hero) {
    if (mm.team === G.myTeam) evaAlert('Hero & Epic units resist Mind Control!', '#ff6248', 'alert');
    return false;
  }
  if (dist2(mm.x, mm.z, target.x, target.z) > 14.5 * 14.5) {
    if (mm.team === G.myTeam) evaAlert('Move Mastermind closer to mind-control', '#f0c450', 'alert');
    return false;
  }
  mm.specCD = 18.0;
  const oldTeam = target.team;
  target.team = mm.team;
  target.order = 'idle'; target.targetId = null; target.path.length = 0; target.rageT = 0;
  fxBeam(mm.x, mm.y + 0.95, mm.z, target.x, target.y + 0.65, target.z, 0.20, 0xe848ff, 0.55, true);
  fxTimed(target.x, target.y + 0.3, target.z, 0.5, 3.6, 2.4, 0.4, 2.9, 0.95, 0.55, 1, 1);
  lightFlash(target.x, target.y + 0.8, target.z, 0xe848ff, 300, 0.4, 15);
  fxPopup(target.x, target.y + 1.8, target.z, 'MIND CONTROLLED!', '#e878ff');
  sfx('capture', target.x, target.z, 0.9);
  if (mm.team === G.myTeam) evaAlert('Enemy ' + target.def.name + ' mind-controlled!', '#e878ff', null, 'Unit mind controlled.');
  else if (oldTeam === G.myTeam) evaAlert('Enemy mind-controlled our ' + target.def.name + '!', '#ff5448', 'alert');
  return true;
}

// Nod Redeemer Rage Generator (Drives nearby enemies berserk so they attack each other!)
function triggerRedeemerRage(u) {
  if (!u || u.dead || !u.def.rage || u.specCD > 0) return false;
  u.specCD = 24.0;
  let hits = 0;
  for (const o of G.units) {
    if (o.dead || !isEnemy(o.team, u.team) || o.def.epic) continue;
    if (dist2(u.x, u.z, o.x, o.z) <= 11.5 * 11.5) {
      o.rageT = 8.0;
      o.targetId = null;
      hits++;
    }
  }
  triggerShockwave(u.x, u.z, 11.5, 1.3, 0xff2838);
  fxTimed(u.x, u.y + 0.5, u.z, 1.0, 22, 2.9, 0.25, 0.35, 0.92, 0.75, 1, 1, 0.14);
  lightFlash(u.x, u.y + 2.2, u.z, 0xff2030, 520, 0.65, 22);
  fxPopup(u.x, u.y + 3.2, u.z, 'RAGE GENERATOR!', '#ff3848');
  sfx('obelisk', u.x, u.z, 0.95);
  if (u.team === G.myTeam) evaAlert('Rage Generator unleashed (' + hits + ' enemies berserk)!', '#ff4858', null);
  return true;
}

// Scrin Eradicator Hexapod Tactical Phase Blink (Teleports through a violet wormhole!)
function blinkUnit(u, tx, tz) {
  if (!u || u.dead || !u.def.blink || u.specCD > 0) return false;
  let gx = clamp(tx, -MAP_H + 2.5, MAP_H - 2.5), gz = clamp(tz, -MAP_H + 2.5, MAP_H - 2.5);
  const dx = gx - u.x, dz = gz - u.z, d = Math.hypot(dx, dz);
  if (d > 18.0) { gx = u.x + (dx / d) * 18.0; gz = u.z + (dz / d) * 18.0; }
  if (G.M.isBlocked(...G.M.toCell(gx, gz))) {
    if (u.team === G.myTeam) evaAlert('Cannot blink onto blocked terrain', '#ff6248', 'alert');
    return false;
  }
  const ox = u.x, oy = u.y, oz = u.z;
  u.specCD = 20.0;
  u.x = gx; u.z = gz; u.y = G.M.heightAt(gx, gz);
  u.path.length = 0; u.order = 'idle'; u.targetId = null;
  u.phaseT = Math.max(u.phaseT, 2.5);
  fxBeam(ox, oy + 1.2, oz, gx, u.y + 1.2, gz, 0.34, 0xb868ff, 0.45, true);
  fxTimed(ox, oy + 0.4, oz, 0.8, 5.2, 1.8, 0.5, 2.9, 0.95, 0.55, 1, 1);
  fxTimed(gx, u.y + 0.4, gz, 0.9, 6.2, 0.6, 2.2, 2.9, 0.95, 0.60, 1, 1);
  triggerShockwave(gx, gz, 6.5, 0.9, 0xb868ff);
  lightFlash(gx, u.y + 1.6, gz, 0xb868ff, 440, 0.5, 18);
  fxPopup(gx, u.y + 3.2, gz, 'PHASE BLINK!', '#c878ff');
  sfx('plasma', gx, gz, 0.95);
  if (u.team === G.myTeam) evaAlert('Hexapod Phase Blink complete!', '#c878ff', null);
  return true;
}

// Commander Support Powers!
function useSupportPower(team, powId, x, z) {
  if (!canUsePower(team, powId)) return false;
  const d = POWDEF[powId];
  team.credits -= d.cost;
  team.powCd[powId] = d.cd;
  const y = G.M.heightAt(x, z);
  if (powId === 'gdi_scan') {
    G.scans.push({ team: team.id, x, z, r: 14, t: 12.0 });
    fxTimed(x, y + 0.2, z, 1.0, 26, 0.35, 1.9, 2.8, 0.8, 1.1, 1, 1, 0.08);
    if (team.id === G.myTeam) evaAlert('Radar Scan active · Stealth revealed', '#58d8ff', 'eva', 'Radar scan online.');
  } else if (powId === 'gdi_droppods') {
    // Drop 2 Veteran Zone Trooper squads from orbit!
    for (let k = 0; k < 2; k++) {
      const dx = clamp(x + (k === 0 ? -1.4 : 1.4), -MAP_H + 2, MAP_H - 2);
      const dz = clamp(z + (k === 0 ? 0.9 : -0.9), -MAP_H + 2, MAP_H - 2);
      const dy = G.M.heightAt(dx, dz);
      fxBeam(dx, dy + 28, dz, dx, dy, dz, 0.35, 0xffc048, 0.55, true);
      fxExplosion(dx, dy + 0.2, dz, 1.0);
      const u = spawnUnit(team.id, 'gdi_zone', dx, dz);
      if (u) { u.vet = 1; u.kills = 1; }
    }
    triggerShockwave(x, y, z, 0.65, 0.6, 0.4);
    if (team.id === G.myTeam) evaAlert('Zone Trooper Drop Pods deployed!', '#f0c448', 'deploy', 'Reinforcements have arrived.');
  } else if (powId === 'nod_cloak') {
    let n = 0;
    for (const u of G.units) if (!u.dead && isAlly(u.team, team.id) && dist2(u.x, u.z, x, z) <= 9.5 * 9.5) {
      u.cloakT = 14.0; u.cloaked = true; n++;
    }
    fxTimed(x, y + 0.2, z, 1.0, 19, 2.6, 0.35, 0.6, 0.85, 0.9, 1, 1, 0.12);
    sfx('cloak', x, z, 0.9);
    if (team.id === G.myTeam) evaAlert('Cloaking Field engaged (' + n + ' units)', '#ff5868', null, 'Cloaking field active.');
  } else if (powId === 'nod_catalyst') {
    // Catalyst Missile detonates Tiberium fields, Harvesters & Refineries!
    fxBeam(x, y + 32, z, x, y, z, 0.55, 0x48ff68, 0.5, true);
    fxExplosion(x, y, z, 2.0, true);
    triggerShockwave(x, y, z, 1.0, 0.85, 0.65);
    sfx('nukeBlast', x, z, 0.95);
    const R2 = 9.5 * 9.5;
    let chain = 0;
    for (const n of G.M.tib) if (n.amount > 15 && dist2(n.x, n.z, x, z) < R2) {
      chain++; n.amount = Math.max(0, n.amount - 140);
      if (chain <= 10) fxTimed(n.x, n.y + 0.3, n.z, 0.5, 4.2, 0.4, 2.8, 0.7, 0.9, 0.65, 1, 1);
    }
    const bonus = 1 + Math.min(1.5, chain * 0.12);
    for (const u of G.units) if (!u.dead && dist2(u.x, u.z, x, z) < R2) {
      damageEntity(u, (u.def.harv ? 520 : 210) * bonus, 'flame', team.id);
    }
    for (const b of G.buildings) if (!b.dead && dist2(b.x, b.z, x, z) < R2) {
      damageEntity(b, (b.type === 'refinery' ? 780 : 280) * bonus, 'flame', team.id);
    }
    if (team.id === G.myTeam) evaAlert('Catalyst Missile detonated!', '#56ff78', null, 'Catalyst missile launched.');
  } else if (powId === 'scrin_storm') {
    G.storms.push({ team: team.id, x, z, r: 8.5, t: 6.2, zapT: 0.15 });
    fxLightning(x, z, 0xb878ff);
    if (team.id === G.myTeam) evaAlert('Ion Storm unleashed!', '#b878ff', 'thunder', 'Ion storm approaching.');
  } else if (powId === 'scrin_phase') {
    let n = 0;
    for (const u of G.units) if (!u.dead && isAlly(u.team, team.id) && dist2(u.x, u.z, x, z) <= 8.5 * 8.5) {
      u.phaseT = 10.0; n++;
    }
    fxTimed(x, y + 0.2, z, 1.0, 17, 0.4, 2.2, 2.8, 0.9, 0.85, 1, 1, 0.12);
    sfx('cloak', x, z, 0.9);
    if (team.id === G.myTeam) evaAlert('Phase Field active (' + n + ' units shielded)', '#48f2ff', null);
  }
  return true;
}

function promoteUnit(u) {
  if (!u || u.dead || !u.isUnit) return;
  u.kills++;
  const nv = u.kills >= 5 ? 3 : u.kills >= 3 ? 2 : u.kills >= 1 ? 1 : 0;
  if (nv > u.vet) {
    u.vet = nv;
    u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.35);
    fxTimed(u.x, u.y + 0.2, u.z, 0.5, 2.8, 2.8, 2.1, 0.4, 0.95, 0.65, 1, 1, 0.14);
    if (u.team === G.myTeam && G.phase === 'play') {
      const lbl = nv === 3 ? '★★★ HEROIC!' : nv === 2 ? '★★ ELITE!' : '★ VETERAN!';
      fxPopup(u.x, u.y + 1.5, u.z, lbl, '#ffd84a');
      sfx('promote', u.x, u.z, 0.75);
      if (nv === 3) AU.speak('Unit promoted.', 'promote_hero', 5);
    }
  }
}

function damageEntity(target, rawDmg, wpn, attackerTeam, attackerId = 0, hitFromX = null, hitFromZ = null) {
  if (!target || target.dead) return;
  let dmg = rawDmg * dmgMult(wpn, target.armor);
  // Garrison flame/buzzer clearing!
  if (target.isGarrison) {
    if (wpn === 'flame' || (attackerId && (() => { const a = findEntityById(attackerId); return a && a.def && a.def.clearGarrison; })())) {
      clearGarrisonFire(target, attackerTeam);
    }
    target.hp -= dmg;
    if (target.hp <= 0) {
      evacuateGarrison(target);
      target.dead = true;
      G.M.markBuilding(target.x, target.z, target.rad, false);
      R.scene.remove(target.group);
      target.group.traverse(o => { if (o.geometry && !o.userData.sharedGeo) o.geometry.dispose(); });
      fxExplosion(target.x, target.y + 0.6, target.z, 1.2);
      sfx('boomBig', target.x, target.z, 0.9);
    }
    return;
  }
  // Directional Rear-Armor Flanking Bonus for vehicles (+35% damage from behind!)
  let flanked = false;
  if (target.isUnit && !target.def.air && target.def.armor !== 'inf' && hitFromX !== null && hitFromZ !== null) {
    const inAng = Math.atan2(hitFromX - target.x, hitFromZ - target.z);
    if (Math.abs(angDiff(inAng, target.yaw)) > 1.85) {
      dmg *= 1.35; flanked = true;
    }
  }
  // Scrin Phase Field damage reduction!
  if (target.isUnit && target.phaseT > 0) dmg *= 0.30;

  target.hp -= dmg;
  if (target.isUnit) target.flash = 1;
  if (flanked && dmg >= 38 && target.team !== G.myTeam && G.phase === 'play' && rnd() < 0.45) {
    fxPopup(target.x, target.y + 1.4, target.z, 'FLANK!', '#ff9644');
  }

  // Record threat for AI base/harvester defense scramble!
  const tTeam = G.teams[target.team];
  if (tTeam && !tTeam.isPlayer && (target.isBldg || (target.isUnit && target.def.harv))) {
    tTeam.lastThreat = { x: target.x, z: target.z, t: G.t };
  }

  if (target.team === G.myTeam && (!G._lastAtkAlert || G.t - G._lastAtkAlert > 14)) {
    G._lastAtkAlert = G.t;
    evaAlert(target.isBldg ? 'Base under attack!' : 'Units under attack!', '#ff6248', 'alert', target.isBldg ? 'Base under attack.' : 'Our units are under attack.');
  }
  if (target.hp <= 0) {
    if (attackerTeam !== undefined && G.teams[attackerTeam]) G.teams[attackerTeam].stats.kills++;
    if (attackerId) {
      const att = findEntityById(attackerId);
      if (att && att.isUnit) promoteUnit(att);
    }
    if (target.isBldg) destroyBuilding(target, false);
    else killUnit(target);
  }
}

function killUnit(u) {
  if (u.dead) return;
  u.dead = true;
  const big = u.def.armor === 'heavy';
  const ep = !!u.def.epic;
  fxExplosion(u.x, u.y + (ep ? 0.8 : 0.25), u.z, ep ? 1.85 : (big ? 0.95 : (u.def.armor === 'inf' ? 0.35 : 0.65)));
  if (ep) triggerShockwave(u.x, u.z, 9.0, 1.4, 0xffaa40);
  sfx(big ? 'boom' : (u.def.armor === 'inf' ? 'infDie' : 'boomSmall'), u.x, u.z, ep ? 1.0 : (big ? 0.85 : 0.55));
  if (u.def.armor !== 'inf') {
    const tint = factionCol(u.faction);
    for (let i = 0; i < (ep ? 14 : big ? 7 : 4); i++) addDebris(KIT.chunk, u.x, u.y + 0.4, u.z, rr(-4.5, 4.5), rr(4.0, 9.5), rr(-4.5, 4.5), ep ? 1.4 : (big ? 1.0 : 0.7), tint);
    if (!u.def.air && typeof addWreck === 'function') {
      const wb = (typeof GLB_UNITS !== 'undefined' && GLB_UNITS[u.type])
        ? GLB_UNITS[u.type]
        : ((u.def.turret && TURRET_MAP[u.type]) ? KIT[TURRET_MAP[u.type][0]] : KIT[u.type]);
      if (wb) addWreck(wb, u.x, G.M ? G.M.heightAt(u.x, u.z) : u.y, u.z, u.yaw, 1);
    }
  }
  // Eradicator Hexapod passive Salvage Assimilation (+$120 & +140 HP on nearby enemy kills!)
  for (const h of G.units) {
    if (!h.dead && h.type === 'scrin_hexapod' && isEnemy(h.team, u.team) && dist2(h.x, h.z, u.x, u.z) < 12.5 * 12.5) {
      const ht = G.teams[h.team];
      if (ht) { ht.credits += 120; ht.stats.harvested += 120; }
      h.hp = Math.min(h.maxHp, h.hp + 140);
      fxBeam(u.x, u.y + 0.4, u.z, h.x, h.y + 1.4, h.z, 0.14, 0x68f8ff, 0.35, true);
      if (h.team === G.myTeam) fxPopup(h.x, h.y + 2.8, h.z, '+$120', '#68f8ff');
      break;
    }
  }
  const si = G.sel.indexOf(u.id); if (si >= 0) G.sel.splice(si, 1);
}

function fireWeapon(src, target, wpn, dmg, sx, sy, sz) {
  const tx = target.x, ty = target.y + (target.isBldg || target.isGarrison ? 0.8 : (target.def && target.def.air ? 0 : 0.4)), tz = target.z;
  const vet = src.isUnit ? (src.vet || 0) : 0;
  const team = G.teams[src.team];
  const upg = team ? team.upgrades : {};
  let effWpn = wpn;
  let vDmg = dmg * (1 + vet * 0.15);

  // Transform weapons visibly when faction Tech Upgrades are researched!
  if (upg.gdi_railgun && (src.type === 'gdi_predator' || src.type === 'gdi_mammoth' || (src.isBldg && src.type === 'turret2' && src.faction === 'gdi'))) {
    effWpn = 'railgun'; vDmg *= 1.35;
  }
  if (upg.nod_laser && (src.type === 'nod_scorpion' || src.type === 'nod_venom' || src.type === 'nod_bike')) {
    effWpn = 'laser'; vDmg *= 1.35;
  }
  const tibMiss = !!(upg.nod_tibmiss && (src.type === 'nod_rocket' || src.type === 'nod_stealth' || src.type === 'nod_bike'));
  if (tibMiss) vDmg *= 1.30;
  if (upg.scrin_plasma && (src.type === 'scrin_seeker' || src.type === 'scrin_shock' || src.type === 'scrin_stormrider' || src.type === 'scrin_hexapod')) {
    vDmg *= 1.35;
  }

  // Firing briefly reveals cloaked stealth units & triggers turret/hull recoil!
  if (src.isUnit) {
    if (src.cloaked || src.def.stealth) src.revealT = Math.max(src.revealT, 2.2);
    if (src.def.turret || src.def.armor !== 'inf') src.recoil = 1.0;
  }

  const attId = src.isUnit ? src.id : 0;
  const heroic = vet >= 3;

  if (effWpn === 'bullet') {
    fxBeam(sx, sy, sz, tx + rr(-0.2, 0.2), ty + rr(-0.15, 0.15), tz + rr(-0.2, 0.2), heroic ? 0.06 : 0.04, heroic ? 0xff5a28 : (src.faction === 'scrin' ? 0x68f4ff : 0xffd87a), 0.09, heroic);
    fxTimed(sx, sy, sz, 0.12, 0.35, 2.2, heroic ? 0.9 : 1.7, heroic ? 0.25 : 0.6, 0.9, 0.09);
    damageEntity(target, vDmg, effWpn, src.team, attId, sx, sz);
    sfx('rifle', sx, sz, 0.35);
  } else if (effWpn === 'marv') {
    // GDI MARV Triple Heavy Sonic-Rail Salvo + Shockwave Splash!
    const perpX = Math.cos(src.turYaw || 0) * 0.45, perpZ = -Math.sin(src.turYaw || 0) * 0.45;
    for (const m of [-1, 0, 1]) {
      fxBeam(sx + perpX * m, sy + 0.55, sz + perpZ * m, tx + rr(-0.35, 0.35), ty, tz + rr(-0.35, 0.35), 0.19, 0x68e4ff, 0.36, true);
    }
    fxTimed(tx, ty + 0.2, tz, 0.5, 4.4, 0.4, 2.1, 2.9, 0.95, 0.36, 1, 1);
    lightFlash(tx, ty + 0.5, tz, 0x58dcff, 400, 0.34, 18);
    for (const o of G.units) if (!o.dead && isEnemy(o.team, src.team) && dist2(o.x, o.z, tx, tz) < 3.4 * 3.4) damageEntity(o, vDmg * 0.55, 'marv', src.team, attId, sx, sz);
    damageEntity(target, vDmg * 0.65, 'marv', src.team, attId, sx, sz);
    sfx('sonic', sx, sz, 0.95);
  } else if (effWpn === 'redeemer') {
    // Nod Redeemer Triple Obelisk-of-Light Thermal Sweep!
    const perpX = Math.cos(src.turYaw || 0) * 0.65, perpZ = -Math.sin(src.turYaw || 0) * 0.65;
    for (const m of [-1, 0, 1]) {
      fxBeam(sx + perpX * m, sy + 1.15, sz + perpZ * m, tx + rr(-0.3, 0.3), ty, tz + rr(-0.3, 0.3), 0.21, 0xff2234, 0.44, true);
    }
    fxTimed(tx, ty + 0.25, tz, 0.5, 4.0, 2.9, 0.35, 0.25, 0.95, 0.38, 1, 1);
    lightFlash(tx, ty + 0.6, tz, 0xff2234, 440, 0.38, 18);
    for (const o of G.units) if (!o.dead && isEnemy(o.team, src.team) && dist2(o.x, o.z, tx, tz) < 3.2 * 3.2) damageEntity(o, vDmg * 0.52, 'redeemer', src.team, attId, sx, sz);
    damageEntity(target, vDmg * 0.68, 'redeemer', src.team, attId, sx, sz);
    sfx('obelisk', sx, sz, 0.95);
  } else if (effWpn === 'hexapod') {
    // Scrin Eradicator Hexapod Quad Plasma Disc Barrage + Lightning Arc!
    const perpX = Math.cos(src.turYaw || 0) * 0.55, perpZ = -Math.sin(src.turYaw || 0) * 0.55;
    for (const m of [-1.2, -0.4, 0.4, 1.2]) {
      fxBeam(sx + perpX * m, sy + 1.10, sz + perpZ * m, tx + rr(-0.4, 0.4), ty, tz + rr(-0.4, 0.4), 0.14, m === -0.4 || m === 0.4 ? 0x58f8ff : 0xb868ff, 0.36, true);
    }
    fxTimed(tx, ty + 0.25, tz, 0.5, 4.2, 1.6, 0.6, 2.9, 0.95, 0.36, 1, 1);
    lightFlash(tx, ty + 0.6, tz, 0xb868ff, 420, 0.36, 18);
    for (const o of G.units) if (!o.dead && isEnemy(o.team, src.team) && dist2(o.x, o.z, tx, tz) < 3.2 * 3.2) damageEntity(o, vDmg * 0.52, 'hexapod', src.team, attId, sx, sz);
    damageEntity(target, vDmg * 0.68, 'hexapod', src.team, attId, sx, sz);
    sfx('plasma', sx, sz, 0.95);
  } else if (effWpn === 'railgun') {
    // Piercing blue-white GDI Railgun beam + spiral ring!
    fxBeam(sx, sy, sz, tx, ty, tz, src.type === 'gdi_mammoth' ? 0.18 : 0.12, heroic ? 0x90f4ff : 0x58c8ff, 0.26, true);
    lightFlash(tx, ty + 0.3, tz, 0x60d8ff, 200, 0.22, 14);
    fxTimed(tx, ty + 0.15, tz, 0.3, 1.8, 0.4, 1.8, 2.9, 0.95, 0.24, 1, 1);
    damageEntity(target, vDmg, effWpn, src.team, attId, sx, sz);
    sfx('railgun', sx, sz, 0.68);
  } else if (effWpn === 'laser' || effWpn === 'avatar') {
    const isAv = effWpn === 'avatar';
    fxBeam(sx, sy, sz, tx, ty, tz, isAv ? 0.18 : (heroic ? 0.11 : 0.085), src.faction === 'scrin' ? 0x48f2ff : 0xff2838, isAv ? 0.34 : 0.22, true);
    lightFlash(tx, ty + 0.3, tz, src.faction === 'scrin' ? 0x48f2ff : 0xff2838, isAv ? 260 : 120, 0.22, 12);
    damageEntity(target, vDmg, effWpn, src.team, attId, sx, sz);
    sfx(isAv ? 'obelisk' : 'laser', sx, sz, isAv ? 0.72 : 0.55);
  } else if (effWpn === 'plasma' || effWpn === 'tripod') {
    // Glowing Scrin alien plasma beam / tri-tendril discharge!
    const isTri = effWpn === 'tripod';
    const col = upg.scrin_plasma ? 0x68f8ff : 0xa860ff;
    fxBeam(sx, sy, sz, tx, ty, tz, isTri ? 0.16 : 0.10, col, isTri ? 0.32 : 0.22, true);
    if (isTri) {
      fxBeam(sx + 0.35, sy, sz, tx + rr(-0.3, 0.3), ty, tz + rr(-0.3, 0.3), 0.10, 0x48f2ff, 0.28, true);
      fxBeam(sx - 0.35, sy, sz, tx + rr(-0.3, 0.3), ty, tz + rr(-0.3, 0.3), 0.10, 0x48f2ff, 0.28, true);
    }
    lightFlash(tx, ty + 0.35, tz, col, isTri ? 280 : 140, 0.22, 14);
    damageEntity(target, vDmg, effWpn, src.team, attId, sx, sz);
    sfx('plasma', sx, sz, isTri ? 0.75 : 0.52);
  } else if (effWpn === 'storm') {
    // Scrin Storm Column calls crackling lightning!
    fxLightning(tx, tz, 0x9868ff);
    for (const u of G.units) if (!u.dead && isEnemy(u.team, src.team) && dist2(u.x, u.z, tx, tz) < 5.5) damageEntity(u, vDmg * 0.7, 'storm', src.team, attId, sx, sz);
    damageEntity(target, vDmg * 0.55, 'storm', src.team, attId, sx, sz);
  } else if (effWpn === 'obelisk') {
    fxBeam(sx, sy, sz, tx, ty, tz, 0.22, 0xff1e2c, 0.46, true);
    lightFlash(sx, sy, sz, 0xff2030, 320, 0.4, 18);
    lightFlash(tx, ty + 0.4, tz, 0xff2030, 380, 0.45, 18);
    fxTimed(tx, ty + 0.2, tz, 0.4, 2.2, 2.8, 0.3, 0.3, 1.0, 0.32);
    damageEntity(target, vDmg, effWpn, src.team, attId, sx, sz);
    sfx('obelisk', sx, sz, 0.95);
  } else if (effWpn === 'sonic') {
    fxBeam(sx, sy, sz, tx, ty, tz, 0.28, 0x48d8ff, 0.38, true);
    fxTimed(tx, ty + 0.2, tz, 0.5, 3.2, 0.4, 1.9, 2.8, 0.9, 0.36, 1, 1);
    lightFlash(tx, ty + 0.4, tz, 0x48d8ff, 340, 0.35, 18);
    for (const u of G.units) if (!u.dead && isEnemy(u.team, src.team) && !u.def.air && dist2(u.x, u.z, tx, tz) < 5.5) damageEntity(u, vDmg * 0.8, effWpn, src.team, attId, sx, sz);
    damageEntity(target, vDmg * 0.4, effWpn, src.team, attId, sx, sz);
    sfx('sonic', sx, sz, 0.85);
  } else if (effWpn === 'flame') {
    const dx = tx - sx, dz = tz - sz, d = Math.hypot(dx, dz) || 1;
    for (let k = 0; k < 5; k++) {
      const sp = rr(6, 10.5);
      fxPart(sx, sy, sz, (dx / d) * sp + rr(-1.1, 1.1), rr(0.3, 1.6), (dz / d) * sp + rr(-1.1, 1.1), rr(0.35, 0.65), rr(0.38, 0.72), 2.8, rr(0.8, 1.5), 0.15, { grav: -1.2, drag: 1.4 });
    }
    lightFlash(tx, ty + 0.5, tz, 0xff6a1c, 180, 0.25, 12);
    for (const u of G.units) if (!u.dead && isEnemy(u.team, src.team) && !u.def.air && dist2(u.x, u.z, tx, tz) < 4.5) damageEntity(u, vDmg * 0.65, effWpn, src.team, attId, sx, sz);
    damageEntity(target, vDmg * 0.5, effWpn, src.team, attId, sx, sz);
    sfx('flame', sx, sz, 0.5);
  } else {
    if (heroic && effWpn === 'mammoth') fxBeam(sx, sy, sz, tx, ty, tz, 0.14, 0x70e4ff, 0.24, true);
    const isRocket = effWpn === 'rocket';
    const isArt = effWpn === 'artillery';
    const isMam = effWpn === 'mammoth';
    const spd = isArt ? 14.5 : (isRocket ? 13.5 : 18.5);
    const shots = isArt ? 3 : 1;
    for (let k = 0; k < shots; k++) {
      const ox = isArt ? rr(-1.1, 1.1) : 0, oz = isArt ? rr(-1.1, 1.1) : 0;
      G.projs.push({
        x: sx + ox * 0.2, y: sy + (isArt ? 0.5 : 0), z: sz + oz * 0.2,
        sx, sz, tx: tx + ox, ty, tz: tz + oz, targetId: target.id, team: src.team, attackerId: attId,
        wpn: effWpn, dmg: isArt ? vDmg * 0.45 : vDmg,
        spd, isRocket: isRocket || (isMam && target.def && target.def.air),
        splash: isArt ? 2.4 : (tibMiss ? 1.6 : (isMam ? 1.8 : (effWpn === 'cannon' ? 0.9 : 0.6))),
        heroic, tibMiss, arc: isArt ? 4.2 : 0, t: 0, totalT: Math.max(0.25, Math.hypot(tx - sx, tz - sz) / spd),
      });
    }
    lightFlash(sx, sy + 0.2, sz, tibMiss ? 0x48ff78 : (heroic ? 0xff6830 : 0xffb048), (isMam || isArt) ? 180 : 110, 0.14, 10);
    fxTimed(sx, sy, sz, 0.22, 0.68, tibMiss ? 0.4 : 2.5, tibMiss ? 2.6 : (heroic ? 0.9 : 1.6), tibMiss ? 0.6 : 0.4, 0.95, 0.12);
    sfx(isRocket ? 'rocket' : 'cannon', sx, sz, (isMam || isArt) ? 0.82 : 0.55);
  }
}

// Superweapon Strike: Ion Cannon (GDI), Nuclear Missile (Nod), or Rift Generator (Scrin)!
function fireSuperweapon(team, x, z) {
  if (!team.superReady) return false;
  team.superReady = false; team.superCharge = 0;
  const y = G.M.heightAt(x, z);
  const kind = team.faction === 'gdi' ? 'ion' : team.faction === 'scrin' ? 'rift' : 'nuke';
  G.strikes.push({ team: team.id, kind, isIon: kind === 'ion', x, y, z, t: 0, det: false });
  const msg = kind === 'ion' ? 'ION CANNON ACTIVATED!' : kind === 'rift' ? 'RIFT GENERATOR OPENED!' : 'NUCLEAR MISSILE LAUNCHED!';
  const col = kind === 'ion' ? '#68d8ff' : kind === 'rift' ? '#c078ff' : '#64ff74';
  const voice = kind === 'ion' ? 'Ion Cannon activated.' : kind === 'rift' ? 'Rift generator activated.' : 'Nuclear missile launched.';
  evaAlert(msg, col, 'super', voice);
  return true;
}

function updateStrikes(dt) {
  for (let i = G.strikes.length - 1; i >= 0; i--) {
    const s = G.strikes[i]; s.t += dt;
    if (s.kind === 'ion') {
      if (s.t < 2.2) {
        const u = s.t / 2.2, rad = lerp(6.8, 0.25, easeInOut(u));
        for (let k = 0; k < 6; k++) {
          const a = k * TAU / 6 + s.t * 2.4;
          const bx = s.x + Math.cos(a) * rad, bz = s.z + Math.sin(a) * rad;
          fxBeam(bx, s.y + 30, bz, bx, s.y + 0.1, bz, 0.12, 0x58d4ff, 0.06, true);
        }
        fxRing(s.x, s.y, s.z, rad * 2.2, 0.4, 1.8, 2.8, 0.85, 0.08, 1);
        lightFlash(s.x, s.y + 2, s.z, 0x58d4ff, 220 + 400 * u, 0.1, 22);
      } else if (!s.det) {
        s.det = true;
        fxBeam(s.x, s.y + 38, s.z, s.x, s.y, s.z, 2.35, 0x62dcff, 1.35, true);
        lightFlash(s.x, s.y + 4, s.z, 0x80e8ff, 2800, 1.5, 55);
        FX.shake = 2.1;
        triggerShockwave(s.x, s.y, s.z, 1.4, 1.15, 0.95);
        fxScar(s.x, s.z, 9.5, [0.4, 2.0, 2.9], 55);
        fxTimed(s.x, s.y + 0.2, s.z, 1.0, 16.0, 0.5, 2.0, 3.0, 1.0, 1.1, 1, 1, 0.16);
        sfx('ionBlast', s.x, s.z, 1.3);
        const R2 = 9.0 * 9.0;
        for (const u of G.units) if (!u.dead && dist2(u.x, u.z, s.x, s.z) < R2) damageEntity(u, 1100, 'sonic', s.team);
        for (const b of G.buildings) if (!b.dead && dist2(b.x, b.z, s.x, s.z) < R2) damageEntity(b, 1450, 'sonic', s.team);
      }
      if (s.t > 3.8) swapRemove(G.strikes, i);
    } else if (s.kind === 'rift') {
      // SCRIN RIFT GENERATOR: Swirling purple gravitational vortex pulling units inward!
      if (s.t < 2.8) {
        const u = s.t / 2.8;
        const rad = lerp(2.2, 9.2, easeOut(u));
        fxRing(s.x, s.y + 0.15, s.z, rad * 2, 1.5, 0.5, 2.8, 0.92, 0.12, 1);
        fxRing(s.x, s.y + 0.3, s.z, rad * 1.1, 0.5, 2.2, 2.8, 0.95, 0.16, 0);
        fxBeam(s.x, s.y + 18, s.z, s.x, s.y, s.z, 0.6 + u * 1.2, 0xa058ff, 0.08, true);
        lightFlash(s.x, s.y + 3, s.z, 0xa860ff, 600 + 900 * u, 0.12, 30);
        // Gravitational pull + crush damage!
        for (const un of G.units) if (!un.dead && dist2(un.x, un.z, s.x, s.z) < 9.5 * 9.5) {
          const dx = s.x - un.x, dz = s.z - un.z, d = Math.hypot(dx, dz) || 1;
          un.x += (dx / d) * 3.8 * dt; un.z += (dz / d) * 3.8 * dt;
          damageEntity(un, 240 * dt, 'storm', s.team);
        }
      } else if (!s.det) {
        s.det = true;
        fxLightning(s.x, s.z, 0xc078ff);
        triggerShockwave(s.x, s.y, s.z, 1.45, 1.15, 0.9);
        fxScar(s.x, s.z, 9.8, [1.4, 0.5, 2.8], 55);
        fxTimed(s.x, s.y + 0.2, s.z, 1.5, 18.0, 1.6, 0.6, 2.9, 1.0, 1.1, 1, 1, 0.18);
        sfx('rift', s.x, s.z, 1.3);
        const R2 = 9.4 * 9.4;
        for (const un of G.units) if (!un.dead && dist2(un.x, un.z, s.x, s.z) < R2) damageEntity(un, 1200, 'storm', s.team);
        for (const b of G.buildings) if (!b.dead && dist2(b.x, b.z, s.x, s.z) < R2) damageEntity(b, 1500, 'storm', s.team);
      }
      if (s.t > 4.2) swapRemove(G.strikes, i);
    } else {
      if (s.t < 2.1) {
        const u = s.t / 2.1, my = lerp(34, s.y + 0.4, u * u);
        fxBeam(s.x, my + 2.2, s.z, s.x, my, s.z, 0.22, 0x60ff70, 0.06, true);
        fxSmoke(s.x, my + 1.8, s.z, rr(-0.4, 0.4), 0.6, rr(-0.4, 0.4), 0.7, 0.4, 1.4, 0.2, 0.35, 0.2, 0.55);
        fxRing(s.x, s.y, s.z, lerp(11, 2.5, u), 0.4, 2.4, 0.6, 0.9, 0.08, 1);
      } else if (!s.det) {
        s.det = true;
        fxExplosion(s.x, s.y, s.z, 2.8, true);
        fxTimed(s.x, s.y + 0.2, s.z, 1.0, 18.0, 0.6, 2.8, 0.7, 1.0, 1.3, 1, 1, 0.18);
        for (let k = 0; k < 18; k++) {
          fxSmoke(s.x + rr(-1.4, 1.4), s.y + 0.8 + k * 0.45, s.z + rr(-1.4, 1.4), rr(-0.5, 0.5), rr(2.2, 4.2), rr(-0.5, 0.5), rr(2.5, 4.0), 1.2, 4.2, 0.16, 0.28, 0.14, 0.75);
        }
        sfx('nukeBlast', s.x, s.z, 1.3);
        const R2 = 9.8 * 9.8;
        for (const u of G.units) if (!u.dead && dist2(u.x, u.z, s.x, s.z) < R2) damageEntity(u, 1200, 'flame', s.team);
        for (const b of G.buildings) if (!b.dead && dist2(b.x, b.z, s.x, s.z) < R2) damageEntity(b, 1550, 'flame', s.team);
      }
      if (s.t > 4.2) swapRemove(G.strikes, i);
    }
  }
  // Active Scrin Ion Storms (support power)
  for (let i = G.storms.length - 1; i >= 0; i--) {
    const st = G.storms[i]; st.t -= dt; st.zapT -= dt;
    if (st.zapT <= 0) {
      st.zapT = 0.62;
      const zx = st.x + rr(-st.r * 0.7, st.r * 0.7), zz = st.z + rr(-st.r * 0.7, st.r * 0.7);
      fxLightning(zx, zz, 0xa868ff);
      for (const u of G.units) if (!u.dead && isEnemy(u.team, st.team) && dist2(u.x, u.z, zx, zz) < 4.5 * 4.5) damageEntity(u, 95, 'storm', st.team);
      for (const b of G.buildings) if (!b.dead && isEnemy(b.team, st.team) && dist2(b.x, b.z, zx, zz) < 4.5 * 4.5) damageEntity(b, 80, 'storm', st.team);
    }
    if (st.t <= 0) swapRemove(G.storms, i);
  }
  // Decay Radar Scans
  for (let i = G.scans.length - 1; i >= 0; i--) {
    G.scans[i].t -= dt;
    if (G.scans[i].t <= 0) swapRemove(G.scans, i);
  }
}

function findEntityById(id) {
  if (!id) return null;
  for (const u of G.units) if (u.id === id && !u.dead) return u;
  for (const b of G.buildings) if (b.id === id && !b.dead) return b;
  for (const g of G.garrisons) if (g.id === id && !g.dead) return g;
  return null;
}

function issueMove(units, tx, tz, attackMove = false, reverse = false) {
  const n = units.length; if (!n) return;
  const cols = Math.ceil(Math.sqrt(n));
  for (let i = 0; i < n; i++) {
    const u = units[i];
    const ox = ((i % cols) - (cols - 1) * 0.5) * (u.rad * 2.4);
    const oz = (Math.floor(i / cols) - Math.floor((n - 1) / cols) * 0.5) * (u.rad * 2.4);
    const gx = clamp(tx + ox, -MAP_H + 2, MAP_H - 2), gz = clamp(tz + oz, -MAP_H + 2, MAP_H - 2);
    u.order = attackMove ? 'attackMove' : 'move';
    u.reverse = !!(reverse && !u.def.air && u.def.armor !== 'inf');
    u.targetId = null; u.garrisonTargetId = null; u.moveX = gx; u.moveZ = gz;
    u.path = u.def.air ? [[gx, gz]] : G.M.findPath(u.x, u.z, gx, gz);
    if (u.def.harv) u.harvState = 'hold';
  }
}

function issueAttack(units, target) {
  for (const u of units) {
    if (u.def.harv) continue;
    if (u.def.engineer) {
      if (target.isBldg) {
        u.order = 'capture'; u.targetId = target.id; u.reverse = false;
        u.path = G.M.findPath(u.x, u.z, target.x, target.z);
      }
      continue;
    }
    if (target.def && target.def.air && !u.def.vsAir) continue;
    u.order = 'attack'; u.targetId = target.id; u.reverse = false; u.garrisonTargetId = null;
    u.path = u.def.air ? [[target.x, target.z]] : G.M.findPath(u.x, u.z, target.x, target.z);
  }
}

function issueHarvest(units, tibNode) {
  for (const u of units) {
    if (!u.def.harv) continue;
    u.order = 'idle'; u.harvNode = tibNode; u.harvState = 'toNode'; u.reverse = false;
    u.path = G.M.findPath(u.x, u.z, tibNode.x, tibNode.z);
  }
}

// AUTO-PARALLEL PRODUCTION + PRIMARY BUILDING + TECH UPGRADES + SUPPORT COOLDOWNS!
function updateProduction(team, dt) {
  const spd = team.lowPow ? 0.5 : 1.0;
  // Support Power cooldowns
  for (const k in team.powCd) if (team.powCd[k] > 0) team.powCd[k] = Math.max(0, team.powCd[k] - dt * spd);

  let anyStalled = false;
  const stepPaid = (q) => {
    const stepProg = (dt * spd) / q.time;
    const remCost = Math.max(0, q.cost - q.paid);
    const needCost = Math.min(remCost, q.cost * stepProg);
    if (remCost <= 0.5 || team.credits >= needCost) {
      team.credits = Math.max(0, team.credits - needCost);
      q.paid += needCost;
      q.prog = sat(q.prog + stepProg);
      q.stalled = false;
      return true;
    }
    if (team.credits > 0.01 && needCost > 0) {
      const frac = team.credits / needCost;
      q.paid += team.credits;
      team.credits = 0;
      q.prog = sat(q.prog + stepProg * frac);
      q.stalled = q.prog < 1;
      if (q.stalled) anyStalled = true;
      return true;
    }
    q.stalled = true;
    anyStalled = true;
    return false;
  };

  // Building & Defense slots
  for (const slot of ['qBldg', 'qDef']) {
    const q = team[slot]; if (!q || q.ready) continue;
    if (stepPaid(q) && q.prog >= 1) {
      q.ready = true; q.stalled = false;
      if (team.id === G.myTeam) {
        evaAlert((BDEF[q.type][team.faction] || BDEF[q.type].gdi).name + ' ready — place in base', '#56f088', 'ready', 'Construction complete.');
      }
    }
  }

  // Tech Upgrade Research
  if (team.qUpg && hasBuilding(team.id, 'tech')) {
    const uq = team.qUpg;
    if (stepPaid(uq) && uq.prog >= 1) {
      const doneId = uq.id; team.qUpg = null;
      applyUpgradeComplete(team, doneId);
    }
  }

  // AUTO-PARALLEL Infantry & Vehicle Production across ALL active Barracks / War Factories!
  for (const [qName, prodType] of [['qInf', 'barracks'], ['qVeh', 'factory']]) {
    const q = team[qName]; if (!q.length) continue;
    const producers = getProducers(team.id, prodType);
    if (!producers.length) continue;

    // Keep track of which producers are already assigned to an item in q
    const validIds = new Set(producers.map(p => p.id));
    const usedIds = new Set();
    for (const it of q) {
      if (it.prodId && validIds.has(it.prodId) && !usedIds.has(it.prodId)) usedIds.add(it.prodId);
      else { it.prodId = null; it.stalled = false; }
    }
    // Assign idle producers (starting with PRIMARY!) to unassigned items in queue
    for (const p of producers) {
      if (usedIds.has(p.id)) continue;
      const nextItem = q.find(it => !it.prodId);
      if (!nextItem) break;
      nextItem.prodId = p.id;
      usedIds.add(p.id);
    }

    // Advance every assigned item simultaneously in parallel!
    for (let i = q.length - 1; i >= 0; i--) {
      const item = q[i];
      if (!item.prodId) continue;
      const prod = producers.find(p => p.id === item.prodId);
      if (!prod) { item.prodId = null; continue; }
      if (stepPaid(item) && item.prog >= 1) {
        q.splice(i, 1);
        const dU = UDEF[item.type];
        const uRad = dU ? dU.rad : 0.8;
        const dirX = prod.rallyX - prod.x, dirZ = prod.rallyZ - prod.z;
        const dl = Math.hypot(dirX, dirZ) || 1;
        const exitDist = prod.rad + Math.max(1.35, uRad + 0.65);
        const prefX = clamp(prod.x + (dirX / dl) * exitDist, -MAP_H + 2, MAP_H - 2);
        const prefZ = clamp(prod.z + (dirZ / dl) * exitDist, -MAP_H + 2, MAP_H - 2);
        const [sx, sz] = (!dU || !dU.air) && G.M.findFreeSpot ? G.M.findFreeSpot(prefX, prefZ, 8, G.units, uRad) : [prefX, prefZ];
        const u = spawnUnit(team.id, item.type, sx, sz);
        if (u && !u.def.harv) {
          const rawRx = prod.rallyX + rr(-1.5, 1.5), rawRz = prod.rallyZ + rr(-1.5, 1.5);
          const [gx, gz] = !u.def.air && G.M.findFreeSpot ? G.M.findFreeSpot(rawRx, rawRz, 6, G.units, uRad) : [rawRx, rawRz];
          issueMove([u], gx, gz, true);
        }
        if (team.id === G.myTeam) {
          if (dU.epic) evaAlert(dU.name.toUpperCase() + ' EPIC UNIT ONLINE!', factionHex(team.faction), 'super', 'Epic unit deployed.');
          else if (dU.hero) evaAlert(dU.name + ' deployed!', '#ffd84a', 'upgrade', 'Commando ready.');
          else evaAlert(dU.name + ' ready', '#74e0ff', 'ready');
          if (item.type === 'gdi_mammoth' || item.type === 'gdi_marv') AU.bark('gdi', 'mammoth');
          else if (item.type === 'gdi_jugg') AU.bark('gdi', 'jugg');
          else if (item.type === 'gdi_zone' || item.type === 'gdi_commando') AU.bark('gdi', 'zone');
          else if (item.type === 'nod_avatar' || item.type === 'nod_redeemer') AU.bark('nod', 'avatar');
          else if (item.type === 'nod_stealth' || item.type === 'nod_commando') AU.bark('nod', 'stealth');
          else if (item.type === 'scrin_tripod' || item.type === 'scrin_hexapod') AU.bark('scrin', 'tripod');
          else if (!dU.epic && !dU.hero) AU.speak('Unit ready.', 'unit_ready', 4.5);
        }
      }
    }
  }

  // Helpful EVA alert when production pauses at $0 credits (rate-limited so it never spams!)
  if (anyStalled && team.id === G.myTeam && G.phase === 'play') {
    if (!team._lowFundsT || G.t - team._lowFundsT > 14) {
      team._lowFundsT = G.t;
      evaAlert('INSUFFICIENT FUNDS · Waiting for Tiberium', '#ff6454', 'alert', 'Insufficient funds.');
    }
  }

  // Classic C&C anti-softlock: if a team has a Refinery, 0 Harvesters, and <$1100, deploy a free emergency Harvester after 10s!
  const ref = G.buildings.find(b => !b.dead && b.team === team.id && b.type === 'refinery' && b.unfold >= 0.95);
  const harvCount = G.units.filter(u => !u.dead && u.team === team.id && u.def.harv).length;
  const harvQueued = team.qVeh.some(it => UDEF[it.type] && UDEF[it.type].harv);
  if (ref && harvCount === 0 && !harvQueued && team.credits < 1100) {
    team.freeHarvT = (team.freeHarvT || 0) + dt;
    if (team.freeHarvT >= 10) {
      team.freeHarvT = 0;
      const hType = team.faction + '_harv';
      const rawHx = clamp(ref.x + (ref.x < 0 ? 3.2 : -3.2), -MAP_H + 2, MAP_H - 2);
      const rawHz = clamp(ref.z + (ref.z > 0 ? -3.2 : 3.2), -MAP_H + 2, MAP_H - 2);
      const [hx, hz] = G.M.findFreeSpot ? G.M.findFreeSpot(rawHx, rawHz, 6, G.units, 0.85) : [rawHx, rawHz];
      const harv = spawnUnit(team.id, hType, hx, hz);
      if (harv) harv.harvState = 'seek';
      if (team.id === G.myTeam && G.phase === 'play') evaAlert('Emergency Harvester deployed!', '#56ff88', 'ready', 'Harvester deployed.');
    }
  } else {
    team.freeHarvT = 0;
  }

  // Superweapon charging
  const hasSuper = hasBuilding(team.id, 'super');
  if (hasSuper && !team.lowPow && !team.superReady) {
    team.superCharge += dt;
    if (team.superCharge >= team.superMax) {
      team.superCharge = team.superMax; team.superReady = true;
      if (team.id === G.myTeam) {
        const lbl = team.faction === 'gdi' ? 'ION CANNON READY!' : team.faction === 'scrin' ? 'RIFT GENERATOR READY!' : 'NUCLEAR MISSILE READY!';
        const col = team.faction === 'gdi' ? '#68e8ff' : team.faction === 'scrin' ? '#c880ff' : '#68ff80';
        const vc = team.faction === 'gdi' ? 'Ion Cannon ready.' : team.faction === 'scrin' ? 'Rift generator ready.' : 'Nuclear missile ready.';
        evaAlert(lbl, col, 'super', vc);
      }
    }
  }
  team.creditsShown = damp(team.creditsShown, team.credits, 9, dt);
}

// Stealth Detection & Fog of War
function isDetected(u) {
  if (!u || (!u.cloaked && !u.def.stealth && u.cloakT <= 0)) return true;
  if (u.revealT > 0) return true;
  // Check enemy detectors & close proximity
  for (const o of G.units) {
    if (o.dead || !isEnemy(o.team, u.team)) continue;
    const dr = o.def.detect ? 10.5 : 3.4;
    if (dist2(o.x, o.z, u.x, u.z) < dr * dr) return true;
  }
  for (const b of G.buildings) {
    if (b.dead || !isEnemy(b.team, u.team)) continue;
    const dr = b.detect ? 11.5 : 4.2;
    if (dist2(b.x, b.z, u.x, u.z) < dr * dr) return true;
  }
  for (const sc of G.scans) {
    if (isEnemy(sc.team, u.team) && dist2(sc.x, sc.z, u.x, u.z) < sc.r * sc.r) return true;
  }
  return false;
}

function isVisibleAt(x, z) {
  if (!G.fogEnabled || G.phase !== 'play') return true;
  const [gx, gz] = G.M.toCell(x, z);
  return G.fog[gz * MAP_N + gx] >= 2;
}
function isExploredAt(x, z) {
  if (!G.fogEnabled || G.phase !== 'play') return true;
  const [gx, gz] = G.M.toCell(x, z);
  return G.fog[gz * MAP_N + gx] >= 1;
}
function isEntityVisibleToPlayer(ent) {
  if (!ent || ent.dead) return false;
  if (ent.isGarrison) return true;
  if (isAlly(ent.team, G.myTeam)) return true;
  if (ent.isBldg) return isExploredAt(ent.x, ent.z);
  if (!isVisibleAt(ent.x, ent.z)) return false;
  if ((ent.cloaked || ent.cloakT > 0) && !isDetected(ent)) return false;
  return true;
}

function updateFog(dt) {
  if (!G.M || !G.M.fogMesh) return;
  const active = G.fogEnabled && G.phase === 'play';
  G.M.fogMesh.visible = active;
  if (!active) return;
  G._fogT -= dt;
  if (G._fogT > 0) return;
  G._fogT = 0.14;

  const fog = G.fog;
  // Downgrade currently-visible (2) -> explored (1)
  for (let i = 0; i < fog.length; i++) if (fog[i] === 2) fog[i] = 1;

  const reveal = (wx, wz, rad) => {
    const [cx, cz] = G.M.toCell(wx, wz);
    const r = Math.ceil(rad), r2 = rad * rad;
    for (let dz = -r; dz <= r; dz++) {
      const gz = cz + dz; if (gz < 0 || gz >= MAP_N) continue;
      const row = gz * MAP_N;
      for (let dx = -r; dx <= r; dx++) {
        const gx = cx + dx; if (gx < 0 || gx >= MAP_N) continue;
        if (dx * dx + dz * dz <= r2) fog[row + gx] = 2;
      }
    }
  };

  for (const b of G.buildings) if (!b.dead && isAlly(b.team, G.myTeam)) reveal(b.x, b.z, b.type === 'tech' ? 14 : (b.type === 'cyard' || b.type === 'outpost' ? 12.5 : 10.5));
  for (const u of G.units) if (!u.dead && isAlly(u.team, G.myTeam)) reveal(u.x, u.z, u.def.air ? 12 : (u.def.detect ? 11.5 : 9.2));
  for (const sp of G.spikes) if (sp.owner >= 0 && isAlly(sp.owner, G.myTeam)) reveal(sp.x, sp.z, 8.5);
  for (const g of G.garrisons) if (!g.dead && g.owner >= 0 && isAlly(g.owner, G.myTeam)) reveal(g.x, g.z, 11.5);
  for (const sc of G.scans) if (isAlly(sc.team, G.myTeam)) reveal(sc.x, sc.z, sc.r);

  // Upload RGBA shroud texture (flip Y for PlaneGeometry UV)
  const fd = G.M.fogData;
  for (let gz = 0; gz < MAP_N; gz++) {
    const tz = MAP_N - 1 - gz;
    for (let gx = 0; gx < MAP_N; gx++) {
      const v = fog[gz * MAP_N + gx];
      const o = (tz * MAP_N + gx) * 4;
      fd[o + 3] = v === 2 ? 0 : (v === 1 ? 82 : 206);
    }
  }
  G.M.fogTex.needsUpdate = true;
}

function updateBuildings(dt) {
  G.repairDrones.length = 0;
  for (const b of G.buildings) {
    if (b.dead) continue;
    const team = G.teams[b.team];
    if (b.unfold < 1) {
      b.unfold = Math.min(1, b.unfold + dt * 1.45);
      const sy = easeOut(b.unfold);
      b.group.scale.set(0.82 + 0.18 * sy, 0.08 + 0.92 * sy, 0.82 + 0.18 * sy);
      if (rnd() < dt * 12) fxPart(b.x + rr(-1.2, 1.2), b.y + 0.4, b.z + rr(-1.2, 1.2), rr(-1, 1), rr(1.5, 3.5), rr(-1, 1), 0.35, 0.12, 2.2, 1.6, 0.5);
      if (b.unfold >= 1) recalcPower(team);
      continue;
    }
    if (b.dish && !b.lowPow) {
      if (b.type === 'cyard' && b.faction === 'gdi') b.dish.rotation.y = Math.sin(G.t * 0.55 + b.id) * 0.72;
      else b.dish.rotation.y += dt * (b.type === 'factory' ? 1.45 : 1.15);
    }
    // GDI Power Plant rising cooling-tower steam wisps!
    if (b.type === 'power' && b.faction === 'gdi' && !b.lowPow && rnd() < dt * 2.8) {
      const sy = Math.sin(b.group.rotation.y), cy = Math.cos(b.group.rotation.y);
      const side = rnd() < 0.5 ? -0.64 : 0.64;
      const sx = b.x + cy * side, sz = b.z - sy * side;
      fxSmoke(sx + rr(-0.15, 0.15), b.y + 2.35, sz + rr(-0.15, 0.15), rr(-0.18, 0.18), rr(0.85, 1.45), rr(-0.18, 0.18), rr(1.1, 1.8), 0.34, 1.15, 0.85, 0.90, 0.96, 0.24);
    }
    if (b.repair) {
      if (b.hp >= b.maxHp) b.repair = false;
      else if (team.credits > 1) {
        const heal = 75 * dt, cost = heal * 0.25;
        team.credits = Math.max(0, team.credits - cost);
        b.hp = Math.min(b.maxHp, b.hp + heal);
        if (rnd() < dt * 8) fxPart(b.x + rr(-1, 1), b.y + 1.0, b.z + rr(-1, 1), rr(-0.8, 0.8), rr(1, 2.5), rr(-0.8, 0.8), 0.3, 0.12, 0.4, 2.0, 2.6);
      }
    }
    // War Factory / Warp Sphere Visible Repair Drones!
    if (b.type === 'factory' && !b.lowPow) {
      let dronesUsed = 0;
      for (const u of G.units) {
        if (!u.dead && isAlly(u.team, b.team) && u.def.armor !== 'inf' && u.hp < u.maxHp && dist2(u.x, u.z, b.x, b.z) < 34) {
          u.hp = Math.min(u.maxHp, u.hp + 34 * dt);
          if (dronesUsed < 2) {
            const ang = G.t * 3.4 + dronesUsed * PI + u.id;
            const dx = u.x + Math.cos(ang) * 0.85, dy = u.y + 1.35 + Math.sin(G.t * 5 + u.id) * 0.12, dz = u.z + Math.sin(ang) * 0.85;
            G.repairDrones.push({ x: dx, y: dy, z: dz, ux: u.x, uy: u.y + 0.5, uz: u.z });
            if (rnd() < dt * 7) fxBeam(dx, dy - 0.05, dz, u.x, u.y + 0.45, u.z, 0.035, 0x58e4ff, 0.12, false);
            dronesUsed++;
          }
        }
      }
    }
    if (b.hp < b.maxHp * 0.45 && rnd() < dt * 4) {
      fxSmoke(b.x + rr(-0.9, 0.9), b.y + 1.1, b.z + rr(-0.9, 0.9), rr(-0.3, 0.3), rr(1.2, 2.2), rr(-0.3, 0.3), 1.4, 0.4, 1.3, 0.12, 0.12, 0.12, 0.55);
    }
    if (b.wpn && (!b.needsPow || !b.lowPow)) {
      b.cd = Math.max(0, b.cd - dt);
      let best = null, bd = b.range * b.range;
      for (const u of G.units) {
        if (u.dead || !isEnemy(u.team, b.team)) continue;
        if (u.def.air && !b.air) continue;
        if ((u.cloaked || u.cloakT > 0) && !isDetected(u)) continue;
        const d = dist2(b.x, b.z, u.x, u.z);
        if (d < bd) { bd = d; best = u; }
      }
      if (best) {
        const want = Math.atan2(best.x - b.x, best.z - b.z);
        b.turYaw = angDamp(b.turYaw, want, 8, dt);
        if (b.turret) b.turret.rotation.y = b.turYaw - b.group.rotation.y;
        if (b.wpn === 'obelisk' && b.cd < 0.85 && b.cd > 0) {
          const p = 1 - b.cd / 0.85;
          fxTimed(b.x, b.y + 4.2, b.z, 0.25 + p * 0.6, 0.5 + p * 0.8, 2.8, 0.25, 0.3, 0.9, 0.08);
          if (b.charge === 0) { b.charge = 1; sfx('obeliskCharge', b.x, b.z, 0.65); }
        }
        if (b.cd <= 0) {
          b.cd = b.rate; b.charge = 0;
          const sy = (b.wpn === 'obelisk' || b.wpn === 'storm') ? b.y + 4.2 : b.y + 1.55;
          fireWeapon(b, best, b.wpn, b.dmg, b.x, sy, b.z);
        }
      } else { b.charge = 0; }
    }
  }
}

function updateGarrisons(dt) {
  for (const g of G.garrisons) {
    if (g.dead || !g.squads.length) continue;
    g.cd = Math.max(0, g.cd - dt);
    if (g.cd > 0) continue;
    const lead = g.squads[0];
    const def = UDEF[lead.type];
    const range = def.range + 2.8;
    let best = null, bd = range * range;
    for (const u of G.units) {
      if (u.dead || !isEnemy(u.team, g.owner)) continue;
      if (u.def.air && !g.squads.some(s => UDEF[s.type].vsAir)) continue;
      if ((u.cloaked || u.cloakT > 0) && !isDetected(u)) continue;
      const d = dist2(g.x, g.z, u.x, u.z);
      if (d < bd) { bd = d; best = u; }
    }
    if (best) {
      g.cd = def.rate * (g.squads.length > 1 ? 0.62 : 0.95);
      const pseudo = { isUnit: false, team: g.owner, faction: G.teams[g.owner] ? G.teams[g.owner].faction : 'gdi', type: lead.type, vet: lead.vet };
      fireWeapon(pseudo, best, def.wpn, def.dmg * (g.squads.length > 1 ? 1.35 : 1.0), g.x + rr(-0.6, 0.6), g.y + 1.4, g.z + rr(-0.6, 0.6));
    }
  }
}

function updateHarvester(u, dt) {
  const team = G.teams[u.team];
  const findRef = () => {
    let best = null, bd = 1e9;
    for (const b of G.buildings) if (!b.dead && b.team === u.team && b.type === 'refinery' && b.unfold >= 0.95) {
      const d = dist2(u.x, u.z, b.x, b.z); if (d < bd) { bd = d; best = b; }
    }
    return best;
  };
  const findTib = () => {
    let best = null, bd = 1e9;
    for (const n of G.M.tib) if (n.amount > 15) {
      const d = dist2(u.x, u.z, n.x, n.z) * (n.blue ? 0.72 : 1.0);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  };

  if (u.harvState === 'hold') {
    if (!u.path.length) {
      u._holdT = (u._holdT || 0) + dt;
      if (u._holdT >= 4.5) { u._holdT = 0; u.harvState = 'seek'; }
    } else u._holdT = 0;
    return;
  }
  if (u.harvState === 'seek' || (!u.harvState && u.order === 'idle')) {
    if (u.cargo >= u.def.cap * 0.85) {
      const ref = findRef();
      if (ref) { u.harvRef = ref; u.harvState = 'toRef'; u.path = G.M.findPath(u.x, u.z, ref.x + (ref.x < 0 ? 2.1 : -2.1), ref.z + (ref.z > 0 ? -2.1 : 2.1)); }
    } else {
      const node = findTib();
      if (node) { u.harvNode = node; u.harvState = 'toNode'; u.path = G.M.findPath(u.x, u.z, node.x, node.z); }
    }
  } else if (u.harvState === 'toNode') {
    if (!u.harvNode || u.harvNode.amount <= 5) { u.harvState = 'seek'; return; }
    if (dist2(u.x, u.z, u.harvNode.x, u.harvNode.z) < 4.2) { u.harvState = 'mining'; u.path.length = 0; }
    else if (!u.path.length) u.path = G.M.findPath(u.x, u.z, u.harvNode.x, u.harvNode.z);
  } else if (u.harvState === 'mining') {
    const n = u.harvNode;
    if (!n || n.amount <= 1 || u.cargo >= u.def.cap) { u.harvState = 'seek'; return; }
    u.yaw = angDamp(u.yaw, Math.atan2(n.x - u.x, n.z - u.z), 6, dt);
    const take = Math.min(n.amount, (n.blue ? 155 : 115) * dt, u.def.cap - u.cargo);
    n.amount -= take; u.cargo += take; u.cargoBlue = n.blue;
    if (rnd() < dt * 10) {
      fxBeam(u.x + Math.sin(u.yaw) * 0.8, u.y + 0.45, u.z + Math.cos(u.yaw) * 0.8, n.x, n.y + 0.35, n.z, 0.06, n.blue ? 0x38d0ff : 0x38ff6c, 0.14, false);
      fxPart(n.x, n.y + 0.3, n.z, rr(-1, 1), rr(1.2, 2.8), rr(-1, 1), 0.35, 0.12, n.blue ? 0.3 : 0.4, n.blue ? 1.8 : 2.6, n.blue ? 2.8 : 0.6);
    }
  } else if (u.harvState === 'toRef') {
    if (!u.harvRef || u.harvRef.dead) { u.harvState = 'seek'; return; }
    const rx = u.harvRef.x + (u.harvRef.x < 0 ? 1.8 : -1.8), rz = u.harvRef.z + (u.harvRef.z > 0 ? -1.8 : 1.8);
    if (dist2(u.x, u.z, u.harvRef.x, u.harvRef.z) < 13.5) { u.harvState = 'unload'; u.path.length = 0; }
    else if (!u.path.length) u.path = G.M.findPath(u.x, u.z, rx, rz);
  } else if (u.harvState === 'unload') {
    if (!u.harvRef || u.harvRef.dead || u.cargo <= 0.5) {
      if (u.unloadSum >= 40 && u.team === G.myTeam && G.phase === 'play') {
        fxPopup(u.x, u.y + 1.5, u.z, '+$' + Math.round(u.unloadSum), u.cargoBlue ? '#48dcff' : '#56ff88');
        sfx('coin', u.x, u.z, 0.45);
      }
      u.unloadSum = 0; u.cargo = 0; u.harvState = 'seek'; return;
    }
    const dump = Math.min(u.cargo, 380 * dt);
    const val = dump * (u.cargoBlue ? 1.65 : 1.0);
    u.cargo -= dump; u.unloadSum = (u.unloadSum || 0) + val;
    team.credits += val; team.stats.harvested += val;
    if (rnd() < dt * 6) fxPart(u.x, u.y + 0.8, u.z, rr(-0.4, 0.4), rr(1.5, 2.8), rr(-0.4, 0.4), 0.4, 0.13, 0.5, 2.6, 0.8);
  }
}

function updateUnits(dt) {
  for (const u of G.units) {
    if (u.dead) continue;
    u.flash = Math.max(0, u.flash - dt * 5);
    u.cd = Math.max(0, u.cd - dt);
    if (u.revealT > 0) u.revealT = Math.max(0, u.revealT - dt);
    if (u.cloakT > 0) { u.cloakT = Math.max(0, u.cloakT - dt); if (u.cloakT <= 0 && !u.def.stealth) u.cloaked = false; }
    if (u.phaseT > 0) u.phaseT = Math.max(0, u.phaseT - dt);
    if (u.jumpCD > 0) u.jumpCD = Math.max(0, u.jumpCD - dt);
    if (u.specCD > 0) u.specCD = Math.max(0, u.specCD - dt);
    if (u.rageT > 0) {
      u.rageT = Math.max(0, u.rageT - dt);
      if (rnd() < dt * 5) fxPart(u.x + rr(-0.35, 0.35), u.y + 0.7, u.z + rr(-0.35, 0.35), 0, 1.5, 0, 0.35, 0.14, 2.9, 0.25, 0.3, { grav: -0.5 });
    }

    // Zone Trooper & GDI Commando Jumpjet airborne arc!
    if (u.jumpT > 0) {
      u.jumpT = Math.max(0, u.jumpT - dt);
      const p = 1 - u.jumpT / 1.05;
      u.x = lerp(u.jx0, u.jx1, p); u.z = lerp(u.jz0, u.jz1, p);
      u.y = G.M.heightAt(u.x, u.z) + Math.sin(p * PI) * 5.2;
      if (rnd() < dt * 28) fxPart(u.x, u.y - 0.1, u.z, rr(-0.4, 0.4), -2.2, rr(-0.4, 0.4), 0.28, 0.18, 0.6, 1.9, 2.9, { grav: 0 });
      continue;
    }

    // Elite & Heroic veteran self-repair + Scrin Forcefield shield regen!
    const team = G.teams[u.team];
    const hasShield = team && team.upgrades.scrin_shield && (u.type === 'scrin_devourer' || u.type === 'scrin_tripod' || u.type === 'scrin_seeker' || u.type === 'scrin_hexapod');
    if ((u.vet >= 2 || hasShield) && u.hp < u.maxHp) {
      const rate = (u.vet >= 3 ? 14 : u.vet >= 2 ? 6 : 0) + (hasShield ? 10 : 0);
      u.hp = Math.min(u.maxHp, u.hp + rate * dt);
      if (rnd() < dt * 3) fxPart(u.x + rr(-0.3, 0.3), u.y + 0.6, u.z + rr(-0.3, 0.3), 0, 1.4, 0, 0.35, 0.11, hasShield ? 0.5 : 2.6, hasShield ? 2.0 : 2.0, hasShield ? 2.9 : 0.4, { grav: -1 });
    }
    if (u.vet >= 3 && rnd() < dt * 2.5) {
      fxPart(u.x + rr(-0.35, 0.35), u.y + 0.4, u.z + rr(-0.35, 0.35), 0, 1.2, 0, 0.3, 0.09, 2.8, 2.1, 0.35, { grav: -0.5 });
    }
    // Damaged vehicle smoke & fire sparks (< 50% HP) + movement tracks & wasteland dust trails!
    if (u.def.armor !== 'inf' && u.hp < u.maxHp * 0.50 && rnd() < dt * (u.hp < u.maxHp * 0.25 ? 4.5 : 2.2)) {
      fxSmoke(u.x + rr(-0.25, 0.25), u.y + 0.55, u.z + rr(-0.25, 0.25), rr(-0.2, 0.2), rr(0.8, 1.5), rr(-0.2, 0.2), rr(0.9, 1.6), 0.26, 0.95, 0.12, 0.11, 0.11, 0.52);
      if (u.hp < u.maxHp * 0.28 && rnd() < 0.6) fxPart(u.x + rr(-0.2, 0.2), u.y + 0.45, u.z + rr(-0.2, 0.2), rr(-0.5, 0.5), rr(1.2, 2.4), rr(-0.5, 0.5), 0.38, 0.18, 2.8, 1.0, 0.18, { grav: -1 });
    }
    if (!u.def.air && u.def.armor !== 'inf' && u.moving > 0.35) {
      const isHover = u.faction === 'scrin' && u.type !== 'scrin_tripod' && u.type !== 'scrin_hexapod';
      const isWalker = u.type === 'gdi_jugg' || u.type === 'nod_avatar' || u.type === 'scrin_tripod' || u.type === 'nod_redeemer' || u.type === 'scrin_hexapod';
      u._trkT = (u._trkT || 0) - dt;
      if (u._trkT <= 0) {
        u._trkT = isWalker ? 0.42 : 0.26;
        if (!isHover && !isWalker && typeof fxTrack === 'function') fxTrack(u.x, u.z, u.yaw, u.rad * 1.45, u.rad * 1.35);
        if (rnd() < 0.72) {
          const dc = G.M ? G.M.zone.dustCol : [0.55, 0.48, 0.38];
          fxSmoke(u.x - Math.sin(u.yaw) * u.rad * 0.8 + rr(-0.2, 0.2), u.y + 0.16, u.z - Math.cos(u.yaw) * u.rad * 0.8 + rr(-0.2, 0.2), rr(-0.3, 0.3), rr(0.35, 0.75), rr(-0.3, 0.3), rr(0.55, 0.95), 0.22 * u.rad, 0.85 * u.rad, dc[0], dc[1], dc[2], 0.26);
        }
      }
    }

    if (u.def.harv) updateHarvester(u, dt);

    // GDI MARV Rolling Tiberium Reclamation Vacuum (instantly harvests crystals it drives over!)
    if (u.def.marvHarv && G.M && team) {
      for (const n of G.M.tib) {
        if (n.amount > 10 && dist2(u.x, u.z, n.x, n.z) < 3.6 * 3.6) {
          const take = Math.min(n.amount, 85 * dt);
          n.amount -= take;
          const val = take * (n.blue ? 1.65 : 1.0);
          team.credits += val; team.stats.harvested += val;
          u.marvSum = (u.marvSum || 0) + val;
          if (rnd() < dt * 8) fxPart(n.x, n.y + 0.4, n.z, (u.x - n.x) * 2.2, 1.4, (u.z - n.z) * 2.2, 0.35, 0.14, n.blue ? 0.35 : 0.45, n.blue ? 1.9 : 2.8, n.blue ? 2.9 : 0.8);
          if (u.marvSum >= 120) {
            if (u.team === G.myTeam) fxPopup(u.x, u.y + 2.4, u.z, '+$' + Math.round(u.marvSum), n.blue ? '#48dcff' : '#56ff88');
            u.marvSum = 0;
          }
          break;
        }
      }
    }

    // Entering garrisonable building
    if (u.order === 'garrison' && u.garrisonTargetId) {
      const g = G.garrisons.find(x => x.id === u.garrisonTargetId && !x.dead);
      if (!g || (g.owner >= 0 && isEnemy(g.owner, u.team)) || g.squads.length >= 2) {
        u.order = 'idle'; u.garrisonTargetId = null;
      } else if (dist2(u.x, u.z, g.x, g.z) < 3.4 * 3.4) {
        g.owner = u.team; g.team = u.team;
        g.squads.push({ type: u.type, team: u.team, hp: u.hp, vet: u.vet, kills: u.kills });
        u.dead = true;
        const si = G.sel.indexOf(u.id); if (si >= 0) G.sel.splice(si, 1);
        fxTimed(g.x, g.y + 0.4, g.z, 0.6, 3.2, 0.4, 2.4, 1.2, 0.9, 0.45, 1, 1);
        if (u.team === G.myTeam) evaAlert('Structure garrisoned (' + g.squads.length + '/2)', '#56ff88', 'click');
        continue;
      }
    }

    // Engineer / Saboteur / Assimilator capture or instant repair!
    if (u.def.engineer && u.order === 'capture' && u.targetId) {
      const tb = findEntityById(u.targetId);
      if (!tb || !tb.isBldg) { u.order = 'idle'; u.targetId = null; }
      else if (dist2(u.x, u.z, tb.x, tb.z) < (tb.rad + 1.8) * (tb.rad + 1.8)) {
        if (isEnemy(u.team, tb.team)) captureBuilding(u, tb);
        else if (tb.hp < tb.maxHp) {
          tb.hp = tb.maxHp; u.dead = true;
          fxPopup(tb.x, tb.y + 2.2, tb.z, 'REPAIRED 100%!', '#58d8ff');
          sfx('capture', tb.x, tb.z, 0.8);
        }
        continue;
      }
    }

    // Acquire target if combat unit (Berserk units from Redeemer Rage fire at ANY nearest unit!)
    const raged = u.rageT > 0;
    let target = u.targetId ? findEntityById(u.targetId) : null;
    if (target && !u.def.engineer && !raged && (target.isGarrison ? (target.owner < 0 || isAlly(target.owner, u.team)) : isAlly(target.team, u.team))) {
      target = null; u.targetId = null;
    }
    if (target && target.isUnit && (target.cloaked || target.cloakT > 0) && !isDetected(target)) { target = null; u.targetId = null; }
    if (!u.def.harv && !u.def.engineer && !u.def.deploy && (!target || raged) && (raged || u.order === 'idle' || u.order === 'attackMove' || u.order === 'attack')) {
      let best = null, bd = (u.def.range + 4.5) * (u.def.range + 4.5);
      for (const o of G.units) {
        if (o === u || o.dead) continue;
        if (!raged && !isEnemy(o.team, u.team)) continue;
        if (o.def.air && !u.def.vsAir) continue;
        if (!raged && (o.cloaked || o.cloakT > 0) && !isDetected(o)) continue;
        const d = dist2(u.x, u.z, o.x, o.z);
        if (d < bd) { bd = d; best = o; }
      }
      if (!best && !raged) {
        for (const g of G.garrisons) {
          if (g.dead || g.owner < 0 || !isEnemy(g.owner, u.team)) continue;
          const d = dist2(u.x, u.z, g.x, g.z);
          if (d < bd) { bd = d; best = g; }
        }
      }
      if (!best && !raged) {
        for (const b of G.buildings) {
          if (b.dead || !isEnemy(b.team, u.team)) continue;
          const d = dist2(u.x, u.z, b.x, b.z);
          if (d < bd) { bd = d; best = b; }
        }
      }
      if (best) target = best;
    }

    // Combat check (includes Commando C4 Instant Building Demolition!)
    let inRange = false;
    if (target && !u.def.harv && !u.def.engineer && !u.def.deploy) {
      if (u.def.c4 && target.isBldg && isEnemy(target.team, u.team)) {
        const c4R = target.rad + 2.1;
        if (dist2(u.x, u.z, target.x, target.z) <= c4R * c4R) {
          inRange = true;
          u.yaw = u.turYaw = angDamp(u.yaw, Math.atan2(target.x - u.x, target.z - u.z), 12, dt);
          if (u.cd <= 0) {
            u.cd = 2.6;
            if (u.cloaked || u.def.stealth) u.revealT = Math.max(u.revealT, 2.5);
            fxExplosion(target.x, target.y + 1.2, target.z, 1.55);
            triggerShockwave(target.x, target.z, 7.5, 1.2, 0xff9638);
            fxPopup(target.x, target.y + 2.6, target.z, 'C4 DETONATED!', '#ff9638');
            sfx('boom', target.x, target.z, 1.0);
            if (u.team === G.myTeam) evaAlert('Commando C4 destroyed ' + target.name + '!', '#ffaa48', null);
            damageEntity(target, 2600, 'sonic', u.team, u.id, u.x, u.z);
            u.targetId = null;
          }
        } else if (u.order === 'attack' && (!u.path.length || rnd() < dt * 1.4)) {
          u.path = G.M.findPath(u.x, u.z, target.x, target.z);
        }
      } else {
        const effR = u.def.range + ((target.isBldg || target.isGarrison) ? target.rad * 0.8 : target.rad * 0.5);
        const d2 = dist2(u.x, u.z, target.x, target.z);
        if (d2 <= effR * effR) {
          inRange = true;
          const want = Math.atan2(target.x - u.x, target.z - u.z);
          if (u.def.turret) u.turYaw = angDamp(u.turYaw, want, 9, dt);
          else u.yaw = u.turYaw = angDamp(u.yaw, want, 10, dt);
          if (u.cd <= 0) {
            const vetRate = 1 - (u.vet || 0) * 0.14;
            u.cd = u.def.rate * vetRate * rr(0.92, 1.08);
            fireWeapon(u, target, u.def.wpn, u.def.dmg, u.x + Math.sin(u.turYaw) * u.rad, u.y + (u.def.air ? -0.15 : 0.65), u.z + Math.cos(u.turYaw) * u.rad);
          }
        } else if (u.order === 'attack' && (!u.path.length || rnd() < dt * 1.2)) {
          u.path = u.def.air ? [[target.x, target.z]] : G.M.findPath(u.x, u.z, target.x, target.z);
        }
      }
    }

    // Movement along waypoints (supports C&C 3 Reverse Move + realistic recoil & banking!)
    u.recoil = Math.max(0, (u.recoil || 0) - dt * 4.6);
    const prevYaw = u.yaw;
    const shouldMove = u.path.length > 0 && !(inRange && u.order !== 'move');
    let mx = 0, mz = 0, isMoving = false;
    if (shouldMove) {
      const wp = u.path[0];
      const dx = wp[0] - u.x, dz = wp[1] - u.z, d = Math.hypot(dx, dz);
      if (d < (u.path.length > 1 ? 0.95 : 0.55)) {
        u.path.shift();
        if (!u.path.length && (u.order === 'move' || u.order === 'attackMove')) { u.order = 'idle'; u.reverse = false; }
      } else {
        isMoving = true;
        const effSpd = u.def.spd * (u.reverse ? 0.68 : 1.0);
        mx = (dx / d) * effSpd; mz = (dz / d) * effSpd;
        const moveAng = Math.atan2(dx, dz);
        // Reverse Move backs up while keeping heavy front armor pointed toward the threat!
        u.yaw = angDamp(u.yaw, u.reverse ? moveAng + PI : moveAng, 9, dt);
        if (!inRange) u.turYaw = angDamp(u.turYaw, u.yaw, 6, dt);
        u.ph += dt * effSpd * 2.8;
        if (!u.def.air && u.def.armor !== 'inf' && rnd() < dt * 6.0) {
          const bx = u.x - Math.sin(u.yaw) * u.rad * 0.85, bz = u.z - Math.cos(u.yaw) * u.rad * 0.85;
          const dc = G.M ? G.M.zone.dustCol : [0.6, 0.5, 0.4];
          fxSmoke(bx + rr(-0.22, 0.22), u.y + 0.14, bz + rr(-0.22, 0.22), rr(-0.22, 0.22), rr(0.35, 0.78), rr(-0.22, 0.22), rr(0.45, 0.78), 0.25, 0.76, dc[0] * 0.55, dc[1] * 0.52, dc[2] * 0.48, 0.30);
        }
      }
    } else if (!inRange) {
      u.turYaw = angDamp(u.turYaw, u.yaw, 4, dt);
    }
    let dYaw = u.yaw - prevYaw;
    while (dYaw > PI) dYaw -= TAU;
    while (dYaw < -PI) dYaw += TAU;
    const targetBank = isMoving ? clamp((dYaw / Math.max(0.008, dt)) * 0.16, -0.45, 0.45) : 0;
    u.bank = damp(u.bank || 0, targetBank, 7, dt);
    u.moving = damp(u.moving || 0, isMoving ? 1 : 0, 8, dt);
    if (u.def.air && rnd() < dt * 9) {
      const col = u.faction === 'gdi' ? [0.5, 1.8, 2.8] : u.faction === 'scrin' ? [1.3, 0.7, 2.9] : [2.6, 0.4, 0.4];
      fxPart(u.x - Math.sin(u.yaw) * 0.45 + rr(-0.25, 0.25), u.y - 0.15, u.z - Math.cos(u.yaw) * 0.45 + rr(-0.25, 0.25),
        rr(-0.3, 0.3), -1.8, rr(-0.3, 0.3), 0.24, 0.15, col[0], col[1], col[2], { grav: 0 });
    }
    // Critically damaged vehicles emit battle smoke & sparks!
    if (u.def.armor !== 'inf' && u.hp < u.maxHp * 0.45 && rnd() < dt * 5.2) {
      fxSmoke(u.x + rr(-0.28, 0.28), u.y + 0.55, u.z + rr(-0.28, 0.28), rr(-0.25, 0.25), rr(0.9, 1.8), rr(-0.25, 0.25), 0.95, 0.26, 0.92, 0.12, 0.12, 0.13, 0.52);
      if (u.hp < u.maxHp * 0.25 && rnd() < 0.55) {
        fxPart(u.x + rr(-0.22, 0.22), u.y + 0.62, u.z + rr(-0.22, 0.22), rr(-0.6, 0.6), rr(1.2, 2.4), rr(-0.6, 0.6), 0.32, 0.14, 2.8, 1.2, 0.25, { grav: -2.0 });
      }
    }

    // Recast/DetourCrowd-style Predictive RVO Crowd Avoidance + overlap separation + infantry crushing!
    let sx = 0, sz = 0, rvoX = 0, rvoZ = 0, goalBlockedByAlly = false;
    const effSpd = isMoving ? (u.def.spd * (u.reverse ? 0.68 : 1.0)) : 0;
    const dirX = effSpd > 1e-4 ? mx / effSpd : 0;
    const dirZ = effSpd > 1e-4 ? mz / effSpd : 0;
    const finalWp = (isMoving && u.path.length === 1) ? u.path[0] : null;
    for (const o of G.units) {
      if (o === u || o.dead || o.def.air !== u.def.air || o.jumpT > 0) continue;
      const dx = u.x - o.x, dz = u.z - o.z, d2 = dx * dx + dz * dz;
      const minD = u.rad + o.rad + 0.16;
      const lookR = minD * 2.85;
      if (d2 >= lookR * lookR) continue;
      if (d2 < minD * minD && d2 > 1e-5) {
        if (u.def.crush && isEnemy(u.team, o.team) && o.def.armor === 'inf' && d2 < (u.rad * 1.1) * (u.rad * 1.1)) {
          damageEntity(o, 999, 'cannon', u.team, u.id);
          continue;
        }
        const d = Math.sqrt(d2), invD = 1 / d;
        const push = (minD - d) * 3.8;
        sx += dx * invD * push; sz += dz * invD * push;
        // Soft formation arrival: if a friendly idle unit already occupies our final goal cell, settle cleanly!
        if (finalWp && o.team === u.team && o.order === 'idle' && dist2(o.x, o.z, finalWp[0], finalWp[1]) < (minD + 0.55) * (minD + 0.55)) {
          goalBlockedByAlly = true;
        }
        continue;
      }
      // Predictive RVO: compute time-to-closest-approach along relative velocity and steer smoothly around!
      if (isMoving && effSpd > 0.2 && !u.def.air) {
        const rx = o.x - u.x, rz = o.z - u.z; // vector u -> o
        const oMoving = (o.vx * o.vx + o.vz * o.vz) > 0.08;
        const rvx = mx - (o.vx || 0), rvz = mz - (o.vz || 0);
        const rv2 = rvx * rvx + rvz * rvz;
        if (rv2 > 0.04) {
          const tca = clamp((rx * rvx + rz * rvz) / rv2, 0, 1.15);
          if (tca > 0.001) {
            const cx = rx - rvx * tca, cz = rz - rvz * tca;
            const avoidR = minD * 1.14;
            const cd2 = cx * cx + cz * cz;
            if (cd2 < avoidR * avoidR) {
              const cd = Math.sqrt(cd2);
              // Consistent right-hand tangential passing bias (eliminates head-on deadlocks!)
              const tx = -dirZ, tz = dirX; // right-hand perpendicular to u's desired velocity
              const side = (cx * tx + cz * tz);
              const sign = Math.abs(side) < 0.06 ? 1 : (side > 0 ? -1 : 1);
              const urgency = (1 - tca / 1.15) * (1 - cd / avoidR);
              const recip = oMoving ? 0.62 : 1.05; // reciprocal share vs full steer around stationary unit
              const w = urgency * recip * effSpd * 1.35;
              rvoX += tx * sign * w;
              rvoZ += tz * sign * w;
            }
          }
        }
      }
    }
    // Clamp combined RVO + desired velocity so units glide smoothly without overspeeding
    let vxCmd = mx + rvoX, vzCmd = mz + rvoZ;
    if (isMoving && effSpd > 0.1) {
      const vLen = Math.hypot(vxCmd, vzCmd);
      if (vLen > effSpd * 1.08) { const s = (effSpd * 1.08) / vLen; vxCmd *= s; vzCmd *= s; }
    }
    if (goalBlockedByAlly && finalWp && dist2(u.x, u.z, finalWp[0], finalWp[1]) < (u.rad * 2.5 + 0.8) * (u.rad * 2.5 + 0.8)) {
      u.settleT = (u.settleT || 0) + dt;
      if (u.settleT > 0.32) {
        u.path.length = 0; u.settleT = 0;
        if (u.order === 'move' || u.order === 'attackMove') { u.order = 'idle'; u.reverse = false; }
      }
    } else {
      u.settleT = 0;
    }

    const ox = u.x, oz = u.z;
    const nx = clamp(u.x + (vxCmd + sx) * dt, -MAP_H + 1.2, MAP_H - 1.2);
    const nz = clamp(u.z + (vzCmd + sz) * dt, -MAP_H + 1.2, MAP_H - 1.2);
    if (u.def.air) { u.x = nx; u.z = nz; }
    else {
      const curBlocked = G.M.isBlocked(...G.M.toCell(u.x, u.z));
      if (!G.M.isBlocked(...G.M.toCell(nx, nz))) { u.x = nx; u.z = nz; }
      else if (!G.M.isBlocked(...G.M.toCell(nx, u.z))) u.x = nx;
      else if (!G.M.isBlocked(...G.M.toCell(u.x, nz))) u.z = nz;
      else if (curBlocked && G.M.findFreeSpot) {
        const [fx, fz] = G.M.findFreeSpot(u.x, u.z, 6);
        const ex = fx - u.x, ez = fz - u.z, ed = Math.hypot(ex, ez) || 1;
        const step = Math.max(u.def.spd, 2.8) * dt;
        u.x = clamp(u.x + (ex / ed) * Math.min(step, ed), -MAP_H + 1.2, MAP_H - 1.2);
        u.z = clamp(u.z + (ez / ed) * Math.min(step, ed), -MAP_H + 1.2, MAP_H - 1.2);
      }
      if (isMoving && u.path.length) {
        const moved = Math.hypot(u.x - ox, u.z - oz);
        if (moved < u.def.spd * dt * 0.12) {
          u.stuckT = (u.stuckT || 0) + dt;
          if (u.stuckT > 0.55) {
            u.stuckT = 0;
            const end = u.path[u.path.length - 1];
            u.path = G.M.findPath(u.x, u.z, end[0], end[1]);
          }
        } else {
          u.stuckT = 0;
        }
      } else {
        u.stuckT = 0;
      }
    }
    const invDt = 1 / Math.max(dt, 0.005);
    u.vx = (u.x - ox) * invDt;
    u.vz = (u.z - oz) * invDt;
    u.y = u.def.air ? (G.M.heightAt(u.x, u.z) + 3.2 + Math.sin(G.t * 3 + u.ph) * 0.18) : G.M.heightAt(u.x, u.z);
  }
  for (let i = G.units.length - 1; i >= 0; i--) if (G.units[i].dead) swapRemove(G.units, i);
}

function updateProjectiles(dt) {
  for (let i = G.projs.length - 1; i >= 0; i--) {
    const p = G.projs[i];
    if (p.isRocket && p.targetId) {
      const t = findEntityById(p.targetId);
      if (t) { p.tx = t.x; p.ty = t.y + (t.isBldg ? 0.8 : 0.4); p.tz = t.z; }
    }
    const dx = p.tx - p.x, dy = p.ty - p.y, dz = p.tz - p.z, d = Math.hypot(dx, dy, dz);
    const step = p.spd * dt;
    p.t = (p.t || 0) + dt;
    if (p.isRocket && rnd() < 0.75) fxSmoke(p.x, p.y, p.z, 0, 0.3, 0, 0.35, 0.16, 0.45, p.tibMiss ? 0.2 : 0.5, p.tibMiss ? 0.85 : 0.5, p.tibMiss ? 0.3 : 0.52, 0.38);
    if (p.tibMiss && rnd() < 0.85) fxPart(p.x, p.y, p.z, 0, 0.15, 0, 0.18, 0.16, 0.4, 2.8, 0.7, { grav: 0 });
    else if (p.heroic && rnd() < 0.85) fxPart(p.x, p.y, p.z, 0, 0.2, 0, 0.18, 0.16, 2.8, 1.3, 0.3, { grav: 0 });
    if (d <= step + 0.18) {
      const t = findEntityById(p.targetId);
      if (t && dist2(t.x, t.z, p.tx, p.tz) < (p.splash + t.rad + 1.0) * (p.splash + t.rad + 1.0)) {
        damageEntity(t, p.dmg, p.wpn, p.team, p.attackerId, p.sx, p.sz);
      }
      if (p.splash > 0.8) {
        for (const u of G.units) if (!u.dead && isEnemy(u.team, p.team) && u !== t && !u.def.air && dist2(u.x, u.z, p.tx, p.tz) < p.splash * p.splash) {
          damageEntity(u, p.dmg * 0.48, p.wpn, p.team, p.attackerId, p.tx, p.tz);
        }
      }
      fxExplosion(p.tx, p.ty, p.tz, p.wpn === 'artillery' ? 0.92 : (p.wpn === 'mammoth' ? 0.78 : 0.45), p.tibMiss);
      swapRemove(G.projs, i);
    } else {
      p.x += (dx / d) * step; p.y += (dy / d) * step; p.z += (dz / d) * step;
      if (p.arc) {
        const u = sat(p.t / (p.totalT || 1));
        p.y = lerp(p.ty, p.ty, u) + Math.sin(u * PI) * p.arc;
      }
      p.yaw = Math.atan2(dx, dz); p.pitch = -Math.atan2(dy, Math.hypot(dx, dz));
    }
  }
}

// Neutral Capturable Tiberium Spikes (+$18/sec passive income; Engineers capture INSTANTLY!)
function updateSpikes(dt) {
  for (const sp of G.spikes) {
    if (sp.rotor) sp.rotor.rotation.y += dt * (sp.owner >= 0 ? 2.4 : 0.5);
    const counts = {};
    let instantEng = null;
    for (const u of G.units) {
      if (u.dead || u.def.air || u.def.harv) continue;
      if (dist2(u.x, u.z, sp.x, sp.z) < 4.8 * 4.8) {
        counts[u.team] = (counts[u.team] || 0) + 1;
        if (u.def.engineer && sp.owner !== u.team) instantEng = u;
      }
    }
    const presentTeams = Object.keys(counts).map(Number);
    const want = presentTeams.length === 1 ? presentTeams[0] : -1;
    if (instantEng) {
      sp.capTeam = instantEng.team; sp.cap = 1.0;
      instantEng.dead = true;
      const si = G.sel.indexOf(instantEng.id); if (si >= 0) G.sel.splice(si, 1);
    } else if (want >= 0 && want !== sp.owner) {
      if (sp.capTeam !== want) { sp.capTeam = want; sp.cap = 0; }
      sp.cap = Math.min(1, sp.cap + dt / 2.6);
    } else if (sp.cap > 0) {
      sp.cap = Math.max(0, sp.cap - dt * 0.45);
    }
    if (sp.cap >= 1 && sp.capTeam >= 0) {
      sp.owner = sp.capTeam; sp.cap = 0; sp.capTeam = -1; sp.payT = 0;
      const fac = G.teams[sp.owner] ? G.teams[sp.owner].faction : 'gdi';
      const rc = fac === 'gdi' ? [2.4, 1.8, 0.4] : fac === 'scrin' ? [1.6, 0.8, 2.8] : [2.6, 0.35, 0.4];
      fxTimed(sp.x, sp.y + 0.3, sp.z, 0.8, 5.2, rc[0], rc[1], rc[2], 0.95, 0.65, 1, 1, 0.15);
      lightFlash(sp.x, sp.y + 2.5, sp.z, fac === 'gdi' ? 0xf0b844 : fac === 'scrin' ? 0xa060ff : 0xff3a44, 320, 0.5, 16);
      if (G.phase === 'play') {
        const mine = isAlly(sp.owner, G.myTeam);
        fxPopup(sp.x, sp.y + 3.2, sp.z, mine ? 'SPIKE CAPTURED!' : 'SPIKE LOST!', mine ? '#56ff88' : '#ff5448');
        evaAlert(mine ? 'Tiberium Spike captured · +$18/s' : 'Enemy captured a Tiberium Spike!', mine ? '#56ff88' : '#ff6248', mine ? 'coin' : 'alert', mine ? 'Tiberium Spike captured.' : null);
      }
    }
    if (sp.owner >= 0 && G.teams[sp.owner]) {
      const tm = G.teams[sp.owner];
      tm.credits += 18 * dt; tm.stats.harvested += 18 * dt;
      sp.payT += dt;
      if (sp.payT >= 5) {
        sp.payT -= 5;
        fxTimed(sp.x, sp.y + 3.2, sp.z, 0.3, 1.8, 0.35, 2.6, 0.8, 0.85, 0.55, 0, 0);
        if (sp.owner === G.myTeam && G.phase === 'play') fxPopup(sp.x, sp.y + 3.3, sp.z, '+$90', '#56ff88');
      }
    }
  }
}

// =========================================================================
// Skirmish AI (5 Personalities: Balanced, Rusher, Turtle, Steamroller, Guerrilla!)
// =========================================================================
function updateEnemyAI(dt, teamId = 1) {
  if (typeof TUT !== 'undefined' && TUT.active && TUT.step < 6) return;
  const ai = G.teams[teamId]; if (!ai) return;
  const style = ai.aiStyle || 'balanced';
  const mul = G.phase === 'title' ? 1.25 : (G.diff === 'easy' ? 0.68 : (G.diff === 'hard' ? 1.42 : 1.0));
  if (G.diff === 'hard' || G.phase === 'title') ai.credits += 15 * dt;

  // Immediate Base / Harvester Defense Scramble!
  if (ai.lastThreat && G.t - ai.lastThreat.t < 2.2) {
    const defenders = G.units.filter(u => !u.dead && u.team === teamId && !u.def.harv && !u.def.engineer && u.order === 'idle');
    if (defenders.length) {
      issueMove(defenders.slice(0, 6), ai.lastThreat.x, ai.lastThreat.z, true);
      ai.lastThreat = null;
    }
  }

  ai.aiT -= dt;
  if (ai.aiT <= 0) {
    ai.aiT = 1.5 / mul;
    const cy = G.buildings.find(b => !b.dead && b.team === teamId && b.type === 'cyard');
    if (cy) {
      const dirX = cy.x < 0 ? 1 : -1, dirZ = cy.z > 0 ? -1 : 1;
      for (const slot of ['qBldg', 'qDef']) {
        const q = ai[slot];
        if (q && q.ready) {
          for (let tries = 0; tries < 24; tries++) {
            const ang = rr(0, TAU), isDef = q.type.startsWith('turret') || q.type === 'obelisk';
            const dist = isDef ? rr(7.5, 13.5) : rr(4.5, 10.5);
            const px = cy.x + (isDef ? dirX * Math.abs(Math.cos(ang)) * dist : Math.cos(ang) * dist);
            const pz = cy.z + (isDef ? dirZ * Math.abs(Math.sin(ang)) * dist : Math.sin(ang) * dist);
            if (placeReadyBuilding(ai, q.type, px, pz)) break;
          }
        }
      }
      // Personality-driven Build Order!
      if (!ai.qBldg) {
        const wantFactories = style === 'steamroller' ? 2 : (G.t > 120 ? 2 : 1);
        if (ai.powUse >= ai.powGen - 4) queueBuilding(ai, 'power');
        else if (!countBuilding(teamId, 'refinery')) queueBuilding(ai, 'refinery');
        else if (!countBuilding(teamId, 'barracks')) queueBuilding(ai, 'barracks');
        else if (!countBuilding(teamId, 'factory')) queueBuilding(ai, 'factory');
        else if (countBuilding(teamId, 'refinery') < 2 && G.t > (style === 'rusher' ? 75 : 50)) queueBuilding(ai, 'refinery');
        else if (!countBuilding(teamId, 'tech') && G.t > (style === 'turtle' ? 45 : 68)) queueBuilding(ai, 'tech');
        else if (countBuilding(teamId, 'factory') < wantFactories && ai.credits > 1800) queueBuilding(ai, 'factory');
      }
      if (!ai.qDef && ai.credits > (style === 'turtle' ? 500 : 750)) {
        const t1Cap = style === 'turtle' ? 3 : 1, t2Cap = style === 'turtle' ? 3 : 2, obCap = style === 'turtle' ? 2 : 1;
        if (countBuilding(teamId, 'turret1') < t1Cap && canBuildStructure(ai, 'turret1')) queueBuilding(ai, 'turret1');
        else if (countBuilding(teamId, 'turret2') < t2Cap && canBuildStructure(ai, 'turret2') && G.t > 40) queueBuilding(ai, 'turret2');
        else if (countBuilding(teamId, 'obelisk') < obCap && canBuildStructure(ai, 'obelisk') && G.t > 95) queueBuilding(ai, 'obelisk');
        else if (countBuilding(teamId, 'super') < 1 && canBuildStructure(ai, 'super') && G.t > (style === 'turtle' ? 115 : 160) && G.diff !== 'easy') queueBuilding(ai, 'super');
      }
    }

    // Research Tech Upgrades when AI has Tech Center + spare cash!
    if (!ai.qUpg && ai.credits > 1350 && hasBuilding(teamId, 'tech')) {
      for (const k in UPGDEF) if (canResearchUpgrade(ai, k)) { queueUpgrade(ai, k); break; }
    }

    // Train Harvesters + Personality-weighted Mixed Army
    const f = ai.faction;
    const harvs = G.units.filter(u => !u.dead && u.team === teamId && u.def.harv).length;
    if (harvs < 2 && ai.qVeh.length === 0 && canTrainUnit(ai, f + '_harv') && ai.credits > 900) queueUnit(ai, f + '_harv');
    const army = G.units.filter(u => !u.dead && u.team === teamId && !u.def.harv);
    if (army.length < Math.round(16 * mul)) {
      const infPool = f === 'gdi' ? ['gdi_rifle', 'gdi_missile', 'gdi_zone']
                    : f === 'scrin' ? ['scrin_buzzer', 'scrin_disint', 'scrin_shock']
                    : ['nod_militant', 'nod_rocket', 'nod_blackhand'];
      const heroId = f === 'gdi' ? 'gdi_commando' : f === 'scrin' ? 'scrin_mastermind' : 'nod_commando';
      const epicId = f === 'gdi' ? 'gdi_marv' : f === 'scrin' ? 'scrin_hexapod' : 'nod_redeemer';
      if (ai.qInf.length < 2 && ai.credits > 350) {
        if (G.t > 70 && ai.credits > 2200 && canTrainUnit(ai, heroId)) queueUnit(ai, heroId);
        else {
          const availI = infPool.filter(t => canTrainUnit(ai, t));
          if (availI.length) queueUnit(ai, availI[Math.floor(rnd() * availI.length)]);
        }
      }
      if (ai.qVeh.length < 3 && ai.credits > 650) {
        if (G.t > 100 && G.diff !== 'easy' && ai.credits > 4000 && canTrainUnit(ai, epicId)) {
          queueUnit(ai, epicId);
        } else {
          const vehPool = f === 'gdi'
            ? (style === 'rusher' ? ['gdi_pitbull', 'gdi_predator', 'gdi_pitbull'] : style === 'guerrilla' ? ['gdi_pitbull', 'gdi_orca', 'gdi_jugg'] : ['gdi_pitbull', 'gdi_predator', 'gdi_predator', 'gdi_jugg', 'gdi_mammoth', 'gdi_orca'])
            : f === 'scrin'
            ? (style === 'rusher' ? ['scrin_seeker', 'scrin_devourer', 'scrin_seeker'] : style === 'guerrilla' ? ['scrin_seeker', 'scrin_stormrider', 'scrin_devourer'] : ['scrin_seeker', 'scrin_devourer', 'scrin_devourer', 'scrin_tripod', 'scrin_stormrider'])
            : (style === 'rusher' ? ['nod_bike', 'nod_scorpion', 'nod_bike'] : style === 'guerrilla' ? ['nod_stealth', 'nod_bike', 'nod_venom'] : ['nod_bike', 'nod_scorpion', 'nod_scorpion', 'nod_stealth', 'nod_flame', 'nod_avatar', 'nod_venom']);
          const availV = vehPool.filter(t => canTrainUnit(ai, t));
          if (availV.length) queueUnit(ai, availV[Math.floor(rnd() * availV.length)]);
        }
      }
    }

    // AI auto-triggers Redeemer Rage Generator when enemies close in!
    for (const u of G.units) {
      if (!u.dead && u.team === teamId && u.def.rage && u.specCD <= 0) {
        const nearFoes = G.units.filter(o => !o.dead && isEnemy(o.team, teamId) && dist2(u.x, u.z, o.x, o.z) < 10.5 * 10.5).length;
        if (nearFoes >= 2) triggerRedeemerRage(u);
      }
    }

    // Use AI Support Powers & Superweapon (fairly alternating across all living rival factions in 1v1v1!)
    const enemyTeams = G.teams.filter(t => isEnemy(t.id, teamId) && !t.eliminated && G.buildings.some(b => !b.dead && b.team === t.id));
    const pickFoeTeam = (seedN) => enemyTeams.length ? enemyTeams[(seedN + teamId) % enemyTeams.length] : null;
    const swEnemy = pickFoeTeam(ai.aiWaveN + 1);
    const foeB = swEnemy
      ? (G.buildings.find(b => !b.dead && b.team === swEnemy.id && (b.type === 'factory' || b.type === 'refinery' || b.type === 'cyard'))
         || G.buildings.find(b => !b.dead && b.team === swEnemy.id))
      : null;
    if (ai.superReady && foeB) fireSuperweapon(ai, foeB.x, foeB.z);
    if (foeB && G.t > 85) {
      const offPow = f === 'gdi' ? 'gdi_droppods' : f === 'scrin' ? 'scrin_storm' : 'nod_catalyst';
      if (canUsePower(ai, offPow)) useSupportPower(ai, offPow, foeB.x, foeB.z);
    }
  }

  // Launch coordinated attack waves
  const waveMult = style === 'rusher' ? 1.35 : (style === 'turtle' ? 0.72 : 1.0);
  ai.aiWaveT -= dt * mul * waveMult;
  if (ai.aiWaveT <= 0) {
    ai.aiWaveN++;
    ai.aiWaveT = G.phase === 'title' ? rr(11, 17) : clamp(30 - ai.aiWaveN * 1.4, 16, 30);
    const idleArmy = G.units.filter(u => !u.dead && u.team === teamId && !u.def.harv && !u.def.engineer && u.order === 'idle');
    const minWave = G.phase === 'title' ? 2 : (style === 'rusher' ? 3 : Math.min(3 + ai.aiWaveN, 8));
    if (idleArmy.length >= minWave) {
      const unownedSpike = G.spikes.find(s => s.owner !== teamId);
      const enemyTeams = G.teams.filter(t => isEnemy(t.id, teamId) && !t.eliminated && G.buildings.some(b => !b.dead && b.team === t.id));
      const targetTeam = enemyTeams.length ? enemyTeams[(ai.aiWaveN + teamId) % enemyTeams.length] : null;
      const foeHarv = (style === 'guerrilla' && targetTeam) ? G.units.find(u => !u.dead && u.team === targetTeam.id && u.def.harv) : null;
      const targetB = targetTeam ? G.buildings.find(b => !b.dead && b.team === targetTeam.id) : G.buildings.find(b => !b.dead && isEnemy(b.team, teamId));
      if (foeHarv) {
        issueMove(idleArmy, foeHarv.x, foeHarv.z, true);
      } else if (unownedSpike && ai.aiWaveN % 3 === 1) {
        issueMove(idleArmy, unownedSpike.x, unownedSpike.z, true);
      } else if (targetB) {
        if (G.matchMode === '1v1v1') {
          const ox = (ai.aiWaveN % 3 === 1) ? 5 : (ai.aiWaveN % 3 === 2) ? -5 : 0;
          issueMove(idleArmy, clamp(targetB.x + ox, -MAP_H + 3, MAP_H - 3), clamp(targetB.z, -MAP_H + 3, MAP_H - 3), true);
        } else {
          const lane = ai.aiWaveN % 3;
          const tx = lane === 1 ? -14 : (lane === 2 ? 12 : targetB.x);
          const tz = lane === 1 ? -12 : (lane === 2 ? 14 : targetB.z);
          issueMove(idleArmy, lane === 0 ? targetB.x : tx, lane === 0 ? targetB.z : tz, true);
        }
      }
    }
  }
}

function updateTiberium(dt) {
  for (const n of G.M.tib) {
    if (n.amount < n.max && n.amount > 0) n.amount = Math.min(n.max, n.amount + (n.blue ? 2.4 : 3.2) * dt);
    else if (n.amount <= 0 && rnd() < dt * 0.03) n.amount = 25;
  }
}

// Render all Instanced Models (Tiberium, Units, Drones, Projectiles, Tactical Rings)
const _um = new THREE.Matrix4(), _uq = new THREE.Quaternion(), _ue = new THREE.Euler(), _uv = new THREE.Vector3(), _us = new THREE.Vector3(1, 1, 1);
const TURRET_MAP = {
  gdi_predator:  ['gdi_pred_hull', 'gdi_pred_tur', 0.48],
  gdi_mammoth:   ['gdi_mam_hull', 'gdi_mam_tur', 0.68],
  gdi_marv:      ['gdi_marv_hull', 'gdi_marv_tur', 1.18],
  gdi_pitbull:   ['gdi_pitbull_hull', 'gdi_pitbull_tur', 0.54],
  gdi_jugg:      ['gdi_jugg_hull', 'gdi_jugg_tur', 1.32],
  nod_scorpion:  ['nod_scorp_hull', 'nod_scorp_tur', 0.48],
  nod_flame:     ['nod_flame_hull', 'nod_flame_tur', 0.58],
  nod_avatar:    ['nod_avatar_hull', 'nod_avatar_tur', 1.54],
  nod_redeemer:  ['nod_redeemer_hull', 'nod_redeemer_tur', 1.90],
  scrin_devourer:['scrin_devourer_hull', 'scrin_devourer_tur', 0.56],
  scrin_tripod:  ['scrin_tripod_hull', 'scrin_tripod_tur', 1.54],
  scrin_hexapod: ['scrin_hexapod_hull', 'scrin_hexapod_tur', 1.88],
};

function drawDynamicModels() {
  if (G.M && (G.phase === 'play' || G.phase === 'over' || G.phase === 'title')) {
    for (const n of G.M.tib) {
      if (n.amount < 8) continue;
      const sc = n.baseScale * (0.28 + 0.72 * Math.sqrt(n.amount / n.max));
      _uq.setFromEuler(_ue.set(n.tilt, n.rot, n.tilt * 0.5));
      _um.compose(_uv.set(n.x, n.y, n.z), _uq, _us.set(sc, sc, sc));
      (n.blue ? KIT.tibB : KIT.tibG).put(_um, 0, null);
    }
    for (const sp of G.spikes) {
      const ownFac = sp.owner >= 0 && G.teams[sp.owner] ? G.teams[sp.owner].faction : null;
      const rc = ownFac === 'gdi' ? [2.4, 1.8, 0.4] : ownFac === 'scrin' ? [1.6, 0.8, 2.8] : ownFac === 'nod' ? [2.6, 0.35, 0.4] : [0.55, 2.3, 1.1];
      fxRing(sp.x, sp.y, sp.z, 4.4, rc[0], rc[1], rc[2], ownFac ? 0.55 : 0.42, 0.05, ownFac ? 0 : 1);
      if (sp.cap > 0.02) {
        const capFac = G.teams[sp.capTeam] ? G.teams[sp.capTeam].faction : 'gdi';
        const cc = capFac === 'gdi' ? [2.5, 2.0, 0.4] : capFac === 'scrin' ? [1.7, 0.8, 2.9] : [2.8, 0.3, 0.4];
        fxRing(sp.x, sp.y + 0.05, sp.z, lerp(4.4, 1.8, sp.cap), cc[0], cc[1], cc[2], 0.9, 0.12, 0);
      }
    }
    for (const g of G.garrisons) {
      if (g.dead) continue;
      if (g.owner >= 0) {
        const mine = isAlly(g.owner, G.myTeam);
        fxRing(g.x, g.y, g.z, 3.6, mine ? 0.4 : 2.6, mine ? 2.4 : 0.35, mine ? 1.1 : 0.3, 0.65, 0.08, 0);
      } else if (G.sel.includes(g.id)) {
        fxRing(g.x, g.y, g.z, 3.6, 0.7, 2.0, 2.6, 0.75, 0.08, 1);
      }
    }
    for (const sc of G.scans) {
      fxRing(sc.x, G.M.heightAt(sc.x, sc.z), sc.z, sc.r * 2, 0.35, 1.9, 2.8, 0.35, 0.03, 1);
    }
    for (const st of G.storms) {
      fxRing(st.x, G.M.heightAt(st.x, st.z), st.z, st.r * 2, 1.5, 0.7, 2.9, 0.55, 0.05, 1);
    }
  }

  for (const u of G.units) {
    if (u.dead) continue;
    if (!isEntityVisibleToPlayer(u)) continue;
    const d = u.def;
    const cloakedFriendly = (u.cloaked || u.cloakT > 0) && isAlly(u.team, G.myTeam) && !isDetected(u);
    const tint = u.rageT > 0 ? [2.1, 0.42, 0.42] : u.phaseT > 0 ? [0.55, 1.4, 1.9] : (cloakedFriendly ? [0.42, 0.52, 0.68] : null);
    const mv = u.moving || 0, rec = u.recoil || 0, bnk = u.bank || 0;
    const glbB = (typeof GLB_UNITS !== 'undefined') ? GLB_UNITS[u.type] : null;
    if (glbB && !d.squad) {
      const isWalker = u.type === 'gdi_jugg' || u.type === 'nod_avatar' || u.type === 'scrin_tripod' || u.type === 'nod_redeemer' || u.type === 'scrin_hexapod';
      const isHover = u.type === 'scrin_devourer' || u.type === 'scrin_seeker' || u.type === 'scrin_harv';
      const bob = isWalker ? Math.abs(Math.sin(u.ph * 0.65)) * 0.12 * mv : (isHover ? Math.sin(G.t * 3.4 + u.ph) * 0.09 : 0);
      const roll = isWalker ? Math.sin(u.ph * 0.65) * 0.065 * mv : (d.air ? -bnk : -bnk * 0.14);
      const pitch = d.air ? (0.10 + 0.08 * mv) : (isWalker ? (Math.cos(u.ph * 0.65) * 0.04 * mv - rec * 0.05) : -rec * 0.045);
      const aimYaw = (d.turret && u.order === 'attack') ? u.turYaw : u.yaw;
      const kick = rec * (isWalker ? 0.16 : 0.20);
      _uq.setFromEuler(_ue.set(pitch, aimYaw, roll, 'YXZ'));
      _um.compose(_uv.set(u.x - Math.sin(aimYaw) * kick, u.y + bob, u.z - Math.cos(aimYaw) * kick), _uq, _us.set(1, 1, 1));
      glbB.put(_um, u.flash, tint);
    } else if (d.squad) {
      const batch = glbB || KIT[u.type];
      const hoverInf = u.type === 'scrin_mastermind';
      for (let k = 0; k < d.squad; k++) {
        const a = k * TAU / d.squad + u.yaw;
        const sp = glbB ? 0.44 : 0.34;
        const ox = d.squad === 1 ? 0 : Math.cos(a) * sp, oz = d.squad === 1 ? 0 : Math.sin(a) * sp;
        const stepPh = u.ph + k * 1.7;
        const bob = hoverInf ? (0.14 + Math.sin(G.t * 3.8 + u.ph) * 0.08) : (Math.abs(Math.sin(stepPh)) * 0.08 * mv);
        const lean = 0.11 * mv, sway = hoverInf ? 0 : Math.sin(stepPh) * 0.09 * mv;
        _uq.setFromEuler(_ue.set(lean, u.yaw + (u.type === 'scrin_buzzer' ? G.t * 9 : 0), sway, 'YXZ'));
        _um.compose(_uv.set(u.x + ox, u.y + bob, u.z + oz), _uq, _us.set(1, 1, 1));
        batch.put(_um, u.flash, tint);
      }
    } else if (d.turret && TURRET_MAP[u.type]) {
      const [hk, tk, ty] = TURRET_MAP[u.type];
      const isWalker = u.type === 'gdi_jugg' || u.type === 'nod_avatar' || u.type === 'scrin_tripod' || u.type === 'nod_redeemer' || u.type === 'scrin_hexapod';
      const isHover = u.type === 'scrin_devourer';
      const wBob = isWalker ? Math.abs(Math.sin(u.ph * 0.65)) * 0.11 * mv : (isHover ? Math.sin(G.t * 3.4 + u.ph) * 0.09 : 0);
      const wRoll = isWalker ? Math.sin(u.ph * 0.65) * 0.065 * mv : (isHover ? -bnk * 0.45 : -bnk * 0.10);
      const wPitch = isWalker ? (Math.cos(u.ph * 0.65) * 0.04 * mv - rec * 0.04) : (isHover ? 0.04 * mv : -rec * 0.03);
      _uq.setFromEuler(_ue.set(wPitch, u.yaw, wRoll, 'YXZ'));
      _um.compose(_uv.set(u.x, u.y + wBob, u.z), _uq, _us.set(1, 1, 1));
      KIT[hk].put(_um, u.flash, tint);
      const kick = rec * (isWalker ? 0.18 : 0.24);
      const tx = u.x - Math.sin(u.turYaw) * kick, tz = u.z - Math.cos(u.turYaw) * kick;
      _uq.setFromEuler(_ue.set(-rec * 0.075, u.turYaw, wRoll * 0.6, 'YXZ'));
      _um.compose(_uv.set(tx, u.y + ty + wBob, tz), _uq, _us.set(1, 1, 1));
      KIT[tk].put(_um, u.flash, tint);
    } else {
      const batch = KIT[u.type];
      if (batch) {
        const isHover = u.type === 'scrin_seeker' || u.type === 'scrin_harv' || u.type === 'scrin_explorer' || u.type === 'scrin_mcv';
        const hBob = isHover ? Math.sin(G.t * 3.6 + u.ph) * 0.09 : 0;
        const pitch = d.air ? (0.10 + 0.08 * mv) : (isHover ? 0.05 * mv : -rec * 0.04);
        const roll = d.air ? -bnk : (isHover ? -bnk * 0.55 : (u.type === 'nod_bike' ? -bnk * 0.55 : -bnk * 0.12));
        const kick = (!d.air && rec > 0) ? rec * 0.12 : 0;
        _uq.setFromEuler(_ue.set(pitch, u.yaw, roll, 'YXZ'));
        _um.compose(_uv.set(u.x - Math.sin(u.yaw) * kick, u.y + hBob, u.z - Math.cos(u.yaw) * kick), _uq, _us.set(1, 1, 1));
        batch.put(_um, u.flash, tint);
      }
    }
    // Grounded Contact Shadow (projects below aircraft too!)
    const gySh = G.M ? G.M.heightAt(u.x, u.z) : 0;
    const shD = u.rad * (d.air ? 2.3 : d.squad ? 1.85 : 2.35);
    fxPush(FX.alpha, u.x, gySh + 0.03, u.z, shD, shD, 0, 0.015, 0.015, 0.02, d.air ? 0.34 : 0.48, 6, 0, 0, 1);
    // Epic / Heroic Command Halo, Thin-Film Scrin Forcefields & Nod Optical Stealth Shimmer!
    const uTeam = G.teams[u.team];
    const hasScrinShield = uTeam && uTeam.upgrades && uTeam.upgrades.scrin_shield && (u.type === 'scrin_devourer' || u.type === 'scrin_tripod' || u.type === 'scrin_seeker' || u.type === 'scrin_hexapod');
    if (u.phaseT > 0 || hasScrinShield) {
      const sRad = u.rad * (d.epic ? 1.52 : 1.58);
      const sInt = u.phaseT > 0 ? 1.05 : (u.flash > 0.05 ? 1.15 : 0.72);
      fxShield(u.x, u.y + sRad * 0.44, u.z, sRad, 0, sInt, u.id * 0.73, d.epic ? 0.88 : 0.82);
    } else if (cloakedFriendly) {
      const cRad = u.rad * (d.squad ? 1.55 : 1.38);
      fxShield(u.x, u.y + cRad * 0.42, u.z, cRad, 1, 0.78, u.id * 1.13, 0.74);
    }
    if (d.epic) {
      const ec = u.faction === 'gdi' ? [2.6, 2.0, 0.45] : u.faction === 'scrin' ? [1.7, 0.85, 2.9] : [2.8, 0.35, 0.42];
      fxRing(u.x, u.y + 0.08, u.z, u.rad * 2.55, ec[0], ec[1], ec[2], 0.58, 0.07, 1);
    }
    if (u.rageT > 0) fxRing(u.x, u.y + 0.12, u.z, u.rad * 2.4, 2.9, 0.25, 0.28, 0.85, 0.10, 0);
    if (u.phaseT > 0) fxRing(u.x, u.y + 0.1, u.z, u.rad * 2.5, 0.4, 2.2, 2.9, 0.75, 0.09, 1);
    if (G.sel.includes(u.id)) {
      const fr = u.team === G.myTeam, al = !fr && isAlly(u.team, G.myTeam);
      fxRing(u.x, G.M.heightAt(u.x, u.z), u.z, u.rad * 2.7, fr ? 0.35 : al ? 0.35 : 2.6, fr ? 2.4 : al ? 1.8 : 0.35, fr ? 0.9 : al ? 2.6 : 0.3, 0.95, 0.10, 0);
    }
  }

  // Orbiting War Factory Repair Drones
  for (const dr of G.repairDrones) {
    _uq.setFromEuler(_ue.set(0, G.t * 4, 0));
    _um.compose(_uv.set(dr.x, dr.y, dr.z), _uq, _us.set(1, 1, 1));
    KIT.drone.put(_um, 0, null);
  }

  for (const b of G.buildings) {
    if (b.dead) continue;
    b.group.visible = isEntityVisibleToPlayer(b);
    if (!b.group.visible) continue;
    if (G.sel.includes(b.id)) {
      const fr = b.team === G.myTeam, al = !fr && isAlly(b.team, G.myTeam);
      fxRing(b.x, b.y, b.z, b.rad * 2.35, fr ? 0.4 : al ? 0.4 : 2.6, fr ? 2.3 : al ? 1.8 : 0.35, fr ? 1.0 : al ? 2.6 : 0.3, 0.9, 0.08, 0);
      if (fr && (b.type === 'barracks' || b.type === 'factory')) {
        fxRing(b.rallyX, G.M.heightAt(b.rallyX, b.rallyZ), b.rallyZ, 1.3, 0.4, 1.8, 2.6, 0.75, 0.12, 1);
      }
      if (b.range > 0) fxRing(b.x, b.y, b.z, b.range * 2, fr ? 2.4 : 2.8, fr ? 1.6 : 0.3, 0.35, 0.32, 0.025, 1);
    }
    if (G.placing && b.team === G.myTeam) {
      const br = b.type === 'cyard' ? 14.5 : (b.type === 'outpost' ? 11.5 : (b.type === 'refinery' || b.type === 'tech' ? 9.0 : 6.5));
      fxRing(b.x, b.y, b.z, br * 2, 0.3, 1.6, 0.7, 0.25, 0.02, 1);
    }
  }
  for (const p of G.projs) {
    _uq.setFromEuler(_ue.set(p.pitch || 0, p.yaw || 0, 0));
    _um.compose(_uv.set(p.x, p.y, p.z), _uq, _us.set(1, 1, 1));
    (p.isRocket ? KIT.rocket : KIT.shell).put(_um, 0, p.tibMiss ? [0.4, 2.4, 0.6] : null);
  }
}

// =========================================================================
// Skirmish Lifecycle, 2v2 Mode, Epic Clash & Diorama Crumble / Rise
// =========================================================================
function clearMatchEntities() {
  for (const b of G.buildings) if (!b.dead) { R.scene.remove(b.group); b.group.traverse(o => { if (o.geometry && !o.userData.sharedGeo) o.geometry.dispose(); }); }
  for (const sp of G.spikes) { R.scene.remove(sp.group); sp.group.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
  for (const g of G.garrisons) if (!g.dead) { R.scene.remove(g.group); g.group.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
  G.buildings.length = 0; G.units.length = 0; G.projs.length = 0; G.strikes.length = 0; G.spikes.length = 0;
  G.garrisons.length = 0; G.scans.length = 0; G.storms.length = 0; G.repairDrones.length = 0; G.history.length = 0;
  G.sel.length = 0; G.placing = null; G.mode = null; G.groups = {}; G.alerts.length = 0;
  G.pings.length = 0; G.chats.length = 0;
  G.fog.fill(0); G._fogT = 0; G._histT = 0;
  clearFX();
}

function spawnTacticalPing(x, z, teamId = G.myTeam, kind = 'ping', remote = false) {
  if (!G.M) return;
  const px = clamp(x, -MAP_H + 1.5, MAP_H - 1.5), pz = clamp(z, -MAP_H + 1.5, MAP_H - 1.5);
  const py = G.M.heightAt(px, pz);
  const isMe = teamId === G.myTeam;
  const al = !isMe && isAlly(teamId, G.myTeam);
  const colHex = isMe ? '#58e8ff' : al ? '#56ff88' : '#ff6858';
  const rgb = isMe ? [0.35, 2.1, 2.8] : al ? [0.35, 2.6, 0.9] : [2.8, 0.55, 0.45];
  G.pings.push({ x: px, y: py, z: pz, team: teamId, kind, col: colHex, rgb, t: 5.5, maxT: 5.5 });
  if (G.pings.length > 8) G.pings.shift();
  fxTimed(px, py + 0.2, pz, 0.6, 4.8, rgb[0], rgb[1], rgb[2], 0.95, 0.9, 1, 1, 0.22);
  sfx('upgrade', px, pz, 0.72);
  evaAlert(isMe ? 'Tactical Ping!' : al ? 'Ally Ping!' : 'Enemy Signal!', colHex, null);
  if (!remote && NET.active) NET.sendNet({ k: 'ping', x: px, z: pz, team: teamId, kind });
}

function pushBattleChat(text, teamId = G.myTeam, quickId = null, remote = false) {
  const clean = String(text || '').trim().slice(0, 72);
  if (!clean && !quickId) return;
  G.chats.unshift({ text: clean, quickId, team: teamId, t: 8.5 });
  if (G.chats.length > 4) G.chats.pop();
  sfx('click', CAM.x, CAM.z, 0.45);
  if (!remote && NET.active) NET.sendNet({ k: 'chat', text: clean, quickId, team: teamId });
}

function pickOtherFaction(f, skip = null) {
  const all = ['gdi', 'nod', 'scrin'].filter(x => x !== f && x !== skip);
  return all[Math.floor(rnd() * all.length)] || (f === 'gdi' ? 'nod' : 'gdi');
}

function setupSkirmish(zoneIdx, playerFaction, diff, preset = 'classic', phase = 'play', opts = null) {
  clearMatchEntities();
  if (G.M) disposeMap(G.M);
  G.zoneIdx = zoneIdx; G.playerFaction = playerFaction || G.playerFaction;
  if (opts && opts.matchMode) G.matchMode = opts.matchMode;
  if (opts && opts.aiStyle) G.aiStyle = opts.aiStyle;
  if (opts && opts.myTeam !== undefined) G.myTeam = opts.myTeam;
  else if (!NET.active) G.myTeam = 0;
  if (diff) G.diff = diff;
  G.preset = preset || 'classic';
  const is2v2 = G.matchMode === '2v2' && phase !== 'title';
  const isFFA = G.matchMode === '1v1v1' && phase !== 'title';
  if (opts && opts.seed) G.seed = opts.seed; else G.seed++;

  const M = G.M = buildMap(G.seed, G.zoneIdx, isFFA ? '1v1v1' : is2v2 ? '2v2' : '1v1');
  R.scene.add(M.group);
  applyZoneLook(M.zone);

  const ef1 = (opts && opts.enemyFaction) || pickOtherFaction(G.playerFaction);
  G.enemyFaction = ef1;
  const fAlly = pickOtherFaction(ef1, G.playerFaction);
  const fEn2 = pickOtherFaction(G.playerFaction, ef1);

  if (isFFA) {
    const rivals = ['gdi', 'nod', 'scrin'].filter(f => f !== G.playerFaction);
    G.enemyFaction = rivals[0];
    const altStyle = G.aiStyle === 'balanced' ? 'rusher' : (G.aiStyle === 'rusher' ? 'guerrilla' : 'balanced');
    G.teams = [
      makeTeam(0, G.playerFaction, true, 0, 'balanced'),
      makeTeam(1, rivals[0], false, 1, G.aiStyle),
      makeTeam(2, rivals[1], false, 2, altStyle),
    ];
  } else if (is2v2) {
    const guestIsAlly = NET.active && NET.coop;
    G.teams = [
      makeTeam(0, G.playerFaction, true, 0, 'balanced'),
      makeTeam(1, ef1, false, 1, G.aiStyle),
      makeTeam(2, fAlly, guestIsAlly, 0, 'balanced'),
      makeTeam(3, fEn2, false, 1, G.aiStyle === 'balanced' ? 'rusher' : G.aiStyle),
    ];
  } else {
    const guestIsEnemy = NET.active && !NET.coop;
    G.teams = [
      makeTeam(0, G.playerFaction, phase !== 'title', 0, 'balanced'),
      makeTeam(1, ef1, guestIsEnemy, 1, G.aiStyle),
    ];
  }

  if (typeof ensureFactionModels === 'function') ensureFactionModels(G.teams.map(t => t.faction));
  G.t = 0; G.winner = null; G.phase = phase; G.phaseT = 0; G._lastAtkAlert = -20;

  // Neutral Spikes & Garrisonable Buildings from map layout
  for (const [sx, sz] of M.spikeSpots) createSpike(sx, sz);
  for (const gs of M.garrisonSpots) createGarrison(gs.x, gs.z, gs.urban);

  const isEpic = preset === 'epic' || preset === 'demo';
  const buildSide = (tid, base, fac) => {
    const sx = base.sx, sz = base.sz;
    createBuilding(tid, 'cyard', base.x, base.z, true);
    createBuilding(tid, 'power', base.x - sx * 4.2, base.z + sz * 2.4, true);
    createBuilding(tid, 'refinery', base.x - sx * 1.2, base.z - sz * 5.2, true);
    const inf = fac === 'gdi' ? 'gdi_rifle' : fac === 'scrin' ? 'scrin_buzzer' : 'nod_militant';
    const mis = fac === 'gdi' ? 'gdi_missile' : fac === 'scrin' ? 'scrin_disint' : 'nod_rocket';
    const med = fac === 'gdi' ? 'gdi_predator' : fac === 'scrin' ? 'scrin_devourer' : 'nod_scorpion';
    const hvy = fac === 'gdi' ? 'gdi_mammoth' : fac === 'scrin' ? 'scrin_tripod' : 'nod_avatar';
    const air = fac === 'gdi' ? 'gdi_orca' : fac === 'scrin' ? 'scrin_stormrider' : 'nod_venom';
    const elite = fac === 'gdi' ? 'gdi_zone' : fac === 'scrin' ? 'scrin_shock' : 'nod_blackhand';
    if (!isEpic) {
      spawnUnit(tid, inf, base.x + sx * 4.5, base.z - sz * 3.5);
      if (tid === G.myTeam) spawnUnit(tid, inf, base.x + sx * 5.8, base.z - sz * 4.8);
      spawnUnit(tid, med, base.x + sx * 4.2, base.z - sz * 5.6);
      return [];
    }
    G.teams[tid].credits = 4800; G.teams[tid].creditsShown = 4800;
    createBuilding(tid, 'power', base.x - sx * 4.8, base.z - sz * 2.4, true);
    createBuilding(tid, 'power', base.x + sx * 0.8, base.z + sz * 5.4, true);
    createBuilding(tid, 'barracks', base.x + sx * 4.4, base.z + sz * 2.0, true);
    createBuilding(tid, 'factory', base.x + sx * 3.8, base.z - sz * 4.4, true);
    createBuilding(tid, 'tech', base.x - sx * 4.6, base.z - sz * 6.0, true);
    createBuilding(tid, 'turret1', base.x + sx * 8.2, base.z - sz * 2.4, true);
    createBuilding(tid, 'obelisk', base.x + sx * 7.8, base.z - sz * 7.8, true);
    createBuilding(tid, 'super', base.x - sx * 5.2, base.z + sz * 6.4, true);
    G.teams[tid].superCharge = G.teams[tid].superMax * (preset === 'demo' ? 0.72 : 0.62);

    return [
      spawnUnit(tid, inf, base.x + sx * 8.6, base.z - sz * 5.5),
      spawnUnit(tid, elite, base.x + sx * 9.8, base.z - sz * 6.6),
      spawnUnit(tid, mis, base.x + sx * 8.2, base.z - sz * 8.8),
      spawnUnit(tid, med, base.x + sx * 10.6, base.z - sz * 8.4),
      spawnUnit(tid, med, base.x + sx * 9.4, base.z - sz * 10.2),
      spawnUnit(tid, hvy, base.x + sx * 11.4, base.z - sz * 9.8),
      spawnUnit(tid, air, base.x + sx * 8.8, base.z - sz * 9.2),
    ].filter(Boolean);
  };

  const forces = G.teams.map((tm, idx) => buildSide(idx, M.bases[idx], tm.faction));

  const myBase = M.bases[G.myTeam] || M.pBase;
  if (preset === 'demo' || phase === 'title') {
    issueMove(forces[0], -1.5, 1.5, true);
    issueMove(forces[1], 1.5, -1.5, true);
    CAM.x = CAM.tx = 0; CAM.z = CAM.tz = 0; CAM.zoom = CAM.tzoom = 1.02;
    G.teams[0].aiWaveT = 10; G.teams[1].aiWaveT = 10;
  } else if (preset === 'epic') {
    if (forces[1] && forces[1].length) issueMove(forces[1].slice(0, 4), isFFA ? 2.5 : 2.5, isFFA ? 2.5 : -2.5, true);
    if (isFFA && forces[2] && forces[2].length) issueMove(forces[2].slice(0, 4), 0, -2.5, true);
    CAM.x = CAM.tx = myBase.x + myBase.sx * 6.5; CAM.z = CAM.tz = myBase.z - myBase.sz * 6.5; CAM.zoom = CAM.tzoom = 1.12;
    evaAlert(M.zone.mapName + (isFFA ? ' (1v1v1 FFA)' : '') + ' · EPIC CLASH ONLINE', '#ffd84a', 'eva', 'Battle control online.');
  } else {
    CAM.x = CAM.tx = myBase.x + myBase.sx * 3.5; CAM.z = CAM.tz = myBase.z - myBase.sz * 3.5; CAM.zoom = CAM.tzoom = 1.22;
    evaAlert(M.zone.mapName + (isFFA ? ' (1v1v1 FFA)' : is2v2 ? ' (2v2)' : '') + ' · Battle Control Online', '#56f088', 'eva', 'Battle control online.');
  }
  updateFog(1);
}

function startSectorTransition(nextZoneIdx, nextPhase = 'play', nextPreset = null) {
  G.nextZoneIdx = nextZoneIdx;
  G.nextPhase = nextPhase;
  G.nextPreset = nextPreset || (nextPhase === 'title' ? 'demo' : G.preset);
  G.phase = 'crumble'; G.phaseT = 0;
  if (G.M && G.M.fogMesh) G.M.fogMesh.visible = false;
  for (const b of G.buildings) {
    if (b.dead) continue;
    let best = null, bd = 1e9;
    for (const p of G.M.pieces) if (p.kind === 'chunk') { const d = dist2(p.cx, p.cz, b.x, b.z); if (d < bd) { bd = d; best = p; } }
    if (best) best.mesh.attach(b.group);
  }
  for (const sp of G.spikes) {
    let best = null, bd = 1e9;
    for (const p of G.M.pieces) if (p.kind === 'chunk') { const d = dist2(p.cx, p.cz, sp.x, sp.z); if (d < bd) { bd = d; best = p; } }
    if (best) best.mesh.attach(sp.group);
  }
  for (const g of G.garrisons) {
    if (g.dead) continue;
    let best = null, bd = 1e9;
    for (const p of G.M.pieces) if (p.kind === 'chunk') { const d = dist2(p.cx, p.cz, g.x, g.z); if (d < bd) { bd = d; best = p; } }
    if (best) best.mesh.attach(g.group);
  }
  for (const p of G.M.pieces) p.delay = sat(Math.hypot(p.cx, p.cz) / 36) * 0.42 + rnd() * 0.14;
  sfx('crumble', 0, 0, 1.0);
}

function updatePhase(dt) {
  if (G.phase === 'title') {
    const t0Alive = G.buildings.some(b => !b.dead && b.team === 0);
    const t1Alive = G.buildings.some(b => !b.dead && b.team === 1);
    if ((!t0Alive || !t1Alive || G.t > 130) && G.t > 6) {
      setupSkirmish(G.zoneIdx, G.playerFaction, G.diff, 'demo', 'title');
      for (let i = 0; i < 45; i++) step(1 / 20);
    }
    return;
  }
  if (G.phase === 'crumble') {
    G.phaseT += dt;
    for (const p of G.M.pieces) {
      const t = Math.max(0, G.phaseT - p.delay);
      p.mesh.position.y = p.cy - t * t * 34;
      p.mesh.rotation.set(p.spin.x * t * 1.1, p.spin.y * t * 0.9, p.spin.z * t * 1.1);
    }
    if (G.phaseT > 1.35) {
      setupSkirmish(G.nextZoneIdx, G.playerFaction, G.diff, G.nextPreset, G.nextPhase);
      if (G.nextPhase === 'title') {
        for (let i = 0; i < 45; i++) step(1 / 20);
      } else {
        G.phase = 'rise'; G.phaseT = 0;
        for (const p of G.M.pieces) { p.delay = sat(Math.hypot(p.cx, p.cz) / 36) * 0.36; p.mesh.position.y = -28; }
        sfx('rise', 0, 0, 0.95);
      }
    }
  } else if (G.phase === 'rise') {
    G.phaseT += dt;
    let done = true;
    for (const p of G.M.pieces) {
      const u = sat((G.phaseT - p.delay) / 0.85);
      if (u < 1) done = false;
      p.mesh.position.y = lerp(-28, p.cy, easeOut(u));
      p.mesh.rotation.set(0, 0, 0);
    }
    if (done) { G.phase = 'play'; updateFog(1); }
  } else if (G.phase === 'play') {
    // Sample timeline history every 4s for post-match debrief chart!
    G._histT += dt;
    if (G._histT >= 4) {
      G._histT -= 4;
      const myT = G.teams[G.myTeam];
      const myUnits = G.units.filter(u => !u.dead && isAlly(u.team, G.myTeam) && !u.def.harv).length;
      const enUnits = G.units.filter(u => !u.dead && isEnemy(u.team, G.myTeam) && !u.def.harv).length;
      G.history.push({ t: G.t, cr: myT ? myT.credits : 0, my: myUnits, en: enUnits });
      if (G.history.length > 60) G.history.shift();
    }
    // Announce individual faction eliminations in 1v1v1 FFA & 2v2!
    for (const tm of G.teams) {
      if (tm.eliminated || tm.id === G.myTeam) continue;
      const alive = G.buildings.some(b => !b.dead && b.team === tm.id) || G.units.some(u => !u.dead && u.team === tm.id && u.def.deploy === 'cyard');
      if (!alive && G.t > 5) {
        tm.eliminated = true;
        if (G.teams.length > 2) evaAlert(factionName(tm.faction) + ' ELIMINATED!', factionHex(tm.faction), 'upgrade');
      }
    }
    // Check victory / defeat across alliances (supports 1v1, 1v1v1 FFA & 2v2!)
    const allyAlive = G.buildings.some(b => !b.dead && isAlly(b.team, G.myTeam)) || G.units.some(u => !u.dead && isAlly(u.team, G.myTeam) && u.def.deploy === 'cyard');
    const foeAlive  = G.buildings.some(b => !b.dead && isEnemy(b.team, G.myTeam)) || G.units.some(u => !u.dead && isEnemy(u.team, G.myTeam) && u.def.deploy === 'cyard');
    if (!allyAlive || !foeAlive) {
      G.phase = 'over';
      G.winner = foeAlive ? 1 : 0; // 0 = Player Alliance Won, 1 = Enemy Alliance Won
      if (G.M && G.M.fogMesh) G.M.fogMesh.visible = false;
      sfx(G.winner === 0 ? 'victory' : 'alert', CAM.x, CAM.z, 1.0);
      AU.speak(G.winner === 0 ? 'Mission accomplished. Sector secured.' : 'Battle control terminated.', 'over', 1);
    }
  }
}
