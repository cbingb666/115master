import type { PropType } from 'vue'
import { Button } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { hostMovieService } from '@/adapters/movieSource'
import { getEffectiveTmdbConfig, saveTmdb, tmdbConfigId, tmdbToken } from '@/preferences/tmdb'
import { PreferenceHelp } from './PreferenceHelp'
import { SourceApiKeyField } from './SourceApiKeyField'
import { SourceConnectionStatus } from './SourceConnectionStatus'

const tokenLabel = 'API Read Access Token'

interface ConnectionState { status: 'checking' | 'connected' | 'disconnected', controller?: AbortController }

const connectionErrors = {
  unauthorized: `身份验证失败，请检查 ${tokenLabel}。`,
  invalid: 'TMDB 响应异常，请稍后重试。',
  unreachable: '无法连接到 TMDB，请检查网络。',
}

export default defineComponent({
  name: 'TmdbPreferences',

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
    const saved = ref(tmdbConfigId())
    const effective = computed(() => {
      void saved.value
      return getEffectiveTmdbConfig()
    })
    const configured = computed(() => Boolean(saved.value) || effective.value.source === 'dev')
    const isExpanded = computed(() => props.expanded ?? localExpanded.value)
    const draft = ref(!saved.value && effective.value.source === 'dev' ? effective.value.token : '')
    const showKey = ref(false)
    const message = ref('')
    const failed = ref(false)
    const connection = shallowRef<ConnectionState>()
    const pending = computed(() => connection.value?.status === 'checking')

    function clearConnection() {
      if (connection.value?.controller)
        connection.value.controller.abort()
      connection.value = undefined
    }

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

    function toggleExpanded() {
      if (pending.value)
        return
      if (isExpanded.value) {
        clearConnection()
        message.value = ''
        failed.value = false
      }
      setExpanded(!isExpanded.value)
    }

    function resetDraft() {
      const nextEffective = effective.value
      draft.value = !saved.value && nextEffective.source === 'dev' ? nextEffective.token : ''
    }

    function cancelEdit() {
      clearConnection()
      message.value = ''
      failed.value = false
      resetDraft()
      setExpanded(false)
    }

    async function runConnection(token: string) {
      clearConnection()
      const controller = new AbortController()
      connection.value = { status: 'checking', controller }
      const result = await hostMovieService.testConnection('TMDB', { token }, controller.signal)
      if (controller.signal.aborted)
        return false
      if (result === 'connected') {
        connection.value = { status: 'connected' }
        return true
      }
      connection.value = { status: 'disconnected' }
      message.value = connectionErrors[result]
      failed.value = true
      return false
    }

    async function testConnection() {
      if (connection.value?.status === 'checking')
        return
      message.value = ''
      failed.value = false
      const token = draft.value.trim()
        || (saved.value ? (tmdbToken(saved.value) ?? '').trim() : effective.value.token.trim())
      if (!token) {
        message.value = `请先填写 ${tokenLabel}。`
        failed.value = true
        return
      }
      await runConnection(token)
    }

    async function saveDraft() {
      const value = draft.value.trim()
      if (!value) {
        if (configured.value) {
          setExpanded(false)
        }
        else {
          message.value = `请先填写 ${tokenLabel}。`
          failed.value = true
        }
        return
      }
      clearConnection()
      message.value = ''
      failed.value = false
      const status = saveTmdb(saved.value, value)
      if (status === 'failed') {
        failed.value = true
        message.value = `无法保存 ${tokenLabel}。`
        return
      }
      if (status === 'changed') {
        saved.value = tmdbConfigId()
        resetDraft()
        failed.value = true
        message.value = `其他标签页已更新 ${tokenLabel}，请重新输入。`
        return
      }
      saved.value = tmdbConfigId()
      draft.value = ''
      showKey.value = false
      const connected = await runConnection(value)
      if (connected)
        setExpanded(false)
    }

    async function removeKey() {
      clearConnection()
      const status = saveTmdb(saved.value, '')
      if (status === 'failed') {
        failed.value = true
        message.value = `无法清除 ${tokenLabel}。`
        return
      }
      if (status === 'changed') {
        saved.value = tmdbConfigId()
        resetDraft()
        failed.value = true
        message.value = `其他标签页已更新 ${tokenLabel}，请重新输入。`
        return
      }
      saved.value = tmdbConfigId()
      resetDraft()
      message.value = ''
      failed.value = false
      setExpanded(false)
    }

    onMounted(() => {
      if (saved.value && tmdbToken(saved.value))
        void testConnection()
    })
    onBeforeUnmount(clearConnection)

    return () => (
      <div data-source-config="TMDB">
        <div class="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
          <div class="flex min-w-0 flex-col gap-0.5">
            <span class="text-sm font-medium">TMDB</span>
            <span class="ui-text-muted text-xs">电影 · 剧集 · 动画</span>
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
                void saveDraft()
            }}
          >
            <SourceApiKeyField
              label={tokenLabel}
              value={draft.value}
              placeholder={configured.value ? '•••••••••••• 已保存' : `粘贴 ${tokenLabel}`}
              visible={showKey.value}
              onEdit={(value) => {
                draft.value = value
                clearConnection()
                message.value = ''
                failed.value = false
              }}
              onToggleVisibility={() => showKey.value = !showKey.value}
              help={(
                <PreferenceHelp title={`如何获取 ${tokenLabel}`}>
                  <p class="ui-text-muted px-3 py-3 text-sm sm:max-w-72">
                    登录 TMDB，在
                    <a class="link link-primary" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer">API 设置</a>
                    {`中申请开发者访问权限，复制 ${tokenLabel}。115Master 仅将其保存在本机脚本管理器中。`}
                  </p>
                </PreferenceHelp>
              )}
            />
            <div class="mt-3 flex flex-wrap items-center justify-end gap-2">
              {message.value && (
                <p role={failed.value ? 'alert' : 'status'} class={['mr-auto text-xs', failed.value ? 'text-error' : 'ui-text-muted']}>
                  {message.value}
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
