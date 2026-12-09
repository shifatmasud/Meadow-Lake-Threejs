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
  SHARED_TURF_ALBEDO_GLSL,
  REAL_SCANS,
  WATER_LEVEL,
  MEADOW_TREE_SPECS,
  getTerrainDataTexture,
  BAKED_GROUND_UNIFORMS, POST_GRADE_UNIFORMS, MEADOW_FILMIC_GRADE_GLSL,
} from './assets.js';

function createBotanicalBladeTexture() {
  const w = 64, h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const baseGrad = ctx.createLinearGradient(0, 0, w, 0);
  baseGrad.addColorStop(0.00, '#c8d2c0');
  baseGrad.addColorStop(0.14, '#e6ece0');
  baseGrad.addColorStop(0.42, '#f2f6ec');
  baseGrad.addColorStop(0.50, '#ffffff');
  baseGrad.addColorStop(0.58, '#f2f6ec');
  baseGrad.addColorStop(0.86, '#e6ece0');
  baseGrad.addColorStop(1.00, '#c8d2c0');
  ctx.fillStyle = baseGrad;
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
    normalMode = 'up',
    softScanMap = false,
    lodFadeOut = null,
    lodOutJit = null,
    ringAIn = null,
    lodFadeIn = null,
    cameraSmartLod3D = false,
    wallToWall3D = false,
    wallThinParams = null,
    patchSize = 24.0,
    fwdBiasMul = 0.42,
    terrainDataTex = null,
    bladeViewFatten = false,
    uprightCylBillboard = false,
  } = opts;

  const useBakedShadow = cameraSmartLod3D || wallToWall3D;
  const vertexLit3DGrass = (normalMode === 'vfold3d' && !petalShading);
  mat.customProgramCacheKey = () => `meadow-foliage-realbotany-v60-p13-${cacheTag}`;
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
    shader.uniforms.uGradeExposure = POST_GRADE_UNIFORMS.uExposure;
    shader.uniforms.uDirectOutput = POST_GRADE_UNIFORMS.uDirectOutput;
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
      const jitSpanVal = lodOutJit !== null ? lodOutJit : 1.20;
      shader.uniforms.uLodOut = { value: new THREE.Vector3(lodFadeOut ? lodFadeOut[0] : 99.0, lodFadeOut ? lodFadeOut[1] : 100.0, jitSpanVal) };
      shader.uniforms.uRingAIn = { value: ringAIn ? new THREE.Vector4(ringAIn[0], ringAIn[1], ringAIn[2], ringAIn[3]) : new THREE.Vector4(-1.0, -1.0, 1.0, 0.36) };
      shader.uniforms.uRingAInJit = { value: 1.60 };
    }
    if (wallToWall3D) {
      const wt = wallThinParams || [22.0, 60.0, 0.48];
      shader.uniforms.uWallThin = { value: new THREE.Vector3(wt[0], wt[1], wt[2]) };
    }

    const lodJitSpan = '1.6';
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
      worldNormExpr = 'normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal)';
    } else if (normalMode === 'petal' || petalShading) {
      worldNormExpr = 'normalize(mix(vec3(0.0, 1.0, 0.0), normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal), 0.86))';
    } else if (normalMode === 'tuft2d') {
      worldNormExpr = 'vec3(0.0, 1.0, 0.0)';
    }

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uWindAmp;
uniform float uHScale;
${(cameraSmartLod3D || wallToWall3D) ? 'uniform sampler2D uTerrainMap;\n' : ''}${(cameraSmartLod3D || wallToWall3D) ? 'uniform vec3 uLodOut;\nuniform vec4 uRingAIn;\nuniform float uRingAInJit;\n' : ''}${wallToWall3D ? 'uniform vec3 uWallThin;\nattribute float aHash;\n' : ''}${(cameraSmartLod3D || wallToWall3D || lodFadeOut || lodFadeIn) ? 'uniform float uPatchSize;\nuniform float uFwdBiasMul;' : ''}
${useBakedShadow ? 'varying float vOakCanopySun;' : ''}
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
${vertexLit3DGrass ? 'uniform vec3 uSunDir; uniform vec3 uSssCol; uniform float uSssAmt; uniform vec3 uHazeColor; uniform vec3 uHazeParams; varying vec3 vGrassFinalCol;\n' + MEADOW_FILMIC_GRADE_GLSL : ''}
${CLOUD_SHADOW_GLSL}
${OAK_CONTACT_AO_GLSL}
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
        ) * 0.32;
        vec2 wrappedXZ = rawWrappedXZ + aperiodicOff;
        vec2 toInstXZ = wrappedXZ - cameraPosition.xz;
        float camInstDistXZ = length(toInstXZ);
        bool behindCamCulled = (horizLen > 0.35) && (camInstDistXZ > 2.2) && (dot(toInstXZ / max(camInstDistXZ, 1e-4), camFwdXZ) < -0.25);
        float patchDistXZ = length(wrappedXZ - patchCenterXZ);
        bool boundsCulled = behindCamCulled || (wrappedXZ.y < -68.0) || (wrappedXZ.y > 26.0) || (abs(wrappedXZ.x) > 58.0) || (patchDistXZ > uLodOut.y + uLodOut.z * 0.55);
        float groundY = 0.0;
        float pondSd = -1.0;
        vec2 terrGrad = vec2(0.0);
        if (!boundsCulled) {
          vec2 terrUv = clamp(vec2((wrappedXZ.x + 115.0) / 230.0, (wrappedXZ.y + 173.0) / 210.0), vec2(0.002), vec2(0.998));
          vec4 terrSample = texture2D(uTerrainMap, terrUv);
          groundY = terrSample.r;
          pondSd = terrSample.g;
          terrGrad = terrSample.ba;
        }
        vec3 wrapDelta = vec3(wrappedXZ.x - baseXZ.x, groundY - 0.05, wrappedXZ.y - baseXZ.y);
        vec3 instOrigin = vec3(wrappedXZ.x, groundY - 0.05, wrappedXZ.y);
        float camInstDist = length(cameraPosition - vec3(wrappedXZ.x, groundY, wrappedXZ.y));
        float minShoreSd = (wrappedXZ.y < -1.0) ? 0.48 : 0.14;
        float minShoreY  = (wrappedXZ.y < -1.0) ? 0.18 : 0.03;
        bool smartCulled = boundsCulled || (pondSd < minShoreSd) || (groundY < minShoreY);
        float shoreTaper = smoothstep(minShoreSd, minShoreSd + 0.32, pondSd);` : `vec3 instOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float camInstDist = length(cameraPosition - instOrigin);
        ${(lodFadeOut || lodFadeIn) ? 'float patchDistXZ = length(instOrigin.xz - patchCenterXZ);' : ''}
        ${(wallToWall3D || lodFadeOut || lodFadeIn) ? `vec2 toInstXZ = instOrigin.xz - cameraPosition.xz;
        float camInstDistXZ = length(toInstXZ);
        bool behindCamCulled = (horizLen > 0.35) && (camInstDistXZ > 2.2) && (dot(toInstXZ / max(camInstDistXZ, 1e-4), camFwdXZ) < -0.32);` : ''}`}
        ${bladeViewFatten ? `{
          vec3 bladeRootSideW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * vec3(aBladeAxis.x, 0.0, aBladeAxis.y));
          vec3 toCamW = normalize(cameraPosition - instOrigin);
          vec3 toCamHoriz = length(toCamW.xz) > 0.001 ? normalize(vec3(toCamW.x, 0.0, toCamW.z)) : vec3(0.0, 0.0, 1.0);
          vec3 camRightW = vec3(toCamHoriz.z, 0.0, -toCamHoriz.x);
          float alignC = dot(bladeRootSideW, camRightW);
          float edgeOn = 1.0 - smoothstep(0.18, 0.78, abs(alignC));
          float topDownAmt = smoothstep(0.35, 0.85, abs(toCamW.y));
          float viewWiden = max(edgeOn, topDownAmt * 0.68);
          float sgn = alignC >= 0.0 ? 1.0 : -1.0;
          float tipTaper = max(0.0, 1.0 - pow(clamp(uv.y, 0.0, 1.0), 1.25));
          float distBoost = mix(1.0, ${wallToWall3D ? '1.85' : '1.45'}, smoothstep(2.5, ${wallToWall3D ? '36.0' : '11.0'}, camInstDist));
          float edgePad = 0.0092 * tipTaper * viewWiden * distBoost;
          float estGeomHW = 0.0112 * tipTaper;
          float minScreenHW = min(camInstDist * 0.00145, ${wallToWall3D ? '0.036' : '0.022'});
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
        vOakAO = ${petalShading ? '1.0' : '(uUseBakedGround > 0.5 ? 1.0 : getOakTrunkContactAO(instOrigin))'};
        ${useBakedShadow ? 'vOakCanopySun = 1.0;' : ''}
        vCloudShadow = 1.0;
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
          float clumpSpreadComp = mix(1.05, 1.95, farDenseT);
          float distHeightComp = mix(1.0, 1.14, farDenseT);
          if (behindCamCulled || distThinned || ringBInScale < 0.02) {
            transformed = vec3(0.0);
          } else {
            float extraRibbonW = mix(0.0, 0.013, farDenseT) * pow(max(0.0, 1.0 - uv.y), 0.88);
            if (abs(aBladeSide) > 0.01 && extraRibbonW > 0.0001) {
              transformed.xz += aBladeAxis * (aBladeSide * extraRibbonW);
            }
            transformed.xz *= clumpSpreadComp * mix(0.45, 1.0, sqrt(ringBInScale));
            transformed.y *= distHeightComp * ringBInScale;
          }
        }` : ''}
        ${taperFarHill ? 'float instJit = (mfHash(instOrigin.xz * 0.73 + vec2(11.3, -7.1)) - 0.5) * 14.0; float contourWave = (mfNoise(instOrigin.xz * 0.045) - 0.5) * 9.0; float hillTaper = 1.0 - smoothstep(56.0, 74.0, -instOrigin.z + instJit + contourWave); vHillTaper = hillTaper; if (hillTaper < 0.025) { transformed = vec3(0.0); } else { transformed.y *= hillTaper; transformed.xz *= mix(0.15, 1.0, sqrt(hillTaper)); }' : 'vHillTaper = 1.0;'}
        if (dot(transformed, transformed) > 1e-6) {
          vCloudShadow = (uUseBakedGround > 0.5) ? 1.0 : getVolumetricCloudShadow(instOrigin);
          float bendT = clamp(uv.y, 0.0, 1.0);
          float bend = bendT * (0.25 + 0.75 * bendT);
          ${cameraSmartLod3D ? `{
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
          vec2 wWarp = vec2(
            mfNoise(instOrigin.xz * 0.095 + vec2(2.3, -4.1)),
            mfNoise(instOrigin.xz * 0.135 + vec2(-5.7, 3.4))
          ) * 4.6;
          float gustWave = sin(uTime * 1.40 + wWarp.x + clumpPhase * 0.38) * 0.58
                         + sin(uTime * 2.25 + wWarp.y * 1.25 + clumpPhase * 0.72 + position.x * 1.1) * 0.42;
          transformed.x += gustWave * 0.16 * amp;
          transformed.z += cos(uTime * 1.18 + wWarp.y - wWarp.x * 0.5 + clumpPhase * 0.52) * 0.10 * amp;
          transformed.y -= abs(gustWave) * 0.03 * amp;
        }
      `)
      .replace('#include <project_vertex>', cameraSmartLod3D ? /* glsl */ `
        vec4 mvPosition = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        mvPosition.xyz += wrapDelta;
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = (dot(transformed, transformed) <= 1e-6) ? vec4(2.0, 2.0, 2.0, 1.0) : (projectionMatrix * mvPosition);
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
        vFolXzDist = length(vFolWorldPos.xz - cameraPosition.xz);
        ${(cameraSmartLod3D || wallToWall3D) ? `if (dot(transformed, transformed) > 1e-6) {
          ${cameraSmartLod3D
            ? 'vTerrainSlopeNorm = normalize(vec3(-terrGrad.x, 1.0, -terrGrad.y));'
            : 'vec2 tUvC = clamp(vec2((instOrigin.x + 115.0) / 230.0, (instOrigin.z + 173.0) / 210.0), vec2(0.006), vec2(0.994)); vec2 tGradB = texture2D(uTerrainMap, tUvC).ba; vTerrainSlopeNorm = normalize(vec3(-tGradB.x, 1.0, -tGradB.y));'}
          if (uUseBakedGround > 0.5) {
            vec2 bakedUvF = clamp(vec2((vFolWorldPos.x + 64.0) / 128.0, (36.0 - vFolWorldPos.z) / 128.0), vec2(0.002), vec2(0.998));
            vec4 bgTap = texture2D(uBakedGround, bakedUvF);
            vExactLandCol = bgTap.rgb;
            ${useBakedShadow ? 'vOakCanopySun = bgTap.a;' : ''}
          } else {
            vExactLandCol = evalSharedMeadowLandAlbedo(instOrigin, camInstDist, uWaterY, vCloudShadow);
          }
        } else {
          vTerrainSlopeNorm = vec3(0.0, 1.0, 0.0);
          vExactLandCol = vec3(0.052, 0.154, 0.016);
        }` : 'vTerrainSlopeNorm = vec3(0.0, 1.0, 0.0);\nvExactLandCol = vec3(0.052, 0.154, 0.016);'}
        ${(meadowMacroField && !wallToWall3D) ? `{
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
        ${vertexLit3DGrass ? `{
          vec3 gBase = vec3(1.0);
          #ifdef USE_COLOR
            gBase *= color.rgb;
          #endif
          #ifdef USE_INSTANCING_COLOR
            gBase *= instanceColor.rgb;
          #endif
          vec3 bentN = normalize(vFolWorldNorm);
          bentN.y = max(bentN.y, 0.48);
          vec3 bladeN = normalize(mix(vec3(0.0, 1.0, 0.0), bentN, 0.26));
          float farNormBlendV = smoothstep(7.5, 24.0, vFolXzDist);
          float detailKeepV = 1.0 - smoothstep(5.5, 17.5, vFolXzDist);
          float farTuftLiftV = max(smoothstep(48.0, 66.0, -vFolWorldPos.z), 1.0 - smoothstep(0.10, 0.85, vHillTaper));
          float rootNormBlendV = smoothstep(0.16, 0.44, vFolH) * mix(1.0, 0.12, farNormBlendV);
          vec3 fN = normalize(mix(normalize(vTerrainSlopeNorm), bladeN, rootNormBlendV));
          vec3 fV = normalize(cameraPosition - vFolWorldPos);

          float selfAO = mix(1.00, 1.24, smoothstep(0.16, 0.76, vFolH));
          selfAO = mix(1.0, selfAO, mix(0.10, 1.0, detailKeepV));
          selfAO = mix(selfAO, 1.10, farTuftLiftV * 0.96);
          float cSh = vCloudShadow;
          vec3 effMacroTint = mix(vec3(1.0), vMacroTint, mix(0.10, 1.0, detailKeepV));
          gBase *= selfAO * mix(vec3(0.76, 0.86, 0.94), vec3(1.0), cSh) * effMacroTint;

          vec3 landGradCol = mix(vExactLandCol * mix(0.97, 1.05, vFolH), vExactLandCol * mix(0.90, 1.28, vFolH), detailKeepV);
          gBase *= mix(1.0, 1.22, detailKeepV * smoothstep(0.05, 0.45, vFolH));
          gBase = mix(landGradCol, gBase, mix(0.12, 0.65, detailKeepV));
          float rootBlend = smoothstep(0.14, mix(0.42, 0.88, farNormBlendV), vFolH);
          float tipSageMask = smoothstep(0.68, 0.99, vFolH) * (1.0 - farTuftLiftV);
          vec3 bladeCol = gBase * mix(vec3(1.0), vec3(1.18, 1.12, 0.76), tipSageMask * 0.42 * cSh * mix(0.10, 1.0, detailKeepV));
          float bladeKeep = rootBlend * mix(1.0, 0.12, farNormBlendV);
          vec3 diffCol = mix(vExactLandCol, bladeCol, bladeKeep);

          float ndlSun = max(dot(fN, uSunDir), 0.0);
          vec3 fillDir = normalize(vec3(22.0, 20.0, -24.0));
          float ndlFill = max(dot(fN, fillDir), 0.0);
          vec3 directDiff = diffCol * (vec3(1.80, 1.63, 1.26) * ndlSun + vec3(0.045, 0.094, 0.147) * ndlFill) * 1.15;
          vec3 indirectDiff = diffCol * mix(vec3(0.053, 0.083, 0.018), vec3(0.107, 0.258, 0.448), fN.y * 0.5 + 0.5) * 1.12;
          ${useBakedShadow ? 'directDiff *= mix(0.16, 1.0, vOakCanopySun);' : ''}

          float dirLumaF = dot(directDiff, vec3(0.299, 0.587, 0.114));
          float baseLumaF = max(dot(diffCol, vec3(0.299, 0.587, 0.114)), 0.01);
          float sunLitMask = smoothstep(baseLumaF * 0.12, baseLumaF * 0.46, dirLumaF)${useBakedShadow ? ' * vOakCanopySun' : ''};
          float inCastShadowF = 1.0 - sunLitMask;

          float wrapL2 = max(dot(fN, uSunDir) * 0.65 + 0.35, 0.0);
          float bDot2 = clamp(dot(fV, -uSunDir), 0.0, 1.0);
          float backL2 = (bDot2 * bDot2) * smoothstep(0.05, 0.88, wrapL2);
          float tipTrans2 = smoothstep(0.28, 0.98, vFolH);
          float tipSheen2 = tipTrans2 * wrapL2 * 0.20;
          vec3 fH2 = normalize(uSunDir + fV);
          float cuticleArc2 = smoothstep(0.38, 0.62, vFolH) * (1.0 - smoothstep(0.88, 1.0, vFolH) * 0.28);
          float nh2_raw = max(dot(fN, fH2), 0.0);
          float nh2s = nh2_raw * nh2_raw; float nh4s = nh2s * nh2s; float nh8s = nh4s * nh4s; float nhPow = nh8s * nh8s;
          float specSheen2 = min(nhPow * cuticleArc2 * 0.22, 0.30);
          float gr1 = 1.0 - max(dot(fN, fV), 0.0);
          float grazing2 = min((gr1 * gr1 * gr1) * max(dot(fV, -uSunDir), 0.0), 0.30);

          float farSpecKeep = mix(0.04, 1.0, detailKeepV);
          float farSssKeep  = mix(0.08, 1.0, detailKeepV);
          directDiff += uSssCol * diffCol * (min(backL2 * 0.36, 0.24) * tipTrans2 * farSssKeep + tipSheen2 * 0.85 * farSssKeep + 0.07 * smoothstep(0.0, 0.32, vFolH)) * uSssAmt * cSh * sunLitMask;
          float cbDot = clamp(dot(-fV, uSunDir), 0.0, 1.0);
          float coolBackSss = (cbDot * cbDot) * (0.26 + 0.38 * smoothstep(0.66, 0.98, vFolH)) * vFolH * farSssKeep;
          directDiff += vec3(0.76, 0.80, 0.36) * diffCol * coolBackSss * cSh * sunLitMask;
          float rootLightB = smoothstep(0.14, 0.42, vFolH);
          float upperArc = smoothstep(0.36, 0.92, vFolH);
          float upperTip70 = smoothstep(0.70, 0.99, vFolH);
          vec3 rootSunLift = vec3(0.95, 1.00, 0.86) * 0.14;
          vec3 bladeSunLift = vec3(0.95, 0.96, 0.90) * (0.12 + (upperArc * 0.20 + upperTip70 * 0.24) * farSpecKeep);
          directDiff += diffCol * mix(rootSunLift, bladeSunLift, rootLightB) * cSh * sunLitMask;
          directDiff += vec3(0.84, 0.90, 0.84) * specSheen2 * farSpecKeep * (0.95 + 0.40 * smoothstep(0.68, 0.98, vFolH)) * cSh * sunLitMask;
          directDiff += vec3(0.72, 0.84, 0.74) * grazing2 * tipTrans2 * farSpecKeep * 0.14 * uSssAmt * cSh * sunLitMask;

          float tipCalm = mix(1.0, 0.92, smoothstep(0.55, 1.0, vFolH) * inCastShadowF);
          float shadowFloorLiftF = mix(0.38, 0.0, sunLitMask);
          indirectDiff *= mix(vec3(1.0), vec3(0.94, 1.03, 1.12) * tipCalm, inCastShadowF);
          indirectDiff += (diffCol + vec3(0.010, 0.016, 0.012)) * (vec3(0.088, 0.138, 0.185) * 0.88 + vec3(0.045, 0.068, 0.026) * 0.50) * shadowFloorLiftF;
          directDiff *= mix(0.84, 1.0, vOakAO);
          indirectDiff *= mix(0.82, 1.0, vOakAO);

          vec3 linOut = directDiff + indirectDiff;
          float gDist = length(cameraPosition - vFolWorldPos);
          float expAerial = (1.0 - exp(-max(0.0, gDist - 50.0) * 0.0075)) * 0.22;
          float aerial = max(expAerial, smoothstep(uHazeParams.x, uHazeParams.y, gDist) * uHazeParams.z);
          linOut = mix(linOut, uHazeColor, aerial);
          float fogFac = smoothstep(92.0, 300.0, gDist);
          linOut = mix(linOut, vec3(0.48, 0.67, 0.72), fogFac);
          vGrassFinalCol = applyMeadowFilmicGrade(linOut);
        }` : ''}
      `);

    if (vertexLit3DGrass) {
      shader.fragmentShader = /* glsl */ `
        precision highp float;
        varying vec3 vGrassFinalCol;
        void main() {
          gl_FragColor = vec4(vGrassFinalCol, 1.0);
        }
      `;
    }
  };
}

