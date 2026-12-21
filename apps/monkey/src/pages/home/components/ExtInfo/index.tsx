import { Empty, errorFeedback, Image, StatusFeedback } from '@115master/ui'
import { format } from '@115master/utils'
import { useAsyncState, useElementVisibility } from '@vueuse/core'
import { computed, defineComponent, onScopeDispose, ref, watch } from 'vue'
import { defaultOrder, hasSavedSelection, normalizeOrder, readSelection } from '@/gallery/preferences/order'
import { historySessionSignal, readUid } from '@/pages/video/data/historyAccount'
import { createGMImageLoader } from '@/utils/imageLoader'
import { Jav, JavBus, JavDB } from '@/utils/jav'
import { getAvNumber } from '@/utils/jav/fields'
import { userSettings } from '@/utils/userSettings'

/** 官方列表每行独立挂载，同一会话的所有预览共享一次账号核验。 */
const account = computed(() => readUid(historySessionSignal.value).catch(() => undefined))

async function previewOrder() {
  try {
    if (!hasSavedSelection())
      return defaultOrder
    const uid = await account.value
    const stored = uid && readSelection(uid)
    if (stored)
      return normalizeOrder(stored.order)
  }
  catch {}
  return defaultOrder
}

export default defineComponent({
  name: 'ExtInfo',

  props: {
    avNumber: {
      type: String,
      required: true,
    },
  },

  setup(props) {
    const extInfoRef = ref<HTMLElement>()
    const extInfoRefVisible = useElementVisibility(extInfoRef)
    let active: Jav[] | undefined
    onScopeDispose(() => active = undefined)

    const extInfo = useAsyncState(
      async () => {
        const { JavDB: javDBOrigin, JavBus: javBusOrigin } = userSettings.value.javOrigins
        const javs = [new JavDB(javDBOrigin), new JavBus(javBusOrigin)]
        active = javs
        const session = historySessionSignal.value
        const order = await previewOrder()
        if (session.aborted || active !== javs)
          return null
        javs.sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source))
        for (const jav of javs) {
          const info = await jav.getInfoByCache(props.avNumber)
          if (session.aborted || active !== javs || info)
            return info
        }

        for (const [index, jav] of javs.entries()) {
          try {
            const info = await jav.getInfo(props.avNumber)
            if (session.aborted || active !== javs || info)
              return info
          }
          catch (error) {
            if (session.aborted || active !== javs)
              return null
            if (index === javs.length - 1 && !(error instanceof Jav.NotFound))
              throw error
          }
        }
        return null
      },
      null,
      {
        immediate: false,
      },
    )

    const coverLoader = computed(() => {
      const referer = extInfo.state.value?.art?.landscape?.referer
      if (!referer)
        return undefined
      return createGMImageLoader({ referer })
    })

    function loadIfVisible() {
      if (extInfoRefVisible.value && !active)
        void extInfo.execute(0)
    }

    watch(extInfoRefVisible, loadIfVisible)
    onScopeDispose(userSettings.watch('javOrigins', () => {
      active = undefined
      loadIfVisible()
    }))

    function renderContent() {
      if (extInfo.error.value) {
        return (
          <div class="flex flex-1 items-center justify-center">
            <StatusFeedback status="error" layout="compact" padded={false} {...errorFeedback(extInfo.error.value)} />
          </div>
        )
      }

      if (extInfo.isLoading.value || !extInfo.isReady.value) {
        return <div class="skeleton h-full w-full" />
      }

      const info = extInfo.state.value
      if (!info) {
        return (
          <div class="flex flex-1 items-center justify-center">
            <Empty layout="compact" title={`未找到番号 [${props.avNumber}] 信息`} />
          </div>
        )
      }

      const avNumber = getAvNumber(info)
      return (
        <>
          <div class="flex h-24 w-36 items-center justify-center">
            <a href="javascript:void(0)" {...{ alt: info.title }} class="block h-full w-full">
              <Image
                src={info.art?.landscape?.url ?? ''}
                alt={info.title ?? ''}
                loader={coverLoader.value}
                class="size-full"
              />
            </a>
          </div>

          <div class="flex flex-1 flex-col gap-2">
            <div class="text-md text-base-content/70 ml-2">
              <a
                href={info.provider.detailUrl}
                target="_blank"
                title={info.title}
                {...{ alt: info.title }}
                class="hover:text-primary line-clamp-1 transition-colors ease-[var(--ui-ease-standard)] hover:underline"
              >
                {`${info.provider.name} ${info.title ?? ''}`}
              </a>
            </div>

            <div class="ml-2 flex flex-1 items-start gap-5">
              <div class="flex min-w-32 flex-col gap-0.5">
                <div class="flex items-start gap-2 text-xs">
                  <span class="text-base-content/70 h-5 w-8 shrink-0">番号</span>
                  <span class="text-base-content/70 line-clamp-1 flex flex-1 flex-wrap gap-2">
                    {avNumber
                      ? (
                          <a
                            href={info.provider.detailUrl}
                            target="_blank"
                            {...{ alt: info.title }}
                            class="hover:text-primary transition-colors ease-[var(--ui-ease-standard)] hover:underline"
                          >
                            {avNumber}
                          </a>
                        )
                      : '-'}
                  </span>
                </div>

                <div class="flex items-start gap-2 text-xs opacity-60">
                  <span class="text-base-content/70 h-5 w-8 shrink-0">日期</span>
                  <span class="text-base-content/70 line-clamp-1 flex flex-1 flex-wrap gap-2">{info.premiered ?? '-'}</span>
                </div>

                <div class="flex items-start gap-2 text-xs opacity-60">
                  <span class="text-base-content/70 h-5 w-8 shrink-0">时长</span>
                  <span class="text-base-content/70 line-clamp-1 flex flex-1 flex-wrap gap-2">{format.duration(info.runtime) || '-'}</span>
                </div>
              </div>

              <div class="flex min-w-32 flex-col gap-0.5">
                <div class="flex items-start gap-2 text-xs">
                  <span class="text-base-content/70 h-5 w-8 shrink-0">演员</span>
                  <span class="text-base-content/70 line-clamp-1 flex flex-1 flex-wrap gap-2">
                    {info.actors?.map(actor => (
                      <a
                        key={actor.url}
                        href={actor.url}
                        target="_blank"
                        {...{ alt: actor.name }}
                        class="hover:text-primary transition-colors ease-[var(--ui-ease-standard)] hover:underline"
                      >
                        {actor.name}
                      </a>
                    )) ?? '-'}
                  </span>
                </div>

                <div class="flex items-start gap-2 text-xs opacity-60">
                  <span class="text-base-content/70 h-5 w-8 shrink-0">导演</span>
                  <span class="text-base-content/70 line-clamp-1 flex flex-1 flex-wrap gap-2">
                    {info.directors?.map(director => (
                      <a
                        key={director.url}
                        href={director.url}
                        target="_blank"
                        {...{ alt: director.name }}
                        class="hover:text-primary transition-colors ease-[var(--ui-ease-standard)] hover:underline"
                      >
                        {director.name}
                      </a>
                    )) ?? '-'}
                  </span>
                </div>

                {info.genres && (
                  <div class="flex items-start gap-2 text-xs opacity-60">
                    <span class="text-base-content/70 h-5 w-8 shrink-0">分类</span>
                    <span class="text-base-content/70 line-clamp-1 flex flex-1 flex-wrap gap-2">
                      {info.genres.map(category => (
                        <a
                          key={category.url}
                          href={category.url}
                          target="_blank"
                          {...{ alt: category.name }}
                          class="bg-base-200 hover:bg-base-200 rounded px-1 py-[1px] text-xs"
                        >
                          {category.name}
                        </a>
                      ))}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div class="text-base-content/40 absolute right-4 bottom-2 text-xs">{props.avNumber}</div>
        </>
      )
    }

    return () => (
      <div ref={extInfoRef} class="h-24 w-full px-20">
        <div class="group relative flex h-full items-center gap-1">{renderContent()}</div>
      </div>
    )
  },
})
