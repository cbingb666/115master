declare module 'virtual:player-core-metadata' {
  export const playerCoreMetadata: readonly {
    name: 'HLS.js' | 'xgplayer-mp4' | 'AvPlayer'
    version: string
    commit: string
    commitUrl?: string
    patched?: boolean
    upstream?: boolean
  }[]
}
