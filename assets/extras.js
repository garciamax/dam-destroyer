import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { darker, face, V } from './parts.js';
import { covering } from './roofs.js';

// ---------------------------------------------------------------------------
// Parts that stick out of a building: porch, balcony, dormers, canopy. Each knows its damage.
// Whatever falls at a level change is a mesh with its own userData.part, and what is fixed to it
// (tiles, posts, railings) is trim on that mesh, so it comes down as one.
// ---------------------------------------------------------------------------
const DECK = 0.035; // top of the porch deck, just under the doorstep

// Turns everything by `angle` about the line through `at` along `axis`.
const about = (axis, angle, at) => new THREE.Matrix4().makeTranslation(at).multiply(new THREE.Matrix4().makeRotationAxis(axis, angle))
  .multiply(new THREE.Matrix4().makeTranslation(at.clone().negate()));
// A painter for trim on `mesh` that takes points in the building's frame.
function paintOn(k, mesh) {
  mesh.updateMatrix();
  return k.painter().in(mesh.matrix.clone().invert());
}
function fallsAs(mesh, part, color) {
  Object.assign(mesh.userData, { part, density: 0.65, shards: color });
  return mesh;
}

// Where the upstairs balcony goes: its floor height, width, depth and door height. Null if there is no storey for it.
export function balconyAt({ floors, height: h, depth: d, overhang: o }) {
  const y = Math.max(h / floors, 0.69); // clear of the front door
  if (floors < 2 || y + 0.33 > h) return null;
  return { y, width: Math.min(0.92, d - 0.08), out: Math.max(0.42, o + 0.14), door: Math.min(0.52, h - y - 0.07) };
}

// A deck and two posts with a little lean-to roof; under a balcony, the posts carry that instead.
// Level 2 has lost a post, level 3 everything but the deck.
export function addPorch(g, k, dmg, { w, d, h, floors, windows, overhang: o, mat, cover, frame, balcony }) {
  const { level } = dmg, x0 = w / 2, out = balcony ? balcony.out : Math.max(0.42, o + 0.14), width = balcony ? balcony.width : Math.min(0.76, d - 0.08);
  // Under the eaves, and under the windows upstairs that are in the way.
  const storey = h / floors, size = Math.min(0.28, storey * 0.5), z1 = windows > 1 ? (d * (1 - 0.8 / windows)) / (windows - 1) / (windows % 2 ? 1 : 2) : d;
  const inWay = floors > 1 && windows && (windows % 2 || z1 - size * 0.9 < width / 2);
  const top = Math.min(h - 0.03, inWay ? 1.58 * storey - size / 2 - 0.06 : Infinity);
  if (!balcony && top < 0.66) return; // no room over the door
  const deck = k.box(out + 0.04, 0.4, width + 0.08, k.M.wood, x0 + (out + 0.04) / 2, DECK - 0.2, 0);
  g.add(deck);
  if (level > 2) return;
  const lost = dmg.roll('porch:post') < 0.5 ? -1 : 1, px = x0 + out - 0.05, pz = width / 2 - 0.035;
  const posts = (paint, height) => {
    for (const s of [-1, 1]) {
      if (level === 2 && s === lost) continue;
      paint.box(frame.color, px - 0.025, px + 0.025, DECK, height, s * pz - 0.025, s * pz + 0.025)
        .box(k.M.stone.color, px - 0.04, px + 0.04, DECK - 0.005, DECK + 0.05, s * pz - 0.04, s * pz + 0.04);
    }
  };
  if (balcony) { // a beam along the front of the balcony, on the posts
    const beam = fallsAs(k.box(0.06, 0.05, width - 0.02, frame, px, balcony.y - 0.055, 0), 'porch', frame.color);
    if (level === 2) beam.applyMatrix4(about(V(1, 0, 0), lost * Math.atan(0.11 / width), V(px, balcony.y, -lost * pz)));
    const paint = paintOn(k, beam);
    posts(paint, balcony.y - 0.06);
    paint.on(beam, 'roof', false);
    g.add(beam);
    return;
  }
  const eave = Math.min(0.69, top - 0.02), ridge = Math.min(eave + 0.16, top), T = 0.035;
  const up = V(-out, ridge - eave, 0), span = up.length(), normal = V(ridge - eave, out, 0).normalize();
  const frameOf = face(normal, up.normalize(), V(x0 + out, eave, 0));
  const roof = fallsAs(k.box(width + 0.04, span, T, k.mat(darker(mat, 0.4), { roughness: 1 })), 'porch', mat.color);
  roof.applyMatrix4(frameOf.clone().multiply(new THREE.Matrix4().makeTranslation(0, span / 2, -T / 2)));
  // It sags to the side that has lost its post, about the one that is left.
  const sag = level === 2 ? about(V(1, 0, 0), lost * Math.atan(0.17 / width), V(px, eave, -lost * pz)) : new THREE.Matrix4();
  roof.applyMatrix4(sag);
  const paint = paintOn(k, roof), slope = roof.matrix.clone().invert().multiply(sag).multiply(frameOf);
  posts(paint, eave - 0.03);
  paint.box(frame.color, px - 0.025, px + 0.025, eave - 0.085, eave - 0.035, -width / 2, width / 2); // the beam on the posts
  covering(paint.in(slope), dmg, 'porch', { kind: cover, mat, len: width + 0.04, span });
  paint.box(frame.color, -width / 2 - 0.022, width / 2 + 0.022, -0.012, 0.012, -T - 0.004, 0.014); // fascia
  paint.on(roof, 'roof', false);
  g.add(roof);
}

