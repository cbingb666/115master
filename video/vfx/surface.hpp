#pragma once
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <vector>
using namespace std;
using F = float;
const F pi = 3.14159265f;
struct V {
  F x, y, z;
  V(F x = 0, F y = 0, F z = 0) : x(x), y(y), z(z) {}
  inline V operator*(F a) const { return {x * a, y * a, z * a}; }
  inline V operator+(V a) const { return {x + a.x, y + a.y, z + a.z}; }
  inline V operator-(V a) const { return {x - a.x, y - a.y, z - a.z}; }
  inline V operator*(V a) const { return {x * a.x, y * a.y, z * a.z}; }
};
F dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
V norm(V a) { return a * (1 / sqrtf(dot(a, a))); }
F sat(F a) { return min(max(a, 0.f), 1.f); }
F s(F a) { return a * a * (3 - 2 * a); }
F ss(F a, F b, F v) { return s(sat((v - a) / (b - a))); }
template <typename T> T mix(T a, T b, F v) { return a + (b - a) * v; }
F sq(F a) { return a * a; }
uint32_t hash32(uint32_t x) {
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return x;
}
F rnd(int x, int y) {
  return F(hash32((uint32_t)x + (uint32_t)y * 28657u)) * (1.f / 4294967296.f);
}
F noise(F x, F y) {
  int i = floorf(x), j = floorf(y);
  F a = s(x - i), b = s(y - j);
  return mix(mix(rnd(i, j), rnd(i + 1, j), a),
             mix(rnd(i, j + 1), rnd(i + 1, j + 1), a), b) -
         .5f;
}
F fb(F x, F y, int n, F k = .54) {
  F a = 1, r = 0;
  for (int i = 0; i < n; i++) {
    r += a * noise(x, y);
    F u = x * 1.707f - y * 1.133f + 2.323f;
    y = y * 1.707f + x * 1.133f + 45.411f;
    x = u;
    a *= k;
  }
  return r;
}
unsigned char channel(F x, F d) {
  if (x > 208)
    x = 208 + 47 * (1 - expf(-(x - 208) / 47));
  return max(0, min(255, int(x + d)));
}
