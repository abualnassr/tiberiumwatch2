// ============================================================================
// TIBERIUM WATCH V2 — Upgraded 3D Model System, Articulated Animations,
// High-Detail Procedural V2 Structures & Lazy 3D Studio Portrait Generator
// ============================================================================
import * as THREE from '../../vendor/three.module.min.js';
import { FACTION_THEME, GRID_RES, MAP_HALF, MAP_SIZE } from '../core/constants.js';
import { angDiff, clamp, damp, lerp } from '../core/math.js';
import { BUILDINGS, UNITS, getBuildingSpec } from '../core/factions.js';

const CACHE_NAME = 'tw-v2-models-v1';
const MODEL_SCALE_BOOST = 1.48; // V2 180x180 world scale vs V1 manifest scale

const WAVE1_UNIT_RE = /(harv|rifle|militant|predator|scorpion|mammoth|avatar|eng|pitbull|bike|missile|rocket)$/;
const WAVE1_BLDG_RE = /:(cyard|power|refinery|barracks|factory|outpost)$/;

// Shared reusable math objects (zero per-frame GC)
const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _qSlope = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _qTarget = new THREE.Quaternion();
const _defaultQuat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const _cullSphere = new THREE.Sphere();

// ----------------------------------------------------------------------------
// GLB + EXT_meshopt_compression Binary Parser -> Enhanced PBR Geometry Parts
// ----------------------------------------------------------------------------
async function decodeGLBTexture(bin, json, texIdx, isSRGB) {
  if (texIdx === undefined || !json.textures || !json.textures[texIdx]) return null;
  const tdef = json.textures[texIdx];
  const imgDef = json.images && json.images[tdef.source];
  if (!imgDef || imgDef.bufferView === undefined) return null;
  const bv = json.bufferViews[imgDef.bufferView];
  const off = bin.byteOffset + (bv.byteOffset || 0);
  const slice = new Uint8Array(bin.buffer, off, bv.byteLength);
  const blob = new Blob([slice], { type: imgDef.mimeType || 'image/png' });
  const img = await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const el = new Image();
    el.onload = () => { URL.revokeObjectURL(url); resolve(el); };
    el.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    el.src = url;
  });
  if (!img || img.complete === false || (img.naturalWidth !== undefined && img.naturalWidth === 0)) {
    return null;
  }
  const tex = new THREE.Texture(img);
  tex.flipY = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

async function parseGLBToPBRParts(buf, targetSpan = 3.5) {
  const dv = new DataView(buf);
  if (dv.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) {
    throw new Error('Invalid GLB header');
  }
  let off = 12;
  let json = null;
  let bin = null;
  while (off + 8 <= dv.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    off += 8;
    if (type === 0x4e4f534a) {
      json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, off, len)));
    } else if (type === 0x004e4942) {
      bin = new Uint8Array(buf, off, len);
    }
    off += len;
  }
  if (!json || !bin || !json.meshes) throw new Error('GLB missing meshes');

  const compSize = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const typeCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const bvCache = {};
  const hasMeshopt = (json.bufferViews || []).some(
    (bv) => bv.extensions && bv.extensions.EXT_meshopt_compression
  );
  const decoder = typeof window !== 'undefined' ? window.MeshoptDecoder : undefined;
  if (hasMeshopt && decoder && decoder.ready) {
    await decoder.ready;
  }

  const getBV = (bvIdx) => {
    if (bvCache[bvIdx]) return bvCache[bvIdx];
    const bv = json.bufferViews[bvIdx];
    const ext = bv.extensions && bv.extensions.EXT_meshopt_compression;
    if (ext) {
      if (!decoder) throw new Error('MeshoptDecoder unavailable');
      const src = new Uint8Array(bin.buffer, bin.byteOffset + (ext.byteOffset || 0), ext.byteLength);
      const dst = new Uint8Array(ext.count * ext.byteStride);
      decoder.decodeGltfBuffer(dst, ext.count, ext.byteStride, src, ext.mode, ext.filter || 'NONE');
      bvCache[bvIdx] = { dv: new DataView(dst.buffer, dst.byteOffset, dst.byteLength), base: 0 };
    } else {
      bvCache[bvIdx] = { dv, base: bin.byteOffset + (bv.byteOffset || 0) };
    }
    return bvCache[bvIdx];
  };

  const readAcc = (idx) => {
    const acc = json.accessors[idx];
    const bv = json.bufferViews[acc.bufferView];
    const { dv: bdv, base: bvBase } = getBV(acc.bufferView);
    const cnt = acc.count;
    const nc = typeCount[acc.type] || 1;
    const cs = compSize[acc.componentType] || 4;
    const stride = bv.byteStride || nc * cs;
    const base = bvBase + (acc.byteOffset || 0);
    const ct = acc.componentType;
    const norm = !!acc.normalized;
    const nScale = norm
      ? (ct === 5120 ? 1 / 127 : ct === 5121 ? 1 / 255 : ct === 5122 ? 1 / 32767 : 1 / 65535)
      : 1;
    const out = new Float32Array(cnt * nc);
    for (let i = 0; i < cnt; i++) {
      const p = base + i * stride;
      for (let j = 0; j < nc; j++) {
        const q = p + j * cs;
        let v = 0;
        if (ct === 5126) v = bdv.getFloat32(q, true);
        else if (ct === 5123) v = bdv.getUint16(q, true);
        else if (ct === 5122) v = bdv.getInt16(q, true);
        else if (ct === 5120) v = bdv.getInt8(q);
        else if (ct === 5121) v = bdv.getUint8(q);
        else if (ct === 5125) v = bdv.getUint32(q, true);
        if (norm) v = ct === 5120 || ct === 5122 ? Math.max(-1, v * nScale) : v * nScale;
        out[i * nc + j] = v;
      }
    }
    return { data: out, count: cnt, nc };
  };

  const readIdx = (idx) => {
    const acc = json.accessors[idx];
    const bv = json.bufferViews[acc.bufferView];
    const { dv: bdv, base: bvBase } = getBV(acc.bufferView);
    const cnt = acc.count;
    const ct = acc.componentType;
    const cs = compSize[ct] || 2;
    const stride = bv.byteStride || cs;
    const base = bvBase + (acc.byteOffset || 0);
    const out = new Uint32Array(cnt);
    for (let i = 0; i < cnt; i++) {
      const q = base + i * stride;
      out[i] =
        ct === 5123 ? bdv.getUint16(q, true) : ct === 5125 ? bdv.getUint32(q, true) : bdv.getUint8(q);
    }
    return out;
  };

  const texCache = {};
  const getTex = async (texInfo, srgb) => {
    if (!texInfo || texInfo.index === undefined) return null;
    const idx = texInfo.index;
    const tt = texInfo.extensions && texInfo.extensions.KHR_texture_transform;
    const ck = `${idx}_${srgb ? 's' : 'l'}${tt ? '_' + JSON.stringify(tt) : ''}`;
    if (texCache[ck] === undefined) {
      const tex = await decodeGLBTexture(bin, json, idx, srgb);
      if (tex && tt) {
        if (tt.offset) tex.offset.set(tt.offset[0], tt.offset[1]);
        if (tt.scale) tex.repeat.set(tt.scale[0], tt.scale[1]);
        if (tt.rotation) tex.rotation = -tt.rotation;
      }
      texCache[ck] = tex;
    }
    return texCache[ck];
  };

  const matCache = {};
  const getMat = async (mi) => {
    const key = mi === undefined ? -1 : mi;
    if (matCache[key]) return matCache[key];
    const mt = mi !== undefined && json.materials ? json.materials[mi] : null;
    const pbr = (mt && mt.pbrMetallicRoughness) || {};
    const bc = pbr.baseColorFactor || [1, 1, 1, 1];
    const map = pbr.baseColorTexture ? await getTex(pbr.baseColorTexture, true) : null;
    const mrTex = pbr.metallicRoughnessTexture ? await getTex(pbr.metallicRoughnessTexture, false) : null;
    const nrmTex = mt && mt.normalTexture ? await getTex(mt.normalTexture, false) : null;
    const emTex = mt && mt.emissiveTexture ? await getTex(mt.emissiveTexture, true) : null;
    const ef = (mt && mt.emissiveFactor) || (emTex ? [1, 1, 1] : [0, 0, 0]);

    // Next-Gen Military PBR Upgrade: weathered matte armor roughness + natural desert-olive camo grading
    const rawRough = pbr.roughnessFactor !== undefined ? pbr.roughnessFactor : 0.68;
    const rawMetal = pbr.metallicFactor !== undefined ? pbr.metallicFactor : 0.36;
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(bc[0], bc[1], bc[2]),
      map,
      roughnessMap: mrTex,
      metalnessMap: mrTex,
      normalMap: nrmTex,
      emissiveMap: emTex,
      emissive: new THREE.Color(ef[0], ef[1], ef[2]),
      emissiveIntensity: emTex ? 1.35 : 0.72,
      roughness: mrTex ? clamp(rawRough, 0.44, 0.94) : clamp(rawRough, 0.38, 0.88),
      metalness: mrTex ? clamp(rawMetal, 0.14, 0.78) : clamp(rawMetal, 0.14, 0.72),
      envMapIntensity: 1.05,
      side: mt && mt.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    // Shift cartoon bright school-bus yellow into badass weathered C&C Generals desert olive-khaki steel
    // while keeping Nod crimson, dark gunmetal treads, and cyan/teal IFF accents crisp!
    mat.customProgramCacheKey = () => 'tw-v3-military-camo-pbr';
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float twYellowAmt = clamp((diffuseColor.r * 0.65 + diffuseColor.g * 0.55 - diffuseColor.b * 1.15) * 1.35, 0.0, 1.0);
        float twRedDom = smoothstep(0.16, 0.42, diffuseColor.r - diffuseColor.g);
        float twGdiMask = twYellowAmt * (1.0 - twRedDom);
        float twLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        vec3 twOliveKhaki = vec3(twLum * 0.88, twLum * 0.84, twLum * 0.64);
        diffuseColor.rgb = mix(diffuseColor.rgb, twOliveKhaki, twGdiMask * 0.72);`
      );
    };
    mat.userData.baseEmissiveIntensity = mat.emissiveIntensity;
    matCache[key] = mat;
    return mat;
  };

  const buckets = new Map();
  const mat4 = new THREE.Matrix4();
  const nMat = new THREE.Matrix3();
  const v3 = new THREE.Vector3();
  const n3 = new THREE.Vector3();
  const gbb = new THREE.Box3();

  const walkNode = (ni, parentM) => {
    const nd = json.nodes[ni];
    if (!nd) return;
    const lm = new THREE.Matrix4();
    if (nd.matrix) {
      lm.fromArray(nd.matrix);
    } else {
      const tr = nd.translation ? new THREE.Vector3(...nd.translation) : new THREE.Vector3();
      const rq = nd.rotation ? new THREE.Quaternion(...nd.rotation) : new THREE.Quaternion();
      const sc = nd.scale ? new THREE.Vector3(...nd.scale) : new THREE.Vector3(1, 1, 1);
      lm.compose(tr, rq, sc);
    }
    const wm = new THREE.Matrix4().multiplyMatrices(parentM, lm);
    nMat.getNormalMatrix(wm);
    if (nd.mesh !== undefined) {
      const mesh = json.meshes[nd.mesh];
      for (const prim of mesh.primitives || []) {
        if (prim.attributes.POSITION === undefined) continue;
        const mi = prim.material !== undefined ? prim.material : -1;
        if (!buckets.has(mi)) buckets.set(mi, { chunks: [], vTotal: 0, iTotal: 0 });
        const bk = buckets.get(mi);
        const pos = readAcc(prim.attributes.POSITION);
        const nrm = prim.attributes.NORMAL !== undefined ? readAcc(prim.attributes.NORMAL) : null;
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? readAcc(prim.attributes.TEXCOORD_0) : null;
        const ind = prim.indices !== undefined ? readIdx(prim.indices) : null;
        const vc = pos.count;
        const P = new Float32Array(vc * 3);
        const N = nrm ? new Float32Array(vc * 3) : null;
        const U = new Float32Array(vc * 2);
        for (let i = 0; i < vc; i++) {
          v3.set(pos.data[i * 3], pos.data[i * 3 + 1], pos.data[i * 3 + 2]).applyMatrix4(wm);
          P[i * 3] = v3.x;
          P[i * 3 + 1] = v3.y;
          P[i * 3 + 2] = v3.z;
          gbb.expandByPoint(v3);
          if (nrm) {
            n3.set(nrm.data[i * 3], nrm.data[i * 3 + 1], nrm.data[i * 3 + 2])
              .applyMatrix3(nMat)
              .normalize();
            N[i * 3] = n3.x;
            N[i * 3 + 1] = n3.y;
            N[i * 3 + 2] = n3.z;
          }
          if (uv) {
            U[i * 2] = uv.data[i * 2];
            U[i * 2 + 1] = uv.data[i * 2 + 1];
          }
        }
        const ic = ind ? ind.length : vc;
        bk.chunks.push({ P, N, U, ind, vc, ic });
        bk.vTotal += vc;
        bk.iTotal += ic;
      }
    }
    if (nd.children) {
      for (const c of nd.children) walkNode(c, wm);
    }
  };

  const scene = json.scenes && json.scenes[json.scene || 0];
  const roots = scene && scene.nodes ? scene.nodes : json.nodes.map((_, i) => i);
  for (const r of roots) walkNode(r, mat4.identity());

  const sz = new THREE.Vector3();
  const ctr = new THREE.Vector3();
  gbb.getSize(sz);
  gbb.getCenter(ctr);
  const span = Math.max(sz.x, sz.y, sz.z, 0.001);
  const sc = targetSpan / span;

  const parts = [];
  const normBox = new THREE.Box3();
  for (const [mi, bk] of buckets.entries()) {
    const P = new Float32Array(bk.vTotal * 3);
    const hasN = bk.chunks.every((c) => c.N !== null);
    const N = hasN ? new Float32Array(bk.vTotal * 3) : null;
    const U = new Float32Array(bk.vTotal * 2);
    const use16 = bk.vTotal < 65536;
    const I = use16 ? new Uint16Array(bk.iTotal) : new Uint32Array(bk.iTotal);
    let vOff = 0;
    let iOff = 0;
    for (const c of bk.chunks) {
      for (let i = 0; i < c.vc; i++) {
        const d3 = (vOff + i) * 3;
        const s3 = i * 3;
        P[d3] = (c.P[s3] - ctr.x) * sc;
        P[d3 + 1] = (c.P[s3 + 1] - gbb.min.y) * sc;
        P[d3 + 2] = (c.P[s3 + 2] - ctr.z) * sc;
      }
      if (hasN) N.set(c.N, vOff * 3);
      U.set(c.U, vOff * 2);
      if (c.ind) {
        for (let i = 0; i < c.ic; i++) I[iOff + i] = c.ind[i] + vOff;
      } else {
        for (let i = 0; i < c.ic; i++) I[iOff + i] = vOff + i;
      }
      vOff += c.vc;
      iOff += c.ic;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    if (hasN) g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
    g.setIndex(new THREE.BufferAttribute(I, 1));
    if (!hasN) g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    normBox.union(g.boundingBox);
    const mat = await getMat(mi === -1 ? undefined : mi);
    parts.push({ geo: g, mat });
  }
  const height = Math.max(0.5, normBox.max.y - normBox.min.y);
  return { parts, height, bbox: normBox };
}

// ----------------------------------------------------------------------------
// Shared Procedural Materials & Grounded Contact Shadow / Overlay Textures
// ----------------------------------------------------------------------------
function createContactShadowTexture() {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
  g.addColorStop(0.52, 'rgba(0, 0, 0, 0.36)');
  g.addColorStop(0.82, 'rgba(0, 0, 0, 0.12)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.needsUpdate = true;
  return tex;
}

function createWrenchBeaconTexture() {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  // Outer glowing tactical ring
  ctx.strokeStyle = '#ffd858';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(64, 64, 52, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(18, 28, 40, 0.82)';
  ctx.beginPath();
  ctx.arc(64, 64, 48, 0, Math.PI * 2);
  ctx.fill();
  // Stylized wrench silhouette
  ctx.save();
  ctx.translate(64, 64);
  ctx.rotate(-Math.PI / 4);
  ctx.fillStyle = '#4cc3ff';
  ctx.fillRect(-8, -28, 16, 56);
  ctx.beginPath();
  ctx.arc(0, -28, 18, 0.45, Math.PI * 2 - 0.45);
  ctx.fill();
  ctx.fillStyle = 'rgba(18, 28, 40, 1)';
  ctx.fillRect(-7, -44, 14, 20);
  ctx.fillStyle = '#ffd858';
  ctx.beginPath();
  ctx.arc(0, 28, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLowPowerTexture() {
  const cv = document.createElement('canvas');
  cv.width = 96;
  cv.height = 96;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 96, 96);
  ctx.fillStyle = 'rgba(20, 12, 12, 0.85)';
  ctx.beginPath();
  ctx.arc(48, 48, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ff4444';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.fillStyle = '#ffd238';
  ctx.beginPath();
  ctx.moveTo(54, 18);
  ctx.lineTo(30, 52);
  ctx.lineTo(46, 52);
  ctx.lineTo(40, 78);
  ctx.lineTo(66, 44);
  ctx.lineTo(50, 44);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSelectionRingTexture(hexStr) {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  // Subtle crisp shadow-backed thin gold tactical ring (Generals-style, zero bloated neon!)
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.arc(64, 64, 55, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = hexStr;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(64, 64, 55, 0, Math.PI * 2);
  ctx.stroke();

  // Four subtle tactical cardinal compass ticks
  ctx.lineWidth = 2.6;
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(a) * 51, 64 + Math.sin(a) * 51);
    ctx.lineTo(64 + Math.cos(a) * 59, 64 + Math.sin(a) * 59);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRotorBlurTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 256;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);

  // Subtle spinning rotor disc air-blur ring
  const rg = ctx.createRadialGradient(128, 128, 12, 128, 128, 122);
  rg.addColorStop(0.0, 'rgba(30, 32, 34, 0.45)');
  rg.addColorStop(0.25, 'rgba(38, 40, 42, 0.16)');
  rg.addColorStop(0.84, 'rgba(42, 44, 46, 0.24)');
  rg.addColorStop(0.95, 'rgba(210, 195, 150, 0.22)');
  rg.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = rg;
  ctx.beginPath();
  ctx.arc(128, 128, 122, 0, Math.PI * 2);
  ctx.fill();

  // 4 motion-blurred dark composite helicopter blades sweeping cleanly around hub
  for (let i = 0; i < 4; i++) {
    const baseA = (i / 4) * Math.PI * 2;
    for (let k = 0; k < 5; k++) {
      const a = baseA - k * 0.095;
      const alpha = 0.52 * (1 - k / 5.5);
      ctx.save();
      ctx.translate(128, 128);
      ctx.rotate(a);
      ctx.fillStyle = `rgba(24, 26, 28, ${alpha.toFixed(3)})`;
      ctx.fillRect(10, -5 + k * 0.4, 110, 10 - k * 0.8);
      // Subtle yellow-tan rotor tip safety stripe
      if (k < 2) {
        ctx.fillStyle = `rgba(218, 188, 96, ${(alpha * 0.85).toFixed(3)})`;
        ctx.fillRect(108, -4.5, 9, 9);
      }
      ctx.restore();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBuildingFrameTexture(hexStr) {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.strokeStyle = hexStr;
  ctx.lineWidth = 8;
  const m = 10;
  const L = 30;
  const corners = [
    [m, m, 1, 1],
    [128 - m, m, -1, 1],
    [m, 128 - m, 1, -1],
    [128 - m, 128 - m, -1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(x + sx * L, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * L);
    ctx.stroke();
  }
  ctx.strokeStyle = hexStr + '55';
  ctx.lineWidth = 2;
  ctx.strokeRect(m + 2, m + 2, 128 - 2 * m - 4, 128 - 2 * m - 4);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createVetBadgeTexture(vet, faction) {
  const cv = document.createElement('canvas');
  cv.width = 96;
  cv.height = 40;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, 96, 40);
  const color = vet >= 3 ? '#ff4444' : faction === 'nod' ? '#ff6464' : '#ffd84d';
  const stroke = '#0b0e14';
  const count = clamp(vet, 1, 3);
  const spacing = 26;
  const startX = 48 - ((count - 1) * spacing) / 2;
  for (let i = 0; i < count; i++) {
    const cx = startX + i * spacing;
    const cy = 20;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    for (let p = 0; p < 10; p++) {
      const r = p % 2 === 0 ? 12 : 5.2;
      const a = (p * Math.PI) / 5 - Math.PI / 2;
      if (p === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.lineWidth = 4;
    ctx.strokeStyle = stroke;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function loadProceduralPBRTextures(maxAniso = 4, onReady = null) {
  if (typeof Image === 'undefined') {
    return null;
  }
  const result = {
    steelAlbedo: null,
    steelNormal: null,
    concreteAlbedo: null,
    concreteNormal: null,
  };
  const entries = [
    ['steelAlbedo', './assets/v2/textures/steel_albedo.webp', THREE.SRGBColorSpace, 2, 2],
    ['steelNormal', './assets/v2/textures/steel_normal.webp', THREE.NoColorSpace, 2, 2],
    ['concreteAlbedo', './assets/v2/textures/concrete_albedo.webp', THREE.SRGBColorSpace, 2, 2],
    ['concreteNormal', './assets/v2/textures/concrete_normal.webp', THREE.NoColorSpace, 2, 2],
  ];
  let remaining = entries.length;
  const finishOne = (loadedAny) => {
    remaining -= 1;
    if ((loadedAny || remaining <= 0) && typeof onReady === 'function') {
      onReady(result, remaining <= 0);
    }
  };
  for (const [key, url, colorSpace, rx, ry] of entries) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (img.complete !== false && (img.naturalWidth === undefined || img.naturalWidth > 0)) {
        const tex = new THREE.Texture(img);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(rx, ry);
        tex.anisotropy = clamp(maxAniso, 1, 8);
        tex.colorSpace = colorSpace;
        tex.needsUpdate = true;
        result[key] = tex;
        finishOne(true);
      } else {
        finishOne(false);
      }
    };
    img.onerror = () => finishOne(false);
    img.src = url;
  }
  return result;
}

function applyPBRTexturesToPalettes(palettes, pbrTex) {
  if (!palettes || !pbrTex) return;
  const steelMap = pbrTex.steelAlbedo || null;
  const steelNormal = pbrTex.steelNormal || null;
  const concMap = pbrTex.concreteAlbedo || null;
  const concNormal = pbrTex.concreteNormal || null;
  for (const [fac, pal] of Object.entries(palettes)) {
    const isGdi = fac !== 'nod';
    if (pal.armor) {
      pal.armor.color.setHex(isGdi ? 0xdcb45c : (steelMap ? 0x627084 : 0x3b4452));
      pal.armor.map = isGdi ? concMap : steelMap;
      pal.armor.normalMap = steelNormal;
      pal.armor.needsUpdate = true;
    }
    if (pal.darkMetal) {
      pal.darkMetal.color.setHex(isGdi ? (steelMap ? 0x8090a2 : 0x3b444f) : (steelMap ? 0x525d70 : 0x242a34));
      pal.darkMetal.map = steelMap;
      pal.darkMetal.normalMap = steelNormal;
      pal.darkMetal.needsUpdate = true;
    }
    if (pal.trim) {
      pal.trim.map = isGdi ? concMap : steelMap;
      pal.trim.normalMap = steelNormal;
      pal.trim.needsUpdate = true;
    }
    if (pal.concrete) {
      pal.concrete.color.setHex(isGdi ? (concMap ? 0x93989e : 0x62676c) : (concMap ? 0x686e78 : 0x3f444d));
      pal.concrete.map = concMap;
      pal.concrete.normalMap = concNormal;
      pal.concrete.needsUpdate = true;
    }
  }
}

function createPalette(faction, pbrTex = null) {
  const isGdi = faction !== 'nod';
  const steelMap = pbrTex ? pbrTex.steelAlbedo : null;
  const steelNormal = pbrTex ? pbrTex.steelNormal : null;
  const concMap = pbrTex ? pbrTex.concreteAlbedo : null;
  const concNormal = pbrTex ? pbrTex.concreteNormal : null;

  return {
    armor: new THREE.MeshStandardMaterial({
      color: isGdi ? 0xa69f7d : (steelMap ? 0x5c6674 : 0x383e48),
      map: isGdi ? concMap : steelMap,
      normalMap: steelNormal,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughness: isGdi ? 0.58 : 0.46,
      metalness: isGdi ? 0.34 : 0.54,
      envMapIntensity: 1.15,
    }),
    darkMetal: (() => {
      const m = new THREE.MeshStandardMaterial({
        color: isGdi ? 0xbcc4cc : 0x94a0b0,
        map: steelMap,
        normalMap: steelNormal,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughness: isGdi ? 0.52 : 0.48,
        metalness: isGdi ? 0.48 : 0.58,
        envMapIntensity: 1.35,
      });
      if (isGdi) {
        m.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            diffuseColor.rgb = mix(diffuseColor.rgb * 2.05, vec3(0.42, 0.46, 0.50), 0.28);`
          );
        };
      }
      return m;
    })(),
    trim: new THREE.MeshStandardMaterial({
      color: isGdi ? 0x98a4ad : 0xc4323c,
      map: isGdi ? concMap : steelMap,
      normalMap: steelNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.46,
      metalness: 0.46,
      envMapIntensity: 1.25,
    }),
    concrete: new THREE.MeshStandardMaterial({
      color: isGdi ? (concMap ? 0xafa798 : 0x7c766a) : (concMap ? 0x727882 : 0x454a54),
      map: concMap,
      normalMap: concNormal,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughness: 0.88,
      metalness: 0.08,
      envMapIntensity: 1.05,
    }),
    glow: new THREE.MeshStandardMaterial({
      color: isGdi ? 0x5cd0ff : 0xff3042,
      emissive: isGdi ? 0x3ec6ff : 0xff2236,
      emissiveIntensity: 1.55,
      roughness: 0.25,
      metalness: 0.2,
      envMapIntensity: 1.2,
    }),
    hazard: new THREE.MeshStandardMaterial({
      color: isGdi ? 0xf2b830 : 0xd62434,
      emissive: isGdi ? 0x664408 : 0x440810,
      emissiveIntensity: 0.78,
      roughness: 0.38,
      metalness: 0.36,
      envMapIntensity: 1.35,
    }),
    tibGlass: new THREE.MeshStandardMaterial({
      color: 0x24ff68,
      emissive: 0x1ee85c,
      emissiveIntensity: 1.95,
      roughness: 0.18,
      metalness: 0.15,
      transparent: true,
      opacity: 0.88,
      envMapIntensity: 1.5,
    }),
    glass: new THREE.MeshStandardMaterial({
      color: isGdi ? 0x1e5c84 : 0x68141e,
      emissive: isGdi ? 0x164a6c : 0x480c14,
      emissiveIntensity: 1.15,
      roughness: 0.14,
      metalness: 0.86,
      envMapIntensity: 1.65,
    }),
  };
}

