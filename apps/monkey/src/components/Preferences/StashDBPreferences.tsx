import type { FieldRowSlotProps } from '@115master/ui'
import type { PropType } from 'vue'
import type { StashDBConfig } from '@/preferences/stashDB'
import { Button, FieldRow, Input } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { hostMovieService } from '@/adapters/movieSource'
import { DEFAULT_STASHDB_CONFIG, getEffectiveStashDBConfig, normalizeStashDBEndpoint } from '@/preferences/stashDB'
import { userSettings } from '@/utils/userSettings'
import { PreferenceHelp } from './PreferenceHelp'
import { SourceApiKeyField } from './SourceApiKeyField'
import { SourceConnectionStatus } from './SourceConnectionStatus'

interface ConnectionState { status: 'checking' | 'connected' | 'disconnected', controller?: AbortController }

const connectionErrors = {
  unauthorized: { message: '身份验证失败，请检查 API Key。', error: true },
  invalid: { message: 'StashDB 响应异常，请检查 Endpoint 和 API Key。', error: true },
  unreachable: { message: '无法连接到 StashDB，请检查网络和 Endpoint。', error: true },
}

export default defineComponent({
  name: 'StashDBPreferences',

  props: {
    expanded: {
      type: Boolean as PropType<boolean | undefined>,
      default: undefined,
    },
  },

  emits: {
    'update:expanded': (_value: boolean) => true,
  },

  setup(props, { emit }) {
    const localExpanded = ref(false)
    const isExpanded = computed(() => props.expanded ?? localExpanded.value)
    const saved = shallowRef<StashDBConfig>(DEFAULT_STASHDB_CONFIG)
    const endpoint = ref(saved.value.endpoint)
    const apiKey = ref(saved.value.apiKey)
    let prefilled = false
    const showKey = ref(false)
    const endpointError = ref('')
    const advancedOpen = ref(false)
    const connection = shallowRef<ConnectionState>()
    const feedback = ref<{ message: string, error?: boolean }>()
    const keyDescriptionId = useId()
    const keyDescription = computed(() => saved.value.apiKey || apiKey.value ? undefined : '未设置 API Key。')
    const configured = computed(() => Boolean(saved.value.apiKey))
    const pending = computed(() => connection.value?.status === 'checking')

    watch(() => props.expanded, (value) => {
      if (value === false)
        showKey.value = false
    })

    function setExpanded(value: boolean) {
      localExpanded.value = value
      if (!value)
        showKey.value = false
      emit('update:expanded', value)
    }

    function showSaved(config: StashDBConfig) {
      saved.value = config
      endpoint.value = config.endpoint
      apiKey.value = getEffectiveStashDBConfig(config).apiKey
      prefilled = apiKey.value !== config.apiKey
      showKey.value = false
      endpointError.value = ''
    }

    const persisted = userSettings.readStashDB()
    if (persisted)
      showSaved(persisted)
    else
      feedback.value = { message: '无法读取 StashDB 配置。', error: true }

    function clearConnection() {
      if (connection.value?.controller)
        connection.value.controller.abort()
      connection.value = undefined
    }

    function resetFeedback() {
      clearConnection()
      feedback.value = undefined
    }

    onBeforeUnmount(clearConnection)

    function editEndpoint(value: string) {
      if (prefilled && normalizeStashDBEndpoint(value) !== saved.value.endpoint) {
        prefilled = false
        apiKey.value = ''
      }
      endpoint.value = value
      showKey.value = false
      endpointError.value = ''
      resetFeedback()
      advancedOpen.value = true
    }

    function readDraft() {
      const target = normalizeStashDBEndpoint(endpoint.value)
      if (!target) {
        endpointError.value = '请输入不含用户名或密码的完整 HTTP 或 HTTPS 地址。'
        advancedOpen.value = true
        return
      }
      endpointError.value = ''
      return { endpoint: target, apiKey: apiKey.value.trim() }
    }

    async function runConnection(draft: { endpoint: string, apiKey: string }) {
      clearConnection()
      const controller = new AbortController()
      connection.value = { status: 'checking', controller }
      const result = await hostMovieService.testConnection('StashDB', draft, controller.signal)
      if (controller.signal.aborted)
        return false
      if (result === 'connected') {
        connection.value = { status: 'connected' }
        return true
      }
      connection.value = { status: 'disconnected' }
      feedback.value = connectionErrors[result]
      return false
    }

    async function testConnection() {
      if (pending.value)
        return
      resetFeedback()
      const draft = readDraft()
      if (!draft)
        return
      if (!draft.apiKey) {
        feedback.value = { message: '请先填写 API Key。', error: true }
        return
      }
      await runConnection(draft)
    }

    async function submit() {
      if (pending.value)
        clearConnection()
      const draft = readDraft()
      if (!draft)
        return
      const result = userSettings.saveStashDB(saved.value, draft)
      if (result.status === 'failed') {
        feedback.value = { message: '无法保存 StashDB 配置，请重试。', error: true }
        return
      }
      if (result.status === 'changed') {
        showSaved(result.config)
        feedback.value = { message: 'StashDB 配置已变更，本次修改未保存。已显示最新配置，请重新编辑。', error: true }
        return
      }
      showSaved(result.config)
      feedback.value = undefined
      if (result.config.apiKey) {
        const connected = await runConnection({ endpoint: result.config.endpoint, apiKey: result.config.apiKey })
        if (connected)
          setExpanded(false)
      }
      else {
        setExpanded(false)
      }
    }

    async function removeKey() {
      if (pending.value)
        return
      clearConnection()
      endpointError.value = ''
      feedback.value = undefined
      const result = userSettings.saveStashDB(saved.value, { endpoint: saved.value.endpoint, apiKey: '' })
      if (result.status === 'failed') {
        feedback.value = { message: '无法移除 StashDB API Key，请重试。', error: true }
        return
      }
      if (result.status === 'changed') {
        showSaved(result.config)
        feedback.value = { message: 'StashDB 配置已变更，本次修改未保存。已显示最新配置，请重新编辑。', error: true }
        return
      }
      showSaved(result.config)
      apiKey.value = ''
      setExpanded(false)
    }

    function toggleExpanded() {
      if (pending.value)
        return
      if (isExpanded.value) {
        clearConnection()
        feedback.value = undefined
        endpointError.value = ''
      }
      setExpanded(!isExpanded.value)
    }

    function cancelEdit() {
      clearConnection()
      feedback.value = undefined
      endpointError.value = ''
      endpoint.value = saved.value.endpoint
      apiKey.value = saved.value.apiKey ? getEffectiveStashDBConfig(saved.value).apiKey : ''
      prefilled = saved.value.apiKey !== apiKey.value
      showKey.value = false
      setExpanded(false)
    }

    onMounted(() => {
      if (saved.value.apiKey)
        void testConnection()
    })

    return () => (
      <div data-source-config="StashDB">
        <div class="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
          <div class="flex min-w-0 flex-col gap-0.5">
            <span class="text-sm font-medium">StashDB</span>
            <span class="ui-text-muted text-xs">番号</span>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            {pending.value
              ? <SourceConnectionStatus status="checking" pendingLabel="连接中…" />
              : connection.value?.status === 'connected'
                ? <SourceConnectionStatus status="connected" />
                : connection.value?.status === 'disconnected'
                  ? <SourceConnectionStatus status="disconnected" />
                  : configured.value
                    ? <SourceConnectionStatus status="connected" />
                    : (
                        <span class="ui-text-muted inline-flex items-center gap-1.5 text-xs">
                          <span aria-hidden="true" class="bg-base-content/30 size-1.5 rounded-full" />
                          未配置
                        </span>
                      )}
            <Button
              size="xs"
              type="button"
              variant="soft"
              aria-expanded={isExpanded.value}
              disabled={pending.value}
              onClick={toggleExpanded}
            >
              {isExpanded.value ? '收起' : configured.value ? '管理' : '填写 Key'}
            </Button>
          </div>
        </div>
        {isExpanded.value && (
          <form
            novalidate
            class="border-base-content/10 bg-base-100 mb-3 rounded-xl border p-3 shadow-xs"
            onSubmit={(event) => {
              event.preventDefault()
              if (!pending.value)
                void submit()
            }}
          >
            <SourceApiKeyField
              value={apiKey.value}
              visible={showKey.value}
              describedBy={keyDescription.value ? keyDescriptionId : undefined}
              onEdit={(value) => {
                prefilled = false
                apiKey.value = value
                resetFeedback()
              }}
              onToggleVisibility={() => showKey.value = !showKey.value}
              help={(
                <PreferenceHelp title="如何获取 StashDB API Key">
                  <ol class="ui-text-muted list-decimal space-y-2 py-3 pr-3 pl-8 text-sm sm:max-w-72">
                    <li>
                      从
                      <a
                        class="link link-primary"
                        href="https://guidelines.stashdb.org/docs/faq_getting-started/stashdb/accessing-stashdb/"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        官方指南
                      </a>
                      复制邀请码，前往
                      <a class="link link-primary" href="https://stashdb.org/register" target="_blank" rel="noopener noreferrer">注册页</a>
                      填写邮箱和邀请码。
                    </li>
                    <li>通过邮件中的链接激活账户，设置用户名和密码，再用用户名登录。</li>
                    <li>点击右上角的用户名，复制完整的 API Key，回到这里粘贴并保存。</li>
                  </ol>
                </PreferenceHelp>
              )}
            />
            {keyDescription.value && (
              <p id={keyDescriptionId} class="ui-text-muted mt-2 text-xs leading-5">{keyDescription.value}</p>
            )}
            <div class="mt-2">
              <button
                type="button"
                class="ui-text-muted hover:text-base-content inline-flex cursor-pointer items-center gap-1 text-xs"
                aria-expanded={advancedOpen.value}
                onClick={() => advancedOpen.value = !advancedOpen.value}
              >
                <span aria-hidden="true" class={['inline-block transition-transform', advancedOpen.value && 'rotate-90']}>▸</span>
                高级 · Endpoint
              </button>
              {advancedOpen.value && (
                <div class="mt-2">
                  <FieldRow label="Endpoint" error={endpointError.value}>
                    {({ id, describedBy, invalid }: FieldRowSlotProps) => (
                      <div class="flex min-w-0 items-center gap-2">
                        <Input
                          id={id}
                          size="sm"
                          class="w-56 max-w-full shrink"
                          type="url"
                          aria-describedby={describedBy}
                          aria-invalid={invalid || undefined}
                          autocomplete="off"
                          spellcheck={false}
                          modelValue={endpoint.value}
                          onUpdate:modelValue={value => editEndpoint(String(value))}
                        />
                        <Button
                          size="xs"
                          type="button"
                          variant="ghost"
                          disabled={endpoint.value === DEFAULT_STASHDB_CONFIG.endpoint}
                          onClick={() => editEndpoint(DEFAULT_STASHDB_CONFIG.endpoint)}
                        >
                          恢复默认
                        </Button>
                      </div>
                    )}
                  </FieldRow>
                </div>
              )}
            </div>
            <div class="mt-3 flex flex-wrap items-center justify-end gap-2">
              {feedback.value && (
                <p role={feedback.value.error ? 'alert' : 'status'} class={['mr-auto text-xs', feedback.value.error ? 'text-error' : 'ui-text-muted']}>
                  {feedback.value.message}
                </p>
              )}
              {configured.value && !pending.value && (
                <Button size="sm" type="button" variant="ghost" color="error" class="mr-auto" onClick={() => void removeKey()}>
                  移除 Key
                </Button>
              )}
              <Button size="sm" type="button" variant="ghost" disabled={pending.value} onClick={cancelEdit}>
                取消
              </Button>
              <Button size="sm" type="submit" color="primary" loading={pending.value} disabled={pending.value}>
                {pending.value ? '连接中…' : configured.value ? '保存' : '保存并连接'}
              </Button>
            </div>
          </form>
        )}
      </div>
    )
  },
})
