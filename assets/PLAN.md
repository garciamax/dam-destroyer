# Plan: richer buildings

The assets look flat: plain boxes in one solid colour. Items are built in this order, one at a time, because they share `parts.js`.

## Todo
- [x] 1. Trim around doors and windows
- [x] 2. Roof detail
- [x] 3. Surface patterns
- [x] 4. Richer shapes
- [x] 5. Sandbox scene

## Rules for every item
- `sandbox.check()` returns `[]`; no console errors or warnings in the sandbox or on the three maps.
- All five damage levels look right: nothing floats, covers a hole, or stays behind when what it was fixed to is gone.
- Randomness only from `dmg.roll(name)` / `dmg.rand(name)`. Existing names keep their meaning, so existing damage doesn't move.
- Merge small parts. A default house stays at 20 meshes or fewer at level 0 and any default asset at 6000 triangles or fewer.
- The maps hold 60 fps and get at most 50% more draw calls than before (219 village, 206 mountains, 159 factory).
- A collapse makes no more than about 25% more pieces than before. Trim must never become loose bodies of its own.
- Colours of new parts come from the asset's params or the shared kit. Same compact code style, no new dependencies.
- `assets/README.md` describes what is new.

## 1. Trim around doors and windows
**Goal:** openings read as real windows and doors instead of stickers.
- `W.fix()` in `parts.js` takes a `trim` option: `window` (frame, glazing bars, projecting sill), `shutters` (the same plus two shutters),
  `door` (frame, lintel, doorstep, handle), `roller` (jambs, head box, ribs) and `band` (mullions and a sill). Glass sits behind the front of its frame.
- Broken windows (`hole`) keep a frame, lose the glazing bars and may lose a shutter by a named roll. No wall behind it: no trim.
- Trim is tagged `userData.trim = '<wall id><side>'`. `build()` in `asset.js` merges trim with the same parent, tag and material into one mesh.
- `wreck.js`: a trim mesh always goes with the wall panel nearest to it (or its parent mesh), never becomes a body or shards of its own.
- Windows on the bare walls: back of the house (`-x`), sides and back of the office. Not where a tower, wing or wheel is.
- House gets `shutters: bool(true)` and `trimColor`; other assets pick a fitting trim from the kit.

**Quality check:** levels 0 to 4 of house, town house, chapel, office, hall and warehouse; frames ride along on falling walls in a flood.

## 2. Roof detail
**Goal:** the roof, most of what the game camera sees, has relief.
- `gableRoof()`: overlapping tile courses split into tiles, slightly uneven in height, ridge cap, bargeboards on the gable ends, gutter along the eaves.
  `cover` option: `tiles`, `shingles`, `metal` (standing seams, for the warehouse).
- Tiles are left out where a hole is (level 2) and where patches are missing (level 1), which shows the bare roof underneath. Tile size grows with the roof to stay in budget.
- The gable triangle gets the wall's colour, set back under the bargeboards, as on a real house.
- `flatRoof()`: raised parapet edge, coping, a roof hatch or vent. Hall teeth get seams. Chimney gets a cap and pots.
- `fallenRoof()` keeps some tiles. Roof trim is a child of the roof mesh it sits on, so it falls and shatters along with it.

**Quality check:** same levels; the roof comes off as one with its tiles at level 3 and in a collapse; no z-fighting; edges closed from every view.

## 3. Surface patterns
**Goal:** walls and roofs have a material you can recognise up close, calm from the game camera.
- `k.mat(color, { pattern })` with `plaster`, `planks`, `brick`, `stone`, `corrugated`, `concrete`. Shader patch through `onBeforeCompile`, computed from
  object-space position and normal, so nothing stretches. Fades out with distance (`fwidth`) so it doesn't shimmer. Shared program per pattern.
- `kit.js` cache key includes the pattern; `darker()` rubble and wreck pieces keep working with plain colours.
- House `walls` gains `brick` and `stone`; each asset gets a fitting pattern by default.
- `check.js`: the fingerprint includes the pattern, so a param that only changes it counts as doing something.

**Quality check:** close-up and far views of all patterns, walls seen from all sides, floods, no shader warnings, fps.

## 4. Richer shapes
**Goal:** silhouettes other than box plus prism.
- House params, all off by default so placed maps don't change: `wing` (0 or a length; a lower side wing with its own cross gable at the back),
  `porch: bool`, `dormers: int(0..3)`, `balcony: bool` (needs two floors or more). Office: `setback: int` (smaller top floors) and `entrance: bool`.
- The wing is a second `houseShell` in a turned group with its own part ids, so damage and collapse come for free.
- Each part has its own damage story: porch posts snap and its roof sags at 2, gone at 3; dormers go with the roof; balcony hangs at 2, gone at 3.
- Presets that show it: `farmhouse`, `villa`, and `setback tower` for the office.

**Quality check:** each param alone and all together at all levels, at min and max sizes; flood; every fallen part has its own name.

## 5. Sandbox scene
**Goal:** assets are judged in a place like the game's instead of on a flat grid.
- New `assets/sandbox/scene.js`: `ground` = `meadow` (default: rolling grass, path to the door, fence, trees, rocks, tufts), `slope`, `yard` (concrete slabs, asphalt), `flat` (the old grid).
  In the panel, the URL (`ground=flat`) and `sandbox.ground()`.
- Height at the origin is 0 and scenery stays clear of the asset, whatever its size. Seeded, instanced, few draw calls. Colours follow the chosen light.
- The flood uses the ground: `groundAt`, `G` and depth per cell = water level minus ground. On `flat` the result is the same as before.
- Agents' URLs with `ui=0` keep working; README explains `ground=flat` for clean shots.

**Quality check:** all grounds with a small and the largest asset, all views and lights, flood on each ground, phone width.
