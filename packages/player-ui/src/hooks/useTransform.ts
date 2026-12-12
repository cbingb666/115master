import type { CSSProperties } from 'vue'
import type { PlayerContext } from './usePlayerProvide'
import { PlayerCoreType } from '@115master/player-session'
import { useElementSize } from '@vueuse/core'
import { computed, shallowRef } from 'vue'

/** 画面转换 */
export function useTransform(ctx: Pick<PlayerContext, 'refs' | 'playerCore'>) {
  /** 旋转角度 */
  const ROTATE_ANGLE = 90
  /** 最大旋转角度 */
  const MAX_ROTATE_ANGLE = 270
  /** 旋转角度 */
  const rotate = shallowRef(0)
  /** 水平翻转 */
  const flipX = shallowRef(false)
  /** 垂直翻转 */
  const flipY = shallowRef(false)
  /** 播放器元素尺寸 */
  const playerSize = useElementSize(ctx.refs.playerElementRef)
  const rotatedSideways = computed(() => Math.abs(rotate.value) % 180 === 90)
  const geometry = computed(() => {
    const core = ctx.playerCore.value
    const viewportWidth = playerSize.width.value
    const viewportHeight = playerSize.height.value
    if (!core || !viewportWidth || !viewportHeight)
      return null

    const displayAspectRatio = core.type === PlayerCoreType.AvPlayer ? core.displayAspectRatio : undefined
    const aspectRatio = displayAspectRatio ?? core.videoWidth / core.videoHeight
    if (!Number.isFinite(aspectRatio) || aspectRatio <= 0)
      return null

    const width = rotatedSideways.value ? 1 : aspectRatio
    const height = rotatedSideways.value ? aspectRatio : 1
    const sourceFit = Math.min(viewportWidth / aspectRatio, viewportHeight)
    const rotatedFit = Math.min(viewportWidth / width, viewportHeight / height)
    return {
      viewportWidth,
      viewportHeight,
      fittedWidth: width * rotatedFit,
      fittedHeight: height * rotatedFit,
      rotationScale: rotatedFit / sourceFit,
    }
  })
  const scale = computed(() => geometry.value?.rotationScale ?? 1)
  const mediaFrameSize = computed(() => {
    const width = playerSize.width.value
    const height = playerSize.height.value
    return rotatedSideways.value
      ? { width: height * scale.value, height: width * scale.value }
      : { width, height }
  })
  /** 样式 */
  const style = computed((): CSSProperties => {
    const transforms = [
      `rotate(${rotate.value}deg)`,
      `scale(${scale.value * (flipX.value ? -1 : 1)}, ${scale.value * (flipY.value ? -1 : 1)})`,
      'translateZ(0)',
    ]

    return {
      transform: transforms.join(' '),
    }
  })

  /** 左旋转是否禁用 */
  const isLeftDisabled = computed(() => {
    // 使用严格相等确保在-270度时禁用
    return rotate.value === -MAX_ROTATE_ANGLE
  })

  /** 右旋转是否禁用 */
  const isRightDisabled = computed(() => {
    // 使用严格相等确保在270度时禁用
    return rotate.value === MAX_ROTATE_ANGLE
  })

  /** 左旋转 */
  const left = () => {
    // 如果已经达到最小角度，不执行操作
    if (rotate.value <= -MAX_ROTATE_ANGLE)
      return
    /** 计算新角度 */
    const newAngle = rotate.value - ROTATE_ANGLE
    // 确保不超过最小角度
    rotate.value = Math.max(newAngle, -MAX_ROTATE_ANGLE)
  }

  /** 右旋转 */
  const right = () => {
    // 如果已经达到最大角度，不执行操作
    if (rotate.value >= MAX_ROTATE_ANGLE)
      return
    /** 计算新角度 */
    const newAngle = rotate.value + ROTATE_ANGLE
    // 确保不超过最大角度
    rotate.value = Math.min(newAngle, MAX_ROTATE_ANGLE)
  }

  /** 正常 */
  const normal = () => {
    rotate.value = 0
    flipX.value = false
    flipY.value = false
  }

  /** 水平翻转 */
  const toggleFlipX = () => {
    flipX.value = !flipX.value
  }

  /** 垂直翻转 */
  const toggleFlipY = () => {
    flipY.value = !flipY.value
  }

  return {
    rotate,
    flipX,
    flipY,
    left,
    right,
    normal,
    toggleFlipX,
    toggleFlipY,
    isLeftDisabled,
    isRightDisabled,
    geometry,
    mediaFrameSize,
    transformStyle: style,
  }
}
