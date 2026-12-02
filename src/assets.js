import * as THREE from 'three';
import { sampleRealDem } from './demData.js';

// =========================================================================
// 1. GOLDEN-AFTERNOON SUN & REAL POLY HAVEN CC0 PBR SCANS (NO HDR SKY IMAGE)
// =========================================================================
const SUN_DIRECTION = new THREE.Vector3(-0.74, 0.34, 0.58).normalize();
const WATER_LEVEL = 0.0;

// Shared live uniforms for real-time drifting volumetric cloud shadows across land & flora
export const DEFAULT_DAYTIME_EXPOSURE = 1.32;

export const CLOUD_SHADOW_UNIFORMS = {
  uTime: { value: 0.0 },
  uSunDir: { value: SUN_DIRECTION.clone() },
  uCloudCover: { value: 0.16 },
};

export const CLOUD_SHADOW_GLSL = /* glsl */ `
  uniform float uCloudTime;
  uniform vec3 uCloudSunDir;
  uniform float uCloudCover;

  float csHash(vec2 p) {
    vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    a += dot(a, a.yzx + 33.33);
    return fract((a.x + a.y) * a.z);
  }
  float csNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(csHash(i), csHash(i + vec2(1.0, 0.0)), u.x),
      mix(csHash(i + vec2(0.0, 1.0)), csHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  float getVolumetricCloudShadow(vec3 worldPos) {
    float sunY = max(uCloudSunDir.y, 0.16);
    vec2 cloudProj = worldPos.xz + (uCloudSunDir.xz / sunY) * 28.0 + vec2(uCloudTime * 0.52, uCloudTime * 0.22);
    float w1 = csNoise(cloudProj * 0.022);
    float w2 = csNoise(cloudProj * 0.052 + vec2(4.2, -2.9));
    float cov = w1 * 0.68 + w2 * 0.32;
    float thresh = mix(0.80, 0.42, clamp(uCloudCover, 0.0, 1.0));
    float shadowMask = smoothstep(thresh, thresh + 0.24, cov) * smoothstep(0.06, 0.28, uCloudCover);
    return 1.0 - shadowMask * 0.18;
  }
`;

export const CLOUD_SHADOW_GLSL_MOBILE = /* glsl */ `
  uniform float uCloudTime;
  uniform vec3 uCloudSunDir;
  uniform float uCloudCover;

  float csHash(vec2 p) {
    vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    a += dot(a, a.yzx + 33.33);
    return fract((a.x + a.y) * a.z);
  }
  float csNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(csHash(i), csHash(i + vec2(1.0, 0.0)), u.x),
      mix(csHash(i + vec2(0.0, 1.0)), csHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  float getVolumetricCloudShadow(vec3 worldPos) {
    float sunY = max(uCloudSunDir.y, 0.16);
    vec2 cloudProj = worldPos.xz + (uCloudSunDir.xz / sunY) * 28.0 + vec2(uCloudTime * 0.52, uCloudTime * 0.22);
    float cov = csNoise(cloudProj * 0.022);
    float thresh = mix(0.80, 0.42, clamp(uCloudCover, 0.0, 1.0));
    float shadowMask = smoothstep(thresh, thresh + 0.24, cov) * smoothstep(0.06, 0.28, uCloudCover);
    return 1.0 - shadowMask * 0.18;
  }
`;


// Shared live uniforms for mobile reflection skip & 1:1 unified mobile exposure across built-in + custom shaders
export const MOBILE_GRADE_UNIFORMS = {
  uInReflPass: { value: 0.0 },
  uMobileExposure: { value: DEFAULT_DAYTIME_EXPOSURE },
};

// Shared live uniforms for startup-baked 1024x1024 ground albedo + PCFSoft tree shadows + contact AO RT
export const BAKED_GROUND_BOUNDS = {
  minX: -64.0,
  maxX: 64.0,
  minZ: -92.0,
  maxZ: 36.0,
  size: 128.0,
  centerX: 0.0,
  centerZ: -28.0,
};

