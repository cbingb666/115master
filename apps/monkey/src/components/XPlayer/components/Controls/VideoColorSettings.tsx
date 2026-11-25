import type { ColorGradingKey } from '@/components/XPlayer/videoColor'
import { Button } from '@115master/ui'
import { defineComponent, useId } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { COLOR_GRADING_SPECS } from '@/components/XPlayer/videoColor'
import { I, Icon } from '@/icons'

const PICTURE_GRADING_KEYS = (Object.keys(COLOR_GRADING_SPECS) as ColorGradingKey[])
  .filter(key => key !== 'skinWhitening')

const SECTION_CARD_CLASS = 'divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg'

interface SliderRowProps {
  key: string
  id: string
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
}

function renderSliderRow(row: SliderRowProps) {
  return (
    <div key={row.key} class="grid min-h-13 grid-cols-[3.5rem_minmax(0,1fr)_2.5rem] items-center gap-3 py-2.5">
      <label for={row.id} class="text-base-content text-sm">
        {row.label}
      </label>
      <input
        id={row.id}
        type="range"
        class="range range-xs range-primary block w-full"
        aria-label={row.label}
        value={row.value}
        min={row.min}
        max={row.max}
        step={row.step}
        onInput={(event) => {
          if (event.target instanceof HTMLInputElement)
            row.onChange(event.target.valueAsNumber)
        }}
      />
      <output for={row.id} class="ui-text-muted text-right text-xs tabular-nums">
        {row.value}
      </output>
    </div>
  )
}

export default defineComponent({
  name: 'VideoColorSettings',

  setup() {
    const { videoColor } = usePlayerContext()
    const id = useId()
    const pictureHeadingId = `${id}-picture`
    const portraitHeadingId = `${id}-portrait`
    const displayHeadingId = `${id}-display`
    const smoothingId = `${id}-smoothing`
    const modeId = `${id}-beauty-mode`
    const hdrId = `${id}-disable-hdr`
    const debugId = `${id}-debug-panel`

    function renderGradingSlider(key: ColorGradingKey) {
      const spec = COLOR_GRADING_SPECS[key]
      return renderSliderRow({
        key,
        id: `${id}-grading-${key}`,
        label: spec.name,
        value: videoColor.grading[key],
        min: spec.min,
        max: spec.max,
        step: spec.step,
        onChange: value => videoColor.setGrading(key, value),
      })
    }

    return () => {
      const { beauty, debug } = videoColor
      const status = videoColor.status.value

      return (
        <div class="app-field-soft flex flex-col gap-7 py-2">
          {status.kind === 'unavailable' && (
            <p role="status" class="alert alert-soft alert-error rounded-xl px-3 py-2 text-xs sm:rounded-lg">
              {status.message}
            </p>
          )}
          {status.kind === 'recovering' && (
            <p role="status" class="alert alert-soft alert-warning rounded-xl px-3 py-2 text-xs sm:rounded-lg">
              正在恢复 WebGL2 色彩渲染
            </p>
          )}
          <section aria-labelledby={pictureHeadingId}>
            <h3 id={pictureHeadingId} class="ui-text-muted mb-2 px-3 text-xs font-medium">
              画面调节
            </h3>
            <div class={SECTION_CARD_CLASS}>
              {PICTURE_GRADING_KEYS.map(renderGradingSlider)}
            </div>
          </section>
          <section aria-labelledby={portraitHeadingId}>
            <h3 id={portraitHeadingId} class="ui-text-muted mb-2 px-3 text-xs font-medium">
              人像
            </h3>
            <div class={SECTION_CARD_CLASS}>
              {renderGradingSlider('skinWhitening')}
              {renderSliderRow({
                key: 'smoothing',
                id: smoothingId,
                label: '磨皮',
                value: Math.round(beauty.smoothing.value * 100),
                min: 0,
                max: 100,
                onChange: value => beauty.setSmoothing(value / 100),
              })}
              <label for={modeId} class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                <span class="text-base-content min-w-0 flex-1 text-sm">磨皮模式</span>
                <select
                  id={modeId}
                  aria-label="磨皮模式"
                  class="select select-sm w-40 max-w-3/5 shrink-0 appearance-none"
                  value={beauty.mode.value}
                  onChange={(event) => {
                    if (event.target instanceof HTMLSelectElement) {
                      const mode = event.target.value
                      if (mode === 'guided' || mode === 'gan')
                        beauty.setMode(mode)
                    }
                  }}
                >
                  <option value="guided">引导滤波</option>
                  <option value="gan">GAN（实验）</option>
                </select>
              </label>
            </div>
          </section>
          <section aria-labelledby={displayHeadingId}>
            <h3 id={displayHeadingId} class="ui-text-muted mb-2 px-3 text-xs font-medium">
              显示与调试
            </h3>
            <div class={SECTION_CARD_CLASS}>
              <div
                role="group"
                aria-label="HDR设置"
                class="flex min-h-13 items-center justify-between gap-4 py-2.5"
              >
                <label for={hdrId} class="text-base-content min-w-0 flex-1 cursor-pointer text-sm">
                  禁用HDR
                </label>
                <input
                  id={hdrId}
                  checked={videoColor.disabledHDR.value}
                  onChange={(event) => {
                    if (event.target instanceof HTMLInputElement)
                      videoColor.setDisabledHDR(event.target.checked)
                  }}
                  type="checkbox"
                  aria-label="禁用HDR"
                  class="toggle toggle-sm toggle-primary shrink-0"
                />
              </div>
              <div
                class="flex min-h-13 items-center justify-between gap-4 py-2.5"
                title={beauty.supported.value ? '显示视频色彩性能统计与原始语义分割预览' : '显示视频色彩性能统计'}
              >
                <label for={debugId} class="text-base-content min-w-0 flex-1 cursor-pointer text-sm">
                  视频色彩调试面板
                </label>
                <input
                  id={debugId}
                  type="checkbox"
                  class="toggle toggle-sm toggle-primary shrink-0"
                  aria-label="视频色彩调试面板"
                  checked={debug.visible.value}
                  onChange={(event) => {
                    if (event.target instanceof HTMLInputElement)
                      debug.setVisible(event.target.checked)
                  }}
                />
              </div>
            </div>
          </section>
          <div class="flex justify-end">
            <Button
              variant="solid"
              size="sm"
              class="app-field-choice border-0 sm:rounded-lg"
              aria-label="重置色彩"
              disabled={!videoColor.isModified.value}
              onClick={videoColor.reset}
            >
              <Icon
                name={I.RESTART}
                size="sm"
                aria-hidden="true"
              />
              重置
            </Button>
          </div>
        </div>
      )
    }
  },
})
