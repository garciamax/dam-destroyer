import * as THREE from 'three';
import { num, int, color, bool, damageParams } from './params.js';
import { V, damageOf, walls, roundTower, darker, face, rubble, around, about, strut, joined, railing } from './parts.js';
import { flatRoof } from './roofs.js';

const DECK = 0.06, SILL = 0.18, SLAB = 0.08, LOBBY = 0.95; // platform, wall under the glass, cab roof, height of the low building

// Facet i of an n-sided drum from radius r0 at y0 to r1 at y1: its frame (x along, y up the facet, z out), its
// length and half its width at a height y in that frame.
function facet(i, n, r0, r1, y0, y1) {
  const a = ((i + 0.5) / n) * Math.PI * 2, c = Math.cos(Math.PI / n), lo = around(a, r0 * c, y0), up = around(a, r1 * c, y1).sub(lo), length = up.length();
  up.normalize();
  return { frame: face(V(0, 1, 0).cross(around(a, 1)).cross(up).normalize(), up, lo), length, half: (y) => (r0 + ((r1 - r0) * y) / length) * Math.sin(Math.PI / n) };
}
// Turn that makes a facet of an n-sided drum look to the front, +x. It is facet number `front`.
const facing = (n) => { const front = Math.floor(n / 4); return { front, turn: Math.PI / 2 - ((front + 0.5) / n) * Math.PI * 2 }; };

// Painted bands, stair windows and, without a lobby, the door. On a broken shaft only what is below its rim.
function dressShaft(k, dmg, wall, p, { r0, sunk, foot }) {
  const { level } = dmg, H = p.shaftHeight, n = p.sides, { front } = facing(n), mid = level < 3 ? (H - sunk) / 2 : 0, rim = wall.userData.rim ?? Array(n).fill(H);
  // The shaft tapers from its footing up.
  const rAt = (y) => r0 + ((p.shaftRadius - r0) * (y + sunk)) / (H + sunk), paint = k.painter(), toWall = new THREE.Matrix4().makeTranslation(0, -mid, 0);
  const red = k.mat(p.bandColor).color, high = (H - foot) / (2 * p.bands + 1);
  paint.in(toWall);
  for (let b = 0; b < p.bands && level < 4; b++) for (let i = 0; i < n; i++) {
    const y0 = foot + (2 * b + 1) * high, tops = [i, (i + 1) % n].map((c) => Math.min(y0 + high, rim[c]));
    if (Math.min(...tops) <= y0) continue;
    const at = (c, y) => around((c / n) * Math.PI * 2, rAt(y) + 0.007, y).toArray();
    paint.face(red, at(i, y0), at(i + 1, y0), at(i + 1, tops[1]), at(i, tops[0]));
  }
  const side = (i) => { const f = facet(i, n, rAt(0), rAt(H), 0, H); paint.in(toWall.clone().multiply(f.frame)); return f; };
  const stands = (i, y) => Math.min(rim[i], rim[(i + 1) % n]) > y;
  const pane = k.mat(p.glassColor).color, dark = k.M.hole.color, light = k.M.trim.color;
  for (const i of new Set([front, (front + Math.floor(n / 2)) % n])) {
    const f = side(i), rows = Math.floor((H - foot - 0.2) / 0.8);
    for (let s = 0; s < rows; s++) {
      const y = foot + 0.45 + s * 0.8, w = Math.min(0.09, f.half(y) * 0.6), gone = dmg.roll(`stair${i}.${s}`) < [0, 0.4, 0.8, 1, 1][level];
      if (y + 0.2 > H || !stands(i, y + 0.2)) continue;
      paint.box(light, -w - 0.022, w + 0.022, y - 0.142, y + 0.142, -0.02, 0.02).box(gone ? dark : pane, -w, w, y - 0.12, y + 0.12, 0, 0.026);
    }
  }
  if (!p.lobby && stands(front, 0.8)) {
    const w = Math.min(0.19, side(front).half(0.7) * 0.8);
    paint.box(light, -w - 0.03, w + 0.03, 0, 0.75, -0.02, 0.03).box(level < 2 ? k.M.darkWood.color : dark, -w, w, 0, 0.72, 0, 0.038)
      .box(k.M.stone.color, -w - 0.06, w + 0.06, -0.05, 0.04, 0, 0.14);
  }
  paint.on(wall, 'shaft');
}

