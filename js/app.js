import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { splitGeometry } from './splitter.js';
import { PALETTE, AUTO_COLORS, MATERIALS } from './materials.js';
import { encodeGif } from './gif-export.js';

const $ = (s) => document.querySelector(s);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

const state = {
  files: [],          // { name, geometry } raw uploads, kept so splitting can be redone
  parts: [],          // { id, name, mesh, color, materialKey, opacity, visible, triangles }
  selected: null,     // part id, or null for all parts
  rpm: 10,
  dir: 1,             // 1 = counterclockwise seen from above, -1 = clockwise
  playing: !reduceMotion,
  theme: 'auto',      // light, dark or auto; also sets the look of the controls
  bg: 'theme',        // theme, color or image: what fills the GIF background
  bgColor: '#dfe6f5',
  bgImage: null,
  upAxis: 'z',
  autoSplit: true,
  delay: 30,
  size: 480,
  exporting: false,
  cancelled: false,
  nextId: 1,
  gifUrl: null,
  modelRot: { x: 0, y: 0, z: 0 },   // degrees, whole model
  snap: true,                       // rotation snaps to 5 degrees
  moveStep: 1,                      // millimetres (file units) per nudge
};

/* ---------- Scene ---------- */

const viewportEl = $('#viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
viewportEl.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;

const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000);
const keyLight = new THREE.DirectionalLight(0xffffff, 1.7);
keyLight.position.set(-60, 90, 40);
camera.add(keyLight);
scene.add(camera);
// A soft light from behind the model picks out its silhouette
const rimLight = new THREE.DirectionalLight(0xffffff, 0.7);
camera.add(rimLight);
scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 0.35));

// Soft contact shadow under the model. It's round, so it doesn't need to spin.
const ground = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grd.addColorStop(0, 'rgba(0,0,0,0.34)');
  grd.addColorStop(0.45, 'rgba(0,0,0,0.16)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -1;
  mesh.visible = false;
  return mesh;
})();
scene.add(ground);

// turntable spins; center moves the model's middle onto the spin axis; modelRot turns the whole model.
// Each part sits in its own pivot (position and rotation) with a wrap inside that fixes the up axis.
const turntable = new THREE.Group();
const center = new THREE.Group();
const modelRot = new THREE.Group();
turntable.add(center); center.add(modelRot); scene.add(turntable);
const DEG = Math.PI / 180;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

const loader = new STLLoader();
const raycaster = new THREE.Raycaster();
const highlight = new THREE.Color();

/* ---------- Helpers ---------- */

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}
// With one file loaded, its name is already on screen, so parts drop the repeated prefix
function shortName(p) {
  const f = state.files.length === 1 ? `${state.files[0].name}, ` : '';
  const n = f && p.name.startsWith(f) ? p.name.slice(f.length) : p.name;
  return f && n !== p.name ? n[0].toUpperCase() + n.slice(1) : n;
}
function baseName(file) { return file.replace(/\.stl$/i, ''); }
function fmt(n) { return n.toLocaleString('en-US'); }
function round(n) { return n >= 100 ? Math.round(n) : Math.round(n * 10) / 10; }

const ICON_EYE = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>';
const ICON_EYE_OFF = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" fill="none" stroke="currentColor" stroke-width="1.7" opacity=".45"/><path d="M4 20 20 4" stroke="currentColor" stroke-width="1.7"/></svg>';

function updateGround() {
  ground.visible = state.parts.length > 0 && $('#shadow-toggle').checked;
  const dark = document.documentElement.dataset.theme === 'dark';
  ground.material.opacity = dark ? 0.9 : 0.75;
}

// Fills the slider track up to the thumb
function paintRange(el) {
  const p = ((el.value - el.min) / (el.max - el.min)) * 100;
  el.style.setProperty('--p', `${p}%`);
}

/* ---------- Background ---------- */

