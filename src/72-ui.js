const UI = {
  tab: 0, // 0: Bldg, 1: Def, 2: Inf, 3: Veh, 4: Upg
  touch: false, boxMode: false, sidebarOpen: true, menuOpen: false,
  hoverWorld: null, hoverValid: false, ghostPos: null,
  drag: null, // { mode: 'box'|'pan'|'map', x0, y0, x1, y1, moved }
  touches: new Map(), pinchD: 0, pinchA: 0,
  btns: [],
  ctx: null,
  keys: {},
  lastTapT: 0, lastTapId: 0,
  cmdMarker: null,
  sellConfirmId: null,
  cinema: false, titleHide: false, chatOpen: false,
  mx: -999, my: -999,
};
const QUICK_CHATS = ['Attack now!', 'Need backup!', 'Defend base!', 'On my way!', 'Watch out — Epic!', 'GG! Well played!'];

function screenToWorld(sx, sy) {
  const ndcX = (sx / R.dw) * 2 - 1, ndcY = -(sy / R.dh) * 2 + 1;
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), R.cam);
  const o = ray.ray.origin, d = ray.ray.direction;
  if (Math.abs(d.y) < 1e-5) return null;
  let t = (0.15 - o.y) / d.y;
  let x = o.x + d.x * t, z = o.z + d.z * t;
  if (G.M) {
    const h = G.M.heightAt(x, z);
    t = (h - o.y) / d.y; x = o.x + d.x * t; z = o.z + d.z * t;
  }
  return { x, y: G.M ? G.M.heightAt(x, z) : 0, z };
}

function worldToScreen(x, y, z) {
  const v = new THREE.Vector3(x, y, z).project(R.cam);
  return { x: (v.x * 0.5 + 0.5) * R.dw, y: (-v.y * 0.5 + 0.5) * R.dh };
}

function pickEntityAt(wx, wz, maxDist = 2.0, sx = null, sy = null) {
  const tMul = UI.touch ? 1.35 : 1.0;
  let best = null, bd = (maxDist * tMul) * (maxDist * tMul);
  if (sx !== null && sy !== null) {
    const airR = (UI.touch ? 34 : 26) * R.dpr;
    let bestAir = null, bestAirD = airR * airR;
    for (const u of G.units) {
      if (u.dead || !u.def.air || !isEntityVisibleToPlayer(u)) continue;
      const p = worldToScreen(u.x, u.y, u.z);
      const sd = dist2(sx, sy, p.x, p.y);
      if (sd < bestAirD) { bestAirD = sd; bestAir = u; }
    }
    if (bestAir) return bestAir;
  }
  for (const u of G.units) {
    if (u.dead || !isEntityVisibleToPlayer(u)) continue;
    const d = dist2(wx, wz, u.x, u.z);
    const r = Math.max(UI.touch ? 1.55 : 1.25, u.rad * (UI.touch ? 2.1 : 1.8));
    if (d < r * r && d < bd) { bd = d; best = u; }
  }
  if (best) return best;
  if (UI.touch && sx !== null && sy !== null) {
    const scrR = 28 * R.dpr;
    let bestScr = null, bestScrD = scrR * scrR;
    for (const u of G.units) {
      if (u.dead || !isEntityVisibleToPlayer(u)) continue;
      const p = worldToScreen(u.x, u.y + 0.35, u.z);
      const sd = dist2(sx, sy, p.x, p.y);
      if (sd < bestScrD) { bestScrD = sd; bestScr = u; }
    }
    if (bestScr) return bestScr;
  }
  const bPad = UI.touch ? 0.85 : 0.55;
  for (const b of G.buildings) {
    if (b.dead || !isEntityVisibleToPlayer(b)) continue;
    const d = dist2(wx, wz, b.x, b.z);
    if (d < (b.rad + bPad) * (b.rad + bPad)) return b;
  }
  for (const g of G.garrisons) {
    if (g.dead) continue;
    const d = dist2(wx, wz, g.x, g.z);
    if (d < (g.rad + bPad) * (g.rad + bPad)) return g;
  }
  return null;
}

function pickTibAt(wx, wz) {
  let best = null, bd = 3.2 * 3.2;
  for (let i = 0; i < G.M.tib.length; i++) {
    const n = G.M.tib[i];
    if (n.amount > 10) {
      const d = dist2(wx, wz, n.x, n.z);
      if (d < bd) { bd = d; best = { node: n, idx: i }; }
    }
  }
  return best;
}

function selectedUnits() { return G.units.filter(u => !u.dead && u.team === G.myTeam && G.sel.includes(u.id)); }
function selectedBuilding() { return G.buildings.find(b => !b.dead && b.team === G.myTeam && G.sel.includes(b.id)) || null; }
function selectedGarrison() { return G.garrisons.find(g => !g.dead && G.sel.includes(g.id)) || null; }
function selectedEnemy() {
  for (const id of G.sel) {
    const e = findEntityById(id);
    if (e && !e.isGarrison && e.team !== G.myTeam) return e;
  }
  return null;
}

function stopUnits(units) {
  if (NET.isGuest) { NET.sendCmd({ a: 'stop', ids: units.map(u => u.id) }); return; }
  for (const u of units) {
    u.path.length = 0; u.order = 'idle'; u.targetId = null; u.reverse = false; u.garrisonTargetId = null;
    if (u.def.harv) u.harvState = 'hold';
  }
}

function sendHarvestersToMine(harvs) {
  for (const u of harvs) {
    if (!u.def.harv) continue;
    u.order = 'idle'; u.targetId = null; u.harvNode = null; u.harvState = 'seek'; u.path.length = 0;
  }
  if (harvs.length) evaAlert('Harvester mining Tiberium', '#56f088', 'click');
}

function sendHarvestersToRefinery(harvs) {
  let sent = false;
  for (const u of harvs) {
    if (!u.def.harv) continue;
    let best = null, bd = 1e9;
    for (const b of G.buildings) if (!b.dead && b.team === G.myTeam && b.type === 'refinery' && b.unfold >= 0.95) {
      const d = dist2(u.x, u.z, b.x, b.z); if (d < bd) { bd = d; best = b; }
    }
    if (best) {
      u.order = 'idle'; u.targetId = null; u.harvRef = best; u.harvState = 'toRef';
      u.path = G.M.findPath(u.x, u.z, best.x + (best.x < 0 ? 2.1 : -2.1), best.z + (best.z > 0 ? -2.1 : 2.1));
      sent = true;
    }
  }
  if (sent) evaAlert('Returning to Refinery', '#58d8ff', 'click');
  else evaAlert('No active Refinery available', '#ff6248', 'alert');
}

function retreatUnitsToBase(units) {
  const cy = G.buildings.find(b => !b.dead && b.team === G.myTeam && b.type === 'cyard') || G.buildings.find(b => !b.dead && b.team === G.myTeam);
  if (!cy || !units.length) return;
  const rx = clamp(cy.x + (cy.x < 0 ? 4.2 : -4.2), -MAP_H + 2, MAP_H - 2);
  const rz = clamp(cy.z + (cy.z > 0 ? -4.2 : 4.2), -MAP_H + 2, MAP_H - 2);
  if (NET.isGuest) NET.sendCmd({ a: 'move', ids: units.map(u => u.id), x: rx, z: rz, atk: false, rev: true });
  else issueMove(units, rx, rz, false, true);
  UI.cmdMarker = { x: rx, z: rz, col: [0.4, 2.2, 1.4], t: 0.65 };
  evaAlert('Units reversing back to base', '#74e0ff', 'click');
}

function commandSelectedAt(wx, wz, forceAttackMove = false, sx = null, sy = null, forceReverse = false) {
  const units = selectedUnits();
  const team = G.teams[G.myTeam];
  if (!units.length) {
    const b = G.buildings.find(x => !x.dead && x.team === G.myTeam && G.sel.includes(x.id) && (x.type === 'barracks' || x.type === 'factory'));
    if (b) {
      const rx = clamp(wx, -MAP_H + 2, MAP_H - 2), rz = clamp(wz, -MAP_H + 2, MAP_H - 2);
      if (NET.isGuest) NET.sendCmd({ a: 'rally', id: b.id, x: rx, z: rz });
      else { b.rallyX = rx; b.rallyZ = rz; }
      UI.cmdMarker = { x: rx, z: rz, col: [0.3, 1.8, 2.6], t: 0.7 };
      sfx('click', wx, wz, 0.7);
      return true;
    }
    return false;
  }
  const ent = pickEntityAt(wx, wz, 2.2, sx, sy);
  // Garrisonable neutral / friendly building clicked with infantry!
  if (ent && ent.isGarrison) {
    const inf = units.filter(u => u.def.armor === 'inf' && !u.def.engineer);
    if (inf.length && (ent.owner < 0 || isAlly(ent.owner, G.myTeam)) && ent.squads.length < 2) {
      if (NET.isGuest) NET.sendCmd({ a: 'garrison', ids: inf.map(u => u.id), gid: ent.id });
      else garrisonUnits(inf, ent);
      UI.cmdMarker = { x: ent.x, z: ent.z, col: [0.4, 2.4, 1.4], t: 0.7 };
      G.mode = null; return true;
    }
    if (ent.owner >= 0 && isEnemy(ent.owner, G.myTeam)) {
      if (NET.isGuest) NET.sendCmd({ a: 'attack', ids: units.map(u => u.id), tid: ent.id });
      else issueAttack(units, ent);
      UI.cmdMarker = { x: ent.x, z: ent.z, col: [2.6, 0.35, 0.3], t: 0.7 };
      AU.bark(team.faction, 'attack');
      G.mode = null; return true;
    }
  }
  // Engineer capturing enemy building or repairing friendly building
  if (ent && ent.isBldg) {
    const engs = units.filter(u => u.def.engineer);
    if (engs.length && (isEnemy(ent.team, G.myTeam) || (ent.team === G.myTeam && ent.hp < ent.maxHp))) {
      if (NET.isGuest) NET.sendCmd({ a: 'attack', ids: engs.map(u => u.id), tid: ent.id });
      else issueAttack(engs, ent);
      UI.cmdMarker = { x: ent.x, z: ent.z, col: [0.4, 2.4, 2.8], t: 0.7 };
      sfx('click', ent.x, ent.z, 0.75);
      G.mode = null; return true;
    }
  }
  if (ent && !ent.isGarrison && isEnemy(ent.team, G.myTeam)) {
    if (NET.isGuest) NET.sendCmd({ a: 'attack', ids: units.map(u => u.id), tid: ent.id });
    else issueAttack(units, ent);
    UI.cmdMarker = { x: ent.x, z: ent.z, col: [2.6, 0.35, 0.3], t: 0.7 };
    sfx('click', ent.x, ent.z, 0.75);
    AU.bark(team.faction, 'attack');
    G.mode = null; return true;
  }
  const harvs = units.filter(u => u.def.harv);
  if (harvs.length) {
    const tib = pickTibAt(wx, wz);
    if (tib) {
      if (NET.isGuest) NET.sendCmd({ a: 'harvest', ids: harvs.map(u => u.id), ni: tib.idx });
      else issueHarvest(harvs, tib.node);
      UI.cmdMarker = { x: tib.node.x, z: tib.node.z, col: [0.3, 2.6, 0.8], t: 0.7 };
      sfx('click', tib.node.x, tib.node.z, 0.75);
      G.mode = null; return true;
    }
  }
  const isAtk = forceAttackMove || G.mode === 'attackMove';
  const isRev = forceReverse || G.mode === 'reverse';
  if (NET.isGuest) NET.sendCmd({ a: 'move', ids: units.map(u => u.id), x: wx, z: wz, atk: isAtk, rev: isRev });
  else issueMove(units, wx, wz, isAtk, isRev);
  UI.cmdMarker = { x: wx, z: wz, col: isAtk ? [2.6, 0.6, 0.2] : isRev ? [0.4, 1.9, 2.8] : [0.4, 2.5, 0.9], t: 0.65 };
  sfx('click', wx, wz, 0.65);
  AU.bark(team.faction, 'move');
  G.mode = null;
  return true;
}

function handleWorldClick(sx, sy, isRight = false) {
  const w = screenToWorld(sx, sy); if (!w) return;
  const team = G.teams[G.myTeam];
  if (G.phase !== 'play' || !team) return;

  if (isRight) {
    if (G.placing || G.mode) { G.placing = null; G.mode = null; UI.ghostPos = null; sfx('cancel', w.x, w.z, 0.6); return; }
    commandSelectedAt(w.x, w.z, false, sx, sy, false);
    return;
  }

  // Superweapon targeting
  if (G.mode === 'super') {
    const tx = clamp(w.x, -MAP_H + 3, MAP_H - 3), tz = clamp(w.z, -MAP_H + 3, MAP_H - 3);
    if (NET.isGuest) { NET.sendCmd({ a: 'super', x: tx, z: tz }); G.mode = null; }
    else if (fireSuperweapon(team, tx, tz)) G.mode = null;
    return;
  }
  // Commander Support Power targeting!
  if (G.mode && G.mode.startsWith('pow:')) {
    const pid = G.mode.slice(4);
    const tx = clamp(w.x, -MAP_H + 2, MAP_H - 2), tz = clamp(w.z, -MAP_H + 2, MAP_H - 2);
    if (NET.isGuest) { NET.sendCmd({ a: 'power', id: pid, x: tx, z: tz }); G.mode = null; }
    else if (useSupportPower(team, pid, tx, tz)) G.mode = null;
    return;
  }
  // Zone Trooper & Commando Jumpjet targeting!
  if (G.mode === 'jump') {
    const units = selectedUnits();
    if (NET.isGuest) NET.sendCmd({ a: 'jump', ids: units.map(u => u.id), x: w.x, z: w.z });
    else jumpUnits(units, w.x, w.z);
    G.mode = null; return;
  }
  // Scrin Mastermind Mind-Control targeting!
  if (G.mode === 'mindctrl') {
    const mm = selectedUnits().find(u => u.def.mindCtrl && u.specCD <= 0);
    const tg = pickEntityAt(w.x, w.z, 2.4, sx, sy);
    if (mm && tg) {
      if (NET.isGuest) NET.sendCmd({ a: 'mindctrl', id: mm.id, tid: tg.id });
      else mindControlUnit(mm, tg);
    } else evaAlert('Tap a non-epic enemy unit to mind-control', '#d878ff', 'alert');
    G.mode = null; return;
  }
  // Scrin Eradicator Hexapod Phase Blink targeting!
  if (G.mode === 'blink') {
    const hex = selectedUnits().find(u => u.def.blink && u.specCD <= 0);
    if (hex) {
      if (NET.isGuest) NET.sendCmd({ a: 'blink', id: hex.id, x: w.x, z: w.z });
      else blinkUnit(hex, w.x, w.z);
    }
    G.mode = null; return;
  }
  // Tactical Map Ping Beacon
  if (G.mode === 'ping') {
    spawnTacticalPing(w.x, w.z, G.myTeam, 'ping');
    G.mode = null; return;
  }
  // Building placement
  if (G.placing) {
    if (UI.touch) {
      UI.ghostPos = { x: w.x, z: w.z, valid: G.M.canPlace(w.x, w.z, BDEF[G.placing].rad, G.myTeam, G.buildings) };
      sfx('click', w.x, w.z, 0.5);
    } else {
      if (NET.isGuest) { NET.sendCmd({ a: 'place', type: G.placing, x: w.x, z: w.z }); G.placing = null; }
      else if (!placeReadyBuilding(team, G.placing, w.x, w.z)) evaAlert('Cannot deploy here · Needs flat base ground', '#ff6248', 'alert');
    }
    return;
  }
  // Repair or Sell mode
  if (G.mode === 'repair' || G.mode === 'sell') {
    const ent = pickEntityAt(w.x, w.z, 2.5, sx, sy);
    if (ent && ent.isBldg && ent.team === G.myTeam) {
      if (G.mode === 'repair') {
        if (NET.isGuest) NET.sendCmd({ a: 'repair', id: ent.id });
        else { ent.repair = !ent.repair; evaAlert(ent.repair ? 'Repairing ' + ent.name : 'Repair paused', '#58d8ff', 'click'); }
      } else {
        if (NET.isGuest) NET.sendCmd({ a: 'sell', id: ent.id });
        else sellBuilding(ent);
      }
    }
    G.mode = null; return;
  }
  // Rally-point targeting mode
  if (G.mode === 'rally') {
    const b = selectedBuilding();
    if (b && (b.type === 'barracks' || b.type === 'factory')) {
      const rx = clamp(w.x, -MAP_H + 2, MAP_H - 2), rz = clamp(w.z, -MAP_H + 2, MAP_H - 2);
      if (NET.isGuest) NET.sendCmd({ a: 'rally', id: b.id, x: rx, z: rz });
      else { b.rallyX = rx; b.rallyZ = rz; }
      UI.cmdMarker = { x: rx, z: rz, col: [0.3, 1.8, 2.6], t: 0.7 };
      evaAlert('Rally point set', '#58d8ff', 'click');
    }
    G.mode = null; return;
  }
  if (G.mode === 'move') { commandSelectedAt(w.x, w.z, false, sx, sy, false); return; }
  if (G.mode === 'attackMove') { commandSelectedAt(w.x, w.z, true, sx, sy, false); return; }
  if (G.mode === 'reverse') { commandSelectedAt(w.x, w.z, false, sx, sy, true); return; }

  const ent = pickEntityAt(w.x, w.z, 2.0, sx, sy);
  // Select friendly entity OR garrison building
  if (ent && (ent.isGarrison || ent.team === G.myTeam)) {
    // If infantry are selected and player clicks a neutral/friendly garrison, enter it directly!
    if (ent.isGarrison && selectedUnits().some(u => u.def.armor === 'inf' && !u.def.engineer) && (ent.owner < 0 || isAlly(ent.owner, G.myTeam)) && ent.squads.length < 2) {
      commandSelectedAt(w.x, w.z, false, sx, sy);
      return;
    }
    const now = performance.now();
    if (ent.isUnit && now - UI.lastTapT < 360 && UI.lastTapId === ent.id) {
      G.sel = G.units.filter(u => !u.dead && u.team === G.myTeam && u.type === ent.type).map(u => u.id);
    } else if (UI.keys.Shift && ent.isUnit) {
      if (!G.sel.includes(ent.id)) G.sel.push(ent.id);
    } else {
      G.sel = [ent.id];
    }
    UI.sellConfirmId = null;
    if ((R.dw < 780 * R.dpr || (UI.touch && R.dh < 540 * R.dpr)) && UI.sidebarOpen) UI.sidebarOpen = false;
    UI.lastTapT = now; UI.lastTapId = ent.id;
    sfx('click', ent.x, ent.z, 0.55);
    if (ent.isUnit) AU.bark(team.faction, 'select');
    return;
  }
  if (UI.touch && selectedUnits().length) { commandSelectedAt(w.x, w.z, false, sx, sy); return; }
  if (ent && !ent.isGarrison && isEnemy(ent.team, G.myTeam) && selectedUnits().length) { commandSelectedAt(w.x, w.z, false, sx, sy); return; }
  if (ent && !ent.isGarrison && ent.team !== G.myTeam) {
    G.sel = [ent.id]; UI.sellConfirmId = null;
    if ((R.dw < 780 * R.dpr || (UI.touch && R.dh < 540 * R.dpr)) && UI.sidebarOpen) UI.sidebarOpen = false;
    sfx('click', ent.x, ent.z, 0.45);
    return;
  }
  G.sel.length = 0; UI.sellConfirmId = null;
}

function hitButton(sx, sy, isRight = false) {
  for (let i = UI.btns.length - 1; i >= 0; i--) {
    const b = UI.btns[i];
    if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) {
      if (isRight && b.onRight) { b.onRight(); return true; }
      if (!isRight && b.onClick) { b.onClick(sx, sy); return true; }
      return true;
    }
  }
  return false;
}

