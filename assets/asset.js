import * as THREE from 'three';
import { resolveParams } from './params.js';

// Build one asset definition with (partial) params. Returns a THREE.Group standing on y = 0.
//
// What the group carries for whoever places it:
//   userData.asset           { id, params }  the full params it was built from
//   userData.flood           { kind, colors, density, shatter, clear }  how it stands up to water
//   userData.spin  (any child) { axis, speed }  parts that turn
//   userData.smoke (any child) { at, size }     where smoke comes out, in that child's space
export function build(asset, params, k) {
  const p = resolveParams(asset, params);
  const obj = asset.build(p, k);
  obj.name = asset.id;
  obj.userData.asset = { id: asset.id, params: p };
  obj.userData.flood = asset.flood(p);
  obj.traverse((m) => {
    if (!m.isMesh) return;
    m.castShadow = !m.userData.decal;
    m.receiveShadow = true;
  });
  return obj;
}

// Rebuild a placed asset in place at another damage level. Returns the parts it was made of
// before, taken out of the scene but with their world matrices intact.
export function setDamage(asset, obj, damage, k) {
  obj.updateMatrixWorld(true);
  const next = build(asset, { ...obj.userData.asset.params, damage }, k), old = [...obj.children];
  obj.remove(...old);
  obj.add(...next.children);
  obj.userData = next.userData;
  obj.updateMatrixWorld(true);
  return old;
}

// Calls back for every turning part and every smoke source in an object.
export function eachEffect(obj, { spin, smoke }) {
  obj.traverse((o) => {
    if (o.userData.spin) spin?.(o, o.userData.spin);
    if (o.userData.smoke) smoke?.(o, o.userData.smoke);
  });
}

// Room an asset needs around it when trees and rocks are scattered.
export function clearance(obj) {
  if (obj.userData.flood.clear !== undefined) return obj.userData.flood.clear;
  const s = new THREE.Box3().setFromObject(obj, true).getSize(new THREE.Vector3());
  return Math.max(1.9, Math.max(s.x, s.z) / 2 + 0.4);
}