// The low building round the foot, reaching out along +z, with the door at the front.
function addLobby(g, k, dmg, p, { r0, wall, roof }) {
  const w = Math.max(1.4, 2 * r0 + 0.5), d = 2 * r0 + 0.3 + p.lobby, at = d / 2 - r0 - 0.15, low = new THREE.Group();
  low.position.z = at;
  const W = walls(low, k, dmg, { id: 'lobby', w, h: LOBBY, d, mat: wall });
  flatRoof(low, k, dmg, { id: 'lobbyroof', w: w + 0.12, d: d + 0.12, y: LOBBY + 0.05, mat: roof, h: LOBBY, floors: 1, walls: W, inner: { w, d }, fittings: false });
  const slots = Math.max(1, Math.floor(d / 0.75)), glazed = { glass: true, trim: 'window' };
  for (let s = 0; s < slots; s++) {
    const c = ((s + 0.5) / slots - 0.5) * d;
    if (s === slots - 1) W.fix('+x', c, 0.37, 0.4, 0.74, k.M.darkWood, { trim: 'door' });
    else W.fix('+x', c, 0.55, 0.42, 0.34, k.glass(), glazed);
    W.fix('-x', c, 0.55, 0.42, 0.34, k.glass(), glazed);
  }
  W.fix('+z', 0, 0.55, Math.min(0.9, w * 0.5), 0.34, k.glass(), glazed);
  g.add(low);
  rubble(g, k, dmg, { id: 'lobby', w, d, z: at, mats: [wall, roof] });
}

