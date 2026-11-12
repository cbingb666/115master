import type { ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, ResponsivePanel, useModal } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { defineComponent, useId } from 'vue'
import { I, Icon } from '@/icons'
import { FILTER_OPTIONS } from './config'

/** 文件类型与当前目录的星标筛选。 */
const FilterOptions = defineComponent({
  name: 'FilterOptions',
  props: {
    value: {
      type: String,
      required: true,
    },
    showStar: Boolean,
    star: Boolean,
    includeSubdirectories: Boolean,
    starDisabled: Boolean,
    onStar: Function as PropType<(enabled: boolean) => void>,
    onIncludeSubdirectories: Function as PropType<(enabled: boolean) => void>,
    onFilter: {
      type: Function as PropType<(value: string) => void>,
      required: true,
    },
  },
  setup: (props) => {
    const label = `file-filter-label-${useId()}`
    const desktop = useMediaQuery('(min-width: 40rem)')
    const modal = useModal()

    return () => (
      <section class="w-full px-4 py-3 sm:w-96" aria-labelledby={label}>
        <h3 id={label} class="ui-text-muted pb-2 text-[0.9375rem] font-semibold">文件类型</h3>
        <div
          class="grid grid-cols-4 gap-2"
          role="radiogroup"
          aria-label="文件类型"
        >
          {FILTER_OPTIONS.map((option) => {
            const active = props.value === option.value

            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={option.name}
                class={{
                  'flex min-h-11 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-xl px-1.5 py-1.5 transition-colors ease-[var(--ui-ease-standard)] sm:rounded-lg': true,
                  'bg-primary/10 hover:bg-primary/15 text-base-content': active,
                  'bg-base-content/5 text-base-content hover:bg-base-content/10': !active,
                }}
                onClick={() => props.onFilter(option.value)}
              >
                <Icon class={['w-4 shrink-0 text-base', active && 'text-primary']} name={option.icon} aria-hidden="true" />
                <span class="truncate text-sm">{option.name}</span>
              </button>
            )
          })}
        </div>
        {props.showStar && (
          <div class="border-base-content/10 mt-4 border-t pt-3">
            <div class="flex min-h-11 items-center gap-3">
              <div class="flex flex-1 items-center gap-1 text-sm">
                <label for={`${label}-star`} class="cursor-pointer">仅星标</label>
                {desktop.value
                  ? (
                      <ResponsivePanel title="星标筛选范围" placement="bottom-start">
                        {{
                          target: (trigger: ResponsivePanelTrigger) => (
                            <Button {...trigger} variant="ghost" size="xs" shape="circle" class="ui-text-muted">
                              <Icon name={I.QA} size="sm" aria-hidden="true" />
                            </Button>
                          ),
                          default: () => (
                            <p class="ui-text-muted max-w-72 p-3 text-sm">默认仅查看当前目录；开启“包含子目录”后，也会显示下级目录中的星标文件。</p>
                          ),
                        }}
                      </ResponsivePanel>
                    )
                  : (
                      <Button
                        aria-label="星标筛选范围"
                        aria-haspopup="dialog"
                        variant="ghost"
                        size="xs"
                        shape="circle"
                        class="ui-text-muted"
                        onClick={() => void modal.alert({ title: '星标筛选范围', content: '默认仅查看当前目录；开启“包含子目录”后，也会显示下级目录中的星标文件。', confirmText: '知道了' })}
                      >
                        <Icon name={I.QA} size="sm" aria-hidden="true" />
                      </Button>
                    )}
              </div>
              <input
                id={`${label}-star`}
                type="checkbox"
                role="switch"
                aria-label="仅星标"
                aria-describedby={props.starDisabled ? `${label}-star-help` : undefined}
                class="toggle toggle-sm toggle-primary shrink-0"
                checked={props.star}
                disabled={props.starDisabled}
                onChange={event => props.onStar?.((event.target as HTMLInputElement).checked)}
              />
            </div>
            {props.star && (
              <div class="flex min-h-11 items-center gap-3">
                <label for={`${label}-star-subdirectories`} class="flex-1 cursor-pointer text-sm">包含子目录</label>
                <input
                  id={`${label}-star-subdirectories`}
                  type="checkbox"
                  role="switch"
                  aria-label="包含子目录"
                  class="toggle toggle-sm toggle-primary shrink-0"
                  checked={props.includeSubdirectories}
                  onChange={event => props.onIncludeSubdirectories?.((event.target as HTMLInputElement).checked)}
                />
              </div>
            )}
            {props.starDisabled && <p id={`${label}-star-help`} class="ui-text-muted pb-1 text-sm">清除标签筛选后可用</p>}
          </div>
        )}
      </section>
    )
  },
})

export default FilterOptions
