export const STAR_VERT = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;

uniform float uTime;
uniform float uPixelRatio;

varying float vAlpha;
varying vec3 vColor;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixelRatio * (40.0 / -mv.z);
  vAlpha = 0.55 + 0.45 * sin(uTime * (1.0 + aPhase * 0.3) + aPhase * 40.0);
  vColor = aColor;
}
`;

export const STAR_FRAG = /* glsl */ `
uniform float uFade;

varying float vAlpha;
varying vec3 vColor;

void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(vColor * a * vAlpha * uFade, 1.0);
}
`;

export const SKY_VERT = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const SKY_FRAG = /* glsl */ `
uniform int uOctaves;
uniform float uTime;
uniform float uFade;
uniform vec3 uSkyDeep;
uniform vec3 uSkyBlue;
uniform vec3 uSkyRed;

varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float n = fbm(d * 1.6 + vec3(0.0, 0.0, uTime * 0.01), uOctaves) * 0.5 + 0.5;
  float m = fbm(d * 3.2 - vec3(uTime * 0.008), uOctaves) * 0.5 + 0.5;

  vec3 col = mix(uSkyDeep, uSkyBlue, smoothstep(0.35, 0.85, n) * 0.85);
  col += uSkyRed * smoothstep(0.62, 0.95, m * n) * 0.35;

  gl_FragColor = vec4(col * uFade, uFade);
}
`;
