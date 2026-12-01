import * as THREE from 'three';
import {
  getTerrainHeight,
  getPondSignedDistance,
  getStreamSignedDistance,
  createRng,
  smoothstep,
  CLOUD_SHADOW_UNIFORMS,
  CLOUD_SHADOW_GLSL,
  OAK_CONTACT_AO_GLSL,
  REAL_SCANS,
  WATER_LEVEL,
  getTerrainDataTexture,
  MOBILE_GRADE_UNIFORMS,
  MOBILE_FILMIC_GRADE_GLSL,
} from './assets.js';

// =========================================================================
// 1. HIGH-DETAIL 256x256 BOTANICAL POPPY / BUTTERCUP BLOSSOM TEXTURE
// =========================================================================
function createBlossomTexture(isMobile = false) {
  const size = isMobile ? 128 : 256;
  const vSize = 256;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.scale(size / vSize, size / vSize);

  const cx = vSize * 0.5, cy = vSize * 0.5;
  const petals = 5;
  for (let i = 0; i < petals; i++) {
    const ang = (i / petals) * Math.PI * 2.0;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const grad = ctx.createRadialGradient(0, -24, 6, 0, -58, 78);
    grad.addColorStop(0, '#3a3a3a');
    grad.addColorStop(0.32, '#d4d4d4');
    grad.addColorStop(0.76, '#ffffff');
    grad.addColorStop(1, '#f0f0f0');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.bezierCurveTo(-52, -26, -64, -104, -10, -112);
    ctx.quadraticCurveTo(0, -104, 10, -112);
    ctx.bezierCurveTo(64, -104, 52, -26, 0, -8);
    ctx.closePath();
    ctx.fill();

    // Crisp subtle petal border for clean silhouette separation
    ctx.strokeStyle = 'rgba(20, 20, 20, 0.22)';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
    ctx.lineWidth = 1.8;
    for (let v = -2; v <= 2; v++) {
      ctx.beginPath();
      ctx.moveTo(0, -14);
      ctx.quadraticCurveTo(v * 14, -56, v * 20, -102);
      ctx.stroke();
    }
    ctx.restore();
  }

  const cGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 26);
  cGrad.addColorStop(0, '#100904');
  cGrad.addColorStop(0.62, '#281608');
  cGrad.addColorStop(1, 'rgba(40, 22, 8, 0)');
  ctx.fillStyle = cGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 26, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffe066';
  for (let a = 0; a < 14; a++) {
    const aa = (a / 14) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(aa) * 16, cy + Math.sin(aa) * 16, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }

  // Solid alpha corner swatch for slender green flower stems (UV < 0.08, 0.08)
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, vSize - 24, 24, 24);
  ctx.restore();

  // Smooth alpha cutout edges so foreground petals read cleanly without harsh white pixel sparkles
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a > 0 && a < 255) {
      d[i + 3] = a < 48 ? 0 : Math.min(255, Math.round((a - 48) * 1.28));
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// =========================================================================
// 2. HIGH-DETAIL 256x256 BOTANICAL LUPINE SPIKE TEXTURE
// =========================================================================
function createLupineSpikeTexture() {
  const w = 128, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const stemG = ctx.createLinearGradient(0, h, 0, 20);
  stemG.addColorStop(0, '#2c4a20');
  stemG.addColorStop(1, '#587834');
  ctx.strokeStyle = stemG;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h - 2);
  ctx.lineTo(w * 0.5, 16);
  ctx.stroke();

  const rng = createRng(99129);
  const florets = 96;
  for (let i = 0; i < florets; i++) {
    const u = i / (florets - 1);
    // Whorled irregular floret clusters with organic gaps (breaks stiff geometric cone silhouette)
    const whorlGap = Math.sin(u * Math.PI * 9.0) * 0.25 + 0.75;
    const fy = h * 0.80 - u * (h * 0.68) + (rng() - 0.5) * 6.0;
    const spread = (Math.sin(Math.pow(u, 0.75) * Math.PI * 0.85) * 18.0 + (1.0 - u) * 8.0 + 3.0) * whorlGap;
    const sway = Math.sin(u * 4.2) * 4.5;
    const fx = w * 0.5 + sway + (rng() - 0.5) * spread * 1.45;
    const r = (1.0 - u * 0.36) * 4.6 + 1.9;

    // Soft multi-floret shading: cool shaded lavender-blue lower florets -> sunlit pale periwinkle tips
    const shade = 0.68 + u * 0.42 + (rng() - 0.5) * 0.14;
    const R = Math.round((118 + u * 52 + (rng() - 0.5) * 18) * shade);
    const G = Math.round((114 + u * 48 + (rng() - 0.5) * 16) * shade);
    const B = Math.round((148 + u * 44 + (rng() - 0.5) * 14) * shade);

    ctx.fillStyle = `rgba(${Math.min(235, R)}, ${Math.min(232, G)}, ${Math.min(245, B)}, 0.92)`;
    ctx.beginPath();
    ctx.ellipse(fx, fy, r * 1.25, r * 0.72, (rng() - 0.5) * 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// =========================================================================
// 3. 512x512 HIGH-DENSITY MULTI-BLADE BOTANICAL GRASS TUFT TEXTURE (56+ BLADES)
// =========================================================================
function createDenseGrassTuftTexture(isMobile = false) {
  const size = isMobile ? 256 : 512;
  const vSize = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.scale(size / vSize, size / vSize);

  const rng = createRng(41893);

  // Helper to paint a single tapering curved grass blade from root (y=vSize) upward
  function drawBlade(bx, h, lean, baseW, hueShift, alpha = 1.0) {
    const clampedH = Math.min(h, vSize - 16);
    const tipX = bx + lean;
    const tipY = vSize - clampedH;
    const ctrlX = bx + lean * 0.36;
    const ctrlY = vSize - clampedH * 0.58;

    const grad = ctx.createLinearGradient(bx, vSize, tipX, tipY);
    // Seamless rolling-hill tuft gradient: soft mid-olive base matching hill terrain -> sunlit emerald-lime tips (zero dark horizontal base stripe!)
    const r0 = Math.round(56 + hueShift * 7);
    const g0 = Math.round(92 + hueShift * 7);
    const b0 = Math.round(28 - hueShift * 2);

    const r1 = Math.round(74 + hueShift * 9);
    const g1 = Math.round(116 + hueShift * 8);
    const b1 = Math.round(35 - hueShift * 3);

    const r2 = Math.round(118 + hueShift * 10);
    const g2 = Math.round(162 + hueShift * 9);
    const b2 = Math.round(52 - hueShift * 4);

    grad.addColorStop(0.0,  `rgba(${r0}, ${g0}, ${b0}, ${alpha})`);
    grad.addColorStop(0.46, `rgba(${r1}, ${g1}, ${b1}, ${alpha})`);
    grad.addColorStop(1.0,  `rgba(${r2}, ${g2}, ${b2}, ${alpha})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - baseW * 0.5, vSize + 4);
    ctx.quadraticCurveTo(ctrlX - baseW * 0.24, ctrlY, tipX, tipY);
    ctx.quadraticCurveTo(ctrlX + baseW * 0.24, ctrlY, bx + baseW * 0.5, vSize + 4);
    ctx.closePath();
    ctx.fill();
  }

  // Layer 0: Lush full-width woven basal thatch mat (full base-to-mid coverage with zero empty alpha gaps!)
  for (let i = 0; i < 38; i++) {
    const u = (i + 0.08 + rng() * 0.84) / 38;
    const edgeEnv = 0.62 + 0.38 * Math.sin(u * Math.PI);
    const bx = 8 + u * (vSize - 16);
    const h = (135 + rng() * 155) * edgeEnv;
    const lean = (u - 0.5) * 76 + (rng() - 0.5) * 90;
    const baseW = (26 + rng() * 16) * (0.80 + 0.20 * edgeEnv);
    drawBlade(bx, h, lean, baseW, (rng() - 0.55) * 1.1, 1.0);
  }

  // Layer 1: 82 dense mid-canopy crisscrossing meadow blades (unbroken lush English grassland wall-to-wall fill)
  for (let i = 0; i < 82; i++) {
    const u = (i + 0.06 + rng() * 0.88) / 82;
    const edgeEnv = 0.58 + 0.42 * Math.sin(u * Math.PI);
    const bx = 8 + u * (vSize - 16);
    const h = (195 + rng() * 235) * edgeEnv;
    const lean = (u - 0.5) * 105 + (rng() - 0.5) * 110;
    const baseW = 16 + rng() * 12;
    drawBlade(bx, h, lean, baseW, (rng() - 0.48) * 1.4, 0.99);
  }

  // Layer 2: 136 fine swirling wind-laid meadow blades (feathery sunlit crown + dense interlocking woven body)
  const mainBlades = 136;
  for (let i = 0; i < mainBlades; i++) {
    const u = (i + 0.08 + rng() * 0.84) / mainBlades;
    const bx = 6 + u * (vSize - 12);
    const archEnv = 0.50 + 0.50 * Math.sin(u * Math.PI);
    const h = (215 + rng() * 278) * archEnv;
    const swirlBias = 52.0 + Math.sin(u * Math.PI * 1.6) * 46.0;
    const outward = (u - 0.5) * 130;
    const lean = outward + swirlBias + (rng() - 0.5) * 105;
    const baseW = 8.4 + rng() * 7.2;
    drawBlade(bx, h, lean, baseW, (rng() - 0.40) * 1.8, 1.0);
  }

  // Layer 3: 12 delicate tall meadow fescue seed heads / golden-ochre panicles
  for (let s = 0; s < 12; s++) {
    const u = (s + 0.5 + (rng() - 0.5) * 0.5) / 12;
    const bx = 54 + u * (vSize - 108);
    const h = Math.min(350 + rng() * 135, vSize - 22);
    const lean = (u - 0.5) * 110 + (rng() - 0.5) * 70;
    const tipX = bx + lean;
    const tipY = vSize - h;
    const ctrlX = bx + lean * 0.35;
    const ctrlY = vSize - h * 0.56;

    // Fine culm stem
    ctx.strokeStyle = '#6f853c';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(bx, vSize);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
    ctx.stroke();

    // Seed spikelets clustered along upper 22% of culm
    for (let k = 0; k < 11; k++) {
      const t = 0.76 + (k / 10) * 0.24;
      const omt = 1.0 - t;
      const sx = omt * omt * bx + 2 * omt * t * ctrlX + t * t * tipX;
      const sy = omt * omt * vSize + 2 * omt * t * ctrlY + t * t * tipY;
      const side = (k % 2 === 0 ? 1 : -1) * (4.0 + rng() * 6.5);
      ctx.fillStyle = rng() > 0.35 ? '#aaa368' : '#989056';
      ctx.beginPath();
      ctx.ellipse(sx + side * 0.55, sy - 2, 4.6, 2.0, (rng() - 0.5) * 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Force top 6 rows (y < 6, corresponding to v = 1.0 after flipY) to alpha = 0 so no black top-edge line can ever appear,
  // and bleed-fill transparent pixels with olive-meadow green (58, 86, 36) to kill pale mipmap halo strips on far slopes
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  const topClearBytes = 6 * size * 4;
  for (let i = 0; i < d.length; i += 4) {
    if (i < topClearBytes) {
      d[i] = 58;
      d[i + 1] = 86;
      d[i + 2] = 36;
      d[i + 3] = 0;
      continue;
    }
    const a = d[i + 3];
    if (a === 0) {
      d[i] = 58;
      d[i + 1] = 86;
      d[i + 2] = 36;
    } else if (a < 180) {
      const k = a / 180;
      d[i] = Math.round(58 + (d[i] - 58) * k);
      d[i + 1] = Math.round(86 + (d[i + 1] - 86) * k);
      d[i + 2] = Math.round(36 + (d[i + 2] - 36) * k);
    }
  }
  c.width = 0; c.height = 0;
  const tex = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  tex.flipY = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = isMobile ? 1 : 4;
  tex.premultiplyAlpha = false;
  tex.needsUpdate = true;
  return tex;
}

// =========================================================================
// 3B. CLEAN 64x256 PROCEDURAL PARALLEL-VEIN BOTANICAL BLADE TEXTURE
// =========================================================================
function createBotanicalBladeTexture() {
  const w = 64, h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  // Neutral high-key botanical base so vertex color chlorophyll gradient stays clean & speckle-free
  const baseGrad = ctx.createLinearGradient(0, 0, w, 0);
  baseGrad.addColorStop(0.00, '#c8d2c0');
  baseGrad.addColorStop(0.14, '#e6ece0');
  baseGrad.addColorStop(0.42, '#f2f6ec');
  baseGrad.addColorStop(0.50, '#ffffff'); // Crisp sunlit central midrib sheen
  baseGrad.addColorStop(0.58, '#f2f6ec');
  baseGrad.addColorStop(0.86, '#e6ece0');
  baseGrad.addColorStop(1.00, '#c8d2c0');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle longitudinal parallel vascular veins (monocot fescue leaf venation, strictly >= #b4c2a6 so zero dark streaks)
  const veins = [8, 14, 20, 26, 38, 44, 50, 56];
  for (let i = 0; i < veins.length; i++) {
    const vx = veins[i];
    ctx.fillStyle = (i % 2 === 0) ? 'rgba(168, 186, 154, 0.22)' : 'rgba(182, 198, 168, 0.16)';
    ctx.fillRect(vx, 0, 1.5, h);
    ctx.fillStyle = 'rgba(255, 255, 248, 0.16)';
    ctx.fillRect(vx + 1.5, 0, 1.0, h);
  }

  // Soft central midrib ridge highlight + subtle longitudinal groove (never dark)
  ctx.fillStyle = 'rgba(255, 255, 250, 0.34)';
  ctx.fillRect(30, 0, 4, h);
  ctx.fillStyle = 'rgba(168, 184, 152, 0.16)';
  ctx.fillRect(28.5, 0, 1.5, h);
  ctx.fillRect(34, 0, 1.5, h);

  // Very gentle root-to-tip sheen progression (keeps all texels >= #b4c2a6)
  const vGrad = ctx.createLinearGradient(0, h, 0, 0);
  vGrad.addColorStop(0.0, 'rgba(160, 176, 144, 0.10)');
  vGrad.addColorStop(0.35, 'rgba(255, 255, 255, 0.0)');
  vGrad.addColorStop(1.0, 'rgba(255, 255, 242, 0.10)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// =========================================================================
// 4. REAL-DATA GRASS & FLORA SHADER (SELF-SHADOW AO + HONEY-AMBER SSS + CLOUD SHADOWS)
// =========================================================================
function attachMeadowFoliageShader(mat, sunDirVec, sssHex, sssStrength, windUniforms, cacheTag, opts = {}) {
  const {
    hScale = 0.34,
    hazeStart = 56.0,
    hazeEnd = 165.0,
    hazeMax = 0.66,
    petalShading = false,
    fadeFarDist = false,
    meadowMacroField = false,
    taperFarHill = false,
    topDownSplay = false,
    grazingFix = false,
    normalMode = 'up', // 'up' | 'vfold3d' | 'tuft2d' | 'petal'
    softScanMap = false,
    lodFadeOut = null, // [startDist, endDist] for Tier-1 near 3D grass
    lodOutJit = null,  // jitter span (e.g. 0.90 = +/-0.45m)
    ringAIn = null,    // [startDist, endDist, ringAPatchSize, ringAFwdBiasMul] for Ring-B fade-in outside Ring-A
    lodFadeIn = null,  // [startDist, endDist] for Tier-2 2D cutout tufts
    cameraSmartLod3D = false,
    patchSize = 24.0,
    fwdBiasMul = 0.42,
    terrainDataTex = null,
    bladeViewFatten = false,
    mobileDistComp = false,
    isLambertMobile = false,
    isMobile = false,
  } = opts;

  mat.customProgramCacheKey = () => `meadow-foliage-realbotany-v43-trick3d-${cacheTag}-${isMobile ? 'm' : 'd'}`;
  const hazeColor = new THREE.Color('#b8d8f0');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudTime = CLOUD_SHADOW_UNIFORMS.uTime;
    shader.uniforms.uCloudSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudCover = CLOUD_SHADOW_UNIFORMS.uCloudCover;
    shader.uniforms.uSssCol = { value: new THREE.Color(sssHex) };
    shader.uniforms.uSssAmt = { value: sssStrength };
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindAmp = windUniforms.uWindAmp;
    shader.uniforms.uHazeColor = { value: hazeColor };
    shader.uniforms.uHScale = { value: hScale };
    shader.uniforms.uHazeParams = { value: new THREE.Vector3(hazeStart, hazeEnd, hazeMax) };
    shader.uniforms.uInReflPass = MOBILE_GRADE_UNIFORMS.uInReflPass;
    if (cameraSmartLod3D && terrainDataTex) {
      shader.uniforms.uTerrainMap = { value: terrainDataTex };
    }
    if (cameraSmartLod3D || lodFadeOut || lodFadeIn) {
      shader.uniforms.uPatchSize = { value: patchSize };
      shader.uniforms.uFwdBiasMul = { value: fwdBiasMul };
    }
    if (cameraSmartLod3D) {
      const jitSpanVal = lodOutJit !== null ? lodOutJit : (isMobile ? 0.90 : 1.20);
      shader.uniforms.uLodOut = { value: new THREE.Vector3(lodFadeOut ? lodFadeOut[0] : 99.0, lodFadeOut ? lodFadeOut[1] : 100.0, jitSpanVal) };
      shader.uniforms.uRingAIn = { value: ringAIn ? new THREE.Vector4(ringAIn[0], ringAIn[1], ringAIn[2], ringAIn[3]) : new THREE.Vector4(-1.0, -1.0, 1.0, 0.36) };
      shader.uniforms.uRingAInJit = { value: isMobile ? 0.70 : 0.90 };
    }

    const lodJitSpan = isMobile ? '1.2' : '1.6';
    const lodOutCode = lodFadeOut
      ? (cameraSmartLod3D
        ? `float lodJitOut = (mfHash(wrappedXZ * 1.13 + vec2(7.3, -4.1)) - 0.5) * uLodOut.z;
           float lodOutScale = 1.0 - smoothstep(uLodOut.x, uLodOut.y, patchDistXZ + lodJitOut);
           float ringBInScale = 1.0;
           if (uRingAIn.x >= 0.0) {
             float ringAFwdBias = smoothstep(0.15, 0.70, horizLen) * (uRingAIn.z * uRingAIn.w);
             vec2 ringACenterXZ = cameraPosition.xz + camFwdXZ * ringAFwdBias;
             float ringADistXZ = length(wrappedXZ - ringACenterXZ);
             float lodJitInB = (mfHash(wrappedXZ * 1.13 + vec2(7.3, -4.1)) - 0.5) * uRingAInJit;
             ringBInScale = smoothstep(uRingAIn.x, uRingAIn.y, ringADistXZ + lodJitInB);
           }
           float clipScale = lodOutScale * ringBInScale;
           if (smartCulled || behindCamCulled || clipScale < 0.02) { transformed = vec3(0.0); } else { transformed.y *= (0.50 + 0.50 * shoreTaper) * clipScale; transformed.xz *= (0.68 + 0.32 * shoreTaper) * mix(0.35, 1.0, sqrt(clipScale)); }`
        : `float lodJitOut = (mfHash(instOrigin.xz * 1.13 + vec2(7.3, -4.1)) - 0.5) * ${lodJitSpan};
           float lodOutScale = 1.0 - smoothstep(${lodFadeOut[0].toFixed(2)}, ${lodFadeOut[1].toFixed(2)}, patchDistXZ + lodJitOut);
           if (lodOutScale < 0.02) { transformed = vec3(0.0); } else { transformed.y *= lodOutScale; transformed.xz *= mix(0.35, 1.0, sqrt(lodOutScale)); }`)
      : '';

    const lodInCode = lodFadeIn
      ? `float lodJitIn = (mfHash(instOrigin.xz * 1.13 + vec2(7.3, -4.1)) - 0.5) * ${lodJitSpan};
         float t2Ramp = smoothstep(${lodFadeIn[0].toFixed(2)}, ${lodFadeIn[1].toFixed(2)}, patchDistXZ + lodJitIn);
         if (behindCamCulled || t2Ramp < 0.02) { transformed = vec3(0.0); } else { transformed.y *= t2Ramp; transformed.xz *= mix(0.35, 1.0, sqrt(t2Ramp)); }`
      : '';

    let worldNormExpr = 'vec3(0.0, 1.0, 0.0)';
    if (normalMode === 'vfold3d') {
      worldNormExpr = 'normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal)';
    } else if (normalMode === 'petal' || petalShading) {
      worldNormExpr = 'normalize(mix(vec3(0.0, 1.0, 0.0), normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal), 0.86))';
    } else if (normalMode === 'tuft2d') {
      worldNormExpr = 'vec3(0.0, 1.0, 0.0)';
    }

    let fragNormalOverride = `vec3 folShadeN = vec3(0.0, 1.0, 0.0);
normal = normalize((viewMatrix * vec4(folShadeN, 0.0)).xyz);`;
    if (normalMode === 'vfold3d') {
      fragNormalOverride = `vec3 bentN = normalize(vFolWorldNorm);
bentN.y = max(bentN.y, 0.75);
vec3 folShadeN = normalize(mix(vec3(0.0, 1.0, 0.0), normalize(bentN), 0.25));
normal = normalize((viewMatrix * vec4(folShadeN, 0.0)).xyz);`;
    } else if (normalMode === 'tuft2d') {
      fragNormalOverride = `vec3 camFaceN = normalize(cameraPosition - vFolWorldPos);
vec3 folShadeN = normalize(mix(vec3(0.0, 1.0, 0.0), camFaceN, 0.08));
normal = normalize((viewMatrix * vec4(folShadeN, 0.0)).xyz);`;
    } else if (normalMode === 'petal' || petalShading) {
      fragNormalOverride = `vec3 folShadeN = normalize(vFolWorldNorm);
normal = normalize((viewMatrix * vec4(folShadeN, 0.0)).xyz);`;
    }

    const mapFragCode = softScanMap
      ? `#ifdef USE_MAP
         vec4 sampledDiffuseColor = texture2D( map, vMapUv );
         float scanL = dot(sampledDiffuseColor.rgb, vec3(0.299, 0.587, 0.114));
         vec3 normScan = sampledDiffuseColor.rgb / max(scanL, 0.08);
         vec3 subtleTex = mix(vec3(1.0), clamp(normScan * mix(0.84, 1.18, clamp(scanL * 1.55, 0.0, 1.0)), 0.72, 1.24), 0.34);
         diffuseColor.rgb *= subtleTex;
         #endif`
      : (petalShading
        ? `#ifdef USE_MAP
           vec4 sampledDiffuseColor = texture2D( map, vMapUv, 0.12 );
           diffuseColor *= sampledDiffuseColor;
           #endif`
        : '#include <map_fragment>');

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uWindAmp;
uniform float uHScale;
${cameraSmartLod3D ? 'uniform sampler2D uTerrainMap;\nuniform vec3 uLodOut;\nuniform vec4 uRingAIn;\nuniform float uRingAInJit;\n' : ''}${(cameraSmartLod3D || lodFadeOut || lodFadeIn) ? 'uniform float uPatchSize;\nuniform float uFwdBiasMul;' : ''}
${isLambertMobile ? 'uniform vec3 uSunDir;\nvarying float vOakCanopySun;' : ''}
${bladeViewFatten ? 'attribute float aBladeSide;\nattribute vec2 aBladeAxis;' : ''}
varying vec3 vFolWorldPos;
varying vec3 vFolWorldNorm;
varying float vFolH;
varying float vFolU;
varying float vPetalFade;
varying float vOakAO;
varying vec3 vMacroTint;
varying float vHillTaper;
varying float vCloudShadow;
${CLOUD_SHADOW_GLSL}
${OAK_CONTACT_AO_GLSL}
${isLambertMobile ? `float getMobileOakCanopySun(vec3 wp, vec3 L) {
  if (wp.z < -34.0 || wp.z > 22.0) return 1.0;
  vec2 sProj = -L.xz / max(L.y, 0.28);
  const vec4 oaksM[10] = vec4[10](
    vec4(-18.8,  5.2, 4.4, 6.2),
    vec4(-20.5, 13.5, 4.8, 6.6),
    vec4(-16.4, -6.8, 3.8, 5.4),
    vec4(-12.6,-14.2, 3.1, 4.6),
    vec4( -2.6,-19.4, 3.9, 5.4),
    vec4( 12.8,-13.2, 4.1, 5.8),
    vec4( 17.4, -9.0, 3.4, 4.8),
    vec4( 15.6,  5.8, 4.0, 6.0),
    vec4( 22.5,-22.5, 3.0, 4.4),
    vec4( 26.5,-20.4, 3.1, 4.6)
  );
  float sunVis = 1.0;
  for (int i = 0; i < 10; i++) {
    vec2 cPos = oaksM[i].xy;
    float r = oaksM[i].z;
    float h = oaksM[i].w;
    vec2 pC = cPos + sProj * h;
    float dCast = length(wp.xz - pC);
    float occCast = 1.0 - smoothstep(r * 0.55, r * 1.45, dCast);
    float dUnder = length(wp.xz - cPos);
    float occUnder = (1.0 - smoothstep(r * 0.45, r * 1.25, dUnder)) * 0.65;
    sunVis *= (1.0 - max(occCast * 0.78, occUnder));
  }
  return clamp(sunVis, 0.22, 1.0);
}` : ''}
float mfHash(vec2 p){vec3 a=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973));a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float mfNoise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.0-2.0*f);return mix(mix(mfHash(i),mfHash(i+vec2(1.0,0.0)),u.x),mix(mfHash(i+vec2(0.0,1.0)),mfHash(i+vec2(1.0,1.0)),u.x),u.y);}`)
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vFolH = clamp((position.y + ${bladeViewFatten ? '0.10' : '0.06'}) / uHScale, 0.0, 1.0);
        vFolU = uv.x;
        ${(cameraSmartLod3D || lodFadeOut || lodFadeIn) ? `vec3 camFwd = vec3(-viewMatrix[0][2], -viewMatrix[1][2], -viewMatrix[2][2]);
        float horizLen = length(camFwd.xz);
        vec2 camFwdXZ = horizLen > 1e-4 ? (camFwd.xz / horizLen) : vec2(0.0, -1.0);
        float fwdBias = smoothstep(0.15, 0.70, horizLen) * (uPatchSize * uFwdBiasMul);
        vec2 patchCenterXZ = cameraPosition.xz + camFwdXZ * fwdBias;` : ''}
        ${cameraSmartLod3D ? `vec2 baseXZ = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
        vec2 wrappedXZ = baseXZ + floor((patchCenterXZ - baseXZ) / uPatchSize + 0.5) * uPatchSize;
        vec2 terrUv = clamp(vec2((wrappedXZ.x + 115.0) / 230.0, (wrappedXZ.y + 173.0) / 210.0), vec2(0.002), vec2(0.998));
        vec4 terrSample = texture2D(uTerrainMap, terrUv);
        float groundY = terrSample.r;
        float pondSd = terrSample.g;
        vec3 wrapDelta = vec3(wrappedXZ.x - baseXZ.x, groundY - 0.05, wrappedXZ.y - baseXZ.y);
        vec3 instOrigin = vec3(wrappedXZ.x, groundY - 0.05, wrappedXZ.y);
        float camInstDist = length(cameraPosition - vec3(wrappedXZ.x, groundY, wrappedXZ.y));
        float patchDistXZ = length(wrappedXZ - patchCenterXZ);
        bool smartCulled = (pondSd < 0.14) || (groundY < 0.04) || (wrappedXZ.y < -68.0) || (wrappedXZ.y > 26.0) || (abs(wrappedXZ.x) > 58.0);
        float shoreTaper = smoothstep(0.14, 0.48, pondSd);` : `vec3 instOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float camInstDist = length(cameraPosition - instOrigin);
        ${(lodFadeOut || lodFadeIn) ? 'float patchDistXZ = length(instOrigin.xz - patchCenterXZ);' : ''}`}
        ${(cameraSmartLod3D || lodFadeOut || lodFadeIn) ? `vec2 toInstXZ = instOrigin.xz - cameraPosition.xz;
        float camInstDistXZ = length(toInstXZ);
        bool behindCamCulled = (horizLen > 0.35) && (camInstDistXZ > 2.2) && (dot(toInstXZ / max(camInstDistXZ, 1e-4), camFwdXZ) < -0.32);` : ''}
        ${bladeViewFatten ? `{
          // Ghost of Tsushima view-space edge-on blade fattening: keeps every 3D blade unbroken & curvy from every angle!
          vec3 bladeRootSideW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * vec3(aBladeAxis.x, 0.0, aBladeAxis.y));
          vec3 toCamW = normalize(cameraPosition - instOrigin);
          vec3 toCamHoriz = length(toCamW.xz) > 0.001 ? normalize(vec3(toCamW.x, 0.0, toCamW.z)) : vec3(0.0, 0.0, 1.0);
          vec3 camRightW = vec3(toCamHoriz.z, 0.0, -toCamHoriz.x);
          float alignC = dot(bladeRootSideW, camRightW);
          float edgeOn = 1.0 - smoothstep(0.18, 0.78, abs(alignC));
          float sgn = alignC >= 0.0 ? 1.0 : -1.0;
          float tipTaper = pow(max(0.0, 1.0 - uv.y), 0.92);
          float distBoost = mix(1.0, 1.45, smoothstep(2.5, 11.0, camInstDist));
          float edgePad = ${isMobile ? '0.0078' : '0.0092'} * tipTaper * edgeOn * distBoost;
          // Enforce sleek minimum screen-space half-width (camDist * 0.00145) on slender upper blade tips so tips stay hair-fine without 1px dotted stippling
          float estGeomHW = ${isMobile ? '0.0092' : '0.0112'} * tipTaper;
          float minScreenHW = camInstDist * 0.00145;
          float tipScreenPad = max(0.0, minScreenHW - estGeomHW) * smoothstep(0.24, 0.72, uv.y);
          float totalPad = max(edgePad, tipScreenPad);
          vec3 localCamRight = transpose(mat3(instanceMatrix)) * camRightW;
          localCamRight.y = 0.0;
          float lcrL = length(localCamRight);
          if (lcrL > 0.0001 && abs(aBladeSide) > 0.01) {
            transformed.xz += (localCamRight.xz / lcrL) * (aBladeSide * sgn * totalPad);
          }
        }` : ''}
        vPetalFade = ${fadeFarDist ? '(1.0 - smoothstep(16.0, 34.0, camInstDist)) * smoothstep(5.4, 6.8, camInstDist)' : '1.0'};
        vOakAO = ${petalShading ? '1.0' : 'getOakTrunkContactAO(instOrigin)'};
        ${isLambertMobile ? 'vOakCanopySun = getMobileOakCanopySun(instOrigin, normalize(uSunDir));' : ''}
        vCloudShadow = getVolumetricCloudShadow(instOrigin);
        ${grazingFix ? `vec3 viewDirInst = normalize(cameraPosition - instOrigin);
        float topDownAmt = smoothstep(0.32, 0.82, abs(viewDirInst.y));
        vec3 worldCardNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        float edgeDot = abs(dot(worldCardNorm, viewDirInst));
        float edgeFactor = (1.0 - smoothstep(0.06, 0.54, edgeDot)) * (1.0 - topDownAmt * 0.85);
        float upperMask = smoothstep(0.0, 0.85, vFolH);
        if (edgeFactor > 0.001 && upperMask > 0.001) {
          vec3 viewHoriz = length(viewDirInst.xz) > 0.001 ? normalize(vec3(viewDirInst.x, 0.0, viewDirInst.z)) : vec3(0.0, 0.0, 1.0);
          vec3 camRightW = vec3(viewHoriz.z, 0.0, -viewHoriz.x);
          vec3 localCamRight = transpose(mat3(instanceMatrix)) * camRightW;
          localCamRight.y = 0.0;
          float lcrLen = length(localCamRight);
          if (lcrLen > 0.0001) {
            localCamRight /= lcrLen;
            vec3 localCardTan = normalize(vec3(objectNormal.z, 0.0, -objectNormal.x));
            if (dot(localCardTan, localCamRight) < 0.0) localCamRight = -localCamRight;
            float cardSide = (uv.x - 0.5) * 2.0;
            transformed.xz += localCamRight.xz * (cardSide * 0.24 * edgeFactor * upperMask);
          }
        }` : ''}
        ${topDownSplay ? `vec3 toCam = normalize(cameraPosition - instOrigin);
        float topDown = smoothstep(0.58, 0.88, abs(toCam.y));
        if (topDown > 0.001 && vFolH > 0.08) {
          float rLen = length(transformed.xz);
          vec2 rDir = rLen > 0.001 ? transformed.xz / rLen : vec2(0.0, 1.0);
          float splayMask = smoothstep(0.08, 0.95, vFolH) * topDown;
          transformed.xz += rDir * (0.46 * splayMask);
          transformed.y *= mix(1.0, 0.62, splayMask);
        }` : ''}
        ${mobileDistComp ? `float distComp = 1.0 + 0.18 * smoothstep(12.0, 44.0, camInstDist);
        transformed.xz *= distComp;
        transformed.y *= mix(1.0, distComp, 0.55);` : ''}
        ${fadeFarDist ? 'transformed *= vPetalFade;' : ''}
        ${lodOutCode}
        ${lodInCode}
        ${taperFarHill ? 'float instJit = (mfHash(instOrigin.xz * 0.73 + vec2(11.3, -7.1)) - 0.5) * 14.0; float contourWave = (mfNoise(instOrigin.xz * 0.045) - 0.5) * 9.0; float hillTaper = 1.0 - smoothstep(56.0, 74.0, -instOrigin.z + instJit + contourWave); vHillTaper = hillTaper; if (hillTaper < 0.025) { transformed = vec3(0.0); } else { transformed.y *= hillTaper; transformed.xz *= mix(0.15, 1.0, sqrt(hillTaper)); }' : 'vHillTaper = 1.0;'}
        if (dot(transformed, transformed) > 1e-6) {
          float bend = pow(max(vFolH, 0.0), 1.4);
          ${cameraSmartLod3D ? `{
            float flowAngW = mfNoise(instOrigin.xz * 0.16) * 6.2831853
                           + (mfNoise(instOrigin.xz * 0.40 + vec2(4.1, -2.7)) - 0.5) * 0.85;
            vec2 flowDirW = vec2(cos(flowAngW), sin(flowAngW));
            vec3 localFlow = transpose(mat3(instanceMatrix)) * vec3(flowDirW.x, 0.0, flowDirW.y);
            localFlow.y = 0.0;
            float lfLen = length(localFlow);
            vec2 localFlowDir = lfLen > 0.001 ? (localFlow.xz / lfLen) : flowDirW;
            float flowSweep = mix(${isMobile ? '0.18, 0.25' : '0.20, 0.28'}, mfHash(instOrigin.xz * 1.9 + vec2(2.3, -5.7)));
            transformed.xz += localFlowDir * (flowSweep * bend);
            transformed.y -= flowSweep * 0.08 * bend;
          }` : ''}
          float gustWave = sin(uTime * 1.45 + dot(instOrigin.xz, vec2(0.22, 0.16))) * 0.65
                         + sin(uTime * 2.35 + dot(instOrigin.xz, vec2(0.54, -0.38)) + position.x * 1.4) * 0.35;
          float amp = (0.12 + uWindAmp * 1.25) * bend;
          transformed.x += gustWave * 0.18 * amp;
          transformed.z += cos(uTime * 1.20 + dot(instOrigin.xz, vec2(0.30, 0.24))) * 0.11 * amp;
          transformed.y -= abs(gustWave) * 0.04 * amp;
        }
      `)
      .replace('#include <project_vertex>', cameraSmartLod3D ? /* glsl */ `
        vec4 mvPosition = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        mvPosition.xyz += wrapDelta;
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;
      ` : '#include <project_vertex>')
      .replace('#include <worldpos_vertex>', /* glsl */ `
        ${cameraSmartLod3D ? `#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
          vec4 worldPosition = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            worldPosition = instanceMatrix * worldPosition;
          #endif
          worldPosition.xyz += wrapDelta;
          worldPosition = modelMatrix * worldPosition;
        #endif
        vFolWorldPos = (modelMatrix * (instanceMatrix * vec4(transformed, 1.0) + vec4(wrapDelta, 0.0))).xyz;` : `#include <worldpos_vertex>
        vFolWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`}
        vFolWorldNorm = ${worldNormExpr};
        ${meadowMacroField ? `{
          // Enriched 8m-25m world-space FBM pasture patching (golden-straw swells, olive-sage drifts, emerald clover hollows)
          vec2 mWarp = vec2(
            mfNoise(instOrigin.xz * 0.040 + vec2(2.1, 7.4)) - 0.5,
            mfNoise(instOrigin.xz * 0.040 + vec2(6.3, 1.9)) - 0.5
          );
          float m25 = mfNoise(instOrigin.xz * 0.042 + mWarp * 1.45);
          float m12 = mfNoise(instOrigin.xz * 0.085 - mWarp * 0.95 + vec2(3.1, -2.2));
          float m8  = mfNoise(instOrigin.xz * 0.125 + mWarp * 0.65 + vec2(-1.8, 4.3));
          float mMacro = m25 * 0.52 + m12 * 0.30 + m8 * 0.18;
          float mStraw  = smoothstep(0.50, 0.82, mMacro);
          float mClover = 1.0 - smoothstep(0.18, 0.48, mMacro);
          float mSage   = smoothstep(0.38, 0.74, mfNoise(instOrigin.xz * 0.072 + mWarp * 1.1 + vec2(-3.2, 4.8)));
          float tipBias = smoothstep(0.35, 0.95, vFolH);
          vec3 mt = mix(vec3(1.0), vec3(0.74, 0.97, 0.78), mClover * 0.54);
          mt = mix(mt, vec3(0.86, 0.96, 0.92), mSage * 0.40);
          mt = mix(mt, mix(vec3(1.16, 1.07, 0.76), vec3(1.28, 1.15, 0.70), tipBias), mStraw * 0.52);
          float fgMask = smoothstep(2.0, 10.5, instOrigin.z);
          float mgMask = smoothstep(4.0, 18.0, -instOrigin.z);
          float farMatch = smoothstep(48.0, 66.0, -instOrigin.z);
          mt = mix(mt, vec3(1.0), farMatch * 0.82);
          mt *= mix(vec3(1.0), vec3(0.84, 0.91, 0.95), fgMask);
          mt *= mix(vec3(1.0), vec3(1.06, 1.04, 0.95), mgMask);
          vMacroTint = mt;
        }` : 'vMacroTint = vec3(1.0);'}
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSssCol;
        uniform float uSssAmt;
        uniform vec3 uHazeColor;
        uniform vec3 uHazeParams;
        uniform float uInReflPass;
        varying vec3 vFolWorldPos;
        ${isMobile ? MOBILE_FILMIC_GRADE_GLSL : ''}
        varying vec3 vFolWorldNorm;
        varying float vFolH;
varying float vFolU;
        varying float vPetalFade;
        varying float vOakAO;
        ${isLambertMobile ? 'varying float vOakCanopySun;' : ''}
        varying vec3 vMacroTint;
        varying float vHillTaper;
        varying float vCloudShadow;
      `)
      .replace('#include <map_fragment>', /* glsl */ `
        ${fadeFarDist ? 'if (vPetalFade < 0.04) discard;' : ''}
        ${mapFragCode}
        ${fadeFarDist ? 'diffuseColor.a *= smoothstep(0.04, 0.30, vPetalFade);' : ''}
      `)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
${fragNormalOverride}`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        ${petalShading ? `#ifdef USE_MAP
        if (vMapUv.x < 0.085 && vMapUv.y < 0.085) { diffuseColor.rgb = vec3(0.13, 0.26, 0.085); }
        #endif` : ''}
        vec3 fV = normalize(cameraPosition - vFolWorldPos);
        vec3 fN = folShadeN;
        // Real photographic vertical petal/blade shading + seamless hillslope albedo merge as Tier-2 tufts taper to 0 height
        float farTuftLift = ${petalShading ? '0.0' : 'max(smoothstep(48.0, 66.0, -vFolWorldPos.z), 1.0 - smoothstep(0.10, 0.85, vHillTaper))'};
        float selfAO = mix(${petalShading ? '0.54, 1.10' : (normalMode === 'vfold3d' ? '0.62, 1.38' : '0.94, 1.12')}, smoothstep(0.0, ${petalShading ? '0.72' : (normalMode === 'vfold3d' ? '0.58' : '0.68')}, vFolH));
        ${petalShading ? '' : 'selfAO = mix(selfAO, 1.14, farTuftLift * 0.96);'}
        vec3 rootCoolTint = mix(${petalShading ? 'vec3(0.70, 0.74, 0.84)' : (normalMode === 'vfold3d' ? 'vec3(0.72, 0.86, 0.76)' : 'vec3(0.92, 0.97, 0.92)')}, vec3(1.0), smoothstep(0.0, 0.48, vFolH));
        ${petalShading ? '' : 'rootCoolTint = mix(rootCoolTint, vec3(1.02, 1.03, 0.96), farTuftLift);'}
        float cSh = vCloudShadow;
        ${petalShading ? 'float pLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)); diffuseColor.rgb = mix(vec3(pLuma), diffuseColor.rgb, 0.83);' : ''}
        diffuseColor.rgb *= selfAO * rootCoolTint * mix(vec3(0.84, 0.90, 0.96), vec3(1.0), cSh) * vMacroTint;
        ${petalShading ? '' : (normalMode === 'vfold3d' ? `{
          // Perceptual Blade-Splitting Trick: 1 geometry ribbon -> 2 tightly packed visual blades via fast parabolic central shadow groove + dual strand tint!
          float sgU = max(0.0, 1.0 - abs(vFolU - 0.50) * 6.5);
          float splitGroove = sgU * sgU * smoothstep(0.06, 0.40, vFolH);
          float strandSide = smoothstep(0.42, 0.58, vFolU);
          vec3 dualStrandTint = mix(vec3(0.93, 1.02, 0.92), vec3(1.07, 1.03, 0.89), strandSide);
          diffuseColor.rgb *= dualStrandTint * mix(1.0, 0.50, splitGroove);
          // Tier-1 3D blades: bottom 25% melts into deep shaded emerald ground thatch while upper 60% shines brightly!
          float rootGroundMask = (1.0 - smoothstep(0.0, 0.28, vFolH)) * (1.0 - farTuftLift);
          float basalAO = mix(0.68, 1.0, smoothstep(0.0, 0.28, vFolH));
          vec3 localGroundCol = mix(vec3(0.015, 0.042, 0.007), vec3(0.034, 0.090, 0.013), smoothstep(0.0, 0.28, vFolH))
            * mix(vec3(0.84, 0.90, 0.96), vec3(1.0), cSh) * vMacroTint;
          diffuseColor.rgb = mix(diffuseColor.rgb, localGroundCol, rootGroundMask * 0.50) * mix(1.0, basalAO, 1.0 - farTuftLift);
        }` : `{
          // Tier-2 hill tufts: blend lower 38% smoothly into underlying sunlit rolling hill albedo (eliminates horizontal base-stripe terracing!)
          float rootGroundMask = (1.0 - smoothstep(0.0, 0.38, vFolH)) * (1.0 - farTuftLift);
          vec3 hillBaseCol = mix(vec3(0.048, 0.086, 0.020), vec3(0.068, 0.104, 0.025), smoothstep(0.0, 0.38, vFolH))
            * mix(vec3(0.84, 0.90, 0.96), vec3(1.0), cSh) * vMacroTint;
          diffuseColor.rgb = mix(diffuseColor.rgb, hillBaseCol, rootGroundMask * 0.62);
        }`)}
        ${petalShading ? '' : `if (farTuftLift > 0.005) {
          // Match tapering Tier-2 grass tufts tightly to underlying sunlit Lake District pasture albedo (zero horizontal cutoff line!)
          vec3 hillMatch = mix(vec3(0.078, 0.124, 0.032), vec3(0.112, 0.144, 0.035), smoothstep(0.15, 0.80, vFolH));
          diffuseColor.rgb = mix(diffuseColor.rgb, hillMatch, clamp(farTuftLift * 0.92, 0.0, 0.96));
        }`}

        // Soft wrap diffuse on foreground flower petals (prevents flat cutout petals in close-up)
        float wrapL = max(dot(fN, uSunDir) * 0.65 + 0.35, 0.0);
        ${petalShading ? 'diffuseColor.rgb *= mix(vec3(0.64, 0.70, 0.82), vec3(1.10, 1.06, 0.96), smoothstep(0.12, 0.92, wrapL));' : ''}
      `)
      .replace('#include <lights_fragment_end>', /* glsl */ `
        #include <lights_fragment_end>
        {
          ${isLambertMobile ? 'reflectedLight.directDiffuse *= mix(0.26, 1.0, vOakCanopySun);' : ''}
          float dirLumaF = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float baseLumaF = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.01);
          float sunLitMask = smoothstep(baseLumaF * 0.12, baseLumaF * 0.46, dirLumaF)${isLambertMobile ? ' * vOakCanopySun' : ''};
          float inCastShadowF = 1.0 - sunLitMask;

          vec3 fV2 = normalize(cameraPosition - vFolWorldPos);
          vec3 fN2 = folShadeN;
          float cSh2 = vCloudShadow;
          float wrapL2 = max(dot(fN2, uSunDir) * 0.65 + 0.35, 0.0);
          ${isMobile && !petalShading ? 'float blDot = clamp(dot(fV2, -uSunDir), 0.0, 1.0); float backL2 = blDot * blDot * smoothstep(0.05, 0.88, wrapL2);' : `float backL2 = pow(clamp(dot(fV2, -uSunDir), 0.0, 1.0), ${petalShading ? '2.0' : '2.4'}) * smoothstep(0.05, 0.88, wrapL2);`}
          float tipTrans2 = smoothstep(${petalShading ? '0.16, 0.95' : '0.28, 0.98'}, vFolH);
          float tipSheen2 = tipTrans2 * ${petalShading ? 'wrapL2 * 0.38' : 'wrapL2 * 0.20'};
          ${isMobile && !petalShading && normalMode !== 'vfold3d' ? '' : `vec3 fH2 = normalize(uSunDir + fV2);
          float cuticleArc2 = smoothstep(0.38, 0.62, vFolH) * (1.0 - smoothstep(0.88, 1.0, vFolH) * 0.28);
          ${normalMode === 'vfold3d' ? 'float rL2 = max(0.0, 1.0 - abs(vFolU - 0.25) * 5.0); float rR2 = max(0.0, 1.0 - abs(vFolU - 0.75) * 5.0); float gM2 = max(0.0, 1.0 - abs(vFolU - 0.50) * 6.5); float dualRidge2 = (rL2 * rL2 + rR2 * rR2) * (1.0 - gM2 * gM2 * 0.85);' : ''}
          float nh2_raw = max(dot(fN2, fH2), 0.0);
          ${isMobile ? 'float nh2_sq = nh2_raw * nh2_raw; float nh2_4 = nh2_sq * nh2_sq; float nh2_8 = nh2_4 * nh2_4; float nhPow = nh2_8 * nh2_8;' : `float nhPow = pow(nh2_raw, ${normalMode === 'vfold3d' ? '18.0' : '16.0'});`}
          float specSheen2 = min(nhPow * ${normalMode === 'vfold3d' ? 'cuticleArc2 * (0.14 + 0.18 * dualRidge2)' : `tipTrans2 * ${petalShading ? '0.04' : '0.045'}`}, ${petalShading ? '0.04' : (normalMode === 'vfold3d' ? '0.30' : '0.045')});
          float gr1 = 1.0 - max(dot(fN2, fV2), 0.0);
          float grazing2 = min((gr1 * gr1 * gr1) * max(dot(fV2, -uSunDir), 0.0), 0.30);`}

          // Balanced warm afternoon sunlight (#fff0d4) + warm yellow-green backlit subsurface scattering (SSS) on sunlit blades
          reflectedLight.directDiffuse += uSssCol * diffuseColor.rgb * (min(backL2 * ${petalShading ? '0.72, 0.52' : '0.42, 0.28'}) * tipTrans2 + tipSheen2 + ${petalShading ? '0.06' : '0.09'}) * uSssAmt * cSh2 * sunLitMask;
          ${petalShading ? '' : (isMobile ? 'float wbM = clamp(dot(-fV2, uSunDir), 0.0, 1.0); float warmBackSss = wbM * wbM * 0.38 * vFolH; reflectedLight.directDiffuse += vec3(0.86, 0.96, 0.28) * diffuseColor.rgb * warmBackSss * cSh2 * sunLitMask;' : 'float warmBackSss = pow(clamp(dot(-fV2, uSunDir), 0.0, 1.0), 2.5) * 0.38 * vFolH; reflectedLight.directDiffuse += vec3(0.86, 0.96, 0.28) * diffuseColor.rgb * warmBackSss * cSh2 * sunLitMask;')}
          ${petalShading ? 'reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.941, 0.831) * (0.06 + 0.09 * wrapL2) * cSh2 * sunLitMask;' : (normalMode === 'vfold3d' ? 'float upperArc = smoothstep(0.32, 0.92, vFolH); reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.955, 0.810) * (0.18 + upperArc * 0.34) * cSh2 * sunLitMask;' : 'float farTuftZ = smoothstep(50.0, 68.0, -vFolWorldPos.z); float mgSunLift = smoothstep(4.0, 22.0, -vFolWorldPos.z) * 0.10; reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.945, 0.825) * (0.14 + mgSunLift + farTuftZ * 0.08 + tipTrans2 * mix(0.18, 0.08, farTuftZ)) * cSh2 * sunLitMask;')}
          ${isMobile && !petalShading && normalMode !== 'vfold3d' ? '' : `${isLambertMobile ? 'reflectedLight.directDiffuse' : 'reflectedLight.directSpecular'} += vec3(0.96, 1.00, 0.74) * specSheen2 * ${normalMode === 'vfold3d' ? '1.35' : 'uSssAmt'} * cSh2 * sunLitMask;
          ${petalShading ? '' : 'reflectedLight.directDiffuse += vec3(0.94, 1.00, 0.62) * grazing2 * tipTrans2 * 0.14 * uSssAmt * cSh2 * sunLitMask;'}`}

          // Airy sky-lit cast tree shadow floor (0.44) with cool #7ea8dc sky-blue ambient bounce + warm grass bounce
          ${petalShading
            ? 'reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.82, 0.88, 0.98), inCastShadowF);'
            : 'float tipCalm = mix(1.0, 0.90, smoothstep(0.55, 1.0, vFolH) * inCastShadowF); float shadowFloorLiftF = mix(0.44, 0.0, sunLitMask); reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(1.08, 1.22, 1.48) * tipCalm, inCastShadowF); reflectedLight.indirectDiffuse += (diffuseColor.rgb + vec3(0.024, 0.036, 0.052)) * (vec3(0.210, 0.391, 0.715) * 0.88 + vec3(0.068, 0.112, 0.030) * 0.42) * shadowFloorLiftF * mix(0.88, 1.0, vFolH); reflectedLight.directDiffuse *= mix(0.84, 1.0, vOakAO); reflectedLight.indirectDiffuse *= mix(0.82, 1.0, vOakAO);'}
        }
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = length(cameraPosition - vFolWorldPos);
        float expAerial = (1.0 - exp(-max(0.0, dist - 50.0) * 0.0075)) * 0.22;
        float aerial = max(expAerial, smoothstep(uHazeParams.x, uHazeParams.y, dist) * uHazeParams.z);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, aerial);
      `)
      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
        ${isMobile ? 'if (uInReflPass < 0.5) { gl_FragColor.rgb = applyMobileFilmicGrade(gl_FragColor.rgb); }' : ''}
      `);
  };
}

