import { afterEach, describe, expect, it, vi } from 'vitest'
import { adapter } from '../authAdapter.ts'

function jsonResponse(payload: unknown, ok = true, status = ok ? 200 : 400): Response {
  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(payload),
  } as unknown as Response
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('mcp web authAdapter', () => {
  it('forwards all POST auth endpoints with JSON headers, serialized payload, and AbortSignal', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse({ ok: true }))
    const controller = new AbortController()
    const token = { uid: 'u1', time: '1700000000', sign: 's1', qrcode: 'q1' }
    const loginParams = { account: '13800138000', password: 'secret', remember: true }
    const smsParams = { userId: 'u1', template: 'verify_code' as const }
    const verifyParams = { userId: 'u1', code: '123456', codeId: 'cid-1', ssoMode: 'mode-1' }
    const captchaParams = { code: '0123', sign: 'cap-sign' }

    await adapter.getQrcodeToken(controller.signal)
    await adapter.getQrcodeStatus(token, controller.signal)
    await adapter.loginQrcode('u1', controller.signal)
    await adapter.login(loginParams)
    await adapter.getCaptchaSign(controller.signal)
    await adapter.sendSms(smsParams)
    await adapter.verify(verifyParams)
    await adapter.cancelClose('close-token-1')
    await adapter.verifyCaptcha(captchaParams)

    const expectedCalls: Array<[string, unknown, AbortSignal | undefined]> = [
      ['/auth/getQrcodeToken', {}, controller.signal],
      ['/auth/getQrcodeStatus', token, controller.signal],
      ['/auth/loginQrcode', 'u1', controller.signal],
      ['/auth/login', loginParams, undefined],
      ['/auth/getCaptchaSign', {}, controller.signal],
      ['/auth/sendSms', smsParams, undefined],
      ['/auth/verify', verifyParams, undefined],
      ['/auth/cancelClose', 'close-token-1', undefined],
      ['/auth/verifyCaptcha', captchaParams, undefined],
    ]

    expect(fetchSpy).toHaveBeenCalledTimes(expectedCalls.length)
    expectedCalls.forEach(([url, body, signal], index) => {
      expect(fetchSpy).toHaveBeenNthCalledWith(index + 1, url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })
    })
  })

  it('builds qrcode and captcha image query URLs with explicit and default parameters', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1700000123456)

    expect(adapter.getQrcodeImage('uid-9', 42)).toBe('/image?kind=qrcode&uid=uid-9&nonce=42')
    expect(adapter.getQrcodeImage('uid-9')).toBe('/image?kind=qrcode&uid=uid-9&nonce=1700000123456')

    expect(adapter.getCaptchaImage('prompt')).toBe('/image?kind=prompt&id=0&nonce=1700000123456')
    expect(adapter.getCaptchaImage('single', 7, 99)).toBe('/image?kind=single&id=7&nonce=99')
  })

  it('identifies SMS captcha-required codes [20026, 20028, 20038] accurately', () => {
    for (const code of [20026, 20028, 20038])
      expect(adapter.isSmsCaptchaRequired({ state: false, code, message: '', raw: {} })).toBe(true)

    for (const code of [0, 20025, 20027, 20039, 500])
      expect(adapter.isSmsCaptchaRequired({ state: false, code, message: '', raw: {} })).toBe(false)
  })

  it('surfaces backend error messages and falls back to default copy when error is absent', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ error: '登录会话已失效' }, false, 401))
      .mockResolvedValueOnce(jsonResponse({}, false, 500))

    await expect(adapter.getCaptchaSign()).rejects.toThrow('登录会话已失效')
    await expect(adapter.getQrcodeToken()).rejects.toThrow('登录请求失败，请重试')
  })
})