export const BAKED_GROUND_UNIFORMS = {
  uBakedGround: { value: null },
  uUseBakedGround: { value: 0.0 },
};

// Track when terrain Poly Haven diffuse scans finish loading so bakedGroundRT re-bakes once cleanly
const _terrainTexListeners = [];
let _terrainTexLoadedCount = 0;
export function onTerrainTexturesReady(cb) {
  if (_terrainTexLoadedCount >= 3) { cb(); return; }
  _terrainTexListeners.push(cb);
}
function _notifyTerrainTexLoaded() {
  _terrainTexLoadedCount++;
  if (_terrainTexLoadedCount === 3) {
    for (const cb of _terrainTexListeners) cb();
    _terrainTexListeners.length = 0;
  }
}

// Unified vibrant natural daytime Kodak/cinema filmic grade (matched 1:1 with desktop postMat, 0 extra passes)
// Clean luminous highlights with soft roll-off, rich natural greens (zero acid-lime clipping), cool sky-filled shadows
export const MOBILE_FILMIC_GRADE_GLSL = /* glsl */ `
  vec3 applyMobileFilmicGrade(vec3 col) {
    col = clamp(col, 0.0, 1.0);
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    // Natural photographic filmic daylight grade calibrated to water2_desktop_hero.jpg:
    // Lifted cool-neutral shadows -> warm sunlit natural midtones -> clean luminous highlights
    vec3 grade = mix(vec3(0.93, 0.97, 1.04), vec3(1.01, 1.00, 0.97), smoothstep(0.06, 0.46, luma));
    grade = mix(grade, vec3(1.02, 1.01, 0.98), smoothstep(0.46, 0.88, luma));
    col *= grade;
    float gLuma = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(gLuma), col, 1.04);
    // Photographic green-channel roll-off: eliminates neon/kelly-emerald spikes into natural warm olive-meadow greens
    float greenExcess = max(0.0, col.g - max(col.r, col.b));
    float greenRoll = clamp(greenExcess * 0.78, 0.0, 0.28);
    col = mix(col, vec3(gLuma) * vec3(1.03, 0.99, 0.95), greenRoll);
    col.g -= greenExcess * 0.090;
    // Soft lifted shadow toe (never crushed black) + gentle photographic S-curve
    col = mix(col + vec3(0.024, 0.030, 0.032), col, smoothstep(0.0, 0.34, gLuma));
    col = mix(col, col * col * (3.0 - 2.0 * col), 0.06);
    return clamp(col, 0.0, 1.0);
  }
`;

export const SHARED_TURF_ALBEDO_GLSL = /* glsl */ `
  float stHash(vec2 p) {
    vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    a += dot(a, a.yzx + 33.33);
    return fract((a.x + a.y) * a.z);
  }
  float stNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(stHash(i), stHash(i + vec2(1.0, 0.0)), u.x),
      mix(stHash(i + vec2(0.0, 1.0)), stHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  vec3 evalSharedMeadowLandAlbedo(vec3 wp, float camDist, float waterY, float cloudSh) {
    // Shared 8m-25m FBM meadow variation (exact same formula on terrain AND grass root h=0!)
    vec2 mWarp = vec2(
      stNoise(wp.xz * 0.042 + vec2(2.1, 7.4)) - 0.5,
      stNoise(wp.xz * 0.042 + vec2(6.3, 1.9)) - 0.5
    );
    float m25 = stNoise(wp.xz * 0.042 + mWarp * 1.35);
    float m8  = stNoise(wp.xz * 0.125 - mWarp * 0.75 + vec2(-2.4, 3.8));
    float mField = m25 * 0.62 + m8 * 0.38;

    // Natural photographic summertime olive-meadow turf spectrum matched to water2_desktop_hero.jpg (1:1 with grass root h=0!)
    // Lifted cool-pine shadows (#1d3424-#28402d) -> natural meadow olive (#49682a-#577733) -> sunlit warm yellow-olive (#7b9442-#92aa4e)
    vec3 deepPine  = vec3(0.030, 0.058, 0.026);
    vec3 midMeadow = vec3(0.104, 0.156, 0.034);
    vec3 sunMeadow = vec3(0.205, 0.252, 0.050);

    float cloverHollow = 1.0 - smoothstep(0.18, 0.48, mField);
    float sunlitSward  = smoothstep(0.52, 0.84, mField);
    vec3 baseCol = mix(midMeadow, deepPine, cloverHollow * 0.54);
    baseCol = mix(baseCol, sunMeadow, sunlitSward * 0.58);

    // Distant hills soften gently into ref_daytime_target.jpg cool misty blue-green (#79a5a8 -> #b3cbb8)
    float farHillT = smoothstep(12.0, 38.0, -wp.z);
    baseCol = mix(baseCol, baseCol * vec3(0.86, 1.02, 1.14), farHillT * 0.36);

    // Shared wet-bank darkening right near the tarn waterline (0.00..0.28m)
    float wetBank = (1.0 - smoothstep(waterY, waterY + 0.28, wp.y)) * smoothstep(waterY - 0.10, waterY + 0.02, wp.y);
    baseCol *= mix(1.0, 0.54, wetBank * 0.84);

    // Shared volumetric cloud shadow modulation (cool blue-teal-pine daytime shadow weight)
    baseCol *= mix(vec3(0.68, 0.84, 0.96), vec3(1.0), cloudSh);
    return baseCol;
  }
`;