function initUI() {
  const hud = document.getElementById('hud');
  UI.ctx = hud.getContext('2d');
  UI.touch = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches) || ('ontouchstart' in window && navigator.maxTouchPoints > 0);
  if (UI.touch && (window.innerWidth < 780 || window.innerHeight < 540)) UI.sidebarOpen = false;

  const gl = R.canvas;
  gl.addEventListener('contextmenu', e => e.preventDefault());
  const pt = e => {
    const r = gl.getBoundingClientRect();
    return [(e.clientX - r.left) * R.dpr, (e.clientY - r.top) * R.dpr];
  };

  gl.addEventListener('mousedown', e => {
    AU.unlock();
    const [sx, sy] = pt(e);
    if (e.button === 2) {
      if (hitButton(sx, sy, true)) return;
      handleWorldClick(sx, sy, true);
      return;
    }
    if (e.button === 1) { UI.drag = { mode: 'pan', x0: sx, y0: sy, lx: sx, ly: sy, moved: true }; return; }
    if (e.button === 0) {
      if (UI.mapRect && sx >= UI.mapRect.x && sx <= UI.mapRect.x + UI.mapRect.w && sy >= UI.mapRect.y && sy <= UI.mapRect.y + UI.mapRect.h) {
        UI.drag = { mode: 'map', x0: sx, y0: sy, moved: true };
        jumpCameraMinimap(sx, sy);
        return;
      }
      if (hitButton(sx, sy, false)) return;
      UI.drag = { mode: 'box', x0: sx, y0: sy, x1: sx, y1: sy, moved: false };
    }
  });

  window.addEventListener('mousemove', e => {
    const [sx, sy] = pt(e);
    UI.mx = sx; UI.my = sy;
    let overBtn = false;
    for (let i = UI.btns.length - 1; i >= 0; i--) {
      const b = UI.btns[i];
      if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) {
        if (b.w < R.dw * 0.85 && b.h < 90 * R.dpr * 1.6) overBtn = true;
        break;
      }
    }
    gl.style.cursor = overBtn ? 'pointer' : (G.mode ? 'crosshair' : 'default');
    const w = screenToWorld(sx, sy);
    UI.hoverWorld = w;
    if (G.placing && w && !UI.touch) UI.hoverValid = G.M.canPlace(w.x, w.z, BDEF[G.placing].rad, G.myTeam, G.buildings);
    if (!UI.drag) return;
    if (UI.drag.mode === 'pan') { camPan(sx - UI.drag.lx, sy - UI.drag.ly); UI.drag.lx = sx; UI.drag.ly = sy; }
    else if (UI.drag.mode === 'map') jumpCameraMinimap(sx, sy);
    else if (UI.drag.mode === 'box') {
      UI.drag.x1 = sx; UI.drag.y1 = sy;
      if (Math.hypot(sx - UI.drag.x0, sy - UI.drag.y0) > 10 * R.dpr) UI.drag.moved = true;
    }
  });

  window.addEventListener('mouseup', e => {
    if (!UI.drag) return;
    const d = UI.drag; UI.drag = null;
    const [sx, sy] = pt(e);
    if (d.mode === 'box') {
      if (d.moved && !G.placing && !G.mode) {
        const minX = Math.min(d.x0, d.x1), maxX = Math.max(d.x0, d.x1);
        const minY = Math.min(d.y0, d.y1), maxY = Math.max(d.y0, d.y1);
        const picked = [];
        for (const u of G.units) {
          if (u.dead || u.team !== G.myTeam) continue;
          const p = worldToScreen(u.x, u.y + 0.3, u.z);
          if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) picked.push(u.id);
        }
        const combat = picked.filter(id => { const u = G.units.find(x => x.id === id); return u && !u.def.harv; });
        G.sel = combat.length ? combat : picked;
        if (G.sel.length) { sfx('click', CAM.x, CAM.z, 0.55); AU.bark(G.teams[G.myTeam].faction, 'select'); }
      } else {
        handleWorldClick(sx, sy, false);
      }
    }
  });

  gl.addEventListener('wheel', e => {
    e.preventDefault();
    const [sx, sy] = pt(e);
    camZoomAt(Math.exp(-e.deltaY * 0.0014), sx, sy);
  }, { passive: false });

  // Sync UI.touches against the browser's authoritative e.touches list so iOS can NEVER leak a ghost touch!
  const syncTouches = e => {
    const r = gl.getBoundingClientRect();
    const liveIds = new Set();
    for (const t of e.touches) {
      liveIds.add(t.identifier);
      const x = (t.clientX - r.left) * R.dpr, y = (t.clientY - r.top) * R.dpr;
      const cur = UI.touches.get(t.identifier);
      if (cur) { cur.x = x; cur.y = y; }
      else UI.touches.set(t.identifier, { x, y, x0: x, y0: y });
    }
    for (const id of [...UI.touches.keys()]) {
      if (!liveIds.has(id)) UI.touches.delete(id);
    }
    return r;
  };
  const resetTouchState = () => { UI.touches.clear(); UI.drag = null; UI.pinchD = 0; };

  gl.addEventListener('touchstart', e => {
    e.preventDefault(); AU.unlock(); UI.touch = true; UI.mx = -999; UI.my = -999;
    syncTouches(e);
    if (UI.touches.size === 1) {
      const t = [...UI.touches.values()][0];
      if (UI.mapRect && t.x >= UI.mapRect.x && t.x <= UI.mapRect.x + UI.mapRect.w && t.y >= UI.mapRect.y && t.y <= UI.mapRect.y + UI.mapRect.h) {
        UI.drag = { mode: 'map', x0: t.x, y0: t.y, moved: true };
        jumpCameraMinimap(t.x, t.y);
        return;
      }
      if (hitButton(t.x, t.y, false)) { UI.drag = null; return; }
      UI.drag = { mode: UI.boxMode ? 'box' : 'tpan', x0: t.x, y0: t.y, lx: t.x, ly: t.y, x1: t.x, y1: t.y, moved: false };
    } else if (UI.touches.size >= 2) {
      const [a, b] = [...UI.touches.values()];
      UI.pinchD = Math.hypot(a.x - b.x, a.y - b.y);
      UI.pinchA = Math.atan2(b.y - a.y, b.x - a.x);
      UI.drag = null;
    }
  }, { passive: false });

  gl.addEventListener('touchmove', e => {
    e.preventDefault();
    syncTouches(e);
    if (UI.touches.size >= 2) {
      const [a, b] = [...UI.touches.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      if (UI.pinchD > 10) camZoomAt(d / UI.pinchD, (a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
      let da = ang - UI.pinchA;
      while (da > PI) da -= TAU;
      while (da < -PI) da += TAU;
      if (Math.abs(da) < 0.35 && G.phase !== 'crumble' && G.phase !== 'rise') CAM.tyaw -= da * 0.9;
      UI.pinchD = d; UI.pinchA = ang;
      return;
    }
    if (UI.touches.size === 1 && UI.drag) {
      const t = [...UI.touches.values()][0];
      if (UI.drag.mode === 'map') { jumpCameraMinimap(t.x, t.y); return; }
      if (Math.hypot(t.x - UI.drag.x0, t.y - UI.drag.y0) > 12 * R.dpr) UI.drag.moved = true;
      if (UI.drag.mode === 'tpan' && UI.drag.moved) { camPan(t.x - UI.drag.lx, t.y - UI.drag.ly); UI.drag.lx = t.x; UI.drag.ly = t.y; }
      else if (UI.drag.mode === 'box') { UI.drag.x1 = t.x; UI.drag.y1 = t.y; }
    }
  }, { passive: false });

  gl.addEventListener('touchend', e => {
    e.preventDefault();
    const r = syncTouches(e);
    const last = e.changedTouches[0];
    const sx = last ? (last.clientX - r.left) * R.dpr : 0;
    const sy = last ? (last.clientY - r.top) * R.dpr : 0;
    if (UI.touches.size === 0) {
      UI.pinchD = 0;
      if (UI.drag) {
        const d = UI.drag; UI.drag = null;
        if (d.mode === 'box' && d.moved) {
          const minX = Math.min(d.x0, d.x1), maxX = Math.max(d.x0, d.x1);
          const minY = Math.min(d.y0, d.y1), maxY = Math.max(d.y0, d.y1);
          const picked = [];
          for (const u of G.units) {
            if (u.dead || u.team !== G.myTeam) continue;
            const p = worldToScreen(u.x, u.y + 0.3, u.z);
            if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) picked.push(u.id);
          }
          G.sel = picked; UI.boxMode = false;
          if (picked.length) sfx('click', CAM.x, CAM.z, 0.6);
        } else if (!d.moved && d.mode !== 'map' && last) {
          handleWorldClick(sx, sy, false);
        }
      }
    }
  }, { passive: false });

  gl.addEventListener('touchcancel', e => {
    e.preventDefault();
    syncTouches(e);
    UI.drag = null;
    if (UI.touches.size < 2) UI.pinchD = 0;
  }, { passive: false });

  window.addEventListener('blur', resetTouchState);
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetTouchState(); });

  // Keyboard Shortcuts (including V=Reverse, J=Jumpjet, F=Fog Toggle!)
  window.addEventListener('keydown', e => {
    if (document.activeElement && (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT')) return;
    AU.unlock();
    UI.keys[e.key] = true;
    const k = e.key.toLowerCase();
    if (k === 'escape') {
      if (UI.cinema) { UI.cinema = false; return; }
      G.placing = null; G.mode = null; UI.ghostPos = null; UI.menuOpen = false; UI.sellConfirmId = null; G.sel.length = 0;
    }
    else if (k === 'c' && G.phase === 'play') { UI.cinema = !UI.cinema; sfx('click', CAM.x, CAM.z, 0.5); }
    else if (k === 'f' && G.phase === 'play') { G.fogEnabled = !G.fogEnabled; updateFog(1); evaAlert('Fog of War: ' + (G.fogEnabled ? 'ON' : 'OFF'), '#74e0ff', 'click'); }
    else if (k === 'p') G.paused = !G.paused;
    else if (k === 'm') AU.setMuted(!AU.muted);
    else if (k === 'h') centerOnHQ();
    else if (k === 'a' && selectedUnits().length) { G.mode = 'attackMove'; }
    else if (k === 'v' && selectedUnits().some(u => !u.def.air && u.def.armor !== 'inf')) { G.mode = 'reverse'; }
    else if (k === 'j' && selectedUnits().some(u => u.def.jumpjet)) { G.mode = 'jump'; }
    else if (k === 'g' && G.phase === 'play') { G.mode = G.mode === 'ping' ? null : 'ping'; G.placing = null; }
    else if (k === 's') { stopUnits(selectedUnits()); }
    else if (k === 'r') { G.mode = G.mode === 'repair' ? null : 'repair'; G.placing = null; }
    else if (k === 'x') { G.mode = G.mode === 'sell' ? null : 'sell'; G.placing = null; }
    else if (k === 'tab') { e.preventDefault(); G.speed = G.speed === 1 ? 2 : 1; }
    else if (k >= '1' && k <= '5') {
      if (e.ctrlKey || e.metaKey) { G.groups[k] = G.sel.slice(); evaAlert('Group ' + k + ' assigned', '#74e0ff', 'click'); }
      else if (G.groups[k]) { G.sel = G.groups[k].filter(id => findEntityById(id)); UI.sellConfirmId = null; }
    }
  });
  window.addEventListener('keyup', e => { UI.keys[e.key] = false; });
}

function centerOnHQ() {
  const cy = G.buildings.find(b => !b.dead && b.team === G.myTeam && b.type === 'cyard') || G.buildings.find(b => !b.dead && b.team === G.myTeam);
  if (cy) { CAM.tx = cy.x + (cy.x < 0 ? 2 : -2); CAM.tz = cy.z + (cy.z > 0 ? -2 : 2); }
}

function jumpCameraMinimap(sx, sy) {
  const m = UI.mapRect, tm = G.teams[G.myTeam];
  if (!m || !tm || !tm.hasRadar) return;
  const u = clamp((sx - m.x) / m.w, 0, 1), v = clamp((sy - m.y) / m.h, 0, 1);
  const rx = (u - 0.5) * 2 * MAP_H * 1.15, ry = (v - 0.5) * 2 * MAP_H * 1.15;
  const syw = Math.sin(CAM.yaw), cyw = Math.cos(CAM.yaw);
  const wx = rx * cyw + ry * syw, wz = -rx * syw + ry * cyw;
  if (G.mode === 'ping') {
    spawnTacticalPing(wx, wz, G.myTeam, 'ping');
    G.mode = null;
    return;
  }
  CAM.tx = clamp(wx, -MAP_H + 5, MAP_H - 5); CAM.tz = clamp(wz, -MAP_H + 5, MAP_H - 5);
}

function updateUI(dt) {
  const panSpd = 22 / CAM.zoom * dt;
  let dx = 0, dy = 0;
  if (UI.keys['ArrowLeft'] || UI.keys['a'] && !selectedUnits().length) dx += 1;
  if (UI.keys['ArrowRight'] || UI.keys['d']) dx -= 1;
  if (UI.keys['ArrowUp'] || UI.keys['w']) dy += 1;
  if (UI.keys['ArrowDown'] || UI.keys['s'] && !selectedUnits().length) dy -= 1;
  if (dx || dy) camPan(dx * panSpd * 34 * R.dpr, dy * panSpd * 34 * R.dpr);
  if (UI.keys['q'] || UI.keys['Q']) CAM.tyaw -= dt * 1.45;
  if (UI.keys['e'] || UI.keys['E']) CAM.tyaw += dt * 1.45;

  for (let i = G.alerts.length - 1; i >= 0; i--) { G.alerts[i].t -= dt; if (G.alerts[i].t <= 0) G.alerts.splice(i, 1); }
  for (let i = G.pings.length - 1; i >= 0; i--) {
    const pg = G.pings[i]; pg.t -= dt;
    if (pg.t <= 0) G.pings.splice(i, 1);
    else {
      const pulse = (pg.maxT - pg.t) % 1.1;
      fxRing(pg.x, pg.y + 0.12, pg.z, 0.7 + pulse * 2.8, pg.rgb[0], pg.rgb[1], pg.rgb[2], sat(pg.t * 1.2) * (1 - pulse / 1.1), 0.16, 0);
    }
  }
  for (let i = G.chats.length - 1; i >= 0; i--) { G.chats[i].t -= dt; if (G.chats[i].t <= 0) G.chats.splice(i, 1); }
  if (UI.cmdMarker) {
    UI.cmdMarker.t -= dt;
    const m = UI.cmdMarker;
    fxRing(m.x, G.M ? G.M.heightAt(m.x, m.z) : 0, m.z, 1.2 + (0.7 - m.t) * 1.8, m.col[0], m.col[1], m.col[2], sat(m.t * 2), 0.14, 0);
    if (UI.cmdMarker.t <= 0) UI.cmdMarker = null;
  }
  if (G.placing && G.M) {
    const pos = UI.touch ? UI.ghostPos : UI.hoverWorld;
    if (pos) {
      const def = BDEF[G.placing];
      const ok = G.M.canPlace(pos.x, pos.z, def.rad, G.myTeam, G.buildings);
      UI.hoverValid = ok;
      fxRing(pos.x, G.M.heightAt(pos.x, pos.z), pos.z, def.rad * 2.15, ok ? 0.3 : 2.8, ok ? 2.6 : 0.25, ok ? 0.8 : 0.25, 0.95, 0.14, 0);
    }
  }
  if ((G.mode === 'super' || (G.mode && G.mode.startsWith('pow:'))) && UI.hoverWorld && G.M) {
    const tm = G.teams[G.myTeam];
    const rad = G.mode === 'super' ? 16 : (G.mode === 'pow:gdi_scan' ? 24 : 15);
    const c = tm.faction === 'gdi' ? [0.4, 2.0, 2.8] : tm.faction === 'scrin' ? [1.6, 0.7, 2.9] : [0.4, 2.6, 0.6];
    fxRing(UI.hoverWorld.x, G.M.heightAt(UI.hoverWorld.x, UI.hoverWorld.z), UI.hoverWorld.z, rad, c[0], c[1], c[2], 0.85, 0.06, 1);
  }
}

// =========================================================================
// Procedural Tactical Emblems (GDI, Nod & Scrin!) & Silhouette Icons
// =========================================================================
function drawFactionEmblem(ctx, x, y, r, faction, col) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.2, r * 0.12);
  if (faction === 'gdi') {
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.92); ctx.lineTo(r * 0.85, -r * 0.32); ctx.lineTo(r * 0.56, r * 0.72);
    ctx.lineTo(0, r * 0.96); ctx.lineTo(-r * 0.56, r * 0.72); ctx.lineTo(-r * 0.85, -r * 0.32);
    ctx.closePath(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.62, -r * 0.12); ctx.lineTo(-r * 0.16, -r * 0.44); ctx.lineTo(0, -r * 0.18);
    ctx.lineTo(r * 0.16, -r * 0.44); ctx.lineTo(r * 0.62, -r * 0.12); ctx.lineTo(r * 0.36, r * 0.34);
    ctx.lineTo(0, r * 0.16); ctx.lineTo(-r * 0.36, r * 0.34); ctx.closePath(); ctx.fill();
  } else if (faction === 'scrin') {
    // Scrin Alien Tri-Claw Crest
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = k * TAU / 6 - HPI, rr0 = k % 2 === 0 ? r * 0.95 : r * 0.48;
      if (k === 0) ctx.moveTo(Math.cos(a) * rr0, Math.sin(a) * rr0);
      else ctx.lineTo(Math.cos(a) * rr0, Math.sin(a) * rr0);
    }
    ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.32, 0, TAU); ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.95); ctx.lineTo(r * 0.86, r * 0.76); ctx.lineTo(-r * 0.86, r * 0.76);
    ctx.closePath(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.32, r * 0.48); ctx.quadraticCurveTo(r * 0.48, r * 0.38, r * 0.24, -r * 0.12);
    ctx.quadraticCurveTo(0, -r * 0.42, -r * 0.18, -r * 0.24);
    ctx.lineTo(-r * 0.04, -r * 0.48); ctx.lineTo(r * 0.32, -r * 0.26);
    ctx.quadraticCurveTo(r * 0.62, r * 0.48, -r * 0.28, r * 0.60);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function drawItemIcon(ctx, cx, cy, sz, id, faction, col) {
  ctx.save();
  ctx.translate(cx, cy);
  const s = sz * 0.5, isGdi = faction === 'gdi', isScrin = faction === 'scrin';
  ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.2, sz * 0.075);
  if (id === 'power') {
    ctx.fillRect(-s * 0.72, -s * 0.25, s * 0.52, s * 0.9);
    ctx.fillRect(s * 0.2, -s * 0.45, s * 0.52, s * 1.1);
    ctx.beginPath(); ctx.moveTo(s * 0.04, -s * 0.82); ctx.lineTo(-s * 0.2, -s * 0.05); ctx.lineTo(s * 0.06, -s * 0.05); ctx.lineTo(-s * 0.08, s * 0.58); ctx.stroke();
  } else if (id === 'refinery') {
    ctx.fillRect(-s * 0.82, -s * 0.15, s * 0.92, s * 0.8);
    ctx.fillRect(-s * 0.72, -s * 0.58, s * 0.35, s * 0.45);
    ctx.fillStyle = '#48ff84';
    ctx.beginPath(); ctx.moveTo(s * 0.48, -s * 0.68); ctx.lineTo(s * 0.82, -s * 0.08); ctx.lineTo(s * 0.48, s * 0.52); ctx.lineTo(s * 0.14, -s * 0.08); ctx.closePath(); ctx.fill();
  } else if (id === 'barracks') {
    ctx.beginPath(); ctx.moveTo(-s * 0.82, s * 0.65); ctx.lineTo(-s * 0.82, -s * 0.25); ctx.lineTo(-s * 0.35, -s * 0.65); ctx.lineTo(s * 0.35, -s * 0.65); ctx.lineTo(s * 0.82, -s * 0.25); ctx.lineTo(s * 0.82, s * 0.65); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-s * 0.38, s * 0.18); ctx.lineTo(0, -s * 0.22); ctx.lineTo(s * 0.38, s * 0.18); ctx.stroke();
  } else if (id === 'factory') {
    ctx.fillRect(-s * 0.82, -s * 0.48, s * 1.64, s * 0.36);
    ctx.strokeRect(-s * 0.72, -s * 0.12, s * 1.44, s * 0.75);
    ctx.fillRect(-s * 0.42, s * 0.18, s * 0.84, s * 0.28);
  } else if (id === 'tech') {
    ctx.beginPath(); ctx.arc(-s * 0.15, s * 0.15, s * 0.58, PI * 1.15, PI * 1.85); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-s * 0.15, s * 0.15); ctx.lineTo(s * 0.32, -s * 0.45); ctx.stroke();
    ctx.fillRect(-s * 0.55, s * 0.32, s * 0.8, s * 0.34);
    ctx.beginPath(); ctx.arc(s * 0.36, -s * 0.48, s * 0.24, -0.8, 0.8); ctx.stroke();
  } else if (id === 'turret1' || id === 'turret2') {
    ctx.fillRect(-s * 0.65, s * 0.18, s * 1.3, s * 0.46);
    ctx.beginPath(); ctx.arc(0, s * 0.12, s * 0.42, PI, 0); ctx.fill();
    ctx.lineWidth = Math.max(1.8, sz * 0.11);
    ctx.beginPath(); ctx.moveTo(s * 0.1, -s * 0.15); ctx.lineTo(s * 0.82, -s * 0.52); ctx.stroke();
  } else if (id === 'obelisk') {
    if (isGdi) {
      ctx.fillRect(-s * 0.58, s * 0.2, s * 1.16, s * 0.44);
      ctx.beginPath(); ctx.arc(0, -s * 0.12, s * 0.42, 0, TAU); ctx.stroke();
      ctx.fillStyle = '#58dcff'; ctx.beginPath(); ctx.arc(0, -s * 0.12, s * 0.18, 0, TAU); ctx.fill();
    } else if (isScrin) {
      ctx.beginPath(); ctx.moveTo(-s * 0.35, s * 0.68); ctx.lineTo(0, -s * 0.82); ctx.lineTo(s * 0.35, s * 0.68); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = '#48f2ff'; ctx.beginPath(); ctx.arc(0, -s * 0.55, s * 0.24, 0, TAU); ctx.fill();
    } else {
      ctx.beginPath(); ctx.moveTo(-s * 0.46, s * 0.68); ctx.lineTo(-s * 0.18, -s * 0.52); ctx.lineTo(s * 0.18, -s * 0.52); ctx.lineTo(s * 0.46, s * 0.68); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ff4858'; ctx.beginPath(); ctx.moveTo(0, -s * 0.92); ctx.lineTo(s * 0.2, -s * 0.5); ctx.lineTo(-s * 0.2, -s * 0.5); ctx.closePath(); ctx.fill();
    }
  } else if (id === 'super') {
    ctx.strokeRect(-s * 0.72, -s * 0.15, s * 1.44, s * 0.8);
    ctx.fillStyle = isGdi ? '#58dcff' : isScrin ? '#c078ff' : '#58ff74';
    ctx.fillRect(-s * 0.16, -s * 0.88, s * 0.32, s * 1.12);
    ctx.beginPath(); ctx.arc(0, -s * 0.2, s * 0.55, 0, TAU); ctx.stroke();
  } else if (UPGDEF[id]) {
    // Tech Upgrade icon (glowing chevron + bolt/shield)
    ctx.beginPath(); ctx.arc(0, 0, s * 0.72, 0, TAU); ctx.stroke();
    ctx.fillStyle = '#58f0ff';
    ctx.beginPath(); ctx.moveTo(0, -s * 0.54); ctx.lineTo(s * 0.42, s * 0.08); ctx.lineTo(s * 0.14, s * 0.08); ctx.lineTo(s * 0.14, s * 0.52); ctx.lineTo(-s * 0.14, s * 0.52); ctx.lineTo(-s * 0.14, s * 0.08); ctx.lineTo(-s * 0.42, s * 0.08); ctx.closePath(); ctx.fill();
  } else if (id.includes('eng')) {
    // Engineer wrench/gear icon
    ctx.beginPath(); ctx.arc(0, -s * 0.25, s * 0.35, 0, TAU); ctx.stroke();
    ctx.fillRect(-s * 0.14, s * 0.06, s * 0.28, s * 0.62);
  } else if (id.includes('zone') || id.includes('blackhand') || id.includes('shock')) {
    // Heavy elite infantry silhouette
    ctx.fillRect(-s * 0.42, -s * 0.18, s * 0.84, s * 0.68);
    ctx.beginPath(); ctx.arc(0, -s * 0.44, s * 0.24, 0, TAU); ctx.fill();
    ctx.fillStyle = id.includes('blackhand') ? '#ff8828' : '#58e4ff';
    ctx.fillRect(s * 0.28, -s * 0.06, s * 0.58, s * 0.16);
  } else if (id.includes('jugg') || id.includes('avatar') || id.includes('tripod')) {
    // Towering giant mech/walker silhouette!
    ctx.fillRect(-s * 0.48, -s * 0.68, s * 0.96, s * 0.56);
    ctx.lineWidth = Math.max(2, sz * 0.11);
    ctx.beginPath(); ctx.moveTo(-s * 0.3, -s * 0.1); ctx.lineTo(-s * 0.56, s * 0.72); ctx.moveTo(s * 0.3, -s * 0.1); ctx.lineTo(s * 0.56, s * 0.72);
    if (id.includes('tripod')) { ctx.moveTo(0, -s * 0.1); ctx.lineTo(0, s * 0.76); }
    ctx.stroke();
  } else if (id.includes('stealth')) {
    // Stealth faceted triangle tank
    ctx.beginPath(); ctx.moveTo(0, -s * 0.68); ctx.lineTo(s * 0.82, s * 0.54); ctx.lineTo(-s * 0.82, s * 0.54); ctx.closePath(); ctx.stroke();
    ctx.fillStyle = '#ff4858'; ctx.fillRect(-s * 0.25, s * 0.04, s * 0.5, s * 0.18);
  } else if (id.includes('surveyor') || id.includes('emissary') || id.includes('explorer')) {
    // Expansion Outpost crawler + beacon
    ctx.fillRect(-s * 0.74, s * 0.12, s * 1.48, s * 0.42);
    ctx.beginPath(); ctx.moveTo(0, s * 0.12); ctx.lineTo(0, -s * 0.58); ctx.stroke();
    ctx.fillStyle = '#56ff88'; ctx.beginPath(); ctx.arc(0, -s * 0.62, s * 0.2, 0, TAU); ctx.fill();
  } else if (id.includes('rifle') || id.includes('militant') || id.includes('buzzer')) {
    for (const ox of [-s * 0.48, 0, s * 0.48]) {
      const oy = ox === 0 ? -s * 0.14 : s * 0.04;
      ctx.beginPath(); ctx.arc(ox, oy - s * 0.32, s * 0.16, 0, TAU); ctx.fill();
      ctx.fillRect(ox - s * 0.14, oy - s * 0.12, s * 0.28, s * 0.54);
    }
  } else if (id.includes('missile') || id.includes('rocket') || id.includes('disint')) {
    for (const ox of [-s * 0.3, s * 0.3]) {
      ctx.beginPath(); ctx.arc(ox, -s * 0.34, s * 0.16, 0, TAU); ctx.fill();
      ctx.fillRect(ox - s * 0.14, -s * 0.14, s * 0.28, s * 0.56);
    }
    ctx.lineWidth = Math.max(2, sz * 0.12);
    ctx.beginPath(); ctx.moveTo(-s * 0.65, s * 0.18); ctx.lineTo(s * 0.72, -s * 0.58); ctx.stroke();
  } else if (id.includes('harv')) {
    ctx.fillRect(-s * 0.82, s * 0.08, s * 1.64, s * 0.46);
    ctx.fillRect(s * 0.12, -s * 0.38, s * 0.58, s * 0.46);
    ctx.fillStyle = '#48ff84'; ctx.fillRect(-s * 0.72, -s * 0.36, s * 0.76, s * 0.42);
  } else if (id.includes('pitbull') || id.includes('bike') || id.includes('seeker')) {
    ctx.fillRect(-s * 0.72, -s * 0.12, s * 1.44, s * 0.38);
    ctx.beginPath(); ctx.arc(-s * 0.46, s * 0.38, s * 0.22, 0, TAU); ctx.arc(s * 0.46, s * 0.38, s * 0.22, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(0, -s * 0.12); ctx.lineTo(s * 0.62, -s * 0.54); ctx.stroke();
  } else if (id.includes('mammoth')) {
    ctx.fillRect(-s * 0.86, s * 0.06, s * 1.72, s * 0.48);
    ctx.fillRect(-s * 0.52, -s * 0.38, s * 0.96, s * 0.44);
    ctx.lineWidth = Math.max(1.8, sz * 0.09);
    ctx.beginPath(); ctx.moveTo(s * 0.32, -s * 0.26); ctx.lineTo(s * 0.94, -s * 0.26); ctx.moveTo(s * 0.32, -s * 0.06); ctx.lineTo(s * 0.94, -s * 0.06); ctx.stroke();
  } else if (id.includes('flame')) {
    ctx.fillRect(-s * 0.82, s * 0.08, s * 1.38, s * 0.44);
    ctx.fillRect(-s * 0.45, -s * 0.32, s * 0.75, s * 0.4);
    ctx.fillStyle = '#ff8028';
    ctx.beginPath(); ctx.moveTo(s * 0.3, -s * 0.12); ctx.lineTo(s * 0.95, -s * 0.42); ctx.lineTo(s * 0.88, s * 0.12); ctx.closePath(); ctx.fill();
  } else if (id.includes('orca') || id.includes('venom') || id.includes('stormrider')) {
    ctx.beginPath(); ctx.moveTo(0, -s * 0.78); ctx.lineTo(s * 0.24, -s * 0.1); ctx.lineTo(s * 0.88, s * 0.18); ctx.lineTo(s * 0.88, s * 0.42);
    ctx.lineTo(s * 0.2, s * 0.28); ctx.lineTo(0, s * 0.76); ctx.lineTo(-s * 0.2, s * 0.28); ctx.lineTo(-s * 0.88, s * 0.42); ctx.lineTo(-s * 0.88, s * 0.18); ctx.lineTo(-s * 0.24, -s * 0.1); ctx.closePath(); ctx.fill();
  } else {
    ctx.fillRect(-s * 0.8, s * 0.1, s * 1.6, s * 0.44);
    ctx.fillRect(-s * 0.42, -s * 0.3, s * 0.76, s * 0.4);
    ctx.lineWidth = Math.max(1.8, sz * 0.1);
    ctx.beginPath(); ctx.moveTo(s * 0.26, -s * 0.14); ctx.lineTo(s * 0.92, -s * 0.14); ctx.stroke();
  }
  ctx.restore();
}

