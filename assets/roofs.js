import * as THREE from 'three';
import { brokenSheet, holesFor, beam, darker, face, V } from './parts.js';

// ---------------------------------------------------------------------------
// Roofs, with all destruction levels. Tiles, ridge caps, edge boards and parapets are trim
// children of the roof mesh they sit on, so they fall and break up along with it.
// Slopes are built in a frame with x along the eave, y up the slope and z out of it.
// ---------------------------------------------------------------------------
const T = 0.06; // thickness of a gable roof
const FLOOR = 0.1; // top of the foundation slab

// Tiles, shingles or metal sheets on a slope `len` x `span`. `sheet` is the broken sheet under
// them, if any: nothing goes where it is gone. Missing ones show the dark bare roof (see bareRoof).
export function covering(paint, dmg, key, { kind, mat, len, span, sheet }) {
  const { level } = dmg, metal = kind === 'metal', shingle = kind === 'shingles';
  const size = Math.max(0.18, Math.sqrt((2 * len * span) / 240)); // bigger roofs, bigger tiles
  const rows = Math.min(9, Math.max(2, Math.round(span / (metal ? 0.3 : size)))), ch = span / rows;
  const cols = Math.max(2, Math.round(len / (size * (metal ? 1.8 : shingle ? 0.75 : 1)))), cw = len / cols;
  const tones = [1, metal ? 0.93 : 0.84, metal ? 1.07 : 1.16].map((f) => darker(mat, f)), lip = darker(mat, 0.55), side = darker(mat, 0.7);
  const seam = darker(mat, 1.6);
  // Patches where tiles have come off, at levels 1 and 2.
  const patches = Array.from({ length: level === 1 || level === 2 ? Math.max(2, Math.round(len * span)) : 0 }, (_, n) => {
    const r = dmg.rand(`${key}:tile${n}`);
    return [(r() - 0.5) * len * 0.85, span * (0.12 + r() * 0.76), 0.08 + r() * 0.1];
  }).filter(([, , pr]) => pr > size * 0.3); // small ones can't take a whole big tile with them
  for (let i = 0; i < rows; i++) {
    const y0 = i * ch, y1 = Math.min(span, y0 + ch * (metal ? 1 : 1.25)), shift = !metal && i % 2 ? 0.5 : 0;
    for (let j = 0; j <= cols; j++) {
      const edge = (n) => Math.min(len / 2 - 0.012, Math.max(0.012 - len / 2, (n - shift) * cw - len / 2));
      const x0 = edge(j), x1 = edge(j + 1), r = dmg.rand(`${key}:${i}.${j}`);
      const tone = tones[Math.floor((metal ? dmg.roll(`${key}:bay${j}`) : r()) * 3)], rough = shingle ? 0.009 : 0.012, lift = shingle ? 0.016 : 0.026;
      const za = lift + r() * rough, zb = lift + r() * rough, low = y0 - (i ? 0 : 0.045) - r() * (shingle ? 0.04 : 0.012);
      const room = sheet ? sheet.room(x0, x1, y0, y1) : Infinity; // to the nearest hole or broken edge
      if (metal && j && room > 0) paint.box(seam, x0 - 0.016, x0 + 0.016, y0, y1, 0, 0.034); // standing seam
      if (x1 - x0 < 0.04 || room <= 0) continue;
      const under = patches.some(([px, py, pr]) => (px >= x0 && px < x1 && py >= y0 && py < y0 + ch) || Math.hypot(((x0 + x1) / 2 - px) / 1.25, (y0 + y1) / 2 - py) < pr);
      const loose = level > 1 && r() < (room < size ? (metal ? 0.25 : 0.4) : level === 3 ? 0.2 : metal ? 0 : 0.03);
      if (under || loose) continue;
      if (metal) paint.face(tone, [x0, y0, 0.006], [x1, y0, 0.006], [x1, y1, 0.006], [x0, y1, 0.006]);
      else { // a wedge: thick at the lower edge, thinning under the course above
        const a = x0 + 0.004, b = x1 - 0.004;
        paint.face(tone, [a, low, za], [b, low, zb], [b, y1, 0.008], [a, y1, 0.008])
          .face(lip, [a, low, 0], [b, low, 0], [b, low, zb], [a, low, za])
          .face(side, [a, low, 0], [a, low, za], [a, y1, 0.008])
          .face(side, [b, low, zb], [b, low, 0], [b, y1, 0.008]);
      }
    }
  }
}

