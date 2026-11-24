export interface ColorGradingParamSpec {
  readonly name: string
  readonly defaultValue: number
  readonly min: number
  readonly max: number
  readonly step: number
}

export const COLOR_GRADING_SPECS = {
  brightness: { name: '亮度', defaultValue: 0, min: -100, max: 100, step: 1 },
  contrast: { name: '对比度', defaultValue: 0, min: -100, max: 100, step: 1 },
  saturation: { name: '饱和度', defaultValue: 0, min: -100, max: 100, step: 1 },
  colorTemp: { name: '色温', defaultValue: 0, min: -100, max: 100, step: 1 },
  hue: { name: '色调', defaultValue: 0, min: -100, max: 100, step: 1 },
  highlights: { name: '高光', defaultValue: 0, min: -100, max: 100, step: 1 },
  shadows: { name: '阴影', defaultValue: 0, min: -100, max: 100, step: 1 },
  sharpness: { name: '锐化', defaultValue: 0, min: 0, max: 100, step: 1 },
  skinWhitening: { name: '美白强度', defaultValue: 0, min: 0, max: 100, step: 1 },
  skinRange: { name: '肤色范围', defaultValue: 50, min: 1, max: 100, step: 1 },
} as const satisfies Record<string, ColorGradingParamSpec>

export type ColorGradingKey = keyof typeof COLOR_GRADING_SPECS

export type ColorGradingValues = Readonly<Record<ColorGradingKey, number>>

const ALL_GRADING_KEYS = Object.keys(COLOR_GRADING_SPECS) as readonly ColorGradingKey[]
const VISUALLY_ACTIVE_KEYS = ALL_GRADING_KEYS.filter(key => key !== 'skinRange')

export const DEFAULT_COLOR_GRADING: ColorGradingValues = Object.freeze({
  brightness: COLOR_GRADING_SPECS.brightness.defaultValue,
  contrast: COLOR_GRADING_SPECS.contrast.defaultValue,
  saturation: COLOR_GRADING_SPECS.saturation.defaultValue,
  colorTemp: COLOR_GRADING_SPECS.colorTemp.defaultValue,
  hue: COLOR_GRADING_SPECS.hue.defaultValue,
  highlights: COLOR_GRADING_SPECS.highlights.defaultValue,
  shadows: COLOR_GRADING_SPECS.shadows.defaultValue,
  sharpness: COLOR_GRADING_SPECS.sharpness.defaultValue,
  skinWhitening: COLOR_GRADING_SPECS.skinWhitening.defaultValue,
  skinRange: COLOR_GRADING_SPECS.skinRange.defaultValue,
})

export function clampGradingValue(key: ColorGradingKey, value: number): number {
  const spec = COLOR_GRADING_SPECS[key]
  if (!Number.isFinite(value))
    return spec.defaultValue
  const clamped = Math.min(spec.max, Math.max(spec.min, value))
  return clamped === 0 ? 0 : clamped
}

export function isGradingVisuallyActive(values: ColorGradingValues): boolean {
  return VISUALLY_ACTIVE_KEYS.some(key => clampGradingValue(key, values[key]) !== COLOR_GRADING_SPECS[key].defaultValue)
}

export function isGradingModified(values: ColorGradingValues): boolean {
  return ALL_GRADING_KEYS.some(key => clampGradingValue(key, values[key]) !== COLOR_GRADING_SPECS[key].defaultValue)
}
