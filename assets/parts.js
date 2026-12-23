import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './params.js';
import { roughen } from './kit.js';

// ---------------------------------------------------------------------------
// Building parts that know how to break (roofs are in roofs.js). A building made
// from these gets all its destruction levels for free:
//
//   0 Intact     solid blocks, exactly what wreck.js expects
//   1 Cracked    cracks, bare patches, missing tiles, some windows out
//   2 Damaged    hollow walls with holes, a holed roof, chimney gone
//   3 Ruined     broken walls, roof fallen in, beams and rubble
//   4 Destroyed  wall stumps on the foundation under a heap of rubble
//
// All randomness is looked up by name through dmg.roll('some name'), so it does not
// depend on the order of calls or on the level: a hole at level 2 is still there,
// bigger, at level 3.
//
// Marks left on meshes for wreck.js:
//   userData.part    name of a piece that visibly falls off when a later level lacks it
//   userData.panel   broken sheet: { L, H, T, inside(x, y) } in the mesh's own frame
//   userData.wall    this panel is a standing wall, so it topples
//   userData.trim    frames, sills, shutters, tiles and the like: they only ride along with a wall or their parent mesh
//   userData.shards  colour of the pieces it breaks into, if not that of its material
//   userData.rim     broken round tower: height left at each corner; topples if it stands on the ground
//   userData.decal / debris   surface marks and loose rubble, never turned into wreckage
// ---------------------------------------------------------------------------
export function damageOf(p) {
  const gen = (key) => {
    let h = 2166136261 ^ Math.imul(p.damageSeed, 2654435761);
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    return mulberry32(h);
  };
  return { level: p.damage, rand: gen, roll: (key) => gen(key)() };
}

const lerp = (a, b, t) => a + (b - a) * t;
export const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
// Frame of a flat face: `out` is its normal, `up` runs up along it, x follows from those.
export const face = (out, up, origin) => new THREE.Matrix4().makeBasis(up.clone().cross(out), up, out).setPosition(origin);
const setFrame = (mesh, frame, x, y, z) => { mesh.quaternion.setFromRotationMatrix(frame); mesh.position.set(x, y, z).applyMatrix4(frame); return mesh; };

// A sheet with an uneven top edge and holes, T thick, standing on y = 0 of its frame with its
// outer face at z = 0. `top(t)` is the height along its length, t = 0..1. Returns { mesh, solid(x, y), room(...), low }.
export function brokenSheet(dmg, key, frame, { L, T, top, jagged = true, holes = [], mat }) {
  const n = jagged ? Math.max(3, Math.round(L / 0.2)) : 1;
  const hs = Array.from({ length: n + 1 }, (_, i) => Math.max(0.03, top(i / n, i)));
  const heightAt = (x) => { const f = Math.min(n - 1e-6, Math.max(0, (x / L + 0.5) * n)), i = Math.floor(f); return lerp(hs[i], hs[i + 1], f - i); };
  const H = Math.max(...hs);
  const shape = new THREE.Shape([V(-L / 2, 0), V(L / 2, 0), ...hs.map((h, i) => V(-L / 2 + (L * i) / n, h)).reverse()].map((p) => new THREE.Vector2(p.x, p.y)));
  const cut = [];
  holes.forEach((o, i) => {
    const r = dmg.rand(`${key}:hole${i}`);
    const pts = Array.from({ length: 9 }, (_, a) => { const s = o.r * (0.68 + r() * 0.32), b = (a / 9) * Math.PI * 2; return new THREE.Vector2(o.x + Math.cos(b) * s, o.y + Math.sin(b) * s); });
    if (pts.some((p) => Math.abs(p.x) > L / 2 - 0.05 || p.y < 0.05 || p.y > heightAt(p.x) - 0.05)) return; // would break the edge open
    shape.holes.push(new THREE.Path(pts));
    cut.push(o);
  });
  const geo = new THREE.ExtrudeGeometry(shape, { depth: T, bevelEnabled: false });
  geo.translate(0, -H / 2, -T / 2);
  const mesh = setFrame(new THREE.Mesh(geo, mat), frame, 0, H / 2, -T / 2);
  const solid = (x, y) => Math.abs(x) <= L / 2 && y >= 0 && y < heightAt(x) && !cut.some((o) => (x - o.x) ** 2 + (y - o.y) ** 2 < (o.r * 0.92) ** 2);
  mesh.userData.panel = { L, H, T, inside: (x, y) => solid(x, y + H / 2) };
  // How far a rectangle stays from the holes; 0 or less where the sheet does not carry all of it.
  const room = (x0, x1, y0, y1) => {
    for (let i = 0; i <= 6; i++) if (y1 > heightAt(x0 + ((x1 - x0) * i) / 6) + 0.004) return 0;
    const near = (o) => Math.hypot(o.x - Math.min(x1, Math.max(x0, o.x)), o.y - Math.min(y1, Math.max(y0, o.y))) - o.r;
    return Math.min(Infinity, ...cut.map(near));
  };
  return { mesh, solid, room, low: Math.min(...hs) };
}

