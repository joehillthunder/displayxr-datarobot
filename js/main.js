// DataRobot × DisplayXR, model insights in 3D (concept demo): app shell.
//
// One three.js renderer on one persistent <canvas> for the life of the page. In the DisplayXR
// Browser on a 3D display the canvas is an inline-3D window: the runtime owns the eyes (a display
// rig, 0.12 m tall), each frame draws once per eye into its half of the double-width buffer, and
// the page moves the CONTENT, never a camera. Anywhere else it renders a 2D preview with a little
// mouse parallax. The render/XR plumbing follows displayxr-flight-lines, which is panel-verified.
//
// Flow: load the CSV -> train a GBM in the browser (js/model.js) -> build three insight scenes
// (js/scenes/*) on demand -> show one at a time under `root` (the depth slider scales root.z).

import * as THREE from 'three';
import { createInline3D } from '@displayxr/inline3d';
import { EyeCamera, EdgeFeather, DepthCursor, raycastHitTest } from '@displayxr/inline3d/three';
import { FEATURES, loadHousing, fmtValue } from './data.js';
import { trainAndExplain } from './model.js';
import { ImpactScene } from './scenes/impact.js';
import { SurfaceScene } from './scenes/surface.js';
import { PredictionsScene } from './scenes/predictions.js';
import { FactoryScene } from './scenes/factory.js';
import { rampCss } from './scenes/common.js';

const VIRTUAL_DISPLAY_HEIGHT = 0.12;
const OCEAN_F = FEATURES.findIndex((f) => f.key === 'Ocean');
const INSIGHTS = ['factory', 'impact', 'surface', 'predictions'];

const $ = (id) => document.getElementById(id);
const canvas = $('stage');
const cover = $('cover');
const statusEl = $('status');
const hoverEl = $('hover');
const params = new URLSearchParams(location.search);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const signed = (y) => (y >= 0 ? '+' : '−') + fmtValue(Math.abs(y));

// ---- renderer --------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 1);
renderer.setPixelRatio(1);              // getViewport() is in buffer pixels
renderer.autoClear = false;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xdfeaff, 0x1a2333, 1.5));
const sun = new THREE.DirectionalLight(0xffffff, 2.0);
sun.position.set(0.3, 0.8, 1);
scene.add(sun);
const root = new THREE.Group();
scene.add(root);
const zoomG = new THREE.Group();   // wheel / pinch zoom
root.add(zoomG);
const stage = new THREE.Group();   // holds the current insight; tab switches scale it out and in
zoomG.add(stage);

// A sparse field of faint dots far behind the screen, for depth.
{
  const n = 600, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 0.5;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 0.3;
    pos[i * 3 + 2] = -0.1 - Math.random() * 0.1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  root.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x5f7fb0, size: 0.0005, sizeAttenuation: true, transparent: true, opacity: 0.6 })));
}

const eye = new EyeCamera(THREE);
const feather = new EdgeFeather(THREE, { px: 24 });
const monoCam = new THREE.PerspectiveCamera(40, 16 / 9, 0.005, 10);
const monoDist = VIRTUAL_DISPLAY_HEIGHT / 2 / Math.tan(THREE.MathUtils.degToRad(20));
monoCam.position.set(0, 0, monoDist);

// ---- state -----------------------------------------------------------------------------------
let data = null, result = null;
const scenes = {};          // built lazily: impact, surface, predictions
let current = null, currentName = null, pendingName = null, switchT = 1;
const st = {
  insight: INSIGHTS.includes(params.get('insight')) ? params.get('insight') : 'factory',
  pdX: FEATURES.findIndex((f) => f.key === (params.get('x') || 'MedInc')),
  pdY: FEATURES.findIndex((f) => f.key === (params.get('y') || 'Latitude')),
  colorF: 0,
  sway: !params.has('nosway'),
  selected: -1,
};
if (st.pdX < 0) st.pdX = 0;
if (st.pdY < 0 || st.pdY === st.pdX) st.pdY = st.pdX === 2 ? 0 : 2;

