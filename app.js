import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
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

function formatNum(value, digits = 2) {
  if (!Number.isFinite(value)) return '0';
  return Number(value).toLocaleString('tr-TR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

function dateStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function debounce(fn, wait = 200) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

function showLoading(message = 'Yükleniyor…') {
  const overlay = $('loading-overlay');
  if (!overlay) return;
  $('loading-text').textContent = message;
  overlay.hidden = false;
}

function hideLoading() {
  const overlay = $('loading-overlay');
  if (overlay) overlay.hidden = true;
}

function fileExtension(name) {
  const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

async function shareBlob(blob, filename, mime) {
  const file = new File([blob], filename, { type: mime });
  if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file], title: 'Eco3D Studio' });
    return true;
  }
  downloadBlob(blob, filename);
  return false;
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
  objects: [], // { id, mesh, type, name, baseDims, geometryKey, materialPreset, origin }
  selectedId: null,
  gridVisible: true,
  snapToGround: false,
  history: [],
  historyIndex: -1,
  isRestoring: false,
  idCounter: 1,
  geometryStore: new Map(), // geometryKey -> { position, normal, index }
  gizmoMode: 'translate',
  snapEnabled: false,
  sceneSettings: { density: 1.24, shadows: true },
  buildPlate: { enabled: true, preset: 'ad5x', width: 220, depth: 220, height: 220 },
  measure: { active: false, points: [], result: null },
  autosaveTimer: null,
  autosaveWarned: false,
  installPrompt: null,
};

const DEFAULT_COLOR = '#7c8cff';
const AUTOSAVE_KEY = 'eco3d.autosave.v2';
const MATERIAL_PRESETS = {
  plastic: { label: 'Plastik', roughness: 0.45, metalness: 0.05, opacity: 1, transparent: false },
  matte: { label: 'Mat', roughness: 0.9, metalness: 0.0, opacity: 1, transparent: false },
  glossy: { label: 'Parlak', roughness: 0.12, metalness: 0.08, opacity: 1, transparent: false },
  metal: { label: 'Metalik', roughness: 0.24, metalness: 0.92, opacity: 1, transparent: false },
  glass: { label: 'Saydam', roughness: 0.06, metalness: 0.0, opacity: 0.38, transparent: true },
  rubber: { label: 'Kauçuk', roughness: 0.95, metalness: 0.0, opacity: 1, transparent: false },
};

const PRINTER_PRESETS = {
  ad5x: { label: 'Flashforge Adventurer 5M / AD5X', width: 220, depth: 220, height: 220 },
  a1mini: { label: 'Bambu Lab A1 mini', width: 180, depth: 180, height: 180 },
  bambu256: { label: 'Bambu Lab A1 / P1 / X1', width: 256, depth: 256, height: 256 },
  ender3: { label: 'Creality Ender 3 / K1', width: 220, depth: 220, height: 250 },
  prusa_mk4: { label: 'Prusa MK4', width: 250, depth: 210, height: 220 },
  kobra2: { label: 'Anycubic Kobra 2', width: 220, depth: 220, height: 250 },
  custom: { label: 'Özel', width: 220, depth: 220, height: 220 },
};

// --------------------------------------------------
// Scene setup
// --------------------------------------------------
const canvas = $('three-canvas');
const viewport = $('viewport');

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
} catch (err) {
  console.error(err);
  viewport.innerHTML = `
    <div class="webgl-error">
      <h2>3D görünüm başlatılamadı</h2>
      <p>Tarayıcınızda WebGL kapalı veya desteklenmiyor. Lütfen güncel bir Chrome, Safari veya Firefox kullanın; gizli mod yerine normal sekmede açmayı deneyin.</p>
    </div>`;
  throw err;
}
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

// Transform gizmo (move / rotate / scale)
const gizmo = new TransformControls(camera, renderer.domElement);
gizmo.setSize(0.9);
gizmo.setSpace('world');
scene.add(gizmo);
let gizmoDragging = false;
let gizmoJustDragged = false;

gizmo.addEventListener('dragging-changed', (event) => {
  controls.enabled = !event.value;
  if (event.value) {
    gizmoDragging = true;
    gizmoJustDragged = true;
  } else {
    gizmoDragging = false;
    // Keep the flag for the click handler that fires right after pointerup.
    setTimeout(() => { gizmoJustDragged = false; }, 0);
    pushHistory();
    syncUI();
  }
});

gizmo.addEventListener('objectChange', () => {
  syncPropertiesPanel();
  scheduleMetrics();
  updateBuildPlateStatus();
});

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

// --------------------------------------------------
// Build plate / printer volume
// --------------------------------------------------
const buildPlateGroup = new THREE.Group();
buildPlateGroup.name = 'buildPlate';
scene.add(buildPlateGroup);

function normalizeBuildPlate(raw = {}) {
  const preset = Object.prototype.hasOwnProperty.call(PRINTER_PRESETS, raw.preset) ? raw.preset : 'ad5x';
  const base = PRINTER_PRESETS[preset] || PRINTER_PRESETS.ad5x;
  const pick = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n, 50, 1000) : fallback;
  };
  const width = pick(raw.width, base.width);
  const depth = pick(raw.depth, base.depth);
  const height = pick(raw.height, base.height);
  return {
    enabled: raw.enabled !== false,
    preset,
    width,
    depth,
    height,
  };
}

function getBuildPlate() {
  return normalizeBuildPlate(state.buildPlate);
}

function clearBuildPlate() {
  while (buildPlateGroup.children.length) {
    const child = buildPlateGroup.children[0];
    buildPlateGroup.remove(child);
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
  }
}

function makeBuildPlateLabel(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(17, 22, 31, 0.72)';
  ctx.strokeStyle = 'rgba(126, 200, 255, 0.55)';
  ctx.lineWidth = 3;
  const r = 18;
  const x = 8, y = 8, w = canvas.width - 16, h = canvas.height - 16;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#d8efff';
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.userData.isBuildPlateLabel = true;
  return sprite;
}

function rebuildBuildPlate() {
  clearBuildPlate();
  const bp = getBuildPlate();
  state.buildPlate = bp;
  buildPlateGroup.visible = bp.enabled;
  if (!bp.enabled) {
    updateBuildPlateStatus();
    return;
  }

  const w = bp.width;
  const d = bp.depth;
  const h = bp.height;

  // Surface
  const surfaceGeo = new THREE.PlaneGeometry(w, d);
  const surfaceMat = new THREE.MeshBasicMaterial({
    color: 0x7ec8ff,
    transparent: true,
    opacity: 0.045,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const surface = new THREE.Mesh(surfaceGeo, surfaceMat);
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = 0.02;
  surface.renderOrder = 0;
  buildPlateGroup.add(surface);

  // Border on the bed
  const borderPoints = [
    new THREE.Vector3(-w / 2, 0.03, -d / 2),
    new THREE.Vector3(w / 2, 0.03, -d / 2),
    new THREE.Vector3(w / 2, 0.03, d / 2),
    new THREE.Vector3(-w / 2, 0.03, d / 2),
    new THREE.Vector3(-w / 2, 0.03, -d / 2),
  ];
  const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPoints);
  const borderMat = new THREE.LineBasicMaterial({ color: 0x7ec8ff, transparent: true, opacity: 0.85 });
  buildPlateGroup.add(new THREE.Line(borderGeo, borderMat));

  // Volume box
  const boxGeo = new THREE.BoxGeometry(w, h, d);
  const edgesGeo = new THREE.EdgesGeometry(boxGeo);
  boxGeo.dispose();
  const edgesMat = new THREE.LineDashedMaterial({
    color: 0x7ec8ff,
    transparent: true,
    opacity: 0.28,
    dashSize: 6,
    gapSize: 4,
  });
  const edges = new THREE.LineSegments(edgesGeo, edgesMat);
  edges.computeLineDistances();
  edges.position.y = h / 2;
  buildPlateGroup.add(edges);

  // Corner posts
  const corners = [
    [-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2],
  ];
  const postMat = new THREE.LineBasicMaterial({ color: 0x7ec8ff, transparent: true, opacity: 0.22 });
  for (const [cx, cz] of corners) {
    const g = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(cx, 0.03, cz),
      new THREE.Vector3(cx, h, cz),
    ]);
    buildPlateGroup.add(new THREE.Line(g, postMat.clone()));
  }
  postMat.dispose();

  // Origin cross
  const crossMat = new THREE.LineBasicMaterial({ color: 0xff8a8a, transparent: true, opacity: 0.7 });
  const crossSize = Math.min(w, d) * 0.08;
  const c1 = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-crossSize, 0.04, 0), new THREE.Vector3(crossSize, 0.04, 0),
  ]);
  const c2 = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.04, -crossSize), new THREE.Vector3(0, 0.04, crossSize),
  ]);
  buildPlateGroup.add(new THREE.Line(c1, crossMat));
  buildPlateGroup.add(new THREE.Line(c2, crossMat.clone()));

  // Label
  const label = makeBuildPlateLabel(`${Math.round(w)}×${Math.round(d)}×${Math.round(h)} mm`);
  const labelScale = Math.max(40, Math.min(90, Math.min(w, d) * 0.35));
  label.scale.set(labelScale, labelScale * 0.375, 1);
  label.position.set(0, 0.5, d / 2 + Math.min(18, d * 0.08));
  buildPlateGroup.add(label);

  // Keep grid sized nicely relative to bed
  const gridSize = Math.max(200, Math.ceil(Math.max(w, d) / 50) * 50 + 100);
  grid.scale.set(gridSize / 200, 1, gridSize / 200);

  updateBuildPlateStatus();
}

