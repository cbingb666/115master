import type { FieldRowSlotProps } from '@115master/ui'
import type { BeautySmoothingMode, ColorGradingKey } from '@/components/XPlayer/videoColor'
import { FieldGroup, FieldRow, Select, SliderRow, Switch } from '@115master/ui'
import { defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { COLOR_GRADING_SPECS, PICTURE_GRADING_KEYS } from '@/components/XPlayer/videoColor'
import { I, Icon } from '@/icons'

const BEAUTY_MODE_OPTIONS = [
  { value: 'guided', label: '引导滤波' },
  { value: 'gan', label: 'GAN（实验）' },
] as const

const groupResetIcon = {
  resetIcon: () => <Icon name={I.RESET} size="sm" aria-hidden="true" />,
}

const sliderResetIcon = {
  resetIcon: () => <Icon name={I.RESET} size="xs" aria-hidden="true" />,
}

export default defineComponent({
  name: 'VideoColorSettings',

  setup() {
    const { videoColor } = usePlayerContext()

    function renderGradingSlider(key: ColorGradingKey) {
      const spec = COLOR_GRADING_SPECS[key]
      return (
        <SliderRow
          key={key}
          label={spec.name}
          modelValue={videoColor.grading[key]}
          defaultValue={spec.defaultValue}
          min={spec.min}
          max={spec.max}
          step={spec.step}
          onUpdate:modelValue={value => videoColor.setGrading(key, value)}
          onReset={() => videoColor.resetGrading(key)}
          v-slots={sliderResetIcon}
        />
      )
    }

    return () => {
      const { beauty, debug } = videoColor
      const status = videoColor.status.value
      const groupModified = videoColor.groupModified.value

      return (
        <div class="flex flex-col gap-7 py-2">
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
          <FieldGroup
            title="画面调节"
            resetLabel="重置画面调节"
            resetDisabled={!groupModified.picture}
            onReset={() => videoColor.resetGroup('picture')}
            v-slots={groupResetIcon}
          >
            {PICTURE_GRADING_KEYS.map(renderGradingSlider)}
          </FieldGroup>
          <FieldGroup
            title="人像"
            resetLabel="重置人像"
            resetDisabled={!groupModified.portrait}
            onReset={() => videoColor.resetGroup('portrait')}
            v-slots={groupResetIcon}
          >
            {renderGradingSlider('skinWhitening')}
            <SliderRow
              key="smoothing"
              label="磨皮"
              modelValue={Math.round(beauty.smoothing.value * 100)}
              defaultValue={0}
              min={0}
              max={100}
              onUpdate:modelValue={value => beauty.setSmoothing(value / 100)}
              onReset={beauty.resetSmoothing}
              v-slots={sliderResetIcon}
            />
            <FieldRow label="磨皮模式">
              {{
                default: ({ id }: FieldRowSlotProps) => (
                  <Select<BeautySmoothingMode>
                    id={id}
                    aria-label="磨皮模式"
                    size="sm"
                    class="w-40 max-w-3/5 shrink-0"
                    modelValue={beauty.mode.value}
                    options={BEAUTY_MODE_OPTIONS}
                    onUpdate:modelValue={beauty.setMode}
                  />
                ),
              }}
            </FieldRow>
          </FieldGroup>
          <FieldGroup
            title="显示与调试"
            resetLabel="重置显示与调试"
            resetDisabled={!groupModified.display}
            onReset={() => videoColor.resetGroup('display')}
            v-slots={groupResetIcon}
          >
            <FieldRow label="禁用HDR" role="group" aria-label="HDR设置">
              {{
                default: ({ id }: FieldRowSlotProps) => (
                  <Switch
                    id={id}
                    size="sm"
                    aria-label="禁用HDR"
                    modelValue={videoColor.disabledHDR.value}
                    onUpdate:modelValue={videoColor.setDisabledHDR}
                  />
                ),
              }}
            </FieldRow>
            <FieldRow
              label="视频色彩调试面板"
              title={beauty.supported.value ? '显示视频色彩性能统计与原始语义分割预览' : '显示视频色彩性能统计'}
            >
              {{
                default: ({ id }: FieldRowSlotProps) => (
                  <Switch
                    id={id}
                    size="sm"
                    aria-label="视频色彩调试面板"
                    modelValue={debug.visible.value}
                    onUpdate:modelValue={debug.setVisible}
                  />
                ),
              }}
            </FieldRow>
          </FieldGroup>
        </div>
      )
    }
  },
})