// ---- picking ---------------------------------------------------------------------------------
// One camera at the midpoint between the eyes, never an eye camera.
const pickCam = new THREE.PerspectiveCamera();
pickCam.matrixAutoUpdate = false;
let havePickCam = false;
const _a = new THREE.Matrix4(), _b = new THREE.Matrix4(), _pa = new THREE.Vector3(), _pb = new THREE.Vector3();
function setPickCam(eyes) {
  _a.fromArray(eyes[0].xf); _b.fromArray(eyes[eyes.length - 1].xf);
  _pa.setFromMatrixPosition(_a).add(_pb.setFromMatrixPosition(_b)).multiplyScalar(0.5);
  _a.setPosition(_pa);
  pickCam.matrixWorld.copy(_a);
  pickCam.matrixWorldInverse.copy(_a).invert();
  pickCam.projectionMatrix.fromArray(eyes[0].proj);
  pickCam.projectionMatrixInverse.copy(pickCam.projectionMatrix).invert();
  havePickCam = true;
}
const camera = () => (sbs ? (havePickCam ? pickCam : null) : monoCam);
const raycaster = new THREE.Raycaster();
function pick(ndc) {
  const cam = camera();
  if (!cam || !current || switchT < 1) return null;
  raycaster.setFromCamera(ndc, cam);
  return raycaster.intersectObjects(current.pickables, false)[0] || null;
}

// ---- scenes ----------------------------------------------------------------------------------
function build(name) {
  if (name === 'factory') return new FactoryScene(THREE, result, data);
  if (name === 'impact') return new ImpactScene(THREE, result, FEATURES);
  if (name === 'surface') return new SurfaceScene(THREE, result.partialDependence(st.pdX, st.pdY), FEATURES);
  return new PredictionsScene(THREE, result, data, FEATURES, st.colorF);
}
function getScene(name) {
  if (!scenes[name]) scenes[name] = build(name);
  return scenes[name];
}
function showInsight(name) {
  st.insight = name;
  for (const n of INSIGHTS) $('t-' + n).setAttribute('aria-pressed', String(n === name));
  for (const b of document.querySelectorAll('#fill-bar [data-insight]')) b.setAttribute('aria-pressed', String(b.dataset.insight === name));
  $('ctl-surface').hidden = name !== 'surface';
  $('ctl-predictions').hidden = name !== 'predictions';
  if (!result) return;
  pendingName = name;
  switchT = current ? 0 : 0.5;
  renderInsightText();
}
function rebuildSurface() {
  if (!result) return;
  setStatus('Computing partial dependence…');
  setTimeout(() => {
    const old = scenes.surface;
    scenes.surface = build('surface');
    if (currentName === 'surface') { stage.remove(old.group); current = scenes.surface; currentName = 'surface'; stage.add(current.group); syncCursorTargets(); }
    old?.dispose();
    renderInsightText();
    setStatus(statusBase.text, statusBase.kind);
  }, 20);
}

const cursorTargets = [];
function syncCursorTargets() { cursorTargets.length = 0; if (current) cursorTargets.push(...current.pickables); }

// ---- info panel --------------------------------------------------------------------------------
function renderModelStats() {
  const m = result.metrics;
  $('model-stats').innerHTML = `
    <div class="wide"><dt>Algorithm</dt><dd>Gradient-boosted trees · ${m.trees} trees, depth ${m.depth}</dd></div>
    <div><dt>Holdout R²</dt><dd class="big">${m.r2.toFixed(3)}</dd></div>
    <div><dt>Holdout RMSE</dt><dd class="big">${fmtValue(m.rmse)}</dd></div>
    <div><dt>Training rows</dt><dd>${m.trainN.toLocaleString('en-US')}</dd></div>
    <div><dt>Holdout rows</dt><dd>${m.holdN.toLocaleString('en-US')}</dd></div>
    <div class="wide"><dt>Trained in this browser</dt><dd>${(m.trainMs / 1000).toFixed(1)} s (all insights ${(m.totalMs / 1000).toFixed(1)} s)</dd></div>
    <div class="wide"><dt>Target</dt><dd>Median house value, California block groups (1990)</dd></div>`;
}

