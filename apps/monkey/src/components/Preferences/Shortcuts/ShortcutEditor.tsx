import type { ActionMetadata } from '@115master/shared/shortcuts'
import type { ShortcutRecordingState } from '@115master/ui'
import type { PropType } from 'vue'
import type { KeyRecorderHandle } from './KeyRecorder'
import type { ShortcutScope } from '@/preferences/driveShortcuts'
import { formatKeyDisplay, isSameKeyBinding } from '@115master/shared/shortcuts'
import { Button, Dialog, SegmentedControl } from '@115master/ui'
import { computed, defineComponent, nextTick, shallowRef, useId } from 'vue'
import { I, Icon } from '@/icons'
import { SHORTCUT_SCOPES } from '@/preferences/driveShortcuts'
import KeyRecorder from './KeyRecorder'
import './ShortcutEditor.css'

export interface ShortcutEdit {
  scope: ShortcutScope
  action: ActionMetadata
  previous: string
  slot?: string
  validate: (key: string) => string
  reuse: (key: string) => string | undefined
}

const categories = [
  { value: 'special', label: '特殊键' },
  { value: 'letters', label: '字母' },
  { value: 'numbers', label: '数字' },
] as const

type Category = typeof categories[number]['value']

const directionKeys = ['ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight']
const keyboard = {
  drive: { modifiers: ['Shift'], special: ['F2'] },
  preview: {
    modifiers: ['Control', 'Alt', 'Shift', 'Meta'],
    special: [...directionKeys, 'Tab', 'Enter', 'Escape', 'F2', 'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete', 'Space'],
  },
  player: { modifiers: ['Shift'], special: [...directionKeys, 'F2', 'Space', '-', '=', '[', ']', '\\', ',', '.', '`'] },
}
const printableKeys = { letters: Array.from('abcdefghijklmnopqrstuvwxyz'), numbers: Array.from('1234567890') }
const keyLabels: Record<string, string> = { Shift: 'Shift', ArrowLeft: '向左键', ArrowUp: '向上键', ArrowDown: '向下键', ArrowRight: '向右键', Enter: 'Enter' }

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
    const category = shallowRef<Category>('special')
    const expanded = shallowRef(false)
    const modifiers = shallowRef<string[]>([])
    const recorder = shallowRef<KeyRecorderHandle>()
    const keyboardId = useId()
    const feedbackId = useId()
    const layout = computed(() => keyboard[props.edit.scope])
    const target = computed(() => `${SHORTCUT_SCOPES[props.edit.scope]} · ${props.edit.action.name}${props.edit.slot ? ` ${props.edit.slot}` : ''}`)
    const screenKeys = computed(() => category.value === 'special' ? layout.value.special : printableKeys[category.value])
    const error = computed(() => {
      const key = candidate.value
      if (!key)
        return ''
      if (isSameKeyBinding(key, props.edit.previous))
        return '与原按键相同，请换一个。'
      return props.edit.validate(key)
    })
    const reuse = computed(() => candidate.value && !error.value ? props.edit.reuse(candidate.value) : undefined)

    function record(key: string, returnFocus = expanded.value) {
      candidate.value = key
      modifiers.value = []
      expanded.value = false
      if (returnFocus)
        void nextTick(() => recorder.value?.focus())
    }

    function toggleModifier(key: string) {
      modifiers.value = modifiers.value.includes(key)
        ? modifiers.value.filter(value => value !== key)
        : [...modifiers.value, key]
    }

    function recordScreenKey(key: string) {
      record([...layout.value.modifiers.filter(modifier => modifiers.value.includes(modifier)), key].join('+'))
    }

    function retry() {
      record('', true)
      category.value = 'special'
    }

    function save() {
      if (candidate.value && !error.value)
        emit('save', candidate.value)
    }

    return () => (
      <Dialog
        open
        size="sm"
        class="shortcut-editor"
        immersive={false}
        keepPreviousVisible
        title={props.edit.previous ? '修改快捷键' : '添加快捷键'}
        initialFocus="[aria-label='录入快捷键']"
        onUpdate:open={open => !open && emit('close')}
      >
        {{
          headerActions: () => (
            <Button size="sm" variant="ghost" shape="square" class="ml-auto" aria-label="关闭" onClick={() => emit('close')}>
              <Icon name={I.CLOSE} aria-hidden="true" />
            </Button>
          ),
          default: () => (
            <div class="shortcut-editor-body" data-keyboard-open={expanded.value ? '' : undefined}>
              <div class="shortcut-editor-target">
                <span>{target.value}</span>
                <span class="ui-text-muted shortcut-original">
                  原按键
                  <kbd>{props.edit.previous ? formatKeyDisplay(props.edit.previous) : '未设置'}</kbd>
                </span>
              </div>
              <KeyRecorder
                ref={recorder}
                modelValue={candidate.value}
                error={!!error.value}
                feedbackId={feedbackId}
                recordState={props.recordState}
                onUpdate:modelValue={record}
                onConfirm={save}
              />
              <p id={feedbackId} class={['shortcut-feedback', error.value ? 'text-error' : 'ui-text-muted']} role={error.value ? 'alert' : 'status'}>
                {candidate.value && (
                  <>
                    <span class="sr-only">{`新按键 ${formatKeyDisplay(candidate.value)}。`}</span>
                    <Icon name={error.value ? I.STATUS_ERROR : I.CHECK} class={error.value ? undefined : 'text-success'} size="xs" aria-hidden="true" />
                  </>
                )}
                <span>{error.value || (reuse.value ? `可用。${reuse.value}也使用这个键。` : candidate.value ? '可用。按 Enter 保存，或继续录入。' : '支持单键和组合键，按 Esc 取消。')}</span>
              </p>
              <Button
                class="shortcut-keyboard-toggle"
                size="sm"
                variant="soft"
                aria-label="屏幕键盘"
                aria-expanded={expanded.value}
                aria-controls={keyboardId}
                onClick={() => expanded.value = !expanded.value}
              >
                <Icon name={I.KEYBOARD} size="xs" aria-hidden="true" />
                屏幕键盘
                {props.edit.scope === 'preview' && <small class="ui-text-muted">录入 Tab、Enter、Esc</small>}
                <Icon class="ml-auto" name={I.EXPAND} size="xs" aria-hidden="true" />
              </Button>
              <div id={keyboardId} class="shortcut-keyboard" hidden={!expanded.value}>
                <div class="shortcut-keyboard-pad" role="group" aria-label="修饰键">
                  {layout.value.modifiers.map(key => (
                    <Button key={key} size="sm" variant="outline" aria-pressed={modifiers.value.includes(key)} onClick={() => toggleModifier(key)}>
                      {keyLabels[key] ?? formatKeyDisplay(key)}
                    </Button>
                  ))}
                </div>
                <SegmentedControl
                  size="sm"
                  aria-label="按键分类"
                  options={categories}
                  modelValue={category.value}
                  onUpdate:modelValue={value => category.value = value}
                />
                <div class="shortcut-keyboard-pad" data-category={category.value} role="group" aria-label="按键">
                  {screenKeys.value.map(key => (
                    <Button
                      key={key}
                      size="sm"
                      variant="soft"
                      aria-label={keyLabels[key] ?? formatKeyDisplay(key)}
                      onClick={() => recordScreenKey(key)}
                    >
                      {key === 'Enter' ? 'Enter' : formatKeyDisplay(key)}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          ),
          actions: () => (
            <div class="shortcut-editor-actions">
              {candidate.value && (
                <Button variant="ghost" size="sm" class="shortcut-retry" onClick={retry}>
                  <Icon name={I.RESET} size="xs" aria-hidden="true" />
                  重新录制
                </Button>
              )}
              {props.edit.previous && <Button variant="ghost" size="sm" class="text-error shortcut-remove" onClick={() => emit('save', '')}>移除按键</Button>}
              <Button variant="ghost" size="sm" onClick={() => emit('close')}>取消</Button>
              <Button color="primary" size="sm" disabled={!candidate.value || !!error.value} onClick={save}>保存</Button>
            </div>
          ),
        }}
      </Dialog>
    )
  },
})
