import type { ToastHandle, ToastType } from '@115master/ui'
import { mountHostToast } from '@115master/ui'
import styles from '@115master/ui/toast.css?inline'
import { origin115 } from './channel'

/** 两个脚本处于不同隔离域，不能通过网页暴露主端的 Toast 对象。 */
export function toast() {
  const theme = location.origin === origin115 ? document.documentElement.dataset.theme : undefined
  return mountHostToast({
    id: '115master-magnet-toast',
    container: document.body ?? document.documentElement,
    styles,
    theme: theme === 'light' || theme === 'dark' ? theme : undefined,
  }).service
}

const feedback = {
  busy: ['warning', '正在处理其他请求，请勿重复添加'],
  duplicate: ['warning', '刚刚已处理该链接，请先核对任务'],
  revoked: ['warning', '授权已失效，请重新发起并授权'],
  account: ['warning', '登录账号有变，已取消授权。请核对后重新发起'],
  changed: ['warning', '默认目录已更改，已取消授权。请核对后重新发起'],
  login: ['warning', '请在 115Master 登录并核对账号后重新发起'],
  directory: ['warning', '默认目录不可用，请在「离线下载」手动选择目录'],
  expired: ['warning', '交接已失效，请重新发起'],
  unknown: ['warning', '结果未知，请在原账号核对任务，勿重复添加'],
  rejected: ['error', '添加被拒绝，请检查链接及离线配额'],
  accepted: ['success', '已受理 1 个离线任务，下载进度请查看任务列表'],
  disconnected: ['error', '未连接到 115Master，请检查两份脚本及站点权限，或复制链接手动添加'],
  unavailable: ['error', '后台连接不可用，请打开 115Master 全部文件页后重试'],
} satisfies Record<string, [ToastType, string]>

export type Receipt = keyof typeof feedback | 'cancelled'

export function showReceipt(result: Receipt, progress?: ToastHandle) {
  if (result === 'cancelled') {
    progress?.destroy()
    return
  }
  const [type, content] = feedback[result]
  if (progress)
    progress.update({ type, content, closable: true })
  else
    toast().create({ type, content })
}
