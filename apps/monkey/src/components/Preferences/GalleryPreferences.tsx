import type { FieldRowSlotProps } from '@115master/ui'
import type { GallerySite } from '@/gallery/preferences'
import { Button, FieldGroup, FieldRow, Switch } from '@115master/ui'
import { defineComponent, ref, watch } from 'vue'
import { supportedSite, useGallerySettings } from '@/gallery/preferences'
import { galleryDraft, usePreferencesDialogState } from './dialog'

const rows = [
  ['nfo', '读取同目录 NFO', '仅向网盘及其分发服务发送父目录标识、排序、分页和文件提取码，读取唯一匹配的资料与同级配图。本机解析，不访问外链和其他目录。'],
  ['online', '使用在线影片资料', '仅在 NFO 关闭或确认无剧照时，按下方顺序发送文件名中识别的影片编号，读取对应详情和图片。站点和图床可见 IP。不发送文件名、路径、网盘标识、网盘凭据、来源页、NFO、原片或指纹。'],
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
                if (index < 0) {
                  if (site.name === 'JavBus')
                    selected.unshift(site)
                  else
                    selected.push(site)
                }
                else {
                  selected.splice(index, 1)
                }
                feedback.value = ''
              }}
            />
            {site.name}
            <span class="ui-text-muted mt-1 block text-xs">
              {!site.origin
                ? '请先在「影片外部源」保存 API Key，接口需使用 HTTPS。'
                : `${site.origin} · ${supportedSite(site) ? `编号查询 · 图床为 ${site.images.join('、')}` : '仅支持 HTTPS'}`}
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
        <p class="ui-text-muted py-2 text-sm">仅对当前账号生效。剧照不足时自动从转码视频补帧，悬停封面可快览。点「应用」保存授权，关闭来源会立即清除相关预览。</p>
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
                <p class="ui-text-muted text-sm">请逐站勾选并排序，未勾选的站点不会查询。StashDB 和 ThePornDB 沿用「影片外部源」的配置，密钥只发送到各自的接口，图片匿名读取。更换配置需重新勾选。仅在本机核对时长。</p>
                {[...draft.value.sites, ...settings.available.filter(site => !draft.value.sites.some(item => item.name === site.name))].map(renderSite)}
                {(['StashDB', 'ThePornDB'] as const).filter(name => !settings.available.some(site => site.name === name)).map(name => renderSite({ name, origin: '', images: [] }))}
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
