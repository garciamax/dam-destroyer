import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Structural wreckage: how buildings, towers and bridges fail in the flood.
//
// 1. Stress: water depth x speed around a structure's footprint loads it up over
//    time. It leans downstream, shudders, sheds plaster and loose parts (chimneys).
// 2. Collapse: the structure is taken apart into what it is made of. Solid wall
//    blocks become four wall panels that topple from their base edge (the upstream
//    wall caves in first, the others fall outward), roofs and other parts drop as
//    rigid bodies, tall stacks topple and snap. The foundation slab stays behind.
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

const densityOf = (m, fallback) => m.userData.density ?? m.material.userData?.density ?? fallback;

export function createWreckage({ scene, groundAt, cellAt, D, G, VX, VZ, sound = {}, onCollapse = () => {} }) {
  const bodies = [];
  const structures = [];
  let time = 0, objCount = 0, lastImpactSound = 0;

  // --- chunks: one instanced mesh of unit boxes, scaled per instance -------------------------
  const tileMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.9 }), MAX_TILES);
  tileMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  tileMesh.castShadow = tileMesh.receiveShadow = true;
  tileMesh.frustumCulled = false;
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const slotOwner = new Array(MAX_TILES).fill(null);
  for (let n = 0; n < MAX_TILES; n++) { tileMesh.setMatrixAt(n, hidden); tileMesh.setColorAt(n, col1.setRGB(1, 1, 1)); }
  scene.add(tileMesh);
  let slotNext = 0, tilesDirty = false;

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
      delay: 0, hinge: null, shatterAt: Infinity, obj: null, off: null, s0: null, slot: -1, sleeping: false, dead: false, wet: false,
    };
    b.h.max(v1.setScalar(0.015));
    b.size = (b.h.x + b.h.y + b.h.z) * (2 / 3);
    bodies.push(b);
    return b;
  }

  function addTile(p, q, h, color, density, life, v) {
    const b = newBody(p, q, h, density, life);
    const slot = slotNext; slotNext = (slotNext + 1) % MAX_TILES;
    if (slotOwner[slot]) slotOwner[slot].dead = true; // pool is full: the oldest chunk gives way
    slotOwner[slot] = b; b.slot = slot;
    tileMesh.setColorAt(slot, color);
    tileMesh.instanceColor.needsUpdate = true;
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
    } else if (slotOwner[b.slot] === b) {
      tileMesh.setMatrixAt(b.slot, m1.compose(b.p, b.q, v1.copy(b.h).multiplyScalar(2 * f)));
      tilesDirty = true;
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
    } else if (slotOwner[b.slot] === b) {
      slotOwner[b.slot] = null;
      tileMesh.setMatrixAt(b.slot, hidden);
      tilesDirty = true;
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
    const geo = m.geometry, W = m.matrixWorld;
    W.decompose(pos0, quat0, scl0);
    const density = densityOf(m, parent.density), base = m.material.color ?? col1.setRGB(0.6, 0.6, 0.6);
    const tint = (k) => col1.copy(base).multiplyScalar(rnd(0.8, 1.05)).lerp(DUST, k);
    const life = () => rnd(40, 60);

    if (geo.type === 'BoxGeometry') {
      // Irregular grid: each axis is cut at jittered positions into ~0.45 m pieces.
      const P = geo.parameters, L = [P.width, P.height, P.depth], S = [scl0.x, scl0.y, scl0.z];
      const n = L.map((l, i) => (l * S[i] < 0.25 ? 1 : Math.max(1, Math.min(6, Math.round((l * S[i]) / 0.45)))));
      while (n[0] * n[1] * n[2] > 30) { const i = n.indexOf(Math.max(...n)); n[i]--; }
      const cuts = L.map((l, i) => {
        const c = [-l / 2];
        for (let k = 1; k < n[i]; k++) c.push(-l / 2 + (k + rnd(-0.28, 0.28)) * (l / n[i]));
        c.push(l / 2);
        return c;
      });
      for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
        const lo = [cuts[0][i], cuts[1][j], cuts[2][k]], hi = [cuts[0][i + 1], cuts[1][j + 1], cuts[2][k + 1]];
        const c = v3.set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2).applyMatrix4(W);
        if (c.y < groundAt(c.x, c.z) - 0.05) continue; // part that was below ground
        const h = v2.set((hi[0] - lo[0]) * S[0], (hi[1] - lo[1]) * S[1], (hi[2] - lo[2]) * S[2]).multiplyScalar(0.5);
        h.x *= rnd(0.82, 0.97); h.y *= rnd(0.82, 0.97); h.z *= rnd(0.82, 0.97);
        const q = q2.copy(quat0).multiply(q1.setFromEuler(e1.set(rnd(-0.12, 0.12), rnd(-0.12, 0.12), rnd(-0.12, 0.12))));
        const t = addTile(c, q, h, tint(0.12), density, life(), pointVel(parent, c, spread, vel));
        t.w.copy(parent.w).multiplyScalar(0.5).add(v1.set(rnd(-3, 3), rnd(-3, 3), rnd(-3, 3)).multiplyScalar(spread));
      }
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
      h.set(s * rnd(0.32, 0.48), rnd(0.025, 0.045), s * rnd(0.28, 0.42));
      p.addScaledVector(n, -h.y);
      if (p.y < groundAt(p.x, p.z) - 0.05) continue;
      const q = q2.setFromUnitVectors(UP, n).multiply(q1.setFromAxisAngle(UP, rnd(0, 6.28)));
      const tb = addTile(p, q, h, tint(0.1), density, life(), pointVel(parent, p, spread, vel).addScaledVector(n, spread * 0.4));
      tb.w.set(rnd(-4, 4), rnd(-4, 4), rnd(-4, 4)).multiplyScalar(0.3 + spread);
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
    if (tilesDirty) { tileMesh.instanceMatrix.needsUpdate = true; tilesDirty = false; }
  }

  // --- structures ------------------------------------------------------------------------------------
  function add(o, kind) {
    o.kindCfg = kind;
    o.shatter ??= kind.shatter;
    o.density ??= kind.density;
    o.stress = 0; o.shed = 0;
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
      let rate = 0, fx = 0, fz = 0, instant = false;
      for (const [sx, sz] of SAMPLES) {
        const c = cellAt(o.x + sx * o.reach, o.z + sz * o.reach);
        if (c < 0) continue;
        const d = D[c];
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
      o.stress = instant ? 1 : o.stress + rate * dt;
      while (o.shed < 3 && o.stress > [0.3, 0.55, 0.8][o.shed]) shed(o, o.shed++);
      if (o.stress >= 1) { collapse(o); continue; }
      // Lean downstream, sink a little and shudder while the water pounds it.
      const tilt = 0.1 * o.stress ** 1.5 + (rate > 0 ? Math.sin(time * 23 + o.x * 7) * 0.005 * o.stress : 0);
      q1.setFromAxisAngle(v1.set(o.lean.z, 0, -o.lean.x), tilt);
      o.obj.quaternion.copy(q1).multiply(o.baseQuat);
      o.obj.position.copy(o.basePos);
      o.obj.position.y -= 0.07 * o.stress;
    }
  }

  // Plaster and stones knocked off the upstream face; loose parts up top come off halfway.
  function shed(o, stage) {
    sound.creak?.(o.stress);
    const side = v2.set(-o.lean.z, 0, o.lean.x), gy = groundAt(o.x, o.z);
    for (let n = 0; n < 5; n++) {
      const p = v3.set(o.x, gy + rnd(0.15, Math.max(0.3, o.height * 0.5)), o.z)
        .addScaledVector(o.lean, -o.reach * 1.05).addScaledVector(side, rnd(-1, 1) * o.reach);
      const color = col1.copy(o.colors[n % o.colors.length]).multiplyScalar(rnd(0.8, 1.05)).lerp(DUST, 0.15);
      addTile(p, q2.setFromEuler(e1.set(rnd(0, 6), rnd(0, 6), rnd(0, 6))), v1.set(rnd(0.04, 0.09), rnd(0.03, 0.06), rnd(0.04, 0.08)),
        color, 2, rnd(8, 14), vel.set(o.lean.x * rnd(0.3, 1.2), rnd(0.2, 1), o.lean.z * rnd(0.3, 1.2)));
    }
    if (stage !== 1 || !o.shatter) return;
    o.obj.updateMatrixWorld(true);
    const loose = [];
    o.obj.traverse((m) => {
      if (!m.isMesh) return;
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
    const meshes = [];
    obj.traverse((m) => { if (m.isMesh) meshes.push(m); });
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

    // Solid wall blocks become four wall panels and a floor slab.
    const panels = [];
    for (const m of meshes) {
      const I = info.get(m);
      if (used.has(m) || !I.dims || I.sorted[1] < 0.7 || I.sorted[2] < 0.3) continue;
      used.add(m);
      makeWalls(m, o, panels);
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
    for (const m of meshes) {
      if (used.has(m) || m.geometry.type !== 'CylinderGeometry') continue;
      m.matrixWorld.decompose(pos0, quat0, scl0);
      const P = m.geometry.parameters, H = P.height * scl0.y, r = Math.max(P.radiusBottom, P.radiusTop) * scl0.x;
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

    // Whatever is left (foundations) settles back level.
    obj.position.copy(o.basePos); obj.quaternion.copy(o.baseQuat);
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
    if (-H / 2 < gl + 0.05) { // floor slab left behind on the ground, level again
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
      updateBodies(dt);
      updateDust(dt);
    },
    collapse: (o) => { if (o.alive) { o.stress = 1; collapse(o); } },
    get pieces() { return bodies.length; },
  };
}