// An image fills the square GIF frame exactly, so what's inside the frame is what gets exported.
// w and h are the canvas being drawn: the preview is wider than the frame, the export is the frame itself.
function paintBackground(w = viewportEl.clientWidth, h = viewportEl.clientHeight) {
  if (scene.background?.isTexture) scene.background.dispose();
  if (state.bg !== 'image' || !state.bgImage || !w || !h) {
    scene.background = new THREE.Color(state.bg === 'color' ? state.bgColor : cssVar('--viewport'));
    return;
  }
  const scale = Math.min(window.devicePixelRatio, 2, 2048 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  const g = c.getContext('2d');
  g.fillStyle = cssVar('--viewport');
  g.fillRect(0, 0, c.width, c.height);
  const side = Math.min(c.width, c.height);
  const { width: iw, height: ih } = state.bgImage;
  const crop = Math.min(iw, ih);
  g.imageSmoothingQuality = 'high';
  g.drawImage(state.bgImage, (iw - crop) / 2, (ih - crop) / 2, crop, crop, (c.width - side) / 2, (c.height - side) / 2, side, side);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  scene.background = tex;
}

async function setBackgroundImage(file) {
  try {
    const bitmap = await createImageBitmap(file);
    state.bgImage?.close();
    state.bgImage = bitmap;
    state.bg = 'image';
    applyTheme();
  } catch {
    toast(`${file.name} couldn’t be read as an image. Try a PNG or JPG.`, 5000);
  }
}

/* ---------- Theme ---------- */

function applyTheme() {
  const resolved = state.theme === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : state.theme;
  document.documentElement.dataset.theme = resolved;
  paintBackground();
  highlight.set(cssVar('--accent'));
  state.parts.forEach(styleMesh);
  updateGround();
  document.querySelectorAll('[data-theme][role="radio"]').forEach((b) =>
    b.setAttribute('aria-checked', String(state.bg === 'theme' && b.dataset.theme === state.theme)));
  $('#bg-color-field').toggleAttribute('data-on', state.bg === 'color');
  $('#bg-image-label').toggleAttribute('data-on', state.bg === 'image');
  $('#stage').toggleAttribute('data-custom-bg', state.bg !== 'theme');
}
darkQuery.addEventListener('change', () => { if (state.theme === 'auto') applyTheme(); });

/* ---------- Parts ---------- */

function styleMesh(p) {
  const m = p.mesh.material;
  const preset = MATERIALS[p.materialKey];
  const wasTransparent = m.transparent;
  m.color.set(p.color);
  m.metalness = preset.metalness;
  m.roughness = preset.roughness;
  m.clearcoat = preset.clearcoat || 0;
  m.clearcoatRoughness = preset.clearcoatRoughness ?? 0.1;
  m.opacity = p.opacity;
  m.transparent = p.opacity < 1;
  m.depthWrite = p.opacity >= 1;
  m.envMapIntensity = preset.metalness ? 1.0 : 0.42;
  const showHighlight = !state.exporting && state.selected === p.id;
  m.emissive.copy(showHighlight ? highlight : new THREE.Color(0x000000));
  m.emissiveIntensity = showHighlight ? 0.28 : 0;
  if (wasTransparent !== m.transparent) m.needsUpdate = true;
  p.mesh.renderOrder = m.transparent ? 1 : 0;
  p.mesh.visible = p.visible;
}

function makePart(geometry, name, colorIndex) {
  const material = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide });
  // Move the geometry so the part's middle sits at its pivot; it then rotates in place
  geometry.computeBoundingBox();
  const centroid = geometry.boundingBox.getCenter(new THREE.Vector3());
  geometry.translate(-centroid.x, -centroid.y, -centroid.z);
  const mesh = new THREE.Mesh(geometry, material);
  const wrap = new THREE.Group();
  const pivot = new THREE.Group();
  wrap.add(mesh); pivot.add(wrap);
  const part = {
    id: state.nextId++,
    name,
    mesh,
    wrap,
    pivot,
    centroid,                         // in file coordinates
    offset: new THREE.Vector3(),      // move, in upright model axes
    rot: { x: 0, y: 0, z: 0 },        // degrees, about the part's middle
    color: AUTO_COLORS[colorIndex % AUTO_COLORS.length],
    materialKey: 'plastic-matte',
    opacity: 1,
    visible: true,
    triangles: geometry.getAttribute('position').count / 3,
  };
  mesh.userData.partId = part.id;
  styleMesh(part);
  return part;
}

function clearParts() {
  for (const p of state.parts) {
    modelRot.remove(p.pivot);
    p.mesh.geometry.dispose();
    p.mesh.material.dispose();
  }
  state.parts = [];
  state.selected = null;
}

