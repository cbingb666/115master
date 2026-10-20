import type { MaybeRefOrGetter } from 'vue'
import type { IconValue } from '@/icons'
import { h, toValue } from 'vue'
import { I, Icon } from '@/icons'

export function actionIcon(name: MaybeRefOrGetter<IconValue>) {
  return () => h(Icon, {
    name: toValue(name),
    size: 'custom',
    class: toValue(name) === I.STAR_FILL ? 'text-yellow-400' : undefined,
  })
}
