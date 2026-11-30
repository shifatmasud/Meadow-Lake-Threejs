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

  // Sharpen alpha cutout edges so foreground petals read crisply without soft fringe
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (a > 0 && a < 255) {
      d[i + 3] = a < 96 ? 0 : Math.min(255, Math.round((a - 96) * 2.1));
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
    const tipX = bx + lean;
    const tipY = vSize - h;
    const ctrlX = bx + lean * 0.36;
    const ctrlY = vSize - h * 0.58;

    const grad = ctx.createLinearGradient(bx, vSize, tipX, tipY);
    // Harmonized Lake District fescue gradient: deep emerald-moss root -> natural olive-emerald mid -> warm olive-gold tips (no harsh mustard!)
    const r0 = Math.round(44 + hueShift * 7);
    const g0 = Math.round(72 + hueShift * 6);
    const b0 = Math.round(32 - hueShift * 3);

    const r1 = Math.round(76 + hueShift * 9);
    const g1 = Math.round(112 + hueShift * 7);
    const b1 = Math.round(48 - hueShift * 4);

    const r2 = Math.round(124 + hueShift * 10);
    const g2 = Math.round(152 + hueShift * 7);
    const b2 = Math.round(78 - hueShift * 4);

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

  // Layer 0: Rich low basal thatch mat (bottom ~22%) so widened silhouettes stay dense & grounded with zero sparse base gaps
  for (let i = 0; i < 24; i++) {
    const u = (i + 0.1 + rng() * 0.8) / 24;
    const bx = 14 + u * (vSize - 28);
    const h = 95 + rng() * 115;
    const lean = (u - 0.5) * 65 + (rng() - 0.5) * 85;
    const baseW = 24 + rng() * 16;
    drawBlade(bx, h, lean, baseW, (rng() - 0.6) * 1.1, 0.99);
  }

  // Layer 1: 60 dense dark cool basal thatch & crisscrossing under-blades (fills lower 75% with zero gaps)
  for (let i = 0; i < 60; i++) {
    const u = (i + rng() * 0.8) / 60;
    const bx = 16 + u * (vSize - 32);
    const h = 155 + rng() * 215;
    const lean = (u - 0.5) * 95 + (rng() - 0.5) * 105;
    const baseW = 19 + rng() * 14;
    drawBlade(bx, h, lean, baseW, (rng() - 0.5) * 1.4, 0.98);
  }

  // Layer 2: 84 dense overlapping gracefully curving meadow fescue blades
  const mainBlades = 84;
  for (let i = 0; i < mainBlades; i++) {
    const u = (i + 0.12 + rng() * 0.76) / mainBlades;
    const bx = 16 + u * (vSize - 32);
    const archEnv = 0.72 + 0.28 * Math.sin(u * Math.PI);
    const h = (255 + rng() * 235) * archEnv;
    const outward = (u - 0.5) * 140;
    const lean = outward + (rng() - 0.5) * 125;
    const baseW = 10.5 + rng() * 9.0;
    drawBlade(bx, h, lean, baseW, (rng() - 0.45) * 1.8, 1.0);
  }

  // Layer 3: 12 delicate tall meadow fescue seed heads / golden-ochre panicles
  for (let s = 0; s < 12; s++) {
    const u = (s + 0.5 + (rng() - 0.5) * 0.5) / 12;
    const bx = 54 + u * (vSize - 108);
    const h = 350 + rng() * 135;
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

  // Bleed-fill transparent alpha=0 pixels with olive-meadow green (58, 86, 36) to kill pale mipmap halo strips on far slopes
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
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
// 4. REAL-DATA GRASS & FLORA SHADER (SELF-SHADOW AO + HONEY-AMBER SSS + CLOUD SHADOWS)
// =========================================================================
function attachMeadowFoliageShader(mat, sunDirVec, sssHex, sssStrength, windUniforms, cacheTag, opts = {}) {
  const { hScale = 0.34, hazeStart = 56.0, hazeEnd = 165.0, hazeMax = 0.66, petalShading = false, fadeFarDist = false, meadowMacroField = false, taperFarHill = false, topDownSplay = false, grazingFix = false, camFaceNormal = false, mobileDistComp = false, isMobile = false } = opts;
  mat.customProgramCacheKey = () => `meadow-foliage-realbotany-v26-${cacheTag}-${isMobile ? 'm' : 'd'}`;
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

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nuniform float uWindAmp;\nuniform float uHScale;\nvarying vec3 vFolWorldPos;\nvarying vec3 vFolWorldNorm;\nvarying float vFolH;\nvarying float vPetalFade;\nvarying float vOakAO;\nvarying vec3 vMacroTint;\nvarying float vHillTaper;\nvarying float vCloudShadow;\n${CLOUD_SHADOW_GLSL}\n${OAK_CONTACT_AO_GLSL}\nfloat mfHash(vec2 p){vec3 a=fract(vec3(p.xyx)*vec3(0.1031,0.1030,0.0973));a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}\nfloat mfNoise(vec2 p){vec2 i=floor(p),f=fract(p);vec2 u=f*f*(3.0-2.0*f);return mix(mix(mfHash(i),mfHash(i+vec2(1.0,0.0)),u.x),mix(mfHash(i+vec2(0.0,1.0)),mfHash(i+vec2(1.0,1.0)),u.x),u.y);}`)
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vFolH = clamp((position.y + 0.08) / uHScale, 0.0, 1.0);
        vec3 instOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float camInstDist = length(cameraPosition - instOrigin);
        vPetalFade = ${fadeFarDist ? '(1.0 - smoothstep(16.0, 34.0, camInstDist)) * smoothstep(5.4, 6.8, camInstDist)' : '1.0'};
        vOakAO = ${petalShading ? '1.0' : 'getOakTrunkContactAO(instOrigin)'};
        vCloudShadow = getVolumetricCloudShadow(instOrigin);
        ${grazingFix ? `vec3 viewDirInst = normalize(cameraPosition - instOrigin);
        float topDownAmt = smoothstep(0.32, 0.82, abs(viewDirInst.y));
        vec3 worldCardNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        float edgeDot = abs(dot(worldCardNorm, viewDirInst));
        float edgeFactor = (1.0 - smoothstep(0.06, 0.54, edgeDot)) * (1.0 - topDownAmt * 0.35);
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
            transformed.xz += localCamRight.xz * (cardSide * 0.44 * edgeFactor * upperMask);
          }
        }` : ''}
        ${topDownSplay ? `vec3 toCam = normalize(cameraPosition - instOrigin);
        float topDown = smoothstep(0.32, 0.82, abs(toCam.y));
        if (topDown > 0.001 && vFolH > 0.1) {
          float rLen = length(transformed.xz);
          vec2 rDir = rLen > 0.001 ? transformed.xz / rLen : vec2(0.0, 1.0);
          float splayMask = smoothstep(0.10, 0.95, vFolH) * topDown;
          transformed.xz += rDir * (0.34 * splayMask);
          transformed.y *= mix(1.0, 0.78, splayMask * 0.65);
        }` : ''}
        ${mobileDistComp ? `float distComp = 1.0 + 0.18 * smoothstep(12.0, 44.0, camInstDist);
        transformed.xz *= distComp;
        transformed.y *= mix(1.0, distComp, 0.55);` : ''}
        ${fadeFarDist ? 'transformed *= vPetalFade;' : ''}
        ${taperFarHill ? 'float instJit = (mfHash(instOrigin.xz * 0.73 + vec2(11.3, -7.1)) - 0.5) * 14.0; float contourWave = (mfNoise(instOrigin.xz * 0.045) - 0.5) * 9.0; float hillTaper = 1.0 - smoothstep(52.0, 70.0, -instOrigin.z + instJit + contourWave); vHillTaper = hillTaper; if (hillTaper < 0.025) { transformed = vec3(0.0); } else { transformed.y *= hillTaper; transformed.xz *= mix(0.15, 1.0, sqrt(hillTaper)); }' : 'vHillTaper = 1.0;'}
        float gustWave = sin(uTime * 1.45 + dot(instOrigin.xz, vec2(0.22, 0.16))) * 0.65
                       + sin(uTime * 2.35 + dot(instOrigin.xz, vec2(0.54, -0.38)) + position.x * 1.4) * 0.35;
        float bend = vFolH * vFolH;
        float amp = (0.12 + uWindAmp * 1.25) * bend;
        transformed.x += gustWave * 0.18 * amp;
        transformed.z += cos(uTime * 1.20 + dot(instOrigin.xz, vec2(0.30, 0.24))) * 0.11 * amp;
        transformed.y -= abs(gustWave) * 0.04 * amp;
      `)
      .replace('#include <worldpos_vertex>', /* glsl */ `
        #include <worldpos_vertex>
        vFolWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vFolWorldNorm = ${camFaceNormal ? 'normalize(cameraPosition - vFolWorldPos)' : (petalShading ? 'normalize(mix(vec3(0.0, 1.0, 0.0), normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal), 0.86))' : (grazingFix ? 'normalize(mix(normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal), vec3(0.0, 1.0, 0.0), 0.84))' : 'vec3(0.0, 1.0, 0.0)'))};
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
          mt = mix(mt, mix(vec3(1.18, 1.08, 0.76), vec3(1.34, 1.18, 0.68), tipBias), mStraw * 0.58);
          float fgMask = smoothstep(2.0, 10.5, instOrigin.z);
          float mgMask = smoothstep(4.0, 18.0, -instOrigin.z);
          float farMatch = smoothstep(48.0, 66.0, -instOrigin.z);
          mt = mix(mt, vec3(1.0), farMatch * 0.82);
          mt *= mix(vec3(1.0), vec3(0.78, 0.87, 0.95), fgMask);
          mt *= mix(vec3(1.0), vec3(1.08, 1.05, 0.94), mgMask);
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
        varying vec3 vFolWorldPos;
        varying vec3 vFolWorldNorm;
        varying float vFolH;
        varying float vPetalFade;
        varying float vOakAO;
        varying vec3 vMacroTint;
        varying float vHillTaper;
        varying float vCloudShadow;
      `)
      .replace('#include <map_fragment>', /* glsl */ `
        ${fadeFarDist ? 'if (vPetalFade < 0.04) discard;' : ''}
        ${petalShading ? '#ifdef USE_MAP\n        vec4 sampledDiffuseColor = texture2D( map, vMapUv, -0.45 );\n        diffuseColor *= sampledDiffuseColor;\n        #endif' : '#include <map_fragment>'}
        ${fadeFarDist ? 'diffuseColor.a *= smoothstep(0.04, 0.30, vPetalFade);' : ''}
      `)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\n${camFaceNormal ? 'vec3 camFaceN = normalize(cameraPosition - vFolWorldPos);\nnormal = normalize((viewMatrix * vec4(camFaceN, 0.0)).xyz);' : `normal = normalize( ( viewMatrix * vec4( ${petalShading || grazingFix ? 'vFolWorldNorm' : 'vec3(0.0, 1.0, 0.0)'}, 0.0 ) ).xyz );`}`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        ${petalShading ? '#ifdef USE_MAP\n        if (vMapUv.x < 0.085 && vMapUv.y < 0.085) { diffuseColor.rgb = vec3(0.13, 0.26, 0.085); }\n        #endif' : ''}
        vec3 fV = normalize(cameraPosition - vFolWorldPos);
        vec3 fN = ${camFaceNormal ? 'camFaceN' : 'normalize(vFolWorldNorm)'};
        // Real photographic vertical petal/blade shading + seamless hillslope albedo merge as Tier-2 tufts taper to 0 height
        float farTuftLift = ${petalShading ? '0.0' : 'max(smoothstep(48.0, 66.0, -vFolWorldPos.z), 1.0 - smoothstep(0.10, 0.85, vHillTaper))'};
        float selfAO = mix(${petalShading ? '0.54, 1.12' : '0.82, 1.20'}, smoothstep(0.0, ${petalShading ? '0.72' : '0.62'}, vFolH));
        ${petalShading ? '' : 'selfAO = mix(selfAO, 1.24, farTuftLift * 0.96);'}
        vec3 rootCoolTint = mix(${petalShading ? 'vec3(0.70, 0.74, 0.84)' : 'vec3(0.78, 0.89, 0.82)'}, vec3(1.0), smoothstep(0.0, 0.50, vFolH));
        ${petalShading ? '' : 'rootCoolTint = mix(rootCoolTint, vec3(1.02, 1.03, 0.96), farTuftLift);'}
        float cSh = vCloudShadow;
        ${petalShading ? 'float pLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)); diffuseColor.rgb = mix(vec3(pLuma), diffuseColor.rgb, 0.83);' : ''}
        diffuseColor.rgb *= selfAO * rootCoolTint * mix(vec3(0.84, 0.90, 0.96), vec3(1.0), cSh) * vMacroTint;
        ${petalShading ? '' : `{
          // Seamless root-to-terrain grounding: bottom 25-30% melts into local meadow turf with subtle basal AO
          float rootGroundMask = (1.0 - smoothstep(0.0, 0.30, vFolH)) * (1.0 - farTuftLift);
          float basalAO = mix(0.78, 1.0, smoothstep(0.0, 0.28, vFolH));
          vec3 localGroundCol = mix(vec3(0.052, 0.104, 0.022), vec3(0.082, 0.142, 0.030), smoothstep(0.0, 0.30, vFolH))
            * mix(vec3(0.84, 0.90, 0.96), vec3(1.0), cSh) * vMacroTint;
          diffuseColor.rgb = mix(diffuseColor.rgb, localGroundCol, rootGroundMask * 0.56) * mix(1.0, basalAO, 1.0 - farTuftLift);
        }`}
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
          float dirLumaF = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float baseLumaF = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.01);
          float sunLitMask = smoothstep(baseLumaF * 0.12, baseLumaF * 0.46, dirLumaF);
          float inCastShadowF = 1.0 - sunLitMask;

          vec3 fV2 = normalize(cameraPosition - vFolWorldPos);
          vec3 fN2 = ${camFaceNormal ? 'camFaceN' : 'normalize(vFolWorldNorm)'};
          float cSh2 = vCloudShadow;
          float sunDot2 = clamp(dot(fN2, uSunDir), 0.0, 1.0);
          float wrapL2 = max(dot(fN2, uSunDir) * 0.65 + 0.35, 0.0);
          ${isMobile && !petalShading ? 'float blDot = clamp(dot(fV2, -uSunDir), 0.0, 1.0); float backL2 = blDot * blDot * smoothstep(0.05, 0.88, wrapL2);' : `float backL2 = pow(clamp(dot(fV2, -uSunDir), 0.0, 1.0), ${petalShading ? '2.0' : '2.4'}) * smoothstep(0.05, 0.88, wrapL2);`}
          float tipTrans2 = smoothstep(${petalShading ? '0.16, 0.95' : '0.26, 0.98'}, vFolH);
          float tipSheen2 = tipTrans2 * ${petalShading ? 'wrapL2 * 0.38' : 'wrapL2 * 0.24'};
          ${isMobile && !petalShading ? '' : `vec3 fH2 = normalize(uSunDir + fV2);
          float specSheen2 = min(pow(max(dot(fN2, fH2), 0.0), 16.0) * tipTrans2 * ${petalShading ? '0.24' : '0.13'}, ${petalShading ? '0.24' : '0.13'});
          float grazing2 = min(pow(1.0 - max(dot(fN2, fV2), 0.0), 3.0) * max(dot(fV2, -uSunDir), 0.0), 0.40);`}

          // Restore vibrant warm afternoon sunlight (#fff0d4) on sunlit grass & translucent backlit petals
          reflectedLight.directDiffuse += uSssCol * diffuseColor.rgb * (min(backL2 * ${petalShading ? '0.72, 0.52' : '0.48, 0.34'}) * tipTrans2 + tipSheen2 + ${petalShading ? '0.06' : '0.12'}) * uSssAmt * cSh2 * sunLitMask;
          ${petalShading ? 'reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.941, 0.831) * (0.07 + 0.11 * wrapL2) * cSh2 * sunLitMask;' : 'float farTuftZ = smoothstep(50.0, 68.0, -vFolWorldPos.z); float mgSunLift = smoothstep(4.0, 22.0, -vFolWorldPos.z) * 0.12; reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.945, 0.825) * (0.18 + mgSunLift + farTuftZ * 0.08 + tipTrans2 * mix(0.22, 0.10, farTuftZ)) * cSh2 * sunLitMask;'}
          ${isMobile && !petalShading ? '' : `reflectedLight.directSpecular += vec3(1.0, 0.94, 0.78) * specSheen2 * uSssAmt * cSh2 * sunLitMask;
          ${petalShading ? '' : 'reflectedLight.directDiffuse += vec3(1.0, 0.91, 0.64) * grazing2 * tipTrans2 * 0.16 * uSssAmt * cSh2 * sunLitMask;'}`}

          // Airy sky-lit cast tree shadow floor: mix(0.32, 1.0, rawShadow) with cool #8ab4e8 sky fill + warm #4a5a2c grass bounce
          ${petalShading
            ? 'reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.78, 0.84, 0.96), inCastShadowF);'
            : 'float tipCalm = mix(1.0, 0.86, smoothstep(0.55, 1.0, vFolH) * inCastShadowF); float shadowFloorLiftF = 1.0 - mix(0.32, 1.0, sunLitMask); reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.94, 1.08, 1.32) * tipCalm, inCastShadowF); reflectedLight.indirectDiffuse += (diffuseColor.rgb + vec3(0.016, 0.024, 0.036)) * (vec3(0.147, 0.287, 0.578) * 0.66 + vec3(0.056, 0.092, 0.024) * 0.36) * shadowFloorLiftF * mix(0.86, 1.0, vFolH); reflectedLight.directDiffuse *= mix(0.80, 1.0, vOakAO); reflectedLight.indirectDiffuse *= mix(0.76, 1.0, vOakAO);'}
        }
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = length(cameraPosition - vFolWorldPos);
        float expAerial = (1.0 - exp(-max(0.0, dist - 50.0) * 0.0075)) * 0.22;
        float aerial = max(expAerial, smoothstep(uHazeParams.x, uHazeParams.y, dist) * uHazeParams.z);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, aerial);
      `);
  };
}

