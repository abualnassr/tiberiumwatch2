// ============================================================================
// TIBERIUM WATCH V2 — Dual-Scheme C&C 3 RTS Input Controller
// Modern Right-Click & Classic C&C Left-Click, Formation-Drag, Smart Context,
// Box Marquee, Control Groups, Hotkeys, Mouse/Wheel/Edge-Scroll & Touch
// ============================================================================
import { MAP_HALF } from '../core/constants.js';
import { clamp, dist } from '../core/math.js';

const FORMATION_DRAG_PX = 18;
const MARQUEE_DRAG_PX = 8;
const DOUBLE_CLICK_MS = 320;
const EDGE_SCROLL_MARGIN = 10;
const EDGE_SCROLL_SPEED = 520; // CSS px/sec
const KEY_PAN_SPEED = 780;     // CSS px/sec
const KEY_ORBIT_SPEED = 1.65;  // rad/sec
const SETTINGS_STORAGE_KEY = 'tw2_settings_v1';
const DEFAULT_SETTINGS = { edgeScroll: true, panSpeed: 1.0 };

const COMMANDEER_TYPES = new Set(['nod_flame', 'nod_stealth', 'nod_bike']);

const IS_TOUCH_DEVICE =
  typeof window !== 'undefined' &&
  ((navigator.maxTouchPoints > 1) ||
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    /iPad|iPhone|iPod|Android/i.test(navigator.userAgent || ''));

function loadStoredSettings() {
  const out = { ...DEFAULT_SETTINGS };
  if (typeof localStorage === 'undefined') return out;
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.edgeScroll === 'boolean') out.edgeScroll = parsed.edgeScroll;
      if (Number.isFinite(Number(parsed.panSpeed))) out.panSpeed = clamp(Number(parsed.panSpeed), 0.4, 2.2);
    }
  } catch (_err) {}
  return out;
}

function saveStoredSettings(settings) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({
      edgeScroll: !!settings.edgeScroll,
      panSpeed: clamp(Number(settings.panSpeed ?? DEFAULT_SETTINGS.panSpeed), 0.4, 2.2),
    }));
  } catch (_err) {}
}

export class InputController {
  constructor(canvas, state, sim, sceneRenderer, hud, bus) {
    this.canvas = canvas;
    this.state = state;
    this.sim = sim;
    this.sceneRenderer = sceneRenderer;
    this.hud = hud;
    this.bus = bus;

    this.settings = loadStoredSettings();

    this.keys = new Set();
    this.ctrlHeld = false;
    this.shiftHeld = false;
    this.altHeld = false;

    this.mouseScreen = { x: -1, y: -1, inside: false };
    this._hoverWorld = null;
    this._hoverValid = true;
    this._hoverPick = null;
    this._formationDrag = null;

    // Drag states
    this._leftDrag = null;   // { startX, startY, curX, curY, active }
    this._rightDrag = null;  // { startX, startY, startWorld, curX, curY, mode: 'formation'|'pan'|'pending' }
    this._midDrag = null;    // { lastX, lastY }
    this._lastClick = { time: 0, entityId: null, entityType: null };
    this._lastGroupTap = { key: null, time: 0 };

    // Touch states (including iPadOS synthetic mouse event suppression)
    this._touches = new Map();
    this._touchTap = null;
    this._touchPlace = null;
    this._touchBox = null;
    this._touchPickActive = false;
    this._lastTouchTime = 0;
    this._pinchDist = 0;
    this._pinchMid = null;

    this._marqueeEl = document.getElementById('marquee-box');
    this._listeners = [];

    this._bindEvents();
  }

  // --------------------------------------------------------------------------
  // PUBLIC API
  // --------------------------------------------------------------------------
  applySettings(opts = {}) {
    if (!opts || typeof opts !== 'object') return this.getSettings();
    if (typeof opts.edgeScroll === 'boolean') {
      this.settings.edgeScroll = opts.edgeScroll;
    }
    if (opts.panSpeed !== undefined && Number.isFinite(Number(opts.panSpeed))) {
      this.settings.panSpeed = clamp(Number(opts.panSpeed), 0.4, 2.2);
    }
    saveStoredSettings(this.settings);
    return this.getSettings();
  }

  getSettings() {
    return {
      edgeScroll: !!this.settings.edgeScroll,
      panSpeed: this.settings.panSpeed,
    };
  }

  getOverlayState() {
    return {
      hoverWorld: this._hoverWorld ? { ...this._hoverWorld } : null,
      hoverValid: this._hoverValid,
      formationDrag: this._formationDrag ? { ...this._formationDrag } : null,
    };
  }

