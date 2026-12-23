// ---------------------------------------------------------------------------
// Surface patterns for MeshStandardMaterial, drawn in the shader from object-space
// position, so nothing stretches or swims as a part falls, turns or shrinks. y is up
// and x, z are metres in every wall frame. All patterns share one program. Each one
// averages out to the material's own colour, and fades to it where it gets too fine
// for the pixels.
// ---------------------------------------------------------------------------
export const PATTERNS = ['plaster', 'planks', 'brick', 'stone', 'corrugated', 'concrete'];

const VARYINGS = 'varying vec3 vPatPos;\nvarying vec3 vPatNormal;\n';

const FUNCTIONS = /* glsl */ `
uniform int uPattern;
uniform mat3 normalMatrix;
vec2 patSlope = vec2(0.0); // of the relief, along u and v
float patJoint = 0.0;

float patHash(vec3 p) { // no sines: they lose precision on phones
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float patNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  #define N(x, y, z) patHash(i + vec3(x, y, z))
  return mix(mix(mix(N(0, 0, 0), N(1, 0, 0), f.x), mix(N(0, 1, 0), N(1, 1, 0), f.x), f.y),
    mix(mix(N(0, 0, 1), N(1, 0, 1), f.x), mix(N(0, 1, 1), N(1, 1, 1), f.x), f.y), f.z);
}
// 1 while details of this size are well resolved, 0 once a pixel of w metres swallows them.
float patFine(float size, float w) { return 1.0 - smoothstep(size * 0.25, size * 0.7, w); }
// Share of a pixel covered by a joint of half width h, d from its middle line.
float patLine(float d, float h, float w) { return clamp((min(d + w * 0.5, h) - max(d - w * 0.5, -h)) / w, 0.0, 1.0); }
// Slope of a rounded edge that is b wide and 'deep' high, e in from the joint.
float patBevel(float e, float b, float deep) { float t = clamp(e / b, 0.0, 1.0); return deep * 6.0 * t * (1.0 - t) / b; }

// Returns the factor on the colour at p = (u, v), where one pixel is w metres.
float patShade(vec2 p, vec2 w, vec3 at) {
  float px = max(w.x, w.y);
  if (uPattern == 0) { // plaster: soft blotches, a little grain
    return 1.0 + (patNoise(at * 3.5) - 0.5) * 0.17 * patFine(0.3, px) + (patNoise(at * 14.0) - 0.5) * 0.1 * patFine(0.07, px);
  }
  if (uPattern == 1) { // upright boards with a grain and a butt joint here and there
    const float W = 0.12, L = 1.1, J = 0.0045;
    float n = floor(p.x / W), x = p.x - n * W, y = mod(p.y + patHash(vec3(n, 7.0, 1.0)) * L, L);
    float board = floor((p.y + patHash(vec3(n, 7.0, 1.0)) * L) / L);
    float dx = min(x, W - x), dy = min(y, L - y);
    float cover = mix(max(patLine(dx, J, w.x), patLine(dy, J, w.y)), 2.0 * J / W, 1.0 - patFine(W, px));
    float tone = (patHash(vec3(n, board, 3.0)) - 0.5) * 0.3 * patFine(W * 1.6, px)
      + (patNoise(vec3(p.x * 45.0, p.y * 3.0, n)) - 0.5) * 0.16 * patFine(0.05, px);
    patSlope.x = patBevel(dx - J, 0.012, 0.005) * (x < W * 0.5 ? 1.0 : -1.0) * patFine(0.05, px);
    patJoint = cover;
    return (1.0 + tone) * (1.0 - 0.5 * cover) / (1.0 - 0.5 * 2.0 * J / W);
  }
  if (uPattern == 2) { // brick in running bond
    const float W = 0.17, H = 0.075, J = 0.0055;
    float row = floor(p.y / H), u = p.x / W + 0.5 * mod(row, 2.0);
    float x = fract(u) * W, y = p.y - row * H, dx = min(x, W - x), dy = min(y, H - y);
    float mean = 1.0 - (1.0 - 2.0 * J / W) * (1.0 - 2.0 * J / H);
    float cover = mix(1.0 - (1.0 - patLine(dx, J, w.x)) * (1.0 - patLine(dy, J, w.y)), mean, 1.0 - patFine(H, px));
    float tone = (patHash(vec3(floor(u), row, 5.0)) - 0.5) * 0.32 * patFine(W, px);
    vec2 dir = dx < dy ? vec2(x < W * 0.5 ? 1.0 : -1.0, 0.0) : vec2(0.0, y < H * 0.5 ? 1.0 : -1.0);
    patSlope = dir * patBevel(min(dx, dy) - J, 0.012, 0.0032) * patFine(0.05, px);
    patJoint = cover;
    return (1.0 + tone * (1.0 - cover)) * (1.0 - 0.36 * cover) / (1.0 - 0.36 * mean);
  }
  if (uPattern == 3) { // fieldstone: uneven rows of rounded blocks
    const float W = 0.2, H = 0.13, J = 0.007, R = 0.042;
    float v = p.y + (patNoise(vec3(p.x * 6.0, p.y * 3.0, 2.0)) - 0.5) * 0.05;
    float row = floor(v / H), u = p.x / W + patHash(vec3(row, 1.0, 9.0));
    #define EDGE(i) ((i) + (patHash(vec3(i, row, 4.0)) - 0.5) * 0.7)
    float n = floor(u);
    if (u < EDGE(n)) n -= 1.0; else if (u >= EDGE(n + 1.0)) n += 1.0;
    float a = EDGE(n), b = EDGE(n + 1.0);
    vec2 half_ = vec2((b - a) * W, H) * 0.5 - J, c = vec2((u - a) * W, v - row * H) - half_ - J;
    float r = min(R, min(half_.x, half_.y));
    vec2 q = abs(c) - half_ + r, o = max(q, 0.0);
    float e = r - length(o) - min(max(q.x, q.y), 0.0); // inwards from the edge of the stone
    float mean = 0.19;
    float cover = mix(clamp(0.5 - e / px, 0.0, 1.0), mean, 1.0 - patFine(H, px));
    float tone = (patHash(vec3(n, row, 8.0)) - 0.5) * 0.42 * patFine(W, px) + (patNoise(at * 22.0) - 0.5) * 0.16 * patFine(0.05, px);
    vec2 away = (length(o) > 0.0 ? o / length(o) : q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0)) * sign(c);
    patSlope = -away * patBevel(e, 0.035, 0.0065) * patFine(0.1, px);
    patJoint = cover;
    return (1.0 + tone * (1.0 - cover)) * (1.0 - 0.45 * cover) / (1.0 - 0.45 * mean);
  }
  if (uPattern == 4) { // corrugated steel: upright ribs, sheets that overlap
    const float P = 0.09, H = 0.62, J = 0.006;
    float t = p.x / P * 6.2832, fine = patFine(P, px), y = mod(p.y, H), lap = patLine(min(y, H - y), J, w.y);
    patSlope.x = -0.55 * sin(t) * fine;
    patJoint = mix(lap, 2.0 * J / H, 1.0 - patFine(0.2, px));
    float tone = (patHash(vec3(floor(p.x / (P * 7.0)), floor(p.y / H), 6.0)) - 0.5) * 0.12 * patFine(0.4, px);
    return (1.0 + tone + 0.13 * cos(t) * fine) * (1.0 - 0.3 * patJoint) / (1.0 - 0.3 * 2.0 * J / H);
  }
  // concrete: large cast panels with faint joints, board marks and tie holes
  const float W = 0.9, H = 0.45, J = 0.005;
  vec2 cell = floor((p - vec2(0.0, 0.1)) / vec2(W, H)), l = p - vec2(0.0, 0.1) - cell * vec2(W, H), d = min(l, vec2(W, H) - l);
  float mean = 2.0 * J / W + 2.0 * J / H;
  float cover = mix(max(patLine(d.x, J, w.x), patLine(d.y, J, w.y)), mean, 1.0 - patFine(0.12, px));
  float hole = clamp(0.5 - (length(d - vec2(0.09, 0.085)) - 0.014) / px, 0.0, 1.0) * patFine(0.06, px);
  float tone = (patHash(vec3(cell, 2.0)) - 0.5) * 0.11 * patFine(0.4, px) + (patNoise(at * 4.0) - 0.5) * 0.1 * patFine(0.25, px)
    + (patNoise(vec3(p.x * 1.5, p.y * 28.0, 3.0)) - 0.5) * 0.06 * patFine(0.035, px);
  vec2 dir = d.x < d.y ? vec2(l.x < W * 0.5 ? 1.0 : -1.0, 0.0) : vec2(0.0, l.y < H * 0.5 ? 1.0 : -1.0);
  patSlope = dir * patBevel(min(d.x, d.y) - J, 0.012, 0.0025) * patFine(0.04, px);
  patJoint = max(cover, hole);
  return (1.0 + tone) * (1.0 - 0.26 * cover) * (1.0 - 0.4 * hole) / (1.0 - 0.26 * mean);
}
`;