// =========================================================================
// 5. TIER-1 REAL-DATA FOREGROUND MEADOW FESCUE (PARABOLIC DROOP 30-70 DEG)
// =========================================================================
function buildLongCurvy3DGrassGeo() {
  const positions = [], normals = [], colors = [], indices = [];
  const rng = createRng(19307);
  const colRoot = new THREE.Color('#253a20');
  const colLow  = new THREE.Color('#3f5d2d');
  const colMid  = new THREE.Color('#506d34');
  const colTip  = new THREE.Color('#728648');
  const tmpC = new THREE.Color();

  const bladeCount = 5;
  const segs = 5; // 45 tris/clump: smooth continuous quadratic curve, zero polygonal kinks, <=250k budget!
  for (let b = 0; b < bladeCount; b++) {
    const ang = (b / bladeCount) * Math.PI * 2.0 + (rng() - 0.5) * 0.55;
    const rad = Math.pow(rng(), 0.58) * 0.46;
    const bx = Math.cos(ang) * rad;
    const bz = Math.sin(ang) * rad;

    const yaw = ang + (rng() - 0.5) * 1.25;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const rx = -dz, rz = dx;

    const len = 0.44 + rng() * 0.42;
    // Slender natural foreground blade width with smooth pow(1 - t, 1.35) taper toward tip
    const w0  = 0.0125 + rng() * 0.0055;
    const ctrlReach = len * (0.18 + rng() * 0.14);
    const ctrlH     = len * (0.74 + rng() * 0.16);
    const tipReach  = len * (0.54 + rng() * 0.36);
    const tipH      = len * (0.58 + rng() * 0.24);
    const twistAmt  = (rng() - 0.5) * 0.52;

    const base = positions.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const omt = 1.0 - t;
      // Smooth continuous quadratic Bezier curve across all 5 segments (zero kinks!)
      const reach = 2.0 * omt * t * ctrlReach + t * t * tipReach;
      const y = -0.08 + 2.0 * omt * t * ctrlH + t * t * tipH;

      const tw = twistAmt * t;
      const ct = Math.cos(tw), st = Math.sin(tw);
      const sideX = rx * ct + dx * st;
      const sideZ = rz * ct + dz * st;

      const cx = bx + dx * reach;
      const cz = bz + dz * reach;
      const hw = w0 * Math.max(0.09, Math.pow(1.0 - t, 1.35));

      let nx = dx * 0.18;
      let ny = 0.96;
      let nz = dz * 0.18;
      const nl = Math.hypot(nx, ny, nz);
      nx /= nl; ny /= nl; nz /= nl;

      if (t < 0.35) tmpC.copy(colRoot).lerp(colLow, t / 0.35);
      else if (t < 0.72) tmpC.copy(colLow).lerp(colMid, (t - 0.35) / 0.37);
      else tmpC.copy(colMid).lerp(colTip, (t - 0.72) / 0.28);

      if (s < segs) {
        positions.push(
          cx - sideX * hw, y, cz - sideZ * hw,
          cx + sideX * hw, y, cz + sideZ * hw
        );
        normals.push(nx, ny, nz, nx, ny, nz);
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
// 6. TIER-2 DENSE MULTI-BLADE TUFT CLUSTER GEOMETRY (3 CURVED CROSSED CARDS = 12 TRIS)
// =========================================================================
function buildDenseTuftClusterGeo(widthScale = 1.0) {
  const positions = [], normals = [], uvs = [], indices = [];
  const rng = createRng(33409);

  // 3 outward-curving splayed cards at 120 deg (3 cards x 4 tris = 12 tris/cluster) -> organic radial rosette from above
  const cardCount = 3;
  const cardWidth = 1.48 * widthScale;
  for (let c = 0; c < cardCount; c++) {
    const ang = (c / cardCount) * Math.PI * 2.0 + (rng() - 0.5) * 0.26;
    const tx = Math.cos(ang), tz = Math.sin(ang);     // along card width
    const nx = -tz, nz = tx;                          // outward normal of card
    const h = 0.50 + rng() * 0.16;                    // 0.50-0.66m height
    const curveOut = 0.22 + rng() * 0.10;
    const ox = nx * (0.07 + rng() * 0.04);
    const oz = nz * (0.07 + rng() * 0.04);

    const hw0 = cardWidth * 0.50;
    const hw1 = cardWidth * 0.53;
    const hw2 = cardWidth * 0.57;

    const base = positions.length / 3;
    // Row 0: rooted slightly below ground (v = 0)
    const y0 = -0.06;
    positions.push(
      ox - tx * hw0, y0, oz - tz * hw0,
      ox + tx * hw0, y0, oz + tz * hw0
    );
    const cnLen = Math.hypot(nx * 0.96, 0.28, nz * 0.96);
    const cnx = (nx * 0.96) / cnLen, cny = 0.28 / cnLen, cnz = (nz * 0.96) / cnLen;
    normals.push(cnx, cny, cnz, cnx, cny, cnz);
    uvs.push(0, 0, 1, 0);

    // Row 1: mid-height outward flare (v = 0.52)
    const y1 = h * 0.52;
    const o1x = ox + nx * curveOut * 0.34;
    const o1z = oz + nz * curveOut * 0.34;
    positions.push(
      o1x - tx * hw1, y1, o1z - tz * hw1,
      o1x + tx * hw1, y1, o1z + tz * hw1
    );
    normals.push(cnx, cny, cnz, cnx, cny, cnz);
    uvs.push(0, 0.52, 1, 0.52);

    // Row 2: top arching edge (v = 1.0)
    const y2 = h;
    const o2x = ox + nx * curveOut;
    const o2z = oz + nz * curveOut;
    positions.push(
      o2x - tx * hw2, y2, o2z - tz * hw2,
      o2x + tx * hw2, y2, o2z + tz * hw2
    );
    normals.push(cnx, cny, cnz, cnx, cny, cnz);
    uvs.push(0, 1, 1, 1);

    // 2 quads = 4 triangles per card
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

  // --- A. TIER-1 HERO FOREGROUND 3D MODELED CURVY GRASS (1,450 x 49 = 71,050 tris) ---
  const grassGeo = buildLongCurvy3DGrassGeo();
  const grassMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachMeadowFoliageShader(grassMat, sunDir, '#c0c86e', 0.54, windUniforms, 'grass-hero', {
    hScale: 0.38,
    hazeStart: 68.0,
    hazeEnd: 180.0,
    hazeMax: 0.52,
    meadowMacroField: true,
    camFaceNormal: true,
    isMobile: isMobileDev,
  });

  const grassSpots = [];
  for (let i = 0; i < 1850; i++) {
    let x, z;
    if (i < 1050) {
      const ang = rng() * Math.PI * 2.0;
      const rad = Math.pow(rng(), 0.62) * 14.5;
      x = -5.5 + Math.cos(ang) * rad * 1.25;
      z = 9.8 + Math.sin(ang) * rad * 0.78;
    } else {
      const ang = rng() * Math.PI * 2.0;
      const rRing = 0.20 + Math.pow(rng(), 0.70) * 10.5;
      x = Math.cos(ang) * (13.3 + rRing);
      z = -3.0 + Math.sin(ang) * (8.5 + rRing);
    }
    const sd = getPondSignedDistance(x, z);
    if (sd < 0.16) continue;
    if (Math.hypot(x + 5.8, z - 14.8) < 2.5) continue;
    if (getStreamSignedDistance(x, z) < 0.58) continue;
    const y = getTerrainHeight(x, z);
    if (y - WATER_LEVEL < 0.09 + rng() * 0.04 || y > 5.6) continue;
    const camDist = Math.hypot(x + 8.4, z - 13.2);
    const nearLush = 0.85 + 0.35 * (1.0 - smoothstep(2.0, 16.0, camDist));
    grassSpots.push({ x, y: y - 0.06, z, s: (0.82 + rng() * 0.42) * nearLush });
    if (grassSpots.length >= (isMobileDev ? 180 : 1250)) break;
  }

  const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassSpots.length);
  grassInst.castShadow = false;
  grassInst.receiveShadow = true;
  grassSpots.forEach((g, i) => {
    dummy.position.set(g.x, g.y, g.z);
    dummy.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.14);
    dummy.scale.set(g.s * (0.94 + rng() * 0.28), g.s * (0.90 + rng() * 0.30), g.s * (0.94 + rng() * 0.28));
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
    const wx = noise2D(g.x * 0.05 + 2.1, g.z * 0.05 + 7.4) - 0.5;
    const wz = noise2D(g.x * 0.05 + 6.3, g.z * 0.05 + 1.9) - 0.5;
    const macroN = fbm2D(g.x * 0.068 + wx * 1.6, g.z * 0.068 + wz * 1.6);
    const microN = noise2D(g.x * 0.24 - 1.3, g.z * 0.24 + 3.7);
    const clumpField = macroN * 0.76 + microN * 0.24;
    const fescueDrift = smoothstep(0.48, 0.78, clumpField);
    const cloverHollow = 1.0 - smoothstep(0.22, 0.50, clumpField);
    const sagePatch = smoothstep(0.38, 0.74, noise2D(g.x * 0.085 - 3.2, g.z * 0.085 + 4.8));
    const v = 0.86 + rng() * 0.18;
    const rT = 0.88 - cloverHollow * 0.14 + fescueDrift * 0.18 - sagePatch * 0.05;
    const gT = 0.95 - cloverHollow * 0.02 + fescueDrift * 0.08 + sagePatch * 0.02;
    const bT = 0.86 + cloverHollow * 0.07 - fescueDrift * 0.09 + sagePatch * 0.09;
    tint.setRGB(v * rT, v * gT, v * bT);
    grassInst.setColorAt(i, tint);
  });
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  grassInst.matrixAutoUpdate = false;
  grassInst.updateMatrix();
  group.add(grassInst);

  // --- B. TIER-2 ULTRA-DENSE 8-TRI BOTANICAL GRASS TUFT CARDS (13,000 x 8 = 104,000 tris desktop / 9,200 x 8 = 73,600 tris mobile, 1 draw call!) ---
  const tuftTex = createDenseGrassTuftTexture(isMobileDev);
  const tuftGeo = buildDenseTuftClusterGeo(isMobileDev ? 1.32 : 1.0);
  const tuftMat = new THREE.MeshStandardMaterial({
    map: tuftTex,
    alphaTest: 0.36,
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachMeadowFoliageShader(tuftMat, sunDir, '#ccd074', 0.68, windUniforms, 'grass-tufts', {
    hScale: 0.58,
    hazeStart: 68.0,
    hazeEnd: 180.0,
    hazeMax: 0.52,
    meadowMacroField: true,
    taperFarHill: true,
    topDownSplay: true,
    grazingFix: true,
    camFaceNormal: true,
    mobileDistComp: isMobileDev,
    isMobile: isMobileDev,
  });

  function getTerrainSlope(x, z) {
    const dx = (getTerrainHeight(x + 1.0, z) - getTerrainHeight(x - 1.0, z)) * 0.5;
    const dz = (getTerrainHeight(x, z + 1.0) - getTerrainHeight(x, z - 1.0)) * 0.5;
    return Math.hypot(dx, dz);
  }
  function isGreenMeadowSpot(x, z, y) {
    if (y - WATER_LEVEL < 0.09 + rng() * 0.05) return false;
    // Rolling green hills up to y <= 8.2m for z > -46, stepping cleanly down to y <= 5.8m at mountain footline (z = -66)
    const mountainFootY = z > -46.0 ? 8.2 : (8.2 - smoothstep(-46.0, -64.0, z) * 2.4);
    if (y > mountainFootY) return false;
    const slope = getTerrainSlope(x, z);
    // Exclude steep rocky mountain slopes cleanly so ZERO grass climbs onto the rocky Lake District peaks
    if ((z < -46.0 && slope > 0.26) || slope > 0.30) return false;
    return true;
  }

  const TARGET_TUFTS = isMobileDev ? 2800 : 8500;
  const hillGrassSpots = [];

  // Pass 1: Isotropic 2D R2 quasirandom (plastic-constant) low-discrepancy scatter carpeting
  // foreground, lakeside banks, left/right rolling hills, and ALL green hills behind the oaks up to z = -66 with ZERO row striping!
  const R2_A1 = 0.7548776662466927;
  const R2_A2 = 0.5698402909980532;
  const totalSamples = isMobileDev ? 11500 : 22500;
  for (let n = 1; n <= totalSamples && hillGrassSpots.length < TARGET_TUFTS; n++) {
    const uNorm = (0.5 + R2_A1 * n) % 1.0;
    const vNorm = (0.5 + R2_A2 * n) % 1.0;
    const zBase = 17.5 - Math.pow(vNorm, isMobileDev ? 1.26 : 1.02) * 83.5;
    const xHalf = (isMobileDev ? 22.0 : 28.0) + Math.max(0.0, -zBase) * (isMobileDev ? 0.68 : 0.85);
    const x = -xHalf + uNorm * xHalf * 2.0 + (rng() - 0.5) * 0.65;
    const z = zBase + (rng() - 0.5) * 0.65;
    if (z < -66.0 || z > 18.0) continue;
    if (getPondSignedDistance(x, z) < 0.16) continue;
    if (getStreamSignedDistance(x, z) < 0.48) continue;
    const y = getTerrainHeight(x, z);
    if (!isGreenMeadowSpot(x, z, y)) continue;
    const distFactor = smoothstep(4.0, 44.0, Math.max(0.0, -z + 6.0));
    // Smooth stochastic thinning pushed back to z = -56..-68 paired with shader jittered height-to-zero taper
    const stochKeep = 1.0 - smoothstep(56.0, 68.0, -z) * 0.65;
    if (rng() > stochKeep) continue;
    const crestFade = 1.0 - smoothstep(52.0, 66.0, -z);
    const baseScale = (0.96 + rng() * 0.34) * (1.0 + distFactor * 0.32);
    hillGrassSpots.push({ x, y: y - 0.05, z, s: baseScale, crestFade });
  }

  // Pass 2: Extra overlapping density across rolling hills behind oaks & lakeside banks (to z = -66)
  let safety = 0;
  const maxSafety = isMobileDev ? 24000 : 55000;
  while (hillGrassSpots.length < TARGET_TUFTS && safety < maxSafety) {
    safety++;
    const z = 16.0 - Math.pow(rng(), isMobileDev ? 1.22 : 0.94) * 82.0;
    const xSpan = (isMobileDev ? 22.0 : 28.0) + Math.max(0.0, -z) * (isMobileDev ? 0.66 : 0.82);
    const x = (rng() - 0.5) * 2.0 * xSpan;
    if (z < -66.0 || z > 17.5) continue;
    if (getPondSignedDistance(x, z) < 0.18) continue;
    if (getStreamSignedDistance(x, z) < 0.48) continue;
    const y = getTerrainHeight(x, z);
    if (!isGreenMeadowSpot(x, z, y)) continue;
    const distFactor = smoothstep(4.0, 44.0, Math.max(0.0, -z + 6.0));
    const stochKeep = 1.0 - smoothstep(56.0, 68.0, -z) * 0.65;
    if (rng() > stochKeep) continue;
    const crestFade = 1.0 - smoothstep(52.0, 66.0, -z);
    hillGrassSpots.push({ x, y: y - 0.05, z, s: (0.96 + rng() * 0.34) * (1.0 + distFactor * 0.30), crestFade });
  }
  if (hillGrassSpots.length > TARGET_TUFTS) {
    hillGrassSpots.length = TARGET_TUFTS;
  }

  const colEmeraldHollow = new THREE.Color('#5b7339');
  const colMidSward = new THREE.Color('#768d44');
  const colGoldenFescue = new THREE.Color('#b0a85c');

  const hillGrassInst = new THREE.InstancedMesh(tuftGeo, tuftMat, hillGrassSpots.length);
  hillGrassInst.castShadow = false;
  hillGrassInst.receiveShadow = true;
  hillGrassSpots.forEach((g, i) => {
    // World-space low-frequency FBM noise: 0.55x lush emerald hollows -> 1.45x sun-warmed golden fescue drifts
    const wx = noise2D(g.x * 0.05 + 2.1, g.z * 0.05 + 7.4) - 0.5;
    const wz = noise2D(g.x * 0.05 + 6.3, g.z * 0.05 + 1.9) - 0.5;
    const macroN = fbm2D(g.x * 0.068 + wx * 1.6, g.z * 0.068 + wz * 1.6);
    const microN = noise2D(g.x * 0.24 - 1.3, g.z * 0.24 + 3.7);
    const clumpField = macroN * 0.76 + microN * 0.24;
    const fescueDrift = smoothstep(0.50, 0.78, clumpField);
    const cloverHollow = 1.0 - smoothstep(0.24, 0.52, clumpField);
    const heightMul = 0.55 + smoothstep(0.22, 0.80, clumpField) * 0.90; // 0.55x -> 1.45x

    dummy.position.set(g.x, g.y, g.z);
    dummy.rotation.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.12);
    const cf = g.crestFade !== undefined ? g.crestFade : 1.0;
    const farZ = smoothstep(46.0, 66.0, -g.z);
    dummy.scale.set(
      g.s * (1.02 + rng() * 0.24) * (0.94 + fescueDrift * 0.18),
      g.s * (0.88 + rng() * 0.24) * heightMul,
      g.s * (1.02 + rng() * 0.24) * (0.94 + fescueDrift * 0.18)
    );
    dummy.updateMatrix();
    hillGrassInst.setMatrixAt(i, dummy.matrix);

    const v = 0.94 + rng() * 0.16;
    tint.copy(colMidSward)
      .lerp(colEmeraldHollow, cloverHollow * 0.55 * (1.0 - farZ * 0.85))
      .lerp(colGoldenFescue, fescueDrift * 0.65 + farZ * 0.18);
    // 1:1 matched sunlit midground hillslope albedo (lifted smoothly beyond z = -28 so tufts never read darker than hill)
    const farLift = 1.0 + farZ * 0.22 + (1.0 - cf) * 0.10;
    tint.setRGB(tint.r * 1.74 * v * farLift, tint.g * 1.78 * v * farLift, tint.b * 1.54 * v * farLift);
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
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.80,
    metalness: 0.0,
  });
  rockMat.customProgramCacheKey = () => 'meadow-shore-slate-v4';
  rockMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCloudTime = CLOUD_SHADOW_UNIFORMS.uTime;
    shader.uniforms.uCloudSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudCover = CLOUD_SHADOW_UNIFORMS.uCloudCover;
    shader.uniforms.uWaterY = { value: WATER_LEVEL };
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
        varying vec3 vRockWorldPos;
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
          vec3 slateCrevice = vec3(0.030, 0.033, 0.032); // Deep weathered slate fissure
          vec3 slateDark    = vec3(0.088, 0.094, 0.088); // Damp Lakeland grey-slate
          vec3 slateLight   = vec3(0.188, 0.178, 0.156); // Sun-grazed mineral ridge
          float grain = clamp(rockLuma * 0.85 + slateH * 0.72 + (microH - 0.5) * 0.24, 0.0, 1.0);
          vec3 slateCol = mix(slateDark, slateLight, grain);
          slateCol = mix(slateCol, slateCrevice, creviceMask * 0.68);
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
        {
          // Fast single-evaluation Mikkelsen screen-space triplanar fractured slate micro-bump
          vec3 rN = normalize(vRockWorldNorm);
          float hSlate = triplanarSlateHeight(vRockWorldPos, rN);
          vec3 dPosX = dFdx(-vViewPosition);
          vec3 dPosY = dFdy(-vViewPosition);
          float dHx = dFdx(hSlate);
          float dHy = dFdy(hSlate);
          vec3 r1 = cross(dPosY, normal);
          vec3 r2 = cross(normal, dPosX);
          float det = dot(dPosX, r1);
          if (abs(det) > 1e-6) {
            vec3 surfGrad = sign(det) * (dHx * r1 + dHy * r2);
            normal = normalize(abs(det) * normal - surfGrad * 0.55);
          }
        }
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
    alphaTest: 0.52,
    roughness: 0.48,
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
  while (poppySpots.length < 165 && poppyTries < 4500) {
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
    alphaTest: 0.50,
    roughness: 0.56,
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
  });

  const lupineSpots = [];
  let lupineTries = 0;
  while (lupineSpots.length < 42 && lupineTries < 2200) {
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
