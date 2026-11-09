import type { PropType } from 'vue'
import { Button } from '@115master/ui'
import { defineComponent } from 'vue'

export default defineComponent({
  name: 'VideoSourceStatus',
  props: {
    errors: { type: Array as PropType<string[]>, required: true },
    available: { type: Boolean, required: true },
    loading: { type: Boolean, required: true },
  },
  emits: ['retry'],
  setup(props, { emit }) {
    return () => (
      props.errors.length && !props.loading
        ? (
            <div
              role={props.available ? 'status' : 'alert'}
              class="ui-surface-overlay rounded-xl p-4 text-sm"
            >
              <p class="font-medium">{props.available ? '已使用可用画质' : '无法加载视频'}</p>
              <p class="mt-2">{props.errors.join('；')}</p>
              <Button class="mt-3" size="sm" color="primary" variant="solid" onClick={() => emit('retry')}>{' 重新加载视频源 '}</Button>
            </div>
          )
        : null
    )
  },
})
