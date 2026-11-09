import { Empty, Image, StatusFeedback } from '@115master/ui'
import { format } from '@115master/utils'
import { useAsyncState, useElementVisibility } from '@vueuse/core'
import { computed, defineComponent, ref, watch } from 'vue'
import { clsx } from '@/utils/clsx'
import { errorFeedback } from '@/utils/errorFeedback'
import { createGMImageLoader } from '@/utils/imageLoader'
import { Jav, JavBus, JavDB } from '@/utils/jav'
import { MissAV } from '@/utils/jav/missAV'

/** 样式常量定义 */
const styles = clsx({
  // 容器样式
  container: {
    main: 'h-24 w-full px-20',
    content: 'group relative flex h-full items-center gap-1',
  },
  // 状态样式
  states: {
    error: 'flex flex-1 items-center justify-center',
    empty: 'flex flex-1 items-center justify-center',
  },
  // 封面样式
  cover: {
    container: 'flex h-24 w-36 items-center justify-center',
    link: 'block h-full w-full',
  },
  // 主要内容样式
  main: {
    container: 'flex flex-1 flex-col gap-2',
  },
  // 标题样式
  title: {
    container: 'text-md text-base-content/70 ml-2',
    link: 'hover:text-primary line-clamp-1 transition-colors ease-[var(--ui-ease-standard)] hover:underline',
  },
  // 内容样式
  content: {
    container: 'ml-2 flex flex-1 items-start gap-5',
    group: 'flex min-w-32 flex-col gap-0.5',
  },
  // 项目样式
  item: {
    container: 'flex items-start gap-2 text-xs',
    label: 'text-base-content/70 h-5 w-8 shrink-0',
    value: 'text-base-content/70 line-clamp-1 flex flex-1 flex-wrap gap-2',
    link: 'hover:text-primary transition-colors ease-[var(--ui-ease-standard)] hover:underline',
    badge: 'bg-base-200 hover:bg-base-200 rounded px-1 py-[1px] text-xs',
  },
  // 次要信息样式
  secondary: 'opacity-60',
  // 元信息样式
  meta: {
    avNumber: 'text-base-content/40 absolute right-4 bottom-2 text-xs',
  },
})

export default defineComponent({
  name: 'ExtInfo',

  props: {
    avNumber: {
      type: String,
      required: true,
    },
  },

  setup(props) {
    const javBus = new JavBus()
    const javDB = new JavDB()
    const missAV = new MissAV()

    const extInfoRef = ref<HTMLElement>()
    const extInfoRefVisible = useElementVisibility(extInfoRef, {
      once: true,
    })

    const extInfo = useAsyncState(
      async () => {
        const javs = [javBus, javDB, missAV]
        for (const jav of javs) {
          const info = await jav.getInfoByCache(props.avNumber)
          if (info) {
            return info
          }
        }

        for (const [index, jav] of Object.entries(javs)) {
          try {
            return await jav.getInfo(props.avNumber)
          }
          catch (error) {
            if (Number(index) === javs.length - 1) {
              if (error instanceof Jav.NotFound) {
                return null
              }
              throw error
            }
          }
        }
      },
      null,
      {
        immediate: false,
      },
    )

    const coverLoader = computed(() => {
      const referer = extInfo.state.value?.cover?.referer
      if (!referer)
        return undefined
      return createGMImageLoader({ referer })
    })

    watch(extInfoRefVisible, (visible) => {
      if (visible) {
        extInfo.execute(0)
      }
    })

    function renderContent() {
      if (extInfo.error.value) {
        return (
          <div class={styles.states.error}>
            <StatusFeedback status="error" size="xs" padded={false} {...errorFeedback(extInfo.error.value)} />
          </div>
        )
      }

      if (extInfo.isLoading.value || !extInfo.isReady.value) {
        return <div class="skeleton h-full w-full" />
      }

      const info = extInfo.state.value
      if (!info) {
        return (
          <div class={styles.states.empty}>
            <Empty description={`未找到番号 [${props.avNumber}] 信息`} size="sm" />
          </div>
        )
      }

      return (
        <>
          <div class={styles.cover.container}>
            <a href="javascript:void(0)" {...{ alt: info.title }} class={styles.cover.link}>
              <Image
                src={info.cover?.url ?? ''}
                alt={info.title ?? ''}
                loader={coverLoader.value}
                class="size-full"
              />
            </a>
          </div>

          <div class={styles.main.container}>
            <div class={styles.title.container}>
              <a
                href={info.detailUrl}
                target="_blank"
                title={info.title}
                {...{ alt: info.title }}
                class={styles.title.link}
              >
                {`${info.source} ${info.title ?? ''}`}
              </a>
            </div>

            <div class={styles.content.container}>
              <div class={styles.content.group}>
                <div class={styles.item.container}>
                  <span class={styles.item.label}>番号</span>
                  <span class={styles.item.value}>
                    {info.avNumber
                      ? (
                          <a
                            href={info.detailUrl}
                            target="_blank"
                            {...{ alt: info.title }}
                            class={styles.item.link}
                          >
                            {info.avNumber}
                          </a>
                        )
                      : '-'}
                  </span>
                </div>

                <div class={[styles.item.container, styles.secondary]}>
                  <span class={styles.item.label}>日期</span>
                  <span class={styles.item.value}>{info.date ? format.date(info.date) : '-'}</span>
                </div>

                <div class={[styles.item.container, styles.secondary]}>
                  <span class={styles.item.label}>时长</span>
                  <span class={styles.item.value}>{info.duration ? format.duration(info.duration) : '-'}</span>
                </div>
              </div>

              <div class={styles.content.group}>
                <div class={styles.item.container}>
                  <span class={styles.item.label}>演员</span>
                  <span class={styles.item.value}>
                    {info.actors?.map(actor => (
                      <a
                        key={actor.url}
                        href={actor.url}
                        target="_blank"
                        {...{ alt: actor.name }}
                        class={styles.item.link}
                      >
                        {actor.name}
                      </a>
                    )) ?? '-'}
                  </span>
                </div>

                <div class={[styles.item.container, styles.secondary]}>
                  <span class={styles.item.label}>导演</span>
                  <span class={styles.item.value}>
                    {info.director?.map(director => (
                      <a
                        key={director.url}
                        href={director.url}
                        target="_blank"
                        {...{ alt: director.name }}
                        class={styles.item.link}
                      >
                        {director.name}
                      </a>
                    )) ?? '-'}
                  </span>
                </div>

                {info.category && (
                  <div class={[styles.item.container, styles.secondary]}>
                    <span class={styles.item.label}>分类</span>
                    <span class={styles.item.value}>
                      {info.category.map(category => (
                        <a
                          key={category.url}
                          href={category.url}
                          target="_blank"
                          {...{ alt: category.name }}
                          class={styles.item.badge}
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

          <div class={styles.meta.avNumber}>{props.avNumber}</div>
        </>
      )
    }

    return () => (
      <div ref={extInfoRef} class={styles.container.main}>
        <div class={styles.container.content}>{renderContent()}</div>
      </div>
    )
  },
})
