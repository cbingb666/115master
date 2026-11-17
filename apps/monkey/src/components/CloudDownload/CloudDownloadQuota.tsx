import { defineComponent } from 'vue'

const CloudDownloadQuota = defineComponent({
  name: 'CloudDownloadQuota',
  props: {
    surplus: Number,
    count: Number,
  },
  setup(props) {
    return () => (
      <div class="text-base-content/60 ms-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 text-xs sm:text-sm">
        <span>{`本月配额：剩 ${props.surplus ?? '—'} / 总 ${props.count ?? '—'} 个`}</span>
        <a class="link link-primary" href="https://vip.115.com/?c=601" target="_blank">购买配额</a>
      </div>
    )
  },
})

export default CloudDownloadQuota