// The body of a covered roof is dark, for where the covering is gone, but breaks into shards of its colour.
const bareRoof = (k, mat, cover) => k.mat(darker(mat, cover === 'metal' ? 0.45 : 0.35), { roughness: 1, pattern: 'planks' });

// Both gable triangles of a sound roof, in the wall's own material so that its pattern runs on up.
// Their origin is the wall block's, so courses meet at the eaves.
function gableEnds(roof, W, h, apex, x, z, ends) {
  const pos = [];
  for (const s of ends) {
    const tri = [[-x, h - W.mid, s * z], [x, h - W.mid, s * z], [0, apex - W.mid, s * z]];
    pos.push(...tri.flat(), ...tri.reverse().flat()); // both sides, for when it is off
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, W.mat);
  m.position.y = W.mid;
  Object.assign(m.userData, { trim: 'roof', flat: true, own: true });
  roof.add(m);
}

// Gable roof with its ridge along z, on walls of w x h x d with `o` of overhang.
// `cover` is 'tiles', 'shingles' or 'metal'; `frame` paints the boards along its edges.
// With `join`, the +z end runs that far past the wall into another building: no gable or boards there.
// Returns the mesh that carries the +x slope and, at level 2, its sheet.
export function gableRoof(g, k, dmg, { w, d, h, rise, overhang: o, mat, floors, walls: W, id = 'roof', cover = 'tiles', frame = k.M.trim, join }) {
  const joined = join !== undefined, len = joined ? d + o + join : d + 2 * o, zc = joined ? (join - o) / 2 : 0, ends = joined ? [-1] : [-1, 1];
  const { level } = dmg, hw = w / 2 + o, span = Math.hypot(hw, rise), tan = rise / hw;
  if (level === 4) return {};
  if (level === 3) { fallenRoof(g, k, dmg, { w, d, h, floors, span, mat, walls: W, id, cover }); return {}; }
  const drop = (T * span) / hw; // the inside of the ridge sits this far below the outside
  // The gable walls, set back under the roof's edge; their tops end inside the thickness of the roof.
  const xg = Math.min(w / 2 - 0.002, hw * (1 - drop / 2 / rise)), zg = Math.min(d / 2, len / 2 - 0.02), apex = h + rise - drop / 2;
  const front = {};
  const extrude = (points, depth, z, material) => {
    const geo = new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))), { depth, bevelEnabled: false });
    geo.translate(0, 0, z);
    const m = new THREE.Mesh(geo, material);
    m.userData.density = 0.7; // timber roof frame: floats off when it survives the fall
    g.add(m);
    return m;
  };

  // The ridge cap, edge boards and covering of one slope, on the roof mesh that carries it.
  const dress = (paint, s, m, sheet) => {
    const key = `${id}${s}`, board = frame.color, e = len / 2;
    m.updateMatrix();
    paint.in(m.matrix.clone().invert().multiply(face(V(s * rise, hw, 0).normalize(), V(-s * hw, rise, 0).normalize(), V(s * hw, h, zc))));
    covering(paint, dmg, key, { kind: cover, mat, len, span, sheet });
    // Boards that run up to the ridge are mitred there to meet those of the other slope.
    const toRidge = (color, x0, x1, y, z0, z1, z2 = z1) => paint.hexa(color, [
      [x0, y, z0], [x1, y, z0], [x1, span + z0 * tan, z0], [x0, span + z0 * tan, z0],
      [x0, y, z1], [x1, y, z2], [x1, span + z2 * tan, z2], [x0, span + z1 * tan, z1]]);
    paint.box(board, -e + 0.004, e - 0.004, -0.03, 0.006, -T - 0.004, 0.012); // fascia
    for (const x of joined ? [s > 0 ? e - 0.032 : -e - 0.002] : [-e - 0.002, e - 0.032]) toRidge(board, x, x + 0.034, -0.034, -T - 0.006, 0.038);
    const count = Math.max(3, Math.round(len / 0.24)), step = (len + 0.03) / count, metal = cover === 'metal', gap = metal ? 0 : 0.006;
    for (let n = 0; n < count; n++) {
      const x = -e - 0.015 + n * step, piece = s > 0 ? n : count - 1 - n; // the same pieces are lost on both sides
      if (dmg.roll(`${id}:cap${piece}`) < [0, 0.15, 0.35][level] || (sheet && sheet.room(x, x + step, span - 0.1, span) <= 0)) continue;
      toRidge(darker(mat, 0.72), x + gap, x + step - gap, span - 0.09, 0.012, metal ? 0.034 : 0.048, metal ? 0.034 : 0.062);
    }
  };

  if (level < 2) {
    const eave = [hw - (T * rise) / span, h - (T * hw) / span];
    const roof = extrude([[-hw, h], [0, h + rise], [hw, h], eave, [0, h + rise - drop], [-eave[0], eave[1]]], len, zc - len / 2, bareRoof(k, mat, cover));
    roof.userData.part = id; roof.userData.shards = mat.color;
    gableEnds(roof, W, h, apex, xg, zg, ends);
    const paint = k.painter();
    for (const s of [1, -1]) dress(paint, s, roof);
    paint.on(roof);
    front.mesh = roof;
  } else {
    for (const s of ends) extrude([[-xg, h], [xg, h], [0, apex]], 0.05, s > 0 ? zg - 0.05 : -zg, W.mat).userData.part = `${id.replace('roof', 'gable')}${s}`;
    for (const s of [1, -1]) {
      const key = `${id}${s}`, frameOf = face(V(s * rise, hw, 0).normalize(), V(-s * hw, rise, 0).normalize(), V(s * hw, h, zc));
      const sheet = brokenSheet(dmg, key, frameOf, { L: len, T, top: () => span, jagged: false, mat: bareRoof(k, mat, cover), holes: holesFor(dmg, key, len, span, 0.65, 1, s > 0) });
      Object.assign(sheet.mesh.userData, { density: 0.7, part: key, shards: mat.color });
      g.add(sheet.mesh);
      const paint = k.painter();
      dress(paint, s, sheet.mesh, sheet);
      paint.on(sheet.mesh);
      if (s > 0) Object.assign(front, { mesh: sheet.mesh, sheet });
    }
  }
  return front;
}

