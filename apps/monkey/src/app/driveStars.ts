import type { InjectionKey } from 'vue'

export interface DriveStars {
  ids: readonly string[]
  starred: boolean
}

export const driveStarsKey: InjectionKey<(change: DriveStars) => void> = Symbol('driveStars')
