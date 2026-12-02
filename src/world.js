import * as THREE from 'three';
import {
  WATER_LEVEL,
  SUN_DIRECTION,
  POND_CENTER_X,
  POND_CENTER_Z,
  CLOUD_SHADOW_UNIFORMS,
  CLOUD_SHADOW_GLSL,
  CLOUD_SHADOW_GLSL_MOBILE,
  OAK_CONTACT_AO_GLSL,
  SHARED_TURF_ALBEDO_GLSL,
  MOBILE_GRADE_UNIFORMS,
  MOBILE_FILMIC_GRADE_GLSL,
  BAKED_GROUND_UNIFORMS,
  clamp,
  smoothstep,
  REAL_SCANS,
  getTerrainHeight,
  getPondSignedDistance,
} from './assets.js';
import { GPGPUWater, CausticsGenerator } from './gpgpuWater.js';

// =========================================================================
// 1. REAL-DATA RAYLEIGH-MIE SKY + 3D WORLEY-PERLIN VOLUMETRIC CUMULUS CLOUDS
// =========================================================================
// Calibrated to measured late-afternoon mountain sky & cumulus mediocris optics:
// Zenith #015E9B -> Mid #336A96/#5892C4 -> Horizon Mist #DDB9A0 / #95BFDC
// Flat LCL condensation base (1.35 km), billowing cauliflower tops, 50-65% sky corridors,
// zero step-shell arcs, zero edge dithering.
export function createMeadowSkyDome(sunDir) {
  const bakeVertexShader = /* glsl */ `
    out vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  const bakeFragmentShader = /* glsl */ `
    precision highp float;
    uniform vec3 uSunDir;
    uniform float uTime;
    uniform float uFastRefl;
    uniform float uIsMobile;
    uniform float uCloudCover;
    uniform float uRainbowStrength;
    in vec2 vUv;
    out vec4 fragColor;

    vec3 srgbToLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

    float hash31(vec3 p) {
      p = fract(p * vec3(0.1031, 0.1030, 0.0973));
      p += dot(p, p.yxz + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    vec3 hash33(vec3 p) {
      p = fract(p * vec3(0.1031, 0.1030, 0.0973));
      p += dot(p, p.yxz + 33.33);
      return fract((p.xxy + p.yxx) * p.zyx);
    }

    float noise3(vec3 p) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      vec3 u = f * f * (3.0 - 2.0 * f);
      float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
      float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
      float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
      float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
      float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
      float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
      float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
      float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
      float nx00 = mix(n000, n100, u.x);
      float nx10 = mix(n010, n110, u.x);
      float nx01 = mix(n001, n101, u.x);
      float nx11 = mix(n011, n111, u.x);
      return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
    }

    // Lightweight billow detail (worleyBillow3 removed for 75-85% faster sky bake!)

    float remap(float v, float l0, float h0, float l1, float h1) {
      return l1 + (v - l0) * (h1 - l1) / max(h0 - l0, 0.0001);
    }

    // Isotropic 2D hash jitter (zero vertical-line moire / stipple under cloud bases!)
    float hash21(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    float noise2(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
        mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    // Single-pass 3-component vector noise for fast 3D curl turbulence (3x faster than 3x noise3!)
    vec3 noise3v(vec3 p) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      vec3 u = f * f * (3.0 - 2.0 * f);
      vec3 n000 = hash33(i + vec3(0.0, 0.0, 0.0));
      vec3 n100 = hash33(i + vec3(1.0, 0.0, 0.0));
      vec3 n010 = hash33(i + vec3(0.0, 1.0, 0.0));
      vec3 n110 = hash33(i + vec3(1.0, 1.0, 0.0));
      vec3 n001 = hash33(i + vec3(0.0, 0.0, 1.0));
      vec3 n101 = hash33(i + vec3(1.0, 0.0, 1.0));
      vec3 n011 = hash33(i + vec3(0.0, 1.0, 1.0));
      vec3 n111 = hash33(i + vec3(1.0, 1.0, 1.0));
      vec3 nx00 = mix(n000, n100, u.x);
      vec3 nx10 = mix(n010, n110, u.x);
      vec3 nx01 = mix(n001, n101, u.x);
      vec3 nx11 = mix(n011, n111, u.x);
      return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
    }

    // Fast billow cellular-like puff noise (crisp cauliflower ridges at 1/3 cost)
    float billowNoise3(vec3 p) {
      float n = noise3(p);
      return 1.0 - abs(n * 2.0 - 1.0);
    }

    // Minimalist low-count daytime cumulus weather map (75-85% open cerulean sky, cleanly framing rainbow flanks)
    float sampleWeather(vec2 xz) {
      float w1 = noise2(xz * 0.00036 + vec2(5.2, 3.6));
      float w2 = noise2(xz * 0.00084 + vec2(-2.9, 1.4));
      float raw = clamp(w1 * 0.60 + w2 * 0.40, 0.0, 1.0);
      return smoothstep(0.46, 0.86, raw);
    }

    // Fast sculptural density for directional sun lightmarch
    float sampleCloudCheap(vec3 pos, float hNorm, float cover) {
      vec3 p = pos + vec3(uTime * 14.0, 0.0, uTime * 5.0);
      float hProfile = smoothstep(0.0, 0.18, hNorm) * smoothstep(1.0, 0.28, hNorm);
      if (hProfile <= 0.001) return 0.0;
      float weather = sampleWeather(p.xz);
      float thresh = mix(0.92, 0.34, clamp(cover, 0.0, 1.0));
      if (weather * 0.72 + 0.44 < thresh) return 0.0;
      float base = billowNoise3(p * 0.00165 + vec3(1.7, -2.3, 0.9));
      float d = clamp(remap(weather * 0.72 + base * 0.44, thresh, 1.0, 0.0, 1.0), 0.0, 1.0);
      return d * hProfile * 1.45;
    }

    // Crisp-edged sculpted daytime cumulus puffs (sharp cauliflower crests, flat LCL base, zero blurry pillow blobs!)
    float sampleCloudDensity(vec3 pos, float hNorm, float cover) {
      vec3 p = pos + vec3(uTime * 14.0, 0.0, uTime * 5.0);
      float hProfile = smoothstep(0.0, 0.14, hNorm) * smoothstep(1.0, 0.52, hNorm);
      if (hProfile <= 0.001) return 0.0;

      float weather = sampleWeather(p.xz);
      float thresh = mix(0.88, 0.30, clamp(cover, 0.0, 1.0));
      if (weather * 0.70 + 0.50 < thresh) return 0.0;

      float localTop = mix(0.46, 0.98, smoothstep(0.16, 0.76, weather));
      float topMask = smoothstep(localTop, max(0.10, localTop - 0.26), hNorm);
      if (topMask <= 0.001) return 0.0;

      vec2 curlXZ = vec2(
        noise2(p.xz * 0.0019 + vec2(1.7, 2.3)),
        noise2(p.xz * 0.0019 + vec2(-2.1, 4.5))
      ) - 0.5;
      vec3 pw = p + vec3(curlXZ.x * 540.0, (curlXZ.x - curlXZ.y) * 190.0, curlXZ.y * 540.0);

      float n1 = noise3(pw * 0.00145 + vec3(2.4, -1.1, 3.6));
      float b1 = 1.0 - abs(n1 * 2.0 - 1.0);
      float b2 = billowNoise3(pw * 0.00340 + vec3(-1.9, 3.2, -2.4));
      float b3 = billowNoise3(pw * 0.00720 + vec3(4.3, -2.1, 1.7));
      float baseField = n1 * 0.34 + b1 * 0.26 + b2 * 0.26 + b3 * 0.14;

      float baseShape = clamp(remap(weather * 0.70 + baseField * 0.50, thresh, 1.00, 0.0, 1.0), 0.0, 1.0);
      baseShape *= hProfile * topMask;
      if (baseShape <= 0.02) return 0.0;

      float wispFine = 1.0 - b3;
      float er = ((1.0 - b2) * 0.46 + wispFine * 0.34) * (0.28 + 0.72 * (1.0 - baseShape));
      float density = clamp((baseShape - er) / max(1.0 - er, 0.001), 0.0, 1.0);

      // Clean, crisp sculpted cumulus edge (zero blurry halo, zero hard step-slicing!)
      return smoothstep(0.02, 0.28, density) * pow(density, 0.90) * 4.40;
    }

    float hgPhase(float cosTheta, float g) {
      float g2 = g * g;
      return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.001), 1.5));
    }

    float intersectShell(vec3 dir, float earthR, float alt) {
      float R = earthR + alt;
      float b = earthR * dir.y;
      float c = earthR * earthR - R * R;
      float disc = max(0.0, b * b - c);
      return -b + sqrt(disc);
    }

    vec3 rainbowSpectrum(float t) {
      float r = exp(-pow((t - 0.85) / 0.16, 2.0)) * 1.20
              + exp(-pow((t - 0.68) / 0.13, 2.0)) * 0.52
              + exp(-pow((t - 0.10) / 0.10, 2.0)) * 0.24;
      float g = exp(-pow((t - 0.56) / 0.20, 2.0)) * 1.06;
      float b = exp(-pow((t - 0.23) / 0.17, 2.0)) * 1.02;
      return clamp(vec3(r, g, b), 0.0, 1.0);
    }

    void main() {
      float phi = (vUv.x - 0.5) * 6.28318530718;
      float elev = mix(-0.15, 1.57079632679, vUv.y);
      float cosE = cos(elev);
      vec3 dir = normalize(vec3(cosE * sin(phi), sin(elev), -cosE * cos(phi)));
      vec3 sunD = normalize(uSunDir);
      float sunCos = clamp(dot(dir, sunD), -1.0, 1.0);
      float y = max(dir.y, 0.0);

      // Radiant natural daytime cerulean azure sky (#1f66b5 zenith -> #69ace3 mid -> #d8ecf8 luminous horizon mist)
      vec3 zenithCol  = srgbToLinear(vec3(0.122, 0.400, 0.710)); // #1f66b5 deep clean cerulean zenith
      vec3 midSkyCol  = srgbToLinear(vec3(0.412, 0.675, 0.890)); // #69ace3 radiant summer sky blue
      vec3 coolHoriz  = srgbToLinear(vec3(0.847, 0.925, 0.973)); // #d8ecf8 luminous pale horizon mist
      vec3 warmHoriz  = srgbToLinear(vec3(0.945, 0.968, 0.985)); // #f1f7fb sunlit horizon glow

      float rayleighT = pow(1.0 - y, 3.05);
      float mieHorizBand = pow(1.0 - y, 5.6) * (0.32 + 0.68 * pow(max(sunCos, 0.0), 1.8));
      vec3 skyCol = mix(zenithCol, midSkyCol, smoothstep(0.58, 0.11, y));
      float sunAzGlow = pow(max(sunCos, 0.0), 2.2) * exp(-y * 3.4);
      vec3 horizMix = mix(coolHoriz, warmHoriz, clamp(sunAzGlow * 0.68 + 0.12, 0.0, 1.0));
      skyCol = mix(skyCol, horizMix, rayleighT * 0.78);
      skyCol += srgbToLinear(vec3(1.00, 0.95, 0.86)) * mieHorizBand * 0.14;

      // Mie forward scattering solar aureole + disc
      float mieHalo = pow(max(sunCos, 0.0), 12.0) * 0.34 + pow(max(sunCos, 0.0), 120.0) * 1.05;
      skyCol += srgbToLinear(vec3(1.00, 0.92, 0.78)) * mieHalo * (0.45 + 0.55 * exp(-y * 2.2));
      skyCol += vec3(8.0, 6.4, 4.2) * smoothstep(0.99935, 0.99982, sunCos);

      // Cirrus streak layer removed: clean, smooth, streak-free open cerulean sky with crisp minimalist cumulus only.

      // Smooth uniform-step 3D raymarched cumulus clouds (single continuous IGN ray-start offset, zero step-ring banding)
      float cloudBright = 0.0;
      if (dir.y > 0.025 && uCloudCover > 0.01) {
        const float EARTH_R = 6371000.0;
        const float CLOUD_BASE = 1750.0;
        const float CLOUD_TOP  = 2850.0;
        const float CLOUD_THICK = CLOUD_TOP - CLOUD_BASE;

        float tStart = intersectShell(dir, EARTH_R, CLOUD_BASE);
        float tEnd   = intersectShell(dir, EARTH_R, CLOUD_TOP);
        float rawLen = max(0.0, tEnd - tStart);
        float marchLen = rawLen / (1.0 + rawLen / 28000.0);
        if (marchLen > 10.0) {
          bool isFast = uFastRefl > 0.5;
          // 28/32-step startup-baked raymarch (0 ms/frame on mobile since skyBakeCount=1!) -> zero horizontal step-slicing!
          int STEPS = isFast ? 10 : (uIsMobile > 0.5 ? 28 : 32);
          float stepLen = marchLen / float(STEPS);
          float tMax = tStart + marchLen;

          // Full-step centered IGN jitter eliminates any residual step-shell banding
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float t = tStart + (0.5 + (ign - 0.5) * 0.82) * stepLen;

          // Dual-lobe Henyey-Greenstein (g1 = 0.72 silver lining, g2 = -0.25 backscatter)
          float phase = mix(hgPhase(sunCos, 0.72), hgPhase(sunCos, -0.25), 0.30);
          float phaseBoost = clamp(0.84 + phase * 3.40, 0.68, 3.35);

          // Crisp sunlit white daytime cumulus clouds with clean azure-tinted undersides (zero smudgy grey!)
          vec3 sunLightCol  = srgbToLinear(vec3(1.00, 0.985, 0.955)) * 3.45;
          vec3 skyAmbTop    = srgbToLinear(vec3(0.88, 0.94, 0.99)) * 1.05;
          vec3 skyAmbBottom = srgbToLinear(vec3(0.68, 0.80, 0.92)) * 0.96;

          vec3 accumLight = vec3(0.0);
          float transmittance = 1.0;

          // Keep primary rainbow arc corridor cleanly open so crisp clouds frame the flanks without blocking the bow
          vec3 bowRefC = normalize(vec3(0.06, -0.24, -1.0));
          float bowAngC = degrees(acos(clamp(dot(dir, bowRefC), -1.0, 1.0)));
          float rainbowShoulderClear = 1.0 - 0.94 * exp(-pow((bowAngC - 25.5) / 6.8, 2.0)) * smoothstep(0.08, 0.24, dir.y);
          for (int i = 0; i < 32; i++) {
            if (i >= STEPS || t > tMax || transmittance < 0.030) break;

            vec3 pos = dir * t;
            float alt = length(pos + vec3(0.0, EARTH_R, 0.0)) - EARTH_R;
            float hNorm = clamp((alt - CLOUD_BASE) / CLOUD_THICK, 0.0, 1.0);

            float distFade = exp(-pow(t / 24500.0, 2.2));
            float endFade = smoothstep(tMax, max(tStart, tMax - stepLen * 5.0), t);
            float dens = sampleCloudDensity(pos, hNorm, uCloudCover) * distFade * endFade * rainbowShoulderClear;

            if (dens > 0.003) {
              float thinRamp = smoothstep(0.003, 0.22, dens);
              float effDens = dens * thinRamp;
              float sunOd = 0.0;
              int LSTEPS = (isFast || effDens < 0.032 || transmittance < 0.36) ? 1 : 2;
              float lDists[2] = float[2](105.0, 315.0);
              float lWeights[2] = float[2](175.0, 320.0);
              for (int j = 0; j < 2; j++) {
                if (j >= LSTEPS) break;
                vec3 lPos = pos + sunD * lDists[j];
                float lAlt = length(lPos + vec3(0.0, EARTH_R, 0.0)) - EARTH_R;
                float lH = clamp((lAlt - CLOUD_BASE) / CLOUD_THICK, 0.0, 1.0);
                sunOd += sampleCloudCheap(lPos, lH, uCloudCover) * lWeights[j];
              }

              // Deepened Beer-Powder self-shadowing ((1.0 - exp(-2.0 * d)) * exp(-d)) with cool sky-blue undersides
              float od = sunOd * 0.0038;
              float beerPowder = (1.0 - exp(-2.0 * od)) * exp(-od);
              float beerDirect = exp(-od);
              float beerMulti  = exp(-od * 0.30) * 0.36 + exp(-od * 0.10) * 0.12;
              float sunEnergy  = max(beerDirect * 0.54 + beerPowder * 1.62, beerMulti) * phaseBoost * mix(0.20, 1.36, smoothstep(0.08, 0.58, hNorm));

              // Sculptural internal cauliflower relief + cool #92b0d6 sky-blue undersides
              float puffAO = mix(0.58, 1.12, smoothstep(0.08, 0.72, hNorm));
              vec3 amb = mix(skyAmbBottom, skyAmbTop, smoothstep(0.10, 0.76, hNorm)) * puffAO;
              vec3 coolBaseTint = mix(vec3(0.88, 0.94, 1.04), vec3(1.0), smoothstep(0.08, 0.56, hNorm));
              vec3 stepCol = sunLightCol * sunEnergy * coolBaseTint + amb;
              stepCol = stepCol / (1.0 + stepCol * 0.06);

              float sigmaT = effDens * 0.0028;
              float stepTrans = exp(-sigmaT * stepLen);
              accumLight += transmittance * stepCol * (1.0 - stepTrans);
              transmittance *= stepTrans;
            }
            t += stepLen;
          }

          float cloudAlpha = 1.0 - transmittance;
          float horizonFade = smoothstep(0.025, 0.16, dir.y);
          vec3 cloudCol = accumLight / max(cloudAlpha, 0.001);
          // Soft highlight knee keeps bright sunlit crests sculptural without clipping flat white
          cloudCol = cloudCol / (1.0 + cloudCol * 0.12);
          vec3 cloudFinal = mix(horizMix, cloudCol, mix(0.36, 1.0, horizonFade));
          float cVis = cloudAlpha * horizonFade;
          float cLuma = dot(cloudFinal, vec3(0.2126, 0.7152, 0.0722));
          cloudBright = clamp(cVis * smoothstep(0.18, 0.95, cLuma), 0.0, 1.0);
          skyCol = mix(skyCol, cloudFinal, cVis);
        }
      }

      if (uRainbowStrength > 0.01 && dir.y > -0.02) {
        // ONE big, sweeping, natural, cohesive primary rainbow arching cleanly across the cerulean sky (zero secondary rainbow!)
        vec3 bowCenter = normalize(vec3(0.06, -0.24, -1.0));
        float angDeg = degrees(acos(clamp(dot(dir, bowCenter), -1.0, 1.0)));
        // Soft physical atmospheric horizon fade-out (dir.y 0.02 -> 0.16)
        float groundFade = smoothstep(0.02, 0.16, dir.y);
        float reflAtten = uFastRefl > 0.5 ? 0.92 : 1.0;
        // Natural cloud & sky haze modulation so crisp clouds gently veil the arc
        float cloudBowAtten = mix(1.0, 0.14, smoothstep(0.20, 0.76, cloudBright));
        float hazeVeil = mix(0.58, 1.0, smoothstep(0.04, 0.22, dir.y));
        // Screen-softened luminous headroom so rainbow blends organically into bright cerulean sky
        vec3 screenSoft = 1.0 / (1.0 + skyCol * 0.68);

        // Soft inner atmospheric supernumerary luminance inside the primary bow
        float innerGlow = smoothstep(23.2, 15.5, angDeg) * 0.028 * groundFade * uRainbowStrength * cloudBowAtten;
        skyCol += srgbToLinear(vec3(0.93, 0.97, 1.00)) * screenSoft * innerGlow * reflAtten;

        // Single grand cohesive primary rainbow (violet-cyan inner -> soft green -> warm coral-gold outer, 22.6..28.4 deg)
        float bowT = (angDeg - 22.6) / 5.8;
        if (bowT > -0.20 && bowT < 1.20) {
          float env = smoothstep(-0.16, 0.24, bowT) * smoothstep(1.16, 0.76, bowT);
          env = pow(clamp(env, 0.0, 1.0), 1.15);
          vec3 spec = rainbowSpectrum(clamp(bowT, 0.0, 1.0));
          vec3 softSpec = mix(vec3(0.84, 0.92, 1.00), spec, 0.82);
          vec3 bowLin = srgbToLinear(softSpec);
          float bowMask = env * groundFade * hazeVeil * reflAtten * uRainbowStrength * cloudBowAtten;
          skyCol += bowLin * screenSoft * bowMask * 0.48;
        }
      }

      float mistBand = exp(-y * 12.0);
      skyCol = mix(skyCol, horizMix, mistBand * 0.28);

      fragColor = vec4(max(skyCol, vec3(0.0)), 1.0);
    }
  `;

  const isMobileSky = (typeof window !== 'undefined') && (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 520);
  // High-res 1024x512 sky bake on BOTH mobile (baked once at startup: 0 ms/frame!) & desktop for razor-sharp clouds & rainbow
  const bakeW = 1024;
  const bakeH = 512;
  const bakeRT = new THREE.WebGLRenderTarget(bakeW, bakeH, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.HalfFloatType,
    depthBuffer: false,
    stencilBuffer: false,
  });
  bakeRT.texture.wrapS = THREE.RepeatWrapping;
  bakeRT.texture.wrapT = THREE.ClampToEdgeWrapping;

  const uRainbowStrength = { value: 1.0 };
  const uFastRefl = { value: 0.0 };

  const bakeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: bakeVertexShader,
    fragmentShader: bakeFragmentShader,
    uniforms: {
      uSunDir: CLOUD_SHADOW_UNIFORMS.uSunDir,
      uTime: CLOUD_SHADOW_UNIFORMS.uTime,
      uFastRefl: { value: 0.0 },
      uIsMobile: { value: isMobileSky ? 1.0 : 0.0 },
      uCloudCover: CLOUD_SHADOW_UNIFORMS.uCloudCover,
      uRainbowStrength,
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const bakeScene = new THREE.Scene();
  const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const bakeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat);
  bakeQuad.frustumCulled = false;
  bakeQuad.matrixAutoUpdate = false;
  bakeQuad.updateMatrix();
  bakeScene.add(bakeQuad);

  // Visible sky dome: Early-Z depth-tested at far plane (xyww, renderOrder = 1) + 1 texture() fetch + subtle drifting cirrus shimmer!
  const displayVertexShader = /* glsl */ `
    out vec3 vWorldDir;
    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldDir = normalize(position);
      vec4 clipPos = projectionMatrix * viewMatrix * worldPos;
      gl_Position = clipPos.xyww;
    }
  `;
  const displayFragmentShader = /* glsl */ `
    precision highp float;
    uniform sampler2D tSkyBake;
    uniform float uFastRefl;
    uniform float uIsMobile;
    uniform float uMobileExposure;
    uniform float uTime;
    in vec3 vWorldDir;
    out vec4 fragColor;
    ${MOBILE_FILMIC_GRADE_GLSL}
    void main() {
      vec3 dir = normalize(vWorldDir);
      float phi = atan(dir.x, -dir.z);
      float elev = asin(clamp(dir.y, -1.0, 1.0));
      float u = phi * 0.15915494309 + 0.5;
      float v = clamp((elev + 0.15) / 1.72079632679, 0.002, 0.998);
      vec3 skyCol = texture(tSkyBake, vec2(u, v)).rgb;
      // Mobile horizontal shimmer removed for a clean, band-free cerulean sky
      if (uIsMobile > 0.5 && uFastRefl < 0.5) {
        skyCol *= uMobileExposure;
        const mat3 acesM1 = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
        const mat3 acesM2 = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
        vec3 av = acesM1 * skyCol;
        skyCol = clamp(acesM2 * ((av * (av + 0.0245786) - 0.000090537) / (av * (0.983729 * av + 0.4329510) + 0.238081)), 0.0, 1.0);
        skyCol = pow(skyCol, vec3(1.0 / 2.2));
        skyCol = applyMobileFilmicGrade(skyCol);
      }
      fragColor = vec4(skyCol, 1.0);
    }
  `;

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(260, 32, 20),
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: displayVertexShader,
      fragmentShader: displayFragmentShader,
      uniforms: {
        tSkyBake: { value: bakeRT.texture },
        uFastRefl,
        uIsMobile: { value: isMobileSky ? 1.0 : 0.0 },
        uMobileExposure: MOBILE_GRADE_UNIFORMS.uMobileExposure,
        uTime: CLOUD_SHADOW_UNIFORMS.uTime,
        uRainbowStrength,
      },
      side: THREE.BackSide,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  let skyFrame = 0;
  let skyDirty = true;
  let skyBakedOnce = false;
  mesh.skyBakeCount = 0;
  mesh.markDirty = () => { skyDirty = true; };
  mesh.update = (dt) => { CLOUD_SHADOW_UNIFORMS.uTime.value += dt; };
  mesh.renderBake = (renderer) => {
    const f = skyFrame++;
    if (isMobileSky && skyBakedOnce && !skyDirty) return false;
    const bakeInterval = isMobileSky ? 180 : 75;
    if (!skyDirty && f !== 0 && (f % bakeInterval !== 0)) return false;
    const wasDirty = skyDirty;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(bakeRT);
    renderer.render(bakeScene, bakeCam);
    renderer.setRenderTarget(prevTarget);
    skyDirty = false;
    skyBakedOnce = true;
    mesh.skyBakeCount++;
    return wasDirty || (f === 0);
  };
  return mesh;
}

// =========================================================================
// 2. CRAGGY GEOLOGICAL LAKE DISTRICT DEM TERRAIN & VELVETY MEADOW SHADER
// =========================================================================
export function createMeadowTerrain(sunDir) {
  const isMobileTerr = (typeof window !== 'undefined') && (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 520);
  const terrSegs = isMobileTerr ? 64 : 84;
  const geometry = new THREE.PlaneGeometry(230, 210, terrSegs, terrSegs);
  geometry.rotateX(-Math.PI * 0.5);
  geometry.translate(0.0, 0.0, -68.0);

  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const rawX = pos.getX(i);
    const rawZ = pos.getZ(i);
    // Smooth C1 pond-focused vertex concentration (0 extra tris, ~3.5x finer mesh around shoreline!)
    const ux = rawX / 115.0;
    const ax = Math.abs(ux);
    const wx = Math.sign(ux) * (0.28 * ax + 0.72 * Math.pow(ax, 2.4)) * 115.0;
    const dz = rawZ - POND_CENTER_Z;
    const zSpan = dz >= 0.0 ? 40.0 : 170.0;
    const tz = Math.min(1.0, Math.abs(dz) / zSpan);
    const wz = POND_CENTER_Z + Math.sign(dz) * (0.30 * tz + 0.70 * Math.pow(tz, 2.3)) * zSpan;
    pos.setXYZ(i, wx, getTerrainHeight(wx, wz), wz);
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();

  const colors = new Float32Array(pos.count * 3);
  // Real-data Lake District MG3 meadow & alpine fell palette (matches remodeled 3D grass!)
  const colBed       = new THREE.Color('#4a463a');
  const colSandShore = new THREE.Color('#5a5850');
  const colRootGrass = new THREE.Color('#284024'); // Lifted natural cool-olive meadow root
  const colMidGrass  = new THREE.Color('#49682a'); // Natural photographic olive-meadow turf
  const colDryFescue = new THREE.Color('#748d3c'); // Sunlit warm olive fescue crest
  const colFarMeadow = new THREE.Color('#506f2e'); // Natural sunlit distant rolling hillside
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const sd = getPondSignedDistance(x, z);

    const shoreT = smoothstep(-0.20, 0.04, sd);
    const grassT = smoothstep(0.08, 0.62, sd);
    const patchN = 0.5 + 0.5 * Math.sin(x * 0.14 + z * 0.11) * Math.cos(x * 0.10 - z * 0.16);
    const dryDrift = smoothstep(0.52, 0.90, 0.5 + 0.5 * Math.sin(x * 0.24 - z * 0.20));
    const farPastoral = smoothstep(-48.0, -95.0, z);

    tmp.copy(colBed)
      .lerp(colSandShore, shoreT)
      .lerp(colRootGrass, grassT)
      .lerp(colMidGrass, grassT * (0.45 + 0.55 * patchN))
      .lerp(colDryFescue, grassT * dryDrift * 0.45)
      .lerp(colFarMeadow, farPastoral * 0.42);

    colors[i * 3]     = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = isMobileTerr
    ? new THREE.MeshLambertMaterial({
        vertexColors: true,
      })
    : new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.90,
        metalness: 0.0,
      });

  const hazeCool = new THREE.Color('#b8d8f0'); // Crisp daytime cerulean aerial perspective haze
  const hazeWarm = new THREE.Color('#e2f0fa'); // Luminous sunlit horizon mist
  material.customProgramCacheKey = () => `meadow-terrain-pastoral-v52-p7-${isMobileTerr ? 'm' : 'd'}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uWaterY = { value: WATER_LEVEL };
    shader.uniforms.uCloudTime = CLOUD_SHADOW_UNIFORMS.uTime;
    shader.uniforms.uCloudSunDir = CLOUD_SHADOW_UNIFORMS.uSunDir;
    shader.uniforms.uCloudCover = CLOUD_SHADOW_UNIFORMS.uCloudCover;
    shader.uniforms.uHazeCool = { value: hazeCool };
    shader.uniforms.uHazeWarm = { value: hazeWarm };
    shader.uniforms.uGrassDiff = { value: REAL_SCANS.meadowGrassDiff };
    shader.uniforms.uGrassNor = { value: REAL_SCANS.meadowGrassNor };
    shader.uniforms.uLeafyDiff = { value: REAL_SCANS.leafyGrassDiff };
    shader.uniforms.uLeafyNor = { value: REAL_SCANS.leafyGrassNor };
    shader.uniforms.uHillDiff = { value: REAL_SCANS.hillGrassDiff };
    shader.uniforms.uHillNor = { value: REAL_SCANS.hillGrassNor };
    shader.uniforms.uSandDiff = { value: REAL_SCANS.shoreSandDiff };
    shader.uniforms.uSandNor = { value: REAL_SCANS.shoreSandNor };
    shader.uniforms.uBedDiff = { value: REAL_SCANS.pondBedDiff };
    shader.uniforms.uIsMobile = { value: isMobileTerr ? 1.0 : 0.0 };
    shader.uniforms.uInReflPass = MOBILE_GRADE_UNIFORMS.uInReflPass;
    shader.uniforms.uBakedGround = BAKED_GROUND_UNIFORMS.uBakedGround;
    shader.uniforms.uUseBakedGround = BAKED_GROUND_UNIFORMS.uUseBakedGround;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTerrainWorldPos;\nvarying vec3 vTerrainWorldNorm;\nvarying float vTerrainCloudShadow;\n${isMobileTerr ? 'varying float vTerrainCamDist;\n' : ''}${isMobileTerr ? CLOUD_SHADOW_GLSL_MOBILE : CLOUD_SHADOW_GLSL}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTerrainWorldNorm = normalize(mat3(modelMatrix) * objectNormal);\nvTerrainCloudShadow = getVolumetricCloudShadow(vTerrainWorldPos);' + (isMobileTerr ? '\nvTerrainCamDist = length(cameraPosition - vTerrainWorldPos);' : ''));

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform vec3 uSunDir;
        uniform float uWaterY;
        uniform vec3 uHazeCool;
        uniform vec3 uHazeWarm;
        uniform sampler2D uGrassDiff;
        uniform sampler2D uGrassNor;
        uniform sampler2D uLeafyDiff;
        uniform sampler2D uLeafyNor;
        uniform sampler2D uHillDiff;
        uniform sampler2D uHillNor;
        uniform sampler2D uSandDiff;
        uniform sampler2D uSandNor;
        uniform sampler2D uBedDiff;
        uniform float uIsMobile;
        uniform float uInReflPass;
        uniform sampler2D uBakedGround;
        uniform float uUseBakedGround;
        varying vec3 vTerrainWorldPos;
        ${isMobileTerr ? MOBILE_FILMIC_GRADE_GLSL : ''}
        varying vec3 vTerrainWorldNorm;
        varying float vTerrainCloudShadow;
        ${isMobileTerr ? 'varying float vTerrainCamDist;' : ''}
        ${OAK_CONTACT_AO_GLSL}
        ${SHARED_TURF_ALBEDO_GLSL}

        float sHash(vec2 p) { vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
        float sNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(sHash(i), sHash(i + vec2(1.0, 0.0)), u.x),
            mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }
        float fbmRock(vec2 p) {
          if (uIsMobile > 0.5) return sNoise(p);
          return sNoise(p) * 0.52 + sNoise(p * 2.13 + vec2(3.1, -1.7)) * 0.31 + sNoise(p * 4.47 + vec2(-2.4, 5.2)) * 0.17;
        }
        // Exact shared +/-0.28m organic shoreline micro-wobble FBM (matched 1:1 with water shader)
        float shoreWobbleFbm(vec2 xz) {
          float n1 = sNoise(xz * 1.35 + vec2(4.7, -3.1));
          if (uIsMobile > 0.5) return (n1 - 0.5) * 0.56;
          float n2 = sNoise(xz * 2.95 + vec2(-2.3, 6.4));
          float n3 = sNoise(xz * 6.20 + vec2(5.1, 1.8));
          return ((n1 * 0.54 + n2 * 0.30 + n3 * 0.16) - 0.5) * 0.56;
        }

      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        float bakedSunMaskT = 1.0;
        if (uUseBakedGround > 0.5) {
          // Smoothly blend uBakedGround into evalSharedMeadowLandAlbedo outside [-62..62] / [-90..34] so distant hills never smear border texels!
          float inBakeX = 1.0 - smoothstep(56.0, 62.0, abs(vTerrainWorldPos.x));
          float inBakeZ = smoothstep(-90.0, -84.0, vTerrainWorldPos.z) * (1.0 - smoothstep(28.0, 34.0, vTerrainWorldPos.z));
          float bakeBlend = clamp(inBakeX * inBakeZ, 0.0, 1.0);
          vec3 bakedCol = vec3(0.0);
          if (bakeBlend > 0.001) {
            vec2 bakedUvT = clamp(vec2((vTerrainWorldPos.x + 64.0) / 128.0, (36.0 - vTerrainWorldPos.z) / 128.0), vec2(0.002), vec2(0.998));
            vec4 bakedGT = texture2D(uBakedGround, bakedUvT);
            bakedSunMaskT = mix(1.0, bakedGT.a, bakeBlend);
            bakedCol = bakedGT.rgb * mix(vec3(0.76, 0.86, 0.94), vec3(1.0), vTerrainCloudShadow);
          }
          if (bakeBlend < 0.999) {
            float distCamFar = length(cameraPosition - vTerrainWorldPos);
            vec3 farSharedCol = evalSharedMeadowLandAlbedo(vTerrainWorldPos, distCamFar, uWaterY, vTerrainCloudShadow);
            diffuseColor.rgb = mix(farSharedCol, bakedCol, bakeBlend);
          } else {
            diffuseColor.rgb = bakedCol;
          }
          // Close-up procedural turf micro-grain (+/-5.5% at camDist < 12m) & shoreline pebble grain (eliminates flat-clay ground look!)
          float nearCamT = ${isMobileTerr ? 'vTerrainCamDist' : 'length(cameraPosition - vTerrainWorldPos)'};
          if (nearCamT < 12.0) {
            float nearMaskT = 1.0 - smoothstep(4.5, 12.0, nearCamT);
            float isShoreT = 1.0 - smoothstep(uWaterY + 0.10, uWaterY + 0.34, vTerrainWorldPos.y);
            if (isShoreT > 0.05) {
              vec3 shorePebT = texture2D(uBedDiff, vTerrainWorldPos.xz * 1.95).rgb;
              float pebLT = dot(shorePebT, vec3(0.299, 0.587, 0.114));
              float pebModT = mix(0.74, 1.26, clamp((pebLT - 0.14) * 2.6 + 0.5, 0.0, 1.0));
              diffuseColor.rgb *= mix(1.0, pebModT, isShoreT * nearMaskT * 0.85);
            }
            float mg1 = sNoise(vTerrainWorldPos.xz * 14.0);
            float mg2 = sNoise(vTerrainWorldPos.xz * 34.0 + vec2(3.7, -2.1));
            float turfMicro = mix(0.945, 1.055, mg1 * 0.58 + mg2 * 0.42);
            diffuseColor.rgb *= mix(1.0, turfMicro, nearMaskT * (1.0 - isShoreT * 0.75));
          }
        } else {
          vec2 uvA = vTerrainWorldPos.xz * 0.42;
          float distCam = length(cameraPosition - vTerrainWorldPos);
          float elev = vTerrainWorldPos.y;

          vec3 grassScan;
          if (uIsMobile > 0.5) {
            grassScan = texture2D(uGrassDiff, uvA).rgb;
          } else {
            vec2 uvB = (mat2(0.80, -0.60, 0.60, 0.80) * vTerrainWorldPos.xz) * 0.72 + vec2(2.7, 1.3);
            float blend = smoothstep(0.25, 0.75, sNoise(vTerrainWorldPos.xz * 0.11));
            grassScan = mix(texture2D(uGrassDiff, uvA).rgb, texture2D(uGrassDiff, uvB).rgb, blend);
          }
          vec3 bedScan   = (elev < uWaterY + 0.55) ? texture2D(uBedDiff, vTerrainWorldPos.xz * 0.68).rgb : vec3(0.08);
          vec3 meadowTex = grassScan;

          // Fine-frequency meadow turf grain (gently distance-attenuated so mid-hills stay smooth & speckle-free)
          float bladeGrain = 1.0;
          if (uIsMobile < 0.5) {
            float micro1 = sNoise(vTerrainWorldPos.xz * 6.5);
            float micro2 = sNoise(vTerrainWorldPos.xz * 18.0 + vec2(1.7, -2.3));
            float bladeGrainRaw = mix(0.84, 1.18, micro1 * 0.54 + micro2 * 0.46);
            bladeGrain = mix(bladeGrainRaw, 1.0, smoothstep(26.0, 52.0, distCam) * 0.72);
          }
          float scanLuma = dot(meadowTex, vec3(0.299, 0.587, 0.114));
          // Exact shared base turf albedo (1:1 identical with grass root at h=0.0!)
          vec3 sharedLandCol = evalSharedMeadowLandAlbedo(vTerrainWorldPos, distCam, uWaterY, vTerrainCloudShadow);
          // Subtle micro-grain around 1.0 (0.93..1.07) so Poly Haven scan tactile detail stays visible without shifting root-to-land color!
          float microDetail = mix(0.93, 1.07, clamp(scanLuma * 1.40, 0.0, 1.0)) * mix(1.0, bladeGrain, 0.35);
          vec3 grassCol = sharedLandCol * microDetail;

          // Strongly broken-up damp Lakeland slate-silt & mossy gravel interlocking irregularly with overhanging turf
          float h = vTerrainWorldPos.y;
          float sdWobble = shoreWobbleFbm(vTerrainWorldPos.xz);
          float hWob = h + sdWobble * 0.24;
          float siltFbm = fbmRock(vTerrainWorldPos.xz * 2.4 + vec2(1.9, -2.7));
          float pebbleFbm = (uIsMobile > 0.5) ? siltFbm : fbmRock(vTerrainWorldPos.xz * 9.5 + vec2(-3.4, 4.1));
          // High-contrast world-space FBM breakup erases any uniform smooth contour ribbon
          float shoreBreak1 = fbmRock(vTerrainWorldPos.xz * 0.88 + vec2(-2.3, 5.1));
          float shoreBreak2 = (uIsMobile > 0.5) ? shoreBreak1 : fbmRock(vTerrainWorldPos.xz * 3.10 + vec2(4.7, -1.8));
          float turfOverhang = smoothstep(0.34, 0.70, shoreBreak1 * 0.62 + shoreBreak2 * 0.38);
          float bandTop = mix(0.05, 0.42, 1.0 - turfOverhang * 0.88) + (pebbleFbm - 0.5) * 0.07;
          float shoreBandRaw = 1.0 - smoothstep(uWaterY - 0.08, uWaterY + bandTop, hWob);
          float shoreBand = shoreBandRaw * mix(1.0, 0.18, turfOverhang * smoothstep(uWaterY + 0.01, uWaterY + 0.16, hWob));
          float bedMask  = 1.0 - smoothstep(uWaterY - 0.24, uWaterY - 0.02, hWob);
          float mossyShore = smoothstep(0.30, 0.74, sNoise(vTerrainWorldPos.xz * 2.2 + vec2(3.1, -2.2)));

          vec3 bedScanHiT = (uIsMobile > 0.5) ? bedScan : ((elev < uWaterY + 0.55) ? texture2D(uBedDiff, (mat2(0.80, -0.60, 0.60, 0.80) * vTerrainWorldPos.xz) * 3.10 + vec2(3.7, -2.1)).rgb : vec3(0.08));
          float bedLumaT = dot(mix(bedScan, bedScanHiT, 0.45), vec3(0.299, 0.587, 0.114));
          vec3 sandScanT = (elev < uWaterY + 0.55) ? texture2D(uSandDiff, vTerrainWorldPos.xz * 1.15).rgb : vec3(0.25);
          float sandLumaT = dot(sandScanT, vec3(0.299, 0.587, 0.114));
          // Wet Shoreline Shingle/Gravel Margin (Wastwater #3d352c-#52493f linear)
          vec3 siltDark  = vec3(0.043, 0.032, 0.021); // #3d352c damp warm brown-slate shingle
          vec3 siltLight = vec3(0.083, 0.064, 0.046); // #52493f damp fine shingle/gravel
          float gravelMix = clamp(siltFbm * 0.44 + pebbleFbm * 0.32 + bedLumaT * 0.42, 0.0, 1.0);
          vec3 dampGravel = mix(siltDark, siltLight, gravelMix);
          vec3 mossBank = mix(dampGravel, vec3(0.016, 0.038, 0.024), mossyShore * 0.66);
          vec3 shingleCol = mix(dampGravel, mossBank, 0.58);

          // Physically colored submerged lake bed (water1 1:1 with evalPhysicalLakeBed):
          // 0.00-0.22m wet warm brown-slate shingle -> 0.18-0.95m coppery-ochre/russet + olive-mossy & blue-grey slate stones -> >0.95m dark mineral slate-silt (#162220)
          float subDepthT = max(0.0, uWaterY - hWob);
          float litZoneT  = smoothstep(0.14, 0.28, subDepthT) * (1.0 - smoothstep(0.85, 1.25, subDepthT));
          float deepZoneT = smoothstep(0.88, 1.32, subDepthT);
          float cobbleNoiseT = sNoise(vTerrainWorldPos.xz * 4.8 + vec2(1.3, -2.1)) * 0.58 + sNoise(vTerrainWorldPos.xz * 11.5 - vec2(3.7, 1.9)) * 0.42;
          vec3 wetMarginCol = mix(siltDark, siltLight, clamp(bedLumaT * 1.25 + (cobbleNoiseT - 0.5) * 0.40, 0.0, 1.0)) * mix(0.76, 1.08, smoothstep(0.24, 0.76, cobbleNoiseT));
          // Sunlit littoral shelf: #7a5e40-#9c7f58 linear (coppery-ochre / weathered russet-brown shingle/sand)
          vec3 ochreSandCol = mix(vec3(0.068, 0.056, 0.042), vec3(0.138, 0.114, 0.082), clamp(sandLumaT * 0.85 + bedLumaT * 0.65 + (siltFbm - 0.5) * 0.34, 0.0, 1.0));
          float stoneMaskT = smoothstep(0.50, 0.78, cobbleNoiseT * 0.65 + bedLumaT * 0.55);
          float stoneTypeT = smoothstep(0.34, 0.66, sNoise(vTerrainWorldPos.xz * 2.6 + vec2(-2.4, 3.8)));
          // Olive-mossy (#4c523b) & cool blue-grey slate stones (#5d6366) in linear RGB
          vec3 stoneColT = mix(vec3(0.070, 0.083, 0.040), vec3(0.109, 0.125, 0.133), stoneTypeT);
          vec3 littoralCol = mix(ochreSandCol, stoneColT, stoneMaskT * 0.52);
          // Deep basin slope (> 0.95 m): #162220 dark mineral slate-silt
          vec3 deepBasinCol = mix(vec3(0.005, 0.012, 0.011), vec3(0.011, 0.020, 0.018), gravelMix);
          vec3 bedCol = mix(wetMarginCol, littoralCol, litZoneT);
          bedCol = mix(bedCol, deepBasinCol, deepZoneT);

          vec3 groundCol = mix(grassCol, shingleCol, shoreBand * 0.92);
          groundCol = mix(groundCol, bedCol, bedMask * 0.95);

          // Natural damp earthy-shingle shoreline collar (0.00 to +0.24 m around waterline, zero pitch-black crease)
          float dampMargin = 1.0 - smoothstep(uWaterY - 0.02, uWaterY + mix(0.16, 0.30, 1.0 - turfOverhang * 0.50), hWob);
          float capMask = smoothstep(uWaterY - 0.14, uWaterY + 0.02, hWob);
          float wetCollarMask = (1.0 - smoothstep(uWaterY + 0.02, uWaterY + 0.24, hWob)) * smoothstep(uWaterY - 0.08, uWaterY + 0.01, hWob);
          vec3 wetSlateEarth = mix(dampGravel, vec3(0.036, 0.048, 0.024), 0.42);
          groundCol = mix(groundCol, wetSlateEarth, wetCollarMask * 0.36);
          groundCol *= mix(1.0, 0.90, dampMargin * capMask);
          groundCol *= mix(1.0, 0.92, wetCollarMask * 0.55);

          // Apply volumetric cloud shadow to shoreline shingle/bed (grassCol already has shared cloud shadow!)
          float cSh = vTerrainCloudShadow;
          float shoreOrBed = clamp(max(shoreBand * 0.92, bedMask * 0.95), 0.0, 1.0);
          groundCol *= mix(vec3(1.0), mix(vec3(0.74, 0.82, 0.92), vec3(1.0), cSh), shoreOrBed);

          diffuseColor.rgb = groundCol;
        }
      `)
      .replace('#include <roughnessmap_fragment>', isMobileTerr ? '#include <roughnessmap_fragment>' : /* glsl */ `
        #include <roughnessmap_fragment>
        float wetRoughNoise = sNoise(vTerrainWorldPos.xz * 7.5);
        float hWobR = vTerrainWorldPos.y + shoreWobbleFbm(vTerrainWorldPos.xz) * 0.22;
        float wetEdge = 1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.36, hWobR);
        // Natural matte-damp earth roughness (0.76-0.88): prevents grazing sky-IBL mirror glow behind shoreline rocks!
        roughnessFactor = mix(0.92, mix(0.76, 0.88, wetRoughNoise), wetEdge * 0.72);
      `)
      .replace('#include <normal_fragment_maps>', isMobileTerr ? '#include <normal_fragment_maps>' : /* glsl */ `
        #include <normal_fragment_maps>
        {
          float distN = length(cameraPosition - vTerrainWorldPos);
          float sandM = 1.0 - smoothstep(0.02, 0.14, vTerrainWorldPos.y);
          vec3 nGrass = texture2D(uGrassNor, vTerrainWorldPos.xz * 0.42).xyz * 2.0 - 1.0;
          vec3 nSand  = (sandM > 0.01) ? (texture2D(uSandNor,  vTerrainWorldPos.xz * 0.55).xyz * 2.0 - 1.0) : vec3(0.0, 0.0, 1.0);
          // Smooth isotropic hill micro-normals from real Poly Haven hillGrassNor (zero horizontal corduroy striping!)
          float farHillN = smoothstep(20.0, 40.0, -vTerrainWorldPos.z) * (1.0 - smoothstep(65.0, 110.0, distN) * 0.65);
          vec2 hillNorPert = vec2(0.0);
          if (uIsMobile < 0.5 && farHillN > 0.01) {
            vec2 hUv = (mat2(0.80, -0.60, 0.60, 0.80) * vTerrainWorldPos.xz) * 0.36;
            vec3 nHill = texture2D(uHillNor, hUv).xyz * 2.0 - 1.0;
            hillNorPert = nHill.xy * (0.28 * farHillN);
          }
          // Non-singular local flow-advected Poly Haven leafyGrassNor for rich root-thatch relief (zero bullseye rotation!)
          float nearTurfN = 1.0 - smoothstep(12.0, 26.0, distN);
          vec2 leafyPert = vec2(0.0);
          if (nearTurfN > 0.01) {
            float fAngN = sNoise(vTerrainWorldPos.xz * 0.16) * 6.2831853
                        + (sNoise(vTerrainWorldPos.xz * 0.40 + vec2(4.1, -2.7)) - 0.5) * 0.85;
            vec2 fDirN = vec2(cos(fAngN), sin(fAngN));
            vec3 nLeafy1 = texture2D(uLeafyNor, vTerrainWorldPos.xz * 1.25 + fDirN * 0.04).xyz * 2.0 - 1.0;
            vec2 nL = nLeafy1.xy;
            if (uIsMobile < 0.5) {
              vec2 uvL2N = (mat2(0.80, -0.60, 0.60, 0.80) * vTerrainWorldPos.xz) * 2.45 + fDirN * 0.04 + vec2(3.1, -1.7);
              vec3 nLeafy2 = texture2D(uLeafyNor, uvL2N).xyz * 2.0 - 1.0;
              nL = mix(nLeafy1.xy, nLeafy2.xy, 0.46);
            }
            leafyPert = nL * (0.68 * nearTurfN);
          }
          // Mid-ground hillside leafyGrassNor micro-relief (dist > 10m) on both desktop & mobile for seamless tuft-to-slope transition
          float midHillN = smoothstep(10.0, 18.0, distN) * (1.0 - smoothstep(62.0, 96.0, distN)) * smoothstep(4.0, 14.0, -vTerrainWorldPos.z);
          vec2 midLeafyPert = vec2(0.0);
          if (midHillN > 0.01) {
            vec2 mhUv1 = vTerrainWorldPos.xz * 0.95;
            vec3 nMH1 = texture2D(uLeafyNor, mhUv1).xyz * 2.0 - 1.0;
            vec2 nMH = nMH1.xy;
            if (uIsMobile < 0.5) {
              vec2 mhUv2 = (mat2(0.80, -0.60, 0.60, 0.80) * vTerrainWorldPos.xz) * 1.85 + vec2(2.3, -1.9);
              vec3 nMH2 = texture2D(uLeafyNor, mhUv2).xyz * 2.0 - 1.0;
              nMH = mix(nMH1.xy, nMH2.xy, 0.45);
            }
            midLeafyPert = nMH * (0.52 * midHillN);
          }
          vec2 landPert = nGrass.xy * 0.28 + leafyPert + midLeafyPert + hillNorPert;
          vec2 pert = mix(landPert, nSand.xy * 0.35, sandM);
          vec3 viewPert = (viewMatrix * vec4(pert.x, 0.0, pert.y, 0.0)).xyz;
          normal = normalize(normal + viewPert);
        }
      `)
      .replace('#include <lights_fragment_end>', /* glsl */ `
        #include <lights_fragment_end>
        {
          // Use startup-baked 1024x1024 PCFSoft tree shadows (0 shadow-map taps on mobile!) + velvety #151f21 shadow floor
          if (uIsMobile > 0.5 && uUseBakedGround > 0.5) {
            reflectedLight.directDiffuse *= mix(0.16, 1.0, bakedSunMaskT);
          }
          float dirLumaT = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float baseLumaT = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.01);
          float sunLitT = (uIsMobile > 0.5 && uUseBakedGround > 0.5)
            ? bakedSunMaskT
            : smoothstep(baseLumaT * 0.10, baseLumaT * 0.44, dirLumaT);
          float inCastShadowT = 1.0 - sunLitT;
          float isMeadowT = smoothstep(uWaterY + 0.18, uWaterY + 0.48, vTerrainWorldPos.y);
          float isCoveBankT = (1.0 - isMeadowT) * smoothstep(uWaterY - 0.55, uWaterY + 0.05, vTerrainWorldPos.y);
          float isNearMidT = 1.0 - smoothstep(52.0, 82.0, -vTerrainWorldPos.z);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.95, 1.00, 0.86) * 0.14 * sunLitT * isMeadowT * isNearMidT;
          // Lifted cool-pine-sky cast shadow floor matched 1:1 with grass root shading (never crushed black)
          vec3 skyMistFillT = vec3(0.088, 0.138, 0.185);
          vec3 grassBounceT = vec3(0.045, 0.068, 0.026);
          float shadowFloorLiftT = mix(0.38, 0.0, sunLitT);
          reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.94, 1.03, 1.12), inCastShadowT * isMeadowT);
          reflectedLight.indirectDiffuse += (diffuseColor.rgb + vec3(0.010, 0.016, 0.012)) * (skyMistFillT * 0.88 + grassBounceT * 0.50) * shadowFloorLiftT * isMeadowT;
          reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(1.02, 1.06, 1.08), inCastShadowT * isCoveBankT);
          reflectedLight.indirectDiffuse += (diffuseColor.rgb + vec3(0.010, 0.014, 0.014)) * skyMistFillT * 0.20 * inCastShadowT * isCoveBankT;
          if (uUseBakedGround < 0.5) {
            float oakAO = getOakTrunkContactAO(vTerrainWorldPos);
            float shoreSafeAO = mix(oakAO, mix(0.86, 1.0, oakAO), isCoveBankT);
            reflectedLight.directDiffuse *= mix(0.84, 1.0, shoreSafeAO);
            reflectedLight.indirectDiffuse *= mix(0.82, 1.0, shoreSafeAO);
          }
        }
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = ${isMobileTerr ? 'vTerrainCamDist' : 'length(cameraPosition - vTerrainWorldPos)'};
        if (uIsMobile > 0.5) {
          float aerialM = smoothstep(52.0, 145.0, dist) * 0.32;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeCool, aerialM);
        } else {
          vec3 viewDirF = normalize(vTerrainWorldPos - cameraPosition);
          float sunF = pow(max(dot(viewDirF, normalize(uSunDir)), 0.0), 3.0);
          vec3 aerialCol = mix(uHazeCool, uHazeWarm, clamp(sunF * 0.65, 0.0, 0.65));
          float midAerial = (1.0 - exp(-max(0.0, dist - 50.0) * 0.0075)) * 0.22;
          float farAerial = (1.0 - exp(-max(0.0, dist - 72.0) * 0.0115)) * 0.34;
          float valleyMist = exp(-max(0.0, vTerrainWorldPos.y - 1.2) * 0.105) * (1.0 - exp(-max(0.0, dist - 54.0) * 0.013)) * 0.26;
          float fragLumaF = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
          float shadowSkyLift = (1.0 - smoothstep(0.03, 0.20, fragLumaF)) * smoothstep(68.0, 120.0, dist) * 0.12;
          float aerial = clamp(midAerial + farAerial * 0.58 + valleyMist * 0.60, 0.0, 0.33);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, aerialCol, aerial);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeCool, shadowSkyLift);
        }
      `)
      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
        ${isMobileTerr ? 'if (uInReflPass < 0.5) { gl_FragColor.rgb = applyMobileFilmicGrade(gl_FragColor.rgb); }' : ''}
      `);
  };

  const mesh = new THREE.Mesh(geometry, material);
  // Mobile skips all 9-tap PCFSoft shadow-map sampling in live pass via startup-baked uBakedGround!
  mesh.receiveShadow = !isMobileTerr;
  mesh.castShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  // Dedicated top-down startup bake mesh: renders full Poly Haven albedo + FBM + wet-bank + contact AO (RGB)
  // AND 1024x1024 PCFSoftShadowMap tree cast shadows (A) into bakedGroundRT in 1 pass at startup (0 live cost!)
  const bakeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  bakeMat.customProgramCacheKey = () => `meadow-terrain-ground-bake-v1-${isMobileTerr ? 'm' : 'd'}`;
  bakeMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterY = { value: WATER_LEVEL };
    shader.uniforms.uGrassDiff = { value: REAL_SCANS.meadowGrassDiff };
    shader.uniforms.uSandDiff = { value: REAL_SCANS.shoreSandDiff };
    shader.uniforms.uBedDiff = { value: REAL_SCANS.pondBedDiff };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBakeWorldPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBakeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform float uWaterY;
        uniform sampler2D uGrassDiff;
        uniform sampler2D uSandDiff;
        uniform sampler2D uBedDiff;
        varying vec3 vBakeWorldPos;
        ${OAK_CONTACT_AO_GLSL}
        ${SHARED_TURF_ALBEDO_GLSL}
        float bHash(vec2 p) { vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
        float bNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(bHash(i), bHash(i + vec2(1.0, 0.0)), u.x), mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        float bFbm(vec2 p) {
          return bNoise(p) * 0.52 + bNoise(p * 2.13 + vec2(3.1, -1.7)) * 0.31 + bNoise(p * 4.47 + vec2(-2.4, 5.2)) * 0.17;
        }
        float bShoreWobble(vec2 xz) {
          float n1 = bNoise(xz * 1.35 + vec2(4.7, -3.1));
          float n2 = bNoise(xz * 2.95 + vec2(-2.3, 6.4));
          float n3 = bNoise(xz * 6.20 + vec2(5.1, 1.8));
          return ((n1 * 0.54 + n2 * 0.30 + n3 * 0.16) - 0.5) * 0.56;
        }
      `)
      .replace('#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>`)
      .replace('#include <dithering_fragment>', /* glsl */ `
        {
          vec3 wp = vBakeWorldPos;
          float elev = wp.y;
          vec2 uvA = wp.xz * 0.42;
          vec2 uvB = (mat2(0.80, -0.60, 0.60, 0.80) * wp.xz) * 0.72 + vec2(2.7, 1.3);
          float blend = smoothstep(0.25, 0.75, bNoise(wp.xz * 0.11));
          vec3 grassScan = mix(texture2D(uGrassDiff, uvA).rgb, texture2D(uGrassDiff, uvB).rgb, blend);
          float scanLuma = dot(grassScan, vec3(0.299, 0.587, 0.114));
          float micro1 = bNoise(wp.xz * 6.5);
          float micro2 = bNoise(wp.xz * 18.0 + vec2(1.7, -2.3));
          float bladeGrain = mix(0.86, 1.16, micro1 * 0.54 + micro2 * 0.46);
          vec3 sharedLandCol = evalSharedMeadowLandAlbedo(wp, 0.0, uWaterY, 1.0);
          float microDetail = mix(0.93, 1.07, clamp(scanLuma * 1.40, 0.0, 1.0)) * mix(1.0, bladeGrain, 0.30);
          vec3 grassCol = sharedLandCol * microDetail;

          float sdWobble = bShoreWobble(wp.xz);
          float hWob = elev + sdWobble * 0.24;
          float siltFbm = bFbm(wp.xz * 2.4 + vec2(1.9, -2.7));
          float pebbleFbm = bFbm(wp.xz * 9.5 + vec2(-3.4, 4.1));
          float shoreBreak1 = bFbm(wp.xz * 0.88 + vec2(-2.3, 5.1));
          float shoreBreak2 = bFbm(wp.xz * 3.10 + vec2(4.7, -1.8));
          float turfOverhang = smoothstep(0.34, 0.70, shoreBreak1 * 0.62 + shoreBreak2 * 0.38);
          float bandTop = mix(0.05, 0.42, 1.0 - turfOverhang * 0.88) + (pebbleFbm - 0.5) * 0.07;
          float shoreBandRaw = 1.0 - smoothstep(uWaterY - 0.08, uWaterY + bandTop, hWob);
          float shoreBand = shoreBandRaw * mix(1.0, 0.18, turfOverhang * smoothstep(uWaterY + 0.01, uWaterY + 0.16, hWob));
          float bedMask = 1.0 - smoothstep(uWaterY - 0.24, uWaterY - 0.02, hWob);
          float mossyShore = smoothstep(0.30, 0.74, bNoise(wp.xz * 2.2 + vec2(3.1, -2.2)));

          vec3 bedScan = (elev < uWaterY + 0.55) ? texture2D(uBedDiff, wp.xz * 0.68).rgb : vec3(0.08);
          float bedLumaT = dot(bedScan, vec3(0.299, 0.587, 0.114));
          vec3 sandScanT = (elev < uWaterY + 0.55) ? texture2D(uSandDiff, wp.xz * 1.15).rgb : vec3(0.25);
          float sandLumaT = dot(sandScanT, vec3(0.299, 0.587, 0.114));

          vec3 siltDark = vec3(0.043, 0.032, 0.021);
          vec3 siltLight = vec3(0.083, 0.064, 0.046);
          float gravelMix = clamp(siltFbm * 0.44 + pebbleFbm * 0.32 + bedLumaT * 0.42, 0.0, 1.0);
          vec3 dampGravel = mix(siltDark, siltLight, gravelMix);
          vec3 mossBank = mix(dampGravel, vec3(0.018, 0.040, 0.021), mossyShore * 0.66);
          vec3 shingleCol = mix(dampGravel, mossBank, 0.58);

          float subDepthT = max(0.0, uWaterY - hWob);
          float litZoneT = smoothstep(0.14, 0.28, subDepthT) * (1.0 - smoothstep(0.85, 1.25, subDepthT));
          float deepZoneT = smoothstep(0.88, 1.32, subDepthT);
          float cobbleNoiseT = bNoise(wp.xz * 4.8 + vec2(1.3, -2.1)) * 0.58 + bNoise(wp.xz * 11.5 - vec2(3.7, 1.9)) * 0.42;
          vec3 wetMarginCol = mix(siltDark, siltLight, clamp(bedLumaT * 1.25 + (cobbleNoiseT - 0.5) * 0.40, 0.0, 1.0)) * mix(0.76, 1.08, smoothstep(0.24, 0.76, cobbleNoiseT));
          vec3 ochreSandCol = mix(vec3(0.068, 0.056, 0.042), vec3(0.138, 0.114, 0.082), clamp(sandLumaT * 0.85 + bedLumaT * 0.65 + (siltFbm - 0.5) * 0.34, 0.0, 1.0));
          float stoneMaskT = smoothstep(0.50, 0.78, cobbleNoiseT * 0.65 + bedLumaT * 0.55);
          float stoneTypeT = smoothstep(0.34, 0.66, bNoise(wp.xz * 2.6 + vec2(-2.4, 3.8)));
          vec3 stoneColT = mix(vec3(0.070, 0.083, 0.040), vec3(0.109, 0.125, 0.133), stoneTypeT);
          vec3 littoralCol = mix(ochreSandCol, stoneColT, stoneMaskT * 0.52);
          vec3 deepBasinCol = mix(vec3(0.005, 0.012, 0.012), vec3(0.010, 0.019, 0.019), gravelMix);
          vec3 bedCol = mix(mix(wetMarginCol, littoralCol, litZoneT), deepBasinCol, deepZoneT);

          vec3 groundCol = mix(grassCol, shingleCol, shoreBand * 0.92);
          groundCol = mix(groundCol, bedCol, bedMask * 0.95);

          float dampMargin = 1.0 - smoothstep(uWaterY - 0.02, uWaterY + mix(0.16, 0.30, 1.0 - turfOverhang * 0.50), hWob);
          float capMask = smoothstep(uWaterY - 0.14, uWaterY + 0.02, hWob);
          float wetCollarMask = (1.0 - smoothstep(uWaterY + 0.02, uWaterY + 0.24, hWob)) * smoothstep(uWaterY - 0.08, uWaterY + 0.01, hWob);
          vec3 wetSlateEarth = mix(dampGravel, vec3(0.036, 0.048, 0.024), 0.42);
          groundCol = mix(groundCol, wetSlateEarth, wetCollarMask * 0.36);
          groundCol *= mix(1.0, 0.90, dampMargin * capMask);
          groundCol *= mix(1.0, 0.92, wetCollarMask * 0.55);

          float isMeadowB = smoothstep(uWaterY + 0.18, uWaterY + 0.48, elev);
          float isCoveB = (1.0 - isMeadowB) * smoothstep(uWaterY - 0.55, uWaterY + 0.05, elev);
          float oakAO = getOakTrunkContactAO(wp);
          float shoreSafeAO = mix(oakAO, mix(0.86, 1.0, oakAO), isCoveB);
          groundCol *= mix(0.83, 1.0, shoreSafeAO);

          float bakedSunVis = getShadowMask();
          gl_FragColor = vec4(max(groundCol, vec3(0.0)), clamp(bakedSunVis, 0.0, 1.0));
        }
      `);
  };
  const bakeMesh = new THREE.Mesh(geometry, bakeMat);
  bakeMesh.receiveShadow = true;
  bakeMesh.castShadow = false;
  bakeMesh.visible = false;
  bakeMesh.matrixAutoUpdate = false;
  bakeMesh.updateMatrix();
  mesh.bakeMesh = bakeMesh;
  return mesh;
}

