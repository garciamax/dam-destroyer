import * as THREE from 'three';
import { ASSET_LIST, createAsset, createKit, randomParams, resolveParams, DAMAGE_LEVELS } from './index.js';
import { KINDS } from '../wreck.js';

// Self-test for assets, used by sandbox.check(). Returns a list of problems, empty when all is well.

// Every vertex and colour of an object as one string, to tell two builds apart.
function fingerprint(obj) {
  obj.updateMatrixWorld(true);
  const v = new THREE.Vector3(), out = [JSON.stringify(obj.userData.flood)];
  let bad = false, h = 0;
  obj.traverse((m) => {
    if (m.userData.spin) out.push(JSON.stringify(m.userData.spin));
    if (!m.isMesh) return;
    const pos = m.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      if (!Number.isFinite(v.x + v.y + v.z)) bad = true;
      h = (Math.imul(h, 31) + Math.round(v.x * 1e4) * 7 + Math.round(v.y * 1e4) * 13 + Math.round(v.z * 1e4)) | 0;
    }
    out.push(m.material.color.getHexString(), m.material.userData.pattern);
    for (const c of m.geometry.attributes.color?.array ?? []) h = (Math.imul(h, 31) + Math.round(c * 1e3)) | 0;
  });
  return { key: out.join() + h, bad };
}
const free = (obj) => obj.traverse((m) => { if (m.isMesh) m.geometry.dispose(); });

export function checkAssets(ids = ASSET_LIST.map((a) => a.id), samples = 12) {
  const problems = [], kit = createKit();
  for (const asset of ASSET_LIST.filter((a) => ids.includes(a.id))) {
    const tell = (what, p) => problems.push(`${asset.id}: ${what}${p ? ' with ' + JSON.stringify(p) : ''}`);
    const print = (p) => { const obj = createAsset(asset.id, p, kit), f = fingerprint(obj); free(obj); return f; };
    const end = (which) => Object.fromEntries(Object.entries(asset.params).map(([k, s]) => [k, s[which] ?? s.def]));
    const bases = [{}, end('min'), end('max'), ...Object.values(asset.presets ?? {}), ...Array.from({ length: samples }, (_, n) => randomParams(asset, n + 1))];

    for (const base of bases) for (let damage = 0; damage < DAMAGE_LEVELS.length; damage++) {
      const p = { ...base, damage };
      try {
        const obj = createAsset(asset.id, p, kit), box = new THREE.Box3().setFromObject(obj), f = fingerprint(obj);
        if (f.bad) tell('has broken vertices', p);
        else if (box.min.y > 0.05) tell(`floats ${box.min.y.toFixed(2)} above the ground`, p);
        if (!KINDS[obj.userData.flood?.kind]) tell('has no valid flood kind', p);
        free(obj);
        if (print(p).key !== f.key) tell('is not the same twice', p);
      } catch (e) { tell(`fails: ${e.message}`, p); }
    }
    // Every param has to change something in at least one of the variants.
    for (const [key, s] of Object.entries(asset.params)) {
      const other = (v) => (s.type === 'bool' ? !v : s.type === 'pick' ? s.options.find((o) => o !== v) : s.type === 'color' ? (v === '#123456' ? '#654321' : '#123456') : v === s.max ? s.min : s.max);
      const works = bases.some((base) => [0, 2].some((damage) => { const p = resolveParams(asset, { damage, ...base }); return print(p).key !== print({ ...p, [key]: other(p[key]) }).key; }));
      if (!works) tell(`param "${key}" does nothing`);
    }
  }
  kit.dispose();
  return problems;
}
