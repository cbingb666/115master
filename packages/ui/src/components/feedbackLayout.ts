export type FeedbackLayout = 'page' | 'panel' | 'compact'

export const feedbackPadding: Record<FeedbackLayout, string> = {
  page: 'px-4 py-8',
  panel: 'px-4 py-6',
  compact: 'px-3 py-3',
}

export const feedbackGap: Record<FeedbackLayout, string> = {
  page: 'gap-3',
  panel: 'gap-2.5',
  compact: 'gap-1.5',
}

export const feedbackIconSize: Record<FeedbackLayout, string> = {
  page: 'size-10',
  panel: 'size-8',
  compact: 'size-5',
}

export const feedbackTitle: Record<FeedbackLayout, string> = {
  page: 'text-base leading-snug',
  panel: 'text-sm leading-snug',
  compact: 'text-xs leading-tight',
}

export const feedbackDescription: Record<FeedbackLayout, string> = {
  page: 'text-sm leading-relaxed',
  panel: 'text-xs leading-relaxed',
  compact: 'text-xs leading-relaxed',
}
