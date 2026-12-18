import type { LocationQuery, RouteLocationNormalized, RouterScrollBehavior } from 'vue-router'
import globToRegex from 'glob-to-regexp'
import { createMemoryHistory, createRouter, createWebHashHistory } from 'vue-router'
import { routes } from '@/app/routes'
import { MASTER_BASE_URL } from '@/constants'
import ROUTE_MATCH from '@/constants/route.match'
import { isMagnetRelayHref } from '@/pages/magnet/protocol'

const OVERLAY_QUERY_KEYS = new Set(['_modal', 'fb_cid'])

function hasOverlayQuery(query: LocationQuery) {
  for (const key of OVERLAY_QUERY_KEYS) {
    if (query[key] !== undefined)
      return true
  }
  return false
}

function pageQueryKey(query: LocationQuery) {
  return JSON.stringify(
    Object.entries(query)
      .filter(([key, value]) => !OVERLAY_QUERY_KEYS.has(key) && value !== undefined)
      .sort(([a], [b]) => a.localeCompare(b)),
  )
}

function isSamePageOverlayNavigation(to: RouteLocationNormalized, from: RouteLocationNormalized) {
  return from.matched.length > 0
    && to.path === from.path
    && to.hash === from.hash
    && (hasOverlayQuery(to.query) || hasOverlayQuery(from.query))
    && pageQueryKey(to.query) === pageQueryKey(from.query)
}

/** 兼容旧版播放页地址重定向（在 router 创建前执行） */
/** e.g. /master/video/?pick_code=xxx → /master/#/video/xxx */
function legacyRedirect() {
  if (!window.location.pathname.includes('/master/video'))
    return
  const pickCode = new URLSearchParams(window.location.search).get('pick_code')
  if (!pickCode)
    return
  history.replaceState(null, '', `${MASTER_BASE_URL}/#/video/${encodeURIComponent(pickCode)}`)
}

const isOfficialPage = window.location.host === new URL(MASTER_BASE_URL).host
  && !window.location.href.startsWith(MASTER_BASE_URL)
const usesMemoryHistory = isOfficialPage
  || globToRegex(ROUTE_MATCH.VIDEO_TOKEN).test(window.location.href)
  || isMagnetRelayHref(window.location.href)
  || globToRegex(ROUTE_MATCH.MAGNET).test(window.location.href)

if (!usesMemoryHistory)
  legacyRedirect()

const scrollBehavior: RouterScrollBehavior = (to, from, savedPosition) => {
  if (to.name === 'drive' || isSamePageOverlayNavigation(to, from))
    return false
  if (savedPosition)
    return savedPosition
  return { top: 0 }
}

export const router = createRouter({
  history: usesMemoryHistory ? createMemoryHistory() : createWebHashHistory(),
  routes,
  scrollBehavior: usesMemoryHistory ? undefined : scrollBehavior,
})
