import { showLogin } from '@/app/login'
import { createMockDrive115 } from './api'
import { world } from './state'

export const drive115 = createMockDrive115(world, (result) => {
  if (result.action === 'relogin')
    void showLogin(result.message)
})
