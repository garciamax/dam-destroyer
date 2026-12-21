import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MAPS, MAP_LIST, smoothstep } from './maps.js';
import { createWreckage } from './wreck.js';

// ---------------------------------------------------------------------------
// World constants
// ---------------------------------------------------------------------------
const N = 128;              // water / terrain grid resolution (cells per side)
const VS = 0.5;             // cell + voxel size in metres
const HALF = (N * VS) / 2;  // world spans [-HALF, HALF] on x and z
const NN = N * N;

const DAM_J0 = 64;          // first grid row (z) occupied by the dam
const DAM_D = 4;            // dam thickness in voxels (along z)
const DAM_H = 22;           // dam height in voxels
const DAM_Y0 = 1.5;         // world y of the dam's lowest voxel row
const DAM_TOP = DAM_Y0 + DAM_H * VS;
const RES_LEVEL = 11;       // initial reservoir surface height
const ERODE = 10;           // HP per (m^2/s of flow) per second
const PRESSURE = 12;        // HP per metre of water head per second on thin walls

const TOOLS = [
  { name: 'Hammer',       dmg: 34,  radius: 0.3,  cd: 0.18, unlock: 0,   impulse: 2,  shake: 0.03, vis: { handle: 0.8, hx: 0.16, hy: 0.16, hz: 0.4 } },
  { name: 'Pickaxe',      dmg: 60,  radius: 0.6,  cd: 0.24, unlock: 25,  impulse: 3,  shake: 0.05, vis: { handle: 0.95, hx: 0.07, hy: 0.07, hz: 0.95 } },
  { name: 'Sledgehammer', short: 'Sledge', dmg: 100, radius: 1.05, cd: 0.5,  unlock: 80,  impulse: 5,  shake: 0.12, vis: { handle: 1.3, hx: 0.32, hy: 0.32, hz: 0.65 } },
  { name: 'Dynamite',     dmg: 700, radius: 2.6,  cd: 0.9,  unlock: 200, impulse: 12, shake: 0.5, fuse: 1.6 },
];

// ---------------------------------------------------------------------------
// Map selection: ?map=<id> in the URL, else the last map played, else the village.
// Switching maps reloads the page so every system starts from a clean slate.
// ---------------------------------------------------------------------------
const MAP_KEY = 'dam-destroyer-map';
const MAP = (() => {
  let id = new URLSearchParams(location.search).get('map');
  if (!MAPS[id]) { try { id = localStorage.getItem(MAP_KEY); } catch { id = null; } }
  if (!MAPS[id]) id = MAP_LIST[0].id;
  try { localStorage.setItem(MAP_KEY, id); } catch { /* storage blocked */ }
  return MAPS[id];
})();
function switchMap(id) {
  if (!MAPS[id] || id === MAP.id) return;
  const url = new URL(location.href);
  url.searchParams.set('map', id);
  location.href = url.toString();
}

const cellX = (i) => (i + 0.5) * VS - HALF;
const cellZ = (j) => (j + 0.5) * VS - HALF;
const bedAt = MAP.bed;
const centerAt = MAP.center;
const terrainH = MAP.terrain;

// ---------------------------------------------------------------------------
// Renderer / scene
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
const IS_TOUCH = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
renderer.setPixelRatio(Math.min(IS_TOUCH ? 1.5 : 2, window.devicePixelRatio)); // phones: trade a bit of sharpness for frame rate
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(MAP.sky);
scene.fog = new THREE.Fog(MAP.sky, 70, 150);
document.body.style.background = scene.background.getStyle();

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 400);
camera.position.set(9, 17, 29);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 6, -1);
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
// Touch: one finger rotates (unless it starts on the dam, see input section), two fingers rotate + pinch zoom.
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
// In portrait the horizontal field of view is narrow, so pull the camera back to keep the dam in frame.
function fitCamera() {
  const aspect = window.innerWidth / window.innerHeight;
  const dist = 33 * Math.max(1, Math.pow(1.3 / aspect, 0.85));
  const dir = camera.position.clone().sub(controls.target).normalize();
  camera.position.copy(controls.target).addScaledVector(dir, dist);
}
fitCamera();
controls.enableDamping = true;
controls.maxPolarAngle = 1.45;
controls.minDistance = 4;
controls.maxDistance = 95;
controls.update();

scene.add(new THREE.HemisphereLight(...MAP.hemi));
const sun = new THREE.DirectionalLight(...MAP.sun);
sun.position.set(28, 40, 18);
sun.castShadow = true;
sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 120 });
sun.shadow.bias = -0.0005;
scene.add(sun);

// ---------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------
const T = new Float32Array(NN); // terrain height
const G = new Float32Array(NN); // effective ground = terrain or dam obstacle
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) T[j * N + i] = terrainH(cellX(i), cellZ(j));
G.set(T);

function gridGeometry(heightFn) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(NN * 3);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const c = j * N + i;
    pos[c * 3] = cellX(i); pos[c * 3 + 1] = heightFn(c); pos[c * 3 + 2] = cellZ(j);
  }
  const idx = new Uint32Array((N - 1) * (N - 1) * 6);
  let p = 0;
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
    idx[p++] = a; idx[p++] = c; idx[p++] = b; idx[p++] = b; idx[p++] = c; idx[p++] = d;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(NN * 3), 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

const terrainGeo = gridGeometry((c) => T[c]);
{
  const col = terrainGeo.attributes.color.array;
  const tmp = new THREE.Color();
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const c = j * N + i, h = T[c], x = cellX(i), z = cellZ(j);
    const hx = T[j * N + Math.min(N - 1, i + 1)] - T[j * N + Math.max(0, i - 1)];
    const hz = T[Math.min(N - 1, j + 1) * N + i] - T[Math.max(0, j - 1) * N + i];
    const slope = Math.hypot(hx, hz) / (2 * VS);
    MAP.paint({ x, z, h, slope, above: h - bedAt(z), dc: x - centerAt(z), res: RES_LEVEL }, tmp);
    const n = 0.92 + 0.16 * (Math.sin(i * 12.9898 + j * 78.233) * 43758.5453 % 1 + 1) / 2;
    tmp.multiplyScalar(n).convertSRGBToLinear();
    col[c * 3] = tmp.r; col[c * 3 + 1] = tmp.g; col[c * 3 + 2] = tmp.b;
  }
}
terrainGeo.computeVertexNormals();
const terrainMesh = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
terrainMesh.receiveShadow = true;
scene.add(terrainMesh);

// ---------------------------------------------------------------------------
// Dam voxels
// ---------------------------------------------------------------------------
const VOX = N * DAM_H * DAM_D;
const hp = new Float32Array(VOX);
const maxHp = new Float32Array(VOX);
const voxInst = new Int32Array(VOX).fill(-1);
const firstRow = new Int16Array(N).fill(DAM_H);
const openRow = new Int16Array(N).fill(DAM_H);
const colTmax = new Float32Array(N);
const damCols = [];
const vIdx = (i, r, k) => (i * DAM_H + r) * DAM_D + k;
const vI = (v) => Math.floor(v / (DAM_H * DAM_D));
const vR = (v) => Math.floor((v % (DAM_H * DAM_D)) / DAM_D);
const vK = (v) => v % DAM_D;
const voxPos = (v, out) => out.set(cellX(vI(v)), DAM_Y0 + (vR(v) + 0.5) * VS, cellZ(DAM_J0 + vK(v)));

let voxCount = 0;
for (let i = 0; i < N; i++) {
  let mn = Infinity, mx = -Infinity;
  for (let k = 0; k < DAM_D; k++) { const t = T[(DAM_J0 + k) * N + i]; mn = Math.min(mn, t); mx = Math.max(mx, t); }
  colTmax[i] = mx;
  if (mn >= DAM_TOP) continue;
  const fr = Math.max(0, Math.floor((mn - DAM_Y0) / VS));
  firstRow[i] = fr;
  damCols.push(i);
  for (let r = fr; r < DAM_H; r++) for (let k = 0; k < DAM_D; k++) {
    const v = vIdx(i, r, k);
    const toughness = 1 + 0.25 * (1 - r / DAM_H); // the base of the dam is a bit sturdier
    maxHp[v] = hp[v] = (85 + Math.random() * 30) * toughness * MAP.dam.hp;
    voxInst[v] = voxCount++;
  }
}

const voxMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(VS * 0.985, VS * 0.985, VS * 0.985),
  new THREE.MeshStandardMaterial({ roughness: 0.85 }), voxCount);
voxMesh.castShadow = voxMesh.receiveShadow = true;
voxMesh.frustumCulled = false;
const voxBaseColor = new Float32Array(voxCount * 3);
const dummy = new THREE.Object3D();
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpC = new THREE.Color();
const damagedColor = new THREE.Color(0.28, 0.24, 0.2);
for (let v = 0; v < VOX; v++) {
  const inst = voxInst[v];
  if (inst < 0) continue;
  voxPos(v, dummy.position); dummy.updateMatrix();
  voxMesh.setMatrixAt(inst, dummy.matrix);
  const r = vR(v);
  const g = MAP.dam.color(r, r === DAM_H - 1, Math.random()), [tr, tg, tb] = MAP.dam.tint;
  voxBaseColor[inst * 3] = g * tr; voxBaseColor[inst * 3 + 1] = g * tg; voxBaseColor[inst * 3 + 2] = g * tb;
  voxMesh.setColorAt(inst, tmpC.setRGB(g * tr, g * tg, g * tb));
}
scene.add(voxMesh);

function updateVoxColor(v) {
  const inst = voxInst[v];
  const t = 1 - hp[v] / maxHp[v];
  tmpC.setRGB(voxBaseColor[inst * 3], voxBaseColor[inst * 3 + 1], voxBaseColor[inst * 3 + 2]).lerp(damagedColor, t * 0.85);
  voxMesh.setColorAt(inst, tmpC);
  voxMesh.instanceColor.needsUpdate = true;
}

function updateColumnGround(i) {
  if (firstRow[i] >= DAM_H) return;
  let r = firstRow[i];
  for (; r < DAM_H; r++) {
    let open = true;
    for (let k = 0; k < DAM_D; k++) if (hp[vIdx(i, r, k)] > 0) { open = false; break; }
    if (open) break;
  }
  openRow[i] = r;
  const blockH = DAM_Y0 + r * VS;
  for (let k = 0; k < DAM_D; k++) { const c = (DAM_J0 + k) * N + i; G[c] = Math.max(T[c], blockH); }
}
for (const i of damCols) updateColumnGround(i);

// ---------------------------------------------------------------------------
// Debris (pooled instanced cubes with simple physics)
// ---------------------------------------------------------------------------
const MAXD = 900;
const dPos = new Float32Array(MAXD * 3), dVel = new Float32Array(MAXD * 3), dRot = new Float32Array(MAXD * 3),
      dAv = new Float32Array(MAXD * 3), dSize = new Float32Array(MAXD), dLife = new Float32Array(MAXD);
const dActive = new Uint8Array(MAXD);
let dNext = 0;
const debrisMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 1 }), MAXD);
debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
debrisMesh.castShadow = true;
debrisMesh.frustumCulled = false;
dummy.position.set(0, -100, 0); dummy.scale.setScalar(0); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
for (let d = 0; d < MAXD; d++) { debrisMesh.setMatrixAt(d, dummy.matrix); debrisMesh.setColorAt(d, tmpC.setRGB(0.5, 0.5, 0.5)); }
scene.add(debrisMesh);

function spawnDebris(x, y, z, vx, vy, vz, size, life, color) {
  const d = dNext; dNext = (dNext + 1) % MAXD;
  dActive[d] = 1;
  dPos[d * 3] = x; dPos[d * 3 + 1] = y; dPos[d * 3 + 2] = z;
  dVel[d * 3] = vx; dVel[d * 3 + 1] = vy; dVel[d * 3 + 2] = vz;
  dRot[d * 3] = Math.random() * 6; dRot[d * 3 + 1] = Math.random() * 6; dRot[d * 3 + 2] = Math.random() * 6;
  dAv[d * 3] = (Math.random() - 0.5) * 8; dAv[d * 3 + 1] = (Math.random() - 0.5) * 8; dAv[d * 3 + 2] = (Math.random() - 0.5) * 8;
  dSize[d] = size; dLife[d] = life;
  debrisMesh.setColorAt(d, color);
  debrisMesh.instanceColor.needsUpdate = true;
}

function updateDebris(dt) {
  for (let d = 0; d < MAXD; d++) {
    if (!dActive[d]) continue;
    const p = d * 3;
    let x = dPos[p], y = dPos[p + 1], z = dPos[p + 2];
    const i = Math.floor((x + HALF) / VS), j = Math.floor((z + HALF) / VS);
    dLife[d] -= dt;
    if (i < 0 || j < 0 || i >= N || j >= N - 1 || dLife[d] <= 0) {
      dActive[d] = 0;
      dummy.position.set(0, -100, 0); dummy.scale.setScalar(0); dummy.updateMatrix();
      debrisMesh.setMatrixAt(d, dummy.matrix);
      continue;
    }
    const c = j * N + i, s = dSize[d];
    dVel[p + 1] -= 14 * dt;
    const depth = D[c];
    if (depth > 0.05 && y < G[c] + depth) { // carried by water
      const drag = Math.min(1, 3 * dt / Math.max(0.2, s));
      dVel[p] += (VX[c] - dVel[p]) * drag;
      dVel[p + 2] += (VZ[c] - dVel[p + 2]) * drag;
      dVel[p + 1] *= 0.95;
    }
    x += dVel[p] * dt; y += dVel[p + 1] * dt; z += dVel[p + 2] * dt;
    const ground = T[c] + s * 0.5;
    if (y < ground) {
      y = ground;
      if (dVel[p + 1] < 0) dVel[p + 1] *= -0.25;
      dVel[p] *= 0.82; dVel[p + 2] *= 0.82;
      dAv[p] *= 0.8; dAv[p + 1] *= 0.8; dAv[p + 2] *= 0.8;
    }
    dPos[p] = x; dPos[p + 1] = y; dPos[p + 2] = z;
    dRot[p] += dAv[p] * dt; dRot[p + 1] += dAv[p + 1] * dt; dRot[p + 2] += dAv[p + 2] * dt;
    dummy.position.set(x, y, z);
    dummy.rotation.set(dRot[p], dRot[p + 1], dRot[p + 2]);
    dummy.scale.setScalar(s * Math.min(1, dLife[d]));
    dummy.updateMatrix();
    debrisMesh.setMatrixAt(d, dummy.matrix);
  }
  debrisMesh.instanceMatrix.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Water: virtual-pipes shallow water simulation on the heightfield
// ---------------------------------------------------------------------------
const D = new Float32Array(NN), FL = new Float32Array(NN), FR = new Float32Array(NN),
      FD = new Float32Array(NN), FU = new Float32Array(NN), VX = new Float32Array(NN), VZ = new Float32Array(NN);
for (let j = 0; j < DAM_J0; j++) for (let i = 0; i < N; i++) {
  const c = j * N + i;
  if (T[c] < RES_LEVEL) D[c] = RES_LEVEL - T[c];
}
const sourceCells = [];
for (let j = 0; j < 2; j++) for (let i = 0; i < N; i++) if (T[j * N + i] < bedAt(cellZ(j)) + 1) sourceCells.push(j * N + i);
const INFLOW = 1.0; // m^3/s entering upstream
// A small creek trickles out below the dam through the village.
const creekCells = [];
const CREEK = 0.6;
for (let j = DAM_J0 + DAM_D; j < N; j++) for (let i = 0; i < N; i++) {
  const dc = Math.abs(cellX(i) - centerAt(cellZ(j)));
  if (dc < 0.9 && j > DAM_J0 + DAM_D) D[j * N + i] = 0.12;
  if (dc < 0.8 && j <= DAM_J0 + DAM_D + 2 && j > DAM_J0 + DAM_D) creekCells.push(j * N + i);
}

function reservoirVolume() { let v = 0; for (let c = 0; c < DAM_J0 * N; c++) v += D[c]; return v * VS * VS; }
const V0 = reservoirVolume();

function waterStep(dt) {
  const k = dt * 9.81 * VS, damp = 0.999, area = VS * VS;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const c = j * N + i, d = D[c];
      let fl = 0, fr = 0, fd = 0, fu = 0;
      if (d > 1e-5) {
        const h = G[c] + d;
        if (i > 0) fl = Math.max(0, FL[c] * damp + k * (h - G[c - 1] - D[c - 1]));
        if (i < N - 1) fr = Math.max(0, FR[c] * damp + k * (h - G[c + 1] - D[c + 1]));
        if (j > 0) fd = Math.max(0, FD[c] * damp + k * (h - G[c - N] - D[c - N]));
        if (j < N - 1) fu = Math.max(0, FU[c] * damp + k * (h - G[c + N] - D[c + N]));
        const s = fl + fr + fd + fu;
        if (s > 0) { const K = Math.min(1, (d * area) / (s * dt)); fl *= K; fr *= K; fd *= K; fu *= K; }
      }
      FL[c] = fl; FR[c] = fr; FD[c] = fd; FU[c] = fu;
    }
  }
  const inv = dt / area;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const c = j * N + i;
      const inflow = (i > 0 ? FR[c - 1] : 0) + (i < N - 1 ? FL[c + 1] : 0) + (j > 0 ? FU[c - N] : 0) + (j < N - 1 ? FD[c + N] : 0);
      const nd = D[c] + inv * (inflow - FL[c] - FR[c] - FD[c] - FU[c]);
      D[c] = nd > 0 ? nd : 0;
    }
  }
  for (let i = 0; i < N; i++) D[(N - 1) * N + i] = 0; // downstream sink
  const add = (INFLOW * dt) / (sourceCells.length * area);
  for (const c of sourceCells) D[c] += add;
  const addCreek = (CREEK * dt) / (creekCells.length * area);
  for (const c of creekCells) D[c] += addCreek;
}

