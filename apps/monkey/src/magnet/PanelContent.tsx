import type { Lookup } from './lookup'
import type { PanelHooks } from './panel'
import type { SubmitGuard } from './service'
import type { MagnetTheme } from './theme'
import type { IconValue } from '@/icons'
import { GM_openInTab, GM_setClipboard } from '$'
import { Button, useReducedMotion } from '@115master/ui'
import { defineComponent, nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import wordmark from '@/assets/logo-wordmark.svg?raw'
import { MASTER_BASE_URL } from '@/constants'
import { I, Icon } from '@/icons'
import { parseMagnet } from './candidate'
import { feedback, toast, trackStaticToast } from './feedback'
import { lookup, recheck } from './lookup'
import { PrivateField } from './PrivateField'
import { magnetBudget } from './request'
import { magnetService } from './service'

interface Options {
  raw: string
  inferred: boolean
  theme: MagnetTheme
  current: () => boolean
  close: () => void
  hooks: PanelHooks
}

type State = Lookup | { kind: 'history', prior: Lookup, uid?: string } | { kind: 'checking' | 'queued' | 'exists' | 'uncertain', uid?: string }

function bytes(size: number) {
  if (size >= 1e9)
    return `${Number((size / 1e9).toFixed(2))} GB`
  return size >= 1e6 ? `${Math.round(size / 1e6)} MB` : `${Math.ceil(size / 1e3)} KB`
}

function icon(name: IconValue, size = 16) {
  return <Icon name={name} aria-hidden="true" size="custom" style={{ width: `${size}px`, height: `${size}px` }} />
}

function shortName(name: string) {
  if (name.length <= 30)
    return name
  const episode = /(?:第[0-9零一二三四五六七八九十百两]+季[. ]*)?第[0-9零一二三四五六七八九十百两]+集|S\d+E\d+/i.exec(name)?.[0]
  const extension = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? ''
  return (
    <>
      {name.split('.')[0]!.slice(0, 10)}
      <span class="episode">
        {episode?.replace('季.第', '季 第') ?? name.slice(-11, extension ? -extension.length : undefined)}
        …
        {extension}
      </span>
    </>
  )
}

const downloadable = new Set<State['kind']>(['loading', 'more', 'empty', 'unknown', 'timeout', 'unsupported', 'missing', 'failed'])

export function createPanelContent({ raw, inferred, current, close, theme, hooks }: Options) {
  const magnet = /^magnet:/i.test(raw)
  const link = ref(raw)
  const draft = ref<string>()
  const field = ref<{ focus: () => void }>()
  const result = shallowRef<State>({ kind: magnet ? 'loading' : 'unsupported' })
  const root = ref<HTMLElement>()
  const selected = ref(0)
  const view = ref<'home' | 'menu' | 'videos'>('home')
  const copying = ref(false)
  const copied = ref(false)
  const playing = ref(false)
  const blocked = ref(false)
  const ready = ref(false)
  const sending = ref(false)
  const choosing = ref(false)
  const destination = ref('')
  let controller: AbortController | undefined
  let page = 1
  let previous: Lookup | undefined
  let account: string | undefined
  let matched = false
  let releaseTimer: ReturnType<typeof setTimeout> | undefined

  function stop() {
    clearTimeout(releaseTimer)
    controller?.abort()
    playing.value = false
  }

  function focus(selector: string) {
    void nextTick(() => root.value?.querySelector<HTMLElement>(selector)?.focus())
  }

  function home() {
    copying.value = false
    view.value = 'home'
    focus('.more')
  }

  async function query(number = 1, prior?: Lookup) {
    stop()
    page = number
    previous = prior
    selected.value = 0
    const { btih, error } = parseMagnet(link.value)
    if (!btih) {
      result.value = { kind: error ? 'invalid' : 'unsupported' }
      return
    }
    const last = result.value
    const locked = !downloadable.has(last.kind) && !['invalid', 'account', 'login', 'verify'].includes(last.kind)
    result.value = { kind: locked ? 'checking' : 'loading', uid: account }
    controller = new AbortController()
    const { signal } = controller
    const next = await lookup(btih, page, signal, prior, undefined, {
      account(uid) {
        if (signal.aborted)
          return
        if (account && account !== uid) {
          controller?.abort()
          result.value = { kind: 'account' }
          return
        }
        account = uid
        // 用户已主动下载时让出队列，不在账号校验后再启动历史查询。
        if (sending.value || choosing.value)
          controller?.abort()
      },
      matched() {
        if (!signal.aborted) {
          matched = true
          result.value = { kind: 'checking', uid: account }
        }
      },
    })
    if (signal.aborted || !current())
      return
    if (next.uid)
      account = next.uid
    if (next.kind === 'account')
      destination.value = ''
    if ((matched || locked) && ['unknown', 'timeout', 'empty'].includes(next.kind)) {
      result.value = { kind: 'uncertain', uid: account }
      return
    }
    matched = false
    result.value = locked && next.kind === 'more' ? { kind: 'history', prior: next, uid: account } : next
  }

  function edit() {
    stop()
    home()
    blocked.value = false
    ready.value = false
    draft.value = link.value
  }

  async function verifySelection(state: State, folder?: string) {
    stop()
    result.value = { kind: 'checking' }
    controller = new AbortController()
    const { signal } = controller
    const uid = await magnetService.account()
    if (!current() || signal.aborted)
      return
    if (!uid || uid !== state.uid)
      result.value = { kind: 'account' }
    else if (folder)
      open(`${MASTER_BASE_URL}/#/drive/${folder}`)
    else
      result.value = state
  }

  function cancel() {
    draft.value = undefined
    home()
    if (result.value.kind === 'loading' || result.value.kind === 'checking')
      void query(page, previous)
    else if (result.value.uid)
      void verifySelection(result.value)
  }

  function apply() {
    if (!ready.value || blocked.value || draft.value === undefined || !current())
      return
    const parsed = parseMagnet(draft.value)
    if (!parsed.value || parsed.value === link.value)
      return
    link.value = parsed.value
    copied.value = false
    matched = false
    destination.value = ''
    draft.value = undefined
    result.value = { kind: 'loading' }
    void query()
    home()
  }

  function escape() {
    if (choosing.value)
      return true
    if (draft.value !== undefined)
      cancel()
    else if (view.value !== 'home')
      home()
    else
      return false
    return true
  }

  function open(url: string) {
    try {
      GM_openInTab(url, { active: true })
      close()
    }
    catch {
      trackStaticToast(toast(theme).error('无法打开，请重试'))
    }
  }

  async function play() {
    const state = result.value
    if (state.kind !== 'ready' || !state.uid || playing.value || draft.value !== undefined)
      return
    const video = state.videos?.[selected.value]
    if (!video)
      return
    stop()
    playing.value = true
    controller = new AbortController()
    const { signal } = controller
    const verified = await recheck(video, state.uid, signal)
    if (!current() || signal.aborted)
      return
    playing.value = false
    if (verified.kind === 'ready')
      open(`${MASTER_BASE_URL}/#/video/${video.pick}`)
    else
      result.value = verified
  }

  async function copy() {
    try {
      if (typeof GM_setClipboard === 'function')
        GM_setClipboard(link.value, 'text')
      else
        await navigator.clipboard.writeText(link.value)
      copied.value = true
    }
    catch {
      if (current() && draft.value === undefined && view.value === 'menu') {
        copying.value = true
        trackStaticToast(toast(theme).warning('请按 Ctrl+C 或 ⌘C 复制'))
      }
    }
  }

  async function download(choose: boolean) {
    if (sending.value || choosing.value || !current() || draft.value !== undefined || !downloadable.has(result.value.kind))
      return
    if (choose && hooks.onChooseLocation)
      return hooks.onChooseLocation(link.value)
    // 已发出的一页有机会拦截重复提交，但慢查询最多占用一个常规请求间隔。
    if (result.value.kind === 'loading' && account) {
      const pending = controller
      releaseTimer = setTimeout(() => {
        if (!matched && controller === pending && result.value.kind === 'loading')
          pending?.abort()
      }, 1000)
    }
    const value = link.value
    const guard: SubmitGuard = {
      beforeSubmit(uid) {
        if (!current() || value !== link.value)
          return 'unknown'
        if ((account && account !== uid) || result.value.kind === 'account')
          return 'account'
        account = uid
        // 已在途的一页可能先于写请求命中。此时保留核对流程，不再提交。
        if (matched || !downloadable.has(result.value.kind))
          return 'exists'
        stop()
      },
      onDestination(folder) {
        if (current())
          destination.value = folder.name
      },
    }
    if (choose) {
      choosing.value = true
      try {
        const { openMagnetDialog } = await import('./dialog')
        if (!current())
          return
        openMagnetDialog(value, {
          theme,
          get uid() { return account },
          guard,
          onFault: hooks.onFault,
          onClose(done) {
            if (!current())
              return
            choosing.value = false
            if (done && !done.accepted && (matched || !downloadable.has(result.value.kind)))
              return
            if (done) {
              stop()
              account = done.uid
              destination.value = done.accepted ? done.destination : ''
              result.value = { kind: done.accepted ? 'queued' : 'exists', uid: done.uid }
            }
            else if (result.value.kind === 'loading' && controller?.signal.aborted) {
              void query(page, previous)
            }
            else if (result.value.uid && result.value.kind !== 'checking') {
              void verifySelection(result.value)
            }
          },
        })
      }
      catch (error) {
        choosing.value = false
        hooks.onFault?.(error, false)
      }
      return
    }
    sending.value = true
    const receipt = await magnetService.quickDownload(value, account, guard).catch(() => 'unknown' as const)
    if (!current())
      return
    sending.value = false
    if (matched && receipt !== 'account' && receipt !== 'login' && receipt !== 'verify')
      return
    if (receipt === 'account' || receipt === 'login' || receipt === 'verify') {
      stop()
      result.value = { kind: receipt }
    }
    else if (receipt === 'accepted' || receipt === 'duplicate' || receipt === 'exists') {
      if (receipt !== 'accepted' && !downloadable.has(result.value.kind))
        return
      stop()
      result.value = { kind: receipt === 'accepted' ? 'queued' : 'exists', uid: account }
    }
    else {
      stop()
      result.value = { kind: receipt === 'unknown' ? 'uncertain' : 'unknown', uid: account }
      trackStaticToast(toast(theme).warning(feedback[receipt][1]))
    }
  }

  function editor(value: string) {
    const parsed = parseMagnet(value)
    const change = (text: string) => {
      draft.value = text
      void nextTick(() => field.value?.focus())
    }
    return (
      <div class="editor">
        <div class="editing">
          <strong>编辑链接</strong>
          {value !== link.value && (
            <Button variant="ghost" onClick={() => change(link.value)}>
              {icon(I.KEY_ENTER)}
              撤销修改
            </Button>
          )}
        </div>
        <PrivateField
          ref={field}
          label="编辑磁力链接"
          placeholder="粘贴完整的磁力链接"
          value={value}
          invalid={!!parsed.error}
          onChange={(text: string) => { draft.value = text }}
          onApply={apply}
          onCancel={cancel}
          onReady={() => { ready.value = true }}
          onBlocked={() => { blocked.value = true }}
        />
        <div class={['helper', parsed.error && 'bad']} role="status">
          <span>{blocked.value ? '本站限制了安全输入，请在 115 内编辑链接。' : parsed.error || (value !== link.value ? '应用后将查询新链接。' : '修改仅对本次打开生效。')}</span>
          {value.trimEnd().endsWith('。') && <Button variant="ghost" onClick={() => change(value.trimEnd().slice(0, -1))}>去掉句号</Button>}
        </div>
        <div class="actions edit-actions">
          <Button variant="ghost" onClick={cancel}>取消</Button>
          <Button color="primary" disabled={!ready.value || blocked.value || !parsed.value || parsed.value === link.value} onClick={apply}>应用并查询</Button>
        </div>
      </div>
    )
  }

  function menu() {
    return (
      <div class="menu-list">
        {magnet && (
          <Button variant="ghost" onClick={edit}>
            {icon(I.RENAME, 19)}
            编辑链接
          </Button>
        )}
        <Button variant="ghost" onClick={copy}>
          {icon(I.COPY, 19)}
          {copied.value ? '已复制' : '复制链接'}
        </Button>
        {copying.value && <PrivateField readonly label="手动复制链接" value={link.value} onCancel={home} />}
        <Button
          variant="ghost"
          disabled={result.value.kind === 'invalid'}
          onClick={() => {
            const value = link.value
            if (value !== raw) {
              open(value)
            }
            else {
              close()
              location.assign(value)
            }
          }}
        >
          {icon(I.EXTERNAL_LINK, 19)}
          用其他应用打开
        </Button>
      </div>
    )
  }

  /** 封闭 shadow 内的普通文本仍可能被 window.find 命中。敏感内容不参与页面查找。 */
  function action(label: string, run: () => void, glyph?: IconValue) {
    return (
      <Button key={label} color="primary" aria-label={label} onClick={run}>
        {glyph && icon(glyph, 17)}
        <span inert>{label}</span>
      </Button>
    )
  }

  function videoPanel(state: Lookup) {
    const videos = state.videos!
    const video = videos[selected.value]!
    if (view.value === 'videos') {
      return (
        <div class="videos">
          <strong inert>选择视频</strong>
          {videos.map((item, index) => (
            <button
              key={item.id}
              aria-label={`${item.name} ${bytes(item.size)}${index === 0 ? ' 最大' : ''}`}
              aria-pressed={selected.value === index}
              onClick={() => {
                selected.value = index
                view.value = 'home'
                focus('.play')
              }}
            >
              <span>{selected.value === index && icon(I.APPLY)}</span>
              <span inert title={item.name}>{shortName(item.name)}</span>
              <span inert>
                {index === 0 && <em>最大</em>}
                {bytes(item.size)}
              </span>
            </button>
          ))}
        </div>
      )
    }
    const choose = `切换视频 (${videos.length})`
    return (
      <div key="ready">
        <div class="core" role="status" aria-label={`已下载 ${bytes(video.size)} ${video.name}`}>
          <div class="meta" inert>
            <span>
              {icon(I.CHECK, 17)}
              已下载
            </span>
            {bytes(video.size)}
          </div>
          {video.name.length <= 30
            ? <h1 inert class="filename">{video.name}</h1>
            : (
                <details key={video.id}>
                  <summary aria-label={`查看完整文件名，${video.name}`}>
                    <span inert>{shortName(video.name)}</span>
                    {icon(I.EXPAND)}
                  </summary>
                  <p inert>{video.name}</p>
                </details>
              )}
        </div>
        <div class="actions">
          <Button key="play" class="play" color="primary" aria-label="播放" onClick={play} loading={playing.value}>
            {!playing.value && icon(I.PLAY, 17)}
            <span inert>播放</span>
          </Button>
          {videos.length > 1 && (
            <Button
              variant="soft"
              disabled={playing.value}
              aria-label={choose}
              onClick={() => {
                view.value = 'videos'
                focus('.videos button[aria-pressed="true"]')
              }}
            >
              <span inert>{choose}</span>
            </Button>
          )}
        </div>
      </div>
    )
  }

  function prompt(resource: string) {
    const state = result.value
    const kind = state.kind
    const pending = sending.value
    const hints: Partial<Record<State['kind'], string>> = {
      loading: '正在查下载记录…',
      more: '最近没查到下载记录',
      empty: '未找到下载记录',
      timeout: '查询超时',
      unknown: '暂时查不到下载记录',
      missing: '曾下载 · 未找到文件',
      failed: '下载失败',
      unsupported: '暂无法查询此类链接',
    }
    const hint = pending ? destination.value ? `保存到「${destination.value}」` : '正在确认保存位置…' : hints[kind]
    const retry = kind === 'more' ? '继续查询' : kind === 'missing' ? '重新检查' : ['timeout', 'unknown'].includes(kind) ? '重试' : ''
    return (
      <div key="download">
        <div class="download-core">
          <h1 aria-label={resource}><span inert>{resource}</span></h1>
          {inferred && link.value === raw && <p>可能不是磁力链接，请核对</p>}
          <div class="record" role="status" aria-label={hint}>
            {!pending && kind === 'loading' && <span class="spinner">{icon(I.RESTART)}</span>}
            <span inert>{hint}</span>
            {!pending && retry && <Button variant="ghost" aria-label={retry} onClick={() => state.kind === 'more' ? query(page + 1, state) : query()}><span inert>{retry}</span></Button>}
          </div>
        </div>
        <div class="actions">
          <Button key="download" color="primary" aria-label={pending ? '提交中' : '一键下载'} disabled={pending} onClick={() => download(false)}>
            {pending
              ? (
                  <>
                    <span class="spinner">{icon(I.RESTART)}</span>
                    <span inert>提交中…</span>
                  </>
                )
              : (
                  <>
                    {icon(I.DOWNLOAD, 17)}
                    <span inert>一键下载</span>
                  </>
                )}
          </Button>
          <Button variant="soft" aria-label="选择位置下载" disabled={pending} onClick={() => download(true)}><span inert>选择位置下载</span></Button>
        </div>
      </div>
    )
  }

  function main() {
    const state = result.value
    const kind = state.kind
    const resource = magnet ? new URLSearchParams(link.value.slice(8)).get('dn')?.trim() || '磁力链接' : '电驴链接'
    if (sending.value || downloadable.has(kind))
      return prompt(resource)
    if (state.kind === 'ready' && state.videos?.length)
      return videoPanel(state)
    const refresh = () => query()
    const refreshButton = action('刷新进度', refresh, I.RESTART)
    const folder = 'folder' in state && state.folder
    const openFolder = folder ? action('打开文件夹', () => verifySelection(state, folder), I.OPEN_FOLDER) : refreshButton
    function info(title: string, hint: string, button?: ReturnType<typeof action>) {
      return (
        <div key={kind}>
          <div class="core" role="status" aria-label={`${title} ${hint}`}>
            <h1 inert>{title}</h1>
            {hint && (
              <p inert>
                {kind === 'queued' && icon(I.CHECK, 18)}
                {hint}
              </p>
            )}
          </div>
          {button && <div class="actions">{button}</div>}
        </div>
      )
    }
    switch (state.kind) {
      case 'checking': return info('正在核对下载记录…', '')
      case 'history': return info(resource, '最近没查到这条任务，请继续核对下载记录。', action('继续查询', () => query(page + 1, state.prior)))
      case 'searching': return info(state.name || resource, '正在寻找资源', refreshButton)
      case 'waiting':
      case 'queued': return info(resource, destination.value ? `已加入下载，保存到「${destination.value}」` : '已加入下载', refreshButton)
      case 'exists': return info(resource, '任务已存在，无需重复提交', refreshButton)
      case 'uncertain': return info('暂时无法确认', '请检查下载记录，避免重复提交。', action('重新检查', refresh))
      case 'busy': {
        const title = state.name || resource
        const progress = state.progress
        const status = destination.value ? `下载中 · ${destination.value}` : '下载中'
        return (
          <div key="busy">
            <div class="core" role="status" aria-label={`${title} ${status} ${progress === undefined ? '' : `${progress}%`}`}>
              <h1 inert>{title}</h1>
              <div inert class="progress-line">
                <span>{status}</span>
                {progress !== undefined && (
                  <span>
                    {progress}
                    %
                  </span>
                )}
              </div>
              {progress !== undefined && <progress inert max="100" value={progress} />}
            </div>
            <div class="actions">{refreshButton}</div>
          </div>
        )
      }
      case 'folder': return info('下载任务已完成', '请打开保存文件夹查找视频。', openFolder)
      case 'none': return info('已下载', '无可播放视频', openFolder)
      case 'partial': return info('部分转存', '仅部分文件保存成功。', openFolder)
      case 'saving': return info(resource, '正在转存', refreshButton)
      case 'invalid': return info('链接有误', '请检查磁力链接后再试。', action('编辑链接', edit, I.RENAME))
      case 'expired': return info('无法播放', '所选视频可能已移动或失效。', action('重新检查', refresh))
      case 'account':
      case 'login':
      case 'verify': {
        const reason = state.kind
        const title = reason === 'account' ? '账号已切换' : reason === 'login' ? '登录后查看下载状态' : '请在 115 完成验证'
        const actions = (
          <>
            {reason !== 'account' && action(reason === 'login' ? '登录 115' : '前往 115', () => open('https://115.com/'))}
            {action(reason === 'account' ? '重新查询' : '已完成，重试', () => {
              if (reason !== 'account')
                magnetBudget.resumeAfterConfirmation(reason)
              account = undefined
              destination.value = ''
              matched = false
              void query()
            })}
          </>
        )
        return info(title, '', actions)
      }
    }
  }

  const component = defineComponent({
    setup() {
      const reducedMotion = useReducedMotion()
      onBeforeUnmount(stop)
      return () => {
        const back = view.value !== 'home'
        return (
          <div ref={root} class={['surface', reducedMotion.value && 'reduce-motion']} hidden={choosing.value}>
            <header>
              {back
                ? (
                    <Button variant="ghost" class="back" onClick={home}>
                      {icon(I.LEFT, 15)}
                      返回
                    </Button>
                  )
                : <span class="brand" innerHTML={wordmark.replace(/<style>[\s\S]*?<\/style>/, '')} />}
              {!back && draft.value === undefined && !sending.value && (
                <Button
                  class="more"
                  variant="ghost"
                  disabled={playing.value}
                  onClick={() => {
                    view.value = 'menu'
                    focus('.menu-list button')
                  }}
                >
                  更多
                  {icon(I.EXPAND, 15)}
                </Button>
              )}
              <Button variant="ghost" aria-label="关闭悬浮板" onClick={close}>{icon(I.CLOSE, 22)}</Button>
            </header>
            {draft.value !== undefined ? editor(draft.value) : view.value === 'menu' ? menu() : main()}
          </div>
        )
      }
    },
  })
  return {
    component,
    escape,
    choosing: () => choosing.value,
    pending: () => (result.value.kind === 'loading' || result.value.kind === 'checking' || sending.value) && link.value === raw && draft.value === undefined,
    start() {
      if (magnet) {
        void query()
        if (result.value.kind === 'invalid')
          edit()
      }
    },
  }
}
