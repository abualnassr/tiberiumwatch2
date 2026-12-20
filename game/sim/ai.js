// ============================================================================
// TIBERIUM WATCH V2 — Escalating C&C 3 Skirmish AI Commander
// ============================================================================
import { QUEUE_TAB } from '../core/constants.js';
import { BUILDINGS, UNITS, UPGRADES, getBuildingSpec } from '../core/factions.js';
import { dist, dist2 } from '../core/math.js';

const DIFF_PROFILES = {
  easy: {
    thinkInterval: 6.5,
    bonusIncome: 0,
    waveBase: 120,
    waveMin: 95,
    waveTarget: 3,
    maxTier: 1,
    armyCap: 6,
    maxHarvs: 1,
    buildCrane: false,
    allowExpand: false,
    allowSpikes: false,
    allowUpgrades: false,
    allowAir: false,
    expandAt: 9999,
    useSuper: false,
    usePowers: false,
    defCount: 0,
    autoRepair: false,
  },
  normal: {
    thinkInterval: 2.1,
    bonusIncome: 0,
    waveBase: 62,
    waveMin: 42,
    waveTarget: 5,
    maxTier: 3,
    armyCap: 16,
    maxHarvs: 2,
    buildCrane: false,
    allowExpand: true,
    allowSpikes: true,
    allowUpgrades: true,
    allowAir: true,
    expandAt: 110,
    useSuper: false,
    usePowers: true,
    defCount: 3,
    autoRepair: true,
  },
  hard: {
    thinkInterval: 0.9,
    bonusIncome: 38,
    waveBase: 32,
    waveMin: 20,
    waveTarget: 9,
    maxTier: 4,
    armyCap: 32,
    maxHarvs: 4,
    buildCrane: true,
    allowExpand: true,
    allowSpikes: true,
    allowUpgrades: true,
    allowAir: true,
    expandAt: 55,
    useSuper: true,
    usePowers: true,
    defCount: 6,
    autoRepair: true,
  },
  brutal: {
    thinkInterval: 0.55,
    bonusIncome: 95,
    waveBase: 22,
    waveMin: 15,
    waveTarget: 12,
    maxTier: 4,
    armyCap: 46,
    maxHarvs: 4,
    buildCrane: true,
    allowExpand: true,
    allowSpikes: true,
    allowUpgrades: true,
    allowAir: true,
    expandAt: 36,
    useSuper: true,
    usePowers: true,
    defCount: 8,
    autoRepair: true,
  },
};

