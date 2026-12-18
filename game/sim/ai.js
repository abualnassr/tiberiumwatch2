// ============================================================================
// TIBERIUM WATCH V2 — Escalating C&C 3 Skirmish AI Commander
// ============================================================================
import { QUEUE_TAB } from '../core/constants.js';
import { BUILDINGS, UNITS, UPGRADES, getBuildingSpec } from '../core/factions.js';
import { dist, dist2 } from '../core/math.js';

const DIFF_PROFILES = {
  easy: {
    thinkInterval: 2.4,
    bonusIncome: 0,
    waveBase: 58,
    waveMin: 36,
    maxTier: 2,
    armyCap: 14,
    buildCrane: false,
    expandAt: 9999,
    useSuper: false,
    usePowers: false,
    defCount: 2,
  },
  normal: {
    thinkInterval: 1.35,
    bonusIncome: 12,
    waveBase: 42,
    waveMin: 26,
    maxTier: 3,
    armyCap: 24,
    buildCrane: true,
    expandAt: 75,
    useSuper: true,
    usePowers: true,
    defCount: 4,
  },
  hard: {
    thinkInterval: 0.85,
    bonusIncome: 45,
    waveBase: 32,
    waveMin: 20,
    maxTier: 4,
    armyCap: 34,
    buildCrane: true,
    expandAt: 52,
    useSuper: true,
    usePowers: true,
    defCount: 6,
  },
  brutal: {
    thinkInterval: 0.55,
    bonusIncome: 105,
    waveBase: 24,
    waveMin: 16,
    maxTier: 4,
    armyCap: 46,
    buildCrane: true,
    expandAt: 36,
    useSuper: true,
    usePowers: true,
    defCount: 8,
  },
};

