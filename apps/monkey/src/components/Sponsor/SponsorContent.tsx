import { I, Icon } from '@/icons'

export default function SponsorContent() {
  return (
    <div class="flex flex-col items-center gap-4 pt-6">
      <Icon name={I.SPONSOR} class="pt-2 pb-4 text-7xl"></Icon>
      <div class="text-base-content/80 text-md space-y-4 px-4 leading-relaxed">
        <p class="font-bold">从「这也太难用了」到「这样才顺手」，115Master 就是这么一点点长出来的。</p>
        <p>播放器磨顺了，下一站是文件浏览：少绕点路，少点几次，让找文件也能像看视频一样舒服。</p>
        <p>如果它替你省过时间、少添过堵，欢迎请作者喝杯咖啡。你负责用得顺手，我负责继续折腾。</p>
      </div>
    </div>
  )
}
