import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'

const beautyStatus = {
  off: '已关闭',
  loading: '正在加载人像模型',
  searching: '等待可用的面部区域',
  active: '正在处理人脸',
  unavailable: '无法处理当前画面，已恢复原画',
}

const ganStatusMessages = {
  idle: '',
  loading: '正在加载 GAN 模型',
  ready: 'GAN 模型已就绪',
  fallback: 'GAN 暂不可用，已改用引导滤波',
}

export default defineComponent({
  name: 'VideoEnhanceSettings',

  setup() {
    const { videoEnhance: enhance, videoBeauty: beauty } = usePlayerContext()

    return () => (
      <div class="flex flex-col gap-2">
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
                    beauty.enabled.value = event.target.checked
                }}
              />
            </label>
            <p class="ui-text-muted grid text-xs" role="status">
              <span aria-hidden="true" class="invisible col-start-1 row-start-1">{beautyStatus.unavailable}</span>
              <span class="col-start-1 row-start-1">{beautyStatus[beauty.enabled.value ? beauty.status.value : 'off']}</span>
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
                          beauty.mode.value = mode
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
                  保纹理磨皮
                  <span class="ui-text-muted tabular-nums">{Math.round(beauty.strengths.smoothing * 100)}</span>
                </span>
                <input
                  type="range"
                  class="range range-xs range-primary block w-full"
                  aria-label="保纹理磨皮"
                  min={0}
                  max={100}
                  value={Math.round(beauty.strengths.smoothing * 100)}
                  onInput={(event) => {
                    if (event.target instanceof HTMLInputElement)
                      beauty.strengths.smoothing = event.target.valueAsNumber / 100
                  }}
                />
              </label>
            </fieldset>
            <label class="flex items-center justify-between gap-2 py-1 text-xs" title="在同一分析帧上叠加 Selfie Multi-class 的原始类别">
              原始语义分割
              <input
                type="checkbox"
                class="toggle toggle-primary toggle-sm"
                checked={beauty.showSegmentation.value}
                onChange={(event) => {
                  if (event.target instanceof HTMLInputElement)
                    beauty.showSegmentation.value = event.target.checked
                }}
              />
            </label>
            <label class="flex items-center justify-between gap-2 py-1 text-xs">
              性能统计
              <input
                type="checkbox"
                class="toggle toggle-primary toggle-sm"
                disabled={!beauty.enabled.value}
                checked={beauty.showPerformance.value}
                onChange={(event) => {
                  if (event.target instanceof HTMLInputElement)
                    beauty.showPerformance.value = event.target.checked
                }}
              />
            </label>
          </fieldset>
        )}
        <div class="grid grid-cols-2 gap-x-3 gap-y-3">
          {(Object.entries(enhance.enhanceParams.values) as Array<[keyof typeof enhance.enhanceParams.values, (typeof enhance.enhanceParams.values)[keyof typeof enhance.enhanceParams.values]]>).map(([key, value]) => (
            <fieldset key={key} class="m-0 min-w-0 p-0">
              <legend class="mb-1.5 flex w-full items-center justify-between p-0 text-xs font-medium">
                {enhance.ENHANCE_PARAMS_CONFIG[key].name}
                <span class="text-base-content/60 text-xs tabular-nums">{value.value}</span>
              </legend>
              <input
                type="range"
                class="range range-xs range-primary block w-full"
                aria-label={enhance.ENHANCE_PARAMS_CONFIG[key].name}
                value={value.value}
                min={enhance.ENHANCE_PARAMS_CONFIG[key].min}
                max={enhance.ENHANCE_PARAMS_CONFIG[key].max}
                step={enhance.ENHANCE_PARAMS_CONFIG[key].step}
                onInput={event => value.value = (event.target as HTMLInputElement).valueAsNumber}
              />
            </fieldset>
          ))}
        </div>
        <div
          role="group"
          aria-label="HDR设置"
          class="flex items-center justify-between gap-2 py-1 text-sm"
        >
          <span>禁用HDR</span>
          <input
            checked={enhance.disabledHDR.value}
            onChange={event => enhance.disabledHDR.value = (event.target as HTMLInputElement).checked}
            type="checkbox"
            aria-label="禁用HDR"
            class="toggle toggle-primary toggle-sm"
          />
        </div>
        <Button
          variant="solid"
          size="sm"
          block
          class="x-player-settings-reset h-8 rounded-lg border-0"
          aria-label="重置色彩"
          disabled={!enhance.enhanceParams.isEnabled.value && !enhance.disabledHDR.value}
          onClick={enhance.reset}
        >
          <Icon
            name={I.RESTART}
            size="sm"
            aria-hidden="true"
          />
          重置
        </Button>
      </div>
    )
  },
})
