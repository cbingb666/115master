/* eslint-disable perfectionist/sort-imports */
import '@115master/shared/115polyfills'
import './styles/layers.css'

import globToRegex from 'glob-to-regexp'
import { createMasterApp } from './app/index'
import ROUTE_MATCH from './constants/route.match'
import HomePage from './pages/home/index'
import { mountSpaceInvite } from './pages/home/SpaceInvite'
import { magnetPage, registerMagnetProtocolHandler } from './pages/magnet'
import { videoTokenPage } from './pages/video'
import { ensureLegacyCachePurged } from './utils/cache/purgeLegacyCache'
import { checkUserAgent } from './utils/checkUserAgent'
import { debugInfo } from './utils/debugInfo'
import { runDefaultEntryRedirect } from './utils/defaultEntry'
import { registerDefaultEntryMenu } from './utils/defaultEntryMenu'
import { initMotionPreference } from './utils/motion'

const redirectedToMaster = runDefaultEntryRedirect()

if (!redirectedToMaster) {
  if (window === window.top)
    registerDefaultEntryMenu()

  const href = window.location.href
  const matches = (pattern: string) => globToRegex(pattern).test(href)
  const legacyHome = ROUTE_MATCH.HOME.some(matches)

  const activeRoutes = [
    {
      match: legacyHome,
      exec: () => new HomePage(),
    },
    {
      match: matches(ROUTE_MATCH.MASTER),
      exec: () => createMasterApp(),
    },
    {
      match: matches(ROUTE_MATCH.VIDEO_TOKEN),
      exec: () => videoTokenPage(),
    },
    {
      match: matches(ROUTE_MATCH.MAGNET),
      exec: () => magnetPage(),
    },
  ].filter(route => route.match)

  const onDocumentReady = (run: () => void) => {
    if (document.readyState === 'loading') {
      window.addEventListener('DOMContentLoaded', run, { once: true })
    }
    else {
      run()
    }
  }

  onDocumentReady(() => mountSpaceInvite(legacyHome))

  if (activeRoutes.length) {
    // 115 Bridge 依赖在文档加载前设置 domain，Origin-keyed 页面除外。
    try {
      if (!window.originAgentCluster && (document.domain === '115.com' || document.domain?.endsWith('.115.com'))) {
        document.domain = '115.com'
      }
    }
    catch (error) {
      console.warn('[115Master] Failed to set document.domain:', error)
    }

    debugInfo.bootstrapInfo()
    checkUserAgent()
    registerMagnetProtocolHandler()
    void ensureLegacyCachePurged()

    onDocumentReady(() => {
      initMotionPreference()
      for (const route of activeRoutes)
        route.exec()
    })
  }
}