// ----------------------------------------------------------------------------
// Static Geometry Batcher: collapses same-material static sub-meshes into 1 Mesh
// per material while preserving all animated sub-parts (rotators, radars, turrets, etc.)
// ----------------------------------------------------------------------------
const _mergeInvRoot = new THREE.Matrix4();
const _mergeRelMat = new THREE.Matrix4();
const _mergeNormMat = new THREE.Matrix3();
const _mergePos = new THREE.Vector3();
const _mergeNrm = new THREE.Vector3();

function mergeGroupByMaterial(group, excludeSet = null) {
  if (!group) return;
  group.updateMatrixWorld(true);
  _mergeInvRoot.copy(group.matrixWorld).invert();

  const buckets = new Map();
  const toRemove = [];
  const staticGroups = [];

  const collect = (parent, isDirectRoot) => {
    const children = parent.children;
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (excludeSet && excludeSet.has(ch)) continue;
      if (ch.isMesh && ch.geometry && ch.material) {
        const geo = ch.geometry;
        const posAttr = geo.attributes && geo.attributes.position;
        if (!posAttr) continue;
        const relMat = new THREE.Matrix4().multiplyMatrices(_mergeInvRoot, ch.matrixWorld);
        let bk = buckets.get(ch.material);
        if (!bk) {
          bk = { items: [], vTotal: 0, iTotal: 0, castShadow: false, receiveShadow: false };
          buckets.set(ch.material, bk);
        }
        const vc = posAttr.count;
        const ic = geo.index ? geo.index.count : vc;
        bk.items.push({ mesh: ch, geo, relMat, vc, ic, isDirectRoot });
        bk.vTotal += vc;
        bk.iTotal += ic;
        if (ch.castShadow) bk.castShadow = true;
        if (ch.receiveShadow) bk.receiveShadow = true;
        toRemove.push(ch);
      } else if (ch.children && ch.children.length > 0) {
        collect(ch, false);
        staticGroups.push(ch);
      }
    }
  };

  collect(group, true);

  // Merge each material bucket with >=2 meshes or nested meshes into 1 single BufferGeometry Mesh
  for (const [mat, bk] of buckets.entries()) {
    if (bk.items.length === 1 && bk.items[0].isDirectRoot) {
      // Already a single direct child mesh for this material — keep as-is
      const keepMesh = bk.items[0].mesh;
      const idx = toRemove.indexOf(keepMesh);
      if (idx !== -1) toRemove.splice(idx, 1);
      continue;
    }

    const P = new Float32Array(bk.vTotal * 3);
    const N = new Float32Array(bk.vTotal * 3);
    const U = new Float32Array(bk.vTotal * 2);
    const use16 = bk.vTotal < 65536;
    const I = use16 ? new Uint16Array(bk.iTotal) : new Uint32Array(bk.iTotal);

    let vOff = 0;
    let iOff = 0;
    for (let k = 0; k < bk.items.length; k++) {
      const it = bk.items[k];
      const geo = it.geo;
      const posAttr = geo.attributes.position;
      const nrmAttr = geo.attributes.normal || null;
      const uvAttr = geo.attributes.uv || null;
      const idxAttr = geo.index || null;
      const relMat = it.relMat;
      _mergeNormMat.getNormalMatrix(relMat);
      const flipWinding = relMat.determinant() < 0;

      for (let i = 0; i < it.vc; i++) {
        _mergePos.fromBufferAttribute(posAttr, i).applyMatrix4(relMat);
        const d3 = (vOff + i) * 3;
        P[d3] = _mergePos.x;
        P[d3 + 1] = _mergePos.y;
        P[d3 + 2] = _mergePos.z;

        if (nrmAttr) {
          _mergeNrm.fromBufferAttribute(nrmAttr, i).applyMatrix3(_mergeNormMat).normalize();
          N[d3] = _mergeNrm.x;
          N[d3 + 1] = _mergeNrm.y;
          N[d3 + 2] = _mergeNrm.z;
        } else {
          N[d3] = 0;
          N[d3 + 1] = 1;
          N[d3 + 2] = 0;
        }

        if (uvAttr) {
          const d2 = (vOff + i) * 2;
          U[d2] = uvAttr.getX(i);
          U[d2 + 1] = uvAttr.getY(i);
        }
      }

      if (idxAttr) {
        for (let i = 0; i < it.ic; i += 3) {
          if (flipWinding && i + 2 < it.ic) {
            I[iOff + i] = idxAttr.getX(i) + vOff;
            I[iOff + i + 1] = idxAttr.getX(i + 2) + vOff;
            I[iOff + i + 2] = idxAttr.getX(i + 1) + vOff;
          } else {
            I[iOff + i] = idxAttr.getX(i) + vOff;
            if (i + 1 < it.ic) I[iOff + i + 1] = idxAttr.getX(i + 1) + vOff;
            if (i + 2 < it.ic) I[iOff + i + 2] = idxAttr.getX(i + 2) + vOff;
          }
        }
      } else {
        for (let i = 0; i < it.ic; i += 3) {
          if (flipWinding && i + 2 < it.ic) {
            I[iOff + i] = vOff + i;
            I[iOff + i + 1] = vOff + i + 2;
            I[iOff + i + 2] = vOff + i + 1;
          } else {
            I[iOff + i] = vOff + i;
            if (i + 1 < it.ic) I[iOff + i + 1] = vOff + i + 1;
            if (i + 2 < it.ic) I[iOff + i + 2] = vOff + i + 2;
          }
        }
      }

      vOff += it.vc;
      iOff += it.ic;
    }

    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    mergedGeo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    mergedGeo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
    mergedGeo.setIndex(new THREE.BufferAttribute(I, 1));
    mergedGeo.computeBoundingBox();
    mergedGeo.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(mergedGeo, mat);
    mergedMesh.castShadow = bk.castShadow;
    mergedMesh.receiveShadow = bk.receiveShadow;
    group.add(mergedMesh);
  }

  // Remove merged source meshes and dispose temporary primitive geometries
  for (let i = 0; i < toRemove.length; i++) {
    const m = toRemove[i];
    if (m.parent) m.parent.remove(m);
    if (m.geometry && !m.userData.sharedGeo) m.geometry.dispose();
  }
  // Prune now-empty static sub-groups (e.g. buttress rib containers)
  for (let i = 0; i < staticGroups.length; i++) {
    const sg = staticGroups[i];
    if (sg.children.length === 0 && sg.parent) {
      sg.parent.remove(sg);
    }
  }
}

