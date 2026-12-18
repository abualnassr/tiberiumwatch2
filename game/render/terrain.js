// ============================================================================
// TIBERIUM WATCH V2 — Next-Gen Multi-Layer PBR Terrain, Water, Fog & Overlays
// ============================================================================
import * as THREE from '../../vendor/three.module.min.js';
import { FACTION_THEME, GRID_RES, MAP_HALF, MAP_SIZE } from '../core/constants.js';
import { MAPS, POWERS, getBuildingSpec } from '../core/factions.js';
import { clamp, fbm2, lerp } from '../core/math.js';

const SCAR_SIZE = 1024;
const MAX_BUILD_RINGS = 20;
const MAX_RALLY_LINES = 6;
const MAX_CMD_MARKERS = 16;
const MAX_FORMATION_PIPS = 16;

// Animated Water / River Shader with Shoreline Depth Foam & Specular Caustics
const WATER_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  varying float vFogDepth;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec4 mvPos = viewMatrix * wp;
    vFogDepth = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uWaterLevel;
  uniform vec3 uWaterColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizon;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform sampler2D uHeightData; // G channel = packed terrain height in [-10, 20]

  varying vec3 vWorldPos;
  varying float vFogDepth;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec2 p = vWorldPos.xz;
    vec2 mapUv = (p + 90.0) / 180.0;
    float inMap = step(0.0, mapUv.x) * step(mapUv.x, 1.0) * step(0.0, mapUv.y) * step(mapUv.y, 1.0);
    float terrainH = -3.0;
    if (inMap > 0.5) {
      float packedH = texture2D(uHeightData, clamp(mapUv, 0.002, 0.998)).g;
      terrainH = packedH * 30.0 - 10.0;
    }
    float depth = max(0.0, uWaterLevel - terrainH);

    // Dual-layer scrolling procedural ripples
    vec2 uv1 = p * 0.22 + vec2(uTime * 0.34, uTime * 0.19);
    vec2 uv2 = p * 0.37 - vec2(uTime * 0.24, -uTime * 0.29);
    float w1 = noise2(uv1);
    float w2 = noise2(uv2);
    float w3 = noise2(p * 0.72 + vec2(-uTime * 0.45, uTime * 0.38));

    vec3 N = normalize(vec3(
      (w1 - 0.5) * 0.28 + (w2 - 0.5) * 0.22 + (w3 - 0.5) * 0.12,
      1.0,
      (w2 - 0.5) * 0.28 - (w1 - 0.5) * 0.18 + (w3 - 0.5) * 0.12
    ));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);

    // Caustic shimmer bands
    float caustic = pow(clamp(1.0 - abs(w1 - w2) * 3.1, 0.0, 1.0), 3.0);
    float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.4);
    float spec = pow(max(0.0, dot(N, H)), 96.0) * 1.85 + pow(max(0.0, dot(N, H)), 18.0) * 0.24;

    vec3 shallowCol = uWaterColor * vec3(1.55, 1.85, 1.65);
    vec3 deepCol = uWaterColor * 0.52;
    float depthT = clamp(depth / 2.6, 0.0, 1.0);
    vec3 col = mix(shallowCol, deepCol, depthT);

    // Add caustics & sky reflection & sun glint
    col += shallowCol * caustic * (0.42 * (1.0 - depthT * 0.55));
    col = mix(col, uSkyHorizon * 0.95, clamp(fresnel * 0.72, 0.0, 0.78));
    col += uSunColor * spec;

    // Animated frothy riverbank shoreline foam
    float shoreBand = 1.0 - smoothstep(0.04, 0.58, depth);
    float foamWave = sin(depth * 18.0 - uTime * 3.4 + w1 * 6.0) * 0.5 + 0.5;
    float foam = shoreBand * (0.48 + 0.52 * foamWave) * inMap;
    col = mix(col, vec3(0.84, 0.90, 0.92), clamp(foam * 0.65, 0.0, 0.72));

    float alpha = clamp(0.45 + smoothstep(0.0, 0.45, depth) * 0.46 + foam * 0.25, 0.0, 0.94);

    // FogExp2 match
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, alpha);
  }
`;

// Smooth Volumetric Fog of War / Swirling Storm Shroud Shader
const FOG_VERT = /* glsl */ `
  varying vec2 vMapUv;
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vMapUv = (wp.xz + 90.0) / 180.0;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FOG_FRAG = /* glsl */ `
  uniform sampler2D uFogMap;
  uniform float uTime;
  uniform vec3 uShroudColor;
  varying vec2 vMapUv;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    float vis = texture2D(uFogMap, clamp(vMapUv, 0.002, 0.998)).r * 2.0; // 0=shroud, 1=explored, 2=live
    if (vis > 1.98) discard;

    // Swirling atmospheric storm shroud wisps
    vec2 p = vWorldPos.xz * 0.045;
    float s1 = noise2(p + vec2(uTime * 0.09, uTime * 0.05));
    float s2 = noise2(p * 2.2 - vec2(uTime * 0.07, -uTime * 0.11));
    float swirl = s1 * 0.6 + s2 * 0.4;

    float exploredT = clamp(vis, 0.0, 1.0);          // 0 -> 1 (shroud -> explored)
    float liveT = clamp(vis - 1.0, 0.0, 1.0);        // 0 -> 1 (explored -> clear)

    float shroudAlpha = mix(0.89 + (swirl - 0.5) * 0.08, 0.43, smoothstep(0.0, 1.0, exploredT));
    float alpha = mix(shroudAlpha, 0.0, smoothstep(0.0, 1.0, liveT));

    vec3 stormCol = uShroudColor + vec3(0.03, 0.04, 0.055) * swirl * (1.0 - exploredT);
    gl_FragColor = vec4(stormCol, clamp(alpha, 0.0, 0.94));
  }
`;

