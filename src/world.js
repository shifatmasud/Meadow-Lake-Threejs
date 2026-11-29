import * as THREE from 'three';
import {
  WATER_LEVEL,
  SUN_DIRECTION,
  POND_CENTER_X,
  POND_CENTER_Z,
  clamp,
  smoothstep,
  REAL_SCANS,
  getTerrainHeight,
  getPondSignedDistance,
  getStreamCenterX,
  getStreamHalfWidth,
} from './assets.js';
import { GPGPUWater, CausticsGenerator } from './gpgpuWater.js';

// =========================================================================
// 1. REAL RAYLEIGH-MIE SKY + CRISP SUNLIT CUMULUS CLOUDS + ADDITIVE RAINBOW
// =========================================================================
export function createMeadowSkyDome(sunDir) {
  const vertexShader = /* glsl */ `
    out vec3 vWorldDir;
    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldDir = normalize(position);
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `;

  const fragmentShader = /* glsl */ `
    precision highp float;
    uniform sampler2D uSkyTex;
    uniform vec3 uSunDir;
    uniform float uTime;
    uniform float uFastRefl;
    uniform float uRainbowStrength;
    in vec3 vWorldDir;
    out vec4 fragColor;

    vec3 srgbToLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }

    // Pure additive atmospheric rainbow spectrum (warm red-orange-gold outer -> violet inner)
    vec3 rainbowSpectrum(float t) {
      float r = exp(-pow((t - 0.85) / 0.16, 2.0)) * 1.24
              + exp(-pow((t - 0.68) / 0.13, 2.0)) * 0.54
              + exp(-pow((t - 0.10) / 0.10, 2.0)) * 0.26;
      float g = exp(-pow((t - 0.56) / 0.20, 2.0)) * 1.08;
      float b = exp(-pow((t - 0.23) / 0.17, 2.0)) * 1.04;
      return clamp(vec3(r, g, b), 0.0, 1.0);
    }

    void main() {
      vec3 dir = normalize(vWorldDir);
      vec3 sunD = normalize(uSunDir);

      // Sample real photographed 360-degree Poly Haven CC0 partly-cloudy cumulus sky!
      // Rotate azimuth so lush sunlit cumulus banks frame the valley & rainbow naturally
      float az = atan(dir.x, -dir.z) / (2.0 * 3.14159265) + 0.5 + 0.18 + uTime * 0.00055;
      float el = asin(clamp(dir.y, -1.0, 1.0)) / 3.14159265 + 0.5;
      vec2 eqUv = vec2(fract(az), clamp(el, 0.02, 0.99));

      vec3 photoSky = texture(uSkyTex, eqUv).rgb;
      // Ensure clean linear space & slight daylight clarity lift
      vec3 skyCol = srgbToLinear(photoSky) * vec3(0.96, 1.00, 1.06) * 1.08;

      // Estimate local cloud brightness for optical rainbow atmospheric veiling
      float skyLuma = dot(photoSky, vec3(0.299, 0.587, 0.114));
      float cloudVeil = mix(1.0, 0.62, smoothstep(0.68, 0.92, skyLuma));

      // =====================================================================
      // PURE ADDITIVE OPTICAL PRIMARY RAINBOW (reflected naturally in pond!)
      // =====================================================================
      vec3 bowCenter = normalize(vec3(-0.015 + (sunD.x + 0.62) * 0.22, -0.075 + (0.46 - sunD.y) * 0.18, -1.0));
      float cosAng = clamp(dot(dir, bowCenter), -1.0, 1.0);
      float angDeg = degrees(acos(cosAng));

      float innerDeg = 22.8;
      float outerDeg = 26.6;
      float bowT = (angDeg - innerDeg) / (outerDeg - innerDeg);

      // Subtle Alexander's band brightening inside the primary bow
      float innerGlow = smoothstep(24.5, 14.0, angDeg) * smoothstep(0.02, 0.14, dir.y) * 0.032;
      skyCol += srgbToLinear(vec3(0.92, 0.96, 1.0)) * innerGlow * uRainbowStrength;

      if (bowT > -0.28 && bowT < 1.28 && dir.y > -0.02) {
        float env = smoothstep(-0.15, 0.18, bowT) * smoothstep(1.15, 0.82, bowT);
        float coreEnv = exp(-pow((bowT - 0.52) / 0.36, 2.0));
        vec3 spec = rainbowSpectrum(clamp(bowT, 0.0, 1.0));
        vec3 bowLinear = srgbToLinear(mix(vec3(1.0), spec, 0.88));

        float groundFade = smoothstep(0.01, 0.12, dir.y);
        float reflAtten = uFastRefl > 0.5 ? 0.50 : 1.0;
        float intensity = (0.24 * env + 0.14 * coreEnv) * groundFade * cloudVeil * reflAtten * uRainbowStrength;
        skyCol += bowLinear * intensity;
      }

      // Soft atmospheric horizon mist blending sky cleanly into distant mountains
      float mistBand = exp(-max(dir.y, 0.0) * 11.0);
      skyCol = mix(skyCol, srgbToLinear(vec3(0.84, 0.91, 0.96)), mistBand * 0.28);

      fragColor = vec4(max(skyCol, vec3(0.0)), 1.0);
    }
  `;

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(260, 44, 28),
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: {
        uSkyTex: { value: REAL_SCANS.skyCumulus },
        uSunDir: { value: sunDir.clone() },
        uTime: { value: 0.0 },
        uFastRefl: { value: 0.0 },
        uRainbowStrength: { value: 1.0 },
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
  mesh.update = (dt) => { mesh.material.uniforms.uTime.value += dt; };
  return mesh;
}

// =========================================================================
// 2. SUN-DRENCHED GOLDEN-OLIVE MEADOW TERRAIN & LAYERED REAL-DEM MOUNTAINS
// =========================================================================
export function createMeadowTerrain(sunDir) {
  const geometry = new THREE.PlaneGeometry(230, 210, 144, 144);
  geometry.rotateX(-Math.PI * 0.5);
  geometry.translate(0.0, 0.0, -68.0);

  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, getTerrainHeight(pos.getX(i), pos.getZ(i)));
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();

  const colors = new Float32Array(pos.count * 3);
  // Sunlit photographic golden-olive meadow grass matching reference photograph
  const colBed       = new THREE.Color('#6b634e');
  const colSandShore = new THREE.Color('#cbb892');
  const colLushGrass = new THREE.Color('#7a9036');
  const colSunMeadow = new THREE.Color('#9ea840');
  const colMtnGrass  = new THREE.Color('#6d8464');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const sd = getPondSignedDistance(x, z);

    const shoreT = smoothstep(-0.28, 0.12, sd);
    const grassT = smoothstep(0.28, 1.35, sd);
    const sunPatch = 0.5 + 0.5 * Math.sin(x * 0.11 + z * 0.08);
    const mtnT = smoothstep(-46.0, -92.0, z);

    tmp.copy(colBed)
      .lerp(colSandShore, shoreT)
      .lerp(colLushGrass, grassT)
      .lerp(colSunMeadow, grassT * sunPatch * 0.65)
      .lerp(colMtnGrass, mtnT * 0.72);

    colors[i * 3]     = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
  });

  const hazeColor = new THREE.Color('#adc6db');
  material.customProgramCacheKey = () => 'meadow-terrain-realdata-v4';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = { value: sunDir.clone() };
    shader.uniforms.uHazeColor = { value: hazeColor };
    shader.uniforms.uGrassDiff = { value: REAL_SCANS.meadowGrassDiff };
    shader.uniforms.uGrassNor = { value: REAL_SCANS.meadowGrassNor };
    shader.uniforms.uHillDiff = { value: REAL_SCANS.hillGrassDiff };
    shader.uniforms.uSandDiff = { value: REAL_SCANS.shoreSandDiff };
    shader.uniforms.uSandNor = { value: REAL_SCANS.shoreSandNor };
    shader.uniforms.uBedDiff = { value: REAL_SCANS.pondBedDiff };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainWorldPos;\nvarying vec3 vTerrainWorldNorm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTerrainWorldNorm = normalize(mat3(modelMatrix) * objectNormal);');

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform vec3 uSunDir;
        uniform vec3 uHazeColor;
        uniform sampler2D uGrassDiff;
        uniform sampler2D uGrassNor;
        uniform sampler2D uHillDiff;
        uniform sampler2D uSandDiff;
        uniform sampler2D uSandNor;
        uniform sampler2D uBedDiff;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNorm;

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
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        {
          vec2 uvA = vTerrainWorldPos.xz * 0.32;
          vec2 uvB = (mat2(0.80, -0.60, 0.60, 0.80) * vTerrainWorldPos.xz) * 0.55 + vec2(2.7, 1.3);
          float blend = smoothstep(0.25, 0.75, sNoise(vTerrainWorldPos.xz * 0.09));
          vec3 grassScan = mix(texture2D(uGrassDiff, uvA).rgb, texture2D(uGrassDiff, uvB).rgb, blend);
          vec3 hillScan  = texture2D(uHillDiff, vTerrainWorldPos.xz * 0.075).rgb;
          vec3 sandScan  = texture2D(uSandDiff, vTerrainWorldPos.xz * 0.55).rgb;
          vec3 bedScan   = texture2D(uBedDiff, vTerrainWorldPos.xz * 0.62).rgb;

          float distCam = length(cameraPosition - vTerrainWorldPos);
          float farMix = smoothstep(32.0, 88.0, distCam);
          vec3 meadowTex = mix(grassScan, hillScan, farMix * 0.62);

          // High-frequency grass-blade texture grain + rocky mountain slope detail
          float micro1 = sNoise(vTerrainWorldPos.xz * 4.2);
          float micro2 = sNoise(vTerrainWorldPos.xz * 11.5 + vec2(1.7, -2.3));
          float bladeGrain = mix(0.84, 1.20, micro1 * 0.58 + micro2 * 0.42);
          float scanLuma = dot(meadowTex, vec3(0.299, 0.587, 0.114));
          vec3 grassCol = diffuseColor.rgb * mix(0.78, 1.34, clamp(scanLuma * 1.48, 0.0, 1.0)) * bladeGrain;

          // Rocky/slate ridge detail on steeper distant mountain faces (breaks up any clay look!)
          float slope = 1.0 - clamp(vTerrainWorldNorm.y, 0.0, 1.0);
          float mtnRock = smoothstep(0.08, 0.24, slope) * smoothstep(42.0, 75.0, distCam);
          vec3 rockCol = hillScan * vec3(0.74, 0.78, 0.76);
          grassCol = mix(grassCol, rockCol, mtnRock * 0.68);

          // Warm golden sunlit meadow patches
          float dryPatch = smoothstep(0.42, 0.80, sNoise(vTerrainWorldPos.xz * 0.12 + vec2(5.2, -3.1)));
          grassCol = mix(grassCol, grassCol * vec3(1.14, 1.06, 0.84), dryPatch * 0.42);

          float sandMask = (1.0 - smoothstep(0.03, 0.20, vTerrainWorldPos.y)) * smoothstep(-0.24, -0.02, vTerrainWorldPos.y);
          float bedMask  = 1.0 - smoothstep(-0.20, 0.01, vTerrainWorldPos.y);

          vec3 sandCol = sandScan * vec3(1.14, 1.04, 0.86);
          vec3 bedCol  = bedScan * vec3(0.74, 0.70, 0.58);

          vec3 groundCol = mix(grassCol, sandCol, sandMask * 0.82);
          groundCol = mix(groundCol, bedCol, bedMask * 0.90);

          float wetRim = (1.0 - smoothstep(-0.02, 0.12, vTerrainWorldPos.y)) * smoothstep(-0.18, 0.0, vTerrainWorldPos.y);
          groundCol *= mix(1.0, 0.72, wetRim);

          diffuseColor.rgb = groundCol;
        }
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        float wetEdge = pow(1.0 - smoothstep(-0.04, 0.16, vTerrainWorldPos.y), 1.6);
        roughnessFactor = mix(0.92, 0.20, wetEdge * 0.85);
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        {
          vec3 nGrass = texture2D(uGrassNor, vTerrainWorldPos.xz * 0.32).xyz * 2.0 - 1.0;
          vec3 nSand  = texture2D(uSandNor, vTerrainWorldPos.xz * 0.55).xyz * 2.0 - 1.0;
          float sandM = 1.0 - smoothstep(0.04, 0.22, vTerrainWorldPos.y);
          vec2 pert = mix(nGrass.xy * 0.32, nSand.xy * 0.35, sandM);
          vec3 viewPert = (viewMatrix * vec4(pert.x, 0.0, pert.y, 0.0)).xyz;
          normal = normalize(normal + viewPert);
        }
      `)
      .replace('#include <fog_fragment>', /* glsl */ `
        #include <fog_fragment>
        float dist = length(cameraPosition - vTerrainWorldPos);
        float aerial = smoothstep(50.0, 155.0, dist) * 0.70;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeColor, clamp(aerial, 0.0, 0.74));
      `);
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

// =========================================================================
// 3. WINDING INLET BROOK RIBBON (Natural sky-reflecting clear brook)
// =========================================================================
function createInletBrookMesh() {
  const segs = 40;
  const positions = [], uvs = [], indices = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = -9.6 - t * 27.5;
    const cx = getStreamCenterX(z);
    const hw = getStreamHalfWidth(z) * 1.25;
    const yL = getTerrainHeight(cx - hw, z);
    const yR = getTerrainHeight(cx + hw, z);
    const yC = getTerrainHeight(cx, z);
    const ySurf = Math.max(WATER_LEVEL + 0.06, Math.max(yL, yR) * 0.35 + yC * 0.65 + 0.28);

    positions.push(cx - hw, ySurf, z, cx + hw, ySurf, z);
    uvs.push(0.0, t * 8.0, 1.0, t * 8.0);
    if (i < segs) {
      const b = i * 2;
      indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    uniforms: { uTime: { value: 0.0 } },
    vertexShader: /* glsl */ `
      out vec2 vUv;
      out vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform float uTime;
      in vec2 vUv;
      in vec3 vWorldPos;
      out vec4 fragColor;
      void main() {
        float edge = smoothstep(0.0, 0.24, vUv.x) * smoothstep(1.0, 0.76, vUv.x);
        float flow = sin(vUv.y * 12.0 + uTime * 3.0) * 0.5 + 0.5;
        float sparkle = pow(sin(vUv.y * 24.0 + uTime * 4.2 + vUv.x * 7.0) * 0.5 + 0.5, 4.0);
        vec3 baseRefl = mix(vec3(0.46, 0.68, 0.86), vec3(0.82, 0.91, 0.98), flow * 0.68);
        vec3 col = baseRefl + vec3(1.0) * sparkle * 0.28;
        float distFade = 1.0 - smoothstep(46.0, 72.0, length(cameraPosition - vWorldPos));
        fragColor = vec4(pow(col, vec3(2.2)), edge * 0.90 * distFade);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

// =========================================================================
// 4. COLORLESS PHYSICALLY-BASED FRESHWATER POND (REAL SCHLICK FRESNEL)
// =========================================================================
export function createMeadowPond(sunDir, renderer) {
  const WATER_W = 34.0;
  const WATER_H = 26.0;
  const WATER_CZ = POND_CENTER_Z;

  // Higher shoreline mesh resolution (96x80) eliminates any faceted polygon edges!
  const geometry = new THREE.PlaneGeometry(WATER_W, WATER_H, 96, 80);
  geometry.rotateX(-Math.PI * 0.5);
  geometry.translate(POND_CENTER_X, WATER_LEVEL, WATER_CZ);

  const pos = geometry.attributes.position;
  const depths = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    depths[i] = Math.max(0.0, WATER_LEVEL - getTerrainHeight(x, z));
  }
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));

  const gpgpu = renderer ? new GPGPUWater(renderer, 256, WATER_W, WATER_H) : null;
  const causticsGen = renderer ? new CausticsGenerator(new THREE.PlaneGeometry(2, 2, 64, 64), 512) : null;

  const isMobileRt = (typeof window !== 'undefined') && (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 520);
  const rtOffW = isMobileRt ? 320 : 512;
  const rtOffH = isMobileRt ? 180 : 288;

  const reflectTarget = new THREE.WebGLRenderTarget(rtOffW, rtOffH, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.HalfFloatType,
  });
  const refractTarget = new THREE.WebGLRenderTarget(rtOffW, rtOffH, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.HalfFloatType,
  });
  refractTarget.depthTexture = new THREE.DepthTexture(rtOffW, rtOffH);
  refractTarget.depthTexture.type = THREE.UnsignedIntType;
  const reflectCam = new THREE.PerspectiveCamera();

  const vertexShader = /* glsl */ `
    in float aDepth;
    uniform sampler2D uWaterSim;
    uniform float uTime;
    out vec3 vWorldPos;
    out vec4 vClipPos;
    out float vDepth;
    out vec2 vSimUv;
    void main() {
      vDepth = aDepth;
      vSimUv = uv;
      vec3 p = position;
      float waveMask = smoothstep(0.0, 0.24, aDepth);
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
    uniform vec3 uSunDir;
    uniform float uTime;
    uniform float uReflectStrength;

    in vec3 vWorldPos;
    in vec4 vClipPos;
    in float vDepth;
    in vec2 vSimUv;
    out vec4 fragColor;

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

    vec3 getPondRippleNormal(vec2 p, float t, float chopAA) {
      float eps = 0.036;
      vec2 uv1 = vec2(p.x * 0.72 + t * 0.10, p.y * 4.20 - t * 0.24);
      vec2 uv2 = vec2(p.x * 1.65 - t * 0.16, p.y * 8.40 + t * 0.30);
      vec2 uv3 = vec2(p.x * 3.50 + t * 0.20, p.y * 15.8 - t * 0.42);
      float w3 = 0.22 * chopAA;
      float h0 = noise(uv1) * 0.46 + noise(uv2) * 0.32 + noise(uv3) * w3;
      float hx = noise(uv1 + vec2(eps, 0.0)) * 0.46 + noise(uv2 + vec2(eps, 0.0)) * 0.32 + noise(uv3 + vec2(eps, 0.0)) * w3;
      float hz = noise(uv1 + vec2(0.0, eps * 1.5)) * 0.46 + noise(uv2 + vec2(0.0, eps * 1.5)) * 0.32 + noise(uv3 + vec2(0.0, eps * 1.5)) * w3;
      float s = 0.034;
      return vec3((h0 - hx) * s / eps, 1.0, (h0 - hz) * s / eps);
    }

    void main() {
      float depth = max(vDepth, 0.0);
      if (depth <= 0.002) discard;

      float foot = max(length(dFdx(vWorldPos.xz)), length(dFdy(vWorldPos.xz)));
      float chopAA = exp(-foot * 7.5);

      vec3 ripN = getPondRippleNormal(vWorldPos.xz, uTime, chopAA);
      vec2 windWarp = ripN.xz * 0.003;
      vec4 sim = texture(uWaterSim, clamp(vSimUv + windWarp, vec2(0.01), vec2(0.99)));
      float shallowDamp = smoothstep(0.02, 0.28, depth);
      vec2 simN = sim.ba * shallowDamp;

      vec2 totalXZ = ripN.xz * mix(0.42, 1.0, shallowDamp) + simN * 1.85;
      vec3 N = normalize(vec3(totalXZ.x, 1.0, totalXZ.y));
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 L = normalize(uSunDir);

      vec2 screenUV = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
      float nCam = 0.2, fCam = 320.0;
      float waterZRaw = gl_FragCoord.z;
      float waterLinD = (2.0 * nCam * fCam) / (fCam + nCam - (waterZRaw * 2.0 - 1.0) * (fCam - nCam));
      float bgZRaw = texture(uRefractDepth, clamp(screenUV, vec2(0.004), vec2(0.996))).r;
      float bgLinD = (2.0 * nCam * fCam) / (fCam + nCam - (bgZRaw * 2.0 - 1.0) * (fCam - nCam));
      float trueThickness = max(0.0, bgLinD - waterLinD);

      vec3 refrView = refract(-V, N, 1.0 / 1.333);
      float cosThetaT = max(0.24, abs(refrView.y));
      float opticalPath = min(max(trueThickness, depth / cosThetaT * 0.55), 4.5);
      vec2 refrXZ = vWorldPos.xz + refrView.xz * min(opticalPath, 2.0) * 0.80;

      float shoreClarity = 1.0 - smoothstep(0.0, 0.85, depth);
      vec2 refrOffset = (N.xz * 0.036 + simN * 0.12) * smoothstep(0.02, 0.28, max(depth, trueThickness * 0.5));
      vec2 refrUV = clamp(screenUV + refrOffset, vec2(0.004), vec2(0.996));
      float refrSampleZ = texture(uRefractDepth, refrUV).r;
      float refrSampleD = (2.0 * nCam * fCam) / (fCam + nCam - (refrSampleZ * 2.0 - 1.0) * (fCam - nCam));
      if (refrSampleD < waterLinD) {
        refrUV = clamp(screenUV, vec2(0.004), vec2(0.996));
        refrSampleD = bgLinD;
      }
      float validThickness = max(0.0, refrSampleD - waterLinD);
      float effectivePath = mix(min(max(validThickness, depth * 0.85), 4.0), depth * 0.90, shoreClarity);

      // Pure colorless clear water revealing sandy/pebbly submerged bed (zero white halo!)
      vec3 sceneUnderLinear = clamp(texture(uRefractMap, refrUV).rgb, vec3(0.0), vec3(1.2));
      vec3 sceneUnderSrgb = pow(sceneUnderLinear, vec3(1.0 / 2.2));
      vec3 bedAlbedo = texture(uPondBedDiff, refrXZ * 0.72).rgb * vec3(0.84, 0.78, 0.66);
      // Clamp submerged bed luminance so sky pixels never bleed as a white shore ring!
      vec3 submergedBed = mix(min(sceneUnderSrgb, vec3(0.68)), bedAlbedo * 0.68, 0.35);

      // Delicate physical underwater caustics (no cyan glow!)
      vec3 causLight = normalize(vec3(L.x * 0.35, max(0.76, L.y + 0.48), L.z * 0.35));
      vec3 refrLight = refract(-causLight, vec3(0.0, 1.0, 0.0), 1.0 / 1.333);
      vec2 poolXZ = vec2(vSimUv.x * 2.0 - 1.0, 1.0 - vSimUv.y * 2.0);
      vec2 causticsUv = clamp((poolXZ - refrLight.xz / refrLight.y) * 0.5 + 0.5, vec2(0.02), vec2(0.98));
      float cVal = max(0.0, texture(uCausticsMap, causticsUv).r - 0.22);
      float softCaus = (cVal * 0.85) / (1.0 + cVal * 2.2);
      submergedBed += vec3(0.98, 0.95, 0.88) * softCaus * smoothstep(0.03, 0.18, validThickness) * exp(-effectivePath * 1.15);

      // True colorless freshwater Beer-Lambert attenuation (no artificial dye)
      vec3 sigmaA = vec3(0.68, 0.48, 0.44);
      vec3 transmittance = exp(-effectivePath * sigmaA);
      vec3 deepNeutral = vec3(0.06, 0.10, 0.14);
      vec3 refractedColor = submergedBed * transmittance + deepNeutral * (vec3(1.0) - transmittance);

      // True dielectric water Schlick Fresnel (IOR 1.333 -> F0 = 0.02)
      float NoV = clamp(dot(N, V), 0.0, 1.0);
      float schlick = 0.02 + 0.98 * pow(1.0 - NoV, 4.2);
      float fresnel = clamp((0.12 + schlick * 1.05) * uReflectStrength, 0.08, 0.95);

      vec2 ndc = (vClipPos.xy / vClipPos.w) * 0.5 + 0.5;
      vec2 reflShift = (vec2(ripN.x * 0.06, ripN.z * 0.14) + vec2(simN.x * 0.32, simN.y * 0.44)) * mix(0.32, 1.0, shallowDamp);
      vec2 baseUV = vec2(ndc.x, 1.0 - ndc.y) + reflShift;
      vec3 reflCol =
        texture(uReflectionMap, clamp(baseUV + vec2(-0.0014, 0.0), 0.004, 0.996)).rgb * 0.22 +
        texture(uReflectionMap, clamp(baseUV,                      0.004, 0.996)).rgb * 0.56 +
        texture(uReflectionMap, clamp(baseUV + vec2( 0.0014, 0.0), 0.004, 0.996)).rgb * 0.22;

      vec3 reflSrgb = pow(max(reflCol, vec3(0.0)), vec3(1.0 / 2.2));
      // Subtle atmospheric lift in reflections so reflected trees don't crush to pure black
      reflSrgb = mix(reflSrgb, reflSrgb * 0.85 + vec3(0.10, 0.18, 0.26), 0.22);

      float shoreReflMask = smoothstep(0.03, 0.34, depth);
      vec3 color = mix(refractedColor, reflSrgb, clamp(fresnel * mix(0.20, 1.0, shoreReflMask), 0.06, 0.92));

      // Crisp natural sunlight glints on horizontal capillary ripples
      vec3 H = normalize(L + V);
      float NoH = max(dot(N, H), 0.0);
      float sunGlint = pow(NoH, 160.0) * 0.55 * chopAA;
      float simCrest = clamp(length(simN) * 1.4, 0.0, 1.0) * 0.20;
      color += vec3(0.98, 0.99, 1.0) * (sunGlint + simCrest) * smoothstep(0.06, 0.24, depth);

      float alpha = smoothstep(0.0, 0.18, depth);
      vec3 linearWater = pow(max(color, vec3(0.0)), vec3(2.2));
      fragColor = vec4(linearWater, alpha);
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
      uRefractMap: { value: refractTarget.texture },
      uRefractDepth: { value: refractTarget.depthTexture },
      uPondBedDiff: { value: REAL_SCANS.pondBedDiff },
      uSunDir: { value: sunDir.clone() },
      uTime: { value: 0.0 },
      uReflectStrength: { value: 0.96 },
    },
    transparent: true,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 2;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  const brookMesh = createInletBrookMesh();
  mesh.add(brookMesh);

  const MAX_SPRAY = 500;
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
        vec3 col = mix(vec3(0.86, 0.93, 0.98), vec3(1.0, 1.0, 1.0), core);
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

  function addDropWorld(wx, wz, radiusMeters = 0.68, strength = -0.28) {
    if (!gpgpu) return;
    const [u, v] = worldToSimUv(wx, wz);
    gpgpu.addDrop(u, v, radiusMeters, strength);
  }

  function addWakeWorld(x0, z0, x1, z1, strength = -0.15, radiusMeters = 0.34) {
    if (!gpgpu) return;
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
  }

  function updateSpray(dt) {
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
    if (anyActive) {
      sprayGeo.attributes.position.needsUpdate = true;
      sprayGeo.attributes.aLife.needsUpdate = true;
      sprayGeo.attributes.aSize.needsUpdate = true;
    }
  }

  const causLightVec = new THREE.Vector3();
  if (gpgpu) {
    addDropWorld(-6.2, -10.2, 0.48, -0.018);
    for (let s = 0; s < 5; s++) gpgpu.step();
    gpgpu.updateNormals();
    if (causticsGen) {
      causLightVec.set(sunDir.x * 0.35, Math.max(0.76, sunDir.y + 0.48), sunDir.z * 0.35).normalize();
      causticsGen.update(renderer, gpgpu.getTexture(), causLightVec);
    }
  }

  const lookDir = new THREE.Vector3();
  const targetPt = new THREE.Vector3();
  let reflFrame = 0;
  let causFrame = 0;
  let reflectExclude = null;
  let skyReflUniform = null;

  mesh.update = (rend, scene, camera, dt) => {
    material.uniforms.uTime.value += dt;
    brookMesh.material.uniforms.uTime.value += dt;
    updateSpray(dt);

    if (gpgpu) {
      const stepped = gpgpu.advance(dt);
      material.uniforms.uWaterSim.value = gpgpu.getTexture();
      if (stepped && causticsGen && ((causFrame++ & 1) === 0)) {
        const sd = material.uniforms.uSunDir.value;
        causLightVec.set(sd.x * 0.35, Math.max(0.76, sd.y + 0.48), sd.z * 0.35).normalize();
        causticsGen.update(rend, gpgpu.getTexture(), causLightVec);
        material.uniforms.uCausticsMap.value = causticsGen.getTexture();
      }
    }

    const fIdx = reflFrame++;
    const stepMod = isMobileRt ? 4 : 2;
    const doRefract = (fIdx === 0) || (fIdx % stepMod === 0);
    const doReflect = (fIdx === 0) || (fIdx % stepMod === (stepMod >> 1));

    if (doRefract) {
      mesh.visible = false;
      if (skyReflUniform) skyReflUniform.value = 1.0;
      const prevTargetRefr = rend.getRenderTarget();
      rend.setRenderTarget(refractTarget);
      rend.clear();
      rend.render(scene, camera);
      rend.setRenderTarget(prevTargetRefr);
      if (skyReflUniform) skyReflUniform.value = 0.0;
      mesh.visible = true;
    }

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
    const prevTarget = rend.getRenderTarget();
    rend.setRenderTarget(reflectTarget);
    rend.clear();
    rend.render(scene, reflectCam);
    rend.setRenderTarget(prevTarget);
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
    setReflectExclude: (obj) => { reflectExclude = obj; },
    setSkyReflUniform: (u) => { skyReflUniform = u; },
  };
}
