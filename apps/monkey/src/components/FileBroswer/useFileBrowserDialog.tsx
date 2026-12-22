import type { Share } from '@115master/drive115'
import type {
  FileBrowserFileOptions,
  FileBrowserMoveOptions,
  FileBrowserMoveSelection,
  FileBrowserPathSelection,
  FileBrowserPickOptions,
  FileBrowserSaveOptions,
  FileBrowserUploadOptions,
} from './openFileBrowserDialog'
import { hasInjectionContext, inject } from 'vue'
import { routerKey } from 'vue-router'
import { useAppModal } from '@/app/modal'
import { router as applicationRouter } from '@/app/router'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useQueryNav } from '@/hooks/useDriveNav'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { useShortcutStore } from '@/store/shortcutList'
import { drive115 } from '@/utils/drive115Instance'
import { createInAppFileBrowserRuntime } from './inAppRuntime'
import { createLocationCatalog } from './locations/locationCatalog'
import {
  createDefaultLocationSource,
  createMoveLocationSource,
  createRecentLocationSource,
  createRootLocationSource,
  createShortcutLocationSource,
  shareOfflineDownloadPath,
} from './locations/locationSources'
import { openFileBrowserDialog } from './openFileBrowserDialog'

export type {
  FileBrowserFileOptions,
  FileBrowserMoveOptions,
  FileBrowserMoveSelection,
  FileBrowserPathSelection,
  FileBrowserPickOptions,
  FileBrowserSaveOptions,
  FileBrowserUploadOptions,
}

/** 文件浏览器对话框（站内默认装配） */
export function useFileBrowserDialog() {
  const modal = useAppModal()
  const router = hasInjectionContext() ? inject(routerKey, applicationRouter) : applicationRouter
  const shortcuts = useShortcutStore()
  const pageSize = useFilePageSize()
  const loadMode = useDriveListMode()
  const runtime = createInAppFileBrowserRuntime()

  function open(options: FileBrowserPickOptions): Promise<FileBrowserPathSelection | Share.Entity.FileItem | false> {
    const sharedOffline = options.intent !== 'move'
      ? shareOfflineDownloadPath(drive115.offline)
      : undefined
    const locations = createLocationCatalog([
      createRootLocationSource(),
      ...(sharedOffline ? [createDefaultLocationSource(sharedOffline)] : []),
      createShortcutLocationSource(shortcuts),
      ...(sharedOffline
        ? [createRecentLocationSource(sharedOffline)]
        : [createMoveLocationSource(drive115.file)]),
    ])
    void locations.load()

    return openFileBrowserDialog(options, {
      modal,
      runtime,
      locations,
      pageSize,
      loadMode,
      createNav: navOptions => useQueryNav(router, navOptions),
    })
  }

  function pick(options: FileBrowserFileOptions): Promise<Share.Entity.FileItem | false>
  function pick(options: FileBrowserMoveOptions): Promise<FileBrowserMoveSelection | false>
  function pick(options: FileBrowserSaveOptions | FileBrowserUploadOptions): Promise<FileBrowserPathSelection | false>
  async function pick(options: FileBrowserPickOptions): Promise<FileBrowserMoveSelection | FileBrowserPathSelection | Share.Entity.FileItem | false> {
    const result = await open(options)
    if (!result)
      return false
    if ('fc' in result)
      return result
    if (options.intent === 'move')
      return { cid: result.cid }
    return result
  }

  return { pick }
}
