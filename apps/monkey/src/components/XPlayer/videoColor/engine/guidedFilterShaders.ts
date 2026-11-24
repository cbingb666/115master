const header = `#version 300 es
precision highp float;
precision highp int;
`

const skinInput = `
uniform highp sampler2D videoFrame;
uniform highp sampler2D skinMask;
uniform int gridStep;
const float rgbMidpoint = 0.5;

bool isSkin(ivec2 pixel, ivec2 size) {
  return texture(skinMask, (vec2(pixel) + 0.5) / vec2(size)).a > 0.0;
}
`

const tileLayout = `
// The same layout holds RGB moments or a symmetric fit and its intercept.
struct Tile {
  vec4 rgbAndCount;
  vec3 diagonal;
  vec3 crossTerms;
};

const Tile emptyTile = Tile(vec4(0.0), vec3(0.0), vec3(0.0));
`

const tileOutput = `
layout(location = 0) out uvec4 packedRgb;
layout(location = 1) out uvec4 packedDiagonal;
layout(location = 2) out uvec4 packedCross;

void writeTile(Tile tile, float centerCount) {
  // WebGL2 integer attachments preserve signed float bits without an extension.
  packedRgb = floatBitsToUint(tile.rgbAndCount);
  packedDiagonal = floatBitsToUint(vec4(tile.diagonal, tile.crossTerms.x));
  packedCross = floatBitsToUint(vec4(tile.crossTerms.yz, centerCount, 0.0));
}
`

const tileInput = `
uniform highp usampler2D gridRgb;
uniform highp usampler2D gridDiagonal;
uniform highp usampler2D gridCross;
uniform ivec4 gridBounds;

Tile readTile(ivec2 tile) {
  vec4 rgbAndCount = uintBitsToFloat(texelFetch(gridRgb, tile, 0));
  vec4 diagonal = uintBitsToFloat(texelFetch(gridDiagonal, tile, 0));
  vec2 crossTerms = uintBitsToFloat(texelFetch(gridCross, tile, 0).xy);
  return Tile(rgbAndCount, diagonal.xyz, vec3(diagonal.w, crossTerms));
}

float readCenterCount(ivec2 tile) {
  return uintBitsToFloat(texelFetch(gridCross, tile, 0).z);
}
`

const boxSum = `
uniform int boxRadius;

Tile sumTiles(ivec2 tile, int axis) {
  Tile sum = emptyTile;
  int start = max(tile[axis] - boxRadius, gridBounds[axis]);
  int end = min(tile[axis] + boxRadius + 1, gridBounds[axis + 2]);
  for (int i = start; i < end; ++i) {
    tile[axis] = i;
    Tile tap = readTile(tile);
    sum.rgbAndCount += tap.rgbAndCount;
    sum.diagonal += tap.diagonal;
    sum.crossTerms += tap.crossTerms;
  }
  return sum;
}
`

const symmetricMatrix = `
mat3 symmetricMatrix(vec3 diagonal, vec3 crossTerms) {
  return mat3(diagonal.x, crossTerms.x, crossTerms.y,
    crossTerms.x, diagonal.y, crossTerms.z,
    crossTerms.y, crossTerms.z, diagonal.z);
}
`

export const momentsSource = `${header}${skinInput}${tileLayout}${tileOutput}
void main() {
  ivec2 size = textureSize(videoFrame, 0);
  ivec2 first = ivec2(gl_FragCoord.xy) * gridStep;
  ivec2 end = min(first + gridStep, size);
  Tile moments = emptyTile;
  for (int y = first.y; y < end.y; ++y) {
    for (int x = first.x; x < end.x; ++x) {
      ivec2 pixel = ivec2(x, y);
      if (!isSkin(pixel, size))
        continue;
      vec3 rgb = texelFetch(videoFrame, pixel, 0).rgb - rgbMidpoint;
      moments.rgbAndCount += vec4(rgb, 1.0);
      moments.diagonal += rgb * rgb;
      moments.crossTerms += rgb.rrg * rgb.gbb;
    }
  }
  writeTile(moments, 0.0);
}
`

