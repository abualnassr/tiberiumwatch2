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

const _batchMat4 = new THREE.Matrix4();
const _batchPos = new THREE.Vector3();
const _batchQuat = new THREE.Quaternion();
const _batchEuler = new THREE.Euler();
const _batchScale = new THREE.Vector3();

/**
 * Check whether an HTMLImageElement / canvas / ImageBitmap has finished decoding so Three.js
 * never emits "Texture marked for update but no image data found".
 */
function isImageReady(img) {
  if (!img) return false;
  if (typeof img.naturalWidth === 'number') {
    return img.complete === true && img.naturalWidth > 0;
  }
  return (img.width || 0) > 0 && (img.height || 0) > 0;
}

/**
 * Lightweight per-material static BufferGeometry batcher to slash draw calls without changing visuals.
 */
class GeoBatcher {
  constructor() {
    this.buckets = new Map();
  }

  add(geo, mat, opts = {}) {
    let g = opts.reuse ? geo.clone() : geo;
    if (opts.uvScaleX !== undefined || opts.uvScaleY !== undefined) {
      scaleGeoUV(g, opts.uvScaleX ?? 1, opts.uvScaleY ?? 1);
    }
    if (opts.colorHex !== undefined && opts.colorHex !== null) {
      const prev = g;
      g = paintGeoColor(prev, opts.colorHex);
      if (g !== prev) prev.dispose();
    }

    if (opts.matrix) {
      g.applyMatrix4(opts.matrix);
    } else if (
      opts.x || opts.y || opts.z ||
      opts.rx || opts.ry || opts.rz ||
      (opts.sx !== undefined && opts.sx !== 1) ||
      (opts.sy !== undefined && opts.sy !== 1) ||
      (opts.sz !== undefined && opts.sz !== 1)
    ) {
      _batchPos.set(opts.x || 0, opts.y || 0, opts.z || 0);
      _batchEuler.set(opts.rx || 0, opts.ry || 0, opts.rz || 0, 'XYZ');
      _batchQuat.setFromEuler(_batchEuler);
      _batchScale.set(opts.sx ?? 1, opts.sy ?? 1, opts.sz ?? 1);
      _batchMat4.compose(_batchPos, _batchQuat, _batchScale);
      g.applyMatrix4(_batchMat4);
    }

    let bucket = this.buckets.get(mat);
    if (!bucket) {
      bucket = { mat, geos: [], castShadow: false, receiveShadow: false };
      this.buckets.set(mat, bucket);
    }
    if (opts.castShadow) bucket.castShadow = true;
    if (opts.receiveShadow) bucket.receiveShadow = true;
    bucket.geos.push(g);
  }

  flush(parent) {
    const meshes = [];
    for (const bucket of this.buckets.values()) {
      if (bucket.geos.length === 0) continue;
      const merged = mergeGeometries(bucket.geos);
      for (let i = 0; i < bucket.geos.length; i++) bucket.geos[i].dispose();
      const mesh = new THREE.Mesh(merged, bucket.mat);
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      if (parent) parent.add(mesh);
      meshes.push(mesh);
    }
    this.buckets.clear();
    return meshes;
  }
}

/**
 * Build 4 vertical facade walls into 1 single BufferGeometry (1 draw call vs 6-material BoxGeometry).
 */
function buildFacadeWallsGeometry(w, h, d, rxZ = 1, ryZ = 1, rxX = rxZ, ryX = ryZ) {
  const front = scaleGeoUV(new THREE.PlaneGeometry(w, h), rxZ, ryZ);
  front.translate(0, 0, d * 0.5);

  const back = scaleGeoUV(new THREE.PlaneGeometry(w, h), rxZ, ryZ);
  back.rotateY(Math.PI);
  back.translate(0, 0, -d * 0.5);

  const right = scaleGeoUV(new THREE.PlaneGeometry(d, h), rxX, ryX);
  right.rotateY(Math.PI * 0.5);
  right.translate(w * 0.5, 0, 0);

  const left = scaleGeoUV(new THREE.PlaneGeometry(d, h), rxX, ryX);
  left.rotateY(-Math.PI * 0.5);
  left.translate(-w * 0.5, 0, 0);

  const merged = mergeGeometries([front, back, right, left]);
  front.dispose();
  back.dispose();
  right.dispose();
  left.dispose();
  return merged;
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
  const isDesert = !isBlue && !isRed;
  const barkTint = isRed ? 0x6a635c : isBlue ? 0xd8ccb8 : 0xb59572;

  if (isDesert) {
    // Graceful curved, ringed desert oasis palm trunk (5 tapered stacked segments!)
    const segs = 5;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const rBot = lerp(0.30, 0.13, t0);
      const rTop = lerp(0.24, 0.11, t1);
      const segH = 0.88;
      const lean = lerp(0.05, 0.24, t0);
      const g = scaleGeoUV(
        paintGeoGradientY(new THREE.CylinderGeometry(rTop, rBot, segH + 0.08, 7), 0x6e533c, barkTint, -segH * 0.5, segH * 0.5),
        1.2,
        1.4
      );
      g.rotateZ(-lean);
      g.translate(cx + Math.sin(lean) * segH * 0.5, cy + segH * 0.5, cz);
      parts.push(g);
      // Ringed bark collar ridge between segments
      const ring = paintGeoColor(new THREE.CylinderGeometry(rTop * 1.14, rTop * 1.08, 0.12, 7), 0x5c4430);
      ring.rotateZ(-lean);
      ring.translate(cx + Math.sin(lean) * segH, cy + segH, cz);
      parts.push(ring);
      cx += Math.sin(lean) * segH;
      cy += Math.cos(lean) * segH;
    }
    // Palm crown heart / date cluster beneath fronds
    const crown = paintGeoColor(new THREE.DodecahedronGeometry(0.32, 0), 0x523b24);
    crown.translate(cx, cy + 0.05, cz);
    parts.push(crown);

    const merged = mergeGeometries(parts);
    parts.forEach((p) => p.dispose());
    merged.computeVertexNormals();
    return merged;
  }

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
    // Redzone gnarled deadwood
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

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

function createPalmFrondTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 512;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 256, 512);

  // Central woody olive palm rachis (stem)
  const stemGrad = ctx.createLinearGradient(0, 0, 0, 512);
  stemGrad.addColorStop(0.0, '#4a5c28');
  stemGrad.addColorStop(0.6, '#5e7332');
  stemGrad.addColorStop(1.0, '#78843c');
  ctx.fillStyle = stemGrad;
  ctx.fillRect(122, 10, 12, 488);

  // 26 pairs of slender feathery serrated desert palm leaflets fanning along the frond!
  const pairs = 26;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    const y = 24 + t * 468;
    // Broad in middle, tapering sharply at base and tip
    const env = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const len = 18 + env * 102;
    const thickness = 4.5 + env * 5.2;
    const r = Math.round(lerp(48, 86, t) + (i % 3) * 6);
    const g = Math.round(lerp(72, 106, t) + (i % 2) * 8);
    const b = Math.round(lerp(28, 42, t));
    ctx.fillStyle = `rgb(${r},${g},${b})`;

    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(128, y - thickness * 0.45);
      ctx.quadraticCurveTo(
        128 + side * len * 0.58,
        y - thickness * 0.85 + 8,
        128 + side * len,
        y + 18 + t * 8
      );
      ctx.quadraticCurveTo(
        128 + side * len * 0.52,
        y + thickness * 0.75 + 6,
        128,
        y + thickness * 0.45
      );
      ctx.closePath();
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build multi-frond arched desert palm crowns (Yellowzone) or layered broadleaf canopies (Bluezone).
 */
