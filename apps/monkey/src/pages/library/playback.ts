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

export function playLibraryVersion(router: Router, film: LibraryFilm, version: LibraryVersion | undefined, useProgress = false) {
  if (!isPlayableVersion(version))
    return
  const progress = useProgress ? playbackProgressForVersion(film, version) : undefined
  const startTime = progress ? resolveStartTime(progress, version) : undefined
  void router.push(playerRoute(version!.pickCode!, startTime)).catch(() => {})
}

export function playLibraryFilm(router: Router, film: LibraryFilm, useProgress = true) {
  const target = resolveLibraryPlayback(film, useProgress)
  if (!target)
    return
  void router.push(playerRoute(target.version.pickCode!, target.startTime)).catch(() => {})
}
