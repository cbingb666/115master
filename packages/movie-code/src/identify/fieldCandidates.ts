export type EvidenceSource = 'filename' | 'parent' | 'sibling' | 'nfo'

export interface FieldEvidence {
  source: EvidenceSource
  fragment: string
  reason: string
}

export interface FieldCandidate<T> {
  value: T
  score: number
  evidence: FieldEvidence
  supports: FieldEvidence[]
  conflicts: FieldEvidence[]
}

export function fieldCandidate<T>(
  value: T,
  score: number,
  source: EvidenceSource,
  fragment: string,
  reason: string,
): FieldCandidate<T> {
  return { value, score, evidence: { source, fragment, reason }, supports: [], conflicts: [] }
}

export function reviewField<T>(
  candidates: readonly FieldCandidate<T>[],
  minimum: number,
  equivalent: (a: T, b: T) => boolean = Object.is,
): FieldCandidate<T> | undefined {
  const credible = candidates.filter(candidate => candidate.score >= minimum)
  const best = credible.reduce<FieldCandidate<T> | undefined>((best, next) => !best || next.score > best.score ? next : best, undefined)
  if (!best || best.conflicts.length)
    return undefined
  for (const candidate of credible) {
    if (candidate === best)
      continue
    if (equivalent(best.value, candidate.value))
      best.supports.push(candidate.evidence)
    else
      best.conflicts.push(candidate.evidence)
  }
  return best.conflicts.length ? undefined : best
}
