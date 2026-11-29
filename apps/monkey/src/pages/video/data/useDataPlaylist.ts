import type { Share } from '@115master/drive115'
import { useAsyncState } from '@vueuse/core'
import { reactive } from 'vue'
import { drive115 } from '@/utils/drive115Instance'

/**
 * 播放列表
 */
export function useDataPlaylist() {
  const playlist = useAsyncState(
    async (cid: string) => {
      const res = await drive115.file.getPlaylist(cid)
      return res
    },
    null,
    {
      immediate: false,
    },
  )

  /** 更新播放列表项 */
  const updateItem = (pickCode: string, data: Partial<Share.Entity.FileItem>) => {
    if (!playlist.state.value)
      return
    const index = playlist.state.value.data.findIndex(i => i.pc === pickCode)
    if (index === -1)
      return
    playlist.state.value = {
      ...playlist.state.value,
      data: playlist.state.value.data.map((item, i) => i === index
        ? { ...item, ...data } as Share.Entity.FileItem
        : item),
    }
  }

  /** 更新播放列表项时间 */
  const updateItemTime = (pickCode: string, time: number) => {
    updateItem(pickCode, { current_time: time })
  }

  /** 更新播放列表项星标 */
  const updateItemMark = (pickCode: string, mark: boolean) => {
    updateItem(pickCode, { m: mark ? 1 : 0 })
  }

  const updateItemScore = (pickCode: string, score: Share.Entity.FileItem['score']) => {
    updateItem(pickCode, { score })
  }

  /** 更新播放列表项置顶状态 */
  const updateItemTop = (pickCode: string, top: boolean) => {
    updateItem(pickCode, { is_top: top ? 1 : 0 })
  }

  /** 更新播放列表项文件名 */
  const updateItemName = (pickCode: string, name: string) => {
    updateItem(pickCode, { n: name, ns: name })
  }

  return reactive({
    ...playlist,
    updateItemTime,
    updateItemMark,
    updateItemScore,
    updateItemTop,
    updateItemName,
  })
}