function getBuildPlateBounds() {
  const bp = getBuildPlate();
  return {
    minX: -bp.width / 2,
    maxX: bp.width / 2,
    minY: 0,
    maxY: bp.height,
    minZ: -bp.depth / 2,
    maxZ: bp.depth / 2,
    width: bp.width,
    depth: bp.depth,
    height: bp.height,
  };
}

function getObjectWorldBounds(entry) {
  entry.mesh.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(entry.mesh);
  if (box.isEmpty()) {
    const p = entry.mesh.position;
    return { minX: p.x, maxX: p.x, minY: p.y, maxY: p.y, minZ: p.z, maxZ: p.z };
  }
  return {
    minX: box.min.x, maxX: box.max.x,
    minY: box.min.y, maxY: box.max.y,
    minZ: box.min.z, maxZ: box.max.z,
  };
}

function updateBuildPlateStatus() {
  const el = $('buildplate-status');
  const text = $('buildplate-status-text');
  if (!el || !text) return;
  const bp = getBuildPlate();
  el.classList.remove('ok', 'warn', 'error');
  if (!bp.enabled) {
    text.textContent = `Tabla sınırı gizli (${Math.round(bp.width)}×${Math.round(bp.depth)}×${Math.round(bp.height)} mm)`;
    return;
  }
  const name = bp.preset && PRINTER_PRESETS[bp.preset] ? PRINTER_PRESETS[bp.preset].label : 'Özel';
  if (state.objects.length === 0) {
    el.classList.add('ok');
    text.textContent = `${name}: ${Math.round(bp.width)}×${Math.round(bp.depth)}×${Math.round(bp.height)} mm tabla hazır.`;
    return;
  }
  const b = getBuildPlateBounds();
  let outside = 0;
  const eps = 0.5;
  for (const obj of state.objects) {
    if (!obj.mesh.visible) continue;
    const ob = getObjectWorldBounds(obj);
    if (ob.minX < b.minX - eps || ob.maxX > b.maxX + eps ||
        ob.minZ < b.minZ - eps || ob.maxZ > b.maxZ + eps ||
        ob.minY < b.minY - eps || ob.maxY > b.maxY + eps) {
      outside++;
    }
  }
  if (outside === 0) {
    el.classList.add('ok');
    text.textContent = `Tüm nesneler tabla içinde (${Math.round(bp.width)}×${Math.round(bp.depth)}×${Math.round(bp.height)} mm).`;
  } else {
    el.classList.add('warn');
    text.textContent = `${outside} nesne tabla sınırının dışında (${Math.round(bp.width)}×${Math.round(bp.depth)}×${Math.round(bp.height)} mm).`;
  }
}

function setBuildPlate(patch = {}, options = {}) {
  const merged = normalizeBuildPlate({ ...getBuildPlate(), ...patch });
  // If preset changed to a known preset (not custom) and no explicit dimensions given, apply preset dims
  if (patch.preset && patch.preset !== 'custom' && patch.width === undefined && patch.depth === undefined && patch.height === undefined) {
    const p = PRINTER_PRESETS[patch.preset];
    if (p) {
      merged.width = p.width;
      merged.depth = p.depth;
      merged.height = p.height;
    }
  }
  // If dimensions were manually edited, mark as custom
  if ((patch.width !== undefined || patch.depth !== undefined || patch.height !== undefined) && !patch.preset) {
    const p = PRINTER_PRESETS[merged.preset];
    if (!p || p.width !== merged.width || p.depth !== merged.depth || p.height !== merged.height) {
      merged.preset = 'custom';
    }
  }
  // If preset explicitly custom, keep current numeric values
  state.buildPlate = merged;
  rebuildBuildPlate();
  syncSettingsUI();
  scheduleAutosave();
  if (options.toast) toast(options.toast);
}

function fitSelectedToBuildPlate() {
  const entry = getSelectedEntry();
  if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }
  const bp = getBuildPlate();
  if (!bp.enabled) { toast('Önce tabla sınırını açın', 'error'); return; }
  entry.mesh.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(entry.mesh);
  if (box.isEmpty()) { toast('Nesne boyutu hesaplanamadı', 'error'); return; }
  const size = new THREE.Vector3();
  box.getSize(size);
  const margin = 4; // mm
  const availW = Math.max(10, bp.width - margin * 2);
  const availD = Math.max(10, bp.depth - margin * 2);
  const availH = Math.max(10, bp.height - margin * 2);
  const sx = size.x > 0.001 ? availW / size.x : 1;
  const sy = size.y > 0.001 ? availH / size.y : 1;
  const sz = size.z > 0.001 ? availD / size.z : 1;
  const factor = Math.min(sx, sy, sz, 1);
  if (factor < 0.999) {
    entry.mesh.scale.multiplyScalar(factor);
  }
  // center on plate and place on bed
  entry.mesh.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(entry.mesh);
  const center = new THREE.Vector3();
  box2.getCenter(center);
  entry.mesh.position.x += (0 - center.x);
  entry.mesh.position.z += (0 - center.z);
  entry.mesh.updateMatrixWorld(true);
  const box3 = new THREE.Box3().setFromObject(entry.mesh);
  entry.mesh.position.y += (0 - box3.min.y);
  if (state.snapToGround) entry.mesh.position.y = Math.max(0, entry.mesh.position.y);
  entry.mesh.updateMatrixWorld(true);
  refreshOutline(entry.mesh);
  pushHistory();
  syncUI();
  toast(factor < 0.999 ? 'Nesne tabla içine ölçeklendirildi ve yerleştirildi' : 'Nesne tabla içine yerleştirildi');
}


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

// Measurement overlay (not part of the exported model)
const measureGroup = new THREE.Group();
measureGroup.name = '__measure__';
scene.add(measureGroup);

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
function dimsFromGeometry(geo) {
  geo.computeBoundingBox();
  const size = new THREE.Vector3();
  geo.boundingBox.getSize(size);
  return { x: size.x, y: size.y, z: size.z };
}

class HelixCurve extends THREE.Curve {
  constructor(radius = 16, height = 54, turns = 4) {
    super();
    this.radius = radius;
    this.height = height;
    this.turns = turns;
  }
  getPoint(t, target = new THREE.Vector3()) {
    const angle = t * Math.PI * 2 * this.turns;
    return target.set(
      Math.cos(angle) * this.radius,
      t * this.height,
      Math.sin(angle) * this.radius
    );
  }
}

function makeGearGeometry() {
  const teeth = 14;
  const rootRadius = 22;
  const tipRadius = 27;
  const holeRadius = 7;
  const thickness = 9;
  const shape = new THREE.Shape();
  const steps = teeth * 4;
  for (let i = 0; i < steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const phase = i % 4;
    const radius = (phase === 1 || phase === 2) ? tipRadius : rootRadius;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, holeRadius, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 24 });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

function makeStarGeometry() {
  const outer = 27;
  const inner = 11.5;
  const tips = 5;
  const depth = 9;
  const shape = new THREE.Shape();
  for (let i = 0; i < tips * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / tips;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 24 });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

function makeSpringGeometry() {
  const curve = new HelixCurve(16, 54, 4);
  const geo = new THREE.TubeGeometry(curve, 240, 3.8, 12, false);
  geo.center();
  return geo;
}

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
    case 'capsule': {
      const geo = new THREE.CapsuleGeometry(16, 26, 10, 24);
      return { geo, baseDims: dimsFromGeometry(geo) };
    }
    case 'pyramid': {
      const geo = new THREE.ConeGeometry(27, 46, 4, 1);
      geo.rotateY(Math.PI / 4);
      return { geo, baseDims: dimsFromGeometry(geo) };
    }
    case 'gear': {
      const geo = makeGearGeometry();
      return { geo, baseDims: dimsFromGeometry(geo) };
    }
    case 'star': {
      const geo = makeStarGeometry();
      return { geo, baseDims: dimsFromGeometry(geo) };
    }
    case 'spring': {
      const geo = makeSpringGeometry();
      return { geo, baseDims: dimsFromGeometry(geo) };
    }
    case 'torusKnot': {
      const geo = new THREE.TorusKnotGeometry(16, 5, 160, 20, 2, 3);
      return { geo, baseDims: dimsFromGeometry(geo) };
    }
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
    capsule: 'Kapsül',
    pyramid: 'Piramit',
    gear: 'Dişli',
    star: 'Yıldız',
    spring: 'Yay',
    torusKnot: 'Düğüm',
    custom: 'Model',
  };
  const base = map[type] || 'Nesne';
  const n = state.idCounter++;
  return `${base} ${n}`;
}

function makeMaterial(colorHex, presetId = 'plastic') {
  const preset = MATERIAL_PRESETS[presetId] || MATERIAL_PRESETS.plastic;
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex || DEFAULT_COLOR),
    metalness: preset.metalness,
    roughness: preset.roughness,
    side: THREE.DoubleSide,
  });
  if (preset.transparent) {
    material.transparent = true;
    material.opacity = preset.opacity;
    material.depthWrite = false;
  }
  return material;
}

