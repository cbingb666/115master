import type { Router } from 'vue-router'
import type { LibraryFilm, LibraryVersion } from './model'
import { resolveStartTime } from './model'

function playerRoute(pickCode: string, startTime?: number) {
  return {
    name: 'video' as const,
    params: { pickCode },
    ...(startTime !== undefined && startTime > 0 ? { query: { t: String(Math.floor(startTime)) } } : {}),
  }
}

export function playLibraryVersion(router: Router, film: LibraryFilm, version: LibraryVersion | undefined, useProgress = false) {
  const progress = useProgress && film.progress && film.progress.version?.fileUid === version?.fileUid
    ? film.progress
    : undefined
  const target = version?.pickCode ? version : film.versions.find(item => item.pickCode)
  if (!target?.pickCode)
    return
  const startTime = progress ? resolveStartTime(progress, target) : undefined
  void router.push(playerRoute(target.pickCode, startTime)).catch(() => {})
}

export function playLibraryFilm(router: Router, film: LibraryFilm, useProgress = true) {
  const progressVersion = useProgress ? film.progress?.version : undefined
  const version = progressVersion && progressVersion.pickCode
    ? progressVersion
    : film.defaultVersion?.pickCode
      ? film.defaultVersion
      : film.versions.find(item => item.pickCode)
  playLibraryVersion(router, film, version, useProgress && version?.fileUid === progressVersion?.fileUid)
}
