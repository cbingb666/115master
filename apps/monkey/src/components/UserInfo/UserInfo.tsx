import { Image, Popup } from '@115master/ui'
import { defineComponent, ref, shallowRef } from 'vue'
import { I, Icon } from '@/icons'
import { useUserAqStore } from '@/store/userAq'

/**
 * 用户信息组件
 */
export const UserInfo = defineComponent({
  name: 'UserInfo',
  setup: () => {
    const userInfo = useUserAqStore()
    const showDropdown = ref(false)
    const anchor = shallowRef<HTMLElement>()

    function toggleDropdown() {
      showDropdown.value = !showDropdown.value
    }

    return () => {
      // 加载状态
      if (userInfo.state?.state !== true || !userInfo.state.data) {
        return (
          <div class="text-base-content/70 flex items-center gap-2 px-4 py-2 text-sm">
            <div class="loading loading-spinner loading-sm" />
            <span class="hidden sm:inline">加载中...</span>
          </div>
        )
      }

      const data = userInfo.state.data

      return (
        <>
          <button
            ref={anchor}
            type="button"
            class="hover:bg-base-200/50 relative flex cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-4 py-2 text-left transition-colors ease-[var(--ui-ease-standard)]"
            aria-haspopup="dialog"
            aria-expanded={showDropdown.value}
            data-user-dropdown
            onClick={toggleDropdown}
          >
            {/* 用户头像（始终显示） */}
            <div class="shrink-0">
              <Image
                class="border-base-300 h-8 w-8 rounded-full border"
                src={data.face?.face_l || ''}
                alt={data.uname || '用户头像'}
                fit="cover"
                fallback={(
                  <div class="bg-primary/20 text-primary flex h-full w-full items-center justify-center text-sm font-semibold">
                    {data.uname?.charAt(0)?.toUpperCase() || 'U'}
                  </div>
                )}
              />
            </div>

            {/* 桌面端用户信息（直接显示） */}
            <div class="hidden min-w-0 flex-col sm:flex">
              <div class="text-base-content max-w-24 truncate text-sm font-medium">
                {data.uname || '未知用户'}
              </div>
              {data.vip?.is_vip && (
                <div class="text-base-content/70 flex items-center gap-1 text-xs">
                  <Icon name={I.STAR_RATING} class="text-warning" />
                  {data.vip.desc || 'VIP用户'}
                </div>
              )}
            </div>
          </button>

          <Popup
            open={showDropdown.value}
            anchor={anchor.value}
            placement="bottom-end"
            aria-label="用户信息"
            class="min-w-64 rounded-lg p-4"
            onUpdate:open={value => showDropdown.value = value}
          >
            {/* 用户信息 */}
            <div class="border-base-300 mb-3 flex flex-col gap-1 border-b pb-3">
              <div class="text-base-content text-base font-semibold">
                {data.uname || '未知用户'}
              </div>
              {data.vip?.is_vip && (
                <div class="text-base-content/70 flex items-center gap-1 text-sm">
                  <Icon name={I.STAR_RATING} class="text-warning" />
                  {data.vip.desc || 'VIP用户'}
                </div>
              )}
            </div>

            {/* 额外信息 */}
            <div class="flex flex-col gap-2">
              <div class="flex items-center justify-between text-sm">
                <span>用户ID：</span>
                <span>{data.uid}</span>
              </div>
              {data.vip?.is_vip && data.vip?.expire_str && (
                <div class="flex items-center justify-between text-sm">
                  <span>会员到期：</span>
                  <span>{data.vip.expire_str}</span>
                </div>
              )}
            </div>
          </Popup>
        </>
      )
    }
  },
})

export default UserInfo
