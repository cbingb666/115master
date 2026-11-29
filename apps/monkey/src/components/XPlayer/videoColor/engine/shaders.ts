import { guidedCompositeShader } from './guidedFilterShaders'

export const vertexSource = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`

const fragmentHeader = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
out vec4 color;
`

const inputTransferShader = `
uniform bool matchMacVideoOverlay;

vec3 safePow(vec3 base, vec3 expVal) {
  // GLSL pow(0.0, y) is undefined and yields NaN on several GPU drivers.
  return mix(vec3(0.0), pow(max(base, vec3(1e-10)), expVal), greaterThan(base, vec3(0.0)));
}

float safePowScalar(float base, float expVal) {
  return base > 0.0 ? pow(max(base, 1e-10), expVal) : 0.0;
}

vec3 srgbToLinear(vec3 srgb) {
  vec3 safeSrgb = max(srgb, vec3(0.0));
  return mix(
    safePow((safeSrgb + 0.055) / 1.055, vec3(2.4)),
    safeSrgb / 12.92,
    lessThanEqual(safeSrgb, vec3(0.04045))
  );
}

float srgbToLinearScalar(float srgb) {
  float safeSrgb = max(srgb, 0.0);
  return safeSrgb <= 0.04045
    ? safeSrgb / 12.92
    : safePowScalar((safeSrgb + 0.055) / 1.055, 2.4);
}

vec3 linearToSrgb(vec3 linearRgb) {
  vec3 safeLinear = max(linearRgb, vec3(0.0));
  return mix(
    1.055 * safePow(safeLinear, vec3(1.0 / 2.4)) - 0.055,
    12.92 * safeLinear,
    lessThanEqual(safeLinear, vec3(0.0031308))
  );
}

float linearToSrgbScalar(float linearVal) {
  float safeLinear = max(linearVal, 0.0);
  return safeLinear <= 0.0031308
    ? 12.92 * safeLinear
    : 1.055 * safePowScalar(safeLinear, 1.0 / 2.4) - 0.055;
}

vec3 displayVideoColor(vec3 rgb) {
  if (!matchMacVideoOverlay)
    return rgb;
  // CoreVideo displays Rec.709 video overlays with a 1.961 transfer exponent.
  return linearToSrgb(safePow(rgb, vec3(1.961)));
}

vec3 inputToLinear(vec3 rawRgb) {
  return matchMacVideoOverlay
    ? safePow(rawRgb, vec3(1.961))
    : srgbToLinear(rawRgb);
}
`

const skinIlluminantShader = `
const float ILLUMINANT_LOG_GAIN_LIMIT = 0.9;
const float ILLUMINANT_LOG_GAIN_STEPS = 127.0 / ILLUMINANT_LOG_GAIN_LIMIT;
const float ILLUMINANT_ZERO_CODE = 128.0;

float chromaSpan(vec3 c) {
  return max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
}

float brightSkinWeight(vec3 c, float span) {
  // Warm neutral references tend to have evenly spaced RGB channels.
  float redBias = (c.r - c.g) - (c.g - c.b);
  return smoothstep(0.09, 0.14, span) * smoothstep(0.005, 0.015, redBias) * smoothstep(0.0, 0.04, c.r - c.g);
}
`

