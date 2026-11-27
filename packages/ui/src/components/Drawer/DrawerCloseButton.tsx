import type { DrawerHeaderButtonProps } from './DrawerHeaderButton'
import { defineDrawerHeaderButton } from './DrawerHeaderButton'

export type DrawerCloseButtonProps = DrawerHeaderButtonProps

export const DrawerCloseButton = defineDrawerHeaderButton({
  name: 'DrawerCloseButton',
  modifier: 'close',
  iconPath: 'm6 6 12 12M18 6 6 18',
})
