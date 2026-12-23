import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ASSET_LIST, DAMAGE_LEVELS, getAsset, createAsset, createKit, setDamage, eachEffect, resolveParams, changedParams, randomParams } from '../index.js';
import { checkAssets } from '../check.js';
import { createWreckage, KINDS } from '../../wreck.js';
import { MAP_LIST } from '../../maps.js';
import { createScene, GROUNDS } from './scene.js';

// ---------------------------------------------------------------------------
// One page to look at, tune, flood and wreck any asset. People use the panel; agents use
// the URL (?asset=house&damage=3&ui=0) and window.sandbox (see assets/README.md).
// The controls come from the asset's param schema, so new assets need no work here.
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; // as in the game
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color();
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 300);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = 1.55;
const hemi = new THREE.HemisphereLight(), sun = new THREE.DirectionalLight();
sun.position.set(14, 20, 9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 60 });
scene.add(hemi, sun);

const stage = createScene(scene);
const water = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshPhongMaterial({ color: 0x2f7f9c, transparent: true, opacity: 0.6, shininess: 90, depthWrite: false }));
water.visible = false;
scene.add(water);

// --- the asset on display ---------------------------------------------------
let asset = ASSET_LIST[0], params = resolveParams(asset), obj = null, kit = createKit(), spinning = [];
let light = 'village', view = 'corner';
const stale = []; // kits to dispose after the next draw, so that their shader programs live on in the new one

function wire() {
  spinning = [];
  eachEffect(obj, { spin: (part, s) => spinning.push([part, s]) });
}

function rebuild() {
  endRun();
  const old = obj, oldKit = kit;
  kit = createKit(); // fresh materials each time, so dragging a colour doesn't pile them up
  obj = createAsset(asset.id, params, kit);
  scene.add(obj);
  if (old) { scene.remove(old); old.traverse((m) => { if (m.isMesh) m.geometry.dispose(); }); }
  stale.push(oldKit);
  wire();
  showInfo();
  fitStage();
}

// The box of the undamaged asset: the scenery and the cameras hold still while flicking through the levels.
let intact = { key: '', box: null };
function intactBox() {
  const p = { ...params, damage: 0 }, key = asset.id + JSON.stringify(p);
  if (intact.key !== key) {
    const o = params.damage ? createAsset(asset.id, p, kit) : obj;
    intact = { key, box: new THREE.Box3().setFromObject(o) };
    if (o !== obj) o.traverse((m) => { if (m.isMesh) m.geometry.dispose(); });
  }
  return intact.box;
}
// How far back a standard view stands to take in the whole box.
const viewDistance = (box) => (1.1 * box.getSize(new THREE.Vector3()).length()) / 2 / Math.sin((camera.fov / 2) * (Math.PI / 180)) / Math.min(1, camera.aspect);
function fitStage() { const box = intactBox(); stage.fit(box, viewDistance(box)); }

function stats() {
  const s = new THREE.Vector3(), box = new THREE.Box3().setFromObject(obj, true);
  let meshes = 0, triangles = 0;
  obj.traverse((m) => { if (m.isMesh) { meshes++; const g = m.geometry; triangles += (g.index ?? g.attributes.position).count / 3; } });
  box.getSize(s);
  return { width: +s.x.toFixed(2), height: +box.max.y.toFixed(2), depth: +s.z.toFixed(2), meshes, triangles, damage: obj.userData.asset.params.damage };
}
function showInfo() {
  const s = stats();
  $('info').textContent = `${s.width} × ${s.depth} m, ${s.height} m high · ${s.meshes} meshes · ${s.triangles} triangles`;
}

