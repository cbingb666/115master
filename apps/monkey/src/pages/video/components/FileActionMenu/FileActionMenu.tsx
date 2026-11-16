import type { PropType } from 'vue'
import type { FileActionMenuProps } from './FileActionMenu.types'
import { Button } from '@115master/ui'
import { computed, defineComponent, Fragment } from 'vue'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { Icon } from '@/icons'

export default defineComponent({
  name: 'FileActionMenu',
  props: {
    groups: { type: Array as PropType<FileActionMenuProps['groups']>, required: true },
    ctx: { type: Object as PropType<FileActionMenuProps['ctx']>, required: true },
  },
  setup(props) {
    const groups = computed(() => props.groups
      .map(group => group.filter(action => action.id !== 'top'))
      .filter(group => group.length > 0))

    return () => (
      <PlayerControlSurface>
        <ul class="flex items-center">
          {groups.value.map((group, index) => (
            <Fragment key={group.map(action => action.id).join(':')}>
              {index > 0
                ? (
                    <li role="separator" aria-orientation="vertical" class="bg-base-content/20 mx-2 h-6 w-px shrink-0" />
                  )
                : null}
              {group.map(action => (
                <li
                  key={action.id}
                  class="flex items-center"
                  title={action.disabled ? action.disabledReason : undefined}
                >
                  <Button
                    variant="ghost"
                    shape="circle"
                    color={action.tone === 'destructive' ? 'error' : 'default'}
                    aria-label={action.label}
                    title={action.disabled ? action.disabledReason ?? action.label : action.label}
                    disabled={action.disabled}
                    onClick={() => action.onAction(props.ctx)}
                  >
                    <Icon name={action.icon} class={['size-7', !action.disabled && action.iconColor]} />
                  </Button>
                </li>
              ))}
            </Fragment>
          ))}
        </ul>
      </PlayerControlSurface>
    )
  },
})
