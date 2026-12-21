import { shallowRef } from 'vue'

/** 仅当前长廊接管窄屏入口，侧栏和任务面板仍由应用宿主管理。 */
export const galleryHeader = shallowRef<{ task?: HTMLElement, sider?: HTMLElement }>()
