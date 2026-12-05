# Visual Lock Registry — Meadow Lake Three.js (`26d1240` + `7a470a9` + `a5c69b1` + `1c2e428` + `1a0cb26` + Pass 8 + Pass 9 + Pass 10 + Pass 11)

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

---

## 1. Color Grade, Exposure & Lighting (LOCKED)

- **Default Daytime Exposure (`src/assets.js`, line 11):**
  - `DEFAULT_DAYTIME_EXPOSURE = 1.32`
  - `renderer.toneMapping = THREE.ACESFilmicToneMapping` (`src/app.js`, line 158)
  - `renderer.toneMappingExposure = 1.0` (`src/app.js`, unified across desktop & mobile)
  - `renderer.outputColorSpace = THREE.SRGBColorSpace` (`src/app.js`, line 161)
- **Sun & Scene Lighting (`src/assets.js` line 7, `src/app.js` lines 221, 245–267):**
  - `SUN_DIRECTION = new THREE.Vector3(-0.74, 0.34, 0.58).normalize()`
  - `CLOUD_SHADOW_UNIFORMS.uCloudCover = 0.16`
  - `scene.fog = new THREE.Fog('#b8d6dc', 92, 300)`
  - `HemisphereLight('#78b4e6', '#566b32', 1.78)`
  - `DirectionalLight('#fff4da', 5.65)` (sunLight)
  - `DirectionalLight('#8ac0ea', 0.56)` at `(22, 20, -24)` (skyFill)
- **Desktop Filmic Color Grade (`src/app.js`, `postMat` lines 297–434):**
  - ACES fitted curve (`acesM1`, `acesM2`), gamma `1.0 / 2.2`, vignette `0.12`, bloom weight `0.10`, 5-tap luma FXAA, 4-tap SSAO.
  - Natural photographic daylight grade:
    - Shadow-to-midtone-to-highlight tint: `vec3(0.93, 0.97, 1.04)` -> `vec3(1.01, 1.00, 0.97)` -> `vec3(1.02, 1.01, 0.98)`
    - Vibrance boost `0.07`, green-channel roll-off (`greenExcess * 0.78`, `col.g -= greenExcess * 0.090`), lifted shadow toe `vec3(0.024, 0.030, 0.032)`, S-curve `0.06`.
- **Shared Meadow Turf & Foliage Palette (`src/assets.js` lines 157–189, `src/foliage.js` lines 660, 886–888):**
  - `evalSharedMeadowLandAlbedo`: `deepPine = vec3(0.030, 0.058, 0.026)`, `midMeadow = vec3(0.104, 0.156, 0.034)`, `sunMeadow = vec3(0.205, 0.252, 0.050)`.
  - Clump tints: `colEmeraldHollow = '#607c4e'`, `colMidSward = '#98ae64'`, `colGoldenFescue = '#c8ca6c'`.

---

## 2. Trees — Canopies, Non-Crossed Billboards & Bark (LOCKED)

- **Entire file `src/trees.js` is LOCKED at `26d1240`:**
  - `createMeadowCanopyTexture` (lines 17–158): 1024×1024 desktop / 512×512 mobile airy lobed oak leaf sprig texture with 20–25% sky gaps and olive-green palette (`#2a3e1e` -> `#4c662a` -> `#7e9442`), bleed-filled transparent pixels (`42, 62, 30`).
  - `MEADOW_TREE_SPECS` placement & archetypes (`src/assets.js` lines 340–358).
  - Non-crossed camera-following oak billboards (`rotation = 0`, view-space normal `vec3(0.0, 0.0, 1.0)` in `canopyMat`, lines 667–907).
  - Weathered warm grey-brown English oak bark (`barkMat`, lines 581–665, `#dfd4c6`, `normalScale: 2.25`, root collar AO + mossy tint + warm sunlit lift).

---

## 3. Clouds & Sky Dome (LOCKED)

