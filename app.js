import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// --------------------------------------------------
// Utilities
// --------------------------------------------------
const $ = (id) => document.getElementById(id);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function uid() {
  return 'm_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function toast(message, type = 'info') {
  const container = $('toast-container');
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' error' : '');
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 2800);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  const num = parseInt(full, 16);
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

function rgbToHex(r, g, b) {
  const to = (v) => clamp(Math.round(v * 255), 0, 255).toString(16).padStart(2, '0');
  return '#' + to(r) + to(g) + to(b);
}

function sanitizeFilename(name) {
  return (name || 'model')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'model';
}

function round(v, decimals = 3) {
  const f = Math.pow(10, decimals);
  return Math.round(v * f) / f;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// --------------------------------------------------
// State
// --------------------------------------------------
const state = {
  objects: [], // { id, mesh, type, name, baseDims }
  selectedId: null,
  gridVisible: true,
  snapToGround: false,
  history: [],
  historyIndex: -1,
  isRestoring: false,
  idCounter: 1,
};

const DEFAULT_COLOR = '#7c8cff';

// --------------------------------------------------
// Scene setup
// --------------------------------------------------
const canvas = $('three-canvas');
const viewport = $('viewport');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
camera.position.set(140, 120, 140);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 20, 0);
controls.minDistance = 30;
controls.maxDistance = 700;
controls.maxPolarAngle = Math.PI - 0.1;
controls.update();

// Lights
const ambient = new THREE.AmbientLight(0xffffff, 0.65);
scene.add(ambient);

const hemi = new THREE.HemisphereLight(0xdde7ff, 0x8a7a6a, 0.35);
scene.add(hemi);

const dirLight = new THREE.DirectionalLight(0xffffff, 0.85);
dirLight.position.set(120, 180, 100);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(2048, 2048);
const d = 220;
dirLight.shadow.camera.left = -d;
dirLight.shadow.camera.right = d;
dirLight.shadow.camera.top = d;
dirLight.shadow.camera.bottom = -d;
dirLight.shadow.camera.near = 10;
dirLight.shadow.camera.far = 600;
dirLight.shadow.bias = -0.0005;
scene.add(dirLight);

const backLight = new THREE.DirectionalLight(0x9fb4ff, 0.25);
backLight.position.set(-120, 80, -120);
scene.add(backLight);

// Ground
const groundGeo = new THREE.PlaneGeometry(2000, 2000);
const groundMat = new THREE.ShadowMaterial({ opacity: 0.22 });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.y = 0;
ground.receiveShadow = true;
ground.name = '__ground__';
scene.add(ground);

// Grid
const grid = new THREE.GridHelper(400, 40, 0x5a6275, 0x2f3642);
grid.position.y = 0.01;
grid.name = '__grid__';
scene.add(grid);

// Axis helper (subtle)
const axisGroup = new THREE.Group();
axisGroup.name = '__axes__';
function makeAxis(from, to, color) {
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55 });
  const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
  return new THREE.Line(geo, mat);
}
axisGroup.add(makeAxis(new THREE.Vector3(0, 0.02, 0), new THREE.Vector3(60, 0.02, 0), 0xd46a6a));
axisGroup.add(makeAxis(new THREE.Vector3(0, 0.02, 0), new THREE.Vector3(0, 60, 0), 0x6fcf8a));
axisGroup.add(makeAxis(new THREE.Vector3(0, 0.02, 0), new THREE.Vector3(0, 0.02, 60), 0x6a9ee0));
scene.add(axisGroup);

function resizeRenderer() {
  const rect = viewport.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

window.addEventListener('resize', resizeRenderer);

// --------------------------------------------------
// Object creation
// --------------------------------------------------
function createGeometry(type) {
  switch (type) {
    case 'box':
      return { geo: new THREE.BoxGeometry(40, 40, 40), baseDims: { x: 40, y: 40, z: 40 } };
    case 'sphere':
      return { geo: new THREE.SphereGeometry(22, 48, 32), baseDims: { x: 44, y: 44, z: 44 } };
    case 'cylinder':
      return { geo: new THREE.CylinderGeometry(20, 20, 40, 48), baseDims: { x: 40, y: 40, z: 40 } };
    case 'cone':
      return { geo: new THREE.ConeGeometry(22, 44, 48), baseDims: { x: 44, y: 44, z: 44 } };
    case 'torus':
      return { geo: new THREE.TorusGeometry(20, 8, 24, 64), baseDims: { x: 56, y: 16, z: 56 } };
    case 'plane':
      return { geo: new THREE.BoxGeometry(60, 4, 60), baseDims: { x: 60, y: 4, z: 60 } };
    default:
      return { geo: new THREE.BoxGeometry(40, 40, 40), baseDims: { x: 40, y: 40, z: 40 } };
  }
}

function defaultName(type) {
  const map = {
    box: 'Küp',
    sphere: 'Küre',
    cylinder: 'Silindir',
    cone: 'Koni',
    torus: 'Torus',
    plane: 'Düzlem',
  };
  const base = map[type] || 'Nesne';
  const n = state.idCounter++;
  return `${base} ${n}`;
}

function makeMaterial(colorHex) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    metalness: 0.15,
    roughness: 0.45,
    side: THREE.DoubleSide,
  });
}

function addObject(type, options = {}) {
  const { geo, baseDims } = createGeometry(type);
  const color = options.color || DEFAULT_COLOR;
  const material = makeMaterial(color);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const id = options.id || uid();
  const name = options.name || defaultName(type);

  mesh.userData.model = { id, type, name, baseDims: { ...baseDims } };

  // Position
  if (options.position) {
    mesh.position.set(options.position.x, options.position.y, options.position.z);
  } else {
    // place on ground based on height
    const height = baseDims.y;
    mesh.position.set(0, height / 2, 0);
    // slight offset so new objects don't stack exactly
    const offset = (state.objects.length % 5) * 6;
    mesh.position.x += offset;
    mesh.position.z += offset;
  }

  if (options.rotation) {
    mesh.rotation.set(options.rotation.x, options.rotation.y, options.rotation.z);
  }
  if (options.scale) {
    mesh.scale.set(options.scale.x, options.scale.y, options.scale.z);
  }
  if (options.visible === false) {
    mesh.visible = false;
  }

  scene.add(mesh);
  const entry = { id, mesh, type, name, baseDims: { ...baseDims } };
  state.objects.push(entry);

  attachOutline(mesh);
  refreshOutline(mesh);

  if (!options.silent) {
    selectObject(id);
    pushHistory();
    syncUI();
    toast(`${name} eklendi`);
  }

  return entry;
}

