import type { Core } from '@115master/drive115'
import { showLogin } from '@/app/login'
import { createMockDrive115 } from './api'
import { world } from './state'

export function handleDrive115Error(result: Core.ErrorResult) {
  if (result.action === 'relogin')
    void showLogin(result.message)
}

export const drive115 = createMockDrive115(world, handleDrive115Error)
