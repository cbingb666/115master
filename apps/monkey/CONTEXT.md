# Monkey Context

115 网盘用户脚本（Tampermonkey），基于 Vue 3 + Vite + `vite-plugin-monkey`。同一份脚本注入到 115 的多个页面，按 URL 分发到不同运行模式。

## 架构

**核心：一份脚本，两种运行形态。** `src/main.ts` 用 `ROUTE_MATCH` glob 匹配当前 URL，分发到 4 个页面入口：

```
main.ts (run-at: document-start)
├── HOME        115.com/?*                → HomePage        # Mod 系统：向官方页面注入增强
├── MASTER      /web/lixian/master*       → createMasterApp # 独立 SPA：重置文档，挂载 Vue 应用
├── VIDEO_TOKEN dl.115cdn.net/video/token → videoTokenPage  # 隐藏 iframe cookie 桥
└── MAGNET      /master/magnet/*          → magnetPage      # 磁力协议处理
```

- **HOME 模式（页面增强）**：不接管页面，用 `MutationObserver` 监听官方 DOM，对文件列表 `<li>` 注入增强（封面、演员信息、快捷播放、下载…）。读官方全局如 `unsafeWindow.Main.CONFIG`。
- **MASTER 模式（独立 SPA）**：`createMasterApp()` 清空 `<body>` 挂载 `#my-app`，hash 路由，自渲染完整网盘 UI。

上述 glob 用于脚本内部运行分发；实际注入范围由 `vite.config.ts` 的 userscript `include` 决定，HOME 当前包含 `https://115.com/?ct*` 与 `https://115.com/?aid*`。

> 改动增强功能走 HOME/Mod 系统；改动网盘 UI 走 MASTER SPA。两者共享 `utils/`、`store/`、`drive115` 单例。

## 目录结构

```
src/
├── main.ts               # 入口：document.domain 设置 + URL 路由分发
├── app/                  # MASTER SPA 骨架
│   ├── app.tsx           # App 根（PopupHost + ModalHost/Toast + RouterView）
│   ├── router.ts         # createWebHashHistory + 旧播放页重定向
│   └── routes.ts         # drive / trash / tags / login / video / test 路由
├── pages/
│   ├── home/             # HOME 模式：Mod 系统
│   │   ├── BaseMod/      # BaseMod 抽象基类 + ModManager
│   │   ├── FileListMod/  # 文件列表增强 + FileItemMod/* 插件数组
│   │   └── *Mod/         # NavMod / TopFilePathMod / TopHeaderMod
│   ├── drive/drive.tsx   # MASTER 网盘主页（文件浏览）
│   ├── video/            # MASTER 视频播放页
│   │   ├── index.vue     # 播放器外壳，组合 useData* 数据 hook
│   │   └── data/         # useDataFileInfo/History/Mark/MovieInfo/Playlist/Subtitles/...
│   ├── magnet/           # 磁力链接处理
│   └── video/index.ts    # VIDEO_TOKEN cookie 桥（GM_cookie postMessage）
├── components/           # UI 组件（SFC 为主），XPlayer 为自包含播放器
│   └── XPlayer/          # hooks/ events(mitt)/ types/ styles/ components/
├── hooks/                # 组合式逻辑（useDrive* 系列）
├── store/                # Pinia store（driveList 聚合多个 hook）
├── icons/                # 集中式图标：Icon 组件 + I.* registry（见 icons/README.md）
├── utils/
│   ├── drive115Instance.ts  # drive115 单例
│   ├── request/gmRequest.ts # GM_xmlhttpRequest 封装（Pro API 请求）
│   ├── userSettings.ts      # localStorage 设置 + watch
│   ├── theme.ts             # data-theme 主题驱动
│   ├── cache/               # 各类 CacheCore 缓存（封面/字幕/图片/jav…）
│   ├── clipper/             # m3u8 视频剪辑
│   └── jav/                 # jav 信息源（javbus/javdb/missav）
├── constants/            # 路由匹配、GM key、UA、CDN 等
└── types/                # 全局类型声明（GM、Hls、player…）
```

## 核心概念

### Mod 系统（HOME 模式）

向官方页面注入增强的插件体系：

- `BaseMod` — 抽象基类，唯一契约 `destroy()`；`ModManager` 统一注册与销毁。
- 顶层 Mod：`NavMod` / `FileListMod` / `TopFilePathMod` / `TopHeaderMod`，由 `HomePage` 装配。
- `FileListMod` 监听 `DataListBox` 子节点变化，对每个新增 `<li>` 创建 `FileItemModLoader`，跑一组 `FileItemMod` 插件；节点移除时销毁对应 loader。
- `FileItemModBase`（`FileListMod/FileItemMod/base.ts`）— 单 item 增强基类：
  - `ENABLE_KEY_IN_USER_SETTING` — 绑定到 `userSettings` 某字段，开关变化时自动 `onLoad`/`onDestroy`。
  - `IS_PLUS` — Plus 版才启用的增强。
  - 生命周期：`load()` → `onLoad()`，`destroy()` → `onDestroy()`。

