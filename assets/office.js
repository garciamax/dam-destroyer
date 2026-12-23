import * as THREE from 'three';
import { num, int, bool, color, damageParams } from './params.js';
import { damageOf, walls, brokenSheet, darker, face, V, rubble } from './parts.js';
import { flatRoof } from './roofs.js';
import { addCanopy } from './extras.js';

// A fan in the lid and louvres on the +x side, on a unit 0.5 x 0.3 x 0.5.
function grille(k, unit) {
  const paint = k.painter(), dark = darker(unit.material, 0.35), light = darker(unit.material, 1.35);
  paint.drum(dark, 0, 0.14, 0.158, 0, 0.17).drum(light, 0, 0.158, 0.168, 0, 0.045);
  paint.box(light, -0.17, 0.17, 0.158, 0.166, -0.012, 0.012).box(light, -0.012, 0.012, 0.158, 0.166, -0.17, 0.17);
  for (const y of [-0.075, -0.015, 0.045]) paint.box(dark, 0.24, 0.262, y, y + 0.03, -0.18, 0.18);
  paint.on(unit);
}

// A band of windows along each side of one storey block, its sill-to-head middle at y, broken up into panes
// once it is damaged. `door` is the width to leave free in the middle of +x.
function windowBands(k, dmg, W, { w, d, y, height = 0.45, door = 0 }) {
  for (const side of ['+x', '-x', '-z', '+z']) {
    const band = (side[1] === 'x' ? d : w) - 0.4, gap = side === '+x' ? door : 0;
    for (const [from, to] of gap ? [[-band / 2, -gap / 2], [gap / 2, band / 2]] : [[-band / 2, band / 2]]) {
      const length = to - from, mid = (from + to) / 2, lights = Math.max(1, Math.round(length / 0.45)), panes = dmg.level ? lights : 1, slot = length / panes;
      if (length < 0.2) continue;
      for (let n = 0; n < panes; n++) {
        W.fix(side, mid + ((n + 0.5) / panes - 0.5) * length, y, slot * (panes > 1 ? 0.94 : 1), height, k.glass(),
          { glass: true, trim: 'band', frame: k.M.concrete, slot, split: lights / panes });
      }
    }
  }
}

// Air conditioning standing on a roof at height y, in a row along z.
function addUnits(g, k, { count, x, y, z, step }) {
  for (let n = 0; n < count; n++) {
    const unit = k.box(0.5, 0.3, 0.5, k.mat(0x8c9197), x, y + 0.15, z - n * step);
    grille(k, unit);
    unit.userData.part = `unit${n}`;
    g.add(unit);
  }
}

// The stepped-back top floors, standing on the lower roof at `base`: a block of their own that comes down whole.
function upperBlock(g, k, dmg, p, { w, d, base, h, floors, first, wall, roof }) {
  const top = new THREE.Group(), y = base + 0.005, high = h - y; // its floor slab stays hidden in the roof below
  top.position.y = y;
  Object.assign(top.userData, { part: 'upper', block: true, density: 2.4 });
  const W = walls(top, k, dmg, { id: 'upper', w, h: high, d, mat: wall, sunk: 0, floors });
  flatRoof(top, k, dmg, { id: 'toproof', w: w + 0.15, d: d + 0.15, y: high + 0.05, mat: roof, h: high, floors, walls: W, inner: { w, d } });
  for (let f = 0; f < floors; f++) windowBands(k, dmg, W, { w, d, y: 0.63 + (first + f) * 0.9 - y, height: 0.42 });
  if (dmg.level < 2) addUnits(top, k, { count: p.units, x: -w * 0.2, y: high + 0.108, z: (p.units - 1) * 0.28, step: 0.56 });
  g.add(top);
}

