// ============================================================================
// TIBERIUM WATCH V2 — AAA Battlefield Props, PBR Garrisons, Bridges & Dressing
// ============================================================================
import * as THREE from '../../vendor/three.module.min.js';
import { FACTION_THEME } from '../core/constants.js';
import { MAPS } from '../core/factions.js';
import { clamp, lerp } from '../core/math.js';

/**
 * Lightweight BufferGeometry merger supporting position + normal + optional UV + optional vertex color.
 */
function mergeGeometries(geometries) {
  const list = geometries.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    return nonIdx;
  });

  let totalVerts = 0;
  let hasUv = false;
  let hasColor = false;
  for (const g of list) {
    totalVerts += g.attributes.position.count;
    if (g.attributes.uv) hasUv = true;
    if (g.attributes.color) hasColor = true;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = hasUv ? new Float32Array(totalVerts * 2) : null;
  const colors = hasColor ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  for (const g of list) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    const col = g.attributes.color;
    const count = pos.count;

    positions.set(pos.array, offset * 3);
    normals.set(norm.array, offset * 3);

    if (uvs) {
      if (uv) {
        uvs.set(uv.array, offset * 2);
      } else {
        for (let i = 0; i < count; i++) {
          const o2 = (offset + i) * 2;
          uvs[o2] = 0;
          uvs[o2 + 1] = 0;
        }
      }
    }

    if (colors) {
      if (col) {
        colors.set(col.array, offset * 3);
      } else {
        for (let i = 0; i < count; i++) {
          const o3 = (offset + i) * 3;
          colors[o3] = 1;
          colors[o3 + 1] = 1;
          colors[o3 + 2] = 1;
        }
      }
    }

    offset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return merged;
}

function paintGeoColor(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const count = g.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function paintGeoGradientY(geo, hexBottom, hexTop, yMin, yMax) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c0 = new THREE.Color(hexBottom);
  const c1 = new THREE.Color(hexTop);
  const pos = g.attributes.position;
  const count = pos.count;
  const arr = new Float32Array(count * 3);
  const span = Math.max(0.001, yMax - yMin);
  for (let i = 0; i < count; i++) {
    const t = clamp((pos.getY(i) - yMin) / span, 0, 1);
    arr[i * 3] = lerp(c0.r, c1.r, t);
    arr[i * 3 + 1] = lerp(c0.g, c1.g, t);
    arr[i * 3 + 2] = lerp(c0.b, c1.b, t);
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function scaleGeoUV(geo, sx, sy) {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Compute seamless box-projected UVs based on dominant normal axis (ideal for displaced boulders & ruins).
 */
function applyTriplanarUVs(geo, scale = 0.5) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.attributes.normal) g.computeVertexNormals();
  const pos = g.attributes.position;
  const norm = g.attributes.normal;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) {
      u = x * scale;
      v = z * scale;
    } else if (ax >= az) {
      u = z * scale;
      v = y * scale;
    } else {
      u = x * scale;
      v = y * scale;
    }
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return g;
}

/**
 * Create a soft radial glow CanvasTexture for streetlamp halos & ground pools.
 */
function createRadialGlowTexture(innerRgba, midRgba, outerRgba, size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, innerRgba);
  grad.addColorStop(0.38, midRgba);
  grad.addColorStop(1.0, outerRgba);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Create a procedural high-detail furrowed bark albedo + normal texture pair for tree trunks.
 */
function createBarkPBRSet(aniso = 4) {
  const size = 256;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const actx = albedoCanvas.getContext('2d');

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nctx = normalCanvas.getContext('2d');

  const aImg = actx.createImageData(size, size);
  const nImg = nctx.createImageData(size, size);
  const height = new Float32Array(size * size);

  const hash = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const vnoise = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi);
    const b = hash(xi + 1, yi);
    const c = hash(xi, yi + 1);
    const d = hash(xi + 1, yi + 1);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      // Vertical bark ridges with subtle horizontal knot fissures
      const ridge =
        Math.sin(nx * Math.PI * 24 + vnoise(nx * 10, ny * 6) * 3.8) * 0.5 + 0.5;
      const fine = vnoise(nx * 44, ny * 14);
      const crack = vnoise(nx * 18, ny * 36);
      const h = clamp(ridge * 0.56 + fine * 0.28 + crack * 0.16, 0, 1);
      height[y * size + x] = h;

      const idx = (y * size + x) * 4;
      const baseR = lerp(42, 102, h);
      const baseG = lerp(32, 82, h);
      const baseB = lerp(24, 62, h);
      aImg.data[idx] = Math.round(baseR);
      aImg.data[idx + 1] = Math.round(baseG);
      aImg.data[idx + 2] = Math.round(baseB);
      aImg.data[idx + 3] = 255;
    }
  }
  actx.putImageData(aImg, 0, 0);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * 2.8;
      const dy = (height[yp * size + x] - height[ym * size + x]) * 2.2;
      const len = Math.hypot(dx, dy, 1);
      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nctx.putImageData(nImg, 0, 0);

  const albedo = new THREE.CanvasTexture(albedoCanvas);
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = aniso;

  const normal = new THREE.CanvasTexture(normalCanvas);
  normal.wrapS = THREE.RepeatWrapping;
  normal.wrapT = THREE.RepeatWrapping;
  normal.colorSpace = THREE.NoColorSpace;
  normal.anisotropy = aniso;

  return { albedo, normal };
}

/**
 * Faceted 5-shard C&C 3 Tiberium Crystal Cluster geometry.
 */
function buildCrystalClusterGeometry() {
  const shards = [
    { r: 0.24, h: 1.55, tx: 0.0, tz: 0.0, rx: 0.06, rz: -0.05 },
    { r: 0.19, h: 1.22, tx: 0.24, tz: 0.12, rx: 0.34, rz: -0.44 },
    { r: 0.18, h: 1.12, tx: -0.22, tz: 0.16, rx: 0.42, rz: 0.38 },
    { r: 0.17, h: 1.02, tx: 0.06, tz: -0.24, rx: -0.46, rz: -0.14 },
    { r: 0.14, h: 0.84, tx: -0.18, tz: -0.16, rx: -0.34, rz: 0.48 },
  ];

  const parts = [];
  for (const s of shards) {
    const shaftH = s.h * 0.68;
    const tipH = s.h * 0.32;
    const shaft = new THREE.CylinderGeometry(s.r * 0.85, s.r, shaftH, 6);
    shaft.translate(0, shaftH * 0.5, 0);
    const tip = new THREE.ConeGeometry(s.r * 0.85, tipH, 6);
    tip.translate(0, shaftH + tipH * 0.5, 0);

    const shard = mergeGeometries([shaft, tip]);
    shaft.dispose();
    tip.dispose();

    shard.rotateX(s.rx);
    shard.rotateZ(s.rz);
    shard.translate(s.tx, -0.08, s.tz);
    parts.push(shard);
  }
  const cluster = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  cluster.computeVertexNormals();
  return cluster;
}

/**
 * Build detailed concrete ruin dressing with broken L-walls, floor slabs, rubble & jutting rebar.
 */
