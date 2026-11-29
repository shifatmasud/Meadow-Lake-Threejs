import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WATER_LEVEL, SUN_DIRECTION, clamp, getPondSignedDistance, getTerrainHeight } from './assets.js';
import { createMeadowSkyDome, createMeadowTerrain, createMeadowPond } from './world.js';
import { createMeadowTrees } from './trees.js';
import { createMeadowFoliage } from './foliage.js';

const CAMERA_PRESETS = {
  reference: { label: '1:1 Reference', pos: [0.0, 3.65, 17.6],  target: [0.0, 4.10, -18.0] },
  pondSkim:  { label: 'Pond Skim',     pos: [-1.2, 1.55, 10.6], target: [0.0, 2.20, -16.0] },
  rainbow:   { label: 'Rainbow Arch',  pos: [0.0, 2.80, 15.5],  target: [0.0, 8.20, -20.0] },
  overlook:  { label: 'Hill Overlook', pos: [-9.5, 8.80, 22.0], target: [0.0, 1.40, -10.0] },
};

function createMeadowAudioEngine() {
  let ctx = null, masterGain = null, windGain = null, windFilter = null, brookGain = null, delayNode = null;
  let enabled = false, initialized = false, lastDropMs = 0;
  const PENTATONIC = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

  function makeNoiseBuffer(audioCtx, pink) {
    const len = audioCtx.sampleRate * 3;
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      if (pink) {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
        b6 = white * 0.115926;
      } else {
        data[i] = white * 0.14;
      }
    }
    return buf;
  }

  function init() {
    if (initialized) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      masterGain = ctx.createGain();
      masterGain.gain.value = 0.0;
      masterGain.connect(ctx.destination);

      const pinkBuf = makeNoiseBuffer(ctx, true);

      const brookSrc = ctx.createBufferSource();
      brookSrc.buffer = pinkBuf; brookSrc.loop = true;
      const brookFilter = ctx.createBiquadFilter();
      brookFilter.type = 'bandpass'; brookFilter.frequency.value = 540; brookFilter.Q.value = 0.7;
      brookGain = ctx.createGain(); brookGain.gain.value = 0.24;
      brookSrc.connect(brookFilter); brookFilter.connect(brookGain); brookGain.connect(masterGain);
      brookSrc.start();

      const windSrc = ctx.createBufferSource();
      windSrc.buffer = pinkBuf; windSrc.loop = true;
      windFilter = ctx.createBiquadFilter(); windFilter.type = 'lowpass'; windFilter.frequency.value = 320;
      windGain = ctx.createGain(); windGain.gain.value = 0.22;
      windSrc.connect(windFilter); windFilter.connect(windGain); windGain.connect(masterGain);
      windSrc.start();

      delayNode = ctx.createDelay(0.6); delayNode.delayTime.value = 0.26;
      const fb = ctx.createGain(); fb.gain.value = 0.28;
      const delayLp = ctx.createBiquadFilter(); delayLp.type = 'lowpass'; delayLp.frequency.value = 1600;
      delayNode.connect(delayLp); delayLp.connect(fb); fb.connect(delayNode); delayLp.connect(masterGain);

      initialized = true;
      return true;
    } catch (e) { return false; }
  }

  return {
    setEnabled(on) {
      enabled = !!on;
      if (enabled && !init()) return false;
      if (!ctx || !masterGain) return false;
      try {
        if (enabled && ctx.state === 'suspended') ctx.resume();
        const now = ctx.currentTime;
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(enabled ? 0.54 : 0.0, now, 0.25);
      } catch (e) {}
      return enabled;
    },
    updateScrub(velocity) {
      if (!enabled || !ctx || !windFilter) return;
      const now = ctx.currentTime;
      const v = Math.min(1.0, Math.max(0.0, velocity));
      windFilter.frequency.setTargetAtTime(320 + v * 280, now, 0.14);
    },
    triggerWaterDrop(panX, intensity) {
      if (!enabled || !ctx || !masterGain) return;
      const nowMs = performance.now();
      if (nowMs - lastDropMs < 130) return;
      lastDropMs = nowMs;
      try {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        const note = PENTATONIC[Math.floor(Math.random() * PENTATONIC.length)];
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note * 0.90, now);
        osc.frequency.exponentialRampToValueAtTime(note, now + 0.05);
        const amp = Math.min(0.11, 0.035 + intensity * 0.065);
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(amp, now + 0.018);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
        osc.connect(env);
        if (typeof ctx.createStereoPanner === 'function') {
          const panner = ctx.createStereoPanner();
          panner.pan.value = Math.max(-0.85, Math.min(0.85, panX));
          env.connect(panner); panner.connect(masterGain);
          if (delayNode) panner.connect(delayNode);
        } else {
          env.connect(masterGain);
          if (delayNode) env.connect(delayNode);
        }
        osc.start(now); osc.stop(now + 0.68);
      } catch (e) {}
    },
  };
}

