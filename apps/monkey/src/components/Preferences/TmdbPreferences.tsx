import type { FieldRowSlotProps } from '@115master/ui'
import { Button, FieldGroup, FieldRow, Input } from '@115master/ui'
import { defineComponent, ref } from 'vue'
import { saveTmdb, tmdbConfigId } from '@/preferences/tmdb'
import { PreferenceHelp } from './PreferenceHelp'

const tokenLabel = 'API Read Access Token'

export default defineComponent({
  name: 'TmdbPreferences',
  setup() {
    const saved = ref(tmdbConfigId())
    const draft = ref('')
    const message = ref('')
    const failed = ref(false)

    function save(value: string) {
      const status = saveTmdb(saved.value, value)
      failed.value = status !== 'saved'
      if (status === 'failed') {
        message.value = `无法保存 ${tokenLabel}。`
        return
      }
      saved.value = tmdbConfigId()
      draft.value = ''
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
                  message.value = ''
                }}
              />
            )}
          </FieldRow>
          <div class="flex min-h-13 flex-wrap items-center justify-between gap-2 py-2.5">
            <span class="ui-text-muted text-xs">{saved.value ? '已配置' : '未配置'}</span>
            <div class="ml-auto flex items-center gap-2">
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
