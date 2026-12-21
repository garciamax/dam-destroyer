import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Map definitions. Every map keeps the same layout contract so the dam and the
// water simulation work unchanged: the river flows towards +z, the dam sits at
// z = 0..2 across a gorge whose walls rise above the dam crest (~12.5 m), the
// reservoir is upstream (z < 0) and the area that floods is downstream (z > 2).
// center(0) must be 0 so the dam is centred on the river.
//
// Each map provides:
//   terrain(x, z)   ground height
//   bed(z), center(z)   river bed height and river centre line
//   paint(p, out)   terrain colour (sRGB) for a vertex, p = { x, z, h, dc, above, slope, res }
//   dam             voxel colour + toughness
//   build(k)        places the scenery through the helper kit `k` from main.js
// ---------------------------------------------------------------------------

export const smoothstep = (a, b, x) => { let t = (x - a) / (b - a); t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const col = (r, g, b) => new THREE.Color(r, g, b);
const C = {
  sand: col(0.78, 0.71, 0.52), grass: col(0.36, 0.55, 0.25), rock: col(0.52, 0.5, 0.46), mud: col(0.42, 0.37, 0.28),
  dirt: col(0.62, 0.5, 0.35), gravel: col(0.6, 0.57, 0.5), alpine: col(0.42, 0.56, 0.27), granite: col(0.47, 0.47, 0.49),
  snow: col(0.95, 0.96, 0.98), yard: col(0.58, 0.58, 0.56), concrete: col(0.72, 0.71, 0.68), canal: col(0.36, 0.36, 0.34),
  asphalt: col(0.27, 0.27, 0.29), scrub: col(0.45, 0.5, 0.3),
};
const tmp = new THREE.Color();

// ===========================================================================
// Forest Village: the original valley with a cosy village and dense woods.
// ===========================================================================
const vBed = (z) => 2 - z * 0.06;
const vCenter = (z) => Math.sin(z * 0.07) * 3;

function vTerrain(x, z) {
  const bed = vBed(z);
  const hw = 10 + 9 * smoothstep(-3, -14, z) - 3 * smoothstep(4, 14, z); // gorge at the dam, lake upstream
  const d = Math.abs(x - vCenter(z));
  let h;
  if (d < hw) h = bed + 0.6 * (d / hw) ** 2;
  else { const e = d - hw; h = bed + 0.6 + Math.min(16, e * 1.3 + e * e * 0.03); }
  h -= 0.45 * Math.exp(-(d * d) / 1.2) * smoothstep(2.2, 4.5, z); // creek channel below the dam
  const rough = smoothstep(hw - 1, hw + 5, d);
  h += (Math.sin(x * 0.35 + z * 0.21) * 0.6 + Math.sin(x * 0.83 - z * 0.67) * 0.3 + Math.sin(z * 1.3 + x * 0.1) * 0.15) * rough;
  h += Math.sin(x * 2.1 + z * 1.7) * 0.03;
  return h;
}

function makeWindmill(k) {
  const g = new THREE.Group(), blades = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.85, 4.4, 8), k.M.cream).translateY(1.0));
  g.add(new THREE.Mesh(new THREE.ConeGeometry(0.8, 1.0, 8), k.mat(0xb5482f, { roughness: 0.7 })).translateY(3.7));
  g.add(k.box(0.3, 0.5, 0.04, k.M.darkWood, 0, 0.05, 0.8)); // door
  for (let n = 0; n < 4; n++) {
    const arm = new THREE.Group();
    arm.add(k.box(0.06, 2.3, 0.05, k.M.darkWood, 0, 1.15, 0));
    arm.add(k.box(0.34, 1.7, 0.03, k.M.cream, 0.2, 1.35, 0));
    arm.rotation.z = (n * Math.PI) / 2;
    blades.add(arm);
  }
  blades.add(k.box(0.22, 0.22, 0.3, k.M.darkWood));
  blades.position.set(0, 3.1, 0.75);
  g.add(blades);
  k.spin(blades, 'z', -0.8);
  return k.withShadows(g);
}

