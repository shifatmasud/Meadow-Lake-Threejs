import * as THREE from 'three';
import {
  REAL_SCANS,
  getTerrainHeight,
  createRng,
  MEADOW_TREE_SPECS,
} from './assets.js';

// =========================================================================
// 1. HIGH-DETAIL 1024x1024 BOTANICAL DECIDUOUS OAK LEAF CLUSTER TEXTURE
// =========================================================================
function createMeadowCanopyTexture() {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const rng = createRng(74221);
  const half = size * 0.5;

  // Multi-order woody twigs radiating outward with fine forks
  ctx.lineCap = 'round';
  for (let t = 0; t < 18; t++) {
    const ang = (t / 18) * Math.PI * 2 + (rng() - 0.5) * 0.32;
    const len = 180 + rng() * 230;
    ctx.strokeStyle = '#523e28';
    ctx.lineWidth = 4.2 - (t % 3) * 0.7;
    const mx = half + Math.cos(ang + 0.18) * len * 0.52;
    const my = half + Math.sin(ang + 0.18) * len * 0.52;
    const ex = half + Math.cos(ang) * len;
    const ey = half + Math.sin(ang) * len;
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();

    // Fine fork twiglet
    const fAng = ang + (t % 2 === 0 ? 0.45 : -0.45);
    const fLen = len * 0.42;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx + Math.cos(fAng) * fLen, my + Math.sin(fAng) * fLen);
    ctx.stroke();
  }

  // Dense, airy clusters of detailed lobed deciduous leaves with midribs & side veins
  const sprigCenters = 44;
  for (let s = 0; s < sprigCenters; s++) {
    const sr = Math.pow(rng(), 0.60) * 335;
    const sa = (s / sprigCenters) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const sx = half + Math.cos(sa) * sr;
    const sy = half + Math.sin(sa) * sr;
    const subLeaves = 24;

    for (let i = 0; i < subLeaves; i++) {
      const lr = Math.pow(rng(), 0.56) * 112;
      const la = rng() * Math.PI * 2.0;
      const cx = sx + Math.cos(la) * lr;
      const cy = sy + Math.sin(la) * lr;
      if (Math.hypot(cx - half, cy - half) > 475) continue;

      const leafLen = 17.0 + rng() * 20.0;
      const leafWid = leafLen * (0.48 + rng() * 0.16);
      const rot = la + (rng() - 0.5) * 0.85;

      const outT = Math.min(1.0, Math.hypot(cx - half, cy - half) / 440);
      // Natural sunlit deciduous oak leaf color variation
      const R = Math.round(68 + outT * 74 + (rng() - 0.5) * 22);
      const G = Math.round(100 + outT * 76 + (rng() - 0.5) * 22);
      const B = Math.round(28 + outT * 26 + (rng() - 0.5) * 12);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);

      const grad = ctx.createLinearGradient(-leafLen * 0.45, 0, leafLen * 0.58, 0);
      grad.addColorStop(0, `rgb(${Math.max(28, R - 24)}, ${Math.max(46, G - 28)}, ${Math.max(12, B - 8)})`);
      grad.addColorStop(0.52, `rgb(${R}, ${G}, ${B})`);
      grad.addColorStop(1, `rgb(${Math.min(238, R + 38)}, ${Math.min(244, G + 36)}, ${Math.min(130, B + 16)})`);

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

      // Delicate translucent leaf midrib & lateral veins
      ctx.strokeStyle = `rgba(${Math.min(255, R + 46)}, ${Math.min(255, G + 52)}, ${Math.min(155, B + 24)}, 0.42)`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-leafLen * 0.44, 0);
      ctx.lineTo(leafLen * 0.44, 0);
      ctx.stroke();

      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// =========================================================================