function applyMaterialPreset(entry, presetId) {
  if (!entry) return;
  const preset = MATERIAL_PRESETS[presetId] || MATERIAL_PRESETS.plastic;
  const mat = entry.mesh.material;
  mat.metalness = preset.metalness;
  mat.roughness = preset.roughness;
  mat.transparent = preset.transparent;
  mat.opacity = preset.opacity;
  mat.depthWrite = !preset.transparent;
  mat.needsUpdate = true;
  entry.materialPreset = presetId;
  if (entry.mesh.userData.model) entry.mesh.userData.model.materialPreset = presetId;
}

// --------------------------------------------------
// Custom geometry store (imports / mirrored meshes)
// --------------------------------------------------
function registerGeometryData(geometry) {
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const pos = geometry.getAttribute('position');
  if (!pos) throw new Error('Geometri konum verisi içermiyor.');
  const key = 'g_' + uid();
  const normal = geometry.getAttribute('normal');
  state.geometryStore.set(key, {
    position: new Float32Array(pos.array),
    normal: normal ? new Float32Array(normal.array) : null,
    index: geometry.index ? new Uint32Array(geometry.index.array) : null,
  });
  return key;
}

function buildGeometryFromData(data) {
  if (!data || !data.position) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  if (data.normal) geo.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3));
  if (data.index) geo.setIndex(new THREE.BufferAttribute(data.index, 1));
  return geo;
}

function typedArrayToBase64(array) {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToTypedArray(base64, Type) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Type(bytes.buffer);
}

function serializeGeometryData(data) {
  return {
    encoding: 'base64',
    position: typedArrayToBase64(data.position),
    normal: data.normal ? typedArrayToBase64(data.normal) : null,
    index: data.index ? typedArrayToBase64(data.index) : null,
  };
}

function loadGeometryStore(geometries) {
  state.geometryStore = new Map();
  for (const [key, value] of Object.entries(geometries || {})) {
    if (!value || !value.position) continue;
    const isBase64 = value.encoding === 'base64';
    state.geometryStore.set(key, {
      position: isBase64 ? base64ToTypedArray(value.position, Float32Array) : new Float32Array(value.position),
      normal: value.normal
        ? (isBase64 ? base64ToTypedArray(value.normal, Float32Array) : new Float32Array(value.normal))
        : null,
      index: value.index
        ? (isBase64 ? base64ToTypedArray(value.index, Uint32Array) : new Uint32Array(value.index))
        : null,
    });
  }
}

function addObject(type, options = {}) {
  const { geo, baseDims } = createGeometry(type);
  const color = options.color || DEFAULT_COLOR;
  const materialPreset = options.materialPreset || 'plastic';
  const material = makeMaterial(color, materialPreset);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const id = options.id || uid();
  const name = options.name || defaultName(type);

  mesh.userData.model = {
    id,
    type,
    name,
    baseDims: { ...baseDims },
    geometryKey: null,
    materialPreset,
    origin: 'primitive',
  };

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
  const entry = { id, mesh, type, name, baseDims: { ...baseDims }, geometryKey: null, materialPreset, origin: 'primitive' };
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

function addCustomObject(geometry, options = {}) {
  if (!geometry) throw new Error('Geçersiz geometri.');
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const geometryKey = options.geometryKey || registerGeometryData(geometry);
  const baseDims = options.baseDims || dimsFromGeometry(geometry);
  const color = options.color || DEFAULT_COLOR;
  const materialPreset = options.materialPreset || 'plastic';
  const material = makeMaterial(color, materialPreset);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const id = options.id || uid();
  const name = options.name || defaultName('custom');
  const origin = options.origin || 'custom';

  if (options.position) {
    mesh.position.set(options.position.x, options.position.y, options.position.z);
  } else {
    mesh.position.set(0, baseDims.y / 2, 0);
  }
  if (options.rotation) mesh.rotation.set(options.rotation.x, options.rotation.y, options.rotation.z);
  if (options.scale) mesh.scale.set(options.scale.x, options.scale.y, options.scale.z);
  if (options.visible === false) mesh.visible = false;

  mesh.userData.model = {
    id,
    type: 'custom',
    name,
    baseDims: { ...baseDims },
    geometryKey,
    materialPreset,
    origin,
  };

  scene.add(mesh);
  const entry = { id, mesh, type: 'custom', name, baseDims: { ...baseDims }, geometryKey, materialPreset, origin };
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
let pointerDownOnGizmo = false;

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

function updateGizmoAttachment() {
  const entry = getSelectedEntry();
  if (!entry || !entry.mesh.visible || state.measure.active) {
    gizmo.detach();
    gizmo.visible = false;
    return;
  }
  gizmo.visible = true;
  if (gizmo.object !== entry.mesh) gizmo.attach(entry.mesh);
  gizmo.setMode(state.gizmoMode);
  gizmo.setSpace(state.gizmoMode === 'rotate' || state.gizmoMode === 'scale' ? 'local' : 'world');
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
  updateGizmoAttachment();
  scheduleMetrics();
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
  pointerDownOnGizmo = Boolean(gizmo.axis);
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (!pointerDownPos) return;
  const dx = e.clientX - pointerDownPos.x;
  const dy = e.clientY - pointerDownPos.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  pointerDownPos = null;
  const wasOnGizmo = pointerDownOnGizmo;
  pointerDownOnGizmo = false;
  // Only treat as click if pointer didn't move much (not an orbit drag)
  if (dist > 6) return;
  if (gizmoJustDragged || wasOnGizmo) return;
  if (state.measure.active) {
    handleMeasureTap(e.clientX, e.clientY);
    return;
  }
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

function cloneEntry(entry, options = {}) {
  let geo;
  let type;
  let origin;
  let geometryKey = null;

  if (entry.type === 'custom') {
    const data = state.geometryStore.get(entry.geometryKey);
    if (!data) throw new Error('Kopyalanacak geometri bulunamadı.');
    geo = buildGeometryFromData(data);
    type = 'custom';
    origin = entry.origin || 'custom';
    geometryKey = entry.geometryKey;
  } else {
    const created = createGeometry(entry.type);
    geo = created.geo;
    type = entry.type;
    origin = 'primitive';
  }

  const color = '#' + entry.mesh.material.color.getHexString();
  const materialPreset = entry.materialPreset || 'plastic';
  const material = makeMaterial(color, materialPreset);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.copy(entry.mesh.position);
  mesh.rotation.copy(entry.mesh.rotation);
  mesh.scale.copy(entry.mesh.scale);
  mesh.visible = entry.mesh.visible;
  if (options.offset) mesh.position.add(options.offset);

  const id = options.id || uid();
  const name = options.name || `${entry.name} Kopya`;
  const baseDims = { ...entry.baseDims };
  mesh.userData.model = {
    id,
    type,
    name,
    baseDims: { ...baseDims },
    geometryKey,
    materialPreset,
    origin,
  };

  scene.add(mesh);
  const newEntry = { id, mesh, type, name, baseDims: { ...baseDims }, geometryKey, materialPreset, origin };
  state.objects.push(newEntry);
  attachOutline(mesh);
  return newEntry;
}

function duplicateSelected() {
  const entry = getSelectedEntry();
  if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }
  try {
    const copy = cloneEntry(entry, { offset: new THREE.Vector3(10, 0, 10) });
    selectObject(copy.id);
    pushHistory();
    syncUI();
    toast('Nesne çoğaltıldı');
  } catch (err) {
    console.error(err);
    toast('Çoğaltma başarısız: ' + err.message, 'error');
  }
}

function dropSelected() {
  const entry = getSelectedEntry();
  if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }
  placeOnGround(entry.mesh);
  pushHistory();
  syncUI();
  toast('Nesne zemine hizalandı');
}

function reverseGeometryWinding(geo) {
  if (geo.index) {
    const arr = geo.index.array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    geo.index.needsUpdate = true;
    return;
  }

  for (const name of Object.keys(geo.attributes)) {
    const attr = geo.attributes[name];
    if (attr.isInterleavedBufferAttribute) continue;
    const itemSize = attr.itemSize;
    const arr = attr.array;
    for (let i = 0; i < arr.length; i += itemSize * 3) {
      for (let k = 0; k < itemSize; k++) {
        const tmp = arr[i + itemSize + k];
        arr[i + itemSize + k] = arr[i + 2 * itemSize + k];
        arr[i + 2 * itemSize + k] = tmp;
      }
    }
    attr.needsUpdate = true;
  }
}

function mirrorSelected(axis) {
  const entry = getSelectedEntry();
  if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }

  try {
    entry.mesh.updateWorldMatrix(true, false);
    const geo = entry.mesh.geometry.clone();
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    geo.applyMatrix4(entry.mesh.matrixWorld);

    const sign = axis === 'x' ? -1 : 1;
    const signY = axis === 'y' ? -1 : 1;
    const signZ = axis === 'z' ? -1 : 1;
    geo.applyMatrix4(new THREE.Matrix4().makeScale(sign, signY, signZ));
    reverseGeometryWinding(geo);

    geo.computeBoundingBox();
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    geo.boundingBox.getCenter(center);
    geo.boundingBox.getSize(size);
    geo.translate(-center.x, -center.y, -center.z);

    const color = '#' + entry.mesh.material.color.getHexString();
    const preset = entry.materialPreset || 'plastic';
    const copy = addCustomObject(geo, {
      name: `${entry.name} Ayna ${axis.toUpperCase()}`,
      position: center,
      baseDims: { x: size.x, y: size.y, z: size.z },
      color,
      materialPreset: preset,
      origin: 'mirror',
      silent: true,
    });

    selectObject(copy.id);
    pushHistory();
    syncUI();
    toast(`Ayna kopyası oluşturuldu (${axis.toUpperCase()})`);
  } catch (err) {
    console.error(err);
    toast('Aynalama başarısız: ' + err.message, 'error');
  }
}

