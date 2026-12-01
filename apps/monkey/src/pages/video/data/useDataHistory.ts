import { debounce, throttle } from 'lodash'
import { onUnmounted, shallowRef } from 'vue'
import { drive115 } from '@/utils/drive115Instance'

/**
 * 历史记录
 */
export function useDataHistory() {
  let revision = 0
  /** 是否初始化 */
  const isinit = shallowRef(false)
  /** 文件提取码 */
  const pickcode = shallowRef('')
  /** 最后播放时间 */
  const lastTime = shallowRef(0)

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
  const handleTimeupdate = throttle(async (time: number) => {
    await postHistory(time)
  }, 5000, { trailing: false })

  /** 处理跳转 */
  const handleSeek = debounce(async (time: number) => {
    await postHistory(time)
  }, 2000)

  /** 清除 */
  const clear = () => {
    revision += 1
    handleSeek.cancel()
    handleTimeupdate.cancel()
    isinit.value = false
    pickcode.value = ''
    lastTime.value = 0
  }

  /** 获取历史记录 */
  const fetch = async (_pickcode: string) => {
    clear()
    const current = revision
    pickcode.value = _pickcode
    try {
      const res = await drive115.file.getFilesHistory({
        fetch: 'one',
        pick_code: pickcode.value,
        share_id: '0',
        category: '1',
      })
      const seconds = Number(res.data?.time ?? 0)
      if (current === revision && Number.isFinite(seconds) && seconds > 0)
        lastTime.value = seconds
    }
    finally {
      if (current === revision)
        isinit.value = true
    }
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
