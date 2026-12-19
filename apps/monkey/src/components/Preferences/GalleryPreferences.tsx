import type { FieldRowSlotProps } from '@115master/ui'
import type { GallerySite } from '@/gallery/preferences'
import { Button, FieldGroup, FieldRow, Switch } from '@115master/ui'
import { defineComponent, ref, watch } from 'vue'
import { supportedSite, useGallerySettings } from '@/gallery/preferences'
import { galleryDraft, usePreferencesDialogState } from './dialog'

const rows = [
  ['nfo', '读取同目录 NFO', '仅向网盘及其分发服务发送父目录标识、排序、分页和文件提取码，读取唯一匹配的资料与同级配图。本机解析，不访问外链和其他目录。'],
  ['online', '使用在线影片资料', '仅在 NFO 关闭或确认无剧照时，按下方顺序发送文件名中识别的影片编号，读取对应详情和图片。站点和图床可见 IP。不发送文件名、路径、网盘标识、凭据、来源页、NFO、原片或指纹。'],
  ['frames', '自动补帧', '确认不足五张时，按播放标识向网盘播放服务读取已有转码清单和必要分片，在本机补帧。不读原片，不发起转码。关闭后仍可主动快览和播放。'],
  ['hover', '悬停快览', '默认手动。桌面悬停封面 550 毫秒后按播放标识向网盘播放服务取流，流量另计。触屏、省流、弱网、低配或减少动态效果时仅手动。'],
  ['saveData', '省流模式', '每行最多新取一张画面，优先复用已有封面，快览仅手动。'],
] as const

export default defineComponent({
  name: 'GalleryPreferences',
  setup() {
    const settings = useGallerySettings()
    const { visible } = usePreferencesDialogState()
    const pending = galleryDraft.value
    const draft = ref(pending?.revision === settings.permission.revision ? pending.preferences : copyPreferences())
    function copyPreferences() {
      const saved = settings.permission.preferences
      return { ...saved, sites: [...saved.sites] }
    }
    const feedback = ref('')
    function reset() {
      draft.value = copyPreferences()
      galleryDraft.value = undefined
      feedback.value = ''
    }
    watch([() => settings.permission, visible], reset, { flush: 'sync' })
    watch(draft, (preferences) => {
      if (visible.value)
        galleryDraft.value = { revision: settings.permission.revision, preferences }
    }, { deep: true, flush: 'sync' })
    watch(() => settings.available, () => {
      draft.value.sites = draft.value.sites.filter(site => settings.available.some(next => next.name === site.name && next.origin === site.origin))
    }, { immediate: true, flush: 'sync' })
    function move(index: number, delta: number) {
      const sites = draft.value.sites
      sites.splice(index + delta, 0, ...sites.splice(index, 1))
      feedback.value = ''
    }

    function renderSite(site: GallerySite) {
      const selected = draft.value.sites
      const index = selected.findIndex(item => item.name === site.name)
      return (
        <div key={site.name} class="flex flex-wrap items-center gap-2 py-2">
          <label class="min-w-0 flex-1 basis-48 text-sm wrap-anywhere">
            <input
              type="checkbox"
              class="mr-2"
              disabled={!supportedSite(site) || !settings.permission.uid}
              checked={index >= 0}
              onChange={() => {
                if (index < 0)
                  selected.push(site)
                else
                  selected.splice(index, 1)
                feedback.value = ''
              }}
            />
            {site.name}
            <span class="ui-text-muted mt-1 block text-xs">
              {site.origin}
              {supportedSite(site) ? ` · ${site.name === 'JavDB' ? '编号查询及站内详情' : '编号详情'} · 图床为本站${site.images.slice(1).map(origin => `及 ${origin}`).join('')}` : ' · 仅支持 HTTPS'}
            </span>
          </label>
          {index >= 0 && (
            <div class="ml-auto flex gap-1">
              <Button size="sm" variant="soft" aria-label={`上移 ${site.name}`} disabled={!index} onClick={() => move(index, -1)}>上移</Button>
              <Button size="sm" variant="soft" aria-label={`下移 ${site.name}`} disabled={index === selected.length - 1} onClick={() => move(index, 1)}>下移</Button>
            </div>
          )}
        </div>
      )
    }
    return () => (
      <FieldGroup title="长廊预览" label="长廊预览">
        <p class="ui-text-muted py-2 text-sm">仅对当前账号生效。自动预览每批首轮和补图各限 3 MiB，主动看图另计。点「应用」保存授权，关闭来源会立即清除相关预览。</p>
        {rows.map(([key, label, description]) => (
          <div key={key}>
            <FieldRow label={label} description={description}>
              {({ id, describedBy }: FieldRowSlotProps) => (
                <Switch
                  id={id}
                  size="sm"
                  aria-describedby={describedBy}
                  disabled={!settings.permission.uid}
                  modelValue={draft.value[key]}
                  onUpdate:modelValue={(value) => {
                    draft.value[key] = value
                    feedback.value = ''
                  }}
                />
              )}
            </FieldRow>
            {key === 'online' && draft.value.online && (
              <div class="pb-2">
                <p class="ui-text-muted text-sm">主站沿用「影片外部源」。请逐站勾选，未选时保持关闭。更换地址需重新授权。需登录或指纹的来源及无法核实季集的影片暂不支持。</p>
                {[...draft.value.sites, ...settings.available.filter(site => !draft.value.sites.some(item => item.name === site.name))].map(renderSite)}
              </div>
            )}
          </div>
        ))}
        <div class="flex flex-wrap items-center justify-end gap-2 py-3">
          <span role="status" class="ui-text-muted mr-auto text-sm">{settings.permission.uid ? feedback.value : '账号尚未确认，预览读取已关闭。'}</span>
          <Button size="sm" variant="soft" onClick={reset}>取消</Button>
          <Button
            size="sm"
            color="primary"
            disabled={!settings.permission.uid}
            onClick={() => {
              feedback.value = settings.apply(draft.value, settings.permission.revision) ? '已应用' : '保存失败，请重试'
            }}
          >
            应用
          </Button>
        </div>
      </FieldGroup>
    )
  },
})
