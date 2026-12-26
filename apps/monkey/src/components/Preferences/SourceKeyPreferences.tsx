import type { PropType } from 'vue'
import type { KeySourceName } from '@/gallery/preferences'
import { DEFAULT_CATEGORY_SOURCE_ORDERS, MEDIA_CATEGORY_LABELS, SCRAPABLE_MEDIA_CATEGORIES } from '@115master/movie-source'
import { Button, Dialog, FieldGroup, Input } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, ref, shallowRef, Teleport, useId, watch } from 'vue'
import { hostMovieService } from '@/adapters/movieSource'
import { useGallerySettings } from '@/gallery/preferences'
import { DEFAULT_STASHDB_CONFIG, getEffectiveStashDBConfig, normalizeStashDBEndpoint } from '@/preferences/stashDB'
import { getEffectiveThePornDBConfig, readThePornDB, saveThePornDB } from '@/preferences/thePornDB'
import { getEffectiveTmdbConfig, saveTmdb } from '@/preferences/tmdb'
import { userSettings } from '@/utils/userSettings'
import { usePreferencesDialogState } from './dialog'
import { PreferenceHelp } from './PreferenceHelp'

type SaveKey = (secret: string, endpoint: string) => 'saved' | 'changed' | 'failed'

interface KeySettings {
  secret: string
  revision?: string
  removable: boolean
  endpoint: string
  save: SaveKey
}

const keyHelp = {
  TMDB: { label: 'API Read Access Token', url: 'https://www.themoviedb.org/settings/api' },
  StashDB: { label: 'API Key', url: 'https://guidelines.stashdb.org/docs/faq_getting-started/stashdb/accessing-stashdb/' },
  ThePornDB: { label: 'API Key', url: 'https://theporndb.net/user/api-tokens' },
}

export function sourceKeyCategories(source: KeySourceName) {
  return SCRAPABLE_MEDIA_CATEGORIES
    .filter(category => DEFAULT_CATEGORY_SOURCE_ORDERS[category].includes(source))
    .map(category => MEDIA_CATEGORY_LABELS[category])
    .join('、')
}

function readKey(source: KeySourceName): KeySettings | undefined {
  if (source === 'TMDB') {
    const effective = getEffectiveTmdbConfig()
    const id = effective.source === 'saved' ? effective.configId : undefined
    return {
      secret: effective.token,
      revision: effective.configId,
      removable: Boolean(id),
      endpoint: '',
      save: secret => saveTmdb(id, secret),
    }
  }
  if (source === 'StashDB') {
    const saved = userSettings.readStashDB()
    if (saved) {
      return {
        secret: getEffectiveStashDBConfig(saved).apiKey,
        removable: Boolean(saved.apiKey),
        endpoint: saved.endpoint,
        save: (apiKey, endpoint) => userSettings.saveStashDB(saved, { endpoint, apiKey }).status,
      }
    }
    return
  }
  const saved = readThePornDB()
  if (saved) {
    return {
      secret: getEffectiveThePornDBConfig(saved).apiKey,
      removable: Boolean(saved.apiKey),
      endpoint: '',
      save: apiKey => saveThePornDB(saved, { apiKey }).status,
    }
  }
}

function validateKey(source: KeySourceName, secret: string, endpoint: string, signal: AbortSignal) {
  if (source === 'TMDB')
    return hostMovieService.testConnection(source, { token: secret }, signal)
  if (source === 'StashDB')
    return hostMovieService.testConnection(source, { endpoint, apiKey: secret }, signal)
  return hostMovieService.testConnection(source, { apiKey: secret }, signal)
}

