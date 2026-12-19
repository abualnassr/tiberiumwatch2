// ============================================================================
// TIBERIUM WATCH V2 — Next-Gen Combat VFX, Instanced Beams, Explosions,
// Superweapons (Ion Cannon & Nuke), Support Powers & World-Space Callouts
// ============================================================================
import * as THREE from '../../vendor/three.module.min.js';
import { clamp, lerp } from '../core/math.js';

const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _v3C = new THREE.Vector3();
const _v3Dir = new THREE.Vector3();
const _v3Up = new THREE.Vector3(0, 1, 0);
const _v3Z = new THREE.Vector3(0, 0, 1);
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _mat4 = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _col = new THREE.Color();
const _size2 = new THREE.Vector2();
const _projOut = { x: 0, y: 0, visible: false };

const MAX_ACTIVE_PARTICLES_DESKTOP = 340;
const MAX_ACTIVE_PARTICLES_MOBILE = 180;
const DEBRIS_CAP_DESKTOP = 96;
const DEBRIS_CAP_MOBILE = 40;

// ----------------------------------------------------------------------------
// GPU-Instanced Procedural Billboard / Ground-Ring Sprite Batch
// aKind.x: 0=glow/core, 1=fireball/flame, 2=shock ring, 3=spark streak, 4=radar sweep
// aKind.w: 0=camera billboard, 1=horizontal ground plane
// ----------------------------------------------------------------------------
function createSpriteBatch(cap, additive) {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;

  const aPos = new Float32Array(cap * 3);
  const aSz = new Float32Array(cap * 4);   // sx, sy, rot, seed
  const aCol = new Float32Array(cap * 4);  // r, g, b, a
  const aKind = new Float32Array(cap * 4); // kind, param1, param2, flatGround

  const posAttr = new THREE.InstancedBufferAttribute(aPos, 3);
  const szAttr = new THREE.InstancedBufferAttribute(aSz, 4);
  const colAttr = new THREE.InstancedBufferAttribute(aCol, 4);
  const kindAttr = new THREE.InstancedBufferAttribute(aKind, 4);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  szAttr.setUsage(THREE.DynamicDrawUsage);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  kindAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('aPos', posAttr);
  geo.setAttribute('aSz', szAttr);
  geo.setAttribute('aCol', colAttr);
  geo.setAttribute('aKind', kindAttr);
  geo.instanceCount = 0;

  const uniforms = { uTime: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms,
    vertexShader: `
      attribute vec3 aPos;
      attribute vec4 aSz;
      attribute vec4 aCol;
      attribute vec4 aKind;
      varying vec2 vUv;
      varying vec4 vCol;
      varying vec4 vKind;
      varying float vSeed;
      void main() {
        vUv = uv;
        vCol = aCol;
        vKind = aKind;
        vSeed = aSz.w;
        vec2 p = position.xy * aSz.xy;
        float c = cos(aSz.z);
        float s = sin(aSz.z);
        vec2 rp = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
        vec3 wp;
        if (aKind.w > 0.5) {
          wp = aPos + vec3(rp.x, 0.0, rp.y);
        } else {
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          wp = aPos + right * rp.x + up * rp.y;
        }
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform float uTime;
      varying vec2 vUv;
      varying vec4 vCol;
      varying vec4 vKind;
      varying float vSeed;

      float hash21(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        return vnoise(p) * 0.55 + vnoise(p * 2.13 + 4.7) * 0.30 + vnoise(p * 4.3 - 2.1) * 0.15;
      }

      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        float r = length(q);
        float k = vKind.x;
        float a = 0.0;
        vec3 col = vCol.rgb;

        if (k < 0.5) {
          // 0: Soft glowing core / plasma flash
          float core = exp(-r * r * 5.2);
          float halo = smoothstep(1.0, 0.0, r);
          a = (core * 0.85 + halo * halo * 0.45) * vCol.a;
          col = mix(col, vec3(1.0), core * 0.55);
        } else if (k < 1.5) {
          // 1: Volumetric soot-capped fireball / billowing battle smoke puff
          float n = fbm(q * 2.6 + vec2(vSeed * 3.7, -uTime * 1.6));
          float edge = smoothstep(1.0, 0.16, r + (n - 0.5) * 0.58);
          a = edge * vCol.a;
          if (vKind.y > 0.5) {
            // Photorealistic Generals oil-fire blast: deep charcoal soot rim -> fiery crimson-orange -> warm amber heart (no flat white blowout!)
            float heat = clamp((1.0 - r * 1.12) + (n - 0.48) * 0.55, 0.0, 1.0);
            vec3 soot = vec3(0.035, 0.03, 0.03);
            vec3 deepRed = col * vec3(0.75, 0.24, 0.04);
            vec3 hotCore = vec3(1.58, 0.86, 0.22);
            vec3 fcol = mix(soot, deepRed, smoothstep(0.18, 0.52, heat));
            fcol = mix(fcol, col * 1.35, smoothstep(0.50, 0.78, heat));
            fcol = mix(fcol, hotCore, smoothstep(0.76, 0.98, heat));
            col = fcol;
          } else {
            // Volumetric top-lit battle smoke / dust puff
            float shade = 0.58 + 0.46 * (0.5 - q.y * 0.5) + (n - 0.5) * 0.30;
            col *= shade;
          }
        } else if (k < 2.5) {
          // 2: Razor-thin realistic air-pressure shockwave ring (never cartoonish bullseye!)
          float thick = clamp(vKind.y, 0.025, 0.075);
          float ring = smoothstep(thick, 0.0, abs(r - 0.86));
          float inner = smoothstep(0.86, 0.55, r) * 0.09 * vKind.z;
          a = (ring * 0.78 + inner) * vCol.a;
          col = mix(col * 1.5, vec3(2.2, 2.0, 1.65), ring * 0.6);
        } else if (k < 3.5) {
          // 3: Blazing HDR spark / tracer flare
          float d = length(vec2(q.x * 2.6, q.y));
          a = smoothstep(1.0, 0.0, d) * vCol.a;
          col = mix(col * 1.9, vec3(2.8, 2.6, 2.2), smoothstep(0.55, 0.0, d) * 0.75);
        } else if (k < 4.5) {
          // 4: Tactical radar sweep ring + rotating wedge
          float ring = smoothstep(0.06, 0.0, abs(r - 0.92)) + smoothstep(0.03, 0.0, abs(r - 0.5)) * 0.45;
          float ang = atan(q.y, q.x);
          float sweep = fract((ang / 6.2831853) - uTime * 0.55);
          float wedge = smoothstep(0.28, 0.0, sweep) * step(r, 0.93) * 0.42;
          a = (ring * 0.9 + wedge) * vCol.a;
          col *= 1.65;
        } else {
          // 5: Crisp HDR directional / 6-point muzzle flash starburst
          float ang = atan(q.y, q.x);
          float core = exp(-r * r * 10.5);
          float rays6 = pow(abs(cos(ang * 3.0 + vSeed)), 7.0) * smoothstep(1.0, 0.04, r);
          float rays4 = pow(abs(cos(ang * 2.0 - vSeed * 0.7)), 10.0) * smoothstep(0.92, 0.05, r) * 0.65;
          float halo = smoothstep(0.75, 0.0, r) * 0.35;
          float intensity = core * 1.15 + rays6 * 0.95 + rays4 + halo;
          a = clamp(intensity, 0.0, 1.0) * vCol.a;
          col = mix(col * 1.85, vec3(3.0, 2.75, 2.1), clamp(core * 0.95 + rays6 * 0.45, 0.0, 1.0));
        }

        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = additive ? 22 : 18;
  return {
    cap,
    n: 0,
    geo,
    mat,
    mesh,
    uniforms,
    aPos,
    aSz,
    aCol,
    aKind,
    attrs: [posAttr, szAttr, colAttr, kindAttr],
    reset() {
      this.n = 0;
    },
    push(x, y, z, sx, sy, rot, seed, r, g, b, a, kind, p1 = 0, p2 = 0, flat = 0) {
      if (this.n >= this.cap) return;
      const i = this.n++;
      const i3 = i * 3;
      const i4 = i * 4;
      this.aPos[i3] = x;
      this.aPos[i3 + 1] = y;
      this.aPos[i3 + 2] = z;
      this.aSz[i4] = sx;
      this.aSz[i4 + 1] = sy;
      this.aSz[i4 + 2] = rot;
      this.aSz[i4 + 3] = seed;
      this.aCol[i4] = r;
      this.aCol[i4 + 1] = g;
      this.aCol[i4 + 2] = b;
      this.aCol[i4 + 3] = a;
      this.aKind[i4] = kind;
      this.aKind[i4 + 1] = p1;
      this.aKind[i4 + 2] = p2;
      this.aKind[i4 + 3] = flat;
    },
    flush() {
      this.geo.instanceCount = this.n;
      this.mesh.visible = this.n > 0;
      if (this.n > 0) {
        for (const attr of this.attrs) {
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, this.n * attr.itemSize);
          attr.needsUpdate = true;
        }
      }
    },
    dispose() {
      this.geo.dispose();
      this.mat.dispose();
    },
  };
}

// ----------------------------------------------------------------------------
// GPU-Instanced Volumetric Energy / Tracer Beam Batch (Crossed 3D Quads)
// ----------------------------------------------------------------------------
function createBeamBatch(cap) {
  // Crossed-quad geometry spanning Z in [0, 1], width X/Y in [-0.5, 0.5]
  const positions = new Float32Array([
    // Horizontal quad
    -0.5, 0, 0,  0.5, 0, 0,  0.5, 0, 1,  -0.5, 0, 1,
    // Vertical quad
     0, -0.5, 0,  0, 0.5, 0,  0, 0.5, 1,   0, -0.5, 1,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,  0, 1,
  ]);
  const indices = new Uint16Array([
    0, 1, 2,  0, 2, 3,
    4, 5, 6,  4, 6, 7,
  ]);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));

  const aStart = new Float32Array(cap * 3);
  const aEnd = new Float32Array(cap * 3);
  const aCol = new Float32Array(cap * 4);
  const aMeta = new Float32Array(cap * 4); // width, coreWhite, pulseFreq, seed

  const startAttr = new THREE.InstancedBufferAttribute(aStart, 3);
  const endAttr = new THREE.InstancedBufferAttribute(aEnd, 3);
  const colAttr = new THREE.InstancedBufferAttribute(aCol, 4);
  const metaAttr = new THREE.InstancedBufferAttribute(aMeta, 4);
  startAttr.setUsage(THREE.DynamicDrawUsage);
  endAttr.setUsage(THREE.DynamicDrawUsage);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  metaAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('aStart', startAttr);
  geo.setAttribute('aEnd', endAttr);
  geo.setAttribute('aCol', colAttr);
  geo.setAttribute('aMeta', metaAttr);
  geo.instanceCount = 0;

  const uniforms = { uTime: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader: `
      attribute vec3 aStart;
      attribute vec3 aEnd;
      attribute vec4 aCol;
      attribute vec4 aMeta;
      varying vec2 vUv;
      varying vec4 vCol;
      varying vec4 vMeta;
      void main() {
        vUv = uv;
        vCol = aCol;
        vMeta = aMeta;
        vec3 delta = aEnd - aStart;
        float len = max(0.001, length(delta));
        vec3 dir = delta / len;
        vec3 refUp = abs(dir.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
        vec3 right = normalize(cross(refUp, dir));
        vec3 up = cross(dir, right);
        float w = aMeta.x;
        vec3 wp = aStart + right * (position.x * w) + up * (position.y * w) + dir * (position.z * len);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform float uTime;
      varying vec2 vUv;
      varying vec4 vCol;
      varying vec4 vMeta;
      void main() {
        float across = abs(vUv.x * 2.0 - 1.0);
        float core = exp(-across * across * 9.5);
        float aura = smoothstep(1.0, 0.0, across);
        float endFade = smoothstep(0.0, 0.04, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
        float wave = 0.85 + 0.25 * sin(vUv.y * 18.0 - uTime * vMeta.z + vMeta.w);
        float a = (core * 0.96 + aura * aura * 0.52) * endFade * wave * vCol.a;
        vec3 col = mix(vCol.rgb * 1.95, vec3(3.1, 3.0, 2.85), core * vMeta.y);
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 23;
  return {
    cap,
    n: 0,
    geo,
    mat,
    mesh,
    uniforms,
    aStart,
    aEnd,
    aCol,
    aMeta,
    attrs: [startAttr, endAttr, colAttr, metaAttr],
    reset() {
      this.n = 0;
    },
    push(sx, sy, sz, ex, ey, ez, r, g, b, a, width, coreWhite = 0.72, pulseFreq = 26, seed = 0) {
      if (this.n >= this.cap) return;
      const i = this.n++;
      const i3 = i * 3;
      const i4 = i * 4;
      this.aStart[i3] = sx;
      this.aStart[i3 + 1] = sy;
      this.aStart[i3 + 2] = sz;
      this.aEnd[i3] = ex;
      this.aEnd[i3 + 1] = ey;
      this.aEnd[i3 + 2] = ez;
      this.aCol[i4] = r;
      this.aCol[i4 + 1] = g;
      this.aCol[i4 + 2] = b;
      this.aCol[i4 + 3] = a;
      this.aMeta[i4] = width;
      this.aMeta[i4 + 1] = coreWhite;
      this.aMeta[i4 + 2] = pulseFreq;
      this.aMeta[i4 + 3] = seed;
    },
    flush() {
      this.geo.instanceCount = this.n;
      this.mesh.visible = this.n > 0;
      if (this.n > 0) {
        for (const attr of this.attrs) {
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, this.n * attr.itemSize);
          attr.needsUpdate = true;
        }
      }
    },
    dispose() {
      this.geo.dispose();
      this.mat.dispose();
    },
  };
}

// ============================================================================
// VFXSystem — Next-Gen Combat Visuals, Superweapons, Support Powers & Callouts
// ============================================================================
export class VFXSystem {
  constructor(sceneRenderer, bus) {
    this.sceneRenderer = sceneRenderer;
    this.scene = sceneRenderer.scene;
    this.camera = sceneRenderer.camera;
    this.bus = bus;
    this.isMobile = !!sceneRenderer?.isMobile;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'VFXRoot';
    this.scene.add(this.rootGroup);

    // Tight particle budget (135 mobile / 240 desktop) for locked 60 FPS even during huge battles
    this.maxParticles = this.isMobile ? MAX_ACTIVE_PARTICLES_MOBILE : MAX_ACTIVE_PARTICLES_DESKTOP;

    // GPU-instanced render layers (compact dynamic GPU buffers, zero shadow-pass cost)
    this.addBatch = createSpriteBatch(this.isMobile ? 380 : 640, true);
    this.alphaBatch = createSpriteBatch(this.isMobile ? 260 : 420, false);
    this.beamBatch = createBeamBatch(this.isMobile ? 220 : 320);
    this.addBatch.mesh.castShadow = false;
    this.addBatch.mesh.receiveShadow = false;
    this.alphaBatch.mesh.castShadow = false;
    this.alphaBatch.mesh.receiveShadow = false;
    this.beamBatch.mesh.castShadow = false;
    this.beamBatch.mesh.receiveShadow = false;
    this.rootGroup.add(this.addBatch.mesh);
    this.rootGroup.add(this.alphaBatch.mesh);
    this.rootGroup.add(this.beamBatch.mesh);

    // Instanced 3D flying hot debris shards (36 mobile / 88 desktop)
    this.debrisCap = this.isMobile ? DEBRIS_CAP_MOBILE : DEBRIS_CAP_DESKTOP;
    this.debrisGeo = new THREE.DodecahedronGeometry(0.24, 0);
    this.debrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.5,
      emissive: 0x381204,
      emissiveIntensity: 0.8,
    });
    this.debrisMesh = new THREE.InstancedMesh(this.debrisGeo, this.debrisMat, this.debrisCap);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.debrisCap * 3), 3);
    this.debrisMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.castShadow = false;
    this.debrisMesh.receiveShadow = false;
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.count = 0;
    this.rootGroup.add(this.debrisMesh);

    // Shared 3D effect geometries (shock domes, rail rings, sonic arcs, superweapons)
    this._geo = {
      torusRing: new THREE.TorusGeometry(1, 0.08, 8, 24),
      dome: new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52),
      column: new THREE.CylinderGeometry(1, 1, 1, 20, 1, true),
      torusCloud: new THREE.TorusGeometry(1, 0.42, 12, 24),
      warhead: new THREE.ConeGeometry(0.65, 4.2, 8),
      dropPod: new THREE.CylinderGeometry(0.45, 0.72, 2.2, 6),
      orcaWing: new THREE.BoxGeometry(3.8, 0.22, 1.4),
      orcaBody: new THREE.ConeGeometry(0.65, 3.4, 6),
    };

    // Active pools
    this.particles = [];      // Additive & alpha dynamic particles (capped <= maxParticles)
    this.beams = [];          // Timed energy beams
    this.debris = [];         // 3D tumbling debris shards
    this.visualProjs = [];    // Visual projectiles (fallback & support power salvos)
    this.meshEffects = [];    // 3D animated meshes (rail rings, sonic arcs, shock domes, superweapons)
    this.delayedBlasts = [];  // Staggered secondary detonations on building destruction
    this.radarScans = [];     // Active radar scan rings
    this.nukeFallouts = [];   // Lingering green radioactive ground pools
    this.ionCharges = [];     // Active 3s spiraling Ion Cannon sky beam arrays
    this.nukeDescents = [];   // Descending nuclear warheads
    this.flybys = [];         // Support power Orca / Stealth Bomber flybys
    this.dropPods = [];       // Orbital Zone Trooper drop pods
    this.burningSites = [];   // Persistent 12-16s burning oil-fire wrecks & scorched craters

    this._elapsed = 0;
    this._hasSimProjectiles = false;
    this._simProjTrailAccum = 0;
    this._dustAccum = 0;

    // Cached viewport dimensions (updated via sceneRenderer in-memory size / resize event — zero per-frame DOM reads!)
    this._viewW = (typeof window !== 'undefined' && window.innerWidth) || 1280;
    this._viewH = (typeof window !== 'undefined' && window.innerHeight) || 720;
    this._onWindowResize = () => {
      if (typeof window !== 'undefined') {
        this._viewW = window.innerWidth || this._viewW;
        this._viewH = window.innerHeight || this._viewH;
      }
      this._refreshViewportCache();
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', this._onWindowResize, { passive: true });
    }
    this._refreshViewportCache();

    // World-space projected DOM callout layer
    this.callouts = [];
    this._calloutLayer = null;
    this._calloutPool = [];
    this._initCalloutOverlay();

    // Wire EventBus listeners
    this._unsubs = [];
    this._bindEvents();
  }

  _refreshViewportCache() {
    const sr = this.sceneRenderer;
    if (!sr) return;
    if (sr.viewportWidth > 0 && sr.viewportHeight > 0) {
      this._viewW = sr.viewportWidth;
      this._viewH = sr.viewportHeight;
      return;
    }
    if (sr.viewWidth > 0 && sr.viewHeight > 0) {
      this._viewW = sr.viewWidth;
      this._viewH = sr.viewHeight;
      return;
    }
    if (sr.width > 0 && sr.height > 0) {
      this._viewW = sr.width;
      this._viewH = sr.height;
      return;
    }
    if (sr.renderer && typeof sr.renderer.getSize === 'function') {
      sr.renderer.getSize(_size2);
      if (_size2.x > 0 && _size2.y > 0) {
        this._viewW = _size2.x;
        this._viewH = _size2.y;
      }
    }
  }

  // Priority-aware particle insertion strictly capped at this.maxParticles (<= 260):
  // priority 2 = muzzle starbursts, shockwave rings, explosion core flashes (always admitted; evicts low-prio smoke/sparks)
  // priority 1 = fireball bursts, flame jets, impact glints (admitted or evicts prio-0 smoke/sparks)
  // priority 0 = smoke puffs, contrails, ambient sparks (dropped cleanly when at cap)
  _pushParticle(pt, priority = 0, softReserve = 0) {
    const cap = this.maxParticles;
    const len = this.particles.length;
    if (priority === 0 && len >= cap - softReserve) return false;
    pt._prio = priority;
    if (len < cap) {
      this.particles.push(pt);
      return true;
    }
    // Evict a lower-priority particle (oldest / most progressed first) so high-impact VFX always stay crisp
    let evictIdx = -1;
    let bestProgress = -1;
    for (let i = 0; i < len; i++) {
      const cur = this.particles[i];
      if ((cur._prio || 0) < priority) {
        const prog = cur.dur > 0 ? cur.t / cur.dur : 1;
        if (prog > bestProgress) {
          bestProgress = prog;
          evictIdx = i;
        }
      }
    }
    if (evictIdx >= 0) {
      this.particles[evictIdx] = pt;
      return true;
    }
    if (priority >= 2) {
      // Even under extreme load, keep fresh muzzle/shockwave flashes by replacing the most faded particle
      let oldestIdx = 0;
      let maxProg = -1;
      for (let i = 0; i < len; i++) {
        const cur = this.particles[i];
        const prog = cur.dur > 0 ? cur.t / cur.dur : 1;
        if (prog > maxProg) {
          maxProg = prog;
          oldestIdx = i;
        }
      }
      this.particles[oldestIdx] = pt;
      return true;
    }
    return false;
  }

  _initCalloutOverlay() {
    if (typeof document === 'undefined') return;
    const host =
      (this.sceneRenderer &&
        this.sceneRenderer.renderer &&
        this.sceneRenderer.renderer.domElement &&
        this.sceneRenderer.renderer.domElement.parentElement) ||
      document.body;
    const layer = document.createElement('div');
    layer.className = 'tw-vfx-callouts';
    layer.style.cssText =
      'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:18;font-family:"Rajdhani","Orbitron",ui-monospace,monospace;';
    host.appendChild(layer);
    this._calloutLayer = layer;
  }

  _flashLight(x, y, z, colorHex, intensity, duration, distance = 28) {
    if (this.sceneRenderer && typeof this.sceneRenderer.flashLight === 'function') {
      this.sceneRenderer.flashLight(x, y, z, colorHex, intensity, duration, distance);
    }
  }

  _addShake(amount) {
    if (this.sceneRenderer && typeof this.sceneRenderer.addShake === 'function') {
      this.sceneRenderer.addShake(amount);
    }
  }

  _groundY(state, x, z) {
    if (state && state.map && typeof state.map.heightAt === 'function') {
      return state.map.heightAt(x, z);
    }
    return 0;
  }

  // --------------------------------------------------------------------------
  // EventBus Subscriptions (Canonical game/core/events.js contracts)
  // --------------------------------------------------------------------------
  _bindEvents() {
    if (!this.bus) return;
    const on = (evt, fn) => this._unsubs.push(this.bus.on(evt, fn));

    on('match:start', () => this.clearAll());
    on('match:end', () => {
      for (const c of this.callouts) this._releaseCalloutEl(c.el);
      this.callouts.length = 0;
    });

    on('weapon:fired', (ev) => {
      if (!ev) return;
      this._onWeaponFired(ev);
    });

    on('projectile:impact', (ev) => {
      if (!ev) return;
      const wpn = ev.wpn || 'cannon';
      const y = ev.y ?? 0.5;
      // Light hitscan (gun/sniper) -> crisp armor ricochet spark glint without full fireball explosion
      if (wpn === 'gun' || wpn === 'sniper') {
        this._spawnRicochetSparks(ev.x, y, ev.z, wpn === 'sniper' ? 9 : 4, wpn === 'sniper' ? 0x8cf0ff : 0xffd270, 0.7);
        return;
      }
      const isHeavyImpact =
        wpn === 'cannon' ||
        wpn === 'railgun' ||
        wpn === 'laser' ||
        wpn === 'obelisk' ||
        wpn === 'rocket' ||
        wpn === 'artillery' ||
        wpn === 'sonic' ||
        wpn === 'epic' ||
        wpn === 'bomb';
      const isShockwaveWpn =
        wpn === 'railgun' ||
        wpn === 'obelisk' ||
        wpn === 'sonic' ||
        wpn === 'artillery' ||
        wpn === 'epic' ||
        wpn === 'bomb' ||
        (wpn === 'cannon' && (ev.splash || 0) >= 1.4);

      const scale = ev.splash
        ? clamp(ev.splash * 0.44, 0.95, 3.3)
        : wpn === 'obelisk' || wpn === 'epic'
        ? 1.75
        : wpn === 'railgun'
        ? 1.25
        : 0.9;
      const style = ev.blueTib
        ? 'blueTib'
        : wpn === 'sonic'
        ? 'sonic'
        : wpn === 'railgun'
        ? 'rail'
        : wpn === 'flame'
        ? 'flame'
        : 'fire';

      this.spawnExplosion(ev.x, y, ev.z, scale, style, { heavyShockwave: isShockwaveWpn });

      // Metallic armor ricochet spark showers on heavy weapon impacts!
      if (isHeavyImpact) {
        const sparkCol =
          wpn === 'railgun' || wpn === 'sonic'
            ? 0x6ef0ff
            : wpn === 'laser' || wpn === 'obelisk'
            ? 0xff4638
            : 0xffcc58;
        const sparkCnt =
          wpn === 'artillery' || wpn === 'bomb' || wpn === 'obelisk' || wpn === 'epic'
            ? 18
            : wpn === 'railgun' || wpn === 'sonic'
            ? 15
            : 12;
        this._spawnRicochetSparks(ev.x, y + 0.35, ev.z, sparkCnt, sparkCol, scale >= 1.5 ? 1.25 : 1.0);
      }

      // Expanding translucent concussion shockwave dome/ring on heavy Mammoth/Railgun/Obelisk/Sonic/Artillery blasts!
      if (isShockwaveWpn) {
        const ringCol =
          wpn === 'railgun' || wpn === 'sonic'
            ? 0x4ce4ff
            : wpn === 'obelisk'
            ? 0xff3642
            : 0xffa84c;
        this._spawnShockwaveRing(ev.x, y + 0.25, ev.z, clamp(scale * 3.4, 3.6, 11.5), ringCol, true);
      }
    });

    on('tib:exploded', (ev) => {
      if (!ev) return;
      const scale = clamp((ev.radius || 7) * 0.36, 1.8, 4.5);
      this.spawnExplosion(ev.x, ev.y ?? 0.6, ev.z, scale, 'blueTib', { isDestruction: true, heavyShockwave: true });
      this._spawnShockwaveRing(ev.x, (ev.y ?? 0.6) + 0.3, ev.z, scale * 3.8, 0x38e8ff, true);
      this._addShake(0.85);
    });

    on('unit:killed', (ev) => {
      if (!ev || !ev.unit) return;
      const u = ev.unit;
      const isInf = (u.spec && ((u.spec.squadSize || 1) > 1 || u.spec.armor === 'inf')) || false;
      const scale = isInf ? 0.55 : clamp((u.radius || 1.6) * 0.9, 1.2, 3.5);
      const y = (u.y || 0) + (u.spec && u.spec.air ? 5.5 : 0.85);
      this.spawnExplosion(u.x, y, u.z, scale, 'fire', { isDestruction: !isInf, heavyShockwave: !isInf && scale >= 1.5 });
      if (!isInf) {
        this._spawnRicochetSparks(u.x, y + 0.4, u.z, clamp(Math.round(12 + scale * 5), 14, 28), 0xffb844, 1.25);
        if (scale > 1.7) this._addShake(0.5);
      }
    });

    on('unit:promoted', (ev) => {
      if (!ev || !ev.unit) return;
      const u = ev.unit;
      const vet = ev.vet || u.vet || 1;
      const label = vet >= 3 ? '★★★ HEROIC' : vet === 2 ? '★★ ELITE' : '★ VETERAN';
      this.spawnCallout(u.x, (u.y || 0) + 3.2, u.z, label, vet >= 3 ? '#ff5858' : '#ffd84d');
      // Golden promotion burst ring
      this._pushParticle({
        additive: true,
        x: u.x, y: (u.y || 0) + 0.35, z: u.z,
        vx: 0, vy: 0.4, vz: 0,
        sx0: 1.2, sx1: 6.5, sy0: 1.2, sy1: 6.5,
        rot: 0, vrot: 0, seed: Math.random() * 10,
        r: 1.0, g: 0.84, b: 0.25, a: 0.95,
        kind: 2, p1: 0.14, p2: 0.5, flat: 1,
        t: 0, dur: 0.75, drag: 0, grav: 0,
      }, 2);
    });

    on('building:destroyed', (ev) => {
      if (!ev || !ev.building) return;
      const b = ev.building;
      if (ev.sold) {
        this._spawnSparks(b.x, (b.y || 0) + 1.4, b.z, 10, 0xf2b830);
        return;
      }
      const scale = clamp((b.radius || 3.5) * 0.76, 1.9, 4.6);
      this.spawnExplosion(b.x, (b.y || 0) + 1.45, b.z, scale, 'fire', { isDestruction: true, heavyShockwave: true });
      this._spawnShockwaveRing(b.x, (b.y || 0) + 0.45, b.z, scale * 3.8, 0xff8c32, true);
      this._spawnRicochetSparks(b.x, (b.y || 0) + 1.6, b.z, 18, 0xffc048, 1.35);
      // Secondary staggered fiery detonations across building footprint
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + Math.random() * 0.8;
        const r = (b.radius || 3) * (0.45 + Math.random() * 0.35);
        this.delayedBlasts.push({
          delay: 0.12 + i * 0.14,
          x: b.x + Math.cos(a) * r,
          y: (b.y || 0) + 0.9 + Math.random() * 1.6,
          z: b.z + Math.sin(a) * r,
          scale: scale * (0.62 + (i === 2 ? 0.14 : 0)),
          style: 'fire',
        });
      }
      this._addShake(1.05);
    });

    on('building:captured', (ev) => {
      if (!ev || !ev.building) return;
      const b = ev.building;
      this.spawnCallout(b.x, (b.y || 0) + 4.0, b.z, 'CAPTURED!', '#4cc3ff');
      this._pushParticle({
        additive: true,
        x: b.x, y: (b.y || 0) + 0.4, z: b.z,
        vx: 0, vy: 0, vz: 0,
        sx0: b.radius * 1.2, sx1: b.radius * 3.4, sy0: b.radius * 1.2, sy1: b.radius * 3.4,
        rot: 0, vrot: 0, seed: 1,
        r: 0.3, g: 0.85, b: 1.0, a: 0.9,
        kind: 2, p1: 0.14, p2: 0.4, flat: 1,
        t: 0, dur: 0.85, drag: 0, grav: 0,
      }, 2);
    });

    on('husk:created', (ev) => {
      const h = (ev && ev.husk) || ev;
      if (!h) return;
      this.spawnCallout(h.x, (h.y || 0) + 4.2, h.z, 'HUSK!', '#ffd858');
      this._spawnDamageSmoke(h.x, (h.y || 0) + 1.2, h.z, 1.5, true);
      this._spawnRicochetSparks(h.x, (h.y || 0) + 1.4, h.z, 14, 0xffaa38, 1.0);
    });

    on('husk:revived', (ev) => {
      const target = (ev && (ev.unit || ev.husk)) || null;
      if (!target) return;
      this.spawnCallout(target.x, (target.y || 0) + 4.2, target.z, 'HUSK REVIVED', '#44ff88');
      this._spawnSparks(target.x, (target.y || 0) + 1.8, target.z, 22, 0x4cc3ff);
    });

    on('bridge:destroyed', (ev) => {
      if (!ev || !ev.bridge) return;
      const br = ev.bridge;
      this.spawnExplosion(br.x, 1.5, br.z, 3.6, 'fire', { isDestruction: true, heavyShockwave: true });
      this.spawnCallout(br.x, 4.5, br.z, 'BRIDGE DESTROYED', '#ff6448');
      this._addShake(1.1);
    });

    on('bridge:repaired', (ev) => {
      if (!ev || !ev.bridge) return;
      const br = ev.bridge;
      this.spawnCallout(br.x, 4.5, br.z, 'BRIDGE REPAIRED', '#4ce2ff');
      this._spawnSparks(br.x, 1.5, br.z, 20, 0x4cc3ff);
    });

    on('garrison:cleared', (ev) => {
      if (!ev) return;
      this.spawnExplosion(ev.x, (ev.y || 0) + 2.2, ev.z, 1.8, 'flame');
      this.spawnCallout(ev.x, (ev.y || 0) + 5.2, ev.z, 'GARRISON CLEARED', '#ff8c32');
    });

    on('unit:promoted', (ev) => {
      const u = ev && ev.unit;
      if (!u) return;
      const vet = ev.vet || u.vet || 1;
      const hex = vet >= 3 ? 0xff4c58 : vet === 2 ? 0x52e0ff : 0xffd84d;
      const y = (u.y || 0) + 0.5;
      this._spawnShockwaveRing(u.x, y, u.z, Math.max(3.2, (u.radius || 1.2) * 2.8), hex, false);
      this._spawnRisingSparks(u.x, y + 0.6, u.z, 12 + vet * 4, hex);
    });

    on('meteor:strike', (ev) => {
      if (!ev) return;
      this._spawnMeteorStrike(ev.x ?? 0, ev.y ?? 0, ev.z ?? 0);
    });

    on('power:activated', (ev) => {
      if (!ev) return;
      this._onPowerActivated(ev);
    });

    on('superweapon:fired', (ev) => {
      const strike = (ev && ev.strike) || ev;
      if (!strike) return;
      this._onSuperweaponFired(strike);
    });

    on('superweapon:impact', (ev) => {
      const strike = (ev && ev.strike) || ev;
      if (!strike) return;
      this._onSuperweaponImpact(strike);
    });

    on('popup:text', (ev) => {
      if (!ev || !ev.text) return;
      this.spawnCallout(ev.x, ev.y ?? 2.8, ev.z, ev.text, ev.color || '#ffd84d');
    });

    // Persistent billowing dark damage smoke plumes (supports both vfx:damageSmoke & vfx:smoke)
    const onSmoke = (ev) => {
      if (!ev) return;
      this._spawnDamageSmoke(ev.x, ev.y, ev.z, ev.scale || 1, !!ev.fire);
    };
    on('vfx:damageSmoke', onSmoke);
    on('vfx:smoke', onSmoke);

    on('vfx:spark', (ev) => {
      if (!ev) return;
      if (ev.rising) {
        this._spawnRisingSparks(ev.x, ev.y, ev.z, ev.count || 4, ev.color || 0x4ce8ff);
      } else {
        this._spawnSparks(ev.x, ev.y, ev.z, ev.count || 6, ev.color || 0x58d8ff);
      }
    });
  }

  // --------------------------------------------------------------------------
  // Weapon VFX (Bullets, Sniper, Railguns, Lasers, Obelisk, Sonic, Flame, Shells)
  // --------------------------------------------------------------------------
  _onWeaponFired(ev) {
    const { wpn, sx, sy, sz, tx, ty, tz, heroic, upgraded } = ev;
    const y0 = sy ?? 1.2;
    const y1 = ty ?? 1.0;

    // Unit direction vector from muzzle toward target
    const dx = (tx ?? sx) - sx;
    const dy = y1 - y0;
    const dz = (tz ?? sz) - sz;
    const dist3 = Math.max(0.001, Math.hypot(dx, dy, dz));
    const nx = dx / dist3;
    const ny = dy / dist3;
    const nz = dz / dist3;

    const srcType = ev.src && ev.src.type;
    const isSuperHeavy =
      srcType === 'gdi_mammoth' ||
      srcType === 'gdi_jugg' ||
      srcType === 'gdi_marv' ||
      srcType === 'nod_redeemer' ||
      srcType === 'nod_avatar';

    if (wpn === 'gun' || wpn === 'aa') {
      // Crisp starburst muzzle flash
      this._muzzleFlash(
        sx, y0, sz,
        heroic ? [1.0, 0.38, 0.24] : [1.0, 0.86, 0.44],
        wpn === 'aa' ? 1.7 : 1.05,
        nx, ny, nz, true
      );
      // Fast tracer beam
      this.beams.push({
        sx, sy: y0, sz, ex: tx, ey: y1, ez: tz,
        r: heroic ? 1.0 : 1.0,
        g: heroic ? 0.25 : 0.85,
        b: heroic ? 0.22 : 0.42,
        a: 0.88, width: wpn === 'aa' ? 0.3 : 0.17,
        coreWhite: 0.82, pulseFreq: 40, seed: Math.random() * 10,
        t: 0, dur: 0.11,
      });
      if (wpn === 'aa') {
        // Flak burst puff + armor sparks at target
        this.spawnExplosion(tx, y1, tz, 0.72, 'fire');
        this._spawnRicochetSparks(tx, y1, tz, 7, 0xffc855, 0.85);
      }
    } else if (wpn === 'sniper') {
      this._muzzleFlash(sx, y0, sz, [0.85, 0.96, 1.0], 1.25, nx, ny, nz, true);
      // Crisp high-velocity vapor trail
      this.beams.push({
        sx, sy: y0, sz, ex: tx, ey: y1, ez: tz,
        r: 0.72, g: 0.92, b: 1.0, a: 0.94,
        width: 0.15, coreWhite: 0.92, pulseFreq: 18, seed: Math.random() * 10,
        t: 0, dur: 0.42,
      });
      this._spawnRicochetSparks(tx, y1, tz, 8, 0x88e8ff, 0.8);
    } else if (wpn === 'railgun') {
      // Iconic piercing cyan GDI Railgun + directional starburst + hot barrel smoke + shock rings!
      this._muzzleFlash(sx, y0, sz, [0.42, 0.92, 1.0], isSuperHeavy ? 2.9 : 2.4, nx, ny, nz, true);
      this._spawnBarrelSmoke(sx, y0, sz, nx, ny, nz, isSuperHeavy ? 1.35 : 1.0, [0.45, 0.75, 0.88]);
      this._flashLight(sx, y0 + 0.5, sz, 0x4ce2ff, 5.2, 0.22, 24);
      this._flashLight(tx, y1 + 0.5, tz, 0x4ce2ff, 6.2, 0.28, 28);

      const cr = heroic ? 0.55 : 0.28;
      const cg = heroic ? 0.95 : 0.86;
      const cb = 1.0;
      this.beams.push({
        sx, sy: y0, sz, ex: tx, ey: y1, ez: tz,
        r: cr, g: cg, b: cb, a: 1.0,
        width: upgraded ? 0.64 : 0.5,
        coreWhite: 0.94, pulseFreq: 32, seed: Math.random() * 10,
        t: 0, dur: 0.44,
      });
      // Outer plasma sheath
      this.beams.push({
        sx, sy: y0, sz, ex: tx, ey: y1, ez: tz,
        r: 0.18, g: 0.62, b: 1.0, a: 0.58,
        width: upgraded ? 1.3 : 0.98,
        coreWhite: 0.2, pulseFreq: 14, seed: Math.random() * 10,
        t: 0, dur: 0.52,
      });

      // Concentric 3D shock rings spaced along the railgun beam!
      _v3A.set(sx, y0, sz);
      _v3B.set(tx, y1, tz);
      _v3Dir.subVectors(_v3B, _v3A);
      const len = _v3Dir.length();
      if (len > 1.5) {
        _v3Dir.divideScalar(len);
        _quat.setFromUnitVectors(_v3Z, _v3Dir);
        const ringCount = clamp(Math.floor(len / 4.2), 3, 7);
        for (let i = 1; i <= ringCount; i++) {
          const f = i / (ringCount + 0.8);
          const mat = new THREE.MeshBasicMaterial({
            color: 0x60e8ff,
            transparent: true,
            opacity: 0.88,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          const ring = new THREE.Mesh(this._geo.torusRing, mat);
          ring.position.lerpVectors(_v3A, _v3B, f);
          ring.quaternion.copy(_quat);
          ring.scale.setScalar(0.32);
          this.rootGroup.add(ring);
          this.meshEffects.push({
            mesh: ring,
            mat,
            t: 0,
            dur: 0.46,
            onUpdate: (p, m, mt) => {
              m.scale.setScalar(0.32 + p * 1.55);
              mt.opacity = (1 - p) * (1 - p) * 0.88;
            },
          });
        }
      }
      this._spawnRicochetSparks(tx, y1, tz, 14, 0x5ceeff, 1.15);
    } else if (wpn === 'laser' || wpn === 'obelisk' || wpn === 'epic') {
      const isObelisk = wpn === 'obelisk';
      const isEpic = wpn === 'epic';
      const isGdiEpic = isEpic && ev.src && ev.src.faction === 'gdi';
      const r = isGdiEpic ? 0.35 : 1.0;
      const g = isGdiEpic ? 0.88 : (isObelisk ? 0.14 : 0.22);
      const b = isGdiEpic ? 1.0 : (isObelisk ? 0.18 : 0.26);

      const width = isObelisk ? 1.18 : isEpic ? 0.98 : 0.44;
      const dur = isObelisk ? 0.65 : isEpic ? 0.5 : 0.28;
      this.beams.push({
        sx, sy: y0, sz, ex: tx, ey: y1, ez: tz,
        r, g, b, a: 1.0, width, coreWhite: 0.94, pulseFreq: 38, seed: Math.random() * 10,
        t: 0, dur,
      });
      if (isObelisk || isEpic) {
        this.beams.push({
          sx, sy: y0, sz, ex: tx, ey: y1, ez: tz,
          r, g: g * 0.7, b: b * 0.7, a: 0.58,
          width: width * 2.25, coreWhite: 0.15, pulseFreq: 22, seed: 2,
          t: 0, dur: dur * 1.15,
        });
        this._addShake(isObelisk ? 0.55 : 0.65);
      } else {
        this._spawnRicochetSparks(tx, y1, tz, 10, 0xff3848, 0.95);
      }
      this._muzzleFlash(sx, y0, sz, [r, g, b], isObelisk ? 3.4 : 1.7, nx, ny, nz, true);
      this._flashLight(sx, y0, sz, isGdiEpic ? 0x4ce2ff : 0xff2238, isObelisk ? 8 : 4, dur, isObelisk ? 38 : 22);
      this._flashLight(tx, y1, tz, isGdiEpic ? 0x4ce2ff : 0xff2838, isObelisk ? 9 : 4.5, dur, 34);
    } else if (wpn === 'sonic') {
      // Sonic Emitter expanding blue shockwave arcs traveling from source to target
      this._muzzleFlash(sx, y0, sz, [0.35, 0.88, 1.0], 2.7, nx, ny, nz, true);
      this._flashLight(sx, y0, sz, 0x38c8ff, 6.5, 0.35, 30);
      _v3A.set(sx, y0, sz);
      _v3B.set(tx, y1, tz);
      _v3Dir.subVectors(_v3B, _v3A);
      const dist = _v3Dir.length();
      if (dist > 0.5) {
        _v3Dir.divideScalar(dist);
        _quat.setFromUnitVectors(_v3Z, _v3Dir);
        for (let i = 0; i < 4; i++) {
          const delay = i * 0.055;
          const mat = new THREE.MeshBasicMaterial({
            color: 0x44d8ff,
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          });
          const ring = new THREE.Mesh(this._geo.torusRing, mat);
          ring.position.copy(_v3A);
          ring.quaternion.copy(_quat);
          this.rootGroup.add(ring);
          const startPos = _v3A.clone();
          const endPos = _v3B.clone();
          this.meshEffects.push({
            mesh: ring,
            mat,
            t: -delay,
            dur: 0.42,
            onUpdate: (p, m, mt) => {
              if (p < 0) {
                m.visible = false;
                return;
              }
              m.visible = true;
              m.position.lerpVectors(startPos, endPos, p);
              m.scale.setScalar(0.85 + p * 3.6);
              mt.opacity = (1 - p) * 0.9;
            },
          });
        }
      }
    } else if (wpn === 'flame') {
      // Roaring fiery particle cone from Flame Tank / Black Hand
      const flameCnt =
        this.particles.length > this.maxParticles * 0.65
          ? (this.isMobile ? 4 : 6)
          : (this.isMobile ? 6 : 9);
      for (let i = 0; i < flameCnt; i++) {
        const spd = (10 + Math.random() * 10) * clamp(dist3 / 12, 0.7, 1.5);
        const spread = 0.14 + (i / flameCnt) * 0.16;
        this._pushParticle({
          additive: true,
          x: sx + nx * 0.6, y: y0 + ny * 0.3, z: sz + nz * 0.6,
          vx: (nx + (Math.random() - 0.5) * spread) * spd,
          vy: (ny + (Math.random() - 0.35) * spread) * spd + 0.6,
          vz: (nz + (Math.random() - 0.5) * spread) * spd,
          sx0: 0.75, sx1: 2.8 + Math.random() * 1.1,
          sy0: 0.75, sy1: 2.8 + Math.random() * 1.1,
          rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 4,
          seed: Math.random() * 10,
          r: 1.0, g: 0.42 + Math.random() * 0.25, b: 0.08, a: 0.88,
          kind: 1, p1: 1, p2: 0, flat: 0,
          t: 0, dur: 0.36 + Math.random() * 0.24, drag: 1.8, grav: -1.6,
        }, 1);
      }
      this._flashLight(sx + nx * 3, y0 + 0.8, sz + nz * 3, 0xff6618, 3.8, 0.2, 18);
    } else if (wpn === 'c4') {
      this.spawnExplosion(tx, y1 + 1.0, tz, 2.8, 'fire', { isDestruction: true, heavyShockwave: true });
      this.spawnCallout(tx, y1 + 4.2, tz, 'C4 PLANTED!', '#ff5238');
      this._addShake(0.75);
    } else {
      // Projectile weapons: cannon, rocket, artillery, grenade, bomb
      const isHeavy = wpn === 'artillery' || wpn === 'bomb' || isSuperHeavy;
      const isCannon = wpn === 'cannon' || wpn === 'artillery';
      const flashCol = wpn === 'rocket' ? [1.0, 0.72, 0.35] : [1.0, 0.86, 0.46];
      const flashSz = isHeavy ? 2.8 : isCannon ? 2.1 : 1.55;

      // Directional starburst muzzle flash + hot barrel smoke!
      this._muzzleFlash(sx, y0, sz, flashCol, flashSz, nx, ny, nz, true);
      this._flashLight(sx, y0, sz, 0xffaa44, isHeavy ? 6.2 : 3.8, 0.17, isHeavy ? 26 : 20);
      this._spawnBarrelSmoke(sx, y0, sz, nx, ny, nz, isHeavy ? 1.4 : isCannon ? 1.05 : 0.75);

      // Muzzle shockwave ring on Mammoth / Juggernaut / Artillery heavy cannon shots!
      if (isHeavy && isCannon) {
        this._spawnShockwaveRing(sx + nx * 0.9, y0, sz + nz * 0.9, 2.4, 0xffc460, false);
      }

      // Fallback visual projectile if simulation isn't exposing state.projectiles
      if (!this._hasSimProjectiles) {
        const dist = Math.hypot(tx - sx, tz - sz);
        const spd = wpn === 'cannon' ? 46 : wpn === 'rocket' ? 28 : wpn === 'artillery' ? 24 : 22;
        const dur = clamp(dist / spd, 0.14, 1.8);
        const arc = wpn === 'artillery' ? clamp(dist * 0.32, 6, 16) : wpn === 'grenade' ? 3.2 : wpn === 'rocket' ? 1.8 : 0.4;
        this.visualProjs.push({
          wpn, sx, sy: y0, sz, ex: tx, ey: y1, ez: tz,
          arc, wobble: wpn === 'rocket' ? (Math.random() - 0.5) * 1.4 : 0,
          t: 0, dur, trailT: 0,
        });
      }
    }
  }

  _muzzleFlash(x, y, z, rgb, size = 1.2, nx = 0, ny = 0, nz = 0, starburst = true) {
    // 1. Crisp starburst flash right at barrel tip (high priority — never dropped!)
    this._pushParticle({
      additive: true,
      x, y, z, vx: nx * 1.4, vy: ny * 1.4, vz: nz * 1.4,
      sx0: size * 0.72, sx1: size * 1.68, sy0: size * 0.72, sy1: size * 1.68,
      rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 4.0, seed: Math.random() * 10,
      r: rgb[0], g: rgb[1], b: rgb[2], a: 1.0,
      kind: starburst ? 5 : 0, p1: 1, p2: 0, flat: 0,
      t: 0, dur: 0.11, drag: 4, grav: 0,
    }, 2);
    // 2. Directional forward muzzle flame jet along barrel vector
    if (starburst && (nx !== 0 || nz !== 0) && size >= 1.0) {
      const jetLen = clamp(size * 0.95, 1.0, 2.8);
      this.beams.push({
        sx: x, sy: y, sz: z,
        ex: x + nx * jetLen, ey: y + ny * jetLen, ez: z + nz * jetLen,
        r: rgb[0], g: rgb[1], b: rgb[2], a: 0.96,
        width: clamp(size * 0.36, 0.24, 0.95),
        coreWhite: 0.9, pulseFreq: 48, seed: Math.random() * 10,
        t: 0, dur: 0.085,
      });
    }
  }

  _spawnBarrelSmoke(x, y, z, nx, ny, nz, scale = 1.0, tint = null) {
    const cap = this.maxParticles;
    if (this.particles.length >= cap * 0.85) return;
    const r = tint ? tint[0] : 0.62;
    const g = tint ? tint[1] : 0.60;
    const b = tint ? tint[2] : 0.56;
    const reserve = Math.round(cap * 0.10);
    // Fast-expanding hot propellant gas puff ejected forward along the barrel
    this._pushParticle({
      additive: false,
      x: x + nx * 0.4, y: y + ny * 0.2, z: z + nz * 0.4,
      vx: nx * 3.8 + (Math.random() - 0.5) * 0.9,
      vy: ny * 1.6 + 0.95,
      vz: nz * 3.8 + (Math.random() - 0.5) * 0.9,
      sx0: 0.65 * scale, sx1: 2.35 * scale,
      sy0: 0.65 * scale, sy1: 2.35 * scale,
      rot: Math.random() * 6.28, vrot: 1.6, seed: Math.random() * 12,
      r, g, b, a: 0.52,
      kind: 1, p1: 0, p2: 0, flat: 0,
      t: 0, dur: 0.56 + scale * 0.14, drag: 2.6, grav: -0.35,
    }, 0, reserve);
    // Curling dark hot barrel wisp lingering near the muzzle
    this._pushParticle({
      additive: false,
      x: x + nx * 0.2, y: y + 0.1, z: z + nz * 0.2,
      vx: nx * 1.2 + (Math.random() - 0.5) * 0.7,
      vy: 1.45 + Math.random() * 0.6,
      vz: nz * 1.2 + (Math.random() - 0.5) * 0.7,
      sx0: 0.45 * scale, sx1: 1.85 * scale,
      sy0: 0.45 * scale, sy1: 1.85 * scale,
      rot: Math.random() * 6.28, vrot: -1.1, seed: Math.random() * 12,
      r: r * 0.42, g: g * 0.42, b: b * 0.44, a: 0.46,
      kind: 1, p1: 0, p2: 0, flat: 0,
      t: 0, dur: 0.76 + scale * 0.18, drag: 1.5, grav: -0.25,
    }, 0, reserve);
    // Skip secondary micro-sparks/embers when particle pool > 65% full
    if (this.particles.length > cap * 0.65) return;
    const emberCount = scale >= 1.2 ? 3 : 2;
    for (let i = 0; i < emberCount; i++) {
      const spd = 6.5 + Math.random() * 7.5;
      this._pushParticle({
        additive: true,
        x: x + nx * 0.3, y, z: z + nz * 0.3,
        vx: (nx + (Math.random() - 0.5) * 0.42) * spd,
        vy: (ny + (Math.random() - 0.2) * 0.42) * spd + 1.0,
        vz: (nz + (Math.random() - 0.5) * 0.42) * spd,
        sx0: 0.22, sx1: 0.05, sy0: 0.52, sy1: 0.1,
        rot: Math.random() * 6.28, vrot: 7, seed: Math.random() * 10,
        r: tint ? tint[0] : 1.0, g: tint ? tint[1] : 0.78, b: tint ? tint[2] : 0.32, a: 0.95,
        kind: 3, p1: 0, p2: 0, flat: 0,
        t: 0, dur: 0.22 + Math.random() * 0.16, drag: 2.2, grav: 11,
      }, 0, reserve);
    }
  }

  _spawnSparks(x, y, z, count, colorHex) {
    // Skip secondary micro-sparks when particle pool > 65% full
    if (this.particles.length > this.maxParticles * 0.65) return;
    _col.setHex(colorHex);
    const budgetScale = this.particles.length > this.maxParticles * 0.45 ? 0.5 : (this.isMobile ? 0.7 : 1.0);
    const n = Math.max(1, Math.round(count * budgetScale));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 3.5 + Math.random() * 8.5;
      if (!this._pushParticle({
        additive: true,
        x, y, z,
        vx: Math.cos(a) * spd,
        vy: 2.5 + Math.random() * 6.5,
        vz: Math.sin(a) * spd,
        sx0: 0.32, sx1: 0.08, sy0: 0.68, sy1: 0.15,
        rot: Math.random() * 6.28, vrot: 6, seed: Math.random() * 10,
        r: _col.r, g: _col.g, b: _col.b, a: 1.0,
        kind: 3, p1: 0, p2: 0, flat: 0,
        t: 0, dur: 0.32 + Math.random() * 0.34, drag: 1.5, grav: 15,
      }, 0, 10)) break;
    }
  }

  // Rising luminous rearm / repair sparks (used by Airfield reloading pads!)
  _spawnRisingSparks(x, y, z, count, colorHex) {
    if (this.particles.length > this.maxParticles * 0.65) return;
    _col.setHex(colorHex);
    const n = Math.min(count, this.isMobile ? 2 : 4);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 0.6 + Math.random() * 1.4;
      if (!this._pushParticle({
        additive: true,
        x: x + (Math.random() - 0.5) * 0.4,
        y: y + Math.random() * 0.35,
        z: z + (Math.random() - 0.5) * 0.4,
        vx: Math.cos(a) * spd,
        vy: 2.4 + Math.random() * 2.6,
        vz: Math.sin(a) * spd,
        sx0: 0.24, sx1: 0.06, sy0: 0.62, sy1: 0.14,
        rot: 0, vrot: (Math.random() - 0.5) * 2.5, seed: Math.random() * 10,
        r: _col.r, g: _col.g, b: _col.b, a: 0.98,
        kind: 3, p1: 0, p2: 0, flat: 0,
        t: 0, dur: 0.50 + Math.random() * 0.34, drag: 0.8, grav: -0.6,
      }, 0, 14)) break;
    }
  }

  // High-velocity metallic armor ricochet spark shower on heavy weapon impacts!
  _spawnRicochetSparks(x, y, z, count, colorHex, intensity = 1.0) {
    _col.setHex(colorHex);
    // Crisp impact glint core (priority 1 so impacts always pop)
    this._pushParticle({
      additive: true,
      x, y, z, vx: 0, vy: 0.3, vz: 0,
      sx0: 0.7 * intensity, sx1: 1.85 * intensity,
      sy0: 0.7 * intensity, sy1: 1.85 * intensity,
      rot: Math.random() * 6.28, vrot: 3.0, seed: Math.random() * 10,
      r: Math.min(1, _col.r + 0.25), g: Math.min(1, _col.g + 0.25), b: Math.min(1, _col.b + 0.2), a: 0.95,
      kind: 5, p1: 0, p2: 0, flat: 0,
      t: 0, dur: 0.14, drag: 0, grav: 0,
    }, 1);
    // Skip secondary micro-sparks when particle pool > 65% full so huge battles stay silky 60 FPS!
    if (this.particles.length > this.maxParticles * 0.65) return;
    const budgetScale = this.particles.length > this.maxParticles * 0.45 ? 0.45 : (this.isMobile ? 0.55 : 0.75);
    const n = clamp(Math.round(count * budgetScale), 2, this.isMobile ? 6 : 12);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (6.5 + Math.random() * 13.5) * intensity;
      const hotMix = Math.random() * 0.45;
      if (!this._pushParticle({
        additive: true,
        x, y: y + 0.15, z,
        vx: Math.cos(a) * spd,
        vy: (3.8 + Math.random() * 9.5) * intensity,
        vz: Math.sin(a) * spd,
        sx0: 0.26 * intensity, sx1: 0.06,
        sy0: 0.92 * intensity, sy1: 0.18,
        rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 10, seed: Math.random() * 10,
        r: lerp(_col.r, 1.0, hotMix),
        g: lerp(_col.g, 0.96, hotMix),
        b: lerp(_col.b, 0.85, hotMix),
        a: 1.0,
        kind: 3, p1: 0, p2: 0, flat: 0,
        t: 0, dur: 0.30 + Math.random() * 0.36, drag: 1.35, grav: 19,
      }, 0, 10)) break;
    }
  }

  // Subtle realistic air-pressure shockwave ring (+ translucent concussion dome on big blasts)
  _spawnShockwaveRing(x, y, z, maxRadius, colorHex, withDome = true) {
    _col.setHex(colorHex);
    this._pushParticle({
      additive: true,
      x, y: y + 0.12, z, vx: 0, vy: 0, vz: 0,
      sx0: maxRadius * 0.25, sx1: maxRadius * 1.85,
      sy0: maxRadius * 0.25, sy1: maxRadius * 1.85,
      rot: Math.random() * 6.28, vrot: 0, seed: Math.random() * 8,
      r: _col.r, g: _col.g, b: _col.b, a: 0.42,
      kind: 2, p1: 0.045, p2: 0.14, flat: 1,
      t: 0, dur: 0.34 + maxRadius * 0.018, drag: 0, grav: 0,
    }, 2);
    // Translucent expanding 3D concussion dome shell for heavy blasts
    if (withDome && maxRadius >= 4.2) {
      const domeMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const dome = new THREE.Mesh(this._geo.dome, domeMat);
      dome.position.set(x, Math.max(0, y - 0.25), z);
      dome.scale.setScalar(0.6);
      this.rootGroup.add(dome);
      const targetR = maxRadius * 0.68;
      this.meshEffects.push({
        mesh: dome,
        mat: domeMat,
        t: 0,
        dur: 0.36 + maxRadius * 0.016,
        onUpdate: (p, m, mt) => {
          const rad = 0.6 + Math.pow(p, 0.55) * targetR;
          m.scale.set(rad, rad * 0.58, rad);
          mt.opacity = Math.pow(1 - p, 1.6) * 0.26;
        },
      });
    }
  }

  // Persistent billowing dark carbon-black oil-fire smoke plumes (+ fiery orange flame cores!)
  _spawnDamageSmoke(x, y, z, scale = 1.0, fire = false) {
    const cap = this.maxParticles;
    if (this.particles.length >= cap * 0.88) return;
    const s = clamp(scale, 0.55, 3.4);
    const smokeReserve = Math.round(cap * 0.14);
    // Thick, opaque billowing carbon-black oil smoke column contrasting sharply over golden sand!
    const ox = (Math.random() - 0.5) * s * 0.55;
    const oz = (Math.random() - 0.5) * s * 0.55;
    this._pushParticle({
      additive: false,
      x: x + ox, y: y + 0.25, z: z + oz,
      vx: (Math.random() - 0.5) * 0.72 + 0.58,
      vy: 1.95 + Math.random() * 1.25,
      vz: (Math.random() - 0.5) * 0.72 - 0.34,
      sx0: s * 1.15, sx1: s * (3.85 + Math.random() * 0.95),
      sy0: s * 1.15, sy1: s * (3.85 + Math.random() * 0.95),
      rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 0.85,
      seed: Math.random() * 14,
      r: 0.055, g: 0.05, b: 0.052, a: 0.88,
      kind: 1, p1: 0, p2: 0, flat: 0,
      t: 0, dur: 2.6 + Math.random() * 1.1, drag: 0.28, grav: -0.22,
    }, 0, smokeReserve);
    if (fire) {
      // Rich fiery orange oil-fire tongue at base of smoke plume
      this._pushParticle({
        additive: false,
        x: x + (Math.random() - 0.5) * s * 0.35,
        y: y + 0.14,
        z: z + (Math.random() - 0.5) * s * 0.35,
        vx: (Math.random() - 0.5) * 0.45 + 0.18,
        vy: 1.65 + Math.random() * 0.9,
        vz: (Math.random() - 0.5) * 0.45 - 0.12,
        sx0: s * 0.78, sx1: s * 1.75,
        sy0: s * 0.82, sy1: s * 1.95,
        rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 2.2, seed: Math.random() * 10,
        r: 1.0, g: 0.46, b: 0.08, a: 0.95,
        kind: 1, p1: 1, p2: 0, flat: 0,
        t: 0, dur: 0.55 + Math.random() * 0.22, drag: 0.35, grav: -0.45,
      }, 0, Math.round(cap * 0.10));
      if (Math.random() < 0.5) {
        this._spawnRisingSparks(x, y + 0.25, z, 1, 0xff9228);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Volumetric Multi-Stage Explosions (Fire, Blue Tiberium, Sonic, Rail, Vapor)
  // --------------------------------------------------------------------------
  spawnExplosion(x, y, z, scale = 1.5, style = 'fire', opts = null) {
    if (typeof scale === 'string') {
      scale = scale === 'large' ? 2.4 : scale === 'small' ? 0.9 : 1.5;
    }
    if (!Number.isFinite(scale) || scale <= 0) scale = 1.5;
    const isDestruction = !!(opts && opts.isDestruction);
    const isBlue = style === 'blueTib';
    const isSonic = style === 'sonic' || style === 'rail';
    const isGreen = style === 'greenTib';
    const isVapor = style === 'vapor';

    // Register lingering burning oil-fire crater on vehicle/building destruction (Generals signature!)
    if (isDestruction && !isBlue && !isSonic && !isGreen) {
      if (this.burningSites.length >= 14) this.burningSites.shift();
      this.burningSites.push({
        x,
        y: Math.max(0, y - 0.35),
        z,
        scale: clamp(scale * 0.68, 0.85, 2.2),
        life: 11.5 + Math.random() * 5.0,
        tick: 0.05,
      });
    }

    const mainCol = isBlue
      ? [0.18, 0.92, 1.0]
      : isGreen
      ? [0.22, 1.0, 0.48]
      : isSonic
      ? [0.32, 0.86, 1.0]
      : [1.0, 0.52, 0.12];

    const lightHex = isBlue ? 0x28e2ff : isGreen ? 0x2eff6e : isSonic ? 0x44ccff : 0xff7e28;
    const lightBoost = isDestruction ? 1.45 : 1.0;
    this._flashLight(
      x, y + scale * 0.6, z, lightHex,
      clamp(scale * 5.2 * lightBoost, 4.0, 24),
      0.38 + scale * 0.08,
      scale * 16 + 18
    );
    if ((isDestruction || scale >= 1.9) && this.sceneRenderer && typeof this.sceneRenderer.triggerShockwave === 'function') {
      this.sceneRenderer.triggerShockwave(x, y + 0.8, z, clamp(scale * 0.35, 0.45, 1.15));
    }

    // 1. Crisp Brief Detonation Core Flash (tighter & fiery amber so thick black oil smoke dominates!)
    this._pushParticle({
      additive: true,
      x, y: y + 0.35, z, vx: 0, vy: 0.4, vz: 0,
      sx0: scale * (isDestruction ? 1.05 : 0.78),
      sx1: scale * (isDestruction ? 2.4 : 1.8),
      sy0: scale * (isDestruction ? 1.05 : 0.78),
      sy1: scale * (isDestruction ? 2.4 : 1.8),
      rot: Math.random() * 6.28, vrot: 0, seed: Math.random() * 10,
      r: isBlue || isSonic ? mainCol[0] : 1.0,
      g: isBlue || isSonic ? mainCol[1] : 0.52,
      b: isBlue || isSonic ? mainCol[2] : 0.14,
      a: 0.68,
      kind: 0, p1: 0, p2: 0, flat: 0,
      t: 0, dur: 0.11 + scale * 0.02, drag: 0, grav: 0,
    }, 2);

    // 1b. Immediate billowing carbon-black oil-fire smoke clouds bursting above detonation!
    if (!isBlue && !isSonic && !isGreen) {
      const smokeBurst = isDestruction ? 5 : 2;
      for (let k = 0; k < smokeBurst; k++) {
        const ang = (k / smokeBurst) * Math.PI * 2 + Math.random() * 0.6;
        const dist = scale * (0.25 + Math.random() * 0.55);
        this._pushParticle({
          additive: false,
          x: x + Math.cos(ang) * dist,
          y: y + 0.5 + k * 0.35,
          z: z + Math.sin(ang) * dist,
          vx: Math.cos(ang) * (0.8 + Math.random() * 0.9) + 0.65,
          vy: 1.8 + Math.random() * 1.6,
          vz: Math.sin(ang) * (0.8 + Math.random() * 0.9) - 0.35,
          sx0: scale * 1.15, sx1: scale * (3.6 + Math.random() * 1.1),
          sy0: scale * 1.15, sy1: scale * (3.6 + Math.random() * 1.1),
          rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 0.9, seed: Math.random() * 12,
          r: 0.045, g: 0.04, b: 0.042, a: 0.92,
          kind: 1, p1: 0, p2: 0, flat: 0,
          t: 0, dur: 2.8 + Math.random() * 1.2, drag: 0.32, grav: -0.24,
        }, 1);
      }
    }

    // 2. Subtle Thin Ground Dust/Pressure Shockwave (never an opaque orange bullseye!)
    if (isBlue || isGreen || isSonic || isVapor || isDestruction) {
      this._pushParticle({
        additive: true,
        x, y: y + 0.18, z, vx: 0, vy: 0, vz: 0,
        sx0: scale * 0.8, sx1: scale * (isBlue || isVapor ? 6.8 : 4.6),
        sy0: scale * 0.8, sy1: scale * (isBlue || isVapor ? 6.8 : 4.6),
        rot: Math.random() * 6.28, vrot: 0, seed: 1,
        r: isBlue || isGreen || isSonic ? mainCol[0] : 1.0,
        g: isBlue || isGreen || isSonic ? mainCol[1] : 0.78,
        b: isBlue || isGreen || isSonic ? mainCol[2] : 0.45,
        a: isBlue || isGreen || isSonic ? 0.62 : 0.34,
        kind: 2, p1: 0.042, p2: 0.10, flat: 1,
        t: 0, dur: 0.34 + scale * 0.07, drag: 0, grav: 0,
      }, 2);
    }

    // 3. True Alpha-Blended Volumetric Soot-Capped Fireball Plumes (cinematic C&C 3 fire!)
    const useAdditiveFire = isBlue || isGreen || isSonic;
    const puffs = clamp(Math.round((isDestruction ? 6 : 4) + scale * (isDestruction ? 2.0 : 1.5)), 3, this.isMobile ? 7 : 12);
    for (let i = 0; i < puffs; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (0.9 + Math.random() * 3.4) * Math.sqrt(scale);
      const hotCore = i < 2;
      this._pushParticle({
        additive: useAdditiveFire,
        x: x + Math.cos(a) * scale * 0.38,
        y: y + 0.25 + Math.random() * scale * 0.65,
        z: z + Math.sin(a) * scale * 0.38,
        vx: Math.cos(a) * spd,
        vy: (2.2 + Math.random() * (isDestruction ? 4.8 : 3.4)) * Math.sqrt(scale),
        vz: Math.sin(a) * spd,
        sx0: scale * (hotCore ? 1.25 : 0.95),
        sx1: scale * (hotCore ? 3.8 : 2.9 + Math.random() * 1.4),
        sy0: scale * (hotCore ? 1.25 : 0.95),
        sy1: scale * (hotCore ? 3.8 : 2.9 + Math.random() * 1.4),
        rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 2.2,
        seed: Math.random() * 14,
        r: hotCore && !useAdditiveFire ? 1.0 : mainCol[0],
        g: hotCore && !useAdditiveFire ? 0.68 : mainCol[1],
        b: hotCore && !useAdditiveFire ? 0.20 : mainCol[2],
        a: 0.96,
        kind: 1, p1: 1, p2: 0, flat: 0,
        t: 0, dur: 0.52 + Math.random() * 0.38 + scale * 0.08, drag: 2.1, grav: -1.6,
      }, 1);
    }

    // 4. Billowing Dark Battle Smoke Column
    if (!isSonic) {
      const smokes = clamp(Math.round((isDestruction ? 5 : 3) + scale * 1.6), 3, this.isMobile ? 5 : 9);
      for (let i = 0; i < smokes; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = (0.7 + Math.random() * 2.0) * Math.sqrt(scale);
        if (!this._pushParticle({
          additive: false,
          x: x + Math.cos(a) * scale * 0.42,
          y: y + 0.55 + Math.random() * scale * 0.65,
          z: z + Math.sin(a) * scale * 0.38,
          vx: Math.cos(a) * spd,
          vy: (2.0 + Math.random() * 2.8) * Math.sqrt(scale),
          vz: Math.sin(a) * spd,
          sx0: scale * 1.15, sx1: scale * (4.1 + Math.random() * 1.8),
          sy0: scale * 1.15, sy1: scale * (4.1 + Math.random() * 1.8),
          rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 1.1,
          seed: Math.random() * 16,
          r: isBlue ? 0.14 : 0.11,
          g: isBlue ? 0.25 : 0.11,
          b: isBlue ? 0.30 : 0.12,
          a: isDestruction ? 0.80 : 0.72,
          kind: 1, p1: 0, p2: 0, flat: 0,
          t: 0, dur: (isDestruction ? 1.85 : 1.45) + Math.random() * 1.0 + scale * 0.2, drag: 1.15, grav: -0.45,
        }, 0, 18)) break;
      }
    }

    // 5. Flying Hot 3D Debris & Glowing Sparks
    const sparkCount = clamp(Math.round(5 + scale * 2.8), 5, 14);
    this._spawnSparks(x, y + 0.5, z, sparkCount, lightHex);

    const rawShardCount = clamp(Math.round((isDestruction ? 4 : 2) + scale * 2.0), 2, 11);
    const shardCount = this.isMobile ? Math.min(rawShardCount, 5) : rawShardCount;
    for (let i = 0; i < shardCount; i++) {
      if (this.debris.length >= this.debrisCap) break;
      const a = Math.random() * Math.PI * 2;
      const spd = (4.5 + Math.random() * 11.0) * Math.sqrt(scale);
      this.debris.push({
        x, y: y + 0.5, z,
        vx: Math.cos(a) * spd,
        vy: (6.2 + Math.random() * 10.5) * Math.sqrt(scale),
        vz: Math.sin(a) * spd,
        rx: Math.random() * 6, ry: Math.random() * 6, rz: Math.random() * 6,
        vrx: (Math.random() - 0.5) * 14, vry: (Math.random() - 0.5) * 14, vrz: (Math.random() - 0.5) * 14,
        scale: (0.45 + Math.random() * 0.75) * clamp(scale * 0.55, 0.5, 1.8),
        r: isBlue ? 0.25 : 1.0,
        g: isBlue ? 0.95 : 0.54,
        b: isBlue ? 1.0 : 0.18,
        t: 0, dur: 1.3 + Math.random() * 0.8,
      });
    }
  }

  // --------------------------------------------------------------------------
  // Superweapons: GDI Ion Cannon & Nod Nuclear Missile
  // --------------------------------------------------------------------------
  _onSuperweaponFired(strike) {
    const kind = strike.kind || (strike.faction === 'nod' ? 'nuke' : 'ion');
    const x = strike.x ?? 0;
    const z = strike.z ?? 0;
    const y = strike.y ?? 0;
    const dur = strike.delay || strike.countdown || 3.0;

    if (kind === 'ion') {
      // 8 orbiting sky beams spiraling inward over 3s!
      this.ionCharges.push({ x, y, z, t: 0, dur, sparkT: 0 });
      this._flashLight(x, y + 6, z, 0x4ce2ff, 8, dur, 55);
      this.spawnCallout(x, y + 8, z, 'ION CANNON LOCKED', '#4ce2ff');
    } else {
      // Descending green-glowing Nuclear Warhead!
      const mesh = new THREE.Mesh(
        this._geo.warhead,
        new THREE.MeshStandardMaterial({
          color: 0x262a30,
          emissive: 0x32ff68,
          emissiveIntensity: 2.2,
          roughness: 0.3,
          metalness: 0.7,
        })
      );
      mesh.rotation.x = Math.PI; // Nose pointing straight down
      mesh.scale.setScalar(1.6);
      mesh.position.set(x, y + 165, z);
      this.rootGroup.add(mesh);
      this.nukeDescents.push({ x, y, z, t: 0, dur, mesh, trailT: 0 });
      this.spawnCallout(x, y + 8, z, 'NUCLEAR STRIKE INBOUND', '#ff4252');
    }
  }

  _onSuperweaponImpact(strike) {
    const kind = strike.kind || (strike.faction === 'nod' ? 'nuke' : 'ion');
    const x = strike.x ?? 0;
    const z = strike.z ?? 0;
    const y = strike.y ?? 0;

    if (kind === 'ion') {
      this._spawnIonCannonBlast(x, y, z);
    } else {
      this._spawnNuclearMushroomCloud(x, y, z);
    }
  }

  _spawnIonCannonBlast(x, y, z) {
    this._addShake(2.8);
    this._flashLight(x, y + 18, z, 0x70ecff, 22, 2.2, 180);
    this.sceneRenderer?.triggerShockwave?.(x, y + 1.5, z, 1.45);

    // 1. Massive blinding central orbital beam column (inner white-hot + outer cyan aura)
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xe8fbff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const innerCol = new THREE.Mesh(this._geo.column, innerMat);
    innerCol.position.set(x, y + 80, z);
    innerCol.scale.set(4.5, 160, 4.5);
    this.rootGroup.add(innerCol);
    this.meshEffects.push({
      mesh: innerCol, mat: innerMat, t: 0, dur: 2.3,
      onUpdate: (p, m, mt) => {
        const w = p < 0.25 ? lerp(1.5, 6.2, p / 0.25) : lerp(6.2, 0.2, (p - 0.25) / 0.75);
        m.scale.set(w, 160, w);
        mt.opacity = p < 0.35 ? 0.98 : Math.pow(1 - (p - 0.35) / 0.65, 1.5);
      },
    });

    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x24b8ff,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outerCol = new THREE.Mesh(this._geo.column, outerMat);
    outerCol.position.set(x, y + 80, z);
    outerCol.scale.set(10, 160, 10);
    this.rootGroup.add(outerCol);
    this.meshEffects.push({
      mesh: outerCol, mat: outerMat, t: 0, dur: 2.6,
      onUpdate: (p, m, mt) => {
        const w = lerp(5.0, 14.0, Math.sin(p * Math.PI));
        m.scale.set(w, 160, w);
        mt.opacity = Math.sin(p * Math.PI) * 0.58;
      },
    });

    // 2. Giant expanding translucent cyan plasma shockwave dome!
    const domeMat = new THREE.MeshBasicMaterial({
      color: 0x48e0ff,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const dome = new THREE.Mesh(this._geo.dome, domeMat);
    dome.position.set(x, y, z);
    dome.scale.setScalar(2.0);
    this.rootGroup.add(dome);
    this.meshEffects.push({
      mesh: dome, mat: domeMat, t: 0, dur: 2.1,
      onUpdate: (p, m, mt) => {
        const r = 2.0 + Math.pow(p, 0.62) * 32.0;
        m.scale.set(r, r * 0.72, r);
        mt.opacity = Math.pow(1 - p, 1.35) * 0.72;
      },
    });

    // 3. Multiple ground plasma rings & massive cyan explosions
    for (let i = 0; i < 3; i++) {
      this._pushParticle({
        additive: true,
        x, y: y + 0.4 + i * 0.3, z, vx: 0, vy: 0, vz: 0,
        sx0: 4, sx1: 58 + i * 14, sy0: 4, sy1: 58 + i * 14,
        rot: i, vrot: 0, seed: i,
        r: 0.35, g: 0.88, b: 1.0, a: 0.95,
        kind: 2, p1: 0.1, p2: 0.45, flat: 1,
        t: -i * 0.14, dur: 1.65, drag: 0, grav: 0,
      }, 2);
    }
    this.spawnExplosion(x, y + 1.0, z, 5.2, 'blueTib');
  }

  _spawnNuclearMushroomCloud(x, y, z) {
    this._addShake(3.2);
    this._flashLight(x, y + 18, z, 0x80ff70, 24, 2.8, 200);
    this.sceneRenderer?.triggerShockwave?.(x, y + 1.5, z, 1.55);

    // 1. Blinding thermal flash dome
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xd8ffba,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const flashDome = new THREE.Mesh(this._geo.dome, flashMat);
    flashDome.position.set(x, y, z);
    this.rootGroup.add(flashDome);
    this.meshEffects.push({
      mesh: flashDome, mat: flashMat, t: 0, dur: 1.6,
      onUpdate: (p, m, mt) => {
        const r = 3 + Math.pow(p, 0.55) * 28;
        m.scale.set(r, r * 0.8, r);
        mt.opacity = Math.pow(1 - p, 1.6) * 0.9;
      },
    });

    // 2. Towering animated mushroom stem column
    const stemMat = new THREE.MeshStandardMaterial({
      color: 0x3a2a1e,
      emissive: 0x62ff42,
      emissiveIntensity: 1.6,
      roughness: 0.9,
      transparent: true,
      opacity: 0.92,
    });
    const stem = new THREE.Mesh(this._geo.column, stemMat);
    stem.position.set(x, y + 1, z);
    this.rootGroup.add(stem);
    this.meshEffects.push({
      mesh: stem, mat: stemMat, t: 0, dur: 8.5,
      onUpdate: (p, m, mt) => {
        const h = lerp(3, 34, clamp(p * 2.2, 0, 1));
        const w = lerp(2.8, 5.2, clamp(p * 1.4, 0, 1));
        m.scale.set(w, h, w);
        m.position.y = y + h * 0.5;
        mt.emissiveIntensity = Math.max(0.15, (1 - p) * 2.1);
        mt.opacity = p > 0.65 ? (1 - (p - 0.65) / 0.35) * 0.9 : 0.9;
      },
    });

    // 3. Multi-Ring Towering Mushroom Cap (3 stacked expanding toroidal rings!)
    const capColors = [0xff6a1c, 0x44ff58, 0x2c2420];
    for (let i = 0; i < 3; i++) {
      const capMat = new THREE.MeshStandardMaterial({
        color: capColors[i],
        emissive: i === 2 ? 0xff4810 : capColors[i],
        emissiveIntensity: i === 2 ? 0.85 : 1.7,
        roughness: 0.85,
        transparent: true,
        opacity: 0.9,
      });
      const cap = new THREE.Mesh(this._geo.torusCloud, capMat);
      cap.rotation.x = Math.PI / 2;
      cap.position.set(x, y + 4, z);
      this.rootGroup.add(cap);
      const yMax = 24 + i * 5.2;
      const rMax = 11.5 + (2 - i) * 3.2;
      this.meshEffects.push({
        mesh: cap, mat: capMat, t: 0, dur: 9.2,
        onUpdate: (p, m, mt) => {
          const rise = clamp(p * 2.0, 0, 1);
          const easeRise = 1 - Math.pow(1 - rise, 2.4);
          m.position.y = y + lerp(3.5, yMax, easeRise);
          const rad = lerp(2.2, rMax, Math.pow(p, 0.55));
          m.scale.set(rad, rad, rad * 0.72);
          m.rotation.z = p * (i % 2 === 0 ? 1.4 : -1.1);
          mt.emissiveIntensity = Math.max(0.1, (1 - p) * 2.0);
          mt.opacity = p > 0.62 ? (1 - (p - 0.62) / 0.38) * 0.9 : 0.9;
        },
      });
    }

    // 4. Massive Shockwave Rings & Fireballs
    for (let i = 0; i < 3; i++) {
      this._pushParticle({
        additive: true,
        x, y: y + 0.5 + i * 0.4, z, vx: 0, vy: 0, vz: 0,
        sx0: 5, sx1: 62 + i * 16, sy0: 5, sy1: 62 + i * 16,
        rot: 0, vrot: 0, seed: i,
        r: i === 0 ? 0.55 : 1.0, g: i === 0 ? 1.0 : 0.55, b: 0.22, a: 0.95,
        kind: 2, p1: 0.12, p2: 0.4, flat: 1,
        t: -i * 0.16, dur: 1.9, drag: 0, grav: 0,
      }, 2);
    }
    this.spawnExplosion(x, y + 1.5, z, 5.5, 'fire');
    this.spawnExplosion(x, y + 4.5, z, 4.2, 'greenTib');

    // 5. Lingering Radioactive Green Ground Glow (16s fallout!)
    this.nukeFallouts.push({ x, y, z, t: 0, dur: 16.0, sporeT: 0 });
  }

  _spawnMeteorStrike(x, y, z) {
    // Blazing Blue Tiberium Meteor streaking down from upper atmosphere!
    const mat = new THREE.MeshBasicMaterial({
      color: 0x62f6ff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const meteor = new THREE.Mesh(this._geo.warhead, mat);
    meteor.scale.set(2.2, 2.8, 2.2);
    const startX = x - 34;
    const startY = y + 110;
    const startZ = z - 28;
    meteor.position.set(startX, startY, startZ);
    meteor.lookAt(x, y, z);
    meteor.rotateX(Math.PI * 0.5);
    this.rootGroup.add(meteor);

    let exploded = false;
    this.meshEffects.push({
      mesh: meteor, mat, t: 0, dur: 1.15,
      onUpdate: (p, m, mt) => {
        const ease = Math.pow(p, 1.55);
        const cx = lerp(startX, x, ease);
        const cy = lerp(startY, y + 1.0, ease);
        const cz = lerp(startZ, z, ease);
        m.position.set(cx, cy, cz);
        // Blazing cyan-emerald plasma trail while streaking down
        this._pushParticle({
          additive: true,
          x: cx, y: cy, z: cz,
          vx: (Math.random() - 0.5) * 3, vy: 2.5, vz: (Math.random() - 0.5) * 3,
          sx0: 4.5, sx1: 1.0, sy0: 4.5, sy1: 1.0,
          rot: Math.random() * 6.28, vrot: 3, seed: p * 10,
          r: 0.25, g: 0.95, b: 1.0, a: 0.9,
          kind: 0, p1: 0, p2: 0, flat: 0,
          t: 0, dur: 0.45, drag: 1.0, grav: 0,
        }, 1);
        if (p >= 0.96 && !exploded) {
          exploded = true;
          mt.opacity = 0;
          this._addShake(1.75);
          this._flashLight(x, y + 8, z, 0x38f4ff, 18, 1.4, 90);
          this.sceneRenderer?.triggerShockwave?.(x, y + 1.0, z, 1.15);
          this.spawnExplosion(x, y + 1.2, z, 3.8, 'blueTib', { isDestruction: true, heavyShockwave: true });
          this._spawnShockwaveRing(x, y + 0.4, z, 24, 0x48f0ff, true);
          this.spawnCallout(x, y + 7.5, z, '💎 BLUE TIBERIUM METEOR!', '#48f4ff');
        }
      },
    });
  }

  // --------------------------------------------------------------------------
  // Support Powers (Radar Scan, Drop Pods, Orca Airstrike, Catalyst, Cloak, Vapor)
  // --------------------------------------------------------------------------
  _onPowerActivated(ev) {
    const { powerId, x = 0, z = 0 } = ev;
    const y = ev.y ?? 0;

    if (powerId === 'gdi_scan') {
      this.radarScans.push({ x, y, z, radius: 26, t: 0, dur: 15.0 });
      this.spawnCallout(x, y + 4, z, 'RADAR SCAN', '#4cc3ff');
    } else if (powerId === 'gdi_droppods') {
      // 3 orbital drop pods streaking down with blazing re-entry fire trails
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.4;
        const ox = x + Math.cos(a) * 3.8;
        const oz = z + Math.sin(a) * 3.8;
        const mat = new THREE.MeshStandardMaterial({
          color: 0xc29b4d,
          emissive: 0xff6e18,
          emissiveIntensity: 1.8,
          roughness: 0.4,
          metalness: 0.65,
        });
        const pod = new THREE.Mesh(this._geo.dropPod, mat);
        pod.position.set(ox - 18, y + 115, oz - 14);
        this.rootGroup.add(pod);
        this.dropPods.push({
          sx: ox - 20, sy: y + 115, sz: oz - 16,
          ex: ox, ey: y + 0.6, ez: oz,
          mesh: pod, mat,
          t: -i * 0.22, dur: 1.15, trailT: 0,
        });
      }
      this.spawnCallout(x, y + 5, z, 'ZONE DROP PODS', '#ffd858');
    } else if (powerId === 'gdi_orca') {
      // 2 Orcas streaking overhead launching a salvo of smoky missiles!
      for (let i = 0; i < 2; i++) {
        const g = this._makeFlybyCraft(true);
        const side = i === 0 ? -4.5 : 4.5;
        this.rootGroup.add(g);
        this.flybys.push({
          kind: 'orca',
          mesh: g,
          sx: x - 65, sy: y + 18, sz: z - 45 + side,
          ex: x + 65, ey: y + 18, ez: z + 45 + side,
          tx: x + (i === 0 ? -2.5 : 2.5), ty: y + 0.6, tz: z + side * 0.4,
          t: -i * 0.25, dur: 2.3, firedCount: 0,
        });
      }
      this.spawnCallout(x, y + 5, z, 'ORCA AIRSTRIKE', '#f2b830');
    } else if (powerId === 'nod_catalyst') {
      // Massive emerald green Catalyst shockwave + Tiberium plasma blasts!
      this._addShake(1.6);
      this.spawnExplosion(x, y + 1.0, z, 4.4, 'greenTib');
      this._pushParticle({
        additive: true,
        x, y: y + 0.45, z, vx: 0, vy: 0, vz: 0,
        sx0: 2.5, sx1: 38, sy0: 2.5, sy1: 38,
        rot: 0, vrot: 0, seed: 3,
        r: 0.2, g: 1.0, b: 0.45, a: 0.96,
        kind: 2, p1: 0.11, p2: 0.55, flat: 1,
        t: 0, dur: 1.35, drag: 0, grav: 0,
      }, 2);
      this.spawnCallout(x, y + 5, z, 'CATALYST DETONATION', '#44ff78');
    } else if (powerId === 'nod_cloak') {
      // Crimson electromagnetic stealth dome + shimmer rings
      this._flashLight(x, y + 3, z, 0xff2c44, 7, 1.1, 36);
      const domeMat = new THREE.MeshBasicMaterial({
        color: 0xff2c4c,
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const dome = new THREE.Mesh(this._geo.dome, domeMat);
      dome.position.set(x, y, z);
      this.rootGroup.add(dome);
      this.meshEffects.push({
        mesh: dome, mat: domeMat, t: 0, dur: 1.45,
        onUpdate: (p, m, mt) => {
          const r = 1.5 + Math.pow(p, 0.55) * 16.5;
          m.scale.set(r, r * 0.65, r);
          mt.opacity = (1 - p) * 0.55;
        },
      });
      this._pushParticle({
        additive: true,
        x, y: y + 0.35, z, vx: 0, vy: 0, vz: 0,
        sx0: 2, sx1: 34, sy0: 2, sy1: 34,
        rot: 0, vrot: 0, seed: 4,
        r: 1.0, g: 0.22, b: 0.34, a: 0.92,
        kind: 2, p1: 0.1, p2: 0.4, flat: 1,
        t: 0, dur: 1.2, drag: 0, grav: 0,
      }, 2);
      this.spawnCallout(x, y + 5, z, 'CLOAKING FIELD', '#ff4252');
    } else if (powerId === 'nod_vapor') {
      // Stealth Bomber flyby + colossal thermobaric Vapor Bomb fireball dome!
      const g = this._makeFlybyCraft(false);
      this.rootGroup.add(g);
      this.flybys.push({
        kind: 'vapor',
        mesh: g,
        sx: x + 65, sy: y + 20, sz: z - 55,
        ex: x - 65, ey: y + 20, ez: z + 55,
        tx: x, ty: y + 0.6, tz: z,
        t: 0, dur: 2.2, firedCount: 0,
      });
      this.spawnCallout(x, y + 5, z, 'TIBERIUM VAPOR BOMB', '#ff6038');
    }
  }

  _makeFlybyCraft(isGdi) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: isGdi ? 0xc29b4d : 0x1a1d24,
      emissive: isGdi ? 0x1a4468 : 0x480810,
      emissiveIntensity: 0.9,
      roughness: 0.35,
      metalness: 0.72,
    });
    const body = new THREE.Mesh(this._geo.orcaBody, mat);
    body.rotation.x = Math.PI / 2;
    g.add(body);
    const wing = new THREE.Mesh(this._geo.orcaWing, mat);
    wing.scale.set(isGdi ? 1.0 : 1.45, 1, isGdi ? 1.0 : 1.25);
    g.add(wing);
    return g;
  }

  // --------------------------------------------------------------------------
  // World-Space Floating Callouts (Projected DOM Pool — Sharp, Non-Stacking)
  // --------------------------------------------------------------------------
  spawnCallout(x, y, z, text, color = '#ffd84d') {
    if (!this._calloutLayer || !text) return;
    const label = String(text).trim();
    if (!label) return;

    // Suppress near-identical duplicate callouts fired at the exact same spot within 0.28s
    const norm = label.replace(/[★\s!+]+/g, '').toUpperCase();
    for (let i = 0; i < this.callouts.length; i++) {
      const ex = this.callouts[i];
      if (ex.t < 0.28 && ex.norm === norm) {
        const d2 = (ex.x - x) * (ex.x - x) + (ex.z - z) * (ex.z - z);
        if (d2 < 16) return;
      }
    }

    if (this.callouts.length >= 28) {
      const oldest = this.callouts.shift();
      this._releaseCalloutEl(oldest.el);
    }

    // Slight initial vertical & horizontal stagger if another callout is already nearby
    let nearCount = 0;
    for (let i = 0; i < this.callouts.length; i++) {
      const ex = this.callouts[i];
      const d2 = (ex.x - x) * (ex.x - x) + (ex.z - z) * (ex.z - z);
      if (d2 < 32 && ex.t < 0.9) nearCount++;
    }
    const initOffX = nearCount > 0 ? ((nearCount % 2 === 1 ? 1 : -1) * Math.min(28, 12 + nearCount * 6)) : 0;
    const initOffY = nearCount * -26;

    const el = this._acquireCalloutEl();
    el.textContent = label;
    el.style.color = color;
    el.style.borderColor = color;
    el.style.opacity = '1';
    this.callouts.push({
      x, y, z,
      text: label,
      norm,
      color,
      t: 0,
      dur: 1.65,
      offX: initOffX,
      sepY: initOffY,
      sx: 0,
      sy: 0,
      vis: false,
      el,
    });
  }

  _acquireCalloutEl() {
    if (this._calloutPool.length > 0) {
      const el = this._calloutPool.pop();
      el.style.display = 'block';
      return el;
    }
    const el = document.createElement('div');
    el.style.cssText =
      'position:absolute;left:0;top:0;transform:translate(-50%,-50%);' +
      'padding:2px 7px;border-radius:3px;border:1px solid rgba(255,216,77,0.55);' +
      'background:rgba(7,11,18,0.84);box-shadow:0 2px 10px rgba(0,0,0,0.75);' +
      'font-size:12.5px;font-weight:800;line-height:1.25;letter-spacing:0.85px;' +
      'white-space:nowrap;text-transform:uppercase;' +
      'text-shadow:0 1px 2px rgba(0,0,0,0.98),0 0 6px rgba(0,0,0,0.9);' +
      'will-change:transform,opacity;';
    this._calloutLayer.appendChild(el);
    return el;
  }

  _releaseCalloutEl(el) {
    el.style.display = 'none';
    this._calloutPool.push(el);
  }

  _projectToScreen(x, y, z) {
    if (
      this.camera &&
      this.camera.projectionMatrix &&
      this.camera.projectionMatrix.elements &&
      this.camera.projectionMatrix.elements[0] !== 0
    ) {
      _v3A.set(x, y, z).project(this.camera);
      if (_v3A.z > 1) return null;
      _projOut.x = (_v3A.x * 0.5 + 0.5) * this._viewW;
      _projOut.y = (-_v3A.y * 0.5 + 0.5) * this._viewH;
      _projOut.visible = _v3A.z >= -1 && _v3A.z <= 1;
      return _projOut;
    }
    if (this.sceneRenderer && typeof this.sceneRenderer.worldToScreen === 'function') {
      const p = this.sceneRenderer.worldToScreen(x, y, z);
      if (p) return p;
    }
    if (!this.camera) return null;
    _v3A.set(x, y, z).project(this.camera);
    if (_v3A.z > 1) return null;
    _projOut.x = (_v3A.x * 0.5 + 0.5) * this._viewW;
    _projOut.y = (-_v3A.y * 0.5 + 0.5) * this._viewH;
    _projOut.visible = _v3A.z >= -1 && _v3A.z <= 1;
    return _projOut;
  }

  // --------------------------------------------------------------------------
  // Per-Frame Simulation & Batch Flush (`update(dt, state)`)
  // --------------------------------------------------------------------------
  update(dt, state) {
    const safeDt = Math.min(dt || 0.016, 0.1);
    this._elapsed += safeDt;
    const t = this._elapsed;

    this.addBatch.uniforms.uTime.value = t;
    this.alphaBatch.uniforms.uTime.value = t;
    this.beamBatch.uniforms.uTime.value = t;

    this.addBatch.reset();
    this.alphaBatch.reset();
    this.beamBatch.reset();

    // 0. Trigger staggered secondary building destruction detonations
    for (let i = this.delayedBlasts.length - 1; i >= 0; i--) {
      const db = this.delayedBlasts[i];
      db.delay -= safeDt;
      if (db.delay <= 0) {
        this.spawnExplosion(db.x, db.y, db.z, db.scale, db.style || 'fire', { isDestruction: true });
        this._spawnRicochetSparks(db.x, db.y + 0.4, db.z, 8, 0xffaa38, 1.1);
        this.delayedBlasts.splice(i, 1);
      }
    }

    // 0b. Persistent burning oil-fire wrecks & scorched craters (billowing black smoke + flames!)
    for (let i = this.burningSites.length - 1; i >= 0; i--) {
      const bs = this.burningSites[i];
      bs.life -= safeDt;
      if (bs.life <= 0) {
        this.burningSites.splice(i, 1);
        continue;
      }
      bs.tick -= safeDt;
      if (bs.tick <= 0) {
        bs.tick = 0.26 + Math.random() * 0.14;
        this._spawnDamageSmoke(bs.x, bs.y, bs.z, bs.scale * clamp(bs.life / 4.5, 0.45, 1.1), bs.life > 3.0);
      }
    }

    // 0c. Continuous golden desert sand-dust trails kicking up behind rolling tanks & harvesters!
    this._dustAccum += safeDt;
    if (this._dustAccum >= 0.12 && state && state.units && state.units.length > 0) {
      this._dustAccum = 0;
      const isDesert = !state.map || state.map.spec?.zoneType === 'yellow';
      const dr = isDesert ? 0.78 : 0.56;
      const dg = isDesert ? 0.66 : 0.54;
      const db = isDesert ? 0.47 : 0.48;
      let emitted = 0;
      for (let i = 0; i < state.units.length && emitted < 10; i++) {
        const u = state.units[i];
        if (u.dead || !u.spec || u.spec.air || u.spec.armor === 'inf' || u.spec.armor === 'heavy_inf') continue;
        const spd = Math.hypot(u.vx || 0, u.vz || 0);
        if (spd < 1.35) continue;
        const backX = -Math.sin(u.yaw || 0) * (u.radius * 0.95);
        const backZ = -Math.cos(u.yaw || 0) * (u.radius * 0.95);
        const side = (Math.random() - 0.5) * u.radius * 0.85;
        const perpX = Math.cos(u.yaw || 0) * side;
        const perpZ = -Math.sin(u.yaw || 0) * side;
        const uy = this._groundY(state, u.x + backX, u.z + backZ);
        this._pushParticle({
          additive: false,
          x: u.x + backX + perpX,
          y: uy + 0.25,
          z: u.z + backZ + perpZ,
          vx: backX * 0.35 + (Math.random() - 0.5) * 0.6,
          vy: 0.48 + Math.random() * 0.35,
          vz: backZ * 0.35 + (Math.random() - 0.5) * 0.6,
          sx0: 0.75 + u.radius * 0.28,
          sx1: 2.25 + u.radius * 0.62,
          sy0: 0.65 + u.radius * 0.22,
          sy1: 1.95 + u.radius * 0.50,
          rot: Math.random() * 6.28,
          vrot: (Math.random() - 0.5) * 1.1,
          seed: Math.random() * 10,
          r: dr, g: dg, b: db, a: 0.38,
          kind: 1, p1: 0, p2: 0, flat: 0,
          t: 0, dur: 0.85 + Math.random() * 0.35, drag: 1.2, grav: -0.05,
        }, 0, 48);
        emitted++;
      }
    }

    // 1. Render live simulation projectiles (state.projectiles) with smoke contrails!
    if (state && state.projectiles && state.projectiles.length > 0) {
      this._hasSimProjectiles = true;
      this._simProjTrailAccum += safeDt;
      const emitTrail = this._simProjTrailAccum >= 0.045;
      if (emitTrail) this._simProjTrailAccum = 0;

      for (const p of state.projectiles) {
        const px = p.x;
        const py = p.y ?? 1.2;
        const pz = p.z;
        const wpn = p.wpn || 'cannon';
        const isRocket = wpn === 'rocket' || wpn === 'aa';
        const isArtillery = wpn === 'artillery' || wpn === 'bomb';

        // Glowing projectile head
        const sz = isArtillery ? 1.35 : isRocket ? 1.05 : 0.78;
        this.addBatch.push(
          px, py, pz, sz, sz, 0, p.id || 1,
          1.0, isRocket ? 0.72 : 0.85, isRocket ? 0.3 : 0.42, 0.98,
          0, 0, 0, 0
        );

        // Short velocity tail streak
        if (p.vx !== undefined && p.vz !== undefined) {
          const tailScale = isRocket ? 0.09 : 0.055;
          this.beamBatch.push(
            px - (p.vx || 0) * tailScale,
            py - (p.vy || 0) * tailScale,
            pz - (p.vz || 0) * tailScale,
            px, py, pz,
            1.0, isRocket ? 0.62 : 0.82, 0.28, 0.85,
            isArtillery ? 0.34 : 0.22, 0.75, 20, 0
          );
        }

        // White missile contrail / artillery smoke puffs (respects tight particle cap)
        if (emitTrail && (isRocket || isArtillery)) {
          this._pushParticle({
            additive: false,
            x: px, y: py, z: pz,
            vx: (Math.random() - 0.5) * 0.5, vy: 0.45, vz: (Math.random() - 0.5) * 0.5,
            sx0: 0.45, sx1: isArtillery ? 2.1 : 1.55,
            sy0: 0.45, sy1: isArtillery ? 2.1 : 1.55,
            rot: Math.random() * 6.28, vrot: 1.1, seed: Math.random() * 10,
            r: 0.86, g: 0.88, b: 0.9, a: 0.48,
            kind: 1, p1: 0, p2: 0, flat: 0,
            t: 0, dur: 0.65, drag: 1.5, grav: 0,
          }, 0, 35);
        }
      }
    }

    // 2. Render Obelisk of Light / Sonic Emitter charging orbs on live buildings
    if (state && state.buildings) {
      for (const b of state.buildings) {
        if (b.dead || !b.chargeT || b.chargeT <= 0) continue;
        const charge = clamp(b.chargeT / 0.9, 0.1, 1.2);
        const isNod = b.faction === 'nod';
        const oy = (b.y || 0) + (isNod ? 5.6 : 4.2);
        const s = 1.2 + charge * 2.4;
        this.addBatch.push(
          b.x, oy, b.z, s, s, t * 4, b.id,
          isNod ? 1.0 : 0.3, isNod ? 0.18 : 0.85, isNod ? 0.24 : 1.0, 0.95,
          0, 0, 0, 0
        );
      }
    }

    // 3. Update fallback / support-power visual projectiles
    for (let i = this.visualProjs.length - 1; i >= 0; i--) {
      const vp = this.visualProjs[i];
      vp.t += safeDt;
      const p = clamp(vp.t / vp.dur, 0, 1);
      const x = lerp(vp.sx, vp.ex, p) + Math.sin(p * Math.PI * 3) * vp.wobble * (1 - p);
      const z = lerp(vp.sz, vp.ez, p) + Math.cos(p * Math.PI * 3) * vp.wobble * (1 - p);
      const y = lerp(vp.sy, vp.ey, p) + Math.sin(p * Math.PI) * vp.arc;

      this.addBatch.push(x, y, z, 1.1, 1.1, 0, i, 1.0, 0.78, 0.32, 0.95, 0, 0, 0, 0);
      vp.trailT -= safeDt;
      if (vp.trailT <= 0 && (vp.wpn === 'rocket' || vp.wpn === 'artillery' || vp.wpn === 'bomb')) {
        vp.trailT = 0.042;
        this._pushParticle({
          additive: false,
          x, y, z, vx: 0, vy: 0.4, vz: 0,
          sx0: 0.42, sx1: 1.65, sy0: 0.42, sy1: 1.65,
          rot: Math.random() * 6.28, vrot: 1, seed: Math.random() * 10,
          r: 0.86, g: 0.88, b: 0.92, a: 0.46,
          kind: 1, p1: 0, p2: 0, flat: 0,
          t: 0, dur: 0.60, drag: 1.4, grav: 0,
        }, 0, 35);
      }
      if (vp.t >= vp.dur) {
        if (vp.onImpact) vp.onImpact();
        this.visualProjs.splice(i, 1);
      }
    }

    // 4. Update Ion Cannon 8 spiraling orbital charge beams
    for (let i = this.ionCharges.length - 1; i >= 0; i--) {
      const ic = this.ionCharges[i];
      ic.t += safeDt;
      const p = clamp(ic.t / ic.dur, 0, 1);
      const rad = lerp(24.0, 0.45, Math.pow(p, 1.35));
      const spin = t * (1.8 + p * 4.5);
      const groundY = ic.y || this._groundY(state, ic.x, ic.z);

      for (let k = 0; k < 8; k++) {
        const a = spin + (k / 8) * Math.PI * 2;
        const bx = ic.x + Math.cos(a) * rad;
        const bz = ic.z + Math.sin(a) * rad;
        this.beamBatch.push(
          bx, groundY + 145, bz,
          bx, groundY + 0.2, bz,
          0.32, 0.88, 1.0, 0.72 + p * 0.28,
          0.65 + p * 0.7, 0.85, 34, k
        );
        this.addBatch.push(bx, groundY + 0.4, bz, 2.8, 2.8, 0, k, 0.4, 0.9, 1.0, 0.85, 0, 0, 0, 0);
      }
      // Contracting blue targeting ring on ground
      this.addBatch.push(
        ic.x, groundY + 0.35, ic.z, rad * 2.1, rad * 2.1, spin, 1,
        0.32, 0.86, 1.0, 0.9, 2, 0.08, 0.35, 1
      );
      if (ic.t >= ic.dur) {
        this.ionCharges.splice(i, 1);
      }
    }

    // 5. Update descending Nuclear Warheads
    for (let i = this.nukeDescents.length - 1; i >= 0; i--) {
      const nd = this.nukeDescents[i];
      nd.t += safeDt;
      const p = clamp(nd.t / nd.dur, 0, 1);
      const gy = nd.y || this._groundY(state, nd.x, nd.z);
      const curY = lerp(gy + 165, gy + 1.0, p * p);
      nd.mesh.position.set(nd.x, curY, nd.z);
      nd.mesh.rotation.y += safeDt * 6;

      // Exhaust glow + red warning reticle on ground
      this.addBatch.push(nd.x, curY + 3.2, nd.z, 4.5, 4.5, 0, 1, 0.35, 1.0, 0.45, 0.95, 0, 0, 0, 0);
      const warnPulse = 14 + Math.sin(t * 14) * 2.5;
      this.addBatch.push(nd.x, gy + 0.35, nd.z, warnPulse, warnPulse, t * 2, 2, 1.0, 0.18, 0.22, 0.88, 2, 0.1, 0.3, 1);

      nd.trailT -= safeDt;
      if (nd.trailT <= 0) {
        nd.trailT = 0.04;
        this._pushParticle({
          additive: false,
          x: nd.x, y: curY + 3.5, z: nd.z,
          vx: (Math.random() - 0.5) * 1.5, vy: 1.5, vz: (Math.random() - 0.5) * 1.5,
          sx0: 1.8, sx1: 6.2, sy0: 1.8, sy1: 6.2,
          rot: Math.random() * 6.28, vrot: 1, seed: Math.random() * 10,
          r: 0.72, g: 0.82, b: 0.72, a: 0.58,
          kind: 1, p1: 0, p2: 0, flat: 0,
          t: 0, dur: 1.3, drag: 1.1, grav: 0,
        }, 1);
      }
      if (nd.t >= nd.dur) {
        this.rootGroup.remove(nd.mesh);
        nd.mesh.material.dispose();
        this.nukeDescents.splice(i, 1);
      }
    }

    // 6. Update lingering Nuclear Fallout radioactive green ground glow
    for (let i = this.nukeFallouts.length - 1; i >= 0; i--) {
      const nf = this.nukeFallouts[i];
      nf.t += safeDt;
      const fade = clamp(1 - nf.t / nf.dur, 0, 1);
      const gy = nf.y || this._groundY(state, nf.x, nf.z);
      const pulse = 26 + Math.sin(t * 3.2 + i) * 3.0;
      this.addBatch.push(
        nf.x, gy + 0.32, nf.z, pulse, pulse, t * 0.25, i,
        0.18, 1.0, 0.36, 0.42 * fade, 0, 0, 0, 1
      );
      nf.sporeT -= safeDt;
      if (nf.sporeT <= 0 && fade > 0.1) {
        nf.sporeT = 0.20;
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * 11;
        this._pushParticle({
          additive: true,
          x: nf.x + Math.cos(a) * r, y: gy + 0.4, z: nf.z + Math.sin(a) * r,
          vx: (Math.random() - 0.5) * 0.8, vy: 1.8 + Math.random() * 1.8, vz: (Math.random() - 0.5) * 0.8,
          sx0: 0.7, sx1: 1.8, sy0: 0.7, sy1: 1.8,
          rot: 0, vrot: 0, seed: Math.random() * 10,
          r: 0.28, g: 1.0, b: 0.44, a: 0.55 * fade,
          kind: 0, p1: 0, p2: 0, flat: 0,
          t: 0, dur: 1.4, drag: 0.3, grav: 0,
        }, 0, 40);
      }
      if (nf.t >= nf.dur) this.nukeFallouts.splice(i, 1);
    }

    // 7. Update Radar Scans (sweeping blue ground radar ring)
    for (let i = this.radarScans.length - 1; i >= 0; i--) {
      const rs = this.radarScans[i];
      rs.t += safeDt;
      const fade = rs.t > rs.dur - 1.5 ? clamp((rs.dur - rs.t) / 1.5, 0, 1) : 1;
      const gy = rs.y || this._groundY(state, rs.x, rs.z);
      const diam = rs.radius * 2.0;
      this.addBatch.push(
        rs.x, gy + 0.42, rs.z, diam, diam, 0, i,
        0.28, 0.82, 1.0, 0.78 * fade, 4, 0, 0, 1
      );
      if (rs.t >= rs.dur) this.radarScans.splice(i, 1);
    }

    // 8. Update Orbital Zone Drop Pods
    for (let i = this.dropPods.length - 1; i >= 0; i--) {
      const dp = this.dropPods[i];
      dp.t += safeDt;
      if (dp.t < 0) {
        dp.mesh.visible = false;
        continue;
      }
      dp.mesh.visible = true;
      const p = clamp(dp.t / dp.dur, 0, 1);
      const e = p * p;
      const px = lerp(dp.sx, dp.ex, e);
      const py = lerp(dp.sy, dp.ey, e);
      const pz = lerp(dp.sz, dp.ez, e);
      dp.mesh.position.set(px, py, pz);
      dp.mesh.lookAt(dp.ex, dp.ey, dp.ez);
      // Re-entry fire aura
      this.addBatch.push(px, py + 0.5, pz, 3.4, 3.4, t * 5, i, 1.0, 0.56, 0.16, 0.92, 1, 1, 0, 0);
      dp.trailT -= safeDt;
      if (dp.trailT <= 0) {
        dp.trailT = 0.036;
        this._pushParticle({
          additive: true,
          x: px, y: py + 0.6, z: pz,
          vx: (Math.random() - 0.5) * 1.2, vy: 2.0, vz: (Math.random() - 0.5) * 1.2,
          sx0: 1.4, sx1: 3.4, sy0: 1.4, sy1: 3.4,
          rot: Math.random() * 6, vrot: 2, seed: Math.random() * 10,
          r: 1.0, g: 0.48, b: 0.12, a: 0.85,
          kind: 1, p1: 1, p2: 0, flat: 0,
          t: 0, dur: 0.52, drag: 1.5, grav: 0,
        }, 1);
      }
      if (dp.t >= dp.dur) {
        this.spawnExplosion(dp.ex, dp.ey, dp.ez, 1.8, 'fire');
        this._addShake(0.45);
        this.rootGroup.remove(dp.mesh);
        dp.mat.dispose();
        this.dropPods.splice(i, 1);
      }
    }

    // 9. Update Support Power Flybys (Orca Airstrike & Nod Vapor Bomber)
    for (let i = this.flybys.length - 1; i >= 0; i--) {
      const fb = this.flybys[i];
      fb.t += safeDt;
      if (fb.t < 0) {
        fb.mesh.visible = false;
        continue;
      }
      fb.mesh.visible = true;
      const p = clamp(fb.t / fb.dur, 0, 1);
      const px = lerp(fb.sx, fb.ex, p);
      const py = lerp(fb.sy, fb.ey, p);
      const pz = lerp(fb.sz, fb.ez, p);
      fb.mesh.position.set(px, py, pz);
      fb.mesh.lookAt(fb.ex, fb.ey, fb.ez);

      if (fb.kind === 'orca' && p >= 0.32 && p <= 0.58 && fb.firedCount < 4) {
        const expected = Math.floor(((p - 0.32) / 0.26) * 4) + 1;
        while (fb.firedCount < expected && fb.firedCount < 4) {
          fb.firedCount++;
          const rx = fb.tx + (Math.random() - 0.5) * 8;
          const rz = fb.tz + (Math.random() - 0.5) * 8;
          this.visualProjs.push({
            wpn: 'rocket', sx: px, sy: py - 0.8, sz: pz,
            ex: rx, ey: fb.ty, ez: rz, arc: 0.5, wobble: 0.6,
            t: 0, dur: 0.36, trailT: 0,
            onImpact: () => this.spawnExplosion(rx, fb.ty, rz, 1.9, 'fire', { heavyShockwave: true }),
          });
        }
      } else if (fb.kind === 'vapor' && p >= 0.44 && fb.firedCount === 0) {
        fb.firedCount = 1;
        this.visualProjs.push({
          wpn: 'bomb', sx: px, sy: py - 1.0, sz: pz,
          ex: fb.tx, ey: fb.ty, ez: fb.tz, arc: 0.4, wobble: 0,
          t: 0, dur: 0.52, trailT: 0,
          onImpact: () => {
            this._addShake(2.0);
            this.spawnExplosion(fb.tx, fb.ty + 1.0, fb.tz, 4.8, 'vapor', { isDestruction: true, heavyShockwave: true });
            this.spawnExplosion(fb.tx, fb.ty + 2.5, fb.tz, 3.6, 'greenTib');
            const dMat = new THREE.MeshBasicMaterial({
              color: 0xff6220, transparent: true, opacity: 0.78,
              blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
            });
            const d = new THREE.Mesh(this._geo.dome, dMat);
            d.position.set(fb.tx, fb.ty, fb.tz);
            this.rootGroup.add(d);
            this.meshEffects.push({
              mesh: d, mat: dMat, t: 0, dur: 1.5,
              onUpdate: (q, m, mt) => {
                const rad = 2 + Math.pow(q, 0.55) * 18;
                m.scale.set(rad, rad * 0.75, rad);
                mt.opacity = (1 - q) * 0.78;
              },
            });
          },
        });
      }

      if (fb.t >= fb.dur) {
        this.rootGroup.remove(fb.mesh);
        fb.mesh.traverse((o) => { if (o.material && o.material.dispose) o.material.dispose(); });
        this.flybys.splice(i, 1);
      }
    }

    // 10. Update timed 3D mesh effects (rail rings, sonic arcs, shock domes, mushroom clouds)
    for (let i = this.meshEffects.length - 1; i >= 0; i--) {
      const fx = this.meshEffects[i];
      fx.t += safeDt;
      const p = fx.t / fx.dur;
      if (p >= 1) {
        this.rootGroup.remove(fx.mesh);
        if (fx.mat && fx.mat.dispose) fx.mat.dispose();
        this.meshEffects.splice(i, 1);
      } else {
        fx.onUpdate(p, fx.mesh, fx.mat);
      }
    }

    // 11. Update timed energy beams (O(1) swap-pop removal)
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const bm = this.beams[i];
      bm.t += safeDt;
      if (bm.t >= bm.dur) {
        this.beams[i] = this.beams[this.beams.length - 1];
        this.beams.pop();
        continue;
      }
      const p = bm.t / bm.dur;
      const fade = 1 - p * p;
      this.beamBatch.push(
        bm.sx, bm.sy, bm.sz, bm.ex, bm.ey, bm.ez,
        bm.r, bm.g, bm.b, bm.a * fade,
        bm.width * (0.45 + 0.55 * (1 - p)),
        bm.coreWhite, bm.pulseFreq, bm.seed
      );
    }

    // 12. Update dynamic billboard & ring particles (O(1) swap-pop removal)
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.t += safeDt;
      if (pt.t < 0) continue;
      if (pt.t >= pt.dur) {
        this.particles[i] = this.particles[this.particles.length - 1];
        this.particles.pop();
        continue;
      }
      const p = pt.t / pt.dur;
      if (pt.drag) {
        const d = Math.exp(-pt.drag * safeDt);
        pt.vx *= d;
        pt.vy *= d;
        pt.vz *= d;
      }
      if (pt.grav) pt.vy -= pt.grav * safeDt;
      pt.x += pt.vx * safeDt;
      pt.y += pt.vy * safeDt;
      pt.z += pt.vz * safeDt;
      pt.rot += pt.vrot * safeDt;

      const grow = Math.pow(p, 0.72);
      const sx = lerp(pt.sx0, pt.sx1, grow);
      const sy = lerp(pt.sy0, pt.sy1, grow);
      const alpha = pt.a * (p < 0.12 ? p / 0.12 : Math.pow(1 - (p - 0.12) / 0.88, 1.35));

      const batch = pt.additive ? this.addBatch : this.alphaBatch;
      batch.push(
        pt.x, pt.y, pt.z, sx, sy, pt.rot, pt.seed,
        pt.r, pt.g, pt.b, alpha,
        pt.kind, pt.p1, pt.p2, pt.flat
      );
    }

    // 13. Update 3D flying debris shards (zero per-frame Euler allocation, O(1) swap-pop)
    let dCount = 0;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.t += safeDt;
      if (d.t >= d.dur) {
        this.debris[i] = this.debris[this.debris.length - 1];
        this.debris.pop();
        continue;
      }
      d.vy -= 22.0 * safeDt;
      d.x += d.vx * safeDt;
      d.y += d.vy * safeDt;
      d.z += d.vz * safeDt;
      const gy = this._groundY(state, d.x, d.z) + 0.18;
      if (d.y < gy) {
        d.y = gy;
        d.vy = Math.abs(d.vy) * 0.36;
        d.vx *= 0.62;
        d.vz *= 0.62;
      }
      d.rx += d.vrx * safeDt;
      d.ry += d.vry * safeDt;
      d.rz += d.vrz * safeDt;

      const p = d.t / d.dur;
      const s = d.scale * (p > 0.75 ? (1 - p) / 0.25 : 1);
      _v3A.set(d.x, d.y, d.z);
      _euler.set(d.rx, d.ry, d.rz);
      _quat.setFromEuler(_euler);
      _scale.setScalar(s);
      _mat4.compose(_v3A, _quat, _scale);
      _mat4.toArray(this.debrisMesh.instanceMatrix.array, dCount * 16);

      const cool = 1 - p * 0.75;
      const ic = this.debrisMesh.instanceColor.array;
      ic[dCount * 3] = d.r * cool + 0.14;
      ic[dCount * 3 + 1] = d.g * cool * cool + 0.12;
      ic[dCount * 3 + 2] = d.b * cool * cool + 0.12;
      dCount++;
    }
    this.debrisMesh.count = dCount;
    this.debrisMesh.visible = dCount > 0;
    if (dCount > 0) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
      this.debrisMesh.instanceColor.needsUpdate = true;
    }

    // 14. Flush GPU instanced batches
    this.addBatch.flush();
    this.alphaBatch.flush();
    this.beamBatch.flush();

    // 15. Update projected world-space floating callouts (zero DOM layout reads, pop-scale + anti-stacking!)
    if (this.callouts.length === 0) return;
    this._refreshViewportCache();

    const visibleCallouts = [];
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.t += safeDt;
      if (c.t >= c.dur) {
        this._releaseCalloutEl(c.el);
        this.callouts.splice(i, 1);
        continue;
      }
      const p = c.t / c.dur;
      const lift = (1 - Math.pow(1 - p, 2.1)) * 3.8;
      const proj = this._projectToScreen(c.x, c.y + lift, c.z);
      if (!proj || proj.visible === false) {
        if (c.vis) {
          c.vis = false;
          c.el.style.opacity = '0';
        }
      } else {
        c.vis = true;
        c.sx = proj.x + c.offX;
        c.sy = proj.y + c.sepY;
        visibleCallouts.push(c);
      }
    }

    // Screen-space collision separation: sort bottom-to-top and push overlapping callouts cleanly upward
    if (visibleCallouts.length > 1) {
      visibleCallouts.sort((a, b) => b.sy - a.sy);
      const minGapY = 26;
      const overlapX = 118;
      for (let i = 1; i < visibleCallouts.length; i++) {
        const cur = visibleCallouts[i];
        for (let j = 0; j < i; j++) {
          const below = visibleCallouts[j];
          if (Math.abs(cur.sx - below.sx) < overlapX) {
            const maxAllowedY = below.sy - minGapY;
            if (cur.sy > maxAllowedY) {
              const push = cur.sy - maxAllowedY;
              cur.sy = maxAllowedY;
              cur.sepY -= push;
            }
          }
        }
      }
    }

    for (let i = 0; i < visibleCallouts.length; i++) {
      const c = visibleCallouts[i];
      const p = c.t / c.dur;
      // Crisp pop-scale overshoot (0.52 -> 1.18 -> 1.0 -> 0.92 fade)
      let sc = 1.0;
      if (p < 0.08) {
        sc = lerp(0.52, 1.18, p / 0.08);
      } else if (p < 0.16) {
        sc = lerp(1.18, 1.0, (p - 0.08) / 0.08);
      } else if (p > 0.72) {
        sc = lerp(1.0, 0.92, (p - 0.72) / 0.28);
      }
      const opacity = p > 0.68 ? clamp((1 - p) / 0.32, 0, 1) : 1;
      c.el.style.transform = `translate3d(${c.sx.toFixed(1)}px, ${c.sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${sc.toFixed(3)})`;
      c.el.style.opacity = opacity.toFixed(3);
    }
  }

  clearAll() {
    this.particles.length = 0;
    this.beams.length = 0;
    this.debris.length = 0;
    this.visualProjs.length = 0;
    this.delayedBlasts.length = 0;
    this.burningSites.length = 0;
    this.radarScans.length = 0;
    this.nukeFallouts.length = 0;
    this.ionCharges.length = 0;
    for (const fx of this.meshEffects) {
      this.rootGroup.remove(fx.mesh);
      if (fx.mat && fx.mat.dispose) fx.mat.dispose();
    }
    this.meshEffects.length = 0;
    for (const nd of this.nukeDescents) {
      this.rootGroup.remove(nd.mesh);
      if (nd.mesh.material && nd.mesh.material.dispose) nd.mesh.material.dispose();
    }
    this.nukeDescents.length = 0;
    for (const dp of this.dropPods) {
      this.rootGroup.remove(dp.mesh);
      if (dp.mat && dp.mat.dispose) dp.mat.dispose();
    }
    this.dropPods.length = 0;
    for (const fb of this.flybys) {
      this.rootGroup.remove(fb.mesh);
    }
    this.flybys.length = 0;
    for (const c of this.callouts) this._releaseCalloutEl(c.el);
    this.callouts.length = 0;
    this._hasSimProjectiles = false;
  }

  dispose() {
    for (const unsub of this._unsubs) unsub();
    this._unsubs = [];
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function' && this._onWindowResize) {
      window.removeEventListener('resize', this._onWindowResize);
    }
    this.clearAll();
    this.addBatch.dispose();
    this.alphaBatch.dispose();
    this.beamBatch.dispose();
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
    for (const g of Object.values(this._geo)) g.dispose();
    this.scene.remove(this.rootGroup);
    if (this._calloutLayer && this._calloutLayer.parentElement) {
      this._calloutLayer.parentElement.removeChild(this._calloutLayer);
    }
    this._calloutLayer = null;
    this._calloutPool.length = 0;
  }
}
