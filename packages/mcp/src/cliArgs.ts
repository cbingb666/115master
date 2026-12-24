import process from 'node:process'
import { REQUEST_LIMITS } from '@115master/shared'

export class CliConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CliConfigError'
  }
}

/** Parse an integer CLI flag with environment fallback and inclusive bounds. */
export function integerOption(raw: string | undefined, envValue: string | undefined, fallback: number, min: number, max: number, label: string): number {
  const value = raw ?? envValue
  if (value === undefined || value === '')
    return fallback
  if (!/^\d+$/.test(value))
    throw new CliConfigError(`${label} 必须是 ${min}-${max} 的整数。`)
  const parsed = Number(value)
  if (parsed < min || parsed > max)
    throw new CliConfigError(`${label} 必须在 ${min}-${max} 之间。`)
  return parsed
}

export function requestLimitCliOptions(
  values: { 'rate-per-second'?: string, 'daily-budget'?: string },
  env: NodeJS.ProcessEnv = process.env,
) {
  return {
    ratePerSecond: integerOption(values['rate-per-second'], env.MASTER_115_RATE_PER_SECOND, 1, 1, REQUEST_LIMITS.maxConfiguredRatePerSecond, '--rate-per-second'),
    dailyBudget: integerOption(values['daily-budget'], env.MASTER_115_DAILY_BUDGET, REQUEST_LIMITS.dailyBudgetDefault, 1, REQUEST_LIMITS.dailyBudgetMax, '--daily-budget'),
  }
}
