import assert from 'node:assert/strict'
import { scanVideoFolder } from './verifyLibrary.mjs'

const HERO = '[data-app-lib-hero]'
const SCROLL = '[data-app-library-scroll]'

function selected(hero) {
  return hero.getAttribute('data-hero-film')
}

function heroPoint(hero) {
  return hero.evaluate((el) => {
    const box = el.getBoundingClientRect()
    return { x: Math.round(box.x + box.width * 0.55), y: Math.round(box.y + 84), width: box.width }
  })
}

function readLayout(hero) {
  return hero.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const controls = [...el.querySelectorAll('.lib-hero__picks button, [data-action="hero-play"]')]
    return [box.height, ...controls.map((control) => {
      const rect = control.getBoundingClientRect()
      return [rect.x - box.x, rect.y - box.y, rect.width, rect.height].map(Math.round)
    })]
  })
}

function waitForFrame(page) {
  return page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

async function waitForHeroVisibility(hero, visible) {
  const inView = await hero.evaluate(el => new Promise((resolve) => {
    const observer = new IntersectionObserver(([entry]) => {
      observer.disconnect()
      resolve(entry.intersectionRatio > 0)
    })
    observer.observe(el)
  }))
  assert.equal(inView, visible)
}

async function touch(client, type, x, y) {
  await client.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y }],
  })
}

async function expectActive(hero, key) {
  assert.equal(await selected(hero), key)
  assert.equal(await hero.locator('[data-action="hero-pick"][aria-pressed="true"]').getAttribute('data-film'), key)
}

