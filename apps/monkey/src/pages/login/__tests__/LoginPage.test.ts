// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'

const mocks = vi.hoisted(() => ({
  auth: {
    login: vi.fn(),
    getQrcodeToken: vi.fn(),
    getQrcodeStatus: vi.fn(),
    loginQrcode: vi.fn(),
    getQrcodeImage: vi.fn(() => 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='),
    getCaptchaSign: vi.fn(),
    getCaptchaImage: vi.fn(() => 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='),
    sendSms: vi.fn(),
    isSmsCaptchaRequired: vi.fn(),
    verify: vi.fn(),
    cancelClose: vi.fn(),
  },
}))

vi.mock('@/utils/drive115Instance', () => ({ drive115: { auth: mocks.auth } }))
vi.mock('@/app/login', () => ({
  DEFAULT_LOGIN_REASON: '登录 115 后即可继续使用 MasterApp。',
  resolveLoginRedirect: () => '/',
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: { reason: '请重新登录' } }),
  useRouter: () => ({ replace: vi.fn().mockResolvedValue(undefined) }),
}))

const { default: LoginPage } = await import('../LoginPage')
const apps: ReturnType<typeof createApp>[] = []

afterEach(() => apps.splice(0).forEach(app => app.unmount()))

function button(root: HTMLElement, label: string) {
  return [...root.querySelectorAll('button')]
    .find(item => item.textContent?.trim() === label) as HTMLButtonElement | undefined
}

async function settle() {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

beforeEach(() => {
  mocks.auth.verify.mockReset()
  mocks.auth.sendSms.mockReset().mockResolvedValue({ state: true })
  mocks.auth.login.mockReset()
  mocks.auth.getQrcodeToken.mockReset().mockResolvedValue({
    uid: 'uid',
    time: '1',
    sign: 'sign',
    qrcode: 'value',
  })
  mocks.auth.getQrcodeStatus.mockReset().mockImplementation((_token, signal: AbortSignal) => (
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  ))
  mocks.auth.getCaptchaSign.mockReset().mockResolvedValue('captcha-sign')
})

it.each(['sms', 'two-factor'])('%s 错码后仍可重发短信并修正验证码登录', async (kind) => {
  const challenge = { kind, userId: 'user', codeId: 'challenge', ssoMode: 'mode', raw: {} }
  const failure = { kind: 'error', code: 1, message: '验证码错误', field: 'code', raw: {} }
  const success = { kind: 'success', message: '认证完成', raw: {} }
  mocks.auth.login.mockResolvedValueOnce(challenge)
  const submit = kind === 'sms' ? mocks.auth.login : mocks.auth.verify
  submit.mockResolvedValueOnce(failure).mockResolvedValueOnce(success)
  const root = document.createElement('div')
  const app = createApp(LoginPage)
  apps.push(app)
  app.mount(root)
  await settle()
  button(root, '账号登录')!.click()
  await nextTick()
  const input = (selector: string, value: string) => {
    const element = root.querySelector<HTMLInputElement>(selector)!
    element.value = value
    element.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const confirm = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()
  }
  input('[name="username"]', '115')
  input('[name="password"]', 'secret')
  await confirm()
  input('[autocomplete="one-time-code"]', '000000')
  await confirm()
  expect(root.querySelector('[role="alert"]')?.textContent).toBe('验证码错误')
  button(root, '获取验证码')!.click()
  await settle()
  expect(mocks.auth.sendSms).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user' }))
  input('[autocomplete="one-time-code"]', '123456')
  await confirm()
  expect(root.querySelector('[data-title]')?.textContent).toBe('登录成功')
  expect(submit).toHaveBeenLastCalledWith(expect.objectContaining(kind === 'sms'
    ? { smsCode: '123456' }
    : { userId: 'user', codeId: 'challenge', ssoMode: 'mode', code: '123456' }))
})

it('从账号登录错误进入点选验证码，并携带选择结果重试', async () => {
  mocks.auth.login
    .mockResolvedValueOnce({
      kind: 'captcha',
      code: 10098,
      message: '请输入验证码',
      raw: {},
    })
    .mockResolvedValueOnce({
      kind: 'error',
      code: 1,
      message: '测试结束',
      field: 'account',
      raw: {},
    })

  const root = document.createElement('div')
  const app = createApp(LoginPage)
  app.mount(root)
  await settle()

  button(root, '账号登录')?.click()
  await nextTick()

  const account = root.querySelector<HTMLInputElement>('[name="username"]')!
  const password = root.querySelector<HTMLInputElement>('[name="password"]')!
  account.value = '115'
  account.dispatchEvent(new Event('input', { bubbles: true }))
  password.value = 'secret'
  password.dispatchEvent(new Event('input', { bubbles: true }))
  root.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()

  expect(root.querySelector('[data-title]')?.textContent).toBe('安全验证码')
  root.querySelector<HTMLButtonElement>('[title="选择候选文字 2"]')?.click()
  root.querySelector<HTMLButtonElement>('[title="选择候选文字 1"]')?.click()
  button(root, '确认验证')?.click()
  await settle()

  expect(mocks.auth.login).toHaveBeenCalledTimes(2)
  expect(mocks.auth.login.mock.calls[1]?.[0]).toMatchObject({
    account: '115',
    password: 'secret',
    captcha: { code: '10', sign: 'captcha-sign' },
  })

  app.unmount()
})