// ----------------------------------------------------------------------------
// High-Detail Procedural V2 Structures (Crane, Silo, Airfield, Armory, TechCenter, AA)
// + Crisp Procedural Fallback for any GLB while still streaming
// ----------------------------------------------------------------------------
export function buildProceduralStructure(modelKey, faction, radius, palettes, sharedGeo = null) {
  const pal = palettes[faction] || palettes.gdi;
  const isGdi = faction !== 'nod';
  const bType = modelKey.includes(':') ? modelKey.split(':')[1] : modelKey;
  const root = new THREE.Group();
  const animParts = {
    rotators: [],
    radars: [],
    turret: null,
    recoilBarrels: [],
    beacons: [],
    padRings: [],
    emissiveMats: [pal.glow],
  };

  const addMesh = (parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  if (bType === 'crane') {
    const R = radius || 3.4;
    // Reinforced chamfered concrete & armor octagonal pad
    addMesh(root, new THREE.CylinderGeometry(R * 0.92, R * 1.02, 0.55, 8), pal.concrete, 0, 0.275, 0);
    addMesh(root, new THREE.CylinderGeometry(R * 0.82, R * 0.88, 0.22, 8), pal.darkMetal, 0, 0.62, 0);
    addMesh(root, new THREE.BoxGeometry(R * 1.32, 0.72, R * 1.12), pal.darkMetal, 0, 0.92, 0);
    // Corner stabilizer outrigger struts
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      addMesh(root, new THREE.BoxGeometry(0.45, 0.55, 0.9), pal.trim, ox * R * 0.62, 0.72, oz * R * 0.54, 0, Math.atan2(ox, oz), 0);
    }
    // Control bunker cab on side with glowing tactical visor & cooling stack
    addMesh(root, new THREE.BoxGeometry(R * 0.64, 1.32, R * 0.56), pal.armor, -R * 0.36, 1.56, R * 0.28);
    addMesh(root, new THREE.BoxGeometry(R * 0.56, 0.3, R * 0.48), pal.trim, -R * 0.36, 2.34, R * 0.28);
    addMesh(root, new THREE.BoxGeometry(R * 0.48, 0.32, 0.14), pal.darkMetal, -R * 0.36, 1.84, R * 0.56);
    addMesh(root, new THREE.BoxGeometry(R * 0.44, 0.14, 0.16), pal.glow, -R * 0.36, 1.78, R * 0.57);
    addMesh(root, new THREE.CylinderGeometry(0.14, 0.18, 1.1, 8), pal.darkMetal, -R * 0.56, 2.35, R * 0.08);
    // Heavy gantry pedestal
    addMesh(root, new THREE.CylinderGeometry(0.95, 1.32, 1.45, 8), pal.darkMetal, 0.35, 1.78, -0.2);
    // Rotating articulated crane mast & jib
    const jibPivot = new THREE.Group();
    jibPivot.position.set(0.35, 2.48, -0.2);
    root.add(jibPivot);
    animParts.rotators.push({ obj: jibPivot, speed: 0.48, axis: 'y' });

    // Vertical tower lattice column
    addMesh(jibPivot, new THREE.BoxGeometry(0.95, 3.85, 0.95), pal.armor, 0, 1.92, 0);
    addMesh(jibPivot, new THREE.BoxGeometry(1.14, 0.28, 1.14), pal.hazard, 0, 1.1, 0);
    addMesh(jibPivot, new THREE.BoxGeometry(1.14, 0.28, 1.14), pal.hazard, 0, 2.7, 0);
    // Operator cab pod
    addMesh(jibPivot, new THREE.BoxGeometry(1.15, 0.9, 1.25), pal.armor, 0.52, 3.2, 0.2);
    addMesh(jibPivot, new THREE.BoxGeometry(0.75, 0.45, 0.85), pal.darkMetal, 0.82, 3.25, 0.42);
    // Long cantilevered crane boom arm
    addMesh(jibPivot, new THREE.BoxGeometry(0.62, 0.62, 5.45), pal.armor, 0, 3.9, 1.85);
    addMesh(jibPivot, new THREE.BoxGeometry(0.78, 0.18, 5.15), pal.hazard, 0, 4.24, 1.85);
    // Counterweight block on back
    addMesh(jibPivot, new THREE.BoxGeometry(1.25, 0.95, 1.65), pal.darkMetal, 0, 3.8, -1.55);
    // Tension struts from apex
    addMesh(jibPivot, new THREE.CylinderGeometry(0.14, 0.35, 1.25, 6), pal.darkMetal, 0, 4.72, 0);
    addMesh(jibPivot, new THREE.CylinderGeometry(0.05, 0.05, 3.65, 5), pal.darkMetal, 0, 4.65, 1.6, 1.24, 0, 0);
    // Trolley & suspended hook
    addMesh(jibPivot, new THREE.BoxGeometry(0.85, 0.35, 0.9), pal.darkMetal, 0, 3.45, 3.6);
    addMesh(jibPivot, new THREE.CylinderGeometry(0.04, 0.04, 1.8, 5), pal.darkMetal, 0, 2.45, 3.6);
    addMesh(jibPivot, new THREE.BoxGeometry(0.55, 0.35, 0.55), pal.hazard, 0, 1.45, 3.6);
    // Flashing hazard beacon atop mast
    const beacon = addMesh(jibPivot, new THREE.SphereGeometry(0.28, 10, 8), pal.glow, 0, 5.45, 0);
    animParts.beacons.push(beacon);
    // Accent light strips on base
    addMesh(root, new THREE.BoxGeometry(R * 1.2, 0.12, 0.14), pal.glow, 0, 1.18, R * 0.58);
  } else if (bType === 'silo') {
    const R = radius || 2.3;
    // Chamfered concrete & steel containment base pad
    addMesh(root, new THREE.CylinderGeometry(R * 0.94, R * 1.04, 0.45, 8), pal.concrete, 0, 0.225, 0);
    addMesh(root, new THREE.BoxGeometry(R * 1.72, 0.34, R * 1.48), pal.darkMetal, 0, 0.56, 0);
    // Twin cylindrical Tiberium storage tanks with armored ribs & glowing green sight-gauges
    for (const sx of [-R * 0.44, R * 0.44]) {
      addMesh(root, new THREE.CylinderGeometry(0.88, 0.95, 2.7, 14), pal.armor, sx, 1.98, 0);
      // Ribbed reinforcing collars
      addMesh(root, new THREE.CylinderGeometry(1.0, 1.0, 0.22, 14), pal.darkMetal, sx, 1.05, 0);
      addMesh(root, new THREE.CylinderGeometry(1.0, 1.0, 0.22, 14), pal.darkMetal, sx, 1.95, 0);
      addMesh(root, new THREE.CylinderGeometry(1.0, 1.0, 0.22, 14), pal.darkMetal, sx, 2.85, 0);
      // Vertical containment buttresses
      addMesh(root, new THREE.BoxGeometry(0.22, 2.4, 0.34), pal.trim, sx + (sx < 0 ? -0.9 : 0.9), 1.9, 0);
      // Domed top cap + pressure valve
      addMesh(root, new THREE.SphereGeometry(0.86, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), pal.trim, sx, 3.28, 0);
      addMesh(root, new THREE.CylinderGeometry(0.24, 0.3, 0.32, 8), pal.darkMetal, sx, 4.18, 0);
      // Glowing emerald Tiberium glass sight-gauges (front & back, batched into 1 tibGlass draw call!)
      addMesh(root, new THREE.BoxGeometry(0.38, 1.95, 0.22), pal.tibGlass, sx, 1.95, 0.86);
      addMesh(root, new THREE.BoxGeometry(0.38, 1.95, 0.22), pal.tibGlass, sx, 1.95, -0.86);
    }
    // Manifold intake pipe bridge connecting tanks
    addMesh(root, new THREE.CylinderGeometry(0.24, 0.24, R * 0.96, 8), pal.darkMetal, 0, 3.05, 0, 0, 0, Math.PI / 2);
    addMesh(root, new THREE.BoxGeometry(0.62, 0.56, 0.95), pal.hazard, 0, 0.98, 0);
    const manifoldBeacon = addMesh(root, new THREE.BoxGeometry(0.34, 0.16, 0.16), pal.glow, 0, 3.38, 0);
    animParts.beacons.push(manifoldBeacon);
  } else if (bType === 'airfield') {
    const R = radius || 4.8;
    // Wide armored concrete & steel tarmac flight deck with chamfered apron
    addMesh(root, new THREE.BoxGeometry(R * 1.98, 0.42, R * 1.98), pal.concrete, 0, 0.21, 0);
    addMesh(root, new THREE.BoxGeometry(R * 1.88, 0.14, R * 1.88), pal.darkMetal, 0, 0.46, 0);
    // Perimeter tactical runway edge trim strips
    addMesh(root, new THREE.BoxGeometry(R * 1.82, 0.08, 0.16), pal.hazard, 0, 0.55, R * 0.9);
    addMesh(root, new THREE.BoxGeometry(0.16, 0.08, R * 1.72), pal.trim, -R * 0.9, 0.55, 0);
    addMesh(root, new THREE.BoxGeometry(0.16, 0.08, R * 1.72), pal.trim, R * 0.9, 0.55, 0);

    // 4 clearly marked VTOL landing pads aligned 1:1 with simulation.js _getAirfieldPadWorldPos
    // Pad indices: 0=(-1.85,-1.85), 1=(1.85,-1.85), 2=(-1.85,1.85), 3=(1.85,1.85)
    const padCoords = [
      [-1.85, -1.85],
      [1.85, -1.85],
      [-1.85, 1.85],
      [1.85, 1.85],
    ];
    const holoHex = isGdi ? 0x4ce8ff : 0xff2c42;
    const ringGeo = (sharedGeo && sharedGeo.padRing) || new THREE.RingGeometry(1.24, 1.56, 24);
    const discGeo = (sharedGeo && sharedGeo.padDisc) || new THREE.CircleGeometry(1.22, 24);

    for (let i = 0; i < padCoords.length; i++) {
      const [px, pz] = padCoords[i];
      addMesh(root, new THREE.CylinderGeometry(1.52, 1.64, 0.12, 8), pal.trim, px, 0.56, pz);
      addMesh(root, new THREE.CylinderGeometry(1.28, 1.28, 0.14, 8), pal.darkMetal, px, 0.58, pz);
      // Painted H / tactical pad crossbars
      addMesh(root, new THREE.BoxGeometry(1.38, 0.05, 0.2), pal.hazard, px, 0.66, pz);
      addMesh(root, new THREE.BoxGeometry(0.2, 0.05, 1.12), pal.hazard, px - 0.6, 0.66, pz);
      addMesh(root, new THREE.BoxGeometry(0.2, 0.05, 1.12), pal.hazard, px + 0.6, 0.66, pz);
      // Corner glowing approach beacons (static emissive glow markers batched into 1 glow draw call!)
      for (const [bx, bz] of [[-1.24, -1.24], [1.24, -1.24], [-1.24, 1.24], [1.24, 1.24]]) {
        addMesh(root, new THREE.CylinderGeometry(0.1, 0.13, 0.24, 6), pal.glow, px + bx, 0.68, pz + bz);
      }

      // Holographic rearm / alignment ring (pulses bright cyan/crimson when aircraft reloads!)
      const holoGroup = new THREE.Group();
      holoGroup.position.set(px, 0.72, pz);
      holoGroup.visible = false;
      root.add(holoGroup);

      const outerMat = new THREE.MeshBasicMaterial({
        color: holoHex,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const outerRing = new THREE.Mesh(ringGeo, outerMat);
      outerRing.rotation.x = -Math.PI / 2;
      outerRing.castShadow = false;
      outerRing.receiveShadow = false;
      outerRing.renderOrder = 6;
      outerRing.userData.sharedGeo = !!sharedGeo;
      holoGroup.add(outerRing);

      const discMat = new THREE.MeshBasicMaterial({
        color: holoHex,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const innerDisc = new THREE.Mesh(discGeo, discMat);
      innerDisc.rotation.x = -Math.PI / 2;
      innerDisc.position.y = -0.02;
      innerDisc.castShadow = false;
      innerDisc.receiveShadow = false;
      innerDisc.renderOrder = 5;
      innerDisc.userData.sharedGeo = !!sharedGeo;
      holoGroup.add(innerDisc);

      // Secondary rising holographic pulse ring
      const upperMat = new THREE.MeshBasicMaterial({
        color: isGdi ? 0xaef6ff : 0xff7888,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const upperRing = new THREE.Mesh(ringGeo, upperMat);
      upperRing.rotation.x = -Math.PI / 2;
      upperRing.position.y = 0.28;
      upperRing.scale.setScalar(0.86);
      upperRing.castShadow = false;
      upperRing.receiveShadow = false;
      upperRing.renderOrder = 7;
      upperRing.userData.sharedGeo = !!sharedGeo;
      holoGroup.add(upperRing);

      animParts.padRings.push({
        group: holoGroup,
        outerRing,
        innerDisc,
        upperRing,
        outerMat,
        discMat,
        upperMat,
        lx: px,
        lz: pz,
        sparkTimer: Math.random() * 0.3,
      });
    }

    // Control Tower on back edge
    if (isGdi) {
      // GDI Armored Airfield ATC Bunker + Hangar bay with angled wings & exhaust stacks
      addMesh(root, new THREE.BoxGeometry(2.8, 2.1, 1.65), pal.armor, 0, 1.5, -R * 0.84);
      addMesh(root, new THREE.CylinderGeometry(1.15, 1.5, 1.65, 8), pal.armor, 0, 3.25, -R * 0.84, 0, Math.PI / 8, 0);
      addMesh(root, new THREE.BoxGeometry(1.9, 0.52, 0.24), pal.glass, 0, 3.48, -R * 0.84 + 0.88);
      addMesh(root, new THREE.BoxGeometry(2.35, 0.16, 0.24), pal.glow, 0, 2.52, -R * 0.84 + 0.86);
      for (const sx of [-1.55, 1.55]) {
        addMesh(root, new THREE.BoxGeometry(0.45, 1.75, 1.35), pal.darkMetal, sx, 1.35, -R * 0.84, 0, 0, sx < 0 ? 0.16 : -0.16);
      }
    } else {
      // Nod Obsidian Air Tower Spire
      addMesh(root, new THREE.CylinderGeometry(1.05, 1.68, 3.25, 6), pal.armor, 0, 2.08, -R * 0.82);
      addMesh(root, new THREE.CylinderGeometry(0.55, 1.08, 1.95, 6), pal.darkMetal, 0, 4.25, -R * 0.82);
      addMesh(root, new THREE.BoxGeometry(0.28, 2.85, 1.65), pal.glow, 0, 2.75, -R * 0.82);
      for (const sx of [-1.25, 1.25]) {
        addMesh(root, new THREE.BoxGeometry(0.32, 2.8, 0.78), pal.darkMetal, sx, 1.95, -R * 0.82, 0, 0, sx < 0 ? -0.22 : 0.22);
      }
    }
    // Spinning radar dish on tower roof (2 merged draw calls: trim + glow)
    const radar = new THREE.Group();
    radar.position.set(0, isGdi ? 4.35 : 5.38, -R * 0.84);
    root.add(radar);
    addMesh(radar, new THREE.CylinderGeometry(0.12, 0.18, 0.65, 6), pal.trim, 0, 0.28, 0);
    addMesh(radar, new THREE.BoxGeometry(1.9, 0.54, 0.16), pal.trim, 0, 0.68, 0);
    addMesh(radar, new THREE.BoxGeometry(1.65, 0.14, 0.2), pal.glow, 0, 0.68, 0.06);
    animParts.radars.push({ obj: radar, speed: 2.1 });
  } else if (bType === 'armory') {
    const R = radius || 3.4;
    // Layered chamfered concrete foundation plinth
    addMesh(root, new THREE.CylinderGeometry(R * 0.92, R * 1.02, 0.48, 8), pal.concrete, 0, 0.24, 0);
    addMesh(root, new THREE.CylinderGeometry(R * 0.84, R * 0.9, 0.22, 8), pal.darkMetal, 0, 0.56, 0);

    if (isGdi) {
      // GDI Fortified Armory — Chamfered multi-tier armored citadel (zero flat boxiness!)
      // Sloped lower armored bastion (chamfered octagonal hull)
      addMesh(root, new THREE.CylinderGeometry(R * 0.72, R * 0.84, 1.72, 8), pal.armor, 0, 1.48, 0, 0, Math.PI / 8, 0);
      // Mid armor collar belt
      addMesh(root, new THREE.CylinderGeometry(R * 0.75, R * 0.75, 0.24, 8), pal.darkMetal, 0, 2.38, 0, 0, Math.PI / 8, 0);
      // Layered chamfered upper command deck (sloped octagon)
      addMesh(root, new THREE.CylinderGeometry(R * 0.48, R * 0.64, 1.05, 8), pal.trim, 0, 2.98, -0.12, 0, Math.PI / 8, 0);
      // Cantilevered tactical command visor bridge on upper deck
      addMesh(root, new THREE.BoxGeometry(R * 0.94, 0.56, R * 0.78), pal.armor, 0, 3.12, 0.26);
      // Recessed glowing cyan tactical slit windows (front + side observation slits)
      addMesh(root, new THREE.BoxGeometry(R * 0.82, 0.22, 0.16), pal.glass, 0, 3.18, 0.66);
      addMesh(root, new THREE.BoxGeometry(R * 0.78, 0.1, 0.18), pal.glow, 0, 3.04, 0.67);
      for (const sx of [-1, 1]) {
        addMesh(root, new THREE.BoxGeometry(0.16, 0.18, R * 0.52), pal.glass, sx * R * 0.48, 3.18, 0.26);
        addMesh(root, new THREE.BoxGeometry(0.18, 0.08, R * 0.48), pal.glow, sx * R * 0.49, 3.04, 0.26);
      }

      // 4 heavy angled armored buttress ribs clamping the corners (baked into static root!)
      for (let i = 0; i < 4; i++) {
        const g = new THREE.Group();
        g.rotation.y = i * Math.PI * 0.5 + Math.PI * 0.25;
        root.add(g);
        addMesh(g, new THREE.BoxGeometry(0.56, 2.35, 0.95), pal.darkMetal, 0, 1.68, R * 0.68, -0.24, 0, 0);
        addMesh(g, new THREE.BoxGeometry(0.32, 1.95, 0.34), pal.armor, 0, 1.72, R * 0.82, -0.24, 0, 0);
        addMesh(g, new THREE.BoxGeometry(0.14, 0.78, 0.14), pal.glow, 0, 2.32, R * 0.86, -0.24, 0, 0);
      }

      // Recessed armored infantry bay door + gold lintel + glowing side bollards
      addMesh(root, new THREE.BoxGeometry(2.15, 1.55, 0.55), pal.darkMetal, 0, 1.32, R * 0.66);
      addMesh(root, new THREE.BoxGeometry(1.55, 1.18, 0.26), pal.glass, 0, 1.24, R * 0.88);
      addMesh(root, new THREE.BoxGeometry(2.3, 0.22, 0.62), pal.armor, 0, 2.12, R * 0.7);
      for (const sx of [-1.06, 1.06]) {
        addMesh(root, new THREE.BoxGeometry(0.32, 1.52, 0.42), pal.armor, sx, 1.35, R * 0.84);
        addMesh(root, new THREE.BoxGeometry(0.14, 0.22, 0.14), pal.glow, sx, 2.18, R * 0.95);
      }

      // Twin industrial cooling exhaust stacks on rear flank
      for (const sx of [-0.95, 0.95]) {
        addMesh(root, new THREE.CylinderGeometry(0.22, 0.3, 1.75, 8), pal.darkMetal, sx, 2.75, -R * 0.56);
        addMesh(root, new THREE.CylinderGeometry(0.28, 0.28, 0.16, 8), pal.trim, sx, 3.25, -R * 0.56);
        addMesh(root, new THREE.CylinderGeometry(0.26, 0.26, 0.14, 8), pal.armor, sx, 3.55, -R * 0.56);
        addMesh(root, new THREE.CylinderGeometry(0.16, 0.16, 0.1, 8), pal.glow, sx, 3.64, -R * 0.56);
      }

      // Animated DUAL sensor & satellite comms arrays on upper roof
      const dishPrimary = new THREE.Group();
      dishPrimary.position.set(0.78, 3.52, -0.22);
      root.add(dishPrimary);
      addMesh(dishPrimary, new THREE.CylinderGeometry(0.12, 0.18, 0.95, 8), pal.trim, 0, 0.45, 0);
      addMesh(dishPrimary, new THREE.CylinderGeometry(0.88, 0.22, 0.36, 10), pal.trim, 0, 1.02, 0.2, 0.88, 0, 0);
      const feed1 = addMesh(dishPrimary, new THREE.SphereGeometry(0.15, 8, 6), pal.glow, 0, 1.18, 0.48);
      animParts.radars.push({ obj: dishPrimary, speed: 1.45 });
      animParts.beacons.push(feed1);

      const scannerSecondary = new THREE.Group();
      scannerSecondary.position.set(-0.82, 3.52, -0.05);
      root.add(scannerSecondary);
      addMesh(scannerSecondary, new THREE.CylinderGeometry(0.08, 0.12, 1.25, 6), pal.trim, 0, 0.62, 0);
      addMesh(scannerSecondary, new THREE.BoxGeometry(1.15, 0.22, 0.14), pal.trim, 0, 1.22, 0);
      animParts.radars.push({ obj: scannerSecondary, speed: -2.45 });
    } else {
      // Nod Secret Shrine — Layered chamfered obsidian citadel + buttress fins + dual ritual sensor crown
      // Stepped hexagonal obsidian lower vault
      addMesh(root, new THREE.CylinderGeometry(R * 0.72, R * 0.88, 1.65, 6), pal.armor, 0, 1.45, 0);
      // Recessed glowing crimson tactical slit ring around sanctuary waist
      addMesh(root, new THREE.CylinderGeometry(R * 0.74, R * 0.74, 0.22, 6), pal.darkMetal, 0, 2.34, 0);
      addMesh(root, new THREE.CylinderGeometry(R * 0.72, R * 0.72, 0.12, 6), pal.glow, 0, 2.34, 0);
      // Chamfered upper temple deck & tapered spire crown
      addMesh(root, new THREE.CylinderGeometry(R * 0.44, R * 0.64, 1.35, 6), pal.darkMetal, 0, 3.05, 0);
      addMesh(root, new THREE.ConeGeometry(R * 0.42, 1.65, 6), pal.armor, 0, 4.45, 0);

      // Armored front portal archway with recessed crimson slit & twin braziers
      addMesh(root, new THREE.BoxGeometry(1.85, 1.55, 0.72), pal.darkMetal, 0, 1.35, R * 0.68);
      addMesh(root, new THREE.BoxGeometry(1.12, 1.15, 0.22), pal.glass, 0, 1.25, R * 0.96);
      addMesh(root, new THREE.BoxGeometry(1.45, 0.16, 0.26), pal.glow, 0, 1.98, R * 0.98);

      // 6 dramatic angled armored obsidian buttress ribs & glowing crimson ritual blades
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const fin = new THREE.Group();
        fin.rotation.y = a;
        root.add(fin);
        addMesh(fin, new THREE.BoxGeometry(0.42, 3.25, 0.98), pal.darkMetal, 0, 2.05, R * 0.66, -0.22, 0, 0);
        addMesh(fin, new THREE.BoxGeometry(0.24, 2.45, 0.42), pal.trim, 0, 2.15, R * 0.82, -0.22, 0, 0);
        addMesh(fin, new THREE.BoxGeometry(0.14, 2.55, 0.16), pal.glow, 0, 2.15, R * 0.92, -0.22, 0, 0);
      }

      // Twin rear angled heat-exhaust vents
      for (const sx of [-1.05, 1.05]) {
        addMesh(root, new THREE.CylinderGeometry(0.18, 0.26, 1.5, 6), pal.darkMetal, sx, 2.55, -R * 0.58, -0.18, 0, 0);
        addMesh(root, new THREE.CylinderGeometry(0.14, 0.14, 0.12, 6), pal.glow, sx, 3.28, -R * 0.72, -0.18, 0, 0);
      }

      // Dual animated apex sensor/ritual arrays: spinning inner crimson crystal + counter-rotating sensor ring
      const orb = addMesh(root, new THREE.OctahedronGeometry(0.54, 0), pal.glow, 0, 5.45, 0);
      animParts.rotators.push({ obj: orb, speed: 1.75, axis: 'y' });
      animParts.beacons.push(orb);

      const sensorRing = new THREE.Group();
      sensorRing.position.set(0, 4.75, 0);
      root.add(sensorRing);
      addMesh(sensorRing, new THREE.TorusGeometry(1.18, 0.09, 6, 12), pal.trim, 0, 0, 0, Math.PI / 2, 0, 0);
      addMesh(sensorRing, new THREE.BoxGeometry(2.5, 0.12, 0.16), pal.trim, 0, 0, 0);
      addMesh(sensorRing, new THREE.BoxGeometry(0.16, 0.12, 2.5), pal.glow, 0, 0, 0);
      animParts.rotators.push({ obj: sensorRing, speed: -1.35, axis: 'y' });
    }
  } else if (bType === 'techcenter') {
    const R = radius || 4.4;
    // Layered octagonal concrete apron + armored plinth
    addMesh(root, new THREE.CylinderGeometry(R * 0.94, R * 1.04, 0.52, 8), pal.concrete, 0, 0.26, 0);
    addMesh(root, new THREE.CylinderGeometry(R * 0.86, R * 0.92, 0.24, 8), pal.darkMetal, 0, 0.62, 0);

    if (isGdi) {
      // GDI High-Tech Research & Command Complex — Chamfered multi-deck silhouette!
      // Lower sloped octagonal armored citadel
      addMesh(root, new THREE.CylinderGeometry(R * 0.74, R * 0.86, 1.95, 8), pal.armor, 0, 1.65, 0, 0, Math.PI / 8, 0);
      // Recessed front atrium glass & cyan tactical slit windows
      addMesh(root, new THREE.BoxGeometry(R * 1.15, 0.62, 0.34), pal.darkMetal, 0, 1.85, R * 0.72);
      addMesh(root, new THREE.BoxGeometry(R * 1.02, 0.38, 0.18), pal.glass, 0, 1.88, R * 0.86);
      addMesh(root, new THREE.BoxGeometry(R * 0.98, 0.1, 0.2), pal.glow, 0, 1.62, R * 0.87);

      // Layered chamfered upper research deck (stepped octagon + forward cantilevered lab wing)
      addMesh(root, new THREE.CylinderGeometry(R * 0.52, R * 0.68, 1.38, 8), pal.trim, 0, 3.25, -0.18, 0, Math.PI / 8, 0);
      addMesh(root, new THREE.BoxGeometry(R * 1.24, 0.72, R * 0.82), pal.armor, 0, 3.85, 0.42);
      addMesh(root, new THREE.BoxGeometry(R * 1.12, 0.24, R * 0.72), pal.darkMetal, 0, 4.3, 0.38);
      // Upper glowing tactical slit windows (panoramic front + side slits)
      addMesh(root, new THREE.BoxGeometry(R * 1.08, 0.24, 0.16), pal.glass, 0, 3.9, 0.82);
      addMesh(root, new THREE.BoxGeometry(R * 1.02, 0.1, 0.18), pal.glow, 0, 3.72, 0.83);
      for (const sx of [-1, 1]) {
        addMesh(root, new THREE.BoxGeometry(0.16, 0.2, R * 0.56), pal.glass, sx * R * 0.62, 3.9, 0.42);
        addMesh(root, new THREE.BoxGeometry(0.18, 0.08, R * 0.52), pal.glow, sx * R * 0.63, 3.72, 0.42);
      }

      // 4 heavy angled armored buttress ribs with glowing cyan energy conduits
      for (let i = 0; i < 4; i++) {
        const g = new THREE.Group();
        g.rotation.y = i * Math.PI * 0.5 + Math.PI * 0.25;
        root.add(g);
        addMesh(g, new THREE.BoxGeometry(0.72, 3.15, 1.18), pal.darkMetal, 0, 2.02, R * 0.72, -0.22, 0, 0);
        addMesh(g, new THREE.BoxGeometry(0.42, 2.65, 0.44), pal.armor, 0, 2.1, R * 0.9, -0.22, 0, 0);
        addMesh(g, new THREE.BoxGeometry(0.16, 2.1, 0.16), pal.glow, 0, 2.15, R * 0.96, -0.22, 0, 0);
      }

      // 4 industrial cooling exhaust stacks along rear reactor gallery
      for (const sx of [-1.55, -0.78, 0.78, 1.55]) {
        addMesh(root, new THREE.CylinderGeometry(0.24, 0.34, 2.25, 8), pal.darkMetal, sx, 2.95, -R * 0.66);
        addMesh(root, new THREE.CylinderGeometry(0.32, 0.32, 0.18, 8), pal.trim, sx, 3.65, -R * 0.66);
        addMesh(root, new THREE.CylinderGeometry(0.28, 0.28, 0.14, 8), pal.armor, sx, 3.98, -R * 0.66);
        addMesh(root, new THREE.CylinderGeometry(0.17, 0.17, 0.1, 8), pal.glow, sx, 4.1, -R * 0.66);
      }

      // Animated DUAL satellite / sensor arrays: primary orbital uplink dish + secondary telemetry radar
      const dishPrimary = new THREE.Group();
      dishPrimary.position.set(-0.75, 4.42, -0.32);
      root.add(dishPrimary);
      addMesh(dishPrimary, new THREE.CylinderGeometry(0.24, 0.36, 1.05, 8), pal.trim, 0, 0.48, 0);
      addMesh(dishPrimary, new THREE.CylinderGeometry(1.48, 0.32, 0.56, 12), pal.trim, 0, 1.28, 0.26, 0.85, 0, 0);
      addMesh(dishPrimary, new THREE.CylinderGeometry(1.52, 1.46, 0.1, 12), pal.trim, 0, 1.42, 0.42, 0.85, 0, 0);
      const emitter1 = addMesh(dishPrimary, new THREE.SphereGeometry(0.24, 8, 8), pal.glow, 0, 1.52, 0.72);
      animParts.radars.push({ obj: dishPrimary, speed: 1.15 });
      animParts.beacons.push(emitter1);

      const radarSecondary = new THREE.Group();
      radarSecondary.position.set(1.38, 4.42, 0.12);
      root.add(radarSecondary);
      addMesh(radarSecondary, new THREE.CylinderGeometry(0.14, 0.22, 1.35, 8), pal.trim, 0, 0.68, 0);
      addMesh(radarSecondary, new THREE.BoxGeometry(1.65, 0.36, 0.16), pal.trim, 0, 1.38, 0);
      animParts.radars.push({ obj: radarSecondary, speed: -2.2 });
    } else {
      // Nod Obsidian Tech Lab — Chamfered multi-tier monolith, containment ribs, exhaust stacks & dual emitter arrays
      // Stepped lower hexagonal bunker deck
      addMesh(root, new THREE.CylinderGeometry(R * 0.76, R * 0.92, 1.85, 6), pal.darkMetal, 0, 1.55, 0);
      // Chamfered mid laboratory gallery with recessed crimson tactical slit windows
      addMesh(root, new THREE.CylinderGeometry(R * 0.62, R * 0.76, 1.35, 6), pal.armor, 0, 3.05, 0);
      for (let i = 0; i < 6; i++) {
        const g = new THREE.Group();
        g.rotation.y = (i / 6) * Math.PI * 2;
        root.add(g);
        addMesh(g, new THREE.BoxGeometry(1.55, 0.28, 0.18), pal.glass, 0, 3.05, R * 0.68);
        addMesh(g, new THREE.BoxGeometry(1.42, 0.1, 0.2), pal.glow, 0, 2.86, R * 0.69);
      }
      // Chamfered upper vault deck
      addMesh(root, new THREE.CylinderGeometry(R * 0.42, R * 0.58, 1.15, 6), pal.darkMetal, 0, 4.25, 0);

      // Glowing crimson Tiberium research containment core visible through ribs
      addMesh(root, new THREE.CylinderGeometry(1.02, 1.02, 4.15, 10), pal.glow, 0, 3.25, 0);

      // 6 angled armored obsidian containment buttress claws
      for (let i = 0; i < 6; i++) {
        const g = new THREE.Group();
        g.rotation.y = (i / 6) * Math.PI * 2 + Math.PI / 6;
        root.add(g);
        addMesh(g, new THREE.BoxGeometry(0.62, 4.35, 1.15), pal.armor, 0, 2.75, R * 0.62, -0.22, 0, 0);
        addMesh(g, new THREE.BoxGeometry(0.34, 3.55, 0.45), pal.trim, 0, 2.82, R * 0.82, -0.22, 0, 0);
        addMesh(g, new THREE.BoxGeometry(0.16, 3.45, 0.18), pal.glow, 0, 2.88, R * 0.92, -0.22, 0, 0);
      }

      // 4 angled cooling exhaust stacks along the rear flanks
      for (const [sx, sz] of [[-1.65, -R * 0.58], [-0.85, -R * 0.74], [0.85, -R * 0.74], [1.65, -R * 0.58]]) {
        addMesh(root, new THREE.CylinderGeometry(0.22, 0.32, 2.2, 6), pal.darkMetal, sx, 2.75, sz, -0.14, 0, 0);
        addMesh(root, new THREE.CylinderGeometry(0.28, 0.28, 0.16, 6), pal.trim, sx, 3.55, sz - 0.1, -0.14, 0, 0);
        addMesh(root, new THREE.CylinderGeometry(0.16, 0.16, 0.12, 6), pal.glow, sx, 3.85, sz - 0.14, -0.14, 0, 0);
      }

      // Animated DUAL sensor / emitter arrays: primary spinning halo + secondary counter-rotating obsidian dish spire
      const halo = new THREE.Group();
      halo.position.set(0, 5.15, 0);
      root.add(halo);
      addMesh(halo, new THREE.TorusGeometry(1.72, 0.14, 8, 18), pal.trim, 0, 0, 0, Math.PI / 2, 0, 0);
      addMesh(halo, new THREE.BoxGeometry(3.45, 0.16, 0.22), pal.trim, 0, 0, 0);
      animParts.rotators.push({ obj: halo, speed: 1.45, axis: 'y' });

      const spireDish = new THREE.Group();
      spireDish.position.set(0, 5.55, 0);
      root.add(spireDish);
      addMesh(spireDish, new THREE.CylinderGeometry(0.16, 0.26, 1.15, 6), pal.armor, 0, 0.45, 0);
      addMesh(spireDish, new THREE.BoxGeometry(0.24, 1.15, 1.65), pal.armor, 0, 1.15, 0.2, 0.35, 0, 0);
      const apex = addMesh(spireDish, new THREE.OctahedronGeometry(0.32, 0), pal.glow, 0, 1.75, 0.35);
      animParts.radars.push({ obj: spireDish, speed: -2.1 });
      animParts.beacons.push(apex);
    }
  } else if (bType === 'aa') {
    const R = radius || 2.1;
    // Armored octagonal AA emplacement
    addMesh(root, new THREE.CylinderGeometry(R * 0.92, R * 1.04, 0.55, 8), pal.concrete, 0, 0.275, 0);
    addMesh(root, new THREE.CylinderGeometry(R * 0.72, R * 0.86, 0.88, 8), pal.darkMetal, 0, 0.96, 0);
    // Rotating turret assembly (tracks targets via building.turretYaw!)
    const turret = new THREE.Group();
    turret.position.set(0, 1.42, 0);
    root.add(turret);
    animParts.turret = turret;

    if (isGdi) {
      // GDI Twin Flak Autocannon Battery with articulated recoiling barrels (batched into 1 recoil assembly)
      addMesh(turret, new THREE.BoxGeometry(1.72, 1.05, 1.92), pal.armor, 0, 0.55, -0.1);
      addMesh(turret, new THREE.BoxGeometry(1.3, 0.22, 0.25), pal.glow, 0, 1.12, 0.45);
      const bGroup = new THREE.Group();
      bGroup.position.set(0, 0.92, 0.45);
      bGroup.rotation.x = -0.45; // Elevated flak pitch
      turret.add(bGroup);
      for (const sx of [-0.46, 0.46]) {
        addMesh(bGroup, new THREE.CylinderGeometry(0.13, 0.18, 2.4, 8), pal.darkMetal, sx, 0, 1.15, Math.PI / 2, 0, 0);
        addMesh(bGroup, new THREE.CylinderGeometry(0.21, 0.21, 0.34, 8), pal.hazard, sx, 0, 2.2, Math.PI / 2, 0, 0);
      }
      animParts.recoilBarrels.push({ obj: bGroup, baseZ: 0.45 });
      // Side target acquisition radar
      const dish = addMesh(turret, new THREE.BoxGeometry(0.18, 0.85, 0.9), pal.trim, 1.02, 0.95, -0.2);
      animParts.radars.push({ obj: dish, speed: 3.5 });
    } else {
      // Nod SAM Turret — stealth quad missile pod (batched into 1 recoil assembly)
      addMesh(turret, new THREE.BoxGeometry(1.85, 0.95, 1.95), pal.armor, 0, 0.52, -0.05);
      const podGroup = new THREE.Group();
      podGroup.position.set(0, 0.95, 0.15);
      podGroup.rotation.x = -0.52;
      turret.add(podGroup);
      for (const sx of [-0.62, 0.62]) {
        addMesh(podGroup, new THREE.BoxGeometry(0.68, 0.72, 1.95), pal.darkMetal, sx, 0, 0);
        addMesh(podGroup, new THREE.CylinderGeometry(0.14, 0.14, 0.22, 8), pal.glow, sx - 0.16, 0.16, 0.98, Math.PI / 2, 0, 0);
        addMesh(podGroup, new THREE.CylinderGeometry(0.14, 0.14, 0.22, 8), pal.glow, sx + 0.16, 0.16, 0.98, Math.PI / 2, 0, 0);
        addMesh(podGroup, new THREE.CylinderGeometry(0.14, 0.14, 0.22, 8), pal.glow, sx - 0.16, -0.16, 0.98, Math.PI / 2, 0, 0);
        addMesh(podGroup, new THREE.CylinderGeometry(0.14, 0.14, 0.22, 8), pal.glow, sx + 0.16, -0.16, 0.98, Math.PI / 2, 0, 0);
      }
      animParts.recoilBarrels.push({ obj: podGroup, baseZ: 0.15 });
      addMesh(turret, new THREE.BoxGeometry(0.42, 0.26, 0.75), pal.glow, 0, 1.15, 0.25);
    }
  } else {
    // Graceful tactical fallback structure while GLB is streaming
    const R = radius || 3.4;
    addMesh(root, new THREE.CylinderGeometry(R * 0.9, R * 0.98, 0.45, 8), pal.concrete, 0, 0.225, 0);
    addMesh(root, new THREE.CylinderGeometry(R * 0.68, R * 0.8, 1.85, 8), pal.armor, 0, 1.35, 0, 0, Math.PI / 8, 0);
    addMesh(root, new THREE.BoxGeometry(R * 0.95, 0.9, R * 0.9), pal.trim, 0, 2.65, 0);
    addMesh(root, new THREE.BoxGeometry(R * 1.2, 0.18, 0.2), pal.glow, 0, 2.1, R * 0.64);
  }

  // Collapse all static same-material sub-meshes into 1 draw call per material
  // while keeping animated sub-parts (rotators, radars, turret, recoilBarrels, beacons, padRings) separate
  const excludeSet = new Set();
  const animatedGroups = [];
  for (const r of animParts.rotators) {
    excludeSet.add(r.obj);
    if (!r.obj.isMesh) animatedGroups.push(r.obj);
  }
  for (const r of animParts.radars) {
    excludeSet.add(r.obj);
    if (!r.obj.isMesh) animatedGroups.push(r.obj);
  }
  if (animParts.turret) {
    excludeSet.add(animParts.turret);
    if (!animParts.turret.isMesh) animatedGroups.push(animParts.turret);
  }
  for (const rb of animParts.recoilBarrels) {
    excludeSet.add(rb.obj);
    if (!rb.obj.isMesh) animatedGroups.push(rb.obj);
  }
  for (const bc of animParts.beacons) {
    excludeSet.add(bc);
  }
  for (const pr of animParts.padRings) {
    excludeSet.add(pr.group);
  }

  mergeGroupByMaterial(root, excludeSet);
  for (let i = 0; i < animatedGroups.length; i++) {
    mergeGroupByMaterial(animatedGroups[i], excludeSet);
  }

  root.userData.animParts = animParts;
  root.userData.isProcedural = true;
  return root;
}

// Graceful procedural unit fallback while GLB streams
function buildProceduralUnit(spec, palettes) {
  const pal = palettes[spec.faction] || palettes.gdi;
  const g = new THREE.Group();
  const isInf = (spec.squadSize || 1) > 1 || spec.armor === 'inf' || spec.armor === 'heavy_inf';
  if (isInf) {
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.65, 4, 8), pal.armor);
    body.position.y = 0.68;
    body.castShadow = false;
    body.receiveShadow = false;
    g.add(body);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.24), pal.glow);
    visor.position.set(0, 1.08, 0.16);
    visor.castShadow = false;
    visor.receiveShadow = false;
    g.add(visor);
  } else if (spec.air) {
    const fuse = new THREE.Mesh(new THREE.ConeGeometry(0.75, 2.8, 6), pal.armor);
    fuse.rotation.x = Math.PI / 2;
    fuse.position.y = 0.55;
    fuse.castShadow = true;
    g.add(fuse);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 1.1), pal.trim);
    wing.position.set(0, 0.55, -0.2);
    wing.castShadow = true;
    g.add(wing);
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, 0.9), pal.glow);
    cockpit.position.set(0, 0.72, 0.45);
    g.add(cockpit);
  } else {
    const r = spec.rad || 1.6;
    const hull = new THREE.Mesh(new THREE.BoxGeometry(r * 1.45, r * 0.55, r * 1.9), pal.armor);
    hull.position.y = r * 0.38;
    hull.castShadow = true;
    hull.receiveShadow = true;
    g.add(hull);
    if (spec.turret) {
      const tur = new THREE.Mesh(new THREE.BoxGeometry(r * 0.9, r * 0.42, r * 0.95), pal.trim);
      tur.position.y = r * 0.82;
      tur.castShadow = true;
      g.add(tur);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, r * 1.4, 8), pal.darkMetal);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, r * 0.84, r * 0.85);
      g.add(barrel);
    }
    const accent = new THREE.Mesh(new THREE.BoxGeometry(r * 1.1, 0.14, 0.18), pal.glow);
    accent.position.set(0, r * 0.65, r * 0.95);
    g.add(accent);
  }
  g.userData.isProcedural = true;
  return g;
}

