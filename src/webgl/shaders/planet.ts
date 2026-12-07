/**
 * Planet surface, baked once into a cubemap (no seam, no pole pinching).
 *   R: height   (ridged multifractal + domain warp; flattened on ice)
 *   G: fissures (Voronoi F2-F1 plate boundaries + ice shoreline)  -> red
 *   B: veins    (finer Voronoi web)                                -> cyan
 *   The soft glow around fissures is read from a blurred mip of G at shade time.
 *   A: ice      (smooth, lighter region with specular)
 * Requires NOISE_GLSL to be prepended.
 */
export const PLANET_BAKE_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const PLANET_BAKE_FRAG = /* glsl */ `
uniform int uOctaves;
varying vec3 vDir;

vec3 hash3(vec3 p) {
  p = vec3(
    dot(p, vec3(127.1, 311.7, 74.7)),
    dot(p, vec3(269.5, 183.3, 246.1)),
    dot(p, vec3(113.5, 271.9, 124.6))
  );
  return fract(sin(p) * 43758.5453123);
}

// x: F1, y: F2 (distances to the two closest feature points)
vec2 voronoi(vec3 x) {
  vec3 p = floor(x);
  vec3 f = fract(x);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int k = -1; k <= 1; k++)
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++) {
    vec3 b = vec3(float(i), float(j), float(k));
    vec3 r = b + hash3(p + b) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; }
    else if (d < d2) { d2 = d; }
  }
  return vec2(sqrt(d1), sqrt(d2));
}

float ridged(vec3 p, int octaves) {
  float s = 0.0;
  float a = 0.5;
  float w = 1.0;
  vec3 q = p;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float n = 1.0 - abs(snoise(q));
    n *= n;
    n *= w;
    w = clamp(n * 1.6, 0.0, 1.0);
    s += n * a;
    q = q * 2.07 + vec3(1.7, 9.2, 3.1);
    a *= 0.52;
  }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  vec3 w = vec3(snoise(d * 1.3), snoise(d * 1.3 + vec3(5.2)), snoise(d * 1.3 + vec3(9.1)));
  vec3 dw = d + w * 0.2;

  float continents = fbm(dw * 1.1, 4) * 0.5 + 0.5;
  float rid = ridged(dw * 2.4, uOctaves);
  float ice = smoothstep(0.56, 0.66, fbm(d * 0.85 + vec3(4.0), 4) * 0.5 + 0.5);
  float shore = ice * (1.0 - ice) * 4.0;

  vec2 v = voronoi(dw * 3.0);
  float edge = v.y - v.x;
  float breakup = smoothstep(0.25, 0.6, snoise(d * 2.6 + vec3(7.0)) * 0.5 + 0.5);
  float plate = (1.0 - smoothstep(0.0, 0.05, edge)) * (0.35 + 0.65 * breakup);

  vec2 v2 = voronoi(dw * 8.5 + w * 0.7);
  float fineEdge = v2.y - v2.x;
  float veins = (1.0 - smoothstep(0.0, 0.04, fineEdge)) *
    smoothstep(0.5, 0.72, fbm(d * 2.0 + vec3(2.0), 3) * 0.5 + 0.5);

  float fissure = clamp(plate + shore * 0.55, 0.0, 1.0) * (1.0 - ice * 0.6);
  float vein = clamp(veins * 0.85, 0.0, 1.0) * (1.0 - ice * 0.6);

  float height = mix(rid * 0.8 + continents * 0.3, 0.42 + continents * 0.08, ice);
  height = clamp(height - (fissure * 0.18 + vein * 0.08), 0.0, 1.0);

  gl_FragColor = vec4(height, fissure, vein, ice);
}
`;

export const PLANET_VERT = /* glsl */ `
varying vec3 vDir;
varying vec3 vNormalW;
varying vec3 vPosW;

void main() {
  vDir = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vPosW = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const PLANET_FRAG = /* glsl */ `
uniform samplerCube uMap;
uniform vec3 uRockDeep;
uniform vec3 uRockLight;
uniform vec3 uIce;
uniform vec3 uGlow;
uniform vec3 uFissure;
uniform vec3 uLightDir;
uniform float uTime;
uniform float uAudio;
uniform float uBass;  // 0..1 bass pulse: the fissures breathe open with the low end
uniform float uFade;
uniform float uBump;
uniform float uDetail;
uniform float uEmission;
uniform float uVolcanism; // 0: no red, 1: default amount of volcanic area

