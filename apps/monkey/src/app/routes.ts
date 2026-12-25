import type { RouteLocationNormalized, RouteRecordRaw } from 'vue-router'

export function isSpaceRoute(name: RouteLocationNormalized['name']) {
  return name === 'drive' || name === 'tags' || name === 'trash' || name === 'library' || name === 'library-film'
}

const loadVideoPage = () => import('../pages/video/VideoPage')

let videoPageWarmup: ReturnType<typeof loadVideoPage> | undefined

export function warmVideoPage() {
  videoPageWarmup ??= loadVideoPage().catch((cause) => {
    videoPageWarmup = undefined
    throw cause
  })
  void videoPageWarmup.catch(() => {})
}

/** 路由配置 */
export const routes: RouteRecordRaw[] = [
  {
    name: 'home',
    path: '/',
    redirect: {
      name: 'drive',
      params: {
        cid: '0',
      },
    },
  },

  {
    name: 'trash',
    path: '/drive/trash',
    component: () => import('../pages/trash/trash'),
  },
  {
    name: 'drive',
    path: '/drive/:area?/:cid?',
    component: () => import('../pages/drive/drive'),
  },
  {
    name: 'tags',
    path: '/tags',
    component: () => import('../pages/tags/tags'),
  },
  {
    name: 'library',
    path: '/library',
    component: () => import('../pages/library/LibraryHome'),
  },
  {
    name: 'library-film',
    path: '/library/film/:mediaKey',
    component: () => import('../pages/library/FilmDetailPage'),
  },

  {
    name: 'login',
    path: '/login',
    component: () => import('../pages/login/LoginPage'),
    beforeEnter: async (to) => {
      const guest = await import('./guest')
      const allowed = await guest.guardLogin(to.query.redirect)
      if (allowed === true) {
        const sources = await import('../pages/video/data/videoSourceRequests')
        sources.clearVideoSourceRequests()
      }
      return allowed
    },
  },

  {
    name: 'mcp',
    path: '/mcp',
    component: () => import('../pages/mcp/McpBridgePage'),
  },

  {
    name: 'video',
    path: '/video/:pickCode',
    component: loadVideoPage,
  },
  ...(import.meta.env.DEV
    ? [{
        name: 'test',
        path: '/test',
        component: () => import('../pages/test/TestPage'),
      }]
    : []),

  {
    name: 'not-found',
    path: '/:pathMatch(.*)*',
    component: () => import('../pages/not-found/NotFoundPage'),
  },
]
