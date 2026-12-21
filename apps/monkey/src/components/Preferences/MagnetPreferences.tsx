import { Button, FieldGroup } from '@115master/ui'
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { probeEvent, stateEvent, version } from '@/magnetHelper/channel'

interface State {
  release: string
  direct: boolean
  supported: boolean
  version: number
}

export default defineComponent({
  name: 'MagnetPreferences',
  setup() {
    const installer = import.meta.env.MAGNET_INSTALL_URL
    const state = ref<State>()
    const checking = ref(true)
    let deadline: ReturnType<typeof setTimeout>
    let retry: ReturnType<typeof setTimeout>
    /** 这里只读展示；地址在构建时确定，不从响应读取链接或执行操作。 */
    function update(event: Event) {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string' || event.detail.length > 250)
        return
      try {
        const data = JSON.parse(event.detail)
        if (typeof data?.release !== 'string' || !/^\d+\.\d+\.\d[\w.-]*$/.test(data.release)
          || typeof data.direct !== 'boolean' || typeof data.supported !== 'boolean' || !Number.isInteger(data.version)) {
          return
        }
        state.value = data
        checking.value = false
        clearTimeout(deadline)
        clearTimeout(retry)
      }
      catch {}
    }
    function check() {
      clearTimeout(deadline)
      clearTimeout(retry)
      checking.value = true
      deadline = setTimeout(() => {
        state.value = undefined
        checking.value = false
      }, 2000)
      const probe = () => document.dispatchEvent(new Event(probeEvent))
      retry = setTimeout(probe, 900)
      probe()
    }
    onMounted(() => {
      document.addEventListener(stateEvent, update)
      window.addEventListener('focus', check)
      check()
    })
    onBeforeUnmount(() => {
      clearTimeout(deadline)
      clearTimeout(retry)
      window.removeEventListener('focus', check)
      document.removeEventListener(stateEvent, update)
    })
    return () => {
      const current = state.value
      const incompatible = current && current.version !== version
      const guide = !current || incompatible
      const status = checking.value ? '正在检测…' : !current ? '未检测到助手' : incompatible ? '版本不兼容' : !current.supported ? '当前环境不支持直提' : current.direct ? '已连接 · 已授权' : '已连接 · 未授权'
      return (
        <FieldGroup label="磁力助手">
          <div class="flex flex-col gap-3 p-4 text-sm">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <strong class="font-medium">
                115Master Magnet Helper
                {current && ` v${current.release}`}
              </strong>
              <span class="ui-text-muted text-xs" role="status">{status}</span>
            </div>
            {!checking.value && (
              <>
                <p class="ui-text-muted leading-relaxed">
                  {guide
                    ? '用桌面 Chrome 的脚本猫 1.5.2 或更高版本，在网页上直接添加单条 Magnet 或 ED2K 离线任务。安装或启用后请刷新本页。'
                    : !current.supported
                        ? '请使用脚本猫 1.5.2 或更高版本。'
                        : current.direct
                          ? '在原网页点击「115Master 下载」即可提交。可在脚本猫的助手菜单中撤销授权。'
                          : '首次在网页点击「115Master 下载」，在 115Master 核对账号和目录后选择「授权并下载」。'}
                </p>
                <div class="flex flex-wrap items-center gap-2">
                  {guide && (installer
                    ? <a class="btn btn-primary btn-sm" href={installer} target="_blank" rel="noopener noreferrer">下载安装</a>
                    : <span class="ui-text-muted text-xs">当前构建未提供安装地址</span>)}
                  <Button size="sm" onClick={check}>重新检测</Button>
                </div>
              </>
            )}
          </div>
        </FieldGroup>
      )
    }
  },
})
