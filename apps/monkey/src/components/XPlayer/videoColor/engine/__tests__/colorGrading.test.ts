import { describe, expect, it } from 'vitest'
import {
  clampGradingValue,
  COLOR_GRADING_SPECS,
  compileColorGrade,
  DEFAULT_COLOR_GRADING,
  isGradingModified,
  NEUTRAL_COLOR_GRADE,
} from '../index'

function multiplyMat3ColumnMajor(
  matrix: readonly [number, number, number, number, number, number, number, number, number],
  vec: readonly [number, number, number],
): [number, number, number] {
  const [r, g, b] = vec
  return [
    matrix[0] * r + matrix[3] * g + matrix[6] * b,
    matrix[1] * r + matrix[4] * g + matrix[7] * b,
    matrix[2] * r + matrix[5] * g + matrix[8] * b,
  ]
}

const REC709_LUMA_R = 0.21263900587151036
const REC709_LUMA_G = 0.7151686787677559
const REC709_LUMA_B = 0.07219231536073371

function linearRec709Luma(rgb: readonly [number, number, number]): number {
  return REC709_LUMA_R * rgb[0] + REC709_LUMA_G * rgb[1] + REC709_LUMA_B * rgb[2]
}

function linearRec709ToCie1960Uv(rgb: readonly [number, number, number]): readonly [number, number] {
  const xyzX = 0.4123907992659595 * rgb[0] + 0.357584339383878 * rgb[1] + 0.1804807884018343 * rgb[2]
  const xyzY = REC709_LUMA_R * rgb[0] + REC709_LUMA_G * rgb[1] + REC709_LUMA_B * rgb[2]
  const xyzZ = 0.01933081871559185 * rgb[0] + 0.11919477979462599 * rgb[1] + 0.9505321522496607 * rgb[2]
  const denom = xyzX + 15 * xyzY + 3 * xyzZ
  return [(4 * xyzX) / denom, (6 * xyzY) / denom]
}

describe('colorParams', () => {
  it('exposes the 9 expected parameter specs and frozen defaults', () => {
    expect(Object.keys(COLOR_GRADING_SPECS)).toEqual([
      'brightness',
      'contrast',
      'saturation',
      'colorTemp',
      'hue',
      'highlights',
      'shadows',
      'sharpness',
      'skinWhitening',
    ])
    expect('skinRange' in COLOR_GRADING_SPECS).toBe(false)
    expect(COLOR_GRADING_SPECS.brightness).toEqual({ name: '亮度', defaultValue: 0, min: -100, max: 100, step: 1 })
    expect(COLOR_GRADING_SPECS.sharpness).toEqual({ name: '锐化', defaultValue: 0, min: 0, max: 100, step: 1 })
    expect(COLOR_GRADING_SPECS.skinWhitening).toEqual({ name: '美白', defaultValue: 0, min: 0, max: 100, step: 1 })
    expect(Object.isFrozen(DEFAULT_COLOR_GRADING)).toBe(true)
    expect(DEFAULT_COLOR_GRADING).toEqual({
      brightness: 0,
      contrast: 0,
      saturation: 0,
      colorTemp: 0,
      hue: 0,
      highlights: 0,
      shadows: 0,
      sharpness: 0,
      skinWhitening: 0,
    })
  })

  it('clamps out-of-range inputs and falls back to defaultValue for non-finite values', () => {
    expect(clampGradingValue('brightness', 42)).toBe(42)
    expect(clampGradingValue('brightness', -150)).toBe(-100)
    expect(clampGradingValue('brightness', 150)).toBe(100)
    expect(Object.is(clampGradingValue('brightness', -0), 0)).toBe(true)

    expect(clampGradingValue('sharpness', -10)).toBe(0)
    expect(clampGradingValue('sharpness', 120)).toBe(100)
    expect(clampGradingValue('skinWhitening', 40)).toBe(40)
    expect(clampGradingValue('skinWhitening', -10)).toBe(0)
    expect(clampGradingValue('skinWhitening', 150)).toBe(100)

    expect(clampGradingValue('brightness', Number.NaN)).toBe(0)
    expect(clampGradingValue('contrast', Number.POSITIVE_INFINITY)).toBe(0)
    expect(clampGradingValue('saturation', Number.NEGATIVE_INFINITY)).toBe(0)
    expect(clampGradingValue('skinWhitening', Number.NaN)).toBe(0)
    expect(clampGradingValue('skinWhitening', Number.POSITIVE_INFINITY)).toBe(0)
  })

  it('detects modified grading across all 9 parameters', () => {
    expect(isGradingModified(DEFAULT_COLOR_GRADING)).toBe(false)

    const withWhitening = { ...DEFAULT_COLOR_GRADING, skinWhitening: 10 }
    expect(isGradingModified(withWhitening)).toBe(true)

    const withSharpness = { ...DEFAULT_COLOR_GRADING, sharpness: 1 }
    expect(isGradingModified(withSharpness)).toBe(true)

    const sanitizedToDefault = { ...DEFAULT_COLOR_GRADING, brightness: Number.NaN, sharpness: -5, skinWhitening: -10 }
    expect(isGradingModified(sanitizedToDefault)).toBe(false)
  })
})