function initRainbowMeadowScene() {
  const root = document.getElementById('root');
  if (!root) return;

  const container = document.createElement('div');
  container.style.cssText = 'width:100%;height:100%;position:relative;';
  root.appendChild(container);

  const width = container.clientWidth || window.innerWidth || 1280;
  const height = container.clientHeight || window.innerHeight || 720;

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  const isMobileDev = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 520;
  // Shade Device Lab Galaxy M02s hard pixel budget: <= 329,600 canvas pixels on mobile
  const getDpr = (w = container.clientWidth || window.innerWidth || 1280, h = container.clientHeight || window.innerHeight || 720) => {
    const raw = window.devicePixelRatio || 1;
    if (isMobileDev) {
      const maxDprForBudget = Math.sqrt(328000 / Math.max(1, w * h));
      return Math.min(raw, 1.0, maxDprForBudget);
    }
    return Math.min(raw, 1.2);
  };
  let curDpr = getDpr(width, height);
  renderer.setPixelRatio(curDpr);
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#a4c2d8', 58, 225);

  const camera = new THREE.PerspectiveCamera(49, width / height, 0.2, 320);
  camera.position.set(...CAMERA_PRESETS.reference.pos);
  camera.lookAt(...CAMERA_PRESETS.reference.target);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...CAMERA_PRESETS.reference.target);
  controls.enableDamping = true;
  controls.enabled = false;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.minDistance = 6;
  controls.maxDistance = 58;
  controls.update();

  // Airy, sunlit meadow daylight rig (strong sky hemisphere fill so shadows stay luminous!)
  scene.add(new THREE.HemisphereLight('#bfe4ff', '#7d923a', 1.62));

  const sunLight = new THREE.DirectionalLight('#fff2cc', 4.10);
  sunLight.position.copy(SUN_DIRECTION).multiplyScalar(75);
  sunLight.target.position.set(0.0, 0.0, -4.0);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(isMobileDev ? 1024 : 2048, isMobileDev ? 1024 : 2048);
  sunLight.shadow.radius = 2.4;
  sunLight.shadow.bias = -0.00045;
  sunLight.shadow.normalBias = 0.035;
  Object.assign(sunLight.shadow.camera, { left: -34, right: 34, top: 28, bottom: -26, near: 20, far: 145 });
  scene.add(sunLight);
  scene.add(sunLight.target);

  const skyFill = new THREE.DirectionalLight('#a2d0f8', 0.56);
  skyFill.position.set(18, 22, -24);
  scene.add(skyFill);

  const sky = createMeadowSkyDome(SUN_DIRECTION);
  scene.add(sky);
  scene.add(createMeadowTerrain(SUN_DIRECTION));

  const trees = createMeadowTrees(SUN_DIRECTION);
  scene.add(trees.group);

  const foliage = createMeadowFoliage(SUN_DIRECTION, trees.windUniforms);
  scene.add(foliage.group);

  const water = createMeadowPond(SUN_DIRECTION, renderer);
  water.setReflectExclude(null);
  water.setSkyReflUniform(sky.material.uniforms.uFastRefl);
  scene.add(water.mesh);

  renderer.shadowMap.needsUpdate = true;

  const rtW = Math.max(1, Math.round(width * curDpr)), rtH = Math.max(1, Math.round(height * curDpr));
  const postRT = new THREE.WebGLRenderTarget(rtW, rtH, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.HalfFloatType });
  postRT.depthTexture = new THREE.DepthTexture(rtW, rtH);
  postRT.depthTexture.type = THREE.UnsignedIntType;
  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const postMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDiffuse:     { value: postRT.texture },
      tDepth:       { value: postRT.depthTexture },
      uTexelSize:   { value: new THREE.Vector2(1.0 / rtW, 1.0 / rtH) },
      uBloomWeight: { value: 0.14 },
      uExposure:    { value: 1.30 },
    },
    vertexShader: /* glsl */ `out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D tDiffuse;
      uniform sampler2D tDepth;
      uniform vec2 uTexelSize;
      uniform float uBloomWeight;
      uniform float uExposure;
      in vec2 vUv;
      out vec4 fragColor;

      float getLinearDepth(vec2 uv) {
        float z = texture(tDepth, clamp(uv, vec2(0.002), vec2(0.998))).r;
        float n = 0.2, f = 320.0;
        return (2.0 * n * f) / (f + n - (z * 2.0 - 1.0) * (f - n));
      }

      void main() {
        vec3 col = texture(tDiffuse, vUv).rgb;
        float centerDepth = getLinearDepth(vUv);

        float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (centerDepth < 45.0) {
          float occ = 0.0;
          float aoRad = clamp(0.009 * (10.0 / max(centerDepth, 3.0)), 0.0025, 0.011);
          float ang0 = ign * 1.570796;
          float ca = cos(ang0), sa = sin(ang0);
          mat2 rot = mat2(ca, -sa, sa, ca);
          vec2 aoDirs[4] = vec2[4](vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0));
          for (int k = 0; k < 4; k++) {
            float sDepth = getLinearDepth(vUv + (rot * aoDirs[k]) * aoRad);
            float diff = centerDepth - sDepth;
            occ += smoothstep(0.06, 0.38, diff) * smoothstep(1.25, 0.20, abs(diff));
          }
          float ssao = 1.0 - clamp((occ * 0.25) * 0.24, 0.0, 0.16);
          col *= mix(vec3(0.82, 0.88, 0.82), vec3(1.0), ssao);
        }

        vec2 off = uTexelSize * 4.5;
        vec3 bloom = vec3(0.0);
        vec2 taps[4] = vec2[4](vec2(0.85, 0.85), vec2(-0.85, 0.85), vec2(0.85, -0.85), vec2(-0.85, -0.85));
        for (int j = 0; j < 4; j++) {
          vec3 bs = texture(tDiffuse, clamp(vUv + taps[j] * off, vec2(0.002), vec2(0.998))).rgb;
          float bl = dot(bs, vec3(0.299, 0.587, 0.114));
          bloom += bs * smoothstep(0.76, 1.28, bl);
        }
        col += (bloom * 0.25) * uBloomWeight;

        col *= 1.0 - dot(vUv - 0.5, vUv - 0.5) * 0.10;
        col *= uExposure;
        const mat3 acesM1 = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
        const mat3 acesM2 = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
        vec3 av = acesM1 * col;
        col = clamp(acesM2 * ((av * (av + 0.0245786) - 0.000090537) / (av * (0.983729 * av + 0.4329510) + 0.238081)), 0.0, 1.0);
        col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));

        // Ultra-realistic photographic 3-way film grading (eliminates CGI/cartoon oversaturation)
        float luma = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 shadowTint = vec3(0.94, 0.97, 1.02);
        vec3 hiTint     = vec3(1.03, 1.01, 0.95);
        col *= mix(shadowTint, hiTint, smoothstep(0.18, 0.84, luma));
        col = mix(vec3(luma), col, 0.99);
        col = mix(col + vec3(0.012, 0.014, 0.012), col, smoothstep(0.0, 0.30, luma));
        col = mix(col, col * col * (3.0 - 2.0 * col), 0.12);
        fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }
    `,
  });
  postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat));

  const audioEngine = createMeadowAudioEngine();

  let windAmp = 0.12;
  let sunScrub = 0.5;
  let orbitLocked = true;
  let soundOn = false;
  let panelOpen = false;
  let camAnimId = 0;

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2(0, 0);
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -WATER_LEVEL);
  const waterHit = new THREE.Vector3();
  let lastWakeMs = 0, lastHitX = 999, lastHitZ = 999, lastPtrX = 0, lastPtrY = 0;
  let scrubWindBoost = 0, targetParallaxX = 0, targetParallaxY = 0, curParallaxX = 0, curParallaxY = 0;
  let isDraggingOrbit = false, waterElapsed = 0, downX = 0, downY = 0;

  function intersectWater(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    pointerNdc.set(nx, ny);
    raycaster.setFromCamera(pointerNdc, camera);
    if (raycaster.ray.intersectPlane(waterPlane, waterHit)) {
      if (getPondSignedDistance(waterHit.x, waterHit.z) < 0.15) {
        return { x: waterHit.x, z: waterHit.z, nx, ny };
      }
    }
    return { x: null, z: null, nx, ny };
  }

  let lastMainCalls = 0, lastMainTris = 0;
  function triggerClickRipple(clientX, clientY) {
    const hit = intersectWater(clientX, clientY);
    if (!hit || hit.x === null) return;
    water.addDropWorld(hit.x, hit.z, 0.62, -0.24);
    water.spawnSpray(hit.x, hit.z, 54, 1.0);
    audioEngine.triggerWaterDrop(hit.nx, 0.88);
  }

  function handleWakeTrail(clientX, clientY, isTouch) {
    const hit = intersectWater(clientX, clientY);
    if (!hit) return;
    const dx = hit.nx - lastPtrX, dy = hit.ny - lastPtrY;
    const speed = Math.min(1.0, Math.hypot(dx, dy) * (isTouch ? 16.0 : 12.0));
    lastPtrX = hit.nx; lastPtrY = hit.ny;
    scrubWindBoost = Math.min(0.24, scrubWindBoost + speed * 0.10);
    if (!isDraggingOrbit) { targetParallaxX = hit.nx * 0.12; targetParallaxY = hit.ny * 0.05; }
    audioEngine.updateScrub(speed);

    if (hit.x !== null) {
      const nowMs = performance.now();
      if (lastHitX > 500) { lastHitX = hit.x; lastHitZ = hit.z; return; }
      const vx = hit.x - lastHitX, vz = hit.z - lastHitZ;
      const moveDist = Math.hypot(vx, vz);
      if (nowMs - lastWakeMs > 12 && moveDist > 0.025) {
        const prevX = lastHitX, prevZ = lastHitZ;
        lastWakeMs = nowMs; lastHitX = hit.x; lastHitZ = hit.z;
        const wakeStrength = (isTouch ? -0.135 : -0.115) * (0.76 + 0.45 * speed);
        water.addWakeWorld(prevX, prevZ, hit.x, hit.z, wakeStrength, 0.30);
        if (speed > 0.32) water.spawnSpray(hit.x, hit.z, 6, 0.36 + speed * 0.34, vx / moveDist, vz / moveDist);
      }
    } else {
      lastHitX = 999; lastHitZ = 999;
    }
  }

  const debugApi = {
    getTerrainHeight,
    triggerRippleNdc: (nx, ny) => {
      const rect = renderer.domElement.getBoundingClientRect();
      triggerClickRipple(rect.left + (nx * 0.5 + 0.5) * rect.width, rect.top + (-ny * 0.5 + 0.5) * rect.height);
    },
    scrubWakeNdc: (nx, ny) => {
      const rect = renderer.domElement.getBoundingClientRect();
      handleWakeTrail(rect.left + (nx * 0.5 + 0.5) * rect.width, rect.top + (-ny * 0.5 + 0.5) * rect.height, true);
    },
    setCamera: (px, py, pz, tx, ty, tz) => {
      camera.position.set(px, py, pz);
      controls.target.set(tx, ty, tz);
      camera.lookAt(tx, ty, tz);
      controls.update();
    },
    getStats: () => ({
      calls: lastMainCalls,
      triangles: lastMainTris,
      programs: renderer.info.programs ? renderer.info.programs.length : 0,
      dpr: renderer.getPixelRatio(),
    }),
  };
  window.__meadow = debugApi;
  window.__forest = debugApi;

  const domEl = renderer.domElement;
  domEl.addEventListener('pointerdown', (e) => {
    isDraggingOrbit = true; downX = e.clientX; downY = e.clientY;
    const hit = intersectWater(e.clientX, e.clientY);
    if (hit && hit.x !== null) { lastHitX = hit.x; lastHitZ = hit.z; lastPtrX = hit.nx; lastPtrY = hit.ny; }
  }, { passive: true });
  window.addEventListener('pointerup', (e) => {
    isDraggingOrbit = false;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) < 10) triggerClickRipple(e.clientX, e.clientY);
    lastHitX = 999; lastHitZ = 999;
  }, { passive: true });
  window.addEventListener('pointercancel', () => { isDraggingOrbit = false; lastHitX = 999; lastHitZ = 999; }, { passive: true });
  domEl.addEventListener('pointermove', (e) => { handleWakeTrail(e.clientX, e.clientY, e.pointerType === 'touch'); }, { passive: true });

  const hudPill = document.createElement('button');
  hudPill.className = 'hud-pill';
  hudPill.type = 'button';
  hudPill.innerHTML = '<span style="width:7px;height:7px;border-radius:50%;background:#6ec6ff;display:inline-block"></span><span id="studio-lbl">Meadow Studio</span>';
  container.appendChild(hudPill);

  const dock = document.createElement('div');
  dock.className = 'scrub-dock';
  dock.innerHTML = `
    <button id="btn-orbit" class="sound-btn" type="button" title="Toggle Orbit Camera">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path id="lock-arc" d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
      <span id="orbit-lbl">Locked</span>
    </button>
    <button id="btn-sound" class="sound-btn" type="button">
      <span id="sound-dot" style="width:6px;height:6px;border-radius:50%;background:#ffd97d;display:inline-block"></span>
      <span id="sound-lbl">Sound</span>
    </button>
    <label class="scrub-wrap">
      <span>Sun Arc</span>
      <input id="inp-sun" class="scrub-slider" type="range" min="0" max="1" step="0.01" value="0.50" />
    </label>
    <span id="scrub-hint" class="scrub-hint">Tap Ripple · Drag Wake</span>
  `;
  container.appendChild(dock);

  const panel = document.createElement('div');
  panel.className = 'hud-panel';
  panel.style.display = 'none';
  const presetBtnsHtml = Object.entries(CAMERA_PRESETS)
    .map(([k, p]) => `<button type="button" class="preset-btn ${k === 'reference' ? 'active' : ''}" data-preset="${k}">${p.label}</button>`)
    .join('');
  panel.innerHTML = `
    <div class="hud-title">Camera Presets</div>
    <div class="preset-grid">${presetBtnsHtml}</div>
    <div class="slider-row">
      <div class="slider-label"><span>Meadow Breeze</span><span id="val-wind">0.12</span></div>
      <input id="inp-wind" type="range" min="0" max="0.40" step="0.01" value="0.12" />
    </div>
    <div class="slider-row">
      <div class="slider-label"><span>Rainbow Glow</span><span id="val-bow">100%</span></div>
      <input id="inp-bow" type="range" min="0" max="1.6" step="0.05" value="1.00" />
    </div>
    <div class="slider-row">
      <div class="slider-label"><span>Pond Reflection</span><span id="val-refl">94%</span></div>
      <input id="inp-refl" type="range" min="0.2" max="1.3" step="0.05" value="0.94" />
    </div>
    <div class="slider-row">
      <div class="slider-label"><span>Daylight Exposure</span><span id="val-exp">1.14</span></div>
      <input id="inp-exp" type="range" min="0.85" max="1.45" step="0.02" value="1.14" />
    </div>
    <div class="badge-row"><span>Three.js 0.187.0 WebGL2</span><span>Meadow Lake Threejs</span></div>
  `;
  container.appendChild(panel);

  hudPill.addEventListener('click', () => {
    panelOpen = !panelOpen;
    panel.style.display = panelOpen ? 'block' : 'none';
    document.getElementById('studio-lbl').textContent = panelOpen ? 'Close Studio' : 'Meadow Studio';
  });

  document.getElementById('btn-orbit').addEventListener('click', () => {
    orbitLocked = !orbitLocked;
    controls.enabled = !orbitLocked;
    document.getElementById('btn-orbit').classList.toggle('on', !orbitLocked);
    document.getElementById('orbit-lbl').textContent = orbitLocked ? 'Locked' : 'Orbit';
    document.getElementById('lock-arc').setAttribute('d', orbitLocked ? 'M8 11V7a4 4 0 0 1 8 0v4' : 'M8 11V7a4 4 0 0 1 7.6-1.7');
    document.getElementById('scrub-hint').textContent = orbitLocked ? 'Tap Ripple · Drag Wake' : 'Orbit Free · Tap Water';
  });

  document.getElementById('btn-sound').addEventListener('click', () => {
    soundOn = !soundOn;
    audioEngine.setEnabled(soundOn);
    document.getElementById('btn-sound').classList.toggle('on', soundOn);
    document.getElementById('sound-lbl').textContent = soundOn ? 'Sound On' : 'Sound';
    document.getElementById('sound-dot').style.background = soundOn ? '#6ec6ff' : '#ffd97d';
  });

  document.getElementById('inp-sun').addEventListener('input', (e) => {
    sunScrub = parseFloat(e.target.value);
    const d = sunScrub - 0.5;
    const newDir = new THREE.Vector3(-0.62 + d * 0.72, clamp(0.46 - Math.abs(d) * 0.22, 0.22, 0.60), 0.63).normalize();
    sunLight.position.copy(newDir).multiplyScalar(75);
    sky.material.uniforms.uSunDir.value.copy(newDir);
    water.material.uniforms.uSunDir.value.copy(newDir);
    renderer.shadowMap.needsUpdate = true;
  });

  panel.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-preset');
      const preset = CAMERA_PRESETS[key];
      if (!preset) return;
      panel.querySelectorAll('.preset-btn').forEach((b) => b.classList.toggle('active', b === btn));
      cancelAnimationFrame(camAnimId);
      const startPos = camera.position.clone(), endPos = new THREE.Vector3(...preset.pos);
      const startTgt = controls.target.clone(), endTgt = new THREE.Vector3(...preset.target);
      let t = 0;
      const stepCam = () => {
        t = Math.min(1, t + 0.05);
        const ease = 1 - Math.pow(1 - t, 3);
        camera.position.lerpVectors(startPos, endPos, ease);
        controls.target.lerpVectors(startTgt, endTgt, ease);
        controls.update();
        if (t < 1) camAnimId = requestAnimationFrame(stepCam);
      };
      camAnimId = requestAnimationFrame(stepCam);
    });
  });

  document.getElementById('inp-wind').addEventListener('input', (e) => {
    windAmp = parseFloat(e.target.value);
    trees.windUniforms.uWindAmp.value = windAmp;
    document.getElementById('val-wind').textContent = windAmp.toFixed(2);
  });
  document.getElementById('inp-bow').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    sky.material.uniforms.uRainbowStrength.value = v;
    document.getElementById('val-bow').textContent = Math.round(v * 100) + '%';
  });
  document.getElementById('inp-refl').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    water.material.uniforms.uReflectStrength.value = v;
    document.getElementById('val-refl').textContent = Math.round(v * 100) + '%';
  });
  document.getElementById('inp-exp').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    postMat.uniforms.uExposure.value = v;
    document.getElementById('val-exp').textContent = v.toFixed(2);
  });

  function renderWithPostFX() {
    renderer.setRenderTarget(postRT);
    renderer.render(scene, camera);
    lastMainCalls = renderer.info.render.calls;
    lastMainTris = renderer.info.render.triangles;
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
  }

  let lastTime = performance.now(), smoothDt = 0.016, dprCooldown = 0, dprScale = 1.0;
  const animate = (now) => {
    requestAnimationFrame(animate);
    const dt = Math.min((now - lastTime) * 0.001, 0.05);
    lastTime = now;
    waterElapsed += dt;
    scrubWindBoost = Math.max(0, scrubWindBoost - dt * 0.18);
    trees.windUniforms.uWindAmp.value = Math.min(0.42, windAmp + scrubWindBoost);
    curParallaxX += (targetParallaxX - curParallaxX) * Math.min(1, dt * 4.0);
    curParallaxY += (targetParallaxY - curParallaxY) * Math.min(1, dt * 4.0);
    sky.update(dt);
    trees.update(now * 0.001);
    controls.update();
    if (!isDraggingOrbit && (Math.abs(curParallaxX) > 0.0005 || Math.abs(curParallaxY) > 0.0005)) {
      camera.position.x += curParallaxX * 0.012;
      camera.position.y += curParallaxY * 0.010;
    }
    water.mesh.update(renderer, scene, camera, dt);
    renderWithPostFX();

    smoothDt = smoothDt * 0.92 + dt * 0.08;
    dprCooldown = Math.max(0, dprCooldown - dt);
    if (dprCooldown <= 0 && waterElapsed > 2.5) {
      const cw = container.clientWidth || window.innerWidth, ch = container.clientHeight || window.innerHeight;
      const baseDpr = getDpr(cw, ch);
      let nextScale = dprScale;
      if (smoothDt > 0.032 && dprScale > 0.78) nextScale = Math.max(0.78, dprScale - 0.12);
      else if (smoothDt < 0.019 && dprScale < 1.0) nextScale = Math.min(1.0, dprScale + 0.08);
      if (Math.abs(nextScale - dprScale) > 0.01) {
        dprScale = nextScale;
        curDpr = baseDpr * dprScale;
        renderer.setPixelRatio(curDpr);
        renderer.setSize(cw, ch, false);
        const nW = Math.max(1, Math.round(cw * curDpr)), nH = Math.max(1, Math.round(ch * curDpr));
        postRT.setSize(nW, nH);
        postMat.uniforms.uTexelSize.value.set(1.0 / nW, 1.0 / nH);
        dprCooldown = 1.8;
      }
    }
  };
  requestAnimationFrame(animate);

  window.addEventListener('resize', () => {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    camera.aspect = w / h; camera.updateProjectionMatrix();
    curDpr = getDpr(w, h) * dprScale;
    renderer.setPixelRatio(curDpr);
    renderer.setSize(w, h);
    const nW = Math.max(1, Math.round(w * curDpr)), nH = Math.max(1, Math.round(h * curDpr));
    postRT.setSize(nW, nH);
    postMat.uniforms.uTexelSize.value.set(1.0 / nW, 1.0 / nH);
  });
}

initRainbowMeadowScene();