// Rebuild parts from the raw files. Keeps color and finish for parts whose name survives.
function rebuildParts() {
  const previous = new Map(state.parts.map((p) => [p.name, p]));
  clearParts();
  let colorIndex = 0;
  for (const f of state.files) {
    let pieces = [f.geometry];
    if (state.autoSplit) pieces = splitGeometry(f.geometry);
    if (pieces.length > 400) {
      toast(`${f.name} splits into ${fmt(pieces.length)} pieces, so it was kept as one part.`, 5000);
      pieces = [f.geometry];
    }
    pieces.forEach((g, i) => {
      let name = f.name;
      if (pieces.length > 1) name = g.userData.isFragments ? `${f.name}, small fragments` : `${f.name}, piece ${i + 1}`;
      const geo = g === f.geometry ? f.geometry.clone() : g;
      const part = makePart(geo, name, colorIndex++);
      const old = previous.get(name);
      if (old) Object.assign(part, { color: old.color, materialKey: old.materialKey, opacity: old.opacity, visible: old.visible, rot: { ...old.rot } });
      if (old) part.offset.copy(old.offset);
      if (state.files.length === 1 && pieces.length === 1 && !old) part.color = '#c0c0c0';
      styleMesh(part);
      modelRot.add(part.pivot);
      state.parts.push(part);
    });
  }
  layoutModel();
  fillMoveSteps();
  renderPartsList();
  syncEditor();
  updateChrome();
}

// Puts every part where its move and rotation say, then measures the model.
// recenter keeps the spin axis through the model's middle; refit re-aims the camera.
function layoutModel({ recenter = true, refit = true } = {}) {
  const up = new THREE.Euler(state.upAxis === 'z' ? -Math.PI / 2 : 0, 0, 0);
  modelRot.rotation.set(state.modelRot.x * DEG, state.modelRot.y * DEG, state.modelRot.z * DEG);
  for (const p of state.parts) {
    p.wrap.rotation.copy(up);
    p.pivot.position.copy(p.centroid).applyEuler(up).add(p.offset);
    p.pivot.rotation.set(p.rot.x * DEG, p.rot.y * DEG, p.rot.z * DEG);
  }
  const savedSpin = turntable.rotation.y;
  turntable.rotation.y = 0;
  if (recenter) center.position.set(0, 0, 0);
  scene.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(modelRot);
  if (recenter && !box.isEmpty()) {
    const c = box.getCenter(new THREE.Vector3());
    center.position.copy(c).multiplyScalar(-1);
    box.translate(center.position);
  }
  turntable.rotation.y = savedSpin;
  scene.updateMatrixWorld(true);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  state.extents = size;
  // Shadow covers everything the turntable sweeps through
  const reach = Math.hypot(Math.max(Math.abs(box.min.x), Math.abs(box.max.x)), Math.max(Math.abs(box.min.z), Math.abs(box.max.z)));
  const footprint = reach * 2.7 || 1;
  ground.scale.set(footprint, footprint, 1);
  ground.position.y = box.min.y - size.y * 0.003;
  updateGround();
  if (refit) {
    state.radius = Math.hypot(reach, Math.max(Math.abs(box.min.y), Math.abs(box.max.y))) || 1;
    fitCamera();
  }
}

function fitCamera() {
  const r = state.radius || 1;
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const dist = (r / Math.sin(Math.min(vfov, hfov) / 2)) * 1.05;
  const dir = new THREE.Vector3(0.62, 0.42, 1).normalize();
  camera.position.copy(dir.multiplyScalar(dist));
  rimLight.position.set(-0.7, 0.9, -2.2).multiplyScalar(dist);
  camera.near = dist / 100;
  camera.far = dist * 100;
  camera.updateProjectionMatrix();
  controls.target.set(0, 0, 0);
  controls.minDistance = r * 0.2;
  controls.maxDistance = dist * 8;
  controls.update();
}

/* ---------- Loading ---------- */

async function loadFiles(fileList, { replace = false, prepare = {} } = {}) {
  const files = [...fileList].filter((f) => /\.stl$/i.test(f.name));
  const skipped = fileList.length - files.length;
  if (!files.length) { toast('Choose files ending in .stl.'); return; }
  if (replace) state.files = [];
  const taken = new Set(state.files.map((f) => f.name));
  for (const file of files) {
    try {
      const geometry = loader.parse(await file.arrayBuffer());
      if (!geometry.getAttribute('position') || geometry.getAttribute('position').count === 0) throw new Error('empty');
      prepare[baseName(file.name)]?.(geometry);
      let name = baseName(file.name), n = 2;
      while (taken.has(name)) name = `${baseName(file.name)} (${n++})`;
      taken.add(name);
      state.files.push({ name, geometry });
    } catch (e) {
      toast(`${file.name} couldn’t be read as an STL file.`, 5000);
    }
  }
  if (skipped) toast(`Skipped ${skipped} file${skipped > 1 ? 's' : ''} that weren’t STL.`);
  rebuildParts();
}