function computeVelocities() {
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const c = j * N + i;
    const qx = ((i > 0 ? FR[c - 1] : 0) - FL[c] + FR[c] - (i < N - 1 ? FL[c + 1] : 0)) * 0.5;
    const qz = ((j > 0 ? FU[c - N] : 0) - FD[c] + FU[c] - (j < N - 1 ? FD[c + N] : 0)) * 0.5;
    const den = VS * Math.max(D[c], 0.05);
    VX[c] = Math.max(-12, Math.min(12, qx / den));
    VZ[c] = Math.max(-12, Math.min(12, qz / den));
  }
}

const waterGeo = gridGeometry((c) => T[c] - 0.3);
const waterMesh = new THREE.Mesh(waterGeo, new THREE.MeshPhongMaterial({
  vertexColors: true, transparent: true, opacity: 0.84, shininess: 90, specular: 0x777777,
}));
waterMesh.receiveShadow = true;
scene.add(waterMesh);
const deep = new THREE.Color(0.06, 0.24, 0.38).convertSRGBToLinear(), shallow = new THREE.Color(0.25, 0.55, 0.62).convertSRGBToLinear(),
      foam = new THREE.Color(0.92, 0.96, 1).convertSRGBToLinear();

function updateWaterMesh(normals) {
  const pos = waterGeo.attributes.position.array, col = waterGeo.attributes.color.array;
  for (let c = 0; c < NN; c++) {
    const d = D[c];
    pos[c * 3 + 1] = d > 0.006 ? G[c] + d + 0.04 : T[c] - 0.3; // small lift so thin streams still show
    tmpC.copy(shallow).lerp(deep, Math.min(1, d / 4));
    const sp = Math.hypot(VX[c], VZ[c]);
    tmpC.lerp(foam, smoothstep(1.2, 5, sp) * 0.85 * smoothstep(0.08, 0.35, d)); // shallow creeks stay blue
    col[c * 3] = tmpC.r; col[c * 3 + 1] = tmpC.g; col[c * 3 + 2] = tmpC.b;
  }
  waterGeo.attributes.position.needsUpdate = true;
  waterGeo.attributes.color.needsUpdate = true;
  if (normals) waterGeo.computeVertexNormals();
}

// ---------------------------------------------------------------------------
// Scenery: each map places houses, trees, bridges, boats, smoke and so on through
// the kit below. Anything registered with a `kind` gets washed away by the flood.
// ---------------------------------------------------------------------------
function mulberry32(a) {
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rand = mulberry32(7);
function groundAt(x, z) {
  const fx = Math.min(N - 1.001, Math.max(0, (x + HALF) / VS - 0.5)), fz = Math.min(N - 1.001, Math.max(0, (z + HALF) / VS - 0.5));
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, c = j * N + i;
  return (T[c] * (1 - tx) + T[c + 1] * tx) * (1 - tz) + (T[c + N] * (1 - tx) + T[c + N + 1] * tx) * tz;
}
const cellAt = (x, z) => {
  const i = Math.floor((x + HALF) / VS), j = Math.floor((z + HALF) / VS);
  return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
};

// How much water (depth, depth x speed) each kind of object withstands, and how it breaks up.
// Structures (see wreck.js) build up stress at these loads and then collapse: `shatter` ones are
// taken apart into walls, roof and parts, the others tip over in one piece. `density` (water = 1)
// is the fallback for parts whose material has none: below 1 floats, above sinks.
const KINDS = {
  building: { depth: 0.4,  flow: 0.9,  shatter: true,  density: 1.8, counts: true },
  tower:    { depth: 0.6,  flow: 1.4,  shatter: true,  density: 2.4 },
  bridge:   { depth: 0.3,  flow: 0.5,  shatter: true,  density: 0.7 },
  small:    { depth: 0.25, flow: 0.45, shatter: false, density: 0.45 },
  tree:     { depth: 0.3,  flow: 0.6,  debris: 4,  size: [0.12, 0.2] },
};
const village = [];  // things the flood can wash away
const blockers = []; // [x, z, radius] kept clear of trees and rocks
const spinners = []; // windmill blades, water wheels
const emitters = []; // smoke sources
const boats = [];
let housesLost = 0;
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
const M = {
  wood: mat(0x8a5c36), darkWood: mat(0x4e3420), stone: mat(0x9a948a), cream: mat(0xf1e6cf), concrete: mat(0xb4b0a8),
  window: mat(0xffe3a0, { emissive: 0x7a5418, roughness: 0.4 }),
};
for (const [m, d] of [[M.wood, 0.6], [M.darkWood, 0.65], [M.stone, 2.4], [M.concrete, 2.4], [M.window, 2.5]]) m.userData.density = d;

function withShadows(o) { o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } }); return o; }
function box(w, h, d, material, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material); m.position.set(x, y, z); return m; }

// A house with its ridge along local z and its front door facing local +x.
function makeHouse(bx, bz, h, wallMat, roofMat, { chimney = true, windows = true, roofPitch = 0.55 } = {}) {
  const g = new THREE.Group();
  g.add(box(bx, h + 0.5, bz, wallMat, 0, (h - 0.5) / 2, 0)); // extends below ground for slopes
  const rh = bx * roofPitch, o = 0.14;
  const shape = new THREE.Shape([new THREE.Vector2(-bx / 2 - o, 0), new THREE.Vector2(bx / 2 + o, 0), new THREE.Vector2(0, rh)]);
  const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: bz + 2 * o, bevelEnabled: false });
  roofGeo.translate(0, h, -(bz + 2 * o) / 2);
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.userData.density = 0.7; // timber roof frame: floats off when it survives the fall
  g.add(roof);
  if (chimney) g.add(box(0.2, 0.7, 0.2, M.stone, -bx * 0.22, h + rh * 0.55, bz * 0.25));
  if (windows) {
    g.add(box(0.03, 0.6, 0.34, M.darkWood, bx / 2 + 0.01, 0.3, 0)); // door
    for (const s of [-1, 1]) {
      g.add(box(0.03, 0.28, 0.28, M.window, bx / 2 + 0.01, h * 0.58, s * bz * 0.3));
      g.add(box(0.28, 0.28, 0.03, M.window, 0, h * 0.58, s * (bz / 2 + 0.01)));
    }
  }
  g.userData.chimney = new THREE.Vector3(-bx * 0.22, h + rh * 0.55 + 0.4, bz * 0.25);
  return withShadows(g);
}