// --- wrecking: the game's own wreckage system, in a uniform current along +z or on dry ground -----
const CELL = 0.5; // metres per cell of the water's grid
const DESTROY_TIME = 12; // seconds from intact to collapse without water
let run = null; // the flood or dry destruction going on; its remains stay until the next rebuild
function endRun() {
  if (!run) return;
  scene.remove(run.world);
  run.world.traverse((m) => { if (m.isMesh) m.geometry.dispose(); });
  run = null;
  water.visible = false;
  showRun();
}
function showRun() { $('destroy').textContent = run?.dry ? 'Rebuild' : 'Destroy gradually'; }
function startFlood(depth, speed) { startRun({ depth, speed }); }
function startDestroy(seconds = DESTROY_TIME) {
  if (!(seconds > 0)) throw new Error(`Seconds has to be above 0, got ${seconds}`);
  if (params.damage === DAMAGE_LEVELS.length - 1) update({ damage: 0 }); // nothing left to destroy: start over
  startRun({ strain: 1 / seconds });
}
function startRun({ depth = 0, speed = 0, strain = 0 }) {
  rebuild();
  showLevel(params.damage);
  const size = Math.min(64, stage.size), N = size / CELL; // wreckage that floats out of this square is gone
  const world = new THREE.Group(), D = new Float32Array(N * N), G = new Float32Array(N * N), VX = new Float32Array(N * N), VZ = new Float32Array(N * N);
  for (let c = 0; c < N * N; c++) G[c] = stage.groundAt(((c % N) + 0.5) * CELL - size / 2, (Math.floor(c / N) + 0.5) * CELL - size / 2);
  water.scale.set(stage.size, 1, stage.size);
  scene.add(world);
  world.add(obj);
  const cellAt = (x, z) => { const i = Math.floor((x + size / 2) / CELL), j = Math.floor((z + size / 2) / CELL); return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i; };
  const wreck = createWreckage({ scene: world, groundAt: stage.groundAt, cellAt, D, G, VX, VZ });
  const { kind, colors, density, shatter } = obj.userData.flood;
  const thing = { kind, x: 0, z: 0, obj, alive: params.damage < 4, colors: colors.map((c) => new THREE.Color(c)), density, shatter, strain };
  thing.rebuild = (level) => { const old = setDamage(obj, level, kit); wire(); showLevel(level); showInfo(); return old; };
  wreck.add(thing, KINDS[kind]);
  run = { world, wreck, thing, D, G, VZ, depth, speed, dry: strain > 0, time: 0 };
  showRun();
}

function advance(dt) {
  for (const [part, s] of spinning) part.rotation[s.axis] += dt * s.speed;
  if (!run) return;
  run.time += dt;
  if (!run.dry) {
    const rise = Math.min(1, run.time / 1.5);
    const { D, G, VZ } = run, level = run.depth * rise; // water level above the height at the origin
    for (let c = 0; c < D.length; c++) {
      D[c] = Math.max(0, level - G[c]);
      VZ[c] = D[c] > 0 ? run.speed * rise : 0;
    }
    water.visible = true;
    water.position.y = Math.max(0.01, level);
  }
  run.wreck.update(dt);
}

// --- camera and light -------------------------------------------------------
const VIEWS = { corner: [1, 0.65, 1], front: [1, 0.15, 0], back: [-1, 0.15, 0], end: [0, 0.15, 1], top: [0.001, 1, 0] };
function setView(name) {
  if (!VIEWS[name]) throw new Error(`No view "${name}". Views: ${Object.keys(VIEWS).join(', ')}`);
  view = $('view').value = name;
  const box = intactBox(), c = box.getCenter(new THREE.Vector3());
  controls.target.set(c.x, Math.max(0.2, (Math.max(0, box.min.y) + box.max.y) / 2), c.z);
  camera.position.copy(controls.target).addScaledVector(new THREE.Vector3(...VIEWS[name]).normalize(), viewDistance(box));
  camera.position.y += Math.max(0, stage.groundAt(camera.position.x, camera.position.z)); // up with the hill it stands on
  controls.update();
}

function setGround(name) {
  stage.set(name);
  $('ground').value = name;
}

function setLight(id) {
  const map = MAP_LIST.find((m) => m.id === id);
  if (!map) throw new Error(`No light "${id}". Lights: ${MAP_LIST.map((m) => m.id).join(', ')}`);
  light = $('light').value = id;
  scene.background.set(map.sky);
  stage.light(map);
  hemi.color.set(map.hemi[0]); hemi.groundColor.set(map.hemi[1]); hemi.intensity = map.hemi[2];
  sun.color.set(map.sun[0]); sun.intensity = map.sun[1];
}

// --- panel ------------------------------------------------------------------
const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);
const label = (key) => key.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const inputs = {}; // param -> function that shows a value
function attempt(fn) { try { fn(); $('error').hidden = true; } catch (e) { $('error').textContent = e.message; $('error').hidden = false; } }

function showLevel(level) {
  $('levelname').textContent = DAMAGE_LEVELS[level];
  [...$('levels').children].forEach((b, n) => { b.classList.toggle('on', n === level); b.setAttribute('aria-pressed', n === level); });
}