function createLinearPattern() {
  const entry = getSelectedEntry();
  if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }

  const count = clamp(Math.round(readNum('pattern-count', 3)), 2, 50);
  const ox = readNum('pattern-x', 0);
  const oy = readNum('pattern-y', 0);
  const oz = readNum('pattern-z', 0);
  if (Math.abs(ox) + Math.abs(oy) + Math.abs(oz) < 0.001) {
    toast('En az bir eksende aralık girin', 'error');
    return;
  }

  try {
    for (let i = 1; i < count; i++) {
      cloneEntry(entry, {
        offset: new THREE.Vector3(ox * i, oy * i, oz * i),
        name: `${entry.name} ${i + 1}`,
      });
    }
    pushHistory();
    syncUI();
    toast(`${count - 1} kopya oluşturuldu`);
  } catch (err) {
    console.error(err);
    toast('Dizi oluşturulamadı: ' + err.message, 'error');
  }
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
      geometryKey: o.geometryKey || null,
      materialPreset: o.materialPreset || 'plastic',
      origin: o.origin || 'primitive',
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
  scheduleAutosave();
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
    let geo;
    let baseDims = item.baseDims;

    if (item.type === 'custom' && item.geometryKey) {
      const data = state.geometryStore.get(item.geometryKey);
      if (!data) {
        console.warn('Eksik geometri atlandı:', item.geometryKey);
        continue;
      }
      geo = buildGeometryFromData(data);
    } else {
      const created = createGeometry(item.type);
      geo = created.geo;
      if (!baseDims) baseDims = created.baseDims;
    }

    const preset = item.materialPreset || 'plastic';
    const material = makeMaterial(item.color || DEFAULT_COLOR, preset);
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.set(item.position.x, item.position.y, item.position.z);
    mesh.rotation.set(item.rotation.x, item.rotation.y, item.rotation.z);
    mesh.scale.set(item.scale.x, item.scale.y, item.scale.z);
    mesh.visible = item.visible !== false;
    mesh.userData.model = {
      id: item.id,
      type: item.type,
      name: item.name,
      baseDims: { ...baseDims },
      geometryKey: item.geometryKey || null,
      materialPreset: preset,
      origin: item.origin || 'primitive',
    };
    scene.add(mesh);
    const entry = {
      id: item.id,
      mesh,
      type: item.type,
      name: item.name,
      baseDims: { ...baseDims },
      geometryKey: item.geometryKey || null,
      materialPreset: preset,
      origin: item.origin || 'primitive',
    };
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
  scheduleAutosave();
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
  syncSettingsUI();
  setSelectionBadge();
  updateGizmoAttachment();
  scheduleMetrics();
  updateBuildPlateStatus();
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
  const trisText = Math.round(tris).toLocaleString('tr-TR');
  $('stat-tris').textContent = `${trisText} üçgen`;
  $('m-objects').textContent = String(state.objects.length);
  $('m-tris').textContent = trisText;
}

function syncSettingsUI() {
  grid.visible = state.gridVisible;
  axisGroup.visible = state.gridVisible;
  ground.visible = state.sceneSettings.shadows;
  $('btn-toggle-grid').classList.toggle('active', state.gridVisible);

  const gridToggle = $('setting-grid');
  if (document.activeElement !== gridToggle) gridToggle.checked = state.gridVisible;
  const shadowToggle = $('setting-shadows');
  if (document.activeElement !== shadowToggle) shadowToggle.checked = state.sceneSettings.shadows;
  const densitySelect = $('density-select');
  if (document.activeElement !== densitySelect) densitySelect.value = String(state.sceneSettings.density);

  const bp = getBuildPlate();
  const bpToggle = $('setting-buildplate');
  if (bpToggle && document.activeElement !== bpToggle) bpToggle.checked = bp.enabled;
  const presetEl = $('printer-preset');
  if (presetEl && document.activeElement !== presetEl) presetEl.value = bp.preset;
  const bedX = $('bed-x');
  const bedZ = $('bed-z');
  const bedY = $('bed-y');
  if (bedX && document.activeElement !== bedX) bedX.value = String(Math.round(bp.width));
  if (bedZ && document.activeElement !== bedZ) bedZ.value = String(Math.round(bp.depth));
  if (bedY && document.activeElement !== bedY) bedY.value = String(Math.round(bp.height));
  const isCustom = bp.preset === 'custom';
  [bedX, bedZ, bedY].forEach((el) => { if (el) el.disabled = !isCustom; });

  syncToolButtons();
  updateBuildPlateStatus();
}

function syncToolButtons() {
  $('btn-mode-translate').classList.toggle('active', state.gizmoMode === 'translate');
  $('btn-mode-rotate').classList.toggle('active', state.gizmoMode === 'rotate');
  $('btn-mode-scale').classList.toggle('active', state.gizmoMode === 'scale');
  $('btn-mode-snap').classList.toggle('active', state.snapEnabled);
  $('btn-measure').classList.toggle('active', state.measure.active);
}

let metricsTimer = null;
function scheduleMetrics() {
  clearTimeout(metricsTimer);
  metricsTimer = setTimeout(syncMetricsNow, 180);
}

function computeEntriesMetrics(entries) {
  let volume = 0;
  let area = 0;
  let triangles = 0;
  const cross = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();

  for (const entry of entries) {
    entry.mesh.updateWorldMatrix(true, false);
    const tris = getMeshWorldTriangles(entry.mesh);
    let entryVolume = 0;
    for (const t of tris) {
      cross.crossVectors(t.b, t.c);
      entryVolume += t.a.dot(cross) / 6;
      ab.subVectors(t.b, t.a);
      ac.subVectors(t.c, t.a);
      area += 0.5 * ab.cross(ac).length();
    }
    volume += Math.abs(entryVolume);
    triangles += tris.length;
  }

  return { volume, area, triangles };
}

