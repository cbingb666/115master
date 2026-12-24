import type { Share } from '@115master/drive115'
import type { ActionMenuGroup } from '@115master/ui'
import type { PropType } from 'vue'
import type { LibraryFileLabel, LibraryFilm, LibraryVersion } from '../model'
import { ActionMenu } from '@115master/ui'
import { computed, defineComponent, ref } from 'vue'
import { useDriveAction } from '@/hooks/useDriveAction'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { formatFileSize, versionSpec } from '../model'
import { useLibraryDataStore } from '../store'

export default defineComponent({
  name: 'LibraryVersionCard',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    version: { type: Object as PropType<LibraryVersion>, required: true },
    index: { type: Number, default: 0 },
    isDefault: { type: Boolean, default: false },
    labels: { type: Array as PropType<readonly LibraryFileLabel[]>, default: () => [] },
    folderName: { type: String, default: '' },
    progressPercent: { type: Number, default: undefined },
    onPlay: { type: Function as PropType<(version: LibraryVersion) => void>, required: true },
    onLocate: { type: Function as PropType<(version: LibraryVersion) => void>, required: true },
    onOpenFolder: { type: Function as PropType<(version: LibraryVersion) => void>, required: true },
  },
  setup(props) {
    const mediaLibrary = useMediaLibraryStore()
    const data = useLibraryDataStore()
    const actions = useDriveAction()
    const manageRef = ref<HTMLButtonElement | null>(null)
    const menuOpen = ref(false)
    const starred = ref(false)

    const driveItem = computed<Share.Entity.FilesItem>(() => {
      const version = props.version
      const fl = props.labels.map(label => ({
        id: label.id,
        name: label.name,
        color: label.color,
        create_time: 0,
        update_time: 0,
        sort: '',
      }))
      return {
        fc: 1,
        fid: version.fid,
        n: version.fileName,
        ns: version.fileName,
        pc: version.pickCode ?? '',
        ico: version.extension,
        s: version.sizeBytes,
        pid: version.parentNativeId,
        iv: 1,
        m: starred.value ? 1 : 0,
        t: 0,
        tu: 0,
        play_long: version.durationSec ?? 0,
        current_time: 0,
        sha: '',
        is_top: 0,
        u: '',
        score: 0,
        ...(fl.length ? { fl } : {}),
      } as Share.Entity.FilesItem
    })

    const specs = computed(() => {
      const version = props.version
      const parts = [versionSpec(version)]
      if (version.qualityTags.length)
        parts.push(version.qualityTags.slice(0, 3).join(' · '))
      if (version.season !== undefined || version.episode !== undefined) {
        const season = version.season !== undefined ? `S${String(version.season).padStart(2, '0')}` : ''
        const episode = version.episode !== undefined ? `E${String(version.episode).padStart(2, '0')}` : ''
        parts.unshift(`${season}${episode}`)
      }
      if (version.edition)
        parts.unshift(version.edition)
      return parts.filter(Boolean).join(' · ')
    })

    async function syncAfterMutation() {
      await mediaLibrary.triggerIncrementalSync({ reason: 'manual' }).catch(() => {})
      await data.reloadFolderLabels([props.version.parentNativeId])
      await data.refresh()
    }

    function scheduleLabelReload() {
      if (typeof window === 'undefined')
        return
      window.setTimeout(() => {
        void data.reloadFolderLabels([props.version.parentNativeId])
      }, 1200)
    }

    const menuGroups = computed<ActionMenuGroup[]>(() => [
      [
        {
          id: 'play',
          label: '播放此版本',
          leading: () => <Icon name={I.PLAY} size="sm" />,
          onSelect: () => props.onPlay(props.version),
        },
        {
          id: 'locate',
          label: '定位到网盘',
          leading: () => <Icon name={I.LIBRARY_LOCATE} size="sm" />,
          onSelect: () => props.onLocate(props.version),
        },
        {
          id: 'open-drive',
          label: '在网盘打开',
          leading: () => <Icon name={I.LIBRARY_FOLDER} size="sm" />,
          onSelect: () => props.onLocate(props.version),
        },
        {
          id: 'info',
          label: '文件信息',
          leading: () => <Icon name={I.FILE_INFO} size="sm" />,
          onSelect: () => actions.showItemInfo(driveItem.value),
        },
      ],
      [
        {
          id: 'rename',
          label: '重命名',
          leading: () => <Icon name={I.RENAME} size="sm" />,
          onSelect: async () => {
            const renamed = await actions.renameItem(driveItem.value)
            if (renamed)
              await syncAfterMutation()
          },
        },
        {
          id: 'tag',
          label: '打标签',
          leading: () => <Icon name={I.TAG} size="sm" />,
          onSelect: () => {
            void actions.tagBatch([driveItem.value])
            scheduleLabelReload()
          },
        },
        {
          id: 'star',
          label: starred.value ? '取消收藏' : '收藏',
          leading: () => <Icon name={starred.value ? I.BOOKMARK_FILL : I.BOOKMARK} size="sm" />,
          onSelect: async () => {
            if (await actions.starBatch([driveItem.value])) {
              starred.value = !starred.value
              await data.refresh()
            }
          },
        },
        {
          id: 'move',
          label: '移动到',
          leading: () => <Icon name={I.MOVE} size="sm" />,
          onSelect: async () => {
            const result = await actions.moveBatch(props.version.parentNativeId, [driveItem.value])
            if (result.success)
              await syncAfterMutation()
          },
        },
        {
          id: 'delete',
          label: '删除',
          leading: () => <Icon name={I.DELETE} size="sm" />,
          tone: 'destructive',
          onSelect: async () => {
            if (await actions.deleteBatch(props.version.parentNativeId, [driveItem.value]))
              await syncAfterMutation()
          },
        },
      ],
    ])

    return () => {
      const version = props.version
      const missing = version.presence !== 'present'
      return (
        <article class={['lib-file-row', missing && 'is-missing']} data-file-uid={version.fileUid}>
          <div class="lib-file-row__main">
            <div class="lib-file-row__head">
              <div class="lib-file-row__name-wrap">
                <span class="lib-file-row__format">{version.formatLabel}</span>
                <span class="lib-file-row__name" title={version.fileName}>{version.fileName}</span>
                {props.isDefault && <span class="lib-def-tag" data-default-version="">默认</span>}
                {version.contentChangedWarning && <span class="lib-warn-tag">文件已变化</span>}
                {missing && <span class="lib-warn-tag">文件缺失</span>}
              </div>
              <span class="lib-file-row__size app-font-file-size">{formatFileSize(version.sizeBytes)}</span>
            </div>
            <div class="lib-file-row__meta">
              <span>{specs.value}</span>
              {typeof props.progressPercent === 'number' && (
                <span class="lib-file-row__progress">{`已看 ${props.progressPercent}%`}</span>
              )}
            </div>
            <div class="lib-file-row__tags">
              <button
                type="button"
                class="lib-dir-chip"
                data-action="open-in-drive"
                title="打开所在目录"
                onClick={() => props.onOpenFolder(version)}
              >
                <Icon name={I.LIBRARY_FOLDER} size="xs" aria-hidden="true" />
                {props.folderName || '全部文件'}
              </button>
              {props.labels.map(label => (
                <span
                  key={label.id}
                  class="lib-file-tag"
                  style={label.color ? { '--tag-color': label.color } : undefined}
                >
                  {label.name}
                </span>
              ))}
            </div>
          </div>
          <div class="lib-file-row__actions">
            <button
              type="button"
              class="lib-btn lib-btn--soft lib-btn--sm"
              data-action="play-file"
              disabled={missing || !version.pickCode}
              title={!version.pickCode ? '缺少播放地址' : missing ? '文件缺失' : '播放此版本'}
              onClick={() => props.onPlay(version)}
            >
              <Icon name={I.PLAY} size="xs" aria-hidden="true" />
              播放
            </button>
            <button
              type="button"
              class="lib-btn lib-btn--soft lib-btn--sm"
              data-action="locate"
              disabled={missing}
              title="定位到网盘"
              onClick={() => props.onLocate(version)}
            >
              <Icon name={I.LIBRARY_LOCATE} size="xs" aria-hidden="true" />
              定位
            </button>
            <button
              ref={manageRef}
              type="button"
              class="lib-btn lib-btn--soft lib-btn--sm"
              data-action="manage-file"
              aria-haspopup="menu"
              aria-expanded={menuOpen.value}
              onClick={() => menuOpen.value = !menuOpen.value}
            >
              <Icon name={I.LIBRARY_MANAGE} size="xs" aria-hidden="true" />
              管理
            </button>
            <ActionMenu
              aria-label="文件管理"
              anchor={manageRef.value ?? undefined}
              placement="bottom-end"
              groups={menuGroups.value}
              open={menuOpen.value}
              onUpdate:open={open => menuOpen.value = open}
            />
          </div>
        </article>
      )
    }
  },
})
