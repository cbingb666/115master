import type { AppModalService } from './modalAdapter'
import { createModalService, useModal } from '@115master/ui'
import { router } from '@/app/router'
import { appLogger } from '@/utils/logger'
import { createAppModalService } from './modalAdapter'

export type { AppModalOpenOptions, AppModalService } from './modalAdapter'
export { createAppModalService } from './modalAdapter'

export function useAppModal(): AppModalService {
  return useModal() as AppModalService
}

export function createLocalizedModalService() {
  return createModalService({
    messages: {
      confirm: '确认',
      cancel: '取消',
      inputLabel: '输入',
      requiredError: '此项为必填。',
    },
    onError: cause => appLogger.error('Modal error:', cause),
  })
}

export const appModal = createAppModalService(
  createLocalizedModalService(),
  router,
  cause => appLogger.error('Modal history error:', cause),
)
