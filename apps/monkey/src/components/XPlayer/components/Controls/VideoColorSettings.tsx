import type {
  BeautyGanStatus,
  BeautyStatus,
  ColorGradingKey,
} from '@/components/XPlayer/videoColor'
import { Button } from '@115master/ui'
import { defineComponent, useId } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { COLOR_GRADING_SPECS } from '@/components/XPlayer/videoColor'
import { I, Icon } from '@/icons'

const beautyStatusMessages: Record<BeautyStatus, string> = {
  off: '已关闭',
  loading: '正在加载人像模型',
  searching: '等待可用的面部区域',
  active: '正在处理人脸',
  unavailable: '无法处理当前画面，已恢复原画',
}

const ganStatusMessages: Record<BeautyGanStatus, string> = {
  idle: '',
  loading: '正在加载 GAN 模型',
  ready: 'GAN 模型已就绪',
  fallback: 'GAN 暂不可用，已改用引导滤波',
}

const PICTURE_GRADING_KEYS = (Object.keys(COLOR_GRADING_SPECS) as ColorGradingKey[])
  .filter(key => key !== 'skinWhitening')

export default defineComponent({
  name: 'VideoColorSettings',

  setup() {
    const { videoColor } = usePlayerContext()
    const pictureHeadingId = useId()
    const portraitHeadingId = useId()
    const displayHeadingId = useId()

    function renderGradingSlider(key: ColorGradingKey) {
      const spec = COLOR_GRADING_SPECS[key]
      return (
        <fieldset key={key} class="m-0 min-w-0 p-0">
          <legend class="mb-1.5 flex w-full items-center justify-between p-0 text-xs font-medium">
            {spec.name}
            <span class="text-base-content/60 text-xs tabular-nums">{videoColor.grading[key]}</span>
          </legend>
          <input
            type="range"
            class="range range-xs range-primary block w-full"
            aria-label={spec.name}
            value={videoColor.grading[key]}
            min={spec.min}
            max={spec.max}
            step={spec.step}
            onInput={(event) => {
              if (event.target instanceof HTMLInputElement)
                videoColor.setGrading(key, event.target.valueAsNumber)
            }}
          />
        </fieldset>
      )
    }

    return () => {
      const { beauty, debug } = videoColor
      const status = videoColor.status.value

      return (
        <div class="flex flex-col gap-4">
          {status.kind === 'unavailable' && (
            <p role="status" class="alert alert-soft alert-error px-3 py-2 text-xs">
              {status.message}
            </p>
          )}
          {status.kind === 'recovering' && (
            <p role="status" class="alert alert-soft alert-warning px-3 py-2 text-xs">
              正在恢复 WebGL2 色彩渲染
            </p>
          )}
          <section aria-labelledby={pictureHeadingId} class="flex flex-col gap-3">
            <h3 id={pictureHeadingId} class="ui-text-muted text-xs font-medium">
              画面调节
            </h3>
            <div class="grid grid-cols-2 gap-x-3 gap-y-3">
              {PICTURE_GRADING_KEYS.map(renderGradingSlider)}
            </div>
          </section>
          <section
            aria-labelledby={portraitHeadingId}
            class="border-base-content/10 flex flex-col gap-3 border-t pt-4"
          >
            <h3 id={portraitHeadingId} class="ui-text-muted text-xs font-medium">
              人像
            </h3>
            <div class="grid grid-cols-2 gap-x-3 gap-y-3">
              {renderGradingSlider('skinWhitening')}
            </div>
            {beauty.supported.value && (
              <fieldset class="m-0 flex min-w-0 flex-col gap-2 p-0">
                <label class="flex items-center justify-between gap-2 py-1 text-sm">
                  <span>人像美颜（实验）</span>
                  <input
                    type="checkbox"
                    class="toggle toggle-primary toggle-sm"
                    aria-label="人像美颜（实验）"
                    checked={beauty.enabled.value}
                    onChange={(event) => {
                      if (event.target instanceof HTMLInputElement)
                        beauty.setEnabled(event.target.checked)
                    }}
                  />
                </label>
                <p class="ui-text-muted grid text-xs" role="status">
                  <span aria-hidden="true" class="invisible col-start-1 row-start-1">{beautyStatusMessages.unavailable}</span>
                  <span class="col-start-1 row-start-1">{beautyStatusMessages[beauty.enabled.value ? beauty.status.value : 'off']}</span>
                </p>
                <fieldset disabled={!beauty.enabled.value} class="m-0 flex min-w-0 flex-col gap-2 p-0 disabled:opacity-50">
                  <div>
                    <label class="flex items-center justify-between gap-2 text-xs font-medium">
                      <span>磨皮模式</span>
                      <select
                        class="select select-xs w-auto shrink-0 appearance-none"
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
                    <p class="ui-text-muted text-xs" role="status">
                      {beauty.enabled.value && beauty.mode.value === 'gan' ? ganStatusMessages[beauty.ganStatus.value] : ''}
                    </p>
                  </div>
                  <label>
                    <span class="mb-1.5 flex items-center justify-between text-xs font-medium">
                      磨皮
                      <span class="ui-text-muted tabular-nums">{Math.round(beauty.smoothing.value * 100)}</span>
                    </span>
                    <input
                      type="range"
                      class="range range-xs range-primary block w-full"
                      aria-label="磨皮"
                      min={0}
                      max={100}
                      value={Math.round(beauty.smoothing.value * 100)}
                      onInput={(event) => {
                        if (event.target instanceof HTMLInputElement)
                          beauty.setSmoothing(event.target.valueAsNumber / 100)
                      }}
                    />
                  </label>
                </fieldset>
              </fieldset>
            )}
          </section>
          <section
            aria-labelledby={displayHeadingId}
            class="border-base-content/10 flex flex-col gap-2 border-t pt-4"
          >
            <h3 id={displayHeadingId} class="ui-text-muted text-xs font-medium">
              显示与调试
            </h3>
            <div
              role="group"
              aria-label="HDR设置"
              class="flex items-center justify-between gap-2 py-1 text-sm"
            >
              <span>禁用HDR</span>
              <input
                checked={videoColor.disabledHDR.value}
                onChange={(event) => {
                  if (event.target instanceof HTMLInputElement)
                    videoColor.setDisabledHDR(event.target.checked)
                }}
                type="checkbox"
                aria-label="禁用HDR"
                class="toggle toggle-primary toggle-sm"
              />
            </div>
            <label
              class="flex items-center justify-between gap-2 py-1 text-xs"
              title={beauty.supported.value ? '显示视频色彩性能统计与原始语义分割预览' : '显示视频色彩性能统计'}
            >
              <span>视频色彩调试面板</span>
              <input
                type="checkbox"
                class="toggle toggle-primary toggle-sm"
                aria-label="视频色彩调试面板"
                checked={debug.visible.value}
                onChange={(event) => {
                  if (event.target instanceof HTMLInputElement)
                    debug.setVisible(event.target.checked)
                }}
              />
            </label>
          </section>
          <div class="border-base-content/10 border-t pt-4">
            <Button
              variant="solid"
              size="sm"
              block
              class="x-player-settings-reset h-8 rounded-lg border-0"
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
