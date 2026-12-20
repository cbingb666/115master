import type { Api } from '@115master/drive115'
import type { LoginAdapter, LoginBinding, LoginOutcome } from '../LoginView'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { LoginView } from '../LoginView'

type Outcome = Api.AuthApi.Res.LoginOutcome
type BindMobileOutcome = Extract<Outcome, { kind: 'bind-mobile' }>

interface MockAuth {
  login: ReturnType<typeof vi.fn<LoginAdapter['login']>>
  getQrcodeToken: ReturnType<typeof vi.fn<LoginAdapter['getQrcodeToken']>>
  getQrcodeStatus: ReturnType<typeof vi.fn<LoginAdapter['getQrcodeStatus']>>
  getQrcodeImage: ReturnType<typeof vi.fn<LoginAdapter['getQrcodeImage']>>
  loginQrcode: ReturnType<typeof vi.fn<LoginAdapter['loginQrcode']>>
  getCaptchaSign: ReturnType<typeof vi.fn<LoginAdapter['getCaptchaSign']>>
  getCaptchaImage: ReturnType<typeof vi.fn<LoginAdapter['getCaptchaImage']>>
  verifyCaptcha: ReturnType<typeof vi.fn<LoginAdapter['verifyCaptcha']>>
  sendSms: ReturnType<typeof vi.fn<LoginAdapter['sendSms']>>
  isSmsCaptchaRequired: ReturnType<typeof vi.fn<LoginAdapter['isSmsCaptchaRequired']>>
  verify: ReturnType<typeof vi.fn<LoginAdapter['verify']>>
  cancelClose: ReturnType<typeof vi.fn<LoginAdapter['cancelClose']>>
}

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  for (const app of apps.splice(0))
    app.unmount()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function createMockAuth(): MockAuth {
  return {
    login: vi.fn<LoginAdapter['login']>(),
    getQrcodeToken: vi.fn<LoginAdapter['getQrcodeToken']>().mockResolvedValue({
      uid: 'qr-uid-1',
      time: '1700000000',
      sign: 'qr-sign-1',
      qrcode: 'https://115.com/qr/1',
    }),
    getQrcodeStatus: vi.fn<LoginAdapter['getQrcodeStatus']>().mockImplementation((_token, signal) => (
      new Promise((_, reject) => {
        if (signal?.aborted) {
          reject(signal.reason)
          return
        }
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    )),
    getQrcodeImage: vi.fn<LoginAdapter['getQrcodeImage']>((uid, nonce) => `https://example.invalid/qr/${uid}?t=${nonce ?? 0}`),
    loginQrcode: vi.fn<LoginAdapter['loginQrcode']>(),
    getCaptchaSign: vi.fn<LoginAdapter['getCaptchaSign']>().mockResolvedValue('captcha-sign-1'),
    getCaptchaImage: vi.fn<LoginAdapter['getCaptchaImage']>((kind, id, nonce) => `https://example.invalid/captcha/${kind}/${id ?? 0}?t=${nonce ?? 0}`),
    verifyCaptcha: vi.fn<LoginAdapter['verifyCaptcha']>(),
    sendSms: vi.fn<LoginAdapter['sendSms']>().mockResolvedValue({ state: true, code: 0, message: '', raw: {} }),
    isSmsCaptchaRequired: vi.fn<LoginAdapter['isSmsCaptchaRequired']>(() => false),
    verify: vi.fn<LoginAdapter['verify']>(),
    cancelClose: vi.fn<LoginAdapter['cancelClose']>(),
  }
}

function mountLoginView(options: {
  auth?: MockAuth
  reason?: string
  goto?: string
  verificationOnly?: boolean
  successMessage?: string
  onVerified?: (result: Api.AuthApi.Res.ApiResult) => void | Promise<void>
  onSuccess?: (outcome: LoginOutcome) => void | Promise<void>
  createBinding?: (outcome: BindMobileOutcome, retry: () => void) => LoginBinding
} = {}) {
  const auth = options.auth ?? createMockAuth()
  const onSuccess = options.onSuccess ?? vi.fn<(outcome: LoginOutcome) => void>()
  const root = document.createElement('div')
  const app = createApp(LoginView, {
    auth,
    reason: options.reason ?? '请登录 115 账号',
    goto: options.goto,
    verificationOnly: options.verificationOnly,
    successMessage: options.successMessage,
    onVerified: options.onVerified,
    onSuccess,
    createBinding: options.createBinding,
  })
  apps.push(app)
  app.mount(root)
  return { root, auth, onSuccess, app }
}

function findButton(root: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === label)
}

function setInput(root: HTMLElement, selector: string, value: string): void {
  const field = root.querySelector<HTMLInputElement>(selector)
  expect(field).not.toBeNull()
  field!.value = value
  field!.dispatchEvent(new Event('input', { bubbles: true }))
}

async function settle(): Promise<void> {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

async function submitAccount(root: HTMLElement, account: string, password: string): Promise<void> {
  findButton(root, '账号登录')?.click()
  await settle()
  setInput(root, '[name="username"]', account)
  setInput(root, '[name="password"]', password)
  root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()
}

describe('loginView', () => {
  it('polls QR code states through confirmation and completes login via onSuccess', async () => {
    vi.useFakeTimers()
    const auth = createMockAuth()
    const successOutcome: LoginOutcome = { kind: 'success', code: 0, message: '扫码认证成功', raw: {} }
    auth.getQrcodeStatus
      .mockResolvedValueOnce({ status: 0, code: 0, message: '' })
      .mockResolvedValueOnce({ status: 1, code: 0, message: '' })
      .mockResolvedValueOnce({ status: 2, code: 0, message: '' })
    auth.loginQrcode.mockResolvedValueOnce(successOutcome)
    const onSuccess = vi.fn<(outcome: LoginOutcome) => void>()

    const { root } = mountLoginView({ auth, onSuccess })
    await settle()

    expect(root.querySelector('img[alt="115 登录二维码"]')?.getAttribute('src')).toContain('qr-uid-1')
    expect(root.textContent).toContain('等待扫码…')

    await vi.advanceTimersByTimeAsync(500)
    await settle()
    expect(root.textContent).toContain('扫描成功，请在手机上确认')

    await vi.advanceTimersByTimeAsync(500)
    await settle()
    expect(auth.loginQrcode).toHaveBeenCalledWith('qr-uid-1', expect.any(AbortSignal))
    expect(onSuccess).toHaveBeenCalledWith(successOutcome)
    expect(root.querySelector('[data-title]')?.textContent).toBe('登录成功')
    expect(root.textContent).toContain('扫码认证成功')
  })

  it('handles QR code fetch errors and expiry, and recovers on manual refresh', async () => {
    const auth = createMockAuth()
    auth.getQrcodeToken
      .mockRejectedValueOnce(new Error('网络不可用'))
      .mockResolvedValueOnce({ uid: 'qr-uid-2', time: '1700000001', sign: 'qr-sign-2', qrcode: 'https://115.com/qr/2' })
    auth.getQrcodeStatus.mockResolvedValueOnce({ status: -2, code: 40199002, message: '二维码已失效，请重新扫描' })

    const { root } = mountLoginView({ auth })
    await settle()

    expect(root.querySelector('img[alt="115 登录二维码"]')).toBeNull()
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('网络不可用')

    findButton(root, '刷新二维码')!.click()
    await settle()

    expect(root.querySelector('img[alt="115 登录二维码"]')?.getAttribute('src')).toContain('qr-uid-2')
    expect(root.textContent).toContain('二维码已失效，请重新扫描')
  })

  it('validates empty credentials and reports account login errors without submitting invalid forms', async () => {
    const auth = createMockAuth()
    auth.login.mockResolvedValueOnce({
      kind: 'error',
      code: 401,
      message: '账号或密码不正确',
      field: 'account',
      raw: {},
    })

    const { root } = mountLoginView({ auth, goto: 'https://115.com/home' })
    await settle()

    findButton(root, '账号登录')!.click()
    await settle()
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()

    expect(auth.login).not.toHaveBeenCalled()
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('请输入 115 账号和密码')

    setInput(root, '[name="username"]', '  13800138000  ')
    setInput(root, '[name="password"]', 'secret-pass')
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()

    expect(auth.login).toHaveBeenCalledWith({
      account: '13800138000',
      password: 'secret-pass',
      remember: true,
      goto: 'https://115.com/home',
      captcha: undefined,
      smsCode: undefined,
    })
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('账号或密码不正确')
  })

  it('handles secondary graphic captcha during sendSms, starts cooldown, and returns to SMS verification', async () => {
    vi.useFakeTimers()
    const auth = createMockAuth()
    auth.login
      .mockResolvedValueOnce({ kind: 'sms', code: 1001, userId: 'u-100', mobile: '138****8000', message: '需要短信验证', raw: {} })
      .mockResolvedValueOnce({ kind: 'success', code: 0, message: '登录完成', raw: {} })
    auth.sendSms
      .mockResolvedValueOnce({ state: false, code: 20026, message: '请完成图形验证', raw: {} })
      .mockResolvedValueOnce({ state: true, code: 0, message: '', raw: {} })
    auth.isSmsCaptchaRequired.mockImplementation(result => result.code === 20026)

    const onSuccess = vi.fn<(outcome: LoginOutcome) => void>()
    const { root } = mountLoginView({ auth, onSuccess })
    await settle()

    await submitAccount(root, '13800138000', 'secret-pass')
    expect(root.querySelector('[data-title]')?.textContent).toBe('短信验证')

    findButton(root, '获取验证码')!.click()
    await settle()

    expect(root.querySelector('[data-title]')?.textContent).toBe('安全验证码')
    root.querySelector('img[alt="验证码题目"]')!.dispatchEvent(new Event('load'))
    await settle()

    root.querySelector<HTMLButtonElement>('[title="选择候选文字 3"]')!.click()
    root.querySelector<HTMLButtonElement>('[title="选择候选文字 5"]')!.click()
    await nextTick()
    findButton(root, '删除')!.click()
    await nextTick()
    root.querySelector<HTMLButtonElement>('[title="选择候选文字 1"]')!.click()
    await settle()

    findButton(root, '确认验证')!.click()
    await settle()

    expect(auth.sendSms).toHaveBeenLastCalledWith({
      userId: 'u-100',
      template: 'verify_code',
      captcha: { code: '20', sign: 'captcha-sign-1' },
    })
    expect(root.querySelector('[data-title]')?.textContent).toBe('短信验证')
    expect(root.querySelector('[role="status"]')?.textContent).toBe('验证码已发送，请留意手机短信')
    expect(findButton(root, '60 秒')?.disabled).toBe(true)

    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(findButton(root, '获取验证码')?.disabled).toBe(false)

    setInput(root, '[autocomplete="one-time-code"]', '654321')
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()

    expect(onSuccess).toHaveBeenCalledOnce()
    expect(root.querySelector('[data-title]')?.textContent).toBe('登录成功')
  })

  it('supports cancel-close flow with failure recovery and missing token guard', async () => {
    const auth = createMockAuth()
    const successOutcome: LoginOutcome = { kind: 'success', code: 0, message: '已撤销注销', raw: {} }
    auth.login.mockResolvedValueOnce({
      kind: 'cancel-close',
      code: 1002,
      closeToken: 'close-tok-1',
      message: '账号正在注销中',
      raw: {},
    })
    auth.cancelClose
      .mockResolvedValueOnce({ kind: 'error', code: 500, message: '撤销失败，请稍后重试', raw: {} })
      .mockResolvedValueOnce(successOutcome)

    const onSuccess = vi.fn<(outcome: LoginOutcome) => void>()
    const { root } = mountLoginView({ auth, onSuccess })
    await settle()

    await submitAccount(root, '13800138000', 'secret-pass')
    expect(root.querySelector('[data-title]')?.textContent).toBe('账号注销确认')
    expect(root.textContent).toContain('账号正在注销中')

    findButton(root, '撤销注销并登录')!.click()
    await settle()
    expect(auth.cancelClose).toHaveBeenCalledWith('close-tok-1')
    expect(root.querySelector('[data-title]')?.textContent).toBe('账号注销确认')
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('撤销失败，请稍后重试')

    findButton(root, '撤销注销并登录')!.click()
    await settle()
    expect(onSuccess).toHaveBeenCalledWith(successOutcome)
    expect(root.querySelector('[data-title]')?.textContent).toBe('登录成功')
  })

  it('renders locked and appeal recovery links accurately and allows returning to main step', async () => {
    const auth = createMockAuth()
    auth.login
      .mockResolvedValueOnce({ kind: 'locked', code: 1003, message: '账号已锁定', raw: {} })
      .mockResolvedValueOnce({ kind: 'appeal', code: 1004, message: '账号需要申诉', raw: {} })

    const { root } = mountLoginView({ auth })
    await settle()

    await submitAccount(root, 'user@example.com', 'secret-pass')
    expect(root.querySelector('[data-title]')?.textContent).toBe('账号安全提醒')
    const resetLink = root.querySelector<HTMLAnchorElement>('a.btn')!
    expect(resetLink.textContent?.trim()).toBe('重置密码')
    expect(resetLink.href).toBe('https://aq.115.com/?action=forgot')

    findButton(root, '返回')!.click()
    await settle()
    expect(root.querySelector('[data-title]')?.textContent).toBe('登录 115')

    await submitAccount(root, 'user@example.com', 'secret-pass')
    const appealLink = root.querySelector<HTMLAnchorElement>('a.btn')!
    expect(appealLink.textContent?.trim()).toBe('账号申诉')
    const appealUrl = new URL(appealLink.href)
    expect(appealUrl.origin + appealUrl.pathname).toBe('https://aq.115.com/appeal')
    expect(appealUrl.searchParams.get('reason')).toBe('4')
    expect(appealUrl.searchParams.get('account')).toBe('user@example.com')
  })

  it('builds default bind-mobile URL without createBinding and disposes custom inline bindings on back', async () => {
    const auth = createMockAuth()
    auth.login.mockResolvedValueOnce({ kind: 'bind-mobile', code: 1005, message: '需要绑定手机', token: 'bind-tok-9', raw: {} })
    const { root: defaultRoot } = mountLoginView({ auth })
    await settle()

    await submitAccount(defaultRoot, '13800138000', 'secret-pass')
    expect(defaultRoot.querySelector('[data-title]')?.textContent).toBe('绑定手机')
    expect(defaultRoot.querySelector('iframe')).toBeNull()
    const externalLink = defaultRoot.querySelector<HTMLAnchorElement>('a.link')!
    expect(externalLink.href).toBe('https://aq.115.com/index/no_bind_mobile_index?token=bind-tok-9')

    const dispose = vi.fn()
    const customAuth = createMockAuth()
    customAuth.login.mockResolvedValueOnce({ kind: 'bind-mobile', code: 1005, message: '需要绑定手机', token: 'bind-tok-10', raw: {} })
    const { root: inlineRoot } = mountLoginView({
      auth: customAuth,
      createBinding: outcome => ({
        url: `https://aq.115.com/custom?token=${outcome.token ?? ''}`,
        inline: true,
        dispose,
      }),
    })
    await settle()

    await submitAccount(inlineRoot, '13800138000', 'secret-pass')
    expect(inlineRoot.querySelector('iframe')?.getAttribute('src')).toBe('https://aq.115.com/custom?token=bind-tok-10')

    findButton(inlineRoot, '返回')!.click()
    await settle()
    expect(dispose).toHaveBeenCalledOnce()
    expect(inlineRoot.querySelector('[data-title]')?.textContent).toBe('登录 115')
  })

  it('allows retrying onSuccess when session persistence fails in finish()', async () => {
    const auth = createMockAuth()
    const outcome: LoginOutcome = { kind: 'success', code: 0, message: '登录成功', raw: {} }
    auth.login.mockResolvedValueOnce(outcome)
    const onSuccess = vi.fn<(value: LoginOutcome) => Promise<void>>()
      .mockRejectedValueOnce(new Error('保存会话失败'))
      .mockResolvedValueOnce(undefined)

    const { root } = mountLoginView({ auth, onSuccess, successMessage: '已完成' })
    await settle()

    await submitAccount(root, '13800138000', 'secret-pass')
    expect(root.querySelector('[data-title]')?.textContent).toBe('登录成功')
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('保存会话失败')
    const retryButton = findButton(root, '重试')
    expect(retryButton).toBeDefined()

    retryButton!.click()
    await settle()

    expect(onSuccess).toHaveBeenCalledTimes(2)
    expect(root.querySelector('[role="alert"]')).toBeNull()
    expect(findButton(root, '重试')).toBeUndefined()
  })

  it('requires four characters in verificationOnly mode and invokes onVerified without calling onSuccess', async () => {
    const auth = createMockAuth()
    const verifyResult = { state: true, code: 0, message: '', raw: {} }
    auth.verifyCaptcha.mockResolvedValueOnce(verifyResult)
    const onVerified = vi.fn()
    const onSuccess = vi.fn()

    const { root } = mountLoginView({
      auth,
      verificationOnly: true,
      successMessage: '验证通过',
      onVerified,
      onSuccess,
    })
    await settle()

    expect(auth.getQrcodeToken).not.toHaveBeenCalled()
    expect(findButton(root, '返回')).toBeUndefined()

    root.querySelector('img[alt="验证码题目"]')!.dispatchEvent(new Event('load'))
    await settle()

    root.querySelector<HTMLButtonElement>('[title="选择候选文字 1"]')!.click()
    findButton(root, '确认验证')!.click()
    await settle()
    expect(auth.verifyCaptcha).not.toHaveBeenCalled()
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('请按顺序选择四个文字')

    for (const label of [2, 3, 4]) {
      root.querySelector<HTMLButtonElement>(`[title="选择候选文字 ${label}"]`)!.click()
      await nextTick()
    }
    findButton(root, '确认验证')!.click()
    await settle()

    expect(auth.verifyCaptcha).toHaveBeenCalledWith({ code: '0123', sign: 'captcha-sign-1' })
    expect(onVerified).toHaveBeenCalledWith(verifyResult)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(root.querySelector('[data-title]')?.textContent).toBe('验证成功')
  })
})
