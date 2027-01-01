import type { Share } from '@115master/drive115'
import type { ActionMenuGroup } from '@115master/ui'
import type { PropType } from 'vue'
import type { LibraryFileLabel, LibraryVersion } from '../model'
import { ActionMenu } from '@115master/ui'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, ref } from 'vue'
import { useDriveAction } from '@/hooks/useDriveAction'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { detailEpisode, versionQuality } from '../detailModel'
import { fileExtension, isLocatableVersion, isPlayableVersion, versionSpec } from '../model'
import { useLibraryDataStore } from '../store'

export default defineComponent({
  name: 'LibraryVersionCard',
  props: {
    version: { type: Object as PropType<LibraryVersion>, required: true },
    selected: { type: Boolean, default: false },
    onSelect: { type: Function as PropType<() => void>, default: undefined },
    isDefault: { type: Boolean, default: false },
    labels: { type: Array as PropType<readonly LibraryFileLabel[]>, default: undefined },
    folderName: { type: String, default: '' },
    onPlay: { type: Function as PropType<(version: LibraryVersion) => void>, required: true },
    onLocate: { type: Function as PropType<(version: LibraryVersion) => void>, required: true },
    onOpenFolder: { type: Function as PropType<(version: LibraryVersion) => void>, default: undefined },
  },
  setup(props) {
    const mediaLibrary = useMediaLibraryStore()
    const data = useLibraryDataStore()
    const initialUid = mediaLibrary.snapshot?.uid
    const actions = useDriveAction({
      onTagApplied: (changes) => {
        if (initialUid !== mediaLibrary.snapshot?.uid)
          return
        data.applyVersionLabels(changes)
        mediaLibrary.invalidateFolderLabels(props.version.parentNativeId)
      },
    })
    const manageRef = ref<HTMLButtonElement | null>(null)
    const menuOpen = ref(false)
    const starring = ref(false)
    const starred = computed(() => props.version.starred === true)

    useEventListener(() => menuOpen.value ? window : null, 'resize', () => {
      const item = document.activeElement
      if (item?.matches('.lib-version-menu [role="menuitem"]'))
        item.scrollIntoView({ block: 'nearest' })
    })

    const driveItem = computed<Share.Entity.FilesItem>(() => {
      const version = props.version
      const fl = (props.labels ?? []).map(label => ({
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
      const extension = fileExtension(version.fileName)
      const includeFormat = version.formatLabel !== 'FILE' && extension !== version.formatLabel.toLowerCase()
      const parts = [versionSpec(version, includeFormat)]
      const episode = detailEpisode(version)
      if (episode)
        parts.unshift(episode)
      const edition = version.edition?.split(' · ').filter(tag => tag !== '4K').join(' · ')
      if (edition)
        parts.unshift(edition)
      return parts.filter(Boolean).join(' · ')
    })

    const quality = computed(() => versionQuality(props.version))

    async function syncAfterMutation() {
      await mediaLibrary.triggerIncrementalSync({ reason: 'manual' }).catch(() => {})
      await data.reloadFolderLabels([props.version.parentNativeId])
      await data.refresh()
    }

    const menuGroups = computed<ActionMenuGroup[]>(() => [
      [
        {
          id: 'play',
          label: '播放此版本',
          disabled: () => !isPlayableVersion(props.version),
          leading: () => <Icon name={I.PLAY} size="sm" />,
          onSelect: () => props.onPlay(props.version),
        },
        {
          id: 'locate',
          label: '定位到网盘',
          disabled: () => !isLocatableVersion(props.version),
          leading: () => <Icon name={I.LIBRARY_LOCATE} size="sm" />,
          onSelect: () => props.onLocate(props.version),
        },
        {
          id: 'open-drive',
          label: '在网盘打开',
          leading: () => <Icon name={I.LIBRARY_FOLDER} size="sm" />,
          onSelect: () => (props.onOpenFolder ?? props.onLocate)(props.version),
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
          label: props.labels === undefined ? '读取标签' : '打标签',
          leading: () => <Icon name={I.TAG} size="sm" />,
          onSelect: async () => {
            if (props.labels === undefined)
              await data.ensureFolderLabels([props.version.parentNativeId], { retry: true })
            if (props.labels !== undefined)
              void actions.tagBatch([driveItem.value])
          },
        },
        {
          id: 'star',
          label: props.version.starred === undefined ? '读取收藏状态' : starred.value ? '取消收藏' : '收藏',
          disabled: () => starring.value,
          leading: () => <Icon name={starred.value ? I.BOOKMARK_FILL : I.BOOKMARK} size="sm" />,
          onSelect: async () => {
            if (props.version.starred === undefined) {
              await data.ensureFolderLabels([props.version.parentNativeId], { retry: true })
              return
            }
            starring.value = true
            try {
              await actions.starBatch([driveItem.value])
            }
            finally {
              starring.value = false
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
      const playable = isPlayableVersion(version)
      const locatable = isLocatableVersion(version)
      const folderLabel = props.folderName || (version.parentNativeId === '0' ? '全部文件' : '')
      const current = props.onSelect && props.selected
      return (
        <article class={['ver-row', missing && 'is-missing', props.selected && 'is-selected']} data-file-uid={version.fileUid}>
          <button
            type="button"
            class="ver-play"
            data-action="play-file"
            data-library-return-focus={`play-file:${version.fileUid}`}
            disabled={!playable}
            aria-label={`播放 ${version.fileName}`}
            title={missing ? '文件缺失' : !playable ? '缺少播放地址' : `播放 ${version.fileName}`}
            onClick={() => props.onPlay(version)}
          >
            <Icon name={I.PLAY} size="sm" aria-hidden="true" />
          </button>
          <div class="ver-main">
            <div class="ver-name">
              {props.onSelect
                ? (
                    <button type="button" class="ver-select" aria-pressed={props.selected} title={version.fileName} onClick={props.onSelect}>
                      <b>{version.fileName}</b>
                    </button>
                  )
                : <b class="ver-filename" title={version.fileName}>{version.fileName}</b>}
              {props.isDefault && <span class="def-tag" data-default-version="">默认</span>}
              {version.contentChangedWarning && <span class="ver-warning">文件已变化</span>}
              {missing && <span class="ver-warning">文件缺失</span>}
            </div>
            {(folderLabel || specs.value || current) && (
              <div class="ver-meta">
                {folderLabel && <span class="ver-meta__path">{folderLabel}</span>}
                {folderLabel && specs.value && <i class="ver-meta__dot" aria-hidden="true" />}
                {specs.value && <span>{specs.value}</span>}
                {current && <span class="ver-current">当前版本</span>}
              </div>
            )}
            {quality.value.length > 0 && (
              <div class="ver-quality">
                {quality.value.map(tag => <span key={tag}>{tag}</span>)}
              </div>
            )}
          </div>
          <div class="ver-actions">
            <button
              type="button"
              class="ver-act"
              data-action="locate"
              data-library-return-focus={`locate:${version.fileUid}`}
              disabled={!locatable}
              title={missing ? '文件缺失' : !locatable ? '缺少播放地址' : '定位到网盘'}
              onClick={() => props.onLocate(version)}
            >
              <Icon name={I.LIBRARY_LOCATE} size="sm" aria-hidden="true" />
              <span>定位</span>
            </button>
            <button
              ref={manageRef}
              type="button"
              class="ver-act"
              data-action="manage-file"
              data-library-return-focus={`manage-file:${version.fileUid}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen.value}
              onClick={() => menuOpen.value = !menuOpen.value}
            >
              <Icon name={I.LIBRARY_MANAGE} size="sm" aria-hidden="true" />
              <span>管理</span>
            </button>
            <ActionMenu
              aria-label="文件管理"
              anchor={manageRef.value ?? undefined}
              placement="bottom-end"
              class="lib-version-menu flex-nowrap overflow-y-auto overscroll-contain"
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
