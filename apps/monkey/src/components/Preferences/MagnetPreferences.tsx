import type { FieldRowSlotProps } from '@115master/ui'
import { Button, FieldGroup, FieldRow, Input, Switch, useToast } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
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
import { PreferenceHelp } from './PreferenceHelp'

async function fetchCurrentUid(): Promise<string | undefined> {
  const result = await drive115.user.getUserAq().catch(() => null)
  const uid = String(result?.data?.uid ?? '')
  return result?.state && !result.code && validUid(uid) ? uid : undefined
}

export default defineComponent({
  name: 'MagnetPreferences',
  setup() {
    const picker = useFileBrowserDialog()
    const toast = useToast()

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
        folderLabel.value = '跟随当前账号的云下载目录'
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

    return () => (
      <div class="flex flex-col gap-7">
        <FieldGroup title="站外检测" label="站外磁力检测">
          <FieldRow
            label="点击磁力/电驴（ED2K）链接一键离线"
            htmlFor="pref-magnet-enabled"
            description="关闭后链接交回浏览器或默认应用处理"
          >
            {{
              labelAddon: () => (
                <PreferenceHelp
                  title="站外磁力检测帮助"
                  text={'开启后，在站外网页点击磁力、电驴（ED2K）链接或正文裸哈希时，由 115Master 拦截并打开浮层，可一键下载或选择位置下载。\n关闭后不再拦截站外磁力、电驴链接和裸哈希点击，也不弹浮层，交回浏览器或默认应用处理；裸哈希识别同时停用。'}
                />
              ),
              default: ({ id, describedBy }: FieldRowSlotProps) => (
                <Switch
                  id={id}
                  aria-describedby={describedBy}
                  size="sm"
                  modelValue={settings.value.enabled}
                  onUpdate:modelValue={toggleEnabled}
                />
              ),
            }}
          </FieldRow>

          <FieldRow
            label="识别正文中的哈希值"
            htmlFor="pref-magnet-bare-hash"
            description="可能误识别提交号或校验值"
          >
            {{
              labelAddon: () => (
                <PreferenceHelp
                  title="哈希识别"
                  text="识别独立的 40 位十六进制或 32 位 Base32 字符串，关闭不影响磁力和电驴（ED2K）链接"
                />
              ),
              default: ({ id, describedBy }: FieldRowSlotProps) => (
                <Switch
                  id={id}
                  aria-describedby={describedBy}
                  size="sm"
                  disabled={!settings.value.enabled}
                  modelValue={settings.value.detectBareHash}
                  onUpdate:modelValue={toggleBareHash}
                />
              ),
            }}
          </FieldRow>
        </FieldGroup>

        <FieldGroup title="一键下载目录" label="一键下载目录">
          <FieldRow
            label="默认保存位置"
            htmlFor={false}
            description={folderLabel.value}
            class="wrap-anywhere [&>div]:flex-wrap [&>div]:gap-y-2"
          >
            {() => (
              <div class="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="soft"
                  disabled={folderBusy.value || !uid.value}
                  onClick={() => void changeFolder(false)}
                >
                  选择目录
                </Button>
                {customCid.value !== null && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={folderBusy.value || !uid.value}
                    onClick={() => void changeFolder(true)}
                  >
                    恢复默认
                  </Button>
                )}
              </div>
            )}
          </FieldRow>
        </FieldGroup>

        <FieldGroup title="已停用网站" label="已停用网站">
          <div class="flex flex-col gap-3 py-3">
            <p class="ui-text-muted text-xs leading-relaxed">
              <code class="font-mono">example.com</code>
              {' 仅匹配该域名，'}
              <code class="font-mono">*.example.com</code>
              {' 还包含其子域名'}
            </p>

            <form class="flex items-center gap-2" onSubmit={handleAddHost}>
              <Input
                size="sm"
                class="min-w-0 flex-1"
                aria-label="添加已停用网站"
                placeholder="输入域名或通配符"
                value={hostInput.value}
                onInput={(event) => {
                  hostInput.value = (event.target as HTMLInputElement).value
                  if (hostFeedback.value)
                    hostFeedback.value = null
                }}
              />
              <Button type="submit" size="sm" variant="soft" disabled={!hostInput.value.trim()}>
                添加
              </Button>
            </form>

            {hostFeedback.value && (
              <p
                role={hostFeedback.value.error ? 'alert' : 'status'}
                class={['text-xs wrap-anywhere', hostFeedback.value.error ? 'text-error' : 'ui-text-muted']}
              >
                {hostFeedback.value.text}
              </p>
            )}

            <p role="status" class="sr-only">
              {hostAnnouncement.value}
            </p>

            {settings.value.excludedHosts.length > 0 && (
              <ul aria-label="已停用网站列表" class="divide-base-content/10 border-base-content/10 divide-y rounded-lg border">
                {settings.value.excludedHosts.map(host => (
                  <li key={host} class="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span class="min-w-0 flex-1 truncate font-mono text-xs" title={host}>{host}</span>
                    <Button
                      size="xs"
                      variant="ghost"
                      class="shrink-0"
                      aria-label={`移除 ${host}`}
                      onClick={() => handleRemoveHost(host)}
                    >
                      移除
                    </Button>
                  </li>
                ))}
              </ul>
            )}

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
          </div>
        </FieldGroup>
      </div>
    )
  },
})
