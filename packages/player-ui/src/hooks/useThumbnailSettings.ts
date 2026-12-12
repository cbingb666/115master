import type { PlayerContext } from './usePlayerProvide'

/**
 * 预览图设置
 */
export function useThumbnailSettings(ctx: Pick<PlayerContext, 'rootPropsVm'>) {
  /** 切换全片后台预加载 */
  const toggleAutoLoad = () => {
    ctx.rootPropsVm.autoLoadThumbnails.value
      = !ctx.rootPropsVm.autoLoadThumbnails.value
  }

  /** 设置采样间隔 */
  const setSamplingInterval = (interval: number) => {
    ctx.rootPropsVm.thumbnailsSamplingInterval.value = interval
  }

  return {
    // 状态
    autoLoadThumbnails: ctx.rootPropsVm.autoLoadThumbnails,
    samplingInterval: ctx.rootPropsVm.thumbnailsSamplingInterval,
    // 方法
    toggleAutoLoad,
    setSamplingInterval,
  }
}