function syncMetricsNow() {
  const selected = getSelectedEntry();
  const entries = selected ? [selected] : state.objects.filter(o => o.mesh.visible);
  $('m-scope').textContent = selected ? 'Seçili' : 'Sahne';

  if (entries.length === 0) {
    $('m-volume').textContent = '0';
    $('m-area').textContent = '0';
    $('m-weight').textContent = '0';
    return;
  }

  const metrics = computeEntriesMetrics(entries);
  const volumeCm3 = metrics.volume / 1000;
  const areaCm2 = metrics.area / 100;
  const weight = volumeCm3 * state.sceneSettings.density;

  $('m-volume').textContent = formatNum(volumeCm3, 2);
  $('m-area').textContent = formatNum(areaCm2, 2);
  $('m-weight').textContent = formatNum(weight, 1);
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

  // Material preset
  const presetSelect = $('material-preset');
  if (document.activeElement !== presetSelect) {
    presetSelect.value = model.materialPreset || 'plastic';
  }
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
    type.textContent = typeLabel(obj.type, obj.origin);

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

function typeLabel(type, origin) {
  const map = {
    box: 'Küp',
    sphere: 'Küre',
    cylinder: 'Silindir',
    cone: 'Koni',
    torus: 'Torus',
    plane: 'Düzlem',
    capsule: 'Kapsül',
    pyramid: 'Piramit',
    gear: 'Dişli',
    star: 'Yıldız',
    spring: 'Yay',
    torusKnot: 'Düğüm',
    custom: 'Model',
  };
  if (type === 'custom') {
    if (origin === 'import') return 'İçe aktarma';
    if (origin === 'mirror') return 'Ayna';
    return 'Model';
  }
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

  // Material presets
  $('material-preset').addEventListener('change', (e) => {
    const entry = getSelectedEntry();
    if (!entry) { toast('Önce bir nesne seçin', 'error'); return; }
    const preset = e.target.value;
    applyMaterialPreset(entry, preset);
    pushHistory();
    syncPropertiesPanel();
    renderObjectList();
    toast(`${MATERIAL_PRESETS[preset]?.label || 'Malzeme'} uygulandı`);
  });

  // Mirror buttons
  document.querySelectorAll('[data-mirror]').forEach(btn => {
    btn.addEventListener('click', () => mirrorSelected(btn.dataset.mirror));
  });

  // Linear pattern
  $('btn-pattern').addEventListener('click', createLinearPattern);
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
      scheduleMetrics();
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
      scheduleMetrics();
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
    const header = 'Eco3D Studio - Binary STL';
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
  let out = '# Eco3D Studio OBJ export\n';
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
  xml += `  <metadata name="Application">Eco3D Studio</metadata>\n`;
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
// PNG snapshot
// --------------------------------------------------
async function exportPNG(transparent = false, hires = true) {
  const oldRatio = renderer.getPixelRatio();
  const oldBackground = scene.background;
  const oldGrid = grid.visible;
  const oldAxes = axisGroup.visible;
  const oldGround = ground.visible;
  const oldGizmo = gizmo.visible;
  const oldMeasure = measureGroup.visible;
  const oldOutlines = state.objects.map(o => {
    const outline = o.mesh.getObjectByName('__outline__');
    return outline ? outline.visible : null;
  });

  try {
    scene.background = transparent ? null : new THREE.Color('#151922');
    grid.visible = false;
    axisGroup.visible = false;
    ground.visible = !transparent && state.sceneSettings.shadows;
    gizmo.visible = false;
    measureGroup.visible = false;
    state.objects.forEach(o => {
      const outline = o.mesh.getObjectByName('__outline__');
      if (outline) outline.visible = false;
    });

    const ratio = Math.min(3, (window.devicePixelRatio || 1) * (hires ? 2 : 1));
    renderer.setPixelRatio(ratio);
    resizeRenderer();
    renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL('image/png');
    const response = await fetch(dataUrl);
    return await response.blob();
  } finally {
    renderer.setPixelRatio(oldRatio);
    scene.background = oldBackground;
    grid.visible = oldGrid;
    axisGroup.visible = oldAxes;
    ground.visible = oldGround;
    gizmo.visible = oldGizmo;
    measureGroup.visible = oldMeasure;
    state.objects.forEach((o, i) => {
      const outline = o.mesh.getObjectByName('__outline__');
      if (outline && oldOutlines[i] !== null) outline.visible = oldOutlines[i];
    });
    resizeRenderer();
    renderer.render(scene, camera);
  }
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
  const isPng = format === 'png';
  // Update selected class on labels
  document.querySelectorAll('.format-option').forEach(opt => {
    const radio = opt.querySelector('input[type="radio"]');
    opt.classList.toggle('selected', radio && radio.checked);
  });

  // STL binary option only relevant for STL
  const stlRow = $('stl-binary-row');
  stlRow.style.display = format === 'stl' ? 'inline-flex' : 'none';

  // A screenshot always captures the whole viewport
  $('selected-only-row').style.display = isPng ? 'none' : 'inline-flex';
  $('png-options').hidden = !isPng;

  const shareRow = $('share-row');
  shareRow.style.display = (navigator.share && navigator.canShare) ? 'inline-flex' : 'none';

  const note = $('export-note');
  if (format === 'stl') {
    note.textContent = 'STL geometriyi üçgen ağ olarak dışa aktarır. Renk bilgisi STL dosyasında saklanmaz. Birimler milimetre (mm) kabul edilir.';
  } else if (format === '3mf') {
    note.textContent = '3MF, geometriyi ve temel renk bilgisini tek dosyada paketler. Birimler milimetre (mm) olarak dışa aktarılır.';
  } else if (format === 'obj') {
    note.textContent = 'OBJ yaygın bir ağ formatıdır. Bu dışa aktarma geometriyi OBJ olarak kaydeder (MTL malzeme dosyası oluşturulmaz). Birimler milimetre (mm) kabul edilir.';
  } else if (format === 'glb') {
    note.textContent = 'GLB, renk ve malzeme bilgisiyle birlikte taşınabilir bir 3D formattır. Görüntüleme ve paylaşım için uygundur.';
  } else if (format === 'png') {
    note.textContent = 'PNG, mevcut kamera görünümünün yüksek çözünürlüklü görüntüsüdür. Şeffaf arka plan seçildiğinde ızgara ve zemin gizlenir.';
  }
}

function openExportModal(preselectFormat = null) {
  closeMenu();
  closeViewPopover();
  if (preselectFormat) {
    const radio = document.querySelector(`input[name="export-format"][value="${preselectFormat}"]`);
    if (radio) radio.checked = true;
  }
  const chosen = getSelectedFormat();
  if (state.objects.length === 0 && chosen !== 'png') {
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
  const btn = $('btn-export-confirm');
  btn.disabled = true;

  try {
    let blob;
    let ext;
    let mime;
    let baseName;

    if (format === 'png') {
      const transparent = $('png-transparent').checked;
      const hires = $('png-hires').checked;
      blob = await exportPNG(transparent, hires);
      ext = 'png';
      mime = 'image/png';
      baseName = state.objects.length === 1
        ? sanitizeFilename(state.objects[0].name)
        : `eco3d-${dateStamp()}`;
    } else {
      const { entries, error } = getExportEntries();
      if (error) { toast(error, 'error'); return; }
      baseName = entries.length === 1 ? sanitizeFilename(entries[0].name) : 'model';

      if (format === 'stl') {
        const binary = $('export-binary-stl').checked;
        blob = exportSTL(entries, binary);
        ext = 'stl';
        mime = 'model/stl';
      } else if (format === '3mf') {
        blob = export3MF(entries);
        ext = '3mf';
        mime = 'model/3mf';
      } else if (format === 'obj') {
        blob = exportOBJ(entries);
        ext = 'obj';
        mime = 'model/obj';
      } else if (format === 'glb') {
        blob = await exportGLB(entries);
        ext = 'glb';
        mime = 'model/gltf-binary';
      } else {
        throw new Error('Bilinmeyen format.');
      }
    }

    const filename = `${baseName}.${ext}`;
    const shouldShare = $('export-share').checked && navigator.share;
    if (shouldShare) {
      try {
        const shared = await shareBlob(blob, filename, mime);
        toast(shared ? 'Paylaşım menüsü açıldı' : `${ext.toUpperCase()} dosyası indirildi`);
      } catch (shareErr) {
        if (shareErr && shareErr.name === 'AbortError') {
          toast('Paylaşım iptal edildi');
        } else {
          console.warn(shareErr);
          downloadBlob(blob, filename);
          toast('Paylaşım yapılamadı, dosya indirildi');
        }
      }
    } else {
      downloadBlob(blob, filename);
      toast(`${ext.toUpperCase()} dosyası indirildi`);
    }
    closeExportModal();
  } catch (err) {
    console.error(err);
    toast('Dışa aktarma başarısız: ' + (err && err.message ? err.message : 'Bilinmeyen hata'), 'error');
  } finally {
    btn.disabled = false;
  }
}

// --------------------------------------------------
// Measurement tool
// --------------------------------------------------
function updateMeasureCard() {
  const card = $('measure-card');
  if (!card) return;
  const result = state.measure.result;
  if (!state.measure.active && !result) {
    card.hidden = true;
    return;
  }

  card.hidden = false;
  if (result) {
    $('measure-distance').textContent = `${formatNum(result.distance, 2)} mm`;
    $('measure-deltas').textContent =
      `ΔX ${formatNum(result.dx, 1)} • ΔY ${formatNum(result.dy, 1)} • ΔZ ${formatNum(result.dz, 1)} mm`;
  } else {
    $('measure-distance').textContent = '—';
    $('measure-deltas').textContent = state.measure.points.length > 0
      ? 'İkinci noktaya dokun'
      : 'İki noktaya dokun';
  }
}

function clearMeasurement() {
  for (const child of [...measureGroup.children]) {
    measureGroup.remove(child);
    if (child.geometry) child.geometry.dispose();
    if (child.material) child.material.dispose();
  }
  state.measure.points = [];
  state.measure.result = null;
  updateMeasureCard();
}

function addMeasureMarker(point) {
  const geo = new THREE.SphereGeometry(1.6, 12, 8);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffb86b, depthTest: false, transparent: true });
  const marker = new THREE.Mesh(geo, mat);
  marker.position.copy(point);
  marker.renderOrder = 999;
  measureGroup.add(marker);
}

function addMeasureLine(a, b) {
  const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
  const mat = new THREE.LineBasicMaterial({ color: 0xffb86b, depthTest: false, transparent: true });
  const line = new THREE.Line(geo, mat);
  line.renderOrder = 998;
  measureGroup.add(line);
}

function setMeasureActive(active) {
  if (state.measure.active === active) {
    updateMeasureCard();
    return;
  }
  state.measure.active = active;
  if (active) {
    clearMeasurement();
    toast('Ölçüm modu: iki noktaya dokun');
    renderer.domElement.style.cursor = 'crosshair';
  } else {
    renderer.domElement.style.cursor = '';
    if (state.measure.result) toast('Ölçüm sonucu korunuyor');
  }
  updateGizmoAttachment();
  syncToolButtons();
  updateMeasureCard();
}

function handleMeasureTap(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  let point = null;
  const meshes = state.objects.filter(o => o.mesh.visible).map(o => o.mesh);
  const hits = raycaster.intersectObjects(meshes, false);
  if (hits.length > 0) {
    point = hits[0].point.clone();
  } else {
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const target = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(groundPlane, target)) point = target;
  }
  if (!point) return;

  if (state.measure.points.length >= 2) clearMeasurement();

  addMeasureMarker(point);
  state.measure.points.push(point);

  if (state.measure.points.length === 1) {
    updateMeasureCard();
    return;
  }

  const [a, b] = state.measure.points;
  addMeasureLine(a, b);
  state.measure.result = {
    distance: a.distanceTo(b),
    dx: Math.abs(b.x - a.x),
    dy: Math.abs(b.y - a.y),
    dz: Math.abs(b.z - a.z),
  };
  updateMeasureCard();
}

// --------------------------------------------------
// Camera views
// --------------------------------------------------
function getSceneBounds(entries = null) {
  const box = new THREE.Box3();
  const list = entries || state.objects.filter(o => o.mesh.visible);
  for (const entry of list) box.expandByObject(entry.mesh);
  if (box.isEmpty()) {
    box.set(new THREE.Vector3(-30, 0, -30), new THREE.Vector3(30, 40, 30));
  }
  return box;
}

