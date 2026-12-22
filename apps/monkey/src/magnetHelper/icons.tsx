// 站外表单只使用内置图标，避免触发动态模块和图标服务请求。
import AddLink from '../icons/custom/add-link.svg'
import { I } from '../icons/registry'

export { I }
export function Icon(props: { name: string }) {
  return props.name === I.PASTE ? <AddLink /> : null
}
