import { setMotionPreference } from '@115master/ui'
import { userSettings } from './userSettings'

let initialized = false

/** All application entry points share the locally saved motion preference. */
export function initMotionPreference() {
  if (initialized)
    return
  setMotionPreference(userSettings.value.motion)
  userSettings.watch('motion', (_, mode) => setMotionPreference(mode))
  initialized = true
}
