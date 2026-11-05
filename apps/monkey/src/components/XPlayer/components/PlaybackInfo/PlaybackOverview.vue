<template>
  <dl class="m-0 space-y-2">
    <div v-for="(value, label) in items" :key="label" :class="styles.row">
      <dt :class="styles.label">
        {{ label }}
      </dt>
      <dd :class="styles.value">
        {{ value }}
      </dd>
    </div>
    <div v-if="url" :class="styles.row">
      <dt :class="styles.label">
        视频源地址
      </dt>
      <dd :class="styles.value">
        <component
          :is="addressOverflows ? 'button' : 'div'"
          :type="addressOverflows ? 'button' : undefined"
          :aria-expanded="addressOverflows ? addressExpanded : undefined"
          :aria-label="addressOverflows ? (addressExpanded ? '收起视频源地址' : '展开视频源地址') : undefined"
          :aria-describedby="addressOverflows ? addressId : undefined"
          class="text-base-content/80 focus-visible:outline-primary relative block w-full min-w-0 rounded py-1 pr-7 text-left font-mono text-xs leading-6 focus-visible:outline-2 focus-visible:outline-offset-2"
          :class="addressOverflows ? 'cursor-pointer' : 'cursor-text'"
          @click="addressOverflows && (addressExpanded = !addressExpanded)"
        >
          <span
            :id="addressId"
            ref="addressText"
            class="block min-w-0 select-text"
            :class="addressExpanded
              ? 'whitespace-normal [overflow-wrap:anywhere]'
              : ['overflow-hidden whitespace-nowrap', addressOverflows && 'mask-[linear-gradient(to_right,#000_calc(100%_-_3rem),transparent)]']"
          >{{ url }}</span>
          <Icon
            v-if="addressOverflows"
            :name="I.EXPAND"
            size="sm"
            aria-hidden="true"
            class="text-base-content pointer-events-none absolute top-2 right-0"
            :class="addressExpanded && 'rotate-180'"
          />
        </component>
      </dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { ref, shallowRef, useId, watch } from 'vue'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'

const props = defineProps<{ items: Record<string, string>, url?: string }>()

const styles = clsx({
  row: 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]',
  label: 'text-base-content/70 min-w-0 [overflow-wrap:anywhere]',
  value: 'text-base-content m-0 min-w-0 [overflow-wrap:anywhere]',
})

const addressId = useId()
const addressText = shallowRef<HTMLElement>()
const addressExpanded = ref(false)
const addressOverflows = ref(false)

function measureAddress() {
  const element = addressText.value
  if (!element?.clientWidth)
    return
  const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
  addressOverflows.value = element.scrollWidth > element.clientWidth + 1
    || element.scrollHeight > lineHeight + 1
}

useResizeObserver(addressText, measureAddress)
watch(() => props.url, () => {
  addressExpanded.value = false
}, { flush: 'pre' })
watch(() => props.url, measureAddress, { flush: 'post' })
</script>