function attachOutline(mesh) {
  const edges = new THREE.EdgesGeometry(mesh.geometry, 25);
  const lineMat = new THREE.LineBasicMaterial({ color: 0x9aa8ff, transparent: true, opacity: 0.85 });
  const outline = new THREE.LineSegments(edges, lineMat);
  outline.name = '__outline__';
  outline.visible = false;
  outline.renderOrder = 2;
  // prevent raycast picking outline
  outline.raycast = () => {};
  mesh.add(outline);
}

function refreshOutline(mesh) {
  const outline = mesh.getObjectByName('__outline__');
  if (!outline) return;
  const oldGeo = outline.geometry;
  outline.geometry = new THREE.EdgesGeometry(mesh.geometry, 25);
  if (oldGeo) oldGeo.dispose();
  outline.visible = mesh.userData.model?.id === state.selectedId;
}

function getEntryById(id) {
  return state.objects.find(o => o.id === id) || null;
}

function getSelectedEntry() {
  return state.selectedId ? getEntryById(state.selectedId) : null;
}

// --------------------------------------------------
// Selection & picking
// --------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerDownPos = null;

function setSelectionBadge() {
  const badge = $('selection-badge');
  const nameEl = $('selection-name');
  const entry = getSelectedEntry();
  if (entry) {
    badge.classList.add('has-selection');
    nameEl.textContent = entry.name;
  } else {
    badge.classList.remove('has-selection');
    nameEl.textContent = 'Seçim yok';
  }
}

function selectObject(id) {
  state.selectedId = id;
  for (const obj of state.objects) {
    const outline = obj.mesh.getObjectByName('__outline__');
    if (outline) outline.visible = obj.id === state.selectedId;
  }
  setSelectionBadge();
  syncPropertiesPanel();
  renderObjectList();
}

function clearSelection() {
  selectObject(null);
}

function pickObjectAt(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const meshes = state.objects.filter(o => o.mesh.visible).map(o => o.mesh);
  const hits = raycaster.intersectObjects(meshes, false);
  if (hits.length > 0) {
    const mesh = hits[0].object;
    const id = mesh.userData.model?.id;
    if (id) return id;
  }
  return null;
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  pointerDownPos = { x: e.clientX, y: e.clientY };
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (!pointerDownPos) return;
  const dx = e.clientX - pointerDownPos.x;
  const dy = e.clientY - pointerDownPos.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  pointerDownPos = null;
  // Only treat as click if pointer didn't move much (not an orbit drag)
  if (dist > 6) return;
  const id = pickObjectAt(e.clientX, e.clientY);
  if (id) {
    selectObject(id);
  } else {
    clearSelection();
  }
});

// --------------------------------------------------
// Object operations
// --------------------------------------------------
function removeObject(id, silent = false) {
  const index = state.objects.findIndex(o => o.id === id);
  if (index === -1) return;
  const [entry] = state.objects.splice(index, 1);
  scene.remove(entry.mesh);
  disposeMesh(entry.mesh);
  if (state.selectedId === id) {
    state.selectedId = null;
  }
  if (!silent) {
    pushHistory();
    syncUI();
    toast('Nesne silindi');
  }
}

function disposeMesh(mesh) {
  mesh.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
    if (node.material) {
      if (Array.isArray(node.material)) node.material.forEach(m => m.dispose());
      else node.material.dispose();
    }
  });
}

function duplicateSelected() {
  const entry = getSelectedEntry();
  if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }
  const src = entry.mesh;
  const { geo, baseDims } = createGeometry(entry.type);
  // We want to preserve current dimensions (which may differ from baseDims due to edits)
  // So copy scale and also keep the same baseDims as the source entry.
  const material = makeMaterial('#' + src.material.color.getHexString());
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.copy(src.position).add(new THREE.Vector3(10, 0, 10));
  mesh.rotation.copy(src.rotation);
  mesh.scale.copy(src.scale);
  mesh.visible = src.visible;

  const id = uid();
  const name = entry.name + ' Kopya';
  const copyBaseDims = { ...entry.baseDims };
  mesh.userData.model = { id, type: entry.type, name, baseDims: copyBaseDims };
  scene.add(mesh);
  const newEntry = { id, mesh, type: entry.type, name, baseDims: copyBaseDims };
  state.objects.push(newEntry);
  attachOutline(mesh);
  selectObject(id);
  pushHistory();
  syncUI();
  toast('Nesne çoğaltıldı');
}

function centerSelected() {
  const entry = getSelectedEntry();
  if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }
  entry.mesh.position.x = 0;
  entry.mesh.position.z = 0;
  placeOnGround(entry.mesh);
  pushHistory();
  syncUI();
}

function placeOnGround(mesh) {
  const box = new THREE.Box3().setFromObject(mesh);
  if (box.isEmpty()) return;
  const minY = box.min.y;
  mesh.position.y -= minY;
}

function deleteSelected() {
  const entry = getSelectedEntry();
  if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }
  removeObject(entry.id);
}

function clearAll() {
  if (state.objects.length === 0) { toast('Sahne zaten boş'); return; }
  if (!confirm('Tüm nesneler silinsin mi? Bu işlem geri alınabilir.')) return;
  const ids = state.objects.map(o => o.id);
  for (const id of ids) removeObject(id, true);
  state.selectedId = null;
  pushHistory();
  syncUI();
  toast('Sahne temizlendi');
}