const matCache = new Map();
const cachedMat = (c, extra) => { const key = c + JSON.stringify(extra); if (!matCache.has(key)) matCache.set(key, mat(c, extra)); return matCache.get(key); };

// Instanced trees: pines and round trees.
const treeGeoTrunk = new THREE.CylinderGeometry(0.07, 0.1, 1, 6);
function plantTrees({ count, maxSlope = 0.9, ok = () => true, pine = () => rand() < 0.5, pineHue = [0.36, 0.04], pineLight = [0.22, 0.07] }) {
  const trunkMesh = new THREE.InstancedMesh(treeGeoTrunk, M.wood, count);
  const pineMesh = new THREE.InstancedMesh(new THREE.ConeGeometry(0.55, 1.6, 7), mat(0xffffff, { flatShading: true }), count);
  const roundMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.6, 0), mat(0xffffff, { flatShading: true }), count);
  for (const m of [trunkMesh, pineMesh, roundMesh]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; }
  let nt = 0, np = 0, nr = 0;
  const col = new THREE.Color();
  for (let n = 0; n < count * 40 && nt < count; n++) {
    const x = (rand() * 2 - 1) * 30.5, z = (rand() * 2 - 1) * 30.5;
    if (z > 25 && x > -3) continue; // keep the default camera view clear
    const h = groundAt(x, z), dc = x - centerAt(z);
    const sl = Math.hypot(groundAt(x + 0.5, z) - groundAt(x - 0.5, z), groundAt(x, z + 0.5) - groundAt(x, z - 0.5));
    if (sl > maxSlope) continue;
    if (z < 2.5 ? h < RES_LEVEL + 0.5 : Math.abs(dc) < 1.8) continue; // not in the lake or the creek
    if (z > -1.5 && z < 4 && h < DAM_TOP + 1) continue; // not on the dam
    if (blockers.some(([bx, bz, r]) => (x - bx) ** 2 + (z - bz) ** 2 < r * r)) continue;
    if (!ok(x, z, h, dc)) continue;
    const s = 0.7 + rand() * 0.6, isPine = pine(h, z);
    dummy.rotation.set(0, rand() * 6, 0);
    dummy.position.set(x, h + 0.45 * s, z); dummy.scale.set(s, s * 0.9, s); dummy.updateMatrix();
    trunkMesh.setMatrixAt(nt, dummy.matrix);
    let crown, idx;
    if (isPine) {
      crown = pineMesh; idx = np++;
      dummy.position.set(x, h + 1.4 * s, z); dummy.scale.setScalar(s); dummy.updateMatrix();
      col.setHSL(pineHue[0] + rand() * pineHue[1], 0.42, pineLight[0] + rand() * pineLight[1], THREE.SRGBColorSpace);
    } else {
      crown = roundMesh; idx = nr++;
      dummy.position.set(x, h + 1.15 * s, z); dummy.scale.set(s, s * (0.9 + rand() * 0.3), s); dummy.updateMatrix();
      col.setHSL(0.24 + rand() * 0.08, 0.5, 0.32 + rand() * 0.08, THREE.SRGBColorSpace);
    }
    crown.setMatrixAt(idx, dummy.matrix);
    crown.setColorAt(idx, col);
    village.push({ kind: 'tree', x, z, alive: true, inst: [[trunkMesh, nt], [crown, idx]], colors: [col.clone(), new THREE.Color(0x8a5c36)] });
    nt++;
  }
  trunkMesh.count = nt; pineMesh.count = np; roundMesh.count = nr;
  scene.add(trunkMesh, pineMesh, roundMesh);
}

// Instanced boulders (decoration only).
function placeRocks({ count, color, maxSlope = 1.4, ok = () => true }) {
  const mesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.5, 0), mat(color, { flatShading: true }), count);
  mesh.castShadow = mesh.receiveShadow = true;
  const c = new THREE.Color();
  let n = 0;
  for (let t = 0; t < count * 40 && n < count; t++) {
    const x = (rand() * 2 - 1) * 30.5, z = (rand() * 2 - 1) * 30.5;
    if (z > 25 && x > -3) continue;
    const h = groundAt(x, z), dc = x - centerAt(z);
    if (Math.hypot(groundAt(x + 0.5, z) - groundAt(x - 0.5, z), groundAt(x, z + 0.5) - groundAt(x, z - 0.5)) > maxSlope) continue;
    if (z < 2.5 ? h < RES_LEVEL + 0.3 : Math.abs(dc) < 1.6) continue;
    if (z > -1.5 && z < 4 && h < DAM_TOP + 1) continue;
    if (blockers.some(([bx, bz, r]) => (x - bx) ** 2 + (z - bz) ** 2 < r * r)) continue;
    if (!ok(x, z, h, dc)) continue;
    const s = 0.4 + rand() * 0.9;
    dummy.position.set(x, h + s * 0.15, z); dummy.rotation.set(rand() * 6, rand() * 6, rand() * 6);
    dummy.scale.set(s * (1 + rand() * 0.5), s * 0.7, s); dummy.updateMatrix();
    mesh.setMatrixAt(n, dummy.matrix);
    mesh.setColorAt(n, c.set(color).multiplyScalar(0.85 + rand() * 0.3));
    n++;
  }
  mesh.count = n;
  scene.add(mesh);
}

function makeBoat(color, scale = 1) {
  const g = new THREE.Group();
  g.add(box(0.7, 0.22, 1.6, mat(color), 0, 0.05, 0));
  g.add(box(0.56, 0.06, 1.4, M.darkWood, 0, 0.14, 0));
  g.add(box(0.6, 0.05, 0.2, M.wood, 0, 0.2, 0.15));
  g.scale.set(scale, 1, scale);
  return withShadows(g);
}

// The kit each map's build() works with.
const kit = {
  rand, groundAt, mat, box, M, withShadows, makeHouse, last: null,
  // Adds an object at ground level. With `kind` the flood can wash it away; `r` keeps trees clear of it.
  // `density` and `shatter` override the kind's defaults (see KINDS).
  place(obj, x, z, { rot = 0, kind = null, colors = [0x888888], r = 1.9, density, shatter } = {}) {
    obj.position.set(x, groundAt(x, z), z);
    obj.rotation.y = rot;
    scene.add(obj);
    obj.updateMatrixWorld(true);
    blockers.push([x, z, r]);
    kit.last = null;
    if (kind) {
      const o = { kind, x, z, obj, alive: true, colors: colors.map((c) => new THREE.Color(c)), density, shatter };
      village.push(o);
      kit.last = o;
    }
    return kit.last;
  },
  house({ x, z, rot, walls, roofs, roofPitch, density }) {
    const w = walls[Math.floor(rand() * walls.length)], r = roofs[Math.floor(rand() * roofs.length)];
    const house = makeHouse(1.2 + rand() * 0.4, 1.4 + rand() * 0.6, 0.9 + rand() * 0.35, cachedMat(w), cachedMat(r, { roughness: 0.7 }), { roofPitch });
    const o = kit.place(house, x, z, { rot, kind: 'building', colors: [w, r, w], density });
    kit.smoke(o, house, house.userData.chimney);
    return o;
  },
  // Footbridge across the creek at z.
  bridge(z, { deck = M.wood, post = M.darkWood, rail = deck } = {}) {
    const x = centerAt(z), y = Math.max(groundAt(x - 1.8, z), groundAt(x + 1.8, z)) + 0.3;
    const g = new THREE.Group();
    g.add(box(3.8, 0.1, 0.9, deck));
    for (const s of [-1, 1]) {
      g.add(box(3.8, 0.06, 0.06, rail, 0, 0.45, s * 0.42));
      for (const px of [-1.75, 0, 1.75]) g.add(box(0.07, 0.5, 0.07, post, px, 0.2, s * 0.42));
      g.add(box(0.12, 0.8, 0.12, post, s * 1.75, -0.4, 0));
    }
    g.position.set(x, y, z);
    scene.add(withShadows(g));
    village.push({ kind: 'bridge', x, z, obj: g, alive: true, colors: [deck.color.clone()] });
  },
  // Smoke from a point in obj's local space, while `owner` is still standing.
  smoke(owner, obj, local, size = 1) {
    const pos = obj.localToWorld(local.clone());
    if (owner) owner.smokeAt = pos;
    emitters.push({ owner, pos, timer: rand() * 0.8, size });
  },
  spin(obj, axis, speed) { spinners.push({ obj, axis, speed }); },
  trees: plantTrees,
  rocks: placeRocks,
  boat(x, z, color, scale = 1) {
    const g = makeBoat(color, scale);
    g.rotation.y = boats.length * 1.3;
    scene.add(g);
    boats.push({ g, x, z, vx: 0, vz: 0, phase: boats.length * 2 });
  },
};

