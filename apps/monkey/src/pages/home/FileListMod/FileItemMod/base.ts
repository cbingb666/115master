import type { ItemInfo } from '@/pages/home/types'
import type { UserSettings } from '@/utils/userSettings'
import { userSettings } from '@/utils/userSettings'

/**
 * 文件列表 Item 修改器基类
 */
export abstract class FileItemModBase {
  /** 影响当前修改器启用状态的用户设置键 */
  protected readonly watchSettings: readonly (keyof UserSettings['value'])[] = []

  private active = false
  private disposed = false
  private stopWatchers: Array<() => void> = []

  /**
   * 构造函数
   * @param itemNode item dom
   * @param itemInfo item 信息
   */
  constructor(
    readonly itemNode: HTMLElement,
    readonly itemInfo: ItemInfo,
  ) {}

  /** 加载 */
  load() {
    if (this.disposed)
      return
    this.clearWatchers()
    for (const key of this.watchSettings) {
      this.stopWatchers.push(userSettings.watch(key, () => this.syncEnabled()))
    }
    this.syncEnabled()
  }

  /** 销毁 */
  destroy() {
    if (this.disposed)
      return
    this.disposed = true
    this.clearWatchers()
    if (this.active) {
      this.active = false
      this.onDestroy()
    }
  }

  /** 当前是否应处于启用状态 */
  protected isEnabled(): boolean {
    return true
  }

  private syncEnabled() {
    if (this.disposed)
      return
    const shouldBeActive = this.isEnabled()
    if (shouldBeActive === this.active)
      return
    if (shouldBeActive) {
      this.active = true
      this.onLoad()
    }
    else {
      this.active = false
      this.onDestroy()
    }
  }

  private clearWatchers() {
    this.stopWatchers.splice(0).forEach(stop => stop())
  }

  /** 加载时 */
  abstract onLoad(): void
  /** 销毁时 */
  abstract onDestroy(): void
}

/**
 * 文件列表 Item 修改器类型
 */
export type FileListMod = new (
  itemNode: HTMLElement,
  itemInfo: ItemInfo,
) => FileItemModBase
