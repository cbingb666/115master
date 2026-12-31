import type { LibraryFilm } from './model'
import { computed } from 'vue'

/** 同一次浏览中，扫描只补齐空位。始终从新快照取资料，删除或失效的版本不保留。 */
export function stableFilms(
  source: () => LibraryFilm[],
  scanning: () => boolean,
  identity: () => string,
  limit?: number,
  restore?: () => string[] | undefined,
) {
  let order: string[] | undefined
  let preserve = false
  let previousView: string | undefined
  return computed(() => {
    const view = identity()
    if (previousView !== view) {
      previousView = view
      order = restore?.()
      preserve = Boolean(order?.length)
    }
    const films = source()
    preserve = scanning() || preserve
    let next = films
    if (preserve && order?.length) {
      const byKey = new Map(films.map(film => [film.mediaKey, film]))
      next = []
      for (const key of order) {
        const film = byKey.get(key)
        if (film) {
          next.push(film)
          byKey.delete(key)
        }
      }
      next = next.concat([...byKey.values()])
    }
    if (limit)
      next = next.slice(0, limit)
    if (next.length || !preserve)
      order = next.map(film => film.mediaKey)
    return next
  })
}
