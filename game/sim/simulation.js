// ============================================================================
// TIBERIUM WATCH V2 — Full C&C 3 Real-Time Tactical Simulation Engine (20 Hz)
// ============================================================================
import {
  MAP_HALF,
  GRID_RES,
  STANCE,
  CRUSH,
  ARMOR,
  DIR_MULT,
  VET_XP,
  VET_BONUSES,
  FACTION_THEME,
  QUEUE_TAB,
  ECON,
  getDamageMultiplier,
} from '../core/constants.js';
import {
  BUILDINGS,
  UNITS,
  UPGRADES,
  POWERS,
  DOCTRINES,
  getBuildingSpec,
  getFactionPowers,
} from '../core/factions.js';
import { getCampaignMission, markCampaignCompleted } from '../core/campaign.js';
import {
  createTeamState,
  createBuildingEntity,
  createUnitEntity,
  createHuskEntity,
} from '../core/state.js';
import { clamp, lerp, angDiff, angDamp, dist, dist2, hitArc } from '../core/math.js';
import { t } from '../core/i18n.js';
import { generateMap } from './mapgen.js';
import { updateAI } from './ai.js';

export class Simulation {
  constructor(state, bus) {
    this.state = state;
    this.bus = bus;
    this._evaCooldowns = new Map();
    this._fogTick = 0;
    this._lastGlobalFlankPopup = -99;
    this._astarBudget = 4;
  }

  allocId() {
    return this.state.nextId++;
  }

  // --------------------------------------------------------------------------
  // MATCH INITIALIZATION
  // --------------------------------------------------------------------------
  initMatch(opts = {}) {
    const s = this.state;
    const isTutorial = !!opts.tutorial;
    const mission = !isTutorial && opts.campaignId ? getCampaignMission(opts.campaignId) : null;
    const mapId = isTutorial ? 'dustbowl' : (mission?.mapId ?? opts.mapId ?? s.mapId ?? 'dustbowl');
    const playerFaction = isTutorial ? 'gdi' : (mission?.faction ?? opts.playerFaction ?? s.teams[0]?.faction ?? 'gdi');
    const enemyFaction = isTutorial ? 'nod' : (mission?.enemyFaction ?? opts.enemyFaction ?? (playerFaction === 'gdi' ? 'nod' : 'gdi'));
    const difficulty = isTutorial ? 'easy' : (mission?.difficulty ?? opts.difficulty ?? s.teams[1]?.difficulty ?? 'normal');
    const aiStyle = opts.aiStyle ?? s.teams[1]?.aiStyle ?? 'balanced';
    const seed = opts.seed ?? s.seed ?? 1337;
    const fogEnabled = isTutorial ? false : (opts.fogEnabled ?? s.fogEnabled ?? true);
    const preset = isTutorial ? 'classic' : (mission?.preset ?? opts.preset ?? s.preset ?? 'classic');

    s.tick = 0;
    s.time = 0;
    s.paused = false;
    s.speed = opts.speed ?? 1;
    s.phase = 'play';
    s.winnerTeam = null;
    s.mapId = mapId;
    s.seed = seed;
    s.fogEnabled = fogEnabled;
    s.preset = preset;
    s.playerTeam = 0;
    s.nextId = 1;

    s.teams = [
      createTeamState(0, playerFaction, true, difficulty, 'balanced'),
      createTeamState(1, enemyFaction, false, difficulty, aiStyle),
    ];

    s.buildings = [];
    s.units = [];
    s.husks = [];
    s.projectiles = [];
    s.strikes = [];
    s.scans = [];
    s.falloutZones = [];
    s.foxholes = [];
    s.selection = [];
    s.controlGroups = {};
    s.placingBuilding = null;
    s.commandMode = null;
    s.alerts = [];
    s.meteorTimer = isTutorial ? 9999 : (mission?.firstMeteorTime ?? 82);
    s.meteorCount = 0;
    s.telemetry = { nextSample: 0, samples: [] };
    s.tutorial = isTutorial ? { active: true, stepIndex: 0 } : null;
    s.campaign = mission
      ? {
          id: mission.id,
          number: mission.number,
          code: mission.code,
          title: mission.title,
          briefing: mission.briefing,
          objectives: mission.objectives.map((o) => ({
            id: o.id,
            label: o.label,
            done: false,
          })),
        }
      : null;

    this._evaCooldowns.clear();
    this._fogTick = 0;
    this._lastGlobalFlankPopup = -99;
    this._astarBudget = 4;

    // Generate full 180x180 theater map
    const map = generateMap(mapId, seed);
    s.map = map;

    // Populate live map world objects with unique simulation IDs
    s.tiberiumFields = map.initialTiberiumFields.map((f) => ({
      id: this.allocId(),
      x: f.x,
      z: f.z,
      blue: f.blue,
      fissure: { ...f.fissure },
      crystals: f.crystals.map((c) => ({ ...c })),
    }));

    s.bridges = map.initialBridges.map((b) => ({
      ...b,
      id: this.allocId(),
      kind: 'bridge',
      cells: b.cells.map(([gx, gz]) => [gx, gz]),
      hutA: { ...b.hutA },
      hutB: { ...b.hutB },
    }));
    // Sync live bridge array back onto map so heightAt() respects destroyed state
    map.activeBridges = s.bridges;

    s.garrisons = map.initialGarrisons.map((g) => ({
      ...g,
      id: this.allocId(),
      kind: 'garrison',
      squads: [],
    }));

    s.spikes = map.initialSpikes.map((sp) => ({
      ...sp,
      id: this.allocId(),
      kind: 'spike',
    }));

    s.fog = new Uint8Array(GRID_RES * GRID_RES);
    s.fog.fill(fogEnabled ? 0 : 2);

    if (isTutorial) {
      // Safe, welcoming beginner Bootcamp layout!
      this._spawnStartingBase(0, 'classic');
      s.teams[0].credits = 14000;
      s.teams[0].creditsDisplay = 14000;
      const pStart = map.spec.starts[0];
      const baseYaw = -Math.PI * 0.75;
      // Live Command Post (radar) on Step 1 so the Mini-Map is online & clickable immediately,
      // plus a backup Power Plant so base power stays green even if the player skips Step 3.
      const pwrSpot = map.findFreeSpot(pStart.x - 14, pStart.z - 1, (BUILDINGS.power?.radius || 3) + 0.5);
      this._spawnBuildingDirect(0, 'power', pwrSpot.x, pwrSpot.z, baseYaw, true);
      const radSpot = map.findFreeSpot(pStart.x - 3, pStart.z + 10, (BUILDINGS.radar?.radius || 3.4) + 0.5);
      this._spawnBuildingDirect(0, 'radar', radSpot.x, radSpot.z, baseYaw, true);

      const starterArmy = ['gdi_predator', 'gdi_predator', 'gdi_pitbull', 'gdi_pitbull', 'gdi_rifle', 'gdi_rifle'];
      for (let i = 0; i < starterArmy.length; i++) {
        const ang = -0.9 + i * 0.35;
        const spot = map.findFreeSpot(pStart.x + 14 + Math.cos(ang) * 7, pStart.z - 12 + Math.sin(ang) * 7, 1.8, s.units);
        this._spawnUnitDirect(0, starterArmy[i], spot.x, spot.z, baseYaw);
      }

      // Compact, accessible Nod Training Outpost right across the central bridge!
      const ox = 24;
      const oz = -22;
      this._spawnBuildingDirect(1, 'power', ox - 7, oz - 5, Math.PI * 0.25, true);
      this._spawnBuildingDirect(1, 'barracks', ox + 4, oz + 2, Math.PI * 0.25, true);
      const outpostGuards = ['nod_scorpion', 'nod_militant', 'nod_militant'];
      for (let i = 0; i < outpostGuards.length; i++) {
        const spot = map.findFreeSpot(ox - 6 + i * 4.5, oz + 8, 1.8, s.units);
        this._spawnUnitDirect(1, outpostGuards[i], spot.x, spot.z, Math.PI * 0.25);
      }
    } else {
      // Spawn starting bases for both teams
      for (let teamId = 0; teamId < 2; teamId++) {
        this._spawnStartingBase(teamId, preset);
      }
    }

    // Apply scripted Campaign mission starting forces, credits & weather
    if (mission) {
      if (mission.startingCredits) {
        s.teams[0].credits = mission.startingCredits;
        s.teams[0].creditsDisplay = mission.startingCredits;
      }
      const pStart = map.spec.starts[0];
      const eStart = map.spec.starts[1];
      if (Array.isArray(mission.startingUnits) && pStart) {
        for (let i = 0; i < mission.startingUnits.length; i++) {
          const ang = (i / mission.startingUnits.length) * Math.PI * 2;
          const spot = map.findFreeSpot(pStart.x + Math.cos(ang) * 14, pStart.z + Math.sin(ang) * 14, 1.8, s.units);
          this._spawnUnitDirect(0, mission.startingUnits[i], spot.x, spot.z, pStart.yaw || 0);
        }
      }
      if (Array.isArray(mission.enemyBonusBuildings) && eStart) {
        for (let i = 0; i < mission.enemyBonusBuildings.length; i++) {
          const bType = mission.enemyBonusBuildings[i];
          if (s.buildings.some((b) => !b.dead && b.team === 1 && b.type === bType)) continue;
          const ang = i * 1.45 + 0.6;
          const bx = clamp(eStart.x + Math.cos(ang) * 14, -MAP_HALF + 10, MAP_HALF - 10);
          const bz = clamp(eStart.z + Math.sin(ang) * 14, -MAP_HALF + 10, MAP_HALF - 10);
          this._spawnBuildingDirect(1, bType, bx, bz, eStart.yaw || 0, true);
        }
      }
      if (Array.isArray(mission.enemyStartingUnits) && eStart) {
        for (let i = 0; i < mission.enemyStartingUnits.length; i++) {
          const ang = (i / mission.enemyStartingUnits.length) * Math.PI * 2;
          const spot = map.findFreeSpot(eStart.x + Math.cos(ang) * 14, eStart.z + Math.sin(ang) * 14, 1.8, s.units);
          this._spawnUnitDirect(1, mission.enemyStartingUnits[i], spot.x, spot.z, eStart.yaw || 0);
        }
      }
      if (mission.id === 'm2_emerald_storm') {
        s.ionStorm = { active: true, intensity: 0.7, timer: 32, duration: 32, boltCd: 1.5 };
      }
    }

    this._recalcTeamStats();
    this._updateFogAndStealth();

    this.bus.emit('match:start', { state: s });
    this._emitEva(s.playerTeam, 'evaOnline', {
      text: isTutorial
        ? 'Welcome to Commander Bootcamp! Follow the guide at the top of the screen.'
        : mission
        ? mission.evaIntro
        : t('evaOnline', 'Battlefield control established.'),
      sound: 'eva_online',
      voice: 'online',
      color: FACTION_THEME[playerFaction].primary,
    });
  }

  _spawnStartingBase(teamId, preset) {
    const s = this.state;
    const team = s.teams[teamId];
    const faction = team.faction;
    const start = s.map.starts[teamId];
    const dir = teamId === 0 ? 1 : -1; // Team 0 faces (+1, -1) NE; Team 1 faces (-1, +1) SW
    const baseYaw = start.yaw;

    // Helper to place starting structure cleanly
    const placeInit = (type, ox, oz, yaw = baseYaw) => {
      const targetX = start.x + ox * dir;
      const targetZ = start.z + oz * dir;
      const spot = s.map.findFreeSpot(targetX, targetZ, (BUILDINGS[type]?.radius || 3) + 0.5);
      return this._spawnBuildingDirect(teamId, type, spot.x, spot.z, yaw, true);
    };

    const spawnInitUnit = (type, ox, oz, yaw = baseYaw, airfield = null) => {
      const targetX = start.x + ox * dir;
      const targetZ = start.z + oz * dir;
      const spec = UNITS[type];
      const spot = spec.air
        ? { x: targetX, z: targetZ }
        : s.map.findFreeSpot(targetX, targetZ, (spec.rad || 1.5) + 0.4, s.units);
      const u = this._spawnUnitDirect(teamId, type, spot.x, spot.z, yaw);
      if (airfield && u && spec.air) {
        this._assignAirfieldPad(u, airfield);
      }
      return u;
    };

    const isEasyAi = !team.isHuman && team.difficulty === 'easy';
    if (preset === 'epic') {
      if (isEasyAi) {
        // Easy AI starts with a compact, approachable Tier-1 forward base (NO turrets, NO Tech Center, NO Crane)
        team.credits = 4500;
        team.creditsDisplay = 4500;
        placeInit('cyard', 0, 0);
        placeInit('power', -9, -6);
        placeInit('power', -14, -1);
        placeInit('refinery', 6, -15);
        placeInit('barracks', 11, -3);
        placeInit('factory', 11, -11);
      } else {
        team.credits = 14000;
        team.creditsDisplay = 14000;

        // Full Tier 3 base with healthy power surplus (115/96) & live Radar
        placeInit('cyard', 0, 0);
        placeInit('crane', -10, 5);
        placeInit('power', -9, -6);
        placeInit('power', -14, -1);
        placeInit('power', -15, -7);
        placeInit('power', -19, -2);
        placeInit('refinery', 6, -15);
        placeInit('silo', 1, -18);
        placeInit('barracks', 11, -3);
        placeInit('factory', 11, -11);
        placeInit('radar', -3, 10);
        var airfield = placeInit('airfield', -13, 12);
        placeInit('armory', 5, 10);
        placeInit('techcenter', -5, -14);
        placeInit('def_antiinf', 17, -14);
        placeInit('def_antiveh', 16, -21);
      }

      // Neat forward staging lines facing the enemy (zero overlapping units on frame 1!)
      const toCenterLen = Math.hypot(-start.x, -start.z) || 1;
      const fx = -start.x / toCenterLen;
      const fz = -start.z / toCenterLen;
      const rx = fz;
      const rz = -fx;
      const frontYaw = Math.atan2(fx, fz);

      const spawnStageLine = (types, forwardDist, spacing) => {
        const half = (types.length - 1) * 0.5;
        for (let i = 0; i < types.length; i++) {
          const type = types[i];
          const spec = UNITS[type];
          const lat = (i - half) * spacing;
          const wx = start.x + fx * forwardDist + rx * lat;
          const wz = start.z + fz * forwardDist + rz * lat;
          const spot = s.map.findFreeSpot(wx, wz, (spec.rad || 1.5) + 0.75, s.units);
          this._spawnUnitDirect(teamId, type, spot.x, spot.z, frontYaw);
        }
      };

      // Mixed-arms strike force in crisp staging ranks (light, welcoming guard on Easy!)
      if (faction === 'gdi') {
        if (isEasyAi) {
          spawnStageLine(['gdi_predator', 'gdi_pitbull'], 28.5, 6.4);
          spawnStageLine(['gdi_rifle', 'gdi_rifle'], 22.0, 5.2);
        } else {
          spawnStageLine(['gdi_predator', 'gdi_mammoth', 'gdi_predator', 'gdi_mammoth', 'gdi_predator'], 31.5, 5.8);
          spawnStageLine(['gdi_pitbull', 'gdi_jugg', 'gdi_pitbull'], 26.2, 6.0);
          spawnStageLine(['gdi_sniper', 'gdi_zone', 'gdi_rifle', 'gdi_zone', 'gdi_missile'], 21.5, 4.4);
          spawnInitUnit('gdi_orca', -12, 11, frontYaw, airfield);
          spawnInitUnit('gdi_orca', -14, 13, frontYaw, airfield);
        }
      } else {
        if (isEasyAi) {
          spawnStageLine(['nod_scorpion', 'nod_bike'], 28.5, 6.4);
          spawnStageLine(['nod_militant', 'nod_militant'], 22.0, 5.2);
        } else {
          spawnStageLine(['nod_scorpion', 'nod_avatar', 'nod_scorpion', 'nod_scorpion', 'nod_avatar', 'nod_scorpion'], 31.5, 5.4);
          spawnStageLine(['nod_bike', 'nod_flame', 'nod_stealth', 'nod_bike'], 26.2, 5.4);
          spawnStageLine(['nod_rocket', 'nod_blackhand', 'nod_militant', 'nod_blackhand'], 21.5, 4.6);
          spawnInitUnit('nod_venom', -12, 11, frontYaw, airfield);
          spawnInitUnit('nod_venom', -14, 13, frontYaw, airfield);
          spawnInitUnit('nod_vertigo', -11, 14, frontYaw, airfield);
        }
      }
    } else {
      // Classic Skirmish start (forgiving economy buffer for Human on Easy!)
      const startCreds = isEasyAi
        ? 6000
        : (team.isHuman && team.difficulty === 'easy' ? 12500 : ECON.START_CREDITS);
      team.credits = startCreds;
      team.creditsDisplay = startCreds;

      placeInit('cyard', 0, 0);
      placeInit('power', -9, -5);
      placeInit('refinery', 6, -15);
      spawnInitUnit(faction === 'gdi' ? 'gdi_rifle' : 'nod_militant', 11, -7);
    }
  }

  _spawnBuildingDirect(teamId, type, x, z, yaw = 0, instant = false) {
    const s = this.state;
    const team = s.teams[teamId];
    const y = s.map.rawHeightAt(x, z);
    const b = createBuildingEntity(this.allocId(), teamId, team.faction, type, x, y, z, yaw, instant);
    if (!team.isHuman && team.difficulty === 'easy') {
      b.maxHp = Math.max(200, Math.round(b.maxHp * 0.70));
      b.hp = Math.max(100, Math.round(b.hp * 0.70));
    }
    s.buildings.push(b);
    s.map.markFootprint(x, z, b.radius * 0.92, true);
    team.stats.buildingsBuilt++;

    // Push friendly ground units gently out of building footprint
    for (let i = 0; i < s.units.length; i++) {
      const u = s.units[i];
      if (u.dead || u.spec.air) continue;
      const minD = b.radius + u.radius + 0.8;
      const d = dist(u.x, u.z, x, z);
      if (d < minD) {
        const ang = d > 0.01 ? Math.atan2(u.z - z, u.x - x) : 0;
        u.x = clamp(x + Math.cos(ang) * (minD + 0.5), -MAP_HALF + 3, MAP_HALF - 3);
        u.z = clamp(z + Math.sin(ang) * (minD + 0.5), -MAP_HALF + 3, MAP_HALF - 3);
        u.y = s.map.heightAt(u.x, u.z);
      }
    }

    // Bind default active queue producers if unset
    if (b.spec.queueGrants) {
      for (const tab of b.spec.queueGrants) {
        if (!team.activeQueueProducer[tab]) team.activeQueueProducer[tab] = b.id;
      }
    }
    if (b.spec.produces && !team.activeQueueProducer[b.spec.produces]) {
      team.activeQueueProducer[b.spec.produces] = b.id;
    }

    if (type === 'superweapon') {
      team.superweapon.buildingId = b.id;
      team.superweapon.charge = 0;
      team.superweapon.ready = false;
    }

    this.bus.emit('building:placed', { building: b });

    if (instant) {
      this._onBuildingComplete(b, true);
    }
    return b;
  }

  _onBuildingComplete(b, silent = false) {
    b.constructProg = 1;
    const team = this.state.teams[b.team];
    if (b.spec.spawnsHarvester && !b._harvSpawned) {
      b._harvSpawned = true;
      const harvType = b.faction === 'gdi' ? 'gdi_harv' : 'nod_harv';
      const spot = this.state.map.findFreeSpot(
        b.x + Math.sin(b.yaw) * (b.radius + 3.2),
        b.z + Math.cos(b.yaw) * (b.radius + 3.2),
        2.0,
        this.state.units
      );
      const h = this._spawnUnitDirect(b.team, harvType, spot.x, spot.z, b.yaw);
      if (h) {
        h.harvRefId = b.id;
        h.harvState = 'seek';
      }
    }
    if (!silent) {
      this.bus.emit('building:complete', { building: b });
    }
    if (b.type === 'superweapon' && !team.superweapon.buildingId) {
      team.superweapon.buildingId = b.id;
    }
  }

  _spawnUnitDirect(teamId, type, x, z, yaw = 0) {
    const s = this.state;
    const team = s.teams[teamId];
    const spec = UNITS[type];
    if (!spec) return null;
    const groundY = s.map.heightAt(x, z);
    const y = spec.air ? groundY + 7.5 : groundY;
    const u = createUnitEntity(this.allocId(), teamId, team.faction, type, x, y, z, yaw);
    this._applyTeamUpgradesToUnit(u, team);
    s.units.push(u);
    team.stats.unitsBuilt++;
    this.bus.emit('unit:spawned', { unit: u });
    return u;
  }

