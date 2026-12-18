import type { RouteLocationNormalized, Router } from 'vue-router'
import type { PreviewPlayback } from './videoPreviewHandoff'
import { randomUUID } from '@/utils/randomUUID'
import { historyAccount } from './historyAccount'
import { openVideoFromPreview } from './videoPreviewHandoff'

export interface RecentIntent {
  mode: 'prompt' | 'continue' | 'replay'
  account: NonNullable<typeof historyAccount.value>
  fid?: string
  eventId?: string
  deadline: number
}

const pendingIntentByRoute = new WeakMap<RouteLocationNormalized, RecentIntent>()

export async function openRecentVideo(router: Router, uid: string, pickCode: string, mode: RecentIntent['mode'], fid?: string, eventId?: string, takePreview?: () => PreviewPlayback | undefined): Promise<void> {
  const account = historyAccount.value
  if (!account || !uid || account.uid !== uid || account.signal.aborted || !pickCode)
    throw new Error('无法确认播放账号或文件')

  const token = randomUUID()
  const deadline = Date.now() + 3000
  const remove = router.afterEach((to, _, failure) => {
    if (!failure && !to.redirectedFrom && to.name === 'video' && to.params.pickCode === pickCode
      && router.options.history.state.recentNavigation === token) {
      pendingIntentByRoute.set(to, {
        account,
        mode,
        fid,
        eventId,
        deadline,
      })
    }
  })
  try {
    const preview = mode === 'prompt' ? takePreview?.() : undefined
    if (preview && preview.pickCode !== pickCode) {
      preview.playback.dispose()
      throw new Error('快览与当前视频不符')
    }
    const opened = preview
      ? await openVideoFromPreview(router, preview, token)
      : !await router.push({ name: 'video', params: { pickCode }, state: { recentNavigation: token } })
    if (!opened)
      throw new Error('未能打开播放器')
  }
  finally {
    remove()
  }
}

export function takeRecentIntent(router: Router, pickCode: string) {
  const route = router.currentRoute.value
  const intent = pendingIntentByRoute.get(route)
  if (intent && route.name === 'video' && route.params.pickCode === pickCode) {
    pendingIntentByRoute.delete(route)
    return intent
  }
}
