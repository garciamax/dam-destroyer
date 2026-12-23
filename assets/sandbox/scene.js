import * as THREE from 'three';
import { mulberry32 } from '../params.js';
import { smoothstep } from '../../maps.js';

// ---------------------------------------------------------------------------
// The stage around the asset: ground, props, sky and haze, in the look of the
// game's maps. The height at the origin is 0. Props sit on fixed seeded spots and
// are only shown or hidden as the asset grows, so nothing jumps while a slider is
// dragged. `flat` is a bare square with a metre grid, for measuring.
// ---------------------------------------------------------------------------
export const GROUNDS = ['meadow', 'slope', 'yard', 'flat'];
const FLAT = 32, FAR = 200; // metres: side of the flat square, and how far the other grounds reach each way

// The game's terrain colours (sRGB), a little calmer so that the building stands out.
const C = {
  grass: [0.38, 0.54, 0.27], lush: [0.31, 0.48, 0.23], dry: [0.51, 0.57, 0.30], rock: [0.53, 0.51, 0.46], forest: [0.29, 0.43, 0.25],
  dirt: [0.63, 0.52, 0.36], yard: [0.58, 0.58, 0.56], joint: [0.43, 0.43, 0.42], asphalt: [0.29, 0.29, 0.31], line: [0.66, 0.62, 0.46],
  kerb: [0.70, 0.69, 0.66], scrub: [0.45, 0.50, 0.31],
};
const rgb = (c, f = 1) => new THREE.Color().setRGB(c[0] * f, c[1] * f, c[2] * f, THREE.SRGBColorSpace);
const TINT = Object.fromEntries(Object.entries(C).map(([name, c]) => [name, rgb(c)])); // ready-made, for painting the terrain
const WOOD = new THREE.Color(0x8a5c36), DARK = new THREE.Color(0x5e432c), IRON = new THREE.Color(0x474c52), LAMP = new THREE.Color(0xf1e2ae);
const DRUMS = [0x3f6f8f, 0x9a4a3a, 0x5d7a52, 0x8b8d8f].map((c) => new THREE.Color(c));
const FLOWERS = [0xf4f1e4, 0xf0c945, 0xd9705c, 0xa98fd0].map((c) => new THREE.Color(c));

// Prop shapes as bare triangle lists; a whole layout is written into one mesh.
const shape = (geo) => (geo.index ? geo.toNonIndexed() : geo).attributes.position.array;
const BOX = shape(new THREE.BoxGeometry(1, 1, 1));
const DRUM = shape(new THREE.CylinderGeometry(0.5, 0.5, 1, 9));
const TRUNK = shape(new THREE.CylinderGeometry(0.07, 0.1, 1, 6));
const PINE = shape(new THREE.ConeGeometry(0.55, 1.6, 7));
const CROWN = shape(new THREE.IcosahedronGeometry(0.6, 0));
const ROCK = shape(new THREE.DodecahedronGeometry(0.5, 0));
const HEAD = shape(new THREE.OctahedronGeometry(0.5, 0));
const BLADES = new Float32Array([0, 1, 2].flatMap((i) => { // three blades of grass, seen from both sides
  const a = i * 2.1, c = Math.cos(a) * 0.04, s = Math.sin(a) * 0.04, tip = [c * 3, 1 - i * 0.2, s * 3];
  const l = [c - s * 0.6, 0, s + c * 0.6], r = [c + s * 0.6, 0, s - c * 0.6];
  return [...l, ...r, ...tip, ...r, ...l, ...tip];
}));

// Triangles of many colours collected into one geometry.
function batch(material) {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material), v = new THREE.Vector3(), m = new THREE.Matrix4();
  const q = new THREE.Quaternion(), e = new THREE.Euler(), at = new THREE.Vector3(), size = new THREE.Vector3();
  let pos = [], col = [];
  const vertex = (c, x, y, z) => { pos.push(x, y, z); col.push(c.r, c.g, c.b); };
  return {
    mesh,
    // A shape scaled to sx, sy, sz, turned, and centred on x, y, z.
    put(s, c, x, y, z, sx, sy = sx, sz = sx, turn = 0, tip = 0) {
      m.compose(at.set(x, y, z), q.setFromEuler(e.set(tip, turn, tip * 0.7)), size.set(sx, sy, sz));
      for (let i = 0; i < s.length; i += 3) { v.fromArray(s, i).applyMatrix4(m); vertex(c, v.x, v.y, v.z); }
    },
    // A flat four-cornered patch, corners anticlockwise seen from above.
    quad(c, a, b, d, f) { for (const p of [a, b, d, a, d, f]) vertex(c, ...p); },
    done() {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.computeVertexNormals();
      mesh.geometry.dispose();
      mesh.geometry = geo;
      pos = []; col = [];
    },
  };
}

