import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { num, int, bool, color, pick, damageParams } from './params.js';
import { V, damageOf, roundTower, darker, rubble } from './parts.js';

const UP = V(0, 1, 0), SUNK = 0.5, FOOT = 0.08, DECK = 0.08; // depth of the footings, their height above ground, thickness of the platform
const around = (a, r, y = 0) => V(Math.sin(a) * r, y, Math.cos(a) * r); // a = 90 degrees is the front, +x

// `turn` around a point instead of the origin.
const about = (at, turn) => new THREE.Matrix4().makeTranslation(at.x, at.y, at.z).multiply(turn).multiply(new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z));

// A straight bar from a to b.
function strut(k, a, b, size, mat) {
  return span(k.box(size, a.distanceTo(b), size, mat), a, b);
}
// A post: a steel tube, or square timber with four sides. A cylinder either way, so that wreck.js topples it.
function post(k, a, b, size, mat, sides) {
  const r = sides === 4 ? size * Math.SQRT1_2 : size / 2, m = k.cylinder(r, r, a.distanceTo(b), sides, mat);
  if (sides === 4) m.geometry.rotateY(Math.PI / 4);
  return span(m, a, b);
}
function span(m, a, b) {
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
  return m;
}
// Several bars as one mesh.
function joined(bars, mat) {
  const m = new THREE.Mesh(mergeGeometries(bars.map((b) => { b.updateMatrix(); return b.geometry.applyMatrix4(b.matrix); })), mat);
  for (const b of bars) b.geometry.dispose();
  return m;
}