const village = {
  id: 'village', name: 'Forest Village', short: 'Village',
  place: 'Village', unit: 'houses',
  sky: 0x9cc7e6, hemi: [0xdfefff, 0x5a5040, 1.1], sun: [0xffe8c8, 2.3], smoke: 0xf2f2f2,
  bed: vBed, center: vCenter, terrain: vTerrain,
  paint({ h, z, dc, above, slope, res }, out) {
    if (z < 0 && h < res) out.copy(C.mud).lerp(C.sand, smoothstep(res - 1.5, res, h));
    else if (z > 2.2) { // meadow with a gravel creek bed and a footpath
      out.copy(C.grass).lerp(C.sand, 1 - smoothstep(1.0, 1.8, Math.abs(dc)));
      if (z > 3.5 && dc > 2.6 && dc < 3.3) out.copy(C.dirt);
    } else if (above < 0.8) out.copy(C.sand);
    else out.copy(C.grass).lerp(C.sand, 1 - smoothstep(0.8, 1.6, above));
    out.lerp(C.rock, smoothstep(0.7, 1.3, slope));
  },
  dam: { hp: 1, color(r, top, rnd) { return 0.56 + rnd * 0.07 + (top ? 0.12 : 0) + (r % 4 === 0 ? -0.03 : 0); }, tint: [1, 0.98, 0.93] },
  build(k) {
    const { rand } = k;
    const walls = [0xf2e8d5, 0xe9d8b4, 0xf4d9c6, 0xdfe7ea, 0xf0e2a8], roofs = [0xb5482f, 0x8c3b2a, 0x5f6f86, 0x9a5b34, 0x6d4c41];
    const spots = [[1, 6], [1, 9.6], [1, 13.4], [1, 17], [1, 20.6], [1, 24], [-1, 7.4], [-1, 10.8], [-1, 15.2], [-1, 18.8], [-1, 22.4]];
    for (const [side, z] of spots) {
      const x = vCenter(z) + side * (4.9 + rand() * 0.9);
      k.house({ x, z, rot: (side > 0 ? Math.PI : 0) + (rand() - 0.5) * 0.3, walls, roofs }); // door faces the creek
    }
    k.bridge(12.6, { deck: k.M.wood, post: k.M.darkWood });
    const wz = 15, wx = vCenter(wz) - 15.5;
    k.place(makeWindmill(k), wx, wz, { rot: 0.5, r: 2.6 });
    k.trees({
      count: 340, maxSlope: 1.25, // a proper forest on the slopes
      ok: (x, z, h, dc) => !(z > 3.5 && dc > 2.3 && dc < 3.6) && !(h < vBed(z) + 1.5 && rand() < 0.35),
      pine: (h, z) => (h > vBed(z) + 6 ? rand() < 0.75 : rand() < 0.3),
    });
    k.boat(-4, -9, 0xd9d2c3);
    k.boat(5, -17, 0x4f7ea8);
  },
};

// ===========================================================================
// Mountains: a narrow alpine gorge with snowy peaks, chalets and a sawmill.
// ===========================================================================
const mBed = (z) => 2 - z * 0.1; // steeper river: the flood runs faster
const mCenter = (z) => Math.sin(z * 0.09) * 2.5;
const mHalfWidth = (z) => 6 + 9 * smoothstep(-4, -16, z) + 3.5 * smoothstep(6, 16, z); // gorge, lake, alpine meadow

function mTerrain(x, z) {
  const bed = mBed(z), hw = mHalfWidth(z);
  const d = Math.abs(x - mCenter(z));
  let h;
  if (d < hw) h = bed + 0.8 * (d / hw) ** 2;
  else { const e = d - hw; h = bed + 0.8 + Math.min(19, e * 1.5 + e * e * 0.045); }
  h -= 0.5 * Math.exp(-(d * d) / 1.0) * smoothstep(2.2, 4.5, z);
  const e = Math.max(0, d - hw), rough = smoothstep(hw - 1, hw + 5, d);
  h += (Math.sin(x * 0.35 + z * 0.21) * 0.9 + Math.sin(x * 0.83 - z * 0.67) * 0.45 + Math.sin(z * 1.3 + x * 0.1) * 0.2) * rough;
  h += Math.sin(x * 1.1 + z * 0.7) * Math.sin(z * 1.3 - x * 0.5) * 0.7 * rough; // rocky outcrops
  h += (Math.abs(Math.sin(x * 0.16 + z * 0.23) * Math.sin(x * 0.11 - z * 0.19)) * 9
      + Math.abs(Math.sin(x * 0.31 - z * 0.13)) * 3.5 + Math.abs(Math.sin(z * 0.37 + x * 0.07)) * 2.5) * smoothstep(3, 12, e); // peaks
  h += Math.sin(x * 2.1 + z * 1.7) * 0.04;
  return h;
}