export const illuminantSource = `${fragmentHeader}${inputTransferShader}${skinIlluminantShader}
uniform highp sampler2D videoFrame;

void main() {
  ivec2 size = textureSize(videoFrame, 0);
  ivec2 grid = min(ivec2(24, 16), size);
  float totalWeight = 0.0;
  vec2 sum = vec2(0.0);
  float sumSquares = 0.0;
  for (int y = 0; y < grid.y; ++y) {
    for (int x = 0; x < grid.x; ++x) {
      // Stagger the sample within each cell so thin repeating details
      // cannot line up with every sample in a row or column.
      ivec2 stratum = ivec2((7 * y + 3 * x) % grid.y, (11 * x + 5 * y) % grid.x);
      vec2 offset = (vec2(stratum) + 0.5) / vec2(grid.yx);
      ivec2 pixel = ivec2((vec2(x, y) + offset) * vec2(size) / vec2(grid));
      vec3 raw = texelFetch(videoFrame, pixel, 0).rgb;
      vec3 display = displayVideoColor(raw);
      float peak = max(display.r, max(display.g, display.b));
      float weight = smoothstep(0.73, 0.83, display.g) * (1.0 - smoothstep(0.96, 0.993, peak));
      if (weight == 0.0)
        continue;
      vec3 linear = inputToLinear(raw);
      vec2 logGain = log2(max(linear.g, 1e-6) / max(linear.rb, vec2(1e-6)));
      float castStops = max(abs(logGain.x), abs(logGain.y));
      weight *= (1.0 - smoothstep(0.65, ILLUMINANT_LOG_GAIN_LIMIT, castStops))
        * (1.0 - brightSkinWeight(display, chromaSpan(display)));
      totalWeight += weight;
      sum += weight * logGain;
      sumSquares += weight * dot(logGain, logGain);
    }
  }

  float divisor = max(totalWeight, 1e-6);
  vec2 mean = sum / divisor;
  // Disagreeing reference pixels can cancel in the mean, so check their spread too.
  float deviation = sqrt(max(0.0, sumSquares / divisor - dot(mean, mean)));
  float castStops = max(abs(mean.x), abs(mean.y));
  // Tiny frames still require several reference pixels to establish a cast.
  float referenceCoverage = totalWeight / float(max(96, grid.x * grid.y));
  // A strong mean cast can support more variation among the reference pixels.
  float deviationAllowance = 0.10 * smoothstep(0.10, 0.45, castStops);
  float confidence = smoothstep(0.03125, 0.125, referenceCoverage)
    * (1.0 - smoothstep(0.06, 0.26, deviation - deviationAllowance))
    * smoothstep(0.015, 0.065, castStops)
    * (1.0 - smoothstep(0.65, 0.88, castStops));

  // Byte 128 decodes to exact zero stops in the RGBA8 target.
  vec2 logGain = confidence > 0.0 ? mean : vec2(0.0);
  vec2 encoded = round(clamp(logGain, -ILLUMINANT_LOG_GAIN_LIMIT, ILLUMINANT_LOG_GAIN_LIMIT)
    * ILLUMINANT_LOG_GAIN_STEPS) + ILLUMINANT_ZERO_CODE;
  color = vec4(encoded / 255.0, confidence, 1.0);
}`

