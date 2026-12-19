import type { PropType } from 'vue'
import type { TransferSource } from '@/transfers/destination'
import type { UploadDestination } from '@/uploads/destination'
import { Button } from '@115master/ui'
import { defineComponent, useId } from 'vue'
import { I, Icon } from '@/icons'
import { splitDestinationPath } from '@/uploads/destination'

export default defineComponent({
  name: 'TransferEntry',
  props: {
    source: { type: String as PropType<TransferSource>, required: true },
    destination: Object as PropType<UploadDestination | null>,
    unavailableReason: String,
  },
  emits: {
    settings: () => true,
    upload: (_source: TransferSource) => true,
    offline: (_source: TransferSource) => true,
  },
  setup(props, { emit }) {
    const descriptionId = useId()
    return () => {
      const side = props.source === 'global'
      const origin = side ? '全局默认' : '当前目录'
      const path = props.unavailableReason ? undefined : props.destination?.label
      const reason = props.unavailableReason || (side ? '默认目录未设置' : '请先选目录')
      const description = path ? `${origin}，${path}` : reason
      const button = {
        'color': 'primary',
        'variant': side ? 'solid' : 'ghost',
        'size': 'sm',
        'class': side
          ? 'h-10 grow gap-1.5 rounded-lg px-2 text-sm pointer-coarse:h-11'
          : 'h-11 shrink-0 gap-1.5 rounded-full px-2.5 text-sm font-medium @[56rem]:h-10 pointer-coarse:min-h-11',
        'aria-describedby': descriptionId,
        'aria-haspopup': 'dialog',
      } as const

      return (
        <div
          role="group"
          aria-label={side ? '侧栏' : '列表头部'}
          class={side
            ? 'flex flex-none flex-wrap items-center gap-1.5 px-1 pb-5 [@media(height<=44rem)]:pb-3'
            : 'bg-primary/8 text-primary order-last flex min-w-0 basis-full items-center rounded-xl pr-1 pl-3 @[56rem]:order-none @[56rem]:basis-auto @[56rem]:rounded-full'}
        >
          <div
            title={path || reason}
            class={side
              ? 'flex min-w-0 basis-full items-center gap-2 pb-1 text-[13px]'
              : 'border-primary/25 mr-1 flex min-w-0 grow flex-col border-r pr-2 text-xs leading-4 @[56rem]:flex-row @[56rem]:items-center @[56rem]:gap-1.5 @[56rem]:pr-3 @[56rem]:text-[13px]'}
          >
            {side && <Icon name={path ? I.FILE_FOLDER : I.STATUS_ERROR} size="sm" class={path ? 'text-primary shrink-0' : 'ui-text-error shrink-0'} aria-hidden="true" />}
            {path
              ? (
                  <>
                    <span class={['shrink-0', side && 'ui-text-muted']}>{origin}</span>
                    <bdi class={['truncate text-sm font-semibold', !side && '@[56rem]:max-w-28']}>{splitDestinationPath(path).current}</bdi>
                  </>
                )
              : <span class="ui-text-error truncate font-medium">{reason}</span>}
          </div>
          {side && !path && (
            <Button variant="ghost" size="xs" color="primary" class="basis-full" onClick={() => emit('settings')}>设置全局默认目录</Button>
          )}
          <Button {...button} onClick={() => emit('upload', props.source)}>
            <Icon name={side ? I.UPLOAD : I.UPLOAD_OUTLINE} size="sm" aria-hidden="true" />
            上传
          </Button>
          <Button {...button} onClick={() => emit('offline', props.source)}>
            <Icon name={I.ADD_LINK} size="sm" aria-hidden="true" />
            离线下载
          </Button>
          <span id={descriptionId} hidden>{description}</span>
        </div>
      )
    }
  },
})