export default defineComponent({
  name: 'SourceKeyPreferences',
  props: {
    source: { type: String as PropType<KeySourceName>, required: true },
  },
  emits: { back: () => true },
  setup({ source }, { emit }) {
    const settings = useGallerySettings()
    const saved = shallowRef(readKey(source))
    const endpoint = ref(saved.value?.endpoint ?? '')
    const draft = ref<string>()
    const visible = ref(false)
    const advanced = ref(false)
    const confirmRemove = ref(false)
    const error = ref('')
    const verified = ref(false)
    const pending = shallowRef<AbortController>()
    const inputId = useId()
    const info = keyHelp[source]
    const categories = sourceKeyCategories(source)
    const configured = computed(() => settings.available.some(site => site.name === source))
    const editing = computed(() => !saved.value?.secret || draft.value !== undefined)

    function cancelValidation() {
      pending.value?.abort()
      pending.value = undefined
    }

    onBeforeUnmount(cancelValidation)
    watch(usePreferencesDialogState().visible, (open) => {
      if (!open)
        cancelValidation()
    }, { flush: 'sync' })
    watch(() => settings.permission.uid, () => {
      cancelValidation()
      reload()
      error.value = ''
      confirmRemove.value = false
    }, { flush: 'sync' })

    function reload() {
      saved.value = readKey(source)
      endpoint.value = saved.value?.endpoint ?? ''
      draft.value = undefined
      visible.value = false
      verified.value = false
    }

    function updateDraft(value: string | undefined) {
      draft.value = value
      visible.value = false
      verified.value = false
      error.value = ''
    }

    function save(secret: string, target: string) {
      const status = saved.value?.save(secret, target)
      if (status === 'saved') {
        reload()
        return true
      }
      if (status === 'changed')
        reload()
      error.value = status === 'changed' ? '配置已在别处更新，请重新编辑。' : '保存失败，请重试。'
      return false
    }

    async function submit() {
      const current = saved.value
      if (pending.value || !current)
        return
      verified.value = false
      error.value = ''
      const target = source === 'StashDB' ? normalizeStashDBEndpoint(endpoint.value) : ''
      if (target === undefined || (source === 'StashDB' && !target.startsWith('https://'))) {
        error.value = '请输入 HTTPS 服务地址，地址中不能带用户名或密码。'
        return
      }
      const secret = (draft.value ?? (target === current.endpoint ? current.secret : '')).trim()
      if (!secret) {
        error.value = `请填写 ${info.label}。`
        return
      }
      const controller = new AbortController()
      pending.value = controller
      try {
        const result = await validateKey(source, secret, target, controller.signal).catch(() => 'unreachable')
        if (controller.signal.aborted)
          return
        if (result !== 'connected') {
          const problem = result === 'unauthorized' || result === 'invalid' ? '密钥无效。' : '无法连接，请重试。'
          error.value = current.secret ? `${problem}原有配置仍在使用。` : problem
          return
        }
        if (draft.value !== undefined || target !== current.endpoint) {
          if (!save(secret, target))
            return
        }
        else {
          const latest = readKey(source)
          if (latest?.secret !== current.secret || latest.endpoint !== current.endpoint || latest.revision !== current.revision) {
            reload()
            error.value = '配置已在别处更新，请重新验证。'
            return
          }
        }
        if (!current.secret)
          emit('back')
        else
          verified.value = true
      }
      finally {
        if (pending.value === controller)
          pending.value = undefined
      }
    }

    function remove() {
      if (pending.value || !saved.value?.removable)
        return
      confirmRemove.value = false
      save('', saved.value.endpoint)
    }

    return () => (
      <form
        data-source-config={source}
        class="flex flex-col gap-4"
        novalidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <FieldGroup title={`适用于${categories}`}>
          {{
            actions: () => <span class="ui-text-muted text-xs">{configured.value ? '已配置' : '未设置'}</span>,
            default: () => (
              <div class="flex flex-col gap-2 py-3">
                <div class="flex flex-wrap items-center gap-2">
                  <label for={inputId} class="text-sm">{info.label}</label>
                  <PreferenceHelp title="获取密钥">
                    <p class="p-3 text-sm sm:max-w-72">
                      {`在 \${source} 的`}
                      <a class="link link-primary" href={info.url} target="_blank" rel="noopener noreferrer">账号设置</a>
                      中创建并复制密钥。
                    </p>
                  </PreferenceHelp>
                  {saved.value?.secret && (
                    <Button
                      size="xs"
                      variant="ghost"
                      color="primary"
                      type="button"
                      class="ml-auto"
                      disabled={!!pending.value}
                      onClick={() => {
                        if (editing.value)
                          endpoint.value = saved.value?.endpoint ?? ''
                        updateDraft(editing.value ? undefined : '')
                      }}
                    >
                      {editing.value ? '撤销更换' : '更换密钥'}
                    </Button>
                  )}
                </div>
                <Input
                  id={inputId}
                  class="w-full min-w-0"
                  type={visible.value ? 'text' : 'password'}
                  placeholder={configured.value && !editing.value ? '•••• ••••' : '输入密钥'}
                  modelValue={draft.value ?? (visible.value ? saved.value?.secret : '')}
                  readonly={!editing.value}
                  disabled={!saved.value || !!pending.value}
                  aria-invalid={error.value ? true : undefined}
                  autocomplete="off"
                  spellcheck={false}
                  onUpdate:modelValue={(value) => {
                    draft.value = String(value)
                    error.value = ''
                  }}
                  v-slots={{ suffix: () => (
                    <Button
                      size="xs"
                      type="button"
                      variant="ghost"
                      color="primary"
                      disabled={!(draft.value ?? saved.value?.secret) || !!pending.value}
                      onClick={() => visible.value = !visible.value}
                    >
                      {visible.value ? '隐藏' : '显示'}
                    </Button>
                  ) }}
                />
                {error.value && <p role="alert" class="text-error text-xs">{error.value}</p>}
                {!saved.value && <p role="alert" class="text-error text-xs">无法读取配置。</p>}
              </div>
            ),
            footer: () => (
              <p class="ui-text-muted px-2 pt-2 text-xs">
                {configured.value ? '更换后保留各分类设置。' : '验证通过后，适用分类会自动启用此来源。'}
              </p>
            ),
          }}
        </FieldGroup>
        {source === 'StashDB' && (
          <FieldGroup>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              class="justify-start"
              aria-expanded={advanced.value}
              disabled={!!pending.value}
              onClick={() => advanced.value = !advanced.value}
            >
              自定义服务地址
            </Button>
            {advanced.value && (
              <div class="flex flex-col gap-2 py-3">
                <div class="flex items-center justify-between gap-2">
                  <label for={`${inputId}-endpoint`} class="text-sm">Endpoint</label>
                  <Button
                    size="xs"
                    type="button"
                    variant="ghost"
                    disabled={!!pending.value}
                    onClick={() => {
                      endpoint.value = DEFAULT_STASHDB_CONFIG.endpoint
                      updateDraft('')
                    }}
                  >
                    恢复默认
                  </Button>
                </div>
                <Input
                  id={`${inputId}-endpoint`}
                  class="w-full"
                  type="url"
                  modelValue={endpoint.value}
                  disabled={!!pending.value}
                  onUpdate:modelValue={(value) => {
                    endpoint.value = String(value)
                    updateDraft('')
                  }}
                />
              </div>
            )}
          </FieldGroup>
        )}
        <div class="flex flex-wrap items-center justify-end gap-2">
          {saved.value?.removable && (
            <Button
              size="sm"
              type="button"
              variant="ghost"
              color="error"
              class="mr-auto"
              disabled={!!pending.value}
              onClick={() => confirmRemove.value = true}
            >
              移除密钥…
            </Button>
          )}
          <Button size="sm" type="button" variant="soft" class="rounded-full" onClick={() => emit('back')}>取消</Button>
          <Button size="sm" type="submit" color="primary" class="rounded-full" loading={!!pending.value} disabled={!saved.value || !!pending.value}>
            {pending.value ? '验证中…' : configured.value ? (editing.value ? '验证并更换' : '重新验证') : '验证并配置'}
          </Button>
        </div>
        {verified.value && <p role="status" class="ui-text-muted text-right text-xs">验证通过。</p>}
        <Teleport to="body">
          <Dialog
            open={confirmRemove.value}
            title={`移除 ${source} 密钥？`}
            size="sm"
            keepPreviousVisible
            onUpdate:open={open => confirmRemove.value = open}
          >
            {{
              default: () => <p class="ui-text-muted text-sm">{`${source} 将从${categories}中移除。其他来源的顺序和已有的影片资料会保留。`}</p>,
              actions: () => (
                <>
                  <Button size="sm" variant="soft" onClick={() => confirmRemove.value = false}>取消</Button>
                  <Button size="sm" color="error" onClick={remove}>移除密钥</Button>
                </>
              ),
            }}
          </Dialog>
        </Teleport>
      </form>
    )
  },
})
