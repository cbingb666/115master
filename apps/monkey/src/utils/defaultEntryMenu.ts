import { GM_registerMenuCommand, GM_unregisterMenuCommand } from '$'
import { userSettings } from './userSettings'

function getMenuCaption(enabled: boolean): string {
  return enabled ? '默认进入 115Master：已开启' : '默认进入 115Master：已关闭'
}

export function registerDefaultEntryMenu(): () => void {
  if (typeof GM_registerMenuCommand !== 'function')
    return () => {}

  let commandId: string | number | undefined

  function unregister() {
    if (commandId !== undefined && typeof GM_unregisterMenuCommand === 'function')
      GM_unregisterMenuCommand(commandId)
    commandId = undefined
  }

  function register(enabled: boolean) {
    unregister()
    commandId = GM_registerMenuCommand(getMenuCaption(enabled), () => {
      userSettings.value.defaultOpenMaster = !userSettings.value.defaultOpenMaster
    })
  }

  register(userSettings.value.defaultOpenMaster)
  const stopWatch = userSettings.watch('defaultOpenMaster', (prev, next) => {
    if (prev === next)
      return
    register(next)
  })

  return () => {
    stopWatch()
    unregister()
  }
}
