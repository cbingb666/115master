import { computed, shallowRef } from 'vue'
import { userSettings } from '@/utils/userSettings'

const history = shallowRef(userSettings.value.searchHistory)
const limit = shallowRef(userSettings.value.searchHistoryLimit)
userSettings.watch('searchHistory', (_, value) => history.value = value)
userSettings.watch('searchHistoryLimit', (_, value) => limit.value = value)

const preferences = {
  history: computed({
    get: () => history.value,
    set: (value: string[]) => userSettings.value.searchHistory = value,
  }),
  limit: computed({
    get: () => limit.value,
    set: (value: number) => userSettings.value.searchHistoryLimit = value,
  }),
}

export function useSearchPreferences() {
  return preferences
}
