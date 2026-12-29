import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, ActionMenuItem } from '@115master/ui'
import type { useDriveAction } from '@/hooks/useDriveAction'
import type { useDriveStore } from '@/store/driveList'
import type { useShortcutStore } from '@/store/shortcutList'
import { computed, h } from 'vue'
import { router } from '@/app/router'
import FileRatingIcon from '@/components/FileRating/FileRatingIcon'
import { useLockFn } from '@/hooks/useLockFn'
import { I } from '@/icons'
import { isUntranscodedVideo } from '@/transcode'
import { actionIcon } from '@/utils/action'
import { normalizeFileScore } from '@/utils/fileScore'
import { getFilesItemId, getFilesItemParent, isExtractable } from '@/utils/filesItem'

type DriveAction = ReturnType<typeof useDriveAction>
type DriveStore = ReturnType<typeof useDriveStore>
type ShortcutStore = Pick<ReturnType<typeof useShortcutStore>, 'has'>

interface ActionSource {
  values: () => Share.Entity.FilesItem[]
  parent: () => string
  previous: () => string | undefined
  afterRemove?: (parent: string) => void | Promise<unknown>
}

interface ActionOptions {
  deleteCurrentFolder?: ActionMenuItem
  onConfirmed?: () => void
  ratingFocus?: () => (() => void) | undefined
  review?: (items: Share.Entity.FilesItem[], destination?: string) => Promise<boolean> | undefined
}

