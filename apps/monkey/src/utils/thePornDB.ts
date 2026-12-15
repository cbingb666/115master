import type { ThePornDBConfig } from '@/preferences/thePornDB'
import { GMRequestInstance } from './request/gmRequest'
import { createThePornDBApi } from './thePornDBApi'

export function createThePornDBClient({ apiKey }: Readonly<ThePornDBConfig>) {
  return createThePornDBApi(apiKey, (url, options) => GMRequestInstance.request(url, options))
}
