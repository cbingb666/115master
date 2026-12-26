import type { ActionMetadata } from '@115master/shared/shortcuts'
import type { ShortcutRecordingState } from '@115master/ui'
import type { PropType } from 'vue'
import type { KeyRecorderHandle } from './KeyRecorder'
import type { ShortcutScope } from '@/preferences/driveShortcuts'
import { formatKeyDisplay, isSameKeyBinding } from '@115master/shared/shortcuts'
import { Button, Dialog } from '@115master/ui'
import { computed, defineComponent, shallowRef } from 'vue'
import { SHORTCUT_SCOPES } from '@/preferences/driveShortcuts'
import KeyRecorder from './KeyRecorder'

export interface ShortcutEdit {
  scope: Exclude<ShortcutScope, 'preview'>
  action: ActionMetadata
  previous: string
  slot?: string
  validate: (key: string) => string
  reuse: (key: string) => string | undefined
}

const SCREEN_KEYS = [...'qwertyuiopasdfghjklzxcvbnm', ...'0123456789', 'F2']
const PLAYER_KEYS = ['Space', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight']

export default defineComponent({
  name: 'ShortcutEditor',
  props: {
    edit: { type: Object as PropType<ShortcutEdit>, required: true },
    recordState: { type: Object as PropType<ShortcutRecordingState>, required: true },
  },
  emits: {
    close: () => true,
    save: (_key: string) => true,
  },
  setup(props, { emit }) {
    const candidate = shallowRef('')
    const shift = shallowRef(false)
    const recorder = shallowRef<KeyRecorderHandle>()
    const error = computed(() => {
      const key = candidate.value
      if (!key)
        return ''
      return props.edit.validate(key) || (isSameKeyBinding(key, props.edit.previous) ? '当前已使用这个按键' : '')
    })
    const reuse = computed(() => candidate.value && !error.value ? props.edit.reuse(candidate.value) : undefined)

    function save() {
      if (candidate.value && !error.value)
        emit('save', candidate.value)
    }

    return () => (
      <Dialog
        open
        size="sm"
        keepPreviousVisible
        title={props.edit.previous ? '修改快捷键' : '添加快捷键'}
        description={`${SHORTCUT_SCOPES[props.edit.scope]} · ${props.edit.action.name}${props.edit.slot ? ` ${props.edit.slot}` : ''}`}
        initialFocus="[aria-label='录入快捷键']"
        onUpdate:open={open => !open && emit('close')}
      >
        {{
          default: () => (
            <div class="grid gap-3">
              <p class="ui-text-muted text-sm">{props.edit.previous ? `原按键 ${formatKeyDisplay(props.edit.previous)}` : '未设置'}</p>
              <KeyRecorder
                ref={recorder}
                modelValue={candidate.value}
                error={!!error.value}
                recordState={props.recordState}
                onUpdate:modelValue={value => candidate.value = value}
                onConfirm={save}
              />
              <p class={error.value ? 'text-error text-sm' : 'ui-text-muted text-sm'} role={error.value ? 'alert' : 'status'}>
                {error.value || (reuse.value ? `可用。${reuse.value}也使用这个键。` : candidate.value ? '可用。按 Enter 保存，或继续录入。' : '按字母、数字、Shift 组合或 F2，按 Esc 取消。')}
              </p>
              <details>
                <summary class="cursor-pointer text-sm">用屏幕键盘录入</summary>
                <div class="mt-2 flex flex-wrap gap-1">
                  <Button size="sm" variant={shift.value ? 'soft' : 'ghost'} aria-pressed={shift.value} onClick={() => shift.value = !shift.value}>Shift</Button>
                  {[...SCREEN_KEYS, ...(props.edit.scope === 'player' ? PLAYER_KEYS : [])].map(key => (
                    <Button
                      key={key}
                      size="sm"
                      variant="soft"
                      class="shortcuts-key"
                      onClick={() => {
                        candidate.value = shift.value ? `Shift+${key}` : key
                        shift.value = false
                        recorder.value?.focus()
                      }}
                    >
                      {formatKeyDisplay(key)}
                    </Button>
                  ))}
                </div>
              </details>
            </div>
          ),
          actions: () => (
            <div class="flex flex-wrap items-center justify-end gap-2">
              {props.edit.previous && <Button variant="ghost" class="text-error mr-auto" onClick={() => emit('save', '')}>移除按键</Button>}
              <Button variant="ghost" onClick={() => emit('close')}>取消</Button>
              <Button color="primary" disabled={!candidate.value || !!error.value} onClick={save}>保存</Button>
            </div>
          ),
        }}
      </Dialog>
    )
  },
})
