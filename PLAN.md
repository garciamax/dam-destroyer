# Dam Destroyer — Game Plan

## Concept
A 3D map with a river valley. A dam blocks the river, so there is a full reservoir upstream and a
dry riverbed downstream. The player breaks the dam with tools, starting with a hammer. Broken pieces
fall as debris, water finds the gaps and pours through, and the flowing water erodes the edges
until the breach grows and the reservoir drains.

## Tech (browser, 3D)
- **Three.js** (ES modules loaded from a CDN with an import map, no build step).
- **Dam**: a voxel grid (0.5 m cubes) rendered as one `InstancedMesh`. Each voxel has HP and a material.
- **Water**: a 2.5D shallow-water simulation (the "virtual pipes" heightfield model) on a 128×128 grid
  that matches the voxel size. The dam feeds the water grid as an obstacle height per column: the
  lowest row that is open through the full dam thickness. Holes let water through at that height.
- **Erosion**: water moving through dam cells damages the nearby voxels in proportion to its flow,
  so a small breach widens and deepens on its own.
- **Structural collapse**: a flood fill from anchored voxels (ground or valley walls). Anything
  disconnected breaks loose as falling debris.
- **Debris**: a pooled `InstancedMesh` with simple custom physics (gravity, terrain bounce, water drag).
  No physics engine is needed for v1.

## Milestones
1. **Prototype (done in this repo)**: terrain, reservoir, voxel dam, hammer, water sim, erosion,
   collapse, debris, 4 tools unlocked by blocks destroyed, sound, reservoir drain win state.
2. **Feel pass**: better water rendering (shader with foam, waterfall spray particles),
   crack decals, a slow-motion moment on breach, better tool animations.
3. **Materials and levels**: three maps are in (Forest Village, Mountains, Factory) with a map switcher; next: wood/beaver dam → earth → stone → concrete → reinforced mega-dam.
   Rebar voxels that need specific tools.
4. **Progression**: currency from water released and blocks destroyed. Tool shop and upgrades
   (Hammer → Pickaxe → Sledgehammer → Jackhammer → Drill → Dynamite → Excavator → ...).
5. **Downstream payoff**: trees, houses and bridges the flood can wash away, plus score and stars.
6. **Performance**: move the water sim to a GPU compute shader (WebGPU/GPGPU) for bigger maps.

## Running
Serve the folder over HTTP (ES modules), e.g. `python3 -m http.server 8000`, and open
http://localhost:8000.

## Controls
- Left mouse (hold): use tool
- Right drag: rotate camera. Middle drag: pan. Wheel: zoom.
- 1–4: switch tool. R: reset.

## Debug URL flags
- `?breach` — cuts a small hole in the dam at start (water bursts through after ~10 s).
- `?simtest=1200` — runs N simulation frames synchronously at load and logs progress to the console.
- `?debug` — logs simulation timing every 100 frames.