// Glass all round, leaning out from radius r0 at y0 to r1 at y1, and the frames between the panes.
// Broken panes leave splinters in their frames.
function glazing(k, dmg, p, { r0, r1, y0, y1 }) {
  const { level } = dmg, n = p.cabSides, pos = [], paint = k.painter(), c = k.M.trim.color, v = V(0, 0, 0);
  for (let i = 0; i < n; i++) {
    const { frame, length: L, half } = facet(i, n, r0, r1, y0, y1), r = dmg.rand(`pane${i}`);
    const flat = (...pts) => { for (const list of level ? [pts, [...pts].reverse()] : [pts]) for (let j = 2; j < list.length; j++) for (const q of [list[0], list[j - 1], list[j]]) pos.push(...v.set(q[0], q[1], 0).applyMatrix4(frame).toArray()); };
    if (r() >= [0, 0.35, 0.8][level]) flat([-half(0), 0], [half(0), 0], [half(L), L], [-half(L), L]);
    else for (const s of [-1, 1]) {
      const a = [s * half(0), 0], b = [s * half(0) * (0.1 + 0.5 * r()), 0], e = L * (0.2 + 0.5 * r()), t = [s * half(e), e];
      if (s < 0) flat(a, b, t); else flat(b, a, t);
    }
    paint.in(frame);
    const m = 0.018, post = (x0, x1) => paint.hexa(c, [-0.012, 0.022].flatMap((z) => [[x0(0), 0, z], [x1(0), 0, z], [x1(L), L, z], [x0(L), L, z]]));
    post((y) => -half(y), (y) => m - half(y));
    post((y) => half(y) - m, half);
    if (half(0) > 0.32 && !(level === 2 && r() < 0.5)) post(() => -m / 2, () => m / 2);
    paint.box(c, -half(0), half(0), 0, 0.025, -0.012, 0.026);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const glass = new THREE.Mesh(geo, k.mat(p.glassColor, { roughness: 0.2, metalness: 0.3, emissive: 0x1a3040 }));
  glass.userData.density = 2.5;
  paint.on(glass, 'frames');
  return glass;
}

// A curved reflector on a turntable, looking along +z, with its feed horn in front.
function radarDish(k, mat, size) {
  const bend = 0.62, arc = size / Math.sin(bend), high = size * 0.5, parts = 7, bars = [], y = high / 2 + 0.05;
  for (let i = 0; i < parts; i++) {
    const a = ((i + 0.5) / parts - 0.5) * 2 * bend, slat = k.box((2 * bend * arc) / parts + 0.008, high * (1 - 0.35 * (a / bend) ** 2), 0.02, mat, Math.sin(a) * arc, y, arc * (0.9 - Math.cos(a)));
    slat.rotation.y = -a;
    bars.push(slat);
  }
  const horn = V(0, y, size * 0.7);
  bars.push(strut(k, V(0, 0.03, -arc * 0.1), horn, 0.022, mat), k.box(0.06, 0.06, 0.06, mat, ...horn), k.box(0.12, 0.08, 0.14 + arc * 0.1, mat, 0, 0.02, -arc * 0.05));
  return joined(bars, mat);
}

// The cab roof with what stands on it: antennas with a warning light and the radar on its mast.
function cabRoof(k, dmg, p, r, mat) {
  const { level } = dmg, top = new THREE.Group(), grey = k.mat(0x6f7478, { metalness: 0.3, roughness: 0.5 });
  top.userData.part = 'roof';
  const slab = k.cylinder(r, r, SLAB, p.cabSides, mat, 0, SLAB / 2, 0);
  k.painter().drum(k.M.trim.color, 0, -SLAB / 2 - 0.012, SLAB / 2 - 0.02, 0, r + 0.014, p.cabSides).on(slab);
  top.add(slab, k.cylinder(r * 0.42, r * 0.5, 0.12, p.cabSides, mat, 0, SLAB + 0.06, 0));
  for (let i = 0; i < p.antennas; i++) {
    const roll = dmg.rand(`antenna${i}`), lost = roll(), high = 0.5 + 0.35 * roll();
    if (level === 2 && lost < 0.5) continue;
    const mast = new THREE.Group(), a = Math.PI * (0.75 + (2 * i) / p.antennas);
    mast.add(k.cylinder(0.009, 0.016, high, 5, grey, 0, high / 2, 0));
    if (!i) mast.add(k.box(0.05, 0.06, 0.05, k.mat(0xe0402f, { emissive: level < 2 ? 0xa01810 : 0 }), 0, high + 0.02, 0));
    mast.position.copy(around(a, r * 0.8, SLAB));
    if (level) mast.rotation.x = (roll() - 0.5) * 0.35 * level;
    mast.userData.part = `antenna${i}`;
    top.add(mast);
  }
  if (p.radar) {
    const high = 0.3, base = SLAB + 0.12, stub = level < 2 ? high : high * 0.6;
    top.add(k.cylinder(0.035, 0.05, stub, 8, grey, 0, base + stub / 2, 0));
    if (level < 2) {
      const dish = new THREE.Group();
      dish.add(radarDish(k, k.mat(p.bandColor), Math.min(0.6, r * 0.45)));
      dish.position.y = base + high;
      dish.userData.part = 'radar';
      dish.userData.spin = { axis: 'y', speed: p.radarSpeed * (level ? 0.4 : 1) };
      top.add(dish);
    }
  }
  return top;
}

// Two crushed discs, the platform and the roof of the cab, with bent frames between them. Lies on its underside.
function crushedCab(k, dmg, p, { deckR, roofR, wall, roof }) {
  const cab = new THREE.Group(), gap = dmg.level === 3 ? 0.3 : 0.12, n = p.cabSides, bars = [];
  cab.add(k.cylinder(deckR, deckR, DECK, n, wall, 0, DECK / 2, 0));
  const lid = k.cylinder(roofR, roofR, SLAB, n, roof, 0.1, DECK + gap + 0.02, 0.06);
  lid.rotation.set(0.1, 0, -0.08);
  cab.add(lid);
  for (let i = 0; i < n; i++) {
    const r = dmg.rand(`bent${i}`), a = (i / n) * Math.PI * 2;
    if (r() < 0.6) bars.push(strut(k, around(a, p.cabRadius, DECK / 2), around(a + (r() - 0.5) * 0.7, p.cabRadius * (0.8 + 0.3 * r()), DECK + gap * (0.8 + 0.3 * r())), 0.03, k.M.trim));
  }
  if (bars.length) cab.add(joined(bars, k.M.trim));
  return cab;
}

// An air traffic control tower: a tapering shaft with a glazed cab on top, radar and antennas on the cab's roof
// and a low building at the foot. The cab tips to its weak side at level 2, and at level 3 it lies at the foot.
export default {
  id: 'controltower', name: 'Control tower',
  params: {
    shaftHeight: num(3.8, 1.5, 10), shaftRadius: num(0.48, 0.3, 1.4, 'At the top'), flare: num(0.14, 0, 0.8, 'How much wider the shaft is at the foot'), sides: int(12, 5, 20, 'Of the shaft'),
    cabRadius: num(0.85, 0.5, 2.2), cabHeight: num(0.5, 0.3, 1.2, 'Height of the glass'), glassLean: num(0.15, 0, 0.5, 'How far the glass leans out'), cabSides: int(8, 5, 16),
    catwalk: num(0.24, 0, 0.6, 'Width of the platform around the cab, with a railing from 0.1'),
    lobby: num(1.4, 0, 4, 'Length of the low building beside the shaft, 0 for none'), bands: int(2, 0, 6, 'Painted bands on the shaft'),
    radar: bool(true), radarSpeed: num(1.4, -4, 4, 'Radians per second'), antennas: int(3, 0, 6),
    wallColor: color('#e6e2d8'), bandColor: color('#c0392b', 'Bands and radar'), roofColor: color('#5b6570'), glassColor: color('#6fa9b8'),
    ...damageParams,
  },
  presets: {
    airfield: { shaftHeight: 1.9, shaftRadius: 0.62, flare: 0, sides: 8, cabRadius: 0.8, catwalk: 0.3, lobby: 2.2, bands: 0, antennas: 2, wallColor: '#d9c9a8', roofColor: '#6b4a3a', bandColor: '#d68910' },
    international: { shaftHeight: 7.5, shaftRadius: 0.6, flare: 0.35, sides: 20, cabRadius: 1.3, cabHeight: 0.65, glassLean: 0.28, cabSides: 12, lobby: 2.6, bands: 0, antennas: 5, wallColor: '#d3d7da', roofColor: '#3e4650' },
  },
  flood: (p) => ({ kind: 'tower', colors: [p.wallColor, p.roofColor], density: 2.4 }),
  build(p, k) {
    const g = new THREE.Group(), dmg = damageOf(p), { level } = dmg, H = p.shaftHeight, R = p.cabRadius, sunk = 0.6, r0 = p.shaftRadius + p.flare;
    const wall = k.mat(p.wallColor, { pattern: 'concrete' }), roof = k.mat(p.roofColor), deckR = R + Math.max(0.04, p.catwalk), roofR = R + p.glassLean + 0.1;
    const low = Math.PI + (dmg.roll('weak') - 0.5) * 1.6; // the weak side, always away from the lobby

    const shaft = new THREE.Group();
    shaft.rotation.y = facing(p.sides).turn;
    g.add(shaft);
    dressShaft(k, dmg, roundTower(shaft, k, dmg, { rTop: p.shaftRadius, rBottom: r0, h: H, sides: p.sides, sunk, mat: wall, id: 'shaft' }), p, { r0, sunk, foot: p.lobby ? LOBBY + 0.2 : 0.3 });
    if (p.lobby) addLobby(g, k, dmg, p, { r0, wall, roof });
    rubble(g, k, dmg, { w: r0 * 2, d: r0 * 2, mats: [wall, roof] });

    // Leaning to `low` by `tilt`, around a point.
    const tip = (at, tilt) => about(at, new THREE.Matrix4().makeRotationAxis(V(Math.cos(low), 0, -Math.sin(low)), tilt));
    if (level > 2) { // down at the foot: propped up against the building, then flat
      const reach = 2 * deckR, prop = r0 + (p.lobby ? 0.2 : 0.02), tilt = level === 3 ? -Math.asin(Math.min(0.75, (H * 0.3) / reach)) : -0.12;
      const cab = crushedCab(k, dmg, p, { deckR, roofR, wall, roof }), edge = around(low, level === 3 ? prop + reach * Math.cos(tilt) : prop + deckR, 0);
      cab.position.copy(edge).sub(around(low, deckR));
      cab.applyMatrix4(tip(edge, tilt));
      g.add(cab);
      return g;
    }

    const cab = new THREE.Group(), neck = Math.max(0.15, Math.abs(R - p.shaftRadius) * 0.8), glass0 = neck + DECK + SILL, glass1 = glass0 + p.cabHeight;
    cab.userData.part = 'cab';
    cab.rotation.y = facing(p.cabSides).turn;
    cab.position.y = H;
    if (level === 2) cab.applyMatrix4(tip(around(low, -p.shaftRadius, H), 0.13)); // sunk into the shaft on that side
    cab.add(k.cylinder(R, p.shaftRadius, neck, p.cabSides, wall, 0, neck / 2, 0));
    const deck = k.cylinder(deckR, deckR, DECK, p.cabSides, k.M.concrete, 0, neck + DECK / 2, 0);
    cab.add(deck, k.cylinder(R, R, SILL, p.cabSides, wall, 0, glass0 - SILL / 2, 0));
    if (p.catwalk >= 0.1) railing(k, dmg, deck, { r: deckR, thick: DECK, sides: p.cabSides, color: darker(k.M.concrete, 0.45) });
    cab.add(glazing(k, dmg, p, { r0: R, r1: R + p.glassLean, y0: glass0, y1: glass1 }));
    if (level) cab.add(k.cylinder(R * 0.6, R * 0.5, 0.2, p.cabSides, k.M.hole, 0, glass0 + 0.1, 0)); // the desk, seen through broken panes
    const top = cabRoof(k, dmg, p, roofR, roof);
    top.position.y = glass1;
    if (level === 2) { top.rotation.z = 0.1; top.position.y -= 0.03; }
    cab.add(top);
    g.add(cab);
    return g;
  },
};
