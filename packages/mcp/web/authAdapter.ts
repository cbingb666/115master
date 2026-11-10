import type { LoginAdapter } from '@115master/login-ui'

async function call<T>(method: string, input: unknown = {}, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/auth/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  })
  const data = await response.json()
  if (!response.ok)
    throw new Error(data.error || '登录请求失败，请重试')
  return data as T
}

const image = (params: Record<string, string>) => `/image?${new URLSearchParams(params)}`
export const adapter: LoginAdapter = {
  getQrcodeToken: signal => call('getQrcodeToken', {}, signal),
  getQrcodeStatus: (token, signal) => call('getQrcodeStatus', token, signal),
  getQrcodeImage: (uid, nonce = Date.now()) => image({ kind: 'qrcode', uid, nonce: String(nonce) }),
  loginQrcode: (uid, signal) => call('loginQrcode', uid, signal),
  login: params => call('login', params),
  getCaptchaSign: signal => call('getCaptchaSign', {}, signal),
  getCaptchaImage: (kind, id = 0, nonce = Date.now()) => image({ kind, id: String(id), nonce: String(nonce) }),
  sendSms: params => call('sendSms', params),
  isSmsCaptchaRequired: result => [20026, 20028, 20038].includes(result.code),
  verify: params => call('verify', params),
  cancelClose: token => call('cancelClose', token),
  verifyCaptcha: params => call('verifyCaptcha', params),
}
