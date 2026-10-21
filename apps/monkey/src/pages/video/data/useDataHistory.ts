import { useDebounceFn, useThrottleFn } from '@vueuse/core'
import { onUnmounted, shallowRef } from 'vue'
import { drive115 } from '@/utils/drive115Instance'

/**
 * 历史记录
 */
export function useDataHistory() {
  /** 是否初始化 */
  const isinit = shallowRef(false)
  /** 文件提取码 */
  const pickcode = shallowRef('')
  /** 最后播放时间 */
  const lastTime = shallowRef(0)
  let revision = 0

  /** 保存历史记录 */
  const postHistory = async (time: number) => {
    if (!isinit.value || !pickcode.value) {
      return
    }
    drive115.file.updateFilesHistory({
      op: 'update',
      pick_code: pickcode.value,
      share_id: '0',
      category: '1',
      definition: '0',
      time,
    })
  }

  /** 处理时间更新 */
  const handleTimeupdate = useThrottleFn(async (time: number) => {
    await postHistory(time)
  }, 5000)

  /** 处理跳转 */
  const handleSeek = useDebounceFn(async (time: number) => {
    await postHistory(time)
  }, 2000)

  /** 获取历史记录 */
  const fetch = async (_pickcode: string) => {
    const request = ++revision
    pickcode.value = _pickcode
    try {
      const res = await drive115.file.getFilesHistory({
        fetch: 'one',
        pick_code: pickcode.value,
        share_id: '0',
        category: '1',
      })
      if (request === revision && !Number.isNaN(res.data.time)) {
        lastTime.value = Number(res.data.time ?? 0)
      }
    }
    finally {
      if (request === revision)
        isinit.value = true
    }
  }

  /** 清除 */
  const clear = () => {
    revision++
    isinit.value = false
    pickcode.value = ''
    lastTime.value = 0
  }

  onUnmounted(clear)

  return {
    isinit,
    lastTime,
    handleTimeupdate,
    handleSeek,
    fetch,
    clear,
  }
}
