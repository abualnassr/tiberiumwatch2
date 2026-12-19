// ============================================================================
// TIBERIUM WATCH II — Cinema WebGL2 HDR Selective Bloom & Filmic Post-FX
// Zero-dependency Dual-Kawase Bloom, Shockwave Distortion & Split-Tone Grading
// ============================================================================
import * as THREE from '../../vendor/three.module.min.js';
import { clamp } from '../core/math.js';

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Soft-knee HDR bright-pass extraction + 4-tap downsample
const EXTRACT_FRAG = /* glsl */ `
  uniform sampler2D uTex;
  uniform vec2 uTexelSize;
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;

  vec3 samplePrefilter(vec2 uv) {
    vec3 c = texture2D(uTex, uv).rgb;
    float br = max(c.r, max(c.g, c.b));
    float soft = br - uThreshold + uKnee;
    soft = clamp(soft, 0.0, 2.0 * uKnee);
    soft = (soft * soft) / max(0.0001, 4.0 * uKnee);
    float contrib = max(soft, br - uThreshold) / max(br, 0.0001);
    return min(c * contrib, vec3(6.0));
  }

  void main() {
    vec2 d = uTexelSize * 1.15;
    vec3 sum = samplePrefilter(vUv + vec2(-d.x, -d.y));
    sum += samplePrefilter(vUv + vec2( d.x, -d.y));
    sum += samplePrefilter(vUv + vec2(-d.x,  d.y));
    sum += samplePrefilter(vUv + vec2( d.x,  d.y));
    gl_FragColor = vec4(sum * 0.25, 1.0);
  }
`;

// Dual-Kawase 5-tap downsample (wide, silky halo without banding)
const DOWN_FRAG = /* glsl */ `
  uniform sampler2D uTex;
  uniform vec2 uTexelSize;
  varying vec2 vUv;

  void main() {
    vec2 d = uTexelSize * 1.35;
    vec3 sum = texture2D(uTex, vUv).rgb * 4.0;
    sum += texture2D(uTex, vUv + vec2(-d.x, -d.y)).rgb;
    sum += texture2D(uTex, vUv + vec2( d.x, -d.y)).rgb;
    sum += texture2D(uTex, vUv + vec2(-d.x,  d.y)).rgb;
    sum += texture2D(uTex, vUv + vec2( d.x,  d.y)).rgb;
    gl_FragColor = vec4(sum * 0.125, 1.0);
  }
`;

// Dual-Kawase 8-tap tent upsample + additive blend with higher mip
const UP_FRAG = /* glsl */ `
  uniform sampler2D uTex;
  uniform sampler2D uBase;
  uniform vec2 uTexelSize;
  uniform float uBlend;
  varying vec2 vUv;

  void main() {
    vec2 d = uTexelSize * 1.65;
    vec3 sum = texture2D(uTex, vUv + vec2(-d.x * 2.0, 0.0)).rgb;
    sum += texture2D(uTex, vUv + vec2( d.x * 2.0, 0.0)).rgb;
    sum += texture2D(uTex, vUv + vec2(0.0, -d.y * 2.0)).rgb;
    sum += texture2D(uTex, vUv + vec2(0.0,  d.y * 2.0)).rgb;
    sum += texture2D(uTex, vUv + vec2(-d.x, -d.y)).rgb * 2.0;
    sum += texture2D(uTex, vUv + vec2( d.x, -d.y)).rgb * 2.0;
    sum += texture2D(uTex, vUv + vec2(-d.x,  d.y)).rgb * 2.0;
    sum += texture2D(uTex, vUv + vec2( d.x,  d.y)).rgb * 2.0;
    vec3 blurred = sum / 12.0;
    vec3 baseCol = texture2D(uBase, vUv).rgb;
    gl_FragColor = vec4(baseCol + blurred * uBlend, 1.0);
  }
`;

