import * as THREE from 'three';
import { num, int, color, damageParams } from './params.js';
import { damageOf, walls, fallenRoof, rubble } from './parts.js';

export default {
  id: 'hall', name: 'Factory hall',
  params: {
    width: num(4.5, 2, 9), depth: num(7, 3, 14), height: num(2.4, 1.2, 5),
    teeth: int(4, 1, 10, 'Sawtooth roof sections'), toothHeight: num(0.9, 0.3, 2), doors: int(2, 0, 5, 'Roller doors'), windows: int(6, 0, 12, 'On the end wall'),
    wallColor: color('#b8afa0'), roofColor: color('#6f767d'), doorColor: color('#3d4247'),
    ...damageParams,
  },
  flood: (p) => ({ kind: 'building', colors: [p.wallColor, p.roofColor], density: 2.4 }),
  build(p, k) {
    const g = new THREE.Group(), dmg = damageOf(p), { level } = dmg, { width: w, depth: d, height: h, toothHeight: th } = p;
    const wall = k.mat(p.wallColor), roof = k.mat(p.roofColor, { roughness: 0.6 }), dark = k.mat(p.doorColor, { roughness: 0.5 }), glass = k.glass();
    const W = walls(g, k, dmg, { w, h, d, mat: wall });
    const L = d / p.teeth;
    for (let n = 0; n < p.teeth && level < 3; n++) { // sawtooth roof with north lights
      if (level === 2 && dmg.roll(`tooth${n}`) < 0.3) continue; // caved in
      const zc = -d / 2 + L * (n + 0.5);
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-L / 2, 0), new THREE.Vector2(L / 2, 0), new THREE.Vector2(L / 2, th)]), { depth: w, bevelEnabled: false });
      geo.rotateY(-Math.PI / 2);
      geo.translate(w / 2, h, zc);
      const tooth = new THREE.Mesh(geo, roof);
      tooth.userData.part = `tooth${n}`;
      g.add(tooth);
      const broken = dmg.roll(`light${n}`) < [0, 0.4, 0.9][level];
      g.add(k.box(w * 0.92, th * 0.7, 0.04, broken ? k.M.hole : glass, 0, h + th * 0.45, zc + L / 2 + 0.02));
    }
    if (level === 3) fallenRoof(g, k, dmg, { w, d, h, span: w * 0.8, mat: roof, walls: W });
    const dh = Math.min(1.4, h * 0.9), dw = Math.min(1.5, (d / p.doors) * 0.8);
    for (let n = 0; n < p.doors; n++) W.fix('+x', ((n + 0.5) / p.doors - 0.5) * d, dh / 2, dw, dh, dark, { thick: 0.04 });
    for (let n = 0; n < p.windows; n++) W.fix('+z', -w / 2 + (w * (n + 0.5)) / p.windows, h * 0.7, (w / p.windows) * 0.84, 0.35, glass, { thick: 0.04, glass: true });
    rubble(g, k, dmg, { w, d, mats: [wall, roof] });
    return g;
  },
};
