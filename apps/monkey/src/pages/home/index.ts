import { registerMagnetTaskHandler } from '@/pages/magnet'
import { onHistoryStorage } from '@/pages/video/data/historyAccount'
import { ModManager } from './BaseMod'
import FileListMod from './FileListMod'
import { TopFilePathMod } from './TopFilePathMod'
import { TopHeaderMod } from './TopHeaderMod'
import './index.css'

/**
 * 首页页面类
 */
class HomePage {
  /** 修改器管理器 */
  private modManager: ModManager | undefined = undefined

  /**
   * 构造函数
   */
  constructor() {
    this.init()
  }

  /**
   * 销毁
   */
  destroy(): void {
    window.removeEventListener('storage', onHistoryStorage)
    this.modManager?.destroy()
  }

  /**
   * 初始化
   */
  private async init(): Promise<void> {
    window.addEventListener('storage', onHistoryStorage)
    registerMagnetTaskHandler()
    this.modManager = new ModManager([
      new FileListMod(),
      new TopFilePathMod(),
      new TopHeaderMod(),
    ])
  }
}

export default HomePage
