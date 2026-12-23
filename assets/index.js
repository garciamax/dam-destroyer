import { build, setDamage as rebuild } from './asset.js';
import house from './house.js';
import chapel from './chapel.js';
import sawmill from './sawmill.js';
import windmill from './windmill.js';
import watertower from './watertower.js';
import controltower from './controltower.js';
import hall from './hall.js';
import warehouse from './warehouse.js';
import office from './office.js';

// The registry. To add an asset: write its file, import it and list it here (see README.md).
export const ASSET_LIST = [house, chapel, sawmill, windmill, watertower, controltower, hall, warehouse, office];
export const ASSETS = Object.fromEntries(ASSET_LIST.map((a) => [a.id, a]));

export function getAsset(id) {
  if (!Object.hasOwn(ASSETS, id)) throw new Error(`No asset "${id}". Assets: ${Object.keys(ASSETS).join(', ')}`);
  return ASSETS[id];
}
export const createAsset = (id, params, kit) => build(getAsset(id), params, kit);
export const setDamage = (obj, level, kit) => rebuild(getAsset(obj.userData.asset.id), obj, level, kit);

export { createKit } from './kit.js';
export { eachEffect, clearance } from './asset.js';
export { resolveParams, changedParams, randomParams, DAMAGE_LEVELS, mulberry32 } from './params.js';