// --------------------------------------------------
// History (undo/redo)
// --------------------------------------------------
function snapshotState() {
  return {
    idCounter: state.idCounter,
    selectedId: state.selectedId,
    objects: state.objects.map(o => ({
      id: o.id,
      type: o.type,
      name: o.name,
      baseDims: { ...o.baseDims },
      position: { x: o.mesh.position.x, y: o.mesh.position.y, z: o.mesh.position.z },
      rotation: { x: o.mesh.rotation.x, y: o.mesh.rotation.y, z: o.mesh.rotation.z },
      scale: { x: o.mesh.scale.x, y: o.mesh.scale.y, z: o.mesh.scale.z },
      color: '#' + o.mesh.material.color.getHexString(),
      visible: o.mesh.visible,
    })),
  };
}

function pushHistory() {
  if (state.isRestoring) return;
  const snap = snapshotState();
  // Discard future if we've undone
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(snap);
  // limit
  if (state.history.length > 60) {
    state.history.shift();
  } else {
    state.historyIndex++;
  }
  // normalize index
  state.historyIndex = state.history.length - 1;
  syncUndoRedoButtons();
}

function restoreSnapshot(snap) {
  state.isRestoring = true;
  // remove existing
  for (const obj of [...state.objects]) {
    scene.remove(obj.mesh);
    disposeMesh(obj.mesh);
  }
  state.objects = [];
  state.idCounter = snap.idCounter || 1;

  for (const item of snap.objects) {
    const { geo, baseDims } = createGeometry(item.type);
    // use stored baseDims (in case of future changes)
    const material = makeMaterial(item.color || DEFAULT_COLOR);
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.set(item.position.x, item.position.y, item.position.z);
    mesh.rotation.set(item.rotation.x, item.rotation.y, item.rotation.z);
    mesh.scale.set(item.scale.x, item.scale.y, item.scale.z);
    mesh.visible = item.visible !== false;
    mesh.userData.model = { id: item.id, type: item.type, name: item.name, baseDims: { ...item.baseDims } };
    scene.add(mesh);
    const entry = { id: item.id, mesh, type: item.type, name: item.name, baseDims: { ...item.baseDims } };
    state.objects.push(entry);
    attachOutline(mesh);
  }

  state.selectedId = snap.selectedId && state.objects.some(o => o.id === snap.selectedId) ? snap.selectedId : null;
  // refresh outlines
  for (const obj of state.objects) {
    const outline = obj.mesh.getObjectByName('__outline__');
    if (outline) outline.visible = obj.id === state.selectedId;
  }

  state.isRestoring = false;
  syncUI();
  syncUndoRedoButtons();
}

function undo() {
  if (state.historyIndex <= 0) { toast('Geri alınacak işlem yok'); return; }
  state.historyIndex--;
  restoreSnapshot(state.history[state.historyIndex]);
}

function redo() {
  if (state.historyIndex >= state.history.length - 1) { toast('Yinelenecek işlem yok'); return; }
  state.historyIndex++;
  restoreSnapshot(state.history[state.historyIndex]);
}

function syncUndoRedoButtons() {
  const undoBtn = $('btn-undo');
  const redoBtn = $('btn-redo');
  undoBtn.style.opacity = state.historyIndex > 0 ? '1' : '0.45';
  redoBtn.style.opacity = state.historyIndex < state.history.length - 1 ? '1' : '0.45';
}

// --------------------------------------------------
// UI sync
// --------------------------------------------------
function syncUI() {
  syncPropertiesPanel();
  renderObjectList();
  syncStats();
  setSelectionBadge();
}

function syncStats() {
  $('stat-objects').textContent = `${state.objects.length} nesne`;
  $('objects-count').textContent = String(state.objects.length);

  let tris = 0;
  for (const obj of state.objects) {
    const geo = obj.mesh.geometry;
    if (!geo) continue;
    const index = geo.index;
    if (index) tris += index.count / 3;
    else {
      const pos = geo.getAttribute('position');
      if (pos) tris += pos.count / 3;
    }
  }
  $('stat-tris').textContent = `${Math.round(tris).toLocaleString('tr-TR')} üçgen`;
}

function syncPropertiesPanel() {
  const entry = getSelectedEntry();
  const empty = $('props-empty');
  const form = $('props-form');

  if (!entry) {
    empty.style.display = 'block';
    form.classList.remove('visible');
    return;
  }

  empty.style.display = 'none';
  form.classList.add('visible');

  const mesh = entry.mesh;
  const model = mesh.userData.model;

  // Name
  const nameInput = $('prop-name');
  if (document.activeElement !== nameInput) nameInput.value = model.name;

  // Position
  setNumInput('pos-x', mesh.position.x);
  setNumInput('pos-y', mesh.position.y);
  setNumInput('pos-z', mesh.position.z);

  // Rotation (degrees)
  setNumInput('rot-x', THREE.MathUtils.radToDeg(mesh.rotation.x));
  setNumInput('rot-y', THREE.MathUtils.radToDeg(mesh.rotation.y));
  setNumInput('rot-z', THREE.MathUtils.radToDeg(mesh.rotation.z));

  // Scale
  setNumInput('scale-x', mesh.scale.x, 2);
  setNumInput('scale-y', mesh.scale.y, 2);
  setNumInput('scale-z', mesh.scale.z, 2);

  // Dimensions
  const base = model.baseDims;
  setNumInput('dim-x', base.x * mesh.scale.x, 2);
  setNumInput('dim-y', base.y * mesh.scale.y, 2);
  setNumInput('dim-z', base.z * mesh.scale.z, 2);

  // Color
  const hex = '#' + mesh.material.color.getHexString();
  const colorInput = $('prop-color');
  if (document.activeElement !== colorInput) colorInput.value = hex;
  $('color-value').textContent = hex.toUpperCase();
  syncColorSwatches(hex);
}

function setNumInput(id, value, decimals = 2) {
  const el = $(id);
  if (!el) return;
  if (document.activeElement === el) return; // don't fight the user
  const v = round(value, decimals);
  // Avoid showing -0
  el.value = Object.is(v, -0) ? '0' : String(v);
}