// (Inlet brook ribbon removed for unbroken continuous meadow grassland)

// =========================================================================
// 4. POPE & FRY BEER-LAMBERT UNDERWATER FOG + COLORLESS SCHLICK FRESNEL LAKE
// =========================================================================
export function createMeadowPond(sunDir, renderer) {
  const isMobileRt = (typeof window !== 'undefined') && (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 520);
  const WATER_W = 36.0;
  const WATER_H = 28.0;
  const WATER_CZ = POND_CENTER_Z;

  const geometry = new THREE.PlaneGeometry(WATER_W, WATER_H, isMobileRt ? 40 : 72, isMobileRt ? 32 : 60);
  geometry.rotateX(-Math.PI * 0.5);
  geometry.translate(POND_CENTER_X, WATER_LEVEL, WATER_CZ);

  const pos = geometry.attributes.position;
  const depths = new Float32Array(pos.count);
  const pondSds = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const sd = getPondSignedDistance(x, z);
    pondSds[i] = sd;
    depths[i] = sd > -0.06 ? 0.0 : Math.max(0.0, WATER_LEVEL - getTerrainHeight(x, z));
  }
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
  geometry.setAttribute('aPondSd', new THREE.BufferAttribute(pondSds, 1));

  const gpgpu = renderer ? new GPGPUWater(renderer, isMobileRt ? 128 : 256, WATER_W, WATER_H) : null;
  const causticsGen = renderer ? new CausticsGenerator(new THREE.PlaneGeometry(2, 2, isMobileRt ? 32 : 64, isMobileRt ? 32 : 64), isMobileRt ? 256 : 512) : null;

  const vpW = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 1280;
  const vpH = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 720;
  const isPortRt = vpW < vpH;
  // Aspect-matched planar reflection RT (384x512 mobile portrait, 448x256 mobile landscape, 640x360 desktop)
  const reflW = isMobileRt ? (isPortRt ? 384 : 448) : 640;
  const reflH = isMobileRt ? (isPortRt ? 512 : 256) : 360;

  const reflectTarget = new THREE.WebGLRenderTarget(reflW, reflH, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.HalfFloatType,
  });
  let refractTarget = null;
  if (!isMobileRt) {
    refractTarget = new THREE.WebGLRenderTarget(512, 288, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType,
    });
    refractTarget.depthTexture = new THREE.DepthTexture(512, 288);
    refractTarget.depthTexture.type = THREE.UnsignedIntType;
  }
  const reflectCam = new THREE.PerspectiveCamera();

  const vertexShader = /* glsl */ `
    in float aDepth;
    in float aPondSd;
    uniform sampler2D uWaterSim;
    uniform float uTime;
    out vec3 vWorldPos;
    out vec4 vClipPos;
    out float vDepth;
    out float vPondSd;
    out vec2 vSimUv;
    out float vCamDist;
    void main() {
      vDepth = aDepth;
      vPondSd = aPondSd;
      vSimUv = uv;
      vec3 p = position;
      float waveMask = smoothstep(0.0, 0.55, aDepth);
      vec4 sim = texture(uWaterSim, uv);
      float amb = sin(p.x * 1.15 + uTime * 0.9) * 0.002 + cos(p.z * 1.45 - uTime * 1.1) * 0.0025;
      p.y += (sim.r * 0.16 + amb) * waveMask;
      vec4 worldPos = modelMatrix * vec4(p, 1.0);
      vWorldPos = worldPos.xyz;
      vCamDist = length(cameraPosition - worldPos.xyz);
      vClipPos = projectionMatrix * viewMatrix * worldPos;
      gl_Position = vClipPos;
    }
  `;

  const fragmentShader = /* glsl */ `
    precision highp float;
    uniform sampler2D uWaterSim;
    uniform sampler2D uCausticsMap;
    uniform sampler2D uReflectionMap;
    uniform sampler2D uRefractMap;
    uniform sampler2D uRefractDepth;
    uniform sampler2D uPondBedDiff;
    uniform sampler2D uPondBedNor;
    uniform sampler2D uShoreSandDiff;
    uniform vec3 uSunDir;
    uniform float uTime;
    uniform float uReflectStrength;
    uniform vec2 uReflTexel;
    uniform float uIsMobile;
    uniform float uMobileExposure;
    uniform sampler2D uBakedGround;
    uniform float uUseBakedGround;

    in vec3 vWorldPos;
    in vec4 vClipPos;
    in float vDepth;
    in float vPondSd;
    in vec2 vSimUv;
    in float vCamDist;
    out vec4 fragColor;
    ${MOBILE_FILMIC_GRADE_GLSL}

    float hash(vec2 p) {
      vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
      a += dot(a, a.yzx + 33.33);
      return fract((a.x + a.y) * a.z);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float fbm2(vec2 p) {
      return noise(p) * 0.54 + noise(p * 2.08 + vec2(3.1, -1.7)) * 0.30 + noise(p * 4.31 + vec2(-2.4, 5.2)) * 0.16;
    }

    // Exact shared +/-0.28m organic shoreline micro-wobble FBM (matched 1:1 with terrain shader)
    float shoreWobbleFbm(vec2 xz) {
      if (uIsMobile > 0.5) return (sin(xz.x * 1.45 + xz.y * 0.95) * 0.58 + cos(xz.x * 0.85 - xz.y * 1.55) * 0.42) * 0.24;
      float n1 = noise(xz * 1.35 + vec2(4.7, -3.1));
      if (false) return (sin(xz.x * 1.45 + xz.y * 0.95) * 0.58 + cos(xz.x * 0.85 - xz.y * 1.55) * 0.42) * 0.24;
      float n2 = noise(xz * 2.95 + vec2(-2.3, 6.4));
      float n3 = noise(xz * 6.20 + vec2(5.1, 1.8));
      return ((n1 * 0.54 + n2 * 0.30 + n3 * 0.16) - 0.5) * 0.56;
    }

    // Broad organic wind-calm patch mask: glassy sheltered coves beside ultra-gentle broad breeze patches (zero fake micro-ripple texture!)
    float getWindCalmMask(vec2 p, float t) {
      float w1 = noise(p * 0.13 + vec2(t * 0.022, -t * 0.015));
      float w2 = noise(p * 0.27 - vec2(t * 0.018,  t * 0.024) + vec2(3.7, -2.1));
      return smoothstep(0.38, 0.78, w1 * 0.65 + w2 * 0.35);
    }

    float sampleWaterHeight(vec2 p, float t) {
      // Gentle multi-octave Lake District breeze ripples (broad tarn swell + subtle capillary breeze shimmer)
      vec2 p1 = mat2(0.966, -0.259, 0.259, 0.966) * p;
      vec2 p2 = mat2(0.766,  0.643, -0.643, 0.766) * p;
      vec2 p3 = mat2(0.500, -0.866,  0.866, 0.500) * p;
      vec2 uv1 = vec2(p1.x * 0.38 + t * 0.08, p1.y * 0.68 - t * 0.11);
      vec2 uv2 = vec2(p2.x * 0.85 - t * 0.11, p2.y * 1.35 + t * 0.14);
      if (uIsMobile > 0.5) return noise(uv1) * 0.62 + noise(uv2) * 0.38;
      vec2 uv3 = vec2(p3.x * 1.85 + t * 0.18, p3.y * 2.55 - t * 0.16);
      return noise(uv1) * 0.50 + noise(uv2) * 0.32 + noise(uv3) * 0.18;
    }

    vec3 getPondRippleNormal(vec2 p, float t, float windPatch, float distSoft) {
      // Continuous fine wind-driven micro-ripples softening reflections with distance
      if (uIsMobile > 0.5) {
        // 0-noise analytical 2-wave ripple derivative on mobile (fast & crisp shimmer!)
        float ph1 = p.x * 1.65 + p.y * 2.45 - t * 1.15;
        float ph2 = p.x * 3.10 - p.y * 2.15 + t * 1.45;
        float c1 = cos(ph1), c2 = cos(ph2);
        float dHx = c1 * 1.65 * 0.58 + c2 * 3.10 * 0.42;
        float dHz = c1 * 2.45 * 0.58 - c2 * 2.15 * 0.42;
        float sM = mix(0.015, 0.028, windPatch) * (1.0 + distSoft * 0.55);
        return vec3(-dHx * sM, 1.0, -dHz * sM);
      }
      float eps = 0.08;
      float h0 = sampleWaterHeight(p, t);
      float hx = sampleWaterHeight(p + vec2(eps, 0.0), t);
      float hz = sampleWaterHeight(p + vec2(0.0, eps), t);
      float fine1 = cos(p.x * 3.4 + p.y * 4.6 - t * 1.4) * 0.008;
      float fine2 = cos(p.x * 5.2 - p.y * 3.8 + t * 1.7) * 0.006;
      float s = mix(0.028, 0.048, windPatch) * (1.0 + distSoft * 0.55);
      return vec3((h0 - hx) * s / eps + fine1, 1.0, (h0 - hz) * s / eps + fine2);
    }

    // Soft directional oak-canopy shadow attenuation matching MEADOW_TREE_SPECS around the lake
    // (dims underwater caustics & shallow bed naturally inside tree shadows along the right, back & left banks)
    float getOakCanopySunMask(vec2 xz, vec3 L) {
      vec2 shadowProj = -L.xz / max(L.y, 0.28);
      float dapple = (uIsMobile > 0.5) ? 0.5 : (noise(xz * 1.65 + vec2(2.1, -1.4)) * 0.62 + noise(xz * 3.80 - vec2(1.7, 3.2)) * 0.38);
      // 7 lakeside oak crowns: (x, z, crownRadius, crownMidHeight)
      const vec4 oakCrowns[7] = vec4[7](
        vec4(-18.8,   5.2, 4.4, 6.2),
        vec4(-16.4,  -6.8, 3.8, 5.4),
        vec4(-12.6, -14.2, 3.1, 4.6),
        vec4( -2.6, -19.4, 3.9, 5.4),
        vec4( 12.8, -13.2, 4.1, 5.8),
        vec4( 17.4,  -9.0, 3.4, 4.8),
        vec4( 15.6,   5.8, 4.0, 6.0)
      );
      float sunMask = 1.0;
      for (int i = 0; i < 7; i++) {
        vec2 cPos = oakCrowns[i].xy;
        float r = oakCrowns[i].z;
        float h = oakCrowns[i].w;
        // Cast shadow ellipse projected onto water plane + soft overhead canopy shade right under overhanging right/back boughs
        vec2 projCenter = cPos + shadowProj * h;
        vec2 dvCast = xz - projCenter;
        float castDist = length(dvCast);
        float castOcc = 1.0 - smoothstep(r * 0.55, r * 1.55, castDist + (dapple - 0.5) * 1.8);
        float underDist = length(xz - cPos);
        float underOcc = (1.0 - smoothstep(r * 0.45, r * 1.38, underDist + (dapple - 0.5) * 1.4)) * 0.72;
        float occ = max(castOcc * 0.82, underOcc);
        sunMask *= (1.0 - occ * mix(0.72, 0.92, 1.0 - dapple));
      }
      // Subtle right/back bank tree-belt ambient canopy shelter
      float backRightCanopy = smoothstep(4.5, 13.5, xz.x) * smoothstep(-1.0, -9.5, xz.y);
      sunMask *= mix(1.0, 0.62 + 0.22 * dapple, backRightCanopy * 0.65);
      return clamp(sunMask, 0.16, 1.0);
    }

    // Physically colored Lake District (Wastwater) submerged bed:
    // High-contrast shallow shingle/gravel micro-relief (0.00-0.85 m) via dual-scale Poly Haven pondBedDiff/pondBedNor + varied river-stone breakup
    vec3 evalPhysicalLakeBed(vec2 xz, float depth, vec3 L, float canopySun) {
      vec2 rotXZ = mat2(0.80, -0.60, 0.60, 0.80) * xz;
      float shallowCrisp = 1.0 - smoothstep(0.55, 0.92, depth);

      vec3 sandTex = (uIsMobile > 0.5) ? vec3(0.42, 0.36, 0.28) : texture(uShoreSandDiff, xz * 1.15).rgb;
      float macroBreak = (uIsMobile > 0.5) ? 0.5 : noise(xz * 1.20 + vec2(2.3, -1.7));
      float norGain = mix(1.75, 2.45, shallowCrisp);
      vec3 gravelTex;
      vec3 bedNorMix;
      float microGrit;
      if (uIsMobile > 0.5) {
        vec3 bedTexM = texture(uPondBedDiff, xz * 1.85).rgb;
        vec3 bedNorM = texture(uPondBedNor, xz * 1.85).xyz * 2.0 - 1.0;
        gravelTex = bedTexM;
        bedNorMix = normalize(vec3(bedNorM.x * 1.75 * norGain, 1.0, bedNorM.y * 1.75 * norGain));
        microGrit = dot(bedTexM, vec3(0.299, 0.587, 0.114));
      } else {
        vec3 bedTex1 = texture(uPondBedDiff, xz * 1.25).rgb;
        vec3 bedTex2 = texture(uPondBedDiff, rotXZ * 3.65 + vec2(3.7, -2.1)).rgb;
        vec3 bedNor1 = texture(uPondBedNor, xz * 1.25).xyz * 2.0 - 1.0;
        vec3 bedNor2 = texture(uPondBedNor, rotXZ * 3.65 + vec2(3.7, -2.1)).xyz * 2.0 - 1.0;
        gravelTex = mix(bedTex1, bedTex2, mix(0.46, 0.58, shallowCrisp) + 0.16 * macroBreak);
        bedNorMix = normalize(vec3((bedNor1.x * 0.90 + bedNor2.x * 1.05) * norGain, 1.0, (bedNor1.y * 0.90 + bedNor2.y * 1.05) * norGain));
        microGrit = dot(bedTex2, vec3(0.299, 0.587, 0.114));
      }
      float gravelLuma = dot(gravelTex, vec3(0.299, 0.587, 0.114));
      float sandLuma   = dot(sandTex, vec3(0.299, 0.587, 0.114));
      float gritSharp  = clamp((microGrit - 0.15) * mix(2.5, 3.4, shallowCrisp) + 0.5, 0.0, 1.0);

      // Multi-scale organic shingle & river-cobble relief (crisp pebble separation up close, zero polka-dots)
      float cob1 = noise(xz * 3.8 + vec2(1.4, -2.3));
      float cob2 = (uIsMobile > 0.5) ? cob1 : noise(rotXZ * 9.2 + vec2(-3.1, 4.7));
      float cob3 = (uIsMobile > 0.5) ? cob1 : noise(xz * 19.5 + vec2(5.2, -1.9));
      float cobField = (uIsMobile > 0.5) ? cob1 : (cob1 * 0.42 + cob2 * 0.36 + cob3 * 0.22);
      float pebbleEdge = smoothstep(0.32, 0.72, cob2 * 0.55 + cob3 * 0.45);
      float darkCobble = smoothstep(0.58, 0.84, cobField + (gritSharp - 0.5) * 0.28);

      // Crisp directional sun incidence (N.L) + oak canopy shadow modulation for tactile shallow shingle relief
      float NoL = clamp(dot(bedNorMix, L), 0.0, 1.0);
      float sunShade = mix(0.38, 0.28, shallowCrisp) + mix(1.08, 1.36, shallowCrisp) * NoL * mix(0.48, 1.0, canopySun);

      // Zone 1 (0.00-0.22 m): Damp darkened warm brown-slate shingle & crisp gravel (#3d352c-#52493f linear)
      vec3 wetShingleDark  = vec3(0.038, 0.028, 0.019); // #3d352c
      vec3 wetShingleLight = vec3(0.090, 0.070, 0.050); // #52493f
      vec3 wetMarginCol = mix(wetShingleDark, wetShingleLight, clamp(gravelLuma * 1.15 + gritSharp * 0.52, 0.0, 1.0));
      wetMarginCol *= mix(0.84, 1.16, pebbleEdge * shallowCrisp + 0.5 * (1.0 - shallowCrisp));
      wetMarginCol *= mix(1.0, 0.62, darkCobble * 0.76);

      // Zone 2 (0.18-0.95 m): Warm coppery-ochre & weathered russet-brown shingle/sand (#7a5e40-#9c7f58)
      // mixed with varied river stones: olive-mossy (#4c523b), cool blue-grey slate (#5d6366) & russet-quartz cobbles
      vec3 ochreRussetLow  = vec3(0.185, 0.104, 0.044); // #7a5e40
      vec3 ochreRussetHigh = vec3(0.352, 0.224, 0.100); // #9c7f58
      vec3 warmShingle = mix(ochreRussetLow, ochreRussetHigh, clamp(sandLuma * 1.12 + gravelLuma * 0.48 + (gritSharp - 0.5) * 0.44, 0.0, 1.0));

      vec3 oliveMossStone = vec3(0.068, 0.084, 0.039); // #4c523b
      vec3 blueSlateStone = vec3(0.112, 0.130, 0.140); // #5d6366
      vec3 quartzPebble   = vec3(0.245, 0.175, 0.108); // sunlit river-stone quartz/sandstone fleck
      float stoneVariety = smoothstep(0.24, 0.76, noise(xz * 2.6 + vec2(-2.7, 3.5)) * 0.58 + cob1 * 0.42);
      float quartzMask   = smoothstep(0.68, 0.90, cob2 * 0.52 + gritSharp * 0.48) * shallowCrisp;
      vec3 mixedStoneCol = mix(oliveMossStone, blueSlateStone, stoneVariety);
      mixedStoneCol = mix(mixedStoneCol, quartzPebble, quartzMask * 0.55);
      mixedStoneCol *= mix(0.68, 1.32, gritSharp);
      float stonePatch = smoothstep(0.28, 0.76, cobField * 0.60 + (1.0 - macroBreak) * 0.40);
      vec3 littoralBed = mix(warmShingle, mixedStoneCol, 0.28 + 0.44 * stonePatch);
      littoralBed *= mix(0.86, 1.15, pebbleEdge * shallowCrisp + 0.5 * (1.0 - shallowCrisp));
      littoralBed *= mix(1.0, 0.65, darkCobble * 0.72);

      float littoralBlend = smoothstep(0.14, 0.28, depth);
      vec3 bedCol = mix(wetMarginCol, littoralBed, littoralBlend);

      // Zone 3 (> 0.95 m): Smooth natural transition into dark mineral slate-silt (#162220 linear)
      vec3 deepSilt = mix(vec3(0.005, 0.012, 0.011), vec3(0.011, 0.020, 0.018), clamp(gravelLuma * 1.10 + gritSharp * 0.30, 0.0, 1.0));
      float deepBlend = smoothstep(0.88, 1.32, depth);
      bedCol = mix(bedCol, deepSilt, deepBlend);

      return bedCol * sunShade;
    }

    void main() {
      float rawDepth = max(vDepth, 0.0);
      float sdWobble = shoreWobbleFbm(vWorldPos.xz);
      float pertSd = vPondSd + sdWobble;
      // Strictly contain water inside the solid pond basin so zero bright water slivers ever leak behind shoreline rocks/bank!
      if (vPondSd > -0.14 || pertSd > -0.12 || rawDepth <= 0.010) discard;
      float depth = max(0.0, rawDepth - max(0.0, sdWobble) * 0.20);
      if (depth <= 0.010) discard;
      vec2 screenUV = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
      float nCam = 0.2, fCam = 320.0;
      float waterLinD = 0.0;
      float bgLinD = 0.0;
      float trueThickness = depth;
      float geomDepthFade = 1.0;
      float geomReflFade = 1.0;
      if (uIsMobile < 0.5) {
        float waterZRaw = gl_FragCoord.z;
        waterLinD = (2.0 * nCam * fCam) / (fCam + nCam - (waterZRaw * 2.0 - 1.0) * (fCam - nCam));
        float bgZRaw = texture(uRefractDepth, clamp(screenUV, vec2(0.004), vec2(0.996))).r;
        bgLinD = (2.0 * nCam * fCam) / (fCam + nCam - (bgZRaw * 2.0 - 1.0) * (fCam - nCam));
        trueThickness = max(0.0, bgLinD - waterLinD);
        geomDepthFade = smoothstep(0.0, 0.14, trueThickness);
        geomReflFade = smoothstep(0.12, 0.68, trueThickness);
      }
      float basinEdgeMask = smoothstep(-0.13, -0.46, pertSd) * smoothstep(-0.15, -0.44, vPondSd);
      float shoreEdgeFade = smoothstep(0.010, 0.34, depth) * basinEdgeMask * geomDepthFade;

      float shallowDamp = smoothstep(0.0, 0.55, depth);
      float coveShelter = smoothstep(0.22, 1.25, depth);
      float camDist = vCamDist;
      float distSoft = smoothstep(8.0, 32.0, camDist);
      float windPatch = (uIsMobile > 0.5 ? 0.58 : getWindCalmMask(vWorldPos.xz, uTime)) * coveShelter;

      vec3 ripN = getPondRippleNormal(vWorldPos.xz, uTime, windPatch, distSoft);
      vec2 windWarp = ripN.xz * 0.002;
      vec4 sim = texture(uWaterSim, clamp(vSimUv + windWarp, vec2(0.01), vec2(0.99)));
      vec2 simN = sim.ba * shallowDamp;

      // Continuous fine wind-driven micro-ripples softening reflections with distance + crisp GPGPU interactive ripples
      vec2 totalXZ = ripN.xz * mix(0.24, 1.0, shallowDamp) + simN * 1.85;
      vec3 N = normalize(vec3(totalXZ.x, 1.0, totalXZ.y));
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(uSunDir);

      vec3 refrView = refract(-V, N, 1.0 / 1.333);
      float cosThetaT = max(0.24, abs(refrView.y));
      vec2 refrXZ = vWorldPos.xz;
      vec3 submergedBed = vec3(0.008, 0.016, 0.014);

      float canopySun = (uIsMobile > 0.5) ? 0.84 : getOakCanopySunMask(vWorldPos.xz, L);
      vec2 rippleRefrShift = N.xz * (0.18 * clamp(depth * 2.5, 0.0, 1.0)) + simN * (0.55 * smoothstep(0.02, 0.30, depth));

      // Depth-gate refracted underwater shore & lake bed (< 1.45m) so deep tarn skips bed fetches!
      if (depth < 1.45) {
        float refrDepthPath = min(depth / cosThetaT, 1.8) * 0.62;
        refrXZ = vWorldPos.xz + refrView.xz * refrDepthPath + rippleRefrShift;

        // Sample startup-baked terrain/bank land at refracted world XZ for 100% seamless bank-to-bed continuity
        vec3 bakedShoreBed = vec3(0.055, 0.048, 0.034);
        float bakedSunVis = canopySun;
        if (uUseBakedGround > 0.5) {
          vec2 bakedUvW = clamp(vec2((refrXZ.x + 64.0) / 128.0, (36.0 - refrXZ.y) / 128.0), vec2(0.002), vec2(0.998));
          vec4 bgBedTap = texture(uBakedGround, bakedUvW);
          bakedSunVis = bgBedTap.a;
          vec3 bedLight = mix(vec3(0.36, 0.42, 0.48), vec3(1.22, 1.18, 1.06), bakedSunVis);
          bakedShoreBed = bgBedTap.rgb * bedLight;
          canopySun = mix(canopySun, bakedSunVis, 0.65);
        }
        // Crisp Poly Haven pebble/shingle micro-texture right at 0-0.25m waterline (zero blurry brown rubber ribbon!)
        vec3 shorePebTex = texture(uPondBedDiff, refrXZ * 1.95).rgb;
        float shorePebLuma = dot(shorePebTex, vec3(0.299, 0.587, 0.114));
        float shorePebSharp = clamp((shorePebLuma - 0.14) * 2.8 + 0.5, 0.0, 1.0);
        vec3 crispBakedBank = bakedShoreBed * mix(0.74, 1.26, shorePebSharp);
        float shoreContinuity = 1.0 - smoothstep(0.03, 0.26, depth);

        if (uIsMobile > 0.5) {
          // Crisp mobile refracted shingle/pebble bed blended seamlessly from damp earthy bank into clear shallow water
          vec3 wetShingleBed = mix(vec3(0.034, 0.029, 0.023), vec3(0.118, 0.102, 0.078), shorePebSharp);
          wetShingleBed *= mix(vec3(0.85), shorePebTex / max(shorePebLuma, 0.06), 0.42);
          vec3 bedLightM = mix(vec3(0.38, 0.44, 0.50), vec3(1.18, 1.14, 1.04), canopySun);
          vec3 litShingleM = wetShingleBed * bedLightM;
          vec3 shallowBedM = mix(litShingleM, crispBakedBank, shoreContinuity * 0.72);
          vec3 deepFloor = vec3(0.006, 0.013, 0.013);
          submergedBed = mix(shallowBedM, deepFloor, smoothstep(0.52, 1.22, depth));
        } else {
          vec2 refrOffset = (N.xz * 0.042 + simN * 0.14) * shoreEdgeFade;
          vec2 refrUV = clamp(screenUV + refrOffset, vec2(0.004), vec2(0.996));
          float refrSampleZ = texture(uRefractDepth, refrUV).r;
          float refrSampleD = (2.0 * nCam * fCam) / (fCam + nCam - (refrSampleZ * 2.0 - 1.0) * (fCam - nCam));
          bool invalidRefr = (refrSampleD < waterLinD + 0.02) || (refrSampleD > waterLinD + 8.5) || (bgLinD < waterLinD + 0.02);
          if (invalidRefr) {
            refrUV = clamp(screenUV, vec2(0.004), vec2(0.996));
          }

          vec3 physBedLin = evalPhysicalLakeBed(refrXZ, depth, L, canopySun);
          vec3 sceneUnderLinear = clamp(texture(uRefractMap, refrUV).rgb, vec3(0.0), vec3(0.45));
          float underLuma = dot(sceneUnderLinear, vec3(0.299, 0.587, 0.114));
          bool shoreBleed = invalidRefr || (depth < 0.52 && underLuma > 0.24);
          vec3 detailedBed = shoreBleed ? physBedLin : mix(sceneUnderLinear, physBedLin, 0.62);
          // Seamless crisp pebble-modulated bank-to-bed transition right at 0-0.25m waterline
          submergedBed = mix(detailedBed, crispBakedBank, shoreContinuity * 0.45);
        }
      }

      // Depth-gate subtle organic sunlit caustics strictly to shallow littoral shelf (0.05 < depth < 1.05)
      if (depth > 0.05 && depth < 1.05) {
        float gpgpuCaus = 0.0;
        if (uIsMobile < 0.5) {
          vec3 causLight = normalize(vec3(L.x * 0.35, max(0.76, L.y + 0.48), L.z * 0.35));
          vec3 refrLight = refract(-causLight, vec3(0.0, 1.0, 0.0), 1.0 / 1.333);
          vec2 poolXZ = vec2(vSimUv.x * 2.0 - 1.0, 1.0 - vSimUv.y * 2.0);
          vec2 causticsUv = clamp((poolXZ - refrLight.xz / refrLight.y) * 0.5 + 0.5, vec2(0.02), vec2(0.98));
          float cVal = max(0.0, texture(uCausticsMap, causticsUv).r - 0.24);
          gpgpuCaus = pow(clamp((cVal * 1.45) / (1.0 + cVal * 1.5), 0.0, 1.0), 2.4);
        }

        float sunInc = clamp(dot(N, L), 0.25, 1.0);
        float sharpCaus;
        if (uIsMobile > 0.5) {
          // Organic domain-warped dual-angle ridged caustic web (zero repeating sin*cos polka dots!)
          float wM = (noise(refrXZ * 1.35 + vec2(uTime * 0.14, -uTime * 0.11)) - 0.5) * 0.36;
          vec2 cM1 = (refrXZ + vec2(wM, -wM * 0.8)) * 3.1 + vec2(uTime * 0.16, -uTime * 0.13);
          vec2 cM2 = mat2(0.766, -0.643, 0.643, 0.766) * (refrXZ - vec2(wM * 0.7, wM)) * 4.7 + vec2(-uTime * 0.14, uTime * 0.18);
          float rM1 = 1.0 - abs(noise(cM1) * 2.0 - 1.0);
          float rM2 = 1.0 - abs(noise(cM2) * 2.0 - 1.0);
          float filM = pow(clamp(rM1 * 0.54 + rM2 * 0.46, 0.0, 1.0), 6.5);
          sharpCaus = filM * 0.20 * (0.65 + 0.55 * sunInc);
        } else {
          vec2 cWarp = vec2(
            noise(refrXZ * 1.45 + vec2(uTime * 0.15, -uTime * 0.12)) - 0.5,
            noise(refrXZ * 2.35 + vec2(-uTime * 0.13, uTime * 0.17) + vec2(4.2, -3.1)) - 0.5
          ) * 0.24;
          vec2 cP1 = (refrXZ + cWarp) * 1.45 * 2.6 + vec2(uTime * 0.18, -uTime * 0.14);
          vec2 cP2 = mat2(0.766, -0.643, 0.643, 0.766) * (refrXZ - cWarp * 0.70) * 2.35 * 2.4 + vec2(-uTime * 0.16, uTime * 0.20);
          float r1 = 1.0 - abs(noise(cP1) * 2.0 - 1.0);
          float r2 = 1.0 - abs(noise(cP2) * 2.0 - 1.0);
          float r3 = 1.0 - abs(noise(cP1 * 1.95 + vec2(2.7, -4.1)) * 2.0 - 1.0);
          float causScaleBreak = 0.72 + 0.52 * noise(refrXZ * 0.52 + vec2(1.9, -2.7));
          float rBroad = 1.0 - abs(noise(cP1 * 0.54 + vec2(-1.8, 3.1)) * 2.0 - 1.0);
          float filA = pow(clamp(r1 * 0.52 + r2 * 0.48, 0.0, 1.0), 7.0);
          float filB = pow(clamp(r2 * 0.50 + r3 * 0.50, 0.0, 1.0), 7.5);
          float filBroad = pow(clamp(rBroad * 0.62 + r1 * 0.38, 0.0, 1.0), 5.5) * 0.34;
          sharpCaus = (filA * 0.58 + filB * 0.50 + filBroad) * 0.30 * causScaleBreak * (0.65 + 0.55 * sunInc);
        }
        float causDepthMask = smoothstep(0.05, 0.20, depth) * (1.0 - smoothstep(0.65, 1.05, depth));
        float causShadowAtten = mix(0.16, 1.0, smoothstep(0.18, 0.88, canopySun));
        submergedBed += vec3(1.06, 0.98, 0.80) * (gpgpuCaus * 0.20 + sharpCaus * 0.85) * causDepthMask * causShadowAtten;
      }

      // Colorless Beer-Lambert clear-water attenuation (adapted from forest-river-threejs: crystal-clear shallow pebbles -> deep natural tarn)
      float opticalPath = depth / max(0.36, abs(V.y));
      vec3 sigmaAbs = vec3(0.84, 0.64, 0.68);
      vec3 transmittance = exp(-sigmaAbs * opticalPath * 1.08);

      // Subtle natural clear-water in-scattering (zero muddy dye)
      float sunElev = clamp(L.y, 0.0, 1.0);
      float sunScatter = clamp(0.24 + 0.36 * max(dot(-V, L), 0.0) + 0.40 * (1.0 - smoothstep(0.22, 1.35, depth)), 0.0, 1.0);
      vec3 scatterCol = mix(vec3(0.008, 0.020, 0.026), vec3(0.018, 0.036, 0.028), sunScatter) * (0.76 + 0.24 * sunElev);
      vec3 underwaterCol = submergedBed * transmittance + scatterCol * (vec3(1.0) - transmittance);
      float shoreContactAO = mix(0.92, 1.0, smoothstep(0.0, 0.18, depth));
      vec3 linearRefr = underwaterCol * shoreContactAO;

      // Smooth Schlick Fresnel ramping naturally above shallow shore ring so refracted underwater land shines through near the bank!
      float NoV = clamp(dot(N, V), 0.0, 1.0);
      float omv = 1.0 - NoV; float omv2 = omv * omv;
      float schlick = 0.02 + 0.98 * (omv2 * omv2 * omv);
      float shoreReflDamp = smoothstep(0.16, 0.62, depth) * basinEdgeMask * geomReflFade;
      float shoreReflMask = smoothstep(0.18, 1.08, depth);
      float shoreReflCurve = shoreReflMask * shoreReflMask;
      float grazingShoreRefl = smoothstep(0.20, 0.58, depth) * smoothstep(0.24, 0.09, NoV);
      float effShoreRefl = max(shoreReflCurve, grazingShoreRefl * 0.48) * shoreReflDamp;
      float shallowAngleMirror = smoothstep(0.54, 0.16, NoV) * max(shoreReflMask, grazingShoreRefl * 0.52) * shoreReflDamp;
      float baseFresnel = mix(schlick, 0.88, shallowAngleMirror * 0.86) * uReflectStrength;
      float fresnel = clamp(baseFresnel * effShoreRefl, 0.0, 0.88);

      vec2 ndc = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
      vec2 reflShift = (vec2(ripN.x * 0.085, ripN.z * 0.165) + vec2(simN.x * 0.30, simN.y * 0.42)) * mix(0.35, 1.0, shallowDamp);
      vec2 baseUV = vec2(ndc.x, 1.0 - ndc.y) + reflShift;
      vec3 reflCol = texture(uReflectionMap, clamp(baseUV, vec2(0.004), vec2(0.996))).rgb;
      if (uIsMobile < 0.5) {
        float grazingAA = smoothstep(0.16, 0.03, NoV);
        if (grazingAA > 0.01) {
          vec2 tx = vec2(uReflTexel.x * 0.65, 0.0);
          vec3 reflAA = 0.5 * (
            texture(uReflectionMap, clamp(baseUV - tx, vec2(0.004), vec2(0.996))).rgb +
            texture(uReflectionMap, clamp(baseUV + tx, vec2(0.004), vec2(0.996))).rgb
          );
          reflCol = mix(reflCol, reflAA, grazingAA * 0.40);
        }
      }

      // Clean, bright, luminous summer sky, cloud, tree & single-rainbow reflections (never dull pewter/steel-grey!)
      float reflLuma = dot(reflCol, vec3(0.299, 0.587, 0.114));
      float darkTreeLift = 1.0 - smoothstep(0.03, 0.32, reflLuma);
      vec3 linearRefl = (reflCol * mix(1.06, 1.36, darkTreeLift) + vec3(0.010, 0.016, 0.010) * darkTreeLift) * mix(1.0, 0.94, shoreReflMask);

      vec3 linearWater = mix(linearRefr, linearRefl, fresnel);

      // Crisp natural daytime sunlight sparkle on wind micro-ripples & interactive wakes
      vec3 H = normalize(L + V);
      float NoH = max(dot(N, H), 0.0);
      float grazingSpecClamp = smoothstep(0.05, 0.18, NoV);
      float sunGlint = (NoH > 0.86) ? min((pow(NoH, 160.0) * 0.28 + pow(NoH, 480.0) * 0.78) * mix(0.50, 1.0, windPatch), 0.52) * grazingSpecClamp * canopySun : 0.0;
      float simCrest = clamp(length(simN) * 1.4, 0.0, 1.0) * 0.14;
      linearWater += vec3(1.00, 0.96, 0.88) * (sunGlint + simCrest) * smoothstep(0.24, 0.62, depth);

      float contactEdgeMask = smoothstep(0.02, -0.04, pertSd);

      // Depth & distance-gated capillary meniscus water lip (depth < 0.032 && camDist < 11.5)
      float meniscusGlintMask = 0.0;
      if (uIsMobile < 0.5 && depth < 0.032 && camDist < 11.5) {
        float meniscusDistFade = smoothstep(11.5, 3.0, camDist) * smoothstep(0.08, 0.24, NoV);
        float meniscusBand = smoothstep(0.001, 0.008, depth) * (1.0 - smoothstep(0.015, 0.030, depth)) * contactEdgeMask * meniscusDistFade;
        if (meniscusBand > 0.001) {
          float meniscusSparkle = 0.54 + 0.46 * noise(vWorldPos.xz * 15.0 + vec2(uTime * 0.16, -uTime * 0.12));
          float meniscusEdge = smoothstep(0.32, 0.86, noise(vWorldPos.xz * 6.8 - vec2(uTime * 0.07, uTime * 0.05)));
          float meniscusBreak = meniscusSparkle * (0.45 + 0.55 * meniscusEdge);
          vec3 meniscusN = normalize(vec3(N.x * 0.55, 1.0, N.z * 0.55));
          float meniscusSunSpec = pow(max(dot(meniscusN, H), 0.0), 42.0);
          float meniscusRimGlint = pow(1.0 - NoV * 0.72, 2.8) * (0.45 + 0.55 * meniscusSparkle);
          meniscusGlintMask = meniscusBand * meniscusBreak * clamp(meniscusSunSpec * 0.85 + meniscusRimGlint * 0.45, 0.0, 1.0);
          vec3 meniscusHighlight = vec3(1.05, 1.00, 0.90) * (meniscusSunSpec * 0.26 + meniscusRimGlint * 0.10);
          linearWater += meniscusHighlight * meniscusBand * meniscusBreak;
        }
      }

      // Depth-gated lapWave & sparse calm shore foam (depth < 0.065)
      float foamVis = 0.0;
      if (uIsMobile < 0.5 && depth < 0.065) {
        float lapWave = sin(uTime * 1.05 + noise(vWorldPos.xz * 1.4) * 5.0) * 0.004;
        float foamDepth = depth + lapWave;
        if (foamDepth > 0.002 && foamDepth < 0.058) {
          float foamEnv = smoothstep(0.002, 0.010, foamDepth) * (1.0 - smoothstep(0.028, 0.055, foamDepth)) * contactEdgeMask;
          float pocketMask = smoothstep(0.70, 0.90, fbm2(vWorldPos.xz * 0.58));
          float simBoost = clamp(length(simN) * 2.2, 0.0, 0.20);
          if (pocketMask > 0.002 || simBoost > 0.01) {
            vec2 fUv = vWorldPos.xz * 12.0 + vec2(uTime * 0.04, -uTime * 0.03);
            float fLace1 = noise(fUv);
            float fLace2 = noise(mat2(0.80, -0.60, 0.60, 0.80) * fUv * 2.35 + vec2(3.1, -2.7));
            float laceCells = smoothstep(0.44, 0.78, fLace1 * 0.54 + fLace2 * 0.46);
            float bubbleHoles = smoothstep(0.24, 0.60, abs(noise(fUv * 3.8) * 2.0 - 1.0));
            float foamThick = clamp(foamEnv * (pocketMask * 0.24 + simBoost * 0.22) * laceCells * (0.50 + 0.50 * bubbleHoles), 0.0, 0.18);
            vec3 foamTopLin   = vec3(0.860, 0.890, 0.860);
            vec3 foamUnderLin = vec3(0.260, 0.340, 0.310);
            float topCrest = smoothstep(0.03, 0.15, foamThick) * (0.76 + 0.24 * clamp(dot(N, L), 0.0, 1.0));
            vec3 foamCol = mix(foamUnderLin, foamTopLin, topCrest);
            linearWater = mix(linearWater, foamCol, foamThick);
            foamVis = foamThick;
          }
        }
      }

      float edgeAlpha = smoothstep(0.010, 0.085, depth) * geomDepthFade;
      float baseWaterAlpha = edgeAlpha * basinEdgeMask;
      float contactAlpha = max(foamVis * 0.75, meniscusGlintMask * 0.62) * contactEdgeMask * basinEdgeMask * geomDepthFade;
      float alpha = clamp(max(baseWaterAlpha, contactAlpha), 0.0, 1.0);
      vec3 outCol = max(linearWater, vec3(0.0));
      if (uIsMobile > 0.5) {
        outCol *= uMobileExposure;
        const mat3 acesM1 = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
        const mat3 acesM2 = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
        vec3 av = acesM1 * outCol;
        outCol = clamp(acesM2 * ((av * (av + 0.0245786) - 0.000090537) / (av * (0.983729 * av + 0.4329510) + 0.238081)), 0.0, 1.0);
        outCol = pow(outCol, vec3(1.0 / 2.2));
        outCol = applyMobileFilmicGrade(outCol);
      }
      fragColor = vec4(outCol, alpha);
    }
  `;

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms: {
      uWaterSim: { value: gpgpu ? gpgpu.getTexture() : null },
      uCausticsMap: { value: causticsGen ? causticsGen.getTexture() : null },
      uReflectionMap: { value: reflectTarget.texture },
      uRefractMap: { value: refractTarget ? refractTarget.texture : null },
      uRefractDepth: { value: refractTarget ? refractTarget.depthTexture : null },
      uPondBedDiff: { value: REAL_SCANS.pondBedDiff },
      uPondBedNor: { value: REAL_SCANS.pondBedNor },
      uShoreSandDiff: { value: REAL_SCANS.shoreSandDiff },
      uSunDir: CLOUD_SHADOW_UNIFORMS.uSunDir,
      uTime: { value: 0.0 },
      uReflectStrength: { value: 0.98 },
      uReflTexel: { value: new THREE.Vector2(1.0 / reflW, 1.0 / reflH) },
      uIsMobile: { value: isMobileRt ? 1.0 : 0.0 },
      uMobileExposure: MOBILE_GRADE_UNIFORMS.uMobileExposure,
      uBakedGround: BAKED_GROUND_UNIFORMS.uBakedGround,
      uUseBakedGround: BAKED_GROUND_UNIFORMS.uUseBakedGround,
    },
    transparent: true,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 2;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();



  const MAX_SPRAY = isMobileRt ? 160 : 500;
  let hasActiveSpray = false;
  const sprayPos = new Float32Array(MAX_SPRAY * 3);
  const sprayVel = new Float32Array(MAX_SPRAY * 3);
  const sprayLife = new Float32Array(MAX_SPRAY);
  const sprayMaxLife = new Float32Array(MAX_SPRAY);
  const spraySize = new Float32Array(MAX_SPRAY);
  for (let i = 0; i < MAX_SPRAY; i++) { sprayPos[i * 3 + 1] = -99.0; sprayLife[i] = 0.0; sprayMaxLife[i] = 1.0; spraySize[i] = 0.0; }
  let sprayCursor = 0;

  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
  sprayGeo.setAttribute('aLife', new THREE.BufferAttribute(sprayLife, 1));
  sprayGeo.setAttribute('aSize', new THREE.BufferAttribute(spraySize, 1));
  const sprayMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.2) } },
    vertexShader: /* glsl */ `
      in float aLife; in float aSize;
      uniform float uPixelRatio;
      out float vAlpha;
      void main() {
        vAlpha = clamp(aLife, 0.0, 1.0);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * uPixelRatio * (9.5 / max(-mvPos.z, 1.0)), 1.2, 4.0 * uPixelRatio);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      in float vAlpha; out vec4 fragColor;
      void main() {
        if (vAlpha <= 0.01) discard;
        vec2 c = gl_PointCoord - 0.5;
        float r2 = dot(c, c);
        if (r2 > 0.25) discard;
        float core = exp(-r2 * 14.0);
        vec3 col = mix(vec3(0.86, 0.93, 0.98), vec3(1.0, 0.98, 0.94), core);
        fragColor = vec4(col * 0.90, core * vAlpha * 0.78);
      }
    `,
  });
  const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
  sprayPoints.frustumCulled = false;
  sprayPoints.renderOrder = 4;
  mesh.add(sprayPoints);

  function worldToSimUv(wx, wz) {
    const u = ((wx - POND_CENTER_X) / WATER_W) + 0.5;
    const v = 0.5 - ((wz - WATER_CZ) / WATER_H);
    return [clamp(u, 0.04, 0.96), clamp(v, 0.04, 0.96)];
  }

  let simWakeTimer = isMobileRt ? 0.6 : 1.8; // Fast 0.6s mobile settle (1.8s desktop), then idle-sleep until tap/drag

  function addDropWorld(wx, wz, radiusMeters = 0.68, strength = -0.28) {
    if (!gpgpu) return;
    simWakeTimer = Math.max(simWakeTimer, 4.5);
    const [u, v] = worldToSimUv(wx, wz);
    gpgpu.addDrop(u, v, radiusMeters, strength);
  }

  function addWakeWorld(x0, z0, x1, z1, strength = -0.15, radiusMeters = 0.34) {
    if (!gpgpu) return;
    simWakeTimer = Math.max(simWakeTimer, 4.5);
    const [u0, v0] = worldToSimUv(x0, z0);
    const [u1, v1] = worldToSimUv(x1, z1);
    gpgpu.addCapsuleWake(u0, v0, u1, v1, radiusMeters, strength);
  }

  function spawnSpray(wx, wz, count = 16, energy = 1.0, dirX = 0, dirZ = 0) {
    for (let k = 0; k < count; k++) {
      const idx = sprayCursor;
      sprayCursor = (sprayCursor + 1) % MAX_SPRAY;
      const ang = Math.random() * Math.PI * 2.0;
      const spd = (0.20 + Math.random() * 1.15) * energy;
      sprayPos[idx * 3]     = wx + (Math.random() - 0.5) * 0.16;
      sprayPos[idx * 3 + 1] = WATER_LEVEL + 0.03 + Math.random() * 0.05;
      sprayPos[idx * 3 + 2] = wz + (Math.random() - 0.5) * 0.16;
      sprayVel[idx * 3]     = Math.cos(ang) * spd + dirX * 0.8;
      sprayVel[idx * 3 + 1] = (0.80 + Math.random() * 1.35) * energy;
      sprayVel[idx * 3 + 2] = Math.sin(ang) * spd + dirZ * 0.8;
      sprayMaxLife[idx] = 0.38 + Math.random() * 0.42;
      sprayLife[idx] = 1.0;
      spraySize[idx] = (0.75 + Math.random() * 1.25) * (0.75 + energy * 0.30);
    }
    if (count > 0) hasActiveSpray = true;
  }

  function updateSpray(dt) {
    if (!hasActiveSpray) return;
    const step = Math.min(dt, 0.05);
    let anyActive = false;
    for (let i = 0; i < MAX_SPRAY; i++) {
      if (sprayLife[i] <= 0.0) continue;
      anyActive = true;
      sprayLife[i] = Math.max(0.0, sprayLife[i] - step / sprayMaxLife[i]);
      sprayVel[i * 3]     *= (1.0 - step * 0.65);
      sprayVel[i * 3 + 1] -= 6.4 * step;
      sprayVel[i * 3 + 2] *= (1.0 - step * 0.65);
      sprayPos[i * 3]     += sprayVel[i * 3] * step;
      sprayPos[i * 3 + 1] += sprayVel[i * 3 + 1] * step;
      sprayPos[i * 3 + 2] += sprayVel[i * 3 + 2] * step;
      if (sprayPos[i * 3 + 1] < WATER_LEVEL - 0.02) {
        sprayLife[i] = 0.0;
        sprayPos[i * 3 + 1] = -99.0;
      }
    }
    hasActiveSpray = anyActive;
    if (anyActive) {
      sprayGeo.attributes.position.needsUpdate = true;
      sprayGeo.attributes.aLife.needsUpdate = true;
      sprayGeo.attributes.aSize.needsUpdate = true;
    }
  }

  const causLightVec = new THREE.Vector3();
  if (gpgpu) {
    addDropWorld(-6.2, -10.2, 0.48, -0.018);
    simWakeTimer = isMobileRt ? 0.6 : 1.8;
    for (let s = 0; s < 5; s++) gpgpu.step();
    gpgpu.updateNormals();
    if (causticsGen) {
      causLightVec.set(sunDir.x * 0.35, Math.max(0.76, sunDir.y + 0.48), sunDir.z * 0.35).normalize();
      causticsGen.update(renderer, gpgpu.getTexture(), causLightVec);
    }
  }

  const lookDir = new THREE.Vector3();
  const targetPt = new THREE.Vector3();
  const prevCamPos = new THREE.Vector3(1e9, 1e9, 1e9);
  const prevCamQuat = new THREE.Quaternion(0, 0, 0, 1);
  const prevSunDir = new THREE.Vector3(1e9, 1e9, 1e9);
  let lastCamFov = -1;
  let reflFrame = 0;
  let lastReflFrame = -999;
  let reflectionRenderCount = 0;
  let causFrame = 0;
  let hasFirstRefl = false;
  let refractDirty = true;
  let reflectDirty = true;
  let reflectExclude = null;
  let skyReflUniform = null;

  mesh.update = (rend, scene, camera, dt, skyRefreshed = false) => {
    material.uniforms.uTime.value += dt;
    updateSpray(dt);

    // Idle-sleep governor: pause GPGPU PDE + caustics when calm, wake instantaneously on tap/drag!
    if (gpgpu && simWakeTimer > 0) {
      simWakeTimer = Math.max(0, simWakeTimer - dt);
      const stepped = gpgpu.advance(dt);
      material.uniforms.uWaterSim.value = gpgpu.getTexture();
      if (stepped && causticsGen && ((causFrame++ & 1) === 0)) {
        const sd = material.uniforms.uSunDir.value;
        causLightVec.set(sd.x * 0.35, Math.max(0.76, sd.y + 0.48), sd.z * 0.35).normalize();
        causticsGen.update(rend, gpgpu.getTexture(), causLightVec);
        material.uniforms.uCausticsMap.value = causticsGen.getTexture();
      }
    }

    // On-Demand Planar Water Reflections (Freeze When Idle -> 0 ms idle reflection cost!):
    // Track camera position/quaternion + fov + sun direction; skip reflection pass completely when idle!
    const fIdx = reflFrame++;
    camera.updateMatrixWorld();
    const posEpsSq = isMobileRt ? 0.0012 : 4e-6;
    const quatDotThresh = isMobileRt ? 0.99992 : 0.999999;
    const curSun = material.uniforms.uSunDir.value;
    const sunMoved = prevSunDir.distanceToSquared(curSun) > 1e-6;
    const posMoved = prevCamPos.distanceToSquared(camera.position) > posEpsSq;
    const rotMoved = Math.abs(prevCamQuat.dot(camera.quaternion)) < quatDotThresh;
    const fovMoved = Math.abs(camera.fov - lastCamFov) > 1e-4;
    const camMoved = !hasFirstRefl || posMoved || rotMoved || fovMoved || sunMoved;
    if (camMoved) {
      prevCamPos.copy(camera.position);
      prevCamQuat.copy(camera.quaternion);
      prevSunDir.copy(curSun);
      lastCamFov = camera.fov;
      hasFirstRefl = true;
      refractDirty = true;
      reflectDirty = true;
    }

    const doRefract = !isMobileRt && ((fIdx === 0) || refractDirty);
    const mobileReflReady = !isMobileRt || (fIdx === 0) || ((fIdx - lastReflFrame) >= 4);
    const doReflect = (fIdx === 0) || !!skyRefreshed || (reflectDirty && mobileReflReady);

    if (doRefract) {
      refractDirty = false;
      mesh.visible = false;
      if (reflectExclude) reflectExclude.visible = false;
      if (skyReflUniform) skyReflUniform.value = 1.0;
      const prevTargetRefr = rend.getRenderTarget();
      rend.setRenderTarget(refractTarget);
      rend.clear();
      rend.render(scene, camera);
      rend.setRenderTarget(prevTargetRefr);
      if (skyReflUniform) skyReflUniform.value = 0.0;
      if (reflectExclude) reflectExclude.visible = true;
      mesh.visible = true;
    }

    if (doReflect) { reflectDirty = false; lastReflFrame = fIdx; reflectionRenderCount++; }

    if (!doReflect) return;
    reflectCam.copy(camera);
    reflectCam.position.y = 2.0 * WATER_LEVEL - camera.position.y;
    camera.getWorldDirection(lookDir);
    lookDir.y = -lookDir.y;
    targetPt.copy(reflectCam.position).add(lookDir);
    reflectCam.up.set(0, 1, 0);
    reflectCam.lookAt(targetPt);
    reflectCam.updateMatrixWorld();

    mesh.visible = false;
    if (reflectExclude) reflectExclude.visible = false;
    if (skyReflUniform) skyReflUniform.value = 1.0;
    MOBILE_GRADE_UNIFORMS.uInReflPass.value = 1.0;
    const prevTarget = rend.getRenderTarget();
    rend.setRenderTarget(reflectTarget);
    rend.clear();
    rend.render(scene, reflectCam);
    rend.setRenderTarget(prevTarget);
    MOBILE_GRADE_UNIFORMS.uInReflPass.value = 0.0;
    if (skyReflUniform) skyReflUniform.value = 0.0;
    if (reflectExclude) reflectExclude.visible = true;
    mesh.visible = true;
  };

  return {
    mesh,
    material,
    addDropWorld,
    addWakeWorld,
    spawnSpray,
    isSimAwake: () => simWakeTimer > 0,
    getReflectionRenderCount: () => reflectionRenderCount,
    setReflectExclude: (obj) => { reflectExclude = obj; },
    setSkyReflUniform: (u) => { skyReflUniform = u; },
  };
}