// The two lock parts were exported with separate origins, so the inner is seated in the body here:
// stand it up, turn it to its locked angle, then drop it to the floor of the cavity.
function seatInner(geometry) {
  geometry.translate(-14, -14.01, -0.21);
  geometry.rotateX(-Math.PI / 2);
  geometry.rotateY(118 * DEG);
  geometry.translate(18.96, 25, 18.96);
}

async function loadSample() {
  try {
    const names = ['LockBody_Rev2.STL', 'Inner_Rev2.STL'];
    const files = await Promise.all(names.map(async (name) => {
      const res = await fetch(`examples/${name}`);
      if (!res.ok) throw new Error(res.status);
      return new File([await res.blob()], name);
    }));
    state.upAxis = 'y';
    $('#up-axis').value = 'y';
    await loadFiles(files, { replace: true, prepare: { Inner_Rev2: seatInner } });
    // A glass body lets the inner show through
    const body = state.parts.find((p) => p.name.startsWith('LockBody'));
    Object.assign(body, { materialKey: 'glass', opacity: MATERIALS.glass.opacity });
    styleMesh(body);
    syncEditor();
  } catch {
    toast('The sample needs the page served from GitHub Pages or a local server.', 5000);
  }
}

/* ---------- Panel UI ---------- */

function renderPartsList() {
  const list = $('#parts-list');
  list.innerHTML = '';
  $('#parts-empty').hidden = state.parts.length > 0;
  if (!state.parts.length) return;

  const row = (part) => {
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.tabIndex = 0;
    const sw = document.createElement('span');
    sw.className = 'sw';
    const nm = document.createElement('span');
    nm.className = 'nm';
    const ct = document.createElement('span');
    ct.className = 'ct';
    li.append(sw, nm, ct);
    if (part) {
      sw.style.background = part.color;
      nm.textContent = shortName(part);
      nm.title = part.name;
      ct.textContent = fmt(part.triangles);
      ct.title = 'Triangles';
      const eye = document.createElement('button');
      eye.type = 'button';
      eye.className = 'eye';
      eye.innerHTML = part.visible ? ICON_EYE : ICON_EYE_OFF;
      eye.title = part.visible ? 'Hide part' : 'Show part';
      eye.setAttribute('aria-pressed', String(part.visible));
      eye.setAttribute('aria-label', `${part.visible ? 'Hide' : 'Show'} ${part.name}`);
      eye.addEventListener('click', (e) => {
        e.stopPropagation();
        part.visible = !part.visible;
        styleMesh(part);
        renderPartsList();
        updateChrome();
      });
      li.append(eye);
      li.classList.toggle('hidden-part', !part.visible);
      li.setAttribute('aria-selected', String(state.selected === part.id));
      li.dataset.id = part.id;
    } else {
      li.className = 'all';
      sw.classList.add('multi');
      nm.textContent = 'All parts';
      ct.textContent = String(state.parts.length);
      li.append(document.createElement('span'));
      li.setAttribute('aria-selected', String(state.selected === null));
    }
    const pick = () => select(part ? part.id : null);
    li.addEventListener('click', pick);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    return li;
  };

  if (state.parts.length > 1) list.append(row(null));
  state.parts.forEach((p) => list.append(row(p)));
}

function select(id) {
  state.selected = state.parts.length > 1 ? id : null;
  state.parts.forEach(styleMesh);
  renderPartsList();
  syncEditor();
  const li = $(`#parts-list li[data-id="${id}"]`);
  if (li) li.scrollIntoView({ block: 'nearest' });
}

function targets() {
  if (state.selected === null) return state.parts;
  return state.parts.filter((p) => p.id === state.selected);
}

function syncEditor() {
  const ts = targets();
  const single = state.selected !== null ? ts[0] : (state.parts.length === 1 ? state.parts[0] : null);
  $('#edit-target').textContent = single ? shortName(single) : 'All parts';
  const same = (key) => ts.length && ts.every((p) => p[key] === ts[0][key]) ? ts[0][key] : null;
  const color = same('color');
  document.querySelectorAll('#palette button').forEach((b) =>
    b.setAttribute('aria-pressed', String(color !== null && b.dataset.hex === color.toLowerCase())));
  if (color) $('#custom-color').value = color;
  const mat = same('materialKey');
  $('#material-select').value = mat ?? '';
  const op = same('opacity');
  $('#opacity').value = op ?? 1;
  paintRange($('#opacity'));
  $('#opacity-out').textContent = op === null ? (ts.length ? 'Mixed' : '100%') : `${Math.round(op * 100)}%`;
  const disabled = !state.parts.length;
  document.querySelectorAll('#editor button, #editor select, #editor input').forEach((el) => { el.disabled = disabled; });
  syncTransform();
}