function syncColorSwatches(hex) {
  const normalized = hex.toLowerCase();
  document.querySelectorAll('.swatch').forEach(sw => {
    sw.classList.toggle('active', sw.dataset.color.toLowerCase() === normalized);
  });
}

function renderObjectList() {
  const list = $('object-list');
  const empty = $('objects-empty');
  list.innerHTML = '';

  if (state.objects.length === 0) {
    empty.style.display = 'block';
    return;
  }
  empty.style.display = 'none';

  // Render in reverse so latest is on top
  const items = [...state.objects].reverse();
  for (const obj of items) {
    const li = document.createElement('li');
    li.className = 'object-item' + (obj.id === state.selectedId ? ' selected' : '');
    li.dataset.id = obj.id;

    const swatch = document.createElement('span');
    swatch.className = 'object-swatch';
    swatch.style.background = '#' + obj.mesh.material.color.getHexString();

    const name = document.createElement('span');
    name.className = 'object-item-name';
    name.textContent = obj.name;

    const type = document.createElement('span');
    type.className = 'object-item-type';
    type.textContent = typeLabel(obj.type);

    const visBtn = document.createElement('button');
    visBtn.className = 'object-item-vis' + (obj.mesh.visible ? '' : ' off');
    visBtn.title = obj.mesh.visible ? 'Gizle' : 'Göster';
    visBtn.dataset.action = 'toggle-vis';
    visBtn.dataset.id = obj.id;
    visBtn.innerHTML = obj.mesh.visible
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.7"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 6.3A11.5 11.5 0 0112 6c6.5 0 10 6 10 6a15.6 15.6 0 01-3.8 4.4M9.5 9.6A2.7 2.7 0 0012 14.7c.5 0 1-.1 1.4-.4M6.2 6.3C2.8 8.2 2 12 2 12s3.5 6 10 6c1.8 0 3.4-.5 4.8-1.1"/></svg>';

    li.appendChild(swatch);
    li.appendChild(name);
    li.appendChild(type);
    li.appendChild(visBtn);

    li.addEventListener('click', (e) => {
      const target = e.target.closest('[data-action="toggle-vis"]');
      if (target) {
        e.stopPropagation();
        toggleVisibility(obj.id);
        return;
      }
      selectObject(obj.id);
    });

    list.appendChild(li);
  }
}

function typeLabel(type) {
  const map = { box: 'Küp', sphere: 'Küre', cylinder: 'Silindir', cone: 'Koni', torus: 'Torus', plane: 'Düzlem' };
  return map[type] || type;
}

function toggleVisibility(id) {
  const entry = getEntryById(id);
  if (!entry) return;
  entry.mesh.visible = !entry.mesh.visible;
  // if hiding selected, keep selection but outline is fine
  pushHistory();
  syncUI();
}

// --------------------------------------------------
// Property bindings
// --------------------------------------------------
function bindPropertyInputs() {
  // Name
  const nameInput = $('prop-name');
  nameInput.addEventListener('input', () => {
    const entry = getSelectedEntry();
    if (!entry) return;
    entry.name = nameInput.value;
    entry.mesh.userData.model.name = entry.name;
    setSelectionBadge();
    renderObjectList();
  });
  nameInput.addEventListener('change', () => { pushHistory(); syncUI(); });

  // Position
  bindNumInputs(['pos-x', 'pos-y', 'pos-z'], (vals) => {
    const entry = getSelectedEntry();
    if (!entry) return;
    entry.mesh.position.set(vals[0], vals[1], vals[2]);
  });

  // Rotation (degrees)
  bindNumInputs(['rot-x', 'rot-y', 'rot-z'], (vals) => {
    const entry = getSelectedEntry();
    if (!entry) return;
    entry.mesh.rotation.set(
      THREE.MathUtils.degToRad(vals[0]),
      THREE.MathUtils.degToRad(vals[1]),
      THREE.MathUtils.degToRad(vals[2])
    );
  });

  // Scale
  bindScaleInputs();

  // Dimensions
  bindDimensionInputs();

  // Color
  const colorInput = $('prop-color');
  colorInput.addEventListener('input', () => {
    const entry = getSelectedEntry();
    if (!entry) return;
    entry.mesh.material.color.set(colorInput.value);
    $('color-value').textContent = colorInput.value.toUpperCase();
    syncColorSwatches(colorInput.value);
    renderObjectList();
  });
  colorInput.addEventListener('change', () => { pushHistory(); syncUI(); });

  // Swatches
  document.querySelectorAll('.swatch').forEach(sw => {
    sw.addEventListener('click', () => {
      const entry = getSelectedEntry();
      if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }
      const color = sw.dataset.color;
      entry.mesh.material.color.set(color);
      $('prop-color').value = color;
      $('color-value').textContent = color.toUpperCase();
      syncColorSwatches(color);
      renderObjectList();
      pushHistory();
      syncUI();
    });
  });
}

function readNum(id, fallback = 0) {
  const el = $(id);
  const v = parseFloat(el.value);
  return Number.isFinite(v) ? v : fallback;
}

function bindNumInputs(ids, applyFn) {
  ids.forEach(id => {
    const el = $(id);
    el.addEventListener('input', () => {
      applyFn(ids.map(readNum));
      syncStats();
    });
    el.addEventListener('change', () => {
      applyFn(ids.map(readNum));
      pushHistory();
      syncUI();
    });
  });
}

function bindScaleInputs() {
  const ids = ['scale-x', 'scale-y', 'scale-z'];
  ids.forEach((id, axisIndex) => {
    const el = $(id);
    el.addEventListener('input', () => {
      const entry = getSelectedEntry();
      if (!entry) return;
      const locked = $('scale-lock').checked;
      let val = readNum(id, 1);
      if (Math.abs(val) < 0.001) val = 0.001;
      if (locked) {
        // Apply uniform scale based on changed axis
        const current = [entry.mesh.scale.x, entry.mesh.scale.y, entry.mesh.scale.z];
        const old = current[axisIndex] || 1;
        const ratio = val / old;
        entry.mesh.scale.set(current[0] * ratio, current[1] * ratio, current[2] * ratio);
        // update other fields
        $('scale-x').value = String(round(entry.mesh.scale.x, 3));
        $('scale-y').value = String(round(entry.mesh.scale.y, 3));
        $('scale-z').value = String(round(entry.mesh.scale.z, 3));
      } else {
        const sx = readNum('scale-x', 1);
        const sy = readNum('scale-y', 1);
        const sz = readNum('scale-z', 1);
        entry.mesh.scale.set(
          Math.abs(sx) < 0.001 ? 0.001 : sx,
          Math.abs(sy) < 0.001 ? 0.001 : sy,
          Math.abs(sz) < 0.001 ? 0.001 : sz
        );
      }
      // sync dimension fields
      syncDimensionFields(entry);
      syncStats();
    });
    el.addEventListener('change', () => { pushHistory(); syncUI(); });
  });
}

