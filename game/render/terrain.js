// ============================================================================
// TIBERIUM WATCH V2 — Next-Gen Multi-Layer PBR Terrain, Water, Fog & Overlays
// ============================================================================
import * as THREE from '../../vendor/three.module.min.js';
import { FACTION_THEME, GRID_RES, MAP_HALF, MAP_SIZE } from '../core/constants.js';
import { MAPS, POWERS, getBuildingSpec } from '../core/factions.js';
import { clamp, fbm2, lerp } from '../core/math.js';

const TERRAIN_SEGS = 128;
const SCAR_SIZE = 1024;
const SCAR_UPLOAD_INTERVAL = 0.20; // Max 5 Hz crisp 1024x1024 battle-scar GPU uploads
const FOG_TEX_RES = 90;            // Downsampled 2x2 from 180x180 state.fog
const FOG_UPDATE_INTERVAL = 0.10;  // 10 Hz volumetric fog update
const MAX_BUILD_RINGS = 20;
const MAX_RALLY_LINES = 6;
const MAX_CMD_MARKERS = 16;
const MAX_FORMATION_PIPS = 16;
const MAX_EMBER_DECALS = 24;

// GPU-Driven Atmospheric Dust Motes, Embers & Tiberium Spores (0 CPU per frame!)
const ATMOS_VERT = /* glsl */ `
  attribute vec3 aSeed; // x = phase, y = speed, z = kind (0=dust, 1=spore, 2=ember)
  uniform float uTime;
  uniform vec3 uCamCenter;
  uniform float uWind;
  varying float vKind;
  varying float vAlpha;

  void main() {
    vKind = aSeed.z;
    vec3 p = position;
    float t = uTime * (0.45 + aSeed.y * 0.55) * (1.0 + uWind * 1.4);
    // Wrap endlessly inside a 110x18x110 box centered around the camera target
    vec3 rel = p;
    rel.x = mod(p.x + t * (2.6 + uWind * 5.0) - uCamCenter.x + 55.0, 110.0) - 55.0;
    rel.z = mod(p.z + t * (1.1 + uWind * 2.4) - uCamCenter.z + 55.0, 110.0) - 55.0;
    rel.y = mod(p.y + (aSeed.z > 0.5 ? t * 0.85 : sin(t * 0.7 + aSeed.x) * 0.9), 18.0) + 0.6;
    vec3 wp = vec3(uCamCenter.x + rel.x, rel.y, uCamCenter.z + rel.z);

    vec4 mvPos = modelViewMatrix * vec4(wp, 1.0);
    float dist = max(8.0, -mvPos.z);
    float edgeFade = (1.0 - smoothstep(38.0, 54.0, length(rel.xz))) * smoothstep(0.4, 2.2, rel.y) * (1.0 - smoothstep(14.0, 18.5, rel.y));
    float twinkle = 0.55 + 0.45 * sin(uTime * (1.8 + aSeed.y * 2.5) + aSeed.x * 6.28);
    vAlpha = edgeFade * twinkle * (aSeed.z > 1.5 ? 0.85 : aSeed.z > 0.5 ? 0.65 : 0.42);

    float baseSize = aSeed.z > 1.5 ? 115.0 : aSeed.z > 0.5 ? 135.0 : 95.0;
    gl_PointSize = clamp(baseSize / dist, 1.5, 9.5);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const ATMOS_FRAG = /* glsl */ `
  uniform vec3 uDustColor;
  varying float vKind;
  varying float vAlpha;

  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(c, c);
    if (r2 > 1.0) discard;
    float soft = pow(1.0 - r2, 2.0);
    vec3 col = uDustColor;
    if (vKind > 1.5) {
      col = vec3(2.4, 1.15, 0.35); // HDR glowing ember spark
    } else if (vKind > 0.5) {
      col = vec3(0.32, 1.85, 0.92); // HDR drifting Tiberium spore
    }
    gl_FragColor = vec4(col, soft * vAlpha);
  }
`;

// Fading Hot Crater & Beam/Flame Ember Shader (cracked molten glow cooling to ash)
const EMBER_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const EMBER_FRAG = /* glsl */ `
  uniform float uLife;    // 1.0 (fresh hot) -> 0.0 (cooled)
  uniform float uTime;
  uniform float uSeed;
  uniform float uIsBeam;  // 0.0 = crater ember bowl, 1.0 = directional laser/obelisk/flame streak

  varying vec2 vUv;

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
    vec2 p = vUv;
    float r = length(p);
    if (r > 1.0) discard;

    float heat = clamp(uLife, 0.0, 1.0);
    float flicker = 0.84 + 0.16 * sin(uTime * 11.0 + uSeed * 6.28 + r * 5.0);

    float mask;
    if (uIsBeam > 0.5) {
      // Directional molten gouge core along local Y axis
      float coreLine = exp(-abs(p.x) * 6.5) * smoothstep(1.0, 0.15, abs(p.y));
      float n = noise2(p * 5.5 + vec2(uSeed * 7.0, uTime * 0.6));
      mask = coreLine * (0.65 + 0.55 * n);
    } else {
      // Cracked radial molten magma fissures inside crater center
      float ang = atan(p.y, p.x);
      float crack = abs(sin(ang * 5.0 + noise2(p * 4.0 + uSeed * 5.0) * 3.2));
      float fissures = pow(1.0 - crack, 3.2) * (1.0 - smoothstep(0.18, 0.92, r));
      float core = pow(max(0.0, 1.0 - r * 1.25), 2.2);
      float n = noise2(p * 6.0 + vec2(uSeed * 9.0, -uSeed * 4.0));
      mask = (core * 0.85 + fissures * 0.95) * (0.55 + 0.45 * n);
    }

    float intensity = mask * pow(heat, 1.35) * flicker;
    if (intensity < 0.015) discard;

    // HDR molten glow (triggers selective bloom on fresh impact!)
    vec3 coolCol = vec3(0.85, 0.14, 0.02);
    vec3 hotCol = vec3(2.45, 0.95, 0.22);
    vec3 col = mix(coolCol, hotCol, clamp(heat * 1.15 * (0.55 + mask * 0.65), 0.0, 1.0));
    gl_FragColor = vec4(col, clamp(intensity * 0.95, 0.0, 0.95));
  }