新增文件列表增强 = 写一个 `FileItemMod/*` 类实现 `FileItemModBase`，加进 `FileListMod` 的 `itemMods` 数组。

### MASTER SPA

- `createMasterApp()`（`app/index.ts`）— 重置文档（favicon、meta viewport、`#my-app`、滚动条样式）、注入主题、挂载 Vue + Pinia + router。
- 路由（hash）：`/drive/:area?/:cid?`（网盘）、`/drive/trash`（回收站）、`/tags`（标签）、`/login`（登录）、`/video/:pickCode`（播放）、`/test`；`/` 重定向到网盘根目录。
- App 根（`app.tsx`，TSX）— `onErrorCaptured` 全局兜底，常驻 `DriveHistoryHost` 管理文件页会话，其他页面由宿主内的 `RouterView` 渲染。
- `app/driveHistory.ts` 跟踪浏览器 history entry；每次文件页访问持有自己的会话，`_modal` / `fb_cid` 弹窗历史共享底层文件页。后退直接显示原页面和原滚动容器，不重新挂载、不请求列表；前进到另一个已有文件页会话显式刷新，弹窗前进/后退不刷新底层列表。
- `DriveHistoryHost` 保留可达历史会话的页面实例、独立滚动容器和虚拟列表测量；隐藏页面保留 DOM 与布局缓存，并以 `inert` 停止交互；滚动容器外的固定尺寸宿主使用 `content-visibility: hidden` 跳过失活子树的样式、布局与绘制，避免访问历史增长拖慢当前目录。失活容器以无过渡的 `opacity: 0` 立即隐藏整个子树，不能只依赖 `visibility: hidden`，否则空状态或缩略图自身的显隐过渡会短暂穿透隐藏容器。新导航分支截断前进历史后，只释放已不可达的会话。这些状态仅在当前文档生命周期内保留，整页重载不恢复。
- 文件浏览器弹窗由 `FileBroswer` 宿主保留每次访问的 `FileBrowserView`，缓存范围是本次打开弹窗；后退显示原列表与滚动容器，前进到已有的另一访问显式刷新。`useQueryNav` 用独立的 `history.state` 标记识别弹窗记录，沿用同一 Router 的浏览器历史；`fb_cid` / `_modal` 变化不创建底层网盘页会话，关闭时清理弹窗导航监听与历史方法封装。无 Router 的场景使用 `useStackNav` 的内存访问栈。
- `useFileBrowserDialog().pick()` 的 `move / save / upload` 选择目标目录，`file` 选择单个文件并返回 `FileItem`；取消返回 `false`。文件模式用 `extensions` 限制可选格式，目录仍用于导航，不支持的文件保留禁用说明；选择文件不打开其原始链接。
- 网盘页 `drive.tsx` 用 `ActionMenuGroup` 声明式描述操作，由 `@115master/ui` 的 `ActionMenu` 渲染；同一分组也供 `ActionBar` 消费。

### 状态管理：Pinia store + hooks 组合

`store/driveList` 通过 `createDriveSession` 为每个历史会话创建独立状态；`useDriveStore` 优先读取宿主注入的会话，未注入时兼容原 Pinia store。会话组合多个 hook：

```
createDriveSession
├── query      会话 route 快照中的 keyword/suffix/type/tags/page
├── nav        usePathNav(entry.route)            # 路由参数 ↔ cid/area
├── list       useDriveList(active)               # 会话独立持有分页数据、排序与请求
├── selection  useDriveSelection                  # 会话独立选择态
└── preference size / mode / viewType             # 创建时读取偏好，后续独立保存
```