function makeWaterWheel(k) {
  const wheel = new THREE.Group();
  const wood = k.M.darkWood;
  wheel.add(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.5, 8), wood).rotateZ(Math.PI / 2)); // axle along x
  for (const s of [-0.16, 0.16]) wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.04, 6, 16), wood).rotateY(Math.PI / 2).translateZ(s));
  for (let n = 0; n < 8; n++) {
    const a = (n / 8) * Math.PI * 2, p = k.box(0.36, 0.05, 0.28, k.M.wood);
    p.position.set(0, Math.sin(a) * 0.5, Math.cos(a) * 0.5);
    p.rotation.x = -a;
    wheel.add(p);
  }
  return wheel;
}

const mountains = {
  id: 'mountains', name: 'Mountains', short: 'Mountains',
  place: 'Valley', unit: 'buildings',
  sky: 0xa9cbec, hemi: [0xe6f2ff, 0x4a4a50, 1.15], sun: [0xfff2e0, 2.4], smoke: 0xf4f4f4,
  bed: mBed, center: mCenter, terrain: mTerrain,
  paint({ x, h, z, dc, above, slope, res }, out) {
    if (z < 0 && h < res) out.copy(C.mud).lerp(C.gravel, smoothstep(res - 1.5, res, h));
    else if (z > 2.2) out.copy(C.alpine).lerp(C.gravel, 1 - smoothstep(0.9, 1.7, Math.abs(dc)));
    else if (above < 0.8) out.copy(C.gravel);
    else out.copy(C.alpine).lerp(C.gravel, 1 - smoothstep(0.8, 1.6, above));
    out.lerp(C.scrub, smoothstep(8, 14, h) * 0.6); // drier grass higher up
    out.lerp(C.granite, smoothstep(0.6, 1.1, slope));
    const snow = smoothstep(13.5, 16.5, h + Math.sin(x * 0.7 + z * 0.5) * 1.2) * (1 - smoothstep(1.3, 2.4, slope) * 0.75);
    out.lerp(C.snow, snow);
  },
  dam: { hp: 1, color(r, top, rnd) { return 0.47 + rnd * 0.12 + (top ? 0.1 : 0) + (r % 3 === 0 ? -0.04 : 0); }, tint: [0.97, 0.97, 0.98] },
  build(k) {
    const { rand } = k;
    const walls = [0x9b6a40, 0x87552f, 0xe8dcc4, 0xa87648], roofs = [0x4a4f57, 0x5b4a3e, 0x3e4650];
    const spots = [[1, 11], [1, 15.4], [1, 19.8], [1, 24.2], [-1, 12.8], [-1, 17.4], [-1, 22]];
    for (const [side, z] of spots) {
      const x = mCenter(z) + side * (4.4 + rand() * 1.2);
      k.house({ x, z, rot: (side > 0 ? Math.PI : 0) + (rand() - 0.5) * 0.3, walls, roofs, roofPitch: 0.75, density: 0.65 }); // timber chalets
    }
    // Sawmill on the creek with a turning water wheel.
    {
      const z = 7, x = mCenter(z) - 3.3;
      const mill = k.makeHouse(1.6, 2.2, 1.1, k.mat(0x7a4b2a), k.mat(0x5b4a3e, { roughness: 0.7 }), { roofPitch: 0.6 });
      const wheel = makeWaterWheel(k);
      wheel.position.set(0.8 + 0.35, 0.45, 0.3);
      mill.add(k.withShadows(wheel));
      k.spin(wheel, 'x', 1.3);
      const logs = new THREE.Group();
      for (let n = 0; n < 5; n++) logs.add(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.4, 6), k.M.wood).rotateX(Math.PI / 2).translateX((n % 3) * 0.19 - 0.19).translateZ(-(n >= 3 ? 0.16 : 0)));
      logs.position.set(-0.4, 0.1, 1.6);
      mill.add(k.withShadows(logs));
      k.place(mill, x, z, { kind: 'building', colors: [0x7a4b2a, 0x5b4a3e], density: 0.65 });
      k.smoke(k.last, mill, mill.userData.chimney);
    }
    k.bridge(14, { deck: k.M.stone, post: k.M.stone });
    // Chapel at the edge of the meadow.
    {
      const z = 21, x = mCenter(z) - (mHalfWidth(z) + 0.2);
      const white = k.mat(0xf3efe6), slate = k.mat(0x3e4650, { roughness: 0.7 });
      const chapel = k.makeHouse(1.5, 2.4, 1.4, white, slate, { chimney: false, roofPitch: 0.8 });
      chapel.add(k.box(1.7, 1.6, 2.6, k.M.stone, 0, -0.75, 0)); // plinth on the slope
      chapel.add(k.box(0.75, 2.8, 0.75, white, 0, 1.4, -1.2));
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.3, 4), slate);
      spire.position.set(0, 3.45, -1.2); spire.rotation.y = Math.PI / 4;
      chapel.add(spire);
      k.place(k.withShadows(chapel), x, z, { kind: 'building', colors: [0xf3efe6, 0x3e4650] });
    }
    k.rocks({ count: 60, color: 0xa3a19c, maxSlope: 1.1, ok: (x, z, h) => h < 15 && (z > 2.5 || h > 11.5) });
    k.trees({
      count: 230,
      maxSlope: 1.2,
      ok: (x, z, h) => h < 13.5 && !(h < mBed(z) + 1.2 && rand() < 0.5), // treeline
      pine: () => rand() < 0.92,
      pineHue: [0.38, 0.04], pineLight: [0.18, 0.06],
    });
    k.boat(-3, -10, 0xc85a3a);
    k.boat(2, -20, 0xd9d2c3);
  },
};

