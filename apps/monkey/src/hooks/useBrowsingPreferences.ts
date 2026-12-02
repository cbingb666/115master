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

const preferences = {
  showOfficialMoviePreview: createPreference('showOfficialMoviePreview'),
  showOfficialActressAvatar: createPreference('showOfficialActressAvatar'),
  showDriveActressAvatar: createPreference('showDriveActressAvatar'),
  showPlayerMovieInfo: createPreference('showPlayerMovieInfo'),
  imageClickZoom: createPreference('imageClickZoom'),
}

export function useBrowsingPreferences() {
  return preferences
}