function buildRuinGeometry() {
  const parts = [];

  // Stepped broken concrete corner wall A
  const wallALow = scaleGeoUV(paintGeoGradientY(new THREE.BoxGeometry(3.4, 1.7, 0.44), 0x8e8a82, 0xd8d5ce, -0.85, 0.85), 0.7, 0.4);
  wallALow.translate(0, 0.85, -1.35);
  parts.push(wallALow);

  const wallAHigh = scaleGeoUV(paintGeoGradientY(new THREE.BoxGeometry(1.75, 1.35, 0.44), 0xb8b5ae, 0xe0ddd6, -0.68, 0.68), 0.4, 0.35);
  wallAHigh.translate(-0.82, 2.35, -1.35);
  parts.push(wallAHigh);

  // Corner return wall B
  const wallB = scaleGeoUV(paintGeoGradientY(new THREE.BoxGeometry(0.44, 2.1, 2.7), 0x8a867e, 0xd2cfc8, -1.05, 1.05), 0.65, 0.5);
  wallB.translate(-1.48, 1.05, -0.15);
  parts.push(wallB);

  // Collapsed angled concrete slab
  const slab = scaleGeoUV(paintGeoColor(new THREE.BoxGeometry(2.1, 0.34, 1.55), 0xb0aca4), 0.5, 0.4);
  slab.rotateZ(0.26);
  slab.rotateY(0.38);
  slab.translate(0.55, 0.32, 0.28);
  parts.push(slab);

  // Rubble chunks
  const chunkA = applyTriplanarUVs(paintGeoColor(new THREE.DodecahedronGeometry(0.58, 1), 0x928e86), 0.7);
  chunkA.scale(1.35, 0.62, 1.15);
  chunkA.translate(-0.48, 0.26, 0.82);
  parts.push(chunkA);

  const chunkB = applyTriplanarUVs(paintGeoColor(new THREE.DodecahedronGeometry(0.42, 0), 0x7e7a72), 0.8);
  chunkB.scale(1.2, 0.55, 0.9);
  chunkB.translate(1.25, 0.2, -0.55);
  parts.push(chunkB);

  // Exposed dark rebar rods poking out of the broken concrete walls
  const rebars = [
    { x: -0.05, y: 2.85, z: -1.35, rx: 0.15, rz: -0.45, len: 0.85 },
    { x: -0.55, y: 3.1, z: -1.35, rx: -0.22, rz: 0.28, len: 0.72 },
    { x: -1.48, y: 2.15, z: 0.75, rx: 0.55, rz: 0.18, len: 0.78 },
    { x: 0.9, y: 1.72, z: -1.32, rx: -0.35, rz: -0.62, len: 0.68 },
  ];
  for (const rb of rebars) {
    const rod = paintGeoColor(new THREE.CylinderGeometry(0.032, 0.035, rb.len, 5), 0x3b332d);
    rod.rotateX(rb.rx);
    rod.rotateZ(rb.rz);
    rod.translate(rb.x, rb.y, rb.z);
    parts.push(rod);
  }

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Build textured gnarled bark tree trunk + flared roots + forked limbs (draw call 1 of instanced trees).
 */
function buildTreeTrunkGeometry(zoneType) {
  const parts = [];
  const isBlue = zoneType === 'blue';
  const isRed = zoneType === 'red';
  const barkTint = isRed ? 0x6a635c : isBlue ? 0xd8ccb8 : 0xbca992;

  // Flared root buttresses
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.35;
    const root = paintGeoGradientY(new THREE.CylinderGeometry(0.08, 0.19, 0.65, 5), 0x62574d, barkTint, -0.32, 0.32);
    root.rotateZ(0.45);
    root.rotateY(a);
    root.translate(Math.cos(a) * 0.18, 0.22, Math.sin(a) * 0.18);
    parts.push(root);
  }

  if (isBlue) {
    // Sturdy tapered trunk + upper primary boughs supporting layered canopy
    const trunk = scaleGeoUV(paintGeoGradientY(new THREE.CylinderGeometry(0.16, 0.28, 2.35, 8), 0x7d6e5e, barkTint, -1.17, 1.17), 1.4, 1.8);
    trunk.rotateZ(0.04);
    trunk.translate(0, 1.15, 0);
    parts.push(trunk);

    const upper = scaleGeoUV(paintGeoColor(new THREE.CylinderGeometry(0.09, 0.16, 1.45, 7), barkTint), 1.2, 1.2);
    upper.rotateZ(-0.07);
    upper.translate(0.06, 2.75, 0.02);
    parts.push(upper);

    const limbs = [
      { r1: 0.055, r2: 0.11, h: 1.35, rz: -0.62, ry: 0.25, x: 0.42, y: 2.32, z: 0.1 },
      { r1: 0.05, r2: 0.1, h: 1.25, rz: 0.58, ry: 2.25, x: -0.34, y: 2.52, z: -0.22 },
      { r1: 0.045, r2: 0.09, h: 1.15, rz: 0.54, ry: -1.4, x: 0.08, y: 2.68, z: 0.36 },
    ];
    for (const lb of limbs) {
      const b = scaleGeoUV(paintGeoColor(new THREE.CylinderGeometry(lb.r1, lb.r2, lb.h, 6), barkTint), 1, 1.2);
      b.rotateZ(lb.rz);
      b.rotateY(lb.ry);
      b.translate(lb.x, lb.y, lb.z);
      parts.push(b);
    }
  } else {
    // Arid yellowzone scrub tree or redzone gnarled deadwood
    const trunk = scaleGeoUV(paintGeoGradientY(new THREE.CylinderGeometry(0.13, 0.27, 2.55, 7), 0x5c5248, barkTint, -1.27, 1.27), 1.3, 1.8);
    trunk.rotateZ(0.1);
    trunk.translate(0, 1.22, 0);
    parts.push(trunk);

    const limbs = [
      { r1: 0.045, r2: 0.11, h: 1.6, rz: -0.72, rx: 0.14, ry: 0.2, x: 0.52, y: 2.25, z: 0.14 },
      { r1: 0.04, r2: 0.095, h: 1.45, rz: 0.66, rx: -0.1, ry: 0.85, x: -0.44, y: 2.45, z: -0.26 },
      { r1: 0.035, r2: 0.08, h: 1.25, rz: 0.18, rx: 0.65, ry: -0.3, x: 0.08, y: 2.7, z: 0.42 },
      { r1: 0.028, r2: 0.06, h: 1.05, rz: -0.48, rx: -0.58, ry: 1.3, x: -0.28, y: 2.82, z: -0.35 },
    ];
    for (const lb of limbs) {
      const b = scaleGeoUV(paintGeoColor(new THREE.CylinderGeometry(lb.r1, lb.r2, lb.h, 5), barkTint), 1, 1.1);
      b.rotateX(lb.rx);
      b.rotateZ(lb.rz);
      b.rotateY(lb.ry);
      b.translate(lb.x, lb.y, lb.z);
      parts.push(b);
    }

    if (isRed) {
      // Extra jagged dead upper twigs for stark redzone silhouette
      const twigs = [
        { x: 0.82, y: 2.82, z: 0.28, rx: 0.3, rz: -0.95, h: 0.72 },
        { x: -0.74, y: 2.95, z: -0.42, rx: -0.35, rz: 0.82, h: 0.66 },
        { x: 0.14, y: 3.3, z: 0.65, rx: 0.85, rz: -0.2, h: 0.62 },
      ];
      for (const tw of twigs) {
        const t = paintGeoColor(new THREE.CylinderGeometry(0.015, 0.038, tw.h, 4), 0x4b4640);
        t.rotateX(tw.rx);
        t.rotateZ(tw.rz);
        t.translate(tw.x, tw.y, tw.z);
        parts.push(t);
      }
    }
  }

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

/**
 * Build multi-tiered organic sculpted foliage crown clusters (draw call 2 of instanced trees).
 */
function buildTreeFoliageGeometry(zoneType) {
  if (zoneType === 'red') return null; // Redzone trees are skeletal deadwood

  const isBlue = zoneType === 'blue';
  const parts = [];

  // Multi-tiered overlapping organic canopy lobes (lush broad-leaf/pine mix for Bluezone, arid olive-scrub for Yellowzone)
  const clusters = isBlue
    ? [
        // Lower tier — broad shadowed boughs
        { r: 1.05, sx: 1.25, sy: 0.62, sz: 1.18, x: 0.58, y: 2.35, z: 0.24, cBot: 0x1b371e, cTop: 0x356232 },
        { r: 0.98, sx: 1.22, sy: 0.6, sz: 1.15, x: -0.56, y: 2.48, z: -0.32, cBot: 0x19341d, cTop: 0x315c30 },
        { r: 0.92, sx: 1.18, sy: 0.58, sz: 1.2, x: 0.04, y: 2.45, z: 0.56, cBot: 0x1d3b20, cTop: 0x3a6a36 },
        { r: 0.88, sx: 1.15, sy: 0.58, sz: 1.12, x: -0.22, y: 2.52, z: -0.55, cBot: 0x1a351c, cTop: 0x346032 },
        // Mid tier — fuller sunlit volume
        { r: 0.94, sx: 1.16, sy: 0.68, sz: 1.14, x: 0.32, y: 3.18, z: -0.18, cBot: 0x244a26, cTop: 0x477c3e },
        { r: 0.88, sx: 1.14, sy: 0.66, sz: 1.1, x: -0.34, y: 3.24, z: 0.22, cBot: 0x224624, cTop: 0x42753b },
        // Upper crown tier — bright sunlit apex
        { r: 0.78, sx: 1.05, sy: 0.76, sz: 1.05, x: 0.02, y: 3.88, z: 0.02, cBot: 0x2c592c, cTop: 0x578f46 },
      ]
    : [
        // Yellowzone arid scrub / weathered olive-acacia flat layered canopy
        { r: 0.92, sx: 1.38, sy: 0.44, sz: 1.28, x: 0.68, y: 2.65, z: 0.18, cBot: 0x383d24, cTop: 0x5c6438 },
        { r: 0.86, sx: 1.32, sy: 0.42, sz: 1.25, x: -0.62, y: 2.82, z: -0.28, cBot: 0x343922, cTop: 0x565e34 },
        { r: 0.78, sx: 1.28, sy: 0.42, sz: 1.22, x: 0.12, y: 3.05, z: 0.5, cBot: 0x3e4428, cTop: 0x676f3e },
        { r: 0.72, sx: 1.22, sy: 0.46, sz: 1.18, x: -0.12, y: 3.22, z: -0.05, cBot: 0x42482a, cTop: 0x6f7744 },
      ];

  for (let idx = 0; idx < clusters.length; idx++) {
    const cl = clusters[idx];
    const g = new THREE.IcosahedronGeometry(cl.r, 1);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      // Organic leafy clumping displacement
      const n =
        0.84 +
        0.22 * Math.sin(vx * 3.8 + idx * 1.9) * Math.cos(vz * 3.5 - idx) +
        0.12 * Math.sin(vy * 5.2 + vx * 2.1);
      // Slightly flatten undersides of canopy lobes like real foliage boughs
      const flatY = vy < 0 ? vy * 0.74 : vy * 1.06;
      pos.setXYZ(i, vx * n * cl.sx, flatY * n * cl.sy, vz * n * cl.sz);
    }
    g.computeVertexNormals();
    const painted = paintGeoGradientY(g, cl.cBot, cl.cTop, -cl.r * cl.sy, cl.r * cl.sy);
    g.dispose();
    painted.translate(cl.x, cl.y, cl.z);
    parts.push(painted);
  }

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Build sculpted multi-faceted displaced rocky boulder outcrop with triplanar UVs for rock_albedo/normal.webp.
 */
function buildRockGeometry(zoneType) {
  const cBot = zoneType === 'red' ? 0x525a55 : zoneType === 'blue' ? 0x868c89 : 0x988269;
  const cTop = zoneType === 'red' ? 0x859089 : zoneType === 'blue' ? 0xc2c8c4 : 0xd6bfa2;

  const makeBoulder = (radius, detail, sx, sy, sz, seed, ox, oy, oz) => {
    const g = new THREE.IcosahedronGeometry(radius, detail);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      // Angular stratified cliff-rock displacement + faceted ridges
      const n1 = Math.sin(x * 3.1 + seed) * Math.cos(z * 2.9 - seed * 0.7);
      const n2 = Math.cos(y * 4.4 + x * 2.3 + seed * 1.3);
      const strata = Math.sin(y * 7.5 + seed) * 0.06;
      const disp = 0.84 + 0.24 * n1 + 0.12 * n2 + strata;
      const ny = y < -0.22 * radius ? -0.22 * radius : y * disp * sy;
      pos.setXYZ(i, x * disp * sx + ox, ny + oy, z * disp * sz + oz);
    }
    g.computeVertexNormals();
    const uvGeo = applyTriplanarUVs(g, 0.58);
    g.dispose();
    const painted = paintGeoGradientY(uvGeo, cBot, cTop, -0.2, radius * sy * 1.1);
    return painted;
  };

  const parts = [
    makeBoulder(1.05, 2, 1.24, 0.78, 1.06, 1.7, 0.0, 0.22, 0.0),
    makeBoulder(0.62, 1, 1.15, 0.65, 0.96, 4.3, 0.86, 0.14, 0.42),
    makeBoulder(0.46, 1, 1.1, 0.58, 1.18, 8.1, -0.78, 0.1, -0.45),
  ];

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Build crisp sculpted concrete highway Jersey barrier (trapezoidal profile + yellow warning stripe).
 */
function buildBarrierGeometry() {
  const parts = [];

  // Authentic New Jersey concrete highway barrier profile extruded along X (length 2.5m)
  const shape = new THREE.Shape();
  shape.moveTo(-0.38, 0.0);
  shape.lineTo(0.38, 0.0);
  shape.lineTo(0.36, 0.14);
  shape.lineTo(0.20, 0.42);
  shape.lineTo(0.14, 0.96);
  shape.lineTo(0.10, 1.02);
  shape.lineTo(-0.10, 1.02);
  shape.lineTo(-0.14, 0.96);
  shape.lineTo(-0.20, 0.42);
  shape.lineTo(-0.36, 0.14);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: 2.5,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 1,
  });
  // Rotate so length runs along X, cross-section in YZ
  extrude.translate(0, 0, -1.25);
  extrude.rotateY(Math.PI / 2);
  const body = applyTriplanarUVs(paintGeoGradientY(extrude, 0x9c9a94, 0xd8d6cf, 0, 1.05), 0.55);
  extrude.dispose();
  parts.push(body);

  // Recessed drainage notch base blocks & crisp painted amber-yellow reflective stripe on both sides
  const stripe = scaleGeoUV(paintGeoColor(new THREE.BoxGeometry(2.38, 0.11, 0.31), 0xf0b828), 0.5, 0.1);
  stripe.translate(0, 0.78, 0);
  parts.push(stripe);

  // End reflector studs
  for (const sx of [-1.05, 1.05]) {
    const cap = paintGeoColor(new THREE.BoxGeometry(0.16, 0.07, 0.24), 0xffd048);
    cap.translate(sx, 1.05, 0);
    parts.push(cap);
  }

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Build detailed highway streetlamp pole, concrete base, curved cantilever arm & sculpted luminaire head.
 */
