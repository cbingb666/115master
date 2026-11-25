import { Button, Image } from '@115master/ui'
import { format } from '@115master/utils'
import { defineComponent, ref } from 'vue'
import { showLogin } from '@/app/login'
import { useAppModal } from '@/app/modal'
import { I, Icon } from '@/icons'
import { useDriveSpaceInfoStore } from '@/store/driveSpaceInfo'
import { useUserAqStore } from '@/store/userAq'
import { drive115 } from '@/utils/drive115Instance'

const AccountPreferences = defineComponent({
  name: 'AccountPreferences',

  emits: {
    loggedOut: () => true,
  },

  setup(_, { emit }) {
    const modal = useAppModal()
    const user = useUserAqStore()
    const space = useDriveSpaceInfoStore()
    const busy = ref(false)
    const error = ref('')

    async function logout() {
      const confirmed = await modal.confirm({
        title: '退出登录',
        keepPreviousVisible: true,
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
          <div class="flex flex-col gap-7">
            <section>
              <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">账号信息</h3>
              <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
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
      const vip = data.vip
      const membership = vip?.is_vip == null
        ? '暂不可用'
        : !vip.is_vip
            ? '普通用户'
            : vip.desc?.trim() || (vip.is_forever ? '永久会员' : 'VIP 用户')
      const capacity = space.state?.state === true ? space.state.data?.space_info : undefined
      const capacityReady = !space.isLoading && !space.error && capacity
        && [capacity.all_total, capacity.all_use, capacity.all_remain].every(item => item && isNonNegativeNumber(item.size))

      return (
        <div class="flex min-h-full flex-col gap-7" data-account-preferences>
          <section>
            <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">账号信息</h3>
            <dl class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
              <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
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
                  <p class="text-base-content min-w-0 truncate text-sm">{displayName || '115 用户'}</p>
                </dd>
              </div>
              <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                <dt class="text-base-content min-w-0 flex-1 text-sm">UID</dt>
                <dd class="text-base-content min-w-0 truncate text-right text-sm tabular-nums">{uid}</dd>
              </div>
              <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                <dt class="text-base-content min-w-0 flex-1 text-sm">会员状态</dt>
                <dd class="text-base-content min-w-0 text-right text-sm">{membership}</dd>
              </div>
              {vip?.is_vip && !vip.is_forever && vip.expire_str && (
                <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <dt class="text-base-content min-w-0 flex-1 text-sm">会员到期</dt>
                  <dd class="text-base-content min-w-0 truncate text-right text-sm tabular-nums">{vip.expire_str}</dd>
                </div>
              )}
            </dl>
          </section>

          <section aria-label="网盘容量">
            <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">网盘容量</h3>
            <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
              {capacityReady && capacity
                ? (
                    <div class="py-3">
                      <dl class="grid grid-cols-3 gap-3">
                        {([
                          ['总容量', capacity.all_total],
                          ['已用容量', capacity.all_use],
                          ['剩余容量', capacity.all_remain],
                        ] as const).map(([label, value]) => (
                          <div key={label} class="min-w-0 text-center first:text-left last:text-right">
                            <dt class="ui-text-muted text-xs">{label}</dt>
                            <dd class="text-base-content mt-1 text-sm [overflow-wrap:anywhere] tabular-nums">
                              {value.size === 0 ? '0 B' : (typeof value.size_format === 'string' && value.size_format.trim()) || format.fileSize(value.size)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      {capacity.all_total.size > 0 && (
                        <progress class="progress progress-primary mt-3 block h-1 w-full" aria-label="网盘容量使用情况" max={capacity.all_total.size} value={capacity.all_use.size} />
                      )}
                    </div>
                  )
                : (
                    <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                      <span class="ui-text-muted text-sm" role="status">{space.isLoading ? '加载中…' : '暂不可用'}</span>
                      {!space.isLoading && (
                        <Button size="sm" variant="ghost" class="sm:rounded-lg" aria-label="重新加载网盘容量" onClick={() => space.execute()}>
                          重试
                        </Button>
                      )}
                    </div>
                  )}
            </div>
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

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}
