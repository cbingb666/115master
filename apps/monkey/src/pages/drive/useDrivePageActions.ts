import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, ActionMenuItem } from '@115master/ui'
import type { useDriveAction } from '@/hooks/useDriveAction'
import type { useDriveStore } from '@/store/driveList'
import type { useShortcutStore } from '@/store/shortcutList'
import { computed } from 'vue'
import { I } from '@/icons'
import { actionIcon } from '@/utils/action'

type DriveAction = ReturnType<typeof useDriveAction>
type DriveStore = ReturnType<typeof useDriveStore>
type ShortcutStore = Pick<ReturnType<typeof useShortcutStore>, 'has'>

interface ActionSource {
  values: () => Share.Entity.FilesItem[]
  parent: () => string
  previous: () => string | undefined
  afterRemove?: (parent: string) => void | Promise<unknown>
}

/** Drive 页面操作：绑定当前目录与选择态，并统一处理操作后的列表刷新。 */
export function useDrivePageActions(
  store: DriveStore,
  action: DriveAction,
  shortcuts: ShortcutStore,
  source?: ActionSource,
) {
  const values = computed(() => source ? source.values() : store.selection.values)
  const parent = computed(() => source ? source.parent() : store.nav.cid)
  const previous = computed(() => source ? source.previous() : store.prevLevel?.cid)

  async function newFolder() {
    if (await action.newFolder(store.nav.cid))
      store.afterAction()
  }

  async function top() {
    if (await action.topBatch(values.value))
      store.afterAction()
  }

  async function star() {
    if (await action.starBatch(values.value))
      store.afterAction()
  }

  async function move() {
    const res = await action.moveBatch(parent.value, values.value)
    if (res.success)
      await store.afterAction()
  }

  async function improve() {
    if (await action.improve(values.value, previous.value ?? '0'))
      await store.afterAction()
  }

  async function rename() {
    if (await action.renameItem(values.value[0]))
      store.afterAction()
  }

  async function remove() {
    const cid = parent.value
    if (!await action.deleteBatch(cid, values.value))
      return
    if (source?.afterRemove) {
      await source.afterRemove(cid)
      return
    }
    store.afterAction()
  }

  async function cloudDownload(defaultUrls = '') {
    if (await action.cloudDownload(store.nav.cid, store.path, defaultUrls))
      store.afterAction()
  }

  async function tag() {
    await action.tagBatch(values.value)
  }

  async function shortcut() {
    const item = values.value[0]
    if (values.value.length !== 1 || item?.fc !== 0)
      return
    if (await action.setShortcut(item.cid, !shortcuts.has(item.cid)))
      await store.afterAction()
  }

  async function dragMove(cid: string, items: Share.Entity.FilesItem[], onConfirm?: () => void) {
    const success = await action.dragMove(cid, items, onConfirm)
    if (success)
      await store.afterAction()
    return success
  }

  const topActive = computed(() => values.value.some(item => item.is_top))
  const starActive = computed(() => values.value.some(item => item.m))
  const shortcutItem = computed(() => values.value.length === 1 && values.value[0]?.fc === 0
    ? values.value[0]
    : undefined)
  const shortcutActive = computed(() => shortcutItem.value ? shortcuts.has(shortcutItem.value.cid) : false)
  const atoms = {
    download: {
      id: 'download',
      label: '下载',
      leading: actionIcon(I.DOWNLOAD),
      visible: computed(() => values.value.some(item => item.fc === 1)),
      onSelect: () => action.downloadBatch(values.value),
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
      label: () => starActive.value ? '取消星标' : '星标',
      leading: actionIcon(() => starActive.value ? I.STAR_FILL : I.STAR),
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
      label: '提到上级',
      leading: actionIcon(I.FILE_IMPROVE),
      visible: computed(() => previous.value !== undefined),
      onSelect: improve,
    },
    rename: {
      id: 'rename',
      label: '重命名',
      leading: actionIcon(I.RENAME),
      visible: computed(() => values.value.length === 1),
      onSelect: rename,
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
      leading: actionIcon(I.SHORTCUT),
      tone: () => shortcutActive.value ? 'primary' : 'default',
      visible: computed(() => shortcutItem.value !== undefined),
      onSelect: shortcut,
    },
    delete: {
      id: 'delete',
      label: '删除',
      leading: actionIcon(I.DELETE),
      onSelect: remove,
    },
  } satisfies Record<string, ActionMenuItem>

  const groups: ActionMenuGroup[] = [
    [atoms.top, atoms.star, atoms.tag, atoms.shortcut],
    [atoms.download, atoms.move, atoms.improve, atoms.rename],
    [atoms.delete],
  ]

  return {
    groups,
    newFolder,
    cloudDownload,
    dragMove,
  }
}
