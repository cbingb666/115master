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

const postColorShader = `
uniform bool matchMacVideoOverlay;
uniform bool uHasPointGrade;
uniform bool uHasLinearGrade;
uniform bool uHasWhiteBalance;
uniform mat3 uWhiteBalanceMatrix;
uniform float uExposureScale;
uniform float uContrastSlope;
uniform float uHighlightsEv;
uniform float uShadowsEv;
uniform float uSaturation;
uniform bool uSkinWhiteningEnabled;
uniform vec2 uSkinWhiteningCurve;
uniform vec3 uSkinWhiteningGain;

const vec3 LINEAR_LUMA_709 = vec3(0.21263901, 0.71516868, 0.07219231);
const float CONTRAST_PIVOT_PERCEPTUAL = 0.4613561295;
const float SHADOW_MASK_UPPER = 0.55;
const float HIGHLIGHT_MASK_LOWER = 0.45;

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

vec3 applyPostColor(vec3 rawRgb) {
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

  if (uSkinWhiteningEnabled) {
    rgb = max(uSkinWhiteningCurve.x * safePow(rgb, vec3(uSkinWhiteningCurve.y)), vec3(0.0));
    rgb = max(rgb * uSkinWhiteningGain, vec3(0.0));
    if (max(rgb.r, max(rgb.g, rgb.b)) > 1.0)
      rgb = linearToSrgb(protectLinearGamut(srgbToLinear(rgb)));
  }

  return clamp(rgb, 0.0, 1.0);
}
`

export const presentationSource = `${fragmentHeader}${postColorShader}
uniform sampler2D videoFrame;
void main() {
  color = vec4(applyPostColor(texture(videoFrame, vec2(uv.x, 1.0 - uv.y)).rgb), 1.0);
}`

export const guidedSmoothingSource = `${fragmentHeader}${postColorShader}${guidedCompositeShader}
void main() {
  color = vec4(applyPostColor(smoothSkin()), 1.0);
}`

export const ganSource = `${fragmentHeader}${postColorShader}
uniform sampler2D videoFrame;
uniform sampler2D skinMask;
uniform sampler2D residual;
uniform vec4 roi;
uniform float strength;

void main() {
  vec2 xy = vec2(uv.x, 1.0 - uv.y);
  vec3 rgb = texture(videoFrame, xy).rgb;
  if (texture(skinMask, xy).a > 0.5) {
    vec2 face = (xy - roi.xy) / roi.zw;
    vec3 delta = texture(residual, face).rgb;
    rgb = clamp(rgb + strength * delta, 0.0, 1.0);
  }
  color = vec4(applyPostColor(rgb), 1.0);
}`

export const sharpenSource = `${fragmentHeader}
uniform sampler2D sourceFrame;
uniform bool uFlipY;
uniform float uSharpnessAmount;

void main() {
  const float GAUSSIAN_SIGMA1_CENTER_WEIGHT = 0.40262;
  const float GAUSSIAN_SIGMA1_PAIR_WEIGHT = 0.29869;
  const float GAUSSIAN_SIGMA1_PAIR_OFFSET = 1.18243;

  vec2 texel = 1.0 / vec2(textureSize(sourceFrame, 0));
  vec2 sampleUv = uFlipY ? vec2(uv.x, 1.0 - uv.y) : uv;
  vec2 d = texel * GAUSSIAN_SIGMA1_PAIR_OFFSET;

  vec3 center = texture(sourceFrame, sampleUv).rgb;
  vec3 blur = center * (GAUSSIAN_SIGMA1_CENTER_WEIGHT * GAUSSIAN_SIGMA1_CENTER_WEIGHT)
    + (
      texture(sourceFrame, sampleUv + vec2(d.x, 0.0)).rgb
      + texture(sourceFrame, sampleUv - vec2(d.x, 0.0)).rgb
      + texture(sourceFrame, sampleUv + vec2(0.0, d.y)).rgb
      + texture(sourceFrame, sampleUv - vec2(0.0, d.y)).rgb
    ) * (GAUSSIAN_SIGMA1_CENTER_WEIGHT * GAUSSIAN_SIGMA1_PAIR_WEIGHT)
    + (
      texture(sourceFrame, sampleUv + vec2(d.x, d.y)).rgb
      + texture(sourceFrame, sampleUv + vec2(-d.x, d.y)).rgb
      + texture(sourceFrame, sampleUv + vec2(d.x, -d.y)).rgb
      + texture(sourceFrame, sampleUv + vec2(-d.x, -d.y)).rgb
    ) * (GAUSSIAN_SIGMA1_PAIR_WEIGHT * GAUSSIAN_SIGMA1_PAIR_WEIGHT);

  color = vec4(clamp(center + uSharpnessAmount * (center - blur), 0.0, 1.0), 1.0);
}`