// Tactical Ring / Placement Pad Shader
const RING_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RING_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uAlpha;
  uniform float uMode; // 0 = build radius ring, 1 = placement pad, 2 = command pulse ring

  varying vec2 vUv;

  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float ang = atan(vUv.y, vUv.x);

    if (uMode < 0.5) {
      // Glowing dashed Build Radius perimeter ring
      float outerLine = smoothstep(0.945, 0.975, r) * (1.0 - smoothstep(0.985, 1.0, r));
      float innerLine = smoothstep(0.905, 0.922, r) * (1.0 - smoothstep(0.926, 0.94, r));
      float dash = smoothstep(-0.15, 0.15, sin(ang * 24.0 + uTime * 1.4));
      float fill = smoothstep(0.60, 0.97, r) * 0.09;
      float glow = outerLine * (0.55 + 0.45 * dash) + innerLine * 0.35 + fill;
      if (glow < 0.01) discard;
      gl_FragColor = vec4(uColor * (1.25 + outerLine * 0.6), glow * uAlpha);
    } else if (uMode < 1.5) {
      // Placement preview pad / superweapon target ring
      float edge = smoothstep(0.84, 0.93, r) * (1.0 - smoothstep(0.96, 1.0, r));
      float dash = smoothstep(-0.1, 0.1, sin(ang * 12.0 - uTime * 2.4));
      float innerRing = smoothstep(0.50, 0.54, r) * (1.0 - smoothstep(0.56, 0.60, r)) * 0.55;
      float crossHair = (smoothstep(0.045, 0.015, abs(vUv.x)) + smoothstep(0.045, 0.015, abs(vUv.y))) * step(0.18, r) * step(r, 0.78) * 0.35;
      float fill = (1.0 - smoothstep(0.0, 0.92, r)) * 0.22;
      float a = clamp(edge * (0.65 + 0.35 * dash) + innerRing + crossHair + fill, 0.0, 0.95);
      gl_FragColor = vec4(uColor * 1.3, a * uAlpha);
    } else {
      // Command marker animated ground ring
      float ring = smoothstep(0.70, 0.85, r) * (1.0 - smoothstep(0.90, 1.0, r));
      float seg = smoothstep(-0.15, 0.15, sin(ang * 4.0 + uTime * 4.0));
      float core = (1.0 - smoothstep(0.0, 0.26, r)) * 0.45;
      float a = clamp(ring * (0.65 + 0.35 * seg) + core, 0.0, 1.0);
      if (a < 0.01) discard;
      gl_FragColor = vec4(uColor * 1.45, a * uAlpha);
    }
  }