- **Locked region: `src/world.js` `createMeadowSkyDome` (lines 30–512):**
  - Startup-baked `1024×512` `HalfFloatType` equirectangular sky RT (`skyBakeCount: 1` on mobile, 0 ms/frame live cost).
  - Radiant natural daytime cerulean sky gradient (lines 222–240):
    - `zenithCol = #1f66b5`, `midSkyCol = #69ace3`, `coolHoriz = #d8ecf8`, `warmHoriz = #f1f7fb`.
    - Cirrus streak layer removed (clean, streak-free open cerulean sky).
  - Minimalist daytime volumetric cumulus clouds (`sampleWeather`, `sampleCloudCheap`, `sampleCloudDensity`, 28/32-step raymarch with centered IGN jitter, lines 132–189 and 243–341).
  - Default `uCloudCover = 0.16`.

---

## 4. Single Primary Rainbow (LOCKED)

- **Locked region: `src/world.js` `createMeadowSkyDome` (lines 204–211, 278–281, 343–371):**
  - Single sweeping primary rainbow arc (`bowCenter = normalize(vec3(0.06, -0.24, -1.0))`, angular band `22.6°–28.4°`, `rainbowShoulderClear` cloud corridor, `groundFade = smoothstep(0.02, 0.16, dir.y)`).
  - **Zero secondary rainbow** (strictly removed and must not be re-added).
  - `uRainbowStrength = 1.0`, primary intensity `0.48`, inner supernumerary glow `0.028`.

---

## 5. Seamless Refracted Underwater Shoreline Optics (`7a470a9`, LOCKED)

- **`C^1` Pond Terrain Warp & Matte-Damp Earth Shoreline (`src/assets.js`, `src/world.js` lines 768–792, 1004–1012):**
  - `C^1` smooth pond basin warp (`getPondSignedDistance`) with matte-damp earth shoreline (`roughnessFactor = mix(0.92, mix(0.76, 0.88, wetRoughNoise), wetEdge * 0.72)`) to prevent grazing sky-IBL mirror glow behind shoreline rocks.
- **Basin Containment & Depth-Buffer Feathering (`src/world.js` lines 1335–1356, 1570–1572):**
  - Strict pond basin containment (`vPondSd > -0.14 || pertSd > -0.12 || rawDepth <= 0.010` discard) with desktop `uRefractDepth` linear thickness feathering (`geomDepthFade = smoothstep(0.0, 0.14, trueThickness)` and `shoreEdgeFade`).
- **`uBakedGround` Snell-Refracted Underwater Shore Bed (`src/world.js` lines 1375–1485):**
  - Snell refraction (`refract(-V, N, 1.0 / 1.333)`) sampling startup-baked `uBakedGround` at refracted world XZ for seamless bank-to-bed continuity (`depth < 1.45 m`).
  - Physical Beer-Lambert absorption (clear shallow shore bed `0.02–0.55 m` -> deep Lakeland tarn `> 0.65 m`) with refracted shallow underwater caustics and smooth Schlick Fresnel ramp.
- **Bank-Seated Shoreline Boulders (`src/foliage.js` lines 1388–1410):**
  - Every shoreline boulder firmly seated into the rising grassy bank (`pondSd in [0.12..0.48]`) with `rockInst.castShadow = false` so zero water slivers leak behind any stone.

---

## 6. Curvy 3D Grass, Zero Cast Shadows & XZ Land Blending (`a5c69b1` + Top-Down Widening, LOCKED)

- **Zero Cast Shadows on All Grass (`src/foliage.js` lines 973, 1028, 1189, 1428–1431):**
  - `castShadow = false` enforced on `grassInstA`, `grassInstB`, `rockInst`, and every mesh inside `foliage.group` (grass blades never cast shadows).