  _applyTeamUpgradesToUnit(u, team) {
    const spec = u.spec;
    let hpMult = !team.isHuman && team.difficulty === 'easy' ? 0.72 : 1.0;
    if (
      team.upgrades.gdi_armor &&
      (u.type === 'gdi_rifle' || u.type === 'gdi_missile' || u.type === 'gdi_grenadier' || u.type === 'gdi_zone')
    ) {
      hpMult *= 1.3;
    }
    if (team.upgrades.nod_dozer && u.type === 'nod_scorpion') {
      hpMult *= 1.25;
    }
    const vetMult = VET_BONUSES[u.vet]?.hp || 1.0;
    const baseMax = spec.squadSize ? spec.squadSize * spec.memberHp : spec.hp;
    const newMax = Math.round(baseMax * hpMult * vetMult);
    if (newMax !== u.maxHp) {
      const ratio = u.maxHp > 0 ? u.hp / u.maxHp : 1;
      u.maxHp = newMax;
      u.hp = Math.min(newMax, Math.round(newMax * ratio));
      const perMem = newMax / Math.max(1, u.members.length);
      for (let i = 0; i < u.members.length; i++) {
        u.members[i].maxHp = perMem;
        if (u.members[i].alive) {
          u.members[i].hp = Math.min(perMem, Math.max(1, perMem * ratio));
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // MAIN 20 HZ SIMULATION TICK
  // --------------------------------------------------------------------------
  step(dt) {
    const s = this.state;
    if (s.paused || (s.phase !== 'play' && s.phase !== 'title')) return;
    const isTitleDemo = s.phase === 'title';

    s.tick++;
    s.time += dt;
    this._astarBudget = 4;

    // Smooth rolling cash display
    for (let i = 0; i < s.teams.length; i++) {
      const team = s.teams[i];
      const diff = team.credits - team.creditsDisplay;
      if (Math.abs(diff) < 1) {
        team.creditsDisplay = team.credits;
      } else {
        team.creditsDisplay += diff * Math.min(1, dt * 10);
      }
    }

    // 1) Save previous transforms on units for smooth render interpolation
    for (let i = 0; i < s.units.length; i++) {
      const u = s.units[i];
      u.prevX = u.x;
      u.prevY = u.y;
      u.prevZ = u.z;
      u.prevYaw = u.yaw;
      u.prevTurretYaw = u.turretYaw;
    }

    // 2) Recalculate power, storage, radar, timers, research & superweapons
    this._recalcTeamStats();
    this._updateTeamTimers(dt);

    // 2b) Dynamic Ion Storm Weather Cycle & Blue Tiberium Meteor Events + Campaign Objectives + Telemetry
    this._updateIonStorm(dt);
    if (!isTitleDemo) {
      this._updateMapEvents(dt);
      this._sampleTelemetry();
    }

    // 3) Tiberium regrowth & toxicity (surges +100% during Ion Storms!)
    this._updateTiberium(s.ionStorm?.active ? dt * 2.0 : dt);

    // 4) Tiberium Spikes income
    this._updateSpikes(dt);

    // 5) Buildings (unfold, repair, multi-queue production, repair drones, healing, defenses)
    this._updateBuildings(dt);

    // 6) Garrisons & Foxholes
    this._updateGarrisons(dt);
    this._updateFoxholes(dt);

    // 7) Units (jumpjets, harvesters, air pads, special orders, movement, RVO, crushing, combat)
    this._updateUnits(dt);

    // 8) Projectiles
    this._updateProjectiles(dt);

    // 9) Active Support Power / Superweapon Strikes & Scans
    this._updateStrikes(dt);
    this._updateScans(dt);

    // 10) Fog of War & Stealth Detection (throttled to ~6.7 Hz)
    this._fogTick++;
    if (this._fogTick >= 3) {
      this._fogTick = 0;
      this._updateFogAndStealth();
    }

    // 11) Skirmish AI (both teams run AI during live Title Screen showcase; paused during Bootcamp Tutorial!)
    for (let i = 0; i < s.teams.length; i++) {
      const team = s.teams[i];
      if ((!team.isHuman || isTitleDemo) && !team.eliminated && !(s.tutorial?.active && !isTitleDemo)) {
        updateAI(this, team, dt);
      }
    }

    // 12) Cleanup dead entities & win/loss evaluation (never end title showcase)
    if (!isTitleDemo) {
      this._cleanupAndCheckVictory();
    } else {
      s.units = s.units.filter((u) => !u.dead);
      s.buildings = s.buildings.filter((b) => !b.dead);
    }
  }

  _updateMapEvents(dt) {
    const s = this.state;
    // 1. Dynamic Blue Tiberium Meteor Strikes (contested high-value crystal hotspots!)
    if (s.phase === 'play' && s.tiberiumFields && s.tiberiumFields.length > 0) {
      s.meteorTimer = (s.meteorTimer ?? 85) - dt;
      if (s.meteorTimer <= 0) {
        s.meteorTimer = 95 + Math.random() * 25;
        this._spawnTiberiumMeteor();
      }
    }

    // 2. Scripted Campaign Mission Live Objectives & Rewards
    if (s.phase === 'play' && s.campaign) {
      this._updateCampaignObjectives();
    }
  }

  _spawnTiberiumMeteor() {
    const s = this.state;
    const blueFields = s.tiberiumFields.filter((f) => f.blue);
    const pool = blueFields.length > 0 ? blueFields : s.tiberiumFields;
    if (pool.length === 0) return;
    const targetField = pool[Math.floor(Math.random() * pool.length)];
    const mx = targetField.x + (Math.random() - 0.5) * 6;
    const mz = targetField.z + (Math.random() - 0.5) * 6;
    const my = s.map?.heightAt ? s.map.heightAt(mx, mz) : 0;

    // Replenish & supercharge field with rich Blue Tiberium crystals!
    targetField.blue = true;
    for (let i = 0; i < targetField.crystals.length; i++) {
      const c = targetField.crystals[i];
      c.maxAmount = Math.max(c.maxAmount || 360, 460);
      c.amount = c.maxAmount;
    }
    s.meteorCount = (s.meteorCount || 0) + 1;

    if (this.bus) {
      this.bus.emit('meteor:strike', { x: mx, y: my, z: mz });
      this.bus.emit('scar:decal', { kind: 'crater', x: mx, z: mz, radius: 7.5, yaw: Math.random() * Math.PI * 2 });
      this.bus.emit('ui:ping', { team: s.playerTeam, x: mx, z: mz, color: '#48f4ff' });
      this.bus.emit('eva:alert', {
        team: s.playerTeam,
        text: 'Blue Tiberium meteor impact! Rich crystals detected.',
        x: mx,
        z: mz,
        color: '#48f4ff',
        sound: 'eva_alert',
      });
    }
  }

  _updateCampaignObjectives() {
    const s = this.state;
    const mission = getCampaignMission(s.campaign.id);
    if (!mission) return;

    let allDone = true;
    for (let i = 0; i < mission.objectives.length; i++) {
      const def = mission.objectives[i];
      const live = s.campaign.objectives[i];
      if (!live) continue;
      if (!live.done && typeof def.check === 'function' && def.check(s)) {
        live.done = true;
        this._emitEva(s.playerTeam, `camp_obj_${def.id}`, {
          text: def.rewardText || `Objective complete: ${def.label}`,
          sound: 'upgrade_complete',
          color: '#38e882',
        });
        // Grant scripted mid-mission reinforcements / credits / XP / superweapon boost!
        const pTeam = s.teams[s.playerTeam];
        if (def.rewardCredits && pTeam) pTeam.credits += def.rewardCredits;
        if (def.rewardXp && pTeam) this.grantCommandXp(s.playerTeam, def.rewardXp);
        if (def.rewardSuperBoost && pTeam?.superweapon) {
          pTeam.superweapon.charge = Math.min(
            pTeam.superweapon.maxCharge,
            (pTeam.superweapon.charge || 0) + pTeam.superweapon.maxCharge * def.rewardSuperBoost
          );
        }
        if (Array.isArray(def.rewardUnits)) {
          const cy = s.buildings.find((b) => !b.dead && b.team === s.playerTeam && b.type === 'cyard') || s.buildings.find((b) => !b.dead && b.team === s.playerTeam);
          const rx = cy ? cy.x : (s.map?.spec?.starts?.[0]?.x || -58);
          const rz = cy ? cy.z : (s.map?.spec?.starts?.[0]?.z || 58);
          for (let k = 0; k < def.rewardUnits.length; k++) {
            const spot = s.map.findFreeSpot(rx + (k - 0.5) * 4.5, rz - 9, 1.8, s.units);
            const u = this._spawnUnitDirect(s.playerTeam, def.rewardUnits[k], spot.x, spot.z, 0);
            if (u) u.vet = 1;
          }
        }
      }
      if (!live.done) allDone = false;
    }

    if (allDone && s.phase === 'play') {
      s.phase = 'victory';
      s.winnerTeam = s.playerTeam;
      markCampaignCompleted(mission.id);
      this._emitEva(s.playerTeam, 'camp_victory', {
        text: `Mission accomplished: ${mission.title}!`,
        sound: 'eva_victory',
        color: '#38e882',
      });
      this.bus.emit('match:end', { winner: s.playerTeam, campaignId: mission.id });
    }
  }

  _sampleTelemetry() {
    const s = this.state;
    if (!s.telemetry || s.phase !== 'play') return;
    if (s.time < s.telemetry.nextSample) return;
    s.telemetry.nextSample = s.time + 10;
    const calcArmyVal = (tid) => {
      let val = 0;
      for (const u of s.units) {
        if (!u.dead && u.team === tid) val += u.spec?.cost || 500;
      }
      return val;
    };
    const p = s.teams[0];
    const e = s.teams[1];
    s.telemetry.samples.push({
      t: Math.round(s.time),
      pCred: Math.round(p?.credits || 0),
      eCred: Math.round(e?.credits || 0),
      pArmy: calcArmyVal(0),
      eArmy: calcArmyVal(1),
      pKills: (p?.stats?.unitsKilled || 0) + (p?.stats?.buildingsDestroyed || 0) * 3,
      eKills: (e?.stats?.unitsKilled || 0) + (e?.stats?.buildingsDestroyed || 0) * 3,
    });
    if (s.telemetry.samples.length > 90) s.telemetry.samples.shift();
  }

  // --------------------------------------------------------------------------
  // COMMANDER DOCTRINE XP & PERK UNLOCKING
  // --------------------------------------------------------------------------
  grantCommandXp(teamId, amount) {
    const team = this.state.teams[teamId];
    if (!team || !team.isHuman || amount <= 0) return;
    team.commandXp = (team.commandXp || 0) + amount;
    const thresholds = [0, 320, 750, 1300, 2000, 2900, 4000];
    let nextRank = team.commandRank || 1;
    while (nextRank < thresholds.length && team.commandXp >= thresholds[nextRank]) {
      nextRank++;
      team.doctrinePoints = (team.doctrinePoints || 0) + 1;
      team.commandRank = nextRank;
      this._emitEva(teamId, `cmd_rank_${nextRank}`, {
        text: `Commander Rank ${nextRank} reached! New Doctrine Point available.`,
        sound: 'upgrade_complete',
        color: '#ffd84d',
      });
    }
  }

  unlockDoctrine(teamId, doctrineId) {
    const team = this.state.teams[teamId];
    const doc = DOCTRINES[doctrineId];
    if (!team || !doc || doc.faction !== team.faction) return false;
    if (team.doctrines[doctrineId]) return false;
    if ((team.doctrinePoints || 0) <= 0) return false;

    team.doctrinePoints--;
    team.doctrines[doctrineId] = true;

    // Recompute stacked passive doctrine modifiers
    const mods = {
      powerMult: 1,
      prodMult: 1,
      harvestMult: 1,
      vehArmorMult: 1,
      dmgMult: 1,
      superChargeMult: 1,
      powerCdMult: 1,
      speedMult: 1,
    };
    for (const id of Object.keys(team.doctrines)) {
      const d = DOCTRINES[id];
      if (!d || !d.mods) continue;
      for (const k in d.mods) {
        mods[k] = (mods[k] || 1) * d.mods[k];
      }
    }
    team.doctrineMods = mods;

    // Instant tactical effects!
    if (doc.instantCredits) {
      team.credits += doc.instantCredits;
    }
    if (doc.instantHeal) {
      for (const u of this.state.units) {
        if (!u.dead && u.team === teamId) {
          this._healSquad(u, u.maxHp * doc.instantHeal);
        }
      }
    }
    if (doc.mods?.vehArmorMult) {
      for (const u of this.state.units) {
        if (!u.dead && u.team === teamId && !u.spec.squadSize) {
          const boost = doc.mods.vehArmorMult;
          u.maxHp = Math.round(u.maxHp * boost);
          u.hp = Math.min(u.maxHp, Math.round(u.hp * boost));
        }
      }
    }
    if (Array.isArray(doc.instantUnits) && doc.instantUnits.length > 0) {
      const cy = this.state.buildings.find((b) => !b.dead && b.team === teamId && b.type === 'cyard')
        || this.state.buildings.find((b) => !b.dead && b.team === teamId);
      const sx = cy ? cy.x : (this.state.map?.spec?.starts?.[teamId]?.x || 0);
      const sz = cy ? cy.z : (this.state.map?.spec?.starts?.[teamId]?.z || 0);
      for (let i = 0; i < doc.instantUnits.length; i++) {
        const ang = (i / doc.instantUnits.length) * Math.PI * 2;
        const spot = this.state.map.findFreeSpot(sx + Math.cos(ang) * 10, sz + Math.sin(ang) * 10, 1.8, this.state.units);
        const u = this._spawnUnitDirect(teamId, doc.instantUnits[i], spot.x, spot.z, 0);
        if (u && doc.instantVet) u.vet = Math.max(u.vet || 0, doc.instantVet);
      }
      this.bus.emit('ui:ping', { team: teamId, x: sx, z: sz, color: '#ffd84d' });
    }

    this._recalcTeamStats();
    this._emitEva(teamId, `doc_${doctrineId}`, {
      text: `Doctrine activated: ${doc.name}!`,
      sound: 'upgrade_complete',
      color: '#ffd84d',
    });
    return true;
  }

  _updateIonStorm(dt) {
    const s = this.state;
    if (!s.ionStorm) {
      s.ionStorm = { active: false, intensity: 0, timer: 55, duration: 22, boltCd: 2.2 };
    }
    const st = s.ionStorm;
    if (!st.active) {
      st.intensity = Math.max(0, st.intensity - dt * 0.45);
      st.timer -= dt;
      if (st.timer <= 0) {
        st.active = true;
        st.timer = st.duration;
        st.boltCd = 1.1;
        if (s.phase === 'play' && this.bus) {
          this.bus.emit('eva:alert', {
            team: s.playerTeam,
            text: 'Ion storm approaching. Tiberium surge detected.',
            color: '#48e8ff',
            sound: 'evaAlert',
          });
        }
      }
    } else {
      st.intensity = Math.min(1, st.intensity + dt * 0.45);
      st.timer -= dt;
      st.boltCd -= dt;
      let flash = 0;
      if (st.boltCd <= 0) {
        st.boltCd = 2.0 + Math.random() * 2.8;
        flash = 0.85 + Math.random() * 0.45;
        // Dramatic sky-to-ground Ion Lightning Strike visual!
        const lx = (Math.random() - 0.5) * 110;
        const lz = (Math.random() - 0.5) * 110;
        const ly = s.map?.heightAt ? s.map.heightAt(lx, lz) : 0;
        if (this.bus) {
          this.bus.emit('weapon:fired', {
            wpn: 'railgun',
            faction: 'gdi',
            sx: lx + (Math.random() - 0.5) * 8,
            sy: ly + 42,
            sz: lz + (Math.random() - 0.5) * 8,
            tx: lx,
            ty: ly + 0.3,
            tz: lz,
          });
          this.bus.emit('projectile:impact', {
            x: lx,
            y: ly + 0.5,
            z: lz,
            splash: 4.5,
            blueTib: true,
          });
        }
      }
      if (this.bus) {
        this.bus.emit('weather:storm', { active: true, intensity: st.intensity, lightning: flash });
      }
      if (st.timer <= 0) {
        st.active = false;
        st.timer = 70 + Math.random() * 30;
      }
      return;
    }
    if (this.bus) {
      this.bus.emit('weather:storm', { active: false, intensity: st.intensity, lightning: 0 });
    }
  }

  // --------------------------------------------------------------------------
  // TEAM ECONOMY, POWER, RESEARCH & SUPERWEAPONS
  // --------------------------------------------------------------------------
  _recalcTeamStats() {
    const s = this.state;
    for (let i = 0; i < s.teams.length; i++) {
      const team = s.teams[i];
      team.powerGen = 0;
      team.powerUse = 0;
      team.storageCap = ECON.BASE_STORAGE;
      let radarBuilt = false;
      let swBuilding = null;

      for (let j = 0; j < s.buildings.length; j++) {
        const b = s.buildings[j];
        if (b.dead || b.team !== team.id) continue;
        if (b.constructProg < 0.99 && b.type !== 'cyard') continue;

        if (b.spec.storage && b.type !== 'cyard') {
          team.storageCap += b.spec.storage;
        }
        if (b.type === 'superweapon') {
          swBuilding = b;
        }
        if (b.poweredDown) continue;

        const pwr = b.spec.power || 0;
        if (pwr > 0) team.powerGen += pwr;
        else if (pwr < 0) team.powerUse += -pwr;

        if (b.spec.grantsRadar) radarBuilt = true;
      }

      const pwrMult = team.doctrineMods?.powerMult || 1.0;
      if (pwrMult !== 1.0) team.powerGen = Math.round(team.powerGen * pwrMult);
      team.lowPower = team.powerUse > team.powerGen;
      team.hasRadar = radarBuilt && !team.lowPower;

      if (swBuilding) {
        team.superweapon.buildingId = swBuilding.id;
      } else {
        team.superweapon.buildingId = null;
        team.superweapon.charge = 0;
        team.superweapon.ready = false;
      }
    }
  }

  _updateTeamTimers(dt) {
    const s = this.state;
    for (let i = 0; i < s.teams.length; i++) {
      const team = s.teams[i];
      if (team.eliminated) continue;

      const cdRate = 1 / Math.max(0.4, team.doctrineMods?.powerCdMult || 1.0);
      // Support power cooldowns
      for (const pid in team.powerCooldowns) {
        if (team.powerCooldowns[pid] > 0) {
          team.powerCooldowns[pid] = Math.max(0, team.powerCooldowns[pid] - dt * cdRate);
        }
      }

      // Research queue (continuous credit drain, slowed on low power)
      if (team.researchQueue) {
        const rq = team.researchQueue;
        const speedMult = (team.lowPower ? ECON.LOW_POWER_PROD_MULT : 1.0) * (team.doctrineMods?.prodMult || 1.0);
        const stepFrac = (dt * speedMult) / rq.time;
        const stepCost = rq.cost * stepFrac;
        const remainingCost = Math.max(0, rq.cost - rq.paid);
        const pay = Math.min(remainingCost, stepCost);

        if (pay <= 0.001 || team.credits >= pay) {
          team.credits = Math.max(0, team.credits - pay);
          rq.paid += pay;
          rq.progress = Math.min(1, rq.progress + stepFrac);
        }

        if (rq.progress >= 1) {
          team.upgrades[rq.id] = true;
          const upg = UPGRADES[rq.id];
          team.researchQueue = null;
          // Apply retroactively to all existing friendly units
          for (let k = 0; k < s.units.length; k++) {
            const u = s.units[k];
            if (!u.dead && u.team === team.id) {
              this._applyTeamUpgradesToUnit(u, team);
            }
          }
          this._emitEva(team.id, `upg_${rq.id}`, {
            text: `${upg ? upg.name : rq.id} complete.`,
            sound: 'upgrade_complete',
            voice: 'upgrade',
            color: FACTION_THEME[team.faction].accent,
          });
        }
      }

      // Superweapon charge countdown
      if (team.superweapon.buildingId) {
        const swB = this._findBuilding(team.superweapon.buildingId);
        if (swB && !swB.dead && swB.constructProg >= 0.99 && !swB.poweredDown && !team.lowPower) {
          if (!team.superweapon.ready) {
            team.superweapon.charge += dt * (team.doctrineMods?.superChargeMult || 1.0);
            if (team.superweapon.charge >= team.superweapon.maxCharge) {
              team.superweapon.charge = team.superweapon.maxCharge;
              team.superweapon.ready = true;
              const kind = team.faction === 'gdi' ? 'ion' : 'nuke';
              this.bus.emit('superweapon:ready', { team: team.id, kind });
              this._emitEva(team.id, 'superReady', {
                text: t('superReady', 'Superweapon ready!'),
                sound: 'super_ready',
                voice: 'super_ready',
                color: '#ff4848',
                x: swB.x,
                z: swB.z,
              });
            }
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // TIBERIUM REGROWTH, TOXICITY & BLUE CHAIN DETONATIONS
  // --------------------------------------------------------------------------
  _updateTiberium(dt) {
    const s = this.state;
    const regrowRate = 2.6 * dt;

    for (let i = 0; i < s.tiberiumFields.length; i++) {
      const f = s.tiberiumFields[i];
      for (let j = 0; j < f.crystals.length; j++) {
        const c = f.crystals[j];
        if (c.amount < c.maxAmount) {
          const dFis = dist(c.x, c.z, f.fissure.x, f.fissure.z);
          const prox = clamp(1.35 - dFis / 12, 0.35, 1.35);
          c.amount = Math.min(c.maxAmount, c.amount + regrowRate * prox);
        }
      }
    }

    // Toxicity DPS to unprotected human infantry walking over raw Tiberium
    if (s.tick % 4 === 0) {
      const dmgTick = ECON.TIB_TOXIC_DPS * (dt * 4);
      for (let i = 0; i < s.units.length; i++) {
        const u = s.units[i];
        if (u.dead || !u.spec.squadSize || u.spec.tibImmune || u.inFoxhole || u.jumpTimer > 0) continue;
        let toxic = false;
        for (let fIdx = 0; fIdx < s.tiberiumFields.length && !toxic; fIdx++) {
          const f = s.tiberiumFields[fIdx];
          if (dist2(u.x, u.z, f.x, f.z) > 169) continue; // > 13u away
          for (let cIdx = 0; cIdx < f.crystals.length; cIdx++) {
            const c = f.crystals[cIdx];
            if (c.amount > 40 && dist2(u.x, u.z, c.x, c.z) < 6.25) {
              toxic = true;
              break;
            }
          }
        }
        if (toxic) {
          this._damageUnit(u, dmgTick, 'gun', null, u.x, u.z, true);
        }
      }
    }
  }

  _checkBlueTiberiumExplosion(x, z, radius, forceTrigger = false) {
    const s = this.state;
    const hitR = Math.max(radius, 3.2);
    const hitR2 = hitR * hitR;
    for (let fIdx = 0; fIdx < s.tiberiumFields.length; fIdx++) {
      const f = s.tiberiumFields[fIdx];
      if (!f.blue) continue;
      if (dist2(x, z, f.x, f.z) > (14 + hitR) * (14 + hitR)) continue;
      for (let cIdx = 0; cIdx < f.crystals.length; cIdx++) {
        const c = f.crystals[cIdx];
        if (c.amount < 80) continue;
        if (dist2(x, z, c.x, c.z) <= hitR2) {
          if (forceTrigger || Math.random() < 0.72) {
            this._detonateBlueCrystal(f, c);
            return true; // Chain handles nearby crystals with dramatic stagger
          }
        }
      }
    }
    return false;
  }

  _detonateBlueCrystal(field, crystal) {
    const s = this.state;
    if (crystal.amount <= 0) return;
    const cx = crystal.x;
    const cy = crystal.y;
    const cz = crystal.z;
    crystal.amount = 0;

    const blastR = 7.5;
    this.bus.emit('tib:exploded', { x: cx, y: cy, z: cz, radius: blastR });
    this.bus.emit('scar:decal', { kind: 'crater', x: cx, z: cz, radius: 4.0, yaw: Math.random() * Math.PI * 2 });
    this._applyAreaDamage(cx, cz, blastR, 420, 'bomb', -1, null);

    // Queue staggered chain reaction to adjacent Blue crystals!
    for (let i = 0; i < field.crystals.length; i++) {
      const other = field.crystals[i];
      if (other === crystal || other.amount < 80) continue;
      if (dist2(cx, cz, other.x, other.z) <= 32) {
        s.strikes.push({
          id: this.allocId(),
          kind: 'blue_chain',
          team: -1,
          x: other.x,
          z: other.z,
          fieldId: field.id,
          crystalRef: other,
          timer: 0.16 + Math.random() * 0.14,
          duration: 0.25,
          progress: 0,
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // TIBERIUM SPIKES
  // --------------------------------------------------------------------------
  _updateSpikes(dt) {
    const s = this.state;
    for (let i = 0; i < s.spikes.length; i++) {
      const sp = s.spikes[i];
      if (sp.owner < 0) continue;
      const team = s.teams[sp.owner];
      if (!team || team.eliminated) continue;
      sp.payTimer += dt;
      if (sp.payTimer >= 1.2) {
        sp.payTimer -= 1.2;
        const payout = 25;
        team.credits += payout;
        team.stats.tiberiumHarvested += payout;
        if (sp.owner === s.playerTeam && s.tick % 48 === 0) {
          this.bus.emit('popup:text', {
            x: sp.x,
            y: sp.y + 4.8,
            z: sp.z,
            text: `+$${payout}`,
            color: '#44ff88',
          });
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // BUILDINGS: UNFOLD, REPAIR, MULTI-QUEUE PRODUCTION, DRONES, DEFENSES
  // --------------------------------------------------------------------------
  _updateBuildings(dt) {
    const s = this.state;

    for (let i = 0; i < s.buildings.length; i++) {
      const b = s.buildings[i];
      if (b.dead) continue;
      const team = s.teams[b.team];
      if (b._flash > 0) b._flash = Math.max(0, b._flash - dt * 3);

      // 1) Construction unfold animation (0 -> 1 over ~1.8s)
      if (b.constructProg < 1) {
        const prev = b.constructProg;
        b.constructProg = Math.min(1, b.constructProg + dt / 1.8);
        const delta = b.constructProg - prev;
        b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.75 * delta);
        if (b.constructProg >= 1) {
          this._onBuildingComplete(b, false);
        }
        continue;
      }

      // 2) Active repair mode
      if (b.repairing) {
        if (b.hp >= b.maxHp) {
          b.repairing = false;
        } else {
          const heal = Math.min(b.maxHp - b.hp, 65 * dt);
          const cost = (heal / b.maxHp) * b.spec.cost * ECON.REPAIR_COST_RATIO;
          if (team.credits >= cost) {
            team.credits -= cost;
            b.hp = Math.min(b.maxHp, b.hp + heal);
            if (b.hp >= b.maxHp) b.repairing = false;
          }
        }
      }

      if (b.poweredDown) {
        b.chargeT = 0;
        continue;
      }

      const aiProdMult = !team.isHuman
        ? (team.difficulty === 'easy' ? 0.35 : team.difficulty === 'normal' ? 0.80 : team.difficulty === 'brutal' ? 1.12 : 1.0)
        : (s.tutorial?.active ? 2.2 : (team.difficulty === 'easy' ? 1.20 : 1.0));
      const prodSpeed = (team.lowPower ? ECON.LOW_POWER_PROD_MULT : 1.0) * aiProdMult * (team.doctrineMods?.prodMult || 1.0);

      // 3) Multi-slot Parallel Structure & Defense construction (ConYard & Crane build multiple simultaneously!)
      if (b.spec.queueGrants) {
        for (const tab of b.spec.queueGrants) {
          const rawQ = b.queues[tab];
          const slots = Array.isArray(rawQ) ? rawQ : rawQ ? [rawQ] : [];
          for (let si = 0; si < slots.length; si++) {
            const slot = slots[si];
            if (!slot || slot.ready) continue;
            const stepFrac = (dt * prodSpeed) / slot.time;
            const stepCost = slot.cost * stepFrac;
            const remCost = Math.max(0, slot.cost - slot.paid);
            const pay = Math.min(remCost, stepCost);
            if (pay <= 0.001 || team.credits >= pay) {
              team.credits = Math.max(0, team.credits - pay);
              slot.paid += pay;
              slot.progress = Math.min(1, slot.progress + stepFrac);
              if (slot.progress >= 0.9999) {
                slot.progress = 1;
                slot.ready = true;
                this._emitEva(b.team, 'constructionComplete', {
                  text: t('constructionComplete', 'Construction complete.'),
                  sound: 'eva_build_done',
                  voice: 'construction_complete',
                  color: FACTION_THEME[team.faction].primary,
                });
              }
            }
          }
        }
      }

      // 4) Per-building Unit production queues (Barracks / Factory / Airfield)
      if (b.spec.produces) {
        const q = b.queues[b.spec.produces];
        if (q && q.length > 0) {
          const item = q[0];
          const uSpec = UNITS[item.type];
          const stepFrac = (dt * prodSpeed) / item.time;
          const stepCost = item.cost * stepFrac;
          const remCost = Math.max(0, item.cost - item.paid);
          const pay = Math.min(remCost, stepCost);

          if (item.progress < 1) {
            if (pay <= 0.001 || team.credits >= pay) {
              team.credits = Math.max(0, team.credits - pay);
              item.paid += pay;
              item.progress = Math.min(1, item.progress + stepFrac);
              if (item.progress >= 0.9999) item.progress = 1;
            }
          }

          if (item.progress >= 1) {
            // Check Airfield pad availability for ammo-limited aircraft
            let padAirfield = null;
            if (uSpec.air && uSpec.maxAmmo > 0) {
              padAirfield = this._findAvailableAirfield(b.team, b);
              if (!padAirfield) {
                // Hold at 100% until an Airfield pad opens
                continue;
              }
            }

            // Spawn unit!
            const spawnPos = uSpec.air && padAirfield
              ? this._getAirfieldPadWorldPos(padAirfield, this._findFreePadIndex(padAirfield))
              : s.map.findFreeSpot(
                  b.x + Math.sin(b.yaw) * (b.radius + uSpec.rad + 1.4),
                  b.z + Math.cos(b.yaw) * (b.radius + uSpec.rad + 1.4),
                  uSpec.rad + 0.35,
                  s.units
                );

            const unit = this._spawnUnitDirect(b.team, item.type, spawnPos.x, spawnPos.z, b.yaw);
            if (unit) {
              if (uSpec.air && padAirfield) {
                this._assignAirfieldPad(unit, padAirfield);
              } else if (uSpec.air && b.pads) {
                this._assignAirfieldPad(unit, b);
              }

              // Move to rally point (unless harvester or landed aircraft)
              if (uSpec.harvester) {
                unit.harvState = 'seek';
              } else if (!unit.landed && dist(unit.x, unit.z, b.rallyX, b.rallyZ) > 2.0) {
                this._issueUnitMove(unit, b.rallyX, b.rallyZ, { attackMove: false });
              }

              this._emitEva(b.team, 'unitReady', {
                text: `${uSpec.name} — ${t('unitReady', 'Unit ready.')}`,
                sound: 'eva_unit_ready',
                voice: 'unit_ready',
                color: FACTION_THEME[team.faction].accent,
                x: unit.x,
                z: unit.z,
              });
            }
            q.shift();
          }
        }
      }

      // 5) War Factory Repair Drones
      if (b.spec.repairDrones && s.tick % 5 === 0) {
        let repaired = 0;
        const droneHeal = 40 * (dt * 5);
        for (let k = 0; k < s.units.length && repaired < b.spec.repairDrones; k++) {
          const u = s.units[k];
          if (u.dead || u.team !== b.team || u.spec.squadSize || u.spec.air) continue;
          if (u.hp >= u.maxHp) continue;
          if (dist2(b.x, b.z, u.x, u.z) <= 13 * 13) {
            u.hp = Math.min(u.maxHp, u.hp + droneHeal);
            repaired++;
          }
        }
      }

      // 6) Barracks / Armory Infantry Healing & Squad Reinforcement
      if (b.spec.healsInfantry && s.tick % 6 === 0) {
        const healAmt = 24 * (dt * 6);
        for (let k = 0; k < s.units.length; k++) {
          const u = s.units[k];
          if (u.dead || u.team !== b.team || !u.spec.squadSize) continue;
          if (u.hp >= u.maxHp && u.aliveMembers >= u.members.length) continue;
          if (dist2(b.x, b.z, u.x, u.z) <= 12 * 12) {
            this._healSquad(u, healAmt);
          }
        }
      }

      // 7) Base Defense Turrets
      if (b.spec.wpn) {
        this._updateDefenseTurret(b, team, dt);
      }
    }
  }

  _updateDefenseTurret(b, team, dt) {
    if (b.cd > 0) b.cd = Math.max(0, b.cd - dt);
    if (b.spec.needsPower && team.lowPower) {
      b.chargeT = 0;
      return;
    }

    const range = b.spec.range || 24;
    const target = this._findBestTargetForPos(
      b.team,
      b.x,
      b.z,
      range,
      b.spec.vsAir,
      b.spec.airOnly,
      false
    );
    if (!target) {
      b.chargeT = Math.max(0, b.chargeT - dt * 2);
      return;
    }

    const desiredYaw = Math.atan2(target.x - b.x, target.z - b.z);
    b.turretYaw = angDamp(b.turretYaw, desiredYaw, 7.5, dt);

    if (b.cd > 0) return;

    // Obelisk of Light 0.9s thermal charge-up!
    if (b.spec.chargeTime) {
      b.chargeT += dt;
      if (b.chargeT < b.spec.chargeTime) return;
      b.chargeT = 0;
    }

    const railUpg = !!(b.spec.railUpgrade && team.upgrades.gdi_railgun);
    const wpn = railUpg ? 'railgun' : b.spec.wpn;
    const aiDmgMult = !team.isHuman
      ? (team.difficulty === 'easy' ? 0.45 : team.difficulty === 'normal' ? 0.85 : 1.0)
      : 1.0;
    const dmg = b.spec.dmg * (railUpg ? 1.38 : 1.0) * aiDmgMult * (team.doctrineMods?.dmgMult || 1.0);
    const sy = b.y + (b.type === 'def_heavy' ? 6.2 : 3.2);

    this._fireWeapon({
      src: b,
      team: b.team,
      sx: b.x,
      sy,
      sz: b.z,
      target,
      tx: target.x,
      ty: target.y + 1.2,
      tz: target.z,
      wpn,
      dmg,
      splash: b.spec.splash || 0,
      upgraded: railUpg,
      heroic: false,
      clearsGarrison: false,
    });
    b.cd = b.spec.rate || 1.2;
  }

  // --------------------------------------------------------------------------
  // GARRISONS & RIFLEMAN FOXHOLES
  // --------------------------------------------------------------------------
  _updateGarrisons(dt) {
    const s = this.state;
    for (let i = 0; i < s.garrisons.length; i++) {
      const g = s.garrisons[i];
      if (g.dead) continue;
      if (g.cd > 0) g.cd = Math.max(0, g.cd - dt);
      if (g.owner < 0 || g.squads.length === 0) continue;
      if (g.cd > 0) continue;

      const target = this._findBestTargetForPos(g.owner, g.x, g.z, 25, true, false, false);
      if (!target) continue;

      // Each garrisoned squad fires from the building windows!
      for (let k = 0; k < g.squads.length; k++) {
        const sq = g.squads[k];
        const spec = UNITS[sq.type];
        if (!spec || !spec.wpn) continue;
        if (target.spec?.air && !spec.vsAir) continue;
        const aliveRatio = Math.max(0.25, (sq.aliveMembers || 1) / (spec.squadSize || 1));
        this._fireWeapon({
          src: g,
          team: g.owner,
          sx: g.x + (k - 0.5) * 1.1,
          sy: g.y + 3.2,
          sz: g.z,
          target,
          tx: target.x,
          ty: target.y + 1.0,
          tz: target.z,
          wpn: spec.wpn,
          dmg: spec.dmg * aliveRatio * 1.25,
          splash: spec.splash || 0,
          upgraded: false,
          heroic: sq.vet >= 3,
          clearsGarrison: !!spec.clearsGarrison,
        });
      }
      g.cd = 0.85;
    }
  }

  _updateFoxholes(dt) {
    const s = this.state;
    for (let i = 0; i < s.foxholes.length; i++) {
      const fh = s.foxholes[i];
      if (fh.dead) continue;
      if (fh.cd > 0) fh.cd = Math.max(0, fh.cd - dt);
      if (!fh.squad || fh.cd > 0) continue;

      const target = this._findBestTargetForPos(fh.team, fh.x, fh.z, 21, false, false, false);
      if (!target) continue;
      const spec = UNITS[fh.squad.type] || UNITS.gdi_rifle;
      this._fireWeapon({
        src: fh,
        team: fh.team,
        sx: fh.x,
        sy: fh.y + 1.1,
        sz: fh.z,
        target,
        tx: target.x,
        ty: target.y + 0.9,
        tz: target.z,
        wpn: spec.wpn || 'gun',
        dmg: (spec.dmg || 9) * Math.max(1, fh.squad.aliveMembers || 4) * 0.48,
        splash: 0,
        upgraded: false,
        heroic: (fh.squad.vet || 0) >= 3,
        clearsGarrison: false,
      });
      fh.cd = 0.52;
    }
  }

  // --------------------------------------------------------------------------
  // UNITS: ABILITIES, AIRCRAFT, HARVESTERS, MOVEMENT, CRUSHING & COMBAT
  // --------------------------------------------------------------------------
  _updateUnits(dt) {
    const s = this.state;
    for (let i = 0; i < s.units.length; i++) {
      const u = s.units[i];
      if (u.dead) continue;
      const spec = u.spec;
      const team = s.teams[u.team];

      // Decrement timers
      if (u.cd > 0) u.cd = Math.max(0, u.cd - dt);
      if (u.recoil > 0) u.recoil = Math.max(0, u.recoil - dt * 4);
      if (u.cloakTimer > 0) u.cloakTimer = Math.max(0, u.cloakTimer - dt);
      if (u.revealTimer > 0) u.revealTimer = Math.max(0, u.revealTimer - dt);
      if (u.rageTimer > 0) u.rageTimer = Math.max(0, u.rageTimer - dt);
      if (u.jumpCooldown > 0) u.jumpCooldown = Math.max(0, u.jumpCooldown - dt);
      if (u.abilityCooldown > 0) u.abilityCooldown = Math.max(0, u.abilityCooldown - dt);
      if (u._flash > 0) u._flash = Math.max(0, u._flash - dt * 3);
      if (u._repathCd > 0) u._repathCd = Math.max(0, u._repathCd - dt);

      // Resolve deferred A* path request when tick budget & cooldown allow
      if (
        u._needsPath &&
        !spec.air &&
        u.jumpTimer <= 0 &&
        this._astarBudget > 0 &&
        (u._repathCd || 0) <= 0
      ) {
        this._computeUnitPath(u, u._pendingPathX, u._pendingPathZ, {
          maxNodes: u._pendingMaxNodes || 1800,
          keepExistingPath: !!u._pendingKeepPath,
        });
      }

      // Elite / Heroic passive regeneration
      const vetRegen = VET_BONUSES[u.vet]?.regen || 0;
      if (vetRegen > 0 && u.hp < u.maxHp) {
        if (spec.squadSize) this._healSquad(u, vetRegen * dt);
        else u.hp = Math.min(u.maxHp, u.hp + vetRegen * dt);
      }

      // Stealth state update (Inherent stealth, Nod Harvester cloak, Avatar stolen cloak, Cloaking Field)
      const canCloak =
        !!spec.stealth ||
        !!u.avatarMods.stealth ||
        u.cloakTimer > 0 ||
        (!!spec.harvestStealth && u.harvState !== 'unload');
      u.cloaked = canCloak && u.revealTimer <= 0;

      // Active Jumpjet / Shadow Glider / Stratofighter ballistic leap!
      if (u.jumpTimer > 0 && u.jumpStart && u.jumpEnd) {
        u.jumpTimer = Math.max(0, u.jumpTimer - dt);
        const total = u.jumpDuration || 1.25;
        const p = clamp(1 - u.jumpTimer / total, 0, 1);
        u.x = lerp(u.jumpStart.x, u.jumpEnd.x, p);
        u.z = lerp(u.jumpStart.z, u.jumpEnd.z, p);
        const baseY = s.map.heightAt(u.x, u.z);
        const arcH = spec.air ? 18 : 11;
        u.y = baseY + Math.sin(p * Math.PI) * arcH + (spec.air ? 7.5 : 0);
        if (u.jumpTimer <= 0) {
          u.jumpStart = null;
          u.jumpEnd = null;
          u.y = spec.air ? s.map.heightAt(u.x, u.z) + 7.5 : s.map.heightAt(u.x, u.z);
          u.order = 'idle';
          u.path = [];
        }
        continue;
      }

      // MARV Drive-Over Tiberium Harvesting!
      if (spec.marvHarvest && s.tick % 4 === 0) {
        this._marvHarvestUnder(u, team);
      }

      // Dedicated Harvester loop
      if (spec.harvester) {
        this._updateHarvester(u, team, dt);
        // GDI Harvester self-defense MG turret
        if (spec.wpn && u.cd <= 0) {
          const threat = this._findBestTargetForPos(u.team, u.x, u.z, spec.range, false, false, false);
          if (threat) {
            u.turretYaw = Math.atan2(threat.x - u.x, threat.z - u.z);
            this._fireUnitWeapon(u, threat, threat.x, threat.y + 0.9, threat.z);
          }
        }
        continue;
      }

      // Dedicated Aircraft Airfield RTB & Ammo Reload logic
      if (spec.air) {
        this._updateAircraft(u, team, dt);
        continue;
      }

      // Special context orders (Engineer capture/repair, Garrison board, Avatar Commandeer, Deploy)
      if (this._updateSpecialOrders(u, team, dt)) {
        continue;
      }

      // Combat & movement loop for standard ground units
      this._updateGroundCombatAndMove(u, team, dt);
    }
  }

  _marvHarvestUnder(u, team) {
    const s = this.state;
    for (let fIdx = 0; fIdx < s.tiberiumFields.length; fIdx++) {
      const f = s.tiberiumFields[fIdx];
      if (dist2(u.x, u.z, f.x, f.z) > 15 * 15) continue;
      for (let cIdx = 0; cIdx < f.crystals.length; cIdx++) {
        const c = f.crystals[cIdx];
        if (c.amount <= 0) continue;
        if (dist2(u.x, u.z, c.x, c.z) <= 4.6 * 4.6) {
          const take = Math.min(c.amount, 95);
          c.amount -= take;
          const cash = Math.round(take * (f.blue ? ECON.BLUE_TIB_VALUE : ECON.GREEN_TIB_VALUE));
          team.credits += cash;
          team.stats.tiberiumHarvested += cash;
          if (u.team === s.playerTeam && cash >= 40) {
            this.bus.emit('popup:text', {
              x: u.x,
              y: u.y + 4.5,
              z: u.z,
              text: `+$${cash}`,
              color: f.blue ? '#4ce4ff' : '#44ff88',
            });
          }
          return;
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // HARVESTER LOGIC (GDI Armored MG + Nod Stealth Harvester + Silo Storage Cap)
  // --------------------------------------------------------------------------
  _getHarvesterDockPos(u, ref) {
    const s = this.state;
    const baseSlot = ((u.id + (u._dockSlotShift || 0)) % 6 + 6) % 6;
    const slotFan = [0, 1, -1, 2, -2, 3];
    for (let attempt = 0; attempt < 6; attempt++) {
      const idx = (baseSlot + attempt) % 6;
      const step = slotFan[idx];
      const angleOffset = step * 0.52; // Staggered radial slots around refinery exit
      const dockYaw = ref.yaw + angleOffset;
      const dockR = ref.radius + 2.6 + (Math.abs(step) >= 2 ? 0.65 : 0);
      const dx = clamp(ref.x + Math.sin(dockYaw) * dockR, -MAP_HALF + 3, MAP_HALF - 3);
      const dz = clamp(ref.z + Math.cos(dockYaw) * dockR, -MAP_HALF + 3, MAP_HALF - 3);
      const { gx, gz } = s.map.worldToCell(dx, dz);
      if (s.map.isWalkable(gx, gz)) {
        return { x: dx, z: dz };
      }
    }
    return s.map.findFreeSpot(
      ref.x + Math.sin(ref.yaw) * (ref.radius + 2.8),
      ref.z + Math.cos(ref.yaw) * (ref.radius + 2.8),
      (u.radius || 1.7) + 0.35
    );
  }

  _updateHarvester(u, team, dt) {
    const s = this.state;

    const resetStuck = () => {
      u._stuckT = 0;
      u._stuckX = u.x;
      u._stuckZ = u.z;
      u._stuckCount = 0;
    };

    const tickStuck = () => {
      if (u._stuckX === undefined || u._stuckZ === undefined) {
        u._stuckX = u.x;
        u._stuckZ = u.z;
        u._stuckT = 0;
        return false;
      }
      if (dist(u.x, u.z, u._stuckX, u._stuckZ) >= 0.35) {
        u._stuckX = u.x;
        u._stuckZ = u.z;
        u._stuckT = 0;
        return false;
      }
      u._stuckT = (u._stuckT || 0) + dt;
      if (u._stuckT >= 2.4) {
        u._stuckT = 0;
        u._stuckX = u.x;
        u._stuckZ = u.z;
        u._stuckCount = (u._stuckCount || 0) + 1;
        return true;
      }
      return false;
    };

    const nudgeAroundBlocker = () => {
      const side = (u._stuckCount || 1) % 2 === 1 ? 1 : -1;
      const nudgeAng = u.yaw + side * (Math.PI * 0.5) + (u._stuckCount || 0) * 0.45;
      const candX = clamp(u.x + Math.sin(nudgeAng) * 2.2, -MAP_HALF + 3, MAP_HALF - 3);
      const candZ = clamp(u.z + Math.cos(nudgeAng) * 2.2, -MAP_HALF + 3, MAP_HALF - 3);
      const spot = s.map.findFreeSpot(candX, candZ, (u.radius || 1.7) + 0.3, s.units);
      if (dist(u.x, u.z, spot.x, spot.z) <= 6.5) {
        u.x = spot.x;
        u.z = spot.z;
        u.y = s.map.heightAt(u.x, u.z);
        u._stuckX = u.x;
        u._stuckZ = u.z;
      }
    };

    const findRefinery = (excludeId = null) => {
      let best = null;
      let bestScore = Infinity;
      for (let i = 0; i < s.buildings.length; i++) {
        const b = s.buildings[i];
        if (b.dead || b.team !== u.team || b.type !== 'refinery' || b.constructProg < 0.99) continue;
        if (excludeId != null && b.id === excludeId) continue;
        // Mild load-balance penalty if multiple harvesters already dock at this refinery
        let assigned = 0;
        for (let k = 0; k < s.units.length; k++) {
          const o = s.units[k];
          if (o !== u && !o.dead && o.team === u.team && o.spec.harvester && o.harvRefId === b.id) {
            assigned++;
          }
        }
        const score = dist(u.x, u.z, b.x, b.z) + assigned * 5.0;
        if (score < bestScore) {
          bestScore = score;
          best = b;
        }
      }
      return best;
    };

    const findBestCrystal = (skipAvoided = true) => {
      const avoid = skipAvoided && u._avoidCrystal && s.time < u._avoidCrystal.until ? u._avoidCrystal : null;
      let bestField = null;
      let bestCrystal = null;
      let bestScore = Infinity;
      for (let fIdx = 0; fIdx < s.tiberiumFields.length; fIdx++) {
        const f = s.tiberiumFields[fIdx];
        for (let cIdx = 0; cIdx < f.crystals.length; cIdx++) {
          const c = f.crystals[cIdx];
          if (c.amount < 30) continue;
          if (avoid && dist2(c.x, c.z, avoid.x, avoid.z) < 9.0) continue;
          const d = dist(u.x, u.z, c.x, c.z) * (f.blue ? 0.72 : 1.0);
          if (d < bestScore) {
            bestScore = d;
            bestField = f;
            bestCrystal = c;
          }
        }
      }
      if (!bestCrystal && avoid) {
        return findBestCrystal(false);
      }
      return { field: bestField, crystal: bestCrystal };
    };

    // Allow manual move override if player explicitly ordered move
    if (u.order === 'move' && (u.path.length > 0 || u._needsPath)) {
      if (u.path.length === 0) {
        this._dampUnitVelocity(u, dt);
        return;
      }
      const done = this._moveGroundUnitAlongPath(u, dt);
      if (done) {
        resetStuck();
        u.order = 'harvest';
        u.harvState = u.cargo >= u.spec.cap * 0.8 ? 'return' : 'seek';
      } else if (tickStuck()) {
        nudgeAroundBlocker();
        if (u._stuckCount >= 2) {
          u.path = [];
          u._needsPath = false;
          u.order = 'harvest';
          u.harvState = u.cargo >= u.spec.cap * 0.8 ? 'return' : 'seek';
        } else {
          this._computeUnitPath(u, u.moveX, u.moveZ, { maxNodes: 1800, keepExistingPath: false });
        }
      }
      return;
    }

    if (!u.harvState) u.harvState = 'seek';

    if (u.harvState === 'seek') {
      const { field, crystal } = findBestCrystal(true);
      if (!crystal) {
        resetStuck();
        this._dampUnitVelocity(u, dt);
        if (u.cargo > 0) u.harvState = 'return';
        return;
      }
      u.harvFieldId = field.id;
      if (dist(u.x, u.z, crystal.x, crystal.z) <= 3.5) {
        u.harvState = 'harvest';
        u.path = [];
        u._needsPath = false;
        this._dampUnitVelocity(u, dt);
        resetStuck();
      } else {
        if (
          (u.path.length === 0 || dist(u.moveX, u.moveZ, crystal.x, crystal.z) > 4.5) &&
          !u._needsPath &&
          (u._repathCd || 0) <= 0
        ) {
          this._issueUnitMove(u, crystal.x, crystal.z, { keepOrder: true });
          u.order = 'harvest';
        }
        if (u.path.length > 0) {
          this._moveGroundUnitAlongPath(u, dt);
        } else {
          this._dampUnitVelocity(u, dt);
        }
        if (tickStuck()) {
          nudgeAroundBlocker();
          // Skip blocked crystal and fall back to next nearest crystal with a clean re-path!
          u._avoidCrystal = { x: crystal.x, z: crystal.z, until: s.time + 8.0 };
          const alt = findBestCrystal(true);
          const targetCrystal = alt.crystal || crystal;
          u.moveX = targetCrystal.x;
          u.moveZ = targetCrystal.z;
          this._computeUnitPath(u, targetCrystal.x, targetCrystal.z, { maxNodes: 1800, keepExistingPath: false });
          u.order = 'harvest';
        }
      }
    } else if (u.harvState === 'harvest') {
      resetStuck();
      this._dampUnitVelocity(u, dt);
      const { field, crystal } = findBestCrystal(false);
      if (!crystal || dist(u.x, u.z, crystal.x, crystal.z) > 5.2) {
        u.harvState = u.cargo >= u.spec.cap * 0.9 ? 'return' : 'seek';
        u.path = [];
        u._needsPath = false;
        return;
      }
      const rate = 220 * dt;
      const space = u.spec.cap - u.cargo;
      const take = Math.min(space, crystal.amount, rate);
      crystal.amount -= take;
      u.cargo += take;
      if (field.blue) u.cargoBlue = true;

      // Face the crystal while scooping
      u.yaw = angDamp(u.yaw, Math.atan2(crystal.x - u.x, crystal.z - u.z), 5, dt);

      if (u.cargo >= u.spec.cap - 1) {
        u.harvState = 'return';
        u.path = [];
        u._needsPath = false;
      }
    } else if (u.harvState === 'return') {
      let ref = this._findBuilding(u.harvRefId);
      if (!ref || ref.dead || ref.type !== 'refinery' || ref.constructProg < 0.99) {
        ref = findRefinery();
      }
      if (!ref || ref.dead) {
        this._dampUnitVelocity(u, dt);
        return;
      }
      u.harvRefId = ref.id;

      const dock = this._getHarvesterDockPos(u, ref);
      const distToDock = dist(u.x, u.z, dock.x, dock.z);
      const distToRef = dist(u.x, u.z, ref.x, ref.z);
      if (distToDock <= 2.3 || distToRef <= ref.radius + 3.0) {
        u.harvState = 'unload';
        u.path = [];
        u._needsPath = false;
        this._dampUnitVelocity(u, dt);
        u._capWaitT = 0;
        u._unloadedCash = 0;
        resetStuck();
      } else {
        if (
          (u.path.length === 0 || dist(u.moveX, u.moveZ, dock.x, dock.z) > 3.5) &&
          !u._needsPath &&
          (u._repathCd || 0) <= 0
        ) {
          this._issueUnitMove(u, dock.x, dock.z, { keepOrder: true });
          u.order = 'harvest';
        }
        if (u.path.length > 0) {
          this._moveGroundUnitAlongPath(u, dt);
        } else {
          this._dampUnitVelocity(u, dt);
        }
        if (tickStuck()) {
          nudgeAroundBlocker();
          // Rotate to another radial docking slot or fall back to next nearest refinery!
          u._dockSlotShift = ((u._dockSlotShift || 0) + 1) % 6;
          if (u._stuckCount >= 2) {
            const altRef = findRefinery(ref.id);
            if (altRef) {
              ref = altRef;
              u.harvRefId = altRef.id;
            }
          }
          const newDock = this._getHarvesterDockPos(u, ref);
          u.moveX = newDock.x;
          u.moveZ = newDock.z;
          this._computeUnitPath(u, newDock.x, newDock.z, { maxNodes: 1800, keepExistingPath: false });
          u.order = 'harvest';
        }
      }
    } else if (u.harvState === 'unload') {
      resetStuck();
      this._dampUnitVelocity(u, dt);
      const ref = this._findBuilding(u.harvRefId) || findRefinery();
      if (!ref || ref.dead) {
        u.harvState = 'return';
        u.path = [];
        u._needsPath = false;
        return;
      }
      // Nod Harvester visibly decloaks while docking/unloading
      u.cloaked = false;
      u.yaw = angDamp(u.yaw, Math.atan2(ref.x - u.x, ref.z - u.z), 5, dt);

      const valueMult = u.cargoBlue ? ECON.BLUE_TIB_VALUE : ECON.GREEN_TIB_VALUE;
      const dump = Math.min(u.cargo, 520 * dt);
      const cash = dump * valueMult;

      // Silo Storage Cap enforcement with clean 1.5s retry window before overflow trickle
      const effectiveCap = Math.max(team.storageCap, 0);
      if (team.credits >= effectiveCap) {
        this._emitEva(u.team, 'silosNeeded', {
          text: t('silosNeeded', 'Silos needed.'),
          sound: 'eva_silos',
          voice: 'silos_needed',
          color: '#ffaa33',
          cooldown: 20,
          x: ref.x,
          z: ref.z,
        });
        u._capWaitT = (u._capWaitT || 0) + dt;
        if (u._capWaitT < 1.5) {
          // Pause briefly up to 1.5s to retry full-value unload once credits drop below cap
          return;
        }
        // Still capped after 1.5s retry: trickle-unload at 25% so harvester never stalls permanently
        const trickle = cash * 0.25 * (team.doctrineMods?.harvestMult || 1.0);
        team.credits += trickle;
        team.stats.tiberiumHarvested += trickle;
        team.harvested = (team.harvested || 0) + trickle;
        u._unloadedCash = (u._unloadedCash || 0) + trickle;
        u.cargo -= dump;
      } else {
        u._capWaitT = 0;
        const boostedCash = cash * (team.doctrineMods?.harvestMult || 1.0);
        const allowed = Math.min(boostedCash, effectiveCap - team.credits);
        team.credits += allowed;
        team.stats.tiberiumHarvested += allowed;
        team.harvested = (team.harvested || 0) + allowed;
        u._unloadedCash = (u._unloadedCash || 0) + allowed;
        u.cargo -= dump;
      }

      if (u.cargo <= 1) {
        const totalDisplay = Math.max(1, Math.round(u._unloadedCash || u.spec.cap * valueMult));
        this.grantCommandXp(u.team, Math.round(totalDisplay * 0.04));
        if (u.team === s.playerTeam) {
          this.bus.emit('popup:text', {
            x: ref.x,
            y: ref.y + 5.2,
            z: ref.z,
            text: `+$${totalDisplay}`,
            color: u.cargoBlue ? '#4ce4ff' : '#44ff88',
          });
        }
        u.cargo = 0;
        u.cargoBlue = false;
        u._capWaitT = 0;
        u._unloadedCash = 0;
        u.path = [];
        u.harvState = 'seek';
      }
    }
  }

  // --------------------------------------------------------------------------
  // AIRCRAFT & AIRFIELD PAD MANAGEMENT
  // --------------------------------------------------------------------------
  _findAvailableAirfield(teamId, preferred = null) {
    if (preferred && !preferred.dead && preferred.team === teamId && preferred.pads && this._findFreePadIndex(preferred) >= 0) {
      return preferred;
    }
    for (let i = 0; i < this.state.buildings.length; i++) {
      const b = this.state.buildings[i];
      if (b.dead || b.team !== teamId || !b.pads || b.constructProg < 0.99) continue;
      if (this._findFreePadIndex(b) >= 0) return b;
    }
    return null;
  }

  _findFreePadIndex(airfield) {
    if (!airfield || !airfield.pads) return -1;
    for (let i = 0; i < airfield.pads.length; i++) {
      const uid = airfield.pads[i].unitId;
      if (uid === null) return i;
      const existing = this._findUnit(uid);
      if (!existing || existing.dead) {
        airfield.pads[i].unitId = null;
        return i;
      }
    }
    return -1;
  }

  _assignAirfieldPad(unit, airfield) {
    const idx = this._findFreePadIndex(airfield);
    if (idx < 0) return false;
    // Release old pad if any
    this._releaseAirfieldPad(unit);
    airfield.pads[idx].unitId = unit.id;
    unit.homeAirfieldId = airfield.id;
    unit.homePadIdx = idx;
    const pos = this._getAirfieldPadWorldPos(airfield, idx);
    unit.x = pos.x;
    unit.z = pos.z;
    unit.y = airfield.y + 0.8;
    unit.landed = true;
    return true;
  }

  _releaseAirfieldPad(unit) {
    if (unit.homeAirfieldId == null) return;
    const af = this._findBuilding(unit.homeAirfieldId);
    if (af && af.pads && unit.homePadIdx >= 0 && af.pads[unit.homePadIdx]?.unitId === unit.id) {
      af.pads[unit.homePadIdx].unitId = null;
    }
    unit.homeAirfieldId = null;
    unit.homePadIdx = -1;
  }

  _getAirfieldPadWorldPos(airfield, padIdx) {
    const lx = (padIdx % 2 === 0 ? -1.85 : 1.85);
    const lz = (padIdx < 2 ? -1.85 : 1.85);
    const c = Math.cos(airfield.yaw);
    const sn = Math.sin(airfield.yaw);
    return {
      x: airfield.x + lx * c + lz * sn,
      z: airfield.z - lx * sn + lz * c,
    };
  }

  _updateAircraft(u, team, dt) {
    const s = this.state;
    const spec = u.spec;

    // Out of ammo -> auto RTB!
    if (u.maxAmmo > 0 && u.ammo <= 0 && u.order !== 'rtb') {
      u.order = 'rtb';
      u.targetId = null;
      u.forceFirePos = null;
    }

    // Handle RTB / Landing / Reloading on Airfield pad
    if (u.order === 'rtb' || u.landed) {
      const wasLanded = u.landed;
      let af = this._findBuilding(u.homeAirfieldId);
      if (!af || af.dead) {
        af = this._findAvailableAirfield(u.team);
        if (af) {
          this._assignAirfieldPad(u, af);
          if (!wasLanded && u.landed && u.maxAmmo > 0 && u.ammo < u.maxAmmo) {
            this.bus.emit('popup:text', {
              x: u.x,
              y: af.y + 3.4,
              z: u.z,
              text: 'REARMING',
              color: '#4cc3ff',
            });
          }
        }
      }

      if (u.landed && af && !af.dead && u.order === 'rtb') {
        const padPos = this._getAirfieldPadWorldPos(af, Math.max(0, u.homePadIdx));
        u.x = padPos.x;
        u.z = padPos.z;
        u.y = lerp(u.y, af.y + 0.8, Math.min(1, dt * 8));
        // Repair & reload on pad
        u.hp = Math.min(u.maxHp, u.hp + 55 * dt);
        if (u.maxAmmo > 0 && u.ammo < u.maxAmmo) {
          u._reloadAccum = (u._reloadAccum || 0) + dt;
          const perShot = (spec.reloadTime || 5.5) / u.maxAmmo;
          if (u._reloadAccum >= perShot) {
            u._reloadAccum -= perShot;
            u.ammo = Math.min(u.maxAmmo, u.ammo + 1);
          }
        } else if (u.hp >= u.maxHp) {
          u.order = 'idle';
        }
        return;
      }

      if (u.order === 'rtb' && af && !af.dead) {
        const padPos = this._getAirfieldPadWorldPos(af, Math.max(0, u.homePadIdx));
        const d = dist(u.x, u.z, padPos.x, padPos.z);
        if (d < 1.2) {
          u.landed = true;
          u.vx = 0;
          u.vz = 0;
          if (u.maxAmmo > 0 && u.ammo < u.maxAmmo) {
            this.bus.emit('popup:text', {
              x: padPos.x,
              y: af.y + 3.4,
              z: padPos.z,
              text: 'REARMING',
              color: '#4cc3ff',
            });
          }
          return;
        }
        this._flyAircraftToward(u, padPos.x, padPos.z, dt);
        return;
      }

      // If landed and idle, stay parked & repaired until ordered out
      if (u.landed && u.order === 'idle') {
        if (af && !af.dead) {
          u.hp = Math.min(u.maxHp, u.hp + 35 * dt);
          if (u.maxAmmo > 0 && u.ammo < u.maxAmmo) {
            u._reloadAccum = (u._reloadAccum || 0) + dt;
            const perShot = (spec.reloadTime || 5.5) / u.maxAmmo;
            if (u._reloadAccum >= perShot) {
              u._reloadAccum -= perShot;
              u.ammo = Math.min(u.maxAmmo, u.ammo + 1);
            }
          }
        }
        // Venoms auto-engage enemies flying near airfield
        if (u.maxAmmo <= 0 && u.stance !== STANCE.HOLD_FIRE) {
          const near = this._findBestTargetForPos(u.team, u.x, u.z, spec.range + 4, spec.vsAir, false, false);
          if (near) {
            u.landed = false;
          }
        }
        return;
      }
    }

    // Lift off smoothly
    u.landed = false;
    const cruiseY = s.map.heightAt(u.x, u.z) + 7.8;
    u.y = lerp(u.y, cruiseY, Math.min(1, dt * 4.5));

    // Resolve combat target (force fire, explicit target, or stance auto-acquire)
    if (u.forceFirePos) {
      const df = dist(u.x, u.z, u.forceFirePos.x, u.forceFirePos.z);
      if (df > spec.range * 0.92) {
        this._flyAircraftToward(u, u.forceFirePos.x, u.forceFirePos.z, dt);
      } else {
        u.yaw = angDamp(u.yaw, Math.atan2(u.forceFirePos.x - u.x, u.forceFirePos.z - u.z), 6, dt);
        if (u.cd <= 0 && (u.maxAmmo <= 0 || u.ammo > 0)) {
          const gy = s.map.heightAt(u.forceFirePos.x, u.forceFirePos.z);
          this._fireUnitWeapon(u, null, u.forceFirePos.x, gy, u.forceFirePos.z);
        }
      }
      return;
    }

    let target = u.targetId ? this._resolveTarget(u.targetId, u.targetKind) : null;
    if (target && (target.dead || target.destroyed || (target.kind === 'unit' && target.cloaked && target.team !== u.team))) {
      target = null;
      u.targetId = null;
      if (u.order === 'attack') u.order = 'idle';
    }

    if (!target && u.stance !== STANCE.HOLD_FIRE && (u.maxAmmo <= 0 || u.ammo > 0)) {
      const scanR = u.order === 'attackMove' ? spec.range + 10 : spec.range + 4;
      target = this._findBestTargetForPos(u.team, u.x, u.z, scanR, spec.vsAir, false, u.rageTimer > 0);
    }

    if (target) {
      const d = dist(u.x, u.z, target.x, target.z);
      const effRange = spec.range + (target.radius || 0) * 0.5;
      if (d > effRange) {
        this._flyAircraftToward(u, target.x, target.z, dt);
      } else {
        u.yaw = angDamp(u.yaw, Math.atan2(target.x - u.x, target.z - u.z), 7, dt);
        // Gentle strafing hover
        if (u.cd <= 0 && (u.maxAmmo <= 0 || u.ammo > 0)) {
          this._fireUnitWeapon(u, target, target.x, (target.y || 0) + 1.0, target.z);
        }
      }
      return;
    }

    if (u.order === 'move' || u.order === 'attackMove') {
      const d = dist(u.x, u.z, u.moveX, u.moveZ);
      if (d < 1.8) {
        u.order = 'idle';
        u.vx = 0;
        u.vz = 0;
      } else {
        this._flyAircraftToward(u, u.moveX, u.moveZ, dt);
      }
    }
  }

  _flyAircraftToward(u, tx, tz, dt) {
    const dx = tx - u.x;
    const dz = tz - u.z;
    const d = Math.hypot(dx, dz) || 1;
    const spd = u.spec.spd;
    const step = Math.min(d, spd * dt);
    u.vx = (dx / d) * spd;
    u.vz = (dz / d) * spd;
    u.x = clamp(u.x + (dx / d) * step, -MAP_HALF + 3, MAP_HALF - 3);
    u.z = clamp(u.z + (dz / d) * step, -MAP_HALF + 3, MAP_HALF - 3);
    u.yaw = angDamp(u.yaw, Math.atan2(dx, dz), 6.5, dt);
    u.turretYaw = u.yaw;
    // Soft aircraft separation
    for (let i = 0; i < this.state.units.length; i++) {
      const o = this.state.units[i];
      if (o === u || o.dead || !o.spec.air || o.landed) continue;
      const ox = u.x - o.x;
      const oz = u.z - o.z;
      const od = Math.hypot(ox, oz);
      if (od > 0.01 && od < 3.4) {
        const push = (3.4 - od) * 1.8 * dt;
        u.x += (ox / od) * push;
        u.z += (oz / od) * push;
      }
    }
  }

  // --------------------------------------------------------------------------
  // SPECIAL UNIT ORDERS (Engineer, Garrison, APC, Avatar Commandeer, Deploy)
  // --------------------------------------------------------------------------
  _updateSpecialOrders(u, team, dt) {
    const s = this.state;

    // 1) Engineer Capture (Enemy Building, Tiberium Spike, Walker Husk)
    if (u.order === 'capture' && u.spec.engineer) {
      const target = this._resolveTarget(u.targetId, u.targetKind);
      if (!target || target.dead) {
        u.order = 'idle';
        return true;
      }
      const reach = (target.radius || 2.5) + u.radius + 1.8;
      if (dist(u.x, u.z, target.x, target.z) <= reach) {
        if (target.kind === 'building' && target.team !== u.team) {
          const oldTeam = target.team;
          target.team = u.team;
          target.faction = team.faction;
          target.poweredDown = false;
          target.repairing = false;
          // Clear enemy queues
          for (const k in target.queues) {
            target.queues[k] = Array.isArray(target.queues[k]) ? [] : null;
          }
          this.bus.emit('building:captured', { building: target, oldTeam, newTeam: u.team });
          this._emitEva(u.team, 'bldg_cap', {
            text: `${target.name} captured!`,
            sound: 'eva_captured',
            color: FACTION_THEME[team.faction].accent,
            x: target.x,
            z: target.z,
          });
          this._consumeUnit(u);
          return true;
        }
        if (target.kind === 'spike' && target.owner !== u.team) {
          target.owner = u.team;
          target.payTimer = 0;
          this.bus.emit('spike:captured', { spike: target, team: u.team });
          this._emitEva(u.team, 'spike_cap', {
            text: 'Tiberium Spike captured! (+$25/sec)',
            sound: 'eva_captured',
            color: '#44ff88',
            x: target.x,
            z: target.z,
          });
          this._consumeUnit(u);
          return true;
        }
        if (target.kind === 'husk') {
          const revived = this._spawnUnitDirect(u.team, target.unitType, target.x, target.z, target.yaw);
          if (revived) {
            revived.hp = Math.round(revived.maxHp * 0.65);
          }
          target.dead = true;
          this.bus.emit('husk:revived', { husk: target, unit: revived });
          this._emitEva(u.team, 'huskRevived', {
            text: t('huskRevived', 'Walker husk captured!'),
            sound: 'eva_captured',
            color: FACTION_THEME[team.faction].accent,
            x: target.x,
            z: target.z,
          });
          this._consumeUnit(u);
          return true;
        }
        u.order = 'idle';
        return true;
      }
      if (u.path.length === 0 && !u._needsPath && (u._repathCd || 0) <= 0) {
        this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
      }
      if (u.path.length > 0) this._moveGroundUnitAlongPath(u, dt);
      else this._dampUnitVelocity(u, dt);
      return true;
    }

    // 2) Engineer Repair (Friendly Building or Destroyed Bridge via Repair Hut)
    if (u.order === 'repair' && u.spec.engineer) {
      const target = this._resolveTarget(u.targetId, u.targetKind);
      if (!target || target.dead) {
        u.order = 'idle';
        return true;
      }
      if (target.kind === 'bridge') {
        if (!target.destroyed) {
          u.order = 'idle';
          return true;
        }
        const dA = dist(u.x, u.z, target.hutA.x, target.hutA.z);
        const dB = dist(u.x, u.z, target.hutB.x, target.hutB.z);
        const hut = dA <= dB ? target.hutA : target.hutB;
        if (dist(u.x, u.z, hut.x, hut.z) <= 3.8) {
          target.hp = target.maxHp;
          s.map.setBridgeDestroyed(target, false);
          this.bus.emit('bridge:repaired', { bridge: target });
          this._emitEva(s.playerTeam, 'bridgeRepaired', {
            text: t('bridgeRepaired', 'Bridge repaired!'),
            sound: 'eva_build_done',
            color: '#4cc3ff',
            x: target.x,
            z: target.z,
          });
          this._consumeUnit(u);
          return true;
        }
        if (u.path.length === 0 && !u._needsPath && (u._repathCd || 0) <= 0) {
          this._issueUnitMove(u, hut.x, hut.z, { keepOrder: true });
        }
        if (u.path.length > 0) this._moveGroundUnitAlongPath(u, dt);
        else this._dampUnitVelocity(u, dt);
        return true;
      }
      if (target.kind === 'building' && target.team === u.team) {
        if (dist(u.x, u.z, target.x, target.z) <= target.radius + u.radius + 1.8) {
          target.hp = target.maxHp;
          target.repairing = false;
          this.bus.emit('popup:text', {
            x: target.x,
            y: target.y + 4.5,
            z: target.z,
            text: 'REPAIRED 100%',
            color: '#44ff88',
          });
          this._consumeUnit(u);
          return true;
        }
        if (u.path.length === 0 && !u._needsPath && (u._repathCd || 0) <= 0) {
          this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
        }
        if (u.path.length > 0) this._moveGroundUnitAlongPath(u, dt);
        else this._dampUnitVelocity(u, dt);
        return true;
      }
      u.order = 'idle';
      return true;
    }

    // 3) Garrison Urban Building OR Board Friendly APC
    if (u.order === 'garrison' && u.spec.squadSize && !u.spec.engineer) {
      const target = this._resolveTarget(u.targetId, u.targetKind);
      if (!target || target.dead) {
        u.order = 'idle';
        return true;
      }
      if (target.kind === 'garrison') {
        if (target.owner !== -1 && target.owner !== u.team) {
          u.order = 'idle';
          return true;
        }
        if (target.squads.length >= 3) {
          u.order = 'idle';
          return true;
        }
        if (dist(u.x, u.z, target.x, target.z) <= target.radius + u.radius + 2.0) {
          target.owner = u.team;
          target.squads.push({
            type: u.type,
            hp: u.hp,
            maxHp: u.maxHp,
            aliveMembers: u.aliveMembers,
            vet: u.vet,
            xp: u.xp,
          });
          this.bus.emit('garrison:changed', { garrison: target });
          this._consumeUnit(u);
          return true;
        }
        if (u.path.length === 0 && !u._needsPath && (u._repathCd || 0) <= 0) {
          this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
        }
        if (u.path.length > 0) this._moveGroundUnitAlongPath(u, dt);
        else this._dampUnitVelocity(u, dt);
        return true;
      }
      if (target.kind === 'unit' && target.team === u.team && target.spec.transportCap) {
        if (target.passengers.length >= target.spec.transportCap) {
          u.order = 'idle';
          return true;
        }
        if (dist(u.x, u.z, target.x, target.z) <= target.radius + u.radius + 2.2) {
          target.passengers.push({
            type: u.type,
            hp: u.hp,
            maxHp: u.maxHp,
            aliveMembers: u.aliveMembers,
            vet: u.vet,
            xp: u.xp,
          });
          this.bus.emit('popup:text', {
            x: target.x,
            y: target.y + 3.0,
            z: target.z,
            text: `BOARDED ${u.name}`,
            color: '#4cc3ff',
          });
          this._consumeUnit(u);
          return true;
        }
        if ((u.path.length === 0 || dist(u.moveX, u.moveZ, target.x, target.z) > 6.0) && (u._repathCd || 0) <= 0) {
          this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
        }
        if (u.path.length > 0) this._moveGroundUnitAlongPath(u, dt);
        else this._dampUnitVelocity(u, dt);
        return true;
      }
      u.order = 'idle';
      return true;
    }

    // 4) Avatar Commandeer (absorbs friendly Flame Tank, Stealth Tank, or Attack Bike!)
    if (u.order === 'commandeer' && u.spec.canCommandeer) {
      const donor = this._findUnit(u.targetId);
      if (!donor || donor.dead || donor.team !== u.team) {
        u.order = 'idle';
        return true;
      }
      if (dist(u.x, u.z, donor.x, donor.z) <= u.radius + donor.radius + 2.5) {
        let gained = null;
        if (donor.type === 'nod_flame' && !u.avatarMods.flame) {
          u.avatarMods.flame = true;
          gained = 'FLAMETHROWER';
        } else if (donor.type === 'nod_stealth' && !u.avatarMods.stealth) {
          u.avatarMods.stealth = true;
          gained = 'STEALTH CLOAK';
        } else if (donor.type === 'nod_bike' && !u.avatarMods.detect) {
          u.avatarMods.detect = true;
          gained = 'STEALTH DETECTOR';
        } else {
          u.avatarMods.beam = true;
          gained = 'OVERCHARGED BEAM';
        }
        this._killUnit(donor, false);
        this.bus.emit('popup:text', {
          x: u.x,
          y: u.y + 5.0,
          z: u.z,
          text: `+${gained}!`,
          color: '#ff4252',
        });
        u.order = 'idle';
        u.targetId = null;
        return true;
      }
      if ((u.path.length === 0 || dist(u.moveX, u.moveZ, donor.x, donor.z) > 6.0) && (u._repathCd || 0) <= 0) {
        this._issueUnitMove(u, donor.x, donor.z, { keepOrder: true });
      }
      if (u.path.length > 0) this._moveGroundUnitAlongPath(u, dt);
      else this._dampUnitVelocity(u, dt);
      return true;
    }

    // 5) Deploy MCV / Surveyor / Emissary
    if (u.order === 'deploy' && u.spec.deployTo) {
      const targetType = u.spec.deployTo;
      const check = s.map.canPlaceBuilding(s, u.team, targetType, u.x, u.z, true);
      if (check.valid) {
        const b = this._spawnBuildingDirect(u.team, targetType, u.x, u.z, u.yaw, false);
        if (b) {
          b.hp = Math.max(200, Math.round((u.hp / u.maxHp) * b.maxHp));
          b.constructProg = 0.25;
        }
        this._consumeUnit(u);
      } else {
        const spot = s.map.findFreeSpot(u.x, u.z, (BUILDINGS[targetType]?.radius || 4) + 1.0);
        const check2 = s.map.canPlaceBuilding(s, u.team, targetType, spot.x, spot.z, true);
        if (check2.valid) {
          const b = this._spawnBuildingDirect(u.team, targetType, spot.x, spot.z, u.yaw, false);
          if (b) b.constructProg = 0.25;
          this._consumeUnit(u);
        } else {
          u.order = 'idle';
        }
      }
      return true;
    }

    return false;
  }

  // --------------------------------------------------------------------------
  // GROUND UNIT MOVEMENT, RVO SEPARATION, CRUSHING & COMBAT
  // --------------------------------------------------------------------------
  _dampUnitVelocity(u, dt) {
    const decel = Math.exp(-12 * dt);
    u.vx = (u.vx || 0) * decel;
    u.vz = (u.vz || 0) * decel;
    if (Math.abs(u.vx) < 0.04) u.vx = 0;
    if (Math.abs(u.vz) < 0.04) u.vz = 0;
  }

  _updateGroundCombatAndMove(u, team, dt) {
    const s = this.state;
    const spec = u.spec;

    // 1) Force-Fire order (Ctrl+Click on ground, bridge, or Blue Tiberium!)
    if (u.forceFirePos && spec.wpn) {
      const df = dist(u.x, u.z, u.forceFirePos.x, u.forceFirePos.z);
      if (df > spec.range) {
        if (u.path.length === 0 && !u._needsPath && (u._repathCd || 0) <= 0) {
          this._issueUnitMove(u, u.forceFirePos.x, u.forceFirePos.z, { keepOrder: true });
        }
        if (u.path.length > 0) this._moveGroundUnitAlongPath(u, dt);
        else this._dampUnitVelocity(u, dt);
      } else {
        u.path = [];
        u._needsPath = false;
        this._dampUnitVelocity(u, dt);
        const aimYaw = Math.atan2(u.forceFirePos.x - u.x, u.forceFirePos.z - u.z);
        if (spec.turret) u.turretYaw = angDamp(u.turretYaw, aimYaw, 8, dt);
        else u.yaw = angDamp(u.yaw, aimYaw, 8, dt);
        if (u.cd <= 0) {
          const gy = s.map.heightAt(u.forceFirePos.x, u.forceFirePos.z);
          this._fireUnitWeapon(u, null, u.forceFirePos.x, gy, u.forceFirePos.z);
        }
      }
      return;
    }

    // 2) Resolve explicit or auto-acquired combat target
    let target = u.targetId ? this._resolveTarget(u.targetId, u.targetKind) : null;
    if (
      target &&
      (target.dead ||
        target.destroyed ||
        (target.kind === 'unit' && target.cloaked && target.team !== u.team && u.rageTimer <= 0))
    ) {
      target = null;
      u.targetId = null;
      if (u.order === 'attack') u.order = 'idle';
    }

    // Auto-acquire if not pure move order and not HOLD_FIRE
    const canAutoAcquire =
      spec.wpn &&
      u.order !== 'move' &&
      (u.stance !== STANCE.HOLD_FIRE || u.rageTimer > 0);

    if (!target && canAutoAcquire) {
      const scanR =
        u.rageTimer > 0
          ? spec.range + 16
          : u.stance === STANCE.AGGRESSIVE || u.order === 'attackMove'
            ? Math.max(spec.range + 12, 24)
            : u.stance === STANCE.HOLD_GROUND
              ? spec.range
              : Math.max(spec.range + 6, 18);

      target = this._findBestTargetForPos(u.team, u.x, u.z, scanR, spec.vsAir, false, u.rageTimer > 0);

      // Sniper-Juggernaut Global Spotter Range Link!
      if (!target && u.type === 'gdi_jugg') {
        target = this._findSniperSpottedTarget(u.team);
      }
    }

    // 3) C4 Planting (GDI Commando, Nod Commando, Shadow Team vs Buildings, Bridges & Walkers)
    if (
      target &&
      spec.c4 &&
      u.order === 'attack' &&
      (target.kind === 'building' ||
        target.kind === 'bridge' ||
        (target.kind === 'unit' && (target.spec.leavesHusk || target.spec.epic)))
    ) {
      const reach = (target.radius || 3.5) + u.radius + 2.2;
      const d = dist(u.x, u.z, target.x, target.z);
      if (d <= reach) {
        u.revealTimer = Math.max(u.revealTimer, 2.0);
        this.bus.emit('weapon:fired', {
          src: u,
          target,
          wpn: 'c4',
          sx: u.x,
          sy: u.y + 1.0,
          sz: u.z,
          tx: target.x,
          ty: (target.y || 0) + 1.5,
          tz: target.z,
          heroic: u.vet >= 3,
          upgraded: false,
        });
        this.bus.emit('projectile:impact', {
          x: target.x,
          y: (target.y || 0) + 1.5,
          z: target.z,
          wpn: 'c4',
          splash: 4.5,
          blueTib: false,
        });
        this.bus.emit('popup:text', {
          x: target.x,
          y: (target.y || 0) + 4.5,
          z: target.z,
          text: 'C4 DETONATED!',
          color: '#ff9922',
        });
        this._applyDirectDamage(target, 4800, 'c4', u, u.x, u.z);
        u.targetId = null;
        u.order = 'idle';
        u.cd = 1.6;
        return;
      }
      if ((u.path.length === 0 || dist(u.moveX, u.moveZ, target.x, target.z) > 6.0) && (u._repathCd || 0) <= 0) {
        this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
      }
      if (u.path.length > 0) this._moveGroundUnitAlongPath(u, dt);
      else this._dampUnitVelocity(u, dt);
      return;
    }

    // 4) Engage target if within range (including Juggernaut Sniper-Spotted global range!)
    if (target && spec.wpn) {
      const d = dist(u.x, u.z, target.x, target.z);
      const isSpottedJugg = u.type === 'gdi_jugg' && this._isSpottedBySniper(u.team, target);
      const effRange = isSpottedJugg ? 300 : spec.range + (target.radius || 0) * 0.65;
      const minRange = spec.minRange || 0;

      if (d <= effRange && d >= minRange) {
        // Stop moving if attack order or attackMove; otherwise shoot-on-the-move for turreted vehicles!
        if (u.order === 'attack' || u.order === 'attackMove' || !spec.turret) {
          u.path = [];
          u._needsPath = false;
          this._dampUnitVelocity(u, dt);
        } else if (u.path.length > 0) {
          this._moveGroundUnitAlongPath(u, dt);
        } else {
          this._dampUnitVelocity(u, dt);
        }

        const aimYaw = Math.atan2(target.x - u.x, target.z - u.z);
        if (spec.turret) u.turretYaw = angDamp(u.turretYaw, aimYaw, 8.5, dt);
        else {
          u.yaw = angDamp(u.yaw, aimYaw, 9.0, dt);
          u.turretYaw = u.yaw;
        }

        if (u.cd <= 0) {
          this._fireUnitWeapon(u, target, target.x, (target.y || 0) + 1.0, target.z);
        }
        // APC Firing Ports: garrisoned infantry fire independently!
        if (spec.firingPorts && u.passengers.length > 0 && (u._portCd || 0) <= 0) {
          this._fireApcPassengers(u, target);
          u._portCd = 0.85;
        }
        if (u._portCd > 0) u._portCd = Math.max(0, u._portCd - dt);
        return;
      }

      // Target out of range -> chase if allowed by order/stance
      const shouldChase =
        u.order === 'attack' ||
        u.order === 'attackMove' ||
        u.rageTimer > 0 ||
        u.stance === STANCE.AGGRESSIVE ||
        (u.stance === STANCE.GUARD && dist(u.x, u.z, u.guardX, u.guardZ) < 16);

      if (shouldChase && d > effRange) {
        const targetMovedFar = dist(u.moveX, u.moveZ, target.x, target.z) > 6.0;
        if ((u.path.length === 0 || targetMovedFar) && (u._repathCd || 0) <= 0) {
          this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
        }
        if (u.path.length > 0) {
          this._moveGroundUnitAlongPath(u, dt);
        } else {
          this._dampUnitVelocity(u, dt);
        }
        return;
      }
    }

    if (u._portCd > 0) u._portCd = Math.max(0, u._portCd - dt);

    // 5) Movement along path (move / attackMove / returning to guard post)
    if (u.path.length > 0) {
      const done = this._moveGroundUnitAlongPath(u, dt);
      if (done) {
        u._needsPath = false;
        if (u.desiredYaw != null) {
          u.yaw = angDamp(u.yaw, u.desiredYaw, 8, dt);
          if (Math.abs(angDiff(u.desiredYaw, u.yaw)) < 0.08) u.desiredYaw = null;
        }
        u.reverse = false;
        if (u.order === 'move' || u.order === 'attackMove') {
          u.guardX = u.x;
          u.guardZ = u.z;
          u.order = 'idle';
        }
      }
    } else if (u._needsPath) {
      // Waiting 1 tick for per-tick A* budget: hold smoothly without resetting order
      this._dampUnitVelocity(u, dt);
      this._applyCrowdSeparation(u, dt * 0.45);
    } else if (u.order === 'idle' && u.stance === STANCE.GUARD && dist(u.x, u.z, u.guardX, u.guardZ) > 5.0) {
      // Return to guard post after chasing
      if ((u._repathCd || 0) <= 0) {
        this._issueUnitMove(u, u.guardX, u.guardZ, { keepOrder: true });
      }
      this._dampUnitVelocity(u, dt);
    } else {
      // Gentle idle separation so stacked units fan out while staying rock-steady
      this._dampUnitVelocity(u, dt);
      this._applyCrowdSeparation(u, dt * 0.45);
      if (u.desiredYaw != null) {
        u.yaw = angDamp(u.yaw, u.desiredYaw, 6, dt);
        if (Math.abs(angDiff(u.desiredYaw, u.yaw)) < 0.06) u.desiredYaw = null;
      }
    }
  }

  _moveGroundUnitAlongPath(u, dt) {
    const s = this.state;
    if (!u.path || u.path.length === 0) return true;

    const wp = u.path[0];
    const dx = wp.x - u.x;
    const dz = wp.z - u.z;
    const d2 = dx * dx + dz * dz;

    if (d2 < 1.21) {
      u.path.shift();
      if (u.path.length === 0) {
        u.vx = 0;
        u.vz = 0;
        u._stuckNearGoalT = 0;
        u._needsPath = false;
        return true;
      }
      return false;
    }

    const d = Math.sqrt(d2);
    const maxSpd = u.spec.spd * (u.reverse ? 0.65 : 1.0);
    const isFinalWp = u.path.length === 1;
    const approachScale = isFinalWp && d < 2.4 ? clamp(d / 2.4, 0.35, 1.0) : 1.0;
    const targetSpd = maxSpd * approachScale;

    const nx = dx / d;
    const nz = dz / d;

    // Smoothly damp velocity acceleration/deceleration so tanks & infantry never snap-jerk
    const accelRate = u.spec.squadSize ? 14.0 : 9.0;
    const velBlend = 1 - Math.exp(-accelRate * dt);
    const nextVx = lerp(u.vx || 0, nx * targetSpd, velBlend);
    const nextVz = lerp(u.vz || 0, nz * targetSpd, velBlend);
    const curSpd = Math.sqrt(nextVx * nextVx + nextVz * nextVz);
    const step = Math.min(d, curSpd * dt);

    const candX = clamp(u.x + nx * step, -MAP_HALF + 2.5, MAP_HALF - 2.5);
    const candZ = clamp(u.z + nz * step, -MAP_HALF + 2.5, MAP_HALF - 2.5);

    const prevMoveX = u.x;
    const prevMoveZ = u.z;
    let moved = false;

    if (s.map.isWalkableWorld(candX, candZ)) {
      u.x = candX;
      u.z = candZ;
      u.vx = nextVx;
      u.vz = nextVz;
      moved = true;
    } else {
      // Smooth Wall-Sliding: test sliding along (candX, u.z) or (u.x, candZ) before repathing!
      const slideXOk = Math.abs(nx) > 0.15 && Math.abs(candX - u.x) > 1e-4 && s.map.isWalkableWorld(candX, u.z);
      const slideZOk = Math.abs(nz) > 0.15 && Math.abs(candZ - u.z) > 1e-4 && s.map.isWalkableWorld(u.x, candZ);

      if (slideXOk && (!slideZOk || Math.abs(nx) >= Math.abs(nz))) {
        u.x = candX;
        u.vx = nextVx;
        u.vz = lerp(u.vz || 0, 0, velBlend);
        moved = true;
      } else if (slideZOk) {
        u.z = candZ;
        u.vx = lerp(u.vx || 0, 0, velBlend);
        u.vz = nextVz;
        moved = true;
      } else {
        // Both axes blocked: smoothly decelerate & only trigger A* repath if cooldown allows!
        this._dampUnitVelocity(u, dt);
        if ((u._repathCd || 0) <= 0) {
          const dest = u.path[u.path.length - 1];
          const ran = this._computeUnitPath(u, dest.x, dest.z, {
            maxNodes: 1200,
            keepExistingPath: true,
          });
          if (ran && u.path.length <= 1) {
            if (u.path.length === 0) {
              u.vx = 0;
              u.vz = 0;
              return true;
            }
            const rem = u.path[0];
            if (dist2(u.x, u.z, rem.x, rem.z) < 4.84 || !s.map.hasLineOfSight(u.x, u.z, rem.x, rem.z)) {
              u.path = [];
              u.vx = 0;
              u.vz = 0;
              return true;
            }
          }
        }
        return false;
      }
    }

    // Rotate yaw toward actual travel direction ONLY when moved distance is meaningful (> 0.04)
    const movedX = u.x - prevMoveX;
    const movedZ = u.z - prevMoveZ;
    const actualStep2 = movedX * movedX + movedZ * movedZ;
    const actualStep = actualStep2 > 0 ? Math.sqrt(actualStep2) : 0;
    if (moved && actualStep > 0.04) {
      const moveYaw = Math.atan2(movedX, movedZ);
      const targetYaw = u.reverse ? moveYaw + Math.PI : moveYaw;
      u.yaw = angDamp(u.yaw, targetYaw, u.spec.squadSize ? 12 : 6.5, dt);
      if (!u.spec.turret) u.turretYaw = u.yaw;
    }

    // RVO-style crowd separation (never touches yaw) + Crushing check!
    this._applyCrowdSeparation(u, dt);
    this._checkCrushing(u);

    // Group arrival settling: if within 4.2 units of final waypoint and moves < 0.25u over 0.65s, arrive cleanly!
    const dest = u.path[u.path.length - 1];
    const gdx = dest.x - u.x;
    const gdz = dest.z - u.z;
    const allowNearGoalSettle = u.order === 'move' || u.order === 'attackMove' || u.order === 'idle';
    if (allowNearGoalSettle && gdx * gdx + gdz * gdz <= 17.64) {
      if (u._nearGoalRefX === undefined || u._nearGoalRefZ === undefined) {
        u._nearGoalRefX = u.x;
        u._nearGoalRefZ = u.z;
        u._stuckNearGoalT = 0;
      } else {
        const rdx = u.x - u._nearGoalRefX;
        const rdz = u.z - u._nearGoalRefZ;
        if (rdx * rdx + rdz * rdz >= 0.0625) {
          u._nearGoalRefX = u.x;
          u._nearGoalRefZ = u.z;
          u._stuckNearGoalT = 0;
        } else {
          u._stuckNearGoalT = (u._stuckNearGoalT || 0) + dt;
          if (u._stuckNearGoalT >= 0.65) {
            u.path = [];
            u.vx = 0;
            u.vz = 0;
            u._stuckNearGoalT = 0;
            u._needsPath = false;
            u.y = s.map.heightAt(u.x, u.z);
            return true;
          }
        }
      }
    } else {
      u._stuckNearGoalT = 0;
      u._nearGoalRefX = u.x;
      u._nearGoalRefZ = u.z;
    }

    u.y = s.map.heightAt(u.x, u.z);

    // Track tread scar decals for heavy armored vehicles
    if (!u.spec.squadSize && u.spec.armor === ARMOR.HEAVY && actualStep > 0.01) {
      u._treadDist += actualStep;
      if (u._treadDist >= 4.2) {
        u._treadDist = 0;
        this.bus.emit('scar:decal', {
          kind: 'tread',
          x: u.x,
          z: u.z,
          radius: u.radius * 0.9,
          yaw: u.yaw,
        });
      }
    }
    return false;
  }

  _applyCrowdSeparation(u, dt) {
    const s = this.state;
    const uCrush = this._getEffectiveCrushLevel(u);
    const vx = u.vx || 0;
    const vz = u.vz || 0;
    const isStationary = (!u.path || u.path.length === 0) && vx * vx + vz * vz < 0.0625;
    const ux = u.x;
    const uz = u.z;
    const uRad = u.radius;
    const uTeam = u.team;
    const units = s.units;
    let pushX = 0;
    let pushZ = 0;

    for (let i = 0; i < units.length; i++) {
      const o = units[i];
      if (o === u || o.dead || o.spec.air || o.jumpTimer > 0) continue;
      // Do NOT separate away from crushable enemies! Drive right over them!
      if (o.team !== uTeam && uCrush > 0 && uCrush >= (o.spec.crushedBy ?? CRUSH.UNCRUSHABLE)) {
        continue;
      }
      const minD = uRad + o.radius + 0.25;
      const dx = ux - o.x;
      if (dx > minD || dx < -minD) continue;
      const dz = uz - o.z;
      if (dz > minD || dz < -minD) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD * minD) {
        const d = Math.sqrt(d2);
        // Skip separation for stationary units that are not actually overlapping so parked armies stay rock-steady!
        if (isStationary && d > minD * 0.92) continue;
        if (d > 1e-4) {
          const overlap = (minD - d) / minD;
          const k = (overlap * 2.8) / d;
          pushX += dx * k;
          pushZ += dz * k;
        } else {
          // Deterministic tie-breaker if two units share exact coordinates
          const ang = (u.id * 2.399963) % (Math.PI * 2);
          pushX += Math.cos(ang) * 1.4;
          pushZ += Math.sin(ang) * 1.4;
        }
      }
    }

    if (pushX !== 0 || pushZ !== 0) {
      let dispX = pushX * dt;
      let dispZ = pushZ * dt;
      const dispLen2 = dispX * dispX + dispZ * dispZ;
      const maxDisp = 0.14;
      if (dispLen2 > maxDisp * maxDisp) {
        const scale = maxDisp / Math.sqrt(dispLen2);
        dispX *= scale;
        dispZ *= scale;
      }
      const nx = clamp(ux + dispX, -MAP_HALF + 2.5, MAP_HALF - 2.5);
      const nz = clamp(uz + dispZ, -MAP_HALF + 2.5, MAP_HALF - 2.5);
      let movedSep = false;
      if (s.map.isWalkableWorld(nx, nz)) {
        u.x = nx;
        u.z = nz;
        movedSep = true;
      } else if (s.map.isWalkableWorld(nx, uz)) {
        u.x = nx;
        movedSep = true;
      } else if (s.map.isWalkableWorld(ux, nz)) {
        u.z = nz;
        movedSep = true;
      }
      if (movedSep && isStationary) {
        u.y = s.map.heightAt(u.x, u.z);
      }
    }
  }

  _getEffectiveCrushLevel(u) {
    let lvl = u.spec.crushLevel || CRUSH.NONE;
    if (u.type === 'nod_scorpion' && this.state.teams[u.team]?.upgrades?.nod_dozer) {
      lvl = Math.max(lvl, CRUSH.HEAVY_INF);
    }
    return lvl;
  }

  _checkCrushing(u) {
    const uCrush = this._getEffectiveCrushLevel(u);
    if (uCrush <= CRUSH.NONE) return;
    const s = this.state;

    for (let i = 0; i < s.units.length; i++) {
      const o = s.units[i];
      if (o.dead || o.team === u.team || o.spec.air || o.jumpTimer > 0) continue;
      if (uCrush < (o.spec.crushedBy ?? CRUSH.UNCRUSHABLE)) continue;
      const hitD = (u.radius + o.radius) * 0.85;
      if (dist2(u.x, u.z, o.x, o.z) <= hitD * hitD) {
        this._awardXp(u, o.spec.cost || 300);
        this.bus.emit('popup:text', {
          x: o.x,
          y: o.y + 2.8,
          z: o.z,
          text: 'CRUSHED!',
          color: '#ff9644',
        });
        this._killUnit(o, true);
      }
    }
  }

  // --------------------------------------------------------------------------
  // WEAPON FIRING, PROJECTILES, DIRECTIONAL ARMOR & DAMAGE
  // --------------------------------------------------------------------------
  _fireUnitWeapon(u, target, tx, ty, tz) {
    const team = this.state.teams[u.team];
    const spec = u.spec;
    const vetBonus = VET_BONUSES[u.vet] || VET_BONUSES[0];

    let wpn = spec.wpn;
    const aiDmgMult = !team.isHuman
      ? (team.difficulty === 'easy' ? 0.45 : team.difficulty === 'normal' ? 0.85 : 1.0)
      : 1.0;
    let dmg = spec.dmg * vetBonus.dmg * aiDmgMult * (team.doctrineMods?.dmgMult || 1.0);
    let splash = spec.splash || 0;
    let upgraded = false;

    // Multi-model squad DPS scales with alive members!
    if (spec.squadSize && spec.squadSize > 1) {
      dmg *= Math.max(1, u.aliveMembers);
    }

    // Apply faction upgrades
    if (spec.railUpgrade && team.upgrades.gdi_railgun) {
      wpn = 'railgun';
      dmg *= 1.38;
      upgraded = true;
    }
    if (spec.laserUpgrade && team.upgrades.nod_laser) {
      wpn = 'laser';
      dmg *= 1.35;
      upgraded = true;
    }
    if (spec.tibMissUpgrade && team.upgrades.nod_tibmiss) {
      dmg *= 1.30;
      splash = Math.max(splash, 2.5);
      upgraded = true;
    }
    if (u.type === 'gdi_pitbull' && team.upgrades.gdi_mortar) {
      splash = Math.max(splash, 3.4);
      if (target && (target.armor === ARMOR.INF || target.armor === ARMOR.HEAVY_INF || target.armor === ARMOR.BUILDING)) {
        dmg *= 1.4;
      }
      upgraded = true;
    }
    if (u.type === 'nod_avatar' && u.avatarMods.beam) {
      dmg *= 1.25;
      upgraded = true;
    }

    // Firing decloaks stealth units temporarily
    if (u.cloaked) {
      u.revealTimer = Math.max(u.revealTimer, 1.8);
      u.cloaked = false;
    }

    // Consume aircraft ammo if limited
    if (u.maxAmmo > 0) {
      u.ammo = Math.max(0, u.ammo - 1);
    }

    const sy = u.y + (spec.air ? -0.4 : spec.squadSize ? 1.1 : 1.7);
    this._fireWeapon({
      src: u,
      team: u.team,
      sx: u.x,
      sy,
      sz: u.z,
      target,
      tx,
      ty,
      tz,
      wpn,
      dmg,
      splash,
      upgraded,
      heroic: u.vet >= 3,
      clearsGarrison: !!spec.clearsGarrison,
    });

    // Avatar stolen Flamethrower secondary attack at close range!
    if (u.type === 'nod_avatar' && u.avatarMods.flame && dist(u.x, u.z, tx, tz) <= 16) {
      this._fireWeapon({
        src: u,
        team: u.team,
        sx: u.x,
        sy: u.y + 2.4,
        sz: u.z,
        target,
        tx,
        ty,
        tz,
        wpn: 'flame',
        dmg: 65,
        splash: 3.4,
        upgraded: true,
        heroic: u.vet >= 3,
        clearsGarrison: true,
      });
    }

    // Mammoth Tank dual cannon + AA missile salvo vs air
    if (spec.dualCannon && target && target.spec?.air) {
      this._fireWeapon({
        src: u,
        team: u.team,
        sx: u.x,
        sy: u.y + 2.2,
        sz: u.z,
        target,
        tx,
        ty,
        tz,
        wpn: 'aa',
        dmg: 95 * vetBonus.dmg,
        splash: 0,
        upgraded,
        heroic: u.vet >= 3,
        clearsGarrison: false,
      });
    }

    u.recoil = 1.0;
    u.cd = (spec.rate || 1.0) / vetBonus.rof;
  }

  _fireApcPassengers(apc, target) {
    for (let i = 0; i < apc.passengers.length; i++) {
      const p = apc.passengers[i];
      const pSpec = UNITS[p.type];
      if (!pSpec || !pSpec.wpn) continue;
      if (target.spec?.air && !pSpec.vsAir) continue;
      const mult = Math.max(1, p.aliveMembers || 1);
      this._fireWeapon({
        src: apc,
        team: apc.team,
        sx: apc.x,
        sy: apc.y + 1.5,
        sz: apc.z,
        target,
        tx: target.x,
        ty: (target.y || 0) + 1.0,
        tz: target.z,
        wpn: pSpec.wpn,
        dmg: pSpec.dmg * mult * 0.85,
        splash: pSpec.splash || 0,
        upgraded: false,
        heroic: (p.vet || 0) >= 3,
        clearsGarrison: !!pSpec.clearsGarrison,
      });
    }
  }

  _fireWeapon({ src, team, sx, sy, sz, target, tx, ty, tz, wpn, dmg, splash, upgraded, heroic, clearsGarrison }) {
    this.bus.emit('weapon:fired', {
      src,
      target,
      wpn,
      sx,
      sy,
      sz,
      tx,
      ty,
      tz,
      heroic,
      upgraded,
    });

    // Hitscan / Beam weapons resolve instantaneously
    const hitscan =
      wpn === 'gun' ||
      wpn === 'sniper' ||
      wpn === 'railgun' ||
      wpn === 'laser' ||
      wpn === 'obelisk' ||
      wpn === 'sonic' ||
      wpn === 'flame' ||
      wpn === 'epic';

    if (hitscan) {
      if (splash > 0) {
        this._applyAreaDamage(tx, tz, splash, dmg, wpn, team, src, sx, sz, clearsGarrison);
      } else if (target) {
        this._applyDirectDamage(target, dmg, wpn, src, sx, sz, clearsGarrison);
      } else {
        // Force-fire ground impact (bridges & Blue Tiberium!)
        this._applyGroundImpact(tx, ty, tz, dmg, wpn, Math.max(splash, 2.5), team, src);
      }
      this.bus.emit('projectile:impact', {
        x: tx,
        y: ty,
        z: tz,
        wpn,
        splash,
        blueTib: false,
      });
      if (wpn === 'obelisk' || wpn === 'sonic' || wpn === 'epic' || wpn === 'flame') {
        this.bus.emit('scar:decal', { kind: 'scorch', x: tx, z: tz, radius: Math.max(2.2, splash * 0.8), yaw: Math.random() * Math.PI * 2 });
      }
      return;
    }

    // Physical travel projectiles (cannon, rocket, aa, grenade, artillery, bomb)
    const speed =
      wpn === 'artillery' ? 30 : wpn === 'grenade' ? 24 : wpn === 'bomb' ? 32 : wpn === 'cannon' ? 54 : 44;
    const dx = tx - sx;
    const dz = tz - sz;
    const horiz = Math.hypot(dx, dz) || 1;
    const flightTime = clamp(horiz / speed, 0.08, 3.2);
    const arc = wpn === 'artillery' ? 14 : wpn === 'grenade' ? 5.5 : wpn === 'bomb' ? 2.0 : 0;

    this.state.projectiles.push({
      id: this.allocId(),
      team,
      srcId: src?.id || null,
      srcKind: src?.kind || null,
      srcX: sx,
      srcZ: sz,
      x: sx,
      y: sy,
      z: sz,
      startX: sx,
      startY: sy,
      startZ: sz,
      tx,
      ty,
      tz,
      targetId: target?.id || null,
      targetKind: target?.kind || null,
      wpn,
      dmg,
      splash: splash || 0,
      arc,
      homing: wpn === 'rocket' || wpn === 'aa',
      age: 0,
      flightTime,
      upgraded: !!upgraded,
      heroic: !!heroic,
      clearsGarrison: !!clearsGarrison,
    });
  }

  _updateProjectiles(dt) {
    const s = this.state;
    for (let i = s.projectiles.length - 1; i >= 0; i--) {
      const p = s.projectiles[i];
      p.age += dt;

      if (p.homing && p.targetId) {
        const tgt = this._resolveTarget(p.targetId, p.targetKind);
        if (tgt && !tgt.dead && !tgt.destroyed) {
          p.tx = tgt.x;
          p.ty = (tgt.y || 0) + 1.0;
          p.tz = tgt.z;
        }
      }

      const tNorm = clamp(p.age / p.flightTime, 0, 1);
      p.x = lerp(p.startX, p.tx, tNorm);
      p.z = lerp(p.startZ, p.tz, tNorm);
      p.y = lerp(p.startY, p.ty, tNorm) + Math.sin(tNorm * Math.PI) * p.arc;

      if (tNorm >= 1) {
        const src = p.srcKind === 'unit' ? this._findUnit(p.srcId) : this._findBuilding(p.srcId);
        const tgt = p.targetId ? this._resolveTarget(p.targetId, p.targetKind) : null;

        const blueTriggered = this._checkBlueTiberiumExplosion(
          p.tx,
          p.tz,
          Math.max(p.splash, 2.6),
          p.wpn === 'artillery' || p.wpn === 'bomb'
        );

        if (p.splash > 0) {
          this._applyAreaDamage(p.tx, p.tz, p.splash, p.dmg, p.wpn, p.team, src, p.srcX, p.srcZ, p.clearsGarrison);
        } else if (tgt && !tgt.dead && !tgt.destroyed) {
          this._applyDirectDamage(tgt, p.dmg, p.wpn, src, p.srcX, p.srcZ, p.clearsGarrison);
        } else {
          this._applyGroundImpact(p.tx, p.ty, p.tz, p.dmg, p.wpn, 2.8, p.team, src);
        }

        this.bus.emit('projectile:impact', {
          x: p.tx,
          y: p.ty,
          z: p.tz,
          wpn: p.wpn,
          splash: p.splash,
          blueTib: blueTriggered,
        });

        if (p.wpn === 'artillery' || p.wpn === 'bomb' || p.splash >= 3) {
          this.bus.emit('scar:decal', {
            kind: 'crater',
            x: p.tx,
            z: p.tz,
            radius: Math.max(2.4, p.splash * 0.75),
            yaw: Math.random() * Math.PI * 2,
          });
        } else if (p.wpn === 'cannon' || p.wpn === 'rocket') {
          this.bus.emit('scar:decal', {
            kind: 'scorch',
            x: p.tx,
            z: p.tz,
            radius: 1.8,
            yaw: Math.random() * Math.PI * 2,
          });
        }

        s.projectiles.splice(i, 1);
      }
    }
  }

  _applyGroundImpact(x, y, z, dmg, wpn, radius, teamId, src) {
    this._checkBlueTiberiumExplosion(x, z, radius, true);
    // Check if force-fire hit a bridge!
    for (let i = 0; i < this.state.bridges.length; i++) {
      const br = this.state.bridges[i];
      if (br.destroyed) continue;
      if (dist(x, z, br.x, br.z) <= br.length * 0.55) {
        this._damageBridge(br, dmg, wpn);
        return;
      }
    }
    this._applyAreaDamage(x, z, radius, dmg, wpn, teamId, src, x, z, false);
  }

  _applyAreaDamage(x, z, radius, baseDmg, wpn, attackerTeam, src, srcX = x, srcZ = z, clearsGarrison = false) {
    const s = this.state;
    const r2 = radius * radius;

    for (let i = 0; i < s.units.length; i++) {
      const u = s.units[i];
      if (u.dead) continue;
      if (u.spec.air && wpn !== 'aa' && wpn !== 'rocket' && wpn !== 'epic' && wpn !== 'bomb') continue;
      const d2 = dist2(x, z, u.x, u.z);
      const effR = radius + u.radius;
      if (d2 <= effR * effR) {
        const falloff = clamp(1 - Math.sqrt(d2) / (effR + 0.5), 0.35, 1.0);
        // Friendly fire reduced to 0 for normal units (except neutral explosions team === -1)
        if (attackerTeam >= 0 && u.team === attackerTeam && !(src?.rageTimer > 0)) continue;
        this._damageUnit(u, baseDmg * falloff, wpn, src, srcX, srcZ, false);
      }
    }

    for (let i = 0; i < s.buildings.length; i++) {
      const b = s.buildings[i];
      if (b.dead) continue;
      if (attackerTeam >= 0 && b.team === attackerTeam) continue;
      const effR = radius + b.radius;
      const d2 = dist2(x, z, b.x, b.z);
      if (d2 <= effR * effR) {
        const falloff = clamp(1 - Math.sqrt(d2) / (effR + 0.5), 0.4, 1.0);
        this._damageBuilding(b, baseDmg * falloff, wpn, src);
      }
    }

    for (let i = 0; i < s.garrisons.length; i++) {
      const g = s.garrisons[i];
      if (g.dead) continue;
      const effR = radius + g.radius;
      if (dist2(x, z, g.x, g.z) <= effR * effR) {
        this._damageGarrison(g, baseDmg * 0.85, wpn, clearsGarrison);
      }
    }

    for (let i = 0; i < s.foxholes.length; i++) {
      const fh = s.foxholes[i];
      if (fh.dead) continue;
      if (attackerTeam >= 0 && fh.team === attackerTeam) continue;
      if (dist2(x, z, fh.x, fh.z) <= (radius + fh.radius) * (radius + fh.radius)) {
        this._damageFoxhole(fh, baseDmg * 0.85, wpn);
      }
    }

    for (let i = 0; i < s.bridges.length; i++) {
      const br = s.bridges[i];
      if (br.destroyed) continue;
      if (dist2(x, z, br.x, br.z) <= (radius + br.length * 0.5) * (radius + br.length * 0.5)) {
        this._damageBridge(br, baseDmg * 0.65, wpn);
      }
    }

    if (r2 > 9) {
      this._checkBlueTiberiumExplosion(x, z, radius * 0.85, wpn === 'bomb' || wpn === 'epic');
    }
  }

  _applyDirectDamage(target, baseDmg, wpn, src, srcX, srcZ, clearsGarrison = false) {
    if (!target || target.dead || target.destroyed) return;
    if (target.kind === 'unit') {
      this._damageUnit(target, baseDmg, wpn, src, srcX, srcZ, false);
    } else if (target.kind === 'building') {
      this._damageBuilding(target, baseDmg, wpn, src);
    } else if (target.kind === 'husk') {
      target.hp -= baseDmg * getDamageMultiplier(wpn, target.armor || ARMOR.HEAVY);
      if (target.hp <= 0) {
        target.dead = true;
        this.bus.emit('husk:destroyed', { husk: target });
      }
    } else if (target.kind === 'bridge') {
      this._damageBridge(target, baseDmg, wpn);
    } else if (target.kind === 'garrison') {
      this._damageGarrison(target, baseDmg, wpn, clearsGarrison);
    } else if (target.kind === 'foxhole') {
      this._damageFoxhole(target, baseDmg, wpn);
    }
  }

  _damageUnit(u, rawDmg, wpn, src, srcX, srcZ, ignoreMult = false) {
    if (u.dead) return;
    let dmg = rawDmg;
    if (!ignoreMult) {
      dmg *= getDamageMultiplier(wpn, u.armor);
      // Directional Front / Side (+15%) / Rear (+50%) armor on ground vehicles!
      if (!u.spec.squadSize && !u.spec.air && srcX !== undefined && srcZ !== undefined) {
        const arc = hitArc(u.x, u.z, u.yaw, srcX, srcZ);
        dmg *= DIR_MULT[arc] || 1.0;
        if (arc === 'REAR' && dmg >= 12) {
          const now = this.state.time;
          if (now - (u._lastFlankPopup || -99) >= 1.6 && now - this._lastGlobalFlankPopup >= 0.45) {
            u._lastFlankPopup = now;
            this._lastGlobalFlankPopup = now;
            this.bus.emit('popup:text', {
              x: u.x,
              y: u.y + 3.2,
              z: u.z,
              text: 'FLANK +50%',
              color: '#ff9644',
            });
          }
        }
      }
    }

    u.hp = Math.max(0, u.hp - dmg);
    u._flash = 1.0;

    // Multi-model squad member casualties proportional to HP!
    if (u.members && u.members.length > 1) {
      const targetAlive = u.hp <= 0 ? 0 : Math.max(1, Math.ceil((u.hp / u.maxHp) * u.members.length));
      if (targetAlive < u.aliveMembers) {
        let toKill = u.aliveMembers - targetAlive;
        for (let i = u.members.length - 1; i >= 0 && toKill > 0; i--) {
          if (u.members[i].alive) {
            u.members[i].alive = false;
            u.members[i].hp = 0;
            toKill--;
          }
        }
        u.aliveMembers = targetAlive;
      }
    }

    // Notify harvester/base threat
    const team = this.state.teams[u.team];
    if (u.spec.harvester) {
      team.ai.lastThreat = { x: u.x, z: u.z, time: this.state.time };
      this._emitEva(u.team, 'harvUnderAttack', {
        text: t('harvUnderAttack', 'Harvester under attack!'),
        sound: 'eva_harv_attack',
        voice: 'harvester_attack',
        color: '#ff5252',
        cooldown: 16,
        x: u.x,
        z: u.z,
      });
    }

    if (u.hp <= 0) {
      if (src && src.kind === 'unit') {
        this._awardXp(src, u.spec.cost || 300);
      }
      this._killUnit(u, false);
    }
  }

  _damageBuilding(b, rawDmg, wpn, src) {
    if (b.dead) return;
    const dmg = rawDmg * getDamageMultiplier(wpn, b.armor);
    b.hp = Math.max(0, b.hp - dmg);
    b._flash = 1.0;

    const team = this.state.teams[b.team];
    team.ai.lastThreat = { x: b.x, z: b.z, time: this.state.time };
    this._emitEva(b.team, 'baseUnderAttack', {
      text: t('baseUnderAttack', 'Base under attack!'),
      sound: 'eva_base_attack',
      voice: 'base_attack',
      color: '#ff4242',
      cooldown: 15,
      x: b.x,
      z: b.z,
    });

    if (b.hp <= 0) {
      if (src && src.kind === 'unit') {
        this._awardXp(src, b.spec.cost || 800);
      }
      this._destroyBuilding(b, false);
    }
  }

  _damageBridge(bridge, rawDmg, wpn) {
    if (bridge.destroyed) return;
    const dmg = rawDmg * getDamageMultiplier(wpn, ARMOR.BRIDGE);
    bridge.hp = Math.max(0, bridge.hp - dmg);
    this.bus.emit('bridge:damaged', { bridge });

    if (bridge.hp <= 0) {
      this.state.map.setBridgeDestroyed(bridge, true);
      this.bus.emit('bridge:destroyed', { bridge });
      this.bus.emit('scar:decal', { kind: 'crater', x: bridge.x, z: bridge.z, radius: 6.5, yaw: bridge.yaw });
      this._emitEva(this.state.playerTeam, 'bridgeDestroyed', {
        text: t('bridgeDestroyed', 'Bridge destroyed!'),
        sound: 'explosion_big',
        color: '#ff9933',
        x: bridge.x,
        z: bridge.z,
      });

      // Any ground unit standing on the destroyed bridge plunges into the abyss!
      const cellSet = new Set(bridge.cells.map(([gx, gz]) => gz * GRID_RES + gx));
      for (let i = 0; i < this.state.units.length; i++) {
        const u = this.state.units[i];
        if (u.dead || u.spec.air || u.jumpTimer > 0) continue;
        const { gx, gz } = this.state.map.worldToCell(u.x, u.z);
        if (cellSet.has(gz * GRID_RES + gx)) {
          this._killUnit(u, false);
        }
      }
    }
  }

  _damageGarrison(g, rawDmg, wpn, clearsGarrison = false) {
    if (g.dead) return;
    if (clearsGarrison && g.squads.length > 0) {
      // Flame Tanks, Black Hand & Grenadiers incinerate garrisoned squads instantly!
      g.squads = [];
      g.owner = -1;
      this.bus.emit('garrison:cleared', { garrison: g, x: g.x, y: g.y + 2.5, z: g.z });
      this.bus.emit('garrison:changed', { garrison: g });
      this.bus.emit('popup:text', {
        x: g.x,
        y: g.y + 4.8,
        z: g.z,
        text: 'GARRISON CLEARED!',
        color: '#ff6622',
      });
    }
    const dmg = rawDmg * getDamageMultiplier(wpn, ARMOR.BUILDING);
    g.hp = Math.max(0, g.hp - dmg);
    if (g.hp <= 0) {
      g.dead = true;
      this.state.map.markFootprint(g.x, g.z, g.radius * 0.9, false);
      // Eject battered survivors if any
      if (g.owner >= 0 && g.squads.length > 0) {
        this._ejectGarrisonSquads(g, 0.5);
      }
      g.owner = -1;
      g.squads = [];
      this.bus.emit('garrison:changed', { garrison: g });
    }
  }

  _damageFoxhole(fh, rawDmg, wpn) {
    if (fh.dead) return;
    const dmg = rawDmg * getDamageMultiplier(wpn, ARMOR.DEFENSE);
    fh.hp = Math.max(0, fh.hp - dmg);
    if (fh.hp <= 0) {
      fh.dead = true;
      if (fh.squad) {
        const u = this._spawnUnitDirect(fh.team, fh.squad.type, fh.x, fh.z, 0);
        if (u) u.hp = Math.max(20, Math.round(u.maxHp * 0.4));
      }
    }
  }

  _killUnit(u, crushed = false) {
    if (u.dead) return;
    u.dead = true;
    u.hp = 0;
    const team = this.state.teams[u.team];
    team.stats.unitsLost++;
    const enemy = this.state.teams[1 - u.team];
    if (enemy) {
      enemy.stats.unitsKilled++;
      this.grantCommandXp(enemy.id, Math.max(35, Math.round((u.spec?.cost || 500) * 0.08)));
    }

    if (u.spec.air) {
      this._releaseAirfieldPad(u);
    }

    // Eject APC passengers at 50% HP on APC destruction
    if (u.passengers && u.passengers.length > 0) {
      for (let i = 0; i < u.passengers.length; i++) {
        const p = u.passengers[i];
        const spot = this.state.map.findFreeSpot(u.x, u.z, 1.2);
        const ejected = this._spawnUnitDirect(u.team, p.type, spot.x, spot.z, u.yaw);
        if (ejected) {
          ejected.hp = Math.max(25, Math.round(p.hp * 0.55));
          ejected.vet = p.vet || 0;
        }
      }
      u.passengers = [];
    }

    // Spawn capturable Walker Husk on Juggernaut / Avatar death!
    if (u.spec.leavesHusk && !crushed) {
      const husk = createHuskEntity(this.allocId(), u);
      this.state.husks.push(husk);
      this.bus.emit('husk:created', { husk });
    }

    this.bus.emit('unit:killed', { unit: u, crushed });
    if (!u.spec.squadSize) {
      this.bus.emit('scar:decal', { kind: 'scorch', x: u.x, z: u.z, radius: u.radius * 1.4, yaw: u.yaw });
    }
  }

  _consumeUnit(u) {
    u.dead = true;
    u.hp = 0;
    if (u.spec.air) this._releaseAirfieldPad(u);
  }

  _destroyBuilding(b, sold = false) {
    if (b.dead) return;
    b.dead = true;
    b.hp = 0;
    this.state.map.markFootprint(b.x, b.z, b.radius * 0.92, false);

    // Clear bound aircraft pads if airfield destroyed
    if (b.pads) {
      for (const pad of b.pads) {
        if (pad.unitId) {
          const airUnit = this._findUnit(pad.unitId);
          if (airUnit) {
            airUnit.homeAirfieldId = null;
            airUnit.homePadIdx = -1;
            airUnit.landed = false;
          }
        }
      }
    }

    if (!sold) {
      const enemy = this.state.teams[1 - b.team];
      if (enemy) {
        enemy.stats.buildingsDestroyed++;
        this.grantCommandXp(enemy.id, Math.max(90, Math.round((b.spec?.cost || 1000) * 0.10)));
      }
      this.bus.emit('scar:decal', { kind: 'crater', x: b.x, z: b.z, radius: b.radius * 1.2, yaw: b.yaw });
    }
    this.bus.emit('building:destroyed', { building: b, sold });
  }

  _healSquad(u, amount) {
    u.hp = Math.min(u.maxHp, u.hp + amount);
    if (!u.members || u.members.length <= 1) return;
    const desiredAlive = Math.min(u.members.length, Math.max(1, Math.ceil((u.hp / u.maxHp) * u.members.length)));
    if (desiredAlive > u.aliveMembers) {
      for (let i = 0; i < u.members.length && u.aliveMembers < desiredAlive; i++) {
        if (!u.members[i].alive) {
          u.members[i].alive = true;
          u.members[i].hp = u.members[i].maxHp;
          u.aliveMembers++;
        }
      }
    }
  }

  _awardXp(u, amount) {
    if (!u || u.dead) return;
    u.xp += amount;
    let newVet = u.vet;
    while (newVet < 3 && u.xp >= VET_XP[newVet + 1]) {
      newVet++;
    }
    if (newVet > u.vet) {
      u.vet = newVet;
      this._applyTeamUpgradesToUnit(u, this.state.teams[u.team]);
      u.hp = u.maxHp; // Full heal on promotion!
      if (u.members) {
        for (const m of u.members) {
          m.alive = true;
          m.hp = m.maxHp;
        }
        u.aliveMembers = u.members.length;
      }
      this.bus.emit('unit:promoted', { unit: u, vet: u.vet });
      const labels = ['', 'VETERAN ★', 'ELITE ★★', 'HEROIC ★★★'];
      this.bus.emit('popup:text', {
        x: u.x,
        y: u.y + 3.2,
        z: u.z,
        text: labels[u.vet],
        color: '#ffe044',
      });
    }
  }

  // --------------------------------------------------------------------------
  // SUPPORT POWERS, SUPERWEAPONS & ACTIVE STRIKES
  // --------------------------------------------------------------------------
  _updateStrikes(dt) {
    const s = this.state;
    for (let i = s.strikes.length - 1; i >= 0; i--) {
      const st = s.strikes[i];
      st.timer -= dt;
      st.progress = clamp(1 - st.timer / Math.max(0.01, st.duration), 0, 1);

      // Lingering Nuke radiation fallout
      if (st.kind === 'fallout') {
        if (s.tick % 5 === 0) {
          this._applyAreaDamage(st.x, st.z, st.radius || 18, 45, 'flame', -1, null);
        }
        if (st.timer <= 0) s.strikes.splice(i, 1);
        continue;
      }

      if (st.timer > 0) continue;

      if (st.kind === 'blue_chain') {
        const field = s.tiberiumFields.find((f) => f.id === st.fieldId);
        if (field && st.crystalRef && st.crystalRef.amount > 0) {
          this._detonateBlueCrystal(field, st.crystalRef);
        }
        s.strikes.splice(i, 1);
        continue;
      }

      if (st.kind === 'ion') {
        this.bus.emit('superweapon:impact', { strike: st });
        this.bus.emit('scar:decal', { kind: 'crater', x: st.x, z: st.z, radius: 16, yaw: 0 });
        this._applyAreaDamage(st.x, st.z, 23, 4400, 'epic', -1, null);
        s.strikes.splice(i, 1);
        continue;
      }

      if (st.kind === 'nuke') {
        this.bus.emit('superweapon:impact', { strike: st });
        this.bus.emit('scar:decal', { kind: 'crater', x: st.x, z: st.z, radius: 19, yaw: 0 });
        this._applyAreaDamage(st.x, st.z, 26, 4800, 'epic', -1, null);
        // Spawn lingering Tiberium fallout cloud for 10s
        s.strikes.push({
          id: this.allocId(),
          kind: 'fallout',
          team: st.team,
          x: st.x,
          z: st.z,
          radius: 19,
          timer: 10,
          duration: 10,
          progress: 0,
        });
        s.strikes.splice(i, 1);
        continue;
      }

      if (st.kind === 'orca_strike') {
        // 6 staggered missile salvos across target radius
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + Math.random() * 0.5;
          const r = Math.random() * 8.5;
          const hx = st.x + Math.cos(ang) * r;
          const hz = st.z + Math.sin(ang) * r;
          const hy = s.map.heightAt(hx, hz);
          this._applyAreaDamage(hx, hz, 5.2, 340, 'rocket', st.team, null);
          this.bus.emit('projectile:impact', { x: hx, y: hy, z: hz, wpn: 'rocket', splash: 5.2, blueTib: false });
          this.bus.emit('scar:decal', { kind: 'crater', x: hx, z: hz, radius: 3.2, yaw: ang });
        }
        s.strikes.splice(i, 1);
        continue;
      }

      if (st.kind === 'drop_pods') {
        this.bus.emit('projectile:impact', {
          x: st.x,
          y: s.map.heightAt(st.x, st.z),
          z: st.z,
          wpn: 'bomb',
          splash: 7.0,
          blueTib: false,
        });
        this._applyAreaDamage(st.x, st.z, 7.0, 260, 'cannon', st.team, null);
        // Spawn 3 Veteran Zone Trooper squads!
        for (let k = 0; k < 3; k++) {
          const ang = (k / 3) * Math.PI * 2;
          const spot = s.map.findFreeSpot(st.x + Math.cos(ang) * 3.8, st.z + Math.sin(ang) * 3.8, 1.2, s.units);
          const zt = this._spawnUnitDirect(st.team, 'gdi_zone', spot.x, spot.z, ang);
          if (zt) {
            zt.vet = 1;
            zt.xp = VET_XP[1];
            this._applyTeamUpgradesToUnit(zt, s.teams[st.team]);
            zt.hp = zt.maxHp;
          }
        }
        s.strikes.splice(i, 1);
        continue;
      }

      if (st.kind === 'catalyst') {
        const rad = 20;
        this.bus.emit('tib:exploded', { x: st.x, y: s.map.heightAt(st.x, st.z), z: st.z, radius: rad });
        this.bus.emit('scar:decal', { kind: 'crater', x: st.x, z: st.z, radius: 10, yaw: 0 });
        // Massive chain detonation against Tiberium, Refineries, Silos & Harvesters!
        for (let fIdx = 0; fIdx < s.tiberiumFields.length; fIdx++) {
          const f = s.tiberiumFields[fIdx];
          if (dist(st.x, st.z, f.x, f.z) <= rad + 8) {
            for (const c of f.crystals) {
              if (c.amount > 0) {
                c.amount = Math.round(c.amount * 0.25);
                this._applyAreaDamage(c.x, c.z, 6.5, 450, 'bomb', st.team, null);
              }
            }
          }
        }
        for (let k = 0; k < s.buildings.length; k++) {
          const b = s.buildings[k];
          if (b.dead || b.team === st.team) continue;
          if ((b.type === 'refinery' || b.type === 'silo') && dist(st.x, st.z, b.x, b.z) <= rad + 4) {
            this._damageBuilding(b, 2600, 'bomb', null);
          }
        }
        for (let k = 0; k < s.units.length; k++) {
          const u = s.units[k];
          if (u.dead || u.team === st.team) continue;
          if (u.spec.harvester && dist(st.x, st.z, u.x, u.z) <= rad + 4) {
            this._damageUnit(u, 2200, 'bomb', null, st.x, st.z, true);
          }
        }
        this._applyAreaDamage(st.x, st.z, rad * 0.75, 420, 'bomb', st.team, null);
        s.strikes.splice(i, 1);
        continue;
      }

      if (st.kind === 'vapor_bomb') {
        const y = s.map.heightAt(st.x, st.z);
        this.bus.emit('superweapon:impact', { strike: st });
        this.bus.emit('projectile:impact', { x: st.x, y, z: st.z, wpn: 'bomb', splash: 15, blueTib: false });
        this.bus.emit('scar:decal', { kind: 'crater', x: st.x, z: st.z, radius: 12, yaw: 0 });
        this._applyAreaDamage(st.x, st.z, 15, 2400, 'bomb', -1, null);
        s.strikes.splice(i, 1);
        continue;
      }
    }
  }

  _updateScans(dt) {
    const s = this.state;
    for (let i = s.scans.length - 1; i >= 0; i--) {
      s.scans[i].timer -= dt;
      if (s.scans[i].timer <= 0) s.scans.splice(i, 1);
    }
  }

  // --------------------------------------------------------------------------
  // FOG OF WAR & STEALTH DETECTION
  // --------------------------------------------------------------------------
  _updateFogAndStealth() {
    const s = this.state;
    const fog = s.fog;
    const playerTeam = s.playerTeam;

    if (!s.fogEnabled) {
      fog.fill(2);
    } else {
      // Downgrade live vision (2) -> explored fog (1)
      for (let i = 0; i < fog.length; i++) {
        if (fog[i] === 2) fog[i] = 1;
      }

      const cellSize = s.map.cellSize || 1;
      const stampVision = (wx, wz, radius) => {
        const cgx = clamp(Math.floor((wx + MAP_HALF) / cellSize), 0, GRID_RES - 1);
        const cgz = clamp(Math.floor((wz + MAP_HALF) / cellSize), 0, GRID_RES - 1);
        const r = Math.ceil(radius);
        const r2 = radius * radius;
        const minZ = Math.max(0, cgz - r);
        const maxZ = Math.min(GRID_RES - 1, cgz + r);
        for (let gz = minZ; gz <= maxZ; gz++) {
          const dz = gz - cgz;
          const rem = r2 - dz * dz;
          if (rem < 0) continue;
          const halfX = Math.floor(Math.sqrt(rem));
          const x0 = Math.max(0, cgx - halfX);
          const x1 = Math.min(GRID_RES - 1, cgx + halfX);
          const row = gz * GRID_RES;
          fog.fill(2, row + x0, row + x1 + 1);
        }
      };

      for (let i = 0; i < s.buildings.length; i++) {
        const b = s.buildings[i];
        if (!b.dead && b.team === playerTeam) stampVision(b.x, b.z, Math.max(26, (b.spec.range || 0) + 6));
      }
      for (let i = 0; i < s.units.length; i++) {
        const u = s.units[i];
        if (!u.dead && u.team === playerTeam) stampVision(u.x, u.z, Math.max(20, (u.spec.range || 0) + 7));
      }
      for (let i = 0; i < s.garrisons.length; i++) {
        const g = s.garrisons[i];
        if (!g.dead && g.owner === playerTeam) stampVision(g.x, g.z, 26);
      }
      for (let i = 0; i < s.spikes.length; i++) {
        const sp = s.spikes[i];
        if (sp.owner === playerTeam) stampVision(sp.x, sp.z, 16);
      }
      for (let i = 0; i < s.foxholes.length; i++) {
        const fh = s.foxholes[i];
        if (!fh.dead && fh.team === playerTeam) stampVision(fh.x, fh.z, 22);
      }
      for (let i = 0; i < s.scans.length; i++) {
        const sc = s.scans[i];
        if (sc.team === playerTeam) stampVision(sc.x, sc.z, sc.radius);
      }
    }

    // Stealth detection across both teams
    for (let i = 0; i < s.units.length; i++) {
      const u = s.units[i];
      if (u.dead || !u.cloaked) continue;
      let detected = false;

      // Active Radar Scans
      for (let k = 0; k < s.scans.length && !detected; k++) {
        const sc = s.scans[k];
        if (sc.team !== u.team && dist2(u.x, u.z, sc.x, sc.z) <= sc.radius * sc.radius) {
          detected = true;
        }
      }
      // Detector buildings
      for (let k = 0; k < s.buildings.length && !detected; k++) {
        const b = s.buildings[k];
        if (b.dead || b.team === u.team || b.poweredDown || b.constructProg < 0.99 || !b.detect) continue;
        if (dist2(u.x, u.z, b.x, b.z) <= b.detect * b.detect) detected = true;
      }
      // Detector units (Pitbull, Attack Bike, Venom, Commandeered Avatar) or point-blank bump (< 5u)
      for (let k = 0; k < s.units.length && !detected; k++) {
        const dUnit = s.units[k];
        if (dUnit.dead || dUnit.team === u.team) continue;
        const detR = Math.max(dUnit.spec.detect || 0, dUnit.avatarMods.detect ? 24 : 0, 5.0);
        if (dist2(u.x, u.z, dUnit.x, dUnit.z) <= detR * detR) detected = true;
      }

      if (detected) {
        u.revealTimer = Math.max(u.revealTimer, 0.5);
        u.cloaked = false;
      }
    }
  }

  // --------------------------------------------------------------------------
  // CLEANUP & WIN/LOSS CHECK
  // --------------------------------------------------------------------------
  _cleanupAndCheckVictory() {
    const s = this.state;

    // Remove dead entities
    if (s.units.some((u) => u.dead)) {
      s.units = s.units.filter((u) => !u.dead);
    }
    if (s.buildings.some((b) => b.dead)) {
      s.buildings = s.buildings.filter((b) => !b.dead);
    }
    if (s.husks.some((h) => h.dead)) {
      s.husks = s.husks.filter((h) => !h.dead);
    }
    if (s.foxholes.some((fh) => fh.dead)) {
      s.foxholes = s.foxholes.filter((fh) => !fh.dead);
    }

    // Keep selection clean
    if (s.selection.length > 0) {
      const aliveIds = new Set();
      for (const u of s.units) aliveIds.add(u.id);
      for (const b of s.buildings) aliveIds.add(b.id);
      const nextSel = s.selection.filter((id) => aliveIds.has(id));
      if (nextSel.length !== s.selection.length) {
        s.selection = nextSel;
        this.bus.emit('ui:selectionChanged', { ids: s.selection });
      }
    }

    if (s.time < 2.0) return;

    // Check elimination: 0 buildings AND 0 MCVs
    for (let i = 0; i < s.teams.length; i++) {
      const team = s.teams[i];
      if (team.eliminated) continue;
      const hasBldg = s.buildings.some((b) => b.team === team.id && !b.dead);
      const hasMcv = s.units.some((u) => u.team === team.id && !u.dead && u.spec.deployTo === 'cyard');
      if (!hasBldg && !hasMcv) {
        team.eliminated = true;
      }
    }

    const aliveTeams = s.teams.filter((tm) => !tm.eliminated);
    if (aliveTeams.length <= 1) {
      const winnerTeam = aliveTeams.length === 1 ? aliveTeams[0].id : s.playerTeam;
      s.winnerTeam = winnerTeam;
      s.phase = winnerTeam === s.playerTeam ? 'victory' : 'defeat';
      this.bus.emit('match:end', {
        winnerTeam,
        reason: winnerTeam === s.playerTeam ? 'enemy_eliminated' : 'base_destroyed',
      });
    }
  }

  // --------------------------------------------------------------------------
  // TARGET ACQUISITION & LOOKUP HELPERS
  // --------------------------------------------------------------------------
  _findUnit(id) {
    if (id == null) return null;
    for (let i = 0; i < this.state.units.length; i++) {
      if (this.state.units[i].id === id) return this.state.units[i];
    }
    return null;
  }

  _findBuilding(id) {
    if (id == null) return null;
    for (let i = 0; i < this.state.buildings.length; i++) {
      if (this.state.buildings[i].id === id) return this.state.buildings[i];
    }
    return null;
  }

  _resolveTarget(id, kind) {
    const s = this.state;
    if (kind === 'unit' || !kind) {
      const u = this._findUnit(id);
      if (u) return u;
    }
    if (kind === 'building' || !kind) {
      const b = this._findBuilding(id);
      if (b) return b;
    }
    if (kind === 'husk' || !kind) {
      const h = s.husks.find((x) => x.id === id);
      if (h) return h;
    }
    if (kind === 'bridge' || !kind) {
      const br = s.bridges.find((x) => x.id === id);
      if (br) return br;
    }
    if (kind === 'garrison' || !kind) {
      const g = s.garrisons.find((x) => x.id === id);
      if (g) return g;
    }
    if (kind === 'spike' || !kind) {
      const sp = s.spikes.find((x) => x.id === id);
      if (sp) return sp;
    }
    if (kind === 'foxhole') {
      const fh = s.foxholes.find((x) => x.id === id);
      if (fh) return fh;
    }
    return null;
  }

  _findBestTargetForPos(teamId, x, z, range, vsAir, airOnly, raged) {
    const s = this.state;
    let best = null;
    let bestScore = Infinity;

    // 1) Units (highest priority)
    const units = s.units;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.dead) continue;
      if (!raged && u.team === teamId) continue;
      if (u.cloaked && u.team !== teamId) continue;
      if (airOnly && !u.spec.air) continue;
      if (!vsAir && u.spec.air) continue;
      const maxR = range + u.radius * 0.5;
      const dx = u.x - x;
      if (dx > maxR || dx < -maxR) continue;
      const dz = u.z - z;
      if (dz > maxR || dz < -maxR) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 <= maxR * maxR) {
        const d = Math.sqrt(d2);
        const prio = u.spec.harvester ? 1.15 : 1.0;
        const score = d * prio;
        if (score < bestScore) {
          bestScore = score;
          best = u;
        }
      }
    }
    if (best || airOnly) return best;

    // 2) Enemy-occupied Garrisons & Foxholes
    const garrisons = s.garrisons;
    for (let i = 0; i < garrisons.length; i++) {
      const g = garrisons[i];
      if (g.dead || g.owner < 0 || g.owner === teamId || g.squads.length === 0) continue;
      const maxR = range + g.radius * 0.5;
      const dx = g.x - x;
      const dz = g.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= maxR * maxR) {
        const score = Math.sqrt(d2) + 2;
        if (score < bestScore) {
          bestScore = score;
          best = g;
        }
      }
    }
    const foxholes = s.foxholes;
    for (let i = 0; i < foxholes.length; i++) {
      const fh = foxholes[i];
      if (fh.dead || fh.team === teamId) continue;
      const maxR = range + fh.radius;
      const dx = fh.x - x;
      const dz = fh.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= maxR * maxR) {
        const score = Math.sqrt(d2) + 2;
        if (score < bestScore) {
          bestScore = score;
          best = fh;
        }
      }
    }

    // 3) Enemy Buildings
    const buildings = s.buildings;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b.dead || b.team === teamId) continue;
      const maxR = range + b.radius * 0.65;
      const dx = b.x - x;
      if (dx > maxR || dx < -maxR) continue;
      const dz = b.z - z;
      if (dz > maxR || dz < -maxR) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 <= maxR * maxR) {
        const score = Math.sqrt(d2) + (b.spec.wpn ? 1.5 : 5.5);
        if (score < bestScore) {
          bestScore = score;
          best = b;
        }
      }
    }
    return best;
  }

  _isSpottedBySniper(teamId, target) {
    if (!target || target.spec?.air) return false;
    for (let i = 0; i < this.state.units.length; i++) {
      const u = this.state.units[i];
      if (u.dead || u.team !== teamId || !u.spec.spotter) continue;
      if (dist2(u.x, u.z, target.x, target.z) <= 34 * 34) return true;
    }
    return false;
  }

  _findSniperSpottedTarget(teamId) {
    const s = this.state;
    for (let i = 0; i < s.units.length; i++) {
      const sn = s.units[i];
      if (sn.dead || sn.team !== teamId || !sn.spec.spotter) continue;
      const tgt = this._findBestTargetForPos(teamId, sn.x, sn.z, 34, false, false, false);
      if (tgt) return tgt;
    }
    return null;
  }

  _computeUnitPath(u, x, z, opts = {}) {
    const s = this.state;
    const cx = clamp(x, -MAP_HALF + 3, MAP_HALF - 3);
    const cz = clamp(z, -MAP_HALF + 3, MAP_HALF - 3);
    const maxNodes = opts.maxNodes ?? 1800;

    // Fast O(distance) straight-line check: zero A* heap & zero tick-budget cost!
    if (s.map.hasLineOfSight(u.x, u.z, cx, cz)) {
      u.path = [{ x: cx, z: cz }];
      u._needsPath = false;
      return true;
    }

    // Full A* needed: enforce per-tick A* budget & per-unit 0.55s repath cooldown
    if (this._astarBudget <= 0 || (!opts.ignoreCooldown && (u._repathCd || 0) > 0)) {
      u._needsPath = true;
      u._pendingPathX = cx;
      u._pendingPathZ = cz;
      u._pendingMaxNodes = maxNodes;
      u._pendingKeepPath = !!opts.keepExistingPath;
      if (!opts.keepExistingPath) {
        u.path = [];
      }
      return false;
    }

    this._astarBudget--;
    u._repathCd = 0.55;
    u._needsPath = false;
    u.path = s.map.findPath(u.x, u.z, cx, cz, maxNodes);
    return true;
  }

  _issueUnitMove(u, x, z, opts = {}) {
    const cx = clamp(x, -MAP_HALF + 3, MAP_HALF - 3);
    const cz = clamp(z, -MAP_HALF + 3, MAP_HALF - 3);
    u.moveX = cx;
    u.moveZ = cz;
    u.forceFirePos = null;
    u._stuckNearGoalT = 0;
    u._nearGoalRefX = u.x;
    u._nearGoalRefZ = u.z;
    if (!opts.keepOrder) {
      u.order = opts.attackMove ? 'attackMove' : 'move';
      u.targetId = null;
      u.targetKind = null;
      u.reverse = !!opts.reverse;
      u.desiredYaw = opts.desiredYaw ?? null;
      u._repathCd = 0;
    }
    if (u.spec.air) {
      u.landed = false;
      u._needsPath = false;
      u.path = [{ x: cx, z: cz }];
    } else {
      this._computeUnitPath(u, cx, cz, {
        maxNodes: 1800,
        keepExistingPath: !!opts.keepOrder && u.path && u.path.length > 0,
        ignoreCooldown: !opts.keepOrder,
      });
    }
  }

  _ejectGarrisonSquads(g, hpScale = 1.0) {
    const ejected = [];
    for (let i = 0; i < g.squads.length; i++) {
      const sq = g.squads[i];
      const spot = this.state.map.findFreeSpot(
        g.x + Math.cos(i * 2.1) * (g.radius + 1.8),
        g.z + Math.sin(i * 2.1) * (g.radius + 1.8),
        1.2,
        this.state.units
      );
      const u = this._spawnUnitDirect(g.owner, sq.type, spot.x, spot.z, i * 2.1);
      if (u) {
        u.hp = Math.max(20, Math.round(sq.hp * hpScale));
        u.vet = sq.vet || 0;
        u.xp = sq.xp || 0;
        ejected.push(u);
      }
    }
    g.squads = [];
    g.owner = -1;
    this.bus.emit('garrison:changed', { garrison: g });
    return ejected;
  }

  _emitEva(teamId, key, opts = {}) {
    const s = this.state;
    if (teamId !== s.playerTeam) return;
    const cd = opts.cooldown ?? 4;
    const last = this._evaCooldowns.get(key) ?? -999;
    if (s.time - last < cd) return;
    this._evaCooldowns.set(key, s.time);

    const payload = {
      team: teamId,
      key,
      text: opts.text || key,
      color: opts.color || '#f2b830',
      sound: opts.sound || 'eva_alert',
      voice: opts.voice || null,
      x: opts.x ?? null,
      z: opts.z ?? null,
    };
    s.alerts.unshift({ id: this.allocId(), time: s.time, ...payload });
    if (s.alerts.length > 8) s.alerts.length = 8;
    this.bus.emit('eva:alert', payload);
  }

  // --------------------------------------------------------------------------
  // PLAYER & AI QUERY / VALIDATION API
  // --------------------------------------------------------------------------
  _hasRequirements(teamId, reqs) {
    if (!reqs || reqs.length === 0) return true;
    for (let r = 0; r < reqs.length; r++) {
      const reqType = reqs[r];
      let found = false;
      for (let i = 0; i < this.state.buildings.length; i++) {
        const b = this.state.buildings[i];
        if (!b.dead && b.team === teamId && b.type === reqType && (b.constructProg >= 0.99 || b.type === 'cyard')) {
          found = true;
          break;
        }
      }
      if (!found) return false;
    }
    return true;
  }

  getProducersForTab(teamId, tab) {
    const list = [];
    for (let i = 0; i < this.state.buildings.length; i++) {
      const b = this.state.buildings[i];
      if (b.dead || b.team !== teamId) continue;
      if (b.constructProg < 0.99 && b.type !== 'cyard') continue;
      if (b.spec.queueGrants && b.spec.queueGrants.includes(tab)) {
        list.push(b);
      } else if (b.spec.produces === tab) {
        list.push(b);
      }
    }
    return list;
  }

  _getBuildQueueSlots(prod, tab) {
    if (!prod || !prod.queues) return [];
    const q = prod.queues[tab];
    if (Array.isArray(q)) return q;
    if (q && typeof q === 'object') {
      prod.queues[tab] = [q];
      return prod.queues[tab];
    }
    prod.queues[tab] = [];
    return prod.queues[tab];
  }

  getMaxParallelBuildSlots(prod, tab) {
    if (!prod) return 0;
    if (tab === QUEUE_TAB.STRUCTURES) {
      return prod.type === 'cyard' ? 3 : 2;
    }
    if (tab === QUEUE_TAB.DEFENSES) {
      return 2;
    }
    return 12;
  }

  canBuildStructure(teamId, type) {
    const team = this.state.teams[teamId];
    const spec = getBuildingSpec(type, team.faction);
    if (!spec || !spec.tab) return { ok: false, reason: 'invalid' };
    if (!this._hasRequirements(teamId, spec.req)) return { ok: false, reason: 'missing_req' };

    const producers = this.getProducersForTab(teamId, spec.tab);
    if (producers.length === 0) return { ok: false, reason: 'no_producer' };

    if (spec.limit) {
      let count = 0;
      for (const b of this.state.buildings) {
        if (!b.dead && b.team === teamId && b.type === type) count++;
        if (!b.dead && b.team === teamId && b.queues?.[spec.tab]) {
          const slots = this._getBuildQueueSlots(b, spec.tab);
          for (const slot of slots) {
            if (slot.type === type) count++;
          }
        }
      }
      if (count >= spec.limit) return { ok: false, reason: 'limit_reached' };
    }
    return { ok: true, reason: 'ok' };
  }

  canTrainUnit(teamId, type) {
    const team = this.state.teams[teamId];
    const spec = UNITS[type];
    if (!spec || spec.faction !== team.faction) return { ok: false, reason: 'invalid' };
    if (!this._hasRequirements(teamId, spec.req)) return { ok: false, reason: 'missing_req' };

    const producers = this.getProducersForTab(teamId, spec.tab);
    if (producers.length === 0) return { ok: false, reason: 'no_producer' };

    if (spec.limit) {
      let count = 0;
      for (const u of this.state.units) {
        if (!u.dead && u.team === teamId && u.type === type) count++;
      }
      for (const b of producers) {
        const q = b.queues[spec.tab] || [];
        for (const it of q) if (it.type === type) count++;
      }
      if (count >= spec.limit) return { ok: false, reason: 'limit_reached' };
    }
    return { ok: true, reason: 'ok' };
  }

  canResearchUpgrade(teamId, upgradeId) {
    const team = this.state.teams[teamId];
    const upg = UPGRADES[upgradeId];
    if (!upg || upg.faction !== team.faction) return { ok: false, reason: 'invalid' };
    if (team.upgrades[upgradeId]) return { ok: false, reason: 'owned' };
    if (team.researchQueue) return { ok: false, reason: 'busy' };
    if (!this._hasRequirements(teamId, upg.req)) return { ok: false, reason: 'missing_req' };
    return { ok: true, reason: 'ok' };
  }

  canUsePower(teamId, powerId) {
    const team = this.state.teams[teamId];
    const p = POWERS[powerId];
    if (!p || p.faction !== team.faction) return { ok: false, reason: 'invalid' };
    if (!this._hasRequirements(teamId, p.req)) return { ok: false, reason: 'missing_req' };
    if ((team.powerCooldowns[powerId] || 0) > 0) return { ok: false, reason: 'cooldown' };
    if (team.credits < p.cost) return { ok: false, reason: 'low_funds' };
    return { ok: true, reason: 'ok' };
  }

  isEntityVisibleToPlayer(entity) {
    const s = this.state;
    if (!entity || entity.dead) return false;
    if (entity.team === s.playerTeam) return true;
    if (entity.kind === 'unit' && entity.cloaked) return false;
    if (!s.fogEnabled) return true;
    const { gx, gz } = s.map.worldToCell(entity.x, entity.z);
    const cellVis = s.fog[gz * GRID_RES + gx];
    if (entity.kind === 'building') return cellVis >= 1;
    return cellVis === 2;
  }

  // --------------------------------------------------------------------------
  // PLAYER COMMAND METHODS (Production, Economy, Tactics, Abilities, Powers)
  // --------------------------------------------------------------------------
  queueBuilding(teamId, type, producerId = null) {
    const check = this.canBuildStructure(teamId, type);
    if (!check.ok) return false;
    const team = this.state.teams[teamId];
    const spec = getBuildingSpec(type, team.faction);
    const producers = this.getProducersForTab(teamId, spec.tab).filter((p) => !p.poweredDown);
    if (producers.length === 0) return false;

    const hasRoom = (p) => this._getBuildQueueSlots(p, spec.tab).length < this.getMaxParallelBuildSlots(p, spec.tab);
    let prod = null;

    if (producerId != null) {
      const explicit = producers.find((p) => p.id === producerId);
      if (explicit && hasRoom(explicit)) {
        prod = explicit;
      }
    }

    if (!prod) {
      // Load-balance across all producers with free parallel build bays (ConYard + Cranes)
      const candidates = producers.filter(hasRoom);
      if (candidates.length > 0) {
        candidates.sort((a, b) => {
          const la = this._getBuildQueueSlots(a, spec.tab).length;
          const lb = this._getBuildQueueSlots(b, spec.tab).length;
          if (la !== lb) return la - lb;
          const activeId = team.activeQueueProducer[spec.tab];
          if (a.id === activeId) return -1;
          if (b.id === activeId) return 1;
          return 0;
        });
        prod = candidates[0];
      }
    }
    if (!prod) return false;

    const slots = this._getBuildQueueSlots(prod, spec.tab);
    slots.push({
      type,
      cost: spec.cost,
      paid: 0,
      time: spec.time,
      progress: 0,
      ready: false,
    });
    return true;
  }

  cancelBuildingQueue(teamId, tab, producerId = null, type = null) {
    const team = this.state.teams[teamId];
    const producers = this.getProducersForTab(teamId, tab);
    const ordered = [];
    const targetId = producerId ?? team.activeQueueProducer[tab];
    const primary = producers.find((p) => p.id === targetId);
    if (primary) ordered.push(primary);
    for (const p of producers) {
      if (p !== primary) ordered.push(p);
    }

    let prod = null;
    let slotIdx = -1;
    for (const p of ordered) {
      const slots = this._getBuildQueueSlots(p, tab);
      if (slots.length === 0) continue;
      if (type) {
        // Cancel the most recently queued matching building (prefer in-progress over ready)
        let idx = -1;
        for (let i = slots.length - 1; i >= 0; i--) {
          if (slots[i].type === type && !slots[i].ready) {
            idx = i;
            break;
          }
        }
        if (idx < 0) {
          for (let i = slots.length - 1; i >= 0; i--) {
            if (slots[i].type === type) {
              idx = i;
              break;
            }
          }
        }
        if (idx >= 0) {
          prod = p;
          slotIdx = idx;
          break;
        }
      } else {
        prod = p;
        slotIdx = slots.length - 1;
        break;
      }
    }

    if (!prod || slotIdx < 0) return false;
    const slots = this._getBuildQueueSlots(prod, tab);
    const [slot] = slots.splice(slotIdx, 1);
    if (!slot) return false;
    team.credits += slot.paid || 0;

    if (
      teamId === this.state.playerTeam &&
      this.state.placingBuilding &&
      this.state.placingBuilding.producerId === prod.id &&
      this.state.placingBuilding.type === slot.type
    ) {
      const stillReady = slots.some((sl) => sl.type === slot.type && sl.ready);
      if (!stillReady) {
        this.state.placingBuilding = null;
      }
    }
    return true;
  }

  placeReadyBuilding(teamId, type, x, z, producerId = null) {
    const s = this.state;
    const team = s.teams[teamId];
    const spec = getBuildingSpec(type, team.faction);
    if (!spec) return false;

    const producers = this.getProducersForTab(teamId, spec.tab);
    const findReadyIdx = (p) =>
      this._getBuildQueueSlots(p, spec.tab).findIndex((sl) => sl.type === type && sl.ready);

    let prod = null;
    let slotIdx = -1;
    if (producerId != null) {
      const explicit = producers.find((p) => p.id === producerId);
      if (explicit) {
        const idx = findReadyIdx(explicit);
        if (idx >= 0) {
          prod = explicit;
          slotIdx = idx;
        }
      }
    }
    if (!prod) {
      for (const p of producers) {
        const idx = findReadyIdx(p);
        if (idx >= 0) {
          prod = p;
          slotIdx = idx;
          break;
        }
      }
    }
    if (!prod || slotIdx < 0) return false;

    const valid = s.map.canPlaceBuilding(s, teamId, type, x, z);
    if (!valid.valid) return false;

    const yaw = teamId === 0 ? -Math.PI * 0.75 : Math.PI * 0.25;
    this._spawnBuildingDirect(teamId, type, x, z, yaw, false);
    this._getBuildQueueSlots(prod, spec.tab).splice(slotIdx, 1);
    if (teamId === s.playerTeam) {
      s.placingBuilding = null;
    }
    this._recalcTeamStats();
    return true;
  }

  queueUnit(teamId, type, producerId = null) {
    const check = this.canTrainUnit(teamId, type);
    if (!check.ok) return false;
    const team = this.state.teams[teamId];
    const spec = UNITS[type];
    const producers = this.getProducersForTab(teamId, spec.tab).filter((p) => !p.poweredDown);
    if (producers.length === 0) return false;

    let prod = null;
    if (producerId != null) {
      const explicit = producers.find((p) => p.id === producerId);
      if (explicit && (explicit.queues[spec.tab]?.length || 0) < 12) {
        prod = explicit;
      }
    }
    if (!prod) {
      // Smart parallel load-balancing across all active factories/barracks/airfields
      const eligible = producers.filter((p) => (p.queues[spec.tab]?.length || 0) < 12);
      if (eligible.length > 0) {
        const activeId = team.activeQueueProducer[spec.tab];
        eligible.sort((a, b) => {
          const la = a.queues[spec.tab]?.length || 0;
          const lb = b.queues[spec.tab]?.length || 0;
          if (la !== lb) return la - lb;
          if (a.id === activeId) return -1;
          if (b.id === activeId) return 1;
          return 0;
        });
        prod = eligible[0];
      }
    }
    if (!prod) return false;

    const q = prod.queues[spec.tab];
    if (q.length >= 12) return false;
    q.push({
      type,
      cost: spec.cost,
      paid: 0,
      time: spec.time,
      progress: 0,
    });
    return true;
  }

  cancelUnitQueue(teamId, tab, index = -1, producerId = null, type = null) {
    const team = this.state.teams[teamId];
    const producers = this.getProducersForTab(teamId, tab);
    const targetId = producerId ?? team.activeQueueProducer[tab];
    const ordered = [];
    const primary = producers.find((p) => p.id === targetId);
    if (primary) ordered.push(primary);
    for (const p of producers) {
      if (p !== primary) ordered.push(p);
    }

    let prod = null;
    let idx = -1;
    if (type) {
      // Cancel most recently queued matching unit across producers (prefer non-head queued items first)
      for (const p of ordered) {
        const q = p.queues[tab];
        if (!Array.isArray(q) || q.length === 0) continue;
        for (let i = q.length - 1; i >= 0; i--) {
          if (q[i].type === type) {
            prod = p;
            idx = i;
            break;
          }
        }
        if (prod) break;
      }
    } else {
      prod = ordered.find((p) => p.queues[tab]?.length > 0) || null;
      if (prod) {
        const q = prod.queues[tab];
        idx = index < 0 || index >= q.length ? q.length - 1 : index;
      }
    }
    if (!prod || idx < 0) return false;
    const q = prod.queues[tab];
    if (!q || q.length === 0) return false;
    const removed = q.splice(idx, 1)[0];
    if (removed && removed.paid > 0) {
      team.credits += removed.paid;
    }
    return true;
  }

  queueUpgrade(teamId, upgradeId) {
    const check = this.canResearchUpgrade(teamId, upgradeId);
    if (!check.ok) return false;
    const team = this.state.teams[teamId];
    const upg = UPGRADES[upgradeId];
    team.researchQueue = {
      id: upgradeId,
      cost: upg.cost,
      paid: 0,
      time: upg.time,
      progress: 0,
    };
    return true;
  }

  cancelUpgrade(teamId) {
    const team = this.state.teams[teamId];
    if (!team.researchQueue) return false;
    team.credits += team.researchQueue.paid;
    team.researchQueue = null;
    return true;
  }

  toggleRepair(buildingId) {
    const b = this._findBuilding(buildingId);
    if (!b || b.dead || b.hp >= b.maxHp) return false;
    b.repairing = !b.repairing;
    return b.repairing;
  }

  sellBuilding(buildingId) {
    const b = this._findBuilding(buildingId);
    if (!b || b.dead) return false;
    const team = this.state.teams[b.team];
    const refund = Math.round(b.spec.cost * ECON.SELL_REFUND * clamp(b.hp / b.maxHp, 0.2, 1.0));
    team.credits += refund;

    // Refund any active production queues on this building
    for (const k in b.queues) {
      const q = b.queues[k];
      if (Array.isArray(q)) {
        for (const it of q) team.credits += it.paid || 0;
      } else if (q && q.paid) {
        team.credits += q.paid;
      }
    }

    const bx = b.x;
    const by = b.y;
    const bz = b.z;
    const teamId = b.team;
    const faction = b.faction;
    this._destroyBuilding(b, true);

    // Classic C&C 3: selling a structure yields a free infantry squad!
    const spot = this.state.map.findFreeSpot(bx, bz, 1.2, this.state.units);
    this._spawnUnitDirect(teamId, faction === 'gdi' ? 'gdi_rifle' : 'nod_militant', spot.x, spot.z, 0);
    if (teamId === this.state.playerTeam) {
      this.bus.emit('popup:text', { x: bx, y: by + 4.5, z: bz, text: `+$${refund}`, color: '#ffe044' });
    }
    this._recalcTeamStats();
    return true;
  }

  togglePowerDown(buildingId) {
    const b = this._findBuilding(buildingId);
    if (!b || b.dead || b.type === 'cyard' || b.type === 'power') return false;
    b.poweredDown = !b.poweredDown;
    this._recalcTeamStats();
    return b.poweredDown;
  }

  packConYard(buildingId) {
    const b = this._findBuilding(buildingId);
    if (!b || b.dead || !b.spec.packable) return false;
    const team = this.state.teams[b.team];
    // Refund in-progress construction slots
    for (const k in b.queues) {
      const q = b.queues[k];
      if (Array.isArray(q)) {
        for (const it of q) team.credits += it.paid || 0;
      } else if (q && q.paid) {
        team.credits += q.paid;
      }
    }
    const hpRatio = b.hp / b.maxHp;
    const bx = b.x;
    const bz = b.z;
    const yaw = b.yaw;
    const mcvType = b.faction === 'gdi' ? 'gdi_mcv' : 'nod_mcv';
    this._destroyBuilding(b, true);
    const mcv = this._spawnUnitDirect(team.id, mcvType, bx, bz, yaw);
    if (mcv) mcv.hp = Math.max(300, Math.round(mcv.maxHp * hpRatio));
    this._recalcTeamStats();
    return true;
  }

  setRallyPoint(buildingId, x, z) {
    const b = this._findBuilding(buildingId);
    if (!b || b.dead || !b.spec.produces) return false;
    b.rallyX = clamp(x, -MAP_HALF + 3, MAP_HALF - 3);
    b.rallyZ = clamp(z, -MAP_HALF + 3, MAP_HALF - 3);
    this.bus.emit('ui:commandMarker', { x: b.rallyX, z: b.rallyZ, kind: 'rally' });
    return true;
  }

  commandMove(unitIds, x, z, opts = {}) {
    const s = this.state;
    const units = unitIds.map((id) => this._findUnit(id)).filter((u) => u && !u.dead);
    if (units.length === 0) return false;

    const clampedX = clamp(x, -MAP_HALF + 3, MAP_HALF - 3);
    const clampedZ = clamp(z, -MAP_HALF + 3, MAP_HALF - 3);

    if (units.length === 1) {
      const u = units[0];
      let tx = clampedX;
      let tz = clampedZ;
      if (!u.spec.air) {
        const { gx, gz } = s.map.worldToCell(tx, tz);
        if (!s.map.isWalkable(gx, gz)) {
          const spot = s.map.findFreeSpot(tx, tz, Math.max(1.0, u.radius + 0.25));
          tx = spot.x;
          tz = spot.z;
        }
      }
      this._issueUnitMove(u, tx, tz, {
        attackMove: !!opts.attackMove,
        reverse: !!opts.reverse && !u.spec.squadSize && !u.spec.air,
        desiredYaw: opts.desiredYaw ?? null,
      });
    } else {
      let avgX = 0;
      let avgZ = 0;
      let maxRadius = 1.0;
      for (let i = 0; i < units.length; i++) {
        avgX += units[i].x;
        avgZ += units[i].z;
        if (units[i].radius > maxRadius) maxRadius = units[i].radius;
      }
      avgX /= units.length;
      avgZ /= units.length;

      const dxToDest = clampedX - avgX;
      const dzToDest = clampedZ - avgZ;
      const facing =
        opts.desiredYaw ??
        (Math.hypot(dxToDest, dzToDest) > 0.5 ? Math.atan2(dxToDest, dzToDest) : units[0].yaw);
      const rx = Math.cos(facing);
      const rz = -Math.sin(facing);
      const fx = Math.sin(facing);
      const fz = Math.cos(facing);

      // Put heavy armor in front ranks, infantry/support behind, and keep lateral order to minimize crossings
      const rankWeight = (u) => {
        if (u.spec.air) return 3;
        if (u.spec.armor === ARMOR.HEAVY && !u.spec.minRange) return 0;
        if (!u.spec.squadSize && !u.spec.minRange) return 1;
        return 2;
      };
      const ordered = units.slice().sort((a, b) => {
        const ra = rankWeight(a);
        const rb = rankWeight(b);
        if (ra !== rb) return ra - rb;
        const la = (a.x - avgX) * rx + (a.z - avgZ) * rz;
        const lb = (b.x - avgX) * rx + (b.z - avgZ) * rz;
        return la - lb;
      });

      const spacing = Math.max(3.4, maxRadius * 3.15);
      const cols = Math.ceil(Math.sqrt(ordered.length * 1.55));
      const rows = Math.ceil(ordered.length / cols);
      const claimedSpots = [];

      for (let i = 0; i < ordered.length; i++) {
        const u = ordered[i];
        const row = Math.floor(i / cols);
        const colInRow = i % cols;
        const rowCols = Math.min(cols, ordered.length - row * cols);
        const colOffset = colInRow - (rowCols - 1) * 0.5;
        const rowOffset = row - (rows - 1) * 0.5;
        // Subtle tactical arc on wider battle lines while keeping >= spacing between slots
        const arcPull = rowCols >= 4 ? Math.abs(colOffset) * 0.14 * spacing : 0;

        const rawTx = clamp(
          clampedX + rx * colOffset * spacing - fx * (rowOffset * spacing + arcPull),
          -MAP_HALF + 3,
          MAP_HALF - 3
        );
        const rawTz = clamp(
          clampedZ + rz * colOffset * spacing - fz * (rowOffset * spacing + arcPull),
          -MAP_HALF + 3,
          MAP_HALF - 3
        );

        let tx = rawTx;
        let tz = rawTz;
        if (!u.spec.air) {
          const spot = s.map.findFreeSpot(rawTx, rawTz, Math.max(1.1, u.radius + 0.3), claimedSpots);
          tx = spot.x;
          tz = spot.z;
          claimedSpots.push({ x: tx, z: tz, radius: u.radius });
        }

        this._issueUnitMove(u, tx, tz, {
          attackMove: !!opts.attackMove,
          reverse: !!opts.reverse && !u.spec.squadSize && !u.spec.air,
          desiredYaw: opts.desiredYaw ?? null,
        });
      }
    }

    if (units[0].team === this.state.playerTeam) {
      this.bus.emit('ui:commandMarker', {
        x: clampedX,
        z: clampedZ,
        kind: opts.attackMove ? 'attack' : opts.reverse ? 'reverse' : 'move',
      });
    }
    return true;
  }

  commandAttack(unitIds, targetRef) {
    const units = unitIds.map((id) => this._findUnit(id)).filter((u) => u && !u.dead);
    if (units.length === 0 || !targetRef) return false;

    const target =
      targetRef.kind && targetRef.x !== undefined
        ? targetRef
        : this._resolveTarget(targetRef.id, targetRef.kind);
    if (!target || target.dead) return false;

    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      u.forceFirePos = null;
      u.reverse = false;
      u._repathCd = 0;
      u._stuckNearGoalT = 0;

      // Smart context-sensitive Engineer orders
      if (u.spec.engineer) {
        if (target.kind === 'husk') {
          u.order = 'capture';
          u.targetId = target.id;
          u.targetKind = 'husk';
          this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
          continue;
        }
        if (target.kind === 'spike' && target.owner !== u.team) {
          u.order = 'capture';
          u.targetId = target.id;
          u.targetKind = 'spike';
          this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
          continue;
        }
        if (target.kind === 'building') {
          u.order = target.team === u.team ? 'repair' : 'capture';
          u.targetId = target.id;
          u.targetKind = 'building';
          this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
          continue;
        }
        if (target.kind === 'bridge' && target.destroyed) {
          u.order = 'repair';
          u.targetId = target.id;
          u.targetKind = 'bridge';
          const dA = dist(u.x, u.z, target.hutA.x, target.hutA.z);
          const dB = dist(u.x, u.z, target.hutB.x, target.hutB.z);
          const hut = dA <= dB ? target.hutA : target.hutB;
          this._issueUnitMove(u, hut.x, hut.z, { keepOrder: true });
          continue;
        }
      }

      // Smart Garrison / APC Boarding for infantry
      if (u.spec.squadSize && !u.spec.engineer) {
        if (target.kind === 'garrison' && (target.owner === -1 || target.owner === u.team)) {
          u.order = 'garrison';
          u.targetId = target.id;
          u.targetKind = 'garrison';
          this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
          continue;
        }
        if (target.kind === 'unit' && target.team === u.team && target.spec.transportCap) {
          u.order = 'garrison';
          u.targetId = target.id;
          u.targetKind = 'unit';
          this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
          continue;
        }
      }

      // Smart Avatar Commandeer on friendly Flame / Stealth / Bike
      if (
        u.spec.canCommandeer &&
        target.kind === 'unit' &&
        target.team === u.team &&
        (target.type === 'nod_flame' || target.type === 'nod_stealth' || target.type === 'nod_bike')
      ) {
        u.order = 'commandeer';
        u.targetId = target.id;
        u.targetKind = 'unit';
        this._issueUnitMove(u, target.x, target.z, { keepOrder: true });
        continue;
      }

      // Standard attack order
      if (!u.spec.wpn && !u.spec.c4) continue;
      if (target.spec?.air && !u.spec.vsAir) continue;
      u.order = 'attack';
      u.targetId = target.id;
      u.targetKind = target.kind || 'unit';
      if (u.spec.air) u.landed = false;
      u.path = [];
      u._needsPath = false;
    }

    if (units[0].team === this.state.playerTeam) {
      this.bus.emit('ui:commandMarker', { x: target.x, z: target.z, kind: 'attack' });
    }
    return true;
  }

  commandForceFire(unitIds, x, z) {
    const units = unitIds.map((id) => this._findUnit(id)).filter((u) => u && !u.dead && u.spec.wpn);
    if (units.length === 0) return false;
    for (const u of units) {
      u.order = 'attack';
      u.targetId = null;
      u.targetKind = 'ground';
      u.forceFirePos = { x, z };
      u.path = [];
      u._needsPath = false;
      u._repathCd = 0;
      u._stuckNearGoalT = 0;
      if (u.spec.air) u.landed = false;
    }
    if (units[0].team === this.state.playerTeam) {
      this.bus.emit('ui:commandMarker', { x, z, kind: 'attack' });
    }
    return true;
  }

  commandStop(unitIds) {
    for (const id of unitIds) {
      const u = this._findUnit(id);
      if (!u || u.dead) continue;
      u.order = 'idle';
      u.targetId = null;
      u.targetKind = null;
      u.forceFirePos = null;
      u.path = [];
      u._needsPath = false;
      u._stuckNearGoalT = 0;
      u.vx = 0;
      u.vz = 0;
      u.reverse = false;
      u.guardX = u.x;
      u.guardZ = u.z;
    }
    return true;
  }

  commandScatter(unitIds) {
    const units = unitIds.map((id) => this._findUnit(id)).filter((u) => u && !u.dead);
    if (units.length === 0) return false;
    let cx = 0;
    let cz = 0;
    for (const u of units) {
      cx += u.x;
      cz += u.z;
    }
    cx /= units.length;
    cz /= units.length;

    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      const ang = dist(u.x, u.z, cx, cz) > 0.3 ? Math.atan2(u.z - cz, u.x - cx) : (i / units.length) * Math.PI * 2;
      const d = 6.5 + Math.random() * 3.5;
      this._issueUnitMove(u, u.x + Math.cos(ang) * d, u.z + Math.sin(ang) * d, { attackMove: false });
    }
    return true;
  }

  setStance(unitIds, stance) {
    if (!Object.values(STANCE).includes(stance)) return false;
    for (const id of unitIds) {
      const u = this._findUnit(id);
      if (!u || u.dead) continue;
      u.stance = stance;
      if (stance === STANCE.HOLD_FIRE) {
        u.targetId = null;
        u.forceFirePos = null;
      }
      if (stance === STANCE.GUARD) {
        u.guardX = u.x;
        u.guardZ = u.z;
      }
    }
    return true;
  }

  triggerUnitAbility(unitIds, abilityId, target = null) {
    const s = this.state;
    const units = unitIds.map((id) => this._findUnit(id)).filter((u) => u && !u.dead);
    if (units.length === 0) return false;
    let triggered = false;

    for (const u of units) {
      // Deploy MCV / Surveyor / Emissary
      if (abilityId === 'deploy' && u.spec.deployTo) {
        u.order = 'deploy';
        u.path = [];
        triggered = true;
        continue;
      }

      // Rifleman Dig In -> Sandbag Foxhole bunker!
      if (abilityId === 'foxhole' && u.type === 'gdi_rifle') {
        const fh = {
          id: this.allocId(),
          kind: 'foxhole',
          team: u.team,
          x: u.x,
          y: s.map.heightAt(u.x, u.z),
          z: u.z,
          radius: 2.2,
          hp: 950,
          maxHp: 950,
          squad: { type: u.type, hp: u.hp, aliveMembers: u.aliveMembers, vet: u.vet },
          cd: 0,
          dead: false,
        };
        s.foxholes.push(fh);
        this.bus.emit('popup:text', { x: fh.x, y: fh.y + 2.5, z: fh.z, text: 'FOXHOLE BUILT', color: '#f2b830' });
        this._consumeUnit(u);
        triggered = true;
        continue;
      }

      // Jumpjets / Shadow Glider / Firehawk Stratofighter
      if ((abilityId === 'jumpjet' || abilityId === 'strato') && target && target.x !== undefined) {
        if (!u.spec.abilities?.includes(abilityId) || u.jumpCooldown > 0) continue;
        const maxJump = abilityId === 'strato' ? 140 : 42;
        const dx = target.x - u.x;
        const dz = target.z - u.z;
        const d = Math.hypot(dx, dz) || 1;
        const clampedD = Math.min(d, maxJump);
        const ex = clamp(u.x + (dx / d) * clampedD, -MAP_HALF + 4, MAP_HALF - 4);
        const ez = clamp(u.z + (dz / d) * clampedD, -MAP_HALF + 4, MAP_HALF - 4);
        const land = u.spec.air ? { x: ex, z: ez } : s.map.findFreeSpot(ex, ez, u.radius + 0.5, s.units);
        u.jumpStart = { x: u.x, z: u.z };
        u.jumpEnd = land;
        u.jumpDuration = abilityId === 'strato' ? 1.8 : 1.25;
        u.jumpTimer = u.jumpDuration;
        u.jumpCooldown = abilityId === 'strato' ? 28 : 18;
        u.yaw = Math.atan2(land.x - u.x, land.z - u.z);
        u.path = [];
        u.landed = false;
        triggered = true;
        continue;
      }

      // Aircraft RTB
      if (abilityId === 'rtb' && u.spec.air) {
        u.order = 'rtb';
        u.targetId = null;
        u.forceFirePos = null;
        triggered = true;
        continue;
      }

      // APC Evacuate Passengers
      if (abilityId === 'evacuate' && u.passengers && u.passengers.length > 0) {
        for (let i = 0; i < u.passengers.length; i++) {
          const p = u.passengers[i];
          const spot = s.map.findFreeSpot(u.x + Math.cos(i) * 2.5, u.z + Math.sin(i) * 2.5, 1.0, s.units);
          const ejected = this._spawnUnitDirect(u.team, p.type, spot.x, spot.z, u.yaw);
          if (ejected) {
            ejected.hp = p.hp;
            ejected.vet = p.vet || 0;
            ejected.xp = p.xp || 0;
          }
        }
        u.passengers = [];
        triggered = true;
        continue;
      }

      // Avatar Commandeer (auto-pick nearest eligible friendly donor if no target specified)
      if (abilityId === 'commandeer' && u.spec.canCommandeer) {
        let donor = target && target.id ? this._findUnit(target.id) : null;
        if (!donor) {
          let bestD = 18 * 18;
          for (const cand of s.units) {
            if (cand.dead || cand.team !== u.team || cand === u) continue;
            if (cand.type !== 'nod_flame' && cand.type !== 'nod_stealth' && cand.type !== 'nod_bike') continue;
            const d2 = dist2(u.x, u.z, cand.x, cand.z);
            if (d2 < bestD) {
              bestD = d2;
              donor = cand;
            }
          }
        }
        if (donor) {
          u.order = 'commandeer';
          u.targetId = donor.id;
          u.targetKind = 'unit';
          this._issueUnitMove(u, donor.x, donor.z, { keepOrder: true });
          triggered = true;
        }
        continue;
      }

      // Redeemer Rage Generator! Causes enemy armies in radius 24 to attack each other!
      if (abilityId === 'rage' && u.type === 'nod_redeemer' && u.abilityCooldown <= 0) {
        u.abilityCooldown = 35;
        let hitCount = 0;
        for (const enemy of s.units) {
          if (enemy.dead || enemy.team === u.team) continue;
          if (dist(u.x, u.z, enemy.x, enemy.z) <= 24) {
            enemy.rageTimer = 10.0;
            enemy.targetId = null;
            hitCount++;
          }
        }
        this.bus.emit('power:activated', { powerId: 'redeemer_rage', team: u.team, x: u.x, z: u.z });
        this.bus.emit('popup:text', {
          x: u.x,
          y: u.y + 6.0,
          z: u.z,
          text: `RAGE GENERATOR (${hitCount})!`,
          color: '#ff2838',
        });
        triggered = true;
      }
    }

    return triggered;
  }

  activateSupportPower(teamId, powerId, x, z) {
    const check = this.canUsePower(teamId, powerId);
    if (!check.ok) return false;
    const s = this.state;
    const team = s.teams[teamId];
    const p = POWERS[powerId];

    team.credits -= p.cost;
    team.powerCooldowns[powerId] = p.cd;

    const tx = clamp(x, -MAP_HALF + 4, MAP_HALF - 4);
    const tz = clamp(z, -MAP_HALF + 4, MAP_HALF - 4);

    this.bus.emit('power:activated', { powerId, team: teamId, x: tx, z: tz });
    this.bus.emit('ui:ping', { x: tx, z: tz, team: teamId, color: p.color });

    if (powerId === 'gdi_scan') {
      s.scans.push({ id: this.allocId(), team: teamId, x: tx, z: tz, radius: p.radius, timer: 15 });
      this._updateFogAndStealth();
    } else if (powerId === 'gdi_orca') {
      s.strikes.push({ id: this.allocId(), kind: 'orca_strike', team: teamId, x: tx, z: tz, radius: p.radius, timer: 2.0, duration: 2.0, progress: 0 });
    } else if (powerId === 'gdi_droppods') {
      s.strikes.push({ id: this.allocId(), kind: 'drop_pods', team: teamId, x: tx, z: tz, radius: p.radius, timer: 1.8, duration: 1.8, progress: 0 });
    } else if (powerId === 'nod_cloak') {
      // Cloaks friendly vehicles for 18s — authentic C&C 3: kills unshielded infantry in the blast!
      for (const u of s.units) {
        if (u.dead) continue;
        if (dist(tx, tz, u.x, u.z) <= p.radius) {
          if (u.spec.squadSize && !u.spec.tibImmune) {
            this._killUnit(u, false);
          } else if (u.team === teamId && !u.spec.squadSize) {
            u.cloakTimer = 18.0;
            u.cloaked = true;
          }
        }
      }
    } else if (powerId === 'nod_catalyst') {
      s.strikes.push({ id: this.allocId(), kind: 'catalyst', team: teamId, x: tx, z: tz, radius: p.radius, timer: 2.0, duration: 2.0, progress: 0 });
    } else if (powerId === 'nod_vapor') {
      s.strikes.push({ id: this.allocId(), kind: 'vapor_bomb', team: teamId, x: tx, z: tz, radius: p.radius, timer: 2.5, duration: 2.5, progress: 0 });
    }

    return true;
  }

  fireSuperweapon(teamId, x, z) {
    const s = this.state;
    const team = s.teams[teamId];
    if (!team) return false;

    const kind = team.faction === 'gdi' ? 'ion' : 'nuke';
    const swLabel = kind === 'ion' ? 'Ion Cannon' : 'Nuclear Missile';
    const swB = team.superweapon.buildingId ? this._findBuilding(team.superweapon.buildingId) : null;

    if (!swB || swB.dead) {
      this._emitEva(teamId, 'sw_unbuilt', {
        text: `${swLabel} unavailable — construct ${kind === 'ion' ? 'Ion Cannon Control' : 'Temple of Nod'}.`,
        sound: 'eva_alert',
        color: '#ffaa33',
        cooldown: 3,
      });
      return false;
    }

    if (team.lowPower || swB.poweredDown) {
      this._emitEva(teamId, 'sw_low_power', {
        text: `${swLabel} offline — ${swB.poweredDown ? 'structure powered down.' : 'insufficient power!'}`,
        sound: 'eva_alert',
        color: '#ff5252',
        cooldown: 3,
        x: swB.x,
        z: swB.z,
      });
      return false;
    }

    if (!team.superweapon.ready) {
      const remSec = Math.max(1, Math.ceil(team.superweapon.maxCharge - team.superweapon.charge));
      const mins = Math.floor(remSec / 60);
      const secs = String(remSec % 60).padStart(2, '0');
      this._emitEva(teamId, 'sw_charging', {
        text: `${swLabel} charging (${mins}:${secs} remaining).`,
        sound: 'eva_alert',
        color: '#ffaa33',
        cooldown: 3,
        x: swB.x,
        z: swB.z,
      });
      return false;
    }

    team.superweapon.ready = false;
    team.superweapon.charge = 0;

    const tx = clamp(x, -MAP_HALF + 6, MAP_HALF - 6);
    const tz = clamp(z, -MAP_HALF + 6, MAP_HALF - 6);
    const strike = {
      id: this.allocId(),
      kind,
      team: teamId,
      x: tx,
      z: tz,
      radius: kind === 'ion' ? 23 : 26,
      timer: 4.5,
      duration: 4.5,
      progress: 0,
    };
    s.strikes.push(strike);
    this.bus.emit('superweapon:fired', { strike });
    this.bus.emit('ui:ping', { x: tx, z: tz, team: teamId, color: kind === 'ion' ? '#4cc3ff' : '#ff3838' });

    this._emitEva(s.playerTeam, 'sw_inbound', {
      text: kind === 'ion' ? 'ION CANNON ACTIVATED!' : 'NUCLEAR MISSILE LAUNCHED!',
      sound: 'super_launch',
      voice: 'super_launch',
      color: kind === 'ion' ? '#4cc3ff' : '#ff3838',
      cooldown: 1,
      x: tx,
      z: tz,
    });
    return true;
  }
}
