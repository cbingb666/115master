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

export const feedback = {
  busy: ['warning', '正在处理其他请求，请勿重复添加'],
  duplicate: ['warning', '刚刚已处理该链接，请先核对任务'],
  account: ['warning', '登录账号已改变，请核对后重新发起'],
  login: ['warning', '请在 115Master 登录并核对账号后重新发起'],
  directory: ['warning', '目录不可用，请重新选择目录或在磁力助手偏好设置中恢复默认'],
  expired: ['warning', '交接已失效，请重新发起'],
  unknown: ['warning', '结果未知，请在原账号核对任务，勿重复添加'],
  rejected: ['error', '添加被拒绝，请检查链接及离线配额'],
  accepted: ['success', '已受理 1 个离线任务，下载进度请查看任务列表'],
  unavailable: ['error', '后台连接不可用，请打开 115Master 全部文件页后重试'],
} satisfies Record<string, [ToastType, string]>

export type Receipt = keyof typeof feedback

export function showReceipt(result: Receipt, progress?: ToastHandle) {
  const [type, content] = feedback[result]
  if (progress)
    progress.update({ type, content, closable: true })
  else
    toast().create({ type, content })
}
