// ---------------------------------------------------------------------------
// Param schema for assets: plain data, no Three.js. Each asset lists its params
// with these helpers; the sandbox builds its controls from them and agents read
// them as JSON through sandbox.describe(id).
// ---------------------------------------------------------------------------
export const num = (def, min, max, hint = '', step = 0.01) => ({ type: 'number', def, min, max, step, hint });
export const int = (def, min, max, hint = '') => ({ type: 'int', def, min, max, step: 1, hint });
export const bool = (def, hint = '') => ({ type: 'bool', def, hint });
export const color = (def, hint = '') => ({ type: 'color', def, hint });
export const pick = (def, options, hint = '') => ({ type: 'pick', def, options, hint });
export const seed = (def = 1) => ({ type: 'int', def, min: 0, max: 9999, step: 1, hint: 'Same seed, same shape', seed: true });

// Every building takes these two. Same seed: the damage of one level grows out of the level before it.
export const DAMAGE_LEVELS = ['Intact', 'Cracked', 'Damaged', 'Ruined', 'Destroyed'];
export const damageParams = {
  damage: { ...int(0, 0, DAMAGE_LEVELS.length - 1, DAMAGE_LEVELS.map((n, i) => `${i} ${n}`).join(', ')), labels: DAMAGE_LEVELS, keep: true },
  damageSeed: { ...seed(), hint: 'Where the cracks and holes go', keep: true },
};

// Small seeded random generator: the same seed always gives the same sequence.
export function mulberry32(a) {
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function clean(asset, key, s, v) {
  const bad = (want) => { throw new Error(`${asset.id}.${key}: expected ${want}, got ${JSON.stringify(v)}`); };
  if (s.type === 'number' || s.type === 'int') {
    if (v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(+v)) bad('a number');
    const n = s.type === 'int' ? Math.round(+v) : +v, c = Math.min(s.max, Math.max(s.min, n));
    if (c !== n) console.warn(`${asset.id}.${key}: ${n} is outside ${s.min}..${s.max}, using ${c}`);
    return c;
  }
  if (s.type === 'bool') {
    if (v === true || v === 'true' || v === '1' || v === 1) return true;
    if (v === false || v === 'false' || v === '0' || v === 0) return false;
    return bad('true or false');
  }
  if (s.type === 'color') { // 0xb5482f, '#b5482f' or 'b5482f' (handy in URLs)
    if (Number.isInteger(v) && v >= 0 && v <= 0xffffff) return '#' + v.toString(16).padStart(6, '0');
    const m = /^#?([0-9a-f]{6})$/i.exec(v);
    return m ? '#' + m[1].toLowerCase() : bad('a colour like #b5482f');
  }
  return s.options.includes(v) ? v : bad(`one of ${s.options.join(', ')}`);
}

// Full, valid set of params: defaults filled in, numbers clamped to their range.
// Unknown names and values of the wrong type throw, so typos never pass silently.
export function resolveParams(asset, given = {}) {
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(asset.params, key)) throw new Error(`${asset.id} has no param "${key}". Params: ${Object.keys(asset.params).join(', ')}`);
  }
  const out = {};
  for (const [key, s] of Object.entries(asset.params)) out[key] = clean(asset, key, s, given[key] ?? s.def);
  return out;
}

// Only what differs from the defaults: short code snippets and URLs.
export function changedParams(asset, given) {
  const p = resolveParams(asset, given), d = resolveParams(asset);
  return Object.fromEntries(Object.entries(p).filter(([k, v]) => v !== d[k]));
}

// A random but sensible variant: every param drifts from its default, at most halfway to its limits.
export function randomParams(asset, seedValue = 1) {
  const r = mulberry32(seedValue), out = {};
  for (const [key, s] of Object.entries(asset.params)) {
    if (s.keep) continue; // damage is chosen, not rolled
    if (s.seed) out[key] = Math.floor(r() * (s.max + 1));
    else if (s.type === 'number' || s.type === 'int') {
      const v = (s.def + s.min + r() * (s.max - s.min)) / 2;
      out[key] = +Math.min(s.max, Math.max(s.min, Math.round(v / s.step) * s.step)).toFixed(4);
    } else if (s.type === 'bool') out[key] = r() < 0.5;
    else if (s.type === 'pick') out[key] = s.options[Math.floor(r() * s.options.length)];
    else {
      const hex = parseInt(resolveParams(asset)[key].slice(1), 16);
      const ch = [16, 8, 0].map((b) => Math.round(Math.min(255, Math.max(0, ((hex >> b) & 255) + (r() - 0.5) * 90))));
      out[key] = '#' + ch.map((c) => c.toString(16).padStart(2, '0')).join('');
    }
  }
  return out;
}
