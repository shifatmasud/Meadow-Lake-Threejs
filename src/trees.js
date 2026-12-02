import * as THREE from 'three';
import {
  REAL_SCANS,
  getTerrainHeight,
  createRng,
  MEADOW_TREE_SPECS,
  CLOUD_SHADOW_UNIFORMS,
  CLOUD_SHADOW_GLSL,
  CLOUD_SHADOW_GLSL_MOBILE,
  MOBILE_GRADE_UNIFORMS,
  MOBILE_FILMIC_GRADE_GLSL,
} from './assets.js';

// =========================================================================
// 1. REAL-DATA 1024x1024 AIRY ENGLISH OAK LEAF SPRIG TEXTURE (15-25% SKY GAPS)
// =========================================================================
function createMeadowCanopyTexture(isMobile = false) {
  const size = isMobile ? 512 : 1024;
  const vSize = 1024;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.scale(size / vSize, size / vSize);

  const rng = createRng(74221);
  const half = vSize * 0.5;

  // Fine dark woody tertiary twigs radiating through airy leaf gaps
  ctx.lineCap = 'round';
  for (let t = 0; t < 16; t++) {
    const ang = (t / 16) * Math.PI * 2 + (rng() - 0.5) * 0.38;
    const len = 170 + rng() * 240;
    ctx.strokeStyle = '#4e443b';
    ctx.lineWidth = 3.8 - (t % 3) * 0.7;
    const mx = half + Math.cos(ang + 0.22) * len * 0.50;
    const my = half + Math.sin(ang + 0.22) * len * 0.50;
    const ex = half + Math.cos(ang) * len;
    const ey = half + Math.sin(ang) * len;
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();

    const fAng = ang + (t % 2 === 0 ? 0.52 : -0.52);
    const fLen = len * 0.44;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx + Math.cos(fAng) * fLen, my + Math.sin(fAng) * fLen);
    ctx.stroke();
  }

  // Airy clustered lobed oak leaf sprigs with 20-25% organic sky-light gaps inside each cluster
  const sprigCenters = 29;
  for (let s = 0; s < sprigCenters; s++) {
    const sr = Math.pow(rng(), 0.54) * 356;
    const sa = (s / sprigCenters) * Math.PI * 2 + (rng() - 0.5) * 0.52;
    const sx = half + Math.cos(sa) * sr;
    const sy = half + Math.sin(sa) * sr;
    const subLeaves = 21;

    for (let i = 0; i < subLeaves; i++) {
      const lr = Math.pow(rng(), 0.62) * 84;
      const la = rng() * Math.PI * 2.0;
      const cx = sx + Math.cos(la) * lr;
      const cy = sy + Math.sin(la) * lr;
      if (Math.hypot(cx - half, cy - half) > 472) continue;

      const leafLen = 17.5 + rng() * 18.5;
      const leafWid = leafLen * (0.50 + rng() * 0.15);
      const rot = la + (rng() - 0.5) * 0.90;

      const outT = Math.min(1.0, Math.hypot(cx - half, cy - half) / 440);
      const outCurve = outT * outT;
      // Natural photographic olive-green oak foliage matched to water2_desktop_hero.jpg:
      // Lifted cool-olive interior (#2a3e1e) -> natural olive oak midtone (#4c662a) -> warm golden-olive crown highlights (#7e9442)
      const R = Math.round(42 + outT * 36 + outCurve * 48 + (rng() - 0.5) * 10);
      const G = Math.round(62 + outT * 42 + outCurve * 44 + (rng() - 0.5) * 11);
      const B = Math.round(30 + outT * 14 + outCurve * 22 + (rng() - 0.5) * 6);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);

      const grad = ctx.createLinearGradient(-leafLen * 0.45, 0, leafLen * 0.58, 0);
      grad.addColorStop(0, `rgb(${Math.max(30, R - 10)}, ${Math.max(46, G - 14)}, ${Math.max(22, B - 6)})`);
      grad.addColorStop(0.52, `rgb(${R}, ${G}, ${B})`);
      grad.addColorStop(1, `rgb(${Math.min(156, R + 22)}, ${Math.min(172, G + 20)}, ${Math.min(86, B + 14)})`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-leafLen * 0.48, 0);
      const lobes = 5;
      for (let th = 1; th <= lobes; th++) {
        const u = th / lobes;
        const env = Math.sin(Math.pow(u, 0.72) * Math.PI);
        const xTip = -leafLen * 0.46 + u * leafLen * 0.96;
        const xVal = xTip - leafLen * 0.09;
        ctx.lineTo(xVal, -leafWid * env * 0.74);
        ctx.lineTo(xTip, -leafWid * env * 1.12);
      }
      ctx.lineTo(leafLen * 0.56, 0);
      for (let th = lobes; th >= 1; th--) {
        const u = th / lobes;
        const env = Math.sin(Math.pow(u, 0.72) * Math.PI);
        const xTip = -leafLen * 0.46 + u * leafLen * 0.96;
        const xVal = xTip - leafLen * 0.09;
        ctx.lineTo(xTip, leafWid * env * 1.12);
        ctx.lineTo(xVal, leafWid * env * 0.74);
      }
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = `rgba(${Math.min(240, R + 38)}, ${Math.min(244, G + 42)}, ${Math.min(165, B + 22)}, 0.38)`;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(-leafLen * 0.44, 0);
      ctx.lineTo(leafLen * 0.44, 0);
      ctx.stroke();

      ctx.restore();
    }
  }

  ctx.restore();

  // Bleed-fill transparent alpha=0 pixels with dark olive #2b441c (43, 68, 28) via DataTexture
  // so Canvas2D premultiplication never zeroes RGB and mipmapping never produces white alpha halos
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a === 0) {
      d[i] = 42;
      d[i + 1] = 62;
      d[i + 2] = 30;
    } else if (a < 180) {
      const k = a / 180;
      d[i] = Math.round(42 + (d[i] - 42) * k);
      d[i + 1] = Math.round(62 + (d[i + 1] - 62) * k);
      d[i + 2] = Math.round(30 + (d[i + 2] - 30) * k);
    }
  }
  c.width = 0; c.height = 0;
  const tex = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  tex.flipY = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = isMobile ? 1 : 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.premultiplyAlpha = false;
  tex.needsUpdate = true;
  return tex;
}