// =========================================================================
// 5. TIER-1 SMOOTH 3-SEGMENT CONTINUOUS BEZIER 3D GRASS CLUMP (5 TRIS/BLADE)
// =========================================================================
// 4 height levels (t = 0, 0.33, 0.67, 1.0) -> 5 tris/blade (-29% tris/blade for ultra-tight 2-ring clipmap!)
function buildLongCurvy3DGrassGeo(opts = {}) {
  const {
    isMobile = false,
    totalBlades = isMobile ? 9 : 11,
    widthMul = 1.0,
    spreadMin = 0.28,
    spreadMax = 0.34,
    seed = isMobile ? 29311 : 19307,
  } = opts;
  const positions = [], normals = [], uvs = [], colors = [], bladeSides = [], bladeAxes = [], indices = [];
  const rng = createRng(seed);

  // Sunlit pastoral yellow-green / emerald-lime upper 60% (#5f8f26 -> #8cb83a) over deep shaded roots (#1a310e)
  // plus ~18-20% dry golden-ochre straw/thatch blades (#8c7a3e -> #a69252)
  const colRoot  = new THREE.Color('#1a310e');
  const colLower = new THREE.Color('#3c661b');
  const colMid   = new THREE.Color('#5f8f26');
  const colTip   = new THREE.Color('#8cb83a');
  // Compensated warm golden-tan dry straw (#b89b52-#d4ba6c post-tint after green instanceColor multiplication!)
  const colStrawRoot = new THREE.Color().setRGB(0.32, 0.12, 0.14);
  const colStrawMid  = new THREE.Color().setRGB(0.76, 0.27, 0.28);
  const colStrawTip  = new THREE.Color().setRGB(1.06, 0.40, 0.44);
  const tmpC = new THREE.Color();

  const segs = 3; // 3 smooth Bezier segs (4 height levels: t = 0, 0.33, 0.67, 1.0 -> 5 tris/blade!)

  // Smooth +/-26 deg curved cross-blade bent normals for soft dual-tone sunlight at half V-fold tri cost
  const rollRad = (26.0 * Math.PI) / 180.0;
  const cosRoll = Math.cos(rollRad);
  const sinRoll = Math.sin(rollRad);

  for (let b = 0; b < totalBlades; b++) {
    const ang = (b / totalBlades) * Math.PI * 2.0 + (rng() - 0.5) * 0.58;
    const isOuter = b >= Math.floor(totalBlades * 0.40);
    const radMax = isOuter ? (spreadMin + rng() * (spreadMax - spreadMin)) : (spreadMin * 0.72);
    const rad = Math.pow(rng(), 0.52) * radMax;
    const bx = Math.cos(ang) * rad;
    const bz = Math.sin(ang) * rad;

    // Varied natural yaw & restrained organic twist (+/-0.15 rad max prevents mid-blade edge-on collapse!)
    const yaw = ang + (rng() - 0.5) * 1.25;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const rx = -dz, rz = dx;

    // Silky arching grass blades (0.48..0.82 m main tiers, 0.38..0.52 m basal weave) for tight wall-to-wall coverage
    const tier = b / totalBlades;
    const len = tier < 0.22
      ? (0.38 + rng() * 0.14)
      : (tier < 0.66 ? (0.48 + rng() * 0.18) : (0.64 + rng() * 0.18));

    const w0 = (isMobile ? (0.0084 + rng() * 0.0028) * 1.25 : (0.0098 + rng() * 0.0032) * 1.18) * widthMul;

    // Gentle graceful curvature (tipReach = 0.40..0.60 * len) over 3 smooth Bezier segments
    const isLaidOver = tier < (isMobile ? 0.34 : 0.28);
    const tipReach = isLaidOver
      ? (len * (0.48 + rng() * 0.12))
      : (len * (0.40 + rng() * 0.16));
    const ctrlReach = tipReach * (0.44 + rng() * 0.08);
    const ctrlH = isLaidOver ? (len * (0.50 + rng() * 0.10)) : (len * (0.58 + rng() * 0.12));
    const tipH  = isLaidOver ? (len * (0.28 + rng() * 0.12)) : (len * (0.40 + rng() * 0.16));

    // Deterministic ~18-20% dry golden straw ratio across Ring A & Ring B
    const isStraw = (b === 2) || (totalBlades >= 9 && b === 7);
    const twistAmt = (rng() - 0.5) * 0.30;
    const shadeVar = 0.95 + rng() * 0.11;

    const base = positions.length / 3;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const omt = 1.0 - t;

      // Smooth quadratic Bezier arch rooted deeply at y = -0.10m so blades never float on sloped banks
      const reach = 2.0 * omt * t * ctrlReach + t * t * tipReach;
      const y = -0.10 + 2.0 * omt * t * (ctrlH + 0.06) + t * t * (tipH + 0.06);

      // Analytical Bezier tangent for true curved blade-face normal
      const dReach = 2.0 * omt * ctrlReach + 2.0 * t * (tipReach - ctrlReach);
      const dY     = 2.0 * omt * ctrlH     + 2.0 * t * (tipH - ctrlH);
      const tx = dx * dReach, ty = dY, tz = dz * dReach;

      const tw = twistAmt * t;
      const ct = Math.cos(tw), st = Math.sin(tw);
      const sideX = rx * ct + dx * st;
      const sideZ = rz * ct + dz * st;

      // Blade-face normal = normalize(side x tangent), pointing upward/outward
      let fnx = -sideZ * ty;
      let fny = sideZ * tx - sideX * tz;
      let fnz = sideX * ty;
      const fnLen = Math.hypot(fnx, fny, fnz) || 1.0;
      fnx /= fnLen; fny /= fnLen; fnz /= fnLen;
      if (fny < 0.0) { fnx = -fnx; fny = -fny; fnz = -fnz; }

      // Curved cross-blade bent normals (+/-26 deg outward roll on left vs right edges)
      let nlx = fnx * cosRoll - sideX * sinRoll;
      let nly = fny * cosRoll;
      let nlz = fnz * cosRoll - sideZ * sinRoll;
      const nll = Math.hypot(nlx, nly, nlz) || 1.0;
      nlx /= nll; nly /= nll; nlz /= nll;

      let nrx = fnx * cosRoll + sideX * sinRoll;
      let nry = fny * cosRoll;
      let nrz = fnz * cosRoll + sideZ * sinRoll;
      const nrl = Math.hypot(nrx, nry, nrz) || 1.0;
      nrx /= nrl; nry /= nrl; nrz /= nrl;

      const cx = bx + dx * reach;
      const cz = bz + dz * reach;
      // Graceful taper via pow(1.0 - t, 0.92) to pointed tip (paired with screen-space min half-width to eliminate 1px tip stippling)
      const hw = w0 * Math.pow(Math.max(0.0, 1.0 - t), 0.92);

      // 4-stop Lake District chlorophyll root-to-tip gradient (or warm golden straw)
      if (isStraw) {
        if (t < 0.5) tmpC.copy(colStrawRoot).lerp(colStrawMid, t * 2.0);
        else tmpC.copy(colStrawMid).lerp(colStrawTip, (t - 0.5) * 2.0);
      } else {
        if (t < 0.333) tmpC.copy(colRoot).lerp(colLower, t * 3.0);
        else if (t < 0.667) tmpC.copy(colLower).lerp(colMid, (t - 0.333) * 3.0);
        else tmpC.copy(colMid).lerp(colTip, (t - 0.667) * 3.0);
      }
      tmpC.multiplyScalar(shadeVar);

      if (s < segs) {
        positions.push(
          cx - sideX * hw, y, cz - sideZ * hw,
          cx + sideX * hw, y, cz + sideZ * hw
        );
        normals.push(nlx, nly, nlz, nrx, nry, nrz);
        uvs.push(0.0, t, 1.0, t);
        colors.push(tmpC.r, tmpC.g, tmpC.b, tmpC.r, tmpC.g, tmpC.b);
        bladeSides.push(-1.0, 1.0);
        bladeAxes.push(rx, rz, rx, rz);
      } else {
        // Sharp pointed 1-vertex tip
        positions.push(cx, y, cz);
        normals.push(fnx, fny, fnz);
        uvs.push(0.5, 1.0);
        colors.push(tmpC.r, tmpC.g, tmpC.b);
        bladeSides.push(0.0);
        bladeAxes.push(rx, rz);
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
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aBladeSide', new THREE.Float32BufferAttribute(bladeSides, 1));
  geo.setAttribute('aBladeAxis', new THREE.Float32BufferAttribute(bladeAxes, 2));
  geo.setIndex(indices);
  return geo;
}

// =========================================================================
// 6. TIER-2 HIGH-COVERAGE 2-CARD INTERLOCKING MEADOW CLUSTER (8 TRIS/CLUSTER)
// =========================================================================
function buildDenseTuftClusterGeo(widthScale = 1.0) {
  const positions = [], normals = [], uvs = [], indices = [];
  const rng = createRng(33409);

  // 2 wide, gently curved/angled interlocking lush meadow cards (~86-94 deg crossed, 8 tris total)
  // Wide 1.48-1.84m footprint x 0.48-0.72m height blends seamlessly into an unbroken grassland meadow!
  const cardWidths = [1.54 * widthScale, 1.68 * widthScale];
  const hBases = [0.50, 0.58];
  for (let c = 0; c < 2; c++) {
    const ang = c * (Math.PI * 0.5) + (rng() - 0.5) * 0.24;
    const tx = Math.cos(ang), tz = Math.sin(ang);     // along card width
    const nx = -tz, nz = tx;                          // outward normal / gentle arch direction
    const leanSign = c === 0 ? 1.0 : -1.0;
    const base = positions.length / 3;

    const h = hBases[c] + rng() * 0.14;               // 0.50..0.72 m
    const curveOut = (0.28 + rng() * 0.12) * leanSign;
    const radOff = (rng() - 0.5) * 0.10;
    const tanOff = (rng() - 0.5) * 0.12;
    const ox = nx * radOff + tx * tanOff;
    const oz = nz * radOff + tz * tanOff;

    const cardWidth = cardWidths[c];
    const hw0 = cardWidth * 0.48;
    const hw1 = cardWidth * 0.54;
    const hw2 = cardWidth * 0.60;

    const cnLen = Math.hypot(nx * 0.58, 0.81, nz * 0.58);
    const cnx = (nx * 0.58) / cnLen, cny = 0.81 / cnLen, cnz = (nz * 0.58) / cnLen;

    // Row 0: rooted below ground (v = 0) so tufts never float on slopes
    positions.push(
      ox - tx * hw0, -0.08, oz - tz * hw0,
      ox + tx * hw0, -0.08, oz + tz * hw0
    );
    normals.push(cnx, cny, cnz, cnx, cny, cnz);
    uvs.push(0, 0, 1, 0);

    // Row 1: mid-height gentle outward arch (v = 0.52)
    const o1x = ox + nx * curveOut * 0.42;
    const o1z = oz + nz * curveOut * 0.42;
    positions.push(
      o1x - tx * hw1, h * 0.54, o1z - tz * hw1,
      o1x + tx * hw1, h * 0.54, o1z + tz * hw1
    );
    normals.push(cnx, cny, cnz, cnx, cny, cnz);
    uvs.push(0, 0.52, 1, 0.52);

    // Row 2: lush arching crown (v = 1.0)
    const o2x = ox + nx * curveOut;
    const o2z = oz + nz * curveOut;
    positions.push(
      o2x - tx * hw2, h, o2z - tz * hw2,
      o2x + tx * hw2, h, o2z + tz * hw2
    );
    normals.push(cnx, cny, cnz, cnx, cny, cnz);
    uvs.push(0, 1, 1, 1);

    // 2 quads = 4 triangles per card -> 8 tris/cluster
    indices.push(
      base, base + 1, base + 2,
      base + 1, base + 3, base + 2,
      base + 2, base + 3, base + 4,
      base + 3, base + 5, base + 4
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// =========================================================================
// 7. HIGH-DETAIL 3D CUPPED POPPIES & BUTTERCUPS WITH ROOTED STEMS
// =========================================================================
function build3DPoppyClusterGeo() {
  const positions = [], normals = [], uvs = [], indices = [];
  const rng = createRng(88421);

  const heads = 4;
  for (let s = 0; s < heads; s++) {
    const yaw = (s / heads) * Math.PI * 2.0 + rng() * 0.8;
    const dist = 0.06 + rng() * 0.24;
    const h = 0.36 + rng() * 0.20;
    const bx = Math.sin(yaw) * dist * 0.35;
    const bz = Math.cos(yaw) * dist * 0.35;
    const tx = Math.sin(yaw) * dist;
    const tz = Math.cos(yaw) * dist;

    // Delicate 2-plane crossed stem grounding flower head cleanly inside the meadow grass
    const sb = positions.length / 3;
    positions.push(
      bx - 0.006, -0.08, bz,
      bx + 0.006, -0.08, bz,
      tx, h - 0.008, tz,
      bx, -0.08, bz - 0.006,
      bx, -0.08, bz + 0.006,
      tx, h - 0.008, tz
    );
    normals.push(
      0, 0.5, 0.86, 0, 0.5, 0.86, 0, 0.5, 0.86,
      0.86, 0.5, 0, 0.86, 0.5, 0, 0.86, 0.5, 0
    );
    uvs.push(
      0.03, 0.03, 0.03, 0.03, 0.03, 0.03,
      0.03, 0.03, 0.03, 0.03, 0.03, 0.03
    );
    indices.push(sb, sb + 1, sb + 2, sb + 3, sb + 4, sb + 5);

    // ~35% smaller delicate blossom heads with varied 3D tilt away from flat camera-facing planes
    const rad = 0.045 + rng() * 0.015;
    const tiltX = (rng() - 0.5) * 0.96 + (s % 2 === 0 ? 0.18 : -0.18);
    const tiltZ = (rng() - 0.5) * 0.96;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, rng() * Math.PI * 2, tiltZ));
    const v = new THREE.Vector3();
    const base = positions.length / 3;

    const pts = [
      [-1, 0.52, -1], [0, 0.24, -1], [1, 0.52, -1],
      [-1, 0.24,  0], [0, -0.22, 0], [1, 0.24,  0],
      [-1, 0.52,  1], [0, 0.24,  1], [1, 0.52,  1],
    ];
    const nVec = new THREE.Vector3();
    for (let k = 0; k < 9; k++) {
      v.set(pts[k][0] * rad, pts[k][1] * rad, pts[k][2] * rad).applyQuaternion(q);
      positions.push(tx + v.x, h + v.y, tz + v.z);
      // Outward radial normal tilt so petals catch directional sunlight instead of reading as flat cutout discs
      nVec.set(pts[k][0] * 0.62, 0.78, pts[k][2] * 0.62).normalize().applyQuaternion(q);
      normals.push(nVec.x, nVec.y, nVec.z);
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
// 8. HIGH-DETAIL 3D BOTANICAL LUPINE SPIKE GEOMETRY
// =========================================================================
function build3DLupineSpikeGeo() {
  const positions = [], normals = [], uvs = [], indices = [];
  const rng = createRng(61209);

  const stalks = 2;
  for (let st = 0; st < stalks; st++) {
    const ox = st === 0 ? 0.0 : (rng() - 0.5) * 0.14;
    const oz = st === 0 ? 0.0 : (rng() - 0.5) * 0.14;
    const h = (st === 0 ? 0.68 : 0.48) + rng() * 0.18;
    const hw = 0.105;

    const leanX = (rng() - 0.5) * 0.24;
    const leanZ = (rng() - 0.5) * 0.24;
    for (let p = 0; p < 2; p++) {
      const ang = p * (Math.PI * 0.5) + st * 0.6;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const nx = -sa * 0.55, nz = ca * 0.55;
      const base = positions.length / 3;
      positions.push(
        ox - ca * hw,         -0.06, oz - sa * hw,
        ox + ca * hw,         -0.06, oz + sa * hw,
        ox + leanX - ca * hw,  h,    oz + leanZ - sa * hw,
        ox + leanX + ca * hw,  h,    oz + leanZ + sa * hw
      );
      normals.push(nx, 0.62, nz, -nx, 0.62, -nz, nx * 0.6, 0.88, nz * 0.6, -nx * 0.6, 0.88, -nz * 0.6);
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
// 9. 3D SMOOTH-NORMAL ROUNDED LAKELAND SLATE BOULDERS (ZERO FLAT FACETS!)
// =========================================================================
function buildShoreCobbleGeo() {
  // Weld non-indexed IcosahedronGeometry(0.36, 1) into an indexed 42-vertex / 80-tri mesh
  // so computeVertexNormals() averages smoothly across shared vertices with zero flat polygonal facets!
  const raw = new THREE.IcosahedronGeometry(0.36, 1);
  const rawPos = raw.attributes.position;
  const vertMap = new Map();
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < rawPos.count; i++) {
    const vx = rawPos.getX(i), vy = rawPos.getY(i), vz = rawPos.getZ(i);
    const key = `${Math.round(vx * 1000)},${Math.round(vy * 1000)},${Math.round(vz * 1000)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = positions.length / 3;
      vertMap.set(key, idx);
      // Smooth C-infinity rounded slate boulder contour (no sharp Math.abs creases)
      const n = 0.88
        + 0.14 * Math.sin(vx * 4.8 + vy * 3.9 - vz * 4.5)
        + 0.08 * Math.cos(vx * 7.6 - vz * 6.9 + vy * 3.1);
      const flatBottom = vy < 0 ? 0.58 : 0.74;
      positions.push(vx * n * 1.24, vy * n * flatBottom, vz * n * 1.06);
      const u = 0.5 + Math.atan2(vz, vx) / (Math.PI * 2.0);
      const v = 0.5 + Math.asin(Math.max(-1, Math.min(1, vy / 0.36))) / Math.PI;
      uvs.push(u, v);
    }
    indices.push(idx);
  }
  raw.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// =========================================================================
// 10. POPULATE ULTRA-DENSE GRASSLANDS, SHORELINE STONES & WILDFLOWER DRIFTS
// =========================================================================
export function createMeadowFoliage(sunDir, windUniforms) {
  const isMobileDev = (typeof window !== 'undefined') && (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 520);
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  group.updateMatrix();
  const rng = createRng(73109);
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  // World-space low-frequency 2D FBM noise for organic sage-to-dry-straw meadow clumping
  function hash2D(ix, iz) {
    let h = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
    return h - Math.floor(h);
  }
  function noise2D(x, z) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const ux = fx * fx * (3.0 - 2.0 * fx);
    const uz = fz * fz * (3.0 - 2.0 * fz);
    const a = hash2D(ix, iz), b = hash2D(ix + 1, iz);
    const c = hash2D(ix, iz + 1), d = hash2D(ix + 1, iz + 1);
    return (a + (b - a) * ux) + ((c - a) + (a - b - c + d) * ux) * uz;
  }
  function fbm2D(x, z) {
    return noise2D(x, z) * 0.56
      + noise2D(x * 2.07 + 3.1, z * 2.07 - 1.7) * 0.29
      + noise2D(x * 4.21 - 2.4, z * 4.21 + 5.2) * 0.15;
  }

  // --- A. 2-RING WORLD-LOCKED ULTRA-DENSE 3D GRASS CLIPMAP (3-SEG BEZIER = 5 TRIS/BLADE) ---
  // Desktop Ring A: 11.5x11.5m, 2,150 clumps x 11 blades (55 tris/clump = 118,250 tris -> 179 blades/m^2!)
  // Desktop Ring B: 22.0x22.0m, 1,850 clumps x  7 blades (35 tris/clump =  64,750 tris, seamless handoff!)
  // Mobile  Ring A:  8.2x 8.2m,   920 clumps x  9 blades (45 tris/clump =  41,400 tris -> 123 blades/m^2!)
  // Mobile  Ring B: 15.0x15.0m,   620 clumps x  5 blades (25 tris/clump =  15,500 tris, seamless handoff!)
  const terrainDataTex = getTerrainDataTexture();
  const PATCH_SIZE_A = isMobileDev ? 8.2 : 11.5;
  const PATCH_SIZE_B = isMobileDev ? 15.0 : 22.0;
  const TARGET_RING_A = isMobileDev ? 700 : 2150;
  const TARGET_RING_B = isMobileDev ? 320 : 1850;

  const bladeTex = createBotanicalBladeTexture();
  const colEmeraldHollow = new THREE.Color('#426a26');
  const colMidSward = new THREE.Color('#628832');
  const colGoldenFescue = new THREE.Color('#8c9e40');

  function make3DGrassMaterial(shaderOpts) {
    const mat = isMobileDev
      ? new THREE.MeshLambertMaterial({
          vertexColors: true,
          map: bladeTex,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshStandardMaterial({
          vertexColors: true,
          map: bladeTex,
          roughness: 0.68,
          metalness: 0.0,
          side: THREE.DoubleSide,
        });
    attachMeadowFoliageShader(mat, sunDir, '#b8dc52', 0.58, windUniforms, 'grass-hero-3seg-clipmap', {
      hScale: 0.46,
      hazeStart: 68.0,
      hazeEnd: 180.0,
      hazeMax: 0.52,
      meadowMacroField: true,
      normalMode: 'vfold3d',
      softScanMap: false,
      cameraSmartLod3D: true,
      terrainDataTex,
      bladeViewFatten: true,
      isLambertMobile: isMobileDev,
      isMobile: isMobileDev,
      ...shaderOpts,
    });
    return mat;
  }

  function populateClipmapRing(geo, mat, patchSize, targetCount, scaleRange) {
    const gridX = Math.round(Math.sqrt(targetCount));
    const gridZ = Math.ceil(targetCount / gridX);
    const cellX = patchSize / gridX;
    const cellZ = patchSize / gridZ;
    const allCells = [];
    for (let gy = 0; gy < gridZ; gy++) {
      for (let gx = 0; gx < gridX; gx++) {
        allCells.push([gx, gy]);
      }
    }
    for (let i = allCells.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = allCells[i];
      allCells[i] = allCells[j];
      allCells[j] = tmp;
    }
    const inst = new THREE.InstancedMesh(geo, mat, targetCount);
    inst.castShadow = false;
    inst.receiveShadow = !isMobileDev;
    inst.frustumCulled = false; // Essential: world-locked GPU wrap moves clumps around live cameraPosition.xz!
    for (let i = 0; i < targetCount; i++) {
      const [gx, gy] = allCells[i];
      const lx = -patchSize * 0.5 + (gx + 0.08 + rng() * 0.84) * cellX;
      const lz = -patchSize * 0.5 + (gy + 0.08 + rng() * 0.84) * cellZ;
      const s = scaleRange[0] + rng() * scaleRange[1];
      dummy.position.set(lx, 0.0, lz);
      dummy.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.08);
      dummy.scale.set(s * (1.02 + rng() * 0.22), s * (0.94 + rng() * 0.24), s * (1.02 + rng() * 0.22));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      const v = 0.94 + rng() * 0.14;
      const fescueMix = rng() < 0.24 ? (0.28 + rng() * 0.24) : 0.0;
      const hollowMix = rng() < 0.26 ? (0.22 + rng() * 0.20) : 0.0;
      tint.copy(colMidSward)
        .lerp(colEmeraldHollow, hollowMix)
        .lerp(colGoldenFescue, fescueMix);
      tint.setRGB(
        Math.max(0.16, tint.r * 1.58 * v),
        Math.max(0.24, tint.g * 1.64 * v),
        Math.max(0.08, tint.b * 1.42 * v)
      );
      inst.setColorAt(i, tint);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.matrixAutoUpdate = false;
    inst.updateMatrix();
    group.add(inst);
    return inst;
  }

  // Ring A — Ultra-Dense Near 3D Carpet (179 blades/m^2 desktop, 123 blades/m^2 mobile)
  const grassGeoA = buildLongCurvy3DGrassGeo({
    isMobile: isMobileDev,
    totalBlades: isMobileDev ? 9 : 11,
    widthMul: 1.0,
    spreadMin: 0.28,
    spreadMax: 0.34,
    seed: isMobileDev ? 29311 : 19307,
  });
  const grassMatA = make3DGrassMaterial({
    patchSize: PATCH_SIZE_A,
    fwdBiasMul: isMobileDev ? 0.54 : 0.36,
    lodFadeOut: isMobileDev ? [3.2, 4.3] : [4.2, 5.6],
    lodOutJit: isMobileDev ? 0.70 : 0.90,
    ringAIn: null,
  });
  populateClipmapRing(grassGeoA, grassMatA, PATCH_SIZE_A, TARGET_RING_A, isMobileDev ? [1.14, 0.28] : [1.02, 0.28]);

  // Ring B — Extended Visible 3D Grass (seamless Ring-A -> Ring-B handoff, 22m desktop / 15m mobile)
  const grassGeoB = buildLongCurvy3DGrassGeo({
    isMobile: isMobileDev,
    totalBlades: isMobileDev ? 5 : 7,
    widthMul: isMobileDev ? 1.38 : 1.22,
    spreadMin: 0.34,
    spreadMax: 0.44,
    seed: isMobileDev ? 37159 : 27409,
  });
  const grassMatB = make3DGrassMaterial({
    patchSize: PATCH_SIZE_B,
    fwdBiasMul: 0.42,
    lodFadeOut: isMobileDev ? [5.4, 7.3] : [8.2, 10.6],
    lodOutJit: isMobileDev ? 0.90 : 1.20,
    ringAIn: isMobileDev ? [2.8, 3.9, PATCH_SIZE_A, 0.54] : [3.8, 5.2, PATCH_SIZE_A, 0.36],
  });
  populateClipmapRing(grassGeoB, grassMatB, PATCH_SIZE_B, TARGET_RING_B, isMobileDev ? [1.20, 0.30] : [1.06, 0.32]);

  // --- B. TIER-2 WALL-TO-WALL STRATIFIED 2-CARD MEADOW CARPET (4,400 desktop / 1,450 mobile, 8 tris/cluster) ---
  // Vertex shader crossfades Tier-2 IN cleanly outside Ring-B patchCenterXZ (desktop 7.2..10.2m, mobile 4.6..6.9m)
  const tuftTex = createDenseGrassTuftTexture(isMobileDev);
  const tuftGeo = buildDenseTuftClusterGeo(isMobileDev ? 1.46 : 1.14);
  const tuftMat = isMobileDev
    ? new THREE.MeshLambertMaterial({
        map: tuftTex,
        alphaTest: 0.28,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshStandardMaterial({
        map: tuftTex,
        alphaTest: 0.28,
        roughness: 0.86,
        metalness: 0.0,
        side: THREE.DoubleSide,
      });
  attachMeadowFoliageShader(tuftMat, sunDir, '#c2c86c', 0.52, windUniforms, 'grass-tufts-lod', {
    hScale: 0.58,
    hazeStart: 68.0,
    hazeEnd: 180.0,
    hazeMax: 0.52,
    meadowMacroField: true,
    taperFarHill: true,
    topDownSplay: true,
    grazingFix: true,
    normalMode: 'tuft2d',
    patchSize: PATCH_SIZE_B,
    fwdBiasMul: 0.42,
    lodFadeIn: isMobileDev ? [4.6, 6.9] : [7.2, 10.2],
    mobileDistComp: isMobileDev,
    isLambertMobile: isMobileDev,
    isMobile: isMobileDev,
  });

  function getTerrainSlope(x, z) {
    const dx = (getTerrainHeight(x + 1.0, z) - getTerrainHeight(x - 1.0, z)) * 0.5;
    const dz = (getTerrainHeight(x, z + 1.0) - getTerrainHeight(x, z - 1.0)) * 0.5;
    return Math.hypot(dx, dz);
  }
  function isGreenMeadowSpot(x, z, y) {
    if (y - WATER_LEVEL < 0.04) return false;
    if (y > 18.0) return false;
    const slope = getTerrainSlope(x, z);
    if (slope > 0.65) return false;
    return true;
  }

  const TARGET_TUFTS = isMobileDev ? 920 : 3400;
  const hillGrassSpots = [];

  // Pass 1: Full-Land Jittered Stratified Grid (every grid cell on land gets a lush interlocking tuft — zero Poisson voids!)
  const domXMin = isMobileDev ? -46.0 : -58.0;
  const domXMax = isMobileDev ?  46.0 :  58.0;
  const domZMin = isMobileDev ? -66.0 : -68.0;
  const domZMax = 22.0;
  // Size grid so valid land cells (~95% of total cells after excluding pond) fill ~94-96% of TARGET_TUFTS cleanly
  const gridCols = isMobileDev ? 32 : 64;
  const gridRows = isMobileDev ? 30 : 56;
  const spanX = domXMax - domXMin;
  const spanZ = domZMax - domZMin;

  for (let gz = 0; gz < gridRows; gz++) {
    for (let gx = 0; gx < gridCols; gx++) {
      const uRaw = (gx + 0.14 + rng() * 0.72) / gridCols;
      const vRaw = (gz + 0.14 + rng() * 0.72) / gridRows;
      // Gentle center-focus stratification so near/mid banks and visible slopes are extra lush while covering all flanks
      const sx = uRaw * 2.0 - 1.0;
      const wx = isMobileDev ? (0.80 * sx + 0.20 * sx * sx * sx) : (0.88 * sx + 0.12 * sx * sx * sx);
      const x = (domXMin + domXMax) * 0.5 + wx * (spanX * 0.5);
      const z = domZMax - vRaw * spanZ;

      const sd = getPondSignedDistance(x, z);
      if (sd <= 0.12) continue;
      const y = getTerrainHeight(x, z);
      if (!isGreenMeadowSpot(x, z, y)) continue;

      const distFactor = smoothstep(4.0, 48.0, Math.max(0.0, -z + 6.0));
      const flankBoost = smoothstep(22.0, 46.0, Math.abs(x)) * 0.24;
      const crestFade = 1.0 - smoothstep(60.0, 72.0, -z);
      const shoreTaper = smoothstep(0.12, 0.58, sd);
      const baseScale = (isMobileDev ? 1.12 : 1.02)
        * (0.96 + rng() * 0.26)
        * (1.0 + distFactor * 0.34 + flankBoost)
        * (0.62 + 0.38 * shoreTaper);
      hillGrassSpots.push({ x, y: y - 0.05, z, s: baseScale, crestFade, shY: 0.52 + 0.48 * shoreTaper });
    }
  }

  // Pass 2: Top up remaining ~4-6% budget with extra interlocking tufts right along near/mid lake banks & far slopes
  let safety = 0;
  const maxSafety = isMobileDev ? 12000 : 24000;
  while (hillGrassSpots.length < TARGET_TUFTS && safety < maxSafety) {
    safety++;
    let x, z;
    if (rng() < 0.55) {
      // Mid-ground slopes across the lake (z: -6..-52)
      z = -6.0 - rng() * 46.0;
      x = -36.0 + rng() * 72.0;
    } else {
      // Near & side banks around lake perimeter (z: +20..-14)
      z = 20.0 - rng() * 34.0;
      x = -26.0 + rng() * 52.0;
    }
    const sd = getPondSignedDistance(x, z);
    if (sd <= 0.12) continue;
    const y = getTerrainHeight(x, z);
    if (!isGreenMeadowSpot(x, z, y)) continue;
    const distFactor = smoothstep(4.0, 48.0, Math.max(0.0, -z + 6.0));
    const crestFade = 1.0 - smoothstep(60.0, 72.0, -z);
    const shoreTaper = smoothstep(0.12, 0.58, sd);
    const baseScale = (isMobileDev ? 1.12 : 1.02)
      * (0.96 + rng() * 0.26)
      * (1.0 + distFactor * 0.34)
      * (0.62 + 0.38 * shoreTaper);
    hillGrassSpots.push({ x, y: y - 0.05, z, s: baseScale, crestFade, shY: 0.52 + 0.48 * shoreTaper });
  }

  // If stratified grid slightly exceeded TARGET_TUFTS, uniformly thin without creating an edge strip
  if (hillGrassSpots.length > TARGET_TUFTS) {
    for (let i = hillGrassSpots.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = hillGrassSpots[i];
      hillGrassSpots[i] = hillGrassSpots[j];
      hillGrassSpots[j] = tmp;
    }
    hillGrassSpots.length = TARGET_TUFTS;
  }

  const hillGrassInst = new THREE.InstancedMesh(tuftGeo, tuftMat, hillGrassSpots.length);
  hillGrassInst.castShadow = false;
  hillGrassInst.receiveShadow = !isMobileDev;
  hillGrassSpots.forEach((g, i) => {
    const wx = noise2D(g.x * 0.05 + 2.1, g.z * 0.05 + 7.4) - 0.5;
    const wz = noise2D(g.x * 0.05 + 6.3, g.z * 0.05 + 1.9) - 0.5;
    const macroN = fbm2D(g.x * 0.068 + wx * 1.6, g.z * 0.068 + wz * 1.6);
    const microN = noise2D(g.x * 0.24 - 1.3, g.z * 0.24 + 3.7);
    const clumpField = macroN * 0.76 + microN * 0.24;
    const fescueDrift = smoothstep(0.50, 0.78, clumpField);
    const cloverHollow = 1.0 - smoothstep(0.24, 0.52, clumpField);
    const heightMul = 0.58 + smoothstep(0.22, 0.80, clumpField) * 0.84;

    dummy.position.set(g.x, g.y, g.z);
    dummy.rotation.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.12);
    const cf = g.crestFade !== undefined ? g.crestFade : 1.0;
    const farZ = smoothstep(50.0, 74.0, -g.z);
    const shY = g.shY !== undefined ? g.shY : 1.0;
    dummy.scale.set(
      g.s * (1.02 + rng() * 0.24) * (0.94 + fescueDrift * 0.18),
      g.s * shY * (0.88 + rng() * 0.24) * heightMul,
      g.s * (1.02 + rng() * 0.24) * (0.94 + fescueDrift * 0.18)
    );
    dummy.updateMatrix();
    hillGrassInst.setMatrixAt(i, dummy.matrix);

    const v = 0.92 + rng() * 0.16;
    tint.copy(colMidSward)
      .lerp(colEmeraldHollow, cloverHollow * 0.55 * (1.0 - farZ * 0.85))
      .lerp(colGoldenFescue, fescueDrift * 0.58 + farZ * 0.18);
    // Matched 1:1 with Tier-1 grass & underlying sunlit Lake District pasture (rich emerald/olive, never bleached!)
    const farLift = 1.0 + farZ * 0.22 + (1.0 - cf) * 0.10;
    tint.setRGB(tint.r * 1.56 * v * farLift, tint.g * 1.60 * v * farLift, tint.b * 1.40 * v * farLift);
    hillGrassInst.setColorAt(i, tint);
  });
  hillGrassInst.instanceMatrix.needsUpdate = true;
  if (hillGrassInst.instanceColor) hillGrassInst.instanceColor.needsUpdate = true;
  hillGrassInst.matrixAutoUpdate = false;
  hillGrassInst.updateMatrix();
  group.add(hillGrassInst);

  // --- C. 7 ORGANIC CLUSTERS OF DAMP MOSSY LAKE DISTRICT BLUE-GREY SLATE BOULDERS ---
  const rockGeo = buildShoreCobbleGeo();
  const rockMat = new THREE.MeshStandardMaterial({
    map: REAL_SCANS.pondBedDiff,
    normalMap: REAL_SCANS.pondBedNor,
    normalScale: new THREE.Vector2(isMobileDev ? 0.28 : 0.90, isMobileDev ? 0.28 : 0.90),
    roughness: 0.82,
    metalness: 0.0,
  });
  rockMat.customProgramCacheKey = () => `meadow-shore-slate-v6-water2-${isMobileDev ? 'm' : 'd'}`;
  rockMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCloudTime = CLOUD_SHADOW_UNIFORMS.uTime;
    shader.uniforms.uCloudSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudCover = CLOUD_SHADOW_UNIFORMS.uCloudCover;
    shader.uniforms.uWaterY = { value: WATER_LEVEL };
    shader.uniforms.uInReflPass = MOBILE_GRADE_UNIFORMS.uInReflPass;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockWorldPos;\nvarying vec3 vRockWorldNorm;')
      .replace('#include <worldpos_vertex>', /* glsl */ `
        #include <worldpos_vertex>
        vRockWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vRockWorldNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform float uWaterY;
        uniform float uInReflPass;
        varying vec3 vRockWorldPos;
        ${isMobileDev ? MOBILE_FILMIC_GRADE_GLSL : ''}
        varying vec3 vRockWorldNorm;
        ${CLOUD_SHADOW_GLSL}
        float slateFracture2D(vec2 p) {
          // Layered Lakeland slate cleavage & angular fracture micro-relief (clean macro-to-mid scale, zero distant speckle)
          vec2 q = mat2(0.86, -0.51, 0.51, 0.86) * p;
          float n1 = csNoise(vec2(q.x * 2.2, q.y * 4.4));
          float r1 = 1.0 - abs(n1 * 2.0 - 1.0);
          float n2 = csNoise(q * 6.8 + vec2(2.3, -1.9));
          float r2 = 1.0 - abs(n2 * 2.0 - 1.0);
          return r1 * 0.62 + r2 * 0.38;
        }
        float triplanarSlateHeight(vec3 p, vec3 n) {
          vec3 w = pow(abs(n), vec3(3.0));
          w /= max(w.x + w.y + w.z, 0.001);
          return slateFracture2D(p.zy) * w.x + slateFracture2D(p.xz) * w.y + slateFracture2D(p.xy) * w.z;
        }
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        {
          // Tactile weathered Lake District fractured slate with rugged crevice darkening & crisp olive moss caps
          vec3 rN = normalize(vRockWorldNorm);
          float slateH = triplanarSlateHeight(vRockWorldPos, rN);
          float microH = csNoise(vRockWorldPos.xz * 18.0 + vec2(vRockWorldPos.y * 9.0, -2.4));
          float creviceMask = smoothstep(0.46, 0.16, slateH);
          float ridgeMask   = smoothstep(0.62, 0.90, slateH);

          float rockLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          vec3 slateCrevice = ${isMobileDev ? 'vec3(0.052, 0.056, 0.054)' : 'vec3(0.034, 0.037, 0.036)'}; // Weathered slate fissure (smooth & stipple-free on mobile)
          vec3 slateDark    = vec3(0.088, 0.094, 0.088); // Damp Lakeland grey-slate
          vec3 slateLight   = vec3(0.188, 0.178, 0.156); // Sun-grazed mineral ridge
          float grain = clamp(rockLuma * 0.85 + slateH * 0.72 + (microH - 0.5) * ${isMobileDev ? '0.12' : '0.24'}, 0.0, 1.0);
          vec3 slateCol = mix(slateDark, slateLight, grain);
          slateCol = mix(slateCol, slateCrevice, creviceMask * ${isMobileDev ? '0.42' : '0.68'});
          slateCol += vec3(0.016, 0.015, 0.013) * ridgeMask;

          // Natural wet darkening near waterline
          float wetBand = 1.0 - smoothstep(uWaterY - 0.04, uWaterY + 0.22, vRockWorldPos.y);
          slateCol *= mix(1.0, 0.48, wetBand);

          // Crisp olive moss caps on upward-facing normals (dot(N, up) > 0.58)
          float mossN1 = csNoise(vRockWorldPos.xz * 3.1 + vec2(1.7, -2.3));
          float mossN2 = csNoise(vRockWorldPos.xz * 9.5 + vec2(-2.9, 4.1));
          float mossPatch = smoothstep(0.32, 0.68, mossN1 * 0.68 + mossN2 * 0.32);
          float upMoss = smoothstep(0.58, 0.80, rN.y) * smoothstep(uWaterY + 0.02, uWaterY + 0.18, vRockWorldPos.y) * mossPatch;
          vec3 mossDark = vec3(0.056, 0.092, 0.030);
          vec3 mossSun  = vec3(0.118, 0.162, 0.048);
          vec3 mossCol  = mix(mossDark, mossSun, mossN2);
          slateCol = mix(slateCol, mossCol, upMoss * 0.82);

          float cSh = getVolumetricCloudShadow(vRockWorldPos);
          diffuseColor.rgb = slateCol * mix(vec3(0.88, 0.90, 0.90), vec3(1.0), cSh);
        }
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        ${isMobileDev ? '// Mobile: skip 2x2 screen-space dFdx/dFdy derivative bump so far-bank boulder edges & crevices render 100% smooth with zero black stippling' : `{
          // Distance-faded & clamped Mikkelsen screen-space triplanar fractured slate micro-bump (desktop only)
          float rockCamDist = length(cameraPosition - vRockWorldPos);
          float bumpFade = smoothstep(20.0, 5.5, rockCamDist);
          if (bumpFade > 0.01) {
            vec3 rN = normalize(vRockWorldNorm);
            float hSlate = triplanarSlateHeight(vRockWorldPos, rN);
            vec3 dPosX = dFdx(-vViewPosition);
            vec3 dPosY = dFdy(-vViewPosition);
            float dHx = dFdx(hSlate);
            float dHy = dFdy(hSlate);
            vec3 r1 = cross(dPosY, normal);
            vec3 r2 = cross(normal, dPosX);
            float det = dot(dPosX, r1);
            float absDet = abs(det);
            if (absDet > 1e-5) {
              vec3 surfGrad = sign(det) * (dHx * r1 + dHy * r2);
              float gradLen = length(surfGrad);
              float maxGrad = absDet * 0.45;
              if (gradLen > maxGrad) surfGrad *= maxGrad / max(gradLen, 1e-6);
              normal = normalize(absDet * normal - surfGrad * (0.48 * bumpFade));
            }
          }
        }`}
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        float wetBandR = 1.0 - smoothstep(uWaterY - 0.04, uWaterY + 0.22, vRockWorldPos.y);
        float mossCapR = smoothstep(0.58, 0.80, normalize(vRockWorldNorm).y) * smoothstep(uWaterY + 0.02, uWaterY + 0.18, vRockWorldPos.y);
        roughnessFactor = mix(mix(0.82, 0.42, wetBandR), 0.94, mossCapR * 0.72);
      `)
      .replace('#include <lights_fragment_end>', /* glsl */ `
        #include <lights_fragment_end>
        // Neutralize cool blue hemisphere tint so shoreline boulders never turn indigo
        reflectedLight.indirectDiffuse *= vec3(1.16, 1.05, 0.82);
      `)
      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
        ${isMobileDev ? 'if (uInReflPass < 0.5) { gl_FragColor.rgb = applyMobileFilmicGrade(gl_FragColor.rgb); }' : ''}
      `);
  };
  const rockSpots = [];
  // Irregular natural Lakeland slate boulder pockets (asymmetric clump spacing with open mossy shoreline gaps, varied 0.45x-1.65x sizes)
  const boulderClusterAngles = [-0.36, -0.04, 0.28, 0.64, 1.28, 3.46, 3.98, 4.28, 4.78, 5.26, 5.66];
  for (let c = 0; c < boulderClusterAngles.length; c++) {
    const baseAng = boulderClusterAngles[c];
    const isFarCove = baseAng >= 4.20 && baseAng <= 5.32;
    const rocksInCluster = isFarCove ? (c % 2 === 0 ? 11 : 8) : (8 + (c % 3));
    const angSpread = isFarCove ? (0.11 + (c % 2) * 0.05) : 0.24;
    for (let k = 0; k < rocksInCluster; k++) {
      const ang = baseAng + (rng() - 0.5) * angSpread;
      let rEst = 10.5;
      for (let it = 0; it < 8; it++) {
        const tx = Math.cos(ang) * rEst;
        const tz = -3.0 + Math.sin(ang) * rEst * 0.65;
        rEst -= getPondSignedDistance(tx, tz) * 0.55;
      }
      // Asymmetric pocket composition: 1-2 bold hero boulders (1.25x-1.65x) flanked by small cobbles (0.45x-0.85x) & shallow submerged stones
      const isHeroRock = k === 0 || (isFarCove && k === 1 && rng() > 0.35);
      const isSubmerged = k >= rocksInCluster - (isFarCove ? 4 : 3);
      const jitter = isSubmerged ? (-0.82 + rng() * 0.55) : (isHeroRock ? (-0.18 + rng() * 0.46) : (-0.34 + rng() * 0.92));
      const x = Math.cos(ang) * (rEst + jitter);
      const z = -3.0 + Math.sin(ang) * (rEst + jitter) * 0.65;
      const y = getTerrainHeight(x, z);
      if (y < WATER_LEVEL - 0.62 || y > WATER_LEVEL + 0.44) continue;
      const sizeScale = isHeroRock
        ? (1.22 + rng() * 0.43)
        : isSubmerged
          ? (0.45 + rng() * 0.42)
          : (0.45 + rng() * 0.55);
      rockSpots.push({ x, y: y - 0.14, z, s: sizeScale });
    }
  }
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockSpots.length);
  rockInst.castShadow = false;
  rockInst.receiveShadow = !isMobileDev;
  rockSpots.forEach((rk, i) => {
    dummy.position.set(rk.x, rk.y, rk.z);
    dummy.rotation.set((rng() - 0.5) * 0.38, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.38);
    dummy.scale.set(rk.s * (0.95 + rng() * 0.42), rk.s * (0.58 + rng() * 0.34), rk.s * (0.88 + rng() * 0.40));
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
    const shade = 0.86 + rng() * 0.26;
    tint.setRGB(shade * 1.02, shade * 1.00, shade * 0.92);
    rockInst.setColorAt(i, tint);
  });
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.matrixAutoUpdate = false;
  rockInst.updateMatrix();
  group.add(rockInst);

  // --- D. NATURAL BOTANICAL POPPIES & BUTTERCUPS (~18% DESATURATED FOR PHOTO HARMONY) ---
  const blossomTex = createBlossomTexture(isMobileDev);
  const poppyGeo = build3DPoppyClusterGeo();
  const poppyMat = new THREE.MeshStandardMaterial({
    map: blossomTex,
    alphaTest: 0.48,
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachMeadowFoliageShader(poppyMat, sunDir, '#ffd0a6', 0.94, windUniforms, 'poppy', {
    hScale: 0.44,
    hazeStart: 68.0,
    hazeEnd: 180.0,
    hazeMax: 0.52,
    petalShading: true,
    fadeFarDist: true,
    isMobile: isMobileDev,
  });

  // Domain-warped 2D FBM for organic wildflower drifts separated by lush open green grass
  function wildflowerDriftMask(x, z, seedOff = 0.0) {
    const wx = noise2D(x * 0.11 + 1.7 + seedOff, z * 0.11 + 9.2) - 0.5;
    const wz = noise2D(x * 0.11 + 8.3, z * 0.11 + 2.8 - seedOff) - 0.5;
    const v = fbm2D(x * 0.16 + wx * 1.45 + seedOff, z * 0.16 + wz * 1.45);
    return smoothstep(0.48, 0.76, v);
  }

  // 4 localized organic wildflower drifts positioned cleanly above the bottom HUD pill
  const wildflowerDrifts = [
    { cx: -6.4, cz: 9.5, rx: 2.9, rz: 1.9, bias: 'buttercup' },
    { cx: -2.0, cz: 9.7, rx: 2.7, rz: 1.8, bias: 'daisy' },
    { cx:  2.8, cz: 8.3, rx: 2.8, rz: 1.9, bias: 'campion' },
    { cx:  6.8, cz: 6.8, rx: 2.4, rz: 1.7, bias: 'buttercup' },
  ];
  const poppySpots = [];
  let poppyTries = 0;
  const targetPoppies = isMobileDev ? 70 : 88;
  while (poppySpots.length < targetPoppies && poppyTries < 4500) {
    poppyTries++;
    const dr = wildflowerDrifts[Math.floor(rng() * wildflowerDrifts.length)];
    const a = rng() * Math.PI * 2.0;
    const rad = Math.pow(rng(), 0.72);
    const x = dr.cx + Math.cos(a) * dr.rx * rad;
    const z = dr.cz + Math.sin(a) * dr.rz * rad;
    if (getPondSignedDistance(x, z) < 0.90) continue;
    const drift = wildflowerDriftMask(x, z, 0.0);
    if (drift <= 0.02 && rng() > 0.35) continue;
    // Authentic UK Lake District meadow species drifts: buttercup yellow, white oxeye daisy, muted magenta red campion
    const rKind = rng();
    let kind;
    if (rKind < 0.54) kind = dr.bias;
    else if (rKind < 0.78) kind = 'buttercup';
    else if (rKind < 0.90) kind = 'daisy';
    else kind = 'campion';
    const y = getTerrainHeight(x, z);
    poppySpots.push({ x, y: y - 0.02, z, s: 0.94 + rng() * 0.24, kind });
  }

  // Far-bank wildflower spots omitted (16-34m shader distance fade keeps far slope 100% confetti-free)

  const poppyInst = new THREE.InstancedMesh(poppyGeo, poppyMat, poppySpots.length);
  poppyInst.castShadow = false;
  poppyInst.receiveShadow = !isMobileDev;
  poppySpots.forEach((f, i) => {
    dummy.position.set(f.x, f.y, f.z);
    dummy.rotation.set(0, rng() * Math.PI * 2.0, 0);
    dummy.scale.setScalar(f.s);
    dummy.updateMatrix();
    poppyInst.setMatrixAt(i, dummy.matrix);
    if (f.kind === 'campion') {
      // Naturally muted magenta-rose UK red campion (~16% desaturated)
      tint.setHex(rng() > 0.40 ? 0xa65872 : 0xb26880);
    } else if (f.kind === 'daisy') {
      // Soft natural cream-white UK oxeye daisy
      tint.setHex(rng() > 0.45 ? 0xeae7dc : 0xe0dbcc);
    } else {
      // Grounded sunlit UK meadow buttercup (~16% desaturated)
      tint.setHex(rng() > 0.40 ? 0xd9c25b : 0xccb04c);
    }
    poppyInst.setColorAt(i, tint);
  });
  poppyInst.instanceMatrix.needsUpdate = true;
  if (poppyInst.instanceColor) poppyInst.instanceColor.needsUpdate = true;
  poppyInst.matrixAutoUpdate = false;
  poppyInst.updateMatrix();
  group.add(poppyInst);

  // --- E. BACKLIT NATURAL BOTANICAL LUPINE SPIRES (~18% DESATURATED) ---
  const lupineTex = createLupineSpikeTexture();
  const lupineGeo = build3DLupineSpikeGeo();
  const lupineMat = new THREE.MeshStandardMaterial({
    map: lupineTex,
    alphaTest: 0.46,
    roughness: 0.80,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachMeadowFoliageShader(lupineMat, sunDir, '#dcd4f0', 0.92, windUniforms, 'lupine', {
    hScale: 0.72,
    hazeStart: 68.0,
    hazeEnd: 180.0,
    hazeMax: 0.52,
    petalShading: true,
    fadeFarDist: true,
    isMobile: isMobileDev,
  });

  const lupineSpots = [];
  let lupineTries = 0;
  while (lupineSpots.length < 22 && lupineTries < 2200) {
    lupineTries++;
    const dr = wildflowerDrifts[Math.floor(rng() * wildflowerDrifts.length)];
    const a = rng() * Math.PI * 2.0;
    const rad = Math.pow(rng(), 0.70);
    const x = dr.cx + Math.cos(a) * dr.rx * 1.15 * rad;
    const z = dr.cz + Math.sin(a) * dr.rz * 1.15 * rad;
    if (getPondSignedDistance(x, z) < 0.95) continue;
    const y = getTerrainHeight(x, z);
    lupineSpots.push({ x, y: y - 0.02, z, s: 0.84 + rng() * 0.32 });
  }

  const lupineInst = new THREE.InstancedMesh(lupineGeo, lupineMat, lupineSpots.length);
  lupineInst.castShadow = false;
  lupineInst.receiveShadow = !isMobileDev;
  lupineSpots.forEach((f, i) => {
    dummy.position.set(f.x, f.y, f.z);
    dummy.rotation.set((rng() - 0.5) * 0.24, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.24);
    dummy.scale.set(f.s * (0.90 + rng() * 0.22), f.s * (0.82 + rng() * 0.34), f.s * (0.90 + rng() * 0.22));
    dummy.updateMatrix();
    lupineInst.setMatrixAt(i, dummy.matrix);
    // Dusty lavender-indigo (~25% softer saturation)
    tint.setHex(rng() > 0.45 ? 0xaba2c6 : 0x968cb6);
    lupineInst.setColorAt(i, tint);
  });
  lupineInst.instanceMatrix.needsUpdate = true;
  if (lupineInst.instanceColor) lupineInst.instanceColor.needsUpdate = true;
  lupineInst.matrixAutoUpdate = false;
  lupineInst.updateMatrix();
  group.add(lupineInst);

  // --- F. EMERGENT LAKESIDE REEDS & SEDGES (1 DRAW CALL, ~220 x 12 = 2,640 TRIS) ---
  function createLakesideReedTexture(isMobile = false) {
    const size = isMobile ? 256 : 512;
    const vSize = 512;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.scale(size / vSize, size / vSize);
    const rRng = createRng(67213);

    // 34 slender arching sedge/reed blades tapering cleanly upward
    for (let i = 0; i < 34; i++) {
      const u = (i + 0.15 + rRng() * 0.7) / 34;
      const bx = 56 + u * (vSize - 112);
      const archEnv = 0.65 + 0.35 * Math.sin(u * Math.PI);
      const h = (260 + rRng() * 230) * archEnv;
      const lean = (u - 0.5) * 165 + (rRng() - 0.5) * 85;
      const tipX = bx + lean;
      const tipY = vSize - h;
      const ctrlX = bx + lean * 0.32;
      const ctrlY = vSize - h * 0.62;
      const baseW = 7.5 + rRng() * 5.5;

      const grad = ctx.createLinearGradient(bx, vSize, tipX, tipY);
      const warm = rRng();
      grad.addColorStop(0.0, '#22361c');
      grad.addColorStop(0.45, warm > 0.3 ? '#46682c' : '#587230');
      grad.addColorStop(0.84, warm > 0.35 ? '#8ca046' : '#a8a252');
      grad.addColorStop(1.0, '#c6ba6a');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(bx - baseW * 0.5, vSize + 4);
      ctx.quadraticCurveTo(ctrlX - baseW * 0.22, ctrlY, tipX, tipY);
      ctx.quadraticCurveTo(ctrlX + baseW * 0.22, ctrlY, bx + baseW * 0.5, vSize + 4);
      ctx.closePath();
      ctx.fill();
    }

    // 4 slender cattail / reed seed heads tucked naturally among blades
    for (let k = 0; k < 4; k++) {
      const bx = 135 + k * 80 + (rRng() - 0.5) * 32;
      const h = 365 + rRng() * 105;
      const lean = (k - 1.5) * 38 + (rRng() - 0.5) * 24;
      const tipX = bx + lean;
      const tipY = vSize - h;
      const ctrlX = bx + lean * 0.38;
      const ctrlY = vSize - h * 0.58;

      ctx.strokeStyle = '#4e682c';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(bx, vSize);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      ctx.stroke();

      // Velvety dark umber bulrush head
      const hx = bx * 0.16 + ctrlX * 0.34 + tipX * 0.50;
      const hy = vSize * 0.16 + ctrlY * 0.34 + tipY * 0.50;
      const ang = Math.atan2(tipY - ctrlY, tipX - ctrlX) + Math.PI * 0.5;
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(ang);
      ctx.fillStyle = '#5a402c';
      ctx.beginPath();
      ctx.ellipse(0, 0, 6.2, 26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  function buildReedClusterGeo() {
    const positions = [], normals = [], uvs = [], indices = [];
    const rRng = createRng(51903);
    const cardCount = 3; // 3 curved crossed cards x 4 tris = 12 tris/cluster
    const cardWidth = 0.86;
    for (let c = 0; c < cardCount; c++) {
      const ang = (c / cardCount) * Math.PI + (rRng() - 0.5) * 0.30;
      const tx = Math.cos(ang), tz = Math.sin(ang);
      const nx = -tz, nz = tx;
      const leanSign = c % 2 === 0 ? 1.0 : -1.0;
      const h = 0.85 + rRng() * 0.32;
      const curveOut = (0.18 + rRng() * 0.10) * leanSign;
      const hw0 = cardWidth * 0.46, hw1 = cardWidth * 0.50, hw2 = cardWidth * 0.56;
      const base = positions.length / 3;
      positions.push(
        -tx * hw0, -0.14, -tz * hw0,
         tx * hw0, -0.14,  tz * hw0,
        nx * curveOut * 0.32 - tx * hw1, h * 0.52, nz * curveOut * 0.32 - tz * hw1,
        nx * curveOut * 0.32 + tx * hw1, h * 0.52, nz * curveOut * 0.32 + tz * hw1,
        nx * curveOut - tx * hw2, h, nz * curveOut - tz * hw2,
        nx * curveOut + tx * hw2, h, nz * curveOut + tz * hw2
      );
      for (let k = 0; k < 6; k++) normals.push(0, 1, 0);
      uvs.push(0, 0, 1, 0, 0, 0.52, 1, 0.52, 0, 1, 1, 1);
      indices.push(
        base, base + 1, base + 2, base + 1, base + 3, base + 2,
        base + 2, base + 3, base + 4, base + 3, base + 5, base + 4
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  const reedTex = createLakesideReedTexture(isMobileDev);
  const reedGeo = buildReedClusterGeo();
  const reedMat = new THREE.MeshStandardMaterial({
    map: reedTex,
    alphaTest: 0.30,
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachMeadowFoliageShader(reedMat, sunDir, '#f4da78', 0.85, windUniforms, 'lakeside-reeds', {
    hScale: 0.95,
    hazeStart: 64.0,
    hazeEnd: 175.0,
    hazeMax: 0.52,
    isMobile: isMobileDev,
  });

  const reedSpots = [];
  // Organic FBM-clumped irregular shoreline reed pockets (leaves natural open pebble/waterline stretches, zero tuft-gap rhythm!)
  function reedPocketDensity(x, z) {
    const wx = noise2D(x * 0.12 + 4.1, z * 0.12 - 2.3) - 0.5;
    const wz = noise2D(x * 0.12 - 3.7, z * 0.12 + 5.9) - 0.5;
    const macroBed = fbm2D(x * 0.17 + wx * 1.85, z * 0.17 + wz * 1.85);
    const subClump = fbm2D(x * 0.48 - 1.9, z * 0.48 + 3.2);
    return smoothstep(0.45, 0.74, macroBed * 0.78 + subClump * 0.22);
  }

  let reedTries = 0;
  while (reedSpots.length < 215 && reedTries < 2600) {
    reedTries++;
    const ang = rng() * Math.PI * 2.0;
    let rEst = 10.8;
    for (let it = 0; it < 8; it++) {
      const tx = Math.cos(ang) * rEst;
      const tz = -3.0 + Math.sin(ang) * rEst * 0.65;
      rEst -= getPondSignedDistance(tx, tz) * 0.55;
    }
    const radialOffset = -0.34 + rng() * 1.10;
    const cx = Math.cos(ang) * (rEst + radialOffset);
    const cz = -3.0 + Math.sin(ang) * (rEst + radialOffset) * 0.65;
    const pocket = reedPocketDensity(cx, cz);
    if (pocket <= 0.03 || rng() > pocket * pocket) continue;

    // Spawn 2-4 tightly nested asymmetric tufts inside each organic FBM reed pocket
    const burst = pocket > 0.62 ? (3 + (rng() > 0.45 ? 1 : 0)) : (1 + (rng() > 0.4 ? 1 : 0));
    for (let b = 0; b < burst && reedSpots.length < 215; b++) {
      const jAng = rng() * Math.PI * 2.0;
      const jRad = b === 0 ? 0.0 : (0.14 + rng() * 0.78);
      const x = cx + Math.cos(jAng) * jRad;
      const z = cz + Math.sin(jAng) * jRad;
      const sd = getPondSignedDistance(x, z);
      if (sd < -0.36 || sd > 0.62) continue;
      const fgClear = (z > 4.2 && Math.abs(x + 2.0) < 4.5) ? 0.68 : 1.0;
      const y = Math.min(getTerrainHeight(x, z), WATER_LEVEL + 0.14);
      // Wide 0.55x-1.45x organic scale range: taller in pocket cores, shorter wispy sedges at pocket edges
      const edgeScale = 0.55 + (0.35 + pocket * 0.55) * rng() + (b === 0 ? 0.18 : 0.0);
      reedSpots.push({ x, y: y - 0.05, z, s: Math.min(1.45, Math.max(0.55, edgeScale)) * fgClear });
    }
  }

  // Subtle organic emergent reed clusters tucked into the far-left & far-right boulder coves (softens far shoreline ribbon)
  const farCoveArcs = [
    { angMin: 3.44, angMax: 4.16, target: 20 }, // Far-left boulder cove
    { angMin: 5.28, angMax: 5.84, target: 18 }, // Far-right boulder cove
  ];
  for (const cove of farCoveArcs) {
    let added = 0;
    let tries = 0;
    while (added < cove.target && tries < 240) {
      tries++;
      const ang = cove.angMin + rng() * (cove.angMax - cove.angMin);
      let rEst = 10.8;
      for (let it = 0; it < 8; it++) {
        const tx = Math.cos(ang) * rEst;
        const tz = -3.0 + Math.sin(ang) * rEst * 0.65;
        rEst -= getPondSignedDistance(tx, tz) * 0.55;
      }
      const radOff = -0.26 + rng() * 0.72;
      const x = Math.cos(ang) * (rEst + radOff) + (rng() - 0.5) * 0.35;
      const z = -3.0 + Math.sin(ang) * (rEst + radOff) * 0.65 + (rng() - 0.5) * 0.35;
      const sd = getPondSignedDistance(x, z);
      if (sd < -0.32 || sd > 0.52) continue;
      const y = Math.min(getTerrainHeight(x, z), WATER_LEVEL + 0.12);
      const sc = 0.60 + rng() * 0.62;
      reedSpots.push({ x, y: y - 0.06, z, s: sc });
      added++;
    }
  }

  const reedInst = new THREE.InstancedMesh(reedGeo, reedMat, reedSpots.length);
  reedInst.castShadow = false;
  reedInst.receiveShadow = !isMobileDev;
  reedSpots.forEach((rd, i) => {
    dummy.position.set(rd.x, rd.y, rd.z);
    // Natural wind/waterward lean up to ~16 deg
    dummy.rotation.set((rng() - 0.5) * 0.28, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.28);
    const sx = rd.s * (0.82 + rng() * 0.36);
    const sy = rd.s * (0.78 + rng() * 0.44);
    const sz = rd.s * (0.82 + rng() * 0.36);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    reedInst.setMatrixAt(i, dummy.matrix);
    const v = 0.88 + rng() * 0.24;
    if (rng() < 0.25) {
      // ~25% warm dry ochre-tipped reeds for authentic wild shoreline variation
      tint.setRGB(v * (1.22 + rng() * 0.14), v * (1.06 + rng() * 0.10), v * (0.62 + rng() * 0.08));
    } else {
      const warm = rng() * 0.16;
      tint.setRGB(v * (0.94 + warm), v * (1.00 + warm * 0.35), v * (0.84 - warm * 0.25));
    }
    reedInst.setColorAt(i, tint);
  });
  reedInst.instanceMatrix.needsUpdate = true;
  if (reedInst.instanceColor) reedInst.instanceColor.needsUpdate = true;
  reedInst.matrixAutoUpdate = false;
  reedInst.updateMatrix();
  group.add(reedInst);

  return { group };
}
