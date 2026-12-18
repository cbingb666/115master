import type { FieldRowSlotProps } from '@115master/ui'
import type { MagnetProbeSession, MagnetProbeState } from '@/pages/magnet/probe'
import type { MagnetBrowserKind, MagnetOsKind, ProtocolActionResult } from '@/pages/magnet/protocol'
import { Button, FieldGroup, FieldRow, Switch } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, ref, shallowRef } from 'vue'
import { useMagnetPreferences } from '@/hooks/useMagnetPreferences'
import { I, Icon } from '@/icons'
import { startMagnetProbe } from '@/pages/magnet/probe'
import {
  buildMagnetBookmarklet,
  getBrowserGuide,
  getOsGuide,
  MAGNET_BROWSER_GUIDES,
  MAGNET_OS_GUIDES,
} from '@/pages/magnet/protocol'
import { PreferenceHelp } from './PreferenceHelp'

type FeedbackTone = 'info' | 'success' | 'error'

interface FeedbackState {
  message: string
  tone: FeedbackTone
}

const STATUS_META: Record<MagnetProbeState['kind'], { label: string, dot: string }> = {
  unsupported: { label: '当前浏览器不支持', dot: 'bg-base-content/40' },
  idle: { label: '未检测', dot: 'bg-base-content/40' },
  probing: { label: '检测中…', dot: 'bg-primary animate-pulse' },
  active: { label: '已生效', dot: 'bg-success' },
  hijacked: { label: '疑似被其他软件接管', dot: 'bg-error' },
  blocked: { label: '未生效或被拦截', dot: 'bg-warning' },
}

interface ActionOutcomePresentation {
  message: string
  tone: FeedbackTone
  expandGuide?: boolean
  markUnsupported?: boolean
}

function presentProtocolOutcome(
  action: 'enable' | 'disable' | 'reregister',
  status: ProtocolActionResult['status'],
  browserLabel: string,
): ActionOutcomePresentation {
  if (action === 'enable') {
    const map: Record<ProtocolActionResult['status'], ActionOutcomePresentation> = {
      'ok': { message: '已向浏览器发起授权请求。请在地址栏右侧点击「允许」，随后点击「测试是否生效」确认。', tone: 'info' },
      'invalid-context': { message: '已保存开启状态。当前不在 https://115.com 顶层页面，请在 115.com 页面点击「重新注册」完成浏览器授权。', tone: 'info' },
      'unsupported': { message: '当前浏览器不支持网页接管 magnet: 协议，请使用下方书签小工具或剪贴板粘贴方案。', tone: 'error', expandGuide: true, markUnsupported: true },
      'failed': { message: '浏览器拒绝了协议注册请求（常见于无痕模式或策略限制），开关未开启。', tone: 'error' },
    }
    return map[status]
  }
  if (action === 'disable') {
    const map: Record<ProtocolActionResult['status'], ActionOutcomePresentation> = {
      'ok': { message: '已关闭并请求浏览器取消 115.com 的磁力接管。如此前将系统默认改为了浏览器，请在本地下载软件中重新设为默认。', tone: 'info' },
      'unsupported': { message: `${browserLabel} 不支持网页自动取消接管。115Master 已停止自动弹窗，请按下方指引在浏览器设置中手动切回本地软件或「每次询问」。`, tone: 'info', expandGuide: true },
      'invalid-context': { message: '已保存关闭状态，后续经 115.com 中转的磁力链接将不再自动弹窗。如需取消浏览器内注册，请在 115.com 页面重新切换或在浏览器设置中移除。', tone: 'info' },
      'failed': { message: '已关闭 115Master 自动处理，但浏览器自动取消注册失败，请按下方指引手动移除 115.com。', tone: 'error', expandGuide: true },
    }
    return map[status]
  }
  const map: Record<ProtocolActionResult['status'], ActionOutcomePresentation> = {
    'ok': { message: '已重新发起注册请求。若地址栏未出现授权提示，说明 115.com 可能在浏览器阻止列表中，请按下方指引清理后重试。', tone: 'info' },
    'invalid-context': { message: '当前页面不在 https://115.com 顶层安全上下文，请在 115.com 页面点击「重新注册」。', tone: 'info' },
    'unsupported': { message: '当前浏览器不支持网页接管 magnet: 协议。', tone: 'error', expandGuide: true, markUnsupported: true },
    'failed': { message: '重新注册被浏览器拒绝，请检查是否处于无痕模式或受浏览器策略限制。', tone: 'error', expandGuide: true },
  }
  return map[status]
}

