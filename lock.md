# Visual Lock Registry — Meadow Lake Three.js (`26d1240` + `7a470a9` + `a5c69b1` + `1c2e428` + `1a0cb26` + Pass 8 + Pass 9 + Pass 10 + Pass 11 + Pass 12-13)

> **MANDATORY RULE:** **DO NOT MODIFY** any locked system, parameter, palette, shader block, or file region listed in this document unless the user explicitly asks to unlock it.
>
> **Locked Baseline Commits:**
> - `26d1240` (`feat(daytime-polish2): natural filmic color grade, single rainbow, streak-free sky, clean shoreline seam & mobile parity`)
> - `7a470a9` (`feat(daytime-polish4): eliminate shore seam, add seamless refracted underwater shore bed, curvy grass blades & denser near-XZ grass`)
> - `a5c69b1` (`feat(daytime-polish5): zero grass shadow casting, smooth monotonic 4/3-seg blade arcs, stronger far-XZ land blend & pattern-free slopes` + top-down view widening)
> - `1c2e428` / GitHub `62a3b7d` & `644814c` (`fix(daytime-p6): normalize front grass color, enable desktop grassInstB baked tree shadows & lift cool-sky shadows`)
> - `1a0cb26` (`fix(daytime-p7): organic caustic web & clear shoreline pebbles, seamless grass root collar, weathered mossy granite boulders`)
> - Pass 8 (`feat(daytime-p8): unified 1:1 desktop pipeline across mobile & desktop; mobile only caps DPR 0.90 + antialias: false`)
> - Pass 9 (`feat(daytime-p9): port exact forest-river-threejs water shader & volumetric shore foam lips; remove fake static caustics`)
> - Pass 10 (`perf(daytime-p10): 1:1 zero-look-loss performance turbo + static non-moving sky optimization`)
> - Pass 11 (`perf(daytime-p11): Shade Device Lab hardware-calibrated 1:1 performance turbo (Lambert matte, antialias:false, zero depth SSAO, 3-seg 1620 grass, tighter water RTs)`)
> - Pass 12–13 (`perf(daytime-p12-13): 3.8x desktop & 6.9x phone GPU speedup, 50% VRAM / 70% cold-load headroom, direct-to-screen filmic grade, vertex-lit grass & canopy, zero look sacrifice`)

---

## 1. Color Grade, Exposure & Lighting (LOCKED)

- **Default Daytime Exposure (`src/assets.js`, line 11):**
  - `DEFAULT_DAYTIME_EXPOSURE = 1.32`
  - `renderer.toneMapping = THREE.NoToneMapping` (exact locked ACES + filmic daylight grade applied directly via `MEADOW_FILMIC_GRADE_GLSL` in-shader & baked once into static sky RT)
  - `renderer.outputColorSpace = THREE.SRGBColorSpace` (`src/app.js`)
- **Sun & Scene Lighting (`src/assets.js`, `src/app.js`):**
  - `SUN_DIRECTION = new THREE.Vector3(-0.74, 0.34, 0.58).normalize()`
  - `CLOUD_SHADOW_UNIFORMS.uCloudCover = 0.16`
  - `scene.fog = new THREE.Fog('#b8d6dc', 92, 300)`
  - `HemisphereLight('#78b4e6', '#566b32', 1.78)`
  - `DirectionalLight('#fff4da', 5.65)` (sunLight)
  - `DirectionalLight('#8ac0ea', 0.56)` at `(22, 20, -24)` (skyFill)
- **Filmic Color Grade (`src/assets.js`, `MEADOW_FILMIC_GRADE_GLSL`):**
  - ACES fitted curve (`acesM1`, `acesM2`), fast sRGB curve (`mix(sqrt(c), c, 0.09)`), natural photographic daylight grade:
    - Shadow-to-midtone-to-highlight tint: `vec3(0.93, 0.97, 1.04)` -> `vec3(1.01, 1.00, 0.97)` -> `vec3(1.02, 1.01, 0.98)`
    - Vibrance boost `0.07`, green-channel roll-off (`greenExcess * 0.78`, `col.g -= greenExcess * 0.090`), lifted shadow toe `vec3(0.024, 0.030, 0.032)`, S-curve `0.06`.
