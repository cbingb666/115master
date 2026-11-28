import type { PropType } from 'vue'
import type { IconValue } from '@/icons'
import { Button, Popup } from '@115master/ui'
import { defineComponent, shallowRef, watch } from 'vue'
import { I, Icon } from '@/icons'
import { formatError } from '@/utils/errorFeedback'
import PlayerControlSurface from './PlayerControlSurface'

export interface PlayerWarningAction {
  label: string
  icon?: IconValue
  onClick: () => void
}

export interface PlayerWarning {
  kind: 'playback' | 'subtitle' | 'audio' | 'thumbnail'
  message: string
  cause?: unknown
  action?: PlayerWarningAction
}

const heading: Record<PlayerWarning['kind'], string> = {
  playback: '播放',
  subtitle: '字幕',
  audio: '音频',
  thumbnail: '预览图',
}

export default defineComponent({
  name: 'SourceWarning',

  props: {
    warnings: { type: Array as PropType<readonly PlayerWarning[]>, required: true },
  },

  setup(props) {
    const open = shallowRef(false)
    const anchor = shallowRef<HTMLElement>()
    watch(() => props.warnings.length, (length) => {
      if (!length)
        open.value = false
    })

    return () => (
      (props.warnings.length > 0 && (
        <PlayerControlSurface>
          <Button
            ref={anchor}
            variant="ghost"
            shape="circle"
            class="text-warning"
            aria-label="查看播放警告"
            title="播放警告"
            aria-expanded={open.value}
            onClick={() => open.value = !open.value}
          >
            <Icon name={I.TOAST_WARNING} class="size-7" />
          </Button>
          <Popup
            open={open.value}
            onUpdate:open={value => open.value = value}
            anchor={anchor.value}
            placement="bottom-end"
            class="rounded-xl"
            aria-label="播放警告"
          >
            <ul class="divide-base-300 max-h-[50vh] w-72 max-w-[calc(100vw-2rem)] divide-y overflow-auto px-4">
              {props.warnings.map((warning) => {
                const detail = formatError(warning.cause)
                return (
                  <li key={warning.kind} class="space-y-1 py-3 text-sm">
                    <p class="font-medium">{heading[warning.kind]}</p>
                    <p>{warning.message}</p>
                    {detail && detail !== warning.message
                      ? <p class="ui-text-muted text-xs break-words">{detail}</p>
                      : null}
                    {warning.action && (
                      <div class="pt-1.5">
                        <Button
                          variant="soft"
                          color="primary"
                          size="xs"
                          class="gap-1 sm:rounded-lg"
                          onClick={() => {
                            open.value = false
                            warning.action?.onClick()
                          }}
                        >
                          {warning.action.icon && (
                            <Icon name={warning.action.icon} size="xs" aria-hidden="true" />
                          )}
                          {warning.action.label}
                        </Button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </Popup>
        </PlayerControlSurface>
      ))
    )
  },
})
