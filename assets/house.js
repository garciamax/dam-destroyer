import * as THREE from 'three';
import { num, int, bool, color, pick, damageParams } from './params.js';
import { damageOf, walls, rubble } from './parts.js';
import { balconyAt, addBalcony, addPorch, addDormers } from './extras.js';
import { gableRoof, chimneyTop } from './roofs.js';

// Walls, gable roof, door, windows and chimney. Also the shell of the sawmill, chapel and warehouse.
// The ridge runs along z and the front door faces +x. Returns { g, walls, roof, dmg }.
// A second shell in one building needs its own `id`, so that its parts and damage are its own. `join` and `clip`
// are for its end against the first (see gableRoof and rubble), `hidden(z, y, size)` drops back windows,
// `balcony` is what balconyAt() returned: the door upstairs needs room among the windows.
export function houseShell(k, p, { wallMat, roofMat, timber = false, door = true, chimney = true, windows = 2, floors = 1, overhang = 0.14, sides = ['+x', '-x', '-z', '+z'], frame = k.M.trim, shutter, cover, id = '', join, clip, hidden, balcony, noDoor = false }) {
  const g = new THREE.Group(), dmg = damageOf(p), { width: w, depth: d, height: h } = p, rise = w * p.roofPitch;
  const W = walls(g, k, dmg, { id: `${id}walls`, w, h, d, mat: wallMat, floors });
  const roof = gableRoof(g, k, dmg, { id: `${id}roof`, w, d, h, rise, overhang, mat: roofMat, floors, walls: W, cover, frame, join });
  if (chimney && dmg.level < 2) {
    // High enough to clear the roof however steep it is.
    const x = -w * 0.22, y = h + Math.max(rise * 0.55, rise * (1 + x / (w / 2 + overhang)) - 0.18), z = d * 0.25;
    const stack = k.box(0.2, 0.7, 0.2, k.M.masonry, x, y, z);
    stack.userData.part = 'chimney';
    chimneyTop(k, stack, 0.2, 0.7, roofMat);
    g.add(stack);
    g.userData.smoke = { at: new THREE.Vector3(x, y + 0.5, z), size: 1 };
  }
  if (door && !noDoor) W.fix('+x', 0, 0.3, 0.34, 0.6, k.M.darkWood, { trim: 'door', frame });
  const size = Math.min(0.28, (h / floors) * 0.5), span = d * (1 - 0.8 / windows), pitch = windows > 1 ? span / (windows - 1) : Infinity;
  const pane = (side, c, y, width, room) => sides.includes(side)
    && W.fix(side, c, y, width, size, k.M.window, { glass: true, trim: shutter ? 'shutters' : 'window', frame, shutter, room });
  for (let f = 0; f < floors && windows; f++) {
    const y = (f + 0.58) * (h / floors);
    for (let n = 0; n < windows; n++) {
      const z = windows === 1 ? 0 : (n / (windows - 1) - 0.5) * span;
      for (const side of ['+x', '-x']) {
        const upstairs = balcony && y + size / 2 > balcony.y - 0.05 && y - size / 2 < balcony.y + balcony.door + 0.06;
        const byDoor = side === '+x' && ((door && y - size / 2 < 0.69) || upstairs);
        if (byDoor && Math.abs(z) < 0.32) continue; // the door is there
        if (side === '-x' && hidden?.(z, y, size)) continue;
        // The balcony floor would cut through a window that reaches down past it.
        if (side === '+x' && balcony && y - size / 2 < balcony.y + 0.06 && y + size / 2 > balcony.y - 0.06 && Math.abs(z) < balcony.width / 2 + size * 0.7) continue;
        // Narrower where they are crowded, so frames miss each other, the corner and the door frame.
        const corner = d / 2 - Math.abs(z), toDoor = byDoor ? Math.abs(z) - 0.2 : Infinity;
        pane(side, z, y, Math.min(size, pitch / 1.52, corner * 1.35, toDoor * 1.35), Math.min(corner - 0.01, pitch / 2 - 0.004, toDoor));
      }
    }
    for (const side of ['-z', '+z']) pane(side, 0, y, size, w / 2 - 0.01);
  }
  rubble(g, k, dmg, { id, w, d, mats: [wallMat, roofMat], timber, clip });
  return { g, walls: W, roof, dmg };
}

// The side wing: a lower shell at the back, its ridge across that of the house. Null when there is none.
function wingOf(p) {
  if (!p.wing) return null;
  const len = Math.max(0.5, p.wing), floors = Math.max(1, p.floors - 1), h = p.floors > 1 ? (floors * p.height) / p.floors : p.height * 0.8;
  const w = Math.min(p.width * 0.75, p.depth * 0.7, 2.4), z = -0.85 * Math.max(0, p.depth / 2 - w / 2 - 0.04); // off centre if there is length for it
  const sink = 0.05, x = -p.width / 2 - len / 2 + sink / 2; // it reaches a little into the house
  // Where its ridge is above the eaves, its roof runs on until it dies into the main slope.
  const hw = p.width / 2 + p.overhang, rise = p.width * p.roofPitch, over = h + w * p.roofPitch - p.height;
  const join = over > 0 ? Math.max(0.02, p.width / 2 - sink - hw * (1 - over / rise) + Math.min(0.2, (0.07 * hw) / rise)) : 0.02;
  // Is a window on the back wall, at z and y, behind the wing or its roof?
  const hides = (at, y, size) => {
    const off = Math.max(0, Math.abs(at - z) - size * 1.1), half = w / 2 + p.overhang;
    return off < half && y - size / 2 < h + w * p.roofPitch * (1 - off / half) + 0.07;
  };
  return { len: len + sink, w, h, floors, x, z, join, hides };
}

