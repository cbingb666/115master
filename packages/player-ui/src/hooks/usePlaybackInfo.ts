import { shallowRef } from 'vue'

/**
 * 播放信息面板
 */
export function usePlaybackInfo() {
  /** 是否显示 */
  const visible = shallowRef(false)

  const toggleVisible = () => {
    visible.value = !visible.value
  }

  return {
    visible,
    toggleVisible,
  }
}
