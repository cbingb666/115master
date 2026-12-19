import { Button, FieldGroup, FieldRow, Image, Loading, Skeleton } from '@115master/ui'
import { format } from '@115master/utils'
import { defineComponent, ref } from 'vue'
import { showLogin } from '@/app/login'
import { useAppModal } from '@/app/modal'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { I, Icon } from '@/icons'
import { useDriveSpaceInfoStore } from '@/store/driveSpaceInfo'
import { useUserAqStore } from '@/store/userAq'
import { useTransferPreference } from '@/transfers/useTransferPreference'
import { drive115 } from '@/utils/drive115Instance'

const AccountPreferences = defineComponent({
  name: 'AccountPreferences',

  emits: {
    loggedOut: () => true,
  },

  setup(_, { emit }) {
    const modal = useAppModal()
    const user = useUserAqStore()
    const browser = useFileBrowserDialog()
    const transfer = useTransferPreference()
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
            <FieldGroup title="账号信息">
              {user.isLoading
                ? (
                    <div role="status">
                      <span class="sr-only">正在加载账号信息…</span>
                      <div class="divide-base-content/6 divide-y" aria-hidden="true">
                        <div class="flex min-h-13 items-center gap-3 py-2.5">
                          <Skeleton shape="circle" class="size-8 shrink-0" />
                          <Skeleton shape="line" class="h-3.5 w-32" />
                        </div>
                        <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                          <Skeleton shape="line" class="h-3.5 w-12" />
                          <Skeleton shape="line" class="h-3.5 w-24" />
                        </div>
                        <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                          <Skeleton shape="line" class="h-3.5 w-16" />
                          <Skeleton shape="line" class="h-3.5 w-20" />
                        </div>
                      </div>
                    </div>
                  )
                : (
                    <div class="flex min-h-40 flex-col items-center justify-center gap-3 py-5 text-center">
                      <Icon name={I.ERROR} class="text-error text-2xl" aria-hidden="true" />
                      <p class="ui-text-muted text-sm">
                        {user.error instanceof Error ? user.error.message : '账号信息加载失败'}
                      </p>
                      <Button class="sm:rounded-lg" size="sm" variant="soft" onClick={() => user.execute()}>重新加载</Button>
                    </div>
                  )}
            </FieldGroup>
          </div>
        )
      }

      const uid = String(data.uid)
      const target = transfer.destination.value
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
        <div class="flex min-h-full flex-1 flex-col gap-7" data-account-preferences>
          <FieldGroup title="账号信息" as="dl">
            <FieldRow label="账号" srOnlyLabel>
              {() => (
                <div class="flex min-w-0 items-center gap-3">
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
                </div>
              )}
            </FieldRow>
            <FieldRow label="UID">
              {() => <span class="text-base-content block truncate text-right text-sm tabular-nums">{uid}</span>}
            </FieldRow>
            <FieldRow label="会员状态">
              {() => <span class="text-base-content block text-right text-sm">{membership}</span>}
            </FieldRow>
            {vip?.is_vip && !vip.is_forever && vip.expire_str && (
              <FieldRow label="会员到期">
                {() => <span class="text-base-content block truncate text-right text-sm tabular-nums">{vip.expire_str}</span>}
              </FieldRow>
            )}
          </FieldGroup>

          <FieldGroup title="全局默认目录" label="全局默认目录">
            <div class="flex items-center gap-3 py-3">
              <div class="min-w-0 flex-1">
                <p class="text-sm [overflow-wrap:anywhere]">{target.reason || target.path.map(item => item.name).join(' / ')}</p>
                <p class="ui-text-muted mt-1 text-xs">侧边栏的上传和离线下载共用此目录，仅对本机当前账号生效。</p>
              </div>
              <Button
                class="shrink-0 sm:rounded-lg"
                size="sm"
                variant="soft"
                disabled={!data.uid || transfer.saving.value}
                onClick={() => transfer.choose(browser.pick)}
              >
                {target.cid ? '更改' : '选择目录'}
              </Button>
            </div>
            {transfer.error.value && <p role="alert" class="text-error pb-2 text-sm">{transfer.error.value}</p>}
          </FieldGroup>

          <FieldGroup title="网盘容量" label="网盘容量">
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
                            {value.size === 0 ? '0 KB' : (typeof value.size_format === 'string' && value.size_format.trim()) || format.fileSize(value.size)}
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
                    {space.isLoading
                      ? <Loading variant="text" size="sm" label="加载中…" />
                      : <span class="ui-text-muted text-sm" role="status">暂不可用</span>}
                    {!space.isLoading && (
                      <Button size="sm" variant="ghost" class="sm:rounded-lg" aria-label="重新加载网盘容量" onClick={() => space.execute()}>
                        重试
                      </Button>
                    )}
                  </div>
                )}
          </FieldGroup>

          <section class="mt-auto flex flex-col gap-3 pt-4 sm:items-end">
            {error.value && (
              <div class="bg-error/10 text-error w-full rounded-xl px-3 py-2 text-sm sm:rounded-lg" role="alert">
                {error.value}
              </div>
            )}
            <Button
              class="max-sm:btn-md w-full sm:w-auto sm:rounded-lg"
              size="sm"
              variant="soft"
              loading={busy.value}
              onClick={() => logout()}
            >
              <Icon name={I.LOGOUT} size="sm" aria-hidden="true" />
              退出登录
            </Button>
          </section>
        </div>
      )
    }
  },
})

export default AccountPreferences

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}
