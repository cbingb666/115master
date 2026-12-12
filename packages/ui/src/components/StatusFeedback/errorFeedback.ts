import type { StatusFeedbackProps } from './StatusFeedback'

type Feedback = Pick<StatusFeedbackProps, 'message'>
  & Partial<Pick<StatusFeedbackProps, 'detailLabel' | 'detailText'>>

const media: Record<number, string> = {
  1: 'Aborted',
  2: 'Network Error',
  3: 'Decode Error',
  4: 'Source Not Supported',
}

function isMediaError(value: unknown): value is MediaError {
  return typeof MediaError !== 'undefined' && value instanceof MediaError
}

export function formatError(value: unknown): string {
  if (value instanceof Error)
    return `${value.name}: ${value.message}`
  if (isMediaError(value))
    return media[value.code] ?? (value.message || 'Media Error')
  if (value == null)
    return ''
  return String(value)
}

/** Adapts application errors to the UI Foundation status-feedback interface. */
export function errorFeedback(value: unknown): Feedback {
  const message = formatError(value)

  if (!(value instanceof Error))
    return { message }

  return {
    message,
    detailLabel: '查看错误',
    detailText: value.stack || message,
  }
}
