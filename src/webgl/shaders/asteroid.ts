/**
 * Asteroids: one instanced, finely subdivided sphere deformed per instance into
 * an irregular, elongated rock. Normals are smooth (finite differences of the
 * shape function), shading is rough rock lit by the planet's sun, with a faint
 * cyan bounce from the atmosphere. Requires NOISE_GLSL before the vertex shader
 * and the fragment shader.
 */
export const ASTEROID_VERT = /* glsl */ `
attribute vec4 aOrbit;  // radius, angular speed, phase, inclination
attribute vec4 aBody;   // size, spin speed, seed, roughness
attribute vec3 aShape;  // per-axis stretch

uniform float uTime;

varying vec3 vPosW;
varying vec3 vNormalW;
varying vec3 vLocal;
varying float vSeed;

mat3 rotX(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
}

mat3 rotY(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
}

vec3 rockShape(vec3 n) {
  vec3 q = n + vec3(aBody.z * 13.0);
  float r = 1.0
    + snoise(q * 1.3) * aBody.w
    + snoise(q * 3.1) * aBody.w * 0.35
    + snoise(q * 7.3) * aBody.w * 0.08;
  return n * r * aShape;
}

void main() {
  vec3 n = normalize(position);
  vec3 t1 = normalize(cross(abs(n.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), n));
  vec3 t2 = cross(n, t1);

  vec3 p = rockShape(n);
  vec3 pa = rockShape(normalize(n + t1 * 0.01));
  vec3 pb = rockShape(normalize(n + t2 * 0.01));
  vec3 nrm = normalize(cross(pa - p, pb - p));
  if (dot(nrm, p) < 0.0) nrm = -nrm;

  float ang = aOrbit.z + uTime * aOrbit.y;
  vec3 orbit = rotX(aOrbit.w) * (vec3(cos(ang), 0.0, sin(ang)) * aOrbit.x);
  mat3 spin = rotY(uTime * aBody.y) * rotX(aBody.z * 3.0 + uTime * aBody.y * 0.6);

  vec3 local = spin * p * aBody.x;
  vec4 wp = modelMatrix * vec4(orbit + local, 1.0);

  vPosW = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * (spin * nrm));
  vLocal = n * 2.0 + vec3(aBody.z * 7.0);
  vSeed = aBody.z;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const ASTEROID_FRAG = /* glsl */ `
uniform vec3 uRock;
uniform vec3 uRockLight;
uniform vec3 uBounce;
uniform vec3 uLightDir;
uniform float uFade;

varying vec3 vPosW;
varying vec3 vNormalW;
varying vec3 vLocal;
varying float vSeed;

void main() {
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vPosW);
  vec3 L = normalize(uLightDir);

  // Albedo: mottled rock, darker pits (soft craters).
  float m = snoise(vLocal * 2.5) * 0.5 + 0.5;
  float pits = smoothstep(0.55, 0.8, snoise(vLocal * 5.0 + vec3(3.0)) * 0.5 + 0.5);
  vec3 albedo = mix(uRock, uRockLight, m * 0.8) * (1.0 - pits * 0.45);
  albedo *= 0.85 + 0.3 * fract(vSeed * 7.13);

  // Rough rock: soft terminator, no hard rim.
  float ndl = dot(N, L);
  float diffuse = smoothstep(-0.15, 0.9, ndl);
  vec3 col = albedo * (0.02 + diffuse * 1.1);

  // Faint cyan bounce from the planet's atmosphere (planet at the origin).
  float toPlanet = max(dot(N, normalize(-vPosW)), 0.0);
  col += albedo * uBounce * toPlanet * 0.5;

  vec3 H = normalize(L + V);
  col += pow(max(dot(N, H), 0.0), 24.0) * 0.03 * step(0.0, ndl);

  gl_FragColor = vec4(col, uFade);
}
`;
