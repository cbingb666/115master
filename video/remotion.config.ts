import { existsSync } from 'node:fs'
import process from 'node:process'
import { Config } from '@remotion/cli/config'

Config.setVideoImageFormat('jpeg')
Config.setOverwriteOutput(true)

const candidates = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter((p): p is string => Boolean(p))

const detected = candidates.find(p => existsSync(p))
if (detected) {
  Config.setBrowserExecutable(detected)
}