function getBuildSlots(prod, tab) {
  const q = prod?.queues?.[tab];
  if (!q) return [];
  return Array.isArray(q) ? q : [q];
}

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

  // Wake immediately on a brand-new threat so defense scrambles are crisp & responsive
  const freshThreat =
    team.difficulty !== 'easy' &&
    !!ai.lastThreat &&
    s.time - ai.lastThreat.time < 2.0 &&
    ai.lastThreat.time !== ai._lastScrambleThreatTime;

  if (ai.thinkT > 0 && !freshThreat) return;
  if (ai.thinkT <= 0) ai.thinkT = prof.thinkInterval;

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

  // Forward staging rally point near AI's front perimeter
  const stagePos = getStagingPoint(s, ai, homeBase, enemyBase);

  // Sync production rally points to forward staging line
  for (let i = 0; i < myBuildings.length; i++) {
    const b = myBuildings[i];
    if (b.constructProg < 0.99) continue;
    if (b.spec.produces === QUEUE_TAB.INFANTRY || b.spec.produces === QUEUE_TAB.VEHICLES) {
      if (dist(b.rallyX, b.rallyZ, stagePos.x, stagePos.z) > 4.5) {
        sim.setRallyPoint(b.id, stagePos.x, stagePos.z);
      }
    }
  }

  // 1) Auto-repair damaged structures (disabled on Easy for forgiving play)
  if (prof.autoRepair !== false) {
    for (let i = 0; i < myBuildings.length; i++) {
      const b = myBuildings[i];
      if (b.constructProg >= 0.99 && b.hp < b.maxHp * 0.82 && !b.repairing && team.credits > 400) {
        sim.toggleRepair(b.id);
      }
    }
  }

  // 2) Place any READY buildings from ConYard & Cranes immediately!
  const structProducers = sim.getProducersForTab(teamId, QUEUE_TAB.STRUCTURES);
  let placedAny = false;
  for (const prod of structProducers) {
    for (const tab of [QUEUE_TAB.STRUCTURES, QUEUE_TAB.DEFENSES]) {
      const slots = getBuildSlots(prod, tab).slice();
      for (const slot of slots) {
        if (slot && slot.ready) {
          const pos = findBuildSpot(s, teamId, slot.type, homeBase, enemyBase, myBuildings);
          if (pos && sim.placeReadyBuilding(teamId, slot.type, pos.x, pos.z, prod.id)) {
            placedAny = true;
          }
        }
      }
    }
  }
  const activeBuildings = placedAny
    ? s.buildings.filter((b) => !b.dead && b.team === teamId)
    : myBuildings;

  // Check main Tiberium field depletion (< 55% triggers smart expansion!)
  const mainFieldRatio = getMainFieldRemainingRatio(s, homeBase);
  const outpost = activeBuildings.find((b) => b.type === 'outpost' && b.constructProg >= 0.99);
  const needExpansionRef =
    !!outpost &&
    !activeBuildings.some((b) => b.type === 'refinery' && dist(b.x, b.z, outpost.x, outpost.z) < 26);

  // 3) Queue Structure & Defense tech progression with proactive power headroom
  const projectedPower = getProjectedNetPower(team, activeBuildings, structProducers);
  queueNextStructures(sim, team, prof, activeBuildings, structProducers, projectedPower, needExpansionRef);
  queueNextDefenses(sim, team, prof, activeBuildings, structProducers, projectedPower);

  // 4) Manage Expansion (Surveyor/Emissary -> Outpost -> Expansion Refinery) & Spike Capture
  manageExpansionAndUtility(sim, team, prof, myBuildings, myUnits, homeBase, mainFieldRatio);

  // 5) Train balanced combined-arms army (Infantry, Tanks, Anti-Air, Aircraft, Epics)
  queueUnits(sim, team, prof, myBuildings, myUnits, enemyUnits);

  // 6) Research faction tech upgrades
  queueUpgrades(sim, team, prof);

  // 7) Responsive Defense Scramble when base or harvesters are attacked
  let underAttack = false;
  if (ai.lastThreat && s.time - ai.lastThreat.time < 12) {
    const threatX = ai.lastThreat.x;
    const threatZ = ai.lastThreat.z;
    const liveThreat = enemyUnits.some((e) => dist2(e.x, e.z, threatX, threatZ) <= 28 * 28);
    if (liveThreat) {
      underAttack = true;
      const shouldIssueScramble =
        freshThreat || s.time - (ai._lastScrambleTime || -99) >= 3.2;

      if (shouldIssueScramble) {
        const defenders = myUnits
          .filter((u) => {
            if (u.spec.harvester || u.spec.engineer || u.spec.deployTo) return false;
            if (u.order === 'rtb') return false;
            if (u.spec.air) {
              return (u.maxAmmo <= 0 || u.ammo > 0) && dist(u.x, u.z, threatX, threatZ) < 85;
            }
            return (
              u.order === 'idle' ||
              dist(u.x, u.z, stagePos.x, stagePos.z) < 28 ||
              dist(u.x, u.z, homeBase.x, homeBase.z) < 54 ||
              dist(u.x, u.z, threatX, threatZ) < 42
            );
          })
          .sort((a, b) => dist2(a.x, a.z, threatX, threatZ) - dist2(b.x, b.z, threatX, threatZ));

        if (defenders.length > 0) {
          const scrambleCap = team.difficulty === 'easy' ? 3 : Math.max(6, Math.ceil(prof.waveTarget * 1.2));
          const scrambleCount = Math.min(defenders.length, scrambleCap);
          sim.commandMove(
            defenders.slice(0, scrambleCount).map((u) => u.id),
            threatX,
            threatZ,
            { attackMove: true }
          );
          ai._lastScrambleTime = s.time;
          ai._lastScrambleThreatTime = ai.lastThreat.time;
        }
      }
    }
  }

  // 8) Rally newly trained & idle combat units at the forward staging point
  if (!underAttack && s.time - (ai._lastRallyT || -99) >= 3.0) {
    const stragglers = myUnits.filter(
      (u) =>
        !u.spec.harvester &&
        !u.spec.engineer &&
        !u.spec.deployTo &&
        !u.spec.air &&
        u.order === 'idle' &&
        dist(u.x, u.z, homeBase.x, homeBase.z) < 56 &&
        dist(u.x, u.z, stagePos.x, stagePos.z) > 10.5
    );
    if (stragglers.length > 0) {
      sim.commandMove(
        stragglers.map((u) => u.id),
        stagePos.x,
        stagePos.z,
        { attackMove: true }
      );
      ai._lastRallyT = s.time;
    }
  }

  // 9) Cohesive Combined-Arms Attack Waves (Easy strictly respects timer & sends small 3-unit probes!)
  if (!underAttack && enemyBase) {
    const readyArmy = myUnits.filter((u) => {
      if (u.spec.harvester || u.spec.engineer || u.spec.deployTo) return false;
      if (u.order === 'rtb') return false;
      if (u.spec.air) {
        return (
          (u.maxAmmo <= 0 || u.ammo >= u.maxAmmo) &&
          (u.order === 'idle' || u.landed || dist(u.x, u.z, homeBase.x, homeBase.z) < 55)
        );
      }
      return (
        u.order === 'idle' ||
        dist(u.x, u.z, stagePos.x, stagePos.z) < 22 ||
        dist(u.x, u.z, homeBase.x, homeBase.z) < 46
      );
    });

    const isEasy = team.difficulty === 'easy';
    const targetWaveSize = isEasy
      ? prof.waveTarget
      : Math.min(
          Math.max(prof.waveTarget, prof.armyCap - 2),
          prof.waveTarget + Math.min(4, Math.floor(ai.waveNum / 2))
        );

    const waveReadyToLaunch =
      readyArmy.length >= targetWaveSize &&
      (ai.waveT <= 0 || (!isEasy && readyArmy.length >= targetWaveSize + 4));

    if (waveReadyToLaunch) {
      ai.waveNum++;
      const nextInterval = Math.max(prof.waveMin, prof.waveBase - ai.waveNum * (isEasy ? 1.0 : 2.0));
      ai.waveT = nextInterval;

      // Pick attack target (Easy marches straightforwardly to front perimeter — never snipes Refinery!)
      let targetPos = { x: enemyBase.x, z: enemyBase.z };
      if (!isEasy) {
        const enemyRef = enemyBuildings.find((b) => b.type === 'refinery');
        if (ai.waveNum % 3 === 1 && enemyRef) {
          targetPos = { x: enemyRef.x, z: enemyRef.z };
        } else if (ai.waveNum % 3 === 2 && enemyBuildings.length > 0) {
          const dense = findDensestTarget(enemyBuildings);
          if (dense) targetPos = { x: dense.x, z: dense.z };
        }
      }

      // On Easy, cap wave strictly to 3 units so player always has breathing room!
      const sendCount = isEasy
        ? Math.min(readyArmy.length, 3)
        : readyArmy.length > targetWaveSize + 2
          ? Math.max(targetWaveSize, Math.floor(readyArmy.length * 0.82))
          : readyArmy.length;

      // Prioritize forward-staged units + ready aircraft in the strike wave
      const ordered = readyArmy
        .slice()
        .sort((a, b) => {
          const da = a.spec.air ? 0 : dist2(a.x, a.z, stagePos.x, stagePos.z);
          const db = b.spec.air ? 0 : dist2(b.x, b.z, stagePos.x, stagePos.z);
          return da - db;
        });

      const strikeGroup = ordered.slice(0, sendCount);
      sim.commandMove(
        strikeGroup.map((u) => u.id),
        targetPos.x,
        targetPos.z,
        { attackMove: true }
      );
    } else if (ai.waveT <= 0) {
      // Wait cleanly at staging line until wave reaches target strength
      ai.waveT = isEasy ? 12.0 : 4.5;
    }
  }

  // Trigger Redeemer Rage Generator whenever Redeemer is in close combat!
  for (let i = 0; i < myUnits.length; i++) {
    const u = myUnits[i];
    if (u.type === 'nod_redeemer' && u.abilityCooldown <= 0) {
      const nearEnemies = enemyUnits.filter((e) => dist2(u.x, u.z, e.x, e.z) <= 22 * 22);
      if (nearEnemies.length >= 3) {
        sim.triggerUnitAbility([u.id], 'rage');
      }
    }
  }

  // 10) Commander Support Powers & Superweapons!
  if (prof.usePowers && enemyBuildings.length > 0) {
    useSupportPowers(sim, team, isGdi, myUnits, enemyBuildings, enemyUnits);
  }
  if (prof.useSuper && team.superweapon.ready && !team.lowPower && enemyBuildings.length > 0) {
    const bestCluster = findDensestTarget(enemyBuildings);
    if (bestCluster) {
      sim.fireSuperweapon(teamId, bestCluster.x, bestCluster.z);
    }
  }
}