// ===========================================================================
// Factory: a concrete dam above an industrial yard with a straight canal.
// ===========================================================================
const fBed = (z) => 2 - z * 0.05;
const fCenter = (z) => Math.sin(z * 0.07) * 3 * smoothstep(6, -10, z); // canal runs straight below the dam
const YARD = 13; // half width of the flat factory yard

function fTerrain(x, z) {
  const bed = fBed(z), d = Math.abs(x - fCenter(z));
  // Upstream and at the dam: a rocky valley.
  const hw = 10 + 8 * smoothstep(-3, -14, z);
  let hv;
  if (d < hw) hv = bed + 0.6 * (d / hw) ** 2;
  else { const e = d - hw; hv = bed + 0.6 + Math.min(16, e * 1.4 + e * e * 0.03); }
  // Downstream: concrete canal, flat yard, embankments.
  let hy;
  if (d < 1.5) hy = bed - 0.7;
  else if (d < 1.9) hy = bed - 0.7 + ((d - 1.5) / 0.4) * 1.2;
  else if (d < YARD) hy = bed + 0.5;
  else { const e = d - YARD; hy = bed + 0.5 + Math.min(14, e * 1.6 + e * e * 0.05); }
  const kz = smoothstep(2.6, 6, z);
  let h = hv * (1 - kz) + hy * kz;
  const wall = kz > 0.5 ? YARD : hw;
  const rough = smoothstep(wall - 1, wall + 5, d);
  h += (Math.sin(x * 0.35 + z * 0.21) * 0.6 + Math.sin(x * 0.83 - z * 0.67) * 0.3 + Math.sin(z * 1.3 + x * 0.1) * 0.15) * rough;
  return h;
}

