import type { InjectionKey } from 'vue'
import type { FileScore } from '@/utils/fileScore'

export interface DriveRating {
  id: string
  score: FileScore
}

export const driveRatingKey: InjectionKey<(rating: DriveRating) => Promise<void>> = Symbol('driveRating')