// ----------------------------------------------------------------------------
// HELPERS: STAGING, POWER PROJECTION, TECH PROGRESSION, EXPANSION & PRODUCTION
// ----------------------------------------------------------------------------
function getStagingPoint(state, ai, homeBase, enemyBase) {
  if (ai._stagePos && ai._stageAnchorId === homeBase.id) {
    return ai._stagePos;
  }
  const aimX = enemyBase ? enemyBase.x : 0;
  const aimZ = enemyBase ? enemyBase.z : 0;
  const dx = aimX - homeBase.x;
  const dz = aimZ - homeBase.z;
  const len = Math.hypot(dx, dz) || 1;
  const fx = dx / len;
  const fz = dz / len;
  const rawX = homeBase.x + fx * 26;
  const rawZ = homeBase.z + fz * 26;
  const spot = state.map.findFreeSpot(rawX, rawZ, 2.8);
  ai._stagePos = spot;
  ai._stageAnchorId = homeBase.id;
  return spot;
}

function getMainFieldRemainingRatio(state, homeBase) {
  let nearest = null;
  let bestD = Infinity;
  for (let i = 0; i < state.tiberiumFields.length; i++) {
    const f = state.tiberiumFields[i];
    const d = dist2(homeBase.x, homeBase.z, f.x, f.z);
    if (d < bestD) {
      bestD = d;
      nearest = f;
    }
  }
  if (!nearest || !nearest.crystals || nearest.crystals.length === 0) return 1;
  let cur = 0;
  let max = 0;
  for (let i = 0; i < nearest.crystals.length; i++) {
    cur += Math.max(0, nearest.crystals[i].amount);
    max += Math.max(1, nearest.crystals[i].maxAmount);
  }
  return max > 0 ? cur / max : 1;
}

