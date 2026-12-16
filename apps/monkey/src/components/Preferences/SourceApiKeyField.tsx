import type { FieldRowSlotProps } from '@115master/ui'
import { Button, FieldRow, Input } from '@115master/ui'
import { I, Icon } from '@/icons'

interface SourceApiKeyFieldProps {
  value: string
  placeholder?: string
  visible: boolean
  describedBy?: string
  onEdit: (value: string) => void
  onToggleVisibility: () => void
}

export function SourceApiKeyField({ value, placeholder, visible, describedBy, onEdit, onToggleVisibility }: SourceApiKeyFieldProps) {
  return (
    <FieldRow label="API Key">
      {({ id }: FieldRowSlotProps) => (
        <Input
          id={id}
          size="sm"
          class="w-56 max-w-7/10 shrink-0"
          type={visible ? 'text' : 'password'}
          aria-describedby={describedBy}
          autocomplete="off"
          spellcheck={false}
          placeholder={placeholder}
          modelValue={value}
          onUpdate:modelValue={value => onEdit(String(value))}
          v-slots={{
            suffix: () => (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                shape="square"
                aria-label={visible ? '隐藏 API Key' : '显示 API Key'}
                onClick={onToggleVisibility}
              >
                <Icon name={visible ? I.PREVIEW_OFF : I.PREVIEW_ON} size="xs" aria-hidden="true" />
              </Button>
            ),
          }}
        />
      )}
    </FieldRow>
  )
}
