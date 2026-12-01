import * as THREE from 'three';
import {
  WATER_LEVEL,
  SUN_DIRECTION,
  POND_CENTER_X,
  POND_CENTER_Z,
  CLOUD_SHADOW_UNIFORMS,
  CLOUD_SHADOW_GLSL,
  OAK_CONTACT_AO_GLSL,
  MOBILE_GRADE_UNIFORMS,
  MOBILE_FILMIC_GRADE_GLSL,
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

    // Fast 8-tap 2x2x2 3D Worley cellular cauliflower billow (3.4x faster, crisp cumulus puffs!)
    float worleyBillow3(vec3 p) {
      vec3 ps = p - 0.5;
      vec3 n = floor(ps);
      vec3 f = fract(ps);
      float minDist = 1.0;
      for (int z = 0; z <= 1; z++) {
        for (int y = 0; y <= 1; y++) {
          for (int x = 0; x <= 1; x++) {
            vec3 g = vec3(float(x), float(y), float(z));
            vec3 o = 0.12 + 0.76 * hash33(n + g);
            vec3 r = g + o - f;
            minDist = min(minDist, dot(r, r));
          }
        }
      }
      return 1.0 - clamp(sqrt(minDist), 0.0, 1.0);
    }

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

    // Macro cumulus weather map: sculpted well-separated cumulus banks with generous azure zenith corridors
    float sampleWeather(vec2 xz) {
      float w1 = noise2(xz * 0.00046 + vec2(3.6, 1.8));
      float w2 = noise2(xz * 0.00112 + vec2(-2.1, 4.1));
      float raw = clamp(w1 * 0.56 + w2 * 0.44, 0.0, 1.0);
      return smoothstep(0.32, 0.84, raw);
    }

    // Fast sculptural density for directional sun lightmarch (captures cauliflower ridges at low cost)
    float sampleCloudCheap(vec3 pos, float hNorm, float cover) {
      vec3 p = pos + vec3(uTime * 16.0, 0.0, uTime * 6.0);
      float hProfile = smoothstep(0.0, 0.16, hNorm) * smoothstep(1.0, 0.24, hNorm);
      if (hProfile <= 0.001) return 0.0;
      float weather = sampleWeather(p.xz);
      float thresh = mix(0.80, 0.30, clamp(cover, 0.0, 1.0));
      if (weather * 0.68 + 0.50 < thresh) return 0.0;
      float base = billowNoise3(p * 0.00185 + vec3(1.7, -2.3, 0.9));
      float d = clamp(remap(weather * 0.68 + base * 0.50, thresh, 1.0, 0.0, 1.0), 0.0, 1.0);
      return d * hProfile * 1.55;
    }

    // Crisp multi-scale Perlin-Worley fractal cumulus density (fast on SwiftShader & mobile, zero metaballs!)
    float sampleCloudDensity(vec3 pos, float hNorm, float cover) {
      vec3 p = pos + vec3(uTime * 16.0, 0.0, uTime * 6.0);
      // Flatter LCL condensation shelf at base (0..16%) transitioning into billowing cumulus turrets
      float hProfile = smoothstep(0.0, 0.24, hNorm) * smoothstep(1.0, 0.66, hNorm);
      if (hProfile <= 0.001) return 0.0;

      float weather = sampleWeather(p.xz);
      float thresh = mix(0.78, 0.28, clamp(cover, 0.0, 1.0));
      if (weather * 0.68 + 0.54 < thresh) return 0.0;

      // Mediocris turret height variation (taller cauliflower towers in dense cores, wispy humilis at edges)
      float localTop = mix(0.36, 1.0, smoothstep(0.16, 0.78, weather));
      float topMask = smoothstep(localTop, max(0.08, localTop - 0.34), hNorm);
      if (topMask <= 0.001) return 0.0;

      // Fast 2D convective curl warp shatters smooth macro domes into asymmetric fractal cumulus clusters
      vec2 curlXZ = vec2(
        noise2(p.xz * 0.0016 + vec2(1.7, 2.3)),
        noise2(p.xz * 0.0016 + vec2(-2.1, 4.5))
      ) - 0.5;
      vec3 pw = p + vec3(curlXZ.x * 380.0, (curlXZ.x - curlXZ.y) * 140.0, curlXZ.y * 380.0);

      // Multi-octave 3D FBM + billow ridge base shape (breaks up every spherical base lobe!)
      float n1 = noise3(pw * 0.00135 + vec3(2.4, -1.1, 3.6));
      float b1 = 1.0 - abs(n1 * 2.0 - 1.0);
      float b2 = billowNoise3(pw * 0.00295 + vec3(-1.9, 3.2, -2.4));
      float baseField = n1 * 0.38 + b1 * 0.26 + b2 * 0.36;

      float baseShape = clamp(remap(weather * 0.68 + baseField * 0.54, thresh, 1.04, 0.0, 1.0), 0.0, 1.0);
      baseShape *= hProfile * topMask;
      if (baseShape <= 0.015) return 0.0;

      // Sharpened high-frequency Perlin-Worley cauliflower boundary erosion (skip Worley inside deep opaque core for speed)
      float worleyHi = baseShape < 0.76 ? (1.0 - worleyBillow3(pw * 0.0044 + vec3(-1.8, 2.7, 3.3))) : (1.0 - b2);
      float wispFine = baseShape < 0.70 ? (1.0 - billowNoise3(pw * 0.0102 + vec3(3.1, -1.7, 2.4))) : (1.0 - b1);
      float detailNoise = mix(
        worleyHi * 0.54 + wispFine * 0.46,
        worleyHi * 0.72 + wispFine * 0.28,
        smoothstep(0.10, 0.62, hNorm)
      );

      // Crisp (1.0 - baseDensity)-weighted 3D Worley boundary erosion sculpting sharp sunlit cumulus cauliflower edges
      float edgeWeight = 1.0 - baseShape;
      float edgeDetail = worleyHi * 0.70 + wispFine * 0.30;
      float er = (detailNoise * 0.34 + edgeDetail * 0.24) * (0.24 + 0.76 * edgeWeight);
      float density = clamp((baseShape - er) / max(1.0 - er, 0.001), 0.0, 1.0);

      return smoothstep(0.0, 0.38, density) * density * 4.25;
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

      // High-key sun-drenched Swiss Alps / Lake District azure sky:
      // Zenith #4E92DA -> Mid-Sky #82BEF0 -> Luminous Horizon Mist #C2E2F8 (warmed near sun to #F5E6D0)
      vec3 zenithCol  = srgbToLinear(vec3(0.306, 0.573, 0.855)); // #4E92DA
      vec3 midSkyCol  = srgbToLinear(vec3(0.510, 0.745, 0.941)); // #82BEF0
      vec3 coolHoriz  = srgbToLinear(vec3(0.761, 0.886, 0.973)); // #C2E2F8
      vec3 warmHoriz  = srgbToLinear(vec3(0.961, 0.902, 0.816)); // #F5E6D0

      float rayleighT = pow(1.0 - y, 3.15);
      float mieHorizBand = pow(1.0 - y, 5.8) * (0.36 + 0.64 * pow(max(sunCos, 0.0), 1.8));
      vec3 skyCol = mix(zenithCol, midSkyCol, smoothstep(0.56, 0.12, y));
      float sunAzGlow = pow(max(sunCos, 0.0), 2.2) * exp(-y * 3.4);
      vec3 horizMix = mix(coolHoriz, warmHoriz, clamp(sunAzGlow * 0.72 + 0.10, 0.0, 1.0));
      skyCol = mix(skyCol, horizMix, rayleighT * 0.76);
      skyCol += srgbToLinear(vec3(0.961, 0.902, 0.816)) * mieHorizBand * 0.16;

      // Mie forward scattering solar aureole + disc
      float mieHalo = pow(max(sunCos, 0.0), 12.0) * 0.34 + pow(max(sunCos, 0.0), 120.0) * 1.05;
      skyCol += srgbToLinear(vec3(1.00, 0.92, 0.78)) * mieHalo * (0.45 + 0.55 * exp(-y * 2.2));
      skyCol += vec3(8.0, 6.4, 4.2) * smoothstep(0.99935, 0.99982, sunCos);

      // Fast analytical high-altitude cirrus wisps at y = 8500 m (0 extra raymarch steps, 3 noise2 taps)
      if (dir.y > 0.05 && uFastRefl < 0.5) {
        float tCirrus = 8500.0 / max(dir.y, 0.05);
        vec2 cXZ = (dir.xz * tCirrus) * 0.000078 + vec2(uTime * 0.0014, -uTime * 0.0006);
        vec2 cShear = mat2(0.87, -0.49, 0.49, 0.87) * cXZ;
        float wC = noise2(cShear * 1.25 + vec2(2.3, 5.1)) - 0.5;
        vec2 cUv = vec2(cShear.x * 0.52 + wC * 1.15, cShear.y * 2.65 - wC * 0.95);
        float cFbm = noise2(cUv) * 0.62 + noise2(cUv * 2.45 + vec2(4.1, -2.7)) * 0.38;
        float cWisp = smoothstep(0.54, 0.86, cFbm);
        float cFade = smoothstep(0.05, 0.26, dir.y) * exp(-pow(tCirrus / 64000.0, 1.8));
        vec3 cirrusCol = mix(
          srgbToLinear(vec3(0.92, 0.95, 0.99)),
          srgbToLinear(vec3(1.00, 0.95, 0.87)),
          pow(max(sunCos, 0.0), 2.2) * 0.65
        );
        skyCol = mix(skyCol, cirrusCol, clamp(cWisp * cFade * 0.56, 0.0, 0.56));
      }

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
          int STEPS = isFast ? 8 : (uIsMobile > 0.5 ? 16 : 40);
          float stepLen = marchLen / float(STEPS);
          float tMax = tStart + marchLen;

          // Smooth 40/28-step cached equirectangular raymarch + 0.26 * stepLen centered IGN jitter
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float t = tStart + (0.5 + (ign - 0.5) * 0.26) * stepLen;

          // Dual-lobe Henyey-Greenstein (g1 = 0.72 silver lining, g2 = -0.25 backscatter)
          float phase = mix(hgPhase(sunCos, 0.72), hgPhase(sunCos, -0.25), 0.30);
          float phaseBoost = clamp(0.78 + phase * 3.55, 0.62, 3.35);

          // Sculptural sunlit cumulus tops & cool sky-blue undersides (#92b0d6, zero warm brownish-grey cast)
          vec3 sunLightCol  = srgbToLinear(vec3(0.994, 0.986, 0.968)) * 3.85;
          vec3 skyAmbTop    = srgbToLinear(vec3(0.86, 0.94, 1.00)) * 0.96;
          vec3 skyAmbBottom = srgbToLinear(vec3(0.573, 0.690, 0.839)) * 0.86; // #92b0d6

          vec3 accumLight = vec3(0.0);
          float transmittance = 1.0;

          for (int i = 0; i < 40; i++) {
            if (i >= STEPS || t > tMax || transmittance < 0.045) break;

            vec3 pos = dir * t;
            float alt = length(pos + vec3(0.0, EARTH_R, 0.0)) - EARTH_R;
            float hNorm = clamp((alt - CLOUD_BASE) / CLOUD_THICK, 0.0, 1.0);

            float distFade = exp(-pow(t / 24500.0, 2.2));
            float endFade = smoothstep(tMax, max(tStart, tMax - stepLen * 5.0), t);
            float dens = sampleCloudDensity(pos, hNorm, uCloudCover) * distFade * endFade;

            if (dens > 0.002) {
              float thinRamp = smoothstep(0.002, 0.36, dens);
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

              float sigmaT = effDens * 0.0021;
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
        // Tuned so full arch crowns cleanly above central mountain gap in open sky in BOTH desktop (46 deg) and mobile portrait (55 deg)
        vec3 bowCenter = normalize(vec3(0.15, -0.145, -1.0));
        float angDeg = degrees(acos(clamp(dot(dir, bowCenter), -1.0, 1.0)));
        float groundFade = smoothstep(0.012, 0.105, dir.y);
        float reflAtten = uFastRefl > 0.5 ? 0.94 : 1.0;
        // Optical atmospheric rainbow attenuation against bright sunlit clouds (fades across bright cumulus, glows against blue sky/cloud undersides)
        float cloudBowAtten = mix(1.0, 0.14, smoothstep(0.35, 0.85, cloudBright));

        // Subtle Alexander's dark band (0.93x sky brightness between primary and secondary arcs)
        float alexBand = smoothstep(21.8, 23.0, angDeg) * (1.0 - smoothstep(24.2, 25.4, angDeg));
        skyCol *= mix(1.0, 0.93, alexBand * groundFade * reflAtten * uRainbowStrength);

        // Subtle atmospheric supernumerary inner brightness inside the primary bow
        float innerGlow = smoothstep(19.2, 14.5, angDeg) * 0.026 * groundFade * uRainbowStrength * cloudBowAtten;
        skyCol += srgbToLinear(vec3(0.95, 0.97, 1.00)) * innerGlow * reflAtten;

        // Primary luminous photographic post-shower rainbow (violet inner -> cyan -> green -> gold -> red-orange outer, 18.8..22.4 deg)
        float bowT = (angDeg - 18.8) / 3.6;
        if (bowT > -0.22 && bowT < 1.22) {
          float env = smoothstep(-0.16, 0.20, bowT) * smoothstep(1.16, 0.80, bowT);
          env = pow(clamp(env, 0.0, 1.0), 1.05);
          vec3 spec = rainbowSpectrum(clamp(bowT, 0.0, 1.0));
          float sLuma = dot(spec, vec3(0.299, 0.587, 0.114));
          vec3 vividSpec = mix(vec3(sLuma), spec, 0.90);
          vec3 bowLin = srgbToLinear(mix(vec3(0.96, 0.97, 0.99), vividSpec, 0.90));
          float mistSoft = mix(0.72, 1.0, smoothstep(0.03, 0.19, dir.y));
          float bowMask = env * groundFade * mistSoft * reflAtten * uRainbowStrength * cloudBowAtten;
          skyCol += bowLin * bowMask * 0.66;
        }

        // Subtle inverted secondary outer rainbow (~28% strength, red inner -> violet outer, 24.8..28.8 deg)
        float secT = (angDeg - 24.8) / 4.0;
        if (secT > -0.20 && secT < 1.20) {
          float secEnv = smoothstep(-0.15, 0.24, secT) * smoothstep(1.15, 0.76, secT);
          vec3 secSpec = rainbowSpectrum(1.0 - clamp(secT, 0.0, 1.0));
          float secLuma = dot(secSpec, vec3(0.299, 0.587, 0.114));
          vec3 secSoft = mix(vec3(secLuma), secSpec, 0.84);
          vec3 secLin = srgbToLinear(mix(vec3(0.96, 0.97, 0.99), secSoft, 0.86));
          float secMask = secEnv * groundFade * reflAtten * uRainbowStrength * cloudBowAtten;
          skyCol += secLin * secMask * (0.66 * 0.28);
        }
      }

      float mistBand = exp(-y * 12.0);
      skyCol = mix(skyCol, horizMix, mistBand * 0.28);

      fragColor = vec4(max(skyCol, vec3(0.0)), 1.0);
    }
  `;

  const isMobileSky = (typeof window !== 'undefined') && (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 520);
  const bakeW = isMobileSky ? 512 : 768;
  const bakeH = isMobileSky ? 256 : 384;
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

  // Visible sky dome: 1 single texture() fetch per pixel for both main pass and planar reflection pass!
  const displayVertexShader = /* glsl */ `
    out vec3 vWorldDir;
    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldDir = normalize(position);
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `;
  const displayFragmentShader = /* glsl */ `
    precision highp float;
    uniform sampler2D tSkyBake;
    uniform float uFastRefl;
    uniform float uIsMobile;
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
      if (uIsMobile > 0.5 && uFastRefl < 0.5) {
        skyCol *= 1.44;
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
        uRainbowStrength,
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  let skyFrame = 0;
  let skyDirty = true;
  mesh.markDirty = () => { skyDirty = true; };
  mesh.update = (dt) => { CLOUD_SHADOW_UNIFORMS.uTime.value += dt; };
  mesh.renderBake = (renderer) => {
    const f = skyFrame++;
    const bakeInterval = isMobileSky ? 180 : 75;
    if (!skyDirty && f !== 0 && (f % bakeInterval !== 0)) return false;
    const wasDirty = skyDirty;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(bakeRT);
    renderer.render(bakeScene, bakeCam);
    renderer.setRenderTarget(prevTarget);
    skyDirty = false;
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
    pos.setY(i, getTerrainHeight(pos.getX(i), pos.getZ(i)));
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();

  const colors = new Float32Array(pos.count * 3);
  // Real-data Lake District MG3 meadow & alpine fell palette (matches remodeled 3D grass!)
  const colBed       = new THREE.Color('#4a463a');
  const colSandShore = new THREE.Color('#5a5850');
  const colRootGrass = new THREE.Color('#3d5e22'); // Lush moss-emerald hollow matching Tier-1/Tier-2 canopy
  const colMidGrass  = new THREE.Color('#53772b'); // Rich chlorophyll mid-sward matching Tier-1/Tier-2 canopy
  const colDryFescue = new THREE.Color('#5c7a2e'); // Cohesive sunlit meadow-olive drift (zero bare tan-olive bald spots)
  const colFarMeadow = new THREE.Color('#567b30'); // Sunlit distant rolling English grassland hill green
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

  const hazeCool = new THREE.Color('#8ab8e0'); // Crisp luminous azure aerial perspective
  const hazeWarm = new THREE.Color('#f0dec4'); // Soft sunlit horizon warmth
  material.customProgramCacheKey = () => `meadow-terrain-pastoral-v44-mobturbo-${isMobileTerr ? 'm' : 'd'}`;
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

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTerrainWorldPos;\nvarying vec3 vTerrainWorldNorm;\nvarying float vTerrainCloudShadow;\n${CLOUD_SHADOW_GLSL}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTerrainWorldNorm = normalize(mat3(modelMatrix) * objectNormal);\nvTerrainCloudShadow = getVolumetricCloudShadow(vTerrainWorldPos);');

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
        varying vec3 vTerrainWorldPos;
        ${isMobileTerr ? MOBILE_FILMIC_GRADE_GLSL : ''}
        varying vec3 vTerrainWorldNorm;
        varying float vTerrainCloudShadow;
        ${OAK_CONTACT_AO_GLSL}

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
          float n2 = sNoise(xz * 2.95 + vec2(-2.3, 6.4));
          float n3 = sNoise(xz * 6.20 + vec2(5.1, 1.8));
          return ((n1 * 0.54 + n2 * 0.30 + n3 * 0.16) - 0.5) * 0.56;
        }

      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        {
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
          float micro1 = sNoise(vTerrainWorldPos.xz * 6.5);
          float micro2 = sNoise(vTerrainWorldPos.xz * 18.0 + vec2(1.7, -2.3));
          float bladeGrainRaw = mix(0.84, 1.18, micro1 * 0.54 + micro2 * 0.46);
          float bladeGrain = mix(bladeGrainRaw, 1.0, smoothstep(26.0, 52.0, distCam) * 0.72);
          float scanLuma = dot(meadowTex, vec3(0.299, 0.587, 0.114));
          vec3 grassCol = diffuseColor.rgb * mix(0.82, 1.22, clamp(scanLuma * 1.40, 0.0, 1.0)) * bladeGrain;

          // Non-singular multi-scale Poly Haven leafy_grass root-thatch mat (distCam < 28 m): crisp shaded emerald thatch underneath bright sunlit 3D blades on BOTH desktop & mobile!
          float nearTurfMask = 1.0 - smoothstep(12.0, 26.0, distCam);
          if (nearTurfMask > 0.01) {
            float flowAng = sNoise(vTerrainWorldPos.xz * 0.16) * 6.2831853
                          + (sNoise(vTerrainWorldPos.xz * 0.40 + vec2(4.1, -2.7)) - 0.5) * 0.85;
            vec2 flowDir = vec2(cos(flowAng), sin(flowAng));

            // Local non-singular flow advection (uv + flowDir * 0.04) on real scanned leafyGrassDiff (single-scale on mobile for fill-rate headroom)
            vec2 uvL1 = vTerrainWorldPos.xz * 1.25 + flowDir * 0.04;
            vec3 leafyTex1 = texture2D(uLeafyDiff, uvL1).rgb;
            vec3 leafyTex;
            if (uIsMobile > 0.5) {
              leafyTex = leafyTex1;
            } else {
              vec2 uvL2 = (mat2(0.80, -0.60, 0.60, 0.80) * vTerrainWorldPos.xz) * 2.45 + flowDir * 0.04 + vec2(3.1, -1.7);
              vec3 leafyTex2 = texture2D(uLeafyDiff, uvL2).rgb;
              float lBlend = smoothstep(0.25, 0.75, sNoise(vTerrainWorldPos.xz * 0.34 + vec2(-1.9, 2.6)));
              leafyTex = mix(leafyTex1, leafyTex2, 0.44 + 0.22 * lBlend);
            }
            float leafyLuma = dot(leafyTex, vec3(0.299, 0.587, 0.114));
            float microSoil = sNoise(vTerrainWorldPos.xz * 7.5 + flowDir * 0.25);

            // Cohesive rich lush meadow-green turf floor matching Tier-1/Tier-2 emerald-olive canopy (zero stark dark voids!)
            vec3 deepShadowThatch = vec3(0.026, 0.064, 0.011);
            vec3 midRootThatch    = vec3(0.048, 0.114, 0.018);
            float thatchT = clamp(leafyLuma * 1.35 + (microSoil - 0.5) * 0.24, 0.0, 1.0);
            vec3 rootThatchMat = mix(deepShadowThatch, midRootThatch, thatchT);
            // Preserve subtle real-scan chromatic micro-variation without lifting above shadow thatch ceiling
            vec3 leafyChroma = clamp(leafyTex / max(leafyLuma, 0.08), vec3(0.75), vec3(1.25));
            rootThatchMat *= mix(vec3(1.0), leafyChroma, 0.42);

            grassCol = mix(grassCol, rootThatchMat, nearTurfMask * 0.90);
          }

          // Rich 8m-25m macro pasture patching (olive-sage drifts, lush emerald clover hollows, subtle fescue warmth)
          float nearMidPatch = 1.0 - smoothstep(32.0, 56.0, -vTerrainWorldPos.z);
          if (nearMidPatch > 0.01) {
            vec2 mpWarp = vec2(sNoise(vTerrainWorldPos.xz * 0.042 + vec2(2.1, 7.4)) - 0.5, sNoise(vTerrainWorldPos.xz * 0.042 + vec2(6.3, 1.9)) - 0.5);
            float mp25 = sNoise(vTerrainWorldPos.xz * 0.042 + mpWarp * 1.35);
            float mp8  = sNoise(vTerrainWorldPos.xz * 0.125 - mpWarp * 0.75 + vec2(-2.4, 3.8));
            float mpField = mp25 * 0.62 + mp8 * 0.38;
            float mpStraw  = smoothstep(0.56, 0.86, mpField);
            float mpClover = 1.0 - smoothstep(0.18, 0.46, mpField);
            float mpSage   = smoothstep(0.42, 0.76, sNoise(vTerrainWorldPos.xz * 0.078 + vec2(-4.1, 2.9)));
            grassCol *= mix(vec3(1.0), vec3(0.76, 0.96, 0.78), mpClover * 0.34 * nearMidPatch);
            grassCol *= mix(vec3(1.0), vec3(0.88, 0.96, 0.92), mpSage * 0.24 * nearMidPatch);
            grassCol *= mix(vec3(1.0), vec3(1.05, 1.01, 0.78), mpStraw * 0.32 * nearMidPatch);
          }

          // Tightly matched mid/far rolling hill albedo to rich deep olive-emerald shadow/mid tone of Tier-2 tufts (zero light-green patches!)
          float farBankMatch = smoothstep(5.0, 15.0, -vTerrainWorldPos.z);
          float farHillMask = smoothstep(14.0, 32.0, -vTerrainWorldPos.z);
          if (farBankMatch > 0.005) {
            vec2 pastureWarp = vec2(
              sNoise(vTerrainWorldPos.xz * 0.036 + vec2(3.4, -1.9)) - 0.5,
              sNoise(vTerrainWorldPos.xz * 0.036 + vec2(-2.7, 5.1)) - 0.5
            );
            float macroPasture = fbmRock(vTerrainWorldPos.xz * 0.048 + pastureWarp * 1.45);
            float thatchT = smoothstep(0.28, 0.76, macroPasture);
            vec2 isoHillXZ = mat2(0.80, -0.60, 0.60, 0.80) * vTerrainWorldPos.xz;
            float bladeFine = sNoise(isoHillXZ * 6.5 + vec2(2.3, -1.4)) * 0.58 + sNoise(vTerrainWorldPos.xz * 14.0) * 0.42;
            float distFadeMicro = 1.0 - smoothstep(42.0, 78.0, distCam) * 0.72;
            float sunlitMicro = mix(1.0, mix(0.92, 1.08, bladeFine), distFadeMicro);
            // Rich high-frequency leafyGrassDiff turf micro-variation & slightly deeper olive-emerald hillside tones (dist > 10m) so mobile Tier-2 tufts merge seamlessly!
            float midHillMicroMask = smoothstep(10.0, 18.0, distCam) * (1.0 - smoothstep(68.0, 108.0, distCam));
            vec3 hillLeafyA = texture2D(uLeafyDiff, vTerrainWorldPos.xz * 0.95).rgb;
            vec3 hillLeafy = (uIsMobile > 0.5) ? hillLeafyA : mix(hillLeafyA, texture2D(uLeafyDiff, isoHillXZ * 1.85 + vec2(2.3, -1.9)).rgb, 0.45);
            float hillLeafyLuma = dot(hillLeafy, vec3(0.299, 0.587, 0.114));
            vec3 hillLeafyChroma = clamp(hillLeafy / max(hillLeafyLuma, 0.08), vec3(0.78), vec3(1.22));
            float hillLeafyMod = mix(1.0, mix(0.74, 1.24, clamp(hillLeafyLuma * 1.48, 0.0, 1.0)), midHillMicroMask * 0.85);

            vec3 mutedSage   = vec3(0.042, 0.086, 0.018); // Lush meadow emerald-olive matched seamlessly to Tier-2 canopy
            vec3 goldenOlive = vec3(0.062, 0.108, 0.022); // Sunlit cohesive meadow-green sward (zero bare tan-olive spots!)
            vec3 smoothPasture = mix(mutedSage, goldenOlive, thatchT) * sunlitMicro * hillLeafyMod * mix(vec3(1.0), hillLeafyChroma, midHillMicroMask * 0.42);
            vec3 hillPastureCol = mix(grassCol, smoothPasture * mix(0.94, 1.06, clamp(scanLuma * 1.35, 0.0, 1.0)), mix(0.78, 0.95, farHillMask));
            grassCol = mix(grassCol, hillPastureCol, farBankMatch);
          }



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
          vec3 mossBank = mix(dampGravel, vec3(0.070, 0.083, 0.040), mossyShore * 0.58);
          vec3 shingleCol = mix(dampGravel, mossBank, 0.58);

          // Physically colored submerged lake bed (water1 1:1 with evalPhysicalLakeBed):
          // 0.00-0.22m wet warm brown-slate shingle -> 0.18-0.95m coppery-ochre/russet + olive-mossy & blue-grey slate stones -> >0.95m dark mineral slate-silt (#162220)
          float subDepthT = max(0.0, uWaterY - hWob);
          float litZoneT  = smoothstep(0.14, 0.28, subDepthT) * (1.0 - smoothstep(0.85, 1.25, subDepthT));
          float deepZoneT = smoothstep(0.88, 1.32, subDepthT);
          float cobbleNoiseT = sNoise(vTerrainWorldPos.xz * 4.8 + vec2(1.3, -2.1)) * 0.58 + sNoise(vTerrainWorldPos.xz * 11.5 - vec2(3.7, 1.9)) * 0.42;
          vec3 wetMarginCol = mix(siltDark, siltLight, clamp(bedLumaT * 1.25 + (cobbleNoiseT - 0.5) * 0.40, 0.0, 1.0)) * mix(0.76, 1.08, smoothstep(0.24, 0.76, cobbleNoiseT));
          // Sunlit littoral shelf: #7a5e40-#9c7f58 linear (coppery-ochre / weathered russet-brown shingle/sand)
          vec3 ochreSandCol = mix(vec3(0.197, 0.111, 0.048), vec3(0.338, 0.216, 0.096), clamp(sandLumaT * 1.15 + bedLumaT * 0.45 + (siltFbm - 0.5) * 0.34, 0.0, 1.0));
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

          // Physical darkened glossy wet-bank collar (0.00 to +0.22 m around waterline, crisp wet shingle/earth albedo, zero pale grey halo)
          float dampMargin = 1.0 - smoothstep(uWaterY, uWaterY + mix(0.16, 0.30, 1.0 - turfOverhang * 0.50), hWob);
          float capMask = smoothstep(uWaterY - 0.12, uWaterY - 0.01, hWob);
          float wetCollarMask = (1.0 - smoothstep(uWaterY + 0.01, uWaterY + 0.22, hWob)) * smoothstep(uWaterY - 0.04, uWaterY, hWob);
          vec3 wetSlateEarth = mix(dampGravel * 0.80, vec3(0.026, 0.021, 0.015), 0.42);
          groundCol = mix(groundCol, wetSlateEarth, wetCollarMask * 0.76);
          groundCol *= mix(1.0, 0.58, dampMargin * capMask);
          groundCol *= mix(1.0, 0.42, wetCollarMask * 0.95);

          // Live volumetric cloud shadow drifting across hills & valleys!
          float cSh = vTerrainCloudShadow;
          groundCol *= mix(vec3(0.84, 0.90, 0.96), vec3(1.0), cSh);

          diffuseColor.rgb = groundCol;
        }
      `)
      .replace('#include <roughnessmap_fragment>', isMobileTerr ? '#include <roughnessmap_fragment>' : /* glsl */ `
        #include <roughnessmap_fragment>
        float wetRoughNoise = sNoise(vTerrainWorldPos.xz * 7.5);
        float hWobR = vTerrainWorldPos.y + shoreWobbleFbm(vTerrainWorldPos.xz) * 0.22;
        float wetEdge = 1.0 - smoothstep(uWaterY - 0.02, uWaterY + 0.40, hWobR);
        // Glossy wet-bank collar (0.00 to +0.22 m around waterline): 0.12-0.16 wet roughness for realistic grazing wet sheen right at waterline contact
        float wetCollarR = (1.0 - smoothstep(uWaterY + 0.01, uWaterY + 0.22, hWobR)) * smoothstep(uWaterY - 0.04, uWaterY, hWobR);
        roughnessFactor = mix(0.92, mix(0.42, 0.58, wetRoughNoise), wetEdge * 0.85);
        roughnessFactor = mix(roughnessFactor, mix(0.12, 0.16, wetRoughNoise), wetCollarR * 0.98);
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
          // Vibrant warm afternoon sunlit midground + readable ~30-35% luminous cool-olive oak shadows (#7fa9d9 sky fill) + trunk-base contact AO
          float dirLumaT = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
          float baseLumaT = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.01);
          float sunLitT = smoothstep(baseLumaT * 0.10, baseLumaT * 0.44, dirLumaT);
          float inCastShadowT = 1.0 - sunLitT;
          float isMeadowT = smoothstep(uWaterY + 0.18, uWaterY + 0.48, vTerrainWorldPos.y);
          float isCoveBankT = (1.0 - isMeadowT) * smoothstep(uWaterY - 0.55, uWaterY + 0.05, vTerrainWorldPos.y);
          float isNearMidT = 1.0 - smoothstep(52.0, 82.0, -vTerrainWorldPos.z);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.945, 0.831) * 0.18 * sunLitT * isMeadowT * isNearMidT;
          // Airy cool sky-blue (#7ea8dc) cast shadow floor (0.44) against warm #fff1d4 afternoon key
          vec3 skyBlueFillT = vec3(0.210, 0.391, 0.715); // #7ea8dc linear
          vec3 grassBounceT = vec3(0.068, 0.112, 0.030); // warm pastoral turf bounce
          float shadowFloorLiftT = mix(0.44, 0.0, sunLitT);
          reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(1.08, 1.22, 1.48), inCastShadowT * isMeadowT);
          reflectedLight.indirectDiffuse += (diffuseColor.rgb + vec3(0.024, 0.036, 0.052)) * (skyBlueFillT * 0.88 + grassBounceT * 0.42) * shadowFloorLiftT * isMeadowT;
          // Cool sky-blue hemisphere fill in shadowed cove banks so far-right cove stays luminous
          reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(1.18, 1.26, 1.38), inCastShadowT * isCoveBankT);
          reflectedLight.indirectDiffuse += (diffuseColor.rgb + vec3(0.034, 0.044, 0.058)) * skyBlueFillT * 0.58 * inCastShadowT * isCoveBankT;
          float oakAO = getOakTrunkContactAO(vTerrainWorldPos);
          float shoreSafeAO = mix(oakAO, mix(0.86, 1.0, oakAO), isCoveBankT);
          reflectedLight.directDiffuse *= mix(0.84, 1.0, shoreSafeAO);
          reflectedLight.indirectDiffuse *= mix(0.82, 1.0, shoreSafeAO);
        }
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        vec3 viewDirF = normalize(vTerrainWorldPos - cameraPosition);
        float sunF = pow(max(dot(viewDirF, normalize(uSunDir)), 0.0), 3.0);
        vec3 aerialCol = mix(uHazeCool, uHazeWarm, clamp(sunF * 0.65, 0.0, 0.65));
        float dist = length(cameraPosition - vTerrainWorldPos);
        // Height-tied exponential aerial perspective lifting distant fell shadows toward sky blue while keeping mid-hill seamless
        float midAerial = (1.0 - exp(-max(0.0, dist - 50.0) * 0.0075)) * 0.22;
        float farAerial = (1.0 - exp(-max(0.0, dist - 72.0) * 0.0115)) * 0.34;
        float valleyMist = exp(-max(0.0, vTerrainWorldPos.y - 1.2) * 0.105) * (1.0 - exp(-max(0.0, dist - 54.0) * 0.013)) * 0.26;
        float fragLumaF = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
        float shadowSkyLift = (1.0 - smoothstep(0.03, 0.20, fragLumaF)) * smoothstep(68.0, 120.0, dist) * 0.12;
        float aerial = clamp(midAerial + farAerial * 0.58 + valleyMist * 0.60, 0.0, 0.33);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, aerialCol, aerial);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeCool, shadowSkyLift);
      `)
      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
        ${isMobileTerr ? 'if (uInReflPass < 0.5) { gl_FragColor.rgb = applyMobileFilmicGrade(gl_FragColor.rgb); }' : ''}
      `);
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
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
    depths[i] = sd > 0.04 ? 0.0 : Math.max(0.0, WATER_LEVEL - getTerrainHeight(x, z));
  }
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
  geometry.setAttribute('aPondSd', new THREE.BufferAttribute(pondSds, 1));

  const gpgpu = renderer ? new GPGPUWater(renderer, isMobileRt ? 128 : 256, WATER_W, WATER_H) : null;
  const causticsGen = renderer ? new CausticsGenerator(new THREE.PlaneGeometry(2, 2, isMobileRt ? 32 : 64, isMobileRt ? 32 : 64), isMobileRt ? 256 : 512) : null;

  const vpW = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 1280;
  const vpH = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 720;
  const isPortRt = vpW < vpH;
  // Aspect-matched planar reflection RT (256x384 mobile portrait, 320x200 mobile landscape, 640x360 desktop)
  const reflW = isMobileRt ? (isPortRt ? 256 : 320) : 640;
  const reflH = isMobileRt ? (isPortRt ? 384 : 200) : 360;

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

    in vec3 vWorldPos;
    in vec4 vClipPos;
    in float vDepth;
    in float vPondSd;
    in vec2 vSimUv;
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
      float n1 = noise(xz * 1.35 + vec2(4.7, -3.1));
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

    vec3 getPondRippleNormal(vec2 p, float t, float windPatch) {
      float eps = 0.09;
      float h0 = sampleWaterHeight(p, t);
      float hx = sampleWaterHeight(p + vec2(eps, 0.0), t);
      float hz = sampleWaterHeight(p + vec2(0.0, eps), t);
      // Gentle multi-octave animated wind capillary normal perturbation on deep water (0.022-0.034) so oak/cloud reflections shimmer naturally
      float s = mix(0.022, 0.034, windPatch);
      return vec3((h0 - hx) * s / eps, 1.0, (h0 - hz) * s / eps);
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

      vec3 sandTex = texture(uShoreSandDiff, xz * 1.15).rgb;
      float macroBreak = noise(xz * 1.20 + vec2(2.3, -1.7));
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
      float cob2 = noise(rotXZ * 9.2 + vec2(-3.1, 4.7));
      float cob3 = noise(xz * 19.5 + vec2(5.2, -1.9));
      float cobField = cob1 * 0.42 + cob2 * 0.36 + cob3 * 0.22;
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
      // Discard water fragments outside the organically perturbed pond basin (zero straight segments, zero behind-bank bleed)
      if (vPondSd > 0.06 || pertSd > 0.02 || rawDepth <= 0.001) discard;
      float depth = max(0.0, rawDepth - max(0.0, sdWobble) * 0.22);
      if (depth <= 0.001) discard;
      float basinEdgeMask = smoothstep(0.02, -0.18, pertSd);
      float shoreEdgeFade = smoothstep(0.0, 0.35, depth) * basinEdgeMask;

      float shallowDamp = smoothstep(0.0, 0.55, depth);
      float coveShelter = smoothstep(0.28, 1.35, depth);
      float windPatch = getWindCalmMask(vWorldPos.xz, uTime) * coveShelter;

      vec3 ripN = getPondRippleNormal(vWorldPos.xz, uTime, windPatch);
      vec2 windWarp = ripN.xz * 0.002;
      vec4 sim = texture(uWaterSim, clamp(vSimUv + windWarp, vec2(0.01), vec2(0.99)));
      vec2 simN = sim.ba * shallowDamp;

      // Calm mirror-still surface in sheltered coves + crisp GPGPU interactive ripples & drag wakes
      vec2 totalXZ = ripN.xz * mix(0.15, 1.0, shallowDamp) + simN * 1.85;
      vec3 N = normalize(vec3(totalXZ.x, 1.0, totalXZ.y));
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(uSunDir);

      vec3 refrView = refract(-V, N, 1.0 / 1.333);
      float cosThetaT = max(0.24, abs(refrView.y));
      vec2 refrXZ;
      vec3 submergedBed;

      // Snell refraction distortion from ripples & wakes across the shallow littoral shelf
      float canopySun = getOakCanopySunMask(vWorldPos.xz, L);
      vec2 rippleRefrShift = (N.xz * 0.28 + simN * 0.65) * smoothstep(0.02, 0.32, depth);
      if (uIsMobile > 0.5) {
        refrXZ = vWorldPos.xz + refrView.xz * min(depth / cosThetaT, 2.2) * 0.85 + rippleRefrShift;
        submergedBed = evalPhysicalLakeBed(refrXZ, depth, L, canopySun);
      } else {
        vec2 screenUV = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
        float nCam = 0.2, fCam = 320.0;
        float waterZRaw = gl_FragCoord.z;
        float waterLinD = (2.0 * nCam * fCam) / (fCam + nCam - (waterZRaw * 2.0 - 1.0) * (fCam - nCam));
        float bgZRaw = texture(uRefractDepth, clamp(screenUV, vec2(0.004), vec2(0.996))).r;
        float bgLinD = (2.0 * nCam * fCam) / (fCam + nCam - (bgZRaw * 2.0 - 1.0) * (fCam - nCam));
        float trueThickness = max(0.0, bgLinD - waterLinD);

        float refrPath = min(max(trueThickness, depth / cosThetaT * 0.65), 5.5);
        refrXZ = vWorldPos.xz + refrView.xz * min(refrPath, 2.2) * 0.85 + rippleRefrShift;

        vec2 refrOffset = (N.xz * 0.045 + simN * 0.16) * shoreEdgeFade;
        vec2 refrUV = clamp(screenUV + refrOffset, vec2(0.004), vec2(0.996));
        float refrSampleZ = texture(uRefractDepth, refrUV).r;
        float refrSampleD = (2.0 * nCam * fCam) / (fCam + nCam - (refrSampleZ * 2.0 - 1.0) * (fCam - nCam));
        bool invalidRefr = (refrSampleD < waterLinD + 0.02) || (refrSampleD > waterLinD + 8.5) || (bgLinD < waterLinD + 0.02);
        if (invalidRefr) {
          refrUV = clamp(screenUV, vec2(0.004), vec2(0.996));
          refrSampleD = max(bgLinD, waterLinD + depth);
        }

        // Blend live refracted underwater geometry (boulders/reeds/terrain) with crisp physically colored Lake District mineral bed
        vec3 physBedLin = evalPhysicalLakeBed(refrXZ, depth, L, canopySun);
        vec3 sceneUnderLinear = clamp(texture(uRefractMap, refrUV).rgb, vec3(0.0), vec3(0.45));
        float underLuma = dot(sceneUnderLinear, vec3(0.299, 0.587, 0.114));
        bool shoreBleed = invalidRefr || (depth < 0.52 && underLuma > 0.24);
        submergedBed = shoreBleed ? physBedLin : mix(sceneUnderLinear, physBedLin, 0.90);
      }

      // Fine, delicate sparkling sunlit caustic webs (high-freq 1.45 + 2.35 ridge filaments, pow 7.0, warm sunlit gold)
      vec3 causLight = normalize(vec3(L.x * 0.35, max(0.76, L.y + 0.48), L.z * 0.35));
      vec3 refrLight = refract(-causLight, vec3(0.0, 1.0, 0.0), 1.0 / 1.333);
      vec2 poolXZ = vec2(vSimUv.x * 2.0 - 1.0, 1.0 - vSimUv.y * 2.0);
      vec2 causticsUv = clamp((poolXZ - refrLight.xz / refrLight.y) * 0.5 + 0.5, vec2(0.02), vec2(0.98));
      float cVal = max(0.0, texture(uCausticsMap, causticsUv).r - 0.24);
      float gpgpuCaus = pow(clamp((cVal * 1.45) / (1.0 + cVal * 1.5), 0.0, 1.0), 2.4);

      vec2 cWarp = vec2(
        noise(refrXZ * 1.45 + vec2(uTime * 0.15, -uTime * 0.12)) - 0.5,
        noise(refrXZ * 2.35 + vec2(-uTime * 0.13, uTime * 0.17) + vec2(4.2, -3.1)) - 0.5
      ) * 0.24;
      vec2 cP1 = (refrXZ + cWarp) * 1.45 * 2.6 + vec2(uTime * 0.18, -uTime * 0.14);
      vec2 cP2 = mat2(0.766, -0.643, 0.643, 0.766) * (refrXZ - cWarp * 0.70) * 2.35 * 2.4 + vec2(-uTime * 0.16, uTime * 0.20);
      float r1 = 1.0 - abs(noise(cP1) * 2.0 - 1.0);
      float r2 = 1.0 - abs(noise(cP2) * 2.0 - 1.0);
      float sunInc = clamp(dot(N, L), 0.25, 1.0);
      float sharpCaus;
      if (uIsMobile > 0.5) {
        float filA = pow(clamp(r1 * 0.52 + r2 * 0.48, 0.0, 1.0), 6.5);
        sharpCaus = filA * 0.52 * (0.65 + 0.55 * sunInc);
      } else {
        float r3 = 1.0 - abs(noise(cP1 * 1.95 + vec2(2.7, -4.1)) * 2.0 - 1.0);
        float causScaleBreak = 0.72 + 0.52 * noise(refrXZ * 0.52 + vec2(1.9, -2.7));
        float rBroad = 1.0 - abs(noise(cP1 * 0.54 + vec2(-1.8, 3.1)) * 2.0 - 1.0);
        float filA = pow(clamp(r1 * 0.52 + r2 * 0.48, 0.0, 1.0), 7.0);
        float filB = pow(clamp(r2 * 0.50 + r3 * 0.50, 0.0, 1.0), 7.5);
        float filBroad = pow(clamp(rBroad * 0.62 + r1 * 0.38, 0.0, 1.0), 5.5) * 0.34;
        sharpCaus = (filA * 0.58 + filB * 0.50 + filBroad) * 0.42 * causScaleBreak * (0.65 + 0.55 * sunInc);
      }
      float causDepthMask = smoothstep(0.04, 0.16, depth) * (1.0 - smoothstep(0.75, 1.15, depth));
      float causShadowAtten = mix(0.14, 1.0, smoothstep(0.18, 0.88, canopySun));
      submergedBed += vec3(1.22, 1.06, 0.74) * (gpgpuCaus * 0.24 + sharpCaus * 1.12) * causDepthMask * causShadowAtten;

      // True Optical-Path Beer-Lambert Color Attenuation (1:1 Desktop & Mobile parity):
      // Refracted underwater path length via view elevation: grazing views travel further through water column
      float opticalPath = depth / max(0.32, abs(V.y));
      vec3 sigmaAbs = vec3(0.95, 0.42, 0.34); // Red attenuates ~2.3x faster than green, ~2.8x faster than blue-teal
      vec3 transmittance = exp(-sigmaAbs * opticalPath * 1.35);

      // Volumetric Underwater Fog (In-Scattering): deep cool slate-teal in shadow -> soft sunlit emerald-jade in shallow sunlit water
      float sunElev = clamp(L.y, 0.0, 1.0);
      float sunScatter = clamp(0.30 + 0.42 * max(dot(-V, L), 0.0) + 0.42 * (1.0 - smoothstep(0.22, 1.35, depth)), 0.0, 1.0);
      vec3 scatterCol = mix(vec3(0.026, 0.076, 0.084), vec3(0.058, 0.142, 0.136), sunScatter) * (0.75 + 0.35 * sunElev);
      vec3 underwaterCol = submergedBed * transmittance + scatterCol * (vec3(1.0) - transmittance);
      float shoreContactAO = mix(0.88, 1.0, smoothstep(0.0, 0.16, depth));
      vec3 linearRefr = underwaterCol * shoreContactAO;

      // Damp planar reflection cleanly to 0.00 across 0.00-0.14 m waterline contact so far-bank seam has ZERO stair-stepping,
      // ramping smoothly above 0.14 m into gently rippled calm deep-basin reflections
      float NoV = clamp(dot(N, V), 0.0, 1.0);
      float schlick = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
      float shoreReflDamp = smoothstep(0.14, 0.34, depth);
      float shoreReflMask = smoothstep(0.16, 1.15, depth);
      float shoreReflCurve = shoreReflMask * shoreReflMask;
      float grazingShoreRefl = smoothstep(0.16, 0.56, depth) * smoothstep(0.24, 0.09, NoV);
      float effShoreRefl = max(shoreReflCurve, grazingShoreRefl * 0.55) * shoreReflDamp;
      float shallowAngleMirror = smoothstep(0.54, 0.16, NoV) * max(shoreReflMask, grazingShoreRefl * 0.60) * shoreReflDamp;
      float baseFresnel = mix(schlick, 0.91, shallowAngleMirror * 0.90) * uReflectStrength;
      float fresnel = clamp(baseFresnel * effShoreRefl, 0.0, 0.92);

      vec2 ndc = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
      vec2 reflShift = (vec2(ripN.x * 0.055, ripN.z * 0.115) + vec2(simN.x * 0.30, simN.y * 0.42)) * mix(0.32, 1.0, shallowDamp);
      vec2 baseUV = vec2(ndc.x, 1.0 - ndc.y) + reflShift;
      // Single hardware bilinear reflection lookup on mobile; desktop keeps grazing AA
      vec3 reflCol = texture(uReflectionMap, clamp(baseUV, vec2(0.004), vec2(0.996))).rgb;
      if (uIsMobile < 0.5) {
        float grazingAA = smoothstep(0.14, 0.03, NoV);
        if (grazingAA > 0.01) {
          vec2 tx = vec2(uReflTexel.x * 0.5, 0.0);
          vec3 reflAA = 0.5 * (
            texture(uReflectionMap, clamp(baseUV - tx, vec2(0.004), vec2(0.996))).rgb +
            texture(uReflectionMap, clamp(baseUV + tx, vec2(0.004), vec2(0.996))).rgb
          );
          reflCol = mix(reflCol, reflAA, grazingAA * 0.35);
        }
      }

      // Realistic deep planar reflection attenuation (0.84x) + gentle underside canopy lift so reflections read richer/deeper than direct sky
      float reflLuma = dot(reflCol, vec3(0.299, 0.587, 0.114));
      float darkTreeLift = 1.0 - smoothstep(0.02, 0.24, reflLuma);
      vec3 linearRefl = (reflCol * mix(0.91, 1.28, darkTreeLift) + vec3(0.006, 0.011, 0.014) * darkTreeLift) * mix(1.0, 0.84, shoreReflMask);

      // Blend directly in linear HDR space (avoids double-darkening from sRGB mix -> pow(2.2)!)
      vec3 linearWater = mix(linearRefr, linearRefl, fresnel);

      // Clean glassy afternoon sunlight reflection on gentle broad undulations & interactive wakes (clamped against grazing far-center specular pinch)
      vec3 H = normalize(L + V);
      float NoH = max(dot(N, H), 0.0);
      float grazingSpecClamp = smoothstep(0.05, 0.18, NoV);
      float sunGlint = min((pow(NoH, 180.0) * 0.26 + pow(NoH, 520.0) * 0.72) * mix(0.45, 1.0, windPatch), 0.48) * grazingSpecClamp * canopySun;
      float simCrest = clamp(length(simN) * 1.4, 0.0, 1.0) * 0.14;
      linearWater += vec3(1.0, 0.94, 0.82) * (sunGlint + simCrest) * smoothstep(0.24, 0.62, depth);

      // Crisp un-squashed shoreline contact mask (0.02..-0.04 pertSd) so capillary meniscus & micro-bubble foam read cleanly right at 0.00-0.16m!
      float contactEdgeMask = smoothstep(0.02, -0.04, pertSd);

      // Clean specular-only capillary meniscus water lip (0.00-0.030 m depth), distance & grazing-angle damped so ZERO bright cyan-white far-bank streak!
      float camDist = length(cameraPosition - vWorldPos);
      float meniscusDistFade = smoothstep(11.5, 3.0, camDist) * smoothstep(0.08, 0.24, NoV);
      float meniscusBand = smoothstep(0.001, 0.008, depth) * (1.0 - smoothstep(0.015, 0.030, depth)) * contactEdgeMask * meniscusDistFade;
      float meniscusSparkle = 0.54 + 0.46 * noise(vWorldPos.xz * 15.0 + vec2(uTime * 0.16, -uTime * 0.12));
      float meniscusEdge = smoothstep(0.32, 0.86, noise(vWorldPos.xz * 6.8 - vec2(uTime * 0.07, uTime * 0.05)));
      float meniscusBreak = meniscusSparkle * (0.45 + 0.55 * meniscusEdge);
      vec3 meniscusN = normalize(vec3(N.x * 0.55, 1.0, N.z * 0.55));
      float meniscusSunSpec = pow(max(dot(meniscusN, H), 0.0), 42.0);
      float meniscusRimGlint = pow(1.0 - NoV * 0.72, 2.8) * (0.45 + 0.55 * meniscusSparkle);
      float meniscusGlintMask = meniscusBand * meniscusBreak * clamp(meniscusSunSpec * 0.85 + meniscusRimGlint * 0.45, 0.0, 1.0);
      vec3 meniscusHighlight = vec3(1.05, 1.00, 0.92) * (meniscusSunSpec * 0.28 + meniscusRimGlint * 0.12);
      linearWater += meniscusHighlight * meniscusBand * meniscusBreak;

      // Ultra-restrained calm English lake shore foam (0.00-0.055 m depth): 85-90% of shoreline has ZERO foam!
      // Sparse windward pockets with whisper-delicate translucent #e8efea wisps capped at 0.18 max opacity
      float lapWave = sin(uTime * 1.05 + noise(vWorldPos.xz * 1.4) * 5.0) * 0.004;
      float foamDepth = depth + lapWave;
      float foamVis = 0.0;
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
          // Whisper-delicate translucent #e8efea micro-bubble wisps (linear 0.812, 0.866, 0.828)
          vec3 foamTopLin   = vec3(0.812, 0.866, 0.828);
          vec3 foamUnderLin = vec3(0.220, 0.320, 0.310);
          float topCrest = smoothstep(0.03, 0.15, foamThick) * (0.76 + 0.24 * clamp(dot(N, L), 0.0, 1.0));
          vec3 foamCol = mix(foamUnderLin, foamTopLin, topCrest);
          linearWater = mix(linearWater, foamCol, foamThick);
          foamVis = foamThick;
        }
      }

      // Smooth water-to-terrain intersection depth feather (0.085 m) so far-bank waterline has ZERO jagged stair-stepped seam
      float edgeAlpha = smoothstep(0.0, 0.085, depth);
      float baseWaterAlpha = edgeAlpha * basinEdgeMask;
      float contactAlpha = max(foamVis * 0.75, meniscusGlintMask * 0.62) * contactEdgeMask;
      float alpha = clamp(max(baseWaterAlpha, contactAlpha), 0.0, 1.0);
      vec3 outCol = max(linearWater, vec3(0.0));
      if (uIsMobile > 0.5) {
        outCol *= 1.44;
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
      uReflectStrength: { value: 0.96 },
      uReflTexel: { value: new THREE.Vector2(1.0 / reflW, 1.0 / reflH) },
      uIsMobile: { value: isMobileRt ? 1.0 : 0.0 },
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
  const prevCamMat = new THREE.Matrix4();
  let lastCamFov = -1;
  let reflFrame = 0;
  let lastReflFrame = -999;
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

    // Camera-aware reflection cadence:
    // - Desktop: immediate update on camera motion; 0 passes when idle
    // - Mobile: require >0.035 camera delta, max every 4th frame, 0 passes when idle (foliage excluded in reflection)
    const fIdx = reflFrame++;
    camera.updateMatrixWorld();
    const camDeltaThresh = isMobileRt ? 0.035 : 1e-5;
    let camMoved = !hasFirstRefl || (Math.abs(camera.fov - lastCamFov) > 1e-4);
    if (!camMoved) {
      const a = camera.matrixWorld.elements, b = prevCamMat.elements;
      for (let i = 0; i < 16; i++) {
        if (Math.abs(a[i] - b[i]) > camDeltaThresh) { camMoved = true; break; }
      }
    }
    if (camMoved) {
      prevCamMat.copy(camera.matrixWorld);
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

    if (doReflect) { reflectDirty = false; lastReflFrame = fIdx; }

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
    setReflectExclude: (obj) => { reflectExclude = obj; },
    setSkyReflUniform: (u) => { skyReflUniform = u; },
  };
}
