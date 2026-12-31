import { defineComponent, Transition } from 'vue'
import { useImmersiveProgress } from '../../hooks/useImmersiveProgress'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import ProgressBar from './ProgressBar'

export default defineComponent({
  name: 'ImmersiveProgressBar',
  setup() {
    const context = usePlayerContext()
    const visible = useImmersiveProgress(context)
    return () => (
      <div class="ui-z-elevated pointer-events-none absolute inset-x-0 bottom-0 h-1 overflow-hidden">
        <Transition
          enterActiveClass="transition-[opacity,translate] duration-180 ease-[var(--ui-ease-enter)] motion-reduce:transition-none"
          leaveActiveClass="transition-[opacity,translate] duration-200 ease-[var(--ui-ease-exit)] motion-reduce:transition-none"
          enterFromClass={context.seekFeedback.message.value ? 'opacity-0' : 'translate-y-1 opacity-0 motion-reduce:translate-y-0'}
          leaveToClass="translate-y-1 opacity-0 motion-reduce:translate-y-0"
          v-slots={{
            default: () => <ProgressBar v-show={visible.value} immersive data-app-player-immersive-progress="" />,
          }}
        />
      </div>
    )
  },
})
