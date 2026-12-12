#include "surface.hpp"
const int W = 4096, H = 2048;
V cloud[H][W], back[H][W];
F rocky[H][W];
template <class T> T read(T tex[H][W], F x, F y) {
  x = x * (W - 1);
  y = y * (H - 1);
  int i = floorf(x), j = floorf(y);
  F a = x - i, b = y - j;
  int l = i & (W - 1), r = (i + 1) & (W - 1), u = j & (H - 1),
      d = (j + 1) & (H - 1);
  return mix(mix(tex[u][l], tex[u][r], a), mix(tex[d][l], tex[d][r], a), b);
}
// 预计算云层、岩石与远景星空。
void init() {
#pragma omp parallel for schedule(dynamic, 8)
  for (int j = 0; j < H; j++)
    for (int i = 0; i < W; i++) {
      F x = 2.f * i / W, y = 1.f * j / H;
      F u = x * 7, v = y * 9;
      F a = fb(u, v, 6), b = fb(u - 23, v + 48, 6);
      F c = fb(u + 1.41 * a, v + 1.25 * b, 7),
        d = fb(u + 1.6 * b, v + 1.37 * a, 7);
      F w = v + .55f * c + .35f * b + .33f * d, z = u + .86f * d + 1.1f * a;
      F haze = fb(z, w * 3, 8, .61);
      F bands = .44f * noise(z * .37, w * 3) + .22f * noise(z * .8, w * 11) +
                .09f * noise(z * 2, w * 38);
      F grain = fb(u * 40, v * 40, 5, .64);
      F air =
          ss(-.3, .48,
             haze * .56f + bands + c * .74f + .15f * grain + .1f * sin(v * 6));
      V col = mix(V(16, 37, 77), V(80, 153, 199), air);
      col =
          mix(col, V(227, 241, 250), ss(.42, .98, air) * (.85f + .25f * haze));
      col =
          mix(col, V(217, 167, 116), ss(.27, .49, d + .3f * c + bands) * .85f);
      cloud[j][i] = col * (1 + grain * .14f);
      rocky[j][i] =
          fb(12 * x, 12 * y, 9, .62) + .15 * fb(142 * x + 24, 142 * y, 5, .55);
      F h = fb(x * 3, y * 3, 6),
        q = fb(x * 4 + 1.7f * h, y * 4 + 1.5f * h, 9, .62);
      F r = abs(y - .69f + x * .14f + .25f * h);
      F dust = expf(-8 * r) * (1 + q) * (1 + q);
      V sky = V(2.2, 4.6, 10) + V(11, 24, 48) * (dust * .85) +
              V(52, 41, 41) * (dust * ss(.25, .78, h + q));
      F star = rnd(i + 8642, j);
      if (star > .999f)
        sky = sky + V(184, 211, 233) * (powf(rnd(i + 324, j), 6) * 1.3 + .24) *
                        (1 + dust);
      back[j][i] = sky;
    }
  mt19937 gen(98123);
  for (int i = 0; i < 290; i++) {
    int x = 12 + gen() % (W - 24), y = 12 + gen() % (H - 24);
    F f = rnd(x, y), size = .21 + .8 * f * f * f;
    V c = mix(V(124, 184, 255), V(255, 224, 188), rnd(x + 2, y));
    for (int j = -11; j <= 11; j++)
      for (int k = -11; k <= 11; k++) {
        F r = (j * j + k * k) / size;
        back[y + j][x + k] =
            back[y + j][x + k] +
            c * (expf(-r * .5) + .15f * expf(-sqrtf(r) * .45f) +
                 .14f * expf(-.4 * abs(k) - 3 * abs(j)));
      }
  }
}
// 环的透过率由径向尘带和间隙决定。
F ring(F r) {
  if (r < 1.22 || r > 2.61)
    return 0;
  F bands = (.24 + .4 * ss(1.34, 1.82, r) + .28 * ss(1.76, 1.89, r)) *
                (1 - .68 * ss(2.0, 2.15, r)) +
            .31 * ss(2.15, 2.24, r);
  F a = bands + .22 * noise(r * 33, 5) + .26 * noise(r * 93, 4) +
        .39 * noise(r * 231, 6) + .16 * noise(r * 551, 8);
  return sat(a) * ss(1.22, 1.42, r) * ss(2.61, 2.42, r) *
         (1 - .95f * ss(2.018, 2.027, r) * ss(2.09, 2.076, r)) *
         (1 - .91 * ss(2.32, 2.324, r) * ss(2.34, 2.334, r));
}
V moon(V sky, F x, F y, F radius, V L, F t, V tint) {
  x /= radius;
  y /= radius;
  F r = x * x + y * y;
  if (r > 1)
    return sky;
  F z = sqrtf(1 - r), u = .45 + atan2f(x, z) * .234f + t * .02,
    v = .5 + asinf(y) * .29;
  F c = read(rocky, u, v), a = (c - read(rocky, u - .00059, v)) * .64,
    b = (c - read(rocky, u, v - .0012)) * .69;
  V n(x, y, z);
  F sun = dot(n, L);
  F lum = max(0.f, sun + a * L.x + b * L.y) * ss(-.035, .075, sun);
  V base =
      tint * ((lum + .032f + .049f * ss(.85, .999, r)) * (.86f + .52f * c) +
              ss(.98, 1, r) * ss(-.13, .2, sun) * .52f);
  return base + V(3, 5, 9);
}
V light(V p, F x, F y, F k, V color) {
  F d2 = x * x + y * y;
  F d = sqrtf(d2);
  F lum = 2.2 * expf(-d * 110) + .63 * expf(-d * 18) + .28 * expf(-d * 5) +
          .26 * expf(-abs(y) * 400 - abs(x) * 6) +
          .055 * expf(-abs(y) * 140 - abs(x) * 2);
  return p + color * (k * lum);
}
// 0 至 2 为开场、轨道和日出，3 至 6 供片库封面使用。
V pixel(int shot, F t, F px, F py) {
  F x = px, y = py;
  F cx = .275f - .145f * t, cy = -.032f + .049f * t, angle = .30f + .115f * t,
    radius = .465f - .095f * t;
  F tilt = .27f - .16f * t;
  if (shot == 0) {
    cx = .54f - .24f * t;
    cy = .16f - .06f * t;
    radius = .779f - .24f * t;
    angle = .48f - .14f * t;
    tilt = .197f + .12f * t;
  }
  if (shot == 2) {
    cx = -.12f + .1f * t;
    cy = 2.10f + .215f * t;
    angle = -.17f + .172f * t;
    tilt = .26f;
    radius = 2.27f;
  }
  bool dawn = shot == 2;
  if (shot == 3) {
    cx = -.17;
    cy = .51;
    radius = .974;
    angle = -.56;
    tilt = .34;
  }
  if (shot == 4) {
    cx = 1.08;
    cy = .38;
    radius = 1.32;
    angle = 1.02;
    tilt = .5;
  }
  if (shot == 5) {
    cx = .02;
    cy = -.03;
    radius = .355;
    angle = -.2;
    tilt = .03;
  }
  if (shot == 6) {
    cx = -.11;
    cy = .64;
    radius = .81;
    angle = -.2;
    tilt = .7;
  }
  V sky =
      read(back, .5f + (x - .04f * t) * .451f, .52f + (y + .037f * t) * .78f);
  if (dawn)
    sky = sky * .69;
  F rotC = cosf(angle), rotS = sinf(angle);
  F X = ((x - cx) * rotC - (y - cy) * rotS) / radius,
    Y = ((x - cx) * rotS + (y - cy) * rotC) / radius;
  F r2 = X * X + Y * Y, r = sqrtf(r2);
  F sinT = sinf(tilt), cosT = cosf(tilt);
  V L = norm(V(-.77, -.64, -.24));
  if (dawn)
    L = norm(V(.1, -1, -.008));
  if (shot == 5)
    L = norm(V(.34, .04, -1));
  if (!dawn) {
    sky = moon(sky, -.41f - .08f * t + x, y + .322f - .04f * t, .04f, L, t,
               V(232, 215, 196));
    sky = moon(sky, x + .66f - .053f * t, y + .212f - .015f * t, .045f, L, t,
               V(220, 221, 235));
  }
  if (dawn)
    sky = moon(sky, x + .56f - .085f * t, y + .32f + .07f * t, .086f,
               norm(V(.93, .3, -.44)), t, V(246, 196, 155));
  F ds = dot(norm(V(X, Y, 0)), L);
  F atmo = expf(-abs(r - 1) * 46);
  V rim = V(57, 159, 255);
  if (dawn)
    rim = mix(V(44, 107, 222), V(255, 127, 33), expf(-sq((x - .14f) * 2.63f)));
  V glow = rim * (max(.0f, ds) * (.39 * atmo + .19 * expf(-abs(r - 1) * 9) +
                                  .66 * expf(-abs(r - 1) * 270)));
  sky = sky + glow;
  F Z = sqrtf(max(0.f, 1 - r2));
  if (r < 1) {
    V n(X, Y, Z);
    F sun = dot(L, n);
    F u = .46f + atan2f(X, Z) * .228f + .051f * t;
    F v = .5f + asinf(Y * cosT - Z * sinT) * .295f;
    V cloudColor = read(cloud, u, v);
    if (dawn) {
      F h = read(rocky, u, v), a = read(rocky, u - .00041, v) - h,
        b = read(rocky, u, v + .00068) - h;
      F view = expf(-Z * 8.7f);
      sky = V(3, 6, 14) +
            (V(8, 19, 42) + V(35, 75, 112) * view) *
                (.73f + .76f * h + max(0.f, b * 5 - a * 2)) +
            cloudColor * ((.045f + .14f * h) * (.4f + view));
      sky = sky + rim * (view * (.32f + .45f * h));
    } else {
      F h = Y * cosT - Z * sinT;
      F d = -h / (L.y * cosT - L.z * sinT);
      V pr = n + L * d;
      F shadow = d > 0 ? ring(sqrtf(dot(pr, pr))) : 0;
      V ambient = V(.026, .048, .11) * (.68f + Y * .47f);
      V light = mix(V(.88, .95, 1), V(1.45, 1.12, .89), ss(.67, 1, ds));
      sky = V(2, 4, 9) +
            cloudColor * (ambient +
                          light * (sqrtf(max(0.f, sun)) * (1 - .83 * shadow))) +
            V(21, 64, 144) * (expf(-3.9 * Z) * ss(-.51, .49, sun));
    }
    sky = sky + glow;
  }
  F z = Y * cosT / sinT;
  if (shot != 5 && shot != 6 && !dawn && (r > 1 || z > Z)) {
    V pos(X, Y, z);
    F rr = sqrtf(dot(pos, pos));
    F density = ring(rr);
    if (rr < 2.62f && rr > 1.21f) {
      F step = .00062f * abs(Y) / (radius * sq(sinT) * rr);
      density = (density + ring(rr - step * .31) + ring(rr + step * .31)) / 3;
    }
    if (density > .001) {
      F shadow = dot(pos, L) < 0 ? ss(.955f, 1.045f,
                                      sqrtf(max(0.f, sq(rr) - sq(dot(pos, L)))))
                                 : 1;
      F l = .65f + .36f * ss(.1, 2, -X);
      V color = mix(V(84, 126, 170), V(247, 202, 153), ss(1.2, 1.93, rr)) *
                (.61 + .62 * density);
      color = mix(color, V(159, 197, 236), ss(2.11, 2.6, rr));
      sky = mix(sky, color * (l * shadow + .11f) + V(10, 19, 33),
                sat(density * 1.23f));
    }
  }
  if (!dawn) {
    F u = x + .866f - .455f * t, v = y - .365f + .224f * t;
    sky = moon(sky, u, v, .133f - .062f * t, L, t, V(182, 199, 235));
    F sx = cx - radius * (.8f * rotC + .6f * rotS),
      sy = cy - radius * (-.8f * rotS + .6f * rotC);
    sky = light(sky, x - sx, y - sy, .72 + .34f * sinf(4.5 * t),
                V(174, 214, 255));
  } else {
    F ux = .17f - .17f * t, uy = -.088f,
      dist = hypotf(ux - cx, uy - cy) - radius;
    F h = (r - 1) * radius;
    F heat = ss(-.052, .02, dist);
    F w = x - ux;
    F q = hypotf(w, y - uy);
    V gold(255, 145, 52);
    F scatter = expf(-abs(h) * 29) * expf(-abs(w) * 3.2);
    sky = sky + gold * ((.18 + heat * .76) * scatter) +
          V(255, 228, 167) * (scatter * (1.1f - .86f * ss(.01, .08, dist)) *
                              expf(-abs(w) * 8));
    sky = sky + V(255, 166, 88) * ((heat * .68 + .04) * expf(-q * 3.9));
    sky = light(sky, w, y - uy, heat * 1.61, V(255, 218, 147));
    F sun = ss(.037, .031, q) * ss(-.004, .002, h);
    sky = sky + V(255, 255, 252) * (sun * 2);
    F rays = powf(sat(.5f + .5f * cosf(atan2f(y - uy, w) * 10)), 34.f);
    sky = sky + V(244, 188, 135) * (rays * heat * expf(-q * 14) * .42f);
  }
  if (shot == 3)
    sky = V(sky.y, sky.y * .65, sky.x * .53);
  if (shot == 4)
    sky = V(sky.z, sky.y * .76, sky.x * .6);
  if (shot == 5)
    sky = light(V(sky.z, sky.y, sky.z), x - .37, y, .91, V(220, 143, 255));
  if (shot == 6)
    sky = V(sky.y * .36, sky.y, sky.z * .75);
  return sky * (1 - .26f * sq(x) - .42f * sq(y));
}
int main(int argc, char **argv) {
  if (argc != 4)
    return 1;
  int w = atoi(argv[1]), h = w * 9 / 16, shot = atoi(argv[2]);
  int N = atoi(argv[3]);
  if (w < 16 || N < 1)
    return 1;
  init();
  vector<unsigned char> rgb(w * h * 3);
  for (int k = 0; k < N; k++) {
    F t = N > 1 ? F(k) / (N - 1) : .46f;
#pragma omp parallel for schedule(dynamic, 8)
    for (int j = 0; j < h; j++)
      for (int i = 0; i < w; i++) {
        F x = (2.f * i - w) / w, y = (2.f * j - h) / w;
        V p = pixel(shot, t, x, y);
        F d = (rnd(i + 5 * k, j) - .5) * 2 + .5;
        int n = (j * w + i) * 3;
        rgb[n] = channel(p.x, d);
        rgb[n + 1] = channel(p.y, d);
        rgb[n + 2] = channel(p.z, d);
      }
    fwrite(rgb.data(), 1, rgb.size(), stdout);
  }
}