function renderInsightText() {
  const el = $('insight');
  const name = st.insight;
  if (name === 'factory') {
    $('insight-h').textContent = 'The AI factory, end to end';
    el.innerHTML = `<p>An enterprise AI factory keeps the whole pipeline on infrastructure you control: <b>your data</b>, <b>your compute</b>, a <b>governed model</b>, and decisions people can check.</p>
      <p>This page is that pipeline in miniature. The data loads and the model trains <b>on this device</b>; nothing is sent anywhere. The last layer is the display: a 3D screen that shows people <i>why</i> the AI decided what it did.</p>
      <p class="muted">Tap a layer, or use the tabs, to open what it shows.</p>`;
  } else if (name === 'impact') {
    $('insight-h').textContent = 'Feature Impact';
    const t = result.impact.slice(0, 3).map((i) => FEATURES[i.f].name.toLowerCase());
    el.innerHTML = `<p>Each feature is shuffled on the holdout, one at a time, and the bar shows how much the error grows. The top feature is 100%.</p>
      <p>Ranks step back from the glass: <b>${esc(t[0])}</b> is nearest, then ${esc(t[1])} and ${esc(t[2])}.</p>
      <p class="muted">Hover a bar for its numbers.</p>`;
  } else if (name === 'surface') {
    const fx = FEATURES[st.pdX], fy = FEATURES[st.pdY], pd = result.partialDependence(st.pdX, st.pdY);
    $('insight-h').textContent = 'Partial Dependence';
    el.innerHTML = `<p>The model's average prediction as <b>${esc(fx.name.toLowerCase())}</b> (across) and <b>${esc(fy.name.toLowerCase())}</b> (into the screen) change, all else as in the data. Height and colour are the predicted value.</p>
      <div class="ramp" style="background:${rampCss()}"></div><div class="ramp-ends"><span>${fmtValue(pd.min)}</span><span>${fmtValue(pd.max)}</span></div>
      <p class="muted" style="margin-top:8px">Drag to turn the terrain; hover it to read a value. Pick any two features above.</p>`;
  } else {
    const r = result.range[st.colorF], f = FEATURES[st.colorF];
    $('insight-h').textContent = 'Predicted vs Actual';
    el.innerHTML = `<p>Every holdout block group: actual value across, prediction up. Perfect predictions lie on the diagonal at the glass. The error is depth: <span style="color:var(--up)">over-predictions come toward you</span>, <span style="color:var(--down)">under-predictions sink behind the glass</span>.</p>
      <p style="margin:8px 0 0">Colour: ${esc(f.name.toLowerCase())}</p>
      <div class="ramp" style="background:${rampCss()}"></div><div class="ramp-ends"><span>${esc(f.fmt(r[0]))}</span><span>${esc(f.fmt(r[1]))}</span></div>
      <p class="muted" style="margin-top:8px">Click a point to see why the model priced it that way.</p>`;
  }
  renderSelection();
}

function renderSelection() {
  const el = $('selection');
  if (st.insight !== 'predictions' || st.selected < 0) { el.innerHTML = ''; return; }
  const p = result.preds[st.selected];
  const ex = result.explain(p.row);
  const maxAbs = Math.max(...ex.effects.map((e) => Math.abs(e.effect)), 0.01);
  const rows = ex.effects.slice(0, 6).map((e) => {
    const w = Math.abs(e.effect) / maxAbs * 50;
    const left = e.effect >= 0 ? 50 : 50 - w;
    const col = e.effect >= 0 ? 'var(--up)' : 'var(--down)';
    const f = FEATURES[e.f];
    return `<span title="${esc(f.desc)}">${esc(f.name)} <span class="muted">${esc(f.fmt(data.X[e.f][p.row]))}</span></span>
      <span class="track"><i style="left:${left}%;width:${w}%;background:${col}"></i></span><span class="v">${signed(e.effect)}</span>`;
  }).join('');
  el.innerHTML = `<h2>Block group #${p.row} <button class="x" id="sel-x" type="button">Clear</button></h2>
    <dl class="grid">
      <div><dt>Actual</dt><dd class="big">${fmtValue(p.actual)}</dd></div>
      <div><dt>Predicted</dt><dd class="big">${fmtValue(p.pred)}</dd></div>
      <div class="wide"><dt>Error</dt><dd style="color:${p.pred >= p.actual ? 'var(--up)' : 'var(--down)'}">${signed(p.pred - p.actual)} (${p.pred >= p.actual ? 'over' : 'under'}-predicted)</dd></div>
    </dl>
    <h2>What drove this prediction</h2>
    <div class="why">${rows}</div>
    <p class="muted" style="margin-top:8px;font-size:12.5px">How far the prediction moves if each feature took typical values instead.</p>`;
  $('sel-x').onclick = () => select(-1);
}

