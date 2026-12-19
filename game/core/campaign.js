// ============================================================================
// TIBERIUM WATCH V2 — 3-Mission Scripted Tactical Campaign
// ============================================================================

export const CAMPAIGN_STORAGE_KEY = 'tw2_campaign_progress_v1';

export const CAMPAIGN_MISSIONS = [
  {
    id: 'm1_first_light',
    number: 1,
    code: 'OP-01',
    title: 'Operation: First Light',
    faction: 'gdi',
    enemyFaction: 'nod',
    mapId: 'dustbowl',
    difficulty: 'easy',
    preset: 'classic',
    startingCredits: 12000,
    briefing:
      'Commander, Nod raiders have established a forward outpost across the Dustbowl highway. Expand your base, secure a Tiberium Spike, unlock a Commander Doctrine, and neutralize their War Factory & Barracks.',
    evaIntro: 'Welcome back, Commander. Operation First Light is live. Expand your base and neutralize Nod production.',
    startingUnits: [
      'gdi_predator', 'gdi_predator', 'gdi_pitbull', 'gdi_pitbull',
      'gdi_rifle', 'gdi_rifle', 'gdi_missile', 'gdi_eng',
    ],
    enemyBonusBuildings: ['power', 'barracks', 'factory'],
    enemyStartingUnits: ['nod_scorpion', 'nod_bike', 'nod_bike', 'nod_militant', 'nod_militant'],
    objectives: [
      {
        id: 'm1_econ',
        label: 'Construct a War Factory or Capture a Tiberium Spike',
        check: (state) => {
          const hasWf = state.buildings.some((b) => !b.dead && b.team === 0 && b.type === 'factory' && b.constructProg >= 1);
          const hasSpike = (state.spikes || []).some((sp) => sp.owner === 0);
          return hasWf || hasSpike;
        },
        rewardText: 'REINFORCEMENTS INBOUND: +2 Veteran Predator Tanks!',
        rewardUnits: ['gdi_predator', 'gdi_predator'],
        rewardCredits: 1500,
      },
      {
        id: 'm1_doctrine',
        label: 'Activate 1 Commander Doctrine Perk (⚡ DOCTRINE)',
        check: (state) => Object.keys(state.teams[0]?.doctrines || {}).length >= 1,
      },
      {
        id: 'm1_destroy',
        label: 'Destroy all Nod Production Structures (ConYard, Barracks, War Factory)',
        check: (state) => {
          return !state.buildings.some(
            (b) => !b.dead && b.team === 1 && (b.type === 'cyard' || b.type === 'barracks' || b.type === 'factory')
          );
        },
      },
    ],
  },
  {
    id: 'm2_emerald_storm',
    number: 2,
    code: 'OP-02',
    title: 'Operation: Emerald Storm',
    faction: 'nod',
    enemyFaction: 'gdi',
    mapId: 'redzone',
    difficulty: 'normal',
    preset: 'epic',
    startingCredits: 14000,
    firstMeteorTime: 28,
    briefing:
      'Brotherhood Commander — an Ion Storm rages across the Red Zone craters. A Blue Tiberium Meteor is inbound. Claim the meteor crystals, unleash Nod stealth & flame armor, and shatter GDI command.',
    evaIntro: 'CABAL online. Ion Storm detected. Harvest the incoming Blue Tiberium meteor and obliterate GDI forces.',
    startingUnits: [
      'nod_scorpion', 'nod_scorpion', 'nod_flame', 'nod_flame',
      'nod_stealth', 'nod_blackhand', 'nod_militant', 'nod_saboteur',
    ],
    objectives: [
      {
        id: 'm2_meteor',
        label: 'Survive & Harvest through the Blue Tiberium Meteor Strike',
        check: (state) => (state.meteorCount || 0) >= 1 && (state.teams[0]?.harvested || 0) >= 2400,
        rewardText: 'BROTHERHOOD SUPPLY DROP: +$2,000 & 2 Stealth Tanks!',
        rewardUnits: ['nod_stealth', 'nod_stealth'],
        rewardCredits: 2000,
      },
      {
        id: 'm2_tech',
        label: 'Destroy the GDI Tech Center',
        check: (state) => !state.buildings.some((b) => !b.dead && b.team === 1 && b.type === 'techcenter'),
        rewardText: 'GDI TECH CRIPPLED — COMMAND XP SURGE!',
        rewardXp: 450,
      },
      {
        id: 'm2_hq',
        label: 'Destroy the GDI Construction Yard',
        check: (state) => !state.buildings.some((b) => !b.dead && b.team === 1 && b.type === 'cyard'),
      },
    ],
  },
  {
    id: 'm3_final_reckoning',
    number: 3,
    code: 'OP-03',
    title: 'Operation: Final Reckoning',
    faction: 'gdi',
    enemyFaction: 'nod',
    mapId: 'smalltown',
    difficulty: 'normal',
    preset: 'epic',
    startingCredits: 18000,
    briefing:
      'This is the decisive battle for the Blue Zone. Hold the river bridges, construct an Orbital Ion Cannon Control, unlock Tier 2 Commander Doctrines, and erase the Nod stronghold once and for all.',
    evaIntro: 'All GDI divisions reporting in. Construct the Orbital Ion Cannon and eliminate all Nod command structures.',
    startingUnits: [
      'gdi_mammoth', 'gdi_mammoth', 'gdi_jugg', 'gdi_predator', 'gdi_predator',
      'gdi_zone', 'gdi_zone', 'gdi_orca', 'gdi_eng',
    ],
    enemyBonusBuildings: ['superweapon'],
    objectives: [
      {
        id: 'm3_ion',
        label: 'Construct the Orbital Ion Cannon Control',
        check: (state) => state.buildings.some((b) => !b.dead && b.team === 0 && b.type === 'superweapon' && b.constructProg >= 1),
        rewardText: 'ORBITAL UPLINK BOOSTED: Ion Cannon +35% Instant Charge!',
        rewardSuperBoost: 0.35,
      },
      {
        id: 'm3_doctrines',
        label: 'Unlock 2 Commander Doctrine Perks',
        check: (state) => Object.keys(state.teams[0]?.doctrines || {}).length >= 2,
      },
      {
        id: 'm3_temple',
        label: 'Obliterate the Temple of Nod & Enemy Construction Yard',
        check: (state) => !state.buildings.some(
          (b) => !b.dead && b.team === 1 && (b.type === 'superweapon' || b.type === 'cyard')
        ),
      },
    ],
  },
];

export function getCampaignMission(id) {
  return CAMPAIGN_MISSIONS.find((m) => m.id === id) || null;
}

export function loadCampaignProgress() {
  try {
    const raw = localStorage.getItem(CAMPAIGN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.completed)) {
        return { completed: parsed.completed };
      }
    }
  } catch (_err) {}
  return { completed: [] };
}

export function markCampaignCompleted(missionId) {
  const prog = loadCampaignProgress();
  if (!prog.completed.includes(missionId)) {
    prog.completed.push(missionId);
    try {
      localStorage.setItem(CAMPAIGN_STORAGE_KEY, JSON.stringify(prog));
    } catch (_err) {}
  }
  return prog;
}