// Distinct procedural attachments for units sharing a manifest modelKey (Firehawk, Vertigo, APC, Shadow)
function attachUnitVariantDetails(unitType, container, palettes) {
  const pal = palettes[unitType.startsWith('nod') ? 'nod' : 'gdi'];
  if (unitType === 'gdi_firehawk') {
    // Swept supersonic delta wings + twin afterburners
    const wing = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.14, 1.35), pal.armor);
    wing.position.set(0, 0.85, -0.35);
    wing.castShadow = true;
    container.add(wing);
    for (const sx of [-0.75, 0.75]) {
      const thr = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 1.1, 8), pal.darkMetal);
      thr.rotation.x = Math.PI / 2;
      thr.position.set(sx, 0.75, -1.45);
      container.add(thr);
      const gl = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), pal.glow);
      gl.position.set(sx, 0.75, -2.0);
      container.add(gl);
    }
  } else if (unitType === 'nod_vertigo') {
    // Sleek stealth flying-wing bomber fins
    const wing = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.12, 1.5), pal.darkMetal);
    wing.position.set(0, 0.85, -0.2);
    wing.castShadow = true;
    container.add(wing);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.08, 0.14), pal.glow);
    strip.position.set(0, 0.92, -0.92);
    container.add(strip);
  } else if (unitType === 'gdi_apc') {
    // Rear armored troop bay canopy with side firing ports
    const bay = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.82, 1.85), pal.armor);
    bay.position.set(0, 1.02, -0.45);
    bay.castShadow = true;
    container.add(bay);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.14, 1.5), pal.glow);
    stripe.position.set(0, 1.15, -0.45);
    container.add(stripe);
  } else if (unitType === 'nod_shadow') {
    // Compact dark glider pack on shoulders
    const pack = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.1, 0.42), pal.darkMetal);
    pack.position.set(0, 1.15, -0.26);
    container.add(pack);
  }
}

