import type { ToastHandle } from '@115master/ui'
import type { Lookup } from './lookup'
import type { PanelHooks } from './panel'
import type { MagnetTheme } from './theme'
import type { IconValue } from '@/icons'
import { GM_openInTab, GM_setClipboard } from '$'
import { Button } from '@115master/ui'
import { defineComponent, nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import wordmark from '@/assets/logo-wordmark.svg?raw'
import { MASTER_BASE_URL } from '@/constants'
import { I, Icon } from '@/icons'
import { parseMagnet } from './candidate'
import { showReceipt, toast, trackStaticToast } from './feedback'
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

function bytes(size: number) {
  if (size >= 1e9)
    return `${(size / 1e9).toFixed(2)} GB`
  if (size >= 1e6)
    return `${Math.round(size / 1e6)} MB`
  return `${Math.ceil(size / 1e3)} KB`
}

function icon(name: IconValue, size = 16) {
  return <Icon name={name} aria-hidden="true" size="custom" style={{ width: `${size}px`, height: `${size}px` }} />
}

function message(result: Lookup, page: number): [IconValue, string, string, string, string?] {
  switch (result.kind) {
    case 'loading': return [I.RESTART, '正在查询', '查找云下载记录', `正在查看第 ${page} 页。`]
    case 'more': return [I.SEARCH, `已查 ${page} 页`, '本页未找到下载记录', '还有记录可以查询。', '继续查询']
    case 'empty': return [I.SEARCH, '查询完成', '未找到下载记录', '记录可能已清空，仍可发起云下载。']
    case 'busy': return [I.DOWNLOAD, '下载中', result.progress === undefined ? '任务正在下载' : `已完成 ${result.progress}%`, '', '刷新']
    case 'saving': return [I.HISTORY, '正在转存', '文件正在保存', '保存完成后即可查找视频。', '刷新']
    case 'partial': return [I.FILE_INFO, '部分转存', '仅部分文件保存成功', '', result.folder ? '查看目录' : '重新检查']
    case 'folder': return [I.OPEN_FOLDER, '任务已完成', '未确认对应视频', '请在保存目录中手动查看。', '查看目录']
    case 'none': return [I.CHECK, '已下载', '无可播放视频', '可以查看已保存的文件。', '查看目录']
    case 'missing': return [I.STATUS_ERROR, '曾下载', '未找到文件', '文件可能已移动或删除。', '重新检查']
    case 'expired': return [I.STATUS_ERROR, '无法播放', '请重新检查文件', '所选视频可能已移动或失效。', '重新检查']
    case 'failed': return [I.STATUS_ERROR, '下载失败', '任务未完成', '可重新发起云下载。']
    case 'account': return [I.FILE_INFO, '账号已切换', '请重新查询', '将按当前账号重新检查。', '重试']
    case 'login': return [I.FILE_INFO, '未登录', '请先登录 115', '登录后再查询下载记录。', '已登录，重试']
    case 'verify': return [I.FILE_INFO, '需要验证', '请在 115 完成验证', '验证后再查询下载记录。', '已验证，重试']
    case 'invalid': return [I.STATUS_ERROR, '识别有误', '请检查磁力链接', '修正后即可查找对应视频。', '修改']
    case 'unsupported': return [I.FILE_INFO, '磁力链接', '暂无法查询此类链接', '可以直接发起云下载。']
    default: return [I.STATUS_ERROR, result.kind === 'timeout' ? '查询超时' : '查询不完整', '暂时无法确认', '请稍后重试。', '重试']
  }
}

export function createPanelContent({ raw, inferred, current, close, theme, hooks }: Options) {
  const magnet = /^magnet:/i.test(raw)
  const link = ref(raw)
  const draft = ref<string>()
  const field = ref<{ focus: (select?: boolean) => void }>()
  const result = shallowRef<Lookup>({ kind: magnet ? 'loading' : 'unsupported' })
  const selected = ref(0)
  const expanded = ref(false)
  const copying = ref(false)
  const copied = ref(false)
  const playing = ref(false)
  const blocked = ref(false)
  const ready = ref(false)
  const page = ref(1)
  const summary = ref<HTMLButtonElement>()
  const switcher = ref<HTMLButtonElement>()
  let controller: AbortController | undefined
  let previous: Lookup | undefined

  function stop() {
    controller?.abort()
    playing.value = false
    expanded.value = false
  }

  async function query(number = 1, prior?: Lookup) {
    stop()
    page.value = number
    previous = prior
    selected.value = 0
    const parsed = parseMagnet(link.value)
    if (!parsed.btih) {
      result.value = { kind: parsed.error ? 'invalid' : 'unsupported' }
      return
    }
    result.value = { kind: 'loading' }
    controller = new AbortController()
    const { signal } = controller
    const next = await lookup(parsed.btih, number, signal, prior)
    if (!signal.aborted && current())
      result.value = next
  }

  function edit() {
    stop()
    blocked.value = false
    ready.value = false
    copying.value = false
    draft.value = link.value
  }
  async function verifySelection(state: Lookup, folder?: string) {
    stop()
    result.value = { kind: 'loading' }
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
    copying.value = false
    if (result.value.kind === 'loading')
      void query(page.value, previous)
    else if (result.value.uid)
      void verifySelection(result.value)
    void nextTick(() => summary.value?.focus({ preventScroll: true }))
  }
  function apply() {
    if (!ready.value || blocked.value || draft.value === undefined || !current())
      return
    const parsed = parseMagnet(draft.value)
    if (!parsed.value || parsed.value === link.value)
      return
    link.value = parsed.value
    copied.value = false
    draft.value = undefined
    void query()
    void nextTick(() => summary.value?.focus({ preventScroll: true }))
  }
  function escape() {
    if (draft.value !== undefined || copying.value) {
      cancel()
    }
    else if (expanded.value) {
      expanded.value = false
      switcher.value?.focus({ preventScroll: true })
    }
    else {
      return false
    }
    return true
  }
  function open(url: string) {
    try {
      GM_openInTab(url, { active: true })
      close()
    }
    catch {
      result.value = { kind: 'unknown' }
    }
  }
  async function play() {
    const { videos, uid } = result.value
    const video = videos?.[selected.value]
    if (!video || !uid || playing.value || draft.value !== undefined)
      return
    stop()
    playing.value = true
    controller = new AbortController()
    const { signal } = controller
    const verified = await recheck(video, uid, signal)
    if (!current() || signal.aborted)
      return
    playing.value = false
    if (verified.kind === 'ready')
      open(`${MASTER_BASE_URL}/#/video/${video.pick}`)
    else
      result.value = verified
  }

  function secondary() {
    const state = result.value
    if (state.kind === 'more') {
      void query(page.value + 1, state)
    }
    else if (state.kind === 'invalid') {
      edit()
    }
    else if (state.folder) {
      void verifySelection(state, state.folder)
    }
    else if (state.kind === 'login' || state.kind === 'verify') {
      magnetBudget.resumeAfterConfirmation(state.kind)
      void query()
    }
    else {
      void query()
    }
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
      if (current() && draft.value === undefined) {
        copying.value = true
        trackStaticToast(toast(theme).warning('请按 Ctrl+C 或 ⌘C 复制'))
      }
    }
  }

  function downloadDisabled(kind: Lookup['kind']) {
    return playing.value || ['loading', 'invalid', 'account', 'login', 'verify'].includes(kind)
  }

  async function download(choose: boolean) {
    const { kind, uid } = result.value
    if (draft.value !== undefined || downloadDisabled(kind))
      return
    if (['ready', 'busy', 'saving', 'none', 'folder', 'partial'].includes(kind)) {
      trackStaticToast(toast(theme).info('已存在该任务，未重复提交'))
      return
    }
    const value = link.value
    close()
    if (choose) {
      if (hooks.onChooseLocation)
        return hooks.onChooseLocation(value)
      try {
        const { openMagnetDialog } = await import('./dialog')
        openMagnetDialog(value, { theme, uid, onFault: hooks.onFault })
      }
      catch (error) {
        hooks.onFault?.(error, false)
        trackStaticToast(toast(theme).error('无法打开目录，请重试'))
      }
      return
    }
    let progress: ToastHandle | undefined
    try {
      progress = toast(theme).loading('正在提交…', { duration: 0, closable: false })
    }
    catch {}
    const receipt = await magnetService.quickDownload(value, uid).catch(() => 'unknown' as const)
    try {
      showReceipt(receipt, progress)
    }
    catch {}
  }

  function editor(value: string) {
    const parsed = parseMagnet(value)
    const changed = value !== link.value
    return (
      <div class="editor">
        <div class="editing">
          <strong>编辑磁力链接</strong>
          <Button
            class={changed ? 'paste changed' : 'paste'}
            variant="soft"
            size="sm"
            onClick={() => {
              field.value?.focus(true)
              trackStaticToast(toast(theme).info('已选中原链接，请使用系统粘贴操作'))
            }}
          >
            {icon(I.PASTE)}
            粘贴链接
          </Button>
          {changed && (
            <Button
              class="undo"
              size="sm"
              variant="ghost"
              onClick={() => {
                draft.value = link.value
                void nextTick(() => field.value?.focus())
              }}
            >
              {icon(I.KEY_ENTER)}
              撤销修改
            </Button>
          )}
        </div>
        <PrivateField
          ref={field}
          label="编辑磁力链接"
          value={value}
          invalid={!!parsed.error}
          onChange={(text: string) => { draft.value = text }}
          onApply={apply}
          onCancel={cancel}
          onReady={() => { ready.value = true }}
          onBlocked={() => { blocked.value = true }}
        />
        <div class={['helper', parsed.error && 'bad']} role="status">
          {parsed.error && icon(I.STATUS_ERROR, 14)}
          {blocked.value ? '本站限制了安全输入，请在 115 内编辑链接。' : parsed.error || (changed ? '应用后将从第一页重新查询。' : '修改仅对本次打开生效。')}
        </div>
        <div class="edit-actions">
          <Button variant="ghost" onClick={cancel}>取消</Button>
          <Button color="primary" disabled={!ready.value || blocked.value || !parsed.value || parsed.value === link.value} onClick={apply}>应用并查询</Button>
        </div>
      </div>
    )
  }

  // closed shadow 隔离 DOM，但浏览器的 window.find 仍能搜索普通文本。
  /** 敏感文字不参与页面查找，交互和无障碍名称留在父控件。 */
  function hero(state: Lookup) {
    const videos = state.videos ?? []
    const video = videos[selected.value]
    if (!video) {
      const [glyph, label, title, hint, action] = message(state, page.value)
      return (
        <div class="magnet-result" role="status" aria-label={`${label} ${title} ${hint}`}>
          <div inert>
            <div class={['magnet-status', `is-${state.kind}`]}>
              {icon(glyph, 18)}
              {label}
            </div>
            <div class="message">{title}</div>
            {state.progress === undefined
              ? <div class="hint">{hint}</div>
              : <progress aria-label="下载进度" value={state.progress} max="100" />}
          </div>
          {action && <Button variant="soft" aria-label={action} onClick={secondary}><span inert>{action}</span></Button>}
        </div>
      )
    }
    const many = videos.length > 1
    const extension = /\.[a-z0-9]{1,8}$/i.exec(video.name)?.[0] ?? ''
    const episode = video.name.length > 30 && /第\d{1,5}集/.exec(video.name)?.[0]
    const suffix = episode ? `…${episode}${extension}` : extension
    const title = episode ? video.name.split('.')[0] : video.name.slice(0, video.name.length - suffix.length)
    return (
      <>
        <div class="magnet-result" aria-live="polite">
          <div>
            <div role="status" aria-label="已下载">
              <div inert class="magnet-status is-ready">
                {icon(I.CHECK, 18)}
                已下载
              </div>
            </div>
            <button
              aria-label={`${many ? '切换视频，当前为' : ''}${video.name} ${bytes(video.size)}`}
              ref={switcher}
              class="magnet-file"
              disabled={!many || playing.value}
              aria-expanded={many && expanded.value}
              onClick={() => {
                expanded.value = !expanded.value
                if (expanded.value) {
                  void nextTick(() => {
                    const row = switcher.value?.closest('.surface')?.querySelector<HTMLElement>('.videos button[aria-pressed="true"]')
                    row?.focus({ preventScroll: true })
                    row?.scrollIntoView?.({ block: 'nearest' })
                  })
                }
              }}
            >
              <span inert class="filename" title={video.name}>
                <span>{title}</span>
                {suffix}
              </span>
              <span inert class="magnet-size">
                {bytes(video.size)}
                {many && (
                  <span>
                    切换视频 (
                    {videos.length}
                    )
                    {icon(I.EXPAND, 15)}
                  </span>
                )}
              </span>
            </button>
          </div>
          <Button aria-label="播放" class="play" color="primary" onClick={play} loading={playing.value}>
            {!playing.value && icon(I.PLAY)}
            <span inert>播放</span>
          </Button>
        </div>
        {expanded.value && (
          <div class="videos" role="group" aria-label="选择视频">
            {videos.map((item, index) => (
              <button
                aria-label={`${item.name} ${bytes(item.size)}${index === 0 ? ' 最大' : ''}`}
                key={item.id}
                aria-pressed={selected.value === index}
                onClick={() => {
                  selected.value = index
                  expanded.value = false
                  switcher.value?.focus({ preventScroll: true })
                }}
              >
                <span>{selected.value === index && icon(I.APPLY)}</span>
                <span inert>
                  {item.name}
                  {index === 0 && <small>最大</small>}
                </span>
                <span inert>{bytes(item.size)}</span>
              </button>
            ))}
          </div>
        )}
      </>
    )
  }

  function main() {
    const state = result.value
    const disabled = downloadDisabled(state.kind)
    const primary = ['empty', 'failed', 'unsupported'].includes(state.kind)
    const digest = parseMagnet(link.value).digest ?? link.value.slice(20)
    return (
      <>
        {magnet && hero(state)}
        {inferred && link.value === raw && <p>可能不是磁力链接，请核对</p>}
        {magnet
          ? (
              <button ref={summary} class="source" onClick={edit} aria-label="编辑磁力链接">
                {icon(I.LINK_OUTLINE, 19)}
                磁力链接
                <code inert>
                  {digest.slice(0, 8)}
                  …
                  {digest.slice(-8)}
                </code>
                {icon(I.RENAME, 17)}
                编辑
              </button>
            )
          : <code class="ed2k">{raw}</code>}
        {copying.value && <PrivateField readonly label="手动复制链接" value={link.value} onCancel={cancel} />}
        <div class="actions">
          <Button color={primary ? 'primary' : 'default'} variant={primary ? 'solid' : 'soft'} disabled={disabled} onClick={() => download(false)}>一键下载</Button>
          <Button variant="soft" disabled={disabled} onClick={() => download(true)}>选择位置下载</Button>
          <Button variant="ghost" onClick={copy}>
            {icon(I.COPY)}
            {copied.value ? '已复制' : '复制链接'}
          </Button>
          <Button
            variant="ghost"
            disabled={state.kind === 'invalid'}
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
            {icon(I.EXTERNAL_LINK, 17)}
            用默认应用打开
          </Button>
        </div>
      </>
    )
  }
  const component = defineComponent({
    setup() {
      onBeforeUnmount(stop)
      return () => (
        <div class="surface">
          <header>
            <span class="brand" innerHTML={wordmark.replace(/<style>[\s\S]*?<\/style>/, '')} />
            <Button variant="ghost" aria-label="关闭悬浮板" onClick={close}>{icon(I.CLOSE, 22)}</Button>
          </header>
          {draft.value === undefined ? main() : editor(draft.value)}
        </div>
      )
    },
  })
  return {
    component,
    escape,
    pending: () => result.value.kind === 'loading' && link.value === raw && draft.value === undefined,
    start() {
      if (magnet) {
        void query()
        if (result.value.kind === 'invalid')
          edit()
      }
    },
  }
}
