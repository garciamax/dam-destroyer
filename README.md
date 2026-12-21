# Dam Destroyer

A small 3D browser game: break a dam with a hammer, pickaxe, sledgehammer and dynamite, and watch the water
burst through, erode the breach and flood the cozy village downstream.

**Play:** https://garciamax.github.io/damb-destroyer/

Built with [Three.js](https://threejs.org/) — no build step. Voxel dam, shallow-water ("virtual pipes")
simulation, erosion, water pressure, structural collapse and debris physics, all in `main.js`.

## Controls
- **Mouse:** hold left button to use the tool · right drag to rotate · middle drag to pan · wheel to zoom · 1–4 tools · R reset
- **Touch:** tap / hold the dam to use the tool · drag elsewhere to rotate · two fingers to rotate and pinch-zoom

## Run locally
```
python3 -m http.server 8000
```
then open http://localhost:8000.

See [PLAN.md](PLAN.md) for the design and roadmap.