- `useDriveList` 是文件列表的数据接口，内部统一管理请求、分页/无限加载、排序与并发取消；Drive 页与 FileBrowser 都只提供导航和筛选状态。
- 数据由各会话持有：分页模式保存当前页，无限模式保存该会话已加载的页；会话之间不共享全局规范化实体仓库。正常 push 到不同目录或查询时创建新会话；当前会话内主动改变分页、排序或筛选时按需请求。
- `active=false` 时冻结已有结果，取消刷新和加载更多，并拒绝迟到响应；重新激活只读取原数据，不自动刷新。若离开时首次列表请求尚未完成，允许同一个请求在原会话内完成，后退不重发，跨失活周期不自动重试；失败结果也留在原会话中。
- 滚动位置由常驻的独立滚动容器自然保留，Drive 不使用 Router 的 window 滚动恢复。`FileListViewport` 在整批条目 DOM 更新完成后统一测量行高，避免挂载途中逐行读写布局；失活后暂停置顶、重新测量和自动补页；返回后等待实际滚动才继续补页。
- 文件浏览器与网盘、回收站共用每页条数和加载方式偏好，当前访问响应并保存偏好，隐藏访问保留原值。文件浏览器的每个访问独立持有目录、搜索输入、分页、排序与布局；进入目录不清除上一访问的搜索。弹窗底部分页及移动、保存、上传的确认目标只与当前访问的 refs 同步，隐藏访问不会覆盖它们。失活页以 `inert` 和无过渡的 `opacity: 0` 隐藏，关闭上下文菜单与抽屉，并重建菜单控件以清理其独立浮层；列表节点和滚动容器继续常驻，外层固定尺寸宿主以 `content-visibility: hidden` 跳过失活内容的渲染。延迟搜索与新建目录完成后的刷新均检查原激活周期，后退不会提交旧操作。
- `useDriveAction` 聚合文件操作（newFolder/top/star/move/delete/cloudDownload…），每个 action 拆到子 hook；置顶、星标、标签、重命名、删除和移动通过 `beginMutation()` 捕获所属会话并局部更新，保留无关条目引用；跨页排序、搜索匹配和分页补齐按需校正受影响的已加载页。快捷入口只更新自身数据。新建目录、云下载、解压与上传完成通过 `beginRefresh()` 捕获刷新资格，异步完成后只刷新仍处于同一次激活周期的原会话，离开再返回也不接受旧操作；文件浏览器复用局部更新接口。
- 服务端确认移动成功后，`useMoveAction` 通过 `DriveHistoryHost` 作用域内的通知同步目标目录的历史会话，包括隐藏会话。普通目录已完整加载、无筛选且可按数值排序时，本地去重合入并保留无关条目对象；复杂筛选、分页未完整加载或需服务端排序时，在移动完成时按各会话原 query、分页和排序校正已加载页，后退本身不触发请求。提到上级后成功删除原目录，也同步移除目标历史会话中的该目录；同步失败保留原列表，不改变已确认的移动结果。
- 上传完成仅使用已捕获的刷新资格，离开会话后失效；后退不会重新授权。当前访问中新入队的上传（包括全局上传窗口）可以重新取得资格，完成后合并刷新，旧任务完成不会单独触发后退页面刷新。
- 活跃会话通过 router 写入 URL，历史会话读取自己的 route 快照；未注入会话时仍使用 `@vueuse/router`。UI 偏好由 `@vueuse/core` `useStorage` 持久化，每个会话持有独立的 size/mode/viewType；活跃会话响应设置并写回偏好，隐藏会话不跟随其他页面的偏好变化，后退也不追平其他会话的偏好。

### drive115 集成

`utils/drive115Instance.ts` 导出全局单例 `drive115`：

```ts
export const drive115 = new Drive115({
  fetchRequest: new FetchRequest(), // 普通 HTTP（@115master/shared）
  proApiRequest: new GMRequest(), // Pro API：GM_xmlhttpRequest 跨域
  crypto115: new Crypto115(),
  logger: appLogger,
  onError(result) { /* result.action: 'relogin' | 'verify' → UI */ },
})
```

- `GMRequest`（`utils/request/gmRequest.ts`）实现 `IRequest`，封装 `GM_xmlhttpRequest`，支持 `GMRequestCache`、Chrome 下 `redirect: manual`（避免并发请求互被 cancel）。
- 类型从 `@115master/drive115` 的 `Api` / `Share` 命名空间取。
- ⚠️ 改 `packages/drive115` 源码后须 rebuild 其 `dist`，否则本包 `type-check` 报旧符号（monkey 消费的是 dist 类型）。

### XPlayer（视频播放器）

`components/XPlayer/` 自包含播放器，内部架构与 SPA 同构：