// Fixed spots, one in each cell of a jittered grid out to `half`, each with its own random numbers.
function spots(seed, half, step, keep) {
  const r = mulberry32(seed), out = [];
  for (let i = -half; i < half; i += step) for (let j = -half; j < half; j += step) {
    const s = { x: i + r() * step, z: j + r() * step, a: r(), b: r(), c: r() };
    if (keep(s)) out.push(s);
  }
  return out;
}
// Soft blotches, about -1..1, for colour and for where things grow.
const blotch = (x, z) => (Math.sin(x * 0.53 + z * 0.29) + Math.sin(x * 0.21 - z * 0.47 + 2) + Math.sin(x * 1.13 + z * 0.83 + 4) * 0.5) / 2.2;
const outcrop = (x, z) => blotch(x * 1.8 + 9, z * 1.8); // where rock shows through on the slope
// Trees stand in groups, thinly near the asset and thicker towards the horizon.
const TREES = [
  ...spots(11, 33, 3, (s) => s.a < 0.2 + 0.3 * blotch(s.x * 0.4, s.z * 0.4)),
  ...spots(12, 90, 4.5, (s) => Math.max(Math.abs(s.x), Math.abs(s.z)) > 33 && s.a < 0.3 + 0.5 * blotch(s.x * 0.2, s.z * 0.2)),
  // a few close by, so that small assets get company
  { x: -3.6, z: -3.4, a: 0.1, b: 0.2, c: 0.5 }, { x: -1.2, z: -4.8, a: 0.1, b: 0.8, c: 0.2 }, { x: -4.6, z: 3.2, a: 0.1, b: 0.7, c: 0.8 },
];
const BUSHES = [...spots(13, 24, 3.2, (s) => s.a < 0.17), { x: -1.8, z: -2.2, a: 0, b: 0.3, c: 0.6 }, { x: 2.6, z: -2.4, a: 0, b: 0.6, c: 0.3 }];
const ROCKS = spots(14, 30, 2.8, (s) => s.a < 0.16);
const STONES = spots(19, 30, 1.3, (s) => outcrop(s.x, s.z) > 0.6 && s.a < 0.6);
const TUFTS = spots(15, 18, 0.75, (s) => s.a < 0.34 + 0.4 * blotch(s.x, s.z));
const CLUMPS = spots(16, 16, 2.4, (s) => s.a < 0.3);
const STACKS = [...spots(17, 26, 4, (s) => s.a < 0.3), { x: -2.4, z: -2.2, a: 0, b: 0.1, c: 0.4 }, { x: 0.6, z: -3, a: 0, b: 0.5, c: 0.7 }];
const WEEDS = spots(18, 20, 2, (s) => s.a < 0.2);
const LAMPS = [{ x: -3.2, z: -3.6 }, { x: 7, z: -8 }, { x: -11, z: 8 }, { x: -13, z: -11 }, { x: 14, z: -17 }];

