import * as THREE from 'three';
import {
  getTerrainHeight,
  getPondSignedDistance,
  getStreamSignedDistance,
  createRng,
  smoothstep,
  CLOUD_SHADOW_UNIFORMS,
  CLOUD_SHADOW_GLSL,
  CLOUD_SHADOW_GLSL_MOBILE,
  OAK_CONTACT_AO_GLSL,
  SHARED_TURF_ALBEDO_GLSL,
  REAL_SCANS,
  WATER_LEVEL,
  MEADOW_TREE_SPECS,
  getTerrainDataTexture,
  MOBILE_GRADE_UNIFORMS,
  MOBILE_FILMIC_GRADE_GLSL,
  BAKED_GROUND_UNIFORMS,
} from './assets.js';

// =========================================================================
// 3B. CLEAN 64x256 PROCEDURAL PARALLEL-VEIN BOTANICAL BLADE TEXTURE
// =========================================================================
function createBotanicalBladeTexture(isMobile = false) {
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
  tex.anisotropy = isMobile ? 1 : 4;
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
    wallToWall3D = false,
    wallThinParams = null, // [startDist, endDist, minSurvival]
    patchSize = 24.0,
    fwdBiasMul = 0.42,
    terrainDataTex = null,
    bladeViewFatten = false,
    mobileDistComp = false,
    isLambertMobile = false,
    isMobile = false,
    uprightCylBillboard = false,
  } = opts;

  mat.customProgramCacheKey = () => `meadow-foliage-realbotany-v55-p7-${cacheTag}-${isMobile ? 'm' : 'd'}`;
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
    shader.uniforms.uWaterY = { value: WATER_LEVEL };
    shader.uniforms.uBakedGround = BAKED_GROUND_UNIFORMS.uBakedGround;
    shader.uniforms.uUseBakedGround = BAKED_GROUND_UNIFORMS.uUseBakedGround;
    if ((cameraSmartLod3D || wallToWall3D) && terrainDataTex) {
      shader.uniforms.uTerrainMap = { value: terrainDataTex };
    }
    if (cameraSmartLod3D || wallToWall3D || lodFadeOut || lodFadeIn) {
      shader.uniforms.uPatchSize = { value: patchSize };
      shader.uniforms.uFwdBiasMul = { value: fwdBiasMul };
    }
    if (cameraSmartLod3D || wallToWall3D) {
      const jitSpanVal = lodOutJit !== null ? lodOutJit : (isMobile ? 0.90 : 1.20);
      shader.uniforms.uLodOut = { value: new THREE.Vector3(lodFadeOut ? lodFadeOut[0] : 99.0, lodFadeOut ? lodFadeOut[1] : 100.0, jitSpanVal) };
      shader.uniforms.uRingAIn = { value: ringAIn ? new THREE.Vector4(ringAIn[0], ringAIn[1], ringAIn[2], ringAIn[3]) : new THREE.Vector4(-1.0, -1.0, 1.0, 0.36) };
      shader.uniforms.uRingAInJit = { value: isMobile ? 1.30 : 1.60 };
    }
    if (wallToWall3D) {
      const wt = wallThinParams || (isMobile ? [18.0, 56.0, 0.42] : [22.0, 60.0, 0.48]);
      shader.uniforms.uWallThin = { value: new THREE.Vector3(wt[0], wt[1], wt[2]) };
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
    if (uprightCylBillboard) {
      fragNormalOverride = `vec3 folShadeN = vec3(0.0, 1.0, 0.0);
normal = vec3(0.0, 0.0, 1.0);`;
    } else if (normalMode === 'vfold3d') {
      fragNormalOverride = `vec3 bentN = normalize(vFolWorldNorm);
bentN.y = max(bentN.y, 0.48);
vec3 bladeN = normalize(mix(vec3(0.0, 1.0, 0.0), normalize(bentN), 0.26));
float farNormBlend = smoothstep(${isMobile ? '5.5, 18.0' : '7.5, 24.0'}, vFolXzDist);
float rootNormBlend = smoothstep(0.16, 0.44, vFolH) * mix(1.0, 0.12, farNormBlend);
vec3 folShadeN = normalize(mix(normalize(vTerrainSlopeNorm), bladeN, rootNormBlend));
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
${(cameraSmartLod3D || wallToWall3D) ? 'uniform sampler2D uTerrainMap;\n' : ''}${(cameraSmartLod3D || wallToWall3D) ? 'uniform vec3 uLodOut;\nuniform vec4 uRingAIn;\nuniform float uRingAInJit;\n' : ''}${wallToWall3D ? 'uniform vec3 uWallThin;\nattribute float aHash;\n' : ''}${(cameraSmartLod3D || wallToWall3D || lodFadeOut || lodFadeIn) ? 'uniform float uPatchSize;\nuniform float uFwdBiasMul;' : ''}
${isLambertMobile ? 'uniform vec3 uSunDir;\n' : ''}${(isLambertMobile || wallToWall3D) ? 'varying float vOakCanopySun;' : ''}
${(bladeViewFatten || wallToWall3D) ? 'attribute float aBladeSide;\nattribute vec2 aBladeAxis;' : ''}
uniform float uWaterY;
uniform sampler2D uBakedGround;
uniform float uUseBakedGround;
varying vec3 vFolWorldPos;
varying vec3 vFolWorldNorm;
varying vec3 vTerrainSlopeNorm;
varying vec3 vExactLandCol;
${SHARED_TURF_ALBEDO_GLSL}
varying float vFolH;
varying float vFolU;
varying float vPetalFade;
varying float vOakAO;
varying vec3 vMacroTint;
varying float vHillTaper;
varying float vCloudShadow;
varying float vFolXzDist;
${isMobile ? 'varying float vFolCamDist;\nvarying float vFolBackDot;' : ''}
${isMobile ? CLOUD_SHADOW_GLSL_MOBILE : CLOUD_SHADOW_GLSL}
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
        ${(cameraSmartLod3D || wallToWall3D || lodFadeOut || lodFadeIn) ? `vec3 camFwd = vec3(-viewMatrix[0][2], -viewMatrix[1][2], -viewMatrix[2][2]);
        float horizLen = length(camFwd.xz);
        vec2 camFwdXZ = horizLen > 1e-4 ? (camFwd.xz / horizLen) : vec2(0.0, -1.0);
        float fwdBias = smoothstep(0.15, 0.70, horizLen) * (uPatchSize * uFwdBiasMul);
        vec2 patchCenterXZ = cameraPosition.xz + camFwdXZ * fwdBias;` : ''}
        ${cameraSmartLod3D ? `vec2 baseXZ = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
        vec2 tileCell = floor((patchCenterXZ - baseXZ) / uPatchSize + 0.5);
        vec2 rawWrappedXZ = baseXZ + tileCell * uPatchSize;
        vec2 aperiodicOff = vec2(
          mfHash(rawWrappedXZ * 1.37 + tileCell * 17.3 + vec2(3.1, -9.7)) - 0.5,
          mfHash(rawWrappedXZ * 1.37 + tileCell * 29.1 + vec2(-11.4, 5.9)) - 0.5
        ) * ${isMobile ? '0.46' : '0.32'};
        vec2 wrappedXZ = rawWrappedXZ + aperiodicOff;
        vec2 terrUv = clamp(vec2((wrappedXZ.x + 115.0) / 230.0, (wrappedXZ.y + 173.0) / 210.0), vec2(0.002), vec2(0.998));
        vec4 terrSample = texture2D(uTerrainMap, terrUv);
        float groundY = terrSample.r;
        float pondSd = terrSample.g;
        vec3 wrapDelta = vec3(wrappedXZ.x - baseXZ.x, groundY - 0.05, wrappedXZ.y - baseXZ.y);
        vec3 instOrigin = vec3(wrappedXZ.x, groundY - 0.05, wrappedXZ.y);
        float camInstDist = length(cameraPosition - vec3(wrappedXZ.x, groundY, wrappedXZ.y));
        float patchDistXZ = length(wrappedXZ - patchCenterXZ);
        float minShoreSd = (wrappedXZ.y < -1.0) ? 0.48 : 0.14;
        float minShoreY  = (wrappedXZ.y < -1.0) ? 0.18 : 0.03;
        bool smartCulled = (pondSd < minShoreSd) || (groundY < minShoreY) || (wrappedXZ.y < -68.0) || (wrappedXZ.y > 26.0) || (abs(wrappedXZ.x) > 58.0);
        float shoreTaper = smoothstep(minShoreSd, minShoreSd + 0.32, pondSd);` : `vec3 instOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float camInstDist = length(cameraPosition - instOrigin);
        ${(lodFadeOut || lodFadeIn) ? 'float patchDistXZ = length(instOrigin.xz - patchCenterXZ);' : ''}`}
        ${(cameraSmartLod3D || wallToWall3D || lodFadeOut || lodFadeIn) ? `vec2 toInstXZ = instOrigin.xz - cameraPosition.xz;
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
          float topDownAmt = smoothstep(0.35, 0.85, abs(toCamW.y));
          float viewWiden = max(edgeOn, topDownAmt * 0.68);
          float sgn = alignC >= 0.0 ? 1.0 : -1.0;
          float tipTaper = pow(max(0.0, 1.0 - uv.y), 0.92);
          float distBoost = mix(1.0, ${wallToWall3D ? '1.85' : '1.45'}, smoothstep(2.5, ${wallToWall3D ? '36.0' : '11.0'}, camInstDist));
          float edgePad = ${isMobile ? '0.0078' : '0.0092'} * tipTaper * viewWiden * distBoost;
          // Enforce smooth minimum screen-space half-width on slender upper blade tips (prevents mobile jagged 1px green dot aliasing!)
          float estGeomHW = ${isMobile ? '0.0098' : '0.0112'} * tipTaper;
          float minScreenHW = min(camInstDist * ${isMobile ? '0.00168' : '0.00145'}, ${wallToWall3D ? '0.036' : (isMobile ? '0.024' : '0.022')});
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
        vOakAO = ${(petalShading || isLambertMobile) ? '1.0' : '(uUseBakedGround > 0.5 ? 1.0 : getOakTrunkContactAO(instOrigin))'};
        ${(isLambertMobile || wallToWall3D) ? 'vOakCanopySun = 1.0;' : ''}
        vCloudShadow = 1.0;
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
        ${wallToWall3D ? `{
          float ringBInScale = 1.0;
          if (uRingAIn.x >= 0.0) {
            float ringAFwdBias = smoothstep(0.15, 0.70, horizLen) * (uRingAIn.z * uRingAIn.w);
            vec2 ringACenterXZ = cameraPosition.xz + camFwdXZ * ringAFwdBias;
            float ringADistXZ = length(instOrigin.xz - ringACenterXZ);
            float lodJitInB = (aHash - 0.5) * uRingAInJit;
            ringBInScale = smoothstep(uRingAIn.x, uRingAIn.y, ringADistXZ + lodJitInB);
          }
          float thinSurvival = mix(1.0, uWallThin.z, smoothstep(uWallThin.x, uWallThin.y, camInstDistXZ));
          bool distThinned = (aHash > thinSurvival);
          float farDenseT = smoothstep(14.0, 48.0, camInstDistXZ);
          float clumpSpreadComp = mix(1.0, 1.75, farDenseT);
          float distHeightComp = mix(1.0, 1.14, farDenseT);
          if (behindCamCulled || distThinned || ringBInScale < 0.02) {
            transformed = vec3(0.0);
          } else {
            // Extra blade ribbon widening (1.0 -> 2.65x total blade width with 1.75x clump spread) for plush unbroken far hillsides
            float extraRibbonW = mix(0.0, ${isMobile ? '0.015' : '0.013'}, farDenseT) * pow(max(0.0, 1.0 - uv.y), 0.88);
            if (abs(aBladeSide) > 0.01 && extraRibbonW > 0.0001) {
              transformed.xz += aBladeAxis * (aBladeSide * extraRibbonW);
            }
            transformed.xz *= clumpSpreadComp * mix(0.45, 1.0, sqrt(ringBInScale));
            transformed.y *= distHeightComp * ringBInScale;
          }
        }` : ''}
        ${taperFarHill ? 'float instJit = (mfHash(instOrigin.xz * 0.73 + vec2(11.3, -7.1)) - 0.5) * 14.0; float contourWave = (mfNoise(instOrigin.xz * 0.045) - 0.5) * 9.0; float hillTaper = 1.0 - smoothstep(56.0, 74.0, -instOrigin.z + instJit + contourWave); vHillTaper = hillTaper; if (hillTaper < 0.025) { transformed = vec3(0.0); } else { transformed.y *= hillTaper; transformed.xz *= mix(0.15, 1.0, sqrt(hillTaper)); }' : 'vHillTaper = 1.0;'}
        if (dot(transformed, transformed) > 1e-6) {
          ${isLambertMobile ? 'if (uUseBakedGround < 0.5) { vOakCanopySun = getMobileOakCanopySun(instOrigin, normalize(uSunDir)); }' : ''}
          vCloudShadow = getVolumetricCloudShadow(instOrigin);
          float bend = vFolH * (0.4 + 0.6 * vFolH);
          ${(cameraSmartLod3D && !isMobile) ? `{
            float flowAngW = mfNoise(instOrigin.xz * 0.16) * 6.2831853
                           + (mfNoise(instOrigin.xz * 0.40 + vec2(4.1, -2.7)) - 0.5) * 0.85;
            vec2 flowDirW = vec2(cos(flowAngW), sin(flowAngW));
            vec3 localFlow = transpose(mat3(instanceMatrix)) * vec3(flowDirW.x, 0.0, flowDirW.y);
            localFlow.y = 0.0;
            float lfLen = length(localFlow);
            vec2 localFlowDir = lfLen > 0.001 ? (localFlow.xz / lfLen) : flowDirW;
            float flowSweep = mix(0.07, 0.12, mfHash(instOrigin.xz * 1.9 + vec2(2.3, -5.7)));
            transformed.xz += localFlowDir * (flowSweep * bend);
            transformed.y -= flowSweep * 0.08 * bend;
          }` : ''}
          float amp = (0.12 + uWindAmp * 1.25) * bend;
          float clumpPhase = mfHash(instOrigin.xz * 1.73 + vec2(5.3, -8.1)) * 6.2831853;
          ${isMobile ? `float gustWave = sin(uTime * 1.35 + instOrigin.x * 0.19 - instOrigin.z * 0.27 + clumpPhase) * 0.62
                         + sin(uTime * 2.05 - instOrigin.x * 0.31 - instOrigin.z * 0.17 + clumpPhase * 1.63) * 0.38;
          transformed.x += gustWave * 0.14 * amp;
          transformed.z += cos(uTime * 1.15 + instOrigin.z * 0.23 + clumpPhase * 0.78) * 0.09 * amp;` : `vec2 wWarp = vec2(
            mfNoise(instOrigin.xz * 0.095 + vec2(2.3, -4.1)),
            mfNoise(instOrigin.xz * 0.135 + vec2(-5.7, 3.4))
          ) * 4.6;
          float gustWave = sin(uTime * 1.40 + wWarp.x + clumpPhase * 0.38) * 0.58
                         + sin(uTime * 2.25 + wWarp.y * 1.25 + clumpPhase * 0.72 + position.x * 1.1) * 0.42;
          transformed.x += gustWave * 0.16 * amp;
          transformed.z += cos(uTime * 1.18 + wWarp.y - wWarp.x * 0.5 + clumpPhase * 0.52) * 0.10 * amp;
          transformed.y -= abs(gustWave) * 0.03 * amp;`}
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
      ` : (uprightCylBillboard ? /* glsl */ `
        vec3 bbAxisRaw = vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]);
        float bbAxisLen = length(bbAxisRaw);
        vec3 camRightXZ = bbAxisLen > 1e-4 ? (bbAxisRaw / bbAxisLen) : vec3(1.0, 0.0, 0.0);
        float bbScaleX = length(instanceMatrix[0].xyz);
        float bbScaleY = length(instanceMatrix[1].xyz);
        vec3 bbWorldPos = instOrigin + camRightXZ * (transformed.x * bbScaleX) + vec3(0.0, 1.0, 0.0) * (transformed.y * bbScaleY);
        vec4 mvPosition = viewMatrix * vec4(bbWorldPos, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      ` : '#include <project_vertex>'))
      .replace('#include <beginnormal_vertex>', uprightCylBillboard ? /* glsl */ `
        vec3 objectNormal = vec3(0.0, 1.0, 0.0);
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(1.0, 0.0, 0.0);
        #endif
      ` : '#include <beginnormal_vertex>')
      .replace('#include <worldpos_vertex>', /* glsl */ `
        ${cameraSmartLod3D ? `#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
          vec4 worldPosition = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            worldPosition = instanceMatrix * worldPosition;
          #endif
          worldPosition.xyz += wrapDelta;
          worldPosition = modelMatrix * worldPosition;
        #endif
        vFolWorldPos = (modelMatrix * (instanceMatrix * vec4(transformed, 1.0) + vec4(wrapDelta, 0.0))).xyz;` : (uprightCylBillboard ? `
        vec4 worldPosition = vec4(bbWorldPos, 1.0);
        vFolWorldPos = bbWorldPos;` : `#include <worldpos_vertex>
        vFolWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`)}
        vFolWorldNorm = ${worldNormExpr};
        vFolXzDist = length(vFolWorldPos.xz - cameraPosition.xz);
        ${isMobile ? `vec3 toCamFol = cameraPosition - vFolWorldPos;
        vFolCamDist = length(toCamFol);
        vFolBackDot = clamp(dot(toCamFol / max(vFolCamDist, 0.0001), -uSunDir), 0.0, 1.0);` : ''}
        ${(cameraSmartLod3D || wallToWall3D) ? `if (dot(transformed, transformed) > 1e-6) {
          ${isMobile ? `vTerrainSlopeNorm = vec3(0.0, 1.0, 0.0);` : `vec2 tUvC = clamp(vec2((instOrigin.x + 115.0) / 230.0, (instOrigin.z + 173.0) / 210.0), vec2(0.006), vec2(0.994));
          float hL = texture2D(uTerrainMap, tUvC - vec2(1.0 / 230.0, 0.0)).r;
          float hR = texture2D(uTerrainMap, tUvC + vec2(1.0 / 230.0, 0.0)).r;
          float hD = texture2D(uTerrainMap, tUvC - vec2(0.0, 1.0 / 210.0)).r;
          float hU = texture2D(uTerrainMap, tUvC + vec2(0.0, 1.0 / 210.0)).r;
          vTerrainSlopeNorm = normalize(vec3(hL - hR, 2.0, hD - hU));`}
          if (uUseBakedGround > 0.5) {
            vec2 bakedUvF = clamp(vec2((vFolWorldPos.x + 64.0) / 128.0, (36.0 - vFolWorldPos.z) / 128.0), vec2(0.002), vec2(0.998));
            vec4 bgTap = texture2D(uBakedGround, bakedUvF);
            vExactLandCol = bgTap.rgb * mix(vec3(0.76, 0.86, 0.94), vec3(1.0), vCloudShadow);
            ${(isLambertMobile || wallToWall3D) ? 'vOakCanopySun = bgTap.a;' : ''}
          } else {
            vExactLandCol = evalSharedMeadowLandAlbedo(instOrigin, camInstDist, uWaterY, vCloudShadow);
          }
        } else {
          vTerrainSlopeNorm = vec3(0.0, 1.0, 0.0);
          vExactLandCol = vec3(0.052, 0.154, 0.016);
        }` : 'vTerrainSlopeNorm = vec3(0.0, 1.0, 0.0);\nvExactLandCol = vec3(0.052, 0.154, 0.016);'}
        ${(meadowMacroField && !isMobile) ? `{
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
          vec3 mt = mix(vec3(1.0), vec3(0.78, 0.90, 0.92), mClover * 0.50);
          mt = mix(mt, vec3(0.86, 0.94, 0.97), mSage * 0.42);
          mt = mix(mt, mix(vec3(1.04, 1.02, 0.90), vec3(1.08, 1.05, 0.88), tipBias), mStraw * 0.38);
          float fgMask = smoothstep(2.0, 10.5, instOrigin.z);
          float mgMask = smoothstep(4.0, 18.0, -instOrigin.z);
          float farMatch = smoothstep(48.0, 66.0, -instOrigin.z);
          mt = mix(mt, vec3(1.0), farMatch * 0.82);
          mt *= mix(vec3(1.0), mix(vec3(0.98, 1.00, 0.96), vec3(0.96, 1.00, 0.96), smoothstep(0.55, 0.96, vFolH)), fgMask);
          mt *= mix(vec3(1.0), vec3(0.98, 1.01, 1.02), mgMask);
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
        varying vec3 vExactLandCol;
        ${isMobile ? MOBILE_FILMIC_GRADE_GLSL : ''}
        varying vec3 vFolWorldNorm;
varying vec3 vTerrainSlopeNorm;
        varying float vFolH;
varying float vFolU;
        varying float vPetalFade;
        varying float vOakAO;
        ${(isLambertMobile || wallToWall3D) ? 'varying float vOakCanopySun;' : ''}
        varying vec3 vMacroTint;
        varying float vHillTaper;
        varying float vCloudShadow;
varying float vFolXzDist;
        ${isMobile ? 'varying float vFolCamDist;\n        varying float vFolBackDot;' : ''}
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
        ${isMobile ? '' : 'vec3 fV = normalize(cameraPosition - vFolWorldPos);'}
        vec3 fN = folShadeN;
        // Real photographic vertical petal/blade shading + stronger XZ camera-distance grass-to-land cohesion & tight detail attenuation
        float farLandBlend = ${petalShading ? '0.0' : (normalMode === 'vfold3d' ? 'farNormBlend' : `smoothstep(${isMobile ? '5.5, 18.0' : '7.5, 24.0'}, vFolXzDist)`)};
        float detailKeep   = ${petalShading ? '1.0' : `(1.0 - smoothstep(${isMobile ? '4.5, 14.0' : '5.5, 17.5'}, vFolXzDist))`};
        float farTuftLift = ${petalShading ? '0.0' : 'max(smoothstep(48.0, 66.0, -vFolWorldPos.z), 1.0 - smoothstep(0.10, 0.85, vHillTaper))'};
        float selfAO = mix(${petalShading ? '0.54, 1.10' : (normalMode === 'vfold3d' ? '1.00, 1.24' : '0.88, 1.12')}, smoothstep(${normalMode === 'vfold3d' ? '0.16' : '0.0'}, ${petalShading ? '0.72' : (normalMode === 'vfold3d' ? '0.76' : '0.68')}, vFolH));
        ${petalShading ? '' : 'selfAO = mix(1.0, selfAO, mix(0.10, 1.0, detailKeep)); selfAO = mix(selfAO, 1.10, farTuftLift * 0.96);'}
        vec3 rootCoolTint = ${petalShading ? 'mix(vec3(0.70, 0.74, 0.84), vec3(1.0), smoothstep(0.0, 0.52, vFolH))' : (normalMode === 'vfold3d' ? 'vec3(1.0)' : 'mix(vec3(0.82, 0.92, 0.88), vec3(1.0), smoothstep(0.0, 0.52, vFolH))')};
        ${petalShading ? '' : 'rootCoolTint = mix(vec3(1.0), rootCoolTint, mix(0.08, 1.0, detailKeep)); rootCoolTint = mix(rootCoolTint, vec3(0.98, 1.01, 1.02), farTuftLift);'}
        float cSh = vCloudShadow;
        ${petalShading ? 'float pLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)); diffuseColor.rgb = mix(vec3(pLuma), diffuseColor.rgb, 0.83);' : ''}
        vec3 effMacroTint = mix(vec3(1.0), vMacroTint, mix(0.10, 1.0, detailKeep));
        diffuseColor.rgb *= selfAO * rootCoolTint * mix(vec3(0.76, 0.86, 0.94), vec3(1.0), cSh) * effMacroTint;
        ${petalShading ? '' : (normalMode === 'vfold3d' ? `{
          // Damp per-instance color/texture variance tightly toward underlying land tone as horizontal XZ distance grows
          vec3 landGradCol = mix(vExactLandCol * mix(0.97, 1.05, vFolH), vExactLandCol * mix(0.90, 1.28, vFolH), detailKeep);
          diffuseColor.rgb *= mix(1.0, 1.22, detailKeep * smoothstep(0.05, 0.45, vFolH));
          diffuseColor.rgb = mix(landGradCol, diffuseColor.rgb, mix(0.12, 0.65, detailKeep));
          // Perceptual Blade-Splitting Trick (strictly near-camera; attenuated smoothly to 0 on mid/far slopes!)
          float sgU = max(0.0, 1.0 - abs(vFolU - 0.50) * 6.5);
          float splitGroove = sgU * sgU * smoothstep(0.06, 0.40, vFolH);
          float strandSide = smoothstep(0.42, 0.58, vFolU);
          vec3 dualStrandTint = mix(vec3(1.0), mix(vec3(0.92, 0.99, 0.98), vec3(1.04, 1.03, 0.95), strandSide), detailKeep);
          diffuseColor.rgb *= dualStrandTint * mix(1.0, mix(1.0, 0.84, splitGroove), detailKeep);
          // Strong progressive XZ camera-distance grass-to-land blend (up to ~88-92% uBakedGround cohesion on far slopes):
          // Near camera: crisp individual 3D blades. Mid/far XZ: base, mid-blade & tips melt seamlessly into terrain albedo, shadows & AO.
          float rootBlend = smoothstep(0.14, mix(0.42, 0.88, farLandBlend), vFolH);
          float tipSageMask = smoothstep(0.68, 0.99, vFolH) * (1.0 - farTuftLift);
          float midribBand = smoothstep(0.24, 0.76, 1.0 - abs(vFolU - 0.50) * 2.0);
          vec3 bladeCol = diffuseColor.rgb * mix(vec3(1.0), vec3(1.18, 1.12, 0.76) * (0.93 + 0.14 * midribBand), tipSageMask * 0.42 * cSh * mix(0.10, 1.0, detailKeep));
          float bladeKeep = rootBlend * mix(1.0, ${isMobile ? '0.08' : '0.12'}, farLandBlend);
          diffuseColor.rgb = mix(vExactLandCol, bladeCol, bladeKeep);
        }` : `{
          // Tier-2 hill tufts: blend lower 38% smoothly into underlying sunlit rolling hill albedo (eliminates horizontal base-stripe terracing!)
          float rootGroundMask = (1.0 - smoothstep(0.0, 0.38, vFolH)) * (1.0 - farTuftLift);
          vec3 hillBaseCol = mix(vec3(0.048, 0.086, 0.020), vec3(0.068, 0.104, 0.025), smoothstep(0.0, 0.38, vFolH))
            * mix(vec3(0.84, 0.90, 0.96), vec3(1.0), cSh) * vMacroTint;
          diffuseColor.rgb = mix(diffuseColor.rgb, hillBaseCol, rootGroundMask * 0.62);
        }`)}


        // Soft wrap diffuse on foreground flower petals (prevents flat cutout petals in close-up)
        float wrapL = max(dot(fN, uSunDir) * 0.65 + 0.35, 0.0);
        ${petalShading ? 'diffuseColor.rgb *= mix(vec3(0.64, 0.70, 0.82), vec3(1.10, 1.06, 0.96), smoothstep(0.12, 0.92, wrapL));' : ''}
      `)
      .replace('#include <lights_fragment_end>', /* glsl */ `
        #include <lights_fragment_end>
        {
          ${(isLambertMobile || wallToWall3D) ? 'reflectedLight.directDiffuse *= mix(0.16, 1.0, vOakCanopySun);' : ''}
          float dirLumaF = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float baseLumaF = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.01);
          float sunLitMask = smoothstep(baseLumaF * 0.12, baseLumaF * 0.46, dirLumaF)${(isLambertMobile || wallToWall3D) ? ' * vOakCanopySun' : ''};
          float inCastShadowF = 1.0 - sunLitMask;

          // Reuse deduplicated fV, fN, cSh, wrapL (and vertex-hoisted vFolBackDot on mobile!)
          ${isMobile ? '' : 'vec3 fV2 = fV;'}
          vec3 fN2 = fN;
          float cSh2 = cSh;
          float wrapL2 = wrapL;
          ${isMobile && !petalShading ? 'float blDot = vFolBackDot; float backL2 = blDot * blDot * smoothstep(0.05, 0.88, wrapL2);' : `float backL2 = pow(clamp(dot(${isMobile ? 'normalize(cameraPosition - vFolWorldPos)' : 'fV2'}, -uSunDir), 0.0, 1.0), ${petalShading ? '2.0' : '2.4'}) * smoothstep(0.05, 0.88, wrapL2);`}
          float tipTrans2 = smoothstep(${petalShading ? '0.16, 0.95' : '0.28, 0.98'}, vFolH);
          float tipSheen2 = tipTrans2 * ${petalShading ? 'wrapL2 * 0.38' : 'wrapL2 * 0.20'};
          ${isMobile && !petalShading ? '' : `vec3 fH2 = normalize(uSunDir + fV2);
          float cuticleArc2 = smoothstep(0.38, 0.62, vFolH) * (1.0 - smoothstep(0.88, 1.0, vFolH) * 0.28);
          ${normalMode === 'vfold3d' ? 'float rL2 = max(0.0, 1.0 - abs(vFolU - 0.25) * 5.0); float rR2 = max(0.0, 1.0 - abs(vFolU - 0.75) * 5.0); float gM2 = max(0.0, 1.0 - abs(vFolU - 0.50) * 6.5); float dualRidge2 = (rL2 * rL2 + rR2 * rR2) * (1.0 - gM2 * gM2 * 0.85);' : ''}
          float nh2_raw = max(dot(fN2, fH2), 0.0);
          ${isMobile ? 'float nh2_sq = nh2_raw * nh2_raw; float nh2_4 = nh2_sq * nh2_sq; float nh2_8 = nh2_4 * nh2_4; float nhPow = nh2_8 * nh2_8;' : `float nhPow = pow(nh2_raw, ${normalMode === 'vfold3d' ? '18.0' : '16.0'});`}
          float specSheen2 = min(nhPow * ${normalMode === 'vfold3d' ? 'cuticleArc2 * (0.14 + 0.18 * dualRidge2)' : `tipTrans2 * ${petalShading ? '0.04' : '0.045'}`}, ${petalShading ? '0.04' : (normalMode === 'vfold3d' ? '0.30' : '0.045')});
          float gr1 = 1.0 - max(dot(fN2, fV2), 0.0);
          float grazing2 = min((gr1 * gr1 * gr1) * max(dot(fV2, -uSunDir), 0.0), 0.30);`}

          // Restrained warm-silver sunlit breaks + cool muted sage backlit SSS (damped at far XZ so distant meadow stays velvety & shimmer-free)
          float farSpecKeep = mix(0.04, 1.0, detailKeep);
          float farSssKeep  = mix(0.08, 1.0, detailKeep);
          reflectedLight.directDiffuse += uSssCol * diffuseColor.rgb * (min(backL2 * ${petalShading ? '0.72, 0.52' : '0.36, 0.24'}) * tipTrans2 * farSssKeep + tipSheen2 * 0.85 * farSssKeep + ${petalShading ? '0.06' : '0.07 * smoothstep(0.0, 0.32, vFolH)'}) * uSssAmt * cSh2 * sunLitMask;
          ${petalShading ? '' : (isMobile ? `float coolBackSss = (blDot * blDot) * ${normalMode === 'vfold3d' ? '(0.24 + 0.36 * smoothstep(0.66, 0.98, vFolH))' : '0.24'} * vFolH * farSssKeep; reflectedLight.directDiffuse += vec3(0.76, 0.80, 0.36) * diffuseColor.rgb * coolBackSss * cSh2 * sunLitMask;` : `float coolBackSss = pow(clamp(dot(-fV2, uSunDir), 0.0, 1.0), 2.3) * ${normalMode === 'vfold3d' ? '(0.26 + 0.38 * smoothstep(0.66, 0.98, vFolH))' : '0.26'} * vFolH * farSssKeep; reflectedLight.directDiffuse += vec3(0.76, 0.80, 0.36) * diffuseColor.rgb * coolBackSss * cSh2 * sunLitMask;`)}
          ${petalShading ? 'reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.95, 0.95, 0.90) * (0.05 + 0.08 * wrapL2) * cSh2 * sunLitMask;' : (normalMode === 'vfold3d' ? 'float rootLightB = smoothstep(0.14, 0.42, vFolH); float upperArc = smoothstep(0.36, 0.92, vFolH); float upperTip70 = smoothstep(0.70, 0.99, vFolH); float midribSheen = 0.78 + 0.22 * (1.0 - abs(vFolU - 0.50) * 2.0); vec3 rootSunLift = vec3(0.95, 1.00, 0.86) * 0.14; vec3 bladeSunLift = vec3(0.95, 0.96, 0.90) * (0.12 + (upperArc * 0.20 + upperTip70 * 0.24 * midribSheen) * farSpecKeep); reflectedLight.directDiffuse += diffuseColor.rgb * mix(rootSunLift, bladeSunLift, rootLightB) * cSh2 * sunLitMask;' : 'float farTuftZ = smoothstep(50.0, 68.0, -vFolWorldPos.z); float mgSunLift = smoothstep(4.0, 22.0, -vFolWorldPos.z) * 0.08; reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.94, 0.95, 0.90) * (0.10 + mgSunLift + farTuftZ * 0.06 + tipTrans2 * mix(0.14, 0.06, farTuftZ)) * cSh2 * sunLitMask;')}
          ${isMobile && !petalShading ? '' : `${isLambertMobile ? 'reflectedLight.directDiffuse' : 'reflectedLight.directSpecular'} += vec3(0.84, 0.90, 0.84) * specSheen2 * farSpecKeep * ${normalMode === 'vfold3d' ? '(0.95 + 0.40 * smoothstep(0.68, 0.98, vFolH))' : 'uSssAmt'} * cSh2 * sunLitMask;
          ${petalShading ? '' : `reflectedLight.directDiffuse += vec3(0.72, 0.84, 0.74) * grazing2 * tipTrans2 * farSpecKeep * ${normalMode === 'vfold3d' ? '0.14' : '0.10'} * uSssAmt * cSh2 * sunLitMask;`}`}

          // Lifted cool-pine-sky cast tree shadow floor matched 1:1 with terrain shadow floor (zero black crush)
          ${petalShading
            ? 'reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.94, 1.03, 1.12), inCastShadowF);'
            : 'float tipCalm = mix(1.0, 0.92, smoothstep(0.55, 1.0, vFolH) * inCastShadowF); float shadowFloorLiftF = mix(0.38, 0.0, sunLitMask); reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.94, 1.03, 1.12) * tipCalm, inCastShadowF); reflectedLight.indirectDiffuse += (diffuseColor.rgb + vec3(0.010, 0.016, 0.012)) * (vec3(0.088, 0.138, 0.185) * 0.88 + vec3(0.045, 0.068, 0.026) * 0.50) * shadowFloorLiftF; reflectedLight.directDiffuse *= mix(0.84, 1.0, vOakAO); reflectedLight.indirectDiffuse *= mix(0.82, 1.0, vOakAO);'}
        }
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = ${isMobile ? 'vFolCamDist' : 'length(cameraPosition - vFolWorldPos)'};
        ${isMobile
          ? 'float aerial = smoothstep(uHazeParams.x, uHazeParams.y, dist) * uHazeParams.z;'
          : 'float expAerial = (1.0 - exp(-max(0.0, dist - 50.0) * 0.0075)) * 0.22;\n        float aerial = max(expAerial, smoothstep(uHazeParams.x, uHazeParams.y, dist) * uHazeParams.z);'}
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
    spreadMin = 0.14,
    spreadMax = 0.22,
    seed = isMobile ? 29311 : 19307,
    segs: segsOpt = undefined,
  } = opts;
  const positions = [], normals = [], uvs = [], colors = [], bladeSides = [], bladeAxes = [], indices = [];
  const rng = createRng(seed);

  // Cinematic moody cool desaturated Highland pasture palette:
  // 0-35%: deep cool forest-pine root shadow (#112018 -> #1a2f23)
  // 35-75%: natural muted cool meadow pine-sage (#2c4935 -> #38583f)
  // 75-100%: restrained cool sage-green sunlit tip (#5a7856 -> #688660, zero yellow-lime!)
  // Exact ref_misty_green.jpg living rain-washed film grass blade palette:
  // #172521 velvety shadow root -> #243827 deep forest -> #3e5b2e living mid-green -> #7c9848 fresh luminous tip
  // Natural photographic sun-warmed olive-meadow grass palette matched to water2_desktop_hero.jpg:
  // Lifted cool-pine roots (#243b24) -> natural meadow olive (#49682a-#577733) -> warm sunlit yellow-olive tips (#8ba448)
  const colRoot  = new THREE.Color('#284024');
  const colLower = new THREE.Color('#405e26');
  const colMid   = new THREE.Color('#5c7e32');
  const colTip   = new THREE.Color('#92ad4c');
  // Natural ~9% sun-warmed golden-olive fescue rush accent
  const colStrawRoot = new THREE.Color('#364920');
  const colStrawMid  = new THREE.Color('#728636');
  const colStrawTip  = new THREE.Color('#a6b450');
  const tmpC = new THREE.Color();

  const segs = segsOpt !== undefined ? segsOpt : (isMobile ? 3 : 4); // 4-seg (7 tris) desktop, 3-seg (5 tris) mobile for silky-smooth monotonic arches!

  const rollRad = (28.0 * Math.PI) / 180.0;
  const cosRoll = Math.cos(rollRad);
  const sinRoll = Math.sin(rollRad);

  for (let b = 0; b < totalBlades; b++) {
    const ang = (b / totalBlades) * Math.PI * 2.0 + (rng() - 0.5) * 0.52;
    const isOuter = b >= Math.floor(totalBlades * 0.36);
    const isDroop = b >= Math.floor(totalBlades * 0.68);
    const radMax = isOuter ? (spreadMin + rng() * (spreadMax - spreadMin)) : (spreadMin * 0.62);
    const rad = Math.pow(rng(), 0.58) * radMax;
    const bx = Math.cos(ang) * rad;
    const bz = Math.sin(ang) * rad;

    const yaw = ang + (rng() - 0.5) * 0.90;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const rx = -dz, rz = dx;

    // Varied natural meadow blade lengths with graceful organic arch
    const tier = b / totalBlades;
    const len = tier < 0.22
      ? (0.44 + rng() * 0.14)
      : (tier < 0.66 ? (0.56 + rng() * 0.18) : (0.72 + rng() * 0.22));

    const w0 = (isMobile ? (0.0098 + rng() * 0.0024) : (0.0098 + rng() * 0.0028)) * widthMul;

    // Clean length-preserving monotonic arc curvature in the blade's local outward plane
    // theta(t) = baseLean + bendTotal * t^2 -> graceful natural arch with zero kinks, zero twist, zero self-intersection
    const baseLean  = segs === 1
      ? (isDroop ? (0.30 + rng() * 0.22) : (isOuter ? (0.22 + rng() * 0.20) : (0.14 + rng() * 0.16)))
      : (isDroop ? (0.14 + rng() * 0.08) : (isOuter ? (0.09 + rng() * 0.08) : (0.05 + rng() * 0.07)));
    const bendTotal = segs === 1
      ? 0.0
      : (isDroop ? (0.58 + rng() * 0.22) : (isOuter ? (0.44 + rng() * 0.18) : (0.30 + rng() * 0.16)));

    const isStraw = (b === 4);
    const shadeVar = 0.94 + rng() * 0.12;

    const base = positions.length / 3;
    const segLen = len / segs;
    let reach = 0.0;
    let y = -0.10;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      if (s > 0) {
        const tMid = (s - 0.5) / segs;
        const thetaMid = baseLean + bendTotal * (tMid * tMid);
        reach += Math.sin(thetaMid) * segLen;
        y += Math.cos(thetaMid) * segLen;
      }

      const theta = baseLean + bendTotal * (t * t);
      const cosTh = Math.cos(theta);
      const sinTh = Math.sin(theta);

      // Constant planar blade side axis (zero twist)
      const sideX = rx;
      const sideZ = rz;

      // Smooth analytical normal perpendicular to tangent (dx*sinTh, cosTh, dz*sinTh), pointing upward/inward
      let fnx = -dx * cosTh;
      let fny = sinTh;
      let fnz = -dz * cosTh;
      const fnLen = Math.hypot(fnx, fny, fnz) || 1.0;
      fnx /= fnLen; fny /= fnLen; fnz /= fnLen;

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
      const hw = w0 * Math.max(0.0, 1.0 - Math.pow(t, 1.25));

      if (isStraw) {
        if (t < 0.5) tmpC.copy(colStrawRoot).lerp(colStrawMid, t * 2.0);
        else tmpC.copy(colStrawMid).lerp(colStrawTip, (t - 0.5) * 2.0);
      } else {
        if (t < 0.35) tmpC.copy(colRoot).lerp(colLower, t / 0.35);
        else if (t < 0.70) tmpC.copy(colLower).lerp(colMid, (t - 0.35) / 0.35);
        else tmpC.copy(colMid).lerp(colTip, (t - 0.70) / 0.30);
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
// 9. 3D SMOOTH-NORMAL ROUNDED LAKELAND SLATE BOULDERS (ZERO FLAT FACETS!)
// =========================================================================
function buildShoreCobbleGeo(isMobileDev = false) {
  // Craggy, asymmetric angular Lake District granite/slate boulder:
  // Multi-plane fracture cleavage flattening + ridged ledges + flat buried bottom seat (80 tris mobile / 320 tris desktop)
  const raw = new THREE.IcosahedronGeometry(0.38, isMobileDev ? 1 : 2);
  const rawPos = raw.attributes.position;
  const vertMap = new Map();
  const positions = [];
  const uvs = [];
  const indices = [];

  // 6 asymmetric geological cleavage planes (normal xyz, cut threshold) creating crisp faceted rock ledges
  const planes = [
    [ 0.72,  0.54,  0.43, 0.74],
    [-0.68,  0.48,  0.55, 0.72],
    [ 0.18,  0.86, -0.47, 0.76],
    [-0.45,  0.22, -0.86, 0.74],
    [ 0.82, -0.15, -0.55, 0.78],
    [-0.84, -0.12,  0.52, 0.76],
  ];

  for (let i = 0; i < rawPos.count; i++) {
    const vx = rawPos.getX(i), vy = rawPos.getY(i), vz = rawPos.getZ(i);
    const key = `${Math.round(vx * 1000)},${Math.round(vy * 1000)},${Math.round(vz * 1000)}`;
    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = positions.length / 3;
      vertMap.set(key, idx);
      const len = Math.hypot(vx, vy, vz) || 1.0;
      const nx = vx / len, ny = vy / len, nz = vz / len;

      // Planar cleavage flattening
      let rad = 1.0;
      for (let p = 0; p < planes.length; p++) {
        const d = nx * planes[p][0] + ny * planes[p][1] + nz * planes[p][2];
        if (d > planes[p][3]) {
          rad = Math.min(rad, planes[p][3] / d + 0.18 * (d - planes[p][3]));
        }
      }

      // Multi-octave ridged angular granite strata
      const r1 = 1.0 - Math.abs(Math.sin(nx * 3.8 + ny * 2.9 - nz * 3.4));
      const r2 = 1.0 - Math.abs(Math.cos(nx * 7.1 - nz * 6.4 + ny * 4.2));
      const ledge = 0.82 + 0.22 * r1 + 0.10 * r2;
      const scaleR = rad * ledge;

      let px = vx * scaleR * 1.34;
      let py = vy * scaleR * (ny < 0 ? 0.50 : 0.78);
      let pz = vz * scaleR * 1.08;
      // Asymmetric shoulder skew + flat buried bottom seat
      px += (ny > 0 ? ny * 0.055 : 0.0);
      if (py < -0.15) py = -0.15 + (py + 0.15) * 0.22;

      positions.push(px, py, pz);
      const u = (0.5 + Math.atan2(nz, nx) / (Math.PI * 2.0)) * 2.2;
      const v = (0.5 + Math.asin(Math.max(-1, Math.min(1, ny))) / Math.PI) * 2.2;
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
  const PATCH_SIZE_A = isMobileDev ? 9.8 : 11.8;
  const TARGET_RING_A = isMobileDev ? 360 : 2280;

  const bladeTex = createBotanicalBladeTexture(isMobileDev);
  // Per-clump fbm2D fescue/clover/hollow variation tints calibrated to natural olive-meadow daylight
  const colEmeraldHollow = new THREE.Color('#607c4e');
  const colMidSward = new THREE.Color('#98ae64');
  const colGoldenFescue = new THREE.Color('#c8ca6c');

  function make3DGrassMaterial(shaderOpts) {
    const mat = isMobileDev
      ? new THREE.MeshLambertMaterial({
          vertexColors: true,
          map: null,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshStandardMaterial({
          vertexColors: true,
          map: bladeTex,
          roughness: 0.68,
          metalness: 0.0,
          side: THREE.DoubleSide,
        });
    const tag = shaderOpts.wallToWall3D ? 'grass-wall-to-wall-3d' : 'grass-hero-3seg-clipmap';
    attachMeadowFoliageShader(mat, sunDir, '#8ea44c', 0.42, windUniforms, tag, {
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
      // Strong aperiodic jitter wrapped inside patchSize so zero grid rows are ever visible
      let lx = -patchSize * 0.5 + (gx + (rng() - 0.15) * 1.30) * cellX;
      let lz = -patchSize * 0.5 + (gy + (rng() - 0.15) * 1.30) * cellZ;
      if (lx < -patchSize * 0.5) lx += patchSize; else if (lx > patchSize * 0.5) lx -= patchSize;
      if (lz < -patchSize * 0.5) lz += patchSize; else if (lz > patchSize * 0.5) lz -= patchSize;
      const s = scaleRange[0] + rng() * scaleRange[1];
      dummy.position.set(lx, 0.0, lz);
      dummy.rotation.set((rng() - 0.5) * 0.18, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.18);
      dummy.scale.set(s * (0.74 + rng() * 0.58), s * (0.72 + rng() * 0.62), s * (0.74 + rng() * 0.58));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      const v = 0.94 + rng() * 0.14;
      const fescueMix = rng() < 0.24 ? (0.28 + rng() * 0.24) : 0.0;
      const hollowMix = rng() < 0.26 ? (0.22 + rng() * 0.20) : 0.0;
      tint.copy(colMidSward)
        .lerp(colEmeraldHollow, hollowMix)
        .lerp(colGoldenFescue, fescueMix);
      tint.setRGB(
        Math.max(0.015, tint.r * v),
        Math.max(0.030, tint.g * v),
        Math.max(0.012, tint.b * v)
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
    segs: isMobileDev ? 3 : 4,
    totalBlades: isMobileDev ? 6 : 9,
    widthMul: isMobileDev ? 1.04 : 1.04,
    spreadMin: 0.14,
    spreadMax: 0.22,
    seed: isMobileDev ? 29311 : 19307,
  });
  const grassMatA = make3DGrassMaterial({
    patchSize: PATCH_SIZE_A,
    fwdBiasMul: isMobileDev ? 0.56 : 0.38,
    lodFadeOut: isMobileDev ? [3.6, 5.4] : [4.2, 6.2],
    lodOutJit: isMobileDev ? 1.30 : 1.60,
    ringAIn: null,
  });
  const grassInstA = populateClipmapRing(grassGeoA, grassMatA, PATCH_SIZE_A, TARGET_RING_A, isMobileDev ? [1.12, 0.32] : [0.98, 0.32]);
  grassInstA.castShadow = false;

  // --- B. WALL-TO-WALL FULL-WORLD 3D 6q9QRP2GgH8 GRASS CLUMP FIELD (ZERO 2D GRASS!) ---
  // Static 2-segment (3 tris/blade) upright-fanning 6q9QRP2GgH8 clumps + dual-strand split shader (2x perceived blades)
  // Covers ENTIRE visible meadow, far banks, oak root-collar skirts, and rolling hillsides out to r ~58-62m!
  // Desktop: 4,800 clumps x 6 blades x 3 tris = 86,400 tris (total <= 270k tris)
  // Mobile : 2,400 clumps x 5 blades x 3 tris = 36,000 tris (total <= 95k tris, 12 draw calls!)
  // Ultra-lean 1-segment (1 tri/blade) tapered needle-sharp slivers with dual-strand shader crease!
  // Desktop: 8,500 clumps x 6 blades x 1 tri = 51,000 tris (+47% clumps at -51% fewer tris!)
  // Mobile : 3,800 clumps x 5 blades x 1 tri = 19,000 tris (+58% clumps, total scene <= 70k tris!)
  const grassGeoB = buildLongCurvy3DGrassGeo({
    isMobile: isMobileDev,
    segs: 1,
    totalBlades: isMobileDev ? 4 : 6,
    widthMul: isMobileDev ? 2.15 : 1.40,
    spreadMin: isMobileDev ? 0.30 : 0.24,
    spreadMax: isMobileDev ? 0.52 : 0.42,
    seed: isMobileDev ? 37159 : 27409,
  });
  const grassMatB = make3DGrassMaterial({
    cameraSmartLod3D: false,
    wallToWall3D: true,
    taperFarHill: !isMobileDev,
    bladeViewFatten: !isMobileDev,
    patchSize: PATCH_SIZE_A,
    fwdBiasMul: isMobileDev ? 0.56 : 0.38,
    lodFadeOut: null,
    ringAIn: isMobileDev ? [3.2, 5.2, PATCH_SIZE_A, 0.56] : [3.4, 5.6, PATCH_SIZE_A, 0.38],
    wallThinParams: isMobileDev ? [26.0, 54.0, 0.68] : [28.0, 56.0, 0.72],
  });

  function getTerrainSlope(x, z) {
    const dx = (getTerrainHeight(x + 1.0, z) - getTerrainHeight(x - 1.0, z)) * 0.5;
    const dz = (getTerrainHeight(x, z + 1.0) - getTerrainHeight(x, z - 1.0)) * 0.5;
    return Math.hypot(dx, dz);
  }
  function isGreenMeadowSpot(x, z, y) {
    const minY = (z < -1.0) ? 0.18 : 0.03;
    if (y - WATER_LEVEL < minY) return false;
    if (y > 18.0) return false;
    const slope = getTerrainSlope(x, z);
    if (slope > 0.68) return false;
    return true;
  }

  const TARGET_WALL_B = isMobileDev ? 2800 : 8850;
  const wallGrassSpots = [];

  // Pass 1: Lush 3D grass root-collar skirts around ALL 16 oak trunks
  const skirtsPerTree = isMobileDev ? 6 : 9;
  for (const oak of MEADOW_TREE_SPECS) {
    for (let k = 0; k < skirtsPerTree; k++) {
      const ang = (k / skirtsPerTree) * Math.PI * 2.0 + (rng() - 0.5) * 0.45;
      const rad = oak.r + 0.28 + rng() * 1.55;
      const x = oak.x + Math.cos(ang) * rad;
      const z = oak.z + Math.sin(ang) * rad;
      const sd = getPondSignedDistance(x, z);
      if (sd <= 0.04) continue;
      const y = getTerrainHeight(x, z);
      if (!isGreenMeadowSpot(x, z, y)) continue;
      const shoreTaper = smoothstep(0.04, 0.46, sd);
      const s = (isMobileDev ? 1.18 : 1.12) * (0.92 + rng() * 0.30) * (0.70 + 0.30 * shoreTaper);
      wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.65 + 0.35 * shoreTaper });
    }
  }

  // R2 plastic-constant low-discrepancy sequence (irrational slope eliminates all axial rows/striping!)
  const R2_A1 = 0.7548776662466927;
  const R2_A2 = 0.5698402909980532;
  let r2Idx = 1;

  // Pass 1b: Dedicated Near-XZ Camera & Foreground Bank Lush Fringe (within ~10-14m XZ of camera & near pond bank)
  const targetShoreFringe = wallGrassSpots.length + (isMobileDev ? 560 : 760);
  for (let tries = 0; tries < 10000 && wallGrassSpots.length < targetShoreFringe; tries++, r2Idx++) {
    const uSeq = (0.5 + r2Idx * R2_A1) % 1.0;
    const vSeq = (0.5 + r2Idx * R2_A2) % 1.0;
    const jAng1b = rng() * Math.PI * 2.0;
    const jRad1b = (0.15 + rng() * 0.65);
    const x = -14.5 + uSeq * 28.0 + Math.cos(jAng1b) * jRad1b;
    const z = -1.0 + vSeq * 16.5 + Math.sin(jAng1b) * jRad1b; // Near foreground bank & near-XZ camera meadow
    const sd = getPondSignedDistance(x, z);
    const minFringeSd = (z < 0.0) ? 0.48 : 0.14;
    if (sd < minFringeSd || sd > 6.5) continue;
    const y = getTerrainHeight(x, z);
    if (y - WATER_LEVEL < 0.03 || y > 10.0) continue;
    const shoreTaper = smoothstep(minFringeSd, minFringeSd + 0.36, sd);
    const s = (isMobileDev ? 1.24 : 1.14) * (0.92 + rng() * 0.28) * (0.78 + 0.22 * shoreTaper);
    wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.74 + 0.26 * shoreTaper });
  }

  // Pass 2: Dense near & mid lake banks + foreground-to-midground meadow (~32% of budget, z: +16..-20)
  const targetPass2 = Math.floor(TARGET_WALL_B * (isMobileDev ? 0.34 : 0.30));
  for (let tries = 0; tries < targetPass2 * 3 && wallGrassSpots.length < targetPass2; tries++, r2Idx++) {
    const uSeq = (0.5 + r2Idx * R2_A1) % 1.0;
    const vSeq = (0.5 + r2Idx * R2_A2) % 1.0;
    const jitAng = rng() * Math.PI * 2.0;
    const jitRad = (0.28 + rng() * 1.15);
    const sx = uSeq * 2.0 - 1.0;
    const wx = 0.84 * sx + 0.16 * sx * sx * sx;
    const x = wx * (isMobileDev ? 22.0 : 28.0) + Math.cos(jitAng) * jitRad;
    const z = 16.0 - vSeq * 36.0 + Math.sin(jitAng) * jitRad; // z: +16..-20
    const sd = getPondSignedDistance(x, z);
    const minSdP2 = (z < -1.0) ? 0.48 : 0.16;
    if (sd < minSdP2) continue;
    const y = getTerrainHeight(x, z);
    if (!isGreenMeadowSpot(x, z, y)) continue;
    const shoreTaper = smoothstep(minSdP2, minSdP2 + 0.36, sd);
    const s = (isMobileDev ? 1.20 : 1.10) * (0.92 + rng() * 0.30) * (0.72 + 0.28 * shoreTaper);
    wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.68 + 0.32 * shoreTaper });
  }

  // Pass 3: Ultra-dense visible far bank & rolling hillside bowl behind the lake (~62% of budget, z: -5..-44, x: -46..46)
  const targetPass3 = Math.floor(TARGET_WALL_B * 0.90);
  const domXSpan = isMobileDev ? 28.0 : 46.0;
  for (let tries = 0; tries < TARGET_WALL_B * 4 && wallGrassSpots.length < targetPass3; tries++, r2Idx++) {
    const uSeq = (0.5 + r2Idx * R2_A1) % 1.0;
    const vSeq = (0.5 + r2Idx * R2_A2) % 1.0;
    const jitAng = rng() * Math.PI * 2.0;
    const jitRad = (0.45 + rng() * 1.55);
    const sx = uSeq * 2.0 - 1.0;
    // Slight central-valley weighting so the visible far bank & rolling hills behind the tarn are wall-to-wall plush!
    const wx = 0.76 * sx + 0.24 * sx * sx * sx;
    const x = wx * domXSpan + Math.cos(jitAng) * jitRad;
    const vz = Math.pow(vSeq, 0.88); // Extra density across z = -5..-38 far bank & lower rolling slopes
    const z = -5.0 - vz * 40.0 + Math.sin(jitAng) * jitRad; // z: -5..-45
    const sd = getPondSignedDistance(x, z);
    if (sd < 0.48) continue;
    const y = getTerrainHeight(x, z);
    if (!isGreenMeadowSpot(x, z, y)) continue;
    const shoreTaper = smoothstep(0.48, 0.94, sd);
    const distScale = 1.0 + smoothstep(10.0, 44.0, Math.max(0.0, -z + 2.0)) * 0.24;
    const s = (isMobileDev ? 1.38 : 1.18) * (0.92 + rng() * 0.30) * distScale * (0.68 + 0.32 * shoreTaper);
    wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.64 + 0.36 * shoreTaper });
  }

  // Pass 4: Upper hillside crest & visible flank wrap (~10% of budget, z: -52..16, x: -46..46 — zero wasted behind-camera clumps)
  for (let tries = 0; tries < TARGET_WALL_B * 3 && wallGrassSpots.length < TARGET_WALL_B; tries++, r2Idx++) {
    const uSeq = (0.5 + r2Idx * R2_A1) % 1.0;
    const vSeq = (0.5 + r2Idx * R2_A2) % 1.0;
    const jitAng4 = rng() * Math.PI * 2.0;
    const jitRad4 = 0.55 + rng() * 1.85;
    const x = (uSeq * 2.0 - 1.0) * 46.0 + Math.cos(jitAng4) * jitRad4;
    const z = 16.0 - vSeq * 68.0 + Math.sin(jitAng4) * jitRad4; // z: +16..-52
    const sd = getPondSignedDistance(x, z);
    const minSdP4 = (z < -1.0) ? 0.48 : 0.16;
    if (sd < minSdP4) continue;
    const y = getTerrainHeight(x, z);
    if (!isGreenMeadowSpot(x, z, y)) continue;
    const shoreTaper = smoothstep(minSdP4, minSdP4 + 0.36, sd);
    const distScale = 1.0 + smoothstep(14.0, 50.0, Math.max(0.0, -z)) * 0.24;
    const s = (isMobileDev ? 1.26 : 1.16) * (0.92 + rng() * 0.30) * distScale * (0.68 + 0.32 * shoreTaper);
    wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.62 + 0.38 * shoreTaper });
  }

  // Bucket static grassInstB hillside into frustum-culled ~20m x 20m spatial chunks
  // (merges tiny edge cells so ~4-6 clean InstancedMesh chunks share grassGeoB & grassMatB!)
  const CHUNK_SIZE_B = 20.0;
  const chunkMap = new Map();
  for (let i = 0; i < wallGrassSpots.length; i++) {
    const g = wallGrassSpots[i];
    const cx = Math.floor(g.x / CHUNK_SIZE_B);
    const cz = Math.floor(g.z / CHUNK_SIZE_B);
    const key = `${cx},${cz}`;
    let bucket = chunkMap.get(key);
    if (!bucket) {
      bucket = { cx, cz, spots: [] };
      chunkMap.set(key, bucket);
    }
    bucket.spots.push(g);
  }
  const chunksB = Array.from(chunkMap.values());
  const minChunkSpots = Math.max(40, Math.floor(wallGrassSpots.length * 0.06));
  while (chunksB.length > 4) {
    chunksB.sort((a, b) => a.spots.length - b.spots.length);
    const smallest = chunksB[0];
    if (smallest.spots.length >= minChunkSpots && chunksB.length <= 5) break;
    let bestIdx = 1;
    let bestDist = Infinity;
    for (let j = 1; j < chunksB.length; j++) {
      const dx = chunksB[j].cx - smallest.cx;
      const dz = chunksB[j].cz - smallest.cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDist) {
        bestDist = d2;
        bestIdx = j;
      }
    }
    const target = chunksB[bestIdx];
    for (let k = 0; k < smallest.spots.length; k++) {
      target.spots.push(smallest.spots[k]);
    }
    chunksB.shift();
  }

  let maxChunkLen = 1;
  for (let c = 0; c < chunksB.length; c++) {
    if (chunksB[c].spots.length > maxChunkLen) maxChunkLen = chunksB[c].spots.length;
  }
  const wallHashArr = new Float32Array(maxChunkLen);
  for (let i = 0; i < maxChunkLen; i++) {
    wallHashArr[i] = rng();
  }
  grassGeoB.setAttribute('aHash', new THREE.InstancedBufferAttribute(wallHashArr, 1));

  for (let c = 0; c < chunksB.length; c++) {
    const spots = chunksB[c].spots;
    const chunkInst = new THREE.InstancedMesh(grassGeoB, grassMatB, spots.length);
    chunkInst.frustumCulled = true;
    chunkInst.castShadow = false;
    chunkInst.receiveShadow = false;

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    for (let i = 0; i < spots.length; i++) {
      const g = spots[i];
      const wx = noise2D(g.x * 0.05 + 2.1, g.z * 0.05 + 7.4) - 0.5;
      const wz = noise2D(g.x * 0.05 + 6.3, g.z * 0.05 + 1.9) - 0.5;
      const macroN = fbm2D(g.x * 0.068 + wx * 1.6, g.z * 0.068 + wz * 1.6);
      const microN = noise2D(g.x * 0.24 - 1.3, g.z * 0.24 + 3.7);
      const clumpField = macroN * 0.76 + microN * 0.24;
      const fescueDrift = smoothstep(0.50, 0.80, clumpField);
      const cloverHollow = 1.0 - smoothstep(0.22, 0.50, clumpField);
      const heightMul = 0.78 + smoothstep(0.20, 0.82, clumpField) * 0.48;

      dummy.position.set(g.x, g.y, g.z);
      dummy.rotation.set((rng() - 0.5) * 0.22, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.22);
      dummy.scale.set(
        g.s * (0.70 + rng() * 0.68),
        g.s * g.shY * (0.70 + rng() * 0.68) * heightMul,
        g.s * (0.70 + rng() * 0.68)
      );
      dummy.updateMatrix();
      chunkInst.setMatrixAt(i, dummy.matrix);

      if (g.x < minX) minX = g.x;
      if (g.x > maxX) maxX = g.x;
      if (g.y < minY) minY = g.y;
      if (g.y > maxY) maxY = g.y;
      if (g.z < minZ) minZ = g.z;
      if (g.z > maxZ) maxZ = g.z;

      const v = 0.94 + rng() * 0.14;
      const fescueMix = fescueDrift * 0.34;
      const hollowMix = cloverHollow * 0.30;
      tint.copy(colMidSward)
        .lerp(colEmeraldHollow, hollowMix)
        .lerp(colGoldenFescue, fescueMix);
      tint.setRGB(
        Math.max(0.015, tint.r * v),
        Math.max(0.030, tint.g * v),
        Math.max(0.012, tint.b * v)
      );
      chunkInst.setColorAt(i, tint);
    }

    chunkInst.instanceMatrix.needsUpdate = true;
    if (chunkInst.instanceColor) chunkInst.instanceColor.needsUpdate = true;
    chunkInst.boundingBox = new THREE.Box3(
      new THREE.Vector3(minX - 0.75, minY - 0.20, minZ - 0.75),
      new THREE.Vector3(maxX + 0.75, maxY + 1.45, maxZ + 0.75)
    );
    chunkInst.boundingSphere = new THREE.Sphere();
    chunkInst.boundingBox.getBoundingSphere(chunkInst.boundingSphere);
    chunkInst.matrixAutoUpdate = false;
    chunkInst.updateMatrix();
    group.add(chunkInst);
  }

  // --- C. WEATHERED LAKE DISTRICT MOSSY GRANITE & SLATE BOULDERS (REAL PBR + 4 ASYMMETRIC CLUSTERS) ---
  const rockGeo = buildShoreCobbleGeo(isMobileDev);
  const rockMat = isMobileDev
    ? new THREE.MeshLambertMaterial({
        map: REAL_SCANS.pondBedDiff,
      })
    : new THREE.MeshStandardMaterial({
        map: REAL_SCANS.pondBedDiff,
        normalMap: REAL_SCANS.pondBedNor,
        normalScale: new THREE.Vector2(1.45, 1.45),
        roughness: 0.86,
        metalness: 0.0,
      });
  rockMat.customProgramCacheKey = () => `meadow-shore-granite-v9-p7-${isMobileDev ? 'm' : 'd'}`;
  rockMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCloudTime = CLOUD_SHADOW_UNIFORMS.uTime;
    shader.uniforms.uCloudSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudCover = CLOUD_SHADOW_UNIFORMS.uCloudCover;
    shader.uniforms.uWaterY = { value: WATER_LEVEL };
    shader.uniforms.uInReflPass = MOBILE_GRADE_UNIFORMS.uInReflPass;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockWorldPos;\nvarying vec3 vRockWorldNorm;\nvarying float vRockLocalY;')
      .replace('#include <worldpos_vertex>', /* glsl */ `
        #include <worldpos_vertex>
        vRockWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vRockWorldNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        vRockLocalY = transformed.y;
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform float uWaterY;
        uniform float uInReflPass;
        varying vec3 vRockWorldPos;
        varying vec3 vRockWorldNorm;
        varying float vRockLocalY;
        ${isMobileDev ? MOBILE_FILMIC_GRADE_GLSL : ''}
        ${isMobileDev ? CLOUD_SHADOW_GLSL_MOBILE : CLOUD_SHADOW_GLSL}
        ${isMobileDev ? '' : `float slateFracture2D(vec2 p) {
          vec2 q = mat2(0.86, -0.51, 0.51, 0.86) * p;
          float n1 = csNoise(vec2(q.x * 2.4, q.y * 4.8));
          float r1 = 1.0 - abs(n1 * 2.0 - 1.0);
          float n2 = csNoise(q * 7.6 + vec2(2.3, -1.9));
          float r2 = 1.0 - abs(n2 * 2.0 - 1.0);
          return r1 * 0.60 + r2 * 0.40;
        }
        float triplanarSlateHeight(vec3 p, vec3 n) {
          vec3 w = pow(abs(n), vec3(3.0));
          w /= max(w.x + w.y + w.z, 0.001);
          return slateFracture2D(p.zy) * w.x + slateFracture2D(p.xz) * w.y + slateFracture2D(p.xy) * w.z;
        }`}
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        {
          // Weathered Lake District mossy granite & slate boulders: real scanned micro-relief, deep crevice AO, wet 0.42x waterline, olive moss top
          vec3 rN = normalize(vRockWorldNorm);
          ${isMobileDev
            ? `float gNoise = csNoise(vRockWorldPos.xz * 4.2 + vec2(vRockWorldPos.y * 5.0, -2.3));
          float gFine  = csNoise(vRockWorldPos.xz * 12.5 - vec2(3.1, 1.7));
          float slateH = (1.0 - abs(gNoise * 2.0 - 1.0)) * 0.64 + (1.0 - abs(gFine * 2.0 - 1.0)) * 0.36;
          float microH = gFine;`
            : `float slateH = triplanarSlateHeight(vRockWorldPos, rN);
          float microH = csNoise(vRockWorldPos.xz * 19.0 + vec2(vRockWorldPos.y * 9.5, -2.4));`}
          float creviceMask = smoothstep(0.50, 0.16, slateH);
          float ridgeMask   = smoothstep(0.68, 0.94, slateH);

          float rockLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          // Weathered mid-grey / warm-slate granite (linear ~0.18-0.22 light, never chalk-white!)
          vec3 graniteCrevice = vec3(0.026, 0.029, 0.033);
          vec3 graniteDark    = vec3(0.078, 0.082, 0.086);
          vec3 graniteLight   = vec3(0.198, 0.190, 0.174);
          float grain = clamp(rockLuma * 1.35 + slateH * 0.50 + (microH - 0.5) * 0.34, 0.0, 1.0);
          vec3 slateCol = mix(graniteDark, graniteLight, smoothstep(0.14, 0.86, grain));
          // Deep crevice AO along fracture lines
          slateCol = mix(slateCol, graniteCrevice, creviceMask * 0.72);
          // Subtle mineral edge highlight on sharp ridges (restrained, zero chalk)
          slateCol += vec3(0.024, 0.022, 0.019) * ridgeMask;

          // Grounded contact occlusion where the boulder seats into the mossy bank
          float bankContactAO = smoothstep(-0.20, 0.14, vRockLocalY);
          slateCol *= mix(0.54, 1.0, bankContactAO);

          // Dark wet capillary waterline band (0.42x darker within 0.14m of WATER_LEVEL)
          float wetBand = 1.0 - smoothstep(uWaterY - 0.04, uWaterY + 0.14, vRockWorldPos.y);
          slateCol *= mix(1.0, 0.42, wetBand);

          // Natural olive-moss growth on upward-facing facets (rN.y > 0.55) above waterline
          float mossPatch = smoothstep(0.32, 0.72, ${isMobileDev ? 'gNoise * 0.65 + gFine * 0.35' : 'csNoise(vRockWorldPos.xz * 3.1 + vec2(1.7, -2.3)) * 0.68 + microH * 0.32'});
          float upMoss = smoothstep(0.55, 0.82, rN.y) * smoothstep(uWaterY + 0.03, uWaterY + 0.16, vRockWorldPos.y) * mossPatch;
          vec3 mossDark = vec3(0.032, 0.056, 0.018);
          vec3 mossSun  = vec3(0.098, 0.132, 0.034);
          vec3 mossCol  = mix(mossDark, mossSun, microH);
          slateCol = mix(slateCol, mossCol, upMoss * 0.68);

          float cSh = getVolumetricCloudShadow(vRockWorldPos);
          diffuseColor.rgb = slateCol * mix(vec3(0.84, 0.88, 0.94), vec3(1.0), cSh);
        }
      `)
      .replace('#include <normal_fragment_maps>', isMobileDev ? '#include <normal_fragment_maps>' : /* glsl */ `
        #include <normal_fragment_maps>
        {
          float rockCamDist = length(cameraPosition - vRockWorldPos);
          float bumpFade = smoothstep(22.0, 5.5, rockCamDist);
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
              float maxGrad = absDet * 0.52;
              if (gradLen > maxGrad) surfGrad *= maxGrad / max(gradLen, 1e-6);
              normal = normalize(absDet * normal - surfGrad * (0.62 * bumpFade));
            }
          }
        }
      `)
      .replace('#include <roughnessmap_fragment>', isMobileDev ? '#include <roughnessmap_fragment>' : /* glsl */ `
        #include <roughnessmap_fragment>
        float wetBandR = 1.0 - smoothstep(uWaterY - 0.04, uWaterY + 0.16, vRockWorldPos.y);
        float mossCapR = smoothstep(0.55, 0.80, normalize(vRockWorldNorm).y) * smoothstep(uWaterY + 0.03, uWaterY + 0.16, vRockWorldPos.y);
        roughnessFactor = mix(mix(0.86, 0.34, wetBandR), 0.94, mossCapR * 0.78);
      `)
      .replace('#include <lights_fragment_end>', /* glsl */ `
        #include <lights_fragment_end>
        vec3 rockNEnd = normalize(vRockWorldNorm);
        float coolUnder = smoothstep(0.25, -0.55, rockNEnd.y);
        reflectedLight.indirectDiffuse *= mix(vec3(0.96, 0.96, 0.94), vec3(0.84, 0.94, 1.08), coolUnder);
      `)
      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
        ${isMobileDev ? 'if (uInReflPass < 0.5) { gl_FragColor.rgb = applyMobileFilmicGrade(gl_FragColor.rgb); }' : ''}
      `);
  };
  const rockSpots = [];
  // 4 natural asymmetric Lake District boulder outcrops with wide grassy/shingle gaps (zero pearl-necklace ring!)
  const boulderClusters = [
    { baseAng: 3.88, count: 11, spread: 0.22 }, // Far-left cove outcrop
    { baseAng: 4.94, count: 12, spread: 0.24 }, // Far-center-right cove outcrop
    { baseAng: 0.10, count: 11, spread: 0.25 }, // Right-side mossy bank pocket
    { baseAng: 2.68, count:  9, spread: 0.20 }, // Near-left bank accent
  ];
  for (let c = 0; c < boulderClusters.length; c++) {
    const { baseAng, count: rocksInCluster, spread: angSpread } = boulderClusters[c];
    for (let k = 0; k < rocksInCluster; k++) {
      // Cluster core tighter around hero stones with a few outlying half-buried cobbles
      const ang = baseAng + (rng() - 0.5) * angSpread * (k < 3 ? 0.55 : 1.0);
      let rEst = 10.5;
      for (let it = 0; it < 8; it++) {
        const tx = Math.cos(ang) * rEst;
        const tz = -3.0 + Math.sin(ang) * rEst * 0.65;
        rEst -= getPondSignedDistance(tx, tz) * 0.55;
      }
      // Seat every shoreline boulder firmly into the rising grassy bank (pondSd in [0.12..0.48]) so zero water leaks behind any stone!
      const isHeroRock = k === 0 || (k === 1 && rng() > 0.30);
      const targetSd = isHeroRock ? (0.14 + rng() * 0.18) : (0.12 + rng() * 0.36);
      let rRock = rEst + targetSd;
      for (let it = 0; it < 6; it++) {
        const tx = Math.cos(ang) * rRock;
        const tz = -3.0 + Math.sin(ang) * rRock * 0.65;
        rRock -= (getPondSignedDistance(tx, tz) - targetSd) * 0.55;
      }
      const x = Math.cos(ang) * rRock;
      const z = -3.0 + Math.sin(ang) * rRock * 0.65;
      const rockSd = getPondSignedDistance(x, z);
      if (rockSd < 0.10 || rockSd > 0.54) continue;
      const y = getTerrainHeight(x, z);
      if (y < WATER_LEVEL - 0.10 || y > WATER_LEVEL + 0.52) continue;
      const sizeScale = isHeroRock
        ? (1.28 + rng() * 0.37)
        : (0.45 + rng() * 0.65);
      // Half-bury smaller cobbles naturally into the bank
      const buryDepth = isHeroRock ? (0.14 + rng() * 0.06) : (0.16 + rng() * 0.12);
      rockSpots.push({ x, y: y - buryDepth, z, s: sizeScale });
    }
  }
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockSpots.length);
  rockInst.castShadow = false;
  rockInst.receiveShadow = !isMobileDev;
  rockSpots.forEach((rk, i) => {
    dummy.position.set(rk.x, rk.y, rk.z);
    dummy.rotation.set((rng() - 0.5) * 0.55, rng() * Math.PI * 2.0, (rng() - 0.5) * 0.55);
    dummy.scale.set(rk.s * (0.92 + rng() * 0.48), rk.s * (0.56 + rng() * 0.38), rk.s * (0.84 + rng() * 0.44));
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);
    const shade = 0.78 + rng() * 0.32;
    tint.setRGB(shade * 0.98, shade * 1.00, shade * 0.96);
    rockInst.setColorAt(i, tint);
  });
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.matrixAutoUpdate = false;
  rockInst.updateMatrix();
  group.add(rockInst);

  // Enforce castShadow = false on EVERY mesh inside foliage.group (grass blades must NEVER cast shadows)
  group.castShadow = false;
  group.traverse((obj) => {
    if (obj.isMesh) obj.castShadow = false;
  });

  return { group };
}
