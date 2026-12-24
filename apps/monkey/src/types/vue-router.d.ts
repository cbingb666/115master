/**
 * 路由类型
 * @see https://router.vuejs.org/guide/advanced/typed-routes
 */

import type { RouteRecordInfo } from 'vue-router'

export interface RouteNamedMap {
  /** MCP 配对授权页 */
  'mcp': RouteRecordInfo<'mcp', '/mcp', Record<never, never>, Record<never, never>>
  /** 登录页 */
  'login': RouteRecordInfo<
    'login',
    '/login',
    Record<never, never>,
    Record<never, never>
  >
  /** 标签页 */
  'tags': RouteRecordInfo<'tags', '/tags', Record<never, never>, Record<never, never>>
  /** 回收站 */
  'trash': RouteRecordInfo<
    'trash',
    '/drive/trash',
    Record<never, never>,
    Record<never, never>
  >
  /** 网盘页 */
  'drive': RouteRecordInfo<
    'drive',
    '/drive/:area?/:cid?',
    {
      area?: 'all' | 'recent' | 'trash' | 'star' | 'share' | 'search'
      cid: string
    },
    {
      area?: 'all' | 'recent' | 'trash' | 'star' | 'share' | 'search'
      cid: string
    }
  >
  /** 影库首页 */
  'library': RouteRecordInfo<'library', '/library', Record<never, never>, Record<never, never>>
  /** 影片详情 */
  'library-film': RouteRecordInfo<
    'library-film',
    '/library/film/:mediaKey',
    { mediaKey: string },
    { mediaKey: string }
  >
  /** 播放页 */
  'video': RouteRecordInfo<
    'video',
    '/video/:pickCode',
    {
      pickCode: string
    },
    {
      pickCode: string
    }
  >
  /** 404 */
  'not-found': RouteRecordInfo<
    'not-found',
    '/:pathMatch(.*)*',
    { pathMatch: string[] },
    { pathMatch: string[] },
    never
  >
}

// Last, you will need to augment the Vue Router types with this map of routes
declare module 'vue-router' {
  interface TypesConfig {
    RouteNamedMap: RouteNamedMap
  }
}
