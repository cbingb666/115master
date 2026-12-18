import type { MagnetEnvironment, ProtocolActionResult } from './protocol'
import { isDownloadLink } from '@/utils/downloadLink'
import { userSettings } from '@/utils/userSettings'
import { buildDefaultSpaceUrl, renderMagnetDisabledView, renderMagnetNoticeView } from './disabledView'
import { respondToMagnetProbe } from './probe'
import {
  buildSpaceOfflineUrl,
  parseMagnetProbeId,
} from './protocol'

export {
  buildMagnetProbeUri,
  isMagnetRelayHref,
  MAGNET_MIGRATED_QUERY_KEY,
} from './protocol'

export interface MagnetPageRuntime {
  href?: string
  replaceLocation?: (url: string) => void
  closeWindow?: () => void
  respondProbe?: (probeId: string) => void
  environment?: MagnetEnvironment
  copyText?: (text: string) => Promise<void>
  unregister?: () => ProtocolActionResult
  register?: () => ProtocolActionResult
}

export type MagnetPageOutcome
  = | { kind: 'probe', probeId: string }
    | { kind: 'invalid' }
    | { kind: 'disabled', magnet: string }
    | { kind: 'redirected', magnet: string, migrated: boolean, targetUrl: string }

/**
 * 磁力链接中转页：
 * 1. 优先响应无害回环探针并关闭标签页；
 * 2. 边界校验磁力或下载链接；
 * 3. 已关闭态渲染停用退避页，防止假关闭；
 * 4. unset 老用户自动懒迁移为 enabled，统一经编码后同页跳转到 Space。
 */
export function magnetPage(runtime: MagnetPageRuntime = {}): MagnetPageOutcome {
  const href = runtime.href ?? window.location.href
  const replaceLocation = runtime.replaceLocation ?? ((url: string) => window.location.replace(url))
  const closeWindow = runtime.closeWindow ?? (() => window.close())
  const respondProbe = runtime.respondProbe ?? respondToMagnetProbe

  let rawUrl = ''
  try {
    rawUrl = new URL(href).searchParams.get('url')?.trim() ?? ''
  }
  catch {
    rawUrl = ''
  }

  const probeId = parseMagnetProbeId(rawUrl)
  if (probeId) {
    respondProbe(probeId)
    try {
      closeWindow()
    }
    catch {}
    renderMagnetNoticeView({
      title: '磁力链接检测通过',
      description: '当前浏览器已正确由 115Master 接管 magnet: 链接，你可以直接关闭此标签页。',
      actionLabel: '关闭此页面',
      onAction: closeWindow,
    })
    return { kind: 'probe', probeId }
  }

  if (!rawUrl || !isDownloadLink(rawUrl)) {
    renderMagnetNoticeView({
      title: '未检测到有效的磁力或下载链接',
      description: '传入的链接格式不受支持或为空，请返回来源页面重新点击，或进入 115Master 手动粘贴链接。',
      actionLabel: '打开 115Master',
      onAction: () => replaceLocation(buildDefaultSpaceUrl()),
    })
    return { kind: 'invalid' }
  }

  if (userSettings.value.magnetProtocolMode === 'disabled') {
    renderMagnetDisabledView({
      magnet: rawUrl,
      environment: runtime.environment,
      navigate: replaceLocation,
      copyText: runtime.copyText,
      unregister: runtime.unregister,
      register: runtime.register,
    })
    return { kind: 'disabled', magnet: rawUrl }
  }

  const migrated = userSettings.value.magnetProtocolMode === 'unset'
  if (migrated)
    userSettings.value.magnetProtocolMode = 'enabled'

  const targetUrl = buildSpaceOfflineUrl(rawUrl, { migrated })
  replaceLocation(targetUrl)
  return { kind: 'redirected', magnet: rawUrl, migrated, targetUrl }
}
