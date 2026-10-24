import { Button, Image } from '@115master/ui'
import { defineComponent, ref } from 'vue'
import { showLogin } from '@/app/login'
import { useAppModal } from '@/app/modal'
import { I, Icon } from '@/icons'
import { useUserAqStore } from '@/store/userAq'
import { drive115 } from '@/utils/drive115Instance'
import { preferenceStyles } from './preferenceStyles'

const AccountPreferences = defineComponent({
  name: 'AccountPreferences',

  emits: {
    loggedOut: () => true,
  },

  setup(_, { emit }) {
    const modal = useAppModal()
    const user = useUserAqStore()
    const busy = ref(false)
    const error = ref('')

    async function logout() {
      const confirmed = await modal.confirm({
        title: '退出登录',
        content: '确定要退出账号吗？',
        confirmText: '确定',
        cancelText: '取消',
      })

      if (!confirmed)
        return

      busy.value = true
      error.value = ''
      try {
        await drive115.auth.logout()
        emit('loggedOut')
        await showLogin('已退出登录，请重新登录。')
      }
      catch (cause) {
        error.value = cause instanceof Error ? cause.message : '退出登录失败，请稍后重试'
      }
      finally {
        busy.value = false
      }
    }

    return () => {
      const data = user.state?.data

      if (!data) {
        return (
          <div class={preferenceStyles.page}>
            <section>
              <h3 class={preferenceStyles.sectionTitle}>账号信息</h3>
              <div class={preferenceStyles.group}>
                <div class="flex min-h-40 flex-col items-center justify-center gap-3 py-5 text-center">
                  {user.isLoading
                    ? (
                        <>
                          <span class="loading loading-spinner loading-md text-primary" />
                          <p class="ui-text-muted text-sm">正在加载账号信息…</p>
                        </>
                      )
                    : (
                        <>
                          <Icon name={I.ERROR} class="text-error text-2xl" aria-hidden="true" />
                          <p class="ui-text-muted text-sm">
                            {user.error instanceof Error ? user.error.message : '账号信息加载失败'}
                          </p>
                          <Button class="sm:rounded-lg" size="sm" variant="soft" onClick={() => user.execute()}>重新加载</Button>
                        </>
                      )}
                </div>
              </div>
            </section>
          </div>
        )
      }

      const uid = String(data.uid)
      const name = data.uname?.trim()
      const displayName = name && name !== uid ? name : ''

      return (
        <div class={[preferenceStyles.page, 'h-full']} data-account-preferences>
          <section>
            <h3 class={preferenceStyles.sectionTitle}>账号信息</h3>
            <dl class={preferenceStyles.group}>
              <div class={preferenceStyles.row}>
                <dt class="sr-only">账号</dt>
                <dd class="flex min-w-0 items-center gap-3">
                  <Image
                    class="size-8 shrink-0 rounded-full"
                    src={data.face?.face_l || ''}
                    alt={displayName || '115 用户头像'}
                    fit="cover"
                    fallback={(
                      <div class="bg-primary/15 text-primary flex size-full items-center justify-center text-sm font-medium">
                        {displayName.charAt(0).toUpperCase() || 'U'}
                      </div>
                    )}
                  />
                  <div class="min-w-0">
                    {displayName && <p class="text-base-content truncate text-sm">{displayName}</p>}
                    <p class={['ui-text-muted flex items-center gap-1 text-xs', displayName && 'mt-0.5']}>
                      {data.vip?.is_vip && <Icon name={I.STAR_RATING} size="xs" class="text-warning shrink-0" aria-hidden="true" />}
                      {data.vip?.is_vip ? (data.vip.desc || 'VIP 用户') : '普通用户'}
                    </p>
                  </div>
                </dd>
              </div>
              <div class={preferenceStyles.row}>
                <dt class={preferenceStyles.label}>UID</dt>
                <dd class="text-base-content min-w-0 truncate text-right text-sm tabular-nums">{uid}</dd>
              </div>
              {data.vip?.is_vip && data.vip.expire_str && (
                <div class={preferenceStyles.row}>
                  <dt class={preferenceStyles.label}>会员到期</dt>
                  <dd class="text-base-content min-w-0 truncate text-right text-sm tabular-nums">{data.vip.expire_str}</dd>
                </div>
              )}
            </dl>
          </section>

          <section class="mt-auto flex justify-end pt-4">
            <Button
              class="sm:rounded-lg"
              size="sm"
              variant="solid"
              loading={busy.value}
              onClick={() => logout()}
            >
              <Icon name={I.LOGOUT} size="sm" aria-hidden="true" />
              退出登录
            </Button>
          </section>

          {error.value && (
            <div class="bg-error/10 text-error rounded-lg px-3 py-2 text-sm" role="alert">
              {error.value}
            </div>
          )}
        </div>
      )
    }
  },
})

export default AccountPreferences