// Chimney smoke (instanced puffs).
const SMOKE = 100;
const smokeMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
  new THREE.MeshStandardMaterial({ color: MAP.smoke, transparent: true, opacity: 0.55, depthWrite: false, flatShading: true }), SMOKE);
smokeMesh.frustumCulled = false;
smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
const puffs = Array.from({ length: SMOKE }, () => ({ x: 0, y: 0, z: 0, age: 0, life: 0, size: 1 }));
let puffNext = 0;
scene.add(smokeMesh);

MAP.build(kit);
const buildingsTotal = village.filter((o) => KINDS[o.kind].counts).length;

const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
// Trees (instanced) are simply uprooted into debris; structures are handled by the wreckage system.
function washAway(o, c) {
  o.alive = false;
  for (const [m, k] of o.inst) { m.setMatrixAt(k, zeroMatrix); m.instanceMatrix.needsUpdate = true; }
  const kind = KINDS[o.kind];
  const y = groundAt(o.x, o.z) + 0.5;
  for (let s = 0; s < kind.debris; s++) {
    const size = kind.size[0] + rand() * kind.size[1];
    spawnDebris(o.x + rand() - 0.5, y + rand(), o.z + rand() - 0.5, VX[c] * 0.6, 1 + rand() * 2, VZ[c] * 0.6, size, 14, o.colors[s % o.colors.length]);
  }
}

const wreck = createWreckage({
  scene, groundAt, cellAt, D, G, VX, VZ,
  sound: {
    impact: (s, size) => { sfxThump(55 + 40 / (0.5 + size), 0.22, Math.min(0.35, s * 0.04)); sfxBurst(0.25, 'lowpass', 500 + rand() * 400, Math.min(0.3, s * 0.035)); },
    creak: () => { sfxBurst(0.5, 'bandpass', 180 + rand() * 140, 0.18); sfxThump(45, 0.4, 0.12); },
  },
  onCollapse(o) {
    if (KINDS[o.kind].counts) housesLost++;
    if (KINDS[o.kind].counts || o.kind === 'tower') { sfxBurst(0.9, 'lowpass', 600, 0.5); sfxThump(50, 0.6, 0.35); addShake(0.08); }
  },
});
for (const o of village) if (o.obj) wreck.add(o, KINDS[o.kind]);

let villageTime = 0;
function updateVillage(dt, frame) {
  villageTime += dt;
  // flood check
  if (frame % 6 === 0) {
    for (const o of village) {
      if (!o.alive || !o.inst) continue;
      const c = cellAt(o.x, o.z);
      if (c < 0) continue;
      const d = D[c], kind = KINDS[o.kind];
      if (d > kind.depth && Math.hypot(VX[c], VZ[c]) * d > kind.flow) washAway(o, c);
    }
  }
  for (const s of spinners) s.obj.rotation[s.axis] += dt * s.speed;
  // smoke
  for (const em of emitters) {
    if (em.owner && (!em.owner.alive || em.owner.smokeOff)) continue;
    em.timer -= dt;
    if (em.timer > 0) continue;
    em.timer = (0.6 + rand() * 0.4) / Math.sqrt(em.size);
    const p = puffs[puffNext]; puffNext = (puffNext + 1) % SMOKE;
    p.x = em.pos.x; p.y = em.pos.y; p.z = em.pos.z; p.age = 0; p.life = 3 + rand(); p.size = em.size;
  }
  for (let n = 0; n < SMOKE; n++) {
    const p = puffs[n];
    if (p.age >= p.life) { smokeMesh.setMatrixAt(n, zeroMatrix); continue; }
    p.age += dt;
    p.y += 0.45 * dt; p.x += 0.18 * dt; p.z -= 0.06 * dt;
    const k = p.age / p.life;
    dummy.position.set(p.x, p.y, p.z); dummy.rotation.set(k * 2, k * 3, 0);
    dummy.scale.setScalar((0.1 + k * 0.35) * Math.sqrt(Math.max(0, 1 - k)) * 1.4 * p.size);
    dummy.updateMatrix();
    smokeMesh.setMatrixAt(n, dummy.matrix);
  }
  smokeMesh.instanceMatrix.needsUpdate = true;
  // boats
  for (const b of boats) {
    const c = cellAt(b.x, b.z);
    if (c < 0) { b.g.visible = false; continue; }
    const d = D[c];
    if (d > 0.12) {
      const k = Math.min(1, dt * 1.5);
      b.vx += (VX[c] - b.vx) * k; b.vz += (VZ[c] - b.vz) * k;
      const nx = b.x + b.vx * dt, nz = b.z + b.vz * dt, nc = cellAt(nx, nz);
      if (nc < 0 || D[nc] < 0.12) { b.vx = 0; b.vz = 0; } else { b.x = nx; b.z = nz; }
      b.g.position.y += (G[c] + d - 0.02 - b.g.position.y) * Math.min(1, dt * 6);
      b.g.rotation.z = Math.sin(villageTime * 1.3 + b.phase) * 0.05;
      b.g.rotation.x = Math.sin(villageTime * 1.1 + b.phase) * 0.04;
      const sp = Math.hypot(b.vx, b.vz);
      if (sp > 0.3) {
        const yaw = Math.atan2(b.vx, b.vz);
        let dy = yaw - b.g.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        b.g.rotation.y += dy * Math.min(1, dt * 2);
      }
    } else {
      b.g.position.y += (G[c] + 0.08 - b.g.position.y) * Math.min(1, dt * 6); // stranded on the mud
      b.g.rotation.z = 0.15;
    }
    b.g.position.x = b.x; b.g.position.z = b.z;
  }
}
for (const b of boats) { const c = cellAt(b.x, b.z); b.g.position.set(b.x, G[c] + D[c], b.z); }

// ---------------------------------------------------------------------------
// Damage, removal, collapse, erosion
// ---------------------------------------------------------------------------
let destroyed = 0, playerDestroyed = 0; // total vs. by the player's own tools (used for unlocks)
const dirtyCols = new Set();
const chunkColor = new THREE.Color();

function removeVoxel(v, vx, vy, vz) {
  hp[v] = 0;
  const inst = voxInst[v];
  dummy.position.set(0, -100, 0); dummy.scale.setScalar(0); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
  voxMesh.setMatrixAt(inst, dummy.matrix);
  voxMesh.instanceMatrix.needsUpdate = true;
  dirtyCols.add(vI(v));
  destroyed++;
  voxPos(v, tmpV);
  chunkColor.setRGB(voxBaseColor[inst * 3] * 0.9, voxBaseColor[inst * 3 + 1] * 0.9, voxBaseColor[inst * 3 + 2] * 0.9);
  spawnDebris(tmpV.x, tmpV.y, tmpV.z, vx, vy, vz, VS * (0.55 + Math.random() * 0.3), 9 + Math.random() * 4, chunkColor);
}