export function createScene(scene) {
  const solid = (extra) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, ...extra });

  // --- the flat square ---
  const square = new THREE.Mesh(new THREE.PlaneGeometry(FLAT, FLAT).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x5f8046, roughness: 1 }));
  square.receiveShadow = true;
  const grid = new THREE.GridHelper(FLAT, FLAT, 0x2c3a22, 0x4b6638);
  grid.position.y = 0.004;

  // --- terrain: half-metre cells around the asset, growing towards the horizon ---
  const axis = [0];
  for (let x = 0, step = 0.5; x < FAR; x += step) { if (x >= 18) step *= 1.25; axis.push(x + step); }
  axis.unshift(...axis.slice(1).map((x) => -x).reverse());
  const N = axis.length, heights = new Float32Array(N * N);
  const geo = new THREE.BufferGeometry(), index = [];
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * N * 3), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * N * 3), 3));
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const a = j * N + i, b = a + 1, c = a + N;
    index.push(a, c, b, b, c, c + 1);
  }
  geo.setIndex(index);
  const terrain = new THREE.Mesh(geo, solid());
  terrain.receiveShadow = true;

  const props = batch(solid()), cover = batch(solid({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
  props.mesh.castShadow = props.mesh.receiveShadow = cover.mesh.receiveShadow = true;

  // --- sky: hazy at the horizon, deeper overhead, always around the camera ---
  const dome = new THREE.SphereGeometry(180, 16, 24);
  dome.setAttribute('color', new THREE.BufferAttribute(new Float32Array(dome.attributes.position.count * 3), 3));
  const sky = new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false }));
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  sky.onBeforeRender = (r, s, camera) => sky.matrixWorld.setPosition(camera.position);
  const haze = new THREE.Fog(0, 1, 2);
  scene.add(square, grid, terrain, props.mesh, cover.mesh, sky);

  let ground = 'meadow', foot = null, reach = 10, built = '';

  // --- heights ---
  const gap = (x, z) => Math.hypot(Math.max(foot.x0 - x, 0, x - foot.x1), Math.max(foot.z0 - z, 0, z - foot.z1));
  function height(x, z) {
    const hills = smoothstep(55, 130, Math.hypot(x, z)) * (9 + 5 * Math.sin(x * 0.055 + 1) * Math.sin(z * 0.047 + 2) + 2 * Math.sin(x * 0.13 - z * 0.11));
    if (ground === 'yard') return hills;
    const roll = 0.22 * Math.sin(x * 0.31 + z * 0.17) + 0.14 * Math.sin(x * 0.13 - z * 0.41 + 1.7) + 0.04 * Math.sin(x * 0.9 + z * 0.7);
    const d = Math.max(0, gap(x, z) - 0.6); // level under and right around the asset
    if (ground === 'meadow') return roll * smoothstep(0, 2.5, d) + hills;
    // A valley side dropping towards +x, cut and filled into a terrace that no wall floats over.
    const side = -4.8 * Math.tanh(x / 16) + 0.7 * roll, terrace = Math.max(-0.15, Math.min(0.12, side));
    return terrace + (side - terrace) * smoothstep(0, 2.2, d) + hills;
  }
  // The terrain mesh's own surface, so that whatever lies on it neither sinks nor floats.
  function cell(v) {
    let lo = 0, hi = N - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (axis[mid] > v) hi = mid; else lo = mid; }
    return [lo, Math.max(0, Math.min(1, (v - axis[lo]) / (axis[hi] - axis[lo])))];
  }
  function groundAt(x, z) {
    if (ground === 'flat') return 0;
    const [i, u] = cell(x), [j, w] = cell(z), a = j * N + i;
    const h00 = heights[a], h10 = heights[a + 1], h01 = heights[a + N], h11 = heights[a + N + 1];
    return u + w <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * w : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - w);
  }

  const tint = new THREE.Color();
  function paint(x, z) {
    const n = blotch(x, z), r = Math.hypot(x, z);
    if (ground === 'yard') {
      if (r < 27) tint.copy(TINT.joint); else tint.copy(TINT.yard).multiplyScalar(0.94).lerp(TINT.scrub, smoothstep(36, 60, r));
    } else {
      tint.copy(TINT.grass).lerp(n > 0 ? TINT.dry : TINT.lush, Math.min(1, Math.abs(n) * 1.3));
      if (ground === 'slope') tint.lerp(TINT.rock, smoothstep(0.4, 0.75, outcrop(x, z)) * smoothstep(0.3, 1.5, gap(x, z)) * 0.7);
      tint.lerp(TINT.forest, smoothstep(30, 75, r) * 0.7);
    }
    return tint.multiplyScalar(0.94 + 0.12 * ((Math.abs(Math.sin(x * 12.9898 + z * 78.233)) * 43758.5453) % 1));
  }

  function shapeTerrain() {
    const pos = geo.attributes.position, col = geo.attributes.color;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const c = j * N + i, x = axis[i], z = axis[j];
      heights[c] = height(x, z);
      pos.setXYZ(c, x, heights[c], z);
      paint(x, z);
      col.setXYZ(c, tint.r, tint.g, tint.b);
    }
    pos.needsUpdate = col.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  }

  // --- what stands on it ---
  // Whether something of radius r would stand between one of the standard cameras and the asset.
  function hides(x, z, r) {
    const hx = (foot.x1 - foot.x0) / 2, hz = (foot.z1 - foot.z0) / 2, dx = x - foot.x0 - hx, dz = z - foot.z0 - hz;
    const inLine = (along, across, half) => along > 0 && along < reach + r && Math.abs(across) < half + r + 0.6 + along * 0.12;
    return inLine(dx, dz, hz) || inLine(-dx, dz, hz) || inLine(dz, dx, hx) || inLine((dx + dz) * Math.SQRT1_2, (dx - dz) * Math.SQRT1_2, (hx + hz) * Math.SQRT1_2); // front, back, end, corner
  }
  // Clear of the asset by `room`, and out of the cameras' way if it is big enough to matter.
  const free = (s, room, r = 0) => gap(s.x, s.z) > room + r && !(r && hides(s.x, s.z, r));

  function tree(s, scale) {
    const pine = s.b < 0.5, y = groundAt(s.x, s.z), col = new THREE.Color();
    if (pine) col.setHSL(0.34 + s.c * 0.05, 0.36, 0.23 + s.b * 0.12, THREE.SRGBColorSpace);
    else col.setHSL(0.22 + s.c * 0.09, 0.42, 0.34 + (s.b - 0.5) * 0.14, THREE.SRGBColorSpace);
    props.put(TRUNK, WOOD, s.x, y + 0.45 * scale, s.z, scale, scale * 0.9, scale);
    if (pine) props.put(PINE, col, s.x, y + 1.4 * scale, s.z, scale, scale, scale, s.c * 6);
    else props.put(CROWN, col, s.x, y + 1.15 * scale, s.z, scale, scale * (0.9 + s.c * 0.3), scale, s.c * 6);
  }

  function rock(s, size) {
    props.put(ROCK, rgb(C.rock, 0.88 + s.c * 0.26), s.x, groundAt(s.x, s.z) + size * 0.12, s.z, size * (1 + s.b * 0.5), size * 0.7, size, s.c * 6, s.b * 0.6);
  }

  function tuft(x, z, h, turn, col) { cover.put(BLADES, col, x, groundAt(x, z) - 0.01, z, h * 1.3, h, h * 1.3, turn); }

  // A post-and-rail fence behind the plot, on the far side from the corner view.
  function fence(z, x0, x1) {
    for (let x = x0; x <= x1; x++) {
      const y = groundAt(x, z);
      props.put(BOX, DARK, x, y + 0.22, z, 0.09, 0.62, 0.09);
      if (x === x1) continue;
      const rise = groundAt(x + 1, z) - y, len = Math.hypot(1, rise);
      for (const at of [0.2, 0.4]) { // rails lean with the ground
        const a = [x, y + at, z + 0.02], b = [x + 1, y + rise + at, z + 0.02], up = 0.07 * len;
        cover.quad(WOOD, a, b, [b[0], b[1] + up, b[2]], [a[0], a[1] + up, a[2]]);
        cover.quad(WOOD, [b[0], b[1], z - 0.02], [a[0], a[1], z - 0.02], [a[0], a[1] + up, z - 0.02], [b[0], b[1] + up, z - 0.02]);
        cover.quad(WOOD, [a[0], a[1] + up, z + 0.02], [b[0], b[1] + up, z + 0.02], [b[0], b[1] + up, z - 0.02], [a[0], a[1] + up, z - 0.02]);
      }
    }
  }

  // A trodden path from the front door, starting under the building and winding away along +x.
  function path(from) {
    const lay = (x, z) => [x, groundAt(x, z) + 0.02, z], col = rgb(C.dirt);
    const edge = (x) => {
      const s = x - from, mid = smoothstep(1, 7, s) * (1.3 * Math.sin(s * 0.23) + 0.5 * Math.sin(s * 0.57));
      const half = 0.34 + 0.05 * Math.sin(x * 4.3) + 0.03 * Math.sin(x * 9.1);
      return [lay(x, mid + half), lay(x, mid - half)];
    };
    for (let x = from, last = edge(from), n = 0; x < 45; x += 0.5, n++) {
      const next = edge(x + 0.5);
      cover.quad(col.clone().multiplyScalar(0.93 + 0.12 * ((n * 0.618) % 1)), last[0], next[0], next[1], last[1]);
      last = next;
    }
  }

  function meadow(slope) {
    const front = foot.x1, fz = Math.floor(foot.z0 - 1.6), fx0 = Math.floor(foot.x0 - 2), fx1 = Math.ceil(front + 2);
    const onFence = (s) => !slope && Math.abs(s.z - fz) < 0.8 && s.x > fx0 - 0.8 && s.x < fx1 + 0.8;
    const onPath = (s) => !slope && s.x > 0 && Math.abs(s.z) < 0.7 + smoothstep(1, 7, s.x - front) * 1.9;
    for (const s of TREES) {
      const scale = 0.75 + s.c * 0.55;
      if (!onFence(s) && !onPath(s) && free(s, 1, 0.65 * scale)) tree(s, scale);
    }
    for (const s of BUSHES) {
      const size = 0.45 + s.c * 0.35;
      if (onFence(s) || onPath(s) || !free(s, 0.5, size * 0.6)) continue;
      const y = groundAt(s.x, s.z), col = new THREE.Color().setHSL(0.25 + s.b * 0.07, 0.4, 0.27 + s.c * 0.08, THREE.SRGBColorSpace);
      props.put(CROWN, col, s.x, y + size * 0.3, s.z, size, size * 0.75, size, s.c * 6);
      props.put(CROWN, col, s.x + size * 0.5, y + size * 0.18, s.z + (s.b - 0.5) * size, size * 0.6, size * 0.5, size * 0.6, s.b * 6);
    }
    for (const s of ROCKS) {
      const size = (slope ? 0.35 : 0.2) + s.c * (slope ? 0.8 : 0.45);
      if (!onPath(s) && !onFence(s) && free(s, 0.5, size * 0.7)) rock(s, size);
    }
    for (const s of slope ? STONES : []) if (free(s, 0.5, 0.2)) rock(s, 0.18 + s.c * 0.3);
    for (const s of TUFTS) {
      if (free(s, 0.25) && !onPath(s)) tuft(s.x, s.z, 0.1 + s.c * 0.11, s.b * 6, rgb(s.b < 0.5 ? C.lush : C.dry, 1.02));
    }
    for (const s of CLUMPS) {
      for (let n = 0; n < 7; n++) {
        const x = s.x + Math.sin(n * 2.4 + s.b * 6) * (0.1 + n * 0.07), z = s.z + Math.cos(n * 2.4 + s.b * 6) * (0.1 + n * 0.07);
        if (!free({ x, z }, 0.3) || onPath({ x, z })) continue;
        tuft(x, z, 0.1, n, rgb(C.lush));
        cover.put(HEAD, FLOWERS[Math.floor(s.c * FLOWERS.length)], x, groundAt(x, z) + 0.11, z, 0.07, 0.05, 0.07, n);
      }
    }
    if (!slope) { path(Math.max(0, front - 1.5)); fence(fz, fx0, fx1); }
  }

  // Concrete slabs, a road behind the plot, and what gets left standing around a works.
  function yard() {
    const road = Math.floor(foot.z0 - 2) - 3.2, wide = 3.2;
    const rect = (c, x0, x1, z0, z1, y) => cover.quad(c, [x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]);
    for (let x = -28; x < 28; x += 2) for (let z = -28; z < 28; z += 2) {
      const col = rgb(C.yard, 0.95 + 0.09 * blotch(x * 1.7, z * 2.3));
      // cut short where the road runs
      if (z < road) rect(col, x + 0.02, x + 1.98, z + 0.02, Math.min(z + 1.98, road - 0.15), 0.006);
      if (z + 2 > road + wide) rect(col, x + 0.02, x + 1.98, Math.max(z + 0.02, road + wide + 0.15), z + 1.98, 0.006);
    }
    rect(rgb(C.asphalt), -90, 90, road, road + wide, 0.01);
    for (let x = -60; x < 60; x += 2.4) rect(rgb(C.line, 0.9 + 0.1 * blotch(x, 1)), x, x + 1.3, road + wide / 2 - 0.05, road + wide / 2 + 0.05, 0.014);
    for (const z of [road - 0.15, road + wide]) for (let x = -30; x < 30; x += 1) props.put(BOX, rgb(C.kerb, 0.95 + 0.08 * blotch(x * 3, z)), x + 0.5, 0.03, z + 0.075, 0.97, 0.08, 0.15);
    const offRoad = (s, r) => s.z + r < road - 0.4 || s.z - r > road + wide + 0.4;

    for (const s of STACKS) {
      if (!offRoad(s, 0.8) || !free(s, 0.5, 0.75)) continue;
      const turn = (s.c - 0.5) * 1.2, ax = Math.cos(turn), az = -Math.sin(turn);
      const place = (u, v) => [s.x + u * ax - v * az, s.z + u * az + v * ax];
      if (s.b < 0.35) { // crates
        for (const [u, y, size] of [[0, 0.3, 0.6], [0.66, 0.25, 0.5], [0.1, 0.83, 0.46]]) {
          if (y > 0.5 && s.c < 0.4) continue;
          const [x, z] = place(u, 0);
          props.put(BOX, WOOD, x, y, z, size, size, size, turn);
          for (const side of [-1, 1]) props.put(BOX, DARK, x, y + side * size * 0.4, z, size + 0.03, size * 0.12, size + 0.03, turn);
        }
      } else if (s.b < 0.7) { // barrels
        const col = DRUMS[Math.floor(s.c * DRUMS.length)];
        for (const [u, v] of [[0, 0], [0.46, 0.05], [0.2, 0.44]]) {
          const [x, z] = place(u, v);
          props.put(DRUM, col, x, 0.31, z, 0.42, 0.62, 0.42);
          for (const y of [0.14, 0.48]) props.put(DRUM, IRON, x, y, z, 0.44, 0.04, 0.44);
        }
      } else { // pallets
        for (let n = 0; n < 2 + s.c * 3; n++) {
          for (let k = -2; k <= 2; k++) { const [x, z] = place(k * 0.18, 0); props.put(BOX, WOOD, x, 0.13 + n * 0.15, z, 0.14, 0.03, 0.8, turn); }
          for (const v of [-0.34, 0, 0.34]) { const [x, z] = place(0, v); props.put(BOX, DARK, x, 0.06 + n * 0.15, z, 0.86, 0.11, 0.09, turn); }
        }
      }
    }
    for (const s of LAMPS) {
      if (!offRoad(s, 0.3) || !free(s, 0.6, 0.3)) continue;
      props.put(DRUM, IRON, s.x, 1.5, s.z, 0.1, 3, 0.1);
      props.put(BOX, IRON, s.x + 0.22, 3, s.z, 0.55, 0.07, 0.07);
      props.put(BOX, IRON, s.x + 0.45, 2.95, s.z, 0.28, 0.09, 0.2);
      props.put(BOX, LAMP, s.x + 0.45, 2.9, s.z, 0.2, 0.03, 0.13);
      props.put(DRUM, IRON, s.x, 0.08, s.z, 0.28, 0.16, 0.28);
    }
    for (const s of WEEDS) { // only in the joints
      const x = Math.round(s.x / 2) * 2;
      if (!offRoad(s, 0.6) || !free({ x, z: s.z }, 0.3)) continue;
      for (let n = 0; n < 2 + s.c * 4; n++) tuft(x, s.z + n * 0.09, 0.05 + ((n * 0.618 + s.b) % 1) * 0.08, n * 2, rgb(C.scrub, 0.95));
    }
    for (const s of TREES) if (Math.hypot(s.x, s.z) > 36 && free(s, 1, 0.8)) tree(s, 0.75 + s.c * 0.55);
  }

  // Lays everything out again, only when the ground or the asset's rounded footprint changes.
  function update() {
    const flat = ground === 'flat';
    square.visible = grid.visible = flat;
    terrain.visible = props.mesh.visible = cover.mesh.visible = sky.visible = !flat;
    scene.fog = flat ? null : haze;
    const key = JSON.stringify([ground, foot, reach]);
    if (flat || !foot || key === built) return;
    built = key;
    shapeTerrain();
    if (ground === 'yard') yard(); else meadow(ground === 'slope');
    props.done();
    cover.done();
  }

  return {
    groundAt,
    get name() { return ground; },
    get size() { return ground === 'flat' ? FLAT : FAR * 2; }, // side of the square that water has to cover
    set(name) {
      if (!GROUNDS.includes(name)) throw new Error(`No ground "${name}". Grounds: ${GROUNDS.join(', ')}`);
      ground = name;
      update();
    },
    // `box` holds the undamaged asset; `distance` is how far the standard cameras stand from it.
    fit(box, distance) {
      const out = (v, round) => round(v * 2) / 2;
      foot = { x0: out(box.min.x, Math.floor), x1: out(box.max.x, Math.ceil), z0: out(box.min.z, Math.floor), z1: out(box.max.z, Math.ceil) };
      reach = Math.ceil(distance / 2) * 2 + 2;
      update();
    },
    // Sky and haze in the colour of a map.
    light(map) {
      haze.color.set(map.sky);
      const top = haze.color.clone().multiply(new THREE.Color(0.5, 0.68, 0.92)), pos = dome.attributes.position, col = dome.attributes.color, c = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        c.copy(haze.color).lerp(top, smoothstep(0.02, 0.45, pos.getY(i) / 180));
        col.setXYZ(i, c.r, c.g, c.b);
      }
      col.needsUpdate = true;
    },
    // The haze starts behind the asset, however far back the camera is.
    frame(distance) { haze.near = distance + 16; haze.far = distance + 100; },
  };
}
