import { useWindowSize } from '@vueuse/core'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { resolveThumbnailProfile } from '@/preferences/thumbnailQuality'
import { useVideoThumbnails } from './useVideoThumbnails'

export function usePlaybackThumbnails(options?: Omit<Parameters<typeof useVideoThumbnails>[0], 'profile'>) {
  const preferences = usePlayerPreferences()
  const { width } = useWindowSize({ initialWidth: 1280 })
  const thumbnails = useVideoThumbnails({
    ...options,
    profile: () => resolveThumbnailProfile(preferences.value.thumbnailQuality, width.value),
  })

  return {
    ...thumbnails,
    initialize(id: string, sources: Parameters<typeof thumbnails.initialize>[1]) {
      return thumbnails.initialize(id, sources, preferences.value.thumbnailsSamplingInterval)
    },
  }
}
