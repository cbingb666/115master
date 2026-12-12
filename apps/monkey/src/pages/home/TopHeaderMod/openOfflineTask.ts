interface OfflinePlugin {
  AddClient: (options: object) => void
  OpenLink: () => void
}

interface OfflineHost extends Window {
  Core?: { OFFL5Plug?: OfflinePlugin }
  $?: { getScript: (url: string, loaded: () => void) => void }
}

/** 使用官方离线任务窗口，不传入刷新重定向地址。 */
export function openOfflineTask(magnet = '') {
  const host: OfflineHost | null = window.top
  if (!host)
    return

  function open(plugin: OfflinePlugin) {
    plugin.OpenLink()
    const input = host?.document.querySelector<HTMLInputElement>('#js_offline_new_add')
    if (input)
      input.value = magnet
  }

  if (host.Core?.OFFL5Plug) {
    open(host.Core.OFFL5Plug)
    return
  }
  host.$?.getScript('https://cdnres.115.com/site/static/plug/offline_wl/offline5.0.js', () => {
    const plugin = host.Core?.OFFL5Plug
    if (plugin) {
      plugin.AddClient({})
      open(plugin)
    }
  })
}