function buildPanel() {
  $('asset').value = asset.id;
  $('presets').replaceChildren(...Object.entries(asset.presets ?? {}).map(([name, p]) => el('button', { textContent: name, onclick: () => replace({ ...p, damage: params.damage, damageSeed: params.damageSeed }) })));
  for (const k of Object.keys(inputs)) delete inputs[k];
  $('params').replaceChildren(...Object.entries(asset.params).filter(([key]) => key !== 'damage').map(([key, s]) => {
    const row = el('div', { className: 'param', title: s.hint ?? '' }), id = `p-${key}`;
    row.append(el('label', { textContent: label(key), htmlFor: id }));
    const change = (v) => attempt(() => update({ [key]: v }));
    if (s.type === 'number' || s.type === 'int') {
      const range = el('input', { type: 'range', id, min: s.min, max: s.max, step: s.step, oninput: () => change(+range.value) });
      const box = el('input', { type: 'number', min: s.min, max: s.max, step: s.step, ariaLabel: label(key), onchange: () => change(box.value) });
      row.append(range, box);
      inputs[key] = (v) => { range.value = v; box.value = +v.toFixed(3); };
    } else if (s.type === 'bool') {
      const box = el('input', { type: 'checkbox', id, onchange: () => change(box.checked) });
      row.append(box);
      inputs[key] = (v) => { box.checked = v; };
    } else if (s.type === 'color') {
      const box = el('input', { type: 'color', id, oninput: () => change(box.value) });
      row.append(box);
      inputs[key] = (v) => { box.value = v; };
    } else {
      const box = el('select', { id, onchange: () => change(box.value) });
      box.append(...s.options.map((o) => el('option', { textContent: o, value: o })));
      row.append(box);
      inputs[key] = (v) => { box.value = v; };
    }
    return row;
  }));
}

let urlTimer = 0;
function link() {
  const q = new URLSearchParams({ asset: asset.id });
  for (const [k, v] of Object.entries(changedParams(asset, params))) q.set(k, typeof v === 'string' ? v.replace('#', '') : typeof v === 'number' ? +v.toFixed(4) : v);
  if (light !== 'village') q.set('light', light);
  if (stage.name !== 'meadow') q.set('ground', stage.name);
  if (view !== 'corner') q.set('view', view);
  return `${location.origin}${location.pathname}?${q}`;
}
function refresh() {
  for (const [key, show] of Object.entries(inputs)) show(params[key]);
  showLevel(params.damage);
  rebuild();
  clearTimeout(urlTimer); // browsers limit how often the address may change
  urlTimer = setTimeout(() => history.replaceState(null, '', link() + (document.body.classList.contains('bare') ? '&ui=0' : '')), 250);
}
function replace(next) { params = resolveParams(asset, next); refresh(); }
function update(some) { replace({ ...params, ...some }); }
function load(id, next = {}) { const a = getAsset(id), p = resolveParams(a, next); asset = a; params = p; buildPanel(); refresh(); setView(view); }

// The line that puts this very variant on a map (see build(k) in maps.js).
function code() {
  const p = Object.entries(changedParams(asset, params)).map(([k, v]) => `${k}: ${typeof v === 'string' ? `'${v}'` : typeof v === 'number' ? +v.toFixed(4) : v}`);
  return `k.spawn('${asset.id}', {${p.length ? ` ${p.join(', ')} ` : ''}}, x, z);`;
}
async function copy(button, text) {
  const was = button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; } catch { button.textContent = 'Copy blocked'; console.log(text); }
  setTimeout(() => { button.textContent = was; }, 1200);
}