function select(i) {
  st.selected = i;
  scenes.predictions?.select(i);
  renderSelection();
}

// ---- controls ----------------------------------------------------------------------------------
for (const n of INSIGHTS) $('t-' + n).onclick = () => showInsight(n);
for (const [id, key] of [['pd-x', 'pdX'], ['pd-y', 'pdY']]) {
  FEATURES.forEach((f, i) => $(id).add(new Option(f.name, i)));
  $(id).onchange = (e) => {
    const v = +e.target.value, other = key === 'pdX' ? 'pdY' : 'pdX';
    if (v === st[other]) { st[other] = st[key]; $(other === 'pdX' ? 'pd-x' : 'pd-y').value = st[other]; }
    st[key] = v;
    rebuildSurface();
  };
}
FEATURES.forEach((f, i) => $('color-by').add(new Option(f.name, i)));
$('color-by').onchange = (e) => { st.colorF = +e.target.value; scenes.predictions?.setColorFeature(st.colorF); if (result) renderInsightText(); };
$('depth').oninput = (e) => { root.scale.z = +e.target.value; };
function setSway(on) { st.sway = on; $('sway').setAttribute('aria-pressed', String(on)); }
$('sway').onclick = () => setSway(!st.sway);
function setFill(on) {
  document.body.classList.toggle('fill', on);
  $('fill').setAttribute('aria-pressed', String(on));
}
$('fill').onclick = () => setFill(!document.body.classList.contains('fill'));
$('exit-fill').onclick = () => setFill(false);
for (const b of document.querySelectorAll('#fill-bar [data-insight]')) b.onclick = () => showInsight(b.dataset.insight);
if (params.has('fill')) setFill(true);
addEventListener('keydown', (e) => {
  if (e.target.closest?.('select, input')) return;
  if (e.key >= '1' && e.key <= '4') showInsight(INSIGHTS[+e.key - 1]);
  else if (e.key === 'f' || e.key === 'F') setFill(!document.body.classList.contains('fill'));
  else if (e.key === 's' || e.key === 'S') setSway(!st.sway);
  else if (e.key === 'Escape') { if (document.body.classList.contains('fill')) setFill(false); else select(-1); }
});

// ---- pointer: drag to turn, hover to read, click to pick, pinch / wheel to zoom ----------------------
// Mouse: hover shows a read-out, click picks. Touch (Lume Pad): one finger drags, two fingers pinch,
// and a tap does what hover does (the read-out stays until the next tap) and also picks.
const pointers = new Map();
let dragged = false, hoverNdc = null, downX = 0, downY = 0, pinch0 = 0, zoom0 = 1, touchMode = false;
const st2 = { zoom: 1, zoomTarget: 1 };
const ZOOM_MIN = 0.6, ZOOM_MAX = 1.8;
const ndcOf = (e) => { const r = canvas.getBoundingClientRect(); return new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); };
const spread = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
canvas.addEventListener('pointerdown', (e) => {
  touchMode = e.pointerType !== 'mouse';
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) { dragged = false; downX = e.clientX; downY = e.clientY; }
  if (pointers.size === 2) { dragged = true; pinch0 = spread(); zoom0 = st2.zoomTarget; }
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') hoverNdc = ndcOf(e);
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const slop = e.pointerType === 'mouse' ? 4 : 10;
  if (!dragged && Math.hypot(e.clientX - downX, e.clientY - downY) > slop) { dragged = true; canvas.classList.add('dragging'); }
  if (pointers.size === 1 && dragged && current && 'userYaw' in current) current.userYaw += (e.clientX - p.x) * 0.006;
  p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 2 && pinch0 > 0) st2.zoomTarget = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom0 * spread() / pinch0));
});
function endPointer(e) {
  const had = pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch0 = 0;
  if (pointers.size) return;
  canvas.classList.remove('dragging');
  if (!had || dragged) return;
  const ndc = ndcOf(e);
  if (e.pointerType !== 'mouse') hoverNdc = ndc;   // a tap is a sticky hover
  const hit = pick(ndc);
  if (currentName === 'predictions') select(hit && hit.instanceId != null ? hit.instanceId : -1);
  else if (currentName === 'factory' && hit?.object.userData.goto) showInsight(hit.object.userData.goto);
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinch0 = 0; if (!pointers.size) canvas.classList.remove('dragging'); });
canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hoverNdc = null; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  st2.zoomTarget = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, st2.zoomTarget * Math.exp(-e.deltaY * 0.0012)));
}, { passive: false });

