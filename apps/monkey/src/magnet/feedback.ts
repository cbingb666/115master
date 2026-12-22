import type { HostToastHandle, ToastHandle, ToastType } from '@115master/ui'
import { mountHostToast } from '@115master/ui'
import styles from '@115master/ui/toast.css?inline'

let activeToastHost: HostToastHandle | undefined
const staticToastHandles = new Set<ToastHandle>()

/** 第三方页面使用 Closed Shadow DOM 并挂载在 documentElement，避免触发 SPA body hydration 告警。 */
export function toast() {
  activeToastHost = mountHostToast({
    id: '115master-magnet-toast',
    container: document.documentElement,
    styles,
    shadowMode: 'closed',
    theme: 'light',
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
  busy: ['warning', '其他任务正在提交，请稍后重试'],
  duplicate: ['warning', '有链接已受理，请核对任务列表'],
  account: ['warning', '账号已切换，请核对后重试'],
  login: ['warning', '请先登录 115'],
  directory: ['warning', '目录不可用，请重新选择或在「磁力下载」中恢复默认'],
  unknown: ['warning', '提交结果未知，请先核对 115 任务列表，勿重复提交'],
  rejected: ['error', '添加失败，请检查链接和离线配额'],
  accepted: ['success', '已受理离线任务'],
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
