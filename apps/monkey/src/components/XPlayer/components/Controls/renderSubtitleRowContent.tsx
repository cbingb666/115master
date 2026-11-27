import type { Subtitle } from '@/components/XPlayer/types'
import { Button } from '@115master/ui'
import SubtitleDisplay from '../SubtitleDisplay'
import SubtitleUnavailableWarning from './SubtitleUnavailableWarning'

interface SubtitleRowContentOptions {
  item: Pick<Subtitle, 'id' | 'label' | 'format' | 'source'>
  selected: boolean
  pending: boolean
  unavailableReason: string | null
  previewType: InstanceType<typeof SubtitleDisplay>['$props']['previewType']
  previewDisabled?: boolean
  onPreview: () => void
  onApply: () => void
}

export function renderSubtitleRowContent({ item, selected, pending, unavailableReason, previewType, previewDisabled, onPreview, onApply }: SubtitleRowContentOptions) {
  return (
    <>
      <SubtitleDisplay
        label={item.label}
        format={item.format}
        source={item.source}
        selected={selected}
        previewDisabled={previewDisabled}
        previewType={previewType}
        previewId={item.id}
        onPreview={onPreview}
        v-slots={{
          'meta-action': () => unavailableReason && <SubtitleUnavailableWarning label={item.label} message={unavailableReason} />,
        }}
      />
      {!unavailableReason && (
        <Button
          size="sm"
          color="primary"
          variant="solid"
          class="x-player-subtitle-use shrink-0 rounded-full"
          aria-label={`使用 ${item.label}`}
          data-app-search-apply={previewType === 'search' ? item.id : undefined}
          aria-pressed={selected}
          aria-busy={pending}
          aria-disabled={pending || selected}
          onClick={onApply}
        >
          {selected ? '使用中' : '使用'}
        </Button>
      )}
    </>
  )
}
