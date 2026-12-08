import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WATER_LEVEL, SUN_DIRECTION, DEFAULT_DAYTIME_EXPOSURE, CLOUD_SHADOW_UNIFORMS, BAKED_GROUND_UNIFORMS, BAKED_GROUND_BOUNDS, POST_GRADE_UNIFORMS, onTerrainTexturesReady, clamp, getPondSignedDistance, getTerrainHeight, applyScanAnisotropy } from './assets.js';
import { createMeadowSkyDome, createMeadowTerrain, createMeadowPond } from './world.js';
import { createMeadowTrees } from './trees.js';
import { createMeadowFoliage } from './foliage.js';

const CAMERA_PRESETS = {
  vista:    { label: 'Peaceful Vista', pos: [-6.4, 4.15, 15.8],  target: [0.6, 3.10, -18.0] },
  meadow:   { label: 'Meadow Walk',  pos: [-3.8, 1.35, 11.2],  target: [4.0, 2.20, -16.0] },
  mirror:   { label: 'Lake Mirror',  pos: [8.8,  1.85,  8.6],  target: [-4.5, 2.60, -16.0] },
  overlook: { label: 'Valley Ridge', pos: [-16.5, 7.60, 19.5], target: [1.5, 1.60, -12.0] },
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

function initMeadowLakeScene() {
  const root = document.getElementById('root');
  if (!root) return;

  const container = document.createElement('div');
  container.style.cssText = 'width:100%;height:100%;position:relative;overflow:hidden;';
  root.appendChild(container);

  const width = container.clientWidth || window.innerWidth || 1280;
  const height = container.clientHeight || window.innerHeight || 720;

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  applyScanAnisotropy(renderer.capabilities.getMaxAnisotropy());
  const MAX_CANVAS_PIXELS = 460000;
  const getDpr = (w, h) => {
    const raw = Math.min(window.devicePixelRatio || 1, 1.2);
    const area = Math.max(1, (w || 1) * (h || 1));
    return Math.min(raw, Math.sqrt(MAX_CANVAS_PIXELS / area));
  };
  let curDpr = getDpr(width, height);
  renderer.setPixelRatio(curDpr);
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  // Startup-Baked 1024x1024 Ground Albedo + PCFSoft Tree Shadows + Contact AO RT (uBakedGround)
  const bakedGroundRT = new THREE.WebGLRenderTarget(1024, 1024, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
  });
  bakedGroundRT.texture.wrapS = THREE.ClampToEdgeWrapping;
  bakedGroundRT.texture.wrapT = THREE.ClampToEdgeWrapping;
  const halfBG = BAKED_GROUND_BOUNDS.size * 0.5;
  const bakeGroundCam = new THREE.OrthographicCamera(-halfBG, halfBG, halfBG, -halfBG, 1, 200);
  bakeGroundCam.position.set(BAKED_GROUND_BOUNDS.centerX, 80, BAKED_GROUND_BOUNDS.centerZ);
  bakeGroundCam.up.set(0, 0, -1);
  bakeGroundCam.lookAt(BAKED_GROUND_BOUNDS.centerX, 0, BAKED_GROUND_BOUNDS.centerZ);
  bakeGroundCam.updateMatrixWorld();

  let bakedGroundCount = 0;
  let pendingGroundBake = true;
  function bakeGround() {
    if (!terrain.bakeMesh) return;
    const prevTarget = renderer.getRenderTarget();
    const prevFog = scene.fog;
    scene.fog = null;
    sky.visible = false;
    terrain.visible = false;
    trees.group.visible = false;
    foliage.group.visible = false;
    water.mesh.visible = false;
    terrain.bakeMesh.visible = true;

    POST_GRADE_UNIFORMS.uDirectOutput.value = 0.0;
    renderer.setRenderTarget(bakedGroundRT);
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.render(scene, bakeGroundCam);
    renderer.setRenderTarget(prevTarget);
    POST_GRADE_UNIFORMS.uDirectOutput.value = 1.0;

    terrain.bakeMesh.visible = false;
    sky.visible = true;
    terrain.visible = true;
    trees.group.visible = true;
    foliage.group.visible = true;
    water.mesh.visible = true;
    scene.fog = prevFog;

    BAKED_GROUND_UNIFORMS.uBakedGround.value = bakedGroundRT.texture;
    BAKED_GROUND_UNIFORMS.uUseBakedGround.value = 1.0;
    bakedGroundCount++;
    pendingGroundBake = false;
  }
  onTerrainTexturesReady(() => { pendingGroundBake = true; });
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#b8d6dc', 92, 300);

  const getVistaFraming = (w, h) => {
    const isPortrait = (w / Math.max(1, h)) < 0.75;
    return isPortrait
      ? { fov: 55, pos: [-5.4, 5.20, 16.4], target: [-0.2, 0.45, -18.5] }
      : { fov: 46, pos: CAMERA_PRESETS.vista.pos, target: CAMERA_PRESETS.vista.target };
  };
  const initVista = getVistaFraming(width, height);
  const camera = new THREE.PerspectiveCamera(initVista.fov, width / height, 0.2, 320);
  camera.position.set(...initVista.pos);
  camera.lookAt(...initVista.target);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...initVista.target);
  controls.enableDamping = true;
  controls.enabled = false;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.minDistance = 6;
  controls.maxDistance = 58;
  controls.update();

  // Radiant cerulean summer sky dome + natural warm olive-meadow ground bounce + warm sunlit daytime sun
  scene.add(new THREE.HemisphereLight('#78b4e6', '#566b32', 1.78));

  const sunLight = new THREE.DirectionalLight('#fff4da', 5.65);
  sunLight.position.copy(SUN_DIRECTION).multiplyScalar(78);
  sunLight.target.position.set(0.0, 0.0, -6.0);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.radius = 2.6;
  sunLight.shadow.bias = -0.00050;
  sunLight.shadow.normalBias = 0.055;
  Object.assign(
    sunLight.shadow.camera,
    { left: -46, right: 46, top: 36, bottom: -36, near: 18, far: 160 }
  );
  scene.add(sunLight);
  scene.add(sunLight.target);

  const skyFill = new THREE.DirectionalLight('#8ac0ea', 0.56);
  skyFill.position.set(22, 20, -24);
  scene.add(skyFill);

  const sky = createMeadowSkyDome(SUN_DIRECTION);
  scene.add(sky);
  const terrain = createMeadowTerrain(SUN_DIRECTION);
  scene.add(terrain);
  if (terrain.bakeMesh) scene.add(terrain.bakeMesh);

  const trees = createMeadowTrees(SUN_DIRECTION);
  scene.add(trees.group);

  const foliage = createMeadowFoliage(SUN_DIRECTION, trees.windUniforms);
  scene.add(foliage.group);

  const water = createMeadowPond(SUN_DIRECTION, renderer);
  water.setReflectExclude(foliage.group);
  water.setRefractOnlyHide([trees.group, sky]);
  water.setSkyReflUniform(sky.material.uniforms.uFastRefl);
  scene.add(water.mesh);

  renderer.shadowMap.needsUpdate = true;

  const audioEngine = createMeadowAudioEngine();

  let windAmp = 0.14;
  let sunScrub = 0.45;
  let orbitLocked = true;
  let soundOn = false;
  let panelOpen = false;
  let cameraGoal = null;

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2(0, 0);
  const waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -WATER_LEVEL);
  const waterHit = new THREE.Vector3();
  let lastWakeMs = 0, lastHitX = 999, lastHitZ = 999, lastPtrX = 0, lastPtrY = 0;
  let scrubWindBoost = 0;
  let isDraggingOrbit = false, waterElapsed = 0, downX = 0, downY = 0;

  let cachedRect = container.getBoundingClientRect();
  function intersectWater(clientX, clientY) {
    const rect = cachedRect;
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
      cachedRect = container.getBoundingClientRect();
      const rect = cachedRect;
      triggerClickRipple(rect.left + (nx * 0.5 + 0.5) * rect.width, rect.top + (-ny * 0.5 + 0.5) * rect.height);
    },
    scrubWakeNdc: (nx, ny) => {
      cachedRect = container.getBoundingClientRect();
      const rect = cachedRect;
      handleWakeTrail(rect.left + (nx * 0.5 + 0.5) * rect.width, rect.top + (-ny * 0.5 + 0.5) * rect.height, true);
    },
    setCamera: (px, py, pz, tx, ty, tz) => {
      cameraGoal = null;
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
      canvasWidth: renderer.domElement.width,
      canvasHeight: renderer.domElement.height,
      canvasPixels: renderer.domElement.width * renderer.domElement.height,
      simAwake: water.isSimAwake ? water.isSimAwake() : false,
      skyBakeCount: sky.skyBakeCount || 0,
      bakedGroundCount,
      reflectionRenderCount: water.getReflectionRenderCount ? water.getReflectionRenderCount() : 0,
      antialias: !!(renderer.getContextAttributes && renderer.getContextAttributes().antialias),
    }),
  };
  window.__meadow = debugApi;
  window.__forest = debugApi;

  const domEl = renderer.domElement;
  domEl.addEventListener('pointerdown', (e) => {
    cachedRect = container.getBoundingClientRect();
    cameraGoal = null;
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
  let lastMoveMs = 0;
  domEl.addEventListener('pointermove', (e) => {
    const t = performance.now();
    if (t - lastMoveMs < 16) return;
    lastMoveMs = t;
    handleWakeTrail(e.clientX, e.clientY, e.pointerType === 'touch');
  }, { passive: true });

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
      <input id="inp-sun" class="scrub-slider" type="range" min="0" max="1" step="0.01" value="0.45" />
    </label>
    <span id="scrub-hint" class="scrub-hint">Tap Ripple · Drag Wake</span>
  `;
  container.appendChild(dock);

  const panel = document.createElement('div');
  panel.className = 'hud-panel';
  panel.style.display = 'none';
  const presetBtnsHtml = Object.entries(CAMERA_PRESETS)
    .map(([k, p]) => `<button type="button" class="preset-btn ${k === 'vista' ? 'active' : ''}" data-preset="${k}">${p.label}</button>`)
    .join('');
  panel.innerHTML = `
    <div class="hud-title">Camera Presets</div>
    <div class="preset-grid">${presetBtnsHtml}</div>
    <div class="slider-row">
      <div class="slider-label"><span>Volumetric Clouds</span><span id="val-clouds">16%</span></div>
      <input id="inp-clouds" type="range" min="0" max="1" step="0.02" value="0.16" />
    </div>
    <div class="slider-row">
      <div class="slider-label"><span>Meadow Breeze</span><span id="val-wind">0.14</span></div>
      <input id="inp-wind" type="range" min="0" max="0.40" step="0.01" value="0.14" />
    </div>
    <div class="slider-row">
      <div class="slider-label"><span>Rainbow Veil</span><span id="val-bow">100%</span></div>
      <input id="inp-bow" type="range" min="0" max="1.4" step="0.05" value="1.0" />
    </div>
    <div class="slider-row">
      <div class="slider-label"><span>Daylight Exposure</span><span id="val-exp">1.24</span></div>
      <input id="inp-exp" type="range" min="0.80" max="1.85" step="0.02" value="1.24" />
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
    const d = sunScrub - 0.45;
    const newDir = new THREE.Vector3(-0.74 + d * 0.95, clamp(0.34 + Math.sin(sunScrub * Math.PI) * 0.18 - 0.12, 0.14, 0.56), 0.58 - d * 0.25).normalize();
    sunLight.position.copy(newDir).multiplyScalar(78);
    CLOUD_SHADOW_UNIFORMS.uSunDir.value.copy(newDir);
    if (sky.markDirty) sky.markDirty();
    renderer.shadowMap.needsUpdate = true;
    pendingGroundBake = true;
  });

  panel.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-preset');
      const preset = CAMERA_PRESETS[key];
      if (!preset) return;
      panel.querySelectorAll('.preset-btn').forEach((b) => b.classList.toggle('active', b === btn));
      const activeFraming = key === 'vista'
        ? getVistaFraming(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight)
        : preset;
      cameraGoal = {
        startPos: camera.position.clone(),
        endPos: new THREE.Vector3(...activeFraming.pos),
        startTgt: controls.target.clone(),
        endTgt: new THREE.Vector3(...activeFraming.target),
        t: 0,
      };
    });
  });

  document.getElementById('inp-clouds').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    CLOUD_SHADOW_UNIFORMS.uCloudCover.value = v;
    if (sky.markDirty) sky.markDirty();
    pendingGroundBake = true;
    document.getElementById('val-clouds').textContent = Math.round(v * 100) + '%';
  });
  document.getElementById('inp-wind').addEventListener('input', (e) => {
    windAmp = parseFloat(e.target.value);
    trees.windUniforms.uWindAmp.value = windAmp;
    document.getElementById('val-wind').textContent = windAmp.toFixed(2);
  });
  document.getElementById('inp-bow').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    sky.material.uniforms.uRainbowStrength.value = v;
    if (sky.markDirty) sky.markDirty();
    document.getElementById('val-bow').textContent = Math.round(v * 100) + '%';
  });
  document.getElementById('inp-exp').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    POST_GRADE_UNIFORMS.uExposure.value = v;
    document.getElementById('val-exp').textContent = v.toFixed(2);
  });

  function renderDirect() {
    POST_GRADE_UNIFORMS.uDirectOutput.value = 1.0;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
    lastMainCalls = renderer.info.render.calls;
    lastMainTris = renderer.info.render.triangles;
    if (pendingGroundBake) bakeGround();
  }

  let rafId = 0, lastTime = performance.now(), tabHidden = false;
  const onVisibility = () => {
    tabHidden = document.hidden;
    if (tabHidden) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    } else if (!rafId) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(animate);
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  const animate = (now) => {
    if (tabHidden) { rafId = 0; return; }
    rafId = requestAnimationFrame(animate);
    const rawMs = Math.min(Math.max(now - lastTime, 0.0), 250.0);
    const dt = Math.min(rawMs * 0.001, 0.05);
    lastTime = now;
    waterElapsed += dt;
    scrubWindBoost = Math.max(0, scrubWindBoost - dt * 0.18);
    trees.windUniforms.uWindAmp.value = Math.min(0.42, windAmp + scrubWindBoost);
    if (cameraGoal) {
      cameraGoal.t = Math.min(1, cameraGoal.t + dt * 2.4);
      const ease = 1 - Math.pow(1 - cameraGoal.t, 3);
      camera.position.lerpVectors(cameraGoal.startPos, cameraGoal.endPos, ease);
      controls.target.lerpVectors(cameraGoal.startTgt, cameraGoal.endTgt, ease);
      camera.lookAt(controls.target);
      if (cameraGoal.t >= 1) cameraGoal = null;
    }
    sky.update(dt);
    const skyRefreshed = sky.renderBake ? sky.renderBake(renderer) : false;
    trees.update(waterElapsed);
    if (!orbitLocked || cameraGoal) controls.update();
    water.mesh.update(renderer, scene, camera, dt, skyRefreshed);
    renderDirect();
  };
  rafId = requestAnimationFrame(animate);

  let lastResizeW = width, lastResizeH = height;
  window.addEventListener('resize', () => {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    if (w === lastResizeW && h === lastResizeH) return;
    lastResizeW = w; lastResizeH = h;
    camera.fov = (w / Math.max(1, h)) < 0.75 ? 55 : 46;
    camera.aspect = w / h; camera.updateProjectionMatrix();
    curDpr = getDpr(w, h);
    renderer.setPixelRatio(curDpr);
    renderer.setSize(w, h);
    cachedRect = container.getBoundingClientRect();
  });
}

initMeadowLakeScene();
