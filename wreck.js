import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';

// ---------------------------------------------------------------------------
// Structural wreckage: how buildings, towers and bridges fail in the flood.
//
// 1. Stress: water depth x speed around a structure's footprint loads it up over
//    time. It leans downstream, shudders, sheds plaster and loose parts (chimneys).
//    Buildings from assets/ also step through their destruction levels on the way:
//    cracked, damaged, ruined. Parts that the next level no longer has fall off.
//    `strain` on a structure is stress per second without any water (the sandbox).
// 2. Collapse: the structure is taken apart into what it is made of. Solid wall
//    blocks become four wall panels that topple from their base edge (the upstream
//    wall caves in first, the others fall outward), roofs and other parts drop as
//    rigid bodies, tall stacks topple and snap. The foundation slab stays behind
//    (for assets: their last level, wall stumps in a heap of rubble).
// 3. Break-up: panels shatter into irregular chunks when they hit the ground, roofs
//    and slabs shatter on a hard landing, cylinders break into drums.
// 4. Afterlife: every piece is a cheap rigid body (gravity, terrain contact with
//    settling, buoyancy by density, drag by the water). Timber floats off with the
//    flood, masonry and concrete sink and only creep along in strong currents.
// ---------------------------------------------------------------------------

const GRAV = 14;
const MAX_TILES = 1600, MAX_OBJECTS = 170, MAX_DUST = 180;
const UP = new THREE.Vector3(0, 1, 0);
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const rnd = (a, b) => a + Math.random() * (b - a);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();
const m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4();
const e1 = new THREE.Euler();
const box1 = new THREE.Box3();
const col1 = new THREE.Color();
const DUST = new THREE.Color(0xb3a58f), SPRAY = new THREE.Color(0xf2f7fb);

// How much water (depth, depth x speed) each kind of object withstands, and how it breaks up.
// Structures build up stress at these loads and then collapse: `shatter` ones are taken apart
// into walls, roof and parts, the others tip over in one piece. `density` (water = 1) is the
// fallback for parts whose material has none: below 1 floats, above sinks.
export const KINDS = {
  building: { depth: 0.4,  flow: 0.9,  shatter: true,  density: 1.8, counts: true },
  tower:    { depth: 0.6,  flow: 1.4,  shatter: true,  density: 2.4 },
  bridge:   { depth: 0.3,  flow: 0.5,  shatter: true,  density: 0.7 },
  small:    { depth: 0.25, flow: 0.45, shatter: false, density: 0.45 },
  tree:     { depth: 0.3,  flow: 0.6,  debris: 4,  size: [0.12, 0.2] },
};
const LEVEL_AT = [0.25, 0.5, 0.78]; // stress at which a building reaches destruction level 1, 2 and 3
const RUIN = 4;                     // the level left behind by a collapse
const FASTEST = 0.5, FLATTENED = 1.3; // most stress per second for those buildings, in a flood and in a wall of water, so every level shows

const densityOf = (m, fallback) => m.userData.density ?? m.material.userData?.density ?? fallback;

// Stretch a geometry to fill exactly [-0.5, 0.5]^3, so an instance scaled by a body's size fills its box.
function unitize(geo) {
  geo.computeBoundingBox();
  const bb = geo.boundingBox, c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3());
  geo.translate(-c.x, -c.y, -c.z);
  geo.scale(1 / s.x, 1 / s.y, 1 / s.z);
  geo.computeVertexNormals();
  return geo;
}

// A broken lump of masonry: a block with chipped corners and the odd corner snapped off.
function rockGeometry() {
  const pts = [];
  for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
    if (pts.length > 2 && Math.random() < 0.22) continue; // corner broken off: leaves a slanted face
    pts.push(new THREE.Vector3(x * rnd(0.6, 1), y * rnd(0.6, 1), z * rnd(0.6, 1)));
  }
  for (let n = 0; n < 7; n++) { // bulges and dents on the faces
    const p = new THREE.Vector3(rnd(-0.45, 0.45), rnd(-0.45, 0.45), rnd(-0.45, 0.45)), a = Math.floor(rnd(0, 3));
    p.setComponent(a, (Math.random() < 0.5 ? -0.5 : 0.5) * rnd(0.75, 1.05));
    pts.push(p);
  }
  return unitize(new ConvexGeometry(pts));
}

// A snapped board along x: splintered, pointed ends and a slight warp.
function plankGeometry() {
  const geo = new THREE.BoxGeometry(1, 1, 1, 6, 1, 1), pos = geo.attributes.position;
  const ends = new Map(), bend = rnd(-0.08, 0.08);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let dx = 0;
    if (Math.abs(x) > 0.3) { // same offset for vertices that coincide, so faces stay closed
      const key = `${x.toFixed(2)},${y > 0},${z > 0}`;
      if (!ends.has(key)) ends.set(key, -Math.sign(x) * rnd(0, Math.abs(x) > 0.49 ? 0.35 : 0.06));
      dx = ends.get(key);
    }
    pos.setXYZ(i, x + dx, y + bend * (1 - 4 * x * x), z);
  }
  return unitize(geo.toNonIndexed());
}