const postColorShader = `${inputTransferShader}${skinIlluminantShader}
uniform bool uHasPointGrade;
uniform bool uHasLinearGrade;
uniform bool uHasWhiteBalance;
uniform mat3 uWhiteBalanceMatrix;
uniform float uExposureScale;
uniform float uContrastSlope;
uniform float uHighlightsEv;
uniform float uShadowsEv;
uniform float uSaturation;
uniform float uSkinWhiteningAmount;
uniform bool uHasSkinIlluminant;
uniform highp sampler2D skinIlluminant;

const vec3 LINEAR_LUMA_709 = vec3(0.21263901, 0.71516868, 0.07219231);
const vec3 DISPLAY_LUMA_709 = vec3(0.2126, 0.7152, 0.0722);
const float CONTRAST_PIVOT_PERCEPTUAL = 0.4613561295;
const float SHADOW_MASK_UPPER = 0.55;
const float HIGHLIGHT_MASK_LOWER = 0.45;

vec3 clampLinearShadows(vec3 linearRgb) {
  float minChannel = min(linearRgb.r, min(linearRgb.g, linearRgb.b));
  if (minChannel >= 0.0)
    return linearRgb;
  float luma = dot(LINEAR_LUMA_709, linearRgb);
  if (luma <= 0.0)
    return vec3(0.0);
  float scale = luma / (luma - minChannel);
  return max(vec3(luma) + (linearRgb - vec3(luma)) * scale, vec3(0.0));
}

vec3 protectLinearGamut(vec3 linearRgb) {
  float minChannel = min(linearRgb.r, min(linearRgb.g, linearRgb.b));
  float maxChannel = max(linearRgb.r, max(linearRgb.g, linearRgb.b));
  if (minChannel >= 0.0 && maxChannel <= 1.0)
    return linearRgb;
  float luma = dot(LINEAR_LUMA_709, linearRgb);
  if (luma <= 0.0)
    return vec3(0.0);
  if (luma >= 1.0)
    return vec3(1.0);
  float shadowScale = minChannel < 0.0 ? luma / (luma - minChannel) : 1.0;
  float highlightScale = maxChannel > 1.0 ? (1.0 - luma) / (maxChannel - luma) : 1.0;
  float scale = min(shadowScale, highlightScale);
  return clamp(vec3(luma) + (linearRgb - vec3(luma)) * scale, 0.0, 1.0);
}

vec3 applyContrast(vec3 linearRgb, float slope) {
  float luma = dot(LINEAR_LUMA_709, linearRgb);
  if (luma <= 1e-6)
    return linearRgb / slope;
  if (luma >= 1.0) {
    float outLuma = 1.0 + (luma - 1.0) / slope;
    return linearRgb * (outLuma / luma);
  }
  float perceptual = linearToSrgbScalar(luma);
  float outPerceptual;
  if (perceptual < CONTRAST_PIVOT_PERCEPTUAL) {
    float normalized = perceptual / CONTRAST_PIVOT_PERCEPTUAL;
    outPerceptual = CONTRAST_PIVOT_PERCEPTUAL * (normalized / (slope + (1.0 - slope) * normalized));
  } else {
    float inverted = (1.0 - perceptual) / (1.0 - CONTRAST_PIVOT_PERCEPTUAL);
    outPerceptual = 1.0 - (1.0 - CONTRAST_PIVOT_PERCEPTUAL) * (inverted / (slope + (1.0 - slope) * inverted));
  }
  float outLuma = srgbToLinearScalar(outPerceptual);
  return linearRgb * (outLuma / luma);
}

vec3 applyToneZones(vec3 linearRgb, float highlightsEv, float shadowsEv) {
  float luma = max(dot(LINEAR_LUMA_709, linearRgb), 0.0);
  float perceptual = clamp(linearToSrgbScalar(luma), 0.0, 1.0);
  float shadowWeight = 1.0 - smoothstep(0.0, SHADOW_MASK_UPPER, perceptual);
  float highlightWeight = smoothstep(HIGHLIGHT_MASK_LOWER, 1.0, perceptual);
  return linearRgb * exp2(shadowsEv * shadowWeight + highlightsEv * highlightWeight);
}

float skinChromaWeight(vec3 c) {
  float y = dot(c, DISPLAY_LUMA_709);
  vec2 cbcr = vec2((c.b - y) / 1.8556, (c.r - y) / 1.5748);
  float along = (cbcr.y - cbcr.x) * (255.0 * 0.7071067811865476);
  float across = (cbcr.y + cbcr.x) * (255.0 * 0.7071067811865476);
  vec2 ellipse = vec2((along - 27.0) / 26.0, (across - 4.0) / 20.0);
  return 1.0 - smoothstep(0.0, 1.0, length(ellipse));
}

float skinWhiteningWeight(vec3 rawRgb) {
  vec3 source = displayVideoColor(rawRgb);
  float span = chromaSpan(source);
  if (span <= 0.024 || span >= 0.62)
    return 0.0;

  float weight = skinChromaWeight(source) * smoothstep(0.03, 0.11, span);
  float bright = smoothstep(0.76, 0.83, source.g);
  float brightSkin = brightSkinWeight(source, span);
  vec3 estimate = uHasSkinIlluminant ? texelFetch(skinIlluminant, ivec2(0), 0).rgb : vec3(0.0);
  float confidence = estimate.b * (1.0 - bright * brightSkin);
  float warmSpan = span;
  if (confidence > 0.0) {
    vec2 logGain = (round(estimate.rg * 255.0) - ILLUMINANT_ZERO_CODE) / ILLUMINANT_LOG_GAIN_STEPS;
    vec2 gain = exp2(logGain);
    vec3 adapted = linearToSrgb(inputToLinear(rawRgb) * vec3(gain.x, 1.0, gain.y));
    float adaptedSpan = chromaSpan(adapted);
    float adaptedWeight = skinChromaWeight(adapted) * smoothstep(0.024, 0.075, span);
    weight = mix(weight, adaptedWeight, 0.8 * confidence);
    weight *= mix(1.0, smoothstep(0.035, 0.095, adaptedSpan), confidence);
    warmSpan = mix(span, max(span, adaptedSpan), smoothstep(0.15, 0.5, confidence));
  }
  float brightReference = bright * (1.0 - max(brightSkin, smoothstep(0.19, 0.26, span)));
  float saturationProtection = 1.0 - smoothstep(0.42, 0.62, span);
  float sourceLuma = dot(source, DISPLAY_LUMA_709);
  // Warm midtones with substantial chroma can be wood or skin.
  float warmMidtone = smoothstep(0.20, 0.30, warmSpan) * (1.0 - smoothstep(0.53, 0.66, sourceLuma));
  return weight * (1.0 - brightReference) * saturationProtection
    * smoothstep(0.07, 0.43, sourceLuma) * (1.0 - 0.45 * warmMidtone);
}

vec3 applySkinWhitening(vec3 displaySrgb, vec3 sourceRgb, float amount) {
  vec3 c = clamp(displaySrgb, 0.0, 1.0);
  float y = dot(c, DISPLAY_LUMA_709);
  float gain = 0.22 + 0.14 * amount * amount * smoothstep(0.22, 0.48, y);
  float requestedLift = amount * skinWhiteningWeight(sourceRgb) * gain * y * (1.0 - y);
  float headroom = 1.0 - max(c.r, max(c.g, c.b));
  // Equal increments preserve Cb/Cr. Leave one full code value below clipping.
  float lift = min(requestedLift * headroom / (headroom + 0.12), max(0.0, headroom - 1.0 / 255.0));
  return c + vec3(lift);
}

vec3 applyPostColor(vec3 rawRgb, vec3 sourceRgb) {
  if (!uHasPointGrade)
    return displayVideoColor(rawRgb);

  vec3 rgb;
  if (uHasLinearGrade) {
    vec3 linearRgb = inputToLinear(rawRgb);

    if (uHasWhiteBalance)
      linearRgb = clampLinearShadows(uWhiteBalanceMatrix * linearRgb);

    if (uExposureScale != 1.0)
      linearRgb *= uExposureScale;

    if (uContrastSlope != 1.0)
      linearRgb = applyContrast(linearRgb, uContrastSlope);

    if (uHighlightsEv != 0.0 || uShadowsEv != 0.0)
      linearRgb = applyToneZones(linearRgb, uHighlightsEv, uShadowsEv);

    if (uSaturation != 1.0) {
      float luma = dot(LINEAR_LUMA_709, linearRgb);
      linearRgb = mix(vec3(luma), linearRgb, uSaturation);
    }

    rgb = linearToSrgb(protectLinearGamut(linearRgb));
  } else {
    rgb = displayVideoColor(rawRgb);
  }

  if (uSkinWhiteningAmount > 0.0)
    rgb = applySkinWhitening(rgb, sourceRgb, uSkinWhiteningAmount);

  return clamp(rgb, 0.0, 1.0);
}
`

