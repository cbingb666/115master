import type { Share } from '@115master/drive115'
import type { Subtitle, ThumbnailPreview, ThumbnailRequest } from '@115master/player-features'
import type { PlaybackEvent } from '@115master/player-session'
import type { PlayerHeaderMenu, PlayerHudNotice, ProgressCuePresentation, SettingsTab, ShortcutsExt, XPlayerExposed } from '@115master/player-ui'
import type { ActionKey } from '@115master/shared/shortcuts'
import type { ActionMenuGroup } from '@115master/ui'
import type { NextEpisodeInfo } from './components/NextEpisodeCountdown'
import type { RecentIntent } from './data/recentIntent'
import type { FileAction } from './fileActions'
import type { DriveRating } from '@/app/driveRatings'
import type { FileScore } from '@/utils/fileScore'
import { unsafeWindow } from '$'
import { identifyMedia } from '@115master/movie-code'
import { getMovieTmdbIds } from '@115master/movie-source'
import { PlayerControlSurface, XPlayer } from '@115master/player-ui'
import { Button, Drawer, useToast } from '@115master/ui'
import { useMediaQuery, useTitle } from '@vueuse/core'
import { cloneDeep } from 'lodash'
import { computed, defineComponent, onScopeDispose, ref, shallowReactive, shallowRef, useId, watch } from 'vue'
import { router } from '@/app/router'
import iinaIcon from '@/assets/icons/iina-icon.png'
import FileRatingIcon from '@/components/FileRating/FileRatingIcon'
import OfflineTaskButton from '@/components/OfflineTasks/OfflineTaskButton'
import { offlineActiveCount, openOfflineTasks } from '@/components/OfflineTasks/runtime'
import { usePlayerPreferencesDialog } from '@/components/Preferences'
import UploadButton from '@/components/Uploads/UploadButton'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { useDebugMode } from '@/hooks/useDebugMode'
import { useDeleteAction } from '@/hooks/useDriveAction/useDeleteAction'
import { useDownloadAction } from '@/hooks/useDriveAction/useDownloadAction'
import { useFileAction } from '@/hooks/useDriveAction/useFileAction'
import { useFileFeedbackAction } from '@/hooks/useDriveAction/useFileFeedbackAction'
import { useFileInfoAction } from '@/hooks/useDriveAction/useFileInfoAction'
import { useMoveAction } from '@/hooks/useDriveAction/useMoveAction'
import { useTagAction } from '@/hooks/useDriveAction/useTagAction'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { useLockFn } from '@/hooks/useLockFn'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { usePreviewShortcuts } from '@/hooks/useShortcutPreferences'
import { usePlaybackThumbnails } from '@/hooks/videoThumbnails/usePlaybackThumbnails'
import { I, Icon } from '@/icons'
import { VIDEO_SHORTCUTS } from '@/preferences/playerShortcuts'
import { uploads } from '@/uploads/runtime'
import { actionIcon } from '@/utils/action'
import { subtitlePreference } from '@/utils/cache/subtitlePreference'
import { drive115 } from '@/utils/drive115Instance'
import { decodeSubtitleText } from '@/utils/encoding'
import { normalizeFileScore } from '@/utils/fileScore'
import { appLogger } from '@/utils/logger'
import { isMac } from '@/utils/platform'
import { goToPlayer } from '@/utils/route'
import { webLinkIINA, webLinkShortcutsMpv } from '@/utils/weblink'
import BackButton from './components/BackButton'
import HeaderTags from './components/HeaderInfo/HeaderTags'
import HeaderInfo from './components/HeaderInfo/index'
import MagnetDownload from './components/MagnetDownload'
import MovieInfo from './components/MovieInfo/index'
import { MovieInfoOverlay } from './components/MovieInfo/MovieInfoOverlay'
import { MovieInfoScrollCue } from './components/MovieInfo/MovieInfoScrollCue'
import { useMovieInfoOverlay } from './components/MovieInfo/useMovieInfoOverlay'
import NextEpisodeCountdown from './components/NextEpisodeCountdown'
import Playlist from './components/Playlist'
import { createVideoCaptureAdapter } from './createVideoCaptureAdapter'
import { historyAccount, historySessionSignal } from './data/historyAccount'
import { historyPrivacy } from './data/historyPrivacy'
import { takeRecentIntent } from './data/recentIntent'
import { createRecentResume } from './data/recentResume'
import { subtitleSourceLabel } from './data/subtitleSourceLabel'
import { useDataFileInfo } from './data/useDataFileInfo'
import { useDataFileScore } from './data/useDataFileScore'
import { useDataHistory } from './data/useDataHistory'
import { useMark } from './data/useDataMark'
import { useDataMovieInfo } from './data/useDataMovieInfo'
import { useDataPlaylist } from './data/useDataPlaylist'
import { useParamsVideoPage } from './data/useParamsVideoPage'
import { searchOnlineSubtitles, useDataSubtitles } from './data/useSubtitlesData'
import { useVideoNfo } from './data/useVideoNfo'
import { invalidateVideoSources, useDataVideoSources } from './data/useVideoSource'
import { takeVideoPreviewHandoff } from './data/videoPreviewHandoff'
import { videoDriverOptions } from './driverOptions'
import { groupFileActions } from './fileActions'
import { useSubtitleImport } from './useSubtitleImport'
import { useVideoTranscode } from './useVideoTranscode'

interface VideoNavigation {
  pickCode: string
  canPlay: boolean
  fileInfo?: Promise<unknown>
  recent?: RecentIntent
}

function playerThemeElement() {
  return document.getElementById('my-app')
}

