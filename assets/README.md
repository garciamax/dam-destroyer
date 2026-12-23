# Assets

Procedural buildings, one file each. The same definition feeds the game and the sandbox.

| File | What it holds |
| --- | --- |
| `house.js`, `chapel.js`, `sawmill.js`, `windmill.js`, `hall.js`, `warehouse.js`, `office.js` | The assets: params, presets, `build(params, kit)` |
| `parts.js` | Walls, roofs, round towers and rubble that know all destruction levels |
| `params.js` | Param types, validation, random variants |
| `kit.js` | Shared materials and simple meshes |
| `index.js` | The registry |
| `check.js` | Self-test, run with `sandbox.check()` |
| `sandbox/` | The page to try assets in |

## Use one in the game
In a map's `build(k)` in `maps.js`:
```js
k.spawn('house', { width: 2, floors: 2, wallColor: '#f4d9c6' }, x, z, { rot: 0.4 });
```
Params you leave out get their defaults. Unknown names and wrong types throw; numbers out of range are clamped with a
warning. Smoke, turning parts, tree clearance and flood behaviour are wired up for you. `{ kind: null }` as an option
keeps the flood away from a building.

## Destruction levels
Every building takes `damage` (0 to 4) and `damageSeed` (where the cracks and holes go).

| Level | Name | Looks like | In the game, from stress |
| --- | --- | --- | --- |
| 0 | Intact | | 0 |
| 1 | Cracked | cracks, bare patches, missing tiles, some windows out | 0.25 |
| 2 | Damaged | holes in walls and roof, chimney gone | 0.5 |
| 3 | Ruined | broken walls, roof fallen in | 0.78 |
| 4 | Destroyed | wall stumps under rubble | 1 (collapse) |

The flood builds up stress (`wreck.js`: `LEVEL_AT`, `FASTEST`, `FLATTENED`). A building that is spared halfway stays at
the level it reached. Maps can also place damaged buildings: `k.spawn('house', { damage: 3 }, x, z)`.

## Sandbox
Run `python3 -m http.server 8000` in the project folder and open http://localhost:8000/assets/sandbox/.

For agents, the URL sets everything, and `ui=0` hides the panel for clean screenshots:
`/assets/sandbox/?asset=house&floors=2&height=2&damage=3&view=front&ui=0`

In the page, `window.sandbox` offers:
```js
sandbox.list()                          // ids and presets
sandbox.describe('house')               // params with type, default, range and hint
sandbox.load('house', { floors: 2 })    // show it; returns the full params
sandbox.set({ damage: 2 })              // change some, keep the rest
sandbox.preset('chalet'); sandbox.randomize(42)
sandbox.view('front'); sandbox.light('factory')
sandbox.flood({ depth: 0.8, speed: 1.6 }); sandbox.step(2)  // runs 2 s at once, returns level and stress
sandbox.stats(); sandbox.code(); sandbox.link(); sandbox.snapshot()  // snapshot is a PNG data URL
sandbox.check()                         // tests all assets; [] means all is well
```

## Add an asset
1. Write `assets/barn.js`:
   ```js
   import { num, color, damageParams } from './params.js';
   import { houseShell } from './house.js';

   export default {
     id: 'barn', name: 'Barn',
     params: { width: num(2, 1, 4), depth: num(4, 2, 8), height: num(1.4, 1, 3), roofPitch: num(0.6, 0.2, 1.2), wallColor: color('#8c3b2a'), ...damageParams },
     flood: (p) => ({ kind: 'building', colors: [p.wallColor], density: 0.65 }),
     build: (p, k) => houseShell(k, p, { timber: true, chimney: false, wallMat: k.mat(p.wallColor), roofMat: k.mat(0x4a4f57) }).g,
   };
   ```
2. Import and list it in `index.js`. It appears in the sandbox with controls for its params.
3. Run `sandbox.check('barn')`.

Conventions: metres, ground at y = 0, front door towards +x, ridge along z. Build from `parts.js` and the destruction
levels come for free. Take randomness only from `dmg.roll(name)` or a seed param, never `Math.random()`. Give a part that
should visibly fall off a `userData.part` name. `kind` is one of `KINDS` in `wreck.js`.
