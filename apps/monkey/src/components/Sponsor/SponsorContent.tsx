import { I, Icon } from '@/icons'

export default function SponsorContent() {
  return (
    <div class="flex flex-col items-center gap-4 pt-6">
      <Icon name={I.SPONSOR} class="pt-2 pb-4 text-7xl"></Icon>
      <p class="text-base-content/80 text-md px-4 leading-relaxed">如果 115Master 对你有帮助，欢迎赞助作者。</p>
    </div>
  )
}