- **4-Seg / 3-Seg Monotonic Arc Geometry (`src/foliage.js` `buildLongCurvy3DGrassGeo` lines 665–831, 1011–1017):**
  - Smooth monotonic arc curvature (`theta(t) = baseLean + bendTotal * t^2`) with `segs = 4` (7 tris/blade) on desktop and `segs = 3` (5 tris/blade) on mobile for `grassInstA`, plus lean 1-seg (`segs = 1`) dual-strand `grassInstB` wall-to-wall field.
- **`farLandBlend` Cohesion & `detailKeep` Attenuation (`src/foliage.js` lines 195–198, 565–592, 633–639):**
  - `farLandBlend` progressive XZ camera-distance grass-to-land blend (`bladeKeep = rootBlend * mix(1.0, 0.08..0.12, farLandBlend)`, reaching `88–92%` `uBakedGround` terrain cohesion on far slopes) paired with `detailKeep` attenuation on per-blade color/split-groove/SSS/specular variance.
- **Pattern-Free Hash22 / Radial Jitter & Domain-Warped Wind (`src/foliage.js` lines 293–297, 426–434, 977–980, 1092–1150):**
  - R2 plastic-constant low-discrepancy placement with radial jitter (`Pass 1b–3`) and `mfHash` aperiodic clipmap cell offsets, plus domain-warped wind gusts (`wWarp`) on desktop.
- **Top-Down View Widening (`src/foliage.js` lines 315–339):**
  - Subtle `topDownAmt = smoothstep(0.35, 0.85, abs(toCamW.y))` combined via `viewWiden = max(edgeOn, topDownAmt * 0.68)` in the `bladeViewFatten` vertex shader block alongside Ghost of Tsushima edge-on widening (`~0 ms` GPU cost, zero change to horizontal hero framing).
- **Frustum-Culled `grassInstB` Spatial Chunks (`src/foliage.js` lines 1182–1286):**
  - Static distant `grassInstB` hillside bucketed into `CHUNK_SIZE_B = 20.0` m world XZ spatial chunks (merging tiny edge cells into `4–6` clean `THREE.InstancedMesh` chunks sharing `grassGeoB` and `grassMatB` for zero extra shader programs).
  - Each chunk has `frustumCulled = true`, `castShadow = false`, `receiveShadow = false`, `matrixAutoUpdate = false`, and a tight world-space `boundingBox` & `boundingSphere` so Three.js CPU frustum-culls off-screen hillside chunks before vertex shader execution.

---

## 7. Front Grass Color Normalization & Unified Cool-Sky Tree Shadows (`1c2e428`, LOCKED)

- **`vOakCanopySun` on Desktop `grassInstB` & Per-Vertex `uBakedGround` Sampling (`src/foliage.js` lines 229, 343, 489–492, 545):**
  - `vOakCanopySun` enabled for `(isLambertMobile || wallToWall3D)` so desktop `grassInstB` (`wallToWall3D: true`) receives baked oak canopy shadows (`vOakCanopySun = bgTap.a`) alongside mobile `grassInstA`.
  - `uBakedGround` shadow & albedo sampled per-vertex at `vFolWorldPos.xz` (`vec2((vFolWorldPos.x + 64.0) / 128.0, (36.0 - vFolWorldPos.z) / 128.0)`) instead of `instOrigin.xz`.
- **Near-Camera Front Grass Color Normalization (`src/foliage.js` lines 194, 521, 570, 572, 580–588):**
  - Neutral `fgMask` foreground tint: `vec3(0.98, 1.00, 0.96)` (replacing `vec3(0.82, 0.90, 0.98)`).
  - Lifted `selfAO` (`0.68` -> `1.26` on `vfold3d`) & warm `rootCoolTint` (`vec3(0.84, 0.90, 0.84)` -> `vec3(1.0)`).
  - Near-camera mid-blade `1.22×` lift (`mix(1.0, 1.22, detailKeep * smoothstep(0.05, 0.45, vFolH))`) + `35%` `vExactLandCol` normalization (`mix(landGradCol, diffuseColor.rgb, mix(0.12, 0.65, detailKeep))` with `landGradCol` spanning `0.90–1.28×` near camera).
  - Softened `splitGroove` (`0.84`, up from `0.48`) and reduced `bladeN` tilt (`0.26`, down from `0.44`).
