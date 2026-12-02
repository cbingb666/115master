import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

const archive = new URL('../assets/soundtrack.wav.gz', import.meta.url)
const audioDirectory = new URL('../public/audio/', import.meta.url)
const soundtrack = gunzipSync(await readFile(archive))

await mkdir(audioDirectory, { recursive: true })
await writeFile(new URL('soundtrack.wav', audioDirectory), soundtrack)