describe('compileColorGrade', () => {
  it('returns the frozen NEUTRAL_COLOR_GRADE singleton when visually neutral', () => {
    expect(Object.isFrozen(NEUTRAL_COLOR_GRADE)).toBe(true)
    expect(NEUTRAL_COLOR_GRADE).toEqual({
      hasPointGrade: false,
      hasLinearGrade: false,
      hasWhiteBalance: false,
      isEffective: false,
      whiteBalanceMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      exposureScale: 1,
      contrastSlope: 1,
      highlightsEv: 0,
      shadowsEv: 0,
      saturation: 1,
      skinWhiteningAmount: 0,
      sharpnessAmount: 0,
    })

    expect(compileColorGrade(DEFAULT_COLOR_GRADING)).toBe(NEUTRAL_COLOR_GRADE)
    expect(compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: 0 })).toBe(NEUTRAL_COLOR_GRADE)
    expect(compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: Number.NaN, sharpness: -20, skinWhitening: -10 })).toBe(NEUTRAL_COLOR_GRADE)
  })

  it('compiles symmetric linear exposure scale for brightness with smooth zero-crossing', () => {
    const brighter = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 50 })
    expect(brighter.hasPointGrade).toBe(true)
    expect(brighter.hasLinearGrade).toBe(true)
    expect(brighter.hasWhiteBalance).toBe(false)
    expect(brighter.isEffective).toBe(true)
    expect(brighter.exposureScale).toBeCloseTo(2 ** 0.6, 6)

    const darker = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: -50 })
    expect(darker.exposureScale).toBeCloseTo(2 ** -0.6, 6)
    expect(brighter.exposureScale * darker.exposureScale).toBeCloseTo(1, 12)

    const delta = 1e-2
    const posStep = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: delta }).exposureScale
    const negStep = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: -delta }).exposureScale
    const leftSlope = (1 - negStep) / delta
    const rightSlope = (posStep - 1) / delta
    expect(Math.abs(rightSlope - leftSlope)).toBeLessThan(1e-4)

    const clampedHigh = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 200 })
    expect(clampedHigh.exposureScale).toBe(compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 100 }).exposureScale)
    expect(clampedHigh.exposureScale).toBeCloseTo(2 ** 1.2, 6)
  })

  it('compiles symmetric S-curve contrast slope with smooth zero-crossing', () => {
    const high = compileColorGrade({ ...DEFAULT_COLOR_GRADING, contrast: 60 })
    expect(high.hasLinearGrade).toBe(true)
    expect(high.contrastSlope).toBeCloseTo(2 ** 0.6, 6)

    const low = compileColorGrade({ ...DEFAULT_COLOR_GRADING, contrast: -60 })
    expect(low.contrastSlope).toBeCloseTo(2 ** -0.6, 6)
    expect(high.contrastSlope * low.contrastSlope).toBeCloseTo(1, 12)

    const delta = 1e-2
    const posStep = compileColorGrade({ ...DEFAULT_COLOR_GRADING, contrast: delta }).contrastSlope
    const negStep = compileColorGrade({ ...DEFAULT_COLOR_GRADING, contrast: -delta }).contrastSlope
    const leftSlope = (1 - negStep) / delta
    const rightSlope = (posStep - 1) / delta
    expect(Math.abs(rightSlope - leftSlope)).toBeLessThan(1e-4)

    const maxContrast = compileColorGrade({ ...DEFAULT_COLOR_GRADING, contrast: 150 })
    const minContrast = compileColorGrade({ ...DEFAULT_COLOR_GRADING, contrast: -150 })
    expect(maxContrast.contrastSlope).toBeCloseTo(2, 6)
    expect(minContrast.contrastSlope).toBeCloseTo(0.5, 6)
  })

  it('compiles highlights and shadows exposure offsets in EV', () => {
    const pos = compileColorGrade({ ...DEFAULT_COLOR_GRADING, highlights: 80, shadows: 80 })
    expect(pos.hasLinearGrade).toBe(true)
    expect(pos.highlightsEv).toBeCloseTo(0.8, 6)
    expect(pos.shadowsEv).toBeCloseTo(1.44, 6)

    const neg = compileColorGrade({ ...DEFAULT_COLOR_GRADING, highlights: -80, shadows: -80 })
    expect(neg.highlightsEv).toBeCloseTo(-0.8, 6)
    expect(neg.shadowsEv).toBeCloseTo(-1.44, 6)

    const maxCombined = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 100, shadows: 100 })
    expect(maxCombined.exposureScale * (2 ** maxCombined.shadowsEv)).toBeCloseTo(8, 6)
  })

  it('compiles linear Bradford white balance matrix for color temperature', () => {
    const warm = compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: 70 })
    expect(warm.hasPointGrade).toBe(true)
    expect(warm.hasLinearGrade).toBe(true)
    expect(warm.hasWhiteBalance).toBe(true)
    expect(warm.isEffective).toBe(true)

    const warmWhite = multiplyMat3ColumnMajor(warm.whiteBalanceMatrix, [1, 1, 1])
    expect(warmWhite[0]).toBeGreaterThan(warmWhite[1])
    expect(warmWhite[1]).toBeGreaterThan(warmWhite[2])
    expect(linearRec709Luma(warmWhite)).toBeCloseTo(1, 6)
    expect(multiplyMat3ColumnMajor(warm.whiteBalanceMatrix, [0, 0, 0])).toEqual([0, 0, 0])

    const cool = compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: -70 })
    const coolWhite = multiplyMat3ColumnMajor(cool.whiteBalanceMatrix, [1, 1, 1])
    expect(coolWhite[2]).toBeGreaterThan(coolWhite[1])
    expect(coolWhite[1]).toBeGreaterThan(coolWhite[0])
    expect(linearRec709Luma(coolWhite)).toBeCloseTo(1, 6)

    const clampedWarm = compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: 200 })
    const maxWarm = compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: 100 })
    expect(clampedWarm.whiteBalanceMatrix).toEqual(maxWarm.whiteBalanceMatrix)
  })

  it('compiles orthogonal green-magenta tint without black-level offset and merges with colorTemp', () => {
    const magenta = compileColorGrade({ ...DEFAULT_COLOR_GRADING, hue: 70 })
    expect(magenta.hasPointGrade).toBe(true)
    expect(magenta.hasLinearGrade).toBe(true)
    expect(magenta.hasWhiteBalance).toBe(true)
    const magentaWhite = multiplyMat3ColumnMajor(magenta.whiteBalanceMatrix, [1, 1, 1])
    expect(magentaWhite[0]).toBeGreaterThan(magentaWhite[1])
    expect(magentaWhite[2]).toBeGreaterThan(magentaWhite[1])
    expect(linearRec709Luma(magentaWhite)).toBeCloseTo(1, 6)
    expect(multiplyMat3ColumnMajor(magenta.whiteBalanceMatrix, [0, 0, 0])).toEqual([0, 0, 0])

    const green = compileColorGrade({ ...DEFAULT_COLOR_GRADING, hue: -70 })
    const greenWhite = multiplyMat3ColumnMajor(green.whiteBalanceMatrix, [1, 1, 1])
    expect(greenWhite[1]).toBeGreaterThan(greenWhite[0])
    expect(greenWhite[1]).toBeGreaterThan(greenWhite[2])
    expect(linearRec709Luma(greenWhite)).toBeCloseTo(1, 6)

    const delta = 1e-2
    const tempPosUv = linearRec709ToCie1960Uv(
      multiplyMat3ColumnMajor(compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: delta }).whiteBalanceMatrix, [1, 1, 1]),
    )
    const tempNegUv = linearRec709ToCie1960Uv(
      multiplyMat3ColumnMajor(compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: -delta }).whiteBalanceMatrix, [1, 1, 1]),
    )
    const tintPosUv = linearRec709ToCie1960Uv(
      multiplyMat3ColumnMajor(compileColorGrade({ ...DEFAULT_COLOR_GRADING, hue: delta }).whiteBalanceMatrix, [1, 1, 1]),
    )
    const tintNegUv = linearRec709ToCie1960Uv(
      multiplyMat3ColumnMajor(compileColorGrade({ ...DEFAULT_COLOR_GRADING, hue: -delta }).whiteBalanceMatrix, [1, 1, 1]),
    )
    const tempAxis: readonly [number, number] = [tempPosUv[0] - tempNegUv[0], tempPosUv[1] - tempNegUv[1]]
    const tintAxis: readonly [number, number] = [tintPosUv[0] - tintNegUv[0], tintPosUv[1] - tintNegUv[1]]
    const cosine = (tempAxis[0] * tintAxis[0] + tempAxis[1] * tintAxis[1])
      / (Math.hypot(tempAxis[0], tempAxis[1]) * Math.hypot(tintAxis[0], tintAxis[1]))
    expect(Math.abs(cosine)).toBeLessThan(1e-6)

    const tempStepPos = compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: delta }).whiteBalanceMatrix
    const tempStepNeg = compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: -delta }).whiteBalanceMatrix
    const tintStepPos = compileColorGrade({ ...DEFAULT_COLOR_GRADING, hue: delta }).whiteBalanceMatrix
    const tintStepNeg = compileColorGrade({ ...DEFAULT_COLOR_GRADING, hue: -delta }).whiteBalanceMatrix
    for (let index = 0; index < 9; index++) {
      const identityValue = NEUTRAL_COLOR_GRADE.whiteBalanceMatrix[index]
      const tempLeftSlope = (identityValue - tempStepNeg[index]) / delta
      const tempRightSlope = (tempStepPos[index] - identityValue) / delta
      expect(Math.abs(tempRightSlope - tempLeftSlope)).toBeLessThan(1e-4)

      const tintLeftSlope = (identityValue - tintStepNeg[index]) / delta
      const tintRightSlope = (tintStepPos[index] - identityValue) / delta
      expect(Math.abs(tintRightSlope - tintLeftSlope)).toBeLessThan(1e-4)
    }

    const combined = compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: 55, hue: -45 })
    expect(combined.hasLinearGrade).toBe(true)
    expect(combined.hasWhiteBalance).toBe(true)
    const combinedWhite = multiplyMat3ColumnMajor(combined.whiteBalanceMatrix, [1, 1, 1])
    expect(linearRec709Luma(combinedWhite)).toBeCloseTo(1, 6)
    expect(combined.whiteBalanceMatrix).not.toEqual(compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: 55 }).whiteBalanceMatrix)
    expect(combined.whiteBalanceMatrix).not.toEqual(compileColorGrade({ ...DEFAULT_COLOR_GRADING, hue: -45 }).whiteBalanceMatrix)
  })

  it('compiles linear saturation multiplier spanning true monochrome to 2x chroma', () => {
    const monochrome = compileColorGrade({ ...DEFAULT_COLOR_GRADING, saturation: -100 })
    expect(monochrome.hasLinearGrade).toBe(true)
    expect(monochrome.saturation).toBe(0)

    const desaturated = compileColorGrade({ ...DEFAULT_COLOR_GRADING, saturation: -80 })
    expect(desaturated.saturation).toBeCloseTo(0.2, 6)

    const boosted = compileColorGrade({ ...DEFAULT_COLOR_GRADING, saturation: 80 })
    expect(boosted.saturation).toBeCloseTo(1.8, 6)

    const maxBoost = compileColorGrade({ ...DEFAULT_COLOR_GRADING, saturation: 150 })
    expect(maxBoost.saturation).toBe(2)

    const delta = 1e-2
    const posStep = compileColorGrade({ ...DEFAULT_COLOR_GRADING, saturation: delta }).saturation
    const negStep = compileColorGrade({ ...DEFAULT_COLOR_GRADING, saturation: -delta }).saturation
    const leftSlope = (1 - negStep) / delta
    const rightSlope = (posStep - 1) / delta
    expect(Math.abs(rightSlope - leftSlope)).toBeLessThan(1e-6)
  })

  it('compiles normalized skinWhiteningAmount and combines cleanly with linear and sharpness grades', () => {
    expect(compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: 0 })).toBe(NEUTRAL_COLOR_GRADE)
    expect(compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: -10 })).toBe(NEUTRAL_COLOR_GRADE)
    expect(compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: Number.NaN })).toBe(NEUTRAL_COLOR_GRADE)
    expect(compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: Number.POSITIVE_INFINITY })).toBe(NEUTRAL_COLOR_GRADE)

    const forty = compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: 40 })
    const fortyAgain = compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: 40 })
    expect(forty).not.toBe(NEUTRAL_COLOR_GRADE)
    expect(forty).not.toBe(fortyAgain)
    expect(forty.hasPointGrade).toBe(true)
    expect(forty.hasLinearGrade).toBe(false)
    expect(forty.hasWhiteBalance).toBe(false)
    expect(forty.isEffective).toBe(true)
    expect(forty.skinWhiteningAmount).toBeCloseTo(0.4, 6)
    expect(forty.sharpnessAmount).toBe(0)

    const full = compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: 100 })
    expect(full.skinWhiteningAmount).toBe(1)

    const clamped = compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: 150 })
    expect(clamped.skinWhiteningAmount).toBe(1)

    const withLinear = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 25, skinWhitening: 60 })
    expect(withLinear.hasPointGrade).toBe(true)
    expect(withLinear.hasLinearGrade).toBe(true)
    expect(withLinear.isEffective).toBe(true)
    expect(withLinear.skinWhiteningAmount).toBeCloseTo(0.6, 6)
    expect(withLinear.exposureScale).toBeGreaterThan(1)

    const withSharpness = compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: 50, sharpness: 50 })
    expect(withSharpness.hasPointGrade).toBe(true)
    expect(withSharpness.hasLinearGrade).toBe(false)
    expect(withSharpness.isEffective).toBe(true)
    expect(withSharpness.skinWhiteningAmount).toBeCloseTo(0.5, 6)
    expect(withSharpness.sharpnessAmount).toBeCloseTo(1.0, 6)
  })

  it('compiles sharpness separately from point grading', () => {
    const sharpenOnly = compileColorGrade({ ...DEFAULT_COLOR_GRADING, sharpness: 50 })
    expect(sharpenOnly.hasPointGrade).toBe(false)
    expect(sharpenOnly.hasLinearGrade).toBe(false)
    expect(sharpenOnly.hasWhiteBalance).toBe(false)
    expect(sharpenOnly.isEffective).toBe(true)
    expect(sharpenOnly.sharpnessAmount).toBeCloseTo(1.0, 6)

    const maxSharpness = compileColorGrade({ ...DEFAULT_COLOR_GRADING, sharpness: 100 })
    expect(maxSharpness.sharpnessAmount).toBeCloseTo(2.0, 6)
  })
})
