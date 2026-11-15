export interface Rational {
  /** 分子 */
  num: number
  /** 分母 */
  den: number
}

export type TimeRounding = 'none' | 'nearest' | 'floor'

/**
 * 微秒时间基
 */
export const microsecTimebase: Rational = {
  num: 1,
  den: 1_000_000,
}

/**
 * 秒时间基
 */
export const secTimebase: Rational = {
  num: 1,
  den: 1,
}

export const millisecTimebase: Rational = {
  num: 1,
  den: 1000,
}

export function roundTimestamp(value: number, rounding: TimeRounding = 'nearest'): number {
  switch (rounding) {
    case 'none':
      return value
    case 'nearest':
      return Math.round(value)
    case 'floor':
      return Math.floor(value)
  }
}

/**
 * 时间基转换
 * @param value {number} 时间值
 * @param fromTimebase {Rational} 源时间基
 * @param toTimebase {Rational} 目标时间基
 * @param rounding 目标单位的取整规则，默认保留原值
 */
export function timebaseConvert(
  value: number,
  fromTimebase: Rational,
  toTimebase: Rational,
  rounding: TimeRounding = 'none',
): number {
  const converted = (
    (((value * fromTimebase.num) / fromTimebase.den) * toTimebase.den)
    / toTimebase.num
  )
  return roundTimestamp(converted, rounding)
}

/** 默认取整为目标单位；需要保留亚单位余量时显式传入 none。 */
export function secondsToMicroseconds(seconds: number, rounding: TimeRounding = 'nearest'): number {
  return timebaseConvert(seconds, secTimebase, microsecTimebase, rounding)
}

export function microsecondsToSeconds(microseconds: number): number {
  return timebaseConvert(microseconds, microsecTimebase, secTimebase)
}

export function secondsToMilliseconds(seconds: number, rounding: TimeRounding = 'nearest'): number {
  return timebaseConvert(seconds, secTimebase, millisecTimebase, rounding)
}

export function millisecondsToSeconds(milliseconds: number): number {
  return timebaseConvert(milliseconds, millisecTimebase, secTimebase)
}
