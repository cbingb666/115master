import type { AppModalService } from './modalAdapter'
import { useModal } from '@115master/ui'

/** 轻量 Modal 注入读取器：不导入 @/app/router，供站内外共享弹窗组件使用。 */
export function useAppModal(): AppModalService {
  return useModal() as AppModalService
}