function syncDimensionFields(entry) {
  const base = entry.mesh.userData.model.baseDims;
  const sx = entry.mesh.scale.x;
  const sy = entry.mesh.scale.y;
  const sz = entry.mesh.scale.z;
  if (document.activeElement !== $('dim-x')) $('dim-x').value = String(round(base.x * sx, 2));
  if (document.activeElement !== $('dim-y')) $('dim-y').value = String(round(base.y * sy, 2));
  if (document.activeElement !== $('dim-z')) $('dim-z').value = String(round(base.z * sz, 2));
}

function bindDimensionInputs() {
  const ids = ['dim-x', 'dim-y', 'dim-z'];
  ids.forEach((id, axisIndex) => {
    const el = $(id);
    el.addEventListener('input', () => {
      const entry = getSelectedEntry();
      if (!entry) return;
      const base = entry.mesh.userData.model.baseDims;
      const baseAxis = [base.x, base.y, base.z][axisIndex] || 1;
      let val = readNum(id, baseAxis);
      if (val < 0.1) val = 0.1;
      const newScale = val / baseAxis;
      const locked = $('scale-lock').checked;

      if (locked) {
        const current = [entry.mesh.scale.x, entry.mesh.scale.y, entry.mesh.scale.z][axisIndex] || 1;
        const ratio = newScale / current;
        entry.mesh.scale.set(
          entry.mesh.scale.x * ratio,
          entry.mesh.scale.y * ratio,
          entry.mesh.scale.z * ratio
        );
        $('scale-x').value = String(round(entry.mesh.scale.x, 3));
        $('scale-y').value = String(round(entry.mesh.scale.y, 3));
        $('scale-z').value = String(round(entry.mesh.scale.z, 3));
        // sync all dims
        $('dim-x').value = String(round(base.x * entry.mesh.scale.x, 2));
        $('dim-y').value = String(round(base.y * entry.mesh.scale.y, 2));
        $('dim-z').value = String(round(base.z * entry.mesh.scale.z, 2));
      } else {
        if (axisIndex === 0) entry.mesh.scale.x = newScale;
        if (axisIndex === 1) entry.mesh.scale.y = newScale;
        if (axisIndex === 2) entry.mesh.scale.z = newScale;
        if (axisIndex === 0) $('scale-x').value = String(round(entry.mesh.scale.x, 3));
        if (axisIndex === 1) $('scale-y').value = String(round(entry.mesh.scale.y, 3));
        if (axisIndex === 2) $('scale-z').value = String(round(entry.mesh.scale.z, 3));
      }
      syncStats();
    });
    el.addEventListener('change', () => { pushHistory(); syncUI(); });
  });
}

// --------------------------------------------------
// Export helpers
// --------------------------------------------------
function getExportEntries() {
  const selectedOnly = $('export-selected-only').checked;
  if (selectedOnly) {
    const entry = getSelectedEntry();
    if (!entry) return { entries: [], error: 'Dışa aktarmak için bir nesne seçin.' };
    if (!entry.mesh.visible) return { entries: [], error: 'Seçili nesne gizli. Dışa aktarmadan önce görünür yapın.' };
    return { entries: [entry], error: null };
  }
  const entries = state.objects.filter(o => o.mesh.visible);
  if (entries.length === 0) return { entries: [], error: 'Dışa aktarılacak görünür nesne yok.' };
  return { entries, error: null };
}

function getMeshWorldTriangles(mesh) {
  // Returns array of { a: Vector3, b: Vector3, c: Vector3, normal: Vector3 }
  const geo = mesh.geometry.clone();
  geo.applyMatrix4(mesh.matrixWorld);
  const index = geo.index;
  const pos = geo.getAttribute('position');
  const triangles = [];

  const readVertex = (i, out) => {
    out.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    return out;
  };

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const normal = new THREE.Vector3();

  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      readVertex(index.getX(i), a);
      readVertex(index.getX(i + 1), b);
      readVertex(index.getX(i + 2), c);
      cb.subVectors(c, b);
      ab.subVectors(a, b);
      normal.crossVectors(cb, ab).normalize();
      triangles.push({
        a: a.clone(), b: b.clone(), c: c.clone(),
        normal: normal.clone(),
      });
    }
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      readVertex(i, a);
      readVertex(i + 1, b);
      readVertex(i + 2, c);
      cb.subVectors(c, b);
      ab.subVectors(a, b);
      normal.crossVectors(cb, ab).normalize();
      triangles.push({
        a: a.clone(), b: b.clone(), c: c.clone(),
        normal: normal.clone(),
      });
    }
  }

  geo.dispose();
  return triangles;
}

function collectAllTriangles(entries) {
  const all = [];
  for (const entry of entries) {
    const tris = getMeshWorldTriangles(entry.mesh);
    for (const t of tris) {
      all.push({ ...t, color: '#' + entry.mesh.material.color.getHexString(), name: entry.name });
    }
  }
  return all;
}

