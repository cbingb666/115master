import type { ColorGradingValues } from './colorParams'
import type { Mat3ColumnMajor } from './whiteBalance'
import { clampGradingValue } from './colorParams'
import { compileWhiteBalanceMatrix, IDENTITY_MAT3 } from './whiteBalance'

export type { Mat3ColumnMajor } from './whiteBalance'
export type Vec2 = readonly [number, number]
export type Vec3 = readonly [number, number, number]

export interface CompiledColorGrade {
  readonly hasPointGrade: boolean
  readonly hasLinearGrade: boolean
  readonly hasWhiteBalance: boolean
  readonly isEffective: boolean
  readonly whiteBalanceMatrix: Mat3ColumnMajor
  readonly exposureScale: number
  readonly contrastSlope: number
  readonly highlightsEv: number
  readonly shadowsEv: number
  readonly saturation: number
  readonly skinWhiteningEnabled: boolean
  readonly skinWhiteningCurve: Vec2
  readonly skinWhiteningGain: Vec3
  readonly sharpnessAmount: number
}

const IDENTITY_GAIN: Vec3 = Object.freeze([1, 1, 1])
const IDENTITY_CURVE: Vec2 = Object.freeze([1, 1])

const MAX_EXPOSURE_EV = 1.2
const MAX_CONTRAST_LOG2_SLOPE = 1.0
const MAX_HIGHLIGHTS_EV = 1.0
const MAX_SHADOWS_EV = 1.8

export const NEUTRAL_COLOR_GRADE: CompiledColorGrade = Object.freeze({
  hasPointGrade: false,
  hasLinearGrade: false,
  hasWhiteBalance: false,
  isEffective: false,
  whiteBalanceMatrix: IDENTITY_MAT3,
  exposureScale: 1,
  contrastSlope: 1,
  highlightsEv: 0,
  shadowsEv: 0,
  saturation: 1,
  skinWhiteningEnabled: false,
  skinWhiteningCurve: IDENTITY_CURVE,
  skinWhiteningGain: IDENTITY_GAIN,
  sharpnessAmount: 0,
})

function compileExposureScale(rawBrightness: number): number {
  if (rawBrightness === 0)
    return 1
  return 2 ** ((rawBrightness / 100) * MAX_EXPOSURE_EV)
}

function compileContrastSlope(rawContrast: number): number {
  if (rawContrast === 0)
    return 1
  return 2 ** ((rawContrast / 100) * MAX_CONTRAST_LOG2_SLOPE)
}

function compileSaturation(rawSaturation: number): number {
  if (rawSaturation === 0)
    return 1
  return 1 + rawSaturation / 100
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

  const hasWhiteBalance = colorTemp !== 0 || hue !== 0
  const hasLinearGrade = hasWhiteBalance
    || brightness !== 0
    || contrast !== 0
    || highlights !== 0
    || shadows !== 0
    || saturation !== 0
  const hasPointGrade = hasLinearGrade || skinWhitening > 0
  const sharpnessAmount = sharpness > 0 ? (sharpness / 100) * 2.0 : 0

  if (!hasPointGrade && sharpnessAmount === 0)
    return NEUTRAL_COLOR_GRADE

  const whiteBalanceMatrix = hasWhiteBalance
    ? compileWhiteBalanceMatrix(colorTemp, hue)
    : IDENTITY_MAT3
  const whiteningCompiled = compileSkinWhitening(skinWhitening, skinRange)

  return {
    hasPointGrade,
    hasLinearGrade,
    hasWhiteBalance,
    isEffective: true,
    whiteBalanceMatrix,
    exposureScale: compileExposureScale(brightness),
    contrastSlope: compileContrastSlope(contrast),
    highlightsEv: highlights === 0 ? 0 : (highlights / 100) * MAX_HIGHLIGHTS_EV,
    shadowsEv: shadows === 0 ? 0 : (shadows / 100) * MAX_SHADOWS_EV,
    saturation: compileSaturation(saturation),
    skinWhiteningEnabled: whiteningCompiled.enabled,
    skinWhiteningCurve: whiteningCompiled.curve,
    skinWhiteningGain: whiteningCompiled.gain,
    sharpnessAmount,
  }
}