export const OAK_CONTACT_AO_GLSL = /* glsl */ `
  float getOakTrunkContactAO(vec3 wp) {
    if (wp.z < -30.0 || wp.z > 18.0) return 1.0;
    float ao = 1.0;
    const vec3 oaks[10] = vec3[10](
      vec3(-18.8,  5.2, 0.40),
      vec3(-20.5, 13.5, 0.45),
      vec3(-16.4, -6.8, 0.34),
      vec3(-12.6,-14.2, 0.26),
      vec3( -2.6,-19.4, 0.32),
      vec3( 12.8,-13.2, 0.34),
      vec3( 17.4, -9.0, 0.27),
      vec3( 15.6,  5.8, 0.35),
      vec3( 22.5,-22.5, 0.25),
      vec3( 26.5,-20.4, 0.26)
    );
    for (int i = 0; i < 10; i++) {
      vec2 dv = wp.xz - oaks[i].xy;
      float d2 = dot(dv, dv);
      float r = oaks[i].z;
      ao *= mix(0.46, 1.0, smoothstep(r * r * 0.49, r * r * 19.36, d2));
    }
    return ao;
  }
`;

function clamp(v, min, max) { return v < min ? min : v > max ? max : v; }
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

// Verified HTTP 200 CORS-enabled Poly Haven CC0 1K PBR ground/bark/leaf scans
export const REAL_SCAN_URIS = {
  meadowGrassDiff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sparse_grass/sparse_grass_diff_1k.jpg',
  meadowGrassNor:  'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sparse_grass/sparse_grass_nor_gl_1k.jpg',
  hillGrassDiff:   'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/aerial_grass_rock/aerial_grass_rock_diff_1k.jpg',
  hillGrassNor:    'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/aerial_grass_rock/aerial_grass_rock_nor_gl_1k.jpg',
  shoreSandDiff:   'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/coast_sand_01/coast_sand_01_diff_1k.jpg',
  shoreSandNor:    'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/coast_sand_01/coast_sand_01_nor_gl_1k.jpg',
  pondBedDiff:     'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sandy_gravel_02/sandy_gravel_02_diff_1k.jpg',
  pondBedNor:      'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sandy_gravel_02/sandy_gravel_02_nor_gl_1k.jpg',
  barkDiff:        'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/bark_brown_02/bark_brown_02_diff_1k.jpg',
  barkNor:         'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/bark_brown_02/bark_brown_02_nor_gl_1k.jpg',
  barkRough:       'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/bark_brown_02/bark_brown_02_rough_1k.jpg',
  realLeavesDiff:  'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leaves_forest_ground/leaves_forest_ground_diff_1k.jpg',
  realLeavesNor:   'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leaves_forest_ground/leaves_forest_ground_nor_gl_1k.jpg',
  leafyGrassDiff:  'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leafy_grass/leafy_grass_diff_1k.jpg',
  leafyGrassNor:   'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leafy_grass/leafy_grass_nor_gl_1k.jpg',
  leafyGrassRough: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leafy_grass/leafy_grass_rough_1k.jpg',
};

