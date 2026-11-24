import { describe, expect, it } from 'vitest'
import {
  clampGradingValue,
  COLOR_GRADING_SPECS,
  compileColorGrade,
  DEFAULT_COLOR_GRADING,
  isGradingModified,
  isGradingVisuallyActive,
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

describe('colorParams', () => {
  it('exposes the 10 expected parameter specs and frozen defaults', () => {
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
      'skinRange',
    ])
    expect(COLOR_GRADING_SPECS.brightness).toEqual({ name: '亮度', defaultValue: 0, min: -100, max: 100, step: 1 })
    expect(COLOR_GRADING_SPECS.sharpness).toEqual({ name: '锐化', defaultValue: 0, min: 0, max: 100, step: 1 })
    expect(COLOR_GRADING_SPECS.skinWhitening).toEqual({ name: '美白强度', defaultValue: 0, min: 0, max: 100, step: 1 })
    expect(COLOR_GRADING_SPECS.skinRange).toEqual({ name: '肤色范围', defaultValue: 50, min: 1, max: 100, step: 1 })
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
      skinRange: 50,
    })
  })

  it('clamps out-of-range inputs and falls back to defaultValue for non-finite values', () => {
    expect(clampGradingValue('brightness', 42)).toBe(42)
    expect(clampGradingValue('brightness', -150)).toBe(-100)
    expect(clampGradingValue('brightness', 150)).toBe(100)
    expect(Object.is(clampGradingValue('brightness', -0), 0)).toBe(true)

    expect(clampGradingValue('sharpness', -10)).toBe(0)
    expect(clampGradingValue('sharpness', 120)).toBe(100)
    expect(clampGradingValue('skinRange', 0)).toBe(1)
    expect(clampGradingValue('skinRange', 200)).toBe(100)

    expect(clampGradingValue('brightness', Number.NaN)).toBe(0)
    expect(clampGradingValue('contrast', Number.POSITIVE_INFINITY)).toBe(0)
    expect(clampGradingValue('saturation', Number.NEGATIVE_INFINITY)).toBe(0)
    expect(clampGradingValue('skinRange', Number.NaN)).toBe(50)
    expect(clampGradingValue('skinRange', Number.POSITIVE_INFINITY)).toBe(50)
  })

  it('distinguishes visually active grading from skinRange-only modifications', () => {
    expect(isGradingVisuallyActive(DEFAULT_COLOR_GRADING)).toBe(false)
    expect(isGradingModified(DEFAULT_COLOR_GRADING)).toBe(false)

    const skinRangeOnly = { ...DEFAULT_COLOR_GRADING, skinRange: 90 }
    expect(isGradingVisuallyActive(skinRangeOnly)).toBe(false)
    expect(isGradingModified(skinRangeOnly)).toBe(true)

    const withWhitening = { ...DEFAULT_COLOR_GRADING, skinWhitening: 10, skinRange: 50 }
    expect(isGradingVisuallyActive(withWhitening)).toBe(true)
    expect(isGradingModified(withWhitening)).toBe(true)

    const withSharpness = { ...DEFAULT_COLOR_GRADING, sharpness: 1 }
    expect(isGradingVisuallyActive(withSharpness)).toBe(true)
    expect(isGradingModified(withSharpness)).toBe(true)

    const sanitizedToDefault = { ...DEFAULT_COLOR_GRADING, brightness: Number.NaN, sharpness: -5 }
    expect(isGradingVisuallyActive(sanitizedToDefault)).toBe(false)
    expect(isGradingModified(sanitizedToDefault)).toBe(false)
  })
})