export function updateAI(sim, team, dt) {
  const s = sim.state;
  const ai = team.ai;
  const prof = DIFF_PROFILES[team.difficulty] || DIFF_PROFILES.normal;

  // Difficulty-scaled logistics income boost on higher tiers
  if (prof.bonusIncome > 0) {
    team.credits += prof.bonusIncome * dt;
  }

  ai.thinkT -= dt;
  ai.waveT -= dt;
  if (ai.thinkT > 0) return;
  ai.thinkT = prof.thinkInterval;

  const teamId = team.id;
  const enemyTeamId = 1 - teamId;
  const faction = team.faction;
  const isGdi = faction === 'gdi';

  const myBuildings = s.buildings.filter((b) => !b.dead && b.team === teamId);
  const myUnits = s.units.filter((u) => !u.dead && u.team === teamId);
  const enemyBuildings = s.buildings.filter((b) => !b.dead && b.team === enemyTeamId);
  const enemyUnits = s.units.filter((u) => !u.dead && u.team === enemyTeamId);

  // If MCV exists and no ConYard, deploy immediately!
  const myCyards = myBuildings.filter((b) => b.type === 'cyard');
  if (myCyards.length === 0) {
    const mcv = myUnits.find((u) => u.spec.deployTo === 'cyard');
    if (mcv) {
      sim.triggerUnitAbility([mcv.id], 'deploy');
    }
    return;
  }

  const homeBase = myCyards[0];
  const enemyBase =
    enemyBuildings.find((b) => b.type === 'cyard') ||
    enemyBuildings[0] ||
    s.map.starts[enemyTeamId];

  // 1) Auto-repair damaged structures
  for (let i = 0; i < myBuildings.length; i++) {
    const b = myBuildings[i];
    if (b.constructProg >= 0.99 && b.hp < b.maxHp * 0.82 && !b.repairing && team.credits > 400) {
      sim.toggleRepair(b.id);
    }
  }

  // 2) Place any READY buildings from ConYard & Cranes immediately!
  const structProducers = sim.getProducersForTab(teamId, QUEUE_TAB.STRUCTURES);
  for (const prod of structProducers) {
    for (const tab of [QUEUE_TAB.STRUCTURES, QUEUE_TAB.DEFENSES]) {
      const slot = prod.queues[tab];
      if (slot && slot.ready) {
        const pos = findBuildSpot(s, teamId, slot.type, homeBase, enemyBase, myBuildings);
        if (pos) {
          sim.placeReadyBuilding(teamId, slot.type, pos.x, pos.z, prod.id);
        }
      }
    }
  }

  // 3) Queue Structure & Defense tech progression
  queueNextStructures(sim, team, prof, myBuildings, structProducers);
  queueNextDefenses(sim, team, prof, myBuildings, structProducers);

  // 4) Manage Expansion (Surveyor/Emissary -> Outpost -> Expansion Refinery) & Spike Capture
  manageExpansionAndUtility(sim, team, prof, myBuildings, myUnits, homeBase);

  // 5) Train balanced combined-arms army (Infantry, Armor, Anti-Air, Aircraft, Epics)
  queueUnits(sim, team, prof, myBuildings, myUnits, enemyUnits);

  // 6) Research faction tech upgrades
  queueUpgrades(sim, team, prof);

  // 7) Reactive Base & Harvester Defense
  if (ai.lastThreat && s.time - ai.lastThreat.time < 12) {
    const defenders = myUnits.filter(
      (u) =>
        !u.spec.harvester &&
        !u.spec.engineer &&
        !u.spec.deployTo &&
        (u.order === 'idle' || dist(u.x, u.z, homeBase.x, homeBase.z) < 48)
    );
    if (defenders.length > 0) {
      sim.commandMove(
        defenders.slice(0, 10).map((u) => u.id),
        ai.lastThreat.x,
        ai.lastThreat.z,
        { attackMove: true }
      );
    }
  }

  // 8) Escalating Combined-Arms Attack Waves
  if (ai.waveT <= 0 && enemyBase) {
    const combatUnits = myUnits.filter(
      (u) =>
        !u.spec.harvester &&
        !u.spec.engineer &&
        !u.spec.deployTo &&
        u.order !== 'rtb' &&
        (u.order === 'idle' || dist(u.x, u.z, homeBase.x, homeBase.z) < 55)
    );

    const minWaveSize = Math.min(14, 3 + ai.waveNum * 2);
    if (combatUnits.length >= minWaveSize) {
      ai.waveNum++;
      const nextInterval = Math.max(prof.waveMin, prof.waveBase - ai.waveNum * 2.2);
      ai.waveT = nextInterval;

      // Pick high-value attack target (enemy expansion refinery, main base, or frontline army)
      let targetPos = { x: enemyBase.x, z: enemyBase.z };
      const enemyRef = enemyBuildings.find((b) => b.type === 'refinery');
      if (ai.waveNum % 3 === 1 && enemyRef) {
        targetPos = { x: enemyRef.x, z: enemyRef.z };
      } else if (ai.waveNum % 3 === 2 && enemyBuildings.length > 0) {
        const pick = enemyBuildings[ai.waveNum % enemyBuildings.length];
        targetPos = { x: pick.x, z: pick.z };
      }

      // Send ~75% of ready combat force on attack-move; keep ~25% at home!
      const sendCount = Math.max(minWaveSize, Math.floor(combatUnits.length * 0.78));
      const strikeGroup = combatUnits.slice(0, sendCount);
      sim.commandMove(
        strikeGroup.map((u) => u.id),
        targetPos.x,
        targetPos.z,
        { attackMove: true }
      );

      // Trigger Redeemer Rage if Redeemer is in close combat!
      for (const u of myUnits) {
        if (u.type === 'nod_redeemer' && u.abilityCooldown <= 0) {
          const nearEnemies = enemyUnits.filter((e) => dist2(u.x, u.z, e.x, e.z) <= 22 * 22);
          if (nearEnemies.length >= 3) {
            sim.triggerUnitAbility([u.id], 'rage');
          }
        }
      }
    } else {
      ai.waveT = 8; // Recheck soon while army finishes training
    }
  }

  // 9) Commander Support Powers & Superweapons!
  if (prof.usePowers && enemyBuildings.length > 0) {
    useSupportPowers(sim, team, isGdi, myUnits, enemyBuildings, enemyUnits);
  }
  if (prof.useSuper && team.superweapon.ready && enemyBuildings.length > 0) {
    // Target densest enemy building cluster
    const bestCluster = findDensestTarget(enemyBuildings);
    if (bestCluster) {
      sim.fireSuperweapon(teamId, bestCluster.x, bestCluster.z);
    }
  }
}

