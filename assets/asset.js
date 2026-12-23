import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { resolveParams } from './params.js';

// Trim comes as many small boxes: make one mesh per parent and tag, their colours painted on the vertices.
// Patterned trim keeps its own material.
function mergeTrim(obj, paint) {
  const groups = new Map();
  obj.traverse((m) => {
    if (!m.userData.trim || m.userData.own || m.material.userData.pattern) return; // own: complete as it is
    const key = [m.parent.uuid, m.userData.trim].join();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  });
  for (const list of groups.values()) {
    const geos = list.map((m) => {
      m.updateMatrix();
      const geo = m.geometry.applyMatrix4(m.matrix), c = m.material.color, n = geo.attributes.position.count;
      return geo.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
    });
    const merged = new THREE.Mesh(mergeGeometries(geos), paint);
    Object.assign(merged.userData, list[0].userData);
    list[0].parent.add(merged);
    for (const m of list) { m.removeFromParent(); m.geometry.dispose(); }
  }
}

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
  mergeTrim(obj, k.M.paint);
  obj.name = asset.id;
  obj.userData.asset = { id: asset.id, params: p };
  obj.userData.flood = asset.flood(p);
  obj.traverse((m) => {
    if (!m.isMesh) return;
    m.castShadow = !(m.userData.decal || m.userData.flat); // flat: too shallow to be worth a shadow draw call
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