// A floor on brackets (or the porch posts) with a railing, and a glazed door behind it.
// Level 2 hangs askew with pieces of railing gone, level 3 has lost it.
export function addBalcony(g, k, dmg, { w, walls: W, frame, y, width, out, door, porch }) {
  const { level } = dmg, x0 = w / 2, T = 0.06;
  W.fix('+x', 0, y + 0.03 + door / 2, Math.min(0.3, width * 0.4), door, k.M.window, { glass: true, trim: 'window', frame });
  const held = [-1, 0, 1].filter((s) => W.has('+x', s * width * 0.42, y)); // where there is still wall to hang from
  if (level > 2 || !held.length) return;
  const floor = fallsAs(k.box(out, T, width, k.M.concrete, x0 + out / 2 - 0.004, y, 0), 'balcony', k.M.concrete.color);
  floor.userData.density = 2.4;
  // It sags to the side that has lost its wall, or else its post.
  const ends = held.filter(Boolean), lost = ends.length === 1 ? -ends[0] : dmg.roll('porch:post') < 0.5 ? -1 : 1;
  if (level === 2 && porch) floor.applyMatrix4(about(V(1, 0, 0), lost * Math.atan(0.11 / width), V(x0 + out, y, -lost * (width / 2 - 0.035))));
  else if (level === 2) floor.applyMatrix4(about(V(0, 0, 1), -0.24, V(x0, y - T / 2, 0)).multiply(about(V(1, 0, 0), lost * 0.1, V(x0, y, 0))));
  // The railing is built level and tilts with the floor it is on.
  const paint = k.painter().in(new THREE.Matrix4().makeTranslation(-(x0 + out / 2 - 0.004), -y, 0));
  const wood = frame.color, base = y + T / 2, rail = base + 0.22, front = x0 + out - 0.03, side = width / 2 - 0.025;
  const gap = (name) => level === 2 && dmg.roll(`balcony:${name}`) < 0.35;
  const bar = (x, z, r, high) => paint.box(wood, x - r, x + r, base - 0.004, high, z - r, z + r);
  for (const s of [-1, 1]) {
    bar(front, s * side, 0.022, rail + 0.025);
    if (!gap(`end${s}`)) {
      paint.box(wood, x0, front, rail - 0.02, rail + 0.008, s * side - 0.016, s * side + 0.016);
      for (let x = x0 + 0.1; x < front - 0.06; x += 0.1) bar(x, s * side, 0.009, rail - 0.01);
    }
    if (!porch) { // a bracket under the floor
      const z = s * (side - 0.08), c = k.M.darkWood.color, t = base - T;
      paint.box(c, x0, x0 + 0.035, t - 0.16, t, z - 0.022, z + 0.022)
        .hexa(c, [[x0, t - 0.16, z - 0.02], [x0 + 0.035, t - 0.16, z - 0.02], [x0 + out - 0.08, t - 0.005, z - 0.02], [x0 + out - 0.14, t - 0.005, z - 0.02],
          [x0, t - 0.16, z + 0.02], [x0 + 0.035, t - 0.16, z + 0.02], [x0 + out - 0.08, t - 0.005, z + 0.02], [x0 + out - 0.14, t - 0.005, z + 0.02]]);
    }
  }
  const count = Math.max(2, Math.round((2 * side) / 0.095)), step = (2 * side) / count;
  for (let i = 0; i < 3; i++) if (!gap(`rail${i}`)) paint.box(wood, front - 0.02, front + 0.02, rail - 0.018, rail + 0.014, -side + (i * 2 * side) / 3, -side + ((i + 1) * 2 * side) / 3);
  for (let i = 1; i < count; i++) if (!gap(`bar${i}`)) bar(front, -side + i * step, 0.01, rail - 0.01);
  paint.on(floor, 'roof', false);
  g.add(floor);
}