function getProjectedNetPower(team, myBuildings, producers) {
  let net = team.powerGen - team.powerUse;
  for (let i = 0; i < producers.length; i++) {
    const p = producers[i];
    for (const tab of [QUEUE_TAB.STRUCTURES, QUEUE_TAB.DEFENSES]) {
      for (const slot of getBuildSlots(p, tab)) {
        const sp = BUILDINGS[slot.type];
        if (sp && sp.power) net += sp.power;
      }
    }
  }
  for (let i = 0; i < myBuildings.length; i++) {
    const b = myBuildings[i];
    if (b.constructProg < 0.99 && b.type !== 'cyard' && !b.poweredDown && b.spec.power) {
      net += b.spec.power;
    }
  }
  return net;
}

function countBldg(buildings, type) {
  let n = 0;
  for (let i = 0; i < buildings.length; i++) {
    if (buildings[i].type === type) n++;
  }
  return n;
}

function isQueued(producers, tab, type) {
  for (let i = 0; i < producers.length; i++) {
    if (getBuildSlots(producers[i], tab).some((s) => s.type === type)) return true;
  }
  return false;
}

function countQueued(producers, tab, type) {
  let n = 0;
  for (let i = 0; i < producers.length; i++) {
    for (const s of getBuildSlots(producers[i], tab)) {
      if (s.type === type) n++;
    }
  }
  return n;
}

