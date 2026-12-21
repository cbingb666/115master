import type { Permit } from './channel'
import style from './authorize.css?inline'

export function authorize(data: Permit, uid: string, folder: string, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    const host = document.createElement('div')
    const shadow = host.attachShadow({ mode: 'closed' })
    const css = document.createElement('style')
    css.textContent = style
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-labelledby', 'title')
    function line(tag: string, text: string) {
      const element = document.createElement(tag)
      element.textContent = text
      dialog.append(element)
      return element
    }
    line('small', '115Master Magnet Helper')
    line('h2', '授权添加离线任务').id = 'title'
    line('p', `账号 ${uid}　·　默认目录 ${folder}`)
    line('code', data.raw)
    line('p', '这次只添加上面一条。以后点击「115Master 下载」直接添加到此目录，直到撤销授权、换账号或更改默认目录。')
    line('small', '可在此页的脚本猫菜单中撤销授权。')
    const actions = line('footer', '')
    const cancel = document.createElement('button')
    const allow = document.createElement('button')
    cancel.textContent = '取消'
    allow.textContent = '授权并下载'
    actions.append(cancel, allow)
    shadow.append(css, dialog)
    document.documentElement.append(host)
    function finish(ok: boolean) {
      signal.removeEventListener('abort', cancelAction)
      dialog.onclose = null
      dialog.close()
      host.remove()
      resolve(ok)
    }
    function cancelAction() {
      finish(false)
    }
    signal.addEventListener('abort', cancelAction, { once: true })
    dialog.oncancel = cancelAction
    dialog.onclose = cancelAction
    cancel.onclick = cancelAction
    let armed = false
    allow.onpointerdown = e => armed = e.isTrusted && e.button === 0 && e.pointerType === 'mouse'
    allow.onkeydown = e => armed = e.isTrusted && !e.repeat && (e.key === 'Enter' || e.key === ' ')
    allow.onclick = (event) => {
      const rect = allow.getBoundingClientRect()
      if (event.isTrusted && armed && !event.defaultPrevented && dialog.matches(':modal') && document.hasFocus()
        && !signal.aborted && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === host) {
        finish(true)
      }
    }
    try {
      dialog.showModal()
    }
    catch {
      cancelAction()
    }
  })
}