function fitEntries(entries, view = 'current') {
  const list = (entries || state.objects.filter(o => o.mesh.visible)).filter(o => o.mesh.visible);
  if (list.length === 0) {
    camera.position.set(140, 120, 140);
    controls.target.set(0, 20, 0);
    controls.update();
    return;
  }

  const box = new THREE.Box3();
  for (const entry of list) box.expandByObject(entry.mesh);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 20);
  const dist = maxDim * 2.1 + 20;

  const dirs = {
    iso: new THREE.Vector3(1, 0.85, 1),
    top: new THREE.Vector3(0.001, 1, 0.001),
    front: new THREE.Vector3(0, 0.25, 1),
    side: new THREE.Vector3(1, 0.25, 0),
  };
  let dir;
  if (view === 'current') {
    dir = camera.position.clone().sub(controls.target).normalize();
    if (dir.lengthSq() < 0.001) dir.set(1, 0.85, 1).normalize();
  } else {
    dir = (dirs[view] || dirs.iso).clone().normalize();
  }

  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(dir, dist);
  controls.update();
}

function setCameraView(view) {
  if (view === 'fit') fitEntries(null, 'current');
  else fitEntries(null, view);
  closeViewPopover();
}

// --------------------------------------------------
// Model import
// --------------------------------------------------
function sniffImportFormat(name, buffer) {
  const ext = fileExtension(name);
  const supported = ['stl', 'obj', 'glb', 'gltf', '3mf', 'ply'];
  if (supported.includes(ext)) return ext;

  const bytes = new Uint8Array(buffer || []);
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 512)).trim().toLowerCase();
  if (headText.startsWith('ply')) return 'ply';
  if (headText.startsWith('solid') && headText.includes('facet')) return 'stl';
  if (headText.startsWith('{') && headText.includes('"asset"')) return 'gltf';
  if (headText.startsWith('<?xml') && headText.includes('<model')) return '3mf';
  if ((headText.startsWith('v ') || headText.startsWith('o ') || headText.startsWith('#')) && (headText.includes('\nf ') || headText.includes('\nv '))) return 'obj';

  if (bytes.length >= 4) {
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic === 'glTF') return 'glb';
    if (magic === 'PK\x03\x04') return '3mf'; // 3MF is a zip package
  }

  // Binary STL: 80-byte header + uint32 triangle count + 50*n bytes
  if (bytes.length >= 84) {
    const triCount = new DataView(buffer).getUint32(80, true);
    const expected = 84 + triCount * 50;
    if (triCount > 0 && Math.abs(expected - bytes.length) < 16) return 'stl';
  }
  return ext;
}

async function importModelFile(file, options = {}) {
  const { silent = false, manageLoading = true } = options;
  const result = { added: [], error: null, name: file?.name || 'model' };
  if (!file) return result;
  const name = file.name || 'model';
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (err) {
    result.error = new Error('Dosya okunamadı.');
    if (!silent) toast('İçe aktarma başarısız: dosya okunamadı', 'error');
    return result;
  }

  const ext = sniffImportFormat(name, buffer);
  const supported = ['stl', 'obj', 'glb', 'gltf', '3mf', 'ply'];
  if (!supported.includes(ext)) {
    const msg = `Desteklenmeyen format: ${fileExtension(name) ? '.' + fileExtension(name) : '(uzantısız)'}. Desteklenenler: STL, OBJ, GLB, GLTF, 3MF, PLY`;
    result.error = new Error(msg);
    if (!silent) toast(msg, 'error');
    return result;
  }

  if (manageLoading) showLoading(`${name} içe aktarılıyor…`);
  try {
    let group = null;

    if (ext === 'stl') {
      const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
      const geo = new STLLoader().parse(buffer);
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xb9c2d3, roughness: 0.45, metalness: 0.05 }));
      group = new THREE.Group();
      group.add(mesh);
    } else if (ext === 'obj') {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
      group = new OBJLoader().parse(text);
    } else if (ext === 'ply') {
      const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js');
      const geo = new PLYLoader().parse(buffer);
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      const hasColor = Boolean(geo.getAttribute('color'));
      const mat = new THREE.MeshStandardMaterial({ color: hasColor ? 0xffffff : 0xb9c2d3, vertexColors: hasColor, roughness: 0.45, metalness: 0.05 });
      const mesh = new THREE.Mesh(geo, mat);
      group = new THREE.Group();
      group.add(mesh);
    } else if (ext === 'glb' || ext === 'gltf') {
      const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/loaders/DRACOLoader.js'),
      ]);
      const loader = new GLTFLoader();
      const draco = new DRACOLoader();
      draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
      loader.setDRACOLoader(draco);
      try {
        if (ext === 'gltf') {
          const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
          // .gltf with external buffers/images cannot be resolved from a single picked file.
          if (/"uri"\s*:\s*"(?!data:)/.test(text)) {
            throw new Error('Bu .gltf dosyası harici .bin/texture dosyalarına bağlı. Lütfen tek dosyalık .glb olarak dışa aktarın veya gömülü (embedded) .gltf kullanın.');
          }
          group = await new Promise((resolve, reject) => {
            loader.parse(text, '', (gltf) => resolve(gltf.scene), reject);
          });
        } else {
          group = await new Promise((resolve, reject) => {
            loader.parse(buffer, '', (gltf) => resolve(gltf.scene), reject);
          });
        }
      } finally {
        draco.dispose();
      }
    } else if (ext === '3mf') {
      const { ThreeMFLoader } = await import('three/addons/loaders/3MFLoader.js');
      group = new ThreeMFLoader().parse(buffer);
    }

    if (!group) throw new Error('Model okunamadı.');
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) throw new Error('Modelde geometri bulunamadı.');

    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    let scale = 1;
    if (maxDim > 240) scale = 180 / maxDim;
    else if (maxDim > 0 && maxDim < 4) scale = 40 / maxDim;

    const center = box.getCenter(new THREE.Vector3());
    const scaleMatrix = new THREE.Matrix4().makeScale(scale, scale, scale);
    const translateMatrix = new THREE.Matrix4().makeTranslation(-center.x, -box.min.y, -center.z);
    group.applyMatrix4(scaleMatrix.multiply(translateMatrix));
    group.updateMatrixWorld(true);

    const meshes = [];
    group.traverse((node) => {
      if (node.isMesh && node.geometry && node.geometry.getAttribute('position')) meshes.push(node);
    });
    if (meshes.length === 0) throw new Error('Modelde geometri bulunamadı.');

    const baseName = name.replace(/\.[^.]+$/, '') || 'Model';
    const palette = ['#7c8cff', '#4ecdc4', '#f2a65a', '#f06a6a', '#6fdc8c', '#e8e8ea'];
    const added = [];

    for (const sourceMesh of meshes) {
      if (added.length >= 200) {
        toast('Model 200 parça ile sınırlandırıldı', 'error');
        break;
      }

      const geo = sourceMesh.geometry.clone();
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      geo.applyMatrix4(sourceMesh.matrixWorld);
      geo.computeBoundingBox();
      if (!geo.boundingBox || geo.boundingBox.isEmpty()) { geo.dispose(); continue; }

      const partCenter = new THREE.Vector3();
      const partSize = new THREE.Vector3();
      geo.boundingBox.getCenter(partCenter);
      geo.boundingBox.getSize(partSize);
      if (partSize.x < 0.001 && partSize.y < 0.001 && partSize.z < 0.001) {
        geo.dispose();
        continue;
      }
      geo.translate(-partCenter.x, -partCenter.y, -partCenter.z);

      let color = null;
      const materials = Array.isArray(sourceMesh.material) ? sourceMesh.material : [sourceMesh.material];
      for (const mat of materials) {
        if (mat && mat.color) {
          color = '#' + mat.color.getHexString();
          break;
        }
      }
      if (!color) color = palette[added.length % palette.length];

      const partName = meshes.length > 1 ? `${baseName} ${added.length + 1}` : baseName;
      const entry = addCustomObject(geo, {
        name: partName,
        position: partCenter,
        baseDims: { x: partSize.x, y: partSize.y, z: partSize.z },
        color,
        materialPreset: 'plastic',
        origin: 'import',
        silent: true,
      });
      entry.mesh.material.side = THREE.DoubleSide;
      entry.mesh.material.needsUpdate = true;
      added.push(entry);
    }

    if (added.length === 0) throw new Error('Modelde kullanılabilir geometri bulunamadı.');

    result.added = added;
    if (!silent) {
      selectObject(added[0].id);
      pushHistory();
      syncUI();
      fitEntries(added, 'current');
      toast(`${added.length} parça içe aktarıldı`);
    }
    return result;
  } catch (err) {
    console.error(err);
    result.error = err;
    if (!silent) toast('İçe aktarma başarısız: ' + (err && err.message ? err.message : 'Bilinmeyen hata'), 'error');
    return result;
  } finally {
    if (manageLoading) hideLoading();
  }
}

