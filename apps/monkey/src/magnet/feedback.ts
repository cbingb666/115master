import type { HostToastHandle, ToastHandle, ToastType } from '@115master/ui'
import type { MagnetTheme } from './theme'
import { mountHostToast } from '@115master/ui'
import styles from '@115master/ui/toast.css?inline'

let activeToastHost: HostToastHandle | undefined
const staticToastHandles = new Set<ToastHandle>()

/** 第三方页面使用 Closed Shadow DOM 并挂载在 documentElement，避免触发 SPA body hydration 告警。 */
let activeTheme: MagnetTheme | undefined
export function toast(theme: MagnetTheme = 'light') {
  if (activeTheme !== theme)
    unmountMagnetToast()
  activeTheme = theme
  activeToastHost = mountHostToast({
    id: '115master-magnet-toast',
    container: document.documentElement,
    styles,
    shadowMode: 'closed',
    theme,
  })
  return activeToastHost.service
}

export function trackStaticToast(handle: ToastHandle): ToastHandle {
  staticToastHandles.add(handle)
  return handle
}

/** 关闭之前的静态提示/警告 Toast，保留仍在进行中的提交加载回执。 */
export function dismissStaticMagnetToasts(): void {
  for (const handle of [...staticToastHandles]) {
    staticToastHandles.delete(handle)
    try {
      handle.dismiss()
    }
    catch {}
  }
}

export function unmountMagnetToast(): void {
  staticToastHandles.clear()
  try {
    activeToastHost?.unmount()
  }
  catch {}
  activeToastHost = undefined
}

export const feedback = {
  busy: ['warning', '还有任务正在提交，请稍等片刻'],
  duplicate: ['warning', '刚才已经提交过了，无需重复添加'],
  exists: ['info', '离线任务里已有这个链接了'],
  quota: ['error', '离线配额或空间不足，请先清理后再试'],
  invalidLink: ['error', '链接格式不受支持，请检查后重试'],
  verify: ['warning', '操作太频繁或需要验证，请稍后再试'],
  account: ['warning', '115 账号已切换，请重试'],
  login: ['warning', '请先登录 115'],
  directory: ['warning', '保存目录不可用，请重新选择或在「磁力下载」中恢复默认'],
  unknown: ['warning', '暂时无法确认提交结果，请先查看 115 任务列表，避免重复添加'],
  rejected: ['error', '添加失败，请稍后重试'],
  accepted: ['success', '已添加离线任务'],
} satisfies Record<string, [ToastType, string]>

export type Receipt = keyof typeof feedback

export function showReceipt(result: Receipt, progress?: ToastHandle): void {
  const [type, content] = feedback[result]
  if (progress) {
    progress.update({
      type,
      content,
      closable: true,
      onClose: () => {
        staticToastHandles.delete(progress)
      },
    })
    staticToastHandles.add(progress)
  }
  else {
    const handle = toast().create({
      type,
      content,
      onClose: () => {
        staticToastHandles.delete(handle)
      },
    })
    staticToastHandles.add(handle)
  }
}