// 2D only: a little parallax so depth reads on a flat screen. The mouse drives it on a desktop; on
// a tablet without DisplayXR (Lume Pad 1, any phone) tilting the device drives it.
const parallax = { x: 0, y: 0, tx: 0, ty: 0 };
addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  parallax.tx = (e.clientX / innerWidth - 0.5) * 0.03;
  parallax.ty = (e.clientY / innerHeight - 0.5) * -0.018;
});
let tilt0 = null;
addEventListener('deviceorientation', (e) => {
  if (e.beta == null || e.gamma == null) return;
  // Screen-relative tilt: swap axes in landscape.
  const ang = (screen.orientation?.angle ?? window.orientation ?? 0) | 0;
  let x = e.gamma, y = e.beta;
  if (ang === 90) { x = e.beta; y = -e.gamma; } else if (ang === -90 || ang === 270) { x = -e.beta; y = e.gamma; } else if (ang === 180) { x = -e.gamma; y = -e.beta; }
  if (!tilt0) tilt0 = { x, y };
  // Re-centre slowly, so holding the tablet at a new angle settles back to straight on.
  tilt0.x += (x - tilt0.x) * 0.01; tilt0.y += (y - tilt0.y) * 0.01;
  const clampD = (v) => Math.max(-20, Math.min(20, v)) / 20;
  parallax.tx = clampD(x - tilt0.x) * 0.02;
  parallax.ty = clampD(y - tilt0.y) * 0.012;
});

function hoverText(hit) {
  if (!hit) return null;
  const o = hit.object;
  if (o.userData.kind === 'layer') return `${o.userData.name}: ${o.userData.sub} · tap to open`;
  if (o.userData.kind === 'impact') {
    const u = o.userData, f = FEATURES[u.f];
    return `#${u.rank} ${f.name}: ${Math.round(u.norm * 100)}% impact · shuffling it adds ${fmtValue(u.rmseIncrease)} RMSE`;
  }
  if (o.userData.kind === 'surface') {
    const v = current.valueAt(hit), fx = FEATURES[st.pdX], fy = FEATURES[st.pdY];
    return `${fx.name} ${fx.fmt(v.x)} · ${fy.name} ${fy.fmt(v.y)} → predicted ${fmtValue(v.value)}`;
  }
  if (o.userData.kind === 'points' && hit.instanceId != null) {
    const p = result.preds[hit.instanceId];
    return `Block group #${p.row} · actual ${fmtValue(p.actual)} · predicted ${fmtValue(p.pred)} (${signed(p.pred - p.actual)})`;
  }
  return null;
}

// ---- frame ---------------------------------------------------------------------------------------
let last = 0, hoverClock = 0;
function tick(dt) {
  dt = Math.min(dt, 0.1);
  // Tab switch: scale the old insight out, swap, scale the new one in.
  if (pendingName && pendingName !== currentName && switchT < 0.5) {
    switchT = Math.min(0.5, switchT + dt * 3);
    stage.scale.setScalar(Math.max(0.001, 1 - switchT * 2));
  }
  if (pendingName && (switchT >= 0.5 || pendingName === currentName)) {
    if (pendingName !== currentName) {
      if (current) stage.remove(current.group);
      current = getScene(pendingName); currentName = pendingName;
      stage.add(current.group);
      syncCursorTargets();
    }
    pendingName = null; switchT = 0.5;
  }
  if (!pendingName && switchT < 1) {
    switchT = Math.min(1, switchT + dt * 3);
    const e = 1 - Math.pow(1 - (switchT - 0.5) * 2, 3);
    stage.scale.setScalar(Math.max(0.001, e));
  }
  st2.zoom += (st2.zoomTarget - st2.zoom) * (1 - Math.exp(-dt * 8));
  zoomG.scale.set(st2.zoom, st2.zoom, Math.min(st2.zoom, 1.15));   // zooming in must not push content far out of the glass
  if (current) {
    // Sway clock only advances when sway is on.
    const d = st.sway ? dt : 0;
    current.update(dt, d);
  }
  hoverClock += dt;
  if (hoverClock > 0.1) {
    hoverClock = 0;
    const hit = hoverNdc && !(pointers.size && dragged) ? pick(hoverNdc) : null;
    current?.setHovered(hit?.object || null);
    const text = hoverText(hit);
    canvas.classList.toggle('hovering', !!hit && currentName !== 'surface');
    hoverEl.hidden = !text;
    if (text) hoverEl.textContent = text;
  }
}