  update(dt) {
    if (this.state.phase !== 'play') {
      this._hideMarquee();
      this._formationDrag = null;
      return;
    }

    const safeDt = Math.min(dt || 0.016, 0.1);
    const hasSelUnits = this._selectedPlayerUnitIds().length > 0;
    const panMult = clamp(Number(this.settings?.panSpeed ?? 1.0), 0.4, 2.2);
    const isTouchOrMobile = IS_TOUCH_DEVICE || !!this.sceneRenderer?.isMobile;
    const recentTouch = this._lastTouchTime > 0 && performance.now() - this._lastTouchTime < 900;

    // 1. Keyboard panning (Arrows always pan; WASD pans freely, with A/S guarded when units selected)
    let panX = 0;
    let panY = 0;
    if (this.keys.has('ArrowLeft') || (!hasSelUnits && this.keys.has('KeyA'))) panX -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) panX += 1;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) panY -= 1;
    if (this.keys.has('ArrowDown') || (!hasSelUnits && this.keys.has('KeyS'))) panY += 1;

    // 2. Gentle edge-scrolling when pointer is near viewport edges (disabled on touch/mobile devices)
    let isEdgePan = false;
    if (
      !isTouchOrMobile &&
      !recentTouch &&
      this.settings.edgeScroll &&
      panX === 0 &&
      panY === 0 &&
      this.mouseScreen.inside &&
      !this._leftDrag?.active &&
      !this._midDrag &&
      this.mouseScreen.x >= 0
    ) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (this.mouseScreen.x <= EDGE_SCROLL_MARGIN) panX -= 0.7;
      else if (this.mouseScreen.x >= vw - EDGE_SCROLL_MARGIN) panX += 0.7;
      if (this.mouseScreen.y <= EDGE_SCROLL_MARGIN) panY -= 0.7;
      else if (this.mouseScreen.y >= vh - EDGE_SCROLL_MARGIN) panY += 0.7;
      if (panX !== 0 || panY !== 0) isEdgePan = true;
    }

    if (panX !== 0 || panY !== 0) {
      const len = Math.hypot(panX, panY);
      const speed = (isEdgePan ? EDGE_SCROLL_SPEED : KEY_PAN_SPEED) * panMult;
      this.sceneRenderer?.pan?.((panX / len) * speed * safeDt, (panY / len) * speed * safeDt);
    }

    // 3. Camera orbit (Q / E)
    if (this.keys.has('KeyQ')) this.sceneRenderer?.orbit?.(-KEY_ORBIT_SPEED * safeDt);
    if (this.keys.has('KeyE')) this.sceneRenderer?.orbit?.(KEY_ORBIT_SPEED * safeDt);

    // 4. Refresh hover world & contextual cursor continuously (skip stale mouse hover after touch)
    if (!recentTouch && !isTouchOrMobile && this.mouseScreen.inside && this.mouseScreen.x >= 0) {
      this._updateHover(this.mouseScreen.x, this.mouseScreen.y);
    }
  }

  dispose() {
    for (const [el, evt, fn, opts] of this._listeners) {
      el.removeEventListener(evt, fn, opts);
    }
    this._listeners = [];
    this._hideMarquee();
  }

  // --------------------------------------------------------------------------
  // EVENT BINDING
  // --------------------------------------------------------------------------
  _on(el, evt, fn, opts) {
    el.addEventListener(evt, fn, opts);
    this._listeners.push([el, evt, fn, opts]);
  }

  _bindEvents() {
    const c = this.canvas;

    this._on(c, 'contextmenu', (e) => e.preventDefault());

    this._on(c, 'mousedown', (e) => this._onMouseDown(e));
    this._on(window, 'mousemove', (e) => this._onMouseMove(e));
    this._on(window, 'mouseup', (e) => this._onMouseUp(e));
    this._on(c, 'mouseleave', () => {
      this.mouseScreen.inside = false;
      this.hud?.setCursor?.('');
    });
    this._on(c, 'mouseenter', () => {
      if (this._lastTouchTime > 0 && performance.now() - this._lastTouchTime < 900) return;
      this.mouseScreen.inside = true;
    });

    this._on(c, 'wheel', (e) => this._onWheel(e), { passive: false });

    // Touch support
    this._on(c, 'touchstart', (e) => this._onTouchStart(e), { passive: false });
    this._on(c, 'touchmove', (e) => this._onTouchMove(e), { passive: false });
    this._on(c, 'touchend', (e) => this._onTouchEnd(e), { passive: false });
    this._on(c, 'touchcancel', (e) => this._onTouchCancel(e), { passive: false });

    // Keyboard hotkeys
    this._on(window, 'keydown', (e) => this._onKeyDown(e));
    this._on(window, 'keyup', (e) => this._onKeyUp(e));
    this._on(window, 'blur', () => {
      this.keys.clear();
      this.ctrlHeld = false;
      this.shiftHeld = false;
      this.altHeld = false;
      this._midDrag = null;
      this._leftDrag = null;
      this._rightDrag = null;
      this._formationDrag = null;
      this._touches.clear();
      this._touchTap = null;
      this._touchPlace = null;
      this._touchBox = null;
      this._hideMarquee();
    });
  }

  // --------------------------------------------------------------------------
  // MOUSE HANDLERS (Modern & Classic Schemes)
  // --------------------------------------------------------------------------
  _canvasCoords(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      sx: clientX - rect.left,
      sy: clientY - rect.top,
      rect,
    };
  }

  _screenToWorld(sx, sy) {
    const hFn = this.state.map?.heightAt || null;
    return this.sceneRenderer?.screenToWorld?.(sx, sy, hFn) || null;
  }

  _onMouseDown(e) {
    if (this._lastTouchTime > 0 && performance.now() - this._lastTouchTime < 900) return;
    if (this.state.phase !== 'play') return;
    this.ctrlHeld = e.ctrlKey || e.metaKey;
    this.shiftHeld = e.shiftKey;
    this.altHeld = e.altKey;

    const { sx, sy } = this._canvasCoords(e.clientX, e.clientY);
    this.mouseScreen.x = sx;
    this.mouseScreen.y = sy;
    this.mouseScreen.inside = true;

    const world = this._screenToWorld(sx, sy);

    // Middle-mouse drag camera pan
    if (e.button === 1) {
      e.preventDefault();
      this._midDrag = { lastX: e.clientX, lastY: e.clientY };
      return;
    }

    // Left button
    if (e.button === 0) {
      // 1. Building placement mode
      if (this.state.placingBuilding) {
        this._tryPlaceBuilding(world);
        return;
      }

      // 2. Active targeted command mode (repair, sell, powerDown, attackMove, reverse, superweapon, power:*, ability:*, rally)
      if (this.state.commandMode) {
        this._executeCommandMode(sx, sy, world);
        return;
      }

      // 3. Ctrl+Left-Click Force-Fire in Classic mode (or whenever user Ctrl+Left-clicks with armed units selected)
      if (this.ctrlHeld && this._selectedPlayerUnitIds().length > 0 && this.state.controlScheme === 'classic') {
        if (world) this._issueForceFire(sx, sy, world);
        return;
      }

      // Start potential marquee drag
      this._leftDrag = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startX: sx,
        startY: sy,
        curX: sx,
        curY: sy,
        active: false,
      };
      return;
    }

    // Right button
    if (e.button === 2) {
      // Cancel placement or command mode immediately
      if (this.state.placingBuilding) {
        this.state.placingBuilding = null;
        return;
      }
      if (this.state.commandMode) {
        this.state.commandMode = null;
        return;
      }

      const unitIds = this._selectedPlayerUnitIds();
      const canFormation = unitIds.length > 0 && world != null;

      this._rightDrag = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        startX: sx,
        startY: sy,
        startWorld: world,
        curWorld: world,
        movedPx: 0,
        mode: canFormation ? 'pending-formation' : 'pan',
      };
    }
  }

  _onMouseMove(e) {
    if (this._lastTouchTime > 0 && performance.now() - this._lastTouchTime < 900) return;
    if (this.state.phase !== 'play') return;
    this.ctrlHeld = e.ctrlKey || e.metaKey;
    this.shiftHeld = e.shiftKey;
    this.altHeld = e.altKey;

    const { sx, sy } = this._canvasCoords(e.clientX, e.clientY);
    this.mouseScreen.x = sx;
    this.mouseScreen.y = sy;

    // Middle-mouse drag pan (exact SceneRenderer sign: pan(-dx, -dy))
    if (this._midDrag) {
      const dx = e.clientX - this._midDrag.lastX;
      const dy = e.clientY - this._midDrag.lastY;
      this._midDrag.lastX = e.clientX;
      this._midDrag.lastY = e.clientY;
      this.sceneRenderer?.pan?.(-dx, -dy);
      return;
    }

    // Left-mouse marquee box selection
    if (this._leftDrag) {
      this._leftDrag.curX = sx;
      this._leftDrag.curY = sy;
      const d = Math.hypot(e.clientX - this._leftDrag.startClientX, e.clientY - this._leftDrag.startClientY);
      if (!this._leftDrag.active && d >= MARQUEE_DRAG_PX) {
        this._leftDrag.active = true;
      }
      if (this._leftDrag.active) {
        this._updateMarqueeBox(
          this._leftDrag.startClientX,
          this._leftDrag.startClientY,
          e.clientX,
          e.clientY
        );
      }
      return;
    }

    // Right-mouse formation-drag OR camera pan (when no units selected)
    if (this._rightDrag) {
      const dx = e.clientX - this._rightDrag.lastClientX;
      const dy = e.clientY - this._rightDrag.lastClientY;
      this._rightDrag.lastClientX = e.clientX;
      this._rightDrag.lastClientY = e.clientY;
      this._rightDrag.movedPx = Math.hypot(
        e.clientX - this._rightDrag.startClientX,
        e.clientY - this._rightDrag.startClientY
      );

      if (this._rightDrag.mode === 'pan') {
        this.sceneRenderer?.pan?.(-dx, -dy);
        return;
      }

      if (this._rightDrag.movedPx >= FORMATION_DRAG_PX && this._rightDrag.startWorld) {
        this._rightDrag.mode = 'formation';
        const curWorld = this._screenToWorld(sx, sy);
        if (curWorld) {
          this._rightDrag.curWorld = curWorld;
          const sw = this._rightDrag.startWorld;
          const yaw = Math.atan2(curWorld.x - sw.x, curWorld.z - sw.z);
          this._formationDrag = {
            x: sw.x,
            z: sw.z,
            yaw,
            count: this._selectedPlayerUnitIds().length,
          };
        }
      }
      return;
    }

    // Hover picking & cursor update when pointer is over the canvas
    if (e.target === this.canvas) {
      this.mouseScreen.inside = true;
      this._updateHover(sx, sy);
    } else {
      this.mouseScreen.inside = false;
      this.hud?.setCursor?.('');
    }
  }

  _onMouseUp(e) {
    if (this._lastTouchTime > 0 && performance.now() - this._lastTouchTime < 900) return;
    if (this.state.phase !== 'play') return;
    const { sx, sy } = this._canvasCoords(e.clientX, e.clientY);

    if (e.button === 1 && this._midDrag) {
      this._midDrag = null;
      return;
    }

    if (e.button === 0 && this._leftDrag) {
      const drag = this._leftDrag;
      this._leftDrag = null;
      if (drag.active) {
        this._hideMarquee();
        this._selectUnitsInBox(drag.startX, drag.startY, sx, sy, e.shiftKey);
      } else {
        const world = this._screenToWorld(sx, sy);
        this._handleLeftClick(sx, sy, world, e.shiftKey);
      }
      return;
    }

    if (e.button === 2 && this._rightDrag) {
      const drag = this._rightDrag;
      this._rightDrag = null;

      if (drag.mode === 'formation' && this._formationDrag) {
        const fd = this._formationDrag;
        this._formationDrag = null;
        const unitIds = this._selectedPlayerUnitIds();
        if (unitIds.length > 0) {
          this.sim?.commandMove?.(unitIds, fd.x, fd.z, {
            desiredYaw: fd.yaw,
          });
          this._emitBark(unitIds, 'move');
        }
        return;
      }

      this._formationDrag = null;

      // Short right-click
      if (drag.movedPx < 10) {
        if (this.state.controlScheme === 'classic') {
          // Classic C&C: Right-click deselects
          this._setSelection([]);
        } else {
          // Modern RTS: Right-click issues smart context command!
          const world = this._screenToWorld(sx, sy);
          if (this.ctrlHeld && this._selectedPlayerUnitIds().length > 0) {
            if (world) this._issueForceFire(sx, sy, world);
          } else {
            this._issueContextCommand(sx, sy, world);
          }
        }
      }
    }
  }

  _onWheel(e) {
    if (this.state.phase !== 'play') return;
    e.preventDefault();
    const { sx, sy } = this._canvasCoords(e.clientX, e.clientY);
    const factor = e.deltaY > 0 ? 1.1 : 0.909;
    this.sceneRenderer?.zoomAt?.(factor, sx, sy);
  }

  // --------------------------------------------------------------------------
  // TOUCH SUPPORT (Tap Select/Command, Drag-Place Building, Box-Select, Pan, Pinch)
  // --------------------------------------------------------------------------
  _updatePlacementHover(sx, sy) {
    const world = this._screenToWorld(sx, sy);
    this._hoverWorld = world;
    if (this.state.placingBuilding && world && this.state.map?.canPlaceBuilding) {
      const res = this.state.map.canPlaceBuilding(
        this.state,
        this.state.playerTeam,
        this.state.placingBuilding.type,
        world.x,
        world.z
      );
      this._hoverValid = !!res.valid;
    } else {
      this._hoverValid = !!world;
    }
    return world;
  }

  _onTouchStart(e) {
    this._lastTouchTime = performance.now();
    if (this.state.phase !== 'play') return;
    if (e.cancelable) e.preventDefault();

    for (const t of e.changedTouches) {
      this._touches.set(t.identifier, { x: t.clientX, y: t.clientY });
    }

    if (this._touches.size === 1) {
      const t = e.touches[0];
      const { sx, sy } = this._canvasCoords(t.clientX, t.clientY);

      // 1-finger touch while placing a building: drag ghost smoothly across the ground!
      if (this.state.placingBuilding) {
        this._touchPlace = {
          id: t.identifier,
          startX: t.clientX,
          startY: t.clientY,
        };
        this._touchTap = null;
        this._touchBox = null;
        this._updatePlacementHover(sx, sy);
        return;
      }

      if (this.state.commandMode === 'boxSelect') {
        this._touchBox = {
          id: t.identifier,
          startClientX: t.clientX,
          startClientY: t.clientY,
          startX: sx,
          startY: sy,
          curX: sx,
          curY: sy,
          active: false,
        };
        this._touchTap = null;
        this._touchPlace = null;
        return;
      }

      this._touchTap = {
        id: t.identifier,
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastY: t.clientY,
        moved: false,
      };
      this._touchPlace = null;
    } else if (this._touches.size === 2) {
      this._touchTap = null;
      this._touchPlace = null;
      if (this._touchBox) {
        this._touchBox = null;
        this._hideMarquee();
      }
      const pts = Array.from(this._touches.values());
      this._pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      this._pinchMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      this._pinchAngle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
    }
  }

  _onTouchMove(e) {
    this._lastTouchTime = performance.now();
    if (this.state.phase !== 'play') return;
    if (e.cancelable) e.preventDefault();

    for (const t of e.changedTouches) {
      if (this._touches.has(t.identifier)) {
        this._touches.set(t.identifier, { x: t.clientX, y: t.clientY });
      }
    }

    // Live 1-finger building placement drag preview
    if (this._touches.size === 1 && this._touchPlace && this.state.placingBuilding) {
      const pt = this._touches.get(this._touchPlace.id);
      if (!pt) return;
      const { sx, sy } = this._canvasCoords(pt.x, pt.y);
      this._updatePlacementHover(sx, sy);
      return;
    }

    if (this._touches.size === 1 && this._touchBox) {
      const pt = this._touches.get(this._touchBox.id);
      if (!pt) return;
      const { sx, sy } = this._canvasCoords(pt.x, pt.y);
      this._touchBox.curX = sx;
      this._touchBox.curY = sy;
      if (!this._touchBox.active && Math.hypot(pt.x - this._touchBox.startClientX, pt.y - this._touchBox.startClientY) >= MARQUEE_DRAG_PX) {
        this._touchBox.active = true;
      }
      if (this._touchBox.active) {
        this._updateMarqueeBox(this._touchBox.startClientX, this._touchBox.startClientY, pt.x, pt.y);
      }
      return;
    }

    if (this._touches.size === 1 && this._touchTap) {
      const pt = this._touches.get(this._touchTap.id);
      if (!pt) return;
      const dx = pt.x - this._touchTap.lastX;
      const dy = pt.y - this._touchTap.lastY;
      this._touchTap.lastX = pt.x;
      this._touchTap.lastY = pt.y;
      if (Math.hypot(pt.x - this._touchTap.startX, pt.y - this._touchTap.startY) > 10) {
        this._touchTap.moved = true;
      }
      if (this._touchTap.moved) {
        this.sceneRenderer?.pan?.(-dx, -dy);
      }
    } else if (this._touches.size === 2) {
      const pts = Array.from(this._touches.values());
      const curDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
      const curAngle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
      if (this._pinchDist > 8 && curDist > 8) {
        const factor = this._pinchDist / curDist;
        const { sx, sy } = this._canvasCoords(mid.x, mid.y);
        this.sceneRenderer?.zoomAt?.(clamp(factor, 0.85, 1.18), sx, sy);
      }
      if (this._pinchAngle != null && curDist > 42) {
        let dAng = curAngle - this._pinchAngle;
        while (dAng > Math.PI) dAng -= Math.PI * 2;
        while (dAng < -Math.PI) dAng += Math.PI * 2;
        if (Math.abs(dAng) > 0.008 && Math.abs(dAng) < 0.35) {
          this.sceneRenderer?.orbit?.(dAng * 0.9);
        }
      }
      if (this._pinchMid) {
        this.sceneRenderer?.pan?.(-(mid.x - this._pinchMid.x), -(mid.y - this._pinchMid.y));
      }
      this._pinchDist = curDist;
      this._pinchMid = mid;
      this._pinchAngle = curAngle;
    }
  }

  _onTouchEnd(e) {
    this._lastTouchTime = performance.now();
    if (this.state.phase !== 'play') return;
    if (e.cancelable) e.preventDefault();

    for (const t of e.changedTouches) {
      this._touches.delete(t.identifier);

      // Finalize 1-finger drag-or-tap building placement if green/valid
      if (this._touchPlace && this._touchPlace.id === t.identifier) {
        this._touchPlace = null;
        if (this.state.placingBuilding) {
          const { sx, sy } = this._canvasCoords(t.clientX, t.clientY);
          const world = this._updatePlacementHover(sx, sy);
          if (world && this._hoverValid) {
            this._tryPlaceBuilding(world);
            if (!this.state.placingBuilding) {
              this._hoverWorld = null;
              this.hud?._syncModeButtons?.();
            }
          }
        }
        continue;
      }

      if (this._touchBox && this._touchBox.id === t.identifier) {
        const tb = this._touchBox;
        this._touchBox = null;
        this._hideMarquee();
        const { sx, sy } = this._canvasCoords(t.clientX, t.clientY);
        if (tb.active) {
          this._selectUnitsInBox(tb.startX, tb.startY, sx, sy, false);
        }
        this.state.commandMode = null;
        this.hud?._syncModeButtons?.();
        continue;
      }

      if (this._touchTap && this._touchTap.id === t.identifier && !this._touchTap.moved) {
        const { sx, sy } = this._canvasCoords(t.clientX, t.clientY);
        const world = this._screenToWorld(sx, sy);
        this._touchPickActive = true;
        try {
          if (this.state.placingBuilding) {
            this._updatePlacementHover(sx, sy);
            if (world && this._hoverValid) {
              this._tryPlaceBuilding(world);
              if (!this.state.placingBuilding) {
                this._hoverWorld = null;
              }
            }
          } else if (this.state.commandMode && this.state.commandMode !== 'boxSelect') {
            this._executeCommandMode(sx, sy, world, true);
          } else {
            // Tap behaves like smart Classic click on touchscreens with 1.45x pick radius!
            this._handleClassicClick(sx, sy, world, false);
          }
        } finally {
          this._touchPickActive = false;
        }
        this.hud?._syncModeButtons?.();
      }
    }

    if (this._touches.size === 0) {
      this._touchTap = null;
      this._touchPlace = null;
      this._touchBox = null;
      this._pinchDist = 0;
      this._pinchMid = null;
    }
  }

  _onTouchCancel(e) {
    this._lastTouchTime = performance.now();
    for (const t of e.changedTouches) {
      this._touches.delete(t.identifier);
    }
    this._touchTap = null;
    this._touchPlace = null;
    if (this._touchBox) {
      this._touchBox = null;
      this._hideMarquee();
    }
    this._pinchDist = 0;
    this._pinchMid = null;
  }

  // --------------------------------------------------------------------------
  // KEYBOARD HOTKEYS
  // --------------------------------------------------------------------------
  _onKeyDown(e) {
    if (this.state.phase !== 'play') return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

    this.keys.add(e.code);
    this.ctrlHeld = e.ctrlKey || e.metaKey;
    this.shiftHeld = e.shiftKey;
    this.altHeld = e.altKey;

    const teamId = this.state.playerTeam;
    const unitIds = this._selectedPlayerUnitIds();

    // Esc: close settings modal -> cancel placement -> cancel commandMode -> clear selection
    if (e.code === 'Escape') {
      if (this.hud?.isSettingsOpen?.()) {
        this.hud.toggleSettings(false);
        return;
      }
      if (this.state.placingBuilding) {
        this.state.placingBuilding = null;
      } else if (this.state.commandMode) {
        this.state.commandMode = null;
      } else {
        this._setSelection([]);
      }
      return;
    }

    // Control Groups: 1-9 / Ctrl+1-9 / Shift+1-9
    if (e.code >= 'Digit1' && e.code <= 'Digit9') {
      const grp = e.code.slice(5);
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (this.state.selection.length > 0) {
          this.state.controlGroups[grp] = [...this.state.selection];
        }
      } else if (e.shiftKey) {
        e.preventDefault();
        const prev = this.state.controlGroups[grp] || [];
        const merged = Array.from(new Set([...prev, ...this.state.selection]));
        this.state.controlGroups[grp] = merged;
      } else {
        const list = (this.state.controlGroups[grp] || []).filter((id) => this._isAliveFriendly(id));
        this.state.controlGroups[grp] = list;
        if (list.length > 0) {
          this._setSelection(list);
          const now = performance.now();
          if (this._lastGroupTap.key === grp && now - this._lastGroupTap.time < DOUBLE_CLICK_MS) {
            this._focusOnIds(list);
          }
          this._lastGroupTap = { key: grp, time: now };
        }
      }
      return;
    }

    if (e.repeat) return;

    // A: Attack-Move (when units selected)
    if (e.code === 'KeyA' && unitIds.length > 0) {
      this.state.placingBuilding = null;
      this.state.commandMode = this.state.commandMode === 'attackMove' ? null : 'attackMove';
      return;
    }

    // V: Reverse-Move (when units selected)
    if (e.code === 'KeyV' && unitIds.length > 0) {
      this.state.placingBuilding = null;
      this.state.commandMode = this.state.commandMode === 'reverse' ? null : 'reverse';
      return;
    }

    // S: Stop (when units selected)
    if (e.code === 'KeyS' && unitIds.length > 0) {
      this.sim?.commandStop?.(unitIds);
      this.state.commandMode = null;
      return;
    }

    // X: Scatter
    if (e.code === 'KeyX' && unitIds.length > 0) {
      this.sim?.commandScatter?.(unitIds);
      this._emitBark(unitIds, 'move');
      return;
    }

    // H: Focus HQ
    if (e.code === 'KeyH') {
      this.hud?.focusHQ?.();
      return;
    }

    // Space: Focus last tactical alert
    if (e.code === 'Space') {
      e.preventDefault();
      const pos = this.hud?.getLastAlertPos?.();
      if (pos) {
        this.sceneRenderer?.focusOn?.(pos.x, pos.z, false);
      } else {
        this.hud?.focusHQ?.();
      }
    }
  }

  _onKeyUp(e) {
    this.keys.delete(e.code);
    this.ctrlHeld = e.ctrlKey || e.metaKey;
    this.shiftHeld = e.shiftKey;
    this.altHeld = e.altKey;
  }

  // --------------------------------------------------------------------------
  // SELECTION & DOUBLE-CLICK
  // --------------------------------------------------------------------------
  _handleLeftClick(sx, sy, world, shiftKey) {
    if (this.state.controlScheme === 'classic') {
      this._handleClassicClick(sx, sy, world, shiftKey);
      return;
    }
    this._handleModernSelectClick(sx, sy, world, shiftKey);
  }

  _handleModernSelectClick(sx, sy, world, shiftKey) {
    const pick = this.pickEntityAt(sx, sy, world);
    const teamId = this.state.playerTeam;

    if (pick && (pick.kind === 'unit' || pick.kind === 'building' || pick.kind === 'garrison')) {
      const ent = pick.entity;
      const isFriendly =
        (pick.kind === 'unit' && ent.team === teamId) ||
        (pick.kind === 'building' && ent.team === teamId) ||
        (pick.kind === 'garrison' && ent.owner === teamId);

      if (isFriendly) {
        const now = performance.now();
        // Double-click friendly unit -> select all visible player units of same type!
        if (
          pick.kind === 'unit' &&
          this._lastClick.entityId === ent.id &&
          now - this._lastClick.time < DOUBLE_CLICK_MS
        ) {
          this._selectAllVisibleOfType(ent.type);
          this._lastClick = { time: 0, entityId: null, entityType: null };
          return;
        }
        this._lastClick = { time: now, entityId: ent.id, entityType: ent.type };

        if (shiftKey) {
          const exists = this.state.selection.includes(ent.id);
          const next = exists
            ? this.state.selection.filter((id) => id !== ent.id)
            : [...this.state.selection, ent.id];
          this._setSelection(next);
        } else {
          this._setSelection([ent.id]);
        }
        return;
      }
    }

    if (!shiftKey) {
      this._setSelection([]);
    }
  }

  _handleClassicClick(sx, sy, world, shiftKey) {
    const pick = this.pickEntityAt(sx, sy, world);
    const teamId = this.state.playerTeam;
    const selectedUnits = this._selectedPlayerUnits();

    // Check if click is a smart friendly interaction (Engineer -> damaged friendly bldg, Infantry -> APC/garrison, Avatar -> commandeer)
    if (selectedUnits.length > 0 && pick) {
      const action = this._classifyContextAction(selectedUnits, pick);
      if (action && action.kind !== 'move' && action.kind !== 'select') {
        this._executeContextAction(selectedUnits, pick, world, action);
        return;
      }
    }

    // Friendly unit/building/garrison selection
    if (pick && (pick.kind === 'unit' || pick.kind === 'building' || pick.kind === 'garrison')) {
      const ent = pick.entity;
      const isFriendly =
        (pick.kind === 'unit' && ent.team === teamId) ||
        (pick.kind === 'building' && ent.team === teamId) ||
        (pick.kind === 'garrison' && ent.owner === teamId);

      if (isFriendly) {
        const now = performance.now();
        if (
          pick.kind === 'unit' &&
          this._lastClick.entityId === ent.id &&
          now - this._lastClick.time < DOUBLE_CLICK_MS
        ) {
          this._selectAllVisibleOfType(ent.type);
          this._lastClick = { time: 0, entityId: null, entityType: null };
          return;
        }
        this._lastClick = { time: now, entityId: ent.id, entityType: ent.type };

        if (shiftKey) {
          const exists = this.state.selection.includes(ent.id);
          const next = exists
            ? this.state.selection.filter((id) => id !== ent.id)
            : [...this.state.selection, ent.id];
          this._setSelection(next);
        } else {
          this._setSelection([ent.id]);
        }
        return;
      }
    }

    // Otherwise, if units or production building are selected -> issue context command!
    if (selectedUnits.length > 0 || this._selectedProducerBuilding()) {
      this._issueContextCommand(sx, sy, world);
      return;
    }

    if (!shiftKey) this._setSelection([]);
  }

  _selectUnitsInBox(x0, y0, x1, y1, additive) {
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    const teamId = this.state.playerTeam;

    const picked = [];
    for (const u of this.state.units) {
      if (u.dead || u.team !== teamId) continue;
      const sp = this.sceneRenderer?.worldToScreen?.(u.x, (u.y || 0) + (u.spec?.air ? 0 : 0.7), u.z);
      if (!sp || !sp.visible) continue;
      if (sp.x >= minX && sp.x <= maxX && sp.y >= minY && sp.y <= maxY) {
        picked.push(u.id);
      }
    }

    if (additive) {
      const merged = Array.from(new Set([...this.state.selection, ...picked]));
      this._setSelection(merged);
    } else if (picked.length > 0) {
      this._setSelection(picked);
    }
  }

  _selectAllVisibleOfType(unitType) {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;
    const teamId = this.state.playerTeam;
    const ids = [];

    for (const u of this.state.units) {
      if (u.dead || u.team !== teamId || u.type !== unitType) continue;
      const sp = this.sceneRenderer?.worldToScreen?.(u.x, (u.y || 0) + 0.6, u.z);
      if (sp && sp.visible && sp.x >= 0 && sp.x <= w && sp.y >= 0 && sp.y <= h) {
        ids.push(u.id);
      }
    }
    if (ids.length > 0) this._setSelection(ids);
  }

  _setSelection(ids) {
    this.state.selection = ids;
    this.bus?.emit?.('ui:selectionChanged', { ids });
    if (Array.isArray(ids) && ids.length > 0) {
      this._emitBark(ids, 'select');
    }
  }

  _emitBark(unitsOrIds, action) {
    if (!this.bus?.emit || !unitsOrIds || unitsOrIds.length === 0) return;
    const teamId = this.state.playerTeam;
    let lead = null;
    for (const item of unitsOrIds) {
      if (item && typeof item === 'object') {
        if (!item.dead && item.team === teamId) {
          lead = item;
          break;
        }
      } else {
        const u = this.state.units.find((x) => x.id === item && !x.dead && x.team === teamId);
        if (u) {
          lead = u;
          break;
        }
      }
    }
    if (!lead) return;
    this.bus.emit('unit:bark', {
      faction: lead.faction,
      unitType: lead.type,
      action,
    });
  }

  // --------------------------------------------------------------------------
  // TARGETED COMMAND MODES & BUILDING PLACEMENT
  // --------------------------------------------------------------------------
  _tryPlaceBuilding(world) {
    const pb = this.state.placingBuilding;
    if (!pb || !world) return;
    const teamId = this.state.playerTeam;
    const check = this.state.map?.canPlaceBuilding
      ? this.state.map.canPlaceBuilding(this.state, teamId, pb.type, world.x, world.z)
      : { valid: true };
    if (!check.valid) return;

    const placed = this.sim?.placeReadyBuilding?.(teamId, pb.type, world.x, world.z, pb.producerId);
    if (placed !== false) {
      this.state.placingBuilding = null;
    }
  }

  _executeCommandMode(sx, sy, world, isTouch = false) {
    const mode = this.state.commandMode;
    const teamId = this.state.playerTeam;
    const unitIds = this._selectedPlayerUnitIds();
    const pick = this.pickEntityAt(sx, sy, world, isTouch);

    if (mode === 'repair' || mode === 'sell' || mode === 'powerDown') {
      if (pick && pick.kind === 'building' && pick.entity.team === teamId) {
        if (mode === 'repair') this.sim?.toggleRepair?.(pick.entity.id);
        else if (mode === 'sell') this.sim?.sellBuilding?.(pick.entity.id);
        else if (mode === 'powerDown') this.sim?.togglePowerDown?.(pick.entity.id);
      } else if (isTouch) {
        // On touch devices there is no right-click to exit mode: tapping empty/invalid ground cancels cleanly
        this.state.commandMode = null;
      }
      return; // Keep repair/sell/power mode active on desktop like classic C&C 3 until right-click/Esc!
    }

    if (mode === 'superweapon') {
      if (world) {
        this.sim?.fireSuperweapon?.(teamId, world.x, world.z);
        this.state.commandMode = null;
      } else if (isTouch) {
        this.state.commandMode = null;
      }
      return;
    }

    if (mode.startsWith('power:')) {
      const pid = mode.slice(6);
      if (world) {
        this.sim?.activateSupportPower?.(teamId, pid, world.x, world.z);
        this.state.commandMode = null;
      } else if (isTouch) {
        this.state.commandMode = null;
      }
      return;
    }

    if (mode === 'attackMove' || mode === 'reverse') {
      if (world && unitIds.length > 0) {
        const isAM = mode === 'attackMove';
        this.sim?.commandMove?.(unitIds, world.x, world.z, {
          attackMove: isAM,
          reverse: !isAM,
        });
        this._emitBark(unitIds, isAM ? 'attack' : 'move');
      }
      this.state.commandMode = null;
      return;
    }

    if (mode === 'rally') {
      const prod = this._selectedProducerBuilding();
      if (prod && world) {
        this.sim?.setRallyPoint?.(prod.id, world.x, world.z);
      }
      this.state.commandMode = null;
      return;
    }

    if (mode.startsWith('ability:')) {
      const ab = mode.slice(8);
      if (ab === 'commandeer') {
        if (
          pick &&
          pick.kind === 'unit' &&
          pick.entity.team === teamId &&
          COMMANDEER_TYPES.has(pick.entity.type)
        ) {
          this.sim?.triggerUnitAbility?.(unitIds, 'commandeer', {
            id: pick.entity.id,
            kind: 'unit',
          });
          this._emitBark(unitIds, 'ability');
          this.state.commandMode = null;
        } else if (isTouch) {
          this.state.commandMode = null;
        }
      } else if (world) {
        this.sim?.triggerUnitAbility?.(unitIds, ab, { x: world.x, z: world.z });
        this._emitBark(unitIds, 'ability');
        this.bus?.emit?.('ui:commandMarker', { x: world.x, z: world.z, kind: 'move' });
        this.state.commandMode = null;
      } else if (isTouch) {
        this.state.commandMode = null;
      }
    }
  }

  // --------------------------------------------------------------------------
  // SMART CONTEXTUAL COMMANDS & CURSOR CLASSIFICATION
  // --------------------------------------------------------------------------
  _issueForceFire(sx, sy, world) {
    const unitIds = this._selectedPlayerUnitIds();
    if (unitIds.length === 0) return;

    const pick = this.pickEntityAt(sx, sy, world);
    if (pick && (pick.kind === 'unit' || pick.kind === 'building' || pick.kind === 'bridge' || pick.kind === 'garrison')) {
      this.sim?.commandAttack?.(unitIds, { id: pick.entity.id, kind: pick.kind });
      this._emitBark(unitIds, 'attack');
    } else if (world) {
      this.sim?.commandForceFire?.(unitIds, world.x, world.z);
      this._emitBark(unitIds, 'attack');
    }
  }

  _issueContextCommand(sx, sy, world) {
    const selectedUnits = this._selectedPlayerUnits();

    // Production building rally point shortcut
    if (selectedUnits.length === 0) {
      const prod = this._selectedProducerBuilding();
      if (prod && world) {
        this.sim?.setRallyPoint?.(prod.id, world.x, world.z);
      }
      return;
    }

    const pick = this.pickEntityAt(sx, sy, world);
    const action = this._classifyContextAction(selectedUnits, pick);
    this._executeContextAction(selectedUnits, pick, world, action);
  }

  _classifyContextAction(units, pick) {
    const teamId = this.state.playerTeam;
    if (!pick) return { kind: 'move', cursor: 'cursor-move' };

    const hasEngineer = units.some((u) => u.spec?.engineer);
    const hasInfantry = units.some((u) => u.spec?.tab === 'infantry' && !u.spec?.engineer);
    const hasHarvester = units.some((u) => u.spec?.harvester);
    const hasArmed = units.some((u) => u.spec?.dmg > 0 || u.spec?.c4);

    // 1. Walker Husk -> Engineer revives!
    if (pick.kind === 'husk') {
      if (hasEngineer) return { kind: 'capture', targetKind: 'husk', cursor: 'cursor-capture' };
      if (hasArmed) return { kind: 'attack', targetKind: 'husk', cursor: 'cursor-attack' };
    }

    // 2. Tiberium Spike -> Engineer captures!
    if (pick.kind === 'spike') {
      const spOwner = pick.entity.owner;
      const isNeutral = spOwner == null || spOwner < 0;
      if (hasEngineer && spOwner !== teamId) {
        return { kind: 'capture', targetKind: 'spike', cursor: 'cursor-capture' };
      }
      if (hasArmed && !isNeutral && spOwner !== teamId) {
        return { kind: 'attack', targetKind: 'spike', cursor: 'cursor-attack' };
      }
    }

    // 3. Bridge -> Engineer repairs if destroyed; armed units attack if intact (or Force-Fire)
    if (pick.kind === 'bridge') {
      if (pick.entity.destroyed && hasEngineer) {
        return { kind: 'repairBridge', targetKind: 'bridge', cursor: 'cursor-repair' };
      }
      if (!pick.entity.destroyed && this.ctrlHeld && hasArmed) {
        return { kind: 'attack', targetKind: 'bridge', cursor: 'cursor-attack' };
      }
      return { kind: 'move', cursor: 'cursor-move' };
    }

    // 4. Urban Garrison -> Friendly/neutral infantry garrison; enemy garrison -> attack!
    if (pick.kind === 'garrison') {
      const g = pick.entity;
      const isNeutral = g.owner == null || g.owner < 0;
      if (!isNeutral && g.owner !== teamId) {
        if (hasArmed) return { kind: 'attack', targetKind: 'garrison', cursor: 'cursor-attack' };
      } else if (hasInfantry) {
        return { kind: 'garrison', targetKind: 'garrison', cursor: 'cursor-garrison' };
      }
    }

    // 5. Building
    if (pick.kind === 'building') {
      const b = pick.entity;
      if (b.team !== teamId) {
        if (hasEngineer) return { kind: 'capture', targetKind: 'building', cursor: 'cursor-capture' };
        if (hasArmed) return { kind: 'attack', targetKind: 'building', cursor: 'cursor-attack' };
      } else {
        // Friendly building: Engineer repairs if damaged; Harvester returns to Refinery
        if (hasEngineer && b.hp < b.maxHp) {
          return { kind: 'repairBldg', targetKind: 'building', cursor: 'cursor-repair' };
        }
        if (hasHarvester && b.type === 'refinery') {
          return { kind: 'harvestReturn', targetKind: 'building', cursor: 'cursor-move' };
        }
      }
    }

    // 6. Unit
    if (pick.kind === 'unit') {
      const u = pick.entity;
      if (u.team !== teamId) {
        if (hasArmed) return { kind: 'attack', targetKind: 'unit', cursor: 'cursor-attack' };
      } else {
        // Friendly APC with open transport slot -> infantry boards!
        if (
          hasInfantry &&
          u.spec?.transportCap > 0 &&
          (u.passengers?.length || 0) < u.spec.transportCap &&
          !units.some((x) => x.id === u.id)
        ) {
          return { kind: 'garrisonApc', targetKind: 'unit', cursor: 'cursor-garrison' };
        }
      }
    }

    // 7. Tiberium Field -> Harvester harvests!
    if (pick.kind === 'tiberium') {
      if (hasHarvester) return { kind: 'harvest', targetKind: 'tiberium', cursor: 'cursor-move' };
    }

    return { kind: 'move', cursor: 'cursor-move' };
  }

  _executeContextAction(units, pick, world, action) {
    const teamId = this.state.playerTeam;
    const allIds = units.map((u) => u.id);

    if (!action || action.kind === 'move') {
      if (!world) return;
      this.sim?.commandMove?.(allIds, world.x, world.z, {});
      this._emitBark(units, 'move');
      return;
    }

    const ent = pick?.entity;
    if (!ent) return;

    if (action.kind === 'attack') {
      this.sim?.commandAttack?.(allIds, { id: ent.id, kind: action.targetKind });
      this._emitBark(units, 'attack');
    } else if (action.kind === 'capture' || action.kind === 'repairBridge' || action.kind === 'repairBldg') {
      const engIds = units.filter((u) => u.spec?.engineer).map((u) => u.id);
      const otherIds = units.filter((u) => !u.spec?.engineer).map((u) => u.id);
      if (engIds.length > 0) {
        this.sim?.commandAttack?.(engIds, { id: ent.id, kind: action.targetKind });
      }
      if (otherIds.length > 0) {
        if (action.kind === 'capture' && ent.team != null && ent.team !== teamId) {
          this.sim?.commandAttack?.(otherIds, { id: ent.id, kind: action.targetKind });
        } else {
          this.sim?.commandMove?.(otherIds, ent.x, ent.z, {});
        }
      }
      this._emitBark(engIds.length > 0 ? engIds : units, action.kind === 'capture' ? 'attack' : 'move');
    } else if (action.kind === 'garrison' || action.kind === 'garrisonApc') {
      const infIds = units.filter((u) => u.spec?.tab === 'infantry' && !u.spec?.engineer).map((u) => u.id);
      if (infIds.length > 0) {
        this.sim?.commandAttack?.(infIds, { id: ent.id, kind: action.targetKind });
        this._emitBark(infIds, 'move');
      }
    } else if (action.kind === 'harvest') {
      const harvs = units.filter((u) => u.spec?.harvester);
      const harvIds = harvs.map((u) => u.id);
      for (const h of harvs) {
        h.harvFieldId = ent.id;
      }
      if (harvIds.length > 0) {
        this.sim?.commandMove?.(harvIds, ent.x, ent.z, {});
        this._emitBark(harvs, 'move');
      }
    } else if (action.kind === 'harvestReturn') {
      const harvs = units.filter((u) => u.spec?.harvester);
      for (const h of harvs) {
        h.harvRefId = ent.id;
        h.harvState = 'return';
        h.order = 'harvest';
        h.path = [];
      }
      this._emitBark(harvs, 'move');
      this.bus?.emit?.('ui:commandMarker', { x: ent.x, z: ent.z, kind: 'move' });
    }
  }

  // --------------------------------------------------------------------------
  // HOVER EVALUATION & TACTICAL CURSOR
  // --------------------------------------------------------------------------
  _updateHover(sx, sy) {
    const world = this._screenToWorld(sx, sy);
    this._hoverWorld = world;

    const teamId = this.state.playerTeam;

    // 1. Building Placement Preview
    if (this.state.placingBuilding) {
      if (world && this.state.map?.canPlaceBuilding) {
        const res = this.state.map.canPlaceBuilding(
          this.state,
          teamId,
          this.state.placingBuilding.type,
          world.x,
          world.z
        );
        this._hoverValid = !!res.valid;
      } else {
        this._hoverValid = !!world;
      }
      this.hud?.setCursor?.(this._hoverValid ? '' : 'cursor-invalid');
      return;
    }

    this._hoverValid = true;
    const pick = this.pickEntityAt(sx, sy, world);
    this._hoverPick = pick;

    // 2. Explicit Command Mode cursors
    const mode = this.state.commandMode;
    if (mode) {
      if (mode === 'repair') {
        const ok = pick?.kind === 'building' && pick.entity.team === teamId && pick.entity.hp < pick.entity.maxHp;
        this.hud?.setCursor?.(ok ? 'cursor-repair' : 'cursor-invalid');
      } else if (mode === 'sell') {
        const ok = pick?.kind === 'building' && pick.entity.team === teamId;
        this.hud?.setCursor?.(ok ? 'cursor-sell' : 'cursor-invalid');
      } else if (mode === 'powerDown') {
        const ok = pick?.kind === 'building' && pick.entity.team === teamId;
        this.hud?.setCursor?.(ok ? 'cursor-power' : 'cursor-invalid');
      } else if (mode === 'superweapon' || mode.startsWith('power:')) {
        this.hud?.setCursor?.('cursor-super');
      } else if (mode === 'attackMove') {
        this.hud?.setCursor?.('cursor-attackMove');
      } else if (mode === 'reverse' || mode === 'rally') {
        this.hud?.setCursor?.('cursor-move');
      } else if (mode === 'ability:commandeer') {
        const ok = pick?.kind === 'unit' && pick.entity.team === teamId && COMMANDEER_TYPES.has(pick.entity.type);
        this.hud?.setCursor?.(ok ? 'cursor-commandeer' : 'cursor-invalid');
      } else if (mode.startsWith('ability:')) {
        this.hud?.setCursor?.('cursor-move');
      }
      return;
    }

    // 3. Smart contextual cursor when units are selected
    const selectedUnits = this._selectedPlayerUnits();
    if (selectedUnits.length > 0) {
      if (this.ctrlHeld) {
        this.hud?.setCursor?.('cursor-attack');
        return;
      }
      const action = this._classifyContextAction(selectedUnits, pick);
      this.hud?.setCursor?.(action?.cursor || 'cursor-move');
      return;
    }

    this.hud?.setCursor?.('');
  }

  // --------------------------------------------------------------------------
  // ENTITY PICKING (Air Screen-Space Priority -> Ground -> Husks -> Buildings -> Bridges -> Tiberium)
  // --------------------------------------------------------------------------
  pickEntityAt(sx, sy, worldPos, isTouch = this._touchPickActive) {
    const teamId = this.state.playerTeam;
    const mul = isTouch ? 1.45 : 1.0;
    const isVisible = (ent) => {
      if (ent.team === teamId) return true;
      if (this.sim?.isEntityVisibleToPlayer) return this.sim.isEntityVisibleToPlayer(ent);
      return true;
    };

    // 1. Air units first (screen-space priority since they fly above terrain!)
    let bestAir = null;
    let bestAirDist = 28 * mul;
    for (const u of this.state.units || []) {
      if (u.dead || !u.spec?.air || !isVisible(u)) continue;
      const sp = this.sceneRenderer?.worldToScreen?.(u.x, u.y || 8, u.z);
      if (!sp || !sp.visible) continue;
      const d = Math.hypot(sp.x - sx, sp.y - sy);
      if (d < bestAirDist) {
        bestAirDist = d;
        bestAir = u;
      }
    }
    if (bestAir) return { kind: 'unit', entity: bestAir };

    // 2. Ground units (screen-space <= 24px*mul OR world radius*mul)
    const groundScreenR = 24 * mul;
    let bestUnit = null;
    let bestUnitScore = Infinity;
    for (const u of this.state.units || []) {
      if (u.dead || u.spec?.air || !isVisible(u)) continue;
      const sp = this.sceneRenderer?.worldToScreen?.(u.x, (u.y || 0) + 0.7, u.z);
      let hit = false;
      let score = Infinity;
      if (sp && sp.visible) {
        const sd = Math.hypot(sp.x - sx, sp.y - sy);
        if (sd <= groundScreenR) {
          hit = true;
          score = sd;
        }
      }
      if (!hit && worldPos) {
        const wd = dist(u.x, u.z, worldPos.x, worldPos.z);
        if (wd <= ((u.radius || 1.2) + 0.85) * mul) {
          hit = true;
          score = groundScreenR + 1 + wd;
        }
      }
      if (hit && score < bestUnitScore) {
        bestUnitScore = score;
        bestUnit = u;
      }
    }
    if (bestUnit) return { kind: 'unit', entity: bestUnit };

    if (!worldPos) return null;

    // 3. Walker Husks
    for (const h of this.state.husks || []) {
      if (h.dead) continue;
      if (dist(h.x, h.z, worldPos.x, worldPos.z) <= ((h.radius || 2.0) + 1.1) * mul) {
        return { kind: 'husk', entity: h };
      }
    }

    // 4. Buildings
    let bestBldg = null;
    let bestBldgDist = Infinity;
    for (const b of this.state.buildings || []) {
      if (b.dead) continue;
      const d = dist(b.x, b.z, worldPos.x, worldPos.z);
      if (d <= ((b.radius || 3.2) + 0.85) * mul && d < bestBldgDist) {
        bestBldgDist = d;
        bestBldg = b;
      }
    }
    if (bestBldg) return { kind: 'building', entity: bestBldg };

    // 5. Urban Garrisons
    for (const g of this.state.garrisons || []) {
      if (g.dead) continue;
      if (dist(g.x, g.z, worldPos.x, worldPos.z) <= ((g.radius || 3.0) + 0.85) * mul) {
        return { kind: 'garrison', entity: g };
      }
    }

    // 6. Tiberium Spikes
    for (const sp of this.state.spikes || []) {
      if (dist(sp.x, sp.z, worldPos.x, worldPos.z) <= ((sp.radius || 2.3) + 0.9) * mul) {
        return { kind: 'spike', entity: sp };
      }
    }

    // 7. Destructible Bridges & Bridge Repair Huts
    for (const br of this.state.bridges || []) {
      if (br.hutA && dist(br.hutA.x, br.hutA.z, worldPos.x, worldPos.z) <= 2.6 * mul) {
        return { kind: 'bridge', entity: br };
      }
      if (br.hutB && dist(br.hutB.x, br.hutB.z, worldPos.x, worldPos.z) <= 2.6 * mul) {
        return { kind: 'bridge', entity: br };
      }
      const dx = worldPos.x - br.x;
      const dz = worldPos.z - br.z;
      const cos = Math.cos(-(br.yaw || 0));
      const sin = Math.sin(-(br.yaw || 0));
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      if (Math.abs(lx) <= ((br.width || 6) * 0.55 + 0.8) * mul && Math.abs(lz) <= ((br.length || 16) * 0.55 + 0.8) * mul) {
        return { kind: 'bridge', entity: br };
      }
    }

    // 8. Tiberium Fields
    for (const field of this.state.tiberiumFields || []) {
      if (dist(field.x, field.z, worldPos.x, worldPos.z) > 22 * mul) continue;
      for (const c of field.crystals || []) {
        if (c.amount <= 0) continue;
        if (dist(c.x, c.z, worldPos.x, worldPos.z) <= 3.6 * mul) {
          return { kind: 'tiberium', entity: field };
        }
      }
    }

    return null;
  }

  // --------------------------------------------------------------------------
  // MARQUEE & SELECTION HELPERS
  // --------------------------------------------------------------------------
  _updateMarqueeBox(x0, y0, x1, y1) {
    if (!this._marqueeEl) this._marqueeEl = document.getElementById('marquee-box');
    if (!this._marqueeEl) return;
    const left = Math.min(x0, x1);
    const top = Math.min(y0, y1);
    const width = Math.abs(x1 - x0);
    const height = Math.abs(y1 - y0);
    this._marqueeEl.style.display = 'block';
    this._marqueeEl.style.left = `${left}px`;
    this._marqueeEl.style.top = `${top}px`;
    this._marqueeEl.style.width = `${width}px`;
    this._marqueeEl.style.height = `${height}px`;
  }

  _hideMarquee() {
    if (this._marqueeEl) this._marqueeEl.style.display = 'none';
  }

  _selectedPlayerUnits() {
    const teamId = this.state.playerTeam;
    const out = [];
    for (const id of this.state.selection) {
      const u = this.state.units.find((x) => x.id === id && !x.dead && x.team === teamId);
      if (u) out.push(u);
    }
    return out;
  }

  _selectedPlayerUnitIds() {
    return this._selectedPlayerUnits().map((u) => u.id);
  }

  _selectedProducerBuilding() {
    const teamId = this.state.playerTeam;
    for (const id of this.state.selection) {
      const b = this.state.buildings.find((x) => x.id === id && !x.dead && x.team === teamId && x.spec?.produces);
      if (b) return b;
    }
    return null;
  }

  _isAliveFriendly(id) {
    const teamId = this.state.playerTeam;
    return (
      this.state.units.some((u) => u.id === id && !u.dead && u.team === teamId) ||
      this.state.buildings.some((b) => b.id === id && !b.dead && b.team === teamId)
    );
  }

  _focusOnIds(ids) {
    let sx = 0;
    let sz = 0;
    let n = 0;
    for (const id of ids) {
      const ent =
        this.state.units.find((u) => u.id === id && !u.dead) ||
        this.state.buildings.find((b) => b.id === id && !b.dead);
      if (ent) {
        sx += ent.x;
        sz += ent.z;
        n++;
      }
    }
    if (n > 0) {
      this.sceneRenderer?.focusOn?.(
        clamp(sx / n, -MAP_HALF, MAP_HALF),
        clamp(sz / n, -MAP_HALF, MAP_HALF),
        false
      );
    }
  }
}