- **Unified `0.16` `skyFill` Direct-Diffuse Floor & Cool Sky-Bounce Shadow Lift (`src/foliage.js` lines 115, 613–616, 647–648; `src/world.js` lines 586, 849, 865):**
  - Unified `0.16` `skyFill` direct-diffuse floor under cast tree shadows (`reflectedLight.directDiffuse *= mix(0.16, 1.0, vOakCanopySun)` on foliage and `mix(0.16, 1.0, bakedSunMaskT)` on mobile terrain) with `sunLitMask` gated by `vOakCanopySun` for `(isLambertMobile || wallToWall3D)`.
  - Unified cool sky-bounce shadow lift (`vec3(0.94, 1.03, 1.12)`) across foliage (`petalShading` & `vfold3d`) and meadow terrain (`isMeadowT`) in `inCastShadowF` / `inCastShadowT`, with shader cache keys `meadow-foliage-realbotany-v54-p6-*` and `meadow-terrain-pastoral-v51-p6-*`.

---

## 8. Pass 7 Visual Locks — Organic Caustics, Seamless Grass Roots & Weathered Granite Boulders (`1a0cb26`, LOCKED)

- **Organic Caustic Web & Clear Shoreline Pebbles (`src/world.js`):**
  - Multi-scale domain-warped ridged caustic web (`sharpCaus`) combined with GPGPU caustics (`uCausticsMap`) strictly depth-gated to the shallow littoral shelf (`0.05 < depth < 1.05`).
  - Crisp Poly Haven `pondBedDiff` / `pondBedNor` pebble micro-texture right at `0–0.25 m` waterline (`shorePebSharp`) with `uBakedGround` bank-to-bed continuity (`shoreContinuity`) and close-up terrain micro-turf/pebble grain (`nearCamT < 12.0`).
- **Seamless Grass Root Emergence Collar (`src/foliage.js`):**
  - Lower blade root collar (`vFolH <= 0.14–0.16`) matches underlying terrain albedo (`vExactLandCol`) and slope normal (`vTerrainSlopeNorm`) with lifted `selfAO` (`1.00 -> 1.24`), warm `rootSunLift`, and `castShadow = false` on all grass meshes.
- **Weathered Lake District Mossy Granite & Slate Boulders (`src/foliage.js`):**
  - Remodeled angular `IcosahedronGeometry(0.38, 2)` (`320` tris/boulder) with 6 geological cleavage planes, ridged strata, and flat buried bottom seat.
  - `MeshStandardMaterial` (`meadow-shore-granite-v9-p7`) with triplanar slate fracture height (`triplanarSlateHeight`), screen-space derivative normal perturbation, crevice AO, `0.42×` wet capillary waterline band, and upward-facing olive moss (`rN.y > 0.55`), placed in 4 asymmetric bank-seated outcrops.

---

## 9. Pass 8 Lock — Unified 1:1 Desktop Pipeline (LOCKED)

