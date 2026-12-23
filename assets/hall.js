import * as THREE from 'three';
import { num, int, color, damageParams } from './params.js';
import { damageOf, walls, darker, face, V, rubble } from './parts.js';
import { fallenRoof } from './roofs.js';

// Standing seams up the slope of a tooth, flashing along its ridge and a frame with mullions round its north light.
function toothTrim(k, tooth, { w, h, th, L, zc }) {
  const paint = k.painter(), roof = tooth.material, seam = darker(roof, 1.5), bar = k.M.concrete.color;
  const span = Math.hypot(L, th), count = Math.max(2, Math.round(w / 0.45));
  paint.in(face(V(0, L, -th).normalize(), V(0, th, L).normalize(), V(0, h, zc - L / 2)));
  for (let i = 0; i <= count; i++) {
    const x = (i / count - 0.5) * (w - 0.05);
    paint.box(seam, x - 0.018, x + 0.018, 0, span, -0.004, 0.028);
  }
  paint.box(darker(roof, 0.65), -w / 2 - 0.01, w / 2 + 0.01, span - 0.08, span + 0.01, -0.006, 0.042);
  paint.in(new THREE.Matrix4().makeTranslation(0, h + th * 0.45, zc + L / 2)); // the light's face
  const lw = w * 0.46, lh = th * 0.35, lights = Math.max(1, Math.round(w / 0.7)), b = 0.04;
  for (const s of [-1, 1]) {
    paint.box(bar, -lw - b, lw + b, s * lh - b / 2, s * lh + b / 2, -0.004, s > 0 ? 0.062 : 0.08); // head and sill
    paint.box(bar, s * lw - b / 2, s * lw + b / 2, -lh + b / 2, lh - b / 2, -0.004, 0.058);
  }
  for (let i = 1; i < lights; i++) { const x = (i / lights - 0.5) * 2 * lw; paint.box(bar, x - 0.015, x + 0.015, -lh + b / 2, lh - b / 2, -0.004, 0.052); }
  paint.on(tooth);
}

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
    const wall = k.mat(p.wallColor, { pattern: 'brick' }), roof = k.mat(p.roofColor, { roughness: 0.6 }), dark = k.mat(p.doorColor, { roughness: 0.5 }), glass = k.glass();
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
      toothTrim(k, tooth, { w, h, th, L, zc });
      g.add(tooth);
      const broken = dmg.roll(`light${n}`) < [0, 0.4, 0.9][level];
      g.add(k.box(w * 0.92, th * 0.7, 0.04, broken ? k.M.hole : glass, 0, h + th * 0.45, zc + L / 2 + 0.02));
    }
    if (level === 3) fallenRoof(g, k, dmg, { w, d, h, span: w * 0.8, mat: roof, walls: W, cover: 'metal' });
    const dh = Math.min(1.4, h * 0.9), dw = Math.min(1.5, (d / p.doors) * 0.8);
    for (let n = 0; n < p.doors; n++) W.fix('+x', ((n + 0.5) / p.doors - 0.5) * d, dh / 2, dw, dh, dark, { trim: 'roller' });
    const ww = (w / p.windows) * 0.84;
    for (let n = 0; n < p.windows; n++) W.fix('+z', -w / 2 + (w * (n + 0.5)) / p.windows, h * 0.7, ww, 0.35, glass, { glass: true, trim: 'band', split: Math.max(1, Math.round(ww / 0.3)) });
    rubble(g, k, dmg, { w, d, mats: [wall, roof] });
    return g;
  },
};
