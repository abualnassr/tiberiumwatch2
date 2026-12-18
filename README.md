<div align="center">

<a href="https://abualnassr.github.io/tiberiumwatch2/">
  <img src="assets/v2/ui/title_keyart.webp" alt="Tiberium Watch 2 — Next-Gen 3D Browser RTS" width="100%" />
</a>

# TIBERIUM WATCH 2

**A complete Version 2 ground-up overhaul — a next-gen 3D WebGL 2 Real-Time Strategy game faithful to *Command & Conquer 3: Tiberium Wars*, built with modular ES Modules and photorealistic PBR terrain.**

<p>
  <a href="https://abualnassr.github.io/tiberiumwatch2/"><img src="https://img.shields.io/badge/▶_PLAY_TIBERIUM_WATCH_2-F2B830?style=for-the-badge&logo=googlechrome&logoColor=0A0D12" alt="Play Tiberium Watch 2" /></a>
  <a href="https://abualnassr.github.io/tiberiumwatch/"><img src="https://img.shields.io/badge/📦_ORIGINAL_TIBERIUM_WATCH_V1-141A24?style=for-the-badge&logoColor=4CC3FF" alt="Original V1" /></a>
</p>

</div>

---

## What's New in Version 2

- **Full-Scale `180×180` Warzones (10× Larger Battlefields)** — Seamless outer horizons, high-ground plateaus & ramps, 3 **destructible & engineer-repairable steel-truss bridges**, urban garrisonable towers/bunkers, and Tiberium Spikes across *Tournament Dustbowl*, *Small Town USA*, and *Redzone Rampage*.
- **Next-Gen Photorealistic PBR Terrain & Battle Scarring** — Multi-layer GLSL height-blended WebP albedo & normal splatting (desert earth, basalt rock, military asphalt, poured concrete, meadow grass), live `1024×1024` dynamic crater/scorch/tread decals, ACES Filmic lighting, camera-tracking `2048×2048` shadows, and volumetric storm-cloud Fog of War / Shroud.
- **Authentic C&C 3 Ruleset (GDI vs. Brotherhood of Nod)**
  - **4-Tier Tech Tree**, **Build Radius** enforcement, **Cranes** for simultaneous structure queues, **Tiberium Silos** & storage caps, and manual **Power-Down** toggles.
  - **4-Pad Airfields / Air Towers** with real aircraft ammo & automatic RTB reloading (*Orcas, Firehawks, Venoms, Vertigo Stealth Bombers*).
  - **Asymmetric Economy:** Armored MG GDI Harvesters vs. stealthed Nod Harvesters, regrowing Tiberium fissures, toxic infantry damage, and **explosive Blue Tiberium chain reactions**.
  - **Deep Tactical Micro:** True multi-model squads, Front / Side (`+15%`) / Rear (`+50%`) directional armor, crushing tiers, 4 stances, **Formation-Drag** facing, **Force-Fire** (`Ctrl+Click`), Rifleman **Foxholes**, **APC firing ports**, Sniper–Juggernaut spotter linking, **Avatar Commandeer**, capturable **Walker Husks**, 6 Tech Upgrades, 6 Commander Support Powers, and Ion Cannon / Nuclear Missile Superweapons.
- **Modernized Metallic C&C 3 HUD & Dual Controls** — Faction-themed GDI & Nod right Command Sidebar, live interactive Radar Minimap (with offline static when radar/power is down), glowing vertical Power Meter, multi-factory queue sub-tabs (`CY | CR1 | BR1 | WF1 | AF1`), top-left EVA / CABAL CRT comms feed, full **English & العربية RTL** toggle, and switchable **Modern Right-Click** / **Classic C&C Left-Click** controls.
- **Dynamic Layered Web Audio Engine** — Auto-crossfading industrial reconnaissance & combat soundtrack, 33+ stereo-panned combat SFX, and EVA / CABAL voice callouts.

---

## Local Development

Zero build step required — pure native ES Modules:

```bash
python3 -m http.server 8000
# Open http://localhost:8000/
```

## Project Layout

```text
tiberiumwatch2/
├── index.html          # V2 entry shell
├── game/
│   ├── main.js         # Fixed 20 Hz simulation + interpolated 60-144 Hz render loop
│   ├── core/           # Constants, math, EventBus, GDI/Nod catalogs, WorldState, i18n
│   ├── sim/            # 180×180 map generator, C&C 3 simulation engine, Skirmish AI
│   ├── render/         # Scene/lighting/camera, PBR terrain & decals, bridges/urban/Tiberium props
│   ├── models/         # Upgraded Meshopt GLB loader, procedural V2 structures, 3D portraits, VFX
│   ├── ui/             # Modernized C&C 3 DOM/SVG HUD, live Radar, dual-scheme RTS controls
│   └── audio/          # Dynamic layered Web Audio soundtrack, SFX & EVA/CABAL voice
├── assets/
│   ├── models/         # Meshopt-compressed WebP PBR .glb models + manifest.json
│   └── v2/             # Seamless PBR terrain albedo/normal WebP maps & UI key art/portraits
├── vendor/             # Three.js r170 ES module & MeshoptDecoder
└── v1-diorama/         # Archived V1 classic build
```
