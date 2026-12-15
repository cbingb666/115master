import type { FieldRowSlotProps } from '@115master/ui'
import type { StashDBConfig } from '@/preferences/stashDB'
import { Button, FieldGroup, FieldRow, Input } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, shallowRef, useId } from 'vue'
import { I, Icon } from '@/icons'
import { DEFAULT_STASHDB_CONFIG, normalizeStashDBEndpoint } from '@/preferences/stashDB'
import { createStashDBClient } from '@/utils/stashDB'
import { userSettings } from '@/utils/userSettings'
import { PreferenceHelp } from './PreferenceHelp'
import { SourceConnectionStatus } from './SourceConnectionStatus'

type ConnectionState = { status: 'checking', controller: AbortController } | { status: 'connected' }

const connectionErrors = {
  unauthorized: { message: '身份验证失败，请检查 API Key。', error: true },
  invalid: { message: 'StashDB 响应异常，请检查 Endpoint 和 API Key。', error: true },
  unreachable: { message: '无法连接到 StashDB，请检查网络和 Endpoint。', error: true },
}

export default defineComponent({
  name: 'StashDBPreferences',

  setup() {
    const saved = shallowRef<StashDBConfig>(DEFAULT_STASHDB_CONFIG)
    const endpoint = ref(saved.value.endpoint)
    const apiKey = ref(saved.value.apiKey)
    const showKey = ref(false)
    const endpointError = ref('')
    const connection = shallowRef<ConnectionState>()
    const feedback = ref<{ message: string, error?: boolean }>()
    const keyDescriptionId = useId()
    const keyDescription = computed(() => saved.value.apiKey || apiKey.value ? undefined : '未设置 API Key。')

    function showSaved(config: StashDBConfig) {
      saved.value = config
      endpoint.value = config.endpoint
      apiKey.value = config.apiKey
      showKey.value = false
      endpointError.value = ''
    }

    const persisted = userSettings.readStashDB()
    if (persisted)
      showSaved(persisted)
    else
      feedback.value = { message: '无法读取 StashDB 配置。', error: true }

    function resetFeedback() {
      if (connection.value?.status === 'checking')
        connection.value.controller.abort()
      connection.value = undefined
      feedback.value = undefined
    }

    onMounted(() => {
      if (saved.value.apiKey)
        void testConnection()
    })
    onBeforeUnmount(resetFeedback)

    function editEndpoint(value: string) {
      endpoint.value = value
      showKey.value = false
      endpointError.value = ''
      resetFeedback()
    }

    function readDraft() {
      const target = normalizeStashDBEndpoint(endpoint.value)
      if (!target) {
        endpointError.value = '请输入不含用户名或密码的完整 HTTP 或 HTTPS 地址。'
        return
      }
      return { endpoint: target, apiKey: apiKey.value.trim() }
    }

    async function testConnection() {
      if (connection.value?.status === 'checking')
        return
      resetFeedback()
      const draft = readDraft()
      if (!draft)
        return
      if (!draft.apiKey) {
        feedback.value = { message: '请先填写 API Key。', error: true }
        return
      }
      const controller = new AbortController()
      connection.value = { status: 'checking', controller }
      const result = await createStashDBClient(draft).testConnection(controller.signal)
      if (controller.signal.aborted)
        return
      if (result === 'connected') {
        connection.value = { status: 'connected' }
        return
      }
      connection.value = undefined
      feedback.value = connectionErrors[result]
    }

    function save(event: Event) {
      event.preventDefault()
      if (connection.value?.status === 'checking')
        resetFeedback()
      const draft = readDraft()
      if (!draft)
        return
      const result = userSettings.saveStashDB(saved.value, draft)
      if (result.status === 'failed') {
        feedback.value = { message: '无法保存 StashDB 配置，请重试。', error: true }
        return
      }
      if (result.status === 'changed')
        connection.value = undefined
      showSaved(result.config)
      feedback.value = result.status === 'saved'
        ? { message: 'StashDB 配置已保存。' }
        : { message: 'StashDB 配置已变更，本次修改未保存。已显示最新配置，请重新编辑。', error: true }
    }

    return () => (
      <form novalidate onSubmit={save}>
        <FieldGroup
          title="StashDB"
          resetLabel="恢复默认 Endpoint"
          resetDisabled={endpoint.value === DEFAULT_STASHDB_CONFIG.endpoint}
          onReset={() => editEndpoint(DEFAULT_STASHDB_CONFIG.endpoint)}
          class="[&>div:first-child]:gap-1 [&>div:first-child>div]:grow [&>div:first-child>div]:justify-between"
          v-slots={{
            actions: () => (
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
            ),
          }}
        >
          <FieldRow label="Endpoint" error={endpointError.value}>
            {({ id, describedBy, invalid }: FieldRowSlotProps) => (
              <Input
                id={id}
                size="sm"
                class="w-56 max-w-7/10 shrink-0"
                type="url"
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                autocomplete="off"
                spellcheck={false}
                modelValue={endpoint.value}
                onUpdate:modelValue={value => editEndpoint(String(value))}
              />
            )}
          </FieldRow>
          <FieldRow label="API Key">
            {({ id }: FieldRowSlotProps) => (
              <Input
                id={id}
                size="sm"
                class="w-56 max-w-7/10 shrink-0"
                type={showKey.value ? 'text' : 'password'}
                aria-describedby={keyDescription.value ? keyDescriptionId : undefined}
                autocomplete="off"
                spellcheck={false}
                modelValue={apiKey.value}
                onUpdate:modelValue={(value) => {
                  apiKey.value = String(value)
                  resetFeedback()
                }}
                v-slots={{
                  suffix: () => (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      shape="square"
                      aria-label={showKey.value ? '隐藏 API Key' : '显示 API Key'}
                      onClick={() => showKey.value = !showKey.value}
                    >
                      <Icon name={showKey.value ? I.PREVIEW_OFF : I.PREVIEW_ON} size="xs" aria-hidden="true" />
                    </Button>
                  ),
                }}
              />
            )}
          </FieldRow>
          <div class="flex min-h-13 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
            {connection.value?.status === 'connected'
              ? <SourceConnectionStatus status="connected" />
              : keyDescription.value && <p id={keyDescriptionId} class="ui-text-muted text-xs leading-5">{keyDescription.value}</p>}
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
