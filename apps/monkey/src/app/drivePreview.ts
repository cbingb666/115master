import { computed, reactive } from 'vue'

const activeTokens = reactive(new Set<symbol>())

/** 当前激活目录页是否打开了 NFO / 字幕预览抽屉（供全局悬浮入口避让使用）。 */
export const drivePreviewOpen = computed(() => activeTokens.size > 0)

export function setDrivePreviewPresence(token: symbol, open: boolean): void {
  if (open)
    activeTokens.add(token)
  else
    activeTokens.delete(token)
}
