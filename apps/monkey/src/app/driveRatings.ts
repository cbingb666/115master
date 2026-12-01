import type { InjectionKey } from 'vue'
import type { FileScore } from '@/utils/fileScore'

export interface DriveRating {
  id: string
  score: FileScore
}

export interface DriveRatings {
  ids: readonly string[]
  score: FileScore
}

export const driveRatingKey: InjectionKey<(rating: DriveRatings) => Promise<void>> = Symbol('driveRating')
