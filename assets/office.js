import * as THREE from 'three';
import { num, int, color, damageParams } from './params.js';
import { damageOf, walls, flatRoof, rubble } from './parts.js';

export default {
  id: 'office', name: 'Office block',
  params: {
    width: num(2.2, 1.6, 5), depth: num(2.6, 2.2, 7), floors: int(2, 1, 8), units: int(1, 0, 3, 'Air conditioning on the roof'),
    wallColor: color('#e4ddd0'), roofColor: color('#6f767d'),
    ...damageParams,
  },
  presets: { tower: { width: 2.4, depth: 2.4, floors: 6, units: 2, wallColor: '#c9ced2' } },
  flood: (p) => ({ kind: 'building', colors: [p.wallColor, p.roofColor], density: 2.4 }),
  build(p, k) {
    const g = new THREE.Group(), dmg = damageOf(p), { width: w, depth: d, floors } = p, h = 0.25 + 0.9 * floors;
    const wall = k.mat(p.wallColor), roof = k.mat(p.roofColor);
    const W = walls(g, k, dmg, { w, h, d, mat: wall, sunk: 0.25, floors });
    flatRoof(g, k, dmg, { w: w + 0.15, d: d + 0.15, y: h + 0.05, mat: roof, h, floors, walls: W, inner: { w, d } });
    for (let f = 0; f < floors; f++) { // a band of windows per floor, broken up into panes once it is damaged
      const y = 0.55 + f * 0.9, band = d - 0.4, panes = dmg.level ? Math.round(band / 0.45) : 1;
      for (let n = 0; n < panes; n++) W.fix('+x', ((n + 0.5) / panes - 0.5) * band, y, (band / panes) * (panes > 1 ? 0.94 : 1), 0.45, k.glass(), { thick: 0.04, glass: true });
    }
    for (let n = 0; n < p.units && dmg.level < 2; n++) {
      const unit = k.box(0.5, 0.3, 0.5, k.mat(0x8c9197), -0.4, h + 0.25, 0.6 - n * 0.7);
      unit.userData.part = `unit${n}`;
      g.add(unit);
    }
    rubble(g, k, dmg, { w, d, mats: [wall, roof] });
    return g;
  },
};