// =========================================================================
// Crisp Tactical HUD Canvas Drawing
// =========================================================================
function drawUI() {
  const ctx = UI.ctx; if (!ctx || !G.teams.length) return;
  const W = R.dw, H = R.dh;
  const cssW = W / R.dpr, cssH = H / R.dpr;
  // Responsive Multi-Platform UI Scale: bold & crystal-clear on PC/4K monitors, compact & thumb-friendly on phones!
  const isPhoneLand = UI.touch && cssH < 540;
  const deskBoost = (!isPhoneLand && cssW >= 900) ? clamp(Math.min(cssW / 980, cssH / 590), 1.24, 1.58) : ((!isPhoneLand && cssW >= 620) ? 1.10 : 1.0);
  const d = R.dpr * deskBoost;
  const [sL, sT, sR, sB] = R.safe;
  const team = G.teams[G.myTeam] || G.teams[0];
  const fac = team.faction, isGdi = fac === 'gdi', isScrin = fac === 'scrin';
  const accent = factionHex(fac);
  const accentDim = isGdi ? 'rgba(240,184,68,0.26)' : isScrin ? 'rgba(168,108,255,0.28)' : 'rgba(255,58,68,0.26)';
  const panelBg = 'rgba(7,12,15,0.88)';
  const pad = 10 * d, topY = sT + pad, barH = 34 * d;
  const compact = cssW < 780 || isPhoneLand, narrow = cssW < 580;

  ctx.clearRect(0, 0, W, H);
  UI.btns.length = 0; UI.mapRect = null;

  const chamferPath = (x, y, w, h, c) => {
    ctx.beginPath();
    ctx.moveTo(x + c, y); ctx.lineTo(x + w - c, y); ctx.lineTo(x + w, y + c);
    ctx.lineTo(x + w, y + h - c); ctx.lineTo(x + w - c, y + h); ctx.lineTo(x + c, y + h);
    ctx.lineTo(x, y + h - c); ctx.lineTo(x, y + c); ctx.closePath();
  };

  const box = (x, y, w, h, fill = panelBg, stroke = accent, lw = 1.25 * d) => {
    const isBtn = !UI.touch && w <= 360 * d && h >= 18 * d && h <= 68 * d;
    const hov = isBtn && UI.mx >= x && UI.mx <= x + w && UI.my >= y && UI.my <= y + h;
    const ch = (w >= 44 * d && h >= 22 * d) ? Math.min(7 * d, h * 0.22) : 0;
    ctx.save();
    if (ch > 0) chamferPath(x, y, w, h, ch);
    else { ctx.beginPath(); ctx.rect(x, y, w, h); }
    ctx.fillStyle = fill;
    ctx.fill();
    // Modern frosted sci-fi glass vertical sheen
    if (h >= 16 * d) {
      const gr = ctx.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, hov ? 'rgba(255,255,255,0.20)' : 'rgba(255,255,255,0.09)');
      gr.addColorStop(0.45, hov ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.015)');
      gr.addColorStop(1, 'rgba(0,0,0,0.22)');
      ctx.fillStyle = gr;
      ctx.fill();
    }
    // Subtle animated holographic scanline on major modal/deck panels
    if (w >= 260 * d && h >= 180 * d) {
      ctx.save(); ctx.clip();
      const sy = y + ((G.t * 42 * d) % (h + 60 * d)) - 30 * d;
      const sg = ctx.createLinearGradient(0, sy - 18 * d, 0, sy + 18 * d);
      sg.addColorStop(0, 'rgba(110,255,180,0)');
      sg.addColorStop(0.5, 'rgba(110,255,180,0.05)');
      sg.addColorStop(1, 'rgba(110,255,180,0)');
      ctx.fillStyle = sg; ctx.fillRect(x, sy - 18 * d, w, 36 * d);
      ctx.restore();
    }
    if (stroke) {
      if (hov) { ctx.shadowColor = stroke; ctx.shadowBlur = 12 * d; }
      ctx.strokeStyle = hov ? '#ffffff' : stroke;
      ctx.lineWidth = hov ? Math.max(lw, 1.7 * d) : lw;
      ctx.stroke();
      ctx.shadowBlur = 0;
      // Top bevel edge highlight
      ctx.fillStyle = hov ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.16)';
      ctx.fillRect(x + ch + 1, y + 1, Math.max(0, w - ch * 2 - 2), 1.1 * d);
      // Tactical corner accent brackets on larger panels
      if (w >= 110 * d && h >= 32 * d && ch === 0) {
        const ck = 7 * d, ct = 2 * d;
        ctx.fillStyle = stroke;
        ctx.fillRect(x, y, ck, ct); ctx.fillRect(x, y, ct, ck);
        ctx.fillRect(x + w - ck, y, ck, ct); ctx.fillRect(x + w - ct, y, ct, ck);
        ctx.fillRect(x, y + h - ct, ck, ct); ctx.fillRect(x, y + h - ck, ct, ck);
        ctx.fillRect(x + w - ck, y + h - ct, ck, ct); ctx.fillRect(x + w - ct, y + h - ck, ct, ck);
      }
    }
    ctx.restore();
  };
  const txt = (str, x, y, sz, col = '#eef6f2', align = 'left', bold = true) => {
    const ar = isAr();
    const s = ar ? T(String(str)) : String(str);
    const hasAr = ar && /[\u0600-\u06FF]/.test(s);
    const px = Math.round(sz * (hasAr ? 1.08 : 1.06) * d);
    ctx.font = (bold ? '700 ' : '500 ') + px + 'px ' + (hasAr ? "'Tahoma','Segoe UI','Noto Sans Arabic','Arial',sans-serif" : "'Segoe UI','Inter','Roboto',system-ui,sans-serif");
    ctx.direction = hasAr ? 'rtl' : 'ltr';
    ctx.textAlign = align; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    ctx.fillText(s, x + 0.8 * d, y + 0.9 * d);
    ctx.fillStyle = col;
    ctx.fillText(s, x, y);
    ctx.direction = 'ltr';
  };
  const wrapTxt = (str, cx, y0, maxW, lineH, sz, col = '#dceee2', bold = false) => {
    const ar = isAr();
    const hasAr = ar && /[\u0600-\u06FF]/.test(str);
    const px = Math.round(sz * (hasAr ? 1.08 : 1.06) * d);
    ctx.font = (bold ? '700 ' : '500 ') + px + 'px ' + (hasAr ? "'Tahoma','Segoe UI','Noto Sans Arabic','Arial',sans-serif" : "'Segoe UI','Inter','Roboto',system-ui,sans-serif");
    ctx.direction = hasAr ? 'rtl' : 'ltr';
    ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const words = str.split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? (cur + ' ' + w) : w;
      if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; }
      else cur = test;
    }
    if (cur) lines.push(cur);
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], cx, y0 + i * lineH);
    ctx.direction = 'ltr';
    return lines.length;
  };
  const addBtn = (x, y, w, h, onClick, onRight = null) => UI.btns.push({ x, y, w, h, onClick, onRight });

  // 0A. Cinema Mode
  if (UI.cinema && G.phase === 'play') {
    const bw = 96 * d, bh = 32 * d, bx = W - sR - pad - bw, by = topY;
    box(bx, by, bw, bh, 'rgba(6,10,9,0.78)', 'rgba(130,220,165,0.7)');
    txt('EXIT CAM', bx + bw * 0.5, by + bh * 0.5, 10, '#e8fff0', 'center');
    addBtn(bx, by, bw, bh, () => { UI.cinema = false; sfx('click', CAM.x, CAM.z, 0.5); });
    txt('TIBERIUM WATCH · 100% EDITION', sL + pad + 2 * d, H - sB - pad - 8 * d, 10, 'rgba(210,245,225,0.68)', 'left', false);
    return;
  }

  // 0B. Live Cinematic Title Screen (3 Factions: GDI · NOD · SCRIN + Campaign + Tutorial + EN/عربي + P2P!)
  if (G.phase === 'title') {
    const pf = G.playerFaction, pAcc = factionHex(pf);
    const pDim = pf === 'gdi' ? 'rgba(240,184,68,0.28)' : pf === 'scrin' ? 'rgba(168,108,255,0.30)' : 'rgba(255,58,68,0.28)';
    const gTop = ctx.createLinearGradient(0, 0, 0, Math.min(H * 0.32, 230 * d));
    gTop.addColorStop(0, 'rgba(3,7,9,0.90)'); gTop.addColorStop(1, 'rgba(3,7,9,0)');
    ctx.fillStyle = gTop; ctx.fillRect(0, 0, W, Math.min(H * 0.32, 230 * d));
    const gBot = ctx.createLinearGradient(0, H - Math.min(H * 0.58, 440 * d), 0, H);
    gBot.addColorStop(0, 'rgba(3,7,9,0)'); gBot.addColorStop(0.48, 'rgba(3,7,9,0.84)'); gBot.addColorStop(1, 'rgba(3,7,9,0.96)');
    ctx.fillStyle = gBot; ctx.fillRect(0, H - Math.min(H * 0.58, 440 * d), W, Math.min(H * 0.58, 440 * d));

    const spW = (UI.titleHide ? 104 : 88) * d, spX = W - sR - pad - spW;
    box(spX, topY, spW, 32 * d, 'rgba(8,15,18,0.84)', 'rgba(120,210,165,0.65)');
    txt(UI.titleHide ? 'SHOW MENU' : 'SPECTATE', spX + spW * 0.5, topY + 16 * d, 9.8, '#e2faec', 'center');
    addBtn(spX, topY, spW, 32 * d, () => { UI.titleHide = !UI.titleHide; sfx('click', CAM.x, CAM.z, 0.5); });

    const hdW = 74 * d, hdX = spX - hdW - 6 * d;
    box(hdX, topY, hdW, 32 * d, R.hdMode ? 'rgba(24,84,118,0.90)' : 'rgba(18,22,20,0.86)', R.hdMode ? '#58e0ff' : '#96a89c');
    txt(R.hdMode ? 'HD PBR' : 'RETRO', hdX + hdW * 0.5, topY + 16 * d, 9.8, R.hdMode ? '#e6fbff' : '#d0dcd4', 'center');
    addBtn(hdX, topY, hdW, 32 * d, () => { setVisualMode(!R.hdMode); sfx('click', CAM.x, CAM.z, 0.5); });

    // Language Toggle Pill (EN | عربي)
    const lgW = 78 * d, lgX = hdX - lgW - 6 * d;
    box(lgX, topY, lgW, 32 * d, isAr() ? 'rgba(26,102,64,0.92)' : 'rgba(18,24,26,0.88)', isAr() ? '#56ff88' : '#a8c8b6');
    txt('EN | عربي', lgX + lgW * 0.5, topY + 16 * d, 9.6, '#f2fff6', 'center');
    addBtn(lgX, topY, lgW, 32 * d, () => { setLang(isAr() ? 'en' : 'ar'); sfx('click', CAM.x, CAM.z, 0.55); });

    const titleY = sT + (narrow ? 72 : 54) * d;
    ctx.save();
    ctx.shadowColor = 'rgba(72,255,142,0.58)'; ctx.shadowBlur = 22 * d;
    txt('TIBERIUM WATCH', W * 0.5, titleY, narrow ? 25 : 36, '#f4fff8', 'center', true);
    ctx.restore();
    const lineW = Math.min(W - 60 * d, (narrow ? 270 : 410) * d);
    const lg = ctx.createLinearGradient(W * 0.5 - lineW * 0.5, 0, W * 0.5 + lineW * 0.5, 0);
    lg.addColorStop(0, 'rgba(86,240,136,0)'); lg.addColorStop(0.5, '#56f088'); lg.addColorStop(1, 'rgba(86,240,136,0)');
    ctx.fillStyle = lg; ctx.fillRect(W * 0.5 - lineW * 0.5, titleY + (narrow ? 20 : 26) * d, lineW, 2 * d);
    txt('GDI · NOD · SCRIN  |  1v1 · 1v1v1 · 2v2 · P2P', W * 0.5, titleY + (narrow ? 34 : 40) * d, narrow ? 8.8 : 10.6, '#9cf0bc', 'center', true);

    if (UI.titleHide) {
      txt('LIVE AI SKIRMISH · PINCH/TWIST OR Q/E TO ORBIT', W * 0.5, H - sB - pad - 14 * d, 10, 'rgba(200,235,215,0.78)', 'center', false);
      return;
    }

    const deckW = Math.min(W - 22 * d, 514 * d);
    const deckH = Math.min(H - titleY - 62 * d, (narrow ? 278 : 286) * d);
    const dx = (W - deckW) * 0.5, dy = H - sB - pad - deckH - 4 * d;
    box(dx, dy, deckW, deckH, 'rgba(6,11,14,0.92)', pAcc, 1.8 * d);
    addBtn(dx, dy, deckW, deckH, () => {});
    // Dynamic glowing faction trim bar at top of Command Deck
    const dg = ctx.createLinearGradient(dx, 0, dx + deckW, 0);
    dg.addColorStop(0, 'rgba(86,240,136,0)'); dg.addColorStop(0.5, pAcc); dg.addColorStop(1, 'rgba(86,240,136,0)');
    ctx.fillStyle = dg; ctx.fillRect(dx + 16 * d, dy + 1, deckW - 32 * d, 2.5 * d);

    // Row 1: 3 Faction Cards (GDI | NOD | SCRIN!)
    const fPad = 11 * d, fw = (deckW - fPad * 2 - 14 * d) / 3, fh = 46 * d, fy = dy + 11 * d;
    const facs = [['gdi', 'GDI', 'Rail · Ion'], ['nod', 'NOD', 'Stealth · Nuke'], ['scrin', 'SCRIN', 'Tripod · Rift']];
    for (let i = 0; i < 3; i++) {
      const [f, fn, fsub] = facs[i], on = pf === f, fc = factionHex(f);
      const fx = dx + fPad + i * (fw + 7 * d);
      box(fx, fy, fw, fh, on ? (f === 'gdi' ? 'rgba(240,184,68,0.28)' : f === 'scrin' ? 'rgba(168,108,255,0.30)' : 'rgba(255,58,68,0.28)') : 'rgba(14,21,25,0.88)', on ? fc : 'rgba(120,148,136,0.42)', on ? 1.8 * d : 1.1 * d);
      drawFactionEmblem(ctx, fx + 20 * d, fy + fh * 0.5, 11 * d, f, on ? fc : '#7c9288');
      txt(fn, fx + 38 * d, fy + 16 * d, 11.8, on ? '#ffffff' : '#adc2b8', 'left');
      txt(fsub, fx + 38 * d, fy + 32 * d, narrow ? 7.6 : 8.5, on ? fc : '#74887e', 'left', false);
      addBtn(fx, fy, fw, fh, () => {
        if (G.playerFaction !== f) {
          G.playerFaction = f;
          setupSkirmish(G.zoneIdx, f, G.diff, 'demo', 'title');
          for (let k = 0; k < 45; k++) step(1 / 20);
        }
        sfx('click', CAM.x, CAM.z, 0.55);
      });
    }

    // Row 2: Live 5-Map / Zone Switcher (Dustbowl · Small Town · Rampage · Pipeline · Badlands!)
    const zy = fy + fh + 9 * d, zh = 38 * d, zGap = 5 * d, zw = (deckW - fPad * 2 - zGap * 4) / 5;
    const zLabels = [
      ['YELLOW', 'Dustbowl', '#e8c458'],
      ['BLUE', 'Town', '#58b8ff'],
      ['RED', 'Rampage', '#48ff7c'],
      ['INDUS', 'Pipeline', '#f09c48'],
      ['CANYON', 'Badlands', '#e86e48'],
    ];
    for (let i = 0; i < 5; i++) {
      const on = G.zoneIdx === i, zc = zLabels[i][2];
      const zx = dx + fPad + i * (zw + zGap);
      box(zx, zy, zw, zh, on ? 'rgba(32,62,48,0.88)' : 'rgba(12,18,22,0.86)', on ? zc : 'rgba(110,136,126,0.38)', on ? 1.6 * d : 1 * d);
      ctx.fillStyle = zc; ctx.fillRect(zx + 5 * d, zy + 1.5 * d, zw - 10 * d, 2.2 * d);
      txt(zLabels[i][0], zx + zw * 0.5, zy + 14 * d, narrow ? 7.6 : 8.4, on ? '#ffffff' : '#a8beb4', 'center');
      txt(zLabels[i][1], zx + zw * 0.5, zy + 27 * d, narrow ? 7.2 : 8.1, on ? zc : '#6e8278', 'center', false);
      addBtn(zx, zy, zw, zh, () => {
        if (G.zoneIdx !== i) startSectorTransition(i, 'title', 'demo');
        sfx('click', CAM.x, CAM.z, 0.55);
      });
    }

    // Row 3: Launch Buttons (EPIC CLASH | CLASSIC) with subtle live pulse!
    const pulse = 0.5 + 0.5 * Math.sin(G.t * 3.5);
    const py = zy + zh + 9 * d, ph = 44 * d, pw = (deckW - fPad * 2 - 9 * d) * 0.5;
    box(dx + fPad, py, pw, ph, 'rgba(26,122,64,0.94)', '#66ff96', (1.7 + pulse * 0.45) * d);
    txt('EPIC CLASH', dx + fPad + pw * 0.5, py + 15.5 * d, 12.2, '#ffffff', 'center');
    txt('Full Tech · Superweapons', dx + fPad + pw * 0.5, py + 31 * d, 8.2, '#c8ffe0', 'center', false);
    addBtn(dx + fPad, py, pw, ph, () => {
      AU.unlock(); TUT.stop(); if (typeof CAMP !== 'undefined') CAMP.stop(); G.matchMode = '1v1'; CAM.tyaw = PI / 4;
      startSectorTransition(G.zoneIdx, 'play', 'epic'); sfx('deploy', 0, 0, 0.9);
    });
    const sx2 = dx + fPad + pw + 9 * d;
    box(sx2, py, pw, ph, pDim, pAcc, 1.6 * d);
    txt('CLASSIC 1v1', sx2 + pw * 0.5, py + 15.5 * d, 11.8, '#ffffff', 'center');
    txt('Build Base · Fog of War', sx2 + pw * 0.5, py + 31 * d, 8.2, '#f0e2be', 'center', false);
    addBtn(sx2, py, pw, ph, () => {
      AU.unlock(); TUT.stop(); if (typeof CAMP !== 'undefined') CAMP.stop(); G.matchMode = '1v1'; CAM.tyaw = PI / 4;
      startSectorTransition(G.zoneIdx, 'play', 'classic'); sfx('deploy', 0, 0, 0.9);
    });

    // Row 4: 1v1v1 THREE-WAY FFA | 2v2 ALLY | VS BROTHER (P2P)!
    const r4y = py + ph + 8 * d, r4h = 36 * d, r4Gap = 7 * d, w3 = (deckW - fPad * 2 - r4Gap * 2) / 3;
    const x4a = dx + fPad, x4b = x4a + w3 + r4Gap, x4c = x4b + w3 + r4Gap;
    box(x4a, r4y, w3, r4h, 'rgba(122,58,18,0.92)', '#ffb050', 1.4 * d);
    txt('1v1v1 FFA', x4a + w3 * 0.5, r4y + r4h * 0.5, narrow ? 9.0 : 10.0, '#fff2de', 'center');
    addBtn(x4a, r4y, w3, r4h, () => {
      AU.unlock(); TUT.stop(); if (typeof CAMP !== 'undefined') CAMP.stop(); G.matchMode = '1v1v1'; CAM.tyaw = PI / 4;
      startSectorTransition(G.zoneIdx, 'play', 'classic'); sfx('deploy', 0, 0, 0.9);
    });
    box(x4b, r4y, w3, r4h, 'rgba(24,62,84,0.92)', '#5ce0ff', 1.4 * d);
    txt('2v2 ALLY', x4b + w3 * 0.5, r4y + r4h * 0.5, narrow ? 9.0 : 10.0, '#e4faff', 'center');
    addBtn(x4b, r4y, w3, r4h, () => {
      AU.unlock(); TUT.stop(); if (typeof CAMP !== 'undefined') CAMP.stop(); G.matchMode = '2v2'; CAM.tyaw = PI / 4;
      startSectorTransition(G.zoneIdx, 'play', 'classic'); sfx('deploy', 0, 0, 0.9);
    });
    box(x4c, r4y, w3, r4h, 'rgba(78,38,122,0.92)', '#c880ff', 1.4 * d);
    txt('VS BROTHER', x4c + w3 * 0.5, r4y + r4h * 0.5, narrow ? 9.0 : 10.0, '#f8ebff', 'center');
    addBtn(x4c, r4y, w3, r4h, () => { AU.unlock(); TUT.stop(); NET.openModal(); sfx('click', 0, 0, 0.6); });

    // Row 5: Interactive Guided Boot-Camp Tutorial + 3-Mission Story Campaign!
    const r5y = r4y + r4h + 8 * d, r5h = 40 * d, fullW = deckW - fPad * 2, w2 = (fullW - 9 * d) * 0.5;
    box(dx + fPad, r5y, w2, r5h, 'rgba(20,78,68,0.92)', '#ffe058', 1.5 * d);
    txt('PLAY TUTORIAL', dx + fPad + w2 * 0.5, r5y + 14.5 * d, narrow ? 9.6 : 10.6, '#fff8d4', 'center');
    txt('Learn Controls · Build Base · Command Army', dx + fPad + w2 * 0.5, r5y + 28.5 * d, 7.5, '#c4f8dc', 'center', false);
    addBtn(dx + fPad, r5y, w2, r5h, () => {
      AU.unlock(); if (typeof CAMP !== 'undefined') CAMP.stop(); CAM.tyaw = PI / 4; TUT.start(); sfx('deploy', 0, 0, 0.85);
    });
    const cx2 = dx + fPad + w2 + 9 * d;
    box(cx2, r5y, w2, r5h, 'rgba(76,56,20,0.94)', '#ffe058', 1.5 * d);
    txt('CAMPAIGN (3)', cx2 + w2 * 0.5, r5y + 14.5 * d, narrow ? 9.6 : 10.6, '#fff5cc', 'center');
    txt('3 Story Missions · GDI vs Nod & Scrin', cx2 + w2 * 0.5, r5y + 28.5 * d, 7.5, '#fce098', 'center', false);
    addBtn(cx2, r5y, w2, r5h, () => {
      AU.unlock(); TUT.stop(); if (typeof CAMP !== 'undefined') CAMP.openModal(); sfx('click', 0, 0, 0.6);
    });

    txt('Auto-Parallel Factories · Tech Upgrades · Garrisons · Support Powers', W * 0.5, dy + deckH - 10 * d, 8.0, 'rgba(185,218,200,0.80)', 'center', false);
    return;
  }

  // 1. Projected 3D Tactical Paths, Rally Lines, Health/Cargo Bars, Veterancy & Popups
  if (G.phase === 'play') {
    ctx.save();
    ctx.setLineDash([6 * d, 5 * d]);
    ctx.lineDashOffset = -(G.t * 28 * d);
    ctx.lineWidth = 1.6 * d;
    for (const u of G.units) {
      if (u.dead || u.team !== G.myTeam || !G.sel.includes(u.id)) continue;
      if (u.path.length) {
        const col = u.order === 'attack' ? 'rgba(255,82,72,0.82)' : u.order === 'attackMove' ? 'rgba(255,156,64,0.82)' : u.reverse ? 'rgba(88,216,255,0.82)' : u.def.harv ? 'rgba(64,240,120,0.75)' : 'rgba(84,240,156,0.78)';
        ctx.strokeStyle = col;
        ctx.beginPath();
        const p0 = worldToScreen(u.x, u.y + 0.15, u.z);
        ctx.moveTo(p0.x, p0.y);
        let last = p0;
        for (const wp of u.path) {
          const p = worldToScreen(wp[0], G.M ? G.M.heightAt(wp[0], wp[1]) + 0.12 : 0.12, wp[1]);
          ctx.lineTo(p.x, p.y); last = p;
        }
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.moveTo(last.x, last.y - 4.5 * d); ctx.lineTo(last.x + 4.5 * d, last.y); ctx.lineTo(last.x, last.y + 4.5 * d); ctx.lineTo(last.x - 4.5 * d, last.y); ctx.closePath(); ctx.fill();
      }
    }
    for (const b of G.buildings) {
      if (b.dead || b.team !== G.myTeam || !G.sel.includes(b.id) || (b.type !== 'barracks' && b.type !== 'factory')) continue;
      const p0 = worldToScreen(b.x, b.y + 0.6, b.z);
      const p1 = worldToScreen(b.rallyX, G.M ? G.M.heightAt(b.rallyX, b.rallyZ) + 0.15 : 0.15, b.rallyZ);
      ctx.strokeStyle = 'rgba(88,216,255,0.82)';
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      txt('RALLY', p1.x, p1.y - 10 * d, 8.5, '#74e0ff', 'center');
    }
    ctx.restore();

    // Tiberium Spikes
    for (const sp of G.spikes) {
      const p = worldToScreen(sp.x, sp.y + 3.7, sp.z);
      if (sp.cap > 0.02) {
        const bw = 44 * d, bh = 5 * d;
        ctx.fillStyle = 'rgba(0,0,0,0.8)'; ctx.fillRect(p.x - bw / 2, p.y - bh, bw, bh);
        ctx.fillStyle = isAlly(sp.capTeam, G.myTeam) ? '#56ff88' : '#ff4448';
        ctx.fillRect(p.x - bw / 2 + 1, p.y - bh + 1, (bw - 2) * sp.cap, bh - 2);
        txt('CAPTURING', p.x, p.y - 10 * d, 8.5, isAlly(sp.capTeam, G.myTeam) ? '#8affb0' : '#ff8080', 'center');
      } else if (sp.owner >= 0) {
        const mine = isAlly(sp.owner, G.myTeam);
        txt(mine ? 'SPIKE +$18/s' : 'ENEMY SPIKE', p.x, p.y, 8, mine ? '#56ff88' : '#ff4848', 'center');
      }
    }

    // Garrison Badges
    for (const g of G.garrisons) {
      if (g.dead) continue;
      if (g.squads.length > 0 || G.sel.includes(g.id)) {
        const p = worldToScreen(g.x, g.y + (g.urban ? 2.8 : 2.1), g.z);
        const col = g.owner < 0 ? '#a8c0b4' : isAlly(g.owner, G.myTeam) ? '#56ff88' : '#ff4848';
        txt(g.squads.length ? (isAr() ? ('حامية ' + g.squads.length + '/2') : ('GARRISON ' + g.squads.length + '/2')) : 'GARRISONABLE', p.x, p.y, 8, col, 'center');
      }
    }

    // Tactical Map Ping Beacons
    for (const pg of G.pings) {
      const p0 = worldToScreen(pg.x, pg.y + 0.15, pg.z);
      const p1 = worldToScreen(pg.x, pg.y + 3.6, pg.z);
      const a = sat(pg.t * 1.4), bob = Math.sin(G.t * 7) * 4 * d;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = pg.col; ctx.lineWidth = 2.2 * d;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      ctx.fillStyle = pg.col;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y - 9 * d + bob); ctx.lineTo(p1.x + 7 * d, p1.y + bob);
      ctx.lineTo(p1.x, p1.y + 9 * d + bob); ctx.lineTo(p1.x - 7 * d, p1.y + bob);
      ctx.closePath(); ctx.fill();
      txt('PING!', p1.x, p1.y - 16 * d + bob, 9.2, pg.col, 'center');
      ctx.restore();
    }

    // Campaign Mission Target Marker
    for (const b of G.buildings) {
      if (b.dead || !b.isMissionTarget) continue;
      const p = worldToScreen(b.x, b.y + 3.2, b.z), bob = Math.sin(G.t * 5.5) * 4 * d;
      ctx.fillStyle = '#ff4848';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 8 * d + bob); ctx.lineTo(p.x + 7 * d, p.y + bob);
      ctx.lineTo(p.x, p.y + 8 * d + bob); ctx.lineTo(p.x - 7 * d, p.y + bob);
      ctx.closePath(); ctx.fill();
      txt('TARGET', p.x, p.y - 15 * d + bob, 9.2, '#ffd84a', 'center');
    }

    // Unit Health, Cargo, Stealth & Veterancy
    for (const u of G.units) {
      if (u.dead || !isEntityVisibleToPlayer(u)) continue;
      const sel = G.sel.includes(u.id);
      if (!sel && u.hp >= u.maxHp * 0.99 && !u.def.harv && !u.vet && !u.cloaked) continue;
      const p = worldToScreen(u.x, u.y + (u.def.air ? 0.9 : 1.35), u.z);
      const bw = (u.def.armor === 'heavy' ? 36 : 24) * d, bh = 4 * d;
      ctx.fillStyle = 'rgba(0,0,0,0.75)'; ctx.fillRect(p.x - bw / 2, p.y - bh, bw, bh);
      const pct = sat(u.hp / u.maxHp);
      const fr = u.team === G.myTeam, al = !fr && isAlly(u.team, G.myTeam);
      const foeCol = G.matchMode === '1v1v1' && G.teams[u.team] ? factionHex(G.teams[u.team].faction) : '#ff3844';
      ctx.fillStyle = fr ? (pct > 0.5 ? '#48f084' : pct > 0.25 ? '#f0c440' : '#ff4040') : al ? '#48d8ff' : foeCol;
      ctx.fillRect(p.x - bw / 2 + 1, p.y - bh + 1, (bw - 2) * pct, bh - 2);
      if (u.def.harv && u.cargo > 5) {
        ctx.fillStyle = u.cargoBlue ? '#38ccff' : '#30f068';
        ctx.fillRect(p.x - bw / 2 + 1, p.y + 1, (bw - 2) * sat(u.cargo / u.def.cap), 2.5 * d);
      }
      if (u.vet > 0) {
        txt(u.vet >= 3 ? '★★★' : u.vet === 2 ? '★★' : '★', p.x, p.y - 10 * d, 8.5, u.vet >= 3 ? '#ff9638' : '#ffd84a', 'center');
      } else if ((u.cloaked || u.cloakT > 0) && isAlly(u.team, G.myTeam)) {
        txt('STEALTH', p.x, p.y - 9 * d, 7.5, '#74c8ff', 'center');
      }
    }
    for (const b of G.buildings) {
      if (b.dead || !isEntityVisibleToPlayer(b)) continue;
      const sel = G.sel.includes(b.id);
      const isPri = b.team === G.myTeam && (b.type === 'barracks' || b.type === 'factory') && team.primaryBldg[b.type] === b.id && countBuilding(G.myTeam, b.type) > 1;
      if (!sel && b.hp >= b.maxHp * 0.99 && !b.repair && !isPri) continue;
      const p = worldToScreen(b.x, b.y + 2.8, b.z);
      if (sel || b.hp < b.maxHp * 0.99 || b.repair) {
        const bw = 48 * d, bh = 5 * d;
        ctx.fillStyle = 'rgba(0,0,0,0.8)'; ctx.fillRect(p.x - bw / 2, p.y - bh, bw, bh);
        const pct = sat(b.hp / b.maxHp);
        const fr = b.team === G.myTeam, al = !fr && isAlly(b.team, G.myTeam);
        const foeCol = G.matchMode === '1v1v1' && G.teams[b.team] ? factionHex(G.teams[b.team].faction) : '#ff3844';
        ctx.fillStyle = fr ? (pct > 0.5 ? '#48f084' : pct > 0.25 ? '#f0c440' : '#ff4040') : al ? '#48d8ff' : foeCol;
        ctx.fillRect(p.x - bw / 2 + 1, p.y - bh + 1, (bw - 2) * pct, bh - 2);
      }
      if (b.repair) txt('REPAIRING', p.x, p.y - 10 * d, 9, '#58d8ff', 'center');
      else if (isPri) txt('★ PRIMARY', p.x, p.y - 10 * d, 8.5, '#ffd84a', 'center');
    }

    for (const pop of FX.popups) {
      const p = worldToScreen(pop.x, pop.y, pop.z);
      const a = smooth(pop.life, pop.life - 0.55, pop.t) * smooth(0, 0.12, pop.t);
      ctx.save(); ctx.globalAlpha = a; ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = 4 * d;
      txt(pop.text, p.x, p.y, 10.5, pop.col, 'center');
      ctx.restore();
    }
  }

  // 2. Active Drag Selection Box
  if (UI.drag && UI.drag.mode === 'box' && UI.drag.moved) {
    const x = Math.min(UI.drag.x0, UI.drag.x1), y = Math.min(UI.drag.y0, UI.drag.y1);
    const w = Math.abs(UI.drag.x1 - UI.drag.x0), h = Math.abs(UI.drag.y1 - UI.drag.y0);
    ctx.fillStyle = 'rgba(64,240,120,0.12)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#56f088'; ctx.lineWidth = 1.5 * d; ctx.strokeRect(x, y, w, h);
  }

  // 3. Top Tactical Status Bar
  const statW = narrow ? Math.min(W - pad * 2 - 122 * d, 212 * d) : 278 * d;
  box(sL + pad, topY, statW, barH, panelBg, accent);
  ctx.fillStyle = '#36f06e';
  ctx.beginPath(); ctx.moveTo(sL + pad + 13 * d, topY + 7 * d); ctx.lineTo(sL + pad + 19 * d, topY + 17 * d);
  ctx.lineTo(sL + pad + 13 * d, topY + 27 * d); ctx.lineTo(sL + pad + 7 * d, topY + 17 * d); ctx.closePath(); ctx.fill();
  txt('$' + Math.round(team.creditsShown).toLocaleString(), sL + pad + 25 * d, topY + barH * 0.5, narrow ? 12.5 : 14, '#56f088', 'left');
  const pwX = sL + pad + (narrow ? 96 : 118) * d, pwW = (narrow ? 42 : 86) * d, pwH = 10 * d;
  ctx.fillStyle = '#18221e'; ctx.fillRect(pwX, topY + 12 * d, pwW, pwH);
  const pRat = team.powGen > 0 ? sat(team.powUse / team.powGen) : 1;
  ctx.fillStyle = team.lowPow ? (Math.sin(G.t * 10) > 0 ? '#ff3838' : '#881818') : (pRat > 0.85 ? '#f0b840' : '#48e878');
  ctx.fillRect(pwX + 1, topY + 13 * d, (pwW - 2) * sat(1 - Math.max(0, pRat - 0.15) * 0.5), pwH - 2);
  txt((team.lowPow ? (T('LOW') + ' ') : (narrow ? '' : (T('PWR') + ' '))) + team.powGen + '/' + team.powUse, pwX + pwW + 5 * d, topY + barH * 0.5, narrow ? 9 : 10, team.lowPow ? '#ff5444' : '#b8d0c0', 'left');

  const sbW = compact ? Math.min(212 * d, W * 0.60) : 224 * d;
  const ctrlRight = (UI.sidebarOpen && !compact) ? (W - sR - sbW - pad * 1.5) : (W - sR - pad);
  const midGapL = sL + pad + statW + 8 * d, midGapR = narrow ? ctrlRight - 120 * d : ctrlRight - 368 * d;
  if (!narrow && midGapR - midGapL >= 156 * d) {
    const midW = Math.min(234 * d, midGapR - midGapL), midX = midGapL + (midGapR - midGapL - midW) * 0.5;
    const isCamp = typeof CAMP !== 'undefined' && CAMP.active;
    box(midX, topY, midW, barH, panelBg, TUT.active || isCamp ? '#ffd84a' : NET.active ? '#c078ff' : G.matchMode === '1v1v1' ? '#ffa848' : 'rgba(130,170,150,0.45)');
    const mm = String(Math.floor(G.t / 60)).padStart(2, '0'), ss = String(Math.floor(G.t % 60)).padStart(2, '0');
    const tag = TUT.active ? (T('TUTORIAL') + ' · ') : isCamp ? (T('CAMPAIGN') + ' · ') : NET.active ? 'P2P · ' : (G.matchMode === '1v1v1' ? (T('1v1v1') + ' · ') : G.matchMode === '2v2' ? '2v2 · ' : '');
    txt(tag + (G.M ? tMapName(G.M.zone.mapName) : '') + ' · ' + mm + ':' + ss, midX + midW * 0.5, topY + barH * 0.5, 9.4, (TUT.active || isCamp) ? '#ffe878' : G.matchMode === '1v1v1' ? '#ffdca8' : '#d2e2d8', 'center');
  }

  // 3b. Campaign Mission Objective Banner
  if (typeof CAMP !== 'undefined' && CAMP.active && G.phase === 'play' && !UI.menuOpen) {
    const sbOff = (UI.sidebarOpen && !compact) ? sbW : 0;
    const obW = Math.min(W - sbOff - pad * 2, 390 * d), obH = 38 * d;
    const obX = Math.max(sL + pad, (W - sbOff - obW) * 0.5), obY = topY + barH + 6 * d;
    box(obX, obY, obW, obH, 'rgba(8,14,12,0.9)', '#ffd84a', 1.3 * d);
    txt(CAMP.getTitleText(), obX + obW * 0.5, obY + 12 * d, 9.2, '#ffd84a', 'center');
    txt(CAMP.getObjectiveText(), obX + obW * 0.5, obY + 26 * d, 8.6, '#e2f4ea', 'center', false);
  }
  const tutNeedsBuild = (typeof TUT !== 'undefined' && TUT.active && !!TUT.getHighlight() && !UI.sidebarOpen);
  const tutBtnPulse = 0.55 + 0.45 * Math.sin(G.t * 7.5);
  if (narrow) {
    const bW = 56 * d, mW = 54 * d;
    let rx = ctrlRight - bW;
    box(rx, topY, bW, barH, tutNeedsBuild ? 'rgba(110,86,16,0.94)' : accentDim, tutNeedsBuild ? '#ffd84a' : accent, tutNeedsBuild ? (1.8 + tutBtnPulse * 1.2) * d : 1.1 * d);
    txt(UI.sidebarOpen ? 'CLOSE' : 'BUILD', rx + bW * 0.5, topY + barH * 0.5, 10, '#fff', 'center');
    addBtn(rx, topY, bW, barH, () => { UI.sidebarOpen = !UI.sidebarOpen; sfx('click', CAM.x, CAM.z, 0.5); });
    rx -= mW + 5 * d;
    box(rx, topY, mW, barH, panelBg, 'rgba(130,170,150,0.45)');
    txt('MENU', rx + mW * 0.5, topY + barH * 0.5, 10, '#dce8e0', 'center');
    addBtn(rx, topY, mW, barH, () => { UI.menuOpen = !UI.menuOpen; sfx('click', CAM.x, CAM.z, 0.5); });
    if (!UI.sidebarOpen) {
      const rBtns = [
        { label: AU.muted ? 'MUTE' : 'SFX', w: 38 * d, fn: () => { AU.setMuted(!AU.muted); } },
        { label: G.paused ? 'PLAY' : 'II', w: 30 * d, fn: () => { G.paused = !G.paused; sfx('click', CAM.x, CAM.z, 0.5); } },
        { label: G.speed + 'x', w: 28 * d, fn: () => { G.speed = G.speed === 1 ? 2 : 1; sfx('click', CAM.x, CAM.z, 0.5); } },
        { label: G.fogEnabled ? 'FOG' : 'MAP', w: 34 * d, fn: () => { G.fogEnabled = !G.fogEnabled; updateFog(1); sfx('click', CAM.x, CAM.z, 0.5); } },
        { label: R.hdMode ? 'HD' : 'RET', w: 32 * d, fn: () => { setVisualMode(!R.hdMode); sfx('click', CAM.x, CAM.z, 0.5); } },
        { label: isAr() ? 'EN' : 'عربي', w: 36 * d, fn: () => { setLang(isAr() ? 'en' : 'ar'); sfx('click', CAM.x, CAM.z, 0.5); } },
      ];
      let bx = W - sR - pad;
      const by = H - sB - pad - 34 * d;
      for (const rb of rBtns) {
        bx -= rb.w;
        box(bx, by, rb.w, 34 * d, panelBg, 'rgba(130,170,150,0.45)');
        txt(rb.label, bx + rb.w * 0.5, by + 17 * d, 8.8, '#dce8e0', 'center');
        addBtn(bx, by, rb.w, 34 * d, rb.fn);
        bx -= 4 * d;
      }
    }
  } else {
    const qBtns = [
      { label: 'SKIRMISH', w: 64 * d, fn: () => { UI.menuOpen = !UI.menuOpen; sfx('click', CAM.x, CAM.z, 0.5); } },
      { label: isAr() ? 'EN' : 'عربي', w: 42 * d, lang: isAr(), fn: () => { setLang(isAr() ? 'en' : 'ar'); sfx('click', CAM.x, CAM.z, 0.5); } },
      { label: R.hdMode ? 'HD' : 'RETRO', w: 44 * d, hd: R.hdMode, fn: () => { setVisualMode(!R.hdMode); evaAlert(isAr() ? (R.hdMode ? 'الرسومات: دقة HD عالية' : 'الرسومات: نمط كلاسيك') : ('Visuals: ' + (R.hdMode ? 'FULL HD PBR' : 'RETRO DIORAMA')), '#74e0ff', 'click'); sfx('click', CAM.x, CAM.z, 0.5); } },
      { label: G.fogEnabled ? 'FOG:ON' : 'FOG:OFF', w: 52 * d, fn: () => { G.fogEnabled = !G.fogEnabled; updateFog(1); sfx('click', CAM.x, CAM.z, 0.5); } },
      { label: 'CAM', w: 34 * d, fn: () => { UI.cinema = true; sfx('click', CAM.x, CAM.z, 0.5); } },
      { label: G.speed + 'x', w: 26 * d, fn: () => { G.speed = G.speed === 1 ? 2 : 1; sfx('click', CAM.x, CAM.z, 0.5); } },
      { label: G.paused ? 'PLAY' : 'II', w: 30 * d, fn: () => { G.paused = !G.paused; sfx('click', CAM.x, CAM.z, 0.5); } },
      { label: AU.muted ? 'MUTE' : 'SFX', w: 34 * d, fn: () => { AU.setMuted(!AU.muted); } },
    ];
    if (compact || UI.touch || !UI.sidebarOpen) qBtns.unshift({ label: UI.sidebarOpen ? 'CLOSE' : 'BUILD', w: 54 * d, hi: true, tut: tutNeedsBuild, fn: () => { UI.sidebarOpen = !UI.sidebarOpen; sfx('click', CAM.x, CAM.z, 0.5); } });
    let qx = ctrlRight;
    for (const qb of qBtns) {
      qx -= qb.w;
      const bg = qb.tut ? 'rgba(110,86,16,0.94)' : qb.hi ? accentDim : qb.lang ? 'rgba(28,88,54,0.88)' : qb.hd ? 'rgba(26,74,98,0.88)' : panelBg;
      const bd = qb.tut ? '#ffd84a' : qb.hi ? accent : qb.lang ? '#56ff88' : qb.hd ? '#58d8ff' : 'rgba(130,170,150,0.45)';
      box(qx, topY, qb.w, barH, bg, bd, qb.tut ? (1.8 + tutBtnPulse * 1.2) * d : 1.1 * d);
      txt(qb.label, qx + qb.w * 0.5, topY + barH * 0.5, 9.0, (qb.hi || qb.hd || qb.lang || qb.tut) ? '#ffffff' : '#dce8e0', 'center');
      addBtn(qx, topY, qb.w, barH, qb.fn);
      qx -= 3.5 * d;
    }
  }

  // 4. EVA Tactical Alerts Feed (localized + auto-clear of Tutorial Coach Panel on compact screens!)
  const tutOverlap = (typeof TUT !== 'undefined' && TUT.active && G.phase === 'play' && !UI.menuOpen && compact);
  let ay = topY + barH + (tutOverlap ? (TUT.current().isFinal ? 150 : 136) : 16) * d;
  for (const al of G.alerts) {
    const a = sat(al.t * 1.5);
    const msg = isAr() ? tAlert(al.msg) : al.msg;
    const hasAr = isAr() && /[\u0600-\u06FF]/.test(msg);
    ctx.font = '700 ' + Math.round(10 * (hasAr ? 1.04 : 1.0) * d) + 'px ' + (hasAr ? "'Tahoma','Segoe UI','Noto Sans Arabic','Arial',sans-serif" : 'ui-monospace,Menlo,Consolas,monospace');
    const tw = Math.min(W - pad * 2, Math.max(96 * d, ctx.measureText(msg).width + 22 * d));
    ctx.globalAlpha = a;
    box(sL + pad, ay - 11 * d, tw, 22 * d, 'rgba(6,10,9,0.84)', al.col, 1 * d);
    txt(msg, hasAr ? (sL + pad + tw - 10 * d) : (sL + pad + 10 * d), ay, 10, al.col, hasAr ? 'right' : 'left');
    ctx.globalAlpha = 1;
    ay += 26 * d;
  }

  // 4b. Live Battle Chat Feed
  for (const ch of G.chats) {
    const a = sat(ch.t * 1.3);
    const isMe = ch.team === G.myTeam, isAl = !isMe && isAlly(ch.team, G.myTeam);
    const tag = T(isMe ? '[YOU]' : isAl ? '[ALLY]' : '[FOE]');
    const bodyTxt = ch.quickId ? T(ch.quickId) : ch.text;
    const line = tag + ' ' + bodyTxt;
    const col = isMe ? '#74e8ff' : isAl ? '#56ff88' : '#ff8c68';
    const hasAr = /[\u0600-\u06FF]/.test(line);
    ctx.font = '700 ' + Math.round(9.5 * d) + 'px ' + (hasAr ? "'Tahoma','Segoe UI','Noto Sans Arabic','Arial',sans-serif" : 'ui-monospace,Menlo,Consolas,monospace');
    const tw = Math.min(W - pad * 2, Math.max(92 * d, ctx.measureText(line).width + 20 * d));
    ctx.globalAlpha = a;
    box(sL + pad, ay - 10 * d, tw, 20 * d, 'rgba(6,12,15,0.82)', col, 0.9 * d);
    txt(line, hasAr ? (sL + pad + tw - 9 * d) : (sL + pad + 9 * d), ay, 9.2, col, hasAr ? 'right' : 'left');
    ctx.globalAlpha = 1;
    ay += 23 * d;
  }

  // 5. Classic C&C 3 Right Tactical Sidebar (5 Tabs + Support Powers + Parallel Indicators!)
  if (UI.sidebarOpen) {
    const sx = W - sR - sbW - pad * 0.5, sy = topY + (compact ? barH + 6 * d : 0), sh = H - sy - sB - pad * 0.5;
    box(sx, sy, sbW, sh, 'rgba(7,11,10,0.92)', accent, 1.5 * d);
    addBtn(sx, sy, sbW, sh, () => {});

    const hdrH = 24 * d;
    ctx.fillStyle = accentDim; ctx.fillRect(sx + 2, sy + 2, sbW - 4, hdrH);
    drawFactionEmblem(ctx, sx + 15 * d, sy + hdrH * 0.5 + 2, 8 * d, fac, accent);
    const hdrName = isGdi ? 'GDI COMMAND' : isScrin ? 'SCRIN OVERLORD' : 'NOD BROTHERHOOD';
    txt(hdrName, sx + sbW * 0.5 - 2 * d, sy + hdrH * 0.5 + 2, 10, accent, 'center');
    // Dedicated sidebar collapse button (always reachable on mobile portrait/landscape, tablet & desktop!)
    const closeW = Math.max(24 * d, hdrH), closeX = sx + sbW - closeW - 2, closeY = sy + 2;
    ctx.fillStyle = 'rgba(0,0,0,0.34)'; ctx.fillRect(closeX, closeY, closeW, hdrH);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1 * d; ctx.strokeRect(closeX, closeY, closeW, hdrH);
    txt('✕', closeX + closeW * 0.5, closeY + hdrH * 0.5 + 0.5 * d, 10.5, '#ffffff', 'center', false);
    addBtn(closeX - 4 * d, closeY - 4 * d, closeW + 8 * d, hdrH + 8 * d, () => { UI.sidebarOpen = false; sfx('click', CAM.x, CAM.z, 0.5); });

    // Radar Minimap with Fog of War + Allies + 3-Way FFA Faction Colors + Garrisons + Spikes!
    const mapSize = Math.min(sbW - 22 * d, compact ? 94 * d : 122 * d);
    const mx = sx + (sbW - mapSize) * 0.5, my = sy + hdrH + 6 * d;
    UI.mapRect = { x: mx, y: my, w: mapSize, h: mapSize };
    box(mx, my, mapSize, mapSize, '#050a08', team.hasRadar ? '#38c86c' : '#4a5450', 1.2 * d);
    if (team.hasRadar && G.M) {
      const cyw = Math.cos(CAM.yaw), syw = Math.sin(CAM.yaw);
      const toMap = (wx, wz) => {
        const u = ((wx * cyw - wz * syw) / (MAP_H * 2.3) + 0.5);
        const v = ((wx * syw + wz * cyw) / (MAP_H * 2.3) + 0.5);
        return [mx + clamp(u, 0.03, 0.97) * mapSize, my + clamp(v, 0.03, 0.97) * mapSize];
      };
      for (const n of G.M.tib) if (n.amount > 15 && isExploredAt(n.x, n.z)) {
        const [px, py] = toMap(n.x, n.z);
        ctx.fillStyle = n.blue ? '#30c8ff' : '#28e860';
        ctx.fillRect(px - 1.3 * d, py - 1.3 * d, 2.6 * d, 2.6 * d);
      }
      for (const sp of G.spikes) {
        const [px, py] = toMap(sp.x, sp.z);
        ctx.fillStyle = sp.owner < 0 ? '#ffffff' : isAlly(sp.owner, G.myTeam) ? '#56ff88' : (G.matchMode === '1v1v1' && G.teams[sp.owner] ? factionHex(G.teams[sp.owner].faction) : '#ff4448');
        ctx.beginPath(); ctx.moveTo(px, py - 3 * d); ctx.lineTo(px + 3 * d, py); ctx.lineTo(px, py + 3 * d); ctx.lineTo(px - 3 * d, py); ctx.closePath(); ctx.fill();
      }
      for (const g of G.garrisons) if (!g.dead) {
        const [px, py] = toMap(g.x, g.z);
        ctx.fillStyle = g.owner < 0 ? '#9ab0a4' : isAlly(g.owner, G.myTeam) ? '#56ff88' : '#ff4848';
        ctx.fillRect(px - 2 * d, py - 2 * d, 4 * d, 4 * d);
      }
      for (const b of G.buildings) if (!b.dead && isEntityVisibleToPlayer(b)) {
        const [px, py] = toMap(b.x, b.z);
        const foeC = G.matchMode === '1v1v1' && G.teams[b.team] ? factionHex(G.teams[b.team].faction) : '#ff3844';
        ctx.fillStyle = b.team === G.myTeam ? accent : isAlly(b.team, G.myTeam) ? '#48d8ff' : foeC;
        ctx.fillRect(px - 2.6 * d, py - 2.6 * d, 5.2 * d, 5.2 * d);
      }
      for (const u of G.units) if (!u.dead && isEntityVisibleToPlayer(u)) {
        const [px, py] = toMap(u.x, u.z);
        const foeC = G.matchMode === '1v1v1' && G.teams[u.team] ? factionHex(G.teams[u.team].faction) : '#ff444c';
        ctx.fillStyle = u.team === G.myTeam ? '#62ff9a' : isAlly(u.team, G.myTeam) ? '#48d8ff' : foeC;
        ctx.fillRect(px - 1.4 * d, py - 1.4 * d, 2.8 * d, 2.8 * d);
      }
      for (const pg of G.pings) {
        const [px, py] = toMap(pg.x, pg.z);
        const pr = (3 + ((pg.maxT - pg.t) * 14 % 11)) * d;
        ctx.strokeStyle = pg.col; ctx.lineWidth = 1.6 * d;
        ctx.beginPath(); ctx.arc(px, py, pr, 0, TAU); ctx.stroke();
        ctx.fillStyle = pg.col; ctx.fillRect(px - 2 * d, py - 2 * d, 4 * d, 4 * d);
      }
      ctx.strokeStyle = 'rgba(72,240,128,0.16)'; ctx.lineWidth = 1 * d;
      const sweepY = my + ((G.t * 32) % mapSize);
      ctx.beginPath(); ctx.moveTo(mx + 1, sweepY); ctx.lineTo(mx + mapSize - 1, sweepY); ctx.stroke();
      const [cx, cy] = toMap(CAM.x, CAM.z);
      const cw = (26 / CAM.zoom) / MAP_N * mapSize, ch = cw * (H / W);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1 * d;
      ctx.strokeRect(cx - cw * 0.5, cy - ch * 0.5, cw, ch);
    } else {
      ctx.fillStyle = 'rgba(60,120,80,0.08)';
      for (let i = 0; i < 14; i++) ctx.fillRect(mx + 2, my + ((G.t * 36 + i * 9) % (mapSize - 4)), mapSize - 4, 1.5 * d);
      txt(team.lowPow ? 'LOW POWER' : 'RADAR OFFLINE', mx + mapSize * 0.5, my + mapSize * 0.44, 9.5, '#8aa092', 'center');
      txt(team.lowPow ? 'Build Power Plant' : (isAr() ? ('ابنِ ' + tBldgName('tech', fac)) : ('Build ' + tBldgName('tech', fac))), mx + mapSize * 0.5, my + mapSize * 0.58, 8, '#5a7264', 'center', false);
    }

    // Utility Row: Repair, Sell, HQ
    const utilY = my + mapSize + 5 * d, utilH = 22 * d, uw = (sbW - 22 * d) / 3;
    const tools = [
      { l: 'REPAIR', on: G.mode === 'repair', fn: () => { G.mode = G.mode === 'repair' ? null : 'repair'; G.placing = null; } },
      { l: 'SELL',   on: G.mode === 'sell',   fn: () => { G.mode = G.mode === 'sell' ? null : 'sell'; G.placing = null; } },
      { l: 'HQ',     on: false,               fn: () => centerOnHQ() },
    ];
    for (let i = 0; i < 3; i++) {
      const tx = sx + 7 * d + i * (uw + 4 * d);
      box(tx, utilY, uw, utilH, tools[i].on ? accentDim : 'rgba(20,28,25,0.85)', tools[i].on ? accent : 'rgba(130,170,150,0.35)');
      txt(tools[i].l, tx + uw * 0.5, utilY + utilH * 0.5, 9, tools[i].on ? '#fff' : '#c8dad0', 'center');
      addBtn(tx, utilY, uw, utilH, tools[i].fn);
    }

    // Superweapon Bar + Support Powers Row (when Tech Center is online!)
    let curY = utilY + utilH + 5 * d;
    if (hasBuilding(G.myTeam, 'super')) {
      const swH = 24 * d, swW = sbW - 14 * d;
      const pct = team.superCharge / team.superMax;
      const swCol = isGdi ? '#48d4ff' : isScrin ? '#c078ff' : '#48ff6c';
      box(sx + 7 * d, curY, swW, swH, team.superReady ? 'rgba(40,110,120,0.55)' : 'rgba(14,22,20,0.9)', swCol);
      ctx.fillStyle = isGdi ? 'rgba(72,212,255,0.28)' : isScrin ? 'rgba(192,120,255,0.28)' : 'rgba(72,255,108,0.28)';
      ctx.fillRect(sx + 7 * d + 1, curY + 1, (swW - 2) * pct, swH - 2);
      const rem = Math.ceil(team.superMax - team.superCharge);
      const swName = isAr() ? (isGdi ? 'أيون ' : isScrin ? 'صدع ' : 'نووي ') : (isGdi ? 'ION ' : isScrin ? 'RIFT ' : 'NUKE ');
      const label = team.superReady ? (isGdi ? 'FIRE ION CANNON!' : isScrin ? 'OPEN RIFT!' : 'LAUNCH NUKE!') : (swName + rem + (isAr() ? 'ث' : 's'));
      txt(label, sx + sbW * 0.5, curY + swH * 0.5, 9.5, team.superReady ? '#ffffff' : swCol, 'center');
      if (team.superReady) addBtn(sx + 7 * d, curY, swW, swH, () => { G.mode = G.mode === 'super' ? null : 'super'; G.placing = null; sfx('click', CAM.x, CAM.z, 0.7); });
      curY += swH + 4 * d;
    }

    // Commander Support Powers (2 side-by-side tactical buttons when Tech Center is online!)
    if (hasBuilding(G.myTeam, 'tech')) {
      const pows = Object.keys(POWDEF).filter(k => POWDEF[k].faction === fac);
      const pH = 22 * d, pW = (sbW - 18 * d) * 0.5;
      for (let i = 0; i < pows.length; i++) {
        const pid = pows[i], pd = POWDEF[pid];
        const px = sx + 7 * d + i * (pW + 4 * d);
        const cd = team.powCd[pid] || 0;
        const rdy = canUsePower(team, pid);
        const on = G.mode === ('pow:' + pid);
        box(px, curY, pW, pH, on ? 'rgba(50,120,140,0.6)' : rdy ? 'rgba(18,32,28,0.92)' : 'rgba(10,14,13,0.75)', on ? '#fff' : rdy ? pd.col : 'rgba(90,110,100,0.35)');
        const lbl = cd > 0 ? (tPowShort(pid) + ' ' + Math.ceil(cd) + (isAr() ? 'ث' : 's')) : (tPowShort(pid) + ' $' + pd.cost);
        txt(lbl, px + pW * 0.5, curY + pH * 0.5, 7.8, on ? '#fff' : rdy ? pd.col : '#607468', 'center');
        if (rdy) addBtn(px, curY, pW, pH, () => { G.mode = on ? null : ('pow:' + pid); G.placing = null; sfx('click', CAM.x, CAM.z, 0.6); });
      }
      curY += pH + 5 * d;
    }

    // 5 Production Tabs: BLDG | DEF | INF | VEH | UPG (with pulsing gold tutorial highlight!)
    const tutHi = (typeof TUT !== 'undefined' && TUT.active) ? TUT.getHighlight() : null;
    const tutPulse = 0.55 + 0.45 * Math.sin(G.t * 7.5);
    const tabY = curY, tabH = 22 * d, tw = (sbW - 14 * d) / 5;
    const tabs = ['BLDG', 'DEF', 'INF', 'VEH', 'UPG'];
    for (let i = 0; i < 5; i++) {
      const tx = sx + 7 * d + i * tw;
      const act = UI.tab === i;
      const hiTab = tutHi && tutHi.tab === i && !act;
      const readyDot = (i === 0 && team.qBldg && team.qBldg.ready) || (i === 1 && team.qDef && team.qDef.ready)
        || (i === 4 && hasBuilding(G.myTeam, 'tech') && Object.keys(UPGDEF).some(k => canResearchUpgrade(team, k)));
      box(tx, tabY, tw - 1.5 * d, tabH, hiTab ? 'rgba(92,74,16,0.92)' : act ? accentDim : 'rgba(15,20,18,0.85)', hiTab ? '#ffd84a' : act ? accent : 'rgba(120,150,135,0.35)', hiTab ? (1.8 + tutPulse * 1.2) * d : 1.1 * d);
      txt(tabs[i], tx + (tw - 1.5 * d) * 0.5, tabY + tabH * 0.5, isAr() ? 7.6 : 8.2, (act || hiTab) ? '#fff' : '#a8beb0', 'center');
      if (readyDot) { ctx.fillStyle = i === 4 ? '#58e4ff' : '#48ff78'; ctx.beginPath(); ctx.arc(tx + tw - 5.5 * d, tabY + 4.5 * d, 2.5 * d, 0, TAU); ctx.fill(); }
      addBtn(tx, tabY, tw - 1.5 * d, tabH, () => { UI.tab = i; sfx('click', CAM.x, CAM.z, 0.5); });
    }

    // Auto-Parallel Producer Count Banner (when 2+ Barracks/War Factories are active!)
    let gridY = tabY + tabH + 5 * d;
    if (UI.tab === 2 || UI.tab === 3) {
      const pType = UI.tab === 2 ? 'barracks' : 'factory';
      const pCount = getProducers(G.myTeam, pType).length;
      if (pCount >= 2) {
        box(sx + 7 * d, gridY, sbW - 14 * d, 16 * d, 'rgba(30,78,52,0.72)', '#56ff88', 1 * d);
        txt(isAr() ? ('⚡ إنتاج متوازي ×' + pCount) : ('⚡ AUTO-PARALLEL ×' + pCount + ' ACTIVE'), sx + sbW * 0.5, gridY + 8 * d, 7.8, '#a6ffc4', 'center');
        gridY += 19 * d;
      }
    }

    // Build / Unit / Upgrade Grid
    const items = [];
    if (UI.tab <= 1) {
      for (const k of BUILD_ORDER) {
        if (BDEF[k].tab === UI.tab) items.push({ kind: 'bldg', id: k, name: tBldgName(k, fac), cost: BDEF[k].cost, avail: canBuildStructure(team, k) });
      }
    } else if (UI.tab <= 3) {
      for (const k in UDEF) {
        if (UDEF[k].faction === fac && UDEF[k].tab === UI.tab) items.push({ kind: 'unit', id: k, name: tUnitName(k), cost: UDEF[k].cost, avail: canTrainUnit(team, k) });
      }
    } else {
      for (const k in UPGDEF) {
        if (UPGDEF[k].faction === fac) {
          const done = !!team.upgrades[k];
          items.push({ kind: 'upg', id: k, name: tUpgShort(k), desc: tUpgDesc(k), cost: UPGDEF[k].cost, avail: canResearchUpgrade(team, k), done });
        }
      }
    }

    const availH = sy + sh - gridY - 4 * d;
    const cols = UI.tab === 4 ? 1 : 2;
    const rows = Math.max(1, Math.ceil(items.length / cols));
    const cellW = (sbW - 14 * d - (cols - 1) * 5 * d) / cols;
    const cellH = UI.tab === 4 ? Math.min(72 * d, Math.floor(availH / Math.max(2, rows)) - 5 * d)
                               : clamp(Math.floor(availH / Math.max(4, rows)) - 4 * d, 40 * d, compact ? 54 * d : 60 * d);

    for (let i = 0; i < items.length; i++) {
      const it = items[i], col = i % cols, row = Math.floor(i / cols);
      const cx = sx + 7 * d + col * (cellW + 5 * d), cy = gridY + row * (cellH + 4 * d);
      if (cy + cellH > sy + sh - 2 * d) break;
      let prog = 0, ready = false, count = 0, stalled = false;
      const uDef = it.kind === 'unit' ? UDEF[it.id] : null;
      const atMax = it.kind === 'unit' && isUnitAtLimit(team, it.id);
      const isSpecial = !!(uDef && (uDef.epic || uDef.hero));
      if (it.kind === 'bldg') {
        const slot = UI.tab === 1 ? 'qDef' : 'qBldg';
        const q = team[slot];
        if (q && q.type === it.id) { prog = q.prog; ready = q.ready; stalled = !!q.stalled; }
      } else if (it.kind === 'unit') {
        const q = UI.tab === 2 ? team.qInf : team.qVeh;
        for (let k = 0; k < q.length; k++) if (q[k].type === it.id) { count++; if (q[k].prog > prog) prog = q[k].prog; if (q[k].stalled) stalled = true; }
      } else if (it.kind === 'upg') {
        if (team.qUpg && team.qUpg.id === it.id) { prog = team.qUpg.prog; stalled = !!team.qUpg.stalled; }
      }
      const hasQueue = count > 0 || (it.kind === 'bldg' && (prog > 0 || ready)) || (it.kind === 'upg' && prog > 0);
      const placingThis = G.placing === it.id;
      const hiCard = tutHi && tutHi.item === it.id && it.avail;
      const specCol = uDef && uDef.epic ? '#ffbe44' : '#74e8ff';
      const border = it.done ? '#58e4ff' : (placingThis || ready) ? '#48ff78' : stalled ? '#ff4848' : hiCard ? '#ffd84a' : (it.avail ? (isSpecial ? specCol : accent) : 'rgba(90,105,98,0.3)');
      box(cx, cy, cellW, cellH, it.done ? 'rgba(20,56,64,0.85)' : it.avail ? 'rgba(18,26,23,0.92)' : 'rgba(10,13,12,0.65)', border, hiCard ? (2.0 + tutPulse * 1.4) * d : (placingThis || ready || stalled || it.done || (isSpecial && it.avail)) ? 1.7 * d : 1 * d);

      if (it.kind === 'upg') {
        if (prog > 0 && !ready && !it.done) {
          ctx.fillStyle = isGdi ? 'rgba(240,184,68,0.28)' : isScrin ? 'rgba(168,108,255,0.32)' : 'rgba(255,58,68,0.28)';
          ctx.fillRect(cx + 1, cy + cellH * (1 - prog), cellW - 2, cellH * prog - 1);
        }
        drawItemIcon(ctx, cx + 22 * d, cy + cellH * 0.5, 22 * d, it.id, fac, it.done ? '#58e4ff' : it.avail ? accent : '#485850');
        txt(it.name, cx + 42 * d, cy + 16 * d, 9.5, it.done ? '#58f0ff' : it.avail ? '#fff' : '#687870', 'left');
        txt(it.desc, cx + 42 * d, cy + 33 * d, 7.6, it.avail || it.done ? '#b0cec0' : '#4c5c54', 'left', false);
        txt(it.done ? 'RESEARCHED ✓' : (stalled ? T('NO $') : prog > 0 ? Math.round(prog * 100) + '%' : ('$' + it.cost + (isAr() ? ' · يتطلب قيادة' : ' · Req Tech'))), cx + 42 * d, cy + cellH - 12 * d, 8.2, it.done ? '#56ff88' : stalled ? '#ff5858' : it.avail ? '#96e8aa' : '#586860', 'left');
      } else {
        const pKey = it.kind === 'bldg' ? (fac + ':' + it.id) : it.id;
        if (typeof PORTRAIT_DIRTY !== 'undefined' && PORTRAIT_DIRTY[pKey]) {
          PORTRAIT_DIRTY[pKey] = false;
          if (typeof refreshUnitPortrait === 'function') refreshUnitPortrait(pKey);
        }
        const cameo = (typeof PORTRAITS !== 'undefined') ? PORTRAITS[pKey] : null;
        if (cameo) {
          ctx.save();
          ctx.beginPath(); ctx.rect(cx + 1, cy + 1, cellW - 2, cellH - 2); ctx.clip();
          ctx.globalAlpha = (it.avail || count > 0) ? 0.98 : 0.34;
          const iw = cellW - 2, ih = iw * (cameo.height / cameo.width);
          const drawH = Math.max(ih, cellH - 2), drawW = drawH * (cameo.width / cameo.height);
          const ox = cx + 1 + (iw - drawW) * 0.5;
          const oy = cy + 1 + (cellH - 2 - drawH) * 0.16;
          ctx.drawImage(cameo, ox, oy, drawW, drawH);
          ctx.globalAlpha = 1;
          const scrim = ctx.createLinearGradient(0, cy + cellH * 0.54, 0, cy + cellH);
          scrim.addColorStop(0, 'rgba(4,8,7,0.0)');
          scrim.addColorStop(0.55, 'rgba(4,8,7,0.78)');
          scrim.addColorStop(1, 'rgba(4,8,7,0.95)');
          ctx.fillStyle = scrim;
          ctx.fillRect(cx + 1, cy + cellH * 0.54, cellW - 2, cellH * 0.46 - 1);
          ctx.restore();
        } else {
          const iconY = cy + Math.min(18 * d, cellH * 0.31);
          drawItemIcon(ctx, cx + cellW * 0.5, iconY, Math.min(20 * d, cellH * 0.36), it.id, fac, it.avail ? (ready ? '#56ff88' : accent) : '#3e4c45');
        }
        if (prog > 0 && !ready) {
          ctx.fillStyle = stalled ? 'rgba(255,60,55,0.28)' : isGdi ? 'rgba(240,184,68,0.34)' : isScrin ? 'rgba(168,108,255,0.38)' : 'rgba(255,58,68,0.34)';
          ctx.fillRect(cx + 1, cy + cellH * (1 - prog), cellW - 2, cellH * prog - 1);
          ctx.fillStyle = stalled ? '#ff5858' : '#ffffff';
          ctx.fillRect(cx + 1, cy + cellH * (1 - prog), cellW - 2, 1.5 * d);
        }
        if (ready) { ctx.fillStyle = 'rgba(56,240,116,0.24)'; ctx.fillRect(cx + 1, cy + 1, cellW - 2, cellH - 2); }
        if (isSpecial && !hasQueue) {
          txt(uDef.epic ? '★' : '◆', cx + 8 * d, cy + 9 * d, 9.0, specCol, 'center');
        }
        const shortName = isAr() ? it.name : it.name.replace('Tiberium ', '').replace('Operations', 'Ops').replace('Control', 'Ctrl').replace('Turret', '').replace('Squad', '').trim();
        txt(shortName.slice(0, isAr() ? 18 : 14), cx + cellW * 0.5, cy + cellH - 18.5 * d, 8.2, (it.avail || count > 0) ? '#f6fff8' : '#687870', 'center');
        const stallPulse = 0.6 + 0.4 * Math.sin(G.t * 8);
        const subLbl = ready ? 'PLACE' : (stalled ? T('NO $') : (atMax && count === 0 ? 'MAX 1' : ('$' + it.cost)));
        const subC = ready ? '#56ff88' : (stalled ? ('rgba(255,88,78,' + stallPulse.toFixed(2) + ')') : (atMax && count === 0 ? '#ffd84a' : (it.avail ? '#96f0b0' : '#4e5e56')));
        txt(subLbl, cx + cellW * 0.5, cy + cellH - 8 * d, 8.4, subC, 'center');
        if (count > 0) {
          ctx.fillStyle = stalled ? '#ff4848' : accent; ctx.fillRect(cx + cellW - 17 * d, cy + 2 * d, 15 * d, 13 * d);
          txt(String(count), cx + cellW - 9.5 * d, cy + 8.5 * d, 8.5, stalled ? '#fff' : '#080c0a', 'center');
        }
        if (hiCard && !ready) {
          ctx.fillStyle = 'rgba(255,216,74,' + (0.14 + 0.14 * tutPulse) + ')';
          ctx.fillRect(cx + 1, cy + 1, cellW - 2, cellH - 2);
        }
      }
      const doCancel = () => {
        if (it.kind === 'bldg') {
          const slot = UI.tab === 1 ? 'qDef' : 'qBldg';
          if (NET.isGuest) NET.sendCmd({ a: 'cBldg', slot });
          else cancelBuilding(team, slot);
        } else if (it.kind === 'unit') {
          if (NET.isGuest) NET.sendCmd({ a: 'cUnit', type: it.id });
          else cancelUnit(team, it.id);
        } else if (it.kind === 'upg') {
          if (NET.isGuest) NET.sendCmd({ a: 'cUpg' });
          else cancelUpgrade(team);
        }
      };
      if (it.avail || hasQueue) {
        addBtn(cx, cy, cellW, cellH,
          () => {
            if (it.kind === 'bldg') {
              const slot = UI.tab === 1 ? 'qDef' : 'qBldg';
              if (team[slot] && team[slot].type === it.id && team[slot].ready) {
                G.placing = it.id; G.mode = null;
                if (UI.touch && compact) UI.sidebarOpen = false;
                sfx('click', CAM.x, CAM.z, 0.6);
              } else if (NET.isGuest) NET.sendCmd({ a: 'qBldg', type: it.id });
              else queueBuilding(team, it.id);
            } else if (it.kind === 'unit' && it.avail) {
              if (NET.isGuest) NET.sendCmd({ a: 'qUnit', type: it.id });
              else queueUnit(team, it.id);
            } else if (it.kind === 'upg' && it.avail) {
              if (NET.isGuest) NET.sendCmd({ a: 'qUpg', id: it.id });
              else queueUpgrade(team, it.id);
            }
          },
          doCancel
        );
        // Dedicated touch & desktop cancel/refund button (top-left of any queued card!)
        if (hasQueue) {
          const cbW = (UI.touch ? 20 : 16) * d, cbH = (UI.touch ? 18 : 14) * d;
          const cbX = cx + 2 * d, cbY = cy + 2 * d;
          ctx.fillStyle = 'rgba(180,32,32,0.92)'; ctx.fillRect(cbX, cbY, cbW, cbH);
          ctx.strokeStyle = '#ff8078'; ctx.lineWidth = 0.9 * d; ctx.strokeRect(cbX, cbY, cbW, cbH);
          txt('✕', cbX + cbW * 0.5, cbY + cbH * 0.5 + 0.3 * d, UI.touch ? 9.5 : 8.2, '#ffffff', 'center', false);
          addBtn(cbX - 2 * d, cbY - 2 * d, cbW + 5 * d, cbH + 5 * d, doCancel, doCancel);
        }
      }
    }
  }

  // 5B. Interactive Guided Tutorial Coach Panel (Bilingual EN / عربي)
  if (typeof TUT !== 'undefined' && TUT.active && G.phase === 'play' && !UI.menuOpen) {
    const cur = TUT.current();
    const fieldW = (UI.sidebarOpen && !compact) ? (W - sL - sR - sbW - pad * 2.5) : (W - sL - sR - pad * 2);
    const tw = Math.min(fieldW - 12 * d, 430 * d);
    const th = cur.isFinal ? 128 * d : 114 * d;
    const tx = sL + pad + (fieldW - tw) * 0.5;
    const ty = topY + barH + 10 * d;
    const pulseCol = cur.isFinal ? '#56ff88' : '#ffd84a';
    box(tx, ty, tw, th, 'rgba(7,14,12,0.94)', pulseCol, 1.8 * d);
    addBtn(tx, ty, tw, th, () => {});
    // Progress bar (7 tutorial segments)
    const segN = TUT.steps.length - 1, segGap = 4 * d, segW = (tw - 24 * d - (segN - 1) * segGap) / segN;
    for (let i = 0; i < segN; i++) {
      ctx.fillStyle = i < TUT.step ? '#56ff88' : (i === TUT.step ? '#ffd84a' : 'rgba(120,150,135,0.25)');
      ctx.fillRect(tx + 12 * d + i * (segW + segGap), ty + 8 * d, segW, 3.5 * d);
    }
    txt(isAr() ? cur.arTitle : cur.enTitle, tx + tw * 0.5, ty + 25 * d, 10.6, pulseCol, 'center');
    wrapTxt(isAr() ? cur.arBody : cur.enBody, tx + tw * 0.5, ty + 47 * d, tw - 26 * d, 14 * d, 9.0, '#e4f6ea', false);

    const bY = ty + th - 32 * d, bH = 24 * d;
    if (cur.isFinal) {
      const bw = (tw - 30 * d) * 0.5;
      box(tx + 10 * d, bY, bw, bH, 'rgba(32,124,66,0.94)', '#56ff88', 1.4 * d);
      txt(isAr() ? 'ابدأ معركة حقيقية' : 'PLAY FULL SKIRMISH', tx + 10 * d + bw * 0.5, bY + bH * 0.5, 9.4, '#fff', 'center');
      addBtn(tx + 10 * d, bY, bw, bH, () => { TUT.stop(); G.fogEnabled = true; startSectorTransition(0, 'play', 'classic'); sfx('deploy', 0, 0, 0.85); });
      box(tx + 20 * d + bw, bY, bw, bH, panelBg, accent, 1.3 * d);
      txt('TITLE', tx + 20 * d + bw * 1.5, bY + bH * 0.5, 9.4, '#e0f0e6', 'center');
      addBtn(tx + 20 * d + bw, bY, bw, bH, () => { TUT.stop(); G.fogEnabled = true; startSectorTransition(0, 'title', 'demo'); sfx('click', 0, 0, 0.6); });
    } else if (cur.needNext) {
      const nw = 116 * d, ew = 76 * d;
      box(tx + tw * 0.5 - nw * 0.5 - 42 * d, bY, nw, bH, 'rgba(32,118,62,0.92)', '#56ff88', 1.4 * d);
      txt(isAr() ? 'التالي ←' : 'NEXT →', tx + tw * 0.5 - 42 * d, bY + bH * 0.5, 9.5, '#fff', 'center');
      addBtn(tx + tw * 0.5 - nw * 0.5 - 42 * d, bY, nw, bH, () => TUT.advance());
      box(tx + tw * 0.5 + nw * 0.5 - 34 * d, bY, ew, bH, 'rgba(26,22,22,0.85)', 'rgba(180,140,140,0.45)');
      txt(isAr() ? 'خروج' : 'EXIT', tx + tw * 0.5 + nw * 0.5 - 34 * d + ew * 0.5, bY + bH * 0.5, 8.8, '#d8c4c4', 'center');
      addBtn(tx + tw * 0.5 + nw * 0.5 - 34 * d, bY, ew, bH, () => { TUT.stop(); G.fogEnabled = true; startSectorTransition(0, 'title', 'demo'); });
    } else {
      const sw = 82 * d, ew = 68 * d;
      box(tx + tw - sw - ew - 16 * d, bY, sw, bH, 'rgba(26,38,34,0.88)', 'rgba(130,175,155,0.45)');
      txt(isAr() ? 'تخطي الخطوة' : 'SKIP STEP', tx + tw - sw - ew - 16 * d + sw * 0.5, bY + bH * 0.5, 8.4, '#c8dcd0', 'center');
      addBtn(tx + tw - sw - ew - 16 * d, bY, sw, bH, () => TUT.advance());
      box(tx + tw - ew - 10 * d, bY, ew, bH, 'rgba(38,18,18,0.85)', 'rgba(220,110,110,0.5)');
      txt(isAr() ? 'خروج' : 'EXIT', tx + tw - ew - 10 * d + ew * 0.5, bY + bH * 0.5, 8.4, '#f0b8b8', 'center');
      addBtn(tx + tw - ew - 10 * d, bY, ew, bH, () => { TUT.stop(); G.fogEnabled = true; startSectorTransition(0, 'title', 'demo'); });
      txt(isAr() ? 'أكمل المهمة للمتابعة...' : 'Complete objective to advance...', tx + 14 * d, bY + bH * 0.5, 8.2, '#ffd870', 'left', false);
    }
  }

  // 6. Bottom Utility Strip, Contextual Selection Menu & Active Mode Banner
  const botRowH = 34 * d, botRowY = H - sB - pad - botRowH;
  const selU = selectedUnits();
  const selB = selU.length ? null : selectedBuilding();
  const selG = (selU.length || selB) ? null : selectedGarrison();
  const selE = (selU.length || selB || selG) ? null : selectedEnemy();
  const availW = (UI.sidebarOpen && !compact) ? (W - sL - sR - sbW - pad * 2.5) : (W - sL - sR - pad * 2);
  const cardW = Math.min(availW, (narrow ? 420 : 420) * d);
  const cardX = sL + pad;
  let stackTopY = botRowY;

  if (G.placing && UI.touch) {
    const bw = 104 * d, bh = 38 * d, bx = sL + pad, by = H - sB - pad - bh;
    const canDeploy = UI.ghostPos && UI.ghostPos.valid;
    box(bx, by, bw, bh, canDeploy ? 'rgba(32,120,64,0.92)' : 'rgba(40,46,44,0.85)', canDeploy ? '#56ff88' : '#708078', 1.5 * d);
    txt('DEPLOY', bx + bw * 0.5, by + bh * 0.5, 11, canDeploy ? '#fff' : '#8a9a90', 'center');
    addBtn(bx, by, bw, bh, () => {
      if (UI.ghostPos) {
        if (NET.isGuest) { NET.sendCmd({ a: 'place', type: G.placing, x: UI.ghostPos.x, z: UI.ghostPos.z }); G.placing = null; UI.ghostPos = null; }
        else if (placeReadyBuilding(team, G.placing, UI.ghostPos.x, UI.ghostPos.z)) UI.ghostPos = null;
        else evaAlert('Tap valid flat ground near your base first', '#ff8048', 'alert');
      } else evaAlert('Tap valid flat ground near your base first', '#ff8048', 'alert');
    });
    box(bx + bw + 8 * d, by, 84 * d, bh, panelBg, '#ff5448', 1.5 * d);
    txt('CANCEL', bx + bw + 50 * d, by + bh * 0.5, 11, '#ff7870', 'center');
    addBtn(bx + bw + 8 * d, by, 84 * d, bh, () => { G.placing = null; UI.ghostPos = null; });
    const ph = 28 * d, py = by - ph - 6 * d;
    box(cardX, py, cardW, ph, 'rgba(8,14,12,0.9)', '#56ff88', 1.2 * d);
    const plName = tBldgName(G.placing, fac);
    const plMsg = isAr() ? ('نشر ' + plName + ' · اضغط أرضاً مسطحة قرب القاعدة') : ('DEPLOY ' + plName.toUpperCase() + ' · Tap flat base ground');
    txt(plMsg, isAr() ? (cardX + cardW - 10 * d) : (cardX + 10 * d), py + ph * 0.5, 9.5, '#d8ffe4', isAr() ? 'right' : 'left');
    stackTopY = py;
  } else {
    const uCmds = [
      { l: UI.boxMode ? 'BOX:ON' : 'BOX', on: UI.boxMode, show: UI.touch, fn: () => { UI.boxMode = !UI.boxMode; sfx('click', CAM.x, CAM.z, 0.5); } },
      { l: 'ARMY', on: false, show: true, fn: () => {
        const army = G.units.filter(u => !u.dead && u.team === G.myTeam && !u.def.harv && !u.def.deploy).map(u => u.id);
        if (army.length) {
          G.sel = army; UI.sellConfirmId = null;
          if (compact && UI.sidebarOpen) UI.sidebarOpen = false;
          sfx('click', CAM.x, CAM.z, 0.55); AU.bark(fac, 'select');
        } else evaAlert('No combat units · Train from Barracks or War Factory', '#f0c450', 'alert');
      } },
      { l: 'PING', on: G.mode === 'ping', col: '#58e8ff', show: true, fn: () => { G.mode = G.mode === 'ping' ? null : 'ping'; G.placing = null; sfx('click', CAM.x, CAM.z, 0.5); } },
      { l: 'CHAT', on: UI.chatOpen, col: '#56ff88', show: true, fn: () => { UI.chatOpen = !UI.chatOpen; sfx('click', CAM.x, CAM.z, 0.5); } },
    ].filter(c => c.show);
    let cx = sL + pad;
    const cw = (narrow ? 50 : 58) * d;
    for (const c of uCmds) {
      box(cx, botRowY, cw, botRowH, c.on ? (c.col ? 'rgba(30,85,105,0.55)' : accentDim) : panelBg, c.on ? (c.col || accent) : 'rgba(130,170,150,0.45)');
      txt(c.l, cx + cw * 0.5, botRowY + botRowH * 0.5, 9.2, c.on ? '#fff' : '#d2e2d8', 'center');
      addBtn(cx, botRowY, cw, botRowH, c.fn);
      cx += cw + 5 * d;
    }
    if (!UI.touch && !selU.length && !selB && !selG && !selE && !UI.chatOpen && G.t < 20) {
      txt('Right-click: Move/Attack · V: Reverse · J: Jumpjet · F: Fog · Q/E: Orbit', cx + 6 * d, botRowY + botRowH * 0.5, 9.2, 'rgba(195,215,205,0.72)', 'left', false);
    }

    // Quick Battle Comms & Custom Chat Drawer
    if (UI.chatOpen && G.phase === 'play' && !(compact && UI.sidebarOpen)) {
      const qCols = 2, qRows = 3, qGap = 4 * d, qH = 24 * d, qPad = 6 * d;
      const dW = Math.min(cardW, 340 * d), dH = qRows * qH + (qRows - 1) * qGap + qPad * 2 + 28 * d;
      const dY = stackTopY - dH - 6 * d;
      stackTopY = dY;
      box(cardX, dY, dW, dH, 'rgba(6,12,15,0.94)', '#58e8ff', 1.3 * d);
      addBtn(cardX, dY, dW, dH, () => {});
      const bW = (dW - qPad * 2 - qGap) / qCols;
      for (let i = 0; i < QUICK_CHATS.length; i++) {
        const r = Math.floor(i / qCols), c = i % qCols;
        const bx = cardX + qPad + c * (bW + qGap), by = dY + qPad + r * (qH + qGap);
        box(bx, by, bW, qH, 'rgba(18,34,42,0.9)', 'rgba(88,232,255,0.4)');
        txt(QUICK_CHATS[i], bx + bW * 0.5, by + qH * 0.5, 8.6, '#d8f6ff', 'center');
        addBtn(bx, by, bW, qH, () => {
          pushBattleChat(QUICK_CHATS[i], G.myTeam, QUICK_CHATS[i]);
          UI.chatOpen = false;
        });
      }
      const ty = dY + dH - 25 * d;
      box(cardX + qPad, ty, dW - qPad * 2, 20 * d, 'rgba(26,64,46,0.9)', '#56ff88');
      txt(isAr() ? 'اكتب رسالة مخصصة...' : 'TYPE CUSTOM MESSAGE...', cardX + dW * 0.5, ty + 10 * d, 8.6, '#b8ffd0', 'center');
      addBtn(cardX + qPad, ty, dW - qPad * 2, 20 * d, () => {
        const msg = prompt(isAr() ? 'أدخل رسالتك:' : 'Enter battle message:');
        if (msg && msg.trim()) pushBattleChat(msg.trim(), G.myTeam, null);
        UI.chatOpen = false;
      });
    }

    // Contextual Selection Command Card
    if (G.phase === 'play' && !(compact && UI.sidebarOpen) && (selU.length || selB || selG || selE)) {
      if (selE) {
        const ch = 40 * d, cy = botRowY - ch - 8 * d;
        stackTopY = cy;
        const isAl = isAlly(selE.team, G.myTeam);
        const col = isAl ? '#48d8ff' : '#ff4448';
        box(cardX, cy, cardW, ch, isAl ? 'rgba(10,18,22,0.92)' : 'rgba(14,8,9,0.92)', col, 1.4 * d);
        ctx.fillStyle = col; ctx.fillRect(cardX + 1, cy + 1, 3.5 * d, ch - 2);
        addBtn(cardX, cy, cardW, ch, () => {});
        const eFac = selE.faction || (G.teams[selE.team] ? G.teams[selE.team].faction : 'gdi');
        const eName = selE.isBldg ? tBldgName(selE.type, eFac) : tUnitName(selE.type);
        const eLabel = isAr() ? ((isAl ? 'حليف · ' : 'عدو · ') + eName) : ((isAl ? 'ALLY · ' : 'HOSTILE · ') + eName.toUpperCase());
        txt(eLabel, cardX + 11 * d, cy + 14 * d, 10, isAl ? '#88e8ff' : '#ff8888', 'left');
        const pct = sat(selE.hp / selE.maxHp);
        const hbw = Math.min(130 * d, cardW * 0.42), hbh = 5 * d;
        ctx.fillStyle = '#261416'; ctx.fillRect(cardX + 11 * d, cy + 25 * d, hbw, hbh);
        ctx.fillStyle = col; ctx.fillRect(cardX + 11 * d, cy + 25 * d, hbw * pct, hbh);
        txt(Math.ceil(selE.hp) + '/' + selE.maxHp + (isAr() ? ' صحة' : ' HP'), cardX + 17 * d + hbw, cy + 27.5 * d, 8.5, '#d8b4b4', 'left', false);
        const xb = cardX + cardW - 28 * d, yb = cy + 8 * d;
        box(xb, yb, 22 * d, 22 * d, 'rgba(40,18,20,0.85)', col);
        txt('×', xb + 11 * d, yb + 11 * d, 12, '#ffb0b0', 'center');
        addBtn(xb, yb, 22 * d, 22 * d, () => { G.sel.length = 0; sfx('click', CAM.x, CAM.z, 0.45); });
      } else {
        const ch = 76 * d, cy = botRowY - ch - 8 * d;
        stackTopY = cy;
        box(cardX, cy, cardW, ch, 'rgba(7,12,10,0.92)', accent, 1.5 * d);
        ctx.fillStyle = accent; ctx.fillRect(cardX + 1, cy + 1, 3.5 * d, ch - 2);
        addBtn(cardX, cy, cardW, ch, () => {});

        let title = '', sub = '', subCol = '#a6c4b2', hpCur = 0, hpMax = 0, extraBar = null;
        const actions = [];

        if (selG) {
          title = (selG.urban ? 'URBAN BUILDING' : 'TACTICAL BUNKER');
          hpCur = selG.hp; hpMax = selG.maxHp;
          sub = selG.squads.length ? (isAr() ? ('حامية ' + selG.squads.length + '/2') : ('GARRISON ' + selG.squads.length + '/2')) : 'EMPTY';
          subCol = selG.owner === G.myTeam ? '#56ff88' : selG.owner >= 0 ? '#ff6248' : '#a8c0b4';
          if (selG.owner === G.myTeam && selG.squads.length) {
            actions.push({ l: 'EVACUATE', hi: true, col: '#58d8ff', fn: () => {
              if (NET.isGuest) NET.sendCmd({ a: 'evac', gid: selG.id });
              else evacuateGarrison(selG);
            } });
          } else {
            actions.push({ l: 'SEND INFANTRY TO GARRISON', dis: true, fn: () => {} });
          }
        } else if (selB) {
          const b = selB, def = BDEF[b.type];
          title = isAr() ? tBldgName(b.type, b.faction || fac) : b.name.toUpperCase();
          hpCur = b.hp; hpMax = b.maxHp;
          if (b.repair) { sub = 'REPAIRING'; subCol = '#58d8ff'; }
          else if (b.lowPow && def.pow < 0) { sub = 'LOW PWR'; subCol = '#ff5444'; }
          else if (def.pow > 0) { sub = '+' + def.pow + ' ' + T('PWR'); subCol = '#56f088'; }
          else if (def.pow < 0) { sub = def.pow + ' ' + T('PWR'); subCol = '#9cb4a6'; }

          if (b.type === 'cyard') {
            actions.push({ l: 'BUILD', hi: true, fn: () => { UI.tab = 0; UI.sidebarOpen = true; sfx('click', CAM.x, CAM.z, 0.55); } });
            actions.push({ l: 'DEFENSE', fn: () => { UI.tab = 1; UI.sidebarOpen = true; sfx('click', CAM.x, CAM.z, 0.55); } });
            actions.push({ l: 'PACK MCV', col: '#f0c448', fn: () => {
              if (NET.isGuest) NET.sendCmd({ a: 'pack', id: b.id });
              else packConstructionYard(b);
            } });
          } else if (b.type === 'barracks' || b.type === 'factory') {
            const isPri = team.primaryBldg[b.type] === b.id;
            actions.push({ l: 'TRAIN', hi: true, fn: () => { UI.tab = b.type === 'barracks' ? 2 : 3; UI.sidebarOpen = true; sfx('click', CAM.x, CAM.z, 0.55); } });
            actions.push({ l: isPri ? '★ PRI' : 'PRIMARY', on: isPri, col: '#ffd84a', fn: () => {
              if (NET.isGuest) NET.sendCmd({ a: 'primary', id: b.id });
              else setPrimaryBuilding(team, b);
            } });
            actions.push({ l: 'RALLY', on: G.mode === 'rally', fn: () => { G.mode = G.mode === 'rally' ? null : 'rally'; G.placing = null; sfx('click', CAM.x, CAM.z, 0.5); } });
          } else if (b.type === 'tech') {
            actions.push({ l: 'UPGRADES', hi: true, col: '#58e4ff', fn: () => { UI.tab = 4; UI.sidebarOpen = true; sfx('click', CAM.x, CAM.z, 0.55); } });
          } else if (b.type === 'refinery') {
            actions.push({ l: 'HARVESTER', hi: true, fn: () => {
              const harvs = G.units.filter(u => !u.dead && u.team === G.myTeam && u.def.harv);
              if (harvs.length) { G.sel = harvs.map(u => u.id); CAM.tx = harvs[0].x; CAM.tz = harvs[0].z; sfx('click', harvs[0].x, harvs[0].z, 0.55); }
              else if (hasBuilding(G.myTeam, 'factory')) { UI.tab = 3; UI.sidebarOpen = true; evaAlert('Train a Harvester in War Factory', '#f0c450', 'click'); }
              else evaAlert('Build a War Factory first', '#ff6248', 'alert');
            } });
          } else if (b.type === 'super') {
            const rem = Math.ceil(team.superMax - team.superCharge);
            actions.push({
              l: team.superReady ? (isGdi ? 'FIRE ION' : isScrin ? 'OPEN RIFT' : 'LAUNCH') : (isAr() ? ('انتظار ' + rem + 'ث') : ('WAIT ' + rem + 's')),
              hi: team.superReady, on: G.mode === 'super', dis: !team.superReady,
              col: isGdi ? '#48d4ff' : isScrin ? '#c078ff' : '#48ff6c',
              fn: () => { if (team.superReady) { G.mode = G.mode === 'super' ? null : 'super'; G.placing = null; sfx('click', CAM.x, CAM.z, 0.7); } },
            });
          } else {
            actions.push({ l: 'BUILD', fn: () => { UI.tab = 0; UI.sidebarOpen = true; sfx('click', CAM.x, CAM.z, 0.5); } });
          }

          const fullHp = b.hp >= b.maxHp - 0.5;
          actions.push({
            l: b.repair ? 'STOP' : 'REPAIR', on: b.repair, dis: fullHp && !b.repair, col: '#58d8ff',
            fn: () => {
              if (fullHp && !b.repair) { evaAlert(b.name + ' is at full health', '#8ab4a0', 'click'); return; }
              if (NET.isGuest) NET.sendCmd({ a: 'repair', id: b.id });
              else { b.repair = !b.repair; evaAlert(b.repair ? 'Repairing ' + b.name : 'Repair paused', '#58d8ff', 'click'); }
            },
          });
          const refund = Math.round(def.cost * 0.5 * (0.4 + 0.6 * (b.hp / b.maxHp)));
          const confirming = UI.sellConfirmId === b.id;
          actions.push({
            l: confirming ? ('+$' + refund + '?') : 'SELL', danger: confirming, col: '#ff5448',
            fn: () => {
              if (confirming) {
                UI.sellConfirmId = null;
                if (NET.isGuest) NET.sendCmd({ a: 'sell', id: b.id });
                else sellBuilding(b);
              } else { UI.sellConfirmId = b.id; sfx('click', b.x, b.z, 0.5); }
            },
          });
        } else {
          // Friendly Unit(s) Selected
          const allHarv = selU.every(u => u.def.harv);
          const canDeploy = selU.length === 1 && !!selU[0].def.deploy;
          const canJump = selU.some(u => u.def.jumpjet);
          const canMindCtrl = selU.some(u => u.def.mindCtrl);
          const canRage = selU.some(u => u.def.rage);
          const canBlink = selU.some(u => u.def.blink);
          const canRev = selU.some(u => !u.def.air && u.def.armor !== 'inf');
          for (const u of selU) { hpCur += u.hp; hpMax += u.maxHp; }
          if (selU.length === 1) {
            const u = selU[0];
            title = isAr() ? tUnitName(u.type) : u.def.name.toUpperCase();
            if (u.def.harv) {
              const st = u.harvState === 'mining' ? 'MINING' : u.harvState === 'toRef' ? 'RETURNING' : u.harvState === 'unload' ? 'UNLOADING' : u.harvState === 'toNode' ? 'SEEKING' : u.order === 'move' ? 'MOVING' : 'HOLD';
              sub = st; subCol = u.harvState === 'mining' || u.harvState === 'unload' ? '#56f088' : (st === 'HOLD' ? '#f0c450' : '#74e0ff');
              extraBar = { pct: sat(u.cargo / u.def.cap), col: u.cargoBlue ? '#38ccff' : '#30f068', lbl: '$' + Math.round(u.cargo) };
            } else {
              sub = u.reverse ? 'REVERSING' : u.order === 'attack' ? 'ENGAGING' : u.order === 'attackMove' ? 'ATK-MOVE' : u.order === 'move' ? 'MOVING' : (u.cloaked ? 'CLOAKED' : 'READY');
              subCol = u.order === 'attack' || u.order === 'attackMove' ? '#ff8854' : (u.order === 'move' || u.reverse ? '#74e0ff' : '#56f088');
            }
          } else {
            title = isAr() ? (selU.length + ' وحدات محددة') : (selU.length + ' UNITS SELECTED');
            const moving = selU.some(u => u.order === 'move' || u.order === 'attackMove' || u.order === 'attack');
            sub = moving ? 'ACTIVE' : 'READY'; subCol = moving ? '#74e0ff' : '#56f088';
          }

          if (canDeploy) {
            actions.push({ l: 'DEPLOY', hi: true, col: '#56ff88', fn: () => {
              if (NET.isGuest) NET.sendCmd({ a: 'deploy', id: selU[0].id });
              else deployUnit(selU[0]);
            } });
            actions.push({ l: 'MOVE', on: G.mode === 'move', fn: () => { G.mode = G.mode === 'move' ? null : 'move'; G.placing = null; } });
            actions.push({ l: 'STOP', fn: () => { G.mode = null; stopUnits(selU); } });
          } else if (allHarv) {
            const mining = selU.some(u => u.harvState === 'mining' || u.harvState === 'toNode' || u.harvState === 'seek');
            const returning = selU.some(u => u.harvState === 'toRef' || u.harvState === 'unload');
            actions.push({ l: 'HARVEST', hi: !mining, on: mining, col: '#56f088', fn: () => { G.mode = null; sendHarvestersToMine(selU); } });
            actions.push({ l: 'RETURN', on: returning, col: '#58d8ff', fn: () => { G.mode = null; sendHarvestersToRefinery(selU); } });
            actions.push({ l: 'MOVE', on: G.mode === 'move', fn: () => { G.mode = G.mode === 'move' ? null : 'move'; G.placing = null; } });
            actions.push({ l: 'STOP', fn: () => { G.mode = null; stopUnits(selU); } });
          } else {
            actions.push({ l: 'MOVE', on: G.mode === 'move', fn: () => { G.mode = G.mode === 'move' ? null : 'move'; G.placing = null; } });
            actions.push({ l: 'ATK-MV', on: G.mode === 'attackMove', col: '#ff9644', fn: () => { G.mode = G.mode === 'attackMove' ? null : 'attackMove'; G.placing = null; } });
            if (canMindCtrl) {
              const cd = Math.ceil(Math.min(...selU.filter(u => u.def.mindCtrl).map(u => u.specCD || 0)));
              actions.push({ l: cd > 0 ? ((isAr() ? 'سيطرة ' : 'MC ') + cd + (isAr() ? 'ث' : 's')) : 'MIND CTRL', hi: cd <= 0, on: G.mode === 'mindctrl', dis: cd > 0, col: '#e868ff', fn: () => { if (cd <= 0) { G.mode = G.mode === 'mindctrl' ? null : 'mindctrl'; G.placing = null; } } });
            } else if (canRage) {
              const redU = selU.find(u => u.def.rage);
              const cd = Math.ceil(redU ? (redU.specCD || 0) : 0);
              actions.push({ l: cd > 0 ? ((isAr() ? 'غضب ' : 'RG ') + cd + (isAr() ? 'ث' : 's')) : 'RAGE', hi: cd <= 0, dis: cd > 0, col: '#ff4858', fn: () => {
                if (redU && cd <= 0) {
                  G.mode = null;
                  if (NET.isGuest) NET.sendCmd({ a: 'rage', id: redU.id });
                  else triggerRedeemerRage(redU);
                }
              } });
            } else if (canBlink) {
              const cd = Math.ceil(Math.min(...selU.filter(u => u.def.blink).map(u => u.specCD || 0)));
              actions.push({ l: cd > 0 ? ((isAr() ? 'انتقال ' : 'BLK ') + cd + (isAr() ? 'ث' : 's')) : 'BLINK', hi: cd <= 0, on: G.mode === 'blink', dis: cd > 0, col: '#b878ff', fn: () => { if (cd <= 0) { G.mode = G.mode === 'blink' ? null : 'blink'; G.placing = null; } } });
            } else if (canJump) {
              const cd = Math.ceil(Math.min(...selU.filter(u => u.def.jumpjet).map(u => u.jumpCD || 0)));
              actions.push({ l: cd > 0 ? ((isAr() ? 'قفز ' : 'JMP ') + cd + (isAr() ? 'ث' : 's')) : 'JUMP', hi: cd <= 0, on: G.mode === 'jump', dis: cd > 0, col: '#58e4ff', fn: () => { if (cd <= 0) { G.mode = G.mode === 'jump' ? null : 'jump'; G.placing = null; } } });
            } else if (canRev) {
              actions.push({ l: 'REV', on: G.mode === 'reverse', col: '#58d8ff', fn: () => { G.mode = G.mode === 'reverse' ? null : 'reverse'; G.placing = null; } });
            }
            actions.push({ l: 'STOP', fn: () => { G.mode = null; stopUnits(selU); } });
            const singleType = selU.every(u => u.type === selU[0].type);
            const sameType = singleType ? G.units.filter(u => !u.dead && u.team === G.myTeam && u.type === selU[0].type) : [];
            if (singleType && sameType.length > selU.length) {
              actions.push({ l: (isAr() ? 'الكل ×' : 'ALL x') + sameType.length, hi: true, fn: () => { G.sel = sameType.map(u => u.id); sfx('click', CAM.x, CAM.z, 0.55); } });
            } else {
              actions.push({ l: 'RETREAT', fn: () => { G.mode = null; retreatUnitsToBase(selU); } });
            }
          }
        }

        txt(title.slice(0, 22), cardX + 11 * d, cy + 13 * d, 10, '#f2faf4', 'left');
        const pct = sat(hpCur / Math.max(1, hpMax));
        const hbw = Math.min(82 * d, cardW * 0.24), hbh = 5 * d, hby = cy + 23 * d;
        ctx.fillStyle = '#15201a'; ctx.fillRect(cardX + 11 * d, hby, hbw, hbh);
        ctx.fillStyle = pct > 0.5 ? '#48f084' : pct > 0.25 ? '#f0c440' : '#ff4040';
        ctx.fillRect(cardX + 11 * d, hby, hbw * pct, hbh);
        const hpLabel = selU.length > 1 ? (Math.round(pct * 100) + (isAr() ? '% صحة' : '% HP')) : (Math.ceil(hpCur) + '/' + hpMax);
        txt(hpLabel, cardX + 16 * d + hbw, hby + hbh * 0.5, 8.5, '#b6cec0', 'left', false);
        if (extraBar) {
          const ebx = cardX + 74 * d + hbw, ebw = Math.min(46 * d, cardW * 0.14);
          ctx.fillStyle = '#14201a'; ctx.fillRect(ebx, hby, ebw, hbh);
          ctx.fillStyle = extraBar.col; ctx.fillRect(ebx, hby, ebw * extraBar.pct, hbh);
          txt(extraBar.lbl, ebx + ebw + 4 * d, hby + hbh * 0.5, 8.5, '#92f0b0', 'left', false);
        }
        if (sub) txt(sub, cardX + cardW - 34 * d, cy + 15 * d, 8.5, subCol, 'right');

        const xb = cardX + cardW - 26 * d, yb = cy + 5 * d;
        box(xb, yb, 20 * d, 20 * d, 'rgba(20,28,25,0.9)', 'rgba(130,170,150,0.45)');
        txt('×', xb + 10 * d, yb + 10 * d, 12, '#c8dad0', 'center');
        addBtn(xb - 3 * d, yb - 3 * d, 26 * d, 26 * d, () => { G.sel.length = 0; G.mode = null; UI.sellConfirmId = null; sfx('click', CAM.x, CAM.z, 0.45); });

        const gap = 4 * d, padX = 8 * d, btnY = cy + 35 * d, btnH = 34 * d;
        const btnW = (cardW - padX * 2 - gap * (actions.length - 1)) / Math.max(1, actions.length);
        for (let i = 0; i < actions.length; i++) {
          const a = actions[i], bx = cardX + padX + i * (btnW + gap);
          const stroke = a.danger ? '#ff5448' : a.on ? (a.col || accent) : a.hi ? (a.col || accent) : a.dis ? 'rgba(90,108,98,0.28)' : 'rgba(130,170,150,0.45)';
          const fill = a.danger ? 'rgba(130,24,24,0.88)' : a.on ? (a.col ? 'rgba(40,95,110,0.48)' : accentDim) : a.hi ? accentDim : a.dis ? 'rgba(12,16,14,0.65)' : 'rgba(18,26,23,0.92)';
          const tCol = a.danger ? '#fff' : a.on ? '#fff' : a.hi ? '#fff' : a.dis ? '#5a6b62' : '#dcebe2';
          box(bx, btnY, btnW, btnH, fill, stroke, (a.on || a.danger || a.hi) ? 1.4 * d : 1 * d);
          txt(a.l, bx + btnW * 0.5, btnY + btnH * 0.5, narrow ? 8.4 : 9, tCol, 'center');
          addBtn(bx, btnY, btnW, btnH, a.fn);
        }
      }
    }

    // Active Targeting Mode Prompt Banner
    if (G.phase === 'play' && G.mode && !(compact && UI.sidebarOpen)) {
      let modeInfo = {
        move:       { msg: 'MOVE · Tap destination on map', col: '#56ff88' },
        attackMove: { msg: 'ATTACK-MOVE · Tap target or ground', col: '#ff9644' },
        reverse:    { msg: 'REVERSE MOVE · Back up facing enemy', col: '#58d8ff' },
        jump:       { msg: 'JUMPJETS · Tap landing zone', col: '#58e4ff' },
        mindctrl:   { msg: 'MIND CONTROL · Tap an enemy unit', col: '#e868ff' },
        blink:      { msg: 'PHASE BLINK · Tap teleport destination', col: '#b878ff' },
        ping:       { msg: 'PING · Tap map or radar to signal', col: '#58e8ff' },
        rally:      { msg: 'RALLY POINT · Tap spawn destination', col: '#58d8ff' },
        repair:     { msg: 'REPAIR · Tap a friendly structure', col: '#58d8ff' },
        sell:       { msg: 'SELL · Tap a friendly structure', col: '#ff5448' },
        super:      { msg: isAr() ? ((isGdi ? 'مدفع الأيون' : isScrin ? 'مولد الصدع' : 'ضربة نووية') + ' · اضغط منطقة الهدف') : ((isGdi ? 'ION CANNON' : isScrin ? 'RIFT GENERATOR' : 'NUCLEAR STRIKE') + ' · Tap target zone'), col: isGdi ? '#48d4ff' : isScrin ? '#c078ff' : '#48ff6c' },
      }[G.mode];
      if (!modeInfo && G.mode.startsWith('pow:')) {
        const pid = G.mode.slice(4), pd = POWDEF[pid];
        if (pd) modeInfo = { msg: isAr() ? (tPowName(pid) + ' · اضغط منطقة الهدف') : (pd.name.toUpperCase() + ' · Tap target zone'), col: pd.col };
      }
      if (modeInfo) {
        const bh = 30 * d, by = stackTopY - bh - 6 * d;
        box(cardX, by, cardW, bh, 'rgba(8,13,11,0.94)', modeInfo.col, 1.3 * d);
        addBtn(cardX, by, cardW, bh, () => {});
        txt(modeInfo.msg, cardX + 10 * d, by + bh * 0.5, 9.2, modeInfo.col, 'left');
        const cbW = 58 * d, cbX = cardX + cardW - cbW - 4 * d;
        box(cbX, by + 4 * d, cbW, bh - 8 * d, 'rgba(42,18,18,0.85)', '#ff6248');
        txt('CANCEL', cbX + cbW * 0.5, by + bh * 0.5, 8.5, '#ff9888', 'center');
        addBtn(cbX, by + 3 * d, cbW, bh - 6 * d, () => { G.mode = null; sfx('cancel', CAM.x, CAM.z, 0.5); });
      }
    }
  }

  // 7. Skirmish Setup Modal OR Post-Match Battle Debrief (with Timeline Chart!)
  if (UI.menuOpen || G.phase === 'over') {
    ctx.fillStyle = 'rgba(2,5,8,0.78)'; ctx.fillRect(0, 0, W, H);
    const mw = Math.min(W - 24 * d, 476 * d), mh = Math.min(H - 20 * d, (G.phase === 'over' ? 372 : 454) * d);
    const mx = (W - mw) * 0.5, my = (H - mh) * 0.5;
    box(mx, my, mw, mh, 'rgba(7,12,16,0.96)', accent, 2 * d);
    addBtn(0, 0, W, H, () => { if (UI.menuOpen) UI.menuOpen = false; });
    addBtn(mx, my, mw, mh, () => {});

    if (G.phase === 'over') {
      const won = G.winner === 0;
      const mm = String(Math.floor(G.t / 60)).padStart(2, '0'), ss = String(Math.floor(G.t % 60)).padStart(2, '0');
      txt(won ? 'SECTOR SECURED · VICTORY' : 'BASE LOST · DEFEAT', mx + mw * 0.5, my + 30 * d, 15.5, won ? '#56ff88' : '#ff4848', 'center');
      txt((G.M ? tMapName(G.M.zone.mapName) : '') + (isAr() ? ' · الوقت ' : ' · Time ') + mm + ':' + ss + ' · ' + G.matchMode.toUpperCase(), mx + mw * 0.5, my + 52 * d, 10, '#b8ccc0', 'center', false);
      // 2x2 Stats Grid
      const st = team.stats;
      const stats = [
        ['DESTROYED', String(st.kills), '#ff8868'],
        ['HARVESTED', '$' + Math.round(st.harvested).toLocaleString(), '#56f088'],
        ['PEAK ARMY', String(st.peakArmy) + (isAr() ? ' وحدة' : ' units'), '#74e0ff'],
        ['UPGRADES', String(st.upgrades || 0) + (isAr() ? ' تقنية' : ' tech'), '#c888ff'],
      ];
      const sw = (mw - 38 * d) * 0.5, sh2 = 34 * d;
      for (let i = 0; i < 4; i++) {
        const bx = mx + 14 * d + (i % 2) * (sw + 10 * d), by = my + 70 * d + Math.floor(i / 2) * (sh2 + 6 * d);
        box(bx, by, sw, sh2, 'rgba(14,22,19,0.9)', 'rgba(120,160,140,0.35)');
        txt(stats[i][0], bx + 10 * d, by + 11 * d, 8, '#8ea89a', 'left');
        txt(stats[i][1], bx + 10 * d, by + 24 * d, 11, stats[i][2], 'left');
      }
      // Army Strength Timeline Graph!
      const gx = mx + 14 * d, gy = my + 158 * d, gw = mw - 28 * d, gh = 118 * d;
      box(gx, gy, gw, gh, 'rgba(5,10,8,0.9)', 'rgba(110,150,130,0.4)');
      txt('ARMY STRENGTH TIMELINE (YOU vs ENEMY)', gx + 8 * d, gy + 12 * d, 8.2, '#9eb8aa', 'left');
      if (G.history.length >= 2) {
        let maxV = 4;
        for (const h of G.history) maxV = Math.max(maxV, h.my, h.en);
        const plot = (key, col) => {
          ctx.strokeStyle = col; ctx.lineWidth = 2 * d; ctx.beginPath();
          for (let i = 0; i < G.history.length; i++) {
            const px = gx + 8 * d + (i / (G.history.length - 1)) * (gw - 16 * d);
            const py = gy + gh - 10 * d - (G.history[i][key] / maxV) * (gh - 32 * d);
            if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.stroke();
        };
        plot('en', '#ff4850');
        plot('my', '#56ff88');
      }
      const isCampNext = typeof CAMP !== 'undefined' && CAMP.active && won && CAMP.missionIdx < CAMP.MISSIONS.length - 1;
      const bw = (mw - 42 * d) * 0.5, bh = 38 * d, by = my + mh - 52 * d;
      box(mx + 14 * d, by, bw, bh, 'rgba(38,120,66,0.9)', '#56ff88', 1.5 * d);
      txt(isCampNext ? 'NEXT MISSION' : 'NEXT SECTOR', mx + 14 * d + bw * 0.5, by + bh * 0.5, 11, '#fff', 'center');
      addBtn(mx + 14 * d, by, bw, bh, () => {
        UI.menuOpen = false;
        if (isCampNext) CAMP.start(CAMP.missionIdx + 1);
        else { if (typeof CAMP !== 'undefined') CAMP.stop(); startSectorTransition((G.zoneIdx + 1) % ZONES.length, 'play', G.preset); }
      });
      box(mx + 28 * d + bw, by, bw, bh, panelBg, accent, 1.5 * d);
      txt('SKIRMISH SETUP', mx + 28 * d + bw * 1.5, by + bh * 0.5, 11, accent, 'center');
      addBtn(mx + 28 * d + bw, by, bw, bh, () => { if (typeof CAMP !== 'undefined') CAMP.stop(); G.phase = 'play'; UI.menuOpen = true; });
    } else {
      txt('SKIRMISH COMMAND SETUP', mx + mw * 0.5, my + 24 * d, 13.5, accent, 'center');
      const padX = 14 * d, fullW = mw - padX * 2;

      // Row 1: Mode (1v1 / 1v1v1 FFA / 2v2) + Preset (Classic / Epic) + Fog (ON / OFF)
      let ry = my + 46 * d;
      txt('MODE · PRESET · FOG OF WAR', mx + padX, ry, 8.8, '#9ab2a4', 'left');
      ry += 11 * d;
      const modeLbl = G.matchMode === '1v1v1' ? '1v1v1 FFA' : G.matchMode === '2v2' ? '2v2 ALLY' : '1v1 DUEL';
      const modeCol = G.matchMode === '1v1v1' ? '#ffa848' : '#58d8ff';
      const mBtns = [
        { l: modeLbl, on: G.matchMode !== '1v1', col: modeCol, fn: () => { G.matchMode = G.matchMode === '1v1' ? '1v1v1' : G.matchMode === '1v1v1' ? '2v2' : '1v1'; } },
        { l: G.preset === 'epic' ? 'EPIC TECH' : 'CLASSIC', on: G.preset === 'epic', col: '#56ff88', fn: () => { G.preset = G.preset === 'epic' ? 'classic' : 'epic'; } },
        { l: G.fogEnabled ? 'FOG: ON' : 'FOG: OFF', on: G.fogEnabled, col: '#f0c448', fn: () => { G.fogEnabled = !G.fogEnabled; } },
      ];
      const rw3 = (fullW - 12 * d) / 3;
      for (let i = 0; i < 3; i++) {
        const bx = mx + padX + i * (rw3 + 6 * d), b = mBtns[i];
        box(bx, ry, rw3, 28 * d, b.on ? 'rgba(46,96,76,0.45)' : panelBg, b.on ? b.col : '#46544c');
        txt(b.l, bx + rw3 * 0.5, ry + 14 * d, 9.2, b.on ? '#fff' : '#a8bab0', 'center');
        addBtn(bx, ry, rw3, 28 * d, () => { b.fn(); sfx('click', CAM.x, CAM.z, 0.5); });
      }

      // Row 2: 3 Factions (GDI | NOD | SCRIN)
      ry += 42 * d;
      txt('FACTION', mx + padX, ry, 8.8, '#9ab2a4', 'left');
      ry += 11 * d;
      const facs = ['gdi', 'nod', 'scrin'];
      for (let i = 0; i < 3; i++) {
        const f = facs[i], on = G.playerFaction === f, fc = factionHex(f);
        const bx = mx + padX + i * (rw3 + 6 * d);
        box(bx, ry, rw3, 30 * d, on ? (f === 'gdi' ? 'rgba(240,184,68,0.28)' : f === 'scrin' ? 'rgba(168,108,255,0.28)' : 'rgba(255,58,68,0.28)') : panelBg, on ? fc : '#46544c');
        txt(f.toUpperCase(), bx + rw3 * 0.5, ry + 15 * d, 10, on ? '#fff' : '#a8bab0', 'center');
        addBtn(bx, ry, rw3, 30 * d, () => { G.playerFaction = f; sfx('click', CAM.x, CAM.z, 0.5); });
      }

      // Row 3: 5 Handcrafted Classic C&C 3 Maps
      ry += 44 * d;
      txt(isAr() ? 'خريطة المعركة' : 'TIBERIUM SECTOR & MAP', mx + padX, ry, 8.8, '#9ab2a4', 'left');
      ry += 11 * d;
      const maps = ['Dustbowl', 'Town', 'Rampage', 'Pipeline', 'Badlands'];
      const mapCols = ['#e8c458', '#58b8ff', '#48ff7c', '#f09c48', '#e86e48'];
      const rw5m = (fullW - 16 * d) / 5;
      for (let i = 0; i < 5; i++) {
        const on = G.zoneIdx === i, bx = mx + padX + i * (rw5m + 4 * d);
        box(bx, ry, rw5m, 28 * d, on ? 'rgba(56,220,110,0.24)' : panelBg, on ? mapCols[i] : '#46544c');
        txt(maps[i], bx + rw5m * 0.5, ry + 14 * d, 8.2, on ? '#fff' : '#a8bab0', 'center');
        addBtn(bx, ry, rw5m, 28 * d, () => { G.zoneIdx = i; sfx('click', CAM.x, CAM.z, 0.5); });
      }

      // Row 4: AI Difficulty
      ry += 42 * d;
      txt(isAr() ? 'مستوى الصعوبة' : 'AI DIFFICULTY', mx + padX, ry, 8.8, '#9ab2a4', 'left');
      ry += 11 * d;
      const diffs = ['easy', 'normal', 'hard'];
      for (let i = 0; i < 3; i++) {
        const on = G.diff === diffs[i], bx = mx + padX + i * (rw3 + 6 * d);
        box(bx, ry, rw3, 26 * d, on ? accentDim : panelBg, on ? accent : '#46544c');
        txt(diffs[i].toUpperCase(), bx + rw3 * 0.5, ry + 13 * d, 9.5, on ? '#fff' : '#a8bab0', 'center');
        addBtn(bx, ry, rw3, 26 * d, () => { G.diff = diffs[i]; sfx('click', CAM.x, CAM.z, 0.5); });
      }

      // Row 5: AI Personality (5 C&C 3 Personalities!)
      ry += 40 * d;
      txt(isAr() ? 'أسلوب الذكاء الاصطناعي' : 'AI PERSONALITY', mx + padX, ry, 8.8, '#9ab2a4', 'left');
      ry += 11 * d;
      const styles = [['balanced', isAr() ? 'متوازن' : 'BAL'], ['rusher', isAr() ? 'سريع' : 'RUSH'], ['turtle', isAr() ? 'دفاعي' : 'TURT'], ['steamroller', isAr() ? 'ثقيل' : 'STEAM'], ['guerrilla', isAr() ? 'عصابات' : 'GUER']];
      const rw5 = (fullW - 16 * d) / 5;
      for (let i = 0; i < 5; i++) {
        const [sk, sl] = styles[i], on = G.aiStyle === sk, bx = mx + padX + i * (rw5 + 4 * d);
        box(bx, ry, rw5, 26 * d, on ? 'rgba(88,216,255,0.25)' : panelBg, on ? '#58d8ff' : '#46544c');
        txt(sl, bx + rw5 * 0.5, ry + 13 * d, 8.4, on ? '#fff' : '#a8bab0', 'center');
        addBtn(bx, ry, rw5, 26 * d, () => { G.aiStyle = sk; sfx('click', CAM.x, CAM.z, 0.5); });
      }

      // Row 6: P2P Play With Brother | Guided Tutorial!
      ry += 38 * d;
      const hw = (fullW - 8 * d) * 0.5;
      box(mx + padX, ry, hw, 30 * d, 'rgba(72,36,112,0.88)', '#c078ff', 1.4 * d);
      txt('VS BROTHER · P2P', mx + padX + hw * 0.5, ry + 15 * d, 9.0, '#f4e4ff', 'center');
      addBtn(mx + padX, ry, hw, 30 * d, () => { UI.menuOpen = false; TUT.stop(); NET.openModal(); sfx('click', CAM.x, CAM.z, 0.6); });
      box(mx + padX + hw + 8 * d, ry, hw, 30 * d, 'rgba(22,74,64,0.90)', '#ffd84a', 1.4 * d);
      txt('PLAY TUTORIAL', mx + padX + hw * 1.5 + 8 * d, ry + 15 * d, 9.0, '#fff6cc', 'center');
      addBtn(mx + padX + hw + 8 * d, ry, hw, 30 * d, () => { UI.menuOpen = false; TUT.start(); sfx('deploy', CAM.x, CAM.z, 0.8); });

      // Row 7: Deploy / Title / Resume
      const by = my + mh - 46 * d, b1w = (fullW - 16 * d) * 0.46, b2w = (fullW - 16 * d) * 0.27;
      box(mx + padX, by, b1w, 34 * d, 'rgba(38,120,66,0.9)', '#56ff88', 1.5 * d);
      txt(isAr() ? 'ابدأ المعركة' : 'DEPLOY MATCH', mx + padX + b1w * 0.5, by + 17 * d, 10.5, '#fff', 'center');
      addBtn(mx + padX, by, b1w, 34 * d, () => {
        UI.menuOpen = false; TUT.stop(); NET.disconnect(); CAM.tyaw = PI / 4;
        startSectorTransition(G.zoneIdx, 'play', G.preset === 'epic' ? 'epic' : 'classic');
      });
      const x2 = mx + padX + b1w + 8 * d;
      box(x2, by, b2w, 34 * d, panelBg, accent);
      txt('TITLE', x2 + b2w * 0.5, by + 17 * d, 9.8, accent, 'center');
      addBtn(x2, by, b2w, 34 * d, () => { UI.menuOpen = false; TUT.stop(); UI.titleHide = false; NET.disconnect(); startSectorTransition(G.zoneIdx, 'title', 'demo'); });
      const x3 = x2 + b2w + 8 * d;
      box(x3, by, b2w, 34 * d, panelBg, '#708478');
      txt(isAr() ? 'متابعة' : 'RESUME', x3 + b2w * 0.5, by + 17 * d, 9.8, '#c8d8ce', 'center');
      addBtn(x3, by, b2w, 34 * d, () => { UI.menuOpen = false; });
    }
  }

  if (HASH.fps && R.fpsText) txt(R.fpsText, sL + pad, H - sB - 8 * d, 10, '#88f0a4', 'left', false);
}