// ----------------------------------------------------------------------------
// Stylized Instant SVG Fallback Portrait (shown on Frame 1 before GLB snap)
// ----------------------------------------------------------------------------
function buildFallbackPortraitSVG(label, faction, isBuilding, keyHint = '') {
  const isGdi = faction !== 'nod';
  const bg0 = isGdi ? '#2b3b52' : '#3d1520';
  const bg1 = isGdi ? '#0c131d' : '#0f080c';
  const accent = isGdi ? '#f4be3a' : '#ff3848';
  const hi = isGdi ? '#58ccff' : '#ff7b86';
  const raw = String(label || '').replace(/^(GDI|Nod)\s+/i, '');
  const shortText = raw.slice(0, 12).toUpperCase();
  const h = `${keyHint} ${raw}`.toLowerCase();

  let icon = '';
  if (/power|plant/.test(h)) {
    icon = `<polygon points="70,22 44,62 62,62 56,92 84,50 66,50" fill="${accent}" fill-opacity="0.88" stroke="#fff6d6" stroke-width="1.5"/>`;
  } else if (/refin|silo|harv/.test(h)) {
    icon = `<polygon points="64,22 86,44 78,84 50,84 42,44" fill="#2ee87c" fill-opacity="0.30" stroke="#42ff92" stroke-width="2.5"/>
            <polygon points="64,34 75,50 70,74 58,74 53,50" fill="#42ff92" fill-opacity="0.55"/>`;
  } else if (/air|orca|hawk|venom|vertigo/.test(h)) {
    icon = `<path d="M64,22 L73,48 L104,58 L73,65 L70,84 L82,90 L64,86 L46,90 L58,84 L55,65 L24,58 L55,48 Z" fill="${accent}" fill-opacity="0.34" stroke="${hi}" stroke-width="2.2"/>`;
  } else if (/turret|tower|cannon|obelisk|sonic|aa|sam|shred/.test(h)) {
    icon = `<circle cx="64" cy="56" r="24" fill="none" stroke="${accent}" stroke-width="2.2" stroke-dasharray="6 4"/>
            <circle cx="64" cy="56" r="10" fill="${hi}" fill-opacity="0.35" stroke="${hi}" stroke-width="2"/>
            <line x1="64" y1="24" x2="64" y2="88" stroke="${accent}" stroke-width="1.8"/><line x1="32" y1="56" x2="96" y2="56" stroke="${accent}" stroke-width="1.8"/>`;
  } else if (/radar|tech|command|oper|armory|shrine|super|temple|ion/.test(h)) {
    icon = `<circle cx="64" cy="56" r="26" fill="${hi}" fill-opacity="0.12" stroke="${hi}" stroke-width="2"/>
            <path d="M46,70 A22,22 0 0,1 82,42" fill="none" stroke="${accent}" stroke-width="3"/>
            <circle cx="64" cy="56" r="5" fill="${accent}"/>`;
  } else if (isBuilding) {
    icon = `<path d="M26,84 L26,48 L46,32 L82,32 L102,48 L102,84 Z" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="2.4"/>
            <rect x="44" y="48" width="40" height="22" rx="2" fill="${hi}" fill-opacity="0.28" stroke="${hi}" stroke-width="1.8"/>
            <line x1="22" y1="84" x2="106" y2="84" stroke="${hi}" stroke-width="2.4"/>`;
  } else if (/rifle|miss|eng|gren|snip|zone|commando|milit|fanat|black|shadow/.test(h)) {
    icon = `<path d="M64,24 L90,46 L90,64 L64,44 L38,64 L38,46 Z" fill="${accent}" fill-opacity="0.72"/>
            <path d="M64,46 L86,66 L86,82 L64,64 L42,82 L42,66 Z" fill="${hi}" fill-opacity="0.58"/>`;
  } else {
    icon = `<rect x="30" y="54" width="68" height="24" rx="5" fill="${accent}" fill-opacity="0.28" stroke="${accent}" stroke-width="2.4"/>
            <rect x="44" y="38" width="36" height="18" rx="3" fill="${hi}" fill-opacity="0.32" stroke="${hi}" stroke-width="2"/>
            <line x1="78" y1="46" x2="106" y2="42" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
    <defs><radialGradient id="g" cx="50%" cy="38%" r="68%"><stop offset="0%" stop-color="${bg0}"/><stop offset="100%" stop-color="${bg1}"/></radialGradient></defs>
    <rect width="128" height="128" fill="url(#g)"/>
    ${icon}
    <path d="M8,22 L8,8 L22,8 M106,8 L120,8 L120,22 M8,106 L8,120 L22,120 M106,120 L120,120 L120,106" fill="none" stroke="${accent}" stroke-width="2.4" opacity="0.8"/>
    <text x="64" y="112" text-anchor="middle" fill="#eef4fc" font-family="system-ui,sans-serif" font-size="10.5" font-weight="800" letter-spacing="0.8">${shortText}</text>
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

// ============================================================================
// ModelManager — Streaming GLB Loader, Living Entity Sync & 3D Portrait Studio
// ============================================================================
export class ModelManager {
  constructor(sceneRenderer, bus) {
    this.sceneRenderer = sceneRenderer;
    this.scene = sceneRenderer.scene;
    this.renderer = sceneRenderer.renderer;
    this.camera = sceneRenderer.camera;
    this.bus = bus;
    this.isMobile = !!(sceneRenderer && sceneRenderer.isMobile);

    this.manifest = null;
    this._manifestPromise = null;
    this._cache = null;
    this._inflight = new Map();

    // Parsed GLB asset templates
    this.unitTemplates = new Map();     // modelKey -> { parts, rotY, yOff, height, bbox }
    this.buildingTemplates = new Map(); // modelKey -> { parts, rotY, yOff, height, bbox }

    // Live world scene graphs keyed by entity ID
    this.buildingNodes = new Map();
    this.unitNodes = new Map();
    this.huskNodes = new Map();

    // Shared root containers
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'EntityModelsRoot';
    this.scene.add(this.rootGroup);

    // Shared photorealistic PBR WebP textures (riveted steel & poured concrete)
    const maxAniso =
      this.renderer && this.renderer.capabilities && typeof this.renderer.capabilities.getMaxAnisotropy === 'function'
        ? Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
        : 4;
    this._pbrTex = loadProceduralPBRTextures(maxAniso, (texSet, allDone) => {
      applyPBRTexturesToPalettes(this.palettes, texSet);
      // Refresh any already-cached V2 procedural structure portraits once WebP maps decode
      if (allDone && this.portraits) {
        for (const key of Array.from(this.portraits.keys())) {
          if (/:(crane|silo|airfield|armory|techcenter|def_aa|aa)$/.test(key)) {
            const fac = key.startsWith('nod') ? 'nod' : 'gdi';
            this._enqueuePortrait(key, fac);
          }
        }
      }
    });

    // Shared procedural palettes & tactical assets
    this.palettes = {
      gdi: createPalette('gdi', this._pbrTex),
      nod: createPalette('nod', this._pbrTex),
    };
    this._sharedGeo = {
      shadowPlane: new THREE.PlaneGeometry(1, 1),
      hpBg: new THREE.PlaneGeometry(1, 0.14),
      hpFill: new THREE.PlaneGeometry(1, 0.11),
      pip: new THREE.PlaneGeometry(0.2, 0.2),
      selRing: new THREE.PlaneGeometry(1, 1),
      selRingFlat: new THREE.PlaneGeometry(1, 1),
      obeliskOrb: new THREE.SphereGeometry(0.45, 12, 10),
      smokePuff: new THREE.PlaneGeometry(1, 1),
      padRing: new THREE.RingGeometry(1.24, 1.58, 24),
      padDisc: new THREE.CircleGeometry(1.22, 24),
      vtolCone: new THREE.ConeGeometry(0.32, 1.45, 10, 1, true),
      vtolCore: new THREE.ConeGeometry(0.16, 0.92, 8, 1, true),
      rotorDisc: new THREE.PlaneGeometry(5.6, 5.6),
    };
    // Pre-orient instanced ground planes flat on XZ (+Y normal) for zero-allocation matrix writes
    this._sharedGeo.shadowPlane.rotateX(-Math.PI / 2);
    this._sharedGeo.selRingFlat.rotateX(-Math.PI / 2);
    this._sharedGeo.rotorDisc.rotateX(-Math.PI / 2);
    // Shift thruster cone pivots to their nozzle base so scaling Y elongates smoothly downward
    this._sharedGeo.vtolCone.rotateX(Math.PI);
    this._sharedGeo.vtolCone.translate(0, -0.725, 0);
    this._sharedGeo.vtolCore.rotateX(Math.PI);
    this._sharedGeo.vtolCore.translate(0, -0.46, 0);
    this._sharedTex = {
      contactShadow: createContactShadowTexture(),
      wrenchBeacon: createWrenchBeaconTexture(),
      lowPower: createLowPowerTexture(),
      rotorBlur: createRotorBlurTexture(),
      selGdi: createSelectionRingTexture('#f6e29c'),
      selNod: createSelectionRingTexture('#ff5660'),
      frameGdi: createBuildingFrameTexture('#f6e29c'),
      frameNod: createBuildingFrameTexture('#ff5660'),
      vetGdi: [null, createVetBadgeTexture(1, 'gdi'), createVetBadgeTexture(2, 'gdi'), createVetBadgeTexture(3, 'gdi')],
      vetNod: [null, createVetBadgeTexture(1, 'nod'), createVetBadgeTexture(2, 'nod'), createVetBadgeTexture(3, 'nod')],
    };
    this._sharedMat = {
      contactShadow: new THREE.MeshBasicMaterial({
        map: this._sharedTex.contactShadow,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
      rotorDisc: new THREE.MeshBasicMaterial({
        map: this._sharedTex.rotorBlur,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      selGdi: new THREE.MeshBasicMaterial({
        map: this._sharedTex.selGdi,
        transparent: true,
        opacity: 0.90,
        depthWrite: false,
      }),
      selNod: new THREE.MeshBasicMaterial({
        map: this._sharedTex.selNod,
        transparent: true,
        opacity: 0.90,
        depthWrite: false,
      }),
      frameGdi: new THREE.MeshBasicMaterial({
        map: this._sharedTex.frameGdi,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      }),
      frameNod: new THREE.MeshBasicMaterial({
        map: this._sharedTex.frameNod,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      }),
      hpBg: new THREE.MeshBasicMaterial({ color: 0x090d14, transparent: true, opacity: 0.85, depthTest: false }),
      wrench: new THREE.SpriteMaterial({ map: this._sharedTex.wrenchBeacon, transparent: true, depthTest: false }),
      lowPower: new THREE.SpriteMaterial({ map: this._sharedTex.lowPower, transparent: true, depthTest: false }),
      charred: new THREE.MeshStandardMaterial({
        color: 0x1e1d1c,
        roughness: 0.92,
        metalness: 0.38,
        emissive: 0x260d04,
        emissiveIntensity: 0.45,
        envMapIntensity: 0.8,
      }),
      stealthGdi: new THREE.MeshStandardMaterial({
        color: 0x58c8ff,
        emissive: 0x1a78b8,
        emissiveIntensity: 0.75,
        roughness: 0.15,
        metalness: 0.8,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
      stealthNod: new THREE.MeshStandardMaterial({
        color: 0x90a8c8,
        emissive: 0x581628,
        emissiveIntensity: 0.72,
        roughness: 0.15,
        metalness: 0.85,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      }),
      scaffoldGdi: new THREE.MeshBasicMaterial({
        color: 0xd9a13b,
        wireframe: true,
        transparent: true,
        opacity: 0.72,
      }),
      scaffoldNod: new THREE.MeshBasicMaterial({
        color: 0xc84638,
        wireframe: true,
        transparent: true,
        opacity: 0.72,
      }),
      cargoGreen: new THREE.MeshStandardMaterial({
        color: 0x28ff6c,
        emissive: 0x1ee058,
        emissiveIntensity: 1.9,
        roughness: 0.2,
        metalness: 0.25,
      }),
      cargoBlue: new THREE.MeshStandardMaterial({
        color: 0x38d0ff,
        emissive: 0x189cff,
        emissiveIntensity: 2.3,
        roughness: 0.15,
        metalness: 0.3,
      }),
    };

    // Shared InstancedMesh batches: 1 draw call for all contact shadows + 1-2 for all unit selection rings!
    this._shadowCap = 256;
    this._shadowInstMesh = new THREE.InstancedMesh(
      this._sharedGeo.shadowPlane,
      this._sharedMat.contactShadow,
      this._shadowCap
    );
    this._shadowInstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._shadowInstMesh.castShadow = false;
    this._shadowInstMesh.receiveShadow = false;
    this._shadowInstMesh.frustumCulled = false;
    this._shadowInstMesh.renderOrder = 1;
    this._shadowInstMesh.count = 0;
    this._shadowInstMesh.visible = false;
    this.rootGroup.add(this._shadowInstMesh);

    this._selCap = 160;
    this._selGdiInst = new THREE.InstancedMesh(
      this._sharedGeo.selRingFlat,
      this._sharedMat.selGdi,
      this._selCap
    );
    this._selGdiInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._selGdiInst.castShadow = false;
    this._selGdiInst.receiveShadow = false;
    this._selGdiInst.frustumCulled = false;
    this._selGdiInst.renderOrder = 2;
    this._selGdiInst.count = 0;
    this._selGdiInst.visible = false;
    this.rootGroup.add(this._selGdiInst);

    this._selNodInst = new THREE.InstancedMesh(
      this._sharedGeo.selRingFlat,
      this._sharedMat.selNod,
      this._selCap
    );
    this._selNodInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._selNodInst.castShadow = false;
    this._selNodInst.receiveShadow = false;
    this._selNodInst.frustumCulled = false;
    this._selNodInst.renderOrder = 2;
    this._selNodInst.count = 0;
    this._selNodInst.visible = false;
    this.rootGroup.add(this._selNodInst);

    // Portrait studio state (lazy 96x96 mobile / 128x128 desktop WebGL offscreen rendering)
    this.portraits = new Map();
    this._portraitQueue = [];
    this._portraitQueuedSet = new Set();
    this._portraitFallback = new Map();
    this._studio = null;

    // Reusable per-frame lookup map & active ID sets (zero GC)
    this._unitById = new Map();
    this._selSet = new Set();
    this._activeBldgIds = new Set();
    this._activeUnitIds = new Set();
    this._activeHuskIds = new Set();

    // Optional external visibility callback
    this._visibilityFn = null;
    this._elapsed = 0;
    this._frameCounter = 0;

    // Bus listeners
    this._unsubs = [];
    if (this.bus) {
      this._unsubs.push(
        this.bus.on('match:start', (payload) => {
          this.clearEntities();
          const st = payload && payload.state;
          if (st && st.teams) {
            const facs = [...new Set(st.teams.map((t) => t.faction).filter(Boolean))];
            if (facs.length) this.loadManifest(facs);
          }
        }),
        this.bus.on('weapon:fired', (ev) => {
          if (!ev || !ev.src) return;
          const fireYaw =
            ev.tx !== undefined && ev.sx !== undefined
              ? Math.atan2(ev.tx - ev.sx, ev.tz - ev.sz)
              : null;
          const isHeavyWpn =
            ev.wpn === 'cannon' ||
            ev.wpn === 'railgun' ||
            ev.wpn === 'artillery' ||
            ev.wpn === 'epic' ||
            ev.wpn === 'obelisk' ||
            ev.wpn === 'sonic';
          const kickAmt = isHeavyWpn ? 1.0 : 0.72;
          const uNode = this.unitNodes.get(ev.src.id);
          if (uNode) {
            uNode.fireRecoil = Math.min(1.15, uNode.fireRecoil * 0.35 + kickAmt);
            if (fireYaw !== null) uNode.recoilYaw = fireYaw;
          }
          const bNode = this.buildingNodes.get(ev.src.id);
          if (bNode) {
            bNode.fireRecoil = Math.min(1.15, bNode.fireRecoil * 0.35 + kickAmt);
            if (fireYaw !== null) bNode.recoilYaw = fireYaw;
          }
        })
      );
    }

    // Begin streaming active GDI & Nod GLBs right away
    this.loadManifest(['gdi', 'nod']);
  }

  setVisibilityFn(fn) {
    this._visibilityFn = fn;
  }

  // Consistent world-space muzzle height & forward point lookup for vehicles/defenses
  getMuzzlePoint(entityId, fallback = null) {
    const uNode = this.unitNodes.get(entityId);
    if (uNode) {
      const yaw = uNode.recoilYaw ?? uNode.lastYaw ?? uNode.tiltGroup.rotation.y ?? 0;
      const fwd = uNode.muzzleForward || 1.2;
      const h = uNode.muzzleHeight || 1.4;
      return {
        x: uNode.root.position.x + Math.sin(yaw) * fwd,
        y: uNode.root.position.y + (uNode.spec && uNode.spec.air ? uNode.altitude : 0) + h,
        z: uNode.root.position.z + Math.cos(yaw) * fwd,
      };
    }
    const bNode = this.buildingNodes.get(entityId);
    if (bNode) {
      const yaw = bNode.recoilYaw ?? bNode.root.rotation.y ?? 0;
      const fwd = bNode.muzzleForward || 1.4;
      const h = bNode.muzzleHeight || bNode.visualHeight * 0.72;
      return {
        x: bNode.root.position.x + Math.sin(yaw) * fwd,
        y: bNode.root.position.y + h,
        z: bNode.root.position.z + Math.cos(yaw) * fwd,
      };
    }
    return fallback;
  }

  // --------------------------------------------------------------------------
  // Manifest & Meshopt-Compressed GLB Streaming with Cache API (`tw-v2-models-v1`)
  // --------------------------------------------------------------------------
  async _ensureManifest() {
    if (this.manifest) return this.manifest;
    if (this._manifestPromise) return this._manifestPromise;
    this._manifestPromise = (async () => {
      try {
        const res = await fetch('./assets/models/manifest.json', { cache: 'no-cache' });
        if (!res.ok) return null;
        this.manifest = await res.json();
        if (typeof caches !== 'undefined' && typeof location !== 'undefined' && location.protocol.startsWith('http')) {
          try {
            this._cache = await caches.open(CACHE_NAME);
          } catch (_) {
            this._cache = null;
          }
        }
        return this.manifest;
      } catch (_) {
        return null;
      }
    })();
    return this._manifestPromise;
  }

  async _fetchGLBCached(file) {
    const url = './assets/models/' + file;
    if (this._cache) {
      try {
        const hit = await this._cache.match(url);
        if (hit) return await hit.arrayBuffer();
      } catch (_) {}
    }
    const res = await fetch(url);
    if (!res.ok) return null;
    if (this._cache) {
      try {
        await this._cache.put(url, res.clone());
      } catch (_) {}
    }
    return await res.arrayBuffer();
  }

  _computeTargetSpan(kind, key, cfg) {
    const manifestScale = (cfg && cfg.scale) || (kind === 'bldg' ? 4.4 : 2.2);
    if (kind === 'bldg') {
      // Match building spec radius in V2 180x180 world
      let matchedRadius = 0;
      for (const b of Object.values(BUILDINGS)) {
        if ((b.gdi && b.gdi.modelKey === key) || (b.nod && b.nod.modelKey === key)) {
          matchedRadius = b.radius;
          break;
        }
      }
      return Math.max(manifestScale * MODEL_SCALE_BOOST, matchedRadius * 1.78);
    }
    // Units: infantry vs vehicles
    const spec = UNITS[key];
    if (spec && ((spec.squadSize || 1) > 1 || spec.armor === 'inf' || spec.armor === 'heavy_inf')) {
      return manifestScale * 1.45;
    }
    const radTarget = spec && spec.rad ? spec.rad * 2.05 : 0;
    return Math.max(manifestScale * 1.45, radTarget);
  }

  async _loadEntry(kind, key, cfg) {
    const map = kind === 'bldg' ? this.buildingTemplates : this.unitTemplates;
    if (map.has(key)) return true;
    const inflightId = `${kind}:${key}`;
    if (this._inflight.has(inflightId)) return this._inflight.get(inflightId);

    const promise = (async () => {
      try {
        const file = typeof cfg === 'string' ? cfg : cfg.file;
        const buf = await this._fetchGLBCached(file);
        if (!buf) return false;
        const targetSpan = this._computeTargetSpan(kind, key, cfg);
        const parsed = await parseGLBToPBRParts(buf, targetSpan);
        map.set(key, {
          parts: parsed.parts,
          height: parsed.height,
          bbox: parsed.bbox,
          rotY: (cfg && cfg.rotY) || 0,
          yOff: (cfg && cfg.yOff) || 0,
        });
        this._onTemplateLoaded(kind, key);
        return true;
      } catch (err) {
        console.warn('[ModelManager] GLB load failed:', kind, key, err);
        return false;
      }
    })();

    this._inflight.set(inflightId, promise);
    return promise;
  }

  async loadManifest(activeFactions = ['gdi', 'nod']) {
    const p = (async () => {
      const man = await this._ensureManifest();
      if (!man) return;
      const activeSet = new Set(activeFactions && activeFactions.length ? activeFactions : ['gdi', 'nod']);
      const wave1 = [];
      const wave2 = [];

      const entryFaction = (k) => (k.startsWith('gdi') ? 'gdi' : k.startsWith('nod') ? 'nod' : 'other');

      for (const [k, cfg] of Object.entries(man.buildings || {})) {
        if (!activeSet.has(entryFaction(k))) continue;
        if (WAVE1_BLDG_RE.test(k)) wave1.push(['bldg', k, cfg]);
        else wave2.push(['bldg', k, cfg]);
      }
      for (const [k, cfg] of Object.entries(man.units || {})) {
        if (!activeSet.has(entryFaction(k))) continue;
        if (WAVE1_UNIT_RE.test(k)) wave1.push(['unit', k, cfg]);
        else wave2.push(['unit', k, cfg]);
      }

      // Stream Wave 1 first (6 concurrent requests so hero buildings & tanks appear immediately!)
      const runPool = async (items, concurrency = 6) => {
        let idx = 0;
        const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
          while (idx < items.length) {
            const item = items[idx++];
            await this._loadEntry(item[0], item[1], item[2]);
          }
        });
        await Promise.all(workers);
      };

      await runPool(wave1, 6);
      await runPool(wave2, 4);
    })();
    this._lastLoadPromise = p;
    return p;
  }

  // Seamlessly hot-swap live procedural placeholders when their GLB arrives + refresh portraits!
  _onTemplateLoaded(kind, modelKey) {
    if (kind === 'bldg') {
      for (const node of this.buildingNodes.values()) {
        if (node.modelKey === modelKey && node.usingPlaceholder) {
          this._rebuildBuildingVisual(node);
        }
      }
      // Queue portrait upgrades for any matching building keys
      const [fac, bSub] = modelKey.split(':');
      this._enqueuePortrait(modelKey, fac);
      for (const [bId, bSpec] of Object.entries(BUILDINGS)) {
        if ((bSpec.gdi && bSpec.gdi.modelKey === modelKey) || (bSpec.nod && bSpec.nod.modelKey === modelKey)) {
          this._enqueuePortrait(`${fac}:${bId}`, fac);
        }
      }
    } else {
      for (const node of this.unitNodes.values()) {
        if (node.modelKey === modelKey && node.usingPlaceholder) {
          this._rebuildUnitVisual(node);
        }
      }
      for (const node of this.huskNodes.values()) {
        if (node.modelKey === modelKey && node.usingPlaceholder) {
          this._rebuildHuskVisual(node);
        }
      }
      // Queue portrait upgrades for all units using this modelKey
      for (const [uId, uSpec] of Object.entries(UNITS)) {
        if (uSpec.modelKey === modelKey) {
          this._enqueuePortrait(uId, uSpec.faction);
        }
      }
    }
  }

  _instantiateGLBTemplate(tmpl, overrideMat = null, enableShadow = true) {
    const g = new THREE.Group();
    const useShadow = !!enableShadow;
    for (const p of tmpl.parts) {
      const m = new THREE.Mesh(p.geo, overrideMat || p.mat);
      m.rotation.y = tmpl.rotY;
      m.position.y = tmpl.yOff;
      m.castShadow = useShadow;
      m.receiveShadow = useShadow;
      m.userData.sharedGeo = true;
      m.userData.origMat = p.mat;
      g.add(m);
    }
    return g;
  }

  // --------------------------------------------------------------------------
  // Visibility Helper (Fog of War + Enemy Stealth Detection)
  // --------------------------------------------------------------------------
  _isVisible(entity, state, externalFn) {
    if (!entity || entity.dead) return false;
    if (externalFn) {
      try {
        return !!externalFn(entity);
      } catch (_) {}
    }
    if (this._visibilityFn) {
      try {
        return !!this._visibilityFn(entity);
      } catch (_) {}
    }
    const playerTeam = state.playerTeam ?? 0;
    if (entity.team === playerTeam) return true;
    if (entity.kind === 'unit' && entity.cloaked && (entity.revealTimer || 0) <= 0) {
      return false;
    }
    if (!state.fogEnabled || !state.fog) return true;
    const gx = clamp(Math.floor(((entity.x + MAP_HALF) / MAP_SIZE) * GRID_RES), 0, GRID_RES - 1);
    const gz = clamp(Math.floor(((entity.z + MAP_HALF) / MAP_SIZE) * GRID_RES), 0, GRID_RES - 1);
    const fogVal = state.fog[gz * GRID_RES + gx];
    if (entity.kind === 'building' || entity.kind === 'husk') return fogVal >= 1;
    return fogVal >= 2;
  }

  // --------------------------------------------------------------------------
  // Tactical Overlays (HP Bars, Selection Rings, Vet Chevrons, Ammo & APC Pips)
  // --------------------------------------------------------------------------
  _createTacticalOverlay(isBuilding, radius, faction, spec = null) {
    const isGdi = faction !== 'nod';
    const selScale = isBuilding ? radius * 2.25 : Math.max(2.0, radius * 2.35);
    const overlay = {
      selMesh: null,
      selScale,
      hpGroup: new THREE.Group(),
      hpFill: null,
      hpFillMat: new THREE.MeshBasicMaterial({ color: 0x38e868, depthTest: false }),
      vetSprite: null,
      ammoPips: [],
      passPips: [],
      rageRing: null,
    };

    // Ground selection highlight: corner bracket frame for buildings (units use shared _selGdiInst/_selNodInst!)
    if (isBuilding) {
      const selMat = isGdi ? this._sharedMat.frameGdi : this._sharedMat.frameNod;
      const selMesh = new THREE.Mesh(this._sharedGeo.selRing, selMat);
      selMesh.rotation.x = -Math.PI / 2;
      selMesh.position.y = 0.08;
      selMesh.scale.set(selScale, selScale, 1);
      selMesh.castShadow = false;
      selMesh.receiveShadow = false;
      selMesh.visible = false;
      selMesh.renderOrder = 2;
      overlay.selMesh = selMesh;
    }

    // World-space billboarded HP bar
    const barW = isBuilding ? clamp(radius * 1.15, 2.6, 5.2) : clamp(radius * 1.4, 1.5, 3.6);
    const bg = new THREE.Mesh(this._sharedGeo.hpBg, this._sharedMat.hpBg);
    bg.scale.set(barW + 0.12, 1.3, 1);
    bg.castShadow = false;
    bg.receiveShadow = false;
    bg.renderOrder = 10;
    overlay.hpGroup.add(bg);

    const fill = new THREE.Mesh(this._sharedGeo.hpFill, overlay.hpFillMat);
    fill.position.z = 0.01;
    fill.scale.set(barW, 1, 1);
    fill.castShadow = false;
    fill.receiveShadow = false;
    fill.renderOrder = 11;
    overlay.hpGroup.add(fill);
    overlay.hpFill = fill;
    overlay.barW = barW;
    overlay.hpGroup.visible = false;

    // Veterancy star sprite (hidden until vet >= 1)
    const vetMat = new THREE.SpriteMaterial({ transparent: true, depthTest: false });
    const vetSpr = new THREE.Sprite(vetMat);
    vetSpr.scale.set(1.25, 0.52, 1);
    vetSpr.position.set(barW * 0.5 + 0.72, 0.02, 0.02);
    vetSpr.castShadow = false;
    vetSpr.visible = false;
    vetSpr.renderOrder = 12;
    overlay.hpGroup.add(vetSpr);
    overlay.vetSprite = vetSpr;
    overlay.lastVet = 0;

    // Aircraft ammo pips (Orca / Firehawk / Vertigo)
    if (!isBuilding && spec && spec.maxAmmo > 0) {
      const count = spec.maxAmmo;
      const step = 0.28;
      const startX = -((count - 1) * step) / 2;
      for (let i = 0; i < count; i++) {
        const pm = new THREE.MeshBasicMaterial({ color: 0x4cc3ff, depthTest: false });
        const pip = new THREE.Mesh(this._sharedGeo.pip, pm);
        pip.position.set(startX + i * step, -0.22, 0.02);
        pip.castShadow = false;
        pip.receiveShadow = false;
        pip.renderOrder = 12;
        overlay.hpGroup.add(pip);
        overlay.ammoPips.push({ mesh: pip, mat: pm });
      }
    }

    // APC passenger indicator pips
    if (!isBuilding && spec && spec.transportCap > 0) {
      for (let i = 0; i < spec.transportCap; i++) {
        const pm = new THREE.MeshBasicMaterial({ color: 0x38ff78, depthTest: false });
        const pip = new THREE.Mesh(this._sharedGeo.pip, pm);
        pip.scale.set(1.3, 1.3, 1);
        pip.position.set(0, -0.24, 0.02);
        pip.castShadow = false;
        pip.receiveShadow = false;
        pip.renderOrder = 12;
        overlay.hpGroup.add(pip);
        overlay.passPips.push({ mesh: pip, mat: pm });
      }
    }

    return overlay;
  }

  _updateOverlay(overlay, hpFrac, selected, heightOffset, camQuat, entity, faction) {
    const showHp = selected || hpFrac < 0.995 || (entity.vet || 0) > 0 || (entity.passengers && entity.passengers.length > 0);
    if (overlay.selMesh) overlay.selMesh.visible = selected;
    overlay.hpGroup.visible = showHp;
    if (!showHp) return;

    overlay.hpGroup.position.y = heightOffset;
    overlay.hpGroup.quaternion.copy(camQuat);

    const frac = clamp(hpFrac, 0.01, 1);
    overlay.hpFill.scale.x = overlay.barW * frac;
    overlay.hpFill.position.x = -overlay.barW * 0.5 * (1 - frac);
    if (frac > 0.55) overlay.hpFillMat.color.setHex(0x36e86c);
    else if (frac > 0.28) overlay.hpFillMat.color.setHex(0xf6be32);
    else overlay.hpFillMat.color.setHex(0xff3840);

    // Veterancy badge
    const vet = clamp(entity.vet || 0, 0, 3);
    if (vet !== overlay.lastVet) {
      overlay.lastVet = vet;
      if (vet > 0) {
        const texArr = faction === 'nod' ? this._sharedTex.vetNod : this._sharedTex.vetGdi;
        overlay.vetSprite.material.map = texArr[vet];
        overlay.vetSprite.material.needsUpdate = true;
        overlay.vetSprite.visible = true;
      } else {
        overlay.vetSprite.visible = false;
      }
    }

    // Ammo pips
    if (overlay.ammoPips.length > 0) {
      const ammo = entity.ammo ?? 0;
      for (let i = 0; i < overlay.ammoPips.length; i++) {
        overlay.ammoPips[i].mat.color.setHex(i < ammo ? 0x4ce2ff : 0x2a3342);
      }
    }

    // APC passenger pips
    if (overlay.passPips.length > 0) {
      const nPass = entity.passengers ? entity.passengers.length : 0;
      for (let i = 0; i < overlay.passPips.length; i++) {
        overlay.passPips[i].mat.color.setHex(i < nPass ? 0x38ff7c : 0x26323a);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Building Node Creation & Live Sync
  // --------------------------------------------------------------------------
  _createBuildingNode(b) {
    const root = new THREE.Group();
    const bodyHolder = new THREE.Group();
    root.add(bodyHolder);

    // Grounded contact shadow scale (rendered via shared _shadowInstMesh — 1 draw call for all entities!)
    const shadowScale = b.radius * 2.4;

    // Construction scaffolding cage + holographic laser scan ring (visible while constructProg < 1)
    const scafMat = b.faction === 'nod' ? this._sharedMat.scaffoldNod : this._sharedMat.scaffoldGdi;
    const scaffold = new THREE.Mesh(
      new THREE.BoxGeometry(b.radius * 1.75, Math.max(2.6, b.radius * 1.15), b.radius * 1.75, 2, 2, 2),
      scafMat
    );
    scaffold.position.y = Math.max(1.3, b.radius * 0.58);
    scaffold.castShadow = false;
    scaffold.receiveShadow = false;
    scaffold.visible = b.constructProg < 1;
    root.add(scaffold);

    const scanRingMat = new THREE.MeshBasicMaterial({
      color: b.faction === 'nod' ? 0xff4658 : 0x52dcff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const scanRing = new THREE.Mesh(new THREE.RingGeometry(b.radius * 0.92, b.radius * 1.12, 24), scanRingMat);
    scanRing.rotation.x = -Math.PI / 2;
    scanRing.position.y = 0.4;
    scanRing.visible = b.constructProg < 1;
    root.add(scanRing);

    // Keep daylight bases clean & photorealistic (no artificial cartoon spotlight cones!)
    const spotlight = null;

    // Superweapon orbital core charge column (grows & pulses brighter as charge approaches 100%)
    let superBeam = null;
    if (b.type === 'superweapon') {
      const sbGeo = new THREE.CylinderGeometry(0.45, 1.35, 16, 12, 1, true);
      sbGeo.translate(0, 8, 0);
      const sbMat = new THREE.MeshBasicMaterial({
        color: b.faction === 'nod' ? 0x52ff6e : 0x48dcff,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sbMesh = new THREE.Mesh(sbGeo, sbMat);
      sbMesh.position.y = 2.6;
      sbMesh.visible = false;
      root.add(sbMesh);
      superBeam = { mesh: sbMesh, mat: sbMat };
    }

    // Obelisk / Sonic Emitter apex charging glow orb
    let chargeOrb = null;
    if (b.type === 'def_heavy') {
      const orbMat = new THREE.MeshBasicMaterial({
        color: b.faction === 'nod' ? 0xff2c3c : 0x4ce2ff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      chargeOrb = new THREE.Mesh(this._sharedGeo.obeliskOrb, orbMat);
      chargeOrb.position.set(0, b.faction === 'nod' ? 5.65 : 4.2, 0);
      chargeOrb.castShadow = false;
      chargeOrb.receiveShadow = false;
      chargeOrb.visible = false;
      root.add(chargeOrb);
    }

    // Tactical selection frame & HP bar
    const overlay = this._createTacticalOverlay(true, b.radius, b.faction);
    if (overlay.selMesh) root.add(overlay.selMesh);
    root.add(overlay.hpGroup);

    // Offline / low-power bolt indicator sprite
    const powerOffSpr = new THREE.Sprite(this._sharedMat.lowPower);
    powerOffSpr.scale.set(1.5, 1.5, 1);
    powerOffSpr.castShadow = false;
    powerOffSpr.visible = false;
    powerOffSpr.renderOrder = 14;
    root.add(powerOffSpr);

    const node = {
      id: b.id,
      type: b.type,
      faction: b.faction,
      radius: b.radius,
      modelKey: (b.spec && b.spec.modelKey) || `${b.faction}:${b.type}`,
      root,
      bodyHolder,
      shadowScale,
      scaffold,
      scanRing,
      spotlight,
      superBeam,
      chargeOrb,
      powerOffSpr,
      overlay,
      animParts: null,
      turretTrackWhole: false,
      usingPlaceholder: false,
      visualHeight: b.radius * 1.3,
      fireRecoil: 0,
      smokeTimer: 0,
      weldTimer: 0,
      isDimmed: false,
    };

    this._rebuildBuildingVisual(node);
    root.position.set(b.x, b.y, b.z);
    root.rotation.y = b.yaw;
    this.rootGroup.add(root);
    this.buildingNodes.set(b.id, node);
    return node;
  }

  _rebuildBuildingVisual(node) {
    while (node.bodyHolder.children.length > 0) {
      const child = node.bodyHolder.children[0];
      node.bodyHolder.remove(child);
      this._disposeNonShared(child);
    }

    const tmpl = this.buildingTemplates.get(node.modelKey);
    const isV2ProceduralKey = /:(crane|silo|airfield|armory|techcenter|aa)$/.test(node.modelKey);

    if (tmpl && !isV2ProceduralKey) {
      const g = this._instantiateGLBTemplate(tmpl);
      node.bodyHolder.add(g);
      node.animParts = null;
      node.usingPlaceholder = false;
      node.visualHeight = Math.max(2.6, tmpl.height);
      node.muzzleHeight = node.type === 'def_heavy' ? tmpl.height * 0.92 : tmpl.height * 0.68;
      node.muzzleForward = node.radius * 0.85;
      // GLB defense turrets rotate whole turret mesh cleanly while base shadow stays put
      node.turretTrackWhole = node.type === 'def_antiinf' || node.type === 'def_antiveh';
      if (node.chargeOrb) {
        node.chargeOrb.position.y = tmpl.height * 0.92;
      }
    } else {
      const g = buildProceduralStructure(node.modelKey, node.faction, node.radius, this.palettes, this._sharedGeo);
      node.bodyHolder.add(g);
      node.animParts = g.userData.animParts || null;
      node.usingPlaceholder = !isV2ProceduralKey;
      node.turretTrackWhole = false;
      node.visualHeight =
        node.type === 'silo'
          ? 4.35
          : node.type === 'crane'
          ? 6.0
          : node.type === 'techcenter'
          ? 6.4
          : node.type === 'armory'
          ? 5.2
          : Math.max(3.2, node.radius * 1.15);
      node.muzzleHeight = node.type === 'def_aa' ? 2.85 : node.visualHeight * 0.65;
      node.muzzleForward = node.type === 'def_aa' ? 2.1 : node.radius * 0.8;
    }
  }

  _createVTOLThrusters(unitType, faction, tiltGroup) {
    const isGdi = faction !== 'nod';
    const outerHex =
      unitType === 'gdi_firehawk'
        ? 0x58e2ff
        : unitType === 'nod_vertigo'
        ? 0xff2848
        : isGdi
        ? 0x3ec8ff
        : 0xff3a42;
    const innerHex = isGdi ? 0xe6fbff : 0xffc880;

    // Nozzle placements per aircraft class (beneath VTOL ducts / ventral nacelles)
    let nozzles;
    if (unitType === 'gdi_orca') {
      nozzles = [
        { x: -1.12, y: 0.36, z: -0.15, rx: 0.14, scale: 1.05, phase: 0.0 },
        { x: 1.12, y: 0.36, z: -0.15, rx: 0.14, scale: 1.05, phase: 1.4 },
      ];
    } else if (unitType === 'gdi_firehawk') {
      nozzles = [
        { x: -0.78, y: 0.42, z: -1.15, rx: 0.42, scale: 1.18, phase: 0.2 },
        { x: 0.78, y: 0.42, z: -1.15, rx: 0.42, scale: 1.18, phase: 1.8 },
        { x: -0.62, y: 0.32, z: 0.32, rx: 0.05, scale: 0.72, phase: 0.9 },
        { x: 0.62, y: 0.32, z: 0.32, rx: 0.05, scale: 0.72, phase: 2.3 },
      ];
    } else if (unitType === 'nod_venom') {
      nozzles = [
        { x: -1.04, y: 0.34, z: -0.12, rx: 0.12, scale: 0.98, phase: 0.4 },
        { x: 1.04, y: 0.34, z: -0.12, rx: 0.12, scale: 0.98, phase: 1.9 },
      ];
    } else if (unitType === 'nod_vertigo') {
      nozzles = [
        { x: -0.92, y: 0.38, z: -0.55, rx: 0.28, scale: 1.08, phase: 0.6 },
        { x: 0.92, y: 0.38, z: -0.55, rx: 0.28, scale: 1.08, phase: 2.1 },
      ];
    } else {
      nozzles = [
        { x: -0.85, y: 0.35, z: -0.2, rx: 0.14, scale: 0.95, phase: 0.0 },
        { x: 0.85, y: 0.35, z: -0.2, rx: 0.14, scale: 0.95, phase: 1.5 },
      ];
    }

    const outerMat = new THREE.MeshBasicMaterial({
      color: outerHex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: innerHex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const holder = new THREE.Group();
    tiltGroup.add(holder);
    const cones = [];
    for (const nz of nozzles) {
      const g = new THREE.Group();
      g.position.set(nz.x, nz.y, nz.z);
      g.rotation.x = nz.rx;
      holder.add(g);

      const outer = new THREE.Mesh(this._sharedGeo.vtolCone, outerMat);
      outer.userData.sharedGeo = true;
      outer.castShadow = false;
      outer.receiveShadow = false;
      outer.renderOrder = 8;
      g.add(outer);

      const inner = new THREE.Mesh(this._sharedGeo.vtolCore, innerMat);
      inner.userData.sharedGeo = true;
      inner.castShadow = false;
      inner.receiveShadow = false;
      inner.renderOrder = 9;
      g.add(inner);

      cones.push({ group: g, outer, inner, baseScale: nz.scale, phase: nz.phase });
    }
    return { holder, cones, outerMat, innerMat };
  }

  // --------------------------------------------------------------------------
  // Unit Node Creation & Live Sync (Multi-Soldier Squads, Vehicles, Aircraft)
  // --------------------------------------------------------------------------
  _createUnitNode(u) {
    const root = new THREE.Group();
    const spec = u.spec || UNITS[u.type] || {};
    const logicalSquadSize = u.members ? u.members.length : (spec.squadSize || 1);
    const isSquad = logicalSquadSize > 1;
    // Cap visually rendered soldier sub-meshes per squad to 4 on iPad/mobile (2.25x fewer infantry draw calls!)
    const squadSize = isSquad && this.isMobile ? Math.min(logicalSquadSize, 4) : logicalSquadSize;
    const isInfantry =
      isSquad ||
      spec.armor === 'inf' ||
      spec.armor === 'heavy_inf' ||
      spec.tab === 'infantry' ||
      u.type === 'gdi_commando' ||
      u.type === 'nod_commando' ||
      u.type === 'gdi_eng' ||
      u.type === 'nod_eng' ||
      u.type === 'gdi_sniper';

    // Grounded contact shadow scale (rendered via shared _shadowInstMesh — 1 draw call!)
    const shadowScale = isSquad ? Math.max(2.2, u.radius * 2.5) : Math.max(1.8, u.radius * 2.25);

    const tiltGroup = new THREE.Group();
    root.add(tiltGroup);

    const initYaw = u.yaw ?? 0;
    const cosInit = Math.cos(initYaw);
    const sinInit = Math.sin(initYaw);
    const memberHolders = [];
    const memberState = [];
    for (let i = 0; i < squadSize; i++) {
      const mh = new THREE.Group();
      mh.rotation.order = 'YXZ';
      tiltGroup.add(mh);
      memberHolders.push(mh);
      const srcIdx =
        squadSize < logicalSquadSize
          ? Math.min(logicalSquadSize - 1, Math.floor((i * logicalSquadSize) / squadSize))
          : i;
      const m = u.members && u.members[srcIdx];
      const baseOx = isSquad && m ? (m.ox || 0) : 0;
      const baseOz = isSquad && m ? (m.oz || 0) : 0;
      memberState.push({
        curX: baseOx * cosInit + baseOz * sinInit,
        curY: 0,
        curZ: -baseOx * sinInit + baseOz * cosInit,
        curYaw: initYaw,
        yInit: false,
        shootStance: 0,
        phaseOffset: i * 1.47 + (i % 2) * 0.35,
        lagSpeed: 8.5 + (i % 3) * 1.6,
        driftSeed: i * 2.13 + Math.random() * 6.28,
      });
    }

    // Glowing VTOL thruster flame/glow cones + spinning motion-blurred rotor disc on gunships!
    let vtolThrusters = null;
    let rotorGroup = null;
    if (spec.air) {
      vtolThrusters = this._createVTOLThrusters(u.type, u.faction, tiltGroup);
      if (u.type === 'gdi_orca' || u.type === 'nod_venom') {
        rotorGroup = new THREE.Group();
        rotorGroup.position.set(0, 1.05, 0.12);
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.45, 8), this.palettes.gdi.darkMetal);
        mast.position.y = -0.18;
        rotorGroup.add(mast);
        // Motion-blurred spinning rotor disc
        const disc = new THREE.Mesh(this._sharedGeo.rotorDisc, this._sharedMat.rotorDisc);
        disc.scale.set(0.86, 1, 0.86);
        disc.castShadow = false;
        disc.renderOrder = 8;
        rotorGroup.add(disc);
        // Sleek dark carbon rotor blades (cast razor-crisp helicopter rotor shadow onto desert sand!)
        const bladeMat = this._sharedMat.charred;
        const b1 = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.03, 0.13), bladeMat);
        const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.03, 4.4), bladeMat);
        b1.castShadow = true;
        b2.castShadow = true;
        rotorGroup.add(b1, b2);
        tiltGroup.add(rotorGroup);
      }
    }

    // Harvester glowing Tiberium cargo hopper
    let cargoMesh = null;
    if (spec.harvester) {
      const cGeo = new THREE.BoxGeometry(1.55, 0.95, 1.95);
      cargoMesh = new THREE.Mesh(cGeo, this._sharedMat.cargoGreen);
      cargoMesh.position.set(0, 1.55, -0.85);
      cargoMesh.scale.set(1, 0.05, 1);
      cargoMesh.castShadow = false;
      cargoMesh.receiveShadow = false;
      cargoMesh.visible = false;
      tiltGroup.add(cargoMesh);
    }

    // Avatar Commandeer visual add-on pods
    let avatarAddons = null;
    if (u.type === 'nod_avatar' || spec.canCommandeer) {
      const pal = this.palettes.nod;
      avatarAddons = {};
      // Flame nozzle pod on left arm
      const flamePod = new THREE.Group();
      flamePod.position.set(-1.35, 2.75, 0.45);
      const fpBody = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 1.25, 8), pal.darkMetal);
      fpBody.rotation.x = Math.PI / 2;
      flamePod.add(fpBody);
      const fpGlow = new THREE.Mesh(
        new THREE.SphereGeometry(0.26, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0xff6e20 })
      );
      fpGlow.position.z = 0.68;
      flamePod.add(fpGlow);
      flamePod.visible = false;
      tiltGroup.add(flamePod);
      avatarAddons.flame = flamePod;

      // Stealth sensor dish on shoulder
      const detectPod = new THREE.Group();
      detectPod.position.set(0.95, 4.15, -0.2);
      const dDish = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.15, 0.28, 8), pal.glow);
      dDish.rotation.x = 0.8;
      detectPod.add(dDish);
      detectPod.visible = false;
      tiltGroup.add(detectPod);
      avatarAddons.detect = detectPod;

      // Stealth field fins
      const stealthPod = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.22, 0.55), pal.glow);
      stealthPod.position.set(0, 3.6, -0.85);
      stealthPod.visible = false;
      tiltGroup.add(stealthPod);
      avatarAddons.stealth = stealthPod;
    }

    // Scorpion Tank Dozer Blade upgrade mesh
    let dozerMesh = null;
    if (u.type === 'nod_scorpion') {
      const pal = this.palettes.nod;
      dozerMesh = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.72, 0.35), pal.trim);
      dozerMesh.position.set(0, 0.48, 1.95);
      dozerMesh.rotation.x = -0.28;
      dozerMesh.visible = false;
      tiltGroup.add(dozerMesh);
    }

    // Tactical HP bar, vet stars, ammo/passenger pips (selection ring is GPU-instanced via _selGdiInst/_selNodInst)
    const overlay = this._createTacticalOverlay(false, u.radius, u.faction, spec);
    if (overlay.selMesh) root.add(overlay.selMesh);
    root.add(overlay.hpGroup);

    const initHeight = spec.air ? 2.1 : isInfantry ? 1.85 : Math.max(2.0, u.radius * 1.45);
    const node = {
      id: u.id,
      type: u.type,
      faction: u.faction,
      spec,
      modelKey: spec.modelKey || u.type,
      isSquad,
      isInfantry,
      root,
      tiltGroup,
      shadowScale,
      memberHolders,
      memberState,
      vtolThrusters,
      rotorGroup,
      cargoMesh,
      avatarAddons,
      dozerMesh,
      overlay,
      usingPlaceholder: false,
      visualHeight: initHeight,
      muzzleHeight: spec.air ? 0.65 : isInfantry ? 1.05 : initHeight * 0.62,
      muzzleForward: isInfantry ? 0.65 : Math.max(1.2, (u.radius || 1.5) * 1.1),
      walkPhase: Math.random() * Math.PI * 2,
      moveBlend: 0,
      formHeading: initYaw,
      lastYaw: initYaw,
      bankRoll: 0,
      pitchTilt: 0,
      altitude: spec.air ? (u.landed ? 0.25 : 7.0) : 0,
      thrusterPower: spec.air ? (u.landed ? 0.08 : 1.0) : 0,
      fireRecoil: 0,
      recoilYaw: initYaw,
      isStealthVisual: false,
      smokeTimer: 0,
      _wasCulled: false,
    };

    this._rebuildUnitVisual(node);
    root.position.set(u.x, u.y, u.z);
    if (!isInfantry) tiltGroup.rotation.y = initYaw;
    else if (memberHolders[0]) memberHolders[0].rotation.y = initYaw;
    this.rootGroup.add(root);
    this.unitNodes.set(u.id, node);
    return node;
  }

  _rebuildUnitVisual(node) {
    const tmpl = this.unitTemplates.get(node.modelKey);
    node.usingPlaceholder = !tmpl;
    node.isStealthVisual = false;
    const disableShadow =
      node.isInfantry ||
      (node.spec && (node.spec.armor === 'inf' || node.spec.armor === 'heavy_inf'));

    for (let i = 0; i < node.memberHolders.length; i++) {
      const mh = node.memberHolders[i];
      while (mh.children.length > 0) {
        const ch = mh.children[0];
        mh.remove(ch);
        this._disposeNonShared(ch);
      }
      if (tmpl) {
        const g = this._instantiateGLBTemplate(tmpl, null, !disableShadow);
        mh.add(g);
        if (!node.isSquad) attachUnitVariantDetails(node.type, g, this.palettes);
        else if (node.type === 'nod_shadow') attachUnitVariantDetails(node.type, g, this.palettes);
        node.visualHeight = Math.max(1.65, tmpl.height);
        node.muzzleHeight = node.spec.air
          ? tmpl.height * 0.35
          : node.isInfantry
          ? tmpl.height * 0.64
          : tmpl.height * 0.66;
        const spanZ = tmpl.bbox ? Math.max(1.0, tmpl.bbox.max.z - tmpl.bbox.min.z) : 2.4;
        node.muzzleForward = node.isInfantry ? 0.65 : spanZ * 0.56;
      } else {
        const g = buildProceduralUnit(node.spec, this.palettes);
        mh.add(g);
      }
      if (disableShadow) {
        mh.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = false;
            o.receiveShadow = false;
          }
        });
      }
    }
  }

  _setUnitStealthAppearance(node, active) {
    if (node.isStealthVisual === active) return;
    node.isStealthVisual = active;
    const stealthMat = node.faction === 'nod' ? this._sharedMat.stealthNod : this._sharedMat.stealthGdi;
    for (const mh of node.memberHolders) {
      mh.traverse((o) => {
        if (!o.isMesh) return;
        if (active) {
          if (!o.userData.savedMat) o.userData.savedMat = o.material;
          o.material = stealthMat;
        } else if (o.userData.savedMat) {
          o.material = o.userData.savedMat;
        }
      });
    }
  }

  // --------------------------------------------------------------------------
  // Walker Husk Node Creation & Live Sync (Collapsed Charred Wreck + Wrench Beacon)
  // --------------------------------------------------------------------------
  _createHuskNode(h) {
    const spec = UNITS[h.unitType] || {};
    const root = new THREE.Group();
    const wreckHolder = new THREE.Group();
    // Collapsed, slumped angle on the battlefield
    wreckHolder.rotation.set(0.32, 0.25, -0.46);
    wreckHolder.position.y = -0.25;
    root.add(wreckHolder);

    // Grounded contact shadow scale (rendered via shared _shadowInstMesh)
    const shadowScale = h.radius * 2.5;

    // Capturable Wrench Beacon floating above husk
    const beaconSpr = new THREE.Sprite(this._sharedMat.wrench);
    beaconSpr.scale.set(2.1, 2.1, 1);
    beaconSpr.position.set(0, 4.2, 0);
    beaconSpr.castShadow = false;
    beaconSpr.renderOrder = 15;
    root.add(beaconSpr);

    // Pulsing ground capture ring
    const ring = new THREE.Mesh(this._sharedGeo.selRing, this._sharedMat.selGdi);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    ring.scale.set(h.radius * 2.5, h.radius * 2.5, 1);
    ring.castShadow = false;
    ring.receiveShadow = false;
    root.add(ring);

    const node = {
      id: h.id,
      unitType: h.unitType,
      faction: h.faction,
      modelKey: spec.modelKey || h.unitType,
      root,
      wreckHolder,
      shadowScale,
      beaconSpr,
      ring,
      usingPlaceholder: false,
      sparkTimer: 0,
    };

    this._rebuildHuskVisual(node);
    root.position.set(h.x, h.y, h.z);
    root.rotation.y = h.yaw || 0;
    this.rootGroup.add(root);
    this.huskNodes.set(h.id, node);
    return node;
  }

  _rebuildHuskVisual(node) {
    while (node.wreckHolder.children.length > 0) {
      const ch = node.wreckHolder.children[0];
      node.wreckHolder.remove(ch);
      this._disposeNonShared(ch);
    }
    const tmpl = this.unitTemplates.get(node.modelKey);
    if (tmpl) {
      const g = this._instantiateGLBTemplate(tmpl, this._sharedMat.charred);
      node.wreckHolder.add(g);
      node.usingPlaceholder = false;
    } else {
      const g = new THREE.Group();
      const torso = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.8, 2.6), this._sharedMat.charred);
      torso.position.y = 1.1;
      torso.castShadow = true;
      g.add(torso);
      const leg1 = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 2.1, 6), this._sharedMat.charred);
      leg1.position.set(-1.1, 0.7, 0.5);
      leg1.rotation.z = 0.6;
      g.add(leg1);
      const leg2 = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 2.1, 6), this._sharedMat.charred);
      leg2.position.set(1.1, 0.6, -0.5);
      leg2.rotation.z = -0.8;
      g.add(leg2);
      node.wreckHolder.add(g);
      node.usingPlaceholder = true;
    }
  }

  // Zero-allocation column-major 4x4 matrix writer for pre-rotated flat XZ instanced quads
  _writeFlatInstanceMatrix(instMesh, idx, x, y, z, scale) {
    const arr = instMesh.instanceMatrix.array;
    const o = idx * 16;
    arr[o] = scale; arr[o + 1] = 0; arr[o + 2] = 0;     arr[o + 3] = 0;
    arr[o + 4] = 0; arr[o + 5] = 1; arr[o + 6] = 0;     arr[o + 7] = 0;
    arr[o + 8] = 0; arr[o + 9] = 0; arr[o + 10] = scale; arr[o + 11] = 0;
    arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z;  arr[o + 15] = 1;
  }

  // --------------------------------------------------------------------------
  // Living Entity Sync (`update(dt, state, interpAlpha)`)
  // --------------------------------------------------------------------------
  update(dt, state, interpAlpha = 1, isEntityVisible = null) {
    if (!state) return;
    const safeDt = Math.min(dt || 0.016, 0.1);
    this._elapsed += safeDt;
    this._frameCounter++;
    const t = this._elapsed;
    const alpha = clamp(interpAlpha, 0, 1);

    // Bake up to 2 queued 3D studio portraits per frame (tiny 96x96/128x128 non-shadowed RT takes <0.5ms)
    if (this._portraitQueue.length > 0) {
      this._processPortraitQueue(2);
    }

    const selSet = this._selSet;
    selSet.clear();
    if (state.selection) {
      for (let i = 0; i < state.selection.length; i++) selSet.add(state.selection[i]);
    }
    const camQuat = this.camera ? this.camera.quaternion : _defaultQuat;
    const map = state.map;

    // Build reusable camera frustum once per frame to skip off-screen animation/overlay work
    let useFrustum = false;
    if (
      this.camera &&
      this.camera.projectionMatrix &&
      this.camera.matrixWorldInverse &&
      this.camera.projectionMatrix.elements &&
      this.camera.projectionMatrix.elements[0] !== 0
    ) {
      if (typeof this.camera.updateMatrixWorld === 'function') {
        this.camera.updateMatrixWorld();
      }
      _projScreenMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_projScreenMatrix);
      useFrustum = true;
    }

    // Index live units once per frame for O(1) Airfield pad reloading checks
    this._unitById.clear();
    const unitsList = state.units || [];
    for (let i = 0; i < unitsList.length; i++) {
      const u = unitsList[i];
      if (u && !u.dead) this._unitById.set(u.id, u);
    }

    // Gentle stealth shimmer opacity modulation
    this._sharedMat.stealthGdi.opacity = 0.34 + 0.08 * Math.sin(t * 7.2);
    this._sharedMat.stealthNod.opacity = 0.30 + 0.08 * Math.sin(t * 7.2 + 1.1);

    // Per-frame instanced batch counters (contact shadows + unit selection rings)
    let shadowCount = 0;
    let selGdiCount = 0;
    let selNodCount = 0;

    // ================= 1. SYNC BUILDINGS =================
    const activeBldgIds = this._activeBldgIds;
    activeBldgIds.clear();
    for (const b of state.buildings || []) {
      if (b.dead) continue;
      activeBldgIds.add(b.id);
      let node = this.buildingNodes.get(b.id);
      if (!node) node = this._createBuildingNode(b);

      const vis = this._isVisible(b, state, isEntityVisible);
      node.root.visible = vis;
      if (!vis) continue;

      node.root.position.set(b.x, b.y, b.z);
      node.root.rotation.y = b.yaw || 0;
      node.fireRecoil = Math.max(0, node.fireRecoil - safeDt * 5.4);

      if (useFrustum) {
        _cullSphere.center.set(b.x, (b.y || 0) + node.visualHeight * 0.5, b.z);
        _cullSphere.radius = Math.max(b.radius || 3.5, node.visualHeight) + 6.0;
        if (!_frustum.intersectsSphere(_cullSphere)) continue;
      }

      if (shadowCount < this._shadowCap) {
        this._writeFlatInstanceMatrix(this._shadowInstMesh, shadowCount++, b.x, (b.y || 0) + 0.04, b.z, node.shadowScale);
      }

      // Construction unfold animation (0 -> 1) + glowing holographic laser scan ring
      const prog = clamp(b.constructProg ?? 1, 0, 1);
      if (prog < 1) {
        const sy = lerp(0.14, 1.0, prog);
        node.bodyHolder.scale.set(lerp(0.85, 1, prog), sy, lerp(0.85, 1, prog));
        node.bodyHolder.position.y = (prog - 1) * 0.4;
        node.scaffold.visible = true;
        node.scaffold.scale.y = lerp(0.3, 1.05, prog);
        node.scaffold.rotation.y = Math.sin(t * 1.2) * 0.04;
        if (node.scanRing) {
          node.scanRing.visible = true;
          const scanWave = 0.5 + 0.5 * Math.sin(t * 5.2 + b.id);
          node.scanRing.position.y = 0.35 + scanWave * Math.max(2.2, node.visualHeight * 0.95);
          node.scanRing.rotation.z = t * 2.4;
          node.scanRing.material.opacity = 0.55 + 0.35 * Math.sin(t * 12 + b.id);
        }
        node.weldTimer -= safeDt;
        if (node.weldTimer <= 0 && this.bus) {
          node.weldTimer = 0.18 + Math.random() * 0.22;
          const a = Math.random() * Math.PI * 2;
          const r = b.radius * 0.65;
          this.bus.emit('vfx:spark', {
            x: b.x + Math.cos(a) * r,
            y: b.y + 0.6 + prog * node.visualHeight * 0.75,
            z: b.z + Math.sin(a) * r,
            color: b.faction === 'nod' ? 0xff4252 : 0x58d8ff,
            rising: true,
          });
        }
      } else {
        node.bodyHolder.scale.set(1, 1, 1);
        node.bodyHolder.position.y = 0;
        node.scaffold.visible = false;
        if (node.scanRing) node.scanRing.visible = false;
      }

      // Power status dimming & offline indicator
      const team = state.teams && state.teams[b.team];
      const lowPower = !!(b.poweredDown || (team && team.lowPower));
      if (node.powerOffSpr) {
        const showOff = prog >= 1 && (b.poweredDown || (team && team.lowPower && (b.spec && (b.spec.power < 0 || b.spec.needsPower))));
        node.powerOffSpr.visible = !!showOff;
        if (showOff) {
          const pScale = 1.45 + Math.sin(t * 6.5 + b.id) * 0.2;
          node.powerOffSpr.position.y = node.visualHeight + 0.35;
          node.powerOffSpr.scale.set(pScale, pScale, 1);
        }
      }

      // Volumetric sweeping tactical perimeter spotlight (active when built & powered)
      if (node.spotlight) {
        const spotActive = prog >= 1 && !lowPower;
        node.spotlight.pivot.visible = spotActive;
        if (spotActive) {
          if (b.type !== 'cyard' && Number.isFinite(b.turretYaw)) {
            node.spotlight.pivot.rotation.y = angDiff(b.turretYaw, b.yaw || 0);
          } else {
            node.spotlight.pivot.rotation.y = Math.sin(t * node.spotlight.speed + b.id * 1.7) * 1.35 + (t * 0.22);
          }
          node.spotlight.mat.opacity = 0.045 + 0.015 * Math.sin(t * 3.1 + b.id);
        }
      }

      // Superweapon orbital charging energy column
      if (node.superBeam && team?.superweapon) {
        const sw = team.superweapon;
        const chargeFrac = clamp((sw.charge || 0) / Math.max(1, sw.maxCharge || 180), 0, 1);
        const showBeam = prog >= 1 && !lowPower && (chargeFrac > 0.15 || sw.ready);
        node.superBeam.mesh.visible = showBeam;
        if (showBeam) {
          const pulse = 0.78 + 0.28 * Math.sin(t * (sw.ready ? 10.5 : 3.0 + chargeFrac * 5.0));
          const radScale = sw.ready ? 1.25 * pulse : 0.45 + chargeFrac * 0.75;
          node.superBeam.mesh.scale.set(radScale, sw.ready ? 1.55 : 0.35 + chargeFrac * 1.1, radScale);
          node.superBeam.mesh.rotation.y = t * (sw.ready ? 3.2 : 1.1);
          node.superBeam.mat.opacity = sw.ready ? 0.42 * pulse : (0.06 + chargeFrac * 0.24) * pulse;
        }
      }

      // Animated procedural sub-parts (radars, cranes, AA turrets, beacons, airfield pad rings)
      if (node.animParts) {
        const powerMult = lowPower ? 0.15 : 1.0;
        for (const r of node.animParts.radars) {
          r.obj.rotation.y += safeDt * r.speed * powerMult;
        }
        for (const rot of node.animParts.rotators) {
          rot.obj.rotation[rot.axis || 'y'] += safeDt * rot.speed * powerMult;
        }
        if (node.animParts.turret) {
          const targetLocalYaw = angDiff(b.turretYaw ?? b.yaw ?? 0, b.yaw || 0);
          node.animParts.turret.rotation.y = damp(node.animParts.turret.rotation.y, targetLocalYaw, 14, safeDt);
          const ty = node.animParts.turret.rotation.y;
          const kick = node.fireRecoil * 0.24;
          node.animParts.turret.position.x = -Math.sin(ty) * kick;
          node.animParts.turret.position.z = -Math.cos(ty) * kick;
          if (node.animParts.recoilBarrels && node.animParts.recoilBarrels.length > 0) {
            for (const rb of node.animParts.recoilBarrels) {
              rb.obj.position.z = rb.baseZ - node.fireRecoil * 0.38;
            }
          }
        }
        for (const bc of node.animParts.beacons) {
          const pulse = lowPower ? 0.2 : 0.78 + 0.32 * Math.sin(t * 5.5 + b.id);
          bc.scale.setScalar(clamp(pulse, 0.5, 1.15));
        }

        // Airfield / Air Tower Pad Holographic Alignment Rings & Rising Rearm Sparks!
        if (node.animParts.padRings && node.animParts.padRings.length > 0) {
          const pads = b.pads || [];
          const byaw = b.yaw || 0;
          const cosY = Math.cos(byaw);
          const sinY = Math.sin(byaw);
          for (let pi = 0; pi < node.animParts.padRings.length; pi++) {
            const pr = node.animParts.padRings[pi];
            const pad = pads[pi];
            const airUnit = pad && pad.unitId != null ? this._unitById.get(pad.unitId) : null;
            const isReloading =
              prog >= 1 &&
              !lowPower &&
              airUnit &&
              airUnit.team === b.team &&
              airUnit.landed &&
              (airUnit.maxAmmo || 0) > 0 &&
              (airUnit.ammo ?? 0) < airUnit.maxAmmo;
            const isRepairingOnPad =
              prog >= 1 &&
              !lowPower &&
              airUnit &&
              airUnit.team === b.team &&
              airUnit.landed &&
              airUnit.hp < airUnit.maxHp * 0.99;

            if (isReloading || isRepairingOnPad) {
              pr.group.visible = true;
              const phase = t * (isReloading ? 6.5 : 3.4) + pi * 1.3;
              const pulse = 0.5 + 0.5 * Math.sin(phase);
              const scanCycle = (t * (isReloading ? 1.35 : 0.75) + pi * 0.25) % 1;
              pr.outerRing.rotation.z += safeDt * (isReloading ? 2.2 : 1.0);
              pr.upperRing.rotation.z -= safeDt * (isReloading ? 2.8 : 1.2);
              const sc = isReloading ? 0.96 + pulse * 0.14 : 0.95 + pulse * 0.06;
              pr.outerRing.scale.setScalar(sc);
              pr.outerMat.opacity = isReloading ? 0.58 + pulse * 0.38 : 0.34 + pulse * 0.22;
              pr.discMat.opacity = isReloading ? 0.14 + pulse * 0.2 : 0.08 + pulse * 0.08;
              pr.upperRing.position.y = 0.12 + scanCycle * 1.45;
              pr.upperRing.scale.setScalar(lerp(0.95, 0.62, scanCycle));
              pr.upperMat.opacity = (1 - scanCycle) * (isReloading ? 0.78 : 0.38);

              // Emit occasional rising cyan/crimson rearm sparks around reloading aircraft
              if (isReloading && this.bus) {
                pr.sparkTimer -= safeDt;
                if (pr.sparkTimer <= 0) {
                  pr.sparkTimer = 0.28 + Math.random() * 0.26;
                  const ang = Math.random() * Math.PI * 2;
                  const rad = 0.7 + Math.random() * 0.65;
                  const wx = b.x + pr.lx * cosY + pr.lz * sinY + Math.cos(ang) * rad;
                  const wz = b.z - pr.lx * sinY + pr.lz * cosY + Math.sin(ang) * rad;
                  this.bus.emit('vfx:spark', {
                    x: wx,
                    y: b.y + 0.85,
                    z: wz,
                    color: b.faction === 'nod' ? 0xff3850 : 0x4ce8ff,
                    rising: true,
                  });
                }
              }
            } else {
              pr.group.visible = false;
            }
          }
        }
      } else if (node.turretTrackWhole) {
        // Rotate GLB defense turret cleanly toward turretYaw & recoil along actual barrel axis!
        const localYaw = angDiff(b.turretYaw ?? b.yaw ?? 0, b.yaw || 0);
        node.bodyHolder.rotation.y = damp(node.bodyHolder.rotation.y, localYaw, 12, safeDt);
        const ty = node.bodyHolder.rotation.y;
        const kick = node.fireRecoil * 0.28;
        node.bodyHolder.position.x = -Math.sin(ty) * kick;
        node.bodyHolder.position.z = -Math.cos(ty) * kick;
      }

      // Obelisk of Light / Sonic Emitter charge glow orb
      if (node.chargeOrb) {
        const charging = (b.chargeT || 0) > 0;
        node.chargeOrb.visible = charging || (!lowPower && b.constructProg >= 1);
        const chargeFrac = charging ? clamp(b.chargeT / 0.9, 0.1, 1.4) : 0.18 + 0.06 * Math.sin(t * 3.5);
        const s = charging ? 0.55 + chargeFrac * 1.45 : 0.45 * chargeFrac + 0.28;
        node.chargeOrb.scale.setScalar(s);
        node.chargeOrb.material.opacity = charging ? 0.95 : 0.45;
      }

      // Persistent billowing dark damage smoke at < 50% HP
      const hpFrac = b.maxHp > 0 ? b.hp / b.maxHp : 1;
      if (hpFrac < 0.5 && prog >= 1) {
        node.smokeTimer -= safeDt;
        if (node.smokeTimer <= 0 && this.bus) {
          node.smokeTimer = hpFrac < 0.25 ? 0.18 : 0.34;
          this.bus.emit('vfx:damageSmoke', {
            x: b.x + (Math.random() - 0.5) * b.radius * 0.9,
            y: b.y + node.visualHeight * 0.65,
            z: b.z + (Math.random() - 0.5) * b.radius * 0.9,
            scale: b.radius * 0.55,
            fire: hpFrac < 0.28,
          });
        }
      }

      // Repair pulse visual feedback
      if (b.repairing) {
        node.bodyHolder.position.y = Math.sin(t * 14) * 0.03;
      }

      // Tactical overlay
      this._updateOverlay(
        node.overlay,
        hpFrac,
        selSet.has(b.id),
        node.visualHeight + 1.1,
        camQuat,
        b,
        b.faction
      );
    }

    // Cleanup dead/removed buildings
    for (const [id, node] of this.buildingNodes.entries()) {
      if (!activeBldgIds.has(id)) {
        this._disposeNode(node.root);
        this.buildingNodes.delete(id);
      }
    }

    // ================= 2. SYNC UNITS =================
    const activeUnitIds = this._activeUnitIds;
    activeUnitIds.clear();
    for (const u of unitsList) {
      if (u.dead) continue;
      activeUnitIds.add(u.id);
      let node = this.unitNodes.get(u.id);
      if (!node) node = this._createUnitNode(u);

      const vis = this._isVisible(u, state, isEntityVisible);
      node.root.visible = vis;
      if (!vis) continue;

      // Smooth position & yaw interpolation
      const ix = lerp(u.prevX ?? u.x, u.x, alpha);
      const iz = lerp(u.prevZ ?? u.z, u.z, alpha);
      const baseTerrainY = map && map.heightAt ? map.heightAt(ix, iz) : lerp(u.prevY ?? u.y, u.y, alpha);
      const iy = lerp(u.prevY ?? baseTerrainY, u.y ?? baseTerrainY, alpha);
      const prevYaw = u.prevYaw ?? u.yaw ?? 0;
      const curYaw = u.yaw ?? 0;
      const iyaw = prevYaw + angDiff(curYaw, prevYaw) * alpha;
      const speed = Math.hypot(u.vx || 0, u.vz || 0);

      node.root.position.set(ix, baseTerrainY, iz);
      node.lastYaw = iyaw;

      // Smooth exponential recoil recovery
      const recoil = Math.max(u.recoil || 0, node.fireRecoil);
      node.fireRecoil = Math.max(0, node.fireRecoil - safeDt * 5.6);

      // Skip expensive child animation, terrain normal lookups, smoke & overlays when outside camera frustum
      if (useFrustum) {
        _cullSphere.center.set(ix, baseTerrainY + (node.spec.air ? node.altitude : node.visualHeight * 0.5), iz);
        _cullSphere.radius = Math.max(u.radius || 1.5, node.visualHeight) + (node.isSquad ? 5.0 : 4.5);
        if (!_frustum.intersectsSphere(_cullSphere)) {
          node._wasCulled = true;
          continue;
        }
      }
      const justEnteredFrustum = node._wasCulled;
      node._wasCulled = false;

      // Stealth visual translucency for friendly cloaked units (or detected units)
      const isStealthed = !!(u.cloaked && (u.revealTimer || 0) <= 0);
      this._setUnitStealthAppearance(node, isStealthed);

      // Aircraft altitude, banking, VTOL thruster glow cones & airfield landing
      if (node.spec.air) {
        const targetAlt = u.landed ? 0.35 : 7.2 + Math.sin(t * 2.2 + u.id) * 0.25;
        node.altitude = damp(node.altitude, targetAlt, u.landed ? 5.5 : 3.5, safeDt);
        const turnRate = angDiff(curYaw, prevYaw) / Math.max(0.016, safeDt);
        const targetRoll = u.landed ? 0 : clamp(-turnRate * 0.22, -0.58, 0.58);
        const targetPitch = u.landed ? 0 : clamp(speed * 0.012, 0, 0.18);
        node.bankRoll = damp(node.bankRoll, targetRoll, 7, safeDt);
        node.pitchTilt = damp(node.pitchTilt, targetPitch, 6, safeDt);

        node.tiltGroup.position.set(0, node.altitude, 0);
        _euler.set(node.pitchTilt, iyaw, node.bankRoll, 'YXZ');
        node.tiltGroup.quaternion.setFromEuler(_euler);

        // Animate VTOL thruster flame/glow cones: vibrant pulse in flight, dim pilot glow when landed!
        if (node.vtolThrusters) {
          const targetPower = u.landed ? 0.1 : clamp(0.86 + speed * 0.018, 0.85, 1.25);
          node.thrusterPower = damp(node.thrusterPower, targetPower, u.landed ? 4.8 : 7.5, safeDt);
          const pwr = node.thrusterPower;
          const stealthAtten = isStealthed ? 0.3 : 1.0;
          node.vtolThrusters.holder.visible = pwr > 0.04;
          if (node.vtolThrusters.holder.visible) {
            const flicker = 0.88 + 0.18 * Math.sin(t * 24 + u.id * 2.3) + 0.08 * Math.cos(t * 41 + u.id);
            node.vtolThrusters.outerMat.opacity = clamp(0.68 * pwr * flicker * stealthAtten, 0.04, 0.88);
            node.vtolThrusters.innerMat.opacity = clamp(0.92 * pwr * flicker * stealthAtten, 0.05, 0.98);
            for (const c of node.vtolThrusters.cones) {
              const localPulse = 0.9 + 0.18 * Math.sin(t * 20 + c.phase + u.id);
              const w = c.baseScale * (0.65 + 0.38 * pwr);
              const len = c.baseScale * pwr * localPulse * (u.landed ? 0.42 : 1.15);
              c.outer.scale.set(w, len, w);
              c.inner.scale.set(w * 0.9, len * 0.95, w * 0.9);
            }
          }
        }

        if (node.rotorGroup) {
          const spinRate = u.landed ? 5.5 : 26.0;
          node.rotorGroup.rotation.y += safeDt * spinRate;
        }
        // Ground shadow scales & fades with altitude
        node.shadowScale = lerp(u.radius * 2.3, u.radius * 1.4, clamp(node.altitude / 9, 0, 1));
      } else if (node.isInfantry) {
        // Disciplined, grounded C&C 3 human infantry (BOTH multi-model squads AND single-model heroes/engineers/snipers!)
        const jumpDur = Math.max(0.1, u.jumpDuration || 1.2);
        const jumpAlt = (u.jumpTimer || 0) > 0
          ? Math.sin(clamp(u.jumpTimer, 0, jumpDur) * Math.PI / jumpDur) * 5.5
          : 0;
        node.tiltGroup.position.set(0, jumpAlt, 0);
        node.tiltGroup.rotation.set(0, 0, 0);

        const isMoving = speed > 0.35 && jumpAlt < 0.15;
        node.moveBlend = damp(node.moveBlend, isMoving ? 1 : 0, 10, safeDt);
        if (node.moveBlend > 0.01) {
          node.walkPhase += safeDt * (8.2 + speed * 0.72) * Math.max(0.25, node.moveBlend);
        }

        // Smoothly damped formation heading so squad offsets rotate naturally instead of sliding rigidly
        const targetFormYaw = speed > 0.35
          ? Math.atan2(u.vx || Math.sin(iyaw), u.vz || Math.cos(iyaw))
          : iyaw;
        node.formHeading = justEnteredFrustum
          ? targetFormYaw
          : node.formHeading + angDiff(targetFormYaw, node.formHeading) * (1 - Math.exp(-5.5 * safeDt));
        const cosF = Math.cos(node.formHeading);
        const sinF = Math.sin(node.formHeading);

        const hasMembers = !!(node.isSquad && u.members);
        const visCap = node.memberHolders.length;
        const isCappedSquad = hasMembers && visCap < u.members.length;
        const count = hasMembers ? Math.min(visCap, u.members.length) : visCap;

        // When squad visuals are capped on mobile (<= 4 soldiers), map alive logical ratio proportionally!
        let targetAliveVis = count;
        if (isCappedSquad) {
          let aliveLogical = 0;
          for (let k = 0; k < u.members.length; k++) {
            if (u.members[k] && u.members[k].alive) aliveLogical++;
          }
          targetAliveVis =
            aliveLogical > 0 ? clamp(Math.ceil((aliveLogical / u.members.length) * count), 1, count) : 0;
        }

        for (let i = 0; i < count; i++) {
          const srcIdx = isCappedSquad
            ? Math.min(u.members.length - 1, Math.floor((i * u.members.length) / count))
            : i;
          const m = hasMembers ? u.members[srcIdx] : null;
          const mh = node.memberHolders[i];
          const ms = node.memberState[i];
          if (isCappedSquad) {
            const aliveSlot = i < targetAliveVis;
            mh.visible = aliveSlot;
            if (!aliveSlot) continue;
          } else if (m) {
            mh.visible = !!m.alive;
            if (!m.alive) continue;
          } else {
            mh.visible = true;
          }

          const rawMemberRecoil = m ? Math.max(m.recoil || 0, recoil * 0.65) : recoil;
          const mRecoil = clamp(rawMemberRecoil, 0, 1);
          const firing = (mRecoil > 0.02 || recoil > 0.02) && jumpAlt < 0.15;
          ms.shootStance = damp(ms.shootStance, firing ? 1 : 0, firing ? 18 : 7, safeDt);

          // Rotated squad formation offset + subtle per-soldier organic drift & follow-lag
          let targetOx = 0;
          let targetOz = 0;
          if (hasMembers && m) {
            const rotX = (m.ox || 0) * cosF + (m.oz || 0) * sinF;
            const rotZ = -(m.ox || 0) * sinF + (m.oz || 0) * cosF;
            const driftAmp = 0.07 * node.moveBlend * (1 - ms.shootStance);
            targetOx = rotX + Math.sin(t * 2.3 + ms.driftSeed) * driftAmp;
            targetOz = rotZ + Math.cos(t * 1.9 + ms.driftSeed * 1.3) * driftAmp;
          }
          if (justEnteredFrustum || !ms.yInit) {
            ms.curX = targetOx;
            ms.curZ = targetOz;
          } else {
            ms.curX = damp(ms.curX, targetOx, ms.lagSpeed, safeDt);
            ms.curZ = damp(ms.curZ, targetOz, ms.lagSpeed, safeDt);
          }

          // Smoothly damped local terrain slope height so soldiers never pop vertically across cell boundaries
          const rawTerrainOff = map && map.heightAt
            ? map.heightAt(ix + ms.curX, iz + ms.curZ) - baseTerrainY
            : 0;
          if (!ms.yInit || justEnteredFrustum) {
            ms.curY = rawTerrainOff;
            ms.yInit = true;
          } else {
            ms.curY = damp(ms.curY, rawTerrainOff, 14, safeDt);
          }

          // Grounded tactical jog cadence (tiny 0.028 max bob) vs strictly locked feet while shooting (bob = 0!)
          const phase = node.walkPhase + ms.phaseOffset;
          const walkWeight = firing ? 0 : node.moveBlend * (1 - ms.shootStance);
          const bob = walkWeight > 0.001 ? Math.abs(Math.sin(phase)) * 0.028 * walkWeight : 0;

          // Braced firing stance: grounded feet, subtle crouch, forward shoulder brace, tiny <= 0.025 horizontal kick
          const fireYaw = firing && node.recoilYaw != null ? node.recoilYaw : iyaw;
          const kickAmt = firing ? mRecoil * 0.025 : 0;
          const rx = -Math.sin(fireYaw) * kickAmt;
          const rz = -Math.cos(fireYaw) * kickAmt;

          const targetYaw = firing ? fireYaw : iyaw;
          ms.curYaw = justEnteredFrustum
            ? targetYaw
            : ms.curYaw + angDiff(targetYaw, ms.curYaw) * (1 - Math.exp(-16 * safeDt));

          const pitch = 0.10 * walkWeight + 0.035 * ms.shootStance;
          const roll = Math.sin(phase) * 0.055 * walkWeight;
          const yawTwist = Math.cos(phase) * 0.045 * walkWeight;
          const crouchSy = lerp(1.0, 0.94, ms.shootStance);

          mh.position.set(ms.curX + rx, ms.curY + bob, ms.curZ + rz);
          mh.rotation.set(pitch, ms.curYaw + yawTwist, roll, 'YXZ');
          mh.scale.set(1, crouchSy, 1);
        }
      } else {
        // Ground vehicles & heavy walkers
        const jumpDur = Math.max(0.1, u.jumpDuration || 1.2);
        const jumpAlt = (u.jumpTimer || 0) > 0
          ? Math.sin(clamp(u.jumpTimer, 0, jumpDur) * Math.PI / jumpDur) * 5.2
          : 0;
        const isWalker = u.type === 'gdi_jugg' || u.type === 'nod_avatar' || u.type === 'nod_redeemer';
        const isHeavyTank =
          u.type === 'gdi_mammoth' ||
          u.type === 'gdi_predator' ||
          u.type === 'gdi_marv' ||
          u.type === 'nod_scorpion' ||
          u.type === 'gdi_jugg';
        node.moveBlend = damp(node.moveBlend, speed > 0.25 ? 1 : 0, 8, safeDt);
        if (node.moveBlend > 0.01) {
          node.walkPhase += safeDt * (isWalker ? 5.2 : 7.8) * Math.max(0.25, node.moveBlend);
        }
        // Subtle, weighty walker stride (max 0.10) — grounded & mechanical
        const strideBob = isWalker ? Math.abs(Math.sin(node.walkPhase)) * 0.10 * node.moveBlend : 0;
        const strideSway = isWalker ? Math.sin(node.walkPhase) * 0.035 * node.moveBlend : 0;

        // Crisp, grounded tank/vehicle chassis recoil kickback along actual firing direction (never lifting tracks!)
        const clampedRecoil = clamp(recoil, 0, 1);
        const kickYaw = clampedRecoil > 0.02 && node.recoilYaw != null ? node.recoilYaw : iyaw;
        const kickMag = clampedRecoil * (isHeavyTank ? 0.25 : 0.14);
        node.tiltGroup.position.set(
          -Math.sin(kickYaw) * kickMag,
          (iy - baseTerrainY) + jumpAlt + strideBob,
          -Math.cos(kickYaw) * kickMag
        );

        // Subtle hull tilt conforming to terrain slope normal
        _qYaw.setFromAxisAngle(_up, iyaw);
        if (map && map.normalAt && jumpAlt < 0.2) {
          const n = map.normalAt(ix, iz);
          if (n) {
            const nx = Array.isArray(n) ? n[0] : (n.x ?? 0);
            const ny = Array.isArray(n) ? n[1] : (n.y ?? 1);
            const nz = Array.isArray(n) ? n[2] : (n.z ?? 0);
            if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)) {
              _v3A.set(nx, ny, nz).normalize();
              // Soften slope tilt so vehicles look heavy & stable
              _v3B.copy(_up).lerp(_v3A, 0.72).normalize();
              _qSlope.setFromUnitVectors(_up, _v3B);
              _qTarget.multiplyQuaternions(_qSlope, _qYaw);
            } else {
              _qTarget.copy(_qYaw);
            }
          } else {
            _qTarget.copy(_qYaw);
          }
        } else {
          _qTarget.copy(_qYaw);
        }

        // Apply subtle grounded firing pitch recoil & walker stride sway
        if (clampedRecoil > 0.01 || Math.abs(strideSway) > 0.001) {
          const pitchKick = -clampedRecoil * (isHeavyTank ? 0.068 : 0.042);
          _euler.set(pitchKick, 0, strideSway, 'YXZ');
          _qSlope.setFromEuler(_euler);
          _qTarget.multiply(_qSlope);
        }
        node.tiltGroup.quaternion.slerp(_qTarget, 1 - Math.exp(-13 * safeDt));
      }

      // Harvester glowing crystal cargo hopper
      if (node.cargoMesh) {
        const cap = (node.spec && node.spec.cap) || 1400;
        const fillFrac = clamp((u.cargo || 0) / cap, 0, 1);
        node.cargoMesh.visible = fillFrac > 0.03;
        if (node.cargoMesh.visible) {
          node.cargoMesh.scale.set(1, 0.12 + fillFrac * 0.95, 1);
          node.cargoMesh.position.y = 1.15 + fillFrac * 0.48;
          node.cargoMesh.material = u.cargoBlue ? this._sharedMat.cargoBlue : this._sharedMat.cargoGreen;
        }
      }

      // Avatar Commandeer visual upgrades
      if (node.avatarAddons && u.avatarMods) {
        node.avatarAddons.flame.visible = !!u.avatarMods.flame;
        node.avatarAddons.detect.visible = !!u.avatarMods.detect;
        if (u.avatarMods.detect) node.avatarAddons.detect.rotation.y += safeDt * 2.6;
        node.avatarAddons.stealth.visible = !!u.avatarMods.stealth;
      }

      // Scorpion Dozer Blade upgrade
      if (node.dozerMesh) {
        const team = state.teams && state.teams[u.team];
        node.dozerMesh.visible = !!(team && team.upgrades && team.upgrades.nod_dozer);
      }

      // Persistent billowing dark damage smoke for low-HP vehicles (< 45% HP)
      const hpFrac = u.maxHp > 0 ? u.hp / u.maxHp : 1;
      if (!node.isInfantry && hpFrac < 0.45) {
        node.smokeTimer -= safeDt;
        if (node.smokeTimer <= 0 && this.bus) {
          node.smokeTimer = hpFrac < 0.22 ? 0.20 : 0.40;
          this.bus.emit('vfx:damageSmoke', {
            x: ix,
            y: baseTerrainY + (node.spec.air ? node.altitude : node.visualHeight * 0.65),
            z: iz,
            scale: u.radius * 0.55,
            fire: hpFrac < 0.22,
          });
        }
      }

      // GPU-instanced unit contact shadow + selection ring (1-3 draw calls total instead of 100+!)
      if (shadowCount < this._shadowCap) {
        this._writeFlatInstanceMatrix(this._shadowInstMesh, shadowCount++, ix, baseTerrainY + 0.04, iz, node.shadowScale);
      }
      const isSelected = selSet.has(u.id);
      if (isSelected) {
        if (u.faction === 'nod') {
          if (selNodCount < this._selCap) {
            this._writeFlatInstanceMatrix(this._selNodInst, selNodCount++, ix, baseTerrainY + 0.08, iz, node.overlay.selScale);
          }
        } else if (selGdiCount < this._selCap) {
          this._writeFlatInstanceMatrix(this._selGdiInst, selGdiCount++, ix, baseTerrainY + 0.08, iz, node.overlay.selScale);
        }
      }

      // Tactical overlays (HP bar, vet stars, ammo/APC pips)
      const overlayY = (node.spec.air ? node.altitude : 0) + node.visualHeight + 0.85;
      this._updateOverlay(
        node.overlay,
        hpFrac,
        isSelected,
        overlayY,
        camQuat,
        u,
        u.faction
      );
    }

    // Cleanup dead/removed units
    for (const [id, node] of this.unitNodes.entries()) {
      if (!activeUnitIds.has(id)) {
        this._disposeNode(node.root);
        this.unitNodes.delete(id);
      }
    }

    // ================= 3. SYNC WALKER HUSKS =================
    const activeHuskIds = this._activeHuskIds;
    activeHuskIds.clear();
    for (const h of state.husks || []) {
      if (h.dead) continue;
      activeHuskIds.add(h.id);
      let node = this.huskNodes.get(h.id);
      if (!node) node = this._createHuskNode(h);

      const vis = this._isVisible(h, state, isEntityVisible);
      node.root.visible = vis;
      if (!vis) continue;

      node.root.position.set(h.x, h.y, h.z);

      if (useFrustum) {
        _cullSphere.center.set(h.x, (h.y || 0) + 2.0, h.z);
        _cullSphere.radius = (h.radius || 2.0) + 5.0;
        if (!_frustum.intersectsSphere(_cullSphere)) continue;
      }

      if (shadowCount < this._shadowCap) {
        this._writeFlatInstanceMatrix(this._shadowInstMesh, shadowCount++, h.x, (h.y || 0) + 0.04, h.z, node.shadowScale);
      }

      // Pulsing wrench capture beacon & ground ring
      const pulse = 1 + 0.14 * Math.sin(t * 4.5 + h.id);
      node.beaconSpr.position.y = 4.1 + Math.sin(t * 3.0 + h.id) * 0.35;
      node.beaconSpr.scale.set(2.05 * pulse, 2.05 * pulse, 1);
      node.ring.rotation.z = t * 0.85;

      // Occasional rising wreck sparks & billowing dark smoke
      node.sparkTimer -= safeDt;
      if (node.sparkTimer <= 0 && this.bus) {
        node.sparkTimer = 0.45 + Math.random() * 0.55;
        this.bus.emit('vfx:damageSmoke', {
          x: h.x + (Math.random() - 0.5) * 1.2,
          y: h.y + 1.2,
          z: h.z + (Math.random() - 0.5) * 1.2,
          scale: 1.2,
          fire: Math.random() < 0.35,
        });
      }
    }

    for (const [id, node] of this.huskNodes.entries()) {
      if (!activeHuskIds.has(id)) {
        this._disposeNode(node.root);
        this.huskNodes.delete(id);
      }
    }

    // Flush shared InstancedMesh batches (contact shadows + unit selection rings)
    this._shadowInstMesh.count = shadowCount;
    this._shadowInstMesh.visible = shadowCount > 0;
    if (shadowCount > 0) this._shadowInstMesh.instanceMatrix.needsUpdate = true;

    this._selGdiInst.count = selGdiCount;
    this._selGdiInst.visible = selGdiCount > 0;
    if (selGdiCount > 0) this._selGdiInst.instanceMatrix.needsUpdate = true;

    this._selNodInst.count = selNodCount;
    this._selNodInst.visible = selNodCount > 0;
    if (selNodCount > 0) this._selNodInst.instanceMatrix.needsUpdate = true;
  }

  // --------------------------------------------------------------------------
  // Lazy 3D WebGL Studio Portrait Generator (`getPortrait(key, faction)`)
  // --------------------------------------------------------------------------
  _ensureStudio() {
    if (this._studio || !this.renderer) return this._studio;
    const W = this.isMobile ? 96 : 128;
    const H = this.isMobile ? 96 : 128;
    const rt = new THREE.WebGLRenderTarget(W, H, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    const sc = new THREE.Scene();
    if (this.scene && this.scene.environment) sc.environment = this.scene.environment;
    sc.add(new THREE.HemisphereLight(0xdceaff, 0x3b3128, 1.9));
    const keyLight = new THREE.DirectionalLight(0xfff4dd, 3.3);
    keyLight.position.set(5, 9, 7);
    sc.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x4cc3ff, 2.2);
    rimLight.position.set(-7, 4, -5);
    sc.add(rimLight);
    const cam = new THREE.PerspectiveCamera(34, 1, 0.1, 120);
    const px = new Uint8Array(W * H * 4);
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const tmpCv = document.createElement('canvas');
    tmpCv.width = W;
    tmpCv.height = H;

    this._studio = { W, H, rt, sc, keyLight, rimLight, cam, px, cv, tmpCv };
    return this._studio;
  }

  _resolvePortraitMeta(key, faction) {
    // Handles unit IDs ('gdi_predator'), 'gdi:cyard', or building IDs ('cyard', 'crane', 'def_aa') + faction
    if (UNITS[key]) {
      const u = UNITS[key];
      return {
        cacheKey: key,
        isBuilding: false,
        faction: faction || u.faction,
        modelKey: u.modelKey || key,
        unitType: key,
        label: u.name,
        spec: u,
      };
    }
    if (key.includes(':')) {
      const [fac, bSub] = key.split(':');
      let spec = getBuildingSpec(bSub, fac);
      let modelKey = key;
      if (spec && spec.modelKey) modelKey = spec.modelKey;
      return {
        cacheKey: key,
        isBuilding: true,
        faction: faction || fac,
        modelKey,
        bType: bSub,
        label: (spec && spec.name) || bSub,
        spec,
      };
    }
    const fac = faction || 'gdi';
    const bSpec = getBuildingSpec(key, fac);
    if (bSpec) {
      return {
        cacheKey: `${fac}:${key}`,
        isBuilding: true,
        faction: fac,
        modelKey: bSpec.modelKey || `${fac}:${key}`,
        bType: key,
        label: bSpec.name,
        spec: bSpec,
      };
    }
    return {
      cacheKey: `${fac}:${key}`,
      isBuilding: false,
      faction: fac,
      modelKey: key,
      label: key,
      spec: null,
    };
  }

  _enqueuePortrait(key, faction, priority = false) {
    const meta = this._resolvePortraitMeta(key, faction);
    if (this._portraitQueuedSet.has(meta.cacheKey)) {
      if (priority) {
        const idx = this._portraitQueue.findIndex((m) => m.cacheKey === meta.cacheKey);
        if (idx > 0) {
          this._portraitQueue.splice(idx, 1);
          this._portraitQueue.unshift(meta);
        }
      }
      return;
    }
    this._portraitQueuedSet.add(meta.cacheKey);
    if (priority) this._portraitQueue.unshift(meta);
    else this._portraitQueue.push(meta);
  }

  _processPortraitQueue(maxPerFrame = 1) {
    let done = 0;
    while (done < maxPerFrame && this._portraitQueue.length > 0) {
      const meta = this._portraitQueue.shift();
      this._portraitQueuedSet.delete(meta.cacheKey);
      const url = this._renderPortrait3D(meta);
      if (url) {
        this.portraits.set(meta.cacheKey, url);
        if (this.bus) this.bus.emit('portraits:updated', { key: meta.cacheKey });
      }
      done++;
    }
  }

  _renderPortrait3D(meta) {
    const studio = this._ensureStudio();
    if (!studio) return null;

    let obj = null;
    if (meta.isBuilding) {
      const isV2Proc = /:(crane|silo|airfield|armory|techcenter|aa)$/.test(meta.modelKey);
      const tmpl = this.buildingTemplates.get(meta.modelKey);
      if (tmpl && !isV2Proc) {
        obj = this._instantiateGLBTemplate(tmpl, null, false);
      } else if (isV2Proc) {
        obj = buildProceduralStructure(meta.modelKey, meta.faction, (meta.spec && meta.spec.radius) || 3.4, this.palettes, this._sharedGeo);
      } else {
        // Wait until GLB arrives (don't waste a 3D snapshot on generic box fallback)
        return null;
      }
    } else {
      const tmpl = this.unitTemplates.get(meta.modelKey);
      if (!tmpl) return null;
      const spec = meta.spec || {};
      const isSquad = (spec.squadSize || 1) > 1;
      obj = new THREE.Group();
      if (isSquad) {
        const offs = [
          [0, 0.25],
          [-0.65, -0.25],
          [0.65, -0.25],
        ];
        const cnt = Math.min(3, spec.squadSize);
        for (let i = 0; i < cnt; i++) {
          const m = this._instantiateGLBTemplate(tmpl, null, false);
          m.position.set(offs[i][0], 0, offs[i][1]);
          obj.add(m);
        }
      } else {
        const m = this._instantiateGLBTemplate(tmpl, null, false);
        if (meta.unitType) attachUnitVariantDetails(meta.unitType, m, this.palettes);
        obj.add(m);
      }
    }

    if (!obj) return null;

    const { W, H, rt, sc, rimLight, cam, px, cv, tmpCv } = studio;
    const isGdi = meta.faction !== 'nod';
    if (this.scene && this.scene.environment && !sc.environment) {
      sc.environment = this.scene.environment;
    }
    rimLight.color.setHex(isGdi ? 0x58d4ff : 0xff3244);

    obj.rotation.y = meta.isBuilding ? 0.55 : (meta.spec && meta.spec.air ? 0.88 : 0.65);
    sc.add(obj);
    obj.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(obj);
    const ctr = new THREE.Vector3();
    const sz = new THREE.Vector3();
    box.getCenter(ctr);
    box.getSize(sz);
    const maxDim = Math.max(sz.x, sz.y * 1.15, sz.z, 0.5);
    const dist = maxDim * 1.72;
    cam.position.set(ctr.x + dist * 0.62, ctr.y + dist * 0.48, ctr.z + dist * 0.66);
    cam.lookAt(ctr.x, ctr.y - maxDim * 0.06, ctr.z);
    cam.updateProjectionMatrix();

    const oldTarget = this.renderer.getRenderTarget();
    const oldClear = new THREE.Color();
    this.renderer.getClearColor(oldClear);
    const oldAlpha = this.renderer.getClearAlpha();
    const oldShadow = this.renderer.shadowMap.enabled;

    this.renderer.shadowMap.enabled = false;
    this.renderer.setRenderTarget(rt);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, true, false);
    this.renderer.render(sc, cam);
    this.renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);

    this.renderer.setRenderTarget(oldTarget);
    this.renderer.setClearColor(oldClear, oldAlpha);
    this.renderer.shadowMap.enabled = oldShadow;

    sc.remove(obj);
    this._disposeNonShared(obj);

    // Composite onto dark faction-lit studio backdrop
    const cx = cv.getContext('2d');
    const gr = cx.createRadialGradient(W * 0.5, H * 0.36, 6, W * 0.5, H * 0.52, W * 0.72);
    if (isGdi) {
      gr.addColorStop(0, '#3a3220');
      gr.addColorStop(0.55, '#192432');
      gr.addColorStop(1, '#0b1018');
    } else {
      gr.addColorStop(0, '#3e141e');
      gr.addColorStop(0.55, '#1f1018');
      gr.addColorStop(1, '#0b080c');
    }
    cx.fillStyle = gr;
    cx.fillRect(0, 0, W, H);

    // Subtle tactical scanlines
    cx.strokeStyle = 'rgba(255,255,255,0.045)';
    cx.lineWidth = 1;
    for (let y = 8; y < H; y += 12) {
      cx.beginPath();
      cx.moveTo(0, y);
      cx.lineTo(W, y);
      cx.stroke();
    }

    const tcx = tmpCv.getContext('2d');
    const imgData = tcx.createImageData(W, H);
    for (let y = 0; y < H; y++) {
      const sy = H - 1 - y;
      for (let x = 0; x < W; x++) {
        const si = (sy * W + x) * 4;
        const di = (y * W + x) * 4;
        const a = px[si + 3];
        if (a > 4) {
          imgData.data[di] = Math.min(255, Math.pow(px[si] / 255, 0.76) * 268);
          imgData.data[di + 1] = Math.min(255, Math.pow(px[si + 1] / 255, 0.76) * 268);
          imgData.data[di + 2] = Math.min(255, Math.pow(px[si + 2] / 255, 0.76) * 268);
          imgData.data[di + 3] = a;
        }
      }
    }
    tcx.putImageData(imgData, 0, 0);
    cx.drawImage(tmpCv, 0, 0);

    // Crisp faction vignette border
    cx.strokeStyle = isGdi ? 'rgba(76,195,255,0.32)' : 'rgba(255,48,64,0.34)';
    cx.lineWidth = 2;
    cx.strokeRect(1, 1, W - 2, H - 2);

    return cv.toDataURL('image/png');
  }

  getPortrait(key, faction) {
    const meta = this._resolvePortraitMeta(key, faction);
    const cached = this.portraits.get(meta.cacheKey);
    if (cached) return cached;

    // Can we render a crisp 3D snapshot right now (for procedural V2 structures or already-loaded GLBs)?
    const isV2Proc = meta.isBuilding && /:(crane|silo|airfield|armory|techcenter|aa)$/.test(meta.modelKey);
    const hasGLB = meta.isBuilding
      ? this.buildingTemplates.has(meta.modelKey)
      : this.unitTemplates.has(meta.modelKey);

    if (isV2Proc || hasGLB) {
      this._enqueuePortrait(meta.cacheKey, meta.faction, true);
    }

    // Immediate stylized tactical icon fallback while GLB streams in
    let fb = this._portraitFallback.get(meta.cacheKey);
    if (!fb) {
      fb = buildFallbackPortraitSVG(meta.label, meta.faction, meta.isBuilding, meta.modelKey || key);
      this._portraitFallback.set(meta.cacheKey, fb);
    }
    return fb;
  }

  // --------------------------------------------------------------------------
  // Cleanup & Resource Disposal
  // --------------------------------------------------------------------------
  _disposeNonShared(obj) {
    obj.traverse((o) => {
      if (o.geometry && !o.userData.sharedGeo && !Object.values(this._sharedGeo).includes(o.geometry)) {
        o.geometry.dispose();
      }
      if (
        o.material &&
        !Object.values(this._sharedMat).includes(o.material) &&
        !Object.values(this.palettes.gdi).includes(o.material) &&
        !Object.values(this.palettes.nod).includes(o.material) &&
        !o.userData.origMat
      ) {
        if (o.material.dispose) o.material.dispose();
      }
    });
  }

  _disposeNode(root) {
    this.rootGroup.remove(root);
    root.traverse((o) => {
      if (o.geometry && !o.userData.sharedGeo && !Object.values(this._sharedGeo).includes(o.geometry)) {
        o.geometry.dispose();
      }
      if (
        o.material &&
        !Object.values(this._sharedMat).includes(o.material) &&
        !Object.values(this.palettes.gdi).includes(o.material) &&
        !Object.values(this.palettes.nod).includes(o.material) &&
        !o.userData.origMat
      ) {
        if (o.material.dispose) o.material.dispose();
      }
    });
  }

  clearEntities() {
    for (const node of this.buildingNodes.values()) this._disposeNode(node.root);
    this.buildingNodes.clear();
    for (const node of this.unitNodes.values()) this._disposeNode(node.root);
    this.unitNodes.clear();
    for (const node of this.huskNodes.values()) this._disposeNode(node.root);
    this.huskNodes.clear();
    if (this._shadowInstMesh) {
      this._shadowInstMesh.count = 0;
      this._shadowInstMesh.visible = false;
    }
    if (this._selGdiInst) {
      this._selGdiInst.count = 0;
      this._selGdiInst.visible = false;
    }
    if (this._selNodInst) {
      this._selNodInst.count = 0;
      this._selNodInst.visible = false;
    }
  }

  dispose() {
    for (const unsub of this._unsubs) unsub();
    this._unsubs = [];
    this.clearEntities();
    if (this._shadowInstMesh && typeof this._shadowInstMesh.dispose === 'function') this._shadowInstMesh.dispose();
    if (this._selGdiInst && typeof this._selGdiInst.dispose === 'function') this._selGdiInst.dispose();
    if (this._selNodInst && typeof this._selNodInst.dispose === 'function') this._selNodInst.dispose();
    this.scene.remove(this.rootGroup);

    const disposeTemplates = (map) => {
      for (const tmpl of map.values()) {
        for (const p of tmpl.parts) {
          if (p.geo) p.geo.dispose();
          if (p.mat) {
            for (const tk of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
              if (p.mat[tk]) p.mat[tk].dispose();
            }
            p.mat.dispose();
          }
        }
      }
      map.clear();
    };
    disposeTemplates(this.unitTemplates);
    disposeTemplates(this.buildingTemplates);

    for (const g of Object.values(this._sharedGeo)) g.dispose();
    for (const m of Object.values(this._sharedMat)) m.dispose();
    for (const t of Object.values(this._sharedTex)) {
      if (Array.isArray(t)) {
        for (const item of t) if (item && item.dispose) item.dispose();
      } else if (t && t.dispose) {
        t.dispose();
      }
    }
    if (this._pbrTex) {
      for (const t of Object.values(this._pbrTex)) {
        if (t && t.dispose) t.dispose();
      }
      this._pbrTex = null;
    }
    for (const pal of Object.values(this.palettes)) {
      for (const m of Object.values(pal)) m.dispose();
    }
    if (this._studio && this._studio.rt) this._studio.rt.dispose();
  }
}