const MagnetPreferences = defineComponent({
  name: 'MagnetPreferences',

  setup() {
    const magnet = useMagnetPreferences()
    const env = magnet.environment
    const supported = computed(() => env.value.canRegister)
    const probe = shallowRef<MagnetProbeState>(supported.value ? { kind: 'idle' } : { kind: 'unsupported' })
    const feedback = ref<FeedbackState>()
    const guideOpen = ref(!supported.value)
    const selectedBrowser = ref<MagnetBrowserKind>(
      MAGNET_BROWSER_GUIDES.some(item => item.browser === env.value.browser) ? env.value.browser : 'chrome',
    )
    const selectedOs = ref<MagnetOsKind>(
      MAGNET_OS_GUIDES.some(item => item.os === env.value.os) ? env.value.os : 'windows',
    )
    const copiedKey = ref('')
    const bookmarkletHref = buildMagnetBookmarklet()
    let activeProbe: MagnetProbeSession | undefined
    let copyTimer: ReturnType<typeof setTimeout> | undefined

    const browserGuide = computed(() => getBrowserGuide(selectedBrowser.value))
    const osGuide = computed(() => getOsGuide(selectedOs.value))
    const probing = computed(() => probe.value.kind === 'probing')

    const statusInfo = computed(() => {
      if (!supported.value)
        return STATUS_META.unsupported
      if (!magnet.enabled.value && probe.value.kind === 'idle')
        return { label: '未开启', dot: 'bg-base-content/40' }
      return STATUS_META[probe.value.kind]
    })

    function stopProbe() {
      activeProbe?.cancel()
      activeProbe = undefined
    }

    function resetProbeToIdle() {
      stopProbe()
      probe.value = supported.value ? { kind: 'idle' } : { kind: 'unsupported' }
    }

    onBeforeUnmount(() => {
      stopProbe()
      if (copyTimer !== undefined)
        clearTimeout(copyTimer)
    })

    function applyProtocolAction(action: 'enable' | 'disable' | 'reregister', result: ProtocolActionResult) {
      const outcome = presentProtocolOutcome(action, result.status, browserGuide.value.label)
      if (outcome.markUnsupported)
        probe.value = { kind: 'unsupported' }
      if (outcome.expandGuide)
        guideOpen.value = true
      feedback.value = { message: outcome.message, tone: outcome.tone }
    }

    function handleToggle(checked: boolean) {
      resetProbeToIdle()
      if (checked)
        applyProtocolAction('enable', magnet.enable())
      else
        applyProtocolAction('disable', magnet.disable())
    }

    function handleReregister() {
      resetProbeToIdle()
      applyProtocolAction('reregister', magnet.reregister())
    }

    function handleProbe() {
      if (!supported.value || !magnet.enabled.value || probing.value)
        return

      stopProbe()
      feedback.value = undefined
      const session = startMagnetProbe()
      activeProbe = session
      probe.value = { kind: 'probing', probeId: session.probeId }

      void session.promise.then((result) => {
        if (activeProbe !== session)
          return
        activeProbe = undefined
        if (!result) {
          probe.value = { kind: 'idle' }
          return
        }
        probe.value = result
        if (result.kind === 'active') {
          feedback.value = {
            message: '检测通过：当前浏览器档案已由 115Master 正确接管 magnet: 链接。',
            tone: 'success',
          }
        }
        else if (result.kind === 'hijacked') {
          guideOpen.value = true
          feedback.value = {
            message: '未收到 115Master 响应，检测到浏览器已将 magnet: 交给其他程序或系统对话框处理。请按下方指引排查并恢复。',
            tone: 'error',
          }
        }
        else {
          guideOpen.value = true
          feedback.value = {
            message: '未收到 115Master 响应。常见原因：尚未点「允许」、此前点过「阻止」、处于无痕模式，或被迅雷 / Aria2 等下载器扩展拦截。',
            tone: 'error',
          }
        }
      })
    }

    async function copySettingUrl(url: string) {
      try {
        await navigator.clipboard.writeText(url)
        copiedKey.value = url
        if (copyTimer !== undefined)
          clearTimeout(copyTimer)
        copyTimer = setTimeout(() => {
          copiedKey.value = ''
          copyTimer = undefined
        }, 2000)
      }
      catch {
        feedback.value = {
          message: `无法自动复制，请手动将 ${url} 输入浏览器地址栏。`,
          tone: 'error',
        }
      }
    }

    function handleBookmarkletClick(event: MouseEvent) {
      event.preventDefault()
      feedback.value = {
        message: '请将「发送到 115 离线」按钮拖到浏览器书签栏，在第三方网页点击书签即可使用。',
        tone: 'info',
      }
    }

    return () => (
      <div class="flex flex-col gap-7" data-magnet-preferences>
        <FieldGroup
          title="磁力链接接管"
          label="磁力链接接管"
          v-slots={{
            actions: () => (
              <PreferenceHelp title="磁力链接接管说明">
                <div class="ui-text-muted space-y-2 p-3 text-sm sm:max-w-72">
                  <p>115Master 仅在 115.com 页面运行，不注入任何第三方网站。</p>
                  <p>开启后通过浏览器原生协议处理程序接管 magnet: 点击；若新安装了本地 BT 客户端，系统或下载器扩展可能覆盖默认关联，可随时点击「测试是否生效」排查。</p>
                </div>
              </PreferenceHelp>
            ),
            footer: () => feedback.value && (
              <p
                role={feedback.value.tone === 'error' ? 'alert' : 'status'}
                class={[
                  feedback.value.tone === 'error'
                    ? 'text-error'
                    : feedback.value.tone === 'success'
                      ? 'text-success'
                      : 'ui-text-muted',
                  'mt-2 px-3 text-sm leading-6',
                ]}
              >
                {feedback.value.message}
              </p>
            ),
          }}
        >
          <FieldRow
            label="点击磁力链接时用 115Master 打开离线下载"
            htmlFor="pref-magnet-protocol"
            description={supported.value
              ? '在其他网站点击 magnet: 链接时直接跳转到 115Master 离线下载窗口。'
              : '当前浏览器不支持网页接管 magnet: 协议，可使用下方书签小工具或剪贴板粘贴方案。'}
          >
            {({ id, describedBy }: FieldRowSlotProps) => (
              <Switch
                id={id}
                size="sm"
                aria-describedby={describedBy}
                disabled={!supported.value}
                modelValue={magnet.enabled.value}
                onUpdate:modelValue={handleToggle}
              />
            )}
          </FieldRow>

          {supported.value && (
            <div class="flex flex-col gap-2 py-2.5">
              <div class="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <span role="status" class="ui-text-muted inline-flex items-center gap-1.5 text-xs">
                  <span aria-hidden="true" class={['size-1.5 rounded-full', statusInfo.value.dot]} />
                  {statusInfo.value.label}
                </span>
                <div class="ml-auto flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    type="button"
                    variant="soft"
                    disabled={!magnet.enabled.value || probing.value}
                    loading={probing.value}
                    onClick={handleProbe}
                  >
                    测试是否生效
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    variant="soft"
                    disabled={!magnet.enabled.value || probing.value}
                    onClick={handleReregister}
                  >
                    重新注册
                  </Button>
                </div>
              </div>
              {magnet.enabled.value && (
                <p class="ui-text-muted text-xs leading-5">
                  点击「测试是否生效」会发起一次不含资源哈希的无害 magnet: 探测（仅反映当前浏览器档案）。若弹出其他下载软件或打开外部应用提示，点取消即可，说明当前由该软件接管。
                </p>
              )}
            </div>
          )}
        </FieldGroup>

        <FieldGroup title="排查指引与多软件共存" label="排查指引与多软件共存">
          <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
            <span class="text-base-content text-sm">
              {supported.value ? '无法生效、被其他软件抢占，或需与本地 BT 客户端共存？' : 'Safari 替代方案与多下载器共存'}
            </span>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              class="shrink-0 gap-1 sm:rounded-lg"
              aria-expanded={guideOpen.value}
              onClick={() => guideOpen.value = !guideOpen.value}
            >
              <span>{guideOpen.value ? '收起指引' : '展开指引'}</span>
              <Icon
                name={I.EXPAND}
                size="xs"
                class={['transition-transform', guideOpen.value && 'rotate-180']}
                aria-hidden="true"
              />
            </Button>
          </div>

          {guideOpen.value && (
            <div class="flex flex-col gap-5 py-3 text-sm">
              <div class="space-y-3">
                <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="选择浏览器排查步骤">
                  {MAGNET_BROWSER_GUIDES.map(item => (
                    <Button
                      key={item.browser}
                      type="button"
                      size="xs"
                      variant={selectedBrowser.value === item.browser ? 'soft' : 'ghost'}
                      color={selectedBrowser.value === item.browser ? 'primary' : undefined}
                      aria-pressed={selectedBrowser.value === item.browser}
                      onClick={() => selectedBrowser.value = item.browser}
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>

                {browserGuide.value.settingsUrl && (
                  <div class="bg-base-content/[0.04] flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
                    <code class="text-base-content text-xs break-all">{browserGuide.value.settingsUrl}</code>
                    <Button
                      type="button"
                      size="xs"
                      variant="soft"
                      class="shrink-0 gap-1 sm:rounded-lg"
                      onClick={() => void copySettingUrl(browserGuide.value.settingsUrl!)}
                    >
                      <Icon name={copiedKey.value === browserGuide.value.settingsUrl ? I.APPLY : I.COPY} size="xs" aria-hidden="true" />
                      {copiedKey.value === browserGuide.value.settingsUrl ? '已复制' : '复制地址'}
                    </Button>
                  </div>
                )}

                <ol class="ui-text-muted list-decimal space-y-1.5 pl-5 text-xs leading-5">
                  {(!magnet.enabled.value && !browserGuide.value.canUnregister && browserGuide.value.supported
                    ? browserGuide.value.unregisterSteps
                    : browserGuide.value.steps
                  ).map((step, index) => (
                    <li key={index}>{step}</li>
                  ))}
                </ol>
              </div>

              <div class="border-base-content/10 space-y-2.5 border-t pt-4">
                <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="选择操作系统排查说明">
                  {MAGNET_OS_GUIDES.map(item => (
                    <Button
                      key={item.os}
                      type="button"
                      size="xs"
                      variant={selectedOs.value === item.os ? 'soft' : 'ghost'}
                      color={selectedOs.value === item.os ? 'primary' : undefined}
                      aria-pressed={selectedOs.value === item.os}
                      onClick={() => selectedOs.value = item.os}
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>
                <p class="ui-text-muted text-xs leading-5">{osGuide.value.tip}</p>
              </div>

              <div class="border-base-content/10 space-y-2.5 border-t pt-4">
                <h4 class="text-base-content text-xs font-medium">多下载器共存与 Safari 替代方案</h4>
                <p class="ui-text-muted text-xs leading-5">
                  如需让 qBittorrent、迅雷等客户端继续接管系统默认 magnet: 链接，或在 Safari 中使用，可将下方书签小工具拖到书签栏。该方式不扩大脚本权限，随时可用。
                </p>
                <div class="flex flex-wrap items-center gap-3">
                  <a
                    href={bookmarkletHref}
                    draggable={true}
                    class="btn btn-sm btn-soft btn-primary ui-button inline-flex items-center gap-1.5 sm:rounded-lg"
                    title="拖到浏览器书签栏使用"
                    onClick={handleBookmarkletClick}
                  >
                    <Icon name={I.BOOKMARK} size="xs" aria-hidden="true" />
                    发送到 115 离线
                  </a>
                  <span class="ui-text-muted text-xs">拖到书签栏；在其他网页选中磁力链或直接点击即可发送</span>
                </div>
                <p class="ui-text-muted text-xs leading-5">
                  也可复制任意磁力或电驴链接后，直接在 115Master 点击「离线下载 -&gt; 粘贴链接」一键识别。
                </p>
              </div>
            </div>
          )}
        </FieldGroup>
      </div>
    )
  },
})

export default MagnetPreferences