/** Drive 页面操作：绑定当前目录与选择态，并按操作结果更新受影响的列表条目。 */
export function useDrivePageActions(
  store: DriveStore,
  action: DriveAction,
  shortcuts: ShortcutStore,
  source?: ActionSource,
  options?: ActionOptions,
) {
  const values = computed(() => source ? source.values() : store.selection.values)
  const parent = computed(() => source ? source.parent() : store.nav.cid)
  const previous = computed(() => source ? source.previous() : store.prevLevel?.cid)

  async function newFolder() {
    const refresh = store.beginRefresh()
    if (await action.newFolder(store.nav.cid))
      void refresh()
  }

  async function top() {
    const items = [...values.value]
    const is_top = items.some(item => item.is_top === 1) ? 0 : 1
    const commit = store.beginMutation()
    if (await action.topBatch(items))
      await commit(items.map(item => ({ id: getFilesItemId(item), patch: { is_top } })))
  }

  async function star() {
    const items = [...values.value]
    const m = items.some(item => Number(item.m) === 1) ? 0 : 1
    const commit = store.beginMutation()
    if (await action.starBatch(items))
      await commit(items.map(item => ({ id: getFilesItemId(item), patch: { m } })))
  }

  async function move() {
    const items = [...values.value]
    const reviewed = options?.review?.(items)
    if (reviewed) {
      await reviewed
      return
    }
    const cid = parent.value
    const commit = store.beginMutation()
    const res = options?.onConfirmed
      ? await action.moveBatch(store.nav.cid, items, options.onConfirmed)
      : await action.moveBatch(store.nav.cid, items)
    if (res.success) {
      const applied = await commit(items.map(item => ({ id: getFilesItemId(item), destination: res.pid })))
      if (applied && res.pid !== cid)
        await source?.afterRemove?.(cid)
    }
  }

  async function improve() {
    const items = [...values.value]
    const cid = parent.value
    const destination = previous.value ?? '0'
    const commit = store.beginMutation()
    const folder = store.path.find(item => item.cid === cid)
    const result = options?.onConfirmed
      ? await action.improve(items, destination, folder, options.onConfirmed)
      : await action.improve(items, destination, folder)
    if (result.removed) {
      if (!await commit([]))
        return
      if (router.currentRoute.value.name === 'drive' && (store.nav.cid === cid || store.path.some(folder => folder.cid === cid)))
        await router.push({ name: 'drive', params: { cid: destination === '0' ? '' : destination } })
      return
    }
    if (result.success) {
      const applied = await commit(items.map(item => ({ id: getFilesItemId(item), destination })))
      if (applied && destination !== cid)
        await source?.afterRemove?.(cid)
    }
  }

  const renameItem = useLockFn(async (item: Share.Entity.FilesItem) => {
    const commit = store.beginMutation()
    const n = await action.renameItem(item)
    if (n)
      await commit([{ id: getFilesItemId(item), patch: { n } }])
  })

  async function extract(item: Share.Entity.FilesItem) {
    const refresh = store.beginRefresh()
    if (isExtractable(item) && await action.extract(item))
      await refresh()
  }

  async function remove() {
    const cid = parent.value
    const items = [...values.value]
    const commit = store.beginMutation()
    const ok = options?.onConfirmed
      ? await action.deleteBatch(cid, items, options.onConfirmed)
      : await action.deleteBatch(cid, items)
    if (!ok)
      return
    if (await commit(items.map(item => ({ id: getFilesItemId(item), remove: true }))))
      await source?.afterRemove?.(cid)
  }

  async function cloudDownload(defaultUrls = '') {
    const refresh = store.beginRefresh()
    if (await action.cloudDownload(store.nav.cid, store.path, defaultUrls))
      void refresh()
  }

  async function tag() {
    await action.tagBatch(values.value)
  }

  async function shortcut() {
    const item = values.value[0]
    if (values.value.length !== 1 || item?.fc !== 0)
      return
    const commit = store.beginMutation()
    if (await action.setShortcut(item.cid, !shortcuts.has(item.cid)))
      await commit([])
  }

  async function dragMove(cid: string, items: Share.Entity.FilesItem[], onConfirm?: () => void) {
    const targets = [...items]
    const reviewed = options?.review?.(targets, cid)
    if (reviewed)
      return reviewed
    const commit = store.beginMutation()
    const success = await action.dragMove(cid, targets, onConfirm)
    if (success)
      await commit(targets.map(item => ({ id: getFilesItemId(item), destination: cid })))
    return success
  }

  const topActive = computed(() => values.value.some(item => item.is_top))
  const starActive = computed(() => values.value.some(item => Number(item.m) === 1))
  const ratingIds = computed(() => values.value.map(getFilesItemId))
  const canRate = computed(() => ratingIds.value.length > 0 && ratingIds.value.every(id => !!id && id !== '0'))
  const ratingScore = computed(() => {
    const score = normalizeFileScore(values.value[0]?.score)
    if (values.value.every(item => normalizeFileScore(item.score) === score))
      return score
  })
  const shortcutItem = computed(() => values.value.length === 1 && values.value[0]?.fc === 0
    ? values.value[0]
    : undefined)
  const shortcutActive = computed(() => shortcutItem.value ? shortcuts.has(shortcutItem.value.cid) : false)
  const atoms = {
    info: {
      id: 'info',
      label: '文件信息',
      leading: actionIcon(I.FILE_INFO),
      visible: computed(() => values.value.length === 1 && getFilesItemId(values.value[0]!) !== '0'),
      onSelect: () => {
        if (values.value.length === 1)
          action.showItemInfo(values.value[0]!)
      },
    },
    download: {
      id: 'download',
      label: '下载',
      leading: actionIcon(I.DOWNLOAD),
      visible: computed(() => values.value.some(item => item.fc === 1)),
      onSelect: () => action.downloadBatch(values.value),
    },
    extract: {
      id: 'extract',
      label: '解压缩',
      leading: actionIcon(I.FILE_ARCHIVE),
      visible: computed(() => values.value.length === 1 && isExtractable(values.value[0])),
      onSelect: async () => {
        if (values.value.length === 1)
          await extract(values.value[0])
      },
    },
    accelerate: {
      id: 'accelerate',
      label: '加速转码',
      leading: actionIcon(I.TRANSCODE),
      visible: computed(() => values.value.length === 1 && isUntranscodedVideo(values.value[0]!)),
      onSelect: async () => {
        const item = values.value.length === 1 ? values.value[0] : undefined
        if (item)
          await action.accelerateItem(item, options?.onConfirmed)
      },
    },
    top: {
      id: 'top',
      label: () => topActive.value ? '取消置顶' : '置顶',
      leading: actionIcon(() => topActive.value ? I.TOP_SOLID : I.TOP),
      tone: () => topActive.value ? 'primary' : 'default',
      onSelect: top,
    },
    star: {
      id: 'star',
      label: () => starActive.value ? '取消收藏' : '收藏',
      leading: actionIcon(() => starActive.value ? I.BOOKMARK_FILL : I.BOOKMARK),
      tone: () => starActive.value ? 'primary' : 'default',
      onSelect: star,
    },
    move: {
      id: 'move',
      label: '移动',
      leading: actionIcon(I.MOVE),
      onSelect: move,
    },
    improve: {
      id: 'improve',
      label: '移到上级',
      leading: actionIcon(I.FILE_IMPROVE),
      visible: computed(() => previous.value !== undefined),
      onSelect: improve,
    },
    rename: {
      id: 'rename',
      label: '重命名',
      leading: actionIcon(I.RENAME),
      visible: computed(() => values.value.length === 1),
      onSelect: () => {
        const item = values.value[0]
        if (item)
          return renameItem(item)
      },
    },
    tag: {
      id: 'tag',
      label: '打标签',
      leading: actionIcon(I.TAG),
      onSelect: tag,
    },
    shortcut: {
      id: 'shortcut',
      label: () => shortcutActive.value ? '取消快捷入口' : '设为快捷入口',
      leading: actionIcon(() => shortcutActive.value ? I.SHORTCUT_FILL : I.SHORTCUT),
      tone: () => shortcutActive.value ? 'primary' : 'default',
      visible: computed(() => shortcutItem.value !== undefined),
      onSelect: shortcut,
    },
    delete: {
      id: 'delete',
      label: '删除',
      leading: actionIcon(I.DELETE),
      tone: 'destructive',
      onSelect: remove,
    },
  } satisfies Record<string, ActionMenuItem>

  const manageGroup = [atoms.top, atoms.star, atoms.tag, atoms.shortcut]
  const commonGroups: ActionMenuGroup[] = [
    [atoms.extract, atoms.accelerate, atoms.move, atoms.improve, atoms.rename],
    [atoms.download, atoms.info],
  ]
  const groups: ActionMenuGroup[] = [manageGroup, ...commonGroups, [atoms.delete]]

  function openParent(item: Share.Entity.FilesItem, focus = false) {
    const cid = getFilesItemParent(item)
    if (cid) {
      void router.push({
        name: 'drive',
        params: { cid: cid === '0' ? '' : cid },
        ...(focus && { query: { locate: getFilesItemId(item), ...(item.fc === 0 && { locateKind: 'folder' }), focus: '1' } }),
      })
    }
  }

  const menuGroups: ActionMenuGroup[] = [
    [{
      id: 'open-parent',
      label: '打开所在文件夹',
      leading: actionIcon(I.OPEN_FOLDER),
      visible: computed(() => !source && (store.nav.area !== 'all' || !!store.query.tags)
        && values.value.length === 1 && !!getFilesItemParent(values.value[0]!)),
      onSelect: () => {
        const item = values.value.length === 1 ? values.value[0] : undefined
        if (item)
          openParent(item)
      },
    }],
    [atoms.top, atoms.star, {
      id: 'rating',
      label: '评分',
      leading: () => h(FileRatingIcon, { score: ratingScore.value ?? 0 }),
      tone: () => ratingScore.value ? 'primary' : 'default',
      visible: canRate,
      onSelect: () => {
        const [item] = values.value
        if (item && canRate.value) {
          const ids = ratingIds.value
          const label = ids.length === 1 ? item.n : `已选 ${ids.length} 项`
          const restore = options?.ratingFocus?.()
          return action.rateFiles({ ids, label, initialScore: ratingScore.value }).finally(restore)
        }
      },
    }, atoms.tag, atoms.shortcut],
    ...commonGroups,
    [{
      id: 'feedback',
      label: '反馈错误',
      leading: actionIcon(I.FEEDBACK),
      visible: computed(() => values.value.length === 1 && getFilesItemId(values.value[0]!) !== '0'),
      onSelect: () => {
        if (values.value.length === 1)
          action.showFeedback(values.value[0]!.n)
      },
    }],
    options?.deleteCurrentFolder ? [options.deleteCurrentFolder, atoms.delete] : [atoms.delete],
  ]

  return {
    openParent,
    renameItem,
    move,
    tag,
    groups,
    menuGroups,
    newFolder,
    cloudDownload,
    dragMove,
    extract,
  }
}
