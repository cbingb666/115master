import type { FieldRowSlotProps } from '@115master/ui'
import type { VNodeChild } from 'vue'
import { Button, FieldRow, Input } from '@115master/ui'
import { I, Icon } from '@/icons'

interface SourceApiKeyFieldProps {
  label?: string
  value: string
  placeholder?: string
  visible: boolean
  describedBy?: string
  help?: VNodeChild
  onEdit: (value: string) => void
  onToggleVisibility: () => void
}

export function SourceApiKeyField({ label = 'API Key', value, placeholder, visible, describedBy, help, onEdit, onToggleVisibility }: SourceApiKeyFieldProps) {
  return (
    <FieldRow
      label={label}
      v-slots={{
        labelAddon: help ? () => help : undefined,
        default: ({ id }: FieldRowSlotProps) => (
          <Input
            id={id}
            size="sm"
            class="w-56 max-w-7/10 min-w-44 shrink-0"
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
                  aria-label={visible ? `隐藏 ${label}` : `显示 ${label}`}
                  onClick={onToggleVisibility}
                >
                  <Icon name={visible ? I.PREVIEW_OFF : I.PREVIEW_ON} size="xs" aria-hidden="true" />
                </Button>
              ),
            }}
          />
        ),
      }}
    />
  )
}