// --------------------------------------------------
// STL Export
// --------------------------------------------------
function exportSTL(entries, binary = true) {
  const triangles = collectAllTriangles(entries);
  if (triangles.length === 0) throw new Error('Dışa aktarılacak geometri bulunamadı.');

  if (binary) {
    const buffer = new ArrayBuffer(84 + triangles.length * 50);
    const view = new DataView(buffer);
    // Header (80 bytes)
    const header = 'Mobil 3D Studio - Binary STL';
    for (let i = 0; i < 80; i++) {
      view.setUint8(i, i < header.length ? header.charCodeAt(i) : 0);
    }
    view.setUint32(80, triangles.length, true);
    let offset = 84;
    for (const t of triangles) {
      // normal
      view.setFloat32(offset, t.normal.x, true); offset += 4;
      view.setFloat32(offset, t.normal.y, true); offset += 4;
      view.setFloat32(offset, t.normal.z, true); offset += 4;
      // vertices
      for (const v of [t.a, t.b, t.c]) {
        view.setFloat32(offset, v.x, true); offset += 4;
        view.setFloat32(offset, v.y, true); offset += 4;
        view.setFloat32(offset, v.z, true); offset += 4;
      }
      // attribute byte count
      view.setUint16(offset, 0, true); offset += 2;
    }
    return new Blob([buffer], { type: 'model/stl' });
  } else {
    let out = 'solid model\n';
    for (const t of triangles) {
      out += `  facet normal ${fmtSTL(t.normal.x)} ${fmtSTL(t.normal.y)} ${fmtSTL(t.normal.z)}\n`;
      out += '    outer loop\n';
      out += `      vertex ${fmtSTL(t.a.x)} ${fmtSTL(t.a.y)} ${fmtSTL(t.a.z)}\n`;
      out += `      vertex ${fmtSTL(t.b.x)} ${fmtSTL(t.b.y)} ${fmtSTL(t.b.z)}\n`;
      out += `      vertex ${fmtSTL(t.c.x)} ${fmtSTL(t.c.y)} ${fmtSTL(t.c.z)}\n`;
      out += '    endloop\n';
      out += '  endfacet\n';
    }
    out += 'endsolid model\n';
    return new Blob([out], { type: 'model/stl' });
  }
}

function fmtSTL(n) {
  // STL ASCII prefers plain decimal; avoid scientific notation
  const v = Math.abs(n) < 1e-9 ? 0 : n;
  return v.toFixed(6);
}

// --------------------------------------------------
// OBJ Export
// --------------------------------------------------
function exportOBJ(entries) {
  let out = '# Mobil 3D Studio OBJ export\n';
  out += '# Units: millimeters\n';
  let vertexOffset = 0;

  for (const entry of entries) {
    const tris = getMeshWorldTriangles(entry.mesh);
    const name = sanitizeFilename(entry.name) || 'object';
    out += `\no ${name}\n`;

    // Write vertices and normals per triangle (simple, unshared)
    // This is straightforward and avoids dedup complexity.
    for (const t of tris) {
      out += `v ${fmtOBJ(t.a.x)} ${fmtOBJ(t.a.y)} ${fmtOBJ(t.a.z)}\n`;
      out += `v ${fmtOBJ(t.b.x)} ${fmtOBJ(t.b.y)} ${fmtOBJ(t.b.z)}\n`;
      out += `v ${fmtOBJ(t.c.x)} ${fmtOBJ(t.c.y)} ${fmtOBJ(t.c.z)}\n`;
    }
    for (const t of tris) {
      out += `vn ${fmtOBJ(t.normal.x)} ${fmtOBJ(t.normal.y)} ${fmtOBJ(t.normal.z)}\n`;
    }
    for (let i = 0; i < tris.length; i++) {
      const base = vertexOffset + i * 3 + 1; // 1-based
      const nIndex = (vertexOffset / 3) + i + 1;
      out += `f ${base}//${nIndex} ${base + 1}//${nIndex} ${base + 2}//${nIndex}\n`;
    }
    vertexOffset += tris.length * 3;
  }

  return new Blob([out], { type: 'model/obj' });
}

function fmtOBJ(n) {
  const v = Math.abs(n) < 1e-9 ? 0 : n;
  // Use reasonable precision
  return Number(v.toFixed(6)).toString();
}

// --------------------------------------------------
// 3MF Export (minimal ZIP + 3MF model)
// --------------------------------------------------
function export3MF(entries) {
  // Build model XML
  const modelXml = build3MFModel(entries);
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

  const files = [
    { name: '[Content_Types].xml', data: strToUint8(contentTypes) },
    { name: '_rels/.rels', data: strToUint8(rels) },
    { name: '3D/3dmodel.model', data: strToUint8(modelXml) },
  ];

  const zipBytes = buildZipStore(files);
  return new Blob([zipBytes], { type: 'model/3mf' });
}

