import * as THREE from 'three';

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
  const raw = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
  const M = {
    wood: raw(0x8a5c36), darkWood: raw(0x4e3420), stone: raw(0x9a948a), concrete: raw(0xb4b0a8),
    window: raw(0xffe3a0, { emissive: 0x7a5418, roughness: 0.4 }),
    hole: raw(0x1c1815, { roughness: 1 }), // looking into a dark room
  };
  for (const [m, d] of [[M.wood, 0.6], [M.darkWood, 0.65], [M.stone, 2.4], [M.concrete, 2.4], [M.window, 2.5], [M.hole, 2.5]]) m.userData.density = d;

  // Shared material by colour and settings. Don't modify the result: others use it too.
  function mat(color, extra = {}) {
    const key = new THREE.Color(color).getHexString() + JSON.stringify(extra);
    if (!cache.has(key)) cache.set(key, raw(color, extra));
    return cache.get(key);
  }
  const at = (geo, material, x, y, z) => { const m = new THREE.Mesh(geo, material); m.position.set(x, y, z); return m; };

  return {
    M, mat,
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
