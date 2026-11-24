import type { ColorGradingValues } from './colorParams'
import { clampGradingValue } from './colorParams'

export type Vec2 = readonly [number, number]
export type Vec3 = readonly [number, number, number]
export type Mat3ColumnMajor = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]

export interface CompiledColorGrade {
  readonly hasPointGrade: boolean
  readonly isEffective: boolean
  readonly brightness: Vec3
  readonly contrast: Vec2
  readonly highlightsDelta: number
  readonly shadowsDelta: number
  readonly colorTempGain: Vec3
  readonly hueGain: Vec3
  readonly hueOffset: Vec3
  readonly saturationMatrix: Mat3ColumnMajor
  readonly saturationOffset: number
  readonly skinWhiteningEnabled: boolean
  readonly skinWhiteningCurve: Vec2
  readonly skinWhiteningGain: Vec3
  readonly sharpnessAmount: number
}

const IDENTITY_BRIGHTNESS: Vec3 = Object.freeze([1, 1, 0])
const IDENTITY_CONTRAST: Vec2 = Object.freeze([1, 0])
const IDENTITY_GAIN: Vec3 = Object.freeze([1, 1, 1])
const ZERO_VEC3: Vec3 = Object.freeze([0, 0, 0])
const IDENTITY_CURVE: Vec2 = Object.freeze([1, 1])
const IDENTITY_MAT3: Mat3ColumnMajor = Object.freeze([
  1,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  1,
])

export const NEUTRAL_COLOR_GRADE: CompiledColorGrade = Object.freeze({
  hasPointGrade: false,
  isEffective: false,
  brightness: IDENTITY_BRIGHTNESS,
  contrast: IDENTITY_CONTRAST,
  highlightsDelta: 0,
  shadowsDelta: 0,
  colorTempGain: IDENTITY_GAIN,
  hueGain: IDENTITY_GAIN,
  hueOffset: ZERO_VEC3,
  saturationMatrix: IDENTITY_MAT3,
  saturationOffset: 0,
  skinWhiteningEnabled: false,
  skinWhiteningCurve: IDENTITY_CURVE,
  skinWhiteningGain: IDENTITY_GAIN,
  sharpnessAmount: 0,
})

function compileBrightness(raw: number): Vec3 {
  if (raw === 0)
    return IDENTITY_BRIGHTNESS
  const v = raw / 100
  const a = Math.abs(v)
  if (v > 0) {
    const gain = 1 + a * 0.45
    const gamma = Math.max(0.3, 1 - a * 0.4)
    const lift = -a * 0.05
    return [gain, gamma, lift]
  }
  const gain = 1 - a * 0.45
  const gamma = Math.min(2.0, 1 + a * 0.4)
  const lift = -a * 0.01
  return [gain, gamma, lift]
}

function compileContrast(raw: number): Vec2 {
  if (raw === 0)
    return IDENTITY_CONTRAST
  const v = raw / 100
  if (v > 0) {
    const slope = Math.min(2.5, 1 + v * 0.8)
    const intercept = Math.max(-0.5, (1 - slope) * 0.5)
    return [slope, intercept]
  }
  const slope = Math.max(0.2, 1 + v * 0.6)
  const intercept = Math.min(0.4, (1 - slope) * 0.5)
  return [slope, intercept]
}

function compileColorTemp(raw: number): Vec3 {
  if (raw === 0)
    return IDENTITY_GAIN
  const v = raw / 100
  const intensity = Math.abs(v) * 0.3
  let rGain: number
  let gGain: number
  let bGain: number
  if (v > 0) {
    rGain = 1 + intensity * 0.8
    gGain = 1 + intensity * 0.3
    bGain = 1 - intensity * 0.6
  }
  else {
    rGain = 1 - intensity * 0.4
    gGain = 1 - intensity * 0.1
    bGain = 1 + intensity * 0.6
  }
  const lumaCompensation = 1 / (0.2126 * rGain + 0.7152 * gGain + 0.0722 * bGain)
  return [
    Math.max(0.5, Math.min(2.0, rGain * lumaCompensation)),
    Math.max(0.5, Math.min(2.0, gGain * lumaCompensation)),
    Math.max(0.5, Math.min(2.0, bGain * lumaCompensation)),
  ]
}

function compileHue(raw: number): { readonly gain: Vec3, readonly offset: Vec3 } {
  if (raw === 0)
    return { gain: IDENTITY_GAIN, offset: ZERO_VEC3 }
  const v = raw / 100
  const intensity = Math.abs(v) * 0.4
  if (v > 0) {
    return {
      gain: [1 + intensity * 0.12, 1 - intensity * 0.08, 1 + intensity * 0.06],
      offset: [intensity * 0.01, -intensity * 0.015, intensity * 0.005],
    }
  }
  return {
    gain: [1 - intensity * 0.1, 1 + intensity * 0.08, 1 - intensity * 0.05],
    offset: [-intensity * 0.01, intensity * 0.01, -intensity * 0.005],
  }
}

