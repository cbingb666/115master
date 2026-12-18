import type { LocationQueryValue } from 'vue-router'
import { router } from '@/app/router'
import { clearHistoryAccount } from '@/pages/video/data/historyAccount'

let navigating = false

/** 只允许站内绝对路径作为登录后的回跳地址。 */
export function resolveLoginRedirect(value: LocationQueryValue | LocationQueryValue[]) {
  const target = Array.isArray(value) ? value[0] : value

  if (!target || !target.startsWith('/') || target.startsWith('//') || target.startsWith('/login'))
    return '/'
  return target
}

/** 当前是否由应用主动发起重新登录导航。 */
export function isLoginNavigation() {
  return navigating
}

/** 并发会话失效收敛到同一个登录路由，并保留登录后的回跳位置。 */
export async function showLogin(message = '登录状态已失效，请重新登录后继续使用。') {
  const current = router.currentRoute.value

  if (current.name === 'login' || navigating)
    return

  const historyLocation = router.options?.history?.location
  const redirect = current.matched?.length
    ? current.fullPath
    : historyLocation && historyLocation !== '/'
      ? resolveLoginRedirect(historyLocation)
      : current.fullPath

  navigating = true
  try {
    clearHistoryAccount()
    await router.replace({
      name: 'login',
      query: {
        reason: message,
        redirect,
      },
    })
  }
  finally {
    navigating = false
  }
}
