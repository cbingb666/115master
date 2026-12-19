import type { ToastService } from '@115master/ui'
import { mountHostToast } from '@115master/ui'
import mainStyles from '@/styles/main.css?inline'
import { initMotionPreference } from '@/utils/motion'
import { resolveStandaloneTheme } from '@/utils/theme'

/** 获取 115.com 宿主页面使用的 Shadow DOM 隔离 Toast 服务（惰性单例）。 */
export function getHostToast(): ToastService {
  initMotionPreference()
  return mountHostToast({
    styles: mainStyles,
    theme: resolveStandaloneTheme,
  }).service
}