// Level 3: a sheet of roof that slid off its beams. It leans on the strong wall with its foot on the floor below.
export function fallenRoof(g, k, dmg, { w, d, h, floors = 1, span, mat, walls: W, id = 'roof', cover }) {
  const out = W.strong === '+x' ? 1 : -1, iw = w - 2 * W.thickness, D = d - 2 * W.thickness, yTop = W.top(W.strong) - 0.02;
  let foot = FLOOR;
  for (let f = 1; f < floors; f++) if ((f * h) / floors < yTop - 0.3) foot = (f * h) / floors + 0.05;
  const dy = Math.min(yTop - foot, span * 0.85), dx = Math.min(iw * 0.95, Math.sqrt(span * span - dy * dy));
  const slope = V(out * dx, dy, 0), L = slope.length(), up = slope.normalize(), normal = V(-out * up.y, out * up.x, 0);
  const frame = face(normal, up, V(out * (iw / 2) - out * dx, yTop - dy, 0));
  const sheet = brokenSheet(dmg, id, frame, {
    L: D * 0.94, T, mat: cover ? bareRoof(k, mat, cover) : mat, top: (s, i) => L * (0.62 + 0.38 * dmg.roll(`${id}:edge${i}`)), holes: holesFor(dmg, id, D * 0.94, L * 0.6, 0.6, 0.8),
  });
  Object.assign(sheet.mesh.userData, { density: mat.userData.density ?? 0.7, shards: mat.color });
  g.add(sheet.mesh);
  if (cover) {
    sheet.mesh.updateMatrix();
    const paint = k.painter().in(sheet.mesh.matrix.clone().invert().multiply(frame));
    covering(paint, dmg, id, { kind: cover, mat, len: D * 0.94, span: L, sheet });
    paint.on(sheet.mesh);
  }
  for (let n = 0, count = Math.min(6, Math.max(3, Math.round(d / 0.8))); n < count; n++) { // rafters sticking out of the wreck
    const r = dmg.rand(`${id}:beam${n}`), z0 = ((n + 0.5) / count - 0.5) * D;
    const lo = V(-out * iw * (0.1 + 0.35 * r()), foot, z0 + (r() - 0.5) * 0.3), hi = V(out * iw * (0.1 + 0.38 * r()), foot + dy * (0.6 + 0.6 * r()), z0 + (r() - 0.5) * 0.4);
    g.add(beam(k, lo, hi));
  }
}

