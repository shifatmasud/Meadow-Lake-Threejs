import * as THREE from 'three';
import { sampleRealDem } from './demData.js';

// =========================================================================
// 1. REAL POLY HAVEN CC0 MEADOW PBR SCANS + REAL AWS TERRARIUM DEM TOPOGRAPHY
// =========================================================================
const SUN_DIRECTION = new THREE.Vector3(-0.62, 0.46, 0.63).normalize();
const WATER_LEVEL = 0.0;

function clamp(v, min, max) { return v < min ? min : v > max ? max : v; }
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

// Verified HTTP 200 CORS-enabled Poly Haven CC0 1K PBR scans
export const REAL_SCAN_URIS = {
  meadowGrassDiff: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sparse_grass/sparse_grass_diff_1k.jpg',
  meadowGrassNor:  'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sparse_grass/sparse_grass_nor_gl_1k.jpg',
  hillGrassDiff:   'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/aerial_grass_rock/aerial_grass_rock_diff_1k.jpg',
  hillGrassNor:    'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/aerial_grass_rock/aerial_grass_rock_nor_gl_1k.jpg',
  shoreSandDiff:   'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/coast_sand_01/coast_sand_01_diff_1k.jpg',
  shoreSandNor:    'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/coast_sand_01/coast_sand_01_nor_gl_1k.jpg',
  pondBedDiff:     'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sandy_gravel_02/sandy_gravel_02_diff_1k.jpg',
  pondBedNor:      'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/sandy_gravel_02/sandy_gravel_02_nor_gl_1k.jpg',
  barkDiff:        'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/bark_willow/bark_willow_diff_1k.jpg',
  barkNor:         'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/bark_willow/bark_willow_nor_gl_1k.jpg',
  realLeavesDiff:  'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leaves_forest_ground/leaves_forest_ground_diff_1k.jpg',
  realLeavesNor:   'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/leaves_forest_ground/leaves_forest_ground_nor_gl_1k.jpg',
  skyCumulus:      'https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/kloofendal_48d_partly_cloudy_puresky.jpg',
};

const _texLoader = new THREE.TextureLoader();
_texLoader.setCrossOrigin('anonymous');