// A round tank on splayed, cross-braced legs, with a walkway, a ladder at the front and a pipe down the middle.
// One leg is the weak one: the tank tips towards it at level 2, and at level 3 it has buckled.
export default {
  id: 'watertower', name: 'Water tower',
  params: {
    tank: pick('timber', ['timber', 'steel'], 'Hooped staves on wooden legs, or welded plates on steel tubes'),
    tankRadius: num(0.75, 0.45, 2), tankHeight: num(1.1, 0.6, 3), roofHeight: num(0.42, 0.1, 1.5), sides: int(12, 6, 20),
    legs: int(4, 3, 8), legHeight: num(2.2, 0.8, 7), legSpread: num(0.3, 0, 1.2, 'How much further out the feet stand than the tops'),
    braces: int(2, 0, 5, 'Tiers of cross bracing'), walkway: num(0.2, 0, 0.6, 'Width of the platform around the tank, with a railing from 0.1'), ladder: bool(true),
    tankColor: color('#9a6b42'), roofColor: color('#5f6f7a'), frameColor: color('#5d4029', 'Legs, braces, ladder and railing'),
    ...damageParams,
  },
  presets: {
    'steel tank': { tank: 'steel', tankRadius: 1, tankHeight: 1.3, roofHeight: 0.3, sides: 20, legs: 6, legHeight: 3.2, tankColor: '#d8dde0', roofColor: '#2f6fa8', frameColor: '#6b747b' },
    'railway tank': { tankRadius: 0.95, tankHeight: 1, legHeight: 1.4, legSpread: 0.12, braces: 1, tankColor: '#7d3f2c', roofColor: '#4a4f57' },
  },
  flood: (p) => ({ kind: 'tower', colors: [p.tankColor, p.frameColor], density: p.tank === 'steel' ? 1.2 : 0.65 }),
  build(p, k) {
    const g = new THREE.Group(), dmg = damageOf(p), { level } = dmg, steel = p.tank === 'steel', R = p.tankRadius, H = p.tankHeight, n = p.legs;
    const metal = { metalness: 0.3, roughness: 0.45 };
    const tankMat = k.mat(p.tankColor, steel ? metal : { pattern: 'planks' }), roofMat = k.mat(p.roofColor, { roughness: 0.6 }), frame = k.mat(p.frameColor, steel ? metal : { flatShading: true }), corners = steel ? 8 : 4;
    const thick = 0.06 + 0.055 * R, topR = R * 0.88, footR = topR + p.legSpread, top = p.legHeight - DECK;
    const angle = (i) => Math.PI / 2 + ((i + 0.5) / n) * Math.PI * 2; // the front is always between two legs
    const weak = Math.floor(dmg.roll('weak') * n), low = angle(weak);

    // How the tank has tipped over its strong side. The legs follow it, so nothing hangs in the air.
    const tilt = [0, 0, 0.07, Math.asin(Math.min(0.42, (0.17 * p.legHeight) / topR)), 0.16][level];
    const pivot = level === 4 ? V(0, 0, 0) : around(low, -topR, top);
    const tip = about(pivot, new THREE.Matrix4().makeRotationAxis(V(Math.cos(low), 0, -Math.sin(low)), tilt));

    const feet = Array.from({ length: n }, (_, i) => around(angle(i), footR, FOOT));
    g.add(joined(feet.map((f) => k.box(thick * 2.2, SUNK + FOOT, thick * 2.2, k.M.concrete, f.x, (FOOT - SUNK) / 2, f.z)), k.M.concrete));

    // --- legs and bracing ---
    const lines = feet.map((foot, i) => {
      const end = around(angle(i), topR, top), full = foot.distanceTo(end), side = Math.cos(angle(i) - low);
      end.applyMatrix4(tip);
      if (level < 2 || side < 0.3) return [foot, end];
      const bulge = Math.min(0.2 * full, 0.35 * Math.sqrt(Math.max(0, full ** 2 - foot.distanceTo(end) ** 2)));
      return [foot, foot.clone().lerp(end, 0.4 + 0.2 * dmg.roll(`knee${i}`)).add(around(angle(i), bulge)), end];
    });
    if (level < 4) lines.forEach((pts) => { for (let s = 1; s < pts.length; s++) g.add(post(k, pts[s - 1], pts[s], thick, frame, corners)); });
    else feet.forEach((foot, i) => { // stumps, and what broke off them
      const r = dmg.rand(`leg${i}`), a = angle(i) + (r() - 0.5) * 2, at = around(a, footR * (0.5 + r() * 0.8), thick / 2), L = Math.min(p.legHeight * 0.6, 0.5 + r() * 0.8);
      g.add(post(k, foot, foot.clone().add(V((r() - 0.5) * 0.15, 0.1 + r() * 0.3, (r() - 0.5) * 0.15)), thick, frame, corners));
      g.add(post(k, at, at.clone().add(around(r() * 6.28, L, r() * 0.12)), thick, frame, corners));
    });
    // Point on leg i, t = 0..1 of the way up, also where it has buckled.
    const onLeg = (i, t) => {
      const pts = lines[i % n];
      if (pts.length === 2) return pts[0].clone().lerp(pts[1], t);
      const knee = (pts[1].y - pts[0].y) / (pts[2].y - pts[0].y);
      return t < knee ? pts[0].clone().lerp(pts[1], t / knee) : pts[1].clone().lerp(pts[2], (t - knee) / (1 - knee));
    };
    for (let t = 0; t < p.braces && level < 4; t++) for (let i = 0; i < n; i++) {
      const name = `brace${t}-${i}`, r = dmg.rand(name), left = r(), hit = level === 3 && (i === weak || (i + 1) % n === weak);
      if (hit || left < [0, 0, 0.2, 0.5][level]) continue;
      const lo = (t + 0.06) / p.braces, hi = (t + 0.94) / p.braces, thin = thick * 0.5, bars = [strut(k, onLeg(i, hi), onLeg(i + 1, hi), thin * 1.3, frame)];
      if (r() >= [0, 0.2, 0.35, 0.6][level]) bars.push(strut(k, onLeg(i, lo), onLeg(i + 1, hi), thin, frame));
      if (r() >= [0, 0.2, 0.35, 0.6][level]) bars.push(strut(k, onLeg(i + 1, lo), onLeg(i, hi), thin, frame));
      const bay = joined(bars, frame);
      bay.userData.part = name;
      g.add(bay);
    }
    if (level < 4) g.add(post(k, V(0, -0.3, 0), V(0, top, 0).applyMatrix4(tip), 0.07 + 0.06 * R, k.mat(0x6f7478, { metalness: 0.3, roughness: 0.5 }), 8));

    // --- tank, all in a group that tips as a whole and has one of its facets facing the front ---
    const head = new THREE.Group(), step = (Math.PI * 2) / p.sides, front = Math.floor(p.sides / 4), deckR = R + Math.max(0.05, p.walkway);
    head.rotation.y = Math.PI / 2 - (front + 0.5) * step;
    if (level < 4) head.position.y = p.legHeight;
    else head.position.copy(around(low, R * 0.35, FOOT)); // came down on the weak side
    head.applyMatrix4(tip);
    g.add(head);
    const shell = roundTower(head, k, dmg, { rTop: R, rBottom: R, h: H, sides: p.sides, sunk: 0, mat: tankMat, floorMat: tankMat, id: 'tank' });
    const band = steel ? darker(tankMat, 0.75) : new THREE.Color(0x3f4246), hoops = Math.max(2, Math.round(H / (steel ? 0.45 : 0.27)));
    if (level < 3) {
      const paint = k.painter();
      for (let i = 0; i < hoops; i++) {
        if (dmg.roll(`hoop${i}`) < [0, 0.2, 0.45][level]) continue;
        const y = H * ((i + 0.5) / hoops - 0.5);
        paint.drum(band, 0, y - 0.016, y + 0.016, 0, R + 0.018, p.sides);
      }
      paint.on(shell, 'hoops');

      const roof = k.cone(R + 0.1, p.roofHeight, p.sides, roofMat, 0, H + p.roofHeight / 2, 0), h = p.roofHeight / 2;
      k.painter()
        .drum(darker(roofMat, 0.65), 0, -h - 0.04, -h + 0.02, 0, R + 0.125, p.sides) // eaves ring
        .drum(darker(roofMat, 0.8), 0, h - 0.07, h + 0.05, 0, 0.07) // vent
        .on(roof);
      if (level === 2) { roof.rotation.z = 0.09; roof.position.x += 0.06; roof.position.y += 0.09 * R; } // slipped, one side still on the rim
      roof.userData.part = 'roof';
      head.add(roof);
    } else {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(R + 0.018, 0.016, 4, p.sides * 2).rotateX(Math.PI / 2 + 0.03), k.mat(band.getHex()));
      hoop.position.copy(around(low + 0.9, footR, 0.05));
      hoop.userData.debris = true; // sprung off, lying on the ground
      g.add(hoop);
    }
    if (level < 4) {
      const deck = k.cylinder(deckR, deckR, DECK, p.sides, steel ? frame : k.M.wood, 0, -DECK / 2, 0);
      head.add(deck);
      if (p.walkway >= 0.1 && level < 3) { // railing, open at the ladder
        const paint = k.painter(), c = frame.color, r = deckR - 0.03, high = 0.2, half = r * Math.sin(step / 2);
        for (let i = 0; i < p.sides; i++) {
          if ((p.ladder && i === front) || dmg.roll(`rail${i}`) < [0, 0.1, 0.4][level]) continue;
          paint.in(new THREE.Matrix4().makeRotationY((i + 0.5) * step).setPosition(around((i + 0.5) * step, r * Math.cos(step / 2), DECK / 2)));
          for (const s of [-1, 1]) paint.box(c, s * half - 0.012, s * half + 0.012, 0, high, -0.012, 0.012);
          for (const y of [high * 0.5, high]) paint.box(c, -half, half, y - 0.01, y + 0.01, -0.01, 0.01);
        }
        paint.on(deck, 'railing', false);
      }
    }

    if (p.ladder && level < 3) {
      const x = deckR * Math.cos(step / 2) + 0.025, w = Math.min(0.2, 2 * deckR * Math.sin(step / 2)) / 2;
      const foot = V(Math.max(x, footR * Math.cos(Math.PI / n) + thick), -0.1, 0), end = V(x, p.legHeight + 0.2, 0), L = foot.distanceTo(end), bars = [];
      for (const z of [-w, w]) bars.push(strut(k, V(0, -L, z), V(0, 0, z), 0.028, frame)); // hangs down from its top end
      const rungs = Math.round(L / 0.13);
      for (let i = 1; i < rungs; i++) {
        if (dmg.roll(`rung${i}`) >= [0, 0.12, 0.35][level]) bars.push(strut(k, V(0, (i / rungs - 1) * L, -w), V(0, (i / rungs - 1) * L, w), 0.02, frame));
      }
      const ladder = joined(bars, frame);
      ladder.position.copy(end);
      ladder.quaternion.setFromUnitVectors(UP, end.clone().sub(foot).normalize());
      if (level === 2) ladder.applyMatrix4(about(end, new THREE.Matrix4().makeRotationZ(0.2)).premultiply(tip)); // its foot has swung out
      ladder.userData.part = 'ladder';
      g.add(ladder);
    }
    rubble(g, k, dmg, { w: footR * 1.7, d: footR * 1.7, mats: [tankMat, roofMat], timber: !steel, floor: 0 });
    return g;
  },
};