export const presentationSource = `${fragmentHeader}${postColorShader}
uniform sampler2D videoFrame;
void main() {
  vec3 raw = texture(videoFrame, vec2(uv.x, 1.0 - uv.y)).rgb;
  color = vec4(applyPostColor(raw, raw), 1.0);
}`

export const guidedSmoothingSource = `${fragmentHeader}${postColorShader}${guidedCompositeShader}
void main() {
  vec3 rgb = smoothSkin();
  vec3 source = rgb;
  if (uSkinWhiteningAmount > 0.0) {
    ivec2 pixel = ivec2(gl_FragCoord.x, float(textureSize(videoFrame, 0).y) - gl_FragCoord.y);
    source = texelFetch(videoFrame, pixel, 0).rgb;
  }
  color = vec4(applyPostColor(rgb, source), 1.0);
}`

export const ganSource = `${fragmentHeader}${postColorShader}
uniform sampler2D videoFrame;
uniform sampler2D skinMask;
uniform sampler2D residual;
uniform vec4 roi;
uniform float strength;

void main() {
  vec2 xy = vec2(uv.x, 1.0 - uv.y);
  vec3 source = texture(videoFrame, xy).rgb;
  vec3 rgb = source;
  if (texture(skinMask, xy).a > 0.5) {
    vec2 face = (xy - roi.xy) / roi.zw;
    vec3 delta = texture(residual, face).rgb;
    rgb = clamp(rgb + strength * delta, 0.0, 1.0);
  }
  color = vec4(applyPostColor(rgb, source), 1.0);
}`