export function loadRealScanTex(url, isColor = true, repX = 1, repY = 1) {
  const tex = _texLoader.load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  tex.anisotropy = 4;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

export const REAL_SCANS = {
  meadowGrassDiff: loadRealScanTex(REAL_SCAN_URIS.meadowGrassDiff, true, 1, 1),
  meadowGrassNor:  loadRealScanTex(REAL_SCAN_URIS.meadowGrassNor, false, 1, 1),
  hillGrassDiff:   loadRealScanTex(REAL_SCAN_URIS.hillGrassDiff, true, 1, 1),
  hillGrassNor:    loadRealScanTex(REAL_SCAN_URIS.hillGrassNor, false, 1, 1),
  shoreSandDiff:   loadRealScanTex(REAL_SCAN_URIS.shoreSandDiff, true, 1, 1),
  shoreSandNor:    loadRealScanTex(REAL_SCAN_URIS.shoreSandNor, false, 1, 1),
  pondBedDiff:     loadRealScanTex(REAL_SCAN_URIS.pondBedDiff, true, 1, 1),
  pondBedNor:      loadRealScanTex(REAL_SCAN_URIS.pondBedNor, false, 1, 1),
  barkDiff:        loadRealScanTex(REAL_SCAN_URIS.barkDiff, true, 2, 5),
  barkNor:         loadRealScanTex(REAL_SCAN_URIS.barkNor, false, 2, 5),
  realLeavesDiff:  loadRealScanTex(REAL_SCAN_URIS.realLeavesDiff, true, 2, 2),
  realLeavesNor:   loadRealScanTex(REAL_SCAN_URIS.realLeavesNor, false, 2, 2),
  skyCumulus:      (() => { const t = loadRealScanTex(REAL_SCAN_URIS.skyCumulus, true, 1, 1); t.wrapT = THREE.ClampToEdgeWrapping; return t; })(),
};

// =========================================================================
// 2. SHARED TREE PLACEMENT ROSTER (Used by trees.js & baked grass shadows!)
// =========================================================================
export const MEADOW_TREE_SPECS = [
  { x: -10.8, z:  10.8, h: 8.6, r: 0.38, crownR: 3.6, leanX:  0.95, leanZ: -0.25, isHero: true },
  { x: -15.5, z:  13.5, h: 9.8, r: 0.40, crownR: 4.0, leanX:  0.65, leanZ: -0.15, isHero: true },
  { x:  10.8, z:   7.6, h: 7.8, r: 0.34, crownR: 3.1, leanX: -0.35, leanZ:  0.10, isHero: true },
  { x:  15.0, z:   6.8, h: 8.4, r: 0.34, crownR: 3.3, leanX: -0.25, leanZ:  0.10, isHero: false },
  { x: -16.4, z:  -5.2, h: 5.8, r: 0.24, crownR: 2.15, leanX:  0.12, leanZ: 0.0, isHero: true },
  { x: -11.6, z: -10.4, h: 5.1, r: 0.20, crownR: 1.85, leanX:  0.08, leanZ: 0.0, isHero: true },
  { x: -21.5, z: -18.5, h: 4.8, r: 0.18, crownR: 1.75, isFar: true },
  { x: -16.8, z: -24.5, h: 4.5, r: 0.17, crownR: 1.65, isFar: true },
  { x: -10.6, z: -25.5, h: 4.3, r: 0.16, crownR: 1.55, isFar: true },
  { x:  -4.2, z: -19.2, h: 4.8, r: 0.18, crownR: 1.65, isHero: true },
  { x:  -2.2, z: -20.6, h: 5.1, r: 0.19, crownR: 1.78, isHero: true },
  { x:   0.8, z: -22.6, h: 4.2, r: 0.16, crownR: 1.45, isHero: false },
  { x:   7.2, z: -16.4, h: 5.3, r: 0.21, crownR: 1.88, isHero: true },
  { x:  10.4, z: -20.5, h: 4.6, r: 0.18, crownR: 1.62, isHero: false },
  { x:  12.6, z: -14.2, h: 6.0, r: 0.24, crownR: 2.20, isHero: true },
  { x:  21.5, z: -23.0, h: 5.5, r: 0.21, crownR: 1.98, isFar: false },
  { x:  24.8, z: -21.5, h: 5.7, r: 0.22, crownR: 2.08, isFar: false, autumnMix: 0.72 },
  { x:  28.4, z: -20.0, h: 5.3, r: 0.20, crownR: 1.92, isFar: false },
  { x: -13.5, z: -37.5, h: 3.9, r: 0.15, crownR: 1.45, isFar: true },
  { x: -11.0, z: -38.8, h: 4.1, r: 0.15, crownR: 1.48, isFar: true },
  { x:  -8.4, z: -39.8, h: 3.7, r: 0.14, crownR: 1.38, isFar: true },
  { x:  -5.8, z: -40.5, h: 3.5, r: 0.13, crownR: 1.32, isFar: true },
];

export const POND_CENTER_X = 0.0;
export const POND_CENTER_Z = -3.0;

export function getPondSignedDistance(x, z) {
  const dx = x - POND_CENTER_X;
  const dz = z - POND_CENTER_Z;
  const ang = Math.atan2(dz, dx);

  const rx = 13.0
    + 0.95 * Math.cos(ang * 2.0 - 0.30)
    + 0.65 * Math.sin(ang * 3.0 + 0.60)
    + 0.32 * Math.cos(ang * 5.0 - 0.85);
  const rz = 8.2
    + 0.58 * Math.sin(ang * 2.0 + 0.45)
    + 0.38 * Math.cos(ang * 3.0 - 0.40)
    + 0.22 * Math.sin(ang * 4.0 + 1.05);

  const nx = dx / rx;
  const nz = dz / rz;
  const r = Math.hypot(nx, nz);
  const avgR = Math.hypot(rx * Math.cos(ang), rz * Math.sin(ang));
  return (r - 1.0) * avgR;
}

export function getStreamCenterX(z) {
  const t = clamp((-10.0 - z) / 28.0, 0.0, 1.0);
  return -6.2 - t * 2.4 + Math.sin(t * 10.5) * 1.10 + Math.cos(t * 4.8) * 0.45;
}

export function getStreamHalfWidth(z) {
  const t = clamp((-10.0 - z) / 28.0, 0.0, 1.0);
  return 0.95 * (1.0 - t * 0.56) + 0.14 * Math.sin(z * 0.75);
}

export function getStreamSignedDistance(x, z) {
  if (z > -8.8 || z < -39.0) return 99.0;
  const cx = getStreamCenterX(z);
  const hw = getStreamHalfWidth(z);
  const endFade = smoothstep(-38.5, -34.0, z) * smoothstep(-9.0, -10.5, z);
  if (endFade <= 0.001) return 99.0;
  return Math.abs(x - cx) - hw * endFade;
}

export function getRiverSignedDistance(x, z) {
  return getPondSignedDistance(x, z);
}

export function getTerrainHeight(x, z) {
  const sdPond = getPondSignedDistance(x, z);
  const sdStream = getStreamSignedDistance(x, z);

  const uDem = clamp((x + 115.0) / 230.0, 0.0, 1.0);
  const vDem = clamp((z + 173.0) / 210.0, 0.0, 1.0);
  const realDem = sampleRealDem(uDem, vDem);
  const realDemFine = sampleRealDem(clamp(uDem * 1.65 - 0.25, 0, 1), clamp(vDem * 1.65 - 0.15, 0, 1));

  const leftHill =
    smoothstep(-7.0, -34.0, x) * (3.6 + 2.8 * smoothstep(-14.0, -48.0, x)) *
    (0.70 + 0.55 * realDem);

  const rightHill =
    smoothstep(7.5, 36.0, x) * (4.0 + 3.2 * smoothstep(16.0, 52.0, x)) *
    (0.70 + 0.55 * realDem);

  const fgBank =
    smoothstep(4.2, 19.5, z) * 1.72 +
    smoothstep(10.0, 24.0, z) * 0.52 * (0.65 + 0.50 * realDemFine);

  const midBackRoll =
    smoothstep(-9.5, -36.0, z) * (
      1.15
      + 1.65 * Math.exp(-Math.pow((x + 15.0) / 14.0, 2))
      + 2.00 * Math.exp(-Math.pow((x - 18.0) / 16.0, 2))
      + 1.45 * realDemFine
    );

  const mtnT = smoothstep(-48.0, -88.0, z);
  const farMtnT = smoothstep(-82.0, -138.0, z);

  const leftPeak =
    Math.exp(-Math.pow((x + 48.0) / 24.0, 2)) * 5.2 +
    Math.exp(-Math.pow((x + 24.0) / 18.0, 2)) * 3.8 +
    Math.exp(-Math.pow((x + 74.0) / 28.0, 2)) * 6.0;

  const rightMassif =
    Math.exp(-Math.pow((x - 38.0) / 26.0, 2)) * 5.4 +
    Math.exp(-Math.pow((x - 68.0) / 30.0, 2)) * 9.2 +
    Math.exp(-Math.pow((x - 98.0) / 34.0, 2)) * 10.6;

  const demRidge = Math.pow(realDem, 1.35) * 9.5 + Math.abs(realDemFine - 0.5) * 7.2;
  const ridgeCrest = 1.6 * Math.sin(x * 0.14 + realDem * 4.2) + 0.85 * Math.cos(x * 0.29 - z * 0.08);
  const mountains =
    mtnT * (0.8 + leftPeak * 0.42 + rightMassif * 0.44 + demRidge * 0.68 + ridgeCrest * 0.65) +
    farMtnT * (1.4 + leftPeak * 0.36 + rightMassif * 0.48 + demRidge * 0.88 + ridgeCrest * 0.90);

  let landY = 0.18 + leftHill + rightHill + fgBank + midBackRoll + (realDemFine - 0.45) * 0.55 + mountains;

  if (sdPond < 0.0) {
    const inward = clamp(-sdPond / 5.0, 0.0, 1.0);
    const basin = Math.pow(smoothstep(0.0, 1.0, inward), 0.72);
    const bedNoise = (realDemFine - 0.5) * 0.14;
    return -(0.03 + basin * 1.80) + bedNoise * inward;
  }

  const shoreBlend = smoothstep(0.0, 3.6, sdPond);
  const rimLift = 0.03 + 0.28 * smoothstep(0.0, 1.4, sdPond);
  let y = rimLift * (1.0 - shoreBlend) + landY * shoreBlend;

  if (sdStream < 1.9 && z < -9.8 && z > -38.5) {
    const carve = 1.0 - smoothstep(-0.35, 1.65, sdStream);
    const brookDepth = 0.38 * smoothstep(-38.0, -30.0, z);
    y -= carve * brookDepth;
  }

  return y;
}

export function computeBakedTreeShadow(x, y, z) {
  let shadow = 1.0;
  const sx = SUN_DIRECTION.x, sy = SUN_DIRECTION.y, sz = SUN_DIRECTION.z;
  for (let i = 0; i < MEADOW_TREE_SPECS.length; i++) {
    const t = MEADOW_TREE_SPECS[i];
    const gy = getTerrainHeight(t.x, t.z);
    const cy = gy + t.h * 0.72;
    const cx = t.x + (t.leanX || 0) * 0.85;
    const cz = t.z + (t.leanZ || 0) * 0.85;
    const rx = cx - x, ry = cy - y, rz = cz - z;
    const proj = rx * sx + ry * sy + rz * sz;
    if (proj <= 0.0) continue;
    const dx = rx - sx * proj;
    const dy = (ry - sy * proj) * 1.15;
    const dz = rz - sz * proj;
    const dist = Math.hypot(dx, dy, dz);
    const rad = t.crownR * 1.12;
    if (dist < rad * 1.35) {
      const occ = 1.0 - smoothstep(rad * 0.45, rad * 1.35, dist);
      shadow *= (1.0 - occ * 0.56);
    }
  }
  const fgSh = smoothstep(10.5, 16.5, z) * (1.0 - smoothstep(-10.0, 5.5, x + (z - 12.0) * 0.45));
  shadow *= (1.0 - fgSh * 0.46);
  return clamp(shadow, 0.36, 1.0);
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

export { WATER_LEVEL, SUN_DIRECTION, clamp, smoothstep };