// One candidate hole per metre or so. The room left for each keeps them from touching.
export function holesFor(dmg, key, L, H, chance, size, always = false) {
  const slots = Math.max(1, Math.floor(L / 0.9)), w = L / slots, out = [];
  for (let i = 0; i < slots; i++) {
    const r = dmg.rand(`${key}:slot${i}`), pick = r();
    const max = Math.min(w, H) / 2 - 0.07, rad = Math.min(max, (0.55 + r() * 0.45) * max * size);
    const x = -L / 2 + w * (i + 0.5) + (r() - 0.5) * 2 * (w / 2 - 0.06 - rad), y = H / 2 + (r() - 0.5) * 2 * (H / 2 - 0.06 - rad);
    if (rad > 0.06 && (pick < chance || (always && i === 0))) out.push({ x, y, r: rad });
  }
  return out;
}

// Flat marks laid on top of a surface, gathered into one mesh.
function decals(g, material) {
  const pos = [], v = new THREE.Vector3();
  const tri = (frame, ...pts) => { for (const [x, y] of pts) pos.push(...v.set(x, y, 0.012).applyMatrix4(frame).toArray()); };
  return {
    crack(frame, x, y, len, rand, ok) {
      let a = -Math.PI / 2 + (rand() - 0.5) * 1.4, w = 0.022;
      for (let s = 0, steps = 6; s < steps; s++) {
        const x2 = x + Math.cos(a) * (len / steps), y2 = y + Math.sin(a) * (len / steps), w2 = 0.022 * (1 - (s + 1) / steps);
        if (!ok(x2, y2)) return;
        const nx = -Math.sin(a), ny = Math.cos(a);
        tri(frame, [x - nx * w, y - ny * w], [x2 - nx * w2, y2 - ny * w2], [x2 + nx * w2, y2 + ny * w2]);
        tri(frame, [x - nx * w, y - ny * w], [x2 + nx * w2, y2 + ny * w2], [x + nx * w, y + ny * w]);
        x = x2; y = y2; w = w2; a += (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.6);
        if (Math.sin(a) > -0.2) a = -Math.PI / 2 + (rand() - 0.5);
      }
    },
    patch(frame, x, y, r, rand, ok) {
      const pts = Array.from({ length: 8 }, (_, i) => { const s = r * (0.55 + rand() * 0.45), b = (i / 8) * Math.PI * 2; return [x + Math.cos(b) * s * 1.25, y + Math.sin(b) * s]; });
      if (!pts.every((p) => ok(...p))) return;
      pts.forEach((p, i) => tri(frame, [x, y], p, pts[(i + 1) % 8]));
    },
    done() {
      if (!pos.length) return;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, material);
      m.userData.decal = true;
      g.add(m);
    },
  };
}
const decalMat = (k, color) => k.mat(color, { roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
export const darker = (m, f) => m.color.clone().multiplyScalar(f);

// Cracks and bare patches on a face of L x H, standing on y = 0 of `frame`.
function weather(k, dmg, key, marks, frame, L, H, ok) {
  const count = Math.max(1, Math.round(L * H * 0.7));
  for (let n = 0; n < count; n++) {
    const r = dmg.rand(`${key}:crack${n}`);
    marks.dark.crack(frame, (r() - 0.5) * L * 0.9, H * (0.55 + r() * 0.42), Math.min(H * 0.8, 0.5 + r() * 0.5), r, ok);
    marks.bare.patch(frame, (r() - 0.5) * L * 0.85, H * (0.1 + r() * 0.8), 0.09 + r() * 0.13, r, ok);
  }
}

const SIDES = { '+x': V(1, 0, 0), '-x': V(-1, 0, 0), '+z': V(0, 0, 1), '-z': V(0, 0, -1) };
const FLOOR = 0.1; // top of the foundation slab

// Which long side still stands at level 3; the fallen roof leans on it.
const strongSide = (dmg, id) => (dmg.roll(`${id}:strong`) < 0.5 ? '+x' : '-x');

// Trim around an opening, in its own frame: u runs along the wall and v up, from the centre.
// part(du, dv, u, v, front, material, back, tilt) is a box du x dv reaching `front` out from the wall.
// Panes reach 0.024 (clear of the cracks under them), so everything that frames one has to reach further.
const TRIM = {
  window(part, { width: w, height: h, bar: b, gone }) {
    for (const s of [-1, 1]) part(b, h, s * (w + b) / 2, 0, 0.044);
    part(w + 2 * b, b, 0, (h + b) / 2, 0.044);
    part(w + 3 * b, b * 1.2, 0, -h / 2 - b * 0.6, 0.07); // sill
    if (gone) return;
    part(b * 0.55, h, 0, 0, 0.034);
    part(w, b * 0.55, 0, h * 0.08, 0.032);
  },
  shutters(part, o) {
    TRIM.window(part, o);
    const { width: w, height: h, bar: b, shutter, level } = o;
    const sw = w * 0.44, sh = h + b, u0 = w / 2 + b + 0.004, spare = o.room - u0 - sw;
    if (spare < 0) return; // no wall to open onto
    for (const s of [-1, 1]) {
      const roll = (what) => o.dmg.roll(`${o.name}:${what}${s}`);
      if (o.gone && roll('shutter') < [0, 0.3, 0.55, 0.8, 1][level]) continue;
      // Some hang from the top hinge once damaged, swung away from the window as far as there is room.
      const a = level >= 2 && roll('askew') < 0.5 ? s * Math.min(0.35, spare / sh) : 0, cos = Math.cos(a), sin = Math.sin(a);
      const leaf = (dv, v, front, back) => { // v is measured down from the hinge
        const u = s * sw / 2;
        part(sw, dv, s * u0 + u * cos - v * sin, h / 2 + b + u * sin + v * cos, front, shutter, back, a);
      };
      leaf(sh, -sh / 2, 0.034);
      for (const at of [0.22, 0.78]) leaf(b * 0.8, -sh * at, 0.046, 0.034); // battens
    }
  },
  door(part, { width: w, height: h, bar: b, gone, k }) {
    for (const s of [-1, 1]) part(b, h, s * (w + b) / 2, 0, 0.046);
    part(w + 2 * b + 0.05, 0.05, 0, h / 2 + 0.025, 0.066); // lintel
    part(w + 0.16, 0.045, 0, 0.0225 - h / 2, 0.15, k.M.stone); // doorstep
    if (!gone) part(0.035, 0.035, w * 0.28, -h * 0.04, 0.052, k.M.stone); // handle
  },
  roller(part, { width: w, height: h, head, gone, face, k }) {
    const b = Math.min(0.06, w * 0.12), ribs = Math.max(2, Math.round(h / 0.16));
    for (const s of [-1, 1]) part(b, h, s * (w + b) / 2, 0, 0.054);
    part(w + 2 * b, head, 0, (h + head) / 2, 0.09); // the box it rolls up into
    const slat = k.mat(darker(face, 1.8), { roughness: 0.5 }); // catches the light, so the ribs read on a dark door
    for (let i = 0; i < ribs && !gone; i++) part(w, h / ribs / 4, 0, ((i + 0.5) / ribs - 0.5) * h, 0.036, slat);
  },
  // A glazed double door: jambs, lintel, meeting stiles, a rail and two handles.
  double(part, { width: w, height: h, bar: b, gone, k }) {
    for (const s of [-1, 1]) part(b, h, s * (w + b) / 2, 0, 0.05);
    part(w + 2 * b + 0.06, 0.055, 0, h / 2 + 0.028, 0.07);
    part(w + 0.16, 0.045, 0, 0.0225 - h / 2, 0.16, k.M.stone); // doorstep
    part(b * 1.4, h, 0, 0, 0.042);
    if (gone) return;
    part(w, b * 0.6, 0, h * 0.24, 0.036);
    for (const s of [-1, 1]) part(0.025, h * 0.2, s * b * 1.7, -h * 0.08, 0.056, k.M.stone);
  },
  // `slot` is the stretch of band this pane fills, `split` the number of lights in it.
  band(part, { height: h, slot, split, gone }) {
    const m = 0.032;
    part(slot, m, 0, (h + m) / 2, 0.044);
    part(slot, m * 1.3, 0, -(h + m * 1.3) / 2, 0.07); // sill
    for (let i = 0; i <= split; i++) {
      const u = (i / split - 0.5) * slot;
      if (i === 0 || i === split) part(m / 2, h, u + (i ? -m / 4 : m / 4), 0, 0.044); // half a mullion: the neighbour has the other
      else if (!gone) part(m * 0.75, h, u, 0, 0.036);
    }
  },
};

// Four walls on a foundation: a solid block w x h x d that reaches `sunk` below ground, for slopes.
// Doors and windows go on with fix(), which leaves out the ones whose wall is gone.
export function walls(g, k, dmg, { id = 'walls', w, h, d, mat, x = 0, z = 0, sunk = 0.5, floors = 1 }) {
  const { level } = dmg, t = Math.min(0.16, w / 4, d / 4), full = h - FLOOR, sheets = {}, strong = strongSide(dmg, id);
  const frames = {};
  for (const [side, n] of Object.entries(SIDES)) frames[side] = face(n, UP, V(x + (n.x * w) / 2, 0, z + (n.z * d) / 2));

  if (level < 2) g.add(k.box(w, h + sunk, d, mat, x, (h - sunk) / 2, z));
  else {
    g.add(k.box(w, FLOOR + sunk, d, mat, x, (FLOOR - sunk) / 2, z));
    // Height left at a corner, as a share of the full wall. Neighbouring walls agree on it.
    const corner = (sx, sz) => {
      const r = dmg.roll(`${id}:corner${sx}${sz}`);
      if (level === 2) return 1;
      if (level === 4) return (0.03 + 0.4 * r * r) / Math.max(1, full);
      return (sx > 0 ? '+x' : '-x') === strong ? 0.85 + 0.15 * r : 0.25 + 0.5 * r;
    };
    for (const [side, n] of Object.entries(SIDES)) {
      const key = `${id}${side}`, L = n.x ? d : w - 2 * t;
      const right = V(0, 1, 0).cross(n), end = (s) => (n.x ? corner(n.x, right.z * s) : corner(right.x * s, n.z)); // corners at both ends
      const a = end(-1), b = end(1), r = dmg.roll(`${key}:sag`);
      const sag = level === 2 ? (r < 0.4 ? 0.15 + r * 0.5 : 0) : level === 3 ? (side === strong ? 0.12 : 0.25 + 0.3 * r) : 0;
      const jag = level === 2 ? (sag ? 0.05 : 0) : level === 3 ? 0.13 : 0.05;
      const top = (s, i) => (level === 4 ? 0.55 * dmg.roll(`${key}:stump${i}`) ** 3 : 0) + full * Math.min(1, Math.max(0.02, lerp(a, b, s) * (1 - sag * Math.sin(Math.PI * s)) + (s > 0 && s < 1 ? (dmg.roll(`${key}:jag${i}`) - 0.6) * jag : 0)));
      const holes = level === 4 ? [] : holesFor(dmg, key, L, full * (level === 3 ? 0.6 : 0.85), level === 3 ? 0.7 : 0.5, level === 3 ? 1 : 0.8, side !== strong && n.x !== 0);
      const frame = frames[side].clone().multiply(new THREE.Matrix4().makeTranslation(0, FLOOR, 0));
      const sheet = brokenSheet(dmg, key, frame, { L, T: t, top, jagged: sag > 0 || level > 2, holes, mat });
      sheet.mesh.userData.wall = true;
      sheets[side] = sheet;
      g.add(sheet.mesh);
    }
    // Upper floors, broken off towards the weak side once the building is a ruin.
    for (let f = 1; f < floors && level < 4; f++) {
      const y = (f * h) / floors, iw = w - 2 * t, id2 = `${id}:floor${f}`;
      if (level === 2) g.add(k.box(iw, 0.06, d - 2 * t, k.M.darkWood, x, y, z));
      else if (y < FLOOR + sheets[strong].low - 0.1) {
        const out = SIDES[strong], frame = face(UP, out.clone().negate(), V(x + out.x * (iw / 2), y + 0.03, z));
        g.add(brokenSheet(dmg, id2, frame, { L: d - 2 * t, T: 0.06, top: (s, i) => iw * (0.45 + 0.3 * dmg.roll(`${id2}:jag${i}`)), mat: k.M.darkWood }).mesh);
      }
    }
  }

  // Is there still wall at c (z on the x sides, x on the z sides), y above ground?
  const has = (side, c, y) => {
    if (level < 2) return true;
    const n = SIDES[side], right = V(0, 1, 0).cross(n);
    return sheets[side].solid(c * (n.x ? right.z : right.x), Math.max(0.01, y - FLOOR));
  };
  // A box flat on a side, du along the wall and dv up, from `back` to `front` out of the wall face.
  const onWall = (side, c, y, du, dv, back, front, material) => {
    const n = SIDES[side], out = (back + front) / 2, T = front - back;
    return n.x ? k.box(T, dv, du, material, x + n.x * (w / 2 + out), y, z + c) : k.box(du, dv, T, material, x + c, y, z + n.z * (d / 2 + out));
  };
  // Is there wall behind all of a du x dv patch? Sampled finely enough not to step over a hole.
  const backed = (side, c, y, du, dv) => {
    const nu = Math.ceil(du / 0.1), nv = Math.ceil(dv / 0.1);
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) if (!has(side, c + (i / nu - 0.5) * du * 0.9, y + (j / nv - 0.5) * dv * 0.9)) return false;
    return true;
  };

  if (level > 0 && level < 4) {
    const marks = { dark: decals(g, decalMat(k, k.M.hole.color)), bare: decals(g, decalMat(k, darker(mat, 0.55))) };
    for (const side of Object.keys(SIDES)) {
      const L = SIDES[side].x ? d : w;
      weather(k, dmg, `${id}${side}`, marks, frames[side], L, h, (px, py) => Math.abs(px) < L / 2 - 0.02 && py > 0.02 && py < h - 0.02
        && (level < 2 || (sheets[side].solid(px, Math.max(0.01, py - FLOOR)) && Math.abs(px) < L / 2 - t)));
    }
    marks.dark.done(); marks.bare.done();
  }

  return {
    strong, thickness: t, mat, has,
    mid: (h - sunk) / 2, // height of the solid block's centre, where its pattern starts from
    // Height of the wall that is left on a side, at its lowest point.
    top: (side) => (level < 2 ? h : FLOOR + sheets[side].low),
    // A door, window or cladding panel fixed on a side at c, y (its centre). `glass` ones break early.
    // `trim` frames it in `frame`: 'window', 'shutters' (painted `shutter`, only if they fit within `room`
    // either side of c), 'door', 'roller' or 'band' (see TRIM for `slot` and `split`).
    fix(side, c, y, width, height, material, { glass = false, trim, frame = k.M.trim, shutter, room = Infinity, slot = width, split = 1 } = {}) {
      const n = SIDES[side], dx = width * 0.45, dy = height * 0.45;
      if (![[0, 0], [-dx, -dy], [dx, -dy], [-dx, dy], [dx, dy]].every(([a, b]) => has(side, c + a, y + b))) return;
      const name = `${id}${side}:${c.toFixed(2)},${y.toFixed(2)}`;
      const gone = dmg.roll(name) < (glass ? [0, 0.45, 0.8, 1, 1] : [0, 0, 0.5, 1, 1])[level];
      const pane = onWall(side, c, y, width, height, -0.006, 0.024, gone ? k.M.hole : material);
      pane.userData.flat = true;
      g.add(pane);
      if (!trim) return;
      const right = V(0, 1, 0).cross(n), along = n.x ? right.z : right.x;
      const part = (du, dv, u, v, front, mat = frame, back = -0.004, tilt = 0) => {
        if (!backed(side, c + u * along, y + v, du, dv)) return;
        const m = onWall(side, c + u * along, y + v, du, dv, back, front, mat);
        if (tilt) m.setRotationFromAxisAngle(n, tilt);
        m.userData.trim = `${id}${side}`;
        m.userData.flat = true;
        m.userData.density = mat.userData.density ?? 0.65;
        g.add(m);
      };
      TRIM[trim](part, { k, dmg, level, name, gone, width, height, room, shutter, slot, split, face: material,
        bar: Math.min(0.03, width * 0.16), head: Math.min(0.12, h - y - height / 2 - 0.005) });
    },
  };
}

export function beam(k, a, b, size = 0.07) {
  const m = k.box(size, a.distanceTo(b), size, k.M.darkWood);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
  return m;
}

export const around = (a, r, y = 0) => V(Math.sin(a) * r, y, Math.cos(a) * r); // a = 90 degrees is the front, +x

// `turn` around a point instead of the origin.
export const about = (at, turn) => new THREE.Matrix4().makeTranslation(at.x, at.y, at.z).multiply(turn).multiply(new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z));

