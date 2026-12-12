#include "surface.hpp"
// 棚灯的蓝色与琥珀色亮带。
V palette(F u, F v, F t, F x, F y) {
  F m = u + .23 * sin(2.9 * v + 1.6 * t) + .1 * sin(3.3 * u + v * 4.5 + t) +
        .18 * v;
  F w = .7 * v - .24 * sin(1.5 * u + t);
  F rim = ss(.21, .73, w);
  F a = ss(-.66, -.27, m) * ss(.15, -.23, m);
  F band = ss(-.33, -.29, m) * ss(-.19, -.26, m);
  F l = ss(.03, .11, m) * ss(.23, .112, m);
  F k = ss(.089, .109, m) * ss(.141, .11, m);
  F warm = ss(.41, .66, m) * ss(.81, .69, m);
  F b = ss(.64, .67, m) * ss(.71, .67, m);
  F g = ss(-.61, -.26, w - .17 * m);
  V c = V(2, 7, 19) + V(9, 28, 63) * rim + V(2, 10, 26) * g;
  c = c + (V(6, 63, 181) * a + V(49, 152, 255) * band + V(26, 74, 151) * l +
           V(135, 218, 255) * k) *
              (.2f + .8f * g);
  c = c + (V(244, 110, 29) * warm + V(255, 254, 210) * b) *
              (.12f + .88f * ss(-.62, .64, v + .12 * x));
  c = c + V(185, 222, 255) * (ss(-.62, -.39, w) * ss(-.26, -.39, w) *
                              (.15 + .72 * ss(-.14, .76, -u)));
  c = c +
      V(254, 165, 72) * (ss(.9, 1.21, w) * ss(1.48, 1.16, w) * ss(-.5, .5, u));
  c = c + V(244, 217, 172) *
              (.81 * expf(-sq((w - .33 * m - .73) * 39)) * ss(-.2, .8, x));
  return c;
}
// 根据变化的曲面法线计算视线反射方向。
V wave(F x, F y, F t) {
  F a = 1.3 * x + .53 * y - .3 * t, b = y * 1.1 - .46 * x;
  F u = a * 2 + .54f * sin(b * 2.31 - t * 1.5) +
        .41f * sin(a * 1.5 + b * 1.2 + t * .67);
  F v = 2.3 * b + .47f * sin(a * 3.3 + t * 1.6) +
        .38f * cos(b * 1.37 + a * 1.7 - t * .8);
  F f = 1.1 * cosf(u + v * .72 + t * 1.6) +
        .98 * sinf(v * 1.75 + u * .48f - 1.74f * t) +
        .29f * cosf(u * 3 - v * .71f + t * 2.6);
  F h = 1.1 * sinf(v * 1.71 - u * .66 + t * 1.6) +
        .42f * cosf(v * 3 + u * 1.37 - t * 2.7) +
        .28f * sinf(u * 2.1 - v * -2.2 + t * .87);
  f = f + .23f * cosf(3 * f + 2.4 * v - .7 * u + t);
  h = h + .19f * sinf(1.7 * u + 1.8 * v + t);
  V n = norm(V(.43 * f - .16 * h, .21 * f + .41 * h, 1));
  V view = norm(V(x * .35f, y * .34f + .55f, 1));
  V d = n * (2 * dot(n, view)) - view;
  V sky = palette(d.x, d.y + .5f, t, x, y);
  F edge = ss(.54, .25, dot(n, view));
  return (sky * (.8 + .2 * ss(-.34, .45, y)) + V(50, 129, 245) * edge +
          V(8, 49, 107) * (.56 * ss(0, 1.4, h))) *
         (.9 + .2 * ss(-.8, .53, x));
}
int main(int argc, char **argv) {
  if (argc != 3)
    return 1;
  int w = atoi(argv[1]), h = w * 9 / 16, N = atoi(argv[2]);
  if (w < 16 || N < 2)
    return 1;
  vector<unsigned char> rgb(w * h * 3);
  for (int k = 0; k < N; k++) {
    F t = F(k) / (N - 1);
#pragma omp parallel for schedule(dynamic, 8)
    for (int j = 0; j < h; j++)
      for (int i = 0; i < w; i++) {
        F x = (2.f * i - w) / w, y = (2.f * j - h) / w;
        V p = wave(x, y, t);
        F d = (rnd(i + 5 * k, j) - .5) * 2 + .5;
        int n = (j * w + i) * 3;
        rgb[n] = channel(p.x, d);
        rgb[n + 1] = channel(p.y, d);
        rgb[n + 2] = channel(p.z, d);
      }
    fwrite(rgb.data(), 1, rgb.size(), stdout);
  }
}