// =========================================================================
// 2. LAYERED TUFTED OAK FOLIAGE PLATE GEOMETRY (NO SOLID BROCCOLI SPHERES!)
// =========================================================================
function build3DLeafClusterGeo() {
  const half = 0.84;
  const positions = new Float32Array([
    -half, -half, 0,
     half, -half, 0,
     half,  half, 0,
    -half,  half, 0,
  ]);
  const normals = new Float32Array([
    0, 0, 1,
    0, 0, 1,
    0, 0, 1,
    0, 0, 1,
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]);
  const indices = [0, 1, 2, 0, 2, 3];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// =========================================================================
// 3. ORGANIC SPLINE TRUNK, PRIMARY BOUGHS & FORKED SECONDARY BRANCHES
// =========================================================================
function pushOrganicSplineLimb(positions, normals, uvs, localYs, indices, ctrlPts, rStart, rEnd, rings, radialSegs, opts = {}) {
  const { isTrunk = false, collarFlare = 1.0, seed = 0.0, vOffset = 0.0, groundY = 0.0 } = opts;
  const curve = new THREE.CatmullRomCurve3(ctrlPts, false, 'centripetal', 0.5);
  const sampled = curve.getPoints(rings);

  const baseVert = positions.length / 3;
  const tangents = [];
  for (let r = 0; r <= rings; r++) {
    tangents.push(curve.getTangent(r / rings).normalize());
  }

  const up = new THREE.Vector3(0, 1, 0);
  const alt = new THREE.Vector3(1, 0, 0);
  const ref = Math.abs(tangents[0].dot(up)) > 0.92 ? alt : up;
  let norm = new THREE.Vector3().crossVectors(tangents[0], ref).normalize();
  let binorm = new THREE.Vector3().crossVectors(tangents[0], norm).normalize();
  const rotAxis = new THREE.Vector3();
  const qStep = new THREE.Quaternion();

  const tileU = 1.0;
  const tileV = 1.0;
  const midRad = rStart * 0.62 + rEnd * 0.38;
  const rawUTiles = (2 * Math.PI * midRad) / tileU;
  const uTiles = rawUTiles >= 0.75 ? Math.max(1, Math.round(rawUTiles)) : rawUTiles;

  let accumLen = vOffset;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const p = sampled[r];
    if (r > 0) {
      accumLen += p.distanceTo(sampled[r - 1]);
      rotAxis.crossVectors(tangents[r - 1], tangents[r]);
      const sinA = rotAxis.length();
      if (sinA > 1e-5) {
        rotAxis.divideScalar(sinA);
        const cosA = Math.max(-1, Math.min(1, tangents[r - 1].dot(tangents[r])));
        qStep.setFromAxisAngle(rotAxis, Math.atan2(sinA, cosA));
        norm.applyQuaternion(qStep).normalize();
        binorm.crossVectors(tangents[r], norm).normalize();
      }
    }

    let rad = rStart * Math.pow(Math.max(0.10, rEnd / Math.max(rStart, 0.01)), Math.pow(t, 0.85));
    if (collarFlare > 1.0 && t < 0.24) {
      rad *= (1.0 + (collarFlare - 1.0) * Math.pow(1.0 - t / 0.24, 2.0));
    }
    const rootEnv = isTrunk ? Math.pow(Math.max(0.0, 1.0 - t / 0.36), 1.85) : 0.0;
    if (isTrunk && rootEnv > 0.001) {
      rad *= (1.0 + 0.46 * rootEnv);
    }

    for (let s = 0; s <= radialSegs; s++) {
      const u = s / radialSegs;
      const ang = u * Math.PI * 2.0;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      // Prominent English oak flared root collar & 5-lobed buttresses anchoring trunk organically into meadow
      const buttress = rootEnv * (0.36 + 0.26 * Math.sin(ang * 5.0 + seed) + 0.14 * Math.cos(ang * 3.0 - seed));
      const ridgeAmp = isTrunk ? 0.022 : 0.008;
      const barkRidge = ridgeAmp * (0.72 * Math.sin(ang * 5.0 + accumLen * 0.55 + seed) + 0.28 * Math.cos(ang * 7.0 - accumLen * 0.8)) * (1.0 - t * 0.45);
      const localRad = rad * (1.0 + buttress + barkRidge);

      const nx = norm.x * ca + binorm.x * sa;
      const ny = norm.y * ca + binorm.y * sa;
      const nz = norm.z * ca + binorm.z * sa;

      const vy = p.y + ny * localRad;
      positions.push(p.x + nx * localRad, vy, p.z + nz * localRad);
      normals.push(nx, ny, nz);
      uvs.push(u * uTiles, accumLen / tileV);
      localYs.push(Math.max(0.0, vy - groundY));
    }
  }

  const stride = radialSegs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = baseVert + r * stride + s;
      const b = baseVert + (r + 1) * stride + s;
      const c = baseVert + (r + 1) * stride + (s + 1);
      const d = baseVert + r * stride + (s + 1);
      indices.push(a, b, d, d, b, c);
    }
  }
  return { curve, sampled, endLen: accumLen };
}