/* ---------- Move and rotate ---------- */

const AXES = ['x', 'y', 'z'];
// Move rows in plain words; y is up in the upright model
const MOVE_ROWS = [
  { axis: 'x', label: 'Left / right' },
  { axis: 'y', label: 'Down / up' },
  { axis: 'z', label: 'Back / forward' },
];
const ROT_ROWS = [
  { axis: 'x', label: 'Tilt X' },
  { axis: 'y', label: 'Turn Y' },
  { axis: 'z', label: 'Roll Z' },
];

function singlePart() {
  return state.selected !== null && state.parts.length > 1 ? state.parts.find((p) => p.id === state.selected) : null;
}
// Rotation edits the selected part, or the whole model when all parts are selected
function rotTarget() {
  const p = singlePart();
  return p ? p.rot : state.modelRot;
}
function rotStep() { return state.snap ? 5 : 1; }
function snapAngle(v) {
  const s = rotStep();
  let a = Math.round(v / s) * s;
  a = ((a + 180) % 360 + 360) % 360 - 180; // keep within -180..180
  return a === -180 ? 180 : a;
}
function niceStep(size) {
  const raw = size / 60;
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / p;
  return (n < 2 ? 1 : n < 5 ? 2 : 5) * p;
}
function fmtNum(v) { return String(Math.round(v * 1000) / 1000); }

function buildTransformUI() {
  const moveBox = $('#move-rows');
  for (const r of MOVE_ROWS) {
    const row = document.createElement('div');
    row.className = 'nudge';
    row.innerHTML = `<span class="nudge-label">${r.label}</span>
      <button type="button" class="btn btn-icon" data-move="${r.axis}" data-sign="-1" aria-label="${r.label}, decrease">−</button>
      <input type="number" class="num" data-move-input="${r.axis}" step="any" aria-label="${r.label} offset">
      <button type="button" class="btn btn-icon" data-move="${r.axis}" data-sign="1" aria-label="${r.label}, increase">+</button>`;
    moveBox.append(row);
  }
  const rotBox = $('#rot-rows');
  for (const r of ROT_ROWS) {
    const row = document.createElement('div');
    row.className = 'rot-row';
    row.innerHTML = `<div class="rot-head"><span>${r.label}</span>
        <span class="rot-val"><input type="number" class="num num-small" data-rot-input="${r.axis}" aria-label="${r.label} in degrees">°</span></div>
      <div class="rot-ctl">
        <button type="button" class="btn btn-icon" data-rot="${r.axis}" data-sign="-1" aria-label="${r.label}, rotate back">−</button>
        <input type="range" min="-180" max="180" step="5" data-rot-range="${r.axis}" aria-label="${r.label}">
        <button type="button" class="btn btn-icon" data-rot="${r.axis}" data-sign="1" aria-label="${r.label}, rotate forward">+</button>
      </div>`;
    rotBox.append(row);
  }

  const afterMove = () => { layoutModel({ recenter: false, refit: false }); updateChrome(); syncTransform(); };
  const afterRot = () => {
    // Turning the whole model re-centres it on the spin axis; turning one part doesn't
    layoutModel({ recenter: !singlePart(), refit: false });
    updateChrome(); syncTransform();
  };

  document.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => {
    const p = singlePart(); if (!p) return;
    p.offset[b.dataset.move] += Number(b.dataset.sign) * state.moveStep;
    afterMove();
  }));
  document.querySelectorAll('[data-move-input]').forEach((inp) => inp.addEventListener('change', () => {
    const p = singlePart(); if (!p) return;
    const v = Number(inp.value);
    if (Number.isFinite(v)) p.offset[inp.dataset.moveInput] = v;
    afterMove();
  }));
  document.querySelectorAll('[data-rot]').forEach((b) => b.addEventListener('click', () => {
    const r = rotTarget(), ax = b.dataset.rot;
    r[ax] = snapAngle(r[ax] + Number(b.dataset.sign) * rotStep());
    afterRot();
  }));
  document.querySelectorAll('[data-rot-range]').forEach((inp) => inp.addEventListener('input', () => {
    rotTarget()[inp.dataset.rotRange] = snapAngle(Number(inp.value));
    afterRot();
  }));
  document.querySelectorAll('[data-rot-input]').forEach((inp) => inp.addEventListener('change', () => {
    const v = Number(inp.value);
    if (Number.isFinite(v)) rotTarget()[inp.dataset.rotInput] = snapAngle(v);
    afterRot();
  }));

  $('#snap-toggle').addEventListener('change', (e) => {
    state.snap = e.target.checked;
    const r = rotTarget();
    AXES.forEach((ax) => { r[ax] = snapAngle(r[ax]); });
    afterRot();
  });
  $('#move-step').addEventListener('change', (e) => { state.moveStep = Number(e.target.value); });
  $('#reset-transform').addEventListener('click', () => {
    const p = singlePart();
    if (p) { p.offset.set(0, 0, 0); p.rot = { x: 0, y: 0, z: 0 }; afterMove(); }
    else { state.modelRot = { x: 0, y: 0, z: 0 }; afterRot(); }
  });
}