function damageVoxel(v, amount) {
  if (hp[v] <= 0) return false;
  hp[v] -= amount;
  if (hp[v] <= 0) return true;
  updateVoxColor(v);
  return false;
}

function applyDamage(center, radius, dmg, normal, impulse) {
  const R = radius + VS * 0.5;
  const i0 = Math.max(0, Math.floor((center.x - R + HALF) / VS)), i1 = Math.min(N - 1, Math.floor((center.x + R + HALF) / VS));
  const r0 = Math.max(0, Math.floor((center.y - R - DAM_Y0) / VS)), r1 = Math.min(DAM_H - 1, Math.floor((center.y + R - DAM_Y0) / VS));
  const k0 = Math.max(0, Math.floor((center.z - R + HALF) / VS) - DAM_J0), k1 = Math.min(DAM_D - 1, Math.floor((center.z + R + HALF) / VS) - DAM_J0);
  let removed = 0;
  for (let i = i0; i <= i1; i++) for (let r = r0; r <= r1; r++) for (let k = k0; k <= k1; k++) {
    const v = vIdx(i, r, k);
    if (hp[v] <= 0) continue;
    voxPos(v, tmpV);
    const dist = tmpV.distanceTo(center);
    if (dist > R) continue;
    if (damageVoxel(v, dmg * (1 - 0.5 * dist / R))) {
      tmpV2.copy(tmpV).sub(center).normalize().multiplyScalar(impulse).addScaledVector(normal, impulse * 0.6);
      removeVoxel(v, tmpV2.x + (Math.random() - 0.5) * 2, tmpV2.y + Math.random() * 2, tmpV2.z + (Math.random() - 0.5) * 2);
      removed++;
    }
  }
  return removed;
}

// Anything not connected to the ground or the valley walls breaks off.
const visited = new Uint8Array(VOX);
const queue = new Int32Array(VOX);
function collapseCheck() {
  visited.fill(0);
  let qh = 0, qt = 0;
  for (const i of damCols) for (let r = firstRow[i]; r < DAM_H; r++) {
    const bottom = DAM_Y0 + (r + 0.5) * VS;
    const anchored = r === firstRow[i] || (i > 0 && colTmax[i - 1] > bottom) || (i < N - 1 && colTmax[i + 1] > bottom);
    if (!anchored) continue;
    for (let k = 0; k < DAM_D; k++) { const v = vIdx(i, r, k); if (hp[v] > 0) { visited[v] = 1; queue[qt++] = v; } }
  }
  while (qh < qt) {
    const v = queue[qh++], i = vI(v), r = vR(v), k = vK(v);
    const nb = [i > 0 ? vIdx(i - 1, r, k) : -1, i < N - 1 ? vIdx(i + 1, r, k) : -1, r > 0 ? vIdx(i, r - 1, k) : -1,
                r < DAM_H - 1 ? vIdx(i, r + 1, k) : -1, k > 0 ? vIdx(i, r, k - 1) : -1, k < DAM_D - 1 ? vIdx(i, r, k + 1) : -1];
    for (const n of nb) if (n >= 0 && !visited[n] && hp[n] > 0) { visited[n] = 1; queue[qt++] = n; }
  }
  let fell = 0;
  for (const i of damCols) for (let r = firstRow[i]; r < DAM_H; r++) for (let k = 0; k < DAM_D; k++) {
    const v = vIdx(i, r, k);
    if (hp[v] > 0 && !visited[v]) { removeVoxel(v, (Math.random() - 0.5) * 0.6, 0, 0.5 + Math.random()); fell++; }
  }
  return fell;
}

function afterRemoval() {
  const fell = collapseCheck();
  if (fell > 6) { addShake(Math.min(0.6, fell * 0.01)); sfxBurst(0.9, 'lowpass', 500, Math.min(1, 0.2 + fell * 0.01)); }
  for (const i of dirtyCols) updateColumnGround(i);
  dirtyCols.clear();
}

let breachFlow = 0;
function erode(dt) {
  let total = 0, removed = 0;
  for (const i of damCols) {
    let q = 0, top = -Infinity, vz = 0;
    for (let k = 0; k < DAM_D; k++) {
      const c = (DAM_J0 + k) * N + i, d = D[c];
      if (d > 0.02) { q = Math.max(q, Math.hypot(VX[c], VZ[c]) * d); top = Math.max(top, G[c] + d); vz = VZ[c]; }
    }
    if (q < 0.05) continue;
    total += q;
    const o = openRow[i];
    const topRow = Math.min(DAM_H - 1, Math.floor((top - DAM_Y0) / VS));
    const dmg = ERODE * q * dt;
    const hit = (v, amt) => { if (damageVoxel(v, amt)) { removeVoxel(v, (Math.random() - 0.5), 0.5, Math.max(1, vz * 0.6)); removed++; } };
    for (let r = Math.max(firstRow[i], o - 1); r <= topRow; r++) for (let k = 0; k < DAM_D; k++) hit(vIdx(i, r, k), dmg * (r < o ? 0.5 : 1));
    for (const n of [i - 1, i + 1]) {
      if (n < 0 || n >= N || firstRow[n] >= DAM_H) continue;
      for (let r = Math.max(firstRow[n], o); r <= topRow; r++) for (let k = 0; k < DAM_D; k++) hit(vIdx(n, r, k), dmg * 0.7);
    }
  }
  // Hydrostatic pressure: where digging has left the wall only 1-2 voxels thick below the
  // upstream waterline, the remaining voxels crack under the load until the water bursts through.
  for (const i of damCols) {
    const up = (DAM_J0 - 1) * N + i;
    const level = G[up] + D[up];
    const topRow = Math.min(DAM_H - 1, Math.floor((level - DAM_Y0) / VS) - 1);
    for (let r = firstRow[i]; r <= topRow; r++) {
      let solid = 0;
      for (let k = 0; k < DAM_D; k++) if (hp[vIdx(i, r, k)] > 0) solid++;
      if (solid === 0 || solid > 2) continue;
      const head = level - (DAM_Y0 + (r + 0.5) * VS);
      const dmg = PRESSURE * head * dt * (solid === 1 ? 1 : 0.3);
      for (let k = 0; k < DAM_D; k++) {
        const v = vIdx(i, r, k);
        if (hp[v] > 0 && damageVoxel(v, dmg)) { removeVoxel(v, (Math.random() - 0.5), 0.3, 2 + head * 0.5); removed++; }
      }
    }
  }
  breachFlow = total;
  if (removed) afterRemoval();
}

