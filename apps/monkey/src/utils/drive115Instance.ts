import type { Core } from '@115master/drive115'
import { Crypto115, Drive115 } from '@115master/drive115'
import { FetchRequest } from '@115master/shared'
import { showCaptcha } from '@/app/captcha'
import { showLogin } from '@/app/login'
import { appLogger } from '@/utils/logger'
import { GMRequest } from '@/utils/request/gmRequest'

let captchaApi: Parameters<typeof showCaptcha>[0] | undefined

/** 主动打开 115 人机验证弹窗，供影库等已识别 captcha 错误的入口调用 */
export function openDrive115Captcha(): Promise<boolean> {
  if (!captchaApi)
    getDrive115()
  if (!captchaApi)
    return Promise.resolve(false)
  return showCaptcha(captchaApi)
}

export function handleDrive115Error(result: Core.ErrorResult) {
  if (result.action === 'relogin') {
    showLogin(result.message)
    return
  }
  if (result.action === 'verify' && captchaApi) {
    try {
      void showCaptcha(captchaApi)
        .catch(e => appLogger.error('[drive115] 人机验证弹窗失败:', e))
    }
    catch (e) {
      appLogger.error('[drive115] 人机验证弹窗失败:', e)
    }
  }
}

let instance: Drive115 | undefined

function getDrive115(): Drive115 {
  if (!instance) {
    instance = new Drive115({
      fetchRequest: new FetchRequest(),
      proApiRequest: new GMRequest(),
      logger: appLogger,
      crypto115: new Crypto115(),
      onError: handleDrive115Error,
    })
    captchaApi = instance.auth
  }
  return instance
}

/** 延迟初始化站内 Drive115 客户端，确保即使被共享 chunk 引用也不会在站外页面实例化。 */
export const drive115 = new Proxy({} as Drive115, {
  get(_target, prop) {
    const client = getDrive115()
    const value = Reflect.get(client, prop, client)
    return typeof value === 'function' ? value.bind(client) : value
  },
})
