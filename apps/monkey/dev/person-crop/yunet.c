// Fixed inference graph for OpenCV Zoo YuNet (2023mar). See LICENSE-yunet.md.
#include <wasm_simd128.h>

#define EXPORT(name) __attribute__((export_name(#name)))
#define SIZE 224
#define MODEL_SIZE 232589
#define SLOTS (28 * 28 + 14 * 14 + 7 * 7)

typedef struct {
  int size, channels;
  float *pixels;
} Map;

static unsigned char model[MODEL_SIZE], rgba[SIZE * SIZE * 4];
static float weights[50854], scratch[2179324], prediction[SLOTS * 6];
static float *next_weight, *next_pixel;
static int layer, prepared;

EXPORT(binary) unsigned char *binary(void) { return model; }
EXPORT(input) unsigned char *input(void) { return rgba; }

// Byte offsets of the float32 weight and bias tensors in the pinned ONNX file,
// in convolution order. Classification, box and objectness heads are used.
static const int offsets[][2] = {
  {12238, 13979}, // 420
  {44199, 44083}, // backbone.model0.conv2.conv1
  {14064, 14653}, // 423
  {45381, 45265}, // backbone.model1.conv1.conv1
  {14738, 15327}, // 426
  {46629, 46449}, // backbone.model1.conv2.conv1
  {15412, 16579}, // 429
  {48901, 48721}, // backbone.model2.conv1.conv1
  {16728, 17895}, // 432
  {53349, 53041}, // backbone.model2.conv2.conv1
  {18044, 20363}, // 435
  {61895, 61585}, // backbone.model3.conv1.conv1
  {20640, 22959}, // 438
  {78633, 78323}, // backbone.model3.conv2.conv1
  {23236, 25555}, // 441
  {95371, 95061}, // backbone.model4.conv1.conv1
  {25832, 28151}, // 444
  {112109, 111799}, // backbone.model4.conv2.conv1
  {28428, 30747}, // 447
  {128847, 128537}, // backbone.model5.conv1.conv1
  {31024, 33343}, // 450
  {145585, 145275}, // backbone.model5.conv2.conv1
  {33620, 35939}, // 453
  {212737, 212428}, // neck.lateral_convs.2.conv1
  {36216, 38535}, // 456
  {196001, 195692}, // neck.lateral_convs.1.conv1
  {38812, 41131}, // 459
  {179265, 178956}, // neck.lateral_convs.0.conv1
  {41408, 43727}, // 462
  {166327, 166265}, // bbox_head.multi_level_cls.0.conv1
  {166691, 166631}, // bbox_head.multi_level_cls.0.conv2
  {166837, 166775}, // bbox_head.multi_level_cls.1.conv1
  {167201, 167141}, // bbox_head.multi_level_cls.1.conv2
  {167347, 167285}, // bbox_head.multi_level_cls.2.conv1
  {167711, 167651}, // bbox_head.multi_level_cls.2.conv2
  {162093, 162018}, // bbox_head.multi_level_bbox.0.conv1
  {163241, 163166}, // bbox_head.multi_level_bbox.0.conv2
  {163509, 163434}, // bbox_head.multi_level_bbox.1.conv1
  {164657, 164582}, // bbox_head.multi_level_bbox.1.conv2
  {164925, 164850}, // bbox_head.multi_level_bbox.2.conv1
  {166073, 165998}, // bbox_head.multi_level_bbox.2.conv2
  {177493, 177431}, // bbox_head.multi_level_obj.0.conv1
  {177857, 177797}, // bbox_head.multi_level_obj.0.conv2
  {178003, 177941}, // bbox_head.multi_level_obj.1.conv1
  {178367, 178307}, // bbox_head.multi_level_obj.1.conv2
  {178513, 178451}, // bbox_head.multi_level_obj.2.conv1
  {178877, 178817}, // bbox_head.multi_level_obj.2.conv2
};

static Map allocate(int size, int channels) {
  float *pixels = next_pixel;
  next_pixel += size * size * channels;
  if (next_pixel > scratch + sizeof(scratch) / sizeof(float))
    __builtin_trap();
  return (Map){size, channels, pixels};
}

static float read_float(int offset) {
  float value;
  __builtin_memcpy(&value, model + offset, sizeof(value));
  return value;
}

// Copy the bias and transpose the kernel from output-major ONNX order once.
// The inner loop can then compute four output channels together.
static const float *filter(int channels, int inputs) {
  if (layer >= sizeof(offsets) / sizeof(offsets[0]))
    __builtin_trap();
  const int *offset = offsets[layer++];
  const int stride = channels * (inputs + 1);
  float *result = next_weight;
  next_weight += stride;
  if (next_weight > weights + sizeof(weights) / sizeof(float))
    __builtin_trap();
  if (!prepared) {
    for (int out = 0; out < channels; out++) {
      result[out] = read_float(offset[1] + out * 4);
      for (int in = 0; in < inputs; in++)
        result[(in + 1) * channels + out] = read_float(offset[0] + (out * inputs + in) * 4);
    }
  }
  return result;
}

static Map pointwise(Map x, int channels) {
  Map y = allocate(x.size, channels);
  const float *bias = filter(channels, x.channels), *w = bias + channels;
  for (int p = 0; p < y.size * y.size; p++) {
    const float *in = x.pixels + p * x.channels;
    float *out = y.pixels + p * channels;
    if (channels == 1) {
      float sum = *bias;
      for (int i = 0; i < x.channels; i++)
        sum += in[i] * w[i];
      *out = sum;
    } else {
      for (int c = 0; c < channels; c += 4) {
        v128_t sum = wasm_v128_load(bias + c);
        for (int i = 0; i < x.channels; i++) {
          v128_t weight = wasm_v128_load(w + i * channels + c);
          sum = wasm_f32x4_add(sum, wasm_f32x4_mul(wasm_f32x4_splat(in[i]), weight));
        }
        wasm_v128_store(out + c, sum);
      }
    }
  }
  return y;
}

