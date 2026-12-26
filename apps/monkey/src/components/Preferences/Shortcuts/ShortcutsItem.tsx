import type { ActionMetadata, KeyBindings } from '@115master/shared/shortcuts'
import type { PropType } from 'vue'
import { formatKeyDisplay, isMaxKeybindings } from '@115master/shared/shortcuts'
import { Button, FieldRow } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'ShortcutsItem',
  props: {
    action: { type: Object as PropType<ActionMetadata>, required: true },
    keyBindings: { type: Array as PropType<KeyBindings>, required: true },
    modified: Boolean,
    error: String,
  },
  emits: {
    edit: (_index: number) => true,
    reset: () => true,
  },
  setup(props, { emit }) {
    return () => {
      const { action, keyBindings } = props
      const slots = action.bindingSlots
      const keys = slots ? slots.map((_, index) => keyBindings[index] || '') : keyBindings
      return (
        <FieldRow label={action.name} description={action.tip} error={props.error || undefined} htmlFor={false} class={slots ? 'shortcuts-slot-row' : 'shortcuts-row'}>
          <div class={slots ? 'shortcuts-slots' : 'shortcuts-bindings'}>
            {keys.map((key, index) => (
              <div key={index} class={slots ? 'flex flex-col items-center gap-0.5' : 'contents'}>
                {slots && <small class="ui-text-muted">{slots[index]}</small>}
                {action.fixed
                  ? <kbd class="shortcuts-fixed">{formatKeyDisplay(key)}</kbd>
                  : (
                      <Button
                        variant="soft"
                        size="sm"
                        class="shortcuts-key"
                        data-shortcut-binding-index={index}
                        aria-label={`${action.name}${slots ? ` ${slots[index]}` : ''}：${key ? formatKeyDisplay(key) : '添加快捷键'}`}
                        onClick={() => emit('edit', index)}
                      >
                        {key ? <kbd class="font-sans text-xs font-medium whitespace-nowrap">{formatKeyDisplay(key)}</kbd> : '未设置'}
                      </Button>
                    )}
              </div>
            ))}
            {!action.fixed && !slots && !keys.includes('') && !isMaxKeybindings(keys, action) && (
              <Button
                variant="ghost"
                size="sm"
                class="shortcuts-key"
                aria-label={`为${action.name}添加快捷键`}
                title="添加快捷键"
                onClick={() => emit('edit', keys.length)}
              >
                <Icon name={I.PLUS} size="xs" aria-hidden="true" />
                {!keys.length && '添加'}
              </Button>
            )}
            {props.modified && (
              <Button
                variant="ghost"
                size="sm"
                class="shortcuts-key"
                aria-label={`重置${action.name}快捷键`}
                title="恢复默认"
                onClick={() => emit('reset')}
              >
                <Icon name={I.RESET} size="xs" aria-hidden="true" />
              </Button>
            )}
          </div>
        </FieldRow>
      )
    }
  },
})