async function importModelFiles(files) {
  const list = Array.from(files || []);
  if (list.length === 0) return;
  if (list.length === 1) {
    await importModelFile(list[0]);
    return;
  }

  showLoading(`${list.length} dosya içe aktarılıyor…`);
  const allAdded = [];
  const errors = [];
  try {
    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      showLoading(`${i + 1}/${list.length}: ${file.name || 'model'} içe aktarılıyor…`);
      const res = await importModelFile(file, { silent: true, manageLoading: false });
      if (res.error) errors.push(`${file.name}: ${res.error.message || 'hata'}`);
      if (res.added?.length) allAdded.push(...res.added);
    }

    if (allAdded.length > 0) {
      selectObject(allAdded[0].id);
      pushHistory();
      syncUI();
      fitEntries(allAdded, 'current');
    }

    if (errors.length && allAdded.length) {
      toast(`${allAdded.length} parça aktarıldı, ${errors.length} dosya başarısız`, 'error');
    } else if (errors.length) {
      toast(`İçe aktarma başarısız: ${errors[0]}`, 'error');
    } else {
      toast(`${allAdded.length} parça içe aktarıldı`);
    }
  } finally {
    hideLoading();
  }
}

async function openProjectFile(file) {
  if (!file) return;
  showLoading('Proje açılıyor…');
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    applyProject(data);
    toast('Proje açıldı');
  } catch (err) {
    console.error(err);
    toast('Proje açılamadı: ' + (err && err.message ? err.message : 'Geçersiz dosya'), 'error');
  } finally {
    hideLoading();
  }
}

// --------------------------------------------------
// Project save / load / autosave
// --------------------------------------------------
function serializeProject() {
  const snap = snapshotState();
  const keys = new Set(state.objects.map(o => o.geometryKey).filter(Boolean));
  const geometries = {};
  for (const key of keys) {
    const data = state.geometryStore.get(key);
    if (data) geometries[key] = serializeGeometryData(data);
  }
  return {
    app: 'Eco3D Studio',
    version: 2,
    savedAt: new Date().toISOString(),
    idCounter: snap.idCounter,
    selectedId: snap.selectedId,
    objects: snap.objects,
    geometries,
    scene: {
      gridVisible: state.gridVisible,
      shadows: state.sceneSettings.shadows,
      density: state.sceneSettings.density,
      buildPlate: getBuildPlate(),
    },
    camera: {
      position: camera.position.toArray(),
      target: controls.target.toArray(),
    },
  };
}

function applyProject(data) {
  if (!data || !Array.isArray(data.objects)) {
    throw new Error('Geçersiz proje dosyası.');
  }
  closeMenu();
  closeExportModal();
  loadGeometryStore(data.geometries);
  restoreSnapshot({
    idCounter: data.idCounter || 1,
    selectedId: data.selectedId || null,
    objects: data.objects,
  });

  if (data.scene) {
    state.gridVisible = data.scene.gridVisible !== false;
    state.sceneSettings.shadows = data.scene.shadows !== false;
    const density = Number(data.scene.density);
    state.sceneSettings.density = Number.isFinite(density) && density > 0 ? density : 1.24;
    if (data.scene.buildPlate && typeof data.scene.buildPlate === 'object') {
      state.buildPlate = normalizeBuildPlate(data.scene.buildPlate);
    }
  }

  if (data.camera && Array.isArray(data.camera.position) && Array.isArray(data.camera.target)) {
    camera.position.fromArray(data.camera.position);
    controls.target.fromArray(data.camera.target);
    controls.update();
  }

  state.history = [snapshotState()];
  state.historyIndex = 0;
  rebuildBuildPlate();
  syncUndoRedoButtons();
  syncSettingsUI();
  syncUI();
  syncMetricsNow();
  scheduleAutosave();
}

function saveProject() {
  try {
    const data = serializeProject();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    downloadBlob(blob, `eco3d-${dateStamp()}.eco3d`);
    saveAutosaveNow();
    toast('Proje dosyası indirildi');
  } catch (err) {
    console.error(err);
    toast('Proje kaydedilemedi: ' + err.message, 'error');
  }
}

function saveAutosaveNow() {
  try {
    const json = JSON.stringify(serializeProject());
    if (json.length > 2_400_000) {
      throw new Error('Proje otomatik kayıt sınırından büyük.');
    }
    localStorage.setItem(AUTOSAVE_KEY, json);
    state.autosaveWarned = false;
  } catch (err) {
    console.warn('Otomatik kayıt yapılamadı:', err);
    if (!state.autosaveWarned) {
      state.autosaveWarned = true;
      toast('Otomatik kayıt yapılamadı. Projeyi dosya olarak kaydedin.', 'error');
    }
  }
}

function scheduleAutosave() {
  clearTimeout(state.autosaveTimer);
  state.autosaveTimer = setTimeout(saveAutosaveNow, 800);
}

function loadAutosave() {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.objects)) return false;
    applyProject(data);
    return true;
  } catch (err) {
    console.warn('Otomatik kayıt yüklenemedi:', err);
    return false;
  }
}

function disposeAllObjects() {
  for (const obj of [...state.objects]) {
    scene.remove(obj.mesh);
    disposeMesh(obj.mesh);
  }
  state.objects = [];
  state.selectedId = null;
}

function newProject(confirmIfNeeded = true) {
  if (confirmIfNeeded && state.objects.length && !confirm('Yeni proje başlatılsın mı? Mevcut sahne temizlenecek.')) {
    return;
  }
  disposeAllObjects();
  state.idCounter = 1;
  state.geometryStore = new Map();
  if (state.measure.active) setMeasureActive(false);
  clearMeasurement();
  // keep build plate selection but rebuild visuals
  state.history = [];
  state.historyIndex = -1;
  pushHistory();
  resetView();
  rebuildBuildPlate();
  syncSettingsUI();
  syncUI();
  syncMetricsNow();
  saveAutosaveNow();
  toast('Yeni proje hazır');
}

function seedScene(confirmIfNeeded = false) {
  if (confirmIfNeeded && state.objects.length && !confirm('Örnek sahne yüklensin mi? Mevcut sahne değiştirilecek.')) {
    return;
  }
  disposeAllObjects();
  state.idCounter = 1;
  state.geometryStore = new Map();
  if (state.measure.active) setMeasureActive(false);
  clearMeasurement();

  const box = addObject('box', { silent: true, color: '#7c8cff', name: 'Küp 1' });
  box.mesh.position.set(-28, 20, 0);
  box.mesh.rotation.set(0, THREE.MathUtils.degToRad(15), 0);

  const cyl = addObject('cylinder', { silent: true, color: '#4ecdc4', name: 'Silindir 1' });
  cyl.mesh.position.set(34, 20, 10);

  state.idCounter = 3;
  box.name = 'Küp 1';
  box.mesh.userData.model.name = 'Küp 1';
  cyl.name = 'Silindir 1';
  cyl.mesh.userData.model.name = 'Silindir 1';

  selectObject(box.id);
  state.history = [];
  state.historyIndex = -1;
  pushHistory();
  resetView();
  syncSettingsUI();
  syncUI();
  syncMetricsNow();
  saveAutosaveNow();
}