- `hooks/` — `useSources` / `useSubtitles` / `useControls` / `useFullscreen` / `usePlaybackRate` / `useThumbnail` / `useHud`…，`usePlayerProvide` 注入上下文。
- `events/` — mitt 事件总线；`components/` — Controls/HUD/Menu/Shortcuts/Subtitle/Thumbnail 等子 UI。
- 播放内核：`@libmedia/avplayer` + `hls.js` + `m3u8-parser`；`utils/clipper/` 提供 m3u8 剪辑。
- 视频页（`pages/video/index.vue`）通过 `data/useData*` 组合数据：文件信息、播放历史、书签、影片信息（jav 源）、播放列表、字幕（`@115master/subtitle-source`）、缩略图、视频源、用户偏好。
- 播放器偏好 UI 由应用级 `components/Preferences/` 承载；XPlayer 只发出打开“播放”或“快捷键”偏好的意图，不持有应用级 Dialog。
- 字幕选择、内容预览和时间跳转由 `useSubtitles` 管理；打开预览不会启用字幕，点击时间轴条目会先启用该字幕再跳转，保留播放或暂停状态；准备期间离开预览或更换视频会取消该操作。每份字幕独立保存时间偏移，正值表示延后，渲染使用 `currentTime - delay`、字幕跳转使用 `cueTime + delay`；当前字幕的偏移随 `subtitlePreference` 保存，字号、位置与文字样式由 `usePlayerPreferences.subtitleAppearance` 跨视频保存，ASS 保留文件内的排版。
- “更多”菜单的字幕入口打开字幕列表，顶栏当前字幕名称直接打开正在使用的字幕内容，两者共用播放器内侧栏。`useSubtitles.panelOpen` 独立于预览条目，承载字幕切换、查找反馈、显示设置与添加字幕；查看台词及返回列表不关闭侧栏，视频源更换或字幕会话清空时关闭。侧栏打开期间保留播放器操作。
- 在线搜索由视频页的 `searchOnlineSubtitles` 查询迅雷与 Subtitle Cat，XPlayer 通过 `onSubtitleSearch` 获取独立结果。搜索页支持关键词编辑、取消、失败重试和内容预览；仅确认使用后调用 `useSubtitles.addSubtitle` 加入当前视频。启用后停留在当前搜索结果或预览页，并显示使用状态。离开搜索页取消请求，迟到结果不更新页面。
- 手动字幕在 `useSubtitles` 内与自动查找结果合并，验证成功后才加入并启用；视频会话清空时释放。网盘选择与下载由视频页的 `useSubtitleImport` 提供，XPlayer 通过 `onSubtitlePick` 获取字幕，不持有网盘 API。
- 字幕文件页底部固定提供在线搜索、本地文件和网盘文件入口，不再经过添加字幕二级页；底部操作独立于列表滚动。导入失败或取消网盘选择后恢复对应入口焦点，导入成功后定位到已启用字幕。
- 快捷键由 `PlayerShortcutsPreferences` 按动作、分组与键位搜索，`ShortcutsItem` 协调动作行内的录入区，`KeyRecorder` 持有单次录制与焦点会话。浏览时悬停或键盘聚焦后在键帽内推开文字、显示删除，外部尺寸保持稳定；触屏保留删除入口，录制时仅显示取消。完整组合键松开后才保存。百分比跳转通过动作元数据 `bindingSlots` 展示固定的 0%～90% 槽位，清除时保留空字符串和位置，不移动其他键的跳转目标。

### 用户脚本机制

- `vite-plugin-monkey`，入口 `src/main.ts`；`@include`/`@exclude`/`@connect` 域名在 `vite.config.ts` 的 `userscript` 块。
- `run-at: document-start` —— `main.ts` 须先设 `document.domain` 再等 `DOMContentLoaded`。
- GM API 来自 `vite-plugin-monkey`（代码里从 `'$'` 别名或 `vite-plugin-monkey/dist/client` 导入）：`GM_getValue/setValue`、`GM_addStyle`、`GM_cookie`、`GM_xmlhttpRequest`、`unsafeWindow`。
- 重型依赖走 CDN `externalGlobals`（Vue、localforage、lodash、dayjs、hls.js、m3u8-parser、photoswipe…），不打进包体。
- 产物：`dist/115master.user.js` + `dist/115master.meta.js`。

### 用户设置与主题

- `userSettings`（`utils/userSettings.ts`）— 仅同步使用 `localStorage`（key 为 `115Master_user_settings`），保留 `Proxy` 的 `.value` 读写与 `.watch(key, cb)` 变化通知。本地 key 缺失时使用默认设置。现有字段：`enableFilelistPreview`、`theme`、`searchHistoryLimit`、`searchHistory`；读取时校验字段类型与主题取值，搜索历史过滤空项、去重并按数量上限裁剪，存储读写失败时仍可使用当前设置。
- `usePlayerPreferences`（`hooks/usePlayerPreferences.ts`）— 应用级单例 `useStorage`，沿用 `x-player-preferences`，由视频页与通用偏好共享。
- `utils/theme.ts` — `data-theme` 写到 `#my-app`，支持 `system/light/dark`；`userSettings.theme` 驱动，系统主题变化时 `resolvedTheme` 回填。

