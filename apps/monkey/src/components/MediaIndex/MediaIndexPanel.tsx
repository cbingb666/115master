import type { ScopeStatus, Status } from '@115master/media-index'
import type { MovieSourceId } from '@115master/movie-source'
import type { ActionMenuGroup } from '@115master/ui'
import type { PropType } from 'vue'
import type { MediaIndexConsentOptions, MediaIndexLogItem } from '@/mediaIndex'
import { ActionMenu, Button } from '@115master/ui'
import { computed, defineComponent, reactive, ref } from 'vue'
import { I, Icon } from '@/icons'
import { getAvailableOnlineProviders } from '@/mediaIndex'
import { actionIcon } from '@/utils/action'

function formatClockTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function runModeLabel(run: Status): string {
  if (run.mode === 'full')
    return run.refresh === 'force' ? '全量重新刮削' : '首次全盘索引'
  if (run.mode === 'delta')
    return '手动增量'
  if (run.mode === 'retry')
    return '重试失败项'
  if (run.origin === 'offline')
    return '离线增量'
  return '定向更新'
}

export default defineComponent({
  name: 'MediaIndexPanel',
  props: {
    status: {
      type: Object as PropType<ScopeStatus | null>,
      default: null,
    },
    sidebarLabel: {
      type: String,
      required: true,
    },
    sidebarTone: {
      type: String,
      required: true,
    },
    logs: {
      type: Array as PropType<readonly MediaIndexLogItem[]>,
      default: () => [],
    },
    onEnable: {
      type: Function as PropType<(consent: MediaIndexConsentOptions) => Promise<void> | void>,
      required: true,
    },
    onUpdateConsent: {
      type: Function as PropType<(consent: MediaIndexConsentOptions) => Promise<void> | void>,
      required: true,
    },
    onPause: {
      type: Function as PropType<() => Promise<void> | void>,
      required: true,
    },
    onResume: {
      type: Function as PropType<() => Promise<void> | void>,
      required: true,
    },
    onDelta: {
      type: Function as PropType<() => Promise<void> | void>,
      required: true,
    },
    onFullForce: {
      type: Function as PropType<() => Promise<void> | void>,
      required: true,
    },
    onRetryFailed: {
      type: Function as PropType<() => Promise<void> | void>,
      required: true,
    },
    onStopActive: {
      type: Function as PropType<() => Promise<void> | void>,
      required: true,
    },
    onCancelQueued: {
      type: Function as PropType<(requestId: string) => Promise<void> | void>,
      required: true,
    },
    onClearLocal: {
      type: Function as PropType<() => Promise<void> | void>,
      required: true,
    },
    onClose: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  setup(props) {
    const showDetails = ref(false)
    const showForceConfirm = ref(false)
    const showConsentEditor = ref(false)
    const showClearConfirm = ref(false)
    const busyAction = ref(false)
    const moreMenu = ref<{ x: number, y: number } | undefined>()

    const availableProviders = computed(() => getAvailableOnlineProviders())

    /** 默认拒绝所有未明确勾选的用途（不自动继承浏览偏好）。 */
    const consentForm = reactive<{
      driveIndex: boolean
      localNfo: boolean
      localImage: boolean
      online: Record<string, { batchPersist: boolean, image: boolean }>
    }>({
      driveIndex: false,
      localNfo: false,
      localImage: false,
      online: {},
    })

    function ensureProviderForm(id: MovieSourceId) {
      if (!consentForm.online[id])
        consentForm.online[id] = { batchPersist: false, image: false }
      return consentForm.online[id]!
    }

    function buildConsentPayload(): MediaIndexConsentOptions {
      const onlineSources = availableProviders.value.map((provider, idx) => {
        const entry = ensureProviderForm(provider.id)
        return {
          provider: provider.id,
          batch: entry.batchPersist,
          persist: entry.batchPersist,
          image: entry.batchPersist && entry.image,
          order: idx + 2,
        }
      })
      return {
        localNfo: consentForm.localNfo,
        localImage: consentForm.localNfo && consentForm.localImage,
        onlineSources,
      }
    }

    const authorizedOnlineLabels = computed(() => {
      return availableProviders.value
        .filter(p => ensureProviderForm(p.id).batchPersist)
        .map(p => p.id)
    })

    async function runGuarded(fn: () => Promise<void> | void) {
      if (busyAction.value)
        return
      busyAction.value = true
      try {
        await fn()
      }
      finally {
        busyAction.value = false
      }
    }

    const displayRun = computed(() => props.status?.active ?? props.status?.latest ?? null)
    const isPaused = computed(() => Boolean(props.status?.userPaused))
    const isPausing = computed(() => Boolean(props.status?.pausing))

    const moreActions = computed<ActionMenuGroup[]>(() => {
      const group: ActionMenuGroup[number][] = []
      if (props.status?.active) {
        group.push({
          id: 'stop',
          label: '停止本轮',
          leading: actionIcon(I.CLOSE),
          tone: 'destructive',
          onSelect: () => {
            void runGuarded(() => props.onStopActive())
          },
        })
      }
      group.push({
        id: 'consent',
        label: '来源与保存授权',
        leading: actionIcon(I.SETTINGS),
        onSelect: () => {
          showConsentEditor.value = !showConsentEditor.value
        },
      })
      group.push({
        id: 'clear',
        label: '清除本机索引',
        leading: actionIcon(I.DELETE),
        tone: 'destructive',
        onSelect: () => {
          showClearConfirm.value = true
        },
      })
      return [group]
    })

    function openMoreMenu(event: MouseEvent) {
      const target = event.currentTarget as HTMLElement
      const rect = target.getBoundingClientRect()
      moreMenu.value = { x: rect.right, y: rect.bottom + 4 }
    }

    function renderConsentSection(isInitial: boolean) {
      return (
        <div class="bg-base-200/70 border-base-content/10 flex flex-col gap-3 rounded-xl border p-3.5 text-sm">
          <div class="flex flex-col gap-1">
            <h3 class="text-base-content font-medium">
              {isInitial ? '启用全盘影片索引与刮削' : '调整来源与保存授权'}
            </h3>
            <p class="ui-text-muted text-xs leading-relaxed">
              仅扫描普通文件区视频并在本机按账号隔离保存，不写网盘、不改个人数据、不计算视频哈希。外部来源默认关闭，须逐项确认批量查询与保存许可。
            </p>
          </div>

          {isInitial && (
            <label class="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                class="checkbox checkbox-sm checkbox-primary mt-0.5"
                checked={consentForm.driveIndex}
                onChange={e => consentForm.driveIndex = (e.target as HTMLInputElement).checked}
              />
              <span class="text-xs leading-relaxed">
                允许索引当前账号普通文件区视频列表，并在本机持久化保存索引结果
              </span>
            </label>
          )}

          <div class="border-base-content/10 flex flex-col gap-2 border-t pt-2.5">
            <label class="flex cursor-pointer items-center gap-2.5">
              <input
                type="checkbox"
                class="checkbox checkbox-sm checkbox-primary"
                checked={consentForm.localNfo}
                onChange={e => consentForm.localNfo = (e.target as HTMLInputElement).checked}
              />
              <span class="text-xs">允许读取同目录本地 NFO 并保存解析事实（单文件限 2 MiB）</span>
            </label>
            <label class="flex cursor-pointer items-center gap-2.5 pl-6">
              <input
                type="checkbox"
                class="checkbox checkbox-sm checkbox-primary"
                disabled={!consentForm.localNfo}
                checked={consentForm.localNfo && consentForm.localImage}
                onChange={e => consentForm.localImage = (e.target as HTMLInputElement).checked}
              />
              <span class="ui-text-muted text-xs">允许按需加载同目录本地配图</span>
            </label>
          </div>

          {availableProviders.value.length > 0 && (
            <div class="border-base-content/10 flex flex-col gap-2 border-t pt-2.5">
              <div class="ui-text-muted text-xs font-medium">外部影片来源（仅发送批准编号 / 标题年份，禁传路径与凭据）</div>
              {availableProviders.value.map((provider) => {
                const state = ensureProviderForm(provider.id)
                return (
                  <div key={provider.id} class="bg-base-100/70 flex flex-col gap-1.5 rounded-lg p-2">
                    <label class="flex cursor-pointer items-center justify-between gap-2">
                      <span class="flex items-center gap-2 text-xs font-medium">
                        <input
                          type="checkbox"
                          class="checkbox checkbox-sm checkbox-primary"
                          checked={state.batchPersist}
                          onChange={(e) => {
                            state.batchPersist = (e.target as HTMLInputElement).checked
                            if (!state.batchPersist)
                              state.image = false
                          }}
                        />
                        <span>{provider.id}</span>
                      </span>
                      <span class="ui-text-muted text-[11px]">批量查询与本机保存</span>
                    </label>
                    {state.batchPersist && (
                      <label class="flex cursor-pointer items-center gap-2 pl-6">
                        <input
                          type="checkbox"
                          class="checkbox checkbox-xs checkbox-primary"
                          checked={state.image}
                          onChange={e => state.image = (e.target as HTMLInputElement).checked}
                        />
                        <span class="ui-text-muted text-[11px]">允许按需加载该来源图片</span>
                      </label>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          <div class="flex items-center justify-end gap-2 pt-1">
            {!isInitial && (
              <Button variant="ghost" size="sm" onClick={() => showConsentEditor.value = false}>
                取消
              </Button>
            )}
            <Button
              color="primary"
              variant="solid"
              size="sm"
              disabled={(isInitial && !consentForm.driveIndex) || busyAction.value}
              onClick={() => void runGuarded(async () => {
                const payload = buildConsentPayload()
                if (isInitial) {
                  await props.onEnable(payload)
                }
                else {
                  await props.onUpdateConsent(payload)
                  showConsentEditor.value = false
                }
              })}
            >
              {isInitial ? '确认并启用影片刮削' : '保存授权'}
            </Button>
          </div>
        </div>
      )
    }

    return () => {
      const s = props.status
      const run = displayRun.value
      const dotClass = props.sidebarTone === 'error'
        ? 'bg-error'
        : props.sidebarTone === 'warning'
          ? 'bg-warning'
          : props.sidebarTone === 'active'
            ? 'bg-primary animate-pulse'
            : props.sidebarTone === 'done'
              ? 'bg-success'
              : 'bg-base-content/40'

      return (
        <div class="flex h-full flex-col">
          {/* 顶栏 */}
          <div class="border-base-content/10 flex flex-none items-center justify-between gap-2 border-b px-4 py-3.5">
            <div class="flex min-w-0 items-center gap-2">
              <h2 class="text-base-content truncate text-base font-semibold">影片刮削</h2>
            </div>
            <div class="flex flex-none items-center gap-1">
              {s?.enabled && (
                <Button
                  variant="ghost"
                  size="xs"
                  shape="circle"
                  aria-label="更多刮削操作"
                  aria-haspopup="menu"
                  onClick={openMoreMenu}
                >
                  <Icon name={I.MORE} size="sm" aria-hidden="true" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="xs"
                shape="circle"
                aria-label="关闭影片刮削面板"
                onClick={props.onClose}
              >
                <Icon name={I.CLOSE} size="sm" aria-hidden="true" />
              </Button>
            </div>
          </div>

          {/* 主体滚动区 */}
          <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
            {/* 状态摘要行 */}
            <div class="flex items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2 text-sm font-medium" role="status" aria-live="polite">
                <span class={['size-2 shrink-0 rounded-full', dotClass]} aria-hidden="true" />
                <span class="truncate">{props.sidebarLabel}</span>
              </div>
              {run && s?.enabled && (
                <span class="ui-text-muted shrink-0 text-xs">
                  {s.active ? `本轮 · ${runModeLabel(run)}` : `最近 · ${runModeLabel(run)}`}
                </span>
              )}
            </div>

            {s?.pauseSaveFailed && (
              <div class="bg-warning/10 text-warning border-warning/30 rounded-lg border px-3 py-2 text-xs">
                暂停状态未保存，本次会话将维持后台停派。
              </div>
            )}

            {!s?.enabled
              ? renderConsentSection(true)
              : (
                  <>
                    {showConsentEditor.value && renderConsentSection(false)}

                    {/* 暂停说明与前台按需刮削指示 */}
                    {isPaused.value && (
                      <div class="bg-base-200/80 border-base-content/10 flex flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs">
                        <p class="text-base-content/90 leading-relaxed">
                          浏览时仍会优先刮削正在查看和即将显示的文件，完成后自动更新。
                        </p>
                        <div class="ui-text-muted flex flex-wrap items-center gap-x-4 gap-y-1">
                          <span>
                            后台待处理
                            {' '}
                            <strong class="text-base-content">{s.pauseAdded}</strong>
                            {' '}
                            项
                          </span>
                          {s.foregroundPending > 0 && (
                            <span class="text-primary font-medium">
                              按需刮削中 ·
                              {' '}
                              {s.foregroundPending}
                              {' '}
                              项
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {!isPaused.value && s.foregroundPending > 0 && (
                      <div class="bg-primary/10 text-primary flex items-center justify-between rounded-lg px-3 py-2 text-xs font-medium">
                        <span>
                          按需刮削中 ·
                          {' '}
                          {s.foregroundPending}
                          {' '}
                          项
                        </span>
                      </div>
                    )}

                    {/* 管线 1：文件索引与配套目录 */}
                    <section class="bg-base-200/50 border-base-content/10 flex flex-col gap-2.5 rounded-xl border p-3.5">
                      <div class="flex items-baseline justify-between gap-2 text-xs">
                        <span class="text-base-content font-medium">文件索引</span>
                        <span class="ui-text-muted">
                          {run
                            ? (run.reported !== null
                                ? `筛选已读 ${run.listed.toLocaleString()} / ${run.reported.toLocaleString()}`
                                : `已发现 ${run.discovered.toLocaleString()} 个视频`)
                            : '待命'}
                        </span>
                      </div>
                      {run && run.reported !== null && run.reported > 0 && (
                        <progress
                          class="progress progress-primary h-1.5 w-full"
                          value={Math.min(run.listed, run.reported)}
                          max={run.reported}
                          aria-label="文件索引进度"
                        />
                      )}
                      {run && run.targeted > 0 && (
                        <div class="ui-text-muted text-xs">
                          定向发现
                          {' '}
                          <span class="text-base-content">{run.targeted}</span>
                          {' '}
                          个（独立于全盘筛选分母）
                        </div>
                      )}
                      <div class="border-base-content/10 flex items-baseline justify-between gap-2 border-t pt-2 text-xs">
                        <span class="text-base-content font-medium">配套目录</span>
                        <span class="ui-text-muted">
                          {run
                            ? (run.foldersTotal !== null && run.foldersTotal > 0
                                ? `已核对 ${run.foldersDone} / ${run.foldersTotal} 个`
                                : `已核对 ${run.foldersDone} 个`)
                            : '待命'}
                        </span>
                      </div>
                    </section>

                    {/* 管线 2：影片刮削 */}
                    <section class="bg-base-200/50 border-base-content/10 flex flex-col gap-2.5 rounded-xl border p-3.5">
                      <div class="flex items-baseline justify-between gap-2 text-xs">
                        <span class="text-base-content font-medium">影片刮削</span>
                        <span class="ui-text-muted">
                          {run
                            ? `已处理 ${run.work.processed} / 已接收 ${run.work.accepted}`
                            : `全库已匹配 ${s.statuses.matched}`}
                        </span>
                      </div>

                      {run && (
                        <>
                          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span>
                                已匹配
                                {' '}
                                <strong class="text-base-content">{run.work.matched}</strong>
                              </span>
                              <span>
                                未匹配
                                {' '}
                                <strong class="text-base-content">{run.work.unmatched}</strong>
                              </span>
                              {run.work.ambiguous > 0 && (
                                <span>
                                  歧义
                                  {' '}
                                  <strong class="text-warning">{run.work.ambiguous}</strong>
                                </span>
                              )}
                              <span>
                                失败
                                {' '}
                                <strong class={run.work.failed > 0 ? 'text-error' : 'text-base-content'}>{run.work.failed}</strong>
                              </span>
                            </div>
                            <button
                              type="button"
                              class="text-primary text-xs font-medium hover:underline"
                              onClick={() => showDetails.value = !showDetails.value}
                            >
                              {showDetails.value ? '收起详情' : '查看详情 ›'}
                            </button>
                          </div>
                          {(run.work.running > 0 || run.work.queued > 0 || run.work.waiting > 0) && (
                            <div class="ui-text-muted flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                              <span>
                                正在处理
                                {run.work.running}
                              </span>
                              <span>
                                排队
                                {run.work.queued}
                              </span>
                              {run.work.waiting > 0 && (
                                <span>
                                  等待依赖/冷却
                                  {run.work.waiting}
                                </span>
                              )}
                            </div>
                          )}
                        </>
                      )}

                      {!run && (
                        <div class="flex items-center justify-between text-xs">
                          <span class="ui-text-muted">
                            已匹配
                            {' '}
                            {s.statuses.matched}
                            {' '}
                            · 未匹配
                            {' '}
                            {s.statuses.unmatched}
                            {' '}
                            · 待处理
                            {' '}
                            {s.statuses.pending}
                          </span>
                          <button
                            type="button"
                            class="text-primary text-xs font-medium hover:underline"
                            onClick={() => showDetails.value = !showDetails.value}
                          >
                            {showDetails.value ? '收起详情' : '查看详情 ›'}
                          </button>
                        </div>
                      )}

                      {showDetails.value && (
                        <div class="border-base-content/10 mt-1 flex flex-col gap-2 border-t pt-2.5 text-xs">
                          <div class="ui-text-muted flex flex-wrap gap-x-3 gap-y-1">
                            <span>
                              全库匹配：
                              {s.statuses.matched}
                            </span>
                            <span>
                              未匹配：
                              {s.statuses.unmatched}
                            </span>
                            <span>
                              歧义：
                              {s.statuses.ambiguous}
                            </span>
                            <span>
                              阻塞：
                              {s.statuses.blocked}
                            </span>
                            <span>
                              失败：
                              {s.statuses.failed}
                            </span>
                          </div>
                          <div class="ui-text-muted flex flex-wrap gap-x-3 gap-y-1">
                            <span>
                              疑似：
                              {s.suspect}
                            </span>
                            <span>
                              无权隐藏：
                              {s.hidden}
                            </span>
                            <span>
                              已移出：
                              {s.removed}
                            </span>
                            <span>
                              待确认类型：
                              {s.uncertain}
                            </span>
                          </div>
                          {run?.coverage === 'listed' && (
                            <p class="ui-text-muted">清单已更新，完整覆盖待核对</p>
                          )}
                          {s.queued.length > 0 && (
                            <div class="flex flex-col gap-1.5 pt-1">
                              <div class="text-base-content font-medium">排队中的手动请求</div>
                              {s.queued.map(req => (
                                <div key={req.requestId} class="bg-base-100/80 flex items-center justify-between rounded-lg px-2.5 py-1.5">
                                  <span>
                                    {req.mode === 'full' ? '全量重新刮削' : req.mode === 'delta' ? '增量刮削' : '失败重试'}
                                  </span>
                                  <button
                                    type="button"
                                    class="text-error text-xs hover:underline"
                                    onClick={() => void runGuarded(() => props.onCancelQueued(req.requestId))}
                                  >
                                    取消排队
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                          {(s.statuses.failed > 0 || s.statuses.blocked > 0) && (
                            <div class="pt-1">
                              <Button
                                variant="soft"
                                size="xs"
                                disabled={isPaused.value || busyAction.value}
                                title={isPaused.value ? '请先继续后台' : '仅重试仍有效的失败项'}
                                onClick={() => void runGuarded(() => props.onRetryFailed())}
                              >
                                只重试失败项
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </section>

                    {/* 全量重刮成本确认 */}
                    {showForceConfirm.value && (
                      <div class="bg-warning/10 border-warning/30 flex flex-col gap-2 rounded-xl border p-3 text-xs">
                        <div class="text-base-content font-medium">确认全量重新刮削？</div>
                        <p class="ui-text-muted leading-relaxed">
                          将重新读取全盘视频清单、重读已选本地 NFO，并对以下已获批量查询与保存许可的来源逐一重验：
                          {authorizedOnlineLabels.value.length > 0 ? authorizedOnlineLabels.value.join('、') : '仅本地 NFO'}
                          。刷新期间保留当前仍可用的资料。
                        </p>
                        <div class="flex items-center justify-end gap-2">
                          <Button variant="ghost" size="xs" onClick={() => showForceConfirm.value = false}>
                            取消
                          </Button>
                          <Button
                            color="warning"
                            variant="solid"
                            size="xs"
                            disabled={busyAction.value}
                            onClick={() => void runGuarded(async () => {
                              showForceConfirm.value = false
                              await props.onFullForce()
                            })}
                          >
                            确认发起全量重刮
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* 清库确认 */}
                    {showClearConfirm.value && (
                      <div class="bg-error/10 border-error/30 flex flex-col gap-2 rounded-xl border p-3 text-xs">
                        <div class="text-base-content font-medium">确认清除本机索引？</div>
                        <p class="ui-text-muted leading-relaxed">
                          仅清除当前账号本机保存的索引与刮削结果，不会修改网盘中的任何文件。
                        </p>
                        <div class="flex items-center justify-end gap-2">
                          <Button variant="ghost" size="xs" onClick={() => showClearConfirm.value = false}>
                            取消
                          </Button>
                          <Button
                            color="error"
                            variant="solid"
                            size="xs"
                            disabled={busyAction.value}
                            onClick={() => void runGuarded(async () => {
                              showClearConfirm.value = false
                              await props.onClearLocal()
                            })}
                          >
                            确认清除
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* 最近更新 */}
                    <section class="flex flex-col gap-2">
                      <h3 class="ui-text-muted text-xs font-medium">最近更新</h3>
                      {props.logs.length > 0
                        ? (
                            <ul class="flex flex-col gap-1.5 text-xs">
                              {props.logs.slice(0, 6).map(item => (
                                <li key={item.id} class="flex items-baseline gap-3">
                                  <span class="ui-text-muted w-10 shrink-0 tabular-nums">{formatClockTime(item.at)}</span>
                                  <span class="text-base-content/90 min-w-0 flex-1">{item.text}</span>
                                </li>
                              ))}
                            </ul>
                          )
                        : (
                            <p class="ui-text-muted text-xs">
                              {s.latest?.outcome === 'noChanges' ? '未发现需要更新的影片' : '暂无最近更新'}
                            </p>
                          )}
                    </section>
                  </>
                )}
          </div>

          {/* 底部主操作栏 */}
          {s?.enabled && (
            <div class="border-base-content/10 flex flex-none flex-wrap items-center gap-2 border-t px-4 py-3">
              <Button
                variant={isPaused.value ? 'solid' : 'soft'}
                color={isPaused.value ? 'primary' : 'neutral'}
                size="sm"
                class="flex-1"
                disabled={isPausing.value || busyAction.value}
                onClick={() => void runGuarded(() => (isPaused.value ? props.onResume() : props.onPause()))}
              >
                {isPaused.value ? '继续后台' : '暂停后台'}
              </Button>
              <Button
                variant="soft"
                size="sm"
                disabled={isPaused.value || busyAction.value}
                title={isPaused.value ? '请先继续后台' : '检查全盘变化与仅配套变动'}
                onClick={() => void runGuarded(() => props.onDelta())}
              >
                增量刮削
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={isPaused.value || busyAction.value}
                title={isPaused.value ? '请先继续后台' : '重读清单并强刷已授权来源'}
                onClick={() => showForceConfirm.value = true}
              >
                全量重新刮削…
              </Button>
            </div>
          )}

          <ActionMenu
            aria-label="更多影片刮削操作"
            groups={moreActions.value}
            open={moreMenu.value !== undefined}
            position={moreMenu.value ?? { x: 0, y: 0 }}
            onUpdate:open={(open) => {
              if (!open)
                moreMenu.value = undefined
            }}
          />
        </div>
      )
    }
  },
})
