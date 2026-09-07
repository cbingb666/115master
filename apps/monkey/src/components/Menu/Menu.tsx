import type { SlotsType } from 'vue'
import type { MenuItem } from './Menu.types'
import { defineComponent } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { Icon } from '@/icons'
import { MENU_CONFIG } from './config'

const Menu = defineComponent({
  name: 'Menu',
  slots: Object as SlotsType<{
    default: () => void
  }>,
  setup: () => {
    function isActive(menu: MenuItem) {
      const route = useRoute()

      // 优先使用 activeMatch 进行匹配
      if (menu.activeMatch) {
        const { name, params, notParams } = menu.activeMatch
        const matched = route.matched.some(item => item.name === name)
        if (!matched)
          return false
        if (params) {
          return Object.entries(params).every(
            ([key, value]) => Reflect.get(route.params, key) === value,
          )
        }
        if (notParams) {
          return !Object.entries(notParams).some(
            ([key, values]) => values.includes(Reflect.get(route.params, key) as string),
          )
        }
        return true
      }

      // 回退：如果 menu.to 是字符串，按路径前缀匹配
      if (typeof menu.to === 'string') {
        return route.path === menu.to || route.path.startsWith(`${menu.to}/`)
      }

      return false
    }

    return () => (
      <ul class="flex w-full flex-col gap-0.5 rounded-xl p-1">
        {
          MENU_CONFIG.map(menu => (
            <li key={menu.name}>
              <RouterLink
                class={[
                  'hover:bg-primary/10 hover:border-primary/10 hover:text-primary flex h-9 w-full items-center justify-start gap-2 rounded-lg border border-transparent px-3 text-sm font-normal transition-colors duration-200 ease-[var(--ui-ease-standard)] sm:h-8',
                  isActive(menu) && 'bg-primary/10 border-primary/10 text-primary font-medium',
                ]}
                to={menu.to}
              >
                <Icon
                  size="custom"
                  class={[
                    'size-4.5 shrink-0',
                    menu.iconColor,
                  ]}
                  name={menu.icon}
                />
                {menu.name}
              </RouterLink>
            </li>
          ))
        }
      </ul>
    )
  },
})

export default Menu
