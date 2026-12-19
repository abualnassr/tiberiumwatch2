// ============================================================================
// TIBERIUM WATCH V2 — Full-Scale 180x180 Battlefield Map Generator & A* Pathing
// ============================================================================
import {
  MAP_SIZE,
  MAP_HALF,
  GRID_RES,
  CELL_SIZE,
  CELL_CLEAR,
  CELL_CLIFF,
  CELL_WATER,
  CELL_BUILDING,
  CELL_BRIDGE,
} from '../core/constants.js';
import { MAPS, BUILDINGS, getBuildingSpec } from '../core/factions.js';
import { clamp, lerp, smoothstep, dist, dist2, makeRng, randRange, fbm2 } from '../core/math.js';

const VERTS = GRID_RES + 1; // 181

// Smooth distance from point (x,z) to line segment (ax,az)-(bx,bz)
function distToSegment(x, z, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = x - ax;
  const wz = z - az;
  const len2 = vx * vx + vz * vz;
  const t = len2 > 1e-6 ? clamp((wx * vx + wz * vz) / len2, 0, 1) : 0;
  const px = ax + vx * t;
  const pz = az + vz * t;
  return Math.hypot(x - px, z - pz);
}

// Fast binary min-heap for A* open set
class MinHeap {
  constructor(capacity = 4096) {
    this.nodes = new Int32Array(capacity);
    this.scores = new Float32Array(capacity);
    this.size = 0;
  }

  clear() {
    this.size = 0;
  }

  push(node, score) {
    let i = this.size++;
    if (i >= this.nodes.length) {
      const nextCap = this.nodes.length * 2;
      const n2 = new Int32Array(nextCap);
      const s2 = new Float32Array(nextCap);
      n2.set(this.nodes);
      s2.set(this.scores);
      this.nodes = n2;
      this.scores = s2;
    }
    this.nodes[i] = node;
    this.scores[i] = score;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.scores[p] <= score) break;
      this.nodes[i] = this.nodes[p];
      this.scores[i] = this.scores[p];
      this.nodes[p] = node;
      this.scores[p] = score;
      i = p;
    }
  }

  pop() {
    const top = this.nodes[0];
    const lastIdx = --this.size;
    if (lastIdx > 0) {
      const node = this.nodes[lastIdx];
      const score = this.scores[lastIdx];
      let i = 0;
      const half = lastIdx >> 1;
      while (i < half) {
        let child = (i << 1) + 1;
        const right = child + 1;
        if (right < lastIdx && this.scores[right] < this.scores[child]) {
          child = right;
        }
        if (score <= this.scores[child]) break;
        this.nodes[i] = this.nodes[child];
        this.scores[i] = this.scores[child];
        i = child;
      }
      this.nodes[i] = node;
      this.scores[i] = score;
    }
    return top;
  }
}