// Final Cinematic Composite: Shockwave Refraction + HDR Bloom + ACES Filmic + Split-Tone Grading + Vignette
const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D uScene;
  uniform sampler2D uBloom;
  uniform float uExposure;
  uniform float uBloomStrength;
  uniform float uSlowMo;
  uniform float uStorm;
  uniform float uLightning;
  uniform vec4 uShock;     // xy = screen UV, z = radius, w = strength
  uniform float uAspect;
  varying vec2 vUv;

  // Crisp Narkowicz ACES Filmic Curve
  vec3 acesFilm(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  vec3 linearToSrgb(vec3 c) {
    return mix(
      c * 12.92,
      1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
      step(vec3(0.0031308), c)
    );
  }

  void main() {
    vec2 uv = vUv;
    float caShift = 0.0;

    // Optional radial blast shockwave heat-refraction
    if (uShock.w > 0.001) {
      vec2 diff = uv - uShock.xy;
      vec2 diffA = vec2(diff.x * uAspect, diff.y);
      float dist = length(diffA);
      float ring = exp(-pow((dist - uShock.z) * 14.0, 2.0));
      vec2 dir = dist > 0.0005 ? normalize(diff) : vec2(0.0);
      uv += dir * ring * uShock.w * 0.022;
      caShift = ring * uShock.w * 0.006;
    }

    vec3 col;
    if (caShift > 0.0003) {
      col.r = texture2D(uScene, clamp(uv + vec2(caShift, 0.0), 0.001, 0.999)).r;
      col.g = texture2D(uScene, clamp(uv, 0.001, 0.999)).g;
      col.b = texture2D(uScene, clamp(uv - vec2(caShift, 0.0), 0.001, 0.999)).b;
    } else {
      col = texture2D(uScene, clamp(uv, 0.001, 0.999)).rgb;
    }

    vec3 bloom = texture2D(uBloom, clamp(uv, 0.001, 0.999)).rgb;
    col += bloom * uBloomStrength;

    // Subtle Ion Storm lightning sky-flash lift
    if (uLightning > 0.001) {
      col += vec3(0.14, 0.30, 0.28) * uLightning * 0.45;
    }

    // Filmic ACES Tone Mapping
    col *= uExposure;
    col = acesFilm(col);

    // Subtle AAA Split-Tone Color Grading (warm amber highlights, crisp steel-blue shadows)
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    vec3 shadowTint = vec3(0.94, 0.98, 1.05);
    vec3 hiTint = vec3(1.04, 1.01, 0.96);
    col *= mix(shadowTint, hiTint, smoothstep(0.18, 0.78, luma));

    // Gentle vibrancy boost without clipping skin/sand
    float sat = mix(1.10, 0.88, uSlowMo * 0.65);
    col = mix(vec3(luma), col, sat);

    // Tactical Slow-Mo cool cyan focus vignette
    vec2 center = vUv - 0.5;
    float r2 = dot(center, center);
    float vig = 1.0 - smoothstep(0.26, 0.78, r2) * (0.24 + uStorm * 0.10 + uSlowMo * 0.14);
    col *= vig;
    if (uSlowMo > 0.01) {
      float edge = smoothstep(0.20, 0.55, r2);
      col = mix(col, col * vec3(0.86, 0.98, 1.15) + vec3(0.02, 0.09, 0.14) * edge, uSlowMo * 0.55);
    }

    gl_FragColor = vec4(linearToSrgb(clamp(col, 0.0, 1.0)), 1.0);
  }
`;

export class PostFXPipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.enabled = true;
    this.bloomStrength = 0.30;
    this.bloomThreshold = 1.28;
    this.slowMoBlend = 0;
    this.stormBlend = 0;
    this.lightningFlash = 0;

    // Active radial shockwave state
    this._shock = { active: false, u: 0.5, v: 0.5, radius: 0, speed: 1.35, strength: 0, age: 0, maxAge: 0.55 };

    // Detect WebGL2 + HalfFloat render target support cleanly
    const gl = renderer.getContext();
    const isWebGL2 = !!(renderer.capabilities && renderer.capabilities.isWebGL2);
    const hasHalfFloat =
      isWebGL2
        ? !!(gl && (gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float')))
        : !!(gl && gl.getExtension('OES_texture_half_float_linear'));
    this._isWebGL2 = isWebGL2;
    this._rtType = hasHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this._samples = isWebGL2 ? 4 : 0;

    // Fullscreen triangle/quad setup
    this._fsScene = new THREE.Scene();
    this._fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this._fsGeo = new THREE.PlaneGeometry(2, 2);

    this._extractMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: EXTRACT_FRAG,
      uniforms: {
        uTex: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / 512, 1 / 512) },
        uThreshold: { value: this.bloomThreshold },
        uKnee: { value: 0.55 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this._downMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: DOWN_FRAG,
      uniforms: {
        uTex: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / 256, 1 / 256) },
      },
      depthTest: false,
      depthWrite: false,
    });

    this._upMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: UP_FRAG,
      uniforms: {
        uTex: { value: null },
        uBase: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / 256, 1 / 256) },
        uBlend: { value: 0.85 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this._compMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        uScene: { value: null },
        uBloom: { value: null },
        uExposure: { value: 1.18 },
        uBloomStrength: { value: this.bloomStrength },
        uSlowMo: { value: 0 },
        uStorm: { value: 0 },
        uLightning: { value: 0 },
        uShock: { value: new THREE.Vector4(0.5, 0.5, 0, 0) },
        uAspect: { value: 16 / 9 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this._fsQuad = new THREE.Mesh(this._fsGeo, this._compMat);
    this._fsQuad.frustumCulled = false;
    this._fsScene.add(this._fsQuad);

    this._sceneRT = null;
    this._mip1 = null;
    this._mip2 = null;
    this._mip3 = null;
    this._up2 = null;
    this._up1 = null;
    this._width = 0;
    this._height = 0;
  }

  _makeRT(w, h, withDepth = false, samples = 0) {
    const rt = new THREE.WebGLRenderTarget(Math.max(2, w | 0), Math.max(2, h | 0), {
      type: this._rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: withDepth,
      stencilBuffer: false,
      samples,
    });
    rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
    return rt;
  }

  resize(pixelWidth, pixelHeight) {
    const w = Math.max(64, Math.floor(pixelWidth));
    const h = Math.max(64, Math.floor(pixelHeight));
    if (w === this._width && h === this._height && this._sceneRT) return;
    this._width = w;
    this._height = h;
    this._disposeRTs();

    this._sceneRT = this._makeRT(w, h, true, this._samples);
    const w1 = Math.max(32, w >> 1);
    const h1 = Math.max(32, h >> 1);
    const w2 = Math.max(16, w >> 2);
    const h2 = Math.max(16, h >> 2);
    const w3 = Math.max(8, w >> 3);
    const h3 = Math.max(8, h >> 3);

    this._mip1 = this._makeRT(w1, h1, false, 0);
    this._mip2 = this._makeRT(w2, h2, false, 0);
    this._mip3 = this._makeRT(w3, h3, false, 0);
    this._up2 = this._makeRT(w2, h2, false, 0);
    this._up1 = this._makeRT(w1, h1, false, 0);
    this._compMat.uniforms.uAspect.value = w / Math.max(1, h);
  }

  setSamples(samples) {
    const s = this._isWebGL2 ? clamp(samples | 0, 0, 4) : 0;
    if (s === this._samples) return;
    this._samples = s;
    if (this._width > 0 && this._height > 0) {
      const w = this._width;
      const h = this._height;
      this._width = 0;
      this.resize(w, h);
    }
  }

  triggerShockwave(u, v, strength = 1.0) {
    if (!Number.isFinite(u) || !Number.isFinite(v)) return;
    this._shock.active = true;
    this._shock.u = clamp(u, 0.05, 0.95);
    this._shock.v = clamp(v, 0.05, 0.95);
    this._shock.radius = 0.02;
    this._shock.strength = clamp(strength, 0.25, 1.8);
    this._shock.age = 0;
    this._shock.maxAge = 0.52;
  }

  update(dt) {
    const s = this._shock;
    if (s.active) {
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this._compMat.uniforms.uShock.value.set(0.5, 0.5, 0, 0);
      } else {
        const t = s.age / s.maxAge;
        s.radius = 0.02 + t * 0.52;
        const fade = (1 - t) * (1 - t);
        this._compMat.uniforms.uShock.value.set(s.u, s.v, s.radius, s.strength * fade);
      }
    }
  }

  render(scene, camera, exposure = 1.18) {
    if (!this.enabled) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }

    const r = this.renderer;
    const size = new THREE.Vector2();
    r.getDrawingBufferSize(size);
    if (size.x < 16 || size.y < 16) return;
    this.resize(size.x, size.y);

    const prevToneMapping = r.toneMapping;
    const prevAutoClear = r.autoClear;

    try {
      // 1. Render main 3D scene into linear HDR buffer (no tone mapping yet so emissives > 1.0 bloom!)
      r.toneMapping = THREE.NoToneMapping;
      r.setRenderTarget(this._sceneRT);
      r.clear(true, true, false);
      r.render(scene, camera);

      // Disable shadows during fullscreen post-processing passes
      const prevShadow = r.shadowMap.enabled;
      r.shadowMap.enabled = false;
      r.autoClear = false;

      // 2. Bright-pass extract + downsample -> mip1 (1/2 res)
      this._extractMat.uniforms.uTex.value = this._sceneRT.texture;
      this._extractMat.uniforms.uTexelSize.value.set(1 / this._width, 1 / this._height);
      this._extractMat.uniforms.uThreshold.value = this.bloomThreshold;
      this._fsQuad.material = this._extractMat;
      r.setRenderTarget(this._mip1);
      r.render(this._fsScene, this._fsCam);

      // 3. Dual-Kawase Downsample mip1 -> mip2 (1/4 res) -> mip3 (1/8 res)
      this._downMat.uniforms.uTex.value = this._mip1.texture;
      this._downMat.uniforms.uTexelSize.value.set(1 / this._mip1.width, 1 / this._mip1.height);
      this._fsQuad.material = this._downMat;
      r.setRenderTarget(this._mip2);
      r.render(this._fsScene, this._fsCam);

      this._downMat.uniforms.uTex.value = this._mip2.texture;
      this._downMat.uniforms.uTexelSize.value.set(1 / this._mip2.width, 1 / this._mip2.height);
      r.setRenderTarget(this._mip3);
      r.render(this._fsScene, this._fsCam);

      // 4. Dual-Kawase Upsample mip3 -> up2 -> up1
      this._upMat.uniforms.uTex.value = this._mip3.texture;
      this._upMat.uniforms.uBase.value = this._mip2.texture;
      this._upMat.uniforms.uTexelSize.value.set(1 / this._mip3.width, 1 / this._mip3.height);
      this._upMat.uniforms.uBlend.value = 0.88;
      this._fsQuad.material = this._upMat;
      r.setRenderTarget(this._up2);
      r.render(this._fsScene, this._fsCam);

      this._upMat.uniforms.uTex.value = this._up2.texture;
      this._upMat.uniforms.uBase.value = this._mip1.texture;
      this._upMat.uniforms.uTexelSize.value.set(1 / this._up2.width, 1 / this._up2.height);
      this._upMat.uniforms.uBlend.value = 0.78;
      r.setRenderTarget(this._up1);
      r.render(this._fsScene, this._fsCam);

      // 5. Final Cinematic Filmic Composite -> Screen
      this._compMat.uniforms.uScene.value = this._sceneRT.texture;
      this._compMat.uniforms.uBloom.value = this._up1.texture;
      this._compMat.uniforms.uExposure.value = exposure;
      this._compMat.uniforms.uBloomStrength.value = this.bloomStrength;
      this._compMat.uniforms.uSlowMo.value = this.slowMoBlend;
      this._compMat.uniforms.uStorm.value = this.stormBlend;
      this._compMat.uniforms.uLightning.value = this.lightningFlash;
      this._fsQuad.material = this._compMat;
      r.setRenderTarget(null);
      r.render(this._fsScene, this._fsCam);

      r.shadowMap.enabled = prevShadow;
    } finally {
      r.setRenderTarget(null);
      r.toneMapping = prevToneMapping;
      r.autoClear = prevAutoClear;
    }
  }

  _disposeRTs() {
    if (this._sceneRT) this._sceneRT.dispose();
    if (this._mip1) this._mip1.dispose();
    if (this._mip2) this._mip2.dispose();
    if (this._mip3) this._mip3.dispose();
    if (this._up2) this._up2.dispose();
    if (this._up1) this._up1.dispose();
    this._sceneRT = this._mip1 = this._mip2 = this._mip3 = this._up2 = this._up1 = null;
  }

  dispose() {
    this._disposeRTs();
    this._fsGeo.dispose();
    this._extractMat.dispose();
    this._downMat.dispose();
    this._upMat.dispose();
    this._compMat.dispose();
  }
}
