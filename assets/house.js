import * as THREE from 'three';
import { num, int, bool, color, pick, damageParams } from './params.js';
import { damageOf, walls, gableRoof, rubble } from './parts.js';

// Walls, gable roof, door, windows and chimney. Also the shell of the sawmill, chapel and warehouse.
// The ridge runs along z and the front door faces +x. Returns { g, walls, dmg }.
export function houseShell(k, p, { wallMat, roofMat, timber = false, door = true, chimney = true, windows = 2, floors = 1, overhang = 0.14 }) {
  const g = new THREE.Group(), dmg = damageOf(p), { width: w, depth: d, height: h } = p, rise = w * p.roofPitch;
  const W = walls(g, k, dmg, { w, h, d, mat: wallMat, floors });
  gableRoof(g, k, dmg, { w, d, h, rise, overhang, mat: roofMat, floors, walls: W });
  if (chimney && dmg.level < 2) {
    const x = -w * 0.22, y = h + rise * 0.55, z = d * 0.25;
    const stack = k.box(0.2, 0.7, 0.2, k.M.stone, x, y, z);
    stack.userData.part = 'chimney';
    g.add(stack);
    g.userData.smoke = { at: new THREE.Vector3(x, y + 0.4, z), size: 1 };
  }
  if (door) W.fix('+x', 0, 0.3, 0.34, 0.6, k.M.darkWood);
  const size = Math.min(0.28, (h / floors) * 0.5), span = d * (1 - 0.8 / windows);
  for (let f = 0; f < floors && windows; f++) {
    const y = (f + 0.58) * (h / floors);
    for (let n = 0; n < windows; n++) {
      const z = windows === 1 ? 0 : (n / (windows - 1) - 0.5) * span;
      if (door && Math.abs(z) < 0.32 && y - size / 2 < 0.62) continue; // the door is there
      W.fix('+x', z, y, size, size, k.M.window, { glass: true });
    }
    for (const side of ['-z', '+z']) W.fix(side, 0, y, size, size, k.M.window, { glass: true });
  }
  rubble(g, k, dmg, { w, d, mats: [wallMat, roofMat], timber });
  return { g, walls: W, dmg };
}

export default {
  id: 'house', name: 'House',
  params: {
    width: num(1.4, 0.9, 4), depth: num(1.7, 1, 6, 'Along the ridge'), height: num(1.05, 0.7, 4, 'Up to the eaves'),
    floors: int(1, 1, 4, 'Storeys'), windows: int(2, 0, 7, 'Per floor on the door side'),
    roofPitch: num(0.55, 0.1, 1.4), overhang: num(0.14, 0, 0.5),
    door: bool(true), chimney: bool(true),
    walls: pick('plaster', ['plaster', 'timber'], 'Plaster breaks into rubble, timber into boards that float'),
    wallColor: color('#f2e8d5'), roofColor: color('#b5482f'),
    ...damageParams,
  },
  presets: {
    cottage: {},
    chalet: { walls: 'timber', roofPitch: 0.75, wallColor: '#9b6a40', roofColor: '#4a4f57' },
    'town house': { width: 1.5, depth: 1.8, height: 2.9, floors: 3, roofPitch: 0.8, wallColor: '#f4d9c6', roofColor: '#5f6f86' },
    'long barn': { width: 2, depth: 4.6, height: 1.3, windows: 5, walls: 'timber', chimney: false, wallColor: '#8c3b2a', roofColor: '#4a4f57' },
  },
  flood: (p) => ({ kind: 'building', colors: [p.wallColor, p.roofColor, p.wallColor], density: p.walls === 'timber' ? 0.65 : undefined }),
  build: (p, k) => houseShell(k, p, { ...p, timber: p.walls === 'timber', wallMat: k.mat(p.wallColor), roofMat: k.mat(p.roofColor, { roughness: 0.7 }) }).g,
};
