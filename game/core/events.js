// ============================================================================
// TIBERIUM WATCH V2 — Typed Event Bus (Sim -> Render / VFX / UI / Audio)
// ============================================================================
// Canonical event names:
//   'match:start'         { state }
//   'match:end'           { winnerTeam, reason }
//   'building:placed'     { building }
//   'building:complete'   { building }
//   'building:destroyed'  { building, sold }
//   'building:captured'   { building, oldTeam, newTeam }
//   'unit:spawned'        { unit }
//   'unit:killed'         { unit, crushed }
//   'unit:promoted'       { unit, vet }
//   'husk:created'        { husk }
//   'husk:revived'        { husk, unit }
//   'husk:destroyed'      { husk }
//   'weapon:fired'        { src, target, wpn, sx, sy, sz, tx, ty, tz, heroic, upgraded }
//   'projectile:impact'   { x, y, z, wpn, splash, blueTib }
//   'tib:exploded'        { x, y, z, radius }
//   'bridge:damaged'      { bridge }
//   'bridge:destroyed'    { bridge }
//   'bridge:repaired'     { bridge }
//   'garrison:changed'    { garrison }
//   'garrison:cleared'    { garrison, x, y, z }
//   'spike:captured'      { spike, team }
//   'power:activated'     { powerId, team, x, z }
//   'superweapon:ready'   { team, kind }
//   'superweapon:fired'   { strike }
//   'superweapon:impact'  { strike }
//   'eva:alert'           { team, key, text, color, sound, voice, x, z }
//   'ui:commandMarker'    { x, z, kind }
//   'ui:selectionChanged' { ids }
//   'ui:ping'             { x, z, team, color }
//   'scar:decal'          { kind, x, z, radius, yaw } // 'crater'|'scorch'|'tread'|'tib'
//   'popup:text'          { x, y, z, text, color }

export class EventBus {
  constructor() {
    this._map = new Map();
  }

  on(event, fn) {
    let list = this._map.get(event);
    if (!list) {
      list = [];
      this._map.set(event, list);
    }
    list.push(fn);
    return () => this.off(event, fn);
  }

  off(event, fn) {
    const list = this._map.get(event);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }

  emit(event, payload) {
    const list = this._map.get(event);
    if (!list || list.length === 0) return;
    for (let i = 0; i < list.length; i++) {
      list[i](payload);
    }
  }

  clear() {
    this._map.clear();
  }
}
