import type { Router } from 'vue-router'
import type { LibraryFilm, LibraryVersion } from './model'
import { isPlayableVersion, playbackProgressForVersion, resolveLibraryPlayback, resolveStartTime } from './model'

function playerRoute(pickCode: string, startTime?: number) {
  return {
    name: 'video' as const,
    params: { pickCode },
    state: { libraryPlayback: true },
    ...(startTime !== undefined && startTime > 0 ? { query: { t: String(Math.floor(startTime)) } } : {}),
  }
}

export function playLibraryVersion(router: Router, film: LibraryFilm, version: LibraryVersion | undefined, useProgress: boolean | { startTime: number } = false) {
  if (!isPlayableVersion(version))
    return
  const fileStart = typeof useProgress === 'object'
  const startTime = fileStart
    ? useProgress.startTime
    : useProgress ? resolveStartTime(playbackProgressForVersion(film, version), version) : undefined
  const route = playerRoute(version!.pickCode!, startTime)
  void router.push(fileStart
    ? { ...route, query: { t: route.query?.t ?? '0' }, state: { libraryPlayback: true, libraryFileStart: true } }
    : route).catch(() => {})
}

export function playLibraryFilm(router: Router, film: LibraryFilm, useProgress = true) {
  const target = resolveLibraryPlayback(film, useProgress)
  if (!target)
    return
  void router.push(playerRoute(target.version.pickCode!, target.startTime)).catch(() => {})
}
