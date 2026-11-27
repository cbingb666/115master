import type { DrawerHeaderButtonProps } from './DrawerHeaderButton'
import { defineDrawerHeaderButton } from './DrawerHeaderButton'

export type DrawerBackButtonProps = DrawerHeaderButtonProps

export const DrawerBackButton = defineDrawerHeaderButton({
  name: 'DrawerBackButton',
  modifier: 'back',
  iconPath: 'm15 18-6-6 6-6',
})
