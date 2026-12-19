export class ActressFaceDB {
  async init() {}
  async updateDB() {}
  async checkUpdate() { return false }
  async findActress(name: string) {
    return name ? { folder: 'mock', filename: 'avatar.svg', timestamp: 0, url: '/mock-assets/avatar.svg' } : undefined
  }
}

export const actressFaceDB = new ActressFaceDB()
