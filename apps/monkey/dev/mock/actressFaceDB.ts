import { GfriendsActressDB } from '@115master/movie-source/actress'
import { actorAliasDemo, actorAliasFiletree } from './actorAliases'

const aliasDatabase = new GfriendsActressDB({
  repoBaseUrl: '/mock-assets',
  filetreeUrls: ['/mock-assets/Filetree.json'],
  transport: async () => Response.json(actorAliasFiletree),
})

export class ActressFaceDB {
  async init() {}
  async updateDB() {}
  async checkUpdate() { return false }

  async getAliasIndex() {
    return actorAliasDemo() ? aliasDatabase.getAliasIndex() : new Map()
  }

  async findActress(name: string) {
    return name ? { folder: 'mock', filename: 'avatar.svg', timestamp: 0, url: '/mock-assets/avatar.svg' } : undefined
  }
}

export const actressFaceDB = new ActressFaceDB()
