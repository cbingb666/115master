import { onHistoryStorage } from '@/pages/video/data/historyAccount'
import { ModManager } from './BaseMod'
import FileListMod from './FileListMod'
import { TopFilePathMod } from './TopFilePathMod'
import { TopHeaderMod } from './TopHeaderMod'
import './index.css'

const HOME_MOUNTED = 'data-115master-home'

/**
 * 首页页面类
 */
class HomePage {
  /** 修改器管理器 */
  private modManager?: ModManager

  constructor() {
    // 同一官方文件页可能被多个脚本实例初始化，通过共享 DOM 避免重复挂载。
    if (document.documentElement.hasAttribute(HOME_MOUNTED))
      return

    this.modManager = new ModManager([
      new FileListMod(),
      new TopFilePathMod(),
      new TopHeaderMod(),
    ])
    window.addEventListener('storage', onHistoryStorage)
    document.documentElement.setAttribute(HOME_MOUNTED, '')
  }

  destroy(): void {
    if (!this.modManager)
      return
    window.removeEventListener('storage', onHistoryStorage)
    document.documentElement.removeAttribute(HOME_MOUNTED)
    this.modManager.destroy()
    this.modManager = undefined
  }
}

export default HomePage