// ----------------------------------------------------------------------------
// HELPERS: TECH PROGRESSION, PLACEMENT, EXPANSION, PRODUCTION & POWERS
// ----------------------------------------------------------------------------
function countBldg(buildings, type) {
  let n = 0;
  for (let i = 0; i < buildings.length; i++) {
    if (buildings[i].type === type) n++;
  }
  return n;
}

function isQueued(producers, tab, type) {
  for (let i = 0; i < producers.length; i++) {
    if (producers[i].queues[tab]?.type === type) return true;
  }
  return false;
}

function queueNextStructures(sim, team, prof, myBuildings, producers) {
  const teamId = team.id;
  const idleProd = producers.find((p) => !p.poweredDown && p.queues[QUEUE_TAB.STRUCTURES] === null);
  if (!idleProd) return;

  const has = (t) => countBldg(myBuildings, t) + (isQueued(producers, QUEUE_TAB.STRUCTURES, t) ? 1 : 0);

  // Power headroom always first!
  if (team.lowPower || team.powerGen - team.powerUse < 15) {
    if (sim.canBuildStructure(teamId, 'power').ok) {
      sim.queueBuilding(teamId, 'power', idleProd.id);
      return;
    }
  }

  // Silos when nearing credit storage cap
  if (team.credits > team.storageCap * 0.85 && has('silo') < 3 && has('refinery') >= 1) {
    if (sim.canBuildStructure(teamId, 'silo').ok) {
      sim.queueBuilding(teamId, 'silo', idleProd.id);
      return;
    }
  }

  // Core build order progression
  const plan = [
    { type: 'power', want: 1, minTier: 1 },
    { type: 'refinery', want: 1, minTier: 1 },
    { type: 'barracks', want: 1, minTier: 1 },
    { type: 'factory', want: 1, minTier: 1 },
    { type: 'crane', want: prof.buildCrane ? 1 : 0, minTier: 1 },
    { type: 'refinery', want: 2, minTier: 1 },
    { type: 'radar', want: 1, minTier: 2 },
    { type: 'armory', want: 1, minTier: 2 },
    { type: 'airfield', want: 1, minTier: 2 },
    { type: 'techcenter', want: 1, minTier: 3 },
    { type: 'factory', want: 2, minTier: 3 },
    { type: 'refinery', want: 3, minTier: 3 },
  ];

  for (const step of plan) {
    if (step.want <= 0 || step.minTier > prof.maxTier) continue;
    if (has(step.type) < step.want && sim.canBuildStructure(teamId, step.type).ok) {
      sim.queueBuilding(teamId, step.type, idleProd.id);
      return;
    }
  }
}

function queueNextDefenses(sim, team, prof, myBuildings, producers) {
  const teamId = team.id;
  const idleProd = producers.find((p) => !p.poweredDown && p.queues[QUEUE_TAB.DEFENSES] === null);
  if (!idleProd) return;
  if (team.credits < 900) return;

  const has = (t) => countBldg(myBuildings, t) + (isQueued(producers, QUEUE_TAB.DEFENSES, t) ? 1 : 0);

  // Superweapon on Tier 4 difficulties!
  if (prof.useSuper && prof.maxTier >= 4 && has('superweapon') < 1 && team.credits > 2400) {
    if (sim.canBuildStructure(teamId, 'superweapon').ok) {
      sim.queueBuilding(teamId, 'superweapon', idleProd.id);
      return;
    }
  }

  const totalDefs = has('def_antiinf') + has('def_antiveh') + has('def_aa') + has('def_heavy');
  if (totalDefs >= prof.defCount) return;

  const order = ['def_antiinf', 'def_antiveh', 'def_aa', 'def_heavy'];
  for (const dtType of order) {
    const cap = dtType === 'def_heavy' ? 2 : Math.ceil(prof.defCount / 3);
    if (has(dtType) < cap && sim.canBuildStructure(teamId, dtType).ok) {
      sim.queueBuilding(teamId, dtType, idleProd.id);
      return;
    }
  }
}

