/**
 * Liquid ribbon surface, injected into MeshPhysicalMaterial's vertex shader.
 *
 * P(u, θ) = C(u) + side(u)·W·cosθ + up(u)·(T·sinθ + D(u, cosθ))
 *  - C: slow analytic centreline, rising slightly to the right
 *  - side/up: frame twisted along u (the ribbon folds over itself)
 *  - W/T: lens cross-section, ~25:1, so edges are razor-thin but rounded
 *  - D: anisotropic, domain-warped noise in (u, across) space, stretched along
 *       the flow; it moves both faces together so thickness is preserved
 * Normals come from finite differences of P in (u, θ).
 */
export const LIQUID_HEADER = /* glsl */ `
uniform float uLiquidTime;
uniform float uLiquidAmp;
uniform float uLiquidFlow;
uniform float uLiquidSeed;
uniform float uLiquidWidth;
uniform float uLiquidThick;
uniform float uLiquidLength;
uniform float uLiquidOffset;
uniform float uLiquidReveal;
uniform vec3 uLiquidPointer;
uniform float uLiquidPush;

const float LQ_TAU = 6.2831853;

vec3 liquidCenter(float u, float t) {
  float p = u * LQ_TAU;
  float s = uLiquidSeed;
  vec3 c = vec3(
    (u - 0.5) * uLiquidLength,
    sin(p * 0.85 + 0.4 + t * 0.11) * 0.65 + sin(p * 2.1 + 1.7 - t * 0.07) * 0.22 + (u - 0.5) * 1.1,
    sin(p * 1.25 + 2.0 + t * 0.09) * 0.9
  );
  c.yz += uLiquidOffset * vec2(sin(p * 1.6 + s * 2.3 + t * 0.13), cos(p * 1.3 + s * 1.7 - t * 0.1));
  return c;
}

float liquidField(float u, float a, float t) {
  // Long, smooth swells stretched along the flow (low frequency on purpose:
  // the reference reads as a few broad undulations, not ripples).
  vec3 q = vec3(u * uLiquidLength * 0.085 - t * uLiquidFlow, a * 0.55, t * 0.035 + uLiquidSeed * 3.7);
  vec2 w = vec2(
    snoise(q * vec3(0.7, 1.0, 1.0) + vec3(3.1, 0.0, 0.0)),
    snoise(q * vec3(0.7, 1.0, 1.0) + vec3(7.4, 1.3, 0.0))
  );
  q.xy += w * vec2(0.75, 0.3);
  return snoise(q);
}

vec3 liquidSurface(float u, float th, float t) {
  float p = u * LQ_TAU;
  float s = uLiquidSeed;

  vec3 c = liquidCenter(u, t);
  vec3 tng = normalize(liquidCenter(u + 0.002, t) - liquidCenter(u - 0.002, t));
  vec3 side0 = normalize(cross(vec3(0.0, 0.0, 1.0), tng));
  vec3 up0 = cross(tng, side0);

  float tw = 0.85 * sin(p * 0.72 + s * 2.0 + t * 0.12) + 0.3 * sin(p * 1.9 + s - t * 0.1);
  vec3 side = cos(tw) * side0 + sin(tw) * up0;
  vec3 up = -sin(tw) * side0 + cos(tw) * up0;

  float taper = smoothstep(0.0, 0.05, u) * (1.0 - smoothstep(0.96, 1.0, u));
  taper *= 1.0 - smoothstep(uLiquidReveal - 0.12, uLiquidReveal, u);

  float width = uLiquidWidth * (0.8 + 0.2 * sin(p * 1.7 + s * 4.0 + t * 0.07)) * taper;
  float thick = uLiquidThick * sqrt(taper);

  float a = cos(th);
  float cup = 0.55 * sin(p * 1.1 + s + t * 0.1) * a * a;
  float disp = liquidField(u, a, t) * uLiquidAmp * taper;

  vec3 pos = c + side * (width * a) + up * (thick * sin(th) + (disp + cup) * taper);

  // Pointer ripple: the whole cross-section is pushed back around the pointer,
  // with a travelling ring so it reads as liquid, not rubber.
  vec2 dp = c.xy - uLiquidPointer.xy;
  float r = length(dp);
  float g = exp(-r * r * 0.35);
  pos.z -= uLiquidPush * g * (1.0 + 0.45 * sin(r * 3.2 - t * 4.0)) * taper;
  return pos;
}
`;

export const LIQUID_NORMAL = /* glsl */ `
float lqU = position.x;
float lqTh = position.y;
vec3 liquidPos = liquidSurface(lqU, lqTh, uLiquidTime);
vec3 lqPu = liquidSurface(lqU + 0.0015, lqTh, uLiquidTime);
vec3 lqPt = liquidSurface(lqU, lqTh + 0.004, uLiquidTime);
// (dθ × du) points outward for the (tangent, side, up) right-handed frame.
vec3 lqN = cross(lqPt - liquidPos, lqPu - liquidPos);
float lqLen = length(lqN);
lqN = lqLen > 1e-10 ? lqN / lqLen : vec3(0.0, 0.0, 1.0);
vec3 objectNormal = lqN;
`;

export const LIQUID_BEGIN = /* glsl */ `
vec3 transformed = liquidPos;
`;
