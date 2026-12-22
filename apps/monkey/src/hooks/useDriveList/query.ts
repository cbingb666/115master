import type { DriveListPage, DriveListRequest } from './queryCore'
import { drive115 } from '@/utils/drive115Instance'
import { fetchDriveListPageWithClient, mergeDriveListPages } from './queryCore'

export type { DriveListPage, DriveListRequest }
export { mergeDriveListPages }

export function fetchDriveListPage(
  request: DriveListRequest,
  signal?: AbortSignal,
  options: { singleEndpoint?: boolean } = {},
): Promise<DriveListPage> {
  return fetchDriveListPageWithClient(drive115.file, request, signal, options)
}