function makeHall(k, w, d, h) {
  const g = new THREE.Group();
  const wall = k.mat(0xb8afa0), roof = k.mat(0x6f767d, { roughness: 0.6 }), dark = k.mat(0x3d4247, { roughness: 0.5 });
  const glass = k.mat(0x9fc6d8, { roughness: 0.2, metalness: 0.3, emissive: 0x1a3040 });
  g.add(k.box(w, h + 0.5, d, wall, 0, (h - 0.5) / 2, 0));
  const teeth = 4, L = d / teeth, th = 0.9; // sawtooth roof with north lights
  for (let n = 0; n < teeth; n++) {
    const zc = -d / 2 + L * (n + 0.5);
    const geo = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-L / 2, 0), new THREE.Vector2(L / 2, 0), new THREE.Vector2(L / 2, th)]), { depth: w, bevelEnabled: false });
    geo.rotateY(-Math.PI / 2);
    geo.translate(w / 2, h, zc);
    g.add(new THREE.Mesh(geo, roof));
    g.add(k.box(w * 0.92, th * 0.7, 0.04, glass, 0, h + th * 0.45, zc + L / 2 + 0.02));
  }
  for (const s of [-1, 1]) g.add(k.box(0.04, 1.4, 1.5, dark, w / 2 + 0.01, 0.7, s * d * 0.25)); // roller doors
  for (let n = 0; n < 6; n++) g.add(k.box(w * 0.14, 0.35, 0.04, glass, -w / 2 + w * (n + 0.5) / 6, h * 0.7, d / 2 + 0.01));
  return k.withShadows(g);
}

function makeStack(k, H) {
  const g = new THREE.Group(), conc = k.mat(0xc9c4bb), red = k.mat(0xb03a2e);
  const r0 = 0.5, r1 = 0.3, rAt = (y) => r0 + (r1 - r0) * (y / H);
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, H + 0.6, 12), conc).translateY(H / 2 - 0.3));
  for (const f of [0.74, 0.9]) {
    const y = f * H;
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(rAt(y + 0.25) + 0.02, rAt(y - 0.25) + 0.02, 0.5, 12), red).translateY(y));
  }
  g.add(k.box(1.4, 0.6, 1.4, conc, 0, 0.1, 0)); // base
  g.userData.top = new THREE.Vector3(0, H + 0.1, 0);
  return k.withShadows(g);
}

function makeTank(k, r, h) {
  const g = new THREE.Group(), steel = k.mat(0xd8dde0, { metalness: 0.3, roughness: 0.45 });
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, h + 0.4, 20), steel).translateY((h - 0.4) / 2));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), steel);
  dome.position.y = h; dome.scale.y = 0.3;
  g.add(dome);
  g.add(k.box(0.06, h, 0.3, k.mat(0x555a60), r + 0.03, h / 2, 0)); // ladder
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(r + 0.02, r + 0.02, 0.22, 20), k.mat(0x2f6fa8)).translateY(h * 0.6)); // stripe
  return k.withShadows(g);
}

function makeOffice(k) {
  const g = new THREE.Group(), wall = k.mat(0xe4ddd0), glass = k.mat(0x9fc6d8, { roughness: 0.2, metalness: 0.3, emissive: 0x1a3040 });
  g.add(k.box(2.2, 2.3, 2.6, wall, 0, 0.9, 0));
  g.add(k.box(2.35, 0.12, 2.75, k.mat(0x6f767d), 0, 2.1, 0));
  for (const y of [0.55, 1.45]) g.add(k.box(0.04, 0.45, 2.2, glass, 1.11, y, 0));
  g.add(k.box(0.5, 0.3, 0.5, k.mat(0x8c9197), -0.4, 2.3, 0.6)); // rooftop unit
  return k.withShadows(g);
}

