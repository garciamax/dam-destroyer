import * as THREE from 'three';
import { num, int, color, damageParams } from './params.js';
import { damageOf, roundTower, darker, rubble } from './parts.js';

export default {
  id: 'windmill', name: 'Windmill',
  params: {
    height: num(3.2, 2, 7, 'Tower height'), baseRadius: num(0.85, 0.5, 2), topRadius: num(0.55, 0.3, 1.5), sides: int(8, 5, 20), capHeight: num(1, 0.3, 2.5),
    blades: int(4, 2, 8), bladeLength: num(2.3, 1, 4), bladeWidth: num(0.34, 0.1, 0.8), speed: num(-0.8, -4, 4, 'Radians per second'),
    wallColor: color('#f1e6cf'), roofColor: color('#b5482f'), sailColor: color('#f1e6cf'),
    ...damageParams,
  },
  presets: { 'dutch mill': { height: 4.4, baseRadius: 1.3, topRadius: 0.75, bladeLength: 3, wallColor: '#8a5c36', roofColor: '#4a4f57' } },
  flood: (p) => ({ kind: 'tower', colors: [p.wallColor, p.roofColor], clear: p.bladeLength + 0.3 }),
  build(p, k) {
    const g = new THREE.Group(), dmg = damageOf(p), { level } = dmg, H = p.height, L = p.bladeLength;
    const wall = k.mat(p.wallColor, { pattern: 'plaster' }), roof = k.mat(p.roofColor, { roughness: 0.7 });
    roundTower(g, k, dmg, { rTop: p.topRadius, rBottom: p.baseRadius, h: H, sides: p.sides, sunk: 1.2, mat: wall });
    if (level < 3) g.add(k.box(0.3, 0.5, 0.04, level < 2 ? k.M.darkWood : k.M.hole, 0, 0.05, p.baseRadius - 0.05)); // door
    if (level < 3) {
      const cap = k.cone(p.topRadius + 0.25, p.capHeight, p.sides, roof, 0, H + p.capHeight / 2, 0);
      if (level === 2) cap.rotation.z = 0.12;
      cap.userData.part = 'cap';
      const top = p.capHeight / 2, wood = k.M.darkWood.color;
      k.painter()
        .drum(darker(roof, 0.65), 0, -top - 0.05, -top + 0.035, 0, p.topRadius + 0.29, p.sides) // eaves ring
        .drum(wood, 0, top - 0.12, top + 0.08, 0, 0.035).drum(wood, 0, top + 0.06, top + 0.15, 0, 0.065) // finial
        .on(cap);
      g.add(cap);
      const rotor = new THREE.Group();
      for (let n = 0; n < p.blades; n++) {
        const r = dmg.roll(`blade${n}`);
        if (level === 2 && r < 0.5) continue; // snapped off
        const arm = new THREE.Group();
        arm.add(k.box(0.06, L, 0.05, k.M.darkWood, 0, L / 2, 0));
        const torn = level && r < 0.75 ? 0.45 : 1; // share of the sail left, from the hub out
        const sail = (L - 0.6) * torn;
        arm.add(k.box(p.bladeWidth, sail, 0.03, k.mat(p.sailColor), p.bladeWidth / 2 + 0.03, 0.5 + sail / 2, 0));
        arm.rotation.z = (n / p.blades) * Math.PI * 2;
        arm.userData.part = `blade${n}`;
        rotor.add(arm);
      }
      rotor.add(k.box(0.22, 0.22, 0.3, k.M.darkWood));
      rotor.position.set(0, H - 0.1, p.topRadius + 0.2);
      if (level < 2) rotor.userData.spin = { axis: 'z', speed: p.speed * (level ? 0.4 : 1) };
      g.add(rotor);
    }
    rubble(g, k, dmg, { w: p.baseRadius * 1.6, d: p.baseRadius * 1.6, mats: [wall, roof], timber: true });
    return g;
  },
};
