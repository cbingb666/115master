import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { errorFeedback, formatError } from '../errorFeedback'

class MediaErrorStub {
  constructor(
    readonly code: number,
    readonly message: string,
  ) {}
}

beforeEach(() => {
  vi.stubGlobal('MediaError', MediaErrorStub)
})

afterEach(() => vi.unstubAllGlobals())

describe('error feedback adapter', () => {
  it('formats application and media errors outside the UI package', () => {
    expect(formatError(new Error('boom'))).toBe('Error: boom')
    expect(formatError(new MediaErrorStub(2, 'offline'))).toBe('Network Error')
    expect(formatError('failed')).toBe('failed')
  })

  it('provides inline details without alerts or clipboard writes', () => {
    const error = new Error('boom')
    error.stack = 'stack'
    expect(errorFeedback(error)).toEqual({ message: 'Error: boom', detailLabel: '查看错误', detailText: 'stack' })
    expect(errorFeedback('failed')).toEqual({ message: 'failed' })
  })
})