- **Shared Meadow Turf & Foliage Palette (`src/assets.js`, `src/foliage.js`):**
  - `evalSharedMeadowLandAlbedo`: `deepPine = vec3(0.030, 0.058, 0.026)`, `midMeadow = vec3(0.104, 0.156, 0.034)`, `sunMeadow = vec3(0.205, 0.252, 0.050)`.
  - Clump tints: `colEmeraldHollow = '#607c4e'`, `colMidSward = '#98ae64'`, `colGoldenFescue = '#c8ca6c'`.

---

## 2. Trees — Canopies, Non-Crossed Billboards & Bark (LOCKED)

- `createMeadowCanopyTexture`: airy lobed oak leaf sprig texture with 20–25% sky gaps and olive-green palette (`#2a3e1e` -> `#4c662a` -> `#7e9442`), bleed-filled transparent pixels (`42, 62, 30`).
- `MEADOW_TREE_SPECS` placement & archetypes (`src/assets.js`).
- Non-crossed camera-following oak billboards (`rotation = 0`, per-vertex crown-field AO + Lambert sun/hemi + backlit SSS + lifted cool-green interior fill in `canopyMat`).
- Weathered warm grey-brown English oak bark (`barkMat`, `#dfd4c6`, `normalScale: 2.25`, root collar AO + mossy tint + warm sunlit lift).

---

## 3. Clouds & Sky Dome (LOCKED)

- Startup-baked `1024×512` `UnsignedByteType` equirectangular sky RT (`skyBakeCount: 1`, 0 ms/frame live cost, pre-graded once at startup).
- Radiant natural daytime cerulean sky gradient (`zenithCol = #1f66b5`, `midSkyCol = #69ace3`, `coolHoriz = #d8ecf8`, `warmHoriz = #f1f7fb`), streak-free open cerulean sky.
- Minimalist daytime volumetric cumulus clouds (`uCloudCover = 0.16`).

---

## 4. Single Primary Rainbow (LOCKED)

- Single sweeping primary rainbow arc (`bowCenter = normalize(vec3(0.06, -0.24, -1.0))`, angular band `22.6°–28.4°`, `rainbowShoulderClear` cloud corridor, `groundFade = smoothstep(0.02, 0.16, dir.y)`).
- **Zero secondary rainbow**.
- `uRainbowStrength = 1.0`, primary intensity `0.48`, inner supernumerary glow `0.028`.

---

## 5. Water & Shoreline Optics (LOCKED)

- Exact `forest-river-threejs` water shader port in linear space (zero gamma round-trips), colorless Beer-Lambert optics, Schlick Fresnel + planar reflection (`512×288` `UnsignedByteType`), screen-space Snell refraction (`384×216` `UnsignedByteType` + depth buffer), real GPGPU caustics (`128` sim, `256` caustics, zero fake static shore caustics), and early-out guarded 2-tap volumetric shore & boulder lip foam.
- Bank-seated weathered Lake District mossy granite & slate boulders (`rockInst`, 4 asymmetric clusters, wet capillary waterlines).

---

## 6. Pass 12–13 Shade Device Lab Optimization Lock (1:1 Phone & PC Parity)

- **Zero visual sacrifice** verified across Desktop & Mobile (`daytime_p13_*`).
- **Lean 6-scan Poly Haven set** (`15.8 MB -> 6.03 MB` cold transfer, `164.4 MB -> 99.8 MB` GPU memory peak — 50–70% headroom).
- **Direct-to-screen rendering** (removed 64-bit `HalfFloatType` `postRT` + 5-tap FXAA/bloom; locked ACES filmic daylight grade baked once into `UnsignedByteType` static sky RT and applied in-shader with fast sRGB curve).
- **Per-vertex lit 3D grass & oak canopy**: `grassInstA` (1,620 clumps, 3-seg monotonic arc) & `grassInstB` (5,600 clumps, `20m × 20m` frustum-culled chunks) run a 1-line opaque fragment shader with exact terrain slope gradients (`hx, hz`) packed into `uTerrainMap.ba` (zero extra vertex fetches on `grassInstA`).
- **Linear water shader + shore foam early-out**: Removed 4× redundant gamma round-trips and guarded 8× volumetric foam noise calls outside the shore/boulder/eddy band.
- **Unified 1:1 pixel-area cap**: `MAX_CANVAS_PIXELS = 460000` identically across Desktop & Mobile (zero mobile-only branches).
- **Verified `shade-device-lab` speedup**: Desktop GPU `185.8 ms -> 48.7 ms` (3.8× faster, 17/23 pass, all CPU/memory/load/GPU count checks pass); Phone GPU `911.0 ms -> 133.0 ms` (6.9× faster).