export const boxSource = `${header}${tileLayout}${tileInput}${tileOutput}${boxSum}
uniform bool averageCoefficients;

void main() {
  ivec2 tile = ivec2(gl_FragCoord.xy);
  if (averageCoefficients) {
    float count = readCenterCount(tile);
    if (count == 0.0) {
      writeTile(emptyTile, 0.0);
      return;
    }
    Tile sum = sumTiles(tile, 1);
    // Premultiply the local mean by mask support for bilinear reconstruction.
    float scale = count / sum.rgbAndCount.a;
    writeTile(Tile(vec4(scale * sum.rgbAndCount.rgb, count),
      scale * sum.diagonal, scale * sum.crossTerms), 0.0);
    return;
  }
  float count = uintBitsToFloat(texelFetch(gridRgb, tile, 0).a);
  writeTile(sumTiles(tile, 0), count);
}
`

export const fitSource = `${header}${tileLayout}${tileInput}${tileOutput}${boxSum}${symmetricMatrix}
const float epsilon = 0.0024;

void main() {
  ivec2 tile = ivec2(gl_FragCoord.xy);
  float count = readCenterCount(tile);
  if (count == 0.0) {
    writeTile(emptyTile, 0.0);
    return;
  }
  Tile moments = sumTiles(tile, 1);
  float inverseCount = 1.0 / moments.rgbAndCount.a;
  vec3 mean = moments.rgbAndCount.rgb * inverseCount;
  vec3 diagonal = moments.diagonal * inverseCount - mean * mean;
  vec3 crossTerms = moments.crossTerms * inverseCount - mean.rrg * mean.gbb;
  // For RGB self-guidance the correction is D(mean - RGB), with D = epsilon (cov + epsilon I)^-1.
  mat3 shrink = epsilon * inverse(symmetricMatrix(diagonal + epsilon, crossTerms));
  vec3 intercept = shrink * mean;
  writeTile(Tile(vec4(count * intercept, count),
    count * vec3(shrink[0][0], shrink[1][1], shrink[2][2]),
    count * vec3(shrink[0][1], shrink[0][2], shrink[1][2])), 0.0);
}
`

export const guidedCompositeShader = `${skinInput}${tileLayout}${tileInput}${symmetricMatrix}
uniform float strength;

Tile mixTiles(Tile left, Tile right, float fraction) {
  return Tile(mix(left.rgbAndCount, right.rgbAndCount, fraction),
    mix(left.diagonal, right.diagonal, fraction),
    mix(left.crossTerms, right.crossTerms, fraction));
}

vec3 smoothSkin() {
  ivec2 size = textureSize(videoFrame, 0);
  ivec2 pixel = ivec2(gl_FragCoord.x, float(size.y) - gl_FragCoord.y);
  if (!isSkin(pixel, size))
    discard;

  vec2 coordinate = (vec2(pixel) + 0.5) / float(gridStep) - 0.5;
  ivec2 first = ivec2(floor(coordinate));
  ivec2 low = clamp(first, gridBounds.xy, gridBounds.zw - 1);
  ivec2 high = clamp(first + 1, gridBounds.xy, gridBounds.zw - 1);
  vec2 fraction = fract(coordinate);
  Tile top = mixTiles(readTile(low), readTile(ivec2(high.x, low.y)), fraction.x);
  Tile bottom = mixTiles(readTile(ivec2(low.x, high.y)), readTile(high), fraction.x);
  Tile fit = mixTiles(top, bottom, fraction.y);
  if (fit.rgbAndCount.a == 0.0)
    discard;

  vec3 rgb = texelFetch(videoFrame, pixel, 0).rgb;
  mat3 shrink = symmetricMatrix(fit.diagonal, fit.crossTerms);
  vec3 delta = (fit.rgbAndCount.rgb - shrink * (rgb - rgbMidpoint)) / fit.rgbAndCount.a;
  return clamp(rgb + strength * delta, 0.0, 1.0);
}
`
