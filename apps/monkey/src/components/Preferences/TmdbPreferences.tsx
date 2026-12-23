import type { FieldRowSlotProps } from '@115master/ui'
import { Button, FieldGroup, FieldRow, Input } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, ref, shallowRef } from 'vue'
import { hostMovieService } from '@/adapters/movieSource'
import { getEffectiveTmdbConfig, saveTmdb, tmdbConfigId, tmdbToken } from '@/preferences/tmdb'
import { PreferenceHelp } from './PreferenceHelp'
import { SourceConnectionStatus } from './SourceConnectionStatus'

const tokenLabel = 'API Read Access Token'

type ConnectionState = { status: 'checking', controller: AbortController } | { status: 'connected' }

const connectionErrors = {
  unauthorized: `身份验证失败，请检查 ${tokenLabel}。`,
  invalid: 'TMDB 响应异常，请稍后重试。',
  unreachable: '无法连接到 TMDB，请检查网络。',
}

export default defineComponent({
  name: 'TmdbPreferences',
  setup() {
    const saved = ref(tmdbConfigId())
    const effective = computed(() => {
      void saved.value
      return getEffectiveTmdbConfig()
    })
    const draft = ref(!saved.value && effective.value.source === 'dev' ? effective.value.token : '')
    const message = ref('')
    const failed = ref(false)
    const connection = shallowRef<ConnectionState>()

    function clearConnection() {
      if (connection.value?.status === 'checking')
        connection.value.controller.abort()
      connection.value = undefined
    }

    onBeforeUnmount(clearConnection)

    async function testConnection() {
      if (connection.value?.status === 'checking')
        return
      clearConnection()
      message.value = ''
      failed.value = false
      const token = draft.value.trim()
        || (saved.value ? (tmdbToken(saved.value) ?? '').trim() : effective.value.token.trim())
      if (!token) {
        message.value = `请先填写 ${tokenLabel}。`
        failed.value = true
        return
      }
      const controller = new AbortController()
      connection.value = { status: 'checking', controller }
      const result = await hostMovieService.testConnection('TMDB', { token }, controller.signal)
      if (controller.signal.aborted)
        return
      if (result === 'connected') {
        connection.value = { status: 'connected' }
        return
      }
      connection.value = undefined
      message.value = connectionErrors[result]
      failed.value = true
    }

    function save(value: string) {
      clearConnection()
      const status = saveTmdb(saved.value, value)
      failed.value = status !== 'saved'
      if (status === 'failed') {
        message.value = `无法保存 ${tokenLabel}。`
        return
      }
      saved.value = tmdbConfigId()
      const nextEffective = getEffectiveTmdbConfig()
      draft.value = !saved.value && nextEffective.source === 'dev' ? nextEffective.token : ''
      message.value = status === 'changed'
        ? `其他标签页已更新 ${tokenLabel}，请重新输入。`
        : saved.value ? `${tokenLabel} 已保存。` : `${tokenLabel} 已清除。`
    }

    return () => (
      <form
        novalidate
        onSubmit={(event) => {
          event.preventDefault()
          if (draft.value.trim())
            save(draft.value)
        }}
      >
        <FieldGroup
          title="TMDB"
          v-slots={{
            actions: () => (
              <PreferenceHelp title={`如何获取 ${tokenLabel}`}>
                <p class="ui-text-muted px-3 py-3 text-sm sm:max-w-72">
                  登录 TMDB，在
                  <a class="link link-primary" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer">API 设置</a>
                  {`中申请开发者访问权限，复制 ${tokenLabel}。115Master 仅将其保存在本机脚本管理器中。`}
                </p>
              </PreferenceHelp>
            ),
          }}
        >
          <FieldRow label={tokenLabel}>
            {({ id }: FieldRowSlotProps) => (
              <Input
                id={id}
                size="sm"
                type="password"
                class="w-56 max-w-6/10 min-w-44"
                autocomplete="off"
                spellcheck={false}
                placeholder={saved.value ? '••••••••••••' : tokenLabel}
                modelValue={draft.value}
                onUpdate:modelValue={(value) => {
                  draft.value = String(value)
                  clearConnection()
                  message.value = ''
                  failed.value = false
                }}
              />
            )}
          </FieldRow>
          <div class="flex min-h-13 flex-wrap items-center justify-between gap-2 py-2.5">
            {connection.value?.status === 'connected'
              ? <SourceConnectionStatus status="connected" />
              : (
                  <span class="ui-text-muted text-xs">
                    {saved.value ? '已配置' : effective.value.source === 'dev' ? '已配置（开发环境）' : '未配置'}
                  </span>
                )}
            <div class="ml-auto flex items-center gap-2">
              <Button size="sm" type="button" variant="soft" loading={connection.value?.status === 'checking'} onClick={testConnection}>测试连接</Button>
              <Button size="sm" type="button" variant="soft" aria-label={`清除 ${tokenLabel}`} disabled={!saved.value} onClick={() => save('')}>清除</Button>
              <Button size="sm" type="submit" color="primary" disabled={!draft.value.trim()}>保存</Button>
            </div>
          </div>
        </FieldGroup>
        {message.value && <p class={['mt-2 px-3 text-sm', failed.value && 'text-error']} role={failed.value ? 'alert' : 'status'}>{message.value}</p>}
      </form>
    )
  },
})
