// ============================================================================
// TIBERIUM WATCH V2 — Next-Gen 3D Scene, Lighting, Sky Dome & RTS Camera
// ============================================================================
import * as THREE from '../../vendor/three.module.min.js';
import { MAP_HALF } from '../core/constants.js';
import { MAPS } from '../core/factions.js';
import { clamp, damp, lerp, TAU } from '../core/math.js';
import { PostFXPipeline } from './postfx.js';

const MIN_CAM_DIST = 20;
const MAX_CAM_DIST = 115;
const POINT_LIGHT_POOL_SIZE = 3;
const QUALITY_STORAGE_KEY = 'tw2_quality_v3';
const IS_TOUCH_DEVICE =
  typeof window !== 'undefined' &&
  ((typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1) ||
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    /iPad|iPhone|iPod|Android/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || ''));
const QUALITY_PRESETS = {
  low: { pixelRatioCap: 1.2, shadowMapSize: 1024, shadowExtent: 54, shadowInterval: 2, maxPointLights: 3, bloom: 0.24, samples: 0 },
  medium: { pixelRatioCap: 1.6, shadowMapSize: 2048, shadowExtent: 56, shadowInterval: 1, maxPointLights: 3, bloom: 0.30, samples: 2 },
  high: { pixelRatioCap: 2.0, shadowMapSize: 4096, shadowExtent: 58, shadowInterval: 1, maxPointLights: 3, bloom: 0.36, samples: 4 },
};
const ADAPTIVE_MIN_PIXEL_RATIO = 1.15;
const ADAPTIVE_DT_THRESHOLD = 0.028; // Only gently step down if sustained <35 FPS
const ADAPTIVE_TRIGGER_SECONDS = 2.6;

function readSavedQuality() {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(QUALITY_STORAGE_KEY);
      if (saved && Object.prototype.hasOwnProperty.call(QUALITY_PRESETS, saved)) {
        return saved;
      }
    }
  } catch {
    // Ignore restricted storage environments
  }
  return 'medium';
}

