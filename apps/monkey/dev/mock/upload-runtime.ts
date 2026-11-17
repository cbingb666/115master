import type { Api } from '@115master/drive115'
import { world } from './state'
import { createMockUploadTransport } from './upload'

const transport = createMockUploadTransport(world)

export function createUploadTransport(_client: Api.UploadApiClient) {
  return transport
}
