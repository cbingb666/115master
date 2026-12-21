import type { FieldRowSlotProps } from '@115master/ui'
import type { PropType } from 'vue'
import type { JavOrigins } from '@/preferences/jav'
import { Button, FieldGroup, FieldRow, Input } from '@115master/ui'
import { defineComponent, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { createHostJavBusClient, createHostJavDBClient } from '@/adapters/movieSource'
import { DEFAULT_JAV_ORIGINS, normalizeJavOrigin } from '@/preferences/jav'
import { userSettings } from '@/utils/userSettings'
import { SourceConnectionStatus } from './SourceConnectionStatus'

type ConnectionState
  = | { origin: string, status: 'checking', controller: AbortController }
    | { origin: string, status: 'connected' | 'disconnected' }

const sourceClients = {
  JavDB: createHostJavDBClient,
  JavBus: createHostJavBusClient,
}

export default defineComponent({
  name: 'MovieSourcePreferences',

  props: {
    source: { type: String as PropType<keyof JavOrigins>, required: true },
  },

  setup({ source }) {
    const defaultOrigin = DEFAULT_JAV_ORIGINS[source]
    const createClient = sourceClients[source]
    const origin = ref(userSettings.value.javOrigins[source])
    const originError = ref('')
    const connection = shallowRef<ConnectionState>()
    const feedback = ref<'saved' | 'failed'>()

    function clearConnection() {
      if (connection.value?.status === 'checking')
        connection.value.controller.abort()
      connection.value = undefined
    }

    function edit(value: string) {
      origin.value = value
      originError.value = ''
      feedback.value = undefined
      clearConnection()
    }

    function readDraft() {
      const target = normalizeJavOrigin(origin.value)
      originError.value = target ? '' : '请输入完整的 HTTP 或 HTTPS 主站地址（仅协议、主机和可选端口）。'
      return target
    }

    async function checkConnection(target: string) {
      clearConnection()
      const controller = new AbortController()
      connection.value = { origin: target, status: 'checking', controller }
      const connected = await createClient(target).testConnection(controller.signal)
      if (!controller.signal.aborted)
        connection.value = { origin: target, status: connected ? 'connected' : 'disconnected' }
    }

    function testConnection() {
      feedback.value = undefined
      const target = readDraft()
      if (target)
        void checkConnection(target)
    }

    function save(event: Event) {
      event.preventDefault()
      const target = readDraft()
      if (!target)
        return

      if (!userSettings.saveJavOrigin(source, target)) {
        feedback.value = 'failed'
        return
      }

      origin.value = target
      feedback.value = 'saved'
      if (connection.value?.origin !== target)
        void checkConnection(target)
    }

    onMounted(() => void checkConnection(origin.value))
    onBeforeUnmount(clearConnection)

    return () => (
      <form novalidate onSubmit={save}>
        <FieldGroup
          title={source}
          resetLabel="恢复默认主站地址"
          resetDisabled={origin.value === defaultOrigin}
          onReset={() => edit(defaultOrigin)}
        >
          <FieldRow label="主站地址" error={originError.value}>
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
                modelValue={origin.value}
                onUpdate:modelValue={value => edit(String(value))}
              />
            )}
          </FieldRow>
          <div class="flex min-h-13 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
            {connection.value && <SourceConnectionStatus status={connection.value.status} />}
            <div class="ml-auto flex items-center gap-2">
              <Button size="sm" type="button" variant="soft" loading={connection.value?.status === 'checking'} onClick={testConnection}>测试连接</Button>
              <Button size="sm" type="submit" color="primary">保存</Button>
            </div>
          </div>
        </FieldGroup>
        {feedback.value && (
          <p
            role={feedback.value === 'failed' ? 'alert' : 'status'}
            class={[feedback.value === 'failed' ? 'text-error' : 'ui-text-muted', 'mt-2 px-3 text-sm']}
          >
            {feedback.value === 'saved' ? '主站地址已保存。' : '无法保存主站地址，请重试。'}
          </p>
        )}
      </form>
    )
  },
})
