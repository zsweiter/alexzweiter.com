/**
 * Outer atmospheric halo on a back-faced shell. For each pixel the view ray's
 * closest approach to the planet centre gives the "altitude" through the halo;
 * density falls off exponentially with it, brighter on the lit side.
 */
export const ATMOSPHERE_VERT = /* glsl */ `
varying vec3 vPosW;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vPosW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const ATMOSPHERE_FRAG = /* glsl */ `
uniform vec3 uGlow;
uniform vec3 uLightDir;
uniform vec3 uCenter;
uniform float uRadius;
uniform float uHalo;
uniform float uAudio;
uniform float uFade;

varying vec3 vPosW;

void main() {
  vec3 dir = normalize(vPosW - cameraPosition);
  vec3 oc = uCenter - cameraPosition;
  float t = max(dot(oc, dir), 0.0);
  vec3 closest = cameraPosition + dir * t;
  float b = length(closest - uCenter);

  float x = clamp((b - uRadius) / (uHalo - uRadius), 0.0, 1.0);
  float density = exp(-x * 6.0) * (1.0 - x);

  float lit = dot(normalize(closest - uCenter), normalize(uLightDir));
  lit = 0.18 + 0.82 * smoothstep(-0.45, 0.8, lit);

  vec3 col = uGlow * density * lit * 0.7 * (1.0 + uAudio * 0.5);
  gl_FragColor = vec4(col * uFade, 1.0);
}
`;
