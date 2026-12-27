// Fixed graph for FastestDet (Xuehao Ma, 2022). See LICENSE.md for the upstream license.
#include <wasm_simd128.h>
#define EXPORT(name) __attribute__((export_name(#name)))
#define SIZE 224
#define MODEL_SIZE 489260
typedef struct {
  int n, c;
  float *pixels;
} Map;
static unsigned char model[MODEL_SIZE] __attribute__((aligned(4)));
static unsigned char rgba[SIZE * SIZE * 4];
// The fixed 224x224 graph uses 2,033,500 floats of temporary storage per pass.
static float weights[245000], scratch[2040000];
static float *next_weight, *next_pixel;
static unsigned char *cursor;
static int prepared;
EXPORT(input) unsigned char *input(void) { return rgba; }
EXPORT(binary) unsigned char *binary(void) { return model; }

static Map allocate(int n, int c) {
  float *p = next_pixel;
  next_pixel += n * n * c;
  if (next_pixel > scratch + 2040000)
    __builtin_trap();
  return (Map){n, c, p};
}
static float unpack(unsigned bits) {
  unsigned exp = bits >> 10 & 31, frac = bits & 1023;
  if (!exp)
    return (bits & 32768 ? -1.f : 1.f) * frac * 0x1p-24f;
  union {
    unsigned u;
    float f;
  } value = {((bits & 32768) << 16) | ((exp + 112) << 23) | (frac << 13)};
  return value.f;
}
// Read only FastestDet.bin's fixed NCNN layout: fp16 weights then fp32 biases.
// Transpose once to put adjacent output channels in one SIMD vector.
static float *filter(int count, int stride, float **bias) {
  int size = count * stride;
  if (cursor + 4 + 2 * size + 4 * count > model + MODEL_SIZE ||
      next_weight + size > weights + 245000 || *(unsigned *)cursor != 0x01306b47)
    __builtin_trap();
  unsigned short *src = (unsigned short *)(cursor + 4);
  cursor += 4 + 2 * size;
  *bias = (float *)cursor;
  cursor += 4 * count;
  float *w = next_weight;
  next_weight += size;
  if (!prepared)
    for (int i = 0; i < count; i++)
      for (int j = 0; j < stride; j++)
        w[j * count + i] = unpack(src[i * stride + j]);
  return w;
}
// 1x1 convolution. All outputs are multiples of eight except objectness (1) and box (4).
static Map point(Map x, int channels, int relu) {
  Map y = allocate(x.n, channels);
  float *bias, *w = filter(channels, x.c, &bias);
  for (int p = 0; p < x.n * x.n; p++) {
    float *in = x.pixels + p * x.c, *out = y.pixels + p * channels;
    if (channels == 1) {
      float sum = bias[0];
      for (int i = 0; i < x.c; i++)
        sum += in[i] * w[i];
      *out = sum;
      continue;
    }
    int c = 0;
    for (; c + 8 <= channels; c += 8) {
      v128_t lo = wasm_v128_load(bias + c), hi = wasm_v128_load(bias + c + 4);
      for (int i = 0; i < x.c; i++) {
        const v128_t v = wasm_f32x4_splat(in[i]);
        lo = wasm_f32x4_add(lo, wasm_f32x4_mul(v, wasm_v128_load(w + i * channels + c)));
        hi = wasm_f32x4_add(hi, wasm_f32x4_mul(v, wasm_v128_load(w + i * channels + c + 4)));
      }
      if (relu) {
        lo = wasm_f32x4_max(lo, wasm_f32x4_splat(0));
        hi = wasm_f32x4_max(hi, wasm_f32x4_splat(0));
      }
      wasm_v128_store(out + c, lo);
      wasm_v128_store(out + c + 4, hi);
    }
    if (c < channels) {
      v128_t sum = wasm_v128_load(bias + c);
      for (int i = 0; i < x.c; i++)
        sum = wasm_f32x4_add(
            sum, wasm_f32x4_mul(wasm_f32x4_splat(in[i]), wasm_v128_load(w + i * channels + c)));

      wasm_v128_store(out + c, sum);
    }
  }
  return y;
}
// Zero-padded stem (RGB channels in BGR order), depthwise convolution or pooling.
enum { CONV, MAX_POOL, AVG_POOL };
static Map spatial(Map x, int k, int step, int pool) {
  int first = x.c == 3;
  int c = first ? 24 : x.c;
  Map y = allocate(x.n / step, c);
  float *bias = 0, *w = pool ? 0 : filter(c, k * k * (first ? 3 : 1), &bias);
  for (int r = 0; r < y.n; r++)
    for (int s = 0; s < y.n; s++) {
      float *out = y.pixels + (r * y.n + s) * c;
      for (int i = 0; i < c; i++)
        out[i] = pool ? 0 : bias[i];
      for (int dy = 0; dy < k; dy++)
        for (int dx = 0; dx < k; dx++) {
          int a = r * step + dy - k / 2, b = s * step + dx - k / 2;
          if (a < 0 || a >= x.n || b < 0 || b >= x.n)
            continue;
          float *in = x.pixels + (a * x.n + b) * x.c;
          if (first) {
            for (int j = 0; j < 3; j++) {
              float *f = w + (j * k * k + dy * k + dx) * c;
              for (int i = 0; i < c; i += 4)
                wasm_v128_store(out + i, wasm_f32x4_add(wasm_v128_load(out + i),
                                                        wasm_f32x4_mul(wasm_f32x4_splat(in[j]),
                                                                       wasm_v128_load(f + i))));
            }
          } else if (pool == MAX_POOL) {
            for (int i = 0; i < c; i += 4)
              wasm_v128_store(out + i,
                              wasm_f32x4_max(wasm_v128_load(in + i), wasm_v128_load(out + i)));
          } else if (pool == AVG_POOL) {
            for (int i = 0; i < c; i++)
              out[i] += in[i] / 9;
          } else {
            float *f = w + (dy * k + dx) * c;
            for (int i = 0; i < c; i += 4)
              wasm_v128_store(out + i, wasm_f32x4_add(wasm_v128_load(out + i),
                                                      wasm_f32x4_mul(wasm_v128_load(in + i),
                                                                     wasm_v128_load(f + i))));
          }
        }
      if (first || k == 5)
        for (int i = 0; i < c; i++)
          out[i] = __builtin_fmaxf(0, out[i]);
    }
  return y;
}
static Map concat(Map a, Map b) {
  Map y = allocate(a.n, a.c + b.c);
  for (int i = 0; i < y.n * y.n; i++) {
    float *out = y.pixels + i * y.c;
    for (int j = 0; j < a.c; j++)
      out[j] = a.pixels[i * a.c + j];
    for (int j = 0; j < b.c; j++)
      out[a.c + j] = b.pixels[i * b.c + j];
  }
  return y;
}
// ShuffleNet V2: downsample, then split alternating channels before each block.
static Map stage(Map x, int repeat) {
  int c = x.c;
  Map a = point(spatial(x, 3, 2, CONV), c, 1);
  Map b = point(spatial(point(x, c, 1), 3, 2, CONV), c, 1);
  Map y = concat(a, b);
  for (int r = 1; r < repeat; r++) {
    for (int i = 0; i < a.n * a.n * c; i++) {
      a.pixels[i] = y.pixels[i * 2];
      b.pixels[i] = y.pixels[i * 2 + 1];
    }
    b = point(spatial(point(b, c, 1), 3, 1, CONV), c, 1);
    y = concat(a, b);
  }
  return y;
}
static Map branch(Map x, int n) {
  for (int i = 0; i < n; i++)
    x = spatial(x, 5, 1, CONV);
  return x;
}
EXPORT(run) float *run(void) {
  cursor = model;
  next_pixel = scratch;
  next_weight = weights;
  Map x = allocate(SIZE, 3);
  for (int i = 0; i < SIZE * SIZE; i++)
    for (int j = 0; j < 3; j++)
      x.pixels[3 * i + j] = rgba[4 * i + 2 - j] / 255.f;
  x = spatial(spatial(x, 3, 2, CONV), 3, 2, MAX_POOL);
  Map p1 = stage(x, 4), p2 = stage(p1, 8), p3 = stage(p2, 4);
  Map up = allocate(p2.n, p3.c);
  for (int i = 0; i < up.n; i++)
    for (int j = 0; j < up.n; j++)
      for (int k = 0; k < up.c; k++)
        up.pixels[(i * up.n + j) * up.c + k] = p3.pixels[((i / 2) * p3.n + j / 2) * up.c + k];
  // Merge the three scales and apply FastestDet spatial pyramid pooling.
  Map f = point(concat(concat(spatial(p1, 3, 2, AVG_POOL), p2), up), 96, 1);
  Map a = branch(f, 1), b = branch(f, 2), c = branch(f, 3);
  Map y = point(concat(concat(a, b), c), 96, 0);
  for (int i = 0; i < y.n * y.n * y.c; i++)
    y.pixels[i] = __builtin_fmaxf(0, y.pixels[i] + f.pixels[i]);
  y = point(y, 96, 1);
  // Raw 14x14 grid of objectness, four box parameters and 80 class logits.
  Map obj = point(branch(y, 1), 1, 0), box = point(branch(y, 1), 4, 0),
      cls = point(branch(y, 1), 80, 0);
  if (cursor != model + MODEL_SIZE)
    __builtin_trap();
  prepared = 1;
  return concat(concat(obj, box), cls).pixels;
}
