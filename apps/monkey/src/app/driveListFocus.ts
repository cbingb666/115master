import { shallowRef } from 'vue'

export const driveListFocus = shallowRef<string>()

export function requestDriveListFocus(path: string) {
  driveListFocus.value = path
}
