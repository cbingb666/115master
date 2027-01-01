import { Button, FieldGroup, FieldRow, Switch } from '@115master/ui'
import { defineComponent, ref, useId } from 'vue'
import { catalogs } from '@/offline'

function catalogPanel(catalog: typeof catalogs[number]) {
  const { def } = catalog
  const confirm = ref(false)
  const input = ref<HTMLInputElement>()
  const enabledId = useId()
  const { current, activity, error } = catalog
  function remove() {
    confirm.value = false
    void catalog.remove()
  }
  function pick() {
    const selected = input.value?.files?.[0]
    if (selected)
      void catalog.install(selected)
    if (input.value)
      input.value.value = ''
  }
  return () => (
    <FieldGroup title="番号">
      {{
        default: () => (
          <>
            <FieldRow label={def.name} htmlFor={current.value ? enabledId : false} description="在此浏览器按番号查找影片。唯一命中时优先使用离线资料，图片仍需联网。">
              {() => current.value
                ? <Switch id={enabledId} size="sm" modelValue={current.value.enabled} disabled={!!activity.value} onUpdate:modelValue={() => void catalog.toggle()} />
                : <span class="ui-text-muted text-xs">未安装</span>}
            </FieldRow>
            <div class="flex flex-col gap-3 px-3 py-3 text-xs">
              {current.value && (
                <div class="flex flex-wrap gap-3">
                  <span>{current.value.version}</span>
                  <span>
                    {current.value.records.toLocaleString()}
                    {' '}
                    条记录
                  </span>
                  <span>
                    {(current.value.bytes / 1e6).toFixed(1)}
                    {' '}
                    MB
                  </span>
                </div>
              )}
              {!catalog.available
                ? <p>请在 115.com 的 MASTER 页面使用支持本地文件系统的浏览器。</p>
                : activity.value
                  ? (
                      <div class="flex items-center justify-between gap-2">
                        <span role="status">{activity.value}</span>
                        <Button size="sm" variant="soft" onClick={catalog.cancel}>停止</Button>
                      </div>
                    )
                  : confirm.value
                    ? (
                        <div class="flex flex-wrap items-center gap-2">
                          <span>删除资料库和下载缓存？影库已保存的影片不受影响。</span>
                          <Button size="sm" variant="soft" onClick={() => confirm.value = false}>取消</Button>
                          <Button size="sm" color="error" onClick={remove}>确认删除</Button>
                        </div>
                      )
                    : (
                        <div class="flex flex-wrap gap-2">
                          <Button size="sm" color="primary" onClick={() => void catalog.install()}>
                            下载
                            {def.release.version}
                            {' '}
                            版
                          </Button>
                          <Button size="sm" variant="soft" onClick={() => input.value?.click()}>
                            导入
                            {def.extension}
                          </Button>
                          <input ref={input} type="file" class="hidden" accept={def.extension} onChange={pick} />
                          <Button size="sm" variant="ghost" onClick={() => confirm.value = true}>{current.value ? '删除' : '清除下载缓存'}</Button>
                        </div>
                      )}
              {error.value && <p role="alert">{error.value}</p>}
            </div>
          </>
        ),
        footer: () => (
          <div class="ui-text-muted flex flex-col gap-1 px-2 pt-2 text-xs">
            <p>
              下载约
              {Math.round(def.release.bytes / 1e6)}
              {' '}
              MB，安装时建议预留
              {Math.ceil(def.release.bytes * 7 / 1e9)}
              {' '}
              GB。请保持页面打开，下载中断后再次点击可续传。
            </p>
            <p>
              也可从
              {' '}
              <a class="underline" href={def.website} target="_blank" rel="noopener noreferrer">{def.name}</a>
              {' '}
              获取新版后导入。安装成功后替换旧版，清除站点数据会移除资料库。
            </p>
          </div>
        ),
      }}
    </FieldGroup>
  )
}

export default defineComponent({
  name: 'OfflinePreferences',
  setup() {
    const panels = catalogs.map(catalogPanel)
    return () => <>{panels.map(render => render())}</>
  },
})