// What is left of the top floors once they are down: a slab of their wall leaning on the weak side, and a heap.
function fallenTop(g, k, dmg, { w, d, W, uw, ud, wall, roof }) {
  const out = W.strong === '+x' ? -1 : 1, rise = Math.min(1, W.top(out > 0 ? '+x' : '-x') * 0.8), run = 0.55;
  const up = V(-out * run, rise, 0), length = up.length(), frame = face(V(out * rise, run, 0).normalize(), up.normalize(), V(out * (w / 2 + run + 0.06), 0.02, d * 0.08));
  const sheet = brokenSheet(dmg, 'topwall', frame, { L: ud * 0.85, T: 0.11, top: (s, i) => length * (0.8 + 0.45 * dmg.roll(`topwall:jag${i}`)), mat: wall });
  g.add(sheet.mesh);
  sheet.mesh.updateMatrix();
  const paint = k.painter().in(sheet.mesh.matrix.clone().invert().multiply(frame)), dark = k.M.hole.color, lights = Math.max(2, Math.round(ud / 0.6));
  for (let i = 0; i < lights; i++) { // the window openings in it
    const x = ((i + 0.5) / lights - 0.5) * ud * 0.72;
    paint.box(dark, x - 0.14, x + 0.14, length * 0.34, length * 0.68, -0.004, 0.008).box(k.M.concrete.color, x - 0.17, x + 0.17, length * 0.3, length * 0.34, -0.004, 0.04);
  }
  paint.on(sheet.mesh);
  rubble(g, k, dmg, { id: 'top', w: uw, d: ud, mats: [wall, roof] });
}

export default {
  id: 'office', name: 'Office block',
  params: {
    width: num(2.2, 1.6, 5), depth: num(2.6, 2.2, 7), floors: int(2, 1, 8), units: int(1, 0, 3, 'Air conditioning on the roof'),
    wallColor: color('#e4ddd0'), roofColor: color('#6f767d'),
    setback: int(0, 0, 3, 'Top floors that step back, leaving at least one full one'), entrance: bool(false, 'Glass double door under a canopy'),
    ...damageParams,
  },
  presets: {
    tower: { width: 2.4, depth: 2.4, floors: 6, units: 2, wallColor: '#c9ced2' },
    'setback tower': { width: 3, depth: 3.2, floors: 5, setback: 2, entrance: true, units: 2, wallColor: '#e2d3bd', roofColor: '#5b6a73' },
  },
  flood: (p) => ({ kind: 'building', colors: [p.wallColor, p.roofColor], density: 2.4 }),
  build(p, k) {
    const g = new THREE.Group(), dmg = damageOf(p), { width: w, depth: d, floors } = p, h = 0.25 + 0.9 * floors;
    const wall = k.mat(p.wallColor, { pattern: 'concrete' }), roof = k.mat(p.roofColor);
    const back = Math.min(p.setback, floors - 1), full = floors - back, low = 0.25 + 0.9 * full; // height of the full-width part
    const W = walls(g, k, dmg, { w, h: low, d, mat: wall, sunk: 0.25, floors: full });
    flatRoof(g, k, dmg, { w: w + 0.15, d: d + 0.15, y: low + 0.05, mat: roof, h: low, floors: full, walls: W, inner: { w, d }, fittings: !back });
    for (let f = 0; f < full; f++) windowBands(k, dmg, W, { w, d, y: 0.55 + f * 0.9, door: p.entrance && !f ? 1.1 : 0 });
    if (p.entrance) {
      W.fix('+x', 0, 0.4, 0.74, 0.8, k.glass(), { glass: true, trim: 'double', frame: k.M.concrete });
      addCanopy(g, k, dmg, { x: w / 2, y: 0.92, width: 1.15, out: 0.5, mat: roof });
    }
    if (back) {
      const inset = Math.min(0.45, w * 0.16), uw = w - 2 * inset, ud = d - 2 * inset;
      if (dmg.level < 3) upperBlock(g, k, dmg, p, { w: uw, d: ud, base: low + 0.11, h: 0.25 + 0.9 * floors, floors: back, first: full, wall, roof });
      else if (dmg.level === 3) fallenTop(g, k, dmg, { w, d, W, uw, ud, wall, roof });
      else rubble(g, k, dmg, { id: 'top', w: uw, d: ud, mats: [wall, roof] });
    } else if (dmg.level < 2) addUnits(g, k, { count: p.units, x: -0.4, y: h + 0.108, z: 0.6, step: 0.7 });
    rubble(g, k, dmg, { w, d, mats: [wall, roof] });
    return g;
  },
};
