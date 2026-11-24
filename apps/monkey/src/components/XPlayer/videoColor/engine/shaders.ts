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
uniform vec3 uBrightness;
uniform vec2 uContrast;
uniform float uHighlightsDelta;
uniform float uShadowsDelta;
uniform vec3 uColorTempGain;
uniform vec3 uHueGain;
uniform vec3 uHueOffset;
uniform mat3 uSaturationMatrix;
uniform float uSaturationOffset;
uniform bool uSkinWhiteningEnabled;
uniform vec2 uSkinWhiteningCurve;
uniform vec3 uSkinWhiteningGain;

vec3 safePow(vec3 base, vec3 expVal) {
  // GLSL pow(0.0, y) is undefined and yields NaN on several GPU drivers.
  return mix(vec3(0.0), pow(max(base, vec3(1e-10)), expVal), greaterThan(base, vec3(0.0)));
}

vec3 displayVideoColor(vec3 rgb) {
  if (!matchMacVideoOverlay)
    return rgb;
  // CoreVideo displays Rec.709 video overlays with a 1.961 transfer exponent.
  vec3 linear = safePow(rgb, vec3(1.961));
  return mix(1.055 * safePow(linear, vec3(1.0 / 2.4)) - 0.055, 12.92 * linear,
    lessThanEqual(linear, vec3(0.0031308)));
}

vec3 applyPostColor(vec3 rawRgb) {
  vec3 rgb = displayVideoColor(rawRgb);
  if (!uHasPointGrade)
    return rgb;

  if (uBrightness != vec3(1.0, 1.0, 0.0))
    rgb = clamp(uBrightness.x * safePow(rgb, vec3(uBrightness.y)) + uBrightness.z, 0.0, 1.0);

  rgb = clamp(rgb * uContrast.x + uContrast.y, 0.0, 1.0);

  if (uHighlightsDelta != 0.0) {
    vec3 highlightRange = max(rgb - 0.2, 0.0) * 1.5;
    vec3 highlightMask = safePow(highlightRange, vec3(1.5));
    rgb = clamp(rgb + highlightMask * uHighlightsDelta, 0.0, 1.0);
  }

  if (uShadowsDelta != 0.0) {
    vec3 shadowRange = max(1.0 - rgb * 2.0, 0.0);
    vec3 shadowMask = safePow(shadowRange, vec3(1.2));
    rgb = clamp(rgb + shadowMask * uShadowsDelta, 0.0, 1.0);
  }

  rgb = clamp(rgb * uColorTempGain, 0.0, 1.0);
  rgb = clamp(rgb * uHueGain + uHueOffset, 0.0, 1.0);
  rgb = clamp(uSaturationMatrix * rgb + vec3(uSaturationOffset), 0.0, 1.0);

  if (uSkinWhiteningEnabled) {
    rgb = clamp(uSkinWhiteningCurve.x * safePow(rgb, vec3(uSkinWhiteningCurve.y)), 0.0, 1.0);
    rgb = clamp(rgb * uSkinWhiteningGain, 0.0, 1.0);
  }

  return rgb;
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