function fillMoveSteps() {
  const sel = $('#move-step');
  const size = state.extents ? Math.max(state.extents.x, state.extents.y, state.extents.z) : 100;
  const base = niceStep(size);
  const steps = [base / 10, base, base * 5, base * 10].map((v) => Number(v.toPrecision(3)));
  const keep = steps.includes(state.moveStep) ? state.moveStep : base;
  sel.innerHTML = steps.map((s) => `<option value="${s}">${fmtNum(s)} mm</option>`).join('');
  sel.value = String(Number(keep.toPrecision(3)));
  state.moveStep = Number(sel.value);
}

function syncTransform() {
  const has = state.parts.length > 0;
  const p = singlePart();
  $('#transform').hidden = !has;
  if (!has) return;
  $('#move-block').hidden = !p;
  $('#move-hint').hidden = !!p || state.parts.length < 2;
  $('#transform-target').textContent = p ? shortName(p) : 'The whole model';
  $('#reset-transform').textContent = p ? 'Reset this part' : 'Reset model rotation';
  if (p) AXES.forEach((ax) => {
    const inp = document.querySelector(`[data-move-input="${ax}"]`);
    if (document.activeElement !== inp) inp.value = fmtNum(p.offset[ax]);
  });
  const r = rotTarget();
  AXES.forEach((ax) => {
    const range = document.querySelector(`[data-rot-range="${ax}"]`);
    range.step = String(rotStep());
    range.value = String(r[ax]);
    paintRange(range);
    const inp = document.querySelector(`[data-rot-input="${ax}"]`);
    inp.step = String(rotStep());
    if (document.activeElement !== inp) inp.value = String(r[ax]);
  });
}

function edit(fn) {
  targets().forEach((p) => { fn(p); styleMesh(p); });
  renderPartsList();
  syncEditor();
}

function updateChrome() {
  const has = state.parts.length > 0;
  $('#empty').hidden = has;
  $('#titleblock').hidden = !has;
  $('#viewhint').hidden = !has;
  $('#reset-view').hidden = !has;
  $('#clear-btn').disabled = !has;
  $('#export-btn').disabled = !has || !state.parts.some((p) => p.visible);
  $('#crop').hidden = !has || !$('#frame-toggle').checked;
  if (has) {
    $('#tb-name').textContent = state.files.length === 1 ? state.files[0].name : `${state.files.length} files`;
    $('#tb-name').title = state.files.map((f) => f.name).join(', ');
    $('#tb-parts').textContent = `${fmt(state.parts.length)} ${state.parts.length === 1 ? 'part' : 'parts'}`;
    $('#tb-tris').textContent = `${fmt(state.parts.reduce((s, p) => s + p.triangles, 0))} triangles`;
    const e = state.extents;
    $('#tb-ext').textContent = `${round(e.x)} × ${round(e.z)} × ${round(e.y)}`;
    $('#tb-ext').title = 'Width × depth × height in file units (usually mm)';
  }
  updateFrameInfo();
  updateGround();
}

function frameCount() {
  return Math.max(2, Math.round((60000 / state.rpm) / state.delay));
}
function updateFrameInfo() {
  const n = frameCount();
  const secs = (n * state.delay) / 1000;
  const step = 360 / n;
  let text = `${n} frames, ${secs.toFixed(1)} s loop, ${step.toFixed(1)}° per frame.`;
  if (step > 2.5) text += ' This will look choppy, so lower the speed.';
  else if (n > 400) text += ' This will be a large file.';
  if (state.delay === 20) text += ' Some apps play 50 fps slowly.';
  $('#frame-info').textContent = text;
  $('#speed-out').textContent = `${state.rpm} RPM`;
}

/* ---------- Build static controls ---------- */

