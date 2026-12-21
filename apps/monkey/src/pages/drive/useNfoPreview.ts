import type { Share } from '@115master/drive115'
import type { NfoDocument } from '@115master/movie-source'
import type { NfoArtwork } from '@/adapters/movieSource'
import { onScopeDispose, shallowRef, watch } from 'vue'
import { loadDriveNfo, NFO_SIZE_ERROR } from '@/adapters/movieSource'
import { isNfoFile } from '@/utils/filesItem'

export type NfoPreviewState = { item: Share.Entity.FileItem } & (
  | { status: 'loading' }
  | { status: 'error', message: string }
  | { status: 'ready', document: NfoDocument, artwork: NfoArtwork[] }
)

export function useDriveNfoPreview(options: {
  active: () => boolean
  route: () => string
  items: () => readonly Share.Entity.FilesItem[]
  complete: () => boolean
}) {
  const state = shallowRef<NfoPreviewState>()
  let controller: AbortController | undefined
  let opener: HTMLElement | undefined

  function close(restoreFocus = true) {
    controller?.abort()
    controller = undefined
    state.value = undefined
    if (restoreFocus && opener?.isConnected && !opener.closest('[inert]'))
      opener.focus({ preventScroll: true })
    opener = undefined
  }

  async function load(item: Share.Entity.FileItem) {
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    state.value = { item, status: 'loading' }
    try {
      await loadDriveNfo(item, signal, () => ({
        items: options.items(),
        coverage: options.complete() ? 'complete' : 'partial',
      }), (document, artwork) => {
        state.value = { item, status: 'ready', document, artwork }
      })
    }
    catch (error) {
      if (!signal.aborted) {
        const message = error instanceof RangeError ? NFO_SIZE_ERROR : error instanceof Error ? error.message : 'NFO 加载失败，请重试'
        state.value = { item, status: 'error', message }
      }
    }
  }

  function open(item: Share.Entity.FilesItem, trigger = document.activeElement) {
    if (!isNfoFile(item) || !options.active())
      return false
    if (trigger instanceof HTMLElement && !trigger.closest('[data-app-nfo-preview]'))
      opener = trigger
    void load(item)
    return true
  }

  function retry() {
    if (state.value?.status === 'error')
      void load(state.value.item)
  }

  watch([options.active, options.route], () => close(false), { flush: 'sync' })
  watch(options.items, (items) => {
    const current = state.value?.item
    if (current && !items.some(item => item.fc === 1 && item.fid === current.fid && item.n === current.n))
      close(false)
  }, { flush: 'sync' })
  onScopeDispose(() => close(false))

  return { state, open, close, retry }
}