function drawEye(cam, vp) {
  renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
  renderer.setScissor(vp.x, vp.y, vp.width, vp.height);
  renderer.render(scene, cam);
  feather.render(renderer, vp);
}

function drawStereo(eyes) {
  renderer.setScissorTest(true);
  renderer.setViewport(0, 0, canvas.width, canvas.height);
  renderer.setScissor(0, 0, canvas.width, canvas.height);
  renderer.clear();
  for (const e of eyes) drawEye(eye.setFromMatrices(e.proj, e.xf), e.vp);
  renderer.setScissorTest(false);
}

function drawMono() {
  const w = canvas.width, h = canvas.height;
  renderer.setScissorTest(true);
  renderer.setViewport(0, 0, w, h);
  renderer.setScissor(0, 0, w, h);
  renderer.clear();
  if (sbs) {
    monoCam.aspect = (w / 2) / h; monoCam.updateProjectionMatrix();
    drawEye(monoCam, { x: 0, y: 0, width: w / 2, height: h });
    drawEye(monoCam, { x: w / 2, y: 0, width: w / 2, height: h });
  } else {
    monoCam.aspect = w / h; monoCam.updateProjectionMatrix();
    drawEye(monoCam, { x: 0, y: 0, width: w, height: h });
  }
  renderer.setScissorTest(false);
}

let wall = null, handle = null, sbs = false, lastGood = null, cursor = null, frames = 0;

function onXRFrame(views, layer) {
  const now = performance.now();
  const dt = last ? (now - last) / 1000 : 1 / 60; last = now;
  tick(dt);
  frames++;
  // Validate BEFORE clearing: a short view list or a missing viewport replays the last good frame.
  let ok = views && views.length >= 2;
  const eyes = [];
  if (ok) {
    for (const v of views) {
      const vp = layer.getViewport(v);
      if (!vp) { ok = false; break; }
      eyes.push({ proj: Float32Array.from(v.projectionMatrix), xf: Float32Array.from(v.transform.matrix), vp: { x: vp.x, y: vp.y, width: vp.width, height: vp.height } });
    }
  }
  if (ok) {
    cursor?.update(views, { layer });
    lastGood = eyes;
    setPickCam(eyes);
    drawStereo(eyes);
  } else if (lastGood) drawStereo(lastGood);
  else drawMono();
}

function onMonoFrame(now) {
  if (sbs) return;
  requestAnimationFrame(onMonoFrame);
  const dt = last ? (now - last) / 1000 : 1 / 60; last = now;
  tick(dt);
  frames++;
  parallax.x += (parallax.tx - parallax.x) * 0.05;
  parallax.y += (parallax.ty - parallax.y) * 0.05;
  monoCam.position.set(parallax.x, parallax.y, monoDist);
  monoCam.lookAt(0, 0, 0);
  monoCam.updateMatrixWorld();
  drawMono();
}

// ---- sizing ----------------------------------------------------------------------------------------
// Inline-3D buffers are double width (left eye | right eye). Clamp to the GPU's limits and to the
// panel width, both axes by one factor, so the eye split stays at 50% of the real buffer.
const gl = renderer.getContext();
const glMax = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0]);
function sizeCanvas() {
  const dpr = devicePixelRatio || 1;
  let w = Math.round((canvas.clientWidth || 640) * dpr);
  let h = Math.round((canvas.clientHeight || 360) * dpr);
  const totalW = sbs ? w * 2 : w;
  const maxW = sbs ? Math.min(glMax, Math.round(screen.width * dpr)) : glMax;
  const s = Math.min(1, maxW / totalW, glMax / h);
  w = Math.floor(w * s); h = Math.floor(h * s);
  const bw = sbs ? w * 2 : w;
  if (canvas.width === bw && canvas.height === h) return;
  renderer.setSize(bw, h, false);
  if (sbs && lastGood) drawStereo(lastGood); else drawMono();
}
new ResizeObserver(sizeCanvas).observe(canvas);

