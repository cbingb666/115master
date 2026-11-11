import { Core } from '@115master/drive115'
import { expect, it } from 'vitest'
import { failure, success } from './results.ts'
import { RequestControlError } from './runtime/requestControl.ts'

it('filters nested credentials in both result representations while retaining business fields', () => {
  const response = success({
    state: true,
    data: [{
      'filename': 'fixture.txt',
      'Cookie': 'fixture-cookie',
      'auth_cookie': { name: 'fixture', value: 'fixture-value' },
      'Set-Cookie': 'fixture-set-cookie',
      'accessKeySecret': 'fixture-oss',
      'access_token': 'fixture-access-token',
      'refreshToken': 'fixture-refresh-token',
      'Password': 'fixture-password',
      'secret': 'fixture-archive-password',
      'callback_var': 'fixture-callback',
      'raw': { note: 'fixture-raw' },
    }],
  })
  const expected = { result: { state: true, data: [{ filename: 'fixture.txt' }] } }
  expect(response.structuredContent).toEqual(expected)
  expect(response.content).toEqual([{ type: 'text', text: JSON.stringify(expected) }])
  expect(response.isError).toBeUndefined()
})

it('retains safe control metadata through Drive115 wrappers without exposing raw errors', () => {
  const control = new RequestControlError('RATE_LIMITED', 'fixture-cookie-never-print', {
    action: 'wait',
    retryable: true,
    statusCode: 429,
    requestSent: true,
    retryAfterSeconds: 300,
    resumeAt: '2030-01-01T00:05:00.000Z',
  })
  const wrapped = Core.toDrive115Error(control)
  const response = failure(wrapped)
  expect(response.structuredContent.error).toMatchObject({ code: 'RATE_LIMITED', action: 'wait', requestSent: true, retryAfterSeconds: 300, resumeAt: '2030-01-01T00:05:00.000Z' })
  expect(response.structuredContent.error.message).toContain('先核对结果')
  expect(JSON.stringify(response)).not.toContain('fixture-cookie')
})

it('marks a false Drive115 state as an error while preserving its status and retry metadata', () => {
  const payload = { state: false, code: 42, action: 'retry', resumeId: 'fixture-id' }
  const response = success(payload)
  expect(response).toMatchObject({ isError: true, structuredContent: { result: payload } })
  expect(response.content).toEqual([{ type: 'text', text: JSON.stringify({ result: payload }) }])
})

it('projects a verification error without forwarding its message or verification URL', () => {
  const error = new Core.Drive115Error('fixture-sensitive-message', Core.Drive115ErrorCode.CaptchaRequired, {
    details: { verifyUrl: 'https://example.test/?token=fixture-sensitive-url' },
  })
  const response = failure(error)
  expect(response).toMatchObject({ isError: true, structuredContent: { error: { code: 911, action: 'verify' } } })
  expect(JSON.stringify(response)).not.toContain('fixture-sensitive')
})

it('exposes only safe OSS error identifiers and locally generated policy hints', () => {
  const response = failure(new Core.Drive115Error('private-fixture', Core.Drive115ErrorCode.UploadRejected, {
    statusCode: 403,
    retryable: false,
    ossCode: 'AccessDenied',
    ossEc: '0003-00000205',
  }))
  expect(response.structuredContent.error).toMatchObject({ action: 'none', retryable: false, ossCode: 'AccessDenied', ossEc: '0003-00000205', message: expect.stringContaining('权限策略') })
  expect(JSON.stringify(response)).not.toContain('private-fixture')
  const malformed = failure(new Core.Drive115Error('private-fixture', Core.Drive115ErrorCode.UploadRejected, { ossCode: 'private-fixture', ossEc: 'private-fixture' }))
  expect(JSON.stringify(malformed)).not.toContain('private-fixture')
})
