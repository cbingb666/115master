import type { ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, ResponsivePanel, Switch, useModal } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { defineComponent, useId } from 'vue'
import { I, Icon } from '@/icons'
import { FAVORITE_ONLY_LABEL, FILTER_OPTIONS, RECENT_FILTER_OPTIONS } from './config'

const FilterOptions = defineComponent({
  name: 'FilterOptions',
  props: {
    value: {
      type: String,
      required: true,
    },
    recent: Boolean,
    showStar: Boolean,
    star: Boolean,
    starDisabled: Boolean,
    onStar: Function as PropType<(enabled: boolean) => void>,
    onFilter: {
      type: Function as PropType<(value: string) => void>,
      required: true,
    },
  },
  setup: (props) => {
    const label = `file-filter-label-${useId()}`
    const desktop = useMediaQuery('(min-width: 40rem)')
    const modal = useModal()
    const title = () => props.recent ? '播放状态' : '文件类型'
    const help = () => props.recent ? '仅显示当前播放记录中已收藏的视频。' : '仅查看当前目录，不含子目录'

    return () => (
      <section class="w-full px-4 py-3 sm:w-96" aria-labelledby={label}>
        <h3 id={label} class="ui-text-muted pb-2 text-[0.9375rem] font-semibold">{title()}</h3>
        <div
          class={['grid grid-cols-4 gap-2', props.recent && 'max-[361px]:grid-cols-3']}
          role="radiogroup"
          aria-label={title()}
        >
          {(props.recent ? RECENT_FILTER_OPTIONS : FILTER_OPTIONS).map((option) => {
            const active = props.value === option.value

            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={option.name}
                class={[
                  'flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-xl px-1.5 py-1.5 sm:rounded-lg',
                  active ? 'bg-primary/10 hover:bg-primary/15 text-primary font-medium' : 'hover:bg-base-content/5',
                ]}
                onClick={() => props.onFilter(option.value)}
              >
                <Icon class={['w-4 shrink-0 text-base', !active && 'ui-text-muted']} name={option.icon} aria-hidden="true" />
                <span class="truncate text-sm">{option.name}</span>
              </button>
            )
          })}
        </div>
        {props.showStar && (
          <div class="border-base-content/10 mt-4 border-t pt-3">
            <div class="flex min-h-11 items-center gap-3">
              <div class="flex flex-1 items-center gap-1 text-sm">
                <label for={`${label}-star`} class="cursor-pointer">{FAVORITE_ONLY_LABEL}</label>
                {desktop.value
                  ? (
                      <ResponsivePanel title="收藏筛选范围" placement="bottom-start">
                        {{
                          target: (trigger: ResponsivePanelTrigger) => (
                            <Button {...trigger} variant="ghost" size="xs" shape="circle" class="ui-text-muted">
                              <Icon name={I.QA} size="sm" aria-hidden="true" />
                            </Button>
                          ),
                          default: () => (
                            <p class="ui-text-muted p-3 text-sm">{help()}</p>
                          ),
                        }}
                      </ResponsivePanel>
                    )
                  : (
                      <Button
                        aria-label="收藏筛选范围"
                        aria-haspopup="dialog"
                        variant="ghost"
                        size="xs"
                        shape="circle"
                        class="ui-text-muted"
                        onClick={() => void modal.alert({ title: '收藏筛选范围', content: help(), confirmText: '知道了', keepPreviousVisible: true })}
                      >
                        <Icon name={I.QA} size="sm" aria-hidden="true" />
                      </Button>
                    )}
              </div>
              <Switch
                id={`${label}-star`}
                size="sm"
                aria-label={FAVORITE_ONLY_LABEL}
                aria-describedby={props.starDisabled ? `${label}-star-help` : undefined}
                modelValue={props.star}
                disabled={props.starDisabled}
                onUpdate:modelValue={enabled => props.onStar?.(enabled)}
              />
            </div>
            {props.starDisabled && <p id={`${label}-star-help`} class="ui-text-muted pb-1 text-sm">清除标签筛选后可用</p>}
          </div>
        )}
      </section>
    )
  },
})

export default FilterOptions