- **Single Unified Rendering Pipeline (`src/app.js`, `src/assets.js`, `src/foliage.js`, `src/trees.js`, `src/world.js`):**
  - **Only Mobile Difference (`src/app.js`):** `isMobileDev` is used **exclusively** for:
    1. `renderer` creation: `antialias: !isMobileDev` (mobile uses `antialias: false`).
    2. Pixel ratio cap: `Math.min(window.devicePixelRatio || 1, 0.90)` on mobile (`370×823` canvas on `412×915` viewport), `1.2` on desktop.
  - **Zero Extra Mobile Code:** All other mobile shader, geometry, texture, shadow, water, sky, and post-FX branches are removed. Both Desktop and Mobile run 1:1 identical `postRT` + `postMat` filmic post-processing (SSAO, 4-tap bloom, 5-tap FXAA, ACES filmic grade), `2048×2048` `PCFShadowMap`, full 1K Poly Haven PBR scans with identical anisotropy, `1024×512` startup sky bake (`skyBakeCount: 1`), `640×360` on-demand planar reflection RT (`reflectionRenderCount: 1`), `512×288` refraction RT + depth buffer, `256` GPGPU water + `512` caustics, `MeshStandardMaterial` terrain (`84×84`), bark, canopy (`1024×1024`), granite boulders (`320` tris), and curvy 4-seg foreground grass (`PATCH_SIZE_A = 11.8`, `TARGET_RING_A = 2280`) + `20m × 20m` frustum-culled `grassInstB` chunks (`TARGET_WALL_B = 8850`).

---

## 10. Pass 9 Lock — Exact `forest-river-threejs` Water & Shore Foam Lips (LOCKED)

- **Exact `forest-river-threejs` Water Shader Port (`src/world.js`, `createMeadowPond`):**
  - **Zero Fake Static Caustics:** Removed all procedural/static shore caustic webs (`cWarp`, `filA`, `filB`, `filBroad`, `sharpCaus`) and procedural bed overrides (`evalPhysicalLakeBed`). Underwater light uses **exclusively** real 256×256 GPGPU 2D wave solver + 512×512 Jacobian `uCausticsMap` projected onto the true 3D screen-space refracted bed (`uRefractMap` + `uRefractDepth`).
  - **Pure Woodland Freshwater Beer-Lambert Optics & Schlick Fresnel:** Exact `forest-river-threejs` colorless attenuation (`sigmaA = vec3(0.46, 0.36, 0.48)`), smooth current swell + GPGPU surface normals (`smoothSwell + simN * 1.85`), Schlick Fresnel (`0.06 + 0.94 * pow(1.0 - NoV, 3.6) * uReflectStrength`, `uReflectStrength = 0.92`), planar reflection (`uReflectionMap`), and white-gold sun glint (`pow(NoH, 200.0) * 0.92`).
  - **Exact Volumetric Self-Shadowed Shore & Boulder Lip Foam:** Exact 2-tap directional sun-step volumetric foam (`fMacro`, `fMicro`, `foamSunLit`), meniscus `shoreLip` (`depth 0.02..0.22 m`), submerged boulder `rockCollar` (`validThickness 0.02..0.20 m`), and `eddyBand` lace (`foamShadowCol = vec3(0.42, 0.40, 0.33)`, `foamCrestCol = vec3(0.96, 0.92, 0.82)`).
  - **Pond Basin Containment & Unified 1:1 Pipeline:** Preserves `vPondSd > -0.10 || depth <= 0.001` discard and `basinEdgeMask = smoothstep(-0.10, -0.26, vPondSd)` so zero water leaks behind shoreline rocks, while maintaining `0` mobile-only branches (`calls: 13`, `triangles: 240,516`, `programs: 19`, `skyBakeCount: 1`, `bakedGroundCount: 2`, `reflectionRenderCount: 1` across Desktop & Mobile).
---

## 11. Pass 10 Lock — 1:1 Zero-Look-Loss Performance Turbo & Static Non-Moving Sky (LOCKED)

- **Device & Pipeline Parity (`src/app.js`):**
  - **DPR Cap:** `0.90` on mobile (`370×823` on `412×915`), `1.0`–`1.2` on desktop (`1280×720` at DPR `1.0`).
  - **Antialiasing:** `antialias: false` on mobile, `antialias: true` on desktop (`antialias: !isMobileDev`).
  - **Zero Mobile-Only Visual/Shader Branches:** Desktop and Mobile run the exact same 1:1 shaders, geometry, textures, grass, lake, rocks, and post-FX (`calls: 13`, `triangles: 240,516`, `programs: 19`, `skyBakeCount: 1`, `bakedGroundCount: 2`, `reflectionRenderCount: 1`).