export function generateMap(mapId = 'dustbowl', seed = 1337) {
  const spec = MAPS.find((m) => m.id === mapId) || MAPS[0];
  const rng = makeRng(seed ^ (spec.id.charCodeAt(0) * 7919 + spec.id.charCodeAt(1) * 104729));

  const heights = new Float32Array(VERTS * VERTS);
  const splat = new Uint8Array(VERTS * VERTS * 4); // R=baseTex, G=rock/cliff, B=asphalt, A=concrete
  const tibMask = new Float32Array(VERTS * VERTS);
  const grid = new Uint8Array(GRID_RES * GRID_RES);

  const isSmallTown = spec.id === 'smalltown';
  const isRedzone = spec.id === 'redzone';
  const waterLevel = isSmallTown ? -1.6 : isRedzone ? -2.2 : -1.9;
  const basePlateH = isSmallTown ? 2.6 : isRedzone ? 3.2 : 3.0;
  const midGroundH = isSmallTown ? 1.15 : isRedzone ? 1.35 : 1.25;
  const expPlateH = isSmallTown ? 2.2 : isRedzone ? 2.7 : 2.5;
  const deckH = midGroundH + 0.15;

  const s0 = spec.starts[0]; // SW
  const s1 = spec.starts[1]; // NE

  // Symmetric natural expansion plateaus (1 per side, flat & ramped)
  const exp0 = { x: -16, z: 56 };
  const exp1 = { x: 16, z: -56 };

  // Central river/canyon curve function:
  // Diagonal dividing SW (-64,+62) and NE (+64,-62) is x = z.
  // Signed perpendicular coordinate u = (x - z) / sqrt(2), along-channel v = (x + z) / sqrt(2).
  const INV_SQRT2 = Math.SQRT1_2;
  const channelCenterU = (v) => {
    if (isSmallTown) return Math.sin(v * 0.032) * 3.8;
    if (isRedzone) return Math.sin(v * 0.045) * 4.5;
    return Math.sin(v * 0.028) * 3.2;
  };
  const channelHalfWidth = isSmallTown ? 7.4 : isRedzone ? 6.8 : 6.6;

  // 3 Destructible Bridges crossing the NW-to-SE channel
  const bridgePositionsV = [0, -64, 64]; // Center, NW, SE along channel
  const bridgeYaw = Math.PI * 0.75; // Forward = (+0.707, -0.707) SW -> NE
  const bridgeFx = Math.sin(bridgeYaw);
  const bridgeFz = Math.cos(bridgeYaw);
  const bridgeRx = Math.cos(bridgeYaw);
  const bridgeRz = -Math.sin(bridgeYaw);
  const bridgeLength = isSmallTown ? 22 : 20;
  const bridgeWidth = isSmallTown ? 9 : 8.5;

  const initialBridges = bridgePositionsV.map((v, i) => {
    const u = channelCenterU(v);
    // Invert (u, v) -> (x, z): x = (v + u)/sqrt(2), z = (v - u)/sqrt(2)
    const bx = (v + u) * INV_SQRT2;
    const bz = (v - u) * INV_SQRT2;
    const endDist = bridgeLength * 0.5 + 3.4;
    const sideOffset = bridgeWidth * 0.5 + 2.4;
    return {
      id: i + 1,
      name: i === 0 ? 'Central Bridge' : i === 1 ? 'North-West Bridge' : 'South-East Bridge',
      x: bx,
      y: deckH,
      z: bz,
      length: bridgeLength,
      width: bridgeWidth,
      yaw: bridgeYaw,
      hp: 2200,
      maxHp: 2200,
      destroyed: false,
      cells: [],
      hutA: {
        x: bx - bridgeFx * endDist + bridgeRx * sideOffset,
        z: bz - bridgeFz * endDist + bridgeRz * sideOffset,
      },
      hutB: {
        x: bx + bridgeFx * endDist - bridgeRx * sideOffset,
        z: bz + bridgeFz * endDist - bridgeRz * sideOffset,
      },
    };
  });

  // Highway / road network segments (used to flatten ramps & paint asphalt splat)
  const bCenter = initialBridges[0];
  const bNW = initialBridges[1];
  const bSE = initialBridges[2];

  const roadSegments = [
    // Main central highway: SW base -> Center Bridge -> NE base
    [s0.x + 12, s0.z - 12, bCenter.x - bridgeFx * 12, bCenter.z - bridgeFz * 12, 4.4],
    [bCenter.x - bridgeFx * 12, bCenter.z - bridgeFz * 12, bCenter.x + bridgeFx * 12, bCenter.z + bridgeFz * 12, 4.2],
    [bCenter.x + bridgeFx * 12, bCenter.z + bridgeFz * 12, s1.x - 12, s1.z + 12, 4.4],

    // SW base -> SW expansion -> SE bridge -> NE flank
    [s0.x + 14, s0.z - 2, exp0.x - 6, exp0.z, 3.6],
    [exp0.x + 6, exp0.z - 4, bSE.x - bridgeFx * 12, bSE.z - bridgeFz * 12, 3.4],
    [bSE.x - bridgeFx * 12, bSE.z - bridgeFz * 12, bSE.x + bridgeFx * 12, bSE.z + bridgeFz * 12, 3.8],
    [bSE.x + bridgeFx * 12, bSE.z + bridgeFz * 12, s1.x + 2, s1.z + 16, 3.4],

    // NE base -> NE expansion -> NW bridge -> SW flank
    [s1.x - 14, s1.z + 2, exp1.x + 6, exp1.z, 3.6],
    [exp1.x - 6, exp1.z + 4, bNW.x + bridgeFx * 12, bNW.z + bridgeFz * 12, 3.4],
    [bNW.x + bridgeFx * 12, bNW.z + bridgeFz * 12, bNW.x - bridgeFx * 12, bNW.z - bridgeFz * 12, 3.8],
    [bNW.x - bridgeFx * 12, bNW.z - bridgeFz * 12, s0.x - 2, s0.z - 16, 3.4],
  ];

  // Extra cross-avenues for Small Town USA
  if (isSmallTown) {
    roadSegments.push(
      [-26, 26, -42, -16, 3.2],
      [26, -26, 42, 16, 3.2],
      [-26, 26, 12, 46, 3.0],
      [26, -26, -12, -46, 3.0]
    );
  }

  // Tiberium field centers (6 rich fields: 2 main green, 2 expansion green, 2 contested blue)
  const fieldDefs = [
    { x: -56, z: 28, blue: false, radius: 10.5 }, // Team 0 main green
    { x: 56, z: -28, blue: false, radius: 10.5 }, // Team 1 main green
    { x: -12, z: 68, blue: false, radius: 10.0 }, // Team 0 natural expansion green
    { x: 12, z: -68, blue: false, radius: 10.0 }, // Team 1 natural expansion green
    { x: -30, z: -4, blue: true, radius: 10.5 },  // Contested NW-Center Blue
    { x: 30, z: 4, blue: true, radius: 10.5 },    // Contested SE-Center Blue
  ];

  // Scenic corner ridges & sculpted sandstone mesas framing the battlefield & central bridge
  const ridgeCenters = [
    { x: -84, z: -76, r: 18, h: 6.2 },
    { x: 84, z: 76, r: 18, h: 6.2 },
    { x: -84, z: 18, r: 13, h: 4.8 },
    { x: 84, z: -18, r: 13, h: 4.8 },
    { x: -18, z: -84, r: 14, h: 5.0 },
    { x: 18, z: 84, r: 14, h: 5.0 },
    // Sculpted sandstone mounds overlooking the central turquoise river & bridge!
    { x: -16, z: -15, r: 9.2, h: 3.8 },
    { x: 16, z: 15, r: 9.2, h: 3.8 },
  ];

  // Helper to check if point is within a bridge deck projection
  function bridgeLocalCoords(b, x, z) {
    const dx = x - b.x;
    const dz = z - b.z;
    const along = dx * bridgeFx + dz * bridgeFz;
    const across = dx * bridgeRx + dz * bridgeRz;
    return { along, across };
  }

  // 1) Synthesize terrain heights & splat weights across 181x181 vertices
  const isDesert = !isSmallTown && !isRedzone;
  for (let gz = 0; gz < VERTS; gz++) {
    const wz = -MAP_HALF + gz * CELL_SIZE;
    for (let gx = 0; gx < VERTS; gx++) {
      const wx = -MAP_HALF + gx * CELL_SIZE;
      const idx = gz * VERTS + gx;

      // Rolling natural noise
      const n1 = fbm2(wx * 0.022, wz * 0.022, seed + 17, 4);
      const n2 = fbm2(wx * 0.065, wz * 0.065, seed + 91, 3);
      const roughAmp = isRedzone ? 2.1 : isSmallTown ? 0.9 : 1.35;
      let h = midGroundH + (n1 - 0.5) * roughAmp + (n2 - 0.5) * 0.38;

      // Corner tactical ridges / mesas
      for (let r = 0; r < ridgeCenters.length; r++) {
        const rc = ridgeCenters[r];
        const d = Math.hypot(wx - rc.x, wz - rc.z);
        if (d < rc.r * 1.4) {
          const t = 1 - smoothstep(rc.r * 0.42, rc.r * 1.32, d);
          h += t * rc.h * (0.85 + 0.3 * n2);
        }
      }

      // Redzone central crater rim accent
      if (isRedzone) {
        const dc = Math.hypot(wx, wz);
        const rim = Math.exp(-Math.pow((dc - 34) / 9, 2)) * 1.1;
        h += rim;
      }

      // Flatten SW & NE Main Base Plateaus
      const dBase0 = Math.hypot(wx - s0.x, wz - s0.z);
      const dBase1 = Math.hypot(wx - s1.x, wz - s1.z);
      const wBase0 = 1 - smoothstep(23, 33, dBase0);
      const wBase1 = 1 - smoothstep(23, 33, dBase1);
      const wBase = Math.max(wBase0, wBase1);
      h = lerp(h, basePlateH, wBase);

      // Flatten Natural Expansion Plateaus
      const dExp0 = Math.hypot(wx - exp0.x, wz - exp0.z);
      const dExp1 = Math.hypot(wx - exp1.x, wz - exp1.z);
      const wExp0 = 1 - smoothstep(13, 22, dExp0);
      const wExp1 = 1 - smoothstep(13, 22, dExp1);
      const wExp = Math.max(wExp0, wExp1);
      h = lerp(h, expPlateH, wExp);

      // Flatten Tiberium Field basins slightly so crystals & harvesters sit clean
      let tibInfluence = 0;
      for (let f = 0; f < fieldDefs.length; f++) {
        const fd = fieldDefs[f];
        const df = Math.hypot(wx - fd.x, wz - fd.z);
        if (df < fd.radius + 7) {
          const wt = 1 - smoothstep(fd.radius * 0.6, fd.radius + 6, df);
          const targetH = f < 2 ? lerp(midGroundH, basePlateH, 0.35) : f < 4 ? expPlateH - 0.15 : midGroundH - 0.1;
          h = lerp(h, targetH, wt * 0.85);
          tibInfluence = Math.max(tibInfluence, 1 - smoothstep(fd.radius * 0.25, fd.radius + 3.0, df));
        }
      }
      tibMask[idx] = tibInfluence;

      // Smooth ramps & road flattening (BEFORE river carving so bridges cross cleanly over water!)
      let roadWeight = 0;
      for (let s = 0; s < roadSegments.length; s++) {
        const seg = roadSegments[s];
        const dr = distToSegment(wx, wz, seg[0], seg[1], seg[2], seg[3]);
        const rw = seg[4];
        if (dr < rw + 5.5) {
          const rampT = 1 - smoothstep(rw, rw + 5.5, dr);
          // Blend road height smoothly between plateau and midground
          const desiredRoadH = lerp(midGroundH, basePlateH, clamp(wBase * 1.15, 0, 1));
          const expBlend = lerp(desiredRoadH, expPlateH, wExp);
          h = lerp(h, expBlend, rampT * 0.82);
          roadWeight = Math.max(roadWeight, 1 - smoothstep(rw * 0.58, rw * 1.15, dr));
        }
      }

      // Carve the central river / canyon / fissure channel along NW-SE diagonal
      const u = (wx - wz) * INV_SQRT2;
      const v = (wx + wz) * INV_SQRT2;
      const cU = channelCenterU(v);
      const distToChannel = Math.abs(u - cU);
      // Slight width variation along channel
      const localHalfW = channelHalfWidth + Math.sin(v * 0.07) * 0.95;
      if (distToChannel < localHalfW + 6.5) {
        const bankT = 1 - smoothstep(localHalfW - 1.5, localHalfW + 6.0, distToChannel);
        const bedH = waterLevel - 2.35 - (1 - smoothstep(0, localHalfW * 0.72, distToChannel)) * 0.85;
        h = lerp(h, bedH, bankT);
        // Clear asphalt inside water channel (bridge mesh renders its own deck!)
        if (distToChannel < localHalfW + 0.6) {
          roadWeight *= smoothstep(localHalfW - 1.0, localHalfW + 1.5, distToChannel);
        }
      }

      // Smooth bridge approach embankments at both ends of each bridge
      for (let b = 0; b < initialBridges.length; b++) {
        const br = initialBridges[b];
        const { along, across } = bridgeLocalCoords(br, wx, wz);
        const absAlong = Math.abs(along);
        const absAcross = Math.abs(across);
        if (absAlong >= br.length * 0.44 && absAlong <= br.length * 0.5 + 9 && absAcross <= br.width * 0.5 + 5) {
          const endT = 1 - smoothstep(br.length * 0.5 + 1.0, br.length * 0.5 + 8.5, absAlong);
          const sideT = 1 - smoothstep(br.width * 0.5 + 0.8, br.width * 0.5 + 4.8, absAcross);
          const inWaterCut = smoothstep(br.length * 0.43, br.length * 0.51, absAlong);
          h = lerp(h, deckH, endT * sideT * inWaterCut);
          roadWeight = Math.max(roadWeight, endT * (1 - smoothstep(br.width * 0.35, br.width * 0.55, absAcross)) * inWaterCut);
        }
      }

      heights[idx] = h;

      // Compute splat channels: R=baseTex, G=rock/cliff, B=asphalt road, A=concrete pad
      // On Desert (Dustbowl), bases sit directly on natural wind-rippled golden sand (no giant grey checkerboard circle!)
      let concreteW = 0;
      if (!isDesert) {
        const dC0 = Math.hypot(wx - s0.x, wz - s0.z);
        const dC1 = Math.hypot(wx - s1.x, wz - s1.z);
        concreteW = Math.max(
          1 - smoothstep(12, 20, dC0),
          1 - smoothstep(12, 20, dC1),
          (1 - smoothstep(6, 11, dExp0)) * 0.65,
          (1 - smoothstep(6, 11, dExp1)) * 0.65
        );
      }

      // Rock on sculpted mesas/ridges (and non-desert riverbanks; desert keeps golden sandy beaches!)
      let rockW = clamp((h - (basePlateH + (isDesert ? 0.55 : 0.35))) * 0.42, 0, 1);
      if (!isDesert && distToChannel < localHalfW + 4.2 && distToChannel > localHalfW - 2.0) {
        rockW = Math.max(rockW, 0.72);
      }
      if (isRedzone) {
        rockW = Math.max(rockW, 0.35 + (n1 - 0.4) * 0.4);
      }

      // On Desert, 3D razor-sharp highway ribbon renders the asphalt; splatmap stays soft shoulder dirt!
      const asphaltW = isDesert ? clamp(roadWeight * 0.25, 0, 0.35) : clamp(roadWeight, 0, 1);
      concreteW = clamp(concreteW * (1 - asphaltW * 0.8), 0, 1);
      rockW = clamp(rockW * (1 - roadWeight * 0.92) * (1 - concreteW * 0.7), 0, 1);
      let baseW = Math.max(0.05, 1 - rockW - asphaltW - concreteW);

      const sum = baseW + rockW + asphaltW + concreteW;
      const si = idx * 4;
      splat[si] = Math.round((baseW / sum) * 255);
      splat[si + 1] = Math.round((rockW / sum) * 255);
      splat[si + 2] = Math.round((asphaltW / sum) * 255);
      splat[si + 3] = Math.round((concreteW / sum) * 255);
    }
  }

  // Slope-based cliff rock enhancement in splat
  for (let gz = 1; gz < VERTS - 1; gz++) {
    for (let gx = 1; gx < VERTS - 1; gx++) {
      const idx = gz * VERTS + gx;
      const dhx = Math.abs(heights[idx + 1] - heights[idx - 1]) * 0.5;
      const dhz = Math.abs(heights[idx + VERTS] - heights[idx - VERTS]) * 0.5;
      const slope = Math.hypot(dhx, dhz);
      if (slope > 0.32) {
        const si = idx * 4;
        const boost = clamp((slope - 0.32) * 1.9, 0, 1);
        const curG = splat[si + 1] / 255;
        const newG = Math.max(curG, boost);
        const rem = Math.max(0, 1 - newG);
        const curOther = Math.max(1e-4, (splat[si] + splat[si + 2] + splat[si + 3]) / 255);
        const scale = rem / curOther;
        splat[si] = Math.round((splat[si] / 255) * scale * 255);
        splat[si + 1] = Math.round(newG * 255);
        splat[si + 2] = Math.round((splat[si + 2] / 255) * scale * 255);
        splat[si + 3] = Math.round((splat[si + 3] / 255) * scale * 255);
      }
    }
  }

  // Raw terrain bilinear height lookup (without bridge deck override)
  function rawHeightAt(x, z) {
    const fx = clamp((x + MAP_HALF) / CELL_SIZE, 0, GRID_RES - 0.0001);
    const fz = clamp((z + MAP_HALF) / CELL_SIZE, 0, GRID_RES - 0.0001);
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const tx = fx - x0;
    const tz = fz - z0;
    const i00 = z0 * VERTS + x0;
    const h00 = heights[i00];
    const h10 = heights[i00 + 1];
    const h01 = heights[i00 + VERTS];
    const h11 = heights[i00 + VERTS + 1];
    return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
  }

  // Live bridge reference array (Simulation syncs bridge.destroyed onto map.activeBridges)
  const activeBridges = initialBridges;

  // Height lookup including intact bridge decks so units drive ON TOP of bridges!
  function heightAt(x, z) {
    let h = rawHeightAt(x, z);
    for (let i = 0; i < activeBridges.length; i++) {
      const b = activeBridges[i];
      if (b.destroyed) continue;
      const { along, across } = bridgeLocalCoords(b, x, z);
      if (Math.abs(along) <= b.length * 0.5 + 1.2 && Math.abs(across) <= b.width * 0.5 + 0.6) {
        if (b.y > h) h = b.y;
      }
    }
    return h;
  }

  function normalAt(x, z) {
    const eps = 0.8;
    const hl = heightAt(x - eps, z);
    const hr = heightAt(x + eps, z);
    const hd = heightAt(x, z - eps);
    const hu = heightAt(x, z + eps);
    const nx = hl - hr;
    const ny = 2 * eps;
    const nz = hd - hu;
    const len = Math.hypot(nx, ny, nz) || 1;
    return { x: nx / len, y: ny / len, z: nz / len };
  }

  function worldToCell(x, z) {
    return {
      gx: clamp(Math.floor((x + MAP_HALF) / CELL_SIZE), 0, GRID_RES - 1),
      gz: clamp(Math.floor((z + MAP_HALF) / CELL_SIZE), 0, GRID_RES - 1),
    };
  }

  function cellToWorld(gx, gz) {
    return {
      x: -MAP_HALF + (gx + 0.5) * CELL_SIZE,
      z: -MAP_HALF + (gz + 0.5) * CELL_SIZE,
    };
  }

  // 2) Build navigation grid (180x180)
  for (let gz = 0; gz < GRID_RES; gz++) {
    for (let gx = 0; gx < GRID_RES; gx++) {
      const wx = -MAP_HALF + (gx + 0.5) * CELL_SIZE;
      const wz = -MAP_HALF + (gz + 0.5) * CELL_SIZE;
      const idx = gz * GRID_RES + gx;
      const h = rawHeightAt(wx, wz);

      let cell = CELL_CLEAR;
      if (h < waterLevel + 0.25) {
        cell |= CELL_WATER;
      } else {
        // Check local slope across cell
        const hx1 = rawHeightAt(wx + 0.6, wz);
        const hx0 = rawHeightAt(wx - 0.6, wz);
        const hz1 = rawHeightAt(wx, wz + 0.6);
        const hz0 = rawHeightAt(wx, wz - 0.6);
        const slope = Math.hypot((hx1 - hx0) / 1.2, (hz1 - hz0) / 1.2);
        if (slope > 0.72) {
          cell |= CELL_CLIFF;
        }
      }
      // Map border margin (2 cells impassable)
      if (gx <= 1 || gz <= 1 || gx >= GRID_RES - 2 || gz >= GRID_RES - 2) {
        cell |= CELL_CLIFF;
      }
      grid[idx] = cell;
    }
  }

  // Stamp destructible bridges into grid as CELL_BRIDGE (walkable while intact!)
  for (let i = 0; i < initialBridges.length; i++) {
    const br = initialBridges[i];
    const minX = Math.floor(br.x - br.length * 0.75);
    const maxX = Math.ceil(br.x + br.length * 0.75);
    const minZ = Math.floor(br.z - br.length * 0.75);
    const maxZ = Math.ceil(br.z + br.length * 0.75);
    for (let wz = minZ; wz <= maxZ; wz++) {
      for (let wx = minX; wx <= maxX; wx++) {
        const { gx, gz } = worldToCell(wx, wz);
        const c = cellToWorld(gx, gz);
        const { along, across } = bridgeLocalCoords(br, c.x, c.z);
        if (Math.abs(along) <= br.length * 0.5 + 1.2 && Math.abs(across) <= br.width * 0.5 - 0.1) {
          const idx = gz * GRID_RES + gx;
          grid[idx] = CELL_BRIDGE;
          br.cells.push([gx, gz]);
        }
      }
    }
    // Also ensure approach ramps right outside bridge ends are clear of cliff flags
    for (let wz = minZ - 4; wz <= maxZ + 4; wz++) {
      for (let wx = minX - 4; wx <= maxX + 4; wx++) {
        const { gx, gz } = worldToCell(wx, wz);
        const c = cellToWorld(gx, gz);
        const { along, across } = bridgeLocalCoords(br, c.x, c.z);
        if (
          Math.abs(along) > br.length * 0.5 + 1.2 &&
          Math.abs(along) <= br.length * 0.5 + 5.5 &&
          Math.abs(across) <= br.width * 0.5 + 1.5
        ) {
          const idx = gz * GRID_RES + gx;
          if (!(grid[idx] & CELL_WATER)) {
            grid[idx] &= ~CELL_CLIFF;
          }
        }
      }
    }
  }

  function setBridgeDestroyed(bridge, destroyed) {
    bridge.destroyed = !!destroyed;
    for (let i = 0; i < bridge.cells.length; i++) {
      const [gx, gz] = bridge.cells[i];
      const idx = gz * GRID_RES + gx;
      grid[idx] = destroyed ? (CELL_WATER | CELL_BRIDGE) : CELL_BRIDGE;
    }
  }

  const BLOCKED_MASK = CELL_CLIFF | CELL_WATER | CELL_BUILDING;

  function isWalkable(gx, gz) {
    if (gx < 0 || gz < 0 || gx >= GRID_RES || gz >= GRID_RES) return false;
    return (grid[gz * GRID_RES + gx] & BLOCKED_MASK) === 0;
  }

  function isWalkableWorld(x, z) {
    const gx = Math.floor((x + MAP_HALF) / CELL_SIZE);
    const gz = Math.floor((z + MAP_HALF) / CELL_SIZE);
    if (gx < 0 || gz < 0 || gx >= GRID_RES || gz >= GRID_RES) return false;
    return (grid[gz * GRID_RES + gx] & BLOCKED_MASK) === 0;
  }

  function markFootprint(x, z, radius, blocked) {
    const rCells = Math.ceil(radius / CELL_SIZE) + 1;
    const center = worldToCell(x, z);
    const r2 = (radius + 0.15) * (radius + 0.15);
    for (let dz = -rCells; dz <= rCells; dz++) {
      const gz = center.gz + dz;
      if (gz < 0 || gz >= GRID_RES) continue;
      for (let dx = -rCells; dx <= rCells; dx++) {
        const gx = center.gx + dx;
        if (gx < 0 || gx >= GRID_RES) continue;
        const c = cellToWorld(gx, gz);
        if (dist2(c.x, c.z, x, z) <= r2) {
          const idx = gz * GRID_RES + gx;
          if (blocked) grid[idx] |= CELL_BUILDING;
          else grid[idx] &= ~CELL_BUILDING;
        }
      }
    }
  }

  // 3) Generate Tiberium Fields (crystals + glowing fissures)
  const initialTiberiumFields = fieldDefs.map((fd, idx) => {
    const fy = rawHeightAt(fd.x, fd.z);
    const crystals = [];
    const count = fd.blue ? (isRedzone ? 22 : 18) : 20;
    const baseAmt = fd.blue ? (isRedzone ? 1100 : 900) : 780;
    for (let c = 0; c < count; c++) {
      const ring = c < 6 ? 1 : c < 13 ? 2 : 3;
      const baseAngle = (c / count) * Math.PI * 2 + ring * 0.7;
      const angle = baseAngle + randRange(rng, -0.28, 0.28);
      const r = ring === 1
        ? randRange(rng, 2.2, 4.2)
        : ring === 2
          ? randRange(rng, 4.4, 7.2)
          : randRange(rng, 7.0, fd.radius - 0.6);
      const cx = fd.x + Math.cos(angle) * r;
      const cz = fd.z + Math.sin(angle) * r;
      const { gx, gz } = worldToCell(cx, cz);
      if (!isWalkable(gx, gz)) continue;
      const amt = Math.round(baseAmt * randRange(rng, 0.85, 1.2));
      crystals.push({
        x: cx,
        y: rawHeightAt(cx, cz),
        z: cz,
        amount: amt,
        maxAmount: amt,
        scale: randRange(rng, 0.82, 1.32),
        rot: randRange(rng, 0, Math.PI * 2),
      });
    }
    return {
      id: idx + 1,
      x: fd.x,
      z: fd.z,
      blue: fd.blue,
      fissure: { x: fd.x, y: fy, z: fd.z },
      crystals,
    };
  });

  // 4) Generate Garrisonable Urban Structures (8-12 symmetric tactical buildings)
  const garrisonTemplates = [
    // Guarding central bridgeheads
    { x: -17, z: 4, style: 'office', r: 3.4, hp: 2500 },
    { x: 17, z: -4, style: 'office', r: 3.4, hp: 2500 },
    { x: -6, z: 19, style: 'bunker', r: 3.1, hp: 2900 },
    { x: 6, z: -19, style: 'bunker', r: 3.1, hp: 2900 },
    // Guarding NW & SE bridges
    { x: -56, z: -32, style: 'bunker', r: 3.1, hp: 2800 },
    { x: 56, z: 32, style: 'bunker', r: 3.1, hp: 2800 },
    { x: -34, z: -56, style: 'warehouse', r: 3.5, hp: 2400 },
    { x: 34, z: 56, style: 'warehouse', r: 3.5, hp: 2400 },
    // Mid-lane urban blocks
    { x: -34, z: 34, style: 'apartment', r: 3.4, hp: 2400 },
    { x: 34, z: -34, style: 'apartment', r: 3.4, hp: 2400 },
  ];
  if (isSmallTown) {
    garrisonTemplates.push(
      { x: -24, z: 24, style: 'office', r: 3.3, hp: 2500 },
      { x: 24, z: -24, style: 'office', r: 3.3, hp: 2500 }
    );
  }

  const initialGarrisons = garrisonTemplates.map((g, i) => {
    const gy = rawHeightAt(g.x, g.z);
    markFootprint(g.x, g.z, g.r * 0.9, true);
    return {
      id: i + 1,
      x: g.x,
      y: gy,
      z: g.z,
      radius: g.r,
      hp: g.hp,
      maxHp: g.hp,
      owner: -1,
      squads: [],
      cd: 0,
      urbanStyle: g.style,
      dead: false,
    };
  });

  // 5) Generate 4 Capturable Neutral Tiberium Spikes (symmetric)
  const spikeCoords = [
    { x: -72, z: -12 },
    { x: 72, z: 12 },
    { x: 22, z: 72 },
    { x: -22, z: -72 },
  ];
  const initialSpikes = spikeCoords.map((sc, i) => {
    const sy = rawHeightAt(sc.x, sc.z);
    markFootprint(sc.x, sc.z, 2.2, true);
    return {
      id: i + 1,
      x: sc.x,
      y: sy,
      z: sc.z,
      radius: 2.8,
      owner: -1,
      payTimer: 0,
    };
  });

  // 6) Generate Battlefield Dressing Prop Anchors (clear of bases/roads/bridges/Tiberium)
  const propAnchors = [];
  function isClearForProp(x, z, allowNearRoad = false) {
    if (Math.abs(x) > MAP_HALF - 5 || Math.abs(z) > MAP_HALF - 5) return false;
    const h = rawHeightAt(x, z);
    if (h < waterLevel + 0.6) return false;
    // Clear of bases & expansions
    if (dist(x, z, s0.x, s0.z) < 28 || dist(x, z, s1.x, s1.z) < 28) return false;
    if (dist(x, z, exp0.x, exp0.z) < 15 || dist(x, z, exp1.x, exp1.z) < 15) return false;
    // Clear of Tiberium fields
    for (let i = 0; i < fieldDefs.length; i++) {
      if (dist(x, z, fieldDefs[i].x, fieldDefs[i].z) < fieldDefs[i].radius + 4) return false;
    }
    // Clear of bridges & huts
    for (let i = 0; i < initialBridges.length; i++) {
      const b = initialBridges[i];
      if (dist(x, z, b.x, b.z) < b.length * 0.72) return false;
      if (dist(x, z, b.hutA.x, b.hutA.z) < 5 || dist(x, z, b.hutB.x, b.hutB.z) < 5) return false;
    }
    // Clear of garrisons & spikes
    for (let i = 0; i < initialGarrisons.length; i++) {
      if (dist(x, z, initialGarrisons[i].x, initialGarrisons[i].z) < initialGarrisons[i].radius + 4.5) return false;
    }
    for (let i = 0; i < initialSpikes.length; i++) {
      if (dist(x, z, initialSpikes[i].x, initialSpikes[i].z) < 6.5) return false;
    }
    // Check road clearance
    let minRoad = 999;
    for (let s = 0; s < roadSegments.length; s++) {
      const seg = roadSegments[s];
      minRoad = Math.min(minRoad, distToSegment(x, z, seg[0], seg[1], seg[2], seg[3]) - seg[4]);
    }
    if (!allowNearRoad && minRoad < 2.8) return false;
    if (allowNearRoad && (minRoad < 1.2 || minRoad > 4.2)) return false;
    return true;
  }

  // Streetlamps, wooden fences & concrete barriers flanking roads
  for (let s = 0; s < roadSegments.length; s++) {
    const [ax, az, bx, bz, rw] = roadSegments[s];
    const segLen = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.floor(segLen / (isDesert ? 13 : 18)));
    const dx = (bx - ax) / segLen;
    const dz = (bz - az) / segLen;
    const nx = -dz;
    const nz = dx;
    const roadYaw = Math.atan2(dx, dz);
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const sideSign = k % 2 === 0 ? 1 : -1;
      const side = sideSign * (rw + (isDesert ? 2.5 : 2.1));
      const px = lerp(ax, bx, t) + nx * side;
      const pz = lerp(az, bz, t) + nz * side;
      if (!isClearForProp(px, pz, true)) continue;
      if (isDesert) {
        const pick = k % 5;
        const kind = pick === 0 ? 'oiltank' : pick === 2 ? 'crates' : pick === 4 ? 'tree' : 'fence';
        propAnchors.push({
          kind,
          x: px,
          y: rawHeightAt(px, pz),
          z: pz,
          yaw: kind === 'fence' ? roadYaw : roadYaw + (sideSign > 0 ? 0 : Math.PI),
          scale: kind === 'fence' ? 1.0 : randRange(rng, 0.92, 1.22),
        });
      } else {
        propAnchors.push({
          kind: k % 3 === 0 ? 'barrier' : 'lamp',
          x: px,
          y: rawHeightAt(px, pz),
          z: pz,
          yaw: roadYaw + (side > 0 ? 0 : Math.PI),
          scale: randRange(rng, 0.9, 1.15),
        });
      }
    }
  }

  // Oasis Palm Groves lining the golden sandy riverbanks on Desert (casting crisp frond shadows onto turquoise water!)
  if (isDesert) {
    for (let v = -96; v <= 96; v += 14) {
      const cU = channelCenterU(v);
      for (const bankSide of [-1, 1]) {
        const bankU = cU + bankSide * (channelHalfWidth + 3.4 + randRange(rng, 0, 2.8));
        const bx = (v + bankU) * INV_SQRT2;
        const bz = (v - bankU) * INV_SQRT2;
        if (Math.abs(bx) > MAP_HALF - 7 || Math.abs(bz) > MAP_HALF - 7) continue;
        // Skip directly on bridges or road lanes
        let blocked = false;
        for (let i = 0; i < initialBridges.length; i++) {
          if (dist(bx, bz, initialBridges[i].x, initialBridges[i].z) < initialBridges[i].length * 0.56) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        for (let s = 0; s < roadSegments.length; s++) {
          const seg = roadSegments[s];
          if (distToSegment(bx, bz, seg[0], seg[1], seg[2], seg[3]) < seg[4] + 2.4) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        const bh = rawHeightAt(bx, bz);
        if (bh < waterLevel + 0.35) continue;
        // Cluster of 1-2 oasis palms
        const clusterCnt = rng() < 0.65 ? 2 : 1;
        for (let c = 0; c < clusterCnt; c++) {
          const px = bx + (c === 0 ? 0 : randRange(rng, -2.6, 2.6));
          const pz = bz + (c === 0 ? 0 : randRange(rng, -2.6, 2.6));
          const py = rawHeightAt(px, pz);
          if (py < waterLevel + 0.3) continue;
          propAnchors.push({
            kind: 'tree',
            x: px,
            y: py,
            z: pz,
            yaw: randRange(rng, 0, Math.PI * 2),
            scale: randRange(rng, 0.92, 1.38),
          });
        }
      }
    }

    // Perimeter outpost dressing near both bases & bridge approaches (oil tanks, military tents, crates, palms)
    const desertOutpostSpots = [
      { kind: 'oiltank', x: -16, z: 22, yaw: 0.4, scale: 1.08 },
      { kind: 'oiltank', x: 16, z: -22, yaw: 3.5, scale: 1.08 },
      { kind: 'tent', x: -38, z: 48, yaw: -0.78, scale: 1.05 },
      { kind: 'tent', x: 38, z: -48, yaw: 2.35, scale: 1.05 },
      { kind: 'crates', x: -24, z: 28, yaw: 0.6, scale: 1.05 },
      { kind: 'crates', x: 24, z: -28, yaw: -2.4, scale: 1.05 },
      { kind: 'tree', x: -46, z: 72, yaw: 1.2, scale: 1.22 },
      { kind: 'tree', x: -76, z: 48, yaw: 2.8, scale: 1.15 },
      { kind: 'tree', x: 46, z: -72, yaw: 0.4, scale: 1.22 },
      { kind: 'tree', x: 76, z: -48, yaw: 4.1, scale: 1.15 },
    ];
    for (const spot of desertOutpostSpots) {
      propAnchors.push({
        kind: spot.kind,
        x: spot.x,
        y: rawHeightAt(spot.x, spot.z),
        z: spot.z,
        yaw: spot.yaw,
        scale: spot.scale,
      });
    }
  }

  // Scattered organic / tactical dressing (palms, rocks, fences, oil tanks, tents, crates, ruins)
  const targetScatter = isSmallTown ? 130 : isRedzone ? 120 : 148;
  for (let attempt = 0; attempt < 950 && propAnchors.length < targetScatter + 50; attempt++) {
    const px = randRange(rng, -MAP_HALF + 6, MAP_HALF - 6);
    const pz = randRange(rng, -MAP_HALF + 6, MAP_HALF - 6);
    if (!isClearForProp(px, pz, false)) continue;
    // Keep spacing from existing props
    let tooClose = false;
    for (let j = propAnchors.length - 1; j >= Math.max(0, propAnchors.length - 44); j--) {
      if (dist2(px, pz, propAnchors[j].x, propAnchors[j].z) < 20) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    const r = rng();
    let kind;
    if (isSmallTown) {
      kind = r < 0.58 ? 'tree' : r < 0.80 ? 'rock' : r < 0.92 ? 'barrier' : 'ruin';
    } else if (isRedzone) {
      kind = r < 0.52 ? 'rock' : r < 0.82 ? 'ruin' : 'tree';
    } else {
      kind = r < 0.44 ? 'tree' : r < 0.68 ? 'rock' : r < 0.78 ? 'oiltank' : r < 0.87 ? 'crates' : r < 0.94 ? 'tent' : 'ruin';
    }
    propAnchors.push({
      kind,
      x: px,
      y: rawHeightAt(px, pz),
      z: pz,
      yaw: randRange(rng, 0, Math.PI * 2),
      scale: randRange(rng, 0.84, 1.38),
    });
  }

  // 7) Fast Reusable Binary-Heap A* Pathfinding + Line-of-Sight Path Thinning
  const CELL_COUNT = GRID_RES * GRID_RES;
  const gScore = new Float32Array(CELL_COUNT);
  const cameFrom = new Int32Array(CELL_COUNT);
  const visitedStamp = new Int32Array(CELL_COUNT);
  const closedStamp = new Int32Array(CELL_COUNT);
  const openHeap = new MinHeap(2048);
  let searchStamp = 0;

  const DIR_X = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);
  const DIR_Z = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);
  const DIR_COST = new Float32Array([1.0, 1.0, 1.0, 1.0, 1.4142, 1.4142, 1.4142, 1.4142]);

  function findNearestWalkableCell(gx, gz, maxR = 14) {
    if (isWalkable(gx, gz)) return { gx, gz };
    for (let r = 1; r <= maxR; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const nx = gx + dx;
          const nz = gz + dz;
          if (isWalkable(nx, nz)) return { gx: nx, gz: nz };
        }
      }
    }
    return null;
  }

  // Fast integer Bresenham / supercover grid LOS check (no diagonal corner cutting)
  function hasGridLOS(gx0, gz0, gx1, gz1) {
    let x = gx0 | 0;
    let z = gz0 | 0;
    const tx = gx1 | 0;
    const tz = gz1 | 0;
    if (!isWalkable(x, z)) return false;
    if (x === tx && z === tz) return true;

    const dx = Math.abs(tx - x);
    const dz = Math.abs(tz - z);
    const sx = x < tx ? 1 : -1;
    const sz = z < tz ? 1 : -1;
    let err = dx - dz;

    while (x !== tx || z !== tz) {
      const e2 = err << 1;
      let movedX = false;
      let movedZ = false;
      if (e2 > -dz) {
        err -= dz;
        x += sx;
        movedX = true;
      }
      if (e2 < dx) {
        err += dx;
        z += sz;
        movedZ = true;
      }
      // Prevent diagonal corner cutting on supercover step
      if (movedX && movedZ) {
        if (!isWalkable(x - sx, z) || !isWalkable(x, z - sz)) return false;
      }
      if (!isWalkable(x, z)) return false;
    }
    return true;
  }

  // World-space straight-line walkability check (O(distance), ~0.01ms)
  function hasLineOfSight(x0, z0, x1, z1) {
    if (
      !Number.isFinite(x0) || !Number.isFinite(z0) ||
      !Number.isFinite(x1) || !Number.isFinite(z1)
    ) {
      return false;
    }
    if (
      Math.abs(x0) > MAP_HALF || Math.abs(z0) > MAP_HALF ||
      Math.abs(x1) > MAP_HALF || Math.abs(z1) > MAP_HALF
    ) {
      return false;
    }
    const gx0 = clamp(Math.floor((x0 + MAP_HALF) / CELL_SIZE), 0, GRID_RES - 1);
    const gz0 = clamp(Math.floor((z0 + MAP_HALF) / CELL_SIZE), 0, GRID_RES - 1);
    const gx1 = clamp(Math.floor((x1 + MAP_HALF) / CELL_SIZE), 0, GRID_RES - 1);
    const gz1 = clamp(Math.floor((z1 + MAP_HALF) / CELL_SIZE), 0, GRID_RES - 1);
    return hasGridLOS(gx0, gz0, gx1, gz1);
  }

  function findPath(x0, z0, x1, z1, maxNodes = 1800) {
    if (
      !Number.isFinite(x0) || !Number.isFinite(z0) ||
      !Number.isFinite(x1) || !Number.isFinite(z1)
    ) {
      return [];
    }

    // Immediate straight-line LOS shortcut: skip A* heap completely when clear!
    if (hasLineOfSight(x0, z0, x1, z1)) {
      return [{ x: x1, z: z1 }];
    }

    const startRaw = worldToCell(x0, z0);
    const goalRaw = worldToCell(x1, z1);
    const start = findNearestWalkableCell(startRaw.gx, startRaw.gz, 10);
    const goal = findNearestWalkableCell(goalRaw.gx, goalRaw.gz, 14);
    if (!start || !goal) return [{ x: x1, z: z1 }];

    const goalWalkable = isWalkable(goalRaw.gx, goalRaw.gz);
    const gw = cellToWorld(goal.gx, goal.gz);
    const finalX = goalWalkable ? x1 : gw.x;
    const finalZ = goalWalkable ? z1 : gw.z;

    if (start.gx === goal.gx && start.gz === goal.gz) {
      return [{ x: finalX, z: finalZ }];
    }

    // Fast direct LOS shortcut after snapping blocked start/goal to nearest walkable cell
    if (hasGridLOS(start.gx, start.gz, goal.gx, goal.gz)) {
      return [{ x: finalX, z: finalZ }];
    }

    searchStamp++;
    if (searchStamp >= 0x7ffffff0) {
      visitedStamp.fill(0);
      closedStamp.fill(0);
      searchStamp = 1;
    }
    const stamp = searchStamp;
    openHeap.clear();

    const startIdx = start.gz * GRID_RES + start.gx;
    const goalIdx = goal.gz * GRID_RES + goal.gx;

    visitedStamp[startIdx] = stamp;
    gScore[startIdx] = 0;
    cameFrom[startIdx] = -1;

    const goalGx = goal.gx;
    const goalGz = goal.gz;
    const hdx0 = Math.abs(goalGx - start.gx);
    const hdz0 = Math.abs(goalGz - start.gz);
    const hStart = hdx0 + hdz0 - 0.5858 * (hdx0 < hdz0 ? hdx0 : hdz0);
    openHeap.push(startIdx, hStart);

    let bestNode = startIdx;
    let bestH = hStart;
    let expanded = 0;

    while (openHeap.size > 0 && expanded < maxNodes) {
      const cur = openHeap.pop();
      if (closedStamp[cur] === stamp) continue;
      closedStamp[cur] = stamp;
      expanded++;

      if (cur === goalIdx) {
        bestNode = cur;
        break;
      }

      const cx = cur % GRID_RES;
      const cz = (cur - cx) / GRID_RES;
      const curG = gScore[cur];

      for (let d = 0; d < 8; d++) {
        const dx = DIR_X[d];
        const dz = DIR_Z[d];
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= GRID_RES || nz >= GRID_RES) continue;
        const nIdx = nz * GRID_RES + nx;
        if ((grid[nIdx] & BLOCKED_MASK) !== 0) continue;
        // Prevent diagonal corner cutting
        if (
          d >= 4 &&
          ((grid[cz * GRID_RES + nx] & BLOCKED_MASK) !== 0 || (grid[nz * GRID_RES + cx] & BLOCKED_MASK) !== 0)
        ) {
          continue;
        }
        if (closedStamp[nIdx] === stamp) continue;

        const isRoadOrBridge = (grid[nIdx] & CELL_BRIDGE) !== 0 || splat[(nz * VERTS + nx) * 4 + 2] > 24;
        const tentativeG = curG + DIR_COST[d] * (isRoadOrBridge ? 0.78 : 1.0);
        if (visitedStamp[nIdx] !== stamp || tentativeG < gScore[nIdx]) {
          visitedStamp[nIdx] = stamp;
          gScore[nIdx] = tentativeG;
          cameFrom[nIdx] = cur;
          const hdx = nx > goalGx ? nx - goalGx : goalGx - nx;
          const hdz = nz > goalGz ? nz - goalGz : goalGz - nz;
          const h = hdx + hdz - 0.5858 * (hdx < hdz ? hdx : hdz);
          if (h < bestH) {
            bestH = h;
            bestNode = nIdx;
          }
          // Slightly greedy weight (1.18) cuts node expansions in half while keeping clean paths
          openHeap.push(nIdx, tentativeG + h * 1.18);
        }
      }
    }

    // Reconstruct raw cell path
    const rawCells = [];
    let trace = bestNode;
    while (trace !== -1 && trace !== startIdx) {
      const tx = trace % GRID_RES;
      const tz = (trace - tx) / GRID_RES;
      rawCells.push([tx, tz]);
      trace = cameFrom[trace];
    }
    rawCells.push([start.gx, start.gz]);
    rawCells.reverse();

    // Path thinning via greedy LOS string-pulling
    const thinned = [];
    let anchor = 0;
    while (anchor < rawCells.length - 1) {
      let furthest = anchor + 1;
      const maxLook = Math.min(rawCells.length - 1, anchor + 28);
      for (let j = maxLook; j > anchor + 1; j--) {
        if (hasGridLOS(rawCells[anchor][0], rawCells[anchor][1], rawCells[j][0], rawCells[j][1])) {
          furthest = j;
          break;
        }
      }
      thinned.push(rawCells[furthest]);
      anchor = furthest;
    }

    const waypoints = thinned.map(([gx, gz]) => cellToWorld(gx, gz));
    if (bestNode === goalIdx && isWalkable(goalRaw.gx, goalRaw.gz) && waypoints.length > 0) {
      waypoints[waypoints.length - 1] = { x: x1, z: z1 };
    }
    return waypoints.length > 0 ? waypoints : [{ x: x1, z: z1 }];
  }

  // 8) Find nearest unobstructed free spot
  function findFreeSpot(x, z, radius = 1.5, avoidUnits = null) {
    const checkPos = (px, pz) => {
      if (Math.abs(px) > MAP_HALF - radius - 2 || Math.abs(pz) > MAP_HALF - radius - 2) return false;
      if (!isWalkableWorld(px, pz)) return false;
      // Check 4 cardinal perimeter samples
      const r = Math.max(0.8, radius * 0.75);
      if (
        !isWalkableWorld(px + r, pz) ||
        !isWalkableWorld(px - r, pz) ||
        !isWalkableWorld(px, pz + r) ||
        !isWalkableWorld(px, pz - r)
      ) {
        return false;
      }
      if (avoidUnits && avoidUnits.length > 0) {
        for (let i = 0; i < avoidUnits.length; i++) {
          const u = avoidUnits[i];
          if (u.dead || (u.spec && u.spec.air)) continue;
          const minD = radius + (u.radius || 1.2) + 0.35;
          if (dist2(px, pz, u.x, u.z) < minD * minD) return false;
        }
      }
      return true;
    };

    if (checkPos(x, z)) return { x, z };
    for (let ring = 1; ring <= 14; ring++) {
      const r = ring * 1.8;
      const samples = 8 + ring * 4;
      for (let k = 0; k < samples; k++) {
        const ang = (k / samples) * Math.PI * 2 + ring * 0.35;
        const px = x + Math.cos(ang) * r;
        const pz = z + Math.sin(ang) * r;
        if (checkPos(px, pz)) return { x: px, z: pz };
      }
    }
    return { x: clamp(x, -MAP_HALF + 4, MAP_HALF - 4), z: clamp(z, -MAP_HALF + 4, MAP_HALF - 4) };
  }

  // 9) Building placement validation (with C&C 3 Build Radius enforcement!)
  function canPlaceBuilding(state, teamId, type, x, z, ignoreBuildRadius = false) {
    const team = state.teams[teamId];
    const spec = getBuildingSpec(type, team ? team.faction : 'gdi') || BUILDINGS[type];
    if (!spec) return { valid: false, reason: 'unknown_building' };

    const r = spec.radius || 3.0;
    if (Math.abs(x) > MAP_HALF - r - 3 || Math.abs(z) > MAP_HALF - r - 3) {
      return { valid: false, reason: 'out_of_bounds' };
    }

    // Build radius check (friendly ConYard / Crane / Outpost / Refinery / structures with buildRadius > 0)
    if (!ignoreBuildRadius && type !== 'cyard' && type !== 'outpost') {
      let inRadius = false;
      for (let i = 0; i < state.buildings.length; i++) {
        const b = state.buildings[i];
        if (b.dead || b.team !== teamId) continue;
        if (b.constructProg < 0.99 && b.type !== 'cyard') continue;
        if (b.buildRadius > 0 && dist(b.x, b.z, x, z) <= b.buildRadius + 1.0) {
          inRadius = true;
          break;
        }
      }
      if (!inRadius) {
        return { valid: false, reason: 'out_of_build_radius' };
      }
    }

    // Check terrain walkability & flatness across footprint
    const centerH = rawHeightAt(x, z);
    if (centerH < waterLevel + 0.65) {
      return { valid: false, reason: 'blocked_terrain' };
    }
    const rCells = Math.ceil(r + 0.5);
    const center = worldToCell(x, z);
    const r2 = (r + 0.4) * (r + 0.4);
    for (let dz = -rCells; dz <= rCells; dz++) {
      for (let dx = -rCells; dx <= rCells; dx++) {
        const gx = center.gx + dx;
        const gz = center.gz + dz;
        if (gx < 2 || gz < 2 || gx >= GRID_RES - 2 || gz >= GRID_RES - 2) {
          return { valid: false, reason: 'out_of_bounds' };
        }
        const c = cellToWorld(gx, gz);
        if (dist2(c.x, c.z, x, z) > r2) continue;
        const cell = grid[gz * GRID_RES + gx];
        // Cannot build on cliffs, water, existing buildings, or bridges!
        if (cell !== CELL_CLEAR) {
          return { valid: false, reason: (cell & CELL_BUILDING) ? 'blocked_building' : 'blocked_terrain' };
        }
        const ch = rawHeightAt(c.x, c.z);
        if (Math.abs(ch - centerH) > 1.45) {
          return { valid: false, reason: 'steep_terrain' };
        }
      }
    }

    // Check overlap with existing buildings
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      if (b.dead) continue;
      if (dist(x, z, b.x, b.z) < r + b.radius + 1.0) {
        return { valid: false, reason: 'blocked_building' };
      }
    }

    // Check overlap with Tiberium fissures
    for (let i = 0; i < state.tiberiumFields.length; i++) {
      const f = state.tiberiumFields[i];
      if (dist(x, z, f.x, f.z) < r + 5.0) {
        return { valid: false, reason: 'blocked_tiberium' };
      }
    }

    // Check overlap with garrisons, spikes, and bridges
    for (let i = 0; i < state.garrisons.length; i++) {
      const g = state.garrisons[i];
      if (!g.dead && dist(x, z, g.x, g.z) < r + g.radius + 1.5) {
        return { valid: false, reason: 'blocked_building' };
      }
    }
    for (let i = 0; i < state.spikes.length; i++) {
      const sp = state.spikes[i];
      if (dist(x, z, sp.x, sp.z) < r + sp.radius + 1.5) {
        return { valid: false, reason: 'blocked_building' };
      }
    }
    for (let i = 0; i < state.bridges.length; i++) {
      const br = state.bridges[i];
      if (dist(x, z, br.x, br.z) < r + br.length * 0.55) {
        return { valid: false, reason: 'blocked_terrain' };
      }
    }

    // Block placement directly on enemy ground units
    for (let i = 0; i < state.units.length; i++) {
      const u = state.units[i];
      if (u.dead || u.spec.air || u.team === teamId) continue;
      if (dist(x, z, u.x, u.z) < r + u.radius + 0.5) {
        return { valid: false, reason: 'blocked_unit' };
      }
    }

    return { valid: true, reason: 'ok' };
  }

  return {
    id: spec.id,
    spec,
    seed,
    size: MAP_SIZE,
    half: MAP_HALF,
    gridRes: GRID_RES,
    cellSize: CELL_SIZE,
    waterLevel,
    heights,
    splat,
    tibMask,
    grid,
    starts: spec.starts,
    expansions: [exp0, exp1],
    initialBridges,
    initialTiberiumFields,
    initialGarrisons,
    initialSpikes,
    roadSegments,
    propAnchors,
    activeBridges,
    setBridgeDestroyed,
    rawHeightAt,
    heightAt,
    normalAt,
    worldToCell,
    cellToWorld,
    isWalkable,
    isWalkableWorld,
    markFootprint,
    findFreeSpot,
    hasLineOfSight,
    findPath,
    canPlaceBuilding,
  };
}