// Little windows with their own gable roofs on the +x slope. They ride on the roof mesh and go when it does.
export function addDormers(g, k, dmg, { w, d, h, rise, overhang: o, walls: W, frame, mat, count, roof }) {
  const { mesh, sheet } = roof, { level } = dmg;
  if (!mesh) return;
  const hw = w / 2 + o, xf = Math.min(hw * 0.82, w / 2 - 0.02), room = (rise * xf) / hw - 0.07; // height between the front and the ridge
  const fit = Math.min(room / 0.5, Math.max(1, w / 1.7), 1.35), n = Math.min(count, Math.floor((d - 0.1) / 0.4));
  if (fit < 0.55 || !n) return;
  const slot = (d - 0.06) / n, half = Math.min(0.21 * fit, slot * 0.36), high = 0.29 * fit, peak = half * 0.85;
  const at = (y) => hw * (1 - (y - h) / rise), y0 = h + rise * (1 - xf / hw); // x of the slope at height y, height of the front's foot
  const top = y0 + high, xb = at(top), xr = at(top + peak), span = Math.hypot(hw, rise);
  mesh.updateMatrix();
  const toRoof = mesh.matrix.clone().invert(), paint = k.painter().in(toRoof), walls = [], panes = new Map(), tile = darker(mat, 0.92), cap = darker(mat, 0.72);
  for (let i = 0; i < n; i++) {
    const z = (i + 0.5 - n / 2) * slot;
    // Not where the sheet has a hole under its front (the sheet's x runs towards -z, its y up the slope).
    if (sheet && sheet.room(-z - half, -z + half, ((hw - xf) * span) / hw, ((hw - (xf + xr) / 2) * span) / hw) <= 0) continue;
    const z0 = z - half, z1 = z + half, low = y0 - 0.05, back = xf - 0.09;
    const front = [[xf, low, z1], [xf, low, z0], [xf, top, z0], [xf, top + peak, z], [xf, top, z1]];
    for (let j = 2; j < front.length; j++) walls.push(...front[0], ...front[j - 1], ...front[j]);
    // Cheeks: down into the roof along the bottom, back to where the slope meets their top.
    for (const [zs, s] of [[z0, -1], [z1, 1]]) {
      const pts = [[xf, low, zs], [xf, top, zs], [xb - 0.05, top, zs], [back, low, zs]];
      if (s > 0) pts.reverse();
      walls.push(...pts[0], ...pts[1], ...pts[2], ...pts[0], ...pts[2], ...pts[3]);
    }
    for (const s of [-1, 1]) { // its roof, in two courses
      const eave = half + 0.045, dy = (peak * 0.045) / half, lip = xf + 0.05;
      const point = (f, x, lift) => [x, top + peak - (peak + dy) * f + lift, z + s * eave * f];
      for (const [f0, f1, tone] of [[0, 0.55, darker(mat, 1.08)], [0.5, 1.02, tile]]) {
        const bx = (f) => Math.min(at(top + peak - (peak + dy) * f) - 0.07, lip - 0.06);
        const ring = (lift) => [point(f0, bx(f0), lift), point(f0, lip, lift), point(f1, lip, lift), point(f1, bx(f1), lift)];
        const lo = ring(0.004), hi = ring(f0 ? 0.042 : 0.034);
        paint.hexa(tone, s > 0 ? [...lo, ...hi] : [...lo].reverse().concat([...hi].reverse()));
      }
    }
    paint.box(cap, at(top + peak) - 0.1, xf + 0.058, top + peak + 0.015, top + peak + 0.06, z - 0.022, z + 0.022);
    // The window: frame, glazing bar and sill round a pane.
    const wide = half * 1.3, tall = high * 0.72, cy = y0 + high * 0.54, b = 0.028 * Math.max(1, fit);
    for (const s of [-1, 1]) paint.box(frame.color, xf - 0.004, xf + 0.032, cy - tall / 2, cy + tall / 2, z + s * (wide / 2) - b / 2, z + s * (wide / 2) + b / 2);
    paint.box(frame.color, xf - 0.004, xf + 0.034, cy + tall / 2, cy + tall / 2 + b, z - wide / 2 - b / 2, z + wide / 2 + b / 2)
      .box(frame.color, xf - 0.004, xf + 0.052, cy - tall / 2 - b, cy - tall / 2, z - wide / 2 - b, z + wide / 2 + b);
    const broken = dmg.roll(`dormer${i}`) < [0, 0.45, 0.8][level];
    if (!broken) paint.box(frame.color, xf - 0.004, xf + 0.026, cy - tall / 2, cy + tall / 2, z - b / 4, z + b / 4);
    const glass = broken ? k.M.hole : k.M.window;
    panes.set(glass, [...(panes.get(glass) ?? []), new THREE.BoxGeometry(0.024, tall, wide - b).translate(xf + 0.007, cy, z).applyMatrix4(toRoof)]);
  }
  for (const [glass, list] of panes) { // one mesh for the lit ones, one for the broken
    const pane = new THREE.Mesh(mergeGeometries(list), glass);
    Object.assign(pane.userData, { trim: 'roof', flat: true, own: true });
    mesh.add(pane);
  }
  if (!walls.length) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(walls, 3));
  geo.computeVertexNormals();
  const body = new THREE.Mesh(geo, W.mat); // one mesh for all, upright in its own frame so that the pattern is
  body.applyMatrix4(toRoof);
  Object.assign(body.userData, { trim: 'roof', own: true });
  mesh.add(body);
  paint.on(mesh, 'roof', false);
}

