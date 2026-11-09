import { Button } from '@115master/ui'
import { defineComponent, inject } from 'vue'
import { useRouter } from 'vue-router'
import { driveHistoryKey } from '@/app/driveHistory'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'BackButton',
  props: {
    cid: String,
  },
  setup(props) {
    const router = useRouter()
    const history = inject(driveHistoryKey, undefined)

    function back() {
      if (history?.back())
        return
      return router.replace({ name: 'drive', params: { cid: props.cid || '0' } })
    }

    return () => (
      <PlayerControlSurface class="-mt-1 size-9 min-h-9! shrink-0">
        <Button
          variant="ghost"
          shape="circle"
          size="sm"
          class="size-9 min-h-9! min-w-9!"
          aria-label="返回"
          title="返回"
          onClick={back}
        >
          <Icon name={I.LEFT} size="md" aria-hidden="true" />
        </Button>
      </PlayerControlSurface>
    )
  },
})
