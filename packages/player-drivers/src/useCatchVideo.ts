import type { Logger } from '@115master/shared'
import type { Ref } from 'vue'
import { VIDEO_CATCH_ERROES } from '@115master/player-session'
import { watch } from 'vue'

/**
 * 捕获视频轨道丢失异常
 * @description
 * 视频轨道丢失异常通常表现为视频画面消失，视频进度条活动，但无法看到画面。
 * 这是一种不符合预期的情况，浏览器也无法正确抛出错误。
 *
 * 我们可以在 playing 事件后，通过检查视频的 playbackQuality 来判断是否发生轨道丢失异常。
 * 如果 totalVideoFrames 为 0，则表示发生轨道丢失异常。
 *
 * 为了检查的准确性，在 playing 事件后延迟检查，避免首帧尚未呈现时误判。
 * Firefox 在 playing 后数毫秒内仍可能尚未呈现首帧（totalVideoFrames 为 0），
 * 因此等待首帧渲染的时间需要留出余量，不能只延迟 1ms。
 * @param videoElement 视频元素
 * @param onError 错误回调
 */
export function useCatchVideoTrackLoss(
  videoElement: Ref<HTMLVideoElement | undefined>,
  onError: (error: Error) => void,
) {
  /** 等待首帧呈现的最大延迟 */
  const TRACK_LOSS_CHECK_DELAY = 1000
  return watch(videoElement, (value, _, onCleanup) => {
    if (!value)
      return
    const el = value

    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    function catchException() {
      timer = setTimeout(() => {
        if (!active || videoElement.value !== el)
          return
        const quality = el.getVideoPlaybackQuality()
        if (quality.totalVideoFrames <= 0)
          onError(VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)
      }, TRACK_LOSS_CHECK_DELAY)
    }

    el.addEventListener('playing', catchException, { once: true })
    onCleanup(() => {
      active = false
      el.removeEventListener('playing', catchException)
      if (timer !== undefined)
        clearTimeout(timer)
    })
  }, { immediate: true, flush: 'sync' })
}

/**
 * 捕获视频部分帧解码失败
 * @description
 * 如果是视频部分帧解码失败，会呈现出一种丢帧跳动的现象。
 * 此时在浏览器 Devtools 的 Media 面板中，查看当前视频的 messages 会出现大量的解码失败信息。
 * 如："Decoded frame with timestamp xxxx.xxx s is out of order."
 *
 * 我们可以通过检查 metadata.processingDuration 来判断帧解码是否失败。
 * metadata.processingDuration 是从提交与此帧具有相同显示时间戳 (PTS)
 * （例如，与 mediaTime 相同）的编码数据包到解码器，直到解码帧准备好显示为止，所经过的时间（以秒为单位）。
 *
 * 如果 metadata.processingDuration 为 undefined，则表示帧解码失败。
 * 不过 Firefox 等浏览器不会在 VideoFrameCallbackMetadata 中提供 processingDuration 字段，
 * 因此只有确认浏览器提供该字段后，才按字段缺失判断解码失败，避免把正常帧误判为异常。
 * @see https://web.dev/articles/requestvideoframecallback-rvfc?hl=zh-cn#using_the_requestvideoframecallback_method
 * @param videoElement 视频元素
 * @param onError 错误回调
 */
export function useCatchVideoFramedDropped(
  videoElement: Ref<HTMLVideoElement | undefined>,
  onError: (error: Error) => void,
  parentLogger: Logger,
) {
  /** 日志 */
  const logger = parentLogger.sub('useCatchVideoFramedDropped')
  /** 错误次数阈值 */
  const ERR_COUNT_THRESHOLD = 2
  return watch(videoElement, (value, _, onCleanup) => {
    if (!value)
      return
    const el = value

    let active = true
    let errCount = 0
    let requestId: number | null = null
    /** 是否已观察到浏览器提供 processingDuration 字段。 */
    let processingDurationSupported = false

    function frameCallback(_now: number, metadata: VideoFrameCallbackMetadata) {
      if (!active || videoElement.value !== el)
        return
      requestId = null

      const hasProcessingDuration = 'processingDuration' in metadata
      if (hasProcessingDuration)
        processingDurationSupported = true
      const frameDecodeFailed = hasProcessingDuration
        ? metadata.processingDuration === undefined
        : processingDurationSupported

      if (frameDecodeFailed) {
        errCount++
        logger.warn(`当前帧解码错误，错误次数：${errCount}`, metadata)
        if (errCount >= ERR_COUNT_THRESHOLD) {
          onError(VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED)
          errCount = 0
          return
        }
      }

      checkDroppedFrames()
    }

    function checkDroppedFrames() {
      if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
        requestId = el.requestVideoFrameCallback(frameCallback)
      }
      else {
        logger.warn('不支持 requestVideoFrameCallback，请使用支持该功能的浏览器')
      }
    }

    function handlePlaying() {
      errCount = 0
      checkDroppedFrames()
    }

    el.addEventListener('playing', handlePlaying, { once: true })
    onCleanup(() => {
      active = false
      el.removeEventListener('playing', handlePlaying)
      if (requestId !== null)
        el.cancelVideoFrameCallback(requestId)
    })
  }, { immediate: true, flush: 'sync' })
}