// A flat canopy on tie rods over an entrance on +x, at height y. Level 2 tips it, level 3 has lost it.
export function addCanopy(g, k, dmg, { x, y, width, out, mat }) {
  const { level } = dmg;
  if (level > 2) return;
  const slab = fallsAs(k.box(out, 0.07, width, mat, x + out / 2 - 0.004, y, 0), 'canopy', mat.color);
  slab.userData.density = 2.4;
  const lost = dmg.roll('canopy:rod') < 0.5 ? -1 : 1;
  if (level === 2) slab.applyMatrix4(about(V(0, 0, 1), -0.22, V(x, y, 0)).multiply(about(V(1, 0, 0), lost * 0.08, V(x, y, 0))));
  // Built level, so it tips with the slab. A pale edge round it.
  const paint = k.painter(), light = k.M.concrete.color, rod = k.M.hole.color;
  paint.box(light, out / 2 - 0.02, out / 2 + 0.016, -0.045, 0.045, -width / 2 - 0.016, width / 2 + 0.016);
  for (const s of [-1, 1]) {
    paint.box(light, -out / 2, out / 2 - 0.02, -0.045, 0.045, s * (width / 2) - 0.016, s * (width / 2) + 0.016);
    if (level === 2 && s === lost) continue;
    const z = s * (width / 2 - 0.1), a = [-out / 2, 0.3], b = [out / 2 - 0.08, 0.03];
    const ring = (dz) => [[a[0], a[1] - 0.012, z + dz], [b[0], b[1] - 0.012, z + dz], [b[0], b[1] + 0.012, z + dz], [a[0], a[1] + 0.012, z + dz]];
    paint.hexa(rod, [...ring(-0.012), ...ring(0.012)]);
  }
  paint.on(slab, 'roof', false);
  g.add(slab);
}