function manageExpansionAndUtility(sim, team, prof, myBuildings, myUnits, homeBase) {
  const s = sim.state;
  const teamId = team.id;
  const isGdi = team.faction === 'gdi';
  const expPos = s.map.expansions[teamId];

  // 1) Natural expansion with Surveyor / Emissary!
  if (s.time >= prof.expandAt && !team.ai.expanded && expPos) {
    const expUnitType = isGdi ? 'gdi_surveyor' : 'nod_emissary';
    const expUnit = myUnits.find((u) => u.type === expUnitType);
    const hasOutpost = myBuildings.some((b) => b.type === 'outpost');

    if (hasOutpost) {
      team.ai.expanded = true;
    } else if (expUnit) {
      if (dist(expUnit.x, expUnit.z, expPos.x, expPos.z) <= 8) {
        sim.triggerUnitAbility([expUnit.id], 'deploy');
      } else if (expUnit.order === 'idle') {
        sim.commandMove([expUnit.id], expPos.x, expPos.z);
      }
    } else if (team.credits >= 1500 && sim.canTrainUnit(teamId, expUnitType).ok) {
      const facs = sim.getProducersForTab(teamId, QUEUE_TAB.VEHICLES);
      const alreadyQueued = facs.some((f) => f.queues[QUEUE_TAB.VEHICLES]?.some((it) => it.type === expUnitType));
      if (!alreadyQueued) {
        sim.queueUnit(teamId, expUnitType);
      }
    }
  }

  // 2) Capture nearest neutral Tiberium Spike with an Engineer!
  const neutralSpike = s.spikes
    .filter((sp) => sp.owner !== teamId)
    .sort((a, b) => dist2(homeBase.x, homeBase.z, a.x, a.z) - dist2(homeBase.x, homeBase.z, b.x, b.z))[0];

  if (neutralSpike && s.time > 25 && dist(homeBase.x, homeBase.z, neutralSpike.x, neutralSpike.z) < 95) {
    const engType = isGdi ? 'gdi_eng' : 'nod_eng';
    const eng = myUnits.find((u) => u.type === engType);
    if (eng) {
      if (eng.order === 'idle') {
        sim.commandAttack([eng.id], { id: neutralSpike.id, kind: 'spike' });
      }
    } else if (team.credits >= 800 && sim.canTrainUnit(teamId, engType).ok) {
      const racks = sim.getProducersForTab(teamId, QUEUE_TAB.INFANTRY);
      const queued = racks.some((r) => r.queues[QUEUE_TAB.INFANTRY]?.some((it) => it.type === engType));
      if (!queued && racks.length > 0 && racks[0].queues[QUEUE_TAB.INFANTRY].length < 2) {
        sim.queueUnit(teamId, engType);
      }
    }
  }

  // 3) Revive any nearby Walker Husks with an idle Engineer!
  if (s.husks.length > 0) {
    const eng = myUnits.find((u) => u.spec.engineer && u.order === 'idle');
    if (eng) {
      sim.commandAttack([eng.id], { id: s.husks[0].id, kind: 'husk' });
    }
  }
}

