import { num, int, color, damageParams } from './params.js';
import { houseShell } from './house.js';

export default {
  id: 'warehouse', name: 'Warehouse',
  params: {
    width: num(3, 1.8, 7), depth: num(5, 2.5, 12), height: num(1.5, 1.2, 4), roofPitch: num(0.25, 0.05, 0.7), doors: int(1, 0, 5, 'Loading doors, on the -x side'),
    wallColor: color('#8d9aa6'), roofColor: color('#5b6670'), doorColor: color('#3d4247'),
    ...damageParams,
  },
  flood: (p) => ({ kind: 'building', colors: [p.wallColor, p.roofColor], density: 1.2 }), // steel-clad
  build(p, k) {
    const { g, walls } = houseShell(k, p, { cover: 'metal', door: false, windows: 0, chimney: false, wallMat: k.mat(p.wallColor, { pattern: 'corrugated' }), roofMat: k.mat(p.roofColor, { roughness: 0.6 }) });
    const width = Math.min(1.8, (p.depth / p.doors) * 0.8);
    for (let n = 0; n < p.doors; n++) walls.fix('-x', ((n + 0.5) / p.doors - 0.5) * p.depth, 0.55, width, 1.1, k.mat(p.doorColor), { trim: 'roller' });
    return g;
  },
};