function buildLongCurvy3DGrassGeo(opts = {}) {
  const {
    totalBlades = 11,
    widthMul = 1.0,
    spreadMin = 0.14,
    spreadMax = 0.22,
    seed = 19307,
    segs: segsOpt = undefined,
  } = opts;
  const positions = [], normals = [], uvs = [], colors = [], bladeSides = [], bladeAxes = [], indices = [];
  const rng = createRng(seed);

  const colRoot  = new THREE.Color('#284024');
  const colLower = new THREE.Color('#405e26');
  const colMid   = new THREE.Color('#5c7e32');
  const colTip   = new THREE.Color('#92ad4c');
  const colStrawRoot = new THREE.Color('#364920');
  const colStrawMid  = new THREE.Color('#728636');
  const colStrawTip  = new THREE.Color('#a6b450');
  const tmpC = new THREE.Color();

  const segs = segsOpt !== undefined ? segsOpt : 4;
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

    const tier = b / totalBlades;
    const len = tier < 0.22
      ? (0.44 + rng() * 0.14)
      : (tier < 0.66 ? (0.56 + rng() * 0.18) : (0.72 + rng() * 0.22));

    const w0 = (0.0098 + rng() * 0.0028) * widthMul;
    const baseLean  = segs === 1
      ? (isDroop ? (0.30 + rng() * 0.22) : (isOuter ? (0.22 + rng() * 0.20) : (0.14 + rng() * 0.16)))
      : (isDroop ? (0.14 + rng() * 0.08) : (isOuter ? (0.09 + rng() * 0.08) : (0.05 + rng() * 0.07)));
    const bendTotal = segs === 1
      ? 0.0
      : (segs === 2
        ? (isDroop ? (0.44 + rng() * 0.18) : (isOuter ? (0.32 + rng() * 0.15) : (0.22 + rng() * 0.12)))
        : (isDroop ? (0.62 + rng() * 0.24) : (isOuter ? (0.46 + rng() * 0.19) : (0.32 + rng() * 0.16))));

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

      const sideX = rx;
      const sideZ = rz;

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

function buildShoreCobbleGeo() {
  const raw = new THREE.IcosahedronGeometry(0.38, 2);
  const rawPos = raw.attributes.position;
  const vertMap = new Map();
  const positions = [];
  const uvs = [];
  const indices = [];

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

      let rad = 1.0;
      for (let p = 0; p < planes.length; p++) {
        const d = nx * planes[p][0] + ny * planes[p][1] + nz * planes[p][2];
        if (d > planes[p][3]) {
          rad = Math.min(rad, planes[p][3] / d + 0.18 * (d - planes[p][3]));
        }
      }

      const r1 = 1.0 - Math.abs(Math.sin(nx * 3.8 + ny * 2.9 - nz * 3.4));
      const r2 = 1.0 - Math.abs(Math.cos(nx * 7.1 - nz * 6.4 + ny * 4.2));
      const ledge = 0.82 + 0.22 * r1 + 0.10 * r2;
      const scaleR = rad * ledge;

      let px = vx * scaleR * 1.34;
      let py = vy * scaleR * (ny < 0 ? 0.50 : 0.78);
      let pz = vz * scaleR * 1.08;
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

export function createMeadowFoliage(sunDir, windUniforms) {
  const group = new THREE.Group();
  group.matrixAutoUpdate = false;
  group.updateMatrix();
  const rng = createRng(73109);
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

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

  const terrainDataTex = getTerrainDataTexture();
  const PATCH_SIZE_A = 11.8;
  const TARGET_RING_A = 1140;

  const colEmeraldHollow = new THREE.Color('#607c4e');
  const colMidSward = new THREE.Color('#98ae64');
  const colGoldenFescue = new THREE.Color('#c8ca6c');

  function make3DGrassMaterial(shaderOpts) {
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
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
    inst.receiveShadow = false;
    inst.renderOrder = 4;
    inst.frustumCulled = false;
    for (let i = 0; i < targetCount; i++) {
      const [gx, gy] = allCells[i];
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

  const grassGeoA = buildLongCurvy3DGrassGeo({
    segs: 7,
    totalBlades: 8,
    widthMul: 1.24,
    spreadMin: 0.14,
    spreadMax: 0.22,
    seed: 19307,
  });
  const grassMatA = make3DGrassMaterial({
    patchSize: PATCH_SIZE_A,
    fwdBiasMul: 0.38,
    lodFadeOut: [4.2, 6.2],
    lodOutJit: 1.60,
    ringAIn: null,
  });
  const grassInstA = populateClipmapRing(grassGeoA, grassMatA, PATCH_SIZE_A, TARGET_RING_A, [0.98, 0.32]);
  grassInstA.castShadow = false;

  const grassGeoB = buildLongCurvy3DGrassGeo({
    segs: 2,
    totalBlades: 6,
    widthMul: 1.49,
    spreadMin: 0.24,
    spreadMax: 0.42,
    seed: 27409,
  });
  const grassMatB = make3DGrassMaterial({
    cameraSmartLod3D: false,
    wallToWall3D: true,
    taperFarHill: true,
    bladeViewFatten: true,
    patchSize: PATCH_SIZE_A,
    fwdBiasMul: 0.38,
    lodFadeOut: null,
    ringAIn: [3.4, 5.6, PATCH_SIZE_A, 0.38],
    wallThinParams: [28.0, 56.0, 0.72],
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

  const TARGET_WALL_B = 4500;
  const wallGrassSpots = [];

  const skirtsPerTree = 9;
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
      const s = 1.12 * (0.92 + rng() * 0.30) * (0.70 + 0.30 * shoreTaper);
      wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.65 + 0.35 * shoreTaper });
    }
  }

  const R2_A1 = 0.7548776662466927;
  const R2_A2 = 0.5698402909980532;
  let r2Idx = 1;

  const targetShoreFringe = wallGrassSpots.length + 760;
  for (let tries = 0; tries < 10000 && wallGrassSpots.length < targetShoreFringe; tries++, r2Idx++) {
    const uSeq = (0.5 + r2Idx * R2_A1) % 1.0;
    const vSeq = (0.5 + r2Idx * R2_A2) % 1.0;
    const jAng1b = rng() * Math.PI * 2.0;
    const jRad1b = (0.15 + rng() * 0.65);
    const x = -14.5 + uSeq * 28.0 + Math.cos(jAng1b) * jRad1b;
    const z = -1.0 + vSeq * 16.5 + Math.sin(jAng1b) * jRad1b;
    const sd = getPondSignedDistance(x, z);
    const minFringeSd = (z < 0.0) ? 0.48 : 0.14;
    if (sd < minFringeSd || sd > 6.5) continue;
    const y = getTerrainHeight(x, z);
    if (y - WATER_LEVEL < 0.03 || y > 10.0) continue;
    const shoreTaper = smoothstep(minFringeSd, minFringeSd + 0.36, sd);
    const s = 1.14 * (0.92 + rng() * 0.28) * (0.78 + 0.22 * shoreTaper);
    wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.74 + 0.26 * shoreTaper });
  }

  const targetPass2 = Math.floor(TARGET_WALL_B * 0.30);
  for (let tries = 0; tries < targetPass2 * 3 && wallGrassSpots.length < targetPass2; tries++, r2Idx++) {
    const uSeq = (0.5 + r2Idx * R2_A1) % 1.0;
    const vSeq = (0.5 + r2Idx * R2_A2) % 1.0;
    const jitAng = rng() * Math.PI * 2.0;
    const jitRad = (0.28 + rng() * 1.15);
    const sx = uSeq * 2.0 - 1.0;
    const wx = 0.84 * sx + 0.16 * sx * sx * sx;
    const x = wx * 28.0 + Math.cos(jitAng) * jitRad;
    const z = 16.0 - vSeq * 36.0 + Math.sin(jitAng) * jitRad;
    const sd = getPondSignedDistance(x, z);
    const minSdP2 = (z < -1.0) ? 0.48 : 0.16;
    if (sd < minSdP2) continue;
    const y = getTerrainHeight(x, z);
    if (!isGreenMeadowSpot(x, z, y)) continue;
    const shoreTaper = smoothstep(minSdP2, minSdP2 + 0.36, sd);
    const s = 1.10 * (0.92 + rng() * 0.30) * (0.72 + 0.28 * shoreTaper);
    wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.68 + 0.32 * shoreTaper });
  }

  const targetPass3 = Math.floor(TARGET_WALL_B * 0.90);
  const domXSpan = 46.0;
  for (let tries = 0; tries < TARGET_WALL_B * 4 && wallGrassSpots.length < targetPass3; tries++, r2Idx++) {
    const uSeq = (0.5 + r2Idx * R2_A1) % 1.0;
    const vSeq = (0.5 + r2Idx * R2_A2) % 1.0;
    const jitAng = rng() * Math.PI * 2.0;
    const jitRad = (0.45 + rng() * 1.55);
    const sx = uSeq * 2.0 - 1.0;
    const wx = 0.76 * sx + 0.24 * sx * sx * sx;
    const x = wx * domXSpan + Math.cos(jitAng) * jitRad;
    const vz = Math.pow(vSeq, 0.88);
    const z = -5.0 - vz * 40.0 + Math.sin(jitAng) * jitRad;
    const sd = getPondSignedDistance(x, z);
    if (sd < 0.48) continue;
    const y = getTerrainHeight(x, z);
    if (!isGreenMeadowSpot(x, z, y)) continue;
    const shoreTaper = smoothstep(0.48, 0.94, sd);
    const distScale = 1.0 + smoothstep(10.0, 44.0, Math.max(0.0, -z + 2.0)) * 0.24;
    const s = 1.18 * (0.92 + rng() * 0.30) * distScale * (0.68 + 0.32 * shoreTaper);
    wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.64 + 0.36 * shoreTaper });
  }

  for (let tries = 0; tries < TARGET_WALL_B * 3 && wallGrassSpots.length < TARGET_WALL_B; tries++, r2Idx++) {
    const uSeq = (0.5 + r2Idx * R2_A1) % 1.0;
    const vSeq = (0.5 + r2Idx * R2_A2) % 1.0;
    const jitAng4 = rng() * Math.PI * 2.0;
    const jitRad4 = 0.55 + rng() * 1.85;
    const x = (uSeq * 2.0 - 1.0) * 46.0 + Math.cos(jitAng4) * jitRad4;
    const z = 16.0 - vSeq * 68.0 + Math.sin(jitAng4) * jitRad4;
    const sd = getPondSignedDistance(x, z);
    const minSdP4 = (z < -1.0) ? 0.48 : 0.16;
    if (sd < minSdP4) continue;
    const y = getTerrainHeight(x, z);
    if (!isGreenMeadowSpot(x, z, y)) continue;
    const shoreTaper = smoothstep(minSdP4, minSdP4 + 0.36, sd);
    const distScale = 1.0 + smoothstep(14.0, 50.0, Math.max(0.0, -z)) * 0.24;
    const s = 1.16 * (0.92 + rng() * 0.30) * distScale * (0.68 + 0.32 * shoreTaper);
    wallGrassSpots.push({ x, y: y - 0.02, z, s, shY: 0.62 + 0.38 * shoreTaper });
  }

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
    chunkInst.renderOrder = 5;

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

  const rockGeo = buildShoreCobbleGeo();
  const rockMat = new THREE.MeshLambertMaterial({
    map: REAL_SCANS.pondBedDiff,
    normalMap: REAL_SCANS.pondBedNor,
    normalScale: new THREE.Vector2(1.45, 1.45),
  });
  rockMat.customProgramCacheKey = () => 'meadow-shore-granite-v12-p13';
  rockMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCloudTime = CLOUD_SHADOW_UNIFORMS.uTime;
    shader.uniforms.uCloudSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudCover = CLOUD_SHADOW_UNIFORMS.uCloudCover;
    shader.uniforms.uWaterY = { value: WATER_LEVEL };
    shader.uniforms.uGradeExposure = POST_GRADE_UNIFORMS.uExposure;
    shader.uniforms.uDirectOutput = POST_GRADE_UNIFORMS.uDirectOutput;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockWorldPos;\nvarying vec3 vRockWorldNorm;\nvarying float vRockLocalY;')
      .replace('#include <worldpos_vertex>', /* glsl */ `
        #include <worldpos_vertex>
        vRockWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vRockWorldNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vRockLocalY = transformed.y;
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform float uWaterY;
        varying vec3 vRockWorldPos;
        varying vec3 vRockWorldNorm;
        varying float vRockLocalY;
        ${CLOUD_SHADOW_GLSL}
        ${MEADOW_FILMIC_GRADE_GLSL}
        float slateFracture2D(vec2 p) {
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
        }
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        {
          vec3 rN = normalize(vRockWorldNorm);
          float slateH = triplanarSlateHeight(vRockWorldPos, rN);
          float microH = csNoise(vRockWorldPos.xz * 19.0 + vec2(vRockWorldPos.y * 9.5, -2.4));
          float creviceMask = smoothstep(0.50, 0.16, slateH);
          float ridgeMask   = smoothstep(0.68, 0.94, slateH);

          float rockLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          vec3 graniteCrevice = vec3(0.026, 0.029, 0.033);
          vec3 graniteDark    = vec3(0.078, 0.082, 0.086);
          vec3 graniteLight   = vec3(0.198, 0.190, 0.174);
          float grain = clamp(rockLuma * 1.35 + slateH * 0.50 + (microH - 0.5) * 0.34, 0.0, 1.0);
          vec3 slateCol = mix(graniteDark, graniteLight, smoothstep(0.14, 0.86, grain));
          slateCol = mix(slateCol, graniteCrevice, creviceMask * 0.72);
          slateCol += vec3(0.024, 0.022, 0.019) * ridgeMask;

          float bankContactAO = smoothstep(-0.20, 0.14, vRockLocalY);
          slateCol *= mix(0.54, 1.0, bankContactAO);

          float wetBand = 1.0 - smoothstep(uWaterY - 0.04, uWaterY + 0.14, vRockWorldPos.y);
          slateCol *= mix(1.0, 0.42, wetBand);

          float mossPatch = smoothstep(0.32, 0.72, csNoise(vRockWorldPos.xz * 3.1 + vec2(1.7, -2.3)) * 0.68 + microH * 0.32);
          float upMoss = smoothstep(0.55, 0.82, rN.y) * smoothstep(uWaterY + 0.03, uWaterY + 0.16, vRockWorldPos.y) * mossPatch;
          vec3 mossDark = vec3(0.032, 0.056, 0.018);
          vec3 mossSun  = vec3(0.098, 0.132, 0.034);
          vec3 mossCol  = mix(mossDark, mossSun, microH);
          slateCol = mix(slateCol, mossCol, upMoss * 0.68);

          float cSh = getVolumetricCloudShadow(vRockWorldPos);
          diffuseColor.rgb = slateCol * mix(vec3(0.84, 0.88, 0.94), vec3(1.0), cSh);
        }
      `)
      .replace('#include <lights_fragment_end>', /* glsl */ `
        #include <lights_fragment_end>
        reflectedLight.directDiffuse *= 1.08;
        reflectedLight.indirectDiffuse *= 1.06;
        vec3 rockNEnd = normalize(vRockWorldNorm);
        float coolUnder = smoothstep(0.25, -0.55, rockNEnd.y);
        reflectedLight.indirectDiffuse *= mix(vec3(0.96, 0.96, 0.94), vec3(0.84, 0.94, 1.08), coolUnder);
        float wetBandR = 1.0 - smoothstep(uWaterY - 0.04, uWaterY + 0.16, vRockWorldPos.y);
        if (wetBandR > 0.01) {
          vec3 rV = normalize(cameraPosition - vRockWorldPos);
          vec3 rH = normalize(normalize(uCloudSunDir) + rV);
          float wetSpec = pow(max(dot(rockNEnd, rH), 0.0), 28.0) * wetBandR * 0.22;
          reflectedLight.directDiffuse += vec3(0.95, 0.96, 0.94) * wetSpec;
        }
      `)
      .replace('#include <colorspace_fragment>', 'gl_FragColor.rgb = applyMeadowFilmicGrade(gl_FragColor.rgb);');
  };
  const rockSpots = [];
  const boulderClusters = [
    { baseAng: 3.88, count: 11, spread: 0.22 },
    { baseAng: 4.94, count: 12, spread: 0.24 },
    { baseAng: 0.10, count: 11, spread: 0.25 },
    { baseAng: 2.68, count:  9, spread: 0.20 },
  ];
  for (let c = 0; c < boulderClusters.length; c++) {
    const { baseAng, count: rocksInCluster, spread: angSpread } = boulderClusters[c];
    for (let k = 0; k < rocksInCluster; k++) {
      const ang = baseAng + (rng() - 0.5) * angSpread * (k < 3 ? 0.55 : 1.0);
      let rEst = 10.5;
      for (let it = 0; it < 8; it++) {
        const tx = Math.cos(ang) * rEst;
        const tz = -3.0 + Math.sin(ang) * rEst * 0.65;
        rEst -= getPondSignedDistance(tx, tz) * 0.55;
      }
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
      const buryDepth = isHeroRock ? (0.14 + rng() * 0.06) : (0.16 + rng() * 0.12);
      rockSpots.push({ x, y: y - buryDepth, z, s: sizeScale });
    }
  }
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockSpots.length);
  rockInst.castShadow = false;
  rockInst.receiveShadow = true;
  rockInst.renderOrder = 2;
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

  group.castShadow = false;
  group.traverse((obj) => {
    if (obj.isMesh) obj.castShadow = false;
  });

  return { group };
}
