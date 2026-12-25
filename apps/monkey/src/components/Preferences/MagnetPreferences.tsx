import type { FieldRowSlotProps } from '@115master/ui'
import type { PropType } from 'vue'
import type { PreferenceSection } from './sections'
import { ActionRow, Button, FieldGroup, FieldRow, Input, Switch, useToast } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { I, Icon } from '@/icons'
import {
  addExcludedHost,
  failClosedMagnetSettings,
  getQuickFolder,
  readMagnetSettings,
  removeExcludedHost,
  setQuickFolder,
  subscribeMagnetSettings,
  updateMagnetSettings,
  validCid,
  validUid,
} from '@/magnet/settings'
import { drive115 } from '@/utils/drive115Instance'

const DESKTOP_MQ = '(min-width: 640px)'

async function fetchCurrentUid(): Promise<string | undefined> {
  const result = await drive115.user.getUserAq().catch(() => null)
  const uid = String(result?.data?.uid ?? '')
  return result?.state && !result.code && validUid(uid) ? uid : undefined
}

export default defineComponent({
  name: 'MagnetPreferences',

  props: {
    section: {
      type: Array as unknown as PropType<PreferenceSection | null>,
      default: null,
    },
  },

  emits: {
    navigate: (_section: PreferenceSection) => true,
  },

  setup(props, { emit }) {
    const picker = useFileBrowserDialog()
    const toast = useToast()
    const isDesktop = useMediaQuery(DESKTOP_MQ)

    const settings = ref(readMagnetSettings())
    const uid = ref<string | undefined>(undefined)
    const folderLabel = ref('正在核对账号…')
    const folderBusy = ref(false)
    const hostInput = ref('')
    const hostFeedback = ref<{ text: string, error: boolean } | null>(null)
    const hostAnnouncement = ref('')

    let generation = 0
    let unsubscribe: (() => void) | undefined

    const customCid = computed(() => (uid.value ? getQuickFolder(uid.value, settings.value) : null))
    const folderDisabled = computed(() => folderBusy.value || !uid.value)
    const blockedOpen = computed(() => props.section?.[0] === 'magnet' && props.section[1] === 'blocked')

    async function refreshFolder() {
      const seq = ++generation
      const currentUid = await fetchCurrentUid()
      if (seq !== generation)
        return
      uid.value = currentUid
      if (!currentUid) {
        folderLabel.value = '请先登录 115'
        return
      }
      const cid = getQuickFolder(currentUid, settings.value)
      if (cid === null) {
        folderLabel.value = '云下载目录'
        return
      }
      folderLabel.value = '正在核对目录…'
      const result = validCid(cid)
        ? await drive115.file.getFiles({ aid: 1, cid, offset: 0, limit: 1, show_dir: 1 }).catch(() => null)
        : null
      if (seq !== generation)
        return
      const last = result?.state ? result.path?.[result.path.length - 1] : undefined
      folderLabel.value = last && String(last.cid) === cid
        ? (cid === '0' ? '全部文件' : last.name)
        : '目录不可用，请重新选择或恢复默认'
    }

    async function changeFolder(reset: boolean) {
      const owner = uid.value
      if (folderBusy.value || !owner)
        return
      folderBusy.value = true
      try {
        const selection = !reset && await picker.pick({ intent: 'save', initialCid: '0' })
        if (!reset && !selection)
          return
        if (owner !== await fetchCurrentUid()) {
          toast.warning('登录账号已改变，请重新选择')
          return
        }
        settings.value = setQuickFolder(owner, selection ? selection.cid : null)
      }
      catch {
        toast.error('未能更新一键下载目录')
      }
      finally {
        folderBusy.value = false
        void refreshFolder()
      }
    }

    function toggleEnabled(checked: boolean) {
      settings.value = updateMagnetSettings(cur => ({ ...cur, enabled: checked }))
    }

    function toggleBareHash(checked: boolean) {
      settings.value = updateMagnetSettings(cur => ({ ...cur, detectBareHash: checked }))
    }

    function handleAddHost(event: Event) {
      event.preventDefault()
      const raw = hostInput.value.trim()
      if (!raw)
        return
      const result = addExcludedHost(raw)
      if (!result.ok || !result.rule) {
        hostFeedback.value = { text: '域名或通配符格式有误', error: true }
        return
      }
      settings.value = result.settings
      hostInput.value = ''
      if (result.duplicate) {
        hostFeedback.value = { text: `${result.rule} 已在列表中`, error: false }
        return
      }
      hostFeedback.value = null
      hostAnnouncement.value = `已停用 ${result.rule}`
    }

    function handleRemoveHost(rule: string) {
      settings.value = removeExcludedHost(rule)
      hostFeedback.value = null
      hostAnnouncement.value = `已恢复 ${rule}`
    }

    function openBlockedPage() {
      emit('navigate', ['magnet', 'blocked'])
    }

    function closeBlockedPage() {
      emit('navigate', ['magnet'])
    }

    onMounted(() => {
      unsubscribe = subscribeMagnetSettings((next) => {
        if (!next) {
          settings.value = failClosedMagnetSettings()
          return
        }
        const prevCid = uid.value ? getQuickFolder(uid.value, settings.value) : null
        const nextCid = uid.value ? getQuickFolder(uid.value, next) : null
        settings.value = next
        if (prevCid !== nextCid)
          void refreshFolder()
      })
      void refreshFolder()
    })

    onBeforeUnmount(() => {
      generation++
      unsubscribe?.()
      unsubscribe = undefined
    })

    function renderMainPage() {
      return (
        <div class="flex flex-col gap-7" data-pref-magnet="">
          <FieldGroup label="磁力下载">
            <FieldRow
              label="磁力、ed2k 链接直接存到 115"
              htmlFor="pref-magnet-enabled"
              description="关闭后交给浏览器处理"
            >
              {({ id, describedBy }: FieldRowSlotProps) => (
                <Switch
                  id={id}
                  aria-describedby={describedBy}
                  size="sm"
                  modelValue={settings.value.enabled}
                  onUpdate:modelValue={toggleEnabled}
                />
              )}
            </FieldRow>

            <FieldRow
              label="识别正文里的哈希值"
              htmlFor="pref-magnet-bare-hash"
              description="可能把提交号、校验值误认成哈希"
            >
              {({ id, describedBy }: FieldRowSlotProps) => (
                <Switch
                  id={id}
                  aria-describedby={describedBy}
                  size="sm"
                  disabled={!settings.value.enabled}
                  modelValue={settings.value.detectBareHash}
                  onUpdate:modelValue={toggleBareHash}
                />
              )}
            </FieldRow>

            <div class="-mx-3 flex items-center" data-pref-magnet-folder-row="">
              <button
                type="button"
                class="text-base-content hover:bg-base-content/5 focus-visible:outline-primary flex min-h-[3.25rem] min-w-0 flex-1 cursor-pointer items-center justify-between gap-4 border-0 bg-transparent px-3 py-2.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                data-action="magnet-open-folder"
                disabled={folderDisabled.value}
                onClick={() => void changeFolder(false)}
              >
                <span class="ui-field-row__label shrink-0">一键下载保存到</span>
                <span class="ui-text-muted flex min-w-0 items-center gap-1 text-xs">
                  <span class="truncate" title={folderLabel.value} data-pref-magnet-folder-value="">
                    {folderLabel.value}
                  </span>
                  <Icon name={I.RIGHT} size="sm" class="shrink-0" aria-hidden="true" />
                </span>
              </button>
              {customCid.value !== null && (
                <Button
                  size="xs"
                  variant="ghost"
                  class="mr-1 shrink-0"
                  data-action="magnet-reset-folder"
                  disabled={folderDisabled.value}
                  onClick={() => void changeFolder(true)}
                >
                  恢复默认
                </Button>
              )}
            </div>

            <ActionRow
              label="停用的网站"
              data-action="magnet-open-blocked"
              onClick={openBlockedPage}
            >
              {{
                trailing: () => (
                  <span class="text-sm tabular-nums" data-pref-magnet-blocked-count="">
                    {settings.value.excludedHosts.length > 0
                      ? `${settings.value.excludedHosts.length} 个`
                      : '未设置'}
                  </span>
                ),
              }}
            </ActionRow>
          </FieldGroup>
        </div>
      )
    }

    function renderBlockedPage() {
      const hosts = settings.value.excludedHosts
      return (
        <div class="flex flex-col gap-5" data-pref-magnet-blocked="">
          {isDesktop.value && (
            <header class="flex items-center gap-1">
              <Button
                variant="ghost"
                shape="circle"
                size="sm"
                aria-label="返回"
                title="返回磁力下载"
                data-action="magnet-blocked-back"
                onClick={closeBlockedPage}
              >
                <Icon name={I.LEFT} size="md" aria-hidden="true" />
              </Button>
              <h2 class="text-base-content m-0 text-xl font-bold tracking-tight">停用的网站</h2>
            </header>
          )}

          <p class="ui-text-muted m-0 text-sm leading-relaxed">
            这些网站上，115Master 不会运行。
          </p>

          {hosts.length > 0
            ? (
                <ul aria-label="已停用网站列表" class="m-0 flex list-none flex-wrap gap-2 p-0">
                  {hosts.map(host => (
                    <li
                      key={host}
                      class="bg-base-content/5 text-base-content inline-flex max-w-full items-center gap-0.5 rounded-lg py-1 pr-1 pl-2.5 text-sm font-medium"
                    >
                      <span class="min-w-0 truncate font-mono text-xs" title={host}>{host}</span>
                      <button
                        type="button"
                        aria-label={`移除 ${host}`}
                        class="ui-text-muted hover:bg-base-content/10 hover:text-base-content focus-visible:outline-primary inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-base leading-none focus-visible:outline-2 focus-visible:outline-offset-2"
                        onClick={() => handleRemoveHost(host)}
                      >
                        <span aria-hidden="true">×</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            : <p class="ui-text-muted m-0 text-sm">还没有停用的网站</p>}

          <form class="flex items-center gap-2" onSubmit={handleAddHost}>
            <Input
              size="sm"
              class="min-w-0 flex-1"
              aria-label="添加已停用网站"
              placeholder="输入域名，如 example.com"
              value={hostInput.value}
              onInput={(event) => {
                hostInput.value = (event.target as HTMLInputElement).value
                if (hostFeedback.value)
                  hostFeedback.value = null
              }}
            />
            <Button type="submit" size="sm" color="primary" disabled={!hostInput.value.trim()}>
              添加
            </Button>
          </form>

          {hostFeedback.value && (
            <p
              role={hostFeedback.value.error ? 'alert' : 'status'}
              class={['m-0 text-xs wrap-anywhere', hostFeedback.value.error ? 'text-error' : 'ui-text-muted']}
            >
              {hostFeedback.value.text}
            </p>
          )}

          <p class="ui-text-muted m-0 text-xs leading-relaxed wrap-anywhere">
            <code class="bg-base-content/5 rounded px-1 py-0.5 font-mono">example.com</code>
            {' 只停用这个域名，'}
            <code class="bg-base-content/5 rounded px-1 py-0.5 font-mono">*.example.com</code>
            {' 连同子域名一起停用。'}
          </p>

          <details class="bg-base-200/50 rounded-lg px-3 py-2 text-xs">
            <summary class="ui-text-muted hover:text-base-content cursor-pointer font-medium select-none">
              如何禁止脚本在这些网站运行
            </summary>
            <div class="ui-text-muted mt-2 space-y-1.5 leading-relaxed">
              <p>
                {'在脚本管理器排除规则中添加 '}
                <code class="font-mono">*://example.com/*</code>
                ：
              </p>
              <ul class="list-disc space-y-1 pl-4">
                <li>
                  <strong class="text-base-content font-medium">ScriptCat</strong>
                  ：脚本列表 → 115Master → 设置 → 用户排除
                </li>
                <li>
                  <strong class="text-base-content font-medium">Tampermonkey</strong>
                  ：管理面板 → 115Master → 设置 → 用户排除（User excludes）
                </li>
                <li>
                  <strong class="text-base-content font-medium">Violentmonkey</strong>
                  ：编辑 115Master → 设置 → 自定义排除规则
                </li>
              </ul>
            </div>
          </details>

          <p role="status" class="sr-only">
            {hostAnnouncement.value}
          </p>
        </div>
      )
    }

    return () => (blockedOpen.value ? renderBlockedPage() : renderMainPage())
  },
})