function house(p, k) {
  const wallMat = k.mat(p.wallColor, { pattern: p.walls === 'timber' ? 'planks' : p.walls }), roofMat = k.mat(p.roofColor, { roughness: 0.7 });
  const style = { wallMat, roofMat, timber: p.walls === 'timber', frame: k.mat(p.trimColor), shutter: p.shutters && k.mat(p.shutterColor), cover: p.cover, overhang: p.overhang };
  const wing = wingOf(p), bal = p.balcony && balconyAt(p);
  // A porch has its door to itself even where there is none.
  const { g, walls: W, roof, dmg } = houseShell(k, p, { ...style, door: p.door || p.porch, chimney: p.chimney, windows: p.windows, floors: p.floors, hidden: wing?.hides, balcony: bal, noDoor: !p.door });
  if (wing) {
    const side = houseShell(k, { ...p, width: wing.w, depth: wing.len, height: wing.h }, { ...style, id: 'wing', door: false, chimney: false,
      floors: wing.floors, windows: p.windows && Math.min(3, Math.max(1, Math.round(wing.len / 0.75))), sides: ['+x', '-x', '-z'], join: wing.join,
      clip: (x, z) => z > wing.len / 2 - 0.05 }).g;
    side.rotation.y = Math.PI / 2; // its +z end is against the house
    side.position.set(wing.x, 0, wing.z);
    g.add(side);
  }
  const at = { w: p.width, d: p.depth, h: p.height, walls: W, frame: style.frame };
  if (p.porch) addPorch(g, k, dmg, { ...at, floors: p.floors, windows: p.windows, overhang: p.overhang, mat: roofMat, cover: p.cover, balcony: bal });
  if (bal) addBalcony(g, k, dmg, { ...at, ...bal, porch: p.porch });
  if (p.dormers) addDormers(g, k, dmg, { ...at, count: p.dormers, rise: p.width * p.roofPitch, overhang: p.overhang, mat: roofMat, roof });
  return g;
}

export default {
  id: 'house', name: 'House',
  params: {
    width: num(1.4, 0.9, 4), depth: num(1.7, 1, 6, 'Along the ridge'), height: num(1.05, 0.7, 4, 'Up to the eaves'),
    floors: int(1, 1, 4, 'Storeys'), windows: int(2, 0, 7, 'Per floor on the door side'),
    roofPitch: num(0.55, 0.1, 1.4), overhang: num(0.14, 0, 0.5),
    door: bool(true), chimney: bool(true), shutters: bool(true, 'Beside the windows, where there is room'),
    walls: pick('plaster', ['plaster', 'timber', 'brick', 'stone'], 'Timber breaks into boards that float, the others into rubble; stone is heaviest'),
    wallColor: color('#f2e8d5'), roofColor: color('#b5482f'), trimColor: color('#7b5538', 'Window and door frames and roof edges'), shutterColor: color('#4f7a68'),
    cover: pick('tiles', ['tiles', 'shingles', 'metal'], 'What the roof is covered with'),
    wing: num(0, 0, 3, 'Length of a lower side wing at the back, 0 for none'), porch: bool(false, 'On posts over the front door, where upstairs windows leave room'),
    dormers: int(0, 0, 3, 'In the front slope, if the roof is steep and big enough'), balcony: bool(false, 'Over the door; needs two storeys or more'),
    ...damageParams,
  },
  presets: {
    cottage: {},
    chalet: { walls: 'timber', cover: 'shingles', roofPitch: 0.75, wallColor: '#9b6a40', roofColor: '#4a4f57', trimColor: '#efe2c4', shutterColor: '#8c3b2a' },
    'town house': { width: 1.5, depth: 1.8, height: 2.9, floors: 3, roofPitch: 0.8, wallColor: '#f4d9c6', roofColor: '#5f6f86', trimColor: '#fffaf0', shutterColor: '#5f6f86' },
    'brick house': { walls: 'brick', wallColor: '#a9503c', roofColor: '#4f5966', trimColor: '#f1ecdf', shutterColor: '#2f4038', cover: 'shingles' },
    'stone cottage': { walls: 'stone', wallColor: '#aaa294', roofColor: '#5b5f68', trimColor: '#efe8d6', shutterColor: '#8c3b2a', roofPitch: 0.7 },
    farmhouse: { width: 1.6, depth: 2.6, height: 1.15, windows: 3, wing: 1.3, porch: true, walls: 'stone', cover: 'shingles', roofPitch: 0.65, wallColor: '#c3b49a', roofColor: '#7a4536', trimColor: '#f3ead6', shutterColor: '#55705a' },
    villa: { width: 1.9, depth: 2.4, height: 1.9, floors: 2, windows: 3, roofPitch: 0.7, dormers: 2, balcony: true, wing: 1.2, wallColor: '#f3d9a4', roofColor: '#a9502f', trimColor: '#fffaf0', shutterColor: '#3f6c7a' },
    'long barn': { width: 2, depth: 4.6, height: 1.3, windows: 5, walls: 'timber', chimney: false, wallColor: '#8c3b2a', roofColor: '#4a4f57', trimColor: '#efe6d2', shutterColor: '#4a4f57' },
  },
  flood: (p) => ({ kind: 'building', colors: [p.wallColor, p.roofColor, p.wallColor], density: { timber: 0.65, stone: 2.4 }[p.walls],
    // The wing sticks out on one side only: keep trees that far off all round.
    ...(p.wing && { clear: Math.max(1.9, p.width / 2 + Math.max(0.5, p.wing) + p.overhang + 0.4, p.depth / 2 + p.overhang + 0.4) }) }),
  build: house,
};
