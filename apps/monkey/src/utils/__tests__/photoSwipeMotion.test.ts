// @vitest-environment jsdom
import PhotoSwipe from 'photoswipe'
import PhotoSwipeLightbox from 'photoswipe/lightbox'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref, shallowRef } from 'vue'
import { usePhotoSwipeMotion } from '../photoSwipeMotion'

const preference = vi.hoisted(() => ({ reduced: false }))
const reduced = ref(false)
const cleanups: (() => void | Promise<void>)[] = []
vi.mock('@115master/ui', () => ({ useReducedMotion: () => reduced }))

beforeEach(() => {
  preference.reduced = false
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') && preference.reduced,
  }))
  reduced.value = false
})

afterEach(async () => {
  try {
    for (const cleanup of cleanups.splice(0).reverse())
      await cleanup()
  }
  finally {
    vi.unstubAllGlobals()
  }
})

async function setup(onOpeningStart?: () => void) {
  const scope = effectScope()
  cleanups.push(() => scope.stop())
  const lightbox = shallowRef<PhotoSwipeLightbox | null>(null)
  scope.run(() => usePhotoSwipeMotion(lightbox))
  const gallery = new PhotoSwipeLightbox({ pswpModule: PhotoSwipe, preloadFirstSlide: false })
  lightbox.value = gallery
  cleanups.push(async () => {
    scope.stop()
    const instance = gallery.pswp
    if (!instance) {
      gallery.destroy()
      return
    }
    if (instance.opener.isOpening)
      await new Promise<void>(resolve => instance.on('openingAnimationEnd', () => resolve()))
    const destroyed = new Promise<void>(resolve => instance.on('destroy', () => resolve()))
    gallery.destroy()
    await destroyed
  })
  const opened = new Promise<PhotoSwipe>((resolve) => {
    gallery.on('openingAnimationEnd', () => {
      if (gallery.pswp)
        resolve(gallery.pswp)
    })
  })
  if (onOpeningStart)
    gallery.on('openingAnimationStart', onOpeningStart)
  gallery.loadAndOpen(0, [{ html: '<p>预览内容</p>' }])
  const instance = await opened
  return { scope, instance, gallery }
}

it('用户选择标准动画时覆盖 PhotoSwipe 构造阶段的系统减少动画策略', async () => {
  preference.reduced = true
  const { instance } = await setup()
  expect(instance.options.showHideAnimationType).toBe('zoom')
  expect(instance.options.zoomAnimationDuration).toBe(333)
})

it('打开期间减少动画改为短淡入淡出，恢复标准动画后使用原设置', async () => {
  const { instance } = await setup()
  reduced.value = true
  expect(instance.options.showHideAnimationType).toBe('fade')
  expect(instance.options.showAnimationDuration).toBe(120)
  expect(instance.options.hideAnimationDuration).toBe(120)
  reduced.value = false
  expect(instance.options.showHideAnimationType).toBe('zoom')
  expect(instance.options.showAnimationDuration).toBe(333)
})

it('减少动画时收尾进行中的开闭变换并保留最终状态和完成通知', async () => {
  const { instance } = await setup()
  const target = document.createElement('div')
  const onComplete = vi.fn()
  instance.animations.startTransition({ target, transform: 'translate3d(0, 0, 0) scale(1)', onComplete })
  reduced.value = true
  expect(target.style.transform).toBe('translate3d(0, 0, 0) scale(1)')
  expect(onComplete).toHaveBeenCalledOnce()
  expect(instance.animations.activeAnimations).toHaveLength(0)
})

it('保留慢刷新设备策略', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('update: slow') }))
  const { instance } = await setup()
  expect(instance.options.showHideAnimationType).toBe('none')
  expect(instance.options.zoomAnimationDuration).toBe(0)
})

it('作用域销毁后停止同步', async () => {
  const { instance, scope } = await setup()
  scope.stop()
  reduced.value = true
  expect(instance.options.showHideAnimationType).toBe('zoom')
})

it('切换偏好不会提前结束用户直接缩放或平移的动画', async () => {
  const { instance } = await setup()
  const target = document.createElement('div')
  const onComplete = vi.fn()
  instance.animations.startTransition({ target, transform: 'scale(2)', isPan: true, onComplete })
  reduced.value = true
  expect(onComplete).not.toHaveBeenCalled()
  expect(instance.animations.activeAnimations).toHaveLength(1)
  instance.animations.stopAll()
})

it('打开过渡创建前切换为减少动画后仍完成开启，并能正常关闭销毁', async () => {
  const { instance, gallery } = await setup(() => reduced.value = true)
  expect(instance.opener.isOpen).toBe(true)
  expect(instance.opener.isOpening).toBe(false)
  expect(instance.options.showHideAnimationType).toBe('fade')
  expect(instance.animations.activeAnimations).toHaveLength(0)
  const destroyed = new Promise<void>(resolve => instance.on('destroy', () => resolve()))
  instance.close()
  await destroyed
  expect(gallery.pswp).toBeUndefined()
})
