import { defineComponent } from 'vue'
import { usePlayerContext } from '../hooks/usePlayerProvide'
import { segmentationMaskColors } from '../videoBeauty/debugMaskColors'

export default defineComponent({
  name: 'SegmentationReadout',

  setup() {
    const { videoBeauty: beauty } = usePlayerContext()

    return () => {
      if (!beauty.supported.value || !beauty.showSegmentation.value)
        return null
      const segmentation = beauty.segmentationInfo.value

      return (
        <section aria-label="语义分割信息" class="ui-surface-overlay rounded-box pointer-events-none absolute top-32 left-4 w-80 max-w-[75%] px-3 py-2 text-xs leading-5 tabular-nums">
          <div class="flex flex-wrap items-baseline justify-between gap-x-2">
            <h2 class="font-semibold">原始语义分割</h2>
            {segmentation && <span>{`分析帧 ${segmentation.mediaTime.toFixed(3)} s`}</span>}
          </div>
          <canvas
            ref={beauty.segmentationCanvas}
            aria-label="同帧原始分割预览"
            class={segmentation ? 'rounded-field my-1 block h-auto max-h-[28vh] w-full object-contain' : 'hidden'}
          />
          {segmentation
            ? (
                <>
                  <p>
                    {beauty.delegate.value ?? '—'}
                    {segmentation.elapsedMs !== undefined && ` · ${segmentation.elapsedMs.toFixed(1)} ms`}
                  </p>
                  <ul aria-label="语义分割图例" class="flex flex-wrap gap-x-2">
                    {segmentationMaskColors.map(({ label, rgb }) => (
                      <li key={label} class="flex items-center gap-1">
                        <span aria-hidden="true" class="size-2 rounded-full" style={{ backgroundColor: `rgb(${rgb.join(' ')})` }} />
                        {label}
                      </li>
                    ))}
                  </ul>
                </>
              )
            : <p>{beauty.status.value === 'unavailable' ? '当前画面无法分割' : '等待分割结果'}</p>}
        </section>
      )
    }
  },
})
