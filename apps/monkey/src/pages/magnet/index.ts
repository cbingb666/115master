import { getHostToast } from '@/utils/hostToast'
import { appLogger } from '@/utils/logger'

/** 日志 */
const logger = appLogger.sub('Magnet')

/**
 * 注册磁力链接协议处理程序
 */
export function registerMagnetProtocolHandler() {
  if (navigator.registerProtocolHandler) {
    navigator.registerProtocolHandler(
      'magnet',
      '/web/lixian/master/magnet/?url=%s',
    )
  }
  else {
    logger.error('此浏览器不支持注册协议处理程序')
  }
}

/**
 * 处理打开离线任务页面后
 */
export function handleOpenAfter() {
  if (window.history.length > 1) {
    window.history.back()
  }
  else {
    window.close()
  }
}

/**
 * 磁力链接页中转
 */
export function magnetPage() {
  const url = new URL(window.location.href)
  const magnet = url.searchParams.get('url')
  if (!magnet) {
    return
  }
  const handle = window.open(
    `/web/lixian/master/#/?offline_url=${magnet}`,
    '_blank',
    'width=1280,height=860',
  )
  if (handle) {
    handleOpenAfter()
  }
  else {
    getHostToast().warning('请设置允许弹出窗口并刷新页面，否则无法打开离线任务页面', { duration: 0 })
  }
}
