// ============================================================================
// TIBERIUM WATCH V2 — Core Constants, Scale, Armor/Weapon Matrix & Rules
// ============================================================================

export const SIM_HZ = 20;
export const SIM_DT = 1 / SIM_HZ;

// Full-scale C&C 3 theater dimensions (3.2x larger per axis -> 10x battlefield area vs V1!)
export const MAP_SIZE = 180;
export const MAP_HALF = MAP_SIZE / 2; // [-90, +90]
export const GRID_RES = 180;          // 1 world unit per navigation cell
export const CELL_SIZE = MAP_SIZE / GRID_RES;

// Grid walkability bitmasks
export const CELL_CLEAR = 0;
export const CELL_CLIFF = 1;
export const CELL_WATER = 2;
export const CELL_BUILDING = 4;
export const CELL_BRIDGE = 8; // Walkable when bridge intact; impassable when destroyed

// Unit stances (authentic C&C 3)
export const STANCE = {
  AGGRESSIVE: 'aggressive', // Pursues enemies freely
  GUARD: 'guard',           // Engages nearby enemies and returns to post
  HOLD_GROUND: 'hold',      // Fires in range, never chases
  HOLD_FIRE: 'holdfire',    // Only fires when explicitly ordered
};

// Crushing tiers (unit.crushLevel >= target.crushedByLevel -> crush!)
export const CRUSH = {
  NONE: 0,
  INFANTRY: 1,       // Crushed by standard tanks (level 1+)
  HEAVY_INF: 2,      // Zone Troopers / Black Hand — crushed by Mammoths/Avatars (level 2+)
  LIGHT_VEH: 2,      // Pitbull / Bike / Harvester — crushed by Mammoths/Avatars (level 2+)
  HEAVY_VEH: 3,      // Tanks — crushed by Epic units MARV / Redeemer (level 3)
  UNCRUSHABLE: 99,
};

// Armor classes
export const ARMOR = {
  INF: 'inf',
  HEAVY_INF: 'heavy_inf',
  LIGHT: 'light',
  HEAVY: 'heavy',
  AIR: 'air',
  BUILDING: 'bldg',
  DEFENSE: 'def',
  BRIDGE: 'bridge',
};

// Directional armor damage multipliers (authentic C&C 3 flanking!)
export const DIR_MULT = {
  FRONT: 1.0,
  SIDE: 1.15,
  REAR: 1.5, // +50% rear armor damage!
};

// Rock-paper-scissors weapon vs armor multiplier table
const DMG_TABLE = {
  gun:       { inf: 1.55, heavy_inf: 0.90, light: 0.72, heavy: 0.25, air: 0.55, bldg: 0.25, def: 0.25, bridge: 0.20 },
  sniper:    { inf: 3.50, heavy_inf: 2.20, light: 0.15, heavy: 0.05, air: 0.00, bldg: 0.05, def: 0.05, bridge: 0.00 },
  grenade:   { inf: 1.65, heavy_inf: 1.35, light: 0.75, heavy: 0.45, air: 0.00, bldg: 1.30, def: 0.90, bridge: 0.80 },
  flame:     { inf: 2.10, heavy_inf: 1.65, light: 0.75, heavy: 0.45, air: 0.00, bldg: 1.65, def: 1.10, bridge: 0.70 },
  rocket:    { inf: 0.45, heavy_inf: 0.70, light: 1.30, heavy: 1.18, air: 1.40, bldg: 0.95, def: 1.00, bridge: 1.00 },
  cannon:    { inf: 0.40, heavy_inf: 0.65, light: 1.05, heavy: 1.30, air: 0.00, bldg: 1.10, def: 1.15, bridge: 1.15 },
  railgun:   { inf: 0.75, heavy_inf: 1.10, light: 1.25, heavy: 1.48, air: 0.85, bldg: 1.18, def: 1.25, bridge: 1.20 },
  laser:     { inf: 0.80, heavy_inf: 1.00, light: 1.20, heavy: 1.32, air: 1.15, bldg: 1.08, def: 1.15, bridge: 1.00 },
  obelisk:   { inf: 1.30, heavy_inf: 1.40, light: 1.45, heavy: 1.55, air: 0.00, bldg: 1.30, def: 1.35, bridge: 1.25 },
  sonic:     { inf: 1.50, heavy_inf: 1.40, light: 1.30, heavy: 1.28, air: 0.00, bldg: 1.40, def: 1.35, bridge: 1.30 },
  artillery: { inf: 1.10, heavy_inf: 1.10, light: 1.15, heavy: 1.22, air: 0.00, bldg: 1.55, def: 1.45, bridge: 1.80 },
  bomb:      { inf: 1.00, heavy_inf: 1.00, light: 1.20, heavy: 1.35, air: 0.00, bldg: 1.75, def: 1.65, bridge: 2.20 },
  aa:        { inf: 0.15, heavy_inf: 0.15, light: 0.45, heavy: 0.20, air: 1.85, bldg: 0.15, def: 0.15, bridge: 0.10 },
  epic:      { inf: 1.40, heavy_inf: 1.40, light: 1.35, heavy: 1.45, air: 1.25, bldg: 1.50, def: 1.50, bridge: 1.80 },
  c4:        { inf: 0.00, heavy_inf: 0.00, light: 1.00, heavy: 1.00, air: 0.00, bldg: 10.0, def: 10.0, bridge: 10.0 },
};