// --------------------------------------------------
// Modal / popover helpers
// --------------------------------------------------
function openMenu() {
  closeViewPopover();
  const installItem = $('menu-install');
  if (installItem) installItem.hidden = !state.installPrompt;
  const modal = $('menu-modal');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

function closeMenu() {
  const modal = $('menu-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

function openHelp() {
  closeMenu();
  const modal = $('help-modal');
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

function closeHelp() {
  const modal = $('help-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

function openViewPopover() {
  $('view-popover').classList.add('open');
}

function closeViewPopover() {
  const popover = $('view-popover');
  if (popover) popover.classList.remove('open');
}

function setGizmoMode(mode) {
  state.gizmoMode = mode;
  gizmo.setMode(mode);
  gizmo.setSpace(mode === 'rotate' || mode === 'scale' ? 'local' : 'world');
  syncToolButtons();
}

function applySnapSettings() {
  gizmo.setTranslationSnap(state.snapEnabled ? 1 : null);
  gizmo.setRotationSnap(state.snapEnabled ? THREE.MathUtils.degToRad(15) : null);
  gizmo.setScaleSnap(state.snapEnabled ? 0.1 : null);
}

function setSnapEnabled(enabled) {
  state.snapEnabled = enabled;
  applySnapSettings();
  syncToolButtons();
  toast(enabled ? 'Mıknatıs açık: 1 mm / 15° / 0.1' : 'Mıknatıs kapalı');
}

// --------------------------------------------------
// Event wiring
// --------------------------------------------------
function bindUI() {
  // Add object buttons
  document.querySelectorAll('[data-add]').forEach(btn => {
    btn.addEventListener('click', () => {
      addObject(btn.dataset.add);
    });
  });

  // Top bar
  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);
  $('btn-menu').addEventListener('click', openMenu);
  $('btn-export-open').addEventListener('click', () => openExportModal());

  // Gizmo / measure rail
  $('btn-mode-translate').addEventListener('click', () => setGizmoMode('translate'));
  $('btn-mode-rotate').addEventListener('click', () => setGizmoMode('rotate'));
  $('btn-mode-scale').addEventListener('click', () => setGizmoMode('scale'));
  $('btn-mode-snap').addEventListener('click', () => setSnapEnabled(!state.snapEnabled));
  $('btn-measure').addEventListener('click', () => setMeasureActive(!state.measure.active));
  $('btn-measure-clear').addEventListener('click', clearMeasurement);

  // View tools
  $('btn-reset-view').addEventListener('click', resetView);
  $('btn-toggle-grid').addEventListener('click', toggleGrid);
  $('btn-camera-views').addEventListener('click', () => {
    const popover = $('view-popover');
    popover.classList.toggle('open');
  });
  document.querySelectorAll('#view-popover [data-view]').forEach(btn => {
    btn.addEventListener('click', () => setCameraView(btn.dataset.view));
  });
  document.addEventListener('pointerdown', (e) => {
    const popover = $('view-popover');
    if (!popover || !popover.classList.contains('open')) return;
    if (popover.contains(e.target) || (e.target.closest && e.target.closest('#btn-camera-views'))) return;
    closeViewPopover();
  });

  // Panel actions
  $('btn-duplicate').addEventListener('click', duplicateSelected);
  $('btn-delete').addEventListener('click', deleteSelected);
  $('btn-center').addEventListener('click', centerSelected);
  $('btn-drop').addEventListener('click', dropSelected);
  $('btn-clear-all').addEventListener('click', clearAll);

  // Tabs
  document.querySelectorAll('.panel-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      document.querySelectorAll('.panel-tab').forEach(t => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.toggle('active', c.id === `tab-${target}`));
      if (target === 'scene') syncMetricsNow();
    });
  });

  // Import / project file pickers
  const importInput = $('file-import-3d');
  const projectInput = $('file-open-project');
  const triggerImport = () => importInput.click();
  const triggerProject = () => projectInput.click();

  $('btn-import-tile').addEventListener('click', triggerImport);
  $('btn-import-objects').addEventListener('click', triggerImport);
  $('menu-import').addEventListener('click', () => { closeMenu(); triggerImport(); });
  $('menu-open').addEventListener('click', () => { closeMenu(); triggerProject(); });
  $('btn-open-project').addEventListener('click', triggerProject);

  importInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await importModelFiles(files);
  });
  projectInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) await openProjectFile(file);
  });

  // Project actions
  $('btn-save-project').addEventListener('click', saveProject);
  $('btn-new-project').addEventListener('click', () => newProject(true));

  // Scene settings
  $('setting-grid').addEventListener('change', (e) => {
    state.gridVisible = e.target.checked;
    syncSettingsUI();
    scheduleAutosave();
  });
  $('setting-shadows').addEventListener('change', (e) => {
    state.sceneSettings.shadows = e.target.checked;
    syncSettingsUI();
    scheduleAutosave();
  });
  $('density-select').addEventListener('change', (e) => {
    const value = parseFloat(e.target.value);
    state.sceneSettings.density = Number.isFinite(value) && value > 0 ? value : 1.24;
    scheduleMetrics();
    scheduleAutosave();
  });

  // Build plate / printer
  const onBedDimChange = () => {
    setBuildPlate({
      width: Number($('bed-x').value),
      depth: Number($('bed-z').value),
      height: Number($('bed-y').value),
    });
  };
  $('setting-buildplate').addEventListener('change', (e) => {
    setBuildPlate({ enabled: e.target.checked });
  });
  $('printer-preset').addEventListener('change', (e) => {
    setBuildPlate({ preset: e.target.value }, { toast: e.target.value === 'custom' ? 'Özel tabla ölçüsü girebilirsiniz' : undefined });
  });
  ['bed-x', 'bed-z', 'bed-y'].forEach((id) => {
    const el = $(id);
    el.addEventListener('change', onBedDimChange);
    el.addEventListener('input', debounce(onBedDimChange, 350));
  });
  $('btn-fit-buildplate').addEventListener('click', fitSelectedToBuildPlate);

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
  document.querySelectorAll('.format-option').forEach(opt => {
    opt.addEventListener('click', () => {
      const radio = opt.querySelector('input[type="radio"]');
      if (radio) {
        radio.checked = true;
        syncExportOptionsUI();
      }
    });
  });

  // Menu modal
  $('btn-menu-close').addEventListener('click', closeMenu);
  $('menu-modal').addEventListener('click', (e) => {
    if (e.target === $('menu-modal')) closeMenu();
  });
  $('menu-new').addEventListener('click', () => { closeMenu(); newProject(true); });
  $('menu-sample').addEventListener('click', () => { closeMenu(); seedScene(true); });
  $('menu-save').addEventListener('click', () => { closeMenu(); saveProject(); });
  $('menu-snapshot').addEventListener('click', () => { closeMenu(); openExportModal('png'); });
  $('menu-help').addEventListener('click', openHelp);
  $('menu-install').addEventListener('click', async () => {
    const promptEvent = state.installPrompt;
    if (!promptEvent) {
      toast('Bu tarayıcıda yükleme istemi kullanılamıyor', 'error');
      return;
    }
    closeMenu();
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      state.installPrompt = null;
      $('menu-install').hidden = true;
      toast(choice.outcome === 'accepted' ? 'Uygulama yükleniyor' : 'Yükleme iptal edildi');
    } catch (err) {
      console.warn(err);
      toast('Yükleme başlatılamadı', 'error');
    }
  });

  // Help modal
  $('btn-help-close').addEventListener('click', closeHelp);
  $('btn-help-ok').addEventListener('click', closeHelp);
  $('help-modal').addEventListener('click', (e) => {
    if (e.target === $('help-modal')) closeHelp();
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', handleKeydown);

  // Orbit change ends -> persist camera
  controls.addEventListener('end', scheduleAutosave);

  // Persist when the app is backgrounded
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveAutosaveNow();
  });
  window.addEventListener('pagehide', saveAutosaveNow);

  // Prevent context menu on canvas (orbit uses right drag)
  renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

  // Drag & drop import / project open
  const viewportEl = $('viewport');
  const setDrag = (on) => viewportEl.classList.toggle('dragover', on);
  ['dragenter', 'dragover'].forEach((evt) => {
    viewportEl.addEventListener(evt, (e) => {
      e.preventDefault();
      setDrag(true);
    });
  });
  ['dragleave', 'dragend'].forEach((evt) => {
    viewportEl.addEventListener(evt, (e) => {
      e.preventDefault();
      setDrag(false);
    });
  });
  viewportEl.addEventListener('drop', async (e) => {
    e.preventDefault();
    setDrag(false);
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length === 0) return;
    const projects = files.filter((f) => ['eco3d', 'json'].includes(fileExtension(f.name)));
    const models = files.filter((f) => !['eco3d', 'json'].includes(fileExtension(f.name)));
    for (const project of projects) await openProjectFile(project);
    if (models.length) await importModelFiles(models);
  });
}

function resetView() {
  setCameraView('iso');
}

function toggleGrid() {
  state.gridVisible = !state.gridVisible;
  syncSettingsUI();
  scheduleAutosave();
  toast(state.gridVisible ? 'Izgara gösteriliyor' : 'Izgara gizlendi');
}

function handleKeydown(e) {
  const tag = (e.target.tagName || '').toLowerCase();
  const isEditing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
  if (isEditing) {
    if (e.key === 'Escape') e.target.blur();
    return;
  }

  const modalOpen = document.querySelector('.modal-overlay.open');
  if (modalOpen) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (modalOpen.id === 'export-modal') closeExportModal();
      else if (modalOpen.id === 'menu-modal') closeMenu();
      else if (modalOpen.id === 'help-modal') closeHelp();
    }
    return;
  }

  const key = e.key.toLowerCase();
  const mod = e.metaKey || e.ctrlKey;

  if (mod && key === 'z' && !e.shiftKey) {
    e.preventDefault();
    undo();
    return;
  }
  if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
    e.preventDefault();
    redo();
    return;
  }
  if (mod && key === 'd') {
    e.preventDefault();
    duplicateSelected();
    return;
  }
  if (mod && key === 's') {
    e.preventDefault();
    saveProject();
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
    e.preventDefault();
    closeViewPopover();
    if (state.measure.active) setMeasureActive(false);
    else clearSelection();
    return;
  }
  if (key === 'f') {
    e.preventDefault();
    focusSelected();
    return;
  }
  if (key === 'w') { setGizmoMode('translate'); return; }
  if (key === 'e') { setGizmoMode('rotate'); return; }
  if (key === 'r') { setGizmoMode('scale'); return; }
  if (key === 'm') { setMeasureActive(!state.measure.active); return; }
  if (key === 'g') { toggleGrid(); return; }
  if (e.key === '?' || (key === '/' && e.shiftKey)) { e.preventDefault(); openHelp(); return; }
}

function focusSelected() {
  const entry = getSelectedEntry();
  if (!entry) {
    resetView();
    return;
  }
  fitEntries([entry], 'current');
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
// PWA
// --------------------------------------------------
function setupPWA() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service worker kaydı başarısız:', err);
    });
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    state.installPrompt = event;
    const item = $('menu-install');
    if (item) item.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    state.installPrompt = null;
    const item = $('menu-install');
    if (item) item.hidden = true;
    toast('Eco3D Studio yüklendi');
  });
}

// --------------------------------------------------
// Init
// --------------------------------------------------
function init() {
  resizeRenderer();
  bindPropertyInputs();
  bindUI();
  applySnapSettings();
  rebuildBuildPlate();
  syncSettingsUI();

  const restored = loadAutosave();
  if (!restored) seedScene();

  syncUndoRedoButtons();
  updateGizmoAttachment();
  syncMetricsNow();
  animate();
  setupPWA();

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
