import { computed, shallowRef } from 'vue'
import { userSettings } from '@/utils/userSettings'

export type BrowsingPreferenceKey
  = | 'showOfficialMoviePreview'
    | 'showOfficialActressAvatar'
    | 'showDriveActressAvatar'
    | 'showPlayerMovieInfo'

function createPreference<K extends BrowsingPreferenceKey | 'imageClickZoom'>(key: K) {
  const value = shallowRef(userSettings.value[key])
  userSettings.watch(key, (_, next) => value.value = next)
  return computed({
    get: () => value.value,
    set: next => userSettings.value[key] = next,
  })
}

let preferences: {
  showOfficialMoviePreview: ReturnType<typeof createPreference<'showOfficialMoviePreview'>>
  showOfficialActressAvatar: ReturnType<typeof createPreference<'showOfficialActressAvatar'>>
  showDriveActressAvatar: ReturnType<typeof createPreference<'showDriveActressAvatar'>>
  showPlayerMovieInfo: ReturnType<typeof createPreference<'showPlayerMovieInfo'>>
  imageClickZoom: ReturnType<typeof createPreference<'imageClickZoom'>>
} | undefined

export function useBrowsingPreferences() {
  preferences ??= {
    showOfficialMoviePreview: createPreference('showOfficialMoviePreview'),
    showOfficialActressAvatar: createPreference('showOfficialActressAvatar'),
    showDriveActressAvatar: createPreference('showDriveActressAvatar'),
    showPlayerMovieInfo: createPreference('showPlayerMovieInfo'),
    imageClickZoom: createPreference('imageClickZoom'),
  }
  return preferences
}
