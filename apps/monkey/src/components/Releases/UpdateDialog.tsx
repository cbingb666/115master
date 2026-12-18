import type { PropType } from 'vue'
import type { Release } from './releases'
import { Button, Dialog } from '@115master/ui'
import { defineComponent, ref } from 'vue'
import { openPreviousRelease } from '@/components/Preferences/dialog'
import { I, Icon } from '@/icons'
import { ReleaseBody, releaseDate } from './ReleaseBody'

export const UpdateDialog = defineComponent({
  name: 'UpdateDialog',
  props: { release: { type: Object as PropType<Release>, required: true } },
  emits: { closed: () => true },
  setup(props, { emit }) {
    const open = ref(true)
    let history = false
    function close() {
      open.value = false
    }
    function viewHistory() {
      history = true
      close()
    }

    function closed() {
      emit('closed')
      if (history)
        openPreviousRelease()
    }
    return () => (
      <Dialog
        class="app-update-dialog"
        title="本次更新"
        size="md"
        initialFocus="[data-ui-dialog-confirm]"
        open={open.value}
        onUpdate:open={close}
        onClosed={closed}
      >
        {{
          headerActions: () => [
            <span class="ui-text-muted flex items-center gap-3 text-xs tabular-nums max-[22rem]:gap-1.5">
              {props.release.tag_name}
              <span class="border-s border-[var(--ui-surface-border)] ps-3 max-[22rem]:ps-1.5">{releaseDate(props.release)}</span>
            </span>,
            <Button shape="circle" size="sm" variant="ghost" class="ms-auto pointer-coarse:-me-2 pointer-coarse:size-11" aria-label="关闭" onClick={close}>
              <Icon name={I.CLOSE} aria-hidden="true" />
            </Button>,
          ],
          default: () => <ReleaseBody release={props.release} />,
          actions: () => [
            <Button variant="ghost" class="sm:rounded-lg" onClick={viewHistory}>
              查看历史发布日志
            </Button>,
            <Button color="primary" class="sm:rounded-lg" data-ui-dialog-confirm="" onClick={close}>知道了</Button>,
          ],
        }}
      </Dialog>
    )
  },
})
