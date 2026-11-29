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

const packedTileLayout = `
struct PackedTile {
  vec4 vectorAndWeight;
  vec3 diagonal;
  vec3 crossTerms;
};

const PackedTile emptyTile = PackedTile(vec4(0.0), vec3(0.0), vec3(0.0));
`

const tileOutput = `
layout(location = 0) out uvec4 packedVector;
layout(location = 1) out uvec4 packedDiagonal;
layout(location = 2) out uvec4 packedCross;

void writeTile(PackedTile tile, float centerWeight) {
  // WebGL2 integer attachments preserve signed float bits without an extension.
  packedVector = floatBitsToUint(tile.vectorAndWeight);
  packedDiagonal = floatBitsToUint(vec4(tile.diagonal, tile.crossTerms.x));
  packedCross = floatBitsToUint(vec4(tile.crossTerms.yz, centerWeight, 0.0));
}
`

const tileInput = `
uniform highp usampler2D gridVector;
uniform highp usampler2D gridDiagonal;
uniform highp usampler2D gridCross;
uniform ivec4 gridBounds;

PackedTile readTile(ivec2 tile) {
  vec4 vectorAndWeight = uintBitsToFloat(texelFetch(gridVector, tile, 0));
  vec4 diagonal = uintBitsToFloat(texelFetch(gridDiagonal, tile, 0));
  vec2 crossTerms = uintBitsToFloat(texelFetch(gridCross, tile, 0).xy);
  return PackedTile(vectorAndWeight, diagonal.xyz, vec3(diagonal.w, crossTerms));
}

float readCenterWeight(ivec2 tile) {
  return uintBitsToFloat(texelFetch(gridCross, tile, 0).z);
}
`

const boxSum = `
uniform int boxRadius;

PackedTile sumTiles(ivec2 tile, int axis) {
  PackedTile sum = emptyTile;
  int start = max(tile[axis] - boxRadius, gridBounds[axis]);
  int end = min(tile[axis] + boxRadius + 1, gridBounds[axis + 2]);
  for (int i = start; i < end; ++i) {
    tile[axis] = i;
    PackedTile tap = readTile(tile);
    sum.vectorAndWeight += tap.vectorAndWeight;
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

export const momentsSource = `${header}${skinInput}${packedTileLayout}${tileOutput}
void main() {
  ivec2 size = textureSize(videoFrame, 0);
  ivec2 first = ivec2(gl_FragCoord.xy) * gridStep;
  ivec2 end = min(first + gridStep, size);
  vec3 rgbSum = vec3(0.0);
  float skinCount = 0.0;
  vec3 diagonalSum = vec3(0.0);
  vec3 crossSum = vec3(0.0);
  for (int y = first.y; y < end.y; ++y) {
    for (int x = first.x; x < end.x; ++x) {
      ivec2 pixel = ivec2(x, y);
      if (!isSkin(pixel, size))
        continue;
      vec3 rgb = texelFetch(videoFrame, pixel, 0).rgb - rgbMidpoint;
      rgbSum += rgb;
      skinCount += 1.0;
      diagonalSum += rgb * rgb;
      crossSum += rgb.rrg * rgb.gbb;
    }
  }
  writeTile(PackedTile(vec4(rgbSum, skinCount), diagonalSum, crossSum), 0.0);
}
`

export const horizontalBoxSource = `${header}${packedTileLayout}${tileInput}${tileOutput}${boxSum}
void main() {
  ivec2 tile = ivec2(gl_FragCoord.xy);
  float centerWeight = uintBitsToFloat(texelFetch(gridVector, tile, 0).a);
  writeTile(sumTiles(tile, 0), centerWeight);
}
`

export const verticalSupportAverageSource = `${header}${packedTileLayout}${tileInput}${tileOutput}${boxSum}
void main() {
  ivec2 tile = ivec2(gl_FragCoord.xy);
  float centerSupport = readCenterWeight(tile);
  if (centerSupport == 0.0) {
    writeTile(emptyTile, 0.0);
    return;
  }
  PackedTile sum = sumTiles(tile, 1);
  float supportPremultiplyScale = centerSupport / sum.vectorAndWeight.a;
  writeTile(
    PackedTile(
      vec4(supportPremultiplyScale * sum.vectorAndWeight.rgb, centerSupport),
      supportPremultiplyScale * sum.diagonal,
      supportPremultiplyScale * sum.crossTerms
    ),
    0.0
  );
}
`

export const fitSource = `${header}${packedTileLayout}${tileInput}${tileOutput}${boxSum}${symmetricMatrix}
const float epsilon = 0.0024;

void main() {
  ivec2 tile = ivec2(gl_FragCoord.xy);
  float centerSupport = readCenterWeight(tile);
  if (centerSupport == 0.0) {
    writeTile(emptyTile, 0.0);
    return;
  }
  PackedTile moments = sumTiles(tile, 1);
  float inverseCount = 1.0 / moments.vectorAndWeight.a;
  vec3 mean = moments.vectorAndWeight.rgb * inverseCount;
  vec3 diagonal = moments.diagonal * inverseCount - mean * mean;
  vec3 crossTerms = moments.crossTerms * inverseCount - mean.rrg * mean.gbb;
  mat3 shrink = epsilon * inverse(symmetricMatrix(diagonal + epsilon, crossTerms));
  vec3 intercept = shrink * mean;
  writeTile(
    PackedTile(
      vec4(centerSupport * intercept, centerSupport),
      centerSupport * vec3(shrink[0][0], shrink[1][1], shrink[2][2]),
      centerSupport * vec3(shrink[0][1], shrink[0][2], shrink[1][2])
    ),
    0.0
  );
}
`

export const guidedCompositeShader = `${skinInput}${packedTileLayout}${tileInput}${symmetricMatrix}
uniform float strength;

PackedTile mixTiles(PackedTile left, PackedTile right, float fraction) {
  return PackedTile(
    mix(left.vectorAndWeight, right.vectorAndWeight, fraction),
    mix(left.diagonal, right.diagonal, fraction),
    mix(left.crossTerms, right.crossTerms, fraction)
  );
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
  PackedTile top = mixTiles(readTile(low), readTile(ivec2(high.x, low.y)), fraction.x);
  PackedTile bottom = mixTiles(readTile(ivec2(low.x, high.y)), readTile(high), fraction.x);
  PackedTile fit = mixTiles(top, bottom, fraction.y);
  float supportWeight = fit.vectorAndWeight.a;
  if (supportWeight == 0.0)
    discard;

  vec3 rgb = texelFetch(videoFrame, pixel, 0).rgb;
  mat3 shrink = symmetricMatrix(fit.diagonal, fit.crossTerms);
  vec3 delta = (fit.vectorAndWeight.rgb - shrink * (rgb - rgbMidpoint)) / supportWeight;
  return clamp(rgb + strength * delta, 0.0, 1.0);
}
`