function buildTreeFoliageGeometry(zoneType) {
  if (zoneType === 'red') return null; // Redzone trees are skeletal deadwood

  const isBlue = zoneType === 'blue';
  const parts = [];

  if (!isBlue) {
    // Authentic feathery multi-frond arched Desert Date Palm Crown (alpha-cutout serrated leaflets!)
    const apexX = 0.60;
    const apexY = 4.30;
    const apexZ = 0.0;

    const addPalmFrond = (yaw, len, pitchStart, droop, widthScale, colBase, colTip) => {
      const segs = 5;
      const positions = [];
      const uvs = [];
      const colors = [];
      const indices = [];
      const c0 = new THREE.Color(colBase);
      const c1 = new THREE.Color(colTip);
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);

      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const distOut = t * len;
        const archY = Math.sin(pitchStart) * distOut - droop * t * t * len;
        const w = 0.86 * widthScale;
        const foldY = -w * 0.18;

        const cx = apexX + cosY * distOut;
        const cy = apexY + archY;
        const cz = apexZ + sinY * distOut;
        const rx = -sinY * w;
        const rz = cosY * w;

        const cr = lerp(c0.r, c1.r, t);
        const cg = lerp(c0.g, c1.g, t);
        const cb = lerp(c0.b, c1.b, t);

        positions.push(
          cx - rx, cy + foldY, cz - rz,
          cx, cy + 0.05, cz,
          cx + rx, cy + foldY, cz + rz
        );
        uvs.push(0.0, t, 0.5, t, 1.0, t);
        colors.push(
          cr * 0.92, cg * 0.92, cb * 0.90,
          cr * 1.05, cg * 1.05, cb * 1.00,
          cr * 0.92, cg * 0.92, cb * 0.90
        );

        if (i < segs) {
          const b = i * 3;
          const n = (i + 1) * 3;
          indices.push(b, b + 1, n, n, b + 1, n + 1);
          indices.push(b + 1, b + 2, n + 1, n + 1, b + 2, n + 2);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      parts.push(geo);
    };

    // Outer tier: 9 long sweeping desert date-palm fronds drooping gracefully outward
    for (let i = 0; i < 9; i++) {
      const yaw = (i / 9) * Math.PI * 2 + (i % 2) * 0.16;
      const len = 2.85 + (i % 3) * 0.25;
      addPalmFrond(yaw, len, 0.30, 0.56, 1.08, 0xc8d4b0, 0xdfe4c0);
    }
    // Inner crown tier: 6 shorter ascending sunlit fronds
    for (let i = 0; i < 6; i++) {
      const yaw = (i / 6) * Math.PI * 2 + 0.32;
      addPalmFrond(yaw, 2.05, 0.72, 0.44, 0.92, 0xd4dfb8, 0xebf0cc);
    }

    const merged = mergeGeometries(parts);
    parts.forEach((p) => p.dispose());
    return merged;
  }

  // Multi-tiered overlapping organic broadleaf canopy lobes for Bluezone
  const clusters = [
    { r: 1.05, sx: 1.25, sy: 0.62, sz: 1.18, x: 0.58, y: 2.35, z: 0.24, cBot: 0x1b371e, cTop: 0x356232 },
    { r: 0.98, sx: 1.22, sy: 0.6, sz: 1.15, x: -0.56, y: 2.48, z: -0.32, cBot: 0x19341d, cTop: 0x315c30 },
    { r: 0.92, sx: 1.18, sy: 0.58, sz: 1.2, x: 0.04, y: 2.45, z: 0.56, cBot: 0x1d3b20, cTop: 0x3a6a36 },
    { r: 0.88, sx: 1.15, sy: 0.58, sz: 1.12, x: -0.22, y: 2.52, z: -0.55, cBot: 0x1a351c, cTop: 0x346032 },
    { r: 0.94, sx: 1.16, sy: 0.68, sz: 1.14, x: 0.32, y: 3.18, z: -0.18, cBot: 0x244a26, cTop: 0x477c3e },
    { r: 0.88, sx: 1.14, sy: 0.66, sz: 1.1, x: -0.34, y: 3.24, z: 0.22, cBot: 0x224624, cTop: 0x42753b },
    { r: 0.78, sx: 1.05, sy: 0.76, sz: 1.05, x: 0.02, y: 3.88, z: 0.02, cBot: 0x2c592c, cTop: 0x578f46 },
  ];

  for (let idx = 0; idx < clusters.length; idx++) {
    const cl = clusters[idx];
    const g = new THREE.IcosahedronGeometry(cl.r, 1);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const n =
        0.84 +
        0.22 * Math.sin(vx * 3.8 + idx * 1.9) * Math.cos(vz * 3.5 - idx) +
        0.12 * Math.sin(vy * 5.2 + vx * 2.1);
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
 * Desert industrial rusty oil storage tank + elevated feeder pipeline & concrete plinth.
 */
function buildOilTankGeometry() {
  const parts = [];
  // Concrete plinth base
  const pad = paintGeoColor(new THREE.BoxGeometry(3.4, 0.28, 3.4), 0x8f8270);
  pad.translate(0, 0.14, 0);
  parts.push(pad);

  // Main weathered terracotta-rust cylindrical oil storage silo
  const tank = paintGeoGradientY(new THREE.CylinderGeometry(1.22, 1.26, 2.25, 14), 0x6e2b1d, 0x9c422c, -1.12, 1.12);
  tank.translate(-0.25, 1.38, 0);
  parts.push(tank);

  // Steel roof rim + hatch cap
  const rim = paintGeoColor(new THREE.CylinderGeometry(1.26, 1.26, 0.14, 14), 0x5c362c);
  rim.translate(-0.25, 2.52, 0);
  parts.push(rim);
  const hatch = paintGeoColor(new THREE.CylinderGeometry(0.32, 0.34, 0.24, 8), 0x4c4844);
  hatch.translate(-0.05, 2.66, 0.25);
  parts.push(hatch);

  // Secondary smaller fuel cylinder & steel feeder pipeline
  const sub = paintGeoGradientY(new THREE.CylinderGeometry(0.56, 0.58, 1.5, 10), 0x625e56, 0x8a8276, -0.75, 0.75);
  sub.translate(1.25, 0.95, 0.55);
  parts.push(sub);

  const pipe = paintGeoColor(new THREE.CylinderGeometry(0.11, 0.11, 2.4, 6), 0x58524c);
  pipe.rotateZ(Math.PI / 2);
  pipe.translate(1.1, 1.25, -0.45);
  parts.push(pipe);

  const strut = paintGeoColor(new THREE.BoxGeometry(0.18, 1.25, 0.18), 0x4a453e);
  strut.translate(2.0, 0.62, -0.45);
  parts.push(strut);

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

/**
 * Weathered wooden desert roadside fence (posts + dual rails, 5.4m span).
 */
function buildWoodenFenceGeometry() {
  const parts = [];
  const posts = [-2.4, -0.8, 0.8, 2.4];
  for (const z of posts) {
    const p = paintGeoGradientY(new THREE.BoxGeometry(0.16, 1.15, 0.16), 0x4e3924, 0x7c5e3f, -0.57, 0.57);
    p.translate(0, 0.55, z);
    parts.push(p);
  }
  for (const y of [0.42, 0.86]) {
    const rail = paintGeoColor(new THREE.BoxGeometry(0.08, 0.12, 5.1), 0x856645);
    rail.translate(0, y, 0);
    parts.push(rail);
  }
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

/**
 * Khaki-olive desert military field tent + sandbag skirt.
 */
function buildMilitaryTentGeometry() {
  const parts = [];
  // Main pitched tent walls
  const body = paintGeoGradientY(new THREE.BoxGeometry(2.6, 1.25, 3.6), 0x726748, 0x948763, -0.62, 0.62);
  body.translate(0, 0.62, 0);
  parts.push(body);

  // Pitched canvas roof (triangular prism via 3-sided cylinder)
  const roof = paintGeoGradientY(new THREE.CylinderGeometry(1.55, 1.55, 3.8, 3), 0x8a7d5a, 0xa89b74, -1.9, 1.9);
  roof.rotateX(Math.PI / 2);
  roof.scale(1.0, 0.55, 1.0);
  roof.translate(0, 1.58, 0);
  parts.push(roof);

  // Sandbag perimeter skirting
  for (const side of [-1, 1]) {
    const sb = paintGeoColor(new THREE.BoxGeometry(0.42, 0.42, 3.7), 0xa8956e);
    sb.translate(side * 1.48, 0.21, 0);
    parts.push(sb);
  }

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

/**
 * Stacked wooden military supply crates + red/olive fuel barrels.
 */
function buildSupplyCratesGeometry() {
  const parts = [];
  const c1 = paintGeoGradientY(new THREE.BoxGeometry(1.15, 0.95, 1.15), 0x6e5536, 0x9a7a50, -0.47, 0.47);
  c1.translate(-0.55, 0.47, 0.25);
  parts.push(c1);

  const c2 = paintGeoGradientY(new THREE.BoxGeometry(0.95, 0.85, 0.95), 0x5c4b34, 0x856c4a, -0.42, 0.42);
  c2.rotateY(0.35);
  c2.translate(0.58, 0.42, -0.25);
  parts.push(c2);

  const c3 = paintGeoColor(new THREE.BoxGeometry(0.72, 0.65, 0.72), 0x8f7249);
  c3.rotateY(-0.28);
  c3.translate(-0.48, 1.26, 0.22);
  parts.push(c3);

  // Two fuel barrels beside the crates
  const d1 = paintGeoGradientY(new THREE.CylinderGeometry(0.28, 0.28, 0.88, 10), 0x72231a, 0xa83828, -0.44, 0.44);
  d1.translate(0.75, 0.44, 0.78);
  parts.push(d1);

  const d2 = paintGeoGradientY(new THREE.CylinderGeometry(0.28, 0.28, 0.88, 10), 0x3b4828, 0x586b3c, -0.44, 0.44);
  d2.translate(1.25, 0.44, 0.45);
  parts.push(d2);

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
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
    this._tibShimmerInst = null;
    this._tibFissureRings = [];
    this._tibGreenMat = null;
    this._tibBlueMat = null;

    // Batched dynamic instanced meshes (repair huts, garrisons, spikes)
    this._hutBeaconInst = null;
    this._hutHaloInst = null;
    this._hutRingInst = null;
    this._garrisonBeaconInst = null;
    this._garrisonPipInst = null;
    this._spikeBeamInst = null;
    this._spikeHeadInst = null;
    this._spikeBeaconInst = null;
    this._spikeRingInst = null;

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
   * Only marks cloned variants needsUpdate once the underlying image has actually decoded.
   */
  _getPBR(name, rx = 1, ry = 1) {
    let base = this._pbrBase.get(name);
    if (!base) {
      base = {
        albedo: null,
        normal: null,
        albedoReady: false,
        normalReady: false,
        variants: [],
      };
      const load = (url, colorSpace, channel, readyKey) => {
        const t = this._texLoader.load(url, (loaded) => {
          if (!isImageReady(loaded.image)) return;
          base[readyKey] = true;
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
      base.albedo = load(`./assets/v2/textures/${name}_albedo.webp`, THREE.SRGBColorSpace, 'albedo', 'albedoReady');
      base.normal = load(`./assets/v2/textures/${name}_normal.webp`, THREE.NoColorSpace, 'normal', 'normalReady');
      this._pbrBase.set(name, base);
    }

    if (Math.abs(rx - 1) < 1e-3 && Math.abs(ry - 1) < 1e-3) {
      return base;
    }

    const key = `${name}:${rx.toFixed(3)}:${ry.toFixed(3)}`;
    let variant = this._pbrVariants.get(key);
    if (!variant) {
      const makeVariantTex = (srcTex, isReady, colorSpace) => {
        const tex = new THREE.Texture();
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(rx, ry);
        tex.anisotropy = this._maxAniso;
        tex.colorSpace = colorSpace;
        if (isReady && isImageReady(srcTex.image)) {
          tex.image = srcTex.image;
          tex.needsUpdate = true;
        }
        return tex;
      };
      const albedo = makeVariantTex(base.albedo, base.albedoReady, THREE.SRGBColorSpace);
      const normal = makeVariantTex(base.normal, base.normalReady, THREE.NoColorSpace);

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
    const disposedGeos = new Set();
    const disposedMats = new Set();
    while (this.root.children.length > 0) {
      const child = this.root.children[0];
      this.root.remove(child);
      child.traverse((obj) => {
        if (obj.geometry && obj.geometry !== this._foxholeGeoCache && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && !disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        }
      });
    }
    this._tibGreenInst = null;
    this._tibBlueInst = null;
    this._tibGreenList = [];
    this._tibBlueList = [];
    this._tibShimmerInst = null;
    this._tibFissureRings = [];
    this._tibGreenMat = null;
    this._tibBlueMat = null;
    this._hutBeaconInst = null;
    this._hutHaloInst = null;
    this._hutRingInst = null;
    this._garrisonBeaconInst = null;
    this._garrisonPipInst = null;
    this._spikeBeamInst = null;
    this._spikeHeadInst = null;
    this._spikeBeaconInst = null;
    this._spikeRingInst = null;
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
  // 1. TIBERIUM FIELDS (Merged Fissures + Instanced Faceted Crystal Clusters, ZERO PointLights)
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
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
    });

    const fissureBatch = new GeoBatcher();

    for (let fIdx = 0; fIdx < fields.length; fIdx++) {
      const field = fields[fIdx];
      const isBlue = !!field.blue;
      const fx = field.fissure?.x ?? field.x;
      const fz = field.fissure?.z ?? field.z;
      const fy = field.fissure?.y ?? this._heightAt(state, fx, fz);

      fissureBatch.add(craterRingGeo, craterMat, {
        reuse: true,
        x: fx,
        y: fy + 0.04,
        z: fz,
        sy: 0.45,
        castShadow: false,
        receiveShadow: true,
      });

      fissureBatch.add(coreGeo, coreMat, {
        reuse: true,
        x: fx,
        y: fy + 0.1,
        z: fz,
        colorHex: isBlue ? 0x38d0ff : 0x2cff70,
        castShadow: false,
        receiveShadow: false,
      });

      this._tibFissureRings.push({
        x: fx,
        y: fy + 0.04,
        z: fz,
        baseColor: new THREE.Color(isBlue ? 0x6ce4ff : 0x62ff96),
        phase: fIdx * 1.37,
      });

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
          lastAmount: -1,
        };
        if (isBlue) blueList.push(entry);
        else greenList.push(entry);
      }
    }

    craterRingGeo.dispose();
    coreGeo.dispose();
    fissureBatch.flush(this.root);

    // Single InstancedMesh for all rising Tiberium fissure shimmer rings
    if (this._tibFissureRings.length > 0) {
      const shimmerGeo = new THREE.RingGeometry(0.6, 1.35, 16);
      shimmerGeo.rotateX(-Math.PI / 2);
      const shimmerMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1.0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this._tibShimmerInst = new THREE.InstancedMesh(shimmerGeo, shimmerMat, this._tibFissureRings.length);
      this._tibShimmerInst.castShadow = false;
      this._tibShimmerInst.receiveShadow = false;
      this._tibShimmerInst.frustumCulled = false;
      this._tibShimmerInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < this._tibFissureRings.length; i++) {
        const fr = this._tibFissureRings[i];
        this._dummy.position.set(fr.x, fr.y + 0.35, fr.z);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.setScalar(1);
        this._dummy.updateMatrix();
        this._tibShimmerInst.setMatrixAt(i, this._dummy.matrix);
        this._tibShimmerInst.setColorAt(i, fr.baseColor);
      }
      this._tibShimmerInst.instanceMatrix.needsUpdate = true;
      if (this._tibShimmerInst.instanceColor) this._tibShimmerInst.instanceColor.needsUpdate = true;
      this.root.add(this._tibShimmerInst);
    }

    const clusterGeo = buildCrystalClusterGeometry();

    if (greenList.length > 0) {
      this._tibGreenMat = new THREE.MeshStandardMaterial({
        color: 0x2aff70,
        emissive: 0x18e050,
        emissiveIntensity: 1.95,
        roughness: 0.16,
        metalness: 0.22,
        envMapIntensity: 1.85,
      });
      this._tibGreenInst = new THREE.InstancedMesh(clusterGeo, this._tibGreenMat, greenList.length);
      this._tibGreenInst.castShadow = false;
      this._tibGreenInst.receiveShadow = true;
      this._tibGreenInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.root.add(this._tibGreenInst);
      this._tibGreenList = greenList;
    }

    if (blueList.length > 0) {
      this._tibBlueMat = new THREE.MeshStandardMaterial({
        color: 0x48d4ff,
        emissive: 0x1ea4ff,
        emissiveIntensity: 2.4,
        roughness: 0.12,
        metalness: 0.30,
        envMapIntensity: 2.1,
      });
      this._tibBlueInst = new THREE.InstancedMesh(
        greenList.length > 0 ? clusterGeo.clone() : clusterGeo,
        this._tibBlueMat,
        blueList.length
      );
      this._tibBlueInst.castShadow = false;
      this._tibBlueInst.receiveShadow = true;
      this._tibBlueInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.root.add(this._tibBlueInst);
      this._tibBlueList = blueList;
    } else if (greenList.length === 0) {
      clusterGeo.dispose();
    }

    this._syncTiberiumMatrices(true);
  }

  _syncTiberiumMatrices(force = false) {
    const updateBatch = (inst, list) => {
      if (!inst || list.length === 0) return;
      let dirty = false;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const c = item.crystal;
        const maxA = Math.max(1, c.maxAmount || 100);
        const curAmt = c.amount ?? maxA;
        if (!force && curAmt === item.lastAmount) continue;
        item.lastAmount = curAmt;
        dirty = true;

        const frac = clamp(curAmt / maxA, 0, 1);
        if (frac <= 0.01) {
          this._dummy.position.set(item.x, item.y - 5, item.z);
          this._dummy.rotation.set(0, 0, 0);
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
      if (dirty) inst.instanceMatrix.needsUpdate = true;
    };

    updateBatch(this._tibGreenInst, this._tibGreenList);
    updateBatch(this._tibBlueInst, this._tibBlueList);
  }

  // ==========================================================================
  // 2. DESTRUCTIBLE STEEL-TRUSS BRIDGES & REPAIR HUTS (Batched PBR + Ruins)
  // ==========================================================================
  _buildBridges(state) {
    const bridges = state.bridges || [];
    if (bridges.length === 0) return;

    const steelPbr = this._getPBR('steel', 2.0, 0.5);
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xdce4ec,
      map: steelPbr.albedo,
      normalMap: steelPbr.normal,
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughness: 0.44,
      metalness: 0.56,
      envMapIntensity: 1.75,
      vertexColors: true,
    });
    steelMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Preserve riveted steel grain & weathering while lifting dark charcoal albedo into sunlit gunmetal
        diffuseColor.rgb = mix(diffuseColor.rgb * 2.35, vec3(0.56, 0.62, 0.68), 0.24);`
      );
    };
    const DARK_STEEL_TINT = 0xa8b4c2;
    const bridgeBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xffc448,
      emissive: 0xff9818,
      emissiveIntensity: 2.6,
      roughness: 0.2,
      metalness: 0.1,
    });
    const charredSteelMat = this._makePBRMat('steel', 1.5, 0.5, {
      color: 0x5c5854,
      roughness: 0.72,
      metalness: 0.46,
      normalScale: 1.2,
    });
    const concreteMat = this._makePBRMat('concrete', 1.5, 1.5, {
      color: 0xc2bfb7,
      roughness: 0.86,
      metalness: 0.06,
      normalScale: 1.05,
    });
    const charredConcreteMat = this._makePBRMat('concrete', 1.2, 1.2, {
      color: 0x5c5853,
      roughness: 0.92,
      metalness: 0.05,
      normalScale: 1.15,
    });
    const paintMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.64,
      metalness: 0.14,
    });
    const charredAsphaltMat = this._makePBRMat('asphalt', 1.2, 1.4, {
      color: 0x444240,
      roughness: 0.92,
      metalness: 0.1,
      normalScale: 1.25,
    });
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0x181614,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });

    const hutStaticBatch = new GeoBatcher();
    const allHuts = [];
    const builtEntries = [];
    const hutMat4 = new THREE.Matrix4();
    const hutLocalMat4 = new THREE.Matrix4();
    const hutCombinedMat4 = new THREE.Matrix4();
    const hutPos = new THREE.Vector3();
    const hutQuat = new THREE.Quaternion();
    const hutScale = new THREE.Vector3(1, 1, 1);
    const localPos = new THREE.Vector3();
    const localQuat = new THREE.Quaternion();
    const localEuler = new THREE.Euler();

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

      // --- INTACT BRIDGE (merged by material -> 5 draw calls total!) ---
      const intactGroup = new THREE.Group();
      bridgeRoot.add(intactGroup);
      const intactBatch = new GeoBatcher();

      // Asphalt roadway deck slab
      intactBatch.add(new THREE.BoxGeometry(wid, 0.52, len), deckMat, {
        y: -0.14,
        castShadow: true,
        receiveShadow: true,
      });

      // Steel under-deck longitudinal I-beams
      for (const bx of [-wid * 0.34, 0, wid * 0.34]) {
        intactBatch.add(new THREE.BoxGeometry(0.32, 0.45, len * 0.96), steelMat, {
          x: bx,
          y: -0.58,
          colorHex: DARK_STEEL_TINT,
          castShadow: false,
        });
      }

      // Crisp painted yellow dashed center road stripes
      const dashCount = Math.max(4, Math.floor(len / 3.0));
      for (let i = 0; i < dashCount; i++) {
        const z = lerp(-len * 0.43, len * 0.43, dashCount === 1 ? 0.5 : i / (dashCount - 1));
        intactBatch.add(new THREE.BoxGeometry(0.22, 0.03, 1.45), paintMat, {
          y: 0.135,
          z,
          colorHex: 0xecc03c,
          castShadow: false,
          receiveShadow: true,
        });
      }

      // Crisp painted white outer lane shoulder stripes
      const halfW = wid * 0.5;
      for (const side of [-1, 1]) {
        intactBatch.add(new THREE.BoxGeometry(0.14, 0.028, len * 0.96), paintMat, {
          x: side * (halfW - 0.88),
          y: 0.135,
          colorHex: 0xd9dee3,
          castShadow: false,
          receiveShadow: true,
        });
      }

      // Sleek low-profile military highway guardrails & concrete curbs (100% unobstructed tank convoy view!)
      const railH = 1.05;
      const postCount = Math.max(8, Math.round(len / 2.2));

      for (const side of [-1, 1]) {
        const sx = side * (halfW - 0.28);

        // Weathered sandstone-concrete bridge parapet curb
        intactBatch.add(new THREE.BoxGeometry(0.62, 0.56, len), concreteMat, {
          x: sx,
          y: 0.22,
          uvScaleX: 0.3,
          uvScaleY: 2.33,
          castShadow: true,
          receiveShadow: true,
        });

        // Lower weathered steel box girder along outer deck edge
        intactBatch.add(new THREE.BoxGeometry(0.28, 0.52, len * 0.99), steelMat, {
          x: side * (halfW + 0.06),
          y: -0.14,
          castShadow: true,
        });

        // Sleek dual horizontal steel highway guardrails
        intactBatch.add(new THREE.BoxGeometry(0.14, 0.14, len * 0.96), steelMat, {
          x: sx,
          y: railH,
          colorHex: DARK_STEEL_TINT,
          castShadow: true,
        });
        intactBatch.add(new THREE.BoxGeometry(0.12, 0.10, len * 0.96), steelMat, {
          x: sx,
          y: railH - 0.34,
          colorHex: DARK_STEEL_TINT,
          castShadow: false,
        });

        // Evenly spaced steel railing stanchions & bridgehead concrete bollards
        for (let i = 0; i <= postCount; i++) {
          const z = -len * 0.48 + (i / postCount) * (len * 0.96);
          const isEnd = i === 0 || i === postCount;
          if (isEnd) {
            intactBatch.add(new THREE.BoxGeometry(0.72, 1.25, 0.72), concreteMat, {
              x: sx,
              y: 0.52,
              z,
              castShadow: true,
              receiveShadow: true,
            });
            // Subtle warm amber reflector cap on bridgehead bollards
            intactBatch.add(new THREE.BoxGeometry(0.22, 0.16, 0.22), bridgeBeaconMat, {
              x: sx,
              y: 1.22,
              z,
              castShadow: false,
            });
          } else {
            intactBatch.add(new THREE.BoxGeometry(0.16, railH - 0.35, 0.16), steelMat, {
              x: sx,
              y: 0.38 + (railH - 0.35) * 0.5,
              z,
              colorHex: DARK_STEEL_TINT,
              castShadow: true,
            });
          }
        }
      }

      // Textured concrete river support piers, bolster caps & end abutments
      for (const zFrac of [-0.46, -0.18, 0.18, 0.46]) {
        const isEnd = Math.abs(zFrac) > 0.4;
        const pierW = isEnd ? wid + 0.9 : wid * 0.78;
        const pierD = isEnd ? 2.5 : 1.4;
        intactBatch.add(new THREE.BoxGeometry(pierW, 8.6, pierD), concreteMat, {
          y: -4.6,
          z: len * zFrac,
          castShadow: true,
          receiveShadow: true,
        });

        intactBatch.add(new THREE.BoxGeometry(pierW + 0.35, 0.48, pierD + 0.32), concreteMat, {
          y: -0.62,
          z: len * zFrac,
          castShadow: false,
          receiveShadow: true,
        });
      }

      intactBatch.flush(intactGroup);

      // --- COLLAPSED RUINS GROUP (merged by material -> 4 static meshes + smoke) ---
      const ruinedGroup = new THREE.Group();
      bridgeRoot.add(ruinedGroup);
      const ruinedBatch = new GeoBatcher();

      // Fractured mid-river concrete pier stumps sticking out of water
      for (const zFrac of [-0.18, 0.18]) {
        ruinedBatch.add(new THREE.BoxGeometry(wid * 0.74, 5.2, 1.35), charredConcreteMat, {
          y: -4.6,
          z: len * zFrac,
          rz: zFrac * 0.14,
          castShadow: false,
          receiveShadow: true,
        });

        ruinedBatch.add(new THREE.DodecahedronGeometry(0.9, 1), charredConcreteMat, {
          x: zFrac * 3.5,
          y: -2.05,
          z: len * zFrac,
          sx: 1.6,
          sy: 0.45,
          sz: 0.9,
          castShadow: false,
          receiveShadow: true,
        });
      }

      // Broken concrete abutments, plunging snapped decks, twisted girders & rebar at both ends
      for (const endSign of [-1, 1]) {
        ruinedBatch.add(new THREE.BoxGeometry(wid + 0.85, 8.2, 2.7), charredConcreteMat, {
          y: -4.3,
          z: endSign * len * 0.46,
          castShadow: false,
          receiveShadow: true,
        });

        ruinedBatch.add(new THREE.BoxGeometry(wid * 0.95, 0.56, len * 0.34), charredAsphaltMat, {
          y: -1.68,
          z: endSign * len * 0.27,
          rx: endSign * 0.46,
          rz: endSign * 0.09,
          castShadow: false,
          receiveShadow: true,
        });

        ruinedBatch.add(new THREE.BoxGeometry(0.22, 0.03, 1.35), paintMat, {
          y: -1.05,
          z: endSign * len * 0.33,
          rx: endSign * 0.46,
          colorHex: 0xecc03c,
          castShadow: false,
        });

        for (const side of [-1, 1]) {
          const sx = side * (halfW - 0.35);
          ruinedBatch.add(new THREE.BoxGeometry(0.32, 0.34, len * 0.38), charredSteelMat, {
            x: sx,
            y: -0.45 + side * 0.28,
            z: endSign * len * 0.22,
            rx: endSign * (0.52 + side * 0.14),
            ry: side * endSign * 0.22,
            rz: side * 0.18,
            castShadow: false,
          });

          ruinedBatch.add(new THREE.BoxGeometry(0.26, 2.2, 0.26), charredSteelMat, {
            x: sx,
            y: 0.82,
            z: endSign * len * 0.43,
            rx: -endSign * 0.32,
            rz: side * 0.18,
            castShadow: false,
          });
        }

        ruinedBatch.add(new THREE.BoxGeometry(wid * 0.72, 0.26, 0.3), charredSteelMat, {
          x: endSign * 0.6,
          y: 0.45,
          z: endSign * len * 0.35,
          rx: endSign * 0.35,
          ry: endSign * 0.28,
          rz: -endSign * 0.42,
          castShadow: false,
        });

        for (let k = 0; k < 4; k++) {
          const rx = lerp(-halfW * 0.72, halfW * 0.72, k / 3);
          ruinedBatch.add(new THREE.DodecahedronGeometry(0.45 + (k % 2) * 0.18, 0), charredConcreteMat, {
            x: rx,
            y: -0.15,
            z: endSign * len * 0.39,
            sx: 1.2,
            sy: 0.65,
            sz: 1.1,
            castShadow: false,
          });

          ruinedBatch.add(new THREE.CylinderGeometry(0.03, 0.035, 1.55, 5), charredSteelMat, {
            x: rx,
            y: -0.25,
            z: endSign * len * 0.35,
            rx: Math.PI * 0.5 + endSign * (0.25 + (k % 2) * 0.18),
            rz: (k - 1.5) * 0.22,
            castShadow: false,
          });
        }
      }

      ruinedBatch.flush(ruinedGroup);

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

      // --- TWO BRIDGE REPAIR HUTS (static geometry merged globally + beacons instanced) ---
      const hutBeacons = [];
      const huts = [b.hutA, b.hutB].filter(Boolean);

      for (const h of huts) {
        const hy = this._heightAt(state, h.x, h.z);
        hutPos.set(h.x, hy, h.z);
        hutQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        hutMat4.compose(hutPos, hutQuat, hutScale);

        const addHutPart = (geo, mat, lx, ly, lz, lrx = 0, lry = 0, lrz = 0, colorHex = null) => {
          localPos.set(lx, ly, lz);
          localEuler.set(lrx, lry, lrz, 'XYZ');
          localQuat.setFromEuler(localEuler);
          hutLocalMat4.compose(localPos, localQuat, hutScale);
          hutCombinedMat4.multiplyMatrices(hutMat4, hutLocalMat4);
          hutStaticBatch.add(geo, mat, {
            matrix: hutCombinedMat4,
            colorHex,
            castShadow: false,
            receiveShadow: true,
          });
        };

        addHutPart(new THREE.BoxGeometry(2.4, 1.95, 2.2), concreteMat, 0, 0.975, 0);
        addHutPart(new THREE.BoxGeometry(2.75, 0.26, 2.55), steelMat, 0, 2.04, 0, 0, 0, 0.08);
        addHutPart(new THREE.BoxGeometry(0.86, 1.48, 0.08), steelMat, 0, 0.82, 1.11, 0, 0, 0, DARK_STEEL_TINT);
        addHutPart(new THREE.BoxGeometry(0.42, 0.62, 0.22), steelMat, 1.26, 1.15, 0, 0, 0, 0, DARK_STEEL_TINT);
        addHutPart(new THREE.BoxGeometry(2.48, 0.24, 2.28), paintMat, 0, 0.26, 0, 0, 0, 0, 0xe6ab22);
        addHutPart(new THREE.CylinderGeometry(0.16, 0.22, 0.34, 8), steelMat, 0, 2.28, 0, 0, 0, 0, DARK_STEEL_TINT);

        const hutIdx = allHuts.length;
        const hutRec = { idx: hutIdx, x: h.x, y: hy, z: h.z };
        allHuts.push(hutRec);
        hutBeacons.push(hutRec);
      }

      const entry = {
        bridge: b,
        intactGroup,
        ruinedGroup,
        hutBeacons,
        smokePuffs,
        destroyed: !!b.destroyed,
      };
      builtEntries.push(entry);
      this._bridgeEntries.set(b.id, entry);
    }

    // Flush all static repair hut meshes globally (3 draw calls for ALL bridges!)
    hutStaticBatch.flush(this.root);

    // Create 3 shared InstancedMeshes for all repair hut beacons, halos, and alert rings
    if (allHuts.length > 0) {
      const { halo } = this._getLampTextures();
      const count = allHuts.length;

      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      this._hutBeaconInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.32, 10, 8), beaconMat, count);
      this._hutBeaconInst.frustumCulled = false;
      this._hutBeaconInst.castShadow = false;
      this.root.add(this._hutBeaconInst);

      const haloMat = new THREE.MeshBasicMaterial({
        map: halo || null,
        color: 0xffffff,
        transparent: true,
        opacity: 1.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      this._hutHaloInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.76, 10, 8), haloMat, count);
      this._hutHaloInst.frustumCulled = false;
      this._hutHaloInst.castShadow = false;
      this.root.add(this._hutHaloInst);

      const ringGeo = new THREE.RingGeometry(1.45, 2.0, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1.0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this._hutRingInst = new THREE.InstancedMesh(ringGeo, ringMat, count);
      this._hutRingInst.frustumCulled = false;
      this._hutRingInst.castShadow = false;
      this._hutRingInst.visible = false;
      this.root.add(this._hutRingInst);

      for (const entry of builtEntries) {
        this._setBridgeState(entry, entry.destroyed);
      }
    }
  }

  _setBridgeState(entry, destroyed) {
    entry.destroyed = destroyed;
    entry.intactGroup.visible = !destroyed;
    entry.ruinedGroup.visible = destroyed;

    if (!this._hutBeaconInst || !this._hutHaloInst || !this._hutRingInst) return;
    const hex = destroyed ? 0xff9a18 : 0x34f078;
    const haloScale = destroyed ? 1.25 : 0.92;
    const haloBright = destroyed ? 0.85 : 0.42;

    for (const hb of entry.hutBeacons) {
      this._dummy.rotation.set(0, 0, 0);

      // Beacon dome
      this._dummy.position.set(hb.x, hb.y + 2.58, hb.z);
      this._dummy.scale.setScalar(1.0);
      this._dummy.updateMatrix();
      this._hutBeaconInst.setMatrixAt(hb.idx, this._dummy.matrix);
      this._colorTmp.setHex(hex);
      this._hutBeaconInst.setColorAt(hb.idx, this._colorTmp);

      // Halo orb
      this._dummy.scale.setScalar(haloScale);
      this._dummy.updateMatrix();
      this._hutHaloInst.setMatrixAt(hb.idx, this._dummy.matrix);
      this._colorTmp.setHex(hex).multiplyScalar(haloBright);
      this._hutHaloInst.setColorAt(hb.idx, this._colorTmp);

      // Ground alert ring (scaled out when bridge intact)
      this._dummy.position.set(hb.x, hb.y + 0.16, hb.z);
      this._dummy.scale.setScalar(destroyed ? 1.0 : 0.0001);
      this._dummy.updateMatrix();
      this._hutRingInst.setMatrixAt(hb.idx, this._dummy.matrix);
      this._colorTmp.setHex(0xffaa22).multiplyScalar(destroyed ? 0.8 : 0.0);
      this._hutRingInst.setColorAt(hb.idx, this._colorTmp);
    }

    let anyDestroyed = false;
    for (const e of this._bridgeEntries.values()) {
      if (e.destroyed) {
        anyDestroyed = true;
        break;
      }
    }
    this._hutRingInst.visible = anyDestroyed;

    this._hutBeaconInst.instanceMatrix.needsUpdate = true;
    this._hutHaloInst.instanceMatrix.needsUpdate = true;
    this._hutRingInst.instanceMatrix.needsUpdate = true;
    if (this._hutBeaconInst.instanceColor) this._hutBeaconInst.instanceColor.needsUpdate = true;
    if (this._hutHaloInst.instanceColor) this._hutHaloInst.instanceColor.needsUpdate = true;
    if (this._hutRingInst.instanceColor) this._hutRingInst.instanceColor.needsUpdate = true;
  }

  // ==========================================================================
  // 3. URBAN GARRISONABLE BUILDINGS (Batched PBR Facades, Rooftops, Bunkers & Ruins)
  // ==========================================================================
  _buildGarrisons(state) {
    const garrisons = state.garrisons || [];
    if (garrisons.length === 0) return;

    const sandbagMat = this._makePBRMat('rock', 1.4, 1.4, {
      color: 0xbda782,
      roughness: 0.94,
      metalness: 0.02,
      normalScale: 0.55,
    });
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
    const puffGeoShared = new THREE.DodecahedronGeometry(0.68, 1);

    // Helper: add 4 crisp concrete rooftop parapet walls + recessed tar/steel roof slab into batch
    const addParapetRoof = (batch, w, d, topY, parapetH, parapetT, concMat, roofMat, castWallShadow, roofTint = 0x4c4e52) => {
      batch.add(new THREE.BoxGeometry(w - parapetT * 1.4, 0.14, d - parapetT * 1.4), roofMat, {
        y: topY + 0.02,
        colorHex: roofMat === concMat ? roofTint : null,
        castShadow: false,
        receiveShadow: true,
      });

      const fbGeo = new THREE.BoxGeometry(w + 0.06, parapetH, parapetT);
      for (const sz of [-1, 1]) {
        batch.add(fbGeo, concMat, {
          reuse: true,
          y: topY + parapetH * 0.5,
          z: sz * (d * 0.5 - parapetT * 0.45),
          castShadow: castWallShadow,
          receiveShadow: true,
        });
      }
      fbGeo.dispose();

      const lrGeo = new THREE.BoxGeometry(parapetT, parapetH, d - parapetT * 1.4);
      for (const sx of [-1, 1]) {
        batch.add(lrGeo, concMat, {
          reuse: true,
          x: sx * (w * 0.5 - parapetT * 0.45),
          y: topY + parapetH * 0.5,
          castShadow: castWallShadow,
          receiveShadow: true,
        });
      }
      lrGeo.dispose();
    };

    // Helper: add realistic rooftop HVAC unit into batch
    const addHvacUnit = (batch, x, y, z, scale, steelMat, concMat) => {
      batch.add(new THREE.BoxGeometry(1.1 * scale, 0.58 * scale, 0.85 * scale), steelMat, {
        x,
        y: y + 0.29 * scale,
        z,
        castShadow: false,
        receiveShadow: true,
      });
      batch.add(new THREE.CylinderGeometry(0.28 * scale, 0.28 * scale, 0.08 * scale, 10), concMat, {
        x: x - 0.2 * scale,
        y: y + 0.6 * scale,
        z,
        colorHex: 0x161a1e,
        castShadow: false,
      });
      batch.add(new THREE.BoxGeometry(0.32 * scale, 0.34 * scale, 0.62 * scale), concMat, {
        x: x + 0.45 * scale,
        y: y + 0.3 * scale,
        z,
        colorHex: 0x161a1e,
        castShadow: false,
      });
      batch.add(new THREE.BoxGeometry(0.28 * scale, 0.22 * scale, 0.55 * scale), steelMat, {
        x: x + 0.22 * scale,
        y: y + 0.14 * scale,
        z: z + 0.52 * scale,
        castShadow: false,
      });
    };

    // Helper: add projecting steel & canopy entry awning + dark doorway recess into batch
    const addEntryAwning = (batch, w, d, steelMat, concMat) => {
      const doorW = Math.min(1.65, w * 0.38);
      batch.add(new THREE.BoxGeometry(doorW, 1.38, 0.12), concMat, {
        y: 0.72,
        z: d * 0.5 + 0.02,
        colorHex: 0x161a1e,
        castShadow: false,
      });
      batch.add(new THREE.BoxGeometry(doorW + 0.65, 0.14, 0.88), concMat, {
        y: 1.54,
        z: d * 0.5 + 0.44,
        rx: 0.14,
        colorHex: 0x2a3642,
        castShadow: false,
      });
      batch.add(new THREE.BoxGeometry(doorW + 0.7, 0.07, 0.08), steelMat, {
        y: 1.48,
        z: d * 0.5 + 0.88,
        castShadow: false,
      });

      const colGeo = new THREE.CylinderGeometry(0.04, 0.045, 1.48, 6);
      for (const sx of [-1, 1]) {
        batch.add(colGeo, steelMat, {
          reuse: true,
          x: sx * (doorW * 0.5 + 0.22),
          y: 0.74,
          z: d * 0.5 + 0.8,
          castShadow: false,
        });
      }
      colGeo.dispose();
    };

    // Helper: add all recessed framed glowing garrison window bays into batch (24 panes -> 1 draw call!)
    const addGarrisonWindowBays = (batch, w, d, yBase, floorH, floors, windowMat, frameMat) => {
      const bayGeoZ = new THREE.BoxGeometry(w * 0.22, floorH * 0.44, 0.09);
      const sillGeoZ = new THREE.BoxGeometry(w * 0.25, 0.08, 0.15);
      const bayGeoX = new THREE.BoxGeometry(0.09, floorH * 0.44, d * 0.22);
      const sillGeoX = new THREE.BoxGeometry(0.15, 0.08, d * 0.25);

      for (let f = 0; f < floors; f++) {
        const fy = yBase + (f + 0.52) * floorH;
        for (const sz of [-1, 1]) {
          for (const bx of [-0.26, 0.26]) {
            batch.add(bayGeoZ, windowMat, {
              reuse: true,
              x: bx * w,
              y: fy,
              z: sz * (d * 0.5 + 0.025),
              castShadow: false,
            });
            batch.add(sillGeoZ, frameMat, {
              reuse: true,
              x: bx * w,
              y: fy - floorH * 0.25,
              z: sz * (d * 0.5 + 0.055),
              castShadow: false,
            });
          }
        }
        for (const sx of [-1, 1]) {
          for (const bz of [-0.26, 0.26]) {
            batch.add(bayGeoX, windowMat, {
              reuse: true,
              x: sx * (w * 0.5 + 0.025),
              y: fy,
              z: bz * d,
              castShadow: false,
            });
            batch.add(sillGeoX, frameMat, {
              reuse: true,
              x: sx * (w * 0.5 + 0.055),
              y: fy - floorH * 0.25,
              z: bz * d,
              castShadow: false,
            });
          }
        }
      }

      bayGeoZ.dispose();
      sillGeoZ.dispose();
      bayGeoX.dispose();
      sillGeoX.dispose();
    };

    const allBeacons = [];
    const allPips = [];

    const toWorld = (gx, gy, gz, yaw, lx, ly, lz) => {
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      return {
        x: gx + lx * c + lz * s,
        y: gy + ly,
        z: gz - lx * s + lz * c,
      };
    };

    for (let idx = 0; idx < garrisons.length; idx++) {
      const g = garrisons[idx];
      const gy = g.y !== undefined ? g.y : this._heightAt(state, g.x, g.z);
      const style = g.urbanStyle ?? idx % 3;
      const r = g.radius || 3.2;
      const yaw = g.yaw ?? (idx * 1.17) % (Math.PI * 2);

      const root = new THREE.Group();
      root.position.set(g.x, gy, g.z);
      root.rotation.y = yaw;
      this.root.add(root);

      const intactGroup = new THREE.Group();
      root.add(intactGroup);
      const intactBatch = new GeoBatcher();

      // Per-garrison PBR materials so individual buildings darken/scorch independently when damaged!
      const damageMats = [];
      const regDamageMat = (mat, baseHex) => {
        damageMats.push({ mat, base: new THREE.Color(baseHex) });
        return mat;
      };

      const concBaseHex = 0xd0cdc5;
      const concMat = regDamageMat(
        this._makePBRMat('concrete', 1.2, 1.2, {
          color: concBaseHex,
          roughness: 0.86,
          metalness: 0.06,
          normalScale: 1.05,
          vertexColors: true,
        }),
        concBaseHex
      );
      const steelMat = regDamageMat(
        this._makePBRMat('steel', 1.2, 1.2, {
          color: 0xc2ccd6,
          roughness: 0.46,
          metalness: 0.56,
          normalScale: 1.15,
          envMapIntensity: 1.55,
        }),
        0xc2ccd6
      );

      // Recessed reflective warm-lit urban garrison windows (1 merged mesh per building)
      const windowMat = new THREE.MeshStandardMaterial({
        color: 0x243444,
        emissive: 0x4e6e84,
        emissiveIntensity: 0.72,
        roughness: 0.14,
        metalness: 0.82,
        envMapIntensity: 1.8,
      });

      let smokeBaseY = 3.2;
      let beaconLocal = { x: 0, y: 3.55, z: 0 };
      const pipLocals = [];

      if (style === 0 || style === 'office' || style === 'tower') {
        // --- MULTI-STORY URBAN OFFICE TOWER (4 merged draw calls vs ~75!) ---
        const w = r * 1.42;
        const plinthH = 1.65;
        const bodyH = r * 1.95;
        const totalH = plinthH + bodyH;
        smokeBaseY = totalH * 0.78;

        intactBatch.add(new THREE.BoxGeometry(w + 0.18, plinthH, w + 0.18), concMat, {
          y: plinthH * 0.5,
          castShadow: true,
          receiveShadow: true,
        });
        intactBatch.add(new THREE.BoxGeometry(w + 0.36, 0.22, w + 0.36), concMat, {
          y: plinthH + 0.08,
          castShadow: false,
          receiveShadow: true,
        });

        addEntryAwning(intactBatch, w, w + 0.18, steelMat, concMat);

        const facadeTint = idx % 2 === 0 ? 0xe4e0d8 : 0xd4dce2;
        const facadeMat = regDamageMat(
          this._makePBRMat('facade', 1, 1, {
            color: facadeTint,
            roughness: 0.72,
            metalness: 0.14,
            normalScale: 1.25,
            envMapIntensity: 1.05,
          }),
          facadeTint
        );
        intactBatch.add(buildFacadeWallsGeometry(w, bodyH, w, 0.5, 0.5, 0.5, 0.5), facadeMat, {
          y: plinthH + bodyH * 0.5,
          castShadow: true,
          receiveShadow: true,
        });

        const pilGeo = new THREE.BoxGeometry(0.32, bodyH + 0.12, 0.32);
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            intactBatch.add(pilGeo, concMat, {
              reuse: true,
              x: sx * (w * 0.5 - 0.04),
              y: plinthH + bodyH * 0.5,
              z: sz * (w * 0.5 - 0.04),
              castShadow: false,
              receiveShadow: true,
            });
          }
        }
        pilGeo.dispose();

        addGarrisonWindowBays(intactBatch, w, w, plinthH + bodyH * 0.08, bodyH * 0.28, 3, windowMat, steelMat);
        addParapetRoof(intactBatch, w, w, totalH, 0.44, 0.26, concMat, concMat, true);

        const pentW = w * 0.46;
        const pentH = 1.15;
        intactBatch.add(new THREE.BoxGeometry(pentW, pentH, pentW), concMat, {
          x: -w * 0.15,
          y: totalH + pentH * 0.5,
          z: -w * 0.14,
          castShadow: true,
          receiveShadow: true,
        });
        intactBatch.add(new THREE.BoxGeometry(pentW + 0.14, 0.12, pentW + 0.14), steelMat, {
          x: -w * 0.15,
          y: totalH + pentH + 0.06,
          z: -w * 0.14,
          castShadow: false,
        });

        addHvacUnit(intactBatch, w * 0.22, totalH + 0.08, w * 0.14, 0.92, steelMat, concMat);
        addHvacUnit(intactBatch, w * 0.22, totalH + 0.08, -w * 0.22, 0.72, steelMat, concMat);

        const mastBaseY = totalH + pentH + 0.12;
        intactBatch.add(new THREE.CylinderGeometry(0.045, 0.085, 2.75, 6), steelMat, {
          x: -w * 0.15,
          y: mastBaseY + 1.37,
          z: -w * 0.14,
          castShadow: false,
        });
        for (const cy of [0.85, 1.65]) {
          intactBatch.add(new THREE.BoxGeometry(0.95 - cy * 0.22, 0.05, 0.05), steelMat, {
            x: -w * 0.15,
            y: mastBaseY + cy,
            z: -w * 0.14,
            castShadow: false,
          });
        }

        beaconLocal = { x: -w * 0.15, y: mastBaseY + 2.82, z: -w * 0.14 };
        for (let s = 0; s < 3; s++) {
          pipLocals.push({ x: (s - 1) * 0.88, y: totalH + 0.56, z: w * 0.44 });
        }
      } else if (style === 'apartment') {
        // --- 3-STORY URBAN APARTMENT BLOCK (4 merged draw calls vs ~55!) ---
        const w = r * 1.64;
        const d = r * 1.24;
        const plinthH = 1.25;
        const bodyH = r * 1.42;
        const totalH = plinthH + bodyH;
        smokeBaseY = totalH * 0.76;

        intactBatch.add(new THREE.BoxGeometry(w + 0.14, plinthH, d + 0.14), concMat, {
          y: plinthH * 0.5,
          castShadow: true,
          receiveShadow: true,
        });
        addEntryAwning(intactBatch, w, d + 0.14, steelMat, concMat);

        const facadeTint = 0xddd6ca;
        const facadeMat = regDamageMat(
          this._makePBRMat('facade', 1, 1, {
            color: facadeTint,
            roughness: 0.76,
            metalness: 0.12,
            normalScale: 1.2,
          }),
          facadeTint
        );
        intactBatch.add(buildFacadeWallsGeometry(w, bodyH, d, 0.5, 0.375, 0.375, 0.375), facadeMat, {
          y: plinthH + bodyH * 0.5,
          castShadow: true,
          receiveShadow: true,
        });

        addGarrisonWindowBays(intactBatch, w, d, plinthH + bodyH * 0.1, bodyH * 0.42, 2, windowMat, steelMat);
        addParapetRoof(intactBatch, w, d, totalH, 0.4, 0.24, concMat, concMat, true);

        intactBatch.add(new THREE.BoxGeometry(1.4, 0.95, 1.3), concMat, {
          x: -w * 0.22,
          y: totalH + 0.48,
          z: -d * 0.12,
          castShadow: true,
          receiveShadow: true,
        });
        addHvacUnit(intactBatch, w * 0.2, totalH + 0.08, 0.05, 0.85, steelMat, concMat);
        intactBatch.add(new THREE.CylinderGeometry(0.04, 0.07, 2.2, 6), steelMat, {
          x: -w * 0.22,
          y: totalH + 2.05,
          z: -d * 0.12,
          castShadow: false,
        });

        beaconLocal = { x: -w * 0.22, y: totalH + 3.2, z: -d * 0.12 };
        for (let s = 0; s < 3; s++) {
          pipLocals.push({ x: (s - 1) * 0.9, y: totalH + 0.52, z: d * 0.42 });
        }
      } else if (style === 1 || style === 'warehouse') {
        // --- INDUSTRIAL CONCRETE & RIVETED STEEL WAREHOUSE (3 merged draw calls vs ~35!) ---
        const w = r * 1.82;
        const d = r * 1.38;
        const h = r * 1.24;
        smokeBaseY = h * 0.85;

        const lowerH = h * 0.54;
        const upperH = h * 0.46;

        intactBatch.add(new THREE.BoxGeometry(w, lowerH, d), concMat, {
          y: lowerH * 0.5,
          castShadow: true,
          receiveShadow: true,
        });

        intactBatch.add(new THREE.BoxGeometry(w - 0.06, upperH, d - 0.06), steelMat, {
          y: lowerH + upperH * 0.5,
          uvScaleX: 2.08,
          uvScaleY: 0.625,
          castShadow: true,
          receiveShadow: true,
        });

        const colGeo = new THREE.BoxGeometry(0.24, h + 0.1, 0.24);
        for (const sz of [-1, 1]) {
          for (let c = -1; c <= 1; c++) {
            intactBatch.add(colGeo, steelMat, {
              reuse: true,
              x: c * w * 0.36,
              y: h * 0.5,
              z: sz * (d * 0.5 + 0.04),
              castShadow: false,
            });
          }
        }
        colGeo.dispose();

        intactBatch.add(new THREE.BoxGeometry(2.1, 1.9, 0.12), concMat, {
          y: 0.96,
          z: d * 0.5 + 0.04,
          colorHex: 0x161a1e,
          castShadow: false,
        });
        intactBatch.add(new THREE.BoxGeometry(2.7, 0.14, 0.95), steelMat, {
          y: 2.08,
          z: d * 0.5 + 0.48,
          rx: 0.16,
          castShadow: false,
        });

        intactBatch.add(new THREE.BoxGeometry(w * 0.78, 0.52, d + 0.06), windowMat, {
          y: lowerH + upperH * 0.5,
          castShadow: false,
        });
        intactBatch.add(new THREE.BoxGeometry(w + 0.06, 0.52, d * 0.72), windowMat, {
          y: lowerH + upperH * 0.5,
          castShadow: false,
        });

        addParapetRoof(intactBatch, w, d, h, 0.36, 0.22, concMat, steelMat, false);
        addHvacUnit(intactBatch, -w * 0.24, h + 0.08, 0, 1.0, steelMat, concMat);
        addHvacUnit(intactBatch, w * 0.24, h + 0.08, 0, 0.95, steelMat, concMat);
        intactBatch.add(new THREE.CylinderGeometry(0.045, 0.075, 2.1, 6), steelMat, {
          y: h + 1.15,
          z: -d * 0.2,
          castShadow: false,
        });

        beaconLocal = { x: 0, y: h + 2.28, z: -d * 0.2 };
        for (let s = 0; s < 3; s++) {
          pipLocals.push({ x: (s - 1) * 0.92, y: h + 0.48, z: d * 0.42 });
        }
      } else {
        // --- FORTIFIED CONCRETE MILITARY BUNKER (4 merged draw calls vs ~50!, 0 shadow waste on sandbags!) ---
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

        intactBatch.add(new THREE.CylinderGeometry(r * 0.98, r * 1.18, 2.15, 8), bunkerConcMat, {
          y: 1.075,
          castShadow: false,
          receiveShadow: true,
        });
        intactBatch.add(new THREE.CylinderGeometry(r * 0.94, r * 1.06, 0.44, 8), bunkerConcMat, {
          y: 2.34,
          castShadow: false,
          receiveShadow: true,
        });

        intactBatch.add(new THREE.CylinderGeometry(r * 0.99, r * 1.02, 0.42, 8), windowMat, {
          y: 1.56,
          castShadow: false,
        });

        intactBatch.add(new THREE.CylinderGeometry(r * 1.04, r * 1.08, 0.22, 8), bunkerSteelMat, {
          y: 1.88,
          castShadow: false,
        });
        intactBatch.add(new THREE.CylinderGeometry(r * 1.06, r * 1.09, 0.18, 8), bunkerSteelMat, {
          y: 1.26,
          castShadow: false,
        });

        const mulGeo = new THREE.BoxGeometry(0.32, 0.62, 0.34);
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2 + Math.PI / 8;
          intactBatch.add(mulGeo, bunkerSteelMat, {
            reuse: true,
            x: Math.sin(ang) * r * 1.02,
            y: 1.56,
            z: Math.cos(ang) * r * 1.02,
            ry: ang,
            castShadow: false,
          });
        }
        mulGeo.dispose();

        intactBatch.add(new THREE.CylinderGeometry(r * 0.48, r * 0.62, 0.68, 8), bunkerSteelMat, {
          y: 2.86,
          castShadow: false,
        });
        intactBatch.add(new THREE.CylinderGeometry(r * 0.36, r * 0.4, 0.16, 10), bunkerSteelMat, {
          y: 3.24,
          castShadow: false,
        });
        intactBatch.add(new THREE.CylinderGeometry(0.025, 0.04, 1.55, 5), bunkerSteelMat, {
          x: r * 0.34,
          y: 3.45,
          z: -r * 0.2,
          castShadow: false,
        });

        // Protective 2-course sandbag rim merged into 1 mesh, castShadow = false!
        const bagGeo = new THREE.BoxGeometry(0.82, 0.32, 0.46);
        const bagCount = 14;
        for (let layer = 0; layer < 2; layer++) {
          const ringR = r * 1.24 - layer * 0.05;
          for (let i = 0; i < bagCount; i++) {
            const ang = ((i + layer * 0.5) / bagCount) * Math.PI * 2;
            intactBatch.add(bagGeo, sandbagMat, {
              reuse: true,
              x: Math.cos(ang) * ringR,
              y: 0.16 + layer * 0.28,
              z: Math.sin(ang) * ringR,
              ry: -ang + Math.PI * 0.5,
              castShadow: false,
              receiveShadow: true,
            });
          }
        }
        bagGeo.dispose();

        beaconLocal = { x: 0, y: 3.55, z: 0 };
        for (let s = 0; s < 3; s++) {
          const ang = (s - 1) * 0.55;
          pipLocals.push({ x: Math.sin(ang) * r * 0.72, y: 2.62, z: Math.cos(ang) * r * 0.72 });
        }
      }

      intactBatch.flush(intactGroup);

      // Record world-space beacon + squad pip instances for batched InstancedMeshes
      const beaconWorld = toWorld(g.x, gy, g.z, yaw, beaconLocal.x, beaconLocal.y, beaconLocal.z);
      const beaconIdx = allBeacons.length;
      allBeacons.push({ pos: beaconWorld });

      const pipIndices = [];
      const pipWorlds = [];
      for (const pl of pipLocals) {
        const pw = toWorld(g.x, gy, g.z, yaw, pl.x, pl.y, pl.z);
        pipIndices.push(allPips.length);
        pipWorlds.push(pw);
        allPips.push({ pos: pw, yaw });
      }

      // Damage dark smoke puffs (hidden until HP < 55%)
      const smokePuffs = [];
      for (let i = 0; i < 4; i++) {
        const pm = new THREE.MeshBasicMaterial({
          color: 0x181513,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const puff = new THREE.Mesh(puffGeoShared, pm);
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

      // --- COLLAPSED CONCRETE RUBBLE & REBAR RUIN PILE (3 merged meshes, castShadow = false!) ---
      const rubbleGroup = new THREE.Group();
      rubbleGroup.visible = false;
      const rubbleBatch = new GeoBatcher();

      const moundGeo = applyTriplanarUVs(new THREE.DodecahedronGeometry(r * 0.98, 1), 0.55);
      rubbleBatch.add(moundGeo, charredRubbleMat, {
        y: 0.34,
        sx: 1.24,
        sy: 0.42,
        sz: 1.18,
        castShadow: false,
        receiveShadow: true,
      });

      const slabs = [
        { w: r * 0.95, h: 0.32, d: r * 0.68, x: 0.55, y: 0.62, z: -0.25, rx: 0.32, ry: 0.58, rz: -0.28 },
        { w: r * 0.82, h: 0.28, d: r * 0.55, x: -0.72, y: 0.54, z: 0.38, rx: -0.26, ry: -0.72, rz: 0.36 },
        { w: 0.36, h: r * 0.62, d: r * 0.85, x: -r * 0.52, y: r * 0.28, z: -r * 0.42, rx: 0.08, ry: 0.18, rz: 0.16 },
      ];
      for (const sl of slabs) {
        rubbleBatch.add(new THREE.BoxGeometry(sl.w, sl.h, sl.d), charredSlabMat, {
          x: sl.x,
          y: sl.y,
          z: sl.z,
          rx: sl.rx,
          ry: sl.ry,
          rz: sl.rz,
          castShadow: false,
          receiveShadow: true,
        });
      }

      rubbleBatch.add(new THREE.BoxGeometry(0.24, 0.26, r * 1.15), charredGirderMat, {
        x: 0.32,
        y: 0.86,
        z: 0.18,
        rx: -0.48,
        ry: 0.65,
        rz: 0.25,
        castShadow: false,
      });

      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2 + 0.4;
        const distR = r * (0.28 + (k % 3) * 0.18);
        rubbleBatch.add(new THREE.CylinderGeometry(0.028, 0.034, 1.35 + (k % 2) * 0.45, 5), charredGirderMat, {
          x: Math.cos(a) * distR,
          y: 0.72 + (k % 2) * 0.22,
          z: Math.sin(a) * distR,
          rx: (k % 2 === 0 ? 1 : -1) * 0.45,
          ry: a,
          rz: 0.38,
          castShadow: false,
        });
      }

      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + 0.8;
        rubbleBatch.add(new THREE.DodecahedronGeometry(0.38 + (k % 2) * 0.14, 0), charredSlabMat, {
          x: Math.cos(a) * r * 1.05,
          y: 0.18,
          z: Math.sin(a) * r * 1.05,
          sx: 1.25,
          sy: 0.55,
          sz: 0.95,
          castShadow: false,
          receiveShadow: true,
        });
      }

      rubbleBatch.flush(rubbleGroup);
      root.add(rubbleGroup);

      this._garrisonEntries.set(g.id, {
        garrison: g,
        intactGroup,
        rubbleGroup,
        windowMat,
        beaconIdx,
        beaconPos: beaconWorld,
        pipIndices,
        pipWorlds,
        yaw,
        smokePuffs,
        damageMats,
        lastOwner: undefined,
        lastSquadCount: -1,
        lastDead: false,
        lastScorchStep: -1,
      });
    }

    // Build 2 shared InstancedMeshes for ALL garrison beacons and rooftop squad pips across the map
    if (allBeacons.length > 0) {
      const bMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      this._garrisonBeaconInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.27, 8, 6), bMat, allBeacons.length);
      this._garrisonBeaconInst.frustumCulled = false;
      this._garrisonBeaconInst.castShadow = false;
      this._colorTmp.setHex(0x6a7888);
      for (let i = 0; i < allBeacons.length; i++) {
        const p = allBeacons[i].pos;
        this._dummy.position.set(p.x, p.y, p.z);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.setScalar(1);
        this._dummy.updateMatrix();
        this._garrisonBeaconInst.setMatrixAt(i, this._dummy.matrix);
        this._garrisonBeaconInst.setColorAt(i, this._colorTmp);
      }
      this._garrisonBeaconInst.instanceMatrix.needsUpdate = true;
      if (this._garrisonBeaconInst.instanceColor) this._garrisonBeaconInst.instanceColor.needsUpdate = true;
      this.root.add(this._garrisonBeaconInst);
    }

    if (allPips.length > 0) {
      const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      this._garrisonPipInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.44, 0.22, 0.44), pMat, allPips.length);
      this._garrisonPipInst.frustumCulled = false;
      this._garrisonPipInst.castShadow = false;
      this._colorTmp.setHex(0x2a323a);
      for (let i = 0; i < allPips.length; i++) {
        const item = allPips[i];
        this._dummy.position.set(item.pos.x, item.pos.y, item.pos.z);
        this._dummy.rotation.set(0, item.yaw, 0);
        this._dummy.scale.setScalar(1);
        this._dummy.updateMatrix();
        this._garrisonPipInst.setMatrixAt(i, this._dummy.matrix);
        this._garrisonPipInst.setColorAt(i, this._colorTmp);
      }
      this._garrisonPipInst.instanceMatrix.needsUpdate = true;
      if (this._garrisonPipInst.instanceColor) this._garrisonPipInst.instanceColor.needsUpdate = true;
      this.root.add(this._garrisonPipInst);
    }
  }

  // ==========================================================================
  // 4. CAPTURABLE TIBERIUM SPIKES (Frustum-Cullable Derricks + Instanced Rockers & Beacons)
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
      roughness: 0.46,
      metalness: 0.74,
      normalScale: 1.15,
      envMapIntensity: 1.35,
      vertexColors: true,
    });
    const tibPipeMat = new THREE.MeshStandardMaterial({
      color: 0x22ff66,
      emissive: 0x18cc4c,
      emissiveIntensity: 0.95,
      roughness: 0.22,
      metalness: 0.2,
    });

    // Build shared local static geometries once (pad, derrick+tank, pipe) -> 3 draw calls per visible spike, 0 when offscreen!
    const padGeo = new THREE.CylinderGeometry(2.3, 2.55, 0.45, 8);
    padGeo.translate(0, 0.22, 0);

    const pipeGeo = new THREE.CylinderGeometry(0.28, 0.34, 5.4, 8);
    pipeGeo.translate(0, 2.8, 0);

    const derrickBatch = new GeoBatcher();
    const strutGeo = new THREE.CylinderGeometry(0.11, 0.16, 6.2, 6);
    for (let leg = 0; leg < 4; leg++) {
      const a = (leg / 4) * Math.PI * 2 + Math.PI * 0.25;
      derrickBatch.add(strutGeo, steelMat, {
        reuse: true,
        x: Math.cos(a) * 0.85,
        y: 3.2,
        z: Math.sin(a) * 0.85,
        rx: -Math.sin(a) * 0.16,
        rz: Math.cos(a) * 0.16,
      });
    }
    strutGeo.dispose();
    derrickBatch.add(new THREE.CylinderGeometry(0.55, 0.55, 2.4, 10), steelMat, {
      x: 1.25,
      y: 1.55,
      colorHex: 0x586068,
    });
    const derrickGeos = derrickBatch.buckets.get(steelMat).geos;
    const derrickGeo = mergeGeometries(derrickGeos);
    for (let i = 0; i < derrickGeos.length; i++) derrickGeos[i].dispose();
    derrickBatch.buckets.clear();

    // Merge rocker beam + head + counterweight into 1 single vertex-colored InstancedMesh!
    const beamPart = paintGeoColor(new THREE.BoxGeometry(3.4, 0.36, 0.42), 0xffffff);
    const headPart = paintGeoColor(new THREE.BoxGeometry(0.52, 1.05, 0.56), 0x586068);
    headPart.translate(-1.62, -0.22, 0);
    const cwPart = paintGeoColor(new THREE.BoxGeometry(0.75, 0.65, 0.72), 0x586068);
    cwPart.translate(1.52, 0.06, 0);
    const rockerMergedGeo = mergeGeometries([beamPart, headPart, cwPart]);
    beamPart.dispose();
    headPart.dispose();
    cwPart.dispose();

    const count = spikes.length;
    const beaconGeo = new THREE.OctahedronGeometry(0.45, 0);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const ringGeo = new THREE.RingGeometry(2.65, 3.0, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this._spikeBeamInst = new THREE.InstancedMesh(rockerMergedGeo, steelMat, count);
    this._spikeBeamInst.castShadow = true;
    this._spikeBeamInst.receiveShadow = false;
    this._spikeBeamInst.frustumCulled = false;
    this._spikeBeamInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._spikeHeadInst = null;

    this._spikeBeaconInst = new THREE.InstancedMesh(beaconGeo, beaconMat, count);
    this._spikeBeaconInst.castShadow = false;
    this._spikeBeaconInst.frustumCulled = false;
    this._spikeBeaconInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this._spikeRingInst = new THREE.InstancedMesh(ringGeo, ringMat, count);
    this._spikeRingInst.castShadow = false;
    this._spikeRingInst.frustumCulled = false;

    for (let idx = 0; idx < count; idx++) {
      const sp = spikes[idx];
      const sy = sp.y !== undefined ? sp.y : this._heightAt(state, sp.x, sp.z);

      const group = new THREE.Group();
      group.position.set(sp.x, sy, sp.z);

      const pad = new THREE.Mesh(padGeo, padMat);
      pad.castShadow = false;
      pad.receiveShadow = true;
      group.add(pad);

      const derrick = new THREE.Mesh(derrickGeo, steelMat);
      derrick.castShadow = true;
      derrick.receiveShadow = true;
      group.add(derrick);

      const pipe = new THREE.Mesh(pipeGeo, tibPipeMat);
      pipe.castShadow = false;
      group.add(pipe);

      this.root.add(group);

      // Initialize dynamic rocker, beacon & ring instances
      this._dummy.position.set(sp.x, sy + 5.65, sp.z);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.setScalar(1);
      this._dummy.updateMatrix();
      this._spikeBeamInst.setMatrixAt(idx, this._dummy.matrix);

      this._dummy.position.set(sp.x, sy + 6.85, sp.z);
      this._dummy.updateMatrix();
      this._spikeBeaconInst.setMatrixAt(idx, this._dummy.matrix);
      this._colorTmp.setHex(0xd0dce8);
      this._spikeBeaconInst.setColorAt(idx, this._colorTmp);

      this._dummy.position.set(sp.x, sy + 0.12, sp.z);
      this._dummy.updateMatrix();
      this._spikeRingInst.setMatrixAt(idx, this._dummy.matrix);
      this._colorTmp.setHex(0xb0c0d0).multiplyScalar(0.55);
      this._spikeRingInst.setColorAt(idx, this._colorTmp);

      this._spikeEntries.set(sp.id, {
        spike: sp,
        idx,
        x: sp.x,
        y: sy,
        z: sp.z,
        lastOwner: undefined,
        phase: idx * 1.7,
      });
    }

    this._spikeBeamInst.instanceMatrix.needsUpdate = true;
    this._spikeBeaconInst.instanceMatrix.needsUpdate = true;
    this._spikeRingInst.instanceMatrix.needsUpdate = true;
    if (this._spikeBeaconInst.instanceColor) this._spikeBeaconInst.instanceColor.needsUpdate = true;
    if (this._spikeRingInst.instanceColor) this._spikeRingInst.instanceColor.needsUpdate = true;

    this.root.add(this._spikeBeamInst);
    this.root.add(this._spikeBeaconInst);
    this.root.add(this._spikeRingInst);
  }

  // ==========================================================================
  // 5. DYNAMIC RIFLEMAN FOXHOLES (Merged Sandbag Bunker Rings, castShadow = false)
  // ==========================================================================
  _getFoxholeSandbagGeo() {
    if (!this._foxholeGeoCache) {
      const baseR = 1.65;
      const parts = [];
      const bagGeo = new THREE.BoxGeometry(0.68, 0.28, 0.38);
      const bagsPerRing = 10;
      for (let layer = 0; layer < 2; layer++) {
        for (let i = 0; i < bagsPerRing; i++) {
          const ang = ((i + layer * 0.5) / bagsPerRing) * Math.PI * 2;
          const g = bagGeo.clone();
          g.rotateY(-ang + Math.PI * 0.5);
          g.translate(Math.cos(ang) * baseR * 0.88, 0.16 + layer * 0.26, Math.sin(ang) * baseR * 0.88);
          parts.push(g);
        }
      }
      bagGeo.dispose();
      this._foxholeGeoCache = mergeGeometries(parts);
      for (let i = 0; i < parts.length; i++) parts[i].dispose();
    }
    return this._foxholeGeoCache;
  }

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
    pit.castShadow = false;
    pit.receiveShadow = true;
    group.add(pit);

    // All 20 sandbags merged into 1 single draw call with castShadow = false!
    const sandbags = new THREE.Mesh(this._getFoxholeSandbagGeo(), bagMat);
    const scaleR = r / 1.65;
    sandbags.scale.set(scaleR, 1, scaleR);
    sandbags.castShadow = false;
    sandbags.receiveShadow = true;
    group.add(sandbags);

    const trim = new THREE.Mesh(new THREE.RingGeometry(r * 1.05, r * 1.2, 20), teamMat);
    trim.rotation.x = -Math.PI / 2;
    trim.position.y = 0.08;
    trim.castShadow = false;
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
          if (obj.geometry && obj.geometry !== this._foxholeGeoCache) obj.geometry.dispose();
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
      oiltank: [],
      fence: [],
      tent: [],
      crates: [],
    };
    for (const a of anchors) {
      if (groups[a.kind]) groups[a.kind].push(a);
    }

    const addInstanced = (items, geo, mat, castShadow = false, receiveShadow = true) => {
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

    // 1. Concrete Battlefield Ruins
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

    // 2. Arched Multi-Frond Desert Palm Trees / Broadleaf Trees (trunks & serrated fronds cast crisp shadows!)
    if (groups.tree.length) {
      const zone = mapSpec.zoneType || 'yellow';
      const barkPBR = this._getBarkPBR();
      const trunkMat = new THREE.MeshStandardMaterial({
        map: barkPBR ? barkPBR.albedo : null,
        normalMap: barkPBR ? barkPBR.normal : null,
        normalScale: new THREE.Vector2(1.25, 1.25),
        vertexColors: true,
        roughness: 0.90,
        metalness: 0.03,
        envMapIntensity: 0.65,
      });
      addInstanced(groups.tree, buildTreeTrunkGeometry(zone), trunkMat, true, true);

      const foliageGeo = buildTreeFoliageGeometry(zone);
      if (foliageGeo) {
        const isPalm = zone === 'yellow';
        const palmTex = isPalm ? (this._palmFrondTex || (this._palmFrondTex = createPalmFrondTexture())) : null;
        const foliageMat = new THREE.MeshStandardMaterial({
          map: palmTex,
          alphaTest: isPalm ? 0.36 : 0,
          vertexColors: true,
          roughness: isPalm ? 0.82 : 0.78,
          metalness: 0.03,
          envMapIntensity: 0.72,
          side: isPalm ? THREE.DoubleSide : THREE.FrontSide,
          flatShading: false,
        });
        addInstanced(groups.tree, foliageGeo, foliageMat, true, true);
      }
    }

    // 3. Sculpted Striated Sandstone Boulders (warm shadow-casting desert rock!)
    if (groups.rock.length) {
      const rockMat = this._makePBRMat('rock', 1, 1, {
        color: mapSpec.zoneType === 'yellow' ? 0xf2d9ba : 0xffffff,
        roughness: 0.88,
        metalness: 0.05,
        normalScale: 1.35,
        vertexColors: true,
        envMapIntensity: 0.72,
      });
      addInstanced(groups.rock, buildRockGeometry(mapSpec.zoneType), rockMat, true, true);
    }

    // 4. Industrial Oil Storage Tanks & Pipelines (weathered PBR steel!)
    if (groups.oiltank.length) {
      const oilMat = this._makePBRMat('steel', 1, 1, {
        color: 0xd8c6b8,
        roughness: 0.72,
        metalness: 0.34,
        normalScale: 1.15,
        vertexColors: true,
        envMapIntensity: 0.82,
      });
      addInstanced(groups.oiltank, buildOilTankGeometry(), oilMat, true, true);
    }

    // 5. Weathered Wooden Roadside Fences
    if (groups.fence.length) {
      const fenceMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.90,
        metalness: 0.04,
        envMapIntensity: 0.62,
      });
      addInstanced(groups.fence, buildWoodenFenceGeometry(), fenceMat, true, true);
    }

    // 6. Khaki-Olive Military Field Tents
    if (groups.tent.length) {
      const tentMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.02,
        envMapIntensity: 0.60,
      });
      addInstanced(groups.tent, buildMilitaryTentGeometry(), tentMat, true, true);
    }

    // 7. Stacked Supply Crates & Fuel Drums
    if (groups.crates.length) {
      const crateMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.18,
        envMapIntensity: 0.72,
      });
      addInstanced(groups.crates, buildSupplyCratesGeometry(), crateMat, true, true);
    }

    // 8. Concrete Highway Jersey Barriers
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

    // 5. Highway Streetlamps with Warm Glowing Amber Luminaires, Halos & Ground Light Pools (castShadow = false)
    if (groups.lamp.length) {
      const lampMetalMat = this._makePBRMat('steel', 1, 1, {
        color: 0xffffff,
        roughness: 0.5,
        metalness: 0.66,
        normalScale: 0.85,
        vertexColors: true,
        envMapIntensity: 1.2,
      });
      addInstanced(groups.lamp, buildLampGeometry(), lampMetalMat, false, false);

      const count = groups.lamp.length;
      const { halo, pool } = this._getLampTextures();

      const bulbGeo = new THREE.BoxGeometry(0.42, 0.09, 0.22);
      const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd57e });
      const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, count);
      bulbs.castShadow = false;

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
      halos.castShadow = false;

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
      pools.castShadow = false;
      pools.renderOrder = 3;

      for (let i = 0; i < count; i++) {
        const a = groups.lamp[i];
        const y = a.y !== undefined ? a.y : this._heightAt(state, a.x, a.z);
        const s = a.scale ?? 1.0;
        const yaw = a.yaw ?? 0;
        const ox = Math.cos(yaw) * 1.22 * s;
        const oz = -Math.sin(yaw) * 1.22 * s;

        this._dummy.position.set(a.x + ox, y + 4.74 * s, a.z + oz);
        this._dummy.rotation.set(0, yaw, 0);
        this._dummy.scale.set(s, s, s);
        this._dummy.updateMatrix();
        bulbs.setMatrixAt(i, this._dummy.matrix);

        this._dummy.position.set(a.x + ox, y + 4.58 * s, a.z + oz);
        this._dummy.scale.set(s, s * 0.72, s);
        this._dummy.updateMatrix();
        halos.setMatrixAt(i, this._dummy.matrix);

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

    // 1. Tiberium crystal scaling (dirty-checked!) + radiant core pulse + instanced shimmer rings
    this._syncTiberiumMatrices(false);
    if (this._tibGreenMat) {
      this._tibGreenMat.emissiveIntensity = 0.78 + 0.22 * Math.sin(t * 2.2);
    }
    if (this._tibBlueMat) {
      this._tibBlueMat.emissiveIntensity = 0.95 + 0.28 * Math.sin(t * 2.7 + 1.2);
    }
    if (this._tibShimmerInst && this._tibFissureRings.length > 0) {
      for (let i = 0; i < this._tibFissureRings.length; i++) {
        const fr = this._tibFissureRings[i];
        const p = (t * 0.48 + fr.phase) % 1;
        const sc = 0.65 + p * 0.75;
        this._dummy.position.set(fr.x, fr.y + 0.15 + p * 1.25, fr.z);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.scale.set(sc, sc, sc);
        this._dummy.updateMatrix();
        this._tibShimmerInst.setMatrixAt(i, this._dummy.matrix);
        const fade = Math.sin(p * Math.PI) * 0.42;
        this._colorTmp.copy(fr.baseColor).multiplyScalar(fade);
        this._tibShimmerInst.setColorAt(i, this._colorTmp);
      }
      this._tibShimmerInst.instanceMatrix.needsUpdate = true;
      if (this._tibShimmerInst.instanceColor) this._tibShimmerInst.instanceColor.needsUpdate = true;
    }

    // 2. Destructible Bridges sync, instanced repair hut pulsing beacons & destroyed smoke plumes
    let hutMatDirty = false;
    let hutColDirty = false;
    for (const entry of this._bridgeEntries.values()) {
      const b = entry.bridge;
      const isDestroyed = !!b.destroyed;
      if (isDestroyed !== entry.destroyed) {
        this._setBridgeState(entry, isDestroyed);
      }
      if (isDestroyed) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 5.8);
        if (this._hutBeaconInst && this._hutHaloInst && this._hutRingInst) {
          const bScale = 0.92 + pulse * 0.42;
          const hScale = 1.0 + pulse * 0.65;
          const hBright = 0.35 + pulse * 0.58;
          const rScale = 0.92 + pulse * 0.22;
          const rBright = 0.32 + pulse * 0.58;
          this._dummy.rotation.set(0, 0, 0);
          for (const hb of entry.hutBeacons) {
            this._dummy.position.set(hb.x, hb.y + 2.58, hb.z);
            this._dummy.scale.setScalar(bScale);
            this._dummy.updateMatrix();
            this._hutBeaconInst.setMatrixAt(hb.idx, this._dummy.matrix);

            this._dummy.scale.setScalar(hScale);
            this._dummy.updateMatrix();
            this._hutHaloInst.setMatrixAt(hb.idx, this._dummy.matrix);
            this._colorTmp.setHex(0xff9a18).multiplyScalar(hBright);
            this._hutHaloInst.setColorAt(hb.idx, this._colorTmp);

            this._dummy.position.set(hb.x, hb.y + 0.16, hb.z);
            this._dummy.scale.setScalar(rScale);
            this._dummy.updateMatrix();
            this._hutRingInst.setMatrixAt(hb.idx, this._dummy.matrix);
            this._colorTmp.setHex(0xffaa22).multiplyScalar(rBright);
            this._hutRingInst.setColorAt(hb.idx, this._colorTmp);
          }
          hutMatDirty = true;
          hutColDirty = true;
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
      } else if (this._hutHaloInst) {
        const idleBright = 0.34 * (0.85 + 0.15 * Math.sin(t * 2.2));
        this._colorTmp.setHex(0x34f078).multiplyScalar(idleBright);
        for (const hb of entry.hutBeacons) {
          this._hutHaloInst.setColorAt(hb.idx, this._colorTmp);
        }
        hutColDirty = true;
      }
    }
    if (hutMatDirty && this._hutBeaconInst && this._hutHaloInst && this._hutRingInst) {
      this._hutBeaconInst.instanceMatrix.needsUpdate = true;
      this._hutHaloInst.instanceMatrix.needsUpdate = true;
      this._hutRingInst.instanceMatrix.needsUpdate = true;
    }
    if (hutColDirty && this._hutHaloInst) {
      if (this._hutHaloInst.instanceColor) this._hutHaloInst.instanceColor.needsUpdate = true;
      if (this._hutRingInst?.instanceColor) this._hutRingInst.instanceColor.needsUpdate = true;
    }

    // 3. Urban Garrisons (team-lit windows, instanced beacons/pips, facade scorching, smoke & collapse)
    let garBeaconMatDirty = false;
    let garBeaconColDirty = false;
    let garPipMatDirty = false;
    let garPipColDirty = false;

    for (const entry of this._garrisonEntries.values()) {
      const g = entry.garrison;
      const dead = !!g.dead || g.hp <= 0;
      if (dead !== entry.lastDead) {
        entry.lastDead = dead;
        entry.intactGroup.visible = !dead;
        entry.rubbleGroup.visible = dead;
        const sc = dead ? 0.0001 : 1.0;
        if (this._garrisonBeaconInst) {
          this._dummy.position.set(entry.beaconPos.x, dead ? entry.beaconPos.y - 10 : entry.beaconPos.y, entry.beaconPos.z);
          this._dummy.rotation.set(0, 0, 0);
          this._dummy.scale.setScalar(sc);
          this._dummy.updateMatrix();
          this._garrisonBeaconInst.setMatrixAt(entry.beaconIdx, this._dummy.matrix);
          garBeaconMatDirty = true;
        }
        if (this._garrisonPipInst) {
          for (let i = 0; i < entry.pipIndices.length; i++) {
            const pw = entry.pipWorlds[i];
            this._dummy.position.set(pw.x, dead ? pw.y - 10 : pw.y, pw.z);
            this._dummy.rotation.set(0, entry.yaw, 0);
            this._dummy.scale.setScalar(sc);
            this._dummy.updateMatrix();
            this._garrisonPipInst.setMatrixAt(entry.pipIndices[i], this._dummy.matrix);
          }
          garPipMatDirty = true;
        }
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

        if (this._garrisonBeaconInst) {
          this._colorTmp.setHex(owned ? hex : 0x6a7888);
          this._garrisonBeaconInst.setColorAt(entry.beaconIdx, this._colorTmp);
          garBeaconColDirty = true;
        }
        if (this._garrisonPipInst) {
          for (let i = 0; i < entry.pipIndices.length; i++) {
            this._colorTmp.setHex(i < squadCount ? hex : 0x262d34);
            this._garrisonPipInst.setColorAt(entry.pipIndices[i], this._colorTmp);
          }
          garPipColDirty = true;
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

    if (garBeaconMatDirty && this._garrisonBeaconInst) this._garrisonBeaconInst.instanceMatrix.needsUpdate = true;
    if (garBeaconColDirty && this._garrisonBeaconInst?.instanceColor) this._garrisonBeaconInst.instanceColor.needsUpdate = true;
    if (garPipMatDirty && this._garrisonPipInst) this._garrisonPipInst.instanceMatrix.needsUpdate = true;
    if (garPipColDirty && this._garrisonPipInst?.instanceColor) this._garrisonPipInst.instanceColor.needsUpdate = true;

    // 4. Tiberium Spikes (instanced pumping rocker arms + team beacons & rings)
    if (this._spikeEntries.size > 0 && this._spikeBeamInst && this._spikeBeaconInst) {
      let spikeColDirty = false;
      for (const entry of this._spikeEntries.values()) {
        const sp = entry.spike;
        const owner = sp.owner;
        const owned = owner !== null && owner !== undefined && owner >= 0;

        if (owner !== entry.lastOwner) {
          entry.lastOwner = owner;
          const hex = owned ? this._teamHex(state, owner) : 0xc6d2de;
          this._colorTmp.setHex(hex);
          this._spikeBeaconInst.setColorAt(entry.idx, this._colorTmp);
          if (this._spikeRingInst) {
            this._colorTmp.setHex(hex).multiplyScalar(owned ? 1.0 : 0.55);
            this._spikeRingInst.setColorAt(entry.idx, this._colorTmp);
          }
          spikeColDirty = true;
        }

        const pumpSpeed = owned ? 2.6 : 0.45;
        const pumpAmp = owned ? 0.28 : 0.07;
        const rz = Math.sin(t * pumpSpeed + entry.phase) * pumpAmp;

        this._dummy.position.set(entry.x, entry.y + 5.65, entry.z);
        this._dummy.rotation.set(0, 0, rz);
        this._dummy.scale.setScalar(1);
        this._dummy.updateMatrix();
        this._spikeBeamInst.setMatrixAt(entry.idx, this._dummy.matrix);

        this._dummy.position.set(entry.x, entry.y + 6.85, entry.z);
        this._dummy.rotation.set(0, t * (owned ? 2.2 : 0.6), 0);
        this._dummy.updateMatrix();
        this._spikeBeaconInst.setMatrixAt(entry.idx, this._dummy.matrix);
      }

      this._spikeBeamInst.instanceMatrix.needsUpdate = true;
      this._spikeBeaconInst.instanceMatrix.needsUpdate = true;
      if (spikeColDirty) {
        if (this._spikeBeaconInst.instanceColor) this._spikeBeaconInst.instanceColor.needsUpdate = true;
        if (this._spikeRingInst?.instanceColor) this._spikeRingInst.instanceColor.needsUpdate = true;
      }
    }

    // 5. Dynamic Rifleman Foxholes
    this._syncFoxholes(state);
  }

  dispose() {
    for (const unsub of this._unsubs) unsub();
    this._unsubs.length = 0;
    this._clearProps();

    if (this._foxholeGeoCache) {
      this._foxholeGeoCache.dispose();
      this._foxholeGeoCache = null;
    }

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
