import type { ColorGradingKey } from '@/components/XPlayer/videoColor'
import { Button } from '@115master/ui'
import { defineComponent, useId } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { COLOR_GRADING_SPECS, PICTURE_GRADING_KEYS } from '@/components/XPlayer/videoColor'
import { I, Icon } from '@/icons'
import SubtitleAdjustmentSection from './SubtitleAdjustmentSection'

interface SliderRowProps {
  key: string
  id: string
  label: string
  value: number
  defaultValue: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  onReset: () => void
}

function renderSliderRow(row: SliderRowProps) {
  const modified = row.value !== row.defaultValue

  function handleReset() {
    row.onReset()
    const input = document.getElementById(row.id)
    if (input instanceof HTMLElement)
      input.focus({ preventScroll: true })
  }

  return (
    <div key={row.key} class="grid min-h-13 grid-cols-[3.5rem_minmax(0,1fr)_2.5rem_1.75rem] items-center gap-x-2.5 py-2.5">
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
        onDblclick={() => {
          if (modified)
            row.onReset()
        }}
      />
      <output for={row.id} class={[modified ? 'text-base-content font-medium' : 'ui-text-muted', 'text-right text-xs tabular-nums']}>
        {row.value}
      </output>
      <div class="flex items-center justify-center">
        {modified
          ? (
              <Button
                size="xs"
                shape="square"
                variant="ghost"
                class="ui-text-muted hover:text-base-content shrink-0 rounded-md"
                aria-label={`重置${row.label}`}
                title={`重置${row.label}`}
                onClick={handleReset}
              >
                <Icon name={I.RESET} size="xs" aria-hidden="true" />
              </Button>
            )
          : <span aria-hidden="true" />}
      </div>
    </div>
  )
}

export default defineComponent({
  name: 'VideoColorSettings',

  setup() {
    const { videoColor } = usePlayerContext()
    const id = useId()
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
        defaultValue: spec.defaultValue,
        min: spec.min,
        max: spec.max,
        step: spec.step,
        onChange: value => videoColor.setGrading(key, value),
        onReset: () => videoColor.resetGrading(key),
      })
    }

    return () => {
      const { beauty, debug } = videoColor
      const status = videoColor.status.value
      const groupModified = videoColor.groupModified.value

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
          <SubtitleAdjustmentSection
            title="画面调节"
            resetLabel="重置画面调节"
            resetDisabled={!groupModified.picture}
            onReset={() => videoColor.resetGroup('picture')}
          >
            {PICTURE_GRADING_KEYS.map(renderGradingSlider)}
          </SubtitleAdjustmentSection>
          <SubtitleAdjustmentSection
            title="人像"
            resetLabel="重置人像"
            resetDisabled={!groupModified.portrait}
            onReset={() => videoColor.resetGroup('portrait')}
          >
            {renderGradingSlider('skinWhitening')}
            {renderSliderRow({
              key: 'smoothing',
              id: smoothingId,
              label: '磨皮',
              value: Math.round(beauty.smoothing.value * 100),
              defaultValue: 0,
              min: 0,
              max: 100,
              onChange: value => beauty.setSmoothing(value / 100),
              onReset: beauty.resetSmoothing,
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
          </SubtitleAdjustmentSection>
          <SubtitleAdjustmentSection
            title="显示与调试"
            resetLabel="重置显示与调试"
            resetDisabled={!groupModified.display}
            onReset={() => videoColor.resetGroup('display')}
          >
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
          </SubtitleAdjustmentSection>
        </div>
      )
    }
  },
})
