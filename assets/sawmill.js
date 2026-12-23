import * as THREE from 'three';
import { num, int, color, damageParams } from './params.js';
import { houseShell } from './house.js';

// The axle runs along x.
function waterWheel(k, dmg, radius, paddles) {
  const wheel = new THREE.Group(), wood = k.M.darkWood, r = radius - 0.08;
  wheel.add(k.cylinder(0.1, 0.1, 0.5, 8, wood).rotateZ(Math.PI / 2));
  for (const s of [-0.16, 0.16]) wheel.add(new THREE.Mesh(new THREE.TorusGeometry(radius, 0.04, 6, 16), wood).rotateY(Math.PI / 2).translateZ(s));
  for (let n = 0; n < paddles; n++) {
    if (dmg.roll(`paddle${n}`) < [0, 0.15, 0.4, 0.6, 1][dmg.level]) continue;
    const a = (n / paddles) * Math.PI * 2, b = k.box(0.36, 0.05, 0.28, k.M.wood, 0, Math.sin(a) * r, Math.cos(a) * r);
    b.rotation.x = -a;
    wheel.add(b);
  }
  return wheel;
}

// Stacked three to a row; they roll apart as the damage grows.
function logPile(k, dmg, count) {
  const g = new THREE.Group(), loose = [0, 0, 0.25, 0.6, 1][dmg.level];
  for (let n = 0; n < count; n++) {
    const r = dmg.rand(`log${n}`), row = Math.floor(n / 3);
    const log = k.cylinder(0.09, 0.09, 1.4, 6, k.M.wood, ((n % 3) * 0.19 - 0.19) * (1 + loose * 1.5) + (r() - 0.5) * loose * 0.8, 0.1 + row * 0.16 * (1 - loose), (r() - 0.5) * loose * 0.6);
    log.rotation.set(Math.PI / 2, 0, (r() - 0.5) * loose * 1.6);
    g.add(log);
  }
  return g;
}

// A timber house with a water wheel on its door side (+x) and logs stacked at the end (+z).
export default {
  id: 'sawmill', name: 'Sawmill',
  params: {
    width: num(1.6, 1.2, 3), depth: num(2.2, 1.6, 5), height: num(1.1, 0.8, 2.5), roofPitch: num(0.6, 0.2, 1.2),
    wheelRadius: num(0.58, 0.35, 1.4), paddles: int(8, 4, 20), wheelSpeed: num(1.3, -4, 4, 'Radians per second'),
    logs: int(5, 0, 18), wallColor: color('#7a4b2a'), roofColor: color('#5b4a3e'),
    ...damageParams,
  },
  flood: (p) => ({ kind: 'building', colors: [p.wallColor, p.roofColor], density: 0.65, clear: Math.max(1.9, p.depth * 0.75) }),
  build(p, k) {
    const { g, dmg } = houseShell(k, p, { timber: true, cover: 'shingles', wallMat: k.mat(p.wallColor, { pattern: 'planks' }), roofMat: k.mat(p.roofColor, { roughness: 0.7 }) });
    if (dmg.level < 4) {
      const wheel = waterWheel(k, dmg, p.wheelRadius, p.paddles);
      wheel.position.set(p.width / 2 + 0.35, p.wheelRadius - 0.13, 0.3);
      wheel.userData.part = 'wheel';
      if (dmg.level < 2) wheel.userData.spin = { axis: 'x', speed: p.wheelSpeed };
      else wheel.rotation.z = dmg.level === 2 ? -0.12 : -0.45; // off its axle
      g.add(wheel);
    }
    const pile = logPile(k, dmg, p.logs);
    pile.position.set(-0.4, 0, p.depth / 2 + 0.5);
    g.add(pile);
    return g;
  },
};
