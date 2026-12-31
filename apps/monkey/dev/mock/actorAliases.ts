export function actorAliasDemo() {
  return typeof location !== 'undefined' && new URLSearchParams(location.search).get('actorAliases') === '1'
}

export const actorAliasFiletree = {
  Content: {
    Studio: {
      '月森澪.jpg': '月森澪.jpg?t=1',
      '水城零.jpg': '月森澪.jpg?t=1',
      '雪原千景.jpg': '雪原千景.jpg?t=1',
      '冬丘千景.jpg': '雪原千景.jpg?t=1',
      '共用头像甲.jpg': 'default.jpg?t=1',
      '共用头像乙.jpg': 'default.jpg?t=1',
    },
  },
}

const credits: Record<string, [name: string, id?: string][]> = {
  'DEMO-001': [['月森澪', 'mio']],
  'DEMO-002': [['水城零']],
  'DEMO-003': [['雪原千景', 'chikage-a']],
  'DEMO-004': [['雪原千景', 'chikage-b'], ['无照片演员']],
  'DEMO-005': [['冬丘千景'], ['共用头像甲']],
  'DEMO-006': [['共用头像乙']],
}

export function mockActorAliasCredits(code: string | undefined) {
  if (!code || !actorAliasDemo())
    return
  return credits[code]?.map(([name, id], order) => ({
    name,
    order,
    ...(id ? { url: new URL(`/actors/${id}`, location.origin).href } : {}),
  }))
}