function queueNextStructures(sim, team, prof, myBuildings, producers, projectedPower, needExpansionRef) {
  const teamId = team.id;
  // AI builds 1 structure at a time per producer on Easy/Normal so it stays fair & readable
  const aiMaxConcurrent = team.difficulty === 'brutal' ? 2 : 1;
  const idleProd = producers.find(
    (p) => !p.poweredDown && getBuildSlots(p, QUEUE_TAB.STRUCTURES).length < aiMaxConcurrent
  );
  if (!idleProd) return;

  const has = (t) => countBldg(myBuildings, t) + countQueued(producers, QUEUE_TAB.STRUCTURES, t);
  const powerQueued = countQueued(producers, QUEUE_TAB.STRUCTURES, 'power');

  // 1) Proactive Power Plants BEFORE hitting low power!
  if ((team.lowPower || projectedPower < 10 || team.ai._needPower) && powerQueued < 2) {
    if (sim.canBuildStructure(teamId, 'power').ok) {
      team.ai._needPower = false;
      sim.queueBuilding(teamId, 'power', idleProd.id);
      return;
    }
  }

  // 2) Silos when nearing credit storage cap (only AFTER Barracks & War Factory are online!)
  if (
    team.credits > team.storageCap * 0.88 &&
    has('silo') < 2 &&
    has('refinery') >= 1 &&
    has('barracks') >= 1 &&
    has('factory') >= 1
  ) {
    if (sim.canBuildStructure(teamId, 'silo').ok) {
      sim.queueBuilding(teamId, 'silo', idleProd.id);
      return;
    }
  }

  // 3) Dedicated Expansion Refinery as soon as Outpost deploys!
  if (needExpansionRef && has('refinery') < 4) {
    const refPower = BUILDINGS.refinery.power || 0;
    if (projectedPower + refPower < 5 && powerQueued < 2 && sim.canBuildStructure(teamId, 'power').ok) {
      sim.queueBuilding(teamId, 'power', idleProd.id);
      return;
    }
    if (sim.canBuildStructure(teamId, 'refinery').ok) {
      sim.queueBuilding(teamId, 'refinery', idleProd.id);
      return;
    }
  }

  // 4) Smooth C&C 3 early build order:
  // Power -> Refinery -> Barracks -> Crane / War Factory -> 2nd Refinery -> Radar -> Armory -> Airfield -> Tech Center
  const plan = [
    { type: 'power', want: 1, minTier: 1 },
    { type: 'refinery', want: 1, minTier: 1 },
    { type: 'barracks', want: 1, minTier: 1 },
    { type: 'crane', want: prof.buildCrane ? 1 : 0, minTier: 1 },
    { type: 'factory', want: 1, minTier: 1 },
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
      // Proactively build a Power Plant first if the next structure would drop power below headroom!
      const stepPower = BUILDINGS[step.type]?.power || 0;
      if (
        step.type !== 'power' &&
        stepPower < 0 &&
        projectedPower + stepPower < 5 &&
        powerQueued < 2 &&
        sim.canBuildStructure(teamId, 'power').ok
      ) {
        sim.queueBuilding(teamId, 'power', idleProd.id);
        return;
      }
      sim.queueBuilding(teamId, step.type, idleProd.id);
      return;
    }
  }
}

function queueNextDefenses(sim, team, prof, myBuildings, producers, projectedPower) {
  const teamId = team.id;
  const idleProd = producers.find(
    (p) => !p.poweredDown && getBuildSlots(p, QUEUE_TAB.DEFENSES).length < 1
  );
  if (!idleProd) return;
  if (team.credits < 900) return;

  // Let early core economy (Barracks + War Factory) come online before spending heavily on turrets
  const hasFactory = countBldg(myBuildings, 'factory') > 0;
  if (!hasFactory && team.credits < 2400) return;

  const has = (t) => countBldg(myBuildings, t) + countQueued(producers, QUEUE_TAB.DEFENSES, t);

  // Superweapon on Tier 4 difficulties once Tech Center is online!
  if (prof.useSuper && prof.maxTier >= 4 && has('superweapon') < 1 && team.credits > 2400) {
    if (sim.canBuildStructure(teamId, 'superweapon').ok) {
      const swPower = BUILDINGS.superweapon.power || -25;
      if (projectedPower + swPower < 5) {
        team.ai._needPower = true;
        return;
      }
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
      const defPower = BUILDINGS[dtType]?.power || 0;
      if (defPower < 0 && projectedPower + defPower < 5) {
        team.ai._needPower = true;
        return;
      }
      sim.queueBuilding(teamId, dtType, idleProd.id);
      return;
    }
  }
}

