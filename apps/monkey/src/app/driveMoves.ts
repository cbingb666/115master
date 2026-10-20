import type { Share } from '@115master/drive115'
import type { InjectionKey } from 'vue'

export interface DriveMove {
  items: Share.Entity.FilesItem[]
  destination: string
  removed?: string
}

/** 已由服务端确认的移动结果，作用域限于当前历史视图宿主。 */
export const driveMoveKey: InjectionKey<(move: DriveMove) => Promise<void>> = Symbol('driveMove')