## 开发

- `pnpm dev` — 默认端口按工作目录路径派生，同一 worktree 切换分支后保持稳定；端口占用时由 Vite 选择下一个可用端口，以启动输出的实际 URL 为准。脚本名保留分支后缀。`BRANCH_PORT=5260 pnpm dev` 可显式指定端口，该端口被占用时直接报错；Turbo 的 dev 任务透传此变量（见 `plugins/dev.ts` 与根 `turbo.json`）。
- HTTPS dev 由 `vite-plugin-mkcert` 提供（115 要求 https）。
- `dev:plus` / `build:plus` — 设 `VITE_PLUS_VERSION=true`，实验功能用 `import.meta.env.VITE_PLUS_VERSION` 判断（也等价于 `constants` 里的 `PLUS_VERSION`）。
- 若开发页面与源码或构建产物表现不一致，先对照当前 worktree dev server 实际返回的模块；文件监听失效可能保留旧转换缓存，此时重启该 worktree 的开发服务并重新打开页面验证，不能仅凭构建成功判定开发页面已更新。
- type-check：`vue-tsc`，依赖 `@libmedia/*` 的 ESM 子路径 alias（见 `tsconfig.app.json`）。
- 测试：从仓库根运行 `pnpm --filter @115master/monkey test <file>` 定向执行 unit project；包级 `test:watch` / `test:ui` / `test:coverage` 也仅针对单测。包级 `test:stories` 覆盖 storybook-dark / storybook-light。根 `pnpm test` 由 Turbo 调度全包单测，不接收 Vitest 文件过滤参数。验证范围、命令与并行规约统一见 [验证平台](../../docs/agents/verification.md)。

## 约定

- **Dialog 尺寸（size）**：统一走 `@115master/ui` Dialog 的 `size` 档位，按弹窗类型选择，不自定义宽度：
  - `md`（32rem，默认）— 确认框、提示（alert/confirm/prompt）、≤2 个字段的小表单；默认即此档，无需显式传。
  - `lg`（48rem）— 搜索+列表（如全局搜索、打标签）、设置面板、多字段表单（如离线下载）。
  - `xl`（72rem）— 文件浏览器等宽幅列表/树（`useFileBrowserDialog` 默认）。
  - `full` — 仅沉浸式场景，目前无业务使用。
  - 注意：size 仅在 ≥640px 断点生效，移动端各档渲染一致（Dialog 内部 bottom sheet）。
- **Popup / Modal Host**：MASTER 与独立 Vue 挂载各自提供 Popup Host；阻塞流程只放一个 `ModalHost`，命令式 `ModalService`、声明式 `Modal`、`Dialog` 和 `Drawer` 共享严格 LIFO Stack。
- **Dialog 默认布局**：Dialog 与 Modal 服务的 alert / confirm / prompt / open 默认采用沉浸式头尾渐变；服务确认按钮使用实色语义强调，取消使用 ghost 次级按钮。普通内容直接渲染，由 Dialog 按标题与操作区实际高度自动留白，不再手写顶部和底部补偿。自带滚动布局的窗口通过 `inset: false`（组件为 `inset={false}`）管理自身留白；需要普通布局时显式设置 `immersive: false`。
- **CSS 层顺序**：`main.ts` 优先导入 `styles/layers.css`，在 userscript 注入组件样式前注册 `properties / theme / base / components / utilities` 顺序，避免后加载的基础重置覆盖组件布局。
- **NavigationStack 组合**：NavigationStack 只负责受控内容导航，不拥有 open 状态或模态外壳；偏好设置组合 `Dialog size="lg" inset={false}` 与 NavigationStack，由 Dialog 内部选择桌面 panel 或移动 bottom sheet。桌面端隐藏 NavigationStack 标题栏，由应用提供独立占行的设置头部，下方各分栏独立滚动；移动端使用 `immersive` 标题栏并预留拖拽把手空间。调用方拥有页面标识、层级和关闭状态。
- **Drawer 尺寸**：优先使用 `sm / md / lg / full` 语义档；确有连续响应宽度时只覆盖公共 `--ui-drawer-size`，不依赖 UI 内部 panel 类或自定义 z-index。
- **TSX + SFC 混用**：App 骨架、drive 页用 `.tsx`（`defineComponent` + JSX）；UI 组件多用 `.vue` SFC。
- **路径别名**：`@/` → `src/`。
- **错误处理**：业务异常经 `drive115` 的 `onError` 回调收敛为 `action`，UI 据 `action` 决定行为，不识别具体错误码。
