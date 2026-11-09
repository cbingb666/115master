import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'VideoEnhanceSettings',

  setup() {
    const enhance = usePlayerContext().videoEnhance

    return () => (
      <div class="flex flex-col gap-2">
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