// A straight bar from a to b.
export function strut(k, a, b, size, mat) {
  return span(k.box(size, a.distanceTo(b), size, mat), a, b);
}
// Stand a mesh that is upright and as long as a to b between those points.
export function span(m, a, b) {
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, b.clone().sub(a).normalize());
  return m;
}
// Several bars as one mesh.
export function joined(bars, mat) {
  const m = new THREE.Mesh(mergeGeometries(bars.map((b) => { b.updateMatrix(); return b.geometry.applyMatrix4(b.matrix); })), mat);
  for (const b of bars) b.geometry.dispose();
  return m;
}

// Railing round the edge of a deck, a cylinder of radius `r` and `thick`, with a gap at facet `open`.
// Sections go missing with the damage, and all of it once ruined.
export function railing(k, dmg, deck, { r: edge, thick, sides, color: c, open = -1 }) {
  if (dmg.level > 2) return;
  const paint = k.painter(), step = (Math.PI * 2) / sides, r = edge - 0.03, high = 0.2, half = r * Math.sin(step / 2);
  for (let i = 0; i < sides; i++) {
    if (i === open || dmg.roll(`rail${i}`) < [0, 0.1, 0.4][dmg.level]) continue;
    paint.in(new THREE.Matrix4().makeRotationY((i + 0.5) * step).setPosition(around((i + 0.5) * step, r * Math.cos(step / 2), thick / 2)));
    for (const s of [-1, 1]) paint.box(c, s * half - 0.012, s * half + 0.012, 0, high, -0.012, 0.012);
    for (const y of [high * 0.5, high]) paint.box(c, -half, half, y - 0.01, y + 0.01, -0.01, 0.01);
  }
  paint.on(deck, 'railing', false);
}