- **Locked Scene Elements:** Curvy 4-seg foreground `grassInstA` + `20m × 20m` frustum-culled `grassInstB` chunks, exact `forest-river-threejs` water shader & volumetric shore foam lips, weathered mossy granite boulders (`rockInst`), and **static non-moving sky** (`sky.update = () => {}`; `CLOUD_SHADOW_UNIFORMS.uTime` frozen at `0.0`, re-baking only on slider changes).
- **5 Locked Zero-Look-Loss 1:1 Optimizations:**
  1. **ROI #1 — Ultra-Lean `refractTarget` + Alternate-Frame Orbit Throttling (`src/world.js`, `src/app.js`):** `refractOnlyHide` (`[trees.group, sky]`) hidden during `refractTarget` (with `rend.shadowMap.needsUpdate` preserved so the `2048×2048` shadow map never bakes with trees hidden); active orbit alternates `refractTarget` (even frames) and `reflectTarget` (odd frames) with a `settlePending` flag snapping any skipped pass fresh on the first idle frame (`-50%` reflection renders during orbit).
  2. **ROI #2 — Zero Live PCF Shadow Sampling on `terrain` & `grassInstA` (`src/world.js`, `src/foliage.js`):** `terrain.receiveShadow = false` and `grassInstA.receiveShadow = false` during live rendering (while `terrain.bakeMesh.receiveShadow = true` captures exact `2048×2048` `PCFShadowMap` oak shadows into `uBakedGround.a`). Live terrain and `grassInstA` attenuate `directDiffuse` (`mix(0.16, 1.0, bakedSun)`), `directSpecular`, and `sunLitMask` via `uBakedGround.a` (`meadow-terrain-pastoral-v53-p10`, `meadow-foliage-realbotany-v56-p10-*`).
  3. **ROI #3 — `postMat` Sky SSAO Early-Out + Shared FXAA/Bloom Taps (`src/app.js`):** Single `centerDepth = getLinearDepth(vUv)` read skips all 4 SSAO `tDepth` fetches when `centerDepth > 42.0` (`ao = 1.0`), and 4-tap bloom reuses the 4 diagonal FXAA corner samples (`rgbNW`, `rgbNE`, `rgbSW`, `rgbSE`), cutting `postMat` from 13 full-screen fetches down to 9 (and 5 on sky pixels).
  4. **ROI #4 — Early Behind-Camera Vertex Cull + Strict Front-to-Back Early-Z Order (`src/foliage.js`, `src/world.js`, `src/trees.js`):** `grassInstA` runs `behindCamCulled` (`dot < -0.25`) and bounds checks BEFORE `uTerrainMap`/`uBakedGround` texture fetches and clips culled vertices (`gl_Position = vec4(2.0, 2.0, 2.0, 1.0)`). Strict front-to-back `renderOrder`: `terrain` (`1`), `rocks` (`2`), `trees` (`3`), `grassInstA` (`4`), `grassInstB` chunks (`5`), `water` (`8`, spray `9`), and `sky` LAST (`10`, `LessEqualDepth`, `.xyww`).
  5. **ROI #5 — Static Non-Moving Sky & Pre-Baked Static Cloud Shadows (`src/world.js`, `src/foliage.js`, `src/app.js`):** `CLOUD_SHADOW_UNIFORMS.uTime` frozen (`sky.update = () => {}`); static `getVolumetricCloudShadow(wp)` baked directly into `uBakedGround.rgb` in `bakeMat` (`meadow-terrain-ground-bake-v2-p10`), skipping live cloud-shadow FBM evaluation on `terrain` and `grass` when `uUseBakedGround > 0.5`.

---

## 12. Pass 11 Lock — Shade Device Lab Hardware-Calibrated 1:1 Performance Turbo (LOCKED)

