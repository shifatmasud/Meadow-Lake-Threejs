import * as THREE from 'three';
import {
  getTerrainHeight,
  getPondSignedDistance,
  getStreamSignedDistance,
  createRng,
  smoothstep,
  computeBakedTreeShadow,
} from './assets.js';

// =========================================================================
// 1. HIGH-DETAIL 256x256 BOTANICAL POPPY / WILDFLOWER BLOSSOM TEXTURE
// =========================================================================
function createBlossomTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5, cy = size * 0.5;
  const petals = 5;
  for (let i = 0; i < petals; i++) {
    const ang = (i / petals) * Math.PI * 2.0;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const grad = ctx.createRadialGradient(0, -34, 8, 0, -56, 72);
    grad.addColorStop(0, '#a8a8a8');
    grad.addColorStop(0.35, '#e8e8e8');
    grad.addColorStop(0.82, '#ffffff');
    grad.addColorStop(1, '#f0f0f0');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.bezierCurveTo(-52, -26, -64, -104, -10, -112);
    ctx.quadraticCurveTo(0, -104, 10, -112);
    ctx.bezierCurveTo(64, -104, 52, -26, 0, -8);
    ctx.closePath();
    ctx.fill();

    // Delicate silky radial petal veins
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.lineWidth = 1.6;
    for (let v = -2; v <= 2; v++) {
      ctx.beginPath();
      ctx.moveTo(0, -14);
      ctx.quadraticCurveTo(v * 14, -56, v * 20, -102);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Velvety dark seed pod + golden pollen anthers ring
  const cGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 26);
  cGrad.addColorStop(0, '#160f08');
  cGrad.addColorStop(0.60, '#2e1c0e');
  cGrad.addColorStop(1, 'rgba(46, 28, 14, 0)');
  ctx.fillStyle = cGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 26, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f5d25c';
  for (let a = 0; a < 14; a++) {
    const aa = (a / 14) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(aa) * 16, cy + Math.sin(aa) * 16, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// =========================================================================
// 2. HIGH-DETAIL 256x256 BOTANICAL LUPINE / LAVENDER FLOWER SPIKE TEXTURE
// =========================================================================
function createLupineSpikeTexture() {
  const w = 128, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  // Slender green flower stalk
  const stemG = ctx.createLinearGradient(0, h, 0, 20);
  stemG.addColorStop(0, '#2c4c16');
  stemG.addColorStop(1, '#588228');
  ctx.strokeStyle = stemG;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h - 2);
  ctx.lineTo(w * 0.5, 16);
  ctx.stroke();

  // Hundreds of tiny delicate matte lavender-violet florets with airy gaps along stem
  const rng = createRng(99129);
  const florets = 120;
  for (let i = 0; i < florets; i++) {
    const u = i / (florets - 1);
    const fy = h * 0.78 - u * (h * 0.70);
    const spread = (1.0 - Math.pow(u, 0.80)) * 22 + 3.5;
    const fx = w * 0.5 + (rng() - 0.5) * spread * 1.35;
    const r = (1.0 - u * 0.42) * 4.4 + 1.8;

    const R = Math.round(132 + u * 48 + (rng() - 0.5) * 22);
    const G = Math.round(96 + u * 44 + (rng() - 0.5) * 18);
    const B = Math.round(205 + u * 35);

    ctx.fillStyle = `rgb(${R}, ${G}, ${B})`;
    ctx.beginPath();
    ctx.ellipse(fx, fy, r * 1.15, r * 0.68, (rng() - 0.5) * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// =========================================================================
// 3. SHARED MEADOW WIND + SUBSURFACE SCATTERING SHADER PATCH
// =========================================================================
function attachMeadowFoliageShader(mat, sunDirVec, sssHex, sssStrength, windUniforms, cacheTag) {
  mat.customProgramCacheKey = () => `meadow-foliage-v5-${cacheTag}`;
  const hazeColor = new THREE.Color('#a4c2d8');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = { value: sunDirVec.clone() };
    shader.uniforms.uSssCol = { value: new THREE.Color(sssHex) };
    shader.uniforms.uSssAmt = { value: sssStrength };
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindAmp = windUniforms.uWindAmp;
    shader.uniforms.uHazeColor = { value: hazeColor };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWindAmp;\nvarying vec3 vFolWorldPos;\nvarying vec3 vFolWorldNorm;\nvarying float vFolH;')
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vFolH = clamp((position.y + 0.08) / 0.68, 0.0, 1.0);
        vec3 instOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float gustWave = sin(uTime * 1.45 + dot(instOrigin.xz, vec2(0.24, 0.18))) * 0.65
                       + sin(uTime * 2.35 + dot(instOrigin.xz, vec2(0.58, -0.42)) + position.x * 1.6) * 0.35;
        float bend = vFolH * vFolH;
        float amp = (0.14 + uWindAmp * 1.35) * bend;
        transformed.x += gustWave * 0.18 * amp;
        transformed.z += cos(uTime * 1.20 + dot(instOrigin.xz, vec2(0.32, 0.26))) * 0.11 * amp;
        transformed.y -= abs(gustWave) * 0.045 * amp;
      `)
      .replace('#include <worldpos_vertex>', /* glsl */ `
        #include <worldpos_vertex>
        vFolWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vFolWorldNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir;\nuniform vec3 uSssCol;\nuniform float uSssAmt;\nuniform vec3 uHazeColor;\nvarying vec3 vFolWorldPos;\nvarying vec3 vFolWorldNorm;\nvarying float vFolH;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        vec3 fV = normalize(cameraPosition - vFolWorldPos);
        vec3 fN = normalize(mix(vFolWorldNorm * (gl_FrontFacing ? 1.0 : -1.0), vec3(0.0, 1.0, 0.0), 0.72));
        float rootAO = mix(0.84, 1.14, smoothstep(0.0, 0.55, vFolH));
        diffuseColor.rgb *= rootAO;
        float wrapL = clamp(dot(fN, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
        float backL = pow(clamp(dot(fV, -uSunDir), 0.0, 1.0), 2.2) * smoothstep(0.08, 0.90, wrapL);
        float tipSheen = smoothstep(0.32, 1.0, vFolH) * wrapL * 0.30;
        totalEmissiveRadiance += uSssCol * diffuseColor.rgb * (min(backL * 0.42, 0.32) + tipSheen + 0.20) * uSssAmt * rootAO;
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = length(cameraPosition - vFolWorldPos);
        float aerial = smoothstep(48.0, 155.0, dist) * 0.72;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, aerial);
      `);
  };
}

// =========================================================================
// 4. TIER-1 HERO LONG 3D MODELED CURVY LUSH GRASS (5-SEG ARCHING BLADES)
// =========================================================================
function buildLongCurvy3DGrassGeo() {
  const positions = [], normals = [], colors = [], indices = [];
  const rng = createRng(19307);
  const colRoot = new THREE.Color('#344c1a');
  const colLow  = new THREE.Color('#5a7828');
  const colMid  = new THREE.Color('#809a34');
  const colTip  = new THREE.Color('#b6c44a');
  const tmpC = new THREE.Color();

  const bladeCount = 10;
  const segs = 4; // 9 tris/blade * 10 = 90 tris/clump
  for (let b = 0; b < bladeCount; b++) {
    const ang = (b / bladeCount) * Math.PI * 2.0 + (rng() - 0.5) * 0.52;
    const rad = Math.pow(rng(), 0.62) * 0.42;
    const bx = Math.cos(ang) * rad;
    const bz = Math.sin(ang) * rad;

    const yaw = ang + (rng() - 0.5) * 1.15;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const rx = -dz, rz = dx;

    const len = 0.78 + rng() * 0.58;
    const w0  = 0.012 + rng() * 0.007;
    const archReach = len * (0.42 + rng() * 0.36);
    const droopDrop = len * (0.18 + rng() * 0.22);
    const twistAmt  = (rng() - 0.5) * 0.55;

    const base = positions.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const reach = archReach * Math.pow(t, 1.55);
      const y = -0.08 + len * Math.sin(t * Math.PI * 0.62) - droopDrop * Math.pow(t, 2.4);

      const tw = twistAmt * t;
      const ct = Math.cos(tw), st = Math.sin(tw);
      const sideX = rx * ct + dx * st;
      const sideZ = rz * ct + dz * st;

      const cx = bx + dx * reach;
      const cz = bz + dz * reach;
      const widthEnv = (1.0 - Math.pow(t, 1.35)) * (0.92 + 0.18 * Math.sin(t * Math.PI));
      const hw = w0 * Math.max(0.06, widthEnv);

      const ty = len * 0.62 * Math.PI * Math.cos(t * Math.PI * 0.62) - droopDrop * 2.4 * Math.pow(Math.max(t, 0.01), 1.4);
      const tr = archReach * 1.55 * Math.pow(Math.max(t, 0.01), 0.55);
      let nx = -dx * ty * 0.35 + dx * 0.22;
      let ny = Math.max(0.35, tr * 0.85 + 0.75);
      let nz = -dz * ty * 0.35 + dz * 0.22;
      const nl = Math.hypot(nx, ny, nz);
      nx /= nl; ny /= nl; nz /= nl;

      if (t < 0.35) tmpC.copy(colRoot).lerp(colLow, t / 0.35);
      else if (t < 0.72) tmpC.copy(colLow).lerp(colMid, (t - 0.35) / 0.37);
      else tmpC.copy(colMid).lerp(colTip, (t - 0.72) / 0.28);

      if (s < segs) {
        const edgeTilt = 0.22;
        positions.push(
          cx - sideX * hw, y, cz - sideZ * hw,
          cx + sideX * hw, y, cz + sideZ * hw
        );
        normals.push(
          nx - sideX * edgeTilt, ny, nz - sideZ * edgeTilt,
          nx + sideX * edgeTilt, ny, nz + sideZ * edgeTilt
        );
        colors.push(tmpC.r, tmpC.g, tmpC.b, tmpC.r, tmpC.g, tmpC.b);
      } else {
        positions.push(cx, y, cz);
        normals.push(nx, ny, nz);
        colors.push(tmpC.r, tmpC.g, tmpC.b);
      }
    }

    for (let s = 0; s < segs - 1; s++) {
      const r0 = base + s * 2;
      const r1 = base + (s + 1) * 2;
      indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    }
    const lastPair = base + (segs - 1) * 2;
    const tipIdx = base + segs * 2;
    indices.push(lastPair, lastPair + 1, tipIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

// =========================================================================
// 5. TIER-2 FAR & MIDGROUND HILLSIDE CURVY GRASS CARPET GEOMETRY (LOD)
// =========================================================================
// Lean 5-blade arched 3D tuft (15 tris/clump) allowing 3,600+ GPU instances
// to blanket every rolling hill and far meadow slope within 250k budget!
function buildHillsideGrassLodGeo() {
  const positions = [], normals = [], colors = [], indices = [];
  const rng = createRng(33409);
  const colRoot = new THREE.Color('#7a8e36');
  const colMid  = new THREE.Color('#94a43e');
  const colTip  = new THREE.Color('#b8c250');
  const tmpC = new THREE.Color();

  const bladeCount = 5;
  for (let b = 0; b < bladeCount; b++) {
    const ang = (b / bladeCount) * Math.PI * 2.0 + (rng() - 0.5) * 0.55;
    const rad = 0.14 + rng() * 0.45;
    const bx = Math.cos(ang) * rad;
    const bz = Math.sin(ang) * rad;
    const yaw = ang + (rng() - 0.5) * 1.1;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const rx = -dz, rz = dx;

    const h = 0.22 + rng() * 0.20;
    const hw = 0.036 + rng() * 0.018;
    const arch = 0.14 + rng() * 0.14;

    const base = positions.length / 3;
    // 2-segment curved blade (1 quad + 1 tip tri = 3 tris)
    const pts = [
      { t: 0.0, y: -0.10, r: 0.0, w: hw },
      { t: 0.52, y: h * 0.56, r: arch * 0.38, w: hw * 0.62 },
      { t: 1.0, y: h * 0.92, r: arch, w: 0.0 },
    ];
    for (let s = 0; s < 3; s++) {
      const p = pts[s];
      const cx = bx + dx * p.r;
      const cz = bz + dz * p.r;
      if (s === 0) tmpC.copy(colRoot);
      else if (s === 1) tmpC.copy(colMid);
      else tmpC.copy(colTip);
      if (s < 2) {
        positions.push(cx - rx * p.w, p.y, cz - rz * p.w, cx + rx * p.w, p.y, cz + rz * p.w);
        normals.push(0, 1, 0, 0, 1, 0);
        colors.push(tmpC.r, tmpC.g, tmpC.b, tmpC.r, tmpC.g, tmpC.b);
      } else {
        positions.push(cx, p.y, cz);
        normals.push(0, 1, 0);
        colors.push(tmpC.r, tmpC.g, tmpC.b);
      }
    }
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

// =========================================================================
// 6. HIGH-DETAIL 3D CUPPED POPPIES & BUTTERCUPS WITH ROOTED STEMS
// =========================================================================
function build3DPoppyClusterGeo() {
  const positions = [], normals = [], uvs = [], indices = [];
  const rng = createRng(88421);

  const heads = 4;
  for (let s = 0; s < heads; s++) {
    const yaw = (s / heads) * Math.PI * 2.0 + rng() * 0.8;
    const dist = 0.06 + rng() * 0.25;
    const h = 0.44 + rng() * 0.34;
    const bx = Math.sin(yaw) * dist * 0.35;
    const bz = Math.cos(yaw) * dist * 0.35;
    const tx = Math.sin(yaw) * dist;
    const tz = Math.cos(yaw) * dist;

    // Slender rooted green stem connecting blossom head to meadow soil (UV in dark center)
    const sb = positions.length / 3;
    positions.push(
      bx - 0.009, -0.08, bz,
      bx + 0.009, -0.08, bz,
      tx, h - 0.01, tz
    );
    normals.push(0, 0.5, 0.86, 0, 0.5, 0.86, 0, 0.5, 0.86);
    uvs.push(0.50, 0.50, 0.50, 0.50, 0.50, 0.50);
    indices.push(sb, sb + 1, sb + 2);

    // Cupped 3x3 curved 3D blossom bowl
    const rad = 0.078 + rng() * 0.026;
    const tiltX = (rng() - 0.5) * 0.42;
    const tiltZ = (rng() - 0.5) * 0.42;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, rng() * Math.PI * 2, tiltZ));
    const v = new THREE.Vector3();
    const base = positions.length / 3;

    const pts = [
      [-1, 0.30, -1], [0, 0.14, -1], [1, 0.30, -1],
      [-1, 0.14,  0], [0, -0.04, 0], [1, 0.14,  0],
      [-1, 0.30,  1], [0, 0.14,  1], [1, 0.30,  1],
    ];
    for (let k = 0; k < 9; k++) {
      v.set(pts[k][0] * rad, pts[k][1] * rad, pts[k][2] * rad).applyQuaternion(q);
      positions.push(tx + v.x, h + v.y, tz + v.z);
      normals.push(0, 1, 0);
      uvs.push((pts[k][0] + 1) * 0.5, (pts[k][2] + 1) * 0.5);
    }
    const quads = [[0, 1, 4, 3], [1, 2, 5, 4], [3, 4, 7, 6], [4, 5, 8, 7]];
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
// 7. HIGH-DETAIL 3D BOTANICAL LUPINE SPIKE GEOMETRY (CROSSED CURVED CARDS)
// =========================================================================
function build3DLupineSpikeGeo() {
  const positions = [], normals = [], uvs = [], indices = [];
  const rng = createRng(61209);

  const stalks = 2;
  for (let st = 0; st < stalks; st++) {
    const ox = st === 0 ? 0.0 : (rng() - 0.5) * 0.16;
    const oz = st === 0 ? 0.0 : (rng() - 0.5) * 0.16;
    const h = (st === 0 ? 0.94 : 0.72) + rng() * 0.18;
    const hw = 0.14;

    // Crossed 3D planes (rotated 60 deg apart) so lupine spike is lush from every angle
    for (let p = 0; p < 2; p++) {
      const ang = p * (Math.PI * 0.5) + st * 0.6;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const base = positions.length / 3;
      positions.push(
        ox - ca * hw, -0.06, oz - sa * hw,
        ox + ca * hw, -0.06, oz + sa * hw,
        ox - ca * hw, h,     oz - sa * hw,
        ox + ca * hw, h,     oz + sa * hw
      );
      normals.push(0, 0.85, 0.52, 0, 0.85, 0.52, 0, 0.85, 0.52, 0, 0.85, 0.52);
      uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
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
// 8. POPULATE FULL-VALLEY 2-TIER GPU-INSTANCED GRASS & HIGH-DETAIL FLOWERS
// =========================================================================
export function createMeadowFoliage(sunDir, windUniforms) {
  const group = new THREE.Group();
  const rng = createRng(73109);
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  // --- A. TIER-1 HERO FOREGROUND LONG 3D CURVY LUSH GRASS ---
  const grassGeo = buildLongCurvy3DGrassGeo();
  const grassMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachMeadowFoliageShader(grassMat, sunDir, '#d8ec72', 0.62, windUniforms, 'grass');

  const grassSpots = [];
  for (let i = 0; i < 1080; i++) {
    // Organic radial distribution around foreground meadow bank (zero rectangular box edge!)
    const ang = -Math.PI * 0.08 + rng() * Math.PI * 1.16;
    const rad = 1.0 + Math.pow(rng(), 0.65) * 15.5;
    const x = Math.cos(ang) * rad * 1.35;
    const z = 4.6 + Math.sin(ang) * rad * 0.96;
    if (getPondSignedDistance(x, z) < 0.42) continue;
    const y = getTerrainHeight(x, z);
    const edgeFeather = 1.0 - smoothstep(11.5, 16.5, rad);
    const nearBoost = (0.74 + 0.48 * Math.max(0, (z - 7.0) / 11.2)) * (0.52 + 0.48 * edgeFeather);
    grassSpots.push({ x, y: y - 0.08, z, s: (0.72 + rng() * 0.42) * nearBoost });
  }

  const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassSpots.length);
  grassInst.castShadow = false;
  grassInst.receiveShadow = true;
  grassSpots.forEach((g, i) => {
    dummy.position.set(g.x, g.y, g.z);
    dummy.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.14);
    dummy.scale.set(g.s * (0.90 + rng() * 0.24), g.s * (0.88 + rng() * 0.32), g.s * (0.90 + rng() * 0.24));
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
    const bakedSh = computeBakedTreeShadow(g.x, g.y + 0.15, g.z);
    // Coherent natural meadow color patches (warm dry-golden fescue, rich olive, cool shaded emerald)
    const patchN = 0.5 + 0.5 * Math.sin(g.x * 0.28 + g.z * 0.22) * Math.cos(g.x * 0.17 - g.z * 0.31);
    const dryTip = 0.5 + 0.5 * Math.sin(g.x * 0.62 - g.z * 0.48);
    const v = (0.86 + rng() * 0.24) * bakedSh;
    const warmR = 0.94 + patchN * 0.16 + dryTip * 0.08;
    const warmG = 0.98 + patchN * 0.08;
    const coolB = 0.74 + (1.0 - bakedSh) * 0.22; // cool sky-blue lift inside tree shadows!
    tint.setRGB(v * warmR, v * warmG, v * coolB);
    grassInst.setColorAt(i, tint);
  });
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  grassInst.matrixAutoUpdate = false;
  grassInst.updateMatrix();
  group.add(grassInst);

  // --- B. TIER-2 FULL-VALLEY MIDGROUND & FAR HILLSIDE GRASS CARPET ---
  // Blankets ALL rolling hills (left, right, center-back, and far ridges up to z=-48)
  // in thousands of real 3D swaying sunlit grass tufts within budget!
  const hillGrassGeo = buildHillsideGrassLodGeo();
  const hillGrassSpots = [];
  for (let i = 0; i < 4600; i++) {
    // Biased distribution covering pond perimeter, left/right hills, and distant green ridges
    const z = 7.5 - Math.pow(rng(), 0.88) * 56.0; // z in [-48.5, 7.5]
    const xSpan = 20.0 + Math.max(0, -z) * 0.85;
    const x = (rng() - 0.5) * 2.0 * xSpan;
    if (getPondSignedDistance(x, z) < 0.72) continue;
    if (getStreamSignedDistance(x, z) < 0.80) continue;
    // Skip dense foreground already carpeted by Tier-1 hero grass
    if (z > 5.0 && Math.abs(x) < 11.5) continue;
    const y = getTerrainHeight(x, z);
    const distScale = 0.85 + smoothstep(0.0, 44.0, Math.max(0, -z)) * 0.45;
    hillGrassSpots.push({ x, y: y - 0.08, z, s: (0.78 + rng() * 0.52) * distScale });
  }

  const hillGrassInst = new THREE.InstancedMesh(hillGrassGeo, grassMat, hillGrassSpots.length);
  hillGrassInst.castShadow = false;
  hillGrassInst.receiveShadow = false;
  hillGrassSpots.forEach((g, i) => {
    dummy.position.set(g.x, g.y, g.z);
    dummy.rotation.set((rng() - 0.5) * 0.16, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.16);
    dummy.scale.set(g.s * 1.18, g.s * (0.80 + rng() * 0.35), g.s * 1.18);
    dummy.updateMatrix();
    hillGrassInst.setMatrixAt(i, dummy.matrix);
    const bakedSh = computeBakedTreeShadow(g.x, g.y + 0.15, g.z);
    const patchN = 0.5 + 0.5 * Math.sin(g.x * 0.15 + g.z * 0.12) * Math.cos(g.x * 0.11 - g.z * 0.18);
    const dryStr = 0.5 + 0.5 * Math.sin(g.x * 0.38 - g.z * 0.29);
    const v = (0.88 + rng() * 0.22) * bakedSh;
    const warmR = 0.96 + patchN * 0.18 + dryStr * 0.09;
    const warmG = 0.98 + patchN * 0.08;
    const coolB = 0.72 + (1.0 - bakedSh) * 0.24;
    tint.setRGB(v * warmR, v * warmG, v * coolB);
    hillGrassInst.setColorAt(i, tint);
  });
  hillGrassInst.instanceMatrix.needsUpdate = true;
  if (hillGrassInst.instanceColor) hillGrassInst.instanceColor.needsUpdate = true;
  hillGrassInst.matrixAutoUpdate = false;
  hillGrassInst.updateMatrix();
  group.add(hillGrassInst);

  // --- C. HIGH-DETAIL SILKY RED POPPIES & GOLDEN-YELLOW WILDFLOWERS ---
  const blossomTex = createBlossomTexture();
  const poppyGeo = build3DPoppyClusterGeo();
  const poppyMat = new THREE.MeshStandardMaterial({
    map: blossomTex,
    alphaTest: 0.38,
    roughness: 0.54,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachMeadowFoliageShader(poppyMat, sunDir, '#ffaa78', 0.90, windUniforms, 'poppy');

  const poppySpots = [];
  const clusterCenters = [
    { x: -6.8, z: 13.6, r: 2.8, redBias: 0.72 },
    { x: -3.2, z: 11.0, r: 2.5, redBias: 0.52 },
    { x:  1.6, z: 14.0, r: 3.0, redBias: 0.70 },
    { x:  5.4, z: 11.6, r: 2.8, redBias: 0.60 },
    { x:  8.8, z: 12.8, r: 2.6, redBias: 0.65 },
    { x: -0.4, z:  9.8, r: 2.4, redBias: 0.46 },
  ];
  for (let i = 0; i < 200; i++) {
    let x, z, isRed;
    if (i < 138) {
      const c = clusterCenters[i % clusterCenters.length];
      const ang = rng() * Math.PI * 2.0;
      const rad = Math.pow(rng(), 0.65) * c.r;
      x = c.x + Math.cos(ang) * rad;
      z = c.z + Math.sin(ang) * rad;
      isRed = rng() < c.redBias;
    } else {
      z = 7.0 + rng() * 11.2;
      x = (rng() - 0.5) * 23.0;
      isRed = rng() < 0.56;
    }
    if (getPondSignedDistance(x, z) < 1.15) continue;
    const y = getTerrainHeight(x, z);
    poppySpots.push({ x, y: y - 0.06, z, s: 0.90 + rng() * 0.55, isRed });
  }

  const poppyInst = new THREE.InstancedMesh(poppyGeo, poppyMat, poppySpots.length);
  poppyInst.castShadow = false;
  poppyInst.receiveShadow = true;
  poppySpots.forEach((f, i) => {
    dummy.position.set(f.x, f.y, f.z);
    dummy.rotation.set(0, rng() * Math.PI * 2.0, 0);
    dummy.scale.setScalar(f.s);
    dummy.updateMatrix();
    poppyInst.setMatrixAt(i, dummy.matrix);
    if (f.isRed) {
      tint.setHex(rng() > 0.35 ? 0xf43626 : 0xff5428);
    } else {
      tint.setHex(rng() > 0.4 ? 0xffcc28 : 0xffaa20);
    }
    poppyInst.setColorAt(i, tint);
  });
  poppyInst.instanceMatrix.needsUpdate = true;
  if (poppyInst.instanceColor) poppyInst.instanceColor.needsUpdate = true;
  poppyInst.matrixAutoUpdate = false;
  poppyInst.updateMatrix();
  group.add(poppyInst);

  // --- D. HIGH-DETAIL BOTANICAL PURPLE LUPINE / SALVIA SPIKES ---
  const lupineTex = createLupineSpikeTexture();
  const lupineGeo = build3DLupineSpikeGeo();
  const lupineMat = new THREE.MeshStandardMaterial({
    map: lupineTex,
    alphaTest: 0.36,
    roughness: 0.58,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachMeadowFoliageShader(lupineMat, sunDir, '#e2c8ff', 0.85, windUniforms, 'lupine');

  const lupineSpots = [];
  for (let i = 0; i < 58; i++) {
    const z = 7.4 + rng() * 10.6;
    const x = (rng() - 0.5) * 21.0;
    if (getPondSignedDistance(x, z) < 1.30) continue;
    const y = getTerrainHeight(x, z);
    lupineSpots.push({ x, y: y - 0.06, z, s: 0.92 + rng() * 0.48 });
  }

  const lupineInst = new THREE.InstancedMesh(lupineGeo, lupineMat, lupineSpots.length);
  lupineInst.castShadow = false;
  lupineInst.receiveShadow = true;
  lupineSpots.forEach((f, i) => {
    dummy.position.set(f.x, f.y, f.z);
    dummy.rotation.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.12);
    dummy.scale.setScalar(f.s);
    dummy.updateMatrix();
    lupineInst.setMatrixAt(i, dummy.matrix);
    tint.setHex(rng() > 0.45 ? 0xf4ecff : 0xe4d4ff);
    lupineInst.setColorAt(i, tint);
  });
  lupineInst.instanceMatrix.needsUpdate = true;
  if (lupineInst.instanceColor) lupineInst.instanceColor.needsUpdate = true;
  lupineInst.matrixAutoUpdate = false;
  lupineInst.updateMatrix();
  group.add(lupineInst);

  return { group };
}