// Round tower: a cylinder from -sunk to h. Hollow with a broken rim and a floor of `floorMat` once ruined.
// Returns the mesh of its wall; once ruined, its userData.rim holds the height left at each corner.
export function roundTower(g, k, dmg, { rTop, rBottom, h, sides, sunk, mat, floorMat = k.M.stone, id = 'tower' }) {
  const { level } = dmg, H = h + sunk, rAt = (y) => lerp(rBottom, rTop, (y + sunk) / H);
  let wall;
  if (level < 3) wall = k.cylinder(rTop, rBottom, H, sides, mat, 0, (h - sunk) / 2, 0);
  else {
    const pos = [], rim = Array.from({ length: sides }, (_, i) => (level === 4 ? 0.12 + 0.35 * dmg.roll(`${id}:rim${i}`) : h * (0.35 + 0.5 * dmg.roll(`${id}:rim${i}`))));
    const at = (i, y, inset) => { const a = (i / sides) * Math.PI * 2, r = rAt(y) - inset; return [Math.sin(a) * r, y, Math.cos(a) * r]; };
    const quad = (a, b, c, e) => pos.push(...a, ...b, ...c, ...a, ...c, ...e), T = 0.14;
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides, y1 = rim[i], y2 = rim[j];
      quad(at(i, -sunk, 0), at(j, -sunk, 0), at(j, y2, 0), at(i, y1, 0));
      quad(at(j, 0, T), at(i, 0, T), at(i, y1, T), at(j, y2, T));
      quad(at(i, y1, 0), at(j, y2, 0), at(j, y2, T), at(i, y1, T));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    wall = new THREE.Mesh(geo, mat);
    wall.userData.rim = rim;
    g.add(k.cylinder(rAt(0) - 0.05, rAt(0) - 0.05, 0.1, sides, floorMat, 0, 0.02, 0));
  }
  g.add(wall);
  if (level === 1 || level === 2) {
    const marks = { dark: decals(g, decalMat(k, k.M.hole.color)), bare: decals(g, decalMat(k, darker(mat, 0.55))) };
    for (let i = 0; i < sides; i++) { // one flat facet at a time
      const a = ((i + 0.5) / sides) * Math.PI * 2, c = Math.cos(Math.PI / sides), out = V(Math.sin(a), 0, Math.cos(a));
      const lo = out.clone().multiplyScalar(rAt(0) * c), hi = out.clone().multiplyScalar(rAt(h) * c).setY(h), up = hi.sub(lo).normalize();
      const frame = face(V(0, 1, 0).cross(out).cross(up).normalize(), up, lo), half = (y) => rAt(y) * Math.sin(Math.PI / sides);
      const ok = (x, y) => y > 0.02 && y < h && Math.abs(x) < half(y) - 0.02;
      weather(k, dmg, `${id}${i}`, marks, frame, half(h) * 1.6, h, ok);
      if (level === 2 && i % 3 === 0) { const r = dmg.rand(`${id}:breach${i}`); marks.dark.patch(frame, 0, h * (0.25 + r() * 0.5), half(h) * 0.75, r, ok); }
    }
    marks.dark.done(); marks.bare.done();
  }
  return wall;
}

