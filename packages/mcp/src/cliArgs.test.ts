import { describe, expect, it } from 'vitest'
import { CliConfigError, integerOption, requestLimitCliOptions } from './cliArgs.ts'

describe('mCP CLI request limit options', () => {
  it('defaults to 1 req/s and 10,000 daily requests', () => {
    expect(requestLimitCliOptions({}, {})).toEqual({ ratePerSecond: 1, dailyBudget: 10_000 })
  })

  it('accepts the documented 1/2 rate range and up to 15,000 daily budget', () => {
    expect(requestLimitCliOptions({ 'rate-per-second': '2', 'daily-budget': '15000' }, {})).toEqual({ ratePerSecond: 2, dailyBudget: 15_000 })
    expect(requestLimitCliOptions({}, { MASTER_115_RATE_PER_SECOND: '2', MASTER_115_DAILY_BUDGET: '12000' })).toEqual({ ratePerSecond: 2, dailyBudget: 12_000 })
    expect(requestLimitCliOptions({ 'rate-per-second': '1', 'daily-budget': '1' }, { MASTER_115_RATE_PER_SECOND: '2' })).toEqual({ ratePerSecond: 1, dailyBudget: 1 })
  })

  it('rejects non-integer and out-of-range values', () => {
    for (const value of ['0', '3', '1.5', '-1', 'abc'])
      expect(() => requestLimitCliOptions({ 'rate-per-second': value }, {})).toThrow(CliConfigError)
    for (const value of ['0', '15001', '2.5', 'abc'])
      expect(() => requestLimitCliOptions({ 'daily-budget': value }, {})).toThrow(CliConfigError)
    expect(integerOption(undefined, '', 10000, 1, 15000, '--daily-budget')).toBe(10000)
  })
})