// ---------------------------------------------------------------------------
// Raycasting into the voxel grid (DDA)
// ---------------------------------------------------------------------------
function raycastDam(ray) {
  const o = [(ray.origin.x + HALF) / VS, (ray.origin.y - DAM_Y0) / VS, (ray.origin.z + HALF) / VS - DAM_J0];
  const d = [ray.direction.x / VS, ray.direction.y / VS, ray.direction.z / VS];
  const size = [N, DAM_H, DAM_D];
  let tEnter = 0, tExit = Infinity, axis = 0;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-9) { if (o[a] < 0 || o[a] > size[a]) return null; continue; }
    let t0 = (0 - o[a]) / d[a], t1 = (size[a] - o[a]) / d[a];
    if (t0 > t1) [t0, t1] = [t1, t0];
    if (t0 > tEnter) { tEnter = t0; axis = a; }
    tExit = Math.min(tExit, t1);
  }
  if (tEnter > tExit) return null;
  const cell = [0, 1, 2].map((a) => Math.min(size[a] - 1, Math.max(0, Math.floor(o[a] + d[a] * (tEnter + 1e-6)))));
  const step = d.map((x) => (x > 0 ? 1 : -1));
  const tMax = [0, 1, 2].map((a) => (Math.abs(d[a]) < 1e-9 ? Infinity : (cell[a] + (step[a] > 0 ? 1 : 0) - o[a]) / d[a]));
  const tDelta = d.map((x) => (Math.abs(x) < 1e-9 ? Infinity : Math.abs(1 / x)));
  let t = tEnter;
  for (let n = 0; n < 400; n++) {
    const v = vIdx(cell[0], cell[1], cell[2]);
    if (hp[v] > 0) {
      const normal = new THREE.Vector3(); normal.setComponent(axis, -step[axis]);
      return { v, point: ray.at(t, new THREE.Vector3()), normal };
    }
    axis = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
    t = tMax[axis];
    cell[axis] += step[axis];
    if (cell[axis] < 0 || cell[axis] >= size[axis]) return null;
    tMax[axis] += tDelta[axis];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Tools: visuals, dynamite
// ---------------------------------------------------------------------------
const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.8 });
const metalMat = new THREE.MeshStandardMaterial({ color: 0x6d737a, metalness: 0.6, roughness: 0.4 });
function makeToolMesh(vis) {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, vis.handle, 8), woodMat);
  handle.position.y = vis.handle / 2;
  const head = new THREE.Mesh(new THREE.BoxGeometry(vis.hx, vis.hy, vis.hz), metalMat);
  head.position.y = vis.handle;
  g.add(handle, head);
  g.traverse((m) => { m.castShadow = true; });
  g.visible = false;
  scene.add(g);
  return g;
}
const toolMeshes = TOOLS.map((t) => (t.vis ? makeToolMesh(t.vis) : null));
const swing = { mesh: null, t: 1, base: new THREE.Quaternion() };
const swingAxis = new THREE.Vector3(1, 0, 0), qSwing = new THREE.Quaternion();

function startSwing(tool, hit) {
  for (const m of toolMeshes) if (m) m.visible = false;
  const m = toolMeshes[TOOLS.indexOf(tool)];
  m.position.copy(hit.point).addScaledVector(hit.normal, tool.vis.handle);
  swing.base.setFromUnitVectors(new THREE.Vector3(0, 1, 0), hit.normal.clone().negate());
  swing.mesh = m; swing.t = 0; m.visible = true;
}
function updateSwing(dt) {
  if (!swing.mesh) return;
  swing.t += dt;
  const a = swing.t < 0.09 ? -1.3 * (1 - swing.t / 0.09) : 0;
  swing.mesh.quaternion.copy(swing.base).multiply(qSwing.setFromAxisAngle(swingAxis, a));
  if (swing.t > 0.22) { swing.mesh.visible = false; swing.mesh = null; }
}

const dynamites = [];
const dynGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.45, 10);
const dynMat = new THREE.MeshStandardMaterial({ color: 0xc0302a, roughness: 0.6 });
const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffd24a });
function placeDynamite(tool, hit) {
  const g = new THREE.Group();
  const stick = new THREE.Mesh(dynGeo, dynMat); stick.castShadow = true;
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), sparkMat); spark.position.y = 0.3;
  g.add(stick, spark);
  g.position.copy(hit.point).addScaledVector(hit.normal, 0.1);
  g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), hit.normal);
  scene.add(g);
  dynamites.push({ g, spark, timer: tool.fuse, tool, normal: hit.normal.clone(), center: hit.point.clone().addScaledVector(hit.normal, -0.3) });
  sfxBurst(0.25, 'highpass', 3000, 0.15);
}
function updateDynamite(dt) {
  for (let n = dynamites.length - 1; n >= 0; n--) {
    const d = dynamites[n];
    d.timer -= dt;
    d.spark.scale.setScalar(0.6 + Math.random() * 0.9);
    if (d.timer > 0) continue;
    scene.remove(d.g);
    dynamites.splice(n, 1);
    const t = d.tool, before = destroyed;
    applyDamage(d.center, t.radius, t.dmg, d.normal, t.impulse);
    for (let s = 0; s < 40; s++) {
      tmpV.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize().multiplyScalar(6 + Math.random() * 10);
      spawnDebris(d.center.x, d.center.y, d.center.z, tmpV.x, tmpV.y, tmpV.z, 0.12 + Math.random() * 0.12, 2 + Math.random() * 2,
        tmpC.setRGB(0.35 + Math.random() * 0.2, 0.33, 0.3));
    }
    sfxBurst(1.4, 'lowpass', 380, 1.2); sfxThump(70, 0.7, 1.0);
    addShake(t.shake);
    afterRemoval();
    playerDestroyed += destroyed - before;
  }
}

// ---------------------------------------------------------------------------
// Audio (procedural)
// ---------------------------------------------------------------------------
let actx = null, noiseBuf = null, rumbleGain = null;
function initAudio() {
  if (actx) return;
  actx = new (window.AudioContext || window.webkitAudioContext)();
  noiseBuf = actx.createBuffer(1, actx.sampleRate * 2, actx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.04 * w) / 1.04; data[i] = w * 0.6 + last * 3; }
  const src = actx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
  rumbleGain = actx.createGain(); rumbleGain.gain.value = 0;
  src.connect(lp).connect(rumbleGain).connect(actx.destination); src.start();
}
function sfxBurst(dur, type, freq, vol) {
  if (!actx) return;
  const t = actx.currentTime, s = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
  s.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(actx.destination); s.start(t, Math.random()); s.stop(t + dur);
}
function sfxThump(freq, dur, vol) {
  if (!actx) return;
  const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
  o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 0.45, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
}

// ---------------------------------------------------------------------------
// Camera shake
// ---------------------------------------------------------------------------
let shake = 0;
const shakeOff = new THREE.Vector3();
function addShake(a) { shake = Math.min(0.8, shake + a); }

// ---------------------------------------------------------------------------
// Input + HUD
// ---------------------------------------------------------------------------
const ui = {
  tools: document.getElementById('tools'), mine: document.getElementById('mine'), houses: document.getElementById('houses'), blocks: document.getElementById('blocks'), res: document.getElementById('res'),
  resbar: document.getElementById('resbar'), toast: document.getElementById('toast'), banner: document.getElementById('banner'),
  maps: document.getElementById('maps'),
};
document.getElementById('place').textContent = MAP.place;
document.getElementById('unit').textContent = MAP.unit;
document.title = `Dam Destroyer · ${MAP.name}`;
// Map switcher: picking another map reloads the page with ?map=<id>.
ui.maps.innerHTML = MAP_LIST.map((m) =>
  `<button class="map${m === MAP ? ' active' : ''}" data-map="${m.id}" title="${m.name}"${m === MAP ? ' aria-pressed="true"' : ''}>${m.short}</button>`).join('');
ui.maps.addEventListener('click', (e) => { const id = e.target.closest('.map')?.dataset.map; if (id) switchMap(id); });
const nextMap = () => MAP_LIST[(MAP_LIST.indexOf(MAP) + 1) % MAP_LIST.length].id;
let current = 0, cooldown = 0, mouseDown = false, hover = null;
const mouse = new THREE.Vector2(-2, -2), raycaster = new THREE.Raycaster();
const unlocked = TOOLS.map((t) => t.unlock === 0);

function renderTools() {
  ui.tools.innerHTML = TOOLS.map((t, n) => {
    const cls = ['tool', n === current ? 'active' : '', unlocked[n] ? '' : 'locked'].join(' ');
    const lock = unlocked[n] ? '' : `<span class="lock"> 🔒 ${t.unlock}<span class="long"> blocks</span></span>`;
    const name = t.short ? `<span class="long">${t.name}</span><span class="short">${t.short}</span>` : t.name;
    return `<div class="${cls}" data-n="${n}"><span class="num">${n + 1}. </span>${name}${lock}</div>`;
  }).join('');
}
ui.tools.addEventListener('click', (e) => { const n = +e.target.closest('.tool')?.dataset.n; if (n >= 0) selectTool(n); });
function selectTool(n) { if (unlocked[n]) { current = n; renderTools(); } }
let toastTimer = 0;
function toast(msg) { ui.toast.textContent = msg; ui.toast.style.opacity = 1; toastTimer = 2.5; }
renderTools();

const hoverMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14),
  new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.16, depthWrite: false }));