for (const c of PALETTE) {
  const b = document.createElement('button');
  b.type = 'button';
  b.style.background = c.hex;
  b.dataset.hex = c.hex;
  b.title = c.name;
  b.setAttribute('aria-label', c.name);
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => edit((p) => { p.color = c.hex; }));
  $('#palette').append(b);
}
{
  const sel = $('#material-select');
  const mixed = document.createElement('option');
  mixed.value = '';
  mixed.textContent = 'Mixed';
  mixed.hidden = true;
  sel.append(mixed);
  for (const [key, m] of Object.entries(MATERIALS)) {
    const o = document.createElement('option');
    o.value = key;
    o.textContent = m.label;
    sel.append(o);
  }
}

$('#custom-color').addEventListener('input', (e) => edit((p) => { p.color = e.target.value; }));
$('#material-select').addEventListener('change', (e) => {
  const key = e.target.value;
  if (!MATERIALS[key]) return;
  edit((p) => {
    p.materialKey = key;
    p.opacity = MATERIALS[key].opacity;
    if (MATERIALS[key].color) p.color = MATERIALS[key].color;
  });
});
$('#opacity').addEventListener('input', (e) => edit((p) => { p.opacity = Number(e.target.value); }));

$('#file-input').addEventListener('change', (e) => { loadFiles(e.target.files); e.target.value = ''; });
$('#sample-btn').addEventListener('click', loadSample);
$('#clear-btn').addEventListener('click', () => {
  clearParts();
  state.files.forEach((f) => f.geometry.dispose());
  state.files = [];
  renderPartsList(); syncEditor(); updateChrome();
});
$('#split-toggle').addEventListener('change', (e) => { state.autoSplit = e.target.checked; if (state.files.length) rebuildParts(); });
$('#up-axis').addEventListener('change', (e) => { state.upAxis = e.target.value; if (state.parts.length) { layoutModel(); updateChrome(); syncTransform(); } });

$('#speed').addEventListener('input', (e) => { state.rpm = Number(e.target.value); paintRange(e.target); updateFrameInfo(); });
$('#opacity').addEventListener('input', (e) => paintRange(e.target));
$('#shadow-toggle').addEventListener('change', updateGround);
document.querySelectorAll('[data-dir]').forEach((b) => b.addEventListener('click', () => {
  state.dir = Number(b.dataset.dir);
  document.querySelectorAll('[data-dir]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
}));
function syncPlay() {
  const b = $('#play-btn');
  b.textContent = state.playing ? 'Pause preview' : 'Play preview';
  b.setAttribute('aria-pressed', String(state.playing));
}
$('#play-btn').addEventListener('click', () => { state.playing = !state.playing; syncPlay(); });

document.querySelectorAll('[data-theme][role="radio"]').forEach((b) => b.addEventListener('click', () => {
  state.theme = b.dataset.theme;
  state.bg = 'theme';
  applyTheme();
}));

for (const type of ['input', 'click']) {
  $('#bg-color').addEventListener(type, (e) => { state.bgColor = e.target.value; state.bg = 'color'; applyTheme(); });
}
$('#bg-image').addEventListener('change', (e) => { if (e.target.files[0]) setBackgroundImage(e.target.files[0]); e.target.value = ''; });

$('#size').addEventListener('change', (e) => { state.size = Number(e.target.value); });
$('#fps').addEventListener('change', (e) => { state.delay = Number(e.target.value); updateFrameInfo(); });
$('#frame-toggle').addEventListener('change', updateChrome);
$('#reset-view').addEventListener('click', () => layoutModel({ recenter: true, refit: true }));

/* ---------- Drag and drop ---------- */

const stage = $('#stage');
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; stage.classList.add('dragging'); });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) stage.classList.remove('dragging'); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  stage.classList.remove('dragging');
  if (e.dataTransfer?.files?.length) loadFiles(e.dataTransfer.files);
});

/* ---------- Picking parts in the preview ---------- */

let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || state.parts.length < 2) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  downAt = null;
  if (moved > 5) return; // that was an orbit, not a click
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1,
  );
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(state.parts.filter((p) => p.visible).map((p) => p.mesh), false);
  select(hits.length ? hits[0].object.userData.partId : null);
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !state.exporting && $('#overlay').hidden) select(null);
});

/* ---------- Resize and render loop ---------- */

function resize() {
  const w = viewportEl.clientWidth, h = viewportEl.clientHeight;
  if (!w || !h || state.exporting) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (state.bg === 'image') paintBackground();
  // The GIF is square and covers the narrower side of the preview
  const s = Math.min(w, h) - 2;
  const crop = $('#crop');
  crop.style.width = crop.style.height = `${s}px`;
  crop.style.left = `${(w - s) / 2}px`;
  crop.style.top = `${(h - s) / 2}px`;
}
new ResizeObserver(resize).observe(viewportEl);

