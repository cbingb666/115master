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
  busy: ['warning', '正在处理其他请求，请勿重复添加'],
  duplicate: ['warning', '刚刚已处理该链接，请先核对任务'],
  account: ['warning', '登录账号已改变，请核对后重新发起'],
  login: ['warning', '请先登录 115 后重新发起'],
  directory: ['warning', '目录不可用，请重新选择目录或在「磁力下载」偏好设置中恢复默认'],
  unknown: ['warning', '结果未知，请在 115 离线任务列表核对，勿重复添加'],
  rejected: ['error', '添加被拒绝，请检查链接及离线配额'],
  accepted: ['success', '已受理 1 个离线任务，下载进度请查看任务列表'],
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
