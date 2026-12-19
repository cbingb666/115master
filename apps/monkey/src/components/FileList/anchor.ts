export interface FileAnchor {
  id: string
  after?: string
  before?: string
  offset: number
  count: number
  focus?: { id: string, label?: string, picture?: string, control?: string }
}

export interface FileViewport {
  start: number
  end: number
  height: number
  scrollTop: number
  scrolling: boolean
  scrolled: boolean
}

export function captureAnchor(track: HTMLElement, top: number, bottom: number, keys: string[]): FileAnchor | undefined {
  for (const cell of track.querySelectorAll<HTMLElement>('[data-file-cell]')) {
    const rect = cell.getBoundingClientRect()
    if (rect.bottom <= top || rect.top >= bottom)
      continue
    const index = Number(cell.dataset.fileCell)
    const target = document.activeElement
    const focus = target?.closest<HTMLElement>('[data-file-cell]')
    return {
      id: keys[index],
      after: keys[index + 1],
      before: keys[index - 1],
      count: keys.length,
      offset: rect.top - top,
      focus: focus && track.contains(focus)
        ? {
            id: keys[Number(focus.dataset.fileCell)],
            label: target?.getAttribute('aria-label') ?? undefined,
            picture: target?.getAttribute('data-gallery-image') ?? undefined,
            control: target?.getAttribute('data-gallery-control') ?? undefined,
          }
        : undefined,
    }
  }
}

export function anchorIndex(keys: string[], anchor: FileAnchor) {
  for (const key of [anchor.id, anchor.after, anchor.before]) {
    if (key === undefined)
      continue
    const index = keys.indexOf(key)
    if (index >= 0)
      return index
  }
  return -1
}

export function restoreFocus(track: HTMLElement, keys: string[], anchor: FileAnchor, fallback: number) {
  if (!anchor.focus)
    return
  const { id, label, picture, control: name } = anchor.focus
  const index = keys.indexOf(id)
  const cell = track.querySelector<HTMLElement>(`[data-file-cell="${index < 0 ? fallback : index}"]`)
  if (!cell)
    return
  const control = index < 0
    ? undefined
    : [...cell.querySelectorAll<HTMLElement>('[aria-label], [data-gallery-image], [data-gallery-control]')]
        .find(element => picture ? element.dataset.galleryImage === picture : name ? element.dataset.galleryControl === name : label && element.getAttribute('aria-label') === label)
  const target = control ?? cell.querySelector<HTMLElement>('[data-gallery-name], [data-gallery-control="name"]') ?? cell.querySelector<HTMLElement>('[data-file-list-index]')
  target?.focus({ preventScroll: true })
}