const statusBase = { text: '', kind: '' };
function setStatus(text, kind) { statusEl.textContent = text; statusEl.dataset.kind = kind || ''; }
function setBaseStatus(text, kind) { statusBase.text = text; statusBase.kind = kind || ''; setStatus(text, kind); }

// ---- boot --------------------------------------------------------------------------------------------
async function boot() {
  sizeCanvas();
  $('pd-x').value = st.pdX; $('pd-y').value = st.pdY; $('color-by').value = st.colorF;
  showInsight(st.insight);

  // The 3D session starts first, so the panel weaves while the model trains behind the cover.
  if (!params.has('mono')) {
    try { wall = await createInline3D({ lazy: false }); } catch (e) { console.warn('[datarobot] inline-3D unavailable', e); }
  }
  let woven = null;
  if (wall?.supported) {
    sbs = true;
    sizeCanvas();
    cursor = new DepthCursor(THREE, { canvas, hitTest: raycastHitTest(THREE, cursorTargets), raysPerFrame: 3 });
    scene.add(cursor.object);
    handle = wall.addScene(canvas, onXRFrame, {
      virtualDisplayHeight: VIRTUAL_DISPLAY_HEIGHT,
      rectCover: 'auto',
      onLayerLost: () => {
        sbs = false; lastGood = null; havePickCam = false;
        if (cursor) { scene.remove(cursor.object); cursor.dispose(); cursor = null; }
        sizeCanvas(); requestAnimationFrame(onMonoFrame);
        setBaseStatus('3D layer lost: showing 2D', 'warn');
      },
    });
    console.info('[datarobot] inline-3D session live: addScene registered, waiting for the first woven frame');
    woven = handle.firstWoven.then((r) => {
      console.info(`[datarobot] firstWoven woven=${r.woven} confirmed=${r.confirmed} reason=${r.reason} ms=${Math.round(r.ms)}`);
      return r;
    });
    setInterval(() => {
      const s = handle.stats?.();
      console.info(`[datarobot] frames=${s?.frames ?? frames} monoFrames=${s?.monoFrames ?? 0} wovenState=${handle.wovenState ?? 'n/a'} buffer=${canvas.width}x${canvas.height}`);
    }, 5000);
  } else {
    console.info('[datarobot] no inline-3D session: rendering 2D');
    requestAnimationFrame(onMonoFrame);
  }

  // Data and model.
  setBaseStatus('Loading the dataset…');
  data = await loadHousing();
  console.info(`[datarobot] dataset rows=${data.n} features=${FEATURES.length}`);
  const bar = $('cover-bar'), ctext = $('cover-text');
  result = await trainAndExplain(data, {
    categorical: { [OCEAN_F]: [0, 1, 2, 3] },
    onProgress: (p, what) => { bar.style.width = (p * 100).toFixed(0) + '%'; ctext.textContent = `${what}… ${Math.round(p * 100)}%`; setStatus(`${what}…`); },
  });
  const m = result.metrics;
  console.info(`[datarobot] model trees=${m.trees} r2=${m.r2.toFixed(4)} rmse=${m.rmse.toFixed(4)} trainMs=${Math.round(m.trainMs)} totalMs=${Math.round(m.totalMs)}`);
  console.info('[datarobot] impact ' + result.impact.map((i) => `${FEATURES[i.f].key}=${(i.norm * 100).toFixed(0)}`).join(' '));
  renderModelStats();
  showInsight(st.insight);

  const r = woven ? await woven : null;
  cover.remove();
  if (r) setBaseStatus(r.woven ? 'Glasses-free 3D on (DisplayXR). Move your head to look around the chart.' : '3D window not woven: ' + r.reason, r.woven ? 'ok' : 'warn');
  else setBaseStatus('2D preview. Open this page in the DisplayXR Browser on a 3D display for glasses-free depth.', '');

  // For automated checks.
  window.datarobot = {
    st, result, data, scenes, showInsight, select,
    state: () => ({ ready: !!result, insight: currentName, r2: result?.metrics.r2, rmse: result?.metrics.rmse, trainMs: result?.metrics.trainMs, sbs, selected: st.selected }),
  };
}
boot().catch((e) => { console.error(e); setStatus('Could not start: ' + (e?.message || e), 'warn'); const t = $('cover-text'); if (t) t.textContent = 'Could not start: ' + (e?.message || e); });