scene.add(hoverMesh);

const setMouse = (e) => mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
const activePointers = new Set();
renderer.domElement.addEventListener('pointermove', setMouse);
// Capture phase so this runs before OrbitControls decides what a one-finger gesture does.
renderer.domElement.addEventListener('pointerdown', (e) => {
  initAudio();
  activePointers.add(e.pointerId);
  setMouse(e);
  if (e.pointerType === 'touch') {
    raycaster.setFromCamera(mouse, camera);
    const hit = raycastDam(raycaster.ray);
    // A finger that lands on the dam swings the tool; anywhere else it orbits the camera.
    controls.touches.ONE = hit ? null : THREE.TOUCH.ROTATE;
    mouseDown = !!hit && activePointers.size === 1;
    if (mouseDown && cooldown <= 0) useTool(hit); // quick taps may end before the next frame
  } else if (e.button === 0) mouseDown = true;
  if (activePointers.size > 1) mouseDown = false; // second finger = camera gesture
}, { capture: true });
function endPointer(e) {
  activePointers.delete(e.pointerId);
  if (e.pointerType !== 'touch' && e.button !== 0) return;
  mouseDown = false;
  if (e.pointerType === 'touch' && activePointers.size === 0) mouse.set(-2, -2); // hide the hover marker
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);
// iOS only unlocks audio on touchend/click.
const unlockAudio = () => { initAudio(); if (actx.state !== 'running') actx.resume(); };
window.addEventListener('touchend', unlockAudio, { passive: true });
window.addEventListener('click', unlockAudio);
document.getElementById('reset').addEventListener('click', () => location.reload());
document.getElementById('help').textContent = IS_TOUCH
  ? 'Tap / hold the dam: use tool · Drag elsewhere: rotate · Two fingers: rotate + pinch zoom'
  : 'Hold left mouse: use tool · Right drag: rotate · Middle drag: pan · Wheel: zoom · 1–4: tools · M: next map · R: reset';
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('keydown', (e) => {
  if (e.key >= '1' && e.key <= String(TOOLS.length)) selectTool(+e.key - 1);
  if (e.key === 'r' || e.key === 'R') location.reload();
  if (e.key === 'm' || e.key === 'M') switchMap(nextMap());
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  fitCamera();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function useTool(hit) {
  const t = TOOLS[current];
  cooldown = t.cd;
  if (t.fuse) { placeDynamite(t, hit); return; }
  const before = destroyed;
  const center = hit.point.clone().addScaledVector(hit.normal, -0.15);
  const removed = applyDamage(center, t.radius, t.dmg, hit.normal, t.impulse);
  for (let s = 0; s < 4; s++) {
    spawnDebris(hit.point.x, hit.point.y, hit.point.z,
      hit.normal.x * 3 + (Math.random() - 0.5) * 3, hit.normal.y * 3 + Math.random() * 3, hit.normal.z * 3 + (Math.random() - 0.5) * 3,
      0.06 + Math.random() * 0.08, 1.5 + Math.random(), tmpC.setRGB(0.55, 0.53, 0.5));
  }
  startSwing(t, hit);
  if (IS_TOUCH && navigator.vibrate) navigator.vibrate(removed ? 25 : 10);
  addShake(t.shake);
  sfxBurst(0.12, 'bandpass', 1600 - current * 400, 0.5); sfxThump(140 - current * 30, 0.12, 0.5);
  if (removed) { sfxBurst(0.3, 'lowpass', 900, 0.4); afterRemoval(); }
  playerDestroyed += destroyed - before;
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
const SUBSTEPS = 3, WATER_DT = 0.01;
let frame = 0, elapsed = 0, won = false, simMs = 0;
const DEBUG = location.search.includes('debug');

function tick() {
  const dt = Math.min(clock.getDelta(), 1 / 30);
  elapsed += dt;
  frame++;

  // input
  cooldown -= dt;
  raycaster.setFromCamera(mouse, camera);
  hover = raycastDam(raycaster.ray);
  if (hover) {
    const t = TOOLS[current];
    hoverMesh.visible = true;
    hoverMesh.position.copy(hover.point);
    hoverMesh.scale.setScalar(t.radius + VS * 0.5);
    if (mouseDown && cooldown <= 0) useTool(hover);
  } else hoverMesh.visible = false;

  // simulation
  const t0 = performance.now();
  for (let s = 0; s < SUBSTEPS; s++) waterStep(WATER_DT);
  computeVelocities();
  erode(SUBSTEPS * WATER_DT);
  updateDebris(dt);
  updateDynamite(dt);
  updateSwing(dt);
  updateVillage(dt, frame);
  wreck.update(dt);
  updateWaterMesh(frame % 2 === 0);
  simMs += performance.now() - t0;
  if (DEBUG && frame % 100 === 0) {
    console.log(`DBG frame=${frame} simMs/frame=${(simMs / frame).toFixed(2)} res=${(reservoirVolume() / V0 * 100).toFixed(1)}% destroyed=${destroyed} flow=${breachFlow.toFixed(2)}`);
  }

  // progression + HUD
  TOOLS.forEach((t, n) => {
    if (!unlocked[n] && playerDestroyed >= t.unlock) { unlocked[n] = true; renderTools(); toast(`Unlocked: ${t.name}! (press ${n + 1})`); }
  });
  if (frame % 10 === 0) {
    const pct = Math.max(0, Math.min(100, (reservoirVolume() / V0) * 100));
    ui.blocks.textContent = destroyed;
    ui.mine.textContent = playerDestroyed;
    ui.houses.textContent = buildingsTotal - housesLost;
    ui.res.textContent = pct.toFixed(0) + '%';
    ui.resbar.style.width = pct + '%';
    if (!won && pct < 15) {
      won = true;
      const m = Math.floor(elapsed / 60), s = Math.floor(elapsed % 60).toString().padStart(2, '0');
      ui.banner.innerHTML = `The dam has fallen!<small>Reservoir drained in ${m}:${s} · ${destroyed} blocks destroyed · ${housesLost} ${MAP.unit} flooded · press ↻ to play again or pick another map</small>`;
      ui.banner.hidden = false;
      setTimeout(() => { ui.banner.hidden = true; }, 7000);
    }
  }
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) ui.toast.style.opacity = 0; }
  if (rumbleGain) rumbleGain.gain.setTargetAtTime(Math.min(0.5, breachFlow * 0.03), actx.currentTime, 0.3);

  // camera
  controls.update();
  shake *= Math.exp(-dt * 7);
  shakeOff.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(shake);
  camera.position.add(shakeOff);
  renderer.render(scene, camera);
  camera.position.sub(shakeOff);

  requestAnimationFrame(tick);
}
updateWaterMesh(true);
// Debug: ?breach cuts a notch in the dam crest so the water starts flowing right away.
if (location.search.includes('breach')) {
  applyDamage(new THREE.Vector3(0, 9.5, 0.5), 0.5, 9999, new THREE.Vector3(0, 0, 1), 3);
  afterRemoval();
}
// Debug: ?simtest runs ~60 s of simulation synchronously and logs progress (for headless checks).
if (location.search.includes('simtest')) {
  const t0 = performance.now();
  const frames = +new URLSearchParams(location.search).get('simtest') || 3600;
  for (let f = 1; f <= frames; f++) {
    for (let s = 0; s < SUBSTEPS; s++) waterStep(WATER_DT);
    computeVelocities(); erode(SUBSTEPS * WATER_DT); updateDebris(1 / 60);
    if (f % 300 === 0) console.log(`SIM f=${f} ms/f=${((performance.now() - t0) / f).toFixed(2)} res=${(reservoirVolume() / V0 * 100).toFixed(1)}% destroyed=${destroyed} flow=${breachFlow.toFixed(2)} maxD=${Math.max(...D).toFixed(2)}`);
  }
}
tick();

// Expose a few hooks for debugging in the console.
window.dam = { map: MAP.id, camera, controls, village, wreck, applyDamage, afterRemoval, D, G, hp, get destroyed() { return destroyed; } };