export const sharpenSource = `${fragmentHeader}
/*
 * Adapted from AMD FidelityFX FSR 1 RCAS.
 * https://github.com/GPUOpen-Effects/FidelityFX-FSR/blob/master/ffx-fsr/ffx_fsr1.h
 *
 * Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
uniform highp sampler2D sourceFrame;
uniform bool uFlipY;
uniform float uSharpnessAmount;

const float RCAS_MAX_NEIGHBOR_WEIGHT = 3.0 / 16.0;
const vec3 RCAS_LUMA_WEIGHTS = vec3(0.25, 0.5, 0.25);

vec3 fetchPixel(ivec2 pixel, ivec2 lastPixel) {
  return texelFetch(sourceFrame, clamp(pixel, ivec2(0), lastPixel), 0).rgb;
}

vec3 rcasClippingLimit(vec3 headroom, vec3 range) {
  bvec3 hasRange = greaterThan(range, vec3(0.0));
  vec3 safeRange = mix(vec3(1.0), range, hasRange);
  return mix(vec3(RCAS_MAX_NEIGHBOR_WEIGHT), headroom / (4.0 * safeRange), hasRange);
}

void main() {
  ivec2 lastPixel = textureSize(sourceFrame, 0) - 1;
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  if (uFlipY)
    pixel.y = lastPixel.y - pixel.y;

  vec3 center = fetchPixel(pixel, lastPixel);
  vec3 left = fetchPixel(pixel - ivec2(1, 0), lastPixel);
  vec3 right = fetchPixel(pixel + ivec2(1, 0), lastPixel);
  vec3 above = fetchPixel(pixel - ivec2(0, 1), lastPixel);
  vec3 below = fetchPixel(pixel + ivec2(0, 1), lastPixel);

  vec3 ringMin = min(min(left, right), min(above, below));
  vec3 ringMax = max(max(left, right), max(above, below));
  vec3 blackLimit = rcasClippingLimit(min(ringMin, center), ringMax);
  vec3 whiteLimit = rcasClippingLimit(1.0 - max(ringMax, center), 1.0 - ringMin);
  vec3 channelLimit = min(blackLimit, whiteLimit);
  float neighborWeightLimit = min(RCAS_MAX_NEIGHBOR_WEIGHT, min(channelLimit.r, min(channelLimit.g, channelLimit.b)));

  float centerLuma = dot(center, RCAS_LUMA_WEIGHTS);
  float leftLuma = dot(left, RCAS_LUMA_WEIGHTS);
  float rightLuma = dot(right, RCAS_LUMA_WEIGHTS);
  float aboveLuma = dot(above, RCAS_LUMA_WEIGHTS);
  float belowLuma = dot(below, RCAS_LUMA_WEIGHTS);
  float minLuma = min(centerLuma, min(min(leftLuma, rightLuma), min(aboveLuma, belowLuma)));
  float maxLuma = max(centerLuma, max(max(leftLuma, rightLuma), max(aboveLuma, belowLuma)));
  float lumaRange = maxLuma - minLuma;
  float lumaResidual = abs(0.25 * (leftLuma + rightLuma + aboveLuma + belowLuma) - centerLuma);
  float normalizedLumaResidual = lumaRange > 0.0 ? clamp(lumaResidual / lumaRange, 0.0, 1.0) : 0.0;

  float neighborWeight = -neighborWeightLimit * uSharpnessAmount * (1.0 - 0.5 * normalizedLumaResidual);
  vec3 sharpened = (center + neighborWeight * (left + right + above + below)) / (1.0 + 4.0 * neighborWeight);
  color = vec4(clamp(sharpened, 0.0, 1.0), 1.0);
}`