// =========================================================================
// 4. MATURE DECIDUOUS OAKS (ASYMMETRIC LOBES + WEATHERED GREY-BROWN BARK)
// =========================================================================
export function createMeadowTrees(sunDir) {
  const isMobileTree = (typeof window !== 'undefined') && (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 520);
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  group.updateMatrix();
  const rng = createRng(52891);

  const windUniforms = {
    uTime: { value: 0.0 },
    uWindAmp: { value: 0.14 },
  };

  const tPos = [], tNor = [], tUv = [], tLocalY = [], tIdx = [];
  const canopySlots = [];

  function addMeadowOak(spec) {
    const {
      x, z, h, r, crownR,
      leanX = 0, leanZ = 0,
      isHero = false, isFar = false, autumnMix = 0.0,
      archetype = 'irregular',
      hueShift = 0.0,
    } = spec;
    const groundY = getTerrainHeight(x, z) - 0.32;
    const seed = x * 1.43 + z * 0.87;
    const treeHue = Math.max(0.0, Math.min(1.0, 0.5 + hueShift * 4.5 + Math.sin(seed * 3.17) * 0.18));
    const treeVal = Math.sin(seed * 5.41 + h * 1.37) * 0.12;

    // 3 genuinely distinct English oak (Quercus robur) architectural archetypes:
    // 1. 'ancient'   : Thick buttressed trunk (1.25x base radius), heavy wide-spreading lower boughs, broad multi-dome crown
    // 2. 'tall'      : Straighter, taller clear bole (0.52-0.60 height), asymmetric crown leaning gently toward the sunlit tarn
    // 3. 'irregular' : Continuous winding leader trunk with organic staggered branch tiers (no symmetrical V-fork!)
    const isAncient   = archetype === 'ancient';
    const isTall      = archetype === 'tall';
    const isIrregular = !isAncient && !isTall;

    const effR = isAncient ? r * 1.25 : isTall ? r * 0.94 : r * 1.02;
    const splitRatio = isAncient
      ? (0.31 + rng() * 0.07)
      : isTall
        ? (0.52 + rng() * 0.08)
        : (0.62 + rng() * 0.09);

    const crownSpreadMul = isAncient
      ? (1.16 + rng() * 0.14)
      : isTall
        ? (0.82 + rng() * 0.14)
        : (0.94 + rng() * 0.22);

    const crownHeightMul = isAncient
      ? (1.06 + rng() * 0.14)
      : isTall
        ? (1.18 + rng() * 0.16)
        : (1.10 + rng() * 0.20);

    const effCrownR = crownR * crownSpreadMul;

    // Direction toward the sunlit tarn center (0, -3) for natural phototropic crown lean
    const toTarnLen = Math.max(1.0, Math.hypot(-x, -3.0 - z));
    const tarnDirX = -x / toTarnLen;
    const tarnDirZ = (-3.0 - z) / toTarnLen;

    const gnarlX = isTall
      ? (leanX * 0.42 + tarnDirX * 0.45 + (rng() - 0.5) * 0.22)
      : isAncient
        ? (leanX * 0.55 + (rng() - 0.5) * 0.40)
        : (leanX * 0.60 + (rng() - 0.5) * 0.75);
    const gnarlZ = isTall
      ? (leanZ * 0.42 + tarnDirZ * 0.45 + (rng() - 0.5) * 0.22)
      : isAncient
        ? (leanZ * 0.55 + (rng() - 0.5) * 0.36)
        : (leanZ * 0.60 + (rng() - 0.5) * 0.65);

    const trunkTopH = h * splitRatio;
    const wiggle = isTall ? 0.16 : isAncient ? 0.18 : 0.34;
    const trunkCtrl = [
      new THREE.Vector3(x, groundY, z),
      new THREE.Vector3(
        x + gnarlX * 0.18 + Math.sin(seed * 1.7) * wiggle,
        groundY + trunkTopH * 0.34,
        z + gnarlZ * 0.18 + Math.cos(seed * 1.3) * wiggle * 0.8
      ),
      new THREE.Vector3(
        x + gnarlX * 0.62 - Math.cos(seed * 1.1) * wiggle * 1.15,
        groundY + trunkTopH * 0.68,
        z + gnarlZ * 0.62 + Math.sin(seed * 0.9) * wiggle * 0.95
      ),
      new THREE.Vector3(x + gnarlX, groundY + trunkTopH, z + gnarlZ),
    ];

    const trunkRings = isFar ? 4 : isHero ? 10 : 7;
    const trunkRadSegs = isFar ? 6 : isHero ? 10 : 7;
    const trunkEndR = effR * (isAncient ? 0.48 : isTall ? 0.36 : 0.24);
    const { curve: trunkCurve, endLen: trunkLen } = pushOrganicSplineLimb(
      tPos, tNor, tUv, tLocalY, tIdx,
      trunkCtrl, effR, trunkEndR, trunkRings, trunkRadSegs,
      { isTrunk: true, seed, vOffset: 0.0, groundY }
    );

    // Archetype-specific primary scaffold boughs (eliminates repetitive V/Y slingshot template!)
    const boughCount = isFar ? 3 : isHero ? 5 : 4;
    const domIdx = Math.floor(rng() * boughCount);
    const yawBase = seed * 0.85 + rng() * 1.2;
    for (let b = 0; b < boughCount; b++) {
      const heightT = b / Math.max(1, boughCount - 1);
      const isDom = (b === domIdx);

      // Distinct attachment heights per archetype:
      // - Ancient: heavy wide-spreading lower primary boughs starting low (0.42..0.95)
      // - Tall: clear lower bole, limbs emerge high up (0.74..0.98)
      // - Irregular: strongly staggered non-paired tiers along the continuous leader (0.34..0.94)
      let bt;
      if (isAncient) {
        bt = Math.min(0.96, 0.44 + heightT * 0.50 + (rng() - 0.5) * 0.08);
      } else if (isTall) {
        // Staggered limb origins on tall oaks break up symmetrical V-fork silhouettes
        bt = Math.min(0.97, 0.64 + heightT * 0.32 + (rng() - 0.5) * 0.07);
      } else {
        bt = Math.min(0.95, 0.34 + heightT * 0.60 + (b % 2 === 0 ? -0.04 : 0.05));
      }

      const pAttach = trunkCurve.getPoint(bt);
      const tAttach = trunkCurve.getTangent(bt);
      // Golden-angle yaw stepping for irregular oaks prevents paired opposite V-forks!
      const bYaw = isIrregular
        ? (yawBase + b * 2.39996 + (rng() - 0.5) * 0.35)
        : (yawBase + (b / boughCount) * Math.PI * 2.0 + (rng() - 0.5) * 0.58);
      const dirX = Math.sin(bYaw), dirZ = Math.cos(bYaw);

      // Phototropic reach: tall oaks stretch further toward the sunlit tarn
      const tarnAlign = Math.max(-0.4, dirX * tarnDirX + dirZ * tarnDirZ);
      const asymBoost = isTall ? (1.0 + tarnAlign * 0.28) : (1.0 + tarnAlign * 0.10);

      let bLen;
      if (isAncient) {
        // Broad organic curving boughs tucked harmoniously inside the billowing crown (zero straight horizontal poles!)
        bLen = effCrownR * (0.80 - heightT * 0.16 + (isDom ? 0.14 : 0.0) + rng() * 0.14) * asymBoost;
      } else if (isTall) {
        bLen = effCrownR * (0.58 + heightT * 0.18 + (isDom ? 0.18 : 0.0) + rng() * 0.18) * asymBoost;
      } else {
        bLen = effCrownR * (0.52 + (1.0 - Math.abs(heightT - 0.45)) * 0.36 + rng() * 0.20) * asymBoost;
      }

      const perpX = -dirZ, perpZ = dirX;
      const swaySign = (b % 2 === 0 ? 1 : -1) * (isAncient ? (0.13 + rng() * 0.06) : isTall ? (0.15 + rng() * 0.07) : (0.10 + rng() * 0.06));

      // Bough vertical profile:
      // - Ancient: natural upward organic arch/elbow & gentle serpentine twist (zero dead-straight horizontal bars!)
      // - Tall: graceful 3D organic spline gnarl/arch curvature & natural taper (zero ruler-straight V-sticks!)
      // - Irregular: varied organic ascending tiers
      const bThickStart = effR * (isAncient ? (0.52 - heightT * 0.10) : isTall ? (0.42 + (isDom ? 0.10 : 0.0)) : (0.36 + (1.0 - heightT) * 0.12));
      const bThickEnd = bThickStart * (isTall ? (0.21 + rng() * 0.06) : (0.28 + rng() * 0.08));

      let yBase, yMid2, yTip;
      if (isAncient) {
        const elbowArch = 0.055 * Math.sin(b * 2.15 + seed);
        yBase = bLen * (0.15 + heightT * 0.16 + Math.max(0.0, elbowArch)) * crownHeightMul;
        yMid2 = yBase + bLen * (0.16 + heightT * 0.14 + elbowArch * 0.6) * crownHeightMul;
        yTip  = yMid2 + bLen * (0.22 + rng() * 0.08) * crownHeightMul;
      } else if (isTall) {
        const tallArch = 0.085 * Math.sin(b * 2.35 + seed);
        yBase = bLen * (0.19 + heightT * 0.13 + Math.max(0.0, tallArch)) * crownHeightMul;
        yMid2 = yBase + bLen * (0.29 + rng() * 0.07 - tallArch * 0.45) * crownHeightMul;
        yTip  = yMid2 + bLen * (0.13 + rng() * 0.07 + Math.abs(tallArch) * 0.35) * crownHeightMul;
      } else {
        const tierLift = (b % 2 === 0 ? 0.14 : 0.24) + heightT * 0.14;
        yBase = bLen * tierLift * crownHeightMul;
        yMid2 = yBase + bLen * (0.15 + rng() * 0.08) * crownHeightMul;
        yTip  = yMid2 + bLen * (0.16 + rng() * 0.07) * crownHeightMul;
      }

      const pStart = pAttach.clone().addScaledVector(tAttach, -effR * 0.16);
      const mid1Reach = isTall ? 0.30 : 0.34;
      const mid2Reach = isTall ? 0.66 : 0.68;
      const pMid1 = pAttach.clone().add(new THREE.Vector3(
        dirX * bLen * mid1Reach + perpX * bLen * swaySign * (isTall ? 0.84 : 0.72),
        yBase,
        dirZ * bLen * mid1Reach + perpZ * bLen * swaySign * (isTall ? 0.84 : 0.72)
      ));
      const pMid2 = pAttach.clone().add(new THREE.Vector3(
        dirX * bLen * mid2Reach - perpX * bLen * swaySign * (isAncient ? 0.38 : isTall ? 0.56 : 0.42),
        yMid2,
        dirZ * bLen * mid2Reach - perpZ * bLen * swaySign * (isAncient ? 0.38 : isTall ? 0.56 : 0.42)
      ));
      const pTip  = pAttach.clone().add(new THREE.Vector3(
        dirX * bLen + perpX * bLen * swaySign * (isTall ? 0.32 : 0.45),
        yTip,
        dirZ * bLen + perpZ * bLen * swaySign * (isTall ? 0.32 : 0.45)
      ));

      const boughVOffset = trunkLen * bt;
      const { curve: boughCurve, endLen: boughEndLen } = pushOrganicSplineLimb(
        tPos, tNor, tUv, tLocalY, tIdx,
        [pStart, pMid1, pMid2, pTip],
        bThickStart, bThickEnd,
        isFar ? 5 : isHero ? 8 : 7,
        isFar ? 5 : isHero ? 7 : 6,
        { collarFlare: isAncient ? 1.32 : 1.22, seed: seed + b * 1.9, vOffset: boughVOffset, groundY }
      );

      if (!isFar) {
        const subT = 0.42 + rng() * 0.18;
        const subOrigin = boughCurve.getPoint(subT);
        const subTan = boughCurve.getTangent(subT);
        const sYaw = bYaw + (b % 2 === 0 ? 0.50 : -0.50) + (rng() - 0.5) * 0.22;
        const sLen = bLen * (isAncient ? (0.48 + rng() * 0.16) : (0.42 + rng() * 0.18));
        const sDirX = Math.sin(sYaw), sDirZ = Math.cos(sYaw);
        const sMid = subOrigin.clone()
          .addScaledVector(subTan, sLen * 0.32)
          .add(new THREE.Vector3(sDirX * sLen * 0.24, sLen * (isAncient ? 0.14 : 0.20) * crownHeightMul, sDirZ * sLen * 0.24));
        const sTip = subOrigin.clone().add(new THREE.Vector3(sDirX * sLen, sLen * (isAncient ? 0.36 : 0.52) * crownHeightMul, sDirZ * sLen));
        const subVOffset = boughVOffset + (boughEndLen - boughVOffset) * subT;
        pushOrganicSplineLimb(
          tPos, tNor, tUv, tLocalY, tIdx,
          [subOrigin, sMid, sTip],
          bThickStart * 0.54, bThickEnd * 0.58,
          6, isHero ? 6 : 5,
          { collarFlare: 1.18, seed: seed + b * 3.7, vOffset: subVOffset, groundY }
        );

        canopySlots.push({
          x: sTip.x, y: sTip.y + 0.16, z: sTip.z,
          scale: effCrownR * (isAncient ? 0.50 : 0.46) * (0.86 + rng() * 0.26),
          autumnMix, treeHue, treeVal,
          crownRadNorm: 0.72 + rng() * 0.24,
          sunBias: Math.max(0.18, Math.min(1.0, 0.58 - Math.sin(sYaw) * 0.26 + Math.cos(sYaw) * 0.22)),
        });
      }

      canopySlots.push({
        x: pTip.x, y: pTip.y + 0.18, z: pTip.z,
        scale: effCrownR * (isAncient ? 0.56 : isHero ? 0.52 : 0.56) * (0.86 + rng() * 0.26),
        autumnMix, treeHue, treeVal,
        crownRadNorm: 0.80 + rng() * 0.20,
        sunBias: Math.max(0.15, Math.min(1.0, 0.60 - dirX * 0.28 + dirZ * 0.22)),
      });
    }

    // Interior branch-cavity clusters
    const apex = trunkCurve.getPoint(1.0);
    const midPuffs = isHero ? 4 : 3;
    for (let m = 0; m < midPuffs; m++) {
      const ang = (m / midPuffs) * Math.PI * 2.0 + seed * 1.3 + 0.42;
      const rad = effCrownR * (isAncient ? (0.28 + rng() * 0.26) : (0.18 + rng() * 0.24));
      const py = apex.y + effCrownR * (isFar ? (0.10 + rng() * 0.24) : isAncient ? (0.14 + rng() * 0.20) : (0.18 + rng() * 0.24)) * crownHeightMul;
      canopySlots.push({
        x: apex.x + Math.cos(ang) * rad,
        y: py,
        z: apex.z + Math.sin(ang) * rad,
        scale: effCrownR * (isFar ? 0.64 : 0.54) * (0.88 + rng() * 0.24),
        autumnMix, treeHue, treeVal,
        crownRadNorm: 0.22 + rng() * 0.24,
        sunBias: Math.max(0.18, Math.min(1.0, 0.52 - Math.cos(ang) * 0.24 + Math.sin(ang) * 0.18)),
      });
    }

    // Rounded, billowing upper Quercus robur crown domes (+~20% upper-crown fullness, zero flat savanna tops!)
    const crownCenterY = apex.y + effCrownR * (isAncient ? 0.48 : isTall ? 0.56 : 0.50) * crownHeightMul;
    const crownPuffs = isFar ? 6 : 8;
    const crownOffX = isTall ? (tarnDirX * effCrownR * 0.26) : ((rng() - 0.5) * effCrownR * 0.22);
    const crownOffZ = isTall ? (tarnDirZ * effCrownR * 0.26) : ((rng() - 0.5) * effCrownR * 0.22);
    for (let k = 0; k < crownPuffs; k++) {
      const isTopDome = k < 2;
      const ang = (k / crownPuffs) * Math.PI * 2.0 + seed + (rng() - 0.5) * 0.42;
      const rad = k === 0
        ? effCrownR * (isAncient ? 0.14 : 0.10)
        : k === 1
          ? effCrownR * (isAncient ? 0.28 : 0.22)
          : effCrownR * (isAncient ? (0.38 + rng() * 0.30) : (0.26 + rng() * 0.28));
      const lift = (k === 0
        ? effCrownR * (isAncient ? 0.52 : 0.58)
        : k === 1
          ? effCrownR * (isAncient ? 0.40 : 0.44)
          : (0.04 + rng() * 0.36) * effCrownR) * crownHeightMul;
      const px = apex.x + crownOffX + Math.cos(ang) * rad;
      const py = crownCenterY + lift;
      const pz = apex.z + crownOffZ + Math.sin(ang) * rad;
      canopySlots.push({
        x: px, y: py, z: pz,
        scale: effCrownR * (isTopDome ? 0.64 : 0.55) * (0.88 + rng() * 0.22),
        autumnMix, treeHue, treeVal,
        crownRadNorm: isTopDome ? 0.96 : (0.72 + rng() * 0.26),
        sunBias: isTopDome ? 0.96 : Math.max(0.24, Math.min(1.0, 0.66 + (py - crownCenterY) * 0.28 - Math.cos(ang) * 0.24)),
      });
    }
  }

  for (const s of MEADOW_TREE_SPECS) addMeadowOak(s);

  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  trunkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(tNor, 3));
  trunkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
  trunkGeo.setAttribute('aLocalY', new THREE.Float32BufferAttribute(tLocalY, 1));
  trunkGeo.setIndex(tIdx);
  trunkGeo.computeVertexNormals();

  // Real-data weathered warm grey-brown English oak bark with crisp 3D cylindrical curvature & furrowed relief
  const barkMat = isMobileTree
    ? new THREE.MeshLambertMaterial({
        map: REAL_SCANS.barkDiff,
        color: new THREE.Color('#dfd4c6'),
      })
    : new THREE.MeshStandardMaterial({
        map: REAL_SCANS.barkDiff,
        normalMap: REAL_SCANS.barkNor,
        roughnessMap: REAL_SCANS.barkRough,
        normalScale: new THREE.Vector2(2.25, 2.25),
        color: new THREE.Color('#dfd4c6'),
        roughness: 1.0,
        metalness: 0.0,
      });
  const hazeColor = new THREE.Color('#b8d8f0');
  barkMat.customProgramCacheKey = () => `meadow-bark-oak-v20-daytime-${isMobileTree ? 'm' : 'd'}`;
  barkMat.onBeforeCompile = (shader) => {
    shader.uniforms.uHazeColor = { value: hazeColor };
    shader.uniforms.uSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudTime = CLOUD_SHADOW_UNIFORMS.uTime;
    shader.uniforms.uCloudSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudCover = CLOUD_SHADOW_UNIFORMS.uCloudCover;
    shader.uniforms.uInReflPass = MOBILE_GRADE_UNIFORMS.uInReflPass;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLocalY;\nvarying vec3 vBarkWorldPos;\nvarying vec3 vBarkWorldNorm;\nvarying float vBarkLocalY;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBarkWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvBarkWorldNorm = normalize(mat3(modelMatrix) * objectNormal);\nvBarkLocalY = aLocalY;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uHazeColor;\nuniform vec3 uSunDir;\nuniform float uInReflPass;\nvarying vec3 vBarkWorldPos;\nvarying vec3 vBarkWorldNorm;\nvarying float vBarkLocalY;\n${isMobileTree ? CLOUD_SHADOW_GLSL_MOBILE : CLOUD_SHADOW_GLSL}\n${isMobileTree ? MOBILE_FILMIC_GRADE_GLSL : ''}`)
      .replace('#include <roughnessmap_fragment>', isMobileTree ? '#include <roughnessmap_fragment>' : /* glsl */ `
        #include <roughnessmap_fragment>
        float sunFaceBarkR = clamp(dot(normalize(vBarkWorldNorm), normalize(uSunDir)), 0.0, 1.0);
        roughnessFactor = clamp(mix(0.96, 0.80, sunFaceBarkR) * mix(0.90, 1.05, roughnessFactor), 0.80, 0.96);
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        float cSh = getVolumetricCloudShadow(vBarkWorldPos);
        vec3 bN = normalize(vBarkWorldNorm);
        vec3 bV = normalize(cameraPosition - vBarkWorldPos);
        vec3 sunD = normalize(uSunDir);

        // Ground-anchored dark mossy/AO root collar (0.0-0.75m strong root contact AO + soft mossy base tint)
        float baseRootAO = smoothstep(0.0, 0.75, vBarkLocalY);
        float rootCollar = smoothstep(0.0, 0.95, vBarkLocalY);
        float mossNoise = csNoise(vBarkWorldPos.xz * 1.8 + vec2(0.0, vBarkLocalY * 1.6));
        float upMoss = smoothstep(0.42, 0.84, bN.y) * smoothstep(0.38, 0.78, mossNoise) * 0.26;
        float mossMask = clamp((1.0 - rootCollar) * (0.58 + 0.42 * smoothstep(0.28, 0.72, mossNoise)) + upMoss, 0.0, 1.0);

        // Lifted weathered warm grey-brown oak bark (matched to water2_desktop_hero.jpg, zero black trunk silhouettes!)
        float barkLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        float fissureContrast = smoothstep(0.04, 0.44, barkLuma);
        vec3 fissureCol = vec3(0.068, 0.056, 0.046);
        vec3 taupeRidge = mix(vec3(0.275, 0.222, 0.174), vec3(0.465, 0.392, 0.312), smoothstep(0.12, 0.56, barkLuma));
        vec3 barkBase = mix(fissureCol, mix(diffuseColor.rgb * vec3(1.18, 1.06, 0.94), taupeRidge, 0.56), fissureContrast);
        barkBase = mix(barkBase, vec3(0.052, 0.078, 0.030), mossMask * 0.52);
        barkBase *= mix(0.54, 1.0, baseRootAO) * mix(0.84, 1.0, rootCollar);
        diffuseColor.rgb = barkBase * mix(vec3(0.82, 0.88, 0.94), vec3(1.0), cSh);

        // Sunlit furrowed ridge lift + warm-grey sky fill + subtle azure rim-light + warm olive meadow bounce
        float skyBounce = clamp(bN.y * 0.5 + 0.5, 0.0, 1.0);
        float barkWrap = max(dot(bN, sunD) * 0.65 + 0.35, 0.0);
        float rimN = 1.0 - max(dot(bN, bV), 0.0);
        vec3 skyRim = vec3(0.18, 0.26, 0.36) * (rimN * rimN * rimN) * (0.45 + 0.55 * skyBounce);
        vec3 meadowBounce = max(-bN.y, 0.0) * vec3(0.08, 0.11, 0.04);
        vec3 skyFill = mix(vec3(0.28, 0.28, 0.28), vec3(0.38, 0.39, 0.40), skyBounce);
        vec3 sunLift = vec3(0.56, 0.48, 0.38) * (barkWrap * barkWrap) * mix(0.82, 1.32, fissureContrast) * cSh * mix(0.75, 1.0, rootCollar);
        totalEmissiveRadiance += diffuseColor.rgb * (skyFill + meadowBounce + sunLift + skyRim);
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = length(cameraPosition - vBarkWorldPos);
        float aerial = smoothstep(56.0, 165.0, dist) * 0.52;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, aerial);
      `)
      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
        ${isMobileTree ? 'if (uInReflPass < 0.5) { gl_FragColor.rgb = applyMobileFilmicGrade(gl_FragColor.rgb); }' : ''}
      `);
  };

  const trunkMesh = new THREE.Mesh(trunkGeo, barkMat);
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  trunkMesh.matrixAutoUpdate = false;
  trunkMesh.updateMatrix();
  group.add(trunkMesh);

  const leafTex = createMeadowCanopyTexture(isMobileTree);
  const clusterGeo = build3DLeafClusterGeo();
  const canopyMat = isMobileTree
    ? new THREE.MeshLambertMaterial({
        map: leafTex,
        alphaTest: 0.36,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshStandardMaterial({
        map: leafTex,
        normalMap: REAL_SCANS.realLeavesNor,
        normalScale: new THREE.Vector2(0.62, 0.62),
        alphaTest: 0.42,
        roughness: 0.86,
        metalness: 0.0,
        envMapIntensity: 0.24,
        side: THREE.DoubleSide,
      });

  canopyMat.customProgramCacheKey = () => `meadow-canopy-oak-v28-daytime-bb-${isMobileTree ? 'm' : 'd'}`;
  canopyMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudTime = CLOUD_SHADOW_UNIFORMS.uTime;
    shader.uniforms.uCloudSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudCover = CLOUD_SHADOW_UNIFORMS.uCloudCover;
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindAmp = windUniforms.uWindAmp;
    shader.uniforms.uHazeColor = { value: hazeColor };
    shader.uniforms.uRealLeavesDiff = { value: REAL_SCANS.realLeavesDiff };
    shader.uniforms.uInReflPass = MOBILE_GRADE_UNIFORMS.uInReflPass;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aCrownRadNorm;\nuniform float uTime;\nuniform float uWindAmp;\nuniform vec3 uSunDir;\nvarying vec3 vCanWorldPos;\nvarying vec3 vCanWorldNorm;\nvarying vec3 vCanLocalPos;\nvarying float vCrownRadNorm;\nvarying float vCanCloudShadow;\nvarying float vNearDissolve;\n${isMobileTree ? 'varying vec3 vMobileBacklitSSS;\nvarying float vMobileRimDot;\nvarying float vMobileMipBoost;\n' : ''}${isMobileTree ? CLOUD_SHADOW_GLSL_MOBILE : CLOUD_SHADOW_GLSL}`)
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vCanLocalPos = vec3(position.x * 1.12, position.y * 1.12, 0.36);
        vCrownRadNorm = aCrownRadNorm;
        vec3 instOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float instScaleX = length(instanceMatrix[0].xyz);
        float instScaleY = length(instanceMatrix[1].xyz);
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vCanCloudShadow = getVolumetricCloudShadow(instOrigin);
        float ph = dot(instOrigin.xz, vec2(0.35, 0.28));
        float amp = uWindAmp * 0.30;
        vec3 windOff = vec3(
          sin(uTime * 1.1 + ph + position.y * 0.8) * amp,
          0.0,
          cos(uTime * 0.9 + ph * 1.3 + position.x * 0.8) * amp * 0.65
        );
        vec3 bbWorldPos = instOrigin + camRight * (position.x * instScaleX) + camUp * (position.y * instScaleY) + windOff;
        vec2 qN = clamp(position.xy / 0.84, -1.0, 1.0);
        float qZ = sqrt(max(0.0, 1.0 - min(1.0, dot(qN, qN))));
        vec3 toCamVec = cameraPosition - bbWorldPos;
        float camDistV = length(toCamVec);
        vNearDissolve = smoothstep(0.8, 2.4, camDistV);
        vec3 toCamN = toCamVec / max(camDistV, 0.0001);
        vCanWorldNorm = normalize(mix(camRight * qN.x + camUp * qN.y + toCamN * qZ, vec3(0.0, 1.0, 0.0), 0.22));
        ${isMobileTree ? `float backDotV = clamp(dot(toCamN, -uSunDir), 0.0, 1.0);
        vMobileBacklitSSS = (backDotV * backDotV * backDotV) * vec3(0.62, 0.68, 0.28);
        vMobileRimDot = 1.0 - abs(dot(vCanWorldNorm, toCamN));
        vMobileMipBoost = 1.0 + clamp(log2(max(camDistV * 0.14, 1.0)), 0.0, 3.0) * 0.09;` : ''}
      `)
      .replace('#include <project_vertex>', /* glsl */ `
        vec4 mvPosition = viewMatrix * vec4(bbWorldPos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      `)
      .replace('#include <worldpos_vertex>', /* glsl */ `
        vec4 worldPosition = vec4(bbWorldPos, 1.0);
        vCanWorldPos = bbWorldPos;
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uSunDir;\nuniform vec3 uHazeColor;\nuniform float uInReflPass;\nuniform sampler2D uRealLeavesDiff;\nvarying vec3 vCanWorldPos;\nvarying vec3 vCanWorldNorm;\nvarying vec3 vCanLocalPos;\nvarying float vCrownRadNorm;\nvarying float vCanCloudShadow;\nvarying float vNearDissolve;\n${isMobileTree ? 'varying vec3 vMobileBacklitSSS;\nvarying float vMobileRimDot;\nvarying float vMobileMipBoost;\n' : ''}${isMobileTree ? MOBILE_FILMIC_GRADE_GLSL : ''}`)
      .replace('#include <map_fragment>', /* glsl */ `
        #ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          // Mipmap alpha coverage boost on BOTH desktop & mobile (vertex-hoisted on mobile for zero dFdx/dFdy/log2 fragment cost!)
          ${isMobileTree
            ? `sampledDiffuseColor.a = clamp( sampledDiffuseColor.a * vMobileMipBoost, 0.0, 1.0 );`
            : `vec2 mDx = dFdx( vMapUv * 1024.0 );
          vec2 mDy = dFdy( vMapUv * 1024.0 );
          float mipLevel = max( 0.0, 0.5 * log2( max( dot( mDx, mDx ), dot( mDy, mDy ) ) ) );
          sampledDiffuseColor.a = clamp( sampledDiffuseColor.a * ( 1.0 + mipLevel * 0.13 ), 0.0, 1.0 );`}
          // Hoisted vertex-computed near-camera dithered dissolve
          if ( vNearDissolve < 0.999 ) {
            float ignLeaf = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
            if ( vNearDissolve < ignLeaf ) discard;
          }

          diffuseColor *= sampledDiffuseColor;
        #endif
      `)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\nnormal = vec3(0.0, 0.0, 1.0);`)
      .replace('#include <roughnessmap_fragment>', isMobileTree ? '#include <roughnessmap_fragment>' : /* glsl */ `
        #include <roughnessmap_fragment>
        vec3 leafNR = normalize(vCanWorldNorm);
        float sunUpLeaf = smoothstep(0.14, 0.78, dot(leafNR, normalize(uSunDir))) * smoothstep(-0.10, 0.55, leafNR.y) * smoothstep(0.38, 0.92, vCrownRadNorm);
        roughnessFactor = mix(0.84, 0.62, sunUpLeaf);
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        ${isMobileTree ? '' : `vec3 photoMicro = texture2D(uRealLeavesDiff, vCanWorldPos.xz * 0.85 + vCanWorldPos.y * 0.45).rgb;
        float photoLuma = dot(photoMicro, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb *= mix(0.90, 1.12, clamp(photoLuma * 1.35, 0.0, 1.0));`}

        float cSh = vCanCloudShadow;
        vec3 cN = normalize(vCanWorldNorm);
        // Smooth multi-layered 3D crown-field shading unified 1:1 between desktop & mobile
        float localRad = smoothstep(0.12, 1.08, length(vCanLocalPos));
        float crownRadiusNorm = clamp(vCrownRadNorm * 0.62 + localRad * 0.38, 0.0, 1.0);
        float radAO = mix(0.52, 1.0, crownRadiusNorm);
        float topAO = mix(0.80, 1.12, smoothstep(-0.68, 0.78, vCanLocalPos.y));
        float wrapL = clamp(dot(cN, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
        float lobeRelief = mix(0.86, 1.14, smoothstep(-0.35, 0.65, vCanLocalPos.y * 0.65 + (wrapL - 0.5) * 0.75));
        float ao = radAO * topAO * lobeRelief;
        // Cohesive natural olive-green oak chlorophyll matched 1:1 with water2_desktop_hero.jpg
        diffuseColor.rgb *= vec3(1.02, 0.98, 0.90) * ao * mix(vec3(0.82, 0.89, 0.95), vec3(1.0), cSh);

        // Warm sunlit golden-olive crown highlights & lifted cool-green interior fill (zero black cavities, zero neon lime!)
        ${isMobileTree
          ? `vec3 backlitSSS = vMobileBacklitSSS * (0.48 + 0.52 * crownRadiusNorm);
        float rimDot = vMobileRimDot;`
          : `vec3 cV = normalize(cameraPosition - vCanWorldPos);
        float backDot = clamp(dot(cV, -uSunDir), 0.0, 1.0);
        vec3 backlitSSS = pow(backDot, 2.6) * vec3(0.62, 0.68, 0.28) * (0.48 + 0.52 * crownRadiusNorm);
        float rimDot = 1.0 - abs(dot(cN, cV));`}
        float sunCrown = smoothstep(0.26, 0.84, wrapL) * smoothstep(-0.18, 0.72, vCanLocalPos.y);
        float rimTrans = (rimDot * rimDot) * smoothstep(0.25, 0.85, wrapL) * crownRadiusNorm;
        float groundBounce = smoothstep(0.30, -0.75, cN.y) * 0.28;
        totalEmissiveRadiance += diffuseColor.rgb * backlitSSS * (0.60 + 0.40 * ao) * 1.40 * cSh;
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.98, 0.94, 0.50) * (sunCrown * 0.28 + rimTrans * 0.16) * ao * cSh;
        vec3 interiorChlorophyll = mix(vec3(0.10, 0.16, 0.08), vec3(0.22, 0.28, 0.12), smoothstep(0.18, 0.88, crownRadiusNorm));
        float interiorShade = 1.0 - wrapL * 0.60;
        totalEmissiveRadiance += diffuseColor.rgb * interiorChlorophyll * (0.20 + interiorShade * 0.22 + groundBounce * 0.55);
      `)
      .replace('#include <lights_fragment_end>', /* glsl */ `
        #include <lights_fragment_end>
        ${isMobileTree ? '' : `vec3 leafNS = normalize(vCanWorldNorm);
        float sunWaxy = smoothstep(0.14, 0.78, dot(leafNS, normalize(uSunDir))) * smoothstep(-0.08, 0.55, leafNS.y) * smoothstep(0.38, 0.92, vCrownRadNorm);
        reflectedLight.directSpecular *= mix(0.24, 0.62, sunWaxy);
        reflectedLight.indirectSpecular *= 0.22;`}
        float canDirLuma = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
        float canBaseLuma = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.01);
        float canShadeMask = 1.0 - smoothstep(canBaseLuma * 0.14, canBaseLuma * 0.48, canDirLuma);
        reflectedLight.indirectDiffuse *= mix(vec3(1.00, 1.00, 0.92), vec3(0.84, 0.94, 1.04), canShadeMask);
        reflectedLight.indirectDiffuse += (diffuseColor.rgb + vec3(0.016, 0.022, 0.014)) * vec3(0.085, 0.125, 0.120) * canShadeMask;
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = length(cameraPosition - vCanWorldPos);
        float aerial = smoothstep(56.0, 165.0, dist) * 0.54;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, aerial);
      `)
      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
        ${isMobileTree ? 'if (uInReflPass < 0.5) { gl_FragColor.rgb = applyMobileFilmicGrade(gl_FragColor.rgb); }' : ''}
      `);
  };

  const crownRadArr = new Float32Array(canopySlots.length);
  for (let i = 0; i < canopySlots.length; i++) {
    crownRadArr[i] = canopySlots[i].crownRadNorm !== undefined ? canopySlots[i].crownRadNorm : 0.75;
  }
  clusterGeo.setAttribute('aCrownRadNorm', new THREE.InstancedBufferAttribute(crownRadArr, 1));
  const canopyInst = new THREE.InstancedMesh(clusterGeo, canopyMat, canopySlots.length);
  canopyInst.castShadow = true;
  canopyInst.receiveShadow = false;
  canopyInst.customDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: leafTex,
    alphaTest: 0.42,
  });
  canopyInst.customDepthMaterial.customProgramCacheKey = () => `meadow-canopy-depth-bb-v1-${isMobileTree ? 'm' : 'd'}`;
  canopyInst.customDepthMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindAmp = windUniforms.uWindAmp;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform float uWindAmp;`)
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vec3 instOriginD = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float instScaleXD = length(instanceMatrix[0].xyz);
        float instScaleYD = length(instanceMatrix[1].xyz);
        vec3 camRightD = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUpD    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float phD = dot(instOriginD.xz, vec2(0.35, 0.28));
        float ampD = uWindAmp * 0.30;
        vec3 windOffD = vec3(
          sin(uTime * 1.1 + phD + position.y * 0.8) * ampD,
          0.0,
          cos(uTime * 0.9 + phD * 1.3 + position.x * 0.8) * ampD * 0.65
        );
        vec3 bbWorldPosD = instOriginD + camRightD * (position.x * instScaleXD) + camUpD * (position.y * instScaleYD) + windOffD;
      `)
      .replace('#include <project_vertex>', /* glsl */ `
        vec4 mvPosition = viewMatrix * vec4(bbWorldPosD, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      `);
  };

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  for (let i = 0; i < canopySlots.length; i++) {
    const slot = canopySlots[i];
    dummy.position.set(slot.x, slot.y, slot.z);
    dummy.rotation.set(0, 0, 0);
    const sx = slot.scale * (1.10 + rng() * 0.22);
    const sy = slot.scale * (1.06 + rng() * 0.22);
    const sz = slot.scale * (1.10 + rng() * 0.22);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    canopyInst.setMatrixAt(i, dummy.matrix);

    // Near-neutral per-tree/per-cluster hue & value variation (eliminates triple green/blue crush!)
    const w = slot.sunBias * (0.72 + 0.28 * rng());
    const th = (slot.treeHue !== undefined ? slot.treeHue : 0.5) - 0.5;
    const tv = (slot.treeVal !== undefined ? slot.treeVal : 0.0) * 0.72;
    const warmSunAcc = slot.autumnMix > 0.1 ? slot.autumnMix * 0.10 : 0.0;
    tint.setRGB(
      0.88 + w * 0.16 + warmSunAcc * 0.42,
      0.92 + w * 0.12 + warmSunAcc * 0.08,
      0.88 + (1.0 - w) * 0.08 - warmSunAcc * 0.18
    );
    tint.offsetHSL(th * 0.028, th * 0.035, tv * 0.55);
    canopyInst.setColorAt(i, tint);
  }
  canopyInst.instanceMatrix.needsUpdate = true;
  if (canopyInst.instanceColor) canopyInst.instanceColor.needsUpdate = true;
  canopyInst.matrixAutoUpdate = false;
  canopyInst.updateMatrix();
  group.add(canopyInst);

  return {
    group,
    windUniforms,
    update: (elapsed) => {
      windUniforms.uTime.value = elapsed;
    },
  };
}