$('asset').append(...ASSET_LIST.map((a) => el('option', { value: a.id, textContent: a.name })));
$('levels').append(...DAMAGE_LEVELS.map((name, n) => el('button', { textContent: n, title: name, ariaLabel: `${n} ${name}`, onclick: () => update({ damage: n }) })));
$('light').append(...MAP_LIST.map((m) => el('option', { value: m.id, textContent: `${m.short} light` })));
$('ground').append(...GROUNDS.map((g) => el('option', { value: g, textContent: `${label(g)} ground` })));
$('view').append(...Object.keys(VIEWS).map((v) => el('option', { value: v, textContent: `${label(v)} view` })));
$('asset').onchange = () => load($('asset').value, { damage: params.damage, damageSeed: params.damageSeed });
$('light').onchange = () => { setLight($('light').value); refresh(); };
$('ground').onchange = () => { setGround($('ground').value); refresh(); setView(view); };
$('view').onchange = () => { setView($('view').value); refresh(); };
$('random').onclick = () => update(randomParams(asset, Math.floor(Math.random() * 1e6)));
$('defaults').onclick = () => replace({});
$('code').onclick = () => copy($('code'), code());
$('link').onclick = () => copy($('link'), link());
$('destroy').onclick = () => (run?.dry ? refresh() : startDestroy());
$('flood').onclick = () => startFlood(+$('depth').value, +$('speed').value);
$('stop').onclick = () => refresh();
for (const id of ['depth', 'speed']) {
  const show = () => { $(id + 'v').textContent = (+$(id).value).toFixed(1) + (id === 'depth' ? ' m' : ' m/s'); if (run && !run.dry) run[id] = +$(id).value; };
  $(id).oninput = show; show();
}

// --- loop -------------------------------------------------------------------
function resize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  // Keep the asset in the part of the window the panel leaves free.
  const bare = document.body.classList.contains('bare'), small = window.innerWidth <= 640;
  camera.setViewOffset(window.innerWidth, window.innerHeight, bare || small ? 0 : -150, !bare && small ? window.innerHeight * 0.22 : 0, window.innerWidth, window.innerHeight);
  if (obj) fitStage(); // a narrower window stands the cameras further back
}
window.addEventListener('resize', resize);
const clock = new THREE.Clock();
function draw() { controls.update(); stage.frame(camera.position.distanceTo(controls.target)); renderer.render(scene, camera); stale.splice(0).forEach((k) => k.dispose()); }
function tick() { advance(Math.min(clock.getDelta(), 1 / 30)); draw(); requestAnimationFrame(tick); }

// --- API for agents and the console -----------------------------------------
window.sandbox = {
  list: () => ASSET_LIST.map((a) => ({ id: a.id, name: a.name, presets: Object.keys(a.presets ?? {}) })),
  describe: (id = asset.id) => { const a = getAsset(id); return { id: a.id, name: a.name, params: a.params, presets: a.presets ?? {} }; },
  load: (id, p) => { load(id, p); return { ...params }; },          // show an asset; params left out get their defaults
  set: (p) => { update(p); return { ...params }; },                  // change some params, keep the rest
  get: () => ({ asset: asset.id, params: { ...params } }),
  preset: (name) => { const p = asset.presets?.[name]; if (!p) throw new Error(`${asset.id} has no preset "${name}"`); replace(p); return { ...params }; },
  randomize: (seed = 1) => { update(randomParams(asset, seed)); return { ...params }; },
  stats, code, link,
  view: setView, light: setLight,
  ground: (name) => { setGround(name); refresh(); setView(view); },
  flood: ({ depth = 0.8, speed = 1.6 } = {}) => startFlood(depth, speed),
  destroy: ({ seconds } = {}) => startDestroy(seconds),               // the same without water, bit by bit
  // Run time forward at once, without waiting for frames (hidden tabs don't get any).
  step: (seconds = 1) => { for (let t = 0; t < seconds; t += 1 / 60) advance(1 / 60); draw(); return run && { time: +run.time.toFixed(2), level: run.thing.level, stress: +run.thing.stress.toFixed(2), standing: run.thing.alive, pieces: run.wreck.pieces }; },
  rebuild: refresh,
  snapshot: () => { draw(); return renderer.domElement.toDataURL('image/png'); },
  check: (...ids) => checkAssets(ids.length ? ids : undefined),       // [] means all is well
};

const q = Object.fromEntries(new URLSearchParams(location.search));
const { asset: id = ASSET_LIST[0].id, ui = '1', light: l = 'village', ground: g = 'meadow', view: v = 'corner', ...given } = q;
document.body.classList.toggle('bare', ui === '0');
resize();
setLight('village'); // stays if the address names a light that does not exist
load(ASSET_LIST[0].id);
// Whatever is wrong with the address is listed together; the rest of it still applies.
const problems = [() => setLight(l), () => setGround(g), () => { load(id, given); setView(v); }].flatMap((fn) => { try { fn(); return []; } catch (e) { return [e.message]; } });
if (problems.length) { $('error').textContent = problems.join('. '); $('error').hidden = false; }
tick();