`;

// Photorealistic Flowing River Water Shader with Fresnel Sky Reflection, HDR Sun Glints & Sandy Shallows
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

  float waveHeight(vec2 p, float t) {
    vec2 flow = vec2(t * 0.22, t * 0.68);
    float h = 0.0;
    h += noise2(p * 0.38 + flow) * 0.50;
    h += noise2(p * 0.78 - vec2(t * 0.34, -t * 0.54)) * 0.30;
    h += noise2(p * 1.65 + vec2(t * 0.52, t * 0.92)) * 0.20;
    return h;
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

    // Finite-difference micro-wave surface normal for razor-crisp water ripples
    float eps = 0.18;
    float hc = waveHeight(p, uTime);
    float hx = waveHeight(p + vec2(eps, 0.0), uTime);
    float hz = waveHeight(p + vec2(0.0, eps), uTime);
    vec3 N = normalize(vec3((hc - hx) * 1.35, 1.0, (hc - hz) * 1.35));

    // Drifting cloud shadow synced with terrain clouds
    float cloudN = noise2(p * 0.017 + vec2(uTime * 0.042, uTime * 0.022));
    float cloudShadow = mix(0.76, 1.05, smoothstep(0.30, 0.76, cloudN));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);

    // Crisp Fresnel reflection + HDR solar glints (softly blooms!)
    float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.6);
    float tightSpec = pow(max(0.0, dot(N, H)), 180.0) * 3.8;
    float broadSpec = pow(max(0.0, dot(N, H)), 26.0) * 0.42;

    // Realistic shallow amber riverbed -> teal midwater -> deep slate channel
    vec3 bedCol = vec3(0.46, 0.38, 0.25);
    vec3 shallowCol = mix(bedCol, uWaterColor * vec3(1.15, 1.45, 1.38), smoothstep(0.04, 0.65, depth));
    vec3 deepCol = uWaterColor * vec3(0.32, 0.46, 0.54);
    float depthT = clamp(depth / 2.2, 0.0, 1.0);
    vec3 col = mix(shallowCol, deepCol, smoothstep(0.0, 1.0, depthT));

    // Subtle sunlit underwater caustics ONLY in shallow banks (natural, not neon!)
    float caustic = pow(clamp(1.0 - abs(hc - 0.5) * 4.2, 0.0, 1.0), 3.2);
    col += uSunColor * caustic * (1.0 - depthT) * 0.24;

    // Sky reflection + drifting cloud light modulation + HDR solar sparkle
    vec3 skyRefl = mix(uSkyHorizon * 0.85, vec3(0.42, 0.56, 0.72), 0.35);
    col = mix(col * cloudShadow, skyRefl, clamp(fresnel * 0.78 + 0.08, 0.0, 0.82));
    col += uSunColor * (tightSpec + broadSpec) * cloudShadow;

    // Crisp organic riverbank whitewater foam
    float shoreBand = 1.0 - smoothstep(0.03, 0.52, depth);
    float foamNoise = noise2(p * 1.4 - vec2(0.0, uTime * 0.85));
    float foamWave = sin(depth * 22.0 - uTime * 3.2 + hc * 7.0) * 0.5 + 0.5;
    float foam = shoreBand * smoothstep(0.28, 0.78, foamNoise * 0.65 + foamWave * 0.55) * inMap;
    col = mix(col, vec3(0.92, 0.94, 0.92), clamp(foam * 0.78, 0.0, 0.85));

    float alpha = clamp(0.42 + smoothstep(0.0, 0.55, depth) * 0.52 + foam * 0.32, 0.0, 0.96);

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

    // Dynamic 512x512 Battle-Scar Decal CanvasTexture (4x less GPU upload bandwidth)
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
    this._scarUploadAccum = SCAR_UPLOAD_INTERVAL;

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
    this._roadDataTex = null;

    // Fog of war smooth texture buffer (90x90 downsampled 2x2 from 180x180 state.fog)
    this._fogSmooth = new Float32Array(FOG_TEX_RES * FOG_TEX_RES);
    this._fogPixels = new Uint8Array(FOG_TEX_RES * FOG_TEX_RES * 4);
    this._fogTex = new THREE.DataTexture(this._fogPixels, FOG_TEX_RES, FOG_TEX_RES, THREE.RGBAFormat);
    this._fogTex.flipY = false;
    this._fogTex.magFilter = THREE.LinearFilter;
    this._fogTex.minFilter = THREE.LinearFilter;
    this._fogTex.wrapS = THREE.ClampToEdgeWrapping;
    this._fogTex.wrapT = THREE.ClampToEdgeWrapping;
    this._fogUpdateAccum = FOG_UPDATE_INTERVAL;

    // Build reusable tactical overlay pools, fading hot ember decals & GPU atmospheric dust/spores
    this._initTacticalOverlays();
    this._initEmberPool();
    this._initAtmosphereParticles();

    // Subscribe to EventBus decals, weapon directional scorches & command markers
    this._unsubs = [];
    if (this.bus) {
      this._unsubs.push(
        this.bus.on('scar:decal', (p) => {
          if (!p) return;
          this.stampScar(p.kind || 'crater', p.x, p.z, p.radius || 2.5, p.yaw || 0);
        }),
        this.bus.on('weapon:fired', (ev) => {
          if (!ev || !Number.isFinite(ev.tx) || !Number.isFinite(ev.tz)) return;
          const wpn = ev.wpn;
          if (wpn !== 'obelisk' && wpn !== 'laser' && wpn !== 'flame' && wpn !== 'epic') return;
          const dx = ev.tx - (ev.sx ?? ev.tx);
          const dz = ev.tz - (ev.sz ?? ev.tz);
          const beamYaw = Math.hypot(dx, dz) > 0.25 ? Math.atan2(dx, dz) : 0;
          if (wpn === 'obelisk') {
            this.stampScar('obelisk', ev.tx, ev.tz, 3.1, beamYaw);
          } else if (wpn === 'flame') {
            this.stampScar('flame', ev.tx, ev.tz, 2.7, beamYaw);
          } else if (wpn === 'epic') {
            this.stampScar('obelisk', ev.tx, ev.tz, 3.8, beamYaw);
          } else {
            this.stampScar('laser', ev.tx, ev.tz, 1.9, beamYaw);
          }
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
    if (this._roadDataTex) {
      this._roadDataTex.dispose();
      this._roadDataTex = null;
    }
    this._terrainMesh = null;
    this._highwayMesh = null;
    this._skirtMesh = null;
    this._waterMesh = null;
    this._fogMesh = null;
    this._terrainUniforms = null;
    this._waterUniforms = null;
    this._fogUniforms = null;
  }

  _initEmberPool() {
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    quadGeo.rotateX(-Math.PI / 2);
    this._emberGeo = quadGeo;
    this._emberDecals = [];

    for (let i = 0; i < MAX_EMBER_DECALS; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: EMBER_VERT,
        fragmentShader: EMBER_FRAG,
        uniforms: {
          uLife: { value: 0 },
          uTime: { value: 0 },
          uSeed: { value: (i + 1) * 0.371 },
          uIsBeam: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(quadGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 4;
      this._overlayGroup.add(mesh);
      this._emberDecals.push({
        mesh,
        mat,
        active: false,
        age: 0,
        duration: 5.0,
      });
    }
  }

  _initAtmosphereParticles() {
    const COUNT = 320;
    const pos = new Float32Array(COUNT * 3);
    const seed = new Float32Array(COUNT * 3);
    let s = 4219;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3] = (rand() - 0.5) * 110;
      pos[i * 3 + 1] = rand() * 18;
      pos[i * 3 + 2] = (rand() - 0.5) * 110;
      seed[i * 3] = rand();
      seed[i * 3 + 1] = rand();
      const r = rand();
      // 72% sunlit dust motes, 18% drifting glowing Tiberium spores, 10% warm embers
      seed[i * 3 + 2] = r > 0.90 ? 2.0 : r > 0.72 ? 1.0 : 0.0;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
    this._atmosUniforms = {
      uTime: { value: 0 },
      uCamCenter: { value: new THREE.Vector3(0, 0, 0) },
      uWind: { value: 0.25 },
      uDustColor: { value: new THREE.Color(0xf4d8a4) },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: ATMOS_VERT,
      fragmentShader: ATMOS_FRAG,
      uniforms: this._atmosUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 14;
    this._overlayGroup.add(pts);
    this._atmosPoints = pts;
  }

  _spawnEmberGlow(x, z, radius, duration = 5.2, yaw = 0, isBeam = false) {
    if (!this._emberDecals || this._emberDecals.length === 0) return;
    let slot = this._emberDecals.find((e) => !e.active);
    if (!slot) {
      slot = this._emberDecals.reduce((a, b) => (a.age / a.duration > b.age / b.duration ? a : b));
    }
    const y = this.map?.heightAt ? this.map.heightAt(x, z) : 0;
    slot.active = true;
    slot.age = 0;
    slot.duration = duration;
    slot.mesh.visible = true;
    slot.mesh.position.set(x, y + 0.12, z);
    slot.mesh.rotation.set(0, yaw, 0);
    if (isBeam) {
      slot.mesh.scale.set(radius * 0.55, 1, radius * 1.45);
    } else {
      slot.mesh.scale.set(radius, 1, radius);
    }
    slot.mat.uniforms.uLife.value = 1.0;
    slot.mat.uniforms.uIsBeam.value = isBeam ? 1.0 : 0.0;
    slot.mat.uniforms.uSeed.value = Math.abs(Math.sin(x * 12.9898 + z * 78.233));
  }

  _updateEmbers(dt) {
    if (!this._emberDecals) return;
    const t = this._time;
    for (let i = 0; i < this._emberDecals.length; i++) {
      const e = this._emberDecals[i];
      if (!e.active) continue;
      e.age += dt;
      if (e.age >= e.duration) {
        e.active = false;
        e.mesh.visible = false;
        continue;
      }
      e.mat.uniforms.uLife.value = clamp(1 - e.age / e.duration, 0, 1);
      e.mat.uniforms.uTime.value = t;
    }
  }

  clearScars() {
    this._scarCtx.clearRect(0, 0, SCAR_SIZE, SCAR_SIZE);
    this._scarTex.needsUpdate = true;
    this._scarDirty = false;
    this._scarUploadAccum = 0;
    if (this._emberDecals) {
      for (const e of this._emberDecals) {
        e.active = false;
        e.mesh.visible = false;
      }
    }
  }

  /**
   * Stamp dynamic battle scars (deep craters w/ rubble & ember fade, defined tank treads,
   * directional laser/flame/obelisk scorch streaks, Tiberium splashes) onto 1024x1024 decal map.
   */
  stampScar(kind, x, z, radius = 2.4, yaw = 0) {
    const u = (x + MAP_HALF) / MAP_SIZE;
    const v = (z + MAP_HALF) / MAP_SIZE;
    if (u < -0.05 || u > 1.05 || v < -0.05 || v > 1.05) return;

    const ctx = this._scarCtx;
    const cx = u * SCAR_SIZE;
    const cy = v * SCAR_SIZE;
    const rPx = Math.max(2.5, (radius / MAP_SIZE) * SCAR_SIZE);
    const seed = x * 1.73 + z * 2.41;

    ctx.save();
    ctx.translate(cx, cy);

    if (kind === 'tread') {
      // Heading (sin(yaw), cos(yaw)) maps to canvas (+X, +Y) via rotate(-yaw)
      ctx.rotate(-yaw);
      const halfSpan = Math.max(2.6, rPx * 0.62);
      const len = Math.max(5.2, rPx * 1.32);
      const width = Math.max(1.8, rPx * 0.34);

      // Subtle displaced dust shoulders along outer track edges
      ctx.fillStyle = 'rgba(72, 60, 44, 0.14)';
      ctx.fillRect(-halfSpan - width * 0.72, -len * 0.5, width * 1.44, len);
      ctx.fillRect(halfSpan - width * 0.72, -len * 0.5, width * 1.44, len);

      // Defined dark compacted dual tank track impressions
      ctx.fillStyle = 'rgba(22, 18, 13, 0.34)';
      ctx.fillRect(-halfSpan - width * 0.5, -len * 0.5, width, len);
      ctx.fillRect(halfSpan - width * 0.5, -len * 0.5, width, len);

      // Crisp individual tread grouser cleat bars across both tracks
      const cleats = 4;
      const cleatH = Math.max(0.7, len / (cleats * 2.2));
      ctx.fillStyle = 'rgba(12, 10, 8, 0.44)';
      for (let i = 0; i < cleats; i++) {
        const ty = -len * 0.42 + (i / (cleats - 1)) * (len * 0.84) - cleatH * 0.5;
        ctx.fillRect(-halfSpan - width * 0.46, ty, width * 0.92, cleatH);
        ctx.fillRect(halfSpan - width * 0.46, ty, width * 0.92, cleatH);
      }
    } else if (kind === 'tib') {
      const grad = ctx.createRadialGradient(0, 0, rPx * 0.08, 0, 0, rPx * 1.2);
      grad.addColorStop(0, 'rgba(38, 238, 126, 0.58)');
      grad.addColorStop(0.5, 'rgba(18, 132, 74, 0.38)');
      grad.addColorStop(1, 'rgba(12, 48, 30, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 1.2, 0, Math.PI * 2);
      ctx.fill();

      // Crystalline mineral vein specks
      ctx.fillStyle = 'rgba(72, 255, 148, 0.42)';
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + seed;
        const distR = rPx * (0.3 + ((i * 37) % 10) * 0.05);
        ctx.beginPath();
        ctx.arc(Math.cos(a) * distR, Math.sin(a) * distR, Math.max(0.8, rPx * 0.09), 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'laser' || kind === 'obelisk' || kind === 'flame' || kind === 'beam' || kind === 'scorch') {
      // Directional elongated scorch streaks for laser, Obelisk, flame & cannon/rocket hits
      const isBeam = kind === 'laser' || kind === 'obelisk' || kind === 'beam';
      const isFlame = kind === 'flame';
      ctx.rotate(-yaw);

      const stretchX = isBeam ? 0.62 : isFlame ? 0.86 : 0.82;
      const stretchY = isBeam ? 1.62 : isFlame ? 1.48 : 1.24;

      ctx.save();
      ctx.scale(stretchX, stretchY);

      // Outer heat-singed / oxidized soot halo
      const haloGrad = ctx.createRadialGradient(0, rPx * 0.14, rPx * 0.1, 0, rPx * 0.14, rPx * 1.25);
      if (isFlame || kind === 'obelisk') {
        haloGrad.addColorStop(0, 'rgba(42, 22, 12, 0.62)');
        haloGrad.addColorStop(0.5, 'rgba(62, 30, 14, 0.34)');
        haloGrad.addColorStop(1, 'rgba(38, 22, 14, 0.0)');
      } else {
        haloGrad.addColorStop(0, 'rgba(18, 15, 12, 0.56)');
        haloGrad.addColorStop(0.55, 'rgba(30, 24, 19, 0.32)');
        haloGrad.addColorStop(1, 'rgba(26, 20, 16, 0.0)');
      }
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(0, rPx * 0.14, rPx * 1.25, 0, Math.PI * 2);
      ctx.fill();

      // Deep carbonized directional burn core
      const coreGrad = ctx.createRadialGradient(0, 0, rPx * 0.04, 0, 0, rPx * 0.88);
      coreGrad.addColorStop(0, 'rgba(7, 6, 6, 0.86)');
      coreGrad.addColorStop(0.45, 'rgba(16, 13, 11, 0.64)');
      coreGrad.addColorStop(0.85, 'rgba(24, 19, 16, 0.24)');
      coreGrad.addColorStop(1, 'rgba(24, 19, 16, 0.0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 0.88, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // Directional streaking soot plumes & thermal gouge lines along beam/flame axis
      const streakCount = isBeam ? 5 : isFlame ? 7 : 4;
      for (let i = 0; i < streakCount; i++) {
        const spread = ((i / Math.max(1, streakCount - 1)) - 0.5) * rPx * (isBeam ? 0.48 : 0.95);
        const startY = -rPx * (0.45 + ((i * 19) % 5) * 0.12);
        const endY = rPx * (1.05 + ((i * 29) % 6) * 0.14);
        ctx.strokeStyle = i === Math.floor(streakCount / 2) && isBeam
          ? 'rgba(5, 4, 4, 0.78)'
          : 'rgba(16, 13, 10, 0.42)';
        ctx.lineWidth = Math.max(0.85, rPx * (isBeam ? 0.11 : 0.14));
        ctx.beginPath();
        ctx.moveTo(spread * 0.45, startY);
        ctx.lineTo(spread, endY);
        ctx.stroke();
      }

      // Superheated molten center slit + subtle hot ember fade for laser/obelisk/flame hits
      if (isBeam || isFlame) {
        ctx.strokeStyle = isBeam ? 'rgba(95, 42, 18, 0.42)' : 'rgba(84, 38, 16, 0.34)';
        ctx.lineWidth = Math.max(0.8, rPx * 0.08);
        ctx.beginPath();
        ctx.moveTo(0, -rPx * 0.55);
        ctx.lineTo(0, rPx * 0.95);
        ctx.stroke();
        this._spawnEmberGlow(x, z, Math.max(1.2, radius * 0.62), isFlame ? 3.2 : 2.3, yaw, isBeam);
      }
    } else {
      // 'crater' — deep sculpted blast crater: ejecta rim + faux-3D bowl shading + charred soot ring + cracked rubble + hot ember fade
      // 1. Wide outer blasted dust / ejecta apron
      const apronGrad = ctx.createRadialGradient(0, 0, rPx * 0.45, 0, 0, rPx * 1.48);
      apronGrad.addColorStop(0, 'rgba(64, 54, 42, 0.0)');
      apronGrad.addColorStop(0.42, 'rgba(104, 90, 72, 0.42)');
      apronGrad.addColorStop(0.75, 'rgba(72, 60, 48, 0.24)');
      apronGrad.addColorStop(1, 'rgba(58, 48, 38, 0.0)');
      ctx.fillStyle = apronGrad;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 1.48, 0, Math.PI * 2);
      ctx.fill();

      // 2. Faux-3D directional bowl lighting (sunlit inner/outer earthen rim vs deep recessed shadow wall)
      const rimHi = ctx.createRadialGradient(rPx * 0.2, -rPx * 0.2, rPx * 0.32, rPx * 0.14, -rPx * 0.14, rPx * 1.12);
      rimHi.addColorStop(0, 'rgba(155, 138, 114, 0.0)');
      rimHi.addColorStop(0.68, 'rgba(148, 132, 108, 0.34)');
      rimHi.addColorStop(1, 'rgba(120, 104, 86, 0.0)');
      ctx.fillStyle = rimHi;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 1.15, 0, Math.PI * 2);
      ctx.fill();

      // 3. Charred radial soot ring
      const sootGrad = ctx.createRadialGradient(0, 0, rPx * 0.22, 0, 0, rPx * 1.28);
      sootGrad.addColorStop(0, 'rgba(12, 10, 9, 0.72)');
      sootGrad.addColorStop(0.55, 'rgba(20, 17, 14, 0.64)');
      sootGrad.addColorStop(0.82, 'rgba(26, 22, 18, 0.28)');
      sootGrad.addColorStop(1, 'rgba(26, 22, 18, 0.0)');
      ctx.fillStyle = sootGrad;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 1.28, 0, Math.PI * 2);
      ctx.fill();

      // 4. Deep shadowed recessed pit core (offset slightly to amplify depth)
      const pitGrad = ctx.createRadialGradient(-rPx * 0.12, rPx * 0.12, rPx * 0.04, 0, 0, rPx * 0.82);
      pitGrad.addColorStop(0, 'rgba(5, 4, 4, 0.94)');
      pitGrad.addColorStop(0.5, 'rgba(14, 12, 10, 0.82)');
      pitGrad.addColorStop(0.84, 'rgba(30, 25, 20, 0.38)');
      pitGrad.addColorStop(1, 'rgba(30, 25, 20, 0.0)');
      ctx.fillStyle = pitGrad;
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 0.82, 0, Math.PI * 2);
      ctx.fill();

      // 5. Jagged radiating blast soot streaks around crater rim
      const rays = 11;
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2 + seed + Math.sin(i * 2.7 + seed) * 0.22;
        const rayLen = rPx * (0.95 + ((i * 17) % 5) * 0.14);
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(14, 11, 9, 0.44)' : 'rgba(28, 22, 17, 0.32)';
        ctx.lineWidth = Math.max(0.9, rPx * (0.09 + (i % 3) * 0.03));
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * rPx * 0.22, Math.sin(a) * rPx * 0.22);
        ctx.lineTo(Math.cos(a) * rayLen, Math.sin(a) * rayLen);
        ctx.stroke();
      }

      // 6. Cracked fracture lines & blasted angular rubble fragments inside crater center
      ctx.strokeStyle = 'rgba(4, 3, 3, 0.78)';
      ctx.lineWidth = Math.max(0.75, rPx * 0.065);
      const cracks = 6;
      for (let i = 0; i < cracks; i++) {
        const a = (i / cracks) * Math.PI * 2 + seed * 1.4;
        const midR = rPx * 0.36;
        const endR = rPx * (0.62 + (i % 2) * 0.16);
        const bend = a + (i % 2 === 0 ? 0.24 : -0.22);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * midR, Math.sin(a) * midR);
        ctx.lineTo(Math.cos(bend) * endR, Math.sin(bend) * endR);
        ctx.stroke();
      }

      // Blasted rubble pebbles inside crater bowl & rim
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + seed * 2.1;
        const distR = rPx * (0.18 + ((i * 23) % 10) * 0.075);
        const sz = Math.max(0.8, rPx * (0.07 + (i % 3) * 0.035));
        ctx.fillStyle = i % 3 === 0 ? 'rgba(84, 76, 66, 0.65)' : 'rgba(34, 30, 26, 0.75)';
        ctx.fillRect(Math.cos(a) * distR - sz * 0.5, Math.sin(a) * distR - sz * 0.5, sz, sz * 0.8);
      }

      // Subtle warm residual ember glow inside crater center that cools & fades over ~5.2s
      this._spawnEmberGlow(x, z, Math.max(1.1, radius * 0.68), 5.2, 0, false);
    }

    ctx.restore();
    this._scarDirty = true;
  }

  /**
   * Build 362x362 Road Geometry DataTexture from splat asphalt channel:
   *   R = exact Euclidean distance from road edge (0..6m normalized)
   *   G = crisp road centerline mask (suppressed at wide junctions/plazas)
   *   B = cos(2 * roadTangentAngle) * 0.5 + 0.5  (bilinear-safe sign-invariant tangent!)
   *   A = sin(2 * roadTangentAngle) * 0.5 + 0.5
   */
  _buildRoadDataTexture(splatSrc, V) {
    const N = V * V;
    const INF = 1e7;
    const Z_INF = 1e12;
    const grid = new Float32Array(N);

    for (let i = 0; i < N; i++) {
      grid[i] = splatSrc[i * 4 + 2] >= 92 ? INF : 0;
    }

    // Exact separable 1D parabolic Euclidean distance transform (Felzenszwalb-Huttenlocher)
    const fBuf = new Float32Array(V);
    const dBuf = new Float32Array(V);
    const vBuf = new Int32Array(V);
    const zBuf = new Float32Array(V + 1);
    const tmp = new Float32Array(N);

    const edt1d = (n) => {
      let k = 0;
      vBuf[0] = 0;
      zBuf[0] = -Z_INF;
      zBuf[1] = Z_INF;
      for (let q = 1; q < n; q++) {
        let s = ((fBuf[q] + q * q) - (fBuf[vBuf[k]] + vBuf[k] * vBuf[k])) / (2 * (q - vBuf[k]));
        while (k > 0 && s <= zBuf[k]) {
          k--;
          s = ((fBuf[q] + q * q) - (fBuf[vBuf[k]] + vBuf[k] * vBuf[k])) / (2 * (q - vBuf[k]));
        }
        k++;
        vBuf[k] = q;
        zBuf[k] = s;
        zBuf[k + 1] = Z_INF;
      }
      k = 0;
      for (let q = 0; q < n; q++) {
        while (zBuf[k + 1] < q) k++;
        const dq = q - vBuf[k];
        dBuf[q] = dq * dq + fBuf[vBuf[k]];
      }
    };

    // Pass 1: columns
    for (let x = 0; x < V; x++) {
      for (let z = 0; z < V; z++) fBuf[z] = grid[z * V + x];
      edt1d(V);
      for (let z = 0; z < V; z++) tmp[z * V + x] = dBuf[z];
    }
    // Pass 2: rows
    const dEdge = new Float32Array(N);
    for (let z = 0; z < V; z++) {
      const row = z * V;
      for (let x = 0; x < V; x++) fBuf[x] = tmp[row + x];
      edt1d(V);
      for (let x = 0; x < V; x++) {
        const d2 = dBuf[x];
        dEdge[row + x] = d2 < INF * 0.5 ? Math.sqrt(d2) : 0;
      }
    }

    // Light 3x3 Gaussian smooth of distance field for silky gradients
    const dSmooth = new Float32Array(N);
    for (let z = 1; z < V - 1; z++) {
      for (let x = 1; x < V - 1; x++) {
        const i = z * V + x;
        dSmooth[i] =
          (dEdge[i] * 4 +
            (dEdge[i - 1] + dEdge[i + 1] + dEdge[i - V] + dEdge[i + V]) * 2 +
            (dEdge[i - V - 1] + dEdge[i - V + 1] + dEdge[i + V - 1] + dEdge[i + V + 1])) /
          16;
      }
    }

    // Sobel gradients of dSmooth
    const gxArr = new Float32Array(N);
    const gzArr = new Float32Array(N);
    for (let z = 1; z < V - 1; z++) {
      for (let x = 1; x < V - 1; x++) {
        const i = z * V + x;
        gxArr[i] =
          (dSmooth[i - V + 1] + 2 * dSmooth[i + 1] + dSmooth[i + V + 1]) -
          (dSmooth[i - V - 1] + 2 * dSmooth[i - 1] + dSmooth[i + V - 1]);
        gzArr[i] =
          (dSmooth[i + V - 1] + 2 * dSmooth[i + V] + dSmooth[i + V + 1]) -
          (dSmooth[i - V - 1] + 2 * dSmooth[i - V] + dSmooth[i - V + 1]);
      }
    }

    // 5x5 Structure Tensor -> noise-free across-road normal (nx, nz) & double-angle tangent (cos2T, sin2T)
    const nxArr = new Float32Array(N);
    const nzArr = new Float32Array(N);
    const cos2T = new Float32Array(N);
    const sin2T = new Float32Array(N);
    for (let z = 2; z < V - 2; z++) {
      for (let x = 2; x < V - 2; x++) {
        const i = z * V + x;
        if (dSmooth[i] < 0.05) continue;
        let jxx = 0;
        let jzz = 0;
        let jxz = 0;
        for (let dz = -2; dz <= 2; dz++) {
          const row = (z + dz) * V;
          for (let dx = -2; dx <= 2; dx++) {
            const k = row + x + dx;
            const gx = gxArr[k];
            const gz = gzArr[k];
            jxx += gx * gx;
            jzz += gz * gz;
            jxz += gx * gz;
          }
        }
        const thetaN = 0.5 * Math.atan2(2 * jxz, jxx - jzz);
        nxArr[i] = Math.cos(thetaN);
        nzArr[i] = Math.sin(thetaN);
        // Tangent is thetaN + PI/2 -> 2 * thetaT = 2 * thetaN + PI -> (-cos(2*thetaN), -sin(2*thetaN))
        cos2T[i] = -Math.cos(2 * thetaN);
        sin2T[i] = -Math.sin(2 * thetaN);
      }
    }

    const sampleBilin = (arr, fx, fz) => {
      const cx = clamp(fx, 0, V - 1.001);
      const cz = clamp(fz, 0, V - 1.001);
      const x0 = Math.floor(cx);
      const z0 = Math.floor(cz);
      const tx = cx - x0;
      const tz = cz - z0;
      const i00 = z0 * V + x0;
      return lerp(
        lerp(arr[i00], arr[i00 + 1], tx),
        lerp(arr[i00 + V], arr[i00 + V + 1], tx),
        tz
      );
    };

    const smoothstep = (e0, e1, v) => {
      const t = clamp((v - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    // Pack crisp 2x resolution (362x362) Road DataTexture
    const RSIZE = V * 2;
    const roadPixels = new Uint8Array(RSIZE * RSIZE * 4);
    for (let rz = 0; rz < RSIZE; rz++) {
      const fz = (rz / (RSIZE - 1)) * (V - 1);
      const iz = clamp(Math.round(fz), 0, V - 1);
      for (let rx = 0; rx < RSIZE; rx++) {
        const fx = (rx / (RSIZE - 1)) * (V - 1);
        const ix = clamp(Math.round(fx), 0, V - 1);
        const idx = iz * V + ix;
        const dHere = sampleBilin(dSmooth, fx, fz);

        let centerMask = 0;
        if (dHere > 1.35) {
          const nx = nxArr[idx];
          const nz = nzArr[idx];
          if (nx * nx + nz * nz > 0.25) {
            const step = 1.65;
            const dPlus = sampleBilin(dSmooth, fx + nx * step, fz + nz * step);
            const dMinus = sampleBilin(dSmooth, fx - nx * step, fz - nz * step);
            const distFromCenter = Math.abs(dPlus - dMinus) * 0.5;
            const ridge = dHere - 0.5 * (dPlus + dMinus);
            const corridor = smoothstep(0.28, 0.72, ridge);
            const widthOk = smoothstep(1.45, 2.15, dHere);
            centerMask = (1 - smoothstep(0.08, 0.34, distFromCenter)) * corridor * widthOk;
          }
        }

        const o = (rz * RSIZE + rx) * 4;
        roadPixels[o] = clamp(Math.round((dHere / 6.0) * 255), 0, 255);
        roadPixels[o + 1] = clamp(Math.round(centerMask * 255), 0, 255);
        roadPixels[o + 2] = clamp(Math.round((cos2T[idx] * 0.5 + 0.5) * 255), 0, 255);
        roadPixels[o + 3] = clamp(Math.round((sin2T[idx] * 0.5 + 0.5) * 255), 0, 255);
      }
    }

    const tex = new THREE.DataTexture(roadPixels, RSIZE, RSIZE, THREE.RGBAFormat);
    tex.flipY = false;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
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

    // 1. Splat DataTexture (RGBA = base, rock, asphalt, concrete) + Road Markings DataTexture
    const splatSrc = map.splat instanceof Uint8Array ? map.splat : new Uint8Array(V * V * 4);
    this._splatTex = new THREE.DataTexture(splatSrc, V, V, THREE.RGBAFormat);
    this._splatTex.flipY = false;
    this._splatTex.magFilter = THREE.LinearFilter;
    this._splatTex.minFilter = THREE.LinearFilter;
    this._splatTex.wrapS = THREE.ClampToEdgeWrapping;
    this._splatTex.wrapT = THREE.ClampToEdgeWrapping;
    this._splatTex.needsUpdate = true;

    this._roadDataTex = this._buildRoadDataTexture(splatSrc, V);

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

    // 3. Full 128x128 Playable Terrain Mesh across both iPad Retina and Desktop
    const geo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, TERRAIN_SEGS, TERRAIN_SEGS);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const sampleTerrainHeight =
      typeof map.rawHeightAt === 'function'
        ? (vx, vz) => map.rawHeightAt(vx, vz)
        : typeof map.heightAt === 'function'
          ? (vx, vz) => map.heightAt(vx, vz)
          : (vx, vz) => {
              if (!map.heights) return 0;
              const fx = clamp(vx + MAP_HALF, 0, GRID_RES - 0.0001);
              const fz = clamp(vz + MAP_HALF, 0, GRID_RES - 0.0001);
              const x0 = Math.floor(fx);
              const z0 = Math.floor(fz);
              const tx = fx - x0;
              const tz = fz - z0;
              const i00 = z0 * V + x0;
              return lerp(
                lerp(map.heights[i00], map.heights[i00 + 1], tx),
                lerp(map.heights[i00 + V], map.heights[i00 + V + 1], tx),
                tz
              );
            };
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      pos.setY(i, sampleTerrainHeight(vx, vz));
    }
    geo.computeVertexNormals();

    // Custom PBR Multi-Layer Splat Material (MeshStandardMaterial + onBeforeCompile)
    const uniforms = {
      uTime: { value: 0 },
      uWaterLevel: { value: waterLevel },
      uSplatMap: { value: this._splatTex },
      uRoadData: { value: this._roadDataTex },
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
          mapSpec.zoneType === 'red' ? 0xb8c4bc : mapSpec.zoneType === 'blue' ? 0xf6f8f4 : 0xfff8eb
        ),
      },
      uIsDesert: { value: mapSpec.zoneType === 'yellow' ? 1.0 : 0.0 },
    };
    this._terrainUniforms = uniforms;

    const terrainMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.90,
      metalness: 0.02,
      envMapIntensity: 0.72,
    });
    terrainMat.customProgramCacheKey = () => 'tw-v3-pbr-splat-terrain-generals';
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
          uniform float uIsDesert;
          uniform sampler2D uSplatMap;
          uniform sampler2D uRoadData;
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

          // Automatic cliff/slope sandstone enhancement using world normal (gentle riverbanks stay sandy on desert!)
          vec3 twWN = normalize(vTwWorldNormal);
          float twSlope = 1.0 - clamp(twWN.y, 0.0, 1.0);
          float twBankKeepSand = uIsDesert * (1.0 - smoothstep(uWaterLevel + 0.2, uWaterLevel + 2.4, vTwWorldPos.y));
          float twCliffBoost = smoothstep(0.18, 0.48, twSlope) * (1.0 - twBankKeepSand * 0.92);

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

          // Sweeping fine-grained wind-rippled Sahara sand UVs + triplanar sandstone cliff UVs
          vec2 uvBase = vTwWorldPos.xz * (uIsDesert > 0.5 ? 0.068 : 0.075);
          vec2 uvRockTop = vTwWorldPos.xz * 0.062;
          vec2 uvRockSide = vec2(vTwWorldPos.x + vTwWorldPos.z, vTwWorldPos.y * 1.35) * 0.072;
          vec2 uvAsph = vTwWorldPos.xz * 0.135;
          vec2 uvConc = vTwWorldPos.xz * 0.125;

          // Smooth organic desert dune light/warmth drift + dusty darker patches (zero tiling!)
          float macroN = twNoise(vTwWorldPos.xz * 0.028) * 0.62 + twNoise(vTwWorldPos.xz * 0.082) * 0.38;

          vec3 colBase = vec3(0.0);
          if (wBase > 0.01 || wAsph > 0.02) {
            colBase = texture2D(uBaseAlbedo, uvBase).rgb * mix(0.86, 1.10, macroN);
            if (uIsDesert > 0.5) {
              float warmPatch = smoothstep(0.24, 0.78, twNoise(vTwWorldPos.xz * 0.048 + vec2(4.1, 8.3)));
              colBase *= mix(vec3(0.92, 0.87, 0.80), vec3(1.06, 1.00, 0.92), warmPatch);
            }
          }

          vec3 colRock = vec3(0.0);
          if (wRock > 0.01) {
            if (twCliffBoost < 0.01) {
              colRock = texture2D(uRockAlbedo, uvRockTop).rgb;
            } else if (twCliffBoost > 0.99) {
              colRock = texture2D(uRockAlbedo, uvRockSide).rgb;
            } else {
              colRock = mix(
                texture2D(uRockAlbedo, uvRockTop).rgb,
                texture2D(uRockAlbedo, uvRockSide).rgb,
                twCliffBoost
              );
            }
            colRock *= mix(0.88, 1.12, macroN);
          }

          vec3 colAsph = vec3(0.0);
          if (wAsph > 0.01) {
            if (uIsDesert > 0.5) {
              // Compacted dusty desert road shoulder underneath the razor-sharp 3D highway ribbon
              colAsph = mix(colBase * 0.78, texture2D(uAsphaltAlbedo, uvAsph).rgb * 0.85, 0.42);
            } else {
              colAsph = texture2D(uAsphaltAlbedo, uvAsph).rgb;
            }
          }

          vec3 colConc = vec3(0.0);
          if (wConc > 0.01) {
            colConc = texture2D(uConcreteAlbedo, uvConc).rgb;
            float padWear = twNoise(vTwWorldPos.xz * 0.24 + vec2(4.2, 1.9));
            float dustDrift = smoothstep(0.46, 0.88, padWear) * 0.36;
            colConc = mix(colConc * mix(0.84, 1.08, macroN), colBase * 0.96, dustDrift);
          }

          // Splat-based highway paint for non-desert maps (desert uses crisp 3D highway ribbons!)
          float twTireWear = 0.0;
          float twShoulderWear = 0.0;
          if (wAsph > 0.02 && uIsDesert < 0.5) {
            vec4 twRd = texture2D(uRoadData, twMapUv);
            float edgeDist = twRd.r * 6.0;
            float centerMask = twRd.g;
            vec2 dAng = twRd.ba * 2.0 - 1.0;
            float angLen = length(dAng);
            float halfAng = angLen > 0.05 ? 0.5 * atan(dAng.y, dAng.x) : -0.7854;
            vec2 roadTan = vec2(cos(halfAng), sin(halfAng));
            float alongRoad = dot(vTwWorldPos.xz, roadTan);

            float paintChip = twNoise(vTwWorldPos.xz * 0.92) * 0.62 + twNoise(vTwWorldPos.xz * 2.75) * 0.38;
            float wearKeep = smoothstep(0.24, 0.62, paintChip);

            twTireWear = smoothstep(0.95, 1.55, edgeDist) * (1.0 - smoothstep(2.15, 2.75, edgeDist)) * (1.0 - centerMask * 0.85) * smoothstep(0.35, 0.75, wAsph);
            colAsph *= mix(1.0, 0.84, twTireWear);

            twShoulderWear = (1.0 - smoothstep(0.05, 0.82, edgeDist)) * smoothstep(0.08, 0.55, wAsph);
            float dustPatch = smoothstep(0.30, 0.74, twNoise(vTwWorldPos.xz * 0.55 + vec2(3.1, 7.4)));
            vec3 shoulderDust = colBase * 0.88 + vec3(0.05, 0.045, 0.038);
            colAsph = mix(colAsph, shoulderDust, twShoulderWear * (0.28 + 0.34 * dustPatch));

            float dashMask = smoothstep(0.08, 0.28, cos(alongRoad * 1.12));
            float yellowLine = centerMask * dashMask * mix(0.42, 0.90, wearKeep) * smoothstep(0.45, 0.78, wAsph);
            colAsph = mix(colAsph, vec3(0.84, 0.64, 0.17), yellowLine * 0.88);

            float whiteBand = smoothstep(0.56, 0.72, edgeDist) * (1.0 - smoothstep(0.86, 1.04, edgeDist));
            float whiteLine = whiteBand * mix(0.28, 0.72, wearKeep) * smoothstep(0.38, 0.72, wAsph);
            colAsph = mix(colAsph, vec3(0.78, 0.79, 0.76), whiteLine * 0.72);
          }

          float strata = 0.88 + 0.22 * sin(vTwWorldPos.y * 3.2 + macroN * 4.2);
          colRock *= mix(1.0, strata, twCliffBoost);

          vec3 twAlbedo = colBase * wBase + colRock * wRock + colAsph * wAsph + colConc * wConc;
          twAlbedo *= uZoneTint;

          // Subtle warm sunlit drifting cloud modulation (gentle so golden daylight stays bright & crisp!)
          float cloudN1 = twNoise(vTwWorldPos.xz * 0.015 + vec2(uTime * 0.035, uTime * 0.018));
          float cloudShadow = mix(0.88, 1.05, smoothstep(0.25, 0.78, cloudN1));
          twAlbedo *= cloudShadow;

          // Natural wet-sand darkening transitioning into shallow turquoise water
          float twWet = 1.0 - smoothstep(uWaterLevel - 0.10, uWaterLevel + 0.72, vTwWorldPos.y);
          twAlbedo *= mix(1.0, 0.62, twWet * 0.82);

          // Grounded dark mineralized soil beneath Tiberium crystals (clean & crisp, never neon-mud!)
          float twTib = twTibInfo.r;
          twAlbedo = mix(twAlbedo, twAlbedo * vec3(0.52, 0.62, 0.50), smoothstep(0.08, 0.78, twTib) * 0.52);

          // Composite dynamic 1024x1024 battle-scar decals (craters, scorches, treads, tib stains)
          twAlbedo = mix(twAlbedo, twScar.rgb, clamp(twScar.a * 0.94, 0.0, 0.94));

          diffuseColor.rgb *= twAlbedo;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float twAsphRough = mix(0.66, 0.50, twTireWear * 0.85);
          twAsphRough = mix(twAsphRough, 0.88, twShoulderWear * 0.75);
          float twLayerRough = 0.91 * wBase + 0.88 * wRock + twAsphRough * wAsph + 0.76 * wConc;
          twLayerRough = mix(twLayerRough, 0.28, twWet * 0.85);
          twLayerRough = mix(twLayerRough, 0.95, clamp(twScar.a * 0.7, 0.0, 0.7));
          roughnessFactor = clamp(twLayerRough, 0.20, 0.97);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          vec3 tsN = vec3(0.0);
          if (wBase > 0.01) {
            tsN += (texture2D(uBaseNormal, uvBase).xyz * 2.0 - 1.0) * wBase;
          }
          if (wRock > 0.01) {
            vec3 nRock;
            if (twCliffBoost < 0.01) {
              nRock = texture2D(uRockNormal, uvRockTop).xyz * 2.0 - 1.0;
            } else if (twCliffBoost > 0.99) {
              nRock = texture2D(uRockNormal, uvRockSide).xyz * 2.0 - 1.0;
            } else {
              nRock = mix(
                texture2D(uRockNormal, uvRockTop).xyz * 2.0 - 1.0,
                texture2D(uRockNormal, uvRockSide).xyz * 2.0 - 1.0,
                twCliffBoost
              );
            }
            tsN += nRock * wRock;
          }
          if (wAsph > 0.01) {
            tsN += (texture2D(uAsphaltNormal, uvAsph).xyz * 2.0 - 1.0) * wAsph;
          }
          if (wConc > 0.01) {
            tsN += (texture2D(uConcreteNormal, uvConc).xyz * 2.0 - 1.0) * wConc;
          }

          tsN = length(tsN) > 0.001 ? normalize(tsN) : vec3(0.0, 0.0, 1.0);
          float bumpStrength = mix(1.22, 1.55, twCliffBoost);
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
          if (twTib > 0.04) {
            float veinN = twNoise(vTwWorldPos.xz * 0.52 + vec2(uTime * 0.05, -uTime * 0.04));
            float crackN = abs(twNoise(vTwWorldPos.xz * 1.15) - 0.5);
            float vein = smoothstep(0.45, 0.88, veinN) * 0.45 + (1.0 - smoothstep(0.0, 0.09, crackN)) * 0.65;
            float pulse = 0.82 + 0.18 * sin(uTime * 2.1 + vTwWorldPos.x * 0.16 + vTwWorldPos.z * 0.16);
            vec3 tibCol = mix(vec3(0.06, 0.48, 0.22), vec3(0.10, 0.42, 0.72), twTibInfo.b);
            totalEmissiveRadiance += tibCol * twTib * (0.14 + 0.36 * vein) * pulse;
          }`
        );
    };

    this._terrainMesh = new THREE.Mesh(geo, terrainMat);
    this._terrainMesh.receiveShadow = true;
    this._terrainMesh.castShadow = false;
    this.root.add(this._terrainMesh);

    // 3b. Razor-Sharp 3D Weathered Asphalt Highway Ribbons (conforming seamlessly to terrain & bridge approaches!)
    if (map.roadSegments && map.roadSegments.length > 0 && mapSpec.zoneType === 'yellow') {
      this._highwayMesh = this._buildHighwayRibbons(map, waterLevel);
      if (this._highwayMesh) this.root.add(this._highwayMesh);
    }

    // 4. Seamless Outer Horizon Terrain Skirt (480x480 — zero floating edges!)
    this._skirtMesh = this._buildHorizonSkirt(map, mapSpec, basePBR, rockPBR);
    this.root.add(this._skirtMesh);

    // 5. Shadow-Receiving Turquoise Oasis Water Plane (palms, bridges & helicopters cast real shadows on water!)
    if (waterLevel > -50) {
      this._waterMesh = this._buildWaterPlane(mapSpec, waterLevel);
      this.root.add(this._waterMesh);
    }

    // 6. Volumetric Fog of War / Shroud Overlay conforming to terrain
    this._fogMesh = this._buildFogOverlay(map, mapSpec, waterLevel);
    this.root.add(this._fogMesh);
  }

  _buildHighwayTexture() {
    if (this._highwayTex) return this._highwayTex;
    const W = 512;
    const H = 512;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    // Soft windblown golden desert sand-feathered outer borders (U = 0..1 across width)
    const bgGrad = ctx.createLinearGradient(0, 0, W, 0);
    bgGrad.addColorStop(0.00, 'rgba(182, 146, 98, 0.0)');
    bgGrad.addColorStop(0.08, 'rgba(164, 134, 92, 0.62)');
    bgGrad.addColorStop(0.14, 'rgba(84, 80, 74, 0.96)');
    bgGrad.addColorStop(0.20, 'rgba(72, 70, 68, 1.0)');
    bgGrad.addColorStop(0.50, 'rgba(78, 76, 73, 1.0)');
    bgGrad.addColorStop(0.80, 'rgba(72, 70, 68, 1.0)');
    bgGrad.addColorStop(0.86, 'rgba(84, 80, 74, 0.96)');
    bgGrad.addColorStop(0.92, 'rgba(164, 134, 92, 0.62)');
    bgGrad.addColorStop(1.00, 'rgba(182, 146, 98, 0.0)');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle dark compacted tire lanes
    ctx.fillStyle = 'rgba(34, 32, 30, 0.24)';
    ctx.fillRect(W * 0.27, 0, W * 0.14, H);
    ctx.fillRect(W * 0.59, 0, W * 0.14, H);

    // Fine weathered asphalt grit & sand-drift speckles
    let s = 9187;
    const rnd = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < 4200; i++) {
      const x = W * (0.12 + rnd() * 0.76);
      const y = rnd() * H;
      const bright = rnd() > 0.5;
      ctx.fillStyle = bright ? 'rgba(155, 140, 118, 0.11)' : 'rgba(25, 24, 22, 0.14)';
      ctx.fillRect(x, y, 2 + rnd() * 3, 2 + rnd() * 3);
    }

    // Crisp weathered white outer shoulder stripes
    ctx.fillStyle = 'rgba(230, 224, 210, 0.80)';
    ctx.fillRect(W * 0.175, 0, W * 0.022, H);
    ctx.fillRect(W * 0.803, 0, W * 0.022, H);

    // Razor-crisp dashed warm-yellow highway centerline (tiles seamlessly vertically!)
    ctx.fillStyle = 'rgba(235, 190, 68, 0.92)';
    const dashCount = 4;
    const stepH = H / dashCount;
    for (let i = 0; i < dashCount; i++) {
      ctx.fillRect(W * 0.487, i * stepH + stepH * 0.16, W * 0.026, stepH * 0.54);
    }

    // Subtle windblown sand drifts across road edges so asphalt looks genuinely embedded in the desert
    for (let i = 0; i < 36; i++) {
      const leftSide = i % 2 === 0;
      const sx = leftSide ? W * 0.13 : W * 0.87;
      const sy = rnd() * H;
      const rx = 18 + rnd() * 32;
      const ry = 22 + rnd() * 44;
      const g = ctx.createRadialGradient(sx, sy, 2, sx, sy, rx);
      g.addColorStop(0, 'rgba(202, 166, 114, 0.48)');
      g.addColorStop(1, 'rgba(202, 166, 114, 0.0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    this._highwayTex = tex;
    return tex;
  }

  _buildHighwayRibbons(map, waterLevel) {
    const segs = map.roadSegments || [];
    const bridges = map.initialBridges || [];
    const positions = [];
    const uvs = [];
    const indices = [];
    let vOffset = 0;

    const sampleH = (x, z) => (typeof map.rawHeightAt === 'function' ? map.rawHeightAt(x, z) : 0);

    // Check if point falls inside a bridge's open water span (where 3D bridge deck sits!)
    const inBridgeDeck = (x, z) => {
      for (let i = 0; i < bridges.length; i++) {
        const b = bridges[i];
        const dx = x - b.x;
        const dz = z - b.z;
        const fx = Math.sin(b.yaw);
        const fz = Math.cos(b.yaw);
        const rx = Math.cos(b.yaw);
        const rz = -Math.sin(b.yaw);
        const along = Math.abs(dx * fx + dz * fz);
        const across = Math.abs(dx * rx + dz * rz);
        if (along < b.length * 0.485 && across < b.width * 0.72) return true;
      }
      return false;
    };

    for (let s = 0; s < segs.length; s++) {
      const [ax, az, bx, bz, rw] = segs[s];
      const totalLen = Math.hypot(bx - ax, bz - az);
      if (totalLen < 2) continue;
      const steps = Math.max(4, Math.ceil(totalLen / 1.45));
      const fx = (bx - ax) / totalLen;
      const fz = (bz - az) / totalLen;
      const rx = -fz;
      const rz = fx;
      const halfW = rw * 1.18; // Slight extra margin for soft sand-feathered shoulders!

      let prevValid = false;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const cx = lerp(ax, bx, t);
        const cz = lerp(az, bz, t);
        const ch = sampleH(cx, cz);
        const valid = !inBridgeDeck(cx, cz) && ch > waterLevel + 0.15;

        if (!valid) {
          prevValid = false;
          continue;
        }

        const lx = cx - rx * halfW;
        const lz = cz - rz * halfW;
        const rxp = cx + rx * halfW;
        const rzp = cz + rz * halfW;
        const ly = Math.max(sampleH(lx, lz), ch - 0.14) + 0.13;
        const ry = Math.max(sampleH(rxp, rzp), ch - 0.14) + 0.13;
        const cy = ch + 0.15;
        const vCoord = (t * totalLen) / 13.5;

        // 3 vertices across width (left shoulder, road crown, right shoulder) for smooth terrain hug!
        positions.push(lx, ly, lz, cx, cy, cz, rxp, ry, rzp);
        uvs.push(0.0, vCoord, 0.5, vCoord, 1.0, vCoord);

        if (prevValid) {
          const p0 = vOffset - 3;
          const p1 = vOffset - 2;
          const p2 = vOffset - 1;
          const c0 = vOffset;
          const c1 = vOffset + 1;
          const c2 = vOffset + 2;
          // Counter-clockwise +Y upward normal winding!
          indices.push(p0, p1, c0, p1, c1, c0);
          indices.push(p1, p2, c1, p2, c2, c1);
        }
        vOffset += 3;
        prevValid = true;
      }
    }

    if (indices.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      map: this._buildHighwayTexture(),
      roughness: 0.78,
      metalness: 0.05,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      envMapIntensity: 0.72,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.renderOrder = 1;
    return mesh;
  }

  _buildHorizonSkirt(map, mapSpec, basePBR, rockPBR) {
    // 10 concentric rings wrapping seamlessly from MAP_HALF (90) out to 240 (480x480)
    const RINGS = 10;
    const SIDE_SEGS = TERRAIN_SEGS; // Exact 1:1 border match with 128x128 playable terrain!
    const PERIM = SIDE_SEGS * 4;
    const OUTER_HALF = 240;
    const V = GRID_RES + 1;
    const seed = map.seed || 1337;

    const positions = [];
    const uvs = [];
    const indices = [];

    const edgeHeight = (wx, wz) => {
      if (typeof map.rawHeightAt === 'function') return map.rawHeightAt(wx, wz);
      if (typeof map.heightAt === 'function') return map.heightAt(wx, wz);
      const gx = clamp(Math.round(wx + MAP_HALF), 0, GRID_RES);
      const gz = clamp(Math.round(wz + MAP_HALF), 0, GRID_RES);
      return map.heights ? map.heights[gz * V + gx] : 0;
    };

    for (let r = 0; r <= RINGS; r++) {
      const t = r / RINGS;
      const half = lerp(MAP_HALF, OUTER_HALF, Math.pow(t, 1.35));

      for (let i = 0; i < PERIM; i++) {
        const side = Math.floor(i / SIDE_SEGS);
        const f = (i % SIDE_SEGS) / SIDE_SEGS;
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

        const n1 = fbm2(wx * 0.018 + 11.3, wz * 0.018 - 7.1, seed + 71, 4);
        const n2 = fbm2(wx * 0.052 - 3.7, wz * 0.052 + 5.2, seed + 131, 3);
        const amp = mapSpec.zoneType === 'red' ? 14.5 : mapSpec.zoneType === 'blue' ? 9.5 : 11.5;
        const farHills = (n1 - 0.36) * amp + (n2 - 0.5) * 3.2;
        const blend = Math.pow(t, 1.15);
        const wy = r === 0 ? baseH : lerp(baseH, baseH * 0.35 + farHills, blend);

        positions.push(wx, wy, wz);
        uvs.push(wx * 0.044, wz * 0.044);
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
      color: mapSpec.zoneType === 'red' ? 0x9aa69e : mapSpec.zoneType === 'blue' ? 0xdbe2d8 : 0xf4e4cb,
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

    const sunPos = mapSpec.sunPos || [122, 62, 56];
    const isDesert = mapSpec.zoneType === 'yellow';

    this._waterUniforms = {
      uTime: { value: 0 },
      uWaterLevel: { value: waterLevel },
      uWaterColor: { value: new THREE.Color(mapSpec.waterColor ?? 0x1e8c98) },
      uSunDir: { value: new THREE.Vector3(sunPos[0], sunPos[1], sunPos[2]).normalize() },
      uSunColor: { value: new THREE.Color(mapSpec.sunColor ?? 0xffe4ad) },
      uSkyHorizon: { value: new THREE.Color(mapSpec.skyHorizon ?? 0xdfba84) },
      uHeightData: { value: this._tibHeightTex },
      uIsDesert: { value: isDesert ? 1.0 : 0.0 },
    };

    // PBR MeshStandardMaterial + onBeforeCompile so THREE.js REAL SHADOWS from palm fronds,
    // bridges, tanks & helicopters cast crisply right across the turquoise water surface!
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.16,
      metalness: 0.08,
      transparent: true,
      depthWrite: false,
      envMapIntensity: 1.15,
    });
    mat.customProgramCacheKey = () => 'tw-v3-pbr-shadow-water';
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this._waterUniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vWatWorldPos;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vWatWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uWaterLevel;
          uniform vec3 uWaterColor;
          uniform vec3 uSunDir;
          uniform vec3 uSunColor;
          uniform vec3 uSkyHorizon;
          uniform sampler2D uHeightData;
          uniform float uIsDesert;
          varying vec3 vWatWorldPos;

          float wHash(vec2 p) {
            p = fract(p * vec2(127.1, 311.7));
            p += dot(p, p + 34.5);
            return fract(p.x * p.y);
          }
          float wNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x),
              mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }
          float wWave(vec2 p, float t) {
            vec2 flow = vec2(t * 0.16, t * 0.44);
            return wNoise(p * 0.42 + flow) * 0.55 + wNoise(p * 0.95 - vec2(t * 0.25, -t * 0.38)) * 0.45;
          }`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec2 wp = vWatWorldPos.xz;
          vec2 mapUv = (wp + 90.0) / 180.0;
          float inMap = step(0.0, mapUv.x) * step(mapUv.x, 1.0) * step(0.0, mapUv.y) * step(mapUv.y, 1.0);
          float terrainH = uWaterLevel - 2.8;
          if (inMap > 0.5) {
            float packedH = texture2D(uHeightData, clamp(mapUv, 0.002, 0.998)).g;
            terrainH = packedH * 30.0 - 10.0;
          }
          float depth = max(0.0, uWaterLevel - terrainH);
          float depthT = clamp(depth / 2.4, 0.0, 1.0);
          float wRipple = wWave(wp, uTime);

          // Crystal desert oasis palette: warm sunlit sandy shallows -> aqua -> turquoise -> deep teal!
          vec3 sandBed = uIsDesert > 0.5 ? vec3(0.76, 0.64, 0.44) : vec3(0.32, 0.36, 0.32);
          vec3 aquaShallow = uIsDesert > 0.5 ? vec3(0.34, 0.74, 0.72) : uWaterColor * vec3(1.15, 1.38, 1.35);
          vec3 midTurq = uIsDesert > 0.5 ? vec3(0.11, 0.52, 0.58) : uWaterColor * vec3(0.78, 0.95, 1.05);
          vec3 deepTeal = uIsDesert > 0.5 ? vec3(0.04, 0.26, 0.35) : uWaterColor * vec3(0.28, 0.42, 0.52);

          vec3 col = mix(sandBed, aquaShallow, smoothstep(0.02, 0.48, depth));
          col = mix(col, midTurq, smoothstep(0.35, 1.35, depth));
          col = mix(col, deepTeal, smoothstep(1.15, 2.45, depth));

          // Delicate sunlit shallow caustics & gentle water ripple brightness
          float caustic = pow(clamp(1.0 - abs(wRipple - 0.52) * 3.8, 0.0, 1.0), 2.6);
          col += vec3(0.14, 0.26, 0.24) * caustic * (1.0 - depthT * 0.85);

          // Soft organic water-edge foam shimmer (NO harsh chalky white stripe!)
          float edgeMask = smoothstep(0.02, 0.14, depth) * (1.0 - smoothstep(0.18, 0.52, depth));
          float foamN = smoothstep(0.45, 0.82, wNoise(wp * 1.15 - vec2(0.0, uTime * 0.45)));
          col = mix(col, vec3(0.84, 0.90, 0.88), edgeMask * foamN * 0.32 * inMap);

          // Silky transparent sandy beach fade at shoreline -> rich opaque turquoise channel
          float alpha = clamp(smoothstep(0.0, 0.44, depth) * 0.86 + smoothstep(0.44, 1.8, depth) * 0.12, 0.0, 0.97);
          diffuseColor.rgb = col;
          diffuseColor.a = alpha;`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          float wEps = 0.22;
          float wc = wWave(vWatWorldPos.xz, uTime);
          float wx = wWave(vWatWorldPos.xz + vec2(wEps, 0.0), uTime);
          float wz = wWave(vWatWorldPos.xz + vec2(0.0, wEps), uTime);
          vec3 wN = normalize(vec3((wc - wx) * 0.55, 1.0, (wc - wz) * 0.55));
          normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);`
        );
    };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = waterLevel;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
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
    this._fogUpdateAccum = FOG_UPDATE_INTERVAL;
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
    if (this._fogUpdateAccum < FOG_UPDATE_INTERVAL) return;
    const step = Math.min(0.25, this._fogUpdateAccum);
    this._fogUpdateAccum = 0;

    const fog = state.fog;
    const smooth = this._fogSmooth;
    const pixels = this._fogPixels;
    const alpha = 1 - Math.exp(-8.5 * step);
    const srcRes = GRID_RES;
    const dstRes = FOG_TEX_RES;
    const scale = srcRes / dstRes; // 2

    if (fog.length >= srcRes * srcRes) {
      let idx = 0;
      for (let z = 0; z < dstRes; z++) {
        const sz0 = z * scale;
        const row0 = sz0 * srcRes;
        const row1 = (sz0 + 1) * srcRes;
        for (let x = 0; x < dstRes; x++) {
          const sx0 = x * scale;
          const target =
            (fog[row0 + sx0] + fog[row0 + sx0 + 1] + fog[row1 + sx0] + fog[row1 + sx0 + 1]) * 0.25;
          const next = smooth[idx] + (target - smooth[idx]) * alpha;
          smooth[idx] = next;
          const v = next <= 0 ? 0 : next >= 2 ? 255 : Math.round(next * 127.5);
          const o = idx * 4;
          pixels[o] = v;
          pixels[o + 1] = v;
          pixels[o + 2] = v;
          pixels[o + 3] = 255;
          idx++;
        }
      }
    } else {
      const len = Math.min(fog.length, smooth.length);
      for (let i = 0; i < len; i++) {
        const next = smooth[i] + (fog[i] - smooth[i]) * alpha;
        smooth[i] = next;
        const v = next <= 0 ? 0 : next >= 2 ? 255 : Math.round(next * 127.5);
        const o = i * 4;
        pixels[o] = v;
        pixels[o + 1] = v;
        pixels[o + 2] = v;
        pixels[o + 3] = 255;
      }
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
    if (this._atmosUniforms && this.sceneRenderer?.camState) {
      this._atmosUniforms.uTime.value = this._time;
      this._atmosUniforms.uCamCenter.value.set(this.sceneRenderer.camState.x, 0, this.sceneRenderer.camState.z);
      this._atmosUniforms.uWind.value = 0.25 + (this.sceneRenderer._stormBlend || 0) * 1.65;
    }

    // Throttle battle-scar GPU uploads to at most 5 Hz
    this._scarUploadAccum = Math.min(SCAR_UPLOAD_INTERVAL, this._scarUploadAccum + step);
    if (this._scarDirty && this._scarUploadAccum >= SCAR_UPLOAD_INTERVAL) {
      this._scarTex.needsUpdate = true;
      this._scarDirty = false;
      this._scarUploadAccum = 0;
    }

    this._updateEmbers(step);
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
    if (this._atmosPoints) {
      this._atmosPoints.geometry.dispose();
      this._atmosPoints.material.dispose();
      this._atmosPoints = null;
    }
    if (this._emberGeo) {
      this._emberGeo.dispose();
      this._emberGeo = null;
    }
    if (this._emberDecals) {
      for (const e of this._emberDecals) e.mat.dispose();
      this._emberDecals.length = 0;
    }
    for (const set of this._pbrCache.values()) {
      set.albedo.dispose();
      set.normal.dispose();
    }
    this._pbrCache.clear();
    this.scene.remove(this.root);
    this.scene.remove(this._overlayGroup);
  }
}