function queueUnits(sim, team, prof, myBuildings, myUnits, enemyUnits) {
  const teamId = team.id;
  const isGdi = team.faction === 'gdi';
  const combatCount = myUnits.filter((u) => !u.spec.harvester && !u.spec.engineer && !u.spec.deployTo).length;

  // Keep Harvester economy healthy (Refineries + 1 harvesters)
  const refCount = countBldg(myBuildings, 'refinery');
  const harvType = isGdi ? 'gdi_harv' : 'nod_harv';
  const harvCount = myUnits.filter((u) => u.spec.harvester).length;
  const facs = sim.getProducersForTab(teamId, QUEUE_TAB.VEHICLES);
  if (refCount > 0 && harvCount < Math.min(4, refCount + 1) && facs.length > 0) {
    const harvQueued = facs.some((f) => f.queues[QUEUE_TAB.VEHICLES]?.some((it) => it.type === harvType));
    if (!harvQueued && team.credits >= 900 && sim.canTrainUnit(teamId, harvType).ok) {
      sim.queueUnit(teamId, harvType);
    }
  }

  if (combatCount >= prof.armyCap || team.credits < 450) return;

  const enemyHasAir = enemyUnits.some((u) => u.spec.air);

  // Infantry production
  const racks = sim.getProducersForTab(teamId, QUEUE_TAB.INFANTRY);
  for (const r of racks) {
    if (r.poweredDown || r.queues[QUEUE_TAB.INFANTRY].length >= 2) continue;
    const pool = isGdi
      ? ['gdi_zone', 'gdi_grenadier', 'gdi_sniper', 'gdi_missile', 'gdi_rifle']
      : ['nod_blackhand', 'nod_shadow', 'nod_rocket', 'nod_militant'];
    const choice = pickTrainable(sim, teamId, pool, prof.maxTier, enemyHasAir);
    if (choice) sim.queueUnit(teamId, choice, r.id);
  }

  // Vehicle production
  for (const f of facs) {
    if (f.poweredDown || f.queues[QUEUE_TAB.VEHICLES].length >= 2) continue;
    const pool = isGdi
      ? ['gdi_marv', 'gdi_mammoth', 'gdi_jugg', 'gdi_predator', 'gdi_pitbull', 'gdi_apc']
      : ['nod_redeemer', 'nod_avatar', 'nod_stealth', 'nod_flame', 'nod_scorpion', 'nod_bike'];
    const choice = pickTrainable(sim, teamId, pool, prof.maxTier, enemyHasAir);
    if (choice) sim.queueUnit(teamId, choice, f.id);
  }

  // Aircraft production
  const airfields = sim.getProducersForTab(teamId, QUEUE_TAB.AIRCRAFT);
  for (const af of airfields) {
    if (af.poweredDown || af.queues[QUEUE_TAB.AIRCRAFT].length >= 1) continue;
    const airCount = myUnits.filter((u) => u.spec.air).length;
    if (airCount >= airfields.length * 4) continue;
    const pool = isGdi ? ['gdi_firehawk', 'gdi_orca'] : ['nod_vertigo', 'nod_venom'];
    const choice = pickTrainable(sim, teamId, pool, prof.maxTier, enemyHasAir);
    if (choice) sim.queueUnit(teamId, choice, af.id);
  }
}

function pickTrainable(sim, teamId, candidates, maxTier, needAA) {
  const valid = [];
  for (const id of candidates) {
    const spec = UNITS[id];
    if (!spec || spec.tier > maxTier) continue;
    if (!sim.canTrainUnit(teamId, id).ok) continue;
    valid.push(spec);
  }
  if (valid.length === 0) return null;

  // Weight toward AA if enemy uses aircraft, otherwise favor higher-tier units with variety
  let totalW = 0;
  const weights = valid.map((sp) => {
    let w = sp.epic ? 4.0 : sp.tier * 1.5;
    if (needAA && sp.vsAir) w *= 2.1;
    totalW += w;
    return w;
  });

  let r = Math.random() * totalW;
  for (let i = 0; i < valid.length; i++) {
    r -= weights[i];
    if (r <= 0) return valid[i].id;
  }
  return valid[0].id;
}

function queueUpgrades(sim, team, prof) {
  if (team.researchQueue || team.credits < 1600) return;
  const ids =
    team.faction === 'gdi'
      ? ['gdi_railgun', 'gdi_armor', 'gdi_mortar']
      : ['nod_laser', 'nod_tibmiss', 'nod_dozer'];
  for (const id of ids) {
    const upg = UPGRADES[id];
    if (!upg) continue;
    if (prof.maxTier < 3 && upg.req?.includes('techcenter')) continue;
    if (sim.canResearchUpgrade(team.id, id).ok && team.credits >= upg.cost * 0.9) {
      sim.queueUpgrade(team.id, id);
      return;
    }
  }
}

function useSupportPowers(sim, team, isGdi, myUnits, enemyBuildings, enemyUnits) {
  const teamId = team.id;
  if (isGdi) {
    if (sim.canUsePower(teamId, 'gdi_droppods').ok && team.credits > 2600) {
      const target = enemyBuildings[Math.floor(Math.random() * enemyBuildings.length)];
      if (target) sim.activateSupportPower(teamId, 'gdi_droppods', target.x + 8, target.z + 8);
    } else if (sim.canUsePower(teamId, 'gdi_orca').ok && team.credits > 1500) {
      const tgt = enemyUnits.find((u) => u.spec.harvester || u.spec.tier >= 3) || enemyBuildings[0];
      if (tgt) sim.activateSupportPower(teamId, 'gdi_orca', tgt.x, tgt.z);
    }
  } else {
    if (sim.canUsePower(teamId, 'nod_catalyst').ok && team.credits > 2200) {
      const tgt =
        enemyBuildings.find((b) => b.type === 'refinery') ||
        enemyUnits.find((u) => u.spec.harvester);
      if (tgt) sim.activateSupportPower(teamId, 'nod_catalyst', tgt.x, tgt.z);
    } else if (sim.canUsePower(teamId, 'nod_vapor').ok && team.credits > 2400) {
      const cluster = findDensestTarget(enemyBuildings);
      if (cluster) sim.activateSupportPower(teamId, 'nod_vapor', cluster.x, cluster.z);
    } else if (sim.canUsePower(teamId, 'nod_cloak').ok && team.credits > 1200) {
      const tank = myUnits.find((u) => !u.spec.squadSize && !u.spec.harvester && !u.cloaked);
      if (tank) sim.activateSupportPower(teamId, 'nod_cloak', tank.x, tank.z);
    }
  }
}