- **Target Hardware Profiles (`shifatmasud/shade-device-lab/profiles`):**
  - **Desktop (`profiles/desktop.json`):** Intel UHD Graphics 600 (12 EUs, 2-core CPU, 3 GB RAM, `1304×636 @ dpr 1.0`, `msaaIsSlow: true`, `msPerMTri: 15.75`, `msPerRefMP: 3.35`, budget `<= 33.3 ms`).
  - **Phone (`profiles/phone.json`):** Samsung Galaxy M02s / Adreno 506 (Snapdragon 450, `412×915 @ dpr 0.90` = `370×823`, `programDiskCacheDisabled: true`, `msPerRefMP: 10.85`, `msPerMTri: 7.44`, budget `<= 40 ms`).
- **Strict 1:1 Pipeline Parity:** Zero mobile-only shader/visual branches; ONLY Mobile's `0.90` DPR cap differs (`calls: 13`, `triangles: 169,776` (`-29.4%`), `programs: 19`, `antialias: false` on both Desktop & Mobile, `skyBakeCount: 1`, `bakedGroundCount: 2`, `reflectionRenderCount: 1`).
- **5 Hardware-Calibrated 1:1 Optimizations:**
  1. **Matte Organic Surfaces Converted to `MeshLambertMaterial` (`src/foliage.js`, `src/world.js`, `src/trees.js`):** Converted `grassInstA`, `grassInstB`, live `terrain`, `barkMat`, and `rockMat` from `MeshStandardMaterial` (GGX PBR + PMREM IBL) to `MeshLambertMaterial` (`meadow-foliage-realbotany-v57-p11-*`, `meadow-terrain-pastoral-v54-p11`, `meadow-bark-oak-v21-p11`, `meadow-shore-granite-v10-p11`), preserving 100% of custom `uBakedGround` albedo/shadows, grass SSS + cuticle sheen (routed to `directDiffuse`), bark/rock normal relief & wet waterline sheen, and calibrated Lambert diffuse brightness (`1.15/1.12` grass, `1.12/1.08` terrain, `1.08/1.06` bark & rock) for 1:1 visual parity with Pass 10 (MAE `2.44%–2.70%`, shore water `1.34%` / PSNR `28.97 dB`).
  2. **Hardware MSAA Disabled on Both Desktop & Mobile (`src/app.js`):** Set `antialias: false` on `WebGLRenderer` for both Desktop and Mobile (`postMat` already runs 5-tap FXAA into the backbuffer), eliminating Intel UHD 600's slow MSAA resolve (`msaaIsSlow: true`).
  3. **Removed `postRT.depthTexture` + 5-Tap Depth SSAO (`src/app.js`):** Eliminated `postRT.depthTexture` (saving 32 bits/pixel GMEM depth resolve to DDR RAM on Adreno 506 every frame) and removed all 5 `tDepth` SSAO fetches from `postMat`, cutting `postMat` down to 5 core texture fetches (FXAA + shared 4-tap bloom + locked ACES filmic grade).
  4. **`grassInstA` Triangle & Overdraw Reduction (`src/foliage.js`):** Switched `grassInstA` to 3 smooth monotonic arc segments (`5` tris/blade vs `7` tris) and `TARGET_RING_A = 1620` clumps (from `2280`) with `widthMul: 1.12` (from `1.04`), dropping `grassInstA` from `143,640` → `72,900` tris (`-49.2%`) and total scene triangles from `240,516` → `169,776` (`-29.4%`).
  5. **Tighter Offscreen Water RT Resolutions (`src/world.js`):** Scaled `refractTarget` (+ `depthTexture`) from `512×288` → `384×216` (`-43.8%` px), `reflectTarget` from `640×360` → `512×288` (`-36.0%` px), `GPGPUWater` from `256` → `128`, and `CausticsGenerator` from `512` → `256`.
