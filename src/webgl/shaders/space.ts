/**
 * Home backdrop (sci-fi poster look, kept dim): navy nebula that only shows
 * towards the frame edges, out-of-focus dust near the lens, and a faint blue
 * light source peeking in from the left.
 */
export const NEBULA_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * The nebula's noise fields are almost static, so they are baked once into a
 * cubemap (R: cloud, G: wisp, B: red pigment) instead of running 15 noise
 * evaluations per pixel every frame. Slow evolution comes from rotating each
 * layer's lookup at a different rate, so the layers drift against each other.
 */
export const NEBULA_BAKE_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Requires NOISE_GLSL.
export const NEBULA_BAKE_FRAG = /* glsl */ `
uniform int uOctaves;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float n = fbm(d * 1.8, uOctaves) * 0.5 + 0.5;
  float m = fbm(d * 4.2, uOctaves) * 0.5 + 0.5;
  float r = fbm(d * 2.6 + vec3(17.0, 3.0, 0.0), uOctaves) * 0.5 + 0.5;
  gl_FragColor = vec4(n, m, r, 1.0);
}
`;

export const NEBULA_FRAG = /* glsl */ `
uniform samplerCube uMap;
uniform float uTime;
uniform vec3 uCamDir;
uniform vec3 uBase;
uniform vec3 uCloud;
uniform vec3 uWisp;
uniform vec3 uRed;
uniform float uEdgeAmount; // 0: texture spread over the whole frame, 1: only at the edges
varying vec3 vDir;

vec3 rotY(vec3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

vec3 rotX(vec3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}

void main() {
  vec3 d = normalize(vDir);
  float n = textureCube(uMap, rotY(d, uTime * 0.0035)).r;
  float m = textureCube(uMap, rotX(d, -uTime * 0.0025)).g;
  float r = textureCube(uMap, rotY(d, -uTime * 0.002)).b;

  // 0 at the centre of the frame, 1 towards the edges: keeps the title area dark.
  float edge = mix(1.0, smoothstep(0.998, 0.9, dot(d, normalize(uCamDir))), uEdgeAmount);

  vec3 col = uBase;
  col += uCloud * smoothstep(0.4, 0.85, n) * (0.25 + 0.75 * edge);
  col += uWisp * smoothstep(0.55, 0.9, m * n * 1.25) * edge;

  // Sparse deep-red pigment, edges only: contrast against the cyan, never a glow.
  col += uRed * smoothstep(0.62, 0.92, r) * (1.0 - smoothstep(0.45, 0.8, n)) * edge * edge;
  gl_FragColor = vec4(col, 1.0);
}
`;

export const DUST_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;

uniform float uTime;
uniform float uPixelRatio;
varying float vAlpha;

void main() {
  vec3 p = position;
  p.x += sin(uTime * 0.05 + aPhase) * 0.6;
  p.y += sin(uTime * 0.07 + aPhase * 1.7) * 0.4;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;

  // Near the lens: big and soft (out of focus); far: small.
  float size = aSize * uPixelRatio * (260.0 / -mv.z);
  gl_PointSize = clamp(size, 1.0, 90.0 * uPixelRatio);
  vAlpha = (0.35 + 0.65 * (sin(uTime * 0.3 + aPhase * 5.0) * 0.5 + 0.5)) * smoothstep(0.5, 3.0, -mv.z);
}
`;

export const DUST_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uFade;
varying float vAlpha;

void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length(q) * 2.0;
  float disc = exp(-r * r * 3.0) * (1.0 - smoothstep(0.85, 1.0, r));
  gl_FragColor = vec4(uColor * disc * vAlpha * uFade, 1.0);
}
`;

export const FLARE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const FLARE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
varying vec2 vUv;

void main() {
  vec2 p = vUv - 0.5;
  float core = exp(-dot(p, p) * 60.0);
  float glow = exp(-dot(p * vec2(1.0, 2.2), p * vec2(1.0, 2.2)) * 9.0);
  float streak = exp(-p.y * p.y * 9000.0) * exp(-abs(p.x) * 3.0);
  vec3 col = uColor * (core * 1.2 + glow * 0.25 + streak * 0.6);
  gl_FragColor = vec4(col * uIntensity, 1.0);
}
`;