// Flat roof slab, w x d and `thick`, centred on height y, with a parapet and, as `fittings`, a hatch and a vent.
export function flatRoof(g, k, dmg, { w, d, y, thick = 0.12, mat, h, floors, walls: W, inner, id = 'roof', fittings = true }) {
  const { level } = dmg;
  if (level === 4) return;
  if (level === 3) { fallenRoof(g, k, dmg, { w: inner.w, d: inner.d, h, floors, span: w, mat, walls: W, id }); return; }
  // Across the top of the slab: x as in the world, y towards -z, z up from the surface.
  const frame = face(V(0, 1, 0), V(0, 0, -1), V(0, y + thick / 2, d / 2));
  let m, sheet;
  if (level < 2) m = k.box(w, thick, d, mat, 0, y, 0);
  else m = (sheet = brokenSheet(dmg, id, frame, { L: w, T: thick, top: () => d, jagged: false, mat, holes: holesFor(dmg, id, w, d, 0.7, 0.85, true) })).mesh;
  m.userData.part = id;
  g.add(m);
  m.updateMatrix();
  const paint = k.painter().in(m.matrix.clone().invert().multiply(frame));
  const stands = (x0, x1, y0, y1) => !sheet || sheet.room(x0, x1, y0, y1) > 0;

  // The parapet, in short lengths so it can be missing where the roof has gone. `u` runs along a side, `v` inwards.
  const high = 0.17, pt = 0.09, rim = 0.025, edge = w / 2 - 0.004;
  const sides = [
    [-edge, edge, (u, v) => [u, 0.004 + v]], [-edge, edge, (u, v) => [u, d - 0.004 - v]],
    [0.004 + pt, d - 0.004 - pt, (u, v) => [-edge + v, u]], [0.004 + pt, d - 0.004 - pt, (u, v) => [edge - v, u]],
  ];
  sides.forEach(([from, to, at], side) => {
    const count = Math.max(1, Math.round((to - from) / 0.3)), step = (to - from) / count;
    for (let n = 0; n < count; n++) {
      const u0 = from + n * step, u1 = u0 + step, r = dmg.roll(`${id}:parapet${side}.${n}`);
      const box = (color, a, b, v0, v1, z0, z1) => {
        const p = at(a, v0), q = at(b, v1);
        paint.box(color, Math.min(p[0], q[0]), Math.max(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[1], q[1]), z0, z1);
      };
      const [ax, ay] = at(u0, 0), [bx, by] = at(u1, pt);
      if (!stands(Math.min(ax, bx), Math.max(ax, bx), Math.min(ay, by), Math.max(ay, by)) || (level === 2 && r < 0.15)) continue;
      box(W.mat.color, u0, u1, 0, pt, -0.004, high);
      if (level && r > 1 - level * 0.12) continue; // coping stone gone
      // The coping of the long sides runs over the corners; the others stop short of it.
      const over = side < 2 ? rim : -0.015;
      box(k.M.concrete.color, n ? u0 + 0.004 : u0 - over, n < count - 1 ? u1 - 0.004 : u1 + over, -rim, pt + 0.015, high, high + 0.04);
    }
  });

  const lid = darker(mat, 1.5), curb = k.M.concrete.color, x = w * 0.22;
  if (fittings && stands(x - 0.2, x + 0.2, d * 0.68 - 0.2, d * 0.68 + 0.2)) { // roof hatch
    paint.box(curb, x - 0.18, x + 0.18, d * 0.68 - 0.18, d * 0.68 + 0.18, -0.004, 0.07)
      .box(lid, x - 0.2, x + 0.2, d * 0.68 - 0.2, d * 0.68 + 0.2, 0.07, 0.1)
      .box(curb, x - 0.06, x + 0.06, d * 0.68 - 0.16, d * 0.68 - 0.12, 0.1, 0.125);
  }
  if (fittings && stands(x - 0.09, x + 0.09, d * 0.4 - 0.09, d * 0.4 + 0.09)) { // vent pipe with a rain cap
    paint.box(curb, x - 0.05, x + 0.05, d * 0.4 - 0.05, d * 0.4 + 0.05, -0.004, 0.2).box(lid, x - 0.09, x + 0.09, d * 0.4 - 0.09, d * 0.4 + 0.09, 0.2, 0.235);
  }
  paint.on(m);
}

// A slab and two pots on a chimney stack of `side` square and `high`; they are its children and fall with it.
export function chimneyTop(k, stack, side, high, potMat) {
  const top = high / 2, c = side / 2 + 0.03, pot = darker(potMat, 1.15), soot = k.M.hole.color;
  const paint = k.painter().box(k.M.concrete.color, -c, c, top - 0.01, top + 0.05, -c, c);
  for (const z of [-0.05, 0.05]) paint.drum(pot, 0, top + 0.05, top + 0.14, z, 0.042).drum(soot, 0, top + 0.14, top + 0.144, z, 0.028);
  paint.on(stack, 'chimney');
}