// Each face is mapped by the axis its normal is nearest to: u runs level on walls, v is up.
const COLOR = /* glsl */ `
vec3 patAxis = abs(vPatNormal), patWidth = max(fwidth(vPatPos), vec3(1e-5));
vec3 patU = vec3(1.0, 0.0, 0.0), patV = vec3(0.0, 1.0, 0.0);
if (patAxis.y > max(patAxis.x, patAxis.z)) patV = vec3(0.0, 0.0, 1.0);
else if (patAxis.x > patAxis.z) patU = vec3(0.0, 0.0, 1.0);
diffuseColor.rgb *= patShade(vec2(dot(vPatPos, patU), dot(vPatPos, patV)), vec2(dot(patWidth, patU), dot(patWidth, patV)), vPatPos);
`;

// Draws `name` on a material. kit.mat(color, { pattern }) is the usual way in.
export function applyPattern(material, name) {
  const id = PATTERNS.indexOf(name);
  if (id < 0) throw new Error(`No pattern "${name}". Patterns: ${PATTERNS.join(', ')}`);
  material.userData.pattern = name;
  material.customProgramCacheKey = () => 'pattern';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPattern = { value: id };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VARYINGS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPatPos = position;\nvPatNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${VARYINGS}${FUNCTIONS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${COLOR}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = min(1.0, roughnessFactor + patJoint * 0.12);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal - normalMatrix * (patU * patSlope.x + patV * patSlope.y));');
  };
}
