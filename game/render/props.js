// ============================================================================
// TIBERIUM WATCH V2 — Battlefield Props, Tiberium, Bridges, Garrisons & Spikes
// ============================================================================
import * as THREE from '../../vendor/three.module.min.js';
import { FACTION_THEME } from '../core/constants.js';
import { MAPS } from '../core/factions.js';
import { clamp, lerp } from '../core/math.js';

/**
 * Lightweight BufferGeometry merger supporting position + normal + optional vertex color.
 */
function mergeGeometries(geometries) {
  const list = geometries.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    return nonIdx;
  });

  let totalVerts = 0;
  let hasColor = false;
  for (const g of list) {
    totalVerts += g.attributes.position.count;
    if (g.attributes.color) hasColor = true;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = hasColor ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  for (const g of list) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const col = g.attributes.color;
    const count = pos.count;

    positions.set(pos.array, offset * 3);
    normals.set(norm.array, offset * 3);
    if (colors) {
      if (col) {
        colors.set(col.array, offset * 3);
      } else {
        for (let i = 0; i < count; i++) {
          const o = (offset + i) * 3;
          colors[o] = 1;
          colors[o + 1] = 1;
          colors[o + 2] = 1;
        }
      }
    }
    offset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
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
    // Hexagonal shaft + sharp crystal pyramid tip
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
 * Build merged dressing geometries for ultra-low draw-call InstancedMeshes.
 */
function buildRuinGeometry() {
  const parts = [];
  const wallA = paintGeoColor(new THREE.BoxGeometry(3.2, 2.5, 0.42), 0x7a766e);
  wallA.translate(0, 1.25, -1.3);
  parts.push(wallA);

  const wallB = paintGeoColor(new THREE.BoxGeometry(0.42, 1.8, 2.6), 0x6f6b64);
  wallB.translate(-1.4, 0.9, -0.2);
  parts.push(wallB);

  const slab = paintGeoColor(new THREE.BoxGeometry(1.9, 0.32, 1.4), 0x5d5952);
  slab.rotateZ(0.24);
  slab.rotateY(0.4);
  slab.translate(0.5, 0.25, 0.35);
  parts.push(slab);

  const chunk = paintGeoColor(new THREE.DodecahedronGeometry(0.55, 0), 0x524e48);
  chunk.scale(1.3, 0.65, 1.1);
  chunk.translate(-0.5, 0.28, 0.7);
  parts.push(chunk);

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

function buildTreeGeometry(isBlueZone) {
  const parts = [];
  if (isBlueZone) {
    // Tactical suburban conifer / cypress
    const trunk = paintGeoColor(new THREE.CylinderGeometry(0.14, 0.22, 1.5, 6), 0x4f3b28);
    trunk.translate(0, 0.75, 0);
    parts.push(trunk);

    const tiers = [
      { r: 1.25, h: 1.8, y: 1.9, c: 0x2d4e2d },
      { r: 0.98, h: 1.65, y: 2.95, c: 0x355c34 },
      { r: 0.64, h: 1.4, y: 3.9, c: 0x3e6b3a },
    ];
    for (const t of tiers) {
      const cone = paintGeoColor(new THREE.ConeGeometry(t.r, t.h, 7), t.c);
      cone.translate(0, t.y, 0);
      parts.push(cone);
    }
  } else {
    // Gnarled dead wasteland tree
    const trunk = paintGeoColor(new THREE.CylinderGeometry(0.11, 0.24, 2.8, 6), 0x3d332a);
    trunk.rotateZ(0.08);
    trunk.translate(0, 1.35, 0);
    parts.push(trunk);

    const b1 = paintGeoColor(new THREE.CylinderGeometry(0.05, 0.11, 1.45, 5), 0x362d25);
    b1.rotateZ(-0.68);
    b1.translate(0.45, 2.25, 0.08);
    parts.push(b1);

    const b2 = paintGeoColor(new THREE.CylinderGeometry(0.04, 0.09, 1.3, 5), 0x362d25);
    b2.rotateZ(0.62);
    b2.rotateY(0.8);
    b2.translate(-0.38, 2.45, -0.2);
    parts.push(b2);

    const b3 = paintGeoColor(new THREE.CylinderGeometry(0.035, 0.075, 1.0, 5), 0x2e2620);
    b3.rotateX(0.58);
    b3.translate(0.05, 2.75, 0.35);
    parts.push(b3);
  }
  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

function buildRockGeometry(zoneType) {
  const col = zoneType === 'red' ? 0x3d4340 : zoneType === 'blue' ? 0x6b6f6c : 0x7b6752;
  const g = new THREE.DodecahedronGeometry(1.0, 1);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.82 + 0.32 * Math.sin(x * 3.7 + z * 2.9) * Math.cos(y * 4.1);
    pos.setXYZ(i, x * n * 1.15, Math.max(-0.3, y * n * 0.72), z * n * 1.05);
  }
  g.computeVertexNormals();
  const painted = paintGeoColor(g, col);
  g.dispose();
  return painted;
}

function buildBarrierGeometry() {
  const parts = [];
  const base = paintGeoColor(new THREE.BoxGeometry(2.4, 0.36, 0.65), 0x7d7d78);
  base.translate(0, 0.18, 0);
  parts.push(base);

  const wall = paintGeoColor(new THREE.BoxGeometry(2.35, 0.56, 0.34), 0x8e8e88);
  wall.translate(0, 0.62, 0);
  parts.push(wall);

  const stripe = paintGeoColor(new THREE.BoxGeometry(2.36, 0.11, 0.36), 0xd8a828);
  stripe.translate(0, 0.74, 0);
  parts.push(stripe);

  const merged = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

function buildLampGeometry() {
  const parts = [];
  const base = paintGeoColor(new THREE.CylinderGeometry(0.18, 0.24, 0.45, 6), 0x4d4a46);
  base.translate(0, 0.22, 0);
  parts.push(base);

  const pole = paintGeoColor(new THREE.CylinderGeometry(0.07, 0.11, 4.4, 6), 0x5c534a);
  pole.translate(0, 2.4, 0);
  parts.push(pole);

  const arm = paintGeoColor(new THREE.BoxGeometry(1.15, 0.08, 0.08), 0x554c43);
  arm.translate(0.52, 4.5, 0);
  parts.push(arm);

  const head = paintGeoColor(new THREE.BoxGeometry(0.42, 0.14, 0.24), 0x3b3836);
  head.translate(1.02, 4.44, 0);
  parts.push(head);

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

    // Dynamic tracked structures
    this._tibGreenInst = null;
    this._tibBlueInst = null;
    this._tibGreenList = []; // [{ crystal, field, baseScale }]
    this._tibBlueList = [];
    this._tibLights = [];
    this._tibFissureRings = [];
    this._tibGreenMat = null;
    this._tibBlueMat = null;

    this._bridgeEntries = new Map(); // id -> { intactGroup, ruinedGroup, hutBeacons, smokePuffs, destroyed, bridge }
    this._garrisonEntries = new Map(); // id -> { intactGroup, rubbleGroup, windowMat, beaconMat, squadLights, smokePuffs, lastOwner, lastDead }
    this._spikeEntries = new Map(); // id -> { group, rockerPivot, beaconMat, ringMat, lastOwner, phase }
    this._foxholeEntries = new Map(); // id -> { group }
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
    const craterMat = new THREE.MeshStandardMaterial({
      color: 0x262925,
      roughness: 0.94,
      metalness: 0.08,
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

      // Sunken glowing fissure vent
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

      // Subtle local glow light on every Tiberium fissure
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
          rot: c.rot ?? (i * 2.39996),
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
  // 2. DESTRUCTIBLE STEEL-TRUSS BRIDGES & REPAIR HUTS
  // ==========================================================================
  _buildBridges(state) {
    const bridges = state.bridges || [];
    if (bridges.length === 0) return;

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x52585e,
      roughness: 0.46,
      metalness: 0.72,
      envMapIntensity: 1.25,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: 0x2d3034,
      roughness: 0.65,
      metalness: 0.55,
    });
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x7c7a74,
      roughness: 0.88,
      metalness: 0.06,
    });
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x35373a,
      roughness: 0.72,
      metalness: 0.08,
    });
    const hazardMat = new THREE.MeshStandardMaterial({
      color: 0xe2a822,
      roughness: 0.52,
      metalness: 0.25,
    });
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xe6be46 });
    const charredMat = new THREE.MeshStandardMaterial({
      color: 0x1d1c1b,
      roughness: 0.92,
      metalness: 0.28,
    });
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0x1c1a18,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });

    for (const b of bridges) {
      let yaw = b.yaw || 0;
      let len = b.length || 22;
      const wid = b.width || 7.5;

      // Derive exact span orientation from hutA -> hutB when available so bridge meets road cleanly
      if (b.hutA && b.hutB) {
        const dx = b.hutB.x - b.hutA.x;
        const dz = b.hutB.z - b.hutA.z;
        const d = Math.hypot(dx, dz);
        if (d > 4) {
          yaw = Math.atan2(dx, dz);
        }
      }

      const bankY = (b.hutA && b.hutB)
        ? 0.5 * (this._heightAt(state, b.hutA.x, b.hutA.z) + this._heightAt(state, b.hutB.x, b.hutB.z))
        : this._heightAt(state, b.x, b.z);
      const by = b.y !== undefined
        ? b.y
        : Math.max(bankY, this._heightAt(state, b.x, b.z), (state.map?.waterLevel ?? -2) + 1.4);
      const bridgeRoot = new THREE.Group();
      bridgeRoot.position.set(b.x, by, b.z);
      bridgeRoot.rotation.y = yaw;
      this.root.add(bridgeRoot);

      // --- INTACT BRIDGE ---
      const intactGroup = new THREE.Group();
      bridgeRoot.add(intactGroup);

      // Road deck slab
      const deck = new THREE.Mesh(new THREE.BoxGeometry(wid, 0.55, len), deckMat);
      deck.position.y = -0.15;
      deck.castShadow = true;
      deck.receiveShadow = true;
      intactGroup.add(deck);

      // Center yellow dashed highway stripes
      const dashCount = Math.max(3, Math.floor(len / 3.2));
      for (let i = 0; i < dashCount; i++) {
        const z = lerp(-len * 0.42, len * 0.42, dashCount === 1 ? 0.5 : i / (dashCount - 1));
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 1.4), stripeMat);
        dash.position.set(0, 0.14, z);
        intactGroup.add(dash);
      }

      // Raised concrete curbs + hazard railings + steel Warren truss girders on both sides
      const halfW = wid * 0.5;
      const trussH = 2.6;
      const bays = Math.max(3, Math.round(len / 4.5));
      const bayLen = len / bays;

      for (const side of [-1, 1]) {
        const sx = side * (halfW - 0.25);
        // Concrete curb
        const curb = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.62, len), concreteMat);
        curb.position.set(sx, 0.22, 0);
        curb.castShadow = true;
        curb.receiveShadow = true;
        intactGroup.add(curb);

        // Top steel chord
        const topChord = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, len * 0.92), steelMat);
        topChord.position.set(sx, trussH, 0);
        topChord.castShadow = true;
        intactGroup.add(topChord);

        // Hazard rail strip
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, len * 0.94), hazardMat);
        rail.position.set(side * (halfW - 0.52), 0.72, 0);
        intactGroup.add(rail);

        // Vertical posts & diagonal Warren braces
        for (let i = 0; i <= bays; i++) {
          const z = -len * 0.46 + (i / bays) * (len * 0.92);
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.26, trussH, 0.26), steelMat);
          post.position.set(sx, trussH * 0.5, z);
          post.castShadow = true;
          intactGroup.add(post);

          if (i < bays) {
            const zMid = z + (len * 0.92) / (bays * 2);
            const diagLen = Math.hypot(bayLen * 0.92, trussH - 0.35);
            const diag = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, diagLen), darkSteelMat);
            diag.position.set(sx, trussH * 0.52, zMid);
            const tilt = Math.atan2(trussH - 0.35, bayLen * 0.92);
            diag.rotation.x = i % 2 === 0 ? tilt : -tilt;
            intactGroup.add(diag);
          }
        }
      }

      // Overhead portal cross-beams
      const portals = Math.max(2, bays - 1);
      for (let i = 0; i < portals; i++) {
        const z = lerp(-len * 0.38, len * 0.38, portals === 1 ? 0.5 : i / (portals - 1));
        const beam = new THREE.Mesh(new THREE.BoxGeometry(wid - 0.3, 0.26, 0.32), steelMat);
        beam.position.set(0, trussH, z);
        beam.castShadow = true;
        intactGroup.add(beam);
      }

      // Concrete river support piers & end abutments
      for (const zFrac of [-0.46, -0.18, 0.18, 0.46]) {
        const isEnd = Math.abs(zFrac) > 0.4;
        const pier = new THREE.Mesh(
          new THREE.BoxGeometry(isEnd ? wid + 0.8 : wid * 0.76, 8.5, isEnd ? 2.4 : 1.3),
          concreteMat
        );
        pier.position.set(0, -4.5, len * zFrac);
        pier.receiveShadow = true;
        intactGroup.add(pier);
      }

      // --- COLLAPSED RUINS GROUP (swapped when destroyed) ---
      const ruinedGroup = new THREE.Group();
      bridgeRoot.add(ruinedGroup);

      // Broken abutments at ends
      for (const endSign of [-1, 1]) {
        const stub = new THREE.Mesh(new THREE.BoxGeometry(wid + 0.6, 8.2, 2.6), concreteMat);
        stub.position.set(0, -4.3, endSign * len * 0.46);
        ruinedGroup.add(stub);

        // Snapped sagging road deck plunging into the river
        const brokenSlab = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.94, 0.55, len * 0.34), charredMat);
        brokenSlab.position.set(0, -1.65, endSign * len * 0.28);
        brokenSlab.rotation.x = endSign * 0.42;
        brokenSlab.rotation.z = endSign * 0.08;
        brokenSlab.castShadow = true;
        brokenSlab.receiveShadow = true;
        ruinedGroup.add(brokenSlab);

        // Twisted broken steel girder
        const girder = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, len * 0.36), darkSteelMat);
        girder.position.set(endSign * (halfW - 0.5), -0.65, endSign * len * 0.22);
        girder.rotation.x = endSign * 0.52;
        girder.rotation.y = endSign * 0.18;
        ruinedGroup.add(girder);
      }

      // Rising animated smoke puffs over destroyed bridge gap
      const smokePuffs = [];
      const puffGeo = new THREE.DodecahedronGeometry(0.95, 1);
      for (let i = 0; i < 4; i++) {
        const puff = new THREE.Mesh(puffGeo, smokeMat.clone());
        puff.position.set((i - 1.5) * 1.4, -0.4, (i % 2 === 0 ? -1 : 1) * len * 0.18);
        ruinedGroup.add(puff);
        smokePuffs.push({ mesh: puff, baseX: puff.position.x, baseZ: puff.position.z, phase: i * 0.85 });
      }

      // --- TWO BRIDGE REPAIR HUTS (hutA & hutB) ---
      const hutBeacons = [];
      const huts = [b.hutA, b.hutB].filter(Boolean);
      for (const h of huts) {
        const hy = this._heightAt(state, h.x, h.z);
        const hutGroup = new THREE.Group();
        hutGroup.position.set(h.x, hy, h.z);
        hutGroup.rotation.y = yaw;

        const body = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.85, 2.1), concreteMat);
        body.position.y = 0.92;
        body.castShadow = true;
        body.receiveShadow = true;
        hutGroup.add(body);

        const roof = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.28, 2.4), steelMat);
        roof.position.y = 1.95;
        roof.rotation.z = 0.08;
        roof.castShadow = true;
        hutGroup.add(roof);

        const trim = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.26, 2.16), hazardMat);
        trim.position.y = 0.32;
        hutGroup.add(trim);

        const beaconMat = new THREE.MeshBasicMaterial({ color: 0x38ff80 });
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), beaconMat);
        beacon.position.set(0, 2.38, 0);
        hutGroup.add(beacon);

        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xffaa22,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const alertRing = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.85, 20), ringMat);
        alertRing.rotation.x = -Math.PI / 2;
        alertRing.position.y = 0.18;
        hutGroup.add(alertRing);

        this.root.add(hutGroup);
        hutBeacons.push({ beacon, beaconMat, alertRing, ringMat });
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
      hb.beaconMat.color.setHex(destroyed ? 0xff9a18 : 0x34f078);
      hb.ringMat.opacity = destroyed ? 0.78 : 0.0;
    }
  }

  // ==========================================================================
  // 3. URBAN GARRISONABLE BUILDINGS (Office Towers, Warehouses, Bunkers)
  // ==========================================================================
  _buildGarrisons(state) {
    const garrisons = state.garrisons || [];
    if (garrisons.length === 0) return;

    const concreteLight = new THREE.MeshStandardMaterial({ color: 0x86847d, roughness: 0.84, metalness: 0.06 });
    const concreteDark = new THREE.MeshStandardMaterial({ color: 0x5c5c58, roughness: 0.82, metalness: 0.12 });
    const roofSteel = new THREE.MeshStandardMaterial({ color: 0x454a4f, roughness: 0.56, metalness: 0.52 });
    const rubbleMat = new THREE.MeshStandardMaterial({ color: 0x484540, roughness: 0.94, metalness: 0.05 });

    for (let idx = 0; idx < garrisons.length; idx++) {
      const g = garrisons[idx];
      const gy = g.y !== undefined ? g.y : this._heightAt(state, g.x, g.z);
      const style = g.urbanStyle ?? (idx % 3); // 0=office, 1=warehouse, 2=bunker
      const r = g.radius || 3.2;

      const root = new THREE.Group();
      root.position.set(g.x, gy, g.z);
      root.rotation.y = g.yaw ?? ((idx * 1.17) % (Math.PI * 2));
      this.root.add(root);

      const intactGroup = new THREE.Group();
      root.add(intactGroup);

      // Shared dynamic window/beacon materials per garrison so team color lights up when garrisoned!
      const windowMat = new THREE.MeshStandardMaterial({
        color: 0x1d2630,
        emissive: 0x0b1218,
        emissiveIntensity: 0.35,
        roughness: 0.2,
        metalness: 0.65,
      });
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0x6a7888 });
      const squadLights = [];

      if (style === 0 || style === 'office' || style === 'tower') {
        // Multi-story Concrete Urban Office Tower
        const w = r * 1.35;
        const h = r * 2.25;
        const main = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), concreteLight);
        main.position.y = h * 0.5;
        main.castShadow = true;
        main.receiveShadow = true;
        intactGroup.add(main);

        // Stepped upper penthouse & parapet
        const top = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, h * 0.24, w * 0.72), concreteDark);
        top.position.y = h + h * 0.12;
        top.castShadow = true;
        intactGroup.add(top);

        // 3 illuminated window floor bands
        for (let f = 0; f < 3; f++) {
          const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.55, w + 0.08), windowMat);
          band.position.y = h * (0.24 + f * 0.26);
          intactGroup.add(band);
        }

        // Roof antenna + beacon
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 2.4, 5), roofSteel);
        mast.position.set(w * 0.16, h + h * 0.24 + 1.2, 0);
        intactGroup.add(mast);

        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), beaconMat);
        beacon.position.set(w * 0.16, h + h * 0.24 + 2.45, 0);
        intactGroup.add(beacon);

        // 3 rooftop squad pip lights
        for (let s = 0; s < 3; s++) {
          const pipMat = new THREE.MeshBasicMaterial({ color: 0x333c44 });
          const pip = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.24, 0.45), pipMat);
          pip.position.set((s - 1) * 0.85, h + 0.15, w * 0.44);
          intactGroup.add(pip);
          squadLights.push(pipMat);
        }
      } else if (style === 1 || style === 'warehouse') {
        // Reinforced Concrete Industrial Warehouse
        const w = r * 1.75;
        const d = r * 1.3;
        const h = r * 1.15;
        const hall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), concreteLight);
        hall.position.y = h * 0.5;
        hall.castShadow = true;
        hall.receiveShadow = true;
        intactGroup.add(hall);

        const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.32, d + 0.25), roofSteel);
        roof.position.y = h + 0.16;
        roof.castShadow = true;
        intactGroup.add(roof);

        // Clerestory window strip
        const win = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.58, d * 0.82), windowMat);
        win.position.y = h * 0.68;
        intactGroup.add(win);

        const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.35, 0.65), beaconMat);
        beacon.position.y = h + 0.5;
        intactGroup.add(beacon);

        for (let s = 0; s < 3; s++) {
          const pipMat = new THREE.MeshBasicMaterial({ color: 0x333c44 });
          const pip = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, 0.45), pipMat);
          pip.position.set((s - 1) * 0.9, h + 0.4, d * 0.42);
          intactGroup.add(pip);
          squadLights.push(pipMat);
        }
      } else {
        // Fortified Military Pillbox Bunker
        const base = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.95, r * 1.18, 2.3, 8), concreteDark);
        base.position.y = 1.15;
        base.castShadow = true;
        base.receiveShadow = true;
        intactGroup.add(base);

        // Armored firing slits band
        const slits = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.99, r * 1.03, 0.48, 8), windowMat);
        slits.position.y = 1.55;
        intactGroup.add(slits);

        const cupola = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.52, r * 0.68, 0.8, 8), roofSteel);
        cupola.position.y = 2.65;
        cupola.castShadow = true;
        intactGroup.add(cupola);

        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 8), beaconMat);
        beacon.position.y = 3.25;
        intactGroup.add(beacon);

        for (let s = 0; s < 3; s++) {
          const pipMat = new THREE.MeshBasicMaterial({ color: 0x333c44 });
          const pip = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.22, 0.38), pipMat);
          const ang = ((s - 1) * 0.55);
          pip.position.set(Math.sin(ang) * r * 0.72, 2.42, Math.cos(ang) * r * 0.72);
          intactGroup.add(pip);
          squadLights.push(pipMat);
        }
      }

      // Damage smoke puffs (hidden until HP < 65%)
      const smokePuffs = [];
      const puffGeo = new THREE.DodecahedronGeometry(0.62, 0);
      for (let i = 0; i < 3; i++) {
        const pm = new THREE.MeshBasicMaterial({
          color: 0x201d1b,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const puff = new THREE.Mesh(puffGeo, pm);
        puff.visible = false;
        intactGroup.add(puff);
        smokePuffs.push({ mesh: puff, mat: pm, phase: i * 1.15, ox: (i - 1) * 0.85 });
      }

      // Collapsed rubble pile (shown when dead)
      const rubbleGroup = new THREE.Group();
      rubbleGroup.visible = false;
      const mound = new THREE.Mesh(new THREE.DodecahedronGeometry(r * 0.9, 1), rubbleMat);
      mound.scale.set(1.2, 0.38, 1.15);
      mound.position.y = 0.32;
      mound.receiveShadow = true;
      rubbleGroup.add(mound);
      const slab = new THREE.Mesh(new THREE.BoxGeometry(r * 0.9, 0.35, r * 0.65), concreteDark);
      slab.position.set(0.4, 0.45, -0.2);
      slab.rotation.set(0.28, 0.6, -0.22);
      rubbleGroup.add(slab);
      root.add(rubbleGroup);

      this._garrisonEntries.set(g.id, {
        garrison: g,
        intactGroup,
        rubbleGroup,
        windowMat,
        beaconMat,
        squadLights,
        smokePuffs,
        lastOwner: undefined,
        lastSquadCount: -1,
        lastDead: false,
      });
    }
  }

  // ==========================================================================
  // 4. CAPTURABLE TIBERIUM SPIKES (Animated Pumping Derrick + Team Beacon)
  // ==========================================================================
  _buildSpikes(state) {
    const spikes = state.spikes || [];
    if (spikes.length === 0) return;

    const padMat = new THREE.MeshStandardMaterial({ color: 0x66686a, roughness: 0.84, metalness: 0.14 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x4b525a, roughness: 0.45, metalness: 0.76, envMapIntensity: 1.3 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.55, metalness: 0.62 });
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

      // Octagonal concrete derrick pad
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.55, 0.45, 8), padMat);
      pad.position.y = 0.22;
      pad.castShadow = true;
      pad.receiveShadow = true;
      group.add(pad);

      // Tapered 4-leg industrial lattice derrick
      for (let leg = 0; leg < 4; leg++) {
        const a = (leg / 4) * Math.PI * 2 + Math.PI * 0.25;
        const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 6.2, 5), steelMat);
        strut.position.set(Math.cos(a) * 0.85, 3.2, Math.sin(a) * 0.85);
        strut.rotation.z = Math.cos(a) * 0.16;
        strut.rotation.x = -Math.sin(a) * 0.16;
        strut.castShadow = true;
        group.add(strut);
      }

      // Central drill pipe & glowing green Tiberium extraction column
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 5.4, 8), tibPipeMat);
      pipe.position.y = 2.8;
      group.add(pipe);

      // Side pressure storage drum
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 2.4, 10), darkMat);
      tank.position.set(1.25, 1.55, 0);
      tank.castShadow = true;
      group.add(tank);

      // Animated Pumping Rocker Arm / Horsehead Pivot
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

      // Team-colored glowing crown beacon & ground status ring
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
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x9c8866, roughness: 0.92, metalness: 0.02 });
    const pitMat = new THREE.MeshStandardMaterial({ color: 0x2c241c, roughness: 0.96, metalness: 0.0 });
    const teamMat = new THREE.MeshBasicMaterial({ color: this._teamHex(state, fh.team) });

    // Recessed earthen pit disc
    const pit = new THREE.Mesh(new THREE.CircleGeometry(r * 0.85, 14), pitMat);
    pit.rotation.x = -Math.PI / 2;
    pit.position.y = 0.05;
    group.add(pit);

    // 2 staggered courses of curved sandbags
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

    // Team-colored tactical identification ring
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
  // 6. INSTANCED BATTLEFIELD DRESSING (Ultra-Low Draw Calls from propAnchors)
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

    const addInstanced = (items, geo, mat, castShadow = true) => {
      if (!items || items.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, items.length);
      inst.castShadow = castShadow;
      inst.receiveShadow = true;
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

    const stdMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.08,
      envMapIntensity: 0.8,
    });

    if (groups.ruin.length) {
      addInstanced(groups.ruin, buildRuinGeometry(), stdMat.clone(), true);
    }
    if (groups.tree.length) {
      addInstanced(groups.tree, buildTreeGeometry(mapSpec.zoneType === 'blue'), stdMat.clone(), true);
    }
    if (groups.rock.length) {
      addInstanced(groups.rock, buildRockGeometry(mapSpec.zoneType), stdMat.clone(), true);
    }
    if (groups.barrier.length) {
      addInstanced(groups.barrier, buildBarrierGeometry(), stdMat.clone(), true);
    }
    if (groups.lamp.length) {
      const lampMetalMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.58,
        metalness: 0.55,
      });
      addInstanced(groups.lamp, buildLampGeometry(), lampMetalMat, true);

      // Subtle glowing amber lamp heads in 1 instanced draw call!
      const bulbGeo = new THREE.BoxGeometry(0.34, 0.08, 0.18);
      const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffc872 });
      const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, groups.lamp.length);
      for (let i = 0; i < groups.lamp.length; i++) {
        const a = groups.lamp[i];
        const y = a.y !== undefined ? a.y : this._heightAt(state, a.x, a.z);
        const s = a.scale ?? 1.0;
        const yaw = a.yaw ?? 0;
        const ox = Math.cos(yaw) * 1.02 * s;
        const oz = -Math.sin(yaw) * 1.02 * s;
        this._dummy.position.set(a.x + ox, y + 4.35 * s, a.z + oz);
        this._dummy.rotation.set(0, yaw, 0);
        this._dummy.scale.set(s, s, s);
        this._dummy.updateMatrix();
        bulbs.setMatrixAt(i, this._dummy.matrix);
      }
      bulbs.instanceMatrix.needsUpdate = true;
      this.root.add(bulbs);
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

    // 2. Destructible Bridges sync & destroyed smoke plumes + repair hut beacons
    for (const entry of this._bridgeEntries.values()) {
      const b = entry.bridge;
      const isDestroyed = !!b.destroyed;
      if (isDestroyed !== entry.destroyed) {
        this._setBridgeState(entry, isDestroyed);
      }
      if (isDestroyed) {
        const pulse = 0.55 + 0.45 * Math.sin(t * 5.2);
        for (const hb of entry.hutBeacons) {
          hb.beacon.scale.setScalar(0.9 + pulse * 0.38);
          hb.ringMat.opacity = 0.35 + pulse * 0.55;
          hb.alertRing.scale.setScalar(0.92 + pulse * 0.18);
        }
        for (const sp of entry.smokePuffs) {
          const p = (t * 0.36 + sp.phase) % 1;
          sp.mesh.position.set(sp.baseX + Math.sin(t + sp.phase) * 0.45, -0.35 + p * 4.2, sp.baseZ);
          sp.mesh.scale.setScalar(0.65 + p * 1.45);
          sp.mesh.material.opacity = Math.sin(p * Math.PI) * 0.46;
        }
      }
    }

    // 3. Urban Garrisons (team-lit windows, squad pips, damage smoke, collapse)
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
        const hex = owned ? this._teamHex(state, owner) : 0x1d2630;
        const glow = owned ? this._teamGlow(state, owner) : 0x0b1218;

        entry.windowMat.color.setHex(owned ? hex : 0x1d2630);
        entry.windowMat.emissive.setHex(glow);
        entry.windowMat.emissiveIntensity = owned ? 1.05 : 0.25;
        entry.beaconMat.color.setHex(owned ? hex : 0x6a7888);

        for (let i = 0; i < entry.squadLights.length; i++) {
          entry.squadLights[i].color.setHex(i < squadCount ? hex : 0x262d34);
        }
      }

      const hpFrac = g.maxHp ? g.hp / g.maxHp : 1;
      const damaged = hpFrac < 0.65;
      for (const sp of entry.smokePuffs) {
        sp.mesh.visible = damaged;
        if (damaged) {
          const p = (t * 0.45 + sp.phase) % 1;
          sp.mesh.position.set(sp.ox + Math.sin(t * 1.4 + sp.phase) * 0.3, 3.2 + p * 3.6, Math.cos(t + sp.phase) * 0.25);
          sp.mesh.scale.setScalar(0.55 + p * 1.35);
          sp.mat.opacity = Math.sin(p * Math.PI) * (0.55 * (1 - hpFrac));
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
    this.scene.remove(this.root);
  }
}