function buildLampGeometry() {
  const parts = [];

  // Octagonal concrete mounting plinth
  const plinth = paintGeoColor(new THREE.CylinderGeometry(0.21, 0.27, 0.55, 8), 0x8a8780);
  plinth.translate(0, 0.275, 0);
  parts.push(plinth);

  // Tapered galvanized steel mast
  const pole = scaleGeoUV(paintGeoColor(new THREE.CylinderGeometry(0.065, 0.115, 4.35, 8), 0x989ea4), 1, 2.5);
  pole.translate(0, 2.65, 0);
  parts.push(pole);

  // Collar bracket & angled cantilever arm
  const collar = paintGeoColor(new THREE.CylinderGeometry(0.095, 0.095, 0.22, 8), 0x62686e);
  collar.translate(0, 4.65, 0);
  parts.push(collar);

  const arm1 = paintGeoColor(new THREE.BoxGeometry(0.75, 0.075, 0.075), 0x82888e);
  arm1.rotateZ(0.22);
  arm1.translate(0.35, 4.78, 0);
  parts.push(arm1);

  const arm2 = paintGeoColor(new THREE.BoxGeometry(0.55, 0.068, 0.068), 0x7c8288);
  arm2.translate(0.92, 4.86, 0);
  parts.push(arm2);

  // Sculpted luminaire hood housing
  const hood = paintGeoColor(new THREE.BoxGeometry(0.52, 0.14, 0.28), 0x454a50);
  hood.translate(1.22, 4.83, 0);
  parts.push(hood);

  const cap = paintGeoColor(new THREE.BoxGeometry(0.42, 0.06, 0.22), 0x5c6268);
  cap.translate(1.22, 4.92, 0);
  parts.push(cap);

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

export class PropsRenderer {
  constructor(sceneRenderer, bus) {
    this.sceneRenderer = sceneRenderer;
    this.scene = sceneRenderer.scene;
    this.bus = bus;
    this._time = 0;

    this.root = new THREE.Group();
    this.root.name = 'BattlefieldPropsRoot';
    this.scene.add(this.root);

    this._dummy = new THREE.Object3D();
    this._colorTmp = new THREE.Color();

    // Shared PBR texture cache (disposed only in dispose(), never in _clearProps())
    this._texLoader = new THREE.TextureLoader();
    this._maxAniso = Math.min(8, sceneRenderer.renderer?.capabilities?.getMaxAnisotropy?.() || 4);
    this._pbrBase = new Map();
    this._pbrVariants = new Map();
    this._barkPBR = null;
    this._lampHaloTex = null;
    this._lampPoolTex = null;

    // Dynamic tracked structures
    this._tibGreenInst = null;
    this._tibBlueInst = null;
    this._tibGreenList = [];
    this._tibBlueList = [];
    this._tibLights = [];
    this._tibFissureRings = [];
    this._tibGreenMat = null;
    this._tibBlueMat = null;

    this._bridgeEntries = new Map();
    this._garrisonEntries = new Map();
    this._spikeEntries = new Map();
    this._foxholeEntries = new Map();
    this._foxholeGeoCache = null;

    this._unsubs = [];
    if (this.bus) {
      this._unsubs.push(
        this.bus.on('bridge:destroyed', (p) => {
          const b = p?.bridge || p;
          if (b && this._bridgeEntries.has(b.id)) {
            this._setBridgeState(this._bridgeEntries.get(b.id), true);
          }
        }),
        this.bus.on('bridge:repaired', (p) => {
          const b = p?.bridge || p;
          if (b && this._bridgeEntries.has(b.id)) {
            this._setBridgeState(this._bridgeEntries.get(b.id), false);
          }
        })
      );
    }
  }

  /**
   * Load and cache 512x512 WebP PBR texture sets with optional independent UV tiling repeat.
   */
  _getPBR(name, rx = 1, ry = 1) {
    let base = this._pbrBase.get(name);
    if (!base) {
      const load = (url, colorSpace, channel) => {
        const t = this._texLoader.load(url, (loaded) => {
          for (const v of base.variants) {
            const target = v[channel];
            target.image = loaded.image;
            target.needsUpdate = true;
          }
        });
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = this._maxAniso;
        t.colorSpace = colorSpace;
        return t;
      };
      base = {
        albedo: null,
        normal: null,
        variants: [],
      };
      base.albedo = load(`./assets/v2/textures/${name}_albedo.webp`, THREE.SRGBColorSpace, 'albedo');
      base.normal = load(`./assets/v2/textures/${name}_normal.webp`, THREE.NoColorSpace, 'normal');
      this._pbrBase.set(name, base);
    }

    if (Math.abs(rx - 1) < 1e-3 && Math.abs(ry - 1) < 1e-3) {
      return base;
    }

    const key = `${name}:${rx.toFixed(3)}:${ry.toFixed(3)}`;
    let variant = this._pbrVariants.get(key);
    if (!variant) {
      const albedo = base.albedo.clone();
      albedo.wrapS = THREE.RepeatWrapping;
      albedo.wrapT = THREE.RepeatWrapping;
      albedo.repeat.set(rx, ry);
      albedo.anisotropy = this._maxAniso;
      albedo.colorSpace = THREE.SRGBColorSpace;
      if (albedo.image) albedo.needsUpdate = true;

      const normal = base.normal.clone();
      normal.wrapS = THREE.RepeatWrapping;
      normal.wrapT = THREE.RepeatWrapping;
      normal.repeat.set(rx, ry);
      normal.anisotropy = this._maxAniso;
      normal.colorSpace = THREE.NoColorSpace;
      if (normal.image) normal.needsUpdate = true;

      variant = { albedo, normal };
      base.variants.push(variant);
      this._pbrVariants.set(key, variant);
    }
    return variant;
  }

  _getBarkPBR() {
    if (!this._barkPBR && typeof document !== 'undefined') {
      this._barkPBR = createBarkPBRSet(this._maxAniso);
    }
    return this._barkPBR;
  }

  _getLampTextures() {
    if (!this._lampHaloTex && typeof document !== 'undefined') {
      this._lampHaloTex = createRadialGlowTexture(
        'rgba(255, 224, 150, 0.92)',
        'rgba(255, 172, 64, 0.42)',
        'rgba(255, 130, 32, 0.0)',
        128
      );
      this._lampPoolTex = createRadialGlowTexture(
        'rgba(255, 188, 92, 0.36)',
        'rgba(255, 154, 52, 0.16)',
        'rgba(255, 120, 24, 0.0)',
        128
      );
    }
    return { halo: this._lampHaloTex, pool: this._lampPoolTex };
  }

  _makePBRMat(texName, rx, ry, opts = {}) {
    const pbr = this._getPBR(texName, rx, ry);
    const ns = opts.normalScale ?? 1.0;
    return new THREE.MeshStandardMaterial({
      map: pbr.albedo,
      normalMap: pbr.normal,
      normalScale: new THREE.Vector2(ns, ns),
      color: opts.color ?? 0xffffff,
      roughness: opts.roughness ?? 0.82,
      metalness: opts.metalness ?? 0.08,
      envMapIntensity: opts.envMapIntensity ?? 1.0,
      vertexColors: !!opts.vertexColors,
    });
  }

  _clearProps() {
    while (this.root.children.length > 0) {
      const child = this.root.children[0];
      this.root.remove(child);
      child.traverse((obj) => {
        if (obj.geometry && obj.geometry !== this._foxholeGeoCache) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    }
    this._tibGreenInst = null;
    this._tibBlueInst = null;
    this._tibGreenList = [];
    this._tibBlueList = [];
    this._tibLights = [];
    this._tibFissureRings = [];
    this._tibGreenMat = null;
    this._tibBlueMat = null;
    this._bridgeEntries.clear();
    this._garrisonEntries.clear();
    this._spikeEntries.clear();
    this._foxholeEntries.clear();
  }

  _heightAt(state, x, z) {
    if (state?.map?.heightAt) return state.map.heightAt(x, z);
    return 0;
  }

  _teamHex(state, teamId) {
    if (teamId === null || teamId === undefined || teamId < 0) return 0xaab4c0;
    const faction = state?.teams?.[teamId]?.faction || (teamId === 0 ? 'gdi' : 'nod');
    return (FACTION_THEME[faction] || FACTION_THEME.gdi).teamHex;
  }

  _teamGlow(state, teamId) {
    if (teamId === null || teamId === undefined || teamId < 0) return 0x8ea2b8;
    const faction = state?.teams?.[teamId]?.faction || (teamId === 0 ? 'gdi' : 'nod');
    return (FACTION_THEME[faction] || FACTION_THEME.gdi).glow;
  }

  /**
   * Build all map props: Tiberium fields, destructible bridges, urban garrisons, spikes, foxholes & instanced dressing.
   */
  buildForMap(state) {
    this._clearProps();
    if (!state) return;

    const map = state.map || {};
    const mapSpec = map.spec || MAPS.find((m) => m.id === (state.mapId || map.id)) || MAPS[0];

    this._buildTiberiumFields(state);
    this._buildBridges(state);
    this._buildGarrisons(state);
    this._buildSpikes(state);
    this._buildDressing(state, mapSpec);
    this._syncFoxholes(state);
  }

  // ==========================================================================
  // 1. TIBERIUM FIELDS (Sunken Fissures + Instanced Faceted Crystal Clusters)
  // ==========================================================================
  _buildTiberiumFields(state) {
    const fields = state.tiberiumFields || [];
    if (fields.length === 0) return;

    const greenList = [];
    const blueList = [];

    const craterRingGeo = new THREE.TorusGeometry(1.45, 0.36, 7, 14);
    craterRingGeo.rotateX(Math.PI / 2);
    const craterMat = this._makePBRMat('rock', 2, 1, {
      color: 0x454d46,
      roughness: 0.92,
      metalness: 0.1,
      normalScale: 1.2,
    });
    const coreGeo = new THREE.CircleGeometry(1.28, 14);
    coreGeo.rotateX(-Math.PI / 2);
    const shimmerGeo = new THREE.RingGeometry(0.6, 1.35, 16);
    shimmerGeo.rotateX(-Math.PI / 2);

    for (let fIdx = 0; fIdx < fields.length; fIdx++) {
      const field = fields[fIdx];
      const isBlue = !!field.blue;
      const fx = field.fissure?.x ?? field.x;
      const fz = field.fissure?.z ?? field.z;
      const fy = field.fissure?.y ?? this._heightAt(state, fx, fz);

      const fissureGroup = new THREE.Group();
      fissureGroup.position.set(fx, fy + 0.04, fz);

      const rim = new THREE.Mesh(craterRingGeo, craterMat);
      rim.scale.set(1, 0.45, 1);
      rim.receiveShadow = true;
      fissureGroup.add(rim);

      const coreMat = new THREE.MeshBasicMaterial({
        color: isBlue ? 0x38d0ff : 0x2cff70,
        transparent: true,
        opacity: 0.88,
      });
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.position.y = 0.06;
      fissureGroup.add(core);

      const shimmerMat = new THREE.MeshBasicMaterial({
        color: isBlue ? 0x6ce4ff : 0x62ff96,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const shimmer = new THREE.Mesh(shimmerGeo, shimmerMat);
      shimmer.position.y = 0.35;
      fissureGroup.add(shimmer);
      this._tibFissureRings.push({ mesh: shimmer, mat: shimmerMat, phase: fIdx * 1.37 });

      if (this._tibLights.length < 6) {
        const pt = new THREE.PointLight(isBlue ? 0x28b8ff : 0x22ff66, isBlue ? 4.4 : 3.4, 21, 1.7);
        pt.position.set(fx, fy + 2.2, fz);
        this.root.add(pt);
        this._tibLights.push({ light: pt, baseIntensity: pt.intensity, phase: fIdx * 1.1 });
      }

      this.root.add(fissureGroup);

      const crystals = field.crystals || [];
      for (let i = 0; i < crystals.length; i++) {
        const c = crystals[i];
        const entry = {
          crystal: c,
          x: c.x,
          y: c.y !== undefined ? c.y : this._heightAt(state, c.x, c.z),
          z: c.z,
          rot: c.rot ?? i * 2.39996,
          baseScale: c.scale ?? 1.0,
        };
        if (isBlue) blueList.push(entry);
        else greenList.push(entry);
      }
    }

    const clusterGeo = buildCrystalClusterGeometry();

    if (greenList.length > 0) {
      this._tibGreenMat = new THREE.MeshStandardMaterial({
        color: 0x1ee65c,
        emissive: 0x10a83d,
        emissiveIntensity: 0.85,
        roughness: 0.22,
        metalness: 0.18,
        envMapIntensity: 1.5,
      });
      this._tibGreenInst = new THREE.InstancedMesh(clusterGeo, this._tibGreenMat, greenList.length);
      this._tibGreenInst.castShadow = true;
      this._tibGreenInst.receiveShadow = true;
      this._tibGreenInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.root.add(this._tibGreenInst);
      this._tibGreenList = greenList;
    }

    if (blueList.length > 0) {
      this._tibBlueMat = new THREE.MeshStandardMaterial({
        color: 0x28b8ff,
        emissive: 0x1076e8,
        emissiveIntensity: 1.05,
        roughness: 0.18,
        metalness: 0.26,
        envMapIntensity: 1.7,
      });
      this._tibBlueInst = new THREE.InstancedMesh(clusterGeo.clone(), this._tibBlueMat, blueList.length);
      this._tibBlueInst.castShadow = true;
      this._tibBlueInst.receiveShadow = true;
      this._tibBlueInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.root.add(this._tibBlueInst);
      this._tibBlueList = blueList;
    }

    this._syncTiberiumMatrices();
  }

  _syncTiberiumMatrices() {
    const updateBatch = (inst, list) => {
      if (!inst || list.length === 0) return;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const c = item.crystal;
        const maxA = Math.max(1, c.maxAmount || 100);
        const frac = clamp((c.amount ?? maxA) / maxA, 0, 1);

        if (frac <= 0.01) {
          this._dummy.position.set(item.x, item.y - 5, item.z);
          this._dummy.scale.set(0.0001, 0.0001, 0.0001);
        } else {
          const s = item.baseScale * (0.32 + 0.78 * Math.pow(frac, 0.55));
          this._dummy.position.set(item.x, item.y - 0.05, item.z);
          this._dummy.rotation.set(0, item.rot, 0);
          this._dummy.scale.set(s, s * (0.85 + 0.3 * frac), s);
        }
        this._dummy.updateMatrix();
        inst.setMatrixAt(i, this._dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
    };

    updateBatch(this._tibGreenInst, this._tibGreenList);
    updateBatch(this._tibBlueInst, this._tibBlueList);
  }

  // ==========================================================================
  // 2. DESTRUCTIBLE STEEL-TRUSS BRIDGES & REPAIR HUTS (Full PBR + Dramatic Ruins)
  // ==========================================================================
  _buildBridges(state) {
    const bridges = state.bridges || [];
    if (bridges.length === 0) return;

    const steelMat = this._makePBRMat('steel', 2.0, 0.5, {
      color: 0xbac4ce,
      roughness: 0.44,
      metalness: 0.74,
      normalScale: 1.15,
      envMapIntensity: 1.35,
    });
    const steelPostMat = this._makePBRMat('steel', 0.45, 1.4, {
      color: 0xadb8c2,
      roughness: 0.46,
      metalness: 0.72,
      normalScale: 1.15,
      envMapIntensity: 1.3,
    });
    const darkSteelMat = this._makePBRMat('steel', 1.6, 0.4, {
      color: 0x727880,
      roughness: 0.54,
      metalness: 0.68,
      normalScale: 1.1,
      envMapIntensity: 1.15,
    });
    const charredSteelMat = this._makePBRMat('steel', 1.5, 0.5, {
      color: 0x3b3836,
      roughness: 0.74,
      metalness: 0.56,
      normalScale: 1.2,
    });
    const concreteMat = this._makePBRMat('concrete', 1.5, 1.5, {
      color: 0xc2bfb7,
      roughness: 0.86,
      metalness: 0.06,
      normalScale: 1.05,
    });
    const concreteCurbMat = this._makePBRMat('concrete', 0.45, 3.5, {
      color: 0xbab7b0,
      roughness: 0.86,
      metalness: 0.06,
      normalScale: 0.95,
    });
    const charredConcreteMat = this._makePBRMat('concrete', 1.2, 1.2, {
      color: 0x5c5853,
      roughness: 0.92,
      metalness: 0.05,
      normalScale: 1.15,
    });
    const hazardMat = new THREE.MeshStandardMaterial({
      color: 0xe6ab22,
      roughness: 0.48,
      metalness: 0.28,
    });
    const yellowLineMat = new THREE.MeshStandardMaterial({
      color: 0xecc03c,
      roughness: 0.74,
      metalness: 0.04,
    });
    const whiteLineMat = new THREE.MeshStandardMaterial({
      color: 0xd9dee3,
      roughness: 0.78,
      metalness: 0.04,
    });
    const charredAsphaltMat = this._makePBRMat('asphalt', 1.2, 1.4, {
      color: 0x444240,
      roughness: 0.92,
      metalness: 0.1,
      normalScale: 1.25,
    });
    const rebarMat = new THREE.MeshStandardMaterial({
      color: 0x3a2e28,
      roughness: 0.72,
      metalness: 0.65,
    });
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0x181614,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });

    for (const b of bridges) {
      let yaw = b.yaw || 0;
      const len = b.length || 22;
      const wid = b.width || 7.5;

      if (b.hutA && b.hutB) {
        const dx = b.hutB.x - b.hutA.x;
        const dz = b.hutB.z - b.hutA.z;
        const d = Math.hypot(dx, dz);
        if (d > 4) {
          yaw = Math.atan2(dx, dz);
        }
      }

      const bankY =
        b.hutA && b.hutB
          ? 0.5 * (this._heightAt(state, b.hutA.x, b.hutA.z) + this._heightAt(state, b.hutB.x, b.hutB.z))
          : this._heightAt(state, b.x, b.z);
      const by =
        b.y !== undefined
          ? b.y
          : Math.max(bankY, this._heightAt(state, b.x, b.z), (state.map?.waterLevel ?? -2) + 1.4);

      const bridgeRoot = new THREE.Group();
      bridgeRoot.position.set(b.x, by, b.z);
      bridgeRoot.rotation.y = yaw;
      this.root.add(bridgeRoot);

      // Per-bridge aspect-matched asphalt deck material
      const deckMat = this._makePBRMat('asphalt', Math.max(1, Math.round(wid / 5)), Math.max(2, Math.round(len / 5.5)), {
        color: 0xc2c4c6,
        roughness: 0.72,
        metalness: 0.06,
        normalScale: 1.0,
      });

      // --- INTACT BRIDGE ---
      const intactGroup = new THREE.Group();
      bridgeRoot.add(intactGroup);

      // Asphalt roadway deck slab + steel under-deck flange girders
      const deck = new THREE.Mesh(new THREE.BoxGeometry(wid, 0.52, len), deckMat);
      deck.position.y = -0.14;
      deck.castShadow = true;
      deck.receiveShadow = true;
      intactGroup.add(deck);

      // Steel under-deck longitudinal I-beams
      for (const bx of [-wid * 0.34, 0, wid * 0.34]) {
        const subBeam = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.45, len * 0.96), darkSteelMat);
        subBeam.position.set(bx, -0.58, 0);
        intactGroup.add(subBeam);
      }

      // Crisp painted yellow dashed center road stripes
      const dashCount = Math.max(4, Math.floor(len / 3.0));
      for (let i = 0; i < dashCount; i++) {
        const z = lerp(-len * 0.43, len * 0.43, dashCount === 1 ? 0.5 : i / (dashCount - 1));
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 1.45), yellowLineMat);
        dash.position.set(0, 0.135, z);
        dash.receiveShadow = true;
        intactGroup.add(dash);
      }

      // Crisp painted white outer lane shoulder stripes
      const halfW = wid * 0.5;
      for (const side of [-1, 1]) {
        const edgeLine = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.028, len * 0.96), whiteLineMat);
        edgeLine.position.set(side * (halfW - 0.88), 0.135, 0);
        edgeLine.receiveShadow = true;
        intactGroup.add(edgeLine);
      }

      // Raised concrete curbs + hazard guardrails + riveted steel Warren trusses
      const trussH = 2.75;
      const bays = Math.max(3, Math.round(len / 4.5));
      const bayLen = len / bays;

      for (const side of [-1, 1]) {
        const sx = side * (halfW - 0.25);

        // Concrete side curb
        const curb = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.64, len), concreteCurbMat);
        curb.position.set(sx, 0.22, 0);
        curb.castShadow = true;
        curb.receiveShadow = true;
        intactGroup.add(curb);

        // Lower riveted steel side plate girder
        const botChord = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.44, len * 0.98), steelMat);
        botChord.position.set(side * (halfW + 0.05), -0.1, 0);
        botChord.castShadow = true;
        intactGroup.add(botChord);

        // Top riveted steel chord
        const topChord = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, len * 0.92), steelMat);
        topChord.position.set(sx, trussH, 0);
        topChord.castShadow = true;
        intactGroup.add(topChord);

        // High-vis yellow hazard guardrail
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.2, len * 0.95), hazardMat);
        rail.position.set(side * (halfW - 0.56), 0.74, 0);
        intactGroup.add(rail);

        // Vertical posts, steel gusset plates & diagonal Warren braces
        for (let i = 0; i <= bays; i++) {
          const z = -len * 0.46 + (i / bays) * (len * 0.92);
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, trussH, 0.28), steelPostMat);
          post.position.set(sx, trussH * 0.5, z);
          post.castShadow = true;
          intactGroup.add(post);

          // Riveted gusset joint plate at top & base
          const gussetTop = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.48), darkSteelMat);
          gussetTop.position.set(sx, trussH - 0.14, z);
          intactGroup.add(gussetTop);

          if (i < bays) {
            const zMid = z + (len * 0.92) / (bays * 2);
            const diagLen = Math.hypot(bayLen * 0.92, trussH - 0.35);
            const diag = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, diagLen), darkSteelMat);
            diag.position.set(sx, trussH * 0.52, zMid);
            const tilt = Math.atan2(trussH - 0.35, bayLen * 0.92);
            diag.rotation.x = i % 2 === 0 ? tilt : -tilt;
            diag.castShadow = true;
            intactGroup.add(diag);
          }
        }
      }

      // Overhead portal cross-beams + diagonal corner knee braces
      const portals = Math.max(2, bays - 1);
      for (let i = 0; i < portals; i++) {
        const z = lerp(-len * 0.38, len * 0.38, portals === 1 ? 0.5 : i / (portals - 1));
        const beam = new THREE.Mesh(new THREE.BoxGeometry(wid - 0.28, 0.3, 0.34), steelMat);
        beam.position.set(0, trussH, z);
        beam.castShadow = true;
        intactGroup.add(beam);

        for (const side of [-1, 1]) {
          const knee = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.16, 0.18), darkSteelMat);
          knee.position.set(side * (halfW - 0.65), trussH - 0.38, z);
          knee.rotation.z = side * 0.72;
          intactGroup.add(knee);
        }
      }

      // Textured concrete river support piers, bolster caps & end abutments
      for (const zFrac of [-0.46, -0.18, 0.18, 0.46]) {
        const isEnd = Math.abs(zFrac) > 0.4;
        const pierW = isEnd ? wid + 0.9 : wid * 0.78;
        const pierD = isEnd ? 2.5 : 1.4;
        const pier = new THREE.Mesh(new THREE.BoxGeometry(pierW, 8.6, pierD), concreteMat);
        pier.position.set(0, -4.6, len * zFrac);
        pier.castShadow = true;
        pier.receiveShadow = true;
        intactGroup.add(pier);

        // Stepped concrete pier cap bolster right beneath girders
        const cap = new THREE.Mesh(new THREE.BoxGeometry(pierW + 0.35, 0.48, pierD + 0.32), concreteMat);
        cap.position.set(0, -0.62, len * zFrac);
        cap.receiveShadow = true;
        intactGroup.add(cap);
      }

      // --- COLLAPSED RUINS GROUP (Dramatic twisted steel girders + rubble stubs + rising smoke) ---
      const ruinedGroup = new THREE.Group();
      bridgeRoot.add(ruinedGroup);

      // Fractured mid-river concrete pier stumps sticking out of water
      for (const zFrac of [-0.18, 0.18]) {
        const stump = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.74, 5.2, 1.35), charredConcreteMat);
        stump.position.set(0, -4.6, len * zFrac);
        stump.rotation.z = zFrac * 0.14;
        stump.receiveShadow = true;
        ruinedGroup.add(stump);

        const capChunk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.9, 1), charredConcreteMat);
        capChunk.scale.set(1.6, 0.45, 0.9);
        capChunk.position.set(zFrac * 3.5, -2.05, len * zFrac);
        ruinedGroup.add(capChunk);
      }

      // Broken concrete abutments, plunging snapped decks, twisted girders & rebar at both ends
      for (const endSign of [-1, 1]) {
        const stub = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.85, 8.2, 2.7), charredConcreteMat);
        stub.position.set(0, -4.3, endSign * len * 0.46);
        stub.receiveShadow = true;
        ruinedGroup.add(stub);

        // Snapped sagging asphalt road slab plunging into the river
        const brokenSlab = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.95, 0.56, len * 0.34), charredAsphaltMat);
        brokenSlab.position.set(0, -1.68, endSign * len * 0.27);
        brokenSlab.rotation.x = endSign * 0.46;
        brokenSlab.rotation.z = endSign * 0.09;
        brokenSlab.castShadow = true;
        brokenSlab.receiveShadow = true;
        ruinedGroup.add(brokenSlab);

        // Torn yellow lane stripe stub on the sagging slab
        const tornDash = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 1.35), yellowLineMat);
        tornDash.position.set(0, -1.05, endSign * len * 0.33);
        tornDash.rotation.x = endSign * 0.46;
        ruinedGroup.add(tornDash);

        // Twisted broken riveted steel side girders & snapped truss posts on both sides
        for (const side of [-1, 1]) {
          const sx = side * (halfW - 0.35);
          const girder = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, len * 0.38), charredSteelMat);
          girder.position.set(sx, -0.45 + side * 0.28, endSign * len * 0.22);
          girder.rotation.x = endSign * (0.52 + side * 0.14);
          girder.rotation.y = side * endSign * 0.22;
          girder.rotation.z = side * 0.18;
          girder.castShadow = true;
          ruinedGroup.add(girder);

          // Bent snapped vertical post still anchored to the abutment
          const snappedPost = new THREE.Mesh(new THREE.BoxGeometry(0.26, 2.2, 0.26), darkSteelMat);
          snappedPost.position.set(sx, 0.82, endSign * len * 0.43);
          snappedPost.rotation.x = -endSign * 0.32;
          snappedPost.rotation.z = side * 0.18;
          snappedPost.castShadow = true;
          ruinedGroup.add(snappedPost);
        }

        // Twisted dangling overhead cross-beam
        const bentBeam = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.72, 0.26, 0.3), charredSteelMat);
        bentBeam.position.set(endSign * 0.6, 0.45, endSign * len * 0.35);
        bentBeam.rotation.set(endSign * 0.35, endSign * 0.28, -endSign * 0.42);
        bentBeam.castShadow = true;
        ruinedGroup.add(bentBeam);

        // Jagged concrete rubble chunks & protruding steel rebar along snapped deck edge
        for (let k = 0; k < 4; k++) {
          const rx = lerp(-halfW * 0.72, halfW * 0.72, k / 3);
          const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45 + (k % 2) * 0.18, 0), charredConcreteMat);
          chunk.scale.set(1.2, 0.65, 1.1);
          chunk.position.set(rx, -0.15, endSign * len * 0.39);
          ruinedGroup.add(chunk);

          const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 1.55, 5), rebarMat);
          rod.position.set(rx, -0.25, endSign * len * 0.35);
          rod.rotation.x = Math.PI * 0.5 + endSign * (0.25 + (k % 2) * 0.18);
          rod.rotation.z = (k - 1.5) * 0.22;
          ruinedGroup.add(rod);
        }
      }

      // Rising animated dark smoke plumes over the destroyed bridge gap
      const smokePuffs = [];
      const puffGeo = new THREE.DodecahedronGeometry(1.05, 1);
      for (let i = 0; i < 6; i++) {
        const puff = new THREE.Mesh(puffGeo, smokeMat.clone());
        const bxOff = ((i % 3) - 1) * (wid * 0.24);
        const bzOff = (i < 3 ? -1 : 1) * len * 0.16;
        puff.position.set(bxOff, -0.4, bzOff);
        ruinedGroup.add(puff);
        smokePuffs.push({ mesh: puff, baseX: bxOff, baseZ: bzOff, phase: i * 0.63 });
      }

      // --- TWO BRIDGE REPAIR HUTS (hutA & hutB) with Glowing Warning Beacons ---
      const hutBeacons = [];
      const huts = [b.hutA, b.hutB].filter(Boolean);
      const { halo } = this._getLampTextures();

      for (const h of huts) {
        const hy = this._heightAt(state, h.x, h.z);
        const hutGroup = new THREE.Group();
        hutGroup.position.set(h.x, hy, h.z);
        hutGroup.rotation.y = yaw;

        // Concrete control booth body
        const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.95, 2.2), concreteMat);
        body.position.y = 0.975;
        body.castShadow = true;
        body.receiveShadow = true;
        hutGroup.add(body);

        // Riveted sloped steel roof overhang
        const roof = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.26, 2.55), steelMat);
        roof.position.y = 2.04;
        roof.rotation.z = 0.08;
        roof.castShadow = true;
        hutGroup.add(roof);

        // Recessed steel service door + side electrical conduit box
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.48, 0.08), darkSteelMat);
        door.position.set(0, 0.82, 1.11);
        hutGroup.add(door);

        const conduit = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.22), darkSteelMat);
        conduit.position.set(1.26, 1.15, 0);
        hutGroup.add(conduit);

        // Yellow safety hazard bumper band
        const trim = new THREE.Mesh(new THREE.BoxGeometry(2.48, 0.24, 2.28), hazardMat);
        trim.position.y = 0.26;
        hutGroup.add(trim);

        // Beacon mast pedestal + glowing warning dome + additive halo glow
        const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.34, 8), darkSteelMat);
        pedestal.position.set(0, 2.28, 0);
        hutGroup.add(pedestal);

        const beaconMat = new THREE.MeshBasicMaterial({ color: 0x38ff80 });
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), beaconMat);
        beacon.position.set(0, 2.58, 0);
        hutGroup.add(beacon);

        const haloMat = new THREE.MeshBasicMaterial({
          map: halo || null,
          color: 0x38ff80,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        });
        const haloMesh = new THREE.Mesh(new THREE.SphereGeometry(0.76, 10, 8), haloMat);
        haloMesh.position.set(0, 2.58, 0);
        hutGroup.add(haloMesh);

        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xffaa22,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const alertRing = new THREE.Mesh(new THREE.RingGeometry(1.45, 2.0, 24), ringMat);
        alertRing.rotation.x = -Math.PI / 2;
        alertRing.position.y = 0.16;
        hutGroup.add(alertRing);

        this.root.add(hutGroup);
        hutBeacons.push({ beacon, beaconMat, haloMesh, haloMat, alertRing, ringMat });
      }

      const entry = {
        bridge: b,
        intactGroup,
        ruinedGroup,
        hutBeacons,
        smokePuffs,
        destroyed: !!b.destroyed,
      };
      this._setBridgeState(entry, !!b.destroyed);
      this._bridgeEntries.set(b.id, entry);
    }
  }

  _setBridgeState(entry, destroyed) {
    entry.destroyed = destroyed;
    entry.intactGroup.visible = !destroyed;
    entry.ruinedGroup.visible = destroyed;
    for (const hb of entry.hutBeacons) {
      const hex = destroyed ? 0xff9a18 : 0x34f078;
      hb.beaconMat.color.setHex(hex);
      hb.haloMat.color.setHex(hex);
      hb.haloMat.opacity = destroyed ? 0.85 : 0.42;
      hb.haloMesh.scale.setScalar(destroyed ? 1.25 : 0.92);
      hb.beacon.scale.setScalar(1.0);
      hb.ringMat.opacity = destroyed ? 0.8 : 0.0;
    }
  }

  // ==========================================================================
  // 3. URBAN GARRISONABLE BUILDINGS (Real Facade PBR, Rooftops, Bunkers & Ruins)
  // ==========================================================================
  _buildGarrisons(state) {
    const garrisons = state.garrisons || [];
    if (garrisons.length === 0) return;

    const rebarMat = new THREE.MeshStandardMaterial({
      color: 0x3b302a,
      roughness: 0.72,
      metalness: 0.68,
    });
    const darkGrillMat = new THREE.MeshStandardMaterial({
      color: 0x161a1e,
      roughness: 0.75,
      metalness: 0.35,
    });
    const awningFabricMat = new THREE.MeshStandardMaterial({
      color: 0x26323d,
      roughness: 0.78,
      metalness: 0.15,
    });
    const sandbagMat = this._makePBRMat('rock', 1.4, 1.4, {
      color: 0xbda782,
      roughness: 0.94,
      metalness: 0.02,
      normalScale: 0.55,
    });

    // Helper: add 4 crisp concrete rooftop parapet walls around a recessed roof deck
    const addParapetRoof = (group, w, d, topY, parapetH, parapetT, concMat, roofMat) => {
      // Recessed tar/concrete roof slab
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w - parapetT * 1.4, 0.14, d - parapetT * 1.4), roofMat);
      slab.position.y = topY + 0.02;
      slab.receiveShadow = true;
      group.add(slab);

      const frontBack = new THREE.BoxGeometry(w + 0.06, parapetH, parapetT);
      for (const sz of [-1, 1]) {
        const wall = new THREE.Mesh(frontBack, concMat);
        wall.position.set(0, topY + parapetH * 0.5, sz * (d * 0.5 - parapetT * 0.45));
        wall.castShadow = true;
        wall.receiveShadow = true;
        group.add(wall);
      }
      const leftRight = new THREE.BoxGeometry(parapetT, parapetH, d - parapetT * 1.4);
      for (const sx of [-1, 1]) {
        const wall = new THREE.Mesh(leftRight, concMat);
        wall.position.set(sx * (w * 0.5 - parapetT * 0.45), topY + parapetH * 0.5, 0);
        wall.castShadow = true;
        wall.receiveShadow = true;
        group.add(wall);
      }
    };

    // Helper: add realistic rooftop HVAC unit (steel box + dark fan vent + exhaust duct)
    const addHvacUnit = (group, x, y, z, scale, steelMat) => {
      const hvac = new THREE.Group();
      hvac.position.set(x, y, z);

      const casing = new THREE.Mesh(new THREE.BoxGeometry(1.1 * scale, 0.58 * scale, 0.85 * scale), steelMat);
      casing.position.y = 0.29 * scale;
      casing.castShadow = true;
      casing.receiveShadow = true;
      hvac.add(casing);

      const fanRing = new THREE.Mesh(new THREE.CylinderGeometry(0.28 * scale, 0.28 * scale, 0.08 * scale, 10), darkGrillMat);
      fanRing.position.set(-0.2 * scale, 0.6 * scale, 0);
      hvac.add(fanRing);

      const ventLouver = new THREE.Mesh(new THREE.BoxGeometry(0.32 * scale, 0.34 * scale, 0.62 * scale), darkGrillMat);
      ventLouver.position.set(0.45 * scale, 0.3 * scale, 0);
      hvac.add(ventLouver);

      const duct = new THREE.Mesh(new THREE.BoxGeometry(0.28 * scale, 0.22 * scale, 0.55 * scale), steelMat);
      duct.position.set(0.22 * scale, 0.14 * scale, 0.52 * scale);
      hvac.add(duct);

      group.add(hvac);
    };

    // Helper: add projecting steel & canopy entry awning + dark doorway recess
    const addEntryAwning = (group, w, d, steelMat) => {
      const doorW = Math.min(1.65, w * 0.38);
      const door = new THREE.Mesh(new THREE.BoxGeometry(doorW, 1.38, 0.12), darkGrillMat);
      door.position.set(0, 0.72, d * 0.5 + 0.02);
      group.add(door);

      const awning = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.65, 0.14, 0.88), awningFabricMat);
      awning.position.set(0, 1.54, d * 0.5 + 0.44);
      awning.rotation.x = 0.14;
      awning.castShadow = true;
      group.add(awning);

      const awningRim = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.7, 0.07, 0.08), steelMat);
      awningRim.position.set(0, 1.48, d * 0.5 + 0.88);
      group.add(awningRim);

      // Twin steel awning support columns
      for (const sx of [-1, 1]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 1.48, 6), steelMat);
        col.position.set(sx * (doorW * 0.5 + 0.22), 0.74, d * 0.5 + 0.8);
        group.add(col);
      }
    };

    // Helper: add recessed framed glowing garrison window bays on building facades
    const addGarrisonWindowBays = (group, w, d, yBase, floorH, floors, windowMat, frameMat) => {
      const bayGeoZ = new THREE.BoxGeometry(w * 0.22, floorH * 0.44, 0.09);
      const sillGeoZ = new THREE.BoxGeometry(w * 0.25, 0.08, 0.15);
      const bayGeoX = new THREE.BoxGeometry(0.09, floorH * 0.44, d * 0.22);
      const sillGeoX = new THREE.BoxGeometry(0.15, 0.08, d * 0.25);

      for (let f = 0; f < floors; f++) {
        const fy = yBase + (f + 0.52) * floorH;
        // Front & Back recessed window lights (2 tactical bays per floor)
        for (const sz of [-1, 1]) {
          for (const bx of [-0.26, 0.26]) {
            const pane = new THREE.Mesh(bayGeoZ, windowMat);
            pane.position.set(bx * w, fy, sz * (d * 0.5 + 0.025));
            group.add(pane);

            const sill = new THREE.Mesh(sillGeoZ, frameMat);
            sill.position.set(bx * w, fy - floorH * 0.25, sz * (d * 0.5 + 0.055));
            group.add(sill);
          }
        }
        // Left & Right recessed window lights
        for (const sx of [-1, 1]) {
          for (const bz of [-0.26, 0.26]) {
            const pane = new THREE.Mesh(bayGeoX, windowMat);
            pane.position.set(sx * (w * 0.5 + 0.025), fy, bz * d);
            group.add(pane);

            const sill = new THREE.Mesh(sillGeoX, frameMat);
            sill.position.set(sx * (w * 0.5 + 0.055), fy - floorH * 0.25, bz * d);
            group.add(sill);
          }
        }
      }
    };

    for (let idx = 0; idx < garrisons.length; idx++) {
      const g = garrisons[idx];
      const gy = g.y !== undefined ? g.y : this._heightAt(state, g.x, g.z);
      const style = g.urbanStyle ?? idx % 3;
      const r = g.radius || 3.2;

      const root = new THREE.Group();
      root.position.set(g.x, gy, g.z);
      root.rotation.y = g.yaw ?? (idx * 1.17) % (Math.PI * 2);
      this.root.add(root);

      const intactGroup = new THREE.Group();
      root.add(intactGroup);

      // Per-garrison PBR materials so individual buildings darken/scorch independently when damaged!
      const damageMats = [];
      const regDamageMat = (mat, baseHex) => {
        damageMats.push({ mat, base: new THREE.Color(baseHex) });
        return mat;
      };

      const concBaseHex = 0xd0cdc5;
      const concMat = regDamageMat(
        this._makePBRMat('concrete', 1.2, 1.2, { color: concBaseHex, roughness: 0.86, metalness: 0.06, normalScale: 1.05 }),
        concBaseHex
      );
      const roofTarMat = regDamageMat(
        this._makePBRMat('asphalt', 1.2, 1.2, { color: 0x626468, roughness: 0.92, metalness: 0.05, normalScale: 0.7 }),
        0x626468
      );
      const steelMat = regDamageMat(
        this._makePBRMat('steel', 1.2, 1.2, { color: 0xa2acb4, roughness: 0.5, metalness: 0.68, normalScale: 1.1, envMapIntensity: 1.2 }),
        0xa2acb4
      );

      // Recessed glowing garrison windows (dark reflective glass when empty, vibrant team glow when occupied)
      const windowMat = new THREE.MeshStandardMaterial({
        color: 0x16202a,
        emissive: 0x081018,
        emissiveIntensity: 0.35,
        roughness: 0.16,
        metalness: 0.78,
        envMapIntensity: 1.4,
      });
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0x6a7888 });
      const squadLights = [];
      let smokeBaseY = 3.2;

      if (style === 0 || style === 'office' || style === 'tower') {
        // --- MULTI-STORY URBAN OFFICE TOWER (facade_albedo/normal 4x4 window grid per face) ---
        const w = r * 1.42;
        const plinthH = 1.65;
        const bodyH = r * 1.95;
        const totalH = plinthH + bodyH;
        smokeBaseY = totalH * 0.78;

        // Ground-floor reinforced concrete lobby plinth
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, plinthH, w + 0.18), concMat);
        plinth.position.y = plinthH * 0.5;
        plinth.castShadow = true;
        plinth.receiveShadow = true;
        intactGroup.add(plinth);

        // Projecting lobby cornice ledge
        const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.36, 0.22, w + 0.36), concMat);
        cornice.position.y = plinthH + 0.08;
        cornice.castShadow = true;
        intactGroup.add(cornice);

        // Entry awning + lobby doorway
        addEntryAwning(intactGroup, w, w + 0.18, steelMat);

        // Main 4-story facade tower using real facade_albedo/normal.webp (4 bays x 4 floors = 0.5 x 0.5 of 8x8 atlas)
        const facadeTint = idx % 2 === 0 ? 0xe4e0d8 : 0xd4dce2;
        const facadeMat = regDamageMat(
          this._makePBRMat('facade', 0.5, 0.5, {
            color: facadeTint,
            roughness: 0.72,
            metalness: 0.14,
            normalScale: 1.25,
            envMapIntensity: 1.05,
          }),
          facadeTint
        );
        const towerMats = [facadeMat, facadeMat, roofTarMat, concMat, facadeMat, facadeMat];
        const main = new THREE.Mesh(new THREE.BoxGeometry(w, bodyH, w), towerMats);
        main.position.y = plinthH + bodyH * 0.5;
        main.castShadow = true;
        main.receiveShadow = true;
        intactGroup.add(main);

        // Crisp concrete corner pilasters framing the facade
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const pilaster = new THREE.Mesh(new THREE.BoxGeometry(0.32, bodyH + 0.12, 0.32), concMat);
            pilaster.position.set(sx * (w * 0.5 - 0.04), plinthH + bodyH * 0.5, sz * (w * 0.5 - 0.04));
            intactGroup.add(pilaster);
          }
        }

        // Recessed glowing garrison window lights aligned to upper 3 floors
        addGarrisonWindowBays(intactGroup, w, w, plinthH + bodyH * 0.08, bodyH * 0.28, 3, windowMat, steelMat);

        // Crisp rooftop concrete parapets
        addParapetRoof(intactGroup, w, w, totalH, 0.44, 0.26, concMat, roofTarMat);

        // Stepped mechanical penthouse + HVAC units + radio mast
        const pentW = w * 0.46;
        const pentH = 1.15;
        const pent = new THREE.Mesh(new THREE.BoxGeometry(pentW, pentH, pentW), concMat);
        pent.position.set(-w * 0.15, totalH + pentH * 0.5, -w * 0.14);
        pent.castShadow = true;
        intactGroup.add(pent);

        const pentCap = new THREE.Mesh(new THREE.BoxGeometry(pentW + 0.14, 0.12, pentW + 0.14), steelMat);
        pentCap.position.set(-w * 0.15, totalH + pentH + 0.06, -w * 0.14);
        intactGroup.add(pentCap);

        addHvacUnit(intactGroup, w * 0.22, totalH + 0.08, w * 0.14, 0.92, steelMat);
        addHvacUnit(intactGroup, w * 0.22, totalH + 0.08, -w * 0.22, 0.72, steelMat);

        // Tall tactical radio mast with crossbars & glowing beacon
        const mastBaseY = totalH + pentH + 0.12;
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.085, 2.75, 6), steelMat);
        mast.position.set(-w * 0.15, mastBaseY + 1.37, -w * 0.14);
        intactGroup.add(mast);

        for (const cy of [0.85, 1.65]) {
          const cross = new THREE.Mesh(new THREE.BoxGeometry(0.95 - cy * 0.22, 0.05, 0.05), steelMat);
          cross.position.set(-w * 0.15, mastBaseY + cy, -w * 0.14);
          intactGroup.add(cross);
        }

        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), beaconMat);
        beacon.position.set(-w * 0.15, mastBaseY + 2.82, -w * 0.14);
        intactGroup.add(beacon);

        // 3 rooftop squad pip lights along front parapet
        for (let s = 0; s < 3; s++) {
          const pipMat = new THREE.MeshBasicMaterial({ color: 0x2a323a });
          const pip = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.46), pipMat);
          pip.position.set((s - 1) * 0.88, totalH + 0.56, w * 0.44);
          intactGroup.add(pip);
          squadLights.push(pipMat);
        }
      } else if (style === 'apartment') {
        // --- 3-STORY URBAN APARTMENT BLOCK (facade_albedo/normal 4x3 & 3x3 grid) ---
        const w = r * 1.64;
        const d = r * 1.24;
        const plinthH = 1.25;
        const bodyH = r * 1.42;
        const totalH = plinthH + bodyH;
        smokeBaseY = totalH * 0.76;

        const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, plinthH, d + 0.14), concMat);
        plinth.position.y = plinthH * 0.5;
        plinth.castShadow = true;
        plinth.receiveShadow = true;
        intactGroup.add(plinth);

        addEntryAwning(intactGroup, w, d + 0.14, steelMat);

        const facadeTint = 0xddd6ca;
        const facadeWideMat = regDamageMat(
          this._makePBRMat('facade', 0.5, 0.375, {
            color: facadeTint,
            roughness: 0.76,
            metalness: 0.12,
            normalScale: 1.2,
          }),
          facadeTint
        );
        const facadeSideMat = regDamageMat(
          this._makePBRMat('facade', 0.375, 0.375, {
            color: facadeTint,
            roughness: 0.76,
            metalness: 0.12,
            normalScale: 1.2,
          }),
          facadeTint
        );
        const aptMats = [facadeSideMat, facadeSideMat, roofTarMat, concMat, facadeWideMat, facadeWideMat];
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, bodyH, d), aptMats);
        body.position.y = plinthH + bodyH * 0.5;
        body.castShadow = true;
        body.receiveShadow = true;
        intactGroup.add(body);

        // Recessed glowing garrison windows (2 main upper residential stories)
        addGarrisonWindowBays(intactGroup, w, d, plinthH + bodyH * 0.1, bodyH * 0.42, 2, windowMat, steelMat);

        // Rooftop concrete parapets + stairwell bulkhead + HVAC + radio mast
        addParapetRoof(intactGroup, w, d, totalH, 0.4, 0.24, concMat, roofTarMat);

        const bulkhead = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.95, 1.3), concMat);
        bulkhead.position.set(-w * 0.22, totalH + 0.48, -d * 0.12);
        bulkhead.castShadow = true;
        intactGroup.add(bulkhead);

        addHvacUnit(intactGroup, w * 0.2, totalH + 0.08, 0.05, 0.85, steelMat);

        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.07, 2.2, 6), steelMat);
        mast.position.set(-w * 0.22, totalH + 2.05, -d * 0.12);
        intactGroup.add(mast);

        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), beaconMat);
        beacon.position.set(-w * 0.22, totalH + 3.2, -d * 0.12);
        intactGroup.add(beacon);

        for (let s = 0; s < 3; s++) {
          const pipMat = new THREE.MeshBasicMaterial({ color: 0x2a323a });
          const pip = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, 0.45), pipMat);
          pip.position.set((s - 1) * 0.9, totalH + 0.52, d * 0.42);
          intactGroup.add(pip);
          squadLights.push(pipMat);
        }
      } else if (style === 1 || style === 'warehouse') {
        // --- INDUSTRIAL CONCRETE & RIVETED STEEL WAREHOUSE ---
        const w = r * 1.82;
        const d = r * 1.38;
        const h = r * 1.24;
        smokeBaseY = h * 0.85;

        // Lower precast concrete hull + upper riveted steel cladding
        const lowerH = h * 0.54;
        const upperH = h * 0.46;

        const lower = new THREE.Mesh(new THREE.BoxGeometry(w, lowerH, d), concMat);
        lower.position.y = lowerH * 0.5;
        lower.castShadow = true;
        lower.receiveShadow = true;
        intactGroup.add(lower);

        const upperSteelMat = regDamageMat(
          this._makePBRMat('steel', 2.5, 0.75, {
            color: 0xaab4bc,
            roughness: 0.52,
            metalness: 0.65,
            normalScale: 1.15,
          }),
          0xaab4bc
        );
        const upper = new THREE.Mesh(new THREE.BoxGeometry(w - 0.06, upperH, d - 0.06), upperSteelMat);
        upper.position.y = lowerH + upperH * 0.5;
        upper.castShadow = true;
        upper.receiveShadow = true;
        intactGroup.add(upper);

        // Exterior structural steel I-columns
        for (const sz of [-1, 1]) {
          for (let c = -1; c <= 1; c++) {
            const col = new THREE.Mesh(new THREE.BoxGeometry(0.24, h + 0.1, 0.24), steelMat);
            col.position.set(c * w * 0.36, h * 0.5, sz * (d * 0.5 + 0.04));
            col.castShadow = true;
            intactGroup.add(col);
          }
        }

        // Loading dock bay door + steel rain awning
        const bayDoor = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.9, 0.12), darkGrillMat);
        bayDoor.position.set(0, 0.96, d * 0.5 + 0.04);
        intactGroup.add(bayDoor);

        const bayAwning = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.14, 0.95), steelMat);
        bayAwning.position.set(0, 2.08, d * 0.5 + 0.48);
        bayAwning.rotation.x = 0.16;
        bayAwning.castShadow = true;
        intactGroup.add(bayAwning);

        // Recessed clerestory glowing garrison windows along upper steel walls
        const winFront = new THREE.Mesh(new THREE.BoxGeometry(w * 0.78, 0.52, d + 0.06), windowMat);
        winFront.position.y = lowerH + upperH * 0.5;
        intactGroup.add(winFront);

        const winSide = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, 0.52, d * 0.72), windowMat);
        winSide.position.y = lowerH + upperH * 0.5;
        intactGroup.add(winSide);

        // Rooftop parapet + steel roof deck + twin industrial HVAC exhausts + radio mast
        addParapetRoof(intactGroup, w, d, h, 0.36, 0.22, concMat, steelMat);
        addHvacUnit(intactGroup, -w * 0.24, h + 0.08, 0, 1.0, steelMat);
        addHvacUnit(intactGroup, w * 0.24, h + 0.08, 0, 0.95, steelMat);

        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.075, 2.1, 6), steelMat);
        mast.position.set(0, h + 1.15, -d * 0.2);
        intactGroup.add(mast);

        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), beaconMat);
        beacon.position.set(0, h + 2.28, -d * 0.2);
        intactGroup.add(beacon);

        for (let s = 0; s < 3; s++) {
          const pipMat = new THREE.MeshBasicMaterial({ color: 0x2a323a });
          const pip = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.46), pipMat);
          pip.position.set((s - 1) * 0.92, h + 0.48, d * 0.42);
          intactGroup.add(pip);
          squadLights.push(pipMat);
        }
      } else {
        // --- FORTIFIED CONCRETE MILITARY BUNKER (Concrete PBR + Riveted Steel Slits & Cupola + Sandbag Rim) ---
        smokeBaseY = 2.6;
        const bunkerConcMat = regDamageMat(
          this._makePBRMat('concrete', 3.0, 1.0, {
            color: 0xa4a29a,
            roughness: 0.88,
            metalness: 0.08,
            normalScale: 1.2,
          }),
          0xa4a29a
        );
        const bunkerSteelMat = regDamageMat(
          this._makePBRMat('steel', 2.0, 0.8, {
            color: 0x828b94,
            roughness: 0.46,
            metalness: 0.74,
            normalScale: 1.2,
            envMapIntensity: 1.3,
          }),
          0x828b94
        );

        // Heavy sloped octagonal concrete main hull
        const base = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.98, r * 1.18, 2.15, 8), bunkerConcMat);
        base.position.y = 1.075;
        base.castShadow = true;
        base.receiveShadow = true;
        intactGroup.add(base);

        // Thick overhanging concrete roof slab cap
        const roofCap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.94, r * 1.06, 0.44, 8), bunkerConcMat);
        roofCap.position.y = 2.34;
        roofCap.castShadow = true;
        roofCap.receiveShadow = true;
        intactGroup.add(roofCap);

        // Riveted steel armored firing-slit embrasure band + glowing team-colored interior firing slits
        const slits = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.99, r * 1.02, 0.42, 8), windowMat);
        slits.position.y = 1.56;
        intactGroup.add(slits);

        // Heavy riveted steel brow shields & corner armor buttresses framing the firing slits
        const steelBrow = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.04, r * 1.08, 0.22, 8), bunkerSteelMat);
        steelBrow.position.y = 1.88;
        steelBrow.castShadow = true;
        intactGroup.add(steelBrow);

        const steelSill = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.06, r * 1.09, 0.18, 8), bunkerSteelMat);
        steelSill.position.y = 1.26;
        intactGroup.add(steelSill);

        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2 + Math.PI / 8;
          const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.62, 0.34), bunkerSteelMat);
          mullion.position.set(Math.sin(ang) * r * 1.02, 1.56, Math.cos(ang) * r * 1.02);
          mullion.rotation.y = ang;
          intactGroup.add(mullion);
        }

        // Armored riveted steel cupola hatch + bolted lid + comms whip antenna
        const cupola = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.48, r * 0.62, 0.68, 8), bunkerSteelMat);
        cupola.position.y = 2.86;
        cupola.castShadow = true;
        intactGroup.add(cupola);

        const hatchLid = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.36, r * 0.4, 0.16, 10), bunkerSteelMat);
        hatchLid.position.y = 3.24;
        hatchLid.castShadow = true;
        intactGroup.add(hatchLid);

        const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.04, 1.55, 5), steelMat);
        antenna.position.set(r * 0.34, 3.45, -r * 0.2);
        intactGroup.add(antenna);

        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), beaconMat);
        beacon.position.y = 3.55;
        intactGroup.add(beacon);

        // Protective 2-course sandbag rim ringing the concrete bunker foundation
        const bagGeo = new THREE.BoxGeometry(0.82, 0.32, 0.46);
        const bagCount = 14;
        for (let layer = 0; layer < 2; layer++) {
          const ringR = r * 1.24 - layer * 0.05;
          for (let i = 0; i < bagCount; i++) {
            const ang = ((i + layer * 0.5) / bagCount) * Math.PI * 2;
            const bag = new THREE.Mesh(bagGeo, sandbagMat);
            bag.position.set(Math.cos(ang) * ringR, 0.16 + layer * 0.28, Math.sin(ang) * ringR);
            bag.rotation.y = -ang + Math.PI * 0.5;
            bag.castShadow = true;
            bag.receiveShadow = true;
            intactGroup.add(bag);
          }
        }

        for (let s = 0; s < 3; s++) {
          const pipMat = new THREE.MeshBasicMaterial({ color: 0x2a323a });
          const pip = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.22, 0.38), pipMat);
          const ang = (s - 1) * 0.55;
          pip.position.set(Math.sin(ang) * r * 0.72, 2.62, Math.cos(ang) * r * 0.72);
          intactGroup.add(pip);
          squadLights.push(pipMat);
        }
      }

      // Damage dark smoke puffs (hidden until HP < 55%)
      const smokePuffs = [];
      const puffGeo = new THREE.DodecahedronGeometry(0.68, 1);
      for (let i = 0; i < 4; i++) {
        const pm = new THREE.MeshBasicMaterial({
          color: 0x181513,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const puff = new THREE.Mesh(puffGeo, pm);
        puff.visible = false;
        intactGroup.add(puff);
        smokePuffs.push({
          mesh: puff,
          mat: pm,
          phase: i * 0.88,
          ox: (i - 1.5) * 0.72,
          oz: (i % 2 === 0 ? -1 : 1) * 0.55,
          baseY: smokeBaseY,
        });
      }

      // --- COLLAPSED CONCRETE RUBBLE & REBAR RUIN PILE (shown when destroyed) ---
      const rubbleGroup = new THREE.Group();
      rubbleGroup.visible = false;

      const charredRubbleMat = this._makePBRMat('rock', 2.0, 2.0, {
        color: 0x5c5750,
        roughness: 0.95,
        metalness: 0.04,
        normalScale: 1.3,
      });
      const charredSlabMat = this._makePBRMat('concrete', 1.2, 1.2, {
        color: 0x625e58,
        roughness: 0.92,
        metalness: 0.06,
        normalScale: 1.2,
      });
      const charredGirderMat = this._makePBRMat('steel', 1.4, 0.4, {
        color: 0x3e3a38,
        roughness: 0.72,
        metalness: 0.62,
        normalScale: 1.15,
      });

      // Central shattered concrete rubble mound
      const moundGeo = applyTriplanarUVs(new THREE.DodecahedronGeometry(r * 0.98, 1), 0.55);
      const mound = new THREE.Mesh(moundGeo, charredRubbleMat);
      mound.scale.set(1.24, 0.42, 1.18);
      mound.position.y = 0.34;
      mound.castShadow = true;
      mound.receiveShadow = true;
      rubbleGroup.add(mound);

      // Broken tilted concrete wall & floor slabs
      const slabs = [
        { w: r * 0.95, h: 0.32, d: r * 0.68, x: 0.55, y: 0.62, z: -0.25, rx: 0.32, ry: 0.58, rz: -0.28 },
        { w: r * 0.82, h: 0.28, d: r * 0.55, x: -0.72, y: 0.54, z: 0.38, rx: -0.26, ry: -0.72, rz: 0.36 },
        { w: 0.36, h: r * 0.62, d: r * 0.85, x: -r * 0.52, y: r * 0.28, z: -r * 0.42, rx: 0.08, ry: 0.18, rz: 0.16 },
      ];
      for (const sl of slabs) {
        const slab = new THREE.Mesh(new THREE.BoxGeometry(sl.w, sl.h, sl.d), charredSlabMat);
        slab.position.set(sl.x, sl.y, sl.z);
        slab.rotation.set(sl.rx, sl.ry, sl.rz);
        slab.castShadow = true;
        slab.receiveShadow = true;
        rubbleGroup.add(slab);
      }

      // Snapped twisted steel girder jutting from rubble
      const twistedBeam = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.26, r * 1.15), charredGirderMat);
      twistedBeam.position.set(0.32, 0.86, 0.18);
      twistedBeam.rotation.set(-0.48, 0.65, 0.25);
      twistedBeam.castShadow = true;
      rubbleGroup.add(twistedBeam);

      // Protruding bent steel rebar rods
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2 + 0.4;
        const distR = r * (0.28 + (k % 3) * 0.18);
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 1.35 + (k % 2) * 0.45, 5), rebarMat);
        rod.position.set(Math.cos(a) * distR, 0.72 + (k % 2) * 0.22, Math.sin(a) * distR);
        rod.rotation.set((k % 2 === 0 ? 1 : -1) * 0.45, a, 0.38);
        rubbleGroup.add(rod);
      }

      // Scattered satellite concrete debris blocks
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + 0.8;
        const blk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.38 + (k % 2) * 0.14, 0), charredSlabMat);
        blk.scale.set(1.25, 0.55, 0.95);
        blk.position.set(Math.cos(a) * r * 1.05, 0.18, Math.sin(a) * r * 1.05);
        blk.receiveShadow = true;
        rubbleGroup.add(blk);
      }

      root.add(rubbleGroup);

      this._garrisonEntries.set(g.id, {
        garrison: g,
        intactGroup,
        rubbleGroup,
        windowMat,
        beaconMat,
        squadLights,
        smokePuffs,
        damageMats,
        lastOwner: undefined,
        lastSquadCount: -1,
        lastDead: false,
        lastScorchStep: -1,
      });
    }
  }

  // ==========================================================================
  // 4. CAPTURABLE TIBERIUM SPIKES (PBR Concrete Pad + Steel Derrick + Pumping Arm)
  // ==========================================================================
  _buildSpikes(state) {
    const spikes = state.spikes || [];
    if (spikes.length === 0) return;

    const padMat = this._makePBRMat('concrete', 1.6, 1.6, {
      color: 0xa8a8a4,
      roughness: 0.84,
      metalness: 0.12,
      normalScale: 1.0,
    });
    const steelMat = this._makePBRMat('steel', 1.4, 2.2, {
      color: 0x9aa4ae,
      roughness: 0.44,
      metalness: 0.76,
      normalScale: 1.15,
      envMapIntensity: 1.35,
    });
    const darkMat = this._makePBRMat('steel', 1.2, 1.2, {
      color: 0x565d64,
      roughness: 0.52,
      metalness: 0.68,
      normalScale: 1.1,
    });
    const tibPipeMat = new THREE.MeshStandardMaterial({
      color: 0x22ff66,
      emissive: 0x18cc4c,
      emissiveIntensity: 0.95,
      roughness: 0.22,
      metalness: 0.2,
    });

    for (let idx = 0; idx < spikes.length; idx++) {
      const sp = spikes[idx];
      const sy = sp.y !== undefined ? sp.y : this._heightAt(state, sp.x, sp.z);

      const group = new THREE.Group();
      group.position.set(sp.x, sy, sp.z);
      this.root.add(group);

      const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.55, 0.45, 8), padMat);
      pad.position.y = 0.22;
      pad.castShadow = true;
      pad.receiveShadow = true;
      group.add(pad);

      for (let leg = 0; leg < 4; leg++) {
        const a = (leg / 4) * Math.PI * 2 + Math.PI * 0.25;
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 6.2, 6), steelMat);
        strut.position.set(Math.cos(a) * 0.85, 3.2, Math.sin(a) * 0.85);
        strut.rotation.z = Math.cos(a) * 0.16;
        strut.rotation.x = -Math.sin(a) * 0.16;
        strut.castShadow = true;
        group.add(strut);
      }

      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 5.4, 8), tibPipeMat);
      pipe.position.y = 2.8;
      group.add(pipe);

      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 2.4, 10), darkMat);
      tank.position.set(1.25, 1.55, 0);
      tank.castShadow = true;
      group.add(tank);

      const rockerPivot = new THREE.Group();
      rockerPivot.position.set(0, 5.65, 0);
      group.add(rockerPivot);

      const beam = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.36, 0.42), steelMat);
      beam.castShadow = true;
      rockerPivot.add(beam);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.52, 1.05, 0.56), darkMat);
      head.position.set(-1.62, -0.22, 0);
      rockerPivot.add(head);

      const counterWeight = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.65, 0.72), darkMat);
      counterWeight.position.set(1.52, 0.06, 0);
      rockerPivot.add(counterWeight);

      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xd0dce8 });
      const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), beaconMat);
      beacon.position.set(0, 6.85, 0);
      group.add(beacon);

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xb0c0d0,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(2.65, 3.0, 24), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.12;
      group.add(ring);

      this._spikeEntries.set(sp.id, {
        spike: sp,
        group,
        rockerPivot,
        beacon,
        beaconMat,
        ringMat,
        lastOwner: undefined,
        phase: idx * 1.7,
      });
    }
  }

  // ==========================================================================
  // 5. DYNAMIC RIFLEMAN FOXHOLES (Sandbag Bunker Rings)
  // ==========================================================================
  _buildFoxholeMesh(fh, state) {
    const group = new THREE.Group();
    const fy = fh.y !== undefined ? fh.y : this._heightAt(state, fh.x, fh.z);
    group.position.set(fh.x, fy, fh.z);

    const r = fh.radius || 1.65;
    const bagMat = this._makePBRMat('rock', 1.2, 1.2, {
      color: 0xb9a17a,
      roughness: 0.93,
      metalness: 0.02,
      normalScale: 0.5,
    });
    const pitMat = new THREE.MeshStandardMaterial({ color: 0x2c241c, roughness: 0.96, metalness: 0.0 });
    const teamMat = new THREE.MeshBasicMaterial({ color: this._teamHex(state, fh.team) });

    const pit = new THREE.Mesh(new THREE.CircleGeometry(r * 0.85, 14), pitMat);
    pit.rotation.x = -Math.PI / 2;
    pit.position.y = 0.05;
    group.add(pit);

    const bagGeo = new THREE.BoxGeometry(0.68, 0.28, 0.38);
    const bagsPerRing = 10;
    for (let layer = 0; layer < 2; layer++) {
      for (let i = 0; i < bagsPerRing; i++) {
        const ang = ((i + layer * 0.5) / bagsPerRing) * Math.PI * 2;
        const bag = new THREE.Mesh(bagGeo, bagMat);
        bag.position.set(Math.cos(ang) * r * 0.88, 0.16 + layer * 0.26, Math.sin(ang) * r * 0.88);
        bag.rotation.y = -ang + Math.PI * 0.5;
        bag.castShadow = true;
        bag.receiveShadow = true;
        group.add(bag);
      }
    }

    const trim = new THREE.Mesh(new THREE.RingGeometry(r * 1.05, r * 1.2, 20), teamMat);
    trim.rotation.x = -Math.PI / 2;
    trim.position.y = 0.08;
    group.add(trim);

    this.root.add(group);
    return group;
  }

  _syncFoxholes(state) {
    const foxholes = state.foxholes || [];
    const activeIds = new Set();

    for (let i = 0; i < foxholes.length; i++) {
      const fh = foxholes[i];
      if (fh.dead) continue;
      activeIds.add(fh.id);
      if (!this._foxholeEntries.has(fh.id)) {
        const group = this._buildFoxholeMesh(fh, state);
        this._foxholeEntries.set(fh.id, { group, foxhole: fh });
      }
    }

    for (const [id, entry] of this._foxholeEntries.entries()) {
      if (!activeIds.has(id)) {
        this.root.remove(entry.group);
        entry.group.traverse((obj) => {
          if (obj.geometry) obj.geometry.dispose();
          if (obj.material) obj.material.dispose();
        });
        this._foxholeEntries.delete(id);
      }
    }
  }

  // ==========================================================================
  // 6. INSTANCED BATTLEFIELD DRESSING (Organic Trees, PBR Boulders, Barriers & Amber Lamps)
  // ==========================================================================
  _buildDressing(state, mapSpec) {
    const anchors = state.map?.propAnchors || [];
    if (anchors.length === 0) return;

    const groups = {
      ruin: [],
      tree: [],
      rock: [],
      barrier: [],
      lamp: [],
    };
    for (const a of anchors) {
      if (groups[a.kind]) groups[a.kind].push(a);
    }

    const addInstanced = (items, geo, mat, castShadow = true, receiveShadow = true) => {
      if (!items || items.length === 0 || !geo) return;
      const inst = new THREE.InstancedMesh(geo, mat, items.length);
      inst.castShadow = castShadow;
      inst.receiveShadow = receiveShadow;
      for (let i = 0; i < items.length; i++) {
        const a = items[i];
        const y = a.y !== undefined ? a.y : this._heightAt(state, a.x, a.z);
        const s = a.scale ?? 1.0;
        this._dummy.position.set(a.x, y, a.z);
        this._dummy.rotation.set(0, a.yaw ?? 0, 0);
        this._dummy.scale.set(s, s, s);
        this._dummy.updateMatrix();
        inst.setMatrixAt(i, this._dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.root.add(inst);
    };

    // 1. Concrete Battlefield Ruins (concrete_albedo/normal + rebar)
    if (groups.ruin.length) {
      const ruinMat = this._makePBRMat('concrete', 1, 1, {
        color: 0xc2beb5,
        roughness: 0.88,
        metalness: 0.08,
        normalScale: 1.15,
        vertexColors: true,
      });
      addInstanced(groups.ruin, buildRuinGeometry(), ruinMat, true, true);
    }

    // 2. Multi-Tiered Organic Trees (Textured Bark Trunks + Layered Organic Foliage Canopies)
    if (groups.tree.length) {
      const zone = mapSpec.zoneType || 'yellow';
      const barkPBR = this._getBarkPBR();
      const trunkMat = new THREE.MeshStandardMaterial({
        map: barkPBR ? barkPBR.albedo : null,
        normalMap: barkPBR ? barkPBR.normal : null,
        normalScale: new THREE.Vector2(1.25, 1.25),
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.03,
        envMapIntensity: 0.65,
      });
      addInstanced(groups.tree, buildTreeTrunkGeometry(zone), trunkMat, true, true);

      const foliageGeo = buildTreeFoliageGeometry(zone);
      if (foliageGeo) {
        const foliageMat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.86,
          metalness: 0.02,
          envMapIntensity: 0.72,
          flatShading: false,
        });
        addInstanced(groups.tree, foliageGeo, foliageMat, true, true);
      }
    }

    // 3. Sculpted Displaced Rocky Boulders (rock_albedo/normal.webp PBR)
    if (groups.rock.length) {
      const rockMat = this._makePBRMat('rock', 1, 1, {
        color: 0xffffff,
        roughness: 0.9,
        metalness: 0.06,
        normalScale: 1.35,
        vertexColors: true,
        envMapIntensity: 0.75,
      });
      addInstanced(groups.rock, buildRockGeometry(mapSpec.zoneType), rockMat, true, true);
    }

    // 4. Concrete Highway Jersey Barriers (concrete_albedo/normal.webp PBR)
    if (groups.barrier.length) {
      const barrierMat = this._makePBRMat('concrete', 1, 1, {
        color: 0xffffff,
        roughness: 0.84,
        metalness: 0.08,
        normalScale: 1.0,
        vertexColors: true,
      });
      addInstanced(groups.barrier, buildBarrierGeometry(), barrierMat, true, true);
    }

    // 5. Highway Streetlamps with Warm Glowing Amber Luminaires, Halos & Ground Light Pools
    if (groups.lamp.length) {
      const lampMetalMat = this._makePBRMat('steel', 1, 1, {
        color: 0xffffff,
        roughness: 0.5,
        metalness: 0.66,
        normalScale: 0.85,
        vertexColors: true,
        envMapIntensity: 1.2,
      });
      addInstanced(groups.lamp, buildLampGeometry(), lampMetalMat, true, true);

      const count = groups.lamp.length;
      const { halo, pool } = this._getLampTextures();

      // Glowing amber luminaire glass bulb
      const bulbGeo = new THREE.BoxGeometry(0.42, 0.09, 0.22);
      const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd57e });
      const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, count);

      // Soft warm amber volumetric halo orb under each lamp hood
      const haloGeo = new THREE.SphereGeometry(0.85, 8, 6);
      const haloMat = new THREE.MeshBasicMaterial({
        map: halo || null,
        color: 0xffb852,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const halos = new THREE.InstancedMesh(haloGeo, haloMat, count);

      // Warm amber ground light pool decal disc illuminating the road shoulder beneath each lamp
      const poolGeo = new THREE.PlaneGeometry(6.8, 6.8);
      poolGeo.rotateX(-Math.PI / 2);
      const poolMat = new THREE.MeshBasicMaterial({
        map: pool || null,
        color: 0xffb44c,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const pools = new THREE.InstancedMesh(poolGeo, poolMat, count);
      pools.renderOrder = 3;

      for (let i = 0; i < count; i++) {
        const a = groups.lamp[i];
        const y = a.y !== undefined ? a.y : this._heightAt(state, a.x, a.z);
        const s = a.scale ?? 1.0;
        const yaw = a.yaw ?? 0;
        const ox = Math.cos(yaw) * 1.22 * s;
        const oz = -Math.sin(yaw) * 1.22 * s;

        // Bulb
        this._dummy.position.set(a.x + ox, y + 4.74 * s, a.z + oz);
        this._dummy.rotation.set(0, yaw, 0);
        this._dummy.scale.set(s, s, s);
        this._dummy.updateMatrix();
        bulbs.setMatrixAt(i, this._dummy.matrix);

        // Volumetric halo
        this._dummy.position.set(a.x + ox, y + 4.58 * s, a.z + oz);
        this._dummy.scale.set(s, s * 0.72, s);
        this._dummy.updateMatrix();
        halos.setMatrixAt(i, this._dummy.matrix);

        // Ground light pool (slightly shifted toward road under lamp head)
        const poolY = this._heightAt(state, a.x + ox, a.z + oz);
        this._dummy.position.set(a.x + ox, poolY + 0.09, a.z + oz);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(s, 1, s);
        this._dummy.updateMatrix();
        pools.setMatrixAt(i, this._dummy.matrix);
      }

      bulbs.instanceMatrix.needsUpdate = true;
      halos.instanceMatrix.needsUpdate = true;
      pools.instanceMatrix.needsUpdate = true;
      this.root.add(bulbs);
      this.root.add(halos);
      this.root.add(pools);
    }
  }

  // ==========================================================================
  // LIVE FRAME UPDATE
  // ==========================================================================
  update(dt, state) {
    if (!state) return;
    const step = Math.min(dt, 0.1);
    this._time += step;
    const t = this._time;

    // 1. Tiberium crystal scaling (harvesting & regrowth) + radiant core pulse
    this._syncTiberiumMatrices();
    if (this._tibGreenMat) {
      this._tibGreenMat.emissiveIntensity = 0.78 + 0.22 * Math.sin(t * 2.2);
    }
    if (this._tibBlueMat) {
      this._tibBlueMat.emissiveIntensity = 0.95 + 0.28 * Math.sin(t * 2.7 + 1.2);
    }
    for (let i = 0; i < this._tibLights.length; i++) {
      const tl = this._tibLights[i];
      tl.light.intensity = tl.baseIntensity * (0.82 + 0.22 * Math.sin(t * 2.1 + tl.phase));
    }
    for (let i = 0; i < this._tibFissureRings.length; i++) {
      const fr = this._tibFissureRings[i];
      const p = (t * 0.48 + fr.phase) % 1;
      fr.mesh.position.y = 0.15 + p * 1.25;
      const sc = 0.65 + p * 0.75;
      fr.mesh.scale.set(sc, sc, sc);
      fr.mat.opacity = Math.sin(p * Math.PI) * 0.42;
    }

    // 2. Destructible Bridges sync, repair hut pulsing warning beacons & destroyed smoke plumes
    for (const entry of this._bridgeEntries.values()) {
      const b = entry.bridge;
      const isDestroyed = !!b.destroyed;
      if (isDestroyed !== entry.destroyed) {
        this._setBridgeState(entry, isDestroyed);
      }
      if (isDestroyed) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 5.8);
        for (const hb of entry.hutBeacons) {
          hb.beacon.scale.setScalar(0.92 + pulse * 0.42);
          hb.haloMesh.scale.setScalar(1.0 + pulse * 0.65);
          hb.haloMat.opacity = 0.35 + pulse * 0.58;
          hb.ringMat.opacity = 0.32 + pulse * 0.58;
          hb.alertRing.scale.setScalar(0.92 + pulse * 0.22);
        }
        for (const sp of entry.smokePuffs) {
          const p = (t * 0.34 + sp.phase) % 1;
          sp.mesh.position.set(
            sp.baseX + Math.sin(t * 1.1 + sp.phase) * 0.55,
            -0.35 + p * 4.8,
            sp.baseZ + Math.cos(t * 0.8 + sp.phase) * 0.35
          );
          sp.mesh.scale.setScalar(0.65 + p * 1.65);
          sp.mesh.material.opacity = Math.sin(p * Math.PI) * 0.48;
        }
      } else {
        // Gentle steady operational beacon pulse on intact bridge repair huts
        const idlePulse = 0.85 + 0.15 * Math.sin(t * 2.2);
        for (const hb of entry.hutBeacons) {
          hb.haloMat.opacity = 0.34 * idlePulse;
        }
      }
    }

    // 3. Urban Garrisons (team-lit windows, squad pips, facade damage scorching, smoke & collapse)
    for (const entry of this._garrisonEntries.values()) {
      const g = entry.garrison;
      const dead = !!g.dead || g.hp <= 0;
      if (dead !== entry.lastDead) {
        entry.lastDead = dead;
        entry.intactGroup.visible = !dead;
        entry.rubbleGroup.visible = dead;
      }
      if (dead) continue;

      const owner = g.owner;
      const squadCount = g.squads ? g.squads.length : 0;
      if (owner !== entry.lastOwner || squadCount !== entry.lastSquadCount) {
        entry.lastOwner = owner;
        entry.lastSquadCount = squadCount;
        const owned = owner !== null && owner !== undefined && owner >= 0 && squadCount > 0;
        const hex = owned ? this._teamHex(state, owner) : 0x16202a;
        const glow = owned ? this._teamGlow(state, owner) : 0x081018;

        entry.windowMat.color.setHex(owned ? hex : 0x16202a);
        entry.windowMat.emissive.setHex(glow);
        entry.windowMat.emissiveIntensity = owned ? 1.25 : 0.22;
        entry.beaconMat.color.setHex(owned ? hex : 0x6a7888);

        for (let i = 0; i < entry.squadLights.length; i++) {
          entry.squadLights[i].color.setHex(i < squadCount ? hex : 0x262d34);
        }
      }

      // Smoothly darken/scorch facade & structure when hp / maxHp < 0.5
      const hpFrac = g.maxHp ? clamp(g.hp / g.maxHp, 0, 1) : 1;
      const scorchT = hpFrac < 0.5 ? clamp((0.5 - hpFrac) / 0.5, 0, 1) : 0;
      const scorchStep = Math.round(scorchT * 20);
      if (scorchStep !== entry.lastScorchStep) {
        entry.lastScorchStep = scorchStep;
        this._colorTmp.setHex(0x3a3430);
        for (let i = 0; i < entry.damageMats.length; i++) {
          const dm = entry.damageMats[i];
          dm.mat.color.copy(dm.base).lerp(this._colorTmp, scorchT * 0.72);
        }
      }

      const damaged = hpFrac < 0.55;
      for (const sp of entry.smokePuffs) {
        sp.mesh.visible = damaged;
        if (damaged) {
          const p = (t * 0.42 + sp.phase) % 1;
          sp.mesh.position.set(
            sp.ox + Math.sin(t * 1.3 + sp.phase) * 0.42,
            sp.baseY + p * 4.2,
            sp.oz + Math.cos(t * 0.95 + sp.phase) * 0.35
          );
          sp.mesh.scale.setScalar(0.55 + p * 1.55);
          const dmgStrength = clamp((0.55 - hpFrac) / 0.55, 0.25, 1.0);
          sp.mat.opacity = Math.sin(p * Math.PI) * 0.52 * dmgStrength;
        }
      }
    }

    // 4. Tiberium Spikes (animated pumping rocker arm + team beacon)
    for (const entry of this._spikeEntries.values()) {
      const sp = entry.spike;
      const owner = sp.owner;
      const owned = owner !== null && owner !== undefined && owner >= 0;

      if (owner !== entry.lastOwner) {
        entry.lastOwner = owner;
        const hex = owned ? this._teamHex(state, owner) : 0xc6d2de;
        entry.beaconMat.color.setHex(hex);
        entry.ringMat.color.setHex(hex);
        entry.ringMat.opacity = owned ? 0.88 : 0.45;
      }

      const pumpSpeed = owned ? 2.6 : 0.45;
      const pumpAmp = owned ? 0.28 : 0.07;
      entry.rockerPivot.rotation.z = Math.sin(t * pumpSpeed + entry.phase) * pumpAmp;
      entry.beacon.rotation.y = t * (owned ? 2.2 : 0.6);
    }

    // 5. Dynamic Rifleman Foxholes
    this._syncFoxholes(state);
  }

  dispose() {
    for (const unsub of this._unsubs) unsub();
    this._unsubs.length = 0;
    this._clearProps();

    for (const set of this._pbrVariants.values()) {
      set.albedo.dispose();
      set.normal.dispose();
    }
    this._pbrVariants.clear();

    for (const set of this._pbrBase.values()) {
      set.albedo.dispose();
      set.normal.dispose();
    }
    this._pbrBase.clear();

    if (this._barkPBR) {
      this._barkPBR.albedo.dispose();
      this._barkPBR.normal.dispose();
      this._barkPBR = null;
    }
    if (this._lampHaloTex) {
      this._lampHaloTex.dispose();
      this._lampHaloTex = null;
    }
    if (this._lampPoolTex) {
      this._lampPoolTex.dispose();
      this._lampPoolTex = null;
    }

    this.scene.remove(this.root);
  }
}