export function createWreckage({ scene, groundAt, cellAt, D, G, VX, VZ, sound = {}, onCollapse = () => {} }) {
  const bodies = [];
  const structures = [];
  let time = 0, objCount = 0, lastImpactSound = 0;

  // --- chunks: instanced meshes of a few jagged rock and splintered plank shapes, each instance
  // scaled to its body's box. Every shape has its own ring of slots; the oldest chunk gives way.
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const chunkMat = new THREE.MeshStandardMaterial({ roughness: 0.92, flatShading: true });
  function makePool(geo, size) {
    const mesh = new THREE.InstancedMesh(geo, chunkMat, size);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    for (let n = 0; n < size; n++) { mesh.setMatrixAt(n, hidden); mesh.setColorAt(n, col1.setRGB(1, 1, 1)); }
    scene.add(mesh);
    return { mesh, size, owner: new Array(size).fill(null), next: 0, dirty: false };
  }
  const ROCKS = 5, PLANKS = 3;
  const rockPools = Array.from({ length: ROCKS }, () => makePool(rockGeometry(), Math.round(MAX_TILES * 0.7 / ROCKS)));
  const plankPools = Array.from({ length: PLANKS }, () => makePool(plankGeometry(), Math.round(MAX_TILES * 0.3 / PLANKS)));
  const pools = [...rockPools, ...plankPools];
  const ROT_X_TO_Y = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  const ROT_X_TO_Z = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
  const qp = new THREE.Quaternion(), hp = new THREE.Vector3();

  // --- dust and spray puffs ---------------------------------------------------------------------
  const dustMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.45, depthWrite: false, flatShading: true, roughness: 1 }), MAX_DUST);
  dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  dustMesh.frustumCulled = false;
  const puffs = Array.from({ length: MAX_DUST }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), age: 1, life: 0, size: 1, wet: false }));
  for (let n = 0; n < MAX_DUST; n++) { dustMesh.setMatrixAt(n, hidden); dustMesh.setColorAt(n, DUST); }
  scene.add(dustMesh);
  let puffNext = 0;

  function dust(x, y, z, count, size, wet) {
    for (let n = 0; n < count; n++) {
      const k = puffNext; puffNext = (puffNext + 1) % MAX_DUST;
      const p = puffs[k], a = Math.random() * Math.PI * 2, s = rnd(0.3, 1) * size;
      p.p.set(x + Math.cos(a) * s * 0.6, y + rnd(0, 0.4) * size, z + Math.sin(a) * s * 0.6);
      p.v.set(Math.cos(a) * rnd(0.4, 1.4) * size, wet ? rnd(2, 4.5) : rnd(0.2, 0.9), Math.sin(a) * rnd(0.4, 1.4) * size);
      p.age = 0; p.life = wet ? rnd(0.7, 1.2) : rnd(2.2, 3.8); p.size = size * rnd(0.35, 0.6); p.wet = wet;
      dustMesh.setColorAt(k, wet ? SPRAY : DUST);
    }
    dustMesh.instanceColor.needsUpdate = true;
  }

  function updateDust(dt) {
    for (let n = 0; n < MAX_DUST; n++) {
      const p = puffs[n];
      if (p.age >= p.life) continue;
      p.age += dt;
      const k = Math.min(1, p.age / p.life);
      if (p.wet) p.v.y -= 9 * dt; else p.v.y += 0.15 * dt;
      p.v.multiplyScalar(1 - Math.min(1, dt * (p.wet ? 0.8 : 1.6)));
      p.p.addScaledVector(p.v, dt);
      const s = p.wet ? p.size * (0.5 + k) * (1 - k) * 1.6 : p.size * (0.4 + k * 1.6) * Math.sqrt(1 - k);
      m1.compose(p.p, q1.setFromEuler(e1.set(k * 2 + n, k * 3, 0)), v1.setScalar(Math.max(0, s)));
      dustMesh.setMatrixAt(n, k >= 1 ? hidden : m1);
    }
    dustMesh.instanceMatrix.needsUpdate = true;
  }

  // --- rigid bodies -------------------------------------------------------------------------------
  // Bodies are oriented boxes (centre p, orientation q, half extents h). A body either drives a
  // slot of the chunk mesh or a real Object3D (`obj`, origin at `off` from the centre in body space).
  function newBody(p, q, h, density, life) {
    const b = {
      p: p.clone(), q: q.clone(), v: new THREE.Vector3(), w: new THREE.Vector3(), h: h.clone(), density, life,
      delay: 0, hinge: null, shatterAt: Infinity, obj: null, off: null, s0: null, pool: null, slot: -1, sleeping: false, dead: false, wet: false,
    };
    b.h.max(v1.setScalar(0.015));
    b.size = (b.h.x + b.h.y + b.h.z) * (2 / 3);
    bodies.push(b);
    return b;
  }

  // shape: 'rock' (masonry, concrete, glass, metal) or 'plank' (timber, grain along the longest side).
  function addTile(p, q, h, color, density, life, v, shape = 'rock') {
    const list = shape === 'plank' ? plankPools : rockPools, pool = list[Math.floor(Math.random() * list.length)];
    if (shape === 'plank') { // the plank shape runs along x: turn it onto the longest axis
      if (h.y > h.x && h.y >= h.z) { q = qp.copy(q).multiply(ROT_X_TO_Y); h = hp.set(h.y, h.x, h.z); }
      else if (h.z > h.x && h.z > h.y) { q = qp.copy(q).multiply(ROT_X_TO_Z); h = hp.set(h.z, h.y, h.x); }
    }
    const b = newBody(p, q, h, density, life);
    const slot = pool.next; pool.next = (pool.next + 1) % pool.size;
    if (pool.owner[slot]) pool.owner[slot].dead = true; // pool is full: the oldest chunk gives way
    pool.owner[slot] = b; b.pool = pool; b.slot = slot;
    pool.mesh.setColorAt(slot, color);
    pool.mesh.instanceColor.needsUpdate = true;
    if (v) b.v.copy(v);
    render(b);
    return b;
  }

  // Bounds of everything under obj, in obj's own (unscaled) frame.
  function localBounds(obj) {
    obj.updateMatrixWorld(true);
    const inv = m2.copy(obj.matrixWorld).invert(), out = new THREE.Box3();
    obj.traverse((m) => {
      if (!m.isMesh) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      out.union(box1.copy(m.geometry.boundingBox).applyMatrix4(m1.multiplyMatrices(inv, m.matrixWorld)));
    });
    return out;
  }

  function addObject(obj, density, life) {
    if (obj.parent !== scene) scene.attach(obj);
    const bb = localBounds(obj), s = obj.scale;
    const c = bb.getCenter(new THREE.Vector3()).multiply(s);
    const h = bb.getSize(v2).multiply(s).multiplyScalar(0.5);
    const b = newBody(v3.copy(c).applyQuaternion(obj.quaternion).add(obj.position), obj.quaternion, h, density, life);
    b.obj = obj; b.off = c.negate(); b.s0 = s.clone();
    obj.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    if (++objCount > MAX_OBJECTS) { // too many loose parts: fade out the oldest
      for (const o of bodies) if (o.obj && !o.dead && o.life > 1.5) { o.life = 1.5; break; }
    }
    return b;
  }

  function render(b) {
    const f = Math.min(1, b.life / 1.5);
    if (b.obj) {
      b.obj.quaternion.copy(b.q);
      b.obj.scale.copy(b.s0).multiplyScalar(f);
      b.obj.position.copy(b.off).multiplyScalar(f).applyQuaternion(b.q).add(b.p);
    } else if (b.pool.owner[b.slot] === b) {
      b.pool.mesh.setMatrixAt(b.slot, m1.compose(b.p, b.q, v1.copy(b.h).multiplyScalar(2 * f)));
      b.pool.dirty = true;
    }
  }

  function kill(b) {
    if (b.dead && !b.obj) return;
    b.dead = true;
    if (b.obj) {
      if (b.obj.parent) {
        scene.remove(b.obj);
        objCount--;
        b.obj.traverse((m) => { if (m.isMesh && m.userData.own) m.geometry.dispose(); });
      }
    } else if (b.pool.owner[b.slot] === b) {
      b.pool.owner[b.slot] = null;
      b.pool.mesh.setMatrixAt(b.slot, hidden);
      b.pool.dirty = true;
    }
  }

  // How far the box reaches below its centre (support along -y).
  function supportY(b) {
    const { x, y, z, w } = b.q;
    return Math.abs(2 * (x * y + w * z)) * b.h.x + Math.abs(1 - 2 * (x * x + z * z)) * b.h.y + Math.abs(2 * (y * z - w * x)) * b.h.z;
  }

  // Rotate towards lying on a face, preferring the broad faces (slabs land flat, posts on their side).
  function settle(b, rate) {
    const { x, y, z, w } = b.q;
    const ys = [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], hs = [b.h.x, b.h.y, b.h.z];
    let best = 0, bs = -1;
    for (let i = 0; i < 3; i++) { const s = Math.abs(ys[i]) / Math.sqrt(hs[i]); if (s > bs) { bs = s; best = i; } }
    const axis = v1.copy(AXES[best]).applyQuaternion(b.q);
    q1.setFromUnitVectors(axis, v2.set(0, ys[best] < 0 ? -1 : 1, 0));
    q2.identity().slerp(q1, Math.min(1, rate));
    b.q.premultiply(q2).normalize();
  }

  function impactSound(strength, size) {
    if (time - lastImpactSound < 0.07) return;
    lastImpactSound = time;
    sound.impact?.(strength, size);
  }

  // Velocity of a point of body b, plus some scatter.
  function pointVel(b, pos, spread, out) {
    out.crossVectors(b.w, v4.copy(pos).sub(b.p)).add(b.v);
    return out.add(v4.set(rnd(-1, 1) * spread, rnd(0, 0.6) * spread, rnd(-1, 1) * spread));
  }

  // --- breaking things up --------------------------------------------------------------------------
  const pos0 = new THREE.Vector3(), quat0 = new THREE.Quaternion(), scl0 = new THREE.Vector3(), vel = new THREE.Vector3();

  function chunkMesh(m, parent, spread) {
    if (m.userData.trim) return; // frames and sills are lost when their wall breaks up
    const geo = m.geometry, W = m.matrixWorld;
    W.decompose(pos0, quat0, scl0);
    const density = densityOf(m, parent.density), base = m.userData.shards ?? m.material.color ?? col1.setRGB(0.6, 0.6, 0.6);
    const tint = (k) => col1.copy(base).multiplyScalar(rnd(0.8, 1.05)).lerp(DUST, k);
    const life = () => rnd(40, 60);

    const plank = density < 1, shape = plank ? 'plank' : 'rock';
    const spots = [];

    const panel = m.userData.panel; // broken wall or roof sheet: a box with holes and a ragged edge
    if (geo.type === 'BoxGeometry' || panel) {
      // Split the block again and again at random places, biggest piece first. Masonry: each piece
      // picks the size it stops at, so a few large wall sections survive among the rubble.
      // Timber: split into narrow boards along the grain, and across it only when very long.
      const P = panel ? { width: panel.L, height: panel.H, depth: panel.T } : geo.parameters, S = [scl0.x, scl0.y, scl0.z];
      const queue = [[[-P.width / 2, -P.height / 2, -P.depth / 2], [P.width / 2, P.height / 2, P.depth / 2], 0.45]];
      const pieces = [];
      const stopSize = () => (Math.random() < 0.12 ? rnd(0.8, 1.1) : rnd(0.26, 0.5));
      while (queue.length) {
        const [lo, hi, stop] = queue.shift();
        const len = [0, 1, 2].map((i) => (hi[i] - lo[i]) * S[i]);
        const order = [0, 1, 2].sort((a, b) => len[b] - len[a]);
        let ax = -1, f = rnd(0.3, 0.7);
        if (plank) {
          if (len[order[0]] > 1.3) ax = order[0];
          else if (len[order[1]] > 0.3) { ax = order[1]; f = Math.min(0.6, rnd(0.12, 0.22) / len[ax]); }
        } else if (len[order[0]] > stop) ax = order[0];
        if (ax < 0 || pieces.length + queue.length >= 26) { pieces.push([lo, hi]); continue; }
        const cut = lo[ax] + (hi[ax] - lo[ax]) * f, hi1 = [...hi], lo2 = [...lo];
        hi1[ax] = cut; lo2[ax] = cut;
        queue.push([lo, hi1, stopSize()], [lo2, hi, stopSize()]);
      }
      for (const [lo, hi] of pieces) {
        if (panel && !panel.inside((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2)) continue; // already gone
        const c = v3.set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2).applyMatrix4(W);
        if (c.y < groundAt(c.x, c.z) - 0.05) continue; // part that was below ground
        const h = v2.set((hi[0] - lo[0]) * S[0], (hi[1] - lo[1]) * S[1], (hi[2] - lo[2]) * S[2]).multiplyScalar(0.5);
        h.x *= rnd(0.86, 0.98); h.y *= rnd(0.86, 0.98); h.z *= rnd(0.86, 0.98);
        spots.push(c.clone());
        const q = q2.copy(quat0).multiply(q1.setFromEuler(e1.set(rnd(-0.12, 0.12), rnd(-0.12, 0.12), rnd(-0.12, 0.12))));
        const t = addTile(c, q, h, tint(0.12), density, life(), pointVel(parent, c, spread, vel), shape);
        t.w.copy(parent.w).multiplyScalar(0.5).add(v1.set(rnd(-3, 3), rnd(-3, 3), rnd(-3, 3)).multiplyScalar(spread));
      }
      gravel(parent, spots, P.width * S[0] * P.height * S[1] * P.depth * S[2], base, density, spread, plank);
      return;
    }

    if (geo.type === 'CylinderGeometry') {
      // Columns and stacks break into drums.
      const P = geo.parameters, H = P.height, nseg = Math.max(1, Math.round((H * scl0.y) / 0.8));
      const rAt = (y) => P.radiusBottom + (P.radiusTop - P.radiusBottom) * ((y + H / 2) / H);
      for (let s = 0; s < nseg; s++) {
        const y0 = -H / 2 + (s * H) / nseg, y1 = y0 + H / nseg;
        const g = new THREE.CylinderGeometry(rAt(y1), rAt(y0), (y1 - y0) * 0.95, P.radialSegments);
        const mesh = new THREE.Mesh(g, m.material);
        mesh.userData.own = true;
        mesh.position.set(0, (y0 + y1) / 2, 0).applyMatrix4(W);
        mesh.quaternion.copy(quat0).multiply(q1.setFromEuler(e1.set(rnd(-0.05, 0.05), 0, rnd(-0.05, 0.05))));
        mesh.scale.copy(scl0);
        scene.add(mesh);
        const b = addObject(mesh, density, life());
        pointVel(parent, b.p, spread, b.v);
        b.w.copy(parent.w).multiplyScalar(0.6).add(v1.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(spread * 2));
      }
      return;
    }

    // Anything else (roofs, cones, domes, rings): shards sampled over its surface, like
    // shingles and cladding plates.
    const pa = geo.attributes.position, idx = geo.index;
    const triCount = (idx ? idx.count : pa.count) / 3;
    const cum = new Float32Array(triCount);
    const A = v1, B = v2, C = v3;
    const tri = (t) => {
      const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      A.fromBufferAttribute(pa, i0).applyMatrix4(W); B.fromBufferAttribute(pa, i1).applyMatrix4(W); C.fromBufferAttribute(pa, i2).applyMatrix4(W);
    };
    let area = 0;
    for (let t = 0; t < triCount; t++) {
      tri(t);
      B.sub(A); C.sub(A);
      area += 0.5 * B.cross(C).length();
      cum[t] = area;
    }
    if (area < 0.005) return;
    const count = Math.max(2, Math.min(26, Math.round(area / 0.14))), s = Math.sqrt(area / count);
    const n = new THREE.Vector3(), p = new THREE.Vector3(), h = new THREE.Vector3();
    for (let k = 0; k < count; k++) {
      const r = Math.random() * area;
      let t = 0;
      while (t < triCount - 1 && cum[t] < r) t++;
      tri(t);
      let a = Math.random(), bb = Math.random();
      if (a + bb > 1) { a = 1 - a; bb = 1 - bb; }
      p.copy(A).addScaledVector(v4.copy(B).sub(A), a).addScaledVector(v4.copy(C).sub(A), bb);
      n.copy(B).sub(A).cross(v4.copy(C).sub(A));
      if (n.lengthSq() < 1e-10) continue;
      n.normalize();
      // Mixed sizes: mostly shingle-sized, some broad sheets, some small bits. Timber gives boards.
      const k = Math.random() < 0.15 ? rnd(1.5, 2.2) : Math.random() < 0.3 ? rnd(0.4, 0.6) : 1;
      if (plank) h.set(s * k * rnd(0.45, 0.65), rnd(0.018, 0.03), s * rnd(0.1, 0.17));
      else h.set(s * k * rnd(0.32, 0.48), rnd(0.025, 0.045), s * k * rnd(0.28, 0.42));
      p.addScaledVector(n, -h.y);
      if (p.y < groundAt(p.x, p.z) - 0.05) continue;
      spots.push(p.clone());
      const q = q2.setFromUnitVectors(UP, n).multiply(q1.setFromAxisAngle(UP, rnd(0, 6.28)));
      const tb = addTile(p, q, h, tint(0.1), density, life(), pointVel(parent, p, spread, vel).addScaledVector(n, spread * 0.4), shape);
      tb.w.set(rnd(-4, 4), rnd(-4, 4), rnd(-4, 4)).multiplyScalar(0.3 + spread);
    }
    gravel(parent, spots, area * 0.05, base, density, spread, plank);
  }

  // Fine bits thrown out of a break: gravel and plaster for masonry, splinters for timber.
  function gravel(parent, spots, volume, base, density, spread, plank) {
    if (!spots.length) return;
    const count = Math.min(9, 2 + Math.round(volume * 30));
    for (let n = 0; n < count; n++) {
      const at = spots[Math.floor(Math.random() * spots.length)];
      const p = v3.copy(at).add(v1.set(rnd(-0.15, 0.15), rnd(0, 0.15), rnd(-0.15, 0.15)));
      const h = plank ? v2.set(rnd(0.05, 0.11), rnd(0.008, 0.014), rnd(0.012, 0.02)) : v2.set(rnd(0.025, 0.06), rnd(0.02, 0.05), rnd(0.025, 0.06));
      const color = col1.copy(base).multiplyScalar(rnd(0.7, 1)).lerp(DUST, plank ? 0.05 : 0.3);
      const t = addTile(p, q2.setFromEuler(e1.set(rnd(0, 6), rnd(0, 6), rnd(0, 6))), h, color, plank ? density : 2.2, rnd(10, 20),
        pointVel(parent, p, spread * 1.6 + 0.4, vel), plank ? 'plank' : 'rock');
      t.w.set(rnd(-8, 8), rnd(-8, 8), rnd(-8, 8));
    }
  }

  function shatter(b, impact) {
    const wet = b.wet;
    if (b.obj) {
      render(b);
      b.obj.updateMatrixWorld(true);
      const meshes = [];
      b.obj.traverse((m) => { if (m.isMesh) meshes.push(m); });
      const spread = Math.min(1.4, 0.15 + impact * 0.12);
      for (const m of meshes) chunkMesh(m, b, spread);
    }
    kill(b);
    impactSound(impact, b.size);
    const gy = groundAt(b.p.x, b.p.z);
    dust(b.p.x, gy, b.p.z, Math.min(6, 1 + Math.round(b.size * 2.5)), Math.min(1.6, 0.5 + b.size * 0.6), wet);
  }

  // --- simulation ------------------------------------------------------------------------------------
  function hingeStep(b, dt) {
    const H = b.hinge, c = cellAt(H.pivot.x, H.pivot.z);
    let push = 0;
    if (c >= 0 && D[c] > 0.05) push = Math.max(0, VX[c] * H.dir.x + VZ[c] * H.dir.z) * Math.min(D[c], H.L) * 2.5 / H.L;
    H.omega += ((3 * GRAV) / (2 * H.L) * Math.sin(H.theta + 0.03) + push) * dt; // rod tipping over its base edge
    H.theta += H.omega * dt;
    q1.setFromAxisAngle(H.axis, H.theta);
    b.q.copy(q1).multiply(H.q0);
    b.p.copy(H.r0).applyQuaternion(q1).add(H.pivot);
    const gap = b.p.y - supportY(b) - groundAt(b.p.x, b.p.z);
    if (H.theta > H.breakAt || (H.theta > 0.3 && gap < Math.min(0, H.gap0) - 0.03)) {
      b.w.copy(H.axis).multiplyScalar(H.omega);
      b.v.crossVectors(b.w, v1.copy(b.p).sub(H.pivot));
      b.hinge = null;
      shatter(b, H.omega * H.L * 0.5);
    }
  }

  function step(b, dt) {
    const c = cellAt(b.p.x, b.p.z);
    if (c < 0) { kill(b); return; }
    const d = D[c];
    if (b.sleeping) { if (d > 0.04) b.sleeping = false; else return; }
    const v = b.v, w = b.w;
    let ey = supportY(b), sub = 0;
    v.y -= GRAV * dt;
    if (d > 0.02) {
      const surf = G[c] + d;
      sub = Math.min(1, Math.max(0, (surf - (b.p.y - ey)) / (2 * ey)));
      if (sub > 0) {
        if (!b.wet) {
          b.wet = true;
          if (v.y < -3 && b.size > 0.25) dust(b.p.x, surf, b.p.z, 3, Math.min(1.2, 0.4 + b.size * 0.5), true);
        }
        v.y += (GRAV * sub / b.density) * dt; // buoyancy
        const k = Math.min(1, (dt * sub * 2.5) / (b.density * Math.max(0.2, b.size)));
        v.x += (VX[c] - v.x) * k; v.z += (VZ[c] - v.z) * k;
        v.y *= 1 - Math.min(1, dt * 2 * sub);
        const tq = (Math.hypot(VX[c], VZ[c]) * dt * 6 * sub) / Math.max(0.3, b.density * b.size);
        w.x += rnd(-1, 1) * tq; w.y += rnd(-1, 1) * tq; w.z += rnd(-1, 1) * tq;
        w.multiplyScalar(1 - Math.min(1, dt * 1.5 * sub));
        if (b.density < 1 && sub > 0.25) settle(b, dt * 1.5); // floating pieces turn flat
      }
    }
    b.p.addScaledVector(v, dt);
    const wl = w.length();
    if (wl > 1e-4) { b.q.premultiply(q1.setFromAxisAngle(v1.copy(w).divideScalar(wl), wl * dt)).normalize(); ey = supportY(b); }
    const gy = groundAt(b.p.x, b.p.z);
    if (b.p.y - ey < gy) {
      b.p.y = gy + ey;
      const impact = -v.y;
      if (impact > b.shatterAt) { shatter(b, impact); return; }
      if (impact > 2.5 && b.size > 0.3) impactSound(impact * 0.6, b.size);
      if (v.y < 0) v.y *= -0.18;
      const wf = Math.max(0, 1 - sub / b.density); // weight left after buoyancy presses it on the ground
      const fr = Math.min(1, dt * (1 + 7 * wf));
      v.x *= 1 - fr; v.z *= 1 - fr;
      w.multiplyScalar(1 - Math.min(1, dt * (1 + 6 * wf)));
      settle(b, dt * 7 * Math.max(0.3, wf));
      if (d < 0.04 && v.lengthSq() < 0.02 && w.lengthSq() < 0.05) { b.sleeping = true; v.set(0, 0, 0); w.set(0, 0, 0); }
    }
  }

  function updateBodies(dt) {
    let alive = 0;
    const n0 = bodies.length;
    for (let n = 0; n < n0; n++) {
      const b = bodies[n];
      if (b.dead) continue;
      b.life -= dt;
      if (b.life <= 0) { kill(b); continue; }
      if (b.delay > 0) b.delay -= dt;
      else if (b.hinge) hingeStep(b, dt);
      else step(b, dt);
      if (!b.dead) { render(b); bodies[alive++] = b; }
    }
    for (let n = n0; n < bodies.length; n++) if (!bodies[n].dead) bodies[alive++] = bodies[n]; // spawned by breakage this frame
    bodies.length = alive;
    for (const pl of pools) if (pl.dirty) { pl.mesh.instanceMatrix.needsUpdate = true; pl.dirty = false; }
  }

  // --- structures ------------------------------------------------------------------------------------
  // `o.rebuild(level)`, if present, swaps o.obj's parts for those of a destruction level and
  // returns the old ones (see setDamage in assets/).
  const SHED_AT = [0.3, 0.55, 0.8];
  function add(o, kind) {
    o.kindCfg = kind;
    o.shatter ??= kind.shatter;
    o.density ??= kind.density;
    o.shed = 0; o.level = o.obj.userData.asset?.params.damage ?? 0;
    o.stress = o.level && o.level < RUIN ? LEVEL_AT[o.level - 1] : 0; // placed already damaged: less left to break
    while (o.shed < 3 && o.stress > SHED_AT[o.shed]) o.shed++;
    o.base ??= -Infinity; // water below this height passes under it (bridges)
    o.basePos = o.obj.position.clone(); o.baseQuat = o.obj.quaternion.clone();
    const bb = new THREE.Box3().setFromObject(o.obj);
    o.height = bb.max.y - o.basePos.y;
    o.reach = 0.45 * Math.min(bb.max.x - bb.min.x, bb.max.z - bb.min.z);
    o.lean = new THREE.Vector3(0, 0, 1); // downstream until the water says otherwise
    structures.push(o);
  }

  const SAMPLES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
  function updateStructures(dt) {
    for (const o of structures) {
      if (!o.alive) continue;
      const K = o.kindCfg;
      let rate = o.strain ?? 0, fx = 0, fz = 0, instant = false;
      for (const [sx, sz] of SAMPLES) {
        const c = cellAt(o.x + sx * o.reach, o.z + sz * o.reach);
        if (c < 0) continue;
        const d = Math.min(D[c], G[c] + D[c] - o.base);
        if (d < 0.03) continue;
        fx += VX[c] * d; fz += VZ[c] * d;
        if (d < K.depth * 0.5) continue;
        const f = (d * Math.hypot(VX[c], VZ[c])) / K.flow;
        if (f > 3.2 && d > K.depth) instant = true; // a wall of water just flattens it
        rate = Math.max(rate, 1.2 * Math.max(0, f - 0.3) ** 1.3 + 0.05 * Math.max(0, d / K.depth - 1.5));
      }
      if (rate === 0 && o.stress === 0) continue;
      const fl = Math.hypot(fx, fz);
      if (fl > 1e-3) o.lean.lerp(v1.set(fx / fl, 0, fz / fl), Math.min(1, dt * 2)).normalize();
      if (o.rebuild) o.stress = Math.min(1, o.stress + (instant ? FLATTENED : Math.min(FASTEST, rate)) * dt);
      else o.stress = instant ? 1 : o.stress + rate * dt;
      while (o.shed < 3 && o.stress > SHED_AT[o.shed]) shed(o, o.shed++);
      while (o.rebuild && o.stress < 1 && o.level < LEVEL_AT.length && o.stress > LEVEL_AT[o.level]) advance(o);
      if (o.stress >= 1) { collapse(o); continue; }
      // Lean downstream, sink a little and shudder while the water pounds it.
      const tilt = 0.1 * o.stress ** 1.5 + (rate > 0 ? Math.sin(time * 23 + o.x * 7) * 0.005 * o.stress : 0);
      q1.setFromAxisAngle(v1.set(o.lean.z, 0, -o.lean.x), tilt);
      o.obj.quaternion.copy(q1).multiply(o.baseQuat);
      o.obj.position.copy(o.basePos);
      o.obj.position.y -= 0.07 * o.stress;
    }
  }

  // Plaster and stones knocked off the upstream face, or dropping off all sides without water;
  // loose parts up top come off halfway.
  function shed(o, stage) {
    sound.creak?.(o.stress);
    const gy = groundAt(o.x, o.z), dry = o.strain > 0;
    for (let n = 0; n < 5; n++) {
      const face = v4.copy(o.lean).negate(); // the way the face looks that this one comes off
      if (dry) face.applyAxisAngle(UP, (n * Math.PI) / 2);
      const side = v2.set(face.z, 0, -face.x), push = dry ? 1 : -1; // water carries them along, else they drop outward
      const p = v3.set(o.x, gy + rnd(0.15, Math.max(0.3, o.height * 0.5)), o.z)
        .addScaledVector(face, o.reach * 1.05).addScaledVector(side, rnd(-1, 1) * o.reach);
      const color = col1.copy(o.colors[n % o.colors.length]).multiplyScalar(rnd(0.8, 1.05)).lerp(DUST, 0.15);
      addTile(p, q2.setFromEuler(e1.set(rnd(0, 6), rnd(0, 6), rnd(0, 6))), v1.set(rnd(0.04, 0.09), rnd(0.03, 0.06), rnd(0.04, 0.08)),
        color, 2, rnd(8, 14), vel.set(face.x * push * rnd(0.3, 1.2), rnd(0.2, 1), face.z * push * rnd(0.3, 1.2)));
    }
    if (stage !== 1 || !o.shatter || o.rebuild) return; // advance() drops the parts of rebuildable ones
    o.obj.updateMatrixWorld(true);
    const loose = [];
    o.obj.traverse((m) => {
      if (!m.isMesh || m.userData.trim) return;
      box1.setFromObject(m);
      const s = box1.getSize(v1);
      if (box1.min.y > o.basePos.y + o.height * 0.62 && s.x * s.y * s.z < 0.2) loose.push(m);
    });
    for (const m of loose) {
      box1.setFromObject(m).expandByScalar(0.45);
      if (o.smokeAt && box1.containsPoint(o.smokeAt)) o.smokeOff = true; // the chimney went
      const b = addObject(m, densityOf(m, o.density), rnd(40, 55));
      b.v.set(o.lean.x * rnd(0.8, 1.6), rnd(0.5, 1.2), o.lean.z * rnd(0.8, 1.6));
      b.w.set(rnd(-3, 3), rnd(-3, 3), rnd(-3, 3));
      b.shatterAt = rnd(3, 6);
    }
  }

  // Next destruction level. Parts that are missing from it (chimney, roof, blades) come down for real.
  function advance(o) {
    const named = (list) => { const out = new Map(); for (const c of list) c.traverse((m) => { if (m.userData.part) out.set(m.userData.part, m); }); return out; };
    const old = o.rebuild(++o.level), left = named(o.obj.children);
    if (o.level > 1) {
      o.smokeOff = true;
      for (const [name, m] of named(old)) {
        if ([...left.keys()].some((n) => n.startsWith(name))) continue; // still there, maybe in halves: 'roof' as 'roof1' and 'roof-1'
        const W = m.matrixWorld.clone();
        m.removeFromParent();
        W.decompose(m.position, m.quaternion, m.scale);
        scene.add(m);
        let density = o.density;
        m.traverse((c) => { if (c.isMesh && !c.userData.trim) density = densityOf(c, o.density); });
        const b = addObject(m, density, rnd(40, 55));
        b.v.set(o.lean.x * rnd(0.3, 1.2), rnd(0, 0.8), o.lean.z * rnd(0.3, 1.2));
        b.w.set(rnd(-1, 1), rnd(-0.6, 0.6), rnd(-1, 1));
        b.shatterAt = rnd(1.5, 4);
      }
      dust(o.x, groundAt(o.x, o.z) + o.height * 0.3, o.z, 3 + o.level * 2, Math.min(1.8, 0.6 + o.reach * 0.6), false);
      impactSound(o.level * 2, o.reach);
    }
    discard(old);
  }

  // Free the geometry of parts that are gone for good, except what has become wreckage.
  function discard(list) {
    for (const c of list) if (c.parent !== scene) c.traverse((m) => { if (m.isMesh) m.geometry.dispose(); });
  }

  const heaps = []; // rubble growing out of the dust of a collapse
  function updateHeaps(dt) {
    for (let n = heaps.length - 1; n >= 0; n--) {
      const m = heaps[n];
      m.scale.y = Math.min(1, m.scale.y + dt / 1.5);
      if (m.scale.y >= 1) heaps.splice(n, 1);
    }
  }

  function collapse(o) {
    o.alive = false; o.smokeOff = true;
    onCollapse(o);
    const obj = o.obj, dir = o.lean.clone(), gy = groundAt(o.x, o.z);
    const cw = cellAt(o.x, o.z), wet = cw >= 0 && D[cw] > 0.2;
    dust(o.x, gy, o.z, 10, Math.min(2.2, 0.8 + o.reach * 0.7), false);
    if (wet) dust(o.x, gy + D[cw], o.z, 6, 1.2, true);

    if (!o.shatter) { // tanks, containers: tip over in one piece and float off (or not)
      const b = addObject(obj, o.density, 110);
      b.v.set(dir.x * 0.8, 0.5, dir.z * 0.8);
      b.w.set(dir.z, 0, -dir.x).multiplyScalar(rnd(0.6, 1.2)).add(v1.set(rnd(-0.3, 0.3), rnd(-0.5, 0.5), rnd(-0.3, 0.3)));
      return;
    }

    obj.updateMatrixWorld(true);
    // Storeys standing on top of others (userData.block) drop in one piece and break up where they land.
    const blocks = obj.children.filter((c) => c.userData.block);
    for (const c of blocks) scene.attach(c);
    const meshes = [], trim = [];
    obj.traverse((m) => {
      if (!m.isMesh || m.userData.decal || m.userData.debris) return;
      if (!m.userData.trim) meshes.push(m);
      else if (!m.parent.isMesh) trim.push(m); // trim on another mesh just stays with it
    });
    const info = new Map(meshes.map((m) => {
      const bb = new THREE.Box3().setFromObject(m), c = bb.getCenter(new THREE.Vector3());
      m.matrixWorld.decompose(pos0, quat0, scl0);
      let dims = null;
      if (m.geometry.type === 'BoxGeometry') {
        const P = m.geometry.parameters;
        dims = [P.width * scl0.x, P.height * scl0.y, P.depth * scl0.z];
      }
      return [m, { bb, c, dims, sorted: dims && [...dims].sort((a, b) => b - a) }];
    }));
    const used = new Set();

    // Foundations, plinths and bases stay where they are.
    for (const m of meshes) {
      const { bb, c } = info.get(m);
      if (bb.max.y < groundAt(c.x, c.z) + 0.45) used.add(m);
    }

    // Walls that are already broken into sheets topple as they are.
    const panels = [];
    for (const m of meshes) {
      if (used.has(m) || !m.userData.wall) continue;
      used.add(m);
      m.matrixWorld.decompose(pos0, quat0, scl0);
      const { L, H, T } = m.userData.panel, g = new THREE.Group(), density = densityOf(m, o.density);
      g.position.copy(pos0); g.quaternion.copy(quat0);
      scene.add(g); g.updateMatrixWorld(true);
      g.attach(m);
      m.userData.density = density;
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(quat0).setY(0).normalize();
      panels.push({ g, n, t: T, density, axis: 2, half: new THREE.Vector3(L / 2, H / 2, T / 2), top: pos0.y + H / 2 });
    }

    // Solid wall blocks become four wall panels and a floor slab.
    for (const m of meshes) {
      const I = info.get(m);
      if (used.has(m) || !I.dims || I.sorted[1] < 0.7 || I.sorted[2] < 0.3) continue;
      used.add(m);
      makeWalls(m, o, panels);
    }

    // Trim rides on the wall panel nearest to it; without one it is simply gone.
    for (const m of trim) {
      box1.setFromObject(m).getCenter(v2);
      let wall = null, best = Infinity;
      for (const pn of panels) {
        const l = pn.g.worldToLocal(v1.copy(v2)), h = pn.half;
        const gap = Math.hypot(Math.max(0, Math.abs(l.x) - h.x), Math.max(0, Math.abs(l.y) - h.y), Math.max(0, Math.abs(l.z) - h.z));
        if (gap < best) { best = gap; wall = pn.g; }
      }
      m.userData.own = true; // freed with the wall, or right here
      if (wall) wall.attach(m);
      else { m.removeFromParent(); m.geometry.dispose(); }
    }

    // Doors, windows and cladding stay on the wall they are fixed to.
    for (const m of meshes) {
      const I = info.get(m);
      if (used.has(m) || !I.dims || I.sorted[2] > 0.12) continue;
      for (const pn of panels) {
        const l = pn.g.worldToLocal(v1.copy(I.c));
        if (Math.abs(l.x) < pn.half.x + (pn.axis === 0 ? 0.1 : 0.06) && Math.abs(l.y) < pn.half.y + 0.06 &&
            Math.abs(l.z) < pn.half.z + (pn.axis === 2 ? 0.1 : 0.06)) { pn.g.attach(m); used.add(m); break; }
      }
    }

    // Tall stacks topple as one piece (with their bands) and snap partway down.
    // So do ruined round towers (userData.rim) that still stand on the ground.
    for (const m of meshes) {
      const { bb, c } = info.get(m), ruin = m.userData.rim && bb.min.y < groundAt(c.x, c.z);
      if (used.has(m) || (m.geometry.type !== 'CylinderGeometry' && !ruin)) continue;
      m.matrixWorld.decompose(pos0, quat0, scl0);
      if (ruin) pos0.copy(c);
      const P = m.geometry.parameters, H = ruin ? bb.max.y - bb.min.y : P.height * scl0.y;
      const r = ruin ? Math.min(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 2 : Math.max(P.radiusBottom, P.radiusTop) * scl0.x;
      if (H < 1.8) continue;
      used.add(m);
      const g = new THREE.Group();
      g.position.copy(pos0); g.quaternion.copy(quat0);
      scene.add(g); g.updateMatrixWorld(true);
      g.attach(m);
      for (const mm of meshes) {
        if (used.has(mm)) continue;
        const l = g.worldToLocal(v1.copy(info.get(mm).c));
        if (Math.hypot(l.x, l.z) < r + 0.15 && Math.abs(l.y) < H / 2 + 0.1) { g.attach(mm); used.add(mm); }
      }
      topple(g, dir, H, r, densityOf(m, o.density), rnd(0, 0.25), 0.2, H > 3 ? rnd(0.6, 1.0) : 1.5);
    }

    for (const c of blocks) {
      const b = addObject(c, c.userData.density ?? o.density, rnd(45, 60));
      b.delay = rnd(0.15, 0.3); b.shatterAt = rnd(2.5, 4);
      b.v.set(dir.x * rnd(0.5, 1.2), 0, dir.z * rnd(0.5, 1.2));
      b.w.set(dir.z, 0, -dir.x).multiplyScalar(rnd(0.3, 0.7));
    }

    // Everything else drops as a rigid piece: roofs, chimneys, beams, wheels...
    const wallTop = panels.length ? Math.max(...panels.map((pn) => pn.top)) : gy;
    for (const m of meshes) {
      if (used.has(m)) continue;
      const I = info.get(m);
      const high = I.c.y > wallTop - 0.05;
      const b = addObject(m, densityOf(m, o.density), rnd(45, 60));
      b.delay = high ? rnd(0.16, 0.3) : rnd(0.05, 0.4);
      b.v.set(dir.x * rnd(0.3, 1.1), rnd(-0.2, 0.3), dir.z * rnd(0.3, 1.1));
      b.w.set(rnd(-0.6, 0.6), rnd(-0.4, 0.4), rnd(-0.6, 0.6)).add(v1.set(dir.z, 0, -dir.x).multiplyScalar(rnd(0, 0.8)));
      const big = I.dims ? I.sorted[0] > 0.45 : Math.max(b.h.x, b.h.y, b.h.z) > 0.3;
      if (big) b.shatterAt = rnd(3.5, 7.5); // some roofs survive the drop and float off whole
    }

    // The walls go: upstream first (caving in), then the sides, then the downstream wall.
    for (const pn of panels) {
      const s = pn.n.dot(dir);
      let fall, delay, omega;
      if (s < -0.3) { fall = pn.n.clone().negate(); delay = rnd(0, 0.08); omega = rnd(1.0, 1.6); }
      else if (s < 0.3) { fall = pn.n; delay = rnd(0.1, 0.3); omega = rnd(0.25, 0.6); }
      else { fall = pn.n; delay = rnd(0.25, 0.45); omega = rnd(0.4, 0.8); }
      topple(pn.g, fall, pn.half.y * 2, pn.t / 2, pn.density, delay, omega, 1.5);
    }

    // Whatever is left (foundations) settles back level. Assets leave their own ruin behind.
    obj.position.copy(o.basePos); obj.quaternion.copy(o.baseQuat);
    if (o.rebuild) {
      discard(o.rebuild(o.level = RUIN));
      obj.traverse((m) => { if (m.userData.debris) { m.scale.y = 0.05; heaps.push(m); } });
    }
  }

  function makeWalls(m, o, panels) {
    m.matrixWorld.decompose(pos0, quat0, scl0);
    const P = m.geometry.parameters, W = P.width * scl0.x, H = P.height * scl0.y, Dp = P.depth * scl0.z;
    const pos = pos0.clone(), quat = quat0.clone(), mat = m.material, density = densityOf(m, o.density);
    const gl = groundAt(pos.x, pos.z) - pos.y; // ground level in the block's frame (ignoring the lean)
    const bottom = Math.max(-H / 2, gl + 0.14), top = H / 2;
    if (top - bottom < 0.35) { // too low to be walls: just break it up
      shatter(addObject(m, density, 50), 2);
      return;
    }
    m.parent.remove(m);
    if (!o.rebuild && -H / 2 < gl + 0.05) { // floor slab left behind on the ground, level again
      const y0 = Math.max(-H / 2, gl - 0.35), y1 = gl + 0.1;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(W, y1 - y0, Dp), mat);
      slab.receiveShadow = true;
      slab.quaternion.copy(o.baseQuat).multiply(q1.copy(o.obj.quaternion).invert()).multiply(quat);
      slab.position.copy(pos); slab.position.y += (y0 + y1) / 2;
      scene.add(slab);
    }
    const t = Math.min(0.16, W / 4, Dp / 4), ph = top - bottom, my = (top + bottom) / 2;
    const defs = [
      [(W - t) / 2, 0, t, Dp, 1, 0, 0], [-(W - t) / 2, 0, t, Dp, -1, 0, 0],
      [0, (Dp - t) / 2, W - 2 * t, t, 0, 0, 1], [0, -(Dp - t) / 2, W - 2 * t, t, 0, 0, -1],
    ];
    for (const [lx, lz, sx, sz, nx, ny, nz] of defs) {
      const g = new THREE.Group(), wall = new THREE.Mesh(new THREE.BoxGeometry(sx, ph, sz), mat);
      wall.userData.own = true; wall.userData.density = density;
      wall.castShadow = wall.receiveShadow = true;
      g.add(wall);
      g.position.set(lx, my, lz).applyQuaternion(quat).add(pos);
      g.quaternion.copy(quat);
      scene.add(g); g.updateMatrixWorld(true);
      const n = new THREE.Vector3(nx, ny, nz).applyQuaternion(quat).setY(0).normalize();
      panels.push({ g, n, t, density, axis: nx ? 0 : 2, half: new THREE.Vector3(sx / 2, ph / 2, sz / 2), top: pos.y + top });
    }
  }

  // Tip a group over the bottom edge on the `fall` side, hinged until it lands (or snaps).
  function topple(g, fall, L, halfThick, density, delay, omega, breakAt) {
    g.updateMatrixWorld(true);
    const pivot = new THREE.Vector3(0, -L / 2, 0).applyQuaternion(g.quaternion).add(g.position).addScaledVector(fall, halfThick);
    const b = addObject(g, density, rnd(45, 60));
    b.delay = delay; b.shatterAt = 0;
    b.hinge = {
      pivot, dir: fall.clone(), axis: new THREE.Vector3(fall.z, 0, -fall.x).normalize(), theta: 0, omega, L, breakAt,
      q0: b.q.clone(), r0: b.p.clone().sub(pivot), gap0: b.p.y - supportY(b) - groundAt(b.p.x, b.p.z),
    };
  }

  return {
    add,
    update(dt) {
      time += dt;
      updateStructures(dt);
      updateHeaps(dt);
      updateBodies(dt);
      updateDust(dt);
    },
    collapse: (o) => { if (o.alive) { o.stress = 1; collapse(o); } },
    get pieces() { return bodies.length; },
  };
}