function build3MFModel(entries) {
  // Assign a basematerial per entry (by color)
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n`;
  xml += `  <metadata name="Application">Mobil 3D Studio</metadata>\n`;
  xml += `  <resources>\n`;

  // Base materials
  xml += `    <basematerials id="1">\n`;
  entries.forEach((entry, i) => {
    const color = '#' + entry.mesh.material.color.getHexString();
    const name = escapeXml(entry.name || `Mat${i + 1}`);
    // 3MF displaycolor is #RRGGBBAA
    xml += `      <base name="${name}" displaycolor="${color.toUpperCase()}FF" />\n`;
  });
  xml += `    </basematerials>\n`;

  // Objects
  const buildItems = [];
  entries.forEach((entry, i) => {
    const objectId = i + 2; // 1 is basematerials
    buildItems.push(objectId);
    const tris = getMeshWorldTriangles(entry.mesh);
    const name = escapeXml(entry.name || `Object ${objectId}`);
    xml += `    <object id="${objectId}" name="${name}" type="model" pid="1" pindex="${i}">\n`;
    xml += `      <mesh>\n`;
    xml += `        <vertices>\n`;
    for (const t of tris) {
      for (const v of [t.a, t.b, t.c]) {
        xml += `          <vertex x="${fmt3(v.x)}" y="${fmt3(v.y)}" z="${fmt3(v.z)}" />\n`;
      }
    }
    xml += `        </vertices>\n`;
    xml += `        <triangles>\n`;
    for (let t = 0; t < tris.length; t++) {
      const base = t * 3;
      xml += `          <triangle v1="${base}" v2="${base + 1}" v3="${base + 2}" />\n`;
    }
    xml += `        </triangles>\n`;
    xml += `      </mesh>\n`;
    xml += `    </object>\n`;
  });

  xml += `  </resources>\n`;
  xml += `  <build>\n`;
  for (const id of buildItems) {
    xml += `    <item objectid="${id}" />\n`;
  }
  xml += `  </build>\n`;
  xml += `</model>\n`;
  return xml;
}

function fmt3(n) {
  const v = Math.abs(n) < 1e-9 ? 0 : n;
  return Number(v.toFixed(6)).toString();
}

function strToUint8(str) {
  return new TextEncoder().encode(str);
}

// CRC32 table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(uint8) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < uint8.length; i++) {
    c = CRC_TABLE[(c ^ uint8[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosDateTime() {
  // Use a fixed or current time. Fixed is fine for reproducibility.
  const now = new Date();
  const year = Math.max(1980, now.getFullYear());
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const hours = now.getHours();
  const minutes = now.getMinutes();
  const seconds = Math.floor(now.getSeconds() / 2);
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

function buildZipStore(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { dosTime, dosDate } = dosDateTime();

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.data;
    const crc = crc32(data);
    const size = data.length;

    // Local header
    const local = new ArrayBuffer(30 + nameBytes.length);
    const lv = new DataView(local);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0, true);  // flags
    lv.setUint16(8, 0, true);  // compression: store
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true); // compressed
    lv.setUint32(22, size, true); // uncompressed
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra len
    new Uint8Array(local).set(nameBytes, 30);

    localParts.push(new Uint8Array(local));
    localParts.push(data);

    // Central header
    const central = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(central);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0, true);  // flags
    cv.setUint16(10, 0, true); // compression
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra
    cv.setUint16(32, 0, true); // comment
    cv.setUint16(34, 0, true); // disk start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // local header offset
    new Uint8Array(central).set(nameBytes, 46);
    centralParts.push(new Uint8Array(central));

    offset += local.byteLength + data.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const centralOffset = offset;

  // End of central directory
  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true); // disk number
  ev.setUint16(6, 0, true); // disk start
  ev.setUint16(8, files.length, true); // entries on disk
  ev.setUint16(10, files.length, true); // total entries
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralOffset, true);
  ev.setUint16(20, 0, true); // comment len

  // Concatenate
  const totalSize = offset + centralSize + eocd.byteLength;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) { out.set(part, pos); pos += part.length; }
  for (const part of centralParts) { out.set(part, pos); pos += part.length; }
  out.set(new Uint8Array(eocd), pos);
  return out;
}

// --------------------------------------------------
// GLB Export
// --------------------------------------------------
function exportGLB(entries) {
  return new Promise((resolve, reject) => {
    const exporter = new GLTFExporter();
    const group = new THREE.Group();
    group.name = 'Scene';

    for (const entry of entries) {
      const mesh = entry.mesh;
      // Clone geometry and bake world transform
      const geo = mesh.geometry.clone();
      geo.applyMatrix4(mesh.matrixWorld);
      const mat = mesh.material.clone();
      const clone = new THREE.Mesh(geo, mat);
      clone.name = entry.name || 'Object';
      group.add(clone);
    }

    exporter.parse(
      group,
      (result) => {
        // cleanup
        group.traverse((node) => {
          if (node.geometry) node.geometry.dispose();
          if (node.material) node.material.dispose();
        });
        if (result instanceof ArrayBuffer) {
          resolve(new Blob([result], { type: 'model/gltf-binary' }));
        } else {
          // Should not happen with binary:true, but just in case
          const json = JSON.stringify(result);
          resolve(new Blob([json], { type: 'model/gltf+json' }));
        }
      },
      (err) => {
        reject(err || new Error('GLB dışa aktarma başarısız.'));
      },
      { binary: true, embedImages: true, onlyVisible: true }
    );
  });
}

// --------------------------------------------------
// Export UI
// --------------------------------------------------
function getSelectedFormat() {
  const checked = document.querySelector('input[name="export-format"]:checked');
  return checked ? checked.value : 'stl';
}

function syncExportOptionsUI() {
  const format = getSelectedFormat();
  // Update selected class on labels
  document.querySelectorAll('.format-option').forEach(opt => {
    const radio = opt.querySelector('input[type="radio"]');
    opt.classList.toggle('selected', radio && radio.checked);
  });

  // STL binary option only relevant for STL
  const stlRow = $('stl-binary-row');
  stlRow.style.display = format === 'stl' ? 'inline-flex' : 'none';

  const note = $('export-note');
  if (format === 'stl') {
    note.textContent = 'STL geometriyi üçgen ağ olarak dışa aktarır. Renk bilgisi STL dosyasında saklanmaz. Birimler milimetre (mm) kabul edilir.';
  } else if (format === '3mf') {
    note.textContent = '3MF, geometriyi ve temel renk bilgisini tek dosyada paketler. Birimler milimetre (mm) olarak dışa aktarılır.';
  } else if (format === 'obj') {
    note.textContent = 'OBJ yaygın bir ağ formatıdır. Bu dışa aktarma geometriyi OBJ olarak kaydeder (MTL malzeme dosyası oluşturulmaz). Birimler milimetre (mm) kabul edilir.';
  } else if (format === 'glb') {
    note.textContent = 'GLB, renk ve malzeme bilgisiyle birlikte taşınabilir bir 3D formattır. Görüntüleme ve paylaşım için uygundur.';
  }
}

function openExportModal() {
  if (state.objects.length === 0) {
    toast('Dışa aktarmak için önce bir nesne ekleyin', 'error');
    return;
  }
  const modal = $('export-modal');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  syncExportOptionsUI();
}

function closeExportModal() {
  const modal = $('export-modal');
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

async function doExport() {
  const format = getSelectedFormat();
  const { entries, error } = getExportEntries();
  if (error) { toast(error, 'error'); return; }

  const baseName = entries.length === 1 ? sanitizeFilename(entries[0].name) : 'model';
  const btn = $('btn-export-confirm');
  btn.disabled = true;

  try {
    let blob;
    let ext;

    if (format === 'stl') {
      const binary = $('export-binary-stl').checked;
      blob = exportSTL(entries, binary);
      ext = 'stl';
    } else if (format === '3mf') {
      blob = export3MF(entries);
      ext = '3mf';
    } else if (format === 'obj') {
      blob = exportOBJ(entries);
      ext = 'obj';
    } else if (format === 'glb') {
      blob = await exportGLB(entries);
      ext = 'glb';
    } else {
      throw new Error('Bilinmeyen format.');
    }

    downloadBlob(blob, `${baseName}.${ext}`);
    toast(`${ext.toUpperCase()} dosyası indirildi`);
    closeExportModal();
  } catch (err) {
    console.error(err);
    toast('Dışa aktarma başarısız: ' + (err && err.message ? err.message : 'Bilinmeyen hata'), 'error');
  } finally {
    btn.disabled = false;
  }
}

// --------------------------------------------------
// Event wiring
// --------------------------------------------------
function bindUI() {
  // Add object buttons
  document.querySelectorAll('[data-add]').forEach(btn => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.add;
      addObject(type);
    });
  });

  // Top bar
  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);
  $('btn-export-open').addEventListener('click', openExportModal);

  // Viewport tools
  $('btn-reset-view').addEventListener('click', resetView);
  $('btn-toggle-grid').addEventListener('click', toggleGrid);
  $('btn-snap').addEventListener('click', () => {
    const entry = getSelectedEntry();
    if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }
    placeOnGround(entry.mesh);
    pushHistory();
    syncUI();
    toast('Nesne zemine hizalandı');
  });

  // Panel actions
  $('btn-duplicate').addEventListener('click', duplicateSelected);
  $('btn-delete').addEventListener('click', deleteSelected);
  $('btn-center').addEventListener('click', centerSelected);
  $('btn-clear-all').addEventListener('click', clearAll);

  // Tabs
  document.querySelectorAll('.panel-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      document.querySelectorAll('.panel-tab').forEach(t => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.toggle('active', c.id === `tab-${target}`));
    });
  });

  // Export modal
  $('btn-export-close').addEventListener('click', closeExportModal);
  $('btn-export-cancel').addEventListener('click', closeExportModal);
  $('btn-export-confirm').addEventListener('click', doExport);
  $('export-modal').addEventListener('click', (e) => {
    if (e.target === $('export-modal')) closeExportModal();
  });

  // Format radios
  document.querySelectorAll('input[name="export-format"]').forEach(radio => {
    radio.addEventListener('change', syncExportOptionsUI);
  });
  // Also clicking the label
  document.querySelectorAll('.format-option').forEach(opt => {
    opt.addEventListener('click', () => {
      const radio = opt.querySelector('input[type="radio"]');
      if (radio) { radio.checked = true; syncExportOptionsUI(); }
    });
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', handleKeydown);

  // Prevent context menu on canvas (orbit uses right drag)
  renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
}

function resetView() {
  camera.position.set(140, 120, 140);
  controls.target.set(0, 20, 0);
  controls.update();
}

function toggleGrid() {
  state.gridVisible = !state.gridVisible;
  grid.visible = state.gridVisible;
  axisGroup.visible = state.gridVisible;
  $('btn-toggle-grid').classList.toggle('active', !state.gridVisible ? false : false);
  // keep button subtle; no active state needed, but give feedback
  toast(state.gridVisible ? 'Izgara gösteriliyor' : 'Izgara gizlendi');
}

function handleKeydown(e) {
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) {
    // Allow Escape to blur
    if (e.key === 'Escape') e.target.blur();
    return;
  }

  const mod = e.metaKey || e.ctrlKey;

  if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    e.preventDefault();
    undo();
    return;
  }
  if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
    e.preventDefault();
    redo();
    return;
  }
  if (mod && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    duplicateSelected();
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (getSelectedEntry()) {
      e.preventDefault();
      deleteSelected();
    }
    return;
  }
  if (e.key === 'Escape') {
    closeExportModal();
    clearSelection();
    return;
  }
  if (e.key.toLowerCase() === 'f') {
    focusSelected();
    return;
  }
}

function focusSelected() {
  const entry = getSelectedEntry();
  if (!entry) { resetView(); return; }
  const box = new THREE.Box3().setFromObject(entry.mesh);
  const center = new THREE.Vector3();
  box.getCenter(center);
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 30);
  const dist = maxDim * 2.2;
  controls.target.copy(center);
  camera.position.set(center.x + dist, center.y + dist * 0.8, center.z + dist);
  controls.update();
}

// --------------------------------------------------
// Render loop
// --------------------------------------------------
function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

// --------------------------------------------------
// Init
// --------------------------------------------------
function seedScene() {
  // Add a sample object so the user sees something immediately
  const box = addObject('box', { silent: true, color: '#7c8cff', name: 'Küp 1' });
  box.mesh.position.set(-28, 20, 0);
  box.mesh.rotation.set(0, THREE.MathUtils.degToRad(15), 0);

  const cyl = addObject('cylinder', { silent: true, color: '#4ecdc4', name: 'Silindir 1' });
  cyl.mesh.position.set(34, 20, 10);

  state.idCounter = 3;
  // Update names to be clean (defaultName used counter before we set it)
  box.name = 'Küp 1';
  box.mesh.userData.model.name = 'Küp 1';
  cyl.name = 'Silindir 1';
  cyl.mesh.userData.model.name = 'Silindir 1';

  selectObject(box.id);
  // Set initial history baseline
  state.history = [];
  state.historyIndex = -1;
  pushHistory();
  syncUI();
}

function init() {
  resizeRenderer();
  bindPropertyInputs();
  bindUI();
  seedScene();
  syncUndoRedoButtons();
  animate();

  // Hide hint after a while
  setTimeout(() => {
    const hint = $('viewport-hint');
    if (hint) hint.classList.add('hidden');
  }, 5000);

  // Re-render on orientation change
  window.addEventListener('orientationchange', () => {
    setTimeout(resizeRenderer, 100);
  });
}

init();