function findDensestTarget(entities) {
  let best = null;
  let bestCount = -1;
  for (let i = 0; i < entities.length; i++) {
    const a = entities[i];
    let count = 0;
    for (let j = 0; j < entities.length; j++) {
      if (dist2(a.x, a.z, entities[j].x, entities[j].z) <= 22 * 22) count++;
    }
    if (count > bestCount) {
      bestCount = count;
      best = a;
    }
  }
  return best;
}

function findBuildSpot(state, teamId, type, homeBase, enemyBase, myBuildings) {
  const spec = getBuildingSpec(type, state.teams[teamId].faction) || BUILDINGS[type];
  if (!spec) return null;

  // Choose anchor hub:
  // - Refineries prefer an Outpost (if expansion built!) or nearest build-radius hub toward Tiberium!
  // - Defenses prefer front edge toward enemy!
  // - Regular structures spiral neatly around ConYard/Outpost!
  let anchor = homeBase;
  let aimX = enemyBase ? enemyBase.x : 0;
  let aimZ = enemyBase ? enemyBase.z : 0;

  if (type === 'refinery') {
    const outpost = myBuildings.find((b) => b.type === 'outpost' && b.constructProg >= 0.99);
    const hasExpRef = outpost && myBuildings.some((b) => b.type === 'refinery' && dist(b.x, b.z, outpost.x, outpost.z) < 24);
    if (outpost && !hasExpRef) {
      anchor = outpost;
    }
    // Aim toward nearest Tiberium field from anchor
    let bestF = null;
    let bestD = Infinity;
    for (const f of state.tiberiumFields) {
      const d = dist(anchor.x, anchor.z, f.x, f.z);
      if (d < bestD) {
        bestD = d;
        bestF = f;
      }
    }
    if (bestF) {
      aimX = bestF.x;
      aimZ = bestF.z;
    }
  }

  const baseAngle = Math.atan2(aimZ - anchor.z, aimX - anchor.x);
  const isDefense = spec.tab === QUEUE_TAB.DEFENSES && type !== 'superweapon';
  const startR = isDefense ? 16 : 9;
  const maxR = Math.min(34, (anchor.buildRadius || 28) + 4);

  for (let r = startR; r <= maxR; r += 3.2) {
    const steps = 16;
    for (let k = 0; k < steps; k++) {
      // Sweep outward symmetrically from preferred aim angle
      const offset = ((k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * Math.PI) / (steps * 0.5);
      const ang = baseAngle + offset;
      const cx = anchor.x + Math.cos(ang) * r;
      const cz = anchor.z + Math.sin(ang) * r;
      if (state.map.canPlaceBuilding(state, teamId, type, cx, cz).valid) {
        return { x: cx, z: cz };
      }
    }
  }

  // Fallback: try around any other friendly building with buildRadius > 0
  for (const hub of myBuildings) {
    if (hub === anchor || hub.buildRadius <= 0 || hub.constructProg < 0.99) continue;
    for (let r = 8; r <= hub.buildRadius; r += 4) {
      for (let k = 0; k < 12; k++) {
        const ang = (k / 12) * Math.PI * 2;
        const cx = hub.x + Math.cos(ang) * r;
        const cz = hub.z + Math.sin(ang) * r;
        if (state.map.canPlaceBuilding(state, teamId, type, cx, cz).valid) {
          return { x: cx, z: cz };
        }
      }
    }
  }
  return null;
}
