import { Button, FieldGroup } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, shallowRef, useId } from 'vue'
import { createHostThePornDBClient } from '@/adapters/movieSource'
import { DEFAULT_THEPORNDB_CONFIG, getEffectiveThePornDBConfig, readThePornDB, saveThePornDB } from '@/preferences/thePornDB'
import { PreferenceHelp } from './PreferenceHelp'
import { SourceApiKeyField } from './SourceApiKeyField'
import { SourceConnectionStatus } from './SourceConnectionStatus'

type ConnectionState = { status: 'checking', controller: AbortController } | { status: 'connected' }

const connectionErrors = {
  unauthorized: '身份验证失败，请检查 API Key。',
  invalid: 'ThePornDB 响应异常，请稍后重试。',
  unreachable: '无法连接到 ThePornDB，请检查网络。',
}

export default defineComponent({
  name: 'ThePornDBPreferences',

  setup() {
    const persisted = readThePornDB()
    const saved = shallowRef(persisted ?? DEFAULT_THEPORNDB_CONFIG)
    const apiKey = ref(getEffectiveThePornDBConfig(persisted).apiKey)
    const showKey = ref(false)
    const connection = shallowRef<ConnectionState>()
    const feedback = ref<{ message: string, error?: boolean }>()
    const keyDescriptionId = useId()
    const hasKey = computed(() => Boolean(apiKey.value.trim()))

    const masked = computed(() => !showKey.value && hasKey.value && apiKey.value === saved.value.apiKey)

    if (!persisted)
      feedback.value = { message: '无法读取 ThePornDB 配置。', error: true }

    function clearConnection() {
      if (connection.value?.status === 'checking')
        connection.value.controller.abort()
      connection.value = undefined
    }

    function edit(value: string) {
      apiKey.value = value
      clearConnection()
      feedback.value = undefined
    }

    async function testConnection() {
      if (connection.value?.status === 'checking')
        return
      clearConnection()
      feedback.value = undefined
      const draft = { apiKey: apiKey.value.trim() }
      if (!draft.apiKey) {
        feedback.value = { message: '请先填写 API Key。', error: true }
        return
      }

      const controller = new AbortController()
      connection.value = { status: 'checking', controller }
      const result = await createHostThePornDBClient(draft).testConnection(controller.signal)
      if (controller.signal.aborted)
        return
      if (result === 'connected') {
        connection.value = { status: 'connected' }
        return
      }
      connection.value = undefined
      feedback.value = { message: connectionErrors[result], error: true }
    }

    function save(event: Event) {
      event.preventDefault()
      if (connection.value?.status === 'checking')
        clearConnection()

      const result = saveThePornDB(saved.value, { apiKey: apiKey.value })
      if (result.status === 'failed') {
        feedback.value = { message: '无法保存 ThePornDB 配置，请重试。', error: true }
        return
      }

      if (result.status === 'changed')
        clearConnection()
      saved.value = result.config
      apiKey.value = getEffectiveThePornDBConfig(result.config).apiKey
      showKey.value = false
      feedback.value = result.status === 'saved'
        ? { message: 'ThePornDB 配置已保存。' }
        : { message: '其他标签页已更新 ThePornDB 配置。已显示最新配置，请重新编辑。', error: true }
    }

    onMounted(() => {
      if (saved.value.apiKey)
        void testConnection()
    })
    onBeforeUnmount(clearConnection)

    return () => (
      <form novalidate onSubmit={save}>
        <FieldGroup
          title="ThePornDB"
          resetLabel="清除 API Key"
          resetDisabled={!hasKey.value}
          onReset={() => {
            showKey.value = false
            edit('')
          }}
          class="[&>div:first-child]:gap-1 [&>div:first-child>div]:grow [&>div:first-child>div]:justify-between"
          v-slots={{
            actions: () => (
              <PreferenceHelp title="如何获取 ThePornDB API Key">
                <p class="ui-text-muted px-3 py-3 text-sm sm:max-w-72">
                  登录 ThePornDB，在
                  <a class="link link-primary" href="https://theporndb.net/user/api-tokens" target="_blank" rel="noopener noreferrer">API Tokens</a>
                  页面创建只读权限的个人访问令牌，复制后粘贴到这里并保存。
                </p>
              </PreferenceHelp>
            ),
          }}
        >
          <SourceApiKeyField
            value={masked.value ? '' : apiKey.value}
            placeholder={masked.value ? '••••••••••••' : undefined}
            visible={showKey.value}
            describedBy={hasKey.value ? undefined : keyDescriptionId}
            onEdit={edit}
            onToggleVisibility={() => showKey.value = !showKey.value}
          />
          <div class="flex min-h-13 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
            {connection.value
              ? <SourceConnectionStatus status={connection.value.status} />
              : !hasKey.value && <p id={keyDescriptionId} class="ui-text-muted text-xs leading-5">未设置 API Key。</p>}
            <div class="ml-auto flex items-center gap-2">
              <Button size="sm" type="button" variant="soft" loading={connection.value?.status === 'checking'} onClick={testConnection}>测试连接</Button>
              <Button size="sm" type="submit" color="primary">保存</Button>
            </div>
          </div>
        </FieldGroup>
        {feedback.value && (
          <p role={feedback.value.error ? 'alert' : 'status'} class={[feedback.value.error ? 'text-error' : 'ui-text-muted', 'mt-2 px-3 text-sm']}>
            {feedback.value.message}
          </p>
        )}
      </form>
    )
  },
})