const _texLoader = new THREE.TextureLoader();
_texLoader.setCrossOrigin('anonymous');

const _IS_MOBILE_ASSET = typeof navigator !== 'undefined' && (
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')
  || (typeof window !== 'undefined' && Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 520)
);

export function loadRealScanTex(url, isColor = true, repX = 1, repY = 1, onReady = null) {
  const tex = _texLoader.load(url, (loaded) => {
    // Downscale 1K PBR scans to 512x512 on mobile (-75% texture RAM & VRAM, desktop 1K untouched)
    const img = loaded.image;
    if (_IS_MOBILE_ASSET && img && img.width > 512 && typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 512;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, 512, 512);
        if (typeof createImageBitmap === 'function') {
          createImageBitmap(c).then((bmp) => {
            c.width = 0; c.height = 0;
            loaded.image = bmp;
            loaded.needsUpdate = true;
            if (onReady) onReady();
          }).catch(() => {
            loaded.image = c;
            loaded.needsUpdate = true;
            if (onReady) onReady();
          });
        } else {
          loaded.image = c;
          loaded.needsUpdate = true;
          if (onReady) onReady();
        }
      } else if (onReady) {
        onReady();
      }
    } else if (onReady) {
      onReady();
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  tex.anisotropy = _IS_MOBILE_ASSET ? 1 : 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

export const REAL_SCANS = {
  meadowGrassDiff: loadRealScanTex(REAL_SCAN_URIS.meadowGrassDiff, true, 1, 1, _notifyTerrainTexLoaded),
  meadowGrassNor:  loadRealScanTex(REAL_SCAN_URIS.meadowGrassNor, false, 1, 1),
  hillGrassDiff:   loadRealScanTex(REAL_SCAN_URIS.hillGrassDiff, true, 1, 1),
  hillGrassNor:    loadRealScanTex(REAL_SCAN_URIS.hillGrassNor, false, 1, 1),
  shoreSandDiff:   loadRealScanTex(REAL_SCAN_URIS.shoreSandDiff, true, 1, 1, _notifyTerrainTexLoaded),
  shoreSandNor:    loadRealScanTex(REAL_SCAN_URIS.shoreSandNor, false, 1, 1),
  pondBedDiff:     loadRealScanTex(REAL_SCAN_URIS.pondBedDiff, true, 1, 1, _notifyTerrainTexLoaded),
  pondBedNor:      loadRealScanTex(REAL_SCAN_URIS.pondBedNor, false, 1, 1),
  barkDiff:        loadRealScanTex(REAL_SCAN_URIS.barkDiff, true, 1, 1),
  barkNor:         loadRealScanTex(REAL_SCAN_URIS.barkNor, false, 1, 1),
  barkRough:       loadRealScanTex(REAL_SCAN_URIS.barkRough, false, 1, 1),
  realLeavesDiff:  loadRealScanTex(REAL_SCAN_URIS.realLeavesDiff, true, 2, 2),
  realLeavesNor:   loadRealScanTex(REAL_SCAN_URIS.realLeavesNor, false, 2, 2),
  leafyGrassDiff:  loadRealScanTex(REAL_SCAN_URIS.leafyGrassDiff, true, 1, 1),
  leafyGrassNor:   loadRealScanTex(REAL_SCAN_URIS.leafyGrassNor, false, 1, 1),
  leafyGrassRough: loadRealScanTex(REAL_SCAN_URIS.leafyGrassRough, false, 1, 1),
};

export function applyScanAnisotropy(maxAniso, isMobile = false) {
  if (isMobile) {
    for (const tex of Object.values(REAL_SCANS)) tex.anisotropy = 1;
    return;
  }
  const barkAniso = Math.min(8, Math.max(1, maxAniso || 1));
  REAL_SCANS.barkDiff.anisotropy = barkAniso;
  REAL_SCANS.barkNor.anisotropy = barkAniso;
  REAL_SCANS.barkRough.anisotropy = barkAniso;
}

// =========================================================================
// 2. REAL-DATA MATURE ENGLISH OAK GROVES (VARIED HEIGHTS, ASYMMETRIC CROWNS)
// =========================================================================
// Modeled after mature Quercus robur proportions: broad spreading asymmetric crowns
// nearly as wide as tall, open spacing with dramatic vista corridors to the craggy peaks.
export const MEADOW_TREE_SPECS = [
  // Left-bank foreground patriarch oaks framing the left edge & casting dappled shadows
  { x: -18.8, z:   5.2, h: 9.8,  r: 0.40, crownR: 4.0, leanX:  0.85, leanZ: -0.25, isHero: true,  archetype: 'ancient',   hueShift: -0.06 },
  { x: -20.5, z:  13.5, h: 11.2, r: 0.45, crownR: 4.6, leanX:  0.75, leanZ: -0.20, isHero: true,  archetype: 'tall',      hueShift:  0.04 },

  // Mid-left lakeside oaks with open sunlit meadow gap between them
  { x: -16.4, z:  -6.8, h:  8.4, r: 0.34, crownR: 3.4, leanX:  0.42, leanZ:  0.15, isHero: true,  archetype: 'irregular', hueShift:  0.07 },
  { x: -12.6, z: -14.2, h:  6.8, r: 0.26, crownR: 2.7, leanX:  0.18, leanZ:  0.08, isHero: true,  archetype: 'tall',      hueShift: -0.05 },

  // Far-left hillside treeline
  { x: -24.0, z: -20.5, h:  6.2, r: 0.22, crownR: 2.4, isFar: true,  archetype: 'irregular', hueShift:  0.03 },
  { x: -18.2, z: -27.5, h:  5.6, r: 0.20, crownR: 2.1, isFar: true,  archetype: 'ancient',   hueShift: -0.04 },

  // Center-left focal solitary oak across the lake (clean silhouette, clear vista open to the right peaks!)
  { x:  -2.6, z: -19.4, h:  8.2, r: 0.32, crownR: 3.4, leanX:  0.45, leanZ:  0.18, isHero: true,  archetype: 'ancient',   hueShift: -0.03 },

  // Right-bank sunlit oaks & golden-russet accent oak catching low afternoon sun
  { x:  12.8, z: -13.2, h:  9.1, r: 0.34, crownR: 3.6, leanX: -0.58, leanZ:  0.26, isHero: true,  archetype: 'tall',      hueShift:  0.05 },
  { x:  17.4, z:  -9.0, h:  7.2, r: 0.27, crownR: 2.9, isHero: true,  autumnMix: 0.58, archetype: 'irregular', hueShift:  0.08 },
  { x:  15.6, z:   5.8, h:  9.4, r: 0.35, crownR: 3.5, leanX: -0.35, leanZ: -0.20, isHero: true,  archetype: 'tall',      hueShift: -0.07 },

  // Upper-right sunlit ridge grove
  { x:  22.5, z: -22.5, h:  6.8, r: 0.25, crownR: 2.6, isFar: false, archetype: 'irregular', hueShift: -0.06 },
  { x:  26.5, z: -20.4, h:  7.4, r: 0.26, crownR: 2.8, isFar: false, autumnMix: 0.68, archetype: 'tall', hueShift: 0.06 },

  // Distant valley ridge treeline silhouettes
  { x: -12.5, z: -39.5, h:  5.0, r: 0.17, crownR: 1.9, isFar: true,  archetype: 'tall',      hueShift:  0.04 },
  { x:  -8.2, z: -41.2, h:  5.4, r: 0.18, crownR: 2.0, isFar: true,  archetype: 'ancient',   hueShift: -0.05 },
  { x:   8.4, z: -37.5, h:  6.2, r: 0.22, crownR: 2.6, isFar: true,  archetype: 'ancient',   hueShift:  0.06 },
  { x:  13.2, z: -35.8, h:  5.8, r: 0.20, crownR: 2.4, isFar: true,  archetype: 'tall',      hueShift: -0.04 },
];

// =========================================================================
// 3. ORGANIC MEADOW LAKE & WINDING INLET BROOK SIGNED DISTANCE
// =========================================================================
export const POND_CENTER_X = 0.0;
export const POND_CENTER_Z = -3.0;

function pondShoreWarp2D(x, z) {
  // Smooth domain-warped 2D organic shoreline modulation (breaks oval bathtub symmetry into natural coves & promontories)
  const wx = Math.sin(x * 0.17 + z * 0.13 + 0.7) * 1.4 + Math.cos(z * 0.23 - 0.5) * 0.9;
  const wz = Math.cos(x * 0.15 - z * 0.19 + 1.3) * 1.4 + Math.sin(x * 0.21 + 0.8) * 0.9;
  const px = x + wx;
  const pz = z + wz;
  const n1 = Math.sin(px * 0.24 + pz * 0.18) * Math.cos(px * 0.14 - pz * 0.26);
  const n2 = Math.sin(px * 0.48 - pz * 0.39 + 1.2) * 0.46;
  const n3 = Math.cos(px * 0.85 + pz * 0.72 - 0.6) * 0.20;
  return n1 * 0.62 + n2 * 0.28 + n3 * 0.14;
}

export function getPondSignedDistance(x, z) {
  const dx = x - POND_CENTER_X;
  const dz = z - POND_CENTER_Z;
  const ang = Math.atan2(dz, dx);

  // Protect bottom-left foreground meadow (dz > 0 && dx < 0) so coves never bleed into near-left camera bank
  const swGuard = smoothstep(0.0, 4.2, dz) * smoothstep(2.5, -3.5, dx);

  // Asymmetric Lakeland tarn promontories (far-left spit & far-right spit) and indented coves
  const nwPromontory = Math.exp(-Math.pow((ang + 2.08) / 0.36, 2.0)) * 2.15;
  const nePromontory = Math.exp(-Math.pow((ang + 0.72) / 0.32, 2.0)) * 1.70;
  const northCove    = Math.exp(-Math.pow((ang + 1.42) / 0.34, 2.0)) * 1.85;
  const westCove     = Math.exp(-Math.pow((ang + 2.68) / 0.34, 2.0)) * 1.45;
  const eastCove     = Math.exp(-Math.pow((ang - 0.18) / 0.36, 2.0)) * 1.35;

  const rx = 12.6
    + 1.35 * Math.cos(ang * 2.0 - 0.42)
    + 1.05 * Math.sin(ang * 3.0 + 0.55)
    + 0.68 * Math.cos(ang * 4.0 + 0.35)
    + 0.45 * Math.sin(ang * 5.0 - 0.90)
    + 0.24 * Math.cos(ang * 7.0 + 1.15)
    + (westCove + eastCove) * 0.85
    - (nwPromontory * 0.55 + nePromontory * 0.65);

  const rz = 7.9
    + 0.82 * Math.sin(ang * 2.0 + 0.48)
    + 0.64 * Math.cos(ang * 3.0 - 0.35)
    + 0.42 * Math.sin(ang * 4.0 + 1.10)
    + 0.26 * Math.cos(ang * 6.0 - 0.50)
    + northCove * 0.92
    - (nwPromontory * 0.88 + nePromontory * 0.72)
    - swGuard * 1.15;

  const nx = dx / rx;
  const nz = dz / rz;
  const r = Math.hypot(nx, nz);
  const avgR = Math.hypot(rx * Math.cos(ang), rz * Math.sin(ang));
  const warpPerturb = pondShoreWarp2D(x, z) * 1.25 * (1.0 - swGuard * 0.80);
  return (r - 1.0) * avgR + warpPerturb;
}

export function getStreamCenterX(z) {
  const t = clamp((-10.0 - z) / 28.0, 0.0, 1.0);
  return -6.2 - t * 2.4 + Math.sin(t * 10.5) * 1.10 + Math.cos(t * 4.8) * 0.45;
}

export function getStreamHalfWidth(z) {
  const t = clamp((-10.0 - z) / 28.0, 0.0, 1.0);
  return 0.95 * (1.0 - t * 0.56) + 0.14 * Math.sin(z * 0.75);
}

export function getStreamSignedDistance() {
  // Unbroken continuous meadow grassland sweeping down to the tarn (no flat brook ribbon!)
  return 99.0;
}

export function getRiverSignedDistance(x, z) {
  return getPondSignedDistance(x, z);
}

// =========================================================================
// 4. ROLLING PASTORAL ENGLISH MEADOW HILLS & LAKE BASIN HEIGHTMAP
// =========================================================================
export function getTerrainHeight(x, z) {
  const sdPond = getPondSignedDistance(x, z);

  // Sample real USGS/SRTM AWS Terrarium Lake District DEM elevation [0..1]
  const uDem = clamp((x + 115.0) / 230.0, 0.0, 1.0);
  const vDem = clamp((z + 173.0) / 210.0, 0.0, 1.0);
  const realDem = sampleRealDem(uDem, vDem);
  const realDemFine = sampleRealDem(clamp(uDem * 1.85 - 0.30, 0, 1), clamp(vDem * 1.85 - 0.20, 0, 1));

  // Calm flank hills gently in far background (z < -42) so distant horizon stays open & pastoral
  const farFlankCalm = 1.0 - smoothstep(-42.0, -92.0, z) * 0.52;

  // Rolling English meadow hills framing the lake basin
  const leftHill =
    smoothstep(-7.5, -34.0, x) * (3.8 + 3.0 * smoothstep(-14.0, -48.0, x)) *
    (0.70 + 0.55 * realDem) * farFlankCalm;

  const rightHill =
    smoothstep(8.0, 36.0, x) * (4.2 + 3.4 * smoothstep(16.0, 52.0, x)) *
    (0.70 + 0.55 * realDem) * farFlankCalm;

  const fgBank =
    smoothstep(4.2, 19.5, z) * 1.50 +
    smoothstep(10.0, 24.0, z) * 0.45 * (0.65 + 0.50 * realDemFine);
  // Raise near-bank bottom-left foreground meadow cleanly above waterY (+0.45m+) to prevent any water bleed
  const fgNearLeftLift =
    smoothstep(3.2, 6.2, z) * smoothstep(2.0, -4.0, x) * smoothstep(0.25, 1.35, sdPond) * 0.62;

  const midBackRoll =
    smoothstep(-9.5, -38.0, z) * (
      1.35
      + 1.85 * Math.exp(-Math.pow((x + 15.0) / 14.0, 2))
      + 2.30 * Math.exp(-Math.pow((x - 18.0) / 16.0, 2))
      + 1.65 * realDemFine
    );

  // Gentle, serene rolling pastoral English meadow hills (y ≈ 1.8–5.8m) opening cleanly into cumulus sky & rainbow
  const farPastoralT = smoothstep(-38.0, -76.0, z);
  const pastoralWave =
    0.85
    + 1.05 * (0.5 + 0.5 * Math.sin(x * 0.025 + z * 0.017 + 0.5))
    + 0.70 * (0.5 + 0.5 * Math.cos(x * 0.042 - z * 0.023 - 0.9))
    + 0.42 * (0.5 + 0.5 * Math.sin(x * 0.018 - z * 0.031 + 1.4))
    + 0.78 * (realDem - 0.35);
  // Soft central pastoral valley dipping gently so the rainbow & volumetric sky open wide above the lake
  const centralValleyDip = Math.exp(-Math.pow((x + 3.0) / 36.0, 2.0)) * 0.90;
  const farPastoralHills = farPastoralT * Math.max(0.35, pastoralWave - centralValleyDip);

  let landY = 0.16 + leftHill + rightHill + fgBank + fgNearLeftLift + midBackRoll + (realDemFine - 0.45) * 0.55 + farPastoralHills;
  if (farPastoralT > 0.001) {
    // Smoothly bound distant rolling hills to y ≈ 1.8–5.8m with broad soft undulations
    const pastoralCapped = 1.85 + 3.95 * Math.tanh(Math.max(0.0, landY - 1.85) / 4.2);
    landY = landY * (1.0 - farPastoralT) + pastoralCapped * farPastoralT;
  }

  if (sdPond < 0.0) {
    const inward = clamp(-sdPond / 5.0, 0.0, 1.0);
    const basin = Math.pow(smoothstep(0.0, 1.0, inward), 0.72);
    const bedNoise = (realDemFine - 0.5) * 0.14;
    return -(0.03 + basin * 1.90) + bedNoise * inward;
  }

  const shoreBlend = smoothstep(0.0, 3.0, sdPond);
  const rimLift = 0.02 + 0.26 * smoothstep(0.0, 1.3, sdPond) + fgNearLeftLift * 0.65;
  let y = rimLift * (1.0 - shoreBlend) + landY * shoreBlend;
  // Clean non-lake basin clamp: smoothly enforce terrain >= WATER_LEVEL + 0.16m everywhere sdPond > 0.25
  // so the flat water plane can never bleed through behind any cove bank
  if (sdPond > 0.05) {
    const minBankY = WATER_LEVEL + 0.16 * smoothstep(0.05, 0.25, sdPond) + 0.04 * smoothstep(0.25, 0.90, sdPond);
    y = Math.max(y, minBankY);
  }
  // Guarantee bottom-left foreground meadow never dips near waterY
  if (z > 4.6 && x < -1.8 && sdPond > 0.45) {
    y = Math.max(y, WATER_LEVEL + 0.38 * smoothstep(0.45, 1.25, sdPond));
  }

  return y;
}

export function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


// =========================================================================
// 5. 256x256 RGBA HALF-FLOAT TERRAIN HEIGHT + POND-SD DATA TEXTURE (~512 KB VRAM)
// =========================================================================
// Covers PlaneGeometry(230, 210) translated to z = -68 -> x: [-115..115], z: [-173..37]
// Native LinearFilter on WebGL2 RGBA16F works on 100% of mobile GPUs & SwiftShader
export const TERRAIN_MAP_BOUNDS = {
  minX: -115.0,
  width: 230.0,
  minZ: -173.0,
  depth: 210.0,
};

let _cachedTerrainDataTex = null;
export function getTerrainDataTexture() {
  if (_cachedTerrainDataTex) return _cachedTerrainDataTex;
  const size = 256;
  const data = new Uint16Array(size * size * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;
  const { minX, width, minZ, depth } = TERRAIN_MAP_BOUNDS;
  const eps = 0.85;
  for (let iy = 0; iy < size; iy++) {
    const v = (iy + 0.5) / size;
    const z = minZ + v * depth;
    for (let ix = 0; ix < size; ix++) {
      const u = (ix + 0.5) / size;
      const x = minX + u * width;
      const h = getTerrainHeight(x, z);
      const sd = getPondSignedDistance(x, z);
      const hx = (getTerrainHeight(x + eps, z) - getTerrainHeight(x - eps, z)) / (2.0 * eps);
      const hz = (getTerrainHeight(x, z + eps) - getTerrainHeight(x, z - eps)) / (2.0 * eps);
      const slope = Math.hypot(hx, hz);
      const off = (iy * size + ix) * 4;
      data[off]     = toHalf(h);
      data[off + 1] = toHalf(sd);
      data[off + 2] = toHalf(slope);
      data[off + 3] = toHalf(1.0);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  _cachedTerrainDataTex = tex;
  return tex;
}

export { WATER_LEVEL, SUN_DIRECTION, clamp, smoothstep };
