import type { PropType } from 'vue'
import { Button, Loading } from '@115master/ui'
import { defineComponent, useTemplateRef } from 'vue'

type SubtitleImportAction = 'search' | 'local' | 'external'

export interface SubtitleImportHandle {
  focus: (action: SubtitleImportAction) => void
}

export default defineComponent({
  name: 'SubtitleImport',

  props: {
    busy: { type: Boolean, required: true },
    picking: { type: Boolean, required: true },
    error: { type: [String, null] as PropType<string | null>, required: true },
    canPick: { type: Boolean, required: true },
    pickLabel: { type: String, default: '外部字幕' },
    pickAriaLabel: String,
    canSearch: { type: Boolean },
  },

  emits: {
    local: (_file: File) => true,
    pick: () => true,
    search: () => true,
  },

  setup(props, { emit, expose }) {
    const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
    const actions = useTemplateRef<HTMLDivElement>('actions')

    function selectLocal(event: Event) {
      const input = event.target as HTMLInputElement
      const file = input.files?.[0]
      input.value = ''
      if (file)
        emit('local', file)
    }

    function focus(action: SubtitleImportAction) {
      actions.value?.querySelector<HTMLButtonElement>(`[data-app-subtitle-${action}]:not(:disabled)`)?.focus({ preventScroll: true })
    }

    expose({ focus } satisfies SubtitleImportHandle)

    return () => (
      <div
        ref="actions"
        role="group"
        aria-label="添加字幕"
        class="@container space-y-2"
        aria-busy={props.busy || props.picking}
      >
        <div class={['grid grid-cols-2 gap-2', { '@min-[18rem]:grid-cols-3': props.canSearch }]}>
          {props.canSearch && (
            <Button
              color="primary"
              variant="solid"
              size="sm"
              class="focus-visible:-outline-offset-2 col-span-2 min-w-0 rounded-full px-2 whitespace-nowrap @min-[18rem]:col-span-1 pointer-coarse:min-h-11"
              data-app-subtitle-search=""
              disabled={props.busy || props.picking}
              onClick={() => emit('search')}
            >
              在线搜索
            </Button>
          )}
          <Button
            color="neutral"
            variant="solid"
            size="sm"
            class="focus-visible:-outline-offset-2 min-w-0 rounded-full px-2 whitespace-nowrap pointer-coarse:min-h-11"
            aria-label="从本地选择"
            title="支持 SRT、VTT、ASS、SSA，最大 5 MB"
            data-app-subtitle-local=""
            disabled={props.busy || props.picking}
            onClick={() => fileInput.value?.click()}
          >
            本地文件
          </Button>
          <input
            ref="fileInput"
            type="file"
            class="sr-only"
            tabindex="-1"
            accept=".srt,.vtt,.ass,.ssa"
            aria-label="选择本地字幕文件"
            disabled={props.busy || props.picking}
            onChange={selectLocal}
          />
          {props.canPick && (
            <Button
              color="neutral"
              variant="solid"
              size="sm"
              class="focus-visible:-outline-offset-2 min-w-0 rounded-full px-2 whitespace-nowrap pointer-coarse:min-h-11"
              aria-label={props.pickAriaLabel}
              data-app-subtitle-external=""
              disabled={props.busy || props.picking}
              onClick={() => emit('pick')}
            >
              {props.pickLabel}
            </Button>
          )}
        </div>
        {props.busy && (
          <div>
            <Loading variant="text" size="xs" label="正在添加字幕…" />
          </div>
        )}
        {props.error && (
          <p role="alert" class="text-error text-xs [overflow-wrap:anywhere]">{props.error}</p>
        )}
      </div>
    )
  },
})