// Dramatic War-Sky Dome GLSL Shaders (Drifting Storm Clouds + Solar Scattering)
const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uFogColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform float uZoneType; // 0.0 = yellow, 1.0 = blue, 2.0 = red

  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = rot * p * 2.05 + vec2(1.7, 9.2);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float y = clamp(dir.y, -0.25, 1.0);
    float up = max(0.0, y);

    // Base sky dome gradient
    float skyGrad = pow(up, 0.56);
    vec3 col = mix(uSkyHorizon, uSkyTop, skyGrad);

    // Warm/atmospheric solar scattering & disc
    float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
    float sunHalo = pow(sunDot, 5.0) * 0.42 + pow(sunDot, 28.0) * 0.65;
    float sunDisc = smoothstep(0.9965, 0.9992, sunDot) * 2.1;
    col += uSunColor * (sunHalo + sunDisc) * smoothstep(-0.04, 0.14, y);

    // Horizon glow band
    float hBand = exp(-abs(y) * 9.5);
    col = mix(col, mix(uSkyHorizon, uSunColor, 0.35), hBand * 0.42);

    // Drifting high-altitude war-storm clouds
    if (y > 0.01) {
      vec2 cloudUv = dir.xz / (y + 0.19) * 1.15;
      vec2 drift1 = vec2(uTime * 0.014, uTime * 0.006);
      vec2 drift2 = vec2(-uTime * 0.008, uTime * 0.011);
      float c1 = fbm(cloudUv + drift1);
      float c2 = fbm(cloudUv * 2.1 + drift2 + c1 * 0.65);
      float density = smoothstep(0.42, 0.80, c1 * 0.68 + c2 * 0.42);
      float cloudFade = smoothstep(0.015, 0.24, y) * (1.0 - smoothstep(0.78, 1.0, y) * 0.45);

      // Cloud shadow base + backlit sun silver lining
      vec3 darkCloud = mix(uSkyTop * 0.48, uFogColor * 0.85, 0.55);
      vec3 litCloud = mix(uSkyHorizon * 1.15, uSunColor * 1.25, 0.55 + pow(sunDot, 3.0) * 0.45);

      // Redzone eerie ion-storm underlighting
      if (uZoneType > 1.5) {
        float stormPulse = 0.65 + 0.35 * sin(uTime * 0.8 + c1 * 6.0);
        vec3 ionGlow = vec3(0.14, 0.62, 0.36) * stormPulse * smoothstep(0.55, 0.88, c2);
        litCloud += ionGlow * 0.85;
      }

      float lightEdge = clamp(0.28 + 0.72 * (1.0 - c2) + pow(sunDot, 4.0) * 0.6, 0.0, 1.0);
      vec3 cloudCol = mix(darkCloud, litCloud, lightEdge);
      col = mix(col, cloudCol, density * cloudFade * 0.78);
    }

    // Seamless blend into exponential distance fog near & below horizon
    float fogBlend = 1.0 - smoothstep(-0.02, 0.14, y);
    col = mix(col, uFogColor, fogBlend);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class SceneRenderer {
  constructor(canvas, bus) {
    this.canvas = canvas;
    this.bus = bus;
    this.clockTime = 0;
    this.isMobile = IS_TOUCH_DEVICE;

    // Graphics quality preset & auto-adaptive resolution scaler state
    this._quality = readSavedQuality();
    const initPreset = QUALITY_PRESETS[this._quality] || QUALITY_PRESETS.medium;
    this._pixelRatioCap = initPreset.pixelRatioCap;
    this._shadowMapSize = initPreset.shadowMapSize;
    this._shadowExtent = initPreset.shadowExtent;
    this._shadowInterval = initPreset.shadowInterval || 1;
    this._maxPointLights = initPreset.maxPointLights ?? POINT_LIGHT_POOL_SIZE;
    this._frameIdx = 0;
    this._forceShadowUpdate = true;
    this._adaptivePixelRatio = Math.min(
      (typeof window !== 'undefined' && window.devicePixelRatio) || 1,
      this._pixelRatioCap
    );
    this._avgDt = 1 / 60;
    this._slowTimeAccum = 0;

    // Dynamic Ion Storm & Tactical Slow-Mo visual states
    this._stormTarget = 0;
    this._stormBlend = 0;
    this._lightningFlash = 0;
    this._slowMoTarget = 0;
    this._slowMoBlend = 0;
    this._baseSunIntensity = 3.05;
    this._baseHemiIntensity = 1.08;

    // 1. WebGLRenderer (crisp MSAA + soft shadows on both iPad Retina and Desktop)
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setPixelRatio(this._adaptivePixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this._baseExposure = 1.18;
    this._exposureKick = 0;

    // Cinema WebGL2 HDR Selective Bloom + Shockwave + Filmic Grading Pipeline
    this.postfx = new PostFXPipeline(this.renderer);
    this.postfx.bloomStrength = initPreset.bloom ?? 0.48;
    this.postfx.setSamples(this.isMobile ? Math.min(2, initPreset.samples ?? 2) : (initPreset.samples ?? 2));

    // 2. Scene & Perspective RTS Camera
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x181c20);
    this.scene.fog = new THREE.FogExp2(0x262018, 0.0023);

    const w = canvas.clientWidth || window.innerWidth || 1280;
    const h = canvas.clientHeight || window.innerHeight || 720;
    this.viewportWidth = w;
    this.viewportHeight = h;
    this.renderer.setSize(w, h, false);

    this.camera = new THREE.PerspectiveCamera(42, w / Math.max(1, h), 1, 900);
    this.camState = {
      x: -55,
      z: 55,
      tx: -55,
      tz: 55,
      yaw: Math.PI * 0.25,
      tyaw: Math.PI * 0.25,
      dist: 58,
      tdist: 58,
      pitch: 0.84,
      shake: 0,
    };

    // Reusable scratch vectors (zero per-frame GC churn)
    this._sunDir = new THREE.Vector3(95, 115, 70).normalize();
    this._sunColor = new THREE.Color(0xffe4b8);
    this._camTarget = new THREE.Vector3();
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._projVec = new THREE.Vector3();
    this._groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._hitVec = new THREE.Vector3();
    this._rayStepVec = new THREE.Vector3();
    this._heightFn = null;

    // 3. Directional Sunlight (quality-scaled camera-tracking shadows)
    this.sunLight = new THREE.DirectionalLight(0xffe4b8, 2.75);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.autoUpdate = true;
    this.sunLight.shadow.mapSize.set(this._shadowMapSize, this._shadowMapSize);
    this.sunLight.shadow.camera.left = -this._shadowExtent;
    this.sunLight.shadow.camera.right = this._shadowExtent;
    this.sunLight.shadow.camera.top = this._shadowExtent;
    this.sunLight.shadow.camera.bottom = -this._shadowExtent;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 340;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.045;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 4. Hemisphere Ambient + Cool Rim Fill
    this.hemiLight = new THREE.HemisphereLight(0x89a8c9, 0x6b4e35, 0.95);
    this.scene.add(this.hemiLight);

    this.rimLight = new THREE.DirectionalLight(0x7ca6d4, 0.42);
    this.rimLight.position.set(-80, 65, -70);
    this.scene.add(this.rimLight);

    // 5. PMREM Generator for Procedural HDR Sky Environment Reflections
    this._pmrem = new THREE.PMREMGenerator(this.renderer);
    this._pmrem.compileEquirectangularShader();
    this._envRT = null;

    // 6. Dramatic War-Sky Dome Shader
    this._skyUniforms = {
      uSkyTop: { value: new THREE.Color(0x162436) },
      uSkyHorizon: { value: new THREE.Color(0x8a6948) },
      uFogColor: { value: new THREE.Color(0x262018) },
      uSunColor: { value: new THREE.Color(0xffe4b8) },
      uSunDir: { value: this._sunDir.clone() },
      uTime: { value: 0 },
      uZoneType: { value: 0 },
    };
    const skyGeo = new THREE.SphereGeometry(430, 36, 20);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this._skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.skyDome.renderOrder = -100;
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);

    // 7. Dynamic Point Light Pool (3 constant-count zero-recompile lights for dramatic combat lighting on all devices)
    this._lightPool = [];
    for (let i = 0; i < POINT_LIGHT_POOL_SIZE; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 26, 1.5);
      light.visible = true; // Keep constant NUM_POINT_LIGHTS to prevent mid-combat PBR shader recompiles
      this.scene.add(light);
      this._lightPool.push({
        light,
        active: false,
        age: 0,
        duration: 0.3,
        peakIntensity: 0,
      });
    }

    // 8. EventBus VFX Shake, Shockwave & Flash Subscriptions
    this._unsubs = [];
    if (this.bus) {
      this._unsubs.push(
        this.bus.on('superweapon:impact', (payload) => {
          const strike = payload?.strike || payload;
          if (!strike) return;
          const isIon = strike.kind === 'ion' || strike.faction === 'gdi';
          const col = isIon ? 0x5ce6ff : 0xaaff52;
          this.addShake(3.0);
          this._exposureKick = Math.max(this._exposureKick, 0.62);
          this.flashLight(strike.x || 0, (strike.y || 0) + 8, strike.z || 0, col, 24, 1.6, 90);
          this.triggerShockwave(strike.x || 0, (strike.y || 0) + 2, strike.z || 0, 1.45);
        }),
        this.bus.on('tib:exploded', (payload) => {
          if (!payload) return;
          this.addShake(1.0);
          this.flashLight(payload.x || 0, (payload.y || 0) + 2.6, payload.z || 0, 0x30ffaa, 14, 0.7, 40);
          this.triggerShockwave(payload.x || 0, (payload.y || 0) + 1.2, payload.z || 0, 0.85);
        }),
        this.bus.on('building:destroyed', (payload) => {
          const b = payload?.building;
          if (!b || payload.sold) return;
          this.addShake(0.65);
          this.flashLight(b.x, (b.y || 0) + 3.0, b.z, 0xff8c30, 12, 0.6, 34);
          this.triggerShockwave(b.x, (b.y || 0) + 1.8, b.z, 0.75);
        }),
        this.bus.on('unit:destroyed', (payload) => {
          const u = payload?.unit;
          if (!u || !u.spec || u.spec.armor === 'inf') return;
          if (u.spec.epic || u.spec.cost >= 1800) {
            this.addShake(u.spec.epic ? 1.4 : 0.42);
            this.triggerShockwave(u.x, (u.y || 0) + 1.2, u.z, u.spec.epic ? 1.15 : 0.55);
          }
        }),
        this.bus.on('projectile:impact', (payload) => {
          if (!payload) return;
          if (payload.splash && payload.splash >= 3.8) {
            this.addShake(Math.min(0.5, payload.splash * 0.075));
            const col = payload.blueTib ? 0x38d8ff : 0xff9a40;
            this.flashLight(payload.x, (payload.y || 0) + 1.4, payload.z, col, 8.5, 0.36, 26);
          }
        })
      );
    }

    // Apply initial lighting from first map spec as default
    this.applyMapLighting(MAPS?.[0] || null);
    this._syncCameraTransform();
  }

  /**
   * Optional terrain height sampler so camera target rides smoothly over elevations.
   */
  setHeightProvider(fn) {
    this._heightFn = typeof fn === 'function' ? fn : null;
  }

  /**
   * Apply per-map sunlight, hemisphere light, fog, sky dome, and PMREM HDR environment.
   */
  applyMapLighting(mapSpec) {
    const spec = mapSpec?.spec || mapSpec || {
      zoneType: 'yellow',
      sunColor: 0xffe4b8,
      sunIntensity: 3.05,
      sunPos: [108, 86, 68],
      hemiSky: 0x7aa4d4,
      hemiGround: 0x644730,
      fogColor: 0x2c231a,
      skyTop: 0x152740,
      skyHorizon: 0xa67c52,
    };

    const sunPos = spec.sunPos || [108, 86, 68];
    this._sunDir.set(sunPos[0], sunPos[1], sunPos[2]).normalize();
    this._sunColor.setHex(spec.sunColor ?? 0xffe4b8);

    this._baseSunIntensity = spec.sunIntensity ?? 3.05;
    this.sunLight.color.copy(this._sunColor);
    this.sunLight.intensity = this._baseSunIntensity;

    this._baseHemiIntensity = spec.zoneType === 'red' ? 0.96 : spec.zoneType === 'yellow' ? 1.18 : 1.12;
    this.hemiLight.color.setHex(spec.hemiSky ?? 0x9ac6ee);
    this.hemiLight.groundColor.setHex(spec.hemiGround ?? 0xa2794c);
    this.hemiLight.intensity = this._baseHemiIntensity;

    // Opposite-side cool fill light keeps shadowed armor faces & bridge trusses legible
    this.rimLight.color.setHex(spec.hemiSky ?? 0x9ac6ee);
    this.rimLight.position.set(-this._sunDir.x * 110, 58, -this._sunDir.z * 110);
    this.rimLight.intensity = spec.zoneType === 'red' ? 0.68 : 0.48;

    const fogHex = spec.fogColor ?? 0xc8a372;
    const fogDensity = spec.zoneType === 'red' ? 0.0029 : spec.zoneType === 'blue' ? 0.0015 : 0.0011;
    this.scene.fog = new THREE.FogExp2(fogHex, fogDensity);
    this.scene.background = new THREE.Color(fogHex);

    // Update War-Sky Dome shader uniforms
    this._skyUniforms.uSkyTop.value.setHex(spec.skyTop ?? 0x162436);
    this._skyUniforms.uSkyHorizon.value.setHex(spec.skyHorizon ?? 0x8a6948);
    this._skyUniforms.uFogColor.value.setHex(fogHex);
    this._skyUniforms.uSunColor.value.copy(this._sunColor);
    this._skyUniforms.uSunDir.value.copy(this._sunDir);
    this._skyUniforms.uZoneType.value = spec.zoneType === 'red' ? 2.0 : spec.zoneType === 'blue' ? 1.0 : 0.0;

    // Rebuild procedural PMREM sky reflection environment map
    this._buildProceduralEnv(spec);
    this._updateShadowCamera();
    this._forceShadowUpdate = true;
  }

  _buildProceduralEnv(spec) {
    if (this._envRT) {
      this._envRT.dispose();
      this._envRT = null;
    }

    const W = 256;
    const H = 128;
    const data = new Uint8Array(W * H * 4);
    const top = new THREE.Color(spec.skyTop ?? 0x162436);
    const hor = new THREE.Color(spec.skyHorizon ?? 0x8a6948);
    const bot = new THREE.Color(spec.hemiGround ?? 0x6b4e35);
    const sun = new THREE.Color(spec.sunColor ?? 0xffe4b8);
    const dir = new THREE.Vector3();

    for (let y = 0; y < H; y++) {
      const theta = ((y + 0.5) / H) * Math.PI;
      const st = Math.sin(theta);
      const ct = Math.cos(theta);
      for (let x = 0; x < W; x++) {
        const phi = ((x + 0.5) / W) * TAU;
        dir.set(st * Math.cos(phi), ct, st * Math.sin(phi));

        let r, g, b;
        if (ct >= 0) {
          const k = Math.pow(ct, 0.55);
          const hGlow = Math.exp(-ct * 6.0) * 0.45;
          r = lerp(hor.r, top.r, k) * 1.15 + sun.r * hGlow;
          g = lerp(hor.g, top.g, k) * 1.15 + sun.g * hGlow;
          b = lerp(hor.b, top.b, k) * 1.15 + sun.b * hGlow;
        } else {
          const k = Math.pow(-ct, 0.48);
          r = lerp(hor.r * 0.65, bot.r * 0.80, k);
          g = lerp(hor.g * 0.65, bot.g * 0.80, k);
          b = lerp(hor.b * 0.65, bot.b * 0.80, k);
        }

        const sd = Math.max(0, dir.dot(this._sunDir));
        const specGlow = Math.pow(sd, 34) * 2.6 + Math.pow(sd, 5) * 0.48;
        r += sun.r * specGlow;
        g += sun.g * specGlow;
        b += sun.b * specGlow;

        const o = (y * W + x) * 4;
        data[o] = clamp(Math.round(r * 255), 0, 255);
        data[o + 1] = clamp(Math.round(g * 255), 0, 255);
        data[o + 2] = clamp(Math.round(b * 255), 0, 255);
        data[o + 3] = 255;
      }
    }

    const eqTex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
    eqTex.mapping = THREE.EquirectangularReflectionMapping;
    eqTex.colorSpace = THREE.SRGBColorSpace;
    eqTex.needsUpdate = true;

    this._envRT = this._pmrem.fromEquirectangular(eqTex);
    eqTex.dispose();
    this.scene.environment = this._envRT.texture;
  }

  /**
   * Spawn a transient pooled point light flash for weapons, railguns, explosions & superweapons.
   */
  flashLight(x, y, z, colorHex = 0xffaa44, intensity = 7.0, duration = 0.38, distance = 24) {
    const poolLimit = Math.min(this._lightPool.length, this._maxPointLights ?? this._lightPool.length);
    if (poolLimit <= 0) return;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const safeIntensity = Number.isFinite(intensity) ? Math.max(0, intensity) : 7.0;
    const safeDuration = Number.isFinite(duration) ? Math.max(0.05, duration) : 0.38;
    const safeDistance = Number.isFinite(distance) ? Math.max(1, distance) : 24;

    let slot = null;
    let lowestScore = Infinity;

    for (let i = 0; i < poolLimit; i++) {
      const item = this._lightPool[i];
      if (!item.active) {
        slot = item;
        break;
      }
      const rem = 1 - item.age / Math.max(0.01, item.duration);
      const score = rem * item.peakIntensity;
      if (score < lowestScore) {
        lowestScore = score;
        slot = item;
      }
    }

    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.duration = safeDuration;
    slot.peakIntensity = safeIntensity;
    slot.light.color.setHex(colorHex);
    slot.light.position.set(x, y, z);
    slot.light.distance = safeDistance;
    slot.light.intensity = safeIntensity;
  }

  /**
   * Pan camera target in screen-aligned ground plane.
   * +dxScreen moves camera right; +dyScreen moves camera down.
   */
  pan(dxScreen, dyScreen) {
    const viewH = Math.max(1, this.canvas.clientHeight || window.innerHeight || 720);
    const fovRad = (this.camera.fov * Math.PI) / 180;
    const upp = (2 * this.camState.dist * Math.tan(fovRad * 0.5)) / viewH;

    const sy = Math.sin(this.camState.yaw);
    const cy = Math.cos(this.camState.yaw);
    const pitchScale = 1 / Math.max(0.45, Math.sin(this.camState.pitch));

    const worldDx = dxScreen * upp;
    const worldDz = dyScreen * upp * pitchScale;

    // Right vector = (cy, -sy), Screen-Down vector = (sy, cy)
    this.camState.tx = clamp(this.camState.tx + cy * worldDx + sy * worldDz, -MAP_HALF, MAP_HALF);
    this.camState.tz = clamp(this.camState.tz - sy * worldDx + cy * worldDz, -MAP_HALF, MAP_HALF);
  }

  /**
   * Zoom camera distance by `factor` (< 1 zooms in, > 1 zooms out), gently anchoring toward cursor (sx, sy).
   */
  zoomAt(factor, sx, sy) {
    const prevDist = this.camState.tdist;
    const nextDist = clamp(prevDist * factor, MIN_CAM_DIST, MAX_CAM_DIST);
    if (Math.abs(nextDist - prevDist) < 0.001) return;

    if (Number.isFinite(sx) && Number.isFinite(sy)) {
      const hit = this.screenToWorld(sx, sy);
      if (hit) {
        const pull = (1 - nextDist / prevDist) * 0.42;
        this.camState.tx = clamp(lerp(this.camState.tx, hit.x, pull), -MAP_HALF, MAP_HALF);
        this.camState.tz = clamp(lerp(this.camState.tz, hit.z, pull), -MAP_HALF, MAP_HALF);
      }
    }
    this.camState.tdist = nextDist;
  }

  orbit(deltaYaw) {
    this.camState.tyaw += deltaYaw;
  }

  focusOn(x, z, instant = false) {
    const cx = clamp(x, -MAP_HALF, MAP_HALF);
    const cz = clamp(z, -MAP_HALF, MAP_HALF);
    this.camState.tx = cx;
    this.camState.tz = cz;
    if (instant) {
      this.camState.x = cx;
      this.camState.z = cz;
      this._syncCameraTransform();
    }
  }

  addShake(amount) {
    this.camState.shake = Math.min(3.5, Math.max(this.camState.shake, amount) + amount * 0.25);
  }

  /**
   * Unproject screen CSS coordinates (relative to canvas top-left) onto terrain heightFn or y=0 plane.
   */
  screenToWorld(sx, sy, heightFn = null) {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width || this.canvas.clientWidth || 1;
    const h = rect.height || this.canvas.clientHeight || 1;
    this._ndc.set((sx / w) * 2 - 1, -(sy / h) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const ray = this._raycaster.ray;

    if (typeof heightFn === 'function' && ray.direction.y < -0.02) {
      const maxH = 18;
      const minH = -8;
      const tStart = Math.max(0.5, (maxH - ray.origin.y) / ray.direction.y);
      const tEnd = Math.min(500, (minH - ray.origin.y) / ray.direction.y);

      if (tEnd > tStart) {
        const steps = 28;
        const dt = (tEnd - tStart) / steps;
        let prevT = tStart;
        let prevDiff = 1;

        for (let i = 0; i <= steps; i++) {
          const t = tStart + i * dt;
          ray.at(t, this._rayStepVec);
          const th = heightFn(this._rayStepVec.x, this._rayStepVec.z);
          const diff = this._rayStepVec.y - th;
          if (i > 0 && diff <= 0 && prevDiff >= 0) {
            // Binary search refinement for crisp picking on steep terrain
            let lo = prevT;
            let hi = t;
            for (let k = 0; k < 6; k++) {
              const mid = 0.5 * (lo + hi);
              ray.at(mid, this._rayStepVec);
              if (this._rayStepVec.y > heightFn(this._rayStepVec.x, this._rayStepVec.z)) {
                lo = mid;
              } else {
                hi = mid;
              }
            }
            ray.at(0.5 * (lo + hi), this._rayStepVec);
            const finalY = heightFn(this._rayStepVec.x, this._rayStepVec.z);
            return { x: this._rayStepVec.x, y: finalY, z: this._rayStepVec.z };
          }
          prevT = t;
          prevDiff = diff;
        }
      }
    }

    const hit = ray.intersectPlane(this._groundPlane, this._hitVec);
    if (!hit) return null;
    const y = typeof heightFn === 'function' ? heightFn(hit.x, hit.z) : 0;
    return { x: hit.x, y, z: hit.z };
  }

  /**
   * Project world (x, y, z) to canvas CSS pixel coordinates (uses cached viewport to avoid layout thrash).
   */
  worldToScreen(x, y, z) {
    const w = this.viewportWidth || this.canvas.clientWidth || 1;
    const h = this.viewportHeight || this.canvas.clientHeight || 1;
    this._projVec.set(x, y, z).project(this.camera);
    const visible = this._projVec.z >= -1 && this._projVec.z <= 1;
    return {
      x: (this._projVec.x * 0.5 + 0.5) * w,
      y: (-this._projVec.y * 0.5 + 0.5) * h,
      visible,
      ndcZ: this._projVec.z,
    };
  }

  /**
   * Helper for HUD minimap camera frustum trapezoid (4 ground corner world points).
   */
  getGroundViewQuad() {
    const w = this.viewportWidth || this.canvas.clientWidth || 1;
    const h = this.viewportHeight || this.canvas.clientHeight || 1;
    return [
      this.screenToWorld(0, 0),
      this.screenToWorld(w, 0),
      this.screenToWorld(w, h),
      this.screenToWorld(0, h),
    ].filter(Boolean);
  }

  /**
   * Return current graphics quality preset ('low' | 'medium' | 'high').
   */
  getQuality() {
    return this._quality;
  }

  /**
   * Switch graphics quality preset ('low' | 'medium' | 'high'), updating pixelRatio & shadow map cleanly.
   */
  setQuality(level) {
    const next = Object.prototype.hasOwnProperty.call(QUALITY_PRESETS, level) ? level : 'medium';
    const preset = QUALITY_PRESETS[next];
    this._quality = next;
    this._pixelRatioCap = preset.pixelRatioCap;
    this._shadowExtent = preset.shadowExtent;
    this._shadowInterval = preset.shadowInterval || 1;
    this._maxPointLights = preset.maxPointLights ?? POINT_LIGHT_POOL_SIZE;
    if (this.postfx) {
      this.postfx.bloomStrength = preset.bloom ?? 0.48;
      this.postfx.setSamples(this.isMobile ? Math.min(2, preset.samples ?? 2) : (preset.samples ?? 2));
    }

    // Zero any pooled lights above the new preset cap (keep visible=true to avoid shader churn)
    for (let i = this._maxPointLights; i < this._lightPool.length; i++) {
      const slot = this._lightPool[i];
      slot.active = false;
      slot.light.intensity = 0;
    }

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(QUALITY_STORAGE_KEY, next);
      }
    } catch {
      // Ignore storage errors
    }

    // Reset auto-adaptive scaler to new preset's target pixel ratio
    this._adaptivePixelRatio = Math.min(
      (typeof window !== 'undefined' && window.devicePixelRatio) || 1,
      this._pixelRatioCap
    );
    this._avgDt = 1 / 60;
    this._slowTimeAccum = 0;

    // Update shadow camera frustum
    const sc = this.sunLight.shadow.camera;
    sc.left = -this._shadowExtent;
    sc.right = this._shadowExtent;
    sc.top = this._shadowExtent;
    sc.bottom = -this._shadowExtent;
    sc.updateProjectionMatrix();

    // Reallocate shadow map render target cleanly when map size changes
    if (this._shadowMapSize !== preset.shadowMapSize || this.sunLight.shadow.mapSize.x !== preset.shadowMapSize) {
      this._shadowMapSize = preset.shadowMapSize;
      this.sunLight.shadow.mapSize.set(this._shadowMapSize, this._shadowMapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
      this.sunLight.shadow.needsUpdate = true;
    }

    this._applyPixelRatio(this._adaptivePixelRatio);
    this._updateShadowCamera();
    this._forceShadowUpdate = true;
    this.renderer.shadowMap.needsUpdate = true;
    return this._quality;
  }

  /**
   * Project a world-space blast into screen UV space and trigger a radial heat-refraction shockwave.
   */
  triggerShockwave(x, y, z, strength = 0.8) {
    if (!this.postfx || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this._projVec.set(x, Number.isFinite(y) ? y : 1.0, z).project(this.camera);
    if (this._projVec.z > 1.0 || this._projVec.z < -1.0) return;
    const u = this._projVec.x * 0.5 + 0.5;
    const v = this._projVec.y * 0.5 + 0.5;
    if (u < -0.25 || u > 1.25 || v < -0.25 || v > 1.25) return;
    this.postfx.triggerShockwave(u, v, strength);
  }

  setSlowMoVisual(active) {
    this._slowMoTarget = active ? 1 : 0;
  }

  setIonStorm(intensity = 0, lightningFlash = 0) {
    this._stormTarget = clamp(intensity, 0, 1);
    if (lightningFlash > this._lightningFlash) {
      this._lightningFlash = clamp(lightningFlash, 0, 1.4);
    }
  }

  _applyPixelRatio(pixelRatio) {
    const w = this.canvas.clientWidth || (typeof window !== 'undefined' && window.innerWidth) || this.viewportWidth || 1280;
    const h = this.canvas.clientHeight || (typeof window !== 'undefined' && window.innerHeight) || this.viewportHeight || 720;
    this.viewportWidth = w;
    this.viewportHeight = h;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(w, h, false);
  }

  resize() {
    const w = this.canvas.clientWidth || (typeof window !== 'undefined' && window.innerWidth) || 1280;
    const h = this.canvas.clientHeight || (typeof window !== 'undefined' && window.innerHeight) || 720;
    this.viewportWidth = w;
    this.viewportHeight = h;
    const maxAllowed = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, this._pixelRatioCap);
    this._adaptivePixelRatio = Math.min(this._adaptivePixelRatio, maxAllowed);
    this.renderer.setPixelRatio(this._adaptivePixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  _syncCameraTransform() {
    const cs = this.camState;
    // Dynamic zoom-pitch curve: close-up ~0.58 rad cinematic, zoomed-out ~1.05 rad tactical top-down
    const zoomNorm = clamp((cs.dist - MIN_CAM_DIST) / (MAX_CAM_DIST - MIN_CAM_DIST), 0, 1);
    cs.pitch = lerp(0.58, 1.05, Math.pow(zoomNorm, 0.85));

    const groundY = this._heightFn ? clamp(this._heightFn(cs.x, cs.z), -1, 10) * 0.6 : 0;

    // Multi-frequency organic camera shake
    let sx = 0;
    let sy = 0;
    let sz = 0;
    if (cs.shake > 0.002) {
      const t = this.clockTime * 38;
      const amp = cs.shake * 0.42;
      sx = (Math.sin(t * 1.13) + Math.cos(t * 2.41) * 0.5) * amp;
      sy = Math.sin(t * 1.97) * amp * 0.65;
      sz = (Math.cos(t * 1.37) + Math.sin(t * 2.17) * 0.5) * amp;
    }

    const horiz = cs.dist * Math.cos(cs.pitch);
    const height = cs.dist * Math.sin(cs.pitch);
    const sinY = Math.sin(cs.yaw);
    const cosY = Math.cos(cs.yaw);

    this._camTarget.set(cs.x + sx, groundY + sy, cs.z + sz);
    this.camera.position.set(
      this._camTarget.x + sinY * horiz,
      this._camTarget.y + height,
      this._camTarget.z + cosY * horiz
    );
    this.camera.lookAt(this._camTarget);
    this.camera.updateMatrixWorld(true);
  }

  _updateShadowCamera() {
    // Texel-snap shadow focus near camera center to eliminate shadow edge shimmer
    const snap = (this._shadowExtent * 2) / this._shadowMapSize;
    const fx = Math.round(this.camState.x / snap) * snap;
    const fz = Math.round(this.camState.z / snap) * snap;
    this.sunLight.target.position.set(fx, 0, fz);
    this.sunLight.position.set(
      fx + this._sunDir.x * 155,
      this._sunDir.y * 155,
      fz + this._sunDir.z * 155
    );
    this.sunLight.target.updateMatrixWorld();
  }

  update(dt) {
    const step = Math.min(dt, 0.1);
    this.clockTime += step;

    // Gentle Auto-Adaptive Resolution Scaler (keeps sharp Retina floor >= 1.15)
    if (dt > 0.0005 && dt < 0.15) {
      this._avgDt = lerp(this._avgDt, dt, 0.07);
      if (this._avgDt > ADAPTIVE_DT_THRESHOLD) {
        this._slowTimeAccum += step;
        if (this._slowTimeAccum >= ADAPTIVE_TRIGGER_SECONDS) {
          this._slowTimeAccum = 0;
          if (this._adaptivePixelRatio > ADAPTIVE_MIN_PIXEL_RATIO + 0.005) {
            const nextPR = Math.max(
              ADAPTIVE_MIN_PIXEL_RATIO,
              Math.round((this._adaptivePixelRatio - 0.1) * 100) / 100
            );
            this._adaptivePixelRatio = nextPR;
            this._applyPixelRatio(nextPR);
            this._avgDt = 0.018;
          }
        }
      } else {
        this._slowTimeAccum = Math.max(0, this._slowTimeAccum - step * 1.5);
      }
    }

    const cs = this.camState;
    cs.x = damp(cs.x, cs.tx, 11.5, step);
    cs.z = damp(cs.z, cs.tz, 11.5, step);
    cs.yaw = damp(cs.yaw, cs.tyaw, 10.0, step);
    cs.dist = damp(cs.dist, cs.tdist, 9.5, step);
    cs.shake = Math.max(0, cs.shake - step * (2.6 + cs.shake * 2.2));

    // Smooth Ion Storm & Tactical Slow-Mo visual transitions
    this._stormBlend = damp(this._stormBlend, this._stormTarget, 1.4, step);
    this._slowMoBlend = damp(this._slowMoBlend, this._slowMoTarget, 7.5, step);
    if (this._lightningFlash > 0.001) {
      this._lightningFlash = Math.max(0, this._lightningFlash - step * 3.8);
    }

    // Dynamic Ion Storm sunlight dimming + emerald-cyan lightning illumination
    const stormDim = 1 - this._stormBlend * 0.34;
    const boltLift = this._lightningFlash * 1.65;
    this.sunLight.intensity = this._baseSunIntensity * stormDim + boltLift;
    this.hemiLight.intensity = this._baseHemiIntensity * (1 - this._stormBlend * 0.18) + boltLift * 0.4;

    // Brief exposure bloom kick on superweapon detonation
    if (this._exposureKick > 0.001) {
      this._exposureKick = damp(this._exposureKick, 0, 3.2, step);
    }
    this.renderer.toneMappingExposure = this._baseExposure + this._exposureKick;

    this._syncCameraTransform();
    this._updateShadowCamera();

    // Keep War-Sky Dome centered on camera XZ and animate storm clouds
    this.skyDome.position.set(cs.x, -8, cs.z);
    this._skyUniforms.uTime.value = this.clockTime;

    // Update dynamic Point Light pool
    for (let i = 0; i < this._lightPool.length; i++) {
      const slot = this._lightPool[i];
      if (!slot.active) continue;
      slot.age += step;
      if (slot.age >= slot.duration) {
        slot.active = false;
        slot.light.intensity = 0;
      } else {
        const t = slot.age / slot.duration;
        slot.light.intensity = slot.peakIntensity * Math.pow(1 - t, 1.75);
      }
    }

    if (this.postfx) {
      this.postfx.slowMoBlend = this._slowMoBlend;
      this.postfx.stormBlend = this._stormBlend;
      this.postfx.lightningFlash = this._lightningFlash;
      this.postfx.update(step);
    }
  }

  render() {
    const interval = Math.max(1, this._shadowInterval | 0);
    if (this._forceShadowUpdate || (this._frameIdx % interval === 0)) {
      this.renderer.shadowMap.needsUpdate = true;
      this._forceShadowUpdate = false;
    } else {
      this.renderer.shadowMap.needsUpdate = false;
    }
    this._frameIdx++;
    if (this.postfx && this.postfx.enabled) {
      this.postfx.render(this.scene, this.camera, this._baseExposure + this._exposureKick);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose() {
    for (const unsub of this._unsubs) unsub();
    this._unsubs.length = 0;
    if (this.postfx) {
      this.postfx.dispose();
      this.postfx = null;
    }
    if (this._envRT) {
      this._envRT.dispose();
      this._envRT = null;
    }
    this._pmrem?.dispose();
    this.skyDome.geometry.dispose();
    this.skyDome.material.dispose();
    this.renderer.dispose();
  }
}