const clock = new THREE.Clock();
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.1);
  if (state.exporting) return;
  if (state.playing) turntable.rotation.y += state.dir * (state.rpm / 60) * Math.PI * 2 * dt;
  controls.update();
  renderer.render(scene, camera);
}

/* ---------- GIF export ---------- */

function showOverlay(mode) {
  $('#overlay').hidden = false;
  $('#progress-wrap').hidden = mode !== 'progress';
  $('#result').hidden = mode !== 'result';
  $('#ov-title').textContent = mode === 'progress' ? 'Creating GIF' : 'Your GIF is ready';
  (mode === 'progress' ? $('#cancel-btn') : $('#download-btn')).focus();
}

async function exportGif() {
  const size = state.size;
  const ss = Math.min(2, 2048 / size); // render larger, then scale down for smoother edges
  const rw = Math.round(size * ss);
  const frames = frameCount();

  const expCam = new THREE.PerspectiveCamera();
  expCam.position.copy(camera.position);
  expCam.quaternion.copy(camera.quaternion);
  expCam.near = camera.near; expCam.far = camera.far;
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  expCam.fov = THREE.MathUtils.radToDeg(Math.min(vfov, hfov));
  expCam.aspect = 1;
  expCam.updateProjectionMatrix();

  const out = document.createElement('canvas');
  out.width = out.height = size;
  const octx = out.getContext('2d', { willReadFrequently: true });
  octx.imageSmoothingQuality = 'high';

  state.exporting = true;
  state.cancelled = false;
  state.parts.forEach(styleMesh); // drops the selection highlight
  const prevRatio = renderer.getPixelRatio();
  const prevSize = renderer.getSize(new THREE.Vector2());
  const startAngle = turntable.rotation.y;
  renderer.setPixelRatio(1);
  renderer.setSize(rw, rw, false);
  paintBackground(size, size);

  showOverlay('progress');
  const fill = $('#bar-fill'), ptext = $('#progress-text');

  let blob = null;
  try {
    blob = await encodeGif({
      frameCount: frames,
      width: size,
      height: size,
      delay: state.delay,
      useDither: $('#dither').checked,
      isCancelled: () => state.cancelled,
      onProgress: (f, label) => { fill.style.width = `${(f * 100).toFixed(1)}%`; ptext.textContent = `${label}, ${Math.round(f * 100)}%`; },
      renderFrame: (i) => {
        turntable.rotation.y = startAngle + state.dir * (Math.PI * 2 * i) / frames;
        renderer.render(scene, expCam);
        octx.drawImage(renderer.domElement, 0, 0, rw, rw, 0, 0, size, size);
        return out;
      },
    });
  } catch (err) {
    console.error(err);
    toast('The GIF couldn’t be created. Try a smaller size or a lower frame rate.', 6000);
  } finally {
    turntable.rotation.y = startAngle;
    renderer.setPixelRatio(prevRatio);
    renderer.setSize(prevSize.x, prevSize.y, false);
    state.exporting = false;
    paintBackground();
    state.parts.forEach(styleMesh);
    resize();
  }

  if (!blob) { $('#overlay').hidden = true; return; }
  if (state.gifUrl) URL.revokeObjectURL(state.gifUrl);
  state.gifUrl = URL.createObjectURL(blob);
  $('#result-img').src = state.gifUrl;
  const name = state.files.length === 1 ? state.files[0].name : 'assembly';
  $('#download-btn').href = state.gifUrl;
  $('#download-btn').download = `${name}-turntable.gif`;
  const mb = blob.size / (1024 * 1024);
  $('#result-info').textContent = `${size} × ${size} px, ${frames} frames, ${mb >= 1 ? mb.toFixed(1) + ' MB' : Math.round(blob.size / 1024) + ' KB'}.`;
  showOverlay('result');
}

$('#export-btn').addEventListener('click', exportGif);
$('#cancel-btn').addEventListener('click', () => { state.cancelled = true; });
$('#close-btn').addEventListener('click', () => { $('#overlay').hidden = true; $('#export-btn').focus(); });

/* ---------- Start ---------- */

buildTransformUI();
applyTheme();
paintRange($('#speed'));
paintRange($('#opacity'));
syncPlay();
renderPartsList();
syncEditor();
updateChrome();
resize();
tick();

// Let keyboard users open the file pickers from their labels
for (const [label, input] of [['#upload-label', '#file-input'], ['#bg-image-label', '#bg-image']]) {
  $(label).addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $(input).click(); }
  });
}
