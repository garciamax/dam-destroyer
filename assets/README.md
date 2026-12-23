# Assets

Procedural buildings, one file each. The same definition feeds the game and the sandbox.

| File | What it holds |
| --- | --- |
| `house.js`, `chapel.js`, `sawmill.js`, `windmill.js`, `watertower.js`, `controltower.js`, `hall.js`, `warehouse.js`, `office.js` | The assets: params, presets, `build(params, kit)` |
| `parts.js` | Walls (with trimmed doors and windows), round towers, railings and rubble that know all destruction levels |
| `roofs.js` | Gable, flat and fallen roofs, and chimney pots |
| `extras.js` | Porch, balcony, dormers and canopy, each with its own damage |
| `params.js` | Param types, validation, random variants |
| `kit.js` | Shared materials and simple meshes |
| `patterns.js` | The shader behind the surface patterns |
| `index.js` | The registry |
| `check.js` | Self-test, run with `sandbox.check()` |
| `sandbox/` | The page to try assets in; `scene.js` is the ground and scenery around them |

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

## Trim
Openings go on with `walls(...).fix(side, c, y, width, height, material, { trim })`. `trim` is `window` (frame, glazing
bars, sill), `shutters` (the same plus two shutters, painted `shutter`, only if they fit within `room` either side),
`door` (frame, lintel, doorstep, handle), `roller` (jambs, head box, ribs) or `band` (head, sill and mullions, for
`slot` of a strip window split into `split` lights). `frame` is the material, the kit's off-white `M.trim` by default.

Each trim box only goes on if there is wall behind it. Broken windows lose their glazing bars and may lose shutters.
Trim meshes are tagged `userData.trim`, and `build()` merges those with the same parent and tag into one, the colours
painted on the vertices (`kit.M.paint`). Small parts that need no box each are drawn with `kit.painter()` the same way.
In a collapse trim rides on the nearest wall panel (or stays with its parent mesh) and is gone when that breaks up;
it never turns into wreckage of its own.

## Roofs
`gableRoof()` takes `cover`: `tiles`, `shingles` or `metal` (standing seams), and `frame` for the boards along its
edges. Gable walls are painted like the walls below. Tiles grow with the roof to keep the triangle count down. Some
are missing once the building is cracked, none sit over a hole, and the fallen roof keeps some. `flatRoof()` has a
parapet, a hatch and a vent; the parapet breaks where the roof under it has. All of this is trim on the roof mesh, so
it falls along with it.

## Shapes
All off by default, so houses already on the maps stay as they are.

| Param | What it adds | As it breaks |
| --- | --- | --- |
| house `wing` | a lower side wing of that length at the back, its own cross gable | like the house: it is a second `houseShell` |
| house `porch` | deck, posts and a lean-to roof over the door (under a balcony, the posts carry that) | 2: a post gone, roof sagging; 3: only the deck |
| house `dormers` | up to three in the front slope, fewer or none where the roof is too small | ride on the roof and go with it |
| house `balcony` | over the door, with a glazed door; needs two floors | 2: hangs askew; 3: gone |
| office `setback` | narrower top floors on a terrace, at least one full floor stays | 3: fallen, a piece of wall leans on the ruin |
| office `entrance` | glass double door under a canopy | 2: canopy tips; 3: gone |

Presets `farmhouse`, `villa` and the office's `setback tower` show them. A second shell in a building needs its own
`id` (see `houseShell`), so that its parts and damage are its own. A group marked `userData.block` comes down in one
piece in a collapse, instead of wall by wall.

## Surface patterns
`kit.mat(color, { pattern })` draws `plaster`, `planks`, `brick`, `stone`, `corrugated` or `concrete` on a surface.
It is computed from object-space position, so it stays put on parts that fall, and fades to the plain colour in the
distance. y must be up in the mesh's own frame. All patterns share one shader program. `kit.M.masonry` is the stone of
chimneys and plinths. The house picks its pattern with `walls`: `plaster`, `timber` (planks), `brick` or `stone`.

## Sandbox
Run `python3 -m http.server 8000` in the project folder and open http://localhost:8000/assets/sandbox/.

For agents, the URL sets everything, and `ui=0` hides the panel for clean screenshots:
`/assets/sandbox/?asset=house&floors=2&height=2&damage=3&view=front&ui=0`

The asset stands on one of these grounds, picked in the panel, with `ground=` in the URL or `sandbox.ground(name)`:

| `ground` | |
| --- | --- |
| `meadow` | rolling grass with a path to the front, a fence, trees, bushes and rocks. The default |
| `slope` | a hillside falling towards +x, the ground levelled just enough under the asset |
| `yard` | concrete slabs, a road, crates, barrels, pallets and lamp posts |
| `flat` | a plain green square with a line per metre |

**For clean shots that can be compared or measured, use `ground=flat`**: nothing but the asset changes between them.
Scenery keeps clear of the asset at any size and out of the way of the five views, and its spots are fixed, so it only
shows or hides as the asset grows. The light (`light=village`, `mountains` or `factory`) colours sky and haze too.
In a flood the water stands `depth` above the height under the asset, so higher ground stays dry.

**Destroy gradually** takes the asset from the chosen level to collapse in up to 12 seconds, without water, through the
same wreckage code as the game. The button then turns into **Rebuild**. The other controls are in sections that start closed.

In the page, `window.sandbox` offers:
```js
sandbox.list()                          // ids and presets
sandbox.describe('house')               // params with type, default, range and hint
sandbox.load('house', { floors: 2 })    // show it; returns the full params
sandbox.set({ damage: 2 })              // change some, keep the rest
sandbox.preset('chalet'); sandbox.randomize(42)
sandbox.view('front'); sandbox.light('factory'); sandbox.ground('flat')
sandbox.flood({ depth: 0.8, speed: 1.6 }); sandbox.step(2)  // runs 2 s at once, returns level and stress
sandbox.destroy({ seconds: 12 }); sandbox.step(13)          // without water; from intact to collapse, 2 s at least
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
     build: (p, k) => houseShell(k, p, { timber: true, chimney: false, wallMat: k.mat(p.wallColor, { pattern: 'planks' }), roofMat: k.mat(0x4a4f57) }).g,
   };
   ```
2. Import and list it in `index.js`. It appears in the sandbox with controls for its params.
3. Run `sandbox.check('barn')`.

Conventions: metres, ground at y = 0, front door towards +x, ridge along z. Build from `parts.js` and the destruction
levels come for free. Take randomness only from `dmg.roll(name)` or a seed param, never `Math.random()`. Give a part that
should visibly fall off a `userData.part` name. `kind` is one of `KINDS` in `wreck.js`.
