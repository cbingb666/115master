import type { Api } from '@115master/drive115'
import { FILE_SCORE_VALUES } from '@115master/drive115/offline-web'

export type FileScore = Api.FileApi.Req.FileScore

const scores = FILE_SCORE_VALUES
export const fileScoreStars = scores.slice(1)

export function normalizeFileScore(value: unknown): FileScore {
  const score = typeof value === 'string' ? Number(value) : value
  if (typeof score !== 'number' || !Number.isFinite(score) || score <= 0)
    return 0
  return scores[Math.min(Math.trunc(score), scores.length - 1)] ?? 0
}
