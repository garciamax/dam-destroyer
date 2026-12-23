import * as THREE from 'three';
import { applyPattern } from './patterns.js';

// ---------------------------------------------------------------------------
// Building blocks shared by all assets. An asset's build(p, k) gets one of these
// kits as `k`; the game keeps one for the whole map so equal materials are shared.
//
// wreck.js takes structures apart by geometry type: BoxGeometry blocks become
// walls and rubble (or boards), CylinderGeometry breaks into drums, anything else
// into shards. Build from plain boxes and cylinders and collapse comes for free.
// Density (water = 1) is read from mesh.userData, then material.userData, then the
// asset's own flood density: below 1 floats and splinters, above sinks.
// ---------------------------------------------------------------------------
export function createKit() {
  const cache = new Map();
  const raw = (color, { pattern, ...extra } = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
    if (pattern) applyPattern(m, pattern);
    return m;
  };
  const M = {
    wood: raw(0x8a5c36), darkWood: raw(0x4e3420), stone: raw(0x9a948a), concrete: raw(0xb4b0a8),
    masonry: raw(0x9a948a, { pattern: 'stone' }), // chimneys and plinths; M.stone stays plain for small trim
    trim: raw(0xece6d8), // painted frames and jambs
    window: raw(0xffe3a0, { emissive: 0x7a5418, roughness: 0.4 }),
    hole: raw(0x1c1815, { roughness: 1 }), // looking into a dark room
    paint: raw(0xffffff, { vertexColors: true }), // small parts of many colours in one mesh
  };
  for (const [m, d] of [[M.wood, 0.6], [M.darkWood, 0.65], [M.stone, 2.4], [M.masonry, 2.4], [M.concrete, 2.4], [M.trim, 0.6], [M.window, 2.5], [M.hole, 2.5], [M.paint, 0.65]]) m.userData.density = d;

  // Shared material by colour and settings. `pattern` is one of PATTERNS (patterns.js).
  // Don't modify the result: others use it too.
  function mat(color, extra = {}) {
    const key = new THREE.Color(color).getHexString() + JSON.stringify(extra);
    if (!cache.has(key)) cache.set(key, raw(color, extra));
    return cache.get(key);
  }
  const at = (geo, material, x, y, z) => { const m = new THREE.Mesh(geo, material); m.position.set(x, y, z); return m; };

  // Trim too small or too varied for a mesh each: faces painted by vertex colour, all in one mesh.
  // Points go through the matrix given to in() and end up in the frame of the mesh that on() adds it to.
  function painter() {
    const pos = [], colors = [], v = new THREE.Vector3(), to = new THREE.Matrix4();
    const p = {
      in(matrix) { to.copy(matrix); return p; },
      // A flat polygon, corners anticlockwise seen from its front.
      face(c, ...pts) {
        for (let i = 2; i < pts.length; i++) for (const q of [pts[0], pts[i - 1], pts[i]]) {
          v.set(...q).applyMatrix4(to);
          pos.push(v.x, v.y, v.z);
          colors.push(c.r, c.g, c.b);
        }
        return p;
      },
      // Six-sided solid: the ring at low z (x0y0, x1y0, x1y1, x0y1), then the ring at high z.
      hexa(c, q) {
        for (const f of [[4, 5, 6, 7], [0, 3, 2, 1], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]]) p.face(c, ...f.map((i) => q[i]));
        return p;
      },
      box: (c, x0, x1, y0, y1, z0, z1) => p.hexa(c, [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]),
      // Upright prism from y0 to y1, its corners where a cylinder of as many sides has them.
      drum(c, x, y0, y1, z, r, sides = 8) {
        const ring = (y) => Array.from({ length: sides }, (_, i) => [x + Math.sin((i / sides) * Math.PI * 2) * r, y, z + Math.cos((i / sides) * Math.PI * 2) * r]);
        const lo = ring(y0), hi = ring(y1);
        for (let i = 0; i < sides; i++) p.face(c, lo[i], lo[(i + 1) % sides], hi[(i + 1) % sides], hi[i]);
        return p.face(c, ...hi).face(c, ...lo.reverse());
      },
      // `flat` ones cast no shadow.
      on(parent, tag = 'roof', flat = true) {
        if (!pos.length) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, M.paint);
        Object.assign(m.userData, { trim: tag, flat, own: true });
        parent.add(m);
        return m;
      },
    };
    return p;
  }

  return {
    M, mat, painter,
    glass: () => mat(0x9fc6d8, { roughness: 0.2, metalness: 0.3, emissive: 0x1a3040 }),
    // All of these are centred on x, y, z.
    box: (w, h, d, material, x = 0, y = 0, z = 0) => at(new THREE.BoxGeometry(w, h, d), material, x, y, z),
    cylinder: (rTop, rBottom, h, sides, material, x = 0, y = 0, z = 0) => at(new THREE.CylinderGeometry(rTop, rBottom, h, sides), material, x, y, z),
    cone: (r, h, sides, material, x = 0, y = 0, z = 0) => at(new THREE.ConeGeometry(r, h, sides), material, x, y, z),
    dispose() { for (const m of [...Object.values(M), ...cache.values()]) m.dispose(); cache.clear(); },
  };
}

// Push the vertices of a geometry around by up to `amount`. Vertices that share a
// position move together, so the surface stays closed.
export function roughen(geo, amount, rand) {
  const pos = geo.attributes.position, moved = new Map(), r = () => (rand() - 0.5) * 2 * amount;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = [x, y, z].map((n) => Math.round(n * 1e3)).join();
    if (!moved.has(key)) moved.set(key, [r(), r(), r()]);
    const [dx, dy, dz] = moved.get(key);
    pos.setXYZ(i, x + dx, y + dy, z + dz);
  }
  geo.computeVertexNormals();
  return geo;
}