// 2. TRUE 3D MULTI-CARD VOLUMETRIC LEAF CLUSTER GEOMETRY
// =========================================================================
function build3DLeafClusterGeo() {
  const positions = [], normals = [], uvs = [], indices = [];
  const rng = createRng(44113);
  const cardCount = 7;
  const golden = 2.39996323;

  for (let i = 0; i < cardCount; i++) {
    const t = i / (cardCount - 1);
    const phi = Math.acos(1.0 - 1.65 * t);
    const theta = i * golden + (rng() - 0.5) * 0.45;
    const rad = 0.20 + rng() * 0.52;
    const cx = Math.sin(phi) * Math.cos(theta) * rad * 1.24;
    const cy = Math.cos(phi) * rad * 0.84;
    const cz = Math.sin(phi) * Math.sin(theta) * rad * 1.24;

    const cardScale = 1.28 + rng() * 0.42;
    const euler = new THREE.Euler((rng() - 0.5) * 1.45, rng() * Math.PI * 2, (rng() - 0.5) * 1.45);
    const q = new THREE.Quaternion().setFromEuler(euler);

    const pts = [
      [-1, -1, 0.14], [0, -1, 0.04], [1, -1, 0.14],
      [-1,  0, 0.04], [0,  0, -0.14], [1,  0, 0.04],
      [-1,  1, 0.14], [0,  1, 0.04], [1,  1, 0.14],
    ];
    const base = positions.length / 3;
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let k = 0; k < 9; k++) {
      const px = pts[k][0] * 0.5 * cardScale;
      const py = pts[k][1] * 0.5 * cardScale;
      const pz = pts[k][2] * 0.5 * cardScale;
      v.set(px, py, pz).applyQuaternion(q);
      positions.push(cx + v.x, cy + v.y, cz + v.z);
      // Outward dome normal for soft volumetric crown lighting
      n.set(cx + v.x, cy + v.y + 0.46, cz + v.z).normalize();
      normals.push(n.x, n.y, n.z);
      uvs.push((pts[k][0] + 1) * 0.5, (pts[k][1] + 1) * 0.5);
    }
    const quads = [
      [0, 1, 4, 3], [1, 2, 5, 4],
      [3, 4, 7, 6], [4, 5, 8, 7],
    ];
    for (const [a, b, c, d] of quads) {
      indices.push(base + a, base + b, base + c, base + a, base + c, base + d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// =========================================================================
// 3. ORGANIC SPLINE TRUNK, PRIMARY BOUGHS & FORKED SECONDARY BRANCHES
// =========================================================================
function pushOrganicSplineLimb(positions, normals, uvs, indices, ctrlPts, rStart, rEnd, rings, radialSegs, opts = {}) {
  const { isTrunk = false, collarFlare = 1.0, seed = 0.0, vRepeat = 1.0 } = opts;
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

  let accumLen = 0.0;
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
    const rootEnv = isTrunk ? Math.pow(Math.max(0.0, 1.0 - t / 0.22), 2.0) : 0.0;

    for (let s = 0; s <= radialSegs; s++) {
      const u = s / radialSegs;
      const ang = u * Math.PI * 2.0;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const buttress = rootEnv * (0.34 + 0.26 * Math.sin(ang * 5.0 + seed) + 0.14 * Math.cos(ang * 3.0 - seed));
      const barkRidge = (0.05 * Math.sin(ang * 7.0 + accumLen * 0.7 + seed) + 0.025 * Math.cos(ang * 11.0 - accumLen)) * (1.0 - t * 0.45);
      const localRad = rad * (1.0 + buttress + barkRidge);

      const nx = norm.x * ca + binorm.x * sa;
      const ny = norm.y * ca + binorm.y * sa;
      const nz = norm.z * ca + binorm.z * sa;

      positions.push(p.x + nx * localRad, p.y + ny * localRad, p.z + nz * localRad);
      normals.push(nx, ny, nz);
      uvs.push(u * 2.6, accumLen * 0.72 * vRepeat);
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
  return { curve, sampled };
}

// =========================================================================
// 4. HIGH-DETAIL MEADOW DECIDUOUS OAKS (MULTI-ORDER BRANCHING + CANOPIES)
// =========================================================================
export function createMeadowTrees(sunDir) {
  const group = new THREE.Group();
  const rng = createRng(52891);

  const windUniforms = {
    uTime: { value: 0.0 },
    uWindAmp: { value: 0.12 },
  };

  const tPos = [], tNor = [], tUv = [], tIdx = [];
  const canopySlots = [];

  function addMeadowOak(spec) {
    const { x, z, h, r, crownR, leanX = 0, leanZ = 0, isHero = false, isFar = false, autumnMix = 0.0 } = spec;
    const groundY = getTerrainHeight(x, z) - 0.55;
    const seed = x * 1.43 + z * 0.87;

    const trunkTopH = h * (0.56 + rng() * 0.08);
    const trunkCtrl = [
      new THREE.Vector3(x, groundY, z),
      new THREE.Vector3(x + leanX * 0.30 + Math.sin(seed) * 0.08, groundY + trunkTopH * 0.34, z + leanZ * 0.30),
      new THREE.Vector3(x + leanX * 0.68 - Math.cos(seed) * 0.12, groundY + trunkTopH * 0.70, z + leanZ * 0.68),
      new THREE.Vector3(x + leanX, groundY + trunkTopH, z + leanZ),
    ];

    const trunkRings = isFar ? 4 : isHero ? 9 : 6;
    const trunkRadSegs = isFar ? 5 : isHero ? 9 : 6;
    const { curve: trunkCurve } = pushOrganicSplineLimb(
      tPos, tNor, tUv, tIdx,
      trunkCtrl, r, r * 0.36, trunkRings, trunkRadSegs,
      { isTrunk: true, seed, vRepeat: isFar ? 0.7 : 1.15 }
    );

    // Primary spreading boughs + forked secondary sub-branches on hero/midground trees
    const boughCount = isFar ? 3 : isHero ? 6 : 4;
    for (let b = 0; b < boughCount; b++) {
      const bt = 0.50 + (b / Math.max(1, boughCount - 1)) * 0.44;
      const pAttach = trunkCurve.getPoint(bt);
      const tAttach = trunkCurve.getTangent(bt);
      const bYaw = (b / boughCount) * Math.PI * 2.0 + seed * 0.7 + (rng() - 0.5) * 0.45;
      const dirX = Math.sin(bYaw), dirZ = Math.cos(bYaw);
      const bLen = crownR * (0.72 + rng() * 0.32);

      const pStart = pAttach.clone().addScaledVector(tAttach, -r * 0.25);
      const pMid1 = pAttach.clone().add(new THREE.Vector3(dirX * bLen * 0.36, bLen * (0.24 + rng() * 0.12), dirZ * bLen * 0.36));
      const pMid2 = pAttach.clone().add(new THREE.Vector3(dirX * bLen * 0.70 + (rng() - 0.5) * 0.22, bLen * (0.42 + rng() * 0.16), dirZ * bLen * 0.70 + (rng() - 0.5) * 0.22));
      const pTip  = pAttach.clone().add(new THREE.Vector3(dirX * bLen, bLen * (0.52 + rng() * 0.22), dirZ * bLen));

      const { curve: boughCurve } = pushOrganicSplineLimb(
        tPos, tNor, tUv, tIdx,
        [pStart, pMid1, pMid2, pTip],
        r * 0.44, r * 0.10,
        isFar ? 3 : 6, isFar ? 4 : 5,
        { collarFlare: 1.28, seed: seed + b * 1.9, vRepeat: 0.90 }
      );

      // Forked secondary branchlet on hero & midground trees so real limbs peek through the crown!
      if (!isFar) {
        const subOrigin = boughCurve.getPoint(0.48 + rng() * 0.14);
        const sYaw = bYaw + (b % 2 === 0 ? 0.65 : -0.65) + (rng() - 0.5) * 0.30;
        const sLen = bLen * (0.48 + rng() * 0.22);
        const sMid = subOrigin.clone().add(new THREE.Vector3(Math.sin(sYaw) * sLen * 0.52, sLen * 0.36, Math.cos(sYaw) * sLen * 0.52));
        const sTip = subOrigin.clone().add(new THREE.Vector3(Math.sin(sYaw) * sLen, sLen * 0.56, Math.cos(sYaw) * sLen));
        pushOrganicSplineLimb(
          tPos, tNor, tUv, tIdx,
          [subOrigin, sMid, sTip],
          r * 0.22, r * 0.055,
          4, 4,
          { collarFlare: 1.22, seed: seed + b * 3.7, vRepeat: 0.75 }
        );

        canopySlots.push({
          x: sTip.x, y: sTip.y + 0.12, z: sTip.z,
          scale: crownR * 0.50 * (0.88 + rng() * 0.26),
          autumnMix,
          sunBias: Math.max(0.18, Math.min(1.0, 0.58 - Math.sin(sYaw) * 0.26 + Math.cos(sYaw) * 0.22)),
        });
      }

      canopySlots.push({
        x: pTip.x, y: pTip.y + 0.14, z: pTip.z,
        scale: crownR * (isHero ? 0.58 : 0.64) * (0.88 + rng() * 0.26),
        autumnMix,
        sunBias: Math.max(0.15, Math.min(1.0, 0.60 - dirX * 0.28 + dirZ * 0.22)),
      });

      if (!isFar) {
        canopySlots.push({
          x: pMid2.x, y: pMid2.y + 0.32, z: pMid2.z,
          scale: crownR * 0.52 * (0.88 + rng() * 0.24),
          autumnMix,
          sunBias: Math.max(0.15, Math.min(1.0, 0.56 - dirX * 0.20)),
        });
      }
    }

    const apex = trunkCurve.getPoint(1.0);
    const crownCenterY = apex.y + crownR * 0.50;
    const crownPuffs = isFar ? 3 : isHero ? 8 : 5;
    for (let k = 0; k < crownPuffs; k++) {
      const ang = (k / crownPuffs) * Math.PI * 2.0 + seed;
      const rad = k === 0 ? 0.0 : crownR * (0.28 + rng() * 0.36);
      const lift = k === 0 ? crownR * 0.44 : (rng() - 0.15) * crownR * 0.46;
      const px = apex.x + Math.cos(ang) * rad;
      const py = crownCenterY + lift;
      const pz = apex.z + Math.sin(ang) * rad;
      canopySlots.push({
        x: px, y: py, z: pz,
        scale: crownR * (k === 0 ? 0.68 : 0.55) * (0.88 + rng() * 0.25),
        autumnMix,
        sunBias: k === 0 ? 0.96 : Math.max(0.20, Math.min(1.0, 0.62 + (py - crownCenterY) * 0.32 - Math.cos(ang) * 0.25)),
      });
    }
  }

  for (const s of MEADOW_TREE_SPECS) addMeadowOak(s);

  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  trunkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(tNor, 3));
  trunkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
  trunkGeo.setIndex(tIdx);
  trunkGeo.computeVertexNormals();

  // Warm sunlit weathered oak bark with moss-tinted lower collar & sunlit rim light
  const barkMat = new THREE.MeshStandardMaterial({
    map: REAL_SCANS.barkDiff,
    normalMap: REAL_SCANS.barkNor,
    normalScale: new THREE.Vector2(1.9, 1.9),
    color: new THREE.Color('#bda080'),
    roughness: 0.88,
    metalness: 0.0,
  });
  const hazeColor = new THREE.Color('#a4c2d8');
  barkMat.customProgramCacheKey = () => 'meadow-bark-v3';
  barkMat.onBeforeCompile = (shader) => {
    shader.uniforms.uHazeColor = { value: hazeColor };
    shader.uniforms.uSunDir = { value: sunDir.clone() };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBarkWorldPos;\nvarying vec3 vBarkWorldNorm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBarkWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvBarkWorldNorm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uHazeColor;\nuniform vec3 uSunDir;\nvarying vec3 vBarkWorldPos;\nvarying vec3 vBarkWorldNorm;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        vec3 bN = normalize(vBarkWorldNorm);
        vec3 bV = normalize(cameraPosition - vBarkWorldPos);
        float sunWrap = clamp(dot(bN, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
        float rim = pow(1.0 - max(dot(bN, bV), 0.0), 2.4) * smoothstep(0.30, 0.95, sunWrap);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.46, 0.40, 0.30);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.95, 0.84, 0.58) * rim * 0.45;
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = length(cameraPosition - vBarkWorldPos);
        float aerial = smoothstep(46.0, 150.0, dist) * 0.72;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, aerial);
      `);
  };

  const trunkMesh = new THREE.Mesh(trunkGeo, barkMat);
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  trunkMesh.matrixAutoUpdate = false;
  trunkMesh.updateMatrix();
  group.add(trunkMesh);

  const leafTex = createMeadowCanopyTexture();
  const clusterGeo = build3DLeafClusterGeo();
  const canopyMat = new THREE.MeshStandardMaterial({
    map: leafTex,
    normalMap: REAL_SCANS.realLeavesNor,
    normalScale: new THREE.Vector2(0.70, 0.70),
    alphaTest: 0.45,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  canopyMat.customProgramCacheKey = () => 'meadow-canopy-v3';
  canopyMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = { value: sunDir.clone() };
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindAmp = windUniforms.uWindAmp;
    shader.uniforms.uHazeColor = { value: hazeColor };
    shader.uniforms.uRealLeavesDiff = { value: REAL_SCANS.realLeavesDiff };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWindAmp;\nvarying vec3 vCanWorldPos;\nvarying vec3 vCanWorldNorm;\nvarying vec3 vCanLocalPos;')
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vCanLocalPos = position;
        vec3 instOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float ph = dot(instOrigin.xz, vec2(0.35, 0.28));
        float amp = uWindAmp * 0.32;
        transformed.x += sin(uTime * 1.1 + ph + position.y * 0.8) * amp;
        transformed.z += cos(uTime * 0.9 + ph * 1.3 + position.x * 0.8) * amp * 0.65;
      `)
      .replace('#include <worldpos_vertex>', /* glsl */ `
        #include <worldpos_vertex>
        vCanWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vCanWorldNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir;\nuniform vec3 uHazeColor;\nuniform sampler2D uRealLeavesDiff;\nvarying vec3 vCanWorldPos;\nvarying vec3 vCanWorldNorm;\nvarying vec3 vCanLocalPos;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        vec3 photoMicro = texture2D(uRealLeavesDiff, vCanWorldPos.xz * 0.85 + vCanWorldPos.y * 0.45).rgb;
        float photoLuma = dot(photoMicro, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb *= mix(0.84, 1.18, clamp(photoLuma * 1.35, 0.0, 1.0));

        vec3 cV = normalize(cameraPosition - vCanWorldPos);
        vec3 cN = normalize(vCanWorldNorm);
        float radAO = mix(0.68, 1.10, smoothstep(0.15, 1.15, length(vCanLocalPos)));
        float topAO = mix(0.72, 1.14, smoothstep(-0.70, 0.80, vCanLocalPos.y));
        float ao = radAO * topAO;
        diffuseColor.rgb *= ao;

        float wrapL = clamp(dot(cN, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
        float backL = pow(clamp(dot(cV, -uSunDir), 0.0, 1.0), 2.5) * smoothstep(0.12, 0.90, wrapL);
        float groundBounce = smoothstep(0.30, -0.75, cN.y) * 0.24;
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.72, 0.84, 0.28) * min(backL * 0.26, 0.18) * ao;
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.46, 0.56, 0.22) * (0.20 + groundBounce);
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = length(cameraPosition - vCanWorldPos);
        float aerial = smoothstep(46.0, 150.0, dist) * 0.72;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, aerial);
      `);
  };

  const canopyInst = new THREE.InstancedMesh(clusterGeo, canopyMat, canopySlots.length);
  canopyInst.castShadow = true;
  canopyInst.receiveShadow = true;
  canopyInst.customDepthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: leafTex,
    alphaTest: 0.45,
  });

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  for (let i = 0; i < canopySlots.length; i++) {
    const slot = canopySlots[i];
    dummy.position.set(slot.x, slot.y, slot.z);
    dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.4);
    const sx = slot.scale * (0.94 + rng() * 0.22);
    const sy = slot.scale * (0.82 + rng() * 0.20);
    const sz = slot.scale * (0.94 + rng() * 0.22);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    canopyInst.setMatrixAt(i, dummy.matrix);

    const w = slot.sunBias * (0.65 + 0.35 * rng());
    if (slot.autumnMix > 0.1) {
      tint.setRGB(
        0.96 + slot.autumnMix * 0.30,
        0.78 + (1.0 - slot.autumnMix) * 0.22,
        0.48
      );
    } else {
      tint.setRGB(
        0.88 + w * 0.22,
        0.94 + w * 0.18,
        0.68 + (1.0 - w) * 0.10
      );
    }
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
