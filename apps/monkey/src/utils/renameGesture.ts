import { useReducedMotion } from '@115master/ui'
import { watch } from 'vue'

export function isRenamePointer(event: MouseEvent) {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
    && (!('pointerType' in event) || event.pointerType !== 'touch')
}

export async function playRenameRipple(target: HTMLElement, event: MouseEvent) {
  const reducedMotion = useReducedMotion()
  if (!target.animate || reducedMotion.value)
    return

  const { left, top, width, height } = target.getBoundingClientRect()
  const x = Math.max(0, Math.min(width, event.clientX - left))
  const y = Math.max(0, Math.min(height, event.clientY - top))
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y))
  const ripple = document.createElement('span')
  ripple.className = 'pointer-events-none absolute inset-0 rounded-[inherit] bg-current'
  ripple.setAttribute('aria-hidden', 'true')
  target.append(ripple)

  const easing = getComputedStyle(target).getPropertyValue('--ui-ease-enter').trim() || 'ease-out'
  const animation = ripple.animate([
    { clipPath: `circle(0px at ${x}px ${y}px)`, opacity: 0.28 },
    { clipPath: `circle(${radius}px at ${x}px ${y}px)`, opacity: 0 },
  ], { duration: 280, easing })
  const stopMotion = watch(reducedMotion, (reduced) => {
    if (reduced && animation.playState !== 'idle')
      animation.finish()
  }, { flush: 'sync' })
  animation.onfinish = animation.oncancel = () => {
    stopMotion()
    ripple.remove()
  }

  // 打开子弹窗会隐藏目录选择器，留出时间让涟漪先显示。
  await new Promise<void>(resolve => setTimeout(resolve, 100))
}
