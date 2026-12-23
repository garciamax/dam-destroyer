# Dam Destroyer

A small 3D browser game: break a dam with a hammer, pickaxe, sledgehammer and dynamite, and watch the water
burst through, erode the breach and flood the cozy village downstream.

**Play:** https://garciamax.github.io/dam-destroyer/

## Maps
Pick a map with the switcher at the top of the HUD (or press **M** to cycle, or open `?map=village|mountains|factory`).
- **Forest Village**: a wooded valley with a creek, cottages, a footbridge, water towers and a windmill.
- **Mountains**: a narrow alpine gorge with snowy peaks, a steep fast river, chalets, a sawmill with a water wheel, water towers and a chapel.
- **Factory**: a tougher concrete dam above an industrial yard with a straight canal, a sawtooth-roof hall, smokestacks, tanks, water towers and stacked shipping containers.

Map definitions (terrain, colours, lighting, dam material and scenery) live in `maps.js`.

## Assets
Buildings are procedural and live in [`assets/`](assets/README.md), each with its own params and five destruction levels.
Try them at `/assets/sandbox/`.

Built with [Three.js](https://threejs.org/) — no build step. Voxel dam, shallow-water ("virtual pipes")
simulation, erosion, water pressure, structural collapse and debris physics in `main.js`; buildings, towers and
bridges fail in `wreck.js`: they lean under the flood's load, then their walls topple and shatter, roofs and
chimneys come off, timber floats away and masonry sinks, and the foundations stay behind.

## Controls
- **Mouse:** hold left button to use the tool · right drag to rotate · middle drag to pan · wheel to zoom · 1–4 tools · M next map · R reset
- **Touch:** tap / hold the dam to use the tool · drag elsewhere to rotate · two fingers to rotate and pinch-zoom

## Run locally
```
python3 -m http.server 8000
```
then open http://localhost:8000.

See [PLAN.md](PLAN.md) for the design and roadmap.