const factory = {
  id: 'factory', name: 'Factory', short: 'Factory',
  place: 'Factory', unit: 'buildings',
  sky: 0xb4c4cf, hemi: [0xe2e8ee, 0x5a554c, 1.05], sun: [0xffe6c8, 2.1], smoke: 0x8f8f8f,
  bed: fBed, center: fCenter, terrain: fTerrain,
  paint({ x, h, z, dc, above, slope, res }, out) {
    const ad = Math.abs(dc), kz = smoothstep(2.6, 6, z);
    if (z < 0 && h < res) out.copy(C.mud).lerp(C.sand, smoothstep(res - 1.5, res, h));
    else if (above < 0.8 && kz < 0.5) out.copy(C.gravel);
    else out.copy(C.scrub).lerp(C.gravel, 1 - smoothstep(0.8, 1.6, above));
    if (kz > 0.5) {
      if (ad < 1.5) out.copy(C.canal);
      else if (ad < 2.1) out.copy(C.concrete);
      else if (ad < YARD) {
        out.copy(C.yard).multiplyScalar(0.94 + 0.08 * Math.sin(x * 0.9) * Math.sin(z * 1.1)); // patchy concrete
        if (Math.abs(((x + 40) % 4) - 2) < 0.05 || Math.abs(((z + 40) % 4) - 2) < 0.05) out.multiplyScalar(0.85); // slab joints
        if (dc > 2.4 && dc < 3.5) out.copy(C.asphalt);
        if (Math.abs(z - 18) < 0.5 && ad < 3.5) out.copy(C.asphalt);
      }
    }
    out.lerp(C.rock, smoothstep(0.7, 1.3, slope));
  },
  dam: { hp: 1.2, color(r, top, rnd) { return 0.66 + rnd * 0.03 + (top ? 0.1 : 0) + (r % 4 === 0 ? -0.05 : 0); }, tint: [0.99, 0.99, 0.97] },
  build(k) {
    const { rand } = k;
    // Main hall with two smokestacks behind it.
    k.place(makeHall(k, 4.5, 7, 2.4), -7, 12.5, { kind: 'building', colors: [0xb8afa0, 0x6f767d], density: 2.4 });
    for (const [z, H] of [[10, 7.5], [14.6, 6]]) {
      const s = makeStack(k, H);
      k.place(s, -10.6, z, { kind: 'tower', colors: [0xc9c4bb, 0xb03a2e] });
      k.smoke(k.last, s, s.userData.top, 1.9);
    }
    k.place(makeOffice(k), -6.4, 19.6, { kind: 'building', colors: [0xe4ddd0, 0x6f767d], density: 2.4 });
    // Empty steel tanks tear off their footings in one piece and float.
    for (const [x, z] of [[6.2, 6.8], [8.6, 6.8], [7.4, 9.1]]) k.place(makeTank(k, 1.0, 1.9), x, z, { kind: 'building', colors: [0xd8dde0], shatter: false, density: 0.35 });
    const wh = k.makeHouse(3, 5, 1.5, k.mat(0x8d9aa6), k.mat(0x5b6670, { roughness: 0.6 }), { chimney: false, windows: false, roofPitch: 0.25 });
    wh.add(k.box(0.04, 1.1, 1.8, k.mat(0x3d4247), -1.51, 0.55, 0)); // loading door
    k.place(wh, 9.6, 12.9, { kind: 'building', rot: -Math.PI / 2, colors: [0x8d9aa6, 0x5b6670], r: 2.6, density: 1.2 }); // steel-clad
    // Shipping containers, some stacked: they float off first.
    const cColors = [0xc0392b, 0x2e86c1, 0x27ae60, 0xd68910, 0x7d3c98, 0x566573];
    const cMats = cColors.map((c) => k.mat(c, { roughness: 0.7 }));
    for (const x of [5.2, 6.3, 7.4, 8.5, 9.6]) for (const z of [20.6, 23]) {
      if (rand() < 0.18) continue;
      const levels = rand() < 0.4 ? 2 : 1;
      for (let l = 0; l < levels; l++) {
        const n = Math.floor(rand() * cColors.length);
        const box = k.withShadows(k.box(0.85, 0.85, 2.1, cMats[n], 0, 0.42 + l * 0.86, 0));
        const g = new THREE.Group(); g.add(box);
        k.place(g, x, z + (rand() - 0.5) * 0.2, { kind: 'small', rot: (rand() - 0.5) * 0.08, colors: [cColors[n]], r: 1.4 });
      }
    }
    k.bridge(18, { deck: k.M.concrete, post: k.M.concrete, rail: k.mat(0xd0a030) });
    k.trees({ count: 90, ok: (x, z, h, dc) => Math.abs(dc) > YARD + 1 || z < 2.5, pine: () => rand() < 0.5 });
    k.rocks({ count: 25, color: 0x7f7c76, ok: (x, z, h, dc) => Math.abs(dc) > YARD + 1.5 || (z < 0 && h > 11.5) });
    k.boat(-3, -10, 0x6e7b85, 1.4);
    k.boat(4, -18, 0xc0392b);
  },
};

export const MAP_LIST = [village, mountains, factory];
export const MAPS = Object.fromEntries(MAP_LIST.map((m) => [m.id, m]));