// Loose rubble in and around a footprint of w x d: bits along the walls at first, a heap in the end.
// A second footprint needs its own `id`; `clip(x, z)` drops bits that would fall inside a neighbour.
// `floor` is the height the bits inside lie on.
export function rubble(g, k, dmg, { w, d, mats, timber = false, x = 0, z = 0, id = '', clip, floor = FLOOR }) {
  const { level } = dmg;
  if (!level) return;
  const count = Math.min(150, Math.round((w * d + 1) * [0, 2, 5, 9, 17][level])), heap = [0, 0, 0.03, 0.12, Math.min(0.5, 0.2 + w * d * 0.03)][level];
  const scale = Math.min(2, Math.max(1, Math.sqrt(w * d) / 2.2)); // big buildings leave big lumps
  const groups = [...mats, k.M.darkWood].map(() => []);
  for (let n = 0; n < count; n++) {
    const r = dmg.rand(`${id}rubble${n}`), wood = r() < (timber ? 0.6 : 0.2), inside = r() < [0, 0, 0.25, 0.55, 0.8][level];
    let px, pz;
    if (inside) { px = (r() - 0.5) * w * 0.9; pz = (r() - 0.5) * d * 0.9; }
    else { // just outside one of the walls, more of it close by
      const s = r() < 0.5 ? -1 : 1, off = 0.05 + r() * r() * (0.2 + level * 0.1);
      if (r() < d / (w + d)) { px = s * (w / 2 + off); pz = (r() - 0.5) * (d + 0.3); } else { pz = s * (d / 2 + off); px = (r() - 0.5) * (w + 0.3); }
    }
    const big = (0.6 + level * 0.12) * scale, hump = inside ? (1 - (2 * px / w) ** 2) * (1 - (2 * pz / d) ** 2) : 0;
    const geo = wood ? new THREE.BoxGeometry(0.05, 0.03, (0.25 + r() * 0.45) * big) : new THREE.BoxGeometry((0.1 + r() * 0.2) * big, (0.07 + r() * 0.12) * big, (0.1 + r() * 0.18) * big);
    if (clip?.(px, pz)) continue;
    roughen(geo, wood ? 0.012 : 0.03 * big, r);
    geo.rotateX((r() - 0.5) * (wood ? 0.7 : 1.2)).rotateY(r() * 6.28);
    geo.translate(x + px, (inside ? floor : 0) + 0.02 + hump * heap * (0.35 + 0.65 * r()) * (inside ? 1 : 0), z + pz);
    groups[wood ? mats.length : Math.floor(r() * mats.length)].push(geo);
  }
  [...mats, k.M.darkWood].forEach((m, i) => {
    if (!groups[i].length) return;
    const mesh = new THREE.Mesh(mergeGeometries(groups[i]), k.mat(darker(m, 0.85), { flatShading: true, roughness: 1 }));
    mesh.userData.debris = true;
    g.add(mesh);
  });
  if (level === 4) for (let n = 0; n < Math.min(5, 1 + Math.round(w * d * 0.4)); n++) { // broken beams poke out of the heap
    const r = dmg.rand(`${id}stump${n}`), a = V(x + (r() - 0.5) * w * 0.7, 0.05, z + (r() - 0.5) * d * 0.7), b = a.clone().add(V(r() - 0.5, 0.25 + r() * 0.4, r() - 0.5).multiplyScalar(0.9));
    if (!clip?.(a.x - x, a.z - z) && !clip?.(b.x - x, b.z - z)) g.add(beam(k, a, b));
  }
}
