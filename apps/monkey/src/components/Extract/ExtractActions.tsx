import type { PropType } from 'vue'
import type { ExtractionState } from '@/hooks/useExtraction'
import { Button } from '@115master/ui'
import { defineComponent, h } from 'vue'

const ExtractActions = defineComponent({
  name: 'ExtractActions',
  props: {
    state: { type: Object as PropType<ExtractionState>, required: true },
    form: { type: String, default: 'extract-password' },
    password: { type: String, default: '' },
    picking: { type: Boolean, default: false },
    quick: { type: Boolean, default: false },
  },
  emits: {
    close: () => true,
    save: () => true,
    quick: () => true,
  },
  setup(props, { emit }) {
    return () => (
      <div role="group" aria-label="解压操作" class="flex w-full flex-wrap items-center justify-end gap-3">
        {props.state.phase === 'ready' && (
          <p role="status" class="text-base-content/70 mr-auto min-w-0 text-xs max-sm:w-full max-sm:basis-full">
            {props.state.more ? '已加载' : '共'}
            {' '}
            {props.state.items.length}
            {' '}
            项
            {props.state.selected.size ? ` 已选 ${props.state.selected.size} 项` : ''}
          </p>
        )}
        <Button variant="ghost" class="max-sm:flex-1 max-sm:basis-0" onClick={() => emit('close')}>
          {['idle', 'checking', 'extracting', 'saving'].includes(props.state.phase) ? '隐藏' : '关闭'}
        </Button>
        {props.state.phase === 'password' && h(Button, {
          type: 'submit',
          form: props.form,
          variant: 'solid',
          color: 'primary',
          class: 'max-sm:flex-1 max-sm:basis-0',
          disabled: !props.password,
        }, () => '解压')}
        {props.state.phase === 'ready' && (
          <Button variant="soft" class="max-sm:order-last max-sm:w-full" title="解压到当前目录" disabled={props.state.loading || props.picking || !props.state.items.length} loading={props.picking && props.quick} onClick={() => emit('quick')}>
            解压到当前目录
          </Button>
        )}
        {props.state.phase === 'ready' && (
          <Button aria-label={props.state.selected.size ? '解压到…' : '全部解压'} variant="solid" color="primary" class="max-sm:flex-1 max-sm:basis-0" disabled={props.state.loading || props.picking || !props.state.items.length} loading={props.picking && !props.quick} onClick={() => emit('save')}>
            {props.state.selected.size ? '解压到…' : '全部解压'}
          </Button>
        )}
      </div>
    )
  },
})

export default ExtractActions