`;

export class TerrainRenderer {
  constructor(sceneRenderer, bus) {
    this.sceneRenderer = sceneRenderer;
    this.scene = sceneRenderer.scene;
    this.bus = bus;
    this.map = null;
    this._time = 0;

    this.root = new THREE.Group();
    this.root.name = 'TerrainRoot';
    this.scene.add(this.root);

    this._overlayGroup = new THREE.Group();
    this._overlayGroup.name = 'TacticalOverlays';
    this.scene.add(this._overlayGroup);

    // Texture loader & PBR texture cache
    this._texLoader = new THREE.TextureLoader();
    this._pbrCache = new Map();
    this._maxAniso = Math.min(8, sceneRenderer.renderer.capabilities.getMaxAnisotropy() || 4);

    // 1x1 fallback neutral textures
    this._fallbackAlbedo = this._makeSolidTex(128, 128, 128, 255, THREE.SRGBColorSpace);
    this._fallbackNormal = this._makeSolidTex(128, 128, 255, 255, THREE.NoColorSpace);

    // Dynamic 1024x1024 Battle-Scar Decal CanvasTexture
    this._scarCanvas = document.createElement('canvas');
    this._scarCanvas.width = SCAR_SIZE;
    this._scarCanvas.height = SCAR_SIZE;
    this._scarCtx = this._scarCanvas.getContext('2d');
    this._scarTex = new THREE.CanvasTexture(this._scarCanvas);
    this._scarTex.flipY = false;
    this._scarTex.wrapS = THREE.ClampToEdgeWrapping;
    this._scarTex.wrapT = THREE.ClampToEdgeWrapping;
    this._scarTex.colorSpace = THREE.SRGBColorSpace;
    this._scarTex.anisotropy = 4;
    this._scarDirty = false;

    // Terrain shader uniform references
    this._terrainUniforms = null;
    this._waterUniforms = null;
    this._fogUniforms = null;

    // Active map meshes
    this._terrainMesh = null;
    this._skirtMesh = null;
    this._waterMesh = null;
    this._fogMesh = null;
    this._splatTex = null;
    this._tibHeightTex = null;

    // Fog of war smooth texture buffer (180x180)
    this._fogSmooth = new Float32Array(GRID_RES * GRID_RES);
    this._fogPixels = new Uint8Array(GRID_RES * GRID_RES * 4);
    this._fogTex = new THREE.DataTexture(this._fogPixels, GRID_RES, GRID_RES, THREE.RGBAFormat);
    this._fogTex.flipY = false;
    this._fogTex.magFilter = THREE.LinearFilter;
    this._fogTex.minFilter = THREE.LinearFilter;
    this._fogTex.wrapS = THREE.ClampToEdgeWrapping;
    this._fogTex.wrapT = THREE.ClampToEdgeWrapping;
    this._fogUpdateAccum = 0;

    // Build reusable tactical overlay pools
    this._initTacticalOverlays();

    // Subscribe to EventBus decals & command markers
    this._unsubs = [];
    if (this.bus) {
      this._unsubs.push(
        this.bus.on('scar:decal', (p) => {
          if (!p) return;
          this.stampScar(p.kind || 'crater', p.x, p.z, p.radius || 2.5, p.yaw || 0);
        }),
        this.bus.on('ui:commandMarker', (p) => {
          if (!p) return;
          this.spawnCommandMarker(p.x, p.z, p.kind || 'move');
        })
      );
    }
  }

  _makeSolidTex(r, g, b, a, colorSpace) {
    const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
    tex.colorSpace = colorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  _getPBRSet(name) {
    if (this._pbrCache.has(name)) return this._pbrCache.get(name);
    const load = (url, colorSpace) => {
      const t = this._texLoader.load(url);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = this._maxAniso;
      t.colorSpace = colorSpace;
      return t;
    };
    const set = {
      albedo: load(`./assets/v2/textures/${name}_albedo.webp`, THREE.SRGBColorSpace),
      normal: load(`./assets/v2/textures/${name}_normal.webp`, THREE.NoColorSpace),
    };
    this._pbrCache.set(name, set);
    return set;
  }

  _clearMapMeshes() {
    while (this.root.children.length > 0) {
      const child = this.root.children[0];
      this.root.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
    if (this._splatTex) {
      this._splatTex.dispose();
      this._splatTex = null;
    }
    if (this._tibHeightTex) {
      this._tibHeightTex.dispose();
      this._tibHeightTex = null;
    }
    this._terrainMesh = null;
    this._skirtMesh = null;
    this._waterMesh = null;
    this._fogMesh = null;
    this._terrainUniforms = null;
    this._waterUniforms = null;
    this._fogUniforms = null;
  }

  clearScars() {
    this._scarCtx.clearRect(0, 0, SCAR_SIZE, SCAR_SIZE);
    this._scarTex.needsUpdate = true;
    this._scarDirty = false;
  }

  /**
   * Stamp dynamic battle scars (craters, scorches, tank treads, Tiberium splashes) onto 1024x1024 decal map.
   */
  stampScar(kind, x, z, radius = 2.4, yaw = 0) {
    const u = (x + MAP_HALF) / MAP_SIZE;
    const v = (z + MAP_HALF) / MAP_SIZE;
    if (u < -0.05 || u > 1.05 || v < -0.05 || v > 1.05) return;

    const ctx = this._scarCtx;
    const cx = u * SCAR_SIZE;
    const cy = v * SCAR_SIZE;
    const rPx = Math.max(2.5, (radius / MAP_SIZE) * SCAR_SIZE);

    ctx.save();
    ctx.translate(cx, cy);

    if (kind === 'tread') {
      ctx.rotate(yaw);
      const halfSpan = Math.max(2.2, rPx * 0.58);
      const len = Math.max(3.5, rPx * 0.95);
      const width = Math.max(1.4, rPx * 0.28);
      ctx.fillStyle = 'rgba(26, 22, 18, 0.24)';
      ctx.fillRect(-halfSpan - width * 0.5, -len * 0.5, width, len);
      ctx.fillRect(halfSpan - width * 0.5, -len * 0.5, width, len);
    } else if (kind === 'tib') {
      const grad = ctx.createRadialGradient(0, 0, rPx * 0.1, 0, 0, rPx * 1.15);
      grad.addColorStop(0, 'rgba(32, 230, 120, 0.52)');
      grad.addColorStop(0.55, 'rgba(18, 125, 72, 0.36)');
      grad.addColorStop(1, 'rgba(12, 48, 30, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 1.15, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'scorch') {
      const grad = ctx.createRadialGradient(0, 0, rPx * 0.08, 0, 0, rPx * 1.15);
      grad.addColorStop(0, 'rgba(14, 12, 10, 0.68)');
      grad.addColorStop(0.55, 'rgba(24, 20, 16, 0.42)');
      grad.addColorStop(1, 'rgba(24, 20, 16, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 1.15, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // 'crater' — blasted dusty ejecta rim + charred sunken center + blast streaks
      const rimGrad = ctx.createRadialGradient(0, 0, rPx * 0.52, 0, 0, rPx * 1.25);
      rimGrad.addColorStop(0, 'rgba(85, 72, 58, 0.0)');
      rimGrad.addColorStop(0.45, 'rgba(112, 98, 82, 0.38)');
      rimGrad.addColorStop(1, 'rgba(72, 62, 50, 0.0)');
      ctx.fillStyle = rimGrad;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 1.25, 0, Math.PI * 2);
      ctx.fill();

      const coreGrad = ctx.createRadialGradient(0, 0, rPx * 0.05, 0, 0, rPx * 0.9);
      coreGrad.addColorStop(0, 'rgba(10, 9, 8, 0.85)');
      coreGrad.addColorStop(0.52, 'rgba(22, 18, 15, 0.62)');
      coreGrad.addColorStop(0.85, 'rgba(38, 32, 26, 0.22)');
      coreGrad.addColorStop(1, 'rgba(38, 32, 26, 0.0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 0.9, 0, Math.PI * 2);
      ctx.fill();

      // Subtle jagged soot rays
      ctx.strokeStyle = 'rgba(18, 15, 12, 0.34)';
      ctx.lineWidth = Math.max(1.0, rPx * 0.14);
      const rays = 6;
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2 + (x * 1.7 + z * 0.9);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * rPx * 0.25, Math.sin(a) * rPx * 0.25);
        ctx.lineTo(Math.cos(a) * rPx * 1.15, Math.sin(a) * rPx * 1.15);
        ctx.stroke();
      }
    }

    ctx.restore();
    this._scarDirty = true;
  }

  /**
   * Build terrain, seamless outer horizon skirt, animated water, and volumetric fog for `map`.
   */
  buildForMap(map) {
    this._clearMapMeshes();
    this.clearScars();
    this.map = map;

    const mapSpec = map.spec || MAPS.find((m) => m.id === map.id) || MAPS[0];
    this.sceneRenderer.applyMapLighting(mapSpec);
    if (typeof map.heightAt === 'function') {
      this.sceneRenderer.setHeightProvider((x, z) => map.heightAt(x, z));
    }

    const baseName = mapSpec.baseTex || 'desert';
    const basePBR = this._getPBRSet(baseName);
    const rockPBR = this._getPBRSet('rock');
    const asphaltPBR = this._getPBRSet('asphalt');
    const concretePBR = this._getPBRSet('concrete');

    const V = GRID_RES + 1; // 181
    const waterLevel = typeof map.waterLevel === 'number' ? map.waterLevel : -2.2;

    // 1. Splat DataTexture (RGBA = base, rock, asphalt, concrete)
    const splatSrc = map.splat instanceof Uint8Array ? map.splat : new Uint8Array(V * V * 4);
    this._splatTex = new THREE.DataTexture(splatSrc, V, V, THREE.RGBAFormat);
    this._splatTex.flipY = false;
    this._splatTex.magFilter = THREE.LinearFilter;
    this._splatTex.minFilter = THREE.LinearFilter;
    this._splatTex.wrapS = THREE.ClampToEdgeWrapping;
    this._splatTex.wrapT = THREE.ClampToEdgeWrapping;
    this._splatTex.needsUpdate = true;

    // 2. Pack Tiberium ground-glow mask (R), terrain height (G), and Blue-Tib hint (B)
    const tibData = new Uint8Array(V * V * 4);
    const blueFields = (map.initialTiberiumFields || []).filter((f) => f.blue);
    for (let gz = 0; gz < V; gz++) {
      const wz = -MAP_HALF + gz;
      for (let gx = 0; gx < V; gx++) {
        const wx = -MAP_HALF + gx;
        const idx = gz * V + gx;
        const tibVal = map.tibMask ? map.tibMask[idx] || 0 : 0;
        const h = map.heights ? map.heights[idx] || 0 : 0;

        let blueW = 0;
        if (tibVal > 0.01 && blueFields.length > 0) {
          for (let f = 0; f < blueFields.length; f++) {
            const dx = wx - blueFields[f].x;
            const dz = wz - blueFields[f].z;
            const d2 = dx * dx + dz * dz;
            if (d2 < 324) {
              blueW = Math.max(blueW, 1 - Math.sqrt(d2) / 18);
            }
          }
        }

        const o = idx * 4;
        tibData[o] = clamp(Math.round(tibVal * 255), 0, 255);
        tibData[o + 1] = clamp(Math.round(((h + 10) / 30) * 255), 0, 255);
        tibData[o + 2] = clamp(Math.round(blueW * 255), 0, 255);
        tibData[o + 3] = 255;
      }
    }
    this._tibHeightTex = new THREE.DataTexture(tibData, V, V, THREE.RGBAFormat);
    this._tibHeightTex.flipY = false;
    this._tibHeightTex.magFilter = THREE.LinearFilter;
    this._tibHeightTex.minFilter = THREE.LinearFilter;
    this._tibHeightTex.wrapS = THREE.ClampToEdgeWrapping;
    this._tibHeightTex.wrapT = THREE.ClampToEdgeWrapping;
    this._tibHeightTex.needsUpdate = true;

    // 3. 180x180 Segment Playable Terrain Mesh
    const geo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, GRID_RES, GRID_RES);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    if (map.heights) {
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        const gx = clamp(Math.round(vx + MAP_HALF), 0, GRID_RES);
        const gz = clamp(Math.round(vz + MAP_HALF), 0, GRID_RES);
        pos.setY(i, map.heights[gz * V + gx]);
      }
    }
    geo.computeVertexNormals();

    // Custom PBR Multi-Layer Splat Material (MeshStandardMaterial + onBeforeCompile)
    const uniforms = {
      uTime: { value: 0 },
      uWaterLevel: { value: waterLevel },
      uSplatMap: { value: this._splatTex },
      uTibMap: { value: this._tibHeightTex },
      uScarMap: { value: this._scarTex },
      uBaseAlbedo: { value: basePBR.albedo },
      uBaseNormal: { value: basePBR.normal },
      uRockAlbedo: { value: rockPBR.albedo },
      uRockNormal: { value: rockPBR.normal },
      uAsphaltAlbedo: { value: asphaltPBR.albedo },
      uAsphaltNormal: { value: asphaltPBR.normal },
      uConcreteAlbedo: { value: concretePBR.albedo },
      uConcreteNormal: { value: concretePBR.normal },
      uZoneTint: {
        value: new THREE.Color(
          mapSpec.zoneType === 'red' ? 0xb8c4bc : mapSpec.zoneType === 'blue' ? 0xf6f8f4 : 0xfff5e8
        ),
      },
    };
    this._terrainUniforms = uniforms;

    const terrainMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.04,
      envMapIntensity: 0.85,
    });
    terrainMat.customProgramCacheKey = () => 'tw-v2-pbr-splat-terrain-v1';
    terrainMat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTwWorldPos;
          varying vec3 vTwWorldNormal;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 twWp = modelMatrix * vec4(transformed, 1.0);
          vTwWorldPos = twWp.xyz;
          vTwWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uWaterLevel;
          uniform sampler2D uSplatMap;
          uniform sampler2D uTibMap;
          uniform sampler2D uScarMap;
          uniform sampler2D uBaseAlbedo;
          uniform sampler2D uBaseNormal;
          uniform sampler2D uRockAlbedo;
          uniform sampler2D uRockNormal;
          uniform sampler2D uAsphaltAlbedo;
          uniform sampler2D uAsphaltNormal;
          uniform sampler2D uConcreteAlbedo;
          uniform sampler2D uConcreteNormal;
          uniform vec3 uZoneTint;

          varying vec3 vTwWorldPos;
          varying vec3 vTwWorldNormal;

          float twHash(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.5);
            return fract(p.x * p.y);
          }

          float twNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(twHash(i), twHash(i + vec2(1.0, 0.0)), u.x),
              mix(twHash(i + vec2(0.0, 1.0)), twHash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec2 twMapUv = clamp((vTwWorldPos.xz + 90.0) / 180.0, 0.001, 0.999);
          vec4 twSplat = texture2D(uSplatMap, twMapUv);
          vec3 twTibInfo = texture2D(uTibMap, twMapUv).rgb;
          vec4 twScar = texture2D(uScarMap, twMapUv);

          // Automatic cliff/slope enhancement using world normal
          vec3 twWN = normalize(vTwWorldNormal);
          float twSlope = 1.0 - clamp(twWN.y, 0.0, 1.0);
          float twCliffBoost = smoothstep(0.14, 0.42, twSlope);

          float wBase = twSplat.r * (1.0 - twCliffBoost * 0.85);
          float wRock = clamp(twSplat.g + twCliffBoost * 0.95, 0.0, 1.4);
          float wAsph = twSplat.b * (1.0 - twCliffBoost * 0.7);
          float wConc = twSplat.a * (1.0 - twCliffBoost * 0.7);
          float wSum = wBase + wRock + wAsph + wConc;
          if (wSum < 0.01) { wBase = 1.0; wSum = 1.0; }
          wBase /= wSum;
          wRock /= wSum;
          wAsph /= wSum;
          wConc /= wSum;

          // World-space tiling UVs + triplanar cliff side UVs (zero cliff stretching!)
          vec2 uvBase = vTwWorldPos.xz * 0.088;
          vec2 uvRockTop = vTwWorldPos.xz * 0.075;
          vec2 uvRockSide = vec2(vTwWorldPos.x + vTwWorldPos.z, vTwWorldPos.y * 1.45) * 0.082;
          vec2 uvAsph = vTwWorldPos.xz * 0.135;
          vec2 uvConc = vTwWorldPos.xz * 0.125;

          vec3 colBase = texture2D(uBaseAlbedo, uvBase).rgb;
          vec3 colRock = mix(
            texture2D(uRockAlbedo, uvRockTop).rgb,
            texture2D(uRockAlbedo, uvRockSide).rgb,
            twCliffBoost
          );
          vec3 colAsph = texture2D(uAsphaltAlbedo, uvAsph).rgb;
          vec3 colConc = texture2D(uConcreteAlbedo, uvConc).rgb;

          // Subtle macro variation eliminates tiling repetition on large plains
          float macroN = twNoise(vTwWorldPos.xz * 0.042) * 0.65 + twNoise(vTwWorldPos.xz * 0.115) * 0.35;
          float macroMod = mix(0.86, 1.13, macroN);
          colBase *= macroMod;
          colRock *= mix(0.82, 1.14, macroN);

          vec3 twAlbedo = colBase * wBase + colRock * wRock + colAsph * wAsph + colConc * wConc;
          twAlbedo *= uZoneTint;

          // Subtle wet shoreline darkening near waterLevel
          float twWet = 1.0 - smoothstep(uWaterLevel - 0.15, uWaterLevel + 0.75, vTwWorldPos.y);
          twAlbedo *= mix(1.0, 0.56, twWet * 0.85);

          // Irradiated mineral darkening beneath Tiberium fields
          float twTib = twTibInfo.r;
          twAlbedo = mix(twAlbedo, twAlbedo * vec3(0.45, 0.62, 0.50), smoothstep(0.05, 0.75, twTib) * 0.65);

          // Composite dynamic 1024x1024 battle-scar decals (craters, scorches, treads, tib stains)
          twAlbedo = mix(twAlbedo, twScar.rgb, clamp(twScar.a * 0.92, 0.0, 0.92));

          diffuseColor.rgb *= twAlbedo;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float twLayerRough = 0.90 * wBase + 0.88 * wRock + 0.64 * wAsph + 0.76 * wConc;
          twLayerRough = mix(twLayerRough, 0.24, twWet * 0.88);
          twLayerRough = mix(twLayerRough, 0.95, clamp(twScar.a * 0.7, 0.0, 0.7));
          roughnessFactor = clamp(twLayerRough, 0.18, 0.97);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          vec3 nBase = texture2D(uBaseNormal, uvBase).xyz * 2.0 - 1.0;
          vec3 nRock = mix(
            texture2D(uRockNormal, uvRockTop).xyz * 2.0 - 1.0,
            texture2D(uRockNormal, uvRockSide).xyz * 2.0 - 1.0,
            twCliffBoost
          );
          vec3 nAsph = texture2D(uAsphaltNormal, uvAsph).xyz * 2.0 - 1.0;
          vec3 nConc = texture2D(uConcreteNormal, uvConc).xyz * 2.0 - 1.0;

          vec3 tsN = normalize(nBase * wBase + nRock * wRock + nAsph * wAsph + nConc * wConc);
          float bumpStrength = mix(0.95, 1.35, twCliffBoost);
          tsN.xy *= bumpStrength;
          tsN = normalize(tsN);

          vec3 wT = normalize(vec3(1.0, 0.0, 0.0) - twWN * twWN.x);
          vec3 wB = normalize(cross(wT, twWN));
          vec3 perturbedWorldN = normalize(wT * tsN.x + wB * tsN.y + twWN * tsN.z);
          normal = normalize((viewMatrix * vec4(perturbedWorldN, 0.0)).xyz);`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          if (twTib > 0.02) {
            float veinN = twNoise(vTwWorldPos.xz * 0.42 + vec2(uTime * 0.05, -uTime * 0.04));
            float vein = smoothstep(0.32, 0.85, veinN);
            float pulse = 0.78 + 0.22 * sin(uTime * 2.1 + vTwWorldPos.x * 0.15 + vTwWorldPos.z * 0.15);
            vec3 tibCol = mix(vec3(0.08, 0.98, 0.34), vec3(0.14, 0.68, 1.0), twTibInfo.b);
            totalEmissiveRadiance += tibCol * twTib * (0.28 + 0.52 * vein) * pulse;
          }`
        );
    };

    this._terrainMesh = new THREE.Mesh(geo, terrainMat);
    this._terrainMesh.receiveShadow = true;
    this._terrainMesh.castShadow = false;
    this.root.add(this._terrainMesh);

    // 4. Seamless Outer Horizon Terrain Skirt (480x480 — zero floating edges!)
    this._skirtMesh = this._buildHorizonSkirt(map, mapSpec, basePBR, rockPBR);
    this.root.add(this._skirtMesh);

    // 5. Animated Water / River Shader Plane
    if (waterLevel > -50) {
      this._waterMesh = this._buildWaterPlane(mapSpec, waterLevel);
      this.root.add(this._waterMesh);
    }

    // 6. Volumetric Fog of War / Shroud Overlay conforming to terrain
    this._fogMesh = this._buildFogOverlay(map, mapSpec, waterLevel);
    this.root.add(this._fogMesh);
  }

  _buildHorizonSkirt(map, mapSpec, basePBR, rockPBR) {
    // 10 concentric rings wrapping seamlessly from MAP_HALF (90) out to 240 (480x480)
    const RINGS = 10;
    const SIDE_SEGS = GRID_RES; // Exact 1:1 match with playable terrain border vertices!
    const PERIM = SIDE_SEGS * 4;
    const OUTER_HALF = 240;
    const V = GRID_RES + 1;
    const seed = map.seed || 1337;

    const positions = [];
    const uvs = [];
    const indices = [];

    const edgeHeight = (wx, wz) => {
      if (typeof map.heightAt === 'function') return map.heightAt(wx, wz);
      const gx = clamp(Math.round(wx + MAP_HALF), 0, GRID_RES);
      const gz = clamp(Math.round(wz + MAP_HALF), 0, GRID_RES);
      return map.heights ? map.heights[gz * V + gx] : 0;
    };

    for (let r = 0; r <= RINGS; r++) {
      // Exponential ring spacing gives fine detail near arena border and broad reach to 240
      const t = r / RINGS;
      const half = lerp(MAP_HALF, OUTER_HALF, Math.pow(t, 1.35));

      for (let i = 0; i < PERIM; i++) {
        const side = Math.floor(i / SIDE_SEGS);
        const f = (i % SIDE_SEGS) / SIDE_SEGS; // [0, 1)
        let nx, nz;
        if (side === 0) {
          nx = lerp(-1, 1, f);
          nz = -1;
        } else if (side === 1) {
          nx = 1;
          nz = lerp(-1, 1, f);
        } else if (side === 2) {
          nx = lerp(1, -1, f);
          nz = 1;
        } else {
          nx = -1;
          nz = lerp(1, -1, f);
        }

        const wx = nx * half;
        const wz = nz * half;
        const borderX = clamp(wx, -MAP_HALF, MAP_HALF);
        const borderZ = clamp(wz, -MAP_HALF, MAP_HALF);
        const baseH = edgeHeight(borderX, borderZ);

        // Rolling distant dunes / hills / basalt ridges outside playable map
        const n1 = fbm2(wx * 0.018 + 11.3, wz * 0.018 - 7.1, seed + 71, 4);
        const n2 = fbm2(wx * 0.052 - 3.7, wz * 0.052 + 5.2, seed + 131, 3);
        const amp = mapSpec.zoneType === 'red' ? 14.5 : mapSpec.zoneType === 'blue' ? 9.5 : 12.0;
        const farHills = (n1 - 0.36) * amp + (n2 - 0.5) * 3.5;
        const blend = Math.pow(t, 1.15);
        const wy = r === 0 ? baseH : lerp(baseH, baseH * 0.35 + farHills, blend);

        positions.push(wx, wy, wz);
        uvs.push(wx * 0.075, wz * 0.075);
      }
    }

    for (let r = 0; r < RINGS; r++) {
      const rowA = r * PERIM;
      const rowB = (r + 1) * PERIM;
      for (let i = 0; i < PERIM; i++) {
        const next = (i + 1) % PERIM;
        const a = rowA + i;
        const b = rowA + next;
        const c = rowB + next;
        const d = rowB + i;
        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const skirtMat = new THREE.MeshStandardMaterial({
      map: basePBR.albedo,
      normalMap: basePBR.normal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      color: mapSpec.zoneType === 'red' ? 0x9aa69e : mapSpec.zoneType === 'blue' ? 0xdbe2d8 : 0xebdcca,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.6,
    });

    const mesh = new THREE.Mesh(geo, skirtMat);
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    return mesh;
  }

  _buildWaterPlane(mapSpec, waterLevel) {
    const geo = new THREE.PlaneGeometry(460, 460, 1, 1);
    geo.rotateX(-Math.PI / 2);

    const sunPos = mapSpec.sunPos || [95, 115, 70];
    const fogDensity = mapSpec.zoneType === 'red' ? 0.0029 : mapSpec.zoneType === 'blue' ? 0.0019 : 0.0022;

    this._waterUniforms = {
      uTime: { value: 0 },
      uWaterLevel: { value: waterLevel },
      uWaterColor: { value: new THREE.Color(mapSpec.waterColor ?? 0x1a3d48) },
      uSunDir: { value: new THREE.Vector3(sunPos[0], sunPos[1], sunPos[2]).normalize() },
      uSunColor: { value: new THREE.Color(mapSpec.sunColor ?? 0xffe4b8) },
      uSkyHorizon: { value: new THREE.Color(mapSpec.skyHorizon ?? 0x8a6948) },
      uFogColor: { value: new THREE.Color(mapSpec.fogColor ?? 0x262018) },
      uFogDensity: { value: fogDensity },
      uHeightData: { value: this._tibHeightTex },
    };

    const mat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: this._waterUniforms,
      transparent: true,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = waterLevel;
    mesh.renderOrder = 2;
    return mesh;
  }

  _buildFogOverlay(map, mapSpec, waterLevel) {
    const segs = 90;
    const geo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const h = typeof map.heightAt === 'function' ? map.heightAt(vx, vz) : 0;
      pos.setY(i, Math.max(h, waterLevel) + 0.48);
    }

    this._fogSmooth.fill(0);
    this._fogUniforms = {
      uFogMap: { value: this._fogTex },
      uTime: { value: 0 },
      uShroudColor: {
        value: new THREE.Color(
          mapSpec.zoneType === 'red' ? 0x050a08 : mapSpec.zoneType === 'blue' ? 0x060c14 : 0x090806
        ),
      },
    };

    const mat = new THREE.ShaderMaterial({
      vertexShader: FOG_VERT,
      fragmentShader: FOG_FRAG,
      uniforms: this._fogUniforms,
      transparent: true,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 14;
    mesh.frustumCulled = false;
    return mesh;
  }

  // ==========================================================================
  // TACTICAL GROUND OVERLAYS (Build Rings, Placement Pad, Formation, Rally, Cmd)
  // ==========================================================================
  _initTacticalOverlays() {
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    quadGeo.rotateX(-Math.PI / 2);

    // 1. Pooled Build Radius Rings (shown when placing a building)
    this._buildRings = [];
    for (let i = 0; i < MAX_BUILD_RINGS; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color(0x4cc3ff) },
          uTime: { value: 0 },
          uAlpha: { value: 0.78 },
          uMode: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(quadGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 10;
      this._overlayGroup.add(mesh);
      this._buildRings.push(mesh);
    }

    // 2. Placement Preview Pad / Power Target Ring
    this._placePadMat = new THREE.ShaderMaterial({
      vertexShader: RING_VERT,
      fragmentShader: RING_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color(0x2aff7c) },
        uTime: { value: 0 },
        uAlpha: { value: 0.92 },
        uMode: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this._placePad = new THREE.Mesh(quadGeo, this._placePadMat);
    this._placePad.visible = false;
    this._placePad.renderOrder = 11;
    this._overlayGroup.add(this._placePad);

    // 3. Formation-Drag Facing Arrow & Unit Alignment Pips
    this._formationGroup = new THREE.Group();
    this._formationGroup.visible = false;
    this._overlayGroup.add(this._formationGroup);

    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 2.4);
    arrowShape.lineTo(1.25, 0.3);
    arrowShape.lineTo(0.45, 0.3);
    arrowShape.lineTo(0.45, -1.6);
    arrowShape.lineTo(-0.45, -1.6);
    arrowShape.lineTo(-0.45, 0.3);
    arrowShape.lineTo(-1.25, 0.3);
    arrowShape.closePath();

    const arrowGeo = new THREE.ShapeGeometry(arrowShape);
    arrowGeo.rotateX(Math.PI / 2); // Shape +Y maps to +Z (forward yaw=0 -> (sin 0, cos 0) = (0, +1))
    const arrowMat = new THREE.MeshBasicMaterial({
      color: 0x38ff88,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this._formationArrow = new THREE.Mesh(arrowGeo, arrowMat);
    this._formationArrow.renderOrder = 12;
    this._formationGroup.add(this._formationArrow);

    const pipGeo = new THREE.RingGeometry(0.42, 0.68, 16);
    pipGeo.rotateX(-Math.PI / 2);
    const pipMat = new THREE.MeshBasicMaterial({
      color: 0x52ffb0,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this._formationPips = [];
    for (let i = 0; i < MAX_FORMATION_PIPS; i++) {
      const pip = new THREE.Mesh(pipGeo, pipMat);
      pip.visible = false;
      pip.renderOrder = 12;
      this._formationGroup.add(pip);
      this._formationPips.push(pip);
    }

    // 4. Rally Point Dashed Lines & Beacon Flags
    this._rallyLines = [];
    const flagPoleGeo = new THREE.CylinderGeometry(0.08, 0.08, 2.6, 6);
    const flagBannerGeo = new THREE.PlaneGeometry(1.15, 0.65);
    const rallyRingGeo = new THREE.RingGeometry(0.75, 1.05, 24);
    rallyRingGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < MAX_RALLY_LINES; i++) {
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(2 * 3), 3));
      const lineMat = new THREE.LineDashedMaterial({
        color: 0x4cc3ff,
        dashSize: 1.4,
        gapSize: 0.85,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      });
      const line = new THREE.Line(lineGeo, lineMat);
      line.visible = false;
      line.renderOrder = 11;
      this._overlayGroup.add(line);

      const beacon = new THREE.Group();
      beacon.visible = false;
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x4cc3ff,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(rallyRingGeo, ringMat);
      ring.position.y = 0.08;
      beacon.add(ring);

      const poleMat = new THREE.MeshBasicMaterial({ color: 0xe4eef8 });
      const pole = new THREE.Mesh(flagPoleGeo, poleMat);
      pole.position.y = 1.3;
      beacon.add(pole);

      const bannerMat = new THREE.MeshBasicMaterial({
        color: 0x4cc3ff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });
      const banner = new THREE.Mesh(flagBannerGeo, bannerMat);
      banner.position.set(0.58, 2.2, 0);
      beacon.add(banner);

      this._overlayGroup.add(beacon);
      this._rallyLines.push({ line, lineMat, beacon, ringMat, bannerMat });
    }

    // 5. Command Markers Pool (green move chevron, red attack crosshairs, cyan reverse arrows)
    this._cmdMarkers = [];
    const chevGeo = new THREE.ConeGeometry(0.55, 1.25, 4);
    chevGeo.rotateX(Math.PI); // Point downward toward ground

    for (let i = 0; i < MAX_CMD_MARKERS; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const ringMat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color(0x38ff80) },
          uTime: { value: 0 },
          uAlpha: { value: 1 },
          uMode: { value: 2 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(quadGeo, ringMat);
      ring.position.y = 0.25;
      ring.renderOrder = 12;
      group.add(ring);

      const chevMat = new THREE.MeshBasicMaterial({
        color: 0x38ff80,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const chev = new THREE.Mesh(chevGeo, chevMat);
      chev.position.y = 1.6;
      chev.renderOrder = 12;
      group.add(chev);

      this._overlayGroup.add(group);
      this._cmdMarkers.push({
        group,
        ring,
        ringMat,
        chev,
        chevMat,
        active: false,
        age: 0,
        duration: 0.85,
        kind: 'move',
      });
    }
  }

  spawnCommandMarker(x, z, kind = 'move') {
    let slot = this._cmdMarkers.find((m) => !m.active);
    if (!slot) {
      slot = this._cmdMarkers.reduce((a, b) => (a.age > b.age ? a : b));
    }
    const y = this.map?.heightAt ? this.map.heightAt(x, z) : 0;

    let colorHex = 0x38ff80;
    if (kind === 'attack' || kind === 'attackMove' || kind === 'forceFire') colorHex = 0xff3444;
    else if (kind === 'reverse') colorHex = 0x38e4ff;
    else if (kind === 'capture' || kind === 'repair' || kind === 'garrison' || kind === 'harvest' || kind === 'commandeer') {
      colorHex = 0xffbe30;
    }

    slot.active = true;
    slot.age = 0;
    slot.duration = kind === 'attack' ? 0.95 : 0.8;
    slot.kind = kind;
    slot.group.position.set(x, y, z);
    slot.group.visible = true;
    slot.ringMat.uniforms.uColor.value.setHex(colorHex);
    slot.chevMat.color.setHex(colorHex);
  }

  _updateFogTexture(dt, state) {
    if (!this._fogMesh) return;
    const enabled = !!state?.fogEnabled;
    this._fogMesh.visible = enabled;
    if (!enabled || !state?.fog) return;

    this._fogUpdateAccum += dt;
    if (this._fogUpdateAccum < 1 / 30) return;
    const step = Math.min(0.15, this._fogUpdateAccum);
    this._fogUpdateAccum = 0;

    const fog = state.fog;
    const smooth = this._fogSmooth;
    const pixels = this._fogPixels;
    const alpha = 1 - Math.exp(-8.5 * step);
    const len = Math.min(fog.length, smooth.length);

    for (let i = 0; i < len; i++) {
      const target = fog[i];
      const next = smooth[i] + (target - smooth[i]) * alpha;
      smooth[i] = next;
      const v = clamp(Math.round((next / 2) * 255), 0, 255);
      const o = i * 4;
      pixels[o] = v;
      pixels[o + 1] = v;
      pixels[o + 2] = v;
      pixels[o + 3] = 255;
    }
    this._fogTex.needsUpdate = true;
  }

  _updateTacticalOverlays(dt, state, overlayState = {}) {
    const t = this._time;
    const playerTeam = state?.playerTeam ?? 0;
    const teamObj = state?.teams?.[playerTeam];
    const theme = FACTION_THEME[teamObj?.faction || 'gdi'] || FACTION_THEME.gdi;
    const heightAt = (x, z) => (this.map?.heightAt ? this.map.heightAt(x, z) : 0);

    // 1. Glowing Build Radius Rings when placing a building
    const placing = state?.placingBuilding;
    let ringIdx = 0;
    if (placing && state?.buildings) {
      const hubs = state.buildings.filter(
        (b) => !b.dead && b.team === playerTeam && b.buildRadius > 0 && (b.constructProg === undefined || b.constructProg >= 0.99)
      );
      hubs.sort((a, b) => b.buildRadius - a.buildRadius);
      const shown = [];
      for (let i = 0; i < hubs.length && ringIdx < MAX_BUILD_RINGS; i++) {
        const b = hubs[i];
        // Skip rings completely contained inside an already-drawn larger build hub
        const nested = shown.some((o) => Math.hypot(b.x - o.x, b.z - o.z) + b.buildRadius <= o.buildRadius + 2.5);
        if (nested) continue;
        shown.push(b);

        const mesh = this._buildRings[ringIdx++];
        mesh.visible = true;
        mesh.position.set(b.x, heightAt(b.x, b.z) + 0.36, b.z);
        mesh.scale.set(b.buildRadius, 1, b.buildRadius);
        mesh.material.uniforms.uColor.value.setHex(theme.glow);
        mesh.material.uniforms.uAlpha.value = (b.type === 'cyard' || b.type === 'crane' || b.type === 'outpost') ? 0.68 : 0.42;
        mesh.material.uniforms.uTime.value = t;
      }
    }
    for (let i = ringIdx; i < MAX_BUILD_RINGS; i++) {
      this._buildRings[i].visible = false;
    }

    // 2. Placement Preview Pad OR Support Power / Superweapon Target Ring
    const hover = overlayState?.hoverWorld;
    if (placing && hover) {
      const spec = getBuildingSpec(placing.type, teamObj?.faction || 'gdi');
      const r = (spec?.radius || 3.2) * 1.15;
      this._placePad.visible = true;
      this._placePad.position.set(hover.x, heightAt(hover.x, hover.z) + 0.42, hover.z);
      this._placePad.scale.set(r, 1, r);
      this._placePadMat.uniforms.uColor.value.setHex(overlayState.hoverValid ? 0x2aff7c : 0xff3040);
      this._placePadMat.uniforms.uTime.value = t;
    } else if (hover && state?.commandMode && (state.commandMode === 'superweapon' || state.commandMode.startsWith('power:'))) {
      let r = 18;
      let col = theme.glow;
      if (state.commandMode === 'superweapon') {
        r = 20;
        col = teamObj?.faction === 'nod' ? 0x66ff44 : 0x4cc3ff;
      } else {
        const pid = state.commandMode.slice(6);
        const pSpec = POWERS[pid];
        if (pSpec) {
          r = pSpec.radius || 14;
          col = new THREE.Color(pSpec.color).getHex();
        }
      }
      this._placePad.visible = true;
      this._placePad.position.set(hover.x, heightAt(hover.x, hover.z) + 0.45, hover.z);
      this._placePad.scale.set(r, 1, r);
      this._placePadMat.uniforms.uColor.value.setHex(col);
      this._placePadMat.uniforms.uTime.value = t * 1.4;
    } else {
      this._placePad.visible = false;
    }

    // 3. Formation-Drag Facing Arrow & Unit Lineup Pips
    const fd = overlayState?.formationDrag;
    if (fd && Number.isFinite(fd.x) && Number.isFinite(fd.z)) {
      const fy = heightAt(fd.x, fd.z) + 0.48;
      this._formationGroup.visible = true;
      this._formationArrow.position.set(fd.x, fy, fd.z);
      this._formationArrow.rotation.y = fd.yaw || 0;

      const count = clamp(fd.count || 1, 1, MAX_FORMATION_PIPS);
      const spacing = 2.6;
      const rightX = Math.cos(fd.yaw || 0);
      const rightZ = -Math.sin(fd.yaw || 0);
      const fwdX = Math.sin(fd.yaw || 0);
      const fwdZ = Math.cos(fd.yaw || 0);
      const cols = Math.min(count, 6);

      for (let i = 0; i < MAX_FORMATION_PIPS; i++) {
        const pip = this._formationPips[i];
        if (i < count) {
          const row = Math.floor(i / cols);
          const col = i % cols;
          const rowCount = Math.min(cols, count - row * cols);
          const ox = (col - (rowCount - 1) * 0.5) * spacing;
          const oz = -row * spacing;
          const px = fd.x + rightX * ox + fwdX * oz;
          const pz = fd.z + rightZ * ox + fwdZ * oz;
          pip.visible = true;
          pip.position.set(px, heightAt(px, pz) + 0.4, pz);
        } else {
          pip.visible = false;
        }
      }
    } else {
      this._formationGroup.visible = false;
    }

    // 4. Rally Point Dashed Lines for Selected Production Buildings
    let rallyIdx = 0;
    const selSet = state?.selection?.length ? new Set(state.selection) : null;
    if (selSet && state?.buildings) {
      for (let i = 0; i < state.buildings.length && rallyIdx < MAX_RALLY_LINES; i++) {
        const b = state.buildings[i];
        if (b.dead || b.team !== playerTeam || !b.spec?.produces || !selSet.has(b.id)) continue;
        if (!Number.isFinite(b.rallyX) || !Number.isFinite(b.rallyZ)) continue;

        const rItem = this._rallyLines[rallyIdx++];
        const by = heightAt(b.x, b.z) + 0.65;
        const ry = heightAt(b.rallyX, b.rallyZ) + 0.4;
        const posAttr = rItem.line.geometry.attributes.position;
        posAttr.setXYZ(0, b.x, by, b.z);
        posAttr.setXYZ(1, b.rallyX, ry, b.rallyZ);
        posAttr.needsUpdate = true;
        rItem.line.computeLineDistances();
        rItem.line.visible = true;
        rItem.lineMat.color.setHex(theme.glow);

        rItem.beacon.visible = true;
        rItem.beacon.position.set(b.rallyX, ry - 0.15, b.rallyZ);
        rItem.beacon.rotation.y = t * 1.4;
        rItem.ringMat.color.setHex(theme.glow);
        rItem.bannerMat.color.setHex(theme.teamHex);
      }
    }
    for (let i = rallyIdx; i < MAX_RALLY_LINES; i++) {
      this._rallyLines[i].line.visible = false;
      this._rallyLines[i].beacon.visible = false;
    }

    // 5. Command Markers Animation
    for (let i = 0; i < this._cmdMarkers.length; i++) {
      const m = this._cmdMarkers[i];
      if (!m.active) continue;
      m.age += dt;
      if (m.age >= m.duration) {
        m.active = false;
        m.group.visible = false;
        continue;
      }
      const p = m.age / m.duration;
      const fade = 1 - Math.pow(p, 1.8);
      m.ringMat.uniforms.uTime.value = t;
      m.ringMat.uniforms.uAlpha.value = fade;

      const isAttack = m.kind === 'attack' || m.kind === 'attackMove' || m.kind === 'forceFire';
      const ringScale = isAttack ? lerp(2.8, 0.85, p) : lerp(0.55, 2.35, Math.sqrt(p));
      m.ring.scale.set(ringScale, 1, ringScale);

      m.chev.position.y = lerp(2.1, 0.55, p) + Math.sin(p * Math.PI * 3) * 0.15;
      m.chev.rotation.y = t * (isAttack ? 5.5 : 2.8);
      m.chevMat.opacity = fade * 0.95;
    }
  }

  update(dt, state, overlayState = {}) {
    const step = Math.min(dt, 0.1);
    this._time += step;

    if (this._terrainUniforms) this._terrainUniforms.uTime.value = this._time;
    if (this._waterUniforms) this._waterUniforms.uTime.value = this._time;
    if (this._fogUniforms) this._fogUniforms.uTime.value = this._time;

    if (this._scarDirty) {
      this._scarTex.needsUpdate = true;
      this._scarDirty = false;
    }

    this._updateFogTexture(step, state);
    this._updateTacticalOverlays(step, state, overlayState);
  }

  dispose() {
    for (const unsub of this._unsubs) unsub();
    this._unsubs.length = 0;
    this._clearMapMeshes();
    this._scarTex.dispose();
    this._fogTex.dispose();
    this._fallbackAlbedo.dispose();
    this._fallbackNormal.dispose();
    for (const set of this._pbrCache.values()) {
      set.albedo.dispose();
      set.normal.dispose();
    }
    this._pbrCache.clear();
    this.scene.remove(this.root);
    this.scene.remove(this._overlayGroup);
  }
}