// The first convolution uses full 3x3 filters on BGR input. All later 3x3
// filters are depthwise, including the single-channel confidence heads.
static Map spatial(Map x, int stem) {
  int step = stem ? 2 : 1;
  int channels = stem ? 16 : x.channels;
  Map y = allocate(x.size / step, channels);
  const float *bias = filter(channels, stem ? 27 : 9), *w = bias + channels;
  for (int r = 0; r < y.size; r++) {
    for (int c = 0; c < y.size; c++) {
      float *out = y.pixels + (r * y.size + c) * channels;
      for (int i = 0; i < channels; i++)
        out[i] = bias[i];
      for (int dy = 0; dy < 3; dy++) {
        int iy = r * step + dy - 1;
        if (iy < 0 || iy >= x.size)
          continue;
        for (int dx = 0; dx < 3; dx++) {
          int ix = c * step + dx - 1;
          if (ix < 0 || ix >= x.size)
            continue;
          const float *in = x.pixels + (iy * x.size + ix) * x.channels;
          int k = dy * 3 + dx;
          if (stem) {
            for (int j = 0; j < 3; j++) {
              const float *kernel = w + (j * 9 + k) * channels;
              v128_t pixel = wasm_f32x4_splat(in[j]);
              for (int i = 0; i < channels; i += 4) {
                v128_t value = wasm_f32x4_mul(pixel, wasm_v128_load(kernel + i));
                wasm_v128_store(out + i, wasm_f32x4_add(wasm_v128_load(out + i), value));
              }
            }
          } else if (channels == 1) {
            *out += *in * w[k];
          } else {
            const float *kernel = w + k * channels;
            for (int i = 0; i < channels; i += 4) {
              v128_t value = wasm_f32x4_mul(wasm_v128_load(in + i), wasm_v128_load(kernel + i));
              wasm_v128_store(out + i, wasm_f32x4_add(wasm_v128_load(out + i), value));
            }
          }
        }
      }
    }
  }
  return y;
}

static Map relu(Map map) {
  int n = map.size * map.size * map.channels;
  for (int i = 0; i < n; i += 4) {
    v128_t value = wasm_v128_load(map.pixels + i);
    wasm_v128_store(map.pixels + i, wasm_f32x4_max(value, wasm_f32x4_splat(0)));
  }
  return map;
}

static Map block(Map x, int channels) { return relu(spatial(pointwise(x, channels), 0)); }

static Map pool(Map x) {
  Map y = allocate(x.size / 2, x.channels);
  for (int r = 0; r < y.size; r++) {
    for (int c = 0; c < y.size; c++) {
      const float *top = x.pixels + (r * 2 * x.size + c * 2) * x.channels;
      const float *bottom = top + x.size * x.channels;
      float *out = y.pixels + (r * y.size + c) * x.channels;
      for (int i = 0; i < y.channels; i += 4) {
        v128_t a = wasm_f32x4_max(wasm_v128_load(top + i), wasm_v128_load(top + x.channels + i));
        v128_t b = wasm_f32x4_max(wasm_v128_load(bottom + i), wasm_v128_load(bottom + x.channels + i));
        wasm_v128_store(out + i, wasm_f32x4_max(a, b));
      }
    }
  }
  return y;
}

// Nearest-neighbor upsampling plus the matching lateral feature map.
static Map merge(Map lateral, Map coarse) {
  for (int r = 0; r < lateral.size; r++) {
    for (int c = 0; c < lateral.size; c++) {
      float *out = lateral.pixels + (r * lateral.size + c) * lateral.channels;
      const float *in = coarse.pixels + (r / 2 * coarse.size + c / 2) * coarse.channels;
      for (int i = 0; i < lateral.channels; i += 4)
        wasm_v128_store(out + i, wasm_f32x4_add(wasm_v128_load(out + i), wasm_v128_load(in + i)));
    }
  }
  return lateral;
}

EXPORT(run) float *run(void) {
  next_pixel = scratch;
  next_weight = weights;
  layer = 0;
  Map x = allocate(SIZE, 3);
  for (int i = 0; i < SIZE * SIZE; i++)
    for (int c = 0; c < 3; c++)
      x.pixels[i * 3 + c] = rgba[i * 4 + 2 - c];

  x = pool(block(relu(spatial(x, 1)), 16));
  x = block(block(x, 16), 32);
  x = pool(block(block(x, 32), 64));
  Map p8 = block(block(x, 64), 64);
  Map p16 = block(block(pool(p8), 64), 64);
  Map p32 = block(block(pool(p16), 64), 64);

  p32 = block(p32, 64);
  p16 = block(merge(p16, p32), 64);
  p8 = block(merge(p8, p16), 64);

  Map features[] = {p8, p16, p32};
  Map cls[3], box[3], obj[3];
  for (int i = 0; i < 3; i++)
    cls[i] = spatial(pointwise(features[i], 1), 0);
  for (int i = 0; i < 3; i++)
    box[i] = spatial(pointwise(features[i], 4), 0);
  for (int i = 0; i < 3; i++)
    obj[i] = spatial(pointwise(features[i], 1), 0);

  float *row = prediction;
  for (int i = 0; i < 3; i++) {
    for (int p = 0; p < features[i].size * features[i].size; p++, row += 6) {
      row[0] = cls[i].pixels[p];
      row[1] = obj[i].pixels[p];
      for (int c = 0; c < 4; c++)
        row[c + 2] = box[i].pixels[p * 4 + c];
    }
  }
  prepared = 1;
  return prediction;
}