export function getDamageMultiplier(weaponType, armorType) {
  const row = DMG_TABLE[weaponType];
  if (!row) return 1.0;
  return row[armorType] ?? 1.0;
}

// Veterancy thresholds (XP based on cost of destroyed enemies)
export const VET_XP = [0, 1200, 3200, 6800]; // 0=Rookie, 1=Veteran, 2=Elite, 3=Heroic
export const VET_BONUSES = [
  { dmg: 1.00, rof: 1.00, hp: 1.00, regen: 0 },
  { dmg: 1.15, rof: 1.08, hp: 1.12, regen: 0 },
  { dmg: 1.30, rof: 1.18, hp: 1.25, regen: 4 },
  { dmg: 1.50, rof: 1.32, hp: 1.45, regen: 14 }, // Heroic auto-heals + red/cyan tracers!
];

// Faction visual theme tokens
export const FACTION_THEME = {
  gdi: {
    id: 'gdi',
    name: 'GDI',
    fullName: 'Global Defense Initiative',
    primary: '#f2b830',
    accent: '#4cc3ff',
    glow: 0x4cc3ff,
    teamHex: 0xf2b830,
    teamRgb: [0.95, 0.72, 0.19],
    uiClass: 'theme-gdi',
    portrait: './assets/v2/ui/eva_gdi.webp',
  },
  nod: {
    id: 'nod',
    name: 'NOD',
    fullName: 'Brotherhood of Nod',
    primary: '#e82e3c',
    accent: '#ff525e',
    glow: 0xff2838,
    teamHex: 0xe62938,
    teamRgb: [0.90, 0.16, 0.22],
    uiClass: 'theme-nod',
    portrait: './assets/v2/ui/cabal_nod.webp',
  },
};

// Production queue categories (authentic C&C 3 tabs!)
export const QUEUE_TAB = {
  STRUCTURES: 'structures', // ConYard + Crane
  DEFENSES: 'defenses',     // ConYard + Crane
  INFANTRY: 'infantry',     // Barracks / Hand of Nod (per-building queues!)
  VEHICLES: 'vehicles',     // War Factory (per-building queues!)
  AIRCRAFT: 'aircraft',     // Airfield / Air Tower (per-building queues!)
};

// Economy constants
export const ECON = {
  BASE_STORAGE: 2500,        // ConYard base credit storage
  REFINERY_STORAGE: 2000,    // Each Refinery adds storage
  SILO_STORAGE: 3000,        // Each Tiberium Silo adds storage
  START_CREDITS: 10000,      // Authentic C&C 3 standard skirmish starting cash ($10,000!)
  GREEN_TIB_VALUE: 1.0,
  BLUE_TIB_VALUE: 2.0,       // Blue Tiberium is 2x value AND explosive!
  HARVESTER_CAP: 1400,       // Green full load = $1400, Blue full load = $2800
  TIB_TOXIC_DPS: 9,          // Raw Tiberium hurts unprotected human infantry
  SELL_REFUND: 0.5,          // Selling a building refunds 50% + spawns Rifle/Militant squad
  REPAIR_COST_RATIO: 0.35,   // Repairing costs 35% of build cost for 100% HP
  LOW_POWER_PROD_MULT: 0.5,  // Half build speed when low power
  SUPERWEAPON_CHARGE_SEC: 180, // 3 minutes (scaled crisp for skirmish)
};