varying vec3 vDir;
varying vec3 vNormalW;
varying vec3 vPosW;

vec3 perturbNormal(vec3 N, vec3 pos, float h) {
  vec3 dpdx = dFdx(pos);
  vec3 dpdy = dFdy(pos);
  float dhdx = dFdx(h);
  float dhdy = dFdy(h);
  vec3 r1 = cross(dpdy, N);
  vec3 r2 = cross(N, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2);
  return normalize(abs(det) * N - grad * uBump);
}

void main() {
  vec3 d = normalize(vDir);
  vec4 tx = textureCube(uMap, d);
  float h = tx.r;
  float ice = tx.a;
  float glow = textureCube(uMap, d, 4.0).g; // blurred fissures: light spilling on rock

  // Bass makes the fissures open: a blurred (wider) copy of the crack mask is
  // blended in, so cracks widen from their centre and close back on release.
  vec4 wide = textureCube(uMap, d, 2.6);
  float open = uBass;
  float fissure = max(tx.g, smoothstep(0.06, 0.45, wide.g) * open);
  float vein = max(tx.b, smoothstep(0.08, 0.5, wide.b) * open * 0.6);
  h -= (fissure - tx.g) * 0.12; // opened rims sink a little, so the bump reads

  // Close-up detail that the bake can't hold (faded in as the camera nears).
  if (uDetail > 0.001) {
    float dn = snoise(d * 42.0) * 0.6 + snoise(d * 97.0) * 0.3;
    h += dn * 0.06 * uDetail * (1.0 - ice * 0.8);
  }

  vec3 Ng = normalize(vNormalW);
  vec3 N = perturbNormal(Ng, vPosW, h);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(cameraPosition - vPosW);

  float ndl = dot(N, L);
  float diffuse = clamp((ndl + 0.12) / 1.12, 0.0, 1.0);
  float terminator = smoothstep(-0.25, 0.35, dot(Ng, L));

  // Volcanic regions: a few low-frequency patches where the fissures run hot.
  float volcano = smoothstep(0.6, 0.82, snoise(d * 1.25 + vec3(21.0, 4.0, 9.0)) * 0.5 + 0.5);
  volcano *= (1.0 - ice) * uVolcanism;

  vec3 base = mix(uRockDeep, uRockLight, smoothstep(0.2, 0.95, h));
  base = mix(base, uIce, ice * 0.85);
  base *= 1.0 - volcano * 0.35; // scorched basalt around the eruptions
  vec3 col = base * (0.015 + diffuse * terminator * 1.15);

  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  col += terminator * (pow(ndh, 90.0) * 1.4 * ice + pow(ndh, 18.0) * 0.04) * vec3(0.7, 0.9, 1.0);

  // Emissive. Fissures are cool cyan across the planet and only run red-hot
  // inside the volcanic patches (hotter, more orange where the crack is deepest).
  // Kept low on purpose: a dark planet with glowing detail, not a lamp.
  float pulse = 0.9 + 0.1 * sin(uTime * 1.3) + uBass * 0.25; // glow follows the bass gently: no strobe under bloom
  float lavaFlicker = 0.85 + 0.15 * sin(uTime * 2.3 + h * 14.0);
  vec3 lava = mix(uFissure, vec3(1.0, 0.55, 0.18), smoothstep(0.6, 1.0, fissure) * 0.6);

  col += uGlow * fissure * 0.45 * (1.0 - volcano) * pulse * uEmission;
  col += lava * fissure * 1.3 * volcano * lavaFlicker * uEmission;
  col += uGlow * vein * 0.5 * pulse * uEmission;
  col += uFissure * glow * 0.18 * volcano * uEmission;
  col += base * uFissure * glow * 1.6 * volcano * uEmission;

  // Atmosphere seen through at grazing angles.
  float rim = pow(1.0 - max(dot(Ng, V), 0.0), 2.8);
  col += uGlow * rim * (0.05 + 0.4 * smoothstep(-0.3, 0.6, dot(Ng, L)));

  gl_FragColor = vec4(col, uFade);
}
`;
