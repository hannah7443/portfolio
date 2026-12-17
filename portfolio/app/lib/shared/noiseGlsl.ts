// GLSL ES 3.0 port of the name's seeded 3D simplex noise (random.ts: createNoise3D), plus the
// shared ladder. The permutation table comes in as a 256×1 R8 texture built from NOISE_PERM, so
// `noise3(vec3(x, y, t))` here matches `noise(x, y, t)` in the name: same seed, same field.
//
// Needs: `uniform sampler2D uPerm;` declared before this chunk.

export const NOISE_GLSL = /* glsl */ `
int permAt(int i) {
  return int(texelFetch(uPerm, ivec2(i & 255, 0), 0).r * 255.0 + 0.5);
}

const vec3 GRAD3[12] = vec3[12](
  vec3(1, 1, 0), vec3(-1, 1, 0), vec3(1, -1, 0), vec3(-1, -1, 0),
  vec3(1, 0, 1), vec3(-1, 0, 1), vec3(1, 0, -1), vec3(-1, 0, -1),
  vec3(0, 1, 1), vec3(0, -1, 1), vec3(0, 1, -1), vec3(0, -1, -1)
);

float simplexCorner(int gi, vec3 p) {
  float t = 0.6 - dot(p, p);
  if (t < 0.0) return 0.0;
  t *= t;
  return t * t * dot(GRAD3[gi], p);
}

/** Classic 3D simplex (Gustavson), roughly -1 … 1. */
float noise3(vec3 v) {
  const float F3 = 1.0 / 3.0;
  const float G3 = 1.0 / 6.0;
  float s = (v.x + v.y + v.z) * F3;
  vec3 ijk = floor(v + s);
  float t = (ijk.x + ijk.y + ijk.z) * G3;
  vec3 x0 = v - (ijk - t);

  ivec3 i1;
  ivec3 i2;
  if (x0.x >= x0.y) {
    if (x0.y >= x0.z) { i1 = ivec3(1, 0, 0); i2 = ivec3(1, 1, 0); }
    else if (x0.x >= x0.z) { i1 = ivec3(1, 0, 0); i2 = ivec3(1, 0, 1); }
    else { i1 = ivec3(0, 0, 1); i2 = ivec3(1, 0, 1); }
  } else {
    if (x0.y < x0.z) { i1 = ivec3(0, 0, 1); i2 = ivec3(0, 1, 1); }
    else if (x0.x < x0.z) { i1 = ivec3(0, 1, 0); i2 = ivec3(0, 1, 1); }
    else { i1 = ivec3(0, 1, 0); i2 = ivec3(1, 1, 0); }
  }

  ivec3 c = ivec3(ijk) & 255;
  int g0 = permAt(c.x + permAt(c.y + permAt(c.z))) % 12;
  int g1 = permAt(c.x + i1.x + permAt(c.y + i1.y + permAt(c.z + i1.z))) % 12;
  int g2 = permAt(c.x + i2.x + permAt(c.y + i2.y + permAt(c.z + i2.z))) % 12;
  int g3 = permAt(c.x + 1 + permAt(c.y + 1 + permAt(c.z + 1))) % 12;

  float n0 = simplexCorner(g0, x0);
  float n1 = simplexCorner(g1, x0 - vec3(i1) + G3);
  float n2 = simplexCorner(g2, x0 - vec3(i2) + 2.0 * G3);
  float n3 = simplexCorner(g3, x0 - 1.0 + 3.0 * G3);
  return 32.0 * (n0 + n1 + n2 + n3);
}

/** Stateless hash, 0 … 1, for per-cell decisions (pop timers). */
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;