function manageExpansionAndUtility(sim, team, prof, myBuildings, myUnits, homeBase, mainFieldRatio) {
  const s = sim.state;
  const teamId = team.id;
  const isGdi = team.faction === 'gdi';
  const expPos = s.map.expansions[teamId];

  // 1) Smart Expansion (disabled on Easy so beginner never gets out-macro'd!)
  const fieldDepleted = mainFieldRatio < 0.55;
  const shouldExpand = prof.allowExpand !== false && !team.ai.expanded && expPos && (fieldDepleted || s.time >= prof.expandAt);

  if (shouldExpand) {
    const expUnitType = isGdi ? 'gdi_surveyor' : 'nod_emissary';
    const expUnit = myUnits.find((u) => u.type === expUnitType);
    const hasOutpost = myBuildings.some((b) => b.type === 'outpost');

    if (hasOutpost) {
      team.ai.expanded = true;
    } else if (expUnit) {
      if (dist(expUnit.x, expUnit.z, expPos.x, expPos.z) <= 8.5) {
        sim.triggerUnitAbility([expUnit.id], 'deploy');
      } else if (expUnit.order === 'idle' || dist(expUnit.moveX, expUnit.moveZ, expPos.x, expPos.z) > 10) {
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

  // 2) Capture nearest neutral Tiberium Spike with an Engineer (disabled on Easy!)
  if (prof.allowSpikes !== false) {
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
}

function queueUnits(sim, team, prof, myBuildings, myUnits, enemyUnits) {
  const teamId = team.id;
  const isGdi = team.faction === 'gdi';
  const isEasy = team.difficulty === 'easy';
  const combatUnits = myUnits.filter((u) => !u.spec.harvester && !u.spec.engineer && !u.spec.deployTo);
  const combatCount = combatUnits.length;

  // 1) Keep Harvester economy healthy (capped strictly to 1 on Easy!)
  const refCount = countBldg(myBuildings, 'refinery');
  const harvType = isGdi ? 'gdi_harv' : 'nod_harv';
  const harvCount = myUnits.filter((u) => u.spec.harvester).length;
  const facs = sim.getProducersForTab(teamId, QUEUE_TAB.VEHICLES);
  const desiredHarvs = Math.min(prof.maxHarvs ?? 4, Math.max(1, refCount + (isEasy ? 0 : 1)));

  if (refCount > 0 && harvCount < desiredHarvs && facs.length > 0) {
    const harvQueued = facs.some((f) => f.queues[QUEUE_TAB.VEHICLES]?.some((it) => it.type === harvType));
    if (!harvQueued && team.credits >= 900 && sim.canTrainUnit(teamId, harvType).ok) {
      sim.queueUnit(teamId, harvType);
    }
  }

  if (combatCount >= prof.armyCap || team.credits < 450) return;

  const enemyHasAir = enemyUnits.some((u) => u.spec.air);
  const aaCount = combatUnits.filter((u) => u.spec.vsAir).length;
  const needAA = enemyHasAir || aaCount < Math.max(2, Math.floor(combatCount * 0.25));
  const maxQueue = isEasy ? 1 : 2;

  // 2) Infantry production (mix anti-infantry, anti-armor/AA missile squads, and Tier 2/3 elites)
  const racks = sim.getProducersForTab(teamId, QUEUE_TAB.INFANTRY);
  for (const r of racks) {
    if (r.poweredDown || r.queues[QUEUE_TAB.INFANTRY].length >= maxQueue) continue;
    const pool = isGdi
      ? ['gdi_zone', 'gdi_grenadier', 'gdi_sniper', 'gdi_missile', 'gdi_rifle']
      : ['nod_blackhand', 'nod_shadow', 'nod_rocket', 'nod_militant'];
    const choice = pickTrainable(sim, teamId, pool, prof.maxTier, needAA);
    if (choice) sim.queueUnit(teamId, choice, r.id);
    if (isEasy) return; // Train only one unit at a time on Easy
  }

  // 3) Vehicle production (tanks, anti-air recon, heavy armor, artillery & epics)
  for (const f of facs) {
    if (f.poweredDown || f.queues[QUEUE_TAB.VEHICLES].length >= maxQueue) continue;
    const pool = isGdi
      ? ['gdi_marv', 'gdi_mammoth', 'gdi_jugg', 'gdi_predator', 'gdi_pitbull', 'gdi_apc']
      : ['nod_redeemer', 'nod_avatar', 'nod_stealth', 'nod_flame', 'nod_scorpion', 'nod_bike'];
    const choice = pickTrainable(sim, teamId, pool, prof.maxTier, needAA);
    if (choice) sim.queueUnit(teamId, choice, f.id);
    if (isEasy) return;
  }

  // 4) Aircraft production (disabled on Easy!)
  if (prof.allowAir === false) return;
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

  // Weight toward AA if needed, otherwise favor higher-tier combined-arms variety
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
  if (prof.allowUpgrades === false) return;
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
    const hasExpRef = outpost && myBuildings.some((b) => b.type === 'refinery' && dist(b.x, b.z, outpost.x, outpost.z) < 26);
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
