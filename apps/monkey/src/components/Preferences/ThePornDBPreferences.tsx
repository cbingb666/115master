import type { PropType } from 'vue'
import { Button } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { hostMovieService } from '@/adapters/movieSource'
import { DEFAULT_THEPORNDB_CONFIG, getEffectiveThePornDBConfig, readThePornDB, saveThePornDB } from '@/preferences/thePornDB'
import { PreferenceHelp } from './PreferenceHelp'
import { SourceApiKeyField } from './SourceApiKeyField'
import { SourceConnectionStatus } from './SourceConnectionStatus'

interface ConnectionState { status: 'checking' | 'connected' | 'disconnected', controller?: AbortController }

const connectionErrors = {
  unauthorized: '身份验证失败，请检查 API Key。',
  invalid: 'ThePornDB 响应异常，请稍后重试。',
  unreachable: '无法连接到 ThePornDB，请检查网络。',
}

export default defineComponent({
  name: 'ThePornDBPreferences',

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
    const persisted = readThePornDB()
    const saved = shallowRef(persisted ?? DEFAULT_THEPORNDB_CONFIG)
    const apiKey = ref(getEffectiveThePornDBConfig(persisted).apiKey)
    const showKey = ref(false)
    const connection = shallowRef<ConnectionState>()
    const feedback = ref<{ message: string, error?: boolean }>()
    const keyDescriptionId = useId()
    const isExpanded = computed(() => props.expanded ?? localExpanded.value)
    const configured = computed(() => Boolean(saved.value.apiKey))
    const pending = computed(() => connection.value?.status === 'checking')
    const hasKey = computed(() => Boolean(apiKey.value.trim()))

    if (!persisted)
      feedback.value = { message: '无法读取 ThePornDB 配置。', error: true }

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

    function clearConnection() {
      if (connection.value?.controller)
        connection.value.controller.abort()
      connection.value = undefined
    }

    function edit(value: string) {
      apiKey.value = value
      clearConnection()
      feedback.value = undefined
    }

    async function runConnection(key: string) {
      clearConnection()
      const controller = new AbortController()
      connection.value = { status: 'checking', controller }
      const result = await hostMovieService.testConnection('ThePornDB', { apiKey: key }, controller.signal)
      if (controller.signal.aborted)
        return false
      if (result === 'connected') {
        connection.value = { status: 'connected' }
        return true
      }
      connection.value = { status: 'disconnected' }
      feedback.value = { message: connectionErrors[result], error: true }
      return false
    }

    async function testConnection() {
      if (pending.value)
        return
      clearConnection()
      feedback.value = undefined
      const draft = apiKey.value.trim()
      if (!draft) {
        feedback.value = { message: '请先填写 API Key。', error: true }
        return
      }
      await runConnection(draft)
    }

    async function submit() {
      if (pending.value)
        clearConnection()
      const result = saveThePornDB(saved.value, { apiKey: apiKey.value })
      if (result.status === 'failed') {
        feedback.value = { message: '无法保存 ThePornDB 配置，请重试。', error: true }
        return
      }
      if (result.status === 'changed') {
        clearConnection()
        saved.value = result.config
        apiKey.value = getEffectiveThePornDBConfig(result.config).apiKey
        showKey.value = false
        feedback.value = { message: '其他标签页已更新 ThePornDB 配置。已显示最新配置，请重新编辑。', error: true }
        return
      }
      saved.value = result.config
      apiKey.value = getEffectiveThePornDBConfig(result.config).apiKey
      showKey.value = false
      feedback.value = undefined
      if (result.config.apiKey) {
        const connected = await runConnection(result.config.apiKey)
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
      feedback.value = undefined
      const result = saveThePornDB(saved.value, { apiKey: '' })
      if (result.status === 'failed') {
        feedback.value = { message: '无法移除 ThePornDB API Key，请重试。', error: true }
        return
      }
      if (result.status === 'changed') {
        saved.value = result.config
        apiKey.value = getEffectiveThePornDBConfig(result.config).apiKey
        feedback.value = { message: '其他标签页已更新 ThePornDB 配置。已显示最新配置，请重新编辑。', error: true }
        return
      }
      saved.value = result.config
      apiKey.value = ''
      showKey.value = false
      setExpanded(false)
    }

    function cancelEdit() {
      clearConnection()
      feedback.value = undefined
      apiKey.value = saved.value.apiKey ? getEffectiveThePornDBConfig(saved.value).apiKey : ''
      showKey.value = false
      setExpanded(false)
    }

    function toggleExpanded() {
      if (pending.value)
        return
      if (isExpanded.value) {
        clearConnection()
        feedback.value = undefined
      }
      setExpanded(!isExpanded.value)
    }

    onMounted(() => {
      if (saved.value.apiKey)
        void testConnection()
    })
    onBeforeUnmount(clearConnection)

    return () => (
      <div data-source-config="ThePornDB">
        <div class="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
          <div class="flex min-w-0 flex-col gap-0.5">
            <span class="text-sm font-medium">ThePornDB</span>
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
              placeholder={configured.value ? '•••••••••••• 已保存' : undefined}
              visible={showKey.value}
              describedBy={hasKey.value ? undefined : keyDescriptionId}
              onEdit={edit}
              onToggleVisibility={() => showKey.value = !showKey.value}
              help={(
                <PreferenceHelp title="如何获取 ThePornDB API Key">
                  <p class="ui-text-muted px-3 py-3 text-sm sm:max-w-72">
                    登录 ThePornDB，在
                    <a class="link link-primary" href="https://theporndb.net/user/api-tokens" target="_blank" rel="noopener noreferrer">API Tokens</a>
                    页面创建只读权限的个人访问令牌，复制后粘贴到这里并保存。
                  </p>
                </PreferenceHelp>
              )}
            />
            {!hasKey.value && <p id={keyDescriptionId} class="ui-text-muted mt-2 text-xs leading-5">未设置 API Key。</p>}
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