function compileSaturation(raw: number): { readonly matrix: Mat3ColumnMajor, readonly offset: number } {
  if (raw === 0)
    return { matrix: IDENTITY_MAT3, offset: 0 }
  const v = raw / 100
  const rawMult = v > 0 ? 1 + Math.sqrt(v) * 0.8 : 1 + v * 0.9
  const mult = Math.max(0.05, Math.min(2.2, rawMult))
  const rCoeff = 0.2126 * (1 - mult)
  const gCoeff = 0.7152 * (1 - mult)
  const bCoeff = 0.0722 * (1 - mult)

  const rr = rCoeff + mult
  const rg = gCoeff
  const rb = bCoeff
  const gr = rCoeff
  const gg = gCoeff + mult
  const gb = bCoeff
  const br = rCoeff
  const bg = gCoeff
  const bb = bCoeff + mult

  const skinProtectionFactor = mult > 1.3 ? 1 - (mult - 1.3) * 0.1 : 1
  const finalRR = rr * skinProtectionFactor
  const finalRG = rg * skinProtectionFactor
  const balanceOffset = (mult - 1) * 0.001

  // Column-major order for gl.uniformMatrix3fv(loc, false, matrix).
  return {
    matrix: [
      finalRR,
      gr,
      br,
      finalRG,
      gg,
      bg,
      rb,
      gb,
      bb,
    ],
    offset: balanceOffset,
  }
}

function compileSkinWhitening(rawWhitening: number, rawRange: number): {
  readonly enabled: boolean
  readonly curve: Vec2
  readonly gain: Vec3
} {
  if (rawWhitening <= 0)
    return { enabled: false, curve: IDENTITY_CURVE, gain: IDENTITY_GAIN }
  const intensity = rawWhitening / 100
  const midtoneGamma = Math.max(0.8, 1 - intensity * 0.15 * (rawRange / 100))
  const midtoneGain = 1 + intensity * 0.05
  return {
    enabled: true,
    curve: [midtoneGain, midtoneGamma],
    gain: [
      1 + intensity * 0.005,
      1 - intensity * 0.008,
      1 + intensity * 0.003,
    ],
  }
}

export function compileColorGrade(values: ColorGradingValues): CompiledColorGrade {
  const brightness = clampGradingValue('brightness', values.brightness)
  const contrast = clampGradingValue('contrast', values.contrast)
  const saturation = clampGradingValue('saturation', values.saturation)
  const colorTemp = clampGradingValue('colorTemp', values.colorTemp)
  const hue = clampGradingValue('hue', values.hue)
  const highlights = clampGradingValue('highlights', values.highlights)
  const shadows = clampGradingValue('shadows', values.shadows)
  const sharpness = clampGradingValue('sharpness', values.sharpness)
  const skinWhitening = clampGradingValue('skinWhitening', values.skinWhitening)
  const skinRange = clampGradingValue('skinRange', values.skinRange)

  const hasPointGrade = brightness !== 0
    || contrast !== 0
    || highlights !== 0
    || shadows !== 0
    || colorTemp !== 0
    || hue !== 0
    || saturation !== 0
    || skinWhitening > 0
  const sharpnessAmount = sharpness > 0 ? (sharpness / 100) * 2.0 : 0

  if (!hasPointGrade && sharpnessAmount === 0)
    return NEUTRAL_COLOR_GRADE

  const hueCompiled = compileHue(hue)
  const saturationCompiled = compileSaturation(saturation)
  const whiteningCompiled = compileSkinWhitening(skinWhitening, skinRange)

  return {
    hasPointGrade,
    isEffective: true,
    brightness: compileBrightness(brightness),
    contrast: compileContrast(contrast),
    highlightsDelta: highlights === 0 ? 0 : (highlights / 100) * 0.2,
    shadowsDelta: shadows === 0 ? 0 : (shadows / 100) * 0.15,
    colorTempGain: compileColorTemp(colorTemp),
    hueGain: hueCompiled.gain,
    hueOffset: hueCompiled.offset,
    saturationMatrix: saturationCompiled.matrix,
    saturationOffset: saturationCompiled.offset,
    skinWhiteningEnabled: whiteningCompiled.enabled,
    skinWhiteningCurve: whiteningCompiled.curve,
    skinWhiteningGain: whiteningCompiled.gain,
    sharpnessAmount,
  }
}
