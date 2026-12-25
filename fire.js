// Pyre's fire for the web: the app's own scenes, gas simulation and burning paper, in WebGL 2.
// The numbers and formulas come from HearthRenderer and its EffectsTuning.json.

const hex = (h) => [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2);
const add = (a, b, s = 1) => a.map((v, i) => v + b[i] * s);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const C = {
  core: hex('#FFF4D6'), inner: hex('#FFC24B'), mid: hex('#FF7A1A'), outer: hex('#C8321E'), smoke: hex('#3A2A25'),
  char: hex('#2A1A12'), gold: hex('#FFE7A3'), deep: hex('#F5C451'), spark: hex('#CFE8FF'),
};

const SCENES = {
  fireplace: {
    lights: [[-0.24, 0.30, -0.10, 0.22, 0.30], [0.04, 0.46, -0.16, 0.26, 0.50], [0.05, 0.34, 0.50, 0.24, 0.45]],
    brightness: 0.5, cold: hex('#5A6B7A'), coldBrightness: 2.6, coldWhenLit: 0.03, sky: [-0.45, 0.75, 0.6],
    matte: -0.5, glow: [0.17, 0.01, 0.62, 0.25], draught: [0.62, 0.35, -0.02, 0.12], shimmer: [0.52, 0.12, 0.12, 0.42],
    chimney: 6, mound: 0.3, vents: 0.75, buoyancy: 7, depthFlow: 0.1, gust: 8,
    sheets: [[-0.26, 0.10, 0.86, 0.82, 0.75, 1.3], [-0.04, 0.10, 0.80, 0.66, 0.8, 4.7], [0.13, 0.02, 0.88, 0.24, 0.6, 7.9]],
    embers: [0.02, 0.24, -0.04, 0.32, 0.06, 0.12],
  },
  woodland: {
    lights: [[0.02, 0.52, -0.62, 0.45, 1.5625], [0.03, 0.5, -0.14, 0.26, 0.35], [0.04, 0.34, 0.5, 0.24, 0.35]],
    brightness: 1.05, cold: hex('#5D7085'), coldBrightness: 2.9, coldWhenLit: 0.28, sky: [-0.55, 0.7, 0.45],
    matte: -0.9, glow: [0.17, 0.01, 0.5, 0.2], draught: [0.75, 0.2, 0, 0.4], shimmer: [0.42, 0.1, 0.12, 0.46],
    chimney: 1.8, mound: 1.3, vents: 0.9, buoyancy: 10, depthFlow: 0.25, gust: 12.8,
    sheets: [[-0.22, 0.10, 0.46, 0.82, 0.75, 1.3], [-0.03, 0.10, 0.36, 0.76, 0.8, 4.7], [0.13, 0.02, 0.6, 0.24, 0.6, 7.9]],
    embers: [0.01, 0.28, -0.04, 0.2, 0.08, 0.1],
  },
};
const GAS = { min: [-0.8, 0], size: [1.6, 1.2] };
const BURN = { catch: 0.25, burn: 1.5, settle: 0.4, caught: 0.10, ragged: 0.13 };

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
#define saturate(x) clamp(x, 0.0, 1.0)
const float CY = 0.46, CZ = 2.6;
uniform sampler3D noiseMap;
vec4 noise4(vec3 p) { return textureLod(noiseMap, p / 8.0, 0.0); }
float ramp(float x, vec2 e) { return smoothstep(0.0, 1.0, (x - e.x) / (e.y - e.x)); }
vec2 setUV(vec2 s) { return vec2((s.x + 1.0) * 0.5, s.y + 0.12); }
vec3 unproject(vec2 s, float z) { vec2 eye = vec2(0.0, CY); return vec3(eye + (s - eye) * (CZ - z) / CZ, z); }
`;
const SCREEN = `#version 300 es
uniform vec2 viewMin, viewSize; out vec2 uv; out vec2 scene;
void main() { vec2 c = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); uv = c; scene = viewMin + c * viewSize; gl_Position = vec4(c * 2.0 - 1.0, 1.0, 1.0); }`;

const NOISE = HEAD + `in vec2 uv; uniform float layer; out vec4 o;
vec3 hash33(vec3 p) { uvec3 k = uvec3(1597334673u, 3812015801u, 2798796415u); uvec3 q = uvec3(ivec3(p)) * k; q = (q.x ^ q.y ^ q.z) * k; return vec3(q) / 4294967295.0; }
float g(vec3 p, vec3 off) {
  vec3 cell = floor(p), f = p - cell, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float c[8];
  for (int i = 0; i < 8; i++) { vec3 d = vec3(i & 1, (i >> 1) & 1, (i >> 2) & 1); c[i] = dot(normalize(hash33(mod(cell + d, 8.0) + off) * 2.0 - 1.0 + 1e-4), f - d); }
  vec4 x = mix(vec4(c[0], c[2], c[4], c[6]), vec4(c[1], c[3], c[5], c[7]), u.x); vec2 y = mix(x.xz, x.yw, u.y); return mix(y.x, y.y, u.z) * 1.6;
}
void main() { vec3 p = vec3(uv, layer) * 8.0; o = vec4(g(p, vec3(0)), g(p, vec3(31, 17, 73)), g(p, vec3(97, 53, 11)), g(p, vec3(13, 113, 41))); }`;

// Unpacks the grey sheet of maps into two pictures.
const UNPACK = HEAD + `in vec2 uv; uniform sampler2D color, maps; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
float tile(vec2 at) { return texture(maps, (vec2(uv.x, 1.0 - uv.y) + at) / vec2(2.0, 3.0)).r; }
void main() { a = vec4(texture(color, vec2(uv.x, 1.0 - uv.y)).rgb, tile(vec2(0, 2))); b = vec4(tile(vec2(0, 0)), tile(vec2(1, 0)), tile(vec2(0, 1)), tile(vec2(1, 1))); }`;

const LIGHT = `uniform vec4 lightAt[4]; uniform vec3 lightColor[4]; uniform vec3 coldAmbient, sky; uniform float time;
uniform sampler2D colorCrack, shape;
// Above the baked picture its top strip goes on, back and forth.
float above(vec2 s) { return max(setUV(s).y - 1.0, 0.0) / 0.22; }
vec2 baked(vec2 s) { vec2 u = setUV(s); float k = above(s); if (k > 0.0) { float m = mod(k, 2.0); u.y = 1.0 - 0.22 * (m < 1.0 ? m : 2.0 - m); } return clamp(u, 0.001, 0.999); }
float bakedDepth(vec2 s) { return textureLod(shape, baked(s), 0.0).z * 2.7 - 1.95; }
`;
const STAGE = HEAD + LIGHT + `in vec2 uv; in vec2 scene; uniform float embers, flicker, matte, topFade; uniform vec4 glow;
layout(location=0) out vec4 o; layout(location=1) out vec4 depth;
void main() {
  vec2 at = baked(scene); vec4 a = texture(colorCrack, at), b = texture(shape, at);
  vec3 albedo = a.rgb * a.rgb; vec2 nn = b.xy * 2.0 - 1.0; if (b.z > 0.3 && above(scene) > 0.0 && mod(above(scene), 2.0) < 1.0) nn.y = -nn.y; // not the sky
  vec3 n = vec3(nn, sqrt(saturate(1.0 - dot(nn, nn)))); float z = b.z * 2.7 - 1.95; vec3 p = unproject(scene, z); float open = b.w;
  vec3 light = coldAmbient * (0.35 + 0.65 * saturate(dot(n, sky))) * open;
  vec3 view = normalize(vec3(0.0, CY, CZ) - p), shine = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec3 to = lightAt[i].xyz - p; float sq = dot(to, to); vec3 l = to / sqrt(sq + 1e-5); float fall = 1.0 / (sq + lightAt[i].w * lightAt[i].w);
    float w = saturate((dot(n, l) + 0.25) / 1.25); light += lightColor[i] * fall * w * w * open;
    shine += lightColor[i] * fall * pow(saturate(dot(n, normalize(l + view))), 18.0) * open * 0.012;
  }
  vec3 color = albedo * light + shine * step(matte, z);
  float low = ramp(p.y, glow.xy) * ramp(abs(p.x), glow.zw), crack = setUV(scene).y > 1.0 ? 0.0 : a.a;
  if (crack > 0.02) {
    vec4 drift = noise4(p * 6.0 + vec3(0.0, -time * 0.10, time * 0.16)); float under = saturate(0.35 - n.y);
    float patchy = smoothstep(0.05, 0.75, 0.8 * drift.x + 0.4 * drift.y + 0.55 * low + 0.25 * under - 0.12);
    float heat = crack * patchy * (0.05 + low + 0.35 * under * ramp(p.y, vec2(0.32, 0.12))) * embers * flicker;
    vec3 hot = vec3(${C.mid.map((v) => (v * 6).toFixed(4))}), cool = vec3(${C.outer.map((v) => (v * 6).toFixed(4))});
    color += mix(cool, hot, saturate(heat * 1.4)) * heat;
    if (crack > 0.30 && low > 0.0) {
      vec4 still = noise4(p * 11.0); float ph = 6.2831853 * (time / 6.0 + still.z * 1.5);
      color += cool * smoothstep(0.30, 0.62, still.x) * smoothstep(0.30, 0.95, crack) * (0.65 + 0.35 * sin(ph)) * low * 0.5 * (1.0 - embers);
    }
  }
  color *= smoothstep(1.0, 0.82, abs(scene.x)) * mix(1.0, smoothstep(1.75, 0.8, scene.y), topFade);
  o = vec4(color, 1.0); depth = vec4(z, 0.0, 0.0, 1.0);
}`;

// ---- Gas. Four sheets at once: two velocities per texture, and one heat per channel.
const G = HEAD + `in vec2 uv; uniform sampler2D v0, v1, heat, curl, div, pressure, fuel; uniform vec2 cell;
uniform float dt, gtime, wind, buoyancy, chimney, grate, depthFlow, flames, vents, mound, spread, paper; uniform vec4 match, draught;
uniform vec4 sheet[4]; uniform vec4 seeds;
const vec2 DMIN = vec2(-0.8, 0.0), DSIZE = vec2(1.6, 1.2);
vec2 velocity(vec2 at, int s) { vec4 v = s < 2 ? texture(v0, at) : texture(v1, at); return (s & 1) == 0 ? v.xy : v.zw; }
float source(vec2 p, int s) {
  float burning = paper > 0.0 ? texture(fuel, (p - DMIN) / DSIZE).x : 0.0;
  if (s == 3) { vec2 d = (p - match.xy) / vec2(match.z, match.z * 0.7); return max(saturate(burning * 0.75), match.w * smoothstep(1.0, 0.4, length(d))); }
  float y = p.y - sheet[s].y; float across = p.x / (0.5 * sheet[s].z), heat = 0.0;
  if (y < 0.05 && abs(across) < 1.0 && flames > 0.0) {
    float reached = smoothstep(spread, spread - 0.12, abs(p.x - match.x)), bed = smoothstep(1.0, 0.75, abs(across)) * reached, band = smoothstep(0.05, 0.0, y);
    float slow = noise4(vec3(p.x * 20.0, gtime * 0.35, seeds[s])).x, fast = noise4(vec3(p.x * 54.0, gtime * 1.3, seeds[s] + 3.0)).y;
    heat = bed * band * saturate((vents + 2.0 * (slow + 0.6 * fast)) * (1.0 - mound * across * across)) * flames;
  }
  return saturate(heat + (s == 0 ? 0.8 * burning : 0.0));
}
`;
const CURL = G + `out vec4 o; void main() {
  vec4 r0 = texture(v0, uv + vec2(cell.x, 0)), l0 = texture(v0, uv - vec2(cell.x, 0)), t0 = texture(v0, uv + vec2(0, cell.y)), b0 = texture(v0, uv - vec2(0, cell.y));
  vec4 r1 = texture(v1, uv + vec2(cell.x, 0)), l1 = texture(v1, uv - vec2(cell.x, 0)), t1 = texture(v1, uv + vec2(0, cell.y)), b1 = texture(v1, uv - vec2(0, cell.y));
  o = 0.5 * (vec4(r0.yw, r1.yw) - vec4(l0.yw, l1.yw) - vec4(t0.xz, t1.xz) + vec4(b0.xz, b1.xz)); }`;
const PUSH = G + `layout(location=0) out vec4 a; layout(location=1) out vec4 b;
void main() {
  vec2 p = DMIN + uv * DSIZE; vec4 hot = texture(heat, uv), w = texture(curl, uv);
  vec4 sx = abs(texture(curl, uv + vec2(cell.x, 0))) - abs(texture(curl, uv - vec2(cell.x, 0))), sy = abs(texture(curl, uv + vec2(0, cell.y))) - abs(texture(curl, uv - vec2(0, cell.y)));
  float column = ramp(p.y, draught.zw) * ramp(abs(p.x), draught.xy); vec2 rim = min(uv, 1.0 - uv); vec2 r[4];
  for (int s = 0; s < 4; s++) {
    vec2 half_ = velocity(uv - 0.5 * dt * velocity(uv, s) / DSIZE, s), v = velocity(uv - dt * half_ / DSIZE, s);
    vec2 f = vec2(wind, 1.0) * buoyancy * hot[s]; f.y += chimney * column * max(-v.y, 0.0);
    vec2 sl = vec2(sx[s], sy[s]); sl /= length(sl) + 1e-3; f += 3.0 * vec2(sl.y, -sl.x) * w[s] * smoothstep(0.0, 0.15, hot[s]);
    vec3 q = vec3(p * 11.5, gtime * 1.7 + float(s) * 2.6); q.y -= gtime * 9.2;
    f += 50.0 * (noise4(q).xy + 0.8 * noise4(q * 2.6 + 1.7).zw) * (0.12 + hot[s]);
    v = (v + f * dt) / (1.0 + 8.0 * dt); v.x *= smoothstep(0.0, 0.04, rim.x); r[s] = v;
  }
  a = vec4(r[0], r[1]); b = vec4(r[2], r[3]);
}`;
const DIV = G + `out vec4 o; void main() {
  vec4 r0 = texture(v0, uv + vec2(cell.x, 0)), l0 = texture(v0, uv - vec2(cell.x, 0)), t0 = texture(v0, uv + vec2(0, cell.y)), b0 = texture(v0, uv - vec2(0, cell.y));
  vec4 r1 = texture(v1, uv + vec2(cell.x, 0)), l1 = texture(v1, uv - vec2(cell.x, 0)), t1 = texture(v1, uv + vec2(0, cell.y)), b1 = texture(v1, uv - vec2(0, cell.y));
  o = 0.5 * (vec4(r0.xz, r1.xz) - vec4(l0.xz, l1.xz) + vec4(t0.yw, t1.yw) - vec4(b0.yw, b1.yw) * (uv.y < cell.y ? grate : 1.0)); }`;
const AROUND = `vec4 old = texture(pressure, uv);
  vec4 r = uv.x + cell.x > 1.0 ? vec4(0) : texture(pressure, uv + vec2(cell.x, 0)), l = uv.x < cell.x ? vec4(0) : texture(pressure, uv - vec2(cell.x, 0));
  vec4 t = uv.y + cell.y > 1.0 ? vec4(0) : texture(pressure, uv + vec2(0, cell.y)), b = uv.y < cell.y ? old * (1.0 - grate) : texture(pressure, uv - vec2(0, cell.y));`;
const PRESSURE = G + `uniform int odd; out vec4 o; void main() { ${AROUND}
  ivec2 c = ivec2(gl_FragCoord.xy); if (((c.x + c.y) & 1) != odd) { o = old; return; }
  o = old + 1.6 * ((r + l + t + b - texture(div, uv)) / (4.0 + depthFlow) - old); }`;
const PROJECT = G + `layout(location=0) out vec4 a; layout(location=1) out vec4 c; void main() { ${AROUND}
  vec4 x = 0.5 * (r - l), y = 0.5 * (t - b); a = texture(v0, uv) - vec4(x.x, y.x, x.y, y.y); c = texture(v1, uv) - vec4(x.z, y.z, x.w, y.w); }`;
const HEAT = G + `uniform vec2 fine; uniform float cool; out vec4 o;
float sharp(vec2 at, int s) {
  vec2 q = at / fine, m = floor(q - 0.5) + 0.5, f = q - m;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
  vec2 a = (m - 1.0) * fine, b = (m + w2 / w12) * fine, c = (m + 2.0) * fine;
  float e = texture(heat, b)[s], l = texture(heat, vec2(a.x, b.y))[s], r = texture(heat, vec2(c.x, b.y))[s], d = texture(heat, vec2(b.x, a.y))[s], u = texture(heat, vec2(b.x, c.y))[s];
  float sum = e * w12.x * w12.y + l * w0.x * w12.y + r * w3.x * w12.y + d * w12.x * w0.y + u * w12.x * w3.y, w = w12.x * w12.y + (w0.x + w3.x) * w12.y + w12.x * (w0.y + w3.y);
  return clamp(sum / w, min(e, min(min(l, r), min(d, u))), max(e, max(max(l, r), max(d, u))));
}
void main() {
  vec2 start = DMIN + uv * DSIZE, rim = min(uv, 1.0 - uv); vec4 r;
  for (int s = 0; s < 4; s++) {
    vec2 way[4]; vec2 p = start;
    for (int i = 0; i < 3; i++) { way[i] = p; p -= velocity((p - DMIN) / DSIZE, s) * dt / 3.0; } way[3] = p;
    float hot = sharp((p - DMIN) / DSIZE, s);
    float uneven = 1.0 + 4.5 * noise4(vec3(start.x * 16.0, start.y * 9.6 - gtime * 5.0, gtime * 1.1 + float(s) * 3.1)).z;
    hot -= dt / sheet[s].w * max(uneven, 0.15); hot = max(hot, source(start, s));
    if (s == 3 || p.y < sheet[s].y + 0.05) for (int i = 1; i < 3; i++) hot = max(hot, source(way[i], s) - dt * float(i) / 3.0 / sheet[s].w);
    r[s] = saturate(hot * smoothstep(0.0, 0.03, rim.x) * smoothstep(0.0, 0.03, 1.0 - uv.y));
  }
  o = r;
}`;

const FLAME = HEAD + `in vec2 uv; in vec2 scene; uniform sampler2D heat, gradient, depthMap; uniform vec4 sheet[4]; uniform vec4 bright; uniform vec2 fine; out vec4 o;
void main() {
  vec3 sum = vec3(0.0); float depth = texture(depthMap, uv).x;
  for (int s = 0; s < 4; s++) {
    vec2 p = s == 3 ? scene : unproject(scene, sheet[s].x).xy, at = (p - vec2(-0.8, 0.0)) / vec2(1.6, 1.2);
    if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) continue;
    float hot = textureLod(heat, at, 0.0)[s]; if (hot <= 0.002) continue;
    vec2 e = 1.5 * fine; vec2 sl = vec2(textureLod(heat, at + vec2(e.x, 0), 0.0)[s] - textureLod(heat, at - vec2(e.x, 0), 0.0)[s], textureLod(heat, at + vec2(0, e.y), 0.0)[s] - textureLod(heat, at - vec2(0, e.y), 0.0)[s]);
    float skin = saturate(length(sl) * 4.0), body = smoothstep(0.0, 0.4, hot), warmth = saturate(0.84 * pow(hot, 0.7) + 0.12 * skin);
    float glow = mix(0.6, 2.1, hot * hot) * mix(1.0, 0.55 + 0.9 * skin, 0.35), seen = 1.0;
    if (s < 3) seen = smoothstep(0.05, -0.02, depth - sheet[s].x) * smoothstep(-0.01, 0.03, p.y - sheet[s].y);
    sum += textureLod(gradient, vec2(warmth, 0.5), 0.0).rgb * glow * body * bright[s] * seen;
  }
  o = vec4(sum, 0.0);
}`;

const EMBER_V = `#version 300 es
layout(location=0) in vec4 a; layout(location=1) in vec4 b; layout(location=2) in vec3 c; uniform vec2 viewMin, viewSize; uniform float pixel; out vec2 q; out vec3 tint; out float z;
void main() {
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; float w = (2.6 - a.z) / 2.6; vec2 eye = vec2(0.0, 0.46), s = eye + (a.xy - eye) / w;
  float size = max(a.w / w, pixel), len = length(b.xy); vec2 d = len > 1e-5 ? b.xy / len : vec2(1, 0), n = vec2(-d.y, d.x);
  s += d * k.x * (size + len) + n * k.y * size; q = k; tint = c * min(1.0, a.w / w / pixel); z = a.z; gl_Position = vec4((s - viewMin) / viewSize * 2.0 - 1.0, 0.0, 1.0);
}`;
const EMBER_F = HEAD + `in vec2 q; in vec3 tint; in float z; uniform sampler2D depthMap; uniform vec2 target; out vec4 o;
void main() { float r = dot(q, q); if (r > 1.0) discard; float hid = smoothstep(0.03, -0.01, texture(depthMap, gl_FragCoord.xy / target).x - z); o = vec4(tint * (1.0 - r) * (1.0 - r) * hid, 0.0); }`;

// ---- Paper.
const CARD = `uniform vec2 size, ignition; uniform float front, breakup, crumple, rim, seed, golden, flash, edgeWidth, edgeGain, ragged, scale, corner;
vec2 onSheet(vec2 u) { return vec2(u.x - 0.5, 0.5 - u.y) * size; }
float burnDistance(vec2 u, float r) {
  float longest = max(size.x, size.y); vec2 p = onSheet(u) / longest * scale; float d = length(onSheet(u) - onSheet(ignition)) / longest;
  if (r > 0.0) d += r / scale * (noise4(vec3(p * 3.2 + seed * 5.0, seed * 3.0)).x * 1.1 + noise4(vec3(p * 9.0 + seed * 9.0, seed * 7.0)).y * 0.55 + noise4(vec3(p * 26.0, seed * 2.0)).z * 0.22);
  return d - front;
}
`;
const CARD_V = HEAD + CARD + `uniform vec2 viewMin, viewSize; uniform vec3 center, right, up, normal; out vec2 cuv; out vec3 world; out vec3 vn; out vec2 scene;
vec3 bend(vec2 u) {
  float longest = max(size.x, size.y); vec2 sheet = onSheet(u), c = onSheet(ignition), along = normalize(-c + 1e-4); float travelled = dot(sheet - c, along);
  float past = max((front + 0.05) * longest - travelled, 0.0), rolled = min(past, 0.095), angle = rolled / 0.05, start = smoothstep(0.0, 0.12, front) * (1.0 - golden), relax = exp(-max(past - rolled, 0.0) / (0.35 * longest));
  vec2 p = sheet + along * (rolled - 0.05 * sin(angle)) * start; float lift = 0.05 * (1.0 - cos(angle)) * start * relax;
  float burnt = golden > 0.5 ? 0.0 : smoothstep(0.02, mix(0.42, 0.10, crumple), -burnDistance(u, 0.0)); vec2 heart = vec2(0.04 * (seed - 0.5), -0.22) * size;
  p = mix(p, heart, burnt * 0.6 * (0.45 + 0.55 * crumple)); vec2 away = (p - heart) / longest; p = heart + (p - heart) / sqrt(1.0 + 7.0 * burnt * dot(away, away));
  vec4 big = noise4(vec3(u * 2.3 + seed * 11.0, crumple * 0.5)), small = noise4(vec3(u * 6.0 + seed * 17.0, 4.0 + crumple * 0.4)); float amount = 0.15 * burnt * longest * (0.5 + crumple);
  p += amount * (big.xy + 0.45 * small.xy); lift += amount * (1.1 * abs(big.z) + 0.6 * small.z);
  vec3 w = center + right * p.x + up * p.y + normal * lift; w.y -= 0.2 * longest * burnt * crumple; return w;
}
void main() {
  int q = gl_VertexID / 6, k = gl_VertexID % 6; vec2 o = k == 0 ? vec2(0, 0) : (k == 1 || k == 3) ? vec2(1, 0) : (k == 2 || k == 4) ? vec2(0, 1) : vec2(1, 1);
  vec2 u = (vec2(q % 24, q / 24) + o) / 24.0; vec3 p = bend(u); float e = 0.02;
  vec3 du = bend(u + vec2(e, 0)) - bend(u - vec2(e, 0)), dv = bend(u - vec2(0, e)) - bend(u + vec2(0, e));
  float w = (CZ - p.z) / CZ; vec2 eye = vec2(0.0, CY); scene = eye + (p.xy - eye) / w; vec2 s = (scene - viewMin) / viewSize * 2.0 - 1.0;
  gl_Position = vec4(s * w, (0.1 - 0.8 * p.z) * w, w); cuv = u; world = p; vn = normalize(cross(du, dv) + normal * 1e-6);
}`;
const BURNSTATE = `
struct Burn { float distance, solid, burnt; };
Burn burnState(vec2 u) {
  Burn b; b.distance = burnDistance(u, ragged); b.burnt = smoothstep(0.0, 0.05, -b.distance);
  vec2 q = abs(onSheet(u)) - 0.5 * size + corner; float outline = -(length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - corner), longest = max(size.x, size.y), edge = corner < 0.0 ? 1.0 : outline * 60.0; // a page fills the window and has no edge
  if (golden > 0.5) { b.solid = min(edge, b.distance / edgeWidth + 0.6); return b; }
  if (b.burnt <= 0.0) { b.solid = min(edge, 1.0); return b; }
  vec2 p = onSheet(u) / longest * scale; float tear = noise4(vec3(p * 4.5 + seed * 21.0, seed)).x + 0.55 * noise4(vec3(p * 12.0 + seed * 3.0, 2.0)).y + 0.30 * noise4(vec3(p * 31.0, 5.0)).z;
  float age = saturate(-b.distance * scale), holes = tear + 0.80 - 0.30 * smoothstep(0.1, 0.9, age) - 1.9 * max(breakup, corner < 0.0 ? smoothstep(0.05, 0.5, age) : 0.0), nibbled = outline / longest * 16.0 + 0.55 * tear + 0.10;
  b.solid = min(edge, mix(1.0, corner < 0.0 ? holes : min(holes, nibbled), b.burnt)); return b;
}
`;
const CARD_F = HEAD + LIGHT + CARD + BURNSTATE + `in vec2 cuv; in vec3 world; in vec3 vn; in vec2 scene; uniform sampler2D print; uniform vec3 up, right;
layout(location=0) out vec4 o; layout(location=1) out vec4 depth;
void main() {
  if (bakedDepth(scene) > world.z + 0.02) discard; Burn b = burnState(cuv); if (b.solid <= 0.0) discard;
  vec3 view = normalize(vec3(0.0, CY, CZ) - world), n = normalize(vn); bool back = dot(n, view) < 0.0; if (back) n = -n;
  vec2 inner = 0.007 / size, printed = (cuv - inner) / (1.0 - 2.0 * inner), in_ = step(0.0, printed) * step(printed, vec2(1.0));
  vec3 pic = texture(print, printed).rgb; vec3 paper = mix(vec3(0.86, 0.83, 0.77), pic * pic, back ? 0.0 : in_.x * in_.y);
  vec4 grain = noise4(vec3(cuv * 13.0 + seed * 7.0, 1.0 + crumple * 0.3)), fine = noise4(vec3(cuv * 34.0 + seed * 7.0, 6.0)); vec3 charColor = vec3(${C.char.map((v) => v.toFixed(4))});
  if (golden < 0.5) { float ahead = max(b.distance, 0.0) / 0.24, scorch = exp(-ahead * 1.5) * smoothstep(0.0, 0.06, front); paper = mix(paper, paper * vec3(0.34, 0.15, 0.06), saturate(scorch * 1.35 + 0.1 * grain.x * scorch)); paper = mix(paper, charColor, smoothstep(0.35, 0.0, ahead) * scorch); }
  vec3 crease = right * (grain.x + 0.8 * fine.x) + up * (grain.y + 0.8 * fine.y), rough = normalize(n + crease * 0.85 * b.burnt);
  vec3 albedo = golden > 0.5 ? paper : mix(paper, charColor * (0.40 + 0.35 * fine.z + 0.25 * grain.z), b.burnt);
  vec3 light = coldAmbient * (0.35 + 0.65 * saturate(dot(rough, normalize(vec3(-0.45, 0.75, 0.6)))));
  for (int i = 0; i < 4; i++) { vec3 to = lightAt[i].xyz - world; float sq = dot(to, to), f = dot(rough, to / sqrt(sq + 1e-5)); light += lightColor[i] * (saturate((f + 0.25) / 1.25) + 0.3 * (1.0 - b.burnt) * saturate(-f)) / (sq + lightAt[i].w * lightAt[i].w); }
  float br = dot(light, vec3(0.30, 0.55, 0.15)); light = mix(mix(light, vec3(br), 0.45) / (1.0 + br * 1.6), light, b.burnt); vec3 color = albedo * light;
  float fl = 0.75 + 0.45 * noise4(vec3(cuv * 5.0, time * 1.7)).x; vec3 core = vec3(${C.core.map((v) => (v * 6).toFixed(3))}), mid = vec3(${C.mid.map((v) => (v * 6).toFixed(3))}), gold = vec3(${C.gold.map((v) => (v * 4).toFixed(3))}), deep = vec3(${C.deep.map((v) => (v * 4).toFixed(3))});
  color += deep * 0.35 * flash * (0.35 + 0.65 * paper);
  if (golden > 0.5) { float e = exp(-pow(max(b.distance, 0.0) / (edgeWidth * 0.8), 2.0)); color *= 1.0 - 0.9 * e; color += mix(deep, gold, 0.4 * e * e) * e * edgeGain * fl; }
  else {
    float started = smoothstep(0.0, 0.05, front), hot = exp(-pow(b.distance / (edgeWidth * 0.3), 2.0)), warm = exp(-pow((b.distance + 0.25 * edgeWidth) / (edgeWidth * 0.75), 2.0));
    color += started * edgeGain * fl * saturate(0.55 + 0.9 * grain.w + 0.5 * fine.y) * (1.0 - breakup) * (core * hot + mid * warm * 0.45);
    float r = exp(-max(b.solid, 0.0) * 26.0) * b.burnt, sp = b.burnt > 0.0 && b.distance < -0.02 ? smoothstep(0.50, 0.66, noise4(vec3(cuv * 30.0 + seed * 5.0, time * 0.35)).z) : 0.0;
    color += mid * 0.8 * rim * fl * (r * saturate(0.35 + 1.4 * fine.w + 0.8 * grain.y) + 0.55 * sp * b.burnt * smoothstep(0.02, 0.2, -b.distance));
  }
  float cover = saturate(b.solid / max(fwidth(b.solid), 1e-4)); o = vec4(color, cover); depth = vec4(world.z, 0.0, 0.0, cover);
}`;
const FUEL_F = HEAD + LIGHT + CARD + BURNSTATE + `in vec2 cuv; in vec3 world; in vec2 scene; uniform float gain; out vec4 o;
void main() { if (bakedDepth(scene) > world.z + 0.02) discard; Burn b = burnState(cuv); if (b.solid <= 0.0) discard;
  o = vec4(max(exp(-pow((b.distance + 0.03) / 0.07, 2.0)), b.burnt * exp(b.distance * 4.0) * 0.6) * smoothstep(0.0, 0.10, front) * (1.0 - breakup) * gain); }`;

// ---- A sheet of paper over the whole window, with the page printed on it.
const SHEET = HEAD + CARD + BURNSTATE + `in vec2 uv; uniform sampler2D print, under; uniform float time, scorch; uniform vec3 paperColor; out vec4 o;
void main() {
  vec2 u = vec2(uv.x, 1.0 - uv.y); Burn b = burnState(u); vec3 below = texture(under, uv).rgb;
  float ink = texture(print, u).a; vec3 inkColor = texture(print, u).rgb / max(ink, 0.01);
  vec2 p = onSheet(u); float fiber = noise4(vec3(p * 90.0, 1.0)).x * 0.5 + noise4(vec3(p * 260.0, 3.0)).y * 0.5; vec4 grain = noise4(vec3(p * 24.0, 2.0)), fine = noise4(vec3(p * 70.0, 6.0));
  vec3 paper = paperColor * (1.0 + 0.012 * fiber); paper = mix(paper, inkColor, ink);
  float open = max(front, 0.0), ahead = max(b.distance, 0.0) * scale;
  if (golden < 0.5) {
    float s = exp(-ahead * 5.0) * smoothstep(-0.02, 0.04, front) + scorch * exp(-pow(length(p - onSheet(ignition)) * (9.0 + 3.0 * grain.x) / (0.25 + scorch), 2.0));
    paper = mix(paper, paper * vec3(0.42, 0.2, 0.08), saturate(s * 1.25 + 0.15 * grain.x * s)); paper = mix(paper, vec3(0.05, 0.03, 0.02), smoothstep(0.75, 1.15, s * (1.0 + 0.3 * grain.y)));
  }
  float dd = b.distance * scale, w = 0.05, fl = 0.8 + 0.5 * noise4(vec3(p * 9.0, time * 1.7)).x, broken = saturate(0.55 + 0.9 * grain.w + 0.5 * fine.y);
  vec3 charred = vec3(0.05, 0.032, 0.022) * (0.7 + 0.8 * fine.z + 0.5 * grain.z); vec3 color = golden > 0.5 ? paper : mix(paper, charred, b.burnt);
  if (golden > 0.5) { float e = exp(-pow(max(dd, 0.0) / 0.035, 2.0)); color = mix(color, vec3(1.0, 0.80, 0.36) * 1.1, e); color = mix(color, color * vec3(1.0, 0.90, 0.62), flash * exp(-max(dd, 0.0) * 7.0)); }
  else {
    float on = smoothstep(0.0, 0.03, front); color += on * fl * broken * (vec3(1.6, 1.25, 0.7) * exp(-pow(dd / (w * 0.35), 2.0)) + vec3(1.3, 0.42, 0.06) * exp(-pow((dd + 0.3 * w) / w, 2.0)));
    float sp = b.burnt > 0.0 ? smoothstep(0.42, 0.62, noise4(vec3(mat2(0.8, 0.6, -0.6, 0.8) * p * 37.0 + grain.xy * 2.2, time * 0.35 + grain.z)).z) : 0.0; color += vec3(1.5, 0.45, 0.07) * fl * b.burnt * (exp(-max(b.solid, 0.0) * 14.0) * broken + 0.7 * sp * smoothstep(0.0, 0.1, -dd));
  }
  // What lies below is in the paper's shadow until the fire's light reaches it.
  float shade = golden > 0.5 ? 1.0 : 1.0 - 0.55 * exp(-max(-dd - 0.05, 0.0) * 9.0);
  float cover = saturate(b.solid / max(fwidth(b.solid), 1e-4)); o = vec4(mix(below * shade, color, cover), 1.0);
}`;

const BRIGHT = HEAD + `in vec2 uv; uniform sampler2D stage, fire; out vec4 o; void main() { vec3 c = texture(stage, uv).rgb + texture(fire, uv).rgb; float p = max(c.r, max(c.g, c.b)), s = clamp(p - 0.6, 0.0, 1.2); s = s * s / 2.4; o = vec4(min(c * max(s, p - 1.2) / max(p, 1e-4), 40.0), 1.0); }`;
const DOWN = HEAD + `in vec2 uv; uniform sampler2D source; uniform vec2 texel; out vec4 o; void main() { vec2 e = texel; o = (texture(source, uv) * 4.0 + texture(source, uv - e) + texture(source, uv + e) + texture(source, uv + vec2(e.x, -e.y)) + texture(source, uv + vec2(-e.x, e.y))) / 8.0; }`;
const UP = HEAD + `in vec2 uv; uniform sampler2D source; uniform vec2 texel; out vec4 o; void main() { vec2 e = texel * 0.5; vec4 s = texture(source, uv + vec2(-e.x * 2.0, 0)) + texture(source, uv + vec2(e.x * 2.0, 0)) + texture(source, uv + vec2(0, e.y * 2.0)) + texture(source, uv - vec2(0, e.y * 2.0));
  s += 2.0 * (texture(source, uv + vec2(-e.x, e.y)) + texture(source, uv + e) + texture(source, uv - e) + texture(source, uv + vec2(e.x, -e.y))); o = s / 12.0; }`;
const FINAL = HEAD + `in vec2 uv; in vec2 scene; uniform sampler2D stage, fire, bloom; uniform vec2 viewSize; uniform vec4 shimmer; uniform float time, intensity, vignette, dim; out vec4 o;
void main() {
  vec2 s = scene; float k = ramp(abs(s.x), shimmer.xy) * ramp(s.y, shimmer.zw) * smoothstep(1.10, 0.75, s.y) * 0.006 * intensity; vec2 off = vec2(0.0);
  if (k > 0.0) { vec3 q = vec3(s.x * 9.0, s.y * 4.95 - time * 0.5, time * 0.4); off = (noise4(q).xy + 0.5 * noise4(q * 2.1 + 3.0).zw) * k; }
  vec3 c = texture(stage, uv + off / viewSize).rgb + texture(fire, uv).rgb + texture(bloom, uv).rgb * 0.10 * 2.0;
  vec2 d = uv - 0.5; c *= (1.0 - vignette * smoothstep(0.10, 0.62, dot(d, d) * 1.6)) * dim; c *= 0.8; c = saturate((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14));
  c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); float g = fract(sin(dot(gl_FragCoord.xy + fract(time) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; o = vec4(c + g * 0.02, 1.0);
}`;

function picture(url) {
  return fetch(url).then((r) => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.blob(); }).then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }));
}
function drift(t, seed) { // A calm wandering number from -1 to 1.
  return 0.6 * Math.sin(t * 1.9 + seed * 7.1) * Math.sin(t * 0.73 + seed * 3.3) + 0.4 * Math.sin(t * 3.7 + seed * 5.7);
}

export class Fire {
  /** Resolves once the scene can be drawn. Rejects where the fire can't run, so show a picture then. */
  static async create(canvas, options) { const fire = new Fire(canvas, options); await fire.load(); return fire; }

  constructor(canvas, { scene = 'fireplace', base = './', files = [], calm = matchMedia('(prefers-reduced-motion: reduce)').matches } = {}) {
    this.canvas = canvas; this.base = base; this.name = scene; this.scene = SCENES[scene]; this.files = files; this.calm = calm;
    const gl = (this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' }));
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) throw new Error('No WebGL 2 with half floats');
    this.view = { x: 0, y: -0.12, h: 1 }; this.topFade = 0; this.vignette = 0.6; this.dim = 1;
    this.target = 0; this.flames = 0; this.light = 0; this.embers = 0; this.taking = 0; this.match = 0; this.matchGoal = 0; this.matchX = 0.06; this.swell = 0;
    this.time = 0; this.gtime = 0; this.cards = []; this.bits = []; this.quality = 1; this.slow = 0; this.wind = 0;
    this.phone = Math.min(screen.width, screen.height) < 700; this.onframe = null; this.sheet = null; this.running = false;
  }

  program(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); p['s' + type] = s; }
    gl.linkProgram(p); return { p, vs, fs, at: null };
  }
  use(q) {
    const gl = this.gl;
    if (!q.at) {
      if (!gl.getProgramParameter(q.p, gl.LINK_STATUS)) throw new Error([gl.getProgramInfoLog(q.p), gl.getShaderInfoLog(q.p['s' + gl.VERTEX_SHADER]), gl.getShaderInfoLog(q.p['s' + gl.FRAGMENT_SHADER])].join('\n'));
      q.at = {}; for (let i = 0, n = gl.getProgramParameter(q.p, gl.ACTIVE_UNIFORMS); i < n; i++) { const u = gl.getActiveUniform(q.p, i), name = u.name.replace('[0]', ''); q.at[name] = { l: gl.getUniformLocation(q.p, u.name), t: u.type, many: u.size > 1 }; }
    }
    gl.useProgram(q.p); this.now = q; this.unit = 0; if (q.at.noiseMap) this.tex('noiseMap', this.noise, gl.TEXTURE_3D); return this;
  }
  tex(name, texture, kind = this.gl.TEXTURE_2D) { const u = this.now.at[name], gl = this.gl; if (!u) return this; gl.activeTexture(gl.TEXTURE0 + this.unit); gl.bindTexture(kind, texture); gl.uniform1i(u.l, this.unit++); return this; }
  set(values) {
    const gl = this.gl;
    for (const name in values) {
      const u = this.now.at[name], v = values[name]; if (!u) continue;
      switch (u.t) {
        case gl.FLOAT: u.many ? gl.uniform1fv(u.l, v) : gl.uniform1f(u.l, v); break; case gl.INT: gl.uniform1i(u.l, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.l, v); break; case gl.FLOAT_VEC3: gl.uniform3fv(u.l, v); break; case gl.FLOAT_VEC4: gl.uniform4fv(u.l, v);
      }
    }
    return this;
  }
  texture(w, h, format, filter, data) {
    const gl = this.gl, t = gl.createTexture(), [i, f, y] = { rgba16: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT], rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE] }[format];
    gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, i, w, h, 0, f, data ? gl.FLOAT : y, data || null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }
  goal(w, h, count = 1, format = 'rgba16', depth = false, filter = this.gl.LINEAR) {
    const gl = this.gl, f = gl.createFramebuffer(), t = []; gl.bindFramebuffer(gl.FRAMEBUFFER, f); let z = null;
    for (let i = 0; i < count; i++) { t.push(this.texture(w, h, format, filter)); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t[i], 0); }
    if (depth) { z = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, z); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, z); }
    gl.drawBuffers(t.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | (depth ? gl.DEPTH_BUFFER_BIT : 0)); return { f, t, w, h, z };
  }
  drop(g) { const gl = this.gl; if (!g) return; g.t.forEach((t) => gl.deleteTexture(t)); if (g.z) gl.deleteRenderbuffer(g.z); gl.deleteFramebuffer(g.f); }
  into(g) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, g ? g.f : null); gl.viewport(0, 0, g ? g.w : this.canvas.width, g ? g.h : this.canvas.height); return this; }
  fill() { this.gl.drawArrays(this.gl.TRIANGLES, 0, 3); }

  async load() {
    const gl = this.gl, P = (this.P = {}), add = (n, f, v = SCREEN) => (P[n] = this.program(v, f));
    add('noise', NOISE); add('unpack', UNPACK); add('stage', STAGE); add('curl', CURL); add('push', PUSH); add('div', DIV); add('pressure', PRESSURE); add('project', PROJECT); add('heat', HEAT); add('flame', FLAME);
    add('ember', EMBER_F, EMBER_V); add('card', CARD_F, CARD_V); add('fuel', FUEL_F, CARD_V); add('sheet', SHEET); add('bright', BRIGHT); add('down', DOWN); add('up', UP); add('final', FINAL);
    const pictures = Promise.all([picture(`${this.base}scenes/${this.name}-color.avif`), picture(`${this.base}scenes/${this.name}-maps.avif`), ...this.files.map((f) => picture(`${this.base}files/${f}.avif`))]);
    this.empty = gl.createVertexArray(); gl.bindVertexArray(this.empty);
    const N = 64; this.noise = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, this.noise); gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA16F, N, N, N);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, k, gl.LINEAR);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.viewport(0, 0, N, N); P.noise.fs; gl.useProgram(P.noise.p);
    if (!gl.getProgramParameter(P.noise.p, gl.LINK_STATUS)) this.use(P.noise); const layer = gl.getUniformLocation(P.noise.p, 'layer');
    for (let i = 0; i < N; i++) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.noise, 0, i); gl.uniform1f(layer, (i + 0.5) / N); this.fill(); }
    gl.deleteFramebuffer(f);
    const stops = [[0, [0, 0, 0]], [0.10, C.smoke], [0.28, C.outer], [0.52, C.mid], [0.78, C.inner], [1, C.core]], ramp = new Float32Array(256 * 4);
    for (let i = 0; i < 256; i++) { const x = i / 255, u = Math.max(1, stops.findIndex((s) => s[0] >= x)), [a, b] = [stops[u - 1], stops[u]], k = (x - a[0]) / (b[0] - a[0]); ramp.set([...a[1].map((v, c) => v + (b[1][c] - v) * k), 1], i * 4); }
    this.gradient = this.texture(256, 1, 'rgba16', gl.LINEAR, ramp);
    const [color, maps, ...files] = await pictures, image = (bitmap, mips) => {
      const t = this.texture(1, 1, 'rgba8', gl.LINEAR); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      if (mips) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); } return t;
    };
    const a = image(color), b = image(maps); this.set2 = this.goal(color.width, color.height, 2, 'rgba8'); this.into(this.set2).use(P.unpack).tex('color', a).tex('maps', b); this.fill(); gl.deleteTexture(a); gl.deleteTexture(b);
    for (const t of this.set2.t) { gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
    this.prints = files.map((f) => ({ texture: image(f, true), aspect: f.width / f.height }));
    const n = this.phone ? 144 : 208, m = Math.round(n * 0.75); this.cell = [1 / n, 1 / m]; this.fine = [0.5 / n, 0.5 / m];
    this.vel = [this.goal(n, m, 2), this.goal(n, m, 2)]; this.curl = this.goal(n, m); this.div = this.goal(n, m); this.pres = [this.goal(n, m), this.goal(n, m)]; this.heat = [this.goal(n * 2, m * 2), this.goal(n * 2, m * 2)]; this.fuel = this.goal(256, 192, 1, 'rgba16', true);
    this.points = gl.createBuffer(); this.pointArray = gl.createVertexArray(); gl.bindVertexArray(this.pointArray); gl.bindBuffer(gl.ARRAY_BUFFER, this.points); this.data = new Float32Array(700 * 11); gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    [[4, 0], [4, 16], [3, 32]].forEach(([size, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, 44, at); gl.vertexAttribDivisor(i, 1); }); gl.bindVertexArray(this.empty);
    this.resize(); new ResizeObserver(() => this.resize()).observe(this.canvas); document.addEventListener('visibilitychange', () => (this.last = 0));
  }

  resize() {
    const box = this.canvas.getBoundingClientRect(); if (!box.width) return; const most = this.phone ? 0.9e6 : 2.6e6;
    let k = Math.min(devicePixelRatio || 1, 2); k = Math.min(k, Math.sqrt(most / (box.width * box.height))) * this.quality; const w = Math.max(2, Math.round(box.width * k)), h = Math.max(2, Math.round(box.height * k));
    if (this.size && this.size[0] === w && this.size[1] === h) return; this.size = [w, h]; this.canvas.width = w; this.canvas.height = h;
    this.drop(this.stage); this.drop(this.flame); (this.blooms || []).forEach((g) => this.drop(g)); this.drop(this.whole); this.whole = null;
    this.stage = this.goal(w, h, 2, 'rgba16', true); const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2); this.flame = this.goal(Math.ceil(w * 0.7), Math.ceil(h * 0.7)); this.blooms = [0, 1, 2, 3, 4].map((i) => this.goal(Math.max(2, hw >> i), Math.max(2, hh >> i)));
    this.onresize?.();
  }

  // ---- What the page can do.
  /** Lays a file on the logs. x from -0.34 to 0.34. */
  addCard(index, x, z = 0, angle = 0, height = 0.27) {
    const { texture, aspect } = this.prints[index], s = Math.random(), size = aspect > 1 ? [height, height / aspect] : [height * aspect, height];
    this.cards.push({ texture, size, x, z: 0.235 + z, angle, seed: s, landed: this.time, state: 'rest', since: 0, ignition: [clamp(0.5 + (0.05 - x) * 0.9, 0.12, 0.88), 1] });
  }
  /** Sets fire to the logs and to everything on them. */
  ignite() { if (this.target) return; this.target = 1; this.taking = 1; this.matchGoal = 0; const e = this.scene.embers; this.burst(this.calm ? 20 : 140, [e[0], 0.24, 0.05], [0.3, 0.05, 0.1], 0.75); this.burn(0.2); }
  burn(delay = 0) { let i = 0; for (const c of [...this.cards].sort((a, b) => Math.abs(a.x - this.matchX) - Math.abs(b.x - this.matchX))) if (c.state === 'rest') { c.state = 'burn'; c.since = this.time + delay + 0.12 * i++; } }
  douse() { this.target = 0; }
  /** Files rise from the ashes, and lie on the logs again. */
  restore() { let i = 0; for (const c of this.cards) if (c.state !== 'rest') { c.state = 'gold'; c.since = this.time + 0.3 + 0.13 * i++; } this.burst(this.calm ? 30 : 220, [0, 0.26, 0.24], [0.36, 0.14, 0.06], 0.5, true); }
  burst(count, at, extent, speed, golden = false) { for (let i = 0; i < count; i++) this.spawn(at, extent, speed, golden); }
  spawn(at, extent, speed, golden) {
    if (this.bits.length >= 690) return; const r = () => Math.random() * 2 - 1;
    this.bits.push({ p: at.map((v, i) => v + r() * extent[i]), v: [r() * speed * 0.6, Math.random() * speed + 0.1, r() * speed * 0.3], age: 0, life: 0.6 + Math.random() * 1.9, size: 0.003 * (0.6 + Math.random() * 0.8), golden, s: Math.random() * 9, cool: golden && Math.random() < 0.25 });
  }
  /** Throws a file on. If the fire is lit, it burns as soon as it lands. */
  toss(index, x, z, angle, height) { this.addCard(index, x, z, angle, height); const c = this.cards.at(-1); if (this.target) { c.state = 'burn'; c.since = this.time + 0.32; } }
  /** Cold again at once, with nothing on the logs. */
  reset() {
    this.target = this.flames = this.light = this.embers = this.taking = this.match = this.matchGoal = this.swell = this.hotUntil = 0; this.cards = []; this.bits = [];
    const gl = this.gl; gl.clearColor(0, 0, 0, 0); for (const g of [...this.vel, ...this.pres, ...this.heat, this.fuel]) { gl.bindFramebuffer(gl.FRAMEBUFFER, g.f); gl.clear(gl.COLOR_BUFFER_BIT); }
  }
  /** A page of paper over everything. `print` is a canvas with its text. */
  cover(print, paper) { const gl = this.gl; if (!this.sheet) this.sheet = { texture: this.texture(1, 1, 'rgba8', gl.LINEAR), front: -0.3, at: [0.5, 0.5], scorch: 0, state: 'whole', since: 0, seed: 0.37 }; this.sheet.paper = paper; gl.bindTexture(gl.TEXTURE_2D, this.sheet.texture); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, print); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); }

  // ---- Each frame.
  start() { if (this.running) return; this.running = true; this.last = 0; const tick = (now) => { if (!this.running) return; this.frame(now); requestAnimationFrame(tick); }; requestAnimationFrame(tick); }
  stop() { this.running = false; }
  frame(now) {
    const raw = this.last ? (now - this.last) / 1000 : 1 / 60; this.last = now;
    // Slower than 40 pictures a second for a while: draw fewer pixels.
    if (raw > 0.025 && raw < 0.2) this.slow++; else this.slow = Math.max(0, this.slow - 0.5); if (this.slow > 45 && this.quality > 0.5) { this.quality *= 0.82; this.slow = 0; this.resize(); }
    this.advance(Math.min(raw, 1 / 20)); this.draw();
  }
  advance(dt) {
    this.time += dt; this.onframe?.(dt); const pace = this.calm ? 0.55 : 1, toward = (a, b, s) => a + clamp(b - a, -dt / s, dt / s);
    this.flames = toward(this.flames, this.target, this.target ? 0.7 : 1.6); this.light = toward(this.light, this.target, this.target ? 0.8 : 2); this.embers = toward(this.embers, this.target, this.target ? 0.9 : 5); this.taking = Math.max(0, this.taking - dt / 1.1); this.match = toward(this.match, this.matchGoal, this.matchGoal > this.match ? 0.3 : 0.4);
    const burning = this.cards.some((c) => c.state === 'burn' && this.time - c.since > 0 && this.time - c.since < 1.9) || (this.sheet?.state === 'burn' && this.time - this.sheet.since < 2); this.swell = toward(this.swell, burning ? 1 : 0, burning ? 0.2 : 0.8);
    if (this.flames > 0.001 || this.match > 0.01 || this.swell > 0 || (this.hotUntil || 0) > this.time) {
      if (this.flames > 0.001 || this.match > 0.01 || this.swell > 0) this.hotUntil = this.time + 3;
      const rush = 1 + (this.calm ? 0 : 3.5 * this.taking * this.taking + 0.8 * this.swell), length = Math.min(dt * pace * rush, 0.08), steps = clamp(Math.ceil(length / (this.phone ? 0.018 : 0.0105)), 1, this.phone ? 3 : 5); if (this.swell > 0) this.drawFuel();
      for (let i = 0; i < steps; i++) { this.gtime += length / steps; this.gas(length / steps); }
    }
    // Embers.
    const e = this.scene.embers; this.owed = (this.owed || 0) + dt * (this.flames * 9 + this.swell * 60) * (this.calm ? 0.2 : 1); while (this.owed > 1) { this.owed--; this.spawn(e.slice(0, 3), e.slice(3), 0.5); }
    for (const b of this.bits) {
      b.age += dt; const t = this.time * 0.8, d = 0.7 * dt * 2; b.v[0] += d * Math.sin(b.p[1] * 9 + b.s + t * 2.1) * Math.cos(b.p[0] * 7 - t); b.v[2] += d * 0.4 * Math.sin(b.p[0] * 8 + b.s * 2 + t); b.v[1] += dt * (b.golden ? 0.35 : 0.55); const k = 1 / (1 + 1.1 * dt); for (let i = 0; i < 3; i++) { b.v[i] *= k; b.p[i] += b.v[i] * dt; }
    }
    this.bits = this.bits.filter((b) => b.age < b.life);
  }
  gas(dt) {
    const gl = this.gl, P = this.P, s = this.scene, n = [this.vel[0].t[0], this.vel[0].t[1]], h = 1 + 1.2 * this.swell, lifeOf = (i) => 0.92 * s.sheets[i][3] * h ** 0.3 * (0.25 + 0.75 * this.flames) * (i === 2 ? 0.3 : 1), gust = drift(this.gtime * 0.33, 7);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    this.sheets = [0, 1, 2].flatMap((i) => [s.sheets[i][0], s.sheets[i][1], s.sheets[i][2], Math.max(0.02, lifeOf(i))]).concat([0, 0, 1, 0.5]);
    const values = { cell: this.cell, fine: this.fine, dt, gtime: this.gtime, wind: this.wind + Math.tan((s.gust * gust * Math.abs(gust) * Math.PI) / 180), buoyancy: s.buoyancy * h ** 0.6, chimney: s.chimney, grate: 0.6, depthFlow: s.depthFlow, flames: Math.min(this.flames * 1.5, 1), vents: s.vents + 0.5 * this.taking, mound: s.mound, spread: this.flames >= 1 ? 2 : this.flames + 0.1, paper: this.swell > 0 ? 1 : 0, match: [this.matchX, 0.1, 0.0264, Math.min(this.match, 1)], draught: s.draught, sheet: this.sheets, seeds: [1.3, 4.7, 7.9, 0] };
    const run = (name, goal, textures, extra) => { this.into(goal).use(P[name]); for (const k in textures) this.tex(k, textures[k]); this.set(values); if (extra) this.set(extra); this.fill(); };
    run('curl', this.curl, { v0: n[0], v1: n[1] }); run('push', this.vel[1], { v0: n[0], v1: n[1], heat: this.heat[0].t[0], curl: this.curl.t[0] }); const [a, b] = this.vel[1].t; run('div', this.div, { v0: a, v1: b });
    for (let i = 0; i < (this.phone ? 12 : 20); i++) { run('pressure', this.pres[1], { pressure: this.pres[0].t[0], div: this.div.t[0] }, { odd: i & 1 }); this.pres.reverse(); }
    run('project', this.vel[0], { v0: a, v1: b, pressure: this.pres[0].t[0] }); run('heat', this.heat[1], { v0: n[0], v1: n[1], heat: this.heat[0].t[0], fuel: this.fuel.t[0] }); this.heat.reverse();
  }
  look(c) {
    const t = this.time - c.since, l = { front: -0.3, breakup: 0, crumple: 0, rim: 0, golden: 0, flash: 0, hidden: false, rise: 0 }, longest = Math.max(...c.size), far = Math.hypot((Math.abs(c.ignition[0] - 0.5) + 0.5) * c.size[0] / longest, (Math.abs(c.ignition[1] - 0.5) + 0.5) * c.size[1] / longest) + BURN.ragged * 1.4;
    if (c.state === 'burn' && t > 0) {
      if (t < BURN.catch) { l.front = -BURN.ragged + (BURN.caught + BURN.ragged) * smooth(t / BURN.catch); l.rim = 1; }
      else { const k = Math.min((t - BURN.catch) / BURN.burn, 1), s = clamp((t - BURN.catch - BURN.burn) / BURN.settle); l.front = BURN.caught + (far - BURN.caught) * k ** 1.15; l.crumple = smooth(k); l.breakup = s ** 1.6; l.rim = 1 - 0.75 * s; l.hidden = s >= 1; }
    } else if (c.state === 'gold') { if (t < 0) l.hidden = true; else { l.golden = 1; l.front = far + (-0.3 - far) * smooth(t / 0.7); l.flash = 1.2 * Math.max(0, 1 - Math.abs(t - 0.7) / 0.5); l.rise = 0.16 * (1 - smooth((t - 0.75) / 0.6)); if (t > 1.5) { c.state = 'rest'; c.landed = -9; } } }
    return l;
  }
  drawCards(program, view, extra = {}) {
    const gl = this.gl; gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    for (const c of [...this.cards].sort((a, b) => a.z - b.z)) {
      const l = this.look(c); if (l.hidden) continue; const t = (this.time - c.landed) / 0.28, fall = t < 1 ? 0.9 * (1 - t * t) : 0, bounce = t >= 1 && t < 1.7 ? 0.016 * Math.sin(((t - 1) / 0.7) * Math.PI) * (1 - (t - 1) / 0.7) : 0;
      const turn = c.angle + (t < 1 ? 0.7 * (1 - t) * (c.x < 0 ? -1 : 1) : 0), lean = -0.244, r = [Math.cos(turn), Math.sin(turn), 0], up = [-Math.sin(turn) * Math.cos(lean), Math.cos(turn) * Math.cos(lean), Math.sin(lean)], nn = [r[1] * up[2] - r[2] * up[1], r[2] * up[0] - r[0] * up[2], r[0] * up[1] - r[1] * up[0]];
      const foot = [c.x, 0.165 + fall + bounce + l.rise, c.z], center = add(foot, up, c.size[1] / 2);
      this.use(program).tex('print', c.texture).tex('colorCrack', this.set2.t[0]).tex('shape', this.set2.t[1]).set({ ...view, ...extra, size: c.size, ignition: c.ignition, front: l.front, breakup: l.breakup, crumple: l.crumple, rim: l.rim, seed: c.seed, golden: l.golden, flash: l.flash, edgeWidth: 0.06, edgeGain: l.golden ? 1.1 : 1.0, ragged: BURN.ragged, scale: 1, corner: 0.01, center, right: r, up, normal: nn, time: this.time, gain: 1.5 });
      gl.drawArrays(gl.TRIANGLES, 0, 24 * 24 * 6);
    }
    gl.disable(gl.DEPTH_TEST);
  }
  drawFuel() { const gl = this.gl; this.into(this.fuel); gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); this.drawCards(this.P.fuel, { viewMin: GAS.min, viewSize: GAS.size }); }
  draw() {
    const gl = this.gl, P = this.P, s = this.scene, [w, h] = this.size, t = this.gtime, view = { viewMin: [this.view.x - (this.view.h * w) / h / 2, this.view.y], viewSize: [(this.view.h * w) / h, this.view.h] };
    const amount = this.calm ? 0.03 : 0.08, flick = (seed) => 1 + amount * drift(t * 1.6, seed), warm = add(C.mid.map((v) => v * 0.45), C.inner, 0.55), flare = 1 + 0.35 * this.swell + 0.4 * this.taking;
    const at = [], tint = []; s.lights.forEach((l, i) => { const p = s.brightness * this.light * l[4] * flick(i + 2) * flare, sway = this.calm ? 0.01 : 0.03; at.push(l[0] + sway * drift(t * 1.3, i + 9), l[1] + sway * drift(t * 1.7, i + 19), l[2], l[3]); tint.push(...warm.map((v) => v * p)); });
    const m = 0.06 * this.match * flick(1); at.push(this.matchX, 0.27, 0.27, 0.12); tint.push(...warm.map((v) => v * m));
    const cold = s.coldBrightness * (1 + (s.coldWhenLit - 1) * Math.min(this.light, 1)), k = Math.hypot(...s.sky), lights = { lightAt: at, lightColor: tint, coldAmbient: s.cold.map((v) => v * cold), sky: s.sky.map((v) => v / k), time: this.time };
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); this.into(this.stage); gl.clear(gl.DEPTH_BUFFER_BIT); this.use(P.stage).tex('colorCrack', this.set2.t[0]).tex('shape', this.set2.t[1]).set({ ...view, ...lights, embers: this.embers, flicker: flick(1), matte: s.matte, glow: s.glow, topFade: this.topFade }); this.fill();
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); this.drawCards(P.card, view, lights);
    this.into(this.flame); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.blendFunc(gl.ONE, gl.ONE);
    if ((this.hotUntil || 0) > this.time && this.sheets) { this.use(P.flame).tex('heat', this.heat[0].t[0]).tex('gradient', this.gradient).tex('depthMap', this.stage.t[1]).set({ ...view, sheet: this.sheets, bright: [s.sheets[0][4], s.sheets[1][4], s.sheets[2][4], 0.42], fine: this.fine }); this.fill(); }
    if (this.bits.length) {
      this.bits.forEach((b, i) => { const x = b.age / b.life, heat = (1 - x) ** 1.4 * Math.min(1, b.age * 12) * (0.7 + 0.3 * Math.sin(this.time * 17 + b.s * 9)) * 8 * (b.golden ? 0.42 : 1), c = b.golden ? (b.cool ? C.spark : C.gold) : [C.mid[0], C.mid[1] * (1.6 - x), C.mid[2] * 2]; this.data.set([...b.p, b.size * (1 - 0.55 * x), b.v[0] * 0.007, b.v[1] * 0.007, 0, 0, c[0] * heat, c[1] * heat, c[2] * heat], i * 11); });
      gl.bindVertexArray(this.pointArray); gl.bindBuffer(gl.ARRAY_BUFFER, this.points); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.bits.length * 11); this.use(P.ember).tex('depthMap', this.stage.t[1]).set({ ...view, pixel: (0.7 * view.viewSize[1]) / this.flame.h, target: [this.flame.w, this.flame.h] }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.bits.length); gl.bindVertexArray(this.empty);
    }
    gl.disable(gl.BLEND); const B = this.blooms; this.into(B[0]).use(P.bright).tex('stage', this.stage.t[0]).tex('fire', this.flame.t[0]); this.fill();
    for (let i = 1; i < B.length; i++) { this.into(B[i]).use(P.down).tex('source', B[i - 1].t[0]).set({ texel: [1 / B[i - 1].w, 1 / B[i - 1].h] }); this.fill(); }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); for (let i = B.length - 1; i > 0; i--) { this.into(B[i - 1]).use(P.up).tex('source', B[i].t[0]).set({ texel: [1 / B[i].w, 1 / B[i].h] }); this.fill(); } gl.disable(gl.BLEND);
    const paper = this.sheet && this.sheet.state !== 'gone'; if (paper && !this.whole) this.whole = this.goal(w, h, 1, 'rgba8');
    this.into(paper ? this.whole : null).use(P.final).tex('stage', this.stage.t[0]).tex('fire', this.flame.t[0]).tex('bloom', B[0].t[0]).set({ ...view, shimmer: s.shimmer, time: this.time, intensity: this.calm ? 0 : this.flames, vignette: this.vignette, dim: this.dim }); this.fill();
    if (paper) { const q = this.sheet, a = w / h; this.into(null).use(P.sheet).tex('print', q.texture).tex('under', this.whole.t[0]).set({ ...view, size: [a, 1], ignition: q.at, front: q.front, breakup: 0, crumple: 0, rim: 1, seed: q.seed, golden: q.state === 'gold' ? 1 : 0, flash: q.flash || 0, edgeWidth: 0.05 / Math.max(a, 1), edgeGain: 1, ragged: 0.22, scale: Math.max(a, 1), corner: -0.5, time: this.time, scorch: q.scorch, paperColor: q.paper }); this.fill(); }
  }
}
