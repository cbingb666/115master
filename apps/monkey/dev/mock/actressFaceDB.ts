import type { ActressImageMap } from '@/types/actress'

export class ActressFaceDB {
  async init() {}
  async updateDB() {}
  async checkUpdate() { return false }
  async findActress(name: string) {
    return name ? { folder: 'mock', filename: 'avatar.svg', timestamp: 0, url: '/mock-assets/avatar.svg' } : undefined
  }

  getAllActresses(): ActressImageMap { return new Map() }
  destroy() {}
}

export const actressFaceDB = new ActressFaceDB()
