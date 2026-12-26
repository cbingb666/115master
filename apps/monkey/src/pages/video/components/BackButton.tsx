import { Button } from '@115master/ui'
import { defineComponent, inject } from 'vue'
import { useRouter } from 'vue-router'
import { driveHistoryKey } from '@/app/driveHistory'
import { I, Icon } from '@/icons'
import { libraryVisitHistory } from '@/pages/library/visitHistory'

export default defineComponent({
  name: 'BackButton',
  props: {
    cid: String,
  },
  setup(props) {
    const router = useRouter()
    const history = inject(driveHistoryKey, undefined)

    function back() {
      if (libraryVisitHistory(router)?.backToSource() || history?.back())
        return
      return router.replace({ name: 'drive', params: { cid: props.cid || '0' } })
    }

    return () => (
      <Button
        variant="ghost"
        shape="circle"
        size="sm"
        class="text-inherit pointer-coarse:size-11"
        aria-label="返回"
        title="返回"
        onClick={back}
      >
        <Icon name={I.LEFT} aria-hidden="true" />
      </Button>
    )
  },
})
