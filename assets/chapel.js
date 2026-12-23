import * as THREE from 'three';
import { num, int, color, damageParams } from './params.js';
import { walls, rubble } from './parts.js';
import { houseShell } from './house.js';

export default {
  id: 'chapel', name: 'Chapel',
  params: {
    width: num(1.5, 1, 3), depth: num(2.4, 1.6, 5), height: num(1.4, 0.9, 3), roofPitch: num(0.8, 0.3, 1.4),
    windows: int(2, 0, 6), towerWidth: num(0.75, 0.5, 1.4), towerHeight: num(2.8, 1.8, 6), spire: num(1.3, 0.3, 3, 'Height of the spire'),
    wallColor: color('#f3efe6'), roofColor: color('#3e4650'),
    ...damageParams,
  },
  presets: { 'tall spire': { towerHeight: 3.6, spire: 2.6, towerWidth: 0.7 } },
  flood: (p) => ({ kind: 'building', colors: [p.wallColor, p.roofColor] }),
  build(p, k) {
    const wallMat = k.mat(p.wallColor, { pattern: 'plaster' }), roofMat = k.mat(p.roofColor, { roughness: 0.7 }), z = -p.depth / 2, tw = p.towerWidth;
    const { g, dmg } = houseShell(k, p, { windows: p.windows, chimney: false, wallMat, roofMat,
      frame: k.M.stone, sides: ['+x', '-x', '+z'] }); // the tower covers the -z end
    g.add(k.box(p.width + 0.2, 1.6, p.depth + 0.2, k.M.masonry, 0, -0.75, 0)); // plinth, so it can stand on a slope
    walls(g, k, dmg, { id: 'tower', w: tw, h: p.towerHeight, d: tw, mat: wallMat, z, sunk: 0 });
    rubble(g, k, dmg, { w: tw, d: tw, mats: [wallMat], z });
    if (dmg.level < 3) {
      const spire = k.cone((tw * 11) / 15, p.spire, 4, roofMat, 0, p.towerHeight + p.spire / 2, z);
      spire.rotation.y = Math.PI / 4;
      if (dmg.level === 2) { spire.rotation.x = 0.1; spire.position.y -= 0.04; } // knocked askew
      spire.userData.part = 'spire';
      // A cornice where it meets the tower and a cross on top, both square to the walls, not to the turned cone.
      const top = p.spire / 2, c = tw / 2 + 0.06, stone = k.M.stone.color;
      k.painter().in(new THREE.Matrix4().makeRotationY(-Math.PI / 4))
        .box(stone, -c, c, -top - 0.06, -top + 0.025, -c, c)
        .drum(stone, 0, top - 0.06, top + 0.045, 0, 0.045)
        .box(stone, -0.018, 0.018, top + 0.04, top + 0.3, -0.018, 0.018)
        .box(stone, -0.08, 0.08, top + 0.19, top + 0.225, -0.017, 0.017)
        .on(spire);
      g.add(spire);
    }
    return g;
  },
};
