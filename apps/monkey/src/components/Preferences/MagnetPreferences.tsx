import type { FieldRowSlotProps } from '@115master/ui'
import { Button, FieldGroup, FieldRow, Input, Switch, useToast } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import {
  addExcludedHost,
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
        hostFeedback.value = { text: '请输入合法域名或通配符，例如 example.com 或 *.example.com', error: true }
        return
      }
      settings.value = result.settings
      hostInput.value = ''
      hostFeedback.value = result.duplicate
        ? { text: `${result.rule} 已在排除列表中`, error: false }
        : { text: `已停用 ${result.rule}`, error: false }
    }

    function handleRemoveHost(rule: string) {
      settings.value = removeExcludedHost(rule)
      hostFeedback.value = { text: `已恢复 ${rule}`, error: false }
    }

    onMounted(() => {
      unsubscribe = subscribeMagnetSettings((next) => {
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
            label="站外磁力检测"
            htmlFor="pref-magnet-enabled"
            description="点击站外磁力或电驴链接，可用 115 离线下载"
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
            label="识别正文裸哈希"
            htmlFor="pref-magnet-bare-hash"
            description="识别网页中的哈希值，可能误识别其他文本"
          >
            {{
              labelAddon: () => (
                <PreferenceHelp
                  title="识别正文裸哈希帮助"
                  text="开启后会识别正文中孤立的 40 位十六进制或 32 位 Base32 散列（例如 Git 提交号或校验值），点击时弹出核对浮层；关闭后仍正常识别明确的 magnet: 与 ed2k: 链接。"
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
            class="[&_.ui-field-row__description]:wrap-anywhere [&>.ui-field-row__main]:flex-wrap [&>.ui-field-row__main]:gap-y-2"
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
              这些网站将停用站外磁力检测，并与脚本管理器扩展菜单中的「在此网站停用」双向实时同步。支持精确域名（
              <code class="font-mono">example.com</code>
              ）与通配符（
              <code class="font-mono">*.example.com</code>
              ）。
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
                  if (hostFeedback.value?.error)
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

            {settings.value.excludedHosts.length > 0
              ? (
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
                )
              : (
                  <p class="ui-text-muted text-xs">暂无已停用网站</p>
                )}

            <details class="bg-base-200/50 rounded-lg px-3 py-2 text-xs">
              <summary class="ui-text-muted hover:text-base-content cursor-pointer font-medium select-none">
                如何让脚本在这些网站完全停用
              </summary>
              <ul class="ui-text-muted mt-2 list-disc space-y-1 pl-4 leading-relaxed">
                <li>
                  <strong class="text-base-content font-medium">ScriptCat</strong>
                  ：脚本列表 → 115Master → 设置 → 用户排除，添加
                  <code class="font-mono">*://目标域名/*</code>
                </li>
                <li>
                  <strong class="text-base-content font-medium">Tampermonkey</strong>
                  ：管理面板 → 115Master → 设置 → 用户排除（User excludes），添加
                  <code class="font-mono">*://目标域名/*</code>
                </li>
                <li>
                  <strong class="text-base-content font-medium">Violentmonkey</strong>
                  ：编辑 115Master → 设置 → 自定义排除规则，添加
                  <code class="font-mono">*://目标域名/*</code>
                </li>
              </ul>
            </details>
          </div>
        </FieldGroup>
      </div>
    )
  },
})