describe('compileColorGrade', () => {
  it('returns the frozen NEUTRAL_COLOR_GRADE singleton when visually neutral', () => {
    expect(Object.isFrozen(NEUTRAL_COLOR_GRADE)).toBe(true)
    expect(NEUTRAL_COLOR_GRADE).toEqual({
      hasPointGrade: false,
      isEffective: false,
      brightness: [1, 1, 0],
      contrast: [1, 0],
      highlightsDelta: 0,
      shadowsDelta: 0,
      colorTempGain: [1, 1, 1],
      hueGain: [1, 1, 1],
      hueOffset: [0, 0, 0],
      saturationMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      saturationOffset: 0,
      skinWhiteningEnabled: false,
      skinWhiteningCurve: [1, 1],
      skinWhiteningGain: [1, 1, 1],
      sharpnessAmount: 0,
    })

    expect(compileColorGrade(DEFAULT_COLOR_GRADING)).toBe(NEUTRAL_COLOR_GRADE)
    expect(compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinRange: 100 })).toBe(NEUTRAL_COLOR_GRADE)
    expect(compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: Number.NaN, sharpness: -20 })).toBe(NEUTRAL_COLOR_GRADE)
  })

  it('compiles brightness LGG coefficients for positive and negative values', () => {
    const brighter = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 50 })
    expect(brighter.hasPointGrade).toBe(true)
    expect(brighter.isEffective).toBe(true)
    expect(brighter.brightness[0]).toBeCloseTo(1.225, 6)
    expect(brighter.brightness[1]).toBeCloseTo(0.8, 6)
    expect(brighter.brightness[2]).toBeCloseTo(-0.025, 6)

    const darker = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: -50 })
    expect(darker.brightness[0]).toBeCloseTo(0.775, 6)
    expect(darker.brightness[1]).toBeCloseTo(1.2, 6)
    expect(darker.brightness[2]).toBeCloseTo(-0.005, 6)

    const clampedHigh = compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 200 })
    expect(clampedHigh.brightness).toEqual(compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 100 }).brightness)
  })

  it('compiles contrast slope and intercept anchored around midpoint 0.5', () => {
    const high = compileColorGrade({ ...DEFAULT_COLOR_GRADING, contrast: 60 })
    expect(high.contrast[0]).toBeCloseTo(1.48, 6)
    expect(high.contrast[1]).toBeCloseTo(-0.24, 6)
    expect(0.5 * high.contrast[0] + high.contrast[1]).toBeCloseTo(0.5, 6)

    const low = compileColorGrade({ ...DEFAULT_COLOR_GRADING, contrast: -60 })
    expect(low.contrast[0]).toBeCloseTo(0.64, 6)
    expect(low.contrast[1]).toBeCloseTo(0.18, 6)
    expect(0.5 * low.contrast[0] + low.contrast[1]).toBeCloseTo(0.5, 6)
  })

  it('compiles highlights and shadows deltas', () => {
    const pos = compileColorGrade({ ...DEFAULT_COLOR_GRADING, highlights: 80, shadows: 80 })
    expect(pos.highlightsDelta).toBeCloseTo(0.16, 6)
    expect(pos.shadowsDelta).toBeCloseTo(0.12, 6)

    const neg = compileColorGrade({ ...DEFAULT_COLOR_GRADING, highlights: -80, shadows: -80 })
    expect(neg.highlightsDelta).toBeCloseTo(-0.16, 6)
    expect(neg.shadowsDelta).toBeCloseTo(-0.12, 6)
  })

  it('compiles luma-compensated BT.709 color temperature gains', () => {
    const warm = compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: 70 })
    const warmIntensity = 0.7 * 0.3
    const rawWarmR = 1 + warmIntensity * 0.8
    const rawWarmG = 1 + warmIntensity * 0.3
    const rawWarmB = 1 - warmIntensity * 0.6
    const warmComp = 1 / (0.2126 * rawWarmR + 0.7152 * rawWarmG + 0.0722 * rawWarmB)
    expect(warm.colorTempGain[0]).toBeCloseTo(rawWarmR * warmComp, 6)
    expect(warm.colorTempGain[1]).toBeCloseTo(rawWarmG * warmComp, 6)
    expect(warm.colorTempGain[2]).toBeCloseTo(rawWarmB * warmComp, 6)
    expect(
      0.2126 * warm.colorTempGain[0] + 0.7152 * warm.colorTempGain[1] + 0.0722 * warm.colorTempGain[2],
    ).toBeCloseTo(1, 6)
    expect(warm.colorTempGain[0]).toBeGreaterThan(warm.colorTempGain[2])

    const cool = compileColorGrade({ ...DEFAULT_COLOR_GRADING, colorTemp: -70 })
    const coolIntensity = 0.7 * 0.3
    const rawCoolR = 1 - coolIntensity * 0.4
    const rawCoolG = 1 - coolIntensity * 0.1
    const rawCoolB = 1 + coolIntensity * 0.6
    const coolComp = 1 / (0.2126 * rawCoolR + 0.7152 * rawCoolG + 0.0722 * rawCoolB)
    expect(cool.colorTempGain[0]).toBeCloseTo(rawCoolR * coolComp, 6)
    expect(cool.colorTempGain[1]).toBeCloseTo(rawCoolG * coolComp, 6)
    expect(cool.colorTempGain[2]).toBeCloseTo(rawCoolB * coolComp, 6)
    expect(cool.colorTempGain[2]).toBeGreaterThan(cool.colorTempGain[0])
  })

  it('compiles hue magenta and green diagonal gains and offsets', () => {
    const magenta = compileColorGrade({ ...DEFAULT_COLOR_GRADING, hue: 70 })
    const intensity = 0.7 * 0.4
    expect(magenta.hueGain[0]).toBeCloseTo(1 + intensity * 0.12, 6)
    expect(magenta.hueGain[1]).toBeCloseTo(1 - intensity * 0.08, 6)
    expect(magenta.hueGain[2]).toBeCloseTo(1 + intensity * 0.06, 6)
    expect(magenta.hueOffset[0]).toBeCloseTo(intensity * 0.01, 6)
    expect(magenta.hueOffset[1]).toBeCloseTo(-intensity * 0.015, 6)
    expect(magenta.hueOffset[2]).toBeCloseTo(intensity * 0.005, 6)

    const green = compileColorGrade({ ...DEFAULT_COLOR_GRADING, hue: -70 })
    expect(green.hueGain[0]).toBeCloseTo(1 - intensity * 0.1, 6)
    expect(green.hueGain[1]).toBeCloseTo(1 + intensity * 0.08, 6)
    expect(green.hueGain[2]).toBeCloseTo(1 - intensity * 0.05, 6)
    expect(green.hueOffset[0]).toBeCloseTo(-intensity * 0.01, 6)
    expect(green.hueOffset[1]).toBeCloseTo(intensity * 0.01, 6)
    expect(green.hueOffset[2]).toBeCloseTo(-intensity * 0.005, 6)
  })

  it('compiles column-major saturation matrix with high-saturation skin protection', () => {
    const desaturated = compileColorGrade({ ...DEFAULT_COLOR_GRADING, saturation: -80 })
    const lowMult = 1 - 0.8 * 0.9
    expect(desaturated.saturationOffset).toBeCloseTo((lowMult - 1) * 0.001, 6)
    const grayOut = multiplyMat3ColumnMajor(desaturated.saturationMatrix, [0.5, 0.5, 0.5])
    expect(grayOut[0]).toBeCloseTo(0.5, 6)
    expect(grayOut[1]).toBeCloseTo(0.5, 6)
    expect(grayOut[2]).toBeCloseTo(0.5, 6)
    const redOut = multiplyMat3ColumnMajor(desaturated.saturationMatrix, [1, 0, 0])
    expect(redOut[0]).toBeCloseTo(0.2126 * (1 - lowMult) + lowMult, 6)
    expect(redOut[1]).toBeCloseTo(0.2126 * (1 - lowMult), 6)
    expect(redOut[2]).toBeCloseTo(0.2126 * (1 - lowMult), 6)

    const moderate = compileColorGrade({ ...DEFAULT_COLOR_GRADING, saturation: 10 })
    const modMult = 1 + Math.sqrt(0.1) * 0.8
    expect(modMult).toBeLessThanOrEqual(1.3)
    expect(moderate.saturationMatrix[0]).toBeCloseTo(0.2126 * (1 - modMult) + modMult, 6)
    expect(moderate.saturationMatrix[3]).toBeCloseTo(0.7152 * (1 - modMult), 6)

    const boosted = compileColorGrade({ ...DEFAULT_COLOR_GRADING, saturation: 80 })
    const highMult = 1 + Math.sqrt(0.8) * 0.8
    const protection = 1 - (highMult - 1.3) * 0.1
    const rCoeff = 0.2126 * (1 - highMult)
    const gCoeff = 0.7152 * (1 - highMult)
    const bCoeff = 0.0722 * (1 - highMult)
    expect(boosted.saturationMatrix[0]).toBeCloseTo((rCoeff + highMult) * protection, 6)
    expect(boosted.saturationMatrix[1]).toBeCloseTo(rCoeff, 6)
    expect(boosted.saturationMatrix[2]).toBeCloseTo(rCoeff, 6)
    expect(boosted.saturationMatrix[3]).toBeCloseTo(gCoeff * protection, 6)
    expect(boosted.saturationMatrix[4]).toBeCloseTo(gCoeff + highMult, 6)
    expect(boosted.saturationMatrix[5]).toBeCloseTo(gCoeff, 6)
    expect(boosted.saturationMatrix[6]).toBeCloseTo(bCoeff, 6)
    expect(boosted.saturationMatrix[7]).toBeCloseTo(bCoeff, 6)
    expect(boosted.saturationMatrix[8]).toBeCloseTo(bCoeff + highMult, 6)
    expect(boosted.saturationOffset).toBeCloseTo((highMult - 1) * 0.001, 6)

    const boostedSample = multiplyMat3ColumnMajor(boosted.saturationMatrix, [0.8, 0.5, 0.3])
    expect(boostedSample[0]).toBeCloseTo(
      (rCoeff + highMult) * protection * 0.8 + gCoeff * protection * 0.5 + bCoeff * 0.3,
      6,
    )
    expect(boostedSample[1]).toBeCloseTo(
      rCoeff * 0.8 + (gCoeff + highMult) * 0.5 + bCoeff * 0.3,
      6,
    )
    expect(boostedSample[2]).toBeCloseTo(
      rCoeff * 0.8 + gCoeff * 0.5 + (bCoeff + highMult) * 0.3,
      6,
    )
  })

  it('compiles skin whitening curve and gain only when skinWhitening > 0', () => {
    const active = compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: 80, skinRange: 90 })
    expect(active.hasPointGrade).toBe(true)
    expect(active.skinWhiteningEnabled).toBe(true)
    expect(active.skinWhiteningCurve[0]).toBeCloseTo(1 + 0.8 * 0.05, 6)
    expect(active.skinWhiteningCurve[1]).toBeCloseTo(1 - 0.8 * 0.15 * 0.9, 6)
    expect(active.skinWhiteningGain[0]).toBeCloseTo(1 + 0.8 * 0.005, 6)
    expect(active.skinWhiteningGain[1]).toBeCloseTo(1 - 0.8 * 0.008, 6)
    expect(active.skinWhiteningGain[2]).toBeCloseTo(1 + 0.8 * 0.003, 6)
  })

  it('compiles sharpness separately from point grading', () => {
    const sharpenOnly = compileColorGrade({ ...DEFAULT_COLOR_GRADING, sharpness: 50 })
    expect(sharpenOnly.hasPointGrade).toBe(false)
    expect(sharpenOnly.isEffective).toBe(true)
    expect(sharpenOnly.sharpnessAmount).toBeCloseTo(1.0, 6)

    const maxSharpness = compileColorGrade({ ...DEFAULT_COLOR_GRADING, sharpness: 100 })
    expect(maxSharpness.sharpnessAmount).toBeCloseTo(2.0, 6)
  })
})
