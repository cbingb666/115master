import { clsx } from '@/utils/clsx'

export const preferenceStyles = clsx({
  page: 'flex flex-col gap-7',
  sectionTitle: 'ui-text-muted mb-2 px-3 text-xs font-medium',
  group: 'divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg',
  row: 'flex min-h-13 items-center justify-between gap-4 py-2.5',
  label: 'text-base-content min-w-0 flex-1 text-sm',
})
