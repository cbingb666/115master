export type ScrollbarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

const sizes: Record<ScrollbarSize, string> = {
  xs: 'ui-scrollbar-xs',
  sm: 'ui-scrollbar-sm',
  md: 'ui-scrollbar-md',
  lg: 'ui-scrollbar-lg',
  xl: 'ui-scrollbar-xl',
}

/**
 * Returns the UI-owned native scrollbar classes for a scroll container.
 * Applying them to a root container also styles scrollable descendants.
 * Native rendering uses standard CSS so the thumb can follow compositor scrolling.
 * Its geometry is browser-owned: xs/sm/md are thin, lg/xl use the system width,
 * and custom track insets do not apply.
 */
export function scrollbar(size: ScrollbarSize = 'md', rendering: 'styled' | 'native' = 'styled') {
  if (rendering === 'native')
    return ['ui-scrollbar', sizes[size], 'ui-scrollbar-native'] as const
  return ['ui-scrollbar', sizes[size]] as const
}