async function verifyTouch(page, client, capture, width, keys) {
  const hero = page.locator(HERO)
  const scroll = page.locator(SCROLL).first()
  const [first, second, last] = keys
  await page.setViewportSize({ width, height: width < 500 ? 844 : 760 })
  await scroll.evaluate(el => el.scrollTo(0, 0))
  await hero.locator('[data-action="hero-pick"]').nth(1).tap()
  await expectActive(hero, second)
  await hero.locator('[data-action="hero-pick"]').first().tap()
  await expectActive(hero, first)
  const layout = await readLayout(hero)
  const { x, y, width: heroWidth } = await heroPoint(hero)
  const [, [playX, playY, , playHeight], ...picks] = layout
  assert.equal(picks.length, keys.length, '切换区只有影片缩略图')
  const [lastX, lastY, lastWidth, lastHeight] = picks.at(-1)
  assert.ok(Math.abs(heroWidth - lastX - lastWidth - playX) <= 1, '最后一张缩略图贴齐 Hero 的右侧页边距')
  assert.ok(Math.abs(lastY + lastHeight - playY - playHeight) <= 1, '缩略图和播放入口底部对齐')
  const distance = Math.ceil(heroWidth * 0.25)
  const measure = key => hero.locator(`[data-hero-slide="${key}"]`).evaluate(el => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41)

  await touch(client, 'touchStart', x, y)
  await touch(client, 'touchMove', x - 9, y)
  assert.equal(await hero.getAttribute('data-hero-motion'), null, '9px 不接管')
  await touch(client, 'touchMove', x - distance, y + 3)
  assert.equal(await hero.getAttribute('data-hero-motion'), 'drag')
  assert.equal(await measure(first), -distance, '当前画面 1:1 跟手')
  assert.equal(await measure(second), heroWidth - distance, '相邻画面贴着当前画面移动')
  await expectActive(hero, first)
  assert.deepEqual(await readLayout(hero), layout, '拖动中 Hero 和各按钮位置固定')
  await capture?.(`hero-${width}-tracking`, page)
  await touch(client, 'touchEnd')
  await expectActive(hero, second)
  const advance = await hero.locator(`[data-hero-slide="${second}"]`).evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.animationDuration, style.animationTimingFunction]
  })
  assert.deepEqual(advance, ['0.28s', 'cubic-bezier(0.22, 1, 0.36, 1)'])
  assert.match(new URL(page.url()).hash, /^#\/library$/, '滑动松手后不能打开详情')
  await page.waitForFunction(selector => !document.querySelector(selector).hasAttribute('data-hero-motion'), HERO)
  assert.deepEqual(await readLayout(hero), layout, '换片后 Hero 和各按钮位置固定')
  if (capture) {
    await hero.locator('.lib-hero__copy[aria-hidden="true"]').waitFor({ state: 'detached' })
    await capture(`hero-${width}-selected`, page)
  }

  await touch(client, 'touchStart', x, y)
  await touch(client, 'touchMove', x - 18, y)
  await touch(client, 'touchEnd')
  await expectActive(hero, second)
  assert.equal(await hero.getAttribute('data-hero-motion'), 'return')
  assert.equal(await hero.locator(`[data-hero-slide="${second}"]`).evaluate(el => getComputedStyle(el).animationDuration), '0.2s')
  await page.waitForFunction(selector => !document.querySelector(selector).hasAttribute('data-hero-motion'), HERO)
  assert.equal(await measure(second), 0, '未过阈值回到原位')

  await hero.locator('[data-action="hero-pick"]').last().tap()
  await hero.locator('[data-action="hero-pick"]').last().and(hero.locator('[aria-pressed="true"]')).waitFor()
  await touch(client, 'touchStart', x, y)
  await touch(client, 'touchMove', x - distance, y)
  await touch(client, 'touchEnd')
  await expectActive(hero, first)
  await touch(client, 'touchStart', x, y)
  await touch(client, 'touchMove', x + distance, y)
  await touch(client, 'touchEnd')
  await expectActive(hero, last)
  await hero.locator('[data-action="hero-pick"]').nth(1).tap()
  await hero.locator('[data-action="hero-pick"]').nth(1).and(hero.locator('[aria-pressed="true"]')).waitFor()
  await expectActive(hero, second)

  const detailPoint = await heroPoint(hero)
  await page.touchscreen.tap(detailPoint.x, detailPoint.y)
  await page.waitForURL(/#\/library\/film\//)
  assert.ok(decodeURIComponent(new URL(page.url()).hash).includes(second), '轻点 Hero 应打开当前影片')
  await page.goBack()
  await page.waitForURL(/#\/library$/)
  await hero.locator('[data-action="hero-play"]').tap()
  await page.waitForURL(/#\/video\//)
  await page.goBack()
  await page.waitForURL(/#\/library$/)
  await hero.waitFor()
  await scroll.evaluate(el => el.scrollTo(0, 0))
  await waitForFrame(page)

  await touch(client, 'touchStart', x, y + 115)
  await touch(client, 'touchMove', x - 12, y + 100)
  await touch(client, 'touchMove', x - 35, y + 25)
  await touch(client, 'touchMove', x - 35, y - 35)
  await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 20, SCROLL)
  await touch(client, 'touchCancel')
  await expectActive(hero, second)
  assert.match(new URL(page.url()).hash, /^#\/library$/)
  console.log(`${width}px 模拟触摸通过。跟手、回位、快速连续首尾切换、纵向滚动与独立入口均已检查。`)
}

async function verifyRotation(page, capture, keys) {
  const hero = page.locator(HERO)
  const scroll = page.locator(SCROLL).first()
  const detail = hero.locator('[data-action="hero-detail"]')
  const [first, second, last] = keys
  await scroll.evaluate(el => el.scrollTo(0, 0))
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 100))
  const advance = ms => page.clock.runFor(ms)
  const activate = button => button.evaluate(el => el.click())
  await detail.focus()
  await activate(hero.locator('[data-action="hero-pick"]').last())
  await advance(700)
  await page.evaluate(() => document.activeElement?.blur())
  await advance(6999)
  await expectActive(hero, last)
  await advance(1)
  await expectActive(hero, first)
  assert.equal(await hero.locator('.lib-hero__slide.is-active').evaluate(el => getComputedStyle(el).transitionDuration), '0.5s')
  await advance(7499)
  await expectActive(hero, first)
  await advance(1)
  await expectActive(hero, second)
  await advance(600)

  const press = { pointerType: 'touch', pointerId: 50, isPrimary: true }
  await detail.dispatchEvent('pointerdown', { ...press, button: 0 })
  await advance(10000)
  await expectActive(hero, second)
  await detail.dispatchEvent('pointercancel', press)
  await advance(6999)
  await expectActive(hero, second)
  await advance(1)
  await expectActive(hero, last)
  await activate(hero.locator('[data-action="hero-pick"]').nth(1))
  await advance(600)

  await detail.focus()
  await advance(12000)
  await expectActive(hero, second)
  await page.evaluate(() => document.activeElement?.blur())
  await advance(6999)
  await expectActive(hero, second)
  await advance(1)
  await expectActive(hero, last)
  await advance(600)

  const { x, y } = await heroPoint(hero)
  await page.mouse.move(x, y)
  await advance(10000)
  await expectActive(hero, last)
  await page.mouse.move(0, 0)
  await advance(6999)
  await expectActive(hero, last)
  await advance(1)
  await expectActive(hero, first)
  await advance(600)

  await scroll.evaluate((el) => {
    // 模拟库只有一排影片，扩充末尾空白，确保整个 Hero 能滚出视口。
    el.firstElementChild.style.paddingBottom = '100vh'
    el.scrollTop = el.scrollHeight
  })
  await waitForHeroVisibility(hero, false)
  await advance(10000)
  await expectActive(hero, first)
  await scroll.evaluate(el => el.scrollTo(0, 0))
  await waitForHeroVisibility(hero, true)
  await advance(6999)
  await expectActive(hero, first)
  await advance(1)
  await expectActive(hero, second)
  await advance(600)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await advance(10000)
  await expectActive(hero, second)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await advance(6999)
  await expectActive(hero, second)
  await advance(1)
  await expectActive(hero, last)
  await advance(600)
  await capture?.('hero-rotation-resumed', page)
  console.log('轮播通过。7 秒停留、500ms 淡换、按下、焦点、悬停、视口与页面可见性均已检查。')
}

export async function verifyLibraryHero(page, context, origin, capture) {
  await scanVideoFolder(page, `${origin}/#/library`)
  // 同步期间已显示的三部会保序。以完成后的新访问为基准，才能与下方刷新后的排序比较。
  await page.reload()
  const hero = page.locator(HERO)
  await hero.waitFor()
  const keys = await hero.locator('[data-action="hero-pick"]').evaluateAll(buttons => buttons.map(button => button.dataset.film))
  assert.equal(keys.length, 3)
  assert.equal(await hero.locator('.lib-hero__picks > :not([data-action="hero-pick"])').count(), 0)
  const client = await context.newCDPSession(page)
  for (const width of [1440, 390, 320])
    await verifyTouch(page, client, capture, width, keys)

  await verifyRotation(page, capture, keys)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await hero.waitFor()
  await page.clock.runFor(15000)
  await expectActive(hero, keys[0])
  const { x, y, width } = await heroPoint(hero)
  await touch(client, 'touchStart', x, y)
  await touch(client, 'touchMove', x - Math.ceil(width * 0.25), y)
  assert.equal(await hero.getAttribute('data-hero-motion'), null, '减少动态效果时拖动不平移')
  await touch(client, 'touchEnd')
  await expectActive(hero, keys[1])
  assert.equal(await hero.getAttribute('data-hero-motion'), null, '减少动态效果时松手直接切换')
  await hero.locator('[data-action="hero-pick"]').last().evaluate(el => el.click())
  await expectActive(hero, keys[2])
  await capture?.('hero-reduced-motion', page)
  console.log('减少动态效果通过。默认关闭自动轮播，手势松手直接切换。')
}