export default defineComponent({
  name: 'VideoPage',
  setup() {
    const search = useGlobalSearch()

    /** 日志 */
    const logger = appLogger.sub('Video')
    /** 播放器 Ref */
    const xplayerRef = ref<XPlayerExposed>()
    const preferences = usePlayerPreferences()
    const previewShortcuts = usePreviewShortcuts()
    const toast = useToast()
    const mobile = useMediaQuery('(pointer: coarse), (width < 40rem)')
    const showTaskActions = computed(() => !mobile.value && (preferences.value.showMagnetDownload || preferences.value.showUploadTasks))

    function showHud(notice: PlayerHudNotice) {
      xplayerRef.value?.showHud(notice)
    }
    const { showPlayerMovieInfo } = useBrowsingPreferences()
    const showPreferences = usePlayerPreferencesDialog()

    function openPreferences(tab: SettingsTab) {
      showPreferences(tab)
    }

    const params = useParamsVideoPage()
    const stageRef = shallowRef<HTMLElement | null>(null)
    const movieInfoScrollRef = shallowRef<HTMLElement | null>(null)
    function setMovieInfoScrollElement(element: HTMLElement | null) {
      movieInfoScrollRef.value = element
    }
    const movieInfoOverlayId = useId()
    function canOpenMovieInfo() {
      return !preferences.value.showPlaylist && !xplayerRef.value?.hasOpenOverlay
    }
    const overlay = useMovieInfoOverlay({ enabled: showPlayerMovieInfo, stageRef, scrollRef: movieInfoScrollRef, canInterceptWheel: canOpenMovieInfo })
    const overlayKind = computed(() => overlay.phase.value.kind)
    watch(params.pickCode, overlay.reset, { flush: 'sync' })

    let restoreFocusOnClose = false
    watch(overlayKind, (kind, previous) => {
      if (kind === 'open' || (kind === 'lifting' && previous !== 'open'))
        return
      const active = document.activeElement
      restoreFocusOnClose ||= !!stageRef.value?.contains(active)
        && !!active?.closest('[data-app-movie-info-overlay]')
      if (kind === 'closed' && restoreFocusOnClose)
        xplayerRef.value?.wakeControls()
    }, { flush: 'sync' })

    watch(overlayKind, (kind) => {
      if (kind === 'open') {
        restoreFocusOnClose = false
        const scroll = movieInfoScrollRef.value
        if (!scroll?.contains(document.activeElement))
          scroll?.focus({ preventScroll: true })
      }
      else if (kind === 'closed' && restoreFocusOnClose) {
        restoreFocusOnClose = false
        stageRef.value?.querySelector<HTMLButtonElement>('[data-app-movie-info-cue]')?.focus({ preventScroll: true })
      }
    }, { flush: 'post' })

    let navigation: VideoNavigation | undefined
    const resume = shallowRef<ReturnType<typeof createRecentResume>>()
    const accountChanged = shallowRef(false)
    const fileHidden = shallowRef(false)
    const previewHandoff = shallowRef<ReturnType<typeof takeVideoPreviewHandoff>>()
    /** 视频源 */
    const DataVideoSources = useDataVideoSources(
      () => preferences.value.autoPlay && preferences.value.autoSwitchOnBuffering,
      () => toast.info('获取视频地址超时，已切换播放方式'),
    )
    const debugMode = useDebugMode()
    const DataThumbnails = usePlaybackThumbnails({
      autoLoad: () => preferences.value.autoLoadThumbnails,
      debugEnabled: debugMode,
    })
    /** 字幕 */
    const DataSubtitles = useDataSubtitles()
    /** 文件信息 */
    const DataFileInfo = useDataFileInfo()
    const title = useTitle()
    const subtitleImport = useSubtitleImport({ initialCid: () => DataFileInfo.isReady ? DataFileInfo.state.parent_id : '0' })
    /** 播放列表 */
    const DataPlaylist = useDataPlaylist()
    /** 历史记录 */
    const DataHistory = useDataHistory()
    watch(DataHistory.isinit, (ready) => {
      if (!ready)
        resume.value?.cancel()
    }, { flush: 'sync' })
    /** 收藏 */
    const DataMark = useMark(DataFileInfo)
    /** 文件基础操作 */
    const fileAction = useFileAction()
    const { showInfo } = useFileInfoAction()
    const { showFeedback } = useFileFeedbackAction()
    const { downloadBatch } = useDownloadAction()
    /** 移动操作 */
    const moveAction = useMoveAction()
    /** 删除操作 */
    const deleteAction = useDeleteAction()
    /** 打标签操作 */
    const tagAction = useTagAction({ onApplied: refreshFile })
    /** 是否正在切换视频 */
    const changeing = shallowRef(false)
    /** 视频尺寸 */
    const videoSize = computed(() => {
      const width = Number(DataFileInfo.state?.width)
      const height = Number(DataFileInfo.state?.height)
      return Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
        ? { width, height }
        : { width: 1920, height: 1080 }
    })
    /** 视频比例 */
    const videoRatio = computed(() => {
      return videoSize.value.width / videoSize.value.height
    })
    /** 播放器比例 */
    const aspectRatio = computed(() => {
      if (videoRatio.value < 1) {
        return '1/1'
      }

      if (videoRatio.value > 1.78) {
        return '16/10'
      }

      return `${videoSize.value.width} / ${videoSize.value.height}`
    })
    /** 当前播放列表索引 */
    const currentPlaylistIndex = computed(() => {
      if (!DataPlaylist.state || !params.pickCode.value) {
        return -1
      }
      return DataPlaylist.state.data.findIndex(
        item => item.pc === params.pickCode.value,
      )
    })
    /** 当前视频对应的文件项 */
    const currentItem = computed(() => {
      if (!DataPlaylist.state || currentPlaylistIndex.value < 0) {
        return
      }
      return DataPlaylist.state.data[currentPlaylistIndex.value]
    })
    const fileReady = computed(() => !accountChanged.value && !fileHidden.value && DataFileInfo.isReady
      && !!DataFileInfo.state.file_id
      && DataFileInfo.state.pick_code === params.pickCode.value)
    const fileId = computed(() => fileReady.value ? DataFileInfo.state.file_id : undefined)
    const fileScore = useDataFileScore(fileId, () => DataFileInfo.state.pick_code)
    const canRate = computed(() => !!fileId.value && !fileScore.loading.value)
    const ratingInProgress = shallowReactive(new Map<string, FileScore | undefined>())
    const ratingBusy = computed(() => fileId.value !== undefined && ratingInProgress.has(fileId.value))
    const ratingDisabledReason = computed(() => {
      if (ratingBusy.value)
        return '评分中…'
      if (canRate.value)
        return undefined
      return fileReady.value ? '评分加载中' : '文件信息加载中'
    })
    const rating = computed(() => {
      const id = fileId.value
      const pendingScore = id === undefined ? undefined : ratingInProgress.get(id)
      return pendingScore ?? fileScore.score.value ?? normalizeFileScore(currentItem.value?.score)
    })
    const thumbnailUnsupported = computed(() => DataThumbnails.availability.value.kind === 'unsupported')
    const transcode = useVideoTranscode({
      fileInfo: DataFileInfo,
      fileReady,
      pickCode: params.pickCode,
      currentItem,
      thumbnailUnsupported,
    })
    const captureAdapter = createVideoCaptureAdapter({
      canAccelerateTranscode: () => transcode.untranscoded.value && fileReady.value,
      accelerateTranscode: () => transcode.accelerate(showHud),
    })
    const nfo = useVideoNfo(() => {
      if (!showPlayerMovieInfo.value || !fileReady.value)
        return
      const { file_id, parent_id, file_name } = DataFileInfo.state
      return { file_id, parent_id, file_name }
    })
    const mediaIdentity = computed(() => {
      if (!fileReady.value || !DataFileInfo.state.file_name)
        return undefined
      const tmdbIds = showPlayerMovieInfo.value && nfo.details.value
        ? getMovieTmdbIds(nfo.details.value.movie)
        : undefined
      return identifyMedia({
        filename: DataFileInfo.state.file_name,
        nfoTmdbIds: tmdbIds,
      })
    })
    const movieInfo = useDataMovieInfo(() => {
      if (!showPlayerMovieInfo.value || !fileReady.value)
        return
      const { file_id, pick_code, file_size, play_long } = DataFileInfo.state
      const duration = Number(play_long)
      const identity = mediaIdentity.value
      const allowTmdb = !nfo.details.value || nfo.details.value.movie.kind === 'movie'
      return {
        fid: String(file_id),
        pickCode: pick_code,
        size: Number(file_size),
        duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
        identity: identity && !allowTmdb ? { ...identity, tmdb: undefined } : identity,
      }
    })
    const playlistReady = computed(() => {
      const path = DataPlaylist.state?.path ?? []
      return fileReady.value
        && DataPlaylist.isReady
        && path[path.length - 1]?.cid === DataFileInfo.state.parent_id
        && !!currentItem.value
    })
    /** 是否有上一集 */
    const hasPrevious = computed(() => {
      if (currentPlaylistIndex.value < 0) {
        return undefined
      }
      return currentPlaylistIndex.value > 0
    })
    /** 是否有下一集 */
    const hasNext = computed(() => {
      if (!DataPlaylist.state || currentPlaylistIndex.value < 0) {
        return undefined
      }
      return currentPlaylistIndex.value < DataPlaylist.state.data.length - 1
    })
    const nextEpisode = computed<NextEpisodeInfo | undefined>(() => {
      const data = DataPlaylist.state?.data
      if (!hasNext.value || !data)
        return undefined
      const nextItem = data[currentPlaylistIndex.value + 1]
      if (!nextItem)
        return undefined
      return {
        title: nextItem.n,
        position: data.length > 1
          ? { current: currentPlaylistIndex.value + 2, total: data.length }
          : undefined,
      }
    })

    const renameCurrentFile = useLockFn(async () => {
      const item = currentItem.value
      const pickCode = params.pickCode.value
      if (!playlistReady.value || !item || !pickCode)
        return

      const name = await fileAction.renameItem(item)
      if (!name)
        return

      DataPlaylist.updateItemName(pickCode, name)
      if (fileReady.value && params.pickCode.value === pickCode) {
        DataFileInfo.state.file_name = name
        document.title = name
      }
    })

    async function editCurrentTags() {
      if (playlistReady.value && currentItem.value)
        await tagAction.tagBatch([currentItem.value])
    }

    function applyRating(pickCode: string, confirmed: DriveRating) {
      DataPlaylist.updateItemScore(pickCode, confirmed.score)
      fileScore.apply(confirmed)
    }

    async function rateCurrentFile(requestedScore?: FileScore): Promise<void> {
      const id = fileId.value
      if (!id || !canRate.value || ratingInProgress.has(id))
        return

      if (requestedScore !== undefined && requestedScore === rating.value)
        return

      const { file_name: name, pick_code: pickCode } = DataFileInfo.state
      ratingInProgress.set(id, requestedScore)
      try {
        if (requestedScore === undefined) {
          await fileAction.rateFile({ id, name, score: rating.value }, confirmed => applyRating(pickCode, confirmed))
          return
        }

        const nextRating = { id, score: requestedScore }
        const result = await fileAction.saveRating(nextRating)
        if (result.success)
          applyRating(pickCode, nextRating)
        else if (fileId.value === id)
          toast.error(result.message)
      }
      finally {
        ratingInProgress.delete(id)
      }
    }

    /**
     * 文件动作配置
     */
    const FileActions = computed<FileAction[]>(() => [
      {
        id: 'download',
        label: '下载',
        leading: actionIcon(I.DOWNLOAD),
        disabled: !fileReady.value,
        onAction: () => {
          if (!fileReady.value)
            return
          downloadBatch([{
            fc: 1,
            fid: DataFileInfo.state.file_id,
            n: DataFileInfo.state.file_name,
            pc: DataFileInfo.state.pick_code,
          } as Share.Entity.FileItem])
        },
      },
      ...(transcode.untranscoded.value
        ? [{
          id: 'accelerate',
          label: transcode.actionLabel.value,
          leading: actionIcon(I.TRANSCODE),
          disabled: !fileReady.value,
          onAction: () => transcode.accelerate(showHud),
        } satisfies FileAction]
        : []),
      {
        id: 'info',
        label: '文件信息',
        leading: actionIcon(I.FILE_INFO),
        disabled: !fileReady.value,
        onAction: () => {
          if (fileReady.value) {
            showInfo({
              id: DataFileInfo.state.file_id,
              n: DataFileInfo.state.file_name,
              fc: 1,
              iv: 1,
              pc: DataFileInfo.state.pick_code || params.pickCode.value,
            })
          }
        },
      },
      {
        id: 'top',
        disabled: !playlistReady.value,
        label: currentItem.value?.is_top ? '取消置顶' : '置顶',
        leading: actionIcon(currentItem.value?.is_top ? I.TOP_SOLID : I.TOP),
        tone: currentItem.value?.is_top ? 'primary' : undefined,
        onAction: async () => {
          if (!currentItem.value || !params.pickCode.value)
            return
          const top = !currentItem.value.is_top
          if (!await fileAction.topBatch([currentItem.value]))
            return
          DataPlaylist.updateItemTop(params.pickCode.value, top)
          showHud({
            key: 'top',
            title: top ? '已置顶' : '取消置顶',
            icon: <Icon name={top ? I.TOP_SOLID : I.TOP} />,
            iconClass: top ? 'text-primary' : '',
          })
        },
      },
      {
        id: 'move',
        disabled: !fileReady.value,
        label: '移动',
        leading: actionIcon(I.MOVE),
        onAction: async () => {
          // 检查文件信息是否可用
          if (!DataFileInfo.state?.file_id) {
            logger.error('File info not ready')
            return
          }

          logger.info('Starting file move operation')

          /** 当前文件项（移动 API 使用） */
          const fileItem = currentItem.value
            ?? { fc: 1, fid: DataFileInfo.state.file_id } as Share.Entity.FilesItem
          /** 源目录（移动后 DataFileInfo 会刷新，需提前捕获） */
          const sourceCid = params.cid.value || DataFileInfo.state.parent_id || '0'

          /** 复用 masterapp 的移动功能（文件浏览器对话框 + 移动 API） */
          const { success } = await moveAction.moveBatch(sourceCid, [fileItem])
          if (!success) {
            return
          }

          /** 刷新文件信息、播放列表与路径 */
          await refreshFile()

          /** 显示成功提示 */
          showHud({
            key: 'move',
            title: '移动成功',
            icon: <Icon name={I.MOVE} />,
          })
        },
      },
      {
        id: 'improve',
        disabled: !playlistReady.value,
        label: '移到上级',
        leading: actionIcon(I.FILE_IMPROVE),
        onAction: async () => {
          const path = DataPlaylist.state?.path ?? []
          const prev = path[path.length - 2]
          if (!currentItem.value || !prev)
            return
          const result = await moveAction.improve([currentItem.value], prev.cid, path[path.length - 1])
          if (!result.success)
            return
          await refreshFile()
          showHud({ key: 'improve', title: '已移到上级', icon: <Icon name={I.FILE_IMPROVE} /> })
        },
      },
      {
        id: 'star',
        disabled: !fileReady.value,
        label: DataMark.isMark.value ? '取消收藏' : '收藏',
        leading: actionIcon(DataMark.isMark.value ? I.BOOKMARK_FILL : I.BOOKMARK),
        tone: DataMark.isMark.value ? 'primary' : undefined,
        onAction: handleMarkWithFeedback,
      },
      {
        id: 'rating',
        disabled: ratingDisabledReason.value !== undefined,
        disabledReason: ratingDisabledReason.value,
        label: '评分',
        leading: () => <FileRatingIcon score={rating.value} />,
        tone: rating.value ? 'primary' : undefined,
        onAction: () => rateCurrentFile(),
      },
      {
        id: 'tag',
        disabled: !playlistReady.value,
        label: '打标签',
        leading: actionIcon(I.TAG),
        onAction: editCurrentTags,
      },
      {
        id: 'rename',
        disabled: !playlistReady.value,
        label: '重命名',
        leading: actionIcon(I.RENAME),
        onAction: renameCurrentFile,
      },
      {
        id: 'delete',
        disabled: !playlistReady.value,
        label: '删除',
        leading: actionIcon(I.DELETE),
        tone: 'destructive',
        onAction: async () => {
          if (!currentItem.value)
            return
          const cid = params.cid.value || DataFileInfo.state.parent_id || '0'
          if (!await deleteAction.deleteBatch(cid, [currentItem.value]))
            return
          await router.replace({
            name: 'drive',
            params: { cid: cid === '0' ? '' : cid },
          })
        },
      },
    ])

    const FileActionGroups = computed(() => groupFileActions(
      FileActions.value.map(action => ({
        ...action,
        disabledReason: action.disabled ? (action.disabledReason ?? (fileReady.value ? '播放列表加载中' : '文件信息加载中')) : undefined,
      })),
      (DataPlaylist.state?.path.length ?? 0) > 1,
    ))

    function contextActions(): ActionMenuGroup[] {
      const groups: ActionMenuGroup[] = FileActionGroups.value.map(group => group.map(action => ({
        id: action.id,
        label: action.label,
        disabled: action.disabled,
        leading: action.leading,
        tone: action.tone,
        onSelect: action.onAction,
      })))
      const deleteGroupIndex = groups.findIndex(group => group.some(action => action.id === 'delete'))
      groups.splice(deleteGroupIndex, 0, [{
        id: 'feedback',
        label: '反馈错误',
        disabled: !fileReady.value,
        leading: actionIcon(I.FEEDBACK),
        onSelect: () => {
          if (fileReady.value)
            showFeedback(DataFileInfo.state.file_name)
        },
      }])
      return groups
    }

    const extShortcuts = {
      catalog: VIDEO_SHORTCUTS,
      handlers: {
        toggleFavorite: {
          keydown: handleMarkWithFeedback,
        },
        playWithIINA: {
          keydown: () => {
            handleLocalPlay('iina')
            showHud({
              key: 'external-player',
              title: 'IINA 播放',
            })
          },
        },
      },
    } satisfies ShortcutsExt<typeof VIDEO_SHORTCUTS>

    /** 处理字幕变化 */
    async function handleSubtitleChange(subtitle: Subtitle | null) {
      // 保存字幕选择
      await subtitlePreference.savePreference(
        params.pickCode.value ?? '',
        subtitle || null,
      )
    }

    /** 本地播放 */
    async function handleLocalPlay(player: LocalPlayer) {
      if (!params.pickCode.value) {
        throw new Error('pickCode is required')
      }
      DataHistory.flush('leave')
      const download = await drive115.video.getFileDownloadUrl(params.pickCode.value)
      switch (player) {
        case 'mpv':
          open(webLinkShortcutsMpv(download))
          break
        case 'iina':
          xplayerRef.value?.interruptSource()
          setTimeout(() => {
            open(webLinkIINA(download))
          }, 300)
          break
      }
    }

    async function changeVideo(item: Share.Entity.FilesItem) {
      resume.value?.cancel()
      changeing.value = true
      goToPlayer({
        pickCode: item.pc,
      })
    }

    /** 播放器列表切换 */
    const handleChangeVideo = useLockFn(changeVideo)

    const commentPlayback = computed(() => {
      const player = xplayerRef.value
      if (!player || changeing.value || player.isInterrupted || !Number.isFinite(player.duration) || player.duration <= 0)
        return undefined
      return {
        duration: player.duration,
        async seek(seconds: number) {
          try {
            if (await player.seekTo(seconds) === 'completed')
              overlay.close()
          }
          catch {
            toast.error('跳转失败，请重试')
          }
        },
      }
    })

    /** 开始全片后台预加载 */
    function handleStartAutoBuffer(event: PlaybackEvent) {
      if (navigation?.pickCode !== event.mediaId)
        return
      navigation.canPlay = true
      DataThumbnails.autoBuffer(event.mediaId)
    }

    /** 处理时间更新 */
    function handleTimeupdate(event: PlaybackEvent) {
      if (changeing.value || event.mediaId !== params.pickCode.value) {
        return
      }
      const time = event.seconds

      if (!Number.isFinite(time) || time < 0) {
        return
      }
      DataHistory.handleTimeupdate(time)
      if (DataHistory.isinit.value)
        DataPlaylist.updateItemTime(event.mediaId, time)
    }

    function handleSeeking(event: PlaybackEvent) {
      if (changeing.value || event.mediaId !== params.pickCode.value)
        return
      resume.value?.cancel()
      cancelCountdown()
      DataHistory.handleSeeking()
    }

    function handleSeeked(event: PlaybackEvent) {
      if (changeing.value || event.mediaId !== params.pickCode.value)
        return
      resume.value?.cancel()
      cancelCountdown()
      DataHistory.handleSeek(event.seconds)
      DataPlaylist.updateItemTime(event.mediaId, event.seconds)
    }

    function handlePaused(event: PlaybackEvent) {
      if (changeing.value || event.mediaId !== params.pickCode.value)
        return
      DataHistory.handlePause(event.seconds)
    }

    function handleRestored(event: { mediaId: string, seconds: number }) {
      if (event.mediaId !== params.pickCode.value)
        return
      DataHistory.handleRestored(event.seconds)
      DataPlaylist.updateItemTime(event.mediaId, event.seconds)
    }

    /** 关闭播放列表 */
    function handleClosePlaylist() {
      preferences.value.showPlaylist = false
    }

    /** 切换播放列表 */
    function togglePlaylist() {
      preferences.value.showPlaylist = !preferences.value.showPlaylist
    }

    const thumbnailWarning = computed(() => {
      if (!thumbnailUnsupported.value)
        return undefined

      return {
        message: '未转码，暂无预览图',
        action: transcode.untranscoded.value
          ? {
              label: transcode.actionLabel.value,
              icon: I.TRANSCODE,
              onClick: () => void transcode.accelerate(),
            }
          : undefined,
      }
    })

    /** 缩略图请求 */
    function onThumbnailRequest(
      o: Parameters<ThumbnailRequest>[0],
    ): ReturnType<ThumbnailRequest> {
      return DataThumbnails.onThumbnailRequest({
        id: params.pickCode.value ?? '',
        ...o,
      })
    }

    function onThumbnailPreview(preview: ThumbnailPreview) {
      DataThumbnails.observePreview(params.pickCode.value ?? '', preview)
    }

    /** 刷新当前文件信息、播放列表与路径。 */
    async function refreshFile() {
      if (!params.pickCode.value)
        return
      const res = await DataFileInfo.execute(0, params.pickCode.value, navigation?.recent)
      if (!res.parent_id)
        return
      params.cid.value = res.parent_id
      await DataPlaylist.execute(0, res.parent_id)
    }

    async function initializeThumbnails(pickCode: string) {
      if (!DataVideoSources.list.value.length)
        return
      await DataThumbnails.initialize(pickCode, cloneDeep(DataVideoSources.list.value))
    }

    async function loadSources(current: VideoNavigation, active: () => boolean, hasPreviewSources = false) {
      const { pickCode, fileInfo } = current
      if (!pickCode || !active())
        return
      if (!hasPreviewSources) {
        const beforeOriginal = fileInfo && showPlayerMovieInfo.value
          ? (signal: AbortSignal) => movieInfo.prepareOshash(fileInfo, () => !signal.aborted && active() && showPlayerMovieInfo.value)
          : undefined
        await DataVideoSources.fetch(pickCode, preferences.value.quality, () => {
          if (active())
            changeing.value = false
        }, beforeOriginal, current.recent && DataFileInfo.state.file_id)
        if (!active())
          return
      }
      await initializeThumbnails(pickCode)
      if (active() && (hasPreviewSources || current.canPlay))
        await DataThumbnails.autoBuffer(pickCode)
    }

    function retryVideoSources() {
      const current = navigation
      if (!current || !DataVideoSources.error.value)
        return
      invalidateVideoSources(current.pickCode)
      if (current.recent && !DataFileInfo.isReady) {
        DataVideoSources.error.value = undefined
        void loadData(current, true, () => current === navigation)
        return
      }
      void loadSources(current, () => current === navigation)
        .catch(() => logger.error('重新加载视频资料失败'))
    }

    /** 加载数据 */
    async function loadData(current: VideoNavigation, isFirst: boolean, active: () => boolean, preview?: ReturnType<typeof takeVideoPreviewHandoff>) {
      const { pickCode, recent } = current
      const fileInfo = DataFileInfo.execute(0, pickCode, recent)
      current.fileInfo = fileInfo
      if (recent) {
        await fileInfo
        if (!active()) {
          preview?.dispose()
          return
        }
        if (!DataFileInfo.isReady) {
          preview?.dispose()
          resume.value?.cancel()
          DataVideoSources.error.value = new Error('无法确认当前视频文件，请重试')
          return
        }
      }
      if (preview) {
        previewHandoff.value = preview
        DataVideoSources.useCatalog(preview.sources)
        changeing.value = false
      }
      const read = recent
        ? DataHistory.fetch(pickCode, 'recent', recent.fid ?? DataFileInfo.state.file_id, recent.eventId)
        : DataHistory.fetch(pickCode, 'ordinary')
      void read.then(() => {
        if (!active() || recent?.mode !== 'continue')
          return
        if (!DataHistory.isinit.value)
          return resume.value?.cancel('unverified')
        resume.value?.read(DataHistory.freshTime.value)
      }).catch(() => {
        if (active()) {
          resume.value?.cancel('failed')
          logger.error('获取播放历史失败')
        }
      })

      return Promise.allSettled([
        fileInfo.then((res) => {
          if (!active())
            return
          const identity = mediaIdentity.value ?? (res.file_name ? identifyMedia({ filename: res.file_name }) : undefined)
          const avNumber = identity?.code
          const shouldLoadPlaylist = isFirst || params.cid.value !== res.parent_id

          params.cid.value = res.parent_id
          title.value = res.file_name || '115Master'

          // 加载字幕
          DataSubtitles.execute(0, pickCode, res.file_name, avNumber ?? '')

          // 加载播放列表（cid 变化时或首次加载）
          if (res.parent_id && shouldLoadPlaylist) {
            DataPlaylist.execute(0, res.parent_id)
          }
        }),
        loadSources(current, active, Boolean(preview)),
      ])
    }

    /** 处理收藏 */
    async function handleMark() {
      await DataMark.toggleMark()
      DataPlaylist.updateItemMark(
        DataFileInfo.state.pick_code,
        !!DataMark.isMark.value,
      )
    }

    async function handleMarkWithFeedback(): Promise<void> {
      await handleMark()
      const marked = DataMark.isMark.value
      showHud({
        key: 'favorite',
        title: marked ? '已收藏' : '取消收藏',
        icon: marked ? I.BOOKMARK_FILL : I.BOOKMARK,
        iconClass: marked ? 'text-primary' : '',
      })
    }

    /**
     * 播放上一集或下一集
     * @param dir 方向 -1: 上一集 1: 下一集
     */
    async function playPreviousOrNext(dir: number) {
      cancelCountdown()
      if (!DataPlaylist.state || !params.pickCode.value) {
        return
      }

      const currentIndex = DataPlaylist.state.data.findIndex(
        item => item.pc === params.pickCode.value,
      )

      const nextIndex = currentIndex + dir
      if (nextIndex >= 0 && nextIndex < DataPlaylist.state.data.length) {
        handleChangeVideo(DataPlaylist.state.data[nextIndex])
        return
      }

      showHud({
        key: 'playlist-end',
        title: '没有更多了',
        icon: I.PLAYLIST,
      })
    }

    /** 播放上一集 */
    async function playPrevious() {
      playPreviousOrNext(-1)
    }

    /** 播放下一集 */
    async function playNext() {
      playPreviousOrNext(1)
    }

    const countdownRemaining = ref<number | null>(null)
    const countdownDuration = ref(5)
    let countdownTimer: ReturnType<typeof setInterval> | undefined
    let stopPlaybackWatch: (() => void) | undefined

    function cancelCountdown() {
      clearInterval(countdownTimer)
      countdownTimer = undefined
      countdownRemaining.value = null
      stopPlaybackWatch?.()
      stopPlaybackWatch = undefined
    }

    function playCountdownNext() {
      cancelCountdown()
      if (hasNext.value)
        void playNext()
    }

    /** 处理视频播放结束 */
    function handleVideoEnded(event: PlaybackEvent) {
      if (event.mediaId !== params.pickCode.value || changeing.value)
        return
      resume.value?.cancel()
      DataHistory.handleEnded(event.seconds)
      DataPlaylist.updateItemTime(event.mediaId, event.seconds)
      if (!preferences.value.autoPlayNext || !hasNext.value || countdownRemaining.value !== null)
        return
      overlay.reset()
      countdownDuration.value = preferences.value.autoPlayNextCountdownSeconds
      countdownRemaining.value = countdownDuration.value
      const deadline = Date.now() + countdownDuration.value * 1000
      stopPlaybackWatch = watch(() => [xplayerRef.value?.isPaused, xplayerRef.value?.isInterrupted], ([paused, interrupted]) => {
        if (paused === false || interrupted)
          cancelCountdown()
      }, { flush: 'sync' })
      countdownTimer = setInterval(() => {
        countdownRemaining.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
        if (countdownRemaining.value === 0)
          playCountdownNext()
      }, 250)
    }

    watch([() => params.pickCode.value, () => preferences.value.autoPlayNext, hasNext], () => cancelCountdown(), { flush: 'sync' })
    onScopeDispose(cancelCountdown)

    function getActionNameTip(
      name: string,
      actionKey: ActionKey,
    ) {
      const tip = xplayerRef.value?.getShortcutTip(actionKey) ?? ''
      return `${name}${tip}`
    }

    function expirePlayback() {
      accountChanged.value = true
      clearPlayback()
    }

    function clearPlayback() {
      navigation = undefined
      resume.value?.cancel()
      cancelCountdown()
      DataThumbnails.destroy()
      DataVideoSources.clear()
      DataHistory.clear()
      DataSubtitles.clear()
      title.value = '115Master'
    }

    watch(historySessionSignal, expirePlayback, { flush: 'sync' })

    // 每次导航独占自己的加载周期，清理时立即废弃未完成的后续操作。
    watch(
      () => params.pickCode.value,
      async (newPickCode, oldPickCode, onCleanup) => {
        if (!newPickCode || accountChanged.value)
          return
        fileHidden.value = false
        const recent = takeRecentIntent(router, newPickCode)
        if (recent && (recent.account !== historyAccount.value || recent.account.signal.aborted))
          return expirePlayback()
        const current = { pickCode: newPickCode, canPlay: false, recent }
        navigation = current
        const active = () => current === navigation
        resume.value = recent && createRecentResume(recent, xplayerRef, (seconds) => {
          if (active())
            handleRestored({ mediaId: newPickCode, seconds })
        })
        if (recent) {
          const { privateFiles } = historyPrivacy(recent.account)
          const stop = watch(() => privateFiles.has(recent.fid ?? fileId.value ?? ''), (hidden) => {
            if (hidden && active()) {
              fileHidden.value = true
              clearPlayback()
            }
          }, { immediate: true, flush: 'sync' })
          onCleanup(stop)
          if (!active())
            return
        }
        const preview = takeVideoPreviewHandoff(router, newPickCode)
        onCleanup(() => {
          navigation = undefined
          resume.value?.cancel()
          resume.value = undefined
          preview?.dispose()
          previewHandoff.value = undefined
        })
        changeing.value = true

        xplayerRef.value?.wakeControls()

        try {
          if (oldPickCode) {
            DataThumbnails.destroy()
            DataVideoSources.clear()
            DataHistory.clear()
            DataSubtitles.clear()
          }

          await loadData(current, !oldPickCode, active, preview)
        }
        finally {
          if (active())
            changeing.value = false
        }
      },
      { immediate: true, flush: 'sync' },
    )

    const renderPlayer = () => (
      <div
        ref={stageRef}
        data-movie-info-state={overlayKind.value}
        class="relative isolate h-screen w-full overflow-hidden bg-black"
      >
        <div
          data-app-video-player=""
          class="relative h-full w-full"
        >
          <XPlayer
            ref={xplayerRef}
            mediaId={params.pickCode.value ?? ''}
            hostWindow={unsafeWindow}
            themeElement={playerThemeElement}
            decodeSubtitleText={decodeSubtitleText}
            subtitleSourceLabel={subtitleSourceLabel}
            subtitlePreviewBindings={previewShortcuts.mergedActionKeyBindings.value}
            progressBarLayout={preferences.value.progressBarLayout}
            driverOptions={videoDriverOptions}
            preparedPlayback={previewHandoff.value?.playback}
            controlsDisabled={overlay.isEngaged.value}
            showPlaylist={preferences.value.showPlaylist}
            onUpdate:showPlaylist={value => preferences.value.showPlaylist = value}
            volume={preferences.value.volume}
            onUpdate:volume={value => preferences.value.volume = value}
            muted={preferences.value.muted}
            onUpdate:muted={value => preferences.value.muted = value}
            playbackRate={preferences.value.playbackRate}
            onUpdate:playbackRate={value => preferences.value.playbackRate = value}
            quality={preferences.value.quality}
            onUpdate:quality={value => preferences.value.quality = value}
            autoLoadThumbnails={preferences.value.autoLoadThumbnails}
            onUpdate:autoLoadThumbnails={value => preferences.value.autoLoadThumbnails = value}
            disabledHDR={preferences.value.disabledHDR}
            onUpdate:disabledHDR={value => preferences.value.disabledHDR = value}
            thumbnailsSamplingInterval={preferences.value.thumbnailsSamplingInterval}
            onUpdate:thumbnailsSamplingInterval={value => preferences.value.thumbnailsSamplingInterval = value}
            autoPlay={preferences.value.autoPlay}
            autoSwitchOnBuffering={preferences.value.autoSwitchOnBuffering}
            onUpdate:autoPlay={value => preferences.value.autoPlay = value}
            shortcutsPreference={preferences.value.shortcutsPreference}
            onUpdate:shortcutsPreference={value => preferences.value.shortcutsPreference = value}
            longPressPlaybackRate={preferences.value.longPressPlaybackRate}
            onUpdate:longPressPlaybackRate={value => preferences.value.longPressPlaybackRate = value}
            seekSeconds={preferences.value.seekSeconds}
            onUpdate:seekSeconds={value => preferences.value.seekSeconds = value}
            highSpeedSeekSeconds={preferences.value.highSpeedSeekSeconds}
            onUpdate:highSpeedSeekSeconds={value => preferences.value.highSpeedSeekSeconds = value}
            percentageSeek={preferences.value.percentageSeek}
            onUpdate:percentageSeek={value => preferences.value.percentageSeek = value}
            subtitleAppearance={preferences.value.subtitleAppearance}
            onUpdate:subtitleAppearance={value => preferences.value.subtitleAppearance = value}
            videoTitle={DataFileInfo.state.file_name}
            captureAutoSave={preferences.value.captureAutoSave}
            captureIncludeSubtitle={preferences.value.captureIncludeSubtitle}
            onUpdate:captureIncludeSubtitle={value => preferences.value.captureIncludeSubtitle = value}
            captureGifPreset={preferences.value.captureGifPreset}
            onUpdate:captureGifPreset={value => preferences.value.captureGifPreset = value}
            captureAdapter={captureAdapter}
            preferredCore={preferences.value.preferredCore}
            class="absolute m-auto h-full w-full overflow-hidden"
            style={{
              aspectRatio: aspectRatio.value,
            }}
            sources={DataVideoSources.initialList}
            fallbackSources={DataVideoSources.fallbackSources.value}
            sourceError={DataVideoSources.error.value}
            onSourceRetry={retryVideoSources}
            sourceErrorAction={transcode.sourceErrorAction.value}
            subtitles={DataSubtitles.state}
            startTime={previewHandoff.value?.seconds ?? params.startTime.value}
            lastTime={
              (params.startTime.value !== undefined && router.options.history.state.libraryFileStart === true)
              || (resume.value && !resume.value.showPrompt.value)
                ? 0
                : DataHistory.lastTime.value
            }
            subtitlesLoading={DataSubtitles.isLoading}
            subtitlesReady={DataSubtitles.isReady}
            subtitlesFailedSources={DataSubtitles.failedSources}
            onSubtitleRetry={DataSubtitles.retry}
            onSubtitlePick={subtitleImport.pick}
            subtitlePickLabel="网盘文件"
            subtitlePickAriaLabel="从网盘选择"
            onSubtitleSearch={searchOnlineSubtitles}
            subtitleSearchKeyword={DataFileInfo.state.file_name?.replace(/\.[^.]+$/, '')}
            shortcutsExt={extShortcuts}
            contextMenuGroups={contextActions}
            hasPrevious={hasPrevious.value}
            hasNext={hasNext.value}
            onThumbnailRequest={thumbnailUnsupported.value ? undefined : onThumbnailRequest}
            onThumbnailPreview={thumbnailUnsupported.value ? undefined : onThumbnailPreview}
            thumbnailDebug={DataThumbnails.debug.value}
            thumbnailWarning={thumbnailWarning.value}
            onSubtitleChange={handleSubtitleChange}
            onPaused={handlePaused}
            onTimeupdate={handleTimeupdate}
            onSeeking={handleSeeking}
            onSeeked={handleSeeked}
            onRestored={handleRestored}
            onCanplay={handleStartAutoBuffer}
            onEnded={handleVideoEnded}
            onPlayPrevious={playPrevious}
            onPlayNext={playNext}
            onOpenPreferences={openPreferences}
            v-slots={{
              ...(showPlayerMovieInfo.value && {
                progressCue: ({ controlsVisible, compactProgress }: ProgressCuePresentation) => (
                  <MovieInfoScrollCue
                    overlayId={movieInfoOverlayId}
                    controlsVisible={controlsVisible}
                    compactProgress={compactProgress}
                    onOpen={overlay.open}
                  />
                ),
              }),
              headerLeading: () => (
                <BackButton cid={DataFileInfo.isReady ? DataFileInfo.state.parent_id : undefined} />
              ),
              headerLeft: ({ menuOpen, openMenu }: PlayerHeaderMenu) => (
                <HeaderInfo
                  key={params.pickCode.value}
                  fileInfo={DataFileInfo}
                  playlist={DataPlaylist}
                  canRename={playlistReady.value}
                  canStar={fileReady.value}
                  starred={!!DataMark.isMark.value}
                  canRate={canRate.value}
                  ratingBusy={ratingBusy.value}
                  score={rating.value}
                  menuOpen={menuOpen}
                  onStar={handleMark}
                  onRate={rateCurrentFile}
                  onMore={openMenu}
                  onRename={renameCurrentFile}
                />
              ),
              headerRight: () => (
                <div class="flex items-center gap-2">
                  {preferences.value.showSearch && (
                    <PlayerControlSurface toolbar>
                      <Button
                        variant="ghost"
                        shape="circle"
                        class="x-player-toolbar-button"
                        aria-label="搜索"
                        title="搜索"
                        onClick={search.open}
                      >
                        <Icon class="x-player-toolbar-icon" name={I.SEARCH} size="custom" />
                      </Button>
                    </PlayerControlSurface>
                  )}
                  {isMac && (
                    <PlayerControlSurface toolbar>
                      <Button
                        variant="ghost"
                        shape="circle"
                        aria-label="IINA 播放"
                        class="x-player-toolbar-button disabled:opacity-20"
                        disabled={!fileReady.value}
                        title={getActionNameTip('IINA 播放', 'playWithIINA')}
                        onClick={() => handleLocalPlay('iina')}
                      >
                        <img class="x-player-toolbar-icon contrast-200 grayscale [[data-theme=dark]_&]:invert" src={iinaIcon} alt="IINA" />
                      </Button>
                    </PlayerControlSurface>
                  )}
                  <PlayerControlSurface toolbar>
                    <Button
                      variant="ghost"
                      shape="circle"
                      class="x-player-toolbar-button"
                      aria-label="播放列表"
                      data-app-playlist-trigger=""
                      title={getActionNameTip('播放列表', 'toggleShowSider')}
                      onClick={togglePlaylist}
                    >
                      <Icon class="x-player-toolbar-icon" name={I.PLAYLIST} size="custom" />
                    </Button>
                  </PlayerControlSurface>
                </div>
              ),
              ...(showTaskActions.value && {
                controlActions: () => (
                  <PlayerControlSurface toolbar size="sm">
                    {preferences.value.showMagnetDownload && (
                      <>
                        <MagnetDownload
                          cid={fileReady.value ? DataFileInfo.state.parent_id : undefined}
                          path={DataPlaylist.isReady ? DataPlaylist.state?.path ?? [] : []}
                        />
                        <OfflineTaskButton player activeCount={offlineActiveCount.value} onOpen={openOfflineTasks} />
                      </>
                    )}
                    {preferences.value.showUploadTasks && (
                      <UploadButton
                        tasks={uploads.tasks.value}
                        scanning={uploads.scanning.value}
                        player
                        onOpen={() => uploads.open.value = true}
                      />
                    )}
                  </PlayerControlSurface>
                ),
              }),
              headerDetails: () => (
                <HeaderTags fileInfo={DataFileInfo} playlist={DataPlaylist} canEdit={playlistReady.value} onEdit={editCurrentTags} />
              ),
              ...(countdownRemaining.value !== null && {
                overlay: () => countdownRemaining.value !== null && (
                  <NextEpisodeCountdown
                    remaining={countdownRemaining.value}
                    duration={countdownDuration.value}
                    nextEpisode={nextEpisode.value}
                    autofocus
                    onCancel={cancelCountdown}
                    onNext={playCountdownNext}
                  />
                ),
              }),
              sideDrawer: () => (
                <Drawer
                  open={preferences.value.showPlaylist}
                  onUpdate:open={value => preferences.value.showPlaylist = value}
                  modal={false}
                  label="播放列表"
                  size="md"
                  overlayHandle
                  class="x-player-side-drawer app-playlist-drawer"
                  data-app-xplayer-shortcuts=""
                >
                  <Playlist
                    pickCode={params.pickCode.value}
                    playlist={DataPlaylist}
                    onPlay={handleChangeVideo}
                    onClose={handleClosePlaylist}
                  />
                </Drawer>
              ),
            }}
          />
        </div>
        {showPlayerMovieInfo.value && (
          <MovieInfoOverlay
            overlay={overlay}
            overlayId={movieInfoOverlayId}
            setScrollElement={setMovieInfoScrollElement}
          >
            <MovieInfo
              key={fileId.value}
              movieInfo={movieInfo}
              commentPlayback={commentPlayback.value}
              nfo={nfo.details.value}
              nfoLoading={nfo.loading.value}
              visible={overlay.isOpen.value}
              data-movie-info-panel=""
            />
          </MovieInfoOverlay>
        )}
      </div>
    )

    return () => accountChanged.value || fileHidden.value
      ? (
          <div class="flex h-screen items-center justify-center gap-3" role="alert">
            <BackButton />
            {fileHidden.value ? '文件已隐藏，请返回' : '账号状态已变化，请返回后重新打开视频'}
          </div>
        )
      : renderPlayer()
  },
})
