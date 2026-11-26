export type ScrollbarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

const sizes: Record<ScrollbarSize, string> = {
  xs: 'ui-scrollbar-xs',
  sm: 'ui-scrollbar-sm',
  md: 'ui-scrollbar-md',
  lg: 'ui-scrollbar-lg',
  xl: 'ui-scrollbar-xl',
}

/**
 * Sets the scrollbar size for a container and its scrollable descendants.
 * With overlay scrollbars installed, both rendering options use the overlay.
 * The native fallback uses standard CSS and browser-owned track geometry.
 */
export function scrollbar(size: ScrollbarSize = 'md', rendering: 'styled' | 'native' = 'styled') {
  if (rendering === 'native')
    return ['ui-scrollbar', sizes[size], 'ui-scrollbar-native'] as const
  return ['ui-scrollbar', sizes[size]] as const
}
