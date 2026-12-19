/**
 * 图标注册表
 * - ion:<name>     委托给 @iconify/vue 渲染
 * - custom:<name>  动态加载 ./custom/<name>.svg
 */

export const I = {
  // === 动作 / 导航 ===
  RESTART: 'ion:refresh',
  SETTINGS: 'ion:settings',
  ACCOUNT: 'ion:person-circle-outline',
  CACHE: 'ion:server-outline',
  LOGOUT: 'ion:log-out-outline',
  CLOSE: 'ion:close',
  CHECK: 'ion:checkmark-circle',
  RIGHT: 'ion:chevron-forward',
  LEFT: 'ion:chevron-back',
  MENU: 'ion:menu',
  COPY: 'ion:copy',
  PASTE: 'ion:clipboard-outline',
  DOWNLOAD: 'ion:download-outline',
  TRANSCODE: 'ion:flash-outline',
  DELETE: 'ion:trash-outline',
  DELETE_HISTORY: 'custom:delete-history',
  RESTORE: 'ion:arrow-undo-outline',
  REDO: 'ion:arrow-redo-outline',
  APPLY: 'ion:checkmark',
  BACKSPACE: 'ion:backspace-outline',
  TOP: 'custom:top',
  TOP_SOLID: 'custom:top-solid',
  MOVE: 'custom:arrow-forward',
  DRAG_HANDLE: 'custom:drag-handle',
  SHORTCUT: 'ion:navigate-outline',
  SHORTCUT_FILL: 'ion:navigate',
  KEY_UP: 'ion:arrow-up',
  KEY_DOWN: 'ion:arrow-down',
  KEY_ENTER: 'ion:return-down-back',
  KEY_ESCAPE: 'custom:keyboard-escape',
  OPEN_FOLDER: 'ion:folder-open-outline',
  RENAME: 'ion:create-outline',
  FEEDBACK: 'ion:chatbox-ellipses-outline',
  EXPORT: 'ion:exit',
  IMPORT: 'ion:enter',
  PREVIEW_OFF: 'ion:eye-off',
  PREVIEW_ON: 'ion:eye',
  PLUS: 'ion:add',
  RESET: 'ion:refresh',
  RESET_ALL: 'ion:refresh-circle',
  PATH: 'custom:folder-tree',
  EXPAND: 'ion:chevron-down',

  // === 媒体控制 ===
  PLAY: 'ion:play',
  PAUSE: 'ion:pause',
  PREV: 'ion:play-back',
  NEXT: 'ion:play-forward',
  FULLSCREEN: 'custom:fullscreen',
  FULLSCREEN_EXIT: 'custom:fullscreen-exit',
  VOLUME_OFF: 'ion:volume-off',
  VOLUME_MUTE: 'ion:volume-mute',
  VOLUME_DOWN: 'ion:volume-low',
  VOLUME_UP: 'ion:volume-high',
  PIP: 'custom:picture-in-picture',
  PIP_EXIT: 'custom:picture-in-picture-exit',
  SUBTITLES: 'ion:logo-closed-captioning',
  PLAYLIST: 'ion:list',

  // === 媒体显示 ===
  AUDIO_TRACK: 'ion:musical-note',
  TRANSFORM: 'ion:repeat',
  ROTATE: 'ion:refresh',
  FLIP_X: 'ion:swap-horizontal-outline',
  FLIP_Y: 'ion:swap-vertical-outline',
  LOCATION_ON: 'ion:locate',
  TIMER: 'ion:timer',
  PLAYBACK_RATE: 'ion:speedometer',
  PLAYBACK_INFO: 'ion:stats-chart',
  SHORTCUTS: 'ion:keypad',
  ABOUT: 'ion:information-circle',
  COLOR_ADJUST: 'ion:color-palette',
  LOADING: 'ion:sync',
  ERROR: 'ion:bug-outline',
  MORE: 'ion:ellipsis-vertical',
  WINDOW: 'ion:desktop',
  ARROW_DOWN: 'ion:arrow-down',
  SORT: 'ion:swap-vertical-outline',
  FILTER: 'ion:funnel-outline',
  BACK_DIR_ARROW: 'ion:arrow-back-circle',

  // === 通知 / Toast ===
  TOAST_SUCCESS: 'ion:checkmark-circle',
  TOAST_ERROR: 'ion:alert-circle',
  TOAST_WARNING: 'ion:warning',
  TOAST_INFO: 'ion:information-circle',
  TOAST_CLOSE: 'ion:close',
  STATUS_ERROR: 'ion:alert-circle-outline',

  // === 主题 ===
  THEME_LIGHT: 'ion:sunny',

  // === 文件 ===
  ALL_FILE: 'ion:file-tray-full-outline',
  FILE_INFO: 'ion:information-circle-outline',
  FILE_FOLDER: 'custom:folder',
  FILE_IMAGE: 'custom:image-file',
  FILE_VIDEO: 'ion:film',
  FILE_AUDIO: 'ion:headset-outline',
  FILE_SOFTWARE: 'ion:apps-outline',
  FILE_ARCHIVE: 'ion:archive-outline',
  FILE_OTHER: 'ion:ellipsis-horizontal-circle-outline',
  FILE_IMPROVE: 'custom:arrow-up',

  // === 标签 ===
  TAG: 'ion:pricetag-outline',
  SELECT_ALL: 'ion:checkmark-done-outline',
  INVERT: 'ion:swap-vertical-outline',

  // === 品牌 ===
  GITHUB: 'ion:logo-github',
  SPONSOR: 'ion:cafe',

  // === 通用 ===
  SEARCH: 'ion:search-outline',
  SEARCH_EMPTY: 'custom:search-empty',
  HISTORY: 'ion:time-outline',
  GRID: 'ion:grid-outline',
  LIST: 'ion:list-outline',
  NEW_FOLDER: 'custom:new-folder',
  DOCUMENT: 'ion:document-text-outline',
  THUMBS_UP: 'ion:thumbs-up-outline',
  UPLOAD: 'ion:cloud-upload',
  UPLOAD_OUTLINE: 'ion:cloud-upload-outline',
  LINK: 'ion:link',
  EXTERNAL_LINK: 'ion:open-outline',
  ADD_LINK: 'custom:add-link',
  ADD_TASK: 'custom:add-task',
  FLASK: 'ion:flask',
  FILE_UPLOAD: 'ion:cloud-upload',

  // === 上下文 ===
  QA: 'ion:help-circle',
  BOOKMARK: 'ion:bookmark-outline',
  BOOKMARK_FILL: 'ion:bookmark',
  STAR_FILL: 'ion:star',
  STAR: 'ion:star-outline',
  RATING: 'ion:star-half-outline',

  // === 排序 ===
  SORT_CREATED: 'ion:time-outline',
  SORT_UPDATED: 'ion:create-outline',
  SORT_OPENED: 'ion:folder-open-outline',
  SORT_NAME: 'ion:text-outline',
  SORT_SIZE_MIN: 'custom:sort-file-size-min',
  SORT_SIZE_MAX: 'custom:sort-file-size-max',
} as const

export type IconValue = (typeof I)[keyof typeof I]
